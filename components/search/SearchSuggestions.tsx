import { Text } from '@/components/ui';
import { PopPressable as Pressable } from '@/components/ui/PopPressable';
import { useMediaCover } from '@/hooks/useMediaCover';
import { animeDetailsHref, mangaDetailsHref, novelDetailsHref } from '@/lib/routes';
import {
    getDiscovery,
    type DiscoveryItem,
    type DiscoveryMovieItem,
} from '@/services/discoveryService';
import { searchTitleKey } from '@/services/searchGrouping';
import { useProviderStore } from '@/stores/providerStore';
import type { SearchFilter, SearchResult } from '@/types/search';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, ScrollView, View } from 'react-native';

export function selectSearchSuggestions(
  items: (DiscoveryItem | DiscoveryMovieItem)[],
  results: SearchResult[],
  filter: SearchFilter,
  query: string,
  sourceId?: string | null,
  genre?: string,
) {
  const accepts = (item: DiscoveryItem | SearchResult) =>
    filter === 'all' ||
    (filter === 'anime' && item.type === 'anime') ||
    (filter === 'novel' && item.type === 'novel') ||
    (item.type === 'manga' && (item.comicFormat ?? 'manga') === filter);
  const resultTitles = new Set(query.trim() ? results.map(searchTitleKey) : []);
  const pool = items.filter(
    (item): item is DiscoveryItem =>
      item.type !== 'movie' &&
      accepts(item) &&
      (!sourceId || item.providerId === sourceId) &&
      (!genre || genre === 'All genres' || (item.genres ?? []).includes(genre)) &&
      !resultTitles.has(searchTitleKey(item)),
  );
  return [...new Map(pool.map((item) => [searchTitleKey(item), item])).values()].slice(0, 6);
}
export function SearchSuggestions({
  filter,
  query,
  results,
  sourceId,
  genre,
}: {
  filter: SearchFilter;
  query: string;
  results: SearchResult[];
  sourceId?: string | null;
  genre?: string;
}) {
  const enabled = useProviderStore((s) => s.enabled),
    router = useRouter();
  const [items, setItems] = useState<(DiscoveryItem | DiscoveryMovieItem)[]>([]);
  useEffect(() => {
    let current = true;
    getDiscovery(enabled).then(
      (sections) => {
        if (current) setItems(sections.flatMap((section) => section.items));
      },
      () => {
        if (current) setItems([]);
      },
    );
    return () => {
      current = false;
    };
  }, [enabled]);
  const suggestions = selectSearchSuggestions(
    items,
    results,
    filter,
    query,
    sourceId,
    genre,
  ).filter((item) => enabled[item.providerId]);
  return (
    <View className="gap-2">
      <Text variant="caption" tone="muted">
        {query.trim() && results.length
          ? 'More to explore'
          : query.trim()
            ? 'Explore while searching'
            : 'Find your next favorite'}
      </Text>
      {suggestions.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 8 }}
        >
          {suggestions.map((item) => (
            <SuggestionCard
              key={item.id}
              item={item}
              onPress={() =>
                router.push(
                  item.type === 'anime'
                    ? animeDetailsHref(item.id)
                    : item.type === 'novel'
                      ? novelDetailsHref(item.id)
                      : mangaDetailsHref(item.id),
                )
              }
            />
          ))}
        </ScrollView>
      ) : (
        <Text variant="caption" tone="muted">
          Suggestions appear when an enabled source returns titles.
        </Text>
      )}
    </View>
  );
}

function SuggestionCard({
  item,
  onPress,
}: {
  item: DiscoveryItem | SearchResult;
  onPress: () => void;
}) {
  const displayCover = useMediaCover(item.id, item.coverUrl ?? '');
  return (
    <Pressable
      accessibilityRole="button"
      className="w-44 flex-row items-center gap-2 rounded-xl bg-neutral-100 p-2 dark:bg-neutral-900"
      onPress={onPress}
    >
      {displayCover ? (
        <Image source={{ uri: displayCover }} style={{ width: 34, height: 48, borderRadius: 5 }} />
      ) : null}
      <View className="flex-1">
        <Text variant="caption" numberOfLines={2}>
          {item.title}
        </Text>
        <Text variant="caption" tone="muted">
          {
            {
              anime: 'Anime',
              manga: 'Manga',
              manhwa: 'Manhwa',
              manhua: 'Manhua',
              novel: 'Novel',
              movie: 'Movie',
            }[item.type === 'manga' ? (item.comicFormat ?? 'manga') : item.type]
          }
        </Text>
      </View>
    </Pressable>
  );
}
