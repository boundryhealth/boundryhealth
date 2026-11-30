import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function sanitizeSupabaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  // Guard against accidental Markdown links like "[https://ref.supabase.co](https://ref.supabase.co)"
  const urlMatch = trimmed.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i);
  if (urlMatch) return urlMatch[0];
  return trimmed.replace(/\/+$/, '');
}

export const SUPABASE_URL = sanitizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined);
export const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedClient;
}
