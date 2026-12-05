export interface PricingPlan {
  id: string;
  name: string;
  tagline: string;
  price: number;
  days: number;
  maxDevices: number;
  popular: boolean;
  ctaLabel: string;
  ctaUrl: string;
  features: string[];
}

export interface SiteConfig {
  brandName: string;
  tagline: string;
  heroTitle: string;
  heroSubtitle: string;
  releaseVersion: string;
  downloadUrl: string;
  downloadLabel: string;
  androidDownloadUrl?: string;
  androidVersion?: string;
  purchaseUrl: string;
  supportNote: string;
  baseCurrency: string;
  plans: PricingPlan[];
  updatedAt: string | null;
}

export interface VisitorCurrencyState {
  country: string;
  currency: string;
  rateSource: 'live' | 'live-cached' | 'fallback';
  detectedBy: 'ip' | 'override' | 'locale' | 'default';
  rates: Record<string, number>;
}

export interface ReferralPublicConfig {
  enabled: boolean;
  starterClips: number;
  referrerRewardClips: number;
  refereeRewardClips: number;
}

export const DEFAULT_REFERRAL_CONFIG: ReferralPublicConfig = {
  enabled: true,
  starterClips: 2,
  referrerRewardClips: 5,
  refereeRewardClips: 3,
};

export interface CurrencyMeta {
  code: string;
  name: string;
  zeroDecimal?: boolean;
}

export const CURRENCY_CATALOG: CurrencyMeta[] = [
  { code: 'USD', name: 'US Dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British Pound' },
  { code: 'PHP', name: 'Philippine Peso' },
  { code: 'JPY', name: 'Japanese Yen', zeroDecimal: true },
  { code: 'KRW', name: 'South Korean Won', zeroDecimal: true },
  { code: 'INR', name: 'Indian Rupee' },
  { code: 'AUD', name: 'Australian Dollar' },
  { code: 'CAD', name: 'Canadian Dollar' },
  { code: 'SGD', name: 'Singapore Dollar' },
  { code: 'MYR', name: 'Malaysian Ringgit' },
  { code: 'IDR', name: 'Indonesian Rupiah', zeroDecimal: true },
  { code: 'THB', name: 'Thai Baht' },
  { code: 'VND', name: 'Vietnamese Dong', zeroDecimal: true },
  { code: 'BRL', name: 'Brazilian Real' },
  { code: 'MXN', name: 'Mexican Peso' },
  { code: 'CHF', name: 'Swiss Franc' },
  { code: 'SEK', name: 'Swedish Krona' },
  { code: 'NOK', name: 'Norwegian Krone' },
  { code: 'DKK', name: 'Danish Krone' },
  { code: 'PLN', name: 'Polish Zloty' },
  { code: 'TRY', name: 'Turkish Lira' },
  { code: 'AED', name: 'UAE Dirham' },
  { code: 'SAR', name: 'Saudi Riyal' },
  { code: 'ZAR', name: 'South African Rand' },
  { code: 'NZD', name: 'New Zealand Dollar' },
  { code: 'HKD', name: 'Hong Kong Dollar' },
  { code: 'TWD', name: 'New Taiwan Dollar' },
  { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'CZK', name: 'Czech Koruna' },
  { code: 'HUF', name: 'Hungarian Forint', zeroDecimal: true },
  { code: 'ILS', name: 'Israeli Shekel' },
  { code: 'CLP', name: 'Chilean Peso', zeroDecimal: true },
  { code: 'COP', name: 'Colombian Peso', zeroDecimal: true },
  { code: 'PEN', name: 'Peruvian Sol' },
  { code: 'NGN', name: 'Nigerian Naira' },
  { code: 'PKR', name: 'Pakistani Rupee' },
  { code: 'BDT', name: 'Bangladeshi Taka' },
];

export const ZERO_DECIMAL_CURRENCIES = new Set(
  CURRENCY_CATALOG.filter((c) => c.zeroDecimal).map((c) => c.code)
);

export const FALLBACK_USD_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  PHP: 58.2,
  JPY: 154.5,
  KRW: 1395,
  INR: 84.4,
  AUD: 1.54,
  CAD: 1.4,
  SGD: 1.34,
  MYR: 4.46,
  IDR: 15850,
  THB: 34.6,
  VND: 25400,
  BRL: 5.8,
  MXN: 20.3,
  CHF: 0.88,
  SEK: 10.9,
  NOK: 11.05,
  DKK: 6.88,
  PLN: 4.08,
  TRY: 34.5,
  AED: 3.67,
  SAR: 3.75,
  ZAR: 18.1,
  NZD: 1.69,
  HKD: 7.78,
  TWD: 32.5,
  CNY: 7.24,
  CZK: 23.3,
  HUF: 377,
  ILS: 3.72,
  CLP: 975,
  COP: 4410,
  PEN: 3.78,
  NGN: 1660,
  PKR: 278,
  BDT: 119.5,
};

export const COUNTRY_TO_CURRENCY: Record<string, string> = {
  US: 'USD', PR: 'USD', GU: 'USD', EC: 'USD', SV: 'USD', PA: 'USD',
  PH: 'PHP', GB: 'GBP', UK: 'GBP', JP: 'JPY', KR: 'KRW', IN: 'INR',
  AU: 'AUD', CA: 'CAD', SG: 'SGD', MY: 'MYR', ID: 'IDR', TH: 'THB',
  VN: 'VND', BR: 'BRL', MX: 'MXN', CH: 'CHF', LI: 'CHF', SE: 'SEK',
  NO: 'NOK', DK: 'DKK', PL: 'PLN', TR: 'TRY', AE: 'AED', SA: 'SAR',
  ZA: 'ZAR', NZ: 'NZD', HK: 'HKD', TW: 'TWD', CN: 'CNY', CZ: 'CZK',
  HU: 'HUF', IL: 'ILS', CL: 'CLP', CO: 'COP', PE: 'PEN', NG: 'NGN',
  PK: 'PKR', BD: 'BDT',
  AT: 'EUR', BE: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR',
  FI: 'EUR', FR: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR', IT: 'EUR',
  LT: 'EUR', LU: 'EUR', LV: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR',
  SI: 'EUR', SK: 'EUR',
};

export const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States', PH: 'Philippines', GB: 'United Kingdom', JP: 'Japan',
  KR: 'South Korea', IN: 'India', AU: 'Australia', CA: 'Canada',
  SG: 'Singapore', MY: 'Malaysia', ID: 'Indonesia', TH: 'Thailand',
  VN: 'Vietnam', BR: 'Brazil', MX: 'Mexico', CH: 'Switzerland',
  SE: 'Sweden', NO: 'Norway', DK: 'Denmark', PL: 'Poland', TR: 'Turkey',
  AE: 'United Arab Emirates', SA: 'Saudi Arabia', ZA: 'South Africa',
  NZ: 'New Zealand', HK: 'Hong Kong', TW: 'Taiwan', CN: 'China',
  DE: 'Germany', FR: 'France', ES: 'Spain', IT: 'Italy', NL: 'Netherlands',
  IE: 'Ireland', PT: 'Portugal', BE: 'Belgium', AT: 'Austria', FI: 'Finland',
  GR: 'Greece', CZ: 'Czechia', HU: 'Hungary', IL: 'Israel', CL: 'Chile',
  CO: 'Colombia', PE: 'Peru', NG: 'Nigeria', PK: 'Pakistan', BD: 'Bangladesh',
};

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  brandName: 'Clip Downloader',
  tagline: 'Fast, private video downloads for Windows & Android.',
  heroTitle: 'Save any clip in original quality, without the clutter.',
  heroSubtitle:
    'Paste or share a link from YouTube, Instagram, or TikTok and save crisp MP4 video or MP3 audio straight to your folders. Native apps for Windows and Android with signed updates.',
  releaseVersion: 'v2.2.1',
  downloadUrl:
    'https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/Clip-Downloader_2.2.1_x64-setup.exe',
  downloadLabel: 'Download for Windows',
  androidDownloadUrl:
    'https://autodownloader-r2.digital-world-9896a4.workers.dev/android/packages/Clip-Downloader-2.2.1-android.apk',
  androidVersion: 'v2.2.1',
  purchaseUrl: '',
  supportNote:
    'Windows 10 & 11 (64-bit) · Android 8.0+ APK · Signed releases · Switch devices anytime via in-app reset request',
  baseCurrency: 'USD',
  plans: [
    {
      id: 'starter',
      name: '30-Day Pass',
      tagline: 'For short projects and occasional clip archiving.',
      price: 7,
      days: 30,
      maxDevices: 1,
      popular: false,
      ctaLabel: 'Get 30-Day Key',
      ctaUrl: '',
      features: [
        'YouTube, Instagram, TikTok & playlist support',
        'Original quality MP4 video and MP3 audio',
        '1 Windows or Android device with in-app reset requests',
        'Automatic signed app updates',
      ],
    },
    {
      id: 'pro',
      name: 'Annual Pro',
      tagline: 'Built for editors, creators, and daily workflows.',
      price: 29,
      days: 365,
      maxDevices: 2,
      popular: true,
      ctaLabel: 'Get Annual Pro',
      ctaUrl: '',
      features: [
        'Full playlist downloads, trimming & custom naming',
        '5 saved download folder slots synced across devices',
        '2 devices (Windows PC & Android) with fast transfer',
        'Automatic signed app & engine updates',
      ],
    },
    {
      id: 'lifetime',
      name: 'Lifetime Studio',
      tagline: 'Pay once and keep Clip Downloader permanently.',
      price: 69,
      days: 0,
      maxDevices: 3,
      popular: false,
      ctaLabel: 'Get Lifetime Key',
      ctaUrl: '',
      features: [
        'Unlimited duration — never expires',
        '3 devices across Windows & Android with easy transfer',
        'All future v2 Windows & Android releases included',
        'Priority support & device reset review',
      ],
    },
  ],
  updatedAt: null,
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeSafeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function countryToCurrency(countryCode: string | null | undefined, fallback = 'USD'): string {
  if (!countryCode) return fallback;
  const upper = countryCode.trim().toUpperCase();
  return COUNTRY_TO_CURRENCY[upper] ?? fallback;
}

export function countryDisplayName(countryCode: string | null | undefined): string {
  if (!countryCode) return 'Global';
  const upper = countryCode.trim().toUpperCase();
  return COUNTRY_NAMES[upper] ?? upper;
}

export function currencyDisplayName(currencyCode: string): string {
  const found = CURRENCY_CATALOG.find((c) => c.code === currencyCode.toUpperCase());
  return found ? `${found.name} (${found.code})` : currencyCode.toUpperCase();
}

export function rebaseRates(
  baseCurrency: string,
  sourceRates: Record<string, number> = FALLBACK_USD_RATES
): Record<string, number> {
  const base = baseCurrency.toUpperCase();
  const baseFactor =
    typeof sourceRates[base] === 'number' && sourceRates[base] > 0
      ? sourceRates[base]
      : FALLBACK_USD_RATES[base] ?? 1;
  const out: Record<string, number> = {};
  for (const meta of CURRENCY_CATALOG) {
    const raw =
      typeof sourceRates[meta.code] === 'number' && sourceRates[meta.code] > 0
        ? sourceRates[meta.code]
        : FALLBACK_USD_RATES[meta.code] ?? 1;
    out[meta.code] = Number((raw / baseFactor).toFixed(6));
  }
  out[base] = 1;
  return out;
}

export function convertPrice(
  amountInBase: number,
  baseCurrency: string,
  targetCurrency: string,
  rates: Record<string, number>
): number {
  const base = baseCurrency.toUpperCase();
  const target = targetCurrency.toUpperCase();
  if (!Number.isFinite(amountInBase) || amountInBase <= 0) return 0;
  if (base === target) return Math.round(amountInBase * 100) / 100;

  const rate =
    typeof rates[target] === 'number' && rates[target] > 0
      ? rates[target]
      : (FALLBACK_USD_RATES[target] ?? 1) / (FALLBACK_USD_RATES[base] ?? 1);
  const converted = amountInBase * rate;

  if (ZERO_DECIMAL_CURRENCIES.has(target)) {
    return Math.round(converted);
  }
  if (converted >= 100) {
    return Math.round(converted);
  }
  return Math.round(converted * 100) / 100;
}

export function formatLocalPrice(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  const isZeroDec = ZERO_DECIMAL_CURRENCIES.has(code) || Math.abs(amount - Math.round(amount)) < 0.005;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: isZeroDec ? 0 : 2,
      maximumFractionDigits: isZeroDec ? 0 : 2,
    }).format(amount);
  } catch {
    return `${code} ${isZeroDec ? Math.round(amount) : amount.toFixed(2)}`;
  }
}

export function formatPlanDuration(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return 'Lifetime · Never expires';
  if (days === 365) return '365 days · 1 year';
  if (days === 1) return '1 day';
  return `${Math.round(days)} days`;
}

export function formatDeviceLimit(maxDevices: number): string {
  const count = Math.max(1, Math.round(maxDevices || 1));
  return count === 1 ? '1 device' : `${count} devices`;
}

export function normalizeReferralConfig(
  raw: Partial<ReferralPublicConfig> | null | undefined
): ReferralPublicConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_REFERRAL_CONFIG };
  const clampInt = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_REFERRAL_CONFIG.enabled,
    starterClips: clampInt(raw.starterClips, DEFAULT_REFERRAL_CONFIG.starterClips, 0, 100),
    referrerRewardClips: clampInt(
      raw.referrerRewardClips,
      DEFAULT_REFERRAL_CONFIG.referrerRewardClips,
      0,
      100
    ),
    refereeRewardClips: clampInt(
      raw.refereeRewardClips,
      DEFAULT_REFERRAL_CONFIG.refereeRewardClips,
      0,
      100
    ),
  };
}
