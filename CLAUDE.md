# CityRoute — rules for AI assistants

## Protected exam routes (checkpoint CityRoute-Routes-Checkpoint-2026-12-06)

The four exam routes are locked: see `route-protection/CHECKPOINT.md` and
`route-protection/routes.lock.json` (64 files: route geometry, road lines, PIN kilometres /
coordinates / texts, finish, speed bands, GPS / arrow / PIN engine, PIN / start / finish voice files).

- Do not change a protected file unless the user asked for that route change.
- If a task touches a protected file, or `npm run routes:check` / `npm run build` /
  the `route-protection` test reports a change, STOP and show the user exactly:

  ```
  ⚠️ დაცულ მარშრუტში ცვლილება აღმოჩენილია.
  მარშრუტი: [მარშრუტის სახელი]
  ფაილი: [ფაილის სახელი]
  ძველი და ახალი ცვლილების განსხვავება: [Diff]
  გსურს ამ ცვლილების დაშვება?
  ```

  with two choices: "კი, დავუშვა ცვლილება" / "არა, შევინარჩუნო არსებული დაცული ვერსია".
  (`npm run routes:check -- --full` prints route, file and diff.)
- Only after the user's "კი": `npm run routes:approve -- <file>`.
  After "არა": `npm run routes:restore -- <file>`.
- Never edit `route-protection/routes.lock.json` or `route-protection/snapshot/` by hand,
  never run `route-guard.mjs init` or `approve` without the user's "კი", and never use
  `git commit --no-verify` to get past the guard.
