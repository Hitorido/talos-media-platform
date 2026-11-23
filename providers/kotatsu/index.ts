/**
 * Kotatsu frontend provider.
 *
 * Uses the standard backendComicProvider pattern. The Kotatsu adapter on the
 * Node.js backend handles reference encoding/decoding and image proxying.
 *
 * Search requires a Kotatsu source ID (e.g. "MANGADEX", "WEBTOONS").
 * The source ID is supplied by the Kotatsu source picker UI via a special
 * query prefix: "SOURCEID|||actual search query".
 *
 * This module also exports helpers for the source picker UI.
 */
import { getApiBaseUrl } from '@/lib/apiConfig';
import type { MediaProvider } from '@/providers/types';
import { apiRequestWithWake as apiRequest } from '@/services/api/client';
import { encodeMediaRouteId, type NormalizedMedia, type NormalizedPage } from '@/types/provider';

export type KotatsuSource = {
  id: string;
  name: string;
  locale: string;
  contentType: string;
  broken: boolean;
  domain: string;
};

/** Fetch the full Kotatsu source catalog from the Node.js backend. */
export async function fetchKotatsuSources(signal?: AbortSignal): Promise<KotatsuSource[]> {
  const data = await apiRequest<{ sources: KotatsuSource[] }>('/api/content/kotatsu/sources', {
    signal,
  });
  return data.sources;
}

// Kotatsu source ID state for search context
let currentKotatsuSourceId: string | null = null;

export function setKotatsuSourceId(sourceId: string | null): void {
  currentKotatsuSourceId = sourceId;
}

export function getKotatsuSourceId(): string | null {
  return currentKotatsuSourceId;
}

/**
 * Build the Kotatsu frontend provider.
 *
 * The sourceId passed through the system encodes both the Kotatsu source ID and
 * the opaque reference UUID: "MANGADEX:xxxxxxxx-xxxx-...".
 */
export function kotatsuProvider(): MediaProvider {
  const id = 'kotatsu';
  const name = 'Kotatsu';

  const imageUrl = (url: string): string => {
    if (url.startsWith('/api/content/kotatsu/image?')) return getApiBaseUrl() + url;
    return url;
  };

  const route = (sourceId: string) =>
    `/api/content/manga/${id}/${encodeURIComponent(sourceId)}`;

  return {
    definition: {
      id,
      name,
      description: 'Kotatsu parser service — 1,400+ manga/manhwa/manhua sources.',
      mediaTypes: ['manga', 'manhwa', 'manhua'],
      capabilities: ['search', 'details', 'chapters', 'pages'],
      status: 'requires-configuration',
      statusNote:
        'Requires KOTATSU_PARSER_URL and KOTATSU_PARSER_TOKEN on the backend. Use source picker to select a Kotatsu source before searching.',
      executionMode: 'scraper-backend',
      backendRequired: true,
      health: {},
    },

    async search(query, context) {
      if (context.filter === 'anime' || context.filter === 'novel') return [];
      
      // Kotatsu requires a source selection - use the Kotatsu source picker UI
      const kotatsuSourceId = getKotatsuSourceId();
      if (!kotatsuSourceId) {
        // No source selected - return empty results
        return [];
      }

      // Encode query as "SOURCEID|||realQuery" for the backend adapter
      const encodedQuery = `${kotatsuSourceId}|||${query}`;
      
      const data = await apiRequest<{
        results: {
          sourceId: string;
          title: string;
          coverUrl?: string;
          status?: string;
          mediaType: string;
          genres?: string[];
        }[];
      }>(
        `/api/content/search?providerId=${id}&mediaType=manga&q=${encodeURIComponent(encodedQuery)}`,
        { signal: context.signal },
      );
      return data.results.slice(0, context.limit ?? 20).map((item) => ({
        id: encodeMediaRouteId(id, item.sourceId),
        providerId: id,
        sourceId: item.sourceId,
        title: item.title,
        status: item.status,
        coverUrl: imageUrl(item.coverUrl ?? ''),
        type: 'manga' as const,
        comicFormat: (
          ['manhwa', 'manhua'].includes(item.mediaType) ? item.mediaType : 'manga'
        ) as 'manga' | 'manhwa' | 'manhua',
        subtitle: name,
        tags: [name, ...(item.genres ?? [])],
      }));
    },

    async getDetails(ref) {
      const data = await apiRequest<Omit<NormalizedMedia, 'ref'> & { genres?: string[] }>(
        route(ref.sourceId),
      );
      return {
        ...data,
        ref,
        genres: data.genres ?? [],
        coverUrl: imageUrl(data.coverUrl ?? ''),
      };
    },

    async getChapters(ref) {
      const data = await apiRequest<{
        chapters: {
          id: string;
          chapterNumber: number;
          title: string;
          language?: string;
          releaseDate?: string;
        }[];
      }>(`${route(ref.sourceId)}/chapters`);
      return data.chapters.map((c) => ({ ...c, number: c.chapterNumber }));
    },

    async getChapterPages(ref, chapterId) {
      const data = await apiRequest<{ pages: NormalizedPage[] }>(
        `${route(ref.sourceId)}/chapters/${encodeURIComponent(chapterId)}/pages`,
      );
      return data.pages.map((page) => ({ ...page, imageUrl: imageUrl(page.imageUrl) }));
    },
  };
}

