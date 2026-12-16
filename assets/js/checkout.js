// Paddle checkout, shared by the pricing page and the Account page.
// Paddle.js is loaded only when someone is about to pay (or arrives from a Paddle payment link),
// so other visits send nothing to Paddle. Settings live in config.js under `paddle`.
(function () {
  var cfg = (window.AFTERSTATE_CONFIG || {}).paddle || {};
  var SRC = 'https://cdn.paddle.com/paddle/v2/paddle.js';
  var TEST_KEY = 'afterstate_checkout_test';
  var loading = null, ready = false;

  // ?checkout=test shows the Buy button while payments are still switched off, for testing in sandbox.
  // ?checkout=off hides it again. It is remembered in this tab only.
  try {
    var q = location.search;
    if (/[?&]checkout=test\b/.test(q)) sessionStorage.setItem(TEST_KEY, '1');
    if (/[?&]checkout=off\b/.test(q)) sessionStorage.removeItem(TEST_KEY);
  } catch (e) {}
  function testMode() { try { return sessionStorage.getItem(TEST_KEY) === '1'; } catch (e) { return false; } }

  function load() {
    if (window.Paddle) return Promise.resolve();
    if (!loading) {
      loading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = SRC;
        s.onload = function () { resolve(); };
        s.onerror = function () {
          loading = null;
          reject(Object.assign(new Error('The checkout could not load. Check your connection, or allow this page in your ad blocker, then try again.'), { userMessage: true }));
        };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  function init() {
    return load().then(function () {
      if (ready) return;
      if (!cfg.clientToken || !cfg.priceId) throw Object.assign(new Error('Checkout is not set up yet.'), { userMessage: true });
      if (cfg.environment === 'sandbox') window.Paddle.Environment.set('sandbox');
      window.Paddle.Initialize({ token: cfg.clientToken });
      ready = true;
    });
  }

  window.AfterstateCheckout = {
    environment: cfg.environment === 'production' ? 'production' : 'sandbox',
    testMode: testMode,
    // user: the signed in Supabase user. Their email is filled in and locked, and their id rides along
    // as customData so the webhook can tie the payment to the account.
    open: function (user) {
      return init().then(function () {
        var opts = {
          items: [{ priceId: cfg.priceId, quantity: 1 }],
          settings: { displayMode: 'overlay', theme: 'light', locale: 'en', successUrl: location.origin + '/thanks' }
        };
        if (user && user.email) {
          opts.customer = { email: user.email };
          opts.customData = { supabase_user_id: user.id };
          opts.settings.allowLogout = false;
        }
        window.Paddle.Checkout.open(opts);
      });
    }
  };

  // Paddle sends people to the default payment link (our pricing page) with ?_ptxn=txn_...
  // for invoices and payment links. Paddle.js opens that checkout by itself once initialized.
  if (/[?&]_ptxn=/.test(location.search)) init().catch(function () {});
})();
