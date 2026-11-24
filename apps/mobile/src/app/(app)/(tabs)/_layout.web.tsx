import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Glyph } from '@/ui/icon';
import type { IconName } from '@/ui/icon-names';
import { Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { useColors, useIsDark } from '@/ui/theme';

/**
 * Web tabs. iOS uses native tabs; browsers get a frosted bottom bar that sits
 * above the home indicator when the site is added to the iPhone home screen.
 */
const TABS: Record<string, { label: string; icon: IconName; active: IconName }> = {
  index: { label: 'Today', icon: 'sun.max', active: 'sun.max.fill' },
  plan: { label: 'Plan', icon: 'calendar', active: 'calendar' },
  profile: { label: 'You', icon: 'person.crop.circle', active: 'person.crop.circle.fill' },
};

function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 8),
          borderTopColor: c.border,
          backgroundColor: dark ? 'rgba(10,10,10,0.94)' : 'rgba(255,255,255,0.94)',
          // Frosted glass; react-native-web passes this through to CSS.
          backdropFilter: 'saturate(180%) blur(20px)',
        } as object,
      ]}
    >
      {state.routes.map((route, index) => {
        const tab = TABS[route.name];
        if (!tab) return null;
        const focused = state.index === index;
        const color = focused ? c.text : c.textSubtle;
        return (
          <Touchable
            key={route.key}
            haptic="none"
            scaleTo={0.92}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={tab.label}
            style={styles.item}
            onPress={() => {
              if (!focused) navigateToTab(route.key);
            }}
          >
            <Glyph name={focused ? tab.active : tab.icon} size={22} color={color} weight={focused ? 'semibold' : 'regular'} />
            <Text variant="caption" color={color} style={{ fontSize: 10.5, marginTop: 2 }}>
              {tab.label}
            </Text>
          </Touchable>
        );
      })}
    </View>
  );
}

export default function WebTabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="plan" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
});
