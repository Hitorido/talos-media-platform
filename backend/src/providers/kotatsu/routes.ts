/**
 * Kotatsu image route handler.
 *
 * Receives the page reference from the frontend, fetches the actual image bytes
 * from the private Kotlin service, and streams them back with correct headers.
 *
 * The Kotlin `KOTATSU_INTERNAL_TOKEN` / `KOTATSU_PARSER_TOKEN` never reaches the client.
 * Raw image URLs are never returned to the frontend.
 */

import type { Request, Response } from 'express';
import { ProviderGatewayError } from '../types.js';
import { fetchKotatsuImage, listKotatsuSources, resolveKotatsuManga } from './adapter.js';

export async function kotatsuImageHandler(req: Request, res: Response): Promise<void> {
  const ref = typeof req.query.ref === 'string' ? req.query.ref.trim() : '';
  if (!ref) {
    res.status(400).json({ success: false, error: 'Missing image reference.', code: 'INVALID_REF' });
    return;
  }
  // Extra guard: only the ref query param is allowed
  const allowedKeys = new Set(['ref']);
  for (const key of Object.keys(req.query)) {
    if (!allowedKeys.has(key)) {
      res.status(400).json({ success: false, error: 'Unknown query parameter.', code: 'INVALID_PARAM' });
      return;
    }
  }

  try {
    const { contentType, data } = await fetchKotatsuImage(ref);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Length', data.length);
    res.status(200).end(data);
  } catch (err) {
    if (err instanceof ProviderGatewayError) {
      res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
    } else {
      res.status(502).json({ success: false, error: 'Image fetch failed.' });
    }
  }
}

export async function kotatsuSourcesHandler(_req: Request, res: Response): Promise<void> {
  try {
    const sources = await listKotatsuSources();
    res.json({ success: true, data: { sources } });
  } catch (err) {
    if (err instanceof ProviderGatewayError) {
      res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
    } else {
      res.status(502).json({ success: false, error: 'Could not retrieve Kotatsu sources.' });
    }
  }
}

export async function kotatsuResolveHandler(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : '';
  const stableId = typeof body.stableId === 'number' ? body.stableId : Number(body.stableId);
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const publicUrl = typeof body.publicUrl === 'string' ? body.publicUrl.trim() : undefined;
  const title = typeof body.title === 'string' ? body.title.trim() : undefined;

  if (!sourceId) {
    res.status(400).json({ success: false, error: 'Missing sourceId.', code: 'INVALID_PARAM' });
    return;
  }
  if (!Number.isSafeInteger(stableId) || stableId === 0) {
    res.status(400).json({ success: false, error: 'Invalid stableId.', code: 'INVALID_PARAM' });
    return;
  }
  if (!url) {
    res.status(400).json({ success: false, error: 'Missing url.', code: 'INVALID_PARAM' });
    return;
  }

  try {
    const resolved = await resolveKotatsuManga({ sourceId, stableId, url, publicUrl, title });
    res.json({ success: true, data: resolved });
  } catch (err) {
    if (err instanceof ProviderGatewayError) {
      res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
    } else {
      res.status(502).json({ success: false, error: 'Could not resolve Kotatsu manga.' });
    }
  }
}

