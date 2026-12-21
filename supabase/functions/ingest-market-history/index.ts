// Supabase Edge Function: ingest-market-history
// Protected by CRON_SECRET Bearer token.
// Upserts daily (role_family x cluster_id) market rollups and first-seen/last-seen individual job history.
// Supports either a direct payload from GitHub Actions OR `{ "syncFromSite": true }` for pg_cron.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

interface RollupCellInput {
  roleFamily: string;
  clusterId: string;
  clusterName: string;
  openRoles: number;
  entryRoles: number;
  disclosedPayCount: number;
  medianSalaryGbp: number | null;
  meanDaysOpen: number;
}

interface JobInput {
  jobKey?: string;
  sourceId?: string;
  id?: string;
  title: string;
  employer: string;
  clusterId: string;
  clusterName: string;
  roleFamily: string;
  subSector?: string;
  seniority?: string;
  salaryMinGbp?: number | null;
  salaryMaxGbp?: number | null;
  postedSource?: string;
  applyUrl?: string | null;
  daysOpen?: number;
}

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

function isValidAnnualGbp(min: number | null | undefined, max: number | null | undefined): boolean {
  return (
    typeof min === 'number' &&
    typeof max === 'number' &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    min >= 18000 &&
    max <= 350000 &&
    max >= min
  );
}

function buildJobKey(j: JobInput): string {
  if (j.jobKey && j.jobKey.trim()) return j.jobKey.trim().slice(0, 180);
  const norm = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return `${norm(j.title)}::${norm(j.employer)}::${norm(j.clusterId || j.clusterName)}`.slice(0, 180);
}

function aggregateFromVacancies(snapshotDate: string, vacancies: JobInput[]) {
  const cellMap = new Map<
    string,
    {
      roleFamily: string;
      clusterId: string;
      clusterName: string;
      openRoles: number;
      entryRoles: number;
      salaries: number[];
      daysSum: number;
    }
  >();
  const jobMap = new Map<string, JobInput>();

  for (const v of vacancies) {
    const roleFamily = (v.roleFamily || 'Bioinformatics & AI').slice(0, 80);
    const clusterId = (v.clusterId || 'uk-national').slice(0, 80);
    const clusterName = (v.clusterName || 'UK National').slice(0, 120);
    const hasPay = isValidAnnualGbp(v.salaryMinGbp, v.salaryMaxGbp);
    const mid = hasPay ? ((v.salaryMinGbp as number) + (v.salaryMaxGbp as number)) / 2 : null;
    const isEntry = /(junior|entry|graduate|intern)/i.test(v.seniority || '');

    const ck = `${roleFamily}::${clusterId}`;
    let cell = cellMap.get(ck);
    if (!cell) {
      cell = {
        roleFamily,
        clusterId,
        clusterName,
        openRoles: 0,
        entryRoles: 0,
        salaries: [],
        daysSum: 0,
      };
      cellMap.set(ck, cell);
    }
    cell.openRoles += 1;
    if (isEntry) cell.entryRoles += 1;
    if (mid !== null) cell.salaries.push(mid);
    cell.daysSum += typeof v.daysOpen === 'number' && Number.isFinite(v.daysOpen) ? Math.max(0, v.daysOpen) : 0;

    const jk = buildJobKey(v);
    if (!jobMap.has(jk)) {
      jobMap.set(jk, v);
    }
  }

  const rollups: RollupCellInput[] = [...cellMap.values()].map((c) => {
    const sorted = [...c.salaries].sort((a, b) => a - b);
    const med = sorted.length > 0 ? Math.round(sorted[Math.floor(sorted.length / 2)]) : null;
    return {
      roleFamily: c.roleFamily,
      clusterId: c.clusterId,
      clusterName: c.clusterName,
      openRoles: c.openRoles,
      entryRoles: c.entryRoles,
      disclosedPayCount: sorted.length,
      medianSalaryGbp: med,
      meanDaysOpen: Math.round((c.daysSum / Math.max(1, c.openRoles)) * 10) / 10,
    };
  });

  return { snapshotDate, rollups, jobs: [...jobMap.values()] };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const cronSecret = (Deno.env.get('CRON_SECRET') || '').trim();
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!cronSecret || !supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Missing required server secrets (CRON_SECRET / Supabase credentials).' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !timingSafeEqual(token, cronSecret)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: {
    snapshotDate?: string;
    rollups?: RollupCellInput[];
    jobs?: JobInput[];
    syncFromSite?: boolean;
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = { syncFromSite: true };
  }

  let snapshotDate =
    typeof body.snapshotDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.snapshotDate)
      ? body.snapshotDate
      : new Date().toISOString().slice(0, 10);
  let rollups = Array.isArray(body.rollups) ? body.rollups : [];
  let jobs = Array.isArray(body.jobs) ? body.jobs : [];

  if (body.syncFromSite || (rollups.length === 0 && jobs.length === 0)) {
    const snapRes = await fetch(`https://boundry.space/data/live-snapshot.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!snapRes.ok) {
      return new Response(JSON.stringify({ ok: false, error: 'Failed to fetch live-snapshot.json' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const snap = (await snapRes.json()) as { lastSyncAt?: string; vacancies?: JobInput[] };
    snapshotDate = snap.lastSyncAt ? snap.lastSyncAt.slice(0, 10) : snapshotDate;
    const agg = aggregateFromVacancies(snapshotDate, Array.isArray(snap.vacancies) ? snap.vacancies : []);
    rollups = agg.rollups;
    jobs = agg.jobs;
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const nowIso = new Date().toISOString();

  const incomingTotalRoles = rollups.reduce((sum, r) => sum + (Math.max(0, Math.round(r.openRoles)) || 0), 0);
  const { data: existingRollupRows } = await supabase
    .from('market_daily_rollups')
    .select('open_roles')
    .eq('snapshot_date', snapshotDate);
  const existingDayTotal = Array.isArray(existingRollupRows)
    ? existingRollupRows.reduce((sum, r) => sum + (Number(r.open_roles) || 0), 0)
    : 0;
  const isCollapsed =
    incomingTotalRoles < 50 || (existingDayTotal >= 150 && incomingTotalRoles < Math.floor(existingDayTotal * 0.4));

  if (isCollapsed) {
    return new Response(
      JSON.stringify({
        ok: true,
        skipped: true,
        reason: `Rejected collapsed snapshot (${incomingTotalRoles} roles vs existing ${existingDayTotal} for ${snapshotDate}).`,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 1. Replace / upsert today's rollup rows
  if (rollups.length > 0) {
    const rollupRows = rollups.map((r) => ({
      snapshot_date: snapshotDate,
      role_family: r.roleFamily.slice(0, 80),
      cluster_id: r.clusterId.slice(0, 80),
      cluster_name: r.clusterName.slice(0, 120),
      open_roles: Math.max(0, Math.round(r.openRoles)),
      entry_roles: Math.max(0, Math.round(r.entryRoles)),
      disclosed_pay_count: Math.max(0, Math.round(r.disclosedPayCount)),
      median_salary_gbp:
        typeof r.medianSalaryGbp === 'number' && r.medianSalaryGbp >= 10000 && r.medianSalaryGbp <= 500000
          ? Math.round(r.medianSalaryGbp)
          : null,
      mean_days_open: Number.isFinite(r.meanDaysOpen) ? Number(r.meanDaysOpen.toFixed(1)) : 0,
      updated_at: nowIso,
    }));

    const { error: rollupErr } = await supabase
      .from('market_daily_rollups')
      .upsert(rollupRows, { onConflict: 'snapshot_date,role_family,cluster_id' });

    if (rollupErr) {
      return new Response(JSON.stringify({ ok: false, error: rollupErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  // 2. Upsert individual job lifecycle rows preserving original first_seen_date
  const dedupedJobMap = new Map<string, JobInput>();
  for (const j of jobs) {
    const jk = buildJobKey(j);
    if (jk && !dedupedJobMap.has(jk)) {
      dedupedJobMap.set(jk, j);
    }
  }
  const incomingKeys = [...dedupedJobMap.keys()];

  if (incomingKeys.length > 0) {
    const existingFirstSeen = new Map<string, string>();
    // Fetch existing first_seen_date in chunks of 400
    for (let i = 0; i < incomingKeys.length; i += 400) {
      const chunk = incomingKeys.slice(i, i + 400);
      const { data: existingRows } = await supabase
        .from('job_listing_history')
        .select('job_key, first_seen_date')
        .in('job_key', chunk);

      for (const row of existingRows ?? []) {
        if (row.job_key && row.first_seen_date) {
          existingFirstSeen.set(row.job_key, row.first_seen_date);
        }
      }
    }

    // Fetch currently active keys so any role absent from today's batch is marked closed (is_active = false)
    const { data: currentlyActive } = await supabase
      .from('job_listing_history')
      .select('job_key')
      .eq('is_active', true)
      .limit(5000);

    const incomingSet = new Set(incomingKeys);
    const closedKeys = (currentlyActive ?? [])
      .map((r) => r.job_key as string)
      .filter((k) => k && !incomingSet.has(k));

    for (let i = 0; i < closedKeys.length; i += 400) {
      const chunk = closedKeys.slice(i, i + 400);
      await supabase
        .from('job_listing_history')
        .update({ is_active: false, updated_at: nowIso })
        .in('job_key', chunk);
    }

    const upsertRows = incomingKeys.map((jk) => {
      const j = dedupedJobMap.get(jk)!;
      const hasPay = isValidAnnualGbp(j.salaryMinGbp, j.salaryMaxGbp);
      const prevFirst = existingFirstSeen.get(jk);
      const safeApplyUrl =
        typeof j.applyUrl === 'string' && /^https?:\/\//i.test(j.applyUrl.trim())
          ? j.applyUrl.trim().slice(0, 500)
          : null;

      return {
        job_key: jk,
        source_id: String(j.sourceId || j.id || jk).slice(0, 160),
        title: String(j.title || 'Life Science Role').slice(0, 240),
        employer: String(j.employer || 'UK Employer').slice(0, 160),
        cluster_id: String(j.clusterId || 'uk-national').slice(0, 80),
        cluster_name: String(j.clusterName || 'UK National').slice(0, 120),
        role_family: String(j.roleFamily || 'Bioinformatics & AI').slice(0, 80),
        sub_sector: String(j.subSector || 'Biotech').slice(0, 80),
        seniority: String(j.seniority || 'Mid').slice(0, 60),
        salary_min_gbp: hasPay ? Math.round(j.salaryMinGbp as number) : null,
        salary_max_gbp: hasPay ? Math.round(j.salaryMaxGbp as number) : null,
        posted_source: String(j.postedSource || 'Direct Career Page').slice(0, 80),
        apply_url: safeApplyUrl,
        first_seen_date: prevFirst && prevFirst <= snapshotDate ? prevFirst : snapshotDate,
        last_seen_date: snapshotDate,
        is_active: true,
        updated_at: nowIso,
      };
    });

    for (let i = 0; i < upsertRows.length; i += 300) {
      const chunk = upsertRows.slice(i, i + 300);
      const { error: jobErr } = await supabase
        .from('job_listing_history')
        .upsert(chunk, { onConflict: 'job_key' });
      if (jobErr) {
        return new Response(JSON.stringify({ ok: false, error: jobErr.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      snapshotDate,
      rollupsUpserted: rollups.length,
      jobsUpserted: incomingKeys.length,
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );
});
