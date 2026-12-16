// Runs in the head of every page, before anything is drawn. It has to be a file of its own:
// the site's security policy (vercel.json) allows no inline scripts, which is why inline versions never ran.
(function () {
  var d = document.documentElement;
  window.AFTERSTATE_BUILD = '7.4';
  try {
    // Font comparison: ?font=old shows the earlier typewriter font, ?font=new goes back.
    var q = location.search, k = 'afterstate_font';
    if (/[?&]font=new\b/.test(q)) sessionStorage.removeItem(k);
    if (/[?&]font=old\b/.test(q)) sessionStorage.setItem(k, 'old');
    if (sessionStorage.getItem(k) === 'old') d.classList.add('font-old');
  } catch (e) {}
  try {
    // Height of the sticky header, so the category list and pills can stick just below it.
    var setNav = function () { var n = document.querySelector('.nav'); if (n) d.style.setProperty('--navh', n.offsetHeight + 'px'); };
    document.addEventListener('DOMContentLoaded', setNav);
    window.addEventListener('resize', setNav);
  } catch (e) {}
  try {
    // Phones: the menu links fold behind one Menu button, so the header stays one short row.
    d.classList.add('navjs');
    var setupMenu = function () {
      var nav = document.querySelector('.nav'), row = nav && nav.querySelector('.ni'), links = row && row.querySelector('.nl');
      if (!links || row.querySelector('.mbtn')) return;
      if (!links.id) links.id = 'main-menu';
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'mbtn'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-controls', links.id);
      b.innerHTML = '<span class="mbars" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr">Menu</span>';
      var close = function () { nav.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); };
      b.addEventListener('click', function () { var o = !nav.classList.contains('open'); nav.classList.toggle('open', o); b.setAttribute('aria-expanded', o ? 'true' : 'false'); });
      row.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a')) close(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('open')) { close(); b.focus(); } });
      window.addEventListener('hashchange', close);
      row.insertBefore(b, links);
    };
    document.addEventListener('DOMContentLoaded', setupMenu);
  } catch (e) {}
  try {
    // Homepage motion. Visitors who asked for less motion get fades only ("calm").
    if (d.hasAttribute('data-motion') && 'IntersectionObserver' in window) {
      d.classList.add('motion');
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) d.classList.add('calm');
      setTimeout(function () { if (!window.__afterstateMotion) d.classList.remove('motion', 'calm'); }, 3000);
    }
  } catch (e) {}
})();
