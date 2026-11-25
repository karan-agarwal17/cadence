import {
  ArrowRight, Calendar, CalendarClock, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck,
  CircleCheckBig, CircleUserRound, File, FilePlus, FileSearch, Info, Link, ListChecks, LogOut, Minus, OctagonX, Pencil, Plus,
  RefreshCw, ScanText, Footprints, Leaf, Route, Gauge, Zap, Mountain, Timer, Flag, CircleDashed, Play, Pause, Square, FastForward, Heart, Navigation, Volume2, VolumeX, ArrowUpRight, Map as MapIcon, Link2, SkipForward, Smartphone, Sun, SunMedium, TriangleAlert, WifiOff, X, type LucideIcon,
} from 'lucide-react';
import type { IconName, IconWeight } from './icon-names';

const MAP: Record<IconName, LucideIcon> = {
  'arrow.right': ArrowRight,
  'arrow.triangle.2.circlepath': RefreshCw,
  calendar: Calendar,
  'calendar.badge.clock': CalendarClock,
  'calendar.badge.plus': CalendarPlus,
  checklist: ListChecks,
  checkmark: Check,
  'checkmark.circle': CircleCheck,
  'checkmark.circle.fill': CircleCheckBig,
  'chevron.left': ChevronLeft,
  'chevron.right': ChevronRight,
  'chevron.up': ChevronUp,
  'chevron.down': ChevronDown,
  doc: File,
  'doc.badge.plus': FilePlus,
  'doc.text.magnifyingglass': FileSearch,
  'doc.viewfinder': ScanText,
  'exclamationmark.triangle': TriangleAlert,
  'info.circle': Info,
  iphone: Smartphone,
  link: Link,
  minus: Minus,
  plus: Plus,
  pencil: Pencil,
  'forward.end': SkipForward,
  'person.crop.circle': CircleUserRound,
  'person.crop.circle.fill': CircleUserRound,
  'rectangle.portrait.and.arrow.right': LogOut,
  'sun.max': Sun,
  'sun.max.fill': SunMedium,
  'wifi.slash': WifiOff,
  xmark: X,
  'xmark.octagon': OctagonX,
  'figure.run': Footprints,
  leaf: Leaf,
  'road.lanes': Route,
  speedometer: Gauge,
  'bolt.fill': Zap,
  'mountain.2': Mountain,
  stopwatch: Timer,
  'flag.checkered': Flag,
  'circle.dashed': CircleDashed,
  'play.fill': Play,
  'pause.fill': Pause,
  'stop.fill': Square,
  'forward.fill': FastForward,
  'heart.fill': Heart,
  'location.fill': Navigation,
  'speaker.wave.2.fill': Volume2,
  'speaker.slash.fill': VolumeX,
  'arrow.up.right': ArrowUpRight,
  map: MapIcon,
  'link.badge.plus': Link2,
};

const STROKE: Record<IconWeight, number> = { regular: 1.75, medium: 2, semibold: 2.25, bold: 2.5 };

/** Web: Lucide line icons, sized and weighted like their SF Symbol counterparts. */
export function Glyph({ name, size, color, weight = 'regular' }: { name: IconName; size: number; color: string; weight?: IconWeight }) {
  const C = MAP[name];
  return <C size={size} color={color} strokeWidth={STROKE[weight]} aria-hidden style={{ display: 'block', flexShrink: 0 }} />;
}
