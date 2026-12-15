// Homepage strip of platform logos: gray until hovered, each one links to the platform list.
(function () {
  var box = document.querySelector('[data-logo-strip]');
  if (!box || !window.AFTERSTATE_LOGO || !window.AFTERSTATE_PLATFORM) return;
  var ids = ['instagram', 'facebook', 'whatsapp', 'gmail', 'icloud_mail', 'youtube', 'tiktok', 'twitter', 'linkedin', 'netflix', 'spotify', 'paypal', 'coinbase', 'steam'];
  ids.forEach(function (id) {
    var p = window.AFTERSTATE_PLATFORM(id);
    if (!p) return;
    var a = document.createElement('a');
    a.href = '/platforms';
    a.className = 'strip-item';
    a.title = p.name;
    a.setAttribute('aria-label', p.name);
    a.setAttribute('data-strip', id);
    a.appendChild(window.AFTERSTATE_LOGO(p.id, p.name));
    box.appendChild(a);
  });
})();
