import { api, LicenseDetails } from './api';
import { computeLicenseMetrics, escapeHtml, validateResetReason } from './webRuntime';

export interface LicenseModalCallbacks {
  getDetails: () => LicenseDetails | null;
  onDetailsUpdated: (next: LicenseDetails) => void;
}

function formatResetStatusBadge(status: string): { label: string; cls: string } {
  if (status === 'approved') return { label: 'Approved', cls: 'approved' };
  if (status === 'declined') return { label: 'Declined', cls: 'declined' };
  return { label: 'Pending review', cls: 'pending' };
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function openLicenseModal(callbacks: LicenseModalCallbacks): void {
  const existing = document.getElementById('licenseDialog') as HTMLDialogElement | null;
  if (existing) {
    existing.close();
    existing.remove();
  }

  const dialog = document.createElement('dialog');
  dialog.id = 'licenseDialog';
  dialog.className = 'license-dialog';
  dialog.setAttribute('aria-labelledby', 'licenseDialogTitle');

  let draftReason = '';
  let feedbackText = '';
  let feedbackIsError = false;
  let busy = false;
  let loading = !callbacks.getDetails();

  const renderContent = () => {
    const details = callbacks.getDetails();
    const metrics = details ? computeLicenseMetrics(details) : null;
    const req = details?.resetRequest ?? null;
    const isPending = req?.status === 'pending';
    const badge = req ? formatResetStatusBadge(req.status) : null;

    dialog.innerHTML = `
      <div class="license-modal-card">
        <div class="license-modal-header">
          <div>
            <h2 id="licenseDialogTitle">Your License</h2>
            <div class="subtitle">Subscription status, device allowance, and PC transfer requests.</div>
          </div>
          <button id="closeLicenseBtn" class="btn icon-btn" type="button" aria-label="Close license details">✕</button>
        </div>

        ${
          loading && !details
            ? `<div class="license-loading">Loading license details...</div>`
            : metrics && details
              ? `
                <div class="license-grid" aria-label="License summary">
                  <div class="license-stat">
                    <span class="stat-label">Total days</span>
                    <strong class="stat-value" data-testid="license-total-days">${escapeHtml(metrics.totalDaysLabel)}</strong>
                  </div>
                  <div class="license-stat">
                    <span class="stat-label">Days remaining</span>
                    <strong class="stat-value ${metrics.isExpired ? 'text-danger' : ''}" data-testid="license-days-remaining">${escapeHtml(metrics.daysRemainingLabel)}</strong>
                  </div>
                  <div class="license-stat">
                    <span class="stat-label">Time of expiry</span>
                    <strong class="stat-value stat-value-sm" data-testid="license-expiry">${escapeHtml(metrics.expiryLabel)}</strong>
                  </div>
                  <div class="license-stat">
                    <span class="stat-label">Device limit</span>
                    <strong class="stat-value" data-testid="license-device-limit">${escapeHtml(metrics.deviceLimitLabel)}</strong>
                  </div>
                </div>
              `
              : `<div class="error" role="alert">Could not load license details right now. Click Refresh status to try again.</div>`
        }

        <section class="reset-section" aria-labelledby="resetSectionTitle">
          <div class="reset-section-head">
            <h3 id="resetSectionTitle">Switch PC / Request device reset</h3>
            ${badge ? `<span class="status-badge ${badge.cls}">${escapeHtml(badge.label)}</span>` : ''}
          </div>
          <p class="subtitle">
            Moving to another PC? Explain why you need your registered device slots reset. Once reviewed by the admin, you will see a notification in the app.
          </p>

          ${
            req
              ? `
                <div class="reset-status-card ${badge?.cls ?? 'pending'}">
                  <div class="reset-status-meta">
                    <span>Submitted ${escapeHtml(formatTimestamp(req.createdAt))}</span>
                    ${req.resolvedAt ? `<span>Reviewed ${escapeHtml(formatTimestamp(req.resolvedAt))}</span>` : ''}
                  </div>
                  <div class="reset-status-reason"><strong>Your reason:</strong> ${escapeHtml(req.reason)}</div>
                  ${
                    req.adminNote
                      ? `<div class="reset-status-note"><strong>Admin reply:</strong> ${escapeHtml(req.adminNote)}</div>`
                      : ''
                  }
                </div>
              `
              : ''
          }

          <div class="reset-form">
            <label for="resetReasonInput" class="field-label">
              <span>Reason for resetting your device</span>
              <span id="resetCharCount" class="char-count">${draftReason.trim().length} / 500</span>
            </label>
            <textarea
              id="resetReasonInput"
              class="reset-textarea"
              rows="3"
              maxlength="500"
              placeholder="Example: Upgrading to a new Windows 11 laptop and retiring my old desktop."
              ${isPending || busy ? 'disabled' : ''}
            >${escapeHtml(draftReason)}</textarea>

            ${
              feedbackText
                ? `<div class="${feedbackIsError ? 'error' : 'success-msg'}" role="${feedbackIsError ? 'alert' : 'status'}">${escapeHtml(feedbackText)}</div>`
                : ''
            }

            <div class="reset-actions">
              <button id="refreshLicenseBtn" class="btn" type="button" ${busy ? 'disabled' : ''}>Refresh status</button>
              <button id="submitResetBtn" class="btn primary" type="button" ${isPending || busy ? 'disabled' : ''}>
                ${isPending ? 'Request pending approval' : busy ? 'Sending request...' : 'Request device reset'}
              </button>
            </div>
          </div>
        </section>
      </div>
    `;

    const closeBtn = dialog.querySelector('#closeLicenseBtn') as HTMLButtonElement;
    closeBtn.onclick = () => {
      dialog.close();
      dialog.remove();
    };

    const textarea = dialog.querySelector('#resetReasonInput') as HTMLTextAreaElement | null;
    const charCount = dialog.querySelector('#resetCharCount') as HTMLElement | null;
    if (textarea) {
      textarea.oninput = () => {
        draftReason = textarea.value;
        if (charCount) charCount.textContent = `${draftReason.trim().length} / 500`;
      };
    }

    const refreshBtn = dialog.querySelector('#refreshLicenseBtn') as HTMLButtonElement | null;
    if (refreshBtn) {
      refreshBtn.onclick = async () => {
        busy = true;
        feedbackText = '';
        renderContent();
        try {
          const fresh = await api.getLicenseDetails();
          callbacks.onDetailsUpdated(fresh);
          feedbackIsError = false;
          feedbackText = 'License details refreshed.';
        } catch (err) {
          feedbackIsError = true;
          feedbackText = err instanceof Error ? err.message : String(err);
        } finally {
          loading = false;
          busy = false;
          renderContent();
        }
      };
    }

    const submitBtn = dialog.querySelector('#submitResetBtn') as HTMLButtonElement | null;
    if (submitBtn) {
      submitBtn.onclick = async () => {
        try {
          const clean = validateResetReason(draftReason);
          busy = true;
          feedbackText = '';
          renderContent();
          const reqInfo = await api.requestDeviceReset(clean);
          const current = callbacks.getDetails();
          if (current) {
            callbacks.onDetailsUpdated({ ...current, resetRequest: reqInfo });
          } else {
            const fresh = await api.getLicenseDetails();
            callbacks.onDetailsUpdated(fresh);
          }
          draftReason = '';
          feedbackIsError = false;
          feedbackText = 'Reset request sent. You will be notified here once the admin reviews it.';
        } catch (err) {
          feedbackIsError = true;
          feedbackText = err instanceof Error ? err.message : String(err);
        } finally {
          busy = false;
          renderContent();
        }
      };
    }
  };

  dialog.addEventListener('cancel', () => {
    dialog.remove();
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
      dialog.remove();
    }
  });

  document.body.appendChild(dialog);
  renderContent();
  dialog.showModal();

  // Always fetch fresh license details from the server when opening the modal
  void (async () => {
    try {
      const fresh = await api.getLicenseDetails();
      callbacks.onDetailsUpdated(fresh);
    } catch (err) {
      if (!callbacks.getDetails()) {
        feedbackIsError = true;
        feedbackText = err instanceof Error ? err.message : String(err);
      }
    } finally {
      loading = false;
      if (dialog.isConnected) renderContent();
    }
  })();
}
