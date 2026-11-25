import { escapeHtml } from '../currency';
import {
  computeTrimSelectionPercent,
  formatSeconds,
  getFolderSlot,
  getPresetById,
  SHOWCASE_FOLDER_SLOTS,
  SHOWCASE_LIBRARY_CLIPS,
  SHOWCASE_PRESETS,
  ShowcaseLayout,
  ShowcasePreset,
  ShowcaseScreen,
  ShowcaseState,
} from '../showcaseState';
import { renderAndroidGlyph, renderWindowsGlyph } from './AndroidSection';

function renderSunIcon(): string {
  return `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.8"/>
      <path d="M12 2.5V5M12 19V21.5M4.9 4.9L6.7 6.7M17.3 17.3L19.1 19.1M2.5 12H5M19 12H21.5M4.9 19.1L6.7 17.3M17.3 6.7L19.1 4.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `;
}

function renderMoonIcon(): string {
  return `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M20.2 14.4A8.2 8.2 0 1 1 9.6 3.8A6.5 6.5 0 0 0 20.2 14.4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderDownloadSmallIcon(): string {
  return `
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M8 2.5V10.25M8 10.25L5.25 7.5M8 10.25L10.75 7.5M3 13H13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderLibraryIcon(): string {
  return `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <rect x="3" y="4" width="18" height="16" rx="2.5" stroke="currentColor" stroke-width="1.75"/>
      <path d="M10 9.25L15 12L10 14.75V9.25Z" fill="currentColor"/>
    </svg>
  `;
}

function renderFloatIcon(): string {
  return `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <rect x="3" y="4" width="18" height="16" rx="2.5" stroke="currentColor" stroke-width="1.75"/>
      <rect x="11.5" y="10.5" width="7" height="6" rx="1.25" stroke="currentColor" stroke-width="1.75"/>
    </svg>
  `;
}

function renderFolderIcon(): string {
  return `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M3 6.5C3 5.4 3.9 4.5 5 4.5H9.2L11.2 6.8H19C20.1 6.8 21 7.7 21 8.8V17.5C21 18.6 20.1 19.5 19 19.5H5C3.9 19.5 3 18.6 3 17.5V6.5Z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderScissorsIcon(): string {
  return `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <circle cx="6.5" cy="7.5" r="2.5" stroke="currentColor" stroke-width="1.75"/>
      <circle cx="6.5" cy="16.5" r="2.5" stroke="currentColor" stroke-width="1.75"/>
      <path d="M8.7 8.8L19.5 16.5M8.7 15.2L19.5 7.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
    </svg>
  `;
}

function renderShareIcon(): string {
  return `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <circle cx="18" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.8"/>
      <circle cx="6" cy="12" r="2.5" stroke="currentColor" stroke-width="1.8"/>
      <circle cx="18" cy="18.5" r="2.5" stroke="currentColor" stroke-width="1.8"/>
      <path d="M8.3 10.8L15.7 6.7M8.3 13.2L15.7 17.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `;
}

function renderWindowsMainContent(
  state: ShowcaseState,
  preset: ShowcasePreset,
  animateScreen: boolean
): string {
  const enterClass = animateScreen ? 'mockup-screen-enter ' : '';
  const slot = getFolderSlot(state.activeSlotIndex);
  const progressWidth = state.completed ? 100 : state.progress;
  const trimPct = computeTrimSelectionPercent(
    state.trimStartSec,
    state.trimEndSec,
    preset.durationSec
  );
  const trimDuration = Math.max(1, state.trimEndSec - state.trimStartSec);

  if (state.screen === 'library') {
    return `
      <div class="${enterClass}flex flex-1 flex-col gap-3 p-3.5 sm:p-4 text-left min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-xs font-semibold" style="color: var(--mock-text);">Media Library &amp; Instant Trimmer</div>
            <div class="font-mono text-[10px]" style="color: var(--mock-subtle);">
              ${SHOWCASE_LIBRARY_CLIPS.length} saved clips · Slot ${slot.index} (${escapeHtml(slot.label)})
            </div>
          </div>
          <div class="font-mono text-[10px] tabular-nums" style="color: var(--mock-accent-text);">
            ${escapeHtml(preset.filename)}
          </div>
        </div>

        <!-- Built-in Video Player & Timeline Trimmer -->
        <div class="mock-surface rounded-lg p-3 space-y-2.5">
          <div class="relative overflow-hidden rounded-md border px-3 py-3" style="border-color: var(--mock-border); background: linear-gradient(135deg, rgba(99,91,255,0.22) 0%, rgba(11,15,26,0.92) 72%);">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="truncate text-xs font-semibold text-white">${escapeHtml(preset.title)}</div>
                <div class="font-mono text-[10px] text-[#C7D0E8] tabular-nums">
                  ${escapeHtml(preset.quality)} · Total ${formatSeconds(preset.durationSec)}
                </div>
              </div>
              <button
                type="button"
                data-showcase-speed="true"
                aria-label="Cycle playback speed"
                class="shrink-0 rounded border border-white/20 bg-black/40 px-2 py-0.5 font-mono text-[10px] font-medium text-white hover:bg-black/60 cursor-pointer whitespace-nowrap"
              >
                ${state.playbackSpeed.toFixed(1)}x
              </button>
            </div>

            <!-- Visual waveform + trim selection track -->
            <div class="mt-3 relative h-8 rounded bg-black/45 px-1.5 flex items-center overflow-hidden">
              <div class="flex w-full items-end justify-between gap-[2px] h-5 opacity-45" aria-hidden="true">
                ${[28, 46, 72, 54, 88, 64, 42, 76, 94, 68, 52, 84, 90, 58, 40, 74, 86, 62, 48, 70, 82, 56, 38, 66]
                  .map(
                    (h) => `<span class="flex-1 rounded-sm bg-white/75" style="height:${h}%"></span>`
                  )
                  .join('')}
              </div>
              <div
                class="pointer-events-none absolute top-0 bottom-0 border-x-2 border-[#A899FF] bg-[#635BFF]/35 transition-all duration-200"
                style="left: ${trimPct.leftPct}%; width: ${trimPct.widthPct}%;"
              ></div>
            </div>
          </div>

          <!-- Interactive Trim Range Controls -->
          <div class="grid gap-2 sm:grid-cols-3 items-center">
            <div class="mock-surface-2 rounded-md px-2.5 py-1.5 flex items-center justify-between gap-1.5">
              <span class="font-mono text-[10px]" style="color: var(--mock-subtle);">Start</span>
              <div class="flex items-center gap-1">
                <button type="button" data-trim-edge="start" data-trim-delta="-5" aria-label="Decrease trim start by 5 seconds" class="h-5 w-5 rounded border text-[10px] font-mono cursor-pointer flex items-center justify-center" style="border-color: var(--mock-border); color: var(--mock-text);">-</button>
                <span class="font-mono text-[11px] font-semibold tabular-nums" data-testid="trim-start-readout" style="color: var(--mock-text);">${formatSeconds(state.trimStartSec)}</span>
                <button type="button" data-trim-edge="start" data-trim-delta="5" aria-label="Increase trim start by 5 seconds" class="h-5 w-5 rounded border text-[10px] font-mono cursor-pointer flex items-center justify-center" style="border-color: var(--mock-border); color: var(--mock-text);">+</button>
              </div>
            </div>
            <div class="mock-surface-2 rounded-md px-2.5 py-1.5 flex items-center justify-between gap-1.5">
              <span class="font-mono text-[10px]" style="color: var(--mock-subtle);">End</span>
              <div class="flex items-center gap-1">
                <button type="button" data-trim-edge="end" data-trim-delta="-5" aria-label="Decrease trim end by 5 seconds" class="h-5 w-5 rounded border text-[10px] font-mono cursor-pointer flex items-center justify-center" style="border-color: var(--mock-border); color: var(--mock-text);">-</button>
                <span class="font-mono text-[11px] font-semibold tabular-nums" data-testid="trim-end-readout" style="color: var(--mock-text);">${formatSeconds(state.trimEndSec)}</span>
                <button type="button" data-trim-edge="end" data-trim-delta="5" aria-label="Increase trim end by 5 seconds" class="h-5 w-5 rounded border text-[10px] font-mono cursor-pointer flex items-center justify-center" style="border-color: var(--mock-border); color: var(--mock-text);">+</button>
              </div>
            </div>
            <div class="flex items-center justify-end gap-1.5">
              <button
                type="button"
                data-trim-export="copy"
                class="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap"
                style="background: var(--mock-accent);"
              >
                ${renderScissorsIcon()}
                <span>Save Copy (${formatSeconds(trimDuration)})</span>
              </button>
            </div>
          </div>

          ${
            state.trimSavedLabel
              ? `<div class="rounded-md px-2.5 py-1.5 font-mono text-[11px] tabular-nums" data-testid="trim-export-feedback" style="background: var(--mock-success-soft); color: var(--mock-success);">
                   ${escapeHtml(state.trimSavedLabel)} · Local FFmpeg lossless cut
                 </div>`
              : ''
          }
        </div>

        <!-- Saved Clips List -->
        <div class="grid gap-2 sm:grid-cols-3">
          ${SHOWCASE_LIBRARY_CLIPS.map(
            (clip) => `
              <div class="mock-surface rounded-lg p-2.5 min-w-0">
                <div class="flex items-center justify-between gap-1 text-[10px] font-mono" style="color: var(--mock-subtle);">
                  <span>${escapeHtml(clip.platform)}</span>
                  <span class="tabular-nums">${formatSeconds(clip.durationSec)}</span>
                </div>
                <div class="mt-1 truncate text-[11px] font-semibold" style="color: var(--mock-text);">${escapeHtml(clip.title)}</div>
                <div class="mt-1 font-mono text-[10px] tabular-nums" style="color: var(--mock-muted);">
                  ${escapeHtml(clip.codecLabel)} · ${escapeHtml(clip.sizeLabel)}
                </div>
              </div>
            `
          ).join('')}
        </div>
      </div>
    `;
  }

  if (state.screen === 'floating') {
    return `
      <div class="${enterClass}relative flex flex-1 flex-col justify-between overflow-hidden p-3.5 sm:p-4 text-left min-w-0">
        <!-- Dimmed Browser Backdrop Context -->
        <div class="rounded-lg border p-3 opacity-65" style="border-color: var(--mock-border); background: var(--mock-surface-2);">
          <div class="flex items-center justify-between gap-2 border-b pb-2 font-mono text-[10px]" style="border-color: var(--mock-border); color: var(--mock-subtle);">
            <span class="truncate">Browser · ${escapeHtml(preset.url)}</span>
            <span class="shrink-0">Pinned above browser</span>
          </div>
          <div class="mt-2.5 grid grid-cols-3 gap-2">
            <div class="h-14 rounded" style="background: var(--mock-surface);"></div>
            <div class="h-14 rounded" style="background: var(--mock-surface);"></div>
            <div class="h-14 rounded" style="background: var(--mock-surface);"></div>
          </div>
        </div>

        <!-- Always-On-Top Floating Quick-Paste Window -->
        <div class="float-gentle relative mx-auto -mt-12 w-full max-w-md rounded-xl border p-3.5 shadow-[0_22px_50px_rgba(0,0,0,0.55)]" style="background: var(--mock-surface); border-color: var(--mock-accent);">
          <div class="flex items-center justify-between gap-2 border-b pb-2" style="border-color: var(--mock-border);">
            <div class="min-w-0">
              <div class="text-xs font-semibold" style="color: var(--mock-text);">Floating Quick-Paste Window</div>
              <div class="font-mono text-[10px]" style="color: var(--mock-subtle);">Always on top · Slot ${slot.index} (${escapeHtml(slot.label)})</div>
            </div>
            <button
              type="button"
              data-showcase-screen="downloader"
              class="shrink-0 rounded border px-2 py-0.5 text-[10px] font-medium cursor-pointer whitespace-nowrap"
              style="border-color: var(--mock-border); color: var(--mock-muted);"
            >
              Full app
            </button>
          </div>

          <div class="mt-2.5 flex items-center gap-2 rounded-lg border border-dashed px-2.5 py-2" style="border-color: var(--mock-accent); background: var(--mock-input);">
            <span class="min-w-0 flex-1 truncate font-mono text-[11px]" style="color: var(--mock-text);">${escapeHtml(preset.url)}</span>
            <button
              type="button"
              data-preview-run="true"
              ${state.running ? 'disabled' : ''}
              class="shrink-0 rounded px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
              style="background: var(--mock-accent);"
            >
              ${state.running ? `${progressWidth}%` : 'Paste & Save'}
            </button>
          </div>

          <div class="mt-2.5 space-y-1">
            <div class="flex items-center justify-between font-mono text-[10px] tabular-nums" style="color: var(--mock-muted);">
              <span>${state.completed ? `Saved ${escapeHtml(preset.filename)}` : state.running ? `Downloading · ${escapeHtml(preset.speedLabel)}` : `${escapeHtml(preset.quality)} · ${state.editorReadyH264 ? 'H.264' : 'Original'}`}</span>
              <span>${progressWidth}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                class="h-full rounded-full transition-[width] duration-150 ${state.running ? 'progress-shimmer' : ''}"
                style="width: ${progressWidth}%; background: ${state.completed ? 'var(--mock-success)' : 'var(--mock-accent)'};"
              ></div>
            </div>
          </div>
        </div>

        <div class="mt-3 flex items-center justify-between font-mono text-[10px]" style="color: var(--mock-subtle);">
          <span>Drag &amp; drop links from Chrome, Edge, or Brave</span>
          <span>Zero window switching</span>
        </div>
      </div>
    `;
  }

  // Default: Downloader Screen (authentic Windows v2 layout)
  return `
    <div class="${enterClass}flex flex-1 flex-col justify-between gap-3 p-3.5 sm:p-4 text-left min-w-0">
      <div class="space-y-3 min-w-0">
        <!-- Authentic v2 Platform Tabs -->
        <div class="flex flex-wrap items-center gap-1.5 border-b pb-2.5" style="border-color: var(--mock-border);">
          ${SHOWCASE_PRESETS.map((tab) => {
            const active = tab.id === preset.id;
            return `
              <button
                type="button"
                data-preview-tab="${tab.id}"
                class="rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                style="${
                  active
                    ? `background: var(--mock-accent-soft); color: var(--mock-accent-text); box-shadow: inset 0 -2px 0 ${tab.platformAccent};`
                    : `color: var(--mock-muted);`
                }"
              >
                ${escapeHtml(tab.label)}
              </button>
            `;
          }).join('')}
        </div>

        <!-- URL Paste Input Row -->
        <div class="min-w-0">
          <div class="mb-1 flex items-center justify-between gap-2 text-[11px]" style="color: var(--mock-subtle);">
            <span>Video or playlist link</span>
            <span class="font-mono text-[10px]" style="color: var(--mock-muted);">${escapeHtml(preset.formatLabel)}</span>
          </div>
          <div class="mock-input flex items-center justify-between gap-2 rounded-lg px-3 py-2">
            <span class="min-w-0 flex-1 truncate font-mono text-[11px]" data-testid="preview-url">
              ${escapeHtml(preset.url)}
            </span>
            <span class="shrink-0 font-mono text-[10px] font-medium" style="color: var(--mock-accent-text);">Auto-paste</span>
          </div>
        </div>

        <!-- Quality + Editor-Ready H.264 + Trim summary -->
        <div class="grid gap-2 sm:grid-cols-2">
          <div class="mock-surface rounded-lg px-3 py-2 min-w-0">
            <div class="text-[10px]" style="color: var(--mock-subtle);">Quality &amp; Output</div>
            <div class="mt-0.5 truncate font-mono text-[11px] font-semibold" data-testid="preview-quality" style="color: var(--mock-text);">
              ${escapeHtml(preset.quality)}
            </div>
          </div>

          <button
            type="button"
            data-toggle-h264="true"
            aria-pressed="${state.editorReadyH264 ? 'true' : 'false'}"
            class="mock-surface rounded-lg px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer"
          >
            <div class="min-w-0">
              <div class="text-[10px]" style="color: var(--mock-subtle);">CapCut / Premiere</div>
              <div class="mt-0.5 truncate font-mono text-[11px] font-semibold" style="color: var(--mock-text);">
                Editor-Ready H.264
              </div>
            </div>
            <span
              class="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
              style="${
                state.editorReadyH264
                  ? 'background: var(--mock-success-soft); color: var(--mock-success);'
                  : 'background: var(--mock-surface-2); color: var(--mock-subtle);'
              }"
            >
              ${state.editorReadyH264 ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        <!-- 5 Cloud-Synced Folder Slots -->
        <div class="mock-surface rounded-lg px-3 py-2 min-w-0">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-[10px]" style="color: var(--mock-subtle);">
              ${renderFolderIcon()}
              <span>Destination slot (Cloud synced)</span>
            </span>
            <div class="flex items-center gap-1" role="group" aria-label="Windows folder slots">
              ${SHOWCASE_FOLDER_SLOTS.map((s) => {
                const isSelected = s.index === slot.index;
                return `
                  <button
                    type="button"
                    data-showcase-slot="${s.index}"
                    aria-pressed="${isSelected ? 'true' : 'false'}"
                    aria-label="Folder slot ${s.index}: ${escapeHtml(s.label)}"
                    class="h-5 w-5 rounded font-mono text-[10px] font-semibold cursor-pointer"
                    style="${
                      isSelected
                        ? 'background: var(--mock-accent); color: #FFFFFF;'
                        : 'background: var(--mock-surface-2); color: var(--mock-muted);'
                    }"
                  >
                    ${s.index}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
          <div class="mt-1 truncate font-mono text-[11px]" data-testid="preview-folder" style="color: var(--mock-text);">
            ${escapeHtml(slot.windowsPath)}
          </div>
        </div>
      </div>

      <!-- Live Animated Queue Card -->
      <div class="mock-surface-2 rounded-lg p-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="truncate text-xs font-semibold" style="color: var(--mock-text);">${escapeHtml(preset.title)}</div>
            <div class="mt-0.5 font-mono text-[10px] tabular-nums" data-testid="preview-status" style="color: var(--mock-muted);">
              ${
                state.completed
                  ? `Saved ${escapeHtml(preset.filename)} (${escapeHtml(preset.sizeLabel)})`
                  : state.running
                    ? `Muxing ${escapeHtml(preset.quality)} · ${escapeHtml(preset.speedLabel)}`
                    : `Ready · ${escapeHtml(preset.sizeLabel)} · ${formatSeconds(preset.durationSec)}`
              }
            </div>
          </div>
          <button
            type="button"
            data-preview-run="true"
            ${state.running ? 'disabled' : ''}
            class="shrink-0 rounded-md px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
            style="background: var(--mock-accent);"
          >
            ${state.running ? 'Downloading...' : state.completed ? 'Run again' : 'Run sample download'}
          </button>
        </div>

        <div class="mt-2.5 space-y-1">
          <div class="flex items-center justify-between font-mono text-[10px] tabular-nums" style="color: var(--mock-subtle);">
            <span>${state.completed ? 'Completed' : state.running ? 'Active queue' : 'Idle'}</span>
            <span data-testid="preview-percent">${progressWidth}%</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-black/25">
            <div
              class="h-full rounded-full transition-[width] duration-150 ${state.running ? 'progress-shimmer' : ''}"
              style="width: ${progressWidth}%; background: ${state.completed ? 'var(--mock-success)' : 'var(--mock-accent)'};"
            ></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderWindowsMockup(
  state: ShowcaseState,
  releaseVersion: string,
  animateScreen: boolean
): string {
  const preset = getPresetById(state.activePresetId);
  const navItems: Array<{ id: ShowcaseScreen; label: string; icon: string }> = [
    { id: 'downloader', label: 'Downloader', icon: renderDownloadSmallIcon() },
    { id: 'library', label: 'Media Library', icon: renderLibraryIcon() },
    { id: 'floating', label: 'Floating Mode', icon: renderFloatIcon() },
  ];

  return `
    <div
      class="mock-win-shell flex flex-col overflow-hidden rounded-xl shadow-[0_24px_64px_rgba(0,0,0,0.65)] min-w-0"
      data-app-theme="${state.appTheme}"
      data-testid="windows-ui-mockup"
    >
      <!-- Authentic Windows Desktop Title Bar -->
      <div class="flex items-center justify-between gap-2 border-b px-3.5 py-2" style="border-color: var(--mock-border); background: var(--mock-sidebar);">
        <div class="flex items-center gap-2 min-w-0">
          <span style="color: var(--mock-accent);">${renderWindowsGlyph(12)}</span>
          <span class="truncate text-[11px] font-semibold" style="color: var(--mock-text);">Clip Downloader · Windows</span>
          <span class="font-mono text-[10px]" style="color: var(--mock-subtle);">${escapeHtml(releaseVersion)}</span>
        </div>
        <div class="flex items-center gap-2.5 text-[10px]" style="color: var(--mock-subtle);" aria-hidden="true">
          <span>—</span>
          <span>□</span>
          <span>×</span>
        </div>
      </div>

      <!-- 2-Column Native v2 Shell (Sidebar + Main Workspace) -->
      <div class="flex flex-1 flex-col sm:flex-row min-w-0">
        <aside class="mock-win-sidebar flex sm:w-[152px] shrink-0 flex-row sm:flex-col justify-between gap-2 p-2.5 overflow-x-auto sm:overflow-visible">
          <div class="flex flex-row sm:flex-col gap-1">
            ${navItems
              .map((item) => {
                const active = state.screen === item.id;
                return `
                  <button
                    type="button"
                    data-showcase-screen="${item.id}"
                    class="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0"
                    style="${
                      active
                        ? 'background: var(--mock-accent-soft); color: var(--mock-accent-text);'
                        : 'color: var(--mock-muted);'
                    }"
                  >
                    ${item.icon}
                    <span>${escapeHtml(item.label)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="hidden sm:block border-t pt-2.5 text-left" style="border-color: var(--mock-border);">
            <div class="font-mono text-[10px]" style="color: var(--mock-subtle);">LICENSE ACTIVE</div>
            <div class="mt-0.5 text-[11px] font-semibold" style="color: var(--mock-text);">Windows + Android</div>
            <div class="mt-0.5 font-mono text-[10px]" style="color: var(--mock-success);">2/2 devices synced</div>
          </div>
        </aside>

        ${renderWindowsMainContent(state, preset, animateScreen)}
      </div>
    </div>
  `;
}

function renderAndroidBodyContent(
  state: ShowcaseState,
  preset: ShowcasePreset,
  animateScreen: boolean
): string {
  const enterClass = animateScreen ? 'mockup-screen-enter ' : '';
  const slot = getFolderSlot(state.activeSlotIndex);
  const progressWidth = state.completed ? 100 : state.progress;
  const trimPct = computeTrimSelectionPercent(
    state.trimStartSec,
    state.trimEndSec,
    preset.durationSec
  );
  const trimDuration = Math.max(1, state.trimEndSec - state.trimStartSec);

  if (state.screen === 'library') {
    return `
      <div class="${enterClass}flex flex-1 flex-col gap-2.5 p-3 text-left overflow-hidden">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold" style="color: var(--mock-text);">Media3 Player &amp; Trimmer</span>
          <button
            type="button"
            data-showcase-speed="true"
            class="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold cursor-pointer"
            style="background: var(--mock-m3-pill); color: var(--mock-accent-text);"
          >
            ${state.playbackSpeed.toFixed(1)}x
          </button>
        </div>

        <!-- Android ExoPlayer Card -->
        <div class="mock-m3-card rounded-xl p-2.5 space-y-2">
          <div class="rounded-lg px-2.5 py-3" style="background: linear-gradient(135deg, rgba(99,91,255,0.28) 0%, #0C0E15 80%);">
            <div class="truncate text-[11px] font-semibold text-white">${escapeHtml(preset.title)}</div>
            <div class="mt-0.5 font-mono text-[9px] text-[#CBD3EB] tabular-nums">
              ExoPlayer · Hardware Transformer
            </div>
            <div class="mt-2.5 relative h-5 rounded bg-black/45 overflow-hidden">
              <div
                class="absolute top-0 bottom-0 border-x-2 border-[#A899FF] bg-[#635BFF]/45 transition-all duration-200"
                style="left: ${trimPct.leftPct}%; width: ${trimPct.widthPct}%;"
              ></div>
            </div>
          </div>

          <div class="flex items-center justify-between font-mono text-[10px] tabular-nums" style="color: var(--mock-muted);">
            <span>${formatSeconds(state.trimStartSec)} → ${formatSeconds(state.trimEndSec)}</span>
            <span style="color: var(--mock-accent-text);">${formatSeconds(trimDuration)} cut</span>
          </div>

          <button
            type="button"
            data-trim-export="copy"
            class="w-full rounded-lg py-1.5 text-[11px] font-semibold text-white cursor-pointer"
            style="background: var(--mock-accent);"
          >
            Trim on Device (Media3)
          </button>
        </div>

        <!-- Saved Android Media Rows -->
        <div class="space-y-1.5">
          ${SHOWCASE_LIBRARY_CLIPS.slice(0, 2)
            .map(
              (clip) => `
                <div class="mock-m3-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-2">
                  <div class="min-w-0">
                    <div class="truncate text-[10px] font-semibold" style="color: var(--mock-text);">${escapeHtml(clip.title)}</div>
                    <div class="font-mono text-[9px] tabular-nums" style="color: var(--mock-subtle);">${escapeHtml(clip.codecLabel)} · ${formatSeconds(clip.durationSec)}</div>
                  </div>
                  <span style="color: var(--mock-muted);">${renderShareIcon()}</span>
                </div>
              `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  if (state.screen === 'floating') {
    return `
      <div class="${enterClass}relative flex flex-1 flex-col justify-between p-3 text-left overflow-hidden">
        <!-- Dimmed Mobile Social Feed Backdrop -->
        <div class="space-y-2 opacity-45" aria-hidden="true">
          <div class="mock-m3-variant h-16 rounded-xl p-2.5 flex flex-col justify-end">
            <div class="h-2 w-24 rounded bg-current opacity-30"></div>
          </div>
          <div class="mock-m3-variant h-24 rounded-xl p-2.5 flex flex-col justify-end">
            <div class="h-2 w-28 rounded bg-current opacity-30"></div>
          </div>
        </div>

        <!-- Draggable Android Floating Quick-Paste Overlay Card -->
        <div class="float-gentle absolute inset-x-3 top-8 rounded-2xl border p-3 shadow-[0_18px_40px_rgba(0,0,0,0.6)]" style="background: var(--mock-m3-surface); border-color: var(--mock-accent);">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-semibold" style="color: var(--mock-text);">Quick-Paste Overlay</span>
            <span class="font-mono text-[9px]" style="color: var(--mock-accent-text);">Slot ${slot.index}</span>
          </div>
          <div class="mt-2 truncate rounded-lg border border-dashed px-2 py-1.5 font-mono text-[10px]" style="border-color: var(--mock-accent); color: var(--mock-text); background: var(--mock-input);">
            ${escapeHtml(preset.url)}
          </div>
          <div class="mt-2 flex items-center justify-between gap-2">
            <span class="font-mono text-[9px] tabular-nums" style="color: var(--mock-muted);">
              ${state.completed ? 'Saved!' : state.running ? `${progressWidth}% · ${escapeHtml(preset.androidSpeedLabel)}` : escapeHtml(preset.quality)}
            </span>
            <button
              type="button"
              data-preview-run="true"
              ${state.running ? 'disabled' : ''}
              class="shrink-0 rounded-md px-2.5 py-1 text-[10px] font-semibold text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
              style="background: var(--mock-accent);"
            >
              ${state.running ? `${progressWidth}%` : 'Paste & Go'}
            </button>
          </div>
        </div>

        <!-- Collapsed Thumb-Sized Floating Bubble Indicator -->
        <div class="relative z-10 flex items-center justify-between pt-2">
          <span class="font-mono text-[9px]" style="color: var(--mock-subtle);">Floats over YouTube &amp; TikTok</span>
          <div
            class="flex h-9 w-9 items-center justify-center rounded-full text-white shadow-[0_10px_24px_rgba(99,91,255,0.65)]"
            style="background: var(--mock-accent);"
            aria-hidden="true"
          >
            ${renderDownloadSmallIcon()}
          </div>
        </div>
      </div>
    `;
  }

  // Default: Android Material 3 Downloader Screen
  return `
    <div class="${enterClass}flex flex-1 flex-col justify-between gap-2.5 p-3 text-left overflow-hidden">
      <div class="space-y-2.5">
        <!-- Material 3 Filter Chips Row -->
        <div class="flex items-center gap-1 overflow-x-auto pb-0.5">
          ${SHOWCASE_PRESETS.map((tab) => {
            const active = tab.id === preset.id;
            return `
              <button
                type="button"
                data-preview-tab="${tab.id}"
                class="rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                style="${
                  active
                    ? 'background: var(--mock-m3-pill); color: var(--mock-accent-text);'
                    : 'background: var(--mock-m3-variant); color: var(--mock-muted);'
                }"
              >
                ${escapeHtml(tab.label)}
              </button>
            `;
          }).join('')}
        </div>

        <!-- Share Sheet / Paste Card -->
        <div class="mock-m3-card rounded-xl p-2.5 space-y-2">
          <div class="flex items-center justify-between text-[10px]" style="color: var(--mock-subtle);">
            <span class="inline-flex items-center gap-1">${renderShareIcon()} <span>Share Sheet / Paste</span></span>
            <span class="font-mono text-[9px]" style="color: var(--mock-success);">Auto-paste ON</span>
          </div>
          <div class="mock-input truncate rounded-lg px-2.5 py-1.5 font-mono text-[10px]">
            ${escapeHtml(preset.url)}
          </div>
          <div class="flex items-center justify-between gap-1 font-mono text-[9px]" style="color: var(--mock-muted);">
            <span class="truncate">${escapeHtml(slot.androidPath)}</span>
            <span class="shrink-0">${state.editorReadyH264 ? 'H.264' : 'Orig'}</span>
          </div>
        </div>
      </div>

      <!-- Foreground Service Live Progress Card -->
      <div class="mock-m3-card rounded-xl p-2.5 space-y-2">
        <div class="flex items-center justify-between gap-1">
          <span class="font-mono text-[9px] uppercase tracking-wide" style="color: var(--mock-accent-text);">Foreground Service</span>
          <span class="font-mono text-[10px] tabular-nums" style="color: var(--mock-text);">${progressWidth}%</span>
        </div>
        <div class="truncate text-[11px] font-semibold" style="color: var(--mock-text);">${escapeHtml(preset.title)}</div>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-black/25">
          <div
            class="h-full rounded-full transition-[width] duration-150 ${state.running ? 'progress-shimmer' : ''}"
            style="width: ${progressWidth}%; background: ${state.completed ? 'var(--mock-success)' : 'var(--mock-accent)'};"
          ></div>
        </div>
        <div class="flex items-center justify-between gap-2 pt-0.5">
          <span class="truncate font-mono text-[9px] tabular-nums" style="color: var(--mock-subtle);">
            ${state.completed ? 'Saved to Gallery' : state.running ? escapeHtml(preset.androidSpeedLabel) : escapeHtml(preset.sizeLabel)}
          </span>
          <button
            type="button"
            data-preview-run="true"
            ${state.running ? 'disabled' : ''}
            class="shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
            style="background: var(--mock-accent);"
          >
            ${state.running ? 'Saving...' : state.completed ? 'Again' : 'Download'}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderAndroidPhoneMockup(
  state: ShowcaseState,
  androidVersion: string,
  animateScreen: boolean
): string {
  const preset = getPresetById(state.activePresetId);
  const navItems: Array<{ id: ShowcaseScreen; label: string; icon: string }> = [
    { id: 'downloader', label: 'Download', icon: renderDownloadSmallIcon() },
    { id: 'library', label: 'Library', icon: renderLibraryIcon() },
    { id: 'floating', label: 'Float', icon: renderFloatIcon() },
  ];

  return `
    <div
      class="mock-android-bezel mx-auto flex w-full max-w-[300px] flex-col rounded-[28px] p-2.5 min-w-0"
      data-app-theme="${state.appTheme}"
      data-testid="android-ui-mockup"
    >
      <div class="mock-android-screen flex flex-1 flex-col overflow-hidden rounded-[21px] border" style="border-color: var(--mock-border);">
        <!-- Android Status Bar + Punch Hole -->
        <div class="flex items-center justify-between px-4 pt-2 pb-1 text-[10px] font-mono tabular-nums" style="color: var(--mock-muted);">
          <span>9:41</span>
          <span class="h-2.5 w-2.5 rounded-full bg-[#090A0F] border border-white/10" aria-hidden="true"></span>
          <span class="inline-flex items-center gap-1" aria-hidden="true">
            <span>5G</span>
            <span>98%</span>
          </span>
        </div>

        <!-- Material 3 Top App Bar -->
        <div class="flex items-center justify-between border-b px-3 py-2" style="border-color: var(--mock-border);">
          <div class="flex items-center gap-1.5 min-w-0">
            <span style="color: var(--mock-accent);">${renderAndroidGlyph(14)}</span>
            <span class="truncate text-xs font-semibold" style="color: var(--mock-text);">Clip Downloader</span>
          </div>
          <span class="font-mono text-[10px]" style="color: var(--mock-subtle);">${escapeHtml(androidVersion)}</span>
        </div>

        <!-- Dynamic Android Screen -->
        ${renderAndroidBodyContent(state, preset, animateScreen)}

        <!-- Material 3 Bottom Navigation Bar -->
        <div class="grid grid-cols-3 border-t px-1.5 py-1.5" style="border-color: var(--mock-border); background: var(--mock-m3-surface);">
          ${navItems
            .map((item) => {
              const active = state.screen === item.id;
              return `
                <button
                  type="button"
                  data-showcase-screen="${item.id}"
                  class="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-medium cursor-pointer"
                  style="${
                    active
                      ? 'background: var(--mock-m3-pill); color: var(--mock-accent-text);'
                      : 'color: var(--mock-muted);'
                  }"
                >
                  ${item.icon}
                  <span>${escapeHtml(item.label)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderAppPreviewStage(
  state: ShowcaseState,
  releaseVersion: string,
  androidVersion = releaseVersion,
  animateScreen = false
): string {
  const preset = getPresetById(state.activePresetId);
  const layouts: Array<{ id: ShowcaseLayout; label: string }> = [
    { id: 'both', label: 'Windows + Android' },
    { id: 'windows', label: 'Windows PC' },
    { id: 'android', label: 'Android Phone' },
  ];
  const screens: Array<{ id: ShowcaseScreen; label: string }> = [
    { id: 'downloader', label: 'Downloader' },
    { id: 'library', label: 'Library & Trimmer' },
    { id: 'floating', label: 'Floating Mode' },
  ];

  const showWindows = state.layout === 'both' || state.layout === 'windows';
  const showAndroid = state.layout === 'both' || state.layout === 'android';

  return `
    <div
      class="relative overflow-hidden rounded-2xl border border-white/10 stage-backdrop-fallback p-2.5 sm:p-4 lg:p-6 shadow-[0_32px_90px_-28px_rgba(0,0,0,0.88)]"
      data-testid="app-preview-window"
      data-preview-layout="${state.layout}"
      data-preview-screen="${state.screen}"
      data-preview-theme="${state.appTheme}"
    >
      <img
        src="/images/hero-backdrop.jpg"
        alt="Ambient obsidian studio surface behind the interactive Windows and Android app showcases"
        referrerpolicy="no-referrer"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-45"
        onerror="this.style.display='none'"
      />
      <div
        class="pointer-events-none absolute inset-0"
        style="background: linear-gradient(180deg, rgba(9,10,15,0.46) 0%, rgba(9,10,15,0.84) 100%);"
      ></div>

      <div class="relative space-y-3.5">
        <!-- Interactive Showcase Control Bar (single-row on desktop, grid-fitted on 390px mobile) -->
        <div class="flex flex-col gap-2 rounded-xl border border-white/10 bg-[#0D1019]/92 p-2 backdrop-blur-md xl:flex-row xl:items-center xl:justify-between">
          <!-- Layout & Screen Controls -->
          <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div
              role="group"
              aria-label="Choose device showcase view"
              class="grid grid-cols-3 w-full sm:w-auto sm:inline-flex items-center rounded-lg border border-white/10 bg-[#080A10] p-0.5"
            >
              ${layouts
                .map((item) => {
                  const active = state.layout === item.id;
                  const shortLabel =
                    item.id === 'both' ? 'PC + Mobile' : item.id === 'windows' ? 'Windows' : 'Android';
                  return `
                    <button
                      type="button"
                      data-showcase-layout="${item.id}"
                      aria-pressed="${active ? 'true' : 'false'}"
                      class="min-h-[36px] sm:min-h-0 min-w-0 truncate whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer text-center ${
                        active ? 'bg-[#6C52E8] text-white' : 'text-[#A6B0C6] hover:text-white'
                      }"
                    >
                      <span class="sm:hidden">${escapeHtml(shortLabel)}</span>
                      <span class="hidden sm:inline">${escapeHtml(item.label)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>

            <div
              role="tablist"
              aria-label="App interface screens"
              class="grid grid-cols-3 w-full sm:w-auto sm:inline-flex items-center rounded-lg border border-white/10 bg-[#080A10] p-0.5"
            >
              ${screens
                .map((item) => {
                  const active = state.screen === item.id;
                  const shortLabel =
                    item.id === 'library' ? 'Trimmer' : item.id === 'floating' ? 'Floating' : 'Downloader';
                  return `
                    <button
                      type="button"
                      role="tab"
                      aria-selected="${active ? 'true' : 'false'}"
                      data-showcase-screen="${item.id}"
                      class="min-h-[36px] sm:min-h-0 min-w-0 truncate whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer text-center ${
                        active ? 'bg-white/14 text-white' : 'text-[#A6B0C6] hover:text-white'
                      }"
                    >
                      <span class="sm:hidden">${escapeHtml(shortLabel)}</span>
                      <span class="hidden sm:inline">${escapeHtml(item.label)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>

          <!-- Presets & Dark/Light App Theme Toggle -->
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between xl:justify-end">
            <div
              role="group"
              aria-label="Sample media presets"
              class="grid grid-cols-4 w-full sm:w-auto sm:inline-flex items-center gap-0.5 rounded-lg border border-white/8 bg-[#080A10]/80 p-0.5"
            >
              ${SHOWCASE_PRESETS.map((tab) => {
                const active = tab.id === preset.id;
                return `
                  <button
                    type="button"
                    data-preview-tab="${tab.id}"
                    aria-pressed="${active ? 'true' : 'false'}"
                    class="min-h-[34px] sm:min-h-0 min-w-0 truncate whitespace-nowrap rounded-md px-1.5 sm:px-2 py-1 text-[11px] font-medium cursor-pointer text-center ${
                      active ? 'bg-[#6C52E8]/28 text-[#DDD7FF]' : 'text-[#9BA5BC] hover:text-white'
                    }"
                  >
                    ${escapeHtml(tab.label)}
                  </button>
                `;
              }).join('')}
            </div>

            <button
              type="button"
              data-showcase-theme="true"
              aria-label="Toggle app preview theme between dark and light"
              class="min-h-[36px] sm:min-h-0 inline-flex w-full sm:w-auto items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#E4E9F5] hover:border-white/24 hover:bg-white/10 cursor-pointer"
            >
              ${state.appTheme === 'dark' ? renderSunIcon() : renderMoonIcon()}
              <span>${state.appTheme === 'dark' ? 'Light UI' : 'Dark UI'}</span>
            </button>
          </div>
        </div>

        <!-- Dual Windows + Android Live App Stage -->
        <div
          class="${
            state.layout === 'both'
              ? 'grid gap-4 lg:grid-cols-[minmax(0,1.68fr)_minmax(268px,0.78fr)] lg:items-stretch'
              : state.layout === 'windows'
                ? 'mx-auto max-w-4xl'
                : 'mx-auto grid max-w-3xl gap-5 md:grid-cols-[300px_1fr] md:items-center'
          }"
        >
          ${showWindows ? renderWindowsMockup(state, releaseVersion, animateScreen) : ''}
          ${showAndroid ? renderAndroidPhoneMockup(state, androidVersion, animateScreen) : ''}
          ${
            state.layout === 'android'
              ? `
                <div class="hairline-panel rounded-xl p-5 text-left space-y-3">
                  <div class="font-mono text-xs text-[#9A89F4]">ANDROID MATERIAL 3 UI</div>
                  <h3 class="font-display text-xl font-semibold text-white">
                    Native Jetpack Compose with full desktop parity
                  </h3>
                  <p class="text-sm leading-relaxed text-[#B0B8CC]">
                    Switch between Downloader, Library &amp; Trimmer, and Floating Mode directly inside the phone preview — or toggle Light &amp; Dark app themes above to see both native palettes.
                  </p>
                  <div class="space-y-1.5 border-t border-white/8 pt-3 font-mono text-xs text-[#9FA9C0]">
                    <div>Share Sheet intake · Auto-download on paste</div>
                    <div>Media3 ExoPlayer &amp; hardware Transformer trimmer</div>
                    <div>Foreground Service downloads · Android 8.0+</div>
                  </div>
                </div>
              `
              : ''
          }
        </div>
      </div>
    </div>
  `;
}
