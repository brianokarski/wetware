/**
 * What the dot calendar needs, as pure functions: the weeks of a month, which
 * habits are on show, which dots a day gets, the month's counts, and how the
 * keyboard moves between days. No React, so it can be tested on its own.
 *
 * The calendar draws a dot for a day a habit counted and nothing else. A day
 * with no dot is not a miss and is not marked as one; a synced habit with no
 * data from its source is told apart from a quiet day only in words (see
 * `describeCalendarDay`), never with a mark.
 */
import { cellState } from "./cells";
import type { Day } from "./dayFile";
import type { Habit } from "./habits";
import { addDays, daysInMonth, longDate, monthDates, monthKey, weekday, weekdayName, type YearMonth } from "./month";

/** The weekday a week begins on: 0 for Sunday, as a US wall calendar has it. */
export const WEEK_STARTS_ON = 0;

/** A Sunday, to name weekdays from. */
const SOME_SUNDAY = "2026-11-01";

/** The weekday names in the order a week is laid out: "Sunday" and "Sun" first, by default. */
export function weekdayHeads(start = WEEK_STARTS_ON): { long: string; short: string }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const name = weekdayName(addDays(SOME_SUNDAY, (start + i) % 7));
    return { long: name, short: name.slice(0, 3) };
  });
}

/**
 * The weeks of a month, each of seven places, in the order the week is laid
 * out. A place is a date key, or null where the week belongs to the month
 * before or after. The last week is filled out to seven.
 */
export function calendarWeeks(ym: YearMonth, start = WEEK_STARTS_ON): (string | null)[][] {
  const dates = monthDates(ym);
  const lead = (weekday(dates[0]) - start + 7) % 7;
  const places: (string | null)[] = [...Array<null>(lead).fill(null), ...dates];
  while (places.length % 7 !== 0) places.push(null);
  return Array.from({ length: places.length / 7 }, (_, week) => places.slice(week * 7, week * 7 + 7));
}

/** The habits the calendar shows: the ones set to, and not archived, in the order they are given. */
export function calendarHabits(habits: readonly Habit[]): Habit[] {
  return habits.filter((habit) => habit.show_on_calendar && !habit.archived);
}

export interface CalendarDay {
  date: string;
  /** The habits that count on this day, each of which gets a dot. */
  dots: Habit[];
  /** The habits whose source had nothing for this day. Never drawn; only said. */
  noData: Habit[];
  /** The day's file can't be read, so what it holds isn't known. */
  unread: boolean;
}

/**
 * What a day of the calendar shows. `shown` is `calendarHabits(...)`. A day
 * that hasn't been loaded yet (undefined) has nothing yet. A progress habit
 * gets a dot once its goal is met, which is when the month's count includes
 * it too, so the dots and the counts always agree.
 */
export function calendarDay(shown: readonly Habit[], day: Day | undefined, date: string, today: string): CalendarDay {
  if (!day) return { date, dots: [], noData: [], unread: false };
  if (day.error) return { date, dots: [], noData: [], unread: true };
  const dots: Habit[] = [];
  const noData: Habit[] = [];
  for (const habit of shown) {
    const cell = cellState(habit, day, today);
    if (cell.met) dots.push(habit);
    else if (cell.state === "no_data") noData.push(habit);
  }
  return { date, dots, noData, unread: false };
}

export interface CalendarCount {
  habit: Habit;
  /** Days of the month the habit counted on. */
  done: number;
  /** Days in the month. */
  total: number;
}

/**
 * How many days of the month each shown habit counted on, out of the month's
 * days: "Run 14/30". The same count as the grid's right-hand column.
 */
export function calendarCounts(shown: readonly Habit[], days: Record<string, Day>, ym: YearMonth, today: string): CalendarCount[] {
  const dates = monthDates(ym);
  return shown.map((habit) => ({
    habit,
    done: dates.filter((date) => (days[date] ? calendarDay([habit], days[date], date, today).dots.length > 0 : false)).length,
    total: daysInMonth(ym),
  }));
}

/** A day in words, for its accessible label. An empty day is plain: nothing to say about it. */
export function describeCalendarDay(entry: CalendarDay, today: string): string {
  const facts: string[] = [];
  if (entry.date === today) facts.push("today");
  if (entry.unread) facts.push("file needs fixing");
  else if (entry.date > today) facts.push("not here yet");
  else {
    if (entry.dots.length > 0) facts.push(entry.dots.map((habit) => habit.name).join(", "));
    if (entry.noData.length > 0) facts.push(`no data for ${entry.noData.map((habit) => habit.name).join(", ")}`);
  }
  return [longDate(entry.date), ...facts].join(", ");
}

/**
 * Where an arrow key, Home or End takes the keyboard from a day, inside the
 * month. Left and right go a day, up and down a week. A move that would leave
 * the month stays where it is. Home and End are the month's first and last
 * day, as in the grid. A key that moves nothing returns null.
 */
export function moveWithin(date: string, key: string, ym: YearMonth): string | null {
  const first = `${monthKey(ym)}-01`;
  const last = `${monthKey(ym)}-${String(daysInMonth(ym)).padStart(2, "0")}`;
  const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (key === "Home") return first;
  if (key === "End") return last;
  if (!(key in step)) return null;
  const to = addDays(date, step[key]);
  return to >= first && to <= last ? to : date;
}

/** The same day of another month, or that month's last day if it is shorter. */
export function sameDayIn(date: string, ym: YearMonth): string {
  const day = Math.min(Number(date.slice(8)), daysInMonth(ym));
  return `${monthKey(ym)}-${String(day).padStart(2, "0")}`;
}
