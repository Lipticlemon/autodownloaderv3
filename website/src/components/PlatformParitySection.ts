import { escapeHtml } from '../currency';
import { renderAndroidGlyph, renderWindowsGlyph } from './AndroidSection';

interface ParityRow {
  capability: string;
  windows: string;
  android: string;
}

const PARITY_ROWS: ParityRow[] = [
  {
    capability: 'Download engine & formats',
    windows: '4K/1080p MP4, 320 kbps MP3, full playlists, Editor-Ready H.264',
    android: '4K/1080p MP4, 320 kbps MP3, full playlists, Editor-Ready H.264',
  },
  {
    capability: 'Quick-paste workflow',
    windows: 'Pinned always-on-top Floating Quick-Paste window + drag-and-drop',
    android: 'System Share Sheet + draggable Floating Quick-Paste overlay & bubble',
  },
  {
    capability: 'Built-in player & trimmer',
    windows: 'Instant video player, timestamp range trim, Replace or Save as Copy',
    android: 'Media3 ExoPlayer (0.5x–2x, loop) + hardware Media3 Transformer trim',
  },
  {
    capability: 'Folder slots & library',
    windows: '5 cloud-synced folder slots, searchable Media Library & thumbnails',
    android: '5 cloud-synced Movies/Music slots, Media Library & system share',
  },
  {
    capability: 'Licensing & free clips',
    windows: 'Shared license key, Refer & Earn starter clips, in-app device reset',
    android: 'Same license key across PC & phone, Refer & Earn, in-app reset',
  },
  {
    capability: 'Security & updates',
    windows: 'AES-256-GCM encrypted vault, Ed25519 signatures, auto-cleanup',
    android: 'Android Keystore encryption, SHA-256 & Ed25519 verified updates',
  },
];

function renderParityCheck(): string {
  return `
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="mt-0.5 shrink-0 text-[#34D399]">
      <path d="M3.25 8.5L6.5 11.75L12.75 4.75" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderShieldIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0 text-[#9A89F4]">
      <path d="M12 3L4.5 6.25V11.75C4.5 16.55 7.7 20.65 12 22C16.3 20.65 19.5 16.55 19.5 11.75V6.25L12 3Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
      <path d="M9 12.25L11 14.25L15.25 10" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderLockIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0 text-[#9A89F4]">
      <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.65"/>
      <path d="M8 11V7.75C8 5.55 9.8 3.75 12 3.75C14.2 3.75 16 5.55 16 7.75V11" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
    </svg>
  `;
}

function renderCpuIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0 text-[#9A89F4]">
      <rect x="7" y="7" width="10" height="10" rx="1.5" stroke="currentColor" stroke-width="1.65"/>
      <path d="M9.5 3V7M14.5 3V7M9.5 17V21M14.5 17V21M3 9.5H7M3 14.5H7M17 9.5H21M17 14.5H21" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
    </svg>
  `;
}

function renderEyeOffIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0 text-[#9A89F4]">
      <path d="M3.5 3.5L20.5 20.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
      <path d="M10.6 6.2C11.05 6.07 11.52 6 12 6C16.5 6 19.75 9.5 21 12C20.42 13.15 19.55 14.37 18.42 15.4M14.12 14.12C13.56 14.68 12.82 15 12 15C10.34 15 9 13.66 9 12C9 11.18 9.32 10.44 9.88 9.88M6.6 8.6C5.1 9.65 3.85 11.1 3 12C4.25 14.5 7.5 18 12 18C13.45 18 14.78 17.64 15.95 17.02" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

export function renderPlatformParitySection(
  windowsVersion: string,
  androidVersion: string
): string {
  return `
    <section
      id="parity"
      class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-6xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-24"
    >
      <div class="flex flex-col justify-between gap-4 md:flex-row md:items-end" data-reveal>
        <div class="max-w-2xl">
          <div class="font-mono text-xs tracking-wide text-[#9A89F4]">02. CROSS-PLATFORM PARITY</div>
          <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
            One workflow, rebuilt natively for desktop and mobile.
          </h2>
          <p class="mt-2.5 text-sm leading-relaxed text-[#B0B8CC] sm:mt-3 sm:text-base">
            Start a queue on your Windows workstation or share a clip straight from your Android phone — both apps share the same formats, folder slots, dark &amp; light themes, and activation key.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#949EB6] tabular-nums">
          <span>Windows ${escapeHtml(windowsVersion)}</span>
          <span aria-hidden="true" class="text-white/25">·</span>
          <span>Android ${escapeHtml(androidVersion)}</span>
        </div>
      </div>

      <!-- Responsive Parity Matrix -->
      <div
        class="hairline-panel spotlight-card mt-8 overflow-hidden rounded-2xl sm:mt-10"
        data-reveal
        style="--reveal-delay: 80ms;"
      >
        <div class="hidden md:grid md:grid-cols-[1.05fr_1.35fr_1.35fr] border-b border-white/8 bg-[#121624]/90 px-6 py-4 text-xs font-semibold text-[#D8DFF0]">
          <div class="font-mono text-[#949EB6]">CAPABILITY</div>
          <div class="flex items-center gap-2">
            ${renderWindowsGlyph(13)}
            <span>Windows Desktop (Tauri + Rust)</span>
          </div>
          <div class="flex items-center gap-2">
            ${renderAndroidGlyph(15)}
            <span>Android App (Kotlin + Compose)</span>
          </div>
        </div>

        <div class="divide-y divide-white/8">
          ${PARITY_ROWS.map(
            (row) => `
              <div class="grid gap-3 px-4 py-4 sm:px-6 sm:py-4.5 md:grid-cols-[1.05fr_1.35fr_1.35fr] md:items-start md:gap-5 transition-colors hover:bg-white/[0.02]">
                <div class="text-sm font-semibold text-white">
                  ${escapeHtml(row.capability)}
                </div>
                <div class="flex items-start gap-2 text-xs sm:text-[13px] leading-relaxed text-[#B0B8CC]">
                  ${renderParityCheck()}
                  <div>
                    <span class="md:hidden font-mono text-[11px] text-[#9A89F4] mr-1.5">Windows:</span>
                    <span>${escapeHtml(row.windows)}</span>
                  </div>
                </div>
                <div class="flex items-start gap-2 text-xs sm:text-[13px] leading-relaxed text-[#B0B8CC]">
                  ${renderParityCheck()}
                  <div>
                    <span class="md:hidden font-mono text-[11px] text-[#9A89F4] mr-1.5">Android:</span>
                    <span>${escapeHtml(row.android)}</span>
                  </div>
                </div>
              </div>
            `
          ).join('')}
        </div>
      </div>

      <!-- Verified Engineering & Privacy Architecture Strip -->
      <div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="trust-architecture-strip">
        <div class="hairline-panel spotlight-card rounded-xl p-5" data-reveal style="--reveal-delay: 40ms;">
          <div class="flex items-center gap-2.5 text-sm font-semibold text-white">
            ${renderShieldIcon()}
            <span>Signed Releases</span>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-[#9FA9C0]">
            Ed25519 manifest verification and SHA-256 package digests guard every desktop and Android update.
          </p>
        </div>

        <div class="hairline-panel spotlight-card rounded-xl p-5" data-reveal style="--reveal-delay: 95ms;">
          <div class="flex items-center gap-2.5 text-sm font-semibold text-white">
            ${renderLockIcon()}
            <span>Hardware-Backed Vault</span>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-[#9FA9C0]">
            Licenses and runtime policies stay protected via AES-256-GCM on Windows and Android Keystore on mobile.
          </p>
        </div>

        <div class="hairline-panel spotlight-card rounded-xl p-5" data-reveal style="--reveal-delay: 150ms;">
          <div class="flex items-center gap-2.5 text-sm font-semibold text-white">
            ${renderCpuIcon()}
            <span>100% Local Processing</span>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-[#9FA9C0]">
            Video muxing, MP3 conversion, and frame-accurate trimming run natively on your device — never uploaded to third-party servers.
          </p>
        </div>

        <div class="hairline-panel spotlight-card rounded-xl p-5" data-reveal style="--reveal-delay: 205ms;">
          <div class="flex items-center gap-2.5 text-sm font-semibold text-white">
            ${renderEyeOffIcon()}
            <span>Zero Ads or Popups</span>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-[#9FA9C0]">
            No browser extensions, fake download buttons, or ad redirects — just clean native desktop and mobile software.
          </p>
        </div>
      </div>
    </section>
  `;
}
