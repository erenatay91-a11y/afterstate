// Builds sample-plan.html: what a trusted contact receives, for a made-up person.
// The wishes, documents, letters and form links come from the real catalog (assets/js/platforms.js),
// so the sample shows exactly what the app produces. Run after changing the catalog:
//   node tools/build-sample-plan.mjs
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/platforms.js'), 'utf8'), ctx);
const W = ctx.window;

const OWNER = 'Maya Lindqvist';
const CONTACT = 'Daniel Lindqvist';
const RELATION = 'Brother';
const MESSAGE = 'Daniel, thank you for doing this for me. Keep the photos, close the rest, and then go for a long walk by the sea. I loved our walks. Maya';
const ITEMS = [
  { platform_id: 'instagram', outcome: 'memorialize', account_hint: '@maya.lindqvist', note: 'Keep my photos up. I like the idea of friends still finding them.' },
  { platform_id: 'gmail', outcome: 'data_then_close', account_hint: 'maya.lindqvist@example.com', note: 'Please save the photos and the mail for Daniel first, then close it.' },
  { platform_id: 'netflix', outcome: 'cancel', account_hint: 'maya.lindqvist@example.com', note: 'Just cancel it. Nobody else uses it.' }
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const blocks = ITEMS.map((it, n) => {
  const p = W.AFTERSTATE_PLATFORM(it.platform_id);
  if (!p || !p.checked) throw new Error('Sample uses only checked platforms: ' + it.platform_id);
  const oid = W.AFTERSTATE_OUTCOME_FOR(p, it.outcome);
  if (oid !== it.outcome) throw new Error(p.name + ' no longer offers ' + it.outcome);
  const o = W.AFTERSTATE_OUTCOME(oid);
  const docs = W.AFTERSTATE_NEEDS(p.id, oid);
  const letter = W.AFTERSTATE_LETTER({ platformId: p.id, outcome: oid, ownerName: OWNER, accountHint: it.account_hint, contactName: CONTACT, relationship: RELATION });
  const form = W.AFTERSTATE_FORM(p, oid);
  return `<article class="sp-acc" id="sp-${esc(p.id)}">
<div class="sp-head"><span class="sp-n">${n + 1}</span><h2>${esc(p.name)}</h2><span class="sp-wish">${esc(o.label)}</span></div>
<p class="small sp-hint">Account: ${esc(it.account_hint)}</p>
<p class="sp-note">“${esc(it.note)}”</p>
<p class="small">${esc(p.does)}</p>
<div class="sp-steps">
<div><p class="lbl">1. Gather these documents</p><ul class="sp-docs">${docs.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></div>
<div><p class="lbl">2. Send this letter with the official form</p><pre class="sp-letter">${esc(letter)}</pre>
<p class="sp-go"><a class="bo bs" href="${esc(form)}" target="_blank" rel="noopener">Open the official form ↗</a></p></div>
</div>
<p class="note">Rules checked on ${esc(p.source)}, ${esc(W.AFTERSTATE_CHECKED_ON(p))}. If the form asks for something else, follow the form.</p>
</article>`;
}).join('\n');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>A sample plan | Afterstate</title>
<meta name="description" content="See what your family receives from Afterstate: your wish for each account, the documents to gather, a ready letter and the platform's official form. An example for a made-up person.">
<link rel="canonical" href="https://afterstate.xyz/sample-plan">
<meta property="og:title" content="A sample Afterstate plan">
<meta property="og:description" content="What your family receives: your wish for each account, the documents to gather, a ready letter and the official form.">
<meta property="og:url" content="https://afterstate.xyz/sample-plan">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Afterstate">
<script src="/assets/js/head.js?v=7.15"></script>
<script defer src="/_vercel/insights/script.js"></script>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/assets/brand/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;1,400&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/assets/css/site.css?v=7.15">
</head>
<body>
<header class="nav">
<div class="wrap ni">
<a href="/" class="logo"><img class="logo-mark" src="/assets/brand/afterstate-mark-tight.svg" alt="" width="88" height="61">Afterstate</a>
<nav class="nl" aria-label="Main"><a href="/#how">How it works</a><a href="/platforms">Platforms</a><a href="/pricing">Pricing</a><a href="/app/" data-signin>Sign in</a></nav>
<a href="/app/#/signup" class="bp bs" data-start>Start your plan</a>
</div>
</header>
<main class="sec sp" style="border-top:none">
<div class="wrap">
<p class="lbl">Sample plan</p>
<h1 class="h2l">What your family <em>receives.</em></h1>
<p class="hs" style="margin-top:22px">This is ${esc(OWNER.split(' ')[0])}’s plan, as her brother ${esc(CONTACT.split(' ')[0])} sees it after her death is verified. One account at a time: her wish, the documents to gather, a ready letter and the platform’s own form. No passwords needed.</p>
<p class="sp-flag"><b>An example.</b> ${esc(OWNER)} is a made-up person. The rules, documents, letters and links are the real ones Afterstate gives for these platforms.</p>

<div class="sp-msg"><p class="lbl">Her message</p><p class="sp-final">${esc(MESSAGE)}</p></div>

${blocks}

<div class="sp-end">
<h2 class="cta-h">Your plan takes <em>minutes.</em></h2>
<p class="small">Start free with up to 3 accounts. The full plan is a one time payment of 49 USD. <a href="/pricing">See pricing</a>.</p>
<a href="/app/#/signup" class="bp" data-start>Start your plan →</a>
</div>
</div>
</main>
<footer class="foot">
<div class="wrap">
<span>Afterstate · Digital estate planning</span>
<nav aria-label="Legal"><a href="/platforms">Platforms</a><a href="/pricing">Pricing</a><a href="/refund">Refunds</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/kvkk">KVKK</a><a href="mailto:hello@afterstate.xyz">Contact</a></nav>
</div>
</footer>
<script src="/assets/js/config.js"></script>
<script src="/assets/js/platforms.js?v=7.15"></script>
<script src="/assets/vendor/supabase-js-2.120.0.js"></script>
<script src="/assets/js/api.js"></script>
<script src="/assets/js/landing.js?v=7.15"></script>
</body>
</html>
`;
fs.writeFileSync(path.join(ROOT, 'sample-plan.html'), html);
console.log('sample-plan.html written,', ITEMS.length, 'accounts');
