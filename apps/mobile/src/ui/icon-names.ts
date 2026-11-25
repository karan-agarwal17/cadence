/** Every icon the app uses, by SF Symbol name. Web maps these to Lucide equivalents. */
export const ICON_NAMES = [
  'arrow.right', 'arrow.triangle.2.circlepath', 'calendar', 'calendar.badge.clock', 'calendar.badge.plus', 'checklist',
  'checkmark', 'checkmark.circle', 'checkmark.circle.fill', 'chevron.left', 'chevron.right', 'chevron.up', 'chevron.down',
  'doc', 'doc.badge.plus', 'doc.text.magnifyingglass', 'doc.viewfinder', 'exclamationmark.triangle', 'info.circle', 'iphone',
  'link', 'minus', 'plus', 'pencil', 'forward.end', 'person.crop.circle', 'person.crop.circle.fill',
  'rectangle.portrait.and.arrow.right', 'sun.max', 'sun.max.fill', 'wifi.slash', 'xmark', 'xmark.octagon',
  // Workout types
  'figure.run', 'leaf', 'road.lanes', 'speedometer', 'bolt.fill', 'mountain.2', 'stopwatch', 'flag.checkered', 'circle.dashed', 'play.fill',
  // Running
  'pause.fill', 'stop.fill', 'forward.fill', 'heart.fill', 'location.fill', 'speaker.wave.2.fill', 'speaker.slash.fill', 'arrow.up.right',
  'map', 'link.badge.plus',
] as const;
export type IconName = (typeof ICON_NAMES)[number];
export type IconWeight = 'regular' | 'medium' | 'semibold' | 'bold';
