import {
  convertPrice,
  countryDisplayName,
  CURRENCY_CATALOG,
  currencyDisplayName,
  DEFAULT_REFERRAL_CONFIG,
  DEFAULT_SITE_CONFIG,
  escapeHtml,
  FALLBACK_USD_RATES,
  formatDeviceLimit,
  formatLocalPrice,
  formatPlanDuration,
  PricingPlan,
  rebaseRates,
  ReferralPublicConfig,
  sanitizeSafeHref,
  SiteConfig,
  VisitorCurrencyState,
} from './currency';
import { resolveResellerPortalHref } from './domains';
import {
  AndroidReleaseInfo,
  DEFAULT_ANDROID_RELEASE,
  detectVisitorPlatform,
  VisitorPlatform,
} from './releases';
import { loadSyncedSiteData } from './siteSync';
import { initPageMotion, MotionHandle } from './motion';
import {
  adjustTrimWindow,
  advanceShowcaseDownload,
  applyTrimExport,
  createInitialShowcaseState,
  cyclePlaybackSpeed,
  selectShowcaseLayout,
  selectShowcasePreset,
  selectShowcaseScreen,
  setShowcaseFolderSlot,
  ShowcaseLayout,
  ShowcasePresetId,
  ShowcaseScreen,
  ShowcaseState,
  startShowcaseDownload,
  toggleEditorReadyH264,
  toggleShowcaseTheme,
} from './showcaseState';
import {
  renderAndroidGlyph,
  renderAndroidSection,
  renderWindowsGlyph,
} from './components/AndroidSection';
import { renderAppPreviewStage } from './components/AppPreviewStage';
import { renderOrderModalContent } from './components/OrderModal';
import { renderPlatformParitySection } from './components/PlatformParitySection';

interface AppState {
  config: SiteConfig;
  android: AndroidReleaseInfo;
  visitorPlatform: VisitorPlatform;
  referral: ReferralPublicConfig;
  visitor: VisitorCurrencyState;
  selectedCurrency: string;
  userOverrodeCurrency: boolean;
  syncComplete: boolean;
  preview: ShowcaseState;
  selectedPlanId: string | null;
}

const initialVisitorPlatform: VisitorPlatform =
  typeof navigator !== 'undefined' ? detectVisitorPlatform(navigator.userAgent) : 'other';

const state: AppState = {
  config: DEFAULT_SITE_CONFIG,
  android: { ...DEFAULT_ANDROID_RELEASE },
  visitorPlatform: initialVisitorPlatform,
  referral: { ...DEFAULT_REFERRAL_CONFIG },
  visitor: {
    country: 'US',
    currency: 'USD',
    rateSource: 'fallback',
    detectedBy: 'default',
    rates: rebaseRates(DEFAULT_SITE_CONFIG.baseCurrency, FALLBACK_USD_RATES),
  },
  selectedCurrency: DEFAULT_SITE_CONFIG.baseCurrency,
  userOverrodeCurrency: false,
  syncComplete: false,
  preview: createInitialShowcaseState(initialVisitorPlatform),
  selectedPlanId: null,
};

let previewTimer: number | null = null;
let globalListenersBound = false;
let motionHandle: MotionHandle | null = null;
let lastDialogTrigger: HTMLElement | null = null;
const root = document.getElementById('app');

function stopPreviewTimer(): void {
  if (previewTimer !== null) {
    window.clearInterval(previewTimer);
    previewTimer = null;
  }
}

function updateDocumentMeta(config: SiteConfig): void {
  document.title = `${config.brandName} — ${config.tagline}`;
}

function renderBrandMark(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#6C52E8" fill-opacity="0.2" stroke="#8C77F7" stroke-width="1.5"/>
      <path d="M12 7V14.5M12 14.5L8.75 11.25M12 14.5L15.25 11.25" stroke="#F5F7FA" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M7.5 17.25H16.5" stroke="#A899FF" stroke-width="1.75" stroke-linecap="round"/>
    </svg>
  `;
}

function renderCheckIcon(): string {
  return `
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="mt-0.5 shrink-0 text-[#9A89F4]">
      <path d="M3.5 8.25L6.5 11.25L12.75 4.75" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderDownloadIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M8 2.5V10.25M8 10.25L5 7.25M8 10.25L11 7.25M3 13H13" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderMenuIcon(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" class="shrink-0">
      <path d="M3.5 6H16.5M3.5 10H16.5M3.5 14H16.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    </svg>
  `;
}

function renderPricingCards(): string {
  const { config, selectedCurrency, visitor } = state;
  const base = config.baseCurrency.toUpperCase();
  const target = selectedCurrency.toUpperCase();

  return config.plans
    .map((plan, index) => {
      const converted = convertPrice(plan.price, base, target, visitor.rates);
      const formattedLocal = formatLocalPrice(converted, target);
      const formattedBase = formatLocalPrice(plan.price, base);
      const showBaseRef = target !== base;
      const directHref = sanitizeSafeHref(plan.ctaUrl) || sanitizeSafeHref(config.purchaseUrl);
      const durationLabel = formatPlanDuration(plan.days);
      const devicesLabel = formatDeviceLimit(plan.maxDevices);

      return `
        <article
          data-plan-card="${escapeHtml(plan.id)}"
          data-reveal
          style="--reveal-delay: ${index * 65}ms;"
          class="${
            plan.popular ? 'hairline-panel-featured' : 'hairline-panel'
          } spotlight-card flex flex-col justify-between rounded-2xl p-5 sm:p-7"
        >
          <div>
            <div class="flex items-baseline justify-between gap-3">
              <h3 class="font-display text-xl font-semibold tracking-tight text-white">
                ${escapeHtml(plan.name)}
              </h3>
              ${
                plan.popular
                  ? '<span class="shrink-0 text-xs font-semibold tracking-wide text-[#A899FF]">Most popular</span>'
                  : ''
              }
            </div>
            <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC]">
              ${escapeHtml(plan.tagline)}
            </p>

            <div class="mt-5 border-t border-white/8 pt-5 sm:mt-6 sm:pt-6">
              <div class="flex items-baseline gap-2.5">
                <span
                  class="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white tabular-nums"
                  data-testid="plan-price-${escapeHtml(plan.id)}"
                >
                  ${escapeHtml(formattedLocal)}
                </span>
                <span class="font-mono text-xs text-[#949EB6]">${escapeHtml(target)}</span>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#B0B8CC] tabular-nums">
                <span>${escapeHtml(durationLabel)}</span>
                <span aria-hidden="true" class="text-white/25">·</span>
                <span>${escapeHtml(devicesLabel)}</span>
                ${
                  showBaseRef
                    ? `<span aria-hidden="true" class="text-white/25">·</span>
                       <span class="font-mono text-[#949EB6]">≈ ${escapeHtml(formattedBase)} ${escapeHtml(base)}</span>`
                    : ''
                }
              </div>
            </div>

            <ul class="mt-5 space-y-2.5 text-sm text-[#D2D9EA] sm:mt-6">
              ${plan.features
                .map(
                  (feature) => `
                    <li class="flex items-start gap-2.5">
                      ${renderCheckIcon()}
                      <span>${escapeHtml(feature)}</span>
                    </li>
                  `
                )
                .join('')}
            </ul>
          </div>

          <div class="mt-7 pt-2 sm:mt-8">
            ${
              directHref
                ? `<a
                    href="${escapeHtml(directHref)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn-lift inline-flex min-h-[48px] sm:min-h-0 w-full items-center justify-center rounded-lg px-4 py-3 sm:py-2.5 text-sm font-semibold ${
                      plan.popular
                        ? 'bg-[#6C52E8] text-white hover:bg-[#7D65F0]'
                        : 'border border-white/14 bg-white/6 text-white hover:bg-white/12'
                    }"
                  >
                    ${escapeHtml(plan.ctaLabel)}
                  </a>`
                : `<button
                    type="button"
                    data-select-plan="${escapeHtml(plan.id)}"
                    class="btn-lift inline-flex min-h-[48px] sm:min-h-0 w-full items-center justify-center rounded-lg px-4 py-3 sm:py-2.5 text-sm font-semibold cursor-pointer ${
                      plan.popular
                        ? 'bg-[#6C52E8] text-white hover:bg-[#7D65F0]'
                        : 'border border-white/14 bg-white/6 text-white hover:bg-white/12'
                    }"
                  >
                    ${escapeHtml(plan.ctaLabel)}
                  </button>`
            }
          </div>
        </article>
      `;
    })
    .join('');
}

function renderPricingSection(): string {
  const { visitor, selectedCurrency, userOverrodeCurrency, config } = state;
  const countryName = countryDisplayName(visitor.country);
  const locationContext = userOverrodeCurrency
    ? `Showing prices in ${currencyDisplayName(selectedCurrency)}`
    : `Converted automatically for ${countryName} (${selectedCurrency})`;

  const gridColsClass =
    config.plans.length === 1
      ? 'md:grid-cols-1 max-w-md'
      : config.plans.length === 2
        ? 'md:grid-cols-2 max-w-4xl'
        : 'lg:grid-cols-3';

  return `
    <section id="pricing" class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-6xl px-4 py-14 sm:px-8 sm:py-24">
      <div class="flex flex-col justify-between gap-5 md:flex-row md:items-end md:gap-6" data-reveal>
        <div class="max-w-2xl">
          <div class="font-mono text-xs tracking-wide text-[#9A89F4]">05. PRICING</div>
          <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
            Simple licenses in your local currency.
          </h2>
          <p class="mt-2.5 text-sm leading-relaxed text-[#B0B8CC] sm:mt-3 sm:text-base" data-testid="currency-status">
            ${escapeHtml(locationContext)}. One activation key works on both Windows and Android — no recurring subscriptions unless you renew.
          </p>
        </div>

        <div class="flex w-full items-center gap-3 sm:w-auto md:self-auto">
          <label for="currency-selector" class="shrink-0 text-xs font-medium text-[#B0B8CC]">
            Currency
          </label>
          <select
            id="currency-selector"
            aria-label="Display currency"
            class="min-h-[44px] w-full sm:w-auto sm:min-h-0 cursor-pointer rounded-lg border border-white/14 bg-[#121623] px-3.5 py-2.5 sm:px-3 sm:py-2 font-mono text-base sm:text-xs text-[#F5F7FA] focus:border-[#8C77F7] focus:outline-none"
          >
            ${CURRENCY_CATALOG.map(
              (item) => `
                <option value="${item.code}" ${
                  item.code === selectedCurrency ? 'selected' : ''
                }>
                  ${item.code} — ${escapeHtml(item.name)}
                </option>
              `
            ).join('')}
          </select>
        </div>
      </div>

      <div class="mt-8 grid gap-5 sm:mt-10 sm:gap-6 ${gridColsClass}" data-testid="pricing-grid">
        ${renderPricingCards()}
      </div>

      <p class="mt-6 text-xs leading-relaxed text-[#949EB6] sm:mt-8">
        Exchange rates update automatically based on your region. Need to move your license to a new Windows PC or Android phone later? Open License Details inside ${escapeHtml(config.brandName)} to send a device reset request directly to support.
      </p>
    </section>
  `;
}

function renderPage(): void {
  if (!root) return;
  const { config, android, referral, visitorPlatform } = state;
  const safeDownloadHref = sanitizeSafeHref(config.downloadUrl) || '#pricing';
  const safeAndroidHref = sanitizeSafeHref(android.downloadUrl) || '#android';
  const isAndroidVisitor = visitorPlatform === 'android';
  const headerPrimaryHref = isAndroidVisitor ? safeAndroidHref : safeDownloadHref;
  const headerPrimaryLabel = isAndroidVisitor ? 'Download for Android' : config.downloadLabel;
  const starterLabel = `${referral.starterClips} free starter ${referral.starterClips === 1 ? 'clip' : 'clips'}`;
  const referrerLabel = `+${referral.referrerRewardClips} bonus ${referral.referrerRewardClips === 1 ? 'clip' : 'clips'}`;
  const refereeLabel = `+${referral.refereeRewardClips} ${referral.refereeRewardClips === 1 ? 'clip' : 'clips'}`;

  root.innerHTML = `
    <div class="min-h-screen flex flex-col">
      <!-- Strict 3-Zone Top Bar + Compact Mobile Drawer + Scroll Progress Hairline -->
      <header class="sticky top-0 z-40 border-b border-white/8 bg-[#090A0F]/88 backdrop-blur-md">
        <div class="mx-auto flex h-14 sm:h-16 max-w-6xl items-center justify-between gap-4 sm:gap-8 px-4 sm:px-8">
          <a href="#" class="flex min-w-0 items-center gap-2.5 whitespace-nowrap shrink-0 font-display text-base font-semibold tracking-tight text-white">
            ${renderBrandMark()}
            <span class="truncate">${escapeHtml(config.brandName)}</span>
          </a>

          <nav aria-label="Primary navigation" class="hidden md:flex items-center gap-7 text-sm font-medium text-[#B0B8CC]">
            <a href="#features" class="nav-link-underline whitespace-nowrap shrink-0 hover:text-white">Features</a>
            <a href="#parity" class="nav-link-underline whitespace-nowrap shrink-0 hover:text-white">Platforms</a>
            <a href="#android" class="nav-link-underline whitespace-nowrap shrink-0 hover:text-white">Downloads</a>
            <a href="#pricing" class="nav-link-underline whitespace-nowrap shrink-0 hover:text-white">Pricing</a>
            <a href="#faq" class="nav-link-underline whitespace-nowrap shrink-0 hover:text-white">FAQ</a>
          </nav>

          <div class="flex shrink-0 items-center gap-2">
            <a
              href="${escapeHtml(headerPrimaryHref)}"
              ${isAndroidVisitor ? `download="${escapeHtml(android.filename)}"` : ''}
              class="btn-lift inline-flex min-h-[40px] sm:min-h-0 shrink-0 items-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-lg bg-[#6C52E8] px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#7D65F0]"
            >
              ${renderDownloadIcon()}
              <span class="sm:hidden">Download</span>
              <span class="hidden sm:inline">${escapeHtml(headerPrimaryLabel)}</span>
            </a>
            <button
              id="mobile-menu-toggle"
              type="button"
              aria-label="Open navigation menu"
              aria-expanded="false"
              aria-controls="mobile-nav-drawer"
              class="inline-flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/12 bg-white/[0.04] text-[#D4DCF0] hover:border-white/24 hover:text-white cursor-pointer"
            >
              ${renderMenuIcon()}
            </button>
          </div>
        </div>

        <div class="scroll-progress-track" aria-hidden="true">
          <div id="scroll-progress-bar" class="scroll-progress-bar"></div>
        </div>

        <nav
          id="mobile-nav-drawer"
          aria-label="Mobile navigation"
          hidden
          class="md:hidden border-t border-white/8 bg-[#0D1019]/98 px-4 pt-2 pb-4 backdrop-blur-xl"
        >
          <div class="flex flex-col divide-y divide-white/6">
            <a href="#features" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>Features</span>
              <span class="font-mono text-xs text-[#949EB6]">01</span>
            </a>
            <a href="#parity" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>Windows &amp; Android Parity</span>
              <span class="font-mono text-xs text-[#949EB6]">02</span>
            </a>
            <a href="#android" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>Direct Downloads</span>
              <span class="font-mono text-xs text-[#949EB6]">03</span>
            </a>
            <a href="#workflow" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>Workflow</span>
              <span class="font-mono text-xs text-[#949EB6]">04</span>
            </a>
            <a href="#pricing" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>Pricing</span>
              <span class="font-mono text-xs text-[#949EB6]">05</span>
            </a>
            <a href="#faq" data-mobile-nav-link class="flex min-h-[48px] items-center justify-between text-base font-medium text-[#E4E8F5] hover:text-white">
              <span>FAQ</span>
              <span class="font-mono text-xs text-[#949EB6]">06</span>
            </a>
          </div>
        </nav>
      </header>

      <main class="flex-1">
        <!-- Hero Section + Live Dual Windows & Android UI Showcase -->
        <section id="download" class="mx-auto max-w-6xl px-4 pt-6 pb-14 sm:px-8 sm:pt-9 sm:pb-20 md:pt-10 md:pb-24">
          <div class="mx-auto max-w-3xl text-center">
            <p class="font-mono text-xs tracking-wide text-[#A293FB]" data-reveal style="--reveal-delay: 0ms;">
              ${escapeHtml(config.releaseVersion)} · Native Windows Desktop &amp; Android Mobile
            </p>
            <h1
              data-testid="hero-title"
              data-reveal
              style="--reveal-delay: 60ms;"
              class="mt-3 font-display text-[2rem] leading-[1.08] font-semibold tracking-[-0.03em] text-white sm:mt-3.5 sm:text-5xl md:text-[3.5rem] md:leading-[1.05]"
            >
              ${escapeHtml(config.heroTitle)}
            </h1>
            <p
              data-testid="hero-subtitle"
              data-reveal
              style="--reveal-delay: 120ms;"
              class="mx-auto mt-3.5 max-w-2xl text-[15px] leading-relaxed text-[#B0B8CC] sm:mt-4 sm:text-lg"
            >
              ${escapeHtml(config.heroSubtitle)}
            </p>

            <div
              class="mt-6 flex flex-col items-stretch justify-center gap-3 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5"
              data-reveal
              style="--reveal-delay: 170ms;"
            >
              <a
                href="${escapeHtml(isAndroidVisitor ? safeAndroidHref : safeDownloadHref)}"
                ${isAndroidVisitor ? `download="${escapeHtml(android.filename)}"` : ''}
                data-testid="${isAndroidVisitor ? 'hero-android-download-link' : 'hero-download-link'}"
                data-magnetic="true"
                class="btn-lift inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2.5 whitespace-nowrap rounded-lg bg-[#6C52E8] px-6 py-3 text-sm font-semibold text-white hover:bg-[#7D65F0] shadow-[0_16px_38px_-12px_rgba(108,82,232,0.78)]"
              >
                ${isAndroidVisitor ? renderAndroidGlyph(16) : renderWindowsGlyph(14)}
                <span>${escapeHtml(isAndroidVisitor ? 'Download for Android (APK)' : config.downloadLabel)}</span>
              </a>
              <a
                href="${escapeHtml(isAndroidVisitor ? safeDownloadHref : safeAndroidHref)}"
                ${!isAndroidVisitor ? `download="${escapeHtml(android.filename)}"` : ''}
                data-testid="${isAndroidVisitor ? 'hero-download-link' : 'hero-android-download-link'}"
                class="btn-lift inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2.5 whitespace-nowrap rounded-lg border border-white/14 bg-white/[0.06] px-5 py-3 text-sm font-semibold text-[#F1F4FC] hover:border-white/24 hover:bg-white/10"
              >
                ${isAndroidVisitor ? renderWindowsGlyph(14) : renderAndroidGlyph(16)}
                <span>${escapeHtml(isAndroidVisitor ? config.downloadLabel : 'Download for Android (APK)')}</span>
              </a>
              <a
                href="#pricing"
                class="inline-flex min-h-[44px] sm:min-h-[48px] w-full sm:w-auto items-center justify-center whitespace-nowrap rounded-lg px-3.5 py-2.5 text-sm font-medium text-[#BDC6DC] hover:text-white"
              >
                View pricing
              </a>
            </div>

            <p class="mt-4 text-xs leading-relaxed text-[#949EB6]" data-testid="support-note" data-reveal style="--reveal-delay: 210ms;">
              ${escapeHtml(config.supportNote)}
            </p>
          </div>

          <div id="preview-stage-mount" class="mt-8 sm:mt-10 md:mt-12" data-reveal style="--reveal-delay: 240ms;">
            ${renderAppPreviewStage(state.preview, config.releaseVersion, android.version)}
          </div>
        </section>

        <!-- Bento Capabilities Section -->
        <section id="features" class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-6xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-24">
          <div class="max-w-2xl" data-reveal>
            <div class="font-mono text-xs tracking-wide text-[#9A89F4]">01. CAPABILITIES</div>
            <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
              Built like a native utility, not a crowded browser converter.
            </h2>
            <p class="mt-2.5 text-sm leading-relaxed text-[#B0B8CC] sm:mt-3 sm:text-base">
              Everything runs natively on Windows and Android — no browser extensions, pop-up ads, or terminal commands.
            </p>
          </div>

          <div class="mt-8 grid gap-4 sm:mt-10 sm:gap-5 md:grid-cols-12">
            <!-- Feature 01 (Wide with visual) -->
            <article
              class="hairline-panel spotlight-card md:col-span-7 overflow-hidden rounded-2xl flex flex-col justify-between"
              data-reveal
              style="--reveal-delay: 40ms;"
            >
              <div class="p-5 sm:p-8">
                <div class="font-mono text-xs text-[#949EB6]">01. TRIMMING &amp; EDITOR-READY H.264</div>
                <h3 class="mt-2.5 font-display text-xl font-semibold tracking-tight text-white sm:mt-3 sm:text-2xl">
                  Trim exact timestamps and export CapCut-ready MP4s
                </h3>
                <p class="mt-2 max-w-xl text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                  Pull full-resolution 4K/1080p MP4 or 320 kbps MP3, cut exact start-to-end clip ranges before saving, and toggle Editor-Ready H.264 so files open cleanly in CapCut, Premiere Pro, and DaVinci Resolve.
                </p>
              </div>
              <div class="relative h-44 sm:h-56 w-full overflow-hidden border-t border-white/8 media-visual-fallback">
                <img
                  src="/images/bento-media.jpg"
                  alt="Abstract dark glass video frames and audio waveform strips representing crisp media conversion"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover opacity-90 transition-transform duration-500"
                  onerror="this.style.display='none'"
                />
                <div
                  class="pointer-events-none absolute inset-0"
                  style="background: linear-gradient(180deg, rgba(17,19,28,0.18) 0%, rgba(17,19,28,0.82) 100%);"
                ></div>
                <div class="absolute bottom-3 left-4 right-4 sm:bottom-4 sm:left-6 sm:right-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] sm:text-xs text-[#E4E9F7]">
                  <span>H.264 MP4 · Timestamp Trim · 320k MP3</span>
                  <span class="text-[#B8C1D6]">CapCut &amp; Premiere ready</span>
                </div>
              </div>
            </article>

            <!-- Feature 02 (Compact) -->
            <article
              class="hairline-panel spotlight-card md:col-span-5 rounded-2xl p-5 sm:p-8 flex flex-col justify-between"
              data-reveal
              style="--reveal-delay: 100ms;"
            >
              <div>
                <div class="font-mono text-xs text-[#949EB6]">02. FLOATING MODE &amp; BATCH QUEUE</div>
                <h3 class="mt-2.5 font-display text-xl font-semibold tracking-tight text-white sm:mt-3 sm:text-2xl">
                  Paste directly into an always-on-top overlay
                </h3>
                <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                  Pin the compact Floating Quick-Paste window on Windows or float the draggable bubble on Android over YouTube, TikTok, Instagram, or X — or queue full playlists into five synced folder slots.
                </p>
              </div>
              <div class="mt-6 space-y-2.5 border-t border-white/8 pt-4 font-mono text-xs sm:mt-8 sm:pt-5">
                <div class="flex min-w-0 items-center justify-between gap-3 text-[#E6EBF7]">
                  <span class="min-w-0 truncate">Floating Mode · PC &amp; Android</span>
                  <span class="shrink-0 text-[#A899FF]">Paste &amp; Save</span>
                </div>
                <div class="flex min-w-0 items-center justify-between gap-3 text-[#9FA9C0]">
                  <span class="min-w-0 truncate">01 · Client Clips · Cloud synced</span>
                  <span class="shrink-0">Queued (3)</span>
                </div>
                <div class="flex min-w-0 items-center justify-between gap-3 text-[#9FA9C0]">
                  <span class="min-w-0 truncate">02 · Soundbeds · 320k MP3</span>
                  <span class="shrink-0 text-[#34D399]">Saved</span>
                </div>
              </div>
            </article>

            <!-- Feature 03 (Compact) -->
            <article
              class="hairline-panel spotlight-card md:col-span-5 rounded-2xl p-5 sm:p-8 flex flex-col justify-between"
              data-reveal
              style="--reveal-delay: 150ms;"
            >
              <div>
                <div class="font-mono text-xs text-[#949EB6]">03. VERIFIED AUTO-UPDATES</div>
                <h3 class="mt-2.5 font-display text-xl font-semibold tracking-tight text-white sm:mt-3 sm:text-2xl">
                  Always compatible when sites change
                </h3>
                <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                  Platforms change video formats constantly. ${escapeHtml(config.brandName)} verifies release signatures and SHA-256 package digests automatically so desktop and mobile downloads keep working smoothly.
                </p>
              </div>
              <div class="mt-6 border-t border-white/8 pt-4 font-mono text-xs text-[#B0B8CC] space-y-1.5 sm:mt-8 sm:pt-5 tabular-nums">
                <div class="flex items-center justify-between gap-3">
                  <span>Release verification</span>
                  <span class="text-[#E6EBF7]">Ed25519 + SHA-256</span>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <span>Current release</span>
                  <span class="text-[#E6EBF7]">${escapeHtml(config.releaseVersion)}</span>
                </div>
              </div>
            </article>

            <!-- Feature 04 (Wide with visual) -->
            <article
              class="hairline-panel spotlight-card md:col-span-7 overflow-hidden rounded-2xl flex flex-col justify-between"
              data-testid="referral-feature-card"
              data-reveal
              style="--reveal-delay: 200ms;"
            >
              <div class="p-5 sm:p-8">
                <div class="font-mono text-xs text-[#949EB6]">${
                  referral.enabled ? '04. REFERRAL CLIPS &amp; SHARED LICENSING' : '04. DEVICE LICENSING &amp; TRANSFERS'
                }</div>
                <h3 class="mt-2.5 font-display text-xl font-semibold tracking-tight text-white sm:mt-3 sm:text-2xl">
                  ${
                    referral.enabled
                      ? 'Earn free clips with referrals or manage your full license'
                      : 'View license details and switch devices in-app'
                  }
                </h3>
                <p class="mt-2 max-w-xl text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5" data-testid="referral-feature-copy">
                  ${
                    referral.enabled
                      ? `Start with ${escapeHtml(starterLabel)} and invite friends with your personal referral code to earn ${escapeHtml(referrerLabel)} per invite (${escapeHtml(refereeLabel)} for your friend). Ready for unlimited access? Activate one license key across Windows and Android.`
                      : 'Check your total days, days remaining, expiry time, and registered devices right inside Clip Downloader. Switching devices? Submit a reset request with your reason and get notified automatically when approved.'
                  }
                </p>
              </div>
              <div class="relative h-44 sm:h-56 w-full overflow-hidden border-t border-white/8 transfer-visual-fallback">
                <img
                  src="/images/bento-transfer.jpg"
                  alt="Minimal obsidian architectural tiles linked by an indigo light bridge illustrating seamless device license transfers"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover opacity-90"
                  onerror="this.style.display='none'"
                />
                <div
                  class="pointer-events-none absolute inset-0"
                  style="background: linear-gradient(180deg, rgba(17,19,28,0.18) 0%, rgba(17,19,28,0.82) 100%);"
                ></div>
                <div class="absolute bottom-3 left-4 right-4 sm:bottom-4 sm:left-6 sm:right-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] sm:text-xs text-[#E4E9F7]">
                  <span>${
                    referral.enabled
                      ? `${escapeHtml(starterLabel)} · ${escapeHtml(referrerLabel)} per friend`
                      : 'In-app License Details &amp; Device Reset'
                  }</span>
                  <span class="text-[#B8C1D6]">Instant status notification</span>
                </div>
              </div>
            </article>
          </div>
        </section>

        <!-- Cross-Platform Windows vs Android Parity Matrix & Trust Architecture -->
        ${renderPlatformParitySection(config.releaseVersion, android.version)}

        <!-- Direct Downloads & Android Install Guide -->
        ${renderAndroidSection({
          config,
          android,
          windowsDownloadHref: safeDownloadHref,
        })}

        <!-- 3-Step Workflow Section -->
        <section id="workflow" class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-6xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-24">
          <div class="max-w-2xl" data-reveal>
            <div class="font-mono text-xs tracking-wide text-[#9A89F4]">04. WORKFLOW</div>
            <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
              From copied link to local file in three steps.
            </h2>
          </div>

          <div class="mt-8 grid gap-6 sm:mt-10 md:grid-cols-3 md:gap-8">
            <div class="border-t border-white/14 pt-5 sm:pt-6" data-reveal style="--reveal-delay: 40ms;">
              <div class="font-mono text-xs text-[#A293FB]">01.</div>
              <h3 class="mt-2.5 font-display text-lg font-semibold text-white sm:mt-3 sm:text-xl">Install on Windows or Android</h3>
              <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                Download the signed Windows 10/11 installer or the Android 8.0+ APK and activate your license key. No Python, Node, or manual FFmpeg setup required.
              </p>
            </div>
            <div class="border-t border-white/14 pt-5 sm:pt-6" data-reveal style="--reveal-delay: 110ms;">
              <div class="font-mono text-xs text-[#A293FB]">02.</div>
              <h3 class="mt-2.5 font-display text-lg font-semibold text-white sm:mt-3 sm:text-xl">Paste or share your link</h3>
              <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                Drop any supported link or playlist — or tap Share on Android — choose your resolution or MP3 audio mode, trim ranges, and set a clean filename.
              </p>
            </div>
            <div class="border-t border-white/14 pt-5 sm:pt-6" data-reveal style="--reveal-delay: 180ms;">
              <div class="font-mono text-xs text-[#A293FB]">03.</div>
              <h3 class="mt-2.5 font-display text-lg font-semibold text-white sm:mt-3 sm:text-xl">Save directly to your folders</h3>
              <p class="mt-2 text-sm leading-relaxed text-[#B0B8CC] sm:mt-2.5">
                Track live speed and progress inside the main app or Floating Quick-Paste overlay, then play, trim, or open the saved file immediately.
              </p>
            </div>
          </div>
        </section>

        <!-- Pricing Section (Synced + Auto IP Currency) -->
        <div id="pricing-mount" class="border-t border-white/8">
          ${renderPricingSection()}
        </div>

        <!-- FAQ Section -->
        <section id="faq" class="scroll-mt-14 sm:scroll-mt-16 mx-auto max-w-4xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-24">
          <div class="max-w-2xl" data-reveal>
            <div class="font-mono text-xs tracking-wide text-[#9A89F4]">06. QUESTIONS</div>
            <h2 class="mt-2.5 font-display text-2xl font-semibold tracking-tight text-white sm:mt-3 sm:text-4xl">
              Frequently asked questions
            </h2>
          </div>

          <div class="mt-7 divide-y divide-white/8 border-y border-white/8 sm:mt-10" data-reveal style="--reveal-delay: 70ms;">
            <details class="group py-4 sm:py-5" data-testid="android-faq">
              <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                <span>How do I install Clip Downloader on Android, and does my license work on both?</span>
                <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
              </summary>
              <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                Tap Download for Android (APK) to save ${escapeHtml(android.filename)} on any Android 8.0+ device, open it, and allow &ldquo;Install unknown apps&rdquo; for your browser once. Your license key works on both Windows and Android up to your plan&rsquo;s device limit, and your five folder slots and preferences stay synced.
              </p>
            </details>

            <details class="group py-4 sm:py-5">
              <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                <span>How does automatic currency pricing work?</span>
                <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
              </summary>
              <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                When you open this page, we detect your region from your connection and convert all plan prices into your local currency using current exchange rates. You can also switch to any of the 38 supported currencies using the selector above the pricing cards.
              </p>
            </details>

            <details class="group py-4 sm:py-5">
              <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                <span>What happens if I switch to a new Windows PC or Android phone?</span>
                <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
              </summary>
              <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                Open the License button inside ${escapeHtml(config.brandName)} on Windows or Android, write a short reason in the device reset box, and submit it. Once reviewed and approved, you will receive an in-app notification and your license slots will reset for your new device.
              </p>
            </details>

            <details class="group py-4 sm:py-5">
              <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                <span>Does ${escapeHtml(config.brandName)} require terminal tools or extra installs?</span>
                <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
              </summary>
              <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                No. Everything needed to download MP4 videos, playlists, and MP3 audio is bundled inside the Windows 10/11 (64-bit) installer and the Android 8.0+ APK automatically.
              </p>
            </details>

            ${
              referral.enabled
                ? `<details class="group py-4 sm:py-5" data-testid="referral-faq">
                    <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                      <span>Can I try ${escapeHtml(config.brandName)} for free with referral clips?</span>
                      <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
                    </summary>
                    <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                      Yes. Install ${escapeHtml(config.brandName)} on Windows or Android and choose &ldquo;Use free referral clips&rdquo; on the activation screen to start with ${escapeHtml(starterLabel)}. Share your personal referral code to earn ${escapeHtml(referrerLabel)} whenever friends join (and they receive ${escapeHtml(refereeLabel)}), or activate a full license key anytime for unlimited downloads.
                    </p>
                  </details>`
                : ''
            }

            <details class="group py-4 sm:py-5">
              <summary class="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-left text-[15px] sm:text-base font-medium text-white">
                <span>How do updates work after I install?</span>
                <span class="faq-chevron shrink-0 font-mono text-lg text-[#B0B8CC] transition-transform" aria-hidden="true">+</span>
              </summary>
              <p class="faq-answer mt-2.5 pr-2 sm:mt-3 sm:pr-8 text-sm leading-relaxed text-[#B0B8CC]">
                You can check for updates directly inside both the Windows and Android apps. Releases are verified over pinned HTTPS endpoints with SHA-256 package digests and Ed25519 signatures before installation.
              </p>
            </details>
          </div>
        </section>

        <!-- Final Quiet CTA Band -->
        <section class="mx-auto max-w-6xl border-t border-white/8 px-4 py-14 sm:px-8 sm:py-20">
          <div class="hairline-panel spotlight-card flex flex-col items-start justify-between gap-5 rounded-2xl p-6 lg:flex-row lg:items-center lg:gap-6 sm:p-10" data-reveal>
            <div>
              <h2 class="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Ready for cleaner downloads on Windows &amp; Android?
              </h2>
              <p class="mt-2 text-sm text-[#B0B8CC]">
                Install ${escapeHtml(config.brandName)} ${escapeHtml(config.releaseVersion)} on desktop or mobile in under a minute.
              </p>
            </div>
            <div class="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center">
              <a
                href="${escapeHtml(safeDownloadHref)}"
                class="btn-lift inline-flex min-h-[48px] w-full sm:w-auto shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#6C52E8] px-5 py-3 text-sm font-semibold text-white hover:bg-[#7D65F0]"
              >
                ${renderWindowsGlyph(14)}
                <span>${escapeHtml(config.downloadLabel)}</span>
              </a>
              <a
                href="${escapeHtml(safeAndroidHref)}"
                download="${escapeHtml(android.filename)}"
                data-testid="footer-cta-android-link"
                class="btn-lift inline-flex min-h-[48px] w-full sm:w-auto shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/14 bg-white/[0.06] px-5 py-3 text-sm font-semibold text-[#F1F4FC] hover:bg-white/10"
              >
                ${renderAndroidGlyph(16)}
                <span>Download Android APK</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      <!-- Quiet Footer -->
      <footer class="border-t border-white/8 pt-8 mobile-safe-footer sm:py-10">
        <div class="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 text-xs text-[#949EB6] sm:flex-row sm:items-center sm:px-8">
          <div class="flex items-center gap-2.5">
            ${renderBrandMark()}
            <span class="font-medium text-[#D6DDF0]">${escapeHtml(config.brandName)}</span>
            <span aria-hidden="true">·</span>
            <span>${escapeHtml(config.releaseVersion)}</span>
          </div>
          <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
            <a href="#features" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Features</a>
            <a href="#parity" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Platforms</a>
            <a href="#android" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Downloads</a>
            <a href="#workflow" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Workflow</a>
            <a href="#pricing" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Pricing</a>
            <a href="#faq" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">FAQ</a>
            <a href="${escapeHtml(safeDownloadHref)}" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Windows Installer</a>
            <a href="${escapeHtml(safeAndroidHref)}" download="${escapeHtml(android.filename)}" class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white">Android APK</a>
            <a
              href="${escapeHtml(
                resolveResellerPortalHref({
                  hostname: window.location.hostname,
                  configuredUrl: import.meta.env.VITE_RESELLER_URL as string | undefined,
                })
              )}"
              class="inline-flex min-h-[44px] sm:min-h-0 items-center hover:text-white"
            >Reseller Portal</a>
          </div>
        </div>
      </footer>

      <!-- Accessible Order Dialog -->
      <dialog
        id="order-dialog"
        class="order-dialog"
        aria-labelledby="order-dialog-title"
      ></dialog>
    </div>
  `;

  bindEvents();
  motionHandle?.teardown();
  motionHandle = initPageMotion();
}

function rerenderPreviewOnly(animateScreen = false): void {
  const mount = document.getElementById('preview-stage-mount');
  if (!mount) return;
  mount.innerHTML = renderAppPreviewStage(
    state.preview,
    state.config.releaseVersion,
    state.android.version,
    animateScreen
  );
  bindPreviewEvents();
}

function rerenderPricingOnly(): void {
  const mount = document.getElementById('pricing-mount');
  if (!mount) return;
  mount.innerHTML = renderPricingSection();
  mount.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => {
    el.classList.add('reveal-visible');
  });
  bindPricingEvents();
}

function openOrderModal(plan: PricingPlan, triggerEl: HTMLElement | null): void {
  const dialog = document.getElementById('order-dialog') as HTMLDialogElement | null;
  if (!dialog) return;
  lastDialogTrigger = triggerEl;
  state.selectedPlanId = plan.id;
  dialog.innerHTML = renderOrderModalContent({
    plan,
    config: state.config,
    android: state.android,
    activeCurrency: state.selectedCurrency,
    rates: state.visitor.rates,
  });

  const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-close-order-modal]');
  closeBtn?.addEventListener('click', () => {
    dialog.close();
  });

  if (!dialog.open) {
    dialog.showModal();
    closeBtn?.focus();
  }
}

function bindPreviewEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-showcase-layout]').forEach((button) => {
    button.addEventListener('click', () => {
      const next = button.dataset.showcaseLayout as ShowcaseLayout | undefined;
      if (!next || (next !== 'both' && next !== 'windows' && next !== 'android')) return;
      state.preview = selectShowcaseLayout(state.preview, next);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-showcase-screen]').forEach((button) => {
    button.addEventListener('click', () => {
      const next = button.dataset.showcaseScreen as ShowcaseScreen | undefined;
      if (!next || (next !== 'downloader' && next !== 'library' && next !== 'floating')) return;
      state.preview = selectShowcaseScreen(state.preview, next);
      rerenderPreviewOnly(true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-showcase-theme]').forEach((button) => {
    button.addEventListener('click', () => {
      state.preview = toggleShowcaseTheme(state.preview);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preview-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextId = button.dataset.previewTab as ShowcasePresetId | undefined;
      if (!nextId) return;
      stopPreviewTimer();
      state.preview = selectShowcasePreset(state.preview, nextId);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-showcase-slot]').forEach((button) => {
    button.addEventListener('click', () => {
      const slotNum = Number(button.dataset.showcaseSlot);
      if (!Number.isFinite(slotNum)) return;
      state.preview = setShowcaseFolderSlot(state.preview, slotNum);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-toggle-h264]').forEach((button) => {
    button.addEventListener('click', () => {
      state.preview = toggleEditorReadyH264(state.preview);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-showcase-speed]').forEach((button) => {
    button.addEventListener('click', () => {
      state.preview = cyclePlaybackSpeed(state.preview);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-trim-edge]').forEach((button) => {
    button.addEventListener('click', () => {
      const edge = button.dataset.trimEdge as 'start' | 'end' | undefined;
      const delta = Number(button.dataset.trimDelta);
      if (!edge || !Number.isFinite(delta)) return;
      state.preview = adjustTrimWindow(state.preview, edge, delta);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-trim-export]').forEach((button) => {
    button.addEventListener('click', () => {
      const mode = (button.dataset.trimExport as 'copy' | 'replace' | undefined) ?? 'copy';
      state.preview = applyTrimExport(state.preview, mode);
      rerenderPreviewOnly();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preview-run]').forEach((runButton) => {
    runButton.addEventListener('click', () => {
      if (state.preview.running) return;
      stopPreviewTimer();
      state.preview = startShowcaseDownload(state.preview);
      rerenderPreviewOnly();

      previewTimer = window.setInterval(() => {
        state.preview = advanceShowcaseDownload(state.preview, 18);
        if (!state.preview.running) {
          stopPreviewTimer();
        }
        rerenderPreviewOnly();
      }, 175);
    });
  });
}

function bindPricingEvents(): void {
  const selector = document.getElementById('currency-selector') as HTMLSelectElement | null;
  selector?.addEventListener('change', () => {
    const chosen = selector.value.toUpperCase();
    state.selectedCurrency = chosen;
    state.userOverrodeCurrency = true;
    rerenderPricingOnly();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-select-plan]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.selectPlan;
      const plan = state.config.plans.find((item) => item.id === id);
      if (plan) {
        openOrderModal(plan, button);
      }
    });
  });
}

function setMobileMenuOpen(open: boolean): void {
  const menuToggle = document.getElementById('mobile-menu-toggle') as HTMLButtonElement | null;
  const menuDrawer = document.getElementById('mobile-nav-drawer') as HTMLElement | null;
  if (!menuToggle || !menuDrawer) return;
  menuDrawer.hidden = !open;
  menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  menuToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
}

function bindGlobalListenersOnce(): void {
  if (globalListenersBound) return;
  globalListenersBound = true;
  window.addEventListener(
    'keydown',
    (event) => {
      const menuDrawer = document.getElementById('mobile-nav-drawer');
      if (event.key === 'Escape' && menuDrawer && !menuDrawer.hidden) {
        setMobileMenuOpen(false);
        const menuToggle = document.getElementById('mobile-menu-toggle') as HTMLButtonElement | null;
        menuToggle?.focus();
      }
    },
    { passive: true }
  );
}

function bindEvents(): void {
  bindGlobalListenersOnce();
  bindPreviewEvents();
  bindPricingEvents();

  const menuToggle = document.getElementById('mobile-menu-toggle') as HTMLButtonElement | null;
  const menuDrawer = document.getElementById('mobile-nav-drawer') as HTMLElement | null;

  menuToggle?.addEventListener('click', () => {
    if (!menuDrawer) return;
    setMobileMenuOpen(menuDrawer.hidden);
  });

  document.querySelectorAll<HTMLAnchorElement>('[data-mobile-nav-link]').forEach((link) => {
    link.addEventListener('click', () => setMobileMenuOpen(false));
  });

  const dialog = document.getElementById('order-dialog') as HTMLDialogElement | null;
  dialog?.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  dialog?.addEventListener('close', () => {
    if (lastDialogTrigger && document.contains(lastDialogTrigger)) {
      lastDialogTrigger.focus();
    }
    lastDialogTrigger = null;
  });
}

async function bootstrap(): Promise<void> {
  updateDocumentMeta(state.config);
  renderPage();

  const synced = await loadSyncedSiteData();
  state.config = synced.config;
  state.android = synced.android;
  state.referral = synced.referral;
  state.visitor = synced.visitor;
  if (!state.userOverrodeCurrency) {
    state.selectedCurrency = synced.visitor.currency;
  }
  state.syncComplete = true;

  updateDocumentMeta(state.config);
  renderPage();
}

void bootstrap();
