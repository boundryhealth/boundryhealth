// Supabase Edge Function: send-confirmation-email
// Triggered by a Supabase Database Webhook on INSERT to public.newsletter_subscribers.
// Sends a naive-design double opt-in confirmation email via Resend.
//
// Required Edge Function Secrets:
//   RESEND_API_KEY
//   NEWSLETTER_FROM_EMAIL (e.g. "Boundry UK <brief@boundry.space>")
//   WEBHOOK_SECRET (optional shared secret header x-webhook-secret)

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

interface WebhookPayload {
  record?: {
    email?: string;
    list_preference?: string;
    confirmation_token?: string;
    confirmed?: boolean;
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

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const expectedSecret = (Deno.env.get('WEBHOOK_SECRET') || '').trim();
  const providedSecret = (req.headers.get('x-webhook-secret') || '').trim();
  if (expectedSecret && (!providedSecret || !timingSafeEqual(providedSecret, expectedSecret))) {
    return new Response('Unauthorized', { status: 401 });
  }

  const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim().replace(/^["']|["']$/g, '');
  const fromEmail = (
    Deno.env.get('NEWSLETTER_FROM_EMAIL') || 'Boundry <brief@boundry.space>'
  )
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!resendKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing RESEND_API_KEY' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const payload = (await req.json()) as WebhookPayload;
  const rec = payload?.record;
  if (!rec?.email || !rec.confirmation_token || rec.confirmed) {
    return new Response(JSON.stringify({ ok: true, skipped: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const confirmUrl = `https://boundry.space/?confirm=${encodeURIComponent(rec.confirmation_token)}`;
  const pref = escapeHtml(rec.list_preference || 'Both');

  const html = `<!doctype html>
<html lang="en-GB">
<body style="margin:0;padding:24px;background:#FAF9F6;color:#1C1B18;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E3DC;">
    <tr>
      <td style="padding:24px;border-bottom:1px solid #E5E3DC;background:#FAF9F6;">
        <table role="presentation" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding-right:10px;vertical-align:middle;">
              <img src="https://boundry.space/assets/aistudio/image0_c88c1611.png" alt="Boundry logo" width="26" height="26" style="display:block;width:26px;height:26px;border:0;" />
            </td>
            <td style="vertical-align:middle;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#78756E;">BOUNDRY &middot; DOUBLE OPT-IN</td>
          </tr>
        </table>
        <h1 style="margin:12px 0 0;font-size:20px;font-weight:600;color:#1C1B18;">Confirm your Monday brief</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;font-size:14px;line-height:1.6;color:#3E3C37;">
        <p style="margin:0 0 14px;">You asked to receive the Boundry Monday UK life science email (<strong>${pref}</strong>).</p>
        <p style="margin:0 0 20px;">Click below once to confirm your address so weekly sends start next Monday morning.</p>
        <p style="margin:0 0 20px;">
          <a href="${confirmUrl}" style="display:inline-block;padding:10px 18px;background:#1C1B18;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;border-radius:4px;">Confirm subscription</a>
        </p>
        <p style="margin:0;font-size:12px;color:#78756E;">If you did not request this, ignore this email and nothing will be sent. Data Controller: Boundry (United Kingdom) · <a href="mailto:boundryhealth@gmail.com" style="color:#78756E;">boundryhealth@gmail.com</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;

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
      subject: 'Confirm your Boundry Monday brief',
      html,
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
});
