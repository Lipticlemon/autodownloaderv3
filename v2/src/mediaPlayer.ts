import { api, LibraryVideo } from './api';
import { formatBytes, formatDuration, generatePosterDataUri } from './appLogic';
import {
  clampTrimRange,
  computeTrimPercentages,
  formatEditableClock,
  formatPreciseTime,
  nudgeTrimBoundary,
  parseClockInput,
  resolveActivePlayerClip,
} from './mediaPlayerLogic';
import { escapeHtml } from './webRuntime';

export { parseClockInput };

export interface MediaPlayerOptions {
  item: LibraryVideo;
  playlist: LibraryVideo[];
  onRevealFolder: (item: LibraryVideo) => void;
  onOpenExternal: (item: LibraryVideo) => void;
  onClipUpdated: (updated: LibraryVideo, replacedOriginal: boolean) => void;
  onNotify: (message: string, isError?: boolean) => void;
  onSelectClip?: (item: LibraryVideo) => void;
  initialTrimOpen?: boolean;
}

export interface EmbeddedMediaPlayerOptions {
  playlist: LibraryVideo[];
  activeVideoId: string | null;
  onRevealFolder: (item: LibraryVideo) => void;
  onOpenExternal: (item: LibraryVideo) => void;
  onClipUpdated: (updated: LibraryVideo, replacedOriginal: boolean) => void;
  onNotify: (message: string, isError?: boolean) => void;
  onSelectClip: (item: LibraryVideo) => void;
  onGoDownloader: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

let activeOverlay: HTMLElement | null = null;
let activeOverlayCleanup: (() => void) | null = null;

export function closeLibraryMediaPlayer(): void {
  if (activeOverlayCleanup) {
    activeOverlayCleanup();
    activeOverlayCleanup = null;
  }
  if (activeOverlay) {
    activeOverlay.remove();
    activeOverlay = null;
  }
}

export function isLibraryMediaPlayerOpen(): boolean {
  return Boolean(activeOverlay);
}

interface InternalPlayerMountOptions {
  host: HTMLElement;
  mode: 'modal' | 'embedded';
  item: LibraryVideo;
  playlist: LibraryVideo[];
  initialTrimOpen: boolean;
  onRevealFolder: (item: LibraryVideo) => void;
  onOpenExternal: (item: LibraryVideo) => void;
  onClipUpdated: (updated: LibraryVideo, replacedOriginal: boolean) => void;
  onNotify: (message: string, isError?: boolean) => void;
  onSelectClip?: (item: LibraryVideo) => void;
  onRequestClose?: () => void;
}

function mountPlayerCore(opts: InternalPlayerMountOptions): () => void {
  const { host, mode } = opts;
  const queue: LibraryVideo[] = opts.playlist.length > 0 ? [...opts.playlist] : [opts.item];
  let currentIndex = Math.max(
    0,
    queue.findIndex((v) => v.id === opts.item.id),
  );
  let currentItem: LibraryVideo = queue[currentIndex] ?? opts.item;

  let trimOpen = opts.initialTrimOpen;
  let totalDuration = Math.max(1, currentItem.durationSecs || 10);
  let trimStart = 0;
  let trimEnd = totalDuration;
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

  const isDesktop = api.isDesktop();

  function stopPreviewSimulation() {
    if (previewTimer) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
    previewPlaying = false;
  }

  function getMediaEl(): HTMLMediaElement | null {
    return host.querySelector('#playerMediaEl') as HTMLMediaElement | null;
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
        void media.play().catch(() => {
          opts.onNotify('Playback could not start in the built-in viewer. Try External player.', true);
        });
      } else {
        media.pause();
      }
      syncTimelineDOM();
      return;
    }

    if (previewPlaying) {
      stopPreviewSimulation();
    } else {
      previewPlaying = true;
      if (previewingTrim && (previewCurrentTime < trimStart || previewCurrentTime >= trimEnd - 0.05)) {
        previewCurrentTime = trimStart;
      } else if (previewCurrentTime >= totalDuration - 0.1) {
        previewCurrentTime = 0;
      }
      previewTimer = setInterval(() => {
        previewCurrentTime += 0.1 * playbackRate;
        if (previewingTrim && previewCurrentTime >= trimEnd) {
          previewCurrentTime = trimStart;
        } else if (previewCurrentTime >= totalDuration) {
          if (isLooping) {
            previewCurrentTime = 0;
          } else {
            previewCurrentTime = totalDuration;
            stopPreviewSimulation();
          }
        }
        syncTimelineDOM();
      }, 100);
    }
    syncTimelineDOM();
  }

  function isCurrentlyPlaying(): boolean {
    const media = getMediaEl();
    if (media && isDesktop) {
      return !media.paused && !media.ended;
    }
    return previewPlaying;
  }

  function syncTimelineDOM() {
    const cur = currentTimeValue();
    const dur = Math.max(0.1, totalDuration);
    const pct = Math.min(100, Math.max(0, (cur / dur) * 100));

    const scrubFill = host.querySelector('#playerScrubFill') as HTMLElement | null;
    const playhead = host.querySelector('#playerPlayhead') as HTMLElement | null;
    const curLabel = host.querySelector('#playerCurrentTime');
    const durLabel = host.querySelector('#playerDurationTime');
    const playBtn = host.querySelector('#playerPlayBtn');
    const centerPlayBtn = host.querySelector('#playerCenterPlayBtn');
    const stageEl = host.querySelector('#playerStage');
    const bufferFill = host.querySelector('#playerBufferFill') as HTMLElement | null;

    if (scrubFill) scrubFill.style.width = `${pct}%`;
    if (playhead) playhead.style.left = `${pct}%`;
    if (curLabel) curLabel.textContent = formatPreciseTime(cur);
    if (durLabel) durLabel.textContent = formatPreciseTime(totalDuration);

    const media = getMediaEl();
    if (bufferFill && media && isDesktop && media.buffered.length > 0 && dur > 0) {
      const bufEnd = media.buffered.end(media.buffered.length - 1);
      bufferFill.style.width = `${Math.min(100, (bufEnd / dur) * 100)}%`;
    }

    const playing = isCurrentlyPlaying();
    if (playBtn) {
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      playBtn.innerHTML = playing
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
    }
    if (centerPlayBtn) {
      centerPlayBtn.classList.toggle('is-playing', playing);
    }
    if (stageEl) {
      stageEl.classList.toggle('is-playing', playing);
    }

    syncTrimOverlayDOM();
  }

  function syncTrimOverlayDOM() {
    const { startPct, endPct, widthPct, rightMaskPct } = computeTrimPercentages(
      { start: trimStart, end: trimEnd },
      totalDuration,
    );

    const leftMask = host.querySelector('#playerTrimMaskLeft') as HTMLElement | null;
    const rightMask = host.querySelector('#playerTrimMaskRight') as HTMLElement | null;
    const region = host.querySelector('#playerTrimRegion') as HTMLElement | null;
    const startHandle = host.querySelector('#playerTrimStartHandle') as HTMLElement | null;
    const endHandle = host.querySelector('#playerTrimEndHandle') as HTMLElement | null;
    const startInput = host.querySelector('#playerTrimStartInput') as HTMLInputElement | null;
    const endInput = host.querySelector('#playerTrimEndInput') as HTMLInputElement | null;
    const keptLabel = host.querySelector('#playerTrimKeptDuration');

    if (leftMask) leftMask.style.width = `${startPct}%`;
    if (rightMask) rightMask.style.width = `${rightMaskPct}%`;
    if (region) {
      region.style.left = `${startPct}%`;
      region.style.width = `${widthPct}%`;
    }
    if (startHandle) startHandle.style.left = `${startPct}%`;
    if (endHandle) endHandle.style.left = `${endPct}%`;

    if (startInput && document.activeElement !== startInput) {
      startInput.value = formatEditableClock(trimStart);
    }
    if (endInput && document.activeElement !== endInput) {
      endInput.value = formatEditableClock(trimEnd);
    }
    if (keptLabel) {
      const kept = Math.max(0, trimEnd - trimStart);
      keptLabel.textContent = `${formatPreciseTime(kept)} (${kept.toFixed(1)}s)`;
    }
  }

  function syncControlStateDOM() {
    const shell = host.querySelector('.player-shell');
    if (shell) shell.classList.toggle('trim-open', trimOpen);

    const timeline = host.querySelector('#playerTimeline');
    if (timeline) timeline.classList.toggle('trim-active', trimOpen);

    host.querySelectorAll('.player-trim-only').forEach((el) => {
      el.classList.toggle('hidden', !trimOpen);
    });

    const trimToggleBtn = host.querySelector('#playerTrimToggleBtn');
    if (trimToggleBtn) {
      trimToggleBtn.classList.toggle('primary', trimOpen);
      const labelSpan = trimToggleBtn.querySelector('span');
      if (labelSpan) labelSpan.textContent = trimOpen ? 'Hide Trimmer' : 'Open Trimmer';
    }

    const previewBtn = host.querySelector('#playerPreviewTrimBtn');
    if (previewBtn) {
      previewBtn.classList.toggle('primary', previewingTrim);
      previewBtn.textContent = previewingTrim ? 'Stop Preview' : 'Preview Selection';
    }

    const muteBtn = host.querySelector('#playerMuteBtn');
    const volSlider = host.querySelector('#playerVolumeSlider') as HTMLInputElement | null;
    if (muteBtn) {
      muteBtn.setAttribute('aria-label', isMuted ? 'Unmute' : 'Mute');
      muteBtn.innerHTML =
        isMuted || volume === 0
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    }
    if (volSlider) {
      volSlider.value = String(isMuted ? 0 : volume);
    }

    const loopBtn = host.querySelector('#playerLoopBtn');
    if (loopBtn) loopBtn.classList.toggle('active', isLooping);

    syncTrimOverlayDOM();
  }

  function applyTrimBounds(nextStart: number, nextEnd: number) {
    const clamped = clampTrimRange(nextStart, nextEnd, totalDuration);
    trimStart = clamped.start;
    trimEnd = clamped.end;
    syncTrimOverlayDOM();
  }

  function nudgeTrim(edge: 'start' | 'end', deltaSecs: number) {
    const next = nudgeTrimBoundary({ start: trimStart, end: trimEnd }, edge, deltaSecs, totalDuration);
    trimStart = next.start;
    trimEnd = next.end;
    seekTo(edge === 'start' ? trimStart : trimEnd);
    syncTrimOverlayDOM();
  }

  function loadClip(index: number) {
    releaseMediaHandle();
    currentIndex = (index + queue.length) % queue.length;
    currentItem = queue[currentIndex];
    totalDuration = Math.max(1, currentItem.durationSecs || 10);
    trimStart = 0;
    trimEnd = totalDuration;
    previewingTrim = false;
    previewCurrentTime = 0;
    mediaLoadError = '';
    cacheBust = Date.now();
    opts.onSelectClip?.(currentItem);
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
        replaceOriginal,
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
      previewCurrentTime = 0;
      cacheBust = Date.now();
      mediaLoadError = '';
      opts.onClipUpdated(updated, replaceOriginal);
      opts.onNotify(
        replaceOriginal
          ? `Clip updated instantly (${formatDuration(updated.durationSecs)}).`
          : `Saved trimmed copy "${updated.fileName}".`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      opts.onNotify(msg, true);
    } finally {
      trimmingNow = false;
      render();
    }
  }

  function renderQueueSidebar(): string {
    if (mode !== 'embedded') return '';
    return `
      <aside class="player-queue-rail" aria-label="Library clips">
        <div class="player-queue-head">
          <div>
            <h3>Library Clips</h3>
            <span class="subtitle">${queue.length} ${queue.length === 1 ? 'file' : 'files'} ready to play or trim</span>
          </div>
        </div>
        <div class="player-queue-list">
          ${queue
            .map((clip, idx) => {
              const isActive = clip.id === currentItem.id;
              const thumb =
                clip.thumbnailUrl ||
                generatePosterDataUri(clip.title, clip.platform, clip.quality, clip.audioOnly);
              return `
                <button
                  class="player-queue-item ${isActive ? 'active' : ''}"
                  type="button"
                  data-player-select-idx="${idx}"
                  aria-current="${isActive ? 'true' : 'false'}"
                >
                  <div class="player-queue-thumb">
                    <img src="${escapeHtml(thumb)}" alt="" loading="lazy" />
                    <span class="thumb-duration mono">${escapeHtml(formatDuration(clip.durationSecs))}</span>
                  </div>
                  <div class="player-queue-meta">
                    <strong class="player-queue-title" title="${escapeHtml(clip.title)}">${escapeHtml(clip.title)}</strong>
                    <span class="player-queue-sub">${escapeHtml(clip.audioOnly ? 'MP3 Audio' : clip.resolution)} · ${escapeHtml(formatBytes(clip.fileSizeBytes))}</span>
                    <span class="player-queue-sub">${escapeHtml(clip.slotName)}${clip.trimLabel ? ` · Trim ${escapeHtml(clip.trimLabel)}` : ''}</span>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </aside>
    `;
  }

  function render() {
    const poster =
      currentItem.thumbnailUrl ||
      generatePosterDataUri(
        currentItem.title,
        currentItem.platform,
        currentItem.quality,
        currentItem.audioOnly,
      );
    const mediaSrc = isDesktop ? api.getMediaSrc(currentItem.filePath, cacheBust) : '';
    const hasPrev = queue.length > 1;
    const hasNext = queue.length > 1;
    const keptSecs = Math.max(0, trimEnd - trimStart);

    const playerCardHtml = `
      <div class="player-shell ${mode === 'embedded' ? 'player-shell-embedded' : ''} ${trimOpen ? 'trim-open' : ''}">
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
            <button id="playerExternalBtn" class="btn sm" type="button" title="Open in system default media player">External player</button>
            ${
              mode === 'modal'
                ? '<button id="playerCloseBtn" class="btn sm" type="button" aria-label="Close player">Close</button>'
                : ''
            }
          </div>
        </header>

        <div class="player-stage" id="playerStage">
          ${
            trimmingNow
              ? `
                <div class="player-busy-overlay" role="status">
                  <div class="player-spinner" aria-hidden="true"></div>
                  <strong>Trimming &amp; updating clip...</strong>
                  <span>Optimizing cut boundaries so playback stays instant.</span>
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
                              : 'Interactive timeline &amp; clip trimmer studio (plays local files natively in the Windows desktop app).'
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
              <button id="playerTrimToggleBtn" class="btn sm ${trimOpen ? 'primary' : ''}" type="button" title="Show or hide integrated clip trimmer">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
                  <line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/>
                  <line x1="8.12" y1="8.12" x2="12" y2="12"/>
                </svg>
                <span>${trimOpen ? 'Hide Trimmer' : 'Open Trimmer'}</span>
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

          <section class="player-trim-bar player-trim-only ${trimOpen ? '' : 'hidden'}" aria-label="Clip trimmer">
            <div class="player-trim-bar-head">
              <div>
                <strong>Clip Trimmer</strong>
                <span class="subtitle">Drag the timeline handles or use the fine controls below to pick the exact segment you want to keep.</span>
              </div>
              <div class="player-trim-summary">
                <span class="player-trim-summary-label">Selected clip</span>
                <strong id="playerTrimKeptDuration" class="mono">${formatPreciseTime(keptSecs)} (${keptSecs.toFixed(1)}s)</strong>
              </div>
            </div>

            <div class="player-trim-inputs">
              <div class="player-trim-field">
                <label for="playerTrimStartInput">Start point</label>
                <div class="player-trim-input-group">
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="start:-1" aria-label="Move trim start back 1 second" ${trimmingNow ? 'disabled' : ''}>-1s</button>
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="start:-0.1" aria-label="Move trim start back 0.1 seconds" ${trimmingNow ? 'disabled' : ''}>-0.1s</button>
                  <input id="playerTrimStartInput" class="mono" type="text" value="${formatEditableClock(trimStart)}" aria-label="Trim start time" />
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="start:0.1" aria-label="Move trim start forward 0.1 seconds" ${trimmingNow ? 'disabled' : ''}>+0.1s</button>
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="start:1" aria-label="Move trim start forward 1 second" ${trimmingNow ? 'disabled' : ''}>+1s</button>
                  <button id="playerSetInBtn" class="btn sm" type="button" title="Set start to current playhead (I)" ${trimmingNow ? 'disabled' : ''}>Set to Now</button>
                </div>
              </div>

              <div class="player-trim-field">
                <label for="playerTrimEndInput">End point</label>
                <div class="player-trim-input-group">
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="end:-1" aria-label="Move trim end back 1 second" ${trimmingNow ? 'disabled' : ''}>-1s</button>
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="end:-0.1" aria-label="Move trim end back 0.1 seconds" ${trimmingNow ? 'disabled' : ''}>-0.1s</button>
                  <input id="playerTrimEndInput" class="mono" type="text" value="${formatEditableClock(trimEnd)}" aria-label="Trim end time" />
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="end:0.1" aria-label="Move trim end forward 0.1 seconds" ${trimmingNow ? 'disabled' : ''}>+0.1s</button>
                  <button class="btn sm mono player-nudge-btn" type="button" data-trim-nudge="end:1" aria-label="Move trim end forward 1 second" ${trimmingNow ? 'disabled' : ''}>+1s</button>
                  <button id="playerSetOutBtn" class="btn sm" type="button" title="Set end to current playhead (O)" ${trimmingNow ? 'disabled' : ''}>Set to Now</button>
                </div>
              </div>
            </div>

            <div class="player-trim-actions">
              <button id="playerPreviewTrimBtn" class="btn sm ${previewingTrim ? 'primary' : ''}" type="button" ${trimmingNow ? 'disabled' : ''}>
                ${previewingTrim ? 'Stop Preview' : 'Preview Selection'}
              </button>
              <button id="playerResetTrimBtn" class="btn sm" type="button" ${trimmingNow ? 'disabled' : ''}>Reset</button>
              <button id="playerTrimSaveCopyBtn" class="btn sm" type="button" ${trimmingNow ? 'disabled' : ''}>Save as New Clip</button>
              <button id="playerTrimReplaceBtn" class="btn sm primary" type="button" ${trimmingNow ? 'disabled' : ''}>
                ${trimmingNow ? 'Trimming...' : 'Replace Original'}
              </button>
            </div>
          </section>
        </div>
      </div>
    `;

    host.innerHTML =
      mode === 'embedded'
        ? `<div class="player-workspace-grid">${playerCardHtml}${renderQueueSidebar()}</div>`
        : playerCardHtml;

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
          void media.play().catch(() => {});
        }
        syncTimelineDOM();
      });

      media.addEventListener('progress', () => syncTimelineDOM());
      media.addEventListener('play', () => syncTimelineDOM());
      media.addEventListener('pause', () => syncTimelineDOM());
      media.addEventListener('ended', () => syncTimelineDOM());
      media.addEventListener('error', () => {
        mediaLoadError =
          'Could not decode this codec in the built-in player. Click "External player" above to open it in your system media player.';
        render();
      });

      if (!currentItem.audioOnly) {
        media.addEventListener('click', () => togglePlayPause());
        media.addEventListener('dblclick', () => {
          const stage = host.querySelector('#playerStage') as HTMLElement | null;
          if (!stage) return;
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void stage.requestFullscreen?.().catch(() => {});
          }
        });
      }
    }

    // Header actions
    host.querySelector('#playerCloseBtn')?.addEventListener('click', () => {
      if (!trimmingNow) opts.onRequestClose?.();
    });
    host.querySelector('#playerRevealBtn')?.addEventListener('click', () => {
      opts.onRevealFolder(currentItem);
    });
    host.querySelector('#playerExternalBtn')?.addEventListener('click', () => {
      opts.onOpenExternal(currentItem);
    });

    // Queue clip switcher (embedded studio)
    host.querySelectorAll('[data-player-select-idx]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        if (trimmingNow) return;
        const idx = Number((el as HTMLElement).dataset.playerSelectIdx);
        if (Number.isInteger(idx) && idx !== currentIndex) {
          loadClip(idx);
        }
      };
    });

    // Transport buttons
    host.querySelector('#playerPlayBtn')?.addEventListener('click', () => togglePlayPause());
    host.querySelector('#playerCenterPlayBtn')?.addEventListener('click', () => togglePlayPause());
    host.querySelector('#playerBack5Btn')?.addEventListener('click', () => seekTo(currentTimeValue() - 5));
    host.querySelector('#playerFwd5Btn')?.addEventListener('click', () => seekTo(currentTimeValue() + 5));
    host.querySelector('#playerPrevBtn')?.addEventListener('click', () => {
      if (!trimmingNow) loadClip(currentIndex - 1);
    });
    host.querySelector('#playerNextBtn')?.addEventListener('click', () => {
      if (!trimmingNow) loadClip(currentIndex + 1);
    });

    host.querySelector('#playerMuteBtn')?.addEventListener('click', () => {
      isMuted = !isMuted;
      const m = getMediaEl();
      if (m) m.muted = isMuted;
      syncControlStateDOM();
    });

    const volSlider = host.querySelector('#playerVolumeSlider') as HTMLInputElement | null;
    volSlider?.addEventListener('input', () => {
      volume = Number(volSlider.value);
      isMuted = volume === 0;
      const m = getMediaEl();
      if (m) {
        m.volume = volume;
        m.muted = isMuted;
      }
      syncControlStateDOM();
    });

    host.querySelector('#playerLoopBtn')?.addEventListener('click', () => {
      isLooping = !isLooping;
      const m = getMediaEl();
      if (m) m.loop = isLooping && !previewingTrim;
      syncControlStateDOM();
    });

    const speedSel = host.querySelector('#playerSpeedSel') as HTMLSelectElement | null;
    speedSel?.addEventListener('change', () => {
      playbackRate = Number(speedSel.value) || 1;
      const m = getMediaEl();
      if (m) m.playbackRate = playbackRate;
    });

    host.querySelector('#playerFullscreenBtn')?.addEventListener('click', () => {
      const stage = host.querySelector('#playerStage') as HTMLElement | null;
      if (!stage) return;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void stage.requestFullscreen?.().catch(() => {});
      }
    });

    host.querySelector('#playerTrimToggleBtn')?.addEventListener('click', () => {
      if (trimmingNow) return;
      trimOpen = !trimOpen;
      if (!trimOpen) {
        previewingTrim = false;
        const m = getMediaEl();
        if (m) m.loop = isLooping;
      }
      syncControlStateDOM();
    });

    // Interactive timeline scrubbing + drag handles for Start/End trim
    const timeline = host.querySelector('#playerTimeline') as HTMLElement | null;
    const hoverTip = host.querySelector('#playerHoverTip') as HTMLElement | null;
    const startHandle = host.querySelector('#playerTrimStartHandle') as HTMLElement | null;
    const endHandle = host.querySelector('#playerTrimEndHandle') as HTMLElement | null;

    if (timeline) {
      let dragMode: 'seek' | 'start' | 'end' | null = null;

      const timeFromClientX = (clientX: number): number => {
        const rect = timeline.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        return ratio * Math.max(0.1, totalDuration);
      };

      const applyDrag = (clientX: number) => {
        const t = timeFromClientX(clientX);
        if (dragMode === 'seek') {
          seekTo(t);
        } else if (dragMode === 'start') {
          const maxStart = Math.max(0, trimEnd - 0.5);
          applyTrimBounds(Math.min(t, maxStart), trimEnd);
          seekTo(trimStart);
        } else if (dragMode === 'end') {
          const minEnd = Math.min(totalDuration, trimStart + 0.5);
          applyTrimBounds(trimStart, Math.max(t, minEnd));
          seekTo(trimEnd);
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!dragMode) return;
        applyDrag(e.clientX);
      };
      const onPointerUp = () => {
        dragMode = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      const startDrag = (nextMode: 'seek' | 'start' | 'end', e: PointerEvent) => {
        if (trimmingNow) return;
        e.preventDefault();
        e.stopPropagation();
        dragMode = nextMode;
        applyDrag(e.clientX);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
      };

      timeline.addEventListener('pointerdown', (e) => {
        if (e.target === startHandle || e.target === endHandle) return;
        startDrag('seek', e);
      });

      startHandle?.addEventListener('pointerdown', (e) => startDrag('start', e));
      endHandle?.addEventListener('pointerdown', (e) => startDrag('end', e));

      timeline.addEventListener('pointermove', (e) => {
        if (!hoverTip) return;
        const rect = timeline.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        hoverTip.textContent = formatPreciseTime(ratio * totalDuration);
        hoverTip.style.left = `${ratio * 100}%`;
      });

      timeline.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          seekTo(currentTimeValue() - 5);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          seekTo(currentTimeValue() + 5);
        }
      });
    }

    // Fine-tune trim nudge buttons (-1s, -0.1s, +0.1s, +1s)
    host.querySelectorAll('[data-trim-nudge]').forEach((el) => {
      (el as HTMLButtonElement).onclick = () => {
        if (trimmingNow) return;
        const raw = (el as HTMLElement).dataset.trimNudge || '';
        const [edge, deltaStr] = raw.split(':');
        const delta = Number(deltaStr);
        if ((edge === 'start' || edge === 'end') && Number.isFinite(delta)) {
          nudgeTrim(edge, delta);
        }
      };
    });

    // Trim panel buttons & inputs
    const startInput = host.querySelector('#playerTrimStartInput') as HTMLInputElement | null;
    const endInput = host.querySelector('#playerTrimEndInput') as HTMLInputElement | null;

    startInput?.addEventListener('change', () => {
      const parsed = parseClockInput(startInput.value);
      if (parsed !== null) {
        const maxStart = Math.max(0, trimEnd - 0.5);
        applyTrimBounds(Math.min(parsed, maxStart), trimEnd);
        seekTo(trimStart);
      } else {
        startInput.value = formatEditableClock(trimStart);
      }
    });

    endInput?.addEventListener('change', () => {
      const parsed = parseClockInput(endInput.value);
      if (parsed !== null) {
        const minEnd = Math.min(totalDuration, trimStart + 0.5);
        applyTrimBounds(trimStart, Math.max(parsed, minEnd));
        seekTo(trimEnd);
      } else {
        endInput.value = formatEditableClock(trimEnd);
      }
    });

    host.querySelector('#playerSetInBtn')?.addEventListener('click', () => {
      const maxStart = Math.max(0, trimEnd - 0.5);
      applyTrimBounds(Math.min(currentTimeValue(), maxStart), trimEnd);
    });

    host.querySelector('#playerSetOutBtn')?.addEventListener('click', () => {
      const minEnd = Math.min(totalDuration, trimStart + 0.5);
      applyTrimBounds(trimStart, Math.max(currentTimeValue(), minEnd));
    });

    host.querySelector('#playerResetTrimBtn')?.addEventListener('click', () => {
      previewingTrim = false;
      const m = getMediaEl();
      if (m) m.loop = isLooping;
      applyTrimBounds(0, totalDuration);
      seekTo(0);
      syncControlStateDOM();
    });

    host.querySelector('#playerPreviewTrimBtn')?.addEventListener('click', () => {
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

    host.querySelector('#playerTrimReplaceBtn')?.addEventListener('click', () => {
      void executeTrim(true);
    });

    host.querySelector('#playerTrimSaveCopyBtn')?.addEventListener('click', () => {
      void executeTrim(false);
    });
  }

  // Studio keyboard shortcuts
  const onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Escape' && !trimmingNow) {
        (e.target as HTMLElement).blur();
      }
      return;
    }

    if (mode === 'modal' && e.key === 'Escape' && !trimmingNow) {
      e.preventDefault();
      opts.onRequestClose?.();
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
      applyTrimBounds(Math.min(currentTimeValue(), Math.max(0, trimEnd - 0.5)), trimEnd);
    } else if (e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (!trimOpen) {
        trimOpen = true;
        syncControlStateDOM();
      }
      applyTrimBounds(trimStart, Math.max(currentTimeValue(), Math.min(totalDuration, trimStart + 0.5)));
    } else if (e.key.toLowerCase() === 'f' && !currentItem.audioOnly && isDesktop) {
      e.preventDefault();
      const stage = host.querySelector('#playerStage') as HTMLElement | null;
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
  render();

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    releaseMediaHandle();
  };
}

export function mountEmbeddedMediaPlayer(
  host: HTMLElement,
  opts: EmbeddedMediaPlayerOptions,
): () => void {
  const activeItem = resolveActivePlayerClip(opts.playlist, opts.activeVideoId);
  if (!activeItem) {
    host.innerHTML = `
      <section class="surface-panel">
        <div class="empty-state-block">
          <h3>Built-in Media Player &amp; Clip Trimmer</h3>
          <p class="subtitle">Download any video or audio clip and it will open right here with timeline scrubbing, playback speed, and an integrated clip trimmer.</p>
          <button id="emptyPlayerGoDownloaderBtn" class="btn primary" type="button">Download your first clip</button>
        </div>
      </section>
    `;
    const btn = host.querySelector('#emptyPlayerGoDownloaderBtn');
    const onGo = () => opts.onGoDownloader();
    btn?.addEventListener('click', onGo);
    return () => {
      btn?.removeEventListener('click', onGo);
    };
  }

  return mountPlayerCore({
    host,
    mode: 'embedded',
    item: activeItem,
    playlist: opts.playlist,
    initialTrimOpen: true,
    onRevealFolder: opts.onRevealFolder,
    onOpenExternal: opts.onOpenExternal,
    onClipUpdated: opts.onClipUpdated,
    onNotify: opts.onNotify,
    onSelectClip: opts.onSelectClip,
  });
}

export function openLibraryMediaPlayer(opts: MediaPlayerOptions): void {
  closeLibraryMediaPlayer();

  const overlay = document.createElement('div');
  overlay.id = 'libraryMediaPlayerOverlay';
  overlay.className = 'player-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Built-in Library Media Player');
  document.body.appendChild(overlay);
  activeOverlay = overlay;

  const coreCleanup = mountPlayerCore({
    host: overlay,
    mode: 'modal',
    item: opts.item,
    playlist: opts.playlist,
    initialTrimOpen: opts.initialTrimOpen ?? true,
    onRevealFolder: opts.onRevealFolder,
    onOpenExternal: opts.onOpenExternal,
    onClipUpdated: opts.onClipUpdated,
    onNotify: opts.onNotify,
    onSelectClip: opts.onSelectClip,
    onRequestClose: () => closeLibraryMediaPlayer(),
  });

  const onBackdropClick = (e: MouseEvent) => {
    if (e.target === overlay) {
      closeLibraryMediaPlayer();
    }
  };
  overlay.addEventListener('click', onBackdropClick);

  activeOverlayCleanup = () => {
    overlay.removeEventListener('click', onBackdropClick);
    coreCleanup();
  };
}
