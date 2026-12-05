// Supabase Edge Function: trigger-daily-sync
// Protected by CRON_SECRET Bearer token.
// Scheduled every day at 06:05 GMT via Supabase pg_cron + pg_net so the GitHub Actions
// data sync + deploy workflow runs deterministically without GitHub schedule: delays or drops.
//
// Required Edge Function Secrets:
//   CRON_SECRET            (shared bearer token verified on invocation)
//   GITHUB_DISPATCH_TOKEN  (GitHub Fine-grained PAT with Actions: Read and write on boundryhealth/boundryhealth)
// Optional Secrets:
//   GITHUB_REPO            (default: "boundryhealth/boundryhealth")
//   GITHUB_WORKFLOW_ID     (default: "daily-sync.yml")
//   GITHUB_REF             (default: "main")

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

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

function cleanSecret(val: string | undefined): string {
  return (val || '').trim().replace(/^["']|["']$/g, '');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const cronSecret = cleanSecret(Deno.env.get('CRON_SECRET'));
  const ghToken = cleanSecret(Deno.env.get('GITHUB_DISPATCH_TOKEN'));

  if (!cronSecret || !ghToken) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Missing required server secrets (CRON_SECRET / GITHUB_DISPATCH_TOKEN).',
      }),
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

  const repo = cleanSecret(Deno.env.get('GITHUB_REPO')) || 'boundryhealth/boundryhealth';
  const workflowId = cleanSecret(Deno.env.get('GITHUB_WORKFLOW_ID')) || 'daily-sync.yml';
  const ref = cleanSecret(Deno.env.get('GITHUB_REF')) || 'main';

  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(
    workflowId
  )}/dispatches`;

  const ghRes = await fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${ghToken}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Boundry-Supabase-Cron',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref }),
  });

  if (ghRes.status === 204 || ghRes.ok) {
    return new Response(
      JSON.stringify({
        ok: true,
        dispatchedAt: new Date().toISOString(),
        repo,
        workflowId,
        ref,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const errText = await ghRes.text().catch(() => '');
  return new Response(
    JSON.stringify({
      ok: false,
      status: ghRes.status,
      error: errText.slice(0, 300) || `GitHub Actions dispatch failed with HTTP ${ghRes.status}`,
    }),
    { status: 502, headers: { 'Content-Type': 'application/json' } }
  );
});
