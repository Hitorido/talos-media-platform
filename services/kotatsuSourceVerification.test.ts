// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import assert from 'node:assert/strict';
// @ts-ignore - node:test / node:assert are available in Node 24 test runner
import { beforeEach, describe, it } from 'node:test';

import {
  clearKotatsuVerificationCache,
  getCachedSourceAvailability,
  verifyKotatsuSource,
  verifyKotatsuSources,
  type SourceAvailabilityState,
} from './kotatsuSourceVerification';

describe('kotatsuSourceVerification', () => {
  beforeEach(() => {
    clearKotatsuVerificationCache();
  });

  it('verifies a working source', async () => {
    const state = await verifyKotatsuSource(
      { id: 'MANGADEX', broken: false },
      { verifier: async () => {} },
    );
    assert.equal(state, 'working');
    assert.equal(getCachedSourceAvailability('MANGADEX', false), 'working');
  });

  it('returns broken immediately for upstream-broken sources without calling verifier', async () => {
    let called = false;
    const state = await verifyKotatsuSource(
      { id: 'BROKEN_SRC', broken: true },
      {
        verifier: async () => {
          called = true;
        },
      },
    );
    assert.equal(state, 'broken');
    assert.equal(called, false);
    assert.equal(getCachedSourceAvailability('BROKEN_SRC', true), 'broken');
  });

  it('returns unavailable on request timeout', async () => {
    const state = await verifyKotatsuSource(
      { id: 'SLOW_SRC', broken: false },
      {
        timeoutMs: 25,
        verifier: async (_id, signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('Aborted')));
          }),
      },
    );
    assert.equal(state, 'unavailable');
  });

  it('returns unavailable on network failure', async () => {
    const state = await verifyKotatsuSource(
      { id: 'ERR_SRC', broken: false },
      {
        verifier: async () => {
          throw new Error('Network error');
        },
      },
    );
    assert.equal(state, 'unavailable');
  });

  it('uses cached result on cache hit', async () => {
    let calls = 0;
    const verifier = async () => {
      calls += 1;
    };
    const first = await verifyKotatsuSource({ id: 'CACHED_SRC', broken: false }, { verifier });
    const second = await verifyKotatsuSource({ id: 'CACHED_SRC', broken: false }, { verifier });
    assert.equal(first, 'working');
    assert.equal(second, 'working');
    assert.equal(calls, 1);
  });

  it('re-verifies after cache expiration', async () => {
    let currentTime = 1000;
    let calls = 0;
    const now = () => currentTime;
    const verifier = async () => {
      calls += 1;
    };

    await verifyKotatsuSource(
      { id: 'TTL_SRC', broken: false },
      { verifier, cacheTtlMs: 500, now },
    );
    assert.equal(calls, 1);

    currentTime = 1600;
    assert.equal(getCachedSourceAvailability('TTL_SRC', false, 500, now), 'unknown');

    await verifyKotatsuSource(
      { id: 'TTL_SRC', broken: false },
      { verifier, cacheTtlMs: 500, now },
    );
    assert.equal(calls, 2);
  });

  it('deduplicates in-flight requests for the same source', async () => {
    let calls = 0;
    const verifier = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
    };

    const [a, b] = await Promise.all([
      verifyKotatsuSource({ id: 'DEDUP_SRC', broken: false }, { verifier }),
      verifyKotatsuSource({ id: 'DEDUP_SRC', broken: false }, { verifier }),
    ]);

    assert.equal(a, 'working');
    assert.equal(b, 'working');
    assert.equal(calls, 1);
  });

  it('enforces maximum concurrency', async () => {
    let active = 0;
    let maxObserved = 0;
    const sources = Array.from({ length: 12 }, (_, i) => ({ id: `SRC_${i}`, broken: false }));

    await verifyKotatsuSources(sources, {
      maxConcurrency: 5,
      verifier: async () => {
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
      },
    });

    assert.ok(maxObserved <= 5, `Expected max concurrency <= 5, got ${maxObserved}`);
    assert.ok(maxObserved > 1, 'Expected concurrent execution');
  });

  it('handles partial verification failures in a batch', async () => {
    const updates: Array<{ id: string; state: SourceAvailabilityState }> = [];
    const sources = [
      { id: 'OK_SRC', broken: false },
      { id: 'FAIL_SRC', broken: false },
      { id: 'BROKEN_SRC', broken: true },
    ];

    const results = await verifyKotatsuSources(sources, {
      maxConcurrency: 2,
      onUpdate: (id, state) => updates.push({ id, state }),
      verifier: async (id) => {
        if (id === 'FAIL_SRC') throw new Error('502 Bad Gateway');
      },
    });

    assert.equal(results.get('OK_SRC'), 'working');
    assert.equal(results.get('FAIL_SRC'), 'unavailable');
    assert.equal(results.get('BROKEN_SRC'), 'broken');
    assert.ok(updates.some((u) => u.id === 'OK_SRC' && u.state === 'checking'));
    assert.ok(updates.some((u) => u.id === 'OK_SRC' && u.state === 'working'));
    assert.ok(updates.some((u) => u.id === 'FAIL_SRC' && u.state === 'unavailable'));
  });
});
