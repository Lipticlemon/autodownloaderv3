import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertPrice,
  countryToCurrency,
  FALLBACK_USD_RATES,
  formatDeviceLimit,
  formatLocalPrice,
  formatPlanDuration,
  normalizeReferralConfig,
  rebaseRates,
  sanitizeSafeHref,
} from '../src/currency';
import {
  DEFAULT_LICENSE_API_ORIGIN,
  DEFAULT_RESELLER_URL,
  resolveResellerPortalHref,
  resolveSiteApiOrigin,
} from '../src/domains';

test('countryToCurrency maps major IP countries accurately and falls back cleanly', () => {
  assert.equal(countryToCurrency('PH'), 'PHP');
  assert.equal(countryToCurrency('jp'), 'JPY');
  assert.equal(countryToCurrency('DE'), 'EUR');
  assert.equal(countryToCurrency('GB'), 'GBP');
  assert.equal(countryToCurrency('IN'), 'INR');
  assert.equal(countryToCurrency('ZZ', 'EUR'), 'EUR');
  assert.equal(countryToCurrency(null), 'USD');
});

test('convertPrice converts and rounds currencies cleanly including zero-decimal currencies', () => {
  const rates = rebaseRates('USD', FALLBACK_USD_RATES);
  assert.equal(convertPrice(29, 'USD', 'USD', rates), 29);
  assert.equal(convertPrice(7, 'USD', 'PHP', rates), Math.round(7 * FALLBACK_USD_RATES.PHP));
  assert.equal(convertPrice(29, 'USD', 'JPY', rates), Math.round(29 * FALLBACK_USD_RATES.JPY));
  assert.equal(convertPrice(29, 'USD', 'EUR', rates), Math.round(29 * FALLBACK_USD_RATES.EUR * 100) / 100);
  assert.equal(convertPrice(0, 'USD', 'PHP', rates), 0);
});

test('rebaseRates recalculates exchange factors when admin chooses a non-USD base currency', () => {
  const phpRates = rebaseRates('PHP', FALLBACK_USD_RATES);
  assert.equal(phpRates.PHP, 1);
  assert.ok(phpRates.USD > 0.01 && phpRates.USD < 0.03);
  const usdConverted = convertPrice(582, 'PHP', 'USD', phpRates);
  assert.ok(Math.abs(usdConverted - 10) < 0.15);
});

test('formatLocalPrice formats currencies cleanly without NaN', () => {
  const php = formatLocalPrice(407, 'PHP');
  assert.match(php, /407/);
  const jpy = formatLocalPrice(4481, 'JPY');
  assert.match(jpy, /4,481|4481/);
  assert.equal(jpy.includes('.'), false);
});

test('formatPlanDuration and formatDeviceLimit produce human-readable copy', () => {
  assert.equal(formatPlanDuration(0), 'Lifetime · Never expires');
  assert.equal(formatPlanDuration(30), '30 days');
  assert.equal(formatPlanDuration(365), '365 days · 1 year');
  assert.equal(formatDeviceLimit(1), '1 Windows PC');
  assert.equal(formatDeviceLimit(3), '3 Windows PCs');
});

test('sanitizeSafeHref permits safe links and blocks javascript/data URLs', () => {
  assert.equal(
    sanitizeSafeHref('https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/setup.exe'),
    'https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/setup.exe'
  );
  assert.equal(sanitizeSafeHref('mailto:support@example.com'), 'mailto:support@example.com');
  assert.equal(sanitizeSafeHref('#pricing'), '#pricing');
  assert.equal(sanitizeSafeHref('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHref('data:text/html,<script>alert(1)</script>'), null);
});

test('normalizeReferralConfig handles synced values, disabled state, and out-of-range inputs', () => {
  assert.deepEqual(normalizeReferralConfig(null), {
    enabled: true,
    starterClips: 2,
    referrerRewardClips: 5,
    refereeRewardClips: 3,
  });
  assert.deepEqual(
    normalizeReferralConfig({
      enabled: false,
      starterClips: 4,
      referrerRewardClips: 8,
      refereeRewardClips: 6,
    }),
    {
      enabled: false,
      starterClips: 4,
      referrerRewardClips: 8,
      refereeRewardClips: 6,
    }
  );
  assert.deepEqual(
    normalizeReferralConfig({
      starterClips: -5,
      referrerRewardClips: 999,
      refereeRewardClips: Number.NaN,
    }),
    {
      enabled: true,
      starterClips: 0,
      referrerRewardClips: 100,
      refereeRewardClips: 3,
    }
  );
});

test('resolveResellerPortalHref and resolveSiteApiOrigin handle custom domains, overrides, and defaults cleanly', () => {
  assert.equal(resolveResellerPortalHref({ hostname: 'localhost' }), '/reseller/');
  assert.equal(resolveResellerPortalHref({ hostname: '127.0.0.1' }), '/reseller/');
  assert.equal(resolveResellerPortalHref({ hostname: 'preview.run.app' }), '/reseller/');
  assert.equal(
    resolveResellerPortalHref({ hostname: 'clip-downloader.digital-world-9896a4.workers.dev' }),
    DEFAULT_RESELLER_URL
  );
  assert.equal(
    resolveResellerPortalHref({ hostname: 'clipdownloader.app' }),
    'https://reseller.clipdownloader.app'
  );
  assert.equal(
    resolveResellerPortalHref({ hostname: 'www.clipdownloader.app' }),
    'https://reseller.clipdownloader.app'
  );
  assert.equal(
    resolveResellerPortalHref({
      hostname: 'clipdownloader.app',
      configuredUrl: 'https://partners.clipdownloader.app/',
    }),
    'https://partners.clipdownloader.app'
  );

  assert.equal(resolveSiteApiOrigin({}), DEFAULT_LICENSE_API_ORIGIN);
  assert.equal(
    resolveSiteApiOrigin({ configuredApiBase: 'https://admin.clipdownloader.app/api' }),
    'https://admin.clipdownloader.app'
  );
  assert.equal(
    resolveSiteApiOrigin({
      search: '?api=http://127.0.0.1:8787',
      configuredApiBase: 'https://admin.clipdownloader.app',
    }),
    'http://127.0.0.1:8787'
  );
  assert.equal(
    resolveSiteApiOrigin({ search: '?api=https://evil.example' }),
    DEFAULT_LICENSE_API_ORIGIN
  );
});

