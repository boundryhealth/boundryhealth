import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const joobleKey = Deno.env.get('JOOBLE_API_KEY')?.trim();
  const cronSecret = Deno.env.get('CRON_SECRET')?.trim();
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
