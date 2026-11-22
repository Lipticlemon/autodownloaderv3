import './styles.css';
import { api, AppSettings } from './api';
import { escapeHtml, shouldRunAutoUpdateCheck } from './webRuntime';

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
        await startMain();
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

function renderMain() {
  document.documentElement.setAttribute('data-theme', settings.Theme);
  const tab = PLATFORMS[activeTab];
  const draft = drafts[activeTab];
  const escapedLogs = logs.slice(-100).map((line) => escapeHtml(line)).join('<br/>');

  app.innerHTML = `
    <header class="header">
      <div class="brand">
        <div class="logo" aria-hidden="true">↓</div>
        <div>
          <h1>Clip Downloader</h1>
          <div class="subtitle">Paste a link. Save your next clip.</div>
        </div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <button id="themeBtn" class="btn">${settings.Theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <span class="pill">v2.0.1</span>
      </div>
    </header>

    <main>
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

async function startMain() {
  settings = await api.loadSettings();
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
  if (shouldRunAutoUpdateCheck(settings, autoUpdateCheckedThisSession)) {
    autoUpdateCheckedThisSession = true;
    void runAppUpdateCheck(true);
  }
}

(async () => {
  try {
    const saved = await api.autoValidateLicense();
    if (saved && saved.active) {
      await startMain();
      return;
    }
    renderActivation(saved ? saved.message : '');
  } catch (err) {
    renderActivation(err instanceof Error ? err.message : String(err));
  }
})();
