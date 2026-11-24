import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  evaluateMandatoryUpdate,
  extractFirstDownloadableUrl,
  filterAndSortLibrary,
  formatBytes,
  formatDuration,
  formatResolution,
  generatePosterDataUri,
  LibraryVideo,
  normalizeUiPreferences,
  reconcileDeletedFiles,
  validateSlotName,
} from '../src/appLogic';
import { webRuntime } from '../src/webRuntime';

test('compareSemver and evaluateMandatoryUpdate enforce strict outdated-version lockouts', () => {
  assert.equal(compareSemver('2.0.1', '2.0.2'), -1);
  assert.equal(compareSemver('2.0.1', '2.0.1'), 0);
  assert.equal(compareSemver('2.2.0', '2.1.9'), 1);
  assert.equal(compareSemver('v2.0.1', '2.1.0'), -1);

  const locked = evaluateMandatoryUpdate(
    '2.0.1',
    '2.1.0',
    'Security fix',
    'https://example.com/setup.exe'
  );
  assert.equal(locked.updateRequired, true);
  assert.equal(locked.latestVersion, '2.1.0');
  assert.match(locked.reason, /outdated and disabled for security/i);
  assert.equal(locked.downloadUrl, 'https://example.com/setup.exe');

  const safeUrlRejected = evaluateMandatoryUpdate('2.0.1', '2.1.0', '', 'javascript:alert(1)');
  assert.equal(safeUrlRejected.downloadUrl, null);

  const current = evaluateMandatoryUpdate('2.1.0', '2.1.0');
  assert.equal(current.updateRequired, false);
});

test('validateSlotName trims spaces and rejects empty, overlong, or control-char names', () => {
  assert.equal(validateSlotName('  Client   Edits  ', 0), 'Client Edits');
  assert.throws(() => validateSlotName('   ', 0), /cannot be empty/);
  assert.throws(() => validateSlotName('a'.repeat(41), 1), /40 characters or fewer/);
  assert.throws(() => validateSlotName('Bad\x00Slot', 2), /control characters/);
  assert.throws(() => validateSlotName('Valid', 5), /Invalid folder slot/);
});

test('formatBytes, formatDuration, and formatResolution produce crisp human-readable specs', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024 * 1024 * 48.6), '48.6 MB');
  assert.equal(formatBytes(1024 * 1024 * 1024 * 1.5), '1.5 GB');

  assert.equal(formatDuration(null), '--:--');
  assert.equal(formatDuration(46), '00:46');
  assert.equal(formatDuration(412), '06:52');
  assert.equal(formatDuration(3725), '1:02:05');

  assert.equal(formatResolution(3840, 2160, false), '3840×2160 (4K)');
  assert.equal(formatResolution(1920, 1080, false), '1920×1080 (1080p)');
  assert.equal(formatResolution(null, null, true), 'Audio only');
});

test('reconcileDeletedFiles removes externally deleted files from both Library and History (case & slash insensitive)', () => {
  const lib: LibraryVideo[] = [
    {
      id: 'lib-1',
      title: 'Keep Me',
      fileName: 'keep.mp4',
      filePath: 'C:\\Users\\Demo\\Downloads\\keep.mp4',
      folder: 'C:\\Users\\Demo\\Downloads',
      slotIndex: 0,
      slotName: 'Slot 1',
      sourceUrl: 'https://youtube.com/watch?v=1',
      platform: 'YouTube',
      quality: '1080p',
      resolution: '1920×1080 (1080p)',
      width: 1920,
      height: 1080,
      durationSecs: 120,
      fileSizeBytes: 25_000_000,
      format: 'MP4',
      codec: 'H.264 / AAC',
      audioOnly: false,
      editorReady: true,
      trimLabel: null,
      thumbnailUrl: null,
      downloadedAt: '2026-11-20T10:00:00.000Z',
    },
    {
      id: 'lib-2',
      title: 'Deleted In Explorer',
      fileName: 'gone.mp4',
      filePath: 'C:\\Users\\Demo\\Downloads\\gone.mp4',
      folder: 'C:\\Users\\Demo\\Downloads',
      slotIndex: 0,
      slotName: 'Slot 1',
      sourceUrl: 'https://youtube.com/watch?v=2',
      platform: 'YouTube',
      quality: '720p',
      resolution: '1280×720 (720p)',
      width: 1280,
      height: 720,
      durationSecs: 60,
      fileSizeBytes: 12_000_000,
      format: 'MP4',
      codec: 'H.264 / AAC',
      audioOnly: false,
      editorReady: false,
      trimLabel: null,
      thumbnailUrl: null,
      downloadedAt: '2026-11-20T11:00:00.000Z',
    },
  ];
  const history = [
    { id: 'h-1', libraryId: 'lib-1', filePath: 'C:/Users/Demo/Downloads/keep.mp4' },
    { id: 'h-2', libraryId: 'lib-2', filePath: 'C:/Users/Demo/Downloads/gone.mp4' },
  ];

  // Simulate File Explorer deleting gone.mp4 (only keep.mp4 remains on disk)
  const existingOnDisk = new Set(['c:/users/demo/downloads/keep.mp4']);
  const res = reconcileDeletedFiles(lib, history, existingOnDisk);
  assert.deepEqual(res.removedIds, ['lib-2']);
  assert.equal(res.library.length, 1);
  assert.equal(res.library[0].id, 'lib-1');
  assert.equal(res.history.length, 1);
  assert.equal(res.history[0].id, 'h-1');
});

test('filterAndSortLibrary filters by query, slot, format, and sorts cleanly', () => {
  const make = (overrides: Partial<LibraryVideo>): LibraryVideo => ({
    id: '1',
    title: 'Alpha Clip',
    fileName: 'alpha.mp4',
    filePath: '/a/alpha.mp4',
    folder: '/a',
    slotIndex: 0,
    slotName: 'Edits',
    sourceUrl: 'https://youtube.com/watch?v=1',
    platform: 'YouTube',
    quality: '1080p',
    resolution: '1920×1080 (1080p)',
    width: 1920,
    height: 1080,
    durationSecs: 100,
    fileSizeBytes: 10_000_000,
    format: 'MP4',
    codec: 'H.264',
    audioOnly: false,
    editorReady: true,
    trimLabel: null,
    thumbnailUrl: null,
    downloadedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  });

  const list = [
    make({ id: 'a', title: 'Small Video', fileSizeBytes: 5_000_000, durationSecs: 45, slotIndex: 0 }),
    make({ id: 'b', title: 'Big 4K Video', fileSizeBytes: 120_000_000, durationSecs: 300, slotIndex: 1 }),
    make({ id: 'c', title: 'Podcast Audio', audioOnly: true, format: 'MP3', fileSizeBytes: 8_000_000, durationSecs: 900, slotIndex: 1 }),
  ];

  const byLargest = filterAndSortLibrary(list, { query: '', slotIndex: 'all', mediaType: 'video', sortBy: 'largest' });
  assert.deepEqual(byLargest.map((x) => x.id), ['b', 'a']);

  const audioOnly = filterAndSortLibrary(list, { query: 'podcast', slotIndex: 1, mediaType: 'audio', sortBy: 'longest' });
  assert.deepEqual(audioOnly.map((x) => x.id), ['c']);
});

test('normalizeUiPreferences preserves valid booleans and fills missing defaults', () => {
  const prefs = normalizeUiPreferences({ showThumbnails: false, compactLayout: true });
  assert.equal(prefs.showThumbnails, false);
  assert.equal(prefs.compactLayout, true);
  assert.equal(prefs.showHistoryTab, true);
  assert.equal(prefs.autoSyncExplorer, true);
  assert.equal(prefs.confirmBeforeDelete, true);
  assert.equal(prefs.showFloatingGuide, true);
  assert.equal(prefs.floatingAutoDownload, true);

  const customFloat = normalizeUiPreferences({ showFloatingGuide: false, floatingAutoDownload: false });
  assert.equal(customFloat.showFloatingGuide, false);
  assert.equal(customFloat.floatingAutoDownload, false);
});

test('extractFirstDownloadableUrl extracts clean video links from pasted share text and rejects unsafe inputs', () => {
  assert.equal(
    extractFirstDownloadableUrl('Check this clip out! https://www.youtube.com/watch?v=dQw4w9WgXcQ!'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.equal(
    extractFirstDownloadableUrl('Shared from TikTok (https://www.tiktok.com/@creator/video/739182736451).'),
    'https://www.tiktok.com/@creator/video/739182736451'
  );
  assert.equal(extractFirstDownloadableUrl('file:///C:/Windows/win.ini'), null);
  assert.equal(extractFirstDownloadableUrl('https://user:pass@example.com/video'), null);
  assert.equal(extractFirstDownloadableUrl('no links here'), null);
});

test('webRuntime setFloatingMode toggles floating state cleanly in browser preview', async () => {
  assert.equal(await webRuntime.setFloatingMode(true), true);
  assert.equal(webRuntime.isFloatingMode(), true);
  assert.equal(await webRuntime.setFloatingMode(false), false);
  assert.equal(webRuntime.isFloatingMode(), false);
});

test('generatePosterDataUri returns a valid SVG data URI for fallback video thumbnails', () => {
  const uri = generatePosterDataUri('Demo <Clip>', 'YouTube', '1080p', false);
  assert.ok(uri.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.ok(decodeURIComponent(uri).includes('YouTube'));
});

test('webRuntime blocks startDownload with SECURITY_LOCKOUT when mandatory update is active', async () => {
  webRuntime.setPreviewUpdateLockout(evaluateMandatoryUpdate('2.0.1', '2.2.0', 'Security update'));
  try {
    await assert.rejects(
      () =>
        webRuntime.startDownload({
          id: 'job-locked',
          url: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
          folder: '/Clips',
          quality: '1080p',
          audio_only: false,
          playlist: false,
          file_name: null,
        }),
      /SECURITY_LOCKOUT/
    );
  } finally {
    webRuntime.setPreviewUpdateLockout(null);
  }
});
