import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';

/** Safe-area insets. iOS reports these natively and reliably. */
export function useInsets(): EdgeInsets {
  return useSafeAreaInsets();
}

/**
 * Extra top padding for screens presented as modals. On iOS a modal is a sheet
 * below the status bar, so none is needed.
 */
export function useModalTopInset(): number {
  return 0;
}
