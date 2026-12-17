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
    if (u.pathname.startsWith('/_vercel/')) return null; // Vercel Web Analytics is served only on Vercel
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
{
  const pages = ['index.html', 'platforms.html', 'alive.html', 'privacy.html', 'terms.html', 'kvkk.html', 'app/index.html'];
  ok(pages.every((f) => { const h = fs.readFileSync(path.join(ROOT, f), 'utf8'); return h.includes('href="/assets/brand/favicon.svg"') && h.includes('rel="apple-touch-icon"') && h.includes('class="logo"><img class="logo-mark" src="/assets/brand/afterstate-mark-tight.svg"'); }),
    'every page has the horizon tab icon and shows the mark beside the wordmark');
  ok(['favicon.ico', 'assets/brand/favicon.svg', 'assets/brand/afterstate-mark.svg', 'assets/brand/afterstate-mark-dark.svg', 'assets/brand/apple-touch-icon.png', 'assets/brand/afterstate-profile-dark-1000.png', 'assets/brand/afterstate-profile-light-1000.png'].every((f) => fs.existsSync(path.join(ROOT, f))),
    'brand files are in place: icons, light and dark marks, profile pictures');
  ok($(dom, '.nav .logo').textContent.trim() === 'Afterstate', 'the wordmark text is unchanged');
}
{
  const mb = await waitFor(() => $(dom, '.nav .mbtn'), 'menu button');
  const nav = $(dom, '.nav');
  ok(dom.window.document.documentElement.classList.contains('navjs') && mb.getAttribute('aria-controls') === $(dom, '.nav .nl').id && !nav.classList.contains('open'), 'phones get one Menu button that controls the header links');
  click(dom, mb);
  ok(nav.classList.contains('open') && mb.getAttribute('aria-expanded') === 'true', 'the Menu button opens the links');
  click(dom, $(dom, '.nav .nl a'));
  ok(!nav.classList.contains('open') && mb.getAttribute('aria-expanded') === 'false', 'choosing a link closes the menu');
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/site.css'), 'utf8');
  ok(/\.hero-img\{-webkit-mask-image:linear-gradient\(to bottom/.test(css) && /body\{overflow-x:clip\}/.test(css) && /\.navjs \.nav:not\(\.open\) \.nl/.test(css), 'the tree photo itself fades out at the bottom, nothing can push the page sideways, and links fold away on phones');
  ok(/\.hero-img\{display:block\}/.test(css) && /\.hero-img::after\{[^}]*linear-gradient\(to bottom[^}]*#f5f0e8 100%\)/.test(css) && /\.hero-in\{margin-top:-6px/.test(css), 'on phones the photo is a real block with a paper colored fade, and the text starts below it');
}
ok($$(dom, '#how .ft').length === 3 && $$(dom, '#how img').length === 3, 'landing shows the three step solution as How it works, with the illustrations');
ok(!$(dom, '#solution') && $(dom, '#problem .pgrid') && $$(dom, '#problem .pgrid .pi').length === 3, 'the problem boxes sit under the problem text, and there is one solution section');
ok(['top', 'problem', 'how'].every((id, i, a) => !i || $(dom, '#' + a[i - 1]).compareDocumentPosition($(dom, '#' + id)) & 4) && $(dom, '#how').compareDocumentPosition($(dom, '.sec.dark')) & 4, 'the page runs hero, problem, how it works, then the dark safety block');
ok($$(dom, '.sec.dark .sgrid .si').length === 3, 'the safety points sit under the safety text');
ok($(dom, '[data-platform-count]').textContent === String(dom.window.AFTERSTATE_PLATFORMS.length) && $(dom, '#how [data-checked-count]').textContent === '40' && $(dom, '[data-category-count]').textContent === String(dom.window.AFTERSTATE_CATEGORIES.length), 'landing gives the exact number of listed platforms, categories and checked platforms');
ok(!$(dom, 'form[data-waitlist]') && !$(dom, '#pricing'), 'landing is simple: no waitlist form, no pricing block');
{
  const hero = $(dom, '.hero-tree');
  ok(hero && hero.querySelector('.hero-img img[src="/assets/img/hero-tree.webp"]') && fs.existsSync(path.join(ROOT, 'assets/img/hero-tree.webp')) && fs.existsSync(path.join(ROOT, 'assets/img/hero-tree-960.webp')),
    'the hero shows the olive tree photo, with a smaller one for phones');
  ok(/^Your accounts\s*outlive you\.$/.test(hero.querySelector('h1').textContent.trim()) && /Choose what happens to each of your accounts\. Your family gets your wishes, a ready letter, the documents to gather and each platform’s official form\./.test(hero.textContent), 'the hero has the new headline and line');
  ok(hero.querySelector('h1 em').textContent === 'outlive you.' && $(dom, '#how .h2l em'), 'headlines keep the italic red second part, like the rest of the site');
  ok(hero.nextElementSibling && hero.nextElementSibling.id === 'problem', 'the problem comes right after the hero');
}
dom.window.close();

dom = open('http://localhost/platforms');
await waitFor(() => $$(dom, '#p-list details').length === 40, 'most used list');
ok($(dom, '#p-tabs button[data-cat=top]').getAttribute('aria-pressed') === 'true', 'platforms page opens on the 40 most used');
ok($(dom, '.pbrowse > aside.pside #p-search') && $(dom, '.pside #p-tabs.cats') && $(dom, '.pbrowse > #p-list'), 'categories and search sit in a side column next to the list');
ok($(dom, '#p-tabs button[data-cat=top] .cnt').textContent === '40' && $(dom, '#p-tabs button[data-cat=all] .cnt').textContent === String(dom.window.AFTERSTATE_PLATFORMS.length) && $(dom, '#p-tabs button[data-cat=crypto] .cnt').textContent === String(dom.window.AFTERSTATE_PLATFORMS.filter((p) => p.cat === 'crypto').length), 'each category shows its count');
{
  const top = $$(dom, '#p-list details');
  const checked = top.filter((d) => d.querySelector('[data-checked]'));
  ok(checked.length === 36 && checked.every((d) => /Last checked 15 Dec 2026 on /.test(d.textContent) && d.querySelector('[data-checked] a[href^="https://"]')),
    '36 of the 40 most used show the date they were checked and a link to the official page');
  const unconfirmed = top.filter((d) => !d.querySelector('[data-checked]'));
  ok(unconfirmed.map((d) => d.dataset.platform).sort().join(',') === 'bank,credit_card,tiktok,whatsapp' && unconfirmed.every((d) => /Not checked yet/.test(d.textContent)),
    'the four we could not confirm stay marked as not checked');
  ok($(dom, '[data-checked-count]').textContent === '40' && $(dom, '.pcount [data-platform-count]').textContent === String(dom.window.AFTERSTATE_PLATFORMS.length) && $(dom, '[data-unchecked-count]').textContent === String(dom.window.AFTERSTATE_PLATFORMS.length - 40), 'the page separates listed, checked and not yet checked platforms');
  ok(top.every((d) => d.querySelector('summary .logo-ic svg')), 'every platform on the list has a logo');
  ok($(dom, '[data-platform=instagram] .logo-ic path') && $(dom, '[data-platform=linkedin] .logo-ic text').textContent === 'in' && $(dom, '[data-platform=bank] .logo-ic path[stroke]'),
    'logos are brand marks, letter tiles for brands without one, and line icons for generic accounts');
  ok(Object.keys(dom.window.AFTERSTATE_LOGOS).length === dom.window.AFTERSTATE_PLATFORMS.length, 'every platform in the catalog has a logo');
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/site.css'), 'utf8');
  ok(/\.logo-ic\{[^}]*filter:grayscale\(1\)/.test(css) && /\.pick:has\(input:checked\) \.logo-ic/.test(css) && /prefers-reduced-motion:reduce\)\{\.logo-ic\{transition:none/.test(css),
    'logos are gray until hovered or chosen, and skip the fade for reduced motion');
  ok(/\.hero-tree\{min-height:calc\(100svh - var\(--navh,80px\)\)/.test(css.replace(/\.hero-tree\{min-height:calc\(100vh[^;]*;/, '.hero-tree{')) && /\.hero-tree \+ \.sec\{border-top:none\}/.test(css),
    'the tree fills the first screen and fades into the page with no hard line');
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
ok($$(dom, '.picks .pick .logo-ic svg').length === 16, 'each setup choice shows its logo');
click(dom, button(dom, 'Next →'));
await waitFor(() => /Tick at least one account/.test(text(dom)), 'setup needs a pick');
ok(/Tick the ones you use/.test($(dom, '[data-setup-count]').textContent), 'before any pick, the counter explains itself');
for (const id of ['instagram', 'gmail', 'netflix']) { const cb = $(dom, `[data-pick=${id}] input`); cb.checked = true; cb.dispatchEvent(new dom.window.Event('change')); }
{
  // Instagram memorial: form, proof of death, obituary, request = 4. Gmail data then close: form, 3 documents, request = 5. Netflix cancel: form, 2 documents, request = 4.
  ok(/13 tasks your family would face for 3 accounts/.test($(dom, '[data-setup-count]').textContent), 'the counter adds up the tasks as accounts are ticked');
}
click(dom, button(dom, 'Next →'));
await waitFor(() => $(dom, '[data-setup-reveal]'), 'reveal');
{
  const rv = $(dom, '[data-setup-reveal]');
  ok(rv.getAttribute('data-setup-reveal') === '13' && /Your family would face 13 tasks/.test(rv.textContent), 'after the picks, the setup shows how many tasks the family would face');
  ok($$(dom, '[data-fam]').length === 3 && $$(dom, '[data-fam=gmail] .fam-tasks li').length === 5, 'each picked account lists its own tasks');
  ok(/Find Instagram’s own form/.test(rv.textContent) && /Gather proof of death/.test(rv.textContent) && /Write and send a request to memorialize the account/.test(rv.textContent), 'the tasks come from the platform rules: the form, the documents and the request');
  ok(/The same proof of death goes to 2 different companies/.test(rv.textContent), 'it points out the same proof going to several companies');
  ok(/With your plan, it is all ready for them/.test(rv.textContent), 'it turns to what the plan does about it');
  ok(!/[\u2013\u2014]/.test(rv.textContent), 'no long dashes in the reveal');
}
click(dom, $(dom, '[data-setup-reveal-next]'));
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
ok($$(dom, '[data-platform].on .pname .logo-ic').length === 3, 'chosen accounts in the plan show their logo');
await goTo(dom, 'contacts', () => /Add a trusted contact/.test(text(dom)));
await goTo(dom, 'plan', () => $(dom, '[data-platform=instagram]'));
ok(dom.window.location.hash !== '#/setup', 'setup does not come back once it is done');
await goTo(dom, 'home', () => $(dom, '[data-dash-progress]'));
{
  ok($(dom, '#app-nav a').textContent === 'Overview' && $(dom, '#app-nav a').getAttribute('aria-current') === 'page', 'the app menu starts with the overview');
  const hero = $(dom, '[data-dash-progress]');
  ok(hero.getAttribute('data-dash-progress') === '70' && $(dom, '.dash-hero .ring circle.ring-fg') && /3 of 5/.test(hero.textContent), 'the overview shows how complete the plan is, with a ring: name, accounts and check ins done, the contact half way');
  ok($(dom, '[data-dash-step=contact]').classList.contains('half') && /Waiting for Ayşe to accept/.test($(dom, '[data-dash-step=contact]').textContent) && $(dom, '[data-dash-next]').getAttribute('data-dash-next') === 'contact', 'an invited contact counts half, and the next step points to contacts');
  ok($(dom, '[data-tile=accounts] .tile-big').textContent === '3' && $$(dom, '[data-tile=accounts] .logo-ic').length === 3 && /0 of 3 name the exact account/.test($(dom, '[data-tile=accounts]').textContent), 'the accounts tile counts the plan and shows the logos');
  ok($(dom, '[data-tile=contacts] .tile-big').textContent === '0' && /1 waiting/.test($(dom, '[data-tile=contacts]').textContent) && $$(dom, '[data-tile=contacts] .dash-av').length === 1, 'the contacts tile shows who accepted and who is waiting');
  ok(/90 days/.test($(dom, '[data-tile=checkin]').textContent) && $(dom, '[data-tile=checkin] .bar i'), 'the check in tile shows the days left with a bar');
  ok($$(dom, '.dash-accts .acard').length === 3 && /memorial/.test($(dom, '[data-acard=instagram]').textContent) && /Add which account/.test($(dom, '[data-acard=instagram]').textContent), 'each account in the plan shows its wish and whether it names the account');
}
dom.window.location.hash = '';
await waitFor(() => $(dom, '[data-dash-progress]'), 'overview without a route');
ok(true, 'the app opens on the overview');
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
ok($(dom, '[data-platform=instagram] .have input[type=checkbox]') && /I have this/.test($(dom, '[data-platform=instagram] .have').textContent), 'each platform has an I have this pill');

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
ok($$(dom, '.app .tabs button').length === 18 && $(dom, '.app .pbrowse .pside .tabs.cats') && $$(dom, '.app .tabs button .cnt').length === 18, 'plan shows every platform with a category list and counts');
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

ok(/Write Ayse a message/.test($(dom, '[data-pmsg-link="sister@example.com"]').textContent), 'each trusted contact has a link to write them a message');
await goTo(dom, 'message', () => $(dom, '[data-pmsg="sister@example.com"] textarea'));
{
  const card = $(dom, '[data-pmsg="sister@example.com"]');
  ok(/For Ayse/.test(card.querySelector('.pm-for').textContent) && /Only Ayse reads this, once they accept/.test(card.textContent), 'the message page has a letter card for each trusted contact, saying only they read it');
  ok(card.querySelector('textarea').maxLength === 2000 && $(dom, '[data-msg-all] textarea'), 'each card takes up to 2000 characters, and there is a message for everyone too');
  type(dom, card.querySelector('textarea'), 'Ayse, you were always the brave one.');
  type(dom, $(dom, '[data-msg-all] textarea'), 'Thank you for everything.');
  submit(dom, $(dom, 'main form'));
  await waitFor(() => /Saved/.test($(dom, 'main .msg').textContent), 'message saved');
  const d = db(dump(dom));
  const sis = d.contacts.find((c) => c.email === 'sister@example.com');
  ok(d.personal && d.personal[sis.id] && d.personal[sis.id].body === 'Ayse, you were always the brave one.', 'the personal message is saved against that contact');
  ok(Object.values(d.messages).includes('Thank you for everything.'), 'final message saved');
}
await goTo(dom, 'home', () => $(dom, '[data-dash-step=message]'));
ok(/Written for Ayse/.test($(dom, '[data-dash-step=message]').textContent), 'the overview says who has a message');

await goTo(dom, 'preview', () => $$(dom, '[data-handover]').length === 4);
ok(/For Ayse/.test($(dom, '[data-pmsg-preview="sister@example.com"]').textContent) && /Only Ayse sees this/.test($(dom, '[data-pmsg-preview="sister@example.com"]').textContent), 'preview shows each personal message, marked as only for that person');
const prevLetter = $(dom, '[data-handover=instagram] textarea').value;
ok(/Eren Test/.test(prevLetter) && /delete the account/.test(prevLetter) && /@erentest/.test(prevLetter), 'preview letter has name, wish and account');
ok(/close family/.test($(dom, '[data-handover=instagram] .docs').textContent), 'deletion adds the family proof document');
ok($$(dom, '[data-handover=instagram] .docs label.doc input[type=checkbox]').length > 1 && $(dom, '[data-handover=instagram] textarea.letter'), 'documents are a checklist of clickable rows, and the letter has its own sheet');
ok(!$(dom, '[data-handover=metamask] textarea') && /scammer/.test($(dom, '[data-handover=metamask]').textContent) && /desk drawer/.test($(dom, '[data-handover=metamask]').textContent), 'a wallet gets the owner note and a scam warning, no letter');
const customLetter = [...dom.window.document.querySelectorAll('[data-handover]')].find((b) => /Old photo forum/.test(b.textContent)).querySelector('textarea').value;
ok(/To the Old photo forum support team/.test(customLetter) && /close the account/.test(customLetter), 'a custom account gets its own letter');
ok($(dom, '[data-handover=instagram] a[href="https://help.instagram.com/1401073473505873"]'), 'preview links Instagram removal form');
ok($(dom, '[data-form-facts]') && /Filled in for your contact/.test($(dom, '[data-handover=instagram] [data-ff=you]').textContent), 'preview shows the form helper with placeholders for the contact');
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
const picked = (n) => ckf.querySelector('input[name=' + n + ']:checked').value;
ok(picked('period') === '60' && picked('grace') === '14', 'default is every 60 days with 14 days to answer');
ok(/Day 60[\s\S]*Day 67[\s\S]*Day 74/.test($(dom, '[data-checkin-flow]').textContent), 'the quiet timeline shows the days for these settings');
ok(/Ayse/.test($(dom, '[data-checkin-contacts]').textContent), 'the check-in page names who we would ask');
ckf.querySelector('input[name=period][value="30"]').checked = true;
ckf.querySelector('input[name=grace][value="7"]').checked = true;
ckf.querySelector('input[name=grace][value="7"]').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
ok(/Day 30[\s\S]*Day 34[\s\S]*Day 37/.test($(dom, '[data-checkin-flow]').textContent), 'changing the choice updates the timeline before saving');
submit(dom, ckf);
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

// ------------------------------------------------------------------ public header knows who is signed in
dom = open('http://localhost/?demo=1', as(store, 'owner@example.com'));
await waitFor(() => $(dom, '.nav [data-signout]'), 'signed in header');
ok($(dom, '.nav .ni > a.bp').textContent === 'My plan' && $(dom, '.nav .ni > a.bp').getAttribute('href') === '/app/?demo=1#/plan' && !$(dom, '.nav [data-signin]')
  && $(dom, '.nav [data-signout]').getAttribute('href') === '/app/?demo=1#/logout', 'signed in, the home page header offers My plan and Log out instead of Sign in');
ok(!dom.window.document.documentElement.classList.contains('signed-in'), 'the header is shown again once it is updated');
dom.window.close();
dom = open('http://localhost/?demo=1', as(store, null));
await waitFor(() => dom.window.AfterstateApi, 'home signed out');
await sleep(50);
ok($(dom, '.nav [data-signin]') && !$(dom, '.nav [data-signout]') && $(dom, '.nav .ni > a.bp').textContent === 'Start your plan', 'signed out visitors still see Sign in and Start your plan');
dom.window.close();
dom = open('http://localhost/thanks', { local: { 'sb-abc-auth-token': JSON.stringify({ access_token: 'x', refresh_token: 'y' }) } }, false);
await waitFor(() => $(dom, '.nav [data-signout]'), 'signed in header without a start button');
ok($(dom, '.nav [data-myplan]').getAttribute('href') === '/app/#/plan' && $(dom, '.nav [data-signout]').getAttribute('href') === '/app/#/logout', 'pages without a start button show My plan and Log out in the menu');
dom.window.close();
dom = open('http://localhost/app/#/logout', as(store, 'owner@example.com'));
await waitFor(() => /logged out/.test(text(dom)) && $(dom, 'main form[data-auth=signin]'), 'log out from a public page');
ok(!db(dump(dom)).session, 'the Log out link from a public page signs the person out');
dom.window.close();
{
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/site.css'), 'utf8');
  ok(/\.foot \.wrap\{align-items:center\}/.test(css) && /\.foot \.wrap>span\{padding:12px 0/.test(css), 'footer text and footer links sit on one line');
}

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
await goTo(dom, 'account', () => $(dom, 'main form[data-name-form]'));
const af = $(dom, 'main form[data-name-form]'); type(dom, af.querySelector('input'), 'Ayse Test'); submit(dom, af);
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
{
  const opened = $(dom, '[data-pmsg-open]');
  ok(opened && /For you, from Eren/.test(opened.textContent) && /you were always the brave one/.test(opened.textContent), 'the contact reads their own message first, from the owner by first name');
  const first = $(dom, 'main [data-pmsg-open], main [data-form-facts], main [data-handover]');
  ok(first && first.hasAttribute('data-pmsg-open'), 'the personal message comes before the forms and the accounts');
  ok(/Their message to everyone/.test(text(dom)), 'the message for everyone is labelled as such when there is a personal one');
}
{
  const N = dom.window.AFTERSTATE_NAME;
  ok(N('eren atay') === 'Eren Atay' && N('EREN ATAY') === 'Eren Atay' && N('Anna van der Berg') === 'Anna van der Berg' && N('İREM ŞAHİN') === 'İrem Şahin' && N('') === '',
    'names typed all lower or all upper case show with capitals; names typed with their own capitals stay as typed');
  const l = dom.window.AFTERSTATE_LETTER({ platformId: 'instagram', outcome: 'memorialize', ownerName: 'eren atay', contactName: 'ayse test' });
  ok(/account of Eren Atay, who/.test(l) && /I am Ayse Test\./.test(l), 'letters write both names with capitals');
  const appCss = fs.readFileSync(path.join(ROOT, 'assets/css/app.css'), 'utf8');
  ok(/@media \(min-width:861px\)\{\n\.pbrowse \.plist>\.box:not\(\.on\)[^{]*>label\.row\.between\{flex-direction:column/.test(appCss), 'catalog cards side by side put I have this on its own line, so it never covers the name');
}
ok($(dom, '[data-handover=netflix] a[href="https://help.netflix.com/en/node/110165"]'), 'handover links Netflix form');
{
  const row = (k) => $(dom, `[data-handover=instagram] [data-ff=${k}]`);
  ok(row('owner') && /Eren Test/.test(row('owner').textContent) && /sister/i.test(row('relation').textContent) && /sister@example\.com/.test(row('email').textContent),
    'form helper lists their name, your relationship and your email, each with a copy button');
  ok(row('dod').querySelector('button').disabled, 'date of death copy waits until the contact types it');
  const dod = $(dom, '[data-form-dod]');
  dod.value = '3 March 2031'; dod.dispatchEvent(new dom.window.Event('input'));
  ok(!row('dod').querySelector('button').disabled && /3 March 2031/.test($(dom, '[data-handover=netflix] [data-ff=dod]').textContent), 'the date typed once shows on every platform form');
  ok(!$(dom, '[data-handover=metamask] .ff'), 'no form helper where there is nothing to send');
}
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
  ok([...pd.window.document.querySelectorAll('#app-nav a')].pop().textContent === 'Log out', 'the app header ends with Log out');
  await goTo(pd, 'account', () => button(pd, 'Log out', pd.window.document.querySelector('main')));
  ok($(pd, '[data-account]') && /pw@example\.com/.test($(pd, '[data-account]').textContent), 'the account page opens with who is signed in');
  click(pd, button(pd, 'Log out', pd.window.document.querySelector('main')));
  await waitFor(() => $(pd, 'main form[data-auth=signin]') && /logged out/.test(text(pd)), 'signed out');
  ok(!$(pd, '#app-nav a') && pd.window.location.hash === '', 'logging out clears the app menu and the address');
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

// ------------------------------------------------------------------ free plan
// Someone who has not bought: 3 accounts at most, no trusted contacts, no check ins, and a Buy prompt.
{
  let fd = await signIn({}, 'free@example.com');
  await waitFor(() => $(fd, '.picks'), 'setup for the free member');
  click(fd, await waitFor(() => $(fd, '#demo button[data-demo-plan]'), 'demo plan switch'));
  await waitFor(() => $(fd, '[data-free-note]'), 'free note in setup');
  ok(/up to 3 accounts/.test($(fd, '[data-free-note]').textContent), 'setup tells a free member they can pick up to 3 accounts');
  for (const id of ['instagram', 'gmail', 'netflix', 'facebook']) { const cb = $(fd, `[data-pick=${id}] input`); cb.checked = true; cb.dispatchEvent(new fd.window.Event('change')); }
  ok(!$(fd, '[data-pick=facebook] input').checked && /free plan holds up to 3 accounts/.test(text(fd)), 'a fourth pick is refused with the reason');
  click(fd, button(fd, 'Next →'));
  click(fd, await waitFor(() => $(fd, '[data-setup-reveal-next]'), 'free reveal'));
  await waitFor(() => $(fd, '[data-setup-free-contact]'), 'free contact step');
  ok(!$(fd, 'main input[type=email]') && $(fd, '[data-setup-free-contact] [data-buy-upsell]'), 'the contact step explains trusted contacts come with the full plan, with a Buy button and no invite form');
  click(fd, button(fd, 'Next →', $(fd, '[data-setup-free-contact]')));
  await waitFor(() => $(fd, 'button[data-setup-finish]'), 'free check in step');
  ok(/Check ins start once you buy/.test(text(fd)), 'the check in step says check ins start after buying');
  click(fd, $(fd, 'button[data-setup-finish]'));
  await waitFor(() => $(fd, '[data-free-plan]') && /3 of 3 accounts/.test($(fd, '[data-free-plan]').textContent), 'free plan banner');
  ok(/we delete this free plan and your account/.test($(fd, '[data-free-plan]').textContent) && $(fd, '[data-upsell=plan] [data-buy-upsell]'), 'the plan shows 3 of 3 used, the delete date and a Buy button');
  const box = await waitFor(() => $(fd, '[data-platform=facebook]') || (click(fd, $(fd, '.app .tabs button[data-cat=top]')), null), 'facebook box');
  const cb = box.querySelector('input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new fd.window.Event('change'));
  ok(!cb.checked && /free plan holds up to 3 accounts/.test(box.textContent), 'ticking a fourth account is refused with the reason, right on that account');
  let refused = '';
  try { await fd.window.AfterstateApi.savePlanItem({ platform_id: 'facebook', outcome: 'delete' }); } catch (e) { refused = e.message; }
  ok(/free plan holds up to 3 accounts/.test(refused) && db(dump(fd)).plan.filter((i) => i.platform_id === 'facebook').length === 0, 'the limit holds behind the page too');
  refused = '';
  try { await fd.window.AfterstateApi.addContact({ name: 'Sis', email: 'sis@example.com', relationship: '' }); } catch (e) { refused = e.message; }
  ok(/Trusted contacts come with the full plan/.test(refused), 'a free member cannot invite a trusted contact, even behind the page');
  await goTo(fd, 'contacts', () => $(fd, '[data-upsell=contacts]'));
  ok(!$(fd, 'main input[type=email]') && $(fd, '[data-upsell=contacts] [data-buy-upsell]'), 'contacts page shows the full plan note with Buy, and no invite form');
  await goTo(fd, 'checkin', () => $(fd, '[data-upsell=checkin]'));
  ok(/do not send check in emails/.test($(fd, '[data-upsell=checkin]').textContent), 'check ins page says no emails go out on the free plan');
  await goTo(fd, 'account', () => $(fd, '[data-member=free]'));
  ok(/Up to 3 accounts/.test($(fd, '[data-member=free]').textContent) && $(fd, '[data-member=free] [data-buy-upsell]') && /Free plan/.test($(fd, '.acct').textContent), 'account shows the free plan, its limits and a Buy button');
  click(fd, $(fd, '#demo button[data-demo-plan]'));
  await waitFor(() => /Plan: paid/.test($(fd, '#demo button[data-demo-plan]').textContent), 'back to paid');
  await goTo(fd, 'plan', () => $(fd, '[data-plan-count]'));
  ok(!$(fd, '[data-free-plan]') && !$(fd, '[data-upsell]'), 'after buying, the plan shows no limit or Buy prompt');
  await fd.window.AfterstateApi.savePlanItem({ platform_id: 'facebook', outcome: 'delete' });
  ok(db(dump(fd)).plan.filter((i) => i.owner_id === db(dump(fd)).session).length === 4, 'after buying, a fourth account saves');
  fd.window.close();
  for (const f of ['pricing.html', 'terms.html', 'privacy.html']) {
    const h = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ');
    ok(/within 30 days of starting/.test(h) && /We email you twice before that/.test(h), f + ' explains that unpaid free plans are deleted after 30 days, with two emails first');
  }
  ok(/up to 3 accounts/i.test(fs.readFileSync(path.join(ROOT, 'pricing.html'), 'utf8')), 'pricing names the 3 account free plan');
  {
    const h = fs.readFileSync(path.join(ROOT, 'pricing.html'), 'utf8');
    ok(/class="pcard pcard-main"[\s\S]*\$49[\s\S]*data-buy[\s\S]*class="pcard"[\s\S]*Up to 3 accounts[\s\S]*data-free-start/.test(h), 'pricing shows the $49 plan and the free plan as two cards, each with its button');
  }
  ok(!/Payments are not open|data-pilot/.test(fs.readFileSync(path.join(ROOT, 'pricing.html'), 'utf8')), 'pricing no longer says payments are closed for the pilot');
  ok(!/payments, may be switched off|12\. Pilot/.test(fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8')), 'terms no longer say payments may be switched off for the pilot');
}

// ------------------------------------------------------------------ gift codes
{
  let gd = open('http://localhost/app/#/redeem/ABCD-EFGH-JKMN');
  await waitFor(() => $(gd, 'main form[data-auth=signup]'), 'a gift link asks a signed out person to create an account');
  ok(/Someone gave you Afterstate/.test(text(gd)), 'the sign up page says a gift is waiting');
  gd.window.close();
  gd = await signIn({}, 'giftee@example.com');
  click(gd, await waitFor(() => $(gd, '#demo button[data-demo-plan]'), 'demo plan switch'));
  await waitFor(() => /Plan: free/.test($(gd, '#demo button[data-demo-plan]').textContent), 'switched to the free plan');
  await goTo(gd, 'redeem/abcd-efgh-jkmn', () => $(gd, 'form[data-redeem-form]'));
  ok($(gd, '[data-code-input]').value === 'ABCD-EFGH-JKMN' && /Signed in as giftee@example.com/.test(text(gd)), 'the code is filled in and tidied, and the page says which account it goes to');
  type(gd, $(gd, '[data-code-input]'), 'abc');
  submit(gd, $(gd, 'form[data-redeem-form]'));
  await waitFor(() => /12 letters and numbers/.test(text(gd)), 'short code refused');
  ok(true, 'a code of the wrong length is refused before anything is sent');
  type(gd, $(gd, '[data-code-input]'), 'ABCD EFGH JKMN');
  submit(gd, $(gd, 'form[data-redeem-form]'));
  await waitFor(() => /work on the live site/.test(text(gd)), 'demo explains codes are live only');
  ok(true, 'in the demo a valid looking code says gift codes work on the live site');
  click(gd, $(gd, '#demo button[data-demo-plan]'));
  await waitFor(() => /Plan: paid/.test($(gd, '#demo button[data-demo-plan]').textContent), 'back to paid');
  await goTo(gd, 'redeem/ABCD-EFGH-JKMN', () => $(gd, '[data-redeem-member]'));
  ok(!$(gd, 'form[data-redeem-form]'), 'someone who already has the full plan is told to keep the code for someone else');
  await goTo(gd, 'gifts', () => $(gd, '[data-gifts-empty]'));
  ok(/No codes yet/.test(text(gd)), 'My codes says when there are none yet');
  gd.window.close();
  const gift = fs.readFileSync(path.join(ROOT, 'gift.html'), 'utf8');
  ok(/\$49/.test(gift) && /2 people for \$89, or 3 people for \$129/.test(gift) && /within 15 days/.test(gift), 'the gift page shows $49, the family prices and the 15 day refund');
  ok(/We do not email anyone you name/.test(gift), 'the gift page says we email nobody the buyer names');
  ok(/href="\/gift"/.test(fs.readFileSync(path.join(ROOT, 'pricing.html'), 'utf8')), 'pricing links to the gift page');
  const terms = fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8'), refund = fs.readFileSync(path.join(ROOT, 'refund.html'), 'utf8');
  ok(/Each code works once, for one account/.test(terms) && /Codes do not expire/.test(terms) && /family plan is a founding member/.test(terms) && /bought gift or family codes, the account/.test(terms), 'terms set out the gift and family code rules');
  ok(/Only the buyer can ask for a refund/.test(terms) && /Only the person who bought a gift or a family plan can ask for its refund/.test(refund) && /codes stop working/.test(refund), 'terms and refund policy say only the buyer can refund, and codes then stop working');
}

// ------------------------------------------------------------------ production host with the real key
dom = open('https://afterstate.test/', {}, false);
await waitFor(() => dom.window.AfterstateApi, 'prod landing');
ok(dom.window.AfterstateApi.mode === 'supabase', 'with the anon key set, the live site talks to Supabase, not demo');
ok($(dom, '.hero a[data-start]').getAttribute('href') === '/app/#/signup', 'live start button goes to sign up without demo');
dom.window.close();

// ------------------------------------------------------------------ legal pages
for (const page of ['privacy', 'terms', 'kvkk', 'refund', 'pricing', 'gift']) {
  dom = open('https://afterstate.test/' + page);
  ok(!/DRAFT|TASLAK/.test(text(dom)) && /hello@afterstate\.xyz/.test(text(dom)), page + ' page exists, is final and lists the contact address');
  dom.window.close();
}

// ------------------------------------------------------------------ sample plan and questions
{
  const sample = fs.readFileSync(path.join(ROOT, 'sample-plan.html'), 'utf8');
  ok((sample.match(/class="sp-acc"/g) || []).length === 3 && /made-up person/.test(sample) && !/account account/.test(sample), 'the sample plan shows three accounts for a made-up person');
  ok(/help\.instagram\.com/.test(sample) && /support\.google\.com/.test(sample) && /help\.netflix\.com/.test(sample), 'the sample plan links each platform\'s official form');
  const home = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(/class="hero-ctas"[\s\S]*href="\/sample-plan"/.test(home), 'the hero offers a sample plan next to Start your plan');
  ok((home.match(/<details><summary>/g) || []).length === 6 && /What happens if Afterstate shuts down\?/.test(home) && /A person at Afterstate, by hand/.test(home) && !/Two different people|two separate reviewers/.test(home) && /14 day waiting period/.test(home), 'the homepage answers who checks a death report and how long it takes');
  ok(/data-download-plan/.test(fs.readFileSync(path.join(ROOT, 'assets/js/app.js'), 'utf8')), 'the Preview page offers Download my plan');
}

// ------------------------------------------------------------------ security policy
// vercel.json allows scripts from the site only (script-src 'self'), so inline scripts never run in a real browser.
for (const page of ['index.html', 'platforms.html', 'sample-plan.html', 'pricing.html', 'gift.html', 'alive.html', 'app/index.html', 'privacy.html', 'terms.html', 'kvkk.html']) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html) && !/\son[a-z]+="/.test(html), page + ' has no inline scripts the security policy would block');
}
ok(/script-src 'self'/.test(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')), 'security policy still allows only the site\'s own scripts');

const real = errors.filter((e) => !/^alert:/.test(e));
if (real.length) { console.error('Page errors:\n' + real.join('\n')); process.exit(1); }
console.log(`\nALL ${passed} E2E CHECKS PASSED`);
process.exit(0);
