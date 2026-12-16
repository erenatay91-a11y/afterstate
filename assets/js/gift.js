// Give Afterstate page: a gift for one person (same price as the plan) or a family plan for 2 or 3.
// Buying needs a signed in account, so the codes are kept there. The Buy buttons show once live payments
// are open (paddle.liveOpen), or in a tab opened with /gift?checkout=test (Paddle sandbox). The family
// option stays hidden until its prices are set in config.js.
(function () {
  var api = window.AfterstateApi, co = window.AfterstateCheckout;
  if (!api || !co) return;
  var $ = function (s) { return document.querySelector(s); };
  var PRICES = { 2: 89, 3: 129 };

  function say(node, text) { node.className = 'msg err'; node.textContent = text; }
  function wire(btn, msg, what, user) {
    btn.addEventListener('click', function () {
      btn.disabled = true; msg.textContent = '';
      co.open(user, what()).catch(function (e) { say(msg, (e && (e.userMessage || e.message)) || 'The checkout could not open. Please try again.'); })
        .then(function () { btn.disabled = false; });
    });
  }

  async function start() {
    if (!co.buyVisible()) return; // payments switched off: no Buy buttons
    $('[data-gift-test]').hidden = co.environment !== 'sandbox';
    var family = co.familyReady(2) || co.familyReady(3);
    [2, 3].forEach(function (n) { var o = $('[data-seats-opt="' + n + '"]'); if (o) o.hidden = !co.familyReady(n); });
    if (!co.familyReady(2) && co.familyReady(3)) $('input[name="seats"][value="3"]').checked = true;

    var user = null;
    try { user = await api.user(); } catch (e) { user = null; }
    if (!user) { $('[data-gift-signin]').hidden = false; if (!family) $('[data-family-soon]').hidden = false; return; }

    $('[data-gift-buy]').hidden = false;
    $('[data-gift-mine]').hidden = false;
    wire($('[data-gift-btn]'), $('[data-gift-msg]'), function () {
      return { kind: 'gift', giftTo: $('[data-gift-to]').value.trim(), giftMessage: $('[data-gift-message]').value.trim() };
    }, user);

    if (!family) { $('[data-family-soon]').hidden = false; return; }
    $('[data-family-buy]').hidden = false;
    var seats = function () { var r = document.querySelector('input[name="seats"]:checked'); return r ? Number(r.value) : 2; };
    var show = function () {
      var n = seats();
      $('[data-family-btn]').textContent = 'Buy the family plan · ' + PRICES[n] + ' USD';
      $('[data-family-price]').textContent = '$' + PRICES[n];
    };
    document.querySelectorAll('input[name="seats"]').forEach(function (r) { r.addEventListener('change', show); });
    show();
    wire($('[data-family-btn]'), $('[data-family-msg]'), function () { return { kind: 'family', seats: seats() }; }, user);
  }
  start();
})();
