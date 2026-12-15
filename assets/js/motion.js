// Calm scroll motion for the homepage: things rise in gently as they come into view,
// the illustrations drift a little, and a thin line at the top shows how far you have read.
// The head of the page adds the "motion" class; visitors who asked for less motion also get "calm": fades only.
(function () {
  var root = document.documentElement;
  window.__afterstateMotion = true;
  if (!root.classList.contains('motion')) return;

  // What rises in, and in which groups (items in one group come one after another).
  var groups = [
    '.hero .lbl, .hero .bh, .hero .hs, .hero .bp, .hero .bo, .hero .note',
    '#problem .lbl, #problem .h2l',
    '#problem .pi',
    '#solution .lbl, #solution .h2l',
    '#solution .ft',
    '#solution .fg ~ .small',
    '.dark .lbl, .dark .h2l',
    '.dark .si',
    '#price .lbl, #price .h2l, #price .price',
    '#gift .lbl, #gift .h2l, #gift .hs, #gift .bo',
    '.cta-h, .cta-h ~ .bp, .cta-h ~ .note'
  ];
  var all = [];
  groups.forEach(function (sel) {
    var items = document.querySelectorAll(sel);
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      if (el.hasAttribute('data-reveal')) continue;
      el.setAttribute('data-reveal', '');
      el.style.setProperty('--d', (i * 0.15).toFixed(2) + 's');
      all.push(el);
    }
  });

  function showAll() { all.forEach(function (el) { el.classList.add('in'); }); }

  if (!('IntersectionObserver' in window)) { showAll(); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  all.forEach(function (el) { io.observe(el); });

  // Soft drift for the illustrations and the reading line at the top.
  var calm = root.classList.contains('calm');
  var imgs = calm ? [] : Array.prototype.slice.call(document.querySelectorAll('.fm img'));
  var bar = document.createElement('div');
  bar.className = 'readline';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);

  var ticking = false;
  function frame() {
    ticking = false;
    var vh = window.innerHeight || 1;
    var max = Math.max(1, document.documentElement.scrollHeight - vh);
    bar.style.transform = 'scaleX(' + Math.min(1, Math.max(0, window.scrollY / max)).toFixed(4) + ')';
    var range = window.innerWidth < 700 ? 14 : 28;
    imgs.forEach(function (img) {
      var r = img.parentNode.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh) return;
      var t = ((r.top + r.height / 2) - vh / 2) / vh; // about -1 to 1
      img.style.transform = 'translate3d(0,' + (t * range).toFixed(1) + 'px,0) scale(1.12)';
    });
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  frame();
})();
