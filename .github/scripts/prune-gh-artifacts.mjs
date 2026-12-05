import { pathToFileURL } from 'node:url';

const BINARY_ARTIFACT_PATTERNS = [
  /^clip-downloader-android-/i,
  /^clip-downloader-v2/i,
  /^clip-downloader-bin$/i,
  /^clip-downloader-release$/i,
];

/**
 * Selects stale or oversized GitHub Actions artifacts for automatic pruning so
 * free-tier artifact storage quota (500 MB) never blocks CI or releases.
 */
export function selectArtifactsToDelete(artifacts, { nowMs = Date.now(), keepPerName = 1, maxAgeHours = 24 } = {}) {
  const active = (Array.isArray(artifacts) ? artifacts : []).filter((a) => a && !a.expired);
  const byName = new Map();
  for (const item of active) {
    const name = String(item.name || '');
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(item);
  }

  const toDelete = [];
  const cutoffMs = nowMs - maxAgeHours * 60 * 60 * 1000;

  for (const [name, list] of byName.entries()) {
    const sorted = [...list].sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime(),
    );
    const isLargeBinary = BINARY_ARTIFACT_PATTERNS.some((re) => re.test(name));
    if (isLargeBinary) {
      // Binary installers/APKs are published to Cloudflare R2; purge all GitHub artifact copies.
      toDelete.push(...sorted);
      continue;
    }

    sorted.forEach((artifact, index) => {
      const createdMs = new Date(artifact.created_at || 0).getTime();
      if (index >= keepPerName || (Number.isFinite(createdMs) && createdMs < cutoffMs)) {
        toDelete.push(artifact);
      }
    });
  }

  return toDelete;
}

export async function pruneGithubArtifacts({
  repository = process.env.GITHUB_REPOSITORY || '',
  token = process.env.GITHUB_TOKEN || '',
  apiBase = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  if (!repository || !token) {
    return { deleted: 0, freedBytes: 0, skipped: true };
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const all = [];
  for (let page = 1; page <= 10; page += 1) {
    const res = await fetchImpl(`${apiBase}/repos/${repository}/actions/artifacts?per_page=100&page=${page}`, {
      headers,
    });
    if (!res.ok) {
      throw new Error(`Failed to list GitHub Actions artifacts (HTTP ${res.status})`);
    }
    const data = await res.json();
    const batch = Array.isArray(data.artifacts) ? data.artifacts : [];
    all.push(...batch);
    if (batch.length < 100) break;
  }

  const victims = selectArtifactsToDelete(all, { nowMs });
  let deleted = 0;
  let freedBytes = 0;

  for (const item of victims) {
    const delRes = await fetchImpl(`${apiBase}/repos/${repository}/actions/artifacts/${item.id}`, {
      method: 'DELETE',
      headers,
    });
    if (delRes.ok || delRes.status === 404) {
      deleted += 1;
      freedBytes += Number(item.size_in_bytes || 0);
    }
  }

  return { deleted, freedBytes, skipped: false };
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMain) {
  pruneGithubArtifacts()
    .then(({ deleted, freedBytes, skipped }) => {
      if (skipped) {
        console.log('Artifact pruning skipped (missing GITHUB_REPOSITORY or GITHUB_TOKEN).');
        return;
      }
      const mb = (freedBytes / 1024 / 1024).toFixed(1);
      console.log(`Pruned ${deleted} stale GitHub Actions artifact(s), freeing ~${mb} MB.`);
    })
    .catch((err) => {
      console.warn(`::warning::GitHub Actions artifact pruning skipped: ${err?.message || err}`);
    });
}
