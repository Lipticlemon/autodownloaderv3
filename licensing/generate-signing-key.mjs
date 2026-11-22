#!/usr/bin/env node
// Generates a fresh Ed25519 keypair for Clip Downloader v2 license proof signing.
// Run locally on your computer:
//   node licensing/generate-signing-key.mjs
//
// NEVER commit the private key to Git or share it in chat!

function toStdBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

export async function generateEd25519Keypair() {
  const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  if (rawPub.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 public key, got ${rawPub.length}`);
  }
  return {
    privateKeyPkcs8Base64: toStdBase64(pkcs8),
    publicKeyRawBase64: toStdBase64(rawPub),
  };
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun) {
  const { privateKeyPkcs8Base64, publicKeyRawBase64 } = await generateEd25519Keypair();
  console.log('=== Clip Downloader v2 — Ed25519 License Signing Keypair ===\n');
  console.log('1) PUBLIC KEY (safe to commit -> paste into v2/src-tauri/license-pubkey.txt):');
  console.log(publicKeyRawBase64);
  console.log('\n2) PRIVATE KEY (SECRET! Never commit -> save in Cloudflare Worker secret LICENSE_SIGNING_PRIVATE_KEY):');
  console.log(privateKeyPkcs8Base64);
  console.log('\nNext steps:');
  console.log('  a) In Cloudflare Dashboard -> Workers & Pages -> autodownloader-license -> Settings -> Variables and Secrets:');
  console.log('     Add Secret: LICENSE_SIGNING_PRIVATE_KEY = <PRIVATE KEY above>');
  console.log('     (Or run: npx wrangler secret put LICENSE_SIGNING_PRIVATE_KEY --config licensing/wrangler.toml)');
  console.log('  b) Run GitHub Actions -> "Test and Deploy Licensing Worker" with deploy=true.');
  console.log('  c) Paste the PUBLIC KEY above as the last line of v2/src-tauri/license-pubkey.txt,');
  console.log('     bump v2 version (e.g. 2.0.1), push to main, and release v2.');
}
