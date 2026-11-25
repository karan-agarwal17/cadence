import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  Extrapolation,
  type SharedValue,
} from 'react-native-reanimated';
import { useInsets } from './insets';
import { Text } from './text';
import { radius, useColors, useIsDark } from './theme';

/**
 * iOS-style collapsing header: as the large title scrolls away, a compact bar
 * with a small centred title fades in over the top of the screen.
 */
export function useCollapsingHeader(title: string) {
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  return { onScroll, overlay: <CompactBar title={title} scrollY={scrollY} />, scrollY };
}

function CompactBar({ title, scrollY }: { title: string; scrollY: SharedValue<number> }) {
  const c = useColors();
  const dark = useIsDark();
  const insets = useInsets();
  const bar = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.get(), [40, 80], [0, 1], Extrapolation.CLAMP) }));
  const label = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [64, 96], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollY.get(), [64, 96], [6, 0], Extrapolation.CLAMP) }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.bar,
        { height: insets.top + 36, borderBottomColor: c.border, backgroundColor: dark ? 'rgba(0,0,0,0.92)' : 'rgba(255,255,255,0.94)' },
        bar,
      ]}
    >
      <Animated.View style={[styles.label, label]}>
        <Text variant="heading" numberOfLines={1} style={{ fontSize: 16 }}>
          {title}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

/** Fade for large titles so they hand over smoothly to the compact bar. */
export function useLargeTitleStyle(scrollY: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [0, 70], [1, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(scrollY.get(), [-120, 0], [1.06, 1], Extrapolation.CLAMP) }],
  }));
}

/** Loading placeholder that breathes, so screens are never blank. */
export function Skeleton({ height, width = '100%', round = radius.lg }: { height: number; width?: number | `${number}%`; round?: number }) {
  const c = useColors();
  const pulse = useSharedValue(0.5);
  useEffect(() => {
    pulse.set(withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true));
  }, [pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return <Animated.View style={[{ height, width, borderRadius: round, backgroundColor: c.surfaceRaised }, style]} />;
}

export function ScreenSkeleton() {
  const c = useColors();
  const insets = useInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + 12, paddingHorizontal: 16, gap: 16 }}>
      <Skeleton height={40} width="70%" round={10} />
      <Skeleton height={18} width="45%" round={8} />
      <View style={{ height: 8 }} />
      <Skeleton height={300} round={24} />
      <Skeleton height={90} />
      <Skeleton height={140} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, top: 0, borderBottomWidth: StyleSheet.hairlineWidth, justifyContent: 'flex-end' },
  label: { alignItems: 'center', paddingHorizontal: 60, paddingBottom: 10 },
});
