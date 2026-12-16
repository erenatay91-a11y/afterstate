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
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

type Env = 'sandbox' | 'production';
// Live key first, so a real payment is checked against it first.
const SECRETS: { secret: string; env: Env }[] = [
  { secret: Deno.env.get('PADDLE_WEBHOOK_SECRET_LIVE') ?? '', env: 'production' as Env },
  { secret: Deno.env.get('PADDLE_WEBHOOK_SECRET') ?? '', env: (Deno.env.get('PADDLE_ENV') === 'production' ? 'production' : 'sandbox') as Env },
].filter((s) => s.secret);
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

// Paddle's own libraries allow 5 seconds between signing and checking. We allow 5 minutes, so a slow
// cold start never rejects a real payment. Replaying an old event does no harm: rows are keyed by
// transaction id and the same event writes the same row.
const TOLERANCE_SECONDS = 300;

const text = (body: string, status: number) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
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
  if (userId) {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error && (error as any).status !== 404 && !/not found/i.test(error.message)) return text('Could not check the account', 500);
    if (!data?.user) userId = null;
  }

  const item = Array.isArray(t.items) ? t.items[0] : null;
  const total = Number(t.details?.totals?.grand_total);
  const row = {
    transaction_id: t.id,
    user_id: userId,
    customer_id: typeof t.customer_id === 'string' ? t.customer_id.slice(0, 64) : null,
    price_id: String(item?.price?.id ?? item?.price_id ?? '').slice(0, 64) || null,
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
  return text('OK', 200);
});
