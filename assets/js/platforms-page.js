// The public platform list: search, categories, and what each platform does.
(function () {
  var all = window.AFTERSTATE_PLATFORMS, cats = window.AFTERSTATE_CATEGORIES;
  var search = document.getElementById('p-search'), tabs = document.getElementById('p-tabs'), list = document.getElementById('p-list');
  var ui = { cat: 'top', q: '' };
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function drawTabs() {
    tabs.innerHTML = '';
    var n = function (id) { return all.filter(function (p) { return p.cat === id; }).length; };
    [['top', 'Most used', window.AFTERSTATE_TOP.length], ['all', 'All', all.length]].concat(cats.map(function (c) { return [c.id, c.label, n(c.id)]; })).forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', class: 'tab', 'data-cat': t[0], 'aria-pressed': ui.cat === t[0] ? 'true' : 'false', 'aria-label': t[1] + ', ' + t[2] + ' platforms', onclick: function () { ui.cat = t[0]; drawTabs(); draw(); } }, [el('span', { text: t[1] }), el('span', { class: 'cnt', text: String(t[2]) })]));
    });
  }
  function item(p) {
    var choices = p.outcomes.map(function (o) { return window.AFTERSTATE_OUTCOME(o).label; }).join(' · ');
    return el('details', { class: 'pd', 'data-platform': p.id }, [
      el('summary', {}, [el('span', { class: 'pname' }, [window.AFTERSTATE_LOGO ? window.AFTERSTATE_LOGO(p.id, p.name) : null, el('span', { text: p.name })]), el('span', { class: 'badge' + (p.checked ? '' : ' muted'), text: p.checked ? 'Rules checked' : 'Not checked yet' })]),
      el('div', { class: 'pdb' }, [
        el('p', { text: p.does }),
        el('p', { class: 'small' }, [el('b', { text: 'You can choose: ' }), choices]),
        p.actNow ? el('p', { class: 'small' }, [el('b', { text: 'Do this now: ' }), p.actNow]) : null,
        p.checked
          ? el('p', { class: 'small', 'data-checked': p.verified }, ['Last checked ' + window.AFTERSTATE_CHECKED_ON(p) + ' on ' + p.source + '. ', p.sourceUrl ? el('a', { href: p.sourceUrl, target: '_blank', rel: 'noopener', text: 'Official page ↗' }) : null])
          : el('p', { class: 'small' }, ['Not checked yet: we have not confirmed this on ' + p.name + '’s own pages. ', p.help ? el('a', { href: p.help, target: '_blank', rel: 'noopener', text: 'Their help page ↗' }) : null])
      ])
    ]);
  }
  function draw() {
    list.innerHTML = '';
    var shown = all.filter(function (p) { return (ui.q || ui.cat === 'all' || (ui.cat === 'top' ? p.top : p.cat === ui.cat)) && window.AFTERSTATE_MATCH(p, ui.q); });
    if (ui.q) list.appendChild(el('p', { class: 'small', text: shown.length ? shown.length + ' found.' : 'Not on the list yet. You can add any account to your plan yourself.' }));
    cats.forEach(function (c) {
      var g = shown.filter(function (p) { return p.cat === c.id; });
      if (!g.length) return;
      list.appendChild(el('h3', { class: 'cath', text: c.label }));
      g.forEach(function (p) { list.appendChild(item(p)); });
    });
  }
  search.addEventListener('input', function () { ui.q = search.value; draw(); });
  drawTabs(); draw();
})();
