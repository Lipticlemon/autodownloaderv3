import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLicenseMetrics,
  escapeHtml,
  getExpiringSoonDays,
  hasUnreadResetNotification,
  normalizeFileName,
  normalizeSettings,
  parseBatchUrls,
  parseTrimTimestamp,
  prependHistory,
  sanitizeEngineText,
  sanitizeR2PackageName,
  shouldRunAutoUpdateCheck,
  validateLicenseKeyFormat,
  validateReferralCode,
  validateResetReason,
  validateTrimRange,
  validateUrl,
} from '../src/webRuntime';

test('validateUrl accepts standard http/https URLs and rejects unsafe schemes or flags', () => {
  assert.equal(validateUrl('  https://example.com/watch?v=1  '), 'https://example.com/watch?v=1');
  assert.equal(validateUrl('http://localhost:8080/clip.mp4'), 'http://localhost:8080/clip.mp4');
  assert.throws(() => validateUrl(''), /valid http:\/\/ or https:\/\//);
  assert.throws(() => validateUrl('file:///C:/Windows/win.ini'), /standard http:\/\/ and https:\/\//);
  assert.throws(() => validateUrl('--exec calc.exe'), /valid http:\/\/ or https:\/\//);
  assert.throws(() => validateUrl('https://user:pass@example.com/video'), /embedded credentials/);
  assert.throws(() => validateUrl('https://example.com/a\nb'), /valid http:\/\/ or https:\/\//);
});

test('normalizeFileName strips trailing dots/spaces and rejects reserved or illegal Windows names', () => {
  assert.equal(normalizeFileName(null), null);
  assert.equal(normalizeFileName('   '), null);
  assert.equal(normalizeFileName('  my clip.  '), 'my clip');
  assert.throws(() => normalizeFileName('CON'), /reserved by Windows/);
  assert.throws(() => normalizeFileName('lpt1.mp4'), /reserved by Windows/);
  assert.throws(() => normalizeFileName('bad:name'), /Windows does not allow/);
  assert.throws(() => normalizeFileName('..'), /Windows does not allow/);
  assert.throws(() => normalizeFileName('a'.repeat(121)), /120 characters or fewer/);
});

test('sanitizeEngineText removes upstream URLs, exe names, and brand strings', () => {
  const cleaned = sanitizeEngineText(
    'ERROR: yt-dlp.exe failed at https://github.com/yt-dlp/yt-dlp/releases using yt-dlp'
  );
  assert.equal(cleaned.toLowerCase().includes('yt-dlp'), false);
  assert.equal(cleaned.toLowerCase().includes('clip-engine'), false);
  assert.equal(cleaned.includes('media core'), true);
  assert.equal(cleaned.includes('the update server'), true);
});

test('normalizeSettings enforces 5 folder slots, valid theme, and default folder', () => {
  const normalized = normalizeSettings({
    DownloadFolder: '/Clips',
    FolderSlots: ['/Clips'],
    FolderSlotNames: ['OnlyOne'],
    SelectedFolderSlot: 99,
    QualityIndex: 2,
    Theme: 'invalid' as 'dark',
  });
  assert.equal(normalized.FolderSlots.length, 5);
  assert.equal(normalized.FolderSlotNames.length, 5);
  assert.equal(normalized.SelectedFolderSlot, 0);
  assert.equal(normalized.QualityIndex, 2);
  assert.equal(normalized.Theme, 'dark');
  assert.equal(normalized.FolderSlots[0], '/Clips');
});

test('validateLicenseKeyFormat checks empty and CD- prefix format', () => {
  assert.equal(validateLicenseKeyFormat('').active, false);
  assert.equal(validateLicenseKeyFormat('INVALID-123').active, false);
  assert.equal(validateLicenseKeyFormat('CD-DEMO-2026').active, true);
});

test('escapeHtml escapes special HTML characters', () => {
  assert.equal(escapeHtml('<script>"a"&\'b\'</script>'), '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;');
});

test('shouldRunAutoUpdateCheck only runs once per session when AutoUpdateApp is enabled', () => {
  assert.equal(shouldRunAutoUpdateCheck({ AutoUpdateApp: true }, false), true);
  assert.equal(shouldRunAutoUpdateCheck({ AutoUpdateApp: true }, true), false);
  assert.equal(shouldRunAutoUpdateCheck({ AutoUpdateApp: false }, false), false);
});

test('sanitizeR2PackageName converts spaces to hyphens to match R2 SAFE_SEGMENT', () => {
  assert.equal(
    sanitizeR2PackageName('Clip Downloader_2.0.0_x64-setup.exe'),
    'Clip-Downloader_2.0.0_x64-setup.exe'
  );
  assert.throws(() => sanitizeR2PackageName('   '), /cannot be sanitized/);
});

test('computeLicenseMetrics calculates timed, unlimited, and expired license summaries', () => {
  const nowMs = Date.parse('2026-11-10T12:00:00.000Z');

  const timed = computeLicenseMetrics(
    {
      active: true,
      status: 'active',
      days: 30,
      maxDevices: 2,
      activeDevices: 1,
      activatedAt: '2026-11-01T12:00:00.000Z',
      expiresAt: '2026-12-01T12:00:00.000Z',
      resetRequest: null,
    },
    nowMs
  );
  assert.equal(timed.totalDaysLabel, '30 days');
  assert.equal(timed.daysRemainingLabel, '21 days');
  assert.equal(timed.daysRemainingValue, 21);
  assert.equal(timed.deviceLimitLabel, '1 / 2 devices');
  assert.equal(timed.isExpired, false);
  assert.equal(timed.isUnlimited, false);

  const unlimited = computeLicenseMetrics(
    {
      active: true,
      status: 'active',
      days: 0,
      maxDevices: 1,
      activeDevices: 1,
      activatedAt: '2026-11-01T12:00:00.000Z',
      expiresAt: null,
      resetRequest: null,
    },
    nowMs
  );
  assert.equal(unlimited.totalDaysLabel, 'Unlimited');
  assert.equal(unlimited.daysRemainingLabel, 'Unlimited');
  assert.equal(unlimited.expiryLabel, 'Never');
  assert.equal(unlimited.deviceLimitLabel, '1 / 1 device');
  assert.equal(unlimited.isUnlimited, true);

  const expired = computeLicenseMetrics(
    {
      active: false,
      status: 'expired',
      days: 7,
      maxDevices: 2,
      activeDevices: 2,
      activatedAt: '2026-11-01T12:00:00.000Z',
      expiresAt: '2026-11-08T12:00:00.000Z',
      resetRequest: null,
    },
    nowMs
  );
  assert.equal(expired.daysRemainingLabel, 'Expired');
  assert.equal(expired.daysRemainingValue, 0);
  assert.equal(expired.isExpired, true);
});

test('validateResetReason enforces 5-500 chars and rejects control characters', () => {
  assert.throws(() => validateResetReason('   '), /between 5 and 500/);
  assert.throws(() => validateResetReason('abcd'), /between 5 and 500/);
  assert.throws(() => validateResetReason('a'.repeat(501)), /between 5 and 500/);
  assert.throws(() => validateResetReason('Moving PC\x00now'), /control characters/);
  assert.equal(
    validateResetReason('  Switching to my new Windows 11 laptop  '),
    'Switching to my new Windows 11 laptop'
  );
});

test('hasUnreadResetNotification only triggers for unacknowledged approved or declined requests', () => {
  const base = {
    active: true,
    status: 'active',
    days: 30,
    maxDevices: 2,
    activeDevices: 0,
    activatedAt: '2026-11-01T00:00:00.000Z',
    expiresAt: '2026-12-01T00:00:00.000Z',
  };
  assert.equal(hasUnreadResetNotification(null), false);
  assert.equal(hasUnreadResetNotification({ ...base, resetRequest: null }), false);
  assert.equal(
    hasUnreadResetNotification({
      ...base,
      resetRequest: {
        id: 'R-1',
        status: 'pending',
        reason: 'New laptop',
        adminNote: '',
        createdAt: '2026-11-10T00:00:00.000Z',
        resolvedAt: null,
        notified: false,
      },
    }),
    false
  );
  assert.equal(
    hasUnreadResetNotification({
      ...base,
      resetRequest: {
        id: 'R-1',
        status: 'approved',
        reason: 'New laptop',
        adminNote: 'Done!',
        createdAt: '2026-11-10T00:00:00.000Z',
        resolvedAt: '2026-11-10T01:00:00.000Z',
        notified: false,
      },
    }),
    true
  );
  assert.equal(
    hasUnreadResetNotification({
      ...base,
      resetRequest: {
        id: 'R-1',
        status: 'approved',
        reason: 'New laptop',
        adminNote: 'Done!',
        createdAt: '2026-11-10T00:00:00.000Z',
        resolvedAt: '2026-11-10T01:00:00.000Z',
        notified: true,
      },
    }),
    false
  );
});

test('parseBatchUrls splits multi-line input, deduplicates valid links, and flags invalid lines', () => {
  const parsed = parseBatchUrls(`
    https://youtube.com/watch?v=1
    https://youtube.com/watch?v=1
    not-a-link
    https://tiktok.com/@creator/video/123
    --exec calc.exe
  `);
  assert.deepEqual(parsed.valid, [
    'https://youtube.com/watch?v=1',
    'https://tiktok.com/@creator/video/123',
  ]);
  assert.deepEqual(parsed.invalid, ['not-a-link', '--exec calc.exe']);
});

test('parseTrimTimestamp and validateTrimRange validate SS, MM:SS, HH:MM:SS and reject bad ranges', () => {
  assert.equal(parseTrimTimestamp('45'), 45);
  assert.equal(parseTrimTimestamp('01:30'), 90);
  assert.equal(parseTrimTimestamp('1:02:05'), 3725);
  assert.equal(validateTrimRange('', ''), null);
  assert.deepEqual(validateTrimRange('00:10', '01:05'), {
    startSec: 10,
    endSec: 65,
    label: '00:10 - 01:05',
  });
  assert.throws(() => validateTrimRange('00:10', ''), /both a trim start time/);
  assert.throws(() => validateTrimRange('01:30', '01:00'), /after trim start/);
  assert.throws(() => validateTrimRange('--flag', '01:00'), /trim timestamps/);
  assert.throws(() => validateTrimRange('00:75', '02:00'), /under 60/);
});

test('validateReferralCode normalizes valid codes and rejects malformed strings', () => {
  assert.equal(validateReferralCode('  ref-ab12cd '), 'REF-AB12CD');
  assert.throws(() => validateReferralCode('BAD-123456'), /valid referral code/);
  assert.throws(() => validateReferralCode('REF-12'), /valid referral code/);
});

test('prependHistory caps stored history entries and deduplicates by id', () => {
  const existing = Array.from({ length: 5 }, (_, i) => ({
    id: `h-${i}`,
    url: `https://example.com/${i}`,
    folder: '/Clips',
    quality: '1080p',
    audioOnly: false,
    playlist: false,
    fileName: null,
    trimLabel: null,
    editorReady: true,
    completedAt: '2026-11-20T00:00:00.000Z',
  }));
  const next = prependHistory(
    existing,
    { ...existing[0], id: 'h-new', url: 'https://example.com/new' },
    3
  );
  assert.equal(next.length, 3);
  assert.equal(next[0].id, 'h-new');
});

test('getExpiringSoonDays only triggers for active timed licenses with 1 to 3 days remaining', () => {
  const nowMs = Date.parse('2026-11-20T00:00:00.000Z');
  const base = {
    active: true,
    status: 'active',
    days: 30,
    maxDevices: 2,
    activeDevices: 1,
    activatedAt: '2026-10-22T00:00:00.000Z',
    resetRequest: null,
  };
  assert.equal(
    getExpiringSoonDays({ ...base, expiresAt: '2026-11-22T00:00:00.000Z' }, nowMs),
    2
  );
  assert.equal(
    getExpiringSoonDays({ ...base, expiresAt: '2026-12-01T00:00:00.000Z' }, nowMs),
    null
  );
  assert.equal(
    getExpiringSoonDays({ ...base, days: 0, expiresAt: null }, nowMs),
    null
  );
});
