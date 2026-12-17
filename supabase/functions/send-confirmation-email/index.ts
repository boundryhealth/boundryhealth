// Supabase Edge Function: send-confirmation-email
// Triggered by a Supabase Database Webhook on INSERT to public.newsletter_subscribers.
// Sends a one-click welcome & confirmation email via Resend (no double opt-in click required).
//
// Required Edge Function Secrets:
//   RESEND_API_KEY
//   NEWSLETTER_FROM_EMAIL (e.g. "Boundry <brief@boundry.space>")
//   CRON_SECRET or WEBHOOK_SECRET (verified via Bearer token or x-webhook-secret)

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

interface WebhookPayload {
  record?: {
    email?: string;
    list_preference?: string;
    confirmation_token?: string;
    unsubscribe_token?: string;
    confirmed?: boolean;
    unsubscribed_at?: string | null;
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function cleanSecret(val: string | undefined): string {
  return (val || '').trim().replace(/^["']|["']$/g, '');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const cronSecret = cleanSecret(Deno.env.get('CRON_SECRET'));
  const webhookSecret = cleanSecret(Deno.env.get('WEBHOOK_SECRET'));
  if (!cronSecret && !webhookSecret) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing server secret configuration' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerCronSecret = (req.headers.get('x-cron-secret') || '').trim();
  const providedWebhookSecret = (req.headers.get('x-webhook-secret') || '').trim();

  const validCron = Boolean(
    cronSecret &&
      ((bearerToken && timingSafeEqual(bearerToken, cronSecret)) ||
        (headerCronSecret && timingSafeEqual(headerCronSecret, cronSecret)))
  );
  const validWebhook = Boolean(
    webhookSecret && providedWebhookSecret && timingSafeEqual(providedWebhookSecret, webhookSecret)
  );
  if (!validCron && !validWebhook) {
    return new Response('Unauthorized', { status: 401 });
  }

  const resendKey = cleanSecret(Deno.env.get('RESEND_API_KEY'));
  const fromEmail = cleanSecret(Deno.env.get('NEWSLETTER_FROM_EMAIL')) || 'Boundry <brief@boundry.space>';
  if (!resendKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing RESEND_API_KEY' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let payload: WebhookPayload = {};
  try {
    payload = (await req.json()) as WebhookPayload;
  } catch {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Request body must be valid JSON.',
      }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
  const rec = payload?.record;
  if (!rec?.email || rec.unsubscribed_at) {
    return new Response(
      JSON.stringify({
        ok: true,
        skipped: true,
        reason: 'Missing payload.record.email or subscriber is unsubscribed.',
      }),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  const unsubscribeUrl = rec.unsubscribe_token
    ? `https://boundry.space/?unsubscribe=${encodeURIComponent(rec.unsubscribe_token)}`
    : 'https://boundry.space/#weekly-brief';

  const roleOptions = [
    'Student / Recent Grad',
    'Industry / Lab / R&D',
    'Hiring / Recruiter / HR',
    'Investor / Market Observer',
  ];

  const roleTagBlock = rec.confirmation_token
    ? `<div style="margin:0 0 20px;padding:14px 16px;background:#FAF9F6;border:1px solid #E5E3DC;border-radius:4px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:600;color:#1C1B18;">Optional: what brings you to Boundry? <span style="font-weight:400;color:#78756E;">(1 click)</span></p>
        <p style="margin:0;line-height:2.1;">
          ${roleOptions
            .map((role) => {
              const roleUrl = `https://boundry.space/?sub_role=${encodeURIComponent(
                role
              )}&rt=${encodeURIComponent(rec.confirmation_token as string)}`;
              return `<a href="${escapeHtml(
                roleUrl
              )}" style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;background:#FFFFFF;border:1px solid #D6D3CB;border-radius:4px;color:#1C1B18;text-decoration:none;font-size:12px;font-weight:500;">${escapeHtml(
                role
              )}</a>`;
            })
            .join('')}
        </p>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="en-GB">
<body style="margin:0;padding:24px;background:#FAF9F6;color:#1C1B18;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #1C1B18;">
    <tr>
      <td style="padding:24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <table role="presentation" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding-right:10px;vertical-align:middle;">
              <img src="https://boundry.space/assets/aistudio/image0_c88c1611.png" alt="Boundry logo" width="26" height="26" style="display:block;width:26px;height:26px;border:0;" />
            </td>
            <td style="vertical-align:middle;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#78756E;">BOUNDRY &middot; SUBSCRIBED</td>
          </tr>
        </table>
        <h1 style="margin:12px 0 0;font-size:20px;font-weight:600;color:#1C1B18;">Put the pipette down — you're in</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;font-size:14px;line-height:1.6;color:#3E3C37;">
        <p style="margin:0 0 14px;">Good news: we skipped the awkward <em>&ldquo;please click this button to confirm you meant to click the last button&rdquo;</em> ritual. Your subscription to the <strong>Boundry Weekly Brief</strong> is already live.</p>
        <p style="margin:0 0 14px;">Every <strong>Monday at 07:00 GMT</strong>, you'll get one tidy email with:</p>
        <ul style="margin:0 0 16px;padding-left:18px;color:#1C1B18;">
          <li style="margin-bottom:6px;">The <strong>Top 5 live UK life science roles</strong> (with actual GBP pay bands where employers aren't being mysterious)</li>
          <li style="margin-bottom:6px;"><strong>3 market forecast headlines</strong> + our latest <strong>Boundry Intelligence</strong> blog &amp; data visual</li>
          <li>Zero <em>&ldquo;thrilled to announce&rdquo;</em> LinkedIn fluff</li>
        </ul>
        <p style="margin:0 0 20px;">Grab a brew and let us keep watch on the Cambridge, Oxford, London, and regional R&amp;D hubs for you.</p>
        <p style="margin:0 0 20px;">
          <a href="https://boundry.space/cluster-map" style="display:inline-block;padding:10px 18px;background:#1E40AF;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;border-radius:4px;">Browse live UK roles &rarr;</a>
        </p>
        ${roleTagBlock}
        <p style="margin:0;font-size:12px;color:#78756E;">Changed your mind? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#1C1B18;text-decoration:underline;">Unsubscribe in one click</a>. Data Controller: Boundry (United Kingdom) &middot; <a href="mailto:boundryhealth@gmail.com" style="color:#78756E;">boundryhealth@gmail.com</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const mailHeaders: Record<string, string> = {};
  if (rec.unsubscribe_token) {
    mailHeaders['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
    mailHeaders['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        reply_to: 'boundryhealth@gmail.com',
        to: [rec.email],
        subject: "You're in — no second click required (Boundry Weekly Brief)",
        html,
        ...(Object.keys(mailHeaders).length > 0 ? { headers: mailHeaders } : {}),
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(JSON.stringify({ ok: false, error: errText }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Mail send failed' }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
