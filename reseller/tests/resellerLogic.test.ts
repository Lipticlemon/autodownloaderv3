import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDashboardMetrics,
  createDemoStore,
  escapeHtml,
  filterLicenses,
  getLicenseStatus,
  sanitizeExternalUrl,
  validateCustomerLicenseInput,
  validateResellerKeyFormat,
  type ResellerProfile,
} from '../src/resellerLogic';

const sampleProfile: ResellerProfile = {
  id: 'RSL-00000000-0000-4000-8000-000000000001',
  name: 'Partner Hub',
  contact: 'partner@example.com',
  creditsTotal: 10,
  creditsUsed: 8,
  creditsRemaining: 2,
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

test('validateCustomerLicenseInput enforces credit quota, max days, max devices, and lifetime policy', () => {
  assert.equal(
    validateCustomerLicenseInput({ label: 'Client A', maxDevices: 2, days: 90 }, sampleProfile, {
      mode: 'create',
    }).ok,
    true
  );

  // Exceeds maxDaysPerKey
  const overDays = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 365 }, sampleProfile, {
    mode: 'create',
  });
  assert.equal(overDays.ok, false);
  assert.match(overDays.error || '', /90 days/);

  // Lifetime disallowed
  const noLife = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 0 }, sampleProfile, {
    mode: 'create',
  });
  assert.equal(noLife.ok, false);
  assert.match(noLife.error || '', /Lifetime/i);

  // Exceeds maxDevicesPerKey
  const overDev = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 4, days: 30 }, sampleProfile, {
    mode: 'create',
  });
  assert.equal(overDev.ok, false);

  // Exhausted credits
  const emptyCredits = validateCustomerLicenseInput(
    { label: 'Client A', maxDevices: 1, days: 30 },
    { ...sampleProfile, creditsUsed: 10, creditsRemaining: 0 },
    { mode: 'create' }
  );
  assert.equal(emptyCredits.ok, false);
  assert.match(emptyCredits.error || '', /0 customer key credits/);

  // Edit cannot lower maxDevices below active devices
  const belowActive = validateCustomerLicenseInput({ label: 'Client A', maxDevices: 1, days: 30 }, sampleProfile, {
    mode: 'edit',
    activeDeviceCount: 2,
  });
  assert.equal(belowActive.ok, false);
});

test('getLicenseStatus, filterLicenses, and computeDashboardMetrics work accurately', () => {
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
  assert.equal(metrics.creditsRemaining, 19);
  assert.equal(metrics.totalIssued, 6);
  assert.equal(metrics.activeDevices, 6);
  assert.equal(metrics.pendingResets, 1);
});

test('DemoStore creates CD- keys, decrements credits, and clears devices when approving reset', () => {
  const store = createDemoStore(Date.parse('2026-06-01T12:00:00.000Z'));
  const before = store.getDashboard();
  const created = store.createLicense({ label: 'Client Studio Alpha', maxDevices: 2, days: 30 });

  assert.match(created.key, /^CD-[A-Za-z0-9]{32}$/);
  assert.equal(created.reseller.creditsRemaining, before.reseller.creditsRemaining - 1);

  const afterCreate = store.getDashboard();
  assert.equal(afterCreate.licenses.length, before.licenses.length + 1);
  assert.equal(afterCreate.licenses[0].label, 'Client Studio Alpha');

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
