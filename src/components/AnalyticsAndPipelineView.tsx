import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  ImagePlus,
  Lock,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { ApiUsageItem, LiveFeedStatus } from '../../server/dataSync';
import type { NewsletterSubscriber, NewsletterTrack } from '../../server/newsletterStore';
import type {
  HistoricalJobRecord,
  MarketHistoryQueryResult,
} from '../../server/historyEngine';
import { UK_CLUSTERS } from '../data/clustersAndJobs';
import type { RoleFamily } from '../types/lifeScience';
import { downloadCsv } from '../utils/exportCsv';
import { formatAnnualSalaryRangeGbp, formatGmtDateTime } from '../utils/formatSnapshot';
import { isSupabaseConfigured, SUPABASE_URL } from '../lib/supabaseClient';
import {
  deleteOwnerIntelligencePost,
  publishOwnerIntelligencePost,
  updateOwnerIntelligenceDate,
  type IntelligencePost,
} from '../utils/intelligenceClient';
import { deleteOwnerSubscriber } from '../utils/newsletterClient';

const ROLE_FAMILIES: RoleFamily[] = [
  'Bioinformatics & AI',
  'Bioprocess & CGT',
  'Clinical Trials & Ops',
  'Regulatory & QA',
  'Med Chem & DMPK',
  'Medical Affairs & HEOR',
  'MedTech & Diagnostics',
];

interface MonthlySeriesPoint {
  month: string;
  label: string;
  views: number;
  uniqueVisitors: number;
  exports: number;
}

interface JobEngagementRow {
  jobId: string;
  title: string;
  employer: string;
  clusterName: string;
  roleFamily: string;
  seniority: string;
  postedSource: string;
  views: number;
  applies: number;
  ctrPct: number;
}

interface EmployerEngagementRow {
  employer: string;
  views: number;
  applies: number;
  ctrPct: number;
}

interface DisciplineEngagementRow {
  roleFamily: string;
  views: number;
  applies: number;
  ctrPct: number;
}

interface JobEngagementSummary {
  totalJobViews: number;
  totalJobApplies: number;
  thisMonthJobViews: number;
  thisMonthJobApplies: number;
  clusterMapViews: number;
  drawerToApplyCtrPct: number;
  pageToApplyCtrPct: number;
  uniqueApplySessions: number;
  topJobs: JobEngagementRow[];
  topEmployers: EmployerEngagementRow[];
  topDisciplines: DisciplineEngagementRow[];
}

interface AnalyticsSummary {
  totalViews: number;
  thisMonthKey?: string;
  thisMonthViews?: number;
  lastMonthViews?: number;
  thisMonthUniqueVisitors?: number;
  uniqueVisitors: number;
  totalEvents: number;
  csvExports: number;
  viewsByModule: Record<string, number>;
  topClusters: { name: string; clicks: number }[];
  topSearches?: { term: string; count: number }[];
  jobEngagement?: JobEngagementSummary;
  dailySeries: { date: string; views: number; exports: number }[];
  monthlySeries?: MonthlySeriesPoint[];
  lastUpdatedAt: string;
}

interface SubscriberRow extends Omit<NewsletterSubscriber, 'roleTag'> {
  confirmed?: boolean;
  roleTag?: string | null;
}

interface NewsletterSummary {
  totalSubscribers: number;
  confirmedCount?: number;
  byTrack: Record<NewsletterTrack, number>;
  byRoleTag?: Record<string, number>;
  subscribers: SubscriberRow[];
}

const HAS_SUPABASE = isSupabaseConfigured;

interface AnalyticsAndPipelineViewProps {
  feeds: LiveFeedStatus[];
  apiUsage: ApiUsageItem[];
  lastSyncAt: string;
  nextScheduledSyncAt?: string;
  forecastGeneratedAt?: string;
  onRefreshSync: (token: string) => Promise<void>;
  onReloadPublicData?: () => Promise<void>;
  onNavigateRoute?: (path: string) => void;
  onExitHiddenView: () => void;
}

const GITHUB_WORKFLOW_SNIPPET = `name: Daily UK Life Science Data Sync
on:
  push:
    branches:
      - main
  # Primary 06:05 GMT trigger via Supabase pg_cron -> trigger-daily-sync; GitHub schedule acts as backup
  schedule:
    - cron: '15 6 * * *'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  sync-and-deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: '24'
      - run: npm install --no-audit --no-fund --legacy-peer-deps
      - env:
          JOOBLE_API_KEY: \${{ secrets.JOOBLE_API_KEY }}
          JOOBLE_PROXY_URL: \${{ secrets.JOOBLE_PROXY_URL }}
          JOOBLE_PROXY_SECRET: \${{ secrets.JOOBLE_PROXY_SECRET }}
          REED_API_KEY: \${{ secrets.REED_API_KEY }}
          SERPAPI_API_KEY: \${{ secrets.SERPAPI_API_KEY }}
          APIFY_API_TOKEN: \${{ secrets.APIFY_API_TOKEN }}
          ADZUNA_APP_ID: \${{ secrets.ADZUNA_APP_ID }}
          ADZUNA_APP_KEY: \${{ secrets.ADZUNA_APP_KEY }}
          ENABLE_ADZUNA_IN_CI: \${{ secrets.ENABLE_ADZUNA_IN_CI }}
          SUPABASE_URL: \${{ secrets.VITE_SUPABASE_URL }}
          CRON_SECRET: \${{ secrets.CRON_SECRET }}
        run: node scripts/sync-uk-data.mjs
      - run: npm run build
      - uses: peaceiris/actions-gh-pages@v4
        with:
          github_token: \${{ secrets.GITHUB_TOKEN }}
          publish_dir: ./dist
          cname: boundry.space`;

export const AnalyticsAndPipelineView: React.FC<AnalyticsAndPipelineViewProps> = ({
  feeds,
  apiUsage,
  lastSyncAt,
  nextScheduledSyncAt,
  forecastGeneratedAt,
  onRefreshSync,
  onReloadPublicData,
  onNavigateRoute,
  onExitHiddenView,
}) => {
  // Bearer token / passcode held strictly in React memory (never persisted to localStorage/sessionStorage)
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [backendMode, setBackendMode] = useState<'loading' | 'express' | 'supabase' | 'unconfigured'>('loading');
  const [authStatus, setAuthStatus] = useState<{ needsSetup: boolean; envConfigured: boolean } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [newsletter, setNewsletter] = useState<NewsletterSummary | null>(null);
  const [marketHistory, setMarketHistory] = useState<MarketHistoryQueryResult | null>(null);
  const [intelligencePosts, setIntelligencePosts] = useState<IntelligencePost[]>([]);
  const [intelTitle, setIntelTitle] = useState('');
  const [intelDate, setIntelDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [intelTime, setIntelTime] = useState(() => `${new Date().toISOString().slice(11, 13)}:00`);
  const [intelSummary, setIntelSummary] = useState('');
  const [intelBody, setIntelBody] = useState('');
  const [intelImagePreview, setIntelImagePreview] = useState<string | null>(null);
  const [intelImageMime, setIntelImageMime] = useState<string | null>(null);
  const [intelImageName, setIntelImageName] = useState<string | null>(null);
  const [intelSubmitting, setIntelSubmitting] = useState(false);
  const [intelError, setIntelError] = useState<string | null>(null);
  const [intelNotice, setIntelNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [editingDateVal, setEditingDateVal] = useState<string>('');
  const [editingTimeVal, setEditingTimeVal] = useState<string>('07:00');
  const [savingDateId, setSavingDateId] = useState<string | null>(null);
  const [confirmDeleteSubEmail, setConfirmDeleteSubEmail] = useState<string | null>(null);
  const [deletingSubEmail, setDeletingSubEmail] = useState<string | null>(null);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [historyDays, setHistoryDays] = useState<30 | 90 | 180>(90);
  const [historyRoleFamily, setHistoryRoleFamily] = useState<string>('All');
  const [historyClusterId, setHistoryClusterId] = useState<string>('All');
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [hoveredHistIdx, setHoveredHistIdx] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<'monthly' | 'daily'>('monthly');
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloadedAll, setDownloadedAll] = useState(false);

  useEffect(() => {
    fetch('/api/owner/auth-status')
      .then(async (res) => {
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) {
          if (HAS_SUPABASE) {
            setBackendMode('supabase');
            setAuthStatus({ needsSetup: false, envConfigured: true });
          } else {
            setBackendMode('unconfigured');
          }
          return;
        }
        const data = (await res.json()) as { needsSetup: boolean; envConfigured: boolean };
        setBackendMode('express');
        setAuthStatus(data);
      })
      .catch(() => {
        if (HAS_SUPABASE) {
          setBackendMode('supabase');
          setAuthStatus({ needsSetup: false, envConfigured: true });
        } else {
          setBackendMode('unconfigured');
        }
      });
  }, []);

  const fetchStaticHistoryFallback = async (
    days: 30 | 90 | 180,
    roleFamily: string,
    clusterId: string
  ): Promise<MarketHistoryQueryResult> => {
    const cutoffObj = new Date();
    cutoffObj.setUTCDate(cutoffObj.getUTCDate() - (days - 1));
    const cutoffIso = cutoffObj.toISOString().slice(0, 10);
    try {
      const res = await fetch('/data/live-history.json');
      if (res.ok) {
        const json = (await res.json()) as {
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
        const matchingDays = (json.days ?? [])
          .filter((d) => d.date >= cutoffIso)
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
          source: 'static-rollup',
          windowDays: days,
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
      source: 'static-rollup',
      windowDays: days,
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
  };

  const fetchSupabaseOwnerAnalytics = async (
    passcode: string,
    days = historyDays,
    roleFamily = historyRoleFamily,
    clusterId = historyClusterId
  ) => {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        passcode,
        historyQuery: { days, roleFamily, clusterId },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      message?: string;
      analytics?: AnalyticsSummary;
      newsletter?: NewsletterSummary;
      marketHistory?: MarketHistoryQueryResult;
      intelligencePosts?: IntelligencePost[];
    };
    if (!res.ok || !json.ok || !json.analytics || !json.newsletter) {
      throw new Error(json.error || json.message || `Sign-in failed (HTTP ${res.status}).`);
    }
    setAnalytics(json.analytics);
    setNewsletter(json.newsletter);
    if (Array.isArray(json.intelligencePosts)) {
      setIntelligencePosts(json.intelligencePosts);
    }
    if (json.marketHistory) {
      setMarketHistory(json.marketHistory);
    } else {
      setMarketHistory(await fetchStaticHistoryFallback(days, roleFamily, clusterId));
    }
  };

  const loadMarketHistoryOnly = async (
    token: string,
    days: 30 | 90 | 180,
    roleFamily: string,
    clusterId: string
  ) => {
    setHistoryLoading(true);
    try {
      if (backendMode === 'supabase') {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/owner-analytics`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            passcode: token,
            historyOnly: true,
            historyQuery: { days, roleFamily, clusterId },
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          marketHistory?: MarketHistoryQueryResult;
        };
        if (res.ok && json.ok && json.marketHistory) {
          setMarketHistory(json.marketHistory);
        } else {
          setMarketHistory(await fetchStaticHistoryFallback(days, roleFamily, clusterId));
        }
      } else if (backendMode === 'express') {
        const qs = new URLSearchParams({
          days: String(days),
          roleFamily,
          clusterId,
        });
        const res = await fetch(`/api/analytics/history?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          setMarketHistory((await res.json()) as MarketHistoryQueryResult);
        }
      }
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadAnalytics = async (token: string) => {
    if (backendMode === 'supabase') {
      try {
        await fetchSupabaseOwnerAnalytics(token);
      } catch (err) {
        setOwnerToken(null);
        setAuthError(err instanceof Error ? err.message : 'Session expired. Please sign in again.');
      }
      return;
    }
    try {
      const qs = new URLSearchParams({
        days: String(historyDays),
        roleFamily: historyRoleFamily,
        clusterId: historyClusterId,
      });
      const [resAnalytics, resSubs, resHist, resIntel] = await Promise.all([
        fetch('/api/analytics/summary', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/newsletter/subscribers', { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`/api/analytics/history?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/owner/intelligence', { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (resAnalytics.status === 401 || resSubs.status === 401) {
        setOwnerToken(null);
        setAuthError('Session expired. Please sign in again.');
        return;
      }
      if (resAnalytics.ok) {
        setAnalytics((await resAnalytics.json()) as AnalyticsSummary);
      }
      if (resSubs.ok) {
        setNewsletter((await resSubs.json()) as NewsletterSummary);
      }
      if (resHist.ok) {
        setMarketHistory((await resHist.json()) as MarketHistoryQueryResult);
      }
      if (resIntel.ok) {
        const intelJson = (await resIntel.json()) as { posts?: IntelligencePost[] };
        if (Array.isArray(intelJson.posts)) {
          setIntelligencePosts(intelJson.posts);
        }
      }
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    if (ownerToken && backendMode === 'express') {
      void loadAnalytics(ownerToken);
    }
  }, [ownerToken, backendMode]);

  useEffect(() => {
    if (ownerToken && (backendMode === 'express' || backendMode === 'supabase')) {
      setHoveredHistIdx(null);
      void loadMarketHistoryOnly(ownerToken, historyDays, historyRoleFamily, historyClusterId);
    }
  }, [historyDays, historyRoleFamily, historyClusterId]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      if (backendMode === 'supabase') {
        const entered = passcodeInput;
        await fetchSupabaseOwnerAnalytics(entered);
        setPasscodeInput('');
        setOwnerToken(entered);
        return;
      }
      const endpoint = authStatus?.needsSetup ? '/api/owner/setup' : '/api/owner/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        if (HAS_SUPABASE) {
          const entered = passcodeInput;
          setBackendMode('supabase');
          await fetchSupabaseOwnerAnalytics(entered);
          setPasscodeInput('');
          setOwnerToken(entered);
          return;
        }
        setAuthError(`Auth endpoint unavailable (HTTP ${res.status}).`);
        return;
      }
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !json.token) {
        setAuthError(json.error || json.message || `Sign-in failed (HTTP ${res.status}).`);
        return;
      }
      setPasscodeInput('');
      setOwnerToken(json.token);
      setAuthStatus((prev) => (prev ? { ...prev, needsSetup: false } : prev));
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Network error while verifying passcode.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleManualSync = async () => {
    if (!ownerToken) return;
    setSyncing(true);
    try {
      if (backendMode === 'express') {
        await onRefreshSync(ownerToken);
      } else {
        await onReloadPublicData?.();
      }
      await loadAnalytics(ownerToken);
    } finally {
      setSyncing(false);
    }
  };

  const handleIntelImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIntelError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type.toLowerCase())) {
      setIntelError('Unsupported file format. Please upload PNG, JPG, WebP, or GIF.');
      e.target.value = '';
      return;
    }
    if (file.size > 4_500_000) {
      setIntelError('Image must be smaller than 4.5 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setIntelImagePreview(reader.result);
        setIntelImageMime(file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase());
        setIntelImageName(file.name);
      }
    };
    reader.onerror = () => {
      setIntelError('Could not read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handlePublishIntelligence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerToken || (backendMode !== 'express' && backendMode !== 'supabase')) return;
    setIntelError(null);
    setIntelNotice(null);

    const title = intelTitle.trim();
    const body = intelBody.trim();
    if (title.length < 2) {
      setIntelError('Title must be at least 2 characters.');
      return;
    }
    if (body.length < 10) {
      setIntelError('Post body must be at least 10 characters.');
      return;
    }

    setIntelSubmitting(true);
    try {
      const scheduledIso = intelDate ? buildIntelIso(intelDate, intelTime) : undefined;
      const result = await publishOwnerIntelligencePost(backendMode, ownerToken, {
        title,
        summary: intelSummary.trim() || null,
        body,
        publishedAt: scheduledIso,
        imageDataBase64: intelImagePreview,
        imageMimeType: intelImageMime,
        imageFilename: intelImageName,
      });
      if (!result.ok || !result.post) {
        setIntelError(result.error || 'Failed to publish weekly intelligence post.');
        return;
      }
      setIntelligencePosts((prev) => [result.post!, ...prev.filter((p) => p.id !== result.post!.id)]);
      setIntelTitle('');
      setIntelSummary('');
      setIntelBody('');
      setIntelImagePreview(null);
      setIntelImageMime(null);
      setIntelImageName(null);
      setIntelNotice(
        Date.parse(result.post.publishedAt) > Date.now()
          ? `Scheduled "${result.post.title}" to go live on ${result.post.publishedAt.slice(0, 10)} at ${extractIntelUtcTime(result.post.publishedAt)} GMT.`
          : `Published "${result.post.title}" to /intelligence (${result.post.publishedAt.slice(0, 10)} · ${extractIntelUtcTime(result.post.publishedAt)} GMT).`
      );
    } finally {
      setIntelSubmitting(false);
    }
  };

  const intelHourOptions = Array.from(
    { length: 24 },
    (_, hour) => `${String(hour).padStart(2, '0')}:00`
  );

  const buildIntelIso = (dateStr: string, timeStr: string): string => {
    const hourMatch = /^(\d{2})/.exec(timeStr);
    const hour = hourMatch ? hourMatch[1] : '07';
    return `${dateStr}T${hour}:00:00.000Z`;
  };

  const extractIntelUtcTime = (iso: string): string => {
    const timePart = iso.slice(11, 16);
    return /^\d{2}:\d{2}$/.test(timePart) ? timePart : '07:00';
  };

  const extractIntelUtcHour = (iso: string): string => {
    const hourPart = iso.slice(11, 13);
    return /^\d{2}$/.test(hourPart) ? `${hourPart}:00` : '07:00';
  };

  const intelScheduledIso = intelDate ? buildIntelIso(intelDate, intelTime) : '';
  const intelIsScheduledFuture = Boolean(
    intelScheduledIso && Date.parse(intelScheduledIso) > Date.now()
  );

  const handleSaveIntelligenceDate = async (postId: string) => {
    if (
      !ownerToken ||
      (backendMode !== 'express' && backendMode !== 'supabase') ||
      !editingDateVal ||
      !editingTimeVal
    ) {
      return;
    }
    setIntelError(null);
    setIntelNotice(null);
    setSavingDateId(postId);
    try {
      const nextIso = buildIntelIso(editingDateVal, editingTimeVal);
      const result = await updateOwnerIntelligenceDate(backendMode, ownerToken, postId, nextIso);
      if (!result.ok || !result.post) {
        setIntelError(result.error || 'Could not update publication date & time.');
        return;
      }
      setIntelligencePosts((prev) =>
        prev
          .map((p) => (p.id === postId ? result.post! : p))
          .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      );
      setEditingDateId(null);
      setIntelNotice(
        Date.parse(result.post.publishedAt) > Date.now()
          ? `Moved "${result.post.title}" to ${result.post.publishedAt.slice(0, 10)} at ${extractIntelUtcTime(result.post.publishedAt)} GMT.`
          : `Updated "${result.post.title}" to ${result.post.publishedAt.slice(0, 10)} · ${extractIntelUtcTime(result.post.publishedAt)} GMT (live now).`
      );
    } finally {
      setSavingDateId(null);
    }
  };

  const handleDeleteIntelligence = async (postId: string) => {
    if (!ownerToken || (backendMode !== 'express' && backendMode !== 'supabase')) return;
    setIntelError(null);
    setIntelNotice(null);
    setDeletingId(postId);
    try {
      const result = await deleteOwnerIntelligencePost(backendMode, ownerToken, postId);
      if (!result.ok) {
        setIntelError(result.error || 'Could not delete intelligence post.');
        return;
      }
      setIntelligencePosts((prev) => prev.filter((p) => p.id !== postId));
      setConfirmDeleteId(null);
      setIntelNotice('Post deleted.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteSubscriber = async (email: string) => {
    if (!ownerToken || (backendMode !== 'express' && backendMode !== 'supabase')) return;
    setSubNotice(null);
    setDeletingSubEmail(email);
    try {
      const result = await deleteOwnerSubscriber(backendMode, ownerToken, email);
      if (!result.ok) {
        setSubNotice(result.error || 'Could not remove subscriber.');
        return;
      }
      setNewsletter((prev) => {
        if (!prev) return prev;
        const nextSubs = prev.subscribers.filter((s) => s.email.toLowerCase() !== email.toLowerCase());
        const nextByRole: Record<string, number> = {};
        let confirmedCount = 0;
        for (const s of nextSubs) {
          if (s.confirmed !== false) confirmedCount += 1;
          if (s.roleTag) nextByRole[s.roleTag] = (nextByRole[s.roleTag] || 0) + 1;
        }
        return {
          ...prev,
          totalSubscribers: nextSubs.length,
          confirmedCount,
          byRoleTag: nextByRole,
          subscribers: nextSubs,
        };
      });
      setConfirmDeleteSubEmail(null);
      setSubNotice(`Removed ${email} from subscriber list.`);
    } finally {
      setDeletingSubEmail(null);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(GITHUB_WORKFLOW_SNIPPET);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadAllAnalytics = () => {
    const exportedAt = new Date().toISOString();
    const dateStamp = exportedAt.slice(0, 10);
    const payload = {
      exportedAt,
      site: 'boundry.space',
      syncMetadata: {
        lastSyncAt,
        nextScheduledSyncAt: nextScheduledSyncAt ?? null,
        forecastGeneratedAt: forecastGeneratedAt ?? null,
        backendMode,
        historyFilter: {
          days: historyDays,
          roleFamily: historyRoleFamily,
          clusterId: historyClusterId,
        },
      },
      analytics: analytics ?? null,
      marketHistory: marketHistory ?? null,
      intelligencePosts,
      newsletter: newsletter ?? null,
      feeds,
      apiUsage,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `boundry-all-analytics-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setDownloadedAll(true);
    setTimeout(() => setDownloadedAll(false), 2000);
  };

  const formatTs = (iso?: string) => formatGmtDateTime(iso);

  const formatCountdown = (iso?: string) => {
    if (!iso) return 'Scheduled 06:00 GMT';
    const targetMs = Date.parse(iso);
    if (!Number.isFinite(targetMs)) return 'Scheduled 06:00 GMT';
    const diffMs = targetMs - Date.now();
    if (diffMs <= 0) return 'Due now';
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `in ${hours}h ${mins}m`;
  };

  if (backendMode === 'loading') {
    return (
      <div className="max-w-md mx-auto my-12 bg-white border border-[#E5E3DC] rounded-lg p-6 text-xs font-mono text-[#78756E]">
        Checking analytics connection...
      </div>
    );
  }

  if (backendMode === 'unconfigured') {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#E5E3DC]">
          <div>
            <div className="text-xs font-mono text-[#78756E]">Static GitHub Pages · boundry.space</div>
            <h1 className="text-lg font-semibold text-[#1C1B18] mt-1">
              Connect Supabase for Live Owner Analytics
            </h1>
          </div>
          <Lock className="w-4 h-4 text-[#78756E] shrink-0 mt-1" />
        </div>

        <div className="grid grid-cols-2 gap-3 bg-[#FAF9F6] border border-[#E5E3DC] rounded-md p-3 text-xs">
          <div>
            <div className="text-[#78756E]">Latest Refresh</div>
            <div className="mt-0.5 font-mono font-medium text-[#1C1B18]">
              {formatTs(lastSyncAt)}
            </div>
          </div>
          <div>
            <div className="text-[#78756E]">Next Refresh Due</div>
            <div className="mt-0.5 font-mono font-medium text-[#1E40AF]">
              {formatTs(nextScheduledSyncAt)} ({formatCountdown(nextScheduledSyncAt)})
            </div>
          </div>
        </div>

        <div className="space-y-2 text-xs text-[#57544D] leading-relaxed">
          <p>
            To unlock live Owner Analytics right here at{' '}
            <span className="font-mono text-[#1C1B18]">boundry.space/#/owner-analytics</span>, add{' '}
            <span className="font-mono text-[#1C1B18]">VITE_SUPABASE_URL</span> and{' '}
            <span className="font-mono text-[#1C1B18]">VITE_SUPABASE_ANON_KEY</span> to GitHub
            Repository Secrets, deploy the{' '}
            <span className="font-mono text-[#1C1B18]">owner-analytics</span> Edge Function in
            Supabase, and re-run the GitHub Actions build.
          </p>
        </div>

        <div className="pt-1 flex justify-end">
          <button
            type="button"
            onClick={onExitHiddenView}
            className="px-4 py-2 text-xs font-medium bg-[#1C1B18] text-white rounded-md hover:bg-[#3E3C37] cursor-pointer"
          >
            Back to Public Site
          </button>
        </div>
      </div>
    );
  }

  if (!ownerToken) {
    return (
      <div className="max-w-md mx-auto my-12 bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E3DC]">
          <div>
            <div className="text-xs font-mono text-[#78756E]">Private Route · /owner-analytics</div>
            <h1 className="text-lg font-semibold text-[#1C1B18] mt-1">
              {authStatus?.needsSetup ? 'Claim Owner Analytics Passcode' : 'Owner Analytics Sign-In'}
            </h1>
          </div>
          <Lock className="w-4 h-4 text-[#78756E] shrink-0 mt-1" />
        </div>

        <p className="text-xs text-[#57544D] leading-relaxed">
          {authStatus?.needsSetup
            ? 'Set an initial owner passcode (min 4 characters) to lock this hidden analytics, newsletter, and data-sync console. You can override it anytime via OWNER_ANALYTICS_PASSCODE in Secrets.'
            : 'This page is hidden from public navigation and protected by server-side authentication.'}
        </p>

        <form onSubmit={handleAuthSubmit} className="space-y-4">
          <div>
            <label htmlFor="owner-passcode" className="block text-xs font-medium text-[#1C1B18] mb-1.5">
              {authStatus?.needsSetup ? 'Create Owner Passcode' : 'Owner Passcode'}
            </label>
            <input
              id="owner-passcode"
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder="Minimum 4 characters"
              minLength={4}
              required
              autoComplete="current-password"
              className="w-full px-3 py-2 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
            />
          </div>

          {authError && (
            <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {authError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onExitHiddenView}
              className="px-3 py-2 text-xs font-medium border border-[#D6D3CB] rounded-md text-[#57544D] hover:text-[#1C1B18] cursor-pointer"
            >
              Back to Public Site
            </button>
            <button
              type="submit"
              disabled={authSubmitting || !authStatus}
              className="px-4 py-2 text-xs font-medium bg-[#1C1B18] text-white rounded-md hover:bg-[#3E3C37] disabled:opacity-50 cursor-pointer"
            >
              {authSubmitting
                ? 'Verifying...'
                : authStatus?.needsSetup
                ? 'Claim Passcode & Enter'
                : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  const atsFeed = feeds.find((f) => f.source.includes('Direct UK Biotech ATS'));
  const liveJobFeedsOk = feeds.some(
    (f) => (f.status === 'live' || f.status === 'cached') && f.recordsFetched > 0
  );
  const jobFeedTs = atsFeed?.lastSyncedAt || lastSyncAt;
  const syncAgeHours = (Date.now() - Date.parse(lastSyncAt || '')) / (1000 * 60 * 60);
  const syncIsRecent = Number.isFinite(syncAgeHours) && syncAgeHours <= 36;
  const forecastMs = Math.max(
    Date.parse(lastSyncAt || '') || 0,
    Date.parse(forecastGeneratedAt || '') || 0
  );
  const forecastUpdatedIso = forecastMs > 0 ? new Date(forecastMs).toISOString() : lastSyncAt;
  const forecastIsRecent =
    forecastMs > 0 && (Date.now() - forecastMs) / (1000 * 60 * 60) <= 36;
  const liveFeedCount = feeds.filter((f) => f.status === 'live' || f.status === 'cached').length;

  const tileRows = [
    {
      page: 'Cluster Map',
      tile: 'Bubble Map, Top 5 Cities & Live Vacancies',
      updated: formatTs(jobFeedTs),
      cadence: 'Every 24h',
      source: 'Direct ATS · NHS Jobs · Reed · LinkedIn (Apify) · SerpAPI · Adzuna',
      isOk: liveJobFeedsOk && syncIsRecent,
      statusLabel: liveJobFeedsOk && syncIsRecent ? 'OK' : 'Check feed',
    },
    {
      page: 'Cluster Map',
      tile: 'Lab Capacity (sq ft) & UK VC Share',
      updated: 'Q4 2026',
      cadence: 'Quarterly',
      source: 'UK Science Park & BIA Infrastructure Audit',
      isOk: true,
      statusLabel: 'OK',
    },
    {
      page: 'Market Forecast',
      tile: '2026–2035 Trajectory & Monthly Calibration',
      updated: 'Monthly (1st 06:00 GMT)',
      cadence: 'Monthly',
      source: 'ONS AWE · Europe PMC · UKRI GtR · Live Roles',
      isOk: true,
      statusLabel: 'OK',
    },
    {
      page: 'Market Forecast',
      tile: 'GBP Salary Bands, Sub-Sectors & Skill Shifts',
      updated: `Q4 2026 · ${formatTs(forecastUpdatedIso)}`,
      cadence: 'Quarterly + 24h',
      source: 'Regional Pay Benchmarks & Live Role Demand',
      isOk: forecastIsRecent,
      statusLabel: forecastIsRecent ? 'OK' : 'Stale',
    },
    {
      page: 'Scope & Method',
      tile: 'Live Snapshot Takeaways & Hub Counts',
      updated: formatTs(lastSyncAt),
      cadence: 'Every 24h',
      source: 'Live Snapshot Summary',
      isOk: liveJobFeedsOk && syncIsRecent,
      statusLabel: liveJobFeedsOk && syncIsRecent ? 'OK' : 'Stale',
    },
  ];

  return (
    <div className="space-y-4 max-w-5xl">
      {/* Compact Header + Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E3DC]">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#1C1B18]">
            Owner Analytics &amp; Sync Console
          </h1>
          <p className="text-xs font-mono text-[#78756E]">
            Latest refresh: {formatTs(lastSyncAt)} · Next refresh due: {formatTs(nextScheduledSyncAt)} ({formatCountdown(nextScheduledSyncAt)})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadAllAnalytics}
            disabled={!analytics && !newsletter && !marketHistory}
            title="Download all loaded analytics, job engagement, market history, subscribers, intelligence posts, and feed status as JSON"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#D6D3CB] rounded-md text-[#1C1B18] hover:bg-[#FAF9F6] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {downloadedAll ? (
              <Check className="w-3.5 h-3.5 text-[#15803D]" />
            ) : (
              <Download className="w-3.5 h-3.5 text-[#57544D]" />
            )}
            {downloadedAll ? 'Downloaded' : 'Download All'}
          </button>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1C1B18] text-white rounded-md hover:bg-[#3E3C37] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing
              ? backendMode === 'supabase'
                ? 'Refreshing...'
                : 'Syncing...'
              : backendMode === 'supabase'
              ? 'Refresh Analytics'
              : 'Run Live Sync'}
          </button>
          <button
            type="button"
            onClick={() => {
              setOwnerToken(null);
              onExitHiddenView();
            }}
            className="px-3 py-1.5 text-xs font-medium border border-[#D6D3CB] rounded-md text-[#57544D] hover:text-[#1C1B18] cursor-pointer"
          >
            Lock &amp; Exit
          </button>
        </div>
      </div>

      {/* Compact 5-KPI Bar (Total Page Views + This Month Comparison) */}
      {(() => {
        const now = new Date();
        const currentMonthKey = analytics?.thisMonthKey || now.toISOString().slice(0, 7);
        const prevMonthKey = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
          .toISOString()
          .slice(0, 7);

        // Fallback derivation from dailySeries if Supabase owner-analytics Edge Function hasn't been redeployed yet
        const fallbackDailyByMonth: Record<string, { views: number; exports: number }> = {};
        for (const d of analytics?.dailySeries ?? []) {
          const mk = d.date.slice(0, 7);
          if (!fallbackDailyByMonth[mk]) fallbackDailyByMonth[mk] = { views: 0, exports: 0 };
          fallbackDailyByMonth[mk].views += d.views;
          fallbackDailyByMonth[mk].exports += d.exports;
        }
        const computedMonthlySeries: MonthlySeriesPoint[] =
          analytics?.monthlySeries && analytics.monthlySeries.length > 0
            ? analytics.monthlySeries
            : Array.from({ length: 6 }, (_, idx) => {
                const offset = 5 - idx;
                const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
                const mk = dt.toISOString().slice(0, 7);
                const label = dt.toLocaleDateString('en-GB', {
                  month: 'short',
                  year: 'numeric',
                  timeZone: 'UTC',
                });
                const bucket = fallbackDailyByMonth[mk];
                return {
                  month: mk,
                  label,
                  views: bucket?.views ?? 0,
                  uniqueVisitors: 0,
                  exports: bucket?.exports ?? 0,
                };
              });

        const thisMonthViews =
          typeof analytics?.thisMonthViews === 'number'
            ? analytics.thisMonthViews
            : computedMonthlySeries.find((m) => m.month === currentMonthKey)?.views ?? 0;
        const lastMonthViews =
          typeof analytics?.lastMonthViews === 'number'
            ? analytics.lastMonthViews
            : computedMonthlySeries.find((m) => m.month === prevMonthKey)?.views ?? 0;
        const totalViews = analytics?.totalViews ?? 0;
        const momDiff = thisMonthViews - lastMonthViews;
        const momPct =
          lastMonthViews > 0 ? Math.round((momDiff / lastMonthViews) * 100) : null;
        const thisMonthLabel = new Date(`${currentMonthKey}-01T00:00:00Z`).toLocaleDateString(
          'en-GB',
          { month: 'short', year: 'numeric', timeZone: 'UTC' }
        );
        const shareOfTotalPct =
          totalViews > 0 ? Math.round((thisMonthViews / totalViews) * 100) : 0;

        const dailyBars = analytics?.dailySeries ?? [];
        const activeMonthlyBars = computedMonthlySeries;
        const maxMonthlyViews = Math.max(1, ...activeMonthlyBars.map((m) => m.views));
        const maxDailyViews = Math.max(1, ...dailyBars.map((d) => d.views));

        const focusedMonth =
          chartMode === 'monthly'
            ? activeMonthlyBars[
                hoveredBarIdx !== null && hoveredBarIdx < activeMonthlyBars.length
                  ? hoveredBarIdx
                  : activeMonthlyBars.length - 1
              ]
            : null;
        const focusedDay =
          chartMode === 'daily' && dailyBars.length > 0
            ? dailyBars[
                hoveredBarIdx !== null && hoveredBarIdx < dailyBars.length
                  ? hoveredBarIdx
                  : dailyBars.length - 1
              ]
            : null;

        return (
          <>
            <div className="bg-white border border-[#E5E3DC] rounded-lg px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 text-xs">
              <div>
                <div className="text-[#78756E]">Total Page Views</div>
                <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                  {analytics ? totalViews.toLocaleString('en-GB') : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">All-time recorded</div>
              </div>
              <div>
                <div className="text-[#78756E]">This Month ({thisMonthLabel})</div>
                <div className="font-mono text-lg font-semibold tabular-nums text-[#1E40AF]">
                  {analytics ? thisMonthViews.toLocaleString('en-GB') : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">
                  {momPct !== null
                    ? `${momDiff >= 0 ? '+' : ''}${momPct}% vs prev month`
                    : `${shareOfTotalPct}% of total views`}
                </div>
              </div>
              <div>
                <div className="text-[#78756E]">Unique Sessions</div>
                <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                  {analytics ? analytics.uniqueVisitors.toLocaleString('en-GB') : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">
                  {typeof analytics?.thisMonthUniqueVisitors === 'number'
                    ? `This month: ${analytics.thisMonthUniqueVisitors.toLocaleString('en-GB')}`
                    : 'Cookie-consented'}
                </div>
              </div>
              <div>
                <div className="text-[#78756E]">CSV Exports</div>
                <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                  {analytics ? analytics.csvExports.toLocaleString('en-GB') : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">Dataset downloads</div>
              </div>
              <div>
                <div className="text-[#78756E]">Subscribers · Live Feeds</div>
                <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                  {newsletter?.totalSubscribers ?? 0} · {liveFeedCount}/{feeds.length}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">
                  {typeof newsletter?.confirmedCount === 'number'
                    ? `${newsletter.confirmedCount} confirmed`
                    : 'Weekly brief'}
                </div>
              </div>
            </div>

            {/* Page Views Comparison Bar Chart */}
            <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#E5E3DC] flex flex-wrap items-center justify-between gap-3 bg-[#F3F2EE]">
                <div>
                  <h2 className="text-xs font-semibold text-[#1C1B18]">
                    Page Views Comparison{' '}
                    <span className="font-mono font-normal text-[#78756E]">
                      ({chartMode === 'monthly' ? 'Last 6 Months · This Month vs Prior' : 'Last 14 Days'})
                    </span>
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  {focusedMonth && (
                    <span className="hidden sm:inline font-mono text-[11px] text-[#57544D]">
                      {focusedMonth.label}:{' '}
                      <strong className="text-[#1C1B18]">{focusedMonth.views}</strong> views
                      {focusedMonth.uniqueVisitors > 0
                        ? ` · ${focusedMonth.uniqueVisitors} sessions`
                        : ''}
                      {focusedMonth.exports > 0 ? ` · ${focusedMonth.exports} CSV` : ''}
                    </span>
                  )}
                  {focusedDay && (
                    <span className="hidden sm:inline font-mono text-[11px] text-[#57544D]">
                      {focusedDay.date}:{' '}
                      <strong className="text-[#1C1B18]">{focusedDay.views}</strong> views
                      {focusedDay.exports > 0 ? ` · ${focusedDay.exports} CSV` : ''}
                    </span>
                  )}
                  <div className="inline-flex border border-[#D6D3CB] rounded-md overflow-hidden bg-white text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setChartMode('monthly');
                        setHoveredBarIdx(null);
                      }}
                      className={`px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                        chartMode === 'monthly'
                          ? 'bg-[#1C1B18] text-white'
                          : 'text-[#57544D] hover:text-[#1C1B18]'
                      }`}
                    >
                      Monthly (6M)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChartMode('daily');
                        setHoveredBarIdx(null);
                      }}
                      className={`px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                        chartMode === 'daily'
                          ? 'bg-[#1C1B18] text-white'
                          : 'text-[#57544D] hover:text-[#1C1B18]'
                      }`}
                    >
                      Daily (14d)
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-4">
                {chartMode === 'monthly' ? (
                  <div>
                    <div className="grid grid-cols-6 gap-3 items-end h-40 pt-5 pb-1 border-b border-[#E5E3DC]">
                      {activeMonthlyBars.map((m, idx) => {
                        const isCurrentMonth = m.month === currentMonthKey;
                        const heightPct =
                          m.views > 0 ? Math.max(8, Math.round((m.views / maxMonthlyViews) * 100)) : 3;
                        const isHovered = hoveredBarIdx === idx;
                        return (
                          <div
                            key={m.month}
                            onMouseEnter={() => setHoveredBarIdx(idx)}
                            onMouseLeave={() => setHoveredBarIdx(null)}
                            className="flex flex-col items-center justify-end h-full group"
                          >
                            <span
                              className={`mb-1.5 font-mono text-[11px] tabular-nums ${
                                isCurrentMonth || isHovered
                                  ? 'font-semibold text-[#1E40AF]'
                                  : 'text-[#57544D]'
                              }`}
                            >
                              {m.views.toLocaleString('en-GB')}
                            </span>
                            <div
                              style={{ height: `${heightPct}%` }}
                              className={`w-full max-w-[52px] rounded-t transition-colors ${
                                isCurrentMonth
                                  ? 'bg-[#1E40AF]'
                                  : m.views > 0
                                  ? isHovered
                                    ? 'bg-[#57544D]'
                                    : 'bg-[#B5B1A7]'
                                  : 'bg-[#EFECE5]'
                              }`}
                              title={`${m.label}: ${m.views} page views`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-6 gap-3 pt-2 text-center">
                      {activeMonthlyBars.map((m) => {
                        const isCurrentMonth = m.month === currentMonthKey;
                        return (
                          <div key={m.month}>
                            <div
                              className={`font-mono text-[11px] ${
                                isCurrentMonth ? 'font-semibold text-[#1E40AF]' : 'text-[#57544D]'
                              }`}
                            >
                              {m.label.split(' ')[0]}
                              {isCurrentMonth ? ' · Now' : ''}
                            </div>
                            <div className="font-mono text-[11px] text-[#78756E] tabular-nums">
                              {m.uniqueVisitors > 0 ? `${m.uniqueVisitors} sess` : m.label.split(' ')[1]}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-[#EFECE5] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57544D]">
                      <div className="flex items-center gap-4">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#1E40AF] inline-block" />
                          This month ({thisMonthLabel})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#B5B1A7] inline-block" />
                          Prior months
                        </span>
                      </div>
                      <span className="font-mono text-[#78756E]">
                        This month vs all-time: {thisMonthViews.toLocaleString('en-GB')} /{' '}
                        {totalViews.toLocaleString('en-GB')} ({shareOfTotalPct}%)
                      </span>
                    </div>
                  </div>
                ) : dailyBars.length > 0 ? (
                  <div>
                    <div
                      className="grid gap-2 items-end h-40 pt-5 pb-1 border-b border-[#E5E3DC]"
                      style={{
                        gridTemplateColumns: `repeat(${dailyBars.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {dailyBars.map((d, idx) => {
                        const isToday = d.date === now.toISOString().slice(0, 10);
                        const heightPct =
                          d.views > 0 ? Math.max(8, Math.round((d.views / maxDailyViews) * 100)) : 3;
                        return (
                          <div
                            key={d.date}
                            onMouseEnter={() => setHoveredBarIdx(idx)}
                            onMouseLeave={() => setHoveredBarIdx(null)}
                            className="flex flex-col items-center justify-end h-full"
                          >
                            <span
                              className={`mb-1 font-mono text-[11px] tabular-nums ${
                                isToday ? 'font-semibold text-[#1E40AF]' : 'text-[#57544D]'
                              }`}
                            >
                              {d.views}
                            </span>
                            <div
                              style={{ height: `${heightPct}%` }}
                              className={`w-full max-w-[32px] rounded-t transition-colors ${
                                isToday
                                  ? 'bg-[#1E40AF]'
                                  : d.views > 0
                                  ? 'bg-[#94A3B8] hover:bg-[#475569]'
                                  : 'bg-[#EFECE5]'
                              }`}
                              title={`${d.date}: ${d.views} views, ${d.exports} exports`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div
                      className="grid gap-2 pt-2 text-center"
                      style={{
                        gridTemplateColumns: `repeat(${dailyBars.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {dailyBars.map((d) => (
                        <div key={d.date} className="font-mono text-[11px] text-[#78756E] truncate">
                          {d.date.slice(5)}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#78756E] py-6 text-center">
                    No daily page-view events recorded in the past 14 days yet.
                  </p>
                )}
              </div>
            </section>

            {/* Job Click-Through & Recruiter Demand Intelligence */}
            {(() => {
              const je = analytics?.jobEngagement;
              const topJobs = je?.topJobs ?? [];
              const topEmployers = je?.topEmployers ?? [];
              const topDisciplines = je?.topDisciplines ?? [];

              return (
                <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#E5E3DC] flex flex-wrap items-center justify-between gap-3 bg-[#F3F2EE]">
                    <div>
                      <h2 className="text-xs font-semibold text-[#1C1B18]">
                        Job Click-Through &amp; Recruiter Demand{' '}
                        <span className="font-mono font-normal text-[#78756E]">
                          · 6M window (cookie-consented sessions)
                        </span>
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (topJobs.length === 0) return;
                        downloadCsv(
                          `boundry-job-click-through-demand-${new Date().toISOString().slice(0, 10)}.csv`,
                          [
                            'Job ID',
                            'Role Title',
                            'Employer',
                            'Cluster',
                            'Discipline',
                            'Seniority',
                            'Source',
                            'Drawer Views',
                            'Outbound Apply Clicks',
                            'Drawer-to-Apply CTR %',
                          ],
                          topJobs.map((j) => [
                            j.jobId,
                            j.title,
                            j.employer,
                            j.clusterName,
                            j.roleFamily,
                            j.seniority,
                            j.postedSource,
                            j.views,
                            j.applies,
                            j.ctrPct,
                          ])
                        );
                      }}
                      disabled={topJobs.length === 0}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-[#D6D3CB] bg-white rounded-md text-[#1C1B18] hover:bg-[#FAF9F6] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3 h-3" />
                      Export Recruiter CSV
                    </button>
                  </div>

                  <div className="px-4 py-3 border-b border-[#E5E3DC] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                    <div>
                      <div className="text-[#78756E]">Job Drawer Views</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                        {je ? je.totalJobViews.toLocaleString('en-GB') : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        This month: {je?.thisMonthJobViews ?? 0}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Outbound Apply Clicks</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1E40AF]">
                        {je ? je.totalJobApplies.toLocaleString('en-GB') : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        This month: {je?.thisMonthJobApplies ?? 0}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Drawer → Apply CTR</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#15803D]">
                        {je ? `${je.drawerToApplyCtrPct}%` : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        Page → Apply: {je ? `${je.pageToApplyCtrPct}%` : '—'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Unique Apply Sessions</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                        {je ? je.uniqueApplySessions.toLocaleString('en-GB') : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        Cluster views: {je?.clusterMapViews ?? 0}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-4">
                    {topJobs.length > 0 ? (
                      <>
                        <div className="overflow-x-auto border border-[#E5E3DC] rounded-md">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-[#F3F2EE] border-b border-[#E5E3DC] text-[#57544D] font-medium">
                                <th className="py-2 px-3">Role Title &amp; Employer</th>
                                <th className="py-2 px-3">Cluster</th>
                                <th className="py-2 px-3">Discipline</th>
                                <th className="py-2 px-3 text-right">Views</th>
                                <th className="py-2 px-3 text-right">Apply Clicks</th>
                                <th className="py-2 px-3 text-right">CTR</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E5E3DC]">
                              {topJobs.slice(0, 12).map((j) => (
                                <tr key={j.jobId} className="hover:bg-[#FAF9F6]">
                                  <td className="py-2 px-3">
                                    <div className="font-medium text-[#1C1B18]">{j.title}</div>
                                    <div className="text-[11px] text-[#57544D]">
                                      {j.employer} · {j.seniority} · {j.postedSource}
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 text-[#57544D] whitespace-nowrap">
                                    {j.clusterName}
                                  </td>
                                  <td className="py-2 px-3 text-[#57544D] whitespace-nowrap">
                                    {j.roleFamily}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#57544D]">
                                    {j.views}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-[#1E40AF]">
                                    {j.applies}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#15803D]">
                                    {j.ctrPct}%
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                          <div className="border border-[#E5E3DC] rounded-md p-3">
                            <h3 className="font-medium text-[#1C1B18] mb-2">
                              Top Employers by Apply Intent
                            </h3>
                            <div className="divide-y divide-[#EFECE5]">
                              {topEmployers.slice(0, 6).map((emp) => (
                                <div
                                  key={emp.employer}
                                  className="py-1.5 flex items-center justify-between gap-2"
                                >
                                  <span className="text-[#1C1B18] truncate">{emp.employer}</span>
                                  <span className="font-mono tabular-nums text-[#57544D] shrink-0">
                                    {emp.applies} clicks / {emp.views} views ({emp.ctrPct}%)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="border border-[#E5E3DC] rounded-md p-3">
                            <h3 className="font-medium text-[#1C1B18] mb-2">
                              Candidate Demand by Discipline
                            </h3>
                            <div className="divide-y divide-[#EFECE5]">
                              {topDisciplines.slice(0, 7).map((d) => (
                                <div
                                  key={d.roleFamily}
                                  className="py-1.5 flex items-center justify-between gap-2"
                                >
                                  <span className="text-[#1C1B18] truncate">{d.roleFamily}</span>
                                  <span className="font-mono tabular-nums text-[#57544D] shrink-0">
                                    {d.applies} clicks / {d.views} views ({d.ctrPct}%)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-[#78756E] py-3">
                        No job drawer views or outbound apply clicks recorded yet. Once visitors accept analytics and open/click roles on the Cluster Map (after the schema update &amp; Edge Function redeploy), per-role CTR, top employers, and discipline demand appear here for recruiter reports.
                      </p>
                    )}
                  </div>
                </section>
              );
            })()}

            {/* 3-Month Market History & Trend Explorer (Owner Analytics Only) */}
            {(() => {
              const histSeries = marketHistory?.series ?? [];
              const maxHistRoles = Math.max(1, ...histSeries.map((s) => s.openRoles));
              const focusedHist =
                histSeries.length > 0
                  ? histSeries[
                      hoveredHistIdx !== null && hoveredHistIdx < histSeries.length
                        ? hoveredHistIdx
                        : histSeries.length - 1
                    ]
                  : null;
              const histChangePct = marketHistory?.netChangePct ?? null;
              const histJobs: HistoricalJobRecord[] = marketHistory?.jobs ?? [];

              return (
                <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#E5E3DC] flex flex-wrap items-center justify-between gap-3 bg-[#F3F2EE]">
                    <div>
                      <h2 className="text-xs font-semibold text-[#1C1B18]">
                        3-Month Market History &amp; Trend Explorer{' '}
                        <span className="font-mono font-normal text-[#78756E]">
                          · {marketHistory?.daysRecorded ?? 0} days logged ·{' '}
                          {marketHistory?.source === 'supabase'
                            ? 'Supabase archive'
                            : marketHistory?.source === 'express-store'
                            ? 'Local store'
                            : 'Static rollup'}
                        </span>
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex border border-[#D6D3CB] rounded-md overflow-hidden bg-white text-[11px]">
                        {([30, 90, 180] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setHistoryDays(d)}
                            className={`px-2.5 py-1 font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                              historyDays === d
                                ? 'bg-[#1C1B18] text-white'
                                : 'text-[#57544D] hover:text-[#1C1B18]'
                            }`}
                          >
                            {d === 30 ? '30d' : d === 90 ? '3 Months (90d)' : '6 Months'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!marketHistory) return;
                          downloadCsv(
                            `boundry-history-${historyDays}d-${historyRoleFamily.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`,
                            [
                              'Date',
                              'Discipline',
                              'Cluster',
                              'Open Roles',
                              'Entry Roles',
                              'Disclosed Pay Count',
                              'Median GBP',
                            ],
                            marketHistory.series.map((pt) => [
                              pt.date,
                              historyRoleFamily,
                              historyClusterId,
                              pt.openRoles,
                              pt.entryRoles,
                              pt.disclosedPayCount,
                              pt.medianSalaryGbp ?? '',
                            ])
                          );
                        }}
                        disabled={!marketHistory || marketHistory.series.length === 0}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-[#D6D3CB] bg-white rounded-md text-[#1C1B18] hover:bg-[#FAF9F6] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3 h-3" />
                        Export CSV
                      </button>
                    </div>
                  </div>

                  {/* Filter Controls Row */}
                  <div className="px-4 py-3 border-b border-[#E5E3DC] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-[#57544D]">
                        <span className="font-medium">Discipline</span>
                        <select
                          value={historyRoleFamily}
                          onChange={(e) => setHistoryRoleFamily(e.target.value)}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:border-[#1E40AF]"
                        >
                          <option value="All">All Disciplines</option>
                          {ROLE_FAMILIES.map((rf) => (
                            <option key={rf} value={rf}>
                              {rf}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex items-center gap-2 text-[#57544D]">
                        <span className="font-medium">Cluster</span>
                        <select
                          value={historyClusterId}
                          onChange={(e) => setHistoryClusterId(e.target.value)}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:border-[#1E40AF]"
                        >
                          <option value="All">All UK Clusters</option>
                          {UK_CLUSTERS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.region})
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {focusedHist && (
                      <div className="font-mono text-[11px] text-[#57544D] tabular-nums">
                        {focusedHist.date} · <strong className="text-[#1C1B18]">{focusedHist.openRoles}</strong> open
                        {' · '}
                        {focusedHist.entryRoles} entry
                        {focusedHist.medianSalaryGbp
                          ? ` · median £${focusedHist.medianSalaryGbp.toLocaleString('en-GB')}`
                          : ''}
                      </div>
                    )}
                  </div>

                  {/* 4 Precision KPIs */}
                  <div className="px-4 py-3 border-b border-[#E5E3DC] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                    <div>
                      <div className="text-[#78756E]">Open Roles (Latest)</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                        {historyLoading ? '...' : marketHistory?.latestOpenRoles ?? '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        Start: {marketHistory?.startOpenRoles ?? 0} · Peak: {marketHistory?.peakOpenRoles ?? 0}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Window Change</div>
                      <div
                        className={`font-mono text-lg font-semibold tabular-nums ${
                          histChangePct === null
                            ? 'text-[#1C1B18]'
                            : histChangePct >= 0
                            ? 'text-[#15803D]'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        {histChangePct === null
                          ? 'Baseline'
                          : `${histChangePct >= 0 ? '▲ +' : '▼ '}${histChangePct}%`}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E]">
                        {marketHistory?.earliestDate && marketHistory?.latestDate
                          ? `${marketHistory.earliestDate} → ${marketHistory.latestDate}`
                          : 'Accrues daily at 06:00 GMT'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Median Disclosed Pay</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1E40AF]">
                        {marketHistory?.medianSalaryGbp
                          ? `£${marketHistory.medianSalaryGbp.toLocaleString('en-GB')}`
                          : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        n={marketHistory?.disclosedPayCount ?? 0} disclosed
                      </div>
                    </div>

                    <div>
                      <div className="text-[#78756E]">Entry Share · Roles Seen</div>
                      <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
                        {marketHistory ? `${marketHistory.entrySharePct}%` : '—'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[#78756E] tabular-nums">
                        {marketHistory?.uniqueRolesSeen ?? 0} unique ({marketHistory?.activeRolesCount ?? 0} active /{' '}
                        {marketHistory?.closedRolesCount ?? 0} closed)
                      </div>
                    </div>
                  </div>

                  {/* Daily Role Volume Bar Chart */}
                  <div className="p-4">
                    {histSeries.length > 0 ? (
                      <div>
                        <div
                          className="grid gap-1.5 items-end h-32 pt-4 pb-1 border-b border-[#E5E3DC]"
                          style={{
                            gridTemplateColumns: `repeat(${histSeries.length}, minmax(0, 1fr))`,
                          }}
                        >
                          {histSeries.map((pt, idx) => {
                            const isLatest = idx === histSeries.length - 1;
                            const isHovered = hoveredHistIdx === idx;
                            const heightPct =
                              pt.openRoles > 0
                                ? Math.max(10, Math.round((pt.openRoles / maxHistRoles) * 100))
                                : 3;
                            return (
                              <div
                                key={pt.date}
                                onMouseEnter={() => setHoveredHistIdx(idx)}
                                onMouseLeave={() => setHoveredHistIdx(null)}
                                className="flex flex-col items-center justify-end h-full"
                              >
                                {histSeries.length <= 24 && (
                                  <span
                                    className={`mb-1 font-mono text-[11px] tabular-nums ${
                                      isLatest || isHovered
                                        ? 'font-semibold text-[#1E40AF]'
                                        : 'text-[#57544D]'
                                    }`}
                                  >
                                    {pt.openRoles}
                                  </span>
                                )}
                                <div
                                  style={{ height: `${heightPct}%` }}
                                  className={`w-full max-w-[36px] rounded-t transition-colors ${
                                    isLatest || isHovered
                                      ? 'bg-[#1E40AF]'
                                      : pt.openRoles > 0
                                      ? 'bg-[#B5B1A7]'
                                      : 'bg-[#EFECE5]'
                                  }`}
                                  title={`${pt.date}: ${pt.openRoles} roles`}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex items-center justify-between pt-2 text-[11px] font-mono text-[#78756E]">
                          <span>{histSeries[0]?.date}</span>
                          {histSeries.length === 1 && (
                            <span>Day 1 baseline recorded — daily 06:00 GMT syncs build the 90-day curve automatically</span>
                          )}
                          <span>{histSeries[histSeries.length - 1]?.date}</span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[#78756E] py-4 text-center">
                        No historical snapshots recorded for this filter yet. Daily 06:00 GMT syncs populate this view automatically.
                      </p>
                    )}

                    {/* Collapsible Individual Job Lifecycle History */}
                    <details className="mt-4 border border-[#E5E3DC] rounded-md overflow-hidden">
                      <summary className="px-3 py-2 bg-[#FAF9F6] text-xs font-medium text-[#1C1B18] flex items-center justify-between cursor-pointer select-none hover:bg-[#F3F2EE]">
                        <span>
                          Individual Job Lifecycle History ({histJobs.length}
                          {marketHistory && marketHistory.uniqueRolesSeen > histJobs.length
                            ? ` of ${marketHistory.uniqueRolesSeen}`
                            : ''}{' '}
                          matching roles)
                        </span>
                        <span className="font-mono text-[11px] text-[#78756E]">
                          {marketHistory?.activeRolesCount ?? 0} active · {marketHistory?.closedRolesCount ?? 0} closed
                        </span>
                      </summary>
                      <div className="border-t border-[#E5E3DC] overflow-x-auto max-h-80 overflow-y-auto">
                        {histJobs.length > 0 ? (
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-[#F3F2EE] border-b border-[#E5E3DC] text-[#57544D] font-medium">
                                <th className="py-2 px-3">Role &amp; Employer</th>
                                <th className="py-2 px-3">Discipline</th>
                                <th className="py-2 px-3">Cluster</th>
                                <th className="py-2 px-3 text-right">Disclosed Pay</th>
                                <th className="py-2 px-3 font-mono">First Seen</th>
                                <th className="py-2 px-3 font-mono">Last Seen</th>
                                <th className="py-2 px-3 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E5E3DC]">
                              {histJobs.map((job) => (
                                <tr key={job.jobKey} className="hover:bg-[#FAF9F6]">
                                  <td className="py-2 px-3">
                                    {job.applyUrl ? (
                                      <a
                                        href={job.applyUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-medium text-[#1C1B18] hover:text-[#1E40AF] underline"
                                      >
                                        {job.title}
                                      </a>
                                    ) : (
                                      <span className="font-medium text-[#1C1B18]">{job.title}</span>
                                    )}
                                    <div className="text-[11px] text-[#57544D]">{job.employer}</div>
                                  </td>
                                  <td className="py-2 px-3 text-[#57544D] whitespace-nowrap">{job.roleFamily}</td>
                                  <td className="py-2 px-3 text-[#57544D] whitespace-nowrap">{job.clusterName}</td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1C1B18] whitespace-nowrap">
                                    {formatAnnualSalaryRangeGbp(job.salaryMinGbp, job.salaryMaxGbp)}
                                  </td>
                                  <td className="py-2 px-3 font-mono tabular-nums text-[#78756E] whitespace-nowrap">
                                    {job.firstSeenDate}
                                  </td>
                                  <td className="py-2 px-3 font-mono tabular-nums text-[#78756E] whitespace-nowrap">
                                    {job.lastSeenDate}
                                  </td>
                                  <td
                                    className={`py-2 px-3 text-right font-mono font-medium whitespace-nowrap ${
                                      job.isActive ? 'text-[#15803D]' : 'text-[#78756E]'
                                    }`}
                                  >
                                    {job.isActive ? '● Active' : '○ Closed'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <p className="p-3 text-xs text-[#78756E]">
                            {marketHistory?.source === 'static-rollup'
                              ? 'Job-level open/close history activates once the Supabase schema update and ingest-market-history Edge Function are deployed.'
                              : 'No individual jobs recorded for this filter window yet.'}
                          </p>
                        )}
                      </div>
                    </details>
                  </div>
                </section>
              );
            })()}
          </>
        );
      })()}

      {/* Compact Page & Tile Update Status Table */}
      <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E5E3DC] flex items-center justify-between gap-2 bg-[#F3F2EE]">
          <h2 className="text-xs font-semibold text-[#1C1B18]">Page &amp; Tile Update Status</h2>
          <span className="text-[11px] font-mono text-[#78756E]">
            {tileRows.filter((r) => r.isOk).length}/{tileRows.length} healthy
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E5E3DC] text-[#57544D] font-medium">
                <th className="py-2 px-4">Page</th>
                <th className="py-2 px-3">Tile</th>
                <th className="py-2 px-3">Updated</th>
                <th className="py-2 px-3">Cadence</th>
                <th className="py-2 px-3">Source</th>
                <th className="py-2 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E3DC]">
              {tileRows.map((row) => (
                <tr key={`${row.page}-${row.tile}`} className="hover:bg-[#FAF9F6]">
                  <td className="py-2 px-4 font-medium text-[#1C1B18] whitespace-nowrap">
                    {row.page}
                  </td>
                  <td className="py-2 px-3 text-[#1C1B18]">{row.tile}</td>
                  <td className="py-2 px-3 font-mono tabular-nums text-[#57544D] whitespace-nowrap">
                    {row.updated}
                  </td>
                  <td className="py-2 px-3 font-mono text-[#78756E] whitespace-nowrap">
                    {row.cadence}
                  </td>
                  <td className="py-2 px-3 text-[#57544D]">{row.source}</td>
                  <td className="py-2 px-4 text-right whitespace-nowrap">
                    {row.isOk ? (
                      <span
                        title="Healthy"
                        className="inline-flex items-center gap-1 font-medium text-[#15803D]"
                      >
                        <Check className="w-4 h-4" />
                        <span>OK</span>
                      </span>
                    ) : (
                      <span
                        title={row.statusLabel}
                        className="inline-flex items-center gap-1 font-medium text-[#B91C1C]"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{row.statusLabel}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Weekly Intelligence Publisher & View Counter */}
      <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E5E3DC] flex flex-wrap items-center justify-between gap-2 bg-[#F3F2EE]">
          <div>
            <h2 className="text-xs font-semibold text-[#1C1B18]">
              Weekly Intelligence Publisher &amp; Post Views
            </h2>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-mono text-[#78756E] tabular-nums">
            <span>{intelligencePosts.length} published</span>
            <span>·</span>
            <span>
              {intelligencePosts.reduce((acc, p) => acc + (p.views || 0), 0).toLocaleString('en-GB')}{' '}
              total views
            </span>
          </div>
        </div>

        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Publish Form */}
          <form onSubmit={handlePublishIntelligence} className="lg:col-span-6 space-y-3">
            <div>
              <label
                htmlFor="intel-title"
                className="block text-xs font-medium text-[#1C1B18] mb-1"
              >
                Post title
              </label>
              <input
                id="intel-title"
                type="text"
                value={intelTitle}
                onChange={(e) => setIntelTitle(e.target.value)}
                placeholder="e.g. Cambridge Wet-Lab Hiring Rebounds in Q4"
                maxLength={180}
                required
                className="w-full px-3 py-1.5 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
              />
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="intel-date"
                    className="block text-xs font-medium text-[#1C1B18] mb-1"
                  >
                    Publication date (GMT)
                  </label>
                  <input
                    id="intel-date"
                    type="date"
                    value={intelDate}
                    onChange={(e) => setIntelDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="intel-time"
                    className="block text-xs font-medium text-[#1C1B18] mb-1"
                  >
                    Publication hour (GMT)
                  </label>
                  <select
                    id="intel-time"
                    value={intelTime}
                    onChange={(e) => setIntelTime(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
                  >
                    {intelHourOptions.map((hour) => (
                      <option key={hour} value={hour}>
                        {hour} GMT
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 -mt-1.5 text-[11px] text-[#78756E]">
                  {intelIsScheduledFuture
                    ? `Scheduled to go live on ${intelDate} at ${intelTime || '07:00'} GMT.`
                    : 'Goes live immediately when saved.'}
                </div>
              </div>
              <div>
                <label
                  htmlFor="intel-summary"
                  className="block text-xs font-medium text-[#1C1B18] mb-1"
                >
                  Deck / summary (optional)
                </label>
                <input
                  id="intel-summary"
                  type="text"
                  value={intelSummary}
                  onChange={(e) => setIntelSummary(e.target.value)}
                  placeholder="One-sentence takeaway shown below the title"
                  maxLength={400}
                  className="w-full px-3 py-1.5 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#1C1B18] mb-1">
                Graph or chart image (PNG, JPG, WebP, GIF · max 4.5 MB)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] hover:bg-[#F3F2EE] cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-[#57544D]" />
                  <span>{intelImageName ? 'Replace image' : 'Choose image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleIntelImageChange}
                    className="sr-only"
                  />
                </label>
                {intelImageName && (
                  <span className="text-[11px] font-mono text-[#57544D] truncate max-w-[220px]">
                    {intelImageName}
                  </span>
                )}
                {intelImagePreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setIntelImagePreview(null);
                      setIntelImageMime(null);
                      setIntelImageName(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-[#78756E] hover:text-[#B91C1C] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Remove
                  </button>
                )}
              </div>
              {intelImagePreview && (
                <div className="mt-2 border border-[#E5E3DC] rounded-md overflow-hidden bg-[#FAF9F6] p-1.5 max-w-sm">
                  <img
                    src={intelImagePreview}
                    alt="Selected graph preview"
                    className="w-full max-h-40 object-contain rounded-xs"
                  />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="intel-body" className="text-xs font-medium text-[#1C1B18]">
                  Analysis body
                </label>
                <span className="text-[11px] text-[#78756E]">
                  Blank lines for paragraphs · ## Heading · - Bullet · **Bold**
                </span>
              </div>
              <textarea
                id="intel-body"
                value={intelBody}
                onChange={(e) => setIntelBody(e.target.value)}
                rows={6}
                required
                placeholder="Write your weekly UK life sciences commentary..."
                className="w-full px-3 py-2 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
              />
            </div>

            {intelError && (
              <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-md px-3 py-2">
                {intelError}
              </div>
            )}
            {intelNotice && (
              <div className="text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-md px-3 py-2">
                {intelNotice}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigateRoute?.('/intelligence')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1E40AF] hover:underline cursor-pointer"
              >
                <span>Open public /intelligence</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="submit"
                disabled={intelSubmitting}
                className="px-4 py-1.5 text-xs font-medium bg-[#1C1B18] text-white rounded-md hover:bg-[#3E3C37] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {intelSubmitting
                  ? 'Saving...'
                  : intelIsScheduledFuture
                  ? `Schedule Post (${intelTime || '07:00'} GMT)`
                  : 'Publish Weekly Post'}
              </button>
            </div>
          </form>

          {/* Published Archive & Per-Post View Counts */}
          <div className="lg:col-span-6 lg:border-l lg:border-[#E5E3DC] lg:pl-5 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E5E3DC]">
              <h3 className="text-xs font-semibold text-[#1C1B18]">Published Archive &amp; Views</h3>
              <span className="text-[11px] font-mono text-[#78756E]">Newest first</span>
            </div>

            {intelligencePosts.length === 0 ? (
              <div className="py-8 text-xs text-[#78756E]">
                No intelligence posts published yet. Upload a chart and commentary on the left to
                publish your first weekly note.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E3DC] max-h-[420px] overflow-y-auto">
                {intelligencePosts.map((post) => (
                  <div
                    key={post.id}
                    className="py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {post.imageUrl ? (
                        <img
                          src={post.imageUrl}
                          alt={post.title}
                          className="w-12 h-9 object-cover rounded border border-[#E5E3DC] bg-[#FAF9F6] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-9 rounded border border-[#E5E3DC] bg-[#FAF9F6] shrink-0 flex items-center justify-center font-mono text-[11px] text-[#78756E]">
                          Text
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-[#1C1B18] truncate">{post.title}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#78756E]">
                          <span>
                            {post.publishedAt.slice(0, 10)} · {extractIntelUtcTime(post.publishedAt)} GMT
                          </span>
                          {Date.parse(post.publishedAt) > Date.now() && (
                            <>
                              <span>·</span>
                              <span className="text-[#92400E] font-medium">Scheduled</span>
                            </>
                          )}
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-[#1E40AF] font-medium tabular-nums">
                            <Eye className="w-3 h-3" />
                            {(post.views || 0).toLocaleString('en-GB')} views
                          </span>
                        </div>
                        {editingDateId === post.id && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <input
                              type="date"
                              value={editingDateVal}
                              onChange={(e) => setEditingDateVal(e.target.value)}
                              aria-label={`New publication date for ${post.title}`}
                              className="px-2 py-1 text-[11px] font-mono bg-[#FAF9F6] border border-[#D6D3CB] rounded text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
                            />
                            <select
                              value={editingTimeVal}
                              onChange={(e) => setEditingTimeVal(e.target.value)}
                              aria-label={`New publication hour (GMT) for ${post.title}`}
                              className="px-2 py-1 text-[11px] font-mono bg-[#FAF9F6] border border-[#D6D3CB] rounded text-[#1C1B18] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
                            >
                              {intelHourOptions.map((hour) => (
                                <option key={hour} value={hour}>
                                  {hour} GMT
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={savingDateId === post.id || !editingDateVal || !editingTimeVal}
                              onClick={() => handleSaveIntelligenceDate(post.id)}
                              className="px-2 py-1 text-[11px] font-medium bg-[#1C1B18] text-white rounded hover:bg-[#3E3C37] disabled:opacity-50 cursor-pointer"
                            >
                              {savingDateId === post.id ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingDateId(null)}
                              className="px-1.5 py-1 text-[11px] text-[#57544D] hover:text-[#1C1B18] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          if (editingDateId === post.id) {
                            setEditingDateId(null);
                          } else {
                            setEditingDateId(post.id);
                            setEditingDateVal(post.publishedAt.slice(0, 10));
                            setEditingTimeVal(extractIntelUtcHour(post.publishedAt));
                          }
                        }}
                        title="Edit publish date & time (GMT)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-[#D6D3CB] rounded text-[#57544D] hover:text-[#1C1B18] hover:bg-[#FAF9F6] cursor-pointer"
                      >
                        <Calendar className="w-3 h-3" />
                        <span>Schedule</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigateRoute?.(`/intelligence/${post.slug}`)}
                        className="px-2 py-1 text-[11px] font-medium border border-[#D6D3CB] rounded text-[#57544D] hover:text-[#1C1B18] hover:bg-[#FAF9F6] cursor-pointer"
                      >
                        View
                      </button>
                      {confirmDeleteId === post.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === post.id}
                            onClick={() => handleDeleteIntelligence(post.id)}
                            className="px-2 py-1 text-[11px] font-medium bg-[#B91C1C] text-white rounded hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
                          >
                            {deletingId === post.id ? '...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-1 text-[11px] text-[#57544D] hover:text-[#1C1B18] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDateId(null);
                            setConfirmDeleteId(post.id);
                          }}
                          aria-label={`Delete ${post.title}`}
                          className="p-1 text-[#78756E] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Minimised Collapsible Panels (zero scrolling until clicked) */}
      <div className="space-y-2">
        <details className="group bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <summary className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-[#FAF9F6] text-xs font-medium text-[#1C1B18]">
            <span className="inline-flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 text-[#78756E] transition-transform group-open:rotate-90" />
              UK Data Feeds ({liveFeedCount} Live / {feeds.length} Total)
            </span>
            <span className="font-mono text-[11px] text-[#78756E]">
              {feeds.reduce((acc, f) => acc + f.recordsFetched, 0)} live records
            </span>
          </summary>
          <div className="px-4 pb-3 pt-1 border-t border-[#E5E3DC] divide-y divide-[#E5E3DC] text-xs">
            {feeds.map((feed) => (
              <div key={feed.source} className="py-2 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-[#1C1B18]">{feed.source}</div>
                  <div className="text-[#57544D]">{feed.note}</div>
                </div>
                <span
                  className={`shrink-0 font-mono font-medium ${
                    feed.status === 'live'
                      ? 'text-[#15803D]'
                      : feed.status === 'needs_key'
                      ? 'text-[#B91C1C]'
                      : 'text-[#B45309]'
                  }`}
                >
                  {feed.recordsFetched} · {feed.status}
                </span>
              </div>
            ))}
          </div>
        </details>

        <details className="group bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <summary className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-[#FAF9F6] text-xs font-medium text-[#1C1B18]">
            <span className="inline-flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 text-[#78756E] transition-transform group-open:rotate-90" />
              API Usage &amp; Quota Limits to Watch ({apiUsage.length} Providers)
            </span>
            <span className="font-mono text-[11px] text-[#78756E]">
              Latest run · {new Date().toISOString().slice(0, 7)}
            </span>
          </summary>
          <div className="border-t border-[#E5E3DC] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F3F2EE] border-b border-[#E5E3DC] text-[#57544D]">
                  <th className="py-2 px-4">Provider</th>
                  <th className="py-2 px-3 text-right" title="Calls made during the latest build run (ephemeral in GitHub Actions; 0 means cached)">Last Run</th>
                  <th className="py-2 px-3 text-right" title="Cumulative calls in local cache (resets each CI build)">Cache Total</th>
                  <th className="py-2 px-3">Limit</th>
                  <th className="py-2 px-3">Guardrail</th>
                  <th className="py-2 px-4 text-right">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E3DC]">
                {apiUsage.map((item) => (
                  <tr key={item.provider}>
                    <td className="py-2 px-4 font-medium text-[#1C1B18]">{item.provider}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {item.callsThisMonth}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-[#78756E]">
                      {item.callsTotal}
                    </td>
                    <td className="py-2 px-3 font-mono text-[#57544D]">{item.quotaLimit}</td>
                    <td className="py-2 px-3 text-[#57544D]">{item.guardNote}</td>
                    <td
                      className={`py-2 px-4 text-right font-medium ${
                        item.riskLevel === 'strict'
                          ? 'text-[#B91C1C]'
                          : item.riskLevel === 'watch'
                          ? 'text-[#B45309]'
                          : 'text-[#15803D]'
                      }`}
                    >
                      {item.riskLevel === 'strict'
                        ? 'Strict'
                        : item.riskLevel === 'watch'
                        ? 'Watch'
                        : 'Safe'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>

        <details className="group bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <summary className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-[#FAF9F6] text-xs font-medium text-[#1C1B18]">
            <span className="inline-flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 text-[#78756E] transition-transform group-open:rotate-90" />
              Visitor Breakdown (Tools &amp; Top Clusters)
            </span>
            <span className="font-mono text-[11px] text-[#78756E]">
              {analytics?.totalEvents ?? 0} interactions
            </span>
          </summary>
          <div className="px-4 py-3 border-t border-[#E5E3DC] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <h3 className="font-medium text-[#1C1B18] mb-1.5">Views by Tool</h3>
              {analytics &&
                Object.entries(analytics.viewsByModule).map(([mod, views]) => (
                  <div key={mod} className="flex justify-between py-1 border-b border-[#EFECE5]">
                    <span className="text-[#57544D]">{mod}</span>
                    <span className="font-mono tabular-nums">{views}</span>
                  </div>
                ))}
            </div>
            <div>
              <h3 className="font-medium text-[#1C1B18] mb-1.5">Most Inspected Clusters</h3>
              {analytics?.topClusters.length ? (
                analytics.topClusters.map((c) => (
                  <div key={c.name} className="flex justify-between py-1 border-b border-[#EFECE5]">
                    <span className="text-[#57544D]">{c.name}</span>
                    <span className="font-mono tabular-nums">{c.clicks}</span>
                  </div>
                ))
              ) : (
                <p className="text-[#78756E]">None recorded yet.</p>
              )}
            </div>
            <div>
              <h3 className="font-medium text-[#1C1B18] mb-1.5">Top Searches</h3>
              {analytics?.topSearches?.length ? (
                analytics.topSearches.map((s) => (
                  <div key={s.term} className="flex justify-between py-1 border-b border-[#EFECE5]">
                    <span className="text-[#57544D]">{s.term}</span>
                    <span className="font-mono tabular-nums">{s.count}</span>
                  </div>
                ))
              ) : (
                <p className="text-[#78756E]">None recorded yet.</p>
              )}
            </div>
          </div>
        </details>

        <details className="group bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <summary className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-[#FAF9F6] text-xs font-medium text-[#1C1B18]">
            <span className="inline-flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 text-[#78756E] transition-transform group-open:rotate-90" />
              Newsletter Subscribers ({newsletter?.totalSubscribers ?? 0}
              {typeof newsletter?.confirmedCount === 'number'
                ? ` · ${newsletter.confirmedCount} Confirmed`
                : ''}
              )
            </span>
            <span className="font-mono text-[11px] text-[#78756E]">
              Unified Weekly Brief (Jobs + Forecast)
            </span>
          </summary>
          <div className="px-4 py-3 border-t border-[#E5E3DC] space-y-2.5 text-xs">
            {newsletter && newsletter.subscribers.length > 0 ? (
              <>
                {newsletter.byRoleTag && Object.keys(newsletter.byRoleTag).length > 0 && (
                  <div className="flex flex-wrap items-center gap-3 pb-2 border-b border-[#EFECE5] text-[11px] text-[#57544D]">
                    <span className="font-medium text-[#1C1B18]">Reader mix:</span>
                    {Object.entries(newsletter.byRoleTag)
                      .sort((a, b) => b[1] - a[1])
                      .map(([role, count]) => (
                        <span key={role} className="font-mono tabular-nums">
                          {role}: <strong className="text-[#1C1B18]">{count}</strong>
                        </span>
                      ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'boundry-newsletter-subscribers.csv',
                      ['Email', 'Brief', 'Role Tag', 'Status', 'Subscribed At'],
                      newsletter.subscribers.map((s) => [
                        s.email,
                        'Weekly Brief (Jobs + Forecast)',
                        s.roleTag || 'Untagged',
                        s.confirmed === false ? 'Pending' : 'Confirmed',
                        s.subscribedAt,
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[#D6D3CB] rounded text-[#1C1B18] hover:bg-[#FAF9F6] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                {subNotice && (
                  <p className="text-[11px] font-mono text-[#57544D] bg-[#FAF9F6] border border-[#E5E3DC] rounded px-2.5 py-1.5">
                    {subNotice}
                  </p>
                )}
                <div className="divide-y divide-[#E5E3DC]">
                  {newsletter.subscribers.map((sub) => {
                    const isConfirming = confirmDeleteSubEmail === sub.email;
                    const isDeleting = deletingSubEmail === sub.email;
                    return (
                      <div key={sub.email} className="py-1.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-medium text-[#1C1B18] truncate">{sub.email}</span>
                          {sub.roleTag && (
                            <span className="ml-2 text-[11px] text-[#1E40AF] font-medium">
                              · {sub.roleTag}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[#78756E]">
                            {sub.confirmed === false ? 'pending · ' : 'confirmed · '}
                            {sub.subscribedAt.slice(0, 10)}
                          </span>
                          {isConfirming ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteSubscriber(sub.email)}
                                className="px-1.5 py-0.5 text-[11px] font-medium bg-[#B91C1C] text-white rounded hover:bg-[#991B1B] disabled:opacity-60 cursor-pointer"
                              >
                                {isDeleting ? 'Removing...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteSubEmail(null)}
                                className="px-1.5 py-0.5 text-[11px] border border-[#D6D3CB] rounded text-[#57544D] hover:bg-[#FAF9F6] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSubNotice(null);
                                setConfirmDeleteSubEmail(sub.email);
                              }}
                              aria-label={`Delete ${sub.email}`}
                              className="p-1 text-[#78756E] hover:text-[#B91C1C] rounded hover:bg-[#FAF9F6] cursor-pointer"
                              title="Remove subscriber"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-[#78756E]">No active newsletter subscribers yet.</p>
            )}
          </div>
        </details>

        <details className="group bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <summary className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-[#FAF9F6] text-xs font-medium text-[#1C1B18]">
            <span className="inline-flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 text-[#78756E] transition-transform group-open:rotate-90" />
              GitHub Actions Daily Sync YAML (boundry.space)
            </span>
            <span className="font-mono text-[11px] text-[#78756E]">06:00 GMT</span>
          </summary>
          <div className="border-t border-[#E5E3DC]">
            <div className="px-4 py-2 bg-[#F3F2EE] flex justify-end">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white border border-[#D6D3CB] rounded text-[#1C1B18] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy YAML'}
              </button>
            </div>
            <pre className="p-4 text-[11px] font-mono text-[#1C1B18] bg-white overflow-x-auto leading-relaxed">
              {GITHUB_WORKFLOW_SNIPPET}
            </pre>
          </div>
        </details>
      </div>
    </div>
  );
};
