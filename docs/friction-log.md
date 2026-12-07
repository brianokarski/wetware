# Friction log

One line per moment where something was slow, confusing, missing or annoying in daily use (M7). Not a bug tracker and not a design document: write what happened, not what to build. Fixes go in as they are made; anything that wants a redesign waits for M8.

Newest last.

## 2026-12-07 — first run on a real folder

Built the same day: habits can now be clicked through their values (`step` in `habits.yaml`), which is what makes logging a mood or a brain fog a single click. See "Entering a value" in `how-it-works.md`.

- The app has never been bundled. Running it means `npm run tauri dev` from a terminal, which is not a thing you can "live with". Needs `npm run tauri build` and the `.app` in the Dock.
- `settings.yaml` is never written. The app seeds `habits.yaml` on first run but settings live on `DEFAULT_SETTINGS` in code until something is changed, so the folder does not look like SPEC §6.1 says it does, and the settings can't be found or edited by hand. Fixed? no
- Clearing a synced habit's value by hand writes `sleep_h: null` with `_sources: sleep_h: manual`. That is a manual value, so sync will never fill that day again. Clearing a box reads as "there is nothing here", not "never put anything here". Fixed? no — and clicking through a cycle past its last value now empties a box the same way, so it is easier to hit. Whether an emptied box should instead take the key out and hand the day back to sync is one for M8.
- `dev/shots.mjs` had an assertion that could never fail: `count('.grid-cell[data-habit="sleep_h"]') === 0`, where `data-habit` holds the habit's id (`sleep`), not its day key. It was checking the absence of something that was never there. Worth a sweep for others like it.
- No weather yet: the location is empty and there is no obvious prompt to set one. Open-Meteo needs a latitude and longitude from Settings.
- Sync has still never run against intervals.icu: no key in the Keychain. Everything under "Not yet confirmed against a real account" in `how-it-works.md` is still unconfirmed.
- Today is 7 December, so the app opens on a nearly empty December and sync only covers 24 November onwards. November's real data would have to be backfilled, and there is no way to do that in the app.
