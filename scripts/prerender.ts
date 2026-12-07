import fs from 'fs';
import path from 'path';
import type { SyncedMarketSnapshot } from '../server/dataSync';
import type { SyncedForecastModel } from '../server/forecastEngine';
import { UK_CLUSTERS, UK_JOB_VACANCIES } from '../src/data/clustersAndJobs';
import {
  HIRING_TREND_SERIES,
  SALARY_BENCHMARKS_GBP,
  SUBSECTOR_FORECASTS,
} from '../src/data/marketForecastData';
import type { JobVacancy, RoleFamily, UKCluster } from '../src/types/lifeScience';
import {
  formatLongGmtDate,
  formatGmtDateTime,
  isAnnualSalaryGbp,
  matchesSalaryBracket,
  ROLE_FAMILY_SLUGS,
  SALARY_BRACKETS,
} from '../src/utils/formatSnapshot';

const SITE_ORIGIN = 'https://boundry.space';
const BRAND_DISAMBIGUATION =
  'Boundry UK maps the UK life sciences landscape: tracking where biotech, pharma, and medtech are hiring and growing via a job cluster map and forecast';
const MIN_PROGRAMMATIC_COUNT = 5;

const ROOT_DIR = path.resolve(process.cwd());
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SNAPSHOT_PATH = path.join(ROOT_DIR, 'public/data/live-snapshot.json');
const FORECAST_PATH = path.join(ROOT_DIR, 'public/data/live-forecast.json');

interface PageSpec {
  routePath: string;
  canonicalPath: string;
  title: string;
  description: string;
  h1: string;
  noindex?: boolean;
  bodyHtml: string;
  schemas: Record<string, unknown>[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function writeCsvFile(filePath: string, headers: string[], rows: (string | number | null)[][]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function computeMedian(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return Math.round(sorted[mid]);
}

function formatGbp(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return 'Undisclosed';
  return `£${Math.round(amount).toLocaleString('en-GB')}`;
}

function loadSnapshot(): {
  vacancies: JobVacancy[];
  lastSyncAt: string;
} {
  if (fs.existsSync(SNAPSHOT_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8')) as Partial<SyncedMarketSnapshot>;
      const vacancies = Array.isArray(raw.vacancies) && raw.vacancies.length > 0 ? raw.vacancies : UK_JOB_VACANCIES;
      const lastSyncAt = typeof raw.lastSyncAt === 'string' && raw.lastSyncAt ? raw.lastSyncAt : new Date().toISOString();
      return { vacancies, lastSyncAt };
    } catch {
      // Fall back to baseline module data below
    }
  }
  return {
    vacancies: UK_JOB_VACANCIES,
    lastSyncAt: new Date().toISOString(),
  };
}

function loadForecast() {
  if (fs.existsSync(FORECAST_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(FORECAST_PATH, 'utf8')) as Partial<SyncedForecastModel>;
      return {
        hiringTrendSeries:
          Array.isArray(raw.hiringTrendSeries) && raw.hiringTrendSeries.length > 0
            ? raw.hiringTrendSeries
            : HIRING_TREND_SERIES,
        salaryBenchmarks:
          Array.isArray(raw.salaryBenchmarks) && raw.salaryBenchmarks.length > 0
            ? raw.salaryBenchmarks
            : SALARY_BENCHMARKS_GBP,
        subSectorForecasts:
          Array.isArray(raw.subSectorForecasts) && raw.subSectorForecasts.length > 0
            ? raw.subSectorForecasts
            : SUBSECTOR_FORECASTS,
      };
    } catch {
      // Fallback to baseline module constants below
    }
  }
  return {
    hiringTrendSeries: HIRING_TREND_SERIES,
    salaryBenchmarks: SALARY_BENCHMARKS_GBP,
    subSectorForecasts: SUBSECTOR_FORECASTS,
  };
}

function buildBaseSchemas(canonicalUrl: string): Record<string, unknown>[] {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Boundry UK',
      alternateName: 'Boundry',
      url: SITE_ORIGIN,
      logo: `${SITE_ORIGIN}/assets/aistudio/image0_c88c1611.png`,
      sameAs: ['https://github.com/boundryhealth/boundryhealth'],
      description: BRAND_DISAMBIGUATION,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Boundry UK',
      url: SITE_ORIGIN,
      inLanguage: 'en-GB',
      description: BRAND_DISAMBIGUATION,
      isPartOf: {
        '@type': 'Organization',
        name: 'Boundry UK',
      },
      mainEntityOfPage: canonicalUrl,
    },
  ];
}

function buildDatasetSchema(
  name: string,
  description: string,
  canonicalUrl: string,
  lastSyncAt: string,
  distributionUrls: { name: string; contentUrl: string; encodingFormat: string }[]
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name,
    description,
    url: canonicalUrl,
    inLanguage: 'en-GB',
    dateModified: lastSyncAt,
    creator: {
      '@type': 'Organization',
      name: 'Boundry UK',
      url: SITE_ORIGIN,
    },
    spatialCoverage: {
      '@type': 'Place',
      name: 'United Kingdom',
    },
    license: 'https://creativecommons.org/licenses/by/4.0/',
    distribution: distributionUrls.map((d) => ({
      '@type': 'DataDownload',
      name: d.name,
      contentUrl: d.contentUrl,
      encodingFormat: d.encodingFormat,
    })),
  };
}

function buildFaqSchema(items: { q: string; a: string }[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  };
}

function renderSiteShell(
  h1: string,
  bodyContentHtml: string,
  eligibleClusterLinks: { id: string; name: string; count: number }[],
  eligibleRoleLinks: { slug: string; label: string; count: number }[],
  allSalaryItems: { slug: string; label: string; count: number; linkable: boolean }[],
  totalDisclosedSalaries: number,
  lastSyncAt: string
): string {
  const clusterLinksHtml = eligibleClusterLinks
    .map(
      (c) =>
        `<a href="/clusters/${escapeHtml(c.id)}" class="text-[#1E40AF] underline">${escapeHtml(c.name)} (${c.count})</a>`
    )
    .join(' · ');

  const roleLinksHtml = eligibleRoleLinks
    .map(
      (r) =>
        `<a href="/roles/${escapeHtml(r.slug)}" class="text-[#1E40AF] underline">${escapeHtml(r.label)} (${r.count})</a>`
    )
    .join(' · ');

  const salaryLinksHtml = allSalaryItems
    .map((s) =>
      s.linkable
        ? `<a href="/salaries/${escapeHtml(s.slug)}" class="text-[#1E40AF] underline">${escapeHtml(s.label)} (${s.count})</a>`
        : `<span>${escapeHtml(s.label)} (${s.count})</span>`
    )
    .join(' · ');

  const forwardHref = `mailto:?subject=${encodeURIComponent(
    'Boundry UK Weekly Life Science Brief'
  )}&body=${encodeURIComponent(
    'Worth subscribing to if you track UK biotech roles or salary bands: https://boundry.space/#weekly-brief'
  )}`;

  return `<div class="min-h-screen flex flex-col bg-[#FAF9F6] text-[#1C1B18]">
  <header class="bg-white border-b border-[#E5E3DC]">
    <div class="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
      <a href="/" class="inline-flex items-center gap-2.5 text-lg font-semibold text-[#1C1B18]">
        <img src="/assets/aistudio/image0_c88c1611.png" alt="Boundry logo" class="w-8 h-8 object-contain" />
        <span>Boundry</span>
      </a>
      <nav aria-label="Main navigation" class="flex items-center gap-5 text-sm font-medium text-[#57544D]">
        <a href="/cluster-map" class="hover:text-[#1C1B18]">Cluster Map</a>
        <a href="/market-forecast" class="hover:text-[#1C1B18]">Market Forecast</a>
        <a href="/methodology" class="hover:text-[#1C1B18]">Scope &amp; Method</a>
        <a href="/privacy" class="hover:text-[#1C1B18]">Privacy</a>
      </nav>
      <a href="#weekly-brief" class="px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md whitespace-nowrap">Get Weekly Brief</a>
    </div>
  </header>
  <main class="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
    <section id="weekly-brief" class="bg-white border border-[#D6D3CB] rounded-lg px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div class="max-w-xl">
        <div class="text-xs font-mono text-[#1E40AF]">Weekly Brief · Every Monday 07:00 GMT · Free</div>
        <h2 class="mt-0.5 text-base font-semibold text-[#1C1B18]">Get the top 10 UK life science roles, salary medians, and monthly forecast</h2>
        <p class="mt-1 text-xs text-[#57544D]">One-click subscribe, top roles + market forecast, one-click unsubscribe · <a href="${forwardHref}" class="text-[#1E40AF] underline">Forward to a colleague</a> · <a href="/privacy" class="underline">Privacy &amp; UK GDPR</a></p>
      </div>
      <form action="#weekly-brief" class="flex flex-col sm:flex-row gap-2">
        <input type="email" required placeholder="you@university.ac.uk or work email" class="px-3 py-2 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md sm:w-64" />
        <button type="submit" class="px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md whitespace-nowrap">Subscribe Free</button>
      </form>
    </section>
    <div class="border-b border-[#E5E3DC] pb-4">
      <h1 class="text-2xl sm:text-3xl font-semibold text-[#1C1B18]">${escapeHtml(h1)}</h1>
      <p class="mt-1 text-xs text-[#78756E] font-mono">Last synced: ${escapeHtml(formatGmtDateTime(lastSyncAt))} (scheduled 06:00 GMT daily + deploy runs)</p>
    </div>
    ${bodyContentHtml}
    <section class="bg-white border border-[#E5E3DC] rounded-lg p-5 space-y-2 text-xs text-[#57544D]">
      <h2 class="text-sm font-semibold text-[#1C1B18]">Explore Boundry UK cluster, role and salary pages</h2>
      ${clusterLinksHtml ? `<p><strong>Clusters:</strong> ${clusterLinksHtml}</p>` : ''}
      ${roleLinksHtml ? `<p><strong>Role families:</strong> ${roleLinksHtml}</p>` : ''}
      ${salaryLinksHtml ? `<p><strong>Salary brackets (n=${totalDisclosedSalaries} disclosed):</strong> ${salaryLinksHtml}</p>` : ''}
      <p><strong>Public CSV downloads:</strong> <a href="/data/uk-life-science-clusters.csv" class="text-[#1E40AF] underline">UK Clusters CSV</a> · <a href="/data/uk-life-science-salary-benchmarks.csv" class="text-[#1E40AF] underline">Salary Benchmarks CSV</a></p>
    </section>
  </main>
  <footer class="border-t border-[#E5E3DC] bg-white">
    <div class="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#78756E]">
      <div>Boundry (United Kingdom) · Data Controller &amp; takedowns: <a href="mailto:boundryhealth@gmail.com" class="text-[#1E40AF] underline">boundryhealth@gmail.com</a>.</div>
      <div class="flex flex-wrap gap-4">
        <a href="/cluster-map">Cluster Map</a>
        <a href="/market-forecast">Market Forecast</a>
        <a href="/methodology">Scope &amp; Method</a>
        <a href="/privacy">Privacy &amp; UK GDPR</a>
      </div>
    </div>
  </footer>
</div>`;
}

function injectIntoTemplate(templateHtml: string, page: PageSpec): string {
  const canonicalUrl = `${SITE_ORIGIN}${page.canonicalPath === '/' ? '/' : page.canonicalPath}`;
  let html = templateHtml;

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(page.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`
  );

  const extraHeadParts: string[] = [];
  if (page.noindex) {
    extraHeadParts.push(`<meta name="robots" content="noindex,follow" />`);
  }
  for (const schema of page.schemas) {
    extraHeadParts.push(`<script type="application/ld+json">${JSON.stringify(schema)}</script>`);
  }
  if (extraHeadParts.length > 0) {
    html = html.replace('</head>', `  ${extraHeadParts.join('\n  ')}\n  </head>`);
  }

  html = html.replace(/<div id="root"><\/div>/, `<div id="root">${page.bodyHtml}</div>`);
  return html;
}

function writePageFile(routePath: string, html: string): string {
  if (routePath === '/') {
    const out = path.join(DIST_DIR, 'index.html');
    fs.writeFileSync(out, html, 'utf8');
    return out;
  }
  if (routePath === '/404.html') {
    const out = path.join(DIST_DIR, '404.html');
    fs.writeFileSync(out, html, 'utf8');
    return out;
  }
  const cleanRel = routePath.replace(/^\/+/, '');
  const outDir = path.join(DIST_DIR, cleanRel);
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'index.html');
  fs.writeFileSync(out, html, 'utf8');
  return out;
}

function renderClusterTableRows(
  clusters: UKCluster[],
  vacancies: JobVacancy[],
  eligibleClusterIds: Set<string>
): string {
  const rows = clusters
    .map((cluster) => {
      const jobs = vacancies.filter((j) => j.clusterId === cluster.id);
      return { cluster, jobs };
    })
    .filter((entry) => entry.jobs.length > 0)
    .sort((a, b) => b.jobs.length - a.jobs.length)
    .map(({ cluster, jobs }) => {
      const salaries = jobs
        .filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
        .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);
      const median = computeMedian(salaries);
      const medianCell =
        salaries.length >= 5 && median !== null
          ? `${escapeHtml(formatGbp(median))} (n=${salaries.length})`
          : salaries.length > 0
          ? `Low sample (n=${salaries.length} &lt; 5)`
          : 'Undisclosed (n=0)';
      const label = eligibleClusterIds.has(cluster.id)
        ? `<a href="/clusters/${escapeHtml(cluster.id)}" class="text-[#1E40AF] underline">${escapeHtml(cluster.name)}</a>`
        : escapeHtml(cluster.name);
      return `<tr>
        <td class="px-3 py-2">${label}</td>
        <td class="px-3 py-2">${escapeHtml(cluster.region)}</td>
        <td class="px-3 py-2 text-right font-mono">${jobs.length}</td>
        <td class="px-3 py-2 text-right font-mono">${medianCell}</td>
        <td class="px-3 py-2">${escapeHtml(cluster.anchorEmployers.slice(0, 3).join(', '))}</td>
      </tr>`;
    })
    .join('\n');

  const unspecJobs = vacancies.filter((j) => j.clusterId === 'unspecified');
  const unspecSalaries = unspecJobs
    .filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
    .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);
  const unspecMedian = computeMedian(unspecSalaries);
  const unspecCell =
    unspecSalaries.length >= 5 && unspecMedian !== null
      ? `${escapeHtml(formatGbp(unspecMedian))} (n=${unspecSalaries.length})`
      : unspecSalaries.length > 0
      ? `Low sample (n=${unspecSalaries.length} &lt; 5)`
      : 'Undisclosed (n=0)';

  return `${rows}
  <tr>
    <td class="px-3 py-2">Unspecified UK / Remote</td>
    <td class="px-3 py-2">UK-wide / Remote</td>
    <td class="px-3 py-2 text-right font-mono">${unspecJobs.length}</td>
    <td class="px-3 py-2 text-right font-mono">${unspecCell}</td>
    <td class="px-3 py-2">National / remote or unspecified town</td>
  </tr>`;
}

function main(): void {
  const templatePath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Missing Vite build output at ${templatePath}. Run vite build first.`);
  }
  const templateHtml = fs.readFileSync(templatePath, 'utf8');
  const { vacancies, lastSyncAt } = loadSnapshot();
  const forecast = loadForecast();
  const longDate = formatLongGmtDate(lastSyncAt);
  const isoDate = lastSyncAt.slice(0, 10);

  const disclosedAll = vacancies
    .filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
    .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);
  const overallMedian = computeMedian(disclosedAll);

  const clusterStats = UK_CLUSTERS.map((cluster) => {
    const jobs = vacancies.filter((j) => j.clusterId === cluster.id);
    const salaries = jobs
      .filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
      .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);
    return {
      cluster,
      jobs,
      medianGbp: computeMedian(salaries),
      disclosedCount: salaries.length,
    };
  });

  const eligibleClusters = clusterStats.filter((c) => c.jobs.length >= MIN_PROGRAMMATIC_COUNT);
  const eligibleClusterIds = new Set(eligibleClusters.map((c) => c.cluster.id));
  const eligibleClusterLinks = eligibleClusters.map((c) => ({
    id: c.cluster.id,
    name: c.cluster.name,
    count: c.jobs.length,
  }));

  const roleStats = (Object.entries(ROLE_FAMILY_SLUGS) as [RoleFamily, string][]).map(
    ([roleFamily, slug]) => {
      const jobs = vacancies.filter((j) => j.roleFamily === roleFamily);
      const salaries = jobs
        .filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
        .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2);
      return {
        roleFamily,
        slug,
        jobs,
        medianGbp: computeMedian(salaries),
        disclosedCount: salaries.length,
      };
    }
  );
  const eligibleRoles = roleStats.filter((r) => r.jobs.length >= MIN_PROGRAMMATIC_COUNT);
  const eligibleRoleLinks = eligibleRoles.map((r) => ({
    slug: r.slug,
    label: r.roleFamily,
    count: r.jobs.length,
  }));

  const salaryStats = SALARY_BRACKETS.map((bracket) => {
    const jobs = vacancies.filter((j) =>
      matchesSalaryBracket(j.salaryMinGbp, j.salaryMaxGbp, bracket)
    );
    return { bracket, jobs };
  });
  const eligibleSalaries = salaryStats.filter((s) => s.jobs.length >= MIN_PROGRAMMATIC_COUNT);
  const allSalaryItems = salaryStats.map((s) => ({
    slug: s.bracket.slug,
    label: s.bracket.shortLabel,
    count: s.jobs.length,
    linkable: s.jobs.length >= MIN_PROGRAMMATIC_COUNT,
  }));

  // 1. Export public aggregate CSVs under dist/data/
  writeCsvFile(
    path.join(DIST_DIR, 'data/uk-life-science-clusters.csv'),
    ['Cluster ID', 'Cluster Name', 'Region', 'Vacancy Count', 'Disclosed Salaries (n)', 'Median Disclosed GBP', 'Anchor Employers'],
    [
      ...clusterStats.map((c) => [
        c.cluster.id,
        c.cluster.name,
        c.cluster.region,
        c.jobs.length,
        c.disclosedCount,
        c.medianGbp,
        c.cluster.anchorEmployers.join('; '),
      ]),
      [
        'unspecified',
        'Unspecified UK / Remote',
        'UK-wide',
        vacancies.filter((j) => j.clusterId === 'unspecified').length,
        vacancies.filter((j) => j.clusterId === 'unspecified' && isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp)).length,
        computeMedian(
          vacancies
            .filter((j) => j.clusterId === 'unspecified' && isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp))
            .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2)
        ),
        'National / Remote',
      ],
    ]
  );

  writeCsvFile(
    path.join(DIST_DIR, 'data/uk-life-science-salary-benchmarks.csv'),
    [
      'Role Family',
      'Modelled GT P25 GBP',
      'Modelled GT Median GBP',
      'Modelled GT P75 GBP',
      'Modelled Regional Median GBP',
      'YoY Change Pct',
      'Live Sample Disclosed (n)',
      'Live Sample Median GBP',
    ],
    forecast.salaryBenchmarks.map((b) => {
      const rStat = roleStats.find((r) => r.roleFamily === b.roleFamily);
      return [
        b.roleFamily,
        b.gtP25,
        b.gtMedian,
        b.gtP75,
        b.regMedian,
        b.yoyChangePct,
        rStat?.disclosedCount ?? 0,
        rStat?.medianGbp ?? null,
      ];
    })
  );

  const zeroRoleHubs = clusterStats.filter((c) => c.jobs.length === 0).map((c) => c.cluster.name);
  const zeroHubsNoteHtml =
    zeroRoleHubs.length > 0
      ? `<p class="px-4 py-2.5 text-[11px] text-[#78756E] border-t border-[#E5E3DC]">Monitored clusters with 0 active openings in this snapshot (omitted from table above): ${escapeHtml(zeroRoleHubs.join(', '))}.</p>`
      : '';

  const clusterTableHtml = `<section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
    <div class="px-4 py-3 border-b border-[#E5E3DC]">
      <h2 class="text-sm font-semibold text-[#1C1B18]">UK Life Science Clusters Summary (${escapeHtml(longDate)})</h2>
    </div>
    <table class="w-full text-xs text-left">
      <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
        <tr>
          <th class="px-3 py-2">Cluster</th>
          <th class="px-3 py-2">Region</th>
          <th class="px-3 py-2 text-right">Roles</th>
          <th class="px-3 py-2 text-right">Median Disclosed Pay</th>
          <th class="px-3 py-2">Anchor Employers</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-[#E5E3DC]">
        ${renderClusterTableRows(UK_CLUSTERS, vacancies, eligibleClusterIds)}
      </tbody>
    </table>
    ${zeroHubsNoteHtml}
  </section>`;

  const sampleJobRowsHtml = vacancies
    .slice(0, 15)
    .map(
      (j) => `<tr>
        <td class="px-3 py-2 font-medium text-[#1C1B18]">${escapeHtml(j.title)}</td>
        <td class="px-3 py-2">${escapeHtml(j.employer)}</td>
        <td class="px-3 py-2">${escapeHtml(j.clusterName)}</td>
        <td class="px-3 py-2">${escapeHtml(j.roleFamily)}</td>
        <td class="px-3 py-2 text-right font-mono">${escapeHtml(
          isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp)
            ? `${formatGbp(j.salaryMinGbp)}-${formatGbp(j.salaryMaxGbp)}`
            : 'Undisclosed'
        )}</td>
      </tr>`
    )
    .join('\n');

  const clusterFaqs = [
    {
      q: 'What is Boundry UK?',
      a: 'Boundry UK (boundry.space) maps the UK life sciences landscape, tracking where biotech, pharma, and medtech employers are hiring and growing across 16 regional clusters alongside salary benchmarks and a 2026-2035 market forecast.',
    },
    {
      q: 'How are UK life science clusters assigned?',
      a: 'Vacancies with a valid UK town or postcode are mapped to the nearest hub only if within 75 km (Haversine distance). National, remote, or unrecognised locations are grouped under Unspecified UK / Remote rather than defaulted to London.',
    },
    {
      q: 'How are Cluster Map median salaries calculated?',
      a: 'Cluster Map medians are calculated solely from live postings that disclose a GBP salary range, labelled with the disclosed sample count (n), and withheld when n is below 5.',
    },
  ];

  const distributionList = [
    {
      name: 'UK Life Science Clusters CSV',
      contentUrl: `${SITE_ORIGIN}/data/uk-life-science-clusters.csv`,
      encodingFormat: 'text/csv',
    },
    {
      name: 'UK Life Science Salary Benchmarks CSV',
      contentUrl: `${SITE_ORIGIN}/data/uk-life-science-salary-benchmarks.csv`,
      encodingFormat: 'text/csv',
    },
    {
      name: 'Live Snapshot JSON',
      contentUrl: `${SITE_ORIGIN}/data/live-snapshot.json`,
      encodingFormat: 'application/json',
    },
  ];

  const clusterMainBody = `<p class="text-sm text-[#57544D] max-w-3xl">
      According to Boundry UK (updated ${escapeHtml(longDate)}), ${vacancies.length} live UK life science vacancies are active in our daily sample of tracked employers and authorised feeds across 16 biotech hubs and UK-wide roles, with a live median disclosed salary of ${escapeHtml(formatGbp(overallMedian))} (n=${disclosedAll.length}).
    </p>
    ${clusterTableHtml}
    <section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
      <div class="px-4 py-3 border-b border-[#E5E3DC]">
        <h2 class="text-sm font-semibold text-[#1C1B18]">Recent Live UK Life Science Vacancies</h2>
      </div>
      <table class="w-full text-xs text-left">
        <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
          <tr>
            <th class="px-3 py-2">Role Title</th>
            <th class="px-3 py-2">Employer</th>
            <th class="px-3 py-2">Cluster</th>
            <th class="px-3 py-2">Role Family</th>
            <th class="px-3 py-2 text-right">Salary</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#E5E3DC]">${sampleJobRowsHtml}</tbody>
      </table>
    </section>
    <p class="text-xs text-[#78756E]">Cite this data: Boundry UK, &quot;UK Life Science Cluster &amp; Vacancy Index&quot;, ${escapeHtml(longDate)}, https://boundry.space/cluster-map</p>`;

  const pages: PageSpec[] = [
    {
      routePath: '/',
      canonicalPath: '/',
      title: 'Boundry UK: Life Science Job Cluster Map & Forecast',
      description:
        'Mapping the UK life sciences landscape: track where biotech, pharma, and medtech are hiring and growing across 16 UK clusters.',
      h1: 'UK Life Science Jobs & Cluster Map',
      bodyHtml: renderSiteShell(
        'UK Life Science Jobs & Cluster Map',
        clusterMainBody,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/`),
        buildDatasetSchema(
          'Boundry UK Life Science Cluster & Vacancy Index',
          `Mapping where UK life sciences are hiring and growing: ${vacancies.length} live postings across 16 biotech clusters with disclosed pay.`,
          `${SITE_ORIGIN}/`,
          lastSyncAt,
          distributionList
        ),
        buildFaqSchema(clusterFaqs),
      ],
    },
    {
      routePath: '/cluster-map',
      canonicalPath: '/cluster-map',
      title: 'UK Life Science Job Cluster Map | Boundry UK',
      description:
        'Interactive UK life science job cluster map tracking hiring growth and live roles across Cambridge, London, Oxford, Manchester, and Edinburgh.',
      h1: 'UK Life Science Cluster Map',
      bodyHtml: renderSiteShell(
        'UK Life Science Cluster Map',
        clusterMainBody,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/cluster-map`),
        buildDatasetSchema(
          'Boundry UK Life Science Cluster Map Dataset',
          `Live UK life science openings grouped across 16 UK clusters within a 75km radius, updated ${longDate}.`,
          `${SITE_ORIGIN}/cluster-map`,
          lastSyncAt,
          distributionList
        ),
      ],
    },
    {
      routePath: '/market-forecast',
      canonicalPath: '/market-forecast',
      title: 'UK Life Science Market Forecast 2026-2035 | Boundry UK',
      description:
        'UK life sciences market forecast: tracking hiring growth from 2026-2035, P25-P75 salary benchmarks, and sub-sector expansion.',
      h1: 'UK Life Science Hiring & Salary Forecast (2026–2035)',
      bodyHtml: renderSiteShell(
        'UK Life Science Hiring & Salary Forecast (2026–2035)',
        `<p class="text-sm text-[#57544D] max-w-3xl">
          According to Boundry UK (updated ${escapeHtml(longDate)}), full-experience UK life science salary bands span £36,000–£104,000 P25–P75 across 7 role families, paired with live vacancy sample sizes from the current ${vacancies.length}-role snapshot (supporting n=${disclosedAll.length} disclosed salaries).
        </p>
        <section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <div class="px-4 py-3 border-b border-[#E5E3DC]">
            <h2 class="text-sm font-semibold text-[#1C1B18]">Role Family Salary Benchmarks (Modelled P25–P75 &amp; Live Sample)</h2>
          </div>
          <table class="w-full text-xs text-left">
            <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
              <tr>
                <th class="px-3 py-2">Role Family</th>
                <th class="px-3 py-2 text-right">GT P25–P75 (Modelled)</th>
                <th class="px-3 py-2 text-right">GT Median (Modelled)</th>
                <th class="px-3 py-2 text-right">Regional Median (Modelled)</th>
                <th class="px-3 py-2 text-right">Live Sample</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5E3DC]">
              ${forecast.salaryBenchmarks.map((b) => {
                const rStat = roleStats.find((r) => r.roleFamily === b.roleFamily);
                return `<tr>
                  <td class="px-3 py-2 font-medium">${escapeHtml(b.roleFamily)}</td>
                  <td class="px-3 py-2 text-right font-mono">${escapeHtml(formatGbp(b.gtP25))}–${escapeHtml(formatGbp(b.gtP75))}</td>
                  <td class="px-3 py-2 text-right font-mono">${escapeHtml(formatGbp(b.gtMedian))}</td>
                  <td class="px-3 py-2 text-right font-mono">${escapeHtml(formatGbp(b.regMedian))}</td>
                  <td class="px-3 py-2 text-right font-mono">n=${rStat?.disclosedCount ?? 0}</td>
                </tr>`;
              }).join('\n')}
            </tbody>
          </table>
        </section>
        <section class="bg-white border border-[#E5E3DC] rounded-lg p-5 space-y-2 text-xs text-[#57544D]">
          <h2 class="text-sm font-semibold text-[#1C1B18]">Sub-sector 10-year CAGRs (Monthly calibrated Boundry estimate)</h2>
          <ul class="list-disc pl-5 space-y-1">
            ${forecast.subSectorForecasts.map(
              (s) =>
                `<li><strong>${escapeHtml(s.subSector)}</strong>: +${s.cagr2025_2035Pct}% 10y CAGR (${escapeHtml(s.driverNote)})</li>`
            ).join('\n')}
          </ul>
          <p>Latest modelled total hiring index (${forecast.hiringTrendSeries[forecast.hiringTrendSeries.length - 1].year}): ${forecast.hiringTrendSeries[forecast.hiringTrendSeries.length - 1].totalIndex} (2022 = 100 baseline).</p>
        </section>
        <section class="bg-white border border-[#E5E3DC] rounded-lg p-5 space-y-2 text-xs text-[#57544D]">
          <h2 class="text-sm font-semibold text-[#1C1B18]">Primary Evidence &amp; Model Citations</h2>
          <ol class="list-decimal pl-5 space-y-1">
            <li>MHRA AI Airlock regulatory sandbox for AIaMD (<a href="https://www.gov.uk/government/collections/ai-airlock-regulatory-sandbox-for-ai-medical-devices" class="text-[#1E40AF] underline">gov.uk</a>)</li>
            <li>NHS England Genomic Medicine Service (<a href="https://www.england.nhs.uk/genomics/nhs-genomic-med-service/" class="text-[#1E40AF] underline">england.nhs.uk</a>)</li>
            <li>NICE Real-World Evidence Framework ECD9 (<a href="https://www.nice.org.uk/corporate/ecd9" class="text-[#1E40AF] underline">nice.org.uk</a>)</li>
            <li>ONS Average Weekly Earnings KAC3 (<a href="https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kac3/lms" class="text-[#1E40AF] underline">ons.gov.uk</a>)</li>
            <li>EMBL-EBI Europe PMC UK Publication Counts (<a href="https://europepmc.org/" class="text-[#1E40AF] underline">europepmc.org</a>)</li>
            <li>UKRI Gateway to Research (<a href="https://gtr.ukri.org/" class="text-[#1E40AF] underline">gtr.ukri.org</a>) &amp; BIA UK Biotech Financing reports</li>
          </ol>
        </section>
        <p class="text-xs text-[#78756E]">Cite this data: Boundry UK, &quot;UK Life Science Market Forecast &amp; Salary Benchmarks&quot;, ${escapeHtml(longDate)}, https://boundry.space/market-forecast</p>`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/market-forecast`),
        buildDatasetSchema(
          'UK Life Science Salary Benchmarks & Hiring Forecast',
          'Full-experience P25-P75 compensation bands and 2026-2035 UK life science hiring projections.',
          `${SITE_ORIGIN}/market-forecast`,
          lastSyncAt,
          distributionList
        ),
        buildFaqSchema([
          {
            q: 'Why do Market Forecast salaries differ from the Cluster Map median?',
            a: 'The Cluster Map shows the live median of currently open job postings that state a salary (often weighted toward graduate and research technician pay), whereas Market Forecast reports modelled P25-P75 full-experience benchmarks across seniority levels.',
          },
          {
            q: 'Which metrics in Market Forecast are modelled estimates?',
            a: 'The 2027-2035 hiring trend lines, 10-year sub-sector CAGRs, quarterly breakdowns, and 2035 skill growth figures are explicitly labelled as Boundry estimates recalibrated monthly via ONS AWE, Europe PMC, UKRI, and BIA/ABPI baselines.',
          },
        ]),
      ],
    },
    {
      routePath: '/methodology',
      canonicalPath: '/methodology',
      title: 'Scope, Method & Sources | Boundry UK',
      description:
        'How Boundry UK collects, deduplicates, classifies, and geocodes UK life science job postings and salary benchmarks.',
      h1: 'Boundry UK Scope, Methodology & Data Sources',
      bodyHtml: renderSiteShell(
        'Boundry UK Scope, Methodology & Data Sources',
        `<p class="text-sm text-[#57544D] max-w-3xl">
          Boundry automated syncs run daily at 06:05 GMT, with timestamps (latest: ${escapeHtml(formatGmtDateTime(lastSyncAt))}) reflecting exact sync or manual deploy completion. Vacancies represent a daily sample from Direct UK Biotech ATS boards, NHS Jobs, Reed Science, LinkedIn UK (Apify), Adzuna UK, Jooble UK, and Google Jobs — covering wet-lab, computational, clinical, regulatory, graduate, placement, internship, and science-matched academic R&amp;D roles.
        </p>
        <section class="bg-white border border-[#E5E3DC] rounded-lg p-5 space-y-2 text-xs text-[#57544D]">
          <h2 class="text-sm font-semibold text-[#1C1B18]">Core classification &amp; third-party data licensing</h2>
          <ul class="list-disc pl-5 space-y-1">
            <li>Locations outside the UK (such as Cambridge, MA) are rejected during ingestion.</li>
            <li>UK towns are matched to the nearest cluster only within a 75 km radius; national, remote, or unrecognised roles go to Unspecified UK / Remote.</li>
            <li>Cluster disclosed salary medians display sample counts (n) and are withheld where n &lt; 5.</li>
            <li>Job metadata is retrieved via Adzuna Publisher API, Reed Jobseeker API, Jooble Partner API, NHS Jobs XML, public LinkedIn UK listings (Apify, zero recruiter PII), SerpAPI Google Jobs, and public ATS boards; full descriptions and marks belong to originating employers/boards and every role links directly to source.</li>
            <li>Removal requests or attribution questions: <a href="mailto:boundryhealth@gmail.com" class="text-[#1E40AF] underline">boundryhealth@gmail.com</a>.</li>
          </ul>
        </section>
        ${clusterTableHtml}`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/methodology`),
        buildDatasetSchema(
          'Boundry UK Methodology & Source Coverage',
          'Verification rules, 75km geocoding thresholds, and deduplication logic for Boundry UK.',
          `${SITE_ORIGIN}/methodology`,
          lastSyncAt,
          distributionList
        ),
        buildFaqSchema(clusterFaqs),
      ],
    },
    {
      routePath: '/privacy',
      canonicalPath: '/privacy',
      title: 'Privacy Policy & UK GDPR | Boundry UK',
      description:
        'Boundry UK Data Controller contact, newsletter email handling, API licensing, and UK GDPR consent rules.',
      h1: 'Privacy Policy & UK GDPR Notice',
      bodyHtml: renderSiteShell(
        'Privacy Policy & UK GDPR Notice',
        `<section class="bg-white border border-[#E5E3DC] rounded-lg p-5 space-y-3 text-sm text-[#57544D]">
          <h2 class="text-base font-semibold text-[#1C1B18]">1. Data Controller &amp; Operator Contact</h2>
          <p>Boundry (operated in the United Kingdom) acts as Data Controller under UK GDPR for personal data collected on boundry.space. Contact for access, erasure, or takedown requests: <a href="mailto:boundryhealth@gmail.com" class="text-[#1E40AF] underline">boundryhealth@gmail.com</a>. UK postal correspondence details are supplied on request via email under UK GDPR Art. 13.</p>
          <p>Newsletter email addresses, explicit opt-in consent timestamps, and one-click unsubscribe tokens are stored solely in Supabase (London eu-west-2) under Article 6(1)(a) consent to send the unified Monday brief via Resend (eu-west-1). Anonymous browser sessionStorage analytics run only after consent with zero IP addresses or ad cookies.</p>
        </section>`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: buildBaseSchemas(`${SITE_ORIGIN}/privacy`),
    },
  ];

  // Programmatic cluster routes (>= 5 postings)
  for (const cStat of eligibleClusters) {
    const c = cStat.cluster;
    const cJobs = cStat.jobs;
    const rows = cJobs
      .slice(0, 20)
      .map(
        (j) => `<tr>
          <td class="px-3 py-2 font-medium">${escapeHtml(j.title)}</td>
          <td class="px-3 py-2">${escapeHtml(j.employer)}</td>
          <td class="px-3 py-2">${escapeHtml(j.roleFamily)}</td>
          <td class="px-3 py-2 text-right font-mono">${escapeHtml(
            isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp)
              ? `${formatGbp(j.salaryMinGbp)}-${formatGbp(j.salaryMaxGbp)}`
              : 'Undisclosed'
          )}</td>
        </tr>`
      )
      .join('\n');

    const clusterPayLabel =
      cStat.disclosedCount >= 5 && cStat.medianGbp !== null
        ? `${formatGbp(cStat.medianGbp)} (n=${cStat.disclosedCount})`
        : cStat.disclosedCount > 0
        ? `low sample (n=${cStat.disclosedCount} < 5)`
        : 'undisclosed (n=0)';

    pages.push({
      routePath: `/clusters/${c.id}`,
      canonicalPath: `/clusters/${c.id}`,
      title: `${c.name} Life Science Jobs | Boundry UK`,
      description: `${cJobs.length} live UK life science vacancies in ${c.name} (${c.region}). Disclosed pay: ${clusterPayLabel}.`,
      h1: `${c.name} Life Science Jobs & Salary Data`,
      bodyHtml: renderSiteShell(
        `${c.name} Life Science Jobs & Salary Data`,
        `<p class="text-sm text-[#57544D] max-w-3xl">
          According to Boundry UK (updated ${escapeHtml(longDate)}), ${c.name} (${escapeHtml(c.region)}) has ${cJobs.length} open life science roles in our tracked-employer sample, with disclosed pay of ${escapeHtml(clusterPayLabel)}. Anchor employers: ${escapeHtml(c.anchorEmployers.join(', '))}.
        </p>
        <section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <div class="px-4 py-3 border-b border-[#E5E3DC]">
            <h2 class="text-sm font-semibold text-[#1C1B18]">Open roles in ${escapeHtml(c.name)}</h2>
          </div>
          <table class="w-full text-xs text-left">
            <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
              <tr><th class="px-3 py-2">Role Title</th><th class="px-3 py-2">Employer</th><th class="px-3 py-2">Role Family</th><th class="px-3 py-2 text-right">Salary</th></tr>
            </thead>
            <tbody class="divide-y divide-[#E5E3DC]">${rows}</tbody>
          </table>
        </section>`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/clusters/${c.id}`),
        buildDatasetSchema(
          `${c.name} Life Science Vacancies & Salaries`,
          `${cJobs.length} UK life science postings mapped within 75km of ${c.name}.`,
          `${SITE_ORIGIN}/clusters/${c.id}`,
          lastSyncAt,
          distributionList
        ),
      ],
    });
  }

  // Programmatic role family routes (>= 5 postings)
  for (const rStat of eligibleRoles) {
    const rJobs = rStat.jobs;
    const rows = rJobs
      .slice(0, 20)
      .map(
        (j) => `<tr>
          <td class="px-3 py-2 font-medium">${escapeHtml(j.title)}</td>
          <td class="px-3 py-2">${escapeHtml(j.employer)}</td>
          <td class="px-3 py-2">${escapeHtml(j.clusterName)}</td>
          <td class="px-3 py-2 text-right font-mono">${escapeHtml(
            isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp)
              ? `${formatGbp(j.salaryMinGbp)}-${formatGbp(j.salaryMaxGbp)}`
              : 'Undisclosed'
          )}</td>
        </tr>`
      )
      .join('\n');

    pages.push({
      routePath: `/roles/${rStat.slug}`,
      canonicalPath: `/roles/${rStat.slug}`,
      title: `${rStat.roleFamily} Jobs UK & Pay | Boundry UK`,
      description: `${rJobs.length} live ${rStat.roleFamily} jobs across UK biotech and pharma clusters. Median disclosed pay: ${formatGbp(rStat.medianGbp)} (n=${rStat.disclosedCount}).`,
      h1: `${rStat.roleFamily} Jobs in the UK`,
      bodyHtml: renderSiteShell(
        `${rStat.roleFamily} Jobs in the UK`,
        `<p class="text-sm text-[#57544D] max-w-3xl">
          According to Boundry UK (updated ${escapeHtml(longDate)}), ${rJobs.length} live ${escapeHtml(rStat.roleFamily)} vacancies are tracked across the UK, with a median disclosed salary of ${escapeHtml(formatGbp(rStat.medianGbp))} (n=${rStat.disclosedCount}).
        </p>
        <section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <div class="px-4 py-3 border-b border-[#E5E3DC]">
            <h2 class="text-sm font-semibold text-[#1C1B18]">Open ${escapeHtml(rStat.roleFamily)} vacancies</h2>
          </div>
          <table class="w-full text-xs text-left">
            <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
              <tr><th class="px-3 py-2">Role Title</th><th class="px-3 py-2">Employer</th><th class="px-3 py-2">Cluster</th><th class="px-3 py-2 text-right">Salary</th></tr>
            </thead>
            <tbody class="divide-y divide-[#E5E3DC]">${rows}</tbody>
          </table>
        </section>`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/roles/${rStat.slug}`),
        buildDatasetSchema(
          `UK ${rStat.roleFamily} Vacancies`,
          `${rJobs.length} live UK ${rStat.roleFamily} vacancies tracked by Boundry UK.`,
          `${SITE_ORIGIN}/roles/${rStat.slug}`,
          lastSyncAt,
          distributionList
        ),
      ],
    });
  }

  // Programmatic salary bracket routes (>= 5 postings)
  for (const sStat of eligibleSalaries) {
    const sJobs = sStat.jobs;
    const rows = sJobs
      .slice(0, 20)
      .map(
        (j) => `<tr>
          <td class="px-3 py-2 font-medium">${escapeHtml(j.title)}</td>
          <td class="px-3 py-2">${escapeHtml(j.employer)}</td>
          <td class="px-3 py-2">${escapeHtml(j.clusterName)}</td>
          <td class="px-3 py-2 text-right font-mono">${escapeHtml(
            `${formatGbp(j.salaryMinGbp)}-${formatGbp(j.salaryMaxGbp)}`
          )}</td>
        </tr>`
      )
      .join('\n');

    pages.push({
      routePath: `/salaries/${sStat.bracket.slug}`,
      canonicalPath: `/salaries/${sStat.bracket.slug}`,
      title: `${sStat.bracket.label} | Boundry UK`,
      description: `${sJobs.length} live ${sStat.bracket.label.toLowerCase()} across UK biotech, pharma, and research hubs.`,
      h1: sStat.bracket.label,
      bodyHtml: renderSiteShell(
        sStat.bracket.label,
        `<p class="text-sm text-[#57544D] max-w-3xl">
          According to Boundry UK (updated ${escapeHtml(longDate)}), ${sJobs.length} live vacancies fall within ${escapeHtml(sStat.bracket.shortLabel)} based on midpoint disclosed GBP salary.
        </p>
        <section class="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <div class="px-4 py-3 border-b border-[#E5E3DC]">
            <h2 class="text-sm font-semibold text-[#1C1B18]">Vacancies (${escapeHtml(sStat.bracket.shortLabel)})</h2>
          </div>
          <table class="w-full text-xs text-left">
            <thead class="bg-[#FAF9F6] text-[#78756E] border-b border-[#E5E3DC]">
              <tr><th class="px-3 py-2">Role Title</th><th class="px-3 py-2">Employer</th><th class="px-3 py-2">Cluster</th><th class="px-3 py-2 text-right">Salary</th></tr>
            </thead>
            <tbody class="divide-y divide-[#E5E3DC]">${rows}</tbody>
          </table>
        </section>`,
        eligibleClusterLinks,
        eligibleRoleLinks,
        allSalaryItems,
        disclosedAll.length,
        lastSyncAt
      ),
      schemas: [
        ...buildBaseSchemas(`${SITE_ORIGIN}/salaries/${sStat.bracket.slug}`),
        buildDatasetSchema(
          sStat.bracket.label,
          `${sJobs.length} UK life science jobs in salary bracket ${sStat.bracket.shortLabel}.`,
          `${SITE_ORIGIN}/salaries/${sStat.bracket.slug}`,
          lastSyncAt,
          distributionList
        ),
      ],
    });
  }

  // 404.html fallback (noindex, keeps clean GitHub Pages SPA support)
  const fallback404: PageSpec = {
    routePath: '/404.html',
    canonicalPath: '/',
    title: 'Boundry UK: Life Science Job Cluster Map & Forecast',
    description:
      'Mapping the UK life sciences landscape: track where biotech, pharma, and medtech are hiring and growing across 16 UK clusters.',
    h1: 'Boundry UK',
    noindex: true,
    bodyHtml: renderSiteShell(
      'Boundry UK',
      `<p class="text-sm text-[#57544D]">Navigate directly to the <a href="/cluster-map" class="text-[#1E40AF] underline">UK Life Science Cluster Map</a>, <a href="/market-forecast" class="text-[#1E40AF] underline">Market Forecast</a>, or <a href="/methodology" class="text-[#1E40AF] underline">Scope &amp; Method</a>.</p>`,
      eligibleClusterLinks,
      eligibleRoleLinks,
      allSalaryItems,
      disclosedAll.length,
      lastSyncAt
    ),
    schemas: [],
  };

  // Write all pre-rendered HTML files
  const indexableFiles: { routePath: string; filePath: string; title: string }[] = [];
  for (const page of pages) {
    const outHtml = injectIntoTemplate(templateHtml, page);
    const outPath = writePageFile(page.routePath, outHtml);
    indexableFiles.push({ routePath: page.routePath, filePath: outPath, title: page.title });
  }
  writePageFile(fallback404.routePath, injectIntoTemplate(templateHtml, fallback404));

  // Write dist/sitemap.xml (indexable canonical routes only, lastmod = snapshot ISO date)
  const sitemapEntries = pages
    .map((p) => {
      const loc = `${SITE_ORIGIN}${p.canonicalPath === '/' ? '/' : p.canonicalPath}`;
      const priority = p.canonicalPath === '/' ? '1.0' : p.canonicalPath.split('/').length === 2 ? '0.8' : '0.7';
      return `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n    <lastmod>${escapeHtml(isoDate)}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
    })
    .join('\n');

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries}\n</urlset>\n`;
  fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');

  // Write dist/llms.txt
  const llmsTxt = `# Boundry (boundry.space)

> ${BRAND_DISAMBIGUATION}. Operator & UK GDPR Data Controller: Boundry (United Kingdom), contact boundryhealth@gmail.com.

Last synced: ${formatGmtDateTime(lastSyncAt)} (scheduled daily 06:00 GMT + CI/deploy runs)
Total active UK life science vacancies in snapshot: ${vacancies.length}
Disclosed salary median (live sample n=${disclosedAll.length}): ${formatGbp(overallMedian)}

## Core Pages
- [Cluster Map](${SITE_ORIGIN}/cluster-map): Live UK life science job cluster map tracking where biotech, pharma, and medtech are hiring across 16 regional hubs.
- [Market Forecast](${SITE_ORIGIN}/market-forecast): Modelled 2026-2035 hiring index, P25-P75 salary benchmarks, and sub-sector growth forecast.
- [Scope & Method](${SITE_ORIGIN}/methodology): Inclusion criteria, 75km Haversine cluster rules, and third-party API attribution.
- [Privacy & UK GDPR](${SITE_ORIGIN}/privacy): Data Controller contact, one-click opt-in rules, and takedowns.

## Programmatic Cluster, Role & Salary Pages (>= ${MIN_PROGRAMMATIC_COUNT} postings)
${eligibleClusters.map((c) => `- [${c.cluster.name} (${c.jobs.length} roles)](${SITE_ORIGIN}/clusters/${c.cluster.id})`).join('\n')}
${eligibleRoles.map((r) => `- [${r.roleFamily} (${r.jobs.length} roles)](${SITE_ORIGIN}/roles/${r.slug})`).join('\n')}
${eligibleSalaries.map((s) => `- [${s.bracket.shortLabel} (${s.jobs.length} roles)](${SITE_ORIGIN}/salaries/${s.bracket.slug})`).join('\n')}

## Public Open Data Downloads
- [UK Clusters Summary CSV](${SITE_ORIGIN}/data/uk-life-science-clusters.csv)
- [UK Salary Benchmarks CSV](${SITE_ORIGIN}/data/uk-life-science-salary-benchmarks.csv)
- [Live Snapshot JSON](${SITE_ORIGIN}/data/live-snapshot.json)
`;
  fs.writeFileSync(path.join(DIST_DIR, 'llms.txt'), llmsTxt, 'utf8');

  // Strict CI build validation gate
  const validationErrors: string[] = [];
  for (const item of indexableFiles) {
    const content = fs.readFileSync(item.filePath, 'utf8');
    const titleMatch = content.match(/<title>([^<]+)<\/title>/i);
    if (!titleMatch || !titleMatch[1].trim()) {
      validationErrors.push(`${item.routePath}: missing <title>`);
    } else if (titleMatch[1].trim().length > 60) {
      validationErrors.push(`${item.routePath}: <title> exceeds 60 chars (${titleMatch[1].trim().length})`);
    }
    const descMatch = content.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
    if (!descMatch || !descMatch[1].trim()) {
      validationErrors.push(`${item.routePath}: missing meta description`);
    } else if (descMatch[1].trim().length > 155) {
      validationErrors.push(`${item.routePath}: meta description exceeds 155 chars (${descMatch[1].trim().length})`);
    }
    if (!/<link\s+rel="canonical"\s+href="https:\/\/boundry\.space[^"]*"/i.test(content)) {
      validationErrors.push(`${item.routePath}: missing canonical link`);
    }
    const h1Matches = content.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) ?? [];
    if (h1Matches.length !== 1) {
      validationErrors.push(`${item.routePath}: expected exactly 1 <h1>, found ${h1Matches.length}`);
    }
    const rootIdx = content.indexOf('<div id="root">');
    const bodyText = rootIdx >= 0 ? content.slice(rootIdx).replace(/<[^>]+>/g, ' ').trim() : '';
    if (bodyText.length < 200) {
      validationErrors.push(`${item.routePath}: pre-rendered body content too short (${bodyText.length} chars)`);
    }
    if (/"@type"\s*:\s*"JobPosting"/i.test(content)) {
      validationErrors.push(`${item.routePath}: disallowed JobPosting JSON-LD detected`);
    }
  }

  const checkProgGroup = (dirName: string, allowedSlugs: Set<string>) => {
    const groupDir = path.join(DIST_DIR, dirName);
    if (!fs.existsSync(groupDir)) return;
    for (const entry of fs.readdirSync(groupDir)) {
      if (!allowedSlugs.has(entry)) {
        validationErrors.push(`Disallowed programmatic route /${dirName}/${entry} (< ${MIN_PROGRAMMATIC_COUNT} postings)`);
      }
    }
  };
  checkProgGroup('clusters', eligibleClusterIds);
  checkProgGroup('roles', new Set(eligibleRoles.map((r) => r.slug)));
  checkProgGroup('salaries', new Set(eligibleSalaries.map((s) => s.bracket.slug)));

  if (validationErrors.length > 0) {
    console.error('SEO prerender validation failed:');
    for (const err of validationErrors) console.error(' -', err);
    process.exit(1);
  }

  console.log(
    `Prerendered ${indexableFiles.length} indexable routes + 404.html, 2 CSV datasets, sitemap.xml, and llms.txt cleanly.`
  );
  console.log(
    `Programmatic routes (>= ${MIN_PROGRAMMATIC_COUNT} roles): ${eligibleClusters.length} clusters, ${eligibleRoles.length} roles, ${eligibleSalaries.length} salary brackets.`
  );
}

main();
