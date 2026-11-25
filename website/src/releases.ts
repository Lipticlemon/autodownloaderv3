export const DEFAULT_R2_ORIGIN = 'https://autodownloader-r2.digital-world-9896a4.workers.dev';
export const DEFAULT_ANDROID_VERSION = '2.2.0';
export const DEFAULT_ANDROID_APK_FILENAME = `Clip-Downloader-${DEFAULT_ANDROID_VERSION}-android.apk`;
export const DEFAULT_ANDROID_DOWNLOAD_URL = `${DEFAULT_R2_ORIGIN}/android/packages/${DEFAULT_ANDROID_APK_FILENAME}`;
export const ANDROID_MANIFEST_URL = `${DEFAULT_R2_ORIGIN}/android/latest.json`;

export interface AndroidManifestPayload {
  version?: string;
  notes?: string;
  pub_date?: string;
  url?: string;
  apkSha256?: string;
  engineSha256?: string;
  manifestSignature?: string;
}

export interface AndroidReleaseInfo {
  version: string;
  downloadUrl: string;
  filename: string;
  notes: string;
  pubDate: string | null;
  apkSha256: string | null;
  minAndroid: string;
  abiLabel: string;
  source: 'manifest' | 'config' | 'default';
}

export type VisitorPlatform = 'android' | 'windows' | 'other';

export const DEFAULT_ANDROID_RELEASE: AndroidReleaseInfo = {
  version: `v${DEFAULT_ANDROID_VERSION}`,
  downloadUrl: DEFAULT_ANDROID_DOWNLOAD_URL,
  filename: DEFAULT_ANDROID_APK_FILENAME,
  notes: 'Native Android edition with full Windows v2 feature parity.',
  pubDate: null,
  apkSha256: null,
  minAndroid: 'Android 8.0+',
  abiLabel: 'ARM64 · ARMv7 · x86_64',
  source: 'default',
};

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const SAFE_APK_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.apk$/i;

export function normalizeDisplayVersion(raw: string | null | undefined, fallback = `v${DEFAULT_ANDROID_VERSION}`): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/^v+/i, '');
  if (!/^[0-9]+(?:\.[0-9]+){1,3}(?:-[A-Za-z0-9.-]+)?$/.test(cleaned)) {
    return fallback;
  }
  return `v${cleaned}`;
}

export function sanitizeTrustedApkUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    /[\u0000-\u001f\u007f]/.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    /%2e%2e|%5c/i.test(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    const filename = segments[segments.length - 1] || '';
    if (!SAFE_APK_FILENAME_RE.test(filename)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractApkFilename(url: string, fallback = DEFAULT_ANDROID_APK_FILENAME): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1] || '';
    return SAFE_APK_FILENAME_RE.test(last) ? last : fallback;
  } catch {
    return fallback;
  }
}

export function resolveAndroidRelease(options: {
  manifest?: AndroidManifestPayload | null;
  configuredDownloadUrl?: string | null;
  configuredVersion?: string | null;
}): AndroidReleaseInfo {
  const manifest = options.manifest;
  if (manifest && typeof manifest === 'object') {
    const validUrl = sanitizeTrustedApkUrl(manifest.url);
    if (validUrl) {
      const version = normalizeDisplayVersion(manifest.version, DEFAULT_ANDROID_RELEASE.version);
      const sha =
        typeof manifest.apkSha256 === 'string' && SHA256_HEX_RE.test(manifest.apkSha256.trim())
          ? manifest.apkSha256.trim().toLowerCase()
          : null;
      const notes =
        typeof manifest.notes === 'string' && manifest.notes.trim().length > 0
          ? manifest.notes.trim().slice(0, 280)
          : DEFAULT_ANDROID_RELEASE.notes;
      const pubDate =
        typeof manifest.pub_date === 'string' && manifest.pub_date.trim().length > 0
          ? manifest.pub_date.trim()
          : null;

      return {
        ...DEFAULT_ANDROID_RELEASE,
        version,
        downloadUrl: validUrl,
        filename: extractApkFilename(validUrl),
        notes,
        pubDate,
        apkSha256: sha,
        source: 'manifest',
      };
    }
  }

  const configuredUrl = sanitizeTrustedApkUrl(options.configuredDownloadUrl);
  if (configuredUrl) {
    return {
      ...DEFAULT_ANDROID_RELEASE,
      version: normalizeDisplayVersion(options.configuredVersion, DEFAULT_ANDROID_RELEASE.version),
      downloadUrl: configuredUrl,
      filename: extractApkFilename(configuredUrl),
      source: 'config',
    };
  }

  return { ...DEFAULT_ANDROID_RELEASE };
}

export function detectVisitorPlatform(userAgent: string | null | undefined): VisitorPlatform {
  const ua = (userAgent || '').toLowerCase();
  if (!ua) return 'other';
  if (ua.includes('android')) return 'android';
  if (ua.includes('windows') || ua.includes('win64') || ua.includes('win32')) return 'windows';
  return 'other';
}

export function formatShortSha256(hash: string | null | undefined): string | null {
  if (!hash || !SHA256_HEX_RE.test(hash.trim())) return null;
  const clean = hash.trim().toLowerCase();
  return `${clean.slice(0, 12)}…${clean.slice(-8)}`;
}
