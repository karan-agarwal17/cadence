import { View } from 'react-native';
import { useColors } from '@/ui/theme';

/**
 * Brand mark: three rising bars, like the build of a training block.
 * Drawn with views so it needs no asset and follows the theme.
 */
export function Logo({ size = 32 }: { size?: number }) {
  const c = useColors();
  const bar = size * 0.2;
  const gap = size * 0.12;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        borderCurve: 'continuous',
        backgroundColor: c.fg,
        alignItems: 'flex-end',
        justifyContent: 'center',
        flexDirection: 'row',
        gap,
        paddingBottom: size * 0.22,
      }}
    >
      {[0.28, 0.44, 0.6].map((h) => (
        <View key={h} style={{ width: bar, height: size * h, borderRadius: bar / 2, backgroundColor: c.onFg }} />
      ))}
    </View>
  );
}
