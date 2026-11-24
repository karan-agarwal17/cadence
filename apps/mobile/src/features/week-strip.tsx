import { addDays, todayLocal, type IsoDate } from '@cadence/core';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Workout } from '@/lib/db/repo';
import { dayOfMonth, weekdayShort } from '@/lib/format';
import { Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { space, useColors, workoutColors } from '@/ui/theme';

/**
 * A training week at a glance: today is a filled circle, days with every
 * session done get a ring, and each session is a small mark in its type colour.
 */
export function WeekStrip({ start, workouts }: { start: IsoDate; workouts: Workout[] }) {
  const c = useColors();
  const today = todayLocal();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return (
    <View style={styles.strip}>
      {days.map((date) => {
        const items = workouts.filter((w) => w.date === date);
        const isToday = date === today;
        const allDone = items.length > 0 && items.every((w) => w.status === 'completed');
        const past = date < today;
        const first = items[0];
        return (
          <Touchable
            key={date}
            haptic="selection"
            scaleTo={0.9}
            disabled={!first}
            onPress={() => first && router.push({ pathname: '/workout/[id]', params: { id: first.id } })}
            style={styles.day}
            accessibilityLabel={`${weekdayShort(date)} ${dayOfMonth(date)}${first ? `, ${first.title}` : ', rest'}`}
          >
            <Text variant="caption" color={isToday ? c.text : c.textSubtle} style={{ fontSize: 11 }}>
              {weekdayShort(date).slice(0, 1)}
            </Text>
            <View
              style={[
                styles.circle,
                isToday && { backgroundColor: c.fg },
                !isToday && allDone && { borderWidth: 1.5, borderColor: c.success },
              ]}
            >
              <Text
                variant="bodyMedium"
                color={isToday ? c.onFg : past && !allDone ? c.textSubtle : c.text}
                style={{ fontVariant: ['tabular-nums'], fontSize: 15 }}
              >
                {dayOfMonth(date)}
              </Text>
            </View>
            <View style={styles.marks}>
              {items.map((w) => (
                <View
                  key={w.id}
                  style={[
                    styles.mark,
                    { backgroundColor: workoutColors[w.type], opacity: w.status === 'skipped' ? 0.25 : past && w.status !== 'completed' ? 0.45 : 1 },
                  ]}
                />
              ))}
            </View>
          </Touchable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: space.xs },
  circle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  marks: { height: 4, flexDirection: 'row', gap: 3 },
  mark: { width: 12, height: 4, borderRadius: 2 },
});
