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
    action?:
      | 'publish_intelligence'
      | 'update_intelligence'
      | 'delete_intelligence'
      | 'list_intelligence'
      | 'delete_subscriber';
    postId?: string;
    subscriberEmail?: string;
    postInput?: {
      title?: string;
      summary?: string | null;
      body?: string;
      publishedAt?: string | null;
      imageDataBase64?: string | null;
      imageMimeType?: string | null;
      imageFilename?: string | null;
    };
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

  const MIME_TO_EXT: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };

  function mapIntelligenceRow(r: Record<string, unknown>) {
    return {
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
    };
  }

  function normalizePublishedAt(raw?: string | null): string {
    const nowIso = new Date().toISOString();
    const todayUtc = nowIso.slice(0, 10);
    if (typeof raw === 'string' && raw.trim()) {
      const rawDate = raw.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        if (rawDate !== todayUtc) {
          return `${rawDate}T07:00:00.000Z`;
        }
        return nowIso;
      }
      const ms = Date.parse(rawDate);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
    return nowIso;
  }

  if (body.action === 'list_intelligence') {
    const { data, error } = await supabase
      .from('intelligence_posts')
      .select('id, slug, title, summary, body, image_url, image_path, published, published_at, views, created_at, updated_at')
      .order('published_at', { ascending: false })
      .limit(200);
    if (error) {
      return new Response(JSON.stringify({ ok: false, error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        posts: (data ?? []).map((r) => mapIntelligenceRow(r as Record<string, unknown>)),
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (body.action === 'publish_intelligence') {
    const input = body.postInput ?? {};
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 180) : '';
    const summary =
      typeof input.summary === 'string' && input.summary.trim()
        ? input.summary.trim().slice(0, 400)
        : null;
    const postBody = typeof input.body === 'string' ? input.body.trim().slice(0, 20000) : '';

    if (title.length < 2) {
      return new Response(JSON.stringify({ ok: false, error: 'Title must be at least 2 characters.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (postBody.length < 10) {
      return new Response(JSON.stringify({ ok: false, error: 'Post body must be at least 10 characters.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const publishedAt = normalizePublishedAt(input.publishedAt);

    let imageUrl: string | null = null;
    let imagePath: string | null = null;

    if (typeof input.imageDataBase64 === 'string' && input.imageDataBase64.trim()) {
      const mime = typeof input.imageMimeType === 'string' ? input.imageMimeType.toLowerCase().trim() : '';
      const ext = MIME_TO_EXT[mime];
      if (!ext) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Unsupported image format. Upload PNG, JPG, WebP, or GIF.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const cleanBase64 = input.imageDataBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const binaryStr = atob(cleanBase64);
      if (binaryStr.length === 0 || binaryStr.length > 4_500_000) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Image must be under 4.5 MB.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }

      const objectPath = `posts/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('intelligence-images')
        .upload(objectPath, bytes, {
          contentType: mime === 'image/jpg' ? 'image/jpeg' : mime,
          upsert: false,
        });

      if (uploadErr) {
        return new Response(JSON.stringify({ ok: false, error: `Image upload failed: ${uploadErr.message}` }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: pubData } = supabase.storage.from('intelligence-images').getPublicUrl(objectPath);
      imagePath = objectPath;
      imageUrl = pubData.publicUrl;
    }

    const baseSlug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 72) || 'market-insight';
    const uniqueSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`;

    const { data: inserted, error: insertErr } = await supabase
      .from('intelligence_posts')
      .insert({
        slug: uniqueSlug,
        title,
        summary,
        body: postBody,
        image_url: imageUrl,
        image_path: imagePath,
        published: true,
        published_at: publishedAt,
      })
      .select('id, slug, title, summary, body, image_url, image_path, published, published_at, views, created_at, updated_at')
      .single();

    if (insertErr || !inserted) {
      return new Response(
        JSON.stringify({ ok: false, error: insertErr?.message || 'Failed to publish post.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true, post: mapIntelligenceRow(inserted as Record<string, unknown>) }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (body.action === 'update_intelligence') {
    const postId = typeof body.postId === 'string' ? body.postId.trim() : '';
    const rawDate = typeof body.postInput?.publishedAt === 'string' ? body.postInput.publishedAt.trim() : '';
    if (!postId || !rawDate) {
      return new Response(JSON.stringify({ ok: false, error: 'postId and publishedAt are required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const nextPublishedAt = normalizePublishedAt(rawDate);
    const { data: updated, error: updErr } = await supabase
      .from('intelligence_posts')
      .update({
        published_at: nextPublishedAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', postId)
      .select('id, slug, title, summary, body, image_url, image_path, published, published_at, views, created_at, updated_at')
      .maybeSingle();

    if (updErr) {
      return new Response(JSON.stringify({ ok: false, error: updErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!updated) {
      return new Response(JSON.stringify({ ok: false, error: 'Post not found.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({ ok: true, post: mapIntelligenceRow(updated as Record<string, unknown>) }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (body.action === 'delete_intelligence') {
    const postId = typeof body.postId === 'string' ? body.postId.trim() : '';
    if (!postId) {
      return new Response(JSON.stringify({ ok: false, error: 'postId required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: existing } = await supabase
      .from('intelligence_posts')
      .select('id, image_path')
      .eq('id', postId)
      .maybeSingle();

    const { error: delErr } = await supabase
      .from('intelligence_posts')
      .delete()
      .eq('id', postId);

    if (delErr) {
      return new Response(JSON.stringify({ ok: false, error: delErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (existing?.image_path && typeof existing.image_path === 'string') {
      await supabase.storage.from('intelligence-images').remove([existing.image_path]).catch(() => undefined);
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (body.action === 'delete_subscriber') {
    const email = typeof body.subscriberEmail === 'string' ? body.subscriberEmail.trim().toLowerCase() : '';
    if (!email) {
      return new Response(JSON.stringify({ ok: false, error: 'subscriberEmail is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { error: delErr } = await supabase
      .from('newsletter_subscribers')
      .delete()
      .eq('email', email);

    if (delErr) {
      return new Response(JSON.stringify({ ok: false, error: delErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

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
      const histRes = await fetch(`https://boundry.space/data/live-history.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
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

  const [exactTotalRes, subsPrimaryRes, marketHistory, intelRes] = await Promise.all([
    supabase
      .from('analytics_events')
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'page_view'),
    supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, role_tag, confirmed, unsubscribed_at, created_at')
      .order('created_at', { ascending: false })
      .limit(1000),
    loadMarketHistory(),
    supabase
      .from('intelligence_posts')
      .select('id, slug, title, summary, body, image_url, image_path, published, published_at, views, created_at, updated_at')
      .order('published_at', { ascending: false })
      .limit(200),
  ]);

  let subsRes: {
    data: Array<{
      email: string;
      list_preference: string;
      role_tag?: string | null;
      confirmed: boolean;
      unsubscribed_at: string | null;
      created_at: string;
    }> | null;
    error: { message: string } | null;
  } = subsPrimaryRes;

  if (subsRes.error && subsRes.error.message.toLowerCase().includes('role_tag')) {
    subsRes = await supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, confirmed, unsubscribed_at, created_at')
      .order('created_at', { ascending: false })
      .limit(1000);
  }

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
    meta?: Record<string, unknown> | null;
  }> = [];
  const PAGE_SIZE = 1000;
  for (let page = 0; page < 15; page += 1) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const pageRes = await supabase
      .from('analytics_events')
      .select('created_at, event_type, target, session_id, meta')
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

  const applySessions = new Set<string>();
  const jobStatsMap = new Map<
    string,
    {
      jobId: string;
      title: string;
      employer: string;
      clusterName: string;
      roleFamily: string;
      seniority: string;
      postedSource: string;
      views: number;
      applies: number;
    }
  >();

  let sixMonthViews = 0;
  let csvExports = 0;
  let totalJobViews = 0;
  let totalJobApplies = 0;
  let thisMonthJobViews = 0;
  let thisMonthJobApplies = 0;
  let clusterMapViews = 0;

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
      const rawTarget = ev.target || '';
      const isClusterPage =
        rawTarget === '/' ||
        rawTarget === 'cluster-map' ||
        rawTarget === '/cluster-map' ||
        rawTarget.startsWith('/clusters/') ||
        rawTarget.startsWith('/roles/') ||
        rawTarget.startsWith('/salaries/');
      if (isClusterPage) {
        clusterMapViews += 1;
      }
      const modKey = isClusterPage
        ? 'clusters'
        : rawTarget === 'market-forecast' || rawTarget === '/market-forecast'
        ? 'forecast'
        : rawTarget === '/methodology'
        ? 'scope'
        : rawTarget || 'other';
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
    } else if (ev.event_type === 'job_view' || ev.event_type === 'job_apply') {
      const m = ev.meta && typeof ev.meta === 'object' ? ev.meta : {};
      const str = (key: string, fallback: string, maxLen = 120) => {
        const val = m[key];
        return typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : fallback;
      };
      const jobId = str('jobId', ev.target || 'unknown-job', 120);
      let entry = jobStatsMap.get(jobId);
      if (!entry) {
        entry = {
          jobId,
          title: str('title', jobId, 120),
          employer: str('employer', 'Unknown Employer', 80),
          clusterName: str('clusterName', 'UK', 80),
          roleFamily: str('roleFamily', 'Life Science', 60),
          seniority: str('seniority', 'Mid', 40),
          postedSource: str('postedSource', 'Direct Career Page', 60),
          views: 0,
          applies: 0,
        };
        jobStatsMap.set(jobId, entry);
      }
      if (ev.event_type === 'job_view') {
        entry.views += 1;
        totalJobViews += 1;
        if (month === thisMonthKey) thisMonthJobViews += 1;
      } else {
        entry.applies += 1;
        totalJobApplies += 1;
        if (month === thisMonthKey) thisMonthJobApplies += 1;
        applySessions.add(ev.session_id);
      }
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

  const topJobs = [...jobStatsMap.values()]
    .sort((a, b) => b.applies - a.applies || b.views - a.views)
    .slice(0, 25)
    .map((j) => ({
      ...j,
      ctrPct: j.views > 0 ? Math.round((j.applies / j.views) * 1000) / 10 : 0,
    }));

  const empEng = new Map<string, { views: number; applies: number }>();
  const discEng = new Map<string, { views: number; applies: number }>();
  for (const j of jobStatsMap.values()) {
    const ec = empEng.get(j.employer) ?? { views: 0, applies: 0 };
    ec.views += j.views;
    ec.applies += j.applies;
    empEng.set(j.employer, ec);

    const dc = discEng.get(j.roleFamily) ?? { views: 0, applies: 0 };
    dc.views += j.views;
    dc.applies += j.applies;
    discEng.set(j.roleFamily, dc);
  }

  const topEmployers = [...empEng.entries()]
    .sort((a, b) => b[1].applies - a[1].applies || b[1].views - a[1].views)
    .slice(0, 12)
    .map(([employer, v]) => ({
      employer,
      views: v.views,
      applies: v.applies,
      ctrPct: v.views > 0 ? Math.round((v.applies / v.views) * 1000) / 10 : 0,
    }));

  const topDisciplines = [...discEng.entries()]
    .sort((a, b) => b[1].applies - a[1].applies || b[1].views - a[1].views)
    .map(([roleFamily, v]) => ({
      roleFamily,
      views: v.views,
      applies: v.applies,
      ctrPct: v.views > 0 ? Math.round((v.applies / v.views) * 1000) / 10 : 0,
    }));

  const subs = subsRes.data ?? [];
  const activeSubs = subs.filter((s) => !s.unsubscribed_at);
  const byTrack = { jobs: 0, forecast: 0, both: activeSubs.length };
  const byRoleTag: Record<string, number> = {};
  for (const s of activeSubs) {
    if (s.role_tag) {
      byRoleTag[s.role_tag] = (byRoleTag[s.role_tag] || 0) + 1;
    }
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
        jobEngagement: {
          totalJobViews,
          totalJobApplies,
          thisMonthJobViews,
          thisMonthJobApplies,
          clusterMapViews,
          drawerToApplyCtrPct:
            totalJobViews > 0 ? Math.round((totalJobApplies / totalJobViews) * 1000) / 10 : 0,
          pageToApplyCtrPct:
            clusterMapViews > 0 ? Math.round((totalJobApplies / clusterMapViews) * 1000) / 10 : 0,
          uniqueApplySessions: applySessions.size,
          topJobs,
          topEmployers,
          topDisciplines,
        },
        dailySeries,
        monthlySeries,
        lastUpdatedAt: new Date().toISOString(),
      },
      marketHistory,
      intelligencePosts: !intelRes.error && Array.isArray(intelRes.data)
        ? intelRes.data.map((r) => mapIntelligenceRow(r as Record<string, unknown>))
        : [],
      newsletter: {
        totalSubscribers: activeSubs.length,
        confirmedCount: activeSubs.filter((s) => s.confirmed).length,
        byTrack,
        byRoleTag,
        subscribers: activeSubs.map((s) => ({
          email: s.email,
          track:
            s.list_preference === 'Jobs'
              ? 'jobs'
              : s.list_preference === 'Forecast'
              ? 'forecast'
              : 'both',
          roleTag: s.role_tag ?? null,
          subscribedAt: s.created_at,
          confirmed: Boolean(s.confirmed),
        })),
      },
    }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
