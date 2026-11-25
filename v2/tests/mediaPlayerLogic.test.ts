import test from 'node:test';
import assert from 'node:assert/strict';
import type { LibraryVideo } from '../src/api';
import {
  clampTrimRange,
  computeTrimPercentages,
  formatEditableClock,
  formatPreciseTime,
  nudgeTrimBoundary,
  parseClockInput,
  resolveActivePlayerClip,
} from '../src/mediaPlayerLogic';

function makeClip(id: string, durationSecs = 60): LibraryVideo {
  return {
    id,
    title: `Clip ${id}`,
    fileName: `${id}.mp4`,
    filePath: `C:\\Videos\\${id}.mp4`,
    folder: 'C:\\Videos',
    slotIndex: 0,
    slotName: 'Default',
    sourceUrl: 'https://example.com/v',
    platform: 'YouTube',
    quality: '1080p',
    resolution: '1920x1080',
    width: 1920,
    height: 1080,
    durationSecs,
    fileSizeBytes: 1024 * 1024,
    format: 'MP4',
    codec: 'H.264 / AAC',
    audioOnly: false,
    editorReady: true,
    trimLabel: null,
    thumbnailUrl: null,
    downloadedAt: '2026-11-25T00:00:00Z',
  };
}

test('formatPreciseTime and formatEditableClock format durations accurately', () => {
  assert.equal(formatPreciseTime(0), '00:00');
  assert.equal(formatPreciseTime(65.9), '01:05');
  assert.equal(formatPreciseTime(3661), '1:01:01');
  assert.equal(formatPreciseTime(-5), '00:00');

  assert.equal(formatEditableClock(0), '00:00.0');
  assert.equal(formatEditableClock(12.5), '00:12.5');
  assert.equal(formatEditableClock(3665.3), '1:01:05.3');
});

test('parseClockInput handles seconds, mm:ss, hh:mm:ss, and rejects invalid inputs', () => {
  assert.equal(parseClockInput('45.5'), 45.5);
  assert.equal(parseClockInput('01:30.2'), 90.2);
  assert.equal(parseClockInput('1:02:03.5'), 3723.5);
  assert.equal(parseClockInput(''), null);
  assert.equal(parseClockInput('01:75'), null);
  assert.equal(parseClockInput('-5'), null);
  assert.equal(parseClockInput('abc'), null);
});

test('clampTrimRange enforces bounds and minimum 0.5s span', () => {
  assert.deepEqual(clampTrimRange(-10, 200, 120), { start: 0, end: 120 });
  assert.deepEqual(clampTrimRange(50, 50.1, 120), { start: 50, end: 50.5 });
  assert.deepEqual(clampTrimRange(119.8, 120, 120), { start: 119.5, end: 120 });
  assert.deepEqual(clampTrimRange(15.25, 45.75, 120), { start: 15.25, end: 45.75 });
});

test('nudgeTrimBoundary shifts start and end precisely without crossing', () => {
  const initial = { start: 10, end: 20 };
  assert.deepEqual(nudgeTrimBoundary(initial, 'start', 1, 60), { start: 11, end: 20 });
  assert.deepEqual(nudgeTrimBoundary(initial, 'start', -0.1, 60), { start: 9.9, end: 20 });
  assert.deepEqual(nudgeTrimBoundary(initial, 'end', -1, 60), { start: 10, end: 19 });
  assert.deepEqual(nudgeTrimBoundary(initial, 'end', 0.1, 60), { start: 10, end: 20.1 });
  // Cannot push start past end - 0.5s (keeps end fixed)
  assert.deepEqual(nudgeTrimBoundary({ start: 19.4, end: 20 }, 'start', 5, 60), {
    start: 19.5,
    end: 20,
  });
  // Cannot pull end before start + 0.5s (keeps start fixed)
  assert.deepEqual(nudgeTrimBoundary({ start: 10, end: 10.6 }, 'end', -5, 60), {
    start: 10,
    end: 10.5,
  });
  // End capped at totalDuration
  assert.deepEqual(nudgeTrimBoundary({ start: 10, end: 59.8 }, 'end', 5, 60), {
    start: 10,
    end: 60,
  });
});

test('computeTrimPercentages calculates accurate track percentages', () => {
  assert.deepEqual(computeTrimPercentages({ start: 15, end: 45 }, 60), {
    startPct: 25,
    endPct: 75,
    widthPct: 50,
    rightMaskPct: 25,
  });
});

test('resolveActivePlayerClip returns requested clip or falls back to newest clip', () => {
  const clips = [makeClip('a'), makeClip('b')];
  assert.equal(resolveActivePlayerClip([], 'a'), null);
  assert.equal(resolveActivePlayerClip(clips, 'b')?.id, 'b');
  assert.equal(resolveActivePlayerClip(clips, 'missing')?.id, 'a');
  assert.equal(resolveActivePlayerClip(clips, null)?.id, 'a');
});
