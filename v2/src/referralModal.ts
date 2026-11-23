import { api, ReferralStatus } from './api';
import { escapeHtml, validateReferralCode } from './webRuntime';

export interface ReferralModalOptions {
  isLicensed: boolean;
  getStatus: () => ReferralStatus | null;
  onStatusUpdated: (next: ReferralStatus) => void;
  onOpenActivation?: () => void;
}

export function openReferralModal(options: ReferralModalOptions) {
  const existing = document.getElementById('referralDialog') as HTMLDialogElement | null;
  if (existing) existing.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'referralDialog';
  dialog.className = 'license-dialog';
  dialog.setAttribute('aria-labelledby', 'referralModalTitle');
  document.body.appendChild(dialog);

  let status: ReferralStatus | null = options.getStatus();
  let loading = !status;
  let loadError = '';
  let redeemCodeInput = '';
  let submitting = false;
  let formError = '';
  let formSuccess = '';
  let copyFeedback = '';

  const closeModal = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  const render = () => {
    const remainingText = status
      ? `${status.remainingClips} ${status.remainingClips === 1 ? 'clip' : 'clips'}`
      : '—';
    const invitesText = status
      ? `${status.referralsCount} / ${status.maxReferralsPerAccount}`
      : '—';

    dialog.innerHTML = `
      <div class="license-modal-card">
        <div class="license-modal-header">
          <div>
            <h2 id="referralModalTitle">Refer &amp; Earn Free Clips</h2>
            <div class="subtitle">${
              options.isLicensed
                ? 'Share your code so friends can try Clip Downloader with bonus free clips.'
                : 'Invite friends to earn extra free clip downloads, or activate a full license key anytime.'
            }</div>
          </div>
          <button id="closeReferralModalBtn" class="btn icon-btn" type="button" aria-label="Close referral modal">✕</button>
        </div>

        ${
          loading
            ? `<div class="license-loading">Loading referral clip balance...</div>`
            : loadError && !status
              ? `
                <div class="error" role="alert">${escapeHtml(loadError)}</div>
                <div class="row" style="justify-content:flex-end;margin-top:16px;margin-bottom:0;">
                  <button id="retryReferralBtn" class="btn primary" type="button">Try again</button>
                </div>
              `
              : status
                ? `
                  <div class="license-grid">
                    <div class="license-stat">
                      <span class="stat-label">${options.isLicensed ? 'Referral clip bank' : 'Free clips available'}</span>
                      <strong class="stat-value ${status.remainingClips === 0 && !options.isLicensed ? 'text-danger' : ''}" id="refModalBalance">${escapeHtml(remainingText)}</strong>
                      ${options.isLicensed ? '<span class="stat-sub">Unlimited with your active license</span>' : ''}
                    </div>
                    <div class="license-stat">
                      <span class="stat-label">Friends invited</span>
                      <strong class="stat-value">${escapeHtml(invitesText)}</strong>
                    </div>
                    <div class="license-stat">
                      <span class="stat-label">You earn per friend</span>
                      <strong class="stat-value">+${status.referrerRewardClips} clips</strong>
                    </div>
                    <div class="license-stat">
                      <span class="stat-label">Friend receives</span>
                      <strong class="stat-value">+${status.refereeRewardClips} clips</strong>
                    </div>
                  </div>

                  <div class="ref-code-box">
                    <div class="ref-code-meta">
                      <span class="stat-label">Your personal referral code</span>
                      <code id="myReferralCode" class="ref-code-value">${escapeHtml(status.code)}</code>
                    </div>
                    <div class="ref-code-actions">
                      <button id="copyRefCodeBtn" class="btn primary" type="button">Copy code</button>
                      <button id="copyRefShareBtn" class="btn" type="button">Copy invite text</button>
                    </div>
                  </div>
                  ${copyFeedback ? `<div class="success-msg" role="status">${escapeHtml(copyFeedback)}</div>` : ''}

                  <section class="reset-section" style="margin-top:16px;">
                    <div class="reset-section-head">
                      <h3>Have a friend's referral code?</h3>
                      ${
                        status.referredBy
                          ? `<span class="status-badge approved">Claimed ${escapeHtml(status.referredBy)}</span>`
                          : ''
                      }
                    </div>
                    <p class="subtitle">
                      ${
                        status.referredBy
                          ? 'You already claimed your welcome referral bonus on this PC. Share your own code above to earn more free clips.'
                          : `Enter a friend's code to immediately unlock +${status.refereeRewardClips} bonus clip downloads.`
                      }
                    </p>
                    <form id="redeemReferralForm" class="reset-form">
                      <div class="row" style="margin-bottom:0;">
                        <input
                          id="redeemCodeInput"
                          class="grow"
                          type="text"
                          maxlength="16"
                          placeholder="REF-ABC123"
                          aria-label="Friend referral code"
                          value="${escapeHtml(redeemCodeInput)}"
                          ${status.referredBy || submitting || !status.enabled ? 'disabled' : ''}
                        />
                        <button
                          id="redeemCodeSubmitBtn"
                          class="btn primary"
                          type="submit"
                          ${status.referredBy || submitting || !status.enabled ? 'disabled' : ''}
                        >${submitting ? 'Claiming...' : 'Claim bonus'}</button>
                      </div>
                      ${formError ? `<div id="redeemFormError" class="error" role="alert">${escapeHtml(formError)}</div>` : '<div id="redeemFormError" class="error" role="alert" hidden></div>'}
                      ${formSuccess ? `<div class="success-msg" role="status">${escapeHtml(formSuccess)}</div>` : ''}
                    </form>
                  </section>

                  <p class="subtitle" style="margin-top:12px;">
                    Free clip balances are verified per computer and network, and each free credit downloads one single video (playlists require an active license key).
                  </p>

                  <div class="reset-actions" style="margin-top:14px;border-top:1px solid var(--border);padding-top:14px;">
                    <button id="refreshReferralBtn" class="btn" type="button">Refresh balance</button>
                    ${
                      !options.isLicensed && options.onOpenActivation
                        ? `<button id="switchToLicenseBtn" class="btn primary" type="button">Activate full license key</button>`
                        : ''
                    }
                  </div>
                `
                : ''
        }
      </div>
    `;

    dialog.querySelector('#closeReferralModalBtn')?.addEventListener('click', closeModal);

    dialog.querySelector('#retryReferralBtn')?.addEventListener('click', () => {
      void fetchFresh();
    });

    dialog.querySelector('#refreshReferralBtn')?.addEventListener('click', () => {
      void fetchFresh();
    });

    dialog.querySelector('#switchToLicenseBtn')?.addEventListener('click', () => {
      closeModal();
      options.onOpenActivation?.();
    });

    const copyText = async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        copyFeedback = label;
      } catch {
        copyFeedback = `Code ready to copy: ${status?.code ?? ''}`;
      }
      render();
    };

    dialog.querySelector('#copyRefCodeBtn')?.addEventListener('click', () => {
      if (status) void copyText(status.code, `Copied ${status.code} to clipboard.`);
    });

    dialog.querySelector('#copyRefShareBtn')?.addEventListener('click', () => {
      if (!status) return;
      const msg = `Try Clip Downloader for Windows and use my referral code ${status.code} to get +${status.refereeRewardClips} bonus free clip downloads: https://clip-downloader.digital-world-9896a4.workers.dev/`;
      void copyText(msg, 'Copied invite message to clipboard.');
    });

    const inputEl = dialog.querySelector('#redeemCodeInput') as HTMLInputElement | null;
    const errEl = dialog.querySelector('#redeemFormError') as HTMLElement | null;
    if (inputEl) {
      inputEl.addEventListener('input', () => {
        redeemCodeInput = inputEl.value.toUpperCase();
        if (formError) {
          formError = '';
          if (errEl) {
            errEl.textContent = '';
            errEl.hidden = true;
          }
        }
      });
    }

    const formEl = dialog.querySelector('#redeemReferralForm') as HTMLFormElement | null;
    if (formEl) {
      formEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!status || status.referredBy || submitting) return;
        formError = '';
        formSuccess = '';
        let cleaned: string;
        try {
          cleaned = validateReferralCode(redeemCodeInput);
        } catch (err) {
          formError = err instanceof Error ? err.message : String(err);
          render();
          return;
        }
        submitting = true;
        render();
        try {
          const res = await api.redeemReferralCode(cleaned);
          status = res.status;
          redeemCodeInput = '';
          formSuccess = `Unlocked +${res.awarded} bonus free clips! You now have ${res.status.remainingClips} clips available.`;
          options.onStatusUpdated(res.status);
        } catch (err) {
          formError = err instanceof Error ? err.message : String(err);
        } finally {
          submitting = false;
          render();
        }
      });
    }
  };

  const fetchFresh = async () => {
    loading = !status;
    loadError = '';
    render();
    try {
      const fresh = await api.getReferralStatus();
      status = fresh;
      options.onStatusUpdated(fresh);
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
      render();
    }
  };

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeModal();
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeModal();
  });

  dialog.showModal();
  void fetchFresh();
}
