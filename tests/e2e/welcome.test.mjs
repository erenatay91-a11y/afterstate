// Checks the welcome email and the membership certificate built by the paddle-webhook function.
// The part between "--- welcome start" and "--- welcome end" in that file is plain JavaScript; this test
// runs it with pdf-lib and the site's own fonts, then reads the PDF back.
// Run: cd tests/e2e && npm install && npm test   (writes sample PDFs to tests/e2e/out/)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import * as PDFLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = fs.readFileSync(path.join(ROOT, 'supabase/functions/paddle-webhook/index.ts'), 'utf8');
const part = SRC.slice(SRC.indexOf('// --- welcome start'), SRC.indexOf('// --- welcome end'));
assert.ok(part.length > 1000, 'welcome block found');
const W = new Function('PDFLib', `${part}; return { longDate, money, welcomeSubject, welcomeEmail, certificatePdf, viaLine, codesSubject, codesEmail };`)(PDFLib);

let passed = 0;
const ok = (cond, name) => { assert.ok(cond, name); passed++; console.log('ok  ' + name); };
const font = (f) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/fonts', f)));
const fonts = {
  serif: font('afterstate-serif.ttf'), serifItalic: font('afterstate-serif-italic.ttf'),
  sansMedium: font('afterstate-sans-medium.ttf'), script: font('afterstate-signature.ttf'),
};

ok(W.longDate('2026-12-16T13:20:00Z') === '16 December 2026', 'date in words');
ok(W.money(4900, 'USD') === '$49' && W.money(4950, 'USD') === '$49.50' && W.money(0, 'usd') === '$0' && W.money(4900, 'EUR') === '49.00 EUR' && W.money(500, 'JPY') === '500 JPY', 'amounts');
ok(W.welcomeSubject(true) === 'Welcome, founding member' && W.welcomeSubject(false) === 'Welcome to Afterstate', 'subjects');

const base = { name: 'Şule Gök', email: 'sule@example.com', date: '16 December 2026', amount: '$49', orderId: 'txn_01abc' };
const founding = W.welcomeEmail('https://afterstate.xyz', { ...base, founding: true });
const regular = W.welcomeEmail('https://afterstate.xyz', { ...base, founding: false });
ok(founding.includes('founding member.') && founding.includes('Your founding price is yours to keep.'), 'founding email');
ok(!regular.includes('founding') && regular.includes('Welcome to'), 'regular email has no founding lines');
ok(founding.includes('Hi Şule,') && founding.includes('txn_01abc') && founding.includes('https://afterstate.xyz/app/'), 'greeting, order and link');
ok(!/member number/i.test(founding) && !/No\. \d/.test(founding), 'no member number in the email');
const evil = W.welcomeEmail('https://afterstate.xyz', { ...base, name: '<img src=x onerror=alert(1)>', founding: true });
ok(!evil.includes('<img src=x'), 'name is escaped');
ok(!/\u2014/.test(founding + regular), 'no long dashes');

// Gifts and family plans
const gift = W.welcomeEmail('https://afterstate.xyz', { ...base, founding: true, via: 'gift', from: 'Eren Atay', message: 'For you, Mum.\n<b>x</b>', orderId: 'ABCD-EFGH-JKMN' });
ok(gift.includes('Eren Atay gave you Afterstate as a gift') && gift.includes('A note from Eren') && gift.includes('For you, Mum.'), 'gift welcome names the giver and shows the note');
ok(!gift.includes('<b>x</b>') && gift.includes('&lt;b&gt;'), 'gift note is escaped');
ok(gift.includes('Your founding place is yours to keep.') && !gift.includes('$49') && !gift.includes('refund'), 'gift welcome shows no price or refund line');
ok(gift.includes('>Code<') && gift.includes('ABCD-EFGH-JKMN'), 'gift welcome shows the code');
const fam = W.welcomeEmail('https://afterstate.xyz', { ...base, founding: true, via: 'family', orderId: 'ABCD-EFGH-JKMN' });
ok(fam.includes('place in your family plan'), 'family welcome without a giver');
ok(W.viaLine({ via: 'gift' }).startsWith('Someone who cares about you'), 'gift with no giver name');
const codes = { name: 'Eren Atay', amount: '$129', orderId: 'txn_fam' };
const famMail = W.codesEmail('https://afterstate.xyz', { ...codes, kind: 'family', codes: ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF', 'GGGG-HHHH-JJJJ'] });
ok(W.codesSubject({ kind: 'family', codes: [1, 2, 3] }) === 'Your Afterstate family plan: 3 places', 'family codes subject');
ok(famMail.includes('Place 3') && famMail.includes('https://afterstate.xyz/app/#/redeem/GGGG-HHHH-JJJJ') && famMail.includes('To use a place yourself'), 'family codes email lists each place with its link');
ok(famMail.includes('within 15 days') && famMail.includes('We have not emailed anyone'), 'codes email keeps the refund line and says nobody was emailed');
const giftMail = W.codesEmail('https://afterstate.xyz', { ...codes, kind: 'gift', giftTo: 'Mum <3', codes: ['AAAA-BBBB-CCCC'] });
ok(W.codesSubject({ kind: 'gift', giftTo: 'Mum', codes: [1] }) === 'Your Afterstate gift for Mum is ready' && giftMail.includes('For Mum &lt;3'), 'gift codes email');
ok(!/—/.test(gift + fam + famMail + giftMail), 'no long dashes in gift emails');

fs.mkdirSync(path.join(ROOT, 'tests/e2e/out'), { recursive: true });
for (const [file, d] of [
  ['certificate-founding.pdf', { ...base, founding: true }],
  ['certificate-member.pdf', { ...base, name: 'Alex Morgan', founding: false }],
  ['certificate-no-name.pdf', { ...base, name: '', founding: true }],
  ['certificate-other-script.pdf', { ...base, name: 'Анна Петрова', founding: true }],
]) {
  const bytes = await W.certificatePdf(PDFLib, fontkit, fonts, d);
  fs.writeFileSync(path.join(ROOT, 'tests/e2e/out', file), bytes);
  const doc = await PDFLib.PDFDocument.load(bytes);
  ok(doc.getPageCount() === 1 && Math.round(doc.getPage(0).getWidth()) === 842, `${file}: one landscape A4 page`);
}

console.log(`\n${passed} checks passed`);
