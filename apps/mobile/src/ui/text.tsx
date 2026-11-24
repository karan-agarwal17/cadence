import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { fonts, useColors, type Colors } from './theme';

type Variant = 'display' | 'title' | 'heading' | 'body' | 'bodyMedium' | 'label' | 'caption' | 'overline' | 'metric' | 'metricSm' | 'mono' | 'code';
type Tone = 'default' | 'muted' | 'subtle' | 'inverse' | 'success' | 'warning' | 'danger' | 'info';

const variants: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.semibold, fontSize: 34, lineHeight: 38, letterSpacing: -1.2 },
  title: { fontFamily: fonts.semibold, fontSize: 24, lineHeight: 30, letterSpacing: -0.6 },
  heading: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.3 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, letterSpacing: -0.1 },
  bodyMedium: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21, letterSpacing: -0.15 },
  label: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, letterSpacing: -0.05 },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },
  overline: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14, letterSpacing: 0.8, textTransform: 'uppercase' },
  metric: { fontFamily: fonts.semibold, fontSize: 40, lineHeight: 44, letterSpacing: -1.6, fontVariant: ['tabular-nums'] },
  metricSm: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 24, letterSpacing: -0.6, fontVariant: ['tabular-nums'] },
  /** Numbers and measurements: Geist with tabular figures. */
  mono: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 19, letterSpacing: -0.1, fontVariant: ['tabular-nums'] },
  /** Verbatim source text (PDF lines, Runna descriptions): true monospace. */
  code: { fontFamily: fonts.mono, fontSize: 12, lineHeight: 17 },
};

function toneColor(c: Colors, tone: Tone): string {
  switch (tone) {
    case 'muted':
      return c.textMuted;
    case 'subtle':
      return c.textSubtle;
    case 'inverse':
      return c.onFg;
    case 'success':
      return c.success;
    case 'warning':
      return c.warning;
    case 'danger':
      return c.danger;
    case 'info':
      return c.info;
    default:
      return c.text;
  }
}

export interface AppTextProps extends TextProps {
  variant?: Variant;
  tone?: Tone;
  color?: string;
  align?: TextStyle['textAlign'];
}

export function Text({ variant = 'body', tone = 'default', color, align, style, ...rest }: AppTextProps) {
  const c = useColors();
  return <RNText {...rest} style={[variants[variant], { color: color ?? toneColor(c, tone), textAlign: align }, style]} />;
}
