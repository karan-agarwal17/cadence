import { SymbolView } from 'expo-symbols';
import type { IconName, IconWeight } from './icon-names';

/** iOS: native SF Symbols. */
export function Glyph({ name, size, color, weight = 'regular' }: { name: IconName; size: number; color: string; weight?: IconWeight }) {
  return <SymbolView name={name} size={size} tintColor={color} weight={weight} />;
}
