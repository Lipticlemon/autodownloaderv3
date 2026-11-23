import {
  createDemoStore,
  normalizePointsConfig,
  parseSavedResellerSession,
  resolveResellerApiBase,
  SAVED_RESELLER_SESSION_KEY,
  serializeSavedResellerSession,
  type CustomerKeyDraft,
  type DemoStore,
  type PointsConfig,
  type ResellerDashboardData,
  type ResellerProfile,
  type SavedResellerSession,
  type SiteMeta,
} from './resellerLogic';

function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_LICENSE_API_BASE as string | undefined)?.trim();
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  return resolveResellerApiBase({ hostname, configuredApiBase: configured });
}

let memoryToken = '';
let demoStore: DemoStore | null = null;

function readStorageRaw(): string | null {
  try {
    return window.localStorage.getItem(SAVED_RESELLER_SESSION_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(value: string): void {
  try {
    window.localStorage.setItem(SAVED_RESELLER_SESSION_KEY, value);
  } catch {
    // Ignore storage quota or private-mode restrictions; session still works in memory.
  }
}

export function forgetSavedSession(): void {
  try {
    window.localStorage.removeItem(SAVED_RESELLER_SESSION_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export function getSavedSessionPreview(): SavedResellerSession | null {
  const raw = readStorageRaw();
  if (!raw) return null;
  const parsed = parseSavedResellerSession(raw);
  if (!parsed) {
    forgetSavedSession();
    return null;
  }
  return parsed;
}

function resolveSessionExpiresAt(token: string, serverExpiresAt?: string, remember = false): string {
  if (serverExpiresAt && !Number.isNaN(Date.parse(serverExpiresAt))) {
    return new Date(Date.parse(serverExpiresAt)).toISOString();
  }
  const parts = token.split('.');
  if (parts.length === 5 && /^\d{13}$/.test(parts[2])) {
    return new Date(Number(parts[2])).toISOString();
  }
  const fallbackMs = remember ? 30 * 86400 * 1000 : 8 * 3600 * 1000;
  return new Date(Date.now() + fallbackMs).toISOString();
}

export class SessionExpiredError extends Error {
  constructor(message = 'Your reseller session expired. Sign in again with your RS- key.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

export function isAuthenticated(): boolean {
  return Boolean(memoryToken) || demoStore !== null;
}

export function isDemoMode(): boolean {
  return demoStore !== null;
}

export function signOutSession(): void {
  memoryToken = '';
  demoStore = null;
  forgetSavedSession();
}

export function enterDemoSession(): ResellerDashboardData {
  memoryToken = '';
  demoStore = createDemoStore();
  return demoStore.getDashboard();
}

async function apiPost<T>(path: string, body: Record<string, unknown>, requireAuth = true): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (requireAuth) {
    if (!memoryToken) {
      throw new SessionExpiredError();
    }
    headers.authorization = `Bearer ${memoryToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`${resolveApiBase()}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Unable to reach the licensing service. Check your connection and try again.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error('The licensing server returned an unexpected response. Try again.');
  }

  if (!response.ok) {
    const message = typeof parsed.error === 'string' ? parsed.error : 'Request failed. Please try again.';
    if (response.status === 401 && requireAuth) {
      memoryToken = '';
      forgetSavedSession();
      throw new SessionExpiredError(message);
    }
    throw new Error(message);
  }

  return parsed as T;
}

export async function loginWithResellerKey(
  key: string,
  remember = false
): Promise<{ reseller: ResellerProfile; pointsConfig: PointsConfig; site: SiteMeta }> {
  demoStore = null;
  const result = await apiPost<{
    token: string;
    expiresAt?: string;
    remember?: boolean;
    reseller: ResellerProfile;
    pointsConfig?: PointsConfig;
    site: SiteMeta;
  }>('/api/reseller/login', { key: key.trim(), remember: Boolean(remember) }, false);
  memoryToken = result.token;

  if (remember) {
    try {
      const serialized = serializeSavedResellerSession({
        token: result.token,
        expiresAt: resolveSessionExpiresAt(result.token, result.expiresAt, true),
        resellerName: result.reseller.name || '',
        savedAt: new Date().toISOString(),
      });
      writeStorageRaw(serialized);
    } catch {
      // Never block sign-in if saved-session serialization fails.
    }
  } else {
    forgetSavedSession();
  }

  return {
    reseller: result.reseller,
    pointsConfig: normalizePointsConfig(result.pointsConfig),
    site: result.site,
  };
}

export async function restoreSavedSession(): Promise<ResellerDashboardData | null> {
  const saved = getSavedSessionPreview();
  if (!saved) return null;
  demoStore = null;
  memoryToken = saved.token;
  try {
    const dashboard = await fetchResellerDashboard();
    // Refresh saved partner display name in case the admin renamed the reseller.
    try {
      writeStorageRaw(
        serializeSavedResellerSession({
          ...saved,
          resellerName: dashboard.reseller.name || saved.resellerName,
        })
      );
    } catch {
      // Ignore storage write failure.
    }
    return dashboard;
  } catch (err) {
    memoryToken = '';
    if (err instanceof SessionExpiredError) {
      forgetSavedSession();
    }
    throw err;
  }
}

export async function fetchResellerDashboard(): Promise<ResellerDashboardData> {
  if (demoStore) {
    return demoStore.getDashboard();
  }
  const result = await apiPost<ResellerDashboardData>('/api/reseller/dashboard', {}, true);
  return {
    ...result,
    pointsConfig: normalizePointsConfig(result.pointsConfig),
  };
}

export async function createCustomerLicense(
  input: CustomerKeyDraft
): Promise<{ id: string; key: string; createdAt: string; pointsCharged: number; reseller: ResellerProfile }> {
  if (demoStore) {
    return demoStore.createLicense(input);
  }
  return apiPost('/api/reseller/create-license', {
    label: input.label.trim(),
    maxDevices: input.maxDevices,
    days: input.days,
  });
}

export async function editCustomerLicense(input: {
  id: string;
  enabled: boolean;
  maxDevices: number;
  days: number;
  message: string;
}): Promise<{ pointsCharged: number; pointsCost: number; reseller?: ResellerProfile }> {
  if (demoStore) {
    return demoStore.editLicense(input);
  }
  const res = await apiPost<{ pointsCharged?: number; pointsCost?: number; reseller?: ResellerProfile }>(
    '/api/reseller/edit-license',
    input
  );
  return {
    pointsCharged: typeof res.pointsCharged === 'number' ? res.pointsCharged : 0,
    pointsCost: typeof res.pointsCost === 'number' ? res.pointsCost : 0,
    reseller: res.reseller,
  };
}

export async function regenerateCustomerLicenseKey(
  id: string,
  options?: { clearDevices?: boolean }
): Promise<{
  id: string;
  key: string;
  label: string;
  days: number;
  maxDevices: number;
  enabled?: boolean;
  activatedAt: string | null;
  expiresAt: string | null;
  deviceCount?: number;
  devicesCleared?: boolean;
}> {
  const clearDevices = options?.clearDevices === true;
  if (demoStore) {
    return demoStore.regenerateLicenseKey(id, { clearDevices });
  }
  return apiPost('/api/reseller/regenerate-key', { id, clearDevices });
}

export async function removeCustomerDevice(id: string, deviceId: string): Promise<void> {
  if (demoStore) {
    demoStore.removeDevice(id, deviceId);
    return;
  }
  await apiPost('/api/reseller/remove-device', { id, deviceId });
}

export async function resolveCustomerReset(
  requestId: string,
  decision: 'approved' | 'declined',
  note: string
): Promise<void> {
  if (demoStore) {
    demoStore.resolveReset(requestId, decision, note);
    return;
  }
  await apiPost('/api/reseller/resolve-reset', { requestId, decision, note });
}
