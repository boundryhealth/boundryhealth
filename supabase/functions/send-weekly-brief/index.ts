// Supabase Edge Function: send-weekly-brief
// Scheduled every Monday at 07:00 GMT via Supabase pg_cron + pg_net.
// Editorial Monday Brief featuring:
//   01 / CLUSTER MAP: Top 5 live UK life science roles from boundry.space/data/live-snapshot.json
//   02 / MARKET FORECAST & WEEKLY SNAPSHOT: 3 concise UK life science job market headlines
//   03 / BOUNDRY INTELLIGENCE: Latest weekly blog & data visual from Supabase intelligence_posts (with fallback)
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

interface IntelligencePostRow {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body: string;
  image_url: string | null;
  published_at: string;
}

interface IntelligenceEmailData {
  hasFreshPost: boolean;
  latestPost: {
    title: string;
    slug: string;
    url: string;
    publishedLabel: string;
    hook: string;
    imageUrl: string | null;
  } | null;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `https://boundry.space${trimmed}`;
  return null;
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

function formatGbpRange(min: number | null, max: number | null): string {
  if (!isAnnualSalary(min, max)) return 'Undisclosed';
  const lo = Math.round(min as number);
  const hi = Math.round(max as number);
  if (lo === hi) return `£${lo.toLocaleString('en-GB')}`;
  return `£${lo.toLocaleString('en-GB')}–£${hi.toLocaleString('en-GB')}`;
}

function normalizeSalaryStrings(text: string): string {
  // Normalise any "£57k-£103k" or "£47,950 - £56,860" ranges to clean "£47,950–£56,860"
  return text
    .replace(/£(\d+)\s*[kK]\s*[-–—]\s*£(\d+)\s*[kK]/g, (_, a, b) => {
      const lo = Number(a) * 1000;
      const hi = Number(b) * 1000;
      return `£${lo.toLocaleString('en-GB')}–£${hi.toLocaleString('en-GB')}`;
    })
    .replace(/£([\d,]+)\s*[-–—]\s*£([\d,]+)/g, (_, a, b) => `£${a}–£${b}`);
}

function buildHookFromBody(summary: string | null, body: string): string {
  if (summary && summary.trim()) {
    return normalizeSalaryStrings(summary.trim());
  }
  const stripped = body
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= 210) return normalizeSalaryStrings(stripped);
  return normalizeSalaryStrings(`${stripped.slice(0, 207).trim()}...`);
}

function formatUkShortDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'This week';
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'GMT',
  });
}

function buildMondayBriefHtml(params: {
  top5: SnapshotJob[];
  totalVacancies: number;
  medianDisclosedGbp: number;
  disclosedCount: number;
  issueDateGmt: string;
  forecastMonthLabel: string;
  unsubscribeUrl: string;
  headlines: Array<{ title: string; summary: string }>;
  intelligence: IntelligenceEmailData;
}): string {
  const {
    top5,
    totalVacancies,
    medianDisclosedGbp,
    disclosedCount,
    issueDateGmt,
    forecastMonthLabel,
    unsubscribeUrl,
    headlines,
    intelligence,
  } = params;

  const rolesRows = top5
    .map((job, idx) => {
      const link = sanitizeHttpUrl(job.applyUrl) || 'https://boundry.space/cluster-map';
      const salaryLabel = formatGbpRange(job.salaryMinGbp, job.salaryMaxGbp);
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
          <div style="margin-top:3px;font-size:12px;color:#57544D;line-height:1.4;">${escapeHtml(
            job.employer
          )} &middot; ${escapeHtml(job.clusterName)} &middot; ${escapeHtml(job.roleFamily)}</div>
        </td>
        <td style="padding:10px 8px;border-bottom:1px solid #E5E3DC;vertical-align:top;text-align:right;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#1E40AF;font-weight:600;">${escapeHtml(
          salaryLabel
        )}</td>
      </tr>`;
    })
    .join('\n');

  const headlinesHtml = headlines
    .slice(0, 3)
    .map(
      (h, idx) => `${idx > 0 ? '<tr><td style="height:8px;"></td></tr>' : ''}
      <tr>
        <td style="padding:10px 12px;background:#FAF9F6;border:1px solid #E5E3DC;">
          <div style="font-size:13px;font-weight:600;color:#1C1B18;">${idx + 1}. ${escapeHtml(
            normalizeSalaryStrings(h.title)
          )}</div>
          <div style="margin-top:3px;font-size:12px;color:#57544D;line-height:1.5;">${escapeHtml(
            normalizeSalaryStrings(h.summary)
          )}</div>
        </td>
      </tr>`
    )
    .join('\n');

  let intelligenceHtml = '';
  if (intelligence.hasFreshPost && intelligence.latestPost) {
    const post = intelligence.latestPost;
    intelligenceHtml = `<!-- Section 03: Boundry Intelligence (Latest Weekly Edition) -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">03 / BOUNDRY INTELLIGENCE</div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#78756E;margin-bottom:6px;">${escapeHtml(
          post.publishedLabel
        )} &middot; Weekly Blog &amp; Data Visual</div>
        <h2 style="margin:0 0 8px;font-size:17px;font-weight:600;line-height:1.35;">
          <a href="${escapeHtml(
            post.url
          )}" style="color:#1C1B18;text-decoration:underline;">${escapeHtml(post.title)}</a>
        </h2>
        <p style="margin:0 0 14px;font-size:13px;color:#3E3C37;line-height:1.55;">${escapeHtml(
          post.hook
        )}</p>
        ${
          post.imageUrl
            ? `<div style="margin-bottom:14px;">
          <a href="${escapeHtml(post.url)}" style="display:block;text-decoration:none;">
            <img src="${escapeHtml(post.imageUrl)}" alt="${escapeHtml(
                post.title
              )} data visual" width="572" style="display:block;width:100%;max-width:572px;height:auto;border:1px solid #E5E3DC;background:#FFFFFF;" />
          </a>
        </div>`
            : ''
        }
        <div>
          <a href="${escapeHtml(
            post.url
          )}" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Read the full analysis &amp; inspect the visual &rarr;</a>
          <span style="font-size:12px;color:#78756E;"> &middot; </span>
          <a href="https://boundry.space/intelligence" style="font-size:12px;color:#57544D;text-decoration:underline;">All editions</a>
        </div>
      </td>
    </tr>`;
  } else if (intelligence.latestPost) {
    const archive = intelligence.latestPost;
    intelligenceHtml = `<!-- Section 03: Boundry Intelligence (Quiet Week Fallback + Latest Archive) -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">03 / BOUNDRY INTELLIGENCE</div>
        <h2 style="margin:0 0 6px;font-size:17px;font-weight:600;color:#1C1B18;">Weekly Analysis &amp; Data Visuals</h2>
        <p style="margin:0 0 12px;font-size:12px;color:#57544D;line-height:1.5;">
          No new Intelligence edition was published this week. Revisit our latest published visual analysis or inspect live UK salary and cluster movements online.
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding:12px 14px;background:#FFFFFF;border:1px solid #E5E3DC;">
              <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#78756E;margin-bottom:4px;">LATEST IN THE ARCHIVE &middot; ${escapeHtml(
                archive.publishedLabel
              )}</div>
              <a href="${escapeHtml(
                archive.url
              )}" style="font-size:13px;font-weight:600;color:#1C1B18;text-decoration:underline;">${escapeHtml(
      archive.title
    )}</a>
              <div style="margin-top:4px;font-size:12px;color:#57544D;line-height:1.5;">${escapeHtml(
                archive.hook
              )}</div>
            </td>
          </tr>
        </table>
        <div style="margin-top:12px;">
          <a href="https://boundry.space/intelligence" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Browse Boundry Intelligence &rarr;</a>
          <span style="font-size:12px;color:#78756E;"> &middot; </span>
          <a href="https://boundry.space/market-forecast" style="font-size:12px;color:#57544D;text-decoration:underline;">Inspect Market Forecast</a>
        </div>
      </td>
    </tr>`;
  } else {
    intelligenceHtml = `<!-- Section 03: Boundry Intelligence (Initial Fallback) -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">03 / BOUNDRY INTELLIGENCE</div>
        <h2 style="margin:0 0 6px;font-size:17px;font-weight:600;color:#1C1B18;">Weekly Blogs &amp; Data Visuals</h2>
        <p style="margin:0 0 12px;font-size:12px;color:#57544D;line-height:1.55;">
          No new Intelligence dispatch was published this week. Each upcoming edition pairs a concise UK life science essay with one data visual from the Boundry corpus. In the meantime, explore the live Market Forecast and regional pay benchmarks.
        </p>
        <div>
          <a href="https://boundry.space/intelligence" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Visit Boundry Intelligence &rarr;</a>
          <span style="font-size:12px;color:#78756E;"> &middot; </span>
          <a href="https://boundry.space/market-forecast" style="font-size:12px;color:#57544D;text-decoration:underline;">Open Market Forecast</a>
        </div>
      </td>
    </tr>`;
  }

  return `<!doctype html>
<html lang="en-GB">
<body style="margin:0;padding:24px 12px;background:#FAF9F6;color:#1C1B18;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #1C1B18;">
    <!-- Masthead -->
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
          ${totalVacancies} live UK life science roles active today &middot; Median disclosed pay: <strong style="color:#1C1B18;">£${medianDisclosedGbp.toLocaleString(
    'en-GB'
  )}</strong> (n=${disclosedCount})
        </div>
      </td>
    </tr>

    <!-- Section 01: Top 5 Roles -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">01 / CLUSTER MAP</div>
        <h2 style="margin:0 0 12px;font-size:17px;font-weight:600;color:#1C1B18;">Top 5 UK Life Science Roles This Week</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #1C1B18;">
          ${rolesRows}
        </table>
        <div style="margin-top:14px;">
          <a href="https://boundry.space/cluster-map" style="font-size:12px;font-weight:600;color:#1E40AF;text-decoration:underline;">Browse all ${totalVacancies} UK roles on the Cluster Map &rarr;</a>
        </div>
      </td>
    </tr>

    <!-- Section 02: 3 Market Forecast Headlines -->
    <tr>
      <td style="padding:22px 24px;border-bottom:1px solid #E5E3DC;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1E40AF;margin-bottom:4px;">02 / MARKET FORECAST &amp; WEEKLY SNAPSHOT</div>
        <h2 style="margin:0 0 6px;font-size:17px;font-weight:600;color:#1C1B18;">3 UK Life Science Job Market Headlines</h2>
        <div style="margin:0 0 12px;font-size:11px;color:#78756E;">Headlines 1–2 calibrated monthly (${escapeHtml(
          forecastMonthLabel
        )} ONS/Europe PMC/UKRI); Headline 3 updated every Monday from live roles.</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          ${headlinesHtml}
        </table>
      </td>
    </tr>

    ${intelligenceHtml}

    <!-- Forward to a colleague -->
    <tr>
      <td style="padding:16px 24px;border-bottom:1px solid #E5E3DC;background:#FFFFFF;font-size:12px;color:#3E3C37;line-height:1.5;">
        <strong style="color:#1C1B18;">Forward to a colleague:</strong> Know a UK graduate, postdoc, or biotech hiring lead tracking live roles, pay benchmarks, and weekly market intelligence? Forward this Monday brief or share <a href="https://boundry.space/#weekly-brief" style="color:#1E40AF;text-decoration:underline;">boundry.space/#weekly-brief</a>.
      </td>
    </tr>

    <!-- Footer -->
    <tr>
      <td style="padding:16px 24px;font-size:11px;color:#78756E;line-height:1.6;">
        <div>Boundry (United Kingdom) &middot; UK life science jobs, cluster salaries and hiring intelligence &middot; Contact: <a href="mailto:boundryhealth@gmail.com" style="color:#78756E;text-decoration:underline;">boundryhealth@gmail.com</a></div>
        <div style="margin-top:4px;">
          <a href="https://boundry.space/cluster-map" style="color:#57544D;text-decoration:underline;">Cluster Map</a> &middot; <a href="${unsubscribeUrl}" style="color:#1C1B18;text-decoration:underline;">Unsubscribe in one click</a> &middot; <a href="https://boundry.space/privacy" style="color:#78756E;text-decoration:underline;">Privacy &amp; UK GDPR</a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildMondayBriefText(params: {
  top5: SnapshotJob[];
  totalVacancies: number;
  medianDisclosedGbp: number;
  disclosedCount: number;
  issueDateGmt: string;
  forecastMonthLabel: string;
  unsubscribeUrl: string;
  headlines: Array<{ title: string; summary: string }>;
  intelligence: IntelligenceEmailData;
}): string {
  const {
    top5,
    totalVacancies,
    medianDisclosedGbp,
    disclosedCount,
    issueDateGmt,
    forecastMonthLabel,
    unsubscribeUrl,
    headlines,
    intelligence,
  } = params;

  const lines: string[] = [
    `BOUNDRY MONDAY BRIEF · ${issueDateGmt}`,
    `${totalVacancies} live UK life science roles active today · Median disclosed pay: £${medianDisclosedGbp.toLocaleString(
      'en-GB'
    )} (n=${disclosedCount})`,
    '',
    '------------------------------------------------------------',
    '01 / CLUSTER MAP — TOP 5 UK LIFE SCIENCE ROLES THIS WEEK',
    '------------------------------------------------------------',
  ];

  top5.forEach((job, idx) => {
    const link = sanitizeHttpUrl(job.applyUrl) || 'https://boundry.space/cluster-map';
    const salary = formatGbpRange(job.salaryMinGbp, job.salaryMaxGbp);
    lines.push(`${String(idx + 1).padStart(2, '0')}. ${job.title} [${salary}]`);
    lines.push(`    ${job.employer} · ${job.clusterName} · ${job.roleFamily}`);
    lines.push(`    Apply / view: ${link}`);
  });
  lines.push('');
  lines.push(`Browse all ${totalVacancies} UK roles on the Cluster Map: https://boundry.space/cluster-map`);
  lines.push('');
  lines.push('------------------------------------------------------------');
  lines.push('02 / MARKET FORECAST & WEEKLY SNAPSHOT');
  lines.push(`(Headlines 1–2 calibrated monthly ${forecastMonthLabel}; Headline 3 updated weekly)`);
  lines.push('------------------------------------------------------------');

  headlines.slice(0, 3).forEach((h, idx) => {
    lines.push(`${idx + 1}. ${normalizeSalaryStrings(h.title)}`);
    lines.push(`   ${normalizeSalaryStrings(h.summary)}`);
  });

  lines.push('');
  lines.push('------------------------------------------------------------');
  lines.push('03 / BOUNDRY INTELLIGENCE');
  lines.push('------------------------------------------------------------');

  if (intelligence.hasFreshPost && intelligence.latestPost) {
    const post = intelligence.latestPost;
    lines.push(`${post.title} (${post.publishedLabel})`);
    lines.push(post.hook);
    lines.push(`Read full analysis & view chart: ${post.url}`);
  } else if (intelligence.latestPost) {
    const archive = intelligence.latestPost;
    lines.push('No new Intelligence edition was published this week.');
    lines.push(`Latest in the archive (${archive.publishedLabel}): ${archive.title}`);
    lines.push(archive.hook);
    lines.push(`Read archive post: ${archive.url}`);
  } else {
    lines.push('No new Intelligence edition was published this week.');
    lines.push('Explore weekly blogs and data visuals at https://boundry.space/intelligence');
  }

  lines.push('');
  lines.push('------------------------------------------------------------');
  lines.push('Forward to a colleague (roles, pay benchmarks & weekly intelligence): https://boundry.space/#weekly-brief');
  lines.push('Cluster Map: https://boundry.space/cluster-map');
  lines.push('Contact: boundryhealth@gmail.com');
  lines.push(`Unsubscribe in one click: ${unsubscribeUrl}`);
  lines.push('Privacy & UK GDPR: https://boundry.space/privacy');

  return lines.join('\n');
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

  const cronSecret = (Deno.env.get('CRON_SECRET') || '').trim().replace(/^["']|["']$/g, '');
  if (!cronSecret) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing CRON_SECRET' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerCronSecret = (req.headers.get('x-cron-secret') || '').trim();
  const validBearer = Boolean(bearerToken && timingSafeEqual(bearerToken, cronSecret));
  const validHeader = Boolean(headerCronSecret && timingSafeEqual(headerCronSecret, cronSecret));
  if (!validBearer && !validHeader) {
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

  const supabase = createClient(supabaseUrl, serviceKey);

  // 1. Fetch latest live snapshot, monthly forecast model, and latest Intelligence post in parallel
  const cacheBust = Date.now();
  const [snapRes, forecastRes, intelRes] = await Promise.all([
    fetch(`https://boundry.space/data/live-snapshot.json?t=${cacheBust}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }),
    fetch(`https://boundry.space/data/live-forecast.json?t=${cacheBust}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }).catch(() => null),
    supabase
      .from('intelligence_posts')
      .select('id, slug, title, summary, body, image_url, published_at')
      .eq('published', true)
      .lte('published_at', new Date().toISOString())
      .order('published_at', { ascending: false })
      .limit(1),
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
        'Modelled demand climbs toward index 422 by 2035, with Golden Triangle P25–P75 pay reaching £57,000–£103,000.',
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
  const forecastMonthLabel = forecastJson?.generatedMonth || 'Monthly';

  // Build Section 03 / Boundry Intelligence data (fresh within 8 days = this week's edition)
  const rawLatestPost =
    !intelRes.error && Array.isArray(intelRes.data) && intelRes.data.length > 0
      ? (intelRes.data[0] as IntelligencePostRow)
      : null;

  const publishedMs = rawLatestPost ? Date.parse(rawLatestPost.published_at) : NaN;
  const ageMs = Number.isFinite(publishedMs) ? Date.now() - publishedMs : NaN;
  const isFreshThisWeek =
    Boolean(rawLatestPost) &&
    Number.isFinite(ageMs) &&
    ageMs >= 0 &&
    ageMs <= 8 * 24 * 60 * 60 * 1000;

  const intelligenceData: IntelligenceEmailData = rawLatestPost
    ? {
        hasFreshPost: isFreshThisWeek,
        latestPost: {
          title: rawLatestPost.title,
          slug: rawLatestPost.slug,
          url: `https://boundry.space/intelligence/${encodeURIComponent(rawLatestPost.slug)}`,
          publishedLabel: formatUkShortDate(rawLatestPost.published_at),
          hook: buildHookFromBody(rawLatestPost.summary, rawLatestPost.body),
          imageUrl: sanitizeHttpUrl(rawLatestPost.image_url),
        },
      }
    : {
        hasFreshPost: false,
        latestPost: null,
      };

  // Rank Top 5: prefer recent + graduate/mid roles with disclosed annual salary
  const top5 = [...vacancies]
    .sort((a, b) => {
      const aHasPay = isAnnualSalary(a.salaryMinGbp, a.salaryMaxGbp) ? 1 : 0;
      const bHasPay = isAnnualSalary(b.salaryMinGbp, b.salaryMaxGbp) ? 1 : 0;
      if (aHasPay !== bHasPay) return bHasPay - aHasPay;
      if (a.daysOpen !== b.daysOpen) return a.daysOpen - b.daysOpen;
      return (bHasPay ? b.salaryMaxGbp ?? 0 : 0) - (aHasPay ? a.salaryMaxGbp ?? 0 : 0);
    })
    .slice(0, 5);

  const issueDateGmt = new Date(snap.lastSyncAt || Date.now()).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'GMT',
  });

  // 2. Load confirmed, active subscribers (or a single target when testEmail is passed)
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

    const emailParams = {
      top5,
      totalVacancies: vacancies.length,
      medianDisclosedGbp,
      disclosedCount: salaries.length,
      issueDateGmt,
      forecastMonthLabel,
      unsubscribeUrl,
      headlines: activeHeadlines,
      intelligence: intelligenceData,
    };

    const html = buildMondayBriefHtml(emailParams);
    const text = buildMondayBriefText(emailParams);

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
        subject: `Boundry Monday Brief: Top 5 UK roles, forecast & ${
          intelligenceData.hasFreshPost ? 'weekly intelligence' : 'market pulse'
        } (${issueDateGmt})`,
        html,
        text,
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
      intelligenceAttached: intelligenceData.hasFreshPost,
      ...(errors.length > 0 ? { errors } : {}),
    }),
    {
      status: errors.length > 0 && sentCount === 0 ? 502 : 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
});
