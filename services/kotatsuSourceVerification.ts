/** Default source-specific verification request using the existing search endpoint. */
async function defaultVerifyRequest(sourceId: string, signal: AbortSignal): Promise<void> {
  const { apiRequestWithWake: apiRequest } = require('@/services/api/client') as typeof import('@/services/api/client');
  const encodedQuery = `${sourceId}|||a`;
  await apiRequest<{ results: unknown[] }>(
    `/api/content/search?providerId=kotatsu&mediaType=manga&q=${encodeURIComponent(encodedQuery)}`,
    { signal },
  );
}

export type SourceAvailabilityState =
  | 'checking'
  | 'working'
  | 'broken'
  | 'unavailable'
  | 'unknown';

export type VerifiableKotatsuSource = {
  id: string;
  broken: boolean;
};

export type VerificationCacheEntry = {
  state: Exclude<SourceAvailabilityState, 'checking' | 'unknown'>;
  checkedAt: number;
};

export type VerifySourceOptions = {
  timeoutMs?: number;
  cacheTtlMs?: number;
  signal?: AbortSignal;
  now?: () => number;
  verifier?: (sourceId: string, signal: AbortSignal) => Promise<void>;
};

export type VerifySourcesBatchOptions = VerifySourceOptions & {
  maxConcurrency?: number;
  onUpdate?: (sourceId: string, state: SourceAvailabilityState) => void;
};

export const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_VERIFICATION_TIMEOUT_MS = 10_000; // 10 seconds
export const DEFAULT_MAX_CONCURRENCY = 5;

const verificationCache = new Map<string, VerificationCacheEntry>();
const inFlightChecks = new Map<string, Promise<SourceAvailabilityState>>();
let inFlightInit: Promise<string[]> | null = null;



/** Clear all cached verification results and in-flight tracking (primarily for tests). */
export function clearKotatsuVerificationCache(): void {
  verificationCache.clear();
  inFlightChecks.clear();
  inFlightInit = null;
}

/**
 * Return all source IDs currently verified as `working` (non-expired).
 * Does not include `unknown`, `checking`, `unavailable`, or `broken` sources.
 */
export function getVerifiedWorkingSourceIds(
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now: () => number = Date.now,
): string[] {
  const working: string[] = [];
  for (const [sourceId, entry] of verificationCache.entries()) {
    if (now() - entry.checkedAt >= cacheTtlMs) {
      verificationCache.delete(sourceId);
      continue;
    }
    if (entry.state === 'working') {
      working.push(sourceId);
    }
  }
  return working;
}

/**
 * Get the current availability state for a source from cache without triggering network requests.
 * Upstream `broken: true` always takes precedence and is never overwritten.
 */
export function getCachedSourceAvailability(
  sourceId: string,
  broken: boolean,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now: () => number = Date.now,
): SourceAvailabilityState {
  if (broken) return 'broken';
  const entry = verificationCache.get(sourceId);
  if (!entry) return 'unknown';
  if (now() - entry.checkedAt >= cacheTtlMs) {
    verificationCache.delete(sourceId);
    return 'unknown';
  }
  return entry.state;
}

/**
 * Verify a single Kotatsu source with caching, in-flight deduplication, and timeout handling.
 */
export async function verifyKotatsuSource(
  source: VerifiableKotatsuSource,
  options: VerifySourceOptions = {},
): Promise<SourceAvailabilityState> {
  if (source.broken) {
    return 'broken';
  }

  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_VERIFICATION_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const verifier = options.verifier ?? defaultVerifyRequest;

  const cached = getCachedSourceAvailability(source.id, source.broken, cacheTtlMs, now);
  if (cached !== 'unknown') {
    return cached;
  }

  const existing = inFlightChecks.get(source.id);
  if (existing) {
    return existing;
  }

  const checkPromise = (async (): Promise<SourceAvailabilityState> => {
    const controller = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        return 'unknown';
      }
      options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      await verifier(source.id, controller.signal);
      const state: SourceAvailabilityState = 'working';
      verificationCache.set(source.id, { state, checkedAt: now() });
      return state;
    } catch {
      if (options.signal?.aborted && !timedOut) {
        return 'unknown';
      }
      const state: SourceAvailabilityState = 'unavailable';
      verificationCache.set(source.id, { state, checkedAt: now() });
      return state;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onCallerAbort);
      inFlightChecks.delete(source.id);
    }
  })();

  inFlightChecks.set(source.id, checkPromise);
  return checkPromise;
}

/**
 * Incrementally verify a list of Kotatsu sources with bounded concurrency.
 * Upstream-broken and valid cached sources are not re-requested.
 */
export async function verifyKotatsuSources(
  sources: VerifiableKotatsuSource[],
  options: VerifySourcesBatchOptions = {},
): Promise<Map<string, SourceAvailabilityState>> {
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const results = new Map<string, SourceAvailabilityState>();
  const queue: VerifiableKotatsuSource[] = [];

  for (const source of sources) {
    const cached = getCachedSourceAvailability(source.id, source.broken, cacheTtlMs, now);
    if (cached !== 'unknown') {
      results.set(source.id, cached);
    } else {
      queue.push(source);
    }
  }

  let cursor = 0;
  const workerCount = Math.min(maxConcurrency, queue.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < queue.length) {
      if (options.signal?.aborted) break;
      const source = queue[cursor++];
      options.onUpdate?.(source.id, 'checking');
      const state = await verifyKotatsuSource(source, options);
      results.set(source.id, state);
      if (!options.signal?.aborted) {
        options.onUpdate?.(source.id, state);
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export type EnsureVerifiedSourcesOptions = VerifySourcesBatchOptions & {
  fetchSources: (signal?: AbortSignal) => Promise<VerifiableKotatsuSource[]>;
  maxSourcesToVerify?: number;
};

/**
 * Ensure at least a bounded batch of non-broken sources has been verified when
 * the verification cache has no working sources yet (e.g. before visiting Sources UI).
 * Deduplicates concurrent initialization calls and never probes all 1,413 sources at once.
 */
export async function ensureVerifiedKotatsuSources(
  options: EnsureVerifiedSourcesOptions,
): Promise<string[]> {
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const existing = getVerifiedWorkingSourceIds(cacheTtlMs, now);
  if (existing.length > 0) {
    return existing;
  }

  if (inFlightInit) {
    return inFlightInit;
  }

  inFlightInit = (async () => {
    try {
      const catalog = await options.fetchSources(options.signal);
      if (options.signal?.aborted) return [];
      const maxToVerify = Math.max(1, options.maxSourcesToVerify ?? 15);
      const candidates = catalog.filter((s) => !s.broken).slice(0, maxToVerify);
      await verifyKotatsuSources(candidates, options);
      return getVerifiedWorkingSourceIds(cacheTtlMs, now);
    } catch {
      return getVerifiedWorkingSourceIds(cacheTtlMs, now);
    } finally {
      inFlightInit = null;
    }
  })();

  return inFlightInit;
}
