import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ANDROID_APK_FILENAME,
  DEFAULT_ANDROID_DOWNLOAD_URL,
  DEFAULT_ANDROID_RELEASE,
  detectVisitorPlatform,
  extractApkFilename,
  formatShortSha256,
  normalizeDisplayVersion,
  resolveAndroidRelease,
  sanitizeTrustedApkUrl,
} from '../src/releases';

test('normalizeDisplayVersion formats valid semver tags and rejects unsafe inputs', () => {
  assert.equal(normalizeDisplayVersion('2.2.0'), 'v2.2.0');
  assert.equal(normalizeDisplayVersion('v2.3.1'), 'v2.3.1');
  assert.equal(normalizeDisplayVersion('V3.0.0-beta.1'), 'v3.0.0-beta.1');
  assert.equal(normalizeDisplayVersion('   '), DEFAULT_ANDROID_RELEASE.version);
  assert.equal(normalizeDisplayVersion('<script>alert(1)</script>'), DEFAULT_ANDROID_RELEASE.version);
});

test('sanitizeTrustedApkUrl accepts HTTPS .apk packages and rejects insecure or traversal URLs', () => {
  assert.equal(
    sanitizeTrustedApkUrl(DEFAULT_ANDROID_DOWNLOAD_URL),
    DEFAULT_ANDROID_DOWNLOAD_URL
  );
  assert.equal(
    sanitizeTrustedApkUrl('http://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/app.apk'),
    null
  );
  assert.equal(
    sanitizeTrustedApkUrl('https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/setup.exe'),
    null
  );
  assert.equal(
    sanitizeTrustedApkUrl('https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/../evil.apk'),
    null
  );
  assert.equal(sanitizeTrustedApkUrl('javascript:alert(1)'), null);
});

test('resolveAndroidRelease prioritizes valid live manifest, then site config, then default release', () => {
  const validSha = 'a'.repeat(64);
  const fromManifest = resolveAndroidRelease({
    manifest: {
      version: '2.2.0',
      notes: 'Added hardware trim improvements.',
      pub_date: '2026-11-25T10:00:00Z',
      url: 'https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/Clip-Downloader-2.2.0-android.apk',
      apkSha256: validSha,
    },
    configuredDownloadUrl: 'https://example.com/old.apk',
  });
  assert.equal(fromManifest.source, 'manifest');
  assert.equal(fromManifest.version, 'v2.2.0');
  assert.equal(fromManifest.filename, 'Clip-Downloader-2.2.0-android.apk');
  assert.equal(fromManifest.apkSha256, validSha);
  assert.equal(fromManifest.notes, 'Added hardware trim improvements.');

  const fromConfig = resolveAndroidRelease({
    manifest: { version: '9.9.9', url: 'javascript:alert(1)' },
    configuredDownloadUrl: 'https://cdn.clipdownloader.app/android/Clip-Downloader-2.1.5-android.apk',
    configuredVersion: '2.1.5',
  });
  assert.equal(fromConfig.source, 'config');
  assert.equal(fromConfig.version, 'v2.1.5');
  assert.equal(fromConfig.filename, 'Clip-Downloader-2.1.5-android.apk');

  const fallback = resolveAndroidRelease({ manifest: null });
  assert.equal(fallback.source, 'default');
  assert.equal(fallback.version, DEFAULT_ANDROID_RELEASE.version);
  assert.equal(fallback.downloadUrl, DEFAULT_ANDROID_DOWNLOAD_URL);
  assert.equal(fallback.filename, DEFAULT_ANDROID_APK_FILENAME);
});

test('detectVisitorPlatform identifies Android, Windows, and other devices accurately', () => {
  assert.equal(
    detectVisitorPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36'),
    'android'
  );
  assert.equal(
    detectVisitorPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'),
    'windows'
  );
  assert.equal(
    detectVisitorPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 Safari/605.1.15'),
    'other'
  );
  assert.equal(detectVisitorPlatform(''), 'other');
});

test('extractApkFilename and formatShortSha256 format release metadata safely', () => {
  assert.equal(
    extractApkFilename('https://example.com/android/packages/Clip-Downloader-2.1.0-android.apk'),
    'Clip-Downloader-2.1.0-android.apk'
  );
  assert.equal(extractApkFilename('not-a-url'), DEFAULT_ANDROID_APK_FILENAME);
  assert.equal(
    formatShortSha256('0123456789abcdef'.repeat(4)),
    '0123456789ab…89abcdef'
  );
  assert.equal(formatShortSha256('short'), null);
});
