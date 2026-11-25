import { escapeHtml } from '../currency';

export interface PreviewPreset {
  id: 'youtube' | 'instagram' | 'tiktok' | 'mp3';
  label: string;
  url: string;
  title: string;
  filename: string;
  quality: string;
  formatLabel: string;
  folder: string;
  androidFolder: string;
  sizeLabel: string;
  duration: string;
  speedLabel: string;
}

export const PREVIEW_PRESETS: PreviewPreset[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Studio Lighting Breakdown — 4K Master',
    filename: 'studio-lighting-breakdown-4k.mp4',
    quality: '2160p · 60fps MP4',
    formatLabel: 'Original Video + AAC',
    folder: 'C:\\Users\\Studio\\Videos\\Client Clips',
    androidFolder: 'Movies/ClipDownloader/Client Clips',
    sizeLabel: '184.2 MB',
    duration: '06:42',
    speedLabel: '42.6 MB/s',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    url: 'https://www.instagram.com/reel/C8xK2p9L0mQ/',
    title: 'Product Reel — Vertical B-Roll Cut',
    filename: 'product-reel-broll.mp4',
    quality: '1080p · Vertical MP4',
    formatLabel: 'Clean MP4 (H.264)',
    folder: 'C:\\Users\\Studio\\Videos\\Social Cuts',
    androidFolder: 'Movies/ClipDownloader/Social Cuts',
    sizeLabel: '24.8 MB',
    duration: '00:38',
    speedLabel: '31.4 MB/s',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    url: 'https://www.tiktok.com/@editcraft/video/7394812094',
    title: 'Motion Graphics Transition Reference',
    filename: 'motion-transition-ref.mp4',
    quality: '1080p · Original MP4',
    formatLabel: 'MP4 Video',
    folder: 'C:\\Users\\Studio\\Videos\\References',
    androidFolder: 'Movies/ClipDownloader/References',
    sizeLabel: '18.4 MB',
    duration: '00:29',
    speedLabel: '29.8 MB/s',
  },
  {
    id: 'mp3',
    label: 'MP3 Audio',
    url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    title: 'Ambient Synth Session — Clean Track',
    filename: 'ambient-synth-session-320k.mp3',
    quality: '320 kbps · Stereo MP3',
    formatLabel: 'Audio Only (MP3)',
    folder: 'C:\\Users\\Studio\\Music\\Soundbeds',
    androidFolder: 'Music/ClipDownloader/Soundbeds',
    sizeLabel: '14.6 MB',
    duration: '06:18',
    speedLabel: '19.2 MB/s',
  },
];

export interface PreviewState {
  platform: 'windows' | 'android';
  activePresetId: PreviewPreset['id'];
  running: boolean;
  progress: number;
  completed: boolean;
  floatingPreviewOpen: boolean;
}

export function renderAppPreviewStage(
  state: PreviewState,
  releaseVersion: string,
  androidVersion = releaseVersion
): string {
  const preset =
    PREVIEW_PRESETS.find((item) => item.id === state.activePresetId) ?? PREVIEW_PRESETS[0];

  const isAndroid = state.platform === 'android';
  const activeVersion = isAndroid ? androidVersion : releaseVersion;
  const activeFolder = isAndroid ? preset.androidFolder : preset.folder;

  const statusText = state.completed
    ? `Saved ${preset.filename} (${preset.sizeLabel})`
    : state.running
      ? `Downloading ${preset.quality} · ${preset.speedLabel}`
      : `Ready · ${preset.sizeLabel} · ${preset.duration}`;

  const progressWidth = state.completed ? 100 : state.progress;

  return `
    <div class="relative overflow-hidden rounded-2xl border border-white/10 stage-backdrop-fallback p-2.5 sm:p-6 lg:p-8 shadow-[0_32px_90px_-30px_rgba(0,0,0,0.85)]">
      <img
        src="/images/hero-backdrop.jpg"
        alt="Ambient studio workspace surface behind the Clip Downloader application preview"
        referrerpolicy="no-referrer"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
        onerror="this.style.display='none'"
      />
      <div
        class="pointer-events-none absolute inset-0"
        style="background: linear-gradient(180deg, rgba(9,10,15,0.42) 0%, rgba(9,10,15,0.78) 100%);"
      ></div>

      <div
        class="relative mx-auto max-w-4xl overflow-hidden rounded-xl border border-white/12 bg-[#0D1018]/95 backdrop-blur-md shadow-[0_24px_70px_rgba(0,0,0,0.72)]"
        data-testid="app-preview-window"
        data-preview-platform="${state.platform}"
      >
        <!-- App preview chrome + Windows / Android switcher -->
        <div class="flex flex-col gap-3 border-b border-white/8 bg-[#121520]/95 px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
          <div class="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
            <div class="flex items-center gap-1.5" aria-hidden="true">
              <span class="h-2.5 w-2.5 rounded-full bg-white/18"></span>
              <span class="h-2.5 w-2.5 rounded-full bg-white/18"></span>
              <span class="h-2.5 w-2.5 rounded-full bg-white/18"></span>
            </div>
            <span class="truncate text-xs font-medium text-[#CBD2E4]">
              Clip Downloader ${isAndroid ? 'Android' : 'Desktop'}
            </span>
            <span class="font-mono text-[11px] text-[#7D859B]">${escapeHtml(activeVersion)}</span>

            <div
              role="group"
              aria-label="Preview platform"
              class="inline-flex items-center rounded-md border border-white/10 bg-[#0B0D14] p-0.5"
            >
              <button
                type="button"
                data-preview-platform-btn="windows"
                aria-pressed="${!isAndroid ? 'true' : 'false'}"
                class="min-h-[30px] sm:min-h-0 whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  !isAndroid ? 'bg-[#6C52E8] text-white' : 'text-[#9EA5B8] hover:text-white'
                }"
              >
                Windows
              </button>
              <button
                type="button"
                data-preview-platform-btn="android"
                aria-pressed="${isAndroid ? 'true' : 'false'}"
                class="min-h-[30px] sm:min-h-0 whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  isAndroid ? 'bg-[#6C52E8] text-white' : 'text-[#9EA5B8] hover:text-white'
                }"
              >
                Android
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-preview-floating="true"
              aria-pressed="${state.floatingPreviewOpen ? 'true' : 'false'}"
              class="min-h-[38px] sm:min-h-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                state.floatingPreviewOpen
                  ? 'border-[#8C77F7] bg-[#6C52E8] text-white'
                  : 'border-white/12 bg-white/[0.04] text-[#CBD2E4] hover:bg-white/10 hover:text-white'
              }"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2"/>
                <rect x="11" y="10" width="8" height="7" rx="1"/>
              </svg>
              <span>${state.floatingPreviewOpen ? 'Exit Float' : isAndroid ? 'Floating Bubble' : 'Floating Window'}</span>
            </button>
            <div
              role="tablist"
              aria-label="Preview source presets"
              class="grid grid-cols-4 gap-1 rounded-lg bg-white/[0.03] p-1 sm:flex sm:items-center sm:bg-transparent sm:p-0"
            >
              ${PREVIEW_PRESETS.map((tab) => {
                const active = tab.id === preset.id;
                return `
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${active ? 'true' : 'false'}"
                    data-preview-tab="${tab.id}"
                    class="min-h-[38px] sm:min-h-0 min-w-0 truncate whitespace-nowrap rounded-md px-1 py-1.5 text-[11px] sm:px-2.5 sm:py-1 sm:text-xs font-medium cursor-pointer text-center ${
                      active
                        ? 'bg-[#6C52E8] text-white'
                        : 'text-[#9EA5B8] hover:bg-white/6 hover:text-white'
                    }"
                  >
                    ${escapeHtml(tab.label)}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <!-- Workspace preview body -->
        <div class="grid gap-4 p-3.5 sm:gap-5 sm:p-6 md:grid-cols-[1.4fr_1fr]">
          <div class="min-w-0 space-y-3.5">
            <div class="min-w-0">
              <div class="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs text-[#8D96AE]">
                <span>${isAndroid ? 'Shared link or clipboard paste' : 'Video or playlist link'}</span>
                <span class="font-mono text-[11px] text-[#A8B1C7]">${escapeHtml(preset.formatLabel)}</span>
              </div>
              <div class="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#090B11] px-3.5 py-2.5">
                <span class="min-w-0 flex-1 truncate font-mono text-xs text-[#E4E9F5]" data-testid="preview-url">
                  ${escapeHtml(preset.url)}
                </span>
                <span class="shrink-0 text-[11px] font-medium text-[#8D96AE]">${isAndroid ? 'Share / Paste' : 'Paste'}</span>
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-2">
              <div class="min-w-0 rounded-lg border border-white/8 bg-[#121622] px-3.5 py-2.5">
                <div class="text-[11px] text-[#7E879E]">Quality preset</div>
                <div class="mt-0.5 truncate font-mono text-xs font-medium text-[#F5F7FA]" data-testid="preview-quality">
                  ${escapeHtml(preset.quality)}
                </div>
              </div>
              <div class="min-w-0 rounded-lg border border-white/8 bg-[#121622] px-3.5 py-2.5">
                <div class="text-[11px] text-[#7E879E]">${isAndroid ? 'Media3 output' : 'Output filename'}</div>
                <div class="mt-0.5 truncate font-mono text-xs font-medium text-[#F5F7FA]">
                  ${escapeHtml(preset.filename)}
                </div>
              </div>
            </div>

            <div class="min-w-0 rounded-lg border border-white/8 bg-[#121622] px-3.5 py-2.5">
              <div class="flex items-center justify-between gap-2 text-[11px] text-[#7E879E]">
                <span>${isAndroid ? 'Android storage slot' : 'Destination folder'}</span>
                <span>Slot 1 of 5 · Cloud synced</span>
              </div>
              <div class="mt-0.5 truncate font-mono text-xs text-[#CBD2E4]" data-testid="preview-folder">
                ${escapeHtml(activeFolder)}
              </div>
            </div>
          </div>

          <div class="min-w-0 flex flex-col justify-between rounded-lg border border-white/8 bg-[#111420] p-4">
            <div class="space-y-3">
              <div class="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-[#8E96AD]">
                <span>${isAndroid ? 'Foreground Service Queue' : 'Active queue'}</span>
                ${isAndroid ? '<span class="font-mono text-[10px] normal-case tracking-normal text-[#A293FB]">Media3 Ready</span>' : ''}
              </div>
              <div>
                <div class="text-sm font-semibold text-white">${escapeHtml(preset.title)}</div>
                <div class="mt-1 font-mono text-xs text-[#8D96AE] tabular-nums" data-testid="preview-status">
                  ${escapeHtml(statusText)}
                </div>
              </div>

              <div class="space-y-1.5 pt-1">
                <div class="flex items-center justify-between font-mono text-[11px] text-[#A2ABC2] tabular-nums">
                  <span>${state.completed ? 'Completed' : state.running ? 'Downloading' : 'Idle'}</span>
                  <span data-testid="preview-percent">${progressWidth}%</span>
                </div>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    class="h-full rounded-full bg-[#6C52E8] transition-[width] duration-150"
                    style="width: ${progressWidth}%"
                  ></div>
                </div>
              </div>
            </div>

            <div class="mt-5 flex items-center justify-between gap-3 border-t border-white/8 pt-4">
              <span class="whitespace-nowrap font-mono text-[11px] text-[#7F889F]">${isAndroid ? 'Android + PC synced' : '1/2 devices active'}</span>
              <button
                type="button"
                data-preview-run="true"
                ${state.running ? 'disabled' : ''}
                class="min-h-[44px] sm:min-h-0 whitespace-nowrap shrink-0 rounded-md bg-[#6C52E8] px-3.5 py-2 sm:px-3 sm:py-1.5 text-xs font-semibold text-white hover:bg-[#7D65F0] disabled:opacity-60 cursor-pointer"
              >
                ${state.running ? 'Downloading...' : state.completed ? 'Run again' : 'Run sample download'}
              </button>
            </div>
          </div>
        </div>

        ${
          state.floatingPreviewOpen
            ? `
              <div class="border-t border-white/10 bg-[#0B0E17] px-3.5 py-3.5 sm:px-6 sm:py-4">
                <div class="mx-auto max-w-md rounded-xl border border-[#6C52E8]/55 bg-[#121626] p-3.5 shadow-[0_18px_40px_rgba(0,0,0,0.55)]">
                  <div class="flex items-center justify-between gap-2 border-b border-white/8 pb-2.5">
                    <div>
                      <div class="text-xs font-semibold text-white">${isAndroid ? 'Android Floating Quick-Paste Overlay' : 'Floating Quick-Paste Window'}</div>
                      <div class="text-[11px] text-[#9EA5B8]">${isAndroid ? 'Draggable overlay over YouTube, TikTok & Instagram' : 'Pinned always on top over your browser'}</div>
                    </div>
                    <button
                      type="button"
                      data-preview-floating="true"
                      class="rounded border border-white/12 bg-white/5 px-2 py-1 text-[11px] font-medium text-[#E4E9F5] hover:bg-white/10 cursor-pointer whitespace-nowrap shrink-0"
                    >${isAndroid ? 'Full app' : 'Full window'}</button>
                  </div>
                  <p class="mt-2.5 text-xs leading-relaxed text-[#A3ABC0]">
                    ${
                      isAndroid
                        ? 'Collapse into a single thumb-sized bubble while scrolling social apps, then tap once to paste, pick a slot or format, and download in the background.'
                        : 'Keep this compact drop box over YouTube, TikTok, Instagram, or X — copy any link while browsing and paste or drop it straight here to save immediately.'
                    }
                  </p>
                  <div class="mt-2.5 flex items-center gap-2 rounded-lg border border-dashed border-white/16 bg-[#0B0E16] px-2.5 py-2">
                    <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-[#E4E9F5]">${escapeHtml(preset.url)}</span>
                    <button
                      type="button"
                      data-preview-run="true"
                      ${state.running ? 'disabled' : ''}
                      class="shrink-0 rounded bg-[#6C52E8] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#7D65F0] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >${state.running ? `${progressWidth}%` : isAndroid ? 'Paste & Go' : 'Paste & Save'}</button>
                  </div>
                </div>
              </div>
            `
            : ''
        }
      </div>
    </div>
  `;
}
