import {
  countryToCurrency,
  DEFAULT_REFERRAL_CONFIG,
  DEFAULT_SITE_CONFIG,
  FALLBACK_USD_RATES,
  normalizeReferralConfig,
  rebaseRates,
  ReferralPublicConfig,
  SiteConfig,
  VisitorCurrencyState,
} from './currency';

import { DEFAULT_LICENSE_API_ORIGIN, resolveSiteApiOrigin } from './domains';
import {
  ANDROID_MANIFEST_URL,
  AndroidManifestPayload,
  AndroidReleaseInfo,
  resolveAndroidRelease,
} from './releases';

export interface SyncedSitePayload {
  config: SiteConfig;
  referral: ReferralPublicConfig;
  visitor: VisitorCurrencyState;
  android: AndroidReleaseInfo;
  syncedFromEditor: boolean;
}

function resolveAllowedApiOrigin(): string {
  const configuredApiBase = (import.meta.env.VITE_LICENSE_API_BASE as string | undefined)?.trim();
  if (typeof window === 'undefined') {
    return resolveSiteApiOrigin({ configuredApiBase }) || DEFAULT_LICENSE_API_ORIGIN;
  }
  return resolveSiteApiOrigin({
    search: window.location.search,
    configuredApiBase,
  });
}

function readCountryOverride(): string | null {
  if (typeof window === 'undefined') return null;
  const q = (new URLSearchParams(window.location.search).get('country') || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(q) ? q : null;
}

function inferCountryFromBrowserLocale(): string | null {
  if (typeof navigator === 'undefined') return null;
  const locales = [navigator.language, ...(navigator.languages ?? [])];
  for (const loc of locales) {
    const match = String(loc || '').match(/[-_]([A-Z]{2})$/i);
    if (match) return match[1].toUpperCase();
  }
  return null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 2800): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function detectClientIpCountry(): Promise<string | null> {
  const geo = await fetchJsonWithTimeout<{ country?: string }>(
    'https://get.geojs.io/v1/ip/country.json',
    2400
  );
  if (geo && typeof geo.country === 'string' && /^[A-Z]{2}$/i.test(geo.country)) {
    return geo.country.toUpperCase();
  }
  return null;
}

async function fetchLiveFxRates(baseCurrency: string): Promise<{
  rates: Record<string, number>;
  source: 'live' | 'fallback';
}> {
  const fx = await fetchJsonWithTimeout<{ result?: string; rates?: Record<string, number> }>(
    `https://open.er-api.com/v6/latest/${encodeURIComponent(baseCurrency)}`,
    2600
  );
  if (fx && fx.result === 'success' && fx.rates && typeof fx.rates === 'object') {
    return { rates: rebaseRates(baseCurrency, fx.rates), source: 'live' };
  }
  return { rates: rebaseRates(baseCurrency, FALLBACK_USD_RATES), source: 'fallback' };
}

export async function loadSyncedSiteData(): Promise<SyncedSitePayload> {
  const apiOrigin = resolveAllowedApiOrigin();
  const countryOverride = readCountryOverride();
  const endpoint = countryOverride
    ? `${apiOrigin}/api/public/site?country=${encodeURIComponent(countryOverride)}`
    : `${apiOrigin}/api/public/site`;

  const [remote, androidManifest] = await Promise.all([
    fetchJsonWithTimeout<{
      config?: SiteConfig;
      referral?: Partial<ReferralPublicConfig>;
      visitor?: {
        country?: string;
        currency?: string;
        rateSource?: 'live' | 'live-cached' | 'fallback';
        detectedBy?: 'ip' | 'override' | 'default';
        rates?: Record<string, number>;
      };
    }>(endpoint, 3200),
    fetchJsonWithTimeout<AndroidManifestPayload>(ANDROID_MANIFEST_URL, 2600),
  ]);

  if (remote && remote.config && Array.isArray(remote.config.plans) && remote.config.plans.length > 0) {
    const config = remote.config;
    const android = resolveAndroidRelease({
      manifest: androidManifest,
      configuredDownloadUrl: config.androidDownloadUrl,
      configuredVersion: config.androidVersion,
    });
    let country = remote.visitor?.country || 'US';
    let detectedBy: VisitorCurrencyState['detectedBy'] = remote.visitor?.detectedBy || 'default';
    let currency = remote.visitor?.currency || countryToCurrency(country, config.baseCurrency);

    // If the edge server couldn't infer country (e.g., local non-Cloudflare server),
    // try client-side IP geolocation before falling back to locale.
    if (detectedBy === 'default' && !countryOverride) {
      const ipCountry = await detectClientIpCountry();
      if (ipCountry) {
        country = ipCountry;
        currency = countryToCurrency(ipCountry, config.baseCurrency);
        detectedBy = 'ip';
      } else {
        const localeCountry = inferCountryFromBrowserLocale();
        if (localeCountry) {
          country = localeCountry;
          currency = countryToCurrency(localeCountry, config.baseCurrency);
          detectedBy = 'locale';
        }
      }
    }

    const rates =
      remote.visitor?.rates && typeof remote.visitor.rates === 'object'
        ? remote.visitor.rates
        : rebaseRates(config.baseCurrency, FALLBACK_USD_RATES);

    return {
      config,
      referral: normalizeReferralConfig(remote.referral),
      visitor: {
        country,
        currency,
        rateSource: remote.visitor?.rateSource || 'fallback',
        detectedBy,
        rates,
      },
      android,
      syncedFromEditor: true,
    };
  }

  // Graceful fallback when /api/public/site is not yet deployed on Cloudflare:
  // still detects visitor IP country and fetches live exchange rates.
  const config = DEFAULT_SITE_CONFIG;
  const android = resolveAndroidRelease({
    manifest: androidManifest,
    configuredDownloadUrl: config.androidDownloadUrl,
    configuredVersion: config.androidVersion,
  });
  let country = countryOverride || '';
  let detectedBy: VisitorCurrencyState['detectedBy'] = countryOverride ? 'override' : 'default';

  const [ipCountry, fx] = await Promise.all([
    countryOverride ? Promise.resolve(null) : detectClientIpCountry(),
    fetchLiveFxRates(config.baseCurrency),
  ]);

  if (!country) {
    if (ipCountry) {
      country = ipCountry;
      detectedBy = 'ip';
    } else {
      const localeCountry = inferCountryFromBrowserLocale();
      if (localeCountry) {
        country = localeCountry;
        detectedBy = 'locale';
      } else {
        country = 'US';
        detectedBy = 'default';
      }
    }
  }

  return {
    config,
    referral: { ...DEFAULT_REFERRAL_CONFIG },
    visitor: {
      country,
      currency: countryToCurrency(country, config.baseCurrency),
      rateSource: fx.source,
      detectedBy,
      rates: fx.rates,
    },
    android,
    syncedFromEditor: false,
  };
}
