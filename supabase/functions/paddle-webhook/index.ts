// Records Paddle purchases in public.purchases.
// Paddle calls this for the event transaction.completed (set up as a notification destination in Paddle).
// Every call is checked against the Paddle-Signature header before anything is written.
// Deploy: supabase functions deploy paddle-webhook --no-verify-jwt (or paste this file in the dashboard
//         editor and turn off "Verify JWT", because Paddle does not send a Supabase token).
// Secrets: PADDLE_WEBHOOK_SECRET       the sandbox destination's secret key (starts with pdl_ntfset_)
//          PADDLE_WEBHOOK_SECRET_LIVE  the live destination's secret key
// Both destinations point at this same function. A call is accepted if its signature matches either key,
// and the key that matched decides the environment saved with the purchase: sandbox or production.
// (Older setups that put the live key in PADDLE_WEBHOOK_SECRET with PADDLE_ENV = production still work.)
//
// After a purchase is saved, the buyer gets a welcome email once, with a one page membership
// certificate (PDF) attached. It is sent through Resend from MAIL_FROM, with replies to hello@afterstate.xyz.
// Secrets it uses (shared with the notify function): RESEND_API_KEY, SITE_URL, optional MAIL_FROM.
// Optional: FOUNDING_PRICE_IDS, a comma separated list of Paddle price ids sold at the founding price.
// purchases.welcome_sent_at makes it once only: a retried webhook never sends a second email.
//
// Gifts and family plans (migration 20261216190000_gifts_family.sql):
//   * A family plan is known by its price (FAMILY_PRICES below: price id = number of places).
//   * A gift is the single plan price with custom_data.afterstate_kind = 'gift' from the gift page.
//   For both, the buyer does not get the plan. issue_codes() makes one code per place, and the buyer
//   gets one email with the codes (once, through the same welcome_sent_at columns).
//   * People use a code with POST <function url>/redeem, with their own Supabase sign in token and
//     {"code": "..."}. The function checks the token, uses the code (redeem_code) and sends that person
//     the welcome email and certificate, once per code.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import * as PDFLib from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';

type Env = 'sandbox' | 'production';
// Live key first, so a real payment is checked against it first.
const SECRETS: { secret: string; env: Env }[] = [
  { secret: Deno.env.get('PADDLE_WEBHOOK_SECRET_LIVE') ?? '', env: 'production' as Env },
  { secret: Deno.env.get('PADDLE_WEBHOOK_SECRET') ?? '', env: (Deno.env.get('PADDLE_ENV') === 'production' ? 'production' : 'sandbox') as Env },
].filter((s) => s.secret);
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://afterstate.xyz').replace(/\/$/, '');
const FROM = Deno.env.get('MAIL_FROM') ?? 'Afterstate <hello@notify.afterstate.xyz>';
const REPLY_TO = 'hello@afterstate.xyz';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
// The founding price ($49), live and sandbox. When a later price replaces it, its buyers get the
// regular member certificate. FOUNDING_PRICE_IDS overrides this list.
const FOUNDING_PRICE_IDS = (Deno.env.get('FOUNDING_PRICE_IDS') ?? 'pri_01m9zdxa2fzwzx3cgagfge4gbg,pri_01m9z6q7dtx53aab07dtrx5qqt')
  .split(',').map((x) => x.trim()).filter(Boolean);
// Family plan prices, live and sandbox: price id = number of places. FAMILY_PRICES overrides this list,
// written the same way: pri_aaa=2,pri_bbb=3. Family plans count as founding while they are sold at launch.
const FAMILY_PRICES: Record<string, number> = Object.fromEntries(
  (Deno.env.get('FAMILY_PRICES') ??
    // live 2 people, live 3 people, sandbox 2 people, sandbox 3 people
    'pri_01ma1svgha0y4bvh2gabyqag2t=2,pri_01ma1svs1ymy63h9q80ytf0qnr=3,pri_01ma1sq7gdh6e7dfq8scf5nn41=2,pri_01ma1sqfsk7a58qds17fvekavg=3')
    .split(',').map((x) => x.trim().split('=')).filter((kv) => /^pri_[a-z0-9]+$/.test(kv[0] ?? '') && /^(2|3|4|5)$/.test(kv[1] ?? ''))
    .map((kv) => [kv[0], Number(kv[1])]),
);
const isFounding = (priceId: string | null) => !priceId || FOUNDING_PRICE_IDS.includes(priceId) || priceId in FAMILY_PRICES;

// Paddle's own libraries allow 5 seconds between signing and checking. We allow 5 minutes, so a slow
// cold start never rejects a real payment. Replaying an old event does no harm: rows are keyed by
// transaction id and the same event writes the same row.
const TOLERANCE_SECONDS = 300;

const text = (body: string, status: number) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
// The redeem route is called from the site, so it answers with CORS headers. It needs the person's own
// token, so allowing any origin gives nothing away.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
// Plain text from the gift page: no control characters, no markup, limited length.
const clean = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max) || null : null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function hmacHex(key: string, message: string) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Constant time comparison, so the signature cannot be guessed one character at a time.
function same(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// Header format: ts=1671552777;h1=abc... (more than one h1 can appear while a secret is rotated).
// Signed payload: ts + ':' + the raw body, exactly as received. HMAC SHA256 with the secret key.
async function verifySignature(rawBody: string, header: string, secret: string, now = Date.now()) {
  if (!secret || !header) return false;
  let ts = '';
  const h1: string[] = [];
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 'ts') ts = v;
    else if (k === 'h1') h1.push(v);
  }
  if (!/^\d+$/.test(ts) || !h1.length) return false;
  if (Math.abs(now / 1000 - Number(ts)) > TOLERANCE_SECONDS) return false;
  const expected = await hmacHex(secret, `${ts}:${rawBody}`);
  return h1.some((s) => same(s.toLowerCase(), expected));
}

// Which environment signed this call, or null when no key matches.
async function signedBy(rawBody: string, header: string, now = Date.now()): Promise<Env | null> {
  for (const s of SECRETS) {
    if (await verifySignature(rawBody, header, s.secret, now)) return s.env;
  }
  return null;
}

Deno.serve(async (req) => {
  if (new URL(req.url).pathname.replace(/\/+$/, '').endsWith('/redeem')) return redeem(req);
  if (req.method !== 'POST') return text('Method not allowed', 405);
  if (!SECRETS.length) return text('PADDLE_WEBHOOK_SECRET and PADDLE_WEBHOOK_SECRET_LIVE are not set', 500);

  const raw = await req.text(); // the raw body, before any parsing, as the signature needs
  const ENV = await signedBy(raw, req.headers.get('paddle-signature') ?? '');
  if (!ENV) return text('Bad signature', 401);

  let ev: any;
  try { ev = JSON.parse(raw); } catch { return text('Bad JSON', 400); }
  if (ev?.event_type !== 'transaction.completed') return text('Ignored', 200);

  const t = ev.data ?? {};
  if (typeof t.id !== 'string' || !/^txn_[a-z0-9]+$/.test(t.id)) return text('No transaction id', 400);

  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });

  // The account comes from customData, which the site sets for signed in buyers.
  // It is checked against auth.users, so a made up id is stored as no account rather than failing.
  let userId: string | null = typeof t.custom_data?.supabase_user_id === 'string' && UUID.test(t.custom_data.supabase_user_id)
    ? t.custom_data.supabase_user_id : null;
  let user: any = null;
  if (userId) {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error && (error as any).status !== 404 && !/not found/i.test(error.message)) return text('Could not check the account', 500);
    user = data?.user ?? null;
    if (!user) userId = null;
  }

  const item = Array.isArray(t.items) ? t.items[0] : null;
  const total = Number(t.details?.totals?.grand_total);
  const priceId = String(item?.price?.id ?? item?.price_id ?? '').slice(0, 64) || null;
  // The kind comes from the price (family) or the gift page's custom data (gift). The number of places
  // always comes from the price, never from the custom data, so nobody can turn one payment into more codes.
  const family = priceId && FAMILY_PRICES[priceId] ? FAMILY_PRICES[priceId] : 0;
  const kind = family ? 'family' : t.custom_data?.afterstate_kind === 'gift' ? 'gift' : 'self';
  const row = {
    transaction_id: t.id,
    user_id: userId,
    customer_id: typeof t.customer_id === 'string' ? t.customer_id.slice(0, 64) : null,
    price_id: priceId,
    kind,
    seats: family || 1,
    gift_to: kind === 'gift' ? clean(t.custom_data?.gift_to, 60) : null,
    gift_message: kind === 'gift' ? clean(t.custom_data?.gift_message, 500) : null,
    status: String(t.status ?? 'completed').slice(0, 32),
    currency: typeof t.currency_code === 'string' ? t.currency_code.slice(0, 3) : null,
    total_minor: Number.isFinite(total) ? Math.round(total) : null,
    environment: ENV,
    event_id: typeof ev.event_id === 'string' ? ev.event_id.slice(0, 64) : null,
    occurred_at: ev.occurred_at ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Paddle retries on any answer other than 200, so a failed write is answered with 500 to try again.
  const { error } = await admin.from('purchases').upsert(row, { onConflict: 'transaction_id' });
  if (error) return text('Could not save', 500);

  // Welcome email with the certificate. A failure answers 500 so Paddle tries again later; the purchase
  // row is already saved and saving it again changes nothing.
  if (kind !== 'self') {
    const { data: codes, error: codeError } = await admin.rpc('issue_codes', { p_txn: row.transaction_id });
    if (codeError || !codes?.length) return text('Saved, codes failed', 500);
    if (user?.email) {
      try {
        await buyerCodesOnce(admin, row, user, codes);
      } catch (e) {
        console.error('codes email failed', row.transaction_id, String(e));
        return text('Saved, codes email failed', 500);
      }
    }
    return text('OK', 200);
  }

  if (user?.email) {
    try {
      await welcomeOnce(admin, row, user);
    } catch (e) {
      console.error('welcome email failed', row.transaction_id, String(e));
      return text('Saved, welcome email failed', 500);
    }
  }
  return text('OK', 200);
});

// Sends the welcome email for one purchase, at most once.
// The row is claimed first (welcome_claimed_at), so two deliveries of the same event at the same time
// cannot both send. A claim older than 10 minutes without a send counts as failed and can be taken again.
// Resend also gets an Idempotency-Key, which stops a repeat of the same send for 24 hours.
// once(): claim a row (welcome_claimed_at), run send, then mark it (welcome_sent_at). Used for purchases
// (welcome or codes email) and for plan_codes (welcome for the person who used the code).
async function once(admin: any, table: string, keyCol: string, key: string, send: () => Promise<void>) {
  const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: claimed, error: claimError } = await admin.from(table)
    .update({ welcome_claimed_at: new Date().toISOString() })
    .eq(keyCol, key)
    .is('welcome_sent_at', null)
    .or(`welcome_claimed_at.is.null,welcome_claimed_at.lt.${stale}`)
    .select(keyCol);
  if (claimError) throw new Error(`claim: ${claimError.message}`);
  if (!claimed?.length) return; // already sent, or another delivery is sending it right now
  try {
    await send();
  } catch (e) {
    // Release the claim so the next try can send it.
    await admin.from(table).update({ welcome_claimed_at: null }).eq(keyCol, key);
    throw e;
  }
  const { error: doneError } = await admin.from(table).update({ welcome_sent_at: new Date().toISOString() }).eq(keyCol, key);
  if (doneError) console.error('sent but not marked', table, key, doneError.message);
}

async function nameOf(admin: any, user: any) {
  const { data: profile } = await admin.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  return String(profile?.full_name || user.user_metadata?.full_name || user.user_metadata?.name || '').trim().slice(0, 120);
}

async function sendWelcome(d: any, environment: string, key: string) {
  const pdf = await certificatePdf(PDFLib, fontkit, await fonts(), d);
  const subject = (environment === 'sandbox' ? '[Test] ' : '') + welcomeSubject(d.founding);
  await sendMail(d.email, subject, welcomeEmail(SITE_URL, d), [
    { filename: 'Afterstate-certificate.pdf', content: toBase64(pdf) },
  ], key);
}

async function welcomeOnce(admin: any, row: any, user: any) {
  await once(admin, 'purchases', 'transaction_id', row.transaction_id, async () => {
    await sendWelcome({
      name: await nameOf(admin, user),
      email: String(user.email),
      date: longDate(row.occurred_at),
      amount: money(row.total_minor, row.currency),
      orderId: row.transaction_id,
      founding: isFounding(row.price_id),
    }, row.environment, `welcome-${row.transaction_id}`);
  });
}

// The buyer of a gift or family plan gets one email with every code and its link.
async function buyerCodesOnce(admin: any, row: any, user: any, codes: { code: string; seat: number }[]) {
  await once(admin, 'purchases', 'transaction_id', row.transaction_id, async () => {
    const d = {
      name: await nameOf(admin, user),
      kind: row.kind,
      giftTo: row.gift_to,
      codes: codes.map((c) => c.code),
      amount: money(row.total_minor, row.currency),
      orderId: row.transaction_id,
    };
    const subject = (row.environment === 'sandbox' ? '[Test] ' : '') + codesSubject(d);
    await sendMail(String(user.email), subject, codesEmail(SITE_URL, d), [], `codes-${row.transaction_id}`);
  });
}

// POST /redeem: a signed in person uses a gift or family code.
async function redeem(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Please sign in first.' }, 401);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const code = typeof body?.code === 'string' ? body.code.slice(0, 40) : '';
  if (!code) return json({ error: 'Please enter your code.' }, 400);

  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });
  const { data: who, error: authError } = await admin.auth.getUser(token);
  const user = who?.user;
  if (authError || !user) return json({ error: 'Please sign in again.' }, 401);

  const { data: r, error } = await admin.rpc('redeem_code', { p_user: user.id, p_code: code });
  if (error) {
    // Messages raised by redeem_code are written for people; anything else is not shown.
    const known = /code|plan|sign in|sandbox|minutes/i.test(error.message ?? '') && (error.message ?? '').length < 200;
    return json({ error: known ? error.message : 'The code could not be used just now. Please try again.' }, 400);
  }

  // Welcome email and certificate, once per code. A failed email never undoes the code: using the
  // code again from the same account (the app does this on the next visit) tries the email again.
  let welcome = true;
  try {
    const { data: c } = await admin.from('plan_codes').select('code,kind,environment,buyer_id,redeemed_at,transaction_id').eq('code', r.code).maybeSingle();
    const { data: pu } = await admin.from('purchases').select('price_id,gift_message').eq('transaction_id', c.transaction_id).maybeSingle();
    let from = '';
    if (c.buyer_id && c.buyer_id !== user.id) {
      const { data: bp } = await admin.from('profiles').select('full_name').eq('id', c.buyer_id).maybeSingle();
      from = String(bp?.full_name ?? '').trim().slice(0, 120);
    }
    await once(admin, 'plan_codes', 'code', c.code, async () => {
      await sendWelcome({
        name: await nameOf(admin, user),
        email: String(user.email),
        date: longDate(c.redeemed_at),
        orderId: c.code,
        founding: isFounding(pu?.price_id ?? null),
        via: c.kind,
        from,
        message: c.kind === 'gift' && c.buyer_id !== user.id ? (pu?.gift_message ?? '') : '',
      }, c.environment, `welcome-${c.code}`);
    });
  } catch (e) {
    welcome = false;
    console.error('code welcome failed', String(e));
  }
  return json({ ok: true, kind: r.kind, already: !!r.already, welcome }, 200);
}

async function sendMail(to: string, subject: string, html: string, attachments: { filename: string; content: string }[], key: string) {
  if (!RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, html, attachments }),
  });
  if (!r.ok) throw new Error(`Resend error ${r.status}: ${await r.text()}`);
}

// The certificate fonts are the site's own files, loaded once per function instance.
let fontCache: Promise<Record<string, Uint8Array>> | null = null;
function fonts() {
  const get = async (file: string) => {
    const r = await fetch(`${SITE_URL}/assets/fonts/${file}`);
    if (!r.ok) throw new Error(`font ${file}: ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  fontCache ??= Promise.all([
    get('afterstate-serif.ttf'), get('afterstate-serif-italic.ttf'), get('afterstate-sans-medium.ttf'), get('afterstate-signature.ttf'),
  ]).then(([serif, serifItalic, sansMedium, script]) => ({ serif, serifItalic, sansMedium, script }));
  fontCache.catch(() => { fontCache = null; });
  return fontCache;
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// --- welcome start: the email and the certificate. Plain JavaScript, tested by tests/e2e/welcome.test.mjs.

/** 16 December 2026, in UTC. */
function longDate(iso) {
  const t = new Date(iso);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(isNaN(t.getTime()) ? new Date() : t);
}

/** $49 from 4900 and USD ($49.50 when there are cents). Other currencies read 49.00 EUR; zero decimal ones (JPY, KRW) are shown as they are. */
function money(minor, currency) {
  const cur = String(currency || 'USD').toUpperCase();
  const zero = ['JPY', 'KRW'].includes(cur);
  const n = Number(minor);
  if (!Number.isFinite(n)) return cur === 'USD' ? '$' : cur;
  if (cur === 'USD') return '$' + (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2));
  return `${zero ? n.toFixed(0) : (n / 100).toFixed(2)} ${cur}`;
}

function welcomeSubject(founding) {
  return founding ? 'Welcome, founding member' : 'Welcome to Afterstate';
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function firstName(s) { return String(s ?? '').trim().split(/\s+/)[0] || ''; }

// The first line of the welcome email: a purchase, a gift, or a place in someone's family plan.
function viaLine(d) {
  const who = d.from ? escHtml(d.from) : '';
  if (d.via === 'gift') return `${who || 'Someone who cares about you'} gave you Afterstate as a gift. Your plan is paid for and ready, with nothing for you to pay.`;
  if (d.via === 'family' && who) return `${who} gave you a place in their Afterstate family plan. Your plan is paid for and ready, with nothing for you to pay.`;
  if (d.via === 'family') return 'You are using a place in your family plan. Your plan is paid for and ready.';
  return `Thank you for joining Afterstate${d.founding ? ' as one of its first members' : ''}. Your payment went through and your membership is confirmed.`;
}

// The email: tables and inline styles, so it holds up in Gmail, Outlook and Apple Mail.
// Mail apps drop web fonts, so it uses Georgia and Helvetica.
function welcomeEmail(site, d) {
  const sans = 'Helvetica,Arial,sans-serif';
  const serif = "Georgia,'Times New Roman',serif";
  const step = (n, h, b) => `<tr>
<td valign="top" style="width:34px;padding:0 0 18px;font-family:${serif};font-style:italic;font-size:26px;line-height:1;color:#c8401a">${n}</td>
<td valign="top" style="padding:2px 0 18px"><p style="margin:0 0 4px;font-family:${serif};font-size:18px;color:#1c1a17">${h}</p>
<p style="margin:0;font-family:${sans};font-size:14px;line-height:1.55;color:#4a453e">${b}</p></td></tr>`;
  const row = (k, v) => `<tr><td style="padding:9px 0;border-top:1px solid #d9cfbf;font-family:${sans};font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#8a8070;width:130px">${k}</td>
<td style="padding:9px 0;border-top:1px solid #d9cfbf;font-family:${serif};font-size:16px;color:#1c1a17">${v}</td></tr>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${welcomeSubject(d.founding)}</title></head>
<body style="margin:0;padding:0;background:#f5f0e8">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Your membership is confirmed, and your certificate is attached.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f0e8"><tr><td align="center" style="padding:36px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">

<tr><td style="padding:0 0 36px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px;vertical-align:middle"><img src="${escHtml(site)}/assets/brand/afterstate-mark-email.png" width="44" height="31" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;font-family:${serif};font-style:italic;font-size:26px;color:#c8401a">Afterstate</td></tr></table></td></tr>

<tr><td style="font-family:${serif};font-size:40px;line-height:1.1;color:#1c1a17;padding:0 0 22px">${d.founding ? 'Welcome,<br><span style="font-style:italic;color:#c8401a">founding member.</span>' : 'Welcome to<br><span style="font-style:italic;color:#c8401a">Afterstate.</span>'}</td></tr>

<tr><td style="font-family:${serif};font-size:18px;line-height:1.6;color:#1c1a17;padding:0 0 24px">
<p style="margin:0 0 14px">${d.name ? `Hi ${escHtml(String(d.name).trim().split(/\s+/)[0])},` : 'Hi,'}</p>
<p style="margin:0 0 14px">${viaLine(d)}</p>
<p style="margin:0">We attached a small certificate to mark the day. Our sincere hope is that your plan stays inactive for many, many years.</p></td></tr>

${d.message ? `<tr><td style="padding:0 0 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-left:3px solid #c8401a"><tr><td style="padding:4px 20px">
<p style="margin:0 0 6px;font-family:${sans};font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#8a8070">${d.from ? `A note from ${escHtml(firstName(d.from))}` : 'A note with your gift'}</p>
<p style="margin:0;font-family:${serif};font-style:italic;font-size:18px;line-height:1.55;color:#1c1a17;white-space:pre-line">${escHtml(d.message)}</p>
</td></tr></table></td></tr>` : ''}

${d.founding ? `<tr><td style="padding:0 0 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eee6d8;border-left:3px solid #c8401a"><tr><td style="padding:18px 20px">
<p style="margin:0 0 6px;font-family:${serif};font-style:italic;font-size:19px;color:#c8401a">${d.via ? 'Your founding place is yours to keep.' : 'Your founding price is yours to keep.'}</p>
<p style="margin:0;font-family:${sans};font-size:14px;line-height:1.55;color:#1c1a17">${d.via ? 'It is paid for, once.' : `${escHtml(d.amount)}, paid once.`} There are no renewals and nothing is charged again, for as long as your account exists.</p>
</td></tr></table></td></tr>` : ''}

<tr><td style="font-family:${sans};font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#1c1a17;padding:0 0 16px">Your first three steps</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${step(1, 'Add your accounts.', 'Choose the platforms you use and decide what should happen to each one: delete, memorialise, cancel or pass on.')}
${step(2, 'Choose a trusted person.', 'Invite the people who will carry out your plan. They see nothing until the time comes.')}
${step(3, 'Set your first check in.', 'Pick every 30, 60 or 90 days. If you go quiet, we ask your trusted contacts whether you are OK.')}
</table></td></tr>

<tr><td style="padding:8px 0 36px"><a href="${escHtml(site)}/app/" style="background:#c8401a;color:#f5f0e8;text-decoration:none;font-family:${sans};font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:15px 24px;display:inline-block">Open my plan</a></td></tr>

<tr><td style="border-top:1px solid #1c1a17;padding:22px 0 8px">
<p style="margin:0 0 6px;font-family:${serif};font-style:italic;font-size:19px;color:#1c1a17">Keep this email.</p>
<p style="margin:0 0 14px;font-family:${sans};font-size:14px;line-height:1.55;color:#4a453e">It confirms your membership. The attached certificate says the same on one page, to print, frame or file with your important papers.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row('Membership', d.founding ? 'Founding member' : 'Member')}
${row('Date', escHtml(d.date))}
${row(d.via ? 'Code' : 'Order number', `<span style="font-family:${sans};font-size:14px">${escHtml(d.orderId)}</span>`)}
</table></td></tr>

<tr><td style="padding:28px 0 0;font-family:${sans};font-size:12px;line-height:1.6;color:#8a8070">
${d.via ? '' : '<p style="margin:0 0 8px">Payment is handled by Paddle.com, our Merchant of Record, who emails your receipt separately. You can ask for a full refund within 15 days of purchase.</p>'}
<p style="margin:0 0 8px">Questions? Just reply, or write to <a href="mailto:hello@afterstate.xyz" style="color:#8a8070">hello@afterstate.xyz</a>.</p>
<p style="margin:0">Afterstate never asks for passwords.</p></td></tr>

</table></td></tr></table></body></html>`;
}

function codesSubject(d) {
  if (d.kind === 'family') return `Your Afterstate family plan: ${d.codes.length} places`;
  return d.giftTo ? `Your Afterstate gift for ${d.giftTo} is ready` : 'Your Afterstate gift is ready';
}

// The buyer's email for a gift or family plan: every code with its own link, and how to pass them on.
function codesEmail(site, d) {
  const sans = 'Helvetica,Arial,sans-serif';
  const serif = "Georgia,'Times New Roman',serif";
  const family = d.kind === 'family';
  const link = (c) => `${escHtml(site)}/app/#/redeem/${escHtml(c)}`;
  const codeRow = (c, i) => `<tr><td style="padding:14px 0;border-top:1px solid #d9cfbf">
<p style="margin:0 0 4px;font-family:${sans};font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#8a8070">${family ? `Place ${i + 1}` : (d.giftTo ? `For ${escHtml(d.giftTo)}` : 'Gift code')}</p>
<p style="margin:0 0 6px;font-family:${sans};font-size:20px;letter-spacing:2px;color:#1c1a17">${escHtml(c)}</p>
<p style="margin:0;font-family:${sans};font-size:13px;line-height:1.5"><a href="${link(c)}" style="color:#c8401a">${link(c)}</a></p></td></tr>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escHtml(codesSubject(d))}</title></head>
<body style="margin:0;padding:0;background:#f5f0e8">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${family ? 'Your family plan codes, one for each person.' : 'Your gift code, ready to pass on.'}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f0e8"><tr><td align="center" style="padding:36px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 0 36px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px;vertical-align:middle"><img src="${escHtml(site)}/assets/brand/afterstate-mark-email.png" width="44" height="31" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;font-family:${serif};font-style:italic;font-size:26px;color:#c8401a">Afterstate</td></tr></table></td></tr>
<tr><td style="font-family:${serif};font-size:40px;line-height:1.1;color:#1c1a17;padding:0 0 22px">${family ? 'Your family plan<br><span style="font-style:italic;color:#c8401a">is ready.</span>' : 'Your gift<br><span style="font-style:italic;color:#c8401a">is ready.</span>'}</td></tr>
<tr><td style="font-family:${serif};font-size:18px;line-height:1.6;color:#1c1a17;padding:0 0 24px">
<p style="margin:0 0 14px">${d.name ? `Hi ${escHtml(firstName(d.name))},` : 'Hi,'}</p>
<p style="margin:0 0 14px">Thank you. Your payment went through${family ? `, and here are your ${d.codes.length} codes, one for each person.` : ', and here is your gift code.'}</p>
<p style="margin:0">We have not emailed anyone. Send each link yourself, in a message or a card. Each code works once, for one account, and gives the full Afterstate plan with nothing more to pay.</p></td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${d.codes.map(codeRow).join('')}</table></td></tr>
<tr><td style="padding:26px 0 8px;font-family:${sans};font-size:14px;line-height:1.6;color:#4a453e">
<p style="margin:0 0 8px;font-family:${serif};font-style:italic;font-size:19px;color:#1c1a17">How they use it</p>
<p style="margin:0 0 8px">They open the link, create a free account or sign in, and the code unlocks the full plan. They get a welcome email and certificate of their own.</p>
${family ? '<p style="margin:0">To use a place yourself, open one link while you are signed in to your own account.</p>' : ''}</td></tr>
<tr><td style="padding:22px 0 36px"><a href="${escHtml(site)}/app/#/gifts" style="background:#c8401a;color:#f5f0e8;text-decoration:none;font-family:${sans};font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:15px 24px;display:inline-block">See my codes</a></td></tr>
<tr><td style="border-top:1px solid #1c1a17;padding:22px 0 0;font-family:${sans};font-size:12px;line-height:1.6;color:#8a8070">
<p style="margin:0 0 8px">Keep this email: it holds your codes. Order number ${escHtml(d.orderId)}, ${escHtml(d.amount)}.</p>
<p style="margin:0 0 8px">Payment is handled by Paddle.com, our Merchant of Record, who emails your receipt separately. You can ask for a full refund within 15 days of purchase.</p>
<p style="margin:0">Questions? Just reply, or write to <a href="mailto:hello@afterstate.xyz" style="color:#8a8070">hello@afterstate.xyz</a>.</p></td></tr>
</table></td></tr></table></body></html>`;
}

// The certificate: one landscape A4 page, warm and a little tongue in cheek. No member number, so it
// never shows how many members there are.
const PAPER = [0xf5, 0xf0, 0xe8], INK = [0x1c, 0x1a, 0x17], RED = [0xc8, 0x40, 0x1a], MUTED = [0x8a, 0x80, 0x70], RULE = [0xd9, 0xcf, 0xbf], SOFT = [0x4a, 0x45, 0x3e];

async function certificatePdf(PDFLib, fontkit, fonts, d) {
  const { PDFDocument, rgb } = PDFLib;
  const c = (a) => rgb(a[0] / 255, a[1] / 255, a[2] / 255);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle('Afterstate membership certificate');
  doc.setAuthor('Afterstate');
  doc.setCreator('afterstate.xyz');
  doc.setProducer('Afterstate');
  const serif = await doc.embedFont(fonts.serif, { subset: true });
  const serifIt = await doc.embedFont(fonts.serifItalic, { subset: true });
  const sansMed = await doc.embedFont(fonts.sansMedium, { subset: true });
  const script = await doc.embedFont(fonts.script, { subset: true });

  const W = 841.89, H = 595.28, CX = W / 2;
  const page = doc.addPage([W, H]);
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: c(PAPER) });
  // Double frame, like an old certificate.
  page.drawRectangle({ x: 26, y: 26, width: W - 52, height: H - 52, borderColor: c(INK), borderWidth: 1.2 });
  page.drawRectangle({ x: 33, y: 33, width: W - 66, height: H - 66, borderColor: c(RULE), borderWidth: 0.6 });

  // pdf-lib has no letter spacing, so spaced capitals are drawn one letter at a time.
  const spaced = (s, x, y, font, size, color, sp) => {
    for (const ch of s) { page.drawText(ch, { x, y, font, size, color: c(color) }); x += font.widthOfTextAtSize(ch, size) + sp; }
  };
  const spacedW = (s, font, size, sp) => font.widthOfTextAtSize(s, size) + sp * (s.length - 1);
  const center = (s, y, font, size, color = INK, sp = 0) => {
    const w = spacedW(s, font, size, sp);
    if (sp) spaced(s, CX - w / 2, y, font, size, color, sp);
    else page.drawText(s, { x: CX - w / 2, y, font, size, color: c(color) });
  };
  const fit = (s, font, max, size) => { while (size > 14 && font.widthOfTextAtSize(s, size) > max) size -= 1; return size; };

  // Horizon mark, centred at the top (drawn in a 100 x 100 box, art spans x 10..90).
  const mk = 0.62, mx = CX - 50 * mk, my = H - 40;
  page.drawSvgPath('M20 64 A30 30 0 0 1 80 64', { x: mx, y: my, scale: mk, borderColor: c(RED), borderWidth: 6 * mk, borderLineCap: 1 });
  page.drawSvgPath('M10 74 H90', { x: mx, y: my, scale: mk, borderColor: c(INK), borderWidth: 4 * mk, borderLineCap: 1 });
  page.drawSvgPath('M32 84 H68', { x: mx, y: my, scale: mk, borderColor: c(INK), borderWidth: 4 * mk, borderLineCap: 1, borderOpacity: 0.5 });

  let y = H - 118;
  center('Afterstate', y, serifIt, 22, RED);
  y -= 46;
  center('CERTIFICATE OF MEMBERSHIP', y, sansMed, 9, SOFT, 3);

  y -= 46;
  center('This is to certify that', y, serifIt, 17, SOFT);
  y -= 52;
  // A name the font cannot draw (another script) would print as empty boxes, so the email is used instead.
  const chars = new Set(serif.getCharacterSet());
  const who = d.name && [...d.name].every((ch) => chars.has(ch.codePointAt(0))) ? d.name : d.email;
  center(who, y, serif, fit(who, serif, W - 200, 44), INK);
  page.drawLine({ start: { x: CX - 190, y: y - 14 }, end: { x: CX + 190, y: y - 14 }, thickness: 0.6, color: c(RULE) });

  y -= 48;
  center(`put their digital affairs in order with Afterstate on ${d.date},`, y, serif, 17, INK);
  y -= 24;
  center(d.founding ? 'as one of its very first founding members.' : 'and is now a member in good standing.', y, serif, 17, INK);

  y -= 50;
  center('We sincerely hope this plan stays', y, serifIt, 25, RED);
  y -= 30;
  center('inactive for many, many years.', y, serifIt, 25, RED);

  // Bottom row: date on the left, seal in the middle, number on the right.
  const by = 92, colW = 170;
  const foot = (label, value, x) => {
    page.drawLine({ start: { x: x - colW / 2, y: by + 22 }, end: { x: x + colW / 2, y: by + 22 }, thickness: 0.6, color: c(INK) });
    const vw = serif.widthOfTextAtSize(value, 12.5);
    page.drawText(value, { x: x - vw / 2, y: by + 30, font: serif, size: 12.5, color: c(INK) });
    spaced(label, x - spacedW(label, sansMed, 7, 1.6) / 2, by + 8, sansMed, 7, MUTED, 1.6);
  };
  foot('DATE OF MEMBERSHIP', d.date, 170);
  // The Afterstate signature: the wordmark written by hand, over the line, signed by the team.
  const sigX = W - 170, sig = 'Afterstate', sigSize = 40;
  const sigW = script.widthOfTextAtSize(sig, sigSize);
  page.drawText(sig, { x: sigX - sigW / 2, y: by + 31, font: script, size: sigSize, color: c(INK) });
  page.drawLine({ start: { x: sigX - colW / 2, y: by + 22 }, end: { x: sigX + colW / 2, y: by + 22 }, thickness: 0.6, color: c(INK) });
  const team = 'THE AFTERSTATE TEAM';
  spaced(team, sigX - spacedW(team, sansMed, 7, 1.6) / 2, by + 8, sansMed, 7, MUTED, 1.6);

  // Seal: an embossed red foil seal. Raised look from layered shadow and highlight offsets.
  const sy = by + 24, R = 46;
  const SHADOW = [0x8a, 0x2a, 0x10], LIGHT = [0xe3, 0x72, 0x4c], DEEP = [0xa8, 0x35, 0x14];
  const burst = (r1, r2, n) => {
    let p = '';
    for (let i = 0; i < n * 2; i++) {
      const a = (i * Math.PI) / n, r = i % 2 ? r2 : r1;
      p += `${i ? 'L' : 'M'}${(r * Math.sin(a)).toFixed(2)} ${(r * Math.cos(a)).toFixed(2)} `;
    }
    return p + 'Z';
  };
  const edge = burst(R, R - 4, 40);
  page.drawSvgPath(edge, { x: CX + 1.8, y: sy - 1.8, color: c(SHADOW), opacity: 0.55 });
  page.drawSvgPath(edge, { x: CX - 0.8, y: sy + 0.8, color: c(LIGHT) });
  page.drawSvgPath(edge, { x: CX, y: sy, color: c(RED) });
  // Raised rim: a light ring offset up left, a dark ring offset down right.
  for (const [dx, col, w] of [[0.9, SHADOW, 1.4], [-0.9, LIGHT, 1.4], [0, DEEP, 0.6]]) {
    page.drawCircle({ x: CX + dx, y: sy - dx, size: R - 9, borderColor: c(col), borderWidth: w });
    page.drawCircle({ x: CX + dx, y: sy - dx, size: R - 24, borderColor: c(col), borderWidth: w * 0.8 });
  }
  // Lettering around the ring, pressed into the foil.
  const ring = d.founding ? 'FOUNDING MEMBER  \u2022  AFTERSTATE  \u2022  ' : 'MEMBER  \u2022  AFTERSTATE  \u2022  MEMBER  \u2022  AFTERSTATE  \u2022  ';
  const ts = 6.2, tr = R - 18.8;
  const total = [...ring].reduce((t, ch) => t + sansMed.widthOfTextAtSize(ch, ts), 0);
  const gap = (2 * Math.PI * tr - total) / ring.length;
  let th = 0;
  for (const ch of ring) {
    const w = sansMed.widthOfTextAtSize(ch, ts);
    const mid = th + w / 2 / tr;
    for (const [dx, col] of [[0.5, SHADOW], [-0.4, LIGHT], [0, [0xf5, 0xe6, 0xd8]]]) {
      const x = CX + tr * Math.sin(mid) - (w / 2) * Math.cos(mid) + dx, y = sy + tr * Math.cos(mid) + (w / 2) * Math.sin(mid) - dx;
      page.drawText(ch, { x, y: y - 2.2 * 0, font: sansMed, size: ts, color: c(col), rotate: PDFLib.degrees((-mid * 180) / Math.PI) });
    }
    th += (w + gap) / tr;
  }
  // Horizon mark in the middle, raised.
  const sm = 0.3, sx = CX - 50 * sm, syy = sy + 72 * sm;
  for (const [dx, col] of [[0.7, SHADOW], [-0.6, LIGHT], [0, [0xf5, 0xe6, 0xd8]]]) {
    page.drawSvgPath('M20 64 A30 30 0 0 1 80 64', { x: sx + dx, y: syy - dx, scale: sm, borderColor: c(col), borderWidth: 6 * sm, borderLineCap: 1 });
    page.drawSvgPath('M10 74 H90', { x: sx + dx, y: syy - dx, scale: sm, borderColor: c(col), borderWidth: 4 * sm, borderLineCap: 1 });
    page.drawSvgPath('M32 84 H68', { x: sx + dx, y: syy - dx, scale: sm, borderColor: c(col), borderWidth: 4 * sm, borderLineCap: 1 });
  }

  const fine = 'afterstate.xyz';
  page.drawText(fine, { x: CX - sansMed.widthOfTextAtSize(fine, 7.5) / 2, y: 46, font: sansMed, size: 7.5, color: c(MUTED) });

  return await doc.save();
}

// --- welcome end

