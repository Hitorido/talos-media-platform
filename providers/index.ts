import { aniListAnimeProvider } from '@/providers/anilist';
import { animeParadiseProvider } from '@/providers/animeparadise';
import { backendComicProvider, backendNovelProvider } from '@/providers/backend-content';
import { backendAnimeProvider } from '@/providers/backend-content/anime';
import { builtinMockProvider } from '@/providers/builtin-mock';
import { jikanAnimeProvider } from '@/providers/jikan';
import { kitsuAnimeProvider } from '@/providers/kitsu';
import { kotatsuProvider } from '@/providers/kotatsu';
import { mangaDexProvider } from '@/providers/mangadex';
import { narouProvider } from '@/providers/narou';
import { novelBackendProvider } from '@/providers/novel-backend';
import { providerRegistry } from '@/providers/registry';
import { Platform } from 'react-native';

let initialized = false;

/** Scraper-backend comic adapters hosted on the Talos Render gateway. */
export const RESTORED_SOURCE_IDS = [
  'animexin',
  'manhuaplus',
  'ao3',
  'wanderinginn',
  'weebcentral',
  'mangapill',
  'mangatown',
  'gdscans',
  'demonicscans',
  'kaliscan',
  'mangajinx',
  'asurascans',
  'novelarrow',
  'novelcodex',
  'novelping',
  'royalroad',
  'donghuastream',
  'animeparadise',
  'valirscans',
  'mgread',
  'comix',
  'nyxscans',
  'vortexscans',
  'roliascan',
  'toongod',
  'comicland',
  'omegascans',
  'toonily',
];

function registerComic(
  id: string,
  name: string,
  note?: string,
  mediaTypes?: ('manga' | 'manhwa' | 'manhua')[],
) {
  const provider = backendComicProvider(id, name);
  provider.definition.executionMode = 'scraper-backend';
  provider.definition.backendRequired =
    Platform.OS === 'web' ||
    !['weebcentral', 'demonicscans', 'kaliscan', 'mangajinx', 'manhuaplus', 'comix', 'toongod', 'toonily'].includes(id);
  if (!provider.definition.backendRequired) provider.definition.executionMode = 'direct-api';
  if (id === 'demonicscans') {
    provider.definition.backendRequired = false;
    provider.definition.executionMode = 'direct-api';
  }
  provider.definition.status = id === 'manhuaplus' ? 'limited' : 'working';
  if (mediaTypes) provider.definition.mediaTypes = mediaTypes;
  provider.definition.statusNote =
    note ??
    'Uses the Talos Render scraper backend. Upstream sites may temporarily fail (403/challenge).';
  providerRegistry.register(provider);
}

export function initializeProviders(): void {
  if (initialized) return;

  providerRegistry.register(builtinMockProvider);
  providerRegistry.register(mangaDexProvider);
  const suwayomi = backendComicProvider('suwayomi', 'Suwayomi');
  suwayomi.definition.status = 'requires-configuration';
  suwayomi.definition.statusNote =
    'Configure a private Suwayomi service and installed sources on the backend.';
  providerRegistry.register(suwayomi);

  registerComic(
    'manhuaplus',
    'ManhuaPlus',
    'Public images verified locally; backend deployment pending.',
  );
  const ao3 = backendNovelProvider('ao3', 'Archive of Our Own');
  ao3.definition.status = 'limited';
  ao3.definition.statusNote =
    'Public work search, chapters and text verified locally. Requires updated backend; restricted works remain unavailable.';
  providerRegistry.register(ao3);
  providerRegistry.register(backendNovelProvider('wanderinginn', 'The Wandering Inn'));
  registerComic('weebcentral', 'WeebCentral');
  registerComic(
    'mangapill',
    'MangaPill',
    'Manga via Talos Render. Source discontinued manhwa support.',
  );
  registerComic('mangatown', 'MangaTown');
  registerComic('gdscans', 'GdScans');
  registerComic('demonicscans', 'DemonicScans');
  registerComic('kaliscan', 'Kaliscan');
  registerComic('mangajinx', 'MangaJinx');
  registerComic(
    'asurascans',
    'Asura Scans',
    'Manhwa via Talos Render. Search route may be limited if the upstream site changes.',
    ['manhwa'],
  );
  registerComic('valirscans', 'ValirScans');
  registerComic('mgread', 'Mgread');
  registerComic('comix', 'Comix');
  registerComic('nyxscans', 'NyxScans');
  registerComic('vortexscans', 'VortexScans');
  registerComic('roliascan', 'RoliaScan');
  registerComic('toongod', 'ToonGod');
  registerComic('comicland', 'Comicland');
  registerComic('omegascans', 'OmegaScans');
  registerComic('toonily', 'Toonily');

  // Kotatsu JVM parser service (1,400+ sources via private Kotlin service)
  providerRegistry.register(kotatsuProvider());

  providerRegistry.register(kitsuAnimeProvider);
  providerRegistry.register(aniListAnimeProvider);
  providerRegistry.register(jikanAnimeProvider);
  providerRegistry.register(animeParadiseProvider);
  providerRegistry.register(backendAnimeProvider('donghuastream', 'DonghuaStream'));
  providerRegistry.register(
    backendAnimeProvider('animexin', 'AnimeXin', {
      website: 'https://animexin.dev',
      statusNote:
        'Public English MP4 links; Soul Land 2 episode 1 verified locally. Deployment and phone verification pending.',
    }),
  );
  providerRegistry.register(novelBackendProvider);
  providerRegistry.register(narouProvider);
  providerRegistry.register(backendNovelProvider('novelarrow', 'NovelArrow'));
  providerRegistry.register(backendNovelProvider('novelcodex', 'NovelCodex.org'));
  providerRegistry.register(backendNovelProvider('novelping', 'NovelPing'));
  providerRegistry.register(backendNovelProvider('royalroad', 'Royal Road'));

  // Placeholder catalog stubs (empty capabilities) are intentionally not registered —
  // they appeared as disabled "Scraper Backend" cards and blocked usable restored adapters.

  initialized = true;
}

export function getDefaultProviderEnabledMap(): Record<string, boolean> {
  initializeProviders();
  const enabled: Record<string, boolean> = {};
  for (const provider of providerRegistry.list()) {
    const id = provider.definition.id;
    if (/consumet/i.test(id)) {
      enabled[id] = false;
      continue;
    }
    enabled[id] =
      RESTORED_SOURCE_IDS.includes(id) ||
      id === 'builtin-mock' ||
      id === 'mangadex' ||
      id === 'kitsu-anime' ||
      id === 'anilist-anime' ||
      id === 'jikan-anime' ||
      id === 'narou';
  }
  return enabled;
}

export { providerRegistry } from '@/providers/registry';
export type { MediaProvider } from '@/providers/types';

