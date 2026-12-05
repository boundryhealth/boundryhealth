import fs from 'fs';
import path from 'path';

export type AnalyticsEventType =
  | 'page_view'
  | 'cluster_select'
  | 'drug_select'
  | 'filter_change'
  | 'csv_export'
  | 'search'
  | 'ai_referral'
  | 'job_view'
  | 'job_apply';

export interface AnalyticsEventInput {
  type: AnalyticsEventType;
  target: string;
  sessionId?: string;
  meta?: Record<string, unknown>;
}

interface DailyMetric {
  date: string;
  views: number;
  exports: number;
}

interface MonthlyMetric {
  month: string;
  views: number;
  exports: number;
  sessions: string[];
}

export interface JobClickStats {
  jobId: string;
  title: string;
  employer: string;
  clusterName: string;
  roleFamily: string;
  seniority: string;
  postedSource: string;
  views: number;
  applies: number;
  lastEventAt: string;
}

export interface AnalyticsStoreData {
  totalViews: number;
  totalEvents: number;
  csvExports: number;
  uniqueSessionHashes: string[];
  applySessionHashes?: string[];
  jobViewsTotal?: number;
  jobAppliesTotal?: number;
  thisMonthJobViews?: Record<string, number>;
  thisMonthJobApplies?: Record<string, number>;
  jobClicks?: Record<string, JobClickStats>;
  viewsByModule: Record<string, number>;
  clusterClicks: Record<string, number>;
  drugClicks: Record<string, number>;
  searchCounts?: Record<string, number>;
  daily: Record<string, DailyMetric>;
  monthly?: Record<string, MonthlyMetric>;
  lastUpdatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');

const ALLOWED_TYPES: Set<string> = new Set([
  'page_view',
  'cluster_select',
  'drug_select',
  'filter_change',
  'csv_export',
  'search',
  'ai_referral',
  'job_view',
  'job_apply',
]);

function createEmptyStore(): AnalyticsStoreData {
  return {
    totalViews: 0,
    totalEvents: 0,
    csvExports: 0,
    uniqueSessionHashes: [],
    viewsByModule: {
      clusters: 0,
      forecast: 0,
      scope: 0,
    },
    clusterClicks: {},
    drugClicks: {},
    daily: {},
    monthly: {},
    lastUpdatedAt: new Date().toISOString(),
  };
}

function readStore(): AnalyticsStoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(ANALYTICS_FILE)) {
      const initial = createEmptyStore();
      fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(initial, null, 2), 'utf-8');
      return initial;
    }
    const raw = fs.readFileSync(ANALYTICS_FILE, 'utf-8');
    return JSON.parse(raw) as AnalyticsStoreData;
  } catch {
    return createEmptyStore();
  }
}

function writeStore(data: AnalyticsStoreData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // Ignore disk write failure in read-only environments
  }
}

export function recordAnalyticsEvent(input: AnalyticsEventInput): { ok: boolean } {
  if (!input || !ALLOWED_TYPES.has(input.type)) {
    return { ok: false };
  }

  const target = String(input.target ?? '').trim().slice(0, 80);
  if (!target) {
    return { ok: false };
  }

  const store = readStore();
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);

  store.totalEvents += 1;
  store.lastUpdatedAt = new Date().toISOString();

  if (!store.daily[today]) {
    store.daily[today] = { date: today, views: 0, exports: 0 };
  }
  if (!store.monthly) {
    store.monthly = {};
  }
  if (!store.monthly[thisMonth]) {
    store.monthly[thisMonth] = { month: thisMonth, views: 0, exports: 0, sessions: [] };
  }

  if (input.sessionId) {
    const cleanSession = String(input.sessionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    if (cleanSession && !store.uniqueSessionHashes.includes(cleanSession)) {
      store.uniqueSessionHashes.push(cleanSession);
      if (store.uniqueSessionHashes.length > 5000) {
        store.uniqueSessionHashes = store.uniqueSessionHashes.slice(-5000);
      }
    }
    if (cleanSession && !store.monthly[thisMonth].sessions.includes(cleanSession)) {
      store.monthly[thisMonth].sessions.push(cleanSession);
      if (store.monthly[thisMonth].sessions.length > 5000) {
        store.monthly[thisMonth].sessions = store.monthly[thisMonth].sessions.slice(-5000);
      }
    }
  }

  if (input.type === 'page_view') {
    store.totalViews += 1;
    store.daily[today].views += 1;
    store.monthly[thisMonth].views += 1;
    const evTarget = target;
    if (evTarget === 'cluster-map' || evTarget === '/' || evTarget.startsWith('/clusters/') || evTarget.startsWith('/roles/') || evTarget.startsWith('/salaries/')) {
      store.viewsByModule.clusters = (store.viewsByModule.clusters ?? 0) + 1;
    } else if (evTarget === 'market-forecast' || evTarget === '/market-forecast') {
      store.viewsByModule.forecast = (store.viewsByModule.forecast ?? 0) + 1;
    } else if (evTarget === '/methodology') {
      store.viewsByModule.scope = (store.viewsByModule.scope ?? 0) + 1;
    } else {
      store.viewsByModule[evTarget] = (store.viewsByModule[evTarget] ?? 0) + 1;
    }
  } else if (input.type === 'csv_export') {
    store.csvExports += 1;
    store.daily[today].exports += 1;
    store.monthly[thisMonth].exports += 1;
  } else if (input.type === 'cluster_select') {
    store.clusterClicks[target] = (store.clusterClicks[target] ?? 0) + 1;
  } else if (input.type === 'drug_select') {
    store.drugClicks[target] = (store.drugClicks[target] ?? 0) + 1;
  } else if (input.type === 'search') {
    if (!store.searchCounts) store.searchCounts = {};
    const term = target.toLowerCase();
    store.searchCounts[term] = (store.searchCounts[term] ?? 0) + 1;
  } else if (input.type === 'job_view' || input.type === 'job_apply') {
    const meta = input.meta && typeof input.meta === 'object' ? input.meta : {};
    const str = (key: string, fallback: string, maxLen = 120) => {
      const val = meta[key];
      return typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : fallback;
    };
    const jobId = str('jobId', target, 120);
    if (!store.jobClicks) store.jobClicks = {};
    if (!store.jobClicks[jobId]) {
      store.jobClicks[jobId] = {
        jobId,
        title: str('title', jobId, 120),
        employer: str('employer', 'Unknown Employer', 80),
        clusterName: str('clusterName', 'UK', 80),
        roleFamily: str('roleFamily', 'Life Science', 60),
        seniority: str('seniority', 'Mid', 40),
        postedSource: str('postedSource', 'Direct Career Page', 60),
        views: 0,
        applies: 0,
        lastEventAt: store.lastUpdatedAt,
      };
    } else {
      store.jobClicks[jobId].lastEventAt = store.lastUpdatedAt;
    }

    if (input.type === 'job_view') {
      store.jobClicks[jobId].views += 1;
      store.jobViewsTotal = (store.jobViewsTotal ?? 0) + 1;
      if (!store.thisMonthJobViews) store.thisMonthJobViews = {};
      store.thisMonthJobViews[thisMonth] = (store.thisMonthJobViews[thisMonth] ?? 0) + 1;
    } else {
      store.jobClicks[jobId].applies += 1;
      store.jobAppliesTotal = (store.jobAppliesTotal ?? 0) + 1;
      if (!store.thisMonthJobApplies) store.thisMonthJobApplies = {};
      store.thisMonthJobApplies[thisMonth] = (store.thisMonthJobApplies[thisMonth] ?? 0) + 1;
      if (input.sessionId) {
        const cleanSession = String(input.sessionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
        if (!store.applySessionHashes) store.applySessionHashes = [];
        if (cleanSession && !store.applySessionHashes.includes(cleanSession)) {
          store.applySessionHashes.push(cleanSession);
          if (store.applySessionHashes.length > 5000) {
            store.applySessionHashes = store.applySessionHashes.slice(-5000);
          }
        }
      }
    }
  }

  // Retain last 30 days and last 12 months
  const sortedDates = Object.keys(store.daily).sort();
  if (sortedDates.length > 30) {
    for (const oldDate of sortedDates.slice(0, sortedDates.length - 30)) {
      delete store.daily[oldDate];
    }
  }
  const sortedMonths = Object.keys(store.monthly).sort();
  if (sortedMonths.length > 12) {
    for (const oldMonth of sortedMonths.slice(0, sortedMonths.length - 12)) {
      delete store.monthly[oldMonth];
    }
  }

  writeStore(store);
  return { ok: true };
}

export function getAnalyticsSummary() {
  const store = readStore();
  const topClusters = Object.entries(store.clusterClicks)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, clicks]) => ({ name, clicks }));

  const topDrugs = Object.entries(store.drugClicks)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, clicks]) => ({ name, clicks }));

  const dailySeries = Object.values(store.daily)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  // Build ordered 6-month series, backfilling from daily if store.monthly wasn't populated yet
  const dailyByMonth: Record<string, { views: number; exports: number }> = {};
  for (const d of Object.values(store.daily)) {
    const mk = d.date.slice(0, 7);
    if (!dailyByMonth[mk]) dailyByMonth[mk] = { views: 0, exports: 0 };
    dailyByMonth[mk].views += d.views;
    dailyByMonth[mk].exports += d.exports;
  }

  const now = new Date();
  const thisMonthKey = now.toISOString().slice(0, 7);
  const lastMonthKey = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);

  const monthlySeries = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const mk = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString('en-GB', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const mEntry = store.monthly?.[mk];
    const fallbackDaily = dailyByMonth[mk];
    monthlySeries.push({
      month: mk,
      label,
      views: mEntry ? mEntry.views : fallbackDaily?.views ?? 0,
      uniqueVisitors: mEntry ? mEntry.sessions.length : 0,
      exports: mEntry ? mEntry.exports : fallbackDaily?.exports ?? 0,
    });
  }

  const thisMonthEntry = monthlySeries.find((m) => m.month === thisMonthKey);
  const lastMonthEntry = monthlySeries.find((m) => m.month === lastMonthKey);

  const jobClickEntries = Object.values(store.jobClicks ?? {});
  const totalJobViews = store.jobViewsTotal ?? 0;
  const totalJobApplies = store.jobAppliesTotal ?? 0;
  const clusterMapViews = store.viewsByModule.clusters ?? 0;

  const topJobs = [...jobClickEntries]
    .sort((a, b) => b.applies - a.applies || b.views - a.views)
    .slice(0, 25)
    .map((j) => ({
      jobId: j.jobId,
      title: j.title,
      employer: j.employer,
      clusterName: j.clusterName,
      roleFamily: j.roleFamily,
      seniority: j.seniority,
      postedSource: j.postedSource,
      views: j.views,
      applies: j.applies,
      ctrPct: j.views > 0 ? Math.round((j.applies / j.views) * 1000) / 10 : 0,
    }));

  const empMap = new Map<string, { views: number; applies: number }>();
  const discMap = new Map<string, { views: number; applies: number }>();
  for (const j of jobClickEntries) {
    const eCur = empMap.get(j.employer) ?? { views: 0, applies: 0 };
    eCur.views += j.views;
    eCur.applies += j.applies;
    empMap.set(j.employer, eCur);

    const dCur = discMap.get(j.roleFamily) ?? { views: 0, applies: 0 };
    dCur.views += j.views;
    dCur.applies += j.applies;
    discMap.set(j.roleFamily, dCur);
  }

  const topEmployers = [...empMap.entries()]
    .sort((a, b) => b[1].applies - a[1].applies || b[1].views - a[1].views)
    .slice(0, 12)
    .map(([employer, v]) => ({
      employer,
      views: v.views,
      applies: v.applies,
      ctrPct: v.views > 0 ? Math.round((v.applies / v.views) * 1000) / 10 : 0,
    }));

  const topDisciplines = [...discMap.entries()]
    .sort((a, b) => b[1].applies - a[1].applies || b[1].views - a[1].views)
    .map(([roleFamily, v]) => ({
      roleFamily,
      views: v.views,
      applies: v.applies,
      ctrPct: v.views > 0 ? Math.round((v.applies / v.views) * 1000) / 10 : 0,
    }));

  const topSearches = Object.entries(store.searchCounts ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([term, count]) => ({ term, count }));

  return {
    totalViews: store.totalViews,
    thisMonthKey,
    thisMonthViews: thisMonthEntry?.views ?? 0,
    lastMonthViews: lastMonthEntry?.views ?? 0,
    thisMonthUniqueVisitors: thisMonthEntry?.uniqueVisitors ?? 0,
    uniqueVisitors: store.uniqueSessionHashes.length,
    totalEvents: store.totalEvents,
    csvExports: store.csvExports,
    viewsByModule: store.viewsByModule,
    topClusters,
    topDrugs,
    topSearches,
    jobEngagement: {
      totalJobViews,
      totalJobApplies,
      thisMonthJobViews: store.thisMonthJobViews?.[thisMonthKey] ?? 0,
      thisMonthJobApplies: store.thisMonthJobApplies?.[thisMonthKey] ?? 0,
      clusterMapViews,
      drawerToApplyCtrPct:
        totalJobViews > 0 ? Math.round((totalJobApplies / totalJobViews) * 1000) / 10 : 0,
      pageToApplyCtrPct:
        clusterMapViews > 0 ? Math.round((totalJobApplies / clusterMapViews) * 1000) / 10 : 0,
      uniqueApplySessions: (store.applySessionHashes ?? []).length,
      topJobs,
      topEmployers,
      topDisciplines,
    },
    dailySeries,
    monthlySeries,
    lastUpdatedAt: store.lastUpdatedAt,
  };
}
