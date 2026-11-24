export interface UiPreferences {
  showPlatformTabs: boolean;
  showTrimControls: boolean;
  showFolderSlots: boolean;
  showHistoryTab: boolean;
  showThumbnails: boolean;
  showReferralActions: boolean;
  showEngineLogs: boolean;
  confirmBeforeDelete: boolean;
  autoSyncExplorer: boolean;
  compactLayout: boolean;
  showFloatingGuide: boolean;
  floatingAutoDownload: boolean;
  downloaderAutoDownload: boolean;
  downloadCompleteSound: boolean;
  launchOnStartup: boolean;
}

export interface LibraryVideo {
  id: string;
  title: string;
  fileName: string;
  filePath: string;
  folder: string;
  slotIndex: number;
  slotName: string;
  sourceUrl: string;
  platform: string;
  quality: string;
  resolution: string;
  width: number | null;
  height: number | null;
  durationSecs: number | null;
  fileSizeBytes: number;
  format: string;
  codec: string;
  audioOnly: boolean;
  editorReady: boolean;
  trimLabel: string | null;
  thumbnailUrl: string | null;
  downloadedAt: string;
}

export interface MandatoryUpdateInfo {
  updateRequired: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseNotes: string;
  downloadUrl: string | null;
  reason: string;
}

export interface LibraryFilterState {
  query: string;
  slotIndex: number | 'all';
  mediaType: 'all' | 'video' | 'audio';
  sortBy: 'newest' | 'largest' | 'longest' | 'name';
}

export const CURRENT_APP_VERSION = '2.1.0';
export const DEFAULT_SLOT_NAMES = ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4', 'Slot 5'] as const;

export function defaultUiPreferences(): UiPreferences {
  return {
    showPlatformTabs: true,
    showTrimControls: true,
    showFolderSlots: true,
    showHistoryTab: true,
    showThumbnails: true,
    showReferralActions: true,
    showEngineLogs: true,
    confirmBeforeDelete: true,
    autoSyncExplorer: true,
    compactLayout: false,
    showFloatingGuide: true,
    floatingAutoDownload: true,
    downloaderAutoDownload: false,
    downloadCompleteSound: true,
    launchOnStartup: false,
  };
}

export function normalizeUiPreferences(
  input: Partial<UiPreferences> | null | undefined
): UiPreferences {
  const base = defaultUiPreferences();
  if (!input || typeof input !== 'object') return base;
  return {
    showPlatformTabs: typeof input.showPlatformTabs === 'boolean' ? input.showPlatformTabs : base.showPlatformTabs,
    showTrimControls: typeof input.showTrimControls === 'boolean' ? input.showTrimControls : base.showTrimControls,
    showFolderSlots: typeof input.showFolderSlots === 'boolean' ? input.showFolderSlots : base.showFolderSlots,
    showHistoryTab: typeof input.showHistoryTab === 'boolean' ? input.showHistoryTab : base.showHistoryTab,
    showThumbnails: typeof input.showThumbnails === 'boolean' ? input.showThumbnails : base.showThumbnails,
    showReferralActions: typeof input.showReferralActions === 'boolean' ? input.showReferralActions : base.showReferralActions,
    showEngineLogs: typeof input.showEngineLogs === 'boolean' ? input.showEngineLogs : base.showEngineLogs,
    confirmBeforeDelete: typeof input.confirmBeforeDelete === 'boolean' ? input.confirmBeforeDelete : base.confirmBeforeDelete,
    autoSyncExplorer: typeof input.autoSyncExplorer === 'boolean' ? input.autoSyncExplorer : base.autoSyncExplorer,
    compactLayout: typeof input.compactLayout === 'boolean' ? input.compactLayout : base.compactLayout,
    showFloatingGuide: typeof input.showFloatingGuide === 'boolean' ? input.showFloatingGuide : base.showFloatingGuide,
    floatingAutoDownload: typeof input.floatingAutoDownload === 'boolean' ? input.floatingAutoDownload : base.floatingAutoDownload,
    downloaderAutoDownload: typeof input.downloaderAutoDownload === 'boolean' ? input.downloaderAutoDownload : base.downloaderAutoDownload,
    downloadCompleteSound: typeof input.downloadCompleteSound === 'boolean' ? input.downloadCompleteSound : base.downloadCompleteSound,
    launchOnStartup: typeof input.launchOnStartup === 'boolean' ? input.launchOnStartup : base.launchOnStartup,
  };
}

export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  const parts = cleaned.split('.');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function evaluateMandatoryUpdate(
  currentVersion: string,
  latestVersion: string | null | undefined,
  releaseNotes = '',
  downloadUrl: string | null = null
): MandatoryUpdateInfo {
  const cleanCurrent = currentVersion.trim() || CURRENT_APP_VERSION;
  const cleanLatest = (latestVersion ?? '').trim();
  if (!cleanLatest || !parseSemver(cleanLatest)) {
    return {
      updateRequired: false,
      currentVersion: cleanCurrent,
      latestVersion: cleanCurrent,
      releaseNotes: '',
      downloadUrl: null,
      reason: 'Current version is up to date.',
    };
  }
  const outdated = compareSemver(cleanCurrent, cleanLatest) < 0;
  return {
    updateRequired: outdated,
    currentVersion: cleanCurrent,
    latestVersion: cleanLatest,
    releaseNotes: releaseNotes.trim(),
    downloadUrl: downloadUrl && /^https:\/\//i.test(downloadUrl) ? downloadUrl : null,
    reason: outdated
      ? `Version ${cleanCurrent} is outdated and disabled for security. Update to v${cleanLatest} to continue.`
      : 'You are running the latest version.',
  };
}

export function validateSlotName(raw: string, slotIndex: number): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    throw new Error('Slot name cannot be empty.');
  }
  if (cleaned.length > 40) {
    throw new Error('Slot name must be 40 characters or fewer.');
  }
  if (/[\u0000-\u001f\u007f]/.test(cleaned)) {
    throw new Error('Slot name contains unsupported control characters.');
  }
  if (slotIndex < 0 || slotIndex > 4) {
    throw new Error('Invalid folder slot index.');
  }
  return cleaned;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const decimals = unitIdx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unitIdx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const safe = Math.floor(seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatResolution(
  width: number | null | undefined,
  height: number | null | undefined,
  audioOnly: boolean
): string {
  if (audioOnly) return 'Audio only';
  if (width && height && width > 0 && height > 0) {
    const shortSide = Math.min(width, height);
    const label =
      shortSide >= 2160
        ? '4K'
        : shortSide >= 1440
          ? '1440p'
          : shortSide >= 1080
            ? '1080p'
            : shortSide >= 720
              ? '720p'
              : `${shortSide}p`;
    return `${width}×${height} (${label})`;
  }
  return 'Unknown';
}

export function detectPlatformFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube';
    if (host.includes('tiktok.com')) return 'TikTok';
    if (host.includes('instagram.com')) return 'Instagram';
    if (host.includes('x.com') || host.includes('twitter.com')) return 'X';
    if (host.includes('twitch.tv')) return 'Twitch';
    return host.replace(/^www\./, '');
  } catch {
    return 'Web';
  }
}

export function extractFirstDownloadableUrl(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const matches = raw.match(/https?:\/\/[^\s<>"']+/gi);
  if (!matches) return null;
  for (const candidate of matches) {
    const cleaned = candidate.replace(/[),.;!?]+$/g, '').trim();
    if (!cleaned || cleaned.startsWith('-')) continue;
    try {
      const parsed = new URL(cleaned);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        !parsed.username &&
        !parsed.password &&
        parsed.hostname.includes('.')
      ) {
        return parsed.toString();
      }
    } catch {
      // Try next match
    }
  }
  return null;
}

export function normalizeComparePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function reconcileDeletedFiles<
  H extends { id: string; filePath?: string | null; libraryId?: string | null },
>(
  library: LibraryVideo[],
  history: H[],
  existingFilePaths: Set<string>
): {
  library: LibraryVideo[];
  history: H[];
  removedIds: string[];
  removedPaths: string[];
} {
  const normalizedExisting = new Set<string>();
  existingFilePaths.forEach((p) => normalizedExisting.add(normalizeComparePath(p)));

  const removedIds = new Set<string>();
  const removedPaths = new Set<string>();
  const nextLibrary: LibraryVideo[] = [];

  for (const item of library) {
    const norm = normalizeComparePath(item.filePath);
    if (norm && !normalizedExisting.has(norm)) {
      removedIds.add(item.id);
      removedPaths.add(norm);
    } else {
      nextLibrary.push(item);
    }
  }

  const nextHistory = history.filter((entry) => {
    if (entry.libraryId && removedIds.has(entry.libraryId)) {
      return false;
    }
    if (entry.filePath) {
      const norm = normalizeComparePath(entry.filePath);
      if (removedPaths.has(norm) || (norm && !normalizedExisting.has(norm))) {
        return false;
      }
    }
    return true;
  });

  return {
    library: nextLibrary,
    history: nextHistory,
    removedIds: [...removedIds],
    removedPaths: [...removedPaths],
  };
}

export function filterAndSortLibrary(
  items: LibraryVideo[],
  filter: LibraryFilterState
): LibraryVideo[] {
  const q = filter.query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filter.slotIndex !== 'all' && item.slotIndex !== filter.slotIndex) return false;
    if (filter.mediaType === 'video' && item.audioOnly) return false;
    if (filter.mediaType === 'audio' && !item.audioOnly) return false;
    if (q) {
      const hay = [
        item.title,
        item.fileName,
        item.platform,
        item.quality,
        item.resolution,
        item.slotName,
        item.format,
        item.codec,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (filter.sortBy) {
      case 'largest':
        return (b.fileSizeBytes || 0) - (a.fileSizeBytes || 0);
      case 'longest':
        return (b.durationSecs || 0) - (a.durationSecs || 0);
      case 'name':
        return a.title.localeCompare(b.title);
      case 'newest':
      default:
        return Date.parse(b.downloadedAt || '0') - Date.parse(a.downloadedAt || '0');
    }
  });
  return sorted;
}

export function generatePosterDataUri(
  title: string,
  platform: string,
  quality: string,
  audioOnly: boolean
): string {
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  const palettes: Array<[string, string, string]> = [
    ['#151d33', '#2d2a6e', '#635bff'],
    ['#14232c', '#184e68', '#22d3ee'],
    ['#261728', '#5c2459', '#f472b6'],
    ['#18251e', '#1f523a', '#34d399'],
    ['#281e15', '#5e3c1b', '#f59e0b'],
  ];
  const [c1, c2, accent] = palettes[Math.abs(hash) % palettes.length];
  const safePlatform = platform.replace(/[<>&"']/g, '').slice(0, 14) || 'Media';
  const safeTag = (audioOnly ? 'MP3' : quality).replace(/[<>&"']/g, '').slice(0, 12);

  const glyph = audioOnly
    ? `<path d="M148 56v44a10 10 0 1 1-6-9V64l28-6v34a10 10 0 1 1-6-9V64l-16 3.5Z" fill="${accent}" opacity="0.95"/>`
    : `<circle cx="160" cy="76" r="22" fill="rgba(11,15,25,0.68)" stroke="${accent}" stroke-width="2"/><polygon points="154,66 172,76 154,86" fill="#ffffff"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="320" height="180" fill="url(#g)"/>
    <circle cx="272" cy="28" r="78" fill="${accent}" opacity="0.14"/>
    <circle cx="44" cy="156" r="64" fill="${accent}" opacity="0.1"/>
    <rect x="14" y="14" width="32" height="4" rx="2" fill="${accent}" opacity="0.85"/>
    ${glyph}
    <text x="16" y="158" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="12" font-weight="600">${safePlatform}</text>
    <text x="304" y="26" text-anchor="end" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="11" font-weight="600">${safeTag}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
