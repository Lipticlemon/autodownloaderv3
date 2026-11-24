import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerKeyMessage,
  calculateLicensePoints,
  calculateUpgradeDelta,
  computeDashboardMetrics,
  createDemoStore,
  DEFAULT_LICENSE_API_BASE,
  DEFAULT_MAIN_SITE_URL,
  DEFAULT_POINTS_CONFIG,
  escapeHtml,
  filterLicenses,
  formatDownloadCount,
  formatTimeRemaining,
  getLicenseStatus,
  isValidResellerSessionToken,
  parseSavedResellerSession,
  resolveMainSiteUrl,
  resolveResellerApiBase,
  sanitizeExternalUrl,
  serializeSavedResellerSession,
  validateCustomerLicenseInput,
  validateResellerKeyFormat,
  type ResellerProfile,
} from '../src/resellerLogic';

const sampleProfile: ResellerProfile = {
  id: 'RSL-00000000-0000-4000-8000-000000000001',
  name: 'Partner Hub',
  contact: 'partner@example.com',
  pointsTotal: 100,
  pointsUsed: 60,
  pointsRemaining: 40,
  creditsTotal: 100,
  creditsUsed: 60,
  creditsRemaining: 40,
  maxDaysPerKey: 90,
  allowLifetime: false,
  maxDevicesPerKey: 2,
  days: 365,
  createdAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2027-01-01T00:00:00.000Z',
  enabled: true,
  keyVersion: 1,
  message: '',
};

test('validateResellerKeyFormat accepts valid RS- keys and rejects CD- customer keys', () => {
  const validRs = `RS-${'A'.repeat(32)}`;
  const customerCd = `CD-${'B'.repeat(32)}`;

  assert.equal(validateResellerKeyFormat(validRs).ok, true);
  assert.equal(validateResellerKeyFormat(`  ${validRs}  `).ok, true);

  const cdResult = validateResellerKeyFormat(customerCd);
  assert.equal(cdResult.ok, false);
  assert.match(cdResult.error || '', /customer app key/i);

  assert.equal(validateResellerKeyFormat('').ok, false);
  assert.equal(validateResellerKeyFormat('RS-too-short').ok, false);
});

test('calculateLicensePoints scales dynamically across duration tiers, multi-year plans, and extra devices', () => {
  assert.equal(calculateLicensePoints(7, 1, DEFAULT_POINTS_CONFIG).totalPoints, 3);
  assert.equal(calculateLicensePoints(30, 1, DEFAULT_POINTS_CONFIG).totalPoints, 10);
  assert.equal(calculateLicensePoints(30, 2, DEFAULT_POINTS_CONFIG).totalPoints, 15);
  assert.equal(calculateLicensePoints(90, 1, DEFAULT_POINTS_CONFIG).totalPoints, 25);
  assert.equal(calculateLicensePoints(90, 2, DEFAULT_POINTS_CONFIG).totalPoints, 38);
  assert.equal(calculateLicensePoints(180, 3, DEFAULT_POINTS_CONFIG).totalPoints, 91);
  assert.equal(calculateLicensePoints(365, 3, DEFAULT_POINTS_CONFIG).totalPoints, 160);
  assert.equal(calculateLicensePoints(0, 1, DEFAULT_POINTS_CONFIG).totalPoints, 150);
  assert.equal(calculateLicensePoints(730, 1, DEFAULT_POINTS_CONFIG).totalPoints, 160);

  // Zero extra-device surcharge leaves multi-PC licenses at base cost
  assert.equal(
    calculateLicensePoints(30, 4, { ...DEFAULT_POINTS_CONFIG, extraDevicePercent: 0 }).totalPoints,
    10
  );
});

test('calculateUpgradeDelta charges only positive upgrades and never charges downgrades', () => {
  const existing = { days: 30, max_devices: 1, points_cost: 10 };
  const upgrade = calculateUpgradeDelta(existing, 90, 1, DEFAULT_POINTS_CONFIG);
  assert.equal(upgrade.prevPaid, 10);
  assert.equal(upgrade.nextCost, 25);
  assert.equal(upgrade.upgradeDelta, 15);

  const downgrade = calculateUpgradeDelta(existing, 7, 1, DEFAULT_POINTS_CONFIG);
  assert.equal(downgrade.upgradeDelta, 0);
});

test('validateCustomerLicenseInput enforces points balance, upgrade delta, max days, max devices, and lifetime policy', () => {
  // 90d / 2PC costs 38 pts <= 40 remaining
  assert.equal(
    validateCustomerLicenseInput({ label: 'Client A', maxDevices: 2, days: 90 }, sampleProfile, {
      mode: 'create',
      pointsConfig: DEFAULT_POINTS_CONFIG,
    }).ok,
    true
  );

  // Exceeds maxDaysPerKey
  const overDays = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 365 }, sampleProfile, {
    mode: 'create',
    pointsConfig: DEFAULT_POINTS_CONFIG,
  });
  assert.equal(overDays.ok, false);
  assert.match(overDays.error || '', /90 days/);

  // Lifetime disallowed
  const noLife = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 0 }, sampleProfile, {
    mode: 'create',
    pointsConfig: DEFAULT_POINTS_CONFIG,
  });
  assert.equal(noLife.ok, false);
  assert.match(noLife.error || '', /Lifetime/i);

  // Exceeds maxDevicesPerKey
  const overDev = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 4, days: 30 }, sampleProfile, {
    mode: 'create',
    pointsConfig: DEFAULT_POINTS_CONFIG,
  });
  assert.equal(overDev.ok, false);

  // Insufficient points on create (90d/2PC = 38 pts > 20 remaining)
  const lowPoints = validateCustomerLicenseInput(
    { label: 'Client A', maxDevices: 2, days: 90 },
    { ...sampleProfile, pointsUsed: 80, pointsRemaining: 20, creditsUsed: 80, creditsRemaining: 20 },
    { mode: 'create', pointsConfig: DEFAULT_POINTS_CONFIG }
  );
  assert.equal(lowPoints.ok, false);
  assert.match(lowPoints.error || '', /Insufficient points/i);

  // Insufficient points on upgrade (30d/1PC -> 90d/2PC requires +28 pts > 10 remaining)
  const lowUpgrade = validateCustomerLicenseInput(
    { label: 'Client A', maxDevices: 2, days: 90 },
    { ...sampleProfile, pointsUsed: 90, pointsRemaining: 10, creditsUsed: 90, creditsRemaining: 10 },
    {
      mode: 'edit',
      pointsConfig: DEFAULT_POINTS_CONFIG,
      existingLicense: { days: 30, max_devices: 1, points_cost: 10 },
    }
  );
  assert.equal(lowUpgrade.ok, false);
  assert.match(lowUpgrade.error || '', /Insufficient points/i);

  // Edit cannot lower maxDevices below active devices
  const belowActive = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 30 }, sampleProfile, {
    mode: 'edit',
    activeDeviceCount: 2,
    pointsConfig: DEFAULT_POINTS_CONFIG,
  });
  assert.equal(belowActive.ok, false);
});

test('getLicenseStatus, filterLicenses, and computeDashboardMetrics work accurately with points accounting', () => {
  const fixedNow = Date.parse('2026-06-01T12:00:00.000Z');
  const store = createDemoStore(fixedNow);
  const data = store.getDashboard();

  assert.equal(getLicenseStatus(data.licenses[0], fixedNow), 'active');
  assert.equal(getLicenseStatus(data.licenses[4], fixedNow), 'disabled');
  assert.equal(getLicenseStatus(data.licenses[5], fixedNow), 'expired');

  assert.equal(filterLicenses(data.licenses, '', 'active', fixedNow).length, 4);
  assert.equal(filterLicenses(data.licenses, '', 'disabled', fixedNow).length, 1);
  assert.equal(filterLicenses(data.licenses, '', 'expired', fixedNow).length, 1);
  assert.equal(filterLicenses(data.licenses, 'marcus', 'all', fixedNow).length, 1);

  const metrics = computeDashboardMetrics(data, fixedNow);
  // 38 + 160 + 10 + 91 + 10 + 3 = 312 pts used out of 500 -> 188 remaining
  assert.equal(metrics.pointsTotal, 500);
  assert.equal(metrics.pointsUsed, 312);
  assert.equal(metrics.pointsRemaining, 188);
  assert.equal(metrics.totalIssued, 6);
  assert.equal(metrics.activeDevices, 6);
  assert.equal(metrics.pendingResets, 1);
  // 42 + 118 + 0 + 64 + 9 + 14 = 247 clips downloaded across demo licenses
  assert.equal(metrics.totalDownloads, 247);
  assert.equal(formatDownloadCount(0), '0 clips');
  assert.equal(formatDownloadCount(1), '1 clip');
  assert.equal(formatDownloadCount(1240), '1,240 clips');
  assert.equal(formatDownloadCount(undefined), '0 clips');
  assert.equal(formatDownloadCount(-5), '0 clips');
});

test('DemoStore deducts dynamic points on create, charges upgrade deltas on edit, and clears devices on reset', () => {
  const store = createDemoStore(Date.parse('2026-06-01T12:00:00.000Z'));
  const before = store.getDashboard();

  // 90d / 2 PCs = 25 + 13 = 38 pts
  const created = store.createLicense({ label: 'Client Studio Alpha', maxDevices: 2, days: 90 });
  assert.match(created.key, /^CD-[A-Za-z0-9]{32}$/);
  assert.equal(created.pointsCharged, 38);
  assert.equal(created.reseller.pointsRemaining, (before.reseller.pointsRemaining ?? 0) - 38);

  const afterCreate = store.getDashboard();
  assert.equal(afterCreate.licenses.length, before.licenses.length + 1);
  assert.equal(afterCreate.licenses[0].label, 'Client Studio Alpha');
  assert.equal(afterCreate.licenses[0].license_key, created.key);
  assert.equal(afterCreate.licenses[0].points_cost, 38);
  assert.equal(afterCreate.licenses[0].download_count, 0);
  assert.equal(afterCreate.licenses[0].last_download_at, null);
  assert.equal(
    filterLicenses(afterCreate.licenses, created.key.slice(0, 12), 'all').length,
    1,
    'filterLicenses must match by saved CD- license_key'
  );

  // Upgrade David Chen's 30d/1PC (10 pts) to 90d/1PC (25 pts) -> +15 pts
  const davidLic = afterCreate.licenses.find((l) => l.label.includes('David Chen'));
  assert.ok(davidLic);
  const editRes = store.editLicense({
    id: davidLic.id,
    enabled: true,
    maxDevices: 1,
    days: 90,
    message: '',
  });
  assert.equal(editRes.pointsCharged, 15);
  assert.equal(editRes.pointsCost, 25);
  assert.equal(editRes.reseller.pointsRemaining, (created.reseller.pointsRemaining ?? 0) - 15);

  const pendingReq = afterCreate.resetRequests.find((r) => r.status === 'pending');
  assert.ok(pendingReq);
  store.resolveReset(pendingReq.id, 'approved', 'Enjoy your new PC');

  const afterReset = store.getDashboard();
  assert.equal(afterReset.resetRequests.filter((r) => r.status === 'pending').length, 0);
  assert.equal(
    afterReset.devices.filter((d) => d.license_id === pendingReq.license_id).length,
    0,
    'Approving reset must clear registered devices for that license'
  );
});

test('escapeHtml and sanitizeExternalUrl neutralize unsafe strings', () => {
  assert.equal(escapeHtml('<script>"a&b"</script>'), '&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)', '#safe'), '#safe');
  assert.equal(sanitizeExternalUrl('https://example.com/setup.exe'), 'https://example.com/setup.exe');
});

test('saved reseller session helpers accept signed session tokens, reject expired/malformed data, and block raw RS-/CD- keys', () => {
  const fixedNow = Date.parse('2026-06-01T12:00:00.000Z');
  const futureExp = fixedNow + 30 * 86400 * 1000;
  const validToken = `RSL-8f12c9a0-4a1d-4c8b-9f12-77b6120a4411.2.${String(futureExp)}.${'A'.repeat(24)}.${'B'.repeat(43)}`;

  assert.equal(isValidResellerSessionToken(validToken), true);
  assert.equal(isValidResellerSessionToken(`RS-${'A'.repeat(32)}`), false);
  assert.equal(isValidResellerSessionToken(`CD-${'B'.repeat(32)}`), false);

  const raw = serializeSavedResellerSession({
    token: validToken,
    expiresAt: new Date(futureExp).toISOString(),
    resellerName: 'Northstar Creator Store',
    savedAt: new Date(fixedNow).toISOString(),
  });
  const parsed = parseSavedResellerSession(raw, fixedNow);
  assert.ok(parsed);
  assert.equal(parsed.token, validToken);
  assert.equal(parsed.resellerName, 'Northstar Creator Store');

  // Expired session must be rejected
  assert.equal(parseSavedResellerSession(raw, futureExp + 1000), null);
  assert.equal(parseSavedResellerSession(raw, futureExp - 5000), null);

  // Corrupt or tampered JSON must be rejected safely
  assert.equal(parseSavedResellerSession('{bad-json', fixedNow), null);
  assert.equal(
    parseSavedResellerSession(
      JSON.stringify({ token: `RS-${'A'.repeat(32)}`, expiresAt: new Date(futureExp).toISOString() }),
      fixedNow
    ),
    null
  );
  assert.throws(() =>
    serializeSavedResellerSession({
      token: `RS-${'A'.repeat(32)}`,
      expiresAt: new Date(futureExp).toISOString(),
      resellerName: 'Should Fail',
      savedAt: new Date(fixedNow).toISOString(),
    })
  );
});

test('formatTimeRemaining and DemoStore.regenerateLicenseKey preserve remaining time and charge 0 points', () => {
  const fixedNow = Date.parse('2026-06-01T12:00:00.000Z');
  assert.equal(formatTimeRemaining({ days: 0, activated_at: null, expires_at: null }, fixedNow), 'Lifetime');
  assert.equal(
    formatTimeRemaining({ days: 30, activated_at: null, expires_at: null }, fixedNow),
    '30 days left (starts on activation)'
  );
  assert.equal(
    formatTimeRemaining(
      {
        days: 90,
        activated_at: new Date(fixedNow - 10 * 86400000).toISOString(),
        expires_at: new Date(fixedNow + (12 * 86400 + 5 * 3600) * 1000).toISOString(),
      },
      fixedNow
    ),
    '12d 5h left'
  );
  assert.equal(
    formatTimeRemaining(
      {
        days: 7,
        activated_at: new Date(fixedNow - 6 * 86400000).toISOString(),
        expires_at: new Date(fixedNow + (4 * 3600 + 25 * 60) * 1000).toISOString(),
      },
      fixedNow
    ),
    '4h 25m left'
  );
  assert.equal(
    formatTimeRemaining(
      {
        days: 7,
        activated_at: new Date(fixedNow - 10 * 86400000).toISOString(),
        expires_at: new Date(fixedNow - 60000).toISOString(),
      },
      fixedNow
    ),
    'Expired'
  );

  const store = createDemoStore(fixedNow);
  const before = store.getDashboard();
  const target = before.licenses[0];
  const regen = store.regenerateLicenseKey(target.id);

  assert.match(regen.key, /^CD-[A-Za-z0-9]{32}$/);
  assert.notEqual(regen.key, target.license_key);
  assert.equal(regen.expiresAt, target.expires_at);
  assert.equal(regen.activatedAt, target.activated_at);
  assert.equal(regen.days, target.days);

  const after = store.getDashboard();
  const updated = after.licenses.find((l) => l.id === target.id);
  assert.ok(updated);
  assert.equal(updated.license_key, regen.key);
  assert.equal(updated.expires_at, target.expires_at);
  assert.equal(updated.download_count, target.download_count, 'Regenerate must preserve clip download count');
  assert.equal(updated.last_download_at, target.last_download_at, 'Regenerate must preserve last_download_at');
  assert.equal(regen.deviceCount, before.devices.filter((d) => d.license_id === target.id).length);
  assert.equal(regen.devicesCleared, false);
  assert.equal(after.reseller.pointsRemaining, before.reseller.pointsRemaining, 'Regenerate must charge 0 points');
  assert.equal(
    after.devices.filter((d) => d.license_id === target.id).length,
    before.devices.filter((d) => d.license_id === target.id).length,
    'Regenerate must keep registered devices intact by default'
  );

  // Optional clearDevices=true clears registered PCs while still preserving exact remaining time and charging 0 pts
  const regenCleared = store.regenerateLicenseKey(target.id, { clearDevices: true });
  assert.notEqual(regenCleared.key, regen.key);
  assert.equal(regenCleared.expiresAt, target.expires_at);
  assert.equal(regenCleared.deviceCount, 0);
  assert.equal(regenCleared.devicesCleared, true);
  assert.equal(
    store.getDashboard().devices.filter((d) => d.license_id === target.id).length,
    0,
    'clearDevices=true must clear registered devices'
  );
  assert.equal(store.getDashboard().reseller.pointsRemaining, before.reseller.pointsRemaining);

  const recoveryMsg = buildCustomerKeyMessage(
    {
      brandName: 'Clip Downloader',
      key: regenCleared.key,
      days: regenCleared.days,
      maxDevices: regenCleared.maxDevices,
      activatedAt: regenCleared.activatedAt,
      expiresAt: regenCleared.expiresAt,
      isRegenerated: true,
      devicesCleared: true,
    },
    fixedNow
  );
  assert.match(recoveryMsg, /replacement Clip Downloader license key/i);
  assert.ok(recoveryMsg.includes(regenCleared.key));
  assert.match(recoveryMsg, /Time Remaining:/);
  assert.match(recoveryMsg, /Device Slots: Cleared/);
});

test('resolveMainSiteUrl and resolveResellerApiBase handle custom domains, overrides, and defaults cleanly', () => {
  assert.equal(resolveMainSiteUrl({ hostname: 'localhost', pathname: '/' }), '/');
  assert.equal(resolveMainSiteUrl({ hostname: 'preview.run.app', pathname: '/reseller/' }), '/');
  assert.equal(
    resolveMainSiteUrl({ hostname: 'clip-downloader-reseller.digital-world-9896a4.workers.dev', pathname: '/' }),
    DEFAULT_MAIN_SITE_URL
  );
  assert.equal(
    resolveMainSiteUrl({ hostname: 'reseller.clipdownloader.app', pathname: '/' }),
    'https://clipdownloader.app'
  );
  assert.equal(
    resolveMainSiteUrl({ hostname: 'partners.clipdownloader.app', pathname: '/' }),
    'https://clipdownloader.app'
  );
  assert.equal(
    resolveMainSiteUrl({
      hostname: 'reseller.clipdownloader.app',
      configuredUrl: 'https://www.clipdownloader.app/',
    }),
    'https://www.clipdownloader.app'
  );

  assert.equal(resolveResellerApiBase({ hostname: 'localhost' }), DEFAULT_LICENSE_API_BASE);
  assert.equal(
    resolveResellerApiBase({ hostname: 'clip-downloader-reseller.digital-world-9896a4.workers.dev' }),
    DEFAULT_LICENSE_API_BASE
  );
  assert.equal(
    resolveResellerApiBase({ hostname: 'reseller.clipdownloader.app' }),
    'https://admin.clipdownloader.app'
  );
  assert.equal(
    resolveResellerApiBase({ hostname: 'partners.clipdownloader.com.ph' }),
    'https://admin.clipdownloader.com.ph'
  );
  assert.equal(
    resolveResellerApiBase({
      hostname: 'reseller.clipdownloader.app',
      configuredApiBase: 'https://api.clipdownloader.app/v1',
    }),
    'https://api.clipdownloader.app'
  );
});

