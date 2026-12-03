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
import {
  ensureVerifiedKotatsuSources,
} from '@/services/kotatsuSourceVerification';
import { encodeMediaRouteId, type NormalizedMedia, type NormalizedPage } from '@/types/provider';
import type { SearchResult } from '@/types/search';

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

/**
 * Search across multiple Kotatsu source IDs with bounded concurrency, per-source timeout,
 * and failure isolation.
 */
export async function searchKotatsuSources(params: {
  query: string;
  sourceIds: string[];
  limit?: number;
  maxConcurrency?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  searchSource: (sourceId: string, signal: AbortSignal) => Promise<SearchResult[]>;
}): Promise<SearchResult[]> {
  const {
    sourceIds,
    limit = 20,
    maxConcurrency = 5,
    timeoutMs = 10_000,
    signal,
    searchSource,
  } = params;

  if (sourceIds.length === 0 || signal?.aborted) return [];

  const combined: SearchResult[] = [];
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, maxConcurrency), sourceIds.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < sourceIds.length) {
      if (signal?.aborted) break;
      const sourceId = sourceIds[cursor++];
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const items = await searchSource(sourceId, controller.signal);
        if (!signal?.aborted) {
          combined.push(...items);
        }
      } catch {
        // Isolate per-source failures so other sources continue
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
  });

  await Promise.all(workers);
  return combined.slice(0, limit);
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
      status: 'working',
      statusNote:
        'Requires KOTATSU_PARSER_URL and KOTATSU_PARSER_TOKEN on the backend. Use source picker to select a Kotatsu source before searching.',
      executionMode: 'scraper-backend',
      backendRequired: true,
      health: {},
    },

    async search(query, context) {
      if (context.filter === 'anime' || context.filter === 'novel') return [];

      const verifiedWorkingIds = await ensureVerifiedKotatsuSources({
        fetchSources: fetchKotatsuSources,
        signal: context.signal,
      });

      if (verifiedWorkingIds.length === 0) {
        return [];
      }

      return searchKotatsuSources({
        query,
        sourceIds: verifiedWorkingIds,
        limit: context.limit ?? 20,
        signal: context.signal,
        searchSource: async (kotatsuSourceId, signal) => {
          const encodedQuery = `${kotatsuSourceId}|||${query}`;
          const data = await apiRequest<{
            results: {
              sourceId: string;
              title: string;
              coverUrl?: string;
              status?: string;
              mediaType: string;
              genres?: string[];
              kotatsuSourceId?: string;
              stableId?: number;
              kotatsuUrl?: string;
              kotatsuPublicUrl?: string;
            }[];
          }>(
            `/api/content/search?providerId=${id}&mediaType=manga&q=${encodeURIComponent(encodedQuery)}`,
            { signal },
          );
          return data.results.map((item) => ({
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
            kotatsuSourceId:
              item.kotatsuSourceId ??
              (item.sourceId.includes(':') ? item.sourceId.split(':')[0] : kotatsuSourceId),
            stableId: item.stableId,
            kotatsuUrl: item.kotatsuUrl,
            kotatsuPublicUrl: item.kotatsuPublicUrl,
          }));
        },
      });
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
        kotatsuSourceId: data.kotatsuSourceId ?? (ref.sourceId.includes(':') ? ref.sourceId.split(':')[0] : undefined),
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

