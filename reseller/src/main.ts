import './styles.css';
import {
  createCustomerLicense,
  editCustomerLicense,
  enterDemoSession,
  fetchResellerDashboard,
  forgetSavedSession,
  getSavedSessionPreview,
  isDemoMode,
  loginWithResellerKey,
  regenerateCustomerLicenseKey,
  removeCustomerDevice,
  resolveCustomerReset,
  restoreSavedSession,
  SessionExpiredError,
  signOutSession,
} from './resellerApi';
import {
  buildCustomerKeyMessage,
  formatPoints,
  formatTimeRemaining,
  resolveMainSiteUrl,
  sanitizeExternalUrl,
  validateCustomerLicenseInput,
  validateResellerKeyFormat,
  type LicenseFilter,
  type ResellerDashboardData,
} from './resellerLogic';
import {
  buildCreatePointsPreview,
  buildEditUpgradePreview,
  renderDashboardView,
  type NewlyIssuedKey,
  type ResellerTab,
} from './components/DashboardView';
import { renderSignInView } from './components/SignInView';

interface AppState {
  signedIn: boolean;
  keyInput: string;
  showKey: boolean;
  rememberLogin: boolean;
  restoringSession: boolean;
  savedResellerName: string | null;
  signingIn: boolean;
  signInError: string;
  data: ResellerDashboardData | null;
  activeTab: ResellerTab;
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

const state: AppState = {
  signedIn: false,
  keyInput: '',
  showKey: false,
  rememberLogin: true,
  restoringSession: false,
  savedResellerName: null,
  signingIn: false,
  signInError: '',
  data: null,
  activeTab: 'keys',
  loading: false,
  mobileNavOpen: false,
  createOpen: false,
  createForm: {
    label: '',
    days: '30',
    maxDevices: '1',
  },
  createError: '',
  creating: false,
  newlyIssued: null,
  searchQuery: '',
  statusFilter: 'all',
  expandedLicenseIds: new Set<string>(),
  savingLicenseId: null,
  confirmRegenerateId: null,
  confirmRegenerateClearDevices: false,
  regeneratingLicenseId: null,
  lastRegeneratedId: null,
  resolvingResetId: null,
  toast: null,
};

let toastTimer: number | null = null;
let globalListenersBound = false;
let backgroundSyncInFlight = false;
let lastBackgroundSyncAt = 0;

function resolveMainSiteHref(): string {
  return resolveMainSiteUrl({
    hostname: window.location.hostname,
    pathname: window.location.pathname,
    configuredUrl: import.meta.env.VITE_MAIN_SITE_URL as string | undefined,
  });
}

function showToast(message: string, isError = false): void {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  state.toast = { message, isError };
  render();
  toastTimer = window.setTimeout(() => {
    state.toast = null;
    render();
  }, 5000);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

function handleSessionReset(message: string): void {
  signOutSession();
  state.signedIn = false;
  state.restoringSession = false;
  state.savedResellerName = null;
  state.data = null;
  state.newlyIssued = null;
  state.createOpen = false;
  state.mobileNavOpen = false;
  state.expandedLicenseIds.clear();
  state.signInError = message;
  render();
}

function syncCreatePointsPreviewDom(): void {
  if (!state.data) return;
  const preview = buildCreatePointsPreview(
    state.createForm.days,
    state.createForm.maxDevices,
    state.data.reseller,
    state.data.pointsConfig
  );
  const previewBox = document.getElementById('create-points-preview');
  if (previewBox) {
    previewBox.innerHTML = preview.html;
  }
  const submitBtn = document.getElementById('submit-create-customer') as HTMLButtonElement | null;
  if (submitBtn) {
    submitBtn.disabled = state.creating || !preview.canSubmit;
    submitBtn.textContent = state.creating ? 'Generating key…' : preview.submitLabel;
  }
  const currentDays = Number(state.createForm.days);
  document.querySelectorAll<HTMLButtonElement>('[data-duration-preset]').forEach((btn) => {
    const presetDays = Number(btn.dataset.durationPreset);
    const active = state.createForm.days.trim() !== '' && currentDays === presetDays;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.className = `min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
      active
        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
        : 'border-white/10 bg-[#0D1018] text-[#B8C1D6] hover:border-white/20 hover:text-white'
    }`;
    const ptsSpan = btn.querySelector<HTMLElement>('[data-preset-pts]');
    if (ptsSpan) {
      ptsSpan.className = `font-mono text-[11px] ${active ? 'text-emerald-300' : 'text-[#7F89A1]'}`;
    }
  });
}

async function refreshDashboard(silent = false): Promise<void> {
  if (!state.signedIn) return;
  state.loading = true;
  render();
  try {
    const dashboard = await fetchResellerDashboard();
    state.data = dashboard;
    const defaultDays = Math.min(30, dashboard.reseller.maxDaysPerKey);
    if (!state.createOpen) {
      state.createForm.days = String(defaultDays);
      state.createForm.maxDevices = '1';
    }
    if (!silent) {
      showToast('Reseller workspace synced.');
    }
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      handleSessionReset(err.message);
      return;
    }
    showToast(err instanceof Error ? err.message : 'Unable to refresh workspace.', true);
  } finally {
    state.loading = false;
    render();
  }
}

function openDemoPreview(): void {
  const demoData = enterDemoSession();
  state.signedIn = true;
  state.data = demoData;
  state.signInError = '';
  state.activeTab = 'keys';
  state.createOpen = false;
  state.createForm = {
    label: '',
    days: String(Math.min(30, demoData.reseller.maxDaysPerKey)),
    maxDevices: '1',
  };
  state.newlyIssued = null;
  state.expandedLicenseIds.clear();
  render();
}

function canRunBackgroundSync(): boolean {
  if (!state.signedIn || !state.data || isDemoMode()) return false;
  if (document.hidden || backgroundSyncInFlight || state.loading) return false;
  if (
    state.createOpen ||
    state.creating ||
    state.savingLicenseId ||
    state.regeneratingLicenseId ||
    state.confirmRegenerateId ||
    state.resolvingResetId ||
    state.expandedLicenseIds.size > 0
  ) {
    return false;
  }
  const active = document.activeElement as HTMLElement | null;
  if (
    active &&
    (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT') &&
    active.id !== 'license-search-input'
  ) {
    return false;
  }
  return true;
}

async function syncDashboardInBackground(force = false): Promise<void> {
  if (!canRunBackgroundSync()) return;
  if (!force && Date.now() - lastBackgroundSyncAt < 5000) return;
  backgroundSyncInFlight = true;
  try {
    const dashboard = await fetchResellerDashboard();
    lastBackgroundSyncAt = Date.now();
    if (!state.signedIn || isDemoMode()) return;
    const prevSerialized = state.data ? JSON.stringify(state.data) : '';
    const nextSerialized = JSON.stringify(dashboard);
    if (prevSerialized === nextSerialized) return;
    const active = document.activeElement as HTMLInputElement | null;
    const preserveSearchFocus = active?.id === 'license-search-input';
    const cursorPos = preserveSearchFocus ? (active.selectionStart ?? active.value.length) : null;
    state.data = dashboard;
    render();
    if (preserveSearchFocus) {
      const restored = document.getElementById('license-search-input') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        if (cursorPos !== null) {
          restored.setSelectionRange(cursorPos, cursorPos);
        }
      }
    }
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      handleSessionReset(err.message);
    }
  } finally {
    backgroundSyncInFlight = false;
  }
}

function bindGlobalListenersOnce(): void {
  if (globalListenersBound) return;
  globalListenersBound = true;

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.mobileNavOpen) {
      state.mobileNavOpen = false;
      render();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void syncDashboardInBackground(false);
    }
  });

  window.addEventListener('focus', () => {
    void syncDashboardInBackground(false);
  });

  window.setInterval(() => {
    void syncDashboardInBackground(false);
  }, 20_000);
}

async function attemptRestoreSavedSession(): Promise<void> {
  const preview = getSavedSessionPreview();
  if (!preview) {
    state.restoringSession = false;
    state.savedResellerName = null;
    render();
    return;
  }

  state.restoringSession = true;
  state.savedResellerName = preview.resellerName || null;
  state.signInError = '';
  render();

  try {
    const dashboard = await restoreSavedSession();
    if (!dashboard) {
      state.savedResellerName = null;
      return;
    }
    state.signedIn = true;
    state.savedResellerName = dashboard.reseller.name || preview.resellerName || null;
    state.data = dashboard;
    state.activeTab = 'keys';
    state.createForm = {
      label: '',
      days: String(Math.min(30, dashboard.reseller.maxDaysPerKey)),
      maxDevices: '1',
    };
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      state.savedResellerName = null;
      state.signInError = err.message;
    } else {
      state.savedResellerName = preview.resellerName || 'Reseller account';
      state.signInError = err instanceof Error ? err.message : 'Unable to restore your saved login.';
    }
  } finally {
    state.restoringSession = false;
    render();
  }
}

function bindSignInEvents(): void {
  const input = document.getElementById('reseller-key-input') as HTMLInputElement | null;
  input?.addEventListener('input', () => {
    state.keyInput = input.value;
    if (state.signInError) {
      state.signInError = '';
      document.getElementById('signin-error')?.remove();
    }
  });

  document.getElementById('toggle-key-visibility')?.addEventListener('click', () => {
    state.showKey = !state.showKey;
    render();
    document.getElementById('reseller-key-input')?.focus();
  });

  const rememberCheckbox = document.getElementById('remember-login-checkbox') as HTMLInputElement | null;
  rememberCheckbox?.addEventListener('change', () => {
    state.rememberLogin = rememberCheckbox.checked;
  });

  document.getElementById('retry-saved-login')?.addEventListener('click', () => {
    void attemptRestoreSavedSession();
  });

  document.getElementById('forget-saved-login')?.addEventListener('click', () => {
    forgetSavedSession();
    state.savedResellerName = null;
    state.signInError = '';
    render();
  });

  document.getElementById('enter-demo-btn')?.addEventListener('click', () => {
    openDemoPreview();
  });

  const form = document.getElementById('reseller-signin-form') as HTMLFormElement | null;
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const check = validateResellerKeyFormat(state.keyInput);
    if (!check.ok) {
      state.signInError = check.error || 'Enter a valid RS- reseller license key.';
      render();
      document.getElementById('reseller-key-input')?.focus();
      return;
    }

    state.signingIn = true;
    state.signInError = '';
    render();

    try {
      await loginWithResellerKey(state.keyInput, state.rememberLogin);
      const dashboard = await fetchResellerDashboard();
      state.signedIn = true;
      state.keyInput = '';
      state.showKey = false;
      state.savedResellerName = state.rememberLogin ? dashboard.reseller.name || null : null;
      state.data = dashboard;
      state.activeTab = 'keys';
      state.createForm = {
        label: '',
        days: String(Math.min(30, dashboard.reseller.maxDaysPerKey)),
        maxDevices: '1',
      };
      render();
    } catch (err) {
      state.signInError = err instanceof Error ? err.message : 'Unable to sign in.';
      render();
    } finally {
      state.signingIn = false;
      if (!state.signedIn) {
        render();
      }
    }
  });
}

function bindDashboardEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navTab as ResellerTab | undefined;
      if (!next) return;
      state.activeTab = next;
      state.mobileNavOpen = false;
      render();
    });
  });

  document.getElementById('open-mobile-drawer')?.addEventListener('click', () => {
    state.mobileNavOpen = true;
    render();
  });
  document.getElementById('close-mobile-drawer')?.addEventListener('click', () => {
    state.mobileNavOpen = false;
    render();
  });
  document.getElementById('mobile-drawer-backdrop')?.addEventListener('click', () => {
    state.mobileNavOpen = false;
    render();
  });

  document.getElementById('refresh-dashboard-btn')?.addEventListener('click', () => {
    void refreshDashboard(false);
  });

  document.getElementById('open-create-customer')?.addEventListener('click', () => {
    state.activeTab = 'keys';
    state.createOpen = true;
    state.createError = '';
    state.mobileNavOpen = false;
    render();
    document.getElementById('create-label')?.focus();
  });

  document.getElementById('close-create-panel')?.addEventListener('click', () => {
    state.createOpen = false;
    state.createError = '';
    render();
  });

  const signOut = () => {
    signOutSession();
    state.signedIn = false;
    state.restoringSession = false;
    state.savedResellerName = null;
    state.data = null;
    state.newlyIssued = null;
    state.createOpen = false;
    state.mobileNavOpen = false;
    state.signInError = '';
    state.expandedLicenseIds.clear();
    render();
  };
  document.getElementById('reseller-signout-btn')?.addEventListener('click', signOut);
  document.getElementById('exit-demo-to-login')?.addEventListener('click', signOut);

  // Create customer key form + live points calculator
  const createLabel = document.getElementById('create-label') as HTMLInputElement | null;
  const createDays = document.getElementById('create-days') as HTMLInputElement | null;
  const createDevices = document.getElementById('create-devices') as HTMLInputElement | null;
  createLabel?.addEventListener('input', () => {
    state.createForm.label = createLabel.value;
  });
  createDays?.addEventListener('input', () => {
    state.createForm.days = createDays.value;
    syncCreatePointsPreviewDom();
  });
  createDevices?.addEventListener('input', () => {
    state.createForm.maxDevices = createDevices.value;
    syncCreatePointsPreviewDom();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-duration-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.durationPreset;
      if (preset === undefined) return;
      state.createForm.days = preset;
      if (createDays) {
        createDays.value = preset;
      }
      syncCreatePointsPreviewDom();
    });
  });

  const createForm = document.getElementById('create-customer-form') as HTMLFormElement | null;
  createForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.data) return;

    const draft = {
      label: state.createForm.label.trim(),
      days: Number(state.createForm.days),
      maxDevices: Number(state.createForm.maxDevices),
    };
    const check = validateCustomerLicenseInput(draft, state.data.reseller, {
      mode: 'create',
      pointsConfig: state.data.pointsConfig,
    });
    if (!check.ok) {
      state.createError = check.error || 'Check customer license fields.';
      render();
      return;
    }

    state.creating = true;
    state.createError = '';
    render();
    try {
      const created = await createCustomerLicense(draft);
      state.newlyIssued = {
        id: created.id,
        key: created.key,
        label: draft.label,
        days: draft.days,
        maxDevices: draft.maxDevices,
        pointsCharged: created.pointsCharged,
      };
      state.createOpen = false;
      state.createForm.label = '';
      state.data = await fetchResellerDashboard();
      showToast(`Generated key for ${draft.label} · Deducted ${formatPoints(created.pointsCharged)}.`);
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        handleSessionReset(err.message);
        return;
      }
      state.createError = err instanceof Error ? err.message : 'Could not generate customer key.';
      render();
    } finally {
      state.creating = false;
      render();
    }
  });

  // One-time key reveal actions
  document.getElementById('copy-issued-key')?.addEventListener('click', async () => {
    if (!state.newlyIssued) return;
    const copied = await copyTextToClipboard(state.newlyIssued.key);
    showToast(copied ? 'Customer CD- license key copied.' : 'Copy failed — select the key manually.', !copied);
  });

  document.getElementById('copy-delivery-note')?.addEventListener('click', async () => {
    if (!state.newlyIssued || !state.data) return;
    const msg = buildCustomerKeyMessage({
      brandName: state.data.site.brandName,
      key: state.newlyIssued.key,
      days: state.newlyIssued.days,
      maxDevices: state.newlyIssued.maxDevices,
      activatedAt: state.newlyIssued.activatedAt,
      expiresAt: state.newlyIssued.expiresAt,
      downloadUrl: state.data.site.downloadUrl,
      isRegenerated: state.newlyIssued.kind === 'regenerated',
      devicesCleared: state.newlyIssued.devicesCleared,
    });
    const copied = await copyTextToClipboard(msg);
    showToast(
      copied
        ? state.newlyIssued.kind === 'regenerated'
          ? 'Replacement key recovery message copied.'
          : 'Customer delivery message copied.'
        : 'Copy failed — copy the key manually.',
      !copied
    );
  });

  document.getElementById('dismiss-issued-key')?.addEventListener('click', () => {
    state.newlyIssued = null;
    render();
  });

  // Filter & search
  document.querySelectorAll<HTMLButtonElement>('[data-status-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.statusFilter as LicenseFilter | undefined;
      if (!next) return;
      state.statusFilter = next;
      render();
    });
  });

  const searchInput = document.getElementById('license-search-input') as HTMLInputElement | null;
  searchInput?.addEventListener('input', () => {
    const cursorPos = searchInput.selectionStart ?? searchInput.value.length;
    state.searchQuery = searchInput.value;
    render();
    const restored = document.getElementById('license-search-input') as HTMLInputElement | null;
    if (restored) {
      restored.focus();
      restored.setSelectionRange(cursorPos, cursorPos);
    }
  });

  // Copy saved license key or delivery message from any customer row
  document.querySelectorAll<HTMLButtonElement>('[data-copy-license-key]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state.data) return;
      const id = btn.dataset.copyLicenseKey;
      const lic = state.data.licenses.find((item) => item.id === id);
      if (!lic?.license_key) return;
      const copied = await copyTextToClipboard(lic.license_key);
      showToast(
        copied ? `Copied CD- key for ${lic.label || 'customer'}.` : 'Copy failed — select the key manually.',
        !copied
      );
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-copy-license-msg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state.data) return;
      const id = btn.dataset.copyLicenseMsg;
      const lic = state.data.licenses.find((item) => item.id === id);
      if (!lic?.license_key) return;
      const msg = buildCustomerKeyMessage({
        brandName: state.data.site.brandName,
        key: lic.license_key,
        days: lic.days,
        maxDevices: lic.max_devices,
        activatedAt: lic.activated_at,
        expiresAt: lic.expires_at,
        downloadUrl: state.data.site.downloadUrl,
        isRegenerated: state.lastRegeneratedId === lic.id,
      });
      const copied = await copyTextToClipboard(msg);
      showToast(
        copied ? `Copied customer message for ${lic.label || 'customer'}.` : 'Copy failed — copy the key manually.',
        !copied
      );
    });
  });

  // Regenerate customer license key (preserving remaining time & prior details, 0 pts charged)
  document.querySelectorAll<HTMLButtonElement>('[data-regenerate-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.regeneratePrompt;
      if (!id) return;
      if (state.confirmRegenerateId === id) {
        state.confirmRegenerateId = null;
        state.confirmRegenerateClearDevices = false;
      } else {
        state.confirmRegenerateId = id;
        state.confirmRegenerateClearDevices = false;
      }
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>('[data-regenerate-clear-devices]').forEach((input) => {
    input.addEventListener('change', () => {
      state.confirmRegenerateClearDevices = input.checked;
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-cancel-regenerate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmRegenerateId = null;
      state.confirmRegenerateClearDevices = false;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-confirm-regenerate]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.confirmRegenerate;
      if (!id || state.regeneratingLicenseId) return;
      const clearDevices = state.confirmRegenerateClearDevices;
      state.regeneratingLicenseId = id;
      render();
      try {
        const res = await regenerateCustomerLicenseKey(id, { clearDevices });
        state.confirmRegenerateId = null;
        state.confirmRegenerateClearDevices = false;
        state.lastRegeneratedId = res.id;
        state.newlyIssued = {
          id: res.id,
          key: res.key,
          label: res.label || 'Customer license',
          days: res.days,
          maxDevices: res.maxDevices,
          pointsCharged: 0,
          kind: 'regenerated',
          activatedAt: res.activatedAt,
          expiresAt: res.expiresAt,
          deviceCount: res.deviceCount,
          devicesCleared: res.devicesCleared,
        };
        state.data = await fetchResellerDashboard();
        const remaining = formatTimeRemaining({
          days: res.days,
          activated_at: res.activatedAt,
          expires_at: res.expiresAt,
        });
        showToast(
          `Regenerated CD- key for ${res.label || 'customer'} · Preserved ${remaining}${
            res.devicesCleared ? ' (devices cleared).' : '.'
          }`
        );
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          handleSessionReset(err.message);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not regenerate license key.', true);
      } finally {
        state.regeneratingLicenseId = null;
        render();
      }
    });
  });

  // Expand / collapse customer license row
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-license]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.toggleLicense;
      if (!id) return;
      if (state.expandedLicenseIds.has(id)) {
        state.expandedLicenseIds.delete(id);
      } else {
        state.expandedLicenseIds.add(id);
      }
      render();
    });
  });

  // Inline edit customer license + live upgrade delta preview
  document.querySelectorAll<HTMLFormElement>('[data-edit-license-form]').forEach((form) => {
    const id = form.dataset.editLicenseForm;
    if (!id) return;

    const syncUpgradePreview = () => {
      if (!state.data) return;
      const lic = state.data.licenses.find((item) => item.id === id);
      if (!lic) return;
      const daysInput = form.querySelector<HTMLInputElement>('input[name="days"]');
      const devInput = form.querySelector<HTMLInputElement>('input[name="maxDevices"]');
      const preview = buildEditUpgradePreview(
        lic,
        daysInput?.value ?? String(lic.days),
        devInput?.value ?? String(lic.max_devices),
        state.data.reseller,
        state.data.pointsConfig
      );
      const previewEl = document.getElementById(`edit-upgrade-preview-${id}`);
      if (previewEl) {
        previewEl.innerHTML = preview.html;
      }
      const submitBtn = form.querySelector<HTMLButtonElement>(`[data-edit-submit="${id}"]`);
      if (submitBtn) {
        submitBtn.disabled = state.savingLicenseId === id || !preview.canSubmit;
        submitBtn.textContent = state.savingLicenseId === id ? 'Saving…' : preview.submitLabel;
      }
    };

    form.querySelector<HTMLInputElement>('input[name="days"]')?.addEventListener('input', syncUpgradePreview);
    form.querySelector<HTMLInputElement>('input[name="maxDevices"]')?.addEventListener('input', syncUpgradePreview);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!state.data) return;
      const lic = state.data.licenses.find((item) => item.id === id);
      if (!lic) return;

      const fd = new FormData(form);
      const maxDevices = Number(fd.get('maxDevices'));
      const days = Number(fd.get('days'));
      const message = String(fd.get('message') || '');
      const enabled = fd.get('enabled') === 'on';
      const activeCount = state.data.devices.filter((d) => d.license_id === id).length;

      const check = validateCustomerLicenseInput(
        { label: lic.label, maxDevices, days },
        state.data.reseller,
        {
          mode: 'edit',
          activeDeviceCount: activeCount,
          pointsConfig: state.data.pointsConfig,
          existingLicense: lic,
        }
      );
      if (!check.ok) {
        showToast(check.error || 'Invalid license settings.', true);
        return;
      }

      state.savingLicenseId = id;
      render();
      try {
        const res = await editCustomerLicense({ id, enabled, maxDevices, days, message });
        state.data = await fetchResellerDashboard();
        showToast(
          res.pointsCharged > 0
            ? `Updated ${lic.label || 'license'} · Charged +${formatPoints(res.pointsCharged)} for upgrade.`
            : `Updated ${lic.label || 'customer license'}.`
        );
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          handleSessionReset(err.message);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Unable to save changes.', true);
      } finally {
        state.savingLicenseId = null;
        render();
      }
    });
  });

  // Remove registered device
  document.querySelectorAll<HTMLButtonElement>('[data-remove-device-lic]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const licId = btn.dataset.removeDeviceLic;
      const devId = btn.dataset.removeDeviceId;
      if (!licId || !devId) return;
      btn.disabled = true;
      try {
        await removeCustomerDevice(licId, devId);
        state.data = await fetchResellerDashboard();
        showToast('Device slot removed.');
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          handleSessionReset(err.message);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not remove device.', true);
      } finally {
        render();
      }
    });
  });

  // Resolve reset requests
  document.querySelectorAll<HTMLFormElement>('[data-reset-form]').forEach((form) => {
    const requestId = form.dataset.resetForm;
    if (!requestId) return;

    const runResolve = async (decision: 'approved' | 'declined') => {
      const noteInput = form.querySelector<HTMLInputElement>('input[name="note"]');
      const note = noteInput ? noteInput.value : '';
      state.resolvingResetId = requestId;
      render();
      try {
        await resolveCustomerReset(requestId, decision, note);
        state.data = await fetchResellerDashboard();
        showToast(
          decision === 'approved'
            ? 'Device reset approved. Customer PCs cleared and notice queued.'
            : 'Device reset request declined.'
        );
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          handleSessionReset(err.message);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not update reset request.', true);
      } finally {
        state.resolvingResetId = null;
        render();
      }
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void runResolve('approved');
    });

    form.querySelector<HTMLButtonElement>('[data-decline-reset]')?.addEventListener('click', () => {
      void runResolve('declined');
    });
  });

  // Partner license view installer URL copy
  document.getElementById('copy-installer-url')?.addEventListener('click', async () => {
    if (!state.data) return;
    const safeUrl = sanitizeExternalUrl(state.data.site.downloadUrl, '');
    if (!safeUrl) return;
    const copied = await copyTextToClipboard(safeUrl);
    showToast(copied ? 'Windows installer link copied.' : 'Copy failed.', !copied);
  });
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  bindGlobalListenersOnce();

  if (!state.signedIn || !state.data) {
    root.innerHTML = renderSignInView({
      keyValue: state.keyInput,
      showKey: state.showKey,
      rememberLogin: state.rememberLogin,
      restoring: state.restoringSession,
      savedResellerName: state.savedResellerName,
      submitting: state.signingIn,
      error: state.signInError,
      mainSiteHref: resolveMainSiteHref(),
    });
    bindSignInEvents();
    return;
  }

  root.innerHTML = renderDashboardView({
    data: state.data,
    activeTab: state.activeTab,
    demoMode: isDemoMode(),
    loading: state.loading,
    mobileNavOpen: state.mobileNavOpen,
    createOpen: state.createOpen,
    createForm: state.createForm,
    createError: state.createError,
    creating: state.creating,
    newlyIssued: state.newlyIssued,
    searchQuery: state.searchQuery,
    statusFilter: state.statusFilter,
    expandedLicenseIds: state.expandedLicenseIds,
    savingLicenseId: state.savingLicenseId,
    confirmRegenerateId: state.confirmRegenerateId,
    confirmRegenerateClearDevices: state.confirmRegenerateClearDevices,
    regeneratingLicenseId: state.regeneratingLicenseId,
    lastRegeneratedId: state.lastRegeneratedId,
    resolvingResetId: state.resolvingResetId,
    toast: state.toast,
  });
  bindDashboardEvents();
}

function bootstrap(): void {
  const params = new URLSearchParams(window.location.search);
  if (params.get('autostart') === '1') {
    openDemoPreview();
    return;
  }
  if (getSavedSessionPreview()) {
    void attemptRestoreSavedSession();
    return;
  }
  render();
}

bootstrap();
