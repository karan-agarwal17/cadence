import { addDays, todayLocal, type IsoDate } from '@cadence/core';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Workout } from '@/lib/db/repo';
import { dayOfMonth, weekdayShort } from '@/lib/format';
import { Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

/** Seven days of a training week; each day shows its sessions as coloured bars. */
export function WeekStrip({ start, workouts }: { start: IsoDate; workouts: Workout[] }) {
  const c = useColors();
  const today = todayLocal();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return (
    <View style={styles.strip}>
      {days.map((date) => {
        const items = workouts.filter((w) => w.date === date);
        const isToday = date === today;
        const first = items[0];
        return (
          <Touchable
            key={date}
            haptic="selection"
            disabled={!first}
            onPress={() => first && router.push({ pathname: '/workout/[id]', params: { id: first.id } })}
            style={[styles.day, { backgroundColor: isToday ? c.fg : c.surface, borderColor: isToday ? c.fg : c.border }]}
            accessibilityLabel={`${weekdayShort(date)} ${dayOfMonth(date)}${first ? `, ${first.title}` : ', rest'}`}
          >
            <Text variant="caption" color={isToday ? c.onFg : c.textSubtle}>
              {weekdayShort(date).slice(0, 1)}
            </Text>
            <Text variant="bodyMedium" color={isToday ? c.onFg : c.text} style={{ fontVariant: ['tabular-nums'] }}>
              {dayOfMonth(date)}
            </Text>
            <View style={styles.marks}>
              {items.length === 0 ? (
                <View style={[styles.restMark, { backgroundColor: isToday ? c.onFg : c.borderStrong, opacity: 0.5 }]} />
              ) : (
                items.map((w) => (
                  <View
                    key={w.id}
                    style={[
                      styles.mark,
                      { backgroundColor: workoutColors[w.type], opacity: w.status === 'skipped' ? 0.3 : 1 },
                      w.status === 'completed' && { height: 6, borderRadius: 3 },
                    ]}
                  />
                ))
              )}
            </View>
          </Touchable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', gap: 6 },
  day: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: space.sm + 2,
    gap: 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderCurve: 'continuous',
  },
  marks: { height: 6, flexDirection: 'row', gap: 2, alignItems: 'center' },
  mark: { width: 10, height: 4, borderRadius: 2 },
  restMark: { width: 4, height: 4, borderRadius: 2 },
});
