import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const VAULT_OBJECT_KEY = 'private/android-signing/release-keystore.v1.enc';
const ENVELOPE_AAD = Buffer.from('clip-downloader-android-keystore-v1', 'utf8');
const SAFE_BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const SAFE_ACCOUNT_PATTERN = /^[a-f0-9]{16,64}$/i;

/**
 * Picks the highest-priority stable repository secret available for encrypting/decrypting
 * the persistent Android release keystore stored in the private Cloudflare R2 bucket.
 */
export function selectWrappingSecret(env, preferredSource = null) {
  const candidates = [
    { source: 'android-vault-key', value: String(env.ANDROID_KEYSTORE_VAULT_KEY || '').trim() },
    { source: 'license-signing-key', value: String(env.LICENSE_SIGNING_PRIVATE_KEY || '').trim() },
    { source: 'tauri-signing-key', value: String(env.TAURI_SIGNING_PRIVATE_KEY || '').trim() },
  ];

  if (preferredSource) {
    const match = candidates.find((c) => c.source === preferredSource && c.value.length >= 16);
    if (match) return match;
    throw new Error(
      `Persistent Android keystore was encrypted with "${preferredSource}", but that secret is not available in this workflow run.`,
    );
  }

  const chosen = candidates.find((c) => c.value.length >= 16);
  if (!chosen) {
    throw new Error(
      'Missing stable wrapping secret (set ANDROID_KEYSTORE_BASE64, or configure LICENSE_SIGNING_PRIVATE_KEY / TAURI_SIGNING_PRIVATE_KEY / ANDROID_KEYSTORE_VAULT_KEY).',
    );
  }
  return chosen;
}

function deriveAesKey(secretValue, saltBuf) {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(secretValue, 'utf8'),
      saltBuf,
      ENVELOPE_AAD,
      32,
    ),
  );
}

/**
 * Encrypts Android release keystore material into an authenticated AES-256-GCM envelope.
 */
export function encryptKeystoreEnvelope(payload, { secretValue, keySource }) {
  if (!payload || typeof payload.keystoreB64 !== 'string' || !payload.keystoreB64) {
    throw new Error('Cannot encrypt empty Android keystore payload.');
  }
  if (!payload.storePassword || !payload.keyAlias || !payload.keyPassword) {
    throw new Error('Android keystore payload is missing credentials.');
  }
  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey(secretValue, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(ENVELOPE_AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    version: 1,
    alg: 'AES-256-GCM',
    keySource,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    certSha256: payload.certSha256 || '',
    createdAt: payload.createdAt || new Date().toISOString(),
  };
}

/**
 * Decrypts and authenticates an AES-256-GCM Android keystore envelope.
 */
export function decryptKeystoreEnvelope(envelope, env) {
  if (!envelope || envelope.version !== 1 || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported or corrupted Android keystore vault envelope.');
  }
  const { value: secretValue } = selectWrappingSecret(env, envelope.keySource);
  const salt = Buffer.from(String(envelope.salt || ''), 'base64');
  const iv = Buffer.from(String(envelope.iv || ''), 'base64');
  const tag = Buffer.from(String(envelope.tag || ''), 'base64');
  const ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');
  if (salt.length !== 32 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Malformed Android keystore vault envelope fields.');
  }

  const key = deriveAesKey(secretValue, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(ENVELOPE_AAD);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(plaintext.toString('utf8'));
  if (!parsed?.keystoreB64 || !parsed?.storePassword || !parsed?.keyAlias || !parsed?.keyPassword) {
    throw new Error('Decrypted Android keystore payload is incomplete.');
  }
  return parsed;
}

function buildObjectUrl(accountId, bucket, key) {
  const encodedKey = key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects/${encodedKey}`;
}

export function extractCertSha256(keystorePath, storePassword, keyAlias, execSyncImpl = execFileSync) {
  const out = execSyncImpl(
    'keytool',
    [
      '-list',
      '-v',
      '-keystore',
      keystorePath,
      '-alias',
      keyAlias,
      '-storepass',
      storePassword,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const match = String(out).match(/SHA256:\s*([0-9A-Fa-f:]{64,})/);
  return match ? match[1].toUpperCase() : '';
}

export function generateReleaseKeystore(keystorePath, execSyncImpl = execFileSync) {
  const storePassword = crypto.randomBytes(24).toString('base64url');
  const keyPassword = storePassword;
  const keyAlias = 'clipdownloader-release';

  fs.mkdirSync(path.dirname(keystorePath), { recursive: true });
  if (fs.existsSync(keystorePath)) {
    fs.unlinkSync(keystorePath);
  }

  execSyncImpl(
    'keytool',
    [
      '-genkeypair',
      '-keystore',
      keystorePath,
      '-storetype',
      'PKCS12',
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-alias',
      keyAlias,
      '-storepass',
      storePassword,
      '-keypass',
      keyPassword,
      '-dname',
      'CN=Clip Downloader, OU=Release, O=LipticLemon, L=Global, S=Global, C=US',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  fs.chmodSync(keystorePath, 0o600);

  const keystoreBytes = fs.readFileSync(keystorePath);
  const certSha256 = extractCertSha256(keystorePath, storePassword, keyAlias, execSyncImpl);

  return {
    keystoreB64: keystoreBytes.toString('base64'),
    storePassword,
    keyAlias,
    keyPassword,
    certSha256,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Resolves a persistent Android release keystore so every published APK shares the
 * exact same developer signing certificate (preventing "package conflicts with an
 * existing package" signature errors during in-app updates).
 */
export async function resolveAndroidKeystore({
  env = process.env,
  outputPath,
  bucket = 'autodownloader',
  requireReleaseSigning = false,
  fetchImpl = globalThis.fetch,
  execSyncImpl = execFileSync,
}) {
  if (!outputPath) {
    throw new Error('outputPath is required.');
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  // Priority 1: Explicit GitHub Actions release keystore secrets
  const explicitB64 = String(env.ANDROID_KEYSTORE_BASE64 || '').replace(/\s+/g, '');
  if (explicitB64.length > 0) {
    const storePassword = String(env.ANDROID_KEYSTORE_PASSWORD || '');
    const keyAlias = String(env.ANDROID_KEY_ALIAS || '');
    const keyPassword = String(env.ANDROID_KEY_PASSWORD || storePassword);
    if (!storePassword || !keyAlias) {
      throw new Error('ANDROID_KEYSTORE_BASE64 is set, but ANDROID_KEYSTORE_PASSWORD or ANDROID_KEY_ALIAS is missing.');
    }
    const raw = Buffer.from(explicitB64, 'base64');
    if (raw.length < 32) {
      throw new Error('ANDROID_KEYSTORE_BASE64 did not decode to a valid keystore binary.');
    }
    fs.writeFileSync(outputPath, raw, { mode: 0o600 });
    fs.chmodSync(outputPath, 0o600);
    let certSha256 = '';
    try {
      certSha256 = extractCertSha256(outputPath, storePassword, keyAlias, execSyncImpl);
    } catch {
      // Non-fatal if keytool format differs; Gradle will validate the keystore directly.
    }
    return {
      source: 'github-secrets',
      path: outputPath,
      storePassword,
      keyAlias,
      keyPassword,
      certSha256,
    };
  }

  // Priority 2: Persistent AES-256-GCM encrypted keystore in private Cloudflare R2 bucket
  const apiToken = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();

  if (apiToken && SAFE_ACCOUNT_PATTERN.test(accountId) && SAFE_BUCKET_PATTERN.test(bucket)) {
    const url = buildObjectUrl(accountId, bucket, VAULT_OBJECT_KEY);
    const authHeaders = { Authorization: `Bearer ${apiToken}` };

    const getRes = await fetchImpl(url, { method: 'GET', headers: authHeaders });
    if (getRes.ok) {
      const envelope = await getRes.json();
      const payload = decryptKeystoreEnvelope(envelope, env);
      const raw = Buffer.from(payload.keystoreB64, 'base64');
      fs.writeFileSync(outputPath, raw, { mode: 0o600 });
      fs.chmodSync(outputPath, 0o600);
      return {
        source: 'r2-vault-existing',
        path: outputPath,
        storePassword: payload.storePassword,
        keyAlias: payload.keyAlias,
        keyPassword: payload.keyPassword,
        certSha256: payload.certSha256 || envelope.certSha256 || '',
      };
    }

    if (getRes.status === 404) {
      const { source: keySource, value: secretValue } = selectWrappingSecret(env);
      const created = generateReleaseKeystore(outputPath, execSyncImpl);
      const envelope = encryptKeystoreEnvelope(created, { secretValue, keySource });
      const putRes = await fetchImpl(url, {
        method: 'PUT',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(envelope, null, 2),
      });
      if (!putRes.ok) {
        const errBody = await putRes.text().catch(() => '');
        throw new Error(
          `Failed to persist newly generated Android release keystore to private R2 vault (HTTP ${putRes.status}): ${errBody.slice(0, 300)}`,
        );
      }
      return {
        source: 'r2-vault-created',
        path: outputPath,
        storePassword: created.storePassword,
        keyAlias: created.keyAlias,
        keyPassword: created.keyPassword,
        certSha256: created.certSha256,
      };
    }

    const errText = await getRes.text().catch(() => '');
    throw new Error(`Failed to fetch persistent Android keystore from R2 (HTTP ${getRes.status}): ${errText.slice(0, 300)}`);
  }

  if (requireReleaseSigning) {
    throw new Error(
      'Refusing to publish an Android release APK without a persistent signing keystore. Configure ANDROID_KEYSTORE_BASE64 or CLOUDFLARE_API_TOKEN + LICENSE_SIGNING_PRIVATE_KEY/TAURI_SIGNING_PRIVATE_KEY.',
    );
  }

  return {
    source: 'debug-fallback',
    path: '',
    storePassword: '',
    keyAlias: '',
    keyPassword: '',
    certSha256: '',
  };
}

function appendGithubEnv(envFile, entries) {
  if (!envFile) return;
  const lines = [];
  for (const [k, v] of Object.entries(entries)) {
    const cleanVal = String(v ?? '').replace(/[\r\n]/g, '');
    lines.push(`${k}=${cleanVal}`);
  }
  fs.appendFileSync(envFile, `${lines.join('\n')}\n`, 'utf8');
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const runnerTemp = process.env.RUNNER_TEMP || '/tmp';
  const outputPath = path.join(runnerTemp, 'clipdownloader-release-keystore.jks');
  const requireReleaseSigning = String(process.env.REQUIRE_RELEASE_SIGNING || '').toLowerCase() === 'true';
  const bucket = process.env.R2_BUCKET || 'autodownloader';

  const resolved = await resolveAndroidKeystore({
    env: process.env,
    outputPath,
    bucket,
    requireReleaseSigning,
  });

  if (resolved.storePassword) {
    console.log(`::add-mask::${resolved.storePassword}`);
  }
  if (resolved.keyPassword && resolved.keyPassword !== resolved.storePassword) {
    console.log(`::add-mask::${resolved.keyPassword}`);
  }

  if (resolved.path) {
    appendGithubEnv(process.env.GITHUB_ENV, {
      ANDROID_KEYSTORE_PATH: resolved.path,
      ANDROID_KEYSTORE_PASSWORD: resolved.storePassword,
      ANDROID_KEY_ALIAS: resolved.keyAlias,
      ANDROID_KEY_PASSWORD: resolved.keyPassword,
    });
  }

  appendGithubEnv(process.env.GITHUB_OUTPUT, {
    source: resolved.source,
    path: resolved.path,
    cert_sha256: resolved.certSha256,
  });

  console.log(
    `[android-signing] Resolved signing config via ${resolved.source}${resolved.certSha256 ? ` (Cert SHA-256: ${resolved.certSha256})` : ''}.`,
  );
}
