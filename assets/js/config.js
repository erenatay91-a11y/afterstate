// Public settings for the browser. Nothing here is secret: the anon key is meant to be public
// and every table is protected by row level security.
window.AFTERSTATE_CONFIG = {
  supabaseUrl: 'https://vvpjdbepxyoieqsswrrg.supabase.co',
  // Paste the "anon public" key from Supabase > Project Settings > API. Until then, forms say sign up opens soon.
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ2cGpkYmVweHlvaWVxc3N3cnJnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDY4NjAsImV4cCI6MjExMTg4Mjg2MH0.rN04MHcBgaH-3vY8tCXL6SNlAhtaUWFf65VV0VLy5k0',
  // Price after launch. The pricing page shows the founding price and this one.
  price: '$99',
  // Optional launch price for the first people on the waitlist, for example '$49'. Leave empty to hide it.
  foundingPrice: '$49',
  // Paddle checkout. Two environments:
  //   live    real payments, used by everyone.
  //   sandbox test payments, used only in a browser tab opened with /pricing?checkout=test
  //           (?checkout=off goes back to live). No real money moves there.
  // Client side tokens are meant to be public (they can only open checkouts). Webhook secrets never go here.
  paddle: {
    // GO LIVE SWITCH. true: the Buy button shows for everyone on /pricing and the Account page.
    // Opened 16 Dec 2026 after Paddle approved afterstate.xyz. To close sales again: liveOpen: false,
    liveOpen: true,
    live: {
      clientToken: 'live_bdce86fd690f37d2dbc70337342',
      priceId: 'pri_01m9zdxa2fzwzx3cgagfge4gbg',
      // Family plan prices, by number of people (2 people 89 USD, 3 people 129 USD). Empty hides the
      // family option. Gifts need nothing here: they use priceId above.
      familyPrices: { 2: 'pri_01ma1svgha0y4bvh2gabyqag2t', 3: 'pri_01ma1svs1ymy63h9q80ytf0qnr' }
    },
    sandbox: {
      clientToken: 'test_e50073df9089d21b77ff3bb0da6',
      priceId: 'pri_01m9z6q7dtx53aab07dtrx5qqt',
      familyPrices: { 2: 'pri_01ma1sq7gdh6e7dfq8scf5nn41', 3: 'pri_01ma1sqfsk7a58qds17fvekavg' }
    }
  },
  // Address people can write to. Shown in the footer and the legal pages once filled in.
  contactEmail: 'hello@afterstate.xyz'
};
