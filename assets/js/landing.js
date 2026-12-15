(function () {
  var api = window.AfterstateApi;
  var cfg = window.AFTERSTATE_CONFIG || {};
  var platforms = window.AFTERSTATE_PLATFORMS;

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

  // Platform explorer
  var tabs = document.getElementById('platform-tabs');
  var panel = document.getElementById('platform-panel');
  function show(id) {
    var p = window.AFTERSTATE_PLATFORM(id);
    Array.prototype.forEach.call(tabs.children, function (b) { b.setAttribute('aria-pressed', b.dataset.id === id ? 'true' : 'false'); });
    panel.innerHTML = '';
    var choices = p.outcomes.map(function (o) { return o.label; }).join(', or ');
    var forms = p.outcomes.map(function (o) {
      return el('a', { href: o.form, target: '_blank', rel: 'noopener', style: 'color:#c8401a' }, [o.label + ' form ↗']);
    });
    var needs = window.AFTERSTATE_NEEDS(p.id, p.outcomes[p.outcomes.length - 1].id).join('; ');
    panel.appendChild(el('div', { class: 'ph' }, [el('h3', { text: p.name }), el('span', { class: 'badge', text: p.source + ', checked ' + p.verified })]));
    panel.appendChild(el('div', { class: 'flow' }, [
      el('div', { class: 'card' }, [el('span', { class: 'num', text: '01 / You choose' }), el('p', { text: choices + '.' })]),
      el('div', { class: 'card' }, [el('span', { class: 'num', text: '02 / What ' + p.name + ' does' }), el('p', { text: p.does })]),
      el('div', { class: 'card' }, [el('span', { class: 'num', text: '03 / Your family gets' }), el('p', { text: 'Your choice in writing, the documents to gather, a ready request letter and ' + p.name + '’s own form.' })])
    ]));
    var foot = el('div', { class: 'pf' }, [el('span', {}, [el('b', { text: 'They will need: ' }), needs + '.'])]);
    if (p.actNow) foot.appendChild(el('span', {}, [el('b', { text: 'Do this now: ' }), p.actNow]));
    var links = el('span', {}, [el('b', { text: 'Official form: ' })]);
    forms.forEach(function (a, i) { if (i) links.appendChild(document.createTextNode(' · ')); links.appendChild(a); });
    foot.appendChild(links);
    panel.appendChild(foot);
  }
  platforms.forEach(function (p) {
    tabs.appendChild(el('button', { type: 'button', class: 'tab', 'data-id': p.id, 'aria-pressed': 'false', onclick: function () { show(p.id); } }, [p.name]));
  });
  show('instagram');

  // FAQ
  var faq = [
    ['Do you need my passwords?', 'No, never. Platforms do not hand accounts over by password anyway. They have their own processes, and Afterstate prepares your family for each one.'],
    ['Can my family get into my Instagram?', 'No. Instagram gives nobody the login. It can memorialize the profile or remove it, and Afterstate makes sure your choice is known and the request is ready.'],
    ['Do you send the requests for my family?', 'No. Your family sends them through each platform’s own form, with the letter and document list we prepare. Nothing opens before verification.'],
    ['How is a death verified?', 'A trusted contact you named reports it. You get an email first and can cancel. After a waiting period, two separate reviewers check the death record and the contact’s authority. We keep only the decision, not copies of documents.'],
    ['When can I use it?', 'A small invite only pilot starts in 2027, opening to the waitlist in order. Nobody is charged before their invite.'],
    ['What if I change my mind?', 'Change your plan whenever you like, or delete your account and everything in it.']
  ];
  var list = document.getElementById('faq-list');
  faq.forEach(function (q) {
    list.appendChild(el('details', {}, [el('summary', {}, [q[0], el('span', { text: '+' })]), el('p', { class: 'small', text: q[1] })]));
  });

  // Waitlist forms
  Array.prototype.forEach.call(document.querySelectorAll('form[data-waitlist]'), function (form) {
    var msg = form.querySelector('.msg');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var email = form.elements.email.value.trim();
      msg.className = 'msg';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.className = 'msg err'; msg.textContent = 'Please enter a valid email address.'; return; }
      if (!form.elements.consent.checked) { msg.className = 'msg err'; msg.textContent = 'Please tick the box so we may email you.'; return; }
      var btn = form.querySelector('button'); btn.disabled = true;
      try {
        await api.joinWaitlist(email, form.dataset.waitlist);
        msg.className = 'msg ok'; msg.textContent = 'You are on the list. We will email you when your invite is ready.';
        form.reset();
      } catch (err) {
        msg.className = 'msg err'; msg.textContent = err.userMessage || err.message || 'Something went wrong. Please try again.';
      } finally { btn.disabled = false; }
    });
  });

  // Price and the payment switch
  var main = document.getElementById('price-main');
  main.textContent = cfg.foundingPrice || cfg.price || main.textContent;
  if (cfg.foundingPrice) {
    var old = document.getElementById('price-old'); old.hidden = false; old.textContent = cfg.price;
    document.getElementById('price-label').textContent = 'Founding price, first people on the waitlist';
  }
  api.settings().then(function (s) {
    if (s && s.payments_enabled && cfg.checkoutUrl) {
      var cta = document.getElementById('price-cta');
      cta.textContent = 'Get Afterstate →'; cta.href = cfg.checkoutUrl; cta.rel = 'noopener';
      document.getElementById('price-label').textContent = cfg.foundingPrice ? 'Founding price' : 'One time price';
      document.getElementById('price-note').textContent = 'One time payment. See the terms for refunds.';
    }
  }).catch(function () { /* keep the waitlist button */ });

  // Contact link
  if (cfg.contactEmail) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-contact]'), function (a) { a.href = 'mailto:' + cfg.contactEmail; a.hidden = false; });
  }
  // Keep demo mode while moving to the app
  if (api.mode === 'demo') document.querySelector('[data-signin]').href = '/app/?demo=1';
})();
