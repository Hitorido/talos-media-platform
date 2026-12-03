import { Stack, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { fetchKotatsuSources, type KotatsuSource } from '@/providers/kotatsu';
import {
  getCachedSourceAvailability,
  verifyKotatsuSources,
  type SourceAvailabilityState,
} from '@/services/kotatsuSourceVerification';
import { useProviderStore } from '@/stores/providerStore';
import { Screen, Text } from '@/components/ui';

type KotatsuSourceWithStatus = KotatsuSource & {
  status: SourceAvailabilityState;
};

const STATUS_BADGE_STYLES: Record<
  SourceAvailabilityState,
  { container: string; text: string; label: string }
> = {
  working: {
    container: 'bg-emerald-900/50 border border-emerald-500/60',
    text: 'text-emerald-300',
    label: 'WORKING',
  },
  checking: {
    container: 'bg-blue-900/50 border border-blue-500/60',
    text: 'text-blue-300',
    label: 'CHECKING',
  },
  broken: {
    container: 'bg-red-900/50 border border-red-500/60',
    text: 'text-red-300',
    label: 'BROKEN',
  },
  unavailable: {
    container: 'bg-orange-900/50 border border-orange-500/60',
    text: 'text-orange-300',
    label: 'UNAVAILABLE',
  },
  unknown: {
    container: 'bg-neutral-700/60 border border-neutral-500/60',
    text: 'text-neutral-300',
    label: 'UNKNOWN',
  },
};

export function getSourceFaviconUrl(domain?: string): string | null {
  const trimmed = domain?.trim();
  if (!trimmed || trimmed.includes(' ') || !trimmed.includes('.')) return null;
  const host = trimmed.replace(/^https?:\/\//i, '').split('/')[0];
  if (!host) return null;
  return `https://${host}/favicon.ico`;
}

function SourceLogo({ domain }: { domain?: string }) {
  const [failed, setFailed] = useState(false);
  const uri = getSourceFaviconUrl(domain);

  if (!uri || failed) {
    return (
      <View className="w-10 h-10 rounded-lg bg-neutral-700/70 items-center justify-center">
        <Ionicons name="book-outline" size={20} color="#9ca3af" />
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      onError={() => setFailed(true)}
      className="w-10 h-10 rounded-lg bg-neutral-700/70"
      resizeMode="contain"
    />
  );
}

export default function MangaSourcesScreen() {
  const router = useRouter();
  const [allSources, setAllSources] = useState<KotatsuSourceWithStatus[]>([]);
  const [filteredSources, setFilteredSources] = useState<KotatsuSourceWithStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const selectedSourceId = useProviderStore((state) => state.getSelectedKotatsuSource());
  const setSelectedSourceId = useProviderStore((state) => state.setSelectedKotatsuSource);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchKotatsuSources(controller.signal)
      .then((fetched) => {
        if (controller.signal.aborted) return;
        const sourcesWithStatus: KotatsuSourceWithStatus[] = fetched
          .map((s) => ({
            ...s,
            status: getCachedSourceAvailability(s.id, s.broken),
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setAllSources(sourcesWithStatus);
        setFilteredSources(sourcesWithStatus);
        setLoading(false);

        void verifyKotatsuSources(fetched, {
          signal: controller.signal,
          onUpdate: (sourceId, nextState) => {
            if (controller.signal.aborted) return;
            setAllSources((prev) =>
              prev.map((item) => (item.id === sourceId ? { ...item, status: nextState } : item)),
            );
          },
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load Kotatsu sources');
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    let filtered = allSources;

    // Filter by search query
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (s) =>
          s.name.toLowerCase().includes(query) ||
          s.domain.toLowerCase().includes(query) ||
          s.contentType.toLowerCase().includes(query),
      );
    }

    setFilteredSources(filtered);
  }, [searchQuery, allSources]);

  const handleSelectSource = (source: KotatsuSourceWithStatus) => {
    setSelectedSourceId(source.id);
    router.push({
      pathname: '/sources/manga/[sourceId]' as any,
      params: {
        sourceId: encodeURIComponent(source.id),
        name: source.name,
        locale: source.locale,
        contentType: source.contentType,
        domain: source.domain,
      },
    });
  };

  const groupedSources = {
    working: filteredSources.filter((s) => s.status === 'working'),
    checking: filteredSources.filter((s) => s.status === 'checking'),
    unknown: filteredSources.filter((s) => s.status === 'unknown'),
    unavailable: filteredSources.filter((s) => s.status === 'unavailable'),
    broken: filteredSources.filter((s) => s.status === 'broken'),
  };

  const renderSourceItem = ({ item }: { item: KotatsuSourceWithStatus }) => {
    const badge = STATUS_BADGE_STYLES[item.status];
    return (
      <TouchableOpacity
        onPress={() => handleSelectSource(item)}
        className={`rounded-lg p-3 mb-2 ${
          selectedSourceId === item.id
            ? 'bg-primary-600 border-2 border-primary-500'
            : 'bg-neutral-800 border border-neutral-700'
        }`}
      >
        <View className="flex-row items-center gap-3">
          <SourceLogo domain={item.domain} />
          <View className="flex-1">
            <View className="flex-row items-center gap-2 flex-wrap">
              <Text className="text-white font-medium">{item.name}</Text>
              <View className={`rounded px-1.5 py-0.5 ${badge.container}`}>
                <Text variant="caption" className={`text-[10px] font-semibold ${badge.text}`}>
                  {badge.label}
                </Text>
              </View>
            </View>
            <Text variant="caption" tone="muted" className="mt-1">
              {[item.contentType || null, item.locale ? item.locale.toUpperCase() : null]
                .filter(Boolean)
                .join(' • ') || 'Metadata unavailable'}
            </Text>
            {item.domain ? (
              <Text variant="caption" tone="muted" className="text-xs mt-0.5" numberOfLines={1}>
                {item.domain}
              </Text>
            ) : null}
          </View>
        {selectedSourceId === item.id && (
          <Ionicons name="checkmark-circle" size={24} color="#10b981" />
        )}
      </View>
    </TouchableOpacity>
    );
  };

  const renderSection = (title: string, sources: KotatsuSourceWithStatus[]) => {
    if (sources.length === 0) return null;
    return (
      <View className="mt-4">
        <Text variant="caption" tone="muted" className="font-semibold uppercase tracking-wide mb-2">
          {title} ({sources.length})
        </Text>
        {sources.map((source) => (
          <View key={source.id}>{renderSourceItem({ item: source })}</View>
        ))}
      </View>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Manga / Manhwa / Manhua Sources', headerShown: true }} />
      <Screen scrollable contentContainerClassName="gap-4 pb-8">
        <View className="gap-1">
          <Text variant="h2">Select a Source</Text>
          <Text tone="muted">
            Choose a Kotatsu source for manga, manhwa, and manhua. Your selection will be used for
            search and reading.
          </Text>
        </View>

        {/* Selected Source Indicator */}
        {selectedSourceId && (
          <View className="bg-emerald-900/30 border border-emerald-500/50 rounded-lg p-3">
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark-circle" size={20} color="#10b981" />
              <Text variant="caption" className="text-emerald-400">
                Currently selected: {allSources.find((s) => s.id === selectedSourceId)?.name}
              </Text>
            </View>
          </View>
        )}

        {/* Search Bar */}
        <View className="gap-2">
          <View className="flex-row items-center gap-2 bg-neutral-800 rounded-lg px-3 py-2">
            <Ionicons name="search" size={20} color="#9ca3af" />
            <TextInput
              className="flex-1 text-white"
              placeholder="Search sources..."
              placeholderTextColor="#9ca3af"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Ionicons name="close-circle" size={20} color="#9ca3af" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Loading State */}
        {loading && (
          <View className="py-8">
            <Text variant="caption" tone="muted" className="text-center">
              Loading sources...
            </Text>
          </View>
        )}

        {/* Error State */}
        {error && (
          <View className="bg-red-900/30 border border-red-500/50 rounded-lg p-4">
            <Text variant="caption" className="text-red-400">
              {error}
            </Text>
          </View>
        )}

        {/* Source List */}
        {!loading && !error && (
          <>
            {filteredSources.length === 0 ? (
              <View className="py-8">
                <Text variant="caption" tone="muted" className="text-center">
                  No sources match your search
                </Text>
              </View>
            ) : (
              <>
                {renderSection('Working Sources', groupedSources.working)}
                {renderSection('Checking Sources', groupedSources.checking)}
                {renderSection('Unverified Sources', groupedSources.unknown)}
                {renderSection('Unavailable Sources', groupedSources.unavailable)}
                {renderSection('Broken Sources (Upstream)', groupedSources.broken)}
              </>
            )}
          </>
        )}
      </Screen>
    </>
  );
}
