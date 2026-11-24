import {
  calculateLicensePoints,
  calculateUpgradeDelta,
  computeDashboardMetrics,
  escapeHtml,
  filterLicenses,
  formatDateShort,
  formatDateTimeShort,
  formatDownloadCount,
  formatDurationDays,
  formatPoints,
  formatTimeRemaining,
  getLicensePaidPoints,
  getLicenseStatus,
  getResellerPoints,
  normalizePointsConfig,
  sanitizeExternalUrl,
  type CustomerLicense,
  type LicenseFilter,
  type PointsConfig,
  type ResellerDashboardData,
  type ResellerProfile,
} from '../resellerLogic';
import { renderBrandGlyph } from './SignInView';

export type ResellerTab = 'keys' | 'resets' | 'license';

export interface NewlyIssuedKey {
  id: string;
  key: string;
  label: string;
  days: number;
  maxDevices: number;
  pointsCharged: number;
  kind?: 'created' | 'regenerated';
  activatedAt?: string | null;
  expiresAt?: string | null;
  deviceCount?: number;
  devicesCleared?: boolean;
}

export interface DashboardViewProps {
  data: ResellerDashboardData;
  activeTab: ResellerTab;
  demoMode: boolean;
  loading: boolean;
  mobileNavOpen: boolean;
  createOpen: boolean;
  createForm: {
    label: string;
    days: string;
    maxDevices: string;
  };
  createError: string;
  creating: boolean;
  newlyIssued: NewlyIssuedKey | null;
  searchQuery: string;
  statusFilter: LicenseFilter;
  expandedLicenseIds: Set<string>;
  savingLicenseId: string | null;
  confirmRegenerateId: string | null;
  confirmRegenerateClearDevices: boolean;
  regeneratingLicenseId: string | null;
  lastRegeneratedId: string | null;
  resolvingResetId: string | null;
  toast: { message: string; isError: boolean } | null;
}

const TAB_LABELS: Record<ResellerTab, string> = {
  keys: 'Customer Keys',
  resets: 'Reset Requests',
  license: 'Partner License',
};

export interface CreatePointsPreviewState {
  html: string;
  submitLabel: string;
  canSubmit: boolean;
  totalPoints: number;
}

export function buildCreatePointsPreview(
  daysRaw: string,
  devicesRaw: string,
  profile: ResellerProfile,
  rawConfig?: Partial<PointsConfig> | null
): CreatePointsPreviewState {
  const cfg = normalizePointsConfig(rawConfig);
  const pts = getResellerPoints(profile);
  const days = Number(daysRaw);
  const maxDevices = Number(devicesRaw);

  const validDays =
    daysRaw.trim() !== '' &&
    Number.isInteger(days) &&
    days >= 0 &&
    (days > 0 || profile.allowLifetime) &&
    days <= profile.maxDaysPerKey;
  const validDevices =
    devicesRaw.trim() !== '' && Number.isInteger(maxDevices) && maxDevices >= 1 && maxDevices <= profile.maxDevicesPerKey;

  if (!validDays || !validDevices) {
    return {
      html: `
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9DA6BC]">
          <span>Enter a valid duration (${profile.allowLifetime ? '0 or ' : ''}1–${profile.maxDaysPerKey} days) and device limit (1–${profile.maxDevicesPerKey}) to calculate points.</span>
          <span class="font-mono text-[#CBD2E4] tabular-nums">Available: ${formatPoints(pts.remaining)}</span>
        </div>
      `,
      submitLabel: 'Generate CD- key',
      canSubmit: false,
      totalPoints: 0,
    };
  }

  const breakdown = calculateLicensePoints(days, maxDevices, cfg);
  const projected = pts.remaining - breakdown.totalPoints;
  const insufficient = projected < 0;
  const shortfall = Math.abs(projected);

  const extraDetail =
    breakdown.extraDevices > 0
      ? ` + ${breakdown.extraDevices} extra ${breakdown.extraDevices === 1 ? 'PC' : 'PCs'} (${cfg.extraDevicePercent}%): <strong class="font-mono text-white">+${formatPoints(breakdown.extraDevicePoints)}</strong>`
      : '';

  const html = `
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between tabular-nums">
      <div class="text-xs text-[#A7B1C7]">
        <span class="font-medium text-[#DCE2F0]">Points breakdown:</span>
        Base (${escapeHtml(breakdown.tierLabel)}): <strong class="font-mono text-white">${formatPoints(breakdown.basePoints)}</strong>${extraDetail}
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span class="font-mono font-semibold ${insufficient ? 'text-rose-300' : 'text-emerald-300'}">
          Total: ${formatPoints(breakdown.totalPoints)}
        </span>
        <span class="text-[#59627A]" aria-hidden="true">·</span>
        ${
          insufficient
            ? `<span class="font-mono text-rose-300">Insufficient (${formatPoints(pts.remaining)} left · need ${formatPoints(shortfall)} more)</span>`
            : `<span class="font-mono text-[#CBD2E4]">Balance: ${pts.remaining} → <strong class="text-white">${projected} pts</strong></span>`
        }
      </div>
    </div>
  `;

  return {
    html,
    submitLabel: insufficient
      ? `Insufficient points (${formatPoints(breakdown.totalPoints)})`
      : `Generate CD- key · ${formatPoints(breakdown.totalPoints)}`,
    canSubmit: !insufficient,
    totalPoints: breakdown.totalPoints,
  };
}

export interface EditUpgradePreviewState {
  html: string;
  submitLabel: string;
  canSubmit: boolean;
}

export function buildEditUpgradePreview(
  lic: CustomerLicense,
  nextDaysRaw: string,
  nextDevicesRaw: string,
  profile: ResellerProfile,
  rawConfig?: Partial<PointsConfig> | null
): EditUpgradePreviewState {
  const cfg = normalizePointsConfig(rawConfig);
  const pts = getResellerPoints(profile);
  const nextDays = Number(nextDaysRaw);
  const nextDevices = Number(nextDevicesRaw);

  const validDays =
    nextDaysRaw.trim() !== '' &&
    Number.isInteger(nextDays) &&
    nextDays >= 0 &&
    (nextDays > 0 || profile.allowLifetime) &&
    nextDays <= profile.maxDaysPerKey;
  const validDevices =
    nextDevicesRaw.trim() !== '' &&
    Number.isInteger(nextDevices) &&
    nextDevices >= 1 &&
    nextDevices <= profile.maxDevicesPerKey;

  if (!validDays || !validDevices) {
    return {
      html: `<span class="text-xs text-[#8E98B0]">Enter valid duration and device values within your partner limits.</span>`,
      submitLabel: 'Save changes',
      canSubmit: true,
    };
  }

  const { prevPaid, nextCost, upgradeDelta } = calculateUpgradeDelta(lic, nextDays, nextDevices, cfg);
  if (upgradeDelta <= 0) {
    return {
      html: `
        <span class="text-xs text-[#9DA6BC] tabular-nums">
          License paid value: <strong class="font-mono text-[#DCE2F0]">${formatPoints(prevPaid)}</strong> ·
          <span class="text-emerald-300">No extra points charged</span>
        </span>
      `,
      submitLabel: 'Save changes',
      canSubmit: true,
    };
  }

  const projected = pts.remaining - upgradeDelta;
  const insufficient = projected < 0;

  if (insufficient) {
    return {
      html: `
        <span class="text-xs text-rose-300 tabular-nums">
          Upgrade cost: <strong class="font-mono">+${formatPoints(upgradeDelta)}</strong> (${prevPaid} → ${nextCost} pts) ·
          Insufficient balance (${formatPoints(pts.remaining)} remaining)
        </span>
      `,
      submitLabel: `Need +${formatPoints(upgradeDelta)}`,
      canSubmit: false,
    };
  }

  return {
    html: `
      <span class="text-xs text-amber-200 tabular-nums">
        Upgrade cost: <strong class="font-mono">+${formatPoints(upgradeDelta)}</strong> (${prevPaid} → ${nextCost} pts) ·
        Balance: <span class="font-mono">${pts.remaining} → ${projected} pts</span>
      </span>
    `,
    submitLabel: `Save & charge +${formatPoints(upgradeDelta)}`,
    canSubmit: true,
  };
}

function renderStatusDot(status: 'active' | 'disabled' | 'expired' | 'pending' | 'approved' | 'declined'): string {
  const styles: Record<string, { dot: string; text: string; label: string }> = {
    active: { dot: 'bg-emerald-400', text: 'text-emerald-300', label: 'Active' },
    approved: { dot: 'bg-emerald-400', text: 'text-emerald-300', label: 'Approved' },
    disabled: { dot: 'bg-rose-400', text: 'text-rose-300', label: 'Disabled' },
    declined: { dot: 'bg-rose-400', text: 'text-rose-300', label: 'Declined' },
    expired: { dot: 'bg-amber-400', text: 'text-amber-300', label: 'Expired' },
    pending: { dot: 'bg-amber-400', text: 'text-amber-300', label: 'Pending' },
  };
  const item = styles[status];
  return `
    <span class="inline-flex items-center gap-1.5 text-xs font-medium ${item.text} whitespace-nowrap">
      <span class="h-1.5 w-1.5 rounded-full ${item.dot}" aria-hidden="true"></span>
      <span>${item.label}</span>
    </span>
  `;
}

function renderSidebarNav(props: DashboardViewProps, pendingResets: number, totalKeys: number): string {
  const pts = getResellerPoints(props.data.reseller);
  const pct = pts.total > 0 ? Math.min(100, Math.round((pts.used / pts.total) * 100)) : 0;

  const navItems: Array<{ id: ResellerTab; label: string; meta: string }> = [
    { id: 'keys', label: 'Customer Keys', meta: String(totalKeys) },
    { id: 'resets', label: 'Reset Requests', meta: pendingResets > 0 ? `${pendingResets} pending` : '0' },
    { id: 'license', label: 'Partner License', meta: `${pts.remaining} pts` },
  ];

  return `
    <nav aria-label="Reseller portal sections" class="flex-1 px-3 py-4 space-y-1">
      ${navItems
        .map((item) => {
          const active = props.activeTab === item.id;
          return `
            <button
              type="button"
              data-nav-tab="${item.id}"
              aria-current="${active ? 'page' : 'false'}"
              class="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-emerald-500/12 text-white border border-emerald-500/25'
                  : 'text-[#9DA6BC] hover:bg-white/[0.04] hover:text-white border border-transparent'
              }"
            >
              <span>${item.label}</span>
              <span class="font-mono text-[11px] tabular-nums ${
                item.id === 'resets' && pendingResets > 0
                  ? 'text-amber-300'
                  : active
                    ? 'text-emerald-300'
                    : 'text-[#737D96]'
              }">${escapeHtml(item.meta)}</span>
            </button>
          `;
        })
        .join('')}
    </nav>

    <div class="border-t border-white/8 p-4">
      <div class="text-xs font-semibold text-white truncate">${escapeHtml(props.data.reseller.name)}</div>
      <div class="mt-0.5 text-[11px] font-mono text-[#7F89A1] truncate">
        ${escapeHtml(props.data.reseller.contact || props.data.reseller.id)}
      </div>
      <div class="mt-3">
        <div class="flex items-center justify-between text-[11px] text-[#9DA6BC] tabular-nums">
          <span>Points spent</span>
          <span class="font-mono text-[#E2E8F0]">${pts.used}/${pts.total} pts</span>
        </div>
        <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
          <div class="h-full rounded-full bg-emerald-400" style="width: ${pct}%"></div>
        </div>
      </div>
    </div>
  `;
}

function renderNewlyIssuedBanner(issued: NewlyIssuedKey): string {
  const isRegen = issued.kind === 'regenerated';
  const remainingText = formatTimeRemaining({
    days: issued.days,
    activated_at: issued.activatedAt ?? null,
    expires_at: issued.expiresAt ?? null,
  });
  return `
    <section
      id="newly-issued-banner"
      aria-labelledby="newly-issued-title"
      class="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.08] p-4 sm:p-5"
    >
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 id="newly-issued-title" class="text-sm font-semibold text-white">
              ${isRegen ? 'Customer license key regenerated' : 'New customer license key generated'}
            </h2>
            <span class="text-xs text-emerald-300 font-mono tabular-nums">
              ${
                isRegen
                  ? `${escapeHtml(issued.label)} · ${escapeHtml(remainingText)} preserved · ${
                      issued.devicesCleared
                        ? `Devices cleared (0/${issued.maxDevices})`
                        : `Devices kept (${issued.deviceCount ?? 0}/${issued.maxDevices})`
                    } · 0 pts charged`
                  : `${escapeHtml(issued.label)} · ${escapeHtml(formatDurationDays(issued.days))} · ${issued.maxDevices} ${issued.maxDevices === 1 ? 'device' : 'devices'} · ${formatPoints(issued.pointsCharged)} deducted`
              }
            </span>
          </div>
          <p class="mt-1 text-xs text-[#B7D7CB]">
            ${
              isRegen
                ? `Old key invalidated immediately. Prior license details (${escapeHtml(formatDurationDays(issued.days))}, ${escapeHtml(remainingText)}, saved app settings) were preserved — copy this replacement key now or anytime from the list below.`
                : 'Copy this key now or anytime later from your customer license list below.'
            }
          </p>
          <code
            id="newly-issued-key-code"
            class="mt-2.5 block rounded-lg border border-emerald-500/25 bg-[#09120F] px-3 py-2 font-mono text-sm font-semibold text-emerald-200 break-all select-all"
          >${escapeHtml(issued.key)}</code>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button
            id="copy-issued-key"
            type="button"
            class="min-h-[40px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 cursor-pointer whitespace-nowrap"
          >
            Copy CD- key
          </button>
          <button
            id="copy-delivery-note"
            type="button"
            class="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap"
          >
            ${isRegen ? 'Copy recovery message' : 'Copy customer message'}
          </button>
          <button
            id="dismiss-issued-key"
            type="button"
            class="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-white/12 px-3 py-2 text-xs font-medium text-[#CBD2E4] hover:bg-white/6 cursor-pointer whitespace-nowrap"
          >
            Hide banner
          </button>
        </div>
      </div>
    </section>
  `;
}

function renderCreatePanel(props: DashboardViewProps): string {
  const { reseller } = props.data;
  const cfg = normalizePointsConfig(props.data.pointsConfig);
  const pts = getResellerPoints(reseller);
  const preview = buildCreatePointsPreview(props.createForm.days, props.createForm.maxDevices, reseller, cfg);

  const presetCandidates: Array<{ days: number; label: string; basePts: number }> = [
    { days: 7, label: '7d', basePts: cfg.tier7Days },
    { days: 30, label: '30d', basePts: cfg.tier30Days },
    { days: 90, label: '90d', basePts: cfg.tier90Days },
    { days: 180, label: '180d', basePts: cfg.tier180Days },
    { days: 365, label: '365d', basePts: cfg.tier365Days },
  ].filter((item) => item.days <= reseller.maxDaysPerKey);

  if (reseller.allowLifetime) {
    presetCandidates.push({ days: 0, label: 'Lifetime', basePts: cfg.lifetimePoints });
  }

  const currentDaysNum = Number(props.createForm.days);

  return `
    <section
      id="create-customer-panel"
      aria-labelledby="create-customer-heading"
      class="surface-panel rounded-xl p-5 sm:p-6"
    >
      <div class="flex items-start justify-between gap-4">
        <div>
          <h2 id="create-customer-heading" class="text-base font-semibold text-white">
            Generate customer license key
          </h2>
          <p class="mt-1 text-xs text-[#9DA6BC]">
            Points adjust automatically based on duration tier and device count. Extra PCs add <span class="font-mono text-[#D5DCEB]">+${cfg.extraDevicePercent}%</span> of the base tier each.
          </p>
        </div>
        <button
          id="close-create-panel"
          type="button"
          class="min-h-[36px] px-2.5 text-xs font-medium text-[#9DA6BC] hover:text-white cursor-pointer whitespace-nowrap"
        >
          Cancel
        </button>
      </div>

      <form id="create-customer-form" class="mt-5 space-y-4" novalidate>
        ${
          presetCandidates.length > 0
            ? `
              <div>
                <div class="text-[11px] font-medium text-[#8C96AD] mb-2">Quick duration presets (base 1-PC rate)</div>
                <div class="flex flex-wrap gap-2" role="group" aria-label="Duration presets">
                  ${presetCandidates
                    .map((preset) => {
                      const active = props.createForm.days.trim() !== '' && currentDaysNum === preset.days;
                      return `
                        <button
                          type="button"
                          data-duration-preset="${preset.days}"
                          aria-pressed="${active ? 'true' : 'false'}"
                          class="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            active
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                              : 'border-white/10 bg-[#0D1018] text-[#B8C1D6] hover:border-white/20 hover:text-white'
                          }"
                        >
                          <span>${escapeHtml(preset.label)}</span>
                          <span data-preset-pts class="font-mono text-[11px] ${active ? 'text-emerald-300' : 'text-[#7F89A1]'}">${formatPoints(preset.basePts)}</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
            : ''
        }

        <div class="grid gap-4 sm:grid-cols-12">
          <div class="sm:col-span-6">
            <label for="create-label" class="block text-xs font-semibold text-[#CBD2E4]">
              Customer name or order reference
            </label>
            <input
              id="create-label"
              name="label"
              type="text"
              maxlength="120"
              value="${escapeHtml(props.createForm.label)}"
              placeholder="e.g. Studio Alpha · Order #4912"
              class="field-input mt-1.5"
              required
            />
          </div>
          <div class="sm:col-span-3">
            <label for="create-days" class="block text-xs font-semibold text-[#CBD2E4]">
              Duration (days)
            </label>
            <input
              id="create-days"
              name="days"
              type="number"
              min="${reseller.allowLifetime ? 0 : 1}"
              max="${reseller.maxDaysPerKey}"
              value="${escapeHtml(props.createForm.days)}"
              class="field-input mt-1.5 font-mono tabular-nums"
              required
            />
          </div>
          <div class="sm:col-span-3">
            <label for="create-devices" class="block text-xs font-semibold text-[#CBD2E4]">
              Device limit
            </label>
            <input
              id="create-devices"
              name="maxDevices"
              type="number"
              min="1"
              max="${reseller.maxDevicesPerKey}"
              value="${escapeHtml(props.createForm.maxDevices)}"
              class="field-input mt-1.5 font-mono tabular-nums"
              required
            />
          </div>
        </div>

        <div
          id="create-points-preview"
          aria-live="polite"
          class="rounded-lg border border-white/10 bg-[#0D1018] px-3.5 py-3"
        >
          ${preview.html}
        </div>

        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p class="text-xs text-[#8C96AD] tabular-nums">
            Partner caps: max ${reseller.maxDaysPerKey} days · max ${reseller.maxDevicesPerKey} ${reseller.maxDevicesPerKey === 1 ? 'device' : 'devices'} · ${reseller.allowLifetime ? '0 = Lifetime enabled' : 'Lifetime disabled'} · ${formatPoints(pts.remaining)} available
          </p>
          <button
            id="submit-create-customer"
            type="submit"
            ${props.creating || !preview.canSubmit ? 'disabled' : ''}
            class="min-h-[42px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer whitespace-nowrap tabular-nums"
          >
            ${props.creating ? 'Generating key…' : escapeHtml(preview.submitLabel)}
          </button>
        </div>

        ${
          props.createError
            ? `<div id="create-customer-error" role="alert" class="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">${escapeHtml(props.createError)}</div>`
            : ''
        }
      </form>
    </section>
  `;
}

function renderLicenseRow(props: DashboardViewProps, lic: CustomerLicense): string {
  const status = getLicenseStatus(lic);
  const licDevices = props.data.devices.filter((d) => d.license_id === lic.id);
  const expanded = props.expandedLicenseIds.has(lic.id);
  const { reseller } = props.data;
  const cfg = normalizePointsConfig(props.data.pointsConfig);
  const isSaving = props.savingLicenseId === lic.id;
  const isConfirmingRegen = props.confirmRegenerateId === lic.id;
  const isRegenerating = props.regeneratingLicenseId === lic.id;
  const isJustRegenerated = props.lastRegeneratedId === lic.id;
  const paidPts = getLicensePaidPoints(lic, cfg);
  const timeRemaining = formatTimeRemaining(lic);
  const expiresLabel = lic.activated_at
    ? lic.expires_at
      ? formatDateShort(lic.expires_at)
      : 'Never'
    : lic.days === 0
      ? 'Never'
      : 'On first activation';
  const statusLabel = status === 'active' ? 'Active' : status === 'disabled' ? 'Disabled' : 'Expired';
  const timeRemainingTone =
    status === 'expired'
      ? 'text-amber-300'
      : lic.activated_at || lic.days === 0
        ? 'text-emerald-300'
        : 'text-[#DCE2F0]';
  const editPreview = expanded
    ? buildEditUpgradePreview(lic, String(lic.days), String(lic.max_devices), reseller, cfg)
    : null;

  return `
    <article class="border-b border-white/7 last:border-b-0" data-license-id="${escapeHtml(lic.id)}">
      <div class="px-4 py-4 sm:px-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 class="text-sm font-semibold text-white truncate">${escapeHtml(lic.label || 'Untitled customer key')}</h3>
            ${renderStatusDot(status)}
          </div>
          <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8E98B0] tabular-nums">
            <span class="font-mono text-[#7C869E]">${escapeHtml(lic.id)}</span>
            <span aria-hidden="true">·</span>
            <span>Time left: <strong data-license-remaining="${escapeHtml(lic.id)}" class="font-medium ${timeRemainingTone}">${escapeHtml(timeRemaining)}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Duration: <strong class="font-medium text-[#DCE2F0]">${escapeHtml(formatDurationDays(lic.days))}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Devices: <strong class="font-medium text-[#DCE2F0]">${licDevices.length} / ${lic.max_devices}</strong></span>
            <span aria-hidden="true">·</span>
            <span${lic.last_download_at ? ` title="Last download: ${escapeHtml(formatDateTimeShort(lic.last_download_at))}"` : ''}>Clips downloaded: <strong data-license-downloads="${escapeHtml(lic.id)}" class="font-medium text-sky-300">${escapeHtml(formatDownloadCount(lic.download_count))}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Cost: <strong class="font-mono font-medium text-emerald-300">${formatPoints(paidPts)}</strong></span>
            <span aria-hidden="true">·</span>
            <span>${
              lic.activated_at
                ? lic.expires_at
                  ? `Expires <strong class="font-medium text-[#DCE2F0]">${escapeHtml(formatDateShort(lic.expires_at))}</strong>`
                  : '<strong class="font-medium text-[#DCE2F0]">Never expires</strong>'
                : 'Not activated yet'
            }</span>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
            isJustRegenerated
              ? 'border-emerald-500/40 bg-emerald-500/[0.08]'
              : 'border-white/8 bg-[#0D1018]'
          }">
            <div class="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="text-[11px] font-medium text-[#7F89A1] whitespace-nowrap">License key</span>
              ${
                lic.license_key
                  ? `<code data-license-key-code="${escapeHtml(lic.id)}" class="font-mono text-xs font-semibold text-emerald-200 break-all select-all">${escapeHtml(lic.license_key)}</code>`
                  : `<span class="text-xs text-[#7E879E]">Old hash cannot be recovered — regenerate to issue a new key with time left intact</span>`
              }
              ${
                isJustRegenerated
                  ? `<span data-just-regenerated="${escapeHtml(lic.id)}" class="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 whitespace-nowrap">Regenerated · ${escapeHtml(timeRemaining)}</span>`
                  : ''
              }
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              ${
                lic.license_key
                  ? `
                    <button
                      type="button"
                      data-copy-license-key="${escapeHtml(lic.id)}"
                      aria-label="Copy license key for ${escapeHtml(lic.label || lic.id)}"
                      class="min-h-[32px] inline-flex items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/22 cursor-pointer whitespace-nowrap"
                    >
                      Copy key
                    </button>
                    <button
                      type="button"
                      data-copy-license-msg="${escapeHtml(lic.id)}"
                      aria-label="Copy customer message for ${escapeHtml(lic.label || lic.id)}"
                      class="min-h-[32px] inline-flex items-center justify-center rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-[#CBD2E4] hover:bg-white/[0.08] hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      ${isJustRegenerated ? 'Copy recovery msg' : 'Copy message'}
                    </button>
                  `
                  : ''
              }
              <button
                type="button"
                data-regenerate-prompt="${escapeHtml(lic.id)}"
                aria-expanded="${isConfirmingRegen ? 'true' : 'false'}"
                aria-label="Regenerate license key for ${escapeHtml(lic.label || lic.id)}"
                ${isRegenerating ? 'disabled' : ''}
                class="min-h-[32px] inline-flex items-center justify-center rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                ${isRegenerating ? 'Regenerating…' : 'Regenerate key'}
              </button>
            </div>
          </div>

          ${
            isConfirmingRegen
              ? `
                <div
                  data-regenerate-confirm-bar="${escapeHtml(lic.id)}"
                  class="mt-2 rounded-lg border border-amber-500/35 bg-amber-500/[0.08] px-3.5 py-3 space-y-2.5"
                >
                  <div class="flex flex-wrap items-start justify-between gap-2.5">
                    <p class="text-xs text-amber-100 leading-relaxed max-w-2xl">
                      Regenerate lost/old key for <strong class="text-white">${escapeHtml(lic.label || lic.id)}</strong>?
                      Issues a fresh <span class="font-mono">CD-</span> key with all prior license details preserved and invalidates the old key immediately.
                    </p>
                    <div class="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-confirm-regenerate="${escapeHtml(lic.id)}"
                        ${isRegenerating ? 'disabled' : ''}
                        class="min-h-[32px] inline-flex items-center justify-center rounded-md bg-amber-400 px-3 py-1 text-xs font-semibold text-[#161106] hover:bg-amber-300 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        ${isRegenerating ? 'Regenerating…' : 'Confirm regenerate'}
                      </button>
                      <button
                        type="button"
                        data-cancel-regenerate
                        class="min-h-[32px] inline-flex items-center justify-center rounded-md border border-white/12 px-2.5 py-1 text-xs font-medium text-[#CBD2E4] hover:bg-white/8 cursor-pointer whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <div class="flex flex-wrap gap-x-4 gap-y-1 border-t border-amber-400/20 pt-2 text-[11px] text-amber-100/85 tabular-nums">
                    <span>Time remaining: <strong class="text-emerald-200">${escapeHtml(timeRemaining)}</strong></span>
                    <span>Expires: <strong class="text-white">${escapeHtml(expiresLabel)}</strong></span>
                    <span>Devices: <strong class="text-white">${licDevices.length} / ${lic.max_devices}</strong></span>
                    <span>Clips downloaded: <strong class="text-sky-200">${escapeHtml(formatDownloadCount(lic.download_count))}</strong></span>
                    <span>Duration: <strong class="text-white">${escapeHtml(formatDurationDays(lic.days))}</strong></span>
                    <span>Status: <strong class="text-white">${statusLabel}</strong></span>
                    <span>Points: <strong class="text-emerald-200">0 pts charged</strong></span>
                  </div>
                  ${
                    licDevices.length > 0
                      ? `
                        <label class="inline-flex items-center gap-2 text-xs text-amber-50 cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            data-regenerate-clear-devices="${escapeHtml(lic.id)}"
                            ${props.confirmRegenerateClearDevices ? 'checked' : ''}
                            class="h-3.5 w-3.5 accent-amber-400 rounded"
                          />
                          <span>Also clear ${licDevices.length} registered ${licDevices.length === 1 ? 'PC' : 'PCs'} (check only if customer replaced/formatted their PC)</span>
                        </label>
                      `
                      : ''
                  }
                </div>
              `
              : ''
          }
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-toggle-license="${escapeHtml(lic.id)}"
            aria-expanded="${expanded ? 'true' : 'false'}"
            aria-label="${expanded ? `Hide settings for ${escapeHtml(lic.label)}` : `Manage ${escapeHtml(lic.label)}`}"
            class="min-h-[38px] inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-semibold text-[#E1E6F2] hover:border-white/20 hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
          >
            ${expanded ? 'Close' : 'Manage'}
          </button>
        </div>
      </div>

      ${
        expanded && editPreview
          ? `
            <div class="border-t border-white/7 bg-[#0E111A] px-4 py-4 sm:px-5 sm:py-5 space-y-5">
              <form data-edit-license-form="${escapeHtml(lic.id)}" class="space-y-4">
                <div class="grid gap-3.5 sm:grid-cols-12">
                  <div class="sm:col-span-3">
                    <label for="edit-devices-${escapeHtml(lic.id)}" class="block text-xs font-semibold text-[#CBD2E4]">
                      Device limit (max ${reseller.maxDevicesPerKey})
                    </label>
                    <input
                      id="edit-devices-${escapeHtml(lic.id)}"
                      name="maxDevices"
                      type="number"
                      min="1"
                      max="${reseller.maxDevicesPerKey}"
                      value="${lic.max_devices}"
                      class="field-input mt-1.5 font-mono tabular-nums"
                      required
                    />
                  </div>
                  <div class="sm:col-span-3">
                    <label for="edit-days-${escapeHtml(lic.id)}" class="block text-xs font-semibold text-[#CBD2E4]">
                      Duration days (max ${reseller.maxDaysPerKey})
                    </label>
                    <input
                      id="edit-days-${escapeHtml(lic.id)}"
                      name="days"
                      type="number"
                      min="${reseller.allowLifetime ? 0 : 1}"
                      max="${reseller.maxDaysPerKey}"
                      value="${lic.days}"
                      class="field-input mt-1.5 font-mono tabular-nums"
                      required
                    />
                  </div>
                  <div class="sm:col-span-6">
                    <label for="edit-msg-${escapeHtml(lic.id)}" class="block text-xs font-semibold text-[#CBD2E4]">
                      Message shown if disabled
                    </label>
                    <input
                      id="edit-msg-${escapeHtml(lic.id)}"
                      name="message"
                      type="text"
                      maxlength="400"
                      value="${escapeHtml(lic.message || '')}"
                      placeholder="Optional notice for the customer"
                      class="field-input mt-1.5"
                    />
                  </div>
                </div>

                <div
                  id="edit-upgrade-preview-${escapeHtml(lic.id)}"
                  aria-live="polite"
                  class="rounded-lg border border-white/8 bg-[#121623] px-3 py-2"
                >
                  ${editPreview.html}
                </div>

                <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <label class="inline-flex items-center gap-2.5 text-xs font-medium text-[#D5DCEB] cursor-pointer">
                    <input
                      name="enabled"
                      type="checkbox"
                      ${lic.enabled ? 'checked' : ''}
                      class="h-4 w-4 accent-emerald-500 rounded"
                    />
                    <span>License enabled (uncheck to suspend customer access)</span>
                  </label>
                  <button
                    type="submit"
                    data-edit-submit="${escapeHtml(lic.id)}"
                    ${isSaving || !editPreview.canSubmit ? 'disabled' : ''}
                    class="min-h-[38px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    ${isSaving ? 'Saving…' : escapeHtml(editPreview.submitLabel)}
                  </button>
                </div>
              </form>

              <div class="border-t border-white/7 pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 class="text-xs font-semibold text-white">Lost key recovery</h4>
                  <p class="mt-0.5 text-xs text-[#8C96AD]">
                    Issue a replacement <span class="font-mono">CD-</span> key while keeping ${escapeHtml(timeRemaining)}, ${licDevices.length}/${lic.max_devices} devices, ${escapeHtml(formatDurationDays(lic.days))}, and saved preferences intact (0 pts charged).
                  </p>
                </div>
                <button
                  type="button"
                  data-regenerate-prompt="${escapeHtml(lic.id)}"
                  aria-label="Open lost key recovery for ${escapeHtml(lic.label || lic.id)}"
                  ${isRegenerating ? 'disabled' : ''}
                  class="min-h-[36px] shrink-0 self-start sm:self-center inline-flex items-center justify-center rounded-lg border border-amber-500/35 bg-amber-500/12 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/22 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  ${isRegenerating ? 'Regenerating…' : 'Regenerate lost key'}
                </button>
              </div>

              <div class="border-t border-white/7 pt-4">
                <h4 class="text-xs font-semibold uppercase tracking-wider text-[#8C96AD]">
                  Registered devices (${licDevices.length})
                </h4>
                ${
                  licDevices.length === 0
                    ? `<p class="mt-2 text-xs text-[#7E879E]">No PCs registered on this key yet.</p>`
                    : `
                      <div class="mt-2 divide-y divide-white/6">
                        ${licDevices
                          .map(
                            (dev) => `
                              <div class="py-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                <div class="min-w-0">
                                  <div class="font-mono text-xs text-[#E2E8F0] break-all">${escapeHtml(dev.device_id)}</div>
                                  <div class="mt-0.5 text-[11px] text-[#848EA6] tabular-nums">
                                    Last seen ${escapeHtml(formatDateTimeShort(dev.last_seen))} · IP ${escapeHtml(dev.last_ip || 'Unavailable')}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  data-remove-device-lic="${escapeHtml(lic.id)}"
                                  data-remove-device-id="${escapeHtml(dev.device_id)}"
                                  aria-label="Remove device ${escapeHtml(dev.device_id.slice(0, 12))}"
                                  class="min-h-[34px] shrink-0 self-start sm:self-center inline-flex items-center justify-center rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/20 cursor-pointer whitespace-nowrap"
                                >
                                  Remove device
                                </button>
                              </div>
                            `
                          )
                          .join('')}
                      </div>
                    `
                }
              </div>
            </div>
          `
          : ''
      }
    </article>
  `;
}

function renderKeysView(props: DashboardViewProps): string {
  const filtered = filterLicenses(props.data.licenses, props.searchQuery, props.statusFilter);
  const filters: Array<{ id: LicenseFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'disabled', label: 'Disabled' },
    { id: 'expired', label: 'Expired' },
  ];

  return `
    <div class="space-y-5">
      ${props.newlyIssued ? renderNewlyIssuedBanner(props.newlyIssued) : ''}
      ${props.createOpen ? renderCreatePanel(props) : ''}

      <section class="surface-panel rounded-xl overflow-hidden" aria-labelledby="customer-keys-heading">
        <div class="border-b border-white/8 px-4 py-4 sm:px-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 id="customer-keys-heading" class="text-base font-semibold text-white">
              Your customer licenses
            </h2>
            <p class="mt-0.5 text-xs text-[#8E98B0]">
              Only keys issued by ${escapeHtml(props.data.reseller.name)} appear in this workspace.
            </p>
          </div>
          <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div class="inline-flex rounded-lg border border-white/10 bg-[#0D1018] p-0.5" role="group" aria-label="Filter licenses by status">
              ${filters
                .map(
                  (f) => `
                    <button
                      type="button"
                      data-status-filter="${f.id}"
                      aria-pressed="${props.statusFilter === f.id ? 'true' : 'false'}"
                      class="min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        props.statusFilter === f.id
                          ? 'bg-emerald-500/18 text-emerald-200'
                          : 'text-[#8E98B0] hover:text-white'
                      }"
                    >
                      ${f.label}
                    </button>
                  `
                )
                .join('')}
            </div>
            <label class="relative block">
              <span class="sr-only">Search customer licenses</span>
              <input
                id="license-search-input"
                type="search"
                value="${escapeHtml(props.searchQuery)}"
                placeholder="Search customer, key, or ID"
                class="field-input sm:w-56"
              />
            </label>
          </div>
        </div>

        <div id="customer-keys-list">
          ${
            filtered.length === 0
              ? `
                <div class="px-5 py-12 text-center">
                  <p class="text-sm font-medium text-white">
                    ${props.data.licenses.length === 0 ? 'No customer keys issued yet' : 'No licenses match this filter'}
                  </p>
                  <p class="mt-1 text-xs text-[#8E98B0]">
                    ${
                      props.data.licenses.length === 0
                        ? 'Generate your first customer CD- key using the button in the top bar.'
                        : 'Try clearing your search query or switching status tabs.'
                    }
                  </p>
                </div>
              `
              : filtered.map((lic) => renderLicenseRow(props, lic)).join('')
          }
        </div>
      </section>
    </div>
  `;
}

function renderResetsView(props: DashboardViewProps): string {
  const ordered = [...props.data.resetRequests].sort((a, b) => {
    const ap = a.status === 'pending' ? 0 : 1;
    const bp = b.status === 'pending' ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });

  return `
    <section class="surface-panel rounded-xl overflow-hidden" aria-labelledby="resets-view-heading">
      <div class="border-b border-white/8 px-4 py-4 sm:px-5">
        <h2 id="resets-view-heading" class="text-base font-semibold text-white">
          Customer device reset requests
        </h2>
        <p class="mt-0.5 text-xs text-[#8E98B0]">
          Approve PC transfer requests submitted by your customers from inside Clip Downloader. Approving clears their bound devices and notifies them in the app.
        </p>
      </div>

      <div id="reseller-reset-list" class="divide-y divide-white/7">
        ${
          ordered.length === 0
            ? `
              <div class="px-5 py-12 text-center">
                <p class="text-sm font-medium text-white">No device reset requests</p>
                <p class="mt-1 text-xs text-[#8E98B0]">
                  When one of your customers requests a PC transfer from the desktop app, it will appear here.
                </p>
              </div>
            `
            : ordered
                .map((req) => {
                  const lic = props.data.licenses.find((item) => item.id === req.license_id);
                  const busy = props.resolvingResetId === req.id;
                  return `
                    <article class="px-4 py-4 sm:px-5 space-y-3" data-reset-id="${escapeHtml(req.id)}">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2.5">
                            <h3 class="text-sm font-semibold text-white">${escapeHtml(lic?.label || 'Customer license')}</h3>
                            ${renderStatusDot(req.status)}
                          </div>
                          <p class="mt-1 text-xs text-[#848EA6] tabular-nums">
                            License <span class="font-mono">${escapeHtml(req.license_id)}</span> · Requested ${escapeHtml(formatDateTimeShort(req.created_at))}
                          </p>
                        </div>
                      </div>

                      <div class="surface-subtle rounded-lg px-3.5 py-3 text-sm text-[#E2E8F0] whitespace-pre-wrap break-words">
                        ${escapeHtml(req.reason)}
                      </div>

                      ${
                        req.status === 'pending'
                          ? `
                            <form data-reset-form="${escapeHtml(req.id)}" class="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                              <input
                                type="text"
                                name="note"
                                maxlength="400"
                                placeholder="Optional reply shown to the customer in the app"
                                aria-label="Optional reply for ${escapeHtml(lic?.label || req.license_id)}"
                                class="field-input flex-1"
                                ${busy ? 'disabled' : ''}
                              />
                              <div class="flex items-center gap-2 shrink-0">
                                <button
                                  type="submit"
                                  data-reset-decision="approved"
                                  ${busy ? 'disabled' : ''}
                                  class="min-h-[40px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                >
                                  ${busy ? 'Updating…' : 'Approve & reset devices'}
                                </button>
                                <button
                                  type="button"
                                  data-decline-reset="${escapeHtml(req.id)}"
                                  ${busy ? 'disabled' : ''}
                                  class="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                >
                                  Decline
                                </button>
                              </div>
                            </form>
                          `
                          : `
                            <p class="text-xs text-[#9DA6BC] tabular-nums">
                              Resolved ${escapeHtml(formatDateTimeShort(req.resolved_at))}${req.admin_note ? ` · Reply: ${escapeHtml(req.admin_note)}` : ''} · ${req.notified ? 'Customer notified in app' : 'Pending in-app notice'}
                            </p>
                          `
                      }
                    </article>
                  `;
                })
                .join('')
        }
      </div>
    </section>
  `;
}

function renderPartnerLicenseView(props: DashboardViewProps): string {
  const { reseller, site } = props.data;
  const cfg = normalizePointsConfig(props.data.pointsConfig);
  const pts = getResellerPoints(reseller);
  const safeDownload = sanitizeExternalUrl(site.downloadUrl, '#');
  const pct = pts.total > 0 ? Math.min(100, Math.round((pts.used / pts.total) * 100)) : 0;

  const rateRows: Array<{ tier: string; sampleDays: number; available: boolean }> = [
    { tier: '1 – 7 days', sampleDays: 7, available: reseller.maxDaysPerKey >= 1 },
    { tier: '8 – 30 days', sampleDays: 30, available: reseller.maxDaysPerKey >= 8 },
    { tier: '31 – 90 days', sampleDays: 90, available: reseller.maxDaysPerKey >= 31 },
    { tier: '91 – 180 days', sampleDays: 180, available: reseller.maxDaysPerKey >= 91 },
    { tier: '181 – 365 days', sampleDays: 365, available: reseller.maxDaysPerKey >= 181 },
    { tier: 'Lifetime (0 days)', sampleDays: 0, available: reseller.allowLifetime },
  ];

  return `
    <div class="space-y-5">
      <div class="grid gap-5 lg:grid-cols-12">
        <section class="surface-panel rounded-xl p-5 sm:p-6 lg:col-span-7 space-y-5" aria-labelledby="partner-license-heading">
          <div>
            <h2 id="partner-license-heading" class="text-base font-semibold text-white">
              Separate reseller license details
            </h2>
            <p class="mt-1 text-xs text-[#8E98B0]">
              Your <span class="font-mono text-[#D5DCEB]">RS-</span> partner license governs your points pool and the maximum duration and device caps allowed on customer keys.
            </p>
          </div>

          <dl class="grid gap-4 sm:grid-cols-2 border-t border-white/8 pt-4 text-sm tabular-nums">
            <div>
              <dt class="text-xs text-[#848EA6]">Partner account</dt>
              <dd class="mt-1 font-semibold text-white">${escapeHtml(reseller.name)}</dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Reseller ID</dt>
              <dd class="mt-1 font-mono text-xs text-[#CBD2E4] break-all">${escapeHtml(reseller.id)}</dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Reseller license validity</dt>
              <dd class="mt-1 font-medium text-white">
                ${reseller.expiresAt ? `Expires ${escapeHtml(formatDateShort(reseller.expiresAt))}` : 'No expiration'}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Key rotation version</dt>
              <dd class="mt-1 font-mono text-[#CBD2E4]">v${reseller.keyVersion}</dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Max duration per customer key</dt>
              <dd class="mt-1 font-medium text-white">${reseller.maxDaysPerKey} days</dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Max devices per customer key</dt>
              <dd class="mt-1 font-medium text-white">${reseller.maxDevicesPerKey} ${reseller.maxDevicesPerKey === 1 ? 'device' : 'devices'}</dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Lifetime (0-day) keys</dt>
              <dd class="mt-1 font-medium ${reseller.allowLifetime ? 'text-emerald-300' : 'text-[#9DA6BC]'}">
                ${reseller.allowLifetime ? 'Allowed' : 'Disabled by administrator'}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-[#848EA6]">Partner contact</dt>
              <dd class="mt-1 text-[#CBD2E4] break-all">${escapeHtml(reseller.contact || 'Not set')}</dd>
            </div>
          </dl>

          <div class="border-t border-white/8 pt-4">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span class="text-[#9DA6BC]">Partner points usage</span>
              <span class="font-mono text-white">${pts.used} spent · ${pts.remaining} remaining (of ${pts.total} pts)</span>
            </div>
            <div class="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/8">
              <div class="h-full rounded-full bg-emerald-400" style="width: ${pct}%"></div>
            </div>
          </div>
        </section>

        <section class="surface-panel rounded-xl p-5 sm:p-6 lg:col-span-5 space-y-4" aria-labelledby="installer-delivery-heading">
          <div>
            <h2 id="installer-delivery-heading" class="text-base font-semibold text-white">
              Customer installer delivery
            </h2>
            <p class="mt-1 text-xs text-[#8E98B0]">
              Share this official Windows installer link alongside each generated <span class="font-mono text-[#D5DCEB]">CD-</span> key.
            </p>
          </div>

          <div class="surface-subtle rounded-lg p-3.5 space-y-2">
            <div class="flex items-center justify-between text-xs text-[#9DA6BC]">
              <span>${escapeHtml(site.brandName)}</span>
              <span class="font-mono text-emerald-300">${escapeHtml(site.releaseVersion)}</span>
            </div>
            <code class="block font-mono text-xs text-[#DCE2F0] break-all">${escapeHtml(safeDownload)}</code>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              id="copy-installer-url"
              type="button"
              class="min-h-[40px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 cursor-pointer whitespace-nowrap"
            >
              Copy installer URL
            </button>
            <a
              href="${escapeHtml(safeDownload)}"
              target="_blank"
              rel="noopener noreferrer"
              class="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-[#E2E8F0] hover:bg-white/[0.07] whitespace-nowrap"
            >
              Download installer
            </a>
          </div>

          <p class="text-xs leading-relaxed text-[#7E879E] pt-2 border-t border-white/8">
            Need a points top-up or a rotated <span class="font-mono">RS-</span> reseller key? Ask the Clip Downloader administrator to update your reseller account.
          </p>
        </section>
      </div>

      <section class="surface-panel rounded-xl overflow-hidden" aria-labelledby="points-schedule-heading">
        <div class="border-b border-white/8 px-5 py-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="points-schedule-heading" class="text-base font-semibold text-white">
              Points pricing schedule
            </h2>
            <p class="mt-0.5 text-xs text-[#8E98B0]">
              Point deductions scale automatically by duration tier and device slots. Upgrading an existing key only charges the point difference.
            </p>
          </div>
          <div class="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
            Extra PC surcharge: +${cfg.extraDevicePercent}% / PC
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr class="border-b border-white/8 text-[11px] uppercase tracking-wider text-[#7F89A1]">
                <th class="px-5 py-3 font-medium">Duration tier</th>
                <th class="px-5 py-3 font-medium">1 PC (Base)</th>
                <th class="px-5 py-3 font-medium">2 PCs</th>
                <th class="px-5 py-3 font-medium">3 PCs</th>
                <th class="px-5 py-3 font-medium text-right">Status on your RS- key</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/6">
              ${rateRows
                .map((row) => {
                  const p1 = calculateLicensePoints(row.sampleDays, 1, cfg).totalPoints;
                  const p2 = calculateLicensePoints(row.sampleDays, 2, cfg).totalPoints;
                  const p3 = calculateLicensePoints(row.sampleDays, 3, cfg).totalPoints;
                  return `
                    <tr class="${row.available ? 'text-[#E2E8F0]' : 'text-[#6D768E]'}">
                      <td class="px-5 py-3 font-medium">${escapeHtml(row.tier)}</td>
                      <td class="px-5 py-3 font-mono">${formatPoints(p1)}</td>
                      <td class="px-5 py-3 font-mono">${reseller.maxDevicesPerKey >= 2 ? formatPoints(p2) : '—'}</td>
                      <td class="px-5 py-3 font-mono">${reseller.maxDevicesPerKey >= 3 ? formatPoints(p3) : '—'}</td>
                      <td class="px-5 py-3 text-right">
                        <span class="${row.available ? 'text-emerald-300' : 'text-[#7A849E]'}">
                          ${row.available ? 'Available' : 'Not enabled'}
                        </span>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export function renderDashboardView(props: DashboardViewProps): string {
  const metrics = computeDashboardMetrics(props.data);

  return `
    <div class="min-h-dvh flex bg-[#0B0D13] text-[#F1F3F9]">
      <!-- Desktop Sidebar (240px) -->
      <aside class="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col border-r border-white/8 bg-[#0E111A] sticky top-0 h-dvh">
        <div class="h-14 border-b border-white/8 px-4 flex items-center gap-2.5">
          ${renderBrandGlyph()}
          <div class="min-w-0">
            <div class="text-sm font-semibold tracking-tight text-white truncate">${escapeHtml(props.data.site.brandName)}</div>
            <div class="text-[11px] font-mono text-emerald-400/90 leading-none mt-0.5">Reseller Portal</div>
          </div>
        </div>
        ${renderSidebarNav(props, metrics.pendingResets, metrics.totalIssued)}
      </aside>

      <!-- Mobile Navigation Drawer -->
      <div
        id="mobile-drawer-backdrop"
        ${props.mobileNavOpen ? '' : 'hidden'}
        class="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs lg:hidden"
      ></div>
      <aside
        id="mobile-sidebar-drawer"
        aria-label="Mobile navigation"
        ${props.mobileNavOpen ? '' : 'hidden'}
        class="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] flex flex-col border-r border-white/10 bg-[#0E111A] lg:hidden"
      >
        <div class="h-14 border-b border-white/8 px-4 flex items-center justify-between">
          <div class="flex items-center gap-2.5 min-w-0">
            ${renderBrandGlyph()}
            <div class="min-w-0">
              <div class="text-sm font-semibold text-white truncate">${escapeHtml(props.data.site.brandName)}</div>
              <div class="text-[11px] font-mono text-emerald-400/90 leading-none mt-0.5">Reseller Portal</div>
            </div>
          </div>
          <button
            id="close-mobile-drawer"
            type="button"
            aria-label="Close navigation menu"
            class="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#9DA6BC] hover:bg-white/6 hover:text-white cursor-pointer"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
          </button>
        </div>
        ${renderSidebarNav(props, metrics.pendingResets, metrics.totalIssued)}
      </aside>

      <!-- Main Column -->
      <div class="flex-1 min-w-0 flex flex-col">
        <!-- 56px Topbar -->
        <header class="sticky top-0 z-30 h-14 border-b border-white/8 bg-[#0B0D13]/95 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <button
              id="open-mobile-drawer"
              type="button"
              aria-label="Open navigation menu"
              aria-expanded="${props.mobileNavOpen ? 'true' : 'false'}"
              aria-controls="mobile-sidebar-drawer"
              class="lg:hidden min-h-[44px] min-w-[44px] -ml-1 inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#CBD2E4] hover:text-white cursor-pointer"
            >
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none">
                <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              </svg>
            </button>
            <div class="flex items-center gap-2 text-sm min-w-0">
              <span class="hidden sm:inline text-[#7E879E] whitespace-nowrap">Reseller Portal</span>
              <span class="hidden sm:inline text-[#4B546B]" aria-hidden="true">/</span>
              <h1 class="font-semibold text-white truncate">${TAB_LABELS[props.activeTab]}</h1>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              id="refresh-dashboard-btn"
              type="button"
              ${props.loading ? 'disabled' : ''}
              class="hidden sm:inline-flex min-h-[38px] items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-[#CBD2E4] hover:bg-white/[0.07] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              ${props.loading ? 'Syncing…' : 'Refresh'}
            </button>
            <button
              id="open-create-customer"
              type="button"
              class="min-h-[38px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 cursor-pointer whitespace-nowrap"
            >
              <span class="sm:hidden">New key</span>
              <span class="hidden sm:inline">Generate customer key</span>
            </button>
            <button
              id="reseller-signout-btn"
              type="button"
              class="min-h-[38px] inline-flex items-center justify-center rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#9DA6BC] hover:bg-white/[0.06] hover:text-white cursor-pointer whitespace-nowrap"
            >
              Sign out
            </button>
          </div>
        </header>

        ${
          props.demoMode
            ? `
              <div class="border-b border-emerald-500/20 bg-emerald-500/[0.07] px-4 py-2 sm:px-6 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="text-emerald-200">
                  Interactive preview mode · Showing sample partner data locally.
                </span>
                <button
                  id="exit-demo-to-login"
                  type="button"
                  class="font-semibold text-emerald-300 underline underline-offset-2 hover:text-white cursor-pointer whitespace-nowrap"
                >
                  Sign in with a real RS- key
                </button>
              </div>
            `
            : ''
        }

        <main class="flex-1 mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-7 space-y-6">
          <!-- 4-Column Tabular KPI Strip -->
          <section
            aria-label="Reseller account summary"
            class="surface-panel rounded-xl grid grid-cols-2 lg:grid-cols-4 overflow-hidden"
          >
            <div class="p-4 sm:p-5 border-r border-b border-white/8 lg:border-b-0">
              <div class="text-xs text-[#8E98B0]">Remaining points</div>
              <div
                data-testid="metric-points-remaining"
                class="mt-1.5 text-2xl font-semibold tracking-tight text-emerald-300 font-mono tabular-nums"
              >
                ${metrics.pointsRemaining}
              </div>
              <div class="mt-1 text-[11px] text-[#77819A] tabular-nums">
                of ${metrics.pointsTotal} allocated (${metrics.pointsUsed} spent)
              </div>
            </div>

            <div class="p-4 sm:p-5 border-b border-white/8 lg:border-b-0 lg:border-r">
              <div class="text-xs text-[#8E98B0]">Customer keys issued</div>
              <div
                data-testid="metric-keys-issued"
                class="mt-1.5 text-2xl font-semibold tracking-tight text-white font-mono tabular-nums"
              >
                ${metrics.totalIssued}
              </div>
              <div class="mt-1 text-[11px] text-[#77819A] tabular-nums">
                ${metrics.activeLicenses} active · ${escapeHtml(formatDownloadCount(metrics.totalDownloads))} downloaded
              </div>
            </div>

            <div class="p-4 sm:p-5 border-r border-white/8">
              <div class="text-xs text-[#8E98B0]">Active customer PCs</div>
              <div
                data-testid="metric-active-devices"
                class="mt-1.5 text-2xl font-semibold tracking-tight text-white font-mono tabular-nums"
              >
                ${metrics.activeDevices}
              </div>
              <div class="mt-1 text-[11px] text-[#77819A] tabular-nums">
                Up to ${props.data.reseller.maxDevicesPerKey} per key
              </div>
            </div>

            <div class="p-4 sm:p-5">
              <div class="text-xs text-[#8E98B0]">Pending PC resets</div>
              <div
                data-testid="metric-pending-resets"
                class="mt-1.5 text-2xl font-semibold tracking-tight font-mono tabular-nums ${
                  metrics.pendingResets > 0 ? 'text-amber-300' : 'text-white'
                }"
              >
                ${metrics.pendingResets}
              </div>
              <div class="mt-1 text-[11px] text-[#77819A] tabular-nums">
                ${props.data.resetRequests.length} total requests
              </div>
            </div>
          </section>

          ${
            props.activeTab === 'keys'
              ? renderKeysView(props)
              : props.activeTab === 'resets'
                ? renderResetsView(props)
                : renderPartnerLicenseView(props)
          }
        </main>

        ${
          props.toast
            ? `
              <div
                id="reseller-toast"
                role="status"
                aria-live="polite"
                class="fixed left-4 right-4 bottom-4 sm:left-auto sm:right-6 sm:bottom-6 z-50 sm:max-w-sm rounded-lg border px-4 py-3 text-xs font-medium shadow-xl ${
                  props.toast.isError
                    ? 'border-rose-500/40 bg-[#2C151B] text-rose-100'
                    : 'border-emerald-500/35 bg-[#12241E] text-emerald-100'
                }"
              >
                ${escapeHtml(props.toast.message)}
              </div>
            `
            : ''
        }
      </div>
    </div>
  `;
}
