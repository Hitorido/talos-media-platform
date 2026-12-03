// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import assert from 'node:assert/strict';
// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import { describe, it } from 'node:test';

import { searchSingleKotatsuSource } from './kotatsuSourceCatalog';

describe('Phase 6: Individual Kotatsu Source Search Catalog', () => {
  it('encodes query with the page sourceId and preserves identity metadata', async () => {
    let capturedQuery = '';
    const results = await searchSingleKotatsuSource({
      sourceId: 'WEBTOONS',
      query: 'Tower of God',
      resolveImageUrl: (url) => url,
      searchRequestFn: async (encodedQuery) => {
        capturedQuery = encodedQuery;
        return [
          {
            sourceId: 'WEBTOONS:uuid-123',
            title: 'Tower of God',
            coverUrl: '/api/content/kotatsu/image?ref=abc',
            status: 'ongoing',
            mediaType: 'manhwa',
            genres: ['Action', 'Fantasy'],
            kotatsuSourceId: 'WEBTOONS',
            stableId: 42,
            kotatsuUrl: 'https://webtoons.com/tog',
            kotatsuPublicUrl: 'https://webtoons.com/en/tog',
          },
        ];
      },
    });

    assert.equal(capturedQuery, 'WEBTOONS|||Tower of God');
    assert.equal(results.length, 1);
    assert.equal(results[0].id, 'kotatsu__WEBTOONS:uuid-123');
    assert.equal(results[0].kotatsuSourceId, 'WEBTOONS');
    assert.equal(results[0].stableId, 42);
    assert.equal(results[0].kotatsuUrl, 'https://webtoons.com/tog');
    assert.equal(results[0].kotatsuPublicUrl, 'https://webtoons.com/en/tog');
    assert.equal(results[0].comicFormat, 'manhwa');
  });

  it('returns empty array for blank query without calling searchRequestFn', async () => {
    let called = false;
    const results = await searchSingleKotatsuSource({
      sourceId: 'MANGADEX',
      query: '   ',
      searchRequestFn: async () => {
        called = true;
        return [];
      },
    });
    assert.deepEqual(results, []);
    assert.equal(called, false);
  });

  it('respects AbortSignal cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    const results = await searchSingleKotatsuSource({
      sourceId: 'MANGADEX',
      query: 'Naruto',
      signal: controller.signal,
      searchRequestFn: async () => {
        called = true;
        return [];
      },
    });
    assert.deepEqual(results, []);
    assert.equal(called, false);
  });

  it('propagates source-specific errors safely', async () => {
    await assert.rejects(
      () =>
        searchSingleKotatsuSource({
          sourceId: 'FAIL_SRC',
          query: 'One Piece',
          searchRequestFn: async () => {
            throw new Error('Source timeout');
          },
        }),
      /Source timeout/,
    );
  });
});
