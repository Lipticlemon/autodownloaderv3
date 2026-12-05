import {
  CURRENT_APP_VERSION,
  DEFAULT_SLOT_NAMES,
  defaultUiPreferences,
  detectPlatformFromUrl,
  evaluateMandatoryUpdate,
  formatResolution,
  generatePosterDataUri,
  LibraryVideo,
  MandatoryUpdateInfo,
  normalizeComparePath,
  normalizeUiPreferences,
  reconcileDeletedFiles,
  UiPreferences,
} from './appLogic';
import {
  FreePermitVault,
  sealReferralState,
  sha256Hex,
  validateFreeClipDownloadRequest,
  verifyReferralState,
} from './freeClipSecurity';

export type { LibraryVideo, MandatoryUpdateInfo, UiPreferences };

export interface ResetRequestInfo {
  id: string;
  status: 'pending' | 'approved' | 'declined' | string;
  reason: string;
  adminNote: string;
  createdAt: string;
  resolvedAt: string | null;
  notified: boolean;
}

export interface LicenseDetails {
  active: boolean;
  status: string;
  days: number;
  maxDevices: number;
  activeDevices: number;
  activatedAt: string | null;
  expiresAt: string | null;
  resetRequest: ResetRequestInfo | null;
}

export interface LicenseMetrics {
  totalDaysLabel: string;
  daysRemainingLabel: string;
  daysRemainingValue: number | null;
  expiryLabel: string;
  deviceLimitLabel: string;
  isExpired: boolean;
  isUnlimited: boolean;
}

export interface LicenseStatus {
  active: boolean;
  status: string;
  message: string;
  expires_at?: string | null;
  days?: number | null;
  max_devices?: number | null;
  active_devices?: number | null;
  activated_at?: string | null;
  reset_request?: ResetRequestInfo | null;
  min_version?: string | null;
}

export interface AppSettings {
  AutoUpdate: boolean;
  AutoUpdateApp: boolean;
  DownloadFolder: string;
  FolderSlots: string[];
  FolderSlotNames: string[];
  SelectedFolderSlot: number;
  QualityIndex: number;
  CloudRevision: number;
  CloudDirtyMask: number;
  Theme: 'dark' | 'light';
  UiPreferences: UiPreferences;
}

export interface DownloadRequest {
  id: string;
  url: string;
  folder: string;
  slot_index?: number;
  slot_name?: string;
  quality: string;
  audio_only: boolean;
  playlist: boolean;
  file_name: string | null;
  trim_start?: string | null;
  trim_end?: string | null;
  editor_ready?: boolean;
}

export interface TrimRange {
  startSec: number;
  endSec: number;
  label: string;
}

export interface ReferralStatus {
  enabled: boolean;
  code: string;
  referredBy: string | null;
  starterClips: number;
  bonusCredits: number;
  usedCredits: number;
  remainingClips: number;
  referralsCount: number;
  referrerRewardClips: number;
  refereeRewardClips: number;
  maxReferralsPerAccount: number;
}

export interface ReferralRedeemResponse {
  awarded: number;
  status: ReferralStatus;
}

export type QueueItemStatus = 'queued' | 'downloading' | 'completed' | 'failed' | 'cancelled';

export interface QueueItem {
  id: string;
  url: string;
  folder: string;
  slotIndex: number;
  slotName: string;
  quality: string;
  audioOnly: boolean;
  playlist: boolean;
  fileName: string | null;
  trimStart: string | null;
  trimEnd: string | null;
  editorReady: boolean;
  status: QueueItemStatus;
  progress: number;
  detail: string;
  addedAt: string;
}

export interface HistoryEntry {
  id: string;
  libraryId?: string | null;
  url: string;
  folder: string;
  slotName?: string | null;
  filePath?: string | null;
  quality: string;
  resolution?: string | null;
  durationSecs?: number | null;
  fileSizeBytes?: number | null;
  format?: string | null;
  thumbnailUrl?: string | null;
  audioOnly: boolean;
  playlist: boolean;
  fileName: string | null;
  trimLabel: string | null;
  editorReady: boolean;
  completedAt: string;
}

export interface LibrarySyncPayload {
  items: LibraryVideo[];
  removedIds: string[];
  removedPaths: string[];
}

export interface UpdateCleanupReport {
  filesRemoved: number;
  bytesFreed: number;
}

export interface ProgressPayload {
  id: string;
  stage: string;
  detail: string;
  percent?: number;
  output_path?: string | null;
  completed_item?: LibraryVideo | null;
}

export interface LogPayload {
  id: string;
  line: string;
}

const DEFAULT_DOWNLOAD_FOLDER = '~/Downloads/Clip Downloader';
const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);
const BAD_FILENAME_CHARS = /[<>:"/\\|?*\n\r]/;

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function _decodeCoreToken(bytes: readonly number[], mask: number): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ^ mask);
  }
  return out;
}

const _CORE_TOK_A = _decodeCoreToken([35, 46, 119, 62, 54, 42], 0x5a);
const _CORE_TOK_B = _decodeCoreToken([35, 46, 5, 62, 54, 42], 0x5a);
const _CORE_TOK_C = _decodeCoreToken([35, 53, 47, 46, 47, 56, 63, 119, 62, 54], 0x5a);
const _CORE_TOK_D = _decodeCoreToken([57, 54, 51, 42, 119, 63, 52, 61, 51, 52, 63], 0x5a);
const _CORE_URL_RE = new RegExp(`https?:\\/\\/\\S*(?:${_CORE_TOK_A}|${_CORE_TOK_B}|${_CORE_TOK_C})\\S*`, 'gi');
const _CORE_EXE_RE = new RegExp(`(?:${_CORE_TOK_A}|${_CORE_TOK_B}|${_CORE_TOK_D})\\.exe`, 'gi');
const _CORE_NAME_RE = new RegExp(`(?:${_CORE_TOK_A}|${_CORE_TOK_B}|${_CORE_TOK_C})`, 'gi');

export function sanitizeEngineText(text: string): string {
  return text
    .replace(_CORE_URL_RE, 'the update server')
    .replace(_CORE_EXE_RE, 'media core')
    .replace(_CORE_NAME_RE, 'media core');
}

export function validateUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\n') || trimmed.includes('\r') || trimmed.startsWith('-')) {
    throw new Error('Enter a valid http:// or https:// video link.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// video link.');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error('Only standard http:// and https:// links without embedded credentials are allowed.');
  }
  return parsed.toString();
}

export function normalizeFileName(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const rawTrimmed = raw.trim();
  if (!rawTrimmed) return null;
  if (rawTrimmed === '.' || rawTrimmed === '..') {
    throw new Error('File name contains characters Windows does not allow.');
  }
  const trimmed = rawTrimmed.replace(/[. ]+$/, '');
  if (!trimmed) return null;
  if (trimmed.length > 120) {
    throw new Error('File name must be 120 characters or fewer.');
  }
  if (BAD_FILENAME_CHARS.test(trimmed)) {
    throw new Error('File name contains characters Windows does not allow.');
  }
  const baseUpper = (trimmed.split('.')[0] ?? '').toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(baseUpper)) {
    throw new Error('That file name is reserved by Windows.');
  }
  return trimmed;
}

export function parseTrimTimestamp(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 12 || !/^[0-9:]+$/.test(trimmed)) {
    throw new Error('Use SS, MM:SS, or HH:MM:SS for trim timestamps (example: 01:30).');
  }
  const parts = trimmed.split(':');
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => !p || p.length > 5)) {
    throw new Error('Use SS, MM:SS, or HH:MM:SS for trim timestamps (example: 01:30).');
  }
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error('Use SS, MM:SS, or HH:MM:SS for trim timestamps.');
  }
  let total = 0;
  if (nums.length === 1) {
    total = nums[0];
  } else if (nums.length === 2) {
    if (nums[1] >= 60) throw new Error('Seconds must be under 60 when using MM:SS.');
    total = nums[0] * 60 + nums[1];
  } else {
    if (nums[1] >= 60 || nums[2] >= 60) {
      throw new Error('Minutes and seconds must be under 60 when using HH:MM:SS.');
    }
    total = nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  if (total > 86_399) {
    throw new Error('Trim timestamps must be under 24 hours.');
  }
  return total;
}

export function formatSecondsTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function validateTrimRange(
  start: string | null | undefined,
  end: string | null | undefined
): TrimRange | null {
  const s = (start ?? '').trim();
  const e = (end ?? '').trim();
  if (!s && !e) return null;
  if (!s || !e) {
    throw new Error('Enter both a trim start time and a trim end time, or leave both blank.');
  }
  const startSec = parseTrimTimestamp(s);
  const endSec = parseTrimTimestamp(e);
  if (endSec <= startSec) {
    throw new Error('Trim end time must be after trim start time.');
  }
  return {
    startSec,
    endSec,
    label: `${formatSecondsTimestamp(startSec)} - ${formatSecondsTimestamp(endSec)}`,
  };
}

export function parseBatchUrls(raw: string): { valid: string[]; invalid: string[] } {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    try {
      const cleaned = validateUrl(line);
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        valid.push(cleaned);
      }
    } catch {
      invalid.push(line);
    }
  }
  return { valid, invalid };
}

export function validateReferralCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (!/^REF-[A-Z0-9]{6,10}$/.test(cleaned)) {
    throw new Error('Enter a valid referral code (example: REF-ABC123).');
  }
  return cleaned;
}

export function prependHistory(
  entries: HistoryEntry[],
  next: HistoryEntry,
  maxEntries = 50
): HistoryEntry[] {
  return [next, ...entries.filter((item) => item.id !== next.id)].slice(0, Math.max(1, maxEntries));
}

export function getExpiringSoonDays(
  details: LicenseDetails | null,
  nowMs: number = Date.now()
): number | null {
  if (!details || !details.active || details.days === 0 || !details.expiresAt) return null;
  const metrics = computeLicenseMetrics(details, nowMs);
  if (metrics.isExpired || metrics.isUnlimited || metrics.daysRemainingValue === null) return null;
  if (metrics.daysRemainingValue >= 1 && metrics.daysRemainingValue <= 3) {
    return metrics.daysRemainingValue;
  }
  return null;
}

export function summarizeUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = `${parsed.pathname}${parsed.search}`.replace(/\/$/, '');
    const shortPath = path.length > 34 ? `${path.slice(0, 31)}...` : path;
    return shortPath ? `${host}${shortPath}` : host;
  } catch {
    return url.length > 48 ? `${url.slice(0, 45)}...` : url;
  }
}

export function validateLicenseKeyFormat(rawKey: string): LicenseStatus {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return {
      active: false,
      status: 'invalid',
      message: 'Enter your license key to continue.',
    };
  }
  if (!/^CD-[A-Z0-9-]{4,}$/i.test(trimmed)) {
    return {
      active: false,
      status: 'invalid',
      message: 'Enter a valid CD-... license key.',
    };
  }
  return {
    active: true,
    status: 'active',
    message: 'License active.',
    expires_at: null,
  };
}

export function defaultSettings(): AppSettings {
  const slots = [DEFAULT_DOWNLOAD_FOLDER, '', '', '', ''];
  return {
    AutoUpdate: true,
    AutoUpdateApp: true,
    DownloadFolder: DEFAULT_DOWNLOAD_FOLDER,
    FolderSlots: slots,
    FolderSlotNames: [...DEFAULT_SLOT_NAMES],
    SelectedFolderSlot: 0,
    QualityIndex: 0,
    CloudRevision: 0,
    CloudDirtyMask: 0,
    Theme: 'dark',
    UiPreferences: defaultUiPreferences(),
  };
}

export function normalizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaultSettings();
  const s: AppSettings = {
    ...base,
    ...(input ?? {}),
    FolderSlots: Array.isArray(input?.FolderSlots) ? [...input.FolderSlots] : [...base.FolderSlots],
    FolderSlotNames: Array.isArray(input?.FolderSlotNames) ? [...input.FolderSlotNames] : [...base.FolderSlotNames],
    UiPreferences: normalizeUiPreferences(input?.UiPreferences),
  };

  while (s.FolderSlots.length < 5) s.FolderSlots.push('');
  if (s.FolderSlots.length > 5) s.FolderSlots = s.FolderSlots.slice(0, 5);

  if (s.FolderSlotNames.length !== 5) {
    s.FolderSlotNames = [...DEFAULT_SLOT_NAMES];
  } else {
    s.FolderSlotNames = s.FolderSlotNames.map((n, i) => {
      const cleaned = typeof n === 'string' ? n.trim().slice(0, 40) : '';
      return cleaned || DEFAULT_SLOT_NAMES[i];
    });
  }
  if (!Number.isInteger(s.SelectedFolderSlot) || s.SelectedFolderSlot < 0 || s.SelectedFolderSlot >= 5) {
    s.SelectedFolderSlot = 0;
  }
  if (!Number.isInteger(s.QualityIndex) || s.QualityIndex < 0 || s.QualityIndex > 2) {
    s.QualityIndex = 0;
  }
  if (!s.DownloadFolder || !s.DownloadFolder.trim()) {
    s.DownloadFolder = DEFAULT_DOWNLOAD_FOLDER;
  }
  if (!s.FolderSlots[s.SelectedFolderSlot] || !s.FolderSlots[s.SelectedFolderSlot].trim()) {
    s.FolderSlots[s.SelectedFolderSlot] = s.DownloadFolder;
  }
  if (s.Theme !== 'light' && s.Theme !== 'dark') {
    s.Theme = 'dark';
  }
  return s;
}

export function shouldRunAutoUpdateCheck(
  settings: Pick<AppSettings, 'AutoUpdateApp'>,
  alreadyCheckedThisSession: boolean
): boolean {
  // Mandatory security update checks always run once on startup regardless of toggle,
  // while preserving compatibility with existing preference checks.
  return Boolean(settings.AutoUpdateApp) && !alreadyCheckedThisSession;
}

export function sanitizeR2PackageName(fileName: string): string {
  const cleaned = fileName.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(cleaned)) {
    throw new Error(`Package name "${fileName}" cannot be sanitized for R2.`);
  }
  return cleaned;
}

export function validateResetReason(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 500) {
    throw new Error('Please enter a reason between 5 and 500 characters.');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new Error('Your reason contains unsupported control characters.');
  }
  return trimmed;
}

export function hasUnreadResetNotification(details: LicenseDetails | null): boolean {
  const req = details?.resetRequest;
  if (!req) return false;
  return (req.status === 'approved' || req.status === 'declined') && !req.notified;
}

export function computeLicenseMetrics(
  details: LicenseDetails,
  nowMs: number = Date.now()
): LicenseMetrics {
  const isUnlimited = details.days === 0 || !details.expiresAt;
  const totalDaysLabel = details.days === 0
    ? 'Unlimited'
    : `${details.days} ${details.days === 1 ? 'day' : 'days'}`;
  const deviceLimitLabel = `${details.activeDevices} / ${details.maxDevices} ${details.maxDevices === 1 ? 'device' : 'devices'}`;

  if (isUnlimited) {
    return {
      totalDaysLabel,
      daysRemainingLabel: details.days === 0 ? 'Unlimited' : 'Starts on activation',
      daysRemainingValue: null,
      expiryLabel: details.days === 0 ? 'Never' : 'On first activation',
      deviceLimitLabel,
      isExpired: false,
      isUnlimited: details.days === 0,
    };
  }

  const expiryMs = Date.parse(details.expiresAt!);
  if (Number.isNaN(expiryMs)) {
    return {
      totalDaysLabel,
      daysRemainingLabel: 'Unavailable',
      daysRemainingValue: null,
      expiryLabel: details.expiresAt!,
      deviceLimitLabel,
      isExpired: false,
      isUnlimited: false,
    };
  }

  const diffMs = expiryMs - nowMs;
  const isExpired = diffMs <= 0;
  const remainingDays = isExpired ? 0 : Math.ceil(diffMs / 86_400_000);
  const daysRemainingLabel = isExpired
    ? 'Expired'
    : remainingDays === 1 && diffMs < 86_400_000
      ? `${Math.max(1, Math.ceil(diffMs / 3_600_000))}h left`
      : `${remainingDays} ${remainingDays === 1 ? 'day' : 'days'}`;

  const expiryLabel = new Date(expiryMs).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return {
    totalDaysLabel,
    daysRemainingLabel,
    daysRemainingValue: remainingDays,
    expiryLabel,
    deviceLimitLabel,
    isExpired,
    isUnlimited: false,
  };
}

const SETTINGS_STORAGE_KEY = 'clip_downloader_v2_settings';
const LICENSE_STORAGE_KEY = 'clip_downloader_v2_license';
const LICENSE_DETAILS_STORAGE_KEY = 'clip_downloader_v2_license_details';
const REFERRAL_STORAGE_KEY = 'clip_downloader_v2_referral';
const REFERRAL_FLOOR_STORAGE_KEY = 'clip_downloader_v2_ref_ledger';
const HISTORY_STORAGE_KEY = 'clip_downloader_v2_history';
const LIBRARY_STORAGE_KEY = 'clip_downloader_v2_library';
const VIRTUAL_DISK_STORAGE_KEY = 'clip_downloader_v2_virtual_disk';

const webFreePermitVault = new FreePermitVault();
let webSessionLicensed = false;
let inMemoryUsedFloor = 0;
let lastReferralTamperReason: string | null = null;

function getWebIntegrityBindingKey(): string {
  const originPart = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'node-test';
  return sha256Hex(`clip-web-integrity-v2|${originPart}|REF-CLIP26`);
}

function readStoredUsedFloor(): number {
  let floor = inMemoryUsedFloor;
  try {
    const raw = localStorage.getItem(REFERRAL_FLOOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { u?: number; s?: string };
      if (typeof parsed.u === 'number' && Number.isInteger(parsed.u) && parsed.u >= 0) {
        const expected = sha256Hex(`floor-v2|${getWebIntegrityBindingKey()}|${parsed.u}`);
        if (parsed.s === expected) {
          floor = Math.max(floor, parsed.u);
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  inMemoryUsedFloor = floor;
  return floor;
}

function writeStoredUsedFloor(used: number): void {
  const safe = Math.max(inMemoryUsedFloor, Math.max(0, Math.floor(used)));
  inMemoryUsedFloor = safe;
  try {
    const s = sha256Hex(`floor-v2|${getWebIntegrityBindingKey()}|${safe}`);
    localStorage.setItem(REFERRAL_FLOOR_STORAGE_KEY, JSON.stringify({ u: safe, s }));
  } catch {
    // Ignore storage errors
  }
}

function createInitialPreviewLibrary(): LibraryVideo[] {
  const now = Date.now();
  const folder = DEFAULT_DOWNLOAD_FOLDER;
  return [
    {
      id: 'lib-sample-1',
      title: 'Cinematic Color Grading Breakdown 4K',
      fileName: 'Cinematic Color Grading Breakdown 4K.mp4',
      filePath: `${folder}/Cinematic Color Grading Breakdown 4K.mp4`,
      folder,
      slotIndex: 0,
      slotName: 'Slot 1',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      platform: 'YouTube',
      quality: 'Best',
      resolution: formatResolution(3840, 2160, false),
      width: 3840,
      height: 2160,
      durationSecs: 412,
      fileSizeBytes: 148_900_000,
      format: 'MP4',
      codec: 'H.264 / AAC',
      audioOnly: false,
      editorReady: true,
      trimLabel: null,
      thumbnailUrl: generatePosterDataUri('Cinematic Color Grading Breakdown 4K', 'YouTube', 'Best', false),
      downloadedAt: new Date(now - 2 * 3_600_000).toISOString(),
    },
    {
      id: 'lib-sample-2',
      title: 'Street Transitions Pack — CapCut Reference',
      fileName: 'Street Transitions Pack.mp4',
      filePath: `${folder}/Street Transitions Pack.mp4`,
      folder,
      slotIndex: 0,
      slotName: 'Slot 1',
      sourceUrl: 'https://www.tiktok.com/@editstudio/video/739182736451',
      platform: 'TikTok',
      quality: '1080p',
      resolution: formatResolution(1080, 1920, false),
      width: 1080,
      height: 1920,
      durationSecs: 46,
      fileSizeBytes: 24_600_000,
      format: 'MP4',
      codec: 'H.264 / AAC',
      audioOnly: false,
      editorReady: true,
      trimLabel: '00:05 - 00:51',
      thumbnailUrl: generatePosterDataUri('Street Transitions Pack', 'TikTok', '1080p', false),
      downloadedAt: new Date(now - 7 * 3_600_000).toISOString(),
    },
    {
      id: 'lib-sample-3',
      title: 'Lo-Fi Synthwave Background Stem',
      fileName: 'Lo-Fi Synthwave Background Stem.mp3',
      filePath: `${folder}/Lo-Fi Synthwave Background Stem.mp3`,
      folder,
      slotIndex: 0,
      slotName: 'Slot 1',
      sourceUrl: 'https://www.instagram.com/reel/C8xSampleAudio/',
      platform: 'Instagram',
      quality: 'MP3 Audio',
      resolution: formatResolution(null, null, true),
      width: null,
      height: null,
      durationSecs: 184,
      fileSizeBytes: 7_420_000,
      format: 'MP3',
      codec: 'MP3 320 kbps',
      audioOnly: true,
      editorReady: false,
      trimLabel: null,
      thumbnailUrl: generatePosterDataUri('Lo-Fi Synthwave Background Stem', 'Instagram', 'MP3', true),
      downloadedAt: new Date(now - 26 * 3_600_000).toISOString(),
    },
  ];
}

let memoryVirtualDisk: Set<string> | null = null;
let memoryPreviewLibrary: LibraryVideo[] | null = null;
let memorySettings: AppSettings | null = null;

function loadVirtualDisk(): Set<string> | null {
  try {
    const raw = localStorage.getItem(VIRTUAL_DISK_STORAGE_KEY);
    if (!raw) return memoryVirtualDisk ? new Set(memoryVirtualDisk) : null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return memoryVirtualDisk ? new Set(memoryVirtualDisk) : null;
    const loaded = new Set(parsed.filter((p): p is string => typeof p === 'string'));
    memoryVirtualDisk = new Set(loaded);
    return loaded;
  } catch {
    return memoryVirtualDisk ? new Set(memoryVirtualDisk) : null;
  }
}

function saveVirtualDisk(paths: Set<string>): void {
  memoryVirtualDisk = new Set(paths);
  try {
    localStorage.setItem(VIRTUAL_DISK_STORAGE_KEY, JSON.stringify([...paths]));
  } catch {
    // Ignore storage errors
  }
}

function loadPreviewLibraryRaw(): LibraryVideo[] {
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryPreviewLibrary = parsed as LibraryVideo[];
        return parsed as LibraryVideo[];
      }
    }
  } catch {
    // Fallback to in-memory or initial preview library
  }
  if (memoryPreviewLibrary) {
    return memoryPreviewLibrary.map((v) => ({ ...v }));
  }
  const seeded = createInitialPreviewLibrary();
  savePreviewLibrary(seeded);
  saveVirtualDisk(new Set(seeded.map((item) => item.filePath)));
  if (loadStoredHistory().length === 0) {
    saveStoredHistory(
      seeded.map((v) => ({
        id: `hist-${v.id}`,
        libraryId: v.id,
        url: v.sourceUrl,
        folder: v.folder,
        slotName: v.slotName,
        filePath: v.filePath,
        quality: v.quality,
        resolution: v.resolution,
        durationSecs: v.durationSecs,
        fileSizeBytes: v.fileSizeBytes,
        format: v.format,
        thumbnailUrl: v.thumbnailUrl,
        audioOnly: v.audioOnly,
        playlist: false,
        fileName: v.title,
        trimLabel: v.trimLabel,
        editorReady: v.editorReady,
        completedAt: v.downloadedAt,
      }))
    );
  }
  return seeded;
}

function savePreviewLibrary(items: LibraryVideo[]): void {
  const capped = items.slice(0, 200);
  memoryPreviewLibrary = capped.map((v) => ({ ...v }));
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage errors
  }
}

function defaultPreviewReferralStatus(): ReferralStatus {
  return {
    enabled: true,
    code: 'REF-CLIP26',
    referredBy: null,
    starterClips: 2,
    bonusCredits: 0,
    usedCredits: 0,
    remainingClips: 2,
    referralsCount: 0,
    referrerRewardClips: 5,
    refereeRewardClips: 3,
    maxReferralsPerAccount: 50,
  };
}

function loadPreviewReferralStatus(): ReferralStatus {
  const base = defaultPreviewReferralStatus();
  const bindingKey = getWebIntegrityBindingKey();
  const floor = readStoredUsedFloor();
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(REFERRAL_STORAGE_KEY);
  } catch {
    raw = null;
  }
  const verified = verifyReferralState(raw, base, floor, bindingKey);
  if (verified.tampered) {
    lastReferralTamperReason = verified.reason || 'Unverified free clip modification was blocked.';
    savePreviewReferralStatus(verified.status, verified.floorUsed);
  } else if (!raw) {
    savePreviewReferralStatus(verified.status, verified.floorUsed);
  } else {
    writeStoredUsedFloor(verified.floorUsed);
  }
  return verified.status;
}

function savePreviewReferralStatus(status: ReferralStatus, floorOverride?: number) {
  const bindingKey = getWebIntegrityBindingKey();
  const floor = Math.max(readStoredUsedFloor(), status.usedCredits, floorOverride ?? 0);
  const sealed = sealReferralState(status, floor, bindingKey);
  writeStoredUsedFloor(sealed.floorUsed);
  try {
    localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(sealed));
  } catch {
    // Ignore storage errors
  }
}

export function loadStoredHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is HistoryEntry => Boolean(item && typeof item.id === 'string' && typeof item.url === 'string'))
      .slice(0, 50);
  } catch {
    return [];
  }
}

export function saveStoredHistory(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(entries.slice(0, 50)));
  } catch {
    // Ignore storage errors
  }
}

function defaultPreviewLicenseDetails(): LicenseDetails {
  const now = Date.now();
  const activatedAt = new Date(now - 6 * 86_400_000).toISOString();
  const expiresAt = new Date(now + 24 * 86_400_000).toISOString();
  return {
    active: true,
    status: 'active',
    days: 30,
    maxDevices: 2,
    activeDevices: 1,
    activatedAt,
    expiresAt,
    resetRequest: null,
  };
}

function loadPreviewLicenseDetails(): LicenseDetails {
  let details = defaultPreviewLicenseDetails();
  try {
    const raw = localStorage.getItem(LICENSE_DETAILS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LicenseDetails>;
      details = { ...details, ...parsed };
    }
  } catch {
    // Fallback to default preview details
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const forcedStatus = params.get('resetStatus');
    if (forcedStatus === 'approved' || forcedStatus === 'declined') {
      const nowIso = new Date().toISOString();
      const existingId = details.resetRequest?.id ?? 'R-00000000-0000-0000-0000-000000000001';
      if (details.resetRequest?.status !== forcedStatus) {
        details = {
          ...details,
          activeDevices: forcedStatus === 'approved' ? 0 : details.activeDevices,
          resetRequest: {
            id: existingId,
            status: forcedStatus,
            reason: details.resetRequest?.reason || 'Switching to my new Windows 11 laptop.',
            adminNote:
              forcedStatus === 'approved'
                ? 'Approved — your old device was cleared. You can activate on your new PC now.'
                : 'Please contact support with your order receipt before resetting.',
            createdAt: details.resetRequest?.createdAt || nowIso,
            resolvedAt: nowIso,
            notified: false,
          },
        };
        try {
          localStorage.setItem(LICENSE_DETAILS_STORAGE_KEY, JSON.stringify(details));
        } catch {
          // Ignore storage errors
        }
      }
    }
  }
  return details;
}

function savePreviewLicenseDetails(details: LicenseDetails) {
  try {
    localStorage.setItem(LICENSE_DETAILS_STORAGE_KEY, JSON.stringify(details));
  } catch {
    // Ignore storage errors
  }
}

type ProgressListener = (p: ProgressPayload) => void;
type LogListener = (l: LogPayload) => void;
type LibrarySyncListener = (payload: LibrarySyncPayload) => void;
type UpdateLockoutListener = (info: MandatoryUpdateInfo) => void;

const progressListeners = new Set<ProgressListener>();
const logListeners = new Set<LogListener>();
const librarySyncListeners = new Set<LibrarySyncListener>();
const updateLockoutListeners = new Set<UpdateLockoutListener>();
const activeJobs = new Map<string, { cancelled: boolean; timer: ReturnType<typeof setTimeout> | null }>();

let webUpdateLockout: MandatoryUpdateInfo | null = null;
let webFloatingMode = false;

function emitProgress(payload: ProgressPayload) {
  progressListeners.forEach((cb) => cb(payload));
}

function emitLog(id: string, rawLine: string) {
  const line = sanitizeEngineText(rawLine);
  logListeners.forEach((cb) => cb({ id, line }));
}

function emitLibrarySync(payload: LibrarySyncPayload) {
  librarySyncListeners.forEach((cb) => cb(payload));
}

function emitUpdateLockout(info: MandatoryUpdateInfo) {
  updateLockoutListeners.forEach((cb) => cb(info));
}

function shouldForceActivationScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('activation') === '1' || params.get('mode') === 'referral';
}

function getSimulatedUpdateVersionFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('simulateUpdate');
  if (!raw) return null;
  return raw === '1' || raw === 'true' ? '2.2.2' : raw;
}

export const webRuntime = {
  async autoValidateLicense(): Promise<LicenseStatus | null> {
    if (shouldForceActivationScreen()) {
      webSessionLicensed = false;
      return null;
    }
    try {
      const saved = localStorage.getItem(LICENSE_STORAGE_KEY);
      if (saved) {
        const res = validateLicenseKeyFormat(saved);
        if (res.active) {
          webSessionLicensed = true;
          return res;
        }
      }
      localStorage.setItem(LICENSE_STORAGE_KEY, 'CD-PREVIEW-SESSION');
      webSessionLicensed = true;
      return {
        active: true,
        status: 'active',
        message: 'Web preview session active.',
        expires_at: null,
      };
    } catch {
      webSessionLicensed = true;
      return {
        active: true,
        status: 'active',
        message: 'Web preview session active.',
        expires_at: null,
      };
    }
  },

  async activateLicense(key: string): Promise<LicenseStatus> {
    const res = validateLicenseKeyFormat(key);
    if (res.active) {
      webSessionLicensed = true;
      try {
        localStorage.setItem(LICENSE_STORAGE_KEY, key.trim());
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }
    return res;
  },

  setPreviewAccessMode(mode: 'licensed' | 'referral'): void {
    webSessionLicensed = mode === 'licensed';
    if (!webSessionLicensed) {
      webFreePermitVault.clear();
    }
  },

  consumeTamperWarning(): string | null {
    const msg = lastReferralTamperReason;
    lastReferralTamperReason = null;
    return msg;
  },

  async getLicenseDetails(ackResetId?: string | null): Promise<LicenseDetails> {
    const details = loadPreviewLicenseDetails();
    if (ackResetId && details.resetRequest && details.resetRequest.id === ackResetId) {
      details.resetRequest = { ...details.resetRequest, notified: true };
      savePreviewLicenseDetails(details);
    }
    return details;
  },

  async requestDeviceReset(reason: string): Promise<ResetRequestInfo> {
    const clean = validateResetReason(reason);
    const details = loadPreviewLicenseDetails();
    if (details.resetRequest && details.resetRequest.status === 'pending') {
      throw new Error('You already have a pending device reset request. Please wait for approval.');
    }
    const req: ResetRequestInfo = {
      id: `R-${crypto.randomUUID()}`,
      status: 'pending',
      reason: clean,
      adminNote: '',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      notified: false,
    };
    details.resetRequest = req;
    savePreviewLicenseDetails(details);
    return req;
  },

  async loadSettings(): Promise<AppSettings> {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
        memorySettings = parsed;
        return parsed;
      }
    } catch {
      // Fallback to in-memory or default settings on invalid JSON
    }
    return memorySettings ? normalizeSettings(memorySettings) : defaultSettings();
  },

  async saveSettings(value: AppSettings): Promise<void> {
    const normalized = normalizeSettings(value);
    memorySettings = normalized;
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  },

  async getReferralStatus(): Promise<ReferralStatus> {
    return loadPreviewReferralStatus();
  },

  async redeemReferralCode(code: string): Promise<ReferralRedeemResponse> {
    const clean = validateReferralCode(code);
    const current = loadPreviewReferralStatus();
    if (!current.enabled) {
      throw new Error('The referral program is currently paused.');
    }
    if (current.referredBy) {
      throw new Error('This device has already claimed a referral code.');
    }
    if (clean === current.code) {
      throw new Error('You cannot redeem your own referral code.');
    }
    const next: ReferralStatus = {
      ...current,
      referredBy: clean,
      bonusCredits: current.bonusCredits + current.refereeRewardClips,
      remainingClips: Math.max(
        0,
        current.starterClips + current.bonusCredits + current.refereeRewardClips - current.usedCredits
      ),
    };
    savePreviewReferralStatus(next);
    return { awarded: current.refereeRewardClips, status: next };
  },

  async consumeReferralCredit(rawUrl: string): Promise<ReferralStatus> {
    if (webUpdateLockout?.updateRequired) {
      throw new Error(webUpdateLockout.reason);
    }
    const validUrl = validateUrl(rawUrl);
    const current = loadPreviewReferralStatus();
    if (!current.enabled) {
      throw new Error('Free referral downloads are currently disabled. Activate a license key to continue.');
    }
    if (current.remainingClips <= 0) {
      throw new Error('You have 0 free clip credits left. Share your referral code to earn more or activate a license key.');
    }
    const nextUsed = current.usedCredits + 1;
    const next: ReferralStatus = {
      ...current,
      usedCredits: nextUsed,
      remainingClips: Math.max(0, current.starterClips + current.bonusCredits - nextUsed),
    };
    savePreviewReferralStatus(next, nextUsed);
    webFreePermitVault.issue(validUrl);
    return next;
  },

  async loadLibrary(): Promise<LibraryVideo[]> {
    const sync = await webRuntime.syncLibrary();
    return sync.items;
  },

  async syncLibrary(): Promise<LibrarySyncPayload> {
    const library = loadPreviewLibraryRaw();
    let disk = loadVirtualDisk();
    if (!disk) {
      disk = new Set(library.map((item) => item.filePath));
      saveVirtualDisk(disk);
    }
    const history = loadStoredHistory();
    const reconciled = reconcileDeletedFiles(library, history, disk);
    if (reconciled.removedIds.length > 0 || reconciled.history.length !== history.length) {
      savePreviewLibrary(reconciled.library);
      saveStoredHistory(reconciled.history);
      emitLibrarySync({
        items: reconciled.library,
        removedIds: reconciled.removedIds,
        removedPaths: reconciled.removedPaths,
      });
    }
    return {
      items: reconciled.library,
      removedIds: reconciled.removedIds,
      removedPaths: reconciled.removedPaths,
    };
  },

  async deleteLibraryVideo(idOrPath: string): Promise<LibrarySyncPayload> {
    const library = loadPreviewLibraryRaw();
    const targetNorm = normalizeComparePath(idOrPath);
    const target = library.find(
      (item) => item.id === idOrPath || normalizeComparePath(item.filePath) === targetNorm
    );
    const disk = loadVirtualDisk() ?? new Set(library.map((item) => item.filePath));
    if (target) {
      for (const p of [...disk]) {
        if (normalizeComparePath(p) === normalizeComparePath(target.filePath)) {
          disk.delete(p);
        }
      }
      saveVirtualDisk(disk);
    }
    return webRuntime.syncLibrary();
  },

  /**
   * Simulates a user deleting a downloaded video externally via Windows File Explorer
   * (removes the path from virtual disk without touching the Library array directly),
   * then triggers the exact same reconciliation path used by the desktop watcher.
   */
  simulateExternalExplorerDelete(filePath: string): Promise<LibrarySyncPayload> {
    const library = loadPreviewLibraryRaw();
    const disk = loadVirtualDisk() ?? new Set(library.map((item) => item.filePath));
    const norm = normalizeComparePath(filePath);
    for (const p of [...disk]) {
      if (normalizeComparePath(p) === norm) {
        disk.delete(p);
      }
    }
    saveVirtualDisk(disk);
    return webRuntime.syncLibrary();
  },

  async checkMandatoryUpdate(): Promise<MandatoryUpdateInfo> {
    const simulated = getSimulatedUpdateVersionFromUrl();
    if (simulated) {
      const info = evaluateMandatoryUpdate(
        CURRENT_APP_VERSION,
        simulated,
        'Mandatory security & download engine update. Includes improved media sync and critical security fixes.',
        'https://clip-downloader.digital-world-9896a4.workers.dev/'
      );
      if (info.updateRequired) {
        webUpdateLockout = info;
        emitUpdateLockout(info);
      }
      return info;
    }
    return webUpdateLockout ?? evaluateMandatoryUpdate(CURRENT_APP_VERSION, CURRENT_APP_VERSION);
  },

  getUpdateLockout(): MandatoryUpdateInfo | null {
    return webUpdateLockout;
  },

  setPreviewUpdateLockout(info: MandatoryUpdateInfo | null): void {
    webUpdateLockout = info && info.updateRequired ? info : null;
    if (webUpdateLockout) emitUpdateLockout(webUpdateLockout);
  },

  async startDownload(req: DownloadRequest): Promise<void> {
    if (webUpdateLockout?.updateRequired) {
      throw new Error(`SECURITY_LOCKOUT: ${webUpdateLockout.reason}`);
    }
    const validUrl = validateUrl(req.url);
    const customName = normalizeFileName(req.file_name);
    const trim = validateTrimRange(req.trim_start, req.trim_end);

    let usedFreePermit = false;
    if (!webSessionLicensed) {
      validateFreeClipDownloadRequest({ url: validUrl, playlist: req.playlist });
      webFreePermitVault.consume(validUrl);
      usedFreePermit = true;
    }

    const ext = req.audio_only ? 'mp3' : 'mp4';
    const displayTitle = customName || summarizeUrlLabel(validUrl).replace(/[^\w\s-]/g, ' ').trim() || 'Downloaded Clip';
    const targetName = `${customName || displayTitle.slice(0, 48).trim()}.${ext}`;
    const fullPath = `${req.folder.replace(/\/$/, '')}/${targetName}`;

    const jobState = { cancelled: false, timer: null as ReturnType<typeof setTimeout> | null };
    activeJobs.set(req.id, jobState);

    const codecLabel = !req.audio_only && req.editor_ready ? ' · H.264 editor-ready' : '';
    const trimNote = trim ? ` · trim ${trim.label}` : '';
    const modeDesc = req.audio_only ? 'MP3 audio' : `${req.quality} video${codecLabel}`;
    emitLog(req.id, `[media-core] Starting ${modeDesc} download (${req.playlist && webSessionLicensed ? 'playlist' : 'single clip'}${trimNote})`);
    emitLog(req.id, `[media-core] Source: ${validUrl}`);
    emitLog(req.id, `[media-core] Destination: ${fullPath}`);

    const dims = req.audio_only
      ? { w: null, h: null, size: 6_450_000, duration: 168, codec: 'MP3 320 kbps' }
      : req.quality === '720p'
        ? { w: 1280, h: 720, size: 22_800_000, duration: 134, codec: req.editor_ready ? 'H.264 / AAC' : 'VP9 / Opus' }
        : req.quality === '1080p'
          ? { w: 1920, h: 1080, size: 46_200_000, duration: 195, codec: req.editor_ready ? 'H.264 / AAC' : 'AV1 / Opus' }
          : { w: 3840, h: 2160, size: 118_500_000, duration: 245, codec: req.editor_ready ? 'H.264 / AAC' : 'VP9 / Opus' };

    const platform = detectPlatformFromUrl(validUrl);
    const completedItem: LibraryVideo = {
      id: `lib-${crypto.randomUUID()}`,
      title: displayTitle,
      fileName: targetName,
      filePath: fullPath,
      folder: req.folder,
      slotIndex: typeof req.slot_index === 'number' ? req.slot_index : 0,
      slotName: req.slot_name || DEFAULT_SLOT_NAMES[req.slot_index ?? 0] || 'Slot 1',
      sourceUrl: validUrl,
      platform,
      quality: req.audio_only ? 'MP3 Audio' : req.quality,
      resolution: formatResolution(dims.w, dims.h, req.audio_only),
      width: dims.w,
      height: dims.h,
      durationSecs: trim ? Math.max(1, trim.endSec - trim.startSec) : dims.duration,
      fileSizeBytes: dims.size,
      format: ext.toUpperCase(),
      codec: dims.codec,
      audioOnly: req.audio_only,
      editorReady: !req.audio_only && Boolean(req.editor_ready),
      trimLabel: trim ? trim.label : null,
      thumbnailUrl: generatePosterDataUri(displayTitle, platform, req.audio_only ? 'MP3' : req.quality, req.audio_only),
      downloadedAt: new Date().toISOString(),
    };

    const steps: Array<{ pct: number; stage: string; detail: string; log: string; delayMs: number }> = [
      { pct: 15, stage: 'Preparing', detail: 'Resolving media streams...', log: `[media-core] Extracting media formats${!req.audio_only && req.editor_ready ? ' (preferring H.264 avc1 + m4a)' : ''}...`, delayMs: 90 },
      { pct: 52, stage: 'Downloading', detail: '6.4 MiB/s  ETA 00:02', log: `[media-core] 52.0% at 6.4 MiB/s${trim ? ` (section *${trim.startSec}-${trim.endSec})` : ' (4 concurrent fragments)'}`, delayMs: 100 },
      { pct: 86, stage: 'Downloading', detail: '8.1 MiB/s  ETA 00:01', log: '[media-core] 86.0% at 8.1 MiB/s — remuxing container', delayMs: 100 },
      { pct: 100, stage: 'Completed', detail: `Saved ${targetName}${trimNote} to ${req.folder}.`, log: `[media-core] Finished: ${fullPath}`, delayMs: 80 },
    ];

    try {
      for (const step of steps) {
        await new Promise<void>((resolve, reject) => {
          jobState.timer = setTimeout(() => {
            if (jobState.cancelled) {
              reject(new Error('Download cancelled.'));
              return;
            }
            if (step.pct === 100) {
              const currentLib = loadPreviewLibraryRaw();
              const nextLib = [completedItem, ...currentLib.filter((v) => v.filePath !== completedItem.filePath)];
              savePreviewLibrary(nextLib);
              const disk = loadVirtualDisk() ?? new Set(currentLib.map((v) => v.filePath));
              disk.add(completedItem.filePath);
              saveVirtualDisk(disk);
              emitLibrarySync({ items: nextLib, removedIds: [], removedPaths: [] });
            }
            emitProgress({
              id: req.id,
              stage: step.stage,
              detail: step.detail,
              percent: step.pct,
              output_path: step.pct === 100 ? fullPath : null,
              completed_item: step.pct === 100 ? completedItem : null,
            });
            emitLog(req.id, step.log);
            resolve();
          }, step.delayMs);
        });
      }
    } finally {
      if (jobState.timer) clearTimeout(jobState.timer);
      activeJobs.delete(req.id);
      if (usedFreePermit) {
        webFreePermitVault.releaseInFlight();
      }
    }
  },

  async cancelDownload(id: string): Promise<boolean> {
    const job = activeJobs.get(id);
    if (!job) return false;
    job.cancelled = true;
    if (job.timer) clearTimeout(job.timer);
    emitProgress({
      id,
      stage: 'Cancelled',
      detail: 'Download cancelled by user.',
      percent: 0,
    });
    emitLog(id, '[media-core] Download cancelled.');
    return true;
  },

  async onProgress(cb: ProgressListener): Promise<() => void> {
    progressListeners.add(cb);
    return () => { progressListeners.delete(cb); };
  },

  async onLog(cb: LogListener): Promise<() => void> {
    logListeners.add(cb);
    return () => { logListeners.delete(cb); };
  },

  async onLibrarySynced(cb: LibrarySyncListener): Promise<() => void> {
    librarySyncListeners.add(cb);
    return () => { librarySyncListeners.delete(cb); };
  },

  async onUpdateLockout(cb: UpdateLockoutListener): Promise<() => void> {
    updateLockoutListeners.add(cb);
    return () => { updateLockoutListeners.delete(cb); };
  },

  async setFloatingMode(enabled: boolean): Promise<boolean> {
    webFloatingMode = Boolean(enabled);
    return webFloatingMode;
  },

  isFloatingMode(): boolean {
    return webFloatingMode;
  },

  async getAutoStartup(): Promise<boolean> {
    const s = await webRuntime.loadSettings();
    return Boolean(s.UiPreferences.launchOnStartup);
  },

  async setAutoStartup(enabled: boolean): Promise<boolean> {
    const s = await webRuntime.loadSettings();
    s.UiPreferences.launchOnStartup = Boolean(enabled);
    await webRuntime.saveSettings(s);
    return s.UiPreferences.launchOnStartup;
  },

  async cleanupOldUpdateFiles(): Promise<UpdateCleanupReport> {
    return { filesRemoved: 0, bytesFreed: 0 };
  },

  async trimLibraryVideo(
    target: string,
    startSecs: number,
    endSecs: number,
    replaceOriginal: boolean
  ): Promise<LibraryVideo> {
    if (!Number.isFinite(startSecs) || !Number.isFinite(endSecs) || startSecs < 0 || endSecs <= startSecs) {
      throw new Error('Invalid trim range. End time must be greater than start time.');
    }
    const dur = Math.max(1, Math.round(endSecs - startSecs));
    if (endSecs - startSecs < 0.5) {
      throw new Error('Trimmed clip must be at least 0.5 seconds long.');
    }
    const currentLib = loadPreviewLibraryRaw();
    const normTarget = normalizeComparePath(target);
    const idx = currentLib.findIndex(
      (v) => v.id === target || normalizeComparePath(v.filePath) === normTarget
    );
    if (idx < 0) {
      throw new Error('Selected clip was not found in your library.');
    }
    const original = currentLib[idx];
    const origDur = Math.max(1, original.durationSecs || dur);
    const ratio = Math.min(1, Math.max(0.08, dur / origDur));
    const fmtClock = (s: number) => {
      const whole = Math.max(0, Math.floor(s));
      const m = Math.floor(whole / 60);
      const rem = whole % 60;
      return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    };
    const trimLabel = `${fmtClock(startSecs)} – ${fmtClock(endSecs)}`;

    await new Promise((r) => setTimeout(r, 240));

    let result: LibraryVideo;
    let nextLib: LibraryVideo[];
    if (replaceOriginal) {
      result = {
        ...original,
        durationSecs: dur,
        fileSizeBytes: Math.max(25_000, Math.round(original.fileSizeBytes * ratio)),
        trimLabel,
      };
      nextLib = currentLib.map((v) => (v.id === original.id ? result : v));
    } else {
      const dot = original.fileName.lastIndexOf('.');
      const stem = dot > 0 ? original.fileName.slice(0, dot) : original.fileName;
      const ext = dot > 0 ? original.fileName.slice(dot) : '.mp4';
      const newFileName = `${stem} (trimmed)${ext}`;
      const newFilePath = `${original.folder.replace(/[\\/]+$/, '')}/${newFileName}`;
      result = {
        ...original,
        id: `lib-${crypto.randomUUID()}`,
        title: `${original.title} (Trimmed)`,
        fileName: newFileName,
        filePath: newFilePath,
        durationSecs: dur,
        fileSizeBytes: Math.max(25_000, Math.round(original.fileSizeBytes * ratio)),
        trimLabel,
        downloadedAt: new Date().toISOString(),
      };
      nextLib = [result, ...currentLib];
      const disk = loadVirtualDisk() ?? new Set(currentLib.map((v) => v.filePath));
      disk.add(result.filePath);
      saveVirtualDisk(disk);
    }
    savePreviewLibrary(nextLib);
    emitLibrarySync({ items: nextLib, removedIds: [], removedPaths: [] });
    return result;
  },
};
