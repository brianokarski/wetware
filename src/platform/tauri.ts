import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FolderChangedError, type DataFs } from "../data";
import { asProblem, SyncFailure, type SyncSources } from "../sync";

/** A folder the shell has opened as the data folder, and the number it gave that opening. */
export interface OpenFolder {
  path: string;
  id: number;
}

/** What the shell refuses a command with when the folder it was for is no longer the one open. */
const FOLDER_CHANGED = "The data folder was changed";

const guarded = <T>(call: Promise<T>): Promise<T> =>
  call.catch((e: unknown) => {
    throw e === FOLDER_CHANGED ? new FolderChangedError() : e;
  });

const opened = new Map<number, DataFs>();

/** Who is told when a file in a folder has been written or removed. */
const changeListeners = new Set<(folder: number, path: string) => void>();

/**
 * Tells the listeners that the shell has written or removed a file: the path
 * only, never what is in it. A listener's trouble is its own: the write has
 * landed, and is not reported as failed because of it.
 */
const told = (folder: number, path: string) => () => {
  for (const listener of changeListeners) {
    try {
      listener(folder, path);
    } catch {
      // Nothing to undo: the file is written.
    }
  }
};

/**
 * Calls `listener` with the path of each file the app writes or removes in
 * this opening of the data folder, once the shell says it is done. A write
 * that fails is not passed on: nothing changed. Returns a function that stops
 * listening.
 */
export function onFileChanged(folder: number, listener: (path: string) => void): () => void {
  const each = (changed: number, path: string) => {
    if (changed === folder) listener(path);
  };
  changeListeners.add(each);
  return () => void changeListeners.delete(each);
}

/**
 * File access to one opening of the data folder. Every read and write carries
 * that opening's number, and the shell refuses it (`FolderChangedError`) once
 * another folder has been opened: nothing worked out for one folder can land
 * in another. The same number always gives the same object, so edits to one
 * file queue up behind each other.
 */
export function folderFs(folder: number): DataFs {
  let fs = opened.get(folder);
  if (!fs) {
    fs = {
      read: (path) => guarded(invoke<string | null>("data_read", { folder, path })),
      write: (path, contents) => guarded(invoke<void>("data_write", { folder, path, contents })).then(told(folder, path)),
      list: (dir) => guarded(invoke<string[]>("data_list", { folder, dir })),
      remove: (path, expected) => guarded(invoke<void>("data_remove", { folder, path, expected })).then(told(folder, path)),
    };
    opened.set(folder, fs);
  }
  return fs;
}

/**
 * The shell holds a window that is asked to close, and an app that is asked
 * to quit, until what is typed has been saved. It asks here, and waits a
 * short while for the answer: `flush` saves everything that is waiting to
 * be saved and resolves when it is on disk, and the shell is then told it
 * may close. If `flush` fails the shell is told all the same: quitting is
 * never held up by a save that can't be made. Returns a function that stops
 * listening.
 */
export function onFlushAsked(flush: () => Promise<void>): () => void {
  const listening = listen("flush-asked", () => {
    void flush()
      .catch(() => {})
      .then(() => invoke<void>("flush_done"))
      .catch(() => {});
  });
  return () => void listening.then((stop) => stop()).catch(() => {});
}

/** The folder now open, or null if none has been chosen yet. */
export const getDataRoot = () => invoke<OpenFolder | null>("get_data_root");

/**
 * The webview can't name a data folder. It can ask the shell to show the
 * native folder picker, or to use the suggested folder; either way the shell
 * opens the folder itself and reports it. Null if the picker was cancelled:
 * then nothing has changed.
 */
export const chooseDataRoot = () => invoke<OpenFolder | null>("choose_data_root");
export const adoptSuggestedDataRoot = () => invoke<OpenFolder>("use_suggested_data_root");
/** `~/Documents/Wetware Data`, spelled out. For display only. */
export const suggestedDataRoot = () => invoke<string>("suggested_data_root");

/** The key goes into the Keychain and never comes back to the webview. */
export const intervalsKey = {
  set: (key: string) => invoke<void>("intervals_key_set", { key }),
  exists: () => invoke<boolean>("intervals_key_exists"),
  delete: () => invoke<void>("intervals_key_delete"),
};

/** A fetch the shell turned down, as the `SyncFailure` the sync rules expect. */
const fetched = (call: Promise<unknown>) =>
  call.catch((e: unknown) => {
    throw new SyncFailure(asProblem(e));
  });

/**
 * The network, by way of the shell. The webview names what it wants (which
 * list, which days, which place) and the shell builds the URL, adds the key
 * from the Keychain where one is needed, and makes the call.
 */
export const syncSources: SyncSources = {
  intervals: (kind, oldest, newest) => fetched(invoke("intervals_fetch", { kind, oldest, newest })),
  weather: (latitude, longitude, oldest, newest) =>
    fetched(invoke("weather_fetch", { latitude, longitude, oldest, newest })),
};

/** What the app remembers about syncing. Kept in the app's own config, outside the data folder. */
export interface SyncState {
  /** When a sync last reached a source, in milliseconds since 1970. Null: not yet, on this data folder. */
  last_synced_ms: number | null;
  /** Whether the user has been told that intervals.icu isn't connected. */
  intervals_hint_shown: boolean;
}

/** The sync record of one opening of the data folder. Refused, like file access, once another is open. */
export const syncStateOf = (folder: number) => ({
  get: () => guarded(invoke<SyncState>("sync_state_get", { folder })),
  set: (state: SyncState) => guarded(invoke<void>("sync_state_set", { folder, state })),
});
