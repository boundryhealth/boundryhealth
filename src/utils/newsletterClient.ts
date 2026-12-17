import { getSupabaseClient, SUPABASE_URL } from '../lib/supabaseClient';

export type SubscriberListPreference = 'Jobs' | 'Forecast' | 'Both';

export const SUBSCRIBER_ROLE_TAGS = [
  'Student / Recent Grad',
  'Industry / Lab / R&D',
  'Hiring / Recruiter / HR',
  'Investor / Market Observer',
] as const;

export type SubscriberRoleTag = (typeof SUBSCRIBER_ROLE_TAGS)[number];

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

export async function setSubscriberRole(
  email: string,
  roleTag: SubscriberRoleTag
): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    return { ok: false, error: 'Invalid email address.' };
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('set_subscriber_role', {
        p_email: cleanEmail,
        p_role_tag: roleTag,
      });
      if (error) {
        return { ok: false, error: error.message || 'Could not save role preference.' };
      }
      const parsed = data as { ok?: boolean; error?: string } | null;
      if (!parsed?.ok) {
        return { ok: false, error: parsed?.error || 'Could not save role preference.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while saving role preference.' };
    }
  }

  try {
    const res = await fetch('/api/newsletter/role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, roleTag }),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return { ok: false, error: 'Could not save role preference right now.' };
    }
    const json = (await res.json()) as { ok?: boolean; error?: string };
    return json.ok ? { ok: true } : { ok: false, error: json.error || 'Could not save role preference.' };
  } catch {
    return { ok: false, error: 'Network error while saving role preference.' };
  }
}

export async function setSubscriberRoleByToken(
  token: string,
  roleTag: string
): Promise<{ ok: boolean; roleTag?: SubscriberRoleTag; error?: string }> {
  if (!SUBSCRIBER_ROLE_TAGS.includes(roleTag as SubscriberRoleTag)) {
    return { ok: false, error: 'Unrecognized subscriber role selection.' };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured in this build.' };
  }
  const { data, error } = await supabase.rpc('set_subscriber_role_by_token', {
    p_token: token,
    p_role_tag: roleTag,
  });
  if (error) {
    return { ok: false, error: error.message || 'Invalid or expired subscriber link.' };
  }
  const parsed = data as { ok?: boolean; role_tag?: SubscriberRoleTag; error?: string } | null;
  if (!parsed?.ok) {
    return { ok: false, error: parsed?.error || 'Invalid or expired subscriber link.' };
  }
  return { ok: true, roleTag: parsed.role_tag ?? (roleTag as SubscriberRoleTag) };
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

export async function deleteOwnerSubscriber(
  backendMode: 'express' | 'supabase',
  token: string,
  email: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    return { ok: false, error: 'Subscriber email is required.' };
  }

  if (backendMode === 'supabase') {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode: token,
          action: 'delete_subscriber',
          subscriberEmail: cleanEmail,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || `Delete failed (HTTP ${res.status}).` };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while deleting subscriber.' };
    }
  }

  try {
    const res = await fetch(`/api/newsletter/subscribers/${encodeURIComponent(cleanEmail)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `Delete failed (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error while deleting subscriber.' };
  }
}
