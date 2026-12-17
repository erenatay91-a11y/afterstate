// Sends the emails Afterstate needs beyond sign in:
//   invite             to a trusted contact, when the plan owner adds them
//   release_requested  to the plan owner (and the review inbox), when someone reports their death
//   daily check ins    called once a day by Supabase Cron with the x-cron-secret header:
//                      "are you still there?" reminders, then "can you check on them?" to trusted contacts
//   free plan clean up in the same daily call: the two warnings before an unpaid free plan is deleted.
//                      Nothing is sent while app_settings.free_cleanup_mode is 'dry_run' (the start) or 'off'.
// Deploy: supabase functions deploy notify (or paste this file in the dashboard editor)
// Secrets: RESEND_API_KEY, SITE_URL=https://afterstate.xyz, REVIEW_ALERT_EMAIL, CRON_SECRET, optional MAIL_FROM
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://afterstate.xyz').replace(/\/$/, '');
const FROM = Deno.env.get('MAIL_FROM') ?? 'Afterstate <hello@notify.afterstate.xyz>';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const REVIEW_ALERT_EMAIL = Deno.env.get('REVIEW_ALERT_EMAIL') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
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
${button ? `<p style="margin:26px 0"><a href="${esc(button.href)}" style="background:#c8401a;color:#f5f0e8;text-decoration:none;font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:14px 22px;display:inline-block">${esc(button.label)}</a></p>` : ''}
<p style="font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#8a8070;margin-top:32px">Afterstate never asks for passwords. If you did not expect this email, you can ignore it.</p>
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

type Due = { action: string; owner_id: string; owner_name: string | null; to_email: string; to_name: string | null; token: string | null; checkin_days: number; grace_days: number; contacts: number };

// Constant time comparison, so the secret cannot be guessed one character at a time.
function same(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function dailyCheckins(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin.rpc('checkin_due');
  if (error) throw error;
  const rows = (data ?? []) as Due[];
  let sent = 0, failed = 0;
  for (const r of rows) {
    const owner = r.owner_name || 'your friend';
    try {
      if (r.action === 'reminder') {
        await send(r.to_email, 'Are you still there? A quick check from Afterstate', layout(
          'Are you still there?',
          [
            r.owner_name ? `Hi ${esc(r.owner_name)},` : 'Hi,',
            `You asked us to check on you every ${r.checkin_days} days. Please press the button so we know you are fine. That is all.`,
            `If we do not hear from you within ${r.grace_days} days, we will ask your trusted contacts whether you are OK. They will not see your plan.`,
          ],
          { href: `${SITE_URL}/alive?t=${r.token}`, label: 'I’m still here' },
        ));
      } else if (r.action === 'contacts_alert') {
        await send(r.to_email, `Can you check on ${r.owner_name || 'them'}?`, layout(
          `We haven’t heard from ${owner}`,
          [
            r.to_name ? `Hi ${esc(r.to_name)},` : 'Hi,',
            `${esc(owner)} named you as a trusted contact on Afterstate. They have not answered our check ins for a while, so we are asking you: are they OK?`,
            'If they are fine, open Afterstate and press “They are OK”, or ask them to sign in. If something has happened, you can let us know there too. Nothing of their plan is shared with you now.',
          ],
          { href: `${SITE_URL}/app/#/trusted`, label: 'Open Afterstate' },
        ));
      } else if (r.action === 'owner_final') {
        await send(r.to_email, 'We asked your trusted contacts to check on you', layout(
          'We asked your trusted contacts to check on you',
          [
            r.contacts > 0
              ? 'You did not answer our check ins, so we emailed your trusted contacts to ask whether you are OK. They cannot see your plan.'
              : 'You did not answer our check ins. You have no trusted contact who accepted, so nobody was asked.',
            'If you are fine, press the button and everything goes back to normal.',
          ],
          { href: `${SITE_URL}/alive?t=${r.token}`, label: 'I’m still here' },
        ));
      }
      sent++;
    } catch (e) {
      console.error('check in mail failed', r.action, e);
      failed++;
    }
  }
  return { due: rows.length, sent, failed };
}

type Cleanup = { action: string; user_id: string; email: string; full_name: string | null; scope: 'account' | 'plan'; delete_on: string; free_days: number; mode: string };

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// Unpaid free plans: warn twice, then the database deletes them. In dry run this only logs the list.
async function freeCleanup(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin.rpc('free_cleanup');
  if (error) throw error;
  const rows = (data ?? []) as Cleanup[];
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.action] = (counts[r.action] ?? 0) + 1;
  if (rows.length && rows[0].mode === 'dry_run') {
    console.log('free plan clean up, dry run (nothing sent or deleted):', JSON.stringify(rows.map((r) => ({ action: r.action, user: r.user_id, scope: r.scope, delete_on: r.delete_on }))));
    return { mode: 'dry_run', ...counts };
  }
  let sent = 0, failed = 0;
  for (const r of rows) {
    if (r.action !== 'warning_1' && r.action !== 'warning_2') continue;
    const last = r.action === 'warning_2';
    const what = r.scope === 'plan' ? 'your plan' : 'your account and its plan';
    try {
      await send(r.email, last ? 'Tomorrow we delete your free Afterstate plan' : `Your free Afterstate plan will be deleted on ${day(r.delete_on)}`, layout(
        last ? 'Your free plan is deleted tomorrow' : 'Keep your plan?',
        [
          r.full_name ? `Hi ${esc(r.full_name)},` : 'Hi,',
          `Free plans on Afterstate are kept for ${r.free_days} days. Unless you buy Afterstate, we will delete ${what} on ${day(r.delete_on)}.`,
          r.scope === 'plan'
            ? 'Your account itself stays, because someone named you as their trusted contact or because it holds gift codes you bought.'
            : 'If you no longer want it, you do not need to do anything.',
          'One payment keeps your plan and adds what the free plan leaves out: any number of accounts, check ins, and trusted contacts who receive your wishes.',
        ],
        { href: `${SITE_URL}/pricing`, label: 'Keep my plan' },
      ));
      sent++;
    } catch (e) {
      console.error('free plan warning failed', r.action, e);
      failed++;
      // Forget the warning, so tomorrow's run sends it again and the deletion waits for it.
      await admin.rpc('free_warning_failed', { p_user: r.user_id, p_stage: last ? 2 : 1 });
    }
  }
  return { mode: rows[0]?.mode ?? 'nothing due', ...counts, sent, failed };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ sent: false, reason: 'Method not allowed' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } } });
  const admin = createClient(SUPABASE_URL, SERVICE);

  // The daily job from Supabase Cron. No user is signed in; the secret header proves it is the job.
  const cronHeader = req.headers.get('x-cron-secret') ?? '';
  if (cronHeader) {
    if (!same(cronHeader, CRON_SECRET)) return json({ ok: false, reason: 'Not allowed' }, 403);
    let checkins: unknown, cleanup: unknown;
    try { checkins = await dailyCheckins(admin); }
    catch (e) { console.error(e); checkins = { error: 'Daily check failed' }; }
    try { cleanup = await freeCleanup(admin); }
    catch (e) { console.error(e); cleanup = { error: 'Free plan clean up failed' }; }
    const ok = !(checkins as any)?.error && !(cleanup as any)?.error;
    return json({ ok, ...(checkins as object), free_plans: cleanup }, ok ? 200 : 500);
  }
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
      const { data: member } = await admin.rpc('member_of', { p_user: user.id });
      if (!member) return json({ sent: false, reason: 'Trusted contacts come with the full plan. Buy Afterstate to invite someone.' }, 402);
      if (c.invite_sent_at && Date.now() - Date.parse(c.invite_sent_at) < 3600_000) {
        return json({ sent: false, reason: 'An invitation was sent in the last hour.' }, 429);
      }
      const owner = c.owner_name || 'Someone';
      const { data: prof } = await admin.from('profiles').select('checkin_days').eq('id', user.id).maybeSingle();
      const days = prof?.checkin_days ?? 60;
      const h = (t: string) => `<b>${t}</b>`;
      await send(c.email, `${owner} named you as a trusted contact on Afterstate`, layout(
        `${owner} trusts you with their digital plan`,
        [
          `Hi ${esc(c.name)},`,
          `${esc(owner)} uses Afterstate to write down what should happen to their online accounts, such as Instagram, Gmail or their bank, when they die. They named you as one of the people they trust with it.`,
          `${h('Now:')} nothing changes for you. You do not see their plan, and the only thing to do is accept or decline.`,
          `${h('If they go quiet:')} we ask ${esc(owner)} every ${days} days whether they are fine. If they stop answering, we email you to ask whether they are OK. Usually they are, and one click tells us so.`,
          `${h('If they die:')} you can report it on Afterstate. ${esc(owner)} is emailed first and can cancel it, and two people check the report. Then you receive their wishes for each account, the documents to gather, ready letters and each platform’s own form.`,
          'You can decline now or step down later. Afterstate never asks you for their passwords. To accept, sign in or create an Afterstate account with this email address.',
        ],
        { href: `${SITE_URL}/app/#/invite/${c.invite_token}`, label: 'Accept or decline' },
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
