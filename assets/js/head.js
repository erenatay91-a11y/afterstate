// Runs in the head of every page, before anything is drawn. It has to be a file of its own:
// the site's security policy (vercel.json) allows no inline scripts, which is why inline versions never ran.
(function () {
  var d = document.documentElement;
  window.AFTERSTATE_BUILD = '6.8';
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
    // Homepage motion. Visitors who asked for less motion get fades only ("calm").
    if (d.hasAttribute('data-motion') && 'IntersectionObserver' in window) {
      d.classList.add('motion');
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) d.classList.add('calm');
      setTimeout(function () { if (!window.__afterstateMotion) d.classList.remove('motion', 'calm'); }, 3000);
    }
  } catch (e) {}
})();
