import { useEffect, useRef } from "react";
import { addDays, monthOf, reason, rollupKeeper, rollupNoticeKey, rollupPath, type DataFs, type Habit, type RollupKeeper } from "../data";
import { onFileChanged } from "./tauri";

interface Options {
  /** The number of the folder now open, and file access to it. Null while none is. */
  folder: number | null;
  fs: DataFs | null;
  /** The habits as the grid has them. */
  habits: Habit[];
  /** Whether the folder's habits and settings are in. Until they are, no roll-up is made. */
  ready: boolean;
  /** A sync is writing day files. The months it touches are made once it is done, not once for each file. */
  syncing: boolean;
  today: string;
  notify: (key: string, text: string) => void;
  settle: (...keys: string[]) => void;
}

/**
 * Keeps `months/YYYY-MM.md` up to date (SPEC §6.3). A month's roll-up is
 * made again whenever one of its day files is written or removed, whoever
 * wrote it: a box in the grid, the day view, the writing room's count, a
 * sync (once, when the sync is done). And the current month's is made when
 * the folder opens, when the habits change and when the day turns, so that
 * edits made in another app while this one was shut are taken in, and
 * yesterday's empty boxes turn to "no data" where they should.
 *
 * It runs beside everything else and holds nothing up. A roll-up that can't
 * be written is said on the message line, and the notice goes when it next
 * is. Nothing is written when the text is what the file already holds.
 */
export function useRollups({ folder, fs, habits, ready, syncing, today, notify, settle }: Options) {
  const free = ready && !syncing;
  const latest = useRef({ habits, free, today });
  useEffect(() => {
    latest.current = { habits, free, today };
  });

  const keeper = useRef<RollupKeeper | null>(null);
  useEffect(() => {
    if (folder === null || !fs) return;
    const kept = rollupKeeper({
      fs,
      current: () => (latest.current.free ? latest.current : null),
      done: (ym) => settle(rollupNoticeKey(ym)),
      failed: (ym, e) => notify(rollupNoticeKey(ym), `The month's roll-up, ${rollupPath(ym)}, was not brought up to date. ${reason(e)}`),
    });
    keeper.current = kept;
    const stopListening = onFileChanged(folder, kept.changed);
    return () => {
      stopListening();
      kept.stop();
      if (keeper.current === kept) keeper.current = null;
    };
  }, [folder, fs, notify, settle]);

  // The folder has opened, a sync is done, the habits have changed, or the day has turned: this month, and the one
  // yesterday was in. Any month a sync wrote to goes with them.
  useEffect(() => {
    if (!free) return;
    keeper.current?.touch(monthOf(today));
    keeper.current?.touch(monthOf(addDays(today, -1)));
  }, [fs, free, habits, today]);
}
