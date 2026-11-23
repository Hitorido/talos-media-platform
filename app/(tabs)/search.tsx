import { GenreFilters } from '@/components/content/GenreFilters';
import { SearchSuggestions } from '@/components/search/SearchSuggestions';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import {
    KotatsuSourcePicker,
    SearchBar,
    SearchEmptyState,
    SearchErrorState,
    SearchFilterTabs,
    SearchHistoryList,
    SearchLoadingState,
    SearchResultsList,
    SourceFilter,
} from '@/components/search';
import { Screen } from '@/components/ui';
import { Text } from '@/components/ui/Text';
import { useSearch } from '@/hooks/useSearch';
import { animeDetailsHref, mangaDetailsHref, novelDetailsHref } from '@/lib/routes';
import { providerRegistry } from '@/providers';
import {
    getDiscovery,
    type DiscoveryItem,
    type DiscoveryMovieItem,
} from '@/services/discoveryService';
import { useProviderStore } from '@/stores/providerStore';
import type { SearchResult } from '@/types/search';

export default function SearchScreen() {
  const router = useRouter();
  const {
    query,
    setQuery,
    filter,
    setFilter,
    history,
    results,
    loading,
    error,
    retry,
    selectHistoryItem,
    removeHistoryItem,
    clearHistory,
    clearQuery,
    hasQuery,
    showHistory,
    showEmpty,
  } = useSearch();

  const [genre, setGenre] = useState('All genres');
  const [source, setSource] = useState('All sources');
  const [showKotatsuPicker, setShowKotatsuPicker] = useState(false);
  const enabled = useProviderStore((state) => state.enabled);
  const [discoveryItems, setDiscoveryItems] = useState<(DiscoveryItem | DiscoveryMovieItem)[]>([]);
  const [providerBrowseResults, setProviderBrowseResults] = useState<SearchResult[]>([]);
  const [providerBrowseLoading, setProviderBrowseLoading] = useState(false);
  const allProviders = providerRegistry
    .list()
    .filter((provider) => enabled[provider.definition.id]);
  const providerNames = allProviders.map((provider) => provider.definition.name).sort();
  useEffect(() => {
    let active = true;
    getDiscovery(enabled).then(
      (sections) => {
        if (active) setDiscoveryItems(sections.flatMap((section) => section.items));
      },
      () => {
        if (active) setDiscoveryItems([]);
      },
    );
    return () => {
      active = false;
    };
  }, [enabled]);

  const genres = useMemo(
    () =>
      [
        ...new Set([
          ...discoveryItems.flatMap((item) => item.genres ?? []),
          ...providerBrowseResults.flatMap((item) => item.tags ?? []),
          ...results.flatMap((item: SearchResult) => item.tags || []),
        ]),
      ]
        .filter((tag) => !providerNames.includes(tag))
        .sort(),
    [discoveryItems, providerBrowseResults, results, providerNames],
  );
  const selectedGenre = genres.includes(genre) ? genre : 'All genres';
  const selectedSource =
    source === 'All sources' || providerNames.includes(source) ? source : 'All sources';
  const selectedProviderId =
    selectedSource === 'All sources'
      ? null
      : allProviders.find((p) => p.definition.name === selectedSource)?.definition.id;

  // Show Kotatsu source picker when Kotatsu provider is selected
  useEffect(() => {
    if (selectedProviderId === 'kotatsu') {
      setShowKotatsuPicker(true);
    }
  }, [selectedProviderId]);
  useEffect(() => {
    if (hasQuery || !selectedProviderId || !enabled[selectedProviderId]) {
      setProviderBrowseResults([]);
      setProviderBrowseLoading(false);
      return;
    }
    const provider = providerRegistry.get(selectedProviderId);
    if (!provider?.definition.capabilities.includes('search')) {
      setProviderBrowseResults([]);
      setProviderBrowseLoading(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setProviderBrowseLoading(true);
    provider
      .search('', { filter, limit: 24, signal: controller.signal })
      .then((items) => {
        if (active) setProviderBrowseResults(items);
      })
      .catch(() => {
        if (active) setProviderBrowseResults([]);
      })
      .finally(() => {
        if (active) setProviderBrowseLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, filter, hasQuery, selectedProviderId]);
  const browseResults = useMemo(() => {
    const pool = selectedProviderId
      ? [
          ...discoveryItems.filter((item) => item.providerId === selectedProviderId),
          ...providerBrowseResults,
        ]
      : discoveryItems;
    const matchesCategory = (item: DiscoveryItem | SearchResult) =>
      filter === 'all' ||
      (filter === 'anime' && item.type === 'anime') ||
      (filter === 'novel' && item.type === 'novel') ||
      (item.type === 'manga' && (item.comicFormat ?? 'manga') === filter);
    return pool
      .filter(
        (item): item is DiscoveryItem | SearchResult =>
          item.type !== 'movie' &&
          enabled[item.providerId] &&
          matchesCategory(item) &&
          (!selectedProviderId || item.providerId === selectedProviderId) &&
          (selectedGenre === 'All genres' ||
            (('tags' in item ? item.tags : item.genres) ?? []).includes(selectedGenre)),
      )
      .map((item): SearchResult =>
        'subtitle' in item
          ? item
          : {
              id: item.id,
              providerId: item.providerId,
              sourceId: item.sourceId,
              title: item.title,
              alternativeTitles: item.alternativeTitles,
              coverUrl: item.coverUrl,
              type: item.type,
              comicFormat: item.comicFormat,
              subtitle: item.signal,
              tags: item.genres ?? [],
              status: item.status,
              episodeCount: item.episodeCount,
              chapterCount: item.chapterCount,
            },
      )
      .filter((item, index, list) => list.findIndex((other) => other.id === item.id) === index);
  }, [discoveryItems, enabled, filter, providerBrowseResults, selectedGenre, selectedProviderId]);
  const hasBrowseFilter =
    filter !== 'all' || selectedGenre !== 'All genres' || !!selectedProviderId;
  const filteredResults =
    selectedGenre === 'All genres' && !selectedProviderId
      ? results
      : results.filter(
          (item: SearchResult) =>
            (selectedGenre === 'All genres' || (item.tags || []).includes(selectedGenre)) &&
            (!selectedProviderId || item.providerId === selectedProviderId),
        );
  const showResults = hasQuery && !error && results.length > 0;

  // Always show source filter for better UX
  const showSourceFilter = true;

  return (
    <Screen className="flex-1">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <View className="gap-3 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <SearchBar value={query} onChangeText={setQuery} onClear={clearQuery} onSubmit={retry} />
          <SearchFilterTabs value={filter} onChange={setFilter} />
          <SearchSuggestions
            filter={filter}
            query={query}
            results={results}
            sourceId={selectedProviderId}
            genre={selectedGenre}
          />
        </View>

        <View className="flex-1">
          {error ? <SearchErrorState message={error} onRetry={retry} /> : null}

          {!error && loading && !showResults ? <SearchLoadingState /> : null}
          {!error && loading && showResults ? (
            <Text className="px-4 py-2">Searching more sources...</Text>
          ) : null}

          {!error && !loading && showEmpty ? <SearchEmptyState query={query.trim()} /> : null}

          {!error && showResults ? (
            <View className="gap-3 px-4 pt-4">
              {genres.length > 0 && (
                <GenreFilters genres={genres} value={selectedGenre} onChange={setGenre} />
              )}
              {showSourceFilter && providerNames.length > 0 && (
                <SourceFilter sources={providerNames} value={selectedSource} onChange={setSource} />
              )}
              <SearchResultsList
                results={filteredResults}
                query={query.trim()}
                onResultPress={(item) => {
                  if (item.type === 'anime') {
                    router.push(animeDetailsHref(item.id));
                  } else if (item.type === 'manga') {
                    router.push(mangaDetailsHref(item.id));
                  } else if (item.type === 'novel') {
                    router.push(novelDetailsHref(item.id));
                  }
                }}
              />
            </View>
          ) : null}

          {!error && !loading && showHistory ? (
            <>
              <View className="gap-3 px-4 pt-3">
                {genres.length > 0 && (
                  <GenreFilters genres={genres} value={selectedGenre} onChange={setGenre} />
                )}
                {showSourceFilter && providerNames.length > 0 && (
                  <SourceFilter
                    sources={providerNames}
                    value={selectedSource}
                    onChange={setSource}
                  />
                )}
              </View>
              {hasBrowseFilter ? (
                browseResults.length ? (
                  <SearchResultsList
                    results={browseResults}
                    query=""
                    onResultPress={(item) => {
                      if (item.type === 'anime') router.push(animeDetailsHref(item.id));
                      else if (item.type === 'manga') router.push(mangaDetailsHref(item.id));
                      else router.push(novelDetailsHref(item.id));
                    }}
                  />
                ) : (
                  <Text tone="muted" className="px-4 py-4">
                    No titles are available for these filters in the current discovery catalog.
                  </Text>
                )
              ) : (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerClassName="flex-grow px-4 py-4"
                >
                  <SearchHistoryList
                    history={history}
                    onSelect={selectHistoryItem}
                    onRemove={removeHistoryItem}
                    onClear={clearHistory}
                  />
                </ScrollView>
              )}
            </>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      <KotatsuSourcePicker
        visible={showKotatsuPicker}
        onClose={() => setShowKotatsuPicker(false)}
        onSelect={() => {
          // Re-trigger search with new Kotatsu source
          if (query.trim()) retry();
        }}
      />
    </Screen>
  );
}
