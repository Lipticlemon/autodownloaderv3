import { AppSettings, LibraryVideo } from './api';
import {
  filterAndSortLibrary,
  formatBytes,
  formatDuration,
  generatePosterDataUri,
  LibraryFilterState,
} from './appLogic';
import { escapeHtml } from './webRuntime';

export interface LibraryViewState {
  items: LibraryVideo[];
  settings: AppSettings;
  filter: LibraryFilterState;
  confirmDeleteId: string | null;
  deletingId: string | null;
  syncing: boolean;
  lastSyncMessage: string;
}

function formatDownloadedDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function renderLibraryView(state: LibraryViewState): string {
  const { items, settings, filter, confirmDeleteId, deletingId, lastSyncMessage } = state;
  const showThumbnails = settings.UiPreferences.showThumbnails;
  const compact = settings.UiPreferences.compactLayout;

  const filtered = filterAndSortLibrary(items, filter);
  const totalBytes = items.reduce((sum, item) => sum + (item.fileSizeBytes || 0), 0);
  const totalDuration = items.reduce((sum, item) => sum + (item.durationSecs || 0), 0);
  const videoCount = items.filter((item) => !item.audioOnly).length;
  const audioCount = items.length - videoCount;

  const statsStrip = `
    <div class="metrics-strip" aria-label="Library overview">
      <div class="metric-cell">
        <span class="metric-label">Saved media</span>
        <strong class="metric-value mono">${items.length}</strong>
        <span class="metric-sub">${videoCount} video · ${audioCount} audio</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Total storage</span>
        <strong class="metric-value mono">${escapeHtml(formatBytes(totalBytes))}</strong>
        <span class="metric-sub">Across active slots</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Total runtime</span>
        <strong class="metric-value mono">${escapeHtml(formatDuration(totalDuration))}</strong>
        <span class="metric-sub">Combined duration</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">File Explorer sync</span>
        <strong class="metric-value">Automatic</strong>
        <span class="metric-sub">${escapeHtml(lastSyncMessage || 'Synced automatically with File Explorer')}</span>
      </div>
    </div>
  `;

  const toolbar = `
    <div class="library-toolbar">
      <div class="library-search-wrap">
        <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
        </svg>
        <input
          id="librarySearchInput"
          class="library-search"
          type="search"
          aria-label="Search downloaded videos"
          placeholder="Search title, quality, resolution, or slot..."
          value="${escapeHtml(filter.query)}"
        />
      </div>
      <div class="library-filters">
        <select id="librarySlotFilter" aria-label="Filter by folder slot">
          <option value="all" ${filter.slotIndex === 'all' ? 'selected' : ''}>All slots</option>
          ${settings.FolderSlotNames.map(
            (name, idx) =>
              `<option value="${idx}" ${filter.slotIndex === idx ? 'selected' : ''}>${escapeHtml(name)}</option>`
          ).join('')}
        </select>
        <select id="libraryMediaFilter" aria-label="Filter by media type">
          <option value="all" ${filter.mediaType === 'all' ? 'selected' : ''}>All formats</option>
          <option value="video" ${filter.mediaType === 'video' ? 'selected' : ''}>Video (MP4)</option>
          <option value="audio" ${filter.mediaType === 'audio' ? 'selected' : ''}>Audio (MP3)</option>
        </select>
        <select id="librarySortSelect" aria-label="Sort library">
          <option value="newest" ${filter.sortBy === 'newest' ? 'selected' : ''}>Newest first</option>
          <option value="largest" ${filter.sortBy === 'largest' ? 'selected' : ''}>Largest size</option>
          <option value="longest" ${filter.sortBy === 'longest' ? 'selected' : ''}>Longest duration</option>
          <option value="name" ${filter.sortBy === 'name' ? 'selected' : ''}>Name A–Z</option>
        </select>
      </div>
    </div>
  `;

  if (items.length === 0) {
    return `
      ${statsStrip}
      <section class="surface-panel">
        ${toolbar}
        <div class="empty-state-block">
          <h3>Your library is empty</h3>
          <p class="subtitle">Downloaded clips appear here with quality, resolution, duration, and file size details. Any file you remove in File Explorer disappears here automatically.</p>
          <button id="emptyLibraryGoDownloaderBtn" class="btn primary" type="button">Download your first clip</button>
        </div>
      </section>
    `;
  }

  if (filtered.length === 0) {
    return `
      ${statsStrip}
      <section class="surface-panel">
        ${toolbar}
        <div class="empty-state-block">
          <h3>No matching videos</h3>
          <p class="subtitle">Try clearing your search or switching the slot and format filters.</p>
          <button id="resetLibraryFiltersBtn" class="btn" type="button">Clear filters</button>
        </div>
      </section>
    `;
  }

  const rows = filtered
    .map((item) => {
      const thumb =
        item.thumbnailUrl ||
        generatePosterDataUri(item.title, item.platform, item.quality, item.audioOnly);
      const isConfirming = confirmDeleteId === item.id;
      const isDeleting = deletingId === item.id;
      const slotLabel = settings.FolderSlotNames[item.slotIndex] || item.slotName || `Slot ${item.slotIndex + 1}`;
      const durationStr = formatDuration(item.durationSecs);
      const sizeStr = formatBytes(item.fileSizeBytes);

      return `
        <article class="library-row ${compact ? 'compact' : ''}" data-library-id="${escapeHtml(item.id)}">
          ${
            showThumbnails
              ? `
                <button class="media-thumb library-thumb library-thumb-btn" type="button" data-lib-open="${escapeHtml(item.id)}" aria-label="Play ${escapeHtml(item.title)}">
                  <img src="${escapeHtml(thumb)}" alt="${escapeHtml(item.title)}" loading="lazy" />
                  <span class="thumb-play-overlay" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>
                  </span>
                  <span class="thumb-duration mono">${escapeHtml(durationStr)}</span>
                </button>
              `
              : ''
          }
          <div class="library-row-body">
            <div class="library-row-top">
              <div class="library-title-group">
                <h3 class="library-title" title="${escapeHtml(item.fileName)}">${escapeHtml(item.title)}</h3>
                <div class="library-subline">
                  <span>${escapeHtml(item.platform)}</span>
                  <span class="sep">·</span>
                  <span>${escapeHtml(slotLabel)}</span>
                  <span class="sep">·</span>
                  <span>${escapeHtml(formatDownloadedDate(item.downloadedAt))}</span>
                  ${item.trimLabel ? `<span class="sep">·</span><span>Trim ${escapeHtml(item.trimLabel)}</span>` : ''}
                </div>
              </div>
              <div class="library-row-actions">
                <button class="btn sm primary" type="button" data-lib-open="${escapeHtml(item.id)}">Play &amp; Trim</button>
                <button class="btn sm" type="button" data-lib-folder="${escapeHtml(item.id)}">Show in folder</button>
                <button class="btn sm danger-ghost" type="button" data-lib-delete="${escapeHtml(item.id)}" ${isDeleting ? 'disabled' : ''}>
                  ${isDeleting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>

            <dl class="video-spec-grid">
              <div class="spec-item">
                <dt>Quality</dt>
                <dd title="${escapeHtml(`${item.quality}${item.editorReady && !item.audioOnly ? ' · H.264' : ''}`)}">${escapeHtml(item.quality)}${item.editorReady && !item.audioOnly ? ' · H.264' : ''}</dd>
              </div>
              <div class="spec-item">
                <dt>Resolution</dt>
                <dd class="mono" title="${escapeHtml(item.resolution)}">${escapeHtml(item.resolution)}</dd>
              </div>
              <div class="spec-item">
                <dt>Length</dt>
                <dd class="mono" title="${escapeHtml(durationStr)}">${escapeHtml(durationStr)}</dd>
              </div>
              <div class="spec-item">
                <dt>File size</dt>
                <dd class="mono" title="${escapeHtml(sizeStr)}">${escapeHtml(sizeStr)}</dd>
              </div>
              <div class="spec-item">
                <dt>Format</dt>
                <dd class="mono" title="${escapeHtml(`${item.format}${item.codec ? ` · ${item.codec}` : ''}`)}">${escapeHtml(item.format)}${item.codec ? ` · ${escapeHtml(item.codec)}` : ''}</dd>
              </div>
            </dl>

            ${
              isConfirming
                ? `
                  <div class="inline-delete-confirm" role="alert">
                    <span>Permanently delete <strong>${escapeHtml(item.fileName)}</strong> from disk?</span>
                    <div class="inline-delete-actions">
                      <button class="btn sm" type="button" data-lib-cancel-delete="${escapeHtml(item.id)}">Cancel</button>
                      <button class="btn sm danger" type="button" data-lib-confirm-delete="${escapeHtml(item.id)}">Delete file</button>
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  return `
    ${statsStrip}
    <section class="surface-panel">
      ${toolbar}
      <div class="library-list" id="libraryList">${rows}</div>
    </section>
  `;
}
