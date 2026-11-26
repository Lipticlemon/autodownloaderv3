import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_PREFIXES = new Set(['v2/packages/', 'android/packages/']);
const SAFE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/._-]{1,255}$/;
const SAFE_BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const SAFE_ACCOUNT_PATTERN = /^[a-f0-9]{16,64}$/i;

/**
 * Pure selector that returns which R2 keys should be deleted under `prefix`,
 * while strictly guaranteeing:
 *  - `prefix` is an allowlisted package prefix (`v2/packages/` or `android/packages/`).
 *  - `keepKeys` is non-empty and every keep key starts with `prefix`.
 *  - Every keep key actually exists in `existingKeys` before anything is pruned
 *    (prevents accidental bucket wipe if an upload failed or was misnamed).
 *  - Manifests (`latest.json`) and keys outside `prefix` are NEVER returned.
 */
export function selectKeysToDelete({ prefix, keepKeys, existingKeys }) {
  if (!ALLOWED_PREFIXES.has(prefix)) {
    throw new Error(`Refusing to prune disallowed prefix "${prefix}". Allowed: ${[...ALLOWED_PREFIXES].join(', ')}`);
  }
  if (!Array.isArray(keepKeys) || keepKeys.length === 0) {
    throw new Error('Refusing to prune without at least one --keep key.');
  }
  if (!Array.isArray(existingKeys)) {
    throw new Error('existingKeys must be an array.');
  }

  const normalizedKeep = new Set();
  for (const raw of keepKeys) {
    const key = String(raw || '').trim();
    if (!key || !key.startsWith(prefix) || key.includes('..') || !SAFE_KEY_PATTERN.test(key)) {
      throw new Error(`Invalid keep key "${key}" for prefix "${prefix}".`);
    }
    normalizedKeep.add(key);
  }

  const existingSet = new Set(existingKeys.map((k) => String(k || '').trim()).filter(Boolean));
  for (const keepKey of normalizedKeep) {
    if (!existingSet.has(keepKey)) {
      throw new Error(
        `Safety abort: expected newly uploaded key "${keepKey}" was not found in R2 listing under "${prefix}".`,
      );
    }
  }

  const toDelete = [];
  for (const key of existingSet) {
    if (!key.startsWith(prefix)) continue;
    if (key.endsWith('/latest.json') || key === 'latest.json') continue;
    if (normalizedKeep.has(key)) continue;
    toDelete.push(key);
  }

  toDelete.sort();
  return toDelete;
}

/**
 * Lists all keys under `prefix` in Cloudflare R2 via the Cloudflare REST API
 * and deletes all stale package files that are not in `keepKeys`.
 */
export async function pruneOldR2Objects({
  accountId,
  apiToken,
  bucket = 'autodownloader',
  prefix,
  keepKeys,
  dryRun = false,
  fetchImpl = globalThis.fetch,
}) {
  if (!SAFE_ACCOUNT_PATTERN.test(String(accountId || '').trim())) {
    throw new Error('Invalid or missing CLOUDFLARE_ACCOUNT_ID.');
  }
  if (!String(apiToken || '').trim()) {
    throw new Error('Missing CLOUDFLARE_API_TOKEN.');
  }
  if (!SAFE_BUCKET_PATTERN.test(String(bucket || '').trim())) {
    throw new Error(`Invalid R2 bucket name "${bucket}".`);
  }
  if (!ALLOWED_PREFIXES.has(prefix)) {
    throw new Error(`Refusing to prune disallowed prefix "${prefix}".`);
  }

  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects`;
  const headers = {
    Authorization: `Bearer ${apiToken}`,
    Accept: 'application/json',
  };

  const existingKeys = [];
  let cursor = '';
  let pageCount = 0;

  while (pageCount < 50) {
    pageCount += 1;
    const params = new URLSearchParams({ prefix, per_page: '1000' });
    if (cursor) params.set('cursor', cursor);
    const listUrl = `${baseUrl}?${params.toString()}`;
    const res = await fetchImpl(listUrl, { method: 'GET', headers });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`Failed to list R2 objects (HTTP ${res.status}): ${bodyText.slice(0, 300)}`);
    }
    const payload = await res.json();
    if (payload && payload.success === false) {
      throw new Error(`Cloudflare R2 list API returned error: ${JSON.stringify(payload.errors || payload)}`);
    }
    const objects = Array.isArray(payload?.result)
      ? payload.result
      : Array.isArray(payload?.result?.objects)
        ? payload.result.objects
        : [];
    for (const obj of objects) {
      if (obj && typeof obj.key === 'string' && obj.key.length > 0) {
        existingKeys.push(obj.key);
      }
    }
    const resultInfo = payload?.result_info || {};
    const truncated = Boolean(resultInfo.is_truncated || payload?.result?.truncated);
    const nextCursor = resultInfo.cursor || payload?.result?.cursor || '';
    if (!truncated || !nextCursor || nextCursor === cursor) {
      break;
    }
    cursor = nextCursor;
  }

  const keysToDelete = selectKeysToDelete({ prefix, keepKeys, existingKeys });
  const deleted = [];

  if (!dryRun) {
    for (const key of keysToDelete) {
      const encodedKey = key
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/');
      const delUrl = `${baseUrl}/${encodedKey}`;
      const delRes = await fetchImpl(delUrl, { method: 'DELETE', headers });
      if (!delRes.ok && delRes.status !== 404) {
        const errText = await delRes.text().catch(() => '');
        throw new Error(`Failed to delete stale R2 object "${key}" (HTTP ${delRes.status}): ${errText.slice(0, 300)}`);
      }
      deleted.push(key);
    }
  }

  return {
    bucket,
    prefix,
    totalListed: existingKeys.length,
    kept: [...new Set(keepKeys)],
    deleted: dryRun ? [] : deleted,
    plannedDeletes: keysToDelete,
    dryRun,
  };
}

function parseCliArgs(argv) {
  const opts = {
    bucket: process.env.R2_BUCKET || 'autodownloader',
    prefix: '',
    keepKeys: [],
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bucket' && argv[i + 1]) {
      opts.bucket = argv[++i];
    } else if (arg === '--prefix' && argv[i + 1]) {
      opts.prefix = argv[++i];
    } else if (arg === '--keep' && argv[i + 1]) {
      opts.keepKeys.push(argv[++i]);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || '';
  const result = await pruneOldR2Objects({
    accountId,
    apiToken,
    bucket: opts.bucket,
    prefix: opts.prefix,
    keepKeys: opts.keepKeys,
    dryRun: opts.dryRun,
  });

  if (result.dryRun) {
    console.log(
      `[r2-prune] DRY RUN under ${result.bucket}/${result.prefix}: would delete ${result.plannedDeletes.length} old file(s), keeping ${result.kept.join(', ')}.`,
    );
  } else if (result.deleted.length === 0) {
    console.log(
      `[r2-prune] ${result.bucket}/${result.prefix} is already clean (kept ${result.kept.join(', ')}).`,
    );
  } else {
    console.log(
      `[r2-prune] Deleted ${result.deleted.length} old release file(s) from ${result.bucket}/${result.prefix}: ${result.deleted.join(', ')}`,
    );
  }
}
