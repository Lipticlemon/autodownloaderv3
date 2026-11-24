import { api, MandatoryUpdateInfo } from './api';
import { escapeHtml } from './webRuntime';

const WEBSITE_DOWNLOAD_URL = 'https://clip-downloader.digital-world-9896a4.workers.dev/';

let currentLockout: MandatoryUpdateInfo | null = null;
let autoInstallStarted = false;
let installState: 'idle' | 'downloading' | 'installing' | 'failed' | 'preview_ready' = 'idle';
let installProgress = 0;
let installMessage = '';

function getOrCreateOverlay(): HTMLElement {
  let el = document.getElementById('mandatoryUpdateOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'mandatoryUpdateOverlay';
    el.className = 'update-lockout-overlay';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'mandatoryUpdateTitle');
    document.body.appendChild(el);
  }
  return el;
}

function renderOverlay() {
  if (!currentLockout || !currentLockout.updateRequired) return;
  const overlay = getOrCreateOverlay();
  const appRoot = document.getElementById('app');
  if (appRoot) {
    appRoot.setAttribute('inert', 'true');
    appRoot.setAttribute('aria-hidden', 'true');
  }

  const downloadHref = currentLockout.downloadUrl || WEBSITE_DOWNLOAD_URL;
  const statusHeading =
    installState === 'downloading'
      ? `Downloading v${currentLockout.latestVersion}...`
      : installState === 'installing'
        ? `Installing v${currentLockout.latestVersion} & restarting...`
        : installState === 'preview_ready'
          ? `Mandatory update v${currentLockout.latestVersion} ready`
          : installState === 'failed'
            ? 'Automatic update could not finish'
            : `Preparing update to v${currentLockout.latestVersion}...`;

  const statusDetail =
    installMessage ||
    (installState === 'downloading'
      ? 'Downloading and verifying the signed Clip Downloader update package automatically.'
      : installState === 'installing'
        ? 'Applying the signed update. Clip Downloader will restart automatically in a moment.'
        : installState === 'preview_ready'
          ? 'In the installed Windows desktop app, this update downloads and installs automatically while older builds remain disabled.'
          : 'Downloads and core actions are locked until you update to the latest version.');

  overlay.innerHTML = `
    <div class="update-lockout-card">
      <div class="update-lockout-icon" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="M12 8v4"/>
          <path d="M12 16h.01"/>
        </svg>
      </div>
      <div class="update-lockout-eyebrow">Mandatory Security Update</div>
      <h2 id="mandatoryUpdateTitle">Update required to continue</h2>
      <p class="update-lockout-reason">${escapeHtml(currentLockout.reason)}</p>

      <div class="update-version-compare">
        <div class="update-ver-box">
          <span class="stat-label">Installed</span>
          <strong class="mono">v${escapeHtml(currentLockout.currentVersion)}</strong>
        </div>
        <span class="update-ver-arrow" aria-hidden="true">→</span>
        <div class="update-ver-box target">
          <span class="stat-label">Required</span>
          <strong class="mono">v${escapeHtml(currentLockout.latestVersion)}</strong>
        </div>
      </div>

      ${
        currentLockout.releaseNotes
          ? `<div class="update-notes">${escapeHtml(currentLockout.releaseNotes)}</div>`
          : ''
      }

      <div class="update-progress-block">
        <div class="update-progress-head">
          <strong>${escapeHtml(statusHeading)}</strong>
          <span class="mono">${Math.round(installProgress)}%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill ${installState === 'failed' ? 'danger' : ''}" style="width:${Math.min(100, Math.max(4, installProgress))}%"></div>
        </div>
        <div class="subtitle">${escapeHtml(statusDetail)}</div>
      </div>

      <div class="update-lockout-actions">
        <button id="retryMandatoryUpdateBtn" class="btn primary" type="button" ${
          installState === 'downloading' || installState === 'installing' ? 'disabled' : ''
        }>
          ${installState === 'downloading' || installState === 'installing' ? 'Updating automatically...' : 'Retry automatic update'}
        </button>
        <a id="manualUpdateDownloadLink" class="btn" href="${escapeHtml(downloadHref)}" target="_blank" rel="noopener noreferrer">
          Download installer
        </a>
      </div>
    </div>
  `;

  overlay.querySelector('#retryMandatoryUpdateBtn')?.addEventListener('click', () => {
    autoInstallStarted = false;
    void triggerAutoInstall();
  });

  overlay.querySelector('#manualUpdateDownloadLink')?.addEventListener('click', (e) => {
    if (api.isDesktop()) {
      e.preventDefault();
      void api.openExternalUrl(downloadHref);
    }
  });
}

async function triggerAutoInstall() {
  if (!currentLockout || !currentLockout.updateRequired) return;
  if (autoInstallStarted) return;
  autoInstallStarted = true;
  installState = 'downloading';
  installProgress = 18;
  installMessage = 'Connecting to update server and downloading signed package...';
  renderOverlay();

  if (!api.isDesktop()) {
    // Web preview simulation of mandatory auto-update sequence
    await new Promise((r) => setTimeout(r, 350));
    installProgress = 64;
    installMessage = 'Verifying cryptographic Ed25519 signature...';
    renderOverlay();
    await new Promise((r) => setTimeout(r, 350));
    installState = 'preview_ready';
    installProgress = 100;
    installMessage = 'Older version locked out. Downloads are blocked until the updated Windows desktop build is installed.';
    renderOverlay();
    return;
  }

  try {
    installMessage = 'Cleaning up old update files to free space...';
    renderOverlay();
    await api.cleanupOldUpdateFiles().catch(() => null);

    const update = await api.checkAppUpdates();
    if (!update) {
      installState = 'failed';
      installProgress = 100;
      installMessage = 'Could not fetch the signed update package automatically. Click Retry or download the official installer.';
      renderOverlay();
      return;
    }
    installProgress = 55;
    installState = 'installing';
    installMessage = `Installing Clip Downloader v${update.version} and clearing old files. The app will restart automatically.`;
    renderOverlay();
    await update.downloadAndInstall();
    installProgress = 100;
    installMessage = 'Update installed. Restarting Clip Downloader...';
    renderOverlay();
  } catch (err) {
    installState = 'failed';
    installMessage =
      err instanceof Error
        ? `Automatic update failed: ${err.message}. Outdated versions remain locked for security.`
        : 'Automatic update failed. Outdated versions remain locked for security.';
    renderOverlay();
  }
}

export function activateMandatoryUpdateLockout(info: MandatoryUpdateInfo): void {
  if (!info.updateRequired) return;
  const changed = !currentLockout || currentLockout.latestVersion !== info.latestVersion;
  currentLockout = info;
  renderOverlay();
  if (changed || !autoInstallStarted) {
    void triggerAutoInstall();
  }
}

export function isUpdateLockoutActive(): boolean {
  return Boolean(currentLockout?.updateRequired);
}
