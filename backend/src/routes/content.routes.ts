import { Router } from 'express';
import { imageProxy, videoProxy } from '../media/proxy.js';
import { animeParadisePlaylist } from '../providers/animeparadise/playlist.js';
import { demonicScansImage } from '../providers/demonicscans/image.js';
import { kotatsuImageHandler, kotatsuResolveHandler, kotatsuSourcesHandler } from '../providers/kotatsu/routes.js';
import { mangaPillImage } from '../providers/mangapill/image.js';
import { mangaTownImage } from '../providers/mangatown/image.js';
import { narouDiscovery } from '../providers/narou/discovery.js';
import { novelCodexDiscovery } from '../providers/novelcodex/discovery.js';
import { novelPingDiscovery } from '../providers/novelping/discovery.js';
import { suwayomiImage } from '../providers/suwayomi/adapter.js';
import { tmdbCatalog } from '../providers/tmdb/catalog.js';

import { contentController } from '../controllers/content.controller.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Unified content gateway routes.
 * Provider-specific logic lives in adapters; this router only validates params and delegates.
 */
export const contentRouter = Router();
contentRouter.get('/catalog/:kind', asyncHandler(tmdbCatalog));
contentRouter.get('/suwayomi/image', asyncHandler(suwayomiImage));

contentRouter.get('/proxy/:providerId/image', asyncHandler(imageProxy));
contentRouter.get('/proxy/:providerId/video/:mediaId/:episodeId', asyncHandler(videoProxy));

contentRouter.get('/providers', contentController.listProviders);
contentRouter.get(
  '/animeparadise/:title/:episodeId/:resource',
  asyncHandler(async (req, res) => {
    const result = await animeParadisePlaylist(
      req.params.title,
      req.params.episodeId,
      req.params.resource,
    );
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.type(result.type).send(result.body);
  }),
);
contentRouter.get(
  '/discovery/novelping',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await novelPingDiscovery(req.query.feed) });
  }),
);
contentRouter.get(
  '/discovery/novelcodex',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await novelCodexDiscovery(req.query.feed) });
  }),
);
contentRouter.get(
  '/discovery/narou',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await narouDiscovery(req.query.feed) });
  }),
);
contentRouter.get('/mangapill/image', asyncHandler(mangaPillImage));
contentRouter.get('/mangatown/image', asyncHandler(mangaTownImage));
contentRouter.get('/demonicscans/image', asyncHandler(demonicScansImage));

// Kotatsu parser service routes
// Image bytes are fetched server-side; the frontend never contacts the Kotlin service.
contentRouter.get('/kotatsu/sources', asyncHandler(kotatsuSourcesHandler));
contentRouter.post('/kotatsu/resolve', asyncHandler(kotatsuResolveHandler));
contentRouter.get('/kotatsu/image', asyncHandler(kotatsuImageHandler));

contentRouter.get(
  '/search',
  asyncHandler(async (req, res) => {
    await contentController.search(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId/chapters/:chapterId/pages',
  asyncHandler(async (req, res) => {
    await contentController.getPages(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId/chapters/:chapterId/content',
  asyncHandler(async (req, res) => {
    await contentController.getNovelContent(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId/chapters',
  asyncHandler(async (req, res) => {
    await contentController.getChapters(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId/episodes/:episodeId/playback',
  asyncHandler(async (req, res) => {
    await contentController.getPlayback(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId/episodes',
  asyncHandler(async (req, res) => {
    await contentController.getEpisodes(req, res);
  }),
);

contentRouter.get(
  '/:mediaType/:providerId/:mediaId',
  asyncHandler(async (req, res) => {
    await contentController.getDetails(req, res);
  }),
);
