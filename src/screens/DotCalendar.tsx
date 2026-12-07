import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Dot, Mono } from "../components/primitives";
import {
  dayNoticeKey, daysInMonth, loadMonth, monthDates, monthKey, monthName, monthOf, nextMonth, previousMonth, reason, sameMonth,
  type DataFs, type Day, type Habit, type YearMonth,
} from "../data";
import {
  calendarCounts, calendarDay, calendarHabits, calendarWeeks, describeCalendarDay, moveWithin, sameDayIn, weekdayHeads,
} from "../data/calendar";
import "../styles/calendar.css";

interface Props {
  fs: DataFs;
  habits: Habit[];
  /** Today's date key. */
  today: string;
  /** Asks for a day to be opened in the day view. Whether it can be (not a day still to come) is decided there. */
  onOpenDay: (date: string) => void;
  /**
   * Where to open the calendar, with the keyboard there: the day the day view
   * was showing when it was closed. Null: this month, at today.
   */
  openAt: string | null;
  /** Called once the calendar has opened at `openAt`. */
  onArrive: () => void;
  /** Puts something on the message line: here, a month that couldn't be loaded. */
  notify: (key: string, text: string) => void;
  /** Takes notices off the message line once what they were about has gone right. */
  settle: (...keys: string[]) => void;
  /** Counts up each time a sync has written day files, so the month is read again. */
  syncRevision: number;
}

/** The same notice the grid raises for a month it couldn't load: either screen's success settles it. */
const MONTH_NOTICE = "month";

/**
 * The month as a wall calendar: each day a hairline-ruled box, and in it a
 * dot sticker in the habit's own colour for each habit the day counted for.
 * A legend and the month's counts stand beside it. A day with nothing on it
 * is left empty: no mark says it was missed. One tab stop; arrow keys move
 * between days, and Enter opens one in the day view, as in the grid.
 */
export function DotCalendar({ fs, habits, today, onOpenDay, openAt, onArrive, notify, settle, syncRevision }: Props) {
  const [month, setMonth] = useState<YearMonth>(() => monthOf(openAt ?? today));
  const [days, setDays] = useState<Record<string, Day> | null>(null);
  /** The day the keyboard is on, or last was: the one tab stop. Read through `sameDayIn`, so it is always in this month. */
  const [wanted, setFocusDate] = useState(openAt ?? today);
  /** Whether the keyboard is still to be put on the day the calendar was opened at. */
  const returning = useRef(openAt !== null);
  /** A day to put the keyboard on once the screen has been drawn for it. */
  const pending = useRef<string | null>(null);
  const table = useRef<HTMLTableElement>(null);
  /** The month the calendar last began loading, to tell a change of month from a sync landing. */
  const loading = useRef("");

  const key = monthKey(month);
  const focus = sameDayIn(wanted, month);
  const isCurrent = sameMonth(month, monthOf(today));
  const when = isCurrent ? `Day ${Number(today.slice(8))}` : key < today.slice(0, 7) ? "Past" : "Ahead";
  const shown = calendarHabits(habits);
  const weeks = calendarWeeks(month);
  const dates = monthDates(month);
  const heads = weekdayHeads();
  const counts = days ? calendarCounts(shown, days, month, today) : null;

  useEffect(() => {
    let stale = false;
    // Another month starts from nothing. The same month after a sync stays up while it is read again.
    if (loading.current !== key) setDays(null);
    loading.current = key;
    loadMonth(fs, month).then(
      (loaded) => {
        if (stale) return;
        setDays(loaded);
        const readable = Object.values(loaded).filter((day) => !day.error);
        settle(MONTH_NOTICE, ...readable.map((day) => dayNoticeKey(day.date)));
      },
      (e) => !stale && notify(MONTH_NOTICE, `${monthName(month)} could not be loaded. ${reason(e)}`),
    );
    return () => {
      stale = true;
    };
    // `month` is a new object on every render; its key says whether it is a different month.
  }, [fs, key, syncRevision]);

  const element = (date: string) => table.current?.querySelector<HTMLElement>(`[data-date="${date}"]`) ?? null;

  useEffect(() => {
    if (pending.current !== null && element(pending.current)) {
      element(pending.current)?.focus();
      pending.current = null;
    }
    // Back from a day: the keyboard goes to that day's box.
    if (returning.current && element(focus)) {
      returning.current = false;
      element(focus)?.focus();
      onArrive();
    }
  });

  const moveTo = (date: string) => {
    setFocusDate(date);
    element(date)?.focus();
  };

  /** Shows another month, with the keyboard, when it is asked to follow, on the same day of it. */
  const showMonth = (next: YearMonth, follow = false) => {
    setMonth(next);
    setFocusDate(sameDayIn(focus, next));
    if (follow) pending.current = sameDayIn(focus, next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      showMonth(event.key === "PageUp" ? previousMonth(month) : nextMonth(month), true);
      return;
    }
    const to = moveWithin(focus, event.key, month);
    if (to !== null) {
      event.preventDefault();
      moveTo(to);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpenDay(focus);
    }
  };

  return (
    <section className="month" aria-label={`${monthName(month)} ${month.year}, calendar`}>
      <header className="meta-row">
        <Mono>{month.year}</Mono>
        <span className="meta-group mono">
          <span>{daysInMonth(month)} days</span>
          <span className="muted">{when}</span>
        </span>
        <Mono muted>{shown.length === 1 ? "1 habit" : `${shown.length} habits`} on the calendar</Mono>
        <span className="month-nav mono">
          <button type="button" className="choice" onClick={() => showMonth(previousMonth(month))}>
            ← {monthName(previousMonth(month))}
          </button>
          <button
            type="button"
            className="choice"
            aria-pressed={isCurrent}
            onClick={() => {
              setMonth(monthOf(today));
              setFocusDate(today);
            }}
          >
            Today
          </button>
          <button type="button" className="choice" onClick={() => showMonth(nextMonth(month))}>
            {monthName(nextMonth(month))} →
          </button>
        </span>
      </header>

      <h1 className="display">{monthName(month)}</h1>

      <div className="cal">
        <table
          ref={table}
          className="cal-grid"
          role="grid"
          aria-label={`${monthName(month)} ${month.year}, habits by day`}
          aria-busy={days === null}
          onKeyDown={onKeyDown}
        >
          <thead>
            <tr role="row">
              {heads.map((head) => (
                <th key={head.long} role="columnheader" scope="col" className="cal-head" abbr={head.long}>
                  <Mono muted>{head.short}</Mono>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, row) => (
              <tr key={row} role="row">
                {week.map((date, col) => {
                  if (date === null) {
                    // A place outside the month is ruled like the nearest day of it: ink if that day has come, faint if not.
                    const nearest = row === 0 ? dates[0] : dates[dates.length - 1];
                    return <td key={`blank-${col}`} role="gridcell" className="cal-day" data-outside data-future={nearest > today || undefined} />;
                  }
                  const entry = calendarDay(shown, days?.[date], date, today);
                  return (
                    <td
                      key={date}
                      role="gridcell"
                      className="cal-day"
                      data-date={date}
                      data-today={date === today || undefined}
                      data-future={date > today || undefined}
                      data-unread={entry.unread || undefined}
                      data-dots={entry.dots.length}
                      tabIndex={date === focus ? 0 : -1}
                      aria-label={days ? describeCalendarDay(entry, today) : "loading"}
                      aria-disabled={date > today || undefined}
                      aria-current={date === today ? "date" : undefined}
                      onFocus={() => setFocusDate(date)}
                      onClick={() => onOpenDay(date)}
                    >
                      <span className="cal-num mono" aria-hidden="true">{Number(date.slice(8))}</span>
                      <span className="cal-dots" aria-hidden="true">
                        {entry.dots.map((habit) => (
                          <span key={habit.id} data-habit={habit.id} className="cal-dot">
                            <Dot color={habit.color} />
                          </span>
                        ))}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        <section className="cal-legend" aria-label="Legend and counts">
          <header className="cal-legend-head">
            <Mono muted>Habit</Mono>
            <Mono muted>Days</Mono>
          </header>
          {shown.length === 0 ? (
            <p className="cal-none">
              <Mono muted>
                No habit is set to show on the calendar. Set show_on_calendar: true on a habit in habits.yaml, in the data folder.
              </Mono>
            </p>
          ) : (
            <ul className="cal-key">
              {shown.map((habit, i) => {
                const count = counts?.[i];
                return (
                  <li key={habit.id} data-habit={habit.id} aria-label={count ? `${habit.name}: ${count.done} of ${count.total} days` : habit.name}>
                    <Dot color={habit.color} small />
                    <span className="cal-key-name">{habit.name}</span>
                    <span className="cal-key-count title">
                      {count && (
                        <>
                          {count.done}
                          <span className="muted">/{count.total}</span>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
