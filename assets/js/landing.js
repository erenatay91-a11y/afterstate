(function () {
  var api = window.AfterstateApi;
  var cfg = window.AFTERSTATE_CONFIG || {};

  // Platform count from the catalog, rounded down to the nearest ten.
  var n = (window.AFTERSTATE_PLATFORMS || []).length;
  if (n >= 20) Array.prototype.forEach.call(document.querySelectorAll('[data-platform-count]'), function (s) { s.textContent = (Math.floor(n / 10) * 10) + '+'; });

  var checked = (window.AFTERSTATE_PLATFORMS || []).filter(function (p) { return p.checked; }).length;
  if (checked) Array.prototype.forEach.call(document.querySelectorAll('[data-checked-count]'), function (s) { s.textContent = String(checked); });

  // Contact link
  if (cfg.contactEmail) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-contact]'), function (a) { a.href = 'mailto:' + cfg.contactEmail; a.hidden = false; });
  }
  // Keep demo mode while moving to the app
  if (api && api.mode === 'demo') {
    Array.prototype.forEach.call(document.querySelectorAll('[data-signin]'), function (a) { a.href = '/app/?demo=1'; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-start]'), function (a) { a.href = '/app/?demo=1#/signup'; });
  }
})();
