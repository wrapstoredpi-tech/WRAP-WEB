/**
 * src/lib/supabase.js
 * WrapStore Website — Supabase client (anon key ONLY, never service-role).
 *
 * Requires explicit VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY configuration.
 * Fails closed when configuration is missing or invalid; never falls back to a
 * hardcoded project URL or key and never guesses environment by hostname.
 */
import { createClient } from '@supabase/supabase-js';

const PRODUCTION_PROJECT_REF = 'ppwpedkqlgjvdosxabtf';
const SUPABASE_API_HOST_REGEX = /^[a-z0-9][a-z0-9-]{1,62}\.supabase\.co$/i;
const APPROVED_CUSTOM_DOMAINS = Object.freeze([]);

function readEnvValue(key) {
  if (typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env[key] === 'string') {
    return import.meta.env[key];
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key];
  }
  return '';
}

function getEnvContext() {
  const mode =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.MODE) ||
    (typeof process !== 'undefined' && process.env && process.env.NODE_ENV) ||
    'development';
  const appEnv =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_APP_ENV) ||
    readEnvValue('VITE_APP_ENV') ||
    '';
  const allowedDomainsRaw =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_CUSTOM_DOMAINS) ||
    readEnvValue('VITE_SUPABASE_CUSTOM_DOMAINS') ||
    '';
  const customDomains = allowedDomainsRaw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

  return {
    mode: String(mode || 'development'),
    appEnv: String(appEnv || '').trim(),
    customDomains,
  };
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8');
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

function extractProjectRef(parsedUrl, jwtPayload) {
  if (parsedUrl?.hostname) {
    const host = parsedUrl.hostname.toLowerCase();
    if (SUPABASE_API_HOST_REGEX.test(host)) {
      return host.split('.')[0];
    }
    if (typeof jwtPayload?.ref === 'string' && jwtPayload.ref.trim()) {
      return jwtPayload.ref.trim().toLowerCase();
    }
    return host;
  }
  return 'unknown';
}

function isApprovedSupabaseHost(hostname, customDomains = []) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return false;
  if (SUPABASE_API_HOST_REGEX.test(host)) return true;
  const allowlist = new Set([...APPROVED_CUSTOM_DOMAINS, ...customDomains]);
  return allowlist.has(host);
}

function isPlaceholderValue(value) {
  const lower = String(value || '').trim().toLowerCase();
  return (
    !lower ||
    lower.includes('placeholder') ||
    lower.includes('<your-project-ref>') ||
    lower.includes('<your-anon-key>')
  );
}

function isStagingBuildContext({ mode, appEnv, isStaging }) {
  if (typeof isStaging === 'boolean') return isStaging;
  const m = String(mode || '').trim().toLowerCase();
  const a = String(appEnv || '').trim().toLowerCase();
  return m === 'staging' || a === 'staging';
}

export function initializeSupabaseClient({
  url,
  anonKey,
  mode,
  appEnv,
  isStaging,
  customDomains,
  clientFactory = createClient,
  logger = console,
} = {}) {
  const rawUrl = String(url ?? '').trim();
  const rawAnonKey = String(anonKey ?? '').trim();
  const ctx = getEnvContext();
  const effectiveMode = mode || ctx.mode;
  const effectiveAppEnv = appEnv !== undefined ? String(appEnv || '').trim() : ctx.appEnv;
  const effectiveCustomDomains = Array.isArray(customDomains)
    ? customDomains.map((d) => String(d || '').trim().toLowerCase()).filter(Boolean)
    : ctx.customDomains;
  const stagingBuild = isStagingBuildContext({
    mode: effectiveMode,
    appEnv: effectiveAppEnv,
    isStaging,
  });

  let configError = null;
  let parsedUrl = null;
  let jwtPayload = null;

  if (!rawUrl || isPlaceholderValue(rawUrl)) {
    configError =
      'Missing VITE_SUPABASE_URL. Explicitly configure VITE_SUPABASE_URL (https://<project-ref>.supabase.co) and VITE_SUPABASE_ANON_KEY.';
  } else if (rawUrl.toLowerCase().includes('supabase.com/dashboard')) {
    configError =
      'Invalid VITE_SUPABASE_URL: dashboard URL detected instead of the project API URL (https://<project-ref>.supabase.co).';
  } else {
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      parsedUrl = null;
    }

    if (
      !parsedUrl ||
      parsedUrl.protocol !== 'https:' ||
      !parsedUrl.hostname ||
      parsedUrl.username ||
      parsedUrl.password ||
      (parsedUrl.pathname && parsedUrl.pathname !== '/') ||
      parsedUrl.search ||
      parsedUrl.hash ||
      !isApprovedSupabaseHost(parsedUrl.hostname, effectiveCustomDomains)
    ) {
      configError =
        'Invalid VITE_SUPABASE_URL: must be an approved HTTPS Supabase project URL (e.g. https://<project-ref>.supabase.co).';
    }
  }

  if (!configError && (!rawAnonKey || isPlaceholderValue(rawAnonKey))) {
    configError =
      'Missing VITE_SUPABASE_ANON_KEY. Explicitly configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';
  }

  if (!configError) {
    jwtPayload = decodeJwtPayload(rawAnonKey);
    if (jwtPayload?.role === 'service_role') {
      configError =
        '[WrapStore] SECURITY: VITE_SUPABASE_ANON_KEY contains a SERVICE ROLE KEY. ' +
        'This key bypasses RLS and must NEVER be used in a browser frontend. Replace it with the public anon key.';
    }
  }

  const candidateRef = parsedUrl ? extractProjectRef(parsedUrl, jwtPayload) : null;
  const jwtRef = typeof jwtPayload?.ref === 'string' ? jwtPayload.ref.trim().toLowerCase() : null;

  if (
    !configError &&
    stagingBuild &&
    (candidateRef === PRODUCTION_PROJECT_REF || jwtRef === PRODUCTION_PROJECT_REF)
  ) {
    configError =
      `SAFETY BLOCK: Production Supabase project (${PRODUCTION_PROJECT_REF}) is prohibited in a staging build. ` +
      'Configure your staging Supabase branch URL and anon key instead.';
  }

  if (configError) {
    logger?.error?.(`[WrapStore] Supabase disabled (fail-closed, buildMode=${effectiveMode}): ${configError}`);
    return {
      supabaseConfigured: false,
      supabase: null,
      projectRef: null,
      configError,
    };
  }

  const projectRef = candidateRef;
  const safeUrl = parsedUrl.origin;

  const client = clientFactory(safeUrl, rawAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      flowType: 'pkce',
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 5,
      },
    },
  });

  logger?.info?.(
    `[WrapStore] Supabase client initialized (projectRef=${projectRef}, buildMode=${effectiveMode})`
  );

  return {
    supabaseConfigured: true,
    supabase: client,
    projectRef,
    configError: null,
  };
}

function showBrowserConfigBanner(errorText) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !errorText) return;

  const renderBanner = () => {
    if (!document.body || document.getElementById('wrapstore-supabase-config-error')) return;
    const banner = document.createElement('div');
    banner.id = 'wrapstore-supabase-config-error';
    banner.setAttribute('role', 'alert');
    banner.style.cssText =
      'position:fixed;bottom:16px;left:16px;right:16px;z-index:99999;max-width:720px;margin:0 auto;' +
      'padding:14px 16px;border-radius:8px;background:#7f1d1d;color:#fef2f2;' +
      'font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.45;' +
      'box-shadow:0 10px 25px rgba(0,0,0,0.25);border:1px solid #ef4444;';

    const title = document.createElement('strong');
    title.textContent = 'Supabase Configuration Error (Fail-Closed)';
    title.style.display = 'block';
    title.style.marginBottom = '4px';

    const detail = document.createElement('span');
    detail.textContent = errorText;

    banner.appendChild(title);
    banner.appendChild(detail);
    document.body.appendChild(banner);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderBanner, { once: true });
  } else {
    renderBanner();
  }
}

const viteUrl =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_URL
    : undefined;
const viteAnonKey =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_ANON_KEY
    : undefined;

const resolvedUrl = viteUrl || readEnvValue('VITE_SUPABASE_URL');
const resolvedAnonKey = viteAnonKey || readEnvValue('VITE_SUPABASE_ANON_KEY');
const envContext = getEnvContext();

const initResult = initializeSupabaseClient({
  url: resolvedUrl,
  anonKey: resolvedAnonKey,
  mode: envContext.mode,
  appEnv: envContext.appEnv,
  customDomains: envContext.customDomains,
});

export const supabaseConfigured = initResult.supabaseConfigured;
export const supabaseProjectRef = initResult.projectRef;
export const supabaseConfigError = initResult.configError;
export const supabase = initResult.supabase;

if (!supabaseConfigured && supabaseConfigError) {
  showBrowserConfigBanner(supabaseConfigError);
}

export default supabase;
