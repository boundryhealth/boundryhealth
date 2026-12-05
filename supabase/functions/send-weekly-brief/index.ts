// Supabase Edge Function: send-weekly-brief
// Scheduled every Monday at 07:00 GMT via Supabase pg_cron + pg_net.
// Naive-design editorial newsletter featuring:
//   1. Top 10 live UK life science roles from boundry.space/data/live-snapshot.json
//   2. 3 life science job market forecast headlines
//   3. Embedded hiring index chart (2022-2035) rendered cleanly for email clients
//
// Required Edge Function Secrets:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   RESEND_API_KEY
//   NEWSLETTER_FROM_EMAIL (e.g. "Boundry UK <brief@boundry.space>")
//   CRON_SECRET (shared bearer token verified on invocation)

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

interface SnapshotJob {
  id: string;
  title: string;
  employer: string;
  clusterName: string;
  roleFamily: string;
  seniority: string;
  salaryMinGbp: number | null;
  salaryMaxGbp: number | null;
  daysOpen: number;
  applyUrl?: string;
}

interface SnapshotPayload {
  lastSyncAt: string;
  vacancies: SnapshotJob[];
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isAnnualSalary(min: number | null, max: number | null): boolean {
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

function formatGbp(min: number | null, max: number | null): string {
  if (!isAnnualSalary(min, max)) return 'Undisclosed';
  const lo = Math.round(min as number);
  const hi = Math.round(max as number);
  if (lo === hi) return `£${lo.toLocaleString('en-GB')}`;
  return `£${lo.toLocaleString('en-GB')}–£${hi.toLocaleString('en-GB')}`;
}

function buildForecastChartUrl(
  series?: Array<{
    year: number;
    isForecast: boolean;
    aiBioinformatics: number;
    cellGeneTherapy: number;
    regulatoryHeor: number;
    wetLabChem: number;
  }>,
  leadCagrPct = 14.8,
  cgtCagrPct = 10.8,
  regCagrPct = 6.7,
  wetCagrPct = 2.6
): string {
  // Crisp naive-editorial Chart.js PNG rendered at 2x DPI via QuickChart so Gmail/Apple Mail/Outlook display it reliably
  const pts =
    series && series.length > 0
      ? series
      : [
          { year: 2022, isForecast: false, aiBioinformatics: 100, cellGeneTherapy: 100, regulatoryHeor: 100, wetLabChem: 100 },
          { year: 2023, isForecast: false, aiBioinformatics: 112, cellGeneTherapy: 108, regulatoryHeor: 106, wetLabChem: 93 },
          { year: 2024, isForecast: false, aiBioinformatics: 129, cellGeneTherapy: 116, regulatoryHeor: 114, wetLabChem: 89 },
          { year: 2025, isForecast: false, aiBioinformatics: 154, cellGeneTherapy: 128, regulatoryHeor: 124, wetLabChem: 91 },
          { year: 2026, isForecast: false, aiBioinformatics: 181, cellGeneTherapy: 141, regulatoryHeor: 136, wetLabChem: 94 },
          { year: 2027, isForecast: true, aiBioinformatics: 208, cellGeneTherapy: 156, regulatoryHeor: 148, wetLabChem: 96 },
          { year: 2028, isForecast: true, aiBioinformatics: 236, cellGeneTherapy: 173, regulatoryHeor: 160, wetLabChem: 98 },
          { year: 2030, isForecast: true, aiBioinformatics: 289, cellGeneTherapy: 209, regulatoryHeor: 185, wetLabChem: 101 },
          { year: 2032, isForecast: true, aiBioinformatics: 338, cellGeneTherapy: 244, regulatoryHeor: 208, wetLabChem: 103 },
          { year: 2035, isForecast: true, aiBioinformatics: 405, cellGeneTherapy: 292, regulatoryHeor: 238, wetLabChem: 106 },
        ];

  const config = {
    type: 'line',
    data: {
      labels: pts.map((p) => (p.isForecast ? `${p.year}*` : String(p.year))),
      datasets: [
        {
          label: `AI & Bioinformatics (+${leadCagrPct}% CAGR)`,
          data: pts.map((p) => p.aiBioinformatics),
          borderColor: '#1E40AF',
          backgroundColor: 'rgba(30,64,175,0.08)',
          borderWidth: 2.5,
          pointRadius: 2.5,
          fill: true,
          tension: 0.25,
        },
        {
          label: `Cell & Gene Therapy (+${cgtCagrPct}% CAGR)`,
          data: pts.map((p) => p.cellGeneTherapy),
          borderColor: '#1C1B18',
          borderWidth: 2,
          pointRadius: 2,
          fill: false,
          tension: 0.25,
        },
        {
          label: `Regulatory & HEOR (+${regCagrPct}% CAGR)`,
          data: pts.map((p) => p.regulatoryHeor),
          borderColor: '#78756E',
          borderDash: [4, 3],
          borderWidth: 1.75,
          pointRadius: 0,
          fill: false,
          tension: 0.25,
        },
        {
          label: `Wet-Lab Chemistry (+${wetCagrPct}% CAGR)`,
          data: pts.map((p) => p.wetLabChem),
          borderColor: '#B5B1A7',
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
          tension: 0.25,
        },
      ],
    },
    options: {
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, font: { size: 10 }, color: '#3E3C37' },
        },
        title: {
          display: true,
          text: 'UK Life Science Hiring Index (2022 = 100 · *Modelled 2027–2035)',
          color: '#1C1B18',
          font: { size: 12, weight: 'bold' },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#57544D', font: { size: 10 } } },
        y: {
          beginAtZero: true,
          grid: { color: '#E5E3DC' },
          ticks: { color: '#57544D', font: { size: 10 } },
        },
      },
    },
  };

  return `https://quickchart.io/chart?w=560&h=290&bkg=%23FAF9F6&devicePixelRatio=2&c=${encodeURIComponent(
    JSON.stringify(config)
  )}`;
}

function buildNaiveNewsletterHtml(params: {
  top10: SnapshotJob[];
  totalVacancies: number;
  medianDisclosedGbp: number;
  disclosedCount: number;
  issueDateGmt: string;
  forecastMonthLabel: string;
  listPreference: string;
  unsubscribeUrl: string;
  chartUrl: string;
  headlines: Array<{ title: string; summary: string }>;
}): string {
  const {
    top10,
    totalVacancies,
    medianDisclosedGbp,
    disclosedCount,
    issueDateGmt,
    forecastMonthLabel,
    listPreference,
    unsubscribeUrl,
    chartUrl,
    headlines,
  } = params;

  // Unified single Weekly Brief: always include both UK roles and Market Forecast
  const showJobs = true;
  const showForecast = true;

  const rolesRows = top10
    .map((job, idx) => {
      const link = job.applyUrl || 'https://boundry.space/cluster-map';
      const salaryLabel = formatGbp(job.salaryMinGbp, job.salaryMaxGbp);
      return `<tr>
        <td style="padding:10px 8px;border-bottom:1px solid #E5E3DC;vertical-align:top;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#78756E;width:24px;">${String(
          idx + 1
        ).padStart(2, '0')}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #E5E3DC;vertical-align:top;">
          <a href="${escapeHtml(
            link
          )}" style="font-size:13px;font-weight:600;color:#1C1B18;text-decoration:underline;">${escapeHtml(
        job.title
      )}</a>
          <div style="margin-top:2px;font-size:12px;color:#57544D;">${escapeHtml(
            job.employer
          )} &middot; ${escapeHtml(job.clusterName)} &middot; ${escapeHtml(job.roleFamily)}</div>
        </td>
        <td style="padding:10px 8px;border-bottom:1px solid #E5E3DC;vertical-align:top;text-align:right;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#1E40AF;font-weight:600;">${escapeHtml(
          salaryLabel
        )}</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en-GB">
<body style="margin:0;padding:24px 12px;background:#FAF9F6;color:#1C1B18;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #1C1B18;">
    <!-- Naive Masthead -->
    <tr>
      <td style="padding:20px 24px;border-bottom:1px solid #1C1B18;background:#FAF9F6;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="vertical-align:middle;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding-right:10px;vertical-align:middle;">
                    <img src="https://boundry.space/assets/aistudio/image0_c88c1611.png" alt="Boundry logo" width="28" height="28" style="display:block;width:28px;height:28px;border:0;" />
                  </td>
                  <td style="vertical-align:middle;font-size:16px;font-weight:700;letter-spacing:-0.01em;color:#1C1B18;">Boundry</td>
                </tr>
              </table>
            </td>
            <td style="vertical-align:middle;text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#57544D;">MONDAY BRIEF &middot; ${escapeHtml(
              issueDateGmt
            )}</td>
          </tr>
        </table>
        <div style="margin-top:10px;font-size:13px;color:#57544D;line-height:1.5;">
          ${totalVacancies} verified UK life science roles active today &middot; Median disclosed pay: <strong style="color:#1C1B18;">£${medianDisclosedGbp.toLocaleString(
    'en-GB'
  )}</strong> (n=${disclosedCount})
        </div>
      </td>
    </tr>

    ${
      showJobs
        ? `<!-- Section 1: Top 10 Roles -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">01 / CLUSTER MAP</div>
        <h2 style="margin:0 0 12px;font-size:17px;font-weight:600;color:#1C1B18;">Top 10 UK Life Science Roles This Week</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #1C1B18;">
          ${rolesRows}
        </table>
        <div style="margin-top:14px;">
          <a href="https://boundry.space/cluster-map" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Browse all ${totalVacancies} UK roles on the Cluster Map &rarr;</a>
        </div>
      </td>
    </tr>`
        : ''
    }

    ${
      showForecast
        ? `<!-- Section 2: 3 Market Forecast Headlines -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">02 / MARKET FORECAST &amp; WEEKLY SNAPSHOT</div>
        <h2 style="margin:0 0 6px;font-size:17px;font-weight:600;color:#1C1B18;">3 UK Life Science Job Market Headlines</h2>
        <div style="margin:0 0 12px;font-size:11px;color:#78756E;">Headlines 1–2 calibrated monthly (${escapeHtml(
          forecastMonthLabel
        )} ONS/Europe PMC/UKRI); Headline 3 updated every Monday from live roles.</div>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          ${headlines
            .slice(0, 3)
            .map(
              (h, idx) => `${idx > 0 ? '<tr><td style="height:8px;"></td></tr>' : ''}
          <tr>
            <td style="padding:10px 12px;background:#FAF9F6;border:1px solid #E5E3DC;">
              <div style="font-size:13px;font-weight:600;color:#1C1B18;">${idx + 1}. ${escapeHtml(h.title)}</div>
              <div style="margin-top:3px;font-size:12px;color:#57544D;line-height:1.5;">${escapeHtml(h.summary)}</div>
            </td>
          </tr>`
            )
            .join('\n')}
        </table>
      </td>
    </tr>

    <!-- Section 3: Embedded Hiring Index Graph -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#78756E;margin-bottom:8px;">03 / 2022–2035 HIRING TRAJECTORY (BOUNDRY ESTIMATE &middot; CALIBRATED MONTHLY ${escapeHtml(
          forecastMonthLabel
        )})</div>
        <img src="${chartUrl}" alt="UK Life Science Hiring Index 2022 to 2035 chart" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:1px solid #E5E3DC;background:#FAF9F6;" />
        <div style="margin-top:10px;">
          <a href="https://boundry.space/market-forecast" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Inspect interactive salary &amp; forecast charts &rarr;</a>
        </div>
      </td>
    </tr>`
        : ''
    }

    <!-- Forward to a colleague -->
    <tr>
      <td style="padding:16px 24px;border-bottom:1px solid #E5E3DC;background:#FFFFFF;font-size:12px;color:#3E3C37;line-height:1.5;">
        <strong style="color:#1C1B18;">Forward to a colleague:</strong> Know a UK graduate, postdoc, or biotech hiring lead tracking 2026–2035 pay bands? Forward this Monday brief or share <a href="https://boundry.space/#weekly-brief" style="color:#1E40AF;text-decoration:underline;">boundry.space/#weekly-brief</a>.
      </td>
    </tr>

    <!-- Footer -->
    <tr>
      <td style="padding:16px 24px;font-size:11px;color:#78756E;line-height:1.6;">
        <div>Boundry (United Kingdom) &middot; UK life science jobs, cluster salaries and hiring forecast &middot; Contact: <a href="mailto:boundryhealth@gmail.com" style="color:#78756E;text-decoration:underline;">boundryhealth@gmail.com</a></div>
        <div style="margin-top:4px;">
          Boundry Weekly Brief (Jobs + Market Forecast) &middot; <a href="${unsubscribeUrl}" style="color:#1C1B18;text-decoration:underline;">Unsubscribe in one click</a> &middot; <a href="https://boundry.space/privacy" style="color:#78756E;text-decoration:underline;">Privacy &amp; UK GDPR</a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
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

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const cronSecret = (Deno.env.get('CRON_SECRET') || '').trim();
  if (!cronSecret) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing CRON_SECRET' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !timingSafeEqual(token, cronSecret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  let reqBody: { testEmail?: string } = {};
  try {
    reqBody = (await req.json()) as { testEmail?: string };
  } catch {
    reqBody = {};
  }
  const testEmail =
    typeof reqBody?.testEmail === 'string' ? reqBody.testEmail.trim().toLowerCase() : '';

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim().replace(/^["']|["']$/g, '');
  const fromEmail = (
    Deno.env.get('NEWSLETTER_FROM_EMAIL') || 'Boundry <brief@boundry.space>'
  )
    .trim()
    .replace(/^["']|["']$/g, '');

  if (!supabaseUrl || !serviceKey || !resendKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Missing required environment secrets' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 1. Fetch latest snapshot + monthly forecast model from boundry.space (bypass CDN cache)
  const cacheBust = Date.now();
  const [snapRes, forecastRes] = await Promise.all([
    fetch(`https://boundry.space/data/live-snapshot.json?t=${cacheBust}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }),
    fetch(`https://boundry.space/data/live-forecast.json?t=${cacheBust}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }).catch(() => null),
  ]);
  if (!snapRes.ok) {
    return new Response(JSON.stringify({ ok: false, error: 'Could not fetch live-snapshot.json' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const snap = (await snapRes.json()) as SnapshotPayload;
  const forecastJson =
    forecastRes && forecastRes.ok
      ? ((await forecastRes.json().catch(() => null)) as {
          generatedMonth?: string;
          hiringTrendSeries?: Array<{
            year: number;
            isForecast: boolean;
            aiBioinformatics: number;
            cellGeneTherapy: number;
            regulatoryHeor: number;
            wetLabChem: number;
          }>;
          subSectorForecasts?: Array<{ subSector: string; cagr2025_2035Pct: number }>;
          headlines?: Array<{ title: string; summary: string }>;
        } | null)
      : null;

  const vacancies = Array.isArray(snap.vacancies) ? snap.vacancies : [];

  const salaries = vacancies
    .filter((j) => isAnnualSalary(j.salaryMinGbp, j.salaryMaxGbp))
    .map((j) => ((j.salaryMinGbp as number) + (j.salaryMaxGbp as number)) / 2)
    .sort((a, b) => a - b);
  const medianDisclosedGbp =
    salaries.length > 0 ? Math.round(salaries[Math.floor(salaries.length / 2)]) : 0;

  // Compute weekly live pulse metrics directly from live-snapshot.json so Headline #3 updates every Monday
  const clusterCounts = new Map<string, number>();
  const familyCounts = new Map<string, number>();
  let entryCount = 0;
  for (const v of vacancies) {
    const cname = (v.clusterName || 'UK Remote / National').trim();
    clusterCounts.set(cname, (clusterCounts.get(cname) || 0) + 1);
    const fname = (v.roleFamily || 'Life Science').trim();
    familyCounts.set(fname, (familyCounts.get(fname) || 0) + 1);
    if (/(entry|graduate|junior|intern)/i.test(v.seniority || '')) {
      entryCount += 1;
    }
  }
  const namedClusters = [...clusterCounts.entries()].filter(
    ([name]) => !/unspecified|remote\s*\/\s*national/i.test(name)
  );
  const topCluster = (namedClusters.length > 0 ? namedClusters : [...clusterCounts.entries()]).sort(
    (a, b) => b[1] - a[1]
  )[0];
  const topFamily = [...familyCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const entryPct = vacancies.length > 0 ? Math.round((entryCount / vacancies.length) * 100) : 0;
  const transparencyPct =
    vacancies.length > 0 ? Math.round((salaries.length / vacancies.length) * 100) : 0;

  const weeklyPulseHeadline = {
    title: topCluster
      ? `${topCluster[0]} leads this week with ${topCluster[1]} open roles (${entryPct}% entry-level UK-wide)`
      : `Weekly snapshot tracks ${vacancies.length} open UK life science roles`,
    summary: `${vacancies.length} active UK roles tracked this Monday; ${
      topFamily ? `${topFamily[0]} leads hiring (${topFamily[1]} roles) and ` : ''
    }${transparencyPct}% of listings disclose GBP pay (median £${medianDisclosedGbp.toLocaleString(
      'en-GB'
    )}, n=${salaries.length}).`,
  };

  const defaultHeadlines = [
    {
      title: 'AI & Bioinformatics leads 10-year hiring growth (+15.4% CAGR)',
      summary:
        'Modelled demand climbs toward index 422 by 2035, with Golden Triangle P25–P75 pay reaching £57k–£103k.',
    },
    {
      title: 'Cell & Gene Therapy biomanufacturing expands outside London (+10.8% CAGR)',
      summary:
        'Commercial CAR-T and GMP scale-up in Stevenage, Oxford, and Edinburgh anchors UK regional ATMP hiring.',
    },
  ];
  const macroHeadlines =
    Array.isArray(forecastJson?.headlines) && forecastJson.headlines.length >= 2
      ? forecastJson.headlines.slice(0, 2)
      : defaultHeadlines;
  const activeHeadlines = [...macroHeadlines, weeklyPulseHeadline];

  const seriesPts = forecastJson?.hiringTrendSeries;
  const computeSeriesCagr = (key: 'regulatoryHeor' | 'wetLabChem', fallback: number): number => {
    if (!seriesPts || seriesPts.length < 2) return fallback;
    const pStart = seriesPts.find((p) => p.year === 2025) ?? seriesPts[0];
    const pEnd = seriesPts[seriesPts.length - 1];
    const span = pEnd.year - pStart.year;
    if (span <= 0 || pStart[key] <= 0) return fallback;
    return Math.round((Math.pow(pEnd[key] / pStart[key], 1 / span) - 1) * 1000) / 10;
  };

  const aiCagr =
    forecastJson?.subSectorForecasts?.find((s) => s.subSector.includes('AI'))?.cagr2025_2035Pct ?? 15.4;
  const cgtCagr =
    forecastJson?.subSectorForecasts?.find((s) => s.subSector.includes('Cell'))?.cagr2025_2035Pct ?? 10.8;
  const regCagr = computeSeriesCagr('regulatoryHeor', 6.7);
  const wetCagr =
    forecastJson?.subSectorForecasts?.find((s) => s.subSector.includes('Wet Lab'))?.cagr2025_2035Pct ??
    computeSeriesCagr('wetLabChem', 2.6);

  const chartUrl = buildForecastChartUrl(seriesPts, aiCagr, cgtCagr, regCagr, wetCagr);
  const forecastMonthLabel = forecastJson?.generatedMonth || 'Monthly';

  // Rank Top 10: prefer recent + graduate/mid roles with disclosed annual salary
  const top10 = [...vacancies]
    .sort((a, b) => {
      const aHasPay = isAnnualSalary(a.salaryMinGbp, a.salaryMaxGbp) ? 1 : 0;
      const bHasPay = isAnnualSalary(b.salaryMinGbp, b.salaryMaxGbp) ? 1 : 0;
      if (aHasPay !== bHasPay) return bHasPay - aHasPay;
      if (a.daysOpen !== b.daysOpen) return a.daysOpen - b.daysOpen;
      return (bHasPay ? b.salaryMaxGbp ?? 0 : 0) - (aHasPay ? a.salaryMaxGbp ?? 0 : 0);
    })
    .slice(0, 10);

  const issueDateGmt = new Date(snap.lastSyncAt || Date.now()).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'GMT',
  });

  // 2. Load confirmed, active subscribers (or a single target when testEmail is passed)
  const supabase = createClient(supabaseUrl, serviceKey);
  let subscribers: Array<{
    email: string;
    list_preference: string | null;
    unsubscribe_token: string;
  }> = [];

  if (testEmail) {
    const { data: singleSub, error: singleErr } = await supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, unsubscribe_token')
      .eq('email', testEmail)
      .maybeSingle();

    if (singleErr) {
      return new Response(JSON.stringify({ ok: false, error: singleErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!singleSub) {
      return new Response(
        JSON.stringify({ ok: false, error: `No subscriber found for ${testEmail}` }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }
    subscribers = [singleSub];
  } else {
    const { data: allSubs, error } = await supabase
      .from('newsletter_subscribers')
      .select('email, list_preference, unsubscribe_token')
      .eq('confirmed', true)
      .is('unsubscribed_at', null);

    if (error) {
      return new Response(JSON.stringify({ ok: false, error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    subscribers = allSubs ?? [];
  }

  let sentCount = 0;
  const errors: string[] = [];
  for (const sub of subscribers) {
    const unsubscribeUrl = `https://boundry.space/?unsubscribe=${encodeURIComponent(
      sub.unsubscribe_token
    )}`;
    const html = buildNaiveNewsletterHtml({
      top10,
      totalVacancies: vacancies.length,
      medianDisclosedGbp,
      disclosedCount: salaries.length,
      issueDateGmt,
      forecastMonthLabel,
      listPreference: sub.list_preference || 'Both',
      unsubscribeUrl,
      chartUrl,
      headlines: activeHeadlines,
    });

    const mailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        reply_to: 'boundryhealth@gmail.com',
        to: [sub.email],
        subject: `Boundry Monday Brief: Top 10 UK roles & market forecast (${issueDateGmt})`,
        html,
        headers: {
          'List-Unsubscribe': `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    });

    if (mailRes.ok) {
      sentCount += 1;
    } else {
      const errText = await mailRes.text().catch(() => '');
      errors.push(`HTTP ${mailRes.status}: ${errText.slice(0, 220)}`);
    }
  }

  return new Response(
    JSON.stringify({
      ok: errors.length === 0,
      sentCount,
      totalEligible: subscribers?.length ?? 0,
      ...(errors.length > 0 ? { errors } : {}),
    }),
    {
      status: errors.length > 0 && sentCount === 0 ? 502 : 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
});
