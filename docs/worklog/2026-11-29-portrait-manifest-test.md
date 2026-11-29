## 2026-11-29 — Regression test for the Play Store portrait fix (retro 2026-11-29 P2)

**Done**
- `scripts/test-android-manifest.ts` (`npm run test:manifest`), added to the CI "Script tests" step. Guards `plugins/withPortraitNotRequired.js` (docs/worklog/2026-11-23-portrait-not-required.md):
  1. `app.json` registers `./plugins/withPortraitNotRequired`.
  2. `expo config --type introspect --json` (Expo CLI run through node, no npx/shell): the Android manifest has `android.hardware.screen.portrait` exactly once, `android:required="false"`.
  3. The plugin's mod turns an existing `required="true"` into `"false"` without a duplicate and keeps other features.
  4. The plugin adds the feature when the manifest has none.

**Verification**
- `npm run test:manifest` → pass 4, fail 0 (introspect ~0.6 s).
- Mutation: plugin removed from `app.json` → tests 1 and 2 fail (pass 2, fail 2). Restored.

**State:** working

**Next**
- None. If an Expo SDK changes the introspect JSON shape, fix the test, not the app.
