import { api, LibraryVideo } from './api';
import { formatBytes, formatDuration, generatePosterDataUri } from './appLogic';
import { escapeHtml } from './webRuntime';

export interface MediaPlayerOptions {
  item: LibraryVideo;
  playlist: LibraryVideo[];
  onRevealFolder: (item: LibraryVideo) => void;
  onOpenExternal: (item: LibraryVideo) => void;
  onClipUpdated: (updated: LibraryVideo, replacedOriginal: boolean) => void;
  onNotify: (message: string, isError?: boolean) => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

let activeOverlay: HTMLElement | null = null;
let activeCleanup: (() => void) | null = null;

export function closeLibraryMediaPlayer(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (activeOverlay) {
    activeOverlay.remove();
    activeOverlay = null;
  }
}

export function isLibraryMediaPlayerOpen(): boolean {
  return Boolean(activeOverlay);
}

function formatPreciseTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatEditableClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const clamped = Math.max(0, seconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  const whole = Math.floor(rem);
  const tenth = Math.floor((rem - whole) * 10);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
}

export function parseClockInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  if (parts.length === 1) {
    const secs = Number(parts[0]);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s) && m >= 0 && s >= 0 && s < 60) {
      return m * 60 + s;
    }
    return null;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s) && h >= 0 && m >= 0 && m < 60 && s >= 0 && s < 60) {
      return h * 3600 + m * 60 + s;
    }
    return null;
  }
  return null;
}

export function openLibraryMediaPlayer(opts: MediaPlayerOptions): void {
  closeLibraryMediaPlayer();

  const queue: LibraryVideo[] = opts.playlist.length > 0 ? [...opts.playlist] : [opts.item];
  let currentIndex = Math.max(
    0,
    queue.findIndex((v) => v.id === opts.item.id)
  );
  let currentItem: LibraryVideo = queue[currentIndex] ?? opts.item;

  let trimOpen = false;
  let trimStart = 0;
  let trimEnd = Math.max(1, currentItem.durationSecs || 10);
  let totalDuration = Math.max(1, currentItem.durationSecs || 0);
  let previewingTrim = false;
  let trimmingNow = false;
  let isLooping = false;
  let playbackRate = 1;
  let volume = 1;
  let isMuted = false;
  let cacheBust = Date.now();
  let mediaLoadError = '';
  let previewTimer: ReturnType<typeof setInterval> | null = null;
  let previewCurrentTime = 0;
  let previewPlaying = false;

  const overlay = document.createElement('div');
  overlay.id = 'libraryMediaPlayerOverlay';
  overlay.className = 'player-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Built-in Library Media Player');
  document.body.appendChild(overlay);
  activeOverlay = overlay;

  const isDesktop = api.isDesktop();

  function stopPreviewSimulation() {
    if (previewTimer) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
    previewPlaying = false;
  }

  function getMediaEl(): HTMLMediaElement | null {
    return overlay.querySelector('#playerMediaEl') as HTMLMediaElement | null;
  }

  function releaseMediaHandle() {
    stopPreviewSimulation();
    const media = getMediaEl();
    if (media) {
      try {
        media.pause();
        media.removeAttribute('src');
        media.load();
      } catch {
        // Ignore teardown errors
      }
    }
  }

  function currentTimeValue(): number {
    const media = getMediaEl();
    if (media && isDesktop && Number.isFinite(media.currentTime)) {
      return media.currentTime;
    }
    return previewCurrentTime;
  }

  function seekTo(secs: number) {
    const maxT = Math.max(0.1, totalDuration);
    const clamped = Math.min(maxT, Math.max(0, secs));
    const media = getMediaEl();
    if (media && isDesktop) {
      try {
        media.currentTime = clamped;
      } catch {
        // Ignore seek errors before metadata loads
      }
    } else {
      previewCurrentTime = clamped;
    }
    syncTimelineDOM();
  }

  function togglePlayPause() {
    const media = getMediaEl();
    if (media && isDesktop) {
      if (media.paused) {
        if (previewingTrim && (media.currentTime < trimStart || media.currentTime >= trimEnd - 0.05)) {
          media.currentTime = trimStart;
        }
        void media.play().catch(() => {});
      } else {
        media.pause();
      }
      return;
    }
    // Web preview fallback simulation so player & trimmer are testable in browser preview
    if (previewPlaying) {
      stopPreviewSimulation();
    } else {
      if (previewingTrim && (previewCurrentTime < trimStart || previewCurrentTime >= trimEnd - 0.1)) {
        previewCurrentTime = trimStart;
      }
      previewPlaying = true;
      previewTimer = setInterval(() => {
        previewCurrentTime += 0.1 * playbackRate;
        const limit = previewingTrim ? trimEnd : totalDuration;
        if (previewCurrentTime >= limit) {
          if (isLooping || previewingTrim) {
            previewCurrentTime = previewingTrim ? trimStart : 0;
          } else {
            previewCurrentTime = limit;
            stopPreviewSimulation();
          }
        }
        syncTimelineDOM();
      }, 100);
    }
    syncTimelineDOM();
  }

  function syncTimelineDOM() {
    const media = getMediaEl();
    const playing = isDesktop && media ? !media.paused && !media.ended : previewPlaying;
    const cur = currentTimeValue();
    const dur = Math.max(0.1, totalDuration);
    const pct = Math.min(100, Math.max(0, (cur / dur) * 100));

    const playBtn = overlay.querySelector('#playerPlayBtn') as HTMLButtonElement | null;
    if (playBtn) {
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      playBtn.innerHTML = playing
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
    }

    const stagePlayBadge = overlay.querySelector('#playerCenterPlayBtn') as HTMLButtonElement | null;
    if (stagePlayBadge) {
      stagePlayBadge.classList.toggle('hidden', playing || trimmingNow);
    }

    const eqWrap = overlay.querySelector('.player-audio-bars');
    if (eqWrap) {
      eqWrap.classList.toggle('playing', playing);
    }

    const curTimeEl = overlay.querySelector('#playerCurrentTime');
    if (curTimeEl) curTimeEl.textContent = formatPreciseTime(cur);

    const durTimeEl = overlay.querySelector('#playerDurationTime');
    if (durTimeEl) durTimeEl.textContent = formatPreciseTime(totalDuration);

    const progressFill = overlay.querySelector('#playerScrubFill') as HTMLElement | null;
    if (progressFill) progressFill.style.width = `${pct}%`;

    const playhead = overlay.querySelector('#playerPlayhead') as HTMLElement | null;
    if (playhead) playhead.style.left = `${pct}%`;

    if (media && isDesktop && media.buffered.length > 0) {
      const bufEnd = media.buffered.end(media.buffered.length - 1);
      const bufPct = Math.min(100, Math.max(0, (bufEnd / dur) * 100));
      const bufEl = overlay.querySelector('#playerBufferFill') as HTMLElement | null;
      if (bufEl) bufEl.style.width = `${bufPct}%`;
    }

    syncTrimOverlayDOM();
  }

  function syncTrimOverlayDOM() {
    const dur = Math.max(0.1, totalDuration);
    const startPct = Math.min(100, Math.max(0, (trimStart / dur) * 100));
    const endPct = Math.min(100, Math.max(startPct, (trimEnd / dur) * 100));

    const region = overlay.querySelector('#playerTrimRegion') as HTMLElement | null;
    if (region) {
      region.style.left = `${startPct}%`;
      region.style.width = `${Math.max(0.5, endPct - startPct)}%`;
    }
    const leftMask = overlay.querySelector('#playerTrimMaskLeft') as HTMLElement | null;
    if (leftMask) leftMask.style.width = `${startPct}%`;
    const rightMask = overlay.querySelector('#playerTrimMaskRight') as HTMLElement | null;
    if (rightMask) rightMask.style.width = `${Math.max(0, 100 - endPct)}%`;

    const startHandle = overlay.querySelector('#playerTrimStartHandle') as HTMLElement | null;
    if (startHandle) startHandle.style.left = `${startPct}%`;
    const endHandle = overlay.querySelector('#playerTrimEndHandle') as HTMLElement | null;
    if (endHandle) endHandle.style.left = `${endPct}%`;

    const startInput = overlay.querySelector('#playerTrimStartInput') as HTMLInputElement | null;
    if (startInput && document.activeElement !== startInput) {
      startInput.value = formatEditableClock(trimStart);
    }
    const endInput = overlay.querySelector('#playerTrimEndInput') as HTMLInputElement | null;
    if (endInput && document.activeElement !== endInput) {
      endInput.value = formatEditableClock(trimEnd);
    }
    const keptEl = overlay.querySelector('#playerTrimKeptDuration');
    if (keptEl) {
      const kept = Math.max(0, trimEnd - trimStart);
      keptEl.textContent = `${formatPreciseTime(kept)} (${kept.toFixed(1)}s)`;
    }
  }

  function syncControlStateDOM() {
    const shell = overlay.querySelector('.player-shell');
    if (shell) shell.classList.toggle('trim-open', trimOpen);

    const timeline = overlay.querySelector('#playerTimeline');
    if (timeline) timeline.classList.toggle('trim-active', trimOpen);

    overlay.querySelectorAll('.player-trim-only').forEach((el) => {
      el.classList.toggle('hidden', !trimOpen);
    });

    const trimToggleBtn = overlay.querySelector('#playerTrimToggleBtn');
    if (trimToggleBtn) {
      trimToggleBtn.classList.toggle('primary', trimOpen);
      const label = trimToggleBtn.querySelector('span');
      if (label) label.textContent = trimOpen ? 'Close Trimmer' : 'Trim Clip';
    }

    const previewBtn = overlay.querySelector('#playerPreviewTrimBtn');
    if (previewBtn) {
      previewBtn.classList.toggle('primary', previewingTrim);
      previewBtn.textContent = previewingTrim ? 'Stop preview' : 'Preview trim';
    }

    const muteBtn = overlay.querySelector('#playerMuteBtn');
    if (muteBtn) {
      const mutedVisual = isMuted || volume === 0;
      muteBtn.setAttribute('aria-label', mutedVisual ? 'Unmute' : 'Mute');
      muteBtn.innerHTML = mutedVisual
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    }

    const slider = overlay.querySelector('#playerVolumeSlider') as HTMLInputElement | null;
    if (slider && document.activeElement !== slider) {
      slider.value = String(isMuted ? 0 : volume);
    }

    const loopBtn = overlay.querySelector('#playerLoopBtn');
    if (loopBtn) loopBtn.classList.toggle('active', isLooping);

    syncTrimOverlayDOM();
  }

  function clampTrimBounds(nextStart: number, nextEnd: number) {
    const maxD = Math.max(1, totalDuration);
    const minSpan = Math.min(0.5, maxD);
    let s = Math.max(0, Math.min(maxD - minSpan, nextStart));
    let e = Math.max(s + minSpan, Math.min(maxD, nextEnd));
    if (e - s < minSpan) {
      s = Math.max(0, e - minSpan);
    }
    trimStart = Number(s.toFixed(2));
    trimEnd = Number(e.toFixed(2));
    syncTrimOverlayDOM();
  }

  function loadClip(index: number) {
    releaseMediaHandle();
    currentIndex = (index + queue.length) % queue.length;
    currentItem = queue[currentIndex];
    totalDuration = Math.max(1, currentItem.durationSecs || 0);
    trimStart = 0;
    trimEnd = totalDuration;
    previewingTrim = false;
    previewCurrentTime = 0;
    mediaLoadError = '';
    cacheBust = Date.now();
    render();
  }

  async function executeTrim(replaceOriginal: boolean) {
    if (trimmingNow) return;
    if (trimEnd - trimStart < 0.5) {
      opts.onNotify('Trimmed clip must be at least 0.5 seconds long.', true);
      return;
    }

    trimmingNow = true;
    previewingTrim = false;
    // Release the media file handle FIRST so Windows allows atomic in-place replacement
    releaseMediaHandle();
    render();

    try {
      const updated = await api.trimLibraryVideo(
        currentItem.id,
        trimStart,
        trimEnd,
        replaceOriginal
      );

      if (replaceOriginal) {
        queue[currentIndex] = updated;
        currentItem = updated;
      } else {
        queue.splice(currentIndex, 0, updated);
        currentItem = updated;
      }

      totalDuration = Math.max(1, updated.durationSecs || Math.round(trimEnd - trimStart));
      trimStart = 0;
      trimEnd = totalDuration;
      trimOpen = false;
      previewCurrentTime = 0;
      cacheBust = Date.now();
      mediaLoadError = '';
      opts.onClipUpdated(updated, replaceOriginal);
      opts.onNotify(
        replaceOriginal
          ? `Clip updated instantly (${formatDuration(updated.durationSecs)}).`
          : `Saved trimmed copy "${updated.fileName}".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      opts.onNotify(msg, true);
    } finally {
      trimmingNow = false;
      render();
    }
  }

  function render() {
    const poster =
      currentItem.thumbnailUrl ||
      generatePosterDataUri(
        currentItem.title,
        currentItem.platform,
        currentItem.quality,
        currentItem.audioOnly
      );
    const mediaSrc = isDesktop ? api.getMediaSrc(currentItem.filePath, cacheBust) : '';
    const hasPrev = queue.length > 1;
    const hasNext = queue.length > 1;

    overlay.innerHTML = `
      <div class="player-shell ${trimOpen ? 'trim-open' : ''}">
        <header class="player-header">
          <div class="player-title-block">
            <h2 class="player-title" title="${escapeHtml(currentItem.fileName)}">${escapeHtml(currentItem.title)}</h2>
            <div class="player-meta-line">
              <span>${escapeHtml(currentItem.resolution)}</span>
              <span class="sep">·</span>
              <span class="mono">${escapeHtml(currentItem.format)}${currentItem.codec ? ` (${escapeHtml(currentItem.codec)})` : ''}</span>
              <span class="sep">·</span>
              <span class="mono">${escapeHtml(formatBytes(currentItem.fileSizeBytes))}</span>
              <span class="sep">·</span>
              <span>${escapeHtml(currentItem.slotName)}</span>
              ${currentItem.trimLabel ? `<span class="sep">·</span><span class="mono">Trimmed ${escapeHtml(currentItem.trimLabel)}</span>` : ''}
            </div>
          </div>
          <div class="player-header-actions">
            <button id="playerRevealBtn" class="btn sm" type="button">Show in folder</button>
            <button id="playerExternalBtn" class="btn sm" type="button" title="Open in Windows default media player">External player</button>
            <button id="playerCloseBtn" class="btn sm" type="button" aria-label="Close player">Close</button>
          </div>
        </header>

        <div class="player-stage" id="playerStage">
          ${
            trimmingNow
              ? `
                <div class="player-busy-overlay" role="status">
                  <div class="player-spinner" aria-hidden="true"></div>
                  <strong>Trimming &amp; updating clip...</strong>
                  <span>Optimizing cut boundaries with FFmpeg so playback stays instant.</span>
                </div>
              `
              : currentItem.audioOnly
                ? `
                  <div class="player-audio-stage">
                    <img class="player-audio-art" src="${escapeHtml(poster)}" alt="${escapeHtml(currentItem.title)}" />
                    <div class="player-audio-info">
                      <div class="player-audio-bars" aria-hidden="true">
                        <span></span><span></span><span></span><span></span><span></span><span></span><span></span>
                      </div>
                      <div class="player-audio-caption">Audio clip · ${escapeHtml(currentItem.format)}</div>
                    </div>
                    ${
                      isDesktop && mediaSrc
                        ? `<audio id="playerMediaEl" src="${escapeHtml(mediaSrc)}" preload="metadata"></audio>`
                        : ''
                    }
                  </div>
                `
                : isDesktop && mediaSrc && !mediaLoadError
                  ? `
                    <video
                      id="playerMediaEl"
                      class="player-video"
                      src="${escapeHtml(mediaSrc)}"
                      poster="${escapeHtml(poster)}"
                      preload="metadata"
                      playsinline
                    ></video>
                  `
                  : `
                    <div class="player-preview-stage">
                      <img class="player-preview-poster" src="${escapeHtml(poster)}" alt="${escapeHtml(currentItem.title)}" />
                      <div class="player-preview-scrim">
                        <div class="player-preview-note">
                          ${
                            mediaLoadError
                              ? escapeHtml(mediaLoadError)
                              : 'Interactive timeline &amp; trim preview (plays local files natively in the Windows desktop app).'
                          }
                        </div>
                      </div>
                    </div>
                  `
          }
          ${
            !trimmingNow
              ? `
                <button id="playerCenterPlayBtn" class="player-center-play" type="button" aria-label="Play or pause">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7,4 20,12 7,20"/></svg>
                </button>
              `
              : ''
          }
        </div>

        <div class="player-controls-dock">
          <div class="player-timeline-wrap">
            <div id="playerTimeline" class="player-timeline ${trimOpen ? 'trim-active' : ''}" role="slider" aria-label="Seek timeline" tabindex="0">
              <div class="player-track-bg"></div>
              <div id="playerBufferFill" class="player-track-buffer"></div>
              <div id="playerScrubFill" class="player-track-fill"></div>
              <div id="playerTrimMaskLeft" class="player-trim-mask left player-trim-only ${trimOpen ? '' : 'hidden'}"></div>
              <div id="playerTrimMaskRight" class="player-trim-mask right player-trim-only ${trimOpen ? '' : 'hidden'}"></div>
              <div id="playerTrimRegion" class="player-trim-region player-trim-only ${trimOpen ? '' : 'hidden'}"></div>
              <button id="playerTrimStartHandle" class="player-trim-handle start player-trim-only ${trimOpen ? '' : 'hidden'}" type="button" aria-label="Drag trim start" title="Drag to set trim start"></button>
              <button id="playerTrimEndHandle" class="player-trim-handle end player-trim-only ${trimOpen ? '' : 'hidden'}" type="button" aria-label="Drag trim end" title="Drag to set trim end"></button>
              <div id="playerPlayhead" class="player-playhead"></div>
              <div id="playerHoverTip" class="player-hover-tip mono">00:00</div>
            </div>
            <div class="player-time-row mono">
              <span id="playerCurrentTime">${formatPreciseTime(currentTimeValue())}</span>
              <span id="playerDurationTime">${formatPreciseTime(totalDuration)}</span>
            </div>
          </div>

          <div class="player-transport-row">
            <div class="player-transport-left">
              ${
                hasPrev
                  ? `<button id="playerPrevBtn" class="player-icon-btn" type="button" title="Previous clip" aria-label="Previous clip"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="19,20 9,12 19,4"/><rect x="5" y="4" width="2.5" height="16"/></svg></button>`
                  : ''
              }
              <button id="playerBack5Btn" class="player-icon-btn" type="button" title="Back 5 seconds (Left Arrow)" aria-label="Seek back 5 seconds">
                <span class="mono" style="font-size:11px;font-weight:700;">-5s</span>
              </button>
              <button id="playerPlayBtn" class="player-play-primary" type="button" aria-label="Play" title="Play / Pause (Space)">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>
              </button>
              <button id="playerFwd5Btn" class="player-icon-btn" type="button" title="Forward 5 seconds (Right Arrow)" aria-label="Seek forward 5 seconds">
                <span class="mono" style="font-size:11px;font-weight:700;">+5s</span>
              </button>
              ${
                hasNext
                  ? `<button id="playerNextBtn" class="player-icon-btn" type="button" title="Next clip" aria-label="Next clip"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,4 15,12 5,20"/><rect x="16.5" y="4" width="2.5" height="16"/></svg></button>`
                  : ''
              }

              <div class="player-volume-group">
                <button id="playerMuteBtn" class="player-icon-btn" type="button" aria-label="${isMuted ? 'Unmute' : 'Mute'}" title="Mute / Unmute (M)">
                  ${
                    isMuted || volume === 0
                      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
                      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
                  }
                </button>
                <input id="playerVolumeSlider" class="player-volume-slider" type="range" min="0" max="1" step="0.05" value="${isMuted ? 0 : volume}" aria-label="Volume" />
              </div>
            </div>

            <div class="player-transport-right">
              <button id="playerTrimToggleBtn" class="btn sm ${trimOpen ? 'primary' : ''}" type="button" title="Trim this clip and update it instantly">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
                  <line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/>
                  <line x1="8.12" y1="8.12" x2="12" y2="12"/>
                </svg>
                <span>${trimOpen ? 'Close Trimmer' : 'Trim Clip'}</span>
              </button>

              <button id="playerLoopBtn" class="player-icon-btn ${isLooping ? 'active' : ''}" type="button" title="Loop playback" aria-label="Loop playback">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
              </button>

              <select id="playerSpeedSel" class="player-speed-select mono" aria-label="Playback speed" title="Playback speed">
                ${SPEED_OPTIONS.map((spd) => `<option value="${spd}" ${spd === playbackRate ? 'selected' : ''}>${spd}x</option>`).join('')}
              </select>

              ${
                !currentItem.audioOnly && isDesktop
                  ? `
                    <button id="playerFullscreenBtn" class="player-icon-btn" type="button" title="Fullscreen (F)" aria-label="Toggle fullscreen">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
                    </button>
                  `
                  : ''
              }
            </div>
          </div>

          <div class="player-trim-bar player-trim-only ${trimOpen ? '' : 'hidden'}">
            <div class="player-trim-inputs">
              <div class="player-trim-field">
                <label for="playerTrimStartInput">Start</label>
                <div class="player-trim-input-group">
                  <input id="playerTrimStartInput" class="mono" type="text" value="${formatEditableClock(trimStart)}" aria-label="Trim start time" />
                  <button id="playerSetInBtn" class="btn sm" type="button" title="Set start to current playhead (I)">Use playhead</button>
                </div>
              </div>
              <div class="player-trim-field">
                <label for="playerTrimEndInput">End</label>
                <div class="player-trim-input-group">
                  <input id="playerTrimEndInput" class="mono" type="text" value="${formatEditableClock(trimEnd)}" aria-label="Trim end time" />
                  <button id="playerSetOutBtn" class="btn sm" type="button" title="Set end to current playhead (O)">Use playhead</button>
                </div>
              </div>
              <div class="player-trim-summary">
                <span class="player-trim-summary-label">New length</span>
                <strong id="playerTrimKeptDuration" class="mono">${formatPreciseTime(Math.max(0, trimEnd - trimStart))} (${Math.max(0, trimEnd - trimStart).toFixed(1)}s)</strong>
              </div>
            </div>
            <div class="player-trim-actions">
              <button id="playerPreviewTrimBtn" class="btn sm ${previewingTrim ? 'primary' : ''}" type="button" ${trimmingNow ? 'disabled' : ''}>
                ${previewingTrim ? 'Stop preview' : 'Preview trim'}
              </button>
              <button id="playerResetTrimBtn" class="btn sm" type="button" ${trimmingNow ? 'disabled' : ''}>Reset</button>
              <button id="playerTrimSaveCopyBtn" class="btn sm" type="button" ${trimmingNow ? 'disabled' : ''}>Save as new clip</button>
              <button id="playerTrimReplaceBtn" class="btn sm primary" type="button" ${trimmingNow ? 'disabled' : ''}>
                ${trimmingNow ? 'Updating...' : 'Update clip instantly'}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    bindEvents();
    syncTimelineDOM();
  }

  function bindEvents() {
    const media = getMediaEl();
    if (media) {
      media.volume = volume;
      media.muted = isMuted;
      media.playbackRate = playbackRate;
      media.loop = isLooping && !previewingTrim;

      media.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(media.duration) && media.duration > 0) {
          const prevDur = totalDuration;
          totalDuration = media.duration;
          if (trimEnd <= 1 || Math.abs(trimEnd - prevDur) < 1.5 || trimEnd > totalDuration) {
            trimEnd = Number(totalDuration.toFixed(2));
          }
          if (trimStart >= trimEnd) {
            trimStart = 0;
          }
          syncTimelineDOM();
        }
      });

      media.addEventListener('timeupdate', () => {
        if (previewingTrim && media.currentTime >= trimEnd) {
          media.currentTime = trimStart;
          if (!isLooping) {
            // Keep looping during trim preview so user can fine-tune the cut smoothly
            void media.play().catch(() => {});
          }
        }
        syncTimelineDOM();
      });

      media.addEventListener('progress', () => syncTimelineDOM());
      media.addEventListener('play', () => syncTimelineDOM());
      media.addEventListener('pause', () => syncTimelineDOM());
      media.addEventListener('ended', () => syncTimelineDOM());
      media.addEventListener('error', () => {
        mediaLoadError = 'Could not decode this codec in the built-in player. Click "External player" above to open it in Windows Media Player.';
        render();
      });

      if (!currentItem.audioOnly) {
        media.addEventListener('click', () => togglePlayPause());
        media.addEventListener('dblclick', () => {
          const stage = overlay.querySelector('#playerStage') as HTMLElement | null;
          if (!stage) return;
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void stage.requestFullscreen?.().catch(() => {});
          }
        });
      }
    }

    overlay.querySelector('#playerCloseBtn')?.addEventListener('click', () => closeLibraryMediaPlayer());
    overlay.querySelector('#playerRevealBtn')?.addEventListener('click', () => opts.onRevealFolder(currentItem));
    overlay.querySelector('#playerExternalBtn')?.addEventListener('click', () => opts.onOpenExternal(currentItem));
    overlay.querySelector('#playerPlayBtn')?.addEventListener('click', () => togglePlayPause());
    overlay.querySelector('#playerCenterPlayBtn')?.addEventListener('click', () => togglePlayPause());
    overlay.querySelector('#playerBack5Btn')?.addEventListener('click', () => seekTo(currentTimeValue() - 5));
    overlay.querySelector('#playerFwd5Btn')?.addEventListener('click', () => seekTo(currentTimeValue() + 5));
    overlay.querySelector('#playerPrevBtn')?.addEventListener('click', () => loadClip(currentIndex - 1));
    overlay.querySelector('#playerNextBtn')?.addEventListener('click', () => loadClip(currentIndex + 1));

    overlay.querySelector('#playerMuteBtn')?.addEventListener('click', () => {
      isMuted = !isMuted;
      const m = getMediaEl();
      if (m) m.muted = isMuted;
      syncControlStateDOM();
    });

    const volSlider = overlay.querySelector('#playerVolumeSlider') as HTMLInputElement | null;
    if (volSlider) {
      volSlider.addEventListener('input', () => {
        const nextVol = Number(volSlider.value);
        volume = Number.isFinite(nextVol) ? Math.min(1, Math.max(0, nextVol)) : 1;
        isMuted = volume === 0;
        const m = getMediaEl();
        if (m) {
          m.volume = volume;
          m.muted = isMuted;
        }
        syncControlStateDOM();
      });
    }

    const speedSel = overlay.querySelector('#playerSpeedSel') as HTMLSelectElement | null;
    if (speedSel) {
      speedSel.addEventListener('change', () => {
        const next = Number(speedSel.value);
        if (Number.isFinite(next) && next > 0) {
          playbackRate = next;
          const m = getMediaEl();
          if (m) m.playbackRate = playbackRate;
        }
      });
    }

    overlay.querySelector('#playerLoopBtn')?.addEventListener('click', () => {
      isLooping = !isLooping;
      const m = getMediaEl();
      if (m) m.loop = isLooping && !previewingTrim;
      const btn = overlay.querySelector('#playerLoopBtn');
      btn?.classList.toggle('active', isLooping);
    });

    overlay.querySelector('#playerFullscreenBtn')?.addEventListener('click', () => {
      const stage = overlay.querySelector('#playerStage') as HTMLElement | null;
      if (!stage) return;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void stage.requestFullscreen?.().catch(() => {});
      }
    });

    overlay.querySelector('#playerTrimToggleBtn')?.addEventListener('click', () => {
      trimOpen = !trimOpen;
      if (!trimOpen) {
        previewingTrim = false;
        const m = getMediaEl();
        if (m) m.loop = isLooping;
      }
      if (trimOpen && trimEnd <= trimStart) {
        trimStart = 0;
        trimEnd = Math.max(1, totalDuration);
      }
      syncControlStateDOM();
    });

    // Interactive timeline scrubbing + draggable trim handles
    const timeline = overlay.querySelector('#playerTimeline') as HTMLElement | null;
    const hoverTip = overlay.querySelector('#playerHoverTip') as HTMLElement | null;
    if (timeline) {
      const timeFromPointer = (clientX: number): number => {
        const rect = timeline.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        return ratio * Math.max(0.1, totalDuration);
      };

      timeline.addEventListener('pointermove', (e) => {
        if (!hoverTip) return;
        const rect = timeline.getBoundingClientRect();
        const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0;
        hoverTip.textContent = formatPreciseTime(ratio * Math.max(0.1, totalDuration));
        hoverTip.style.left = `${ratio * 100}%`;
      });

      let dragMode: 'scrub' | 'trimStart' | 'trimEnd' | null = null;

      const onPointerMove = (e: PointerEvent) => {
        if (!dragMode) return;
        const t = timeFromPointer(e.clientX);
        if (dragMode === 'scrub') {
          seekTo(t);
        } else if (dragMode === 'trimStart') {
          clampTrimBounds(t, trimEnd);
          seekTo(trimStart);
        } else if (dragMode === 'trimEnd') {
          clampTrimBounds(trimStart, t);
          seekTo(trimEnd);
        }
      };

      const onPointerUp = () => {
        dragMode = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      const startDrag = (mode: 'scrub' | 'trimStart' | 'trimEnd', e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragMode = mode;
        onPointerMove(e);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
      };

      timeline.addEventListener('pointerdown', (e) => {
        const target = e.target as HTMLElement;
        if (target.id === 'playerTrimStartHandle') {
          startDrag('trimStart', e);
        } else if (target.id === 'playerTrimEndHandle') {
          startDrag('trimEnd', e);
        } else {
          startDrag('scrub', e);
        }
      });
    }

    // Trim panel buttons & inputs
    const startInput = overlay.querySelector('#playerTrimStartInput') as HTMLInputElement | null;
    const endInput = overlay.querySelector('#playerTrimEndInput') as HTMLInputElement | null;

    startInput?.addEventListener('change', () => {
      const parsed = parseClockInput(startInput.value);
      if (parsed !== null) {
        clampTrimBounds(parsed, trimEnd);
        seekTo(trimStart);
      } else {
        startInput.value = formatEditableClock(trimStart);
      }
    });

    endInput?.addEventListener('change', () => {
      const parsed = parseClockInput(endInput.value);
      if (parsed !== null) {
        clampTrimBounds(trimStart, parsed);
        seekTo(trimEnd);
      } else {
        endInput.value = formatEditableClock(trimEnd);
      }
    });

    overlay.querySelector('#playerSetInBtn')?.addEventListener('click', () => {
      clampTrimBounds(currentTimeValue(), trimEnd);
    });

    overlay.querySelector('#playerSetOutBtn')?.addEventListener('click', () => {
      clampTrimBounds(trimStart, currentTimeValue());
    });

    overlay.querySelector('#playerResetTrimBtn')?.addEventListener('click', () => {
      previewingTrim = false;
      const m = getMediaEl();
      if (m) m.loop = isLooping;
      clampTrimBounds(0, totalDuration);
      seekTo(0);
      syncControlStateDOM();
    });

    overlay.querySelector('#playerPreviewTrimBtn')?.addEventListener('click', () => {
      previewingTrim = !previewingTrim;
      const m = getMediaEl();
      if (previewingTrim) {
        seekTo(trimStart);
        if (m && isDesktop) {
          m.loop = false;
          void m.play().catch(() => {});
        } else if (!previewPlaying) {
          togglePlayPause();
        }
      } else if (m && isDesktop) {
        m.pause();
        m.loop = isLooping;
      } else if (previewPlaying) {
        stopPreviewSimulation();
      }
      syncControlStateDOM();
    });

    overlay.querySelector('#playerTrimReplaceBtn')?.addEventListener('click', () => {
      void executeTrim(true);
    });

    overlay.querySelector('#playerTrimSaveCopyBtn')?.addEventListener('click', () => {
      void executeTrim(false);
    });
  }

  // Backdrop click closes modal (unless actively trimming)
  const onBackdropClick = (e: MouseEvent) => {
    if (e.target === overlay && !trimmingNow) {
      closeLibraryMediaPlayer();
    }
  };
  overlay.addEventListener('click', onBackdropClick);

  // Studio keyboard shortcuts
  const onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Escape' && !trimmingNow) {
        (e.target as HTMLElement).blur();
      }
      return;
    }

    if (e.key === 'Escape' && !trimmingNow) {
      e.preventDefault();
      closeLibraryMediaPlayer();
      return;
    }
    if (trimmingNow) return;

    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekTo(currentTimeValue() - 5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekTo(currentTimeValue() + 5);
    } else if (e.key.toLowerCase() === 'j') {
      e.preventDefault();
      seekTo(currentTimeValue() - 10);
    } else if (e.key.toLowerCase() === 'l') {
      e.preventDefault();
      seekTo(currentTimeValue() + 10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      isMuted = !isMuted;
      const m = getMediaEl();
      if (m) m.muted = isMuted;
      syncControlStateDOM();
    } else if (e.key.toLowerCase() === 'i') {
      e.preventDefault();
      if (!trimOpen) {
        trimOpen = true;
        syncControlStateDOM();
      }
      clampTrimBounds(currentTimeValue(), trimEnd);
    } else if (e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (!trimOpen) {
        trimOpen = true;
        syncControlStateDOM();
      }
      clampTrimBounds(trimStart, currentTimeValue());
    } else if (e.key.toLowerCase() === 'f' && !currentItem.audioOnly && isDesktop) {
      e.preventDefault();
      const stage = overlay.querySelector('#playerStage') as HTMLElement | null;
      if (stage) {
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          void stage.requestFullscreen?.().catch(() => {});
        }
      }
    }
  };
  window.addEventListener('keydown', onKeyDown);

  activeCleanup = () => {
    window.removeEventListener('keydown', onKeyDown);
    overlay.removeEventListener('click', onBackdropClick);
    releaseMediaHandle();
  };

  render();
}
