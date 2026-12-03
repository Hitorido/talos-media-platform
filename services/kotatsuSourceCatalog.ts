import { encodeMediaRouteId } from '@/types/provider';
import type { SearchResult } from '@/types/search';

export type RawKotatsuSearchItem = {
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
};

export type SearchSingleSourceParams = {
  sourceId: string;
  query: string;
  signal?: AbortSignal;
  searchRequestFn?: (encodedQuery: string, signal?: AbortSignal) => Promise<RawKotatsuSearchItem[]>;
  resolveImageUrl?: (url: string) => string;
};

async function defaultSearchRequest(
  encodedQuery: string,
  signal?: AbortSignal,
): Promise<RawKotatsuSearchItem[]> {
  const { apiRequestWithWake } = require('@/services/api/client') as typeof import('@/services/api/client');
  const data = await apiRequestWithWake<{ results: RawKotatsuSearchItem[] }>(
    `/api/content/search?providerId=kotatsu&mediaType=manga&q=${encodeURIComponent(encodedQuery)}`,
    { signal },
  );
  return data.results ?? [];
}

function defaultResolveImageUrl(url: string): string {
  if (!url.startsWith('/api/content/kotatsu/image?')) return url;
  const { getApiBaseUrl } = require('@/lib/apiConfig') as typeof import('@/lib/apiConfig');
  return getApiBaseUrl() + url;
}

/**
 * Search within a single Kotatsu source using the verified `SOURCEID|||query` contract.
 * Preserves each result's source identity metadata.
 */
export async function searchSingleKotatsuSource(
  params: SearchSingleSourceParams,
): Promise<SearchResult[]> {
  const { sourceId, query, signal } = params;
  const trimmedQuery = query.trim();
  if (!sourceId || !trimmedQuery || signal?.aborted) {
    return [];
  }

  const encodedQuery = `${sourceId}|||${trimmedQuery}`;
  const searchFn = params.searchRequestFn ?? defaultSearchRequest;
  const resolveImage = params.resolveImageUrl ?? defaultResolveImageUrl;

  const rawItems = await searchFn(encodedQuery, signal);
  if (signal?.aborted) return [];

  return rawItems.map((item) => ({
    id: encodeMediaRouteId('kotatsu', item.sourceId),
    providerId: 'kotatsu',
    sourceId: item.sourceId,
    title: item.title,
    status: item.status,
    coverUrl: resolveImage(item.coverUrl ?? ''),
    type: 'manga' as const,
    comicFormat: (
      ['manhwa', 'manhua'].includes(item.mediaType) ? item.mediaType : 'manga'
    ) as 'manga' | 'manhwa' | 'manhua',
    subtitle: sourceId,
    tags: ['Kotatsu', ...(item.genres ?? [])],
    kotatsuSourceId:
      item.kotatsuSourceId ??
      (item.sourceId.includes(':') ? item.sourceId.split(':')[0] : sourceId),
    stableId: item.stableId,
    kotatsuUrl: item.kotatsuUrl,
    kotatsuPublicUrl: item.kotatsuPublicUrl,
  }));
}
