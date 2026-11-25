import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CLOUDFLARE_ACCOUNT_ID = '9896a4c0c345223437f41149b497c25e';
export const R2_BUCKET_NAME = 'autodownloader';

function toBase64Url(base64) {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function extractXmlTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>\\s*([^<]+?)\\s*</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

export function parseMinisignPubkey(pubkeyBase64) {
  const decodedText = Buffer.from(pubkeyBase64.trim(), 'base64').toString('utf8').trim();
  const lines = decodedText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error('Public key in tauri.conf.json is not a valid 2-line minisign public key.');
  }
  const raw = Buffer.from(lines[1], 'base64');
  if (raw.length !== 42) {
    throw new Error(`Unexpected minisign public key byte length: ${raw.length}`);
  }
  const alg = raw.subarray(0, 2).toString('ascii');
  const keyId = Buffer.from(raw.subarray(2, 10)).reverse().toString('hex').toUpperCase();
  const publicKeyBytes = raw.subarray(10, 42);
  return { alg, keyId, publicKeyBytes };
}

export function parseMinisignSignature(sigContent) {
  const trimmed = sigContent.trim();
  const decoded = trimmed.includes('untrusted comment:')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8').trim();
  const lines = decoded.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error('Generated signature is not a valid minisign signature.');
  }
  const raw = Buffer.from(lines[1], 'base64');
  if (raw.length !== 74) {
    throw new Error(`Unexpected minisign signature byte length: ${raw.length}`);
  }
  const alg = raw.subarray(0, 2).toString('ascii');
  const keyId = Buffer.from(raw.subarray(2, 10)).reverse().toString('hex').toUpperCase();
  const sigBytes = raw.subarray(10, 74);
  return { alg, keyId, sigBytes };
}

export function verifyRsaXmlPrivateKeyAgainstPublicXml(privateXml, publicXml) {
  const expectedModulus = extractXmlTag(publicXml, 'Modulus');
  const expectedExponent = extractXmlTag(publicXml, 'Exponent');
  if (!expectedModulus || !expectedExponent) {
    throw new Error('update-public-key.xml is missing Modulus or Exponent.');
  }

  const tags = ['Modulus', 'Exponent', 'D', 'P', 'Q', 'DP', 'DQ', 'InverseQ'];
  const values = {};
  for (const tag of tags) {
    const val = extractXmlTag(privateXml, tag);
    if (!val) {
      throw new Error(`UPDATE_SIGNING_KEY_XML is missing <${tag}>.`);
    }
    values[tag] = val;
  }

  if (values.Modulus !== expectedModulus || values.Exponent !== expectedExponent) {
    throw new Error('UPDATE_SIGNING_KEY_XML does not match the public key in update-public-key.xml.');
  }

  const modulusBits = Buffer.from(values.Modulus, 'base64').length * 8;
  if (modulusBits < 3072) {
    throw new Error(`RSA key size is ${modulusBits} bits; at least 3072 bits are required.`);
  }

  const privateKey = crypto.createPrivateKey({
    key: {
      kty: 'RSA',
      n: toBase64Url(values.Modulus),
      e: toBase64Url(values.Exponent),
      d: toBase64Url(values.D),
      p: toBase64Url(values.P),
      q: toBase64Url(values.Q),
      dp: toBase64Url(values.DP),
      dq: toBase64Url(values.DQ),
      qi: toBase64Url(values.InverseQ),
    },
    format: 'jwk',
  });

  const publicKey = crypto.createPublicKey({
    key: {
      kty: 'RSA',
      n: toBase64Url(expectedModulus),
      e: toBase64Url(expectedExponent),
    },
    format: 'jwk',
  });

  const probe = Buffer.from('clip-downloader-secret-verification-probe', 'utf8');
  const signature = crypto.sign('RSA-SHA256', probe, privateKey);
  const ok = crypto.verify('RSA-SHA256', probe, publicKey, signature);
  if (!ok) {
    throw new Error('RSA sign/verify self-test failed.');
  }
  return { bits: modulusBits };
}

export async function verifyCloudflareToken(
  token,
  accountId = CLOUDFLARE_ACCOUNT_ID,
  bucketName = R2_BUCKET_NAME,
  fetchImpl = fetch
) {
  if (!token || !token.trim()) {
    return { status: 'FAIL', detail: 'Secret is empty or not set.' };
  }
  const headers = { Authorization: `Bearer ${token.trim()}` };

  const verifyResp = await fetchImpl('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers });
  const verifyJson = await verifyResp.json().catch(() => null);
  if (!verifyResp.ok || !verifyJson?.success || verifyJson?.result?.status !== 'active') {
    const msg = verifyJson?.errors?.[0]?.message || `HTTP ${verifyResp.status}`;
    return { status: 'FAIL', detail: `Token rejected by Cloudflare (${msg}).` };
  }

  const checks = [];
  const r2Resp = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucketName}`,
    { headers }
  );
  if (r2Resp.ok) {
    checks.push(`R2 bucket "${bucketName}" accessible`);
  } else {
    return {
      status: 'FAIL',
      detail: `Token is active, but cannot access R2 bucket "${bucketName}" (HTTP ${r2Resp.status}). Ensure Workers R2 Storage permission is granted.`,
    };
  }

  const workersResp = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts`,
    { headers }
  );
  if (workersResp.ok) {
    checks.push('Workers API accessible');
  } else {
    return {
      status: 'FAIL',
      detail: `Token is active, but cannot access Workers API (HTTP ${workersResp.status}). Ensure Workers Scripts Edit permission is granted.`,
    };
  }

  return { status: 'PASS', detail: `Active token (${checks.join(', ')}).` };
}

export function verifyTauriSigningKey(privateKey, password, tauriConfPath) {
  if (!privateKey || !privateKey.trim()) {
    return { status: 'FAIL', detail: 'Secret is empty or not set.' };
  }
  const confRaw = fs.readFileSync(tauriConfPath, 'utf8').replace(/^\uFEFF/, '');
  const conf = JSON.parse(confRaw);
  const pubkey = conf?.plugins?.updater?.pubkey;
  if (!pubkey) {
    return { status: 'FAIL', detail: 'plugins.updater.pubkey is missing in v2/src-tauri/tauri.conf.json.' };
  }
  const expected = parseMinisignPubkey(pubkey);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-sign-check-'));
  const probeFile = path.join(tmpDir, 'probe.bin');
  fs.writeFileSync(probeFile, 'clip-downloader-tauri-signer-check');

  try {
    execFileSync(
      'npx',
      ['--yes', '@tauri-apps/cli@^2.2.0', 'signer', 'sign', probeFile],
      {
        env: {
          ...process.env,
          TAURI_SIGNING_PRIVATE_KEY: privateKey.trim(),
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password ?? '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    const sigPath = `${probeFile}.sig`;
    if (!fs.existsSync(sigPath)) {
      return { status: 'FAIL', detail: 'Tauri signer ran but did not produce a .sig file.' };
    }
    const sigContent = fs.readFileSync(sigPath, 'utf8');
    const parsedSig = parseMinisignSignature(sigContent);

    if (parsedSig.keyId !== expected.keyId) {
      return {
        status: 'FAIL',
        detail: `Private key ID (${parsedSig.keyId}) does NOT match pubkey ID (${expected.keyId}) in v2/src-tauri/tauri.conf.json.`,
      };
    }

    return {
      status: 'PASS',
      detail: `Valid key; signed probe file and matched pubkey ID ${expected.keyId} in tauri.conf.json.`,
    };
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const msg = stderr || (err instanceof Error ? err.message : String(err));
    const safeMsg = msg.split(/\r?\n/).slice(-3).join(' ').slice(0, 240);
    return {
      status: 'FAIL',
      detail: `Failed to sign with TAURI_SIGNING_PRIVATE_KEY (${safeMsg}). Check key format or password.`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const results = [];

  // 1. CLOUDFLARE_API_TOKEN
  const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() || CLOUDFLARE_ACCOUNT_ID;
  const cfResult = await verifyCloudflareToken(process.env.CLOUDFLARE_API_TOKEN, cfAccountId);
  results.push({ name: 'CLOUDFLARE_API_TOKEN', ...cfResult });

  // 2. TAURI_SIGNING_PRIVATE_KEY (+ optional password)
  const tauriResult = verifyTauriSigningKey(
    process.env.TAURI_SIGNING_PRIVATE_KEY,
    process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '',
    path.resolve('v2/src-tauri/tauri.conf.json')
  );
  results.push({ name: 'TAURI_SIGNING_PRIVATE_KEY', ...tauriResult });

  // 3. UPDATE_SIGNING_KEY_XML (v1 — optional unless set or explicitly required)
  const v1Key = process.env.UPDATE_SIGNING_KEY_XML;
  const requireV1 = process.env.REQUIRE_V1_KEY === 'true';
  if (!v1Key || !v1Key.trim()) {
    results.push({
      name: 'UPDATE_SIGNING_KEY_XML',
      status: requireV1 ? 'FAIL' : 'SKIP',
      detail: requireV1
        ? 'Secret is empty or not set (required because require_v1_key=true).'
        : 'Not set (optional — only needed if publishing v1 releases).',
    });
  } else {
    try {
      const pubXml = fs.readFileSync(path.resolve('update-public-key.xml'), 'utf8');
      const { bits } = verifyRsaXmlPrivateKeyAgainstPublicXml(v1Key, pubXml);
      results.push({
        name: 'UPDATE_SIGNING_KEY_XML',
        status: 'PASS',
        detail: `Valid ${bits}-bit RSA private key; sign/verify passed against update-public-key.xml.`,
      });
    } catch (err) {
      results.push({
        name: 'UPDATE_SIGNING_KEY_XML',
        status: 'FAIL',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const lines = [
    '## GitHub Secrets Verification Summary',
    '',
    '| Secret | Status | Details |',
    '| --- | --- | --- |',
    ...results.map((r) => `| \`${r.name}\` | **${r.status}** | ${r.detail.replace(/\|/g, '\\|')} |`),
  ];
  const report = lines.join('\n') + '\n';
  console.log(report);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report, 'utf8');
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  if (failed.length > 0) {
    console.error(`${failed.length} secret check(s) failed.`);
    process.exit(1);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
