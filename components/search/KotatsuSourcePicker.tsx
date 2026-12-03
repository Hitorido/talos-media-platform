import { Text as StyledText } from '@/components/ui/Text';
import { fetchKotatsuSources, type KotatsuSource } from '@/providers/kotatsu';
import { useProviderStore } from '@/stores/providerStore';
import { useEffect, useState } from 'react';
import { Modal, ScrollView, TouchableOpacity, View } from 'react-native';

interface KotatsuSourcePickerProps {
  visible: boolean;
  onClose: () => void;
  onSelect?: (sourceId: string) => void;
}

export function KotatsuSourcePicker({ visible, onClose, onSelect }: KotatsuSourcePickerProps) {
  const [sources, setSources] = useState<KotatsuSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedSourceId = useProviderStore((state) => state.getSelectedKotatsuSource());
  const setSelectedSourceId = useProviderStore((state) => state.setSelectedKotatsuSource);

  useEffect(() => {
    if (!visible) return;
    setLoading(true);
    setError(null);
    fetchKotatsuSources()
      .then((fetched) => {
        // Filter out broken sources and sort by name
        const validSources = fetched
          .filter((s) => !s.broken)
          .sort((a, b) => a.name.localeCompare(b.name));
        setSources(validSources);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load Kotatsu sources');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [visible]);

  const handleSelect = (sourceId: string) => {
    setSelectedSourceId(sourceId);
    onSelect?.(sourceId);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-neutral-900 rounded-t-3xl p-4 max-h-[80%]">
          <View className="flex-row justify-between items-center mb-4">
            <StyledText className="text-white text-lg font-semibold">Select Kotatsu Source</StyledText>
            <TouchableOpacity onPress={onClose}>
              <StyledText className="text-neutral-400 text-lg">✕</StyledText>
            </TouchableOpacity>
          </View>

          {loading && (
            <StyledText className="text-neutral-400 text-center py-8">Loading sources...</StyledText>
          )}

          {error && (
            <StyledText className="text-red-400 text-center py-8">{error}</StyledText>
          )}

          {!loading && !error && sources.length === 0 && (
            <StyledText className="text-neutral-400 text-center py-8">No sources available</StyledText>
          )}

          {!loading && !error && sources.length > 0 && (
            <ScrollView className="max-h-[60%]">
              {sources.map((source) => (
                <TouchableOpacity
                  key={source.id}
                  onPress={() => handleSelect(source.id)}
                  className={`rounded-lg p-3 mb-2 ${selectedSourceId === source.id ? 'bg-primary-600' : 'bg-neutral-800'}`}
                >
                  <StyledText className="text-white font-medium">{source.name}</StyledText>
                  <StyledText className="text-neutral-400 text-sm mt-1">
                    {source.contentType} • {source.locale}
                  </StyledText>
                  <StyledText className="text-neutral-500 text-xs mt-1">{source.domain}</StyledText>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
