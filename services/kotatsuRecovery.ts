/**
 * Automatic Kotatsu reference recovery service (Phase 2.7D).
 *
 * When a temporary Kotatsu manga or chapter reference expires (e.g. after a
 * Kotlin service restart or TTL expiration), this service uses the persisted
 * stable identity (kotatsuSourceId, stableId, kotatsuUrl) to call
 * `POST /api/content/kotatsu/resolve` on the Node.js backend and obtain fresh
 * temporary references.
 *
 * Never calls the Kotlin service directly; never exposes internal tokens.
 */

import { getApiBaseUrl } from '@/lib/apiConfig';
import { ApiError, apiRequestWithWake } from '@/services/api/client';
import { useLibraryStore } from '@/stores/libraryStore';
import { useMangaProgressStore } from '@/stores/mangaProgressStore';
import { useMediaBookmarkStore } from '@/stores/mediaBookmarkStore';
import type { NormalizedChapter, NormalizedMedia } from '@/types/provider';
import { decodeMediaRouteId } from '@/types/provider';

export type KotatsuStableIdentity = {
  kotatsuSourceId: string;
  stableId: number;
  kotatsuUrl: string;
  kotatsuPublicUrl?: string;
  title?: string;
};

export type KotatsuResolvedResult = {
  sourceId: string;
  reference: string;
  stableId: number;
  url: string;
  publicUrl: string;
  title: string;
  coverUrl?: string;
  description?: string;
  genres: string[];
  status?: string;
  author?: string;
  chapters: {
    id: string;
    providerId: string;
    mediaId: string;
    title: string;
    chapterNumber: number;
    volumeNumber?: number;
    releaseDate?: string;
    language: string;
  }[];
};

// In-flight deduplication map keyed by `${kotatsuSourceId}:${stableId}`
const inFlightRecoveries = new Map<string, Promise<KotatsuResolvedResult>>();

// Maps an old routeId (e.g. "kotatsu:MANGADEX%3Aold-uuid") to the latest
// recovered backend sourceId (e.g. "MANGADEX:new-uuid") in this session.
const recoveredSourceIdByRouteId = new Map<string, string>();

export function getRecoveredKotatsuSourceId(routeId: string): string | undefined {
  return recoveredSourceIdByRouteId.get(routeId);
}

export function clearRecoveredKotatsuCache(): void {
  recoveredSourceIdByRouteId.clear();
  inFlightRecoveries.clear();
}

/**
 * True only when the error is a 404 from the Kotatsu provider indicating an
 * expired or missing temporary reference (not a network outage or 5xx).
 */
export function isExpiredKotatsuReferenceError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status !== 404) return false;
  return /expired|not found|reference/i.test(error.message);
}

/**
 * Look up persisted stable Kotatsu identity for a routeId across
 * libraryStore, mangaProgressStore, and mediaBookmarkStore.
 */
export function findPersistedKotatsuIdentity(routeId: string): KotatsuStableIdentity | null {
  const media = useLibraryStore.getState().media[routeId];
  if (
    media?.kotatsuSourceId &&
    typeof media.stableId === 'number' &&
    media.stableId !== 0 &&
    media.kotatsuUrl
  ) {
    return {
      kotatsuSourceId: media.kotatsuSourceId,
      stableId: media.stableId,
      kotatsuUrl: media.kotatsuUrl,
      kotatsuPublicUrl: media.kotatsuPublicUrl,
      title: media.title,
    };
  }

  const progress = useMangaProgressStore.getState().progressByManga[routeId];
  if (
    progress?.kotatsuSourceId &&
    typeof progress.stableId === 'number' &&
    progress.stableId !== 0 &&
    progress.kotatsuUrl
  ) {
    return {
      kotatsuSourceId: progress.kotatsuSourceId,
      stableId: progress.stableId,
      kotatsuUrl: progress.kotatsuUrl,
      kotatsuPublicUrl: progress.kotatsuPublicUrl,
    };
  }

  const bookmark = useMediaBookmarkStore
    .getState()
    .bookmarks.find(
      (b) =>
        b.mediaId === routeId &&
        b.kotatsuSourceId &&
        typeof b.stableId === 'number' &&
        b.stableId !== 0 &&
        b.kotatsuUrl,
    );
  if (bookmark?.kotatsuSourceId && bookmark.stableId && bookmark.kotatsuUrl) {
    return {
      kotatsuSourceId: bookmark.kotatsuSourceId,
      stableId: bookmark.stableId,
      kotatsuUrl: bookmark.kotatsuUrl,
      kotatsuPublicUrl: bookmark.kotatsuPublicUrl,
    };
  }

  return null;
}

/**
 * Recover fresh Kotatsu manga and chapter references via `POST /api/content/kotatsu/resolve`.
 * Deduplicates concurrent requests for the same manga.
 */
export async function recoverKotatsuManga(
  routeId: string,
  identityOverride?: KotatsuStableIdentity,
): Promise<KotatsuResolvedResult> {
  const identity = identityOverride ?? findPersistedKotatsuIdentity(routeId);
  if (!identity) {
    throw new Error(
      'This saved Kotatsu manga does not have recovery metadata. Please search for it again.',
    );
  }

  const dedupeKey = `${identity.kotatsuSourceId}:${identity.stableId}`;
  const existing = inFlightRecoveries.get(dedupeKey);
  if (existing) return existing;

  const promise = (async () => {
    const data = await apiRequestWithWake<KotatsuResolvedResult>('/api/content/kotatsu/resolve', {
      method: 'POST',
      body: {
        sourceId: identity.kotatsuSourceId,
        stableId: identity.stableId,
        url: identity.kotatsuUrl,
        ...(identity.kotatsuPublicUrl ? { publicUrl: identity.kotatsuPublicUrl } : {}),
        ...(identity.title ? { title: identity.title } : {}),
      },
    });

    if (!data?.sourceId || !data?.reference || !Array.isArray(data?.chapters)) {
      throw new Error('Kotatsu recovery returned an invalid response.');
    }

    recoveredSourceIdByRouteId.set(routeId, data.sourceId);

    // Update persisted library metadata if this manga is in the library store,
    // preserving custom cover overrides and membership.
    const lib = useLibraryStore.getState();
    const existingMedia = lib.media[routeId];
    if (existingMedia) {
      lib.rememberMedia({
        ...existingMedia,
        title: data.title || existingMedia.title,
        genres: data.genres?.length ? data.genres : existingMedia.genres,
        kotatsuSourceId: identity.kotatsuSourceId,
        stableId: data.stableId || identity.stableId,
        kotatsuUrl: data.url || identity.kotatsuUrl,
        kotatsuPublicUrl: data.publicUrl || identity.kotatsuPublicUrl,
      });
    }

    return data;
  })().finally(() => {
    inFlightRecoveries.delete(dedupeKey);
  });

  inFlightRecoveries.set(dedupeKey, promise);
  return promise;
}

export function resolvedToNormalizedMedia(
  routeId: string,
  resolved: KotatsuResolvedResult,
  identity: KotatsuStableIdentity,
): NormalizedMedia {
  const ref = decodeMediaRouteId(routeId) ?? { providerId: 'kotatsu', sourceId: resolved.sourceId };
  const coverUrl = resolved.coverUrl?.startsWith('/api/content/kotatsu/image?')
    ? getApiBaseUrl() + resolved.coverUrl
    : (resolved.coverUrl ?? '');
  return {
    ref: { providerId: ref.providerId, sourceId: resolved.sourceId },
    mediaType: 'manga',
    title: resolved.title,
    description: resolved.description,
    coverUrl,
    genres: resolved.genres ?? [],
    status: resolved.status,
    author: resolved.author,
    kotatsuSourceId: identity.kotatsuSourceId,
    stableId: resolved.stableId,
    kotatsuUrl: resolved.url,
    kotatsuPublicUrl: resolved.publicUrl,
  };
}

export function resolvedToNormalizedChapters(
  resolved: KotatsuResolvedResult,
): NormalizedChapter[] {
  return resolved.chapters.map((c) => ({
    id: c.id,
    number: c.chapterNumber,
    title: c.title,
    releaseDate: c.releaseDate,
    language: c.language,
    volumeNumber: c.volumeNumber,
  }));
}

/**
 * Safely match an expired chapterId against freshly recovered chapters.
 * Only matches by unique chapterNumber; never guesses by title alone.
 */
export function matchRecoveredChapterId(
  routeId: string,
  expiredChapterId: string,
  freshChapters: NormalizedChapter[],
): string | null {
  if (freshChapters.some((c) => c.id === expiredChapterId)) {
    return expiredChapterId;
  }

  const progress = useMangaProgressStore.getState().progressByManga[routeId];
  let targetNumber =
    progress?.chapterId === expiredChapterId ? progress.chapterNumber : undefined;

  if (typeof targetNumber !== 'number' || !Number.isFinite(targetNumber)) {
    const bookmark = useMediaBookmarkStore
      .getState()
      .bookmarks.find(
        (b) =>
          b.mediaId === routeId &&
          b.unitId === expiredChapterId &&
          typeof b.chapterNumber === 'number' &&
          Number.isFinite(b.chapterNumber),
      );
    targetNumber = bookmark?.chapterNumber;
  }

  if (typeof targetNumber !== 'number' || !Number.isFinite(targetNumber)) {
    return null;
  }

  const matches = freshChapters.filter((c) => c.number === targetNumber);
  if (matches.length !== 1) {
    return null;
  }
  return matches[0].id;
}
