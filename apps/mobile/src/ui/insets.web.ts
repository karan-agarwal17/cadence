import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';

/**
 * Web safe-area insets.
 *
 * In an iPhone home-screen (standalone) web app the page runs under the status
 * bar and above the home indicator, but iOS can report `env(safe-area-inset-*)`
 * as 0 until a resize, and react-native-safe-area-context only measures on
 * resize. So in standalone mode on an iPhone the insets never go below the
 * device's known safe area: Dynamic Island 59pt, notch 47pt, home indicator
 * 34pt. In a normal browser tab, Safari's own toolbars handle this, and the
 * measured values are used as they are.
 *
 * iOS also blurs a band below the status bar in home-screen web apps (about
 * 30pt). Content placed there at rest looks smeared, so the top inset adds that
 * band. The resulting position (~91pt) matches where native iOS screens start
 * below a navigation bar.
 */

/** Height of the blurred band iOS draws under the status bar in home-screen web apps. */
const STATUS_BAR_BLUR = 32;

interface Floor {
  top: number;
  bottom: number;
}

function computeFloor(): Floor {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return { top: 0, bottom: 0 };
  const nav = navigator as Navigator & { standalone?: boolean };
  const standalone = nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
  const iPhone = /iPhone|iPod/.test(navigator.userAgent) || (nav.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent) && window.screen.width < 500);
  if (!standalone || !iPhone) return { top: 0, bottom: 0 };
  const h = Math.max(window.screen.height, window.screen.width);
  if (h >= 852) return { top: 59 + STATUS_BAR_BLUR, bottom: 34 }; // Dynamic Island models (14 Pro and later)
  if (h >= 812) return { top: 47 + STATUS_BAR_BLUR, bottom: 34 }; // notch models (X to 14)
  return { top: 20 + STATUS_BAR_BLUR, bottom: 0 }; // home-button models (SE)
}

let floor: Floor | null = null;
function getFloor(): Floor {
  if (!floor) floor = computeFloor();
  return floor;
}

export function useInsets(): EdgeInsets {
  const measured = useSafeAreaInsets();
  const f = getFloor();
  return {
    // A measured inset doesn't include the blur band, so add it in standalone mode.
    top: f.top > 0 ? Math.max(measured.top + STATUS_BAR_BLUR, f.top) : measured.top,
    bottom: Math.max(measured.bottom, f.bottom),
    left: measured.left,
    right: measured.right,
  };
}

/** Web modals cover the whole screen, so they need the status-bar inset too. */
export function useModalTopInset(): number {
  return useInsets().top;
}
