import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  VAULT_OBJECT_KEY,
  decryptKeystoreEnvelope,
  encryptKeystoreEnvelope,
  resolveAndroidKeystore,
  selectWrappingSecret,
} from './android-keystore-vault.mjs';

test('selectWrappingSecret prioritizes configured secrets and respects preferredSource', () => {
  const env = {
    LICENSE_SIGNING_PRIVATE_KEY: 'license-secret-value-at-least-16-chars',
    TAURI_SIGNING_PRIVATE_KEY: 'tauri-secret-value-at-least-16-chars',
  };
  assert.equal(selectWrappingSecret(env).source, 'license-signing-key');
  assert.equal(selectWrappingSecret(env, 'tauri-signing-key').source, 'tauri-signing-key');
  assert.throws(() => selectWrappingSecret({}, 'license-signing-key'), /not available/i);
});

test('encryptKeystoreEnvelope and decryptKeystoreEnvelope round-trip securely and reject tampering', () => {
  const env = {
    LICENSE_SIGNING_PRIVATE_KEY: 'super-secret-ed25519-key-material-001',
  };
  const payload = {
    keystoreB64: Buffer.from('FAKE_PKCS12_KEYSTORE_BINARY_DATA_1234567890').toString('base64'),
    storePassword: 'StrongRandomPassword_999',
    keyAlias: 'clipdownloader-release',
    keyPassword: 'StrongRandomPassword_999',
    certSha256: 'AA:BB:CC:DD',
    createdAt: '2026-11-25T00:00:00Z',
  };

  const envelope = encryptKeystoreEnvelope(payload, {
    secretValue: env.LICENSE_SIGNING_PRIVATE_KEY,
    keySource: 'license-signing-key',
  });
  assert.equal(envelope.version, 1);
  assert.equal(envelope.alg, 'AES-256-GCM');
  assert.equal(envelope.keySource, 'license-signing-key');

  const decrypted = decryptKeystoreEnvelope(envelope, env);
  assert.deepEqual(decrypted, payload);

  // Tampering with ciphertext must fail GCM authentication
  const tampered = { ...envelope, ciphertext: Buffer.from('tampered-bytes').toString('base64') };
  assert.throws(() => decryptKeystoreEnvelope(tampered, env));

  // Wrong key must fail GCM authentication
  assert.throws(() =>
    decryptKeystoreEnvelope(envelope, {
      LICENSE_SIGNING_PRIVATE_KEY: 'wrong-secret-ed25519-key-material-999',
    }),
  );
});

test('resolveAndroidKeystore creates and persists encrypted keystore on 404, then reuses identical keystore on next run', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-ks-test-'));
  const outPath1 = path.join(tmpDir, 'ks1.jks');
  const outPath2 = path.join(tmpDir, 'ks2.jks');
  const r2Store = new Map();

  const mockFetch = async (url, init = {}) => {
    assert.ok(url.includes(VAULT_OBJECT_KEY), `Unexpected R2 URL: ${url}`);
    if (init.method === 'GET') {
      if (!r2Store.has(VAULT_OBJECT_KEY)) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(r2Store.get(VAULT_OBJECT_KEY), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (init.method === 'PUT') {
      r2Store.set(VAULT_OBJECT_KEY, String(init.body));
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    throw new Error(`Unexpected method ${init.method}`);
  };

  const fakeBinary = Buffer.from('PERSISTENT_FAKE_KEYSTORE_CONTENT_BYTES_0123456789');
  const mockExec = (cmd, args) => {
    assert.equal(cmd, 'keytool');
    if (args.includes('-genkeypair')) {
      const ksIdx = args.indexOf('-keystore');
      fs.writeFileSync(args[ksIdx + 1], fakeBinary);
      return '';
    }
    if (args.includes('-list')) {
      return 'Certificate fingerprints:\n\t SHA256: 11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF\n';
    }
    throw new Error(`Unexpected keytool args: ${args.join(' ')}`);
  };

  const env = {
    CLOUDFLARE_API_TOKEN: 'cf-api-token-test',
    CLOUDFLARE_ACCOUNT_ID: '9896a4c0c345223437f41149b497c25e',
    LICENSE_SIGNING_PRIVATE_KEY: 'stable-signing-secret-key-0123456789',
  };

  // Run 1: 404 -> creates keystore & uploads encrypted envelope to R2
  const first = await resolveAndroidKeystore({
    env,
    outputPath: outPath1,
    requireReleaseSigning: true,
    fetchImpl: mockFetch,
    execSyncImpl: mockExec,
  });
  assert.equal(first.source, 'r2-vault-created');
  assert.equal(r2Store.has(VAULT_OBJECT_KEY), true);
  assert.deepEqual(fs.readFileSync(outPath1), fakeBinary);

  // Run 2: 200 -> fetches and decrypts the EXACT same keystore and password
  const second = await resolveAndroidKeystore({
    env,
    outputPath: outPath2,
    requireReleaseSigning: true,
    fetchImpl: mockFetch,
    execSyncImpl: () => {
      throw new Error('keytool must NOT regenerate keystore when vault already exists');
    },
  });
  assert.equal(second.source, 'r2-vault-existing');
  assert.equal(second.storePassword, first.storePassword);
  assert.equal(second.keyAlias, first.keyAlias);
  assert.equal(second.certSha256, first.certSha256);
  assert.deepEqual(fs.readFileSync(outPath2), fakeBinary);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('resolveAndroidKeystore refuses debug fallback when requireReleaseSigning is true', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-ks-req-'));
  await assert.rejects(
    () =>
      resolveAndroidKeystore({
        env: {},
        outputPath: path.join(tmpDir, 'ks.jks'),
        requireReleaseSigning: true,
      }),
    /Refusing to publish an Android release APK without a persistent signing keystore/i,
  );
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
