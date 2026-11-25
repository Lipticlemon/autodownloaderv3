import './styles.css';
import { installProductionWebViewLockdown } from './antiTamper';
import {
  api,
  AppSettings,
  HistoryEntry,
  LibraryVideo,
  LicenseDetails,
  LicenseStatus,
  QueueItem,
  ReferralStatus,
  UiPreferences,
} from './api';
import {
  CURRENT_APP_VERSION,
  detectPlatformFromUrl,
  extractFirstDownloadableUrl,
  formatBytes,
  formatDuration,
  generatePosterDataUri,
  LibraryFilterState,
  normalizeComparePath,
  validateSlotName,
} from './appLogic';
import {
  bindFloatingWebDrag,
  renderFloatingFeatureCallout,
  renderFloatingWindow,
} from './floatingWindow';
import { renderLibraryView } from './libraryView';
import { openLicenseModal } from './licenseModal';
import { closeLibraryMediaPlayer, mountEmbeddedMediaPlayer } from './mediaPlayer';
import { openReferralModal } from './referralModal';
import { renderSettingsView } from './settingsView';
import { playDownloadCompleteSound } from './soundEffects';
import { activateMandatoryUpdateLockout, isUpdateLockoutActive } from './updateOverlay';
import {
  escapeHtml,
  getExpiringSoonDays,
  hasUnreadResetNotification,
  normalizeFileName,
  parseBatchUrls,
  prependHistory,
  summarizeUrlLabel,
  validateReferralCode,
  validateTrimRange,
} from './webRuntime';

const PLATFORMS = [
  { name: 'All', color: '#635bff' },
  { name: 'Instagram', color: '#e1306c' },
  { name: 'YouTube', color: '#e62117' },
  { name: 'TikTok', color: '#14b8a6' },
];

const QUALITY_VALUES = ['Best', '1080p', '720p'] as const;
const WEBSITE_PRICING_URL = 'https://clip-downloader.digital-world-9896a4.workers.dev/#pricing';

type AccessMode = 'licensed' | 'referral';
type MainView = 'downloader' | 'library' | 'player' | 'settings';
type LowerPanelTab = 'queue' | 'history' | 'logs';

const app = document.getElementById('app')!;
let settings: AppSettings;
let accessMode: AccessMode = 'licensed';
let currentView: MainView = 'downloader';
let activeTab = 0;
let lowerTab: LowerPanelTab = 'queue';
const drafts = PLATFORMS.map(() => ({ url: '', fileName: '', trimStart: '', trimEnd: '' }));
const logs: string[] = [];
let queueItems: QueueItem[] = [];
let historyEntries: HistoryEntry[] = [];
let libraryItems: LibraryVideo[] = [];
let currentJobId: string | null = null;
let queueRunning = false;
let stopQueueRequested = false;
let audioOnlyChecked = false;
let playlistChecked = false;
let editorReadyChecked = false;
let listenersBound = false;
let checkingUpdates = false;
let manualCheckingUpdates = false;
let updateStatusText = '';
let licenseDetails: LicenseDetails | null = null;
let referralStatus: ReferralStatus | null = null;
let expiryBannerDismissed = false;
let resetPollTimer: ReturnType<typeof setInterval> | null = null;
let explorerSyncTimer: ReturnType<typeof setInterval> | null = null;
let updatePollTimer: ReturnType<typeof setInterval> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

// Library UI state
let libraryFilter: LibraryFilterState = {
  query: '',
  slotIndex: 'all',
  mediaType: 'all',
  sortBy: 'newest',
};
let confirmDeleteId: string | null = null;
let deletingId: string | null = null;
let librarySyncing = false;
let lastSyncMessage = 'Synced with File Explorer';
let activePlayerVideoId: string | null = null;
let lastCompletedVideo: LibraryVideo | null = null;
let unmountEmbeddedPlayer: (() => void) | null = null;

// Settings UI state
let slotEditError = '';
let settingsSavedNotice = '';

// Floating Quick-Paste Window state
let floatingMode = false;
let floatingDraftUrl = '';
let floatingLastSavedFolder: string | null = null;
let floatingWebPosition: { x: number; y: number } | null = null;
let unbindFloatingDrag: (() => void) | null = null;

let progressState = {
  stage: 'Ready',
  detail: 'Paste one or multiple video links above to start downloading or build a queue.',
  percent: 0,
  percentLabel: '',
};

function showToast(message: string, isError = false) {
  const existing = document.getElementById('appToast');
  if (existing) existing.remove();
  if (toastTimer) clearTimeout(toastTimer);

  const el = document.createElement('div');
  el.id = 'appToast';
  el.className = `toast-banner ${isError ? 'error' : ''}`;
  el.setAttribute('role', isError ? 'alert' : 'status');
  el.textContent = message;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => {
    el.remove();
  }, 3600);
}

function renderActivation(message = '') {
  app.innerHTML = `
    <div class="activation-wrap">
      <main class="card activation-card">
        <div class="sidebar-brand" style="padding:0;margin-bottom:16px;">
          <div class="logo" aria-hidden="true">↓</div>
          <div>
            <h2 style="font-size:18px;font-weight:700;">Activate Clip Downloader</h2>
            <div class="subtitle">Use your license key, or start free with referral clip credits.</div>
          </div>
        </div>
        <div class="row">
          <input id="keyInput" class="grow" type="password" aria-label="License key" placeholder="Enter your CD-... license key" />
        </div>
        <div class="row" style="justify-content:flex-end;margin-bottom:4px;">
          <button id="activateBtn" class="btn primary" type="button">Activate license</button>
        </div>
        <div id="licenseMsg" class="error" role="alert">${escapeHtml(message)}</div>

        <div class="ref-divider"><span>Or start with free referral clips</span></div>
        <p class="subtitle" style="margin-bottom:10px;">
          Every new PC includes starter free clip downloads. Enter a friend's referral code below for extra bonus clips, or skip straight in.
        </p>
        <div class="row">
          <input id="activationRefCode" class="grow" type="text" maxlength="16" aria-label="Friend referral code (optional)" placeholder="Friend's referral code (optional, e.g. REF-ABC123)" />
        </div>
        <div class="row" style="justify-content:space-between;margin-bottom:0;">
          <span class="subtitle" id="referralEntryHint">Share your code inside the app to earn +5 clips per friend.</span>
          <button id="continueReferralBtn" class="btn" type="button">Use free referral clips</button>
        </div>
        <div id="referralEntryMsg" class="error" role="alert"></div>
      </main>
    </div>
  `;

  const btn = document.getElementById('activateBtn') as HTMLButtonElement;
  const input = document.getElementById('keyInput') as HTMLInputElement;
  const msg = document.getElementById('licenseMsg')!;
  const refInput = document.getElementById('activationRefCode') as HTMLInputElement;
  const refBtn = document.getElementById('continueReferralBtn') as HTMLButtonElement;
  const refMsg = document.getElementById('referralEntryMsg')!;

  const submitLicense = async () => {
    btn.disabled = true;
    refBtn.disabled = true;
    msg.textContent = 'Checking your license...';
    refMsg.textContent = '';
    try {
      const res = await api.activateLicense(input.value);
      if (res.status === 'update_required') {
        activateMandatoryUpdateLockout({
          updateRequired: true,
          currentVersion: CURRENT_APP_VERSION,
          latestVersion: res.min_version || 'latest',
          releaseNotes: '',
          downloadUrl: null,
          reason: res.message || 'This version of Clip Downloader is outdated and disabled for security.',
        });
        return;
      }
      if (res.active) {
        await startMain(res, 'licensed');
      } else {
        msg.textContent = res.message || 'This license is not active.';
        btn.disabled = false;
        refBtn.disabled = false;
      }
    } catch (err) {
      msg.textContent = err instanceof Error ? err.message : String(err);
      btn.disabled = false;
      refBtn.disabled = false;
    }
  };

  const enterReferralMode = async () => {
    btn.disabled = true;
    refBtn.disabled = true;
    refMsg.textContent = '';
    msg.textContent = '';
    const optionalCode = refInput.value.trim();
    try {
      if (optionalCode) {
        const cleanCode = validateReferralCode(optionalCode);
        const redeemed = await api.redeemReferralCode(cleanCode);
        referralStatus = redeemed.status;
      } else {
        referralStatus = await api.getReferralStatus();
      }
      await startMain(null, 'referral');
    } catch (err) {
      refMsg.textContent = err instanceof Error ? err.message : String(err);
      btn.disabled = false;
      refBtn.disabled = false;
    }
  };

  btn.onclick = submitLicense;
  refBtn.onclick = enterReferralMode;
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !btn.disabled) void submitLicense();
  };
  refInput.onkeydown = (e) => {
    if (e.key === 'Enter' && !refBtn.disabled) void enterReferralMode();
  };
}

function captureCurrentInputs() {
  const urlEl = document.getElementById('urlInput') as HTMLTextAreaElement | null;
  const nameEl = document.getElementById('nameInput') as HTMLInputElement | null;
  const trimStartEl = document.getElementById('trimStart') as HTMLInputElement | null;
  const trimEndEl = document.getElementById('trimEnd') as HTMLInputElement | null;
  const audioEl = document.getElementById('audioOnly') as HTMLInputElement | null;
  const playlistEl = document.getElementById('playlistChk') as HTMLInputElement | null;
  const editorEl = document.getElementById('editorReadyChk') as HTMLInputElement | null;
  const qualityEl = document.getElementById('qualitySel') as HTMLSelectElement | null;

  if (urlEl) drafts[activeTab].url = urlEl.value;
  if (nameEl) drafts[activeTab].fileName = nameEl.value;
  if (trimStartEl) drafts[activeTab].trimStart = trimStartEl.value;
  if (trimEndEl) drafts[activeTab].trimEnd = trimEndEl.value;
  if (audioEl) audioOnlyChecked = audioEl.checked;
  if (playlistEl) playlistChecked = playlistEl.checked;
  if (editorEl) editorReadyChecked = editorEl.checked;
  if (qualityEl && settings) {
    const idx = QUALITY_VALUES.indexOf(qualityEl.value as (typeof QUALITY_VALUES)[number]);
    if (idx >= 0) settings.QualityIndex = idx;
  }
}

function updateProgressDOM() {
  const pctWidth = `${Math.min(100, Math.max(0, progressState.percent))}%`;
  const s = document.getElementById('statusText');
  const d = document.getElementById('detailText');
  const pct = document.getElementById('percentText');
  const fill = document.getElementById('progressFill') as HTMLElement | null;
  if (s) s.textContent = progressState.stage;
  if (d) d.textContent = progressState.detail;
  if (pct) pct.textContent = progressState.percentLabel;
  if (fill) fill.style.width = pctWidth;

  const fs = document.getElementById('floatingStatusText');
  const fd = document.getElementById('floatingDetailText');
  const fpct = document.getElementById('floatingPercentText');
  const ffill = document.getElementById('floatingProgressFill') as HTMLElement | null;
  if (fs) fs.textContent = progressState.stage;
  if (fd) {
    fd.textContent = progressState.detail;
    fd.setAttribute('title', progressState.detail);
  }
  if (fpct) fpct.textContent = progressState.percentLabel;
  if (ffill) ffill.style.width = pctWidth;
}

async function toggleFloatingMode(enable: boolean) {
  if (isUpdateLockoutActive()) return;
  if (enable) {
    captureCurrentInputs();
  }
  try {
    floatingMode = await api.setFloatingMode(enable);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not switch Floating Window mode.', true);
    return;
  }
  if (floatingMode) {
    if (progressState.stage === 'Ready') {
      progressState.detail = 'Paste or drop a link above to download straight to your active folder.';
    }
  }
  renderMain();
  if (floatingMode) {
    const input = document.getElementById('floatingUrlInput') as HTMLInputElement | null;
    if (input) {
      input.focus();
      input.select();
    }
  }
}

async function submitFloatingUrl(rawText: string) {
  const cleanUrl = extractFirstDownloadableUrl(rawText);
  if (!cleanUrl) {
    progressState.stage = 'Paste a valid link';
    progressState.detail = 'Copy a full http:// or https:// video link from YouTube, TikTok, Instagram, X, or Twitch.';
    progressState.percent = 0;
    progressState.percentLabel = '';
    updateProgressDOM();
    return;
  }

  const slotIndex = settings.SelectedFolderSlot;
  const slotName = settings.FolderSlotNames[slotIndex] || `Slot ${slotIndex + 1}`;
  const quality = QUALITY_VALUES[settings.QualityIndex] ?? 'Best';

  const item: QueueItem = {
    id: crypto.randomUUID(),
    url: cleanUrl,
    folder: settings.DownloadFolder,
    slotIndex,
    slotName,
    quality,
    audioOnly: audioOnlyChecked,
    playlist: false,
    fileName: null,
    trimStart: null,
    trimEnd: null,
    editorReady: !audioOnlyChecked && editorReadyChecked,
    status: 'queued',
    progress: 0,
    detail: summarizeUrlLabel(cleanUrl),
    addedAt: new Date().toISOString(),
  };

  queueItems = [...queueItems, item];
  floatingDraftUrl = '';

  if (currentJobId || queueRunning) {
    progressState.detail = `Queued ${summarizeUrlLabel(cleanUrl)} — will save after current clip.`;
    showToast('Added link to queue.');
    renderMain();
    return;
  }

  await runSingleItem(item);
}

function openBrowserFolderDialog(slotIndex: number) {
  const existing = document.getElementById('folderDialog') as HTMLDialogElement | null;
  if (existing) existing.remove();

  const currentFolder =
    settings.FolderSlots[slotIndex] ||
    (slotIndex === settings.SelectedFolderSlot ? settings.DownloadFolder : settings.DownloadFolder);
  const slotName = settings.FolderSlotNames[slotIndex] || `Slot ${slotIndex + 1}`;

  const dialog = document.createElement('dialog');
  dialog.id = 'folderDialog';
  dialog.className = 'license-dialog';
  dialog.innerHTML = `
    <div class="license-modal-card">
      <div class="license-modal-header" style="margin-bottom:12px;">
        <div>
          <h2>Change folder for ${escapeHtml(slotName)}</h2>
          <div class="subtitle">Choose the destination path where downloaded clips will be saved.</div>
        </div>
        <button id="closeFolderDialogBtn" class="btn icon-btn" type="button" aria-label="Close">✕</button>
      </div>
      <div class="row">
        <input id="folderPathInput" class="grow mono" aria-label="Download folder path" value="${escapeHtml(currentFolder)}" />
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
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.querySelector('#cancelFolderBtn')?.addEventListener('click', close);
  dialog.querySelector('#closeFolderDialogBtn')?.addEventListener('click', close);
  dialog.querySelector('#saveFolderBtn')?.addEventListener('click', async () => {
    const nextPath = pathInput.value.trim();
    if (!nextPath) return;
    settings.FolderSlots[slotIndex] = nextPath;
    if (slotIndex === settings.SelectedFolderSlot) {
      settings.DownloadFolder = nextPath;
    }
    await api.saveSettings(settings);
    close();
    showToast(`Updated ${slotName} folder.`);
    renderMain();
  });
}

function openRenameSlotDialog(slotIndex: number) {
  const existing = document.getElementById('renameSlotDialog') as HTMLDialogElement | null;
  if (existing) existing.remove();

  const currentName = settings.FolderSlotNames[slotIndex] || `Slot ${slotIndex + 1}`;

  const dialog = document.createElement('dialog');
  dialog.id = 'renameSlotDialog';
  dialog.className = 'license-dialog';
  dialog.innerHTML = `
    <div class="license-modal-card">
      <div class="license-modal-header" style="margin-bottom:12px;">
        <div>
          <h2>Rename folder slot #${slotIndex + 1}</h2>
          <div class="subtitle">Give this slot a memorable label like "Client Edits", "YouTube", or "Podcasts".</div>
        </div>
        <button id="closeRenameSlotBtn" class="btn icon-btn" type="button" aria-label="Close">✕</button>
      </div>
      <div class="row">
        <input id="renameSlotInput" class="grow" maxlength="40" aria-label="Slot name" value="${escapeHtml(currentName)}" />
      </div>
      <div id="renameSlotErr" class="error" role="alert"></div>
      <div class="row" style="justify-content:flex-end;margin-bottom:0;margin-top:12px;">
        <button id="cancelRenameSlotBtn" class="btn" type="button">Cancel</button>
        <button id="saveRenameSlotBtn" class="btn primary" type="button">Save name</button>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);
  dialog.showModal();

  const nameInput = dialog.querySelector('#renameSlotInput') as HTMLInputElement;
  const errEl = dialog.querySelector('#renameSlotErr')!;
  nameInput.select();

  const close = () => {
    dialog.close();
    dialog.remove();
  };

  const commit = async () => {
    try {
      const cleaned = validateSlotName(nameInput.value, slotIndex);
      await applySlotRename(slotIndex, cleaned);
      close();
    } catch (err) {
      errEl.textContent = err instanceof Error ? err.message : String(err);
    }
  };

  dialog.querySelector('#cancelRenameSlotBtn')?.addEventListener('click', close);
  dialog.querySelector('#closeRenameSlotBtn')?.addEventListener('click', close);
  dialog.querySelector('#saveRenameSlotBtn')?.addEventListener('click', () => {
    void commit();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    }
  });
}

async function applySlotRename(slotIndex: number, newName: string) {
  const cleaned = validateSlotName(newName, slotIndex);
  settings.FolderSlotNames[slotIndex] = cleaned;
  await api.saveSettings(settings);
  if (accessMode === 'licensed' && api.isDesktop()) {
    const synced = await api.syncPreferences(
      {
        revision: settings.CloudRevision,
        quality: settings.QualityIndex,
        names: settings.FolderSlotNames,
      },
      true
    );
    if (synced) {
      settings.CloudRevision = synced.revision;
      await api.saveSettings(settings);
    }
  }
  slotEditError = '';
  settingsSavedNotice = `Renamed slot #${slotIndex + 1} to "${cleaned}"`;
  showToast(`Slot #${slotIndex + 1} renamed to "${cleaned}".`);
  renderMain();
}

async function handlePickFolderForSlot(slotIndex: number) {
  captureCurrentInputs();
  const basePath = settings.FolderSlots[slotIndex] || settings.DownloadFolder;
  if (api.isDesktop()) {
    const result = await api.pickFolder(basePath);
    if (result.error) {
      showToast(`Could not open folder picker: ${result.error}`, true);
      return;
    }
    if (result.path) {
      settings.FolderSlots[slotIndex] = result.path;
      if (slotIndex === settings.SelectedFolderSlot) {
        settings.DownloadFolder = result.path;
      }
      await api.saveSettings(settings);
      showToast(`Updated ${settings.FolderSlotNames[slotIndex]} folder.`);
      renderMain();
    }
  } else {
    openBrowserFolderDialog(slotIndex);
  }
}

async function handleOpenFolder(folder: string) {
  const res = await api.openFolder(folder);
  if (!res.ok) {
    if (res.error) {
      showToast(`Could not open folder: ${res.error}`, true);
    } else {
      showToast(`Folder path: ${folder}`);
      progressState.detail = `Folder path: ${folder}`;
      updateProgressDOM();
    }
  }
}

async function handleRevealInExplorer(filePath: string | null | undefined, fallbackFolder: string) {
  if (filePath) {
    const res = await api.revealInExplorer(filePath, fallbackFolder);
    if (!res.ok) {
      if (res.error) showToast(`Could not show file in Explorer: ${res.error}`, true);
      else showToast(`File location: ${filePath}`);
    }
    return;
  }
  await handleOpenFolder(fallbackFolder);
}

async function handleOpenExternalMediaFile(item: LibraryVideo) {
  const res = await api.openMediaFile(item.filePath);
  if (!res.ok) {
    if (res.error) {
      showToast(`Could not open video: ${res.error}`, true);
      // If file went missing on disk, trigger sync immediately
      void syncLibraryFromDisk(true);
    } else {
      showToast(`External player: ${item.fileName} (${item.resolution}, ${formatBytes(item.fileSizeBytes)})`);
    }
  }
}

function handleOpenMediaFile(item: LibraryVideo) {
  closeLibraryMediaPlayer();
  activePlayerVideoId = item.id;
  currentView = 'player';
  confirmDeleteId = null;
  renderMain();
}

function findLibraryVideoForHistory(entry: HistoryEntry): LibraryVideo | null {
  if (entry.libraryId) {
    const byId = libraryItems.find((v) => v.id === entry.libraryId);
    if (byId) return byId;
  }
  if (entry.filePath) {
    const norm = normalizeComparePath(entry.filePath);
    const byPath = libraryItems.find((v) => normalizeComparePath(v.filePath) === norm);
    if (byPath) return byPath;
  }
  return null;
}

function libraryFingerprint(items: LibraryVideo[]): string {
  return items
    .map(
      (i) =>
        `${i.id}:${i.durationSecs ?? ''}:${i.fileSizeBytes}:${i.resolution}:${i.width ?? ''}x${i.height ?? ''}`
    )
    .join('|');
}

function syncHistoryMetadataFromLibrary(items: LibraryVideo[]) {
  if (historyEntries.length === 0 || items.length === 0) return;
  const byId = new Map<string, LibraryVideo>();
  const byPath = new Map<string, LibraryVideo>();
  for (const item of items) {
    byId.set(item.id, item);
    if (item.filePath) {
      byPath.set(normalizeComparePath(item.filePath), item);
    }
  }
  let changed = false;
  const updated = historyEntries.map((h) => {
    const matched =
      (h.libraryId ? byId.get(h.libraryId) : undefined) ??
      (h.filePath ? byPath.get(normalizeComparePath(h.filePath)) : undefined);
    if (!matched) return h;
    const nextDuration = matched.durationSecs ?? h.durationSecs;
    const nextSize = matched.fileSizeBytes || h.fileSizeBytes;
    const nextRes = matched.resolution || h.resolution;
    if (nextDuration !== h.durationSecs || nextSize !== h.fileSizeBytes || nextRes !== h.resolution) {
      changed = true;
      return { ...h, durationSecs: nextDuration, fileSizeBytes: nextSize, resolution: nextRes };
    }
    return h;
  });
  if (changed) {
    historyEntries = updated;
    api.saveHistory(historyEntries);
  }
}

function applyLibrarySyncPayload(payload: {
  items: LibraryVideo[];
  removedIds: string[];
  removedPaths: string[];
}) {
  libraryItems = payload.items;
  if (payload.removedIds.length > 0 || payload.removedPaths.length > 0) {
    const removedIdSet = new Set(payload.removedIds);
    const removedPathSet = new Set(payload.removedPaths.map((p) => normalizeComparePath(p)));
    const nextHistory = historyEntries.filter((h) => {
      if (h.libraryId && removedIdSet.has(h.libraryId)) return false;
      if (h.filePath && removedPathSet.has(normalizeComparePath(h.filePath))) return false;
      return true;
    });
    if (nextHistory.length !== historyEntries.length) {
      historyEntries = nextHistory;
      api.saveHistory(historyEntries);
    }
    const count = Math.max(payload.removedIds.length, payload.removedPaths.length);
    lastSyncMessage = `Synced · ${count} deleted ${count === 1 ? 'file' : 'files'} removed`;
  } else {
    const t = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    lastSyncMessage = `Synced automatically at ${t}`;
  }
  syncHistoryMetadataFromLibrary(payload.items);
  captureCurrentInputs();
  renderMain();
}

async function syncLibraryFromDisk(silent = false) {
  if (librarySyncing) return;
  if (!silent) {
    librarySyncing = true;
    if (currentView === 'library') renderMain();
  }
  try {
    const prevFingerprint = libraryFingerprint(libraryItems);
    const result = await api.syncLibrary();
    const hadRemovals = result.removedIds.length > 0 || result.removedPaths.length > 0;
    const nextFingerprint = libraryFingerprint(result.items);
    const changed = nextFingerprint !== prevFingerprint;
    libraryItems = result.items;
    if (hadRemovals) {
      applyLibrarySyncPayload(result);
      if (!silent) {
        showToast(
          `Synced with File Explorer (${result.removedIds.length} removed ${result.removedIds.length === 1 ? 'video' : 'videos'}).`
        );
      }
    } else {
      syncHistoryMetadataFromLibrary(result.items);
      const t = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      lastSyncMessage = `Synced automatically at ${t}`;
      if (!silent || changed) {
        if (!silent) showToast('Library is in sync with File Explorer.');
        captureCurrentInputs();
        renderMain();
      }
    }
  } catch (err) {
    if (!silent) {
      showToast(err instanceof Error ? err.message : 'Could not sync folder.', true);
    }
  } finally {
    if (!silent) {
      librarySyncing = false;
      if (currentView === 'library') renderMain();
    }
  }
}

async function handleDeleteVideo(idOrPath: string, titleHint?: string) {
  closeLibraryMediaPlayer();
  deletingId = idOrPath;
  confirmDeleteId = null;
  renderMain();
  try {
    const result = await api.deleteLibraryVideo(idOrPath);
    applyLibrarySyncPayload(result);
    showToast(titleHint ? `Deleted "${titleHint}" from disk.` : 'Deleted video from disk.');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not delete video.', true);
  } finally {
    deletingId = null;
    renderMain();
  }
}

function syncExplorerAutoPoll() {
  if (explorerSyncTimer) {
    clearInterval(explorerSyncTimer);
    explorerSyncTimer = null;
  }
  explorerSyncTimer = setInterval(() => {
    if (!isUpdateLockoutActive() && document.visibilityState !== 'hidden') {
      void syncLibraryFromDisk(true);
    }
  }, 2_500);
}

function syncResetPolling() {
  const isPending = accessMode === 'licensed' && licenseDetails?.resetRequest?.status === 'pending';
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
  if (accessMode !== 'licensed') return;
  try {
    const prevUnread = hasUnreadResetNotification(licenseDetails);
    const prevStatus = licenseDetails?.resetRequest?.status ?? null;
    const prevExp = getExpiringSoonDays(licenseDetails);
    const fresh = await api.getLicenseDetails();
    licenseDetails = fresh;
    syncResetPolling();
    const nextUnread = hasUnreadResetNotification(fresh);
    const nextStatus = fresh.resetRequest?.status ?? null;
    const nextExp = getExpiringSoonDays(fresh);
    if (rerenderIfChanged && (prevUnread !== nextUnread || prevStatus !== nextStatus || prevExp !== nextExp)) {
      captureCurrentInputs();
      renderMain();
    }
  } catch {
    // Keep existing cached license details on transient network failures
  }
}

async function refreshReferralStatus(rerender = true) {
  try {
    referralStatus = await api.getReferralStatus();
    if (rerender) {
      captureCurrentInputs();
      renderMain();
    }
  } catch {
    // Keep cached referral balance on transient errors
  }
}

function renderResetNotificationBanner(): string {
  if (accessMode !== 'licensed' || !hasUnreadResetNotification(licenseDetails) || !licenseDetails?.resetRequest) {
    return '';
  }
  const req = licenseDetails.resetRequest;
  const approved = req.status === 'approved';
  const title = approved ? 'Device reset approved' : 'Device reset request declined';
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
        <button id="viewLicenseFromBannerBtn" class="btn sm" type="button">View license</button>
        <button id="dismissResetNotifBtn" class="btn primary sm" type="button">Dismiss</button>
      </div>
    </section>
  `;
}

function renderExpiryBanner(): string {
  if (accessMode !== 'licensed' || expiryBannerDismissed) return '';
  const daysLeft = getExpiringSoonDays(licenseDetails);
  if (daysLeft === null) return '';
  return `
    <section id="expiryBanner" class="notif-banner warn" role="status">
      <div class="notif-banner-body">
        <div class="notif-banner-title">License expires in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}</div>
        <div class="notif-banner-text">Renew early to keep uninterrupted batch downloads and automatic updates.</div>
      </div>
      <div class="notif-banner-actions">
        <a id="renewLicenseBannerLink" class="btn primary sm" href="${WEBSITE_PRICING_URL}" target="_blank" rel="noopener noreferrer">Renew license</a>
        <button id="dismissExpiryBannerBtn" class="btn sm" type="button">Dismiss</button>
      </div>
    </section>
  `;
}

function renderReferralEmptyBanner(): string {
  if (accessMode !== 'referral' || !referralStatus || referralStatus.remainingClips > 0) return '';
  return `
    <section id="referralEmptyBanner" class="notif-banner warn" role="status">
      <div class="notif-banner-body">
        <div class="notif-banner-title">You're out of free referral clip credits</div>
        <div class="notif-banner-text">Share your personal code (${escapeHtml(referralStatus.code)}) to earn +${referralStatus.referrerRewardClips} clips per friend, or activate a full license key for unlimited downloads.</div>
      </div>
      <div class="notif-banner-actions">
        <button id="bannerOpenReferralBtn" class="btn primary sm" type="button">Refer &amp; Earn</button>
        <button id="bannerActivateKeyBtn" class="btn sm" type="button">Activate key</button>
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

function showReferralDialog() {
  openReferralModal({
    isLicensed: accessMode === 'licensed',
    getStatus: () => referralStatus,
    onStatusUpdated: (next) => {
      referralStatus = next;
      captureCurrentInputs();
      renderMain();
    },
    onOpenActivation: () => {
      if (resetPollTimer) {
        clearInterval(resetPollTimer);
        resetPollTimer = null;
      }
      renderActivation('');
    },
  });
}

function recordHistory(item: {
  url: string;
  folder: string;
  slotName: string;
  quality: string;
  audioOnly: boolean;
  playlist: boolean;
  fileName: string | null;
  trimLabel: string | null;
  editorReady: boolean;
  completedItem?: LibraryVideo | null;
}) {
  const lib = item.completedItem ?? null;
  const displayTitle = lib?.title || item.fileName || summarizeUrlLabel(item.url);
  const platform = lib?.platform || detectPlatformFromUrl(item.url);
  const thumb =
    lib?.thumbnailUrl ||
    generatePosterDataUri(displayTitle, platform, item.audioOnly ? 'MP3' : item.quality, item.audioOnly);

  const entry: HistoryEntry = {
    id: crypto.randomUUID(),
    libraryId: lib?.id ?? null,
    url: item.url,
    folder: item.folder,
    slotName: lib?.slotName || item.slotName,
    filePath: lib?.filePath ?? null,
    quality: lib?.quality || (item.audioOnly ? 'MP3 Audio' : item.quality),
    resolution: lib?.resolution ?? (item.audioOnly ? 'Audio only' : item.quality),
    durationSecs: lib?.durationSecs ?? null,
    fileSizeBytes: lib?.fileSizeBytes ?? null,
    format: lib?.format || (item.audioOnly ? 'MP3' : 'MP4'),
    thumbnailUrl: thumb,
    audioOnly: item.audioOnly,
    playlist: item.playlist,
    fileName: displayTitle,
    trimLabel: item.trimLabel,
    editorReady: item.editorReady,
    completedAt: new Date().toISOString(),
  };
  historyEntries = prependHistory(historyEntries, entry, 50);
  api.saveHistory(historyEntries);
}

function formatHistoryTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function renderQueuePanel(): string {
  const queuedCount = queueItems.filter((item) => item.status === 'queued').length;
  const failedCount = queueItems.filter((item) => item.status === 'failed' || item.status === 'cancelled').length;
  const doneCount = queueItems.filter((item) => item.status === 'completed').length;
  const compact = settings.UiPreferences.compactLayout;

  const toolbar = `
    <div class="panel-toolbar">
      <span class="subtitle">${
        queueItems.length === 0
          ? 'Add multiple links to download them one after another.'
          : `${queuedCount} queued · ${doneCount} completed${failedCount ? ` · ${failedCount} failed` : ''}`
      }</span>
      <div class="panel-toolbar-actions">
        <button id="startQueueBtn" class="btn primary sm" type="button" ${queuedCount === 0 || queueRunning || currentJobId ? 'disabled' : ''}>
          ${queueRunning ? 'Running queue...' : `Start queue (${queuedCount})`}
        </button>
        <button id="stopQueueBtn" class="btn sm" type="button" ${queueRunning ? '' : 'disabled'}>Stop</button>
        <button id="retryFailedBtn" class="btn sm" type="button" ${failedCount === 0 || queueRunning ? 'disabled' : ''}>Retry failed</button>
        <button id="clearDoneBtn" class="btn sm" type="button" ${doneCount === 0 ? 'disabled' : ''}>Clear done</button>
      </div>
    </div>
  `;

  if (queueItems.length === 0) {
    return `${toolbar}<div class="empty-state">Your download queue is empty. Paste one or multiple links above and click <strong>Add to queue</strong>.</div>`;
  }

  const rows = queueItems
    .map((item) => {
      const trimLabel = item.trimStart && item.trimEnd ? `${item.trimStart}–${item.trimEnd}` : null;
      const statusLabel =
        item.status === 'downloading'
          ? `Downloading ${Math.round(item.progress)}%`
          : item.status === 'queued'
            ? 'Queued'
            : item.status === 'completed'
              ? 'Completed'
              : item.status === 'cancelled'
                ? 'Cancelled'
                : 'Failed';
      return `
        <div class="queue-item ${item.status} ${compact ? 'compact' : ''}" data-queue-id="${escapeHtml(item.id)}">
          <div class="queue-item-main">
            <div class="queue-item-title">${escapeHtml(item.fileName || summarizeUrlLabel(item.url))}</div>
            <div class="queue-item-meta">
              <span>${escapeHtml(item.audioOnly ? 'MP3' : item.quality)}</span>
              ${!item.audioOnly && item.editorReady ? '<span class="sep">·</span><span>H.264 Editor-Ready</span>' : ''}
              ${trimLabel ? `<span class="sep">·</span><span>Trim ${escapeHtml(trimLabel)}</span>` : ''}
              <span class="sep">·</span>
              <span>${escapeHtml(item.slotName)}</span>
              <span class="sep">·</span>
              <span>${escapeHtml(item.detail || summarizeUrlLabel(item.url))}</span>
            </div>
          </div>
          <div class="queue-item-actions">
            <span class="state-text ${item.status} mono">${escapeHtml(statusLabel)}</span>
            <button
              class="btn sm"
              type="button"
              data-remove-queue="${escapeHtml(item.id)}"
              ${item.status === 'downloading' ? 'disabled' : ''}
            >Remove</button>
          </div>
        </div>
      `;
    })
    .join('');

  return `${toolbar}<div id="queueList">${rows}</div>`;
}

function renderHistoryPanel(): string {
  const showThumbs = settings.UiPreferences.showThumbnails;
  const compact = settings.UiPreferences.compactLayout;

  const toolbar = `
    <div class="panel-toolbar">
      <span class="subtitle">${
        historyEntries.length === 0
          ? 'Completed clips appear here with preview thumbnails and quick actions.'
          : `Showing ${historyEntries.length} recent ${historyEntries.length === 1 ? 'download' : 'downloads'} · Synced with File Explorer`
      }</span>
      <div class="panel-toolbar-actions">
        <button id="historyOpenLibraryBtn" class="btn sm" type="button">Open Library</button>
        <button id="clearHistoryBtn" class="btn sm" type="button" ${historyEntries.length === 0 ? 'disabled' : ''}>Clear history</button>
      </div>
    </div>
  `;

  if (historyEntries.length === 0) {
    return `${toolbar}<div class="empty-state">No completed downloads yet.</div>`;
  }

  const rows = historyEntries
    .map((entry) => {
      const title = entry.fileName || summarizeUrlLabel(entry.url);
      const thumb =
        entry.thumbnailUrl ||
        generatePosterDataUri(title, detectPlatformFromUrl(entry.url), entry.audioOnly ? 'MP3' : entry.quality, entry.audioOnly);
      const durationStr = entry.durationSecs != null ? formatDuration(entry.durationSecs) : '';
      const sizeStr = entry.fileSizeBytes ? formatBytes(entry.fileSizeBytes) : '';
      const isConfirming = confirmDeleteId === `hist:${entry.id}`;

      return `
        <div class="queue-item ${compact ? 'compact' : ''}" data-history-id="${escapeHtml(entry.id)}" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div class="history-item-left">
              ${
                showThumbs
                  ? `
                    <div class="media-thumb history-thumb">
                      <img src="${escapeHtml(thumb)}" alt="${escapeHtml(title)}" loading="lazy" />
                      ${durationStr ? `<span class="thumb-duration mono">${escapeHtml(durationStr)}</span>` : ''}
                    </div>
                  `
                  : ''
              }
              <div class="queue-item-main">
                <div class="queue-item-title">${escapeHtml(title)}</div>
                <div class="queue-item-meta">
                  <span>${escapeHtml(entry.audioOnly ? 'MP3' : entry.quality)}</span>
                  ${entry.resolution ? `<span class="sep">·</span><span class="mono">${escapeHtml(entry.resolution)}</span>` : ''}
                  ${sizeStr ? `<span class="sep">·</span><span class="mono">${escapeHtml(sizeStr)}</span>` : ''}
                  ${entry.slotName ? `<span class="sep">·</span><span>${escapeHtml(entry.slotName)}</span>` : ''}
                  <span class="sep">·</span>
                  <span class="mono">${escapeHtml(formatHistoryTime(entry.completedAt))}</span>
                </div>
              </div>
            </div>
            <div class="queue-item-actions">
              ${
                findLibraryVideoForHistory(entry)
                  ? `<button class="btn sm primary" type="button" data-history-play="${escapeHtml(entry.id)}">Play &amp; Trim</button>`
                  : ''
              }
              <button class="btn sm" type="button" data-history-open="${escapeHtml(entry.id)}">Show in folder</button>
              <button class="btn sm" type="button" data-history-copy="${escapeHtml(entry.id)}">Copy link</button>
              <button class="btn sm" type="button" data-history-requeue="${escapeHtml(entry.id)}">Re-queue</button>
              ${
                entry.libraryId || entry.filePath
                  ? `<button class="btn sm danger-ghost" type="button" data-history-delete="${escapeHtml(entry.id)}">Delete</button>`
                  : ''
              }
            </div>
          </div>
          ${
            isConfirming
              ? `
                <div class="inline-delete-confirm" role="alert" style="margin-top:8px;">
                  <span>Delete <strong>${escapeHtml(title)}</strong> from disk and remove from Library &amp; History?</span>
                  <div class="inline-delete-actions">
                    <button class="btn sm" type="button" data-history-cancel-delete="${escapeHtml(entry.id)}">Cancel</button>
                    <button class="btn sm danger" type="button" data-history-confirm-delete="${escapeHtml(entry.id)}">Delete file</button>
                  </div>
                </div>
              `
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `${toolbar}<div id="historyList">${rows}</div>`;
}

function renderLowerTabBody(): string {
  const prefs = settings.UiPreferences;
  if (lowerTab === 'history' && !prefs.showHistoryTab) lowerTab = 'queue';
  if (lowerTab === 'logs' && !prefs.showEngineLogs) lowerTab = 'queue';
  if (lowerTab === 'queue') return renderQueuePanel();
  if (lowerTab === 'history') return renderHistoryPanel();
  const escapedLogs = logs.slice(-100).map((line) => escapeHtml(line)).join('<br/>');
  return `<div id="consoleBox" class="console">${escapedLogs || 'No engine output yet.'}</div>`;
}

function enqueueFromCurrentInputs(switchToQueueTab = true): QueueItem[] {
  captureCurrentInputs();
  const rawUrls = drafts[activeTab].url;
  const { valid, invalid } = parseBatchUrls(rawUrls);
  if (valid.length === 0) {
    progressState.stage = 'Invalid link';
    progressState.detail = invalid.length
      ? `Could not parse link: ${invalid[0]}`
      : 'Paste one or more http:// or https:// video links first.';
    updateProgressDOM();
    return [];
  }

  let customName: string | null = null;
  try {
    customName = valid.length === 1 ? normalizeFileName(drafts[activeTab].fileName) : null;
  } catch (err) {
    progressState.stage = 'Invalid file name';
    progressState.detail = err instanceof Error ? err.message : String(err);
    updateProgressDOM();
    return [];
  }

  let trimLabel: string | null = null;
  try {
    const trim = validateTrimRange(drafts[activeTab].trimStart, drafts[activeTab].trimEnd);
    trimLabel = trim ? trim.label : null;
  } catch (err) {
    progressState.stage = 'Invalid trim range';
    progressState.detail = err instanceof Error ? err.message : String(err);
    updateProgressDOM();
    return [];
  }

  const quality = QUALITY_VALUES[settings.QualityIndex] ?? 'Best';
  const slotIndex = settings.SelectedFolderSlot;
  const slotName = settings.FolderSlotNames[slotIndex] || `Slot ${slotIndex + 1}`;
  const isFreeMode = accessMode === 'referral';
  const effectivePlaylist = isFreeMode ? false : playlistChecked;
  const added: QueueItem[] = valid.map((url) => ({
    id: crypto.randomUUID(),
    url,
    folder: settings.DownloadFolder,
    slotIndex,
    slotName,
    quality,
    audioOnly: audioOnlyChecked,
    playlist: effectivePlaylist,
    fileName: customName,
    trimStart: drafts[activeTab].trimStart.trim() || null,
    trimEnd: drafts[activeTab].trimEnd.trim() || null,
    editorReady: !audioOnlyChecked && editorReadyChecked,
    status: 'queued',
    progress: 0,
    detail: trimLabel ? `Trim ${trimLabel}` : summarizeUrlLabel(url),
    addedAt: new Date().toISOString(),
  }));

  queueItems = [...queueItems, ...added];
  drafts[activeTab].url = '';
  if (valid.length === 1) {
    drafts[activeTab].fileName = '';
  }
  if (switchToQueueTab) {
    lowerTab = 'queue';
  }
  progressState.stage = `Added ${added.length} ${added.length === 1 ? 'clip' : 'clips'} to queue`;
  progressState.detail = invalid.length
    ? `Skipped ${invalid.length} invalid ${invalid.length === 1 ? 'line' : 'lines'}.`
    : 'Click Start queue to download them sequentially.';
  renderMain();
  return added;
}

const completedItemByJobId = new Map<string, LibraryVideo>();

async function executeDownloadItem(item: QueueItem): Promise<boolean> {
  // Enforce mandatory version check before every download
  const updateGate = await runMandatoryUpdateCheck(true);
  if (updateGate || isUpdateLockoutActive()) {
    item.status = 'failed';
    item.detail = 'Update required to download.';
    return false;
  }

  if (accessMode === 'referral') {
    if (item.playlist) {
      item.status = 'failed';
      item.detail = 'Playlist downloads require an active license key. Free clips apply to single videos only.';
      progressState.stage = 'Single clip only in free mode';
      progressState.detail = item.detail;
      renderMain();
      return false;
    }
    try {
      referralStatus = await api.consumeReferralCredit(item.url);
      const tamperWarn = api.consumeTamperWarning();
      if (tamperWarn) showToast(tamperWarn, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const tamperWarn = api.consumeTamperWarning();
      if (tamperWarn) showToast(tamperWarn, true);
      if (msg.includes('outdated') || msg.includes('SECURITY_LOCKOUT')) {
        void runMandatoryUpdateCheck(true);
      }
      item.status = 'failed';
      item.detail = msg;
      progressState.stage = 'Free clip credits needed';
      progressState.detail = msg;
      renderMain();
      return false;
    }
  }

  currentJobId = item.id;
  completedItemByJobId.delete(item.id);
  item.status = 'downloading';
  item.progress = 0;
  item.detail = 'Starting download engine...';
  progressState = {
    stage: 'Starting download...',
    detail: item.fileName || summarizeUrlLabel(item.url),
    percent: 0,
    percentLabel: '0%',
  };
  renderMain();

  let trimLabel: string | null = null;
  try {
    const trim = validateTrimRange(item.trimStart, item.trimEnd);
    trimLabel = trim ? trim.label : null;
  } catch {
    trimLabel = null;
  }

  try {
    await api.startDownload({
      id: item.id,
      url: item.url,
      folder: item.folder,
      slot_index: item.slotIndex,
      slot_name: item.slotName,
      quality: item.quality,
      audio_only: item.audioOnly,
      playlist: item.playlist,
      file_name: item.fileName,
      trim_start: item.trimStart,
      trim_end: item.trimEnd,
      editor_ready: item.editorReady,
    });
    item.status = 'completed';
    item.progress = 100;
    item.detail = `Saved to ${item.folder}`;
    const completedItem = completedItemByJobId.get(item.id) ?? null;
    completedItemByJobId.delete(item.id);
    if (completedItem) {
      libraryItems = [completedItem, ...libraryItems.filter((v) => v.id !== completedItem.id)];
      lastCompletedVideo = completedItem;
    } else {
      void syncLibraryFromDisk(true);
    }
    recordHistory({
      url: item.url,
      folder: item.folder,
      slotName: item.slotName,
      quality: item.quality,
      audioOnly: item.audioOnly,
      playlist: item.playlist,
      fileName: item.fileName,
      trimLabel,
      editorReady: item.editorReady,
      completedItem,
    });
    if (settings.UiPreferences.downloadCompleteSound) {
      playDownloadCompleteSound();
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('SECURITY_LOCKOUT') || msg.includes('Update required')) {
      const lockout = await api.getUpdateLockout();
      if (lockout?.updateRequired) {
        activateMandatoryUpdateLockout(lockout);
      }
    }
    const cancelled = msg === 'Download cancelled.';
    item.status = cancelled ? 'cancelled' : 'failed';
    item.detail = msg;
    progressState.stage = cancelled ? 'Cancelled' : 'Download failed';
    progressState.detail = msg;
    progressState.percent = 0;
    progressState.percentLabel = '';
    return false;
  } finally {
    currentJobId = null;
  }
}

function getLinkCountHint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const { valid, invalid } = parseBatchUrls(trimmed);
  if (valid.length > 1) {
    return `${valid.length} links detected — custom file name applies to single links only.${invalid.length ? ` (${invalid.length} unrecognized)` : ''}`;
  }
  if (valid.length === 1) {
    return invalid.length
      ? `1 valid link ready (${invalid.length} unrecognized line will be skipped).`
      : '1 link ready — press Ctrl+Enter to download immediately.';
  }
  return invalid.length ? 'Paste a full http:// or https:// video link.' : '';
}

async function runSingleItem(item: QueueItem) {
  if (queueRunning || currentJobId) return;
  const ok = await executeDownloadItem(item);
  if (ok) {
    floatingLastSavedFolder = item.folder;
    progressState.stage = 'Completed';
    progressState.detail = `Saved to ${item.folder}`;
    progressState.percent = 100;
    progressState.percentLabel = '100%';
  }
  renderMain();
}

async function runQueue() {
  if (queueRunning || currentJobId) return;
  queueRunning = true;
  stopQueueRequested = false;
  lowerTab = 'queue';
  renderMain();

  let completedCount = 0;
  try {
    while (!stopQueueRequested) {
      const next = queueItems.find((item) => item.status === 'queued');
      if (!next) break;
      const ok = await executeDownloadItem(next);
      if (ok) {
        completedCount += 1;
      } else if (isUpdateLockoutActive() || (accessMode === 'referral' && referralStatus && referralStatus.remainingClips <= 0)) {
        stopQueueRequested = true;
      }
      renderMain();
    }
  } finally {
    queueRunning = false;
    if (stopQueueRequested) {
      progressState.stage = 'Queue paused';
      progressState.detail =
        accessMode === 'referral' && referralStatus && referralStatus.remainingClips <= 0
          ? 'Out of free referral clip credits. Invite friends or activate a license key to continue.'
          : 'Queue stopped. Remaining queued clips are ready whenever you resume.';
    } else if (completedCount > 0) {
      progressState.stage = `Queue finished (${completedCount} ${completedCount === 1 ? 'clip' : 'clips'} saved)`;
      progressState.detail = 'Open Library or History to inspect details, open folders, or manage files.';
      progressState.percent = 100;
      progressState.percentLabel = '100%';
    }
    stopQueueRequested = false;
    renderMain();
  }
}

function renderDownloaderView(): string {
  const tab = PLATFORMS[activeTab];
  const draft = drafts[activeTab];
  const busy = Boolean(currentJobId) || queueRunning;
  const prefs = settings.UiPreferences;

  return `
    ${prefs.showFloatingGuide ? renderFloatingFeatureCallout() : ''}
    <section class="surface-panel">
      ${
        prefs.showPlatformTabs
          ? `
            <div class="tabs" role="tablist" aria-label="Platform">
              ${PLATFORMS.map(
                (p, i) => `
                  <button class="tab ${i === activeTab ? 'active' : ''}" role="tab" aria-selected="${i === activeTab ? 'true' : 'false'}" data-tab="${i}" type="button">
                    <span class="dot" style="background:${p.color}" aria-hidden="true"></span>${p.name}
                  </button>
                `
              ).join('')}
            </div>
          `
          : ''
      }

      <div class="row align-top" style="margin-bottom:6px;">
        <textarea id="urlInput" class="url-textarea" rows="2" aria-label="Video links" placeholder="${
          activeTab === 0 || !prefs.showPlatformTabs
            ? 'Paste one link or multiple links (one per line)...'
            : `Paste one or multiple ${tab.name} links (one per line)...`
        }">${escapeHtml(draft.url)}</textarea>
        <button id="pasteBtn" class="btn" type="button">Paste</button>
      </div>
      <div id="linkCountHint" class="input-hint" aria-live="polite">${escapeHtml(getLinkCountHint(draft.url))}</div>

      <div class="row">
        <input id="nameInput" class="grow" aria-label="Custom file name" placeholder="Custom file name (optional, single link)" value="${escapeHtml(draft.fileName)}" />
        <select id="qualitySel" aria-label="Video quality">
          <option value="Best" ${settings.QualityIndex === 0 ? 'selected' : ''}>Best available</option>
          <option value="1080p" ${settings.QualityIndex === 1 ? 'selected' : ''}>Up to 1080p</option>
          <option value="720p" ${settings.QualityIndex === 2 ? 'selected' : ''}>Up to 720p</option>
        </select>
        <label class="check-inline"><input id="audioOnly" type="checkbox" ${audioOnlyChecked ? 'checked' : ''} /> MP3 audio</label>
        <label class="check-inline ${accessMode === 'referral' ? 'disabled' : ''}" title="${
          accessMode === 'referral'
            ? 'Playlist downloads require a license key. Free clips download 1 single video per credit.'
            : 'Download all clips in a playlist'
        }"><input id="playlistChk" type="checkbox" ${playlistChecked && accessMode !== 'referral' ? 'checked' : ''} ${
          accessMode === 'referral' ? 'disabled' : ''
        } /> Playlist${accessMode === 'referral' ? ' (Licensed)' : ''}</label>
      </div>

      ${
        prefs.showTrimControls
          ? `
            <div class="row">
              <div class="trim-group">
                <span class="trim-label">Trim clip</span>
                <input id="trimStart" class="trim-input mono" aria-label="Trim start time" placeholder="00:00" maxlength="12" value="${escapeHtml(draft.trimStart)}" />
                <span class="trim-sep">to</span>
                <input id="trimEnd" class="trim-input mono" aria-label="Trim end time" placeholder="01:30" maxlength="12" value="${escapeHtml(draft.trimEnd)}" />
              </div>
              <label class="check-inline ${audioOnlyChecked ? 'disabled' : ''}" title="Prefers H.264 MP4 + AAC audio for CapCut, Premiere Pro, and DaVinci Resolve">
                <input id="editorReadyChk" type="checkbox" ${editorReadyChecked && !audioOnlyChecked ? 'checked' : ''} ${audioOnlyChecked ? 'disabled' : ''} />
                Editor-ready MP4 (H.264)
              </label>
            </div>
          `
          : ''
      }

      <div class="folder-bar">
        <div class="folder-slot-controls">
          <select id="slotSel" aria-label="Folder slot">
            ${settings.FolderSlotNames.map((n, i) => `<option value="${i}" ${i === settings.SelectedFolderSlot ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
          </select>
          <button id="renameActiveSlotBtn" class="btn sm" type="button" title="Rename selected slot">Rename slot</button>
        </div>
        <div class="folder-path-readout mono" title="${escapeHtml(settings.DownloadFolder)}">${escapeHtml(settings.DownloadFolder)}</div>
        <div class="folder-bar-actions">
          <button id="openBtn" class="btn sm" type="button">Open folder</button>
          <button id="changeBtn" class="btn sm" type="button">Change folder</button>
        </div>
      </div>

      <div class="row downloader-action-row" style="margin-bottom:0;">
        <div class="downloader-action-btns">
          <button id="downloadBtn" class="btn primary" type="button" ${busy ? 'disabled' : ''}>Download clip</button>
          <button id="addToQueueBtn" class="btn" type="button">Add to queue</button>
          <button id="cancelBtn" class="btn" type="button" ${busy ? '' : 'disabled'}>Cancel</button>
        </div>
        <label class="check-inline downloader-auto-paste-toggle" title="Start downloading automatically as soon as you paste a video link into the box above">
          <input id="downloaderAutoDownloadChk" type="checkbox" ${prefs.downloaderAutoDownload ? 'checked' : ''} />
          Auto-download on paste
        </label>
      </div>
    </section>

    <section class="surface-panel">
      <div class="progress-head">
        <strong id="statusText">${escapeHtml(progressState.stage)}</strong>
        <span id="percentText" class="subtitle mono">${escapeHtml(progressState.percentLabel)}</span>
      </div>
      <div class="progress-track"><div id="progressFill" class="progress-fill" style="width:${Math.min(100, Math.max(0, progressState.percent))}%"></div></div>
      <div id="detailText" class="subtitle">${escapeHtml(progressState.detail)}</div>
      ${
        lastCompletedVideo && !busy
          ? `
            <div class="progress-quick-actions">
              <button id="completedPlayTrimBtn" class="btn sm primary" type="button">Play &amp; Trim "${escapeHtml(lastCompletedVideo.title)}"</button>
              <button id="completedRevealBtn" class="btn sm" type="button">Show in folder</button>
            </div>
          `
          : ''
      }

      <div class="subtabs">
        <div class="subtab-group" role="tablist" aria-label="Activity views">
          <button class="subtab ${lowerTab === 'queue' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'queue'}" data-panel-tab="queue" type="button">
            Queue (${queueItems.length})
          </button>
          ${
            prefs.showHistoryTab
              ? `
                <button class="subtab ${lowerTab === 'history' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'history'}" data-panel-tab="history" type="button">
                  History (${historyEntries.length})
                </button>
              `
              : ''
          }
          ${
            prefs.showEngineLogs
              ? `
                <button class="subtab ${lowerTab === 'logs' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'logs'}" data-panel-tab="logs" type="button">
                  Engine details
                </button>
              `
              : ''
          }
        </div>
        <button id="updateBtn" class="btn sm" type="button" ${manualCheckingUpdates ? 'disabled' : ''}>
          ${manualCheckingUpdates ? 'Checking...' : 'Check updates'}
        </button>
      </div>

      <div id="lowerPanelBody">
        ${renderLowerTabBody()}
      </div>
    </section>
  `;
}

function renderMain() {
  document.documentElement.setAttribute('data-theme', settings.Theme);
  if (unbindFloatingDrag) {
    unbindFloatingDrag();
    unbindFloatingDrag = null;
  }
  if (unmountEmbeddedPlayer) {
    unmountEmbeddedPlayer();
    unmountEmbeddedPlayer = null;
  }

  const busy = Boolean(currentJobId) || queueRunning;
  const queuedCount = queueItems.filter((item) => item.status === 'queued').length;

  if (floatingMode && api.isDesktop()) {
    app.innerHTML = renderFloatingWindow({
      settings,
      audioOnly: audioOnlyChecked,
      draftUrl: floatingDraftUrl,
      busy,
      queuedCount,
      progress: progressState,
      accessMode,
      referralStatus,
      isDesktop: true,
      lastSavedFolder: floatingLastSavedFolder,
      webPosition: null,
    });
    bindFloatingHandlers();
    return;
  }

  const unreadNotif = accessMode === 'licensed' && hasUnreadResetNotification(licenseDetails);
  const unreadDeclined = unreadNotif && licenseDetails?.resetRequest?.status === 'declined';
  const remainingClips = referralStatus?.remainingClips ?? 0;
  const prefs = settings.UiPreferences;

  const viewTitle =
    currentView === 'downloader'
      ? 'Downloader'
      : currentView === 'library'
        ? 'Library'
        : currentView === 'player'
          ? 'Media Player'
          : 'Settings';
  const viewSubtitle =
    currentView === 'downloader'
      ? 'Paste links, trim clips, and queue downloads'
      : currentView === 'library'
        ? `${libraryItems.length} downloaded ${libraryItems.length === 1 ? 'file' : 'files'} · Synced with File Explorer`
        : currentView === 'player'
          ? 'Built-in media viewer with integrated clip trimmer'
          : 'Customize visible tools, folder slots, and app preferences';

  const bodyHtml =
    currentView === 'downloader'
      ? renderDownloaderView()
      : currentView === 'library'
        ? renderLibraryView({
            items: libraryItems,
            settings,
            filter: libraryFilter,
            confirmDeleteId,
            deletingId,
            syncing: librarySyncing,
            lastSyncMessage,
          })
        : currentView === 'player'
          ? '<div id="embeddedMediaPlayerHost"></div>'
          : renderSettingsView({
              settings,
              checkingUpdates: manualCheckingUpdates,
              updateStatusText,
              slotEditError,
              savedNotice: settingsSavedNotice,
            });

  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" aria-label="Primary navigation">
        <div class="sidebar-brand">
          <div class="logo" aria-hidden="true">↓</div>
          <div>
            <div class="brand-title">Clip Downloader</div>
            <div class="brand-ver mono">v${CURRENT_APP_VERSION}</div>
          </div>
        </div>

        <nav class="nav-section">
          <div class="nav-section-label">Workspace</div>
          <button class="nav-item ${currentView === 'downloader' ? 'active' : ''}" data-nav="downloader" type="button">
            <span class="nav-item-left">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Downloader</span>
            </span>
            ${queueItems.length > 0 ? `<span class="nav-count mono">${queueItems.length}</span>` : ''}
          </button>

          <button class="nav-item ${currentView === 'library' ? 'active' : ''}" data-nav="library" type="button">
            <span class="nav-item-left">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9"/></svg>
              <span>Library</span>
            </span>
            <span class="nav-count mono">${libraryItems.length}</span>
          </button>

          <button class="nav-item ${currentView === 'player' ? 'active' : ''}" data-nav="player" type="button">
            <span class="nav-item-left">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
              <span>Media Player</span>
            </span>
            ${libraryItems.length > 0 ? `<span class="nav-count mono">${libraryItems.length}</span>` : ''}
          </button>

          <button class="nav-item ${currentView === 'settings' ? 'active' : ''}" data-nav="settings" type="button">
            <span class="nav-item-left">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              <span>Settings</span>
            </span>
          </button>
        </nav>

        ${
          prefs.showFolderSlots
            ? `
              <div class="sidebar-slots-wrap">
                <div class="nav-section-label">
                  <span>Folder Slots</span>
                </div>
                <div class="sidebar-slots">
                  ${settings.FolderSlotNames.map((slotName, idx) => {
                    const isActive = idx === settings.SelectedFolderSlot;
                    const slotPath = settings.FolderSlots[idx] || (isActive ? settings.DownloadFolder : 'Unassigned');
                    return `
                      <div class="sidebar-slot-row ${isActive ? 'active' : ''}">
                        <button class="sidebar-slot-btn" type="button" data-sidebar-slot="${idx}" title="${escapeHtml(slotPath)}">
                          <span class="sidebar-slot-name">${escapeHtml(slotName)}</span>
                          <span class="sidebar-slot-path mono">${escapeHtml(slotPath)}</span>
                        </button>
                        <button class="slot-icon-action" type="button" data-sidebar-rename-slot="${idx}" aria-label="Rename ${escapeHtml(slotName)}" title="Rename slot">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
                        </button>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `
            : ''
        }

        <div class="sidebar-footer">
          <div class="sidebar-status-line">
            <span>Auto-updates</span>
            <span class="mono" style="color:var(--success-text);">Enforced</span>
          </div>
          <div class="sidebar-status-line">
            <span>Explorer sync</span>
            <span class="mono" style="color:var(--success-text);">Automatic</span>
          </div>
        </div>
      </aside>

      <div class="workspace-main">
        <header class="topbar">
          <div class="topbar-left">
            <h1 class="topbar-title">${escapeHtml(viewTitle)}</h1>
            <span class="sep">·</span>
            <span class="topbar-sub">${escapeHtml(viewSubtitle)}</span>
          </div>
          <div class="topbar-actions">
            <button
              id="floatingWindowBtn"
              class="btn sm ${floatingMode ? 'primary' : ''}"
              type="button"
              title="Open compact always-on-top Floating Quick-Paste window to paste links while browsing"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2"/>
                <rect x="11" y="10" width="8" height="7" rx="1"/>
              </svg>
              <span>${floatingMode ? 'Floating Active' : 'Floating Window'}</span>
            </button>
            ${
              accessMode === 'licensed'
                ? `
                  ${prefs.showReferralActions ? '<button id="referralBtn" class="btn sm" type="button">Refer &amp; Earn</button>' : ''}
                  <button id="licenseBtn" class="btn sm" type="button" aria-label="${unreadNotif ? 'License (new update)' : 'License'}">
                    License
                    ${unreadNotif ? `<span class="notif-dot ${unreadDeclined ? 'declined' : ''}" aria-hidden="true"></span>` : ''}
                  </button>
                `
                : `
                  <button id="referralBtn" class="btn sm referral-btn ${remainingClips === 0 ? 'empty' : ''}" type="button">
                    ${remainingClips} free ${remainingClips === 1 ? 'clip' : 'clips'} · Refer
                  </button>
                  <button id="activateKeyHeaderBtn" class="btn primary sm" type="button">Activate key</button>
                `
            }
            <button id="topSettingsBtn" class="btn sm ${currentView === 'settings' ? 'primary' : ''}" type="button" aria-label="Settings">Settings</button>
          </div>
        </header>

        <main class="workspace-content">
          ${renderResetNotificationBanner()}
          ${renderExpiryBanner()}
          ${renderReferralEmptyBanner()}
          ${bodyHtml}
        </main>
      </div>
    </div>
    ${
      floatingMode && !api.isDesktop()
        ? renderFloatingWindow({
            settings,
            audioOnly: audioOnlyChecked,
            draftUrl: floatingDraftUrl,
            busy,
            queuedCount,
            progress: progressState,
            accessMode,
            referralStatus,
            isDesktop: false,
            lastSavedFolder: floatingLastSavedFolder,
            webPosition: floatingWebPosition,
          })
        : ''
    }
  `;

  bindMainHandlers();
  if (floatingMode && !api.isDesktop()) {
    bindFloatingHandlers();
  }
}

function bindFloatingHandlers() {
  const cardEl = document.getElementById('floatingWindowCard');
  const handleEl = document.getElementById('floatingDragHandle');
  if (cardEl && handleEl && !api.isDesktop()) {
    unbindFloatingDrag = bindFloatingWebDrag(cardEl, handleEl, (pos) => {
      floatingWebPosition = pos;
    });
  }

  document.getElementById('exitFloatingBtn')?.addEventListener('click', () => {
    void toggleFloatingMode(false);
  });

  const urlInput = document.getElementById('floatingUrlInput') as HTMLInputElement | null;
  if (urlInput) {
    urlInput.addEventListener('input', () => {
      floatingDraftUrl = urlInput.value;
    });

    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submitFloatingUrl(urlInput.value);
      }
    });

    urlInput.addEventListener('paste', (e) => {
      const pasted = e.clipboardData?.getData('text') ?? '';
      const cleanUrl = extractFirstDownloadableUrl(pasted);
      if (!cleanUrl) return;
      if (settings.UiPreferences.floatingAutoDownload) {
        e.preventDefault();
        urlInput.value = cleanUrl;
        floatingDraftUrl = cleanUrl;
        void submitFloatingUrl(cleanUrl);
      }
    });
  }

  const dropZone = document.getElementById('floatingDropZone');
  if (dropZone && cardEl) {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    };
    const onDragLeave = (e: DragEvent) => {
      const related = e.relatedTarget as Node | null;
      if (!related || !cardEl.contains(related)) {
        dropZone.classList.remove('drag-over');
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const droppedText =
        e.dataTransfer?.getData('text/uri-list') ||
        e.dataTransfer?.getData('text/plain') ||
        '';
      const cleanUrl = extractFirstDownloadableUrl(droppedText);
      if (!cleanUrl) {
        progressState.stage = 'Unrecognized drop';
        progressState.detail = 'Drop a video link from your browser address bar or share menu.';
        updateProgressDOM();
        return;
      }
      floatingDraftUrl = cleanUrl;
      if (urlInput) urlInput.value = cleanUrl;
      if (settings.UiPreferences.floatingAutoDownload) {
        void submitFloatingUrl(cleanUrl);
      } else {
        progressState.stage = 'Link ready';
        progressState.detail = 'Click Download or press Enter to save this clip.';
        updateProgressDOM();
      }
    };

    cardEl.addEventListener('dragover', onDragOver);
    cardEl.addEventListener('dragleave', onDragLeave);
    cardEl.addEventListener('drop', onDrop);
  }

  document.getElementById('floatingPasteDownloadBtn')?.addEventListener('click', async () => {
    try {
      const clipText = await navigator.clipboard.readText();
      const cleanUrl = extractFirstDownloadableUrl(clipText);
      if (cleanUrl) {
        floatingDraftUrl = cleanUrl;
        if (urlInput) urlInput.value = cleanUrl;
        await submitFloatingUrl(cleanUrl);
        return;
      }
      progressState.stage = 'No video link in clipboard';
      progressState.detail = 'Copy a YouTube, TikTok, Instagram, X, or Twitch link first, then click Paste & Download.';
      updateProgressDOM();
    } catch {
      if (urlInput) {
        urlInput.focus();
        urlInput.select();
      }
      progressState.stage = 'Press Ctrl+V to paste';
      progressState.detail = 'Clipboard shortcut was blocked — press Ctrl+V directly inside the link box above.';
      updateProgressDOM();
    }
  });

  document.getElementById('floatingDownloadBtn')?.addEventListener('click', () => {
    const val = urlInput ? urlInput.value : floatingDraftUrl;
    void submitFloatingUrl(val);
  });

  document.getElementById('floatingCancelBtn')?.addEventListener('click', async () => {
    stopQueueRequested = true;
    if (currentJobId) await api.cancelDownload(currentJobId);
  });

  document.getElementById('floatingSlotSel')?.addEventListener('change', async (e) => {
    const idx = Number((e.target as HTMLSelectElement).value);
    if (Number.isInteger(idx) && idx >= 0 && idx < 5) {
      settings.SelectedFolderSlot = idx;
      if (settings.FolderSlots[idx]) {
        settings.DownloadFolder = settings.FolderSlots[idx];
      }
      await api.saveSettings(settings);
      renderMain();
    }
  });

  document.getElementById('floatingQualitySel')?.addEventListener('change', async (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val === 'MP3') {
      audioOnlyChecked = true;
    } else {
      audioOnlyChecked = false;
      const idx = QUALITY_VALUES.indexOf(val as (typeof QUALITY_VALUES)[number]);
      if (idx >= 0) {
        settings.QualityIndex = idx;
        await api.saveSettings(settings);
      }
    }
    renderMain();
  });

  document.getElementById('floatingAutoDownloadChk')?.addEventListener('change', async (e) => {
    settings.UiPreferences.floatingAutoDownload = (e.target as HTMLInputElement).checked;
    await api.saveSettings(settings);
  });

  document.getElementById('floatingOpenFolderBtn')?.addEventListener('click', () => {
    void handleOpenFolder(floatingLastSavedFolder || settings.DownloadFolder);
  });

  document.getElementById('floatingReferralBtn')?.addEventListener('click', async () => {
    await toggleFloatingMode(false);
    showReferralDialog();
  });

  document.getElementById('floatingViewQueueBtn')?.addEventListener('click', async () => {
    currentView = 'downloader';
    lowerTab = 'queue';
    await toggleFloatingMode(false);
  });
}

function bindMainHandlers() {
  // Primary sidebar navigation
  document.querySelectorAll('[data-nav]').forEach((el) => {
    (el as HTMLButtonElement).onclick = () => {
      captureCurrentInputs();
      const target = (el as HTMLElement).dataset.nav as MainView;
      if (target && target !== currentView) {
        currentView = target;
        confirmDeleteId = null;
        if (target === 'library' || target === 'player') {
          void syncLibraryFromDisk(true);
        }
        renderMain();
      }
    };
  });

  document.getElementById('floatingWindowBtn')?.addEventListener('click', () => {
    void toggleFloatingMode(!floatingMode);
  });

  document.getElementById('topSettingsBtn')?.addEventListener('click', () => {
    captureCurrentInputs();
    currentView = currentView === 'settings' ? 'downloader' : 'settings';
    renderMain();
  });

  // Sidebar quick slot switcher & inline rename
  document.querySelectorAll('[data-sidebar-slot]').forEach((el) => {
    (el as HTMLButtonElement).onclick = async () => {
      captureCurrentInputs();
      const idx = Number((el as HTMLElement).dataset.sidebarSlot);
      if (Number.isInteger(idx) && idx >= 0 && idx < 5) {
        settings.SelectedFolderSlot = idx;
        if (settings.FolderSlots[idx]) {
          settings.DownloadFolder = settings.FolderSlots[idx];
        }
        await api.saveSettings(settings);
        renderMain();
      }
    };
  });

  document.querySelectorAll('[data-sidebar-rename-slot]').forEach((el) => {
    (el as HTMLButtonElement).onclick = (e) => {
      e.stopPropagation();
      const idx = Number((el as HTMLElement).dataset.sidebarRenameSlot);
      if (Number.isInteger(idx)) openRenameSlotDialog(idx);
    };
  });

  // Top bar & banner actions
  document.getElementById('licenseBtn')?.addEventListener('click', () => showLicenseDialog());
  document.getElementById('referralBtn')?.addEventListener('click', () => showReferralDialog());
  document.getElementById('activateKeyHeaderBtn')?.addEventListener('click', () => renderActivation(''));
  document.getElementById('bannerOpenReferralBtn')?.addEventListener('click', () => showReferralDialog());
  document.getElementById('bannerActivateKeyBtn')?.addEventListener('click', () => renderActivation(''));
  document.getElementById('viewLicenseFromBannerBtn')?.addEventListener('click', () => showLicenseDialog());

  document.getElementById('renewLicenseBannerLink')?.addEventListener('click', (e) => {
    if (api.isDesktop()) {
      e.preventDefault();
      void api.openExternalUrl(WEBSITE_PRICING_URL);
    }
  });

  document.getElementById('dismissExpiryBannerBtn')?.addEventListener('click', () => {
    expiryBannerDismissed = true;
    captureCurrentInputs();
    renderMain();
  });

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

  // ---------- Downloader view bindings ----------
  if (currentView === 'downloader') {
    document.getElementById('calloutOpenFloatingBtn')?.addEventListener('click', () => {
      void toggleFloatingMode(true);
    });

    document.getElementById('calloutHideFloatingBtn')?.addEventListener('click', async () => {
      captureCurrentInputs();
      settings.UiPreferences.showFloatingGuide = false;
      await api.saveSettings(settings);
      showToast('Guide hidden — you can still open Floating Window from the top bar or Settings.');
      renderMain();
    });

    document.querySelectorAll('[data-tab]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        captureCurrentInputs();
        activeTab = Number((el as HTMLElement).dataset.tab);
        renderMain();
      };
    });

    document.querySelectorAll('[data-panel-tab]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        captureCurrentInputs();
        lowerTab = (el as HTMLElement).dataset.panelTab as LowerPanelTab;
        if (lowerTab === 'history') {
          void syncLibraryFromDisk(true);
        }
        renderMain();
      };
    });

    const urlInputEl = document.getElementById('urlInput') as HTMLTextAreaElement | null;
    const linkHintEl = document.getElementById('linkCountHint');
    if (urlInputEl) {
      const syncLinkHint = () => {
        drafts[activeTab].url = urlInputEl.value;
        if (linkHintEl) linkHintEl.textContent = getLinkCountHint(urlInputEl.value);
      };
      const triggerDownloaderAutoSubmit = async () => {
        captureCurrentInputs();
        const { valid } = parseBatchUrls(drafts[activeTab].url);
        if (valid.length === 0) return;
        const busyNow = Boolean(currentJobId) || queueRunning;
        if (busyNow) {
          const added = enqueueFromCurrentInputs(true);
          if (added.length > 0) {
            showToast(`Added ${added.length} pasted ${added.length === 1 ? 'clip' : 'clips'} to active queue.`);
          }
          return;
        }
        if (valid.length > 1) {
          const added = enqueueFromCurrentInputs(true);
          if (added.length > 0) await runQueue();
          return;
        }
        const added = enqueueFromCurrentInputs(false);
        if (added.length === 1) await runSingleItem(added[0]);
      };

      urlInputEl.addEventListener('input', syncLinkHint);
      urlInputEl.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          const dlBtn = document.getElementById('downloadBtn') as HTMLButtonElement | null;
          if (dlBtn && !dlBtn.disabled) dlBtn.click();
        }
      });

      urlInputEl.addEventListener('paste', (e) => {
        if (!settings.UiPreferences.downloaderAutoDownload) return;
        const pasted = e.clipboardData?.getData('text') ?? '';
        const { valid } = parseBatchUrls(pasted);
        if (valid.length === 0) return;
        e.preventDefault();
        const existing = urlInputEl.value.trim();
        urlInputEl.value = existing ? `${existing}\n${valid.join('\n')}` : valid.join('\n');
        syncLinkHint();
        void triggerDownloaderAutoSubmit();
      });

      document.getElementById('pasteBtn')?.addEventListener('click', async () => {
        try {
          const text = await navigator.clipboard.readText();
          const trimmed = text.trim();
          if (!trimmed) return;
          const existing = urlInputEl.value.trim();
          urlInputEl.value = existing ? `${existing}\n${trimmed}` : trimmed;
          syncLinkHint();
          if (settings.UiPreferences.downloaderAutoDownload) {
            const { valid } = parseBatchUrls(urlInputEl.value);
            if (valid.length > 0) {
              await triggerDownloaderAutoSubmit();
            }
          }
        } catch {
          progressState.detail = 'Clipboard access was blocked. Paste directly into the link box.';
          updateProgressDOM();
        }
      });
    }

    document.getElementById('downloaderAutoDownloadChk')?.addEventListener('change', async (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      settings.UiPreferences.downloaderAutoDownload = checked;
      await api.saveSettings(settings);
      showToast(checked ? 'Auto-download on paste enabled for Downloader.' : 'Auto-download on paste disabled for Downloader.');
    });

    document.getElementById('audioOnly')?.addEventListener('change', () => {
      captureCurrentInputs();
      renderMain();
    });

    document.getElementById('qualitySel')?.addEventListener('change', async (e) => {
      const val = (e.target as HTMLSelectElement).value as (typeof QUALITY_VALUES)[number];
      const idx = QUALITY_VALUES.indexOf(val);
      if (idx >= 0) {
        settings.QualityIndex = idx;
        await api.saveSettings(settings);
      }
    });

    document.getElementById('slotSel')?.addEventListener('change', async (e) => {
      captureCurrentInputs();
      settings.SelectedFolderSlot = Number((e.target as HTMLSelectElement).value);
      if (settings.FolderSlots[settings.SelectedFolderSlot]) {
        settings.DownloadFolder = settings.FolderSlots[settings.SelectedFolderSlot];
      }
      await api.saveSettings(settings);
      renderMain();
    });

    document.getElementById('renameActiveSlotBtn')?.addEventListener('click', () => {
      openRenameSlotDialog(settings.SelectedFolderSlot);
    });

    document.getElementById('openBtn')?.addEventListener('click', () => {
      void handleOpenFolder(settings.DownloadFolder);
    });

    document.getElementById('changeBtn')?.addEventListener('click', () => {
      void handlePickFolderForSlot(settings.SelectedFolderSlot);
    });

    document.getElementById('updateBtn')?.addEventListener('click', () => {
      void runMandatoryUpdateCheck(false);
    });

    document.getElementById('addToQueueBtn')?.addEventListener('click', () => {
      enqueueFromCurrentInputs(true);
    });

    document.getElementById('downloadBtn')?.addEventListener('click', async () => {
      captureCurrentInputs();
      const { valid } = parseBatchUrls(drafts[activeTab].url);
      if (valid.length > 1) {
        const added = enqueueFromCurrentInputs(true);
        if (added.length > 0) await runQueue();
        return;
      }
      const added = enqueueFromCurrentInputs(false);
      if (added.length === 1) await runSingleItem(added[0]);
    });

    document.getElementById('cancelBtn')?.addEventListener('click', async () => {
      stopQueueRequested = true;
      if (currentJobId) await api.cancelDownload(currentJobId);
    });

    // Queue controls
    document.getElementById('startQueueBtn')?.addEventListener('click', () => void runQueue());
    document.getElementById('stopQueueBtn')?.addEventListener('click', async () => {
      stopQueueRequested = true;
      if (currentJobId) await api.cancelDownload(currentJobId);
    });
    document.getElementById('retryFailedBtn')?.addEventListener('click', () => {
      queueItems = queueItems.map((item) =>
        item.status === 'failed' || item.status === 'cancelled'
          ? { ...item, status: 'queued', progress: 0, detail: 'Queued for retry' }
          : item
      );
      renderMain();
    });
    document.getElementById('clearDoneBtn')?.addEventListener('click', () => {
      queueItems = queueItems.filter((item) => item.status !== 'completed');
      renderMain();
    });
    document.querySelectorAll('[data-remove-queue]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const id = (el as HTMLElement).dataset.removeQueue;
        queueItems = queueItems.filter((item) => item.id !== id || item.status === 'downloading');
        renderMain();
      };
    });

    // History controls
    document.getElementById('historyOpenLibraryBtn')?.addEventListener('click', () => {
      currentView = 'library';
      void syncLibraryFromDisk(true);
      renderMain();
    });

    document.getElementById('clearHistoryBtn')?.addEventListener('click', () => {
      historyEntries = [];
      api.saveHistory(historyEntries);
      renderMain();
    });

    document.getElementById('completedPlayTrimBtn')?.addEventListener('click', () => {
      if (lastCompletedVideo) handleOpenMediaFile(lastCompletedVideo);
    });

    document.getElementById('completedRevealBtn')?.addEventListener('click', () => {
      if (lastCompletedVideo) {
        void handleRevealInExplorer(lastCompletedVideo.filePath, lastCompletedVideo.folder);
      }
    });

    document.querySelectorAll('[data-history-play]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyPlay);
        if (!entry) return;
        const clip = findLibraryVideoForHistory(entry);
        if (clip) {
          handleOpenMediaFile(clip);
        } else {
          showToast('Clip file is no longer in Library.', true);
        }
      };
    });

    document.querySelectorAll('[data-history-open]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyOpen);
        if (!entry) return;
        void handleRevealInExplorer(entry.filePath, entry.folder);
      };
    });

    document.querySelectorAll('[data-history-copy]').forEach((el) => {
      (el as HTMLButtonElement).onclick = async () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyCopy);
        if (!entry) return;
        try {
          await navigator.clipboard.writeText(entry.url);
          showToast(`Copied link: ${summarizeUrlLabel(entry.url)}`);
        } catch {
          showToast(`Link: ${entry.url}`);
        }
      };
    });

    document.querySelectorAll('[data-history-requeue]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyRequeue);
        if (!entry) return;
        const trimParts = entry.trimLabel ? entry.trimLabel.split(' - ') : [];
        queueItems = [
          ...queueItems,
          {
            id: crypto.randomUUID(),
            url: entry.url,
            folder: entry.folder,
            slotIndex: settings.SelectedFolderSlot,
            slotName: entry.slotName || settings.FolderSlotNames[settings.SelectedFolderSlot],
            quality: entry.quality,
            audioOnly: entry.audioOnly,
            playlist: accessMode === 'referral' ? false : entry.playlist,
            fileName: entry.fileName,
            trimStart: trimParts[0] ?? null,
            trimEnd: trimParts[1] ?? null,
            editorReady: entry.editorReady,
            status: 'queued',
            progress: 0,
            detail: 'Re-queued from history',
            addedAt: new Date().toISOString(),
          },
        ];
        lowerTab = 'queue';
        progressState.stage = 'Re-queued clip';
        progressState.detail = entry.fileName || summarizeUrlLabel(entry.url);
        renderMain();
      };
    });

    document.querySelectorAll('[data-history-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyDelete);
        if (!entry) return;
        const target = entry.libraryId || entry.filePath;
        if (!target) return;
        if (settings.UiPreferences.confirmBeforeDelete) {
          confirmDeleteId = `hist:${entry.id}`;
          renderMain();
        } else {
          void handleDeleteVideo(target, entry.fileName || undefined);
        }
      };
    });

    document.querySelectorAll('[data-history-cancel-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        confirmDeleteId = null;
        renderMain();
      };
    });

    document.querySelectorAll('[data-history-confirm-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyConfirmDelete);
        if (!entry) return;
        const target = entry.libraryId || entry.filePath;
        if (target) void handleDeleteVideo(target, entry.fileName || undefined);
      };
    });
  }

  // ---------- Library view bindings ----------
  if (currentView === 'library') {
    const searchEl = document.getElementById('librarySearchInput') as HTMLInputElement | null;
    if (searchEl) {
      searchEl.oninput = () => {
        const caret = searchEl.selectionStart ?? searchEl.value.length;
        libraryFilter.query = searchEl.value;
        renderMain();
        const nextInput = document.getElementById('librarySearchInput') as HTMLInputElement | null;
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(caret, caret);
        }
      };
    }

    document.getElementById('librarySlotFilter')?.addEventListener('change', (e) => {
      const raw = (e.target as HTMLSelectElement).value;
      libraryFilter.slotIndex = raw === 'all' ? 'all' : Number(raw);
      renderMain();
    });

    document.getElementById('libraryMediaFilter')?.addEventListener('change', (e) => {
      libraryFilter.mediaType = (e.target as HTMLSelectElement).value as LibraryFilterState['mediaType'];
      renderMain();
    });

    document.getElementById('librarySortSelect')?.addEventListener('change', (e) => {
      libraryFilter.sortBy = (e.target as HTMLSelectElement).value as LibraryFilterState['sortBy'];
      renderMain();
    });

    document.getElementById('emptyLibraryGoDownloaderBtn')?.addEventListener('click', () => {
      currentView = 'downloader';
      renderMain();
    });

    document.getElementById('resetLibraryFiltersBtn')?.addEventListener('click', () => {
      libraryFilter = { query: '', slotIndex: 'all', mediaType: 'all', sortBy: 'newest' };
      renderMain();
    });

    document.querySelectorAll('[data-lib-open]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const item = libraryItems.find((v) => v.id === (el as HTMLElement).dataset.libOpen);
        if (item) void handleOpenMediaFile(item);
      };
    });

    document.querySelectorAll('[data-lib-folder]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const item = libraryItems.find((v) => v.id === (el as HTMLElement).dataset.libFolder);
        if (item) void handleRevealInExplorer(item.filePath, item.folder);
      };
    });

    document.querySelectorAll('[data-lib-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const item = libraryItems.find((v) => v.id === (el as HTMLElement).dataset.libDelete);
        if (!item) return;
        if (settings.UiPreferences.confirmBeforeDelete) {
          confirmDeleteId = item.id;
          renderMain();
        } else {
          void handleDeleteVideo(item.id, item.title);
        }
      };
    });

    document.querySelectorAll('[data-lib-cancel-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        confirmDeleteId = null;
        renderMain();
      };
    });

    document.querySelectorAll('[data-lib-confirm-delete]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const item = libraryItems.find((v) => v.id === (el as HTMLElement).dataset.libConfirmDelete);
        if (item) void handleDeleteVideo(item.id, item.title);
      };
    });
  }

  // ---------- Embedded Media Player & Clip Trimmer bindings ----------
  if (currentView === 'player') {
    const host = document.getElementById('embeddedMediaPlayerHost');
    if (host) {
      unmountEmbeddedPlayer = mountEmbeddedMediaPlayer(host, {
        playlist: libraryItems,
        activeVideoId: activePlayerVideoId,
        onRevealFolder: (clip) => {
          void handleRevealInExplorer(clip.filePath, clip.folder);
        },
        onOpenExternal: (clip) => {
          void handleOpenExternalMediaFile(clip);
        },
        onClipUpdated: (updated, replacedOriginal) => {
          if (replacedOriginal) {
            libraryItems = libraryItems.map((v) => (v.id === updated.id ? updated : v));
          } else {
            libraryItems = [updated, ...libraryItems.filter((v) => v.id !== updated.id)];
          }
          activePlayerVideoId = updated.id;
          syncHistoryMetadataFromLibrary(libraryItems);
          renderMain();
        },
        onSelectClip: (clip) => {
          activePlayerVideoId = clip.id;
        },
        onNotify: (message, isError) => {
          showToast(message, Boolean(isError));
        },
        onGoDownloader: () => {
          currentView = 'downloader';
          renderMain();
        },
      });
    }
  }

  // ---------- Settings view bindings ----------
  if (currentView === 'settings') {
    document.querySelectorAll('[data-ui-pref]').forEach((el) => {
      const input = el as HTMLInputElement;
      input.onchange = async () => {
        const key = input.dataset.uiPref as keyof UiPreferences;
        if (key === 'launchOnStartup') {
          try {
            const applied = await api.setAutoStartup(input.checked);
            settings.UiPreferences.launchOnStartup = applied;
            settingsSavedNotice = applied ? 'Startup enabled' : 'Startup disabled';
            showToast(applied ? 'Clip Downloader will now start automatically with Windows.' : 'Windows auto-startup disabled.');
          } catch (err) {
            input.checked = settings.UiPreferences.launchOnStartup;
            showToast(err instanceof Error ? err.message : 'Could not update Windows startup setting.', true);
          }
          renderMain();
          return;
        }
        settings.UiPreferences[key] = input.checked;
        await api.saveSettings(settings);
        syncExplorerAutoPoll();
        settingsSavedNotice = 'Saved';
        renderMain();
      };
    });

    document.getElementById('testCompletionSoundBtn')?.addEventListener('click', () => {
      playDownloadCompleteSound();
    });

    document.querySelectorAll('[data-set-theme]').forEach((el) => {
      (el as HTMLButtonElement).onclick = async () => {
        const nextTheme = (el as HTMLElement).dataset.setTheme as 'dark' | 'light';
        if (nextTheme === 'dark' || nextTheme === 'light') {
          settings.Theme = nextTheme;
          await api.saveSettings(settings);
          settingsSavedNotice = 'Theme updated';
          renderMain();
        }
      };
    });

    document.querySelectorAll('[data-slot-save-name]').forEach((el) => {
      (el as HTMLButtonElement).onclick = async () => {
        const idx = Number((el as HTMLElement).dataset.slotSaveName);
        const input = document.querySelector(`[data-slot-name-input="${idx}"]`) as HTMLInputElement | null;
        if (!input) return;
        try {
          await applySlotRename(idx, input.value);
        } catch (err) {
          slotEditError = err instanceof Error ? err.message : String(err);
          renderMain();
        }
      };
    });

    document.querySelectorAll('[data-slot-name-input]').forEach((el) => {
      const input = el as HTMLInputElement;
      input.onkeydown = async (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const idx = Number(input.dataset.slotNameInput);
          try {
            await applySlotRename(idx, input.value);
          } catch (err) {
            slotEditError = err instanceof Error ? err.message : String(err);
            renderMain();
          }
        }
      };
    });

    document.querySelectorAll('[data-slot-change-folder]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const idx = Number((el as HTMLElement).dataset.slotChangeFolder);
        void handlePickFolderForSlot(idx);
      };
    });

    document.querySelectorAll('[data-slot-open-folder]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        const idx = Number((el as HTMLElement).dataset.slotOpenFolder);
        const folder = settings.FolderSlots[idx] || settings.DownloadFolder;
        void handleOpenFolder(folder);
      };
    });

    document.querySelectorAll('[data-slot-select]').forEach((el) => {
      (el as HTMLButtonElement).onclick = async () => {
        const idx = Number((el as HTMLElement).dataset.slotSelect);
        settings.SelectedFolderSlot = idx;
        if (settings.FolderSlots[idx]) {
          settings.DownloadFolder = settings.FolderSlots[idx];
        }
        await api.saveSettings(settings);
        settingsSavedNotice = `Active slot set to ${settings.FolderSlotNames[idx]}`;
        renderMain();
      };
    });

    document.getElementById('settingsCleanupOldFilesBtn')?.addEventListener('click', async () => {
      try {
        const report = await api.cleanupOldUpdateFiles();
        if (report.filesRemoved > 0) {
          const msg = `Cleaned ${report.filesRemoved} old ${report.filesRemoved === 1 ? 'file' : 'files'} (${formatBytes(report.bytesFreed)} freed).`;
          updateStatusText = msg;
          showToast(msg);
        } else {
          updateStatusText = 'No old update files or temporary installers found.';
          showToast('Storage is already clean.');
        }
        renderMain();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not clean old files.', true);
      }
    });

    document.getElementById('settingsCheckUpdatesBtn')?.addEventListener('click', () => {
      void runMandatoryUpdateCheck(false);
    });
  }
}

async function runMandatoryUpdateCheck(isBackground: boolean): Promise<boolean> {
  if (checkingUpdates) return isUpdateLockoutActive();
  checkingUpdates = true;
  if (!isBackground) {
    manualCheckingUpdates = true;
    updateStatusText = 'Checking update server...';
    progressState.stage = 'Checking for updates...';
    updateProgressDOM();
    renderMain();
  }
  try {
    const info = await api.checkMandatoryUpdate();
    if (info.updateRequired) {
      updateStatusText = info.reason;
      if (floatingMode) {
        floatingMode = false;
        void api.setFloatingMode(false);
      }
      activateMandatoryUpdateLockout(info);
      return true;
    }
    if (!isBackground) {
      updateStatusText = `You are up to date (v${CURRENT_APP_VERSION}).`;
      progressState.stage = 'You are up to date';
      progressState.detail = `Installed version v${CURRENT_APP_VERSION} is current.`;
      updateProgressDOM();
      showToast(`Clip Downloader v${CURRENT_APP_VERSION} is up to date.`);
    }
    return false;
  } catch (err) {
    if (!isBackground) {
      const msg = err instanceof Error ? err.message : String(err);
      updateStatusText = `Update check failed: ${msg}`;
      progressState.stage = 'Update check failed';
      progressState.detail = msg;
      updateProgressDOM();
    }
    return isUpdateLockoutActive();
  } finally {
    checkingUpdates = false;
    if (!isBackground) {
      manualCheckingUpdates = false;
      renderMain();
    }
  }
}

async function startMain(initialStatus?: LicenseStatus | null, mode: AccessMode = 'licensed') {
  accessMode = mode;
  api.setPreviewAccessMode(mode);
  if (mode === 'referral') {
    playlistChecked = false;
  }
  settings = await api.loadSettings();
  libraryItems = await api.loadLibrary();
  historyEntries = api.loadHistory();
  const initialTamper = api.consumeTamperWarning();
  if (initialTamper) {
    showToast(initialTamper, true);
  }

  if (mode === 'licensed' && initialStatus && typeof initialStatus.days === 'number' && typeof initialStatus.max_devices === 'number') {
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
  } else if (mode === 'referral') {
    licenseDetails = null;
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
      if (p.completed_item) {
        completedItemByJobId.set(p.id, p.completed_item);
      }
      const item = queueItems.find((q) => q.id === p.id);
      if (item && typeof p.percent === 'number') {
        item.progress = p.percent;
        item.detail = p.detail;
        const badge = document.querySelector(`[data-queue-id="${CSS.escape(p.id)}"] .state-text`);
        if (badge && item.status === 'downloading') {
          badge.textContent = `Downloading ${Math.round(p.percent)}%`;
        }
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

    await api.onLibrarySynced((payload) => {
      applyLibrarySyncPayload(payload);
    });

    // Re-sync instantly when user returns from Windows File Explorer
    window.addEventListener('focus', () => {
      if (!isUpdateLockoutActive()) {
        void syncLibraryFromDisk(true);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !isUpdateLockoutActive()) {
        void syncLibraryFromDisk(true);
      }
    });
  }

  // Expose deterministic test helper for external explorer deletion verification in web preview
  if (!api.isDesktop() && typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__clipDownloaderSyncTest = {
      simulateExternalDelete: (filePath: string) => api.simulateExternalExplorerDelete(filePath),
    };
  }

  renderMain();
  syncExplorerAutoPoll();

  if (mode === 'licensed') {
    void refreshLicenseDetails(true);
  }
  void refreshReferralStatus(true);
  void syncLibraryFromDisk(true);

  // Always enforce mandatory update check on launch and periodically every 15 minutes
  void runMandatoryUpdateCheck(true);
  if (!updatePollTimer) {
    updatePollTimer = setInterval(() => {
      void runMandatoryUpdateCheck(true);
    }, 15 * 60_000);
  }
}

(async () => {
  try {
    installProductionWebViewLockdown();

    // Bind mandatory update lockout and runtime security listeners immediately at boot
    await api.onUpdateLockout((info) => {
      if (info.updateRequired) {
        if (floatingMode) {
          floatingMode = false;
          void api.setFloatingMode(false);
        }
        activateMandatoryUpdateLockout(info);
      }
    });
    await api.onSecurityAlert((msg) => {
      if (msg) {
        showToast(msg.replace(/^SECURITY_TAMPER:\s*/i, ''), true);
      }
    });

    // Check mandatory update lockout immediately on startup before allowing any interaction
    const existingLockout = await api.getUpdateLockout();
    if (existingLockout?.updateRequired) {
      activateMandatoryUpdateLockout(existingLockout);
    }

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('mode') === 'referral') {
      referralStatus = await api.getReferralStatus();
      await startMain(null, 'referral');
      return;
    }
    const saved = await api.autoValidateLicense();
    if (saved && saved.status === 'update_required') {
      activateMandatoryUpdateLockout({
        updateRequired: true,
        currentVersion: CURRENT_APP_VERSION,
        latestVersion: saved.min_version || 'latest',
        releaseNotes: '',
        downloadUrl: null,
        reason: saved.message || 'This version of Clip Downloader is outdated and disabled for security.',
      });
      return;
    }
    if (saved && saved.active) {
      await startMain(saved, 'licensed');
      return;
    }
    renderActivation(saved ? saved.message : '');
    void runMandatoryUpdateCheck(true);
  } catch (err) {
    renderActivation(err instanceof Error ? err.message : String(err));
  }
})();
