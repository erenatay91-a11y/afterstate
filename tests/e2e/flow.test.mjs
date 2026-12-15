// End to end test of the whole flow in demo mode, in a simulated browser (jsdom).
// Covers: landing, waitlist, sign in, plan, contacts, invite, report a death, owner cancel,
// two reviewers, handover, stranger access, account delete, and the closed state without keys.
// Run: cd tests/e2e && npm install && npm test
import { JSDOM, ResourceLoader, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOSTS = new Set(['localhost', 'afterstate.test', 'afterstate.xyz']); // all served from this folder, never the network
let passed = 0;

function fileFor(urlStr) {
  const u = new URL(urlStr);
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (!path.extname(p)) p += '.html'; // like cleanUrls on Vercel
  const full = path.join(ROOT, p);
  if (!full.startsWith(ROOT)) throw new Error('bad path');
  return full;
}

class LocalLoader extends ResourceLoader {
  fetch(url) {
    const u = new URL(url);
    if (!HOSTS.has(u.hostname)) return null; // fonts and anything external are skipped
    const p = Promise.resolve(fs.readFileSync(fileFor(url)));
    p.abort = () => {};
    return p;
  }
}

const errors = [];
function open(url, store = {}, demo = true) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (!/Not implemented|Could not load link/.test(e.message)) errors.push(e.message); });
  vc.on('error', (e) => errors.push(String(e)));
  const dom = new JSDOM(fs.readFileSync(fileFor(url), 'utf8'), {
    url, runScripts: 'dangerously', resources: new LocalLoader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      Object.entries(store.local || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
      Object.entries(store.session || {}).forEach(([k, v]) => w.sessionStorage.setItem(k, v));
      if (demo) w.sessionStorage.setItem('afterstate_demo', '1'); // the real config now has a key, so force demo mode
      w.scrollTo = () => {};
      w.confirm = () => true;
      w.prompt = () => 'DELETE';
      w.alert = (m) => errors.push('alert: ' + m);
      Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async () => {} } });
    }
  });
  return dom;
}
function dump(dom) {
  const w = dom.window, local = {}, session = {};
  for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); local[k] = w.localStorage.getItem(k); }
  for (let i = 0; i < w.sessionStorage.length; i++) { const k = w.sessionStorage.key(i); session[k] = w.sessionStorage.getItem(k); }
  return { local, session };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 4000) {
  const t = Date.now();
  for (;;) {
    let v; try { v = fn(); } catch (e) { v = null; }
    if (v) return v;
    if (Date.now() - t > ms) throw new Error('Timed out waiting for: ' + label + (errors.length ? '\nPage errors: ' + errors.join('\n') : ''));
    await sleep(25);
  }
}
function ok(cond, label) { if (!cond) throw new Error('FAIL ' + label); passed++; console.log('ok  ' + label); }
const $ = (dom, s) => dom.window.document.querySelector(s);
const $$ = (dom, s) => [...dom.window.document.querySelectorAll(s)];
const text = (dom) => dom.window.document.body.textContent;
function click(dom, node) { node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); }
function type(dom, node, value) { node.value = value; node.dispatchEvent(new dom.window.Event('input', { bubbles: true })); }
function submit(dom, form) { form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); }
function button(dom, label, scope) { return [...(scope || dom.window.document).querySelectorAll('button,a')].find((b) => b.textContent.trim().startsWith(label)); }
function db(store) { return JSON.parse(store.local.afterstate_demo_db); }
function lastMailTo(store, email, match) { return db(store).outbox.find((m) => m.to === email && (!match || m.subject.includes(match))); }
// Each person uses their own browser: switch the demo session to them, or to nobody.
function as(store, email) {
  const d = db(store);
  const u = email ? d.users.find((x) => x.email === email) : null;
  d.session = u ? u.id : null;
  return { local: { ...store.local, afterstate_demo_db: JSON.stringify(d) }, session: store.session };
}
function linkIn(mail) { return mail.text.match(/https?:\/\/\S+/)[0]; }

async function signIn(store, email, startUrl = 'http://localhost/app/') {
  if (store.local && store.local.afterstate_demo_db) store = as(store, null);
  let dom = open(startUrl, store);
  await waitFor(() => $(dom, 'main form[data-auth=signin]'), 'sign in form for ' + email);
  click(dom, $(dom, 'button[data-mode=link]'));
  const form = await waitFor(() => $(dom, 'main form[data-auth=link]'), 'email link form for ' + email);
  type(dom, form.querySelector('input[type=email]'), email);
  submit(dom, form);
  await waitFor(() => /Check your inbox/.test(text(dom)), 'magic link sent');
  store = dump(dom); dom.window.close();
  const link = linkIn(lastMailTo(store, email, 'sign in'));
  dom = open(link, store);
  await waitFor(() => $(dom, '#app-nav a'), 'signed in nav for ' + email);
  return dom;
}
async function goTo(dom, route, ready) {
  dom.window.location.hash = '#/' + route;
  await waitFor(ready, 'route ' + route);
}

// ------------------------------------------------------------------ landing
let store = {};
let dom = open('http://localhost/');
await waitFor(() => $(dom, '.hero a[data-start]').getAttribute('href') === '/app/?demo=1#/signup', 'landing CTA');
ok(true, 'landing has one main button that opens sign up');
ok($$(dom, '#problem .pi').length === 3, 'landing states the problem in three points');
ok($$(dom, '#solution .ft').length === 3 && $$(dom, '#solution img').length === 3, 'landing shows the three step solution with the illustrations');
ok(/150\+/.test($(dom, '[data-platform-count]').textContent), 'landing counts the platforms from the catalog');
ok(!$(dom, 'form[data-waitlist]') && !$(dom, '#pricing'), 'landing is simple: no waitlist form, no pricing block');
dom.window.close();

dom = open('http://localhost/platforms');
await waitFor(() => $$(dom, '#p-list details').length === 40, 'most used list');
ok($(dom, '#p-tabs button[data-cat=top]').getAttribute('aria-pressed') === 'true', 'platforms page opens on the 40 most used');
{
  const top = $$(dom, '#p-list details');
  const checked = top.filter((d) => d.querySelector('[data-checked]'));
  ok(checked.length === 36 && checked.every((d) => /Last checked 15 Dec 2026 on /.test(d.textContent) && d.querySelector('[data-checked] a[href^="https://"]')),
    '36 of the 40 most used show the date they were checked and a link to the official page');
  const unconfirmed = top.filter((d) => !d.querySelector('[data-checked]'));
  ok(unconfirmed.map((d) => d.dataset.platform).sort().join(',') === 'bank,credit_card,tiktok,whatsapp' && unconfirmed.every((d) => /Not checked yet/.test(d.textContent)),
    'the four we could not confirm stay marked as not checked');
  ok($(dom, '[data-checked-count]').textContent === '40', 'the page says 40 platforms are checked');
}
click(dom, $(dom, '#p-tabs button[data-cat=all]'));
await waitFor(() => $$(dom, '#p-list details').length > 140, 'platform list');
ok(true, 'platforms page lists every platform');
type(dom, $(dom, '#p-search'), 'netflix');
await waitFor(() => $$(dom, '#p-list details').length === 1, 'search netflix');
ok(/Netflix/.test($(dom, '#p-list details summary').textContent) && /Rules checked/.test($(dom, '#p-list details').textContent), 'search finds Netflix, marked as checked');
type(dom, $(dom, '#p-search'), '');
click(dom, $(dom, '#p-tabs button[data-cat=crypto]'));
await waitFor(() => $(dom, '#p-list details[data-platform=metamask]') && !$(dom, '#p-list details[data-platform=netflix]'), 'crypto tab');
ok(/recovery phrase/.test($(dom, '#p-list details[data-platform=metamask]').textContent), 'crypto wallets explain the recovery phrase without asking for it');
dom.window.close();

dom = open('http://localhost/app/#/signup');
await waitFor(() => $(dom, 'main form[data-auth=signup]'), 'signup route');
ok(true, 'the start button lands on create account');
dom.window.close();

// ------------------------------------------------------------------ owner builds a plan
// ------------------------------------------------------------------ first time setup
dom = await signIn(store, 'newbie@example.com');
await waitFor(() => $(dom, '.picks'), 'setup opens for a new member');
ok(dom.window.location.hash === '#/setup' && $$(dom, '.picks .pick').length === 16, 'a new member starts with the 3 minute setup, not 157 platforms');
click(dom, button(dom, 'Next →'));
await waitFor(() => /Tick at least one account/.test(text(dom)), 'setup needs a pick');
for (const id of ['instagram', 'gmail', 'netflix']) { const cb = $(dom, `[data-pick=${id}] input`); cb.checked = true; cb.dispatchEvent(new dom.window.Event('change')); }
click(dom, button(dom, 'Next →'));
await waitFor(() => /Who should we ask if you go quiet/.test(text(dom)), 'setup step 2');
{
  const f = $(dom, 'main form');
  const ins = f.querySelectorAll('input');
  type(dom, ins[0], 'New Member'); type(dom, ins[1], 'Ayşe'); type(dom, ins[2], 'ayse@example.com'); type(dom, ins[3], 'Sister');
  submit(dom, f);
}
await waitFor(() => $(dom, '[data-setup-finish]'), 'setup step 3');
ok(/3 accounts and Ayşe as your trusted contact/.test(text(dom)), 'the last step sums up the choices');
$$(dom, 'main select')[0].value = '90';
click(dom, $(dom, '[data-setup-finish]'));
await waitFor(() => $(dom, '[data-setup-done]'), 'setup finished');
{
  const d = db(dump(dom));
  const me = d.users.find((u) => u.email === 'newbie@example.com');
  const mine = d.plan.filter((i) => i.owner_id === me.id).map((i) => i.platform_id + ':' + i.outcome).sort().join(',');
  ok(mine === 'gmail:data_then_close,instagram:memorialize,netflix:cancel', 'setup saves each picked account with its usual choice');
  ok(d.contacts.some((c) => c.owner_id === me.id && c.email === 'ayse@example.com' && c.owner_name === 'New Member'), 'setup adds the trusted contact under the new name');
  ok(d.profiles[me.id].checkin_days === 90 && d.profiles[me.id].grace_days === 14, 'setup saves the check in period');
  ok(d.outbox.some((mm) => mm.to === 'ayse@example.com' && /trusted contact/.test(mm.subject)), 'the trusted contact gets the explainer email');
}
ok($$(dom, '[data-platform]').length === 3 && $(dom, '.app .tabs button[data-cat=mine]').getAttribute('aria-pressed') === 'true', 'after setup the plan shows the three accounts');
await goTo(dom, 'contacts', () => /Add a trusted contact/.test(text(dom)));
await goTo(dom, 'plan', () => $(dom, '[data-platform=instagram]'));
ok(dom.window.location.hash !== '#/setup', 'setup does not come back once it is done');
dom.window.close();

dom = await signIn(store, 'owner@example.com');
await waitFor(() => $(dom, '[data-setup-skip]'), 'setup for owner');
click(dom, $(dom, '[data-setup-skip]'));
await waitFor(() => /First, your full name/.test(text(dom)), 'skip goes to the plan');
ok(true, 'setup can be skipped');
ok(/First, your full name/.test(text(dom)), 'new owner is asked for a name');
const nameForm = [...dom.window.document.querySelectorAll('form')].find((f) => /full name/.test(f.textContent));
type(dom, nameForm.querySelector('input'), 'Eren Test'); submit(dom, nameForm);
await waitFor(() => /letters your family sends/.test(text(dom)), 'name saved');
ok(true, 'owner saves name');

async function addPlatform(id, outcome, hint, note) {
  const box = await waitFor(() => $(dom, `[data-platform=${id}]`), 'box ' + id);
  const cb = box.querySelector('input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new dom.window.Event('change'));
  box.querySelector(`input[value=${outcome}]`).checked = true;
  type(dom, box.querySelector('input[type=text]'), hint);
  type(dom, box.querySelector('textarea'), note);
  click(dom, button(dom, 'Save', box));
  await waitFor(() => box.querySelector('.msg').textContent === 'Saved.', 'saved ' + id);
}
ok($$(dom, '[data-platform]').length === 40 && $(dom, '.app .tabs button[data-cat=top]').getAttribute('aria-pressed') === 'true', 'an empty plan opens on the 40 most used');
{
  const ig = $(dom, '[data-platform=instagram]');
  ok(/Last checked 15 Dec 2026 on Instagram Help Center/.test(ig.textContent) && ig.querySelector('.src a[href^="https://help.instagram.com"]'), 'each checked platform shows its date and official page');
  ok(/Not checked yet on TikTok/.test($(dom, '[data-platform=tiktok]').textContent), 'an unconfirmed platform says so');
}
click(dom, $(dom, '.app .tabs button[data-cat=all]'));
await waitFor(() => $$(dom, '[data-platform]').length > 140, 'all tab');
ok($$(dom, '.app .tabs button').length === 18, 'plan shows every platform with category tabs');
await addPlatform('instagram', 'delete', '@erentest', 'Please take it down.');
await addPlatform('netflix', 'cancel', 'owner@example.com', '');
ok(db(dump(dom)).plan.length === 2, 'two accounts saved in the plan');
type(dom, $(dom, 'main input.search'), 'binan');
await waitFor(() => $$(dom, '[data-platform]').length === 1 && $(dom, '[data-platform=binance]'), 'search binance');
ok(true, 'search narrows the plan to one platform');
type(dom, $(dom, 'main input.search'), '');
click(dom, $(dom, '.app .tabs button[data-cat=crypto]'));
await waitFor(() => $(dom, '[data-platform=metamask]') && !$(dom, '[data-platform=netflix]'), 'crypto tab in app');
ok(true, 'category tab shows only that category');
await addPlatform('metamask', 'wallet', '', 'Ledger is in the desk drawer.');
const customForm = $(dom, 'form[data-custom-form]');
type(dom, customForm.querySelector('input'), 'Old photo forum'); submit(dom, customForm);
await waitFor(() => [...dom.window.document.querySelectorAll('[data-platform] h2')].some((h) => h.textContent === 'Old photo forum'), 'custom added');
ok(db(dump(dom)).plan.some((i) => i.custom_name === 'Old photo forum' && /^custom_/.test(i.platform_id)), 'owner adds an account that is not on the list');
click(dom, $(dom, '.app .tabs button[data-cat=mine]'));
await waitFor(() => $$(dom, '[data-platform]').length === 4, 'mine tab');
ok(true, 'In my plan shows the four saved accounts');

await goTo(dom, 'contacts', () => /Add a trusted contact/.test(text(dom)));
const cf = [...dom.window.document.querySelectorAll('form')].find((f) => /Add a trusted contact/.test(f.textContent));
const ins = cf.querySelectorAll('input');
type(dom, ins[0], 'Ayse'); type(dom, ins[1], 'owner@example.com'); type(dom, ins[2], 'Sister'); submit(dom, cf);
await waitFor(() => /yourself/.test(cf.querySelector('.msg').textContent), 'self invite refused');
ok(true, 'owner cannot add themselves');
type(dom, ins[1], 'sister@example.com'); submit(dom, cf);
await waitFor(() => $(dom, '[data-contact="sister@example.com"]'), 'contact listed');
ok(/Invited/.test($(dom, '[data-contact="sister@example.com"]').textContent), 'contact shows as invited');

await goTo(dom, 'message', () => $(dom, 'main textarea'));
type(dom, $(dom, 'main textarea'), 'Thank you for everything.'); submit(dom, $(dom, 'main form'));
await waitFor(() => /Saved/.test($(dom, 'main .msg').textContent), 'message saved');
ok(true, 'final message saved');

await goTo(dom, 'preview', () => $$(dom, '[data-handover]').length === 4);
const prevLetter = $(dom, '[data-handover=instagram] textarea').value;
ok(/Eren Test/.test(prevLetter) && /delete the account/.test(prevLetter) && /@erentest/.test(prevLetter), 'preview letter has name, wish and account');
ok(/close family/.test($(dom, '[data-handover=instagram] .docs').textContent), 'deletion adds the family proof document');
ok(!$(dom, '[data-handover=metamask] textarea') && /scammer/.test($(dom, '[data-handover=metamask]').textContent) && /desk drawer/.test($(dom, '[data-handover=metamask]').textContent), 'a wallet gets the owner note and a scam warning, no letter');
const customLetter = [...dom.window.document.querySelectorAll('[data-handover]')].find((b) => /Old photo forum/.test(b.textContent)).querySelector('textarea').value;
ok(/To the Old photo forum support team/.test(customLetter) && /close the account/.test(customLetter), 'a custom account gets its own letter');
ok($(dom, '[data-handover=instagram] a[href="https://help.instagram.com/1401073473505873"]'), 'preview links Instagram removal form');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ contact accepts
const invite = lastMailTo(store, 'sister@example.com', 'trusted contact');
ok(invite && /Eren Test/.test(invite.subject), 'invitation email goes to the contact with owner name');
dom = open(linkIn(invite), as(store, null));
await waitFor(() => /invitation was sent to/.test(text(dom)), 'invite asks to sign in');
ok(true, 'invite link asks a signed out person to sign in');
ok($(dom, 'main form[data-auth=signup]'), 'invite link opens create account for a newcomer');
click(dom, $(dom, 'button[data-mode=signin]'));
await waitFor(() => $(dom, 'button[data-mode=link]'), 'sign in links');
click(dom, $(dom, 'button[data-mode=link]'));
const sf = await waitFor(() => $(dom, 'main form[data-auth=link]'), 'link form'); type(dom, sf.querySelector('input'), 'sister@example.com'); submit(dom, sf);
await waitFor(() => /Check your inbox/.test(text(dom)), 'sister link sent');
store = dump(dom); dom.window.close();
dom = open(linkIn(lastMailTo(store, 'sister@example.com', 'sign in')), store);
await waitFor(() => button(dom, 'Accept'), 'invite page after sign in');
ok(/Eren Test trusts you/.test(text(dom)), 'sign in returns to the invitation');
click(dom, button(dom, 'Accept'));
await waitFor(() => /You accepted/.test(text(dom)), 'accepted');
ok(/opens after the pilot/.test(text(dom)), 'reporting stays closed while the switch is off');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ check-ins: owner goes quiet
dom = open('http://localhost/app/#/checkin', as(store, 'owner@example.com'));
const ckf = await waitFor(() => $(dom, 'form[data-checkin-form]'), 'check-in page');
ok(/Next question/.test($(dom, '[data-checkin-status]').textContent), 'check-in page shows when we ask next');
const [perSel, graceSel] = ckf.querySelectorAll('select');
ok(perSel.value === '60' && graceSel.value === '14', 'default is every 60 days with 14 days to answer');
perSel.value = '30'; graceSel.value = '7'; submit(dom, ckf);
await waitFor(() => /Saved/.test(ckf.querySelector('.msg').textContent), 'check-in saved');
ok(db(dump(dom)).profiles[db(dump(dom)).users.find((u) => u.email === 'owner@example.com').id].checkin_days === 30, 'owner changes the period to 30 days');
click(dom, $(dom, '#demo button[data-skip="30"]'));
await sleep(100);
store = dump(dom); dom.window.close();
const remind = lastMailTo(store, 'owner@example.com', 'still there');
ok(remind && /\/alive\?demo=1&t=/.test(remind.text), 'after 30 quiet days the owner gets an "are you still there" mail');
ok(!lastMailTo(store, 'sister@example.com', 'check on'), 'contacts are not told after a single missed check-in');

dom = open(linkIn(remind), as(store, null));
await waitFor(() => dom.window.AfterstateApi && !/[?&]t=/.test(dom.window.location.href), 'alive page');
ok(true, 'the check-in token is removed from the address bar');
ok(db(dump(dom)).profiles[db(dump(dom)).users.find((u) => u.email === 'owner@example.com').id].checkin_reminders === 1, 'opening the link alone does not count');
click(dom, $(dom, '#alive-btn'));
await waitFor(() => /checked in/.test($(dom, '#alive-msg').textContent), 'alive confirmed');
ok(true, 'one click on the mail button confirms the owner is alive');
store = dump(dom); dom.window.close();
dom = open(linkIn(remind), store);
await waitFor(() => dom.window.AfterstateApi && !/[?&]t=/.test(dom.window.location.href), 'alive page again');
click(dom, $(dom, '#alive-btn'));
await waitFor(() => /already used/.test($(dom, '#alive-msg').textContent), 'old link');
ok(true, 'a check-in link works only once');
dom.window.close();

dom = open('http://localhost/app/#/checkin', as(store, 'owner@example.com'));
await waitFor(() => $(dom, '#demo button[data-skip="30"]'), 'demo panel');
const demo = dom.window.AfterstateApi.demo;
demo.skipDays(30); demo.runDaily(); demo.skipDays(7); demo.runDaily(); demo.skipDays(7); demo.runDaily();
store = dump(dom); dom.window.close();
const ask = lastMailTo(store, 'sister@example.com', 'Can you check on Eren Test');
ok(ask, 'after the reminders and the waiting time, the trusted contact is asked whether the owner is OK');
ok(lastMailTo(store, 'owner@example.com', 'asked your trusted contacts'), 'the owner is told their contacts were asked');
ok(db(store).outbox.filter((m) => m.to === 'owner@example.com' && /still there/.test(m.subject)).length === 3, 'two reminders came before the contacts were asked');

dom = open('http://localhost/app/#/trusted', as(store, 'sister@example.com'));
await waitFor(() => button(dom, 'They are OK'), 'ok button');
ok(/Gone quiet/.test(text(dom)) && !button(dom, 'Open their plan'), 'the contact sees the question, but not the plan');
click(dom, button(dom, 'They are OK'));
await waitFor(() => !button(dom, 'They are OK'), 'ok sent');
ok(true, 'the contact answers that the owner is OK');
store = dump(dom); dom.window.close();

dom = open('http://localhost/app/#/checkin', as(store, 'owner@example.com'));
await waitFor(() => /Ayse told us you are OK/.test(text(dom)), 'owner sees ok');
ok(true, 'the owner sees who said they were OK');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ switch on, report, owner cancels
let d0 = db(store); d0.settings.verification_enabled = true; store.local.afterstate_demo_db = JSON.stringify(d0);
dom = open('http://localhost/app/#/trusted', as(store, 'sister@example.com'));
await waitFor(() => button(dom, 'Report their death'), 'report form');
const rf = button(dom, 'Report their death').closest('form');
type(dom, rf.querySelector('textarea'), 'Died on 1 Jan 2027, recorded in e-Devlet.');
rf.querySelector('input[type=checkbox]').checked = true; submit(dom, rf);
await waitFor(() => /You reported this/.test(text(dom)), 'reported');
ok(true, 'contact reports a death once the switch is on');
store = dump(dom); dom.window.close();
ok(lastMailTo(store, 'owner@example.com', 'reported your death'), 'owner is emailed first');

dom = open('http://localhost/app/#/plan', as(store, 'owner@example.com'));
await waitFor(() => $(dom, '.alert'), 'owner alert');
click(dom, button(dom, 'I am alive'));
await waitFor(() => !$(dom, '.alert'), 'alert gone');
store = dump(dom); dom.window.close();
ok(db(store).requests[0].status === 'cancelled', 'owner cancels a false report');

dom = open('http://localhost/app/#/trusted', as(store, 'sister@example.com'));
await waitFor(() => button(dom, 'Report their death'), 'report again');
const rf2 = button(dom, 'Report their death').closest('form');
type(dom, rf2.querySelector('textarea'), 'Died on 1 Jan 2027, recorded in e-Devlet.');
rf2.querySelector('input[type=checkbox]').checked = true; submit(dom, rf2);
await waitFor(() => /You reported this/.test(text(dom)), 'reported again');
await goTo(dom, 'account', () => /Your account/.test(text(dom)));
const af = $(dom, 'main form'); type(dom, af.querySelector('input'), 'Ayse Test'); submit(dom, af);
await waitFor(() => /Saved/.test(af.querySelector('.msg').textContent), 'sister name');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ two reviewers
async function reviewerAct(email, label) {
  dom = await signIn(store, email);
  dom.window.AfterstateApi.demo.makeMeAdmin();
  store = dump(dom); dom.window.close();
  dom = open('http://localhost/app/#/admin', store);
  const box = await waitFor(() => $(dom, '[data-request]'), 'review list for ' + email);
  ok(!/Thank you for everything/.test(text(dom)), 'reviewer ' + email + ' does not see the plan');
  type(dom, box.querySelector('input'), 'Checked');
  click(dom, button(dom, label, box));
  return box;
}
let box = await reviewerAct('rev1@example.com', 'Death record confirmed');
await waitFor(() => /Death record: confirmed/.test(text(dom)), 'first check');
ok(true, 'first reviewer confirms the death record');
box = $(dom, '[data-request]'); type(dom, box.querySelector('input'), 'Checked'); click(dom, button(dom, 'Authority confirmed', box));
await waitFor(() => /second reviewer/.test(box.querySelector('.msg').textContent), 'same reviewer blocked');
ok(true, 'the same reviewer cannot do both checks');
store = dump(dom); dom.window.close();
await reviewerAct('rev2@example.com', 'Authority confirmed');
await waitFor(() => /Nothing waiting/.test(text(dom)), 'verified');
ok(true, 'second reviewer verifies');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ handover
dom = await signIn(store, 'sister@example.com');
await goTo(dom, 'trusted', () => button(dom, 'Open their plan'));
click(dom, button(dom, 'Open their plan'));
await waitFor(() => $$(dom, '[data-handover]').length === 4, 'handover');
const letter = $(dom, '[data-handover=instagram] textarea').value;
ok(/Eren Test/.test(letter) && /I am Ayse Test, their sister/.test(letter), 'handover letter is signed by the contact');
ok(/Thank you for everything/.test(text(dom)), 'handover shows the final message');
ok($(dom, '[data-handover=netflix] a[href="https://help.netflix.com/en/node/110165"]'), 'handover links Netflix form');
const ownerId = dom.window.location.hash.split('/')[2];
store = dump(dom); dom.window.close();

dom = await signIn(store, 'stranger@example.com');
await goTo(dom, 'handover/' + ownerId, () => /is not open/.test(text(dom)));
ok(true, 'a stranger cannot open the plan, even with the link');
store = dump(dom); dom.window.close();

// ------------------------------------------------------------------ delete account
dom = await signIn(store, 'owner@example.com');
await goTo(dom, 'account', () => button(dom, 'Delete my account'));
click(dom, button(dom, 'Delete my account'));
await waitFor(() => db(dump(dom)).plan.length === 0, 'deleted');
const after = db(dump(dom));
ok(after.plan.length === 0 && after.contacts.length === 0 && after.requests.length === 0, 'account delete removes plan, contacts and requests');
await sleep(300); // let the page finish signing out before closing it
dom.window.close();

// ------------------------------------------------------------------ email and password
{
  let pstore = { local: {}, session: {} };
  let pd = open('http://localhost/app/', pstore);
  await waitFor(() => $(pd, 'main form[data-auth=signin] input[type=password]'), 'password sign in form');
  ok(true, 'sign in page asks for email and password');
  click(pd, $(pd, 'button[data-mode=signup]'));
  let f = await waitFor(() => $(pd, 'main form[data-auth=signup]'), 'sign up form');
  type(pd, f.elements.email, 'pw@example.com'); type(pd, f.elements.password, 'short'); submit(pd, f);
  await waitFor(() => /at least 8/.test(f.querySelector('.msg').textContent), 'short password refused');
  ok(true, 'sign up refuses a short password');
  type(pd, f.elements.password, 'correct horse 1'); submit(pd, f);
  await waitFor(() => /confirm your email/.test(f.querySelector('.msg').textContent), 'confirm notice');
  ok(true, 'sign up asks to confirm the email');
  pstore = dump(pd); pd.window.close();
  ok(lastMailTo(pstore, 'pw@example.com', 'Confirm'), 'confirmation mail sent');

  pd = open('http://localhost/app/', pstore);
  f = await waitFor(() => $(pd, 'main form[data-auth=signin]'), 'sign in form');
  type(pd, f.elements.email, 'pw@example.com'); type(pd, f.elements.password, 'correct horse 1'); submit(pd, f);
  await waitFor(() => /confirm your email first/.test(f.querySelector('.msg').textContent), 'unconfirmed refused');
  ok(true, 'unconfirmed account cannot sign in with password');
  pstore = dump(pd); pd.window.close();

  pd = open(linkIn(lastMailTo(pstore, 'pw@example.com', 'Confirm')), pstore);
  await waitFor(() => $(pd, '#app-nav a'), 'signed in after confirm');
  ok(true, 'confirmation link signs the new member in');
  await goTo(pd, 'account', () => button(pd, 'Sign out'));
  click(pd, button(pd, 'Sign out'));
  await waitFor(() => $(pd, 'main form[data-auth=signin]'), 'signed out');
  f = $(pd, 'main form[data-auth=signin]');
  type(pd, f.elements.email, 'pw@example.com'); type(pd, f.elements.password, 'wrong password'); submit(pd, f);
  await waitFor(() => /not right/.test(f.querySelector('.msg').textContent), 'wrong password');
  ok(true, 'wrong password is refused');
  type(pd, f.elements.password, 'correct horse 1'); submit(pd, f);
  await waitFor(() => $(pd, '#app-nav a'), 'password sign in');
  ok(true, 'member signs in with email and password, no email needed');
  pstore = dump(pd); pd.window.close();

  // forgot password
  pstore = as(pstore, null);
  pd = open('http://localhost/app/', pstore);
  await waitFor(() => $(pd, 'button[data-mode=forgot]'), 'forgot link');
  click(pd, $(pd, 'button[data-mode=forgot]'));
  f = await waitFor(() => $(pd, 'main form[data-auth=forgot]'), 'forgot form');
  type(pd, f.elements.email, 'pw@example.com'); submit(pd, f);
  await waitFor(() => /reset link/.test(f.querySelector('.msg').textContent), 'reset sent');
  pstore = dump(pd); pd.window.close();
  const reset = lastMailTo(pstore, 'pw@example.com', 'Reset');
  ok(reset && /next=%2Fset-password/.test(reset.text), 'reset mail leads to the new password page');
  pd = open(linkIn(reset), pstore);
  f = await waitFor(() => $(pd, 'main form[data-auth=set-password]'), 'set password form');
  type(pd, f.elements.password, 'battery staple 2'); submit(pd, f);
  await waitFor(() => /Saved/.test(f.querySelector('.msg').textContent), 'new password saved');
  pstore = dump(pd); pd.window.close();
  ok(db(pstore).users.find((u) => u.email === 'pw@example.com').password === 'battery staple 2', 'new password replaces the old one');

  // a member who joined by email link can set a password from Account
  pd = await signIn(pstore, 'linkonly@example.com');
  await goTo(pd, 'account', () => button(pd, 'Set or change password'));
  click(pd, button(pd, 'Set or change password'));
  f = await waitFor(() => $(pd, 'main form[data-auth=set-password]'), 'account password form');
  type(pd, f.elements.password, 'link only pass'); submit(pd, f);
  await waitFor(() => /Saved/.test(f.querySelector('.msg').textContent), 'account password saved');
  ok(true, 'email link member sets a password from Account');
  pstore = as(dump(pd), null); pd.window.close();

  // signing up again with an email that already has an account says so, instead of promising a mail
  pd = open('http://localhost/app/', pstore);
  await waitFor(() => $(pd, 'button[data-mode=signup]'), 'signup link');
  click(pd, $(pd, 'button[data-mode=signup]'));
  f = await waitFor(() => $(pd, 'main form[data-auth=signup]'), 'signup form again');
  type(pd, f.elements.email, 'linkonly@example.com'); type(pd, f.elements.password, 'another pass 3'); submit(pd, f);
  await waitFor(() => /already has an account/.test(f.querySelector('.msg').textContent), 'existing account notice');
  ok($(pd, 'button[data-mode=forgot]'), 'existing email on sign up is told to sign in or reset, with the reset link shown');
  pd.window.close();
}

// ------------------------------------------------------------------ the 30 second check (no sign up)
{
  let cd = open('http://localhost/');
  await waitFor(() => $(cd, '[data-gift-link]').getAttribute('href') === '/app/?demo=1#/gift', 'landing scripts ran');
  ok($(cd, '.hero a[data-check-link]').getAttribute('href') === '/check', 'landing has a clear entry to the free check near the top');
  ok(!$(cd, '#price').hidden && /49 USD/.test($(cd, '[data-offer-price]').textContent) && /30 days, no questions asked/.test($(cd, '[data-offer-refund]').textContent), 'preview shows the price and the refund line from the one config value');
  ok($(cd, '[data-gift-link]').getAttribute('href') === '/app/?demo=1#/gift', 'landing offers to gift it to a parent');
  cd.window.close();

  cd = open('https://afterstate.xyz/', {}, false);
  await waitFor(() => cd.window.AfterstateApi, 'production landing');
  ok($(cd, '#price').hidden, 'the live site does not show the price until it is set live');
  cd.window.close();

  cd = open('http://localhost/check');
  await waitFor(() => $$(cd, '#c-chips .chip').length === 40, 'check chips');
  ok($(cd, '#c-go').disabled, 'the check waits until at least one app is picked');
  for (const id of ['instagram', 'netflix', 'gmail']) click(cd, $(cd, `#c-chips [data-app=${id}]`));
  type(cd, $(cd, '#c-search'), 'metamask');
  click(cd, await waitFor(() => $(cd, '#c-found [data-app=metamask]'), 'search finds MetaMask'));
  type(cd, $(cd, '#c-search'), 'steam');
  click(cd, await waitFor(() => $(cd, '#c-found [data-app=steam]'), 'search finds Steam'));
  ok($(cd, '#c-chips [data-app=steam]').getAttribute('aria-pressed') === 'true' && /5 apps picked/.test($(cd, '#c-count').textContent), 'apps from search join the picked list');
  click(cd, $(cd, '#c-go'));
  await waitFor(() => !$(cd, '#c-result').hidden && $(cd, '[data-score]'), 'check result');
  ok($(cd, '#c-pick').hidden && $$(cd, '[data-result]').length === 5, 'the result lists every picked app, with no sign up');
  const fate = (id) => $(cd, `[data-result=${id}] .badge`).textContent;
  ok(fate('netflix') === 'Keeps charging' && fate('metamask') === 'Lost for good' && fate('instagram') === 'Can become a memorial' && fate('gmail') === 'Locked away', 'each app gets its fate from the catalog');
  ok(/Checked on Instagram Help Center, 15 Dec 2026/.test($(cd, '[data-result=instagram]').textContent) && $(cd, '[data-result=instagram] [data-checked] a[href^="https://"]'), 'checked answers show their source and date');
  ok($(cd, '[data-result=steam] [data-unchecked]') && /Not checked yet/.test($(cd, '[data-result=steam]').textContent), 'unchecked answers say so honestly');
  const score = Number($(cd, '[data-score]').textContent);
  ok(score > 0 && score < 100 && /separate requests/.test($(cd, '[data-todo]').textContent), 'the result has a chaos score and the family to do list');
  ok(cd.window.__afterstateCheck.headlines(cd.window.__afterstateCheck.summary(['netflix'].map((i) => cd.window.AFTERSTATE_PLATFORMS.find((p) => p.id === i))))[0] === 'My Netflix will outlive me.', 'the card line picks a witty headline from the result');
  const cv = $(cd, '#c-result canvas');
  ok(cv && cv.width === 1080 && cv.height === 1920, 'the share card is Instagram story size');
  ok($(cd, '[data-download]') && $(cd, '[data-share]') && $(cd, '[data-next-line]'), 'the card can be downloaded, shared, and given another line');
  ok($(cd, '#c-result a[data-start]').getAttribute('href') === '/app/?demo=1#/signup', 'the result leads to starting a plan');
  ok(!cd.window.localStorage.getItem('afterstate_demo_db'), 'the check stores nothing');
  click(cd, button(cd, 'Change my apps'));
  ok(!$(cd, '#c-pick').hidden && $(cd, '#c-chips [data-app=netflix]').getAttribute('aria-pressed') === 'true', 'changing apps keeps the picks');
  const head = fs.readFileSync(path.join(ROOT, 'check.html'), 'utf8');
  ok(/og:image" content="https:\/\/afterstate\.xyz\/assets\/img\/og-check\.png"/.test(head) && fs.existsSync(path.join(ROOT, 'assets/img/og-check.png')) && /summary_large_image/.test(head), 'link previews of the check have their own image');
  cd.window.close();
}

// ------------------------------------------------------------------ gift it to a parent
{
  let gd = await signIn({}, 'giver@example.com');
  await goTo(gd, 'gift', () => $(gd, 'form[data-gift-form]'));
  let gf = $(gd, 'form[data-gift-form]');
  type(gd, gf.querySelector('input[type=text]'), 'Mom'); type(gd, gf.querySelector('input[type=email]'), 'mom@example.com'); submit(gd, gf);
  await waitFor(() => /full name first/.test(gf.querySelector('.msg').textContent), 'name needed');
  ok(true, 'a gift needs the giver\'s name first, so the parent knows who it is from');
  const nb = $(gd, 'form.box.on');
  type(gd, nb.querySelector('input'), 'Giver Test'); submit(gd, nb);
  await waitFor(() => /Saved/.test(nb.querySelector('.msg').textContent), 'name saved');
  gf = $(gd, 'form[data-gift-form]');
  ok(/free during the pilot/.test(gf.textContent), 'the gift page says the gift costs nothing while payments are off');
  const ins = gf.querySelectorAll('input');
  type(gd, ins[0], 'Mom'); type(gd, ins[1], 'Mom@Example.com'); type(gd, ins[2], 'Mother'); type(gd, gf.querySelector('textarea'), 'So we never have to guess.');
  submit(gd, gf);
  await waitFor(() => $(gd, '[data-gift="mom@example.com"]'), 'gift listed');
  let gs = dump(gd);
  const gm = lastMailTo(gs, 'mom@example.com', 'has given you Afterstate');
  ok(gm && gm.subject === 'Giver Test has given you Afterstate' && /\/app\/\?demo=1#\/signup$/.test(linkIn(gm)), 'the parent gets a warm invitation to set up their own plan');
  ok(/Sent/.test($(gd, '[data-gift="mom@example.com"]').textContent), 'the giver sees the gift as sent');
  gf = $(gd, 'form[data-gift-form]');
  const ins2 = gf.querySelectorAll('input');
  type(gd, ins2[0], 'Mom'); type(gd, ins2[1], 'mom@example.com'); submit(gd, gf);
  await waitFor(() => /already sent a gift/.test(gf.querySelector('.msg').textContent), 'duplicate gift');
  ok(true, 'the same person cannot be gifted twice');
  type(gd, ins2[1], 'giver@example.com'); submit(gd, gf);
  await waitFor(() => /your own email/.test(gf.querySelector('.msg').textContent), 'self gift');
  ok(true, 'nobody can gift themselves');
  ok($(gd, '#app-nav a[href="#/gift"]'), 'the app menu has Gift');
  gd.window.close();
}

// ------------------------------------------------------------------ production host with the real key
dom = open('https://afterstate.test/', {}, false);
await waitFor(() => dom.window.AfterstateApi, 'prod landing');
ok(dom.window.AfterstateApi.mode === 'supabase', 'with the anon key set, the live site talks to Supabase, not demo');
ok($(dom, '.hero a[data-start]').getAttribute('href') === '/app/#/signup', 'live start button goes to sign up without demo');
dom.window.close();

// ------------------------------------------------------------------ legal pages
for (const page of ['privacy', 'terms', 'kvkk']) {
  dom = open('https://afterstate.test/' + page);
  ok(/DRAFT|TASLAK/.test(text(dom)), page + ' page exists and is marked as a draft');
  dom.window.close();
}

// ------------------------------------------------------------------ security policy
// vercel.json allows scripts from the site only (script-src 'self'), so inline scripts never run in a real browser.
for (const page of ['index.html', 'platforms.html', 'check.html', 'alive.html', 'app/index.html', 'privacy.html', 'terms.html', 'kvkk.html']) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html) && !/\son[a-z]+="/.test(html), page + ' has no inline scripts the security policy would block');
}
ok(/script-src 'self'/.test(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')), 'security policy still allows only the site\'s own scripts');

const real = errors.filter((e) => !/^alert:/.test(e));
if (real.length) { console.error('Page errors:\n' + real.join('\n')); process.exit(1); }
console.log(`\nALL ${passed} E2E CHECKS PASSED`);
process.exit(0);
