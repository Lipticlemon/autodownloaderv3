import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const enc = new TextEncoder();

function fromStdB64(str) {
  return Uint8Array.from(Buffer.from(str, 'base64'));
}

function toStdB64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

export function canonicalManifestMessage({ version, windowsUrl, engineSha256 = '', pubDate = '' }) {
  return `clip-manifest-v1|${String(version || '').trim()}|${String(windowsUrl || '').trim()}|${String(engineSha256 || '').trim().toLowerCase()}|${String(pubDate || '').trim()}`;
}

export async function signUpdateManifest(manifest, privateKeyB64) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Manifest must be a JSON object.');
  }
  if (typeof privateKeyB64 !== 'string' || !privateKeyB64.trim()) {
    throw new Error('LICENSE_SIGNING_PRIVATE_KEY is required to sign update manifests.');
  }
  const cleaned = privateKeyB64.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', fromStdB64(cleaned), { name: 'Ed25519' }, false, ['sign']);
  const windowsUrl = manifest?.platforms?.['windows-x86_64']?.url || manifest?.url || '';
  const engineSha256 = typeof manifest.engineSha256 === 'string' ? manifest.engineSha256.trim().toLowerCase() : '';
  const pubDate = typeof manifest.pub_date === 'string' ? manifest.pub_date.trim() : '';
  const canonical = canonicalManifestMessage({
    version: manifest.version,
    windowsUrl,
    engineSha256,
    pubDate,
  });
  const sig = await crypto.subtle.sign('Ed25519', key, enc.encode(canonical));
  return {
    ...manifest,
    manifestVersion: 1,
    ...(engineSha256 ? { engineSha256 } : {}),
    manifestSignature: toStdB64(new Uint8Array(sig)),
  };
}

export async function verifyUpdateManifest(manifest, publicKeyB64) {
  if (!manifest || typeof manifest !== 'object' || typeof manifest.manifestSignature !== 'string') {
    return false;
  }
  const rawPub = fromStdB64(String(publicKeyB64 || '').trim());
  if (rawPub.length !== 32) return false;
  const sigBytes = fromStdB64(manifest.manifestSignature.trim());
  if (sigBytes.length !== 64) return false;
  const pubKey = await crypto.subtle.importKey('raw', rawPub, { name: 'Ed25519' }, false, ['verify']);
  const windowsUrl = manifest?.platforms?.['windows-x86_64']?.url || manifest?.url || '';
  const engineSha256 = typeof manifest.engineSha256 === 'string' ? manifest.engineSha256.trim().toLowerCase() : '';
  const pubDate = typeof manifest.pub_date === 'string' ? manifest.pub_date.trim() : '';
  const canonical = canonicalManifestMessage({
    version: manifest.version,
    windowsUrl,
    engineSha256,
    pubDate,
  });
  return crypto.subtle.verify('Ed25519', pubKey, sigBytes, enc.encode(canonical));
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('Usage: node licensing/sign-manifest.mjs <path-to-latest-v2.json>');
    process.exit(1);
  }
  const privKey = process.env.LICENSE_SIGNING_PRIVATE_KEY || '';
  if (!privKey.trim()) {
    console.error('LICENSE_SIGNING_PRIVATE_KEY environment variable is required.');
    process.exit(1);
  }
  const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  const signed = await signUpdateManifest(parsed, privKey);
  writeFileSync(filePath, JSON.stringify(signed, null, 2) + '\n', 'utf8');
  console.log(`Signed update manifest v${signed.version} at ${filePath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
