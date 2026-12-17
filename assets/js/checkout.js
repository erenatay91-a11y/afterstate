// Paddle checkout, shared by the pricing page and the Account page.
// Paddle.js is loaded only when someone is about to pay (or arrives from a Paddle payment link),
// so other visits send nothing to Paddle. Settings live in config.js under `paddle`.
// Live Paddle by default. A tab opened with ?checkout=test uses the sandbox instead.
(function () {
  var paddle = (window.AFTERSTATE_CONFIG || {}).paddle || {};
  var SRC = 'https://cdn.paddle.com/paddle/v2/paddle.js';
  var TEST_KEY = 'afterstate_checkout_test';
  var loading = null, ready = false;

  // ?checkout=test switches this tab to Paddle's sandbox and shows the Buy button there, even while
  // live payments are still closed. ?checkout=off goes back to live. It is remembered in this tab only.
  try {
    var q = location.search;
    if (/[?&]checkout=test\b/.test(q)) sessionStorage.setItem(TEST_KEY, '1');
    if (/[?&]checkout=off\b/.test(q)) sessionStorage.removeItem(TEST_KEY);
  } catch (e) {}
  function testMode() { try { return sessionStorage.getItem(TEST_KEY) === '1'; } catch (e) { return false; } }

  var ENV = testMode() ? 'sandbox' : 'production';
  var cfg = (ENV === 'sandbox' ? paddle.sandbox : paddle.live) || {};

  function load() {
    if (window.Paddle) return Promise.resolve();
    if (!loading) {
      loading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = SRC;
        s.onload = function () { resolve(); };
        s.onerror = function () {
          loading = null;
          reject(Object.assign(new Error('The checkout could not load. Check your connection, or allow this page in your ad blocker, then try again.'), { userMessage: 'The checkout could not load. Check your connection, or allow this page in your ad blocker, then try again.' }));
        };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  function init() {
    return load().then(function () {
      if (ready) return;
      if (!cfg.clientToken || !cfg.priceId) throw Object.assign(new Error('Checkout is not set up yet.'), { userMessage: 'Checkout is not set up yet.' });
      if (ENV === 'sandbox') window.Paddle.Environment.set('sandbox');
      window.Paddle.Initialize({ token: cfg.clientToken });
      ready = true;
    });
  }

  window.AfterstateCheckout = {
    // 'production' (live Paddle) or 'sandbox' (test tab). Purchases are shown only for this environment,
    // so sandbox test purchases never make anyone a founding member on the live site.
    environment: ENV,
    testMode: testMode,
    // Whether to show the Buy button: in a sandbox test tab, or once paddle.liveOpen is true in config.js.
    buyVisible: function () { return ENV === 'sandbox' || paddle.liveOpen === true; },
    // Whether the family plan for this many people has a price in this environment (config.js familyPrices).
    familyReady: function (seats) { return !!(cfg.familyPrices && cfg.familyPrices[seats]); },
    // user: the signed in Supabase user. Their email is filled in and locked, and their id rides along
    // as customData so the webhook can tie the payment to the account.
    // what (optional): { kind: 'gift', giftTo, giftMessage } or { kind: 'family', seats: 2 or 3 }.
    // Without it, this is the buyer's own plan. Gifts use the same price as the plan itself.
    open: function (user, what) {
      what = what || {};
      return init().then(function () {
        var priceId = cfg.priceId;
        if (what.kind === 'family') {
          priceId = cfg.familyPrices && cfg.familyPrices[what.seats];
          if (!priceId) throw Object.assign(new Error('The family plan is not on sale yet.'), { userMessage: 'The family plan is not on sale yet.' });
        }
        var opts = {
          items: [{ priceId: priceId, quantity: 1 }],
          settings: { displayMode: 'overlay', theme: 'light', locale: 'en', successUrl: location.origin + (what.kind ? '/app/#/gifts' : '/thanks') }
        };
        if (user && user.email) {
          opts.customer = { email: user.email };
          opts.customData = { supabase_user_id: user.id };
          if (what.kind === 'gift') {
            opts.customData.afterstate_kind = 'gift';
            if (what.giftTo) opts.customData.gift_to = String(what.giftTo).slice(0, 60);
            if (what.giftMessage) opts.customData.gift_message = String(what.giftMessage).slice(0, 500);
          }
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
