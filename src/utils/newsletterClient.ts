import { getSupabaseClient } from '../lib/supabaseClient';

export type SubscriberListPreference = 'Jobs' | 'Forecast' | 'Both';

export interface SubscribeResult {
  ok: boolean;
  status?:
    | 'subscribed'
    | 'already_subscribed'
    | 'pending_confirmation'
    | 'already_confirmed_updated'
    | 'saved_local';
  error?: string;
}

export async function subscribeNewsletter(
  email: string,
  listPreference: SubscriberListPreference = 'Both',
  sourcePage = '/'
): Promise<SubscribeResult> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('subscribe_newsletter', {
        p_email: cleanEmail,
        p_list_preference: listPreference,
        p_source_page: sourcePage || '/',
      });
      if (error) {
        return { ok: false, error: error.message || 'Could not save subscription right now.' };
      }
      const parsed = data as { ok?: boolean; status?: SubscribeResult['status']; error?: string } | null;
      if (!parsed?.ok) {
        return { ok: false, error: parsed?.error || 'Could not save subscription right now.' };
      }
      return { ok: true, status: parsed.status ?? 'subscribed' };
    } catch {
      return { ok: false, error: 'Network error while saving subscription.' };
    }
  }

  // Fallback for local dev preview without Supabase env vars configured
  const legacyTrack =
    listPreference === 'Jobs' ? 'jobs' : listPreference === 'Forecast' ? 'forecast' : 'both';
  try {
    const res = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, track: legacyTrack }),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return {
        ok: false,
        error: 'Email signup backend is not configured on this preview build yet.',
      };
    }
    const json = (await res.json()) as { ok?: boolean; alreadySubscribed?: boolean; error?: string };
    if (!json.ok) {
      return { ok: false, error: json.error || 'Could not subscribe right now.' };
    }
    return {
      ok: true,
      status: json.alreadySubscribed ? 'already_confirmed_updated' : 'saved_local',
    };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function confirmSubscriptionToken(
  token: string
): Promise<{ ok: boolean; listPreference?: string; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured in this build.' };
  }
  const { data, error } = await supabase.rpc('confirm_subscription', { p_token: token });
  if (error) {
    return { ok: false, error: error.message || 'Invalid or expired confirmation link.' };
  }
  const parsed = data as { ok?: boolean; list_preference?: string; error?: string } | null;
  if (!parsed?.ok) {
    return { ok: false, error: parsed?.error || 'Invalid or expired confirmation link.' };
  }
  return { ok: true, listPreference: parsed.list_preference };
}

export async function unsubscribeByToken(
  token: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured in this build.' };
  }
  const { data, error } = await supabase.rpc('unsubscribe_by_token', { p_token: token });
  if (error) {
    return { ok: false, error: error.message || 'Invalid unsubscribe link.' };
  }
  const parsed = data as { ok?: boolean; error?: string } | null;
  if (!parsed?.ok) {
    return { ok: false, error: parsed?.error || 'Invalid unsubscribe link.' };
  }
  return { ok: true };
}
