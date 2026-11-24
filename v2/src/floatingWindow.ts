import { AppSettings, ReferralStatus } from './api';
import { escapeHtml } from './webRuntime';

export interface FloatingProgressState {
  stage: string;
  detail: string;
  percent: number;
  percentLabel: string;
}

export interface FloatingWindowProps {
  settings: AppSettings;
  audioOnly: boolean;
  draftUrl: string;
  busy: boolean;
  queuedCount: number;
  progress: FloatingProgressState;
  accessMode: 'licensed' | 'referral';
  referralStatus: ReferralStatus | null;
  isDesktop: boolean;
  lastSavedFolder: string | null;
  webPosition: { x: number; y: number } | null;
}

export function renderFloatingFeatureCallout(): string {
  return `
    <section class="floating-callout" aria-label="Floating Quick-Paste Window guide">
      <div class="floating-callout-body">
        <div class="floating-callout-head">
          <svg class="floating-callout-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2"/>
            <rect x="11" y="10" width="8" height="7" rx="1"/>
          </svg>
          <h2>Floating Quick-Paste Window</h2>
        </div>
        <p class="floating-callout-desc">
          Pin a compact always-on-top drop box over YouTube, TikTok, Instagram, X, or Twitch. While browsing, just copy any video link and paste or drop it straight into the floating window to download without switching apps.
        </p>
      </div>
      <div class="floating-callout-actions">
        <button id="calloutOpenFloatingBtn" class="btn primary sm" type="button">
          Open Floating Window
        </button>
        <button id="calloutHideFloatingBtn" class="btn sm" type="button" title="Hide this guide card (you can always open Floating Window from the top bar or Settings)">
          Hide
        </button>
      </div>
    </section>
  `;
}

export function renderFloatingWindow(props: FloatingWindowProps): string {
  const {
    settings,
    audioOnly,
    draftUrl,
    busy,
    queuedCount,
    progress,
    accessMode,
    referralStatus,
    isDesktop,
    lastSavedFolder,
    webPosition,
  } = props;

  const qualityOptions = [
    { value: 'Best', label: 'Best video' },
    { value: '1080p', label: '1080p' },
    { value: '720p', label: '720p' },
    { value: 'MP3', label: 'MP3 audio' },
  ];
  const currentQualityValue = audioOnly
    ? 'MP3'
    : settings.QualityIndex === 1
      ? '1080p'
      : settings.QualityIndex === 2
        ? '720p'
        : 'Best';

  const autoDownload = settings.UiPreferences.floatingAutoDownload;
  const activeSlotName = settings.FolderSlotNames[settings.SelectedFolderSlot] || `Slot ${settings.SelectedFolderSlot + 1}`;
  const remainingClips = referralStatus?.remainingClips ?? 0;

  const posStyle =
    !isDesktop && webPosition
      ? `left:${Math.round(webPosition.x)}px;top:${Math.round(webPosition.y)}px;right:auto;bottom:auto;`
      : '';

  const innerHtml = `
    <div id="floatingWindowCard" class="floating-window-card ${isDesktop ? 'native' : 'web-overlay'}" ${posStyle ? `style="${posStyle}"` : ''} role="region" aria-label="Floating Quick-Paste Window">
      <header id="floatingDragHandle" class="floating-header ${isDesktop ? '' : 'draggable'}">
        <div class="floating-header-left">
          <div class="floating-mark" aria-hidden="true">↓</div>
          <div class="floating-title-wrap">
            <div class="floating-title">Floating Quick-Paste</div>
            <div class="floating-caption">${isDesktop ? 'Pinned always on top' : 'Draggable preview · Always on top in desktop app'}</div>
          </div>
        </div>
        <button id="exitFloatingBtn" class="btn sm" type="button" title="Return to full Clip Downloader window">
          Full window
        </button>
      </header>

      <div class="floating-body">
        <p class="floating-guide">
          Keep this box over YouTube, TikTok, Instagram, X, or Twitch — paste or drag any link below to save it straight to <strong>${escapeHtml(activeSlotName)}</strong>.
        </p>

        <div id="floatingDropZone" class="floating-dropzone">
          <input
            id="floatingUrlInput"
            type="url"
            class="floating-url-input"
            aria-label="Paste video link"
            placeholder="Paste (Ctrl+V) or drop a video link here..."
            value="${escapeHtml(draftUrl)}"
            autocomplete="off"
            spellcheck="false"
          />
          <div class="floating-action-row">
            <button id="floatingPasteDownloadBtn" class="btn primary floating-primary-cta" type="button" ${busy ? 'disabled' : ''}>
              Paste &amp; Download
            </button>
            <button id="floatingDownloadBtn" class="btn" type="button" ${busy ? 'disabled' : ''}>
              Download
            </button>
            ${
              busy
                ? '<button id="floatingCancelBtn" class="btn danger-ghost" type="button">Cancel</button>'
                : ''
            }
          </div>
        </div>

        <div class="floating-controls-grid">
          <label class="floating-field">
            <span class="floating-field-label">Save to slot</span>
            <select id="floatingSlotSel" aria-label="Destination folder slot">
              ${settings.FolderSlotNames.map(
                (name, i) =>
                  `<option value="${i}" ${i === settings.SelectedFolderSlot ? 'selected' : ''}>${escapeHtml(name)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="floating-field">
            <span class="floating-field-label">Format</span>
            <select id="floatingQualitySel" aria-label="Download quality or audio format">
              ${qualityOptions
                .map(
                  (opt) =>
                    `<option value="${opt.value}" ${opt.value === currentQualityValue ? 'selected' : ''}>${opt.label}</option>`
                )
                .join('')}
            </select>
          </label>
        </div>

        <label class="floating-auto-toggle" for="floatingAutoDownloadChk">
          <input id="floatingAutoDownloadChk" type="checkbox" ${autoDownload ? 'checked' : ''} />
          <span>Auto-download immediately when a link is pasted or dropped</span>
        </label>

        <div class="floating-status-box">
          <div class="floating-status-head">
            <strong id="floatingStatusText">${escapeHtml(progress.stage)}</strong>
            <span id="floatingPercentText" class="mono floating-percent">${escapeHtml(progress.percentLabel)}</span>
          </div>
          <div class="progress-track floating-progress-track">
            <div id="floatingProgressFill" class="progress-fill" style="width:${Math.min(100, Math.max(0, progress.percent))}%"></div>
          </div>
          <div class="floating-status-foot">
            <span id="floatingDetailText" class="floating-detail" title="${escapeHtml(progress.detail)}">${escapeHtml(progress.detail)}</span>
            <div class="floating-foot-actions">
              ${
                lastSavedFolder
                  ? '<button id="floatingOpenFolderBtn" class="btn sm" type="button">Open folder</button>'
                  : ''
              }
            </div>
          </div>
          ${
            accessMode === 'referral'
              ? `
                <div class="floating-credit-line">
                  <span class="mono">${remainingClips} free ${remainingClips === 1 ? 'clip' : 'clips'} left</span>
                  <button id="floatingReferralBtn" class="floating-link-btn" type="button">Earn more / Activate key</button>
                </div>
              `
              : queuedCount > 0
                ? `<div class="floating-credit-line"><span class="mono">${queuedCount} ${queuedCount === 1 ? 'clip' : 'clips'} in queue</span><button id="floatingViewQueueBtn" class="floating-link-btn" type="button">Open queue</button></div>`
                : ''
          }
        </div>
      </div>
    </div>
  `;

  if (isDesktop) {
    return `<div class="floating-native-shell">${innerHtml}</div>`;
  }
  return innerHtml;
}

export function bindFloatingWebDrag(
  cardEl: HTMLElement,
  handleEl: HTMLElement,
  onMove: (pos: { x: number; y: number }) => void
): () => void {
  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  const onPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, a, label')) return;
    dragging = true;
    const rect = cardEl.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    handleEl.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const width = cardEl.offsetWidth || 396;
    const height = cardEl.offsetHeight || 390;
    const maxX = Math.max(12, window.innerWidth - width - 12);
    const maxY = Math.max(12, window.innerHeight - height - 12);
    const nextX = Math.min(maxX, Math.max(12, e.clientX - offsetX));
    const nextY = Math.min(maxY, Math.max(12, e.clientY - offsetY));
    cardEl.style.left = `${Math.round(nextX)}px`;
    cardEl.style.top = `${Math.round(nextY)}px`;
    cardEl.style.right = 'auto';
    cardEl.style.bottom = 'auto';
    onMove({ x: nextX, y: nextY });
  };

  const onPointerUp = () => {
    dragging = false;
  };

  handleEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  return () => {
    handleEl.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  };
}
