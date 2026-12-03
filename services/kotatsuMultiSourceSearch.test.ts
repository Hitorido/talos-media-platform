// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import assert from 'node:assert/strict';
// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import { beforeEach, describe, it } from 'node:test';

import type { SearchResult } from '../types/search';
import {
  clearKotatsuVerificationCache,
  ensureVerifiedKotatsuSources,
  getVerifiedWorkingSourceIds,
  verifyKotatsuSource,
} from './kotatsuSourceVerification';

function dedupeBySource(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  const deduped: SearchResult[] = [];
  for (const result of results) {
    const key = `${result.title.toLowerCase()}::${result.providerId}::${result.kotatsuSourceId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(result);
  }
  return deduped;
}

async function searchWithConcurrency(params: {
  sourceIds: string[];
  limit?: number;
  maxConcurrency?: number;
  searchSource: (sourceId: string) => Promise<SearchResult[]>;
}): Promise<SearchResult[]> {
  const { sourceIds, limit = 20, maxConcurrency = 5, searchSource } = params;
  if (sourceIds.length === 0) return [];
  const combined: SearchResult[] = [];
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, maxConcurrency), sourceIds.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < sourceIds.length) {
      const sourceId = sourceIds[cursor++];
      try {
        const items = await searchSource(sourceId);
        combined.push(...items);
      } catch {
        // Isolate per-source failure
      }
    }
  });
  await Promise.all(workers);
  return combined.slice(0, limit);
}

describe('Phase 4: Global Multi-Source Manga Search', () => {
  beforeEach(() => {
    clearKotatsuVerificationCache();
  });

  it('excludes unverified, unavailable, and broken sources from working IDs', async () => {
    await verifyKotatsuSource({ id: 'MANGADEX', broken: false }, { verifier: async () => {} });
    await verifyKotatsuSource(
      { id: 'FAIL_SRC', broken: false },
      {
        verifier: async () => {
          throw new Error('502');
        },
      },
    );
    await verifyKotatsuSource({ id: 'BROKEN_SRC', broken: true }, { verifier: async () => {} });

    const workingIds = getVerifiedWorkingSourceIds();
    assert.deepEqual(workingIds, ['MANGADEX']);
  });

  it('searches multiple working sources without selectedKotatsuSource and isolates failures', async () => {
    await verifyKotatsuSource({ id: 'SRC_A', broken: false }, { verifier: async () => {} });
    await verifyKotatsuSource({ id: 'SRC_B', broken: false }, { verifier: async () => {} });
    await verifyKotatsuSource({ id: 'SRC_C', broken: false }, { verifier: async () => {} });

    const workingIds = getVerifiedWorkingSourceIds();
    const results = await searchWithConcurrency({
      sourceIds: workingIds,
      maxConcurrency: 2,
      searchSource: async (sourceId) => {
        if (sourceId === 'SRC_B') throw new Error('Timeout');
        return [
          {
            id: `kotatsu:${sourceId}:uuid-1`,
            providerId: 'kotatsu',
            sourceId: `${sourceId}:uuid-1`,
            title: `Manga from ${sourceId}`,
            subtitle: 'Kotatsu',
            tags: ['Kotatsu'],
            coverUrl: '',
            type: 'manga',
            kotatsuSourceId: sourceId,
            stableId: 123,
            kotatsuUrl: `https://example.com/${sourceId}`,
            kotatsuPublicUrl: `https://public.example.com/${sourceId}`,
          },
        ];
      },
    });

    assert.equal(results.length, 2);
    assert.deepEqual(
      results.map((r) => r.kotatsuSourceId).sort(),
      ['SRC_A', 'SRC_C'],
    );
  });

  it('enforces bounded concurrency', async () => {
    let active = 0;
    let maxObserved = 0;
    const sourceIds = Array.from({ length: 10 }, (_, i) => `SRC_${i}`);

    await searchWithConcurrency({
      sourceIds,
      maxConcurrency: 4,
      searchSource: async () => {
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
        return [];
      },
    });

    assert.ok(maxObserved <= 4, `Expected max concurrency <= 4, got ${maxObserved}`);
    assert.ok(maxObserved > 1, 'Expected concurrent execution');
  });

  it('keeps identical titles from different Kotatsu sources separate and preserves identity', () => {
    const items: SearchResult[] = [
      {
        id: 'kotatsu:MANGADEX:1',
        providerId: 'kotatsu',
        sourceId: 'MANGADEX:1',
        title: 'Solo Leveling',
        subtitle: 'Kotatsu',
        tags: ['Kotatsu'],
        coverUrl: '',
        type: 'manga',
        kotatsuSourceId: 'MANGADEX',
        stableId: 101,
        kotatsuUrl: 'https://mangadex.org/1',
        kotatsuPublicUrl: 'https://mangadex.org/title/1',
      },
      {
        id: 'kotatsu:WEBTOONS:1',
        providerId: 'kotatsu',
        sourceId: 'WEBTOONS:1',
        title: 'Solo Leveling',
        subtitle: 'Kotatsu',
        tags: ['Kotatsu'],
        coverUrl: '',
        type: 'manga',
        kotatsuSourceId: 'WEBTOONS',
        stableId: 202,
        kotatsuUrl: 'https://webtoons.com/1',
      },
      {
        id: 'kotatsu:MANGADEX:2',
        providerId: 'kotatsu',
        sourceId: 'MANGADEX:2',
        title: 'Solo Leveling',
        subtitle: 'Kotatsu',
        tags: ['Kotatsu'],
        coverUrl: '',
        type: 'manga',
        kotatsuSourceId: 'MANGADEX',
        stableId: 101,
      },
    ];

    const deduped = dedupeBySource(items);
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].kotatsuSourceId, 'MANGADEX');
    assert.equal(deduped[0].stableId, 101);
    assert.equal(deduped[0].kotatsuUrl, 'https://mangadex.org/1');
    assert.equal(deduped[0].kotatsuPublicUrl, 'https://mangadex.org/title/1');
    assert.equal(deduped[1].kotatsuSourceId, 'WEBTOONS');
    assert.equal(deduped[1].stableId, 202);
  });

  it('handles empty source lists safely', async () => {
    const results = await searchWithConcurrency({
      sourceIds: [],
      searchSource: async () => {
        throw new Error('Should not be called');
      },
    });
    assert.deepEqual(results, []);
  });

  it('initializes verification with bounded concurrency and isolates failures without fallback', async () => {
    let active = 0;
    let maxObserved = 0;
    const workingIds = await ensureVerifiedKotatsuSources({
      maxConcurrency: 3,
      maxSourcesToVerify: 6,
      fetchSources: async () => [
        { id: 'S1', broken: false },
        { id: 'S2', broken: true },
        { id: 'S3', broken: false },
        { id: 'S4', broken: false },
        { id: 'S5', broken: false },
      ],
      verifier: async (id) => {
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
        if (id === 'S3') throw new Error('Network error');
      },
    });

    assert.ok(maxObserved <= 3, `Expected max concurrency <= 3, got ${maxObserved}`);
    assert.deepEqual(workingIds.sort(), ['S1', 'S4', 'S5']);
  });
});
