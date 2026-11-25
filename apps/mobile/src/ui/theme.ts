import { useColorScheme } from 'react-native';
import type { WorkoutType } from '@cadence/core';

/**
 * Design tokens. A quiet monochrome base: near-black / near-white surfaces,
 * hairline borders, one strong foreground colour. Colour is used only for
 * workout types and status.
 */

const palette = {
  dark: {
    bg: '#000000',
    surface: '#0a0a0a',
    surfaceRaised: '#111111',
    surfacePressed: '#1a1a1a',
    border: '#1f1f1f',
    borderStrong: '#2e2e2e',
    text: '#ededed',
    textMuted: '#a1a1a1',
    textSubtle: '#6b6b6b',
    fg: '#ffffff',
    onFg: '#000000',
    success: '#3fd38a',
    warning: '#f5b03b',
    danger: '#ff5a5f',
    info: '#58a6ff',
    successBg: 'rgba(63,211,138,0.10)',
    warningBg: 'rgba(245,176,59,0.10)',
    dangerBg: 'rgba(255,90,95,0.10)',
    infoBg: 'rgba(88,166,255,0.10)',
  },
  light: {
    bg: '#ffffff',
    surface: '#fafafa',
    surfaceRaised: '#ffffff',
    surfacePressed: '#f2f2f2',
    border: '#ebebeb',
    borderStrong: '#d9d9d9',
    text: '#0a0a0a',
    textMuted: '#666666',
    textSubtle: '#8f8f8f',
    fg: '#000000',
    onFg: '#ffffff',
    success: '#16a34a',
    warning: '#c27c0e',
    danger: '#e5484d',
    info: '#0b6bcb',
    successBg: 'rgba(22,163,74,0.08)',
    warningBg: 'rgba(194,124,14,0.08)',
    dangerBg: 'rgba(229,72,77,0.08)',
    infoBg: 'rgba(11,107,203,0.08)',
  },
} as const;

export type Colors = { [K in keyof (typeof palette)['dark']]: string };

/** Workout-type colours: this app's own palette, readable on light and dark. */
export const workoutColors: Record<WorkoutType, string> = {
  easy: '#34c77b',
  recovery: '#8b9bb4',
  long_run: '#8b7cf6',
  tempo: '#f2a93b',
  intervals: '#f0506e',
  hills: '#2bb5a8',
  time_trial: '#e86fd0',
  race: '#ff7a1a',
  other: '#a1a1aa',
};

/** Each workout type's icon (SF Symbol name; the web maps it to Lucide). */
export const workoutIcons = {
  easy: 'figure.run',
  recovery: 'leaf',
  long_run: 'road.lanes',
  tempo: 'speedometer',
  intervals: 'bolt.fill',
  hills: 'mountain.2',
  time_trial: 'stopwatch',
  race: 'flag.checkered',
  other: 'circle.dashed',
} as const satisfies Record<WorkoutType, string>;

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 48 } as const;
export const radius = { sm: 6, md: 10, lg: 14, xl: 20, pill: 999 } as const;

export const fonts = {
  regular: 'Geist_400Regular',
  medium: 'Geist_500Medium',
  semibold: 'Geist_600SemiBold',
  bold: 'Geist_700Bold',
  mono: 'GeistMono_400Regular',
  monoMedium: 'GeistMono_500Medium',
} as const;

export function useColors(): Colors {
  const scheme = useColorScheme();
  return scheme === 'light' ? palette.light : palette.dark;
}

export function useIsDark(): boolean {
  return useColorScheme() !== 'light';
}
