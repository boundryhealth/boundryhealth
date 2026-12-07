import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Info } from 'lucide-react';
import {
  HIRING_TREND_SERIES,
  QUARTERLY_HIRING_BREAKDOWN,
  SALARY_BENCHMARKS_GBP,
  SKILL_PREDICTIONS_2035,
  SUBSECTOR_FORECASTS,
} from '../data/marketForecastData';
import type { SyncedForecastModel } from '../../server/forecastEngine';
import type { JobVacancy, RoleFamily } from '../types/lifeScience';
import { formatLongGmtDate, formatGmtDateTime, isAnnualSalaryGbp } from '../utils/formatSnapshot';

const InfoTip: React.FC<{ text: string; label: string }> = ({ text, label }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        aria-expanded={open}
        aria-label={label}
        className="p-0.5 rounded text-[#78756E] hover:text-[#1E40AF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors cursor-pointer"
      >
        <Info className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute left-0 top-6 z-30 w-64 max-w-[calc(100vw-2rem)] p-2.5 bg-[#1C1B18] text-[#FAF9F6] text-[11px] font-normal leading-relaxed rounded-md border border-[#3E3C37]"
        >
          {text}
        </span>
      )}
    </span>
  );
};

type TrendSeriesKey = 'aiBioinformatics' | 'cellGeneTherapy' | 'regulatoryHeor' | 'wetLabChem';

const SERIES_META: { key: TrendSeriesKey; label: string }[] = [
  { key: 'aiBioinformatics', label: 'AI & Bioinformatics' },
  { key: 'cellGeneTherapy', label: 'Cell & Gene Therapy' },
  { key: 'regulatoryHeor', label: 'Regulatory & HEOR' },
  { key: 'wetLabChem', label: 'Wet-Lab Chemistry' },
];

const NEUTRAL_COMPARISON_STEPS = ['#57544D', '#8C887F', '#B5B1A7'];

interface MarketForecastViewProps {
  vacancies?: JobVacancy[];
  lastSyncAt?: string;
  forecast?: SyncedForecastModel | null;
  onExportCsv?: () => void;
  onOpenMethodology?: () => void;
}

export const MarketForecastView: React.FC<MarketForecastViewProps> = ({
  vacancies = [],
  lastSyncAt,
  forecast = null,
  onExportCsv,
  onOpenMethodology,
}) => {
  const hiringTrendSeries = forecast?.hiringTrendSeries ?? HIRING_TREND_SERIES;
  const quarterlyBreakdown = forecast?.quarterlyBreakdown ?? QUARTERLY_HIRING_BREAKDOWN;
  const salaryBenchmarks = forecast?.salaryBenchmarks ?? SALARY_BENCHMARKS_GBP;
  const subSectorForecasts = forecast?.subSectorForecasts ?? SUBSECTOR_FORECASTS;
  const skillPredictions = forecast?.skillPredictions ?? SKILL_PREDICTIONS_2035;

  const [focusedSeries, setFocusedSeries] = useState<TrendSeriesKey>('aiBioinformatics');
  const [hoveredYearIdx, setHoveredYearIdx] = useState<number | null>(null);
  const [selectedQuarterIdx, setSelectedQuarterIdx] = useState<number>(
    Math.max(0, quarterlyBreakdown.length - 1)
  );
  const [salaryRegion, setSalaryRegion] = useState<'both' | 'goldenTriangle' | 'regional'>('both');
  const [horizonFilter, setHorizonFilter] = useState<'All' | '2025–2028' | '2028–2035'>('All');
  const [showGuide, setShowGuide] = useState(false);

  const liveSalarySample = useMemo(() => {
    const byFamily: Partial<Record<RoleFamily, { n: number; median: number }>> = {};
    const buckets: Record<string, number[]> = {};
    let totalDisclosed = 0;

    for (const job of vacancies) {
      if (isAnnualSalaryGbp(job.salaryMinGbp, job.salaryMaxGbp)) {
        totalDisclosed += 1;
        const mid = ((job.salaryMinGbp as number) + (job.salaryMaxGbp as number)) / 2;
        if (!buckets[job.roleFamily]) buckets[job.roleFamily] = [];
        buckets[job.roleFamily].push(mid);
      }
    }

    for (const [rf, arr] of Object.entries(buckets)) {
      const sorted = [...arr].sort((a, b) => a - b);
      byFamily[rf as RoleFamily] = {
        n: sorted.length,
        median: sorted.length > 0 ? Math.round(sorted[Math.floor(sorted.length / 2)]) : 0,
      };
    }

    return { byFamily, totalDisclosed };
  }, [vacancies]);

  const chartWidth = 860;
  const chartHeight = 300;
  const pad = { top: 24, right: 28, bottom: 34, left: 48 };
  const plotW = chartWidth - pad.left - pad.right;
  const plotH = chartHeight - pad.top - pad.bottom;

  const maxSeriesVal = Math.max(
    420,
    ...hiringTrendSeries.flatMap((p) => [
      p.aiBioinformatics,
      p.cellGeneTherapy,
      p.regulatoryHeor,
      p.wetLabChem,
    ])
  );
  const yMax = Math.ceil((maxSeriesVal + 20) / 50) * 50;
  const xScale = (idx: number) => pad.left + (idx / (hiringTrendSeries.length - 1)) * plotW;
  const yScale = (val: number) => pad.top + plotH - (val / yMax) * plotH;

  const forecastBoundaryX = useMemo(() => {
    const idx2026 = hiringTrendSeries.findIndex((p) => p.year === 2026);
    return pad.left + ((idx2026 >= 0 ? idx2026 : 4) / (hiringTrendSeries.length - 1)) * plotW;
  }, [hiringTrendSeries, pad.left, plotW]);

  const filteredSkills = useMemo(() => {
    if (horizonFilter === 'All') return skillPredictions;
    return skillPredictions.filter((s) => s.horizon === horizonFilter);
  }, [horizonFilter, skillPredictions]);

  const seriesColor = (key: TrendSeriesKey): string => {
    if (key === focusedSeries) return '#1E40AF';
    const otherKeys = SERIES_META.filter((s) => s.key !== focusedSeries).map((s) => s.key);
    const idx = otherKeys.indexOf(key);
    return NEUTRAL_COMPARISON_STEPS[idx] ?? '#8C887F';
  };

  const hoveredPoint = hoveredYearIdx !== null ? hiringTrendSeries[hoveredYearIdx] : null;
  const activeQuarter =
    quarterlyBreakdown[Math.min(selectedQuarterIdx, quarterlyBreakdown.length - 1)] ??
    quarterlyBreakdown[0];
  const maxQuarterIndex = Math.max(1, ...quarterlyBreakdown.map((q) => q.totalIndex));

  const pt2026 = hiringTrendSeries.find((p) => p.year === 2026) ?? hiringTrendSeries.find((p) => p.year === 2025);
  const pt2035 = hiringTrendSeries[hiringTrendSeries.length - 1];
  const leadCagr = Math.max(...subSectorForecasts.map((s) => s.cagr2025_2035Pct));
  const avgGtMed =
    salaryBenchmarks.reduce((acc, s) => acc + s.gtMedian, 0) / Math.max(1, salaryBenchmarks.length);
  const avgRegMed =
    salaryBenchmarks.reduce((acc, s) => acc + s.regMedian, 0) / Math.max(1, salaryBenchmarks.length);
  const gtPremiumPct = (((avgGtMed - avgRegMed) / Math.max(1, avgRegMed)) * 100).toFixed(1);

  return (
    <div className="space-y-10">
      {/* Header + Inline Benchmark Summary */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E5E3DC]">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18] text-balance">
            UK Life Science Market Forecast (2026–2035)
          </h1>
          <p className="mt-1 text-sm text-[#57544D] max-w-2xl">
            Monthly-calibrated UK hiring index (2022–2026 baseline to 2035), Golden Triangle vs regional GBP salary bands (supporting n = {liveSalarySample.totalDisclosed} live disclosed postings), and skill shifts
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-4">
            <span className="text-xs font-mono text-[#78756E]">
              Live sample: {formatGmtDateTime(lastSyncAt)} · Monthly model:{' '}
              {forecast?.generatedMonth ?? 'Baseline'}
              {forecast?.sourceSignals?.onsAweYoYPct !== null &&
              forecast?.sourceSignals?.onsAweYoYPct !== undefined
                ? ` · ONS AWE +${forecast.sourceSignals.onsAweYoYPct}% YoY`
                : ''}
            </span>
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E40AF] hover:underline cursor-pointer"
            >
              <Info className="w-3.5 h-3.5" />
              {showGuide ? 'Hide metric guide' : 'How to read these charts'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs shrink-0">
          <div>
            <div className="text-[#78756E]">2026–2035 Index</div>
            <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
              {pt2026?.totalIndex ?? 124} → {pt2035?.totalIndex ?? 226}
            </div>
          </div>
          <div className="h-8 w-px bg-[#E5E3DC]" aria-hidden="true" />
          <div>
            <div className="text-[#78756E]">Lead Growth</div>
            <div className="font-mono text-lg font-semibold tabular-nums text-[#1E40AF]">
              +{leadCagr.toFixed(1)}% CAGR
            </div>
          </div>
          <div className="h-8 w-px bg-[#E5E3DC]" aria-hidden="true" />
          <div>
            <div className="text-[#78756E]">GT Pay Premium</div>
            <div className="font-mono text-lg font-semibold tabular-nums text-[#1C1B18]">
              +{gtPremiumPct}%
            </div>
          </div>
          {onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#D6D3CB] bg-white text-[#1C1B18] rounded-md hover:bg-[#FAF9F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {showGuide && (
        <div className="bg-white border border-[#E5E3DC] rounded-lg p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 text-xs">
          <div>
            <div className="font-semibold text-[#1C1B18]">Hiring Index (2022 = 100)</div>
            <p className="mt-1 text-[#57544D] leading-relaxed">
              Every year is indexed to 2022 = 100. An index of 200 means twice as many UK job postings in that discipline compared with 2022.
            </p>
          </div>
          <div>
            <div className="font-semibold text-[#1C1B18]">Quarterly Breakdown</div>
            <p className="mt-1 text-[#57544D] leading-relaxed">
              Illustrates seasonal UK hiring waves: Q1 reflects fresh R&D budgets, while Q3 marks peak BSc/MSc graduate scheme intakes.
            </p>
          </div>
          <div>
            <div className="font-semibold text-[#1C1B18]">Golden Triangle vs Regional</div>
            <p className="mt-1 text-[#57544D] leading-relaxed">
              Compares 25th–75th percentile base salaries across Cambridge, Oxford, and London against regional hubs like Manchester and Edinburgh.
            </p>
          </div>
          <div>
            <div className="font-semibold text-[#1C1B18]">CAGR & Junior %</div>
            <p className="mt-1 text-[#57544D] leading-relaxed">
              CAGR is annualised 10-year job growth; Junior % shows the share of roles open to graduates or early-career scientists.
            </p>
          </div>
        </div>
      )}

      {/* Focal Annual Trajectory + Compact Quarterly Seasonal Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-white border border-[#E5E3DC] rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#1C1B18] inline-flex items-center gap-1.5">
                UK Hiring Trajectory (2022–2026 Baseline, 2027–2035 Modelled)
                <InfoTip
                  label="Explain hiring trajectory"
                  text="Indexed to 2022 = 100 so you can compare relative growth across disciplines. Solid lines show 2022–2026 observed baselines; dashed lines show 2027–2035 modelled estimates."
                />
              </h2>
              <p className="text-xs text-[#78756E]">
                Click a discipline to highlight it; solid lines cover 2022–2026, dashed lines show 2027–2035 estimates
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {SERIES_META.map((s) => {
                const isFocus = s.key === focusedSeries;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setFocusedSeries(s.key)}
                    className={`inline-flex items-center gap-2 px-2.5 py-1 text-xs font-medium rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors cursor-pointer ${
                      isFocus
                        ? 'bg-[#EFF4FF] border-[#BFDBFE] text-[#1E3A8A]'
                        : 'bg-white border-[#D6D3CB] text-[#57544D] hover:text-[#1C1B18]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-0.5 inline-block"
                      style={{ backgroundColor: seriesColor(s.key) }}
                    />
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative">
            <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="w-full h-auto overflow-visible">
              <rect
                x={forecastBoundaryX}
                y={pad.top}
                width={pad.left + plotW - forecastBoundaryX}
                height={plotH}
                fill="#FAF9F6"
              />
              <line
                x1={forecastBoundaryX}
                y1={pad.top}
                x2={forecastBoundaryX}
                y2={pad.top + plotH}
                stroke="#C7C3B8"
                strokeDasharray="3 3"
              />
              <text
                x={forecastBoundaryX + 8}
                y={pad.top + 14}
                fontSize="11"
                fill="#78756E"
                fontFamily="JetBrains Mono, monospace"
              >
                2027–2035 Modelled estimate
              </text>

              {[0, 100, 200, 300, 400].map((tick) => {
                const y = yScale(tick);
                return (
                  <g key={tick}>
                    <line x1={pad.left} y1={y} x2={pad.left + plotW} y2={y} stroke="#E5E3DC" strokeWidth={1} />
                    <text
                      x={pad.left - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill="#78756E"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {hiringTrendSeries.map((pt, idx) => (
                <text
                  key={pt.year}
                  x={xScale(idx)}
                  y={chartHeight - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill={pt.isForecast ? '#78756E' : '#1C1B18'}
                  fontWeight={pt.isForecast ? 400 : 500}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {pt.year}
                </text>
              ))}

              {[
                ...SERIES_META.filter((s) => s.key !== focusedSeries),
                ...SERIES_META.filter((s) => s.key === focusedSeries),
              ].map((s) => {
                const isFocus = s.key === focusedSeries;
                const stroke = seriesColor(s.key);
                const actualPts = hiringTrendSeries.filter((p) => !p.isForecast);
                const forecastPts = hiringTrendSeries.slice(actualPts.length - 1);

                const toPath = (pts: typeof hiringTrendSeries, startOffset: number) =>
                  pts
                    .map((pt, i) => {
                      const x = xScale(startOffset + i);
                      const y = yScale(pt[s.key]);
                      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
                    })
                    .join(' ');

                return (
                  <g key={s.key}>
                    <path
                      d={toPath(actualPts, 0)}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isFocus ? 2.6 : 1.5}
                    />
                    <path
                      d={toPath(forecastPts, actualPts.length - 1)}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isFocus ? 2.4 : 1.4}
                      strokeDasharray="5 4"
                    />
                    {hiringTrendSeries.map((pt, idx) => (
                      <circle
                        key={`${s.key}-${pt.year}`}
                        cx={xScale(idx)}
                        cy={yScale(pt[s.key])}
                        r={hoveredYearIdx === idx ? (isFocus ? 5 : 3.5) : isFocus ? 3 : 2}
                        fill={pt.isForecast ? '#FFFFFF' : stroke}
                        stroke={stroke}
                        strokeWidth={isFocus ? 2 : 1.25}
                      />
                    ))}
                  </g>
                );
              })}

              {hoveredYearIdx !== null && (
                <line
                  x1={xScale(hoveredYearIdx)}
                  y1={pad.top}
                  x2={xScale(hoveredYearIdx)}
                  y2={pad.top + plotH}
                  stroke="#1C1B18"
                  strokeWidth={1}
                  strokeOpacity={0.3}
                />
              )}

              {hiringTrendSeries.map((pt, idx) => {
                const colW = plotW / hiringTrendSeries.length;
                return (
                  <rect
                    key={`hit-${pt.year}`}
                    x={xScale(idx) - colW / 2}
                    y={pad.top}
                    width={colW}
                    height={plotH}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoveredYearIdx(idx)}
                    onMouseLeave={() => setHoveredYearIdx(null)}
                  />
                );
              })}
            </svg>
          </div>

          <div className="mt-3 pt-3 border-t border-[#E5E3DC] flex flex-wrap items-center justify-between gap-2 text-xs min-h-[28px]">
            {hoveredPoint ? (
              <>
                <span className="font-mono font-medium text-[#1C1B18]">
                  {hoveredPoint.year} · {hoveredPoint.isForecast ? 'Forecast' : 'Observed'}
                </span>
                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[#57544D]">
                  <span>AI/Bioinf: {hoveredPoint.aiBioinformatics}</span>
                  <span>CGT: {hoveredPoint.cellGeneTherapy}</span>
                  <span>Reg/HEOR: {hoveredPoint.regulatoryHeor}</span>
                  <span>Wet-Lab: {hoveredPoint.wetLabChem}</span>
                </div>
              </>
            ) : (
              <span className="text-[#78756E]">
                Hover across the chart to inspect annual index values
              </span>
            )}
          </div>
        </section>

        {/* Compact Quarterly Breakdown (2025 Q1 – 2026 Q4) */}
        <section className="lg:col-span-4 bg-white border border-[#E5E3DC] rounded-lg p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1C1B18] inline-flex items-center gap-1.5">
              Quarterly Breakdown
              <InfoTip
                label="Explain quarterly breakdown"
                text="Boundry seasonal estimate illustrating how UK biotech and graduate hiring shifts across quarters (Q1 budget sign-off vs Q3 graduate cohort peak)."
              />
            </h2>
            <p className="text-xs text-[#78756E] mt-0.5">
              Boundry estimate (2025–2026 seasonal model; select a quarter)
            </p>

            <div className="mt-5 grid grid-cols-8 gap-2 items-end h-36 pt-4 border-b border-[#E5E3DC] pb-2">
              {quarterlyBreakdown.map((q, idx) => {
                const isSelected = idx === selectedQuarterIdx;
                const heightPct = Math.round((q.totalIndex / maxQuarterIndex) * 100);
                const shortLabel = q.quarter.replace('20', "'");
                return (
                  <button
                    key={q.quarter}
                    type="button"
                    onClick={() => setSelectedQuarterIdx(idx)}
                    className="flex flex-col items-center justify-end h-full gap-1.5 group rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] cursor-pointer"
                    title={`${q.quarter}: Index ${q.totalIndex}`}
                  >
                    <span className="text-[11px] font-mono tabular-nums text-[#78756E]">
                      {q.totalIndex}
                    </span>
                    <div className="w-full flex-1 flex items-end">
                      <div
                        className={`w-full rounded-t transition-colors ${
                          isSelected
                            ? 'bg-[#1E40AF]'
                            : 'bg-[#D6D3CB] group-hover:bg-[#8C887F]'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span
                      className={`text-[11px] font-mono leading-tight ${
                        isSelected ? 'text-[#1C1B18] font-semibold' : 'text-[#78756E]'
                      }`}
                    >
                      {shortLabel.split(' ')[1]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-between text-[11px] font-mono text-[#78756E] mt-1.5 px-1">
              <span>2025 Q1–Q4</span>
              <span>2026 Q1–Q4</span>
            </div>
          </div>

          <div className="mt-5 p-3.5 bg-[#FAF9F6] border border-[#E5E3DC] rounded-md space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono font-semibold text-[#1C1B18]">{activeQuarter.quarter}</span>
              <span className="font-mono tabular-nums text-[#1E40AF]">
                Index {activeQuarter.totalIndex}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#57544D] font-mono tabular-nums">
              <span>AI/Biotech share: {activeQuarter.biotechAiSharePct}%</span>
              <span>Grad share: {activeQuarter.gradSharePct}%</span>
            </div>
            <p className="text-[#57544D] leading-relaxed">{activeQuarter.note}</p>
          </div>
        </section>
      </div>

      {/* Salary Bands (5 cols) + Sub-Sector Table (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white border border-[#E5E3DC] rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#1C1B18] inline-flex items-center gap-1.5">
                  UK Base Salary Bands (GBP)
                  <InfoTip
                    label="Explain salary bands"
                    text="Modelled 25th to 75th percentile full-experience UK base salary bands in GBP. These sit higher than the Cluster Map's disclosed-only median because direct biotech ATS boards rarely publish senior pay ranges."
                  />
                </h2>
                <p className="text-xs text-[#78756E]">
                  Modelled P25–P75 full-experience bands · live sample n = {liveSalarySample.totalDisclosed} disclosed roles
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#F3F2EE] rounded-md border border-[#E5E3DC]">
                {(['both', 'goldenTriangle', 'regional'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setSalaryRegion(mode)}
                    className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      salaryRegion === mode
                        ? 'bg-white text-[#1C1B18]'
                        : 'text-[#57544D] hover:text-[#1C1B18]'
                    }`}
                  >
                    {mode === 'both' ? 'Compare' : mode === 'goldenTriangle' ? 'Golden Tri.' : 'Regional'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {salaryBenchmarks.map((row) => {
                const maxScale = 115000;
                const toPct = (v: number) => `${Math.min(100, (v / maxScale) * 100).toFixed(1)}%`;
                const liveStats = liveSalarySample.byFamily[row.roleFamily];
                return (
                  <div key={row.roleFamily} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-[#1C1B18]">
                        {row.roleFamily}{' '}
                        <span className="font-mono font-normal text-[#78756E]">
                          (n = {liveStats?.n ?? 0})
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-[#15803D] shrink-0">
                        +{row.yoyChangePct}% YoY
                      </span>
                    </div>

                    <div className="relative h-5 bg-[#F3F2EE] rounded overflow-hidden">
                      {(salaryRegion === 'both' || salaryRegion === 'goldenTriangle') && (
                        <div
                          className="absolute top-1 h-1.5 bg-[#1E40AF] rounded-xs"
                          style={{
                            left: toPct(row.gtP25),
                            width: toPct(row.gtP75 - row.gtP25),
                          }}
                        />
                      )}
                      {(salaryRegion === 'both' || salaryRegion === 'regional') && (
                        <div
                          className={`absolute ${salaryRegion === 'both' ? 'bottom-1' : 'top-1.5'} h-1.5 bg-[#78756E] rounded-xs`}
                          style={{
                            left: toPct(row.regP25),
                            width: toPct(row.regP75 - row.regP25),
                          }}
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#78756E]">
                      {salaryRegion !== 'regional' && (
                        <span>GT Modelled: £{row.gtMedian.toLocaleString('en-GB')}</span>
                      )}
                      {salaryRegion !== 'goldenTriangle' && (
                        <span>Reg Modelled: £{row.regMedian.toLocaleString('en-GB')}</span>
                      )}
                      {liveStats && liveStats.n > 0 && (
                        <span>Disclosed Med: £{liveStats.median.toLocaleString('en-GB')}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-5 pt-3 border-t border-[#E5E3DC] flex items-center gap-5 text-xs text-[#57544D]">
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-1.5 bg-[#1E40AF] inline-block rounded-xs" />
              Golden Triangle
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-1.5 bg-[#78756E] inline-block rounded-xs" />
              Regional Hubs
            </span>
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E3DC]">
            <h2 className="text-base font-semibold text-[#1C1B18] inline-flex items-center gap-1.5">
              Sub-Sector Growth & Entry-Level Share
              <InfoTip
                label="Explain sub-sector table"
                text="Share = % of total UK life science vacancies. 10y CAGR = projected annual growth through 2035. Junior % = proportion open to graduates/entry-level."
              />
            </h2>
            <p className="text-xs text-[#78756E]">
              Boundry estimate: share of UK postings, modelled 10-year CAGR, and junior hiring share
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F3F2EE] border-b border-[#E5E3DC] font-medium text-[#57544D]">
                  <th className="py-3 px-4">Sub-Sector</th>
                  <th className="py-3 px-3 text-right">Share</th>
                  <th className="py-3 px-3 text-right">Modelled 10y CAGR</th>
                  <th className="py-3 px-3 text-right">Junior %</th>
                  <th className="py-3 px-4">Momentum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E3DC]">
                {subSectorForecasts.map((item) => (
                  <tr key={item.subSector} className="hover:bg-[#FAF9F6]">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1C1B18]">{item.subSector}</div>
                      <div className="text-[#78756E] mt-0.5">{item.driverNote}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#57544D]">
                      {item.ukSharePct}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-[#1E40AF]">
                      +{item.cagr2025_2035Pct}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#57544D]">
                      {item.juniorSharePct}%
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-medium">
                      <span
                        className={
                          item.capitalMomentum === 'Accelerating'
                            ? 'text-[#15803D]'
                            : item.capitalMomentum === 'Steady'
                            ? 'text-[#57544D]'
                            : 'text-[#B45309]'
                        }
                      >
                        {item.capitalMomentum}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Compact 2026-2035 Skill Shifts */}
      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-semibold text-[#1C1B18] inline-flex items-center gap-1.5">
              Key 2026–2035 Skill Shifts
              <InfoTip
                label="Explain skill shifts"
                text="Boundry estimate based on UK biotech job specification keyword velocity, Europe PMC UK publications, UKRI grants, and MHRA/BIA/NICE primary guidance. Negative values indicate work consolidating into automated platforms."
              />
            </h2>
            <p className="text-xs text-[#78756E]">
              Monthly-calibrated estimate: Europe PMC UK research velocity ({forecast?.sourceSignals?.europePmcTopicsEvaluated ?? 6} domains), UKRI grants, and live job keyword frequency.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#F3F2EE] rounded-md border border-[#E5E3DC]">
            {(['All', '2025–2028', '2028–2035'] as const).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizonFilter(h)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  horizonFilter === h
                    ? 'bg-white text-[#1C1B18]'
                    : 'text-[#57544D] hover:text-[#1C1B18]'
                }`}
              >
                {h === '2025–2028' ? '2026–2028' : h}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
          {filteredSkills.map((sk) => (
            <div key={sk.skill} className="pb-3 border-b border-[#E5E3DC]">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-medium text-[#1C1B18]">{sk.skill}</div>
                <span
                  className={`font-mono tabular-nums text-xs font-semibold shrink-0 ${
                    sk.demandDelta2035Pct >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }`}
                >
                  {sk.demandDelta2035Pct >= 0 ? `+${sk.demandDelta2035Pct}%` : `${sk.demandDelta2035Pct}%`}
                </span>
              </div>
              <div className="mt-0.5 text-xs text-[#78756E]">
                {sk.roleFamily} · {sk.horizon === '2025–2028' ? '2026–2028' : sk.horizon} · Modelled estimate
              </div>
              <p className="mt-1 text-xs text-[#57544D]">{sk.implication}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Primary Sources & Citations */}
      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          Primary Evidence &amp; Model Citations
        </h2>
        <p className="text-xs text-[#57544D]">
          Sector rationales, regulatory drivers, and monthly model inputs are anchored to the following public UK and biomedical sources:
        </p>
        <ol className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs text-[#57544D] list-decimal pl-5 leading-relaxed">
          <li>
            <strong className="text-[#1C1B18]">MHRA AI Airlock:</strong> Medicines &amp; Healthcare products Regulatory Agency —{' '}
            <a
              href="https://www.gov.uk/government/collections/ai-airlock-regulatory-sandbox-for-ai-medical-devices"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              Regulatory sandbox for AI as a Medical Device (gov.uk)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">NHS Genomic Medicine Service:</strong> NHS England —{' '}
            <a
              href="https://www.england.nhs.uk/genomics/nhs-genomic-med-service/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              NHS GMS strategy &amp; national genomic test directory (england.nhs.uk)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">NICE RWE Framework (ECD9):</strong> National Institute for Health and Care Excellence —{' '}
            <a
              href="https://www.nice.org.uk/corporate/ecd9"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              Real-world evidence framework &amp; CPRD appraisal guidance (nice.org.uk)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">ONS Average Weekly Earnings (KAC3):</strong> Office for National Statistics —{' '}
            <a
              href="https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kac3/lms"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              Whole-economy YoY wage growth timeseries (ons.gov.uk)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">Europe PMC Research Velocity:</strong> EMBL-EBI —{' '}
            <a
              href="https://europepmc.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              UK-affiliated biomedical publication counts (europepmc.org)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">UKRI Gateway to Research:</strong> UK Research &amp; Innovation —{' '}
            <a
              href="https://gtr.ukri.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              Funded life science &amp; cell therapy grants (gtr.ukri.org)
            </a>
          </li>
          <li>
            <strong className="text-[#1C1B18]">Sector Benchmarks:</strong> BioIndustry Association (BIA) —{' '}
            <a
              href="https://www.bioindustry.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              UK Biotech Financing reports
            </a>{' '}
            &amp; OLS / ABPI Bioscience and Health Technology Sector Statistics.
          </li>
        </ol>
      </section>

      <div className="bg-white border border-[#E5E3DC] rounded-lg p-4 text-xs text-[#57544D] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="font-semibold text-[#1C1B18]">Cite this data: </span>
          Boundry UK Market Forecast ({formatLongGmtDate(lastSyncAt)}),{' '}
          <span className="font-mono text-[#1C1B18]">https://boundry.space/market-forecast</span> ·{' '}
          <a
            href="/data/uk-life-science-salary-benchmarks.csv"
            className="text-[#1E40AF] underline"
          >
            Salary Benchmarks CSV
          </a>
        </div>
        {onOpenMethodology && (
          <a
            href="/methodology"
            onClick={(e) => {
              e.preventDefault();
              onOpenMethodology();
            }}
            className="text-[#1E40AF] font-medium hover:underline shrink-0"
          >
            Scope &amp; Method
          </a>
        )}
      </div>
    </div>
  );
};
