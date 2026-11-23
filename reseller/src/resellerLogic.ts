export interface ResellerProfile {
  id: string;
  name: string;
  contact: string;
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
  max_devices: number;
  days: number;
  created_at: string;
  activated_at: string | null;
  expires_at: string | null;
  enabled: number | boolean;
  message: string;
  reseller_id?: string | null;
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
  options: { mode: 'create' | 'edit'; activeDeviceCount?: number }
): ValidationResult {
  const label = input.label.trim();
  if (options.mode === 'create') {
    if (profile.creditsRemaining <= 0) {
      return {
        ok: false,
        error: 'You have 0 customer key credits remaining. Contact your administrator to top up your quota.',
      };
    }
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
    return `${lic.label} ${lic.id}`.toLowerCase().includes(needle);
  });
}

export interface DashboardMetrics {
  creditsRemaining: number;
  creditsTotal: number;
  creditsUsed: number;
  creditUtilizationPct: number;
  totalIssued: number;
  activeLicenses: number;
  activeDevices: number;
  pendingResets: number;
}

export function computeDashboardMetrics(data: ResellerDashboardData, nowMs = Date.now()): DashboardMetrics {
  const creditsTotal = Math.max(0, data.reseller.creditsTotal);
  const creditsUsed = Math.max(0, data.reseller.creditsUsed);
  const creditsRemaining = Math.max(0, data.reseller.creditsRemaining);
  const creditUtilizationPct =
    creditsTotal > 0 ? Math.min(100, Math.round((creditsUsed / creditsTotal) * 100)) : 0;
  const activeLicenses = data.licenses.filter((lic) => getLicenseStatus(lic, nowMs) === 'active').length;
  const pendingResets = data.resetRequests.filter((req) => req.status === 'pending').length;

  return {
    creditsRemaining,
    creditsTotal,
    creditsUsed,
    creditUtilizationPct,
    totalIssued: data.licenses.length,
    activeLicenses,
    activeDevices: data.devices.length,
    pendingResets,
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
  createLicense(input: CustomerKeyDraft): { id: string; key: string; createdAt: string; reseller: ResellerProfile };
  editLicense(input: { id: string; enabled: boolean; maxDevices: number; days: number; message: string }): void;
  removeDevice(id: string, deviceId: string): void;
  resolveReset(requestId: string, decision: 'approved' | 'declined', note: string): void;
}

export function createDemoStore(nowMs = Date.now()): DemoStore {
  const isoOffset = (daysAgo: number): string => new Date(nowMs - daysAgo * 86400000).toISOString();
  const isoFuture = (daysAhead: number): string => new Date(nowMs + daysAhead * 86400000).toISOString();

  let seq = 1;
  const reseller: ResellerProfile = {
    id: 'RSL-8f12c9a0-4a1d-4c8b-9f12-77b6120a4411',
    name: 'Northstar Creator Store',
    contact: 'ops@northstarclips.example',
    creditsTotal: 25,
    creditsUsed: 6,
    creditsRemaining: 19,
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

  const licenses: CustomerLicense[] = [
    {
      id: 'L-1001a2b3-4c5d-4e6f-8a9b-010203040501',
      label: 'Marcus Rivera · Pro 90d',
      max_devices: 2,
      days: 90,
      created_at: isoOffset(12),
      activated_at: isoOffset(11),
      expires_at: isoFuture(79),
      enabled: 1,
      message: '',
      reseller_id: reseller.id,
    },
    {
      id: 'L-1002a2b3-4c5d-4e6f-8a9b-010203040502',
      label: 'Kira Tanaka · Annual Studio',
      max_devices: 3,
      days: 365,
      created_at: isoOffset(20),
      activated_at: isoOffset(19),
      expires_at: isoFuture(346),
      enabled: 1,
      message: '',
      reseller_id: reseller.id,
    },
    {
      id: 'L-1003a2b3-4c5d-4e6f-8a9b-010203040503',
      label: 'Order #4821 · David Chen',
      max_devices: 1,
      days: 30,
      created_at: isoOffset(3),
      activated_at: null,
      expires_at: null,
      enabled: 1,
      message: '',
      reseller_id: reseller.id,
    },
    {
      id: 'L-1004a2b3-4c5d-4e6f-8a9b-010203040504',
      label: 'Pulse Media Clips · Team',
      max_devices: 3,
      days: 180,
      created_at: isoOffset(28),
      activated_at: isoOffset(27),
      expires_at: isoFuture(153),
      enabled: 1,
      message: '',
      reseller_id: reseller.id,
    },
    {
      id: 'L-1005a2b3-4c5d-4e6f-8a9b-010203040505',
      label: 'Order #4610 · Chargeback Hold',
      max_devices: 1,
      days: 30,
      created_at: isoOffset(34),
      activated_at: isoOffset(33),
      expires_at: isoOffset(3),
      enabled: 0,
      message: 'Paused pending payment confirmation.',
      reseller_id: reseller.id,
    },
    {
      id: 'L-1006a2b3-4c5d-4e6f-8a9b-010203040506',
      label: 'Nadia Santos · Trial 7d',
      max_devices: 1,
      days: 7,
      created_at: isoOffset(18),
      activated_at: isoOffset(17),
      expires_at: isoOffset(10),
      enabled: 1,
      message: '',
      reseller_id: reseller.id,
    },
  ];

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

  const cloneState = (): ResellerDashboardData => ({
    reseller: { ...reseller },
    licenses: licenses.map((item) => ({ ...item })),
    devices: devices.map((item) => ({ ...item })),
    resetRequests: resetRequests.map((item) => ({ ...item })),
    site: { ...site },
  });

  return {
    getDashboard: () => cloneState(),
    createLicense(input) {
      const check = validateCustomerLicenseInput(input, reseller, { mode: 'create' });
      if (!check.ok) throw new Error(check.error || 'Invalid license settings.');
      const nowIso = new Date().toISOString();
      const id = `L-demo${String(seq).padStart(4, '0')}-4c5d-4e6f-8a9b-0102030405${String(seq).padStart(2, '0')}`;
      const key = generateDemoCustomerKey(seq++);
      licenses.unshift({
        id,
        label: input.label.trim(),
        max_devices: input.maxDevices,
        days: input.days,
        created_at: nowIso,
        activated_at: null,
        expires_at: null,
        enabled: 1,
        message: '',
        reseller_id: reseller.id,
      });
      reseller.creditsUsed += 1;
      reseller.creditsRemaining = Math.max(0, reseller.creditsTotal - reseller.creditsUsed);
      return { id, key, createdAt: nowIso, reseller: { ...reseller } };
    },
    editLicense(input) {
      const lic = licenses.find((item) => item.id === input.id);
      if (!lic) throw new Error('Customer license not found.');
      const activeCount = devices.filter((d) => d.license_id === input.id).length;
      const check = validateCustomerLicenseInput(
        { label: lic.label, maxDevices: input.maxDevices, days: input.days },
        reseller,
        { mode: 'edit', activeDeviceCount: activeCount }
      );
      if (!check.ok) throw new Error(check.error || 'Invalid license settings.');
      lic.enabled = input.enabled ? 1 : 0;
      lic.max_devices = input.maxDevices;
      lic.days = input.days;
      lic.message = input.message.trim();
      lic.expires_at =
        lic.activated_at && input.days > 0
          ? new Date(Date.parse(lic.activated_at) + input.days * 86400000).toISOString()
          : null;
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
