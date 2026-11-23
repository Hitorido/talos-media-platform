import { Button } from '@/components/ui';
import { ScrollView, View } from 'react-native';

type SourceFilterProps = {
  sources: string[];
  value: string;
  onChange: (source: string) => void;
};

export function SourceFilter({ sources, value, onChange }: SourceFilterProps) {
  // Don't add "All sources" if it's already in the array
  const displaySources = sources.includes('All sources') ? sources : ['All sources', ...sources];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ alignItems: 'center', paddingVertical: 2 }}
    >
      <View className="flex-row items-center gap-2">
        {displaySources.map((source) => {
          const isActive = value === source;

          return (
            <Button
              key={source}
              label={source}
              size="sm"
              variant={isActive ? 'primary' : 'secondary'}
              onPress={() => onChange(source)}
              className="h-8 shrink-0 self-start rounded-full px-3 py-1"
              textClassName="text-[11px]"
            />
          );
        })}
      </View>
    </ScrollView>
  );
}
