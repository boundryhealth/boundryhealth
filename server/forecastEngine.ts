import fs from 'fs';
import path from 'path';
import {
  HIRING_TREND_SERIES,
  QUARTERLY_HIRING_BREAKDOWN,
  SALARY_BENCHMARKS_GBP,
  SKILL_PREDICTIONS_2035,
  SUBSECTOR_FORECASTS,
} from '../src/data/marketForecastData.ts';
import type {
  HiringTrendPoint,
  JobVacancy,
  QuarterlyHiringPoint,
  RoleFamily,
  SalaryBenchmark,
  SkillPrediction,
  SubSectorForecast,
} from '../src/types/lifeScience.ts';
import { isAnnualSalaryGbp } from '../src/utils/formatSnapshot.ts';
import type { SyncedMarketSnapshot } from './dataSync.ts';

export interface MonthlyHistoryPoint {
  month: string;
  totalVacancies: number;
  medianDisclosedGbp: number | null;
  aiSharePct: number;
  cgtSharePct: number;
  regSharePct: number;
  wetLabSharePct: number;
  onsAweYoYPct: number | null;
}

export interface ForecastSourceSignals {
  onsAweYoYPct: number | null;
  onsAwePeriod: string | null;
  europePmcTopicsEvaluated: number;
  europePmcGrowthPctBySkill: Record<string, number>;
  ukriActiveProjects: Record<string, number>;
  liveVacancyCount: number;
  liveDisclosedPayCount: number;
}

export interface ForecastHeadline {
  title: string;
  summary: string;
}

export interface SyncedForecastModel {
  generatedAt: string;
  generatedMonth: string;
  nextScheduledUpdateAt: string;
  cadence: 'monthly';
  sourceSignals: ForecastSourceSignals;
  hiringTrendSeries: HiringTrendPoint[];
  quarterlyBreakdown: QuarterlyHiringPoint[];
  salaryBenchmarks: SalaryBenchmark[];
  subSectorForecasts: SubSectorForecast[];
  skillPredictions: SkillPrediction[];
  headlines: ForecastHeadline[];
  monthlyHistory: MonthlyHistoryPoint[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const FORECAST_CACHE_FILE = path.join(DATA_DIR, 'live-forecast.json');
const STATIC_FORECAST_FILE = path.resolve(process.cwd(), 'public', 'data', 'live-forecast.json');
const REMOTE_FORECAST_URL = 'https://boundry.space/data/live-forecast.json';

const GOLDEN_TRIANGLE_CLUSTERS = new Set([
  'cambridge',
  'london',
  'oxford',
  'stevenage',
  'reading',
]);

let forecastSyncInProgress = false;

function currentGmtMonth(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

function nextMonthFirstGmtIso(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  return new Date(Date.UTC(y, m + 1, 1, 6, 0, 0, 0)).toISOString();
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 7000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BoundryUK-Forecast/1.0',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildBaselineForecastModel(now = new Date()): SyncedForecastModel {
  return {
    generatedAt: now.toISOString(),
    generatedMonth: currentGmtMonth(now),
    nextScheduledUpdateAt: nextMonthFirstGmtIso(now),
    cadence: 'monthly',
    sourceSignals: {
      onsAweYoYPct: null,
      onsAwePeriod: null,
      europePmcTopicsEvaluated: 0,
      europePmcGrowthPctBySkill: {},
      ukriActiveProjects: {},
      liveVacancyCount: 0,
      liveDisclosedPayCount: 0,
    },
    hiringTrendSeries: HIRING_TREND_SERIES,
    quarterlyBreakdown: QUARTERLY_HIRING_BREAKDOWN,
    salaryBenchmarks: SALARY_BENCHMARKS_GBP,
    subSectorForecasts: SUBSECTOR_FORECASTS,
    skillPredictions: SKILL_PREDICTIONS_2035,
    headlines: [
      {
        title: 'AI & Bioinformatics leads 10-year hiring growth (+14.8% CAGR)',
        summary:
          'Modelled demand rises from index 154 in 2025 to 405 by 2035, with Golden Triangle P25–P75 pay reaching £56k–£98k.',
      },
      {
        title: 'Cell & Gene Therapy biomanufacturing expands outside London (+11.2% CAGR)',
        summary:
          'Commercial CAR-T and GMP scale-up in Stevenage, Oxford, and Edinburgh pushes entry-level ATMP share to 11.2%.',
      },
      {
        title: 'Regional CRO & diagnostic hubs show stronger salary disclosure rates',
        summary:
          'Alderley Park, Manchester, and Nottingham CRO hubs disclose pay bands more consistently than frontier AI biotech.',
      },
    ],
    monthlyHistory: [],
  };
}

export function getCachedForecast(): SyncedForecastModel {
  for (const filePath of [FORECAST_CACHE_FILE, STATIC_FORECAST_FILE]) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<SyncedForecastModel>;
        if (
          parsed &&
          Array.isArray(parsed.hiringTrendSeries) &&
          Array.isArray(parsed.salaryBenchmarks) &&
          Array.isArray(parsed.subSectorForecasts) &&
          Array.isArray(parsed.skillPredictions)
        ) {
          return {
            ...buildBaselineForecastModel(),
            ...parsed,
          } as SyncedForecastModel;
        }
      }
    } catch {
      // Fallback to next candidate
    }
  }
  return buildBaselineForecastModel();
}

async function loadPriorMonthlyHistory(): Promise<MonthlyHistoryPoint[]> {
  const local = getCachedForecast();
  const byMonth = new Map<string, MonthlyHistoryPoint>();
  for (const pt of local.monthlyHistory) {
    if (pt?.month) byMonth.set(pt.month, pt);
  }
  if (process.env.GITHUB_ACTIONS === 'true') {
    const remote = await fetchJsonWithTimeout<Partial<SyncedForecastModel>>(
      `${REMOTE_FORECAST_URL}?t=${Date.now()}`,
      5000
    );
    if (remote && Array.isArray(remote.monthlyHistory)) {
      for (const pt of remote.monthlyHistory) {
        if (pt?.month) byMonth.set(pt.month, pt);
      }
    }
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

async function fetchOnsWageGrowth(): Promise<{ pct: number | null; period: string | null }> {
  // Official UK ONS Average Weekly Earnings (AWE) Whole Economy YoY 3-month average growth (%)
  const json = await fetchJsonWithTimeout<{
    months?: Array<{ date?: string; value?: string }>;
  }>('https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kac3/lms/data');
  const latest = json?.months?.[json.months.length - 1];
  const val = latest?.value ? Number(latest.value) : NaN;
  if (Number.isFinite(val)) {
    return { pct: round1(val), period: latest?.date ?? null };
  }
  return { pct: null, period: null };
}

interface EuropePmcTopicSpec {
  skillMatch: string;
  europePmcQuery: string;
  jobKeywordRegex: RegExp;
}

const SKILL_TOPIC_SPECS: EuropePmcTopicSpec[] = [
  {
    skillMatch: 'Generative Protein & Small-Molecule Diffusion',
    europePmcQuery: '("AlphaFold" OR "RFdiffusion" OR "protein design" OR "generative AI")',
    jobKeywordRegex: /(alphafold|diffusion|generative|pytorch|llm|foundation model|protein design|machine learning|computational)/i,
  },
  {
    skillMatch: 'MHRA / UKCA AI SaMD',
    europePmcQuery: '("MHRA" OR "AI medical device" OR "SaMD" OR "IVDR" OR "regulatory science")',
    jobKeywordRegex: /(mhra|ukca|ivdr|samd|regulatory|qualified person|\bqp\b|quality assurance)/i,
  },
  {
    skillMatch: 'Closed-System GMP Viral Vector',
    europePmcQuery: '("viral vector" OR "CAR-T" OR "cell therapy" OR "biomanufacturing")',
    jobKeywordRegex: /(viral vector|car-t|cell therapy|gene therapy|gmp|bioprocess|biomanufactur|atmp|msat)/i,
  },
  {
    skillMatch: 'NHS Real-World Evidence',
    europePmcQuery: '("real-world evidence" OR "CPRD" OR "NICE appraisal" OR "OpenPrescribing")',
    jobKeywordRegex: /(real-world|rwe|heor|cprd|nice|market access|pharmacovigilance|health economics)/i,
  },
  {
    skillMatch: 'Robotic High-Throughput Phenomic Screening',
    europePmcQuery: '("high-throughput screening" OR "laboratory automation" OR "microfluidic" OR "phenomic")',
    jobKeywordRegex: /(automation|robotics|high-throughput|assay|microfluidic|screening|liquid handling|instrument)/i,
  },
  {
    skillMatch: 'Manual Non-Automated Wet-Lab Synthesis',
    europePmcQuery: '("small molecule synthesis" OR "medicinal chemistry")',
    jobKeywordRegex: /(medicinal chemistry|synthetic chemistry|organic chemistry|wet lab|bench chemist)/i,
  },
];

async function fetchEuropePmcVelocity(nowYear: number): Promise<Record<string, number>> {
  const priorRange = `[${nowYear - 3} TO ${nowYear - 2}]`;
  const recentRange = `[${nowYear - 1} TO ${nowYear}]`;
  const results: Record<string, number> = {};

  for (const spec of SKILL_TOPIC_SPECS) {
    const baseQuery = `AFF:"United Kingdom" AND ${spec.europePmcQuery}`;
    const [priorRes, recentRes] = await Promise.all([
      fetchJsonWithTimeout<{ hitCount?: number }>(
        `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
          `${baseQuery} AND PUB_YEAR:${priorRange}`
        )}&resultType=lite&pageSize=1&format=json`,
        15000
      ),
      fetchJsonWithTimeout<{ hitCount?: number }>(
        `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
          `${baseQuery} AND PUB_YEAR:${recentRange}`
        )}&resultType=lite&pageSize=1&format=json`,
        15000
      ),
    ]);
    const priorHits = priorRes?.hitCount ?? 0;
    const recentHits = recentRes?.hitCount ?? 0;
    if (priorHits > 0 && recentHits >= 0) {
      const growthPct = ((recentHits - priorHits) / Math.max(25, priorHits)) * 100;
      results[spec.skillMatch] = round1(clamp(growthPct, -45, 300));
    }
  }

  return results;
}

async function fetchUkriGrantCounts(): Promise<Record<string, number>> {
  const queries: { key: string; q: string }[] = [
    { key: 'aiBioinformatics', q: 'bioinformatics' },
    { key: 'cellGeneTherapy', q: 'cell+therapy' },
    { key: 'regulatoryScience', q: 'mhra+OR+regulatory+science' },
    { key: 'wetLabChem', q: 'medicinal+chemistry' },
  ];
  const counts: Record<string, number> = {};

  await Promise.all(
    queries.map(async (item) => {
      const json = await fetchJsonWithTimeout<{ totalSize?: number }>(
        `https://gtr.ukri.org/gtr/api/projects?q=${item.q}&s=10`
      );
      if (typeof json?.totalSize === 'number' && Number.isFinite(json.totalSize)) {
        counts[item.key] = json.totalSize;
      }
    })
  );

  return counts;
}

function classifyForecastSubSector(job: JobVacancy): string {
  const txt = `${job.title} ${job.employer} ${job.summary} ${job.skills.join(' ')}`.toLowerCase();
  if (
    job.roleFamily === 'Bioinformatics & AI' ||
    /(artificial intelligence|\bai\b|\bml\b|machine learning|computational|bioinformatic|pytorch|protein design|alphafold)/i.test(
      txt
    )
  ) {
    return 'AI & Computational Drug Discovery';
  }
  if (
    job.roleFamily === 'Bioprocess & CGT' ||
    /(cell therapy|gene therapy|viral vector|car-t|atmp|bioprocess|biomanufactur|gmp)/i.test(txt)
  ) {
    return 'Cell & Gene Therapy / Biomanufacturing';
  }
  if (
    job.roleFamily === 'MedTech & Diagnostics' ||
    job.subSector === 'MedTech' ||
    /(diagnostic|medtech|genomic|sequencing|ivd|device|pathology|microfluidic)/i.test(txt)
  ) {
    return 'Genomic Diagnostics & AI MedTech';
  }
  if (job.subSector === 'CRO / CDMO' || /(\bcro\b|\bcdmo\b|contract research|sygnature|quotient|charles river)/i.test(txt)) {
    return 'CRO / CDMO Contract Services';
  }
  if (job.subSector === 'Big Pharma' || /(oncology|biologic|antibody|\badc\b|immunotherapy|clinical trial|regulatory)/i.test(txt)) {
    return 'Biologics, ADCs & Immunotherapy';
  }
  return 'Traditional Small-Molecule Wet Lab';
}

export async function runMonthlyForecastSync(
  snapshot: SyncedMarketSnapshot,
  force = false
): Promise<SyncedForecastModel> {
  const now = new Date();
  const thisMonth = currentGmtMonth(now);
  const cached = getCachedForecast();

  const snapshotMs = Date.parse(snapshot.lastSyncAt || '') || 0;
  const cachedMs = Date.parse(cached.generatedAt || '') || 0;
  const snapshotIsNewer = snapshotMs > cachedMs + 60_000;
  const hasMonthlySignals =
    cached.generatedMonth === thisMonth && cached.sourceSignals.liveVacancyCount > 0;

  // Check remote boundry.space forecast in CI so push runs skip redundant recalculation unless snapshot updated
  if (!force && hasMonthlySignals && !snapshotIsNewer) {
    return cached;
  }

  if (!force && !hasMonthlySignals && process.env.GITHUB_ACTIONS === 'true') {
    const remote = await fetchJsonWithTimeout<SyncedForecastModel>(
      `${REMOTE_FORECAST_URL}?t=${Date.now()}`,
      5000
    );
    if (
      remote &&
      remote.generatedMonth === thisMonth &&
      Array.isArray(remote.hiringTrendSeries) &&
      remote.sourceSignals?.liveVacancyCount > 0 &&
      (Date.parse(remote.generatedAt || '') || 0) >= snapshotMs - 60_000
    ) {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(FORECAST_CACHE_FILE, JSON.stringify(remote, null, 2), 'utf-8');
      return remote;
    }
  }

  if (forecastSyncInProgress) {
    return cached;
  }
  forecastSyncInProgress = true;

  try {
    const vacancies = Array.isArray(snapshot.vacancies) ? snapshot.vacancies : [];
    const totalVacancies = vacancies.length;
    const nowYear = now.getUTCFullYear();

    const reuseMonthlyMacroSignals =
      !force &&
      hasMonthlySignals &&
      cached.sourceSignals.europePmcTopicsEvaluated > 0;

    const [onsWage, europePmcGrowth, ukriCounts, priorHistory] = await Promise.all([
      reuseMonthlyMacroSignals
        ? Promise.resolve({
            pct: cached.sourceSignals.onsAweYoYPct,
            period: cached.sourceSignals.onsAwePeriod,
          })
        : fetchOnsWageGrowth(),
      reuseMonthlyMacroSignals
        ? Promise.resolve(cached.sourceSignals.europePmcGrowthPctBySkill)
        : fetchEuropePmcVelocity(nowYear),
      reuseMonthlyMacroSignals
        ? Promise.resolve(cached.sourceSignals.ukriActiveProjects)
        : fetchUkriGrantCounts(),
      loadPriorMonthlyHistory(),
    ]);

    // 1. Live disclosed annual salaries split by Golden Triangle vs Regional & RoleFamily
    const gtByFamily = new Map<RoleFamily, number[]>();
    const regByFamily = new Map<RoleFamily, number[]>();
    const allDisclosedMids: number[] = [];

    for (const job of vacancies) {
      if (!isAnnualSalaryGbp(job.salaryMinGbp, job.salaryMaxGbp)) continue;
      const mid = ((job.salaryMinGbp as number) + (job.salaryMaxGbp as number)) / 2;
      allDisclosedMids.push(mid);
      const map = GOLDEN_TRIANGLE_CLUSTERS.has(job.clusterId) ? gtByFamily : regByFamily;
      const arr = map.get(job.roleFamily) ?? [];
      arr.push(mid);
      map.set(job.roleFamily, arr);
    }

    allDisclosedMids.sort((a, b) => a - b);
    const liveMedianOverall =
      allDisclosedMids.length > 0 ? Math.round(percentile(allDisclosedMids, 0.5)) : null;

    // 2. Role family shares & sub-sector empirical signals
    const countByRoleFamily = new Map<RoleFamily, number>();
    for (const job of vacancies) {
      countByRoleFamily.set(job.roleFamily, (countByRoleFamily.get(job.roleFamily) ?? 0) + 1);
    }
    const shareOf = (rf: RoleFamily) =>
      totalVacancies > 0 ? ((countByRoleFamily.get(rf) ?? 0) / totalVacancies) * 100 : 0;

    const aiShare = round1(shareOf('Bioinformatics & AI'));
    const cgtShare = round1(shareOf('Bioprocess & CGT'));
    const regShare = round1(shareOf('Regulatory & QA') + shareOf('Medical Affairs & HEOR'));
    const wetLabShare = round1(shareOf('Med Chem & DMPK'));

    // 3. Recalibrate Sub-Sector Forecasts (blending BIA baseline with live corpus shares, junior %, transparency %, days-to-fill)
    const buckets = new Map<string, JobVacancy[]>();
    for (const job of vacancies) {
      const sub = classifyForecastSubSector(job);
      const list = buckets.get(sub) ?? [];
      list.push(job);
      buckets.set(sub, list);
    }

    const subSectorForecasts: SubSectorForecast[] = SUBSECTOR_FORECASTS.map((base) => {
      const jobs = buckets.get(base.subSector) ?? [];
      if (jobs.length === 0 || totalVacancies === 0) return base;

      const liveShare = (jobs.length / totalVacancies) * 100;
      const liveJunior = (jobs.filter((j) => j.seniority === 'Junior').length / jobs.length) * 100;
      const liveTransparency =
        (jobs.filter((j) => isAnnualSalaryGbp(j.salaryMinGbp, j.salaryMaxGbp)).length / jobs.length) *
        100;
      const liveDays = jobs.reduce((acc, j) => acc + j.daysOpen, 0) / jobs.length;

      // Shrinkage weight scales gently with observed sample size
      const w = jobs.length / (jobs.length + 30);
      const blendedShare = round1(base.ukSharePct * (1 - w * 0.6) + liveShare * (w * 0.6));
      const blendedJunior = round1(base.juniorSharePct * (1 - w) + liveJunior * w);
      const blendedTransparency = Math.round(
        base.salaryTransparencyPct * (1 - w) + liveTransparency * w
      );
      const blendedDays = Math.round(base.meanDaysToFill * (1 - w * 0.5) + liveDays * (w * 0.5));

      // Nudge CAGR slightly based on live share vs baseline ratio + Europe PMC research velocity
      let researchBoost = 0;
      if (base.subSector.includes('AI') && typeof europePmcGrowth['Generative Protein & Small-Molecule Diffusion'] === 'number') {
        researchBoost = clamp(europePmcGrowth['Generative Protein & Small-Molecule Diffusion'] / 250, -0.6, 1.2);
      } else if (base.subSector.includes('Cell') && typeof europePmcGrowth['Closed-System GMP Viral Vector'] === 'number') {
        researchBoost = clamp(europePmcGrowth['Closed-System GMP Viral Vector'] / 200, -0.5, 1.0);
      } else if (base.subSector.includes('Genomic') && typeof europePmcGrowth['Robotic High-Throughput Phenomic Screening'] === 'number') {
        researchBoost = clamp(europePmcGrowth['Robotic High-Throughput Phenomic Screening'] / 200, -0.5, 0.9);
      }
      const shareMomentum = clamp((liveShare - base.ukSharePct) * 0.08, -0.9, 0.9);
      const adjustedCagr = round1(clamp(base.cagr2025_2035Pct + researchBoost * 0.5 + shareMomentum, 1.0, 18.5));

      const capitalMomentum: SubSectorForecast['capitalMomentum'] =
        adjustedCagr >= 9.5 ? 'Accelerating' : adjustedCagr >= 5.0 ? 'Steady' : 'Consolidating';

      return {
        ...base,
        ukSharePct: blendedShare,
        cagr2025_2035Pct: adjustedCagr,
        meanDaysToFill: blendedDays,
        juniorSharePct: blendedJunior,
        salaryTransparencyPct: blendedTransparency,
        capitalMomentum,
      };
    });

    // 4. Recalibrate Salary Benchmarks (empirical Bayesian shrinkage with live GT/Regional samples + ONS wage anchor)
    const onsBaseWagePct = onsWage.pct ?? 4.0;
    const salaryBenchmarks: SalaryBenchmark[] = SALARY_BENCHMARKS_GBP.map((base) => {
      const gtArr = [...(gtByFamily.get(base.roleFamily) ?? [])].sort((a, b) => a - b);
      const regArr = [...(regByFamily.get(base.roleFamily) ?? [])].sort((a, b) => a - b);

      let gtP25 = base.gtP25;
      let gtMedian = base.gtMedian;
      let gtP75 = base.gtP75;
      if (gtArr.length >= 3) {
        const w = gtArr.length / (gtArr.length + 25);
        gtP25 = Math.round((base.gtP25 * (1 - w) + percentile(gtArr, 0.25) * w) / 100) * 100;
        gtMedian = Math.round((base.gtMedian * (1 - w) + percentile(gtArr, 0.5) * w) / 100) * 100;
        gtP75 = Math.round((base.gtP75 * (1 - w) + percentile(gtArr, 0.75) * w) / 100) * 100;
      }

      let regP25 = base.regP25;
      let regMedian = base.regMedian;
      let regP75 = base.regP75;
      if (regArr.length >= 3) {
        const w = regArr.length / (regArr.length + 25);
        regP25 = Math.round((base.regP25 * (1 - w) + percentile(regArr, 0.25) * w) / 100) * 100;
        regMedian = Math.round((base.regMedian * (1 - w) + percentile(regArr, 0.5) * w) / 100) * 100;
        regP75 = Math.round((base.regP75 * (1 - w) + percentile(regArr, 0.75) * w) / 100) * 100;
      }

      const disciplinePremium = base.yoyChangePct - 4.0;
      const yoyChangePct = round1(clamp(onsBaseWagePct + disciplinePremium, 1.5, 12.5));

      return {
        ...base,
        gtP25,
        gtMedian: Math.max(gtP25, gtMedian),
        gtP75: Math.max(gtMedian, gtP75),
        regP25,
        regMedian: Math.max(regP25, regMedian),
        regP75: Math.max(regMedian, regP75),
        yoyChangePct,
      };
    });

    // 5. Recalibrate 2025–2035 Skill Shifts using Europe PMC UK literature velocity + live job description keyword mentions
    const skillPredictions: SkillPrediction[] = SKILL_PREDICTIONS_2035.map((base) => {
      const spec = SKILL_TOPIC_SPECS.find((s) => base.skill.startsWith(s.skillMatch));
      if (!spec) return base;

      const matchingJobs = vacancies.filter((j) =>
        spec.jobKeywordRegex.test(`${j.title} ${j.summary} ${j.skills.join(' ')}`)
      ).length;
      const jobSharePct = totalVacancies > 0 ? (matchingJobs / totalVacancies) * 100 : 0;
      const pubGrowth = europePmcGrowth[spec.skillMatch];

      if (base.direction === 'Shifting') {
        // Negative/consolidating trend: softens or steepens slightly with live wet-lab share vs robotic automation growth
        const automationGrowth = europePmcGrowth['Robotic High-Throughput Phenomic Screening'] ?? 0;
        const delta = Math.round(
          clamp(base.demandDelta2035Pct - automationGrowth * 0.04 + (wetLabShare - 15) * 0.3, -40, -5)
        );
        return { ...base, demandDelta2035Pct: delta };
      }

      const liveSignalDelta =
        typeof pubGrowth === 'number'
          ? clamp(pubGrowth * 0.35 + jobSharePct * 3.0, 20, 260)
          : base.demandDelta2035Pct;
      const blendedDelta = Math.round(
        clamp(base.demandDelta2035Pct * 0.65 + liveSignalDelta * 0.35, 35, 265)
      );

      return {
        ...base,
        demandDelta2035Pct: blendedDelta,
      };
    });

    // 6. Recalibrate 2027–2035 Hiring Trajectory from sub-sector CAGRs & current discipline balance
    const aiCagr =
      subSectorForecasts.find((s) => s.subSector.includes('AI'))?.cagr2025_2035Pct ?? 14.8;
    const cgtCagr =
      subSectorForecasts.find((s) => s.subSector.includes('Cell'))?.cagr2025_2035Pct ?? 11.2;
    const regCagr =
      subSectorForecasts.find((s) => s.subSector.includes('Biologics'))?.cagr2025_2035Pct ?? 8.6;
    const wetCagr =
      subSectorForecasts.find((s) => s.subSector.includes('Wet Lab'))?.cagr2025_2035Pct ?? 1.9;

    const base2026 = HIRING_TREND_SERIES.find((p) => p.year === 2026) ?? HIRING_TREND_SERIES[4];
    const hiringTrendSeries: HiringTrendPoint[] = HIRING_TREND_SERIES.map((pt) => {
      if (!pt.isForecast) return pt;
      const yrsSince2026 = pt.year - 2026;
      const aiVal = Math.round(base2026.aiBioinformatics * Math.pow(1 + aiCagr / 100 * 0.64, yrsSince2026));
      const cgtVal = Math.round(base2026.cellGeneTherapy * Math.pow(1 + cgtCagr / 100 * 0.74, yrsSince2026));
      const regVal = Math.round(base2026.regulatoryHeor * Math.pow(1 + regCagr / 100 * 0.76, yrsSince2026));
      const wetVal = Math.round(base2026.wetLabChem * Math.pow(1 + wetCagr / 100 * 0.72, yrsSince2026));
      const totalIndex = Math.round((aiVal * 0.24 + cgtVal * 0.24 + regVal * 0.28 + wetVal * 0.24));
      return {
        ...pt,
        aiBioinformatics: aiVal,
        cellGeneTherapy: cgtVal,
        regulatoryHeor: regVal,
        wetLabChem: wetVal,
        totalIndex,
      };
    });

    // 7. Update latest observed quarter share metrics in Quarterly Breakdown
    const overallGradShare =
      totalVacancies > 0
        ? Math.round((vacancies.filter((j) => j.seniority === 'Junior').length / totalVacancies) * 100)
        : 13;
    const quarterlyBreakdown: QuarterlyHiringPoint[] = QUARTERLY_HIRING_BREAKDOWN.map((q, idx) => {
      if (idx !== QUARTERLY_HIRING_BREAKDOWN.length - 1 || totalVacancies === 0) return q;
      return {
        ...q,
        biotechAiSharePct: Math.round(aiShare) || q.biotechAiSharePct,
        gradSharePct: overallGradShare || q.gradSharePct,
        note: `Live monthly calibration (${totalVacancies} active UK roles): ${Math.round(aiShare)}% AI/Bioinformatics, ${overallGradShare}% Junior/Graduate.`,
      };
    });

    // 8. Monthly rolling history (cap at 24 months)
    const currentPoint: MonthlyHistoryPoint = {
      month: thisMonth,
      totalVacancies,
      medianDisclosedGbp: liveMedianOverall,
      aiSharePct: aiShare,
      cgtSharePct: cgtShare,
      regSharePct: regShare,
      wetLabSharePct: wetLabShare,
      onsAweYoYPct: onsWage.pct,
    };
    const mergedHistory = [
      ...priorHistory.filter((h) => h.month !== thisMonth),
      currentPoint,
    ]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-24);

    // 9. Dynamic monthly headlines
    const leadSub = [...subSectorForecasts].sort((a, b) => b.cagr2025_2035Pct - a.cagr2025_2035Pct)[0];
    const topSkill = [...skillPredictions].sort((a, b) => b.demandDelta2035Pct - a.demandDelta2035Pct)[0];
    const regSub = subSectorForecasts.find((s) => s.subSector.includes('CRO'));
    const headlines: ForecastHeadline[] = [
      {
        title: `${leadSub.subSector} leads 10-year hiring growth (+${leadSub.cagr2025_2035Pct}% CAGR)`,
        summary: `Modelled demand climbs to index ${hiringTrendSeries[hiringTrendSeries.length - 1].aiBioinformatics} by 2035, led by ${topSkill.skill.split('(')[0].trim()} (+${topSkill.demandDelta2035Pct}% signal).`,
      },
      {
        title: `UK wage inflation anchors life science pay (${onsWage.pct !== null ? `ONS AWE +${onsWage.pct}%` : 'Monthly UK benchmark'})`,
        summary: `Bioinformatics & AI leads discipline pay growth at +${salaryBenchmarks[0].yoyChangePct}% YoY across Golden Triangle and regional labs.`,
      },
      {
        title: `CRO/CDMO & regional science parks hold ${regSub?.salaryTransparencyPct ?? 61}% pay transparency`,
        summary: `Live snapshot tracks ${totalVacancies} active UK vacancies (${overallGradShare}% entry-level), balancing Golden Triangle concentration with regional manufacturing scale-up.`,
      },
    ];

    const model: SyncedForecastModel = {
      generatedAt: now.toISOString(),
      generatedMonth: thisMonth,
      nextScheduledUpdateAt: nextMonthFirstGmtIso(now),
      cadence: 'monthly',
      sourceSignals: {
        onsAweYoYPct: onsWage.pct,
        onsAwePeriod: onsWage.period,
        europePmcTopicsEvaluated: Object.keys(europePmcGrowth).length,
        europePmcGrowthPctBySkill: europePmcGrowth,
        ukriActiveProjects: ukriCounts,
        liveVacancyCount: totalVacancies,
        liveDisclosedPayCount: allDisclosedMids.length,
      },
      hiringTrendSeries,
      quarterlyBreakdown,
      salaryBenchmarks,
      subSectorForecasts,
      skillPredictions,
      headlines,
      monthlyHistory: mergedHistory,
    };

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(FORECAST_CACHE_FILE, JSON.stringify(model, null, 2), 'utf-8');

    return model;
  } finally {
    forecastSyncInProgress = false;
  }
}
