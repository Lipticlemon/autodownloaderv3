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
}

export interface DownloadRequest {
  id: string;
  url: string;
  folder: string;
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
  url: string;
  folder: string;
  quality: string;
  audioOnly: boolean;
  playlist: boolean;
  fileName: string | null;
  trimLabel: string | null;
  editorReady: boolean;
  completedAt: string;
}

export interface ProgressPayload {
  id: string;
  stage: string;
  detail: string;
  percent?: number;
  output_path?: string | null;
}

export interface LogPayload {
  id: string;
  line: string;
}

const DEFAULT_DOWNLOAD_FOLDER = '~/Downloads/Clip Downloader';
const DEFAULT_SLOT_NAMES = ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4', 'Slot 5'];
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

export function sanitizeEngineText(text: string): string {
  return text
    .replace(/https?:\/\/\S*yt[-_]?dlp\S*/gi, 'the update server')
    .replace(/yt[-_]?dlp\.exe/gi, 'clip-engine.exe')
    .replace(/yt[-_]?dlp/gi, 'download engine');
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
  };
}

export function normalizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaultSettings();
  const s: AppSettings = {
    ...base,
    ...(input ?? {}),
    FolderSlots: Array.isArray(input?.FolderSlots) ? [...input.FolderSlots] : [...base.FolderSlots],
    FolderSlotNames: Array.isArray(input?.FolderSlotNames) ? [...input.FolderSlotNames] : [...base.FolderSlotNames],
  };

  while (s.FolderSlots.length < 5) s.FolderSlots.push('');
  if (s.FolderSlots.length > 5) s.FolderSlots = s.FolderSlots.slice(0, 5);

  if (s.FolderSlotNames.length !== 5) {
    s.FolderSlotNames = [...DEFAULT_SLOT_NAMES];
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
const HISTORY_STORAGE_KEY = 'clip_downloader_v2_history';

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
  try {
    const raw = localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReferralStatus>;
      const merged: ReferralStatus = { ...base, ...parsed };
      merged.remainingClips = Math.max(0, merged.starterClips + merged.bonusCredits - merged.usedCredits);
      return merged;
    }
  } catch {
    // Fallback to default preview referral balance
  }
  return base;
}

function savePreviewReferralStatus(status: ReferralStatus) {
  try {
    localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(status));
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

const progressListeners = new Set<ProgressListener>();
const logListeners = new Set<LogListener>();
const activeJobs = new Map<string, { cancelled: boolean; timer: ReturnType<typeof setTimeout> | null }>();

function emitProgress(payload: ProgressPayload) {
  progressListeners.forEach((cb) => cb(payload));
}

function emitLog(id: string, rawLine: string) {
  const line = sanitizeEngineText(rawLine);
  logListeners.forEach((cb) => cb({ id, line }));
}

function shouldForceActivationScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('activation') === '1' || params.get('mode') === 'referral';
}

export const webRuntime = {
  async autoValidateLicense(): Promise<LicenseStatus | null> {
    if (shouldForceActivationScreen()) {
      return null;
    }
    try {
      const saved = localStorage.getItem(LICENSE_STORAGE_KEY);
      if (saved) {
        const res = validateLicenseKeyFormat(saved);
        if (res.active) return res;
      }
      // In web preview mode (outside Tauri desktop), initialize a preview session
      // automatically so users can immediately inspect and use Clip Downloader v2.
      localStorage.setItem(LICENSE_STORAGE_KEY, 'CD-PREVIEW-SESSION');
      return {
        active: true,
        status: 'active',
        message: 'Web preview session active.',
        expires_at: null,
      };
    } catch {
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
      try {
        localStorage.setItem(LICENSE_STORAGE_KEY, key.trim());
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }
    return res;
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
        return normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
      }
    } catch {
      // Fallback to default settings on invalid JSON
    }
    return defaultSettings();
  },

  async saveSettings(value: AppSettings): Promise<void> {
    const normalized = normalizeSettings(value);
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

  async consumeReferralCredit(): Promise<ReferralStatus> {
    const current = loadPreviewReferralStatus();
    if (!current.enabled) {
      throw new Error('Free referral downloads are currently disabled. Activate a license key to continue.');
    }
    if (current.remainingClips <= 0) {
      throw new Error('You have 0 free clip credits left. Share your referral code to earn more or activate a license key.');
    }
    const next: ReferralStatus = {
      ...current,
      usedCredits: current.usedCredits + 1,
      remainingClips: Math.max(0, current.starterClips + current.bonusCredits - (current.usedCredits + 1)),
    };
    savePreviewReferralStatus(next);
    return next;
  },

  async startDownload(req: DownloadRequest): Promise<void> {
    const validUrl = validateUrl(req.url);
    const customName = normalizeFileName(req.file_name);
    const trim = validateTrimRange(req.trim_start, req.trim_end);
    const ext = req.audio_only ? 'mp3' : 'mp4';
    const targetName = customName ? `${customName}.${ext}` : `clip.${ext}`;

    const jobState = { cancelled: false, timer: null as ReturnType<typeof setTimeout> | null };
    activeJobs.set(req.id, jobState);

    const codecLabel = !req.audio_only && req.editor_ready ? ' · H.264 editor-ready' : '';
    const trimNote = trim ? ` · trim ${trim.label}` : '';
    const modeDesc = req.audio_only ? 'MP3 audio' : `${req.quality} video${codecLabel}`;
    emitLog(req.id, `[clip-engine] Starting ${modeDesc} download (${req.playlist ? 'playlist' : 'single clip'}${trimNote})`);
    emitLog(req.id, `[clip-engine] Source: ${validUrl}`);
    emitLog(req.id, `[clip-engine] Destination: ${req.folder}/${targetName}`);

    const steps: Array<{ pct: number; stage: string; detail: string; log: string; delayMs: number }> = [
      { pct: 15, stage: 'Preparing', detail: 'Resolving media streams...', log: `[clip-engine] Extracting media formats${!req.audio_only && req.editor_ready ? ' (preferring H.264 avc1 + m4a)' : ''}...`, delayMs: 110 },
      { pct: 52, stage: 'Downloading', detail: '6.4 MiB/s  ETA 00:02', log: `[clip-engine] 52.0% at 6.4 MiB/s${trim ? ` (section *${trim.startSec}-${trim.endSec})` : ' (4 concurrent fragments)'}`, delayMs: 130 },
      { pct: 86, stage: 'Downloading', detail: '8.1 MiB/s  ETA 00:01', log: '[clip-engine] 86.0% at 8.1 MiB/s — remuxing container', delayMs: 130 },
      { pct: 100, stage: 'Completed', detail: `Saved ${targetName}${trimNote} to ${req.folder}.`, log: `[clip-engine] Finished: ${req.folder}/${targetName}`, delayMs: 100 },
    ];

    try {
      for (const step of steps) {
        await new Promise<void>((resolve, reject) => {
          jobState.timer = setTimeout(() => {
            if (jobState.cancelled) {
              reject(new Error('Download cancelled.'));
              return;
            }
            emitProgress({
              id: req.id,
              stage: step.stage,
              detail: step.detail,
              percent: step.pct,
              output_path: step.pct === 100 ? req.folder : null,
            });
            emitLog(req.id, step.log);
            resolve();
          }, step.delayMs);
        });
      }
    } finally {
      if (jobState.timer) clearTimeout(jobState.timer);
      activeJobs.delete(req.id);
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
    emitLog(id, '[clip-engine] Download cancelled.');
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
};
