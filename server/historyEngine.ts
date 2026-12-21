import fs from 'fs';
import path from 'path';
import type { SyncedMarketSnapshot } from './dataSync.ts';
import type { JobVacancy } from '../src/types/lifeScience.ts';

export interface DailyMarketRollupCell {
  roleFamily: string;
  clusterId: string;
  clusterName: string;
  openRoles: number;
  entryRoles: number;
  disclosedPayCount: number;
  medianSalaryGbp: number | null;
  meanDaysOpen: number;
}

export interface DailyMarketHistoryPoint {
  date: string; // YYYY-MM-DD (UTC)
  totalRoles: number;
  entryRoles: number;
  disclosedPayCount: number;
  medianSalaryGbp: number | null;
  cells: DailyMarketRollupCell[];
}

export interface MarketHistoryRollupPayload {
  generatedAt: string;
  retentionDays: number;
  days: DailyMarketHistoryPoint[];
}

export interface HistoricalJobRecord {
  jobKey: string;
  sourceId: string;
  title: string;
  employer: string;
  clusterId: string;
  clusterName: string;
  roleFamily: string;
  subSector: string;
  seniority: string;
  salaryMinGbp: number | null;
  salaryMaxGbp: number | null;
  postedSource: string;
  applyUrl: string | null;
  firstSeenDate: string;
  lastSeenDate: string;
  isActive: boolean;
}

export interface MarketHistorySeriesPoint {
  date: string;
  openRoles: number;
  entryRoles: number;
  disclosedPayCount: number;
  medianSalaryGbp: number | null;
}

export interface MarketHistoryQueryResult {
  source: 'supabase' | 'express-store' | 'static-rollup';
  windowDays: number;
  roleFamily: string;
  clusterId: string;
  daysRecorded: number;
  latestDate: string | null;
  earliestDate: string | null;
  latestOpenRoles: number;
  startOpenRoles: number;
  peakOpenRoles: number;
  netChangePct: number | null;
  medianSalaryGbp: number | null;
  entrySharePct: number;
  disclosedPayCount: number;
  uniqueRolesSeen: number;
  activeRolesCount: number;
  closedRolesCount: number;
  series: MarketHistorySeriesPoint[];
  jobs: HistoricalJobRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const LOCAL_HISTORY_FILE = path.join(DATA_DIR, 'live-history.json');
const LOCAL_JOBS_FILE = path.join(DATA_DIR, 'job-history.json');
const PUBLIC_HISTORY_FILE = path.resolve(process.cwd(), 'public', 'data', 'live-history.json');
const REMOTE_HISTORY_URL = 'https://boundry.space/data/live-history.json';

function isValidAnnualGbp(min: number | null, max: number | null): boolean {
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

function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)]);
}

function isEntrySeniority(seniority: string): boolean {
  return /(junior|entry|graduate|intern)/i.test(seniority || '');
}

export function buildCanonicalJobKey(job: JobVacancy): string {
  const norm = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const key = `${norm(job.title)}::${norm(job.employer)}::${norm(job.clusterId || job.clusterName)}`;
  return key.slice(0, 180) || job.id;
}

export function aggregateSnapshotForDate(
  snapshot: SyncedMarketSnapshot,
  dateOverride?: string
): {
  snapshotDate: string;
  dayPoint: DailyMarketHistoryPoint;
  jobs: HistoricalJobRecord[];
} {
  const syncDate =
    dateOverride ||
    (snapshot.lastSyncAt ? snapshot.lastSyncAt.slice(0, 10) : new Date().toISOString().slice(0, 10));

  const vacancies = Array.isArray(snapshot.vacancies) ? snapshot.vacancies : [];
  const allMidSalaries: number[] = [];
  let totalEntry = 0;

  const cellBuckets = new Map<
    string,
    {
      roleFamily: string;
      clusterId: string;
      clusterName: string;
      openRoles: number;
      entryRoles: number;
      salaries: number[];
      daysOpenSum: number;
    }
  >();

  const dedupedJobs = new Map<string, HistoricalJobRecord>();

  for (const job of vacancies) {
    const roleFamily = job.roleFamily || 'Bioinformatics & AI';
    const clusterId = job.clusterId || 'uk-national';
    const clusterName = job.clusterName || 'UK National';
    const hasPay = isValidAnnualGbp(job.salaryMinGbp, job.salaryMaxGbp);
    const midPay = hasPay ? ((job.salaryMinGbp as number) + (job.salaryMaxGbp as number)) / 2 : null;
    const isEntry = isEntrySeniority(job.seniority);

    if (midPay !== null) allMidSalaries.push(midPay);
    if (isEntry) totalEntry += 1;

    const bucketKey = `${roleFamily}::${clusterId}`;
    let bucket = cellBuckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        roleFamily,
        clusterId,
        clusterName,
        openRoles: 0,
        entryRoles: 0,
        salaries: [],
        daysOpenSum: 0,
      };
      cellBuckets.set(bucketKey, bucket);
    }
    bucket.openRoles += 1;
    if (isEntry) bucket.entryRoles += 1;
    if (midPay !== null) bucket.salaries.push(midPay);
    bucket.daysOpenSum += Number.isFinite(job.daysOpen) ? Math.max(0, job.daysOpen) : 0;

    const jobKey = buildCanonicalJobKey(job);
    if (!dedupedJobs.has(jobKey)) {
      dedupedJobs.set(jobKey, {
        jobKey,
        sourceId: job.id,
        title: job.title,
        employer: job.employer,
        clusterId,
        clusterName,
        roleFamily,
        subSector: job.subSector || 'Biotech',
        seniority: job.seniority || 'Mid',
        salaryMinGbp: hasPay ? Math.round(job.salaryMinGbp as number) : null,
        salaryMaxGbp: hasPay ? Math.round(job.salaryMaxGbp as number) : null,
        postedSource: job.postedSource || 'Direct Career Page',
        applyUrl: job.applyUrl || null,
        firstSeenDate: syncDate,
        lastSeenDate: syncDate,
        isActive: true,
      });
    }
  }

  const cells: DailyMarketRollupCell[] = [...cellBuckets.values()]
    .map((b) => ({
      roleFamily: b.roleFamily,
      clusterId: b.clusterId,
      clusterName: b.clusterName,
      openRoles: b.openRoles,
      entryRoles: b.entryRoles,
      disclosedPayCount: b.salaries.length,
      medianSalaryGbp: medianOf(b.salaries),
      meanDaysOpen: Math.round((b.daysOpenSum / Math.max(1, b.openRoles)) * 10) / 10,
    }))
    .sort((a, b) => b.openRoles - a.openRoles || a.roleFamily.localeCompare(b.roleFamily));

  return {
    snapshotDate: syncDate,
    dayPoint: {
      date: syncDate,
      totalRoles: vacancies.length,
      entryRoles: totalEntry,
      disclosedPayCount: allMidSalaries.length,
      medianSalaryGbp: medianOf(allMidSalaries),
      cells,
    },
    jobs: [...dedupedJobs.values()],
  };
}

function readLocalRollupFile(): MarketHistoryRollupPayload | null {
  for (const filePath of [LOCAL_HISTORY_FILE, PUBLIC_HISTORY_FILE]) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MarketHistoryRollupPayload;
        if (parsed && Array.isArray(parsed.days)) {
          return parsed;
        }
      }
    } catch {
      // Try next file
    }
  }
  return null;
}

async function loadExistingRollup(): Promise<MarketHistoryRollupPayload | null> {
  const local = readLocalRollupFile();
  let remote: MarketHistoryRollupPayload | null = null;

  if (process.env.GITHUB_ACTIONS === 'true') {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${REMOTE_HISTORY_URL}?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
        signal: controller.signal,
      }).finally(() => clearTimeout(t));
      if (res.ok) {
        const parsed = (await res.json()) as MarketHistoryRollupPayload;
        if (parsed && Array.isArray(parsed.days)) {
          remote = parsed;
        }
      }
    } catch {
      // Ignore remote fetch failure on first CI run
    }
  }

  if (!local && !remote) return null;
  const merged = new Map<string, DailyMarketHistoryPoint>();
  for (const d of local?.days ?? []) {
    if (d && d.date && Array.isArray(d.cells)) merged.set(d.date, d);
  }
  for (const d of remote?.days ?? []) {
    if (d && d.date && Array.isArray(d.cells)) merged.set(d.date, d);
  }
  return {
    generatedAt: remote?.generatedAt || local?.generatedAt || new Date().toISOString(),
    retentionDays: 365,
    days: [...merged.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

function upsertLocalJobHistory(todayDate: string, incomingJobs: HistoricalJobRecord[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let existingMap = new Map<string, HistoricalJobRecord>();
    if (fs.existsSync(LOCAL_JOBS_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_JOBS_FILE, 'utf-8')) as HistoricalJobRecord[];
        if (Array.isArray(parsed)) {
          existingMap = new Map(parsed.map((j) => [j.jobKey, j]));
        }
      } catch {
        existingMap = new Map();
      }
    }

    const incomingKeys = new Set(incomingJobs.map((j) => j.jobKey));

    // Mark previously active roles absent today as inactive without altering their lastSeenDate
    for (const [key, prev] of existingMap.entries()) {
      if (!incomingKeys.has(key) && prev.isActive) {
        existingMap.set(key, { ...prev, isActive: false });
      }
    }

    // Upsert today's jobs while preserving original firstSeenDate
    for (const job of incomingJobs) {
      const prev = existingMap.get(job.jobKey);
      existingMap.set(job.jobKey, {
        ...job,
        firstSeenDate: prev ? (prev.firstSeenDate <= todayDate ? prev.firstSeenDate : todayDate) : todayDate,
        lastSeenDate: todayDate,
        isActive: true,
      });
    }

    // Keep up to 5,000 most recently seen roles
    const trimmed = [...existingMap.values()]
      .sort((a, b) => b.lastSeenDate.localeCompare(a.lastSeenDate) || (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0))
      .slice(0, 5000);

    fs.writeFileSync(LOCAL_JOBS_FILE, JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

export async function runDailyHistoryRollup(
  snapshot: SyncedMarketSnapshot,
  writePublicFile = false
): Promise<MarketHistoryRollupPayload> {
  const { snapshotDate, dayPoint, jobs } = aggregateSnapshotForDate(snapshot);
  const existing = await loadExistingRollup();

  const dayMap = new Map<string, DailyMarketHistoryPoint>();
  for (const d of existing?.days ?? []) {
    if (d && d.date && Array.isArray(d.cells)) {
      dayMap.set(d.date, d);
    }
  }
  const existingDay = dayMap.get(snapshotDate);
  const recentTotals = [...dayMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-5)
    .map((d) => d.totalRoles);
  const baselineMax = recentTotals.length > 0 ? Math.max(...recentTotals) : 0;
  const isCollapsedSnapshot =
    dayPoint.totalRoles < 50 ||
    (baselineMax >= 150 && dayPoint.totalRoles < Math.floor(baselineMax * 0.4));

  if (!isCollapsedSnapshot || !existingDay || existingDay.totalRoles < dayPoint.totalRoles) {
    dayMap.set(snapshotDate, dayPoint);
  }

  // Keep rolling 365 days ordered chronologically
  const days = [...dayMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-365);

  const payload: MarketHistoryRollupPayload = {
    generatedAt: new Date().toISOString(),
    retentionDays: 365,
    days,
  };

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_HISTORY_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  } catch {
    // Ignore read-only write failure
  }

  upsertLocalJobHistory(snapshotDate, jobs);

  if (writePublicFile) {
    fs.mkdirSync(path.dirname(PUBLIC_HISTORY_FILE), { recursive: true });
    fs.writeFileSync(PUBLIC_HISTORY_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  }

  return payload;
}

export async function pushDailyHistoryToSupabase(
  snapshot: SyncedMarketSnapshot
): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const cronSecret = (process.env.CRON_SECRET || '').trim();

  if (!supabaseUrl || !cronSecret) {
    return {
      ok: false,
      skipped: true,
      reason: 'SUPABASE_URL or CRON_SECRET not set',
    };
  }

  const { snapshotDate, dayPoint, jobs } = aggregateSnapshotForDate(snapshot);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${supabaseUrl}/functions/v1/ingest-market-history`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cronSecret}`,
      },
      body: JSON.stringify({
        snapshotDate,
        rollups: dayPoint.cells,
        jobs,
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, reason: `HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export function queryLocalMarketHistory(params: {
  days?: number;
  roleFamily?: string;
  clusterId?: string;
}): MarketHistoryQueryResult {
  const windowDays = [30, 90, 180].includes(Number(params.days)) ? Number(params.days) : 90;
  const roleFamily = (params.roleFamily || 'All').trim() || 'All';
  const clusterId = (params.clusterId || 'All').trim() || 'All';

  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - (windowDays - 1));
  const cutoffIso = cutoff.toISOString().slice(0, 10);

  const rollup = readLocalRollupFile();
  const matchingDays = (rollup?.days ?? [])
    .filter((d) => d.date >= cutoffIso)
    .sort((a, b) => a.date.localeCompare(b.date));

  const series: MarketHistorySeriesPoint[] = matchingDays.map((d) => {
    const cells = d.cells.filter(
      (c) =>
        (roleFamily === 'All' || c.roleFamily === roleFamily) &&
        (clusterId === 'All' || c.clusterId === clusterId)
    );
    const openRoles = cells.reduce((s, c) => s + c.openRoles, 0);
    const entryRoles = cells.reduce((s, c) => s + c.entryRoles, 0);
    const disclosedPayCount = cells.reduce((s, c) => s + c.disclosedPayCount, 0);
    const weightedMedians = cells
      .filter((c) => typeof c.medianSalaryGbp === 'number' && c.disclosedPayCount > 0)
      .map((c) => ({ val: c.medianSalaryGbp as number, weight: c.disclosedPayCount }));

    let medianSalaryGbp: number | null = null;
    if (weightedMedians.length > 0) {
      const totalWeight = weightedMedians.reduce((s, x) => s + x.weight, 0);
      medianSalaryGbp = Math.round(
        weightedMedians.reduce((s, x) => s + x.val * x.weight, 0) / Math.max(1, totalWeight)
      );
    }

    return {
      date: d.date,
      openRoles,
      entryRoles,
      disclosedPayCount,
      medianSalaryGbp,
    };
  });

  let storedJobs: HistoricalJobRecord[] = [];
  try {
    if (fs.existsSync(LOCAL_JOBS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_JOBS_FILE, 'utf-8')) as HistoricalJobRecord[];
      if (Array.isArray(parsed)) storedJobs = parsed;
    }
  } catch {
    storedJobs = [];
  }

  const filteredJobs = storedJobs
    .filter(
      (j) =>
        j.lastSeenDate >= cutoffIso &&
        (roleFamily === 'All' || j.roleFamily === roleFamily) &&
        (clusterId === 'All' || j.clusterId === clusterId)
    )
    .sort((a, b) => b.lastSeenDate.localeCompare(a.lastSeenDate) || (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0));

  const jobMidSalaries = filteredJobs
    .filter((j) => isValidAnnualGbp(j.salaryMinGbp, j.salaryMaxGbp))
    .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);

  const latest = series[series.length - 1];
  const first = series[0];
  const peakOpenRoles = series.reduce((m, s) => Math.max(m, s.openRoles), 0);
  const netChangePct =
    series.length >= 2 && first && first.openRoles > 0
      ? Math.round(((latest.openRoles - first.openRoles) / first.openRoles) * 1000) / 10
      : null;

  const totalOpenSum = series.reduce((s, x) => s + x.openRoles, 0);
  const totalEntrySum = series.reduce((s, x) => s + x.entryRoles, 0);
  const entrySharePct =
    latest && latest.openRoles > 0
      ? Math.round((latest.entryRoles / latest.openRoles) * 1000) / 10
      : totalOpenSum > 0
      ? Math.round((totalEntrySum / totalOpenSum) * 1000) / 10
      : 0;

  return {
    source: 'express-store',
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
    medianSalaryGbp: medianOf(jobMidSalaries) ?? latest?.medianSalaryGbp ?? null,
    entrySharePct,
    disclosedPayCount: jobMidSalaries.length || (latest?.disclosedPayCount ?? 0),
    uniqueRolesSeen: filteredJobs.length,
    activeRolesCount: filteredJobs.filter((j) => j.isActive).length,
    closedRolesCount: filteredJobs.filter((j) => !j.isActive).length,
    series,
    jobs: filteredJobs.slice(0, 200),
  };
}
