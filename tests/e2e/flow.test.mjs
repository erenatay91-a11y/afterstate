// End to end test of the whole flow in demo mode, in a simulated browser (jsdom).
// Covers: landing, waitlist, sign in, plan, contacts, invite, report a death, owner cancel,
// two reviewers, handover, stranger access, account delete, and the closed state without keys.
// Run: cd tests/e2e && npm install && npm test
import { JSDOM, ResourceLoader, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOSTS = new Set(['localhost', 'afterstate.test']);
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
await waitFor(() => $$(dom, '#platform-tabs button').length === 7, 'platform tabs');
ok(true, 'landing shows 7 platform tabs');
click(dom, $$(dom, '#platform-tabs button').find((b) => b.textContent === 'Netflix'));
ok(/Netflix/.test($(dom, '#platform-panel h3').textContent) && $(dom, '#platform-panel a[href*="help.netflix.com"]'), 'platform explorer switches to Netflix with its official form');
ok($$(dom, '#faq-list details').length === 6, 'FAQ renders');
ok($(dom, '#price-main').textContent === '$99.99', 'price comes from config');
ok(/Join the waitlist/.test($(dom, '#price-cta').textContent), 'payments off: pricing button joins the waitlist');
const wf = $(dom, 'form[data-waitlist=hero]');
type(dom, wf.elements.email, 'fan@example.com'); submit(dom, wf);
await waitFor(() => /tick the box/.test(wf.querySelector('.msg').textContent), 'consent error');
ok(true, 'waitlist refuses without consent');
wf.elements.consent.checked = true; submit(dom, wf);
await waitFor(() => /on the list/.test(wf.querySelector('.msg').textContent), 'waitlist ok');
store = dump(dom);
ok(db(store).waitlist.length === 1, 'waitlist saves the email');
dom.window.close();

// ------------------------------------------------------------------ owner builds a plan
dom = await signIn(store, 'owner@example.com');
ok(/First, your full name/.test(text(dom)), 'new owner is asked for a name');
const nameForm = [...dom.window.document.querySelectorAll('form')].find((f) => /full name/.test(f.textContent));
type(dom, nameForm.querySelector('input'), 'Eren Test'); submit(dom, nameForm);
await waitFor(() => /letters your family sends/.test(text(dom)), 'name saved');
ok(true, 'owner saves name');

async function addPlatform(id, outcome, hint, note) {
  const box = $(dom, `[data-platform=${id}]`);
  const cb = box.querySelector('input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new dom.window.Event('change'));
  box.querySelector(`input[value=${outcome}]`).checked = true;
  type(dom, box.querySelector('input[type=text]'), hint);
  type(dom, box.querySelector('textarea'), note);
  click(dom, button(dom, 'Save', box));
  await waitFor(() => box.querySelector('.msg').textContent === 'Saved.', 'saved ' + id);
}
await addPlatform('instagram', 'remove', '@erentest', 'Please take it down.');
await addPlatform('netflix', 'cancel', 'owner@example.com', '');
ok(db(dump(dom)).plan.length === 2, 'two accounts saved in the plan');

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

await goTo(dom, 'preview', () => $$(dom, '[data-handover]').length === 2);
const prevLetter = $(dom, '[data-handover=instagram] textarea').value;
ok(/Eren Test/.test(prevLetter) && /remove the account/.test(prevLetter) && /@erentest/.test(prevLetter), 'preview letter has name, wish and account');
ok(/immediate family/.test($(dom, '[data-handover=instagram] .docs').textContent), 'removal adds the family proof document');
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
await waitFor(() => $$(dom, '[data-handover]').length === 2, 'handover');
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

// ------------------------------------------------------------------ production host with the real key
dom = open('https://afterstate.test/', {}, false);
await waitFor(() => $(dom, 'form[data-waitlist=hero]'), 'prod landing');
await waitFor(() => $$(dom, '#platform-tabs button').length === 7, 'prod tabs');
ok(dom.window.AfterstateApi.mode === 'supabase', 'with the anon key set, the live site talks to Supabase, not demo');
dom.window.close();

// ------------------------------------------------------------------ legal pages
for (const page of ['privacy', 'terms', 'kvkk']) {
  dom = open('https://afterstate.test/' + page);
  ok(/DRAFT|TASLAK/.test(text(dom)), page + ' page exists and is marked as a draft');
  dom.window.close();
}

const real = errors.filter((e) => !/^alert:/.test(e));
if (real.length) { console.error('Page errors:\n' + real.join('\n')); process.exit(1); }
console.log(`\nALL ${passed} E2E CHECKS PASSED`);
process.exit(0);
