import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

function readCleanSecret(name: string): string {
  return (Deno.env.get(name) || '').trim().replace(/^["']|["']$/g, '');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const joobleKey = readCleanSecret('JOOBLE_API_KEY');
  const cronSecret = readCleanSecret('CRON_SECRET');
  const authHeader = req.headers.get('authorization') || '';
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!joobleKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing JOOBLE_API_KEY secret' }), {
      status: 500,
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

