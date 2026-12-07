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
import { FolderChangedError, type DataFs } from "./fs";
import type { Habit } from "./habits";
import { monthAndDay, monthDates, monthKey, monthName, parseDateKey, weekdayName, type YearMonth } from "./month";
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
function saveRollup(fs: DataFs, ym: YearMonth, text: string, create: boolean): Promise<RollupWritten> {
  const path = rollupPath(ym);
  return inTurn(fs, path, async (turn) => {
    const before = await fs.read(path);
    const unchanged = before === text || (before === null && !create);
    // Given up on while the file was being read: a later roll-up is on its way, and this one writes nothing.
    if (unchanged || !turn.live()) return { path, written: false, text };
    await fs.write(path, text);
    return { path, written: true, text };
  });
}

/** The month whose roll-up a file in the data folder feeds: a day file's month, or null for any other file. */
export function rollupMonthOf(path: string): YearMonth | null {
  const match = new RegExp(`^${DAYS_DIR}/(\\d{4}-\\d{2}-\\d{2})\\.md$`).exec(path);
  const parts = match && parseDateKey(match[1]);
  return parts ? { year: parts.year, month: parts.month } : null;
}

/** The notice key for a month's roll-up that could not be written. */
export const rollupNoticeKey = (ym: YearMonth) => `rollup:${monthKey(ym)}`;

/**
 * Every month the data folder has something to say about: one with a day
 * file, and one with a roll-up already. Sorted, oldest first, each the once.
 *
 * A roll-up is read against a day, so a month's own file goes out of date
 * without any of its day files changing: the empty boxes of a day that has
 * since gone by are no longer waiting, and a synced habit's are "no data".
 * So the months are all made again when a folder opens, and the ones that
 * nothing wrote to that day come right.
 */
export function monthsWithData(dayFiles: string[], rollupFiles: string[]): YearMonth[] {
  const found = new Map<string, YearMonth>();
  for (const name of dayFiles) {
    const parts = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name) && parseDateKey(name.slice(0, -".md".length));
    if (parts) found.set(monthKey(parts), { year: parts.year, month: parts.month });
  }
  for (const name of rollupFiles) {
    const match = /^(\d{4})-(\d{2})\.md$/.exec(name);
    if (!match) continue;
    const ym = { year: Number(match[1]), month: Number(match[2]) };
    if (ym.month >= 1 && ym.month <= 12) found.set(monthKey(ym), ym);
  }
  return [...found.keys()].sort().map((key) => found.get(key) as YearMonth);
}

/**
 * How long the keeper waits after a change before it makes a month's roll-up
 * again. None to speak of: the changes asked for together are taken
 * together, and the roll-up is on disk a moment after the day file. A
 * caller with a run of writes to make (a sync) holds the keeper off until
 * it is done (`current` returning null).
 */
export const ROLLUP_DELAY_MS = 0;

export interface RollupKeeperOptions {
  fs: DataFs;
  /** The habits as the grid has them, and today's date key, as they are now. Null to hold off: the folder is still loading, or a sync is writing. */
  current: () => { habits: Habit[]; today: string } | null;
  /** A month's roll-up was made: written, or found to say this already. */
  done: (ym: YearMonth, result: RollupWritten) => void;
  /** A month's roll-up could not be made or written. Not called when the folder was changed under it. */
  failed: (ym: YearMonth, error: unknown) => void;
  delayMs?: number;
}

export interface RollupKeeper {
  /** A file in the data folder was written or removed. A day file's month is made again; anything else is no concern of the roll-up. */
  changed(path: string): void;
  /** Makes a month's roll-up again, once the day files have stopped changing for a moment. */
  touch(ym: YearMonth): void;
  /**
   * Makes every month the folder holds something of again: each one with a
   * day file or a roll-up (`monthsWithData`). For a folder that has just
   * opened, where any month may have been edited in another app, or gone out
   * of date by the passing of a day. Resolves once the months are asked for,
   * not once they are written; the folder it can't read, it lets be.
   */
  touchKnown(): Promise<void>;
  /** Makes nothing more: the folder it was for is no longer open. */
  stop(): void;
}

/**
 * Keeps the roll-ups of one data folder up to date. The months it is told of
 * are made again once the changes asked for with them have landed. While it
 * is held off, they wait, and go with the next month asked for: a sync that
 * writes thirty day files, holding it off as it writes, makes each month it
 * touched once, not thirty times. Months are made one after another, and a
 * month that changes while it is being made is made again after. Each is
 * written only if its text changed (`writeRollup`).
 *
 * Nothing here holds anything up: a roll-up is made after the day files are
 * on disk, and a failure is handed to `failed` and goes no further.
 */
export function rollupKeeper({ fs, current, done, failed, delayMs = ROLLUP_DELAY_MS }: RollupKeeperOptions): RollupKeeper {
  const pending = new Map<string, YearMonth>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;

  const schedule = () => {
    if (stopped || running) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, delayMs);
  };

  const run = async () => {
    const now = current();
    // Held off: the months wait, and go with the next one asked for.
    if (stopped || now === null || pending.size === 0) return;
    running = true;
    const months = [...pending.values()];
    pending.clear();
    for (const ym of months) {
      if (stopped) break;
      try {
        done(ym, await writeRollup(fs, now.habits, ym, now.today));
      } catch (e) {
        if (e instanceof FolderChangedError) stopped = true;
        else if (!stopped) failed(ym, e);
      }
    }
    running = false;
    // Changes that came while these were being made.
    if (pending.size > 0) schedule();
  };

  const touch = (ym: YearMonth) => {
    if (stopped) return;
    pending.set(monthKey(ym), ym);
    schedule();
  };

  return {
    changed: (path) => {
      const ym = rollupMonthOf(path);
      if (ym) touch(ym);
    },
    touch,
    touchKnown: async () => {
      if (stopped) return;
      try {
        const [dayFiles, rollupFiles] = await Promise.all([fs.list(DAYS_DIR), fs.list(MONTHS_DIR)]);
        for (const ym of monthsWithData(dayFiles, rollupFiles)) touch(ym);
      } catch {
        // The months of this folder aren't known, so none is made from here.
        // The ones written to while it is open are made as they are written,
        // and what's missed is made the next time a folder opens.
      }
    },
    stop: () => {
      stopped = true;
      pending.clear();
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
