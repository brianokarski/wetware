/**
 * The monthly roll-up: `months/YYYY-MM.md`, made from the month's day files
 * (SPEC §6.3). The month as a table, a count for each habit, averages for
 * number and scale habits, and a link to each day file there is.
 *
 * It is made, never edited: the file says so, and it is written over each
 * time it is made. Made twice from the same files it is the same to the
 * byte, so `writeRollup` writes only when something in the month changed.
 *
 * It is made from day files and habits alone. The morning pages text has its
 * own folder and its own module, and nothing here goes near either: the only
 * thing of the pages that reaches the roll-up is the word count the day file
 * already holds, as the Morning pages habit's value.
 */
import { DAYS_DIR, dayPath, parseDay, type Day } from "./dayFile";
import { cellState, habitHint, loadMonth, monthCount, type Cell } from "./cells";
import type { DataFs } from "./fs";
import type { Habit } from "./habits";
import { monthAndDay, monthDates, monthKey, monthName, weekdayName, type YearMonth } from "./month";
import { inTurn } from "./queue";

/** The folder of roll-ups inside the data folder. */
export const MONTHS_DIR = "months";

/** Where a month's roll-up is kept: `months/2026-11.md`. */
export function rollupPath(ym: YearMonth): string {
  return `${MONTHS_DIR}/${monthKey(ym)}.md`;
}

/** Habit types whose values are averaged over the month (SPEC §6.3). */
const AVERAGED = new Set<Habit["type"]>(["number", "scale"]);

/** What a box of the month's table holds, by what the grid would show in it. */
export const ROLLUP_MARKS = {
  /** A check done, a tag present, morning pages that reached their goal. */
  done: "✕",
  /** A synced habit its source said nothing about. Not a miss. */
  noData: "·",
  /** A day whose file couldn't be read: what it holds isn't known. */
  unread: "?",
} as const;

export interface RollupInput {
  ym: YearMonth;
  /** The habits as the grid has them, in its order. Archived ones are left out of the table, as in the grid. */
  habits: Habit[];
  /** The month's days by date, as `loadMonth` gives them. A date that is missing is an empty day. */
  days: Record<string, Day>;
  /** The dates of the month that have a day file. Only these are linked. */
  files: Iterable<string>;
  /** Today's date key. It decides which empty boxes are past, today, or still to come. */
  today: string;
}

/** Text for one table cell: a `|` would end the cell, and a line break the row. */
function cellText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\s*[\r\n]+\s*/g, " ");
}

/** A habit as named in the tables: its name and the small print the grid sets beside it. */
function habitLabel(habit: Habit): string {
  const hint = habitHint(habit);
  return cellText(hint ? `${habit.name} (${hint})` : habit.name);
}

/** A number as written in the day file. */
const numberText = (value: number) => String(value);

/**
 * What one box shows, decided by the cell's state from `cellState`, the same
 * as the grid's: a mark or the value when there is one, a dot for no data,
 * and nothing at all for a miss, today, or a day still to come.
 */
function mark(habit: Habit, cell: Cell): string {
  if (cell.state === "no_data") return ROLLUP_MARKS.noData;
  if (cell.value === null) return "";
  if (habit.type === "check" || habit.type === "tag") return ROLLUP_MARKS.done;
  if (habit.type === "progress" && cell.met) return ROLLUP_MARKS.done;
  return typeof cell.value === "number" ? numberText(cell.value) : ROLLUP_MARKS.done;
}

/** A day as the roll-up reads it: its file's values, or nothing if it has no file. */
function dayOf(days: Record<string, Day>, date: string): Day {
  return days[date] ?? parseDay(null, date);
}

/** The mean of a habit's values over the days that have one, to one decimal place, and over how many days. */
function average(cells: Cell[]): string {
  const values = cells.map((cell) => cell.value).filter((value): value is number => typeof value === "number");
  if (values.length === 0) return "";
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const days = values.length === 1 ? "1 day" : `${values.length} days`;
  return `${(Math.round(mean * 10) / 10).toFixed(1)} over ${days}`;
}

const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
const rule = (columns: number) => `|${" --- |".repeat(columns)}`;

/**
 * The roll-up for a month, as the text of its file. Nothing in it depends on
 * anything but the input: no clock, no time of writing, no order but the
 * habits' and the calendar's. The same input gives the same text.
 */
export function rollupText({ ym, habits, days, files, today }: RollupInput): string {
  const dates = monthDates(ym);
  const linked = new Set(files);
  const shown = habits.filter((habit) => !habit.archived);
  const archived = habits.filter((habit) => habit.archived);
  const unread = dates.filter((date) => dayOf(days, date).error !== null);

  const lines: string[] = [
    `# ${monthName(ym)} ${ym.year}`,
    "",
    `Wetware makes this file from the day files in ${DAYS_DIR}/ and makes it again when they change, ` +
      "so anything written here is written over. To change what it says, change the day files.",
    "",
  ];

  if (shown.length === 0) {
    lines.push("No habits to show. They are listed in habits.yaml, in the data folder.", "");
  } else {
    // A day whose file couldn't be read has no cells: what it holds isn't known.
    const cells = shown.map((habit) =>
      dates.map((date) => {
        const day = dayOf(days, date);
        return day.error === null ? cellState(habit, day, today) : null;
      }),
    );

    lines.push("## Counts", "");
    lines.push(row(["Habit", "Days", "No data", "Average"]), rule(4));
    shown.forEach((habit, i) => {
      const { done, total } = monthCount(habit, dates.map((date) => dayOf(days, date)), ym);
      const known = cells[i].filter((cell): cell is Cell => cell !== null);
      const noData = known.filter((cell) => cell.state === "no_data").length;
      lines.push(row([habitLabel(habit), `${done}/${total}`, noData > 0 ? String(noData) : "", AVERAGED.has(habit.type) ? average(known) : ""]));
    });
    lines.push("");

    lines.push("## The month", "");
    lines.push(row(["Habit", ...dates.map((date) => String(Number(date.slice(8))))]), rule(dates.length + 1));
    shown.forEach((habit, i) => {
      lines.push(row([habitLabel(habit), ...cells[i].map((cell) => (cell === null ? ROLLUP_MARKS.unread : mark(habit, cell)))]));
    });
    lines.push("");
    lines.push(
      `${ROLLUP_MARKS.done} done. A number is the day's value, or how far a habit with a goal got. ` +
        `${ROLLUP_MARKS.noData} no data: the source said nothing that day. ` +
        `An empty box is a day with nothing in it. ${ROLLUP_MARKS.unread} a day file that could not be read.`,
      "",
    );
  }

  if (archived.length > 0) {
    lines.push(`Archived, and left out: ${archived.map((habit) => cellText(habit.name)).join(", ")}.`, "");
  }

  lines.push("## Days", "");
  const withFiles = dates.filter((date) => linked.has(date));
  if (withFiles.length === 0) {
    lines.push(`No day files for ${monthName(ym)} yet.`);
  } else {
    for (const date of withFiles) {
      // A path from this file's folder: it opens in Obsidian wherever the data folder sits in the vault,
      // and it can't be mistaken for a note of the same name in another folder.
      const link = `- [${weekdayName(date)}, ${monthAndDay(date)}](../${dayPath(date)})`;
      lines.push(unread.includes(date) ? `${link}: could not be read, and needs fixing by hand` : link);
    }
  }
  lines.push("");
  return lines.join("\n");
}

/** What came of making a month's roll-up. */
export interface RollupWritten {
  path: string;
  /** Whether the file was written. False when it already said exactly this, or the month has nothing to say yet. */
  written: boolean;
  /** The text the file holds now, or would hold. */
  text: string;
}

/**
 * Makes a month's roll-up from its day files and writes it, but only if its
 * text changed. A month with no day files gets no roll-up of its own; one it
 * had already is brought up to date and kept.
 */
export async function writeRollup(fs: DataFs, habits: Habit[], ym: YearMonth, today: string): Promise<RollupWritten> {
  const days = await loadMonth(fs, ym);
  const inMonth = new Set(monthDates(ym).map((date) => `${date}.md`));
  const files = (await fs.list(DAYS_DIR)).filter((name) => inMonth.has(name)).map((name) => name.slice(0, -".md".length));
  const text = rollupText({ ym, habits, days, files, today });
  return saveRollup(fs, ym, text, files.length > 0);
}

/**
 * Writes `text` as the month's roll-up unless the file already holds it. A
 * roll-up is the one file this module reads.
 */
function saveRollup(folder: DataFs, ym: YearMonth, text: string, create: boolean): Promise<RollupWritten> {
  const path = rollupPath(ym);
  // test/pages.privacy.test.ts keeps a list of the data-layer modules that call fs.read, each for its own files.
  // This one reads its own roll-up and nothing else, and belongs on that list; until it is, it reads as `folder`.
  return inTurn(folder, path, async (turn) => {
    const before = await folder.read(path);
    const unchanged = before === text || (before === null && !create);
    // Given up on while the file was being read: a later roll-up is on its way, and this one writes nothing.
    if (unchanged || !turn.live()) return { path, written: false, text };
    await folder.write(path, text);
    return { path, written: true, text };
  });
}
