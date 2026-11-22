import './styles.css';
import { api, AppSettings, LicenseDetails, LicenseStatus } from './api';
import { openLicenseModal } from './licenseModal';
import { escapeHtml, hasUnreadResetNotification, shouldRunAutoUpdateCheck } from './webRuntime';

const PLATFORMS = [
  { name: 'All', color: '#6c52e8' },
  { name: 'Instagram', color: '#e1306c' },
  { name: 'YouTube', color: '#e62117' },
  { name: 'TikTok', color: '#14b8a6' },
];

const QUALITY_VALUES = ['Best', '1080p', '720p'] as const;

const app = document.getElementById('app')!;
let settings: AppSettings;
let activeTab = 0;
const drafts = PLATFORMS.map(() => ({ url: '', fileName: '' }));
const logs: string[] = [];
let showLogs = false;
let currentJobId: string | null = null;
let audioOnlyChecked = false;
let playlistChecked = false;
let listenersBound = false;
let autoUpdateCheckedThisSession = false;
let checkingUpdates = false;
let licenseDetails: LicenseDetails | null = null;
let resetPollTimer: ReturnType<typeof setInterval> | null = null;

let progressState = {
  stage: 'Ready when you are',
  detail: 'Paste a link above to start downloading.',
  percent: 0,
  percentLabel: '',
};

function renderActivation(message = '') {
  app.innerHTML = `
    <main class="card" style="max-width:480px;margin:90px auto;">
      <div class="brand" style="margin-bottom:16px;">
        <div class="logo" aria-hidden="true">↓</div>
        <div>
          <h2>Activate Clip Downloader</h2>
          <div class="subtitle">An internet connection is required each time the app opens.</div>
        </div>
      </div>
      <div class="row">
        <input id="keyInput" class="grow" type="password" aria-label="License key" placeholder="Enter your CD-... license key" />
      </div>
      <div class="row" style="justify-content:flex-end;">
        <button id="activateBtn" class="btn primary">Activate</button>
      </div>
      <div id="licenseMsg" class="error" role="alert">${escapeHtml(message)}</div>
    </main>
  `;
  const btn = document.getElementById('activateBtn') as HTMLButtonElement;
  const input = document.getElementById('keyInput') as HTMLInputElement;
  const msg = document.getElementById('licenseMsg')!;
  const submit = async () => {
    btn.disabled = true;
    msg.textContent = 'Checking your license...';
    try {
      const res = await api.activateLicense(input.value);
      if (res.active) {
        await startMain(res);
      } else {
        msg.textContent = res.message || 'This license is not active.';
        btn.disabled = false;
      }
    } catch (err) {
      msg.textContent = err instanceof Error ? err.message : String(err);
      btn.disabled = false;
    }
  };
  btn.onclick = submit;
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !btn.disabled) submit();
  };
}

function captureCurrentInputs() {
  const urlEl = document.getElementById('urlInput') as HTMLInputElement | null;
  const nameEl = document.getElementById('nameInput') as HTMLInputElement | null;
  const audioEl = document.getElementById('audioOnly') as HTMLInputElement | null;
  const playlistEl = document.getElementById('playlistChk') as HTMLInputElement | null;
  const qualityEl = document.getElementById('qualitySel') as HTMLSelectElement | null;

  if (urlEl) drafts[activeTab].url = urlEl.value;
  if (nameEl) drafts[activeTab].fileName = nameEl.value;
  if (audioEl) audioOnlyChecked = audioEl.checked;
  if (playlistEl) playlistChecked = playlistEl.checked;
  if (qualityEl && settings) {
    const idx = QUALITY_VALUES.indexOf(qualityEl.value as (typeof QUALITY_VALUES)[number]);
    if (idx >= 0) settings.QualityIndex = idx;
  }
}

function updateProgressDOM() {
  const s = document.getElementById('statusText');
  const d = document.getElementById('detailText');
  const pct = document.getElementById('percentText');
  const fill = document.getElementById('progressFill') as HTMLElement | null;
  if (s) s.textContent = progressState.stage;
  if (d) d.textContent = progressState.detail;
  if (pct) pct.textContent = progressState.percentLabel;
  if (fill) fill.style.width = `${Math.min(100, Math.max(0, progressState.percent))}%`;
}

function openBrowserFolderDialog() {
  const existing = document.getElementById('folderDialog') as HTMLDialogElement | null;
  if (existing) existing.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'folderDialog';
  dialog.style.cssText = 'border:none;background:transparent;padding:0;margin:auto;max-width:460px;width:90%;color:var(--text);';
  dialog.innerHTML = `
    <div class="card" style="margin:0;">
      <h2 style="font-size:16px;margin-bottom:10px;">Change download folder</h2>
      <div class="row">
        <input id="folderPathInput" class="grow" aria-label="Download folder path" value="${escapeHtml(settings.DownloadFolder)}" />
      </div>
      <div class="row" style="justify-content:flex-end;margin-bottom:0;">
        <button id="cancelFolderBtn" class="btn" type="button">Cancel</button>
        <button id="saveFolderBtn" class="btn primary" type="button">Save folder</button>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);
  dialog.showModal();

  const pathInput = dialog.querySelector('#folderPathInput') as HTMLInputElement;
  const cancelBtn = dialog.querySelector('#cancelFolderBtn') as HTMLButtonElement;
  const saveBtn = dialog.querySelector('#saveFolderBtn') as HTMLButtonElement;

  cancelBtn.onclick = () => {
    dialog.close();
    dialog.remove();
  };
  saveBtn.onclick = async () => {
    const nextPath = pathInput.value.trim();
    if (!nextPath) return;
    settings.DownloadFolder = nextPath;
    settings.FolderSlots[settings.SelectedFolderSlot] = nextPath;
    await api.saveSettings(settings);
    dialog.close();
    dialog.remove();
    renderMain();
  };
}

function syncResetPolling() {
  const isPending = licenseDetails?.resetRequest?.status === 'pending';
  if (isPending && !resetPollTimer) {
    resetPollTimer = setInterval(() => {
      void refreshLicenseDetails(true);
    }, 30_000);
  } else if (!isPending && resetPollTimer) {
    clearInterval(resetPollTimer);
    resetPollTimer = null;
  }
}

async function refreshLicenseDetails(rerenderIfChanged = true) {
  try {
    const prevUnread = hasUnreadResetNotification(licenseDetails);
    const prevStatus = licenseDetails?.resetRequest?.status ?? null;
    const fresh = await api.getLicenseDetails();
    licenseDetails = fresh;
    syncResetPolling();
    const nextUnread = hasUnreadResetNotification(fresh);
    const nextStatus = fresh.resetRequest?.status ?? null;
    if (rerenderIfChanged && (prevUnread !== nextUnread || prevStatus !== nextStatus)) {
      captureCurrentInputs();
      renderMain();
    }
  } catch {
    // Keep existing cached license details on transient network failures
  }
}

function renderResetNotificationBanner(): string {
  if (!hasUnreadResetNotification(licenseDetails) || !licenseDetails?.resetRequest) {
    return '';
  }
  const req = licenseDetails.resetRequest;
  const approved = req.status === 'approved';
  const title = approved
    ? 'Device reset approved'
    : 'Device reset request declined';
  const body = approved
    ? 'Your registered devices have been cleared. You can now activate Clip Downloader on your new PC using your license key.'
    : 'Your device reset request was not approved at this time.';
  const noteHtml = req.adminNote
    ? `<div class="notif-banner-note"><strong>Admin note:</strong> ${escapeHtml(req.adminNote)}</div>`
    : '';
  return `
    <section class="notif-banner ${approved ? 'approved' : 'declined'}" role="status" aria-live="polite">
      <div class="notif-banner-body">
        <div class="notif-banner-title">${escapeHtml(title)}</div>
        <div class="notif-banner-text">${escapeHtml(body)}</div>
        ${noteHtml}
      </div>
      <div class="notif-banner-actions">
        <button id="viewLicenseFromBannerBtn" class="btn" type="button">View license</button>
        <button id="dismissResetNotifBtn" class="btn primary" type="button">Dismiss</button>
      </div>
    </section>
  `;
}

function showLicenseDialog() {
  openLicenseModal({
    getDetails: () => licenseDetails,
    onDetailsUpdated: (next) => {
      const prevUnread = hasUnreadResetNotification(licenseDetails);
      const nextUnread = hasUnreadResetNotification(next);
      licenseDetails = next;
      syncResetPolling();
      if (prevUnread !== nextUnread) {
        captureCurrentInputs();
        renderMain();
      }
    },
  });
}

function renderMain() {
  document.documentElement.setAttribute('data-theme', settings.Theme);
  const tab = PLATFORMS[activeTab];
  const draft = drafts[activeTab];
  const escapedLogs = logs.slice(-100).map((line) => escapeHtml(line)).join('<br/>');
  const unreadNotif = hasUnreadResetNotification(licenseDetails);
  const unreadDeclined = unreadNotif && licenseDetails?.resetRequest?.status === 'declined';

  app.innerHTML = `
    <header class="header">
      <div class="brand">
        <div class="logo" aria-hidden="true">↓</div>
        <div>
          <h1>Clip Downloader</h1>
          <div class="subtitle">Paste a link. Save your next clip.</div>
        </div>
      </div>
      <div class="header-actions">
        <button id="licenseBtn" class="btn license-btn" type="button" aria-label="${unreadNotif ? 'License (new update)' : 'License'}">
          License
          ${unreadNotif ? `<span class="notif-dot ${unreadDeclined ? 'declined' : ''}" aria-hidden="true"></span>` : ''}
        </button>
        <button id="themeBtn" class="btn" type="button">${settings.Theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <span class="pill">v2.0.1</span>
      </div>
    </header>

    <main>
      ${renderResetNotificationBanner()}
      <div class="card">
        <div class="tabs" role="tablist" aria-label="Platform">
          ${PLATFORMS.map((p, i) => `
            <button class="tab ${i === activeTab ? 'active' : ''}" role="tab" aria-selected="${i === activeTab ? 'true' : 'false'}" data-tab="${i}">
              <span class="dot" style="background:${p.color}" aria-hidden="true"></span>${p.name}
            </button>
          `).join('')}
        </div>
        <div class="row">
          <input id="urlInput" class="grow" aria-label="Video link" placeholder="${activeTab === 0 ? 'Paste video or playlist link...' : `Paste ${tab.name} video link...`}" value="${escapeHtml(draft.url)}" />
          <button id="pasteBtn" class="btn">Paste</button>
        </div>
        <div class="row">
          <input id="nameInput" class="grow" aria-label="Custom file name" placeholder="Custom file name (optional)" value="${escapeHtml(draft.fileName)}" />
          <select id="qualitySel" aria-label="Video quality">
            <option value="Best" ${settings.QualityIndex === 0 ? 'selected' : ''}>Best available</option>
            <option value="1080p" ${settings.QualityIndex === 1 ? 'selected' : ''}>Up to 1080p</option>
            <option value="720p" ${settings.QualityIndex === 2 ? 'selected' : ''}>Up to 720p</option>
          </select>
          <label style="display:flex;gap:6px;align-items:center;font-size:13px;"><input id="audioOnly" type="checkbox" ${audioOnlyChecked ? 'checked' : ''} /> MP3 audio</label>
          <label style="display:flex;gap:6px;align-items:center;font-size:13px;"><input id="playlistChk" type="checkbox" ${playlistChecked ? 'checked' : ''} /> Playlist</label>
        </div>
        <div class="row">
          <select id="slotSel" aria-label="Folder slot">
            ${settings.FolderSlotNames.map((n, i) => `<option value="${i}" ${i === settings.SelectedFolderSlot ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
          </select>
          <div class="subtitle" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Save to ${escapeHtml(settings.DownloadFolder)}</div>
          <button id="openBtn" class="btn">Open folder</button>
          <button id="changeBtn" class="btn">Change</button>
        </div>
        <div class="row" style="margin-bottom:0;">
          <button id="downloadBtn" class="btn primary" ${currentJobId ? 'disabled' : ''}>Download clip</button>
          <button id="cancelBtn" class="btn" ${currentJobId ? '' : 'disabled'}>Cancel</button>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong id="statusText">${escapeHtml(progressState.stage)}</strong>
          <span id="percentText" class="subtitle">${escapeHtml(progressState.percentLabel)}</span>
        </div>
        <div class="progress-track"><div id="progressFill" class="progress-fill" style="width:${Math.min(100, Math.max(0, progressState.percent))}%"></div></div>
        <div id="detailText" class="subtitle">${escapeHtml(progressState.detail)}</div>
        <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <button id="toggleLogs" class="btn" aria-expanded="${showLogs ? 'true' : 'false'}">${showLogs ? 'Hide details' : 'Show details'}</button>
          <div style="display:flex;align-items:center;gap:12px;">
            <label style="display:flex;gap:6px;align-items:center;font-size:13px;cursor:pointer;">
              <input id="autoUpdateAppChk" type="checkbox" ${settings.AutoUpdateApp ? 'checked' : ''} /> Auto-update app
            </label>
            <button id="updateBtn" class="btn">Check app updates</button>
          </div>
        </div>
        ${showLogs ? `<div id="consoleBox" class="console">${escapedLogs || 'No engine output yet.'}</div>` : ''}
      </div>
    </main>
  `;

  document.querySelectorAll('[data-tab]').forEach((el) => {
    (el as HTMLButtonElement).onclick = () => {
      captureCurrentInputs();
      activeTab = Number((el as HTMLElement).dataset.tab);
      renderMain();
    };
  });

  (document.getElementById('licenseBtn') as HTMLButtonElement).onclick = () => {
    showLicenseDialog();
  };

  const bannerLicenseBtn = document.getElementById('viewLicenseFromBannerBtn') as HTMLButtonElement | null;
  if (bannerLicenseBtn) {
    bannerLicenseBtn.onclick = () => {
      showLicenseDialog();
    };
  }

  const dismissNotifBtn = document.getElementById('dismissResetNotifBtn') as HTMLButtonElement | null;
  if (dismissNotifBtn) {
    dismissNotifBtn.onclick = async () => {
      const reqId = licenseDetails?.resetRequest?.id;
      if (!reqId) return;
      dismissNotifBtn.disabled = true;
      try {
        licenseDetails = await api.getLicenseDetails(reqId);
      } catch {
        if (licenseDetails?.resetRequest) {
          licenseDetails = {
            ...licenseDetails,
            resetRequest: { ...licenseDetails.resetRequest, notified: true },
          };
        }
      } finally {
        syncResetPolling();
        captureCurrentInputs();
        renderMain();
      }
    };
  }

  (document.getElementById('themeBtn') as HTMLButtonElement).onclick = async () => {
    captureCurrentInputs();
    settings.Theme = settings.Theme === 'dark' ? 'light' : 'dark';
    await api.saveSettings(settings);
    renderMain();
  };

  (document.getElementById('pasteBtn') as HTMLButtonElement).onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const urlEl = document.getElementById('urlInput') as HTMLInputElement;
      urlEl.value = text.trim();
      drafts[activeTab].url = urlEl.value;
    } catch {
      progressState.detail = 'Clipboard access was blocked by the browser. Paste directly into the link field.';
      updateProgressDOM();
    }
  };

  (document.getElementById('qualitySel') as HTMLSelectElement).onchange = async (e) => {
    const val = (e.target as HTMLSelectElement).value as (typeof QUALITY_VALUES)[number];
    const idx = QUALITY_VALUES.indexOf(val);
    if (idx >= 0) {
      settings.QualityIndex = idx;
      await api.saveSettings(settings);
    }
  };

  (document.getElementById('slotSel') as HTMLSelectElement).onchange = async (e) => {
    captureCurrentInputs();
    settings.SelectedFolderSlot = Number((e.target as HTMLSelectElement).value);
    if (settings.FolderSlots[settings.SelectedFolderSlot]) {
      settings.DownloadFolder = settings.FolderSlots[settings.SelectedFolderSlot];
    }
    await api.saveSettings(settings);
    renderMain();
  };

  (document.getElementById('openBtn') as HTMLButtonElement).onclick = async () => {
    const opened = await api.openFolder(settings.DownloadFolder);
    if (!opened) {
      progressState.detail = `Folder path: ${settings.DownloadFolder} (native file explorer is available in the desktop app).`;
      updateProgressDOM();
    }
  };

  (document.getElementById('changeBtn') as HTMLButtonElement).onclick = async () => {
    captureCurrentInputs();
    if (api.isDesktop()) {
      const picked = await api.pickFolder(settings.DownloadFolder);
      if (picked) {
        settings.DownloadFolder = picked;
        settings.FolderSlots[settings.SelectedFolderSlot] = picked;
        await api.saveSettings(settings);
        renderMain();
      }
    } else {
      openBrowserFolderDialog();
    }
  };

  (document.getElementById('toggleLogs') as HTMLButtonElement).onclick = () => {
    captureCurrentInputs();
    showLogs = !showLogs;
    renderMain();
  };

  (document.getElementById('autoUpdateAppChk') as HTMLInputElement).onchange = async (e) => {
    settings.AutoUpdateApp = (e.target as HTMLInputElement).checked;
    await api.saveSettings(settings);
  };

  (document.getElementById('updateBtn') as HTMLButtonElement).onclick = () => {
    void runAppUpdateCheck(false);
  };

  (document.getElementById('downloadBtn') as HTMLButtonElement).onclick = async () => {
    captureCurrentInputs();
    const url = drafts[activeTab].url.trim();
    const fileName = drafts[activeTab].fileName.trim() || null;
    const quality = (document.getElementById('qualitySel') as HTMLSelectElement).value;
    const audio_only = audioOnlyChecked;
    const playlist = playlistChecked;

    currentJobId = crypto.randomUUID();
    progressState = {
      stage: 'Starting download...',
      detail: 'Validating link and preparing download engine...',
      percent: 0,
      percentLabel: '0%',
    };
    renderMain();
    try {
      await api.startDownload({
        id: currentJobId,
        url,
        folder: settings.DownloadFolder,
        quality,
        audio_only,
        playlist,
        file_name: fileName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      progressState.stage = msg === 'Download cancelled.' ? 'Cancelled' : 'Download failed';
      progressState.detail = msg;
      updateProgressDOM();
    } finally {
      currentJobId = null;
      const dlBtn = document.getElementById('downloadBtn') as HTMLButtonElement | null;
      const cancelBtn = document.getElementById('cancelBtn') as HTMLButtonElement | null;
      if (dlBtn) dlBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = true;
    }
  };

  (document.getElementById('cancelBtn') as HTMLButtonElement).onclick = async () => {
    if (currentJobId) await api.cancelDownload(currentJobId);
  };
}

async function runAppUpdateCheck(isBackground: boolean) {
  if (checkingUpdates) return;
  if (isBackground && currentJobId) return;
  checkingUpdates = true;
  if (!isBackground) {
    progressState.stage = 'Checking for updates...';
    updateProgressDOM();
  }
  try {
    const update = await api.checkAppUpdates();
    if (update) {
      if (isBackground && currentJobId) return;
      progressState.stage = `Installing v${update.version}...`;
      progressState.detail = 'Downloading and installing signed app update...';
      updateProgressDOM();
      await update.downloadAndInstall();
    } else if (!isBackground) {
      progressState.stage = 'You are up to date';
      updateProgressDOM();
    }
  } catch (err) {
    if (!isBackground) {
      progressState.stage = 'Update check failed';
      progressState.detail = err instanceof Error ? err.message : String(err);
      updateProgressDOM();
    }
  } finally {
    checkingUpdates = false;
  }
}

async function startMain(initialStatus?: LicenseStatus | null) {
  settings = await api.loadSettings();
  if (initialStatus && typeof initialStatus.days === 'number' && typeof initialStatus.max_devices === 'number') {
    licenseDetails = {
      active: initialStatus.active,
      status: initialStatus.status,
      days: initialStatus.days,
      maxDevices: initialStatus.max_devices,
      activeDevices: initialStatus.active_devices ?? 1,
      activatedAt: initialStatus.activated_at ?? null,
      expiresAt: initialStatus.expires_at ?? null,
      resetRequest: initialStatus.reset_request ?? null,
    };
    syncResetPolling();
  }
  if (!listenersBound) {
    listenersBound = true;
    await api.onProgress((p) => {
      progressState.stage = p.stage;
      progressState.detail = p.detail;
      if (typeof p.percent === 'number') {
        progressState.percent = p.percent;
        progressState.percentLabel = `${Math.round(p.percent)}%`;
      }
      updateProgressDOM();
    });
    await api.onLog((l) => {
      logs.push(l.line);
      const box = document.getElementById('consoleBox');
      if (box) {
        box.innerHTML = logs.slice(-100).map((line) => escapeHtml(line)).join('<br/>');
        box.scrollTop = box.scrollHeight;
      }
    });
  }
  renderMain();
  void refreshLicenseDetails(true);
  if (shouldRunAutoUpdateCheck(settings, autoUpdateCheckedThisSession)) {
    autoUpdateCheckedThisSession = true;
    void runAppUpdateCheck(true);
  }
}

(async () => {
  try {
    const saved = await api.autoValidateLicense();
    if (saved && saved.active) {
      await startMain(saved);
      return;
    }
    renderActivation(saved ? saved.message : '');
  } catch (err) {
    renderActivation(err instanceof Error ? err.message : String(err));
  }
})();
