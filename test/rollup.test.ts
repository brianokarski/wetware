/** The monthly roll-up, months/YYYY-MM.md (SPEC §6.3). */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cellState, FolderChangedError, habitHint, loadMonth, memoryFs, monthCount, monthDates, parseDay, parseHabits, rollupKeeper,
  monthsWithData, rollupMonthOf, rollupNoticeKey, rollupPath, rollupText, ROLLUP_MARKS, writeRollup, type DataFs, type Day, type Habit,
  type RollupWritten, type YearMonth,
} from "../src/data";

const NOVEMBER: YearMonth = { year: 2026, month: 11 };
const TODAY = "2026-11-17";

const FOLDER = new URL("./fixtures/data-folder/", import.meta.url);
const fixtureHabits = parseHabits(readFileSync(new URL("habits.yaml", FOLDER), "utf8"));
/** The made-up data folder's day files, as a memory folder holds them. */
const fixtureDays = (): Record<string, string> =>
  Object.fromEntries(readdirSync(new URL("days/", FOLDER)).map((name) => [`days/${name}`, readFileSync(new URL(`days/${name}`, FOLDER), "utf8")]));

const habits = parseHabits(`habits:
  - { id: weight, name: Weight, type: number, unit: lb }
  - { id: run, name: Run, type: check, source: intervals }
  - { id: sleep, name: Sleep, type: number, unit: h, source: intervals }
  - { id: morning_pages, name: Morning pages, type: progress, unit: words, goal: 750, source: morning_pages }
  - { id: meditate, name: Meditate, type: check }
  - { id: mood, name: Mood, type: scale }
  - { id: stretch, name: Stretch, type: duration, unit: min }
  - { id: travel, name: Travel, type: tag }
`);
const habit = (id: string): Habit => habits.find((h) => h.id === id)!;
/** A habit's row label: its name and the grid's small print. */
const label = (h: Habit) => (habitHint(h) ? `${h.name} (${habitHint(h)})` : h.name);

const file = (date: string, frontmatter = "", body = "") => `---\ndate: ${date}\n${frontmatter}---\n${body}`;
const day = (date: string, frontmatter = ""): Day => parseDay(file(date, frontmatter), date);

/** A roll-up from a few days, each given as its frontmatter. Every day given has a file. */
function rollup(given: Record<string, string>, options: { habits?: Habit[]; ym?: YearMonth; today?: string } = {}): string {
  const days = Object.fromEntries(Object.entries(given).map(([date, fm]) => [date, day(date, fm)]));
  return rollupText({ ym: options.ym ?? NOVEMBER, habits: options.habits ?? habits, days, files: Object.keys(given), today: options.today ?? TODAY });
}

/** The cells of a table row, by the text in its first cell. */
function tableRow(text: string, section: string, label: string): string[] {
  const part = text.split(`## ${section}\n`)[1];
  const line = part.split("\n").find((l) => l.startsWith(`| ${label} |`));
  if (!line) throw new Error(`No row ${label} in ${section}`);
  return line.slice(2, -2).split(" | ").slice(1);
}
const counts = (text: string, label: string) => {
  const [days, noData, average] = tableRow(text, "Counts", label);
  return { days, noData, average };
};
const boxes = (text: string, label: string) => tableRow(text, "The month", label);
const box = (text: string, label: string, date: string) => boxes(text, label)[Number(date.slice(8)) - 1];

/** A memory folder that records what is read, listed and written. */
function watched(initial: Record<string, string> = {}) {
  const fs = memoryFs(initial);
  const reads: string[] = [];
  const lists: string[] = [];
  const writes: string[] = [];
  const folder: DataFs = {
    read: (path) => (reads.push(path), fs.read(path)),
    write: (path, text) => (writes.push(path), fs.write(path, text)),
    list: (dir) => (lists.push(dir), fs.list(dir)),
    remove: (path, expected) => fs.remove(path, expected),
  };
  return { fs: folder, files: fs.files, reads, lists, writes };
}

describe("the roll-up of the fixture's November", () => {
  it("is the fixture folder's own months/2026-11.md, to the byte, so opening the fixture on its today writes nothing", async () => {
    const { fs } = watched(fixtureDays());
    const { text, path } = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(path).toBe("months/2026-11.md");
    expect(text).toBe(readFileSync(new URL(path, FOLDER), "utf8"));
  });

  it("counts each habit as the grid does, with monthCount", async () => {
    const { fs } = watched(fixtureDays());
    const days = await loadMonth(fs, NOVEMBER);
    const { text } = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    for (const h of fixtureHabits.filter((h) => !h.archived)) {
      const { done, total } = monthCount(h, Object.values(days), NOVEMBER);
      expect(counts(text, label(h)).days).toBe(`${done}/${total}`);
    }
  });
});

describe("what it says", () => {
  it("says it is made from the day files and written over, so it isn't to be edited", () => {
    const text = rollup({});
    expect(text.startsWith("# November 2026\n\n")).toBe(true);
    expect(text).toContain("Wetware makes this file from the day files in days/");
    expect(text).toContain("anything written here is written over");
  });

  it("lists habits down the left in the order it is given them, which is the grid's, and days across", () => {
    const text = rollup({});
    const labels = [...text.split("## The month\n")[1].matchAll(/^\| ([^|]+?) \|/gm)].map((m) => m[1]);
    expect(labels).toEqual([
      "Habit", "---", "Weight (lb)", "Run", "Sleep (h)", "Morning pages (750 words)", "Meditate", "Mood (1–5)", "Stretch (min)", "Travel",
    ]);
    const header = text.split("## The month\n\n")[1].split("\n")[0];
    expect(header).toBe(`| Habit | ${Array.from({ length: 30 }, (_, i) => i + 1).join(" | ")} |`);
    expect(boxes(text, "Run")).toHaveLength(30);
    // Reordered, the table follows.
    const reordered = rollup({}, { habits: [habit("mood"), habit("run")] });
    expect(reordered.indexOf("| Mood (1–5) |")).toBeLessThan(reordered.indexOf("| Run |"));
  });

  it("has a column for every day of the month, the 29th of a leap February included", () => {
    expect(boxes(rollup({}, { ym: { year: 2028, month: 2 }, today: "2028-03-01" }), "Run")).toHaveLength(29);
    expect(boxes(rollup({}, { ym: { year: 2027, month: 2 }, today: "2027-03-01" }), "Run")).toHaveLength(28);
    expect(counts(rollup({}, { ym: { year: 2028, month: 2 }, today: "2028-03-01" }), "Run").days).toBe("0/29");
  });

  it("puts a count beside each habit, as 'Run 14/30', and says nothing of streaks", () => {
    const text = rollup({
      "2026-11-01": "run: true\n",
      "2026-11-02": "run: true\n",
      "2026-11-03": "run: true\n",
      "2026-11-05": "run: false\n",
    });
    expect(counts(text, "Run").days).toBe("3/30");
    expect(counts(text, "Meditate").days).toBe("0/30");
    expect(text).not.toMatch(/streak|chain|in a row|consecutive|best run|🔥|badge/i);
  });

  it("counts morning pages on the days they reached their goal, and shows the word count on the days they didn't", () => {
    const text = rollup({ "2026-11-01": "morning_pages_words: 812\n", "2026-11-02": "morning_pages_words: 300\n" });
    expect(counts(text, "Morning pages (750 words)").days).toBe("1/30");
    expect(box(text, "Morning pages (750 words)", "2026-11-01")).toBe(ROLLUP_MARKS.done);
    expect(box(text, "Morning pages (750 words)", "2026-11-02")).toBe("300");
  });

  it("averages number and scale habits over the days that have a value, to one decimal place", () => {
    const text = rollup({
      "2026-11-01": "weight_lb: 172.4\nmood: 4\nstretch_min: 10\n",
      "2026-11-02": "weight_lb: 171.25\nmood: 3\nstretch_min: 20\n",
      "2026-11-03": "mood: 4\n",
      "2026-11-04": "weight_lb: null\nmood: null\n",
    });
    expect(counts(text, "Weight (lb)").average).toBe("171.8 over 2 days");
    expect(counts(text, "Mood (1–5)").average).toBe("3.7 over 3 days");
    // Only number and scale habits are averaged.
    expect(counts(text, "Stretch (min)").average).toBe("");
    expect(counts(text, "Run").average).toBe("");
    expect(counts(text, "Morning pages (750 words)").average).toBe("");
    expect(counts(rollup({ "2026-11-01": "mood: 5\n" }), "Mood (1–5)").average).toBe("5.0 over 1 day");
  });

  it("shows a habit with nothing this month in full: its row, 0 days, and no average", () => {
    const text = rollup({ "2026-11-01": "run: true\n" });
    expect(counts(text, "Weight (lb)")).toEqual({ days: "0/30", noData: "", average: "" });
    expect(boxes(text, "Weight (lb)").every((b) => b === "")).toBe(true);
  });

  it("writes values as the day file has them", () => {
    const text = rollup({ "2026-11-01": "weight_lb: 171\nsleep_h: 7.25\n", "2026-11-02": "weight_lb: -0.5\n" });
    expect(box(text, "Weight (lb)", "2026-11-01")).toBe("171");
    expect(box(text, "Sleep (h)", "2026-11-01")).toBe("7.25");
    expect(box(text, "Weight (lb)", "2026-11-02")).toBe("-0.5");
  });

  it("keeps a name with a | or a line break in it to one table cell", () => {
    const odd = parseHabits(`habits:\n  - { id: odd, name: "Gym | home", type: check }\n`);
    const text = rollup({ "2026-11-01": "odd: true\n" }, { habits: odd });
    expect(text).toContain("| Gym \\| home | 1/30 |");
  });
});

describe("a miss is not no data", () => {
  const given = {
    "2026-11-01": "run: true\nsleep_h: 7.5\nmeditate: true\n_sources:\n  run: intervals\n  sleep_h: intervals\n",
    // The source said the run didn't happen: that is known, and it's a miss.
    "2026-11-02": "run: false\n_sources:\n  run: intervals\n",
    // Sleep cleared by hand: manual, so a miss.
    "2026-11-03": "sleep_h: null\n_sources:\n  sleep_h: manual\n",
  };
  const text = rollup(given);

  it("marks a synced habit's silent day as no data, and leaves a manual habit's empty day empty", () => {
    expect(box(text, "Run", "2026-11-04")).toBe(ROLLUP_MARKS.noData);
    expect(box(text, "Sleep (h)", "2026-11-04")).toBe(ROLLUP_MARKS.noData);
    expect(box(text, "Meditate", "2026-11-04")).toBe("");
    expect(box(text, "Run", "2026-11-02")).toBe("");
    expect(box(text, "Sleep (h)", "2026-11-03")).toBe("");
    // Today and the days still to come are neither.
    expect(box(text, "Run", TODAY)).toBe("");
    expect(box(text, "Run", "2026-11-20")).toBe("");
    // And no data is counted on its own, apart from the count of days done.
    expect(counts(text, "Run")).toEqual({ days: "1/30", noData: "14", average: "" });
    expect(counts(text, "Meditate").noData).toBe("");
  });

  it("decides every box by cellState, as the grid does", () => {
    const days = Object.fromEntries(Object.entries(given).map(([date, fm]) => [date, day(date, fm)]));
    for (const h of habits) {
      monthDates(NOVEMBER).forEach((date, i) => {
        const cell = cellState(h, days[date] ?? parseDay(null, date), TODAY);
        const mark = boxes(text, label(h))[i];
        expect(mark === ROLLUP_MARKS.noData, `${h.id} ${date}`).toBe(cell.state === "no_data");
        expect(mark === "", `${h.id} ${date}`).toBe(cell.value === null && cell.state !== "no_data");
      });
    }
  });

  it("shames nobody: a miss is an empty box and nothing more", () => {
    expect(text).not.toMatch(/missed|miss\b|failed|broke|🔴|❌/i);
  });
});

describe("links to the day files", () => {
  it("links each day that has a file, by a path from the months folder, and no other day", () => {
    const text = rollup({ "2026-11-03": "run: true\n", "2026-11-17": "" });
    const links = [...text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ["Tuesday, November 3", "../days/2026-11-03.md"],
      ["Tuesday, November 17", "../days/2026-11-17.md"],
    ]);
  });

  it("says so when the month has no day files", () => {
    expect(rollup({})).toContain("## Days\n\nNo day files for November yet.\n");
  });

  it("shows a day whose file can't be read as unknown, and says it needs fixing", () => {
    const broken = parseDay("---\nrun: [true\n---\n", "2026-11-05");
    expect(broken.error).not.toBeNull();
    const text = rollupText({ ym: NOVEMBER, habits, days: { "2026-11-05": broken }, files: ["2026-11-05"], today: TODAY });
    expect(box(text, "Run", "2026-11-05")).toBe(ROLLUP_MARKS.unread);
    expect(box(text, "Meditate", "2026-11-05")).toBe(ROLLUP_MARKS.unread);
    expect(text).toContain("- [Thursday, November 5](../days/2026-11-05.md): could not be read, and needs fixing by hand\n");
    // Not counted as no data either: nothing is known of it. The 1st to the 16th are past, less the 5th.
    expect(counts(text, "Run").noData).toBe("15");
  });
});

describe("archived habits", () => {
  it("are left out of the table and the counts, as in the grid, and named once so their absence is plain", () => {
    const withArchived = parseHabits(`habits:
  - { id: run, name: Run, type: check }
  - { id: floss, name: Floss, type: check, archived: true }
  - { id: lift, name: Lift, type: check, archived: true }
`);
    const text = rollup({ "2026-11-01": "run: true\nfloss: true\n" }, { habits: withArchived });
    expect(text).not.toContain("| Floss |");
    expect(text).not.toContain("| Lift |");
    expect(text).toContain("Archived, and left out: Floss, Lift.\n");
    expect(rollup({})).not.toContain("Archived");
  });

  it("with nothing but archived habits, there is no table, only a word saying why", () => {
    const text = rollup({ "2026-11-01": "run: true\n" }, { habits: [{ ...habit("run"), archived: true }] });
    expect(text).not.toContain("## Counts");
    expect(text).not.toContain("## The month");
    expect(text).toContain("No habits to show.");
    expect(text).toContain("Archived, and left out: Run.");
    expect(text).toContain("](../days/2026-11-01.md)");
  });
});

describe("morning pages text stays where it is", () => {
  const SECRET = "the lighthouse keeper's second ledger";

  it("is never read, and never in the roll-up; the word count is", async () => {
    const { fs, reads, lists } = watched({
      "days/2026-11-10.md": file("2026-11-10", "morning_pages_words: 420\n_sources:\n  morning_pages_words: morning_pages\n"),
      "pages/2026-11-10.md": `${SECRET} ${"word ".repeat(415)}`,
    });
    const { text } = await writeRollup(fs, habits, NOVEMBER, TODAY);
    expect(text).not.toContain("lighthouse");
    expect(text).not.toContain("ledger");
    expect(text).not.toMatch(/pages\//i);
    expect(box(text, "Morning pages (750 words)", "2026-11-10")).toBe("420");
    expect([...reads, ...lists].filter((path) => /pages/i.test(path))).toEqual([]);
    expect(reads.every((path) => path.startsWith("days/") || path === "months/2026-11.md")).toBe(true);
  });

  it("leaves out the day's notes too: the roll-up links to them", () => {
    const text = rollupText({
      ym: NOVEMBER, habits, days: { "2026-11-10": parseDay(file("2026-11-10", "", "\nFoggy until noon.\n"), "2026-11-10") }, files: ["2026-11-10"], today: TODAY,
    });
    expect(text).not.toContain("Foggy");
  });

  it("the module names neither the pages folder nor the pages module", () => {
    const source = readFileSync(new URL("../src/data/rollup.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/["'`]pages["'`/]/i);
    expect(source).not.toMatch(/from\s*["'][^"']*pages["']/);
    expect(source).not.toMatch(/readPages|pagesPath|pagesWords/);
  });
});

describe("writing the file", () => {
  it("writes the same text from the same files, byte for byte, and writes nothing the second time", async () => {
    const { fs, files, writes } = watched(fixtureDays());
    const first = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(first.written).toBe(true);
    expect(files.get("months/2026-11.md")).toBe(first.text);
    const second = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(second).toEqual({ ...first, written: false });
    expect(writes.filter((path) => path.startsWith("months/"))).toEqual(["months/2026-11.md"]);
  });

  it("doesn't depend on the order the days come in, or on when it is made", () => {
    const days = Object.fromEntries(["2026-11-03", "2026-11-01", "2026-11-02"].map((date) => [date, day(date, "run: true\n")]));
    const reversed = Object.fromEntries(Object.entries(days).reverse());
    const a = rollupText({ ym: NOVEMBER, habits, days, files: Object.keys(days), today: TODAY });
    const b = rollupText({ ym: NOVEMBER, habits, days: reversed, files: Object.keys(reversed).reverse(), today: TODAY });
    expect(b).toBe(a);
    expect(a).not.toMatch(/\d{2}:\d{2}/);
  });

  it("writes again when a day changes, and after that, again nothing", async () => {
    const { fs, writes } = watched(fixtureDays());
    await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    await fs.write("days/2026-11-17.md", file("2026-11-17", "run: true\n"));
    const changed = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(changed.written).toBe(true);
    expect(box(changed.text, "Run", TODAY)).toBe(ROLLUP_MARKS.done);
    expect((await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY)).written).toBe(false);
    expect(writes.filter((path) => path.startsWith("months/"))).toHaveLength(2);
  });

  it("writes over a roll-up edited by hand", async () => {
    const { fs, files } = watched({ ...fixtureDays(), "months/2026-11.md": "# November\n\nMy own notes.\n" });
    const { written, text } = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(written).toBe(true);
    expect(files.get("months/2026-11.md")).toBe(text);
  });

  it("makes no roll-up for a month with no day files", async () => {
    const { fs, files, writes } = watched(fixtureDays());
    const december = await writeRollup(fs, fixtureHabits, { year: 2026, month: 12 }, TODAY);
    expect(december).toMatchObject({ path: "months/2026-12.md", written: false });
    expect(december.text).toContain("No day files for December yet.");
    expect(writes).toEqual([]);
    expect(files.has("months/2026-12.md")).toBe(false);
  });

  it("doesn't take the last days of October for November's", async () => {
    const { fs } = watched(fixtureDays());
    const { text } = await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    expect(text).not.toContain("2026-10-");
    const october = await writeRollup(fs, fixtureHabits, { year: 2026, month: 10 }, TODAY);
    expect(october.written).toBe(true);
    expect([...october.text.matchAll(/\]\(\.\.\/days\/([\d-]+)\.md\)/g)].map((m) => m[1])).toEqual(["2026-10-30", "2026-10-31"]);
  });

  it("brings a month's roll-up up to date when its day files are gone, and keeps the file", async () => {
    const { fs, files } = watched({ "days/2026-11-01.md": file("2026-11-01", "run: true\n") });
    await writeRollup(fs, habits, NOVEMBER, TODAY);
    files.delete("days/2026-11-01.md");
    const emptied = await writeRollup(fs, habits, NOVEMBER, TODAY);
    expect(emptied.written).toBe(true);
    expect(files.get("months/2026-11.md")).toContain("No day files for November yet.");
    expect(counts(emptied.text, "Run").days).toBe("0/30");
  });

  it("names the file by its month", () => {
    expect(rollupPath({ year: 2026, month: 1 })).toBe("months/2026-01.md");
  });
});

describe("keeping the roll-ups up to date", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const OCTOBER: YearMonth = { year: 2026, month: 10 };

  /** A keeper over a watched memory folder, with a short wait, recording what it made and what failed. */
  function keeping(initial: Record<string, string>, options: { ready?: () => boolean; fs?: DataFs } = {}) {
    const folder = watched(initial);
    const made: { month: string; written: boolean }[] = [];
    const failures: { month: string; error: unknown }[] = [];
    const keeper = rollupKeeper({
      fs: options.fs ?? folder.fs,
      current: () => ((options.ready ?? (() => true))() ? { habits: fixtureHabits, today: TODAY } : null),
      done: (ym, result: RollupWritten) => made.push({ month: `${ym.year}-${ym.month}`, written: result.written }),
      failed: (ym, error) => failures.push({ month: `${ym.year}-${ym.month}`, error }),
      delayMs: 5,
    });
    return { ...folder, keeper, made, failures };
  }

  it("names the month of a day file, and of nothing else", () => {
    expect(rollupMonthOf("days/2026-11-17.md")).toEqual(NOVEMBER);
    expect(rollupMonthOf("days/2026-02-30.md")).toBeNull();
    expect(rollupMonthOf("days/2026-11-17.md.tmp")).toBeNull();
    expect(rollupMonthOf("pages/2026-11-17.md")).toBeNull();
    expect(rollupMonthOf("months/2026-11.md")).toBeNull();
    expect(rollupMonthOf("habits.yaml")).toBeNull();
    expect(rollupNoticeKey(NOVEMBER)).toBe("rollup:2026-11");
  });

  it("makes each month a burst of changes touched once, after the last of them", async () => {
    const { keeper, made, files, writes } = keeping(fixtureDays());
    for (const date of ["2026-11-01", "2026-11-02", "2026-10-31", "2026-11-03"]) keeper.changed(`days/${date}.md`);
    expect(made).toEqual([]);
    await wait(40);
    expect(made).toEqual([{ month: "2026-11", written: true }, { month: "2026-10", written: true }]);
    expect(writes.filter((path) => path.startsWith("months/")).sort()).toEqual(["months/2026-10.md", "months/2026-11.md"]);
    expect(files.get("months/2026-11.md")).toBe((await writeRollup(memoryFs(fixtureDays()), fixtureHabits, NOVEMBER, TODAY)).text);
  });

  it("names every month the folder holds something of, oldest first and each the once", () => {
    expect(monthsWithData(["2026-11-17.md", "2026-11-01.md", "2026-10-31.md"], ["2026-11.md"])).toEqual([OCTOBER, NOVEMBER]);
    expect(monthsWithData([], ["2026-09.md"])).toEqual([{ year: 2026, month: 9 }]);
    expect(monthsWithData([], [])).toEqual([]);
  });

  it("pays no mind to anything in those folders that isn't a day or a month", () => {
    expect(monthsWithData(["notes.md", "2026-02-30.md", "2026-11-17.txt", ".DS_Store"], ["README.md", "2026-13.md", "2026-11.md.bak"])).toEqual([]);
  });

  it("makes every month the folder holds, so one nothing wrote to that day still comes right", async () => {
    // A month gone by, whose roll-up was made while its last days were still ahead: empty boxes, and no count of
    // the days the watch said nothing. Nothing writes to October again, so only the folder opening puts it right.
    const october = Object.fromEntries(Object.entries(fixtureDays()).map(([path, text]) => [path.replace("2026-11", "2026-10"), text.replace("2026-11", "2026-10")]));
    const stale = await writeRollup(memoryFs(october), fixtureHabits, OCTOBER, "2026-10-07");
    const { keeper, made, files } = keeping({ ...october, "months/2026-10.md": stale.text });
    // The 7th was that day, and the 8th and 9th were ahead: all three boxes empty, and none of them counted.
    expect([box(stale.text, "Run", "2026-10-07"), box(stale.text, "Run", "2026-10-09")]).toEqual(["", ""]);
    expect(counts(stale.text, label(habit("run"))).noData).toBe("");

    await keeper.touchKnown();
    await wait(40);
    expect(made).toEqual([{ month: "2026-10", written: true }]);
    const made_ = files.get("months/2026-10.md")!;
    expect(box(made_, "Run", "2026-10-07")).toBe(ROLLUP_MARKS.noData);
    // Now that the month is behind us, every day the source said nothing of is counted: the 7th, 8th and 9th, and
    // the thirteen days at the end of the month that have no day file at all.
    expect(counts(made_, label(habit("run"))).noData).toBe("16");
  });

  it("lets a folder it cannot read be, and makes what it is told of as it is told", async () => {
    const inner = memoryFs(fixtureDays());
    const fs: DataFs = { ...inner, list: (dir) => (dir === "months" ? Promise.reject(new Error("Not readable")) : inner.list(dir)) };
    const { keeper, made, failures } = keeping({}, { fs });
    await keeper.touchKnown();
    await wait(40);
    expect(failures).toEqual([]);
    expect(made).toEqual([]);

    keeper.changed("days/2026-11-17.md");
    await wait(40);
    expect(made).toEqual([{ month: "2026-11", written: true }]);
  });

  it("writes nothing when the month's roll-up already says it", async () => {
    const { keeper, made, writes, fs } = keeping(fixtureDays());
    await writeRollup(fs, fixtureHabits, NOVEMBER, TODAY);
    writes.length = 0;
    keeper.changed("days/2026-11-05.md");
    keeper.touch(NOVEMBER);
    await wait(40);
    expect(made).toEqual([{ month: "2026-11", written: false }]);
    expect(writes).toEqual([]);
  });

  it("pays no mind to files that are not day files, and never reads the pages folder", async () => {
    const { keeper, made, reads, lists, fs } = keeping({ ...fixtureDays(), "pages/2026-11-17.md": "Private words.\n" });
    for (const path of ["pages/2026-11-17.md", "months/2026-11.md", "habits.yaml", "settings.yaml"]) keeper.changed(path);
    await wait(40);
    expect(made).toEqual([]);
    expect(reads).toEqual([]);
    keeper.changed("days/2026-11-17.md");
    await wait(40);
    expect(made).toHaveLength(1);
    expect([...reads, ...lists].filter((path) => /pages/i.test(path))).toEqual([]);
    expect(await fs.read("months/2026-11.md")).not.toContain("Private");
  });

  it("waits while the folder is still loading, and goes with the next month asked for", async () => {
    let ready = false;
    const { keeper, made } = keeping(fixtureDays(), { ready: () => ready });
    keeper.changed("days/2026-10-31.md");
    await wait(40);
    expect(made).toEqual([]);
    ready = true;
    keeper.touch(NOVEMBER);
    await wait(40);
    expect(made.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
  });

  it("makes a month again that changed while it was being made", async () => {
    const inner = memoryFs(fixtureDays());
    let slow = true;
    const fs: DataFs = { ...inner, read: async (path) => (slow && path.startsWith("days/") && (await wait(10)), inner.read(path)) };
    const { keeper, made } = keeping({}, { fs });
    keeper.changed("days/2026-11-17.md");
    await wait(8);
    await inner.write("days/2026-11-17.md", file("2026-11-17", "run: true\n"));
    keeper.changed("days/2026-11-17.md");
    slow = false;
    await wait(80);
    expect(made.map((m) => m.month)).toEqual(["2026-11", "2026-11"]);
    expect(box((await inner.read("months/2026-11.md"))!, "Run", TODAY)).toBe(ROLLUP_MARKS.done);
  });

  it("hands a failure on, with its month, and goes on with the other months", async () => {
    const inner = memoryFs(fixtureDays());
    const fs: DataFs = { ...inner, write: async (path, text) => (path === "months/2026-10.md" ? Promise.reject(new Error("Disk full")) : inner.write(path, text)) };
    const { keeper, made, failures } = keeping({}, { fs });
    keeper.touch(OCTOBER);
    keeper.touch(NOVEMBER);
    await wait(40);
    expect(failures.map((f) => [f.month, (f.error as Error).message])).toEqual([["2026-10", "Disk full"]]);
    expect(made).toEqual([{ month: "2026-11", written: true }]);
  });

  it("stops without a word when the folder is changed under it, and makes nothing once stopped", async () => {
    const refused: DataFs = { ...memoryFs(fixtureDays()), list: () => Promise.reject(new FolderChangedError()) };
    const { keeper, made, failures } = keeping({}, { fs: refused });
    keeper.touch(NOVEMBER);
    await wait(40);
    expect(failures).toEqual([]);
    expect(made).toEqual([]);

    const other = keeping(fixtureDays());
    other.keeper.touch(NOVEMBER);
    other.keeper.stop();
    other.keeper.touch(OCTOBER);
    await wait(40);
    expect(other.made).toEqual([]);
    expect(other.writes).toEqual([]);
  });
});
