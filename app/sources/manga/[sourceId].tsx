import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, TextInput, TouchableOpacity, View } from 'react-native';

import { Screen, Text } from '@/components/ui';
import { getSourceFaviconUrl } from '@/app/sources/manga';
import { searchSingleKotatsuSource } from '@/services/kotatsuSourceCatalog';
import type { SearchResult } from '@/types/search';

function CatalogSourceLogo({ domain }: { domain?: string }) {
  const [failed, setFailed] = useState(false);
  const uri = getSourceFaviconUrl(domain);

  if (!uri || failed) {
    return (
      <View className="w-11 h-11 rounded-lg bg-neutral-700/70 items-center justify-center">
        <Ionicons name="book-outline" size={22} color="#9ca3af" />
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      onError={() => setFailed(true)}
      className="w-11 h-11 rounded-lg bg-neutral-700/70"
      resizeMode="contain"
    />
  );
}

export default function KotatsuSourceCatalogScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    sourceId: string;
    name?: string;
    locale?: string;
    contentType?: string;
    domain?: string;
  }>();

  const sourceId = typeof params.sourceId === 'string' ? decodeURIComponent(params.sourceId) : '';
  const sourceName = typeof params.name === 'string' && params.name ? params.name : sourceId;
  const locale = typeof params.locale === 'string' ? params.locale : '';
  const contentType = typeof params.contentType === 'string' ? params.contentType : '';
  const domain = typeof params.domain === 'string' ? params.domain : '';

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!sourceId || !trimmed) {
      setResults([]);
      setError(null);
      setLoading(false);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      setHasSearched(true);

      searchSingleKotatsuSource({
        sourceId,
        query: trimmed,
        signal: controller.signal,
      })
        .then((items) => {
          if (controller.signal.aborted) return;
          setResults(items);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : 'Failed to search source');
          setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, sourceId]);

  const handleOpenManga = (item: SearchResult) => {
    router.push({
      pathname: '/manga/[id]' as any,
      params: { id: item.id },
    });
  };

  return (
    <>
      <Stack.Screen options={{ title: sourceName || 'Source Search', headerShown: true }} />
      <Screen scrollable contentContainerClassName="gap-4 pb-8">
        {/* Source Header */}
        <View className="flex-row items-center gap-3 bg-neutral-800/80 border border-neutral-700 rounded-xl p-3">
          <CatalogSourceLogo domain={domain} />
          <View className="flex-1">
            <Text variant="h3" className="text-white">
              {sourceName}
            </Text>
            <Text variant="caption" tone="muted" className="mt-0.5">
              {[contentType || null, locale ? locale.toUpperCase() : null]
                .filter(Boolean)
                .join(' • ') || sourceId}
            </Text>
          </View>
        </View>

        <Text variant="caption" tone="muted">
          Source-specific search: results come only from {sourceName}.
        </Text>

        {/* Search Input */}
        <View className="flex-row items-center gap-2 bg-neutral-800 rounded-lg px-3 py-2">
          <Ionicons name="search" size={20} color="#9ca3af" />
          <TextInput
            className="flex-1 text-white"
            placeholder={`Search in ${sourceName}...`}
            placeholderTextColor="#9ca3af"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={20} color="#9ca3af" />
            </TouchableOpacity>
          )}
        </View>

        {/* Loading State */}
        {loading && (
          <View className="py-8 items-center gap-2">
            <ActivityIndicator size="small" color="#9ca3af" />
            <Text variant="caption" tone="muted">
              Searching {sourceName}...
            </Text>
          </View>
        )}

        {/* Error State */}
        {error && !loading && (
          <View className="bg-red-900/30 border border-red-500/50 rounded-lg p-4">
            <Text variant="caption" className="text-red-400">
              {error}
            </Text>
          </View>
        )}

        {/* Empty / Initial State */}
        {!loading && !error && !hasSearched && (
          <View className="py-8">
            <Text variant="caption" tone="muted" className="text-center">
              Enter a title to search {sourceName}.
            </Text>
          </View>
        )}

        {!loading && !error && hasSearched && results.length === 0 && (
          <View className="py-8">
            <Text variant="caption" tone="muted" className="text-center">
              No titles found in {sourceName} for &quot;{query.trim()}&quot;.
            </Text>
          </View>
        )}

        {/* Results */}
        {!loading && !error && results.length > 0 && (
          <View className="gap-2">
            {results.map((item) => (
              <TouchableOpacity
                key={item.id}
                onPress={() => handleOpenManga(item)}
                className="flex-row items-center gap-3 bg-neutral-800 border border-neutral-700 rounded-lg p-3"
              >
                {item.coverUrl ? (
                  <Image
                    source={{ uri: item.coverUrl }}
                    className="w-12 h-16 rounded bg-neutral-700"
                    resizeMode="cover"
                  />
                ) : (
                  <View className="w-12 h-16 rounded bg-neutral-700 items-center justify-center">
                    <Ionicons name="image-outline" size={20} color="#9ca3af" />
                  </View>
                )}
                <View className="flex-1">
                  <Text className="text-white font-medium" numberOfLines={2}>
                    {item.title}
                  </Text>
                  {item.status ? (
                    <Text variant="caption" tone="muted" className="mt-1 capitalize">
                      {item.status}
                    </Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color="#9ca3af" />
              </TouchableOpacity>
            ))}
          </View>
        )}
      </Screen>
    </>
  );
}
