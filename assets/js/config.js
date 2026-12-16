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
    // GO LIVE SWITCH. Keep false until Paddle approves afterstate.xyz. Then change this one line to
    //   liveOpen: true,
    // and the Buy button appears for everyone on /pricing and the Account page.
    liveOpen: false,
    live: {
      clientToken: 'live_bdce86fd690f37d2dbc70337342',
      priceId: 'pri_01m9zdxa2fzwzx3cgagfge4gbg'
    },
    sandbox: {
      clientToken: 'test_e50073df9089d21b77ff3bb0da6',
      priceId: 'pri_01m9z6q7dtx53aab07dtrx5qqt'
    }
  },
  // Address people can write to. Shown in the footer and the legal pages once filled in.
  contactEmail: 'hello@afterstate.xyz'
};
