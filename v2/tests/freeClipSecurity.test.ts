import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FreePermitVault,
  hashDownloadUrl,
  MAX_FREE_PERMIT_TTL_MS,
  sealReferralState,
  sha256Hex,
  validateFreeClipDownloadRequest,
  verifyReferralState,
} from '../src/freeClipSecurity';
import { isDevToolsShortcut, shouldBlockContextMenu } from '../src/antiTamper';
import { ReferralStatus, webRuntime } from '../src/webRuntime';

function makeBaseStatus(overrides: Partial<ReferralStatus> = {}): ReferralStatus {
  return {
    enabled: true,
    code: 'REF-CLIP26',
    referredBy: null,
    starterClips: 2,
    bonusCredits: 0,
    usedCredits: 0,
    remainingClips: 2,
    referralsCount: 0,
    referrerRewardClips: 5,
    refereeRewardClips: 3,
    maxReferralsPerAccount: 50,
    ...overrides,
  };
}

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    key(index: number): string | null {
      return [...store.keys()][index] ?? null;
    },
    get length(): number {
      return store.size;
    },
  };
  const previous = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return {
    store,
    restore() {
      if (previous === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: previous,
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

test('sha256Hex matches standard NIST SHA-256 test vectors', () => {
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.equal(
    sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
});

test('sealReferralState and verifyReferralState accept valid envelopes and reject tampering', () => {
  const bindingKey = 'test-device-binding-key';
  const base = makeBaseStatus();
  const afterOneUse = makeBaseStatus({ usedCredits: 1, remainingClips: 1 });
  const sealed = sealReferralState(afterOneUse, 1, bindingKey);

  // Valid sealed envelope verifies cleanly
  const ok = verifyReferralState(JSON.stringify(sealed), base, 1, bindingKey);
  assert.equal(ok.tampered, false);
  assert.equal(ok.status.remainingClips, 1);
  assert.equal(ok.floorUsed, 1);

  // Tamper 1: Inflate starterClips / remainingClips in stored JSON
  const inflated = structuredClone(sealed);
  inflated.data.starterClips = 999;
  inflated.data.remainingClips = 998;
  const resInflated = verifyReferralState(JSON.stringify(inflated), base, 1, bindingKey);
  assert.equal(resInflated.tampered, true);
  assert.equal(resInflated.status.remainingClips, 1);
  assert.equal(resInflated.status.starterClips, 2);

  // Tamper 2: Roll back usedCredits below monotonic floor
  const rolledBack = sealReferralState(makeBaseStatus({ usedCredits: 0, remainingClips: 2 }), 0, bindingKey);
  const resRollback = verifyReferralState(JSON.stringify(rolledBack), base, 1, bindingKey);
  assert.equal(resRollback.tampered, true);
  assert.equal(resRollback.status.usedCredits, 1);
  assert.equal(resRollback.status.remainingClips, 1);

  // Tamper 3: Unsealed raw JSON overwrite (classic DevTools localStorage edit)
  const rawOverwrite = JSON.stringify({
    starterClips: 999,
    bonusCredits: 999,
    usedCredits: 0,
    remainingClips: 1998,
  });
  const resRaw = verifyReferralState(rawOverwrite, base, 2, bindingKey);
  assert.equal(resRaw.tampered, true);
  assert.equal(resRaw.status.remainingClips, 0);
  assert.equal(resRaw.status.usedCredits, 2);

  // Tamper 4: Forged binding key
  const wrongKey = sealReferralState(makeBaseStatus({ bonusCredits: 50, remainingClips: 52 }), 0, 'wrong-key');
  const resWrongKey = verifyReferralState(JSON.stringify(wrongKey), base, 0, bindingKey);
  assert.equal(resWrongKey.tampered, true);
  assert.equal(resWrongKey.status.remainingClips, 2);
});

test('validateFreeClipDownloadRequest allows single videos and blocks playlists', () => {
  assert.doesNotThrow(() =>
    validateFreeClipDownloadRequest({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      playlist: false,
    })
  );
  assert.throws(
    () =>
      validateFreeClipDownloadRequest({
        url: 'https://www.youtube.com/playlist?list=PL123',
        playlist: true,
      }),
    /Playlist downloads require an active license key/i
  );
  assert.throws(
    () => validateFreeClipDownloadRequest({ url: '   ', playlist: false }),
    /Enter a valid video link/i
  );
});

test('FreePermitVault enforces single-use, URL-bound, non-replayable, TTL, and concurrency locks', () => {
  const vault = new FreePermitVault('unit-test-secret');
  const urlA = 'https://www.youtube.com/watch?v=abc123';
  const urlB = 'https://www.youtube.com/watch?v=different999';
  const t0 = 1_700_000_000_000;

  // Cannot consume without an issued permit
  assert.throws(() => vault.consume(urlA, t0), /FREE_CLIP_UNAUTHORIZED/);

  // URL swap is rejected and invalidates the permit
  vault.issue(urlA, t0);
  assert.throws(() => vault.consume(urlB, t0 + 1000), /FREE_CLIP_URL_MISMATCH/);
  assert.throws(() => vault.consume(urlA, t0 + 1500), /FREE_CLIP_UNAUTHORIZED/);

  // Expired permit is rejected
  vault.issue(urlA, t0);
  assert.throws(
    () => vault.consume(urlA, t0 + MAX_FREE_PERMIT_TTL_MS + 1),
    /FREE_CLIP_EXPIRED/
  );

  // Clock rollback beyond 5s skew is rejected
  vault.issue(urlA, t0);
  assert.throws(() => vault.consume(urlA, t0 - 10_000), /FREE_CLIP_EXPIRED/);

  // Valid consume succeeds once, blocks concurrent download, and blocks replay
  const issued = vault.issue(urlA, t0);
  assert.equal(issued.urlHash, hashDownloadUrl(urlA));
  const consumed = vault.consume(urlA, t0 + 500);
  assert.equal(consumed.nonce, issued.nonce);

  // Concurrent attempt while in-flight is rejected
  vault.issue(urlB, t0 + 600);
  assert.throws(() => vault.consume(urlB, t0 + 700), /FREE_CLIP_CONCURRENT/);

  // After releasing in-flight, the new permit works and cannot be replayed
  vault.releaseInFlight();
  assert.doesNotThrow(() => vault.consume(urlB, t0 + 800));
  vault.releaseInFlight();
  assert.throws(() => vault.consume(urlB, t0 + 900), /FREE_CLIP_UNAUTHORIZED/);
});

test('webRuntime free mode blocks direct bypasses, playlists, and localStorage credit inflation', async () => {
  const storage = installMemoryLocalStorage();
  webRuntime.setPreviewAccessMode('referral');
  webRuntime.setPreviewUpdateLockout(null);

  try {
    const initial = await webRuntime.getReferralStatus();
    assert.equal(initial.remainingClips, 2);

    const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    // Direct startDownload without consuming a free clip credit must fail
    await assert.rejects(
      () =>
        webRuntime.startDownload({
          id: 'free-bypass-1',
          url,
          folder: '/Clips',
          quality: '1080p',
          audio_only: false,
          playlist: false,
          file_name: null,
        }),
      /FREE_CLIP_UNAUTHORIZED/
    );

    // Playlist download in free mode must fail
    await assert.rejects(
      () =>
        webRuntime.startDownload({
          id: 'free-playlist-1',
          url,
          folder: '/Clips',
          quality: '1080p',
          audio_only: false,
          playlist: true,
          file_name: null,
        }),
      /Playlist downloads require an active license key/i
    );

    // Legitimate flow: consume 1 credit -> download 1 single video
    const afterConsume = await webRuntime.consumeReferralCredit(url);
    assert.equal(afterConsume.remainingClips, 1);
    assert.equal(afterConsume.usedCredits, 1);

    await webRuntime.startDownload({
      id: 'free-legit-1',
      url,
      folder: '/Clips',
      quality: '1080p',
      audio_only: false,
      playlist: false,
      file_name: null,
    });

    // Attempting a second download without consuming another credit must fail
    await assert.rejects(
      () =>
        webRuntime.startDownload({
          id: 'free-replay-1',
          url,
          folder: '/Clips',
          quality: '1080p',
          audio_only: false,
          playlist: false,
          file_name: null,
        }),
      /FREE_CLIP_UNAUTHORIZED/
    );

    // Tamper with localStorage directly to fake 1998 free clips
    storage.store.set(
      'clip_downloader_v2_referral',
      JSON.stringify({
        starterClips: 999,
        bonusCredits: 999,
        usedCredits: 0,
        remainingClips: 1998,
      })
    );

    // Next read rejects tampered state, preserves monotonic used floor (1 used -> 1 remaining), and records warning
    const verified = await webRuntime.getReferralStatus();
    assert.equal(verified.remainingClips, 1);
    assert.equal(verified.usedCredits, 1);
    const warning = webRuntime.consumeTamperWarning();
    assert.ok(warning && warning.length > 0);
  } finally {
    webRuntime.setPreviewAccessMode('licensed');
    storage.restore();
  }
});

test('antiTamper blocks DevTools hotkeys and non-input right-click menus while keeping paste inputs usable', () => {
  assert.equal(isDevToolsShortcut({ key: 'F12', ctrlKey: false, shiftKey: false, metaKey: false }), true);
  assert.equal(isDevToolsShortcut({ key: 'I', ctrlKey: true, shiftKey: true, metaKey: false }), true);
  assert.equal(isDevToolsShortcut({ key: 'j', ctrlKey: false, shiftKey: true, metaKey: true }), true);
  assert.equal(isDevToolsShortcut({ key: 'u', ctrlKey: true, shiftKey: false, metaKey: false }), true);
  assert.equal(isDevToolsShortcut({ key: 'v', ctrlKey: true, shiftKey: false, metaKey: false }), false);
  assert.equal(isDevToolsShortcut({ key: 'c', ctrlKey: true, shiftKey: false, metaKey: false }), false);

  assert.equal(shouldBlockContextMenu('DIV', false), true);
  assert.equal(shouldBlockContextMenu('BUTTON', false), true);
  assert.equal(shouldBlockContextMenu('INPUT', false), false);
  assert.equal(shouldBlockContextMenu('TEXTAREA', false), false);
  assert.equal(shouldBlockContextMenu('DIV', true), false);
});

