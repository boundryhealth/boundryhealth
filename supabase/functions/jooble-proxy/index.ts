import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

function readCleanSecret(name: string): string {
  return (Deno.env.get(name) || '').trim().replace(/^["']|["']$/g, '');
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

  const joobleKey = readCleanSecret('JOOBLE_API_KEY');
  const cronSecret = readCleanSecret('CRON_SECRET');
  if (!cronSecret || !joobleKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing required server secrets' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !timingSafeEqual(token, cronSecret)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const body = await req.text();
  const upstream = await fetch(`https://uk.jooble.org/api/${encodeURIComponent(joobleKey)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'BoundryUK-Sync/1.0',
    },
    body,
  });

  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
    },
  });
});

