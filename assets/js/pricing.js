// Pricing page: shows the Buy button once payments are switched on (app_settings.payments_enabled),
// or in this tab after visiting /pricing?checkout=test, for testing in Paddle's sandbox.
(function () {
  var api = window.AfterstateApi, co = window.AfterstateCheckout;
  var box = document.querySelector('[data-buy]');
  if (!api || !co || !box) return;
  var $ = function (s) { return box.querySelector(s); };
  var msg = $('[data-buy-msg]'), btn = $('[data-buy-btn]');
  function say(text) { msg.className = 'msg err'; msg.textContent = text; }

  async function start() {
    var settings = {};
    try { settings = (await api.settings()) || {}; } catch (e) { /* keep closed */ }
    var test = co.testMode();
    if (!settings.payments_enabled && !test) return; // pilot text stays as it is

    var pilot = document.querySelector('[data-pilot]');
    if (pilot) pilot.hidden = true;
    box.hidden = false;
    $('[data-buy-test]').hidden = !(test && co.environment === 'sandbox');

    var user = null;
    try { user = await api.user(); } catch (e) { user = null; }
    if (!user) {
      $('[data-buy-row]').hidden = true;
      $('[data-buy-signin]').hidden = false;
      return;
    }
    var bought = [];
    try { bought = await api.purchases(co.environment); } catch (e) { bought = []; }
    if (bought.length) {
      $('[data-buy-row]').hidden = true;
      $('[data-buy-done]').hidden = false;
      return;
    }
    btn.addEventListener('click', function () {
      btn.disabled = true; msg.textContent = '';
      co.open(user).catch(function (e) { say(e && e.message ? e.message : 'The checkout could not open. Please try again.'); })
        .then(function () { btn.disabled = false; });
    });
  }
  start();
})();
