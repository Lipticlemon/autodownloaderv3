import {
  createDemoStore,
  normalizePointsConfig,
  type CustomerKeyDraft,
  type DemoStore,
  type PointsConfig,
  type ResellerDashboardData,
  type ResellerProfile,
  type SiteMeta,
} from './resellerLogic';

const DEFAULT_API_BASE = 'https://autodownloader-license.digital-world-9896a4.workers.dev';

function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_LICENSE_API_BASE as string | undefined)?.trim();
  return (configured || DEFAULT_API_BASE).replace(/\/+$/, '');
}

// Keep reseller Bearer token strictly in memory — never persist credentials in localStorage/sessionStorage.
let memoryToken = '';
let demoStore: DemoStore | null = null;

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
      throw new SessionExpiredError(message);
    }
    throw new Error(message);
  }

  return parsed as T;
}

export async function loginWithResellerKey(
  key: string
): Promise<{ reseller: ResellerProfile; pointsConfig: PointsConfig; site: SiteMeta }> {
  demoStore = null;
  const result = await apiPost<{
    token: string;
    reseller: ResellerProfile;
    pointsConfig?: PointsConfig;
    site: SiteMeta;
  }>('/api/reseller/login', { key: key.trim() }, false);
  memoryToken = result.token;
  return {
    reseller: result.reseller,
    pointsConfig: normalizePointsConfig(result.pointsConfig),
    site: result.site,
  };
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
