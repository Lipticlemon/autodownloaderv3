import './styles.css';
import {
  api,
  AppSettings,
  HistoryEntry,
  LicenseDetails,
  LicenseStatus,
  QueueItem,
  ReferralStatus,
} from './api';
import { openLicenseModal } from './licenseModal';
import { openReferralModal } from './referralModal';
import {
  escapeHtml,
  getExpiringSoonDays,
  hasUnreadResetNotification,
  normalizeFileName,
  parseBatchUrls,
  prependHistory,
  shouldRunAutoUpdateCheck,
  summarizeUrlLabel,
  validateReferralCode,
  validateTrimRange,
} from './webRuntime';

const PLATFORMS = [
  { name: 'All', color: '#6c52e8' },
  { name: 'Instagram', color: '#e1306c' },
  { name: 'YouTube', color: '#e62117' },
  { name: 'TikTok', color: '#14b8a6' },
];

const QUALITY_VALUES = ['Best', '1080p', '720p'] as const;
const WEBSITE_PRICING_URL = 'https://clip-downloader.digital-world-9896a4.workers.dev/#pricing';

type AccessMode = 'licensed' | 'referral';
type LowerPanelTab = 'queue' | 'history' | 'logs';

const app = document.getElementById('app')!;
let settings: AppSettings;
let accessMode: AccessMode = 'licensed';
let activeTab = 0;
let lowerTab: LowerPanelTab = 'queue';
const drafts = PLATFORMS.map(() => ({ url: '', fileName: '', trimStart: '', trimEnd: '' }));
const logs: string[] = [];
let queueItems: QueueItem[] = [];
let historyEntries: HistoryEntry[] = [];
let currentJobId: string | null = null;
let queueRunning = false;
let stopQueueRequested = false;
let audioOnlyChecked = false;
let playlistChecked = false;
let editorReadyChecked = false;
let listenersBound = false;
let autoUpdateCheckedThisSession = false;
let checkingUpdates = false;
let licenseDetails: LicenseDetails | null = null;
let referralStatus: ReferralStatus | null = null;
let expiryBannerDismissed = false;
let resetPollTimer: ReturnType<typeof setInterval> | null = null;

let progressState = {
  stage: 'Ready when you are',
  detail: 'Paste one or multiple video links above to start downloading or build a queue.',
  percent: 0,
  percentLabel: '',
};

function renderActivation(message = '') {
  app.innerHTML = `
    <main class="card" style="max-width:500px;margin:64px auto;">
      <div class="brand" style="margin-bottom:16px;">
        <div class="logo" aria-hidden="true">↓</div>
        <div>
          <h2>Activate Clip Downloader</h2>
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
        <button id="viewLicenseFromBannerBtn" class="btn" type="button">View license</button>
        <button id="dismissResetNotifBtn" class="btn primary" type="button">Dismiss</button>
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
        <a id="renewLicenseBannerLink" class="btn primary" href="${WEBSITE_PRICING_URL}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Renew license</a>
        <button id="dismissExpiryBannerBtn" class="btn" type="button">Dismiss</button>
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
        <button id="bannerOpenReferralBtn" class="btn primary" type="button">Refer &amp; Earn</button>
        <button id="bannerActivateKeyBtn" class="btn" type="button">Activate key</button>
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
  quality: string;
  audioOnly: boolean;
  playlist: boolean;
  fileName: string | null;
  trimLabel: string | null;
  editorReady: boolean;
}) {
  const entry: HistoryEntry = {
    id: crypto.randomUUID(),
    url: item.url,
    folder: item.folder,
    quality: item.quality,
    audioOnly: item.audioOnly,
    playlist: item.playlist,
    fileName: item.fileName,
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
        <div class="queue-item ${item.status}" data-queue-id="${escapeHtml(item.id)}">
          <div class="queue-item-main">
            <div class="queue-item-title">${escapeHtml(item.fileName || summarizeUrlLabel(item.url))}</div>
            <div class="queue-item-meta">
              <span class="meta-tag">${escapeHtml(item.audioOnly ? 'MP3' : item.quality)}</span>
              ${!item.audioOnly && item.editorReady ? '<span class="meta-tag accent">H.264 Editor-Ready</span>' : ''}
              ${trimLabel ? `<span class="meta-tag accent">Trim ${escapeHtml(trimLabel)}</span>` : ''}
              ${item.playlist ? '<span class="meta-tag">Playlist</span>' : ''}
              <span>${escapeHtml(item.detail || summarizeUrlLabel(item.url))}</span>
            </div>
          </div>
          <div class="queue-item-actions">
            <span class="status-badge ${item.status}">${escapeHtml(statusLabel)}</span>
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
  const toolbar = `
    <div class="panel-toolbar">
      <span class="subtitle">${
        historyEntries.length === 0
          ? 'Completed clips will appear here for quick re-downloading or opening folders.'
          : `Showing ${historyEntries.length} recent ${historyEntries.length === 1 ? 'download' : 'downloads'} (saved locally).`
      }</span>
      <div class="panel-toolbar-actions">
        <button id="clearHistoryBtn" class="btn sm" type="button" ${historyEntries.length === 0 ? 'disabled' : ''}>Clear history</button>
      </div>
    </div>
  `;

  if (historyEntries.length === 0) {
    return `${toolbar}<div class="empty-state">No completed downloads yet.</div>`;
  }

  const rows = historyEntries
    .map(
      (entry) => `
        <div class="queue-item" data-history-id="${escapeHtml(entry.id)}">
          <div class="queue-item-main">
            <div class="queue-item-title">${escapeHtml(entry.fileName || summarizeUrlLabel(entry.url))}</div>
            <div class="queue-item-meta">
              <span class="meta-tag">${escapeHtml(entry.audioOnly ? 'MP3' : entry.quality)}</span>
              ${!entry.audioOnly && entry.editorReady ? '<span class="meta-tag accent">H.264 Editor-Ready</span>' : ''}
              ${entry.trimLabel ? `<span class="meta-tag accent">Trim ${escapeHtml(entry.trimLabel)}</span>` : ''}
              <span>${escapeHtml(formatHistoryTime(entry.completedAt))}</span>
            </div>
          </div>
          <div class="queue-item-actions">
            <button class="btn sm" type="button" data-history-open="${escapeHtml(entry.id)}">Folder</button>
            <button class="btn sm" type="button" data-history-copy="${escapeHtml(entry.id)}">Copy link</button>
            <button class="btn sm primary" type="button" data-history-requeue="${escapeHtml(entry.id)}">Re-queue</button>
          </div>
        </div>
      `
    )
    .join('');

  return `${toolbar}<div id="historyList">${rows}</div>`;
}

function renderLowerTabBody(): string {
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
  const added: QueueItem[] = valid.map((url) => ({
    id: crypto.randomUUID(),
    url,
    folder: settings.DownloadFolder,
    quality,
    audioOnly: audioOnlyChecked,
    playlist: playlistChecked,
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

async function executeDownloadItem(item: QueueItem): Promise<boolean> {
  if (accessMode === 'referral') {
    try {
      referralStatus = await api.consumeReferralCredit();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      item.status = 'failed';
      item.detail = msg;
      progressState.stage = 'Free clip credits needed';
      progressState.detail = msg;
      renderMain();
      return false;
    }
  }

  currentJobId = item.id;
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
    recordHistory({
      url: item.url,
      folder: item.folder,
      quality: item.quality,
      audioOnly: item.audioOnly,
      playlist: item.playlist,
      fileName: item.fileName,
      trimLabel,
      editorReady: item.editorReady,
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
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
      } else if (accessMode === 'referral' && referralStatus && referralStatus.remainingClips <= 0) {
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
      progressState.detail = 'Check the History tab to open folders or re-queue clips.';
      progressState.percent = 100;
      progressState.percentLabel = '100%';
    }
    stopQueueRequested = false;
    renderMain();
  }
}

function renderMain() {
  document.documentElement.setAttribute('data-theme', settings.Theme);
  const tab = PLATFORMS[activeTab];
  const draft = drafts[activeTab];
  const unreadNotif = accessMode === 'licensed' && hasUnreadResetNotification(licenseDetails);
  const unreadDeclined = unreadNotif && licenseDetails?.resetRequest?.status === 'declined';
  const remainingClips = referralStatus?.remainingClips ?? 0;
  const busy = Boolean(currentJobId) || queueRunning;

  app.innerHTML = `
    <header class="header">
      <div class="brand">
        <div class="logo" aria-hidden="true">↓</div>
        <div>
          <h1>Clip Downloader</h1>
          <div class="subtitle">Batch queue, trim clips, and export editor-ready MP4 or MP3.</div>
        </div>
      </div>
      <div class="header-actions">
        ${
          accessMode === 'licensed'
            ? `
              <button id="referralBtn" class="btn" type="button">Refer &amp; Earn</button>
              <button id="licenseBtn" class="btn license-btn" type="button" aria-label="${unreadNotif ? 'License (new update)' : 'License'}">
                License
                ${unreadNotif ? `<span class="notif-dot ${unreadDeclined ? 'declined' : ''}" aria-hidden="true"></span>` : ''}
              </button>
            `
            : `
              <button id="referralBtn" class="btn referral-btn ${remainingClips === 0 ? 'empty' : ''}" type="button">
                ${remainingClips} free ${remainingClips === 1 ? 'clip' : 'clips'} · Refer &amp; Earn
              </button>
              <button id="activateKeyHeaderBtn" class="btn primary" type="button">Activate key</button>
            `
        }
        <button id="themeBtn" class="btn" type="button">${settings.Theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <span class="pill">v2.0.1</span>
      </div>
    </header>

    <main>
      ${renderResetNotificationBanner()}
      ${renderExpiryBanner()}
      ${renderReferralEmptyBanner()}

      <div class="card">
        <div class="tabs" role="tablist" aria-label="Platform">
          ${PLATFORMS.map(
            (p, i) => `
            <button class="tab ${i === activeTab ? 'active' : ''}" role="tab" aria-selected="${i === activeTab ? 'true' : 'false'}" data-tab="${i}" type="button">
              <span class="dot" style="background:${p.color}" aria-hidden="true"></span>${p.name}
            </button>
          `
          ).join('')}
        </div>
        <div class="row align-top" style="margin-bottom:6px;">
          <textarea id="urlInput" class="url-textarea" rows="2" aria-label="Video links" placeholder="${
            activeTab === 0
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
          <label class="check-inline"><input id="playlistChk" type="checkbox" ${playlistChecked ? 'checked' : ''} /> Playlist</label>
        </div>
        <div class="row trim-row">
          <div class="trim-group">
            <span class="trim-label">Trim clip (optional)</span>
            <input id="trimStart" class="trim-input" aria-label="Trim start time" placeholder="00:00" maxlength="12" value="${escapeHtml(draft.trimStart)}" />
            <span class="trim-sep">to</span>
            <input id="trimEnd" class="trim-input" aria-label="Trim end time" placeholder="01:30" maxlength="12" value="${escapeHtml(draft.trimEnd)}" />
          </div>
          <label class="check-inline ${audioOnlyChecked ? 'disabled' : ''}" title="Prefers H.264 MP4 + AAC audio for CapCut, Premiere Pro, and DaVinci Resolve">
            <input id="editorReadyChk" type="checkbox" ${editorReadyChecked && !audioOnlyChecked ? 'checked' : ''} ${audioOnlyChecked ? 'disabled' : ''} />
            Editor-ready MP4 (H.264 / CapCut &amp; Premiere)
          </label>
        </div>
        <div class="row">
          <select id="slotSel" aria-label="Folder slot">
            ${settings.FolderSlotNames.map((n, i) => `<option value="${i}" ${i === settings.SelectedFolderSlot ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
          </select>
          <div class="subtitle" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Save to ${escapeHtml(settings.DownloadFolder)}</div>
          <button id="openBtn" class="btn" type="button">Open folder</button>
          <button id="changeBtn" class="btn" type="button">Change</button>
        </div>
        <div class="row" style="margin-bottom:0;flex-wrap:wrap;">
          <button id="downloadBtn" class="btn primary" type="button" ${busy ? 'disabled' : ''}>Download clip</button>
          <button id="addToQueueBtn" class="btn" type="button">Add to queue</button>
          <button id="cancelBtn" class="btn" type="button" ${busy ? '' : 'disabled'}>Cancel</button>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong id="statusText">${escapeHtml(progressState.stage)}</strong>
          <span id="percentText" class="subtitle">${escapeHtml(progressState.percentLabel)}</span>
        </div>
        <div class="progress-track"><div id="progressFill" class="progress-fill" style="width:${Math.min(100, Math.max(0, progressState.percent))}%"></div></div>
        <div id="detailText" class="subtitle">${escapeHtml(progressState.detail)}</div>

        <div class="subtabs">
          <div class="subtab-group" role="tablist" aria-label="Activity views">
            <button class="subtab ${lowerTab === 'queue' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'queue'}" data-panel-tab="queue" type="button">
              Queue (${queueItems.length})
            </button>
            <button class="subtab ${lowerTab === 'history' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'history'}" data-panel-tab="history" type="button">
              History (${historyEntries.length})
            </button>
            <button class="subtab ${lowerTab === 'logs' ? 'active' : ''}" role="tab" aria-selected="${lowerTab === 'logs'}" data-panel-tab="logs" type="button">
              Engine details
            </button>
          </div>
          <div style="display:flex;align-items:center;gap:12px;">
            <label class="check-inline">
              <input id="autoUpdateAppChk" type="checkbox" ${settings.AutoUpdateApp ? 'checked' : ''} /> Auto-update app
            </label>
            <button id="updateBtn" class="btn sm" type="button">Check updates</button>
          </div>
        </div>

        <div id="lowerPanelBody">
          ${renderLowerTabBody()}
        </div>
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

  document.querySelectorAll('[data-panel-tab]').forEach((el) => {
    (el as HTMLButtonElement).onclick = () => {
      captureCurrentInputs();
      lowerTab = (el as HTMLElement).dataset.panelTab as LowerPanelTab;
      renderMain();
    };
  });

  document.getElementById('licenseBtn')?.addEventListener('click', () => {
    showLicenseDialog();
  });

  document.getElementById('referralBtn')?.addEventListener('click', () => {
    showReferralDialog();
  });

  document.getElementById('activateKeyHeaderBtn')?.addEventListener('click', () => {
    renderActivation('');
  });

  document.getElementById('bannerOpenReferralBtn')?.addEventListener('click', () => {
    showReferralDialog();
  });

  document.getElementById('bannerActivateKeyBtn')?.addEventListener('click', () => {
    renderActivation('');
  });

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

  document.getElementById('viewLicenseFromBannerBtn')?.addEventListener('click', () => {
    showLicenseDialog();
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

  (document.getElementById('themeBtn') as HTMLButtonElement).onclick = async () => {
    captureCurrentInputs();
    settings.Theme = settings.Theme === 'dark' ? 'light' : 'dark';
    await api.saveSettings(settings);
    renderMain();
  };

  const urlInputEl = document.getElementById('urlInput') as HTMLTextAreaElement;
  const linkHintEl = document.getElementById('linkCountHint');
  const syncLinkHint = () => {
    drafts[activeTab].url = urlInputEl.value;
    if (linkHintEl) {
      linkHintEl.textContent = getLinkCountHint(urlInputEl.value);
    }
  };
  urlInputEl.addEventListener('input', syncLinkHint);
  urlInputEl.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      const dlBtn = document.getElementById('downloadBtn') as HTMLButtonElement | null;
      if (dlBtn && !dlBtn.disabled) dlBtn.click();
    }
  });

  (document.getElementById('pasteBtn') as HTMLButtonElement).onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const existing = urlInputEl.value.trim();
      urlInputEl.value = existing ? `${existing}\n${text.trim()}` : text.trim();
      syncLinkHint();
    } catch {
      progressState.detail = 'Clipboard access was blocked by the browser. Paste directly into the link box.';
      updateProgressDOM();
    }
  };

  (document.getElementById('audioOnly') as HTMLInputElement).onchange = () => {
    captureCurrentInputs();
    renderMain();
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

  (document.getElementById('autoUpdateAppChk') as HTMLInputElement).onchange = async (e) => {
    settings.AutoUpdateApp = (e.target as HTMLInputElement).checked;
    await api.saveSettings(settings);
  };

  (document.getElementById('updateBtn') as HTMLButtonElement).onclick = () => {
    void runAppUpdateCheck(false);
  };

  (document.getElementById('addToQueueBtn') as HTMLButtonElement).onclick = () => {
    enqueueFromCurrentInputs(true);
  };

  (document.getElementById('downloadBtn') as HTMLButtonElement).onclick = async () => {
    captureCurrentInputs();
    const { valid } = parseBatchUrls(drafts[activeTab].url);
    if (valid.length > 1) {
      const added = enqueueFromCurrentInputs(true);
      if (added.length > 0) {
        await runQueue();
      }
      return;
    }

    const added = enqueueFromCurrentInputs(false);
    if (added.length === 1) {
      await runSingleItem(added[0]);
    }
  };

  (document.getElementById('cancelBtn') as HTMLButtonElement).onclick = async () => {
    stopQueueRequested = true;
    if (currentJobId) await api.cancelDownload(currentJobId);
  };

  // Queue controls
  document.getElementById('startQueueBtn')?.addEventListener('click', () => {
    void runQueue();
  });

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
  document.getElementById('clearHistoryBtn')?.addEventListener('click', () => {
    historyEntries = [];
    api.saveHistory(historyEntries);
    renderMain();
  });

  document.querySelectorAll('[data-history-open]').forEach((el) => {
    (el as HTMLButtonElement).onclick = async () => {
      const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyOpen);
      if (!entry) return;
      const opened = await api.openFolder(entry.folder);
      if (!opened) {
        progressState.detail = `Folder path: ${entry.folder} (native file explorer is available in the desktop app).`;
        updateProgressDOM();
      }
    };
  });

  document.querySelectorAll('[data-history-copy]').forEach((el) => {
    (el as HTMLButtonElement).onclick = async () => {
      const entry = historyEntries.find((h) => h.id === (el as HTMLElement).dataset.historyCopy);
      if (!entry) return;
      try {
        await navigator.clipboard.writeText(entry.url);
        progressState.detail = `Copied link: ${summarizeUrlLabel(entry.url)}`;
      } catch {
        progressState.detail = `Link: ${entry.url}`;
      }
      updateProgressDOM();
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
          quality: entry.quality,
          audioOnly: entry.audioOnly,
          playlist: entry.playlist,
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
}

async function runAppUpdateCheck(isBackground: boolean) {
  if (checkingUpdates) return;
  if (isBackground && (currentJobId || queueRunning)) return;
  checkingUpdates = true;
  if (!isBackground) {
    progressState.stage = 'Checking for updates...';
    updateProgressDOM();
  }
  try {
    const update = await api.checkAppUpdates();
    if (update) {
      if (isBackground && (currentJobId || queueRunning)) return;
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

async function startMain(initialStatus?: LicenseStatus | null, mode: AccessMode = 'licensed') {
  accessMode = mode;
  settings = await api.loadSettings();
  historyEntries = api.loadHistory();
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
      const item = queueItems.find((q) => q.id === p.id);
      if (item && typeof p.percent === 'number') {
        item.progress = p.percent;
        item.detail = p.detail;
        const badge = document.querySelector(`[data-queue-id="${CSS.escape(p.id)}"] .status-badge`);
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
  }

  renderMain();
  if (mode === 'licensed') {
    void refreshLicenseDetails(true);
  }
  void refreshReferralStatus(true);
  if (shouldRunAutoUpdateCheck(settings, autoUpdateCheckedThisSession)) {
    autoUpdateCheckedThisSession = true;
    void runAppUpdateCheck(true);
  }
}

(async () => {
  try {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('mode') === 'referral') {
      referralStatus = await api.getReferralStatus();
      await startMain(null, 'referral');
      return;
    }
    const saved = await api.autoValidateLicense();
    if (saved && saved.active) {
      await startMain(saved, 'licensed');
      return;
    }
    renderActivation(saved ? saved.message : '');
  } catch (err) {
    renderActivation(err instanceof Error ? err.message : String(err));
  }
})();
