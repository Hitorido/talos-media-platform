/**
 * Kotatsu parser service adapter.
 *
 * Bridges the Node.js content gateway to the private Kotlin Kotatsu JVM service.
 * References (manga / chapter / page) are opaque UUIDs that the Kotlin service
 * stores in-memory and expire.  We carry them through the gateway's sourceId /
 * chapterId parameters by encoding them as "<kotatsuSourceId>:<uuid>" so they
 * round-trip cleanly without a second in-process cache.
 *
 * Security:
 *  - Bearer token is never logged or returned to callers.
 *  - Only /v1/* endpoints are reachable; arbitrary Kotlin routes cannot be called.
 *  - Image bytes are fetched server-side; raw image URLs never leave this module.
 *  - Input validated before every outbound request.
 */

import { ENV } from '../../config/env.js';
import { ProviderGatewayError, type ContentProviderAdapter } from '../types.js';

export const KOTATSU_PROVIDER_ID = 'kotatsu';

// ─── Reference codec ─────────────────────────────────────────────────────────
// sourceId passed through the gateway = "<kotatsuSourceId>:<uuid>"
// This keeps both pieces together without a second in-process store.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KOTATSU_SOURCE_RE = /^[A-Z0-9_]{2,64}$/;

export function encodeKotatsuId(kotatsuSourceId: string, reference: string): string {
  return `${kotatsuSourceId}:${reference}`;
}

export function decodeKotatsuId(encoded: string): { kotatsuSourceId: string; reference: string } {
  const colon = encoded.indexOf(':');
  if (colon < 1) throw new ProviderGatewayError('Invalid Kotatsu media id.', 400);
  const kotatsuSourceId = encoded.slice(0, colon);
  const reference = encoded.slice(colon + 1);
  if (!KOTATSU_SOURCE_RE.test(kotatsuSourceId))
    throw new ProviderGatewayError('Invalid Kotatsu source id.', 400);
  if (!UUID_RE.test(reference))
    throw new ProviderGatewayError('Invalid Kotatsu reference.', 400);
  return { kotatsuSourceId, reference };
}

// ─── HTTP client ─────────────────────────────────────────────────────────────

function getConfig(): { baseUrl: string; token: string } {
  const baseUrl = ENV.KOTATSU_PARSER_URL;
  const token = ENV.KOTATSU_PARSER_TOKEN;
  if (!baseUrl || !token) {
    throw new ProviderGatewayError(
      'Kotatsu parser service is not configured. Set KOTATSU_PARSER_URL and KOTATSU_PARSER_TOKEN.',
      503,
      'PROVIDER_NOT_CONFIGURED',
    );
  }
  return { baseUrl, token };
}

async function kotatsuGet<T>(path: string, timeoutMs = 20_000): Promise<T> {
  const { baseUrl, token } = getConfig();
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  return handleResponse<T>(res);
}

async function kotatsuPost<T>(path: string, body: unknown, timeoutMs = 30_000): Promise<T> {
  const { baseUrl, token } = getConfig();
  const url = `${baseUrl}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    const name = (err as Error)?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      throw new ProviderGatewayError('Kotatsu service request timed out.', 504, 'TIMEOUT');
    }
    throw new ProviderGatewayError('Could not reach Kotatsu parser service.', 503, 'SERVICE_UNAVAILABLE');
  }
  return handleResponse<T>(res);
}

async function handleResponse<T>(res: Response): Promise<T> {
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new ProviderGatewayError('Kotatsu service returned an unreadable response.', 502);
  }
  if (text.length > 10_000_000) {
    throw new ProviderGatewayError('Kotatsu response too large.', 502);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ProviderGatewayError('Kotatsu service returned invalid JSON.', 502);
  }
  if (!res.ok) {
    const err = (json as { error?: string })?.error ?? `Kotatsu HTTP ${res.status}`;
    const status =
      res.status === 400
        ? 400
        : res.status === 404
          ? 404
          : res.status === 429
            ? 429
            : res.status === 501
              ? 501
              : res.status === 503 || res.status === 504
                ? 503
                : 502;
    throw new ProviderGatewayError(err, status, 'SOURCE_UNAVAILABLE');
  }
  return json as T;
}

// ─── Kotlin API types ─────────────────────────────────────────────────────────

type KotatsuSource = {
  id: string;
  name: string;
  locale: string;
  contentType: string;
  broken: boolean;
  domain: string;
};

type KotatsuSearchItem = {
  reference: string;
  id: number;
  title: string;
  url: string;
  publicUrl: string;
  coverUrl: string | null;
  largeCoverUrl: string | null;
  description: string | null;
  authors: string[];
  genres: string[];
  contentType: string;
  contentRating: string | null;
  status: string | null;
  stableId: number; // Parser's internal stable manga ID
};

type KotatsuChapter = {
  reference: string;
  id: number;
  title: string;
  number: number;
  volume: number;
  branch: string | null;
  scanlator: string | null;
  uploadDate: number;
};

type KotatsuPage = {
  reference: string;
  id: number;
  pageNumber: int;
  previewUrl: string | null;
};

// Fix TS alias
type int = number;

// ─── Adapter ──────────────────────────────────────────────────────────────────

export const kotatsuAdapter: ContentProviderAdapter = {
  definition: {
    id: KOTATSU_PROVIDER_ID,
    name: 'Kotatsu',
    description: 'Kotatsu parser service — 1,400+ manga/manhwa/manhua sources via private JVM service.',
    mediaTypes: ['manga', 'manhwa', 'manhua'],
    capabilities: ['search', 'details', 'chapters', 'pages', 'images'],
    status: ENV.KOTATSU_PARSER_URL && ENV.KOTATSU_PARSER_TOKEN ? 'working' : 'requires-configuration',
    statusNote: ENV.KOTATSU_PARSER_URL
      ? 'Kotatsu JVM parser service connected.'
      : 'Set KOTATSU_PARSER_URL and KOTATSU_PARSER_TOKEN to enable.',
    enabledByDefault: Boolean(ENV.KOTATSU_PARSER_URL && ENV.KOTATSU_PARSER_TOKEN),
  },

  /**
   * Search a specific Kotatsu source.
   * The gateway always supplies providerId=kotatsu; the Kotatsu source is passed
   * via mediaType-aware conventions — the frontend passes it as a custom
   * `kotatsuSourceId` search param that arrives as part of the query string.
   * We use the kotatsuSourceId embedded in the query prefix "SOURCEID|query".
   * See: kotatsuSearch() helper in content.routes for how the route splits it.
   * Here the query arrives pre-split as "<kotatsuSourceId>|||<realQuery>".
   */
  async search(query) {
    const sep = query.indexOf('|||');
    if (sep < 1) {
      throw new ProviderGatewayError(
        'Kotatsu search requires a source selection. Use the source picker.',
        400,
        'INVALID_QUERY',
      );
    }
    const kotatsuSourceId = query.slice(0, sep);
    const realQuery = query.slice(sep + 3).trim();
    if (!KOTATSU_SOURCE_RE.test(kotatsuSourceId)) {
      throw new ProviderGatewayError('Invalid Kotatsu source id.', 400);
    }
    if (!realQuery || realQuery.length > 160) {
      throw new ProviderGatewayError('Invalid search query.', 400);
    }

    const data = await kotatsuPost<{ results: KotatsuSearchItem[] }>('/v1/search', {
      sourceId: kotatsuSourceId,
      query: realQuery,
    });

    return (data.results ?? []).map((item) => ({
      id: encodeKotatsuId(kotatsuSourceId, item.reference),
      providerId: KOTATSU_PROVIDER_ID,
      sourceId: encodeKotatsuId(kotatsuSourceId, item.reference),
      mediaType: normalizeContentType(item.contentType),
      title: item.title,
      coverUrl: item.coverUrl ?? item.largeCoverUrl ?? undefined,
      description: item.description ?? undefined,
      genres: item.genres,
      status: normalizeStatus(item.status),
      kotatsuSourceId,
      stableId: item.id,
      kotatsuUrl: item.url,
      kotatsuPublicUrl: item.publicUrl || undefined,
    }));
  },

  async getDetails(encodedId) {
    const { kotatsuSourceId, reference } = decodeKotatsuId(encodedId);
    const data = await kotatsuPost<{ manga: KotatsuSearchItem; chapters: KotatsuChapter[] }>(
      '/v1/details',
      { sourceId: kotatsuSourceId, reference },
    );
    const m = data.manga;
    // Re-encode with the refreshed reference returned by the Kotlin service
    const refreshedId = encodeKotatsuId(kotatsuSourceId, m.reference);
    return {
      providerId: KOTATSU_PROVIDER_ID,
      sourceId: refreshedId,
      mediaType: normalizeContentType(m.contentType),
      title: m.title,
      description: m.description ?? undefined,
      coverUrl: m.largeCoverUrl ?? m.coverUrl ?? undefined,
      genres: m.genres,
      status: normalizeStatus(m.status),
      author: m.authors[0],
      kotatsuSourceId,
      stableId: m.id,
      kotatsuUrl: m.url,
      kotatsuPublicUrl: m.publicUrl || undefined,
    };
  },

  async getChapters(encodedId) {
    const { kotatsuSourceId, reference } = decodeKotatsuId(encodedId);
    const data = await kotatsuPost<{ chapters: KotatsuChapter[] }>('/v1/chapters', {
      sourceId: kotatsuSourceId,
      reference,
    });
    return (data.chapters ?? []).map((c) => ({
      id: encodeKotatsuId(kotatsuSourceId, c.reference),
      providerId: KOTATSU_PROVIDER_ID,
      mediaId: encodedId,
      title: c.title || `Chapter ${c.number}`,
      chapterNumber: c.number,
      volumeNumber: c.volume > 0 ? c.volume : undefined,
      releaseDate: c.uploadDate > 0 ? new Date(c.uploadDate).toISOString() : undefined,
      language: 'en',
    }));
  },

  async getPages(encodedMangaId, encodedChapterId) {
    // chapterId encodes the kotatsuSourceId + chapter reference
    const { kotatsuSourceId, reference: chapterRef } = decodeKotatsuId(encodedChapterId);
    const data = await kotatsuPost<{ pages: KotatsuPage[] }>('/v1/pages', {
      sourceId: kotatsuSourceId,
      reference: chapterRef,
    });
    // Pages get image URLs via /v1/images/{ref}; we return a backend-proxy path.
    return (data.pages ?? []).map((p) => ({
      pageNumber: p.pageNumber,
      // imageUrl is a backend path: /api/content/kotatsu/image?ref=<UUID>
      // The actual fetch happens in the route handler; never expose the raw URL.
      imageUrl: `/api/content/kotatsu/image?ref=${encodeURIComponent(p.reference)}`,
    }));
  },
};

// ─── Image fetch (called from route handler) ──────────────────────────────────

/**
 * Fetches the actual image bytes from the Kotlin service using the page reference.
 * Returns { contentType, data } so the route can stream it to the client.
 */
export async function fetchKotatsuImage(
  pageRef: string,
): Promise<{ contentType: string; data: Buffer }> {
  if (!UUID_RE.test(pageRef)) {
    throw new ProviderGatewayError('Invalid image reference.', 400);
  }
  const { baseUrl, token } = getConfig();
  const url = `${baseUrl}/v1/images/${encodeURIComponent(pageRef)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err: unknown) {
    const name = (err as Error)?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      throw new ProviderGatewayError('Image fetch timed out.', 504);
    }
    throw new ProviderGatewayError('Could not reach Kotatsu image service.', 502);
  }

  if (res.status === 404) throw new ProviderGatewayError('Image reference expired or not found.', 404);
  if (res.status === 429) throw new ProviderGatewayError('Source is rate-limiting image requests.', 429);
  if (!res.ok) throw new ProviderGatewayError(`Kotatsu image HTTP ${res.status}.`, 502);

  const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(contentType)) {
    throw new ProviderGatewayError('Unexpected image content type from source.', 502);
  }

  const ab = await res.arrayBuffer();
  const data = Buffer.from(ab);
  if (data.length === 0) throw new ProviderGatewayError('Source returned an empty image.', 502);
  if (data.length > 20_000_000) throw new ProviderGatewayError('Image exceeds size limit.', 502);

  return { contentType, data };
}

// ─── Sources listing ──────────────────────────────────────────────────────────

export async function listKotatsuSources(): Promise<KotatsuSource[]> {
  const data = await kotatsuGet<{ sources: KotatsuSource[] }>('/v1/sources', 30_000);
  return data.sources ?? [];
}

/**
 * Resolve a manga by its stable ID and original URL.
 * Used to recover manga details and chapters after reference expiration or service restart.
 */
export async function resolveKotatsuManga(params: {
  sourceId: string;
  stableId: number;
  url: string;
  publicUrl?: string;
  title?: string;
}): Promise<{
  sourceId: string;
  reference: string;
  stableId: number;
  url: string;
  publicUrl: string;
  title: string;
  coverUrl?: string;
  description?: string;
  genres: string[];
  status?: string;
  author?: string;
  chapters: {
    id: string;
    providerId: string;
    mediaId: string;
    title: string;
    chapterNumber: number;
    volumeNumber?: number;
    releaseDate?: string;
    language: string;
  }[];
}> {
  const kotatsuSourceId = params.sourceId?.trim() ?? '';
  if (!KOTATSU_SOURCE_RE.test(kotatsuSourceId)) {
    throw new ProviderGatewayError('Invalid Kotatsu source id.', 400, 'INVALID_SOURCE_ID');
  }
  if (!Number.isSafeInteger(params.stableId) || params.stableId === 0) {
    throw new ProviderGatewayError('Invalid stable manga id.', 400, 'INVALID_STABLE_ID');
  }
  const normalizedUrl = typeof params.url === 'string' ? params.url.trim() : '';
  if (!normalizedUrl || normalizedUrl.length > 2048) {
    throw new ProviderGatewayError('Invalid manga url.', 400, 'INVALID_URL');
  }

  const payload: {
    sourceId: string;
    stableId: number;
    url: string;
    publicUrl?: string;
    title?: string;
  } = {
    sourceId: kotatsuSourceId,
    stableId: params.stableId,
    url: normalizedUrl,
  };
  if (typeof params.publicUrl === 'string' && params.publicUrl.trim()) {
    payload.publicUrl = params.publicUrl.trim();
  }
  if (typeof params.title === 'string' && params.title.trim()) {
    payload.title = params.title.trim();
  }

  const data = await kotatsuPost<{ manga: KotatsuSearchItem; chapters: KotatsuChapter[] }>(
    '/v1/resolve',
    payload,
  );

  const m = data.manga;
  const refreshedId = encodeKotatsuId(kotatsuSourceId, m.reference);
  return {
    sourceId: refreshedId,
    reference: m.reference,
    stableId: m.id,
    url: m.url,
    publicUrl: m.publicUrl,
    title: m.title,
    coverUrl: m.largeCoverUrl ?? m.coverUrl ?? undefined,
    description: m.description ?? undefined,
    genres: m.genres ?? [],
    status: normalizeStatus(m.status),
    author: m.authors?.[0],
    chapters: (data.chapters ?? []).map((c) => ({
      id: encodeKotatsuId(kotatsuSourceId, c.reference),
      providerId: KOTATSU_PROVIDER_ID,
      mediaId: refreshedId,
      title: c.title || `Chapter ${c.number}`,
      chapterNumber: c.number,
      volumeNumber: c.volume > 0 ? c.volume : undefined,
      releaseDate: c.uploadDate > 0 ? new Date(c.uploadDate).toISOString() : undefined,
      language: 'en',
    })),
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function normalizeContentType(
  ct: string,
): 'manga' | 'manhwa' | 'manhua' {
  switch (ct?.toUpperCase()) {
    case 'MANHWA': return 'manhwa';
    case 'MANHUA': return 'manhua';
    default: return 'manga';
  }
}

function normalizeStatus(status: string | null): string | undefined {
  if (!status) return undefined;
  switch (status.toUpperCase()) {
    case 'ONGOING': return 'ongoing';
    case 'FINISHED': return 'completed';
    case 'ABANDONED': return 'dropped';
    case 'PAUSED': return 'hiatus';
    default: return status.toLowerCase();
  }
}

