import { AppSettings, UiPreferences } from './api';
import { CURRENT_APP_VERSION } from './appLogic';
import { escapeHtml } from './webRuntime';

export interface SettingsViewState {
  settings: AppSettings;
  checkingUpdates: boolean;
  updateStatusText: string;
  slotEditError: string;
  savedNotice: string;
}

interface ToggleSpec {
  key: keyof UiPreferences;
  label: string;
  description: string;
}

const VISIBILITY_TOGGLES: ToggleSpec[] = [
  {
    key: 'showPlatformTabs',
    label: 'Platform tabs',
    description: 'Show All, Instagram, YouTube, and TikTok filter tabs above the link input.',
  },
  {
    key: 'showTrimControls',
    label: 'Trim & editor-ready bar',
    description: 'Show start/end clip trimming and the H.264 CapCut/Premiere option.',
  },
  {
    key: 'showFolderSlots',
    label: 'Sidebar folder slots',
    description: 'Show quick folder slot switcher in the left navigation rail.',
  },
  {
    key: 'showHistoryTab',
    label: 'History tab',
    description: 'Show the History panel inside the Downloader activity section.',
  },
  {
    key: 'showThumbnails',
    label: 'Video preview thumbnails',
    description: 'Show 16:9 preview images in History and Library entries.',
  },
  {
    key: 'showReferralActions',
    label: 'Refer & Earn buttons',
    description: 'Show referral credit actions in the top bar (always visible in free mode).',
  },
  {
    key: 'showEngineLogs',
    label: 'Engine details tab',
    description: 'Show raw download engine output tab in the activity panel.',
  },
  {
    key: 'showFloatingGuide',
    label: 'Floating Window guide card',
    description: 'Show the Floating Quick-Paste explainer card above the Downloader (always reachable from the top bar).',
  },
];

const BEHAVIOR_TOGGLES: ToggleSpec[] = [
  {
    key: 'launchOnStartup',
    label: 'Start automatically with Windows',
    description: 'Launch Clip Downloader automatically whenever you sign into Windows so it is always ready.',
  },
  {
    key: 'downloaderAutoDownload',
    label: 'Auto-download on paste (Downloader)',
    description: 'Start downloading immediately when you paste a video link into the main Downloader box.',
  },
  {
    key: 'floatingAutoDownload',
    label: 'Auto-download on paste (Floating Window)',
    description: 'Start downloading immediately when you paste or drop a video link into the Floating Window.',
  },
  {
    key: 'confirmBeforeDelete',
    label: 'Confirm before deleting files',
    description: 'Ask for inline confirmation before permanently deleting a downloaded video from disk.',
  },
  {
    key: 'compactLayout',
    label: 'Compact list density',
    description: 'Use tighter spacing in Library and History lists so more clips fit on screen.',
  },
];

function renderToggleRow(spec: ToggleSpec, checked: boolean): string {
  return `
    <label class="setting-toggle-row" for="toggle-${spec.key}">
      <div class="setting-toggle-text">
        <span class="setting-toggle-title">${escapeHtml(spec.label)}</span>
        <span class="setting-toggle-desc">${escapeHtml(spec.description)}</span>
      </div>
      <span class="switch-control">
        <input
          id="toggle-${spec.key}"
          type="checkbox"
          data-ui-pref="${spec.key}"
          ${checked ? 'checked' : ''}
        />
        <span class="switch-track" aria-hidden="true"></span>
      </span>
    </label>
  `;
}

export function renderSettingsView(state: SettingsViewState): string {
  const { settings, checkingUpdates, updateStatusText, slotEditError, savedNotice } = state;
  const prefs = settings.UiPreferences;

  return `
    <div class="settings-grid">
      <section class="surface-panel">
        <div class="section-head">
          <div>
            <h2>Workspace Visibility</h2>
            <p class="subtitle">Hide panels or controls you don't use for a cleaner workspace.</p>
          </div>
          ${savedNotice ? `<span class="save-indicator">${escapeHtml(savedNotice)}</span>` : ''}
        </div>
        <div class="settings-list">
          ${VISIBILITY_TOGGLES.map((t) => renderToggleRow(t, prefs[t.key])).join('')}
        </div>
      </section>

      <section class="surface-panel">
        <div class="section-head">
          <div>
            <h2>Behavior &amp; Appearance</h2>
            <p class="subtitle">Control deletion safety, disk synchronization, and interface theme.</p>
          </div>
        </div>
        <div class="settings-list">
          ${BEHAVIOR_TOGGLES.map((t) => renderToggleRow(t, prefs[t.key])).join('')}
          <div class="setting-toggle-row static">
            <div class="setting-toggle-text">
              <span class="setting-toggle-title">Download completion sound</span>
              <span class="setting-toggle-desc">Play a subtle notification chime whenever a video finishes downloading.</span>
            </div>
            <div class="setting-inline-controls">
              <button id="testCompletionSoundBtn" class="btn sm" type="button">Test sound</button>
              <label class="switch-control" aria-label="Toggle download completion sound">
                <input
                  id="toggle-downloadCompleteSound"
                  type="checkbox"
                  data-ui-pref="downloadCompleteSound"
                  ${prefs.downloadCompleteSound ? 'checked' : ''}
                />
                <span class="switch-track" aria-hidden="true"></span>
              </label>
            </div>
          </div>
          <div class="setting-toggle-row static">
            <div class="setting-toggle-text">
              <span class="setting-toggle-title">Color theme</span>
              <span class="setting-toggle-desc">Switch between dark studio and clean light interface.</span>
            </div>
            <div class="segmented-control" role="group" aria-label="Color theme">
              <button
                type="button"
                class="seg-btn ${settings.Theme === 'dark' ? 'active' : ''}"
                data-set-theme="dark"
              >Dark</button>
              <button
                type="button"
                class="seg-btn ${settings.Theme === 'light' ? 'active' : ''}"
                data-set-theme="light"
              >Light</button>
            </div>
          </div>
        </div>
      </section>

      <section class="surface-panel settings-span-2">
        <div class="section-head">
          <div>
            <h2>Folder Slots</h2>
            <p class="subtitle">Rename any slot and assign its destination folder. Changes sync automatically.</p>
          </div>
        </div>
        ${slotEditError ? `<div class="error" role="alert" style="margin-bottom:10px;">${escapeHtml(slotEditError)}</div>` : ''}
        <div class="slot-manager-list">
          ${settings.FolderSlotNames.map((name, idx) => {
            const folderPath = settings.FolderSlots[idx] || (idx === settings.SelectedFolderSlot ? settings.DownloadFolder : 'Not set yet');
            const isActive = idx === settings.SelectedFolderSlot;
            return `
              <div class="slot-manager-row ${isActive ? 'active' : ''}">
                <div class="slot-manager-index mono">#${idx + 1}</div>
                <input
                  type="text"
                  class="slot-name-input"
                  maxlength="40"
                  aria-label="Slot ${idx + 1} name"
                  data-slot-name-input="${idx}"
                  value="${escapeHtml(name)}"
                />
                <div class="slot-folder-path mono" title="${escapeHtml(folderPath)}">${escapeHtml(folderPath)}</div>
                <div class="slot-manager-actions">
                  <button class="btn sm" type="button" data-slot-save-name="${idx}">Save name</button>
                  <button class="btn sm" type="button" data-slot-change-folder="${idx}">Folder</button>
                  <button class="btn sm" type="button" data-slot-open-folder="${idx}">Open</button>
                  <button class="btn sm ${isActive ? 'primary' : ''}" type="button" data-slot-select="${idx}" ${isActive ? 'disabled' : ''}>
                    ${isActive ? 'Active' : 'Use'}
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="surface-panel settings-span-2">
        <div class="section-head">
          <div>
            <h2>Security, Updates &amp; Storage Cleanup</h2>
            <p class="subtitle">Automatic signed updates are enforced, old update installers and stale runtime files are deleted automatically to save disk space, and the app verifies binary integrity before running.</p>
          </div>
          <div class="update-settings-actions">
            <span class="version-readout mono">Installed v${CURRENT_APP_VERSION}</span>
            <button id="settingsCleanupOldFilesBtn" class="btn sm" type="button">Clean old files</button>
            <button id="settingsCheckUpdatesBtn" class="btn primary sm" type="button" ${checkingUpdates ? 'disabled' : ''}>
              ${checkingUpdates ? 'Checking...' : 'Check for updates'}
            </button>
          </div>
        </div>
        ${updateStatusText ? `<div class="subtitle" style="margin-top:8px;">${escapeHtml(updateStatusText)}</div>` : ''}
      </section>
    </div>
  `;
}
