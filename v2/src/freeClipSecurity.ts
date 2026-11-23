import type { DownloadRequest, ReferralStatus } from './webRuntime';

export const MAX_FREE_PERMIT_TTL_MS = 90_000;
export const DEFAULT_MAX_STARTER_CLIPS = 2;

export interface SealedReferralEnvelope {
  v: 2;
  data: ReferralStatus;
  floorUsed: number;
  seal: string;
}

export interface VerifiedReferralResult {
  status: ReferralStatus;
  floorUsed: number;
  tampered: boolean;
  reason?: string;
}

export interface FreeDownloadPermit {
  nonce: string;
  urlHash: string;
  issuedAtMs: number;
  expiresAtMs: number;
  signature: string;
}

/**
 * Pure deterministic 256-bit digest (SHA-256) that works synchronously in both
 * browser runtimes and Node.js test environments without external dependencies.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function hashDownloadUrl(rawUrl: string): string {
  const normalized = new URL(rawUrl.trim()).toString();
  return sha256Hex(`clip-url-v1|${normalized}`);
}

function canonicalReferralSealInput(status: ReferralStatus, floorUsed: number, bindingKey: string): string {
  return [
    'clip-free-seal-v2',
    bindingKey,
    status.enabled ? '1' : '0',
    status.code,
    status.referredBy ?? '',
    String(status.starterClips),
    String(status.bonusCredits),
    String(status.usedCredits),
    String(status.remainingClips),
    String(status.referralsCount),
    String(status.referrerRewardClips),
    String(status.refereeRewardClips),
    String(status.maxReferralsPerAccount),
    String(floorUsed),
  ].join('|');
}

export function sealReferralState(
  status: ReferralStatus,
  floorUsed: number,
  bindingKey: string
): SealedReferralEnvelope {
  const safeUsed = Math.max(0, Math.floor(status.usedCredits), Math.floor(floorUsed));
  const safeStarter = Math.max(0, Math.min(DEFAULT_MAX_STARTER_CLIPS, Math.floor(status.starterClips)));
  const maxBonus = status.maxReferralsPerAccount * status.referrerRewardClips + status.refereeRewardClips;
  const safeBonus = Math.max(0, Math.min(maxBonus, Math.floor(status.bonusCredits)));
  const normalized: ReferralStatus = {
    ...status,
    starterClips: safeStarter,
    bonusCredits: safeBonus,
    usedCredits: safeUsed,
    remainingClips: Math.max(0, safeStarter + safeBonus - safeUsed),
  };
  const safeFloor = Math.max(safeUsed, Math.floor(floorUsed));
  const seal = sha256Hex(canonicalReferralSealInput(normalized, safeFloor, bindingKey));
  return {
    v: 2,
    data: normalized,
    floorUsed: safeFloor,
    seal,
  };
}

/**
 * Verifies a stored referral envelope against its cryptographic integrity seal,
 * immutable starter/bonus ceilings, and monotonic used-credit floor.
 * Any manual edit to inflate starterClips/bonusCredits or roll back usedCredits
 * is detected and rejected immediately.
 */
export function verifyReferralState(
  rawJson: string | null,
  fallbackBase: ReferralStatus,
  monotonicFloorUsed: number,
  bindingKey: string
): VerifiedReferralResult {
  const safeFloor = Math.max(0, Math.floor(monotonicFloorUsed));
  const safeFallback: ReferralStatus = {
    ...fallbackBase,
    usedCredits: Math.max(fallbackBase.usedCredits, safeFloor),
    remainingClips: Math.max(
      0,
      fallbackBase.starterClips + fallbackBase.bonusCredits - Math.max(fallbackBase.usedCredits, safeFloor)
    ),
  };

  if (!rawJson) {
    return { status: safeFallback, floorUsed: safeFloor, tampered: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Stored free clip data was corrupted and has been reset to your verified balance.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Invalid free clip storage structure detected.',
    };
  }

  const envelope = parsed as Partial<SealedReferralEnvelope>;
  if (
    envelope.v !== 2 ||
    !envelope.data ||
    typeof envelope.data !== 'object' ||
    typeof envelope.seal !== 'string' ||
    typeof envelope.floorUsed !== 'number'
  ) {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Unverified free clip balance modification was blocked.',
    };
  }

  const data = envelope.data as ReferralStatus;
  const maxBonus =
    fallbackBase.maxReferralsPerAccount * fallbackBase.referrerRewardClips +
    fallbackBase.refereeRewardClips;

  // Hard invariant checks: no negative credits, no inflated starter/bonus, no rolled-back usage
  if (
    !Number.isInteger(data.starterClips) ||
    data.starterClips < 0 ||
    data.starterClips > fallbackBase.starterClips ||
    !Number.isInteger(data.bonusCredits) ||
    data.bonusCredits < 0 ||
    data.bonusCredits > maxBonus ||
    !Number.isInteger(data.usedCredits) ||
    data.usedCredits < 0 ||
    data.usedCredits < safeFloor ||
    !Number.isInteger(envelope.floorUsed) ||
    envelope.floorUsed < safeFloor ||
    !Number.isInteger(data.referralsCount) ||
    data.referralsCount < 0 ||
    data.referralsCount > fallbackBase.maxReferralsPerAccount ||
    data.code !== fallbackBase.code
  ) {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Tampered free clip credit values were rejected.',
    };
  }

  // Recompute expected seal and compare strictly
  const expectedSeal = sha256Hex(canonicalReferralSealInput(data, envelope.floorUsed, bindingKey));
  if (expectedSeal !== envelope.seal) {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Free clip integrity check failed — balance restored to verified state.',
    };
  }

  const computedRemaining = Math.max(0, data.starterClips + data.bonusCredits - data.usedCredits);
  if (data.remainingClips !== computedRemaining) {
    return {
      status: safeFallback,
      floorUsed: safeFloor,
      tampered: true,
      reason: 'Free clip balance mismatch detected and rejected.',
    };
  }

  return {
    status: data,
    floorUsed: Math.max(safeFloor, data.usedCredits, envelope.floorUsed),
    tampered: false,
  };
}

export function validateFreeClipDownloadRequest(
  req: Pick<DownloadRequest, 'url' | 'playlist'>
): void {
  if (req.playlist) {
    throw new Error('Playlist downloads require an active license key. Free clips apply to single videos only.');
  }
  const trimmed = (req.url ?? '').trim();
  if (!trimmed) {
    throw new Error('Enter a valid video link before using a free clip credit.');
  }
}

/**
 * In-memory, single-use, URL-bound, non-replayable permit vault for free clip downloads.
 * Prevents bypassing consumeReferralCredit(), replaying permits, reusing a permit for
 * another URL, or launching concurrent free downloads on a single credit.
 */
export class FreePermitVault {
  private readonly sessionSecret: string;
  private activePermit: FreeDownloadPermit | null = null;
  private readonly consumedNonces = new Set<string>();
  private inFlight = false;

  constructor(sessionSecret?: string) {
    this.sessionSecret =
      sessionSecret ||
      sha256Hex(`vault|${Date.now()}|${Math.random().toString(36).slice(2)}|${Math.random().toString(36).slice(2)}`);
  }

  private sign(nonce: string, urlHash: string, issuedAtMs: number, expiresAtMs: number): string {
    return sha256Hex(`free-permit-v1|${this.sessionSecret}|${nonce}|${urlHash}|${issuedAtMs}|${expiresAtMs}`);
  }

  issue(rawUrl: string, nowMs: number = Date.now()): FreeDownloadPermit {
    const urlHash = hashDownloadUrl(rawUrl);
    const nonce = sha256Hex(`nonce|${nowMs}|${Math.random()}|${urlHash}`).slice(0, 32);
    const expiresAtMs = nowMs + MAX_FREE_PERMIT_TTL_MS;
    const signature = this.sign(nonce, urlHash, nowMs, expiresAtMs);
    const permit: FreeDownloadPermit = {
      nonce,
      urlHash,
      issuedAtMs: nowMs,
      expiresAtMs,
      signature,
    };
    this.activePermit = permit;
    return permit;
  }

  consume(rawUrl: string, nowMs: number = Date.now()): FreeDownloadPermit {
    if (this.inFlight) {
      throw new Error('FREE_CLIP_CONCURRENT: Only one free clip download can run at a time.');
    }
    const permit = this.activePermit;
    this.activePermit = null;
    if (!permit) {
      throw new Error('FREE_CLIP_UNAUTHORIZED: A verified free clip credit is required before downloading.');
    }
    if (this.consumedNonces.has(permit.nonce)) {
      throw new Error('FREE_CLIP_REPLAY: This free clip permit has already been used.');
    }
    if (nowMs > permit.expiresAtMs || nowMs + 5_000 < permit.issuedAtMs) {
      throw new Error('FREE_CLIP_EXPIRED: Your free clip permit expired. Please start the download again.');
    }
    const urlHash = hashDownloadUrl(rawUrl);
    if (permit.urlHash !== urlHash) {
      throw new Error('FREE_CLIP_URL_MISMATCH: Free clip permit does not match the requested video link.');
    }
    const expectedSig = this.sign(permit.nonce, permit.urlHash, permit.issuedAtMs, permit.expiresAtMs);
    if (permit.signature !== expectedSig) {
      throw new Error('FREE_CLIP_TAMPERED: Free clip permit signature verification failed.');
    }
    this.consumedNonces.add(permit.nonce);
    if (this.consumedNonces.size > 512) {
      const oldest = this.consumedNonces.values().next().value;
      if (oldest) this.consumedNonces.delete(oldest);
    }
    this.inFlight = true;
    return permit;
  }

  releaseInFlight(): void {
    this.inFlight = false;
  }

  clear(): void {
    this.activePermit = null;
    this.inFlight = false;
  }
}
