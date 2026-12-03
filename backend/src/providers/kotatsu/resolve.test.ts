import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { ENV } from '../../config/env.js';
import { resolveKotatsuManga } from './adapter.js';
import { kotatsuResolveHandler } from './routes.js';

function mockRes() {
  const res: {
    statusCode: number;
    body: unknown;
    status: (code: number) => typeof res;
    json: (payload: unknown) => typeof res;
  } = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('resolveKotatsuManga: valid request maps response and sends Bearer token', async () => {
  const prevUrl = ENV.KOTATSU_PARSER_URL;
  const prevToken = ENV.KOTATSU_PARSER_TOKEN;
  const prevFetch = globalThis.fetch;
  ENV.KOTATSU_PARSER_URL = 'http://127.0.0.1:10000';
  ENV.KOTATSU_PARSER_TOKEN = 'test-internal-token-32-chars-minimum';

  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
    capturedBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(
      JSON.stringify({
        manga: {
          reference: '11111111-1111-1111-1111-111111111111',
          id: 987654321,
          title: 'Test Manga',
          url: '/title/test-manga',
          publicUrl: 'https://example.com/title/test-manga',
          coverUrl: 'https://example.com/cover.jpg',
          largeCoverUrl: null,
          description: 'Desc',
          authors: ['Author A'],
          genres: ['Action'],
          contentType: 'MANGA',
          contentRating: null,
          status: 'ONGOING',
        },
        chapters: [
          {
            reference: '22222222-2222-2222-2222-222222222222',
            id: 101,
            title: 'Ch 1',
            number: 1,
            volume: 0,
            branch: null,
            scanlator: null,
            uploadDate: 0,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const result = await resolveKotatsuManga({
      sourceId: 'MANGADEX',
      stableId: 987654321,
      url: '/title/test-manga',
      publicUrl: 'https://example.com/title/test-manga',
      title: 'Test Manga',
    });
    assert.equal(capturedAuth, 'Bearer test-internal-token-32-chars-minimum');
    assert.equal(capturedBody.sourceId, 'MANGADEX');
    assert.equal(capturedBody.stableId, 987654321);
    assert.equal(capturedBody.url, '/title/test-manga');
    assert.equal(result.sourceId, 'MANGADEX:11111111-1111-1111-1111-111111111111');
    assert.equal(result.reference, '11111111-1111-1111-1111-111111111111');
    assert.equal(result.stableId, 987654321);
    assert.equal(result.chapters.length, 1);
    assert.equal(result.chapters[0].id, 'MANGADEX:22222222-2222-2222-2222-222222222222');
  } finally {
    globalThis.fetch = prevFetch;
    ENV.KOTATSU_PARSER_URL = prevUrl;
    ENV.KOTATSU_PARSER_TOKEN = prevToken;
  }
});

test('resolveKotatsuManga: maps Kotlin HTTP 400 and timeout', async () => {
  const prevUrl = ENV.KOTATSU_PARSER_URL;
  const prevToken = ENV.KOTATSU_PARSER_TOKEN;
  const prevFetch = globalThis.fetch;
  ENV.KOTATSU_PARSER_URL = 'http://127.0.0.1:10000';
  ENV.KOTATSU_PARSER_TOKEN = 'test-internal-token-32-chars-minimum';

  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Stable ID does not match manga URL for this source.' }), {
        status: 400,
      })) as typeof fetch;

    await assert.rejects(
      () =>
        resolveKotatsuManga({
          sourceId: 'MANGADEX',
          stableId: 123,
          url: '/title/wrong',
        }),
      (err: { statusCode?: number; message?: string }) =>
        err.statusCode === 400 && /Stable ID/.test(err.message ?? ''),
    );

    globalThis.fetch = (async () => {
      const err = new Error('Timed out');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    await assert.rejects(
      () =>
        resolveKotatsuManga({
          sourceId: 'MANGADEX',
          stableId: 123,
          url: '/title/test',
        }),
      (err: { statusCode?: number; code?: string }) =>
        err.statusCode === 504 && err.code === 'TIMEOUT',
    );
  } finally {
    globalThis.fetch = prevFetch;
    ENV.KOTATSU_PARSER_URL = prevUrl;
    ENV.KOTATSU_PARSER_TOKEN = prevToken;
  }
});

test('kotatsuResolveHandler: rejects missing fields and invalid stableId', async () => {
  const res1 = mockRes();
  await kotatsuResolveHandler({ body: { stableId: 123, url: '/x' } } as unknown as Request, res1 as unknown as Response);
  assert.equal(res1.statusCode, 400);

  const res2 = mockRes();
  await kotatsuResolveHandler({ body: { sourceId: 'MANGADEX', stableId: 0, url: '/x' } } as unknown as Request, res2 as unknown as Response);
  assert.equal(res2.statusCode, 400);

  const res3 = mockRes();
  await kotatsuResolveHandler({ body: { sourceId: 'MANGADEX', stableId: 123 } } as unknown as Request, res3 as unknown as Response);
  assert.equal(res3.statusCode, 400);
});
