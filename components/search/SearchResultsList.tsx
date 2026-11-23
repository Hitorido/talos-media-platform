import { SelectionModal } from '@/components/content/SelectionModal';
import { getProviderDisplayName } from '@/services/contentService';
import { getEnglishChapterCount } from '@/services/englishChapterCount';
import { groupSearchResults, type SearchGroup } from '@/services/searchGrouping';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, View, useWindowDimensions } from 'react-native';

import { SearchResultItem } from '@/components/search/SearchResultItem';
import { Text } from '@/components/ui';
import type { SearchResult } from '@/types/search';

type SearchResultsListProps = {
  results: SearchResult[];
  query: string;
  onResultPress?: (item: SearchResult) => void;
};

export function SearchResultsList({ results, query, onResultPress }: SearchResultsListProps) {
  const [selectedGroup, setSelectedGroup] = useState<SearchGroup | null>(null);
  const [edition, setEdition] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const [availableWidth, setAvailableWidth] = useState(Math.min(width, 1280));
  const columns = Math.max(3, Math.min(8, Math.floor(availableWidth / 165)));
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    for (const item of results) {
      if (item.type === 'anime' || item.chapterCount !== undefined) continue;
      getEnglishChapterCount(item.id, controller.signal).then(
        (count) => {
          if (!controller.signal.aborted)
            setCounts((previous) =>
              previous[item.id] === count ? previous : { ...previous, [item.id]: count },
            );
        },
        () => {},
      );
    }
    return () => controller.abort();
  }, [results, query]);
  const sortedResults = useMemo(
    () =>
      [...results].sort((a, b) => {
        const count = (item: SearchResult) =>
          item.type === 'anime'
            ? (item.episodeCount ?? -1)
            : (counts[item.id] ?? item.chapterCount ?? -1);
        return count(b) - count(a);
      }),
    [results, counts],
  );
  const groups = useMemo(() => groupSearchResults(sortedResults), [sortedResults]);
  const editions = [...new Set(selectedGroup?.sources.map((item) => item.title) ?? [])];
  const choosingEdition = editions.length > 1 && edition === null;
  return (
    <>
      <SelectionModal
        closeOnSelect={false}
        accentOptions
        visible={!!selectedGroup}
        title={selectedGroup?.title ?? 'Choose source'}
        options={
          choosingEdition
            ? editions.map((title) => ({
                value: title,
                label: title,
                detail:
                  selectedGroup?.sources.find((item) => item.title === title)?.editionLabel ??
                  'Series',
              }))
            : (selectedGroup?.sources ?? [])
                .filter((item) => edition === null || item.title === edition)
                .map((item) => ({
                  value: item.id,
                  label: getProviderDisplayName(item.providerId),
                  detail: item.episodeCount
                    ? `${item.episodeCount} episodes`
                    : item.chapterCount
                      ? `${item.chapterCount} chapters`
                      : undefined,
                }))
        }
        onSelect={(value) => {
          if (choosingEdition) {
            const matches = selectedGroup!.sources.filter((item) => item.title === value);
            if (matches.length === 1) {
              setSelectedGroup(null);
              onResultPress?.(matches[0]);
            } else setEdition(value);
            return;
          }
          const item = selectedGroup?.sources.find((item) => item.id === value);
          setSelectedGroup(null);
          if (item) onResultPress?.(item);
        }}
        onClose={() => setSelectedGroup(null)}
      />
      <FlatList
        key={columns}
        onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
        numColumns={columns}
        columnWrapperStyle={columns > 1 ? { gap: 12 } : undefined}
        data={groups}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-3 px-4 pb-8"
        ListHeaderComponent={
          <Text tone="muted" className="mb-1">
            {groups.length} title{groups.length === 1 ? '' : 's'} for &quot;{query}&quot;
          </Text>
        }
        renderItem={({ item }) => (
          <View
            style={{
              width: Math.max(0, (availableWidth - 32 - (columns - 1) * 12) / columns),
              minWidth: 0,
            }}
          >
            <SearchResultItem
              poster
              item={item.sources[0]}
              editionCount={new Set(item.sources.map((source) => source.title)).size}
              sourceCount={new Set(item.sources.map((source) => source.providerId)).size}
              onPress={() =>
                item.sources.length > 1
                  ? (setEdition(null), setSelectedGroup(item))
                  : onResultPress?.(item.sources[0])
              }
            />
          </View>
        )}
        ItemSeparatorComponent={() => <View className="h-0" />}
      />
    </>
  );
}
