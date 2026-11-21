import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml,
  normalizeFileName,
  normalizeSettings,
  sanitizeEngineText,
  sanitizeR2PackageName,
  shouldRunAutoUpdateCheck,
  validateLicenseKeyFormat,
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

test('sanitizeEngineText removes yt-dlp URLs, exe names, and brand strings', () => {
  const cleaned = sanitizeEngineText(
    'ERROR: yt-dlp.exe failed at https://github.com/yt-dlp/yt-dlp/releases using yt-dlp'
  );
  assert.equal(cleaned.toLowerCase().includes('yt-dlp'), false);
  assert.equal(cleaned.includes('clip-engine.exe'), true);
  assert.equal(cleaned.includes('the update server'), true);
  assert.equal(cleaned.includes('download engine'), true);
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
