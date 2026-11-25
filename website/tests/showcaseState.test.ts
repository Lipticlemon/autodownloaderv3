import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustTrimWindow,
  advanceShowcaseDownload,
  applyTrimExport,
  clampTrimWindow,
  computeTrimSelectionPercent,
  createInitialShowcaseState,
  cyclePlaybackSpeed,
  formatSeconds,
  selectShowcaseLayout,
  selectShowcasePreset,
  selectShowcaseScreen,
  setShowcaseFolderSlot,
  startShowcaseDownload,
  toggleEditorReadyH264,
  toggleShowcaseTheme,
} from '../src/showcaseState';

test('initial showcase defaults to side-by-side on desktop and android on android visitors', () => {
  const desktop = createInitialShowcaseState('windows');
  assert.equal(desktop.layout, 'both');
  assert.equal(desktop.screen, 'downloader');
  assert.equal(desktop.appTheme, 'dark');

  const android = createInitialShowcaseState('android');
  assert.equal(android.layout, 'android');
});

test('formatSeconds formats durations cleanly with zero padding', () => {
  assert.equal(formatSeconds(0), '00:00');
  assert.equal(formatSeconds(5), '00:05');
  assert.equal(formatSeconds(128), '02:08');
  assert.equal(formatSeconds(-12), '00:00');
});

test('clampTrimWindow enforces bounds and minimum span', () => {
  assert.deepEqual(clampTrimWindow(-5, 999, 120), { startSec: 0, endSec: 120 });
  assert.deepEqual(clampTrimWindow(60, 60, 120, 2), { startSec: 60, endSec: 62 });
  assert.deepEqual(clampTrimWindow(119, 120, 120, 2), { startSec: 118, endSec: 120 });
});

test('computeTrimSelectionPercent returns bounded timeline geometry', () => {
  const pct = computeTrimSelectionPercent(25, 75, 100);
  assert.equal(pct.leftPct, 25);
  assert.equal(pct.widthPct, 50);
});

test('layout, screen, preset, slot, theme, and playback transitions are deterministic', () => {
  let s = createInitialShowcaseState('windows');
  s = selectShowcaseLayout(s, 'windows');
  assert.equal(s.layout, 'windows');

  s = selectShowcaseScreen(s, 'library');
  assert.equal(s.screen, 'library');

  s = toggleShowcaseTheme(s);
  assert.equal(s.appTheme, 'light');

  s = setShowcaseFolderSlot(s, 4);
  assert.equal(s.activeSlotIndex, 4);

  s = toggleEditorReadyH264(s);
  assert.equal(s.editorReadyH264, false);

  s = cyclePlaybackSpeed(s);
  assert.equal(s.playbackSpeed, 1.5);
  s = cyclePlaybackSpeed(s);
  assert.equal(s.playbackSpeed, 2);
  s = cyclePlaybackSpeed(s);
  assert.equal(s.playbackSpeed, 1);

  s = selectShowcasePreset(s, 'instagram');
  assert.equal(s.activePresetId, 'instagram');
  assert.equal(s.activeSlotIndex, 2);
  assert.equal(s.trimStartSec, 4);
  assert.equal(s.trimEndSec, 26);
});

test('trim adjustment and export update state cleanly', () => {
  let s = createInitialShowcaseState('windows');
  s = adjustTrimWindow(s, 'start', 10);
  assert.equal(s.trimStartSec, 44);
  s = adjustTrimWindow(s, 'end', -8);
  assert.equal(s.trimEndSec, 120);

  s = applyTrimExport(s, 'copy');
  assert.equal(s.trimSavedLabel, 'Saved trimmed copy (01:16)');
});

test('download simulation advances cleanly and terminates at 100%', () => {
  let s = createInitialShowcaseState('windows');
  s = startShowcaseDownload(s);
  assert.equal(s.running, true);
  assert.equal(s.progress, 14);
  assert.equal(s.completed, false);

  s = advanceShowcaseDownload(s, 50);
  assert.equal(s.running, true);
  assert.equal(s.progress, 64);

  s = advanceShowcaseDownload(s, 50);
  assert.equal(s.running, false);
  assert.equal(s.progress, 100);
  assert.equal(s.completed, true);
});
