import test from 'node:test';
import assert from 'node:assert/strict';
import { selectArtifactsToDelete, pruneGithubArtifacts } from './prune-gh-artifacts.mjs';

test('selectArtifactsToDelete removes all binary release artifacts and keeps only latest non-expired report', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const artifacts = [
    { id: 1, name: 'clip-downloader-android-2.2.1', size_in_bytes: 150_000_000, expired: false, created_at: '2026-11-30T11:00:00Z' },
    { id: 2, name: 'clip-downloader-v2-win64', size_in_bytes: 160_000_000, expired: false, created_at: '2026-11-30T11:00:00Z' },
    { id: 3, name: 'semgrep-sarif-report', size_in_bytes: 12_000, expired: false, created_at: '2026-11-30T11:00:00Z' },
    { id: 4, name: 'semgrep-sarif-report', size_in_bytes: 12_000, expired: false, created_at: '2026-11-30T10:00:00Z' },
    { id: 5, name: 'trivy-cyclonedx-sbom', size_in_bytes: 40_000, expired: false, created_at: '2026-11-28T10:00:00Z' },
    { id: 6, name: 'clip-downloader-android-2.1.0', size_in_bytes: 140_000_000, expired: true, created_at: '2026-11-20T10:00:00Z' },
  ];

  const victims = selectArtifactsToDelete(artifacts, { nowMs: now, keepPerName: 1, maxAgeHours: 24 });
  const ids = victims.map((a) => a.id).sort((a, b) => a - b);
  assert.deepEqual(ids, [1, 2, 4, 5]);
});

test('pruneGithubArtifacts calls DELETE for selected stale artifacts', async () => {
  const deletedIds = [];
  const fakeFetch = async (url, opts = {}) => {
    if (opts.method === 'DELETE') {
      deletedIds.push(Number(url.split('/').pop()));
      return { ok: true, status: 204 };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        artifacts: [
          { id: 10, name: 'clip-downloader-android-2.2.1', size_in_bytes: 100_000_000, expired: false, created_at: '2026-11-30T11:00:00Z' },
          { id: 11, name: 'semgrep-sarif-report', size_in_bytes: 5_000, expired: false, created_at: '2026-11-30T11:30:00Z' },
        ],
      }),
    };
  };

  const result = await pruneGithubArtifacts({
    repository: 'Lipticlemon/autodownloaderv3',
    token: 'test-token',
    fetchImpl: fakeFetch,
    nowMs: Date.parse('2026-11-30T12:00:00Z'),
  });

  assert.equal(result.deleted, 1);
  assert.equal(result.freedBytes, 100_000_000);
  assert.deepEqual(deletedIds, [10]);
});
