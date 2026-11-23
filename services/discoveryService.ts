import { getApiBaseUrl } from '@/lib/apiConfig';
import { mapMangaDexToNormalized, type MangaDexManga } from '@/providers/mangadex/client';
import { settleProviderSearches } from '@/services/providerSearch';
import { useProviderHealthStore } from '@/stores/providerHealthStore';
import type { BaseContent, ComicFormat } from '@/types/content';
import { encodeMediaRouteId } from '@/types/provider';
import type { NovelLanguage } from '@/utils/novelLanguage';

export type DiscoveryItem = BaseContent & {
  genres?: string[];
  providerId: string;
  sourceId: string;
  sourceName: string;
  signal: string;
  comicFormat?: ComicFormat;
  status?: string;
  episodeCount?: number;
  chapterCount?: number;
  alternativeTitles?: string[];
};
export type DiscoveryMovieItem = Omit<DiscoveryItem, 'type'> & { type: 'movie' };
export type DiscoverySection = {
  id: string;
  title: string;
  items: (DiscoveryItem | DiscoveryMovieItem)[];
  unavailable?: boolean;
};
const feedSections = [
  ['popularManga', 'Popular'],
  ['recentManga', 'Newly Updated'],
  ['popularNovels', 'Popular'],
  ['recentNovels', 'Newly Updated'],
  ['popularAnime', 'Popular'],
  ['recentAnime', 'Newly Updated'],
  ['genresManga', 'Discover'],
  ['genresNovels', 'Discover'],
  ['genresAnime', 'Discover'],
  ['popular', 'Popular'],
  ['recent', 'Newly Updated'],
  ['discover', 'Discover'],
];
const sections = [
  ['popular', 'Popular'],
  ['recent', 'Newly Updated'],
  ['discover', 'Discover'],
];
export const emptyDiscovery = (): DiscoverySection[] =>
  sections.map(([id, title]) => ({ id, title, items: [] }));
async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const isGateway = url.startsWith(getApiBaseUrl() + '/api/content/');
      throw new Error(
        isGateway && typeof failure?.error === 'string'
          ? failure.error
          : 'Discovery HTTP ' + response.status,
      );
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
function unique(items: (DiscoveryItem | DiscoveryMovieItem)[]) {
  return [...new Map(items.map((item) => [item.providerId + ':' + item.sourceId, item])).values()];
}
function interleave(groups: (DiscoveryItem | DiscoveryMovieItem)[][]) {
  const mixed: (DiscoveryItem | DiscoveryMovieItem)[] = [];
  const longest = Math.max(0, ...groups.map((group) => group.length));
  for (let index = 0; index < longest; index++)
    for (const group of groups) if (group[index]) mixed.push(group[index]);
  return unique(mixed).slice(0, 12);
}
const cache = new Map<string, { expires: number; value: DiscoverySection[] }>();
const pending = new Map<string, Promise<DiscoverySection[]>>();
type Anime = {
  genres?: string[];
  id: number;
  status?: string;
  episodes?: number;
  isAdult?: boolean;
  title: { english?: string; romaji?: string };
  coverImage?: { large?: string };
};
const animeFields =
  'id status episodes isAdult genres title { english romaji } coverImage { large }';
const animeQuery =
  'query { trending: Page(perPage: 12) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ' +
  animeFields +
  ' } } recent: Page(perPage: 20) { airingSchedules(notYetAired: false, sort: TIME_DESC) { airingAt episode media { ' +
  animeFields +
  ' } } } seed: Media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { title { english romaji } recommendations(perPage: 12, sort: RATING_DESC) { nodes { mediaRecommendation { ' +
  animeFields +
  ' } } } } }';
function animeItem(media: Anime, signal: string): DiscoveryItem[] {
  return media && !media.isAdult
    ? [
        {
          id: encodeMediaRouteId('anilist-anime', String(media.id)),
          sourceId: String(media.id),
          providerId: 'anilist-anime',
          sourceName: 'AniList',
          title: media.title.english || media.title.romaji || 'Untitled',
          coverUrl: media.coverImage?.large || '',
          type: 'anime',
          status: media.status,
          episodeCount: media.episodes,
          genres: media.genres,
          signal,
        },
      ]
    : [];
}

/** Bounded selected feed operations; never query every installed source. */
export function getDiscovery(
  enabled: Record<string, boolean>,
  refresh = false,
  _novelLanguage: NovelLanguage = 'en',
): Promise<DiscoverySection[]> {
  const novelLanguage: NovelLanguage = 'en';
  const key =
    getApiBaseUrl() +
    '|' +
    novelLanguage +
    '|' +
    ['mangadex', 'novelcodex', 'novelping', 'anilist-anime'].filter((id) => enabled[id]).join(',');
  if (refresh) cache.delete(key);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value);
  if (pending.has(key)) return pending.get(key)!;
  const operation = (async () => {
    const output: DiscoverySection[] = feedSections.map(([id, title]) => ({
      id,
      title,
      items: [] as (DiscoveryItem | DiscoveryMovieItem)[],
    }));
    const set = (id: string, items: (DiscoveryItem | DiscoveryMovieItem)[]) => {
      const section = output.find((section) => section.id === id)!;
      section.items = unique(
        [...section.items, ...items].sort(
          (a, b) => Number(a.providerId === 'narou') - Number(b.providerId === 'narou'),
        ),
      );
    };
    const jobs: { providerId: string; sections: string[]; run: () => Promise<void> }[] = [];
    if (enabled.mangadex)
      for (const [section, order, signal] of [
        ['popularManga', 'followedCount', 'Follower popularity'],
        ['recentManga', 'latestUploadedChapter', 'Latest chapter uploads'],
      ])
        jobs.push({
          providerId: 'mangadex',
          sections: [section],
          run: async () => {
            const params = new URLSearchParams();
            params.set('limit', '12');
            params.append('includes[]', 'cover_art');
            params.set('order[' + order + ']', 'desc');
            ['safe', 'suggestive', 'erotica', 'pornographic'].forEach((rating) => {
              params.append('contentRating[]', rating);
            });
            params.append('availableTranslatedLanguage[]', 'en');
            let orderedIds: string[] = [];
            if (section === 'recentManga') {
              const chapters = await request<{
                data: { relationships: { type: string; id: string }[] }[];
              }>(
                'https://api.mangadex.org/chapter?limit=60&translatedLanguage[]=en&order[readableAt]=desc&includeEmptyPages=0&includeExternalUrl=0&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic',
              );
              orderedIds = [
                ...new Set(
                  chapters.data.flatMap((chapter) =>
                    chapter.relationships
                      .filter((ref) => ref.type === 'manga')
                      .map((ref) => ref.id),
                  ),
                ),
              ].slice(0, 12);
              if (!orderedIds.length) {
                set(section, []);
                return;
              }
              params.delete('order[' + order + ']');
              for (const id of orderedIds) params.append('ids[]', id);
            }
            const data = await request<{ data: MangaDexManga[] }>(
              'https://api.mangadex.org/manga?' + params,
            );
            if (orderedIds.length)
              data.data.sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id));
            set(
              section,
              data.data.map((media) => {
                const normalized = mapMangaDexToNormalized(media);
                return {
                  id: encodeMediaRouteId('mangadex', media.id),
                  sourceId: media.id,
                  providerId: 'mangadex',
                  sourceName: 'MangaDex',
                  title: normalized.title,
                  genres: normalized.genres,
                  coverUrl: normalized.coverUrl,
                  type: 'manga',
                  comicFormat: normalized.comicFormat,
                  status: normalized.status,
                  signal,
                  alternativeTitles: normalized.altTitles,
                };
              }),
            );
          },
        });
    for (const novelProvider of ['novelcodex', 'novelping'])
      if (enabled[novelProvider])
        for (const [section, feed] of [
          ['popularNovels', 'popular'],
          ['recentNovels', 'updated'],
        ])
          jobs.push({
            providerId: novelProvider,
            sections: [section],
            run: async () => {
              const data = await request<{
                data: {
                  results: { sourceId: string; title: string; coverUrl: string; signal: string }[];
                };
              }>(getApiBaseUrl() + '/api/content/discovery/' + novelProvider + '?feed=' + feed);
              set(
                section,
                data.data.results.map((item) => ({
                  id: encodeMediaRouteId(novelProvider, item.sourceId),
                  sourceId: item.sourceId,
                  providerId: novelProvider,
                  sourceName: novelProvider === 'novelcodex' ? 'NovelCodex.org' : 'NovelPing',
                  title: item.title,
                  coverUrl: item.coverUrl,
                  type: 'novel',
                  signal: item.signal,
                  alternativeTitles: (item as any).alternativeTitles,
                })),
              );
            },
          });
    if (enabled['anilist-anime'])
      jobs.push({
        providerId: 'anilist-anime',
        sections: ['popularAnime', 'recentAnime', 'genresAnime'],
        run: async () => {
          const payload = await request<{
            errors?: { message: string }[];
            data: {
              trending: { media: Anime[] };
              recent: { airingSchedules: { episode: number; media: Anime }[] };
              seed: {
                title: { english?: string; romaji: string };
                recommendations: { nodes: { mediaRecommendation: Anime }[] };
              };
            };
          }>('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: animeQuery }),
          });
          if (payload.errors?.length) throw new Error(payload.errors[0].message);
          const data = payload.data;
          set(
            'popularAnime',
            data.trending.media.flatMap((media) => animeItem(media, 'Trending')),
          );
          set(
            'recentAnime',
            data.recent.airingSchedules.flatMap((entry) =>
              animeItem(entry.media, 'Recently aired - Episode ' + entry.episode),
            ),
          );
          set(
            'genresAnime',
            data.seed?.recommendations.nodes.flatMap((entry) =>
              animeItem(
                entry.mediaRecommendation,
                'Related to ' + (data.seed.title.english || data.seed.title.romaji),
              ),
            ) || [],
          );
        },
      });
    for (const [section, feed] of [
      ['popular', 'popular'],
      ['discover', 'trending'],
      ['recent', 'now_playing'],
    ])
      jobs.push({
        providerId: 'tmdb-movies',
        sections: [section],
        run: async () => {
          const data = await request<{
            data: {
              items: { id: string; title: string; coverUrl: string; genres: string[] }[];
            };
          }>(getApiBaseUrl() + '/api/content/catalog/movies?feed=' + feed);
          set(
            section,
            data.data.items.map((item) => ({
              id: encodeMediaRouteId('tmdb-movies', item.id),
              sourceId: item.id,
              providerId: 'tmdb-movies',
              sourceName: 'TMDB',
              title: item.title,
              coverUrl: item.coverUrl,
              type: 'movie',
              genres: item.genres,
              signal:
                feed === 'popular'
                  ? 'Popular'
                  : feed === 'now_playing'
                    ? 'Now playing'
                    : 'Trending',
            })),
          );
        },
      });
    await settleProviderSearches(jobs, async (job) => {
      const start = Date.now();
      try {
        await job.run();
        useProviderHealthStore.getState().recordSuccess(job.providerId, Date.now() - start);
      } catch (error) {
        for (const id of job.sections)
          output.find((section) => section.id === id)!.unavailable = true;
        useProviderHealthStore
          .getState()
          .recordFailure(
            job.providerId,
            error instanceof Error ? error.message : 'Discovery unavailable',
            Date.now() - start,
          );
      }
    });
    const combined = sections.map(([id, title]) => {
      const sourceIds =
        id === 'popular'
          ? ['popularManga', 'popularNovels', 'popularAnime', 'popular']
          : id === 'recent'
            ? ['recentManga', 'recentNovels', 'recentAnime']
            : ['genresManga', 'genresNovels', 'genresAnime', 'discover'];
      const sourceSections = sourceIds.map((sourceId) =>
        output.find((item) => item.id === sourceId)!,
      );
      return {
        id,
        title,
        items: interleave(sourceSections.map((sourceSection) => sourceSection.items)),
        unavailable: sourceSections.every((sourceSection) => sourceSection.unavailable),
      };
    });
    for (const section of combined) if (section.items.length) section.unavailable = false;
    if (cache.size >= 4) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires: Date.now() + 120000, value: combined });
    return combined;
  })();
  pending.set(key, operation);
  void operation.then(
    () => pending.delete(key),
    () => pending.delete(key),
  );
  return operation;
}
