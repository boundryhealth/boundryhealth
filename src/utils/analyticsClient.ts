import { getSupabaseClient } from '../lib/supabaseClient';

export type ClientEventType =
  | 'page_view'
  | 'search'
  | 'filter_change'
  | 'csv_export'
  | 'cluster_select'
  | 'ai_referral'
  | 'job_view'
  | 'job_apply';

export type AnalyticsConsentState = 'accepted' | 'declined' | 'unset';

const CONSENT_STORAGE_KEY = 'boundry_analytics_consent';
const SESSION_STORAGE_KEY = 'boundry_sid';

export function getAnalyticsConsent(): AnalyticsConsentState {
  try {
    const val = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (val === 'accepted' || val === 'declined') return val;
    return 'unset';
  } catch {
    return 'unset';
  }
}

export function setAnalyticsConsent(state: 'accepted' | 'declined'): void {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, state);
    if (state === 'declined') {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function getAnonymousSessionId(): string | null {
  if (getAnalyticsConsent() !== 'accepted') return null;
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 12);
    const generated = `sid_${randomPart}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return null;
  }
}

export function detectAiReferrer(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const ref = (document.referrer || '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    const utm = (params.get('utm_source') || params.get('ref') || '').toLowerCase();
    const combined = `${ref} ${utm}`;
    if (/chatgpt\.com|chat\.openai\.com|\bchatgpt\b/.test(combined)) return 'chatgpt';
    if (/perplexity\.ai|\bperplexity\b/.test(combined)) return 'perplexity';
    if (/gemini\.google\.com|\bgemini\b|\bbard\.google\.com/.test(combined)) return 'gemini';
    if (/copilot\.microsoft\.com|\bcopilot\b|bing\.com\/chat/.test(combined)) return 'copilot';
    if (/claude\.ai|\bclaude\b/.test(combined)) return 'claude';
    return null;
  } catch {
    return null;
  }
}

export function trackEvent(
  type: ClientEventType,
  target: string,
  meta?: Record<string, string | number | boolean>
): void {
  try {
    const sessionId = getAnonymousSessionId();
    if (!sessionId) return;

    const cleanTarget = String(target ?? '').trim().slice(0, 160);
    if (!cleanTarget) return;

    const sourcePage =
      typeof window !== 'undefined' ? (window.location.pathname || '/').slice(0, 160) : '/';
    const aiReferrer = detectAiReferrer();

    const supabase = getSupabaseClient();
    if (supabase) {
      void supabase
        .from('analytics_events')
        .insert({
          event_type: type,
          target: cleanTarget,
          source_page: sourcePage,
          session_id: sessionId,
          ai_referrer: aiReferrer,
          meta: meta ?? {},
        })
        .then(() => undefined);
    }

    // Also notify local Express server if running in dev/Node preview
    if (
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ) {
      fetch('/api/analytics/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          target: cleanTarget,
          sessionId,
          sourcePage,
          aiReferrer,
          meta: meta ?? {},
        }),
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // Non-blocking analytics
  }
}
