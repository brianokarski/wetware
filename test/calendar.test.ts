import { describe, expect, it } from "vitest";
import { parseDay, parseHabits, type Day, type Habit } from "../src/data";
import {
  calendarCounts, calendarDay, calendarHabits, calendarWeeks, describeCalendarDay, moveWithin, sameDayIn, weekdayHeads,
} from "../src/data/calendar";

const TODAY = "2026-11-17";
const NOVEMBER = { year: 2026, month: 11 };

const habits = parseHabits(`habits:
  - { id: weight, type: number, unit: lb, show_on_calendar: false, color: "#111111" }
  - { id: run, name: Run, type: check, source: intervals, show_on_calendar: true, color: "#3A7D44" }
  - { id: lift, name: Lift, type: check, source: intervals, show_on_calendar: true, color: "#C2452D" }
  - { id: morning_pages, name: Morning pages, type: progress, unit: words, goal: 750, source: morning_pages, show_on_calendar: true, color: "#D9A21B" }
  - { id: meditate, name: Meditate, type: check, show_on_calendar: true, color: "#7A4FA3" }
  - { id: travel, name: Travel, type: tag, show_on_calendar: true }
  - { id: floss, name: Floss, type: check, show_on_calendar: true, archived: true }
`);
const shown = calendarHabits(habits);
const day = (date: string, frontmatter = ""): Day => parseDay(`---\ndate: ${date}\n${frontmatter}---\n`, date);
const names = (list: Habit[]) => list.map((habit) => habit.name);

describe("the weeks of a month", () => {
  it("lays November 2026 out Sunday first, with blanks before the 1st and after the 30th", () => {
    const weeks = calendarWeeks(NOVEMBER);
    // 2026-11-01 is a Sunday.
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"]);
    expect(weeks[4]).toEqual(["2026-11-29", "2026-11-30", null, null, null, null, null]);
  });

  it("pads the first week when the month starts mid-week", () => {
    // 2026-12-01 is a Tuesday.
    const weeks = calendarWeeks({ year: 2026, month: 12 });
    expect(weeks[0]).toEqual([null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    expect(weeks.at(-1)!.filter(Boolean).at(-1)).toBe("2026-12-31");
  });

  it("can start the week on Monday", () => {
    const weeks = calendarWeeks(NOVEMBER, 1);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-11-01"]);
    expect(weeks).toHaveLength(6);
    expect(weekdayHeads(1).map((head) => head.short)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  });

  it("holds every day of every month exactly once, in whole weeks", () => {
    for (let month = 1; month <= 12; month++) {
      for (const year of [2026, 2027, 2028]) {
        const days = calendarWeeks({ year, month }).flat();
        expect(days.length % 7).toBe(0);
        const real = days.filter((date): date is string => date !== null);
        expect(real).toEqual([...real].sort());
        expect(new Set(real).size).toBe(real.length);
        expect(real.length).toBe(new Date(year, month, 0).getDate());
      }
    }
  });

  it("fits a February of four whole weeks in four rows", () => {
    // 2026-02-01 is a Sunday and the month has 28 days.
    expect(calendarWeeks({ year: 2026, month: 2 })).toHaveLength(4);
  });

  it("names the weekdays", () => {
    expect(weekdayHeads()[0]).toEqual({ long: "Sunday", short: "Sun" });
    expect(weekdayHeads()).toHaveLength(7);
  });
});

describe("which habits are on the calendar", () => {
  it("takes those set to show, not archived, in order", () => {
    expect(names(shown)).toEqual(["Run", "Lift", "Morning pages", "Meditate", "Travel"]);
  });

  it("is empty when none is set to show", () => {
    expect(calendarHabits(habits.map((habit) => ({ ...habit, show_on_calendar: false })))).toEqual([]);
    expect(calendarHabits([])).toEqual([]);
  });
});

describe("a day's dots", () => {
  it("gets one for each shown habit that counted, in the habit's order", () => {
    const entry = calendarDay(shown, day("2026-11-10", "run: true\nlift: false\nmeditate: true\nmorning_pages_words: 800\ntags: [travel]\n"), "2026-11-10", TODAY);
    expect(names(entry.dots)).toEqual(["Run", "Morning pages", "Meditate", "Travel"]);
    expect(entry.unread).toBe(false);
  });

  it("does not give a habit that isn't on the calendar a dot", () => {
    const entry = calendarDay(shown, day("2026-11-10", "weight_lb: 171\nrun: true\n"), "2026-11-10", TODAY);
    expect(names(entry.dots)).toEqual(["Run"]);
  });

  it("gives a progress habit its dot only when the goal is met, as its count does", () => {
    expect(calendarDay(shown, day("2026-11-10", "morning_pages_words: 300\n"), "2026-11-10", TODAY).dots).toEqual([]);
    expect(names(calendarDay(shown, day("2026-11-10", "morning_pages_words: 750\n"), "2026-11-10", TODAY).dots)).toEqual(["Morning pages"]);
  });

  it("draws nothing for a day with nothing on it, and says nothing about a miss", () => {
    const entry = calendarDay(shown, day("2026-11-09"), "2026-11-09", TODAY);
    expect(entry.dots).toEqual([]);
    // Meditate is manual: an empty past day is a miss, and a miss is no mark and no word.
    expect(names(entry.noData)).toEqual(["Run", "Lift"]);
    expect(describeCalendarDay(entry, TODAY)).not.toMatch(/miss|empty|failed|broke/i);
  });

  it("tells a synced habit with no data from a day it wasn't done, in words and never as a dot", () => {
    // Run said no, explicitly: known, not missing. Lift has no data from intervals.icu.
    const entry = calendarDay(shown, day("2026-11-09", "run: false\n"), "2026-11-09", TODAY);
    expect(names(entry.noData)).toEqual(["Lift"]);
    expect(entry.dots).toEqual([]);
    expect(describeCalendarDay(entry, TODAY)).toBe("Monday, November 9, 2026, no data for Lift");
  });

  it("gives no dot to a habit of an unrecognised value", () => {
    const entry = calendarDay(shown, day("2026-11-10", 'run: "yes"\nmeditate: 1\n'), "2026-11-10", TODAY);
    expect(entry.dots).toEqual([]);
  });

  it("has nothing for a day not yet loaded, and flags a day whose file can't be read", () => {
    expect(calendarDay(shown, undefined, "2026-11-10", TODAY)).toEqual({ date: "2026-11-10", dots: [], noData: [], unread: false });
    const broken = { ...day("2026-11-11", "run: true\n"), error: "Invalid YAML" };
    const entry = calendarDay(shown, broken, "2026-11-11", TODAY);
    expect(entry).toMatchObject({ dots: [], unread: true });
    expect(describeCalendarDay(entry, TODAY)).toBe("Wednesday, November 11, 2026, file needs fixing");
  });

  it("does not say a day to come has no data", () => {
    const entry = calendarDay(shown, day("2026-11-20"), "2026-11-20", TODAY);
    expect(entry.noData).toEqual([]);
    expect(describeCalendarDay(entry, TODAY)).toBe("Friday, November 20, 2026, not here yet");
  });

  it("describes today, and a day with dots by name", () => {
    expect(describeCalendarDay(calendarDay(shown, day(TODAY), TODAY, TODAY), TODAY)).toBe("Tuesday, November 17, 2026, today");
    const entry = calendarDay(shown, day("2026-11-10", "run: true\nmeditate: true\n"), "2026-11-10", TODAY);
    expect(describeCalendarDay(entry, TODAY)).toBe("Tuesday, November 10, 2026, Run, Meditate, no data for Lift");
  });
});

describe("the month's counts", () => {
  const days: Record<string, Day> = {
    "2026-11-01": day("2026-11-01", "run: true\nmeditate: true\n"),
    "2026-11-02": day("2026-11-02", "run: true\nmorning_pages_words: 750\n"),
    "2026-11-03": day("2026-11-03", "run: false\nmorning_pages_words: 200\ntags: [travel]\n"),
    "2026-11-04": { ...day("2026-11-04", "run: true\n"), error: "unreadable" },
  };

  it("counts days out of the month's days, and nothing else", () => {
    const counts = calendarCounts(shown, days, NOVEMBER, TODAY);
    expect(counts.map((count) => [count.habit.name, count.done, count.total])).toEqual([
      ["Run", 2, 30], ["Lift", 0, 30], ["Morning pages", 1, 30], ["Meditate", 1, 30], ["Travel", 1, 30],
    ]);
  });

  it("is the number of dots drawn for the habit", () => {
    const counts = calendarCounts(shown, days, NOVEMBER, TODAY);
    for (const { habit, done } of counts) {
      const drawn = Object.keys(days).filter((date) => calendarDay(shown, days[date], date, TODAY).dots.includes(habit));
      expect(drawn).toHaveLength(done);
    }
  });

  it("uses the length of the month", () => {
    expect(calendarCounts(shown, {}, { year: 2027, month: 2 }, TODAY)[0].total).toBe(28);
    expect(calendarCounts(shown, {}, { year: 2026, month: 10 }, TODAY)[0].total).toBe(31);
  });

  it("is all zeros for a month with nothing in it", () => {
    expect(calendarCounts(shown, {}, NOVEMBER, TODAY).every((count) => count.done === 0)).toBe(true);
  });
});

describe("moving between days with the keyboard", () => {
  it("goes a day left or right, and a week up or down", () => {
    expect(moveWithin("2026-11-17", "ArrowLeft", NOVEMBER)).toBe("2026-11-16");
    expect(moveWithin("2026-11-17", "ArrowRight", NOVEMBER)).toBe("2026-11-18");
    expect(moveWithin("2026-11-17", "ArrowUp", NOVEMBER)).toBe("2026-11-10");
    expect(moveWithin("2026-11-17", "ArrowDown", NOVEMBER)).toBe("2026-11-24");
  });

  it("stays put at the month's edges", () => {
    expect(moveWithin("2026-11-01", "ArrowLeft", NOVEMBER)).toBe("2026-11-01");
    expect(moveWithin("2026-11-30", "ArrowRight", NOVEMBER)).toBe("2026-11-30");
    expect(moveWithin("2026-11-03", "ArrowUp", NOVEMBER)).toBe("2026-11-03");
    expect(moveWithin("2026-11-28", "ArrowDown", NOVEMBER)).toBe("2026-11-28");
  });

  it("takes Home and End to the first and last day, as the grid does", () => {
    expect(moveWithin("2026-11-17", "Home", NOVEMBER)).toBe("2026-11-01");
    expect(moveWithin("2026-11-17", "End", NOVEMBER)).toBe("2026-11-30");
    expect(moveWithin("2028-02-10", "End", { year: 2028, month: 2 })).toBe("2028-02-29");
  });

  it("ignores any other key", () => {
    for (const key of ["a", "Enter", " ", "Tab", "PageUp", "Escape"]) expect(moveWithin("2026-11-17", key, NOVEMBER)).toBeNull();
  });

  it("keeps the day of the month across months, or takes the last of a shorter one", () => {
    expect(sameDayIn("2026-11-17", { year: 2026, month: 10 })).toBe("2026-10-17");
    expect(sameDayIn("2026-10-31", { year: 2026, month: 11 })).toBe("2026-11-30");
    expect(sameDayIn("2027-01-30", { year: 2027, month: 2 })).toBe("2027-02-28");
    expect(sameDayIn("2028-01-30", { year: 2028, month: 2 })).toBe("2028-02-29");
  });
});
