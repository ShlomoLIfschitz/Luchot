// @ts-nocheck -- runs under plain Node (node:test); the project tsconfig has no @types/node.
// scripts/test-android-manifest.ts
// Run: npm run test:manifest
// Guards the Play Store portrait fix (docs/worklog/2026-11-23-portrait-not-required.md):
// `"orientation": "portrait"` made Play infer android.hardware.screen.portrait as
// required and block build 22 on the Alpha track. plugins/withPortraitNotRequired.js
// declares it not required. Without this test a regression shows up only as another
// blocked Play upload after a paid full build. (retro 2026-11-29 P2)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const rootDir = fileURLToPath(root);
const require = createRequire(import.meta.url);
const FEATURE = 'android.hardware.screen.portrait';
const portrait = (features = []) => features.filter((f) => f.$['android:name'] === FEATURE);

test('app.json registers the plugin', () => {
  const app = JSON.parse(readFileSync(new URL('app.json', root), 'utf8'));
  const names = app.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
  assert.ok(names.some((n) => /^\.\/plugins\/withPortraitNotRequired(\.js)?$/.test(n)), `plugins: ${names.join(', ')}`);
});

test('the introspected Android manifest has the portrait feature exactly once, not required', () => {
  // The Expo CLI through node itself: no npx, no shell.
  const out = execFileSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
    cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const json = JSON.parse(out);
  const manifest = json._internal?.modResults?.android?.manifest?.manifest;
  assert.ok(manifest, 'introspect JSON has no _internal.modResults.android.manifest (shape changed? fix the test, not the app)');
  const found = portrait(manifest['uses-feature']);
  assert.equal(found.length, 1, JSON.stringify(manifest['uses-feature']));
  assert.equal(found[0].$['android:required'], 'false');
});

async function runPlugin(features) {
  const plugin = require('../plugins/withPortraitNotRequired.js');
  const cfg = plugin({ name: 'test', slug: 'test' });
  const out = await cfg.mods.android.manifest({
    ...cfg,
    modResults: { manifest: { $: {}, ...(features ? { 'uses-feature': features } : {}) } },
    modRequest: { platform: 'android', modName: 'manifest', projectRoot: rootDir, platformProjectRoot: rootDir, introspect: true },
  });
  return out.modResults.manifest['uses-feature'];
}

test('the plugin turns an existing required="true" into "false" without a duplicate', async () => {
  const features = await runPlugin([{ $: { 'android:name': FEATURE, 'android:required': 'true' } }, { $: { 'android:name': 'android.hardware.camera', 'android:required': 'false' } }]);
  assert.equal(portrait(features).length, 1);
  assert.equal(portrait(features)[0].$['android:required'], 'false');
  assert.equal(features.length, 2, 'other features are kept');
});

test('the plugin adds the feature when the manifest has none', async () => {
  const features = await runPlugin(undefined);
  assert.equal(portrait(features).length, 1);
  assert.equal(portrait(features)[0].$['android:required'], 'false');
});
