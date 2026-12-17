(function () {
  var api = window.AfterstateApi;
  var cfg = window.AFTERSTATE_CONFIG || {};
  var view = document.getElementById('view');
  var nav = document.getElementById('app-nav');
  var alerts = document.getElementById('alerts');
  var state = { user: null, profile: null, admin: false, plan: null, settings: { verification_enabled: false } };

  // ---------------------------------------------------------------- helpers
  function logo(p) { return window.AFTERSTATE_LOGO ? window.AFTERSTATE_LOGO(p.id, p.name) : null; }
  // Names shown to people with capitals, however they were typed. Stored data stays as typed.
  function nm(s) { return window.AFTERSTATE_NAME ? window.AFTERSTATE_NAME(s) : (s || ''); }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked') n.checked = !!v;
      else n.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function field(label, input) { return el('label', { class: 'field' }, [el('span', { text: label }), input]); }
  function msgEl() { return el('p', { class: 'msg', role: 'status', 'aria-live': 'polite' }); }
  function say(m, text, ok) { m.className = 'msg ' + (ok ? 'ok' : 'err'); m.textContent = text; }
  function errText(e) { return (e && (e.userMessage || e.message)) || 'Something went wrong. Please try again.'; }
  function date(s) { return s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  async function busy(btn, fn) { btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } }
  function render(nodes, title) {
    view.innerHTML = '';
    nodes.forEach(function (n) { if (n) view.appendChild(n); });
    if (title) document.title = title + ' | Afterstate';
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function header(lbl, h1, lead) {
    return [el('p', { class: 'lbl', text: lbl }), h1, lead ? el('p', { class: 'lead', text: lead }) : null];
  }
  function h1(a, b) { return el('h1', {}, [a, b ? el('br') : null, b ? el('em', { text: b }) : null]); }
  function go(route) { location.hash = '#/' + route; }

  // ---------------------------------------------------------------- free plan
  // The database decides who has the full plan (my_plan_status). If that answer is missing,
  // nothing is locked here: the database still enforces the limits on its own.
  async function loadPlanStatus() {
    try { state.plan = await api.planStatus(); } catch (e) { state.plan = null; }
    return state.plan;
  }
  function isFree() { return !!(state.plan && state.plan.member === false); }
  function freeLimit() { return (state.plan && state.plan.free_account_limit) || 3; }
  function buyAction(text) {
    var co = window.AfterstateCheckout;
    if (api.mode === 'supabase' && co && co.buyVisible()) {
      var bm = msgEl();
      var b = el('button', { type: 'button', class: 'bp', 'data-buy-upsell': '', text: text || 'Buy Afterstate · $49', onclick: function () {
        bm.textContent = '';
        busy(b, function () { return co.open(state.user).catch(function (e) { say(bm, errText(e)); }); });
      } });
      return el('div', {}, [b, bm]);
    }
    return el('a', { class: 'bp', href: '/pricing', 'data-buy-upsell': '', text: text || 'See the full plan · $49' });
  }
  // A calm note for free plan people, with the one button that unlocks the rest.
  function upsellBox(title, text, key) {
    return el('div', { class: 'box', 'data-upsell': key || '' }, [
      el('h2', { style: 'margin:0', text: title }),
      el('p', { class: 'small', style: 'margin:6px 0 14px', text: text }),
      buyAction()
    ]);
  }
  function keepUntil() {
    var d = state.plan && state.plan.delete_on;
    if (!d) return '';
    if (state.plan.keeps_account && state.plan.keeps_reason === 'buyer') return ' If you do not buy by ' + date(d) + ', we delete this free plan. Your account stays, because it holds the codes you bought.';
    return state.plan.keeps_account
      ? ' If you do not buy by ' + date(d) + ', we delete this free plan. Your account stays, because someone named you as their trusted contact.'
      : ' If you do not buy by ' + date(d) + ', we delete this free plan and your account. We email you twice before that.';
  }
  var FREE_LIMIT_TEXT = function () { return 'The free plan holds up to ' + freeLimit() + ' accounts. Buy Afterstate to add as many as you like.'; };

  // ---------------------------------------------------------------- nav and alerts
  function drawNav(route) {
    nav.innerHTML = '';
    if (!state.user) return;
    var items = [['home', 'Overview'], ['plan', 'Plan'], ['checkin', 'Check ins'], ['contacts', 'Contacts'], ['message', 'Messages'], ['preview', 'Preview'], ['trusted', 'Trusted by']];
    if (state.admin) items.push(['admin', 'Review']);
    items.push(['account', 'Account']);
    items.forEach(function (i) {
      nav.appendChild(el('a', { href: '#/' + i[0], text: i[1], 'aria-current': route === i[0] ? 'page' : null }));
    });
    nav.appendChild(el('a', { href: '#/logout', class: 'nl-out', 'data-signout': '', text: 'Log out' }));
  }

  // Log out from the header, the Account page or a public page (/app/#/logout). Lands on the sign in form.
  async function logOut() {
    state.user = null; state.profile = null; state.admin = false; state.plan = null; // set first, so the sign out event does not redraw over this
    history.replaceState(null, '', location.pathname + location.search);
    try { await api.signOut(); } catch (e) { /* the session is gone from this browser either way */ }
    nav.innerHTML = ''; alerts.innerHTML = '';
    signInView(null, 'You are logged out on this device. Sign in again any time.');
    drawDemo();
  }
  async function drawAlerts() {
    alerts.innerHTML = '';
    if (!state.user) return;
    var pr = state.profile || {};
    if (pr.contacts_alerted_at || pr.ok_confirmed_by) {
      alerts.appendChild(el('div', { class: 'alert soft', role: 'status' }, [el('div', { class: 'wrap' }, [
        el('span', { text: pr.contacts_alerted_at
          ? 'Welcome back. We had asked your trusted contacts to check on you, because you did not answer our check ins. Signing in stopped that. You may want to tell them you are fine.'
          : pr.ok_confirmed_by + ' told us you are OK after you missed our check ins. Signing in keeps it that way.' })
      ])]));
    }
    var reqs = (await api.requestsAboutMe()).filter(function (r) { return r.status === 'pending'; });
    reqs.forEach(function (r) {
      var b = el('button', { type: 'button', text: 'I am alive, cancel it', onclick: function () {
        busy(b, async function () { await api.cancelRelease(r.id); await drawAlerts(); });
      } });
      alerts.appendChild(el('div', { class: 'alert', role: 'alert' }, [el('div', { class: 'wrap' }, [
        el('span', { text: 'On ' + date(r.created_at) + ' a trusted contact reported your death. Nothing has been shared. If this is wrong, cancel it now.' }), b
      ])]));
    });
  }

  // ---------------------------------------------------------------- sign in, sign up, forgot password
  var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  function passwordInput(autocomplete) {
    return el('input', { type: 'password', name: 'password', autocomplete: autocomplete, minlength: '8', required: true });
  }
  function switchLink(text, mode, next, note) {
    return el('button', { type: 'button', class: 'linkbtn', text: text, 'data-mode': mode, onclick: function () { signInView(next, note, mode); } });
  }
  function signInView(next, note, mode) {
    mode = mode || 'signin';
    var email = el('input', { type: 'email', name: 'email', autocomplete: 'email', placeholder: 'you@email.com', required: true });
    var pass = mode === 'signin' ? passwordInput('current-password') : mode === 'signup' ? passwordInput('new-password') : null;
    var m = msgEl();
    var labels = { signin: 'Sign in →', signup: 'Create account →', forgot: 'Email me a reset link →', link: 'Email me a sign in link →' };
    var btn = el('button', { type: 'submit', class: 'bp', text: labels[mode] });
    var form = el('form', { class: 'form auth', 'data-auth': mode, novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      var addr = email.value.trim().toLowerCase();
      if (!EMAIL_RE.test(addr)) return say(m, 'Please enter a valid email address.');
      if (pass && mode === 'signup' && pass.value.length < 8) return say(m, 'Please choose a password of at least 8 characters.');
      if (pass && !pass.value) return say(m, 'Please enter your password.');
      busy(btn, async function () {
        try {
          if (mode === 'signin') {
            await api.signInWithPassword(addr, pass.value);
            if (next) { location.hash = '#' + next; }
            await boot();
            return;
          }
          if (mode === 'signup') {
            var r = await api.signUp(addr, pass.value, next);
            if (r && r.confirm) say(m, 'Almost there. We sent a link to ' + addr + '. Click it to confirm your email, then you are signed in.', true);
            else await boot();
          } else if (mode === 'forgot') {
            await api.sendPasswordReset(addr);
            say(m, 'If there is an account for ' + addr + ', a reset link is on its way. It works once.', true);
          } else {
            await api.sendMagicLink(addr, next);
            say(m, 'Check your inbox. The link signs you in on this device and works once.', true);
          }
          if (api.mode === 'demo') drawDemo();
        } catch (err) { say(m, errText(err)); }
      });
    } }, [
      field('Email', email),
      pass ? field(mode === 'signup' ? 'Choose a password (8 characters or more)' : 'Password', pass) : null,
      btn, m
    ]);
    var titles = {
      signin: ['Sign in', h1('Your plan,', 'in one place.'), note || 'Sign in with your email and password. You stay signed in on this device until you sign out.'],
      signup: ['Create account', h1('Start your plan,', 'it takes minutes.'), note || 'Create an account with your email and a password. We send one email to confirm it is yours. You start on the free plan: up to 3 accounts, no check ins or trusted contacts. If you do not buy within 30 days, we delete the free plan and your account, and we email you twice before that.'],
      forgot: ['Reset password', h1('Forgot your', 'password?'), 'We email you a link. It opens a page where you choose a new password.'],
      link: ['Sign in by email', h1('No password', 'at hand?'), 'We email you a link that signs you in on this device.']
    };
    var t = titles[mode];
    var links = el('div', { class: 'authlinks' }, mode === 'signin' ? [
      switchLink('New here? Create an account', 'signup', next, note),
      switchLink('Forgot your password, or never set one?', 'forgot', next, note),
      switchLink('Email me a sign in link instead', 'link', next, note)
    ] : mode === 'signup' ? [
      switchLink('Already have an account? Sign in', 'signin', next, note),
      switchLink('Forgot your password, or never set one?', 'forgot', next, note)
    ] : [
      switchLink('Back to sign in', 'signin', next, note)
    ]);
    render(header(t[0], t[1], t[2]).concat([form, links,
      el('p', { class: 'note', text: 'During the pilot, plans are kept in the EU. You can delete your account and everything in it at any time.' })]), t[0]);
  }

  // Reached from the reset email (signed in for this one purpose), or from Account.
  function setPasswordView(fromReset) {
    var pass = passwordInput('new-password');
    var m = msgEl();
    var btn = el('button', { type: 'submit', class: 'bp', text: 'Save new password →' });
    var form = el('form', { class: 'form auth', 'data-auth': 'set-password', novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      if (pass.value.length < 8) return say(m, 'Please choose a password of at least 8 characters.');
      busy(btn, async function () {
        try {
          await api.setPassword(pass.value);
          pass.value = '';
          say(m, 'Saved. Use this password next time you sign in.', true);
        } catch (err) { say(m, errText(err)); }
      });
    } }, [field('New password (8 characters or more)', pass), btn, m]);
    return render(header('Password', h1(fromReset ? 'Choose a' : 'Set your', 'new password.'),
      fromReset ? 'You are signed in from the reset link. Pick a new password to finish.' : 'Signed in as ' + state.user.email + '.').concat([form,
      el('a', { class: 'bl', href: '#/plan', text: 'Go to my plan' })]), 'Password');
  }

  // Where a platform's rules come from, and when they were last read.
  function sourceLine(p) {
    if (p.custom) return null;
    if (p.checked) return el('p', { class: 'mono src', 'data-checked': p.verified }, ['Last checked ' + window.AFTERSTATE_CHECKED_ON(p) + ' on ' + p.source + ' · ',
      p.sourceUrl ? el('a', { href: p.sourceUrl, target: '_blank', rel: 'noopener', text: 'Official page ↗' }) : null]);
    return el('p', { class: 'mono src' }, ['Not checked yet on ' + p.name + '’s own pages. ',
      p.help ? el('a', { href: p.help, target: '_blank', rel: 'noopener', text: 'Their help page ↗' }) : null]);
  }

  // ---------------------------------------------------------------- owner: overview (the first page after sign in)
  // A calm summary of the plan: how complete it is, which accounts are ready, who is trusted, the next check in.
  // It only reads. Every change happens on the page each tile links to.
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, kids) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  // Progress ring: share is 0 to 1.
  function ring(share, size) {
    var r = 44, c = 2 * Math.PI * r;
    return svg('svg', { class: 'ring', viewBox: '0 0 100 100', width: size, height: size, 'aria-hidden': 'true' }, [
      svg('circle', { class: 'ring-bg', cx: 50, cy: 50, r: r }),
      svg('circle', { class: 'ring-fg', cx: 50, cy: 50, r: r, 'stroke-dasharray': c.toFixed(2), 'stroke-dashoffset': (c * (1 - Math.max(0, Math.min(1, share)))).toFixed(2), transform: 'rotate(-90 50 50)' })
    ]);
  }
  function initial(s) { return (s || '?').trim().charAt(0).toUpperCase() || '?'; }

  async function homeView() {
    var co = window.AfterstateCheckout;
    var got = await Promise.all([
      api.plan().catch(function () { return []; }),
      api.contacts().catch(function () { return []; }),
      api.profile(),
      api.message().catch(function () { return null; }),
      co && api.mode === 'supabase' ? api.purchases(co.environment).catch(function () { return []; }) : Promise.resolve([]),
      api.personalMessages ? api.personalMessages().catch(function () { return []; }) : Promise.resolve([])
    ]);
    var items = got[0], contacts = got[1], bought = got[4];
    state.profile = got[2] || state.profile;
    var p = state.profile || {};
    var name = (p.full_name || '').trim();
    var first = name.split(/\s+/)[0];
    var accepted = contacts.filter(function (c) { return c.status === 'accepted'; });
    var invited = contacts.filter(function (c) { return c.status === 'invited'; });
    var hasMessage = !!(got[3] && (got[3].body || '').trim());
    var wroteFor = contacts.filter(function (c) { return (got[5] || []).some(function (r) { return r.contact_id === c.id && (r.body || '').trim(); }); });
    var forNames = wroteFor.map(function (c) { return nm(c.name).split(/\s+/)[0]; });
    var msgHint = forNames.length
      ? 'Written for ' + (forNames.length > 1 ? forNames.slice(0, -1).join(', ') + ' and ' + forNames[forNames.length - 1] : forNames[0]) + '. Each reads only their own, after verification.'
      : hasMessage ? 'Written for everyone. Only read after verification.'
      : accepted.length || invited.length ? 'Optional. A few words of their own for ' + nm((accepted[0] || invited[0]).name).split(/\s+/)[0] + (accepted.length + invited.length > 1 ? ' and the others.' : '.')
      : 'Optional. A few words for each person you trust.';
    var per = p.checkin_days || 60;
    var last = p.last_checkin_at ? Date.parse(p.last_checkin_at) : null;
    var next = last ? last + per * DAY : null;
    var left = next ? daysFromNow(next) : null;
    var due = left !== null && left <= 0;
    var ready = items.filter(function (i) { return (i.account_hint || '').trim(); }).length;

    // What makes a plan complete, in the order people usually do it.
    var steps = [
      { key: 'name', done: !!name, label: 'Your full name', hint: name ? name : 'The letters use your legal name.', href: '#/account', go: 'Add your name' },
      { key: 'plan', done: items.length > 0, label: 'Wishes for your accounts', hint: items.length ? items.length + (items.length === 1 ? ' account' : ' accounts') + ' with a wish' : 'Pick your accounts and what should happen to each.', href: '#/plan', go: 'Choose your accounts' },
      { key: 'contact', done: accepted.length > 0, half: invited.length > 0, label: 'A trusted contact who accepted', hint: accepted.length ? accepted.map(function (c) { return c.name; }).join(', ') : invited.length ? 'Waiting for ' + invited.map(function (c) { return c.name; }).join(', ') + ' to accept.' : 'Someone we ask if you go quiet.', href: '#/contacts', go: invited.length ? 'See your invitations' : 'Add a trusted contact' },
      { key: 'checkin', done: !!next && !due, label: 'Check ins on track', hint: next ? (due ? 'Your answer is due.' : 'Next question on ' + date(next) + '.') : 'Choose how often we ask.', href: '#/checkin', go: due ? 'Answer now' : 'Set your check ins' },
      { key: 'message', done: hasMessage || wroteFor.length > 0, optional: true, label: 'Final messages', hint: msgHint, href: '#/message', go: 'Write your last words' }
    ];
    var score = steps.reduce(function (s, x) { return s + (x.done ? 1 : x.half ? 0.5 : 0); }, 0);
    var share = score / steps.length;
    var doneN = steps.filter(function (x) { return x.done; }).length;
    var nextStep = steps.filter(function (x) { return !x.done; })[0];

    var nodes = header('Overview', first ? h1('Good to see you,', first + '.') : h1('Your plan,', 'at a glance.'), 'Where your plan stands today. Open any part to change it.');

    // 1. How complete the plan is, and the one next step.
    nodes.push(el('section', { class: 'dash-hero', 'data-dash-progress': String(Math.round(share * 100)) }, [
      el('div', { class: 'dash-score' }, [
        el('div', { class: 'ring-wrap' }, [ring(share, 148), el('span', { class: 'ring-num' }, [String(Math.round(share * 100)), el('small', { text: '%' })])]),
        el('div', { class: 'dash-score-t' }, [
          el('span', { class: 'num', text: 'Your plan' }),
          el('p', { class: 'dash-big' }, doneN === steps.length ? ['Everything ', el('em', { text: 'is in place.' })] : [doneN + ' of ' + steps.length + ' ', el('em', { text: 'in place.' })]),
          nextStep ? el('a', { class: 'bp', href: nextStep.href, 'data-dash-next': nextStep.key, text: nextStep.go + ' →' }) : el('a', { class: 'bl', href: '#/preview', text: 'Preview what your contacts see' })
        ])
      ]),
      el('ol', { class: 'dash-steps' }, steps.map(function (x) {
        return el('li', { class: x.done ? 'done' : x.half ? 'half' : '', 'data-dash-step': x.key }, [
          el('a', { href: x.href }, [
            el('span', { class: 'dash-tick', 'aria-hidden': 'true' }),
            el('span', { class: 'dash-step-t' }, [el('b', { text: x.label + (x.optional ? ' (optional)' : '') }), el('span', { class: 'small', text: x.hint })]),
            el('span', { class: 'sr', text: x.done ? ', done' : ', not done yet' })
          ])
        ]);
      }))
    ]));

    // 2. Four tiles: accounts, contacts, check in, membership.
    var logos = el('span', { class: 'dash-logos', 'aria-hidden': 'true' }, items.slice(0, 6).map(function (i) {
      var pl = window.AFTERSTATE_PLATFORM(i.platform_id, i.custom_name); return pl ? logo(pl) : null;
    }));
    if (items.length > 6) logos.appendChild(el('span', { class: 'dash-more', text: '+' + (items.length - 6) }));
    var people = el('span', { class: 'dash-people', 'aria-hidden': 'true' }, contacts.filter(function (c) { return c.status === 'accepted' || c.status === 'invited'; }).slice(0, 5).map(function (c) {
      return el('span', { class: 'dash-av' + (c.status === 'accepted' ? ' ok' : ''), title: c.name, text: initial(c.name) });
    }));
    var elapsed = next ? Math.max(0, Math.min(1, 1 - left / per)) : 0;
    var since = bought && bought.length ? bought[bought.length - 1].occurred_at
      : state.plan && state.plan.member && (state.plan.via === 'gift' || state.plan.via === 'family') ? state.plan.purchased_at : null;
    var member = !!since;
    nodes.push(el('div', { class: 'dash-tiles' }, [
      el('a', { class: 'tile', href: '#/plan', 'data-tile': 'accounts' }, [
        el('span', { class: 'num', text: 'Accounts' }),
        el('b', { class: 'tile-big', text: String(items.length) }),
        el('span', { class: 'small', text: items.length ? ready + ' of ' + items.length + ' name the exact account' : 'None in your plan yet' }),
        items.length ? logos : null
      ]),
      el('a', { class: 'tile', href: '#/contacts', 'data-tile': 'contacts' }, [
        el('span', { class: 'num', text: 'Trusted contacts' }),
        el('b', { class: 'tile-big', text: String(accepted.length) }),
        el('span', { class: 'small', text: 'accepted' + (invited.length ? ', ' + invited.length + ' waiting' : '') }),
        contacts.length ? people : null
      ]),
      el('a', { class: 'tile' + (due ? ' due' : ''), href: '#/checkin', 'data-tile': 'checkin' }, [
        el('span', { class: 'num', text: 'Next check in' }),
        el('b', { class: 'tile-big', text: next ? (due ? 'Due' : left === 1 ? '1 day' : left + ' days') : 'Not set' }),
        el('span', { class: 'small', text: next ? (due ? 'We asked on ' + date(next) : date(next) + ' · every ' + per + ' days') : 'Choose how often we ask' }),
        next ? el('span', { class: 'bar', role: 'img', 'aria-label': Math.round(elapsed * 100) + '% of the time to the next check in has passed' }, [el('i', { style: 'width:' + Math.round(elapsed * 100) + '%' })]) : null
      ]),
      el('a', { class: 'tile', href: '#/account', 'data-tile': 'membership' }, [
        el('span', { class: 'num', text: 'Membership' }),
        el('b', { class: 'tile-big', text: member ? 'Founding' : 'Not yet' }),
        el('span', { class: 'small', text: member ? 'member since ' + date(since) : 'See it on your account' })
      ])
    ]));

    // 3. The accounts themselves, each with its wish and whether it names the exact account.
    if (items.length) {
      var grid = el('div', { class: 'dash-accts' });
      items.forEach(function (i) {
        var pl = window.AFTERSTATE_PLATFORM(i.platform_id, i.custom_name);
        if (!pl) return;
        var o = window.AFTERSTATE_OUTCOME(window.AFTERSTATE_OUTCOME_FOR(pl, i.outcome)) || {};
        var named = !!(i.account_hint || '').trim();
        grid.appendChild(el('a', { class: 'acard', href: '#/plan', 'data-acard': pl.id }, [
          el('span', { class: 'pname' }, [logo(pl), el('b', { text: pl.name })]),
          el('span', { class: 'acard-o', text: o.label || '' }),
          el('span', { class: 'status ' + (named ? 'ok' : ''), text: named ? 'Ready' : 'Add which account' })
        ]));
      });
      nodes.push(el('section', { class: 'dash-sec' }, [
        el('div', { class: 'row between' }, [el('h2', { text: 'Your accounts' }), el('a', { class: 'bl', href: '#/plan', text: 'Open the plan' })]),
        el('p', { class: 'small', text: 'Naming the exact account, such as the email or username, helps your family find it.' }),
        grid
      ]));
    }
    render(nodes, 'Overview');
  }

  // ---------------------------------------------------------------- owner: first time setup
  // Three short steps so a new member is not dropped into 157 platforms: main accounts, one trusted contact, check ins.
  // Everything it saves can be changed later on the Plan, Contacts and Check ins pages.
  var SETUP_PICKS = ['instagram', 'facebook', 'whatsapp', 'gmail', 'apple', 'google_drive', 'youtube', 'netflix',
    'spotify', 'tiktok', 'twitter', 'linkedin', 'amazon', 'paypal', 'bank', 'outlook'];
  // The work a family faces for one account with no plan: find the right form, gather each document,
  // and write the request. Built from the same platform rules the handover uses, nothing invented.
  function familyTasks(id) {
    var p = window.AFTERSTATE_PLATFORM(id);
    if (!p) return [];
    var oid = p.outcomes[0];
    var o = window.AFTERSTATE_OUTCOME(oid) || {};
    if (o.noLetter) return oid === 'wallet' ? ['Find the wallet or device, with no idea where it is'] : [];
    var short = function (d) { var t = String(d).split(/[:(.]/)[0].replace(/[\s,]+$/, '').trim(); return t.charAt(0).toLowerCase() + t.slice(1); };
    var tasks = [window.AFTERSTATE_FORM(p, oid) ? 'Find ' + p.name + '’s own form for a member who has died' : 'Find out who to write to at ' + p.name];
    window.AFTERSTATE_NEEDS(p.id, oid).forEach(function (d) { tasks.push('Gather ' + short(d)); });
    tasks.push('Write and send a request to ' + o.request);
    return tasks;
  }
  function familyCount(ids) { return ids.reduce(function (n, id) { return n + familyTasks(id).length; }, 0); }
  function setupKey() { return 'afterstate_setup_' + (state.user && state.user.id); }
  function setupDone() { try { return localStorage.getItem(setupKey()) === 'done'; } catch (e) { return true; } }
  function markSetupDone() { try { localStorage.setItem(setupKey(), 'done'); } catch (e) { /* private mode */ } }

  async function setupView() {
    var s = setupView.s || (setupView.s = { step: 1, picks: {}, contact: null });
    var contacts = await api.contacts();
    await loadPlanStatus();
    var steps = ['Your main accounts', 'Someone you trust', 'Check ins'];
    var progress = el('ol', { class: 'steps', 'aria-label': 'Setup steps' }, steps.map(function (t, i) {
      return el('li', { class: i + 1 === s.step ? 'now' : i + 1 < s.step ? 'done' : '', text: (i + 1) + '. ' + t });
    }));
    var skip = el('button', { type: 'button', class: 'linkbtn', 'data-setup-skip': '', text: 'Skip setup, show me everything', onclick: function () { markSetupDone(); setupView.s = null; go('plan'); } });
    var m = msgEl();
    var nodes = header('Setup', h1('Three minutes', 'to a first plan.'), 'Three short steps. You can change everything later, and add any other account from the full list.');
    nodes.push(progress);

    if (s.step === 1 && s.reveal) {
      var ids = SETUP_PICKS.filter(function (id) { return s.picks[id]; });
      var total = familyCount(ids);
      var proofs = ids.filter(function (id) { return familyTasks(id).some(function (t) { return /^Gather proof of death/.test(t); }); }).length;
      var list = el('ol', { class: 'fam-list' });
      ids.forEach(function (id, i) {
        var p = window.AFTERSTATE_PLATFORM(id);
        var tasks = familyTasks(id);
        if (!tasks.length) return;
        list.appendChild(el('li', { class: 'fam-acc', 'data-fam': id, style: '--i:' + i }, [
          el('div', { class: 'fam-head' }, [logo(p), el('span', { class: 'fam-name', text: p.name }), el('span', { class: 'fam-n', text: tasks.length + (tasks.length === 1 ? ' task' : ' tasks') })]),
          el('ul', { class: 'fam-tasks' }, tasks.map(function (t) { return el('li', { text: t }); }))
        ]));
      });
      var make = el('button', { type: 'button', class: 'bp', 'data-setup-reveal-next': '', text: 'Make my plan →', onclick: function () { s.reveal = false; s.step = 2; setupView(); } });
      nodes.push(el('section', { class: 'fam', 'data-setup-reveal': String(total) }, [
        el('p', { class: 'lbl', text: 'Without a plan' }),
        el('h2', { class: 'fam-big' }, ['Your family would face ', el('em', { text: total + (total === 1 ? ' task.' : ' tasks.') })]),
        el('p', { class: 'fam-sub', text: 'That is for ' + ids.length + (ids.length === 1 ? ' account' : ' accounts') + '. Each company has its own form, its own documents and its own rules, and nobody gets your password.' +
          (proofs > 1 ? ' The same proof of death goes to ' + proofs + ' different companies, one by one.' : '') }),
        list,
        el('div', { class: 'fam-turn' }, [
          el('p', { class: 'fam-turn-t' }, ['With your plan, ', el('em', { text: 'it is all ready for them.' })]),
          el('p', { class: 'small', text: 'Your wish for each account, the link to each form, the list of documents and a letter already written. They do not have to guess what you wanted.' }),
          el('div', { class: 'row', style: 'margin-top:16px' }, [
            el('button', { type: 'button', class: 'bl', text: '← Change accounts', onclick: function () { s.reveal = false; setupView(); } }),
            make
          ])
        ])
      ]));
    } else if (s.step === 1) {
      var grid = el('div', { class: 'picks', role: 'group', 'aria-label': 'Your main accounts' });
      SETUP_PICKS.forEach(function (id) {
        var p = window.AFTERSTATE_PLATFORM(id);
        var cb = el('input', { type: 'checkbox', value: id, checked: !!s.picks[id] });
        cb.addEventListener('change', function () {
          if (cb.checked && isFree() && Object.keys(s.picks).length >= freeLimit()) { cb.checked = false; return say(m, FREE_LIMIT_TEXT()); }
          if (cb.checked) s.picks[id] = true; else delete s.picks[id];
          drawCount();
        });
        grid.appendChild(el('label', { class: 'pick', 'data-pick': id }, [cb, logo(p), el('span', { text: p.name })]));
      });
      var tally = el('p', { class: 'fam-tally', 'data-setup-count': '', 'aria-live': 'polite' });
      var drawCount = function () {
        var ids = Object.keys(s.picks), n = familyCount(ids);
        tally.textContent = '';
        if (!ids.length) { tally.appendChild(document.createTextNode('Tick the ones you use. We will show you what each one would ask of your family.')); return; }
        tally.appendChild(el('strong', { text: n + (n === 1 ? ' task' : ' tasks') }));
        tally.appendChild(document.createTextNode(' your family would face for ' + ids.length + (ids.length === 1 ? ' account' : ' accounts') + ', without a plan.'));
      };
      drawCount();
      var next = el('button', { type: 'button', class: 'bp', 'data-setup-next': '', text: 'Next →', onclick: function () {
        if (!Object.keys(s.picks).length) return say(m, 'Tick at least one account, or skip setup.');
        s.reveal = true; setupView();
      } });
      nodes.push(el('div', { class: 'box' }, [
        el('h2', { text: 'Which of these do you use?' }),
        el('p', { class: 'small', text: 'Each one gets the choice most people make, which you can change later. Never type a password anywhere in Afterstate.' }),
        isFree() ? el('p', { class: 'tip', 'data-free-note': '', text: 'You are on the free plan, so you can pick up to ' + freeLimit() + ' accounts.' }) : null,
        grid, tally, el('div', { class: 'row', style: 'margin-top:16px' }, [next]), m
      ]));
    } else if (s.step === 2 && isFree()) {
      s.contact = null;
      nodes.push(el('div', { class: 'box', 'data-setup-free-contact': '' }, [
        el('h2', { text: 'Someone you trust' }),
        el('p', { class: 'small', text: 'A trusted contact is the person who carries out your plan. Inviting one, the check ins and handing your plan over to them come with the full plan. On the free plan you can still write down your wishes, so they are ready when you buy.' }),
        el('div', { class: 'row', style: 'margin-top:12px' }, [buyAction()]),
        el('div', { class: 'row', style: 'margin-top:16px' }, [
          el('button', { type: 'button', class: 'bl', text: '← Back', onclick: function () { s.step = 1; setupView(); } }),
          el('button', { type: 'button', class: 'bl', 'data-setup-later': '', text: 'Next →', onclick: function () { s.step = 3; setupView(); } })
        ]), m
      ]));
    } else if (s.step === 2) {
      var hasContact = contacts.length > 0;
      var full = el('input', { type: 'text', maxlength: '120', value: state.profile.full_name || '', autocomplete: 'name' });
      var name = el('input', { type: 'text', maxlength: '120' });
      var email = el('input', { type: 'email', maxlength: '254', autocomplete: 'off' });
      var rel = el('input', { type: 'text', maxlength: '60', placeholder: 'e.g. Sister' });
      var back = el('button', { type: 'button', class: 'bl', text: '← Back', onclick: function () { s.step = 1; setupView(); } });
      var later = el('button', { type: 'button', class: 'bl', 'data-setup-later': '', text: hasContact ? 'Next →' : 'Do this later', onclick: function () { s.contact = null; s.step = 3; setupView(); } });
      var next2 = el('button', { type: 'submit', class: 'bp', 'data-setup-next': '', text: 'Next →' });
      nodes.push(el('form', { class: 'box', novalidate: true, onsubmit: function (e) {
        e.preventDefault();
        if (!full.value.trim()) return say(m, 'Please enter your full name. Your contact and the platforms need it.');
        if (!name.value.trim()) return say(m, 'Please enter their name.');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) return say(m, 'Please enter a valid email address.');
        s.fullName = full.value.trim();
        s.contact = { name: name.value.trim(), email: email.value.trim().toLowerCase(), relationship: rel.value.trim() };
        s.step = 3; setupView();
      } }, [
        el('h2', { text: hasContact ? 'You already have a trusted contact' : 'Who should we ask if you go quiet?' }),
        el('p', { class: 'small', text: 'A trusted contact sees nothing of your plan now. If you stop answering our check ins, we ask them whether you are OK. If you die, they report it, and after a careful check they get your wishes and everything prepared for them. We email them once to explain this.' }),
        hasContact ? el('p', { class: 'small', text: 'You named ' + contacts.map(function (c) { return c.name; }).join(', ') + '. You can add more on the Contacts page.' }) : null,
        hasContact ? null : field('Your full name', full),
        hasContact ? null : field('Their name', name),
        hasContact ? null : field('Their email', email),
        hasContact ? null : field('Relationship (optional)', rel),
        el('div', { class: 'row', style: 'margin-top:16px' }, [back, hasContact ? null : next2, later]), m
      ]));
    } else {
      var per = el('select', { 'aria-label': 'How often' });
      [[30, 'Every 30 days'], [60, 'Every 60 days'], [90, 'Every 90 days'], [180, 'Every 180 days']].forEach(function (o) {
        per.appendChild(el('option', { value: String(o[0]), text: o[1], selected: (state.profile.checkin_days || 60) === o[0] }));
      });
      var gr = el('select', { 'aria-label': 'How long to wait' });
      [[7, '7 days'], [14, '14 days'], [30, '30 days']].forEach(function (o) {
        gr.appendChild(el('option', { value: String(o[0]), text: o[1], selected: (state.profile.grace_days || 14) === o[0] }));
      });
      var back3 = el('button', { type: 'button', class: 'bl', text: '← Back', onclick: function () { s.step = 2; setupView(); } });
      var finish = el('button', { type: 'submit', class: 'bp', 'data-setup-finish': '', text: 'Finish setup' });
      var picked = Object.keys(s.picks);
      if (isFree()) { picked = picked.slice(0, freeLimit()); s.contact = null; }
      nodes.push(el('form', { class: 'box', onsubmit: function (e) {
        e.preventDefault();
        busy(finish, async function () {
          try {
            if (s.fullName && s.fullName !== state.profile.full_name) { await api.saveName(s.fullName); state.profile.full_name = s.fullName; }
            var have = {}; (await api.plan()).forEach(function (i) { have[i.platform_id] = true; });
            for (var i = 0; i < picked.length; i++) {
              var p = window.AFTERSTATE_PLATFORM(picked[i]);
              if (!have[p.id]) await api.savePlanItem({ platform_id: p.id, outcome: p.outcomes[0], account_hint: '', note: '' });
            }
            await api.saveCheckinSettings(Number(per.value), Number(gr.value));
            state.profile.checkin_days = Number(per.value); state.profile.grace_days = Number(gr.value);
            var mailNote = '';
            if (s.contact) {
              var r = await api.addContact(s.contact);
              if (r.mail && r.mail.sent === false) mailNote = ' Your contact is saved, but the email did not go out: ' + (r.mail.reason || 'try again later') + '. You can resend it on the Contacts page.';
            }
            markSetupDone(); setupView.s = null;
            planView.ui = { cat: 'mine', q: '' };
            setupView.done = 'Your first plan is ready: ' + picked.length + (picked.length === 1 ? ' account' : ' accounts') + ' with the usual choice. Open each one to check it or change it.' + mailNote;
            go('plan');
          } catch (err) { say(m, errText(err)); }
        });
      } }, [
        el('h2', { text: 'How often should we check on you?' }),
        el('p', { class: 'small', text: 'We email you a one click “I’m still here” question. If you do not answer in time, we ask your trusted contacts whether you are OK. Silence alone never opens your plan.' }),
        field('Ask me', per), field('Then wait before asking my contacts', gr),
        isFree() ? el('p', { class: 'tip', text: 'Check ins start once you buy Afterstate. Until then we do not email you.' }) : null,
        el('p', { class: 'small', text: 'You picked ' + picked.length + (picked.length === 1 ? ' account' : ' accounts') + (s.contact ? ' and ' + s.contact.name + ' as your trusted contact.' : '.') }),
        el('div', { class: 'row', style: 'margin-top:16px' }, [back3, finish]), m
      ]));
    }
    nodes.push(el('div', { class: 'row', style: 'margin-top:8px' }, [skip]));
    render(nodes, 'Setup');
  }

  // ---------------------------------------------------------------- owner: plan
  async function planView() {
    var items = await api.plan();
    var byId = {}; items.forEach(function (i) { byId[i.platform_id === 'google' ? 'gmail' : i.platform_id] = i; });
    var CATS = window.AFTERSTATE_CATEGORIES;
    var all = window.AFTERSTATE_PLATFORMS;
    var ui = planView.ui || (planView.ui = { cat: items.length ? 'mine' : 'top', q: '' });
    var nodes = header('Your plan', h1('One wish', 'for each account.'), 'Find your accounts by category or search, and choose what should happen to each. Only choices the platform supports are offered. Never write a password here.');
    if (setupView.done) { nodes.push(el('p', { class: 'msg ok', 'data-setup-done': '', text: setupView.done })); setupView.done = null; }
    if (!state.profile.full_name) nodes.push(nameBox());
    await loadPlanStatus();
    var freeNote = el('p', { class: 'tip', 'data-free-plan': '' });
    function drawFreeNote() {
      if (!isFree()) { freeNote.hidden = true; return; }
      var n = items.length, lim = freeLimit();
      freeNote.textContent = 'Free plan: ' + n + ' of ' + lim + ' accounts used. Check ins and trusted contacts come with the full plan.' + keepUntil();
    }
    drawFreeNote();
    if (isFree()) nodes.push(el('div', { class: 'box', 'data-upsell': 'plan' }, [freeNote, el('div', { class: 'row', style: 'margin-top:12px' }, [buyAction()])]));
    var atLimit = function () { return isFree() && items.length >= freeLimit(); };
    if (!items.length) nodes.push(el('p', { class: 'tip', 'data-setup-link': '' }, ['Your accounts don’t know your wishes yet. ', el('a', { href: '#/setup', text: 'Start the 3 minute setup' }), ' and come back to fine tune.']));

    var count = el('p', { class: 'small', 'data-plan-count': '' });
    function setCount() { count.textContent = Object.keys(byId).length + ' accounts in your plan · ' + all.length + ' platforms to choose from.'; drawFreeNote(); }
    setCount();
    nodes.push(count);

    var search = el('input', { type: 'search', class: 'search', placeholder: 'Search, e.g. Netflix, Binance', 'aria-label': 'Search platforms', value: ui.q });
    var tabs = el('div', { class: 'tabs cats', role: 'group', 'aria-label': 'Categories' });
    var list = el('div', { class: 'plist', 'aria-live': 'polite' });
    nodes.push(el('div', { class: 'pbrowse' }, [el('aside', { class: 'pside' }, [search, tabs]), list]));

    function inCat(p) {
      if (ui.cat === 'all') return true;
      if (ui.cat === 'mine') return !!byId[p.id];
      if (ui.cat === 'top') return p.top;
      return p.cat === ui.cat;
    }
    function customRows() {
      return items.filter(function (i) { return window.AFTERSTATE_IS_CUSTOM(i.platform_id) && byId[i.platform_id]; })
        .map(function (i) { return window.AFTERSTATE_PLATFORM(i.platform_id, i.custom_name); });
    }
    function drawTabs() {
      tabs.innerHTML = '';
      var mineN = Object.keys(byId).length;
      var n = function (id) { return all.filter(function (p) { return p.cat === id; }).length; };
      [['mine', 'In my plan', mineN], ['top', 'Most used', window.AFTERSTATE_TOP.length], ['all', 'All', all.length]].concat(CATS.map(function (c) { return [c.id, c.label, n(c.id)]; })).forEach(function (t) {
        tabs.appendChild(el('button', { type: 'button', class: 'tab', 'data-cat': t[0], 'aria-pressed': ui.cat === t[0] ? 'true' : 'false', 'aria-label': t[1] + ', ' + t[2], onclick: function () { ui.cat = t[0]; drawTabs(); drawList(); } }, [el('span', { text: t[1] }), el('span', { class: 'cnt', text: String(t[2]) })]));
      });
    }
    function drawList() {
      list.innerHTML = '';
      var shown = all.concat(customRows()).filter(function (p) { return (ui.q ? true : inCat(p)) && window.AFTERSTATE_MATCH(p, ui.q); });
      if (ui.q) list.appendChild(el('p', { class: 'small', text: shown.length + ' found for “' + ui.q + '”.' }));
      CATS.forEach(function (c) {
        var group = shown.filter(function (p) { return p.cat === c.id; });
        if (!group.length) return;
        if (ui.cat === 'all' || ui.cat === 'mine' || ui.cat === 'top' || ui.q) list.appendChild(el('h3', { class: 'cath', text: c.label }));
        group.forEach(function (p) { list.appendChild(platformBox(p)); });
      });
      if (!shown.length && ui.cat === 'mine' && !ui.q) list.appendChild(el('p', { class: 'small', text: 'Nothing in your plan yet, so your accounts are making it up as they go. Pick a category above or search.' }));
      list.appendChild(customBox(ui.q));
    }
    search.addEventListener('input', function () { ui.q = search.value; drawList(); });

    function platformBox(p) {
      var saved = byId[p.id];
      var box = el('div', { class: 'box' + (saved ? ' on' : ''), 'data-platform': p.id });
      var have = el('input', { type: 'checkbox', checked: !!saved, 'aria-label': 'I have ' + p.name });
      var bodyWrap = el('div', { hidden: !saved });
      var opts = el('div', { class: 'opts', role: 'radiogroup', 'aria-label': 'What should happen to ' + p.name });
      p.outcomes.forEach(function (oid, i) {
        var o = window.AFTERSTATE_OUTCOME(oid);
        opts.appendChild(el('label', { class: 'opt' }, [el('input', { type: 'radio', name: 'o_' + p.id, value: oid, checked: saved ? window.AFTERSTATE_OUTCOME_FOR(p, saved.outcome) === oid : i === 0 }), o.label]));
      });
      var hint = el('input', { type: 'text', maxlength: '120', value: saved ? saved.account_hint || '' : '', placeholder: 'e.g. the email or username on the account' });
      var note = el('textarea', { maxlength: '1000', placeholder: p.cat === 'crypto' ? 'Where your family can find the wallet or device. Never the recovery phrase.' : 'Anything your family should know. Never a password.' });
      note.value = saved ? saved.note || '' : '';
      var m = msgEl(), lm = msgEl();
      var saveBtn = el('button', { type: 'button', class: 'bp bs', text: 'Save' });
      saveBtn.addEventListener('click', function () {
        var outcome = (opts.querySelector('input:checked') || {}).value;
        var text = note.value + ' ' + hint.value;
        var risky = /\b(password|passcode|pin|şifre|parola|seed|recovery phrase|mnemonic)\b/i.test(text) ||
          (p.cat === 'crypto' && /(\b[a-z]{3,8}\b[\s,]+){11,}/i.test(note.value));
        if (!byId[p.id] && atLimit()) return say(m, FREE_LIMIT_TEXT());
        if (risky && !confirm('This may contain a password, PIN or recovery phrase. Never store those here. Save anyway?')) return;
        busy(saveBtn, async function () {
          try {
            var row = { platform_id: p.id, outcome: outcome, account_hint: hint.value.trim(), note: note.value.trim() };
            if (p.custom) row.custom_name = p.name;
            await api.savePlanItem(row);
            if (!byId[p.id]) items.push(row);
            byId[p.id] = Object.assign(byId[p.id] || {}, row);
            box.classList.add('on'); say(m, 'Saved.', true); setCount(); drawTabs();
          } catch (err) { say(m, errText(err)); }
        });
      });
      have.addEventListener('change', function () {
        lm.textContent = ''; lm.className = 'msg';
        if (have.checked && !byId[p.id] && atLimit()) { have.checked = false; return say(lm, FREE_LIMIT_TEXT()); }
        bodyWrap.hidden = !have.checked;
        if (!have.checked && byId[p.id]) {
          api.removePlanItem(p.id).then(function () {
            delete byId[p.id]; items = items.filter(function (i) { return i.platform_id !== p.id; });
            box.classList.remove('on'); say(m, 'Removed from your plan.', true); setCount(); drawTabs();
          }).catch(function (err) { say(m, errText(err)); });
        }
      });
      var badge = p.checked ? el('span', { class: 'status ok', text: 'Rules checked' }) : el('span', { class: 'status', text: p.custom ? 'Added by you' : 'Not checked yet' });
      bodyWrap.appendChild(el('p', { class: 'small', style: 'margin:12px 0 0', text: p.does }));
      var src = sourceLine(p); if (src) bodyWrap.appendChild(src);
      bodyWrap.appendChild(opts);
      bodyWrap.appendChild(field('Which account (optional)', hint));
      bodyWrap.appendChild(field(p.cat === 'crypto' ? 'Where to find it (optional)' : 'Note for your family (optional)', note));
      if (p.actNow) bodyWrap.appendChild(el('p', { class: 'tip' }, ['Do this now: ' + p.actNow + ' ', p.actNowLink ? el('a', { href: p.actNowLink, target: '_blank', rel: 'noopener', text: 'How ↗' }) : null]));
      bodyWrap.appendChild(el('div', { class: 'row', style: 'margin-top:16px' }, [saveBtn]));
      bodyWrap.appendChild(m);
      box.appendChild(el('label', { class: 'row between', style: 'cursor:pointer' }, [
        el('span', { class: 'row' }, [el('span', { class: 'pname' }, [logo(p), el('h2', { style: 'margin:0', text: p.name })]), badge]),
        el('span', { class: 'have' }, [have, el('span', { text: 'I have this' })])
      ]));
      box.appendChild(bodyWrap);
      box.appendChild(lm);
      return box;
    }

    function customBox(q) {
      var name = el('input', { type: 'text', maxlength: '80', placeholder: 'e.g. a forum, a local shop, a game', value: q || '' });
      var m = msgEl();
      var b = el('button', { type: 'submit', class: 'bl', text: 'Add to my plan' });
      return el('form', { class: 'box', 'data-custom-form': '', onsubmit: function (e) {
        e.preventDefault();
        var n = name.value.trim();
        if (n.length < 2) return say(m, 'Please write the name of the account.');
        if (atLimit()) return say(m, FREE_LIMIT_TEXT());
        busy(b, async function () {
          try {
            var pid = 'custom_' + Math.random().toString(36).slice(2, 10);
            await api.savePlanItem({ platform_id: pid, outcome: 'close', custom_name: n });
            var row = { platform_id: pid, outcome: 'close', custom_name: n };
            items.push(row); byId[pid] = row;
            ui.q = ''; search.value = ''; ui.cat = 'mine';
            setCount(); drawTabs(); drawList();
          } catch (err) { say(m, errText(err)); }
        });
      } }, [el('h2', { style: 'margin:0', text: 'Not on the list?' }),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: 'Add any account yourself. Your family gets the same letter and document list for it.' }),
        field('Name of the account', name), el('div', { class: 'row', style: 'margin-top:14px' }, [b]), m]);
    }

    drawTabs(); drawList();
    nodes.push(el('div', { class: 'row', style: 'margin-top:24px' }, [el('a', { class: 'bp', href: '#/checkin', text: 'Next: check ins →' })]));
    render(nodes, 'Your plan');
  }

  // ---------------------------------------------------------------- owner: check ins
  var PERIODS = [[30, '30 days'], [60, '60 days'], [90, '90 days'], [180, '6 months']];
  var GRACE = [[7, '7 days'], [14, '14 days'], [30, '30 days']];
  var DAY = 864e5;
  function daysFromNow(t) { return Math.ceil((t - Date.now()) / DAY); }
  // A row of pill shaped radio buttons: one tap picks, and every choice stays visible.
  function chips(name, label, opts, value, onchange) {
    var g = el('div', { class: 'chips', role: 'radiogroup', 'aria-label': label });
    opts.forEach(function (o) {
      var r = el('input', { type: 'radio', name: name, value: String(o[0]), checked: Number(value) === o[0], onchange: onchange });
      g.appendChild(el('label', { class: 'chip' }, [r, el('span', { text: o[1] })]));
    });
    return el('fieldset', { class: 'chipset' }, [el('legend', { text: label }), g]);
  }
  function picked(form, name) { var r = form.querySelector('input[name="' + name + '"]:checked'); return r ? Number(r.value) : null; }

  async function checkinView() {
    state.profile = await api.profile();
    var p = state.profile;
    var list = await api.contacts();
    var accepted = list.filter(function (c) { return c.status === 'accepted'; });
    var waiting = list.filter(function (c) { return c.status === 'invited'; });
    var last = Date.parse(p.last_checkin_at);
    var next = last + p.checkin_days * DAY;
    var left = daysFromNow(next);
    var due = left <= 0;
    var nodes = header('Check ins', h1('Are you', 'still here?'), 'Every few weeks we email you one question. One click answers it. If you go quiet, we ask your trusted contacts whether you are OK. Silence alone never opens your plan.');
    await loadPlanStatus();
    if (isFree()) {
      nodes.push(upsellBox('Check ins come with the full plan', 'On the free plan we do not send check in emails and we never contact anyone for you. Buy Afterstate once, and we start asking you on the rhythm you choose here.' + keepUntil(), 'checkin'));
    }

    // 1. Where you stand, and the one button that matters.
    var m = msgEl();
    var here = el('button', { type: 'button', class: 'bp', 'data-checkin-now': '', text: 'I’m still here', onclick: function () {
      busy(here, async function () { try { await api.checkin(); await checkinView(); } catch (err) { say(m, errText(err)); } });
    } });
    nodes.push(el('section', { class: 'ck-hero' + (due ? ' due' : ''), 'data-checkin-status': '' }, [
      el('div', { class: 'ck-main' }, [
        el('div', { class: 'row between' }, [
          el('span', { class: 'num', text: 'Next question' }),
          el('span', { class: 'status ' + (due ? 'warn' : 'ok'), text: due ? 'Waiting for you' : 'On track' })
        ]),
        el('p', { class: 'ck-big' }, due ? ['Your answer ', el('em', { text: 'is due.' })] : [left === 1 ? 'Tomorrow,' : 'In ' + left + ' days,', ' ', el('em', { text: date(next) + '.' })]),
        el('p', { class: 'ck-ends', text: 'Last check in: ' + (new Date(last).toDateString() === new Date().toDateString() ? 'today, ' : '') + date(last) + '.' + (due ? ' We asked on ' + date(next) + '.' : ' We email you one question on that day.') }),
        p.ok_confirmed_by ? el('p', { class: 'small ck-okby', text: p.ok_confirmed_by + ' told us you are OK.' }) : null
      ]),
      el('div', { class: 'ck-act' }, [
        here,
        el('p', { class: 'small', text: 'Pressing this, or simply signing in, counts as a check in and starts the clock again.' }),
        m
      ])
    ]));

    // 2. How often we ask, and who we ask if you go quiet.
    var sm = msgEl();
    var sb = el('button', { type: 'submit', class: 'bp bs', text: 'Save' });
    var form;
    function redrawSteps() { var per = picked(form, 'period') || p.checkin_days, gr = picked(form, 'grace') || p.grace_days; timeline.replaceWith(timeline = quietTimeline(per, gr)); sm.textContent = ''; }
    form = el('form', { class: 'box ck-card', 'data-checkin-form': '', onsubmit: function (e) {
      e.preventDefault();
      busy(sb, async function () {
        try { await api.saveCheckinSettings(picked(form, 'period'), picked(form, 'grace')); say(sm, 'Saved. The next question follows the new rhythm.', true); }
        catch (err) { say(sm, errText(err)); }
      });
    } }, [
      el('h2', { text: 'How often we ask' }),
      el('p', { class: 'small', text: 'A short rhythm notices sooner. A long one means fewer emails.' }),
      chips('period', 'Ask me every', PERIODS, p.checkin_days, redrawSteps),
      chips('grace', 'If I don’t answer, wait this long before asking my contacts', GRACE, p.grace_days, redrawSteps),
      el('div', { class: 'row', style: 'margin-top:18px' }, [sb]), sm
    ]);

    var who = el('div', { class: 'box ck-card', 'data-checkin-contacts': '' }, [
      el('h2', { text: 'Who we ask' }),
      el('p', { class: 'small', text: accepted.length ? 'If you go quiet, we email these people and ask whether you are OK. They see nothing of your plan.' : 'Nobody has accepted your invitation yet, so there is nobody to ask if you go quiet.' })
    ]);
    if (accepted.length) who.appendChild(el('ul', { class: 'ck-people' }, accepted.map(function (c) {
      return el('li', {}, [el('span', { class: 'ck-ini', 'aria-hidden': 'true', text: (c.name || '?').trim().charAt(0).toUpperCase() }),
        el('span', {}, [el('b', { text: c.name }), c.relationship ? el('span', { class: 'small', text: ' · ' + c.relationship }) : null])]);
    })));
    if (waiting.length) who.appendChild(el('p', { class: 'small', style: 'margin:12px 0 0', text: 'Not accepted yet: ' + waiting.map(function (c) { return c.name; }).join(', ') + '. We ask only people who accepted.' }));
    who.appendChild(el('div', { class: 'row', style: 'margin-top:16px' }, [el('a', { class: 'bl', href: '#/contacts', text: accepted.length ? 'Manage contacts' : 'Add a trusted contact' })]));
    nodes.push(el('div', { class: 'ck-grid' }, [form, who]));

    // 3. What happens if you go quiet, with the days for your own settings.
    var timeline = quietTimeline(p.checkin_days, p.grace_days);
    nodes.push(timeline);
    render(nodes, 'Check ins');
  }

  function quietTimeline(per, gr) {
    var steps = [
      ['Day ' + per, 'We email you: “Are you still there?” One click on “I’m still here” is enough.'],
      ['Day ' + (per + Math.ceil(gr / 2)), 'No answer? We remind you again halfway through the waiting time.'],
      ['Day ' + (per + gr), 'Still nothing at the end of it? We email your trusted contacts: “We haven’t heard from you know who. Are they OK?” They see nothing of your plan.'],
      ['Then', 'If you are fine, one of them presses “They are OK” and we start again. If you have died, they report it.'],
      ['Before anything opens', 'You are emailed first and can cancel. Then a person at Afterstate checks the death record and the contact by hand. Only then does your plan open.']
    ];
    return el('section', { class: 'box ck-flow', 'data-checkin-flow': '' }, [
      el('h2', { text: 'What happens if you go quiet' }),
      el('p', { class: 'small', text: 'Days are counted from your last check in.' }),
      el('ol', { class: 'tl' }, steps.map(function (s) { return el('li', {}, [el('span', { class: 'num', text: s[0] }), el('p', { text: s[1] })]); }))
    ]);
  }

  function nameBox() {
    var input = el('input', { type: 'text', maxlength: '120', autocomplete: 'name', placeholder: 'Your full legal name', value: state.profile.full_name || '' });
    var m = msgEl();
    var b = el('button', { type: 'submit', class: 'bp bs', text: 'Save name' });
    return el('form', { class: 'box on', onsubmit: function (e) {
      e.preventDefault();
      if (input.value.trim().length < 3) return say(m, 'Please enter your full name.');
      busy(b, async function () {
        try { await api.saveName(input.value.trim()); state.profile.full_name = input.value.trim(); say(m, 'Saved. Your name goes into the letters your family sends.', true); }
        catch (err) { say(m, errText(err)); }
      });
    } }, [el('h2', { text: 'First, your full name' }), el('p', { class: 'small', style: 'margin:0', text: 'Platforms match requests to your legal name, so the letters use it. Your contacts see it in their invitation.' }), field('Full name', input), el('div', { class: 'row', style: 'margin-top:14px' }, [b]), m]);
  }

  // ---------------------------------------------------------------- owner: contacts
  async function contactsView() {
    var list = await api.contacts();
    await loadPlanStatus();
    var free = isFree();
    var wrote = {};
    if (!free && api.personalMessages) (await api.personalMessages().catch(function () { return []; })).forEach(function (r) { wrote[r.contact_id] = true; });
    var nodes = header('Trusted contacts', h1('Who should', 'carry out your plan?'), 'They get an invitation now, and nothing else. Your plan opens to them only after a person at Afterstate verifies your death and their authority by hand.');
    if (!state.profile.full_name) nodes.push(nameBox());
    var labels = { invited: ['Invited', 'warn'], accepted: ['Accepted', 'ok'], declined: ['Declined', ''], revoked: ['Removed', ''] };
    list.forEach(function (c) {
      var m = msgEl();
      var actions = el('div', { class: 'row', style: 'margin-top:12px' });
      if (c.status !== 'accepted' && !free) actions.appendChild(el('button', { type: 'button', class: 'bl', text: 'Send invitation again', onclick: function (e) {
        busy(e.target, async function () { try { var r = await api.resendInvite(c.id); say(m, r.mail && r.mail.sent === false ? 'Saved, but the email did not go out: ' + (r.mail.reason || 'try again later') : 'Invitation sent again.', !(r.mail && r.mail.sent === false)); } catch (err) { say(m, errText(err)); } });
      } }));
      if (c.status === 'accepted') actions.appendChild(el('button', { type: 'button', class: 'bl danger', text: 'Remove their access', onclick: function (e) {
        if (!confirm('Remove ' + c.name + ' as a trusted contact?')) return;
        busy(e.target, async function () { try { await api.revokeContact(c.id); contactsView(); } catch (err) { say(m, errText(err)); } });
      } }));
      actions.appendChild(el('button', { type: 'button', class: 'bl', text: 'Delete', onclick: function (e) {
        if (!confirm('Delete ' + c.name + ' from your list?')) return;
        busy(e.target, async function () { try { await api.removeContact(c.id); contactsView(); } catch (err) { say(m, errText(err)); } });
      } }));
      if (!free && (c.status === 'accepted' || c.status === 'invited')) actions.insertBefore(el('a', { class: 'bl', href: '#/message', 'data-pmsg-link': c.email,
        text: wrote[c.id] ? 'Change your message to ' + firstName(c.name) : 'Write ' + firstName(c.name) + ' a message' }), actions.firstChild);
      var lab = labels[c.status] || [c.status, ''];
      if (c.status === 'invited' && !c.invite_sent_at) lab = ['Not emailed yet', 'warn'];
      nodes.push(el('div', { class: 'box', 'data-contact': c.email }, [
        el('div', { class: 'row between' }, [el('h2', { style: 'margin:0', text: c.name }), el('span', { class: 'status ' + lab[1], text: lab[0] })]),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: c.email + (c.relationship ? ' · ' + c.relationship : '') }),
        actions, m
      ]));
    });
    if (!list.length) nodes.push(el('p', { class: 'small', text: 'No trusted contacts yet. Most people pick one or two family members, ideally ones who read their email.' }));
    if (free) {
      nodes.push(upsellBox('Trusted contacts come with the full plan', 'Inviting someone, asking them whether you are OK and handing your plan over to them are part of the full plan. On the free plan nobody is invited or contacted.' + keepUntil(), 'contacts'));
      return render(nodes, 'Trusted contacts');
    }

    var name = el('input', { type: 'text', maxlength: '120', required: true });
    var email = el('input', { type: 'email', maxlength: '254', required: true, autocomplete: 'off' });
    var rel = el('input', { type: 'text', maxlength: '60', placeholder: 'e.g. Sister' });
    var m = msgEl();
    var b = el('button', { type: 'submit', class: 'bp', text: 'Invite →' });
    nodes.push(el('form', { class: 'box', novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      if (!state.profile.full_name) return say(m, 'Please save your full name first.');
      if (!name.value.trim()) return say(m, 'Please enter their name.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) return say(m, 'Please enter a valid email address.');
      busy(b, async function () {
        try {
          var r = await api.addContact({ name: name.value.trim(), email: email.value.trim().toLowerCase(), relationship: rel.value.trim() });
          if (r.mail && r.mail.sent === false) { alert('Saved, but the invitation email did not go out: ' + (r.mail.reason || 'try again later')); }
          contactsView(); if (api.mode === 'demo') drawDemo();
        } catch (err) { say(m, errText(err)); }
      });
    } }, [el('h2', { text: 'Add a trusted contact' }), field('Their name', name), field('Their email', email), field('Relationship (optional)', rel),
      el('p', { class: 'small', style: 'margin:14px 0 0', text: 'We email them once to explain what this means, including that we will ask them whether you are OK if you stop answering our check ins. Please tell them yourself too.' }),
      el('div', { class: 'row', style: 'margin-top:14px' }, [b]), m]));
    render(nodes, 'Trusted contacts');
  }

  // ---------------------------------------------------------------- owner: messages
  // One short message for each trusted contact, plus one for everyone. Each contact reads only their own,
  // and only after a person at Afterstate verifies the death (enforced by the database, not by this page).
  function firstName(s) { return nm(s || '').trim().split(/\s+/)[0] || ''; }
  function pmCount(ta, out) {
    var upd = function () { var n = ta.value.length; out.textContent = n ? n + ' / ' + ta.maxLength : ''; };
    ta.addEventListener('input', upd); upd();
  }
  async function messageView() {
    var got = await Promise.all([
      api.message().catch(function () { return null; }),
      api.contacts().catch(function () { return []; }),
      api.personalMessages ? api.personalMessages().catch(function () { return []; }) : Promise.resolve([]),
      loadPlanStatus()
    ]);
    var existing = got[0];
    var people = got[1].filter(function (c) { return c.status === 'invited' || c.status === 'accepted'; });
    var saved = {};
    got[2].forEach(function (r) { saved[r.contact_id] = r.body || ''; });
    var free = isFree();
    var me = firstName(state.profile && state.profile.full_name);
    var m = msgEl();
    var b = el('button', { type: 'submit', class: 'bp', text: 'Save messages' });
    var cards = [];
    var nodes = header('Final messages', h1('The last word,', 'for each of them.'), 'Optional, and private until the end. Write a few words for each person you trust. Each of them reads only their own, first, when your plan opens after a person at Afterstate verifies your death.');

    var list = el('div', { class: 'pm-list' });
    if (!free) people.forEach(function (c) {
      var ta = el('textarea', { maxlength: '2000', class: 'pm-body', rows: '6', 'aria-label': 'Your message to ' + c.name,
        placeholder: firstName(c.name) + ', ' });
      ta.value = saved[c.id] || '';
      var count = el('span', { class: 'pm-count' });
      pmCount(ta, count);
      cards.push({ c: c, ta: ta, was: ta.value });
      list.appendChild(el('div', { class: 'pm-card', 'data-pmsg': c.email }, [
        el('div', { class: 'pm-head' }, [
          el('p', { class: 'pm-for' }, ['For ', el('em', { text: firstName(c.name) })]),
          el('span', { class: 'pm-who', text: (c.relationship ? c.relationship + ' · ' : '') + (c.status === 'accepted' ? 'Only ' + firstName(c.name) + ' reads this' : 'Invited. Only ' + firstName(c.name) + ' reads this, once they accept') })
        ]),
        ta,
        el('div', { class: 'pm-foot' }, [el('span', { class: 'pm-sign', text: me }), count])
      ]));
    });
    if (free) {
      nodes.push(upsellBox('A message for each person you trust', 'With the full plan you write each trusted contact a few words of their own. They read it first, when your plan opens to them after verification.' + keepUntil(), 'message'));
    } else if (!people.length) {
      nodes.push(el('div', { class: 'box pm-empty', 'data-pmsg-empty': '' }, [
        el('h2', { style: 'margin:0', text: 'Add someone you trust first' }),
        el('p', { class: 'small', style: 'margin:8px 0 14px', text: 'Once you name a trusted contact, you can write them a message of their own here. Nobody else sees it.' }),
        el('a', { class: 'bl', href: '#/contacts', text: 'Add a trusted contact →' })
      ]));
    } else {
      nodes.push(list);
    }

    var all = el('textarea', { maxlength: '5000', class: 'msg-body', rows: '6', 'aria-label': 'Your message to everyone' });
    all.value = existing ? existing.body || '' : '';
    var allWas = all.value;
    nodes.push(el('form', { novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      busy(b, async function () {
        try {
          if (all.value !== allWas) { await api.saveMessage(all.value); allWas = all.value; }
          for (var i = 0; i < cards.length; i++) {
            var k = cards[i];
            if (k.ta.value.trim() === k.was.trim()) continue;
            await api.savePersonalMessage(k.c.id, k.ta.value);
            k.was = k.ta.value;
          }
          say(m, 'Saved. Nobody reads these until your plan opens.', true);
        } catch (err) { say(m, errText(err)); }
      });
    } }, [
      el('div', { class: 'box pm-all', 'data-msg-all': '' }, [
        el('h2', { style: 'margin:0', text: people.length && !free ? 'And a few words for everyone' : 'A few words for everyone' }),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: 'Every trusted contact reads this one, after their own.' }),
        field('Your message', all)
      ]),
      el('div', { class: 'row', style: 'margin-top:14px' }, [b]), m
    ]));
    // The personal cards sit outside the form element, so Save also covers them.
    list.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) b.click(); });
    render(nodes, 'Final messages');
  }

  // ---------------------------------------------------------------- handover (shared by preview and released view)
  // Form helper: the answers most platform forms ask for, one copy button each.
  // Our site cannot fill another site's form, so the family copies field by field.
  // The date of death is not in the plan: the contact types it once and every form below uses it.
  function copyText(text, m) {
    return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      function () { say(m, 'Copied.', true); },
      function () { say(m, 'Copying is blocked in this browser. Select the text and copy it.'); });
  }
  function formFacts(opts) {
    var key = 'afterstate_dod_' + (opts.ownerId || 'preview');
    var facts = { dod: localStorage.getItem(key) || '' };
    var input = el('input', { type: 'text', maxlength: '40', placeholder: 'For example 3 March 2031', value: facts.dod, 'data-form-dod': '', 'aria-label': 'Date of death' });
    input.addEventListener('input', function () {
      facts.dod = input.value.trim();
      localStorage.setItem(key, facts.dod);
      document.querySelectorAll('[data-fv="dod"]').forEach(function (n) { n.textContent = facts.dod || 'Type it above first.'; n.classList.toggle('empty', !facts.dod); });
      document.querySelectorAll('[data-fc="dod"]').forEach(function (b) { b.disabled = !facts.dod; });
    });
    facts.box = el('div', { class: 'box ff-top', 'data-form-facts': '' }, [
      el('h2', { style: 'margin:0', text: 'Before the forms' }),
      el('p', { class: 'small', style: 'margin:6px 0 12px', text: opts.preview
        ? 'Your contact types the date of death here once. Every platform below then has a copy button for each answer its form asks for.'
        : 'Most forms ask for the date of death. Type it once, from the death record, and every platform below gets a copy button for it. It stays in this browser only.' }),
      field('Date of death', input)
    ]);
    return facts;
  }
  function formHelper(p, o, it, data, opts, facts) {
    var cap = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };
    var rows = [
      ['owner', 'Their full name', nm(data.ownerName)],
      ['account', 'Their account (email, username or profile link)', it.account_hint],
      ['dod', 'Date of death', null],
      ['you', 'Your full name', opts.contactName],
      ['email', 'Your email', opts.contactEmail],
      ['relation', 'Your relationship to them', opts.relationship],
      ['request', 'What you are asking for', cap(o.request)]
    ];
    var m = msgEl();
    var list = el('div', { class: 'ff' });
    rows.forEach(function (r) {
      var live = r[0] === 'dod';
      var val = live ? facts.dod : (r[2] || '');
      var shown = val || (live ? 'Type it above first.' : opts.preview ? 'Filled in for your contact.' : 'Not in the plan. Type it yourself.');
      var v = el('span', { class: 'ff-v' + (val ? '' : ' empty'), text: shown, 'data-fv': r[0] });
      var b = el('button', { type: 'button', class: 'bl bs', text: 'Copy', 'data-fc': r[0], disabled: !val, 'aria-label': 'Copy ' + r[1].toLowerCase(), onclick: function () {
        copyText(live ? facts.dod : val, m);
      } });
      list.appendChild(el('div', { class: 'ff-row', 'data-ff': r[0] }, [el('div', { class: 'ff-t' }, [el('span', { class: 'ff-k', text: r[1] }), v]), b]));
    });
    return [el('p', { class: 'lbl', style: 'margin-top:18px', text: '3. Fill in ' + p.name + '’s form, field by field' }),
      el('p', { class: 'small', style: 'margin:6px 0 0', text: 'Open the form, then copy each answer it asks for. Forms differ: skip what it does not ask, and paste the letter where it asks for more details.' }),
      list, m];
  }

  function handover(data, opts) {
    var nodes = [];
    var facts = formFacts(opts);
    var needsFacts = data.items.some(function (it) { var p = window.AFTERSTATE_PLATFORM(it.platform_id, it.custom_name); var o = p && window.AFTERSTATE_OUTCOME(window.AFTERSTATE_OUTCOME_FOR(p, it.outcome)); return o && !o.noLetter; });
    if (data.personal) nodes.push(el('div', { class: 'pm-open', 'data-pmsg-open': '' }, [
      el('p', { class: 'pm-for' }, ['For you, from ', el('em', { text: firstName(data.ownerName) || 'them' })]),
      el('p', { class: 'pm-text', text: data.personal })
    ]));
    if (data.message) nodes.push(el('div', { class: 'box' }, [el('p', { class: 'lbl', text: data.personal ? 'Their message to everyone' : 'Their message' }), el('p', { class: 'final', text: data.message })]));
    // The words come first. The paperwork starts after them.
    if (needsFacts) nodes.push(facts.box);
    if (!data.items.length) nodes.push(el('p', { class: 'small', text: 'No accounts in this plan yet.' }));
    data.items.forEach(function (it) {
      var p = window.AFTERSTATE_PLATFORM(it.platform_id, it.custom_name);
      if (!p) return;
      var oid = window.AFTERSTATE_OUTCOME_FOR(p, it.outcome);
      var o = window.AFTERSTATE_OUTCOME(oid);
      var head = [
        el('div', { class: 'row between' }, [el('h2', { style: 'margin:0', text: p.name }), el('span', { class: 'status warn', text: o.label })]),
        it.account_hint ? el('p', { class: 'small', style: 'margin:8px 0 0', text: 'Account: ' + it.account_hint }) : null,
        it.note ? el('p', { style: 'margin:10px 0 0;font-style:italic', text: '“' + it.note + '”' }) : null,
        el('p', { class: 'small', style: 'margin:10px 0 0', text: p.does })
      ];
      if (o.noLetter) {
        var tail = oid === 'wallet'
          ? 'There is no form for this. Use their note to find the wallet or device. Nobody from a company will ever ask you for the recovery phrase: anyone who does is a scammer.'
          : 'They asked to leave this account as it is. There is nothing to send.';
        nodes.push(el('div', { class: 'box on', 'data-handover': p.id }, head.concat([el('p', { class: 'tip', text: tail })])));
        return;
      }
      var key = 'afterstate_done_' + (opts.ownerId || 'preview') + '_' + p.id;
      var docs = el('ul', { class: 'docs' });
      window.AFTERSTATE_NEEDS(p.id, oid, it.custom_name).forEach(function (d, i) {
        var k = key + '_' + i;
        var cb = el('input', { type: 'checkbox', checked: localStorage.getItem(k) === '1', onchange: function () { localStorage.setItem(k, cb.checked ? '1' : '0'); } });
        docs.appendChild(el('li', {}, [el('label', { class: 'doc' }, [cb, el('span', { text: d })])]));
      });
      var letter = el('textarea', { class: 'letter', readonly: true, 'aria-label': 'Request letter for ' + p.name });
      letter.value = window.AFTERSTATE_LETTER({ platformId: p.id, customName: it.custom_name, outcome: oid, ownerName: data.ownerName, accountHint: it.account_hint, contactName: opts.contactName, relationship: opts.relationship });
      var cm = msgEl();
      var copy = el('button', { type: 'button', class: 'bl', text: 'Copy letter', onclick: function () {
        (navigator.clipboard ? navigator.clipboard.writeText(letter.value) : Promise.reject()).then(function () { say(cm, 'Copied.', true); }, function () { letter.select(); say(cm, 'Select all and copy.', true); });
      } });
      var form = window.AFTERSTATE_FORM(p, oid);
      var actions = [copy, form ? el('a', { class: 'bp bs', href: form, target: '_blank', rel: 'noopener', text: 'Open ' + p.name + '’s page ↗' }) : null];
      var where = form ? '2. Send this letter with the form' : '2. Send this letter to ' + p.name + '’s support';
      var source = p.checked
        ? 'Rules checked against ' + p.source + ' on ' + p.verified + '. If the form asks for something else, follow the form.'
        : 'We have not checked ' + p.name + '’s own rules yet. Search for “' + p.name + ' deceased account” on its official site, and follow what it asks.';
      nodes.push(el('div', { class: 'box on', 'data-handover': p.id }, head.concat([
        el('p', { class: 'lbl', style: 'margin-top:18px', text: '1. Gather these documents' }), docs,
        el('p', { class: 'lbl', style: 'margin-top:18px', text: where }), letter,
        el('div', { class: 'row', style: 'margin-top:10px' }, actions), cm
      ].concat(form ? formHelper(p, o, it, data, opts, facts) : []).concat([
        el('p', { class: 'note', text: source })
      ]))));
    });
    return nodes;
  }

  async function previewView() {
    var items = await api.plan();
    var msg = await api.message();
    var contacts = await api.contacts().catch(function () { return []; });
    var pms = api.personalMessages ? await api.personalMessages().catch(function () { return []; }) : [];
    var personalList = pms.map(function (r) {
      var c = contacts.find(function (x) { return x.id === r.contact_id; });
      return c && (r.body || '').trim() ? { name: nm(c.name), email: c.email, body: r.body } : null;
    }).filter(Boolean);
    var data = { ownerName: state.profile.full_name, items: items, message: msg ? msg.body : '', personalList: personalList };
    var personalNodes = personalList.length ? [
      el('p', { class: 'lbl', style: 'margin:6px 0 10px', text: 'What each of them reads first' })
    ].concat(personalList.map(function (x) {
      return el('div', { class: 'pm-open', 'data-pmsg-preview': x.email }, [
        el('p', { class: 'pm-for' }, ['For ', el('em', { text: firstName(x.name) })]),
        el('p', { class: 'pm-text', text: x.body }),
        el('p', { class: 'small', style: 'margin:10px 0 0', text: 'Only ' + firstName(x.name) + ' sees this.' })
      ]);
    })) : [];
    var dl = el('button', { type: 'button', class: 'bl', 'data-download-plan': '', text: 'Download my plan', onclick: function () { downloadPlan(data); } });
    render(header('Preview', h1('What your contacts', 'will see.'), 'This opens to them only after verification. Check that every wish reads the way you mean it.').concat(
      [el('div', { class: 'row', style: 'margin-bottom:14px' }, [dl, el('span', { class: 'small', text: 'A text file with every wish, document list, letter and form link. Keep it with your will or other papers.' })])],
      personalNodes,
      handover(data, { ownerId: 'preview', contactName: null, preview: true })
    ), 'Preview');
  }

  // The whole plan as plain text, the same content the contacts get, for the owner to keep.
  function planText(data, today) {
    var line = '========================================';
    var out = ['AFTERSTATE PLAN' + (data.ownerName ? ' OF ' + nm(data.ownerName).toUpperCase() : ''), 'Downloaded ' + today, '',
      'Your trusted contacts get this after your death is verified. It is a record of your wishes, not a will.', 'Never write passwords or recovery phrases into it.', ''];
    if (data.personalList && data.personalList.length) out.push('This copy also holds the personal message you wrote for each of them. Keep it somewhere private.', '');
    (data.personalList || []).forEach(function (x) { out.push(line, 'FOR ' + x.name.toUpperCase() + ' (ONLY ' + firstName(x.name).toUpperCase() + ' READS THIS)', line, x.body, ''); });
    if (data.message) out.push(line, data.personalList && data.personalList.length ? 'FINAL MESSAGE TO EVERYONE' : 'FINAL MESSAGE', line, data.message, '');
    if (!data.items.length) out.push('No accounts in this plan yet.');
    data.items.forEach(function (it) {
      var p = window.AFTERSTATE_PLATFORM(it.platform_id, it.custom_name);
      if (!p) return;
      var oid = window.AFTERSTATE_OUTCOME_FOR(p, it.outcome);
      var o = window.AFTERSTATE_OUTCOME(oid);
      out.push(line, p.name.toUpperCase(), line, 'Wish: ' + o.label);
      if (it.account_hint) out.push('Account: ' + it.account_hint);
      if (it.note) out.push('Note: ' + it.note);
      out.push('What ' + p.name + ' does: ' + p.does);
      if (!o.noLetter) {
        var docs = window.AFTERSTATE_NEEDS(p.id, oid, it.custom_name);
        if (docs.length) { out.push('', 'Documents to gather:'); docs.forEach(function (d) { out.push('  - ' + d); }); }
        out.push('', 'Letter:', window.AFTERSTATE_LETTER({ platformId: p.id, customName: it.custom_name, outcome: oid, ownerName: data.ownerName, accountHint: it.account_hint }));
        var form = window.AFTERSTATE_FORM(p, oid);
        if (form) out.push('', 'Official page: ' + form);
      }
      out.push(p.checked ? 'Rules checked against ' + p.source + ' on ' + window.AFTERSTATE_CHECKED_ON(p) + '.' : 'Rules not checked yet by Afterstate. Follow the platform’s own process.', '');
    });
    return out.join('\n');
  }
  function downloadPlan(data) {
    var today = new Date().toISOString().slice(0, 10);
    var blob = new Blob([planText(data, today)], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'afterstate-plan-' + today + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ---------------------------------------------------------------- contact side
  async function inviteView(token) {
    var c = await api.inviteByToken(token);
    if (!c) {
      return render(header('Invitation', h1('This invitation', 'is not for this email.'), 'Sign in with the email address the invitation was sent to. You are signed in as ' + state.user.email + '.').concat([
        el('button', { type: 'button', class: 'bl', text: 'Sign out', onclick: async function () { await api.signOut(); signInView('/invite/' + token); } })
      ]), 'Invitation');
    }
    if (c.owner_id === state.user.id) return render(header('Invitation', h1('This is your own', 'invitation link.'), 'Send it to your contact instead.'), 'Invitation');
    var m = msgEl();
    var yes = el('button', { type: 'button', class: 'bp', text: 'Accept' });
    var no = el('button', { type: 'button', class: 'bl', text: 'Decline' });
    yes.addEventListener('click', function () { busy(yes, async function () { try { await api.acceptInvite(token); go('trusted'); } catch (err) { say(m, errText(err)); } }); });
    no.addEventListener('click', function () { busy(no, async function () { try { await api.declineInvite(token); say(m, 'Declined. ' + (nm(c.owner_name) || 'They') + ' will see that you said no.', true); } catch (err) { say(m, errText(err)); } }); });
    render(header('Invitation', h1((nm(c.owner_name) || 'Someone') + ' trusts you', 'with their digital plan.'), 'They wrote down what should happen to their online accounts. If they die, you will be the one to send the requests, with everything prepared for you.').concat([
      el('div', { class: 'box' }, [
        el('p', { style: 'margin:0', text: 'What accepting means:' }),
        el('ul', { class: 'small' }, [el('li', { text: 'You see nothing of their plan now.' }), el('li', { text: 'If they stop answering our regular check ins, we email you to ask whether they are OK. One click says they are.' }), el('li', { text: 'If they die, you can report it here. They are emailed first and can cancel.' }), el('li', { text: 'After a person at Afterstate verifies it, you get their wishes, the documents to gather, a letter and each platform’s form.' }), el('li', { text: 'You can step down at any time.' })])
      ]),
      el('div', { class: 'row' }, [yes, no]), m
    ]), 'Invitation');
  }

  async function trustedView() {
    var list = await api.invitesForMe();
    var mine = await api.myRequests();
    var asked = await api.contactAlerts();
    var nodes = header('Trusted by', h1('People who', 'trust you.'), 'You see their plan only after their death is verified.');
    if (!list.length) nodes.push(el('p', { class: 'small', text: 'Nobody has named you as a trusted contact yet.' }));
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var alert = c.status === 'accepted' && asked.filter(function (a) { return a.owner_id === c.owner_id; })[0];
      var box = el('div', { class: 'box' + (alert ? ' on' : ''), 'data-owner': c.owner_name || '' }, [el('div', { class: 'row between' }, [el('h2', { style: 'margin:0', text: nm(c.owner_name) || 'Unnamed plan' }), el('span', { class: 'status ' + (alert ? 'warn' : c.status === 'accepted' ? 'ok' : 'warn'), text: alert ? 'Gone quiet' : c.status === 'accepted' ? 'You accepted' : 'Waiting for you' })])]);
      if (c.status === 'invited') {
        box.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [el('a', { class: 'bp bs', href: '#/invite/' + c.invite_token, text: 'Open invitation' })]));
      } else {
        if (alert) box.appendChild(okBox(c, alert));
        var released = await api.released(c.owner_id);
        var req = mine.filter(function (r) { return r.owner_id === c.owner_id; })[0];
        if (released) box.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [el('a', { class: 'bp bs', href: '#/handover/' + c.owner_id, text: 'Open their plan' })]));
        else if (req && req.status === 'pending') box.appendChild(el('p', { class: 'small', style: 'margin:10px 0 0', text: 'You reported this on ' + date(req.created_at) + '. Reviewers can decide after ' + date(req.available_at) + '. We will email you.' }));
        else box.appendChild(reportBox(c, req));
      }
      nodes.push(box);
    }
    render(nodes, 'Trusted by');
  }

  function okBox(c, a) {
    var who = nm(c.owner_name) || 'They';
    var m = msgEl();
    var b = el('button', { type: 'button', class: 'bp bs', text: 'They are OK', 'data-ok': '' });
    b.addEventListener('click', function () {
      busy(b, async function () { try { await api.contactConfirmsOk(c.owner_id); trustedView(); } catch (err) { say(m, errText(err)); } });
    });
    return el('div', { style: 'margin-top:12px' }, [
      el('p', { style: 'margin:0', text: who + ' has not answered our check ins since ' + date(a.last_checkin_at) + '. Could you check on them?' }),
      el('p', { class: 'small', style: 'margin:6px 0 0', text: 'If they are fine, press the button, or ask them to sign in. Nothing of their plan is shared with you now.' }),
      el('div', { class: 'row', style: 'margin-top:12px' }, [b]), m
    ]);
  }

  function reportBox(c, lastReq) {
    var wrap = el('div', { style: 'margin-top:12px' });
    if (lastReq && lastReq.status === 'rejected') wrap.appendChild(el('p', { class: 'small', text: 'Your last report was not confirmed. ' + (lastReq.decision_note || '') }));
    if (lastReq && lastReq.status === 'cancelled') wrap.appendChild(el('p', { class: 'small', text: 'Your last report was cancelled by the plan owner or because your access changed.' }));
    if (!state.settings.verification_enabled) {
      wrap.appendChild(el('p', { class: 'small', style: 'margin:0', text: 'Reporting a death opens after the pilot’s legal review.' + (cfg.contactEmail ? ' Until then, write to ' + cfg.contactEmail + '.' : '') }));
      return wrap;
    }
    var ta = el('textarea', { maxlength: '1000', placeholder: 'Date of death, and where it is recorded (for example the e-Devlet death record). Do not upload documents here.' });
    var ok = el('input', { type: 'checkbox' });
    var m = msgEl();
    var b = el('button', { type: 'submit', class: 'bl danger', text: 'Report their death' });
    wrap.appendChild(el('form', { onsubmit: function (e) {
      e.preventDefault();
      if (ta.value.trim().length < 10) return say(m, 'Please add the date and where it is recorded.');
      if (!ok.checked) return say(m, 'Please confirm the statement.');
      busy(b, async function () { try { await api.requestRelease(c.owner_id, ta.value.trim()); trustedView(); if (api.mode === 'demo') drawDemo(); } catch (err) { say(m, errText(err)); } });
    } }, [field('What happened', ta), el('label', { class: 'check' }, [ok, el('span', { text: 'I confirm this is true. I understand they will be emailed first and that a person at Afterstate will check it.' })]), el('div', { class: 'row', style: 'margin-top:12px' }, [b]), m]));
    return wrap;
  }

  async function handoverView(ownerId) {
    var data = await api.released(ownerId);
    if (!data) return render(header('Plan', h1('This plan', 'is not open.'), 'It opens only after verification.'), 'Plan');
    var me = (await api.invitesForMe()).filter(function (c) { return c.owner_id === ownerId; })[0] || {};
    var mine = (await api.profile()).full_name;
    render(header('Their plan', h1(nm(data.ownerName) || 'Their plan', 'account by account.'), 'Take one account at a time. Gather the documents, send the letter through the platform’s own form, and tick it off. You do not need their passwords.').concat(
      handover(data, { ownerId: ownerId, contactName: mine, contactEmail: state.user && state.user.email, relationship: me.relationship })
    ), 'Their plan');
  }

  // ---------------------------------------------------------------- account
  // ---------------------------------------------------------------- gifts and family places
  var CODE_RE = /^[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}$/;
  function tidyCode(v) {
    var c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    return c.length === 12 ? c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8) : String(v || '').trim().toUpperCase();
  }
  function codeLink(c) { return location.origin + '/app/#/redeem/' + c; }

  // Someone opened a gift or family link. Nothing is used until they press the button, so a buyer
  // checking their own link never spends a place by accident.
  async function redeemView(raw) {
    var st = await loadPlanStatus();
    var m = msgEl();
    var input = el('input', { type: 'text', maxlength: '20', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX', value: tidyCode(raw), 'aria-label': 'Your code', 'data-code-input': '' });
    var btn = el('button', { type: 'submit', class: 'bp', 'data-redeem': '', text: 'Use this code →' });
    var nodes = header('Gift', h1('Your gift', 'code.'), 'Someone gave you Afterstate. Use the code once, on this account, and the full plan is yours with nothing to pay.');
    if (st && st.member && st.via !== 'admin') {
      nodes.push(el('div', { class: 'box', 'data-redeem-member': '' }, [
        el('p', { text: 'This account already has the full plan, so it does not need a code.' }),
        el('p', { class: 'small', text: 'Keep the code for someone else: anyone you send the link to can use it on their own account.' }),
        el('div', { class: 'row', style: 'margin-top:12px' }, [el('a', { class: 'bp bs', href: '#/home', text: 'Go to my plan' })])
      ]));
      return render(nodes, 'Gift');
    }
    nodes.push(el('form', { class: 'form', 'data-redeem-form': '', novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      var code = tidyCode(input.value);
      if (!CODE_RE.test(code)) return say(m, 'Codes have 12 letters and numbers, like ABCD-EFGH-JKMN.');
      busy(btn, async function () {
        try {
          var r = await api.redeemCode(code);
          await loadPlanStatus();
          render(header('Gift', h1('Your plan', 'is ready.'), r.kind === 'family' ? 'Your place in the family plan is yours. Everything in Afterstate is open to you, with nothing to pay.' : 'Your gift is used. Everything in Afterstate is open to you, with nothing to pay.').concat([
            el('p', { class: 'small', 'data-redeemed': '', text: r.welcome === false ? 'Your welcome email could not be sent just now. Your plan is ready all the same.' : 'We sent you a welcome email with a small certificate.' }),
            el('div', { class: 'row', style: 'margin-top:16px' }, [el('a', { class: 'bp', href: '#/home', text: 'Start my plan →' })])
          ]), 'Gift');
          drawAlerts().catch(function () {});
        } catch (err) { say(m, errText(err)); }
      });
    } }, [el('label', {}, ['Code', input]), el('p', { class: 'small', text: 'Signed in as ' + state.user.email + '. The code is used on this account.' }), btn, m]));
    render(nodes, 'Gift');
  }

  // The codes this person bought, used or not, each with a link to copy and send.
  async function giftsView() {
    var co = window.AfterstateCheckout;
    var env = co ? co.environment : 'production';
    var list = [];
    try { list = await api.myGifts(env); } catch (e) { list = []; }
    var nodes = header('Gifts', h1('Gifts and', 'family places.'), 'Send each link yourself, in a message or a card. Each code works once, for one account. We do not email the people you send them to.');
    if (env === 'sandbox') nodes.push(el('p', { class: 'small', text: 'Test mode: these come from Paddle’s sandbox.' }));
    if (!list.length) {
      nodes.push(el('div', { class: 'box', 'data-gifts-empty': '' }, [
        el('p', { text: 'No codes yet.' }),
        el('p', { class: 'small', text: 'If you just paid, your codes appear here within a minute, and we email them to you too.' }),
        el('div', { class: 'row', style: 'margin-top:12px' }, [
          el('button', { type: 'button', class: 'bl', text: 'Check again', onclick: function () { route(); } }),
          el('a', { class: 'bl', href: '/gift', text: 'Give Afterstate' })
        ])
      ]));
      return render(nodes, 'Gifts');
    }
    list.forEach(function (p) {
      var title = p.kind === 'family' ? 'Family plan, ' + (p.seats || p.codes.length) + ' places' : 'Gift' + (p.gift_to ? ' for ' + p.gift_to : '');
      var rows = p.codes.map(function (c, i) {
        var cm = msgEl();
        var state_ = c.revoked_at ? ['No longer works', ''] : c.redeemed_at ? ['Used on ' + date(c.redeemed_at), 'ok'] : ['Not used yet', 'warn'];
        return el('div', { class: 'ff-row', 'data-gift-code': c.code }, [
          el('div', { class: 'ff-t' }, [
            el('span', { class: 'ff-k', text: p.kind === 'family' ? 'Place ' + (i + 1) : 'Code' }),
            el('span', { class: 'ff-v code', text: c.code }),
            el('span', { class: 'status ' + state_[1], text: state_[0] })
          ]),
          !c.redeemed_at && !c.revoked_at ? el('div', { class: 'row' }, [
            el('button', { type: 'button', class: 'bl', 'data-copy-link': c.code, text: 'Copy link', onclick: function () { copyText(codeLink(c.code), cm); } }),
            el('button', { type: 'button', class: 'bl', 'data-copy-code': c.code, text: 'Copy code', onclick: function () { copyText(c.code, cm); } })
          ]) : null,
          cm
        ]);
      });
      nodes.push(el('section', { class: 'box', 'data-gift': p.transaction_id }, [
        el('h2', { text: title }),
        el('p', { class: 'small', text: 'Bought on ' + date(p.occurred_at) + '.' + (p.kind === 'family' ? ' To use a place yourself, open its link while signed in to this account.' : '') }),
        rows.length ? el('div', { class: 'ff' }, rows) : el('p', { class: 'small', text: 'Your codes are on their way. Check again in a minute.' })
      ]));
    });
    nodes.push(el('div', { class: 'row', style: 'margin-top:16px' }, [el('a', { class: 'bl', href: '/gift', text: 'Give Afterstate again' })]));
    render(nodes, 'Gifts');
  }

  // Founding membership: shown once live payments are open (paddle.liveOpen), in sandbox test mode, or when the person has bought.
  async function membershipBox() {
    var co = window.AfterstateCheckout;
    await loadPlanStatus();
    var st = state.plan;
    if (st && st.member && st.admin && !st.purchased_at) {
      return el('div', { class: 'member', 'data-member': 'admin' }, [
        el('p', { class: 'member-h', text: 'Full plan' }),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: 'You are an Afterstate reviewer, so your plan has no free plan limits.' })
      ]);
    }
    if (isFree()) {
      return el('div', { class: 'member', 'data-member': 'free' }, [
        el('p', { class: 'member-h', text: 'Free plan' }),
        el('p', { class: 'small', style: 'margin:6px 0 12px', text: 'Up to ' + freeLimit() + ' accounts, with no check ins, trusted contacts or delivery. One payment of $49 unlocks the full plan, with no subscription.' + keepUntil() }),
        buyAction('Buy now · $49')
      ]);
    }
    if (st && st.member && (st.via === 'gift' || st.via === 'family')) {
      var how = st.via === 'gift' ? 'Your plan was a gift' + (st.gift_from ? ' from ' + st.gift_from : '') : 'Your plan is a place in ' + (st.gift_from ? st.gift_from + '’s' : 'a') + ' family plan';
      return el('div', { class: 'member', 'data-member': 'bought', 'data-member-via': st.via }, [
        el('p', { class: 'member-h', text: 'Founding member' }),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: how + ', started on ' + date(st.purchased_at) + '. It is paid for, with nothing more to pay.' })
      ]);
    }
    if (!co || api.mode !== 'supabase') return null;
    var bought = [];
    try { bought = await api.purchases(co.environment); } catch (e) { bought = []; }
    if (bought.length) {
      return el('div', { class: 'member', 'data-member': 'bought' }, [
        el('p', { class: 'member-h', text: 'Founding member' }),
        el('p', { class: 'small', style: 'margin:6px 0 0', text: 'You bought Afterstate on ' + date(bought[bought.length - 1].occurred_at) + '. Thank you for being one of the first.' + (co.environment === 'sandbox' ? ' (Sandbox test purchase.)' : '') })
      ]);
    }
    if (!co.buyVisible()) return null;
    var bm = msgEl();
    var buy = el('button', { type: 'button', class: 'bp', text: 'Buy now · $49', onclick: function () {
      bm.textContent = '';
      busy(buy, function () { return co.open(state.user).catch(function (e) { say(bm, errText(e)); }); });
    } });
    return el('div', { class: 'member', 'data-member': 'offer' }, [
      el('p', { class: 'member-h', text: 'Founding price' }),
      el('p', { class: 'small', style: 'margin:6px 0 12px', text: 'One payment of $49, with no subscription. The price goes up to $99 after launch.' + (co.environment === 'sandbox' ? ' Test mode: Paddle sandbox, use a test card.' : '') }),
      buy, bm
    ]);
  }

  // One settings row: what it is and why on the left, the control on the right. Stacks on phones.
  function setRow(title, desc, control, opts) {
    opts = opts || {};
    return el('section', { class: 'set' + (opts.cls ? ' ' + opts.cls : ''), 'data-set': opts.key || null }, [
      el('div', { class: 'set-l' }, [el('h2', {}, [title, opts.badge || null]), desc ? el('p', { class: 'small', text: desc }) : null]),
      el('div', { class: 'set-r' }, control)
    ]);
  }

  async function accountView() {
    var m = msgEl();
    var results = await Promise.all([membershipBox(), api.plan().catch(function () { return []; }), api.contacts().catch(function () { return []; }), api.profile()]);
    var member = results[0], items = results[1], contacts = results[2];
    state.profile = results[3] || state.profile;
    var p = state.profile || {};
    var name = (p.full_name || '').trim();
    var first = name.split(/\s+/)[0];
    var accepted = contacts.filter(function (c) { return c.status === 'accepted'; }).length;
    var next = p.last_checkin_at ? Date.parse(p.last_checkin_at) + (p.checkin_days || 60) * DAY : null;
    var isMember = member && member.getAttribute('data-member') === 'bought';
    var freeBadge = member && member.getAttribute('data-member') === 'free';

    // Who you are, at a glance, with the three things worth checking.
    var card = el('section', { class: 'acct', 'data-account': '' }, [
      el('div', { class: 'acct-id' }, [
        el('span', { class: 'acct-av', 'aria-hidden': 'true', text: (name || state.user.email).charAt(0).toUpperCase() }),
        el('div', { class: 'acct-who' }, [
          el('p', { class: 'acct-name', text: name || 'Name not added yet' }),
          el('p', { class: 'small', text: state.user.email })
        ]),
        isMember ? el('span', { class: 'status ok', text: 'Founding member' }) : freeBadge ? el('span', { class: 'status warn', text: 'Free plan' }) : null
      ]),
      el('div', { class: 'acct-facts' }, [
        el('a', { class: 'fact', href: '#/plan' }, [el('span', { class: 'num', text: 'Plan' }), el('b', { text: String(items.length) }), el('span', { class: 'small', text: items.length === 1 ? 'account with your wishes' : 'accounts with your wishes' })]),
        el('a', { class: 'fact', href: '#/contacts' }, [el('span', { class: 'num', text: 'Trusted contacts' }), el('b', { text: accepted + (contacts.length > accepted ? ' of ' + contacts.length : '') }), el('span', { class: 'small', text: contacts.length > accepted ? 'accepted so far' : accepted === 1 ? 'person can act for you' : 'people can act for you' })]),
        el('a', { class: 'fact', href: '#/checkin' }, [el('span', { class: 'num', text: 'Next check in' }), el('b', { text: next ? date(next) : 'Not set' }), el('span', { class: 'small', text: 'every ' + (p.checkin_days || 60) + ' days' })])
      ])
    ]);

    // Full name
    var input = el('input', { type: 'text', maxlength: '120', autocomplete: 'name', placeholder: 'Your full legal name', value: name, 'aria-label': 'Full name' });
    var nm = msgEl();
    var nb = el('button', { type: 'submit', class: 'bp bs', text: 'Save' });
    var nameForm = el('form', { class: 'set-form', 'data-name-form': '', onsubmit: function (e) {
      e.preventDefault();
      if (input.value.trim().length < 3) return say(nm, 'Please enter your full name.');
      busy(nb, async function () {
        try { await api.saveName(input.value.trim()); state.profile.full_name = input.value.trim(); say(nm, 'Saved. Your name goes into the letters your family sends.', true); }
        catch (err) { say(nm, errText(err)); }
      });
    } }, [el('div', { class: 'set-inline' }, [input, nb]), nm]);

    var del = el('button', { type: 'button', class: 'bl danger', text: 'Delete my account', onclick: function () {
      if (prompt('This deletes your plan, contacts and message for good. Type DELETE to confirm.') !== 'DELETE') return;
      busy(del, async function () { try { await api.deleteAccount(); state.user = null; location.href = '/'; } catch (err) { say(m, errText(err)); } });
    } });

    var nodes = header('Account', first ? h1('Hello,', first + '.') : h1('Your', 'account.'), 'Your details, membership and sign in, in one place.');
    nodes.push(card);
    var rows = el('div', { class: 'sets' }, [
      setRow('Full name', 'Platforms match requests to your legal name, so the letters use it. Your contacts see it in their invitation.', [nameForm],
        { key: 'name', cls: name ? '' : 'need', badge: name ? null : el('span', { class: 'status warn', text: 'Needed' }) }),
      member ? setRow('Membership', null, [member], { key: 'membership' }) : null,
      api.mode === 'supabase' ? setRow('Gifts and family', 'Give Afterstate to someone you love, or buy places for your family. Codes you bought, used or not, are listed here.',
        [el('div', { class: 'row' }, [el('a', { class: 'bl', href: '/gift', text: 'Give Afterstate' }), state.plan && state.plan.buyer ? el('a', { class: 'bl', href: '#/gifts', 'data-my-codes': '', text: 'My codes' }) : null])], { key: 'gifts' }) : null,
      setRow('Password', 'Sign in without waiting for an email. If you joined with an email link, you do not have one yet.', [el('a', { class: 'bl', href: '#/password', text: 'Set or change password' })], { key: 'password' }),
      setRow('This device', 'You stay signed in here until you log out. Log out on a shared or borrowed computer.', [el('button', { type: 'button', class: 'bl', 'data-logout': '', text: 'Log out', onclick: function () { logOut(); } })], { key: 'device' })
    ]);
    nodes.push(rows);
    nodes.push(el('section', { class: 'danger-zone' }, [
      el('div', { class: 'set-l' }, [el('h2', { text: 'Delete account' }), el('p', { class: 'small', text: 'This deletes your plan, contacts and message for good. It cannot be undone.' })]),
      el('div', { class: 'set-r' }, [del, m])
    ]));
    render(nodes, 'Account');
  }

  // ---------------------------------------------------------------- reviewers
  async function adminView() {
    if (!state.admin) return render(header('Review', h1('Not available', '')), 'Review');
    var list = await api.pendingReviews();
    var nodes = header('Review', h1('Pending', 'death reports.'), 'Two different reviewers: one checks the death record, the other checks that the requester is the named contact. Never store copies of documents. Record only the decision.');
    if (!state.settings.verification_enabled) nodes.push(el('p', { class: 'tip', text: 'Verification is switched off. No new reports can be made.' }));
    if (!list.length) nodes.push(el('p', { class: 'small', text: 'Nothing waiting.' }));
    list.forEach(function (r) {
      var note = el('input', { type: 'text', maxlength: '500', placeholder: 'Decision note, e.g. checked e-Devlet death record' });
      var m = msgEl();
      function act(check, approve) {
        return function (e) {
          if (!note.value.trim()) return say(m, 'Please write a short decision note.');
          busy(e.target, async function () { try { await api.review(r.id, check, approve, note.value.trim()); adminView(); } catch (err) { say(m, errText(err)); } });
        };
      }
      var c = r.contact || {};
      nodes.push(el('div', { class: 'box', 'data-request': r.id }, [
        el('div', { class: 'row between' }, [el('h2', { style: 'margin:0', text: 'Plan of ' + (c.owner_name || 'unnamed') }), el('span', { class: 'status warn', text: 'Reported ' + date(r.created_at) })]),
        el('p', { class: 'small', style: 'margin:8px 0 0', text: 'Reported by ' + (c.name || '?') + ' (' + (c.email || '?') + (c.relationship ? ', ' + c.relationship : '') + '). Decision possible after ' + date(r.available_at) + '.' }),
        el('p', { style: 'margin:10px 0 0;font-style:italic', text: r.statement || '' }),
        el('p', { class: 'small', style: 'margin:10px 0 0', text: 'Death record: ' + (r.death_verified_by ? 'confirmed' : 'not checked') + ' · Authority: ' + (r.authority_verified_by ? 'confirmed' : 'not checked') }),
        field('Decision note', note),
        el('div', { class: 'row', style: 'margin-top:12px' }, [
          el('button', { type: 'button', class: 'bl', text: 'Death record confirmed', disabled: !!r.death_verified_by, onclick: act('death', true) }),
          el('button', { type: 'button', class: 'bl', text: 'Authority confirmed', disabled: !!r.authority_verified_by, onclick: act('authority', true) }),
          el('button', { type: 'button', class: 'bl danger', text: 'Reject', onclick: act('death', false) })
        ]), m
      ]));
    });
    render(nodes, 'Review');
  }

  // ---------------------------------------------------------------- demo panel
  function drawDemo() {
    if (api.mode !== 'demo') return;
    var old = document.getElementById('demo'); if (old) old.remove();
    var box = el('details', { class: 'demo', id: 'demo', open: true }, [el('summary', { text: 'Demo mode · data stays in this browser' })]);
    var s = state.settings;
    box.appendChild(el('div', {}, [
      el('button', { type: 'button', text: 'Verification: ' + (s.verification_enabled ? 'on' : 'off'), onclick: function () { api.demo.settings({ verification_enabled: !s.verification_enabled }); boot(); } }),
      el('button', { type: 'button', text: 'Payments: ' + (s.payments_enabled ? 'on' : 'off'), onclick: function () { api.demo.settings({ payments_enabled: !s.payments_enabled }); boot(); } }),
      state.user ? el('button', { type: 'button', text: 'Make me a reviewer', onclick: function () { api.demo.makeMeAdmin(); boot(); } }) : null,
      state.user ? el('button', { type: 'button', 'data-demo-plan': '', text: 'Plan: ' + (isFree() ? 'free' : 'paid'), onclick: function () { api.demo.setFree(!isFree()); boot(); } }) : null,
      el('button', { type: 'button', text: '+30 days, daily check', 'data-skip': '30', onclick: function () { api.demo.skipDays(30); api.demo.runDaily(); route(); } }),
      el('button', { type: 'button', text: '+7 days, daily check', 'data-skip': '7', onclick: function () { api.demo.skipDays(7); api.demo.runDaily(); route(); } }),
      el('button', { type: 'button', text: 'Reset', onclick: function () { api.demo.reset(); location.href = '/app/?demo=1'; } })
    ]));
    box.appendChild(el('p', { style: 'margin:10px 0 4px', text: 'Sent emails' }));
    var out = api.demo.outbox();
    if (!out.length) box.appendChild(el('p', { text: 'None yet.' }));
    out.slice(0, 8).forEach(function (mm) {
      var linkMatch = mm.text.match(/https?:\/\/\S+/);
      box.appendChild(el('div', { class: 'mail' }, [el('div', { text: 'To ' + mm.to + ': ' + mm.subject }), linkMatch ? el('a', { href: linkMatch[0], text: linkMatch[0], 'data-mail-to': mm.to }) : null]));
    });
    document.body.appendChild(box);
  }

  // ---------------------------------------------------------------- router
  async function route() {
    var h = location.hash.replace(/^#\/?/, '');
    if (/^(access_token|error)=/.test(h)) {
      if (/^error=/.test(h)) {
        var p = new URLSearchParams(h);
        history.replaceState(null, '', location.pathname + location.search);
        return signInView(null, (p.get('error_description') || 'That link did not work.').replace(/\+/g, ' ') + ' Ask for a new one below.');
      }
      return; // Supabase is finishing the sign in; onAuth will route
    }
    var parts = h.split('/');
    var name = parts[0] || 'home';
    if (name === 'logout') return logOut();
    drawNav(name);
    if (name === 'give') { location.replace('/gift'); return; }
    if (!state.user) return name === 'invite'
      ? signInView('/' + h, 'Use the email address the invitation was sent to. New to Afterstate? Create an account first.', 'signup')
      : name === 'redeem' ? signInView('/' + h, 'Someone gave you Afterstate. Create a free account, or sign in, and your code unlocks the full plan.', 'signup')
      : name === 'signup' ? signInView(null, null, 'signup')
      : signInView(h ? '/' + h : null, null);
    try {
      if ((name === 'plan' || name === 'home') && !setupDone() && api.mode !== 'closed') {
        var first = await api.plan();
        if (!first.length && !(await api.contacts()).length) { go('setup'); return; }
        markSetupDone();
        await (name === 'home' ? homeView() : planView());
      }
      else if (name === 'home') await homeView();
      else if (name === 'plan') await planView();
      else if (name === 'setup') await setupView();
      else if (name === 'checkin') await checkinView();
      else if (name === 'signup') go('plan');
      else if (name === 'contacts') await contactsView();
      else if (name === 'message') await messageView();
      else if (name === 'preview') await previewView();
      else if (name === 'trusted') await trustedView();
      else if (name === 'invite') await inviteView(parts[1]);
      else if (name === 'handover') await handoverView(parts[1]);
      else if (name === 'redeem') await redeemView(decodeURIComponent(parts[1] || ''));
      else if (name === 'gifts') await giftsView();
      else if (name === 'account') await accountView();
      else if (name === 'set-password') setPasswordView(true);
      else if (name === 'password') setPasswordView(false);
      else if (name === 'admin') await adminView();
      else go('home');
    } catch (err) {
      render([el('p', { class: 'msg err', text: errText(err) })], 'Error');
    }
    drawDemo();
  }

  async function boot() {
    try { state.settings = (await api.settings()) || state.settings; } catch (e) { /* keep defaults */ }
    state.user = await api.user();
    if (state.user) {
      state.profile = await api.profile();
      state.admin = !!(await api.isAdmin());
      await loadPlanStatus();
      api.checkin().catch(function () {});
      var next = new URLSearchParams(location.search).get('next');
      if (next) {
        var q = new URLSearchParams(location.search); q.delete('next');
        var qs = q.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + '#' + next);
      }
      await drawAlerts();
    } else { state.profile = null; state.admin = false; state.plan = null; alerts.innerHTML = ''; }
    route();
  }

  if (api.mode === 'closed') {
    render(header('Afterstate', h1('Sign up', 'opens soon.'), 'Please come back in a little while.').concat([el('a', { class: 'bp', href: '/', text: 'Back to the home page' })]), 'Soon');
    return;
  }
  window.addEventListener('hashchange', route);
  api.onAuth(function (u) {
    var was = state.user && state.user.id;
    if ((u && u.id) !== was) boot();
  });
  boot();
})();
