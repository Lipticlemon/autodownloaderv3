import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  parseMinisignPubkey,
  parseMinisignSignature,
  verifyCloudflareToken,
  verifyRsaXmlPrivateKeyAgainstPublicXml,
} from './verify-secrets.mjs';

function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return b64 + '='.repeat((4 - (b64.length % 4)) % 4);
}

test('parseMinisignPubkey parses real v2/src-tauri/tauri.conf.json pubkey', () => {
  const conf = JSON.parse(fs.readFileSync('v2/src-tauri/tauri.conf.json', 'utf8'));
  const parsed = parseMinisignPubkey(conf.plugins.updater.pubkey);
  assert.equal(parsed.alg, 'Ed');
  assert.equal(parsed.keyId, '69B5DC3BB71BEF0C');
  assert.equal(parsed.publicKeyBytes.length, 32);
});

test('parseMinisignSignature extracts keyId from raw and base64-encoded signatures', () => {
  const header = Buffer.concat([
    Buffer.from('ED', 'ascii'),
    Buffer.from('0807060504030201', 'hex'),
    Buffer.alloc(64, 0xab),
  ]);
  const rawSig = `untrusted comment: signature from tauri secret key\n${header.toString('base64')}\ntrusted comment: test\n${Buffer.alloc(64).toString('base64')}`;
  const b64Sig = Buffer.from(rawSig, 'utf8').toString('base64');

  assert.equal(parseMinisignSignature(rawSig).keyId, '0102030405060708');
  assert.equal(parseMinisignSignature(b64Sig).keyId, '0102030405060708');
});

test('verifyRsaXmlPrivateKeyAgainstPublicXml passes on valid matching 3072-bit RSA key and rejects mismatch', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  const jwk = privateKey.export({ format: 'jwk' });
  const pubXml = `<RSAKeyValue><Modulus>${fromBase64Url(jwk.n)}</Modulus><Exponent>${fromBase64Url(jwk.e)}</Exponent></RSAKeyValue>`;
  const privXml = [
    '<RSAKeyValue>',
    `<Modulus>${fromBase64Url(jwk.n)}</Modulus>`,
    `<Exponent>${fromBase64Url(jwk.e)}</Exponent>`,
    `<D>${fromBase64Url(jwk.d)}</D>`,
    `<P>${fromBase64Url(jwk.p)}</P>`,
    `<Q>${fromBase64Url(jwk.q)}</Q>`,
    `<DP>${fromBase64Url(jwk.dp)}</DP>`,
    `<DQ>${fromBase64Url(jwk.dq)}</DQ>`,
    `<InverseQ>${fromBase64Url(jwk.qi)}</InverseQ>`,
    '</RSAKeyValue>',
  ].join('');

  const res = verifyRsaXmlPrivateKeyAgainstPublicXml(privXml, pubXml);
  assert.equal(res.bits, 3072);

  const realPubXml = fs.readFileSync('update-public-key.xml', 'utf8');
  assert.throws(
    () => verifyRsaXmlPrivateKeyAgainstPublicXml(privXml, realPubXml),
    /does not match/
  );
});

test('verifyCloudflareToken validates active token, R2 bucket access, and Workers access', async () => {
  const mockOkFetch = async (url) => {
    if (url.endsWith('/user/tokens/verify')) {
      return { ok: true, status: 200, json: async () => ({ success: true, result: { status: 'active' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  const pass = await verifyCloudflareToken('dummy-token', 'acct', 'autodownloader', mockOkFetch);
  assert.equal(pass.status, 'PASS');

  const empty = await verifyCloudflareToken('', 'acct', 'autodownloader', mockOkFetch);
  assert.equal(empty.status, 'FAIL');

  const mockNoR2 = async (url) => {
    if (url.endsWith('/user/tokens/verify')) {
      return { ok: true, status: 200, json: async () => ({ success: true, result: { status: 'active' } }) };
    }
    return { ok: false, status: 403, json: async () => ({ success: false }) };
  };
  const noR2 = await verifyCloudflareToken('dummy-token', 'acct', 'autodownloader', mockNoR2);
  assert.equal(noR2.status, 'FAIL');
  assert.match(noR2.detail, /R2 bucket/);
});
