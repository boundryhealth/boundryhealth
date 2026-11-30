import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  const expectedPasscode = (Deno.env.get('OWNER_ANALYTICS_PASSCODE') || '').trim();
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!expectedPasscode) {
    return new Response(
      JSON.stringify({ ok: false, error: 'OWNER_ANALYTICS_PASSCODE secret is not set in Supabase.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  if (!supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Missing Supabase server credentials.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  let body: { passcode?: string } = {};
  try {
    body = (await req.json()) as { passcode?: string };
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const provided = typeof body.passcode === 'string' ? body.passcode.trim() : '';
  if (!provided || !timingSafeEqual(provided, expectedPasscode)) {
    return new Response(JSON.stringify({ ok: false, error: 'Incorrect owner passcode.' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  const [eventsRes, subsRes] = await Promise.all([
    supabase
      .from('analytics_events')
      .select('created_at, event_type, target, session_id')
      .order('created_at', { ascending: false })
      .limit(5000),
    supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, confirmed, unsubscribed_at, created_at')
      .order('created_at', { ascending: false })
      .limit(1000),
  ]);

  if (eventsRes.error) {
    return new Response(JSON.stringify({ ok: false, error: eventsRes.error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  if (subsRes.error) {
    return new Response(JSON.stringify({ ok: false, error: subsRes.error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const events = eventsRes.data ?? [];
  const sessions = new Set<string>();
  const viewsByModule: Record<string, number> = {
    clusters: 0,
    forecast: 0,
    scope: 0,
  };
  const clusterCounts: Record<string, number> = {};
  const searchCounts: Record<string, number> = {};
  const dailyMap: Record<string, { views: number; exports: number }> = {};

  let totalViews = 0;
  let csvExports = 0;

  for (const ev of events) {
    sessions.add(ev.session_id);
    const day = (ev.created_at || '').slice(0, 10);
    if (day && !dailyMap[day]) {
      dailyMap[day] = { views: 0, exports: 0 };
    }

    if (ev.event_type === 'page_view') {
      totalViews += 1;
      if (day) dailyMap[day].views += 1;
      const modKey = ev.target === 'cluster-map' ? 'clusters' : ev.target === 'market-forecast' ? 'forecast' : ev.target;
      if (modKey in viewsByModule) {
        viewsByModule[modKey] += 1;
      } else {
        viewsByModule[modKey] = (viewsByModule[modKey] || 0) + 1;
      }
    } else if (ev.event_type === 'csv_export') {
      csvExports += 1;
      if (day) dailyMap[day].exports += 1;
    } else if (ev.event_type === 'cluster_select' && ev.target) {
      clusterCounts[ev.target] = (clusterCounts[ev.target] || 0) + 1;
    } else if (ev.event_type === 'search' && ev.target) {
      const term = ev.target.trim().toLowerCase();
      if (term) searchCounts[term] = (searchCounts[term] || 0) + 1;
    }
  }

  const topClusters = Object.entries(clusterCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, clicks]) => ({ name, clicks }));

  const topSearches = Object.entries(searchCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([term, count]) => ({ term, count }));

  const dailySeries = Object.entries(dailyMap)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([date, vals]) => ({ date, ...vals }));

  const subs = subsRes.data ?? [];
  const activeSubs = subs.filter((s) => !s.unsubscribed_at);
  const byTrack = { jobs: 0, forecast: 0, both: 0 };
  for (const s of activeSubs) {
    if (s.list_preference === 'Jobs') byTrack.jobs += 1;
    else if (s.list_preference === 'Forecast') byTrack.forecast += 1;
    else byTrack.both += 1;
  }

  return new Response(
    JSON.stringify({
      ok: true,
      analytics: {
        totalViews,
        uniqueVisitors: sessions.size,
        totalEvents: events.length,
        csvExports,
        viewsByModule,
        topClusters,
        topSearches,
        dailySeries,
        lastUpdatedAt: new Date().toISOString(),
      },
      newsletter: {
        totalSubscribers: activeSubs.length,
        confirmedCount: activeSubs.filter((s) => s.confirmed).length,
        byTrack,
        subscribers: activeSubs.map((s) => ({
          email: s.email,
          track:
            s.list_preference === 'Jobs'
              ? 'jobs'
              : s.list_preference === 'Forecast'
              ? 'forecast'
              : 'both',
          subscribedAt: s.created_at,
          confirmed: Boolean(s.confirmed),
        })),
      },
    }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
