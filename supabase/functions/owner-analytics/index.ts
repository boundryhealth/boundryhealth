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

  let body: {
    passcode?: string;
    historyOnly?: boolean;
    historyQuery?: { days?: number; roleFamily?: string; clusterId?: string };
  } = {};
  try {
    body = (await req.json()) as typeof body;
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

  const reqDays = Number(body.historyQuery?.days);
  const windowDays = [30, 90, 180].includes(reqDays) ? reqDays : 90;
  const roleFamily =
    typeof body.historyQuery?.roleFamily === 'string' && body.historyQuery.roleFamily.trim()
      ? body.historyQuery.roleFamily.trim().slice(0, 80)
      : 'All';
  const clusterId =
    typeof body.historyQuery?.clusterId === 'string' && body.historyQuery.clusterId.trim()
      ? body.historyQuery.clusterId.trim().slice(0, 80)
      : 'All';

  const cutoffDateObj = new Date();
  cutoffDateObj.setUTCDate(cutoffDateObj.getUTCDate() - (windowDays - 1));
  const cutoffDateIso = cutoffDateObj.toISOString().slice(0, 10);

  async function loadMarketHistory() {
    let rollupQuery = supabase
      .from('market_daily_rollups')
      .select(
        'snapshot_date, role_family, cluster_id, cluster_name, open_roles, entry_roles, disclosed_pay_count, median_salary_gbp'
      )
      .gte('snapshot_date', cutoffDateIso)
      .order('snapshot_date', { ascending: true })
      .limit(10000);

    if (roleFamily !== 'All') {
      rollupQuery = rollupQuery.eq('role_family', roleFamily);
    }
    if (clusterId !== 'All') {
      rollupQuery = rollupQuery.eq('cluster_id', clusterId);
    }

    let jobQuery = supabase
      .from('job_listing_history')
      .select(
        'job_key, source_id, title, employer, cluster_id, cluster_name, role_family, sub_sector, seniority, salary_min_gbp, salary_max_gbp, posted_source, apply_url, first_seen_date, last_seen_date, is_active'
      )
      .gte('last_seen_date', cutoffDateIso)
      .order('last_seen_date', { ascending: false })
      .order('is_active', { ascending: false })
      .limit(1000);

    if (roleFamily !== 'All') {
      jobQuery = jobQuery.eq('role_family', roleFamily);
    }
    if (clusterId !== 'All') {
      jobQuery = jobQuery.eq('cluster_id', clusterId);
    }

    const [rollupRes, jobRes] = await Promise.all([rollupQuery, jobQuery]);

    const rollupRows = !rollupRes.error && Array.isArray(rollupRes.data) ? rollupRes.data : [];
    const jobRows = !jobRes.error && Array.isArray(jobRes.data) ? jobRes.data : [];

    // If Supabase history tables are populated, aggregate straight from them
    if (rollupRows.length > 0) {
      const byDate = new Map<
        string,
        { openRoles: number; entryRoles: number; disclosedPayCount: number; weightedVal: number; weightSum: number }
      >();

      for (const r of rollupRows) {
        const dt = String(r.snapshot_date);
        let bucket = byDate.get(dt);
        if (!bucket) {
          bucket = { openRoles: 0, entryRoles: 0, disclosedPayCount: 0, weightedVal: 0, weightSum: 0 };
          byDate.set(dt, bucket);
        }
        bucket.openRoles += Number(r.open_roles) || 0;
        bucket.entryRoles += Number(r.entry_roles) || 0;
        const payCount = Number(r.disclosed_pay_count) || 0;
        bucket.disclosedPayCount += payCount;
        if (typeof r.median_salary_gbp === 'number' && payCount > 0) {
          bucket.weightedVal += r.median_salary_gbp * payCount;
          bucket.weightSum += payCount;
        }
      }

      const series = [...byDate.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, b]) => ({
          date,
          openRoles: b.openRoles,
          entryRoles: b.entryRoles,
          disclosedPayCount: b.disclosedPayCount,
          medianSalaryGbp: b.weightSum > 0 ? Math.round(b.weightedVal / b.weightSum) : null,
        }));

      const mappedJobs = jobRows.map((j) => ({
        jobKey: String(j.job_key),
        sourceId: String(j.source_id),
        title: String(j.title),
        employer: String(j.employer),
        clusterId: String(j.cluster_id),
        clusterName: String(j.cluster_name),
        roleFamily: String(j.role_family),
        subSector: String(j.sub_sector),
        seniority: String(j.seniority),
        salaryMinGbp: typeof j.salary_min_gbp === 'number' ? j.salary_min_gbp : null,
        salaryMaxGbp: typeof j.salary_max_gbp === 'number' ? j.salary_max_gbp : null,
        postedSource: String(j.posted_source),
        applyUrl: typeof j.apply_url === 'string' ? j.apply_url : null,
        firstSeenDate: String(j.first_seen_date),
        lastSeenDate: String(j.last_seen_date),
        isActive: Boolean(j.is_active),
      }));

      const midSalaries = mappedJobs
        .filter(
          (j) =>
            typeof j.salaryMinGbp === 'number' &&
            typeof j.salaryMaxGbp === 'number' &&
            j.salaryMinGbp >= 18000 &&
            j.salaryMaxGbp <= 350000
        )
        .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2)
        .sort((a, b) => a - b);

      const latest = series[series.length - 1];
      const first = series[0];
      const peakOpenRoles = series.reduce((m, s) => Math.max(m, s.openRoles), 0);
      const netChangePct =
        series.length >= 2 && first && first.openRoles > 0
          ? Math.round(((latest.openRoles - first.openRoles) / first.openRoles) * 1000) / 10
          : null;
      const entrySharePct =
        latest && latest.openRoles > 0
          ? Math.round((latest.entryRoles / latest.openRoles) * 1000) / 10
          : 0;

      return {
        source: 'supabase' as const,
        windowDays,
        roleFamily,
        clusterId,
        daysRecorded: series.length,
        latestDate: latest?.date ?? null,
        earliestDate: first?.date ?? null,
        latestOpenRoles: latest?.openRoles ?? 0,
        startOpenRoles: first?.openRoles ?? 0,
        peakOpenRoles,
        netChangePct,
        medianSalaryGbp:
          midSalaries.length > 0
            ? Math.round(midSalaries[Math.floor(midSalaries.length / 2)])
            : latest?.medianSalaryGbp ?? null,
        entrySharePct,
        disclosedPayCount: midSalaries.length || (latest?.disclosedPayCount ?? 0),
        uniqueRolesSeen: mappedJobs.length,
        activeRolesCount: mappedJobs.filter((j) => j.isActive).length,
        closedRolesCount: mappedJobs.filter((j) => !j.isActive).length,
        series,
        jobs: mappedJobs.slice(0, 200),
      };
    }

    // Fallback to static live-history.json published on boundry.space until Supabase history tables are seeded
    try {
      const histRes = await fetch('https://boundry.space/data/live-history.json');
      if (histRes.ok) {
        const histJson = (await histRes.json()) as {
          days?: Array<{
            date: string;
            cells: Array<{
              roleFamily: string;
              clusterId: string;
              openRoles: number;
              entryRoles: number;
              disclosedPayCount: number;
              medianSalaryGbp: number | null;
            }>;
          }>;
        };
        const matchingDays = (histJson.days ?? [])
          .filter((d) => d.date >= cutoffDateIso)
          .sort((a, b) => a.date.localeCompare(b.date));

        const series = matchingDays.map((d) => {
          const cells = (d.cells ?? []).filter(
            (c) =>
              (roleFamily === 'All' || c.roleFamily === roleFamily) &&
              (clusterId === 'All' || c.clusterId === clusterId)
          );
          const openRoles = cells.reduce((s, c) => s + c.openRoles, 0);
          const entryRoles = cells.reduce((s, c) => s + c.entryRoles, 0);
          const disclosedPayCount = cells.reduce((s, c) => s + c.disclosedPayCount, 0);
          const weighted = cells.filter(
            (c) => typeof c.medianSalaryGbp === 'number' && c.disclosedPayCount > 0
          );
          const wSum = weighted.reduce((s, c) => s + c.disclosedPayCount, 0);
          const medianSalaryGbp =
            wSum > 0
              ? Math.round(
                  weighted.reduce((s, c) => s + (c.medianSalaryGbp as number) * c.disclosedPayCount, 0) /
                    wSum
                )
              : null;
          return { date: d.date, openRoles, entryRoles, disclosedPayCount, medianSalaryGbp };
        });

        const latest = series[series.length - 1];
        const first = series[0];
        const peakOpenRoles = series.reduce((m, s) => Math.max(m, s.openRoles), 0);
        const netChangePct =
          series.length >= 2 && first && first.openRoles > 0
            ? Math.round(((latest.openRoles - first.openRoles) / first.openRoles) * 1000) / 10
            : null;
        const entrySharePct =
          latest && latest.openRoles > 0
            ? Math.round((latest.entryRoles / latest.openRoles) * 1000) / 10
            : 0;

        return {
          source: 'static-rollup' as const,
          windowDays,
          roleFamily,
          clusterId,
          daysRecorded: series.length,
          latestDate: latest?.date ?? null,
          earliestDate: first?.date ?? null,
          latestOpenRoles: latest?.openRoles ?? 0,
          startOpenRoles: first?.openRoles ?? 0,
          peakOpenRoles,
          netChangePct,
          medianSalaryGbp: latest?.medianSalaryGbp ?? null,
          entrySharePct,
          disclosedPayCount: latest?.disclosedPayCount ?? 0,
          uniqueRolesSeen: 0,
          activeRolesCount: 0,
          closedRolesCount: 0,
          series,
          jobs: [],
        };
      }
    } catch {
      // Ignore fallback error
    }

    return {
      source: 'supabase' as const,
      windowDays,
      roleFamily,
      clusterId,
      daysRecorded: 0,
      latestDate: null,
      earliestDate: null,
      latestOpenRoles: 0,
      startOpenRoles: 0,
      peakOpenRoles: 0,
      netChangePct: null,
      medianSalaryGbp: null,
      entrySharePct: 0,
      disclosedPayCount: 0,
      uniqueRolesSeen: 0,
      activeRolesCount: 0,
      closedRolesCount: 0,
      series: [],
      jobs: [],
    };
  }

  if (body.historyOnly) {
    const marketHistory = await loadMarketHistory();
    return new Response(
      JSON.stringify({
        ok: true,
        marketHistory,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const now = new Date();
  const thisMonthKey = now.toISOString().slice(0, 7);
  const lastMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const lastMonthKey = lastMonthDate.toISOString().slice(0, 7);
  const sixMonthsStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const sixMonthsStartIso = sixMonthsStart.toISOString();

  // Build ordered list of the last 6 calendar months (YYYY-MM)
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    monthKeys.push(d.toISOString().slice(0, 7));
  }

  const [exactTotalRes, subsRes, marketHistory] = await Promise.all([
    supabase
      .from('analytics_events')
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'page_view'),
    supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, confirmed, unsubscribed_at, created_at')
      .order('created_at', { ascending: false })
      .limit(1000),
    loadMarketHistory(),
  ]);

  if (exactTotalRes.error) {
    return new Response(JSON.stringify({ ok: false, error: exactTotalRes.error.message }), {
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

  // Paginate recent 6-month events in chunks of 1000 (up to 15,000 events) so PostgREST's 1000-row cap never clips monthly comparisons
  const events: Array<{
    created_at: string;
    event_type: string;
    target: string | null;
    session_id: string;
  }> = [];
  const PAGE_SIZE = 1000;
  for (let page = 0; page < 15; page += 1) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const pageRes = await supabase
      .from('analytics_events')
      .select('created_at, event_type, target, session_id')
      .gte('created_at', sixMonthsStartIso)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (pageRes.error) {
      return new Response(JSON.stringify({ ok: false, error: pageRes.error.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const batch = pageRes.data ?? [];
    events.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  const sessions = new Set<string>();
  const monthSessions = new Map<string, Set<string>>();
  const monthlyStats = new Map<string, { views: number; exports: number }>();
  for (const mk of monthKeys) {
    monthSessions.set(mk, new Set<string>());
    monthlyStats.set(mk, { views: 0, exports: 0 });
  }

  const viewsByModule: Record<string, number> = {
    clusters: 0,
    forecast: 0,
    scope: 0,
  };
  const clusterCounts: Record<string, number> = {};
  const searchCounts: Record<string, number> = {};
  const dailyMap: Record<string, { views: number; exports: number }> = {};

  let sixMonthViews = 0;
  let csvExports = 0;

  for (const ev of events) {
    sessions.add(ev.session_id);
    const day = (ev.created_at || '').slice(0, 10);
    const month = (ev.created_at || '').slice(0, 7);
    if (day && !dailyMap[day]) {
      dailyMap[day] = { views: 0, exports: 0 };
    }
    if (month && monthSessions.has(month)) {
      monthSessions.get(month)!.add(ev.session_id);
    }

    if (ev.event_type === 'page_view') {
      sixMonthViews += 1;
      if (day) dailyMap[day].views += 1;
      if (month && monthlyStats.has(month)) {
        monthlyStats.get(month)!.views += 1;
      }
      const modKey =
        ev.target === 'cluster-map'
          ? 'clusters'
          : ev.target === 'market-forecast'
          ? 'forecast'
          : ev.target || 'other';
      if (modKey in viewsByModule) {
        viewsByModule[modKey] += 1;
      } else {
        viewsByModule[modKey] = (viewsByModule[modKey] || 0) + 1;
      }
    } else if (ev.event_type === 'csv_export') {
      csvExports += 1;
      if (day) dailyMap[day].exports += 1;
      if (month && monthlyStats.has(month)) {
        monthlyStats.get(month)!.exports += 1;
      }
    } else if (ev.event_type === 'cluster_select' && ev.target) {
      clusterCounts[ev.target] = (clusterCounts[ev.target] || 0) + 1;
    } else if (ev.event_type === 'search' && ev.target) {
      const term = ev.target.trim().toLowerCase();
      if (term) searchCounts[term] = (searchCounts[term] || 0) + 1;
    }
  }

  const totalViews = typeof exactTotalRes.count === 'number' ? exactTotalRes.count : sixMonthViews;
  const thisMonthViews = monthlyStats.get(thisMonthKey)?.views ?? 0;
  const lastMonthViews = monthlyStats.get(lastMonthKey)?.views ?? 0;
  const thisMonthUniqueVisitors = monthSessions.get(thisMonthKey)?.size ?? 0;

  const monthlySeries = monthKeys.map((mk) => {
    const [yr, mo] = mk.split('-').map(Number);
    const label = new Date(Date.UTC(yr, (mo || 1) - 1, 1)).toLocaleDateString('en-GB', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const st = monthlyStats.get(mk) ?? { views: 0, exports: 0 };
    return {
      month: mk,
      label,
      views: st.views,
      uniqueVisitors: monthSessions.get(mk)?.size ?? 0,
      exports: st.exports,
    };
  });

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
        thisMonthKey,
        thisMonthViews,
        lastMonthViews,
        thisMonthUniqueVisitors,
        uniqueVisitors: sessions.size,
        totalEvents: events.length,
        csvExports,
        viewsByModule,
        topClusters,
        topSearches,
        dailySeries,
        monthlySeries,
        lastUpdatedAt: new Date().toISOString(),
      },
      marketHistory,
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
