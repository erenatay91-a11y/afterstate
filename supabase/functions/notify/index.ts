// Sends the two emails Afterstate needs beyond sign in:
//   invite             to a trusted contact, when the plan owner adds them
//   release_requested  to the plan owner (and the review inbox), when someone reports their death
// Deploy: supabase functions deploy notify
// Secrets: supabase secrets set RESEND_API_KEY=... SITE_URL=https://afterstate.xyz MAIL_FROM="Afterstate <hello@notify.afterstate.xyz>" REVIEW_ALERT_EMAIL=...
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://afterstate.xyz').replace(/\/$/, '');
const FROM = Deno.env.get('MAIL_FROM') ?? 'Afterstate <hello@notify.afterstate.xyz>';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const REVIEW_ALERT_EMAIL = Deno.env.get('REVIEW_ALERT_EMAIL') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function layout(title: string, paragraphs: string[], button?: { href: string; label: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f5f0e8;font-family:Georgia,serif;color:#0e0e0e">
<div style="max-width:560px;margin:0 auto;padding:40px 24px">
<p style="font-style:italic;color:#c8401a;font-size:30px;margin:0 0 28px">Afterstate</p>
<h1 style="font-weight:400;font-size:28px;line-height:1.2;margin:0 0 18px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:17px;line-height:1.6;margin:0 0 14px">${p}</p>`).join('')}
${button ? `<p style="margin:26px 0"><a href="${esc(button.href)}" style="background:#c8401a;color:#f5f0e8;text-decoration:none;font-family:monospace;font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:14px 22px;display:inline-block">${esc(button.label)}</a></p>` : ''}
<p style="font-family:monospace;font-size:12px;color:#8a8070;margin-top:32px">Afterstate never asks for passwords. If you did not expect this email, you can ignore it.</p>
</div></body></html>`;
}

async function send(to: string, subject: string, html: string) {
  if (!RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, html }),
  });
  if (!r.ok) throw new Error(`Resend error ${r.status}: ${await r.text()}`);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ sent: false, reason: 'Method not allowed' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } } });
  const admin = createClient(SUPABASE_URL, SERVICE);
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ sent: false, reason: 'Please sign in again.' }, 401);

  let body: { type?: string; contact_id?: string; request_id?: string };
  try { body = await req.json(); } catch { return json({ sent: false, reason: 'Bad request' }, 400); }

  try {
    if (body.type === 'invite') {
      // Read through the caller's own permissions: only the plan owner can see this row.
      const { data: c } = await asUser.from('contacts')
        .select('id, name, email, owner_name, status, invite_token, invite_sent_at')
        .eq('id', body.contact_id).eq('owner_id', user.id).maybeSingle();
      if (!c) return json({ sent: false, reason: 'Contact not found' }, 404);
      if (c.status !== 'invited') return json({ sent: false, reason: 'Already answered' }, 409);
      if (c.invite_sent_at && Date.now() - Date.parse(c.invite_sent_at) < 3600_000) {
        return json({ sent: false, reason: 'An invitation was sent in the last hour.' }, 429);
      }
      const owner = c.owner_name || 'Someone';
      await send(c.email, `${owner} named you as a trusted contact on Afterstate`, layout(
        `${owner} trusts you with their digital plan`,
        [
          `Hi ${esc(c.name)},`,
          `${esc(owner)} has written down what should happen to their online accounts when they die, and named you as a trusted contact.`,
          'You see nothing of the plan now. If they die, you can report it, and after a careful check you will get their wishes, the documents to gather, a ready letter and each platform’s own form.',
        ],
        { href: `${SITE_URL}/app/#/invite/${c.invite_token}`, label: 'See the invitation' },
      ));
      await admin.from('contacts').update({ invite_sent_at: new Date().toISOString() }).eq('id', c.id);
      return json({ sent: true });
    }

    if (body.type === 'release_requested') {
      const { data: r } = await asUser.from('release_requests')
        .select('id, owner_id, contact_id, created_at, owner_alerted_at')
        .eq('id', body.request_id).eq('requested_by', user.id).maybeSingle();
      if (!r) return json({ sent: false, reason: 'Request not found' }, 404);
      if (r.owner_alerted_at) return json({ sent: true });
      const { data: ownerUser } = await admin.auth.admin.getUserById(r.owner_id);
      const { data: contact } = await admin.from('contacts').select('name').eq('id', r.contact_id).maybeSingle();
      if (ownerUser?.user?.email) {
        await send(ownerUser.user.email, 'Someone reported your death on Afterstate', layout(
          'If you are reading this, please sign in',
          [
            `${esc(contact?.name ?? 'One of your trusted contacts')} reported your death on Afterstate. Nothing has been shared.`,
            'If this is a mistake, sign in and press “I am alive, cancel it”. Your plan stays closed.',
          ],
          { href: `${SITE_URL}/app/`, label: 'Sign in and cancel' },
        ));
      }
      if (REVIEW_ALERT_EMAIL) {
        await send(REVIEW_ALERT_EMAIL, 'New death report waiting for review', layout(
          'A death report is waiting', ['Open the review page to check it. Two different reviewers must confirm it.'],
          { href: `${SITE_URL}/app/#/admin`, label: 'Open review' },
        ));
      }
      await admin.from('release_requests').update({ owner_alerted_at: new Date().toISOString() }).eq('id', r.id);
      return json({ sent: true });
    }

    return json({ sent: false, reason: 'Unknown type' }, 400);
  } catch (e) {
    console.error(e);
    return json({ sent: false, reason: 'The email could not be sent. Please try again later.' }, 502);
  }
});
