/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Download, Mail, Menu, X } from 'lucide-react';
import type {
  ApiUsageItem,
  LiveFeedStatus,
  SyncedMarketSnapshot,
} from '../server/dataSync';
import type { SyncedForecastModel } from '../server/forecastEngine';
import { ClusterMapView } from './components/ClusterMapView';
import { ConsentBanner } from './components/ConsentBanner';
import { NewsletterSignup } from './components/NewsletterSignup';
import { UK_CLUSTERS, UK_JOB_VACANCIES } from './data/clustersAndJobs';
import { SALARY_BENCHMARKS_GBP } from './data/marketForecastData';
import { JobVacancy, RoleFamily } from './types/lifeScience';
import { detectAiReferrer, trackEvent } from './utils/analyticsClient';
import { downloadCsv } from './utils/exportCsv';
import { isAnnualSalaryGbp, SALARY_BRACKETS, SLUG_TO_ROLE_FAMILY } from './utils/formatSnapshot';
import {
  confirmSubscriptionToken,
  setSubscriberRoleByToken,
  unsubscribeByToken,
} from './utils/newsletterClient';

const MarketForecastView = lazy(() =>
  import('./components/MarketForecastView').then((m) => ({ default: m.MarketForecastView }))
);
const TrackerGuideSection = lazy(() =>
  import('./components/TrackerGuideSection').then((m) => ({ default: m.TrackerGuideSection }))
);
const PrivacyPolicyView = lazy(() =>
  import('./components/PrivacyPolicyView').then((m) => ({ default: m.PrivacyPolicyView }))
);
const AnalyticsAndPipelineView = lazy(() =>
  import('./components/AnalyticsAndPipelineView').then((m) => ({
    default: m.AnalyticsAndPipelineView,
  }))
);
const IntelligenceView = lazy(() =>
  import('./components/IntelligenceView').then((m) => ({
    default: m.IntelligenceView,
  }))
);

type PublicModule = 'clusters' | 'forecast' | 'intelligence' | 'scope' | 'privacy';

interface ParsedRoute {
  isOwner: boolean;
  module: PublicModule;
  clusterId: string | null;
  roleFamily: RoleFamily | 'All';
  salarySlug: string | null;
  intelligenceSlug: string | null;
  canonicalPath: string;
}

const DESKTOP_NAV_ITEMS: { id: PublicModule; label: string; href: string }[] = [
  { id: 'clusters', label: 'Cluster Map', href: '/cluster-map' },
  { id: 'forecast', label: 'Market Forecast', href: '/market-forecast' },
  { id: 'intelligence', label: 'Intelligence', href: '/intelligence' },
];

function parseAppRoute(): ParsedRoute {
  if (typeof window === 'undefined') {
    return {
      isOwner: false,
      module: 'clusters',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/',
    };
  }
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const rawHash = window.location.hash.replace(/\/+$/, '');

  if (
    rawPath === '/owner-analytics' ||
    rawPath.endsWith('/owner-analytics') ||
    rawHash === '#/owner-analytics' ||
    rawHash === '#owner-analytics'
  ) {
    return {
      isOwner: true,
      module: 'clusters',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/owner-analytics',
    };
  }

  if (rawPath === '/market-forecast') {
    return {
      isOwner: false,
      module: 'forecast',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/market-forecast',
    };
  }

  if (rawPath === '/intelligence') {
    return {
      isOwner: false,
      module: 'intelligence',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/intelligence',
    };
  }

  if (rawPath.startsWith('/intelligence/')) {
    const slug = decodeURIComponent(rawPath.slice('/intelligence/'.length)).trim();
    return {
      isOwner: false,
      module: 'intelligence',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: slug || null,
      canonicalPath: slug ? `/intelligence/${slug}` : '/intelligence',
    };
  }

  if (rawPath === '/methodology') {
    return {
      isOwner: false,
      module: 'scope',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/methodology',
    };
  }

  if (rawPath === '/privacy') {
    return {
      isOwner: false,
      module: 'privacy',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/privacy',
    };
  }

  if (rawPath.startsWith('/clusters/')) {
    const slug = rawPath.slice('/clusters/'.length);
    const match = UK_CLUSTERS.find((c) => c.id === slug);
    if (match) {
      return {
        isOwner: false,
        module: 'clusters',
        clusterId: match.id,
        roleFamily: 'All',
        salarySlug: null,
        intelligenceSlug: null,
        canonicalPath: `/clusters/${match.id}`,
      };
    }
  }

  if (rawPath.startsWith('/roles/')) {
    const slug = rawPath.slice('/roles/'.length);
    const rf = SLUG_TO_ROLE_FAMILY[slug];
    if (rf) {
      return {
        isOwner: false,
        module: 'clusters',
        clusterId: null,
        roleFamily: rf,
        salarySlug: null,
        intelligenceSlug: null,
        canonicalPath: `/roles/${slug}`,
      };
    }
  }

  if (rawPath.startsWith('/salaries/')) {
    const slug = rawPath.slice('/salaries/'.length);
    const bracket = SALARY_BRACKETS.find((b) => b.slug === slug);
    if (bracket) {
      return {
        isOwner: false,
        module: 'clusters',
        clusterId: null,
        roleFamily: 'All',
        salarySlug: bracket.slug,
        intelligenceSlug: null,
        canonicalPath: `/salaries/${bracket.slug}`,
      };
    }
  }

  if (rawPath === '/cluster-map') {
    return {
      isOwner: false,
      module: 'clusters',
      clusterId: null,
      roleFamily: 'All',
      salarySlug: null,
      intelligenceSlug: null,
      canonicalPath: '/cluster-map',
    };
  }

  return {
    isOwner: false,
    module: 'clusters',
    clusterId: null,
    roleFamily: 'All',
    salarySlug: null,
    intelligenceSlug: null,
    canonicalPath: '/',
  };
}

function getRouteDocumentMeta(route: ParsedRoute): { title: string; description: string } {
  if (route.isOwner) {
    return {
      title: 'Owner Analytics | Boundry UK',
      description: 'Boundry UK internal pipeline and analytics console.',
    };
  }
  if (route.clusterId) {
    const cluster = UK_CLUSTERS.find((c) => c.id === route.clusterId);
    const name = cluster?.name ?? route.clusterId;
    return {
      title: `${name} Life Science Jobs | Boundry UK`,
      description: `Live UK life science job openings, anchor employers, and disclosed salaries in ${name}, tracked daily by Boundry UK.`,
    };
  }
  if (route.roleFamily !== 'All') {
    return {
      title: `${route.roleFamily} Jobs UK & Pay | Boundry UK`,
      description: `Live UK ${route.roleFamily} vacancies and graduate-to-senior salary benchmarks tracked by Boundry UK.`,
    };
  }
  if (route.salarySlug) {
    const bracket = SALARY_BRACKETS.find((b) => b.slug === route.salarySlug);
    const label = bracket?.label ?? 'UK Life Science Jobs by Salary';
    return {
      title: `${label} | Boundry UK`,
      description: `Live ${label.toLowerCase()} across UK biotech, pharma, and research hubs from Boundry UK.`,
    };
  }
  switch (route.module) {
    case 'forecast':
      return {
        title: 'UK Life Science Market Forecast 2026-2035 | Boundry UK',
        description:
          'UK biotech hiring index 2022-2035, P25-P75 salary benchmarks, and 2026-2035 skill projections by Boundry UK.',
      };
    case 'intelligence':
      return {
        title: 'Boundry Intelligence | Boundry UK',
        description:
          'Weekly UK life science blogs paired with one data visual on hiring, pay, and biotech clusters from Boundry UK.',
      };
    case 'scope':
      return {
        title: 'Scope, Method & Sources | Boundry UK',
        description:
          'Data scope, 75km cluster rules, API licensing, and live feed diagnostics for Boundry UK.',
      };
    case 'privacy':
      return {
        title: 'Privacy Policy & UK GDPR | Boundry UK',
        description:
          'Boundry UK Data Controller contact, newsletter storage, third-party API attribution, and consent settings.',
      };
    case 'clusters':
    default:
      return {
        title: 'Boundry UK — UK Life Science Job Cluster Map & Forecast',
        description:
          'Mapping the UK life sciences landscape: track where biotech, pharma, and medtech are hiring and growing across 16 UK clusters.',
      };
  }
}

export default function App() {
  const [route, setRoute] = useState<ParsedRoute>(parseAppRoute);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [vacancies, setVacancies] = useState<JobVacancy[]>(UK_JOB_VACANCIES);
  const [filteredJobs, setFilteredJobs] = useState<JobVacancy[]>(UK_JOB_VACANCIES);
  const [feeds, setFeeds] = useState<LiveFeedStatus[]>([]);
  const [apiUsage, setApiUsage] = useState<ApiUsageItem[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string>('');
  const [nextScheduledSyncAt, setNextScheduledSyncAt] = useState<string>('');
  const [forecastModel, setForecastModel] = useState<SyncedForecastModel | null>(null);
  const [, setConsentTick] = useState(0);
  const [consentBannerForced, setConsentBannerForced] = useState(false);
  const [subscriptionNotice, setSubscriptionNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const syncRoute = () => {
      setRoute(parseAppRoute());
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const confirmToken = params.get('confirm');
    const unsubToken = params.get('unsubscribe');
    const subRole = params.get('sub_role');
    const roleToken = params.get('rt');

    if (subRole && roleToken) {
      void setSubscriberRoleByToken(roleToken, subRole).then((res) => {
        setSubscriptionNotice(
          res.ok
            ? {
                type: 'success',
                text: `Saved your reader profile (${res.roleTag ?? subRole}) for the Boundry Weekly Brief.`,
              }
            : { type: 'error', text: res.error || 'Could not save subscriber role.' }
        );
      });
    } else if (confirmToken) {
      void confirmSubscriptionToken(confirmToken).then((res) => {
        setSubscriptionNotice(
          res.ok
            ? {
                type: 'success',
                text: 'Subscription confirmed for the Boundry Weekly Brief.',
              }
            : { type: 'error', text: res.error || 'Could not confirm subscription token.' }
        );
      });
    } else if (unsubToken) {
      void unsubscribeByToken(unsubToken).then((res) => {
        setSubscriptionNotice(
          res.ok
            ? {
                type: 'success',
                text: 'You have been unsubscribed from Boundry emails.',
              }
            : { type: 'error', text: res.error || 'Invalid unsubscribe link.' }
        );
      });
    }
  }, []);

  useEffect(() => {
    const meta = getRouteDocumentMeta(route);
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', meta.description);
    const canonEl = document.querySelector('link[rel="canonical"]');
    if (canonEl) canonEl.setAttribute('href', `https://boundry.space${route.canonicalPath}`);
  }, [route]);

  const loadLiveMarketData = async () => {
    const applySnapshot = (snap: SyncedMarketSnapshot) => {
      if (Array.isArray(snap.vacancies) && snap.vacancies.length > 0) {
        setVacancies(snap.vacancies);
      }
      if (Array.isArray(snap.feeds)) setFeeds(snap.feeds);
      if (Array.isArray(snap.apiUsage)) setApiUsage(snap.apiUsage);
      if (snap.lastSyncAt) setLastSyncAt(snap.lastSyncAt);
      if (snap.nextScheduledSyncAt) setNextScheduledSyncAt(snap.nextScheduledSyncAt);
    };

    try {
      const res = await fetch(`/api/market-data?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        applySnapshot((await res.json()) as SyncedMarketSnapshot);
        return;
      }
    } catch {
      // Fallback to static GitHub Pages snapshot below
    }

    try {
      const staticRes = await fetch(`/data/live-snapshot.json?t=${Date.now()}`, { cache: 'no-store' });
      if (staticRes.ok) {
        applySnapshot((await staticRes.json()) as SyncedMarketSnapshot);
      }
    } catch {
      // Built-in baseline dataset already loaded
    }
  };

  const loadLiveForecastData = async () => {
    try {
      const res = await fetch(`/api/forecast-data?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        setForecastModel((await res.json()) as SyncedForecastModel);
        return;
      }
    } catch {
      // Fallback to static GitHub Pages forecast below
    }

    try {
      const staticRes = await fetch(`/data/live-forecast.json?t=${Date.now()}`, { cache: 'no-store' });
      if (staticRes.ok) {
        setForecastModel((await staticRes.json()) as SyncedForecastModel);
      }
    } catch {
      // Built-in baseline forecast remains active
    }
  };

  useEffect(() => {
    void loadLiveMarketData();
    void loadLiveForecastData();
  }, []);

  useEffect(() => {
    if (!route.isOwner) {
      const aiTool = detectAiReferrer();
      if (aiTool) {
        trackEvent('ai_referral', aiTool, { path: route.canonicalPath });
      }
      trackEvent('page_view', route.canonicalPath);
    }
  }, [route.canonicalPath, route.isOwner]);

  const navigateTo = (path: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseAppRoute());
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRefreshSync = async (token: string) => {
    try {
      const res = await fetch('/api/sync/refresh', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const json = (await res.json()) as { snapshot?: SyncedMarketSnapshot };
        if (json.snapshot) {
          setVacancies(json.snapshot.vacancies);
          setFeeds(json.snapshot.feeds);
          if (Array.isArray(json.snapshot.apiUsage)) setApiUsage(json.snapshot.apiUsage);
          setLastSyncAt(json.snapshot.lastSyncAt);
          setNextScheduledSyncAt(json.snapshot.nextScheduledSyncAt);
        }
      }
    } catch {
      // Ignore in static Pages mode
    }
    await Promise.all([loadLiveMarketData(), loadLiveForecastData()]);
  };

  const focusWeeklyBrief = () => {
    setMobileMenuOpen(false);
    if (typeof document === 'undefined') return;
    const section = document.getElementById('weekly-brief');
    const input = document.getElementById('weekly-brief-email') as HTMLInputElement | null;
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (input) {
      setTimeout(() => input.focus(), 180);
    }
  };

  const handlePrimaryExport = () => {
    setMobileMenuOpen(false);
    if (route.module === 'clusters' || route.module === 'scope' || route.module === 'privacy') {
      trackEvent('csv_export', route.module);
      downloadCsv(
        'boundry-uk-life-science-vacancies.csv',
        [
          'ID',
          'Role Title',
          'Employer',
          'Cluster',
          'Role Family',
          'Sub-Sector',
          'Seniority',
          'Min Salary GBP',
          'Max Salary GBP',
          'Days Open',
          'Visa Sponsorship',
          'Source',
        ],
        filteredJobs.map((j) => [
          j.id,
          j.title,
          j.employer,
          j.clusterName,
          j.roleFamily,
          j.subSector,
          j.seniority,
          isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp) ? j.salaryMinGbp : null,
          isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp) ? j.salaryMaxGbp : null,
          j.daysOpen,
          j.visaSponsorship ? 'Yes' : 'No',
          j.postedSource,
        ])
      );
      return;
    }

    trackEvent('csv_export', 'forecast');
    const activeBenchmarks = forecastModel?.salaryBenchmarks ?? SALARY_BENCHMARKS_GBP;
    downloadCsv(
      'boundry-uk-life-science-salary-benchmarks.csv',
      [
        'Role Family',
        'Golden Triangle P25',
        'Golden Triangle Median',
        'Golden Triangle P75',
        'Regional Median',
        'YoY Change %',
      ],
      activeBenchmarks.map((s) => [
        s.roleFamily,
        s.gtP25,
        s.gtMedian,
        s.gtP75,
        s.regMedian,
        s.yoyChangePct,
      ])
    );
  };

  const mobileSubActive = useMemo(
    () => !route.isOwner && route.module === 'intelligence',
    [route.isOwner, route.module]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#1C1B18]">
      {/* Top Bar: Desktop keeps 3-zone layout centered on Cluster Map & Market Forecast; Mobile (< md) uses 2 tabs + menu */}
      <header className="sticky top-0 z-40 bg-white border-b border-[#E5E3DC]">
        <div className="hidden md:flex max-w-[1440px] mx-auto px-6 h-14 items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/');
            }}
            className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight text-[#1C1B18] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/aistudio/image0_c88c1611.png"
              alt="Boundry logo"
              className="w-8 h-8 object-contain shrink-0"
            />
            <span>Boundry</span>
          </a>

          <nav aria-label="Main navigation" className="flex items-center gap-6 overflow-x-auto">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const isActive = !route.isOwner && route.module === item.id;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigateTo(item.href);
                  }}
                  className={`py-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#1E40AF] text-[#1C1B18]'
                      : 'border-transparent text-[#57544D] hover:text-[#1C1B18]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={focusWeeklyBrief}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              Get Weekly Brief
            </button>
          </div>
        </div>

        {/* Mobile Header Only (< md): Cluster Map + Market Forecast + Menu */}
        <div className="flex md:hidden px-4 h-14 items-center justify-between gap-3 relative">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/');
            }}
            className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-[#1C1B18] whitespace-nowrap shrink-0"
          >
            <img
              src="/assets/aistudio/image0_c88c1611.png"
              alt="Boundry logo"
              className="w-7 h-7 object-contain shrink-0"
            />
            <span>Boundry</span>
          </a>

          <nav aria-label="Mobile navigation" className="flex items-center gap-4">
            <a
              href="/cluster-map"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/cluster-map');
              }}
              className={`py-1 text-xs font-medium border-b-2 whitespace-nowrap ${
                !route.isOwner && route.module === 'clusters'
                  ? 'border-[#1E40AF] text-[#1C1B18]'
                  : 'border-transparent text-[#57544D]'
              }`}
            >
              Cluster Map
            </a>
            <a
              href="/market-forecast"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/market-forecast');
              }}
              className={`py-1 text-xs font-medium border-b-2 whitespace-nowrap ${
                !route.isOwner && route.module === 'forecast'
                  ? 'border-[#1E40AF] text-[#1C1B18]'
                  : 'border-transparent text-[#57544D]'
              }`}
            >
              Market Forecast
            </a>
          </nav>

          <button
            type="button"
            aria-expanded={mobileMenuOpen}
            aria-label="Open more pages and CSV export"
            onClick={() => setMobileMenuOpen((open) => !open)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border shrink-0 cursor-pointer ${
              mobileSubActive
                ? 'border-[#1E40AF] text-[#1E40AF] bg-[#EFF6FF]'
                : 'border-[#D6D3CB] text-[#1C1B18] bg-white'
            }`}
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            <span>Menu</span>
          </button>

          {mobileMenuOpen && (
            <div className="absolute right-4 top-14 w-56 bg-white border border-[#E5E3DC] rounded-lg shadow-sm py-2 z-50">
              <a
                href="/intelligence"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/intelligence');
                }}
                className="block px-4 py-2 text-xs font-medium text-[#1C1B18] hover:bg-[#FAF9F6]"
              >
                Intelligence
              </a>
              <div className="my-1 border-t border-[#E5E3DC]" />
              <button
                type="button"
                onClick={handlePrimaryExport}
                className="w-full text-left px-4 py-2 text-xs font-medium text-[#1E40AF] hover:bg-[#FAF9F6] inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {!route.isOwner && (
          <NewsletterSignup
            onOpenPrivacy={() => navigateTo('/privacy')}
            totalVacancies={vacancies.length}
          />
        )}

        {subscriptionNotice && (
          <div
            className={`mb-6 px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-4 ${
              subscriptionNotice.type === 'success'
                ? 'bg-white border-[#BBF7D0] text-[#15803D]'
                : 'bg-white border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            <span>{subscriptionNotice.text}</span>
            <button
              type="button"
              onClick={() => setSubscriptionNotice(null)}
              className="text-[#57544D] hover:text-[#1C1B18] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <Suspense
          fallback={<div className="py-12 text-xs text-[#78756E]">Loading section...</div>}
        >
          {route.isOwner ? (
            <AnalyticsAndPipelineView
              feeds={feeds}
              apiUsage={apiUsage}
              lastSyncAt={lastSyncAt}
              nextScheduledSyncAt={nextScheduledSyncAt}
              forecastGeneratedAt={forecastModel?.generatedAt}
              onRefreshSync={handleRefreshSync}
              onReloadPublicData={async () => {
                await Promise.all([loadLiveMarketData(), loadLiveForecastData()]);
              }}
              onNavigateRoute={navigateTo}
              onExitHiddenView={() => navigateTo('/')}
            />
          ) : (
            <>
              {route.module === 'clusters' && (
                <ClusterMapView
                  vacancies={vacancies}
                  lastSyncAt={lastSyncAt}
                  initialClusterId={route.clusterId}
                  initialRoleFamily={route.roleFamily}
                  initialSalarySlug={route.salarySlug}
                  onFilteredJobsChange={setFilteredJobs}
                  onExportCsv={handlePrimaryExport}
                  onOpenPrivacy={() => navigateTo('/privacy')}
                  onOpenMethodology={() => navigateTo('/methodology')}
                  onNavigateRoute={navigateTo}
                />
              )}
              {route.module === 'forecast' && (
                <MarketForecastView
                  vacancies={vacancies}
                  lastSyncAt={lastSyncAt}
                  forecast={forecastModel}
                  onExportCsv={handlePrimaryExport}
                  onOpenMethodology={() => navigateTo('/methodology')}
                />
              )}
              {route.module === 'intelligence' && (
                <IntelligenceView
                  initialSlug={route.intelligenceSlug}
                  onNavigateRoute={navigateTo}
                />
              )}
              {route.module === 'scope' && (
                <TrackerGuideSection vacancies={vacancies} lastSyncAt={lastSyncAt} />
              )}
              {route.module === 'privacy' && (
                <PrivacyPolicyView
                  onBackToMap={() => navigateTo('/cluster-map')}
                  onOpenCookieBanner={() => setConsentBannerForced(true)}
                />
              )}
            </>
          )}
        </Suspense>
      </main>

      <footer className="border-t border-[#E5E3DC] bg-white pb-16 sm:pb-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs text-[#78756E]">
          <div className="space-y-0.5">
            <div className="text-[#1C1B18] font-medium">
              Boundry (United Kingdom) — Mapping where UK life sciences are hiring and growing.
            </div>
            <div>
              Data Controller &amp; takedowns:{' '}
              <a href="mailto:boundryhealth@gmail.com" className="text-[#1E40AF] underline">
                boundryhealth@gmail.com
              </a>{' '}
              · Postal contact available via email under UK GDPR Art. 13.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="/cluster-map"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/cluster-map');
              }}
              className="hover:text-[#1C1B18]"
            >
              Cluster Map
            </a>
            <a
              href="/market-forecast"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/market-forecast');
              }}
              className="hover:text-[#1C1B18]"
            >
              Market Forecast
            </a>
            <a
              href="/intelligence"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/intelligence');
              }}
              className="hover:text-[#1C1B18]"
            >
              Intelligence
            </a>
            <a
              href="/methodology"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/methodology');
              }}
              className="hover:text-[#1C1B18]"
            >
              Scope &amp; Method
            </a>
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/privacy');
              }}
              className="hover:text-[#1C1B18]"
            >
              Privacy &amp; UK GDPR
            </a>
            <button
              type="button"
              onClick={() => setConsentBannerForced(true)}
              className="hover:text-[#1C1B18] underline cursor-pointer"
            >
              Cookie settings
            </button>
          </div>
        </div>
      </footer>

      {!route.isOwner && (
        <ConsentBanner
          forceOpen={consentBannerForced}
          onClose={() => setConsentBannerForced(false)}
          onOpenPrivacy={() => navigateTo('/privacy')}
          onConsentChange={() => setConsentTick((n) => n + 1)}
        />
      )}
    </div>
  );
}
