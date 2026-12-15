// Public settings for the browser. Nothing here is secret: the anon key is meant to be public
// and every table is protected by row level security.
window.AFTERSTATE_CONFIG = {
  supabaseUrl: 'https://vvpjdbepxyoieqsswrrg.supabase.co',
  // Paste the "anon public" key from Supabase > Project Settings > API. Until then, forms say sign up opens soon.
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ2cGpkYmVweHlvaWVxc3N3cnJnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDY4NjAsImV4cCI6MjExMTg4Mjg2MH0.rN04MHcBgaH-3vY8tCXL6SNlAhtaUWFf65VV0VLy5k0',
  // The offer shown on the home page and the gift page. Change it here and it changes everywhere.
  // live: false shows it only on preview links and on this computer, never on afterstate.xyz.
  // Set live: true once the price and the refund terms are final and the legal pages say the same.
  offer: { price: '49 USD', note: 'one time', refundDays: 30, live: false },
  // Payment link from the payment provider. Only used when payments are switched on in the database.
  checkoutUrl: '',
  // Address people can write to. Shown in the footer and the legal pages once filled in.
  contactEmail: ''
};

// Returns the offer when it may be shown here, or null.
window.AFTERSTATE_OFFER = function () {
  var o = (window.AFTERSTATE_CONFIG || {}).offer;
  if (!o || !o.price) return null;
  var production = /^(www\.)?afterstate\.xyz$/.test(location.hostname);
  return o.live || !production ? o : null;
};
