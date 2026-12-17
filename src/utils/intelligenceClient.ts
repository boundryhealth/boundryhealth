import type { IntelligencePost, PublishIntelligencePayload } from '../../server/intelligenceStore';
import { getSupabaseClient, SUPABASE_URL } from '../lib/supabaseClient';

export type { IntelligencePost, PublishIntelligencePayload };

const VIEWED_KEY_PREFIX = 'boundry_intel_viewed_';

export async function fetchPublicIntelligencePosts(): Promise<IntelligencePost[]> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('intelligence_posts')
        .select('id, slug, title, summary, body, image_url, image_path, published, published_at, views, created_at, updated_at')
        .eq('published', true)
        .lte('published_at', new Date().toISOString())
        .order('published_at', { ascending: false })
        .limit(100);

      if (!error && Array.isArray(data)) {
        return data.map((r) => ({
          id: String(r.id),
          slug: String(r.slug),
          title: String(r.title),
          summary: typeof r.summary === 'string' ? r.summary : null,
          body: String(r.body),
          imageUrl: typeof r.image_url === 'string' ? r.image_url : null,
          imagePath: typeof r.image_path === 'string' ? r.image_path : null,
          published: Boolean(r.published),
          publishedAt: String(r.published_at),
          views: Number(r.views) || 0,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        }));
      }
    } catch {
      // Fallback to Express endpoint below
    }
  }

  try {
    const res = await fetch('/api/intelligence/posts', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const json = (await res.json()) as { ok?: boolean; posts?: IntelligencePost[] };
      if (Array.isArray(json.posts)) return json.posts;
    }
  } catch {
    // Non-blocking fallback
  }
  return [];
}

export async function recordIntelligencePostView(postId: string): Promise<number | null> {
  if (!postId) return null;
  try {
    if (typeof window !== 'undefined') {
      const storageKey = `${VIEWED_KEY_PREFIX}${postId}`;
      if (sessionStorage.getItem(storageKey) === '1') {
        return null;
      }
      sessionStorage.setItem(storageKey, '1');
    }
  } catch {
    // Proceed even if sessionStorage is blocked
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('increment_intelligence_post_view', {
        p_post_id: postId,
      });
      if (!error) {
        const parsed = data as { ok?: boolean; views?: number } | null;
        if (parsed?.ok && typeof parsed.views === 'number') {
          return parsed.views;
        }
      }
    } catch {
      // Fallback to local Express API
    }
  }

  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    try {
      const res = await fetch(`/api/intelligence/posts/${encodeURIComponent(postId)}/view`, {
        method: 'POST',
      });
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; views?: number };
        return typeof json.views === 'number' ? json.views : null;
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

export async function publishOwnerIntelligencePost(
  backendMode: 'express' | 'supabase',
  token: string,
  payload: PublishIntelligencePayload
): Promise<{ ok: boolean; post?: IntelligencePost; error?: string }> {
  if (backendMode === 'supabase') {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode: token,
          action: 'publish_intelligence',
          postInput: payload,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        post?: IntelligencePost;
        error?: string;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.post) {
        return { ok: false, error: json.error || json.message || `Publish failed (HTTP ${res.status}).` };
      }
      return { ok: true, post: json.post };
    } catch {
      return { ok: false, error: 'Network error while publishing post.' };
    }
  }

  try {
    const res = await fetch('/api/owner/intelligence', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      post?: IntelligencePost;
      error?: string;
    };
    if (!res.ok || !json.ok || !json.post) {
      return { ok: false, error: json.error || `Publish failed (HTTP ${res.status}).` };
    }
    return { ok: true, post: json.post };
  } catch {
    return { ok: false, error: 'Network error while publishing post.' };
  }
}

export async function updateOwnerIntelligenceDate(
  backendMode: 'express' | 'supabase',
  token: string,
  postId: string,
  publishedAt: string
): Promise<{ ok: boolean; post?: IntelligencePost; error?: string }> {
  if (backendMode === 'supabase') {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode: token,
          action: 'update_intelligence',
          postId,
          postInput: { publishedAt },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        post?: IntelligencePost;
        error?: string;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.post) {
        return {
          ok: false,
          error: json.error || json.message || `Reschedule failed (HTTP ${res.status}).`,
        };
      }
      return { ok: true, post: json.post };
    } catch {
      return { ok: false, error: 'Network error while updating date.' };
    }
  }

  try {
    const res = await fetch(`/api/owner/intelligence/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ publishedAt }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      post?: IntelligencePost;
      error?: string;
    };
    if (!res.ok || !json.ok || !json.post) {
      return { ok: false, error: json.error || `Reschedule failed (HTTP ${res.status}).` };
    }
    return { ok: true, post: json.post };
  } catch {
    return { ok: false, error: 'Network error while updating date.' };
  }
}

export async function deleteOwnerIntelligencePost(
  backendMode: 'express' | 'supabase',
  token: string,
  postId: string
): Promise<{ ok: boolean; error?: string }> {
  if (backendMode === 'supabase') {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode: token,
          action: 'delete_intelligence',
          postId,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || `Delete failed (HTTP ${res.status}).` };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while deleting post.' };
    }
  }

  try {
    const res = await fetch(`/api/owner/intelligence/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `Delete failed (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error while deleting post.' };
  }
}
