// Checks the Paddle checkout switch in config.js and checkout.js, in a simulated browser (jsdom).
// Live Paddle by default, sandbox only in a tab opened with ?checkout=test, Buy button only when
// paddle.liveOpen is true or in that test tab. Paddle.js itself is replaced by a stub.
// Run: cd tests/e2e && npm install && npm test
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CONFIG = fs.readFileSync(path.join(ROOT, 'assets/js/config.js'), 'utf8');
const CHECKOUT = fs.readFileSync(path.join(ROOT, 'assets/js/checkout.js'), 'utf8');
let passed = 0;
const ok = (cond, name) => { assert.ok(cond, name); passed++; console.log('ok  ' + name); };

// Runs config.js and checkout.js on a page at `url`. `tweak` can change the config before checkout.js reads it.
function page(url, { session = {}, tweak } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url, runScripts: 'outside-only' });
  const w = dom.window;
  for (const [k, v] of Object.entries(session)) w.sessionStorage.setItem(k, v);
  const calls = { env: [], init: [], open: [] };
  w.Paddle = {
    Environment: { set: (e) => calls.env.push(e) },
    Initialize: (o) => calls.init.push(o),
    Checkout: { open: (o) => calls.open.push(o) }
  };
  w.eval(CONFIG);
  if (tweak) tweak(w.AFTERSTATE_CONFIG);
  w.eval(CHECKOUT);
  return { w, co: w.AfterstateCheckout, calls };
}
const user = { id: '11111111-2222-3333-4444-555555555555', email: 'buyer@example.com' };

const cfg = new JSDOM('', { runScripts: 'outside-only' }).window;
cfg.eval(CONFIG);
const P = cfg.AFTERSTATE_CONFIG.paddle;
ok(P.liveOpen === true, 'config: live payments are open (liveOpen true)');
ok(/^live_/.test(P.live.clientToken) && /^pri_/.test(P.live.priceId), 'config: live token and price are set');
ok(/^test_/.test(P.sandbox.clientToken) && /^pri_/.test(P.sandbox.priceId), 'config: sandbox token and price are set');
ok(P.live.priceId !== P.sandbox.priceId, 'config: live and sandbox prices differ');
ok(!/pdl_ntfset_|secret/i.test(JSON.stringify(P)), 'config: no webhook secret in the browser config');

{
  const { co, calls } = page('https://afterstate.test/pricing');
  ok(co.environment === 'production', 'default visit uses live Paddle');
  ok(co.buyVisible() === true, 'default visit shows the Buy button now that liveOpen is true');
  await co.open(user);
  ok(calls.env.length === 0, 'live checkout does not switch Paddle.js to sandbox');
  ok(calls.init[0].token === P.live.clientToken, 'live checkout uses the live client token');
  ok(calls.open[0].items[0].priceId === P.live.priceId, 'live checkout uses the live price');
  ok(calls.open[0].customData.supabase_user_id === user.id && calls.open[0].customer.email === user.email, 'checkout carries the account id and email');
}
{
  const { co, calls, w } = page('https://afterstate.test/pricing?checkout=test');
  ok(co.environment === 'sandbox', '?checkout=test uses the sandbox');
  ok(co.buyVisible() === true, '?checkout=test shows the Buy button');
  await co.open(user);
  ok(calls.env[0] === 'sandbox', 'sandbox checkout switches Paddle.js to sandbox');
  ok(calls.init[0].token === P.sandbox.clientToken && calls.open[0].items[0].priceId === P.sandbox.priceId, 'sandbox checkout uses the sandbox token and price');
  const again = page('https://afterstate.test/app/', { session: { afterstate_checkout_test: w.sessionStorage.getItem('afterstate_checkout_test') } });
  ok(again.co.environment === 'sandbox', 'test mode is remembered in the same tab');
  const off = page('https://afterstate.test/pricing?checkout=off', { session: { afterstate_checkout_test: '1' } });
  ok(off.co.environment === 'production', '?checkout=off goes back to live');
}
{
  const { co } = page('https://afterstate.test/pricing', { tweak: (c) => { c.paddle.liveOpen = true; } });
  ok(co.environment === 'production' && co.buyVisible() === true, 'liveOpen true shows the Buy button on live Paddle');
}

// Pricing page with live payments open: a signed in visitor sees Buy, and it opens the live checkout.
async function pricing(user, bought = []) {
  const html = fs.readFileSync(path.join(ROOT, 'pricing.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'https://afterstate.test/pricing', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = { env: [], init: [], open: [] };
  w.Paddle = { Environment: { set: (e) => calls.env.push(e) }, Initialize: (o) => calls.init.push(o), Checkout: { open: (o) => calls.open.push(o) } };
  w.AfterstateApi = { user: async () => user, purchases: async (env) => { calls.env.push('asked:' + env); return bought; }, settings: async () => ({}) };
  w.eval(CONFIG); w.eval(CHECKOUT);
  w.eval(fs.readFileSync(path.join(ROOT, 'assets/js/pricing.js'), 'utf8'));
  await new Promise((r) => setTimeout(r, 20));
  const q = (s) => w.document.querySelector(s);
  return { w, q, calls };
}
{
  const { q, calls } = await pricing(user);
  ok(!q('[data-buy]').hidden && !q('[data-buy-row]').hidden, 'pricing: signed in visitor sees the Buy button');
  ok(q('[data-buy-test]').hidden, 'pricing: no test mode note on the live page');
  ok(calls.env.includes('asked:production'), 'pricing: checks live purchases only');
  q('[data-buy-btn]').click();
  await new Promise((r) => setTimeout(r, 20));
  ok(calls.init[0]?.token === P.live.clientToken && calls.open[0]?.items[0].priceId === P.live.priceId && !calls.env.includes('sandbox'), 'pricing: Buy opens the live checkout with the live price');
}
{
  const { q } = await pricing(null);
  ok(!q('[data-buy]').hidden && q('[data-buy-row]').hidden && !q('[data-buy-signin]').hidden, 'pricing: signed out visitor is asked to sign in first');
}
{
  const { q } = await pricing(user, [{ transaction_id: 'txn_1' }]);
  ok(q('[data-buy-row]').hidden && !q('[data-buy-done]').hidden, 'pricing: someone who already bought sees no Buy button');
}

// Gifts and family plans
ok(P.live.familyPrices[2] === 'pri_01ma1svgha0y4bvh2gabyqag2t' && P.live.familyPrices[3] === 'pri_01ma1svs1ymy63h9q80ytf0qnr'
  && P.sandbox.familyPrices[2] === 'pri_01ma1sq7gdh6e7dfq8scf5nn41' && P.sandbox.familyPrices[3] === 'pri_01ma1sqfsk7a58qds17fvekavg', 'family plan prices match Paddle (live and sandbox, 2 and 3 people)');
{
  const hook = (await import('node:fs')).readFileSync(new URL('../../supabase/functions/paddle-webhook/index.ts', import.meta.url), 'utf8');
  const pairs = [[P.live.familyPrices[2], 2], [P.live.familyPrices[3], 3], [P.sandbox.familyPrices[2], 2], [P.sandbox.familyPrices[3], 3]];
  ok(pairs.every(([id, n]) => hook.includes(`${id}=${n}`)), 'webhook knows the same family prices with the right number of places');
}
{
  const { co, calls } = page('https://afterstate.test/gift?checkout=test');
  await co.open(user, { kind: 'gift', giftTo: 'Mum', giftMessage: 'For you.' });
  const o = calls.open[0];
  ok(o.items[0].priceId === P.sandbox.priceId, 'gift uses the same price as the plan');
  ok(o.customData.afterstate_kind === 'gift' && o.customData.gift_to === 'Mum' && o.customData.gift_message === 'For you.' && o.customData.supabase_user_id === user.id, 'gift checkout carries the kind, name and note');
  ok(/\/app\/#\/gifts$/.test(o.settings.successUrl), 'gift checkout returns to My codes');
  let err = null;
  try { await co.open(user, { kind: 'family', seats: 4 }); } catch (e) { err = e; }
  ok(err && err.userMessage === 'The family plan is not on sale yet.' && calls.open.length === 1, 'family checkout does not open without a price for that many people');
  ok(co.familyReady(2) === true && co.familyReady(3) === true && co.familyReady(4) === false, 'family plan on sale for 2 and 3 people only');
}
{
  const { co, calls } = page('https://afterstate.test/gift?checkout=test', { tweak: (c) => { c.paddle.sandbox.familyPrices = { 2: 'pri_fam2', 3: 'pri_fam3' }; } });
  await co.open(user, { kind: 'family', seats: 3 });
  ok(co.familyReady(3) && calls.open[0].items[0].priceId === 'pri_fam3' && !calls.open[0].customData.afterstate_kind, 'family checkout uses the price for its size');
  await co.open(user);
  ok(calls.open[1].items[0].priceId === P.sandbox.priceId && /\/thanks$/.test(calls.open[1].settings.successUrl), 'own plan checkout is unchanged');
}

async function giftPage(user, tweak) {
  const html = fs.readFileSync(path.join(ROOT, 'gift.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'https://afterstate.test/gift', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = { open: [] };
  w.Paddle = { Environment: { set: () => {} }, Initialize: () => {}, Checkout: { open: (o) => calls.open.push(o) } };
  w.AfterstateApi = { user: async () => user, settings: async () => ({}) };
  w.eval(CONFIG); if (tweak) tweak(w.AFTERSTATE_CONFIG); w.eval(CHECKOUT);
  w.eval(fs.readFileSync(path.join(ROOT, 'assets/js/gift.js'), 'utf8'));
  await new Promise((r) => setTimeout(r, 20));
  return { w, q: (s) => w.document.querySelector(s), calls };
}
{
  const { q } = await giftPage(null);
  ok(!q('[data-gift-signin]').hidden && q('[data-gift-buy]').hidden, 'gift page: signed out visitor is asked to sign in');
}
{
  const { q, calls } = await giftPage(user, (c) => { c.paddle.live.familyPrices = { 2: '', 3: '' }; });
  ok(!q('[data-gift-buy]').hidden && q('[data-family-buy]').hidden && !q('[data-family-soon]').hidden, 'gift page: gift on sale, family says soon while it has no price');
  q('[data-gift-to]').value = ' Mum '; q('[data-gift-message]').value = 'Love you';
  q('[data-gift-btn]').click();
  await new Promise((r) => setTimeout(r, 20));
  ok(calls.open[0]?.customData.afterstate_kind === 'gift' && calls.open[0].customData.gift_to === 'Mum' && calls.open[0].items[0].priceId === P.live.priceId, 'gift page: Buy opens a live gift checkout');
}
{
  const { q, w, calls } = await giftPage(user, (c) => { c.paddle.live.familyPrices = { 2: 'pri_live2', 3: 'pri_live3' }; });
  ok(!q('[data-family-buy]').hidden, 'gift page: family plan on sale once prices are set');
  const three = q('input[name="seats"][value="3"]'); three.checked = true; three.dispatchEvent(new w.Event('change'));
  ok(q('[data-family-btn]').textContent.includes('129 USD'), 'gift page: choosing 3 people shows 129 USD');
  q('[data-family-btn]').click();
  await new Promise((r) => setTimeout(r, 20));
  ok(calls.open[0]?.items[0].priceId === 'pri_live3', 'gift page: family Buy uses the 3 person price');
}

console.log(`\nALL ${passed} CHECKOUT CHECKS PASSED`);
