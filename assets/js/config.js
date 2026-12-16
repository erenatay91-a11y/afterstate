// Public settings for the browser. Nothing here is secret: the anon key is meant to be public
// and every table is protected by row level security.
window.AFTERSTATE_CONFIG = {
  supabaseUrl: 'https://vvpjdbepxyoieqsswrrg.supabase.co',
  // Paste the "anon public" key from Supabase > Project Settings > API. Until then, forms say sign up opens soon.
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ2cGpkYmVweHlvaWVxc3N3cnJnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDY4NjAsImV4cCI6MjExMTg4Mjg2MH0.rN04MHcBgaH-3vY8tCXL6SNlAhtaUWFf65VV0VLy5k0',
  // Price after launch. The pricing page shows the founding price and this one (Eren, 16 Dec 2026).
  price: '$99',
  // Optional launch price for the first people on the waitlist, for example '$49'. Leave empty to hide it.
  foundingPrice: '$49',
  // Payment link from the payment provider. Only used when payments are switched on in the database.
  checkoutUrl: '',
  // Address people can write to. Shown in the footer and the legal pages once filled in.
  contactEmail: 'eren@afterstate.xyz'
};
