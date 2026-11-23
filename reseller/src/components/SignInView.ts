import { escapeHtml } from '../resellerLogic';

export interface SignInViewProps {
  keyValue: string;
  showKey: boolean;
  rememberLogin: boolean;
  restoring: boolean;
  savedResellerName: string | null;
  submitting: boolean;
  error: string;
  mainSiteHref: string;
}

export function renderBrandGlyph(): string {
  return `
    <span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30" aria-hidden="true">
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none">
        <path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </span>
  `;
}

export function renderSignInView(props: SignInViewProps): string {
  return `
    <div class="min-h-dvh flex flex-col bg-[#0B0D13] text-[#F1F3F9]">
      <header class="h-14 border-b border-white/8 px-4 sm:px-8 flex items-center justify-between">
        <div class="flex items-center gap-2.5 min-w-0">
          ${renderBrandGlyph()}
          <div class="min-w-0">
            <div class="text-sm font-semibold tracking-tight text-white truncate">Clip Downloader</div>
            <div class="text-[11px] font-mono text-emerald-400/90 leading-none mt-0.5">Reseller Portal</div>
          </div>
        </div>
        <a
          href="${escapeHtml(props.mainSiteHref)}"
          class="inline-flex min-h-[40px] items-center text-xs font-medium text-[#9DA6BC] hover:text-white whitespace-nowrap"
        >
          Back to main site
        </a>
      </header>

      <main class="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
        <div class="w-full max-w-[440px]">
          <div class="surface-panel rounded-xl p-6 sm:p-8">
            <p class="font-mono text-[11px] tracking-wider uppercase text-emerald-400">
              Authorized Partner Access
            </p>
            <h1 class="mt-2 text-2xl font-semibold tracking-tight text-white">
              Sign in with your reseller license
            </h1>
            <p class="mt-2 text-sm leading-relaxed text-[#9DA6BC]">
              Use your separate <span class="font-mono text-[#E2E8F0]">RS-</span> partner license key to generate customer keys, track your points balance, and handle PC transfer requests.
            </p>

            ${
              props.restoring
                ? `
                  <div
                    id="restoring-session-banner"
                    role="status"
                    aria-live="polite"
                    class="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-4 py-5 flex items-center gap-3.5"
                  >
                    <span class="inline-block h-5 w-5 shrink-0 rounded-full border-2 border-emerald-400/30 border-t-emerald-400 animate-spin" aria-hidden="true"></span>
                    <div class="min-w-0">
                      <p class="text-sm font-semibold text-white">Restoring your saved login…</p>
                      <p class="text-xs text-[#9DA6BC] mt-0.5 truncate">
                        ${props.savedResellerName ? `Signing back in as ${escapeHtml(props.savedResellerName)}` : 'Verifying your reseller session with the licensing server.'}
                      </p>
                    </div>
                  </div>
                `
                : `
                  ${
                    props.savedResellerName
                      ? `
                        <div
                          id="saved-session-retry-card"
                          class="mt-5 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5"
                        >
                          <div class="min-w-0">
                            <p class="text-xs font-semibold text-emerald-200 truncate">
                              Saved login found (${escapeHtml(props.savedResellerName)})
                            </p>
                            <p class="text-[11px] text-[#9DA6BC]">Retry connecting or forget this saved session.</p>
                          </div>
                          <div class="flex items-center gap-2 shrink-0">
                            <button
                              id="retry-saved-login"
                              type="button"
                              class="min-h-[32px] rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 cursor-pointer whitespace-nowrap transition-colors"
                            >
                              Retry login
                            </button>
                            <button
                              id="forget-saved-login"
                              type="button"
                              class="min-h-[32px] rounded-md border border-white/12 px-2.5 py-1 text-xs font-medium text-[#CBD2E4] hover:border-white/25 hover:text-white cursor-pointer whitespace-nowrap transition-colors"
                            >
                              Forget
                            </button>
                          </div>
                        </div>
                      `
                      : ''
                  }

                  <form id="reseller-signin-form" class="mt-6 space-y-4" novalidate>
                    <div>
                      <label for="reseller-key-input" class="block text-xs font-semibold text-[#CBD2E4]">
                        Reseller license key
                      </label>
                      <div class="relative mt-1.5">
                        <input
                          id="reseller-key-input"
                          name="resellerKey"
                          type="${props.showKey ? 'text' : 'password'}"
                          value="${escapeHtml(props.keyValue)}"
                          placeholder="RS-••••••••••••••••••••••••••••••••"
                          autocomplete="current-password"
                          spellcheck="false"
                          class="field-input font-mono pr-16"
                          ${props.submitting ? 'disabled' : ''}
                          required
                        />
                        <button
                          id="toggle-key-visibility"
                          type="button"
                          aria-label="${props.showKey ? 'Hide reseller license key' : 'Show reseller license key'}"
                          aria-pressed="${props.showKey ? 'true' : 'false'}"
                          class="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                        >
                          ${props.showKey ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    </div>

                    <label
                      for="remember-login-checkbox"
                      class="flex items-start gap-3 rounded-lg border border-white/8 bg-[#0D1018]/80 px-3.5 py-2.5 cursor-pointer hover:border-white/15 transition-colors select-none"
                    >
                      <input
                        id="remember-login-checkbox"
                        name="rememberLogin"
                        type="checkbox"
                        ${props.rememberLogin ? 'checked' : ''}
                        ${props.submitting ? 'disabled' : ''}
                        class="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#0B0D13] accent-emerald-500 cursor-pointer"
                      />
                      <span class="min-w-0 leading-snug">
                        <span class="block text-xs font-semibold text-[#E2E8F0]">Save login on this device</span>
                        <span class="block text-[11px] text-[#8C96AD] mt-0.5">Keep me signed in for 30 days. Uncheck on a shared PC.</span>
                      </span>
                    </label>

                    ${
                      props.error
                        ? `<div id="signin-error" role="alert" class="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200">${escapeHtml(props.error)}</div>`
                        : ''
                    }

                    <button
                      id="reseller-signin-submit"
                      type="submit"
                      ${props.submitting ? 'disabled' : ''}
                      class="w-full min-h-[44px] inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-[#06120D] hover:bg-emerald-400 disabled:opacity-60 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      ${props.submitting ? 'Verifying license…' : 'Sign in to Reseller Portal'}
                    </button>
                  </form>
                `
            }

            <div class="mt-5 pt-5 border-t border-white/8 flex flex-col gap-3">
              <div class="flex items-center justify-between gap-3">
                <span class="text-xs text-[#8C96AD]">Want to inspect the portal workflow first?</span>
                <button
                  id="enter-demo-btn"
                  type="button"
                  class="min-h-[36px] shrink-0 text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap"
                >
                  Open interactive preview
                </button>
              </div>
              <p class="text-[12px] leading-relaxed text-[#7E879E]">
                Reseller keys (<span class="font-mono text-[#B7C0D6]">RS-</span>) are isolated from customer desktop keys (<span class="font-mono text-[#B7C0D6]">CD-</span>) and cannot activate the Windows app directly.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  `;
}
