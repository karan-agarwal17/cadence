import { useInsets } from './insets';
import { haptics } from './haptics';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
  type PressableProps,
  type RefreshControlProps,
  type ScrollViewProps,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { WorkoutType } from '@cadence/core';
import { WORKOUT_TYPE_LABELS } from '@cadence/core';
import { useCollapsingHeader, useLargeTitleStyle } from './collapsing';
import { Glyph } from './icon';
import type { IconName, IconWeight } from './icon-names';
import { Text } from './text';
import { fonts, radius, space, useColors, workoutColors, workoutIcons } from './theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Pressable with a subtle spring scale, the base for every tappable surface. */
export function Touchable({
  style,
  haptic = 'light',
  scaleTo = 0.97,
  onPress,
  disabled,
  ...rest
}: PressableProps & { style?: StyleProp<ViewStyle>; haptic?: 'light' | 'selection' | 'none'; scaleTo?: number }) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <AnimatedPressable
      // Everything tappable is announced as a button unless the caller says otherwise (e.g. tab, checkbox).
      accessibilityRole="button"
      {...rest}
      disabled={disabled}
      onPressIn={(e) => {
        scale.set(withSpring(scaleTo, { damping: 20, stiffness: 400 }));
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.set(withSpring(1, { damping: 15, stiffness: 300 }));
        rest.onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic === 'light') haptics.light();
        else if (haptic === 'selection') haptics.select();
        onPress?.(e);
      }}
      style={[animated, style]}
    />
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  icon,
  size = 'lg',
  style,
}: {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  size?: 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const bg = variant === 'primary' ? c.fg : variant === 'secondary' ? c.surfaceRaised : variant === 'danger' ? c.dangerBg : 'transparent';
  const fg = variant === 'primary' ? c.onFg : variant === 'danger' ? c.danger : c.text;
  const border = variant === 'secondary' ? c.borderStrong : 'transparent';
  const inactive = disabled || loading;
  return (
    <Touchable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={[
        styles.button,
        { height: size === 'lg' ? 50 : 40, backgroundColor: bg, borderColor: border, opacity: disabled ? 0.4 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Glyph name={icon} size={16} color={fg} weight="semibold" /> : null}
          <Text variant="bodyMedium" color={fg} style={{ fontFamily: fonts.semibold }}>
            {title}
          </Text>
        </View>
      )}
    </Touchable>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const c = useColors();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, padded && { padding: space.lg }, style]}>
      {children}
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: inset }} />;
}

export function Icon({ name, size = 18, color, weight = 'regular' }: { name: IconName; size?: number; color?: string; weight?: IconWeight }) {
  const c = useColors();
  return <Glyph name={name} size={size} color={color ?? c.textMuted} weight={weight} />;
}

export function TypeDot({ type, size = 8 }: { type: WorkoutType | null; size?: number }) {
  const c = useColors();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: type ? workoutColors[type] : c.borderStrong }} />;
}

export function TypeBadge({ type }: { type: WorkoutType | null }) {
  const c = useColors();
  return (
    <View style={[styles.badge, { borderColor: c.border, backgroundColor: c.surfaceRaised }]}>
      {type ? <Glyph name={workoutIcons[type]} size={12} color={workoutColors[type]} weight="semibold" /> : <TypeDot type={type} size={6} />}
      <Text variant="caption" tone={type ? 'muted' : 'danger'} style={{ fontFamily: fonts.medium }}>
        {type ? WORKOUT_TYPE_LABELS[type] : 'Unknown type'}
      </Text>
    </View>
  );
}

export function Pill({ label, tone = 'default' }: { label: string; tone?: 'default' | 'success' | 'warning' | 'danger' | 'info' }) {
  const c = useColors();
  const map = {
    default: [c.surfaceRaised, c.textMuted],
    success: [c.successBg, c.success],
    warning: [c.warningBg, c.warning],
    danger: [c.dangerBg, c.danger],
    info: [c.infoBg, c.info],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text variant="caption" color={fg} style={{ fontFamily: fonts.medium }}>
        {label}
      </Text>
    </View>
  );
}

/** A screen with safe-area padding and a large, tight title. */
export function Screen({
  title,
  subtitle,
  right,
  children,
  scroll = true,
  refreshControl,
  contentStyle,
  edges = 'top',
  ...scrollProps
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  contentStyle?: StyleProp<ViewStyle>;
  edges?: 'top' | 'none';
} & Omit<ScrollViewProps, 'refreshControl' | 'contentContainerStyle'>) {
  const c = useColors();
  const insets = useInsets();
  const { onScroll, overlay, scrollY } = useCollapsingHeader(title?.trim() ?? '');
  const titleStyle = useLargeTitleStyle(scrollY);
  const header = title ? (
    <View style={styles.header}>
      <Animated.View style={[{ flex: 1, gap: space.xs }, titleStyle]}>
        <Text variant="display">{title}</Text>
        {subtitle ? (
          <Text variant="body" tone="muted">
            {subtitle}
          </Text>
        ) : null}
      </Animated.View>
      {right}
    </View>
  ) : null;
  const paddingTop = edges === 'top' ? insets.top + space.md : space.md;
  if (!scroll) {
    return (
      <View style={[{ flex: 1, backgroundColor: c.bg, paddingTop }, contentStyle]}>
        {header}
        {children}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        {...scrollProps}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ flex: 1, backgroundColor: c.bg }}
        contentContainerStyle={[{ paddingTop, paddingBottom: insets.bottom + 120, paddingHorizontal: space.lg }, contentStyle]}
        contentInsetAdjustmentBehavior="never"
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
      >
        {header}
        {children}
      </Animated.ScrollView>
      {title?.trim() && edges === 'top' ? overlay : null}
    </View>
  );
}

export function Section({ title, action, children, style }: { title?: string; action?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ marginTop: space.xxl }, style]}>
      {title || action ? (
        <View style={[styles.rowBetween, { marginBottom: space.sm }]}>
          {title ? (
            <Text variant="overline" tone="subtle">
              {title}
            </Text>
          ) : (
            <View />
          )}
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Field({ label, error, style, ...props }: TextInputProps & { label?: string; error?: string | null }) {
  const c = useColors();
  const focus = useSharedValue(0);
  const animated = useAnimatedStyle(() => ({
    borderColor: focus.get() ? c.textMuted : error ? c.danger : c.borderStrong,
  }));
  return (
    <View style={{ gap: space.xs }}>
      {label ? (
        <Text variant="label" tone="muted">
          {label}
        </Text>
      ) : null}
      <Animated.View style={[styles.field, { backgroundColor: c.surface }, animated]}>
        <TextInput
          placeholderTextColor={c.textSubtle}
          selectionColor={c.text}
          {...props}
          onFocus={(e) => {
            focus.set(withTiming(1, { duration: 120 }));
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            focus.set(withTiming(0, { duration: 120 }));
            props.onBlur?.(e);
          }}
          style={[{ flex: 1, color: c.text, fontFamily: fonts.regular, fontSize: 16 }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null, style]}
        />
      </Animated.View>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function Banner({ tone, title, message, icon }: { tone: 'warning' | 'danger' | 'info' | 'success'; title: string; message?: string; icon?: IconName }) {
  const c = useColors();
  const fg = { warning: c.warning, danger: c.danger, info: c.info, success: c.success }[tone];
  const bg = { warning: c.warningBg, danger: c.dangerBg, info: c.infoBg, success: c.successBg }[tone];
  const defaultIcon = { warning: 'exclamationmark.triangle', danger: 'xmark.octagon', info: 'info.circle', success: 'checkmark.circle' }[tone] as IconName;
  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Glyph name={icon ?? defaultIcon} size={16} color={fg} weight="medium" />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="label" color={fg}>
          {title}
        </Text>
        {message ? (
          <Text variant="caption" tone="muted">
            {message}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function EmptyState({ icon, title, message, action }: { icon: IconName; title: string; message: string; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.empty, { borderColor: c.border }]}>
      <View style={[styles.emptyIcon, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
        <Glyph name={icon} size={22} color={c.text} weight="medium" />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      <Text variant="body" tone="muted" align="center" style={{ maxWidth: 280 }}>
        {message}
      </Text>
      {action ? <View style={{ alignSelf: 'stretch', marginTop: space.sm }}>{action}</View> : null}
    </View>
  );
}

export function ListRow({
  title,
  detail,
  value,
  icon,
  onPress,
  chevron = !!onPress,
  destructive,
}: {
  title: string;
  detail?: string;
  value?: string;
  icon?: IconName;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
}) {
  const c = useColors();
  const content = (
    <View style={styles.listRow}>
      {icon ? <Glyph name={icon} size={17} color={destructive ? c.danger : c.textMuted} /> : null}
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium" tone={destructive ? 'danger' : 'default'}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption" tone="subtle">
            {detail}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text variant="body" tone="muted">
          {value}
        </Text>
      ) : null}
      {chevron ? <Glyph name="chevron.right" size={12} color={c.textSubtle} weight="semibold" /> : null}
    </View>
  );
  return onPress ? (
    <Touchable onPress={onPress} scaleTo={0.99} haptic="selection">
      {content}
    </Touchable>
  ) : (
    content
  );
}

/** Monochrome switch that matches the theme on iOS and the web. */
export function Toggle({ value, onValueChange }: { value: boolean; onValueChange: (v: boolean) => void }) {
  const c = useColors();
  return (
    <Switch
      value={value}
      onValueChange={(v) => {
        haptics.select();
        onValueChange(v);
      }}
      trackColor={{ false: c.borderStrong, true: c.fg }}
      thumbColor={value ? c.bg : c.text}
      ios_backgroundColor={c.borderStrong}
      {...({ activeThumbColor: c.bg } as object)}
    />
  );
}

/** Segmented control for small, exclusive choices. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const c = useColors();
  return (
    <View style={[styles.segmented, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Touchable
            key={o.value}
            haptic="selection"
            scaleTo={0.96}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && { backgroundColor: c.fg }]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text variant="label" color={active ? c.onFg : c.textMuted}>
              {o.label}
            </Text>
          </Touchable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'flex-start',
  },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, alignSelf: 'flex-start' },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.lg, gap: space.md },
  field: {
    height: 50,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    borderCurve: 'continuous',
  },
  banner: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
  empty: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xxxl,
    paddingHorizontal: space.xl,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: space.xs,
  },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 14, paddingHorizontal: space.lg },
  segmented: { flexDirection: 'row', padding: 3, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 32, borderRadius: radius.sm + 1 },
});
