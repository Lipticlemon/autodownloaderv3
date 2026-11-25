import {
  convertPrice,
  escapeHtml,
  formatDeviceLimit,
  formatLocalPrice,
  formatPlanDuration,
  PricingPlan,
  sanitizeSafeHref,
  SiteConfig,
} from '../currency';
import { AndroidReleaseInfo } from '../releases';

export interface OrderModalParams {
  plan: PricingPlan;
  config: SiteConfig;
  android: AndroidReleaseInfo;
  activeCurrency: string;
  rates: Record<string, number>;
}

export function renderOrderModalContent({
  plan,
  config,
  android,
  activeCurrency,
  rates,
}: OrderModalParams): string {
  const localAmount = convertPrice(plan.price, config.baseCurrency, activeCurrency, rates);
  const localPrice = formatLocalPrice(localAmount, activeCurrency);
  const showBaseRef = activeCurrency.toUpperCase() !== config.baseCurrency.toUpperCase();
  const basePrice = formatLocalPrice(plan.price, config.baseCurrency);
  const safeDownload = sanitizeSafeHref(config.downloadUrl) || '#download';
  const safeAndroidDownload = sanitizeSafeHref(android.downloadUrl) || '#android';
  const safeExternal = sanitizeSafeHref(plan.ctaUrl) || sanitizeSafeHref(config.purchaseUrl);

  return `
    <div class="p-5 sm:p-7">
      <div class="mx-auto mb-4 h-1.5 w-10 rounded-full bg-white/15 sm:hidden" aria-hidden="true"></div>
      <div class="flex items-start justify-between gap-4 border-b border-white/8 pb-4">
        <div class="min-w-0">
          <div class="text-xs font-medium uppercase tracking-[0.08em] text-[#9A89F4]">
            License Key Order
          </div>
          <h3 id="order-dialog-title" class="mt-1 font-display text-xl sm:text-2xl font-semibold tracking-tight text-white">
            ${escapeHtml(plan.name)}
          </h3>
        </div>
        <button
          type="button"
          data-close-order-modal="true"
          aria-label="Close license order dialog"
          class="inline-flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/12 px-3 py-1.5 text-xs font-medium text-[#B3BACB] hover:border-white/25 hover:text-white cursor-pointer"
        >
          Close
        </button>
      </div>

      <div class="mt-5 grid grid-cols-2 gap-3.5 rounded-xl border border-white/8 bg-[#0B0D14] p-4 sm:grid-cols-3 sm:gap-3">
        <div class="col-span-2 border-b border-white/8 pb-3 sm:col-span-1 sm:border-b-0 sm:pb-0">
          <div class="text-[11px] text-[#7E879E]">Local total</div>
          <div class="mt-1 font-mono text-xl sm:text-lg font-semibold text-white tabular-nums">
            ${escapeHtml(localPrice)}
          </div>
          ${
            showBaseRef
              ? `<div class="mt-0.5 font-mono text-[11px] text-[#7E879E] tabular-nums">≈ ${escapeHtml(basePrice)} ${escapeHtml(config.baseCurrency)}</div>`
              : ''
          }
        </div>
        <div>
          <div class="text-[11px] text-[#7E879E]">Duration</div>
          <div class="mt-1 text-sm font-medium text-[#E8ECF7]">
            ${escapeHtml(formatPlanDuration(plan.days))}
          </div>
        </div>
        <div>
          <div class="text-[11px] text-[#7E879E]">Device limit</div>
          <div class="mt-1 text-sm font-medium text-[#E8ECF7]">
            ${escapeHtml(formatDeviceLimit(plan.maxDevices))}
          </div>
        </div>
      </div>

      <ol class="mt-5 space-y-2.5 text-sm leading-relaxed text-[#B9C1D4]">
        <li class="flex gap-3">
          <span class="font-mono text-xs text-[#9A89F4] pt-0.5 shrink-0">01.</span>
          <span>Install ${escapeHtml(config.brandName)} on Windows or Android using the signed download links below.</span>
        </li>
        <li class="flex gap-3">
          <span class="font-mono text-xs text-[#9A89F4] pt-0.5 shrink-0">02.</span>
          <span>Request or complete your ${escapeHtml(plan.name)} key (${escapeHtml(localPrice)}) to receive your activation key.</span>
        </li>
        <li class="flex gap-3">
          <span class="font-mono text-xs text-[#9A89F4] pt-0.5 shrink-0">03.</span>
          <span>Paste your key inside either app to activate. Switch Windows PCs or Android phones anytime via the built-in License Details reset request box.</span>
        </li>
      </ol>

      <div class="mt-6 flex flex-col-reverse gap-2.5 border-t border-white/8 pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:gap-3">
        <a
          href="${escapeHtml(safeAndroidDownload)}"
          download="${escapeHtml(android.filename)}"
          class="inline-flex min-h-[48px] sm:min-h-0 w-full sm:w-auto items-center justify-center whitespace-nowrap rounded-lg border border-white/12 bg-white/4 px-4 py-3 sm:py-2.5 text-sm font-semibold text-[#E6EBF7] hover:bg-white/8"
        >
          Download Android APK
        </a>
        <a
          href="${escapeHtml(safeDownload)}"
          class="inline-flex min-h-[48px] sm:min-h-0 w-full sm:w-auto items-center justify-center whitespace-nowrap rounded-lg ${
            safeExternal
              ? 'border border-white/12 bg-white/4 text-[#E6EBF7] hover:bg-white/8'
              : 'bg-[#6C52E8] text-white hover:bg-[#7D65F0]'
          } px-4 py-3 sm:py-2.5 text-sm font-semibold"
        >
          ${escapeHtml(config.downloadLabel)}
        </a>
        ${
          safeExternal
            ? `<a
                href="${escapeHtml(safeExternal)}"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex min-h-[48px] sm:min-h-0 w-full sm:w-auto items-center justify-center whitespace-nowrap rounded-lg bg-[#6C52E8] px-4 py-3 sm:py-2.5 text-sm font-semibold text-white hover:bg-[#7D65F0]"
              >
                Continue to checkout
              </a>`
            : ''
        }
      </div>
    </div>
  `;
}
