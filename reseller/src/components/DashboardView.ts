import {
  computeDashboardMetrics,
  escapeHtml,
  filterLicenses,
  formatDateShort,
  formatDateTimeShort,
  formatDurationDays,
  getLicenseStatus,
  sanitizeExternalUrl,
  type CustomerLicense,
  type LicenseFilter,
  type ResellerDashboardData,
} from '../resellerLogic';
import { renderBrandGlyph } from './SignInView';

export type ResellerTab = 'keys' | 'resets' | 'license';

export interface NewlyIssuedKey {
  id: string;
  key: string;
  label: string;
  days: number;
  maxDevices: number;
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
  resolvingResetId: string | null;
  toast: { message: string; isError: boolean } | null;
}

const TAB_LABELS: Record<ResellerTab, string> = {
  keys: 'Customer Keys',
  resets: 'Reset Requests',
  license: 'Partner License',
};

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
  const navItems: Array<{ id: ResellerTab; label: string; meta: string }> = [
    { id: 'keys', label: 'Customer Keys', meta: String(totalKeys) },
    { id: 'resets', label: 'Reset Requests', meta: pendingResets > 0 ? `${pendingResets} pending` : '0' },
    { id: 'license', label: 'Partner License', meta: `${props.data.reseller.creditsRemaining} left` },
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
          <span>Credit quota</span>
          <span class="font-mono text-[#E2E8F0]">${props.data.reseller.creditsUsed}/${props.data.reseller.creditsTotal}</span>
        </div>
        <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
          <div
            class="h-full rounded-full bg-emerald-400"
            style="width: ${
              props.data.reseller.creditsTotal > 0
                ? Math.min(100, Math.round((props.data.reseller.creditsUsed / props.data.reseller.creditsTotal) * 100))
                : 0
            }%"
          ></div>
        </div>
      </div>
    </div>
  `;
}

function renderNewlyIssuedBanner(issued: NewlyIssuedKey): string {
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
              New customer license key generated
            </h2>
            <span class="text-xs text-emerald-300 font-mono">
              ${escapeHtml(issued.label)} · ${escapeHtml(formatDurationDays(issued.days))} · ${issued.maxDevices} ${issued.maxDevices === 1 ? 'device' : 'devices'}
            </span>
          </div>
          <p class="mt-1 text-xs text-[#B7D7CB]">
            Copy this key now to deliver it to your customer. For security, it cannot be displayed again after you dismiss this panel.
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
            Copy customer message
          </button>
          <button
            id="dismiss-issued-key"
            type="button"
            class="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-white/12 px-3 py-2 text-xs font-medium text-[#CBD2E4] hover:bg-white/6 cursor-pointer whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      </div>
    </section>
  `;
}

function renderCreatePanel(props: DashboardViewProps): string {
  const { reseller } = props.data;
  const noCredits = reseller.creditsRemaining <= 0;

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
            Issues 1 desktop app key (<span class="font-mono text-[#D5DCEB]">CD-</span>) and deducts 1 credit from your partner quota.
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

        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p class="text-xs text-[#8C96AD] tabular-nums">
            Partner caps: max ${reseller.maxDaysPerKey} days · max ${reseller.maxDevicesPerKey} ${reseller.maxDevicesPerKey === 1 ? 'device' : 'devices'} · ${reseller.allowLifetime ? '0 = Lifetime enabled' : 'Lifetime disabled'} · ${reseller.creditsRemaining} credits left
          </p>
          <button
            id="submit-create-customer"
            type="submit"
            ${props.creating || noCredits ? 'disabled' : ''}
            class="min-h-[42px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            ${props.creating ? 'Generating key…' : 'Generate CD- key'}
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
  const isSaving = props.savingLicenseId === lic.id;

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
            <span>Duration: <strong class="font-medium text-[#DCE2F0]">${escapeHtml(formatDurationDays(lic.days))}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Devices: <strong class="font-medium text-[#DCE2F0]">${licDevices.length} / ${lic.max_devices}</strong></span>
            <span aria-hidden="true">·</span>
            <span>${
              lic.activated_at
                ? lic.expires_at
                  ? `Expires <strong class="font-medium text-[#DCE2F0]">${escapeHtml(formatDateShort(lic.expires_at))}</strong>`
                  : '<strong class="font-medium text-[#DCE2F0]">Never expires</strong>'
                : 'Not activated yet'
            }</span>
          </div>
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
        expanded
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
                    ${isSaving ? 'disabled' : ''}
                    class="min-h-[38px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    ${isSaving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </form>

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
                placeholder="Search customer or ID"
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
  const safeDownload = sanitizeExternalUrl(site.downloadUrl, '#');
  const pct =
    reseller.creditsTotal > 0 ? Math.min(100, Math.round((reseller.creditsUsed / reseller.creditsTotal) * 100)) : 0;

  return `
    <div class="grid gap-5 lg:grid-cols-12">
      <section class="surface-panel rounded-xl p-5 sm:p-6 lg:col-span-7 space-y-5" aria-labelledby="partner-license-heading">
        <div>
          <h2 id="partner-license-heading" class="text-base font-semibold text-white">
            Separate reseller license details
          </h2>
          <p class="mt-1 text-xs text-[#8E98B0]">
            Your <span class="font-mono text-[#D5DCEB]">RS-</span> partner license governs how many customer keys you can generate and the limits allowed on each key.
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
          <div class="flex items-center justify-between text-xs tabular-nums">
            <span class="text-[#9DA6BC]">Customer key credit usage</span>
            <span class="font-mono text-white">${reseller.creditsUsed} used · ${reseller.creditsRemaining} remaining (of ${reseller.creditsTotal})</span>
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
          Need more customer key credits or a rotated <span class="font-mono">RS-</span> reseller key? Ask the Clip Downloader administrator to update your reseller account.
        </p>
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
              <div class="text-xs text-[#8E98B0]">Remaining credits</div>
              <div
                data-testid="metric-credits-remaining"
                class="mt-1.5 text-2xl font-semibold tracking-tight text-emerald-300 font-mono tabular-nums"
              >
                ${metrics.creditsRemaining}
              </div>
              <div class="mt-1 text-[11px] text-[#77819A] tabular-nums">
                of ${metrics.creditsTotal} allocated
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
                ${metrics.activeLicenses} active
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
