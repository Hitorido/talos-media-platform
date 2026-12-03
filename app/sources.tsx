import { SourceWebsiteButton } from '@/components/content/SourceWebsiteButton';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import { TouchableOpacity, View } from 'react-native';

import { Screen, Text } from '@/components/ui';

export default function SourcesScreen() {
  const router = useRouter();

  return (
    <>
      <Stack.Screen options={{ title: 'Sources', headerShown: true }} />
      <Screen scrollable contentContainerClassName="gap-4 pb-8">
        <View className="gap-1">
          <Text variant="h2">Content Sources</Text>
          <Text tone="muted">
            Select a category to browse available sources. Kotatsu provides 1,400+ manga/manhwa/manhua
            sources.
          </Text>
        </View>

        {/* Category Cards */}
        <View className="gap-3">
          {/* Anime Category */}
          <View
            className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
          >
            <View className="flex-row items-center gap-4">
              <View className="w-12 h-12 rounded-full bg-red-100 items-center justify-center dark:bg-red-900/30">
                <Ionicons name="tv" size={24} color="#ef4444" />
              </View>
              <View className="flex-1">
                <Text variant="label">Anime</Text>
                <Text variant="caption" tone="muted">
                  Kitsu, AniList, Jikan, AnimeParadise, DonghuaStream, AnimeXin
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
            </View>
          </View>

          {/* Manga / Manhwa / Manhua Category */}
          <TouchableOpacity
            onPress={() => router.push('/sources/manga' as any)}
            className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
          >
            <View className="flex-row items-center gap-4">
              <View className="w-12 h-12 rounded-full bg-emerald-100 items-center justify-center dark:bg-emerald-900/30">
                <Ionicons name="book" size={24} color="#10b981" />
              </View>
              <View className="flex-1">
                <Text variant="label">Manga / Manhwa / Manhua</Text>
                <Text variant="caption" tone="muted">
                  Kotatsu: 1,400+ sources including MangaDex, Webtoons, and more
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
            </View>
          </TouchableOpacity>

          {/* Novels Category */}
          <View
            className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
          >
            <View className="flex-row items-center gap-4">
              <View className="w-12 h-12 rounded-full bg-blue-100 items-center justify-center dark:bg-blue-900/30">
                <Ionicons name="document-text" size={24} color="#3b82f6" />
              </View>
              <View className="flex-1">
                <Text variant="label">Novels</Text>
                <Text variant="caption" tone="muted">
                  NovelCodex, NovelPing, NovelArrow, Royal Road, Wandering Inn, AO3
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#9ca3af" />
            </View>
          </View>
        </View>

        <Text variant="h3">Website reading and discovery</Text>
        <Text tone="muted">
          These open the source in your browser; they are not native Talos reader integrations. Site
          availability varies.
        </Text>
        {['novelarrow', 'freewebnovel', 'novelbin', 'novelupdates', 'mangagg', 'mangaowl'].map(
          (id) => (
            <SourceWebsiteButton key={id} routeId={id} />
          ),
        )}
      </Screen>
    </>
  );
}
