import { escapeHtml, sanitizeSafeHref, SiteConfig } from '../currency';
import { AndroidReleaseInfo, formatShortSha256 } from '../releases';

export interface AndroidSectionParams {
  config: SiteConfig;
  android: AndroidReleaseInfo;
  windowsDownloadHref: string;
}

function renderDownloadIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M8 2.5V10.25M8 10.25L5 7.25M8 10.25L11 7.25M3 13H13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

export function renderAndroidGlyph(size = 16): string {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M7.5 10.5C7.5 8.01472 9.51472 6 12 6C14.4853 6 16.5 8.01472 16.5 10.5V11.5H7.5V10.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="M9 6.6L7.5 4.2M15 6.6L16.5 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
      <rect x="7.5" y="11.5" width="9" height="7.5" rx="1.75" stroke="currentColor" stroke-width="1.7"/>
      <path d="M4.75 12V16.5M19.25 12V16.5M10 19V21M14 19V21" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    </svg>
  `;
}

export function renderWindowsGlyph(size = 15): string {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M1.75 3.1L7.25 2.3V7.55H1.75V3.1ZM8.25 2.15L14.25 1.25V7.55H8.25V2.15ZM1.75 8.55H7.25V13.75L1.75 12.95V8.55ZM8.25 8.55H14.25V14.75L8.25 13.9V8.55Z" fill="currentColor"/>
    </svg>
  `;
}

export function renderAndroidSection({
  config,
  android,
  windowsDownloadHref,
}: AndroidSectionParams): string {
  const safeApkHref = sanitizeSafeHref(android.downloadUrl) || '#download';
  const shortSha = formatShortSha256(android.apkSha256);

  return `
    <section
      id="android"
      class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-6xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-24"
    >
      <div class="flex flex-col justify-between gap-4 md:flex-row md:items-end" data-reveal>
        <div class="max-w-2xl">
          <div class="font-mono text-xs tracking-wide text-[#9A89F4]">03. DIRECT DOWNLOADS</div>
          <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
            Download natively for Windows &amp; Android.
          </h2>
          <p class="mt-2.5 text-sm leading-relaxed text-[#B0B8CC] sm:mt-3 sm:text-base">
            Install the native Android APK on any Android 8.0+ phone or tablet, or grab the signed Windows 10/11 installer — one activation key works seamlessly across both platforms.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-[#949EB6] tabular-nums">
          <span>${escapeHtml(android.version)}</span>
          <span aria-hidden="true" class="text-white/25">·</span>
          <span>${escapeHtml(android.minAndroid)}</span>
          <span aria-hidden="true" class="text-white/25">·</span>
          <span>SHA-256 verified APK</span>
        </div>
      </div>

      <div class="mt-8 grid gap-5 sm:mt-10 lg:grid-cols-12 lg:items-stretch">
        <!-- Main Android Feature Parity Showcase -->
        <article
          class="hairline-panel-featured spotlight-card lg:col-span-7 flex flex-col justify-between rounded-2xl p-5 sm:p-8"
          data-reveal
          style="--reveal-delay: 50ms;"
        >
          <div>
            <div class="flex flex-col gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <h3 class="font-display text-xl font-semibold tracking-tight text-white sm:text-2xl">
                  ${escapeHtml(config.brandName)} for Android
                </h3>
                <p class="mt-1 font-mono text-xs text-[#B0B8CC] tabular-nums">
                  ${escapeHtml(android.version)} · ${escapeHtml(android.abiLabel)}
                </p>
              </div>
              <a
                href="${escapeHtml(safeApkHref)}"
                download="${escapeHtml(android.filename)}"
                data-testid="android-section-download-link"
                class="btn-lift inline-flex min-h-[44px] sm:min-h-0 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#6C52E8] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#7D65F0] shadow-[0_12px_28px_-10px_rgba(108,82,232,0.7)]"
              >
                ${renderDownloadIcon()}
                <span>Download Android APK</span>
              </a>
            </div>

            <div class="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2">
              <div>
                <h4 class="text-sm font-semibold text-white">Share Sheet &amp; Auto-Download</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Tap Share inside YouTube, TikTok, Instagram, or X to send links straight into ${escapeHtml(config.brandName)}, or paste batches with auto-download on paste.
                </p>
              </div>
              <div>
                <h4 class="text-sm font-semibold text-white">Floating Quick-Paste Overlay</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Keep a compact draggable bubble floating above other apps with one-tap Paste &amp; Go, quality switcher, folder slot selector, and live progress.
                </p>
              </div>
              <div>
                <h4 class="text-sm font-semibold text-white">Built-in Player &amp; Video Trimmer</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Play saved clips with 0.5x–2x speed and loop controls in Media3 ExoPlayer, and cut exact ranges on-device with hardware-accelerated Media3 Transformer.
                </p>
              </div>
              <div>
                <h4 class="text-sm font-semibold text-white">5 Cloud-Synced Folder Slots</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Organize clips into Movies and Music folders with automatic Media Library sync, thumbnails, duration tags, and instant system sharing.
                </p>
              </div>
              <div>
                <h4 class="text-sm font-semibold text-white">Shared License &amp; Refer &amp; Earn</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Activate the same license key on Windows and Android, manage device resets in-app, or start with free referral clips encrypted in Android Keystore.
                </p>
              </div>
              <div>
                <h4 class="text-sm font-semibold text-white">Background &amp; Verified Updates</h4>
                <p class="mt-1 text-xs leading-relaxed text-[#A6B0C6]">
                  Foreground Service keeps large 4K downloads running when you switch apps, while built-in updates verify SHA-256 digests and signed manifests.
                </p>
              </div>
            </div>
          </div>

          <div class="mt-7 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-white/8 pt-4 font-mono text-[11px] text-[#949EB6] tabular-nums">
            <span>${escapeHtml(android.filename)}</span>
            <span>${
              shortSha
                ? `SHA-256 ${escapeHtml(shortSha)}`
                : 'Kotlin · Jetpack Compose · Media3'
            }</span>
          </div>
        </article>

        <!-- Direct Downloads & 3-Step APK Install Panel -->
        <aside
          class="hairline-panel spotlight-card lg:col-span-5 flex flex-col justify-between rounded-2xl p-5 sm:p-8"
          data-reveal
          style="--reveal-delay: 120ms;"
        >
          <div>
            <div class="font-mono text-xs text-[#949EB6]">DIRECT INSTALLERS</div>
            <h3 class="mt-2 font-display text-xl font-semibold tracking-tight text-white">
              Choose your platform
            </h3>

            <div class="mt-5 space-y-3">
              <div class="flex flex-col gap-3 rounded-xl border border-white/9 bg-[#0D1019] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <div class="flex items-center gap-2 text-sm font-semibold text-white">
                    ${renderAndroidGlyph(16)}
                    <span>Android APK</span>
                  </div>
                  <div class="mt-0.5 truncate font-mono text-[11px] text-[#949EB6] tabular-nums">
                    ${escapeHtml(android.version)} · ${escapeHtml(android.minAndroid)}
                  </div>
                </div>
                <a
                  href="${escapeHtml(safeApkHref)}"
                  download="${escapeHtml(android.filename)}"
                  data-testid="platform-android-download"
                  class="btn-lift inline-flex min-h-[42px] sm:min-h-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#8C77F7]/50 bg-[#6C52E8]/20 px-3.5 py-2 text-xs font-semibold text-[#EAE7FF] hover:bg-[#6C52E8]/32"
                >
                  ${renderDownloadIcon()}
                  <span>Download APK</span>
                </a>
              </div>

              <div class="flex flex-col gap-3 rounded-xl border border-white/9 bg-[#0D1019] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <div class="flex items-center gap-2 text-sm font-semibold text-white">
                    ${renderWindowsGlyph(14)}
                    <span>Windows Desktop</span>
                  </div>
                  <div class="mt-0.5 truncate font-mono text-[11px] text-[#949EB6] tabular-nums">
                    ${escapeHtml(config.releaseVersion)} · Win 10/11 (64-bit)
                  </div>
                </div>
                <a
                  href="${escapeHtml(windowsDownloadHref)}"
                  data-testid="platform-windows-download"
                  class="btn-lift inline-flex min-h-[42px] sm:min-h-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/14 bg-white/6 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/12"
                >
                  ${renderDownloadIcon()}
                  <span>Download .exe</span>
                </a>
              </div>
            </div>

            <div class="mt-6 border-t border-white/8 pt-5">
              <div class="font-mono text-xs text-[#949EB6]">ANDROID INSTALL GUIDE</div>
              <ol class="mt-3 space-y-2.5 text-xs leading-relaxed text-[#B0B8CC]">
                <li class="flex gap-2.5">
                  <span class="font-mono text-[#9A89F4] shrink-0">01.</span>
                  <span>Tap <strong class="font-medium text-white">Download Android APK</strong> above to save <span class="font-mono text-[#DCE2F4]">${escapeHtml(android.filename)}</span> to your device.</span>
                </li>
                <li class="flex gap-2.5">
                  <span class="font-mono text-[#9A89F4] shrink-0">02.</span>
                  <span>Open the APK file from your browser downloads and allow <strong class="font-medium text-white">Install unknown apps</strong> once when prompted by Android.</span>
                </li>
                <li class="flex gap-2.5">
                  <span class="font-mono text-[#9A89F4] shrink-0">03.</span>
                  <span>Sign in with your license key or start with free referral clips, and optionally enable the Floating Overlay permission.</span>
                </li>
              </ol>
            </div>
          </div>

          <p class="mt-6 border-t border-white/8 pt-4 text-xs leading-relaxed text-[#949EB6]">
            Same key on PC &amp; phone: multi-device plans let you register any combination of Windows PCs and Android devices up to your device limit.
          </p>
        </aside>
      </div>
    </section>
  `;
}
