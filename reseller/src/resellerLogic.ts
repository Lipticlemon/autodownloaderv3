export interface PointsConfig {
  tier7Days: number;
  tier30Days: number;
  tier90Days: number;
  tier180Days: number;
  tier365Days: number;
  lifetimePoints: number;
  extraDevicePercent: number;
}

export const DEFAULT_POINTS_CONFIG: PointsConfig = {
  tier7Days: 3,
  tier30Days: 10,
  tier90Days: 25,
  tier180Days: 45,
  tier365Days: 80,
  lifetimePoints: 150,
  extraDevicePercent: 50,
};

export interface PointsBreakdown {
  basePoints: number;
  extraDevices: number;
  extraDeviceCostEach: number;
  extraDevicePoints: number;
  totalPoints: number;
  tierLabel: string;
}

export interface ResellerProfile {
  id: string;
  name: string;
  contact: string;
  pointsTotal?: number;
  pointsUsed?: number;
  pointsRemaining?: number;
  creditsTotal: number;
  creditsUsed: number;
  creditsRemaining: number;
  maxDaysPerKey: number;
  allowLifetime: boolean;
  maxDevicesPerKey: number;
  days: number;
  createdAt: string;
  expiresAt: string | null;
  enabled: boolean;
  keyVersion: number;
  message: string;
}

export interface CustomerLicense {
  id: string;
  label: string;
  license_key?: string | null;
  max_devices: number;
  days: number;
  points_cost?: number;
  created_at: string;
  activated_at: string | null;
  expires_at: string | null;
  enabled: number | boolean;
  message: string;
  reseller_id?: string | null;
  download_count?: number;
  last_download_at?: string | null;
}

export interface CustomerDevice {
  license_id: string;
  device_id: string;
  last_ip: string;
  last_seen: string;
}

export interface ResetRequestRecord {
  id: string;
  license_id: string;
  device_id: string;
  reason: string;
  status: 'pending' | 'approved' | 'declined';
  admin_note: string;
  created_at: string;
  resolved_at: string | null;
  notified: number | boolean;
}

export interface SiteMeta {
  brandName: string;
  releaseVersion: string;
  downloadUrl: string;
}

export interface ResellerDashboardData {
  reseller: ResellerProfile;
  pointsConfig?: PointsConfig;
  licenses: CustomerLicense[];
  devices: CustomerDevice[];
  resetRequests: ResetRequestRecord[];
  site: SiteMeta;
}

export type LicenseStatus = 'active' | 'disabled' | 'expired';
export type LicenseFilter = 'all' | 'active' | 'disabled' | 'expired';

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

const RESELLER_KEY_PATTERN = /^RS-[A-Za-z0-9_-]{32}$/;
const CUSTOMER_KEY_PATTERN = /^CD-[A-Za-z0-9_-]{32}$/;
const RESELLER_SESSION_TOKEN_PATTERN = /^RSL-[0-9a-f-]{36}\.\d{1,6}\.\d{13}\.[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{43}$/;

export const SAVED_RESELLER_SESSION_KEY = 'clip_reseller_saved_session_v1';

export interface SavedResellerSession {
  token: string;
  expiresAt: string;
  resellerName: string;
  savedAt: string;
}

export function isValidResellerSessionToken(token: string): boolean {
  const trimmed = (token || '').trim();
  if (!trimmed || trimmed.startsWith('RS-') || trimmed.startsWith('CD-')) return false;
  return RESELLER_SESSION_TOKEN_PATTERN.test(trimmed);
}

export function serializeSavedResellerSession(session: SavedResellerSession): string {
  const token = session.token.trim();
  if (!isValidResellerSessionToken(token)) {
    throw new Error('Cannot save an invalid reseller session token.');
  }
  const expiresMs = Date.parse(session.expiresAt);
  if (Number.isNaN(expiresMs)) {
    throw new Error('Cannot save a reseller session without a valid expiry.');
  }
  return JSON.stringify({
    token,
    expiresAt: new Date(expiresMs).toISOString(),
    resellerName: (session.resellerName || '').trim().slice(0, 80),
    savedAt: session.savedAt || new Date().toISOString(),
  });
}

export function parseSavedResellerSession(
  raw: string | null | undefined,
  nowMs = Date.now()
): SavedResellerSession | null {
  if (!raw || typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const token = typeof record.token === 'string' ? record.token.trim() : '';
  const expiresAt = typeof record.expiresAt === 'string' ? record.expiresAt : '';
  const resellerName = typeof record.resellerName === 'string' ? record.resellerName.trim().slice(0, 80) : '';
  const savedAt = typeof record.savedAt === 'string' ? record.savedAt : '';

  if (!isValidResellerSessionToken(token)) return null;
  const expiresMs = Date.parse(expiresAt);
  if (Number.isNaN(expiresMs) || expiresMs <= nowMs + 15000) return null;

  return {
    token,
    expiresAt: new Date(expiresMs).toISOString(),
    resellerName,
    savedAt,
  };
}

export function normalizePointsConfig(raw?: Partial<PointsConfig> | null): PointsConfig {
  const src = raw || {};
  const pick = (value: unknown, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  return {
    tier7Days: pick(src.tier7Days, DEFAULT_POINTS_CONFIG.tier7Days, 1, 100000),
    tier30Days: pick(src.tier30Days, DEFAULT_POINTS_CONFIG.tier30Days, 1, 100000),
    tier90Days: pick(src.tier90Days, DEFAULT_POINTS_CONFIG.tier90Days, 1, 100000),
    tier180Days: pick(src.tier180Days, DEFAULT_POINTS_CONFIG.tier180Days, 1, 100000),
    tier365Days: pick(src.tier365Days, DEFAULT_POINTS_CONFIG.tier365Days, 1, 100000),
    lifetimePoints: pick(src.lifetimePoints, DEFAULT_POINTS_CONFIG.lifetimePoints, 1, 100000),
    extraDevicePercent: pick(src.extraDevicePercent, DEFAULT_POINTS_CONFIG.extraDevicePercent, 0, 200),
  };
}

export function getResellerPoints(profile: ResellerProfile): {
  total: number;
  used: number;
  remaining: number;
} {
  const total = Math.max(0, profile.pointsTotal ?? profile.creditsTotal ?? 0);
  const used = Math.max(0, profile.pointsUsed ?? profile.creditsUsed ?? 0);
  const remaining = Math.max(0, profile.pointsRemaining ?? profile.creditsRemaining ?? Math.max(0, total - used));
  return { total, used, remaining };
}

export function calculateLicensePoints(
  days: number,
  maxDevices: number,
  rawConfig?: Partial<PointsConfig> | null
): PointsBreakdown {
  const cfg = normalizePointsConfig(rawConfig);
  const safeDays = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0;
  const safeDevices = Number.isFinite(maxDevices) ? Math.max(1, Math.floor(maxDevices)) : 1;

  let basePoints = cfg.tier30Days;
  let tierLabel = '8–30 days';
  if (safeDays === 0) {
    basePoints = cfg.lifetimePoints;
    tierLabel = 'Lifetime';
  } else if (safeDays <= 7) {
    basePoints = cfg.tier7Days;
    tierLabel = '1–7 days';
  } else if (safeDays <= 30) {
    basePoints = cfg.tier30Days;
    tierLabel = '8–30 days';
  } else if (safeDays <= 90) {
    basePoints = cfg.tier90Days;
    tierLabel = '31–90 days';
  } else if (safeDays <= 180) {
    basePoints = cfg.tier180Days;
    tierLabel = '91–180 days';
  } else if (safeDays <= 365) {
    basePoints = cfg.tier365Days;
    tierLabel = '181–365 days';
  } else {
    const years = Math.ceil(safeDays / 365);
    basePoints = years * cfg.tier365Days;
    tierLabel = `${years} yr multi-year`;
  }

  const extraDevices = Math.max(0, safeDevices - 1);
  const extraDeviceCostEach =
    cfg.extraDevicePercent > 0 ? Math.max(1, Math.ceil((basePoints * cfg.extraDevicePercent) / 100)) : 0;
  const extraDevicePoints = extraDevices * extraDeviceCostEach;

  return {
    basePoints,
    extraDevices,
    extraDeviceCostEach,
    extraDevicePoints,
    totalPoints: basePoints + extraDevicePoints,
    tierLabel,
  };
}

export function getLicensePaidPoints(
  license: Pick<CustomerLicense, 'days' | 'max_devices' | 'points_cost'>,
  rawConfig?: Partial<PointsConfig> | null
): number {
  const recorded = typeof license.points_cost === 'number' && license.points_cost > 0 ? license.points_cost : 0;
  const currentEquivalent = calculateLicensePoints(license.days, license.max_devices, rawConfig).totalPoints;
  return Math.max(recorded, currentEquivalent);
}

export function calculateUpgradeDelta(
  existing: Pick<CustomerLicense, 'days' | 'max_devices' | 'points_cost'>,
  nextDays: number,
  nextMaxDevices: number,
  rawConfig?: Partial<PointsConfig> | null
): { prevPaid: number; nextCost: number; upgradeDelta: number; nextBreakdown: PointsBreakdown } {
  const prevPaid = getLicensePaidPoints(existing, rawConfig);
  const nextBreakdown = calculateLicensePoints(nextDays, nextMaxDevices, rawConfig);
  const nextCost = nextBreakdown.totalPoints;
  const upgradeDelta = Math.max(0, nextCost - prevPaid);
  return { prevPaid, nextCost, upgradeDelta, nextBreakdown };
}

export function formatPoints(value: number): string {
  return value === 1 ? '1 pt' : `${value} pts`;
}

export function validateResellerKeyFormat(raw: string): ValidationResult {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: 'Enter your reseller license key to sign in.' };
  }
  if (CUSTOMER_KEY_PATTERN.test(value) || value.toUpperCase().startsWith('CD-')) {
    return {
      ok: false,
      error:
        'That looks like a customer app key (CD-). Resellers must sign in with their separate RS- partner license key.',
    };
  }
  if (!RESELLER_KEY_PATTERN.test(value)) {
    return {
      ok: false,
      error: 'Reseller keys start with RS- followed by 32 characters. Check for extra spaces and try again.',
    };
  }
  return { ok: true };
}

export interface CustomerKeyDraft {
  label: string;
  maxDevices: number;
  days: number;
}

export function validateCustomerLicenseInput(
  input: CustomerKeyDraft,
  profile: ResellerProfile,
  options: {
    mode: 'create' | 'edit';
    activeDeviceCount?: number;
    pointsConfig?: Partial<PointsConfig> | null;
    existingLicense?: Pick<CustomerLicense, 'days' | 'max_devices' | 'points_cost'>;
  }
): ValidationResult {
  const label = input.label.trim();
  if (options.mode === 'create') {
    if (!label || label.length > 120) {
      return { ok: false, error: 'Enter a customer name or order label (1–120 characters).' };
    }
  }

  if (!Number.isInteger(input.maxDevices) || input.maxDevices < 1) {
    return { ok: false, error: 'Device limit must be a whole number of at least 1.' };
  }
  if (input.maxDevices > profile.maxDevicesPerKey) {
    return {
      ok: false,
      error: `Device limit exceeds your reseller cap of ${profile.maxDevicesPerKey} devices per key.`,
    };
  }
  if (
    options.mode === 'edit' &&
    typeof options.activeDeviceCount === 'number' &&
    input.maxDevices < options.activeDeviceCount
  ) {
    return {
      ok: false,
      error: `Remove active devices first (${options.activeDeviceCount} currently registered).`,
    };
  }

  if (!Number.isInteger(input.days) || input.days < 0) {
    return { ok: false, error: 'Duration must be 0 (Lifetime) or a positive whole number of days.' };
  }
  if (input.days === 0 && !profile.allowLifetime) {
    return {
      ok: false,
      error: 'Lifetime (0-day) keys are not enabled on your reseller license.',
    };
  }
  if (input.days > 0 && input.days > profile.maxDaysPerKey) {
    return {
      ok: false,
      error: `Duration exceeds your reseller maximum of ${profile.maxDaysPerKey} days per key.`,
    };
  }

  const pts = getResellerPoints(profile);
  if (options.mode === 'create') {
    const breakdown = calculateLicensePoints(input.days, input.maxDevices, options.pointsConfig);
    if (breakdown.totalPoints > pts.remaining) {
      return {
        ok: false,
        error: `Insufficient points. This license requires ${formatPoints(breakdown.totalPoints)}, and you have ${formatPoints(pts.remaining)} remaining.`,
      };
    }
  } else if (options.existingLicense) {
    const { upgradeDelta } = calculateUpgradeDelta(
      options.existingLicense,
      input.days,
      input.maxDevices,
      options.pointsConfig
    );
    if (upgradeDelta > pts.remaining) {
      return {
        ok: false,
        error: `Insufficient points for this upgrade. It requires +${formatPoints(upgradeDelta)}, and you have ${formatPoints(pts.remaining)} remaining.`,
      };
    }
  }

  return { ok: true };
}

export function getLicenseStatus(license: CustomerLicense, nowMs = Date.now()): LicenseStatus {
  if (!license.enabled) return 'disabled';
  if (license.expires_at && Date.parse(license.expires_at) <= nowMs) return 'expired';
  return 'active';
}

export function filterLicenses(
  licenses: CustomerLicense[],
  query: string,
  statusFilter: LicenseFilter,
  nowMs = Date.now()
): CustomerLicense[] {
  const needle = query.trim().toLowerCase();
  return licenses.filter((lic) => {
    const status = getLicenseStatus(lic, nowMs);
    if (statusFilter !== 'all' && status !== statusFilter) return false;
    if (!needle) return true;
    return `${lic.label} ${lic.id} ${lic.license_key || ''}`.toLowerCase().includes(needle);
  });
}

export interface DashboardMetrics {
  pointsRemaining: number;
  pointsTotal: number;
  pointsUsed: number;
  pointsUtilizationPct: number;
  creditsRemaining: number;
  creditsTotal: number;
  creditsUsed: number;
  creditUtilizationPct: number;
  totalIssued: number;
  activeLicenses: number;
  activeDevices: number;
  pendingResets: number;
  totalDownloads: number;
}

export function computeDashboardMetrics(data: ResellerDashboardData, nowMs = Date.now()): DashboardMetrics {
  const pts = getResellerPoints(data.reseller);
  const pointsUtilizationPct = pts.total > 0 ? Math.min(100, Math.round((pts.used / pts.total) * 100)) : 0;
  const activeLicenses = data.licenses.filter((lic) => getLicenseStatus(lic, nowMs) === 'active').length;
  const pendingResets = data.resetRequests.filter((req) => req.status === 'pending').length;
  const totalDownloads = data.licenses.reduce(
    (sum, lic) => sum + Math.max(0, Math.floor(Number(lic.download_count || 0))),
    0
  );

  return {
    pointsRemaining: pts.remaining,
    pointsTotal: pts.total,
    pointsUsed: pts.used,
    pointsUtilizationPct,
    creditsRemaining: pts.remaining,
    creditsTotal: pts.total,
    creditsUsed: pts.used,
    creditUtilizationPct: pointsUtilizationPct,
    totalIssued: data.licenses.length,
    activeLicenses,
    activeDevices: data.devices.length,
    pendingResets,
    totalDownloads,
  };
}

export function formatDateShort(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTimeShort(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDurationDays(days: number): string {
  if (days === 0) return 'Lifetime';
  return days === 1 ? '1 day' : `${days} days`;
}

export function formatDownloadCount(count: number | null | undefined): string {
  const safe = Math.max(0, Math.floor(Number(count || 0)));
  return `${safe.toLocaleString('en-US')} ${safe === 1 ? 'clip' : 'clips'}`;
}

export function formatTimeRemaining(
  license: Pick<CustomerLicense, 'days' | 'activated_at' | 'expires_at'>,
  nowMs = Date.now()
): string {
  const days = Number(license.days || 0);
  if (days === 0) return 'Lifetime';
  if (!license.activated_at && !license.expires_at) {
    return `${days === 1 ? '1 day' : `${days} days`} left (starts on activation)`;
  }
  if (!license.expires_at) return 'Lifetime';
  const expMs = Date.parse(license.expires_at);
  if (Number.isNaN(expMs)) return '—';
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalMins = Math.ceil(diffMs / 60000);
  const d = Math.floor(totalMins / 1440);
  const h = Math.floor((totalMins % 1440) / 60);
  const m = totalMins % 60;
  if (d >= 1) return h > 0 ? `${d}d ${h}h left` : `${d}d left`;
  if (h >= 1) return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
  return totalMins <= 1 ? '< 1m left' : `${totalMins}m left`;
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeExternalUrl(url: string, fallback = '#'): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function generateDemoCustomerKey(seq: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let seed = 7919 * (seq + 17);
  let suffix = '';
  for (let i = 0; i < 32; i++) {
    seed = (seed * 48271) % 2147483647;
    suffix += alphabet[seed % alphabet.length];
  }
  return `CD-${suffix}`;
}

export interface DemoStore {
  getDashboard(): ResellerDashboardData;
  createLicense(input: CustomerKeyDraft): {
    id: string;
    key: string;
    createdAt: string;
    pointsCharged: number;
    reseller: ResellerProfile;
  };
  editLicense(input: { id: string; enabled: boolean; maxDevices: number; days: number; message: string }): {
    pointsCharged: number;
    pointsCost: number;
    reseller: ResellerProfile;
  };
  regenerateLicenseKey(
    id: string,
    options?: { clearDevices?: boolean }
  ): {
    id: string;
    key: string;
    label: string;
    days: number;
    maxDevices: number;
    enabled: boolean;
    activatedAt: string | null;
    expiresAt: string | null;
    deviceCount: number;
    devicesCleared: boolean;
  };
  removeDevice(id: string, deviceId: string): void;
  resolveReset(requestId: string, decision: 'approved' | 'declined', note: string): void;
}

export function createDemoStore(nowMs = Date.now()): DemoStore {
  const isoOffset = (daysAgo: number): string => new Date(nowMs - daysAgo * 86400000).toISOString();
  const isoFuture = (daysAhead: number): string => new Date(nowMs + daysAhead * 86400000).toISOString();

  const pointsConfig: PointsConfig = { ...DEFAULT_POINTS_CONFIG };
  let seq = 1;

  const resellerId = 'RSL-8f12c9a0-4a1d-4c8b-9f12-77b6120a4411';
  const licenses: CustomerLicense[] = [
    {
      id: 'L-1001a2b3-4c5d-4e6f-8a9b-010203040501',
      label: 'Marcus Rivera · Pro 90d',
      license_key: generateDemoCustomerKey(101),
      max_devices: 2,
      days: 90,
      points_cost: calculateLicensePoints(90, 2, pointsConfig).totalPoints,
      created_at: isoOffset(12),
      activated_at: isoOffset(11),
      expires_at: isoFuture(79),
      enabled: 1,
      message: '',
      reseller_id: resellerId,
      download_count: 42,
      last_download_at: isoOffset(0.25),
    },
    {
      id: 'L-1002a2b3-4c5d-4e6f-8a9b-010203040502',
      label: 'Kira Tanaka · Annual Studio',
      license_key: generateDemoCustomerKey(102),
      max_devices: 3,
      days: 365,
      points_cost: calculateLicensePoints(365, 3, pointsConfig).totalPoints,
      created_at: isoOffset(20),
      activated_at: isoOffset(19),
      expires_at: isoFuture(346),
      enabled: 1,
      message: '',
      reseller_id: resellerId,
      download_count: 118,
      last_download_at: isoOffset(0.1),
    },
    {
      id: 'L-1003a2b3-4c5d-4e6f-8a9b-010203040503',
      label: 'Order #4821 · David Chen',
      license_key: generateDemoCustomerKey(103),
      max_devices: 1,
      days: 30,
      points_cost: calculateLicensePoints(30, 1, pointsConfig).totalPoints,
      created_at: isoOffset(3),
      activated_at: null,
      expires_at: null,
      enabled: 1,
      message: '',
      reseller_id: resellerId,
      download_count: 0,
      last_download_at: null,
    },
    {
      id: 'L-1004a2b3-4c5d-4e6f-8a9b-010203040504',
      label: 'Pulse Media Clips · Team',
      license_key: generateDemoCustomerKey(104),
      max_devices: 3,
      days: 180,
      points_cost: calculateLicensePoints(180, 3, pointsConfig).totalPoints,
      created_at: isoOffset(28),
      activated_at: isoOffset(27),
      expires_at: isoFuture(153),
      enabled: 1,
      message: '',
      reseller_id: resellerId,
      download_count: 64,
      last_download_at: isoOffset(0.5),
    },
    {
      id: 'L-1005a2b3-4c5d-4e6f-8a9b-010203040505',
      label: 'Order #4610 · Chargeback Hold',
      license_key: generateDemoCustomerKey(105),
      max_devices: 1,
      days: 30,
      points_cost: calculateLicensePoints(30, 1, pointsConfig).totalPoints,
      created_at: isoOffset(34),
      activated_at: isoOffset(33),
      expires_at: isoOffset(3),
      enabled: 0,
      message: 'Paused pending payment confirmation.',
      reseller_id: resellerId,
      download_count: 9,
      last_download_at: isoOffset(12),
    },
    {
      id: 'L-1006a2b3-4c5d-4e6f-8a9b-010203040506',
      label: 'Nadia Santos · Trial 7d',
      license_key: generateDemoCustomerKey(106),
      max_devices: 1,
      days: 7,
      points_cost: calculateLicensePoints(7, 1, pointsConfig).totalPoints,
      created_at: isoOffset(18),
      activated_at: isoOffset(17),
      expires_at: isoOffset(10),
      enabled: 1,
      message: '',
      reseller_id: resellerId,
      download_count: 14,
      last_download_at: isoOffset(11),
    },
  ];

  const initialUsed = licenses.reduce((sum, item) => sum + (item.points_cost || 0), 0);
  const initialTotal = 500;
  const initialRemaining = Math.max(0, initialTotal - initialUsed);

  const reseller: ResellerProfile = {
    id: resellerId,
    name: 'Northstar Creator Store',
    contact: 'ops@northstarclips.example',
    pointsTotal: initialTotal,
    pointsUsed: initialUsed,
    pointsRemaining: initialRemaining,
    creditsTotal: initialTotal,
    creditsUsed: initialUsed,
    creditsRemaining: initialRemaining,
    maxDaysPerKey: 365,
    allowLifetime: false,
    maxDevicesPerKey: 3,
    days: 365,
    createdAt: isoOffset(45),
    expiresAt: isoFuture(320),
    enabled: true,
    keyVersion: 2,
    message: '',
  };

  let devices: CustomerDevice[] = [
    {
      license_id: licenses[0].id,
      device_id: '7a4c9f812b3e4d5a6c7b8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f90',
      last_ip: '203.0.113.41',
      last_seen: isoOffset(0.2),
    },
    {
      license_id: licenses[0].id,
      device_id: '9b5d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c91',
      last_ip: '203.0.113.44',
      last_seen: isoOffset(1.4),
    },
    {
      license_id: licenses[1].id,
      device_id: '3c8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d82',
      last_ip: '198.51.100.18',
      last_seen: isoOffset(0.1),
    },
    {
      license_id: licenses[1].id,
      device_id: '4d9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e83',
      last_ip: '198.51.100.22',
      last_seen: isoOffset(2.1),
    },
    {
      license_id: licenses[3].id,
      device_id: '5e0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f84',
      last_ip: '192.0.2.91',
      last_seen: isoOffset(0.5),
    },
    {
      license_id: licenses[3].id,
      device_id: '6f1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a85',
      last_ip: '192.0.2.92',
      last_seen: isoOffset(3.0),
    },
  ];

  const resetRequests: ResetRequestRecord[] = [
    {
      id: 'R-9001a2b3-4c5d-4e6f-8a9b-010203040501',
      license_id: licenses[0].id,
      device_id: devices[0].device_id,
      reason: 'Replaced my desktop motherboard and freshly reinstalled Windows 11. Need my license slots cleared.',
      status: 'pending',
      admin_note: '',
      created_at: isoOffset(0.15),
      resolved_at: null,
      notified: 0,
    },
    {
      id: 'R-9002a2b3-4c5d-4e6f-8a9b-010203040502',
      license_id: licenses[1].id,
      device_id: devices[2].device_id,
      reason: 'Migrating from studio laptop to my main editing tower.',
      status: 'approved',
      admin_note: 'Approved — slots cleared for your new workstation.',
      created_at: isoOffset(6),
      resolved_at: isoOffset(5.8),
      notified: 1,
    },
  ];

  const site: SiteMeta = {
    brandName: 'Clip Downloader',
    releaseVersion: 'v2.0.1',
    downloadUrl: 'https://autodownloader-r2.digital-world-9896a4.workers.dev/Clip-Downloader-Setup.exe',
  };

  const syncBalance = (delta: number): void => {
    const nextUsed = (reseller.pointsUsed ?? reseller.creditsUsed) + delta;
    const nextRem = Math.max(0, (reseller.pointsTotal ?? reseller.creditsTotal) - nextUsed);
    reseller.pointsUsed = nextUsed;
    reseller.pointsRemaining = nextRem;
    reseller.creditsUsed = nextUsed;
    reseller.creditsRemaining = nextRem;
  };

  const cloneState = (): ResellerDashboardData => ({
    reseller: { ...reseller },
    pointsConfig: { ...pointsConfig },
    licenses: licenses.map((item) => ({ ...item })),
    devices: devices.map((item) => ({ ...item })),
    resetRequests: resetRequests.map((item) => ({ ...item })),
    site: { ...site },
  });

  return {
    getDashboard: () => cloneState(),
    createLicense(input) {
      const check = validateCustomerLicenseInput(input, reseller, { mode: 'create', pointsConfig });
      if (!check.ok) throw new Error(check.error || 'Invalid license settings.');
      const pointsCharged = calculateLicensePoints(input.days, input.maxDevices, pointsConfig).totalPoints;
      const nowIso = new Date().toISOString();
      const id = `L-demo${String(seq).padStart(4, '0')}-4c5d-4e6f-8a9b-0102030405${String(seq).padStart(2, '0')}`;
      const key = generateDemoCustomerKey(seq++);
      licenses.unshift({
        id,
        label: input.label.trim(),
        license_key: key,
        max_devices: input.maxDevices,
        days: input.days,
        points_cost: pointsCharged,
        created_at: nowIso,
        activated_at: null,
        expires_at: null,
        enabled: 1,
        message: '',
        reseller_id: reseller.id,
        download_count: 0,
        last_download_at: null,
      });
      syncBalance(pointsCharged);
      return { id, key, createdAt: nowIso, pointsCharged, reseller: { ...reseller } };
    },
    editLicense(input) {
      const lic = licenses.find((item) => item.id === input.id);
      if (!lic) throw new Error('Customer license not found.');
      const activeCount = devices.filter((d) => d.license_id === input.id).length;
      const check = validateCustomerLicenseInput(
        { label: lic.label, maxDevices: input.maxDevices, days: input.days },
        reseller,
        { mode: 'edit', activeDeviceCount: activeCount, pointsConfig, existingLicense: lic }
      );
      if (!check.ok) throw new Error(check.error || 'Invalid license settings.');
      const { prevPaid, upgradeDelta } = calculateUpgradeDelta(lic, input.days, input.maxDevices, pointsConfig);
      const nextPointsCost = prevPaid + upgradeDelta;
      lic.enabled = input.enabled ? 1 : 0;
      lic.max_devices = input.maxDevices;
      lic.days = input.days;
      lic.points_cost = nextPointsCost;
      lic.message = input.message.trim();
      lic.expires_at =
        lic.activated_at && input.days > 0
          ? new Date(Date.parse(lic.activated_at) + input.days * 86400000).toISOString()
          : null;
      if (upgradeDelta > 0) {
        syncBalance(upgradeDelta);
      }
      return { pointsCharged: upgradeDelta, pointsCost: nextPointsCost, reseller: { ...reseller } };
    },
    regenerateLicenseKey(id, options) {
      const lic = licenses.find((item) => item.id === id);
      if (!lic) throw new Error('Customer license not found.');
      let nextKey = generateDemoCustomerKey(200 + seq++);
      while (nextKey === lic.license_key) {
        nextKey = generateDemoCustomerKey(200 + seq++);
      }
      lic.license_key = nextKey;
      const clearDevices = options?.clearDevices === true;
      if (clearDevices) {
        devices = devices.filter((d) => d.license_id !== id);
      }
      const deviceCount = devices.filter((d) => d.license_id === id).length;
      return {
        id: lic.id,
        key: nextKey,
        label: lic.label,
        days: lic.days,
        maxDevices: lic.max_devices,
        enabled: !!lic.enabled,
        activatedAt: lic.activated_at,
        expiresAt: lic.expires_at,
        deviceCount,
        devicesCleared: clearDevices,
      };
    },
    removeDevice(id, deviceId) {
      devices = devices.filter((d) => !(d.license_id === id && d.device_id === deviceId));
    },
    resolveReset(requestId, decision, note) {
      const req = resetRequests.find((item) => item.id === requestId);
      if (!req) throw new Error('Reset request not found.');
      if (req.status !== 'pending') throw new Error('This reset request has already been resolved.');
      req.status = decision;
      req.admin_note = note.trim();
      req.resolved_at = new Date().toISOString();
      req.notified = 0;
      if (decision === 'approved') {
        devices = devices.filter((d) => d.license_id !== req.license_id);
      }
    },
  };
}

export const DEFAULT_MAIN_SITE_URL = 'https://clip-downloader.digital-world-9896a4.workers.dev';
export const DEFAULT_LICENSE_API_BASE = 'https://autodownloader-license.digital-world-9896a4.workers.dev';

function normalizeConfiguredUrl(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed.replace(/\/+$/, '');
    }
  } catch {
    // Ignore malformed URL
  }
  return null;
}

function normalizeConfiguredOrigin(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed URL
  }
  return null;
}

/**
 * Resolves the main Clip Downloader website link from explicit VITE_MAIN_SITE_URL,
 * local preview, workers.dev, or sibling custom domain (reseller.domain.com -> https://domain.com).
 */
export function resolveMainSiteUrl(options: {
  hostname: string;
  pathname?: string;
  configuredUrl?: string | null;
}): string {
  const explicit = normalizeConfiguredUrl(options.configuredUrl);
  if (explicit) return explicit;

  const host = (options.hostname || '').trim().toLowerCase();
  const path = options.pathname || '';
  if (host === 'localhost' || host === '127.0.0.1' || path.startsWith('/reseller')) {
    return '/';
  }
  if (!host || host.endsWith('.workers.dev') || host.endsWith('.run.app')) {
    return DEFAULT_MAIN_SITE_URL;
  }
  if (host.startsWith('reseller.') && host.length > 'reseller.'.length) {
    return `https://${host.slice('reseller.'.length)}`;
  }
  if (host.startsWith('partners.') && host.length > 'partners.'.length) {
    return `https://${host.slice('partners.'.length)}`;
  }
  return DEFAULT_MAIN_SITE_URL;
}

/**
 * Resolves the licensing API origin for the Reseller Portal.
 * Prefers VITE_LICENSE_API_BASE, auto-detects https://admin.<domain> when served on
 * reseller.<domain> or partners.<domain>, and falls back to the production licensing worker.
 */
export function resolveResellerApiBase(options: {
  hostname: string;
  configuredApiBase?: string | null;
}): string {
  const explicit = normalizeConfiguredOrigin(options.configuredApiBase);
  if (explicit) return explicit;

  const host = (options.hostname || '').trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.workers.dev') ||
    host.endsWith('.run.app')
  ) {
    return DEFAULT_LICENSE_API_BASE;
  }
  if (host.startsWith('reseller.') && host.length > 'reseller.'.length) {
    return `https://admin.${host.slice('reseller.'.length)}`;
  }
  if (host.startsWith('partners.') && host.length > 'partners.'.length) {
    return `https://admin.${host.slice('partners.'.length)}`;
  }
  return DEFAULT_LICENSE_API_BASE;
}

export function buildCustomerKeyMessage(
  input: {
    brandName: string;
    key: string;
    days: number;
    maxDevices: number;
    activatedAt?: string | null;
    expiresAt?: string | null;
    downloadUrl?: string;
    isRegenerated?: boolean;
    devicesCleared?: boolean;
  },
  nowMs = Date.now()
): string {
  const remaining = formatTimeRemaining(
    {
      days: input.days,
      activated_at: input.activatedAt ?? null,
      expires_at: input.expiresAt ?? null,
    },
    nowMs
  );
  const expiresSuffix = input.expiresAt ? ` (expires ${formatDateShort(input.expiresAt, '')})` : '';
  const safeDownload = input.downloadUrl ? sanitizeExternalUrl(input.downloadUrl, '') : '';
  const lines = [
    input.isRegenerated
      ? `Here is your replacement ${input.brandName} license key (your previous key has been deactivated):`
      : `Thank you for ordering ${input.brandName}!`,
    `License Key: ${input.key}`,
    `Plan: ${formatDurationDays(input.days)} · ${input.maxDevices} ${input.maxDevices === 1 ? 'device' : 'devices'}`,
    input.isRegenerated || input.activatedAt
      ? `Time Remaining: ${remaining}${expiresSuffix}`
      : '',
    input.devicesCleared ? 'Device Slots: Cleared and ready to activate on your PC' : '',
    safeDownload ? `Windows Installer: ${safeDownload}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}


