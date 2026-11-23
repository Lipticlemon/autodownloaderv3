export const DEFAULT_RESELLER_URL = 'https://clip-downloader-reseller.digital-world-9896a4.workers.dev';
export const DEFAULT_LICENSE_API_ORIGIN = 'https://autodownloader-license.digital-world-9896a4.workers.dev';

function normalizeHttpOrigin(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

function normalizeHttpHref(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed.replace(/\/+$/, '');
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

/**
 * Resolves the Reseller Portal href from an explicit env override, local preview,
 * workers.dev deployment, or a custom domain (yourdomain.com -> https://reseller.yourdomain.com).
 */
export function resolveResellerPortalHref(options: {
  hostname: string;
  configuredUrl?: string | null;
}): string {
  const explicit = normalizeHttpHref(options.configuredUrl);
  if (explicit) return explicit;

  const host = (options.hostname || '').trim().toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app')) {
    return '/reseller/';
  }
  if (!host || host.endsWith('.workers.dev')) {
    return DEFAULT_RESELLER_URL;
  }

  const apex = host.startsWith('www.') ? host.slice(4) : host;
  return `https://reseller.${apex}`;
}

/**
 * Resolves the licensing API origin for /api/public/site.
 * Supports local ?api= override, explicit VITE_LICENSE_API_BASE, and falls back
 * to the production licensing worker origin.
 */
export function resolveSiteApiOrigin(options: {
  search?: string;
  configuredApiBase?: string | null;
}): string {
  if (options.search) {
    const params = new URLSearchParams(options.search);
    const override = params.get('api');
    if (override) {
      try {
        const parsed = new URL(override);
        if (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
        ) {
          return parsed.origin;
        }
      } catch {
        // Ignore malformed override
      }
    }
  }

  const configured = normalizeHttpOrigin(options.configuredApiBase);
  if (configured) return configured;

  return DEFAULT_LICENSE_API_ORIGIN;
}
