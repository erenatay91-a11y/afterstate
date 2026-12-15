// The free 30 second check: pick the apps you use, see what happens to each when you die,
// and share a result card. Everything runs in this browser from the platform catalog; nothing is sent anywhere.
(function () {
  var all = window.AFTERSTATE_PLATFORMS || [];
  var top = window.AFTERSTATE_TOP || [];
  var byId = function (id) { return all.filter(function (p) { return p.id === id; })[0]; };
  var picked = [];

  var pickBox = document.getElementById('c-pick');
  var chips = document.getElementById('c-chips');
  var search = document.getElementById('c-search');
  var found = document.getElementById('c-found');
  var count = document.getElementById('c-count');
  var go = document.getElementById('c-go');
  var result = document.getElementById('c-result');

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  // ------------------------------------------------------------ what happens to one app
  // Taken only from the catalog's outcomes. Weight is how hard it is for the family (1 to 3).
  var FATES = {
    lost: { label: 'Lost for good', weight: 3, line: 'Without the device or the recovery phrase, nobody can get it back.' },
    frozen: { label: 'Frozen', weight: 2, line: 'The money waits until your heirs prove the inheritance.' },
    charges: { label: 'Keeps charging', weight: 2, line: 'It bills your card until someone cancels it.' },
    locked: { label: 'Locked away', weight: 2, line: 'Your family may get some of it after a review, often only with court papers.' },
    legacy: { label: 'Opens only if you set it up', weight: 2, line: 'A legacy contact you add today gets in. Without one, it stays shut.' },
    memorial: { label: 'Can become a memorial', weight: 1, line: 'Family can turn it into a memorial. Nobody gets the login.' },
    handover: { label: 'Can be handed over', weight: 1, line: 'It can pass to a successor, if the right person asks.' },
    closed: { label: 'Can only be closed', weight: 1, line: 'Family can ask for it to be closed. Nobody gets in.' },
    limbo: { label: 'Stays online', weight: 1, line: 'There is no process for families. It sits there until it deletes itself.' }
  };
  function fateOf(p) {
    var o = p.outcomes || [];
    var has = function (x) { return o.indexOf(x) >= 0; };
    if (has('wallet')) return 'lost';
    if ((p.cat === 'crypto' || p.cat === 'finance') && has('transfer')) return 'frozen';
    if (has('cancel') && ['streaming', 'music', 'gaming', 'shopping'].indexOf(p.cat) >= 0) return 'charges';
    if (has('legacy')) return 'legacy';
    if (has('data') || has('data_then_close')) return 'locked';
    if (has('memorialize')) return 'memorial';
    if (has('ownership') || has('transfer') || has('transfer_line')) return 'handover';
    if (has('delete') || has('close') || has('deactivate') || has('notify')) return 'closed';
    if (has('cancel')) return 'charges';
    return 'limbo';
  }
  // Kinds of documents the family would gather, for the platform's first choice.
  function docsFor(p) {
    var oid = (p.outcomes || [])[0];
    var o = window.AFTERSTATE_OUTCOME && window.AFTERSTATE_OUTCOME(oid);
    if (!o || o.noLetter) return [];
    return (p.needsBy && p.needsBy[oid]) || o.needs || [];
  }

  function summary(list) {
    var groups = {}, sum = 0, docs = {}, requests = 0;
    list.forEach(function (p) {
      var f = fateOf(p);
      (groups[f] = groups[f] || []).push(p);
      sum += FATES[f].weight;
      var d = docsFor(p);
      if (d.length) requests++;
      d.forEach(function (k) { docs[k] = true; });
    });
    // A chaos score: grows with the number of apps and with how hard each one is.
    var score = Math.max(1, Math.min(99, Math.round(100 * (1 - Math.exp(-sum / 12)))));
    var level = score < 35 ? ['Mostly calm', 'A little paperwork, a lot of guessing.']
      : score < 65 ? ['Messy', 'Your family would spend weeks on forms and passwords nobody has.']
      : ['Total chaos', 'Your apps have a better plan for your death than you do.'];
    return { groups: groups, score: score, level: level, docs: Object.keys(docs).length, requests: requests, checked: list.filter(function (p) { return p.checked; }).length };
  }

  // Lines for the card. The first that fits is shown; "Another line" moves through the rest.
  function headlines(s) {
    var g = s.groups, out = [];
    var first = function (f) { return g[f] && g[f][0].name; };
    if (first('charges')) out.push('My ' + first('charges') + ' will outlive me.');
    if (first('lost')) out.push('My ' + first('lost') + ' is going to the grave with me.');
    if (first('memorial')) out.push('My ' + first('memorial') + ' has a plan. I don’t.');
    if (first('locked')) out.push('My ' + first('locked') + ' will keep my secrets forever.');
    if (first('frozen')) out.push('My heirs will need a court to open my ' + first('frozen') + '.');
    if (first('limbo')) out.push('My ' + first('limbo') + ' will just sit there. Forever.');
    out.push('My apps don’t know I’m mortal.');
    return out;
  }

  // ------------------------------------------------------------ picking
  function toggle(id) {
    var i = picked.indexOf(id);
    if (i >= 0) picked.splice(i, 1); else picked.push(id);
    drawChips(); drawFound();
  }
  function chip(p) {
    var on = picked.indexOf(p.id) >= 0;
    return el('button', { type: 'button', class: 'tab chip', 'data-app': p.id, 'aria-pressed': on ? 'true' : 'false', text: p.name, onclick: function () { toggle(p.id); } });
  }
  function drawChips() {
    chips.innerHTML = '';
    var extra = picked.filter(function (id) { return top.indexOf(id) < 0; });
    top.concat(extra).forEach(function (id) { var p = byId(id); if (p) chips.appendChild(chip(p)); });
    count.textContent = picked.length ? picked.length + (picked.length === 1 ? ' app picked' : ' apps picked') : 'Pick at least one app';
    go.disabled = !picked.length;
  }
  function drawFound() {
    found.innerHTML = '';
    var q = search.value.trim();
    if (!q) return;
    var hits = all.filter(function (p) { return top.indexOf(p.id) < 0 && window.AFTERSTATE_MATCH(p, q); }).slice(0, 12);
    if (!hits.length) {
      var inTop = all.some(function (p) { return top.indexOf(p.id) >= 0 && window.AFTERSTATE_MATCH(p, q); });
      found.appendChild(el('p', { class: 'small', text: inTop ? 'It is already in the list above.' : 'Not in our list yet. You can add any account to a real plan yourself.' }));
      return;
    }
    hits.forEach(function (p) { found.appendChild(chip(p)); });
  }
  search.addEventListener('input', drawFound);

  // ------------------------------------------------------------ result
  var current = { s: null, lines: [], line: 0 };
  function showResult() {
    var list = picked.map(byId).filter(Boolean);
    var s = summary(list);
    current = { s: s, lines: headlines(s), line: 0, list: list };
    result.innerHTML = '';

    var order = ['lost', 'frozen', 'charges', 'locked', 'legacy', 'limbo', 'closed', 'handover', 'memorial'];
    var stats = el('div', { class: 'cstats' });
    order.forEach(function (f) {
      if (!s.groups[f]) return;
      stats.appendChild(el('div', { class: 'cstat', 'data-fate': f }, [el('span', { class: 'cn', text: String(s.groups[f].length) }), el('span', { class: 'cl', text: FATES[f].label })]));
    });

    var rows = el('div', { class: 'plist' });
    order.forEach(function (f) {
      (s.groups[f] || []).forEach(function (p) {
        rows.appendChild(el('div', { class: 'pd crow', 'data-result': p.id }, [
          el('div', { class: 'crh' }, [el('span', { class: 'crn', text: p.name }), el('span', { class: 'badge' + (FATES[f].weight >= 2 ? '' : ' muted'), text: FATES[f].label })]),
          el('div', { class: 'pdb' }, [
            el('p', { text: p.does }),
            p.checked
              ? el('p', { class: 'small', 'data-checked': p.verified }, ['Checked on ' + p.source + ', ' + window.AFTERSTATE_CHECKED_ON(p) + '. ', p.sourceUrl ? el('a', { href: p.sourceUrl, target: '_blank', rel: 'noopener', text: 'Official page ↗' }) : null])
              : el('p', { class: 'small', 'data-unchecked': '' }, ['Not checked yet: this is the general rule for this kind of account, not ' + p.name + '’s own words.'])
          ])
        ]));
      });
    });

    var canvas = el('canvas', { width: '1080', height: '1920', class: 'card-canvas', 'aria-label': 'Your result card' });
    var lineBtn = el('button', { type: 'button', class: 'bl', 'data-next-line': '', text: 'Another line' });
    var dl = el('a', { class: 'bp bs', 'data-download': '', download: 'afterstate-check.png', href: '#', text: 'Download' });
    var share = el('button', { type: 'button', class: 'bo bs', 'data-share': '', text: 'Share' });
    var shareMsg = el('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });

    result.appendChild(el('div', { class: 'grid2 cres' }, [
      el('div', {}, [
        el('p', { class: 'lbl', text: 'Your result' }),
        el('p', { class: 'cscore' }, [el('span', { class: 'big', 'data-score': '', text: String(s.score) }), el('span', { class: 'small', text: ' / 100 chaos score' })]),
        el('h2', { class: 'h2l', 'data-level': '' }, [s.level[0] + '.', el('br'), el('em', { text: s.level[1] })]),
        el('p', { class: 'small', style: 'margin-top:18px', 'data-todo': '' , text: s.requests ? 'Without a plan, your family would send ' + s.requests + (s.requests === 1 ? ' request' : ' separate requests') + ' and gather ' + s.docs + (s.docs === 1 ? ' kind of document' : ' kinds of documents') + ', guessing what you wanted for each one.' : 'There is not even a form your family could send. Your wishes are the only plan these apps will ever have.' }),
        stats,
        el('div', { class: 'hbtn', style: 'margin-top:26px' }, [
          el('a', { class: 'bp', href: '/app/#/signup', 'data-start': '', text: 'Make a plan for these →' }),
          el('button', { type: 'button', class: 'bl', text: 'Change my apps', onclick: function () { result.hidden = true; pickBox.hidden = false; window.scrollTo(0, 0); } })
        ]),
        el('p', { class: 'note', text: s.checked + ' of your ' + list.length + ' answers come from the platform’s own help pages. The rest are marked.' })
      ]),
      el('div', { class: 'cshare' }, [
        canvas,
        el('div', { class: 'hbtn', style: 'margin-top:14px' }, [share, dl, lineBtn]),
        shareMsg
      ])
    ]));
    result.appendChild(el('h3', { class: 'cath', text: 'App by app' }));
    result.appendChild(rows);

    var api = window.AfterstateApi;
    if (api && api.mode === 'demo') Array.prototype.forEach.call(result.querySelectorAll('[data-start]'), function (a) { a.href = '/app/?demo=1#/signup'; });

    function redraw() {
      drawCard(canvas, current).then(function () {
        if (dl.dataset.url) URL.revokeObjectURL(dl.dataset.url);
        toBlob(canvas).then(function (b) { if (b) { var u = URL.createObjectURL(b); dl.href = u; dl.dataset.url = u; } });
      });
    }
    lineBtn.addEventListener('click', function () { current.line = (current.line + 1) % current.lines.length; redraw(); });
    share.addEventListener('click', function () {
      var text = current.lines[current.line] + ' What happens to yours?';
      var url = 'https://afterstate.xyz/check';
      toBlob(canvas).then(function (blob) {
        var file = blob && typeof File === 'function' ? new File([blob], 'afterstate-check.png', { type: 'image/png' }) : null;
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) return navigator.share({ files: [file], text: text + ' ' + url });
        if (navigator.share) return navigator.share({ text: text, url: url });
        if (navigator.clipboard) return navigator.clipboard.writeText(text + ' ' + url).then(function () { shareMsg.className = 'msg ok'; shareMsg.textContent = 'Link copied. Download the card to post it as a story.'; });
        shareMsg.className = 'msg ok'; shareMsg.textContent = 'Download the card and post it with afterstate.xyz/check.';
      }).catch(function (e) { if (!e || e.name !== 'AbortError') { shareMsg.className = 'msg err'; shareMsg.textContent = 'Sharing did not work here. Download the card instead.'; } });
    });

    pickBox.hidden = true;
    result.hidden = false;
    redraw();
    window.scrollTo(0, 0);
    if (result.focus) result.focus({ preventScroll: true });
  }
  go.addEventListener('click', showResult);

  // ------------------------------------------------------------ the 1080 x 1920 card
  function toBlob(canvas) {
    return new Promise(function (res) {
      try { if (!canvas.toBlob) return res(null); canvas.toBlob(function (b) { res(b); }, 'image/png'); } catch (e) { res(null); }
    });
  }
  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all([
      document.fonts.load('italic 400 120px "EB Garamond"'),
      document.fonts.load('400 120px "EB Garamond"'),
      document.fonts.load('500 32px "Inter"')
    ]).catch(function () {});
  }
  function wrap(ctx, text, maxWidth) {
    var words = text.split(' '), lines = [], line = '';
    words.forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxWidth && line) { lines.push(line); line = w; } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }
  function spaced(ctx, text, x, y, spacing) {
    for (var i = 0; i < text.length; i++) { ctx.fillText(text[i], x, y); x += ctx.measureText(text[i]).width + spacing; }
  }
  function drawCard(canvas, cur) {
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return Promise.resolve();
    return fontsReady().then(function () {
      var s = cur.s, W = 1080, H = 1920, X = 96;
      var serif = '"EB Garamond", Georgia, serif', sans = 'Inter, Helvetica, Arial, sans-serif';
      ctx.fillStyle = '#f5f0e8'; ctx.fillRect(0, 0, W, H);
      ctx.textBaseline = 'alphabetic';

      ctx.fillStyle = '#c8401a'; ctx.font = 'italic 400 96px ' + serif; ctx.fillText('Afterstate', X, 290);
      ctx.fillStyle = '#8a8070'; ctx.font = '500 28px ' + sans; spaced(ctx, 'MY AFTERLIFE CHECK', X, 360, 5);
      ctx.fillStyle = '#d4ccbc'; ctx.fillRect(X, 405, W - 2 * X, 2);

      // Headline
      ctx.fillStyle = '#0e0e0e'; ctx.font = '400 120px ' + serif;
      var lines = wrap(ctx, cur.lines[cur.line], W - 2 * X);
      if (lines.length > 3) { ctx.font = '400 96px ' + serif; lines = wrap(ctx, cur.lines[cur.line], W - 2 * X); }
      var size = lines.length > 3 ? 96 : 120, y = 560;
      lines.forEach(function (l) { ctx.fillText(l, X, y); y += size * 1.04; });

      // Score
      y = Math.max(y + 200, 1010);
      ctx.fillStyle = '#c8401a'; ctx.font = 'italic 400 260px ' + serif; ctx.fillText(String(s.score), X - 6, y);
      var sw = ctx.measureText(String(s.score)).width;
      ctx.fillStyle = '#8a8070'; ctx.font = '500 30px ' + sans; spaced(ctx, '/ 100', X + sw + 24, y - 150, 2);
      spaced(ctx, 'CHAOS SCORE', X + sw + 24, y - 100, 4);
      ctx.fillStyle = '#0e0e0e'; ctx.font = 'italic 400 64px ' + serif; ctx.fillText(s.level[0] + '.', X, y + 96);

      // Counts
      y += 200;
      ctx.fillStyle = '#d4ccbc'; ctx.fillRect(X, y - 60, W - 2 * X, 2);
      var order = ['lost', 'frozen', 'charges', 'locked', 'legacy', 'limbo', 'closed', 'handover', 'memorial'];
      var shown = 0, rows = Math.max(1, Math.min(3, Math.floor((H - 372 - y) / 124) + 1));
      order.forEach(function (f) {
        if (!s.groups[f] || shown >= rows) return;
        var names = s.groups[f].map(function (p) { return p.name; });
        ctx.fillStyle = FATES[f].weight >= 2 ? '#c8401a' : '#0e0e0e'; ctx.font = 'italic 400 76px ' + serif;
        ctx.fillText(String(names.length), X, y + 30);
        ctx.fillStyle = '#0e0e0e'; ctx.font = '400 50px ' + serif; ctx.fillText(FATES[f].label.toLowerCase(), X + 96, y + 10);
        ctx.fillStyle = '#8a8070'; ctx.font = '400 28px ' + sans;
        var n = names.slice(0, 3).join(', ') + (names.length > 3 ? ' and ' + (names.length - 3) + ' more' : '');
        ctx.fillText(n.length > 52 ? n.slice(0, 50) + '…' : n, X + 98, y + 52);
        y += 124; shown++;
      });

      // Footer
      ctx.fillStyle = '#0e0e0e'; ctx.fillRect(0, H - 300, W, 300);
      ctx.fillStyle = '#f5f0e8'; ctx.font = '400 46px ' + serif; ctx.fillText('What happens to yours?', X, H - 200);
      ctx.fillStyle = '#dd8b72'; ctx.font = '500 32px ' + sans; ctx.fillText('afterstate.xyz/check', X, H - 146);
    });
  }

  // For tests and for the card preview while editing.
  window.__afterstateCheck = { fateOf: fateOf, summary: summary, headlines: headlines, pick: function (ids) { picked = ids.slice(); drawChips(); }, show: showResult };

  drawChips();
})();
