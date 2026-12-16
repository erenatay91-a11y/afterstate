# Afterstate

Digital estate planning: record what should happen to each online account, and give trusted contacts the exact steps after a verified death.

Static site on Vercel (no build step) with Supabase for sign in and data, and Resend for email.

## What is in here

| Path | What it is |
| --- | --- |
| `index.html` | Landing page with the platform explorer and the waitlist form |
| `app/index.html`, `assets/js/app.js` | The member app: sign in by email link, plan, trusted contacts, final message, preview, invitations, death report, review, handover, account delete |
| `assets/js/platforms.js` | Verified platform rules, official form links and the request letter |
| `assets/js/api.js` | Data layer. Supabase when a key is set, demo mode in the browser otherwise |
| `assets/js/config.js` | Public settings: Supabase URL and anon key, prices, Paddle checkout, contact email |
| `privacy.html`, `terms.html`, `kvkk.html` | Legal texts, marked as drafts until a lawyer approves them |
| `supabase/migrations/` | Database schema, row level security and functions |
| `supabase/functions/notify/` | Edge function that sends invitation and alert emails through Resend |
| `supabase/functions/paddle-webhook/` | Edge function that checks Paddle's signature and records `transaction.completed` in `purchases` |
| `assets/js/checkout.js`, `assets/js/pricing.js` | Paddle overlay checkout, loaded only when someone buys |
| `supabase/templates/` | Sign in email template |
| `tests/db/` | Runs the migration on a local Postgres and checks every access rule |
| `tests/e2e/` | Runs the whole flow in a simulated browser in demo mode |
| `CANLIYA_GECIS.md` | Go live checklist (Turkish) |

## Switches

Both live in the `app_settings` table and start off.

* `verification_enabled`: lets trusted contacts report a death. Keep off until the legal review is done.
* `payments_enabled`: shows the Paddle Buy button on the pricing page and the Account page. Paddle settings (environment, client side token, price id) live in `config.js` under `paddle`. Before it is on, `/pricing?checkout=test` shows the button in that browser tab only, for sandbox testing.

## Try it locally

```sh
npx http-server -p 8080 .
# open http://localhost:8080/?demo=1 and http://localhost:8080/app/?demo=1
```

Demo mode keeps everything in your browser and shows the sent emails in a panel, so the whole flow can be tried without accounts.

## Tests

```sh
./tests/db/run.sh                         # needs Postgres 16 binaries, run as a non root user
cd tests/e2e && npm install && npm test   # needs Node 20+
```
