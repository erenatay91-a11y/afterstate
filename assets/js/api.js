// One small data layer for the site and the app.
// Real mode talks to Supabase. Demo mode keeps everything in this browser's localStorage,
// so the full flow can be tried and tested without any account or key.
(function () {
  var cfg = window.AFTERSTATE_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var wantsDemo = params.get('demo') === '1' || sessionStorage.getItem('afterstate_demo') === '1';
  if (params.get('demo') === '0') { sessionStorage.removeItem('afterstate_demo'); wantsDemo = false; }
  var mode = wantsDemo || (!cfg.supabaseAnonKey && isLocal) ? 'demo' : (cfg.supabaseAnonKey ? 'supabase' : 'closed');
  if (mode === 'demo') sessionStorage.setItem('afterstate_demo', '1');

  function fail(msg) { var e = new Error(msg); e.userMessage = msg; throw e; }
  function clean(err) {
    var m = (err && (err.message || err.error_description)) || 'Something went wrong. Please try again.';
    if (/duplicate key|already exists/i.test(m)) m = 'That is already saved.';
    if (/invalid login credentials/i.test(m)) m = 'Email or password is not right. Try again, or reset your password.';
    else if (/email not confirmed/i.test(m)) m = 'Please confirm your email first. We sent you a link when you signed up.';
    else if (/user already registered/i.test(m)) m = 'This email already has an account. Sign in, or reset your password below if you do not have one yet.';
    else if (/password should be at least|weak password/i.test(m)) m = 'Please choose a password of at least 8 characters.';
    else if (/same password|different from the old/i.test(m)) m = 'Please choose a password you have not used here before.';
    else if (/rate limit|too many/i.test(m)) m = 'Too many tries. Please wait a few minutes and try again.';
    else if (/JWT|session/i.test(m) && !/Verification/.test(m)) m = 'Please sign in again.';
    return m;
  }
  function appUrl(hash) {
    var base = location.origin + '/app/';
    return base + (mode === 'demo' ? '?demo=1' : '') + (hash || '');
  }
  // Where a sign in link lands. The route goes in ?next= because Supabase puts its tokens in the #hash.
  function signInUrl(next, extra) {
    var q = new URLSearchParams(extra || {});
    if (mode === 'demo') q.set('demo', '1');
    if (next) q.set('next', next);
    var qs = q.toString();
    return location.origin + '/app/' + (qs ? '?' + qs : '');
  }

  // -------------------------------------------------------------------------
  // Supabase
  // -------------------------------------------------------------------------
  function supabaseApi() {
    var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
    });
    async function run(q) {
      var r = await q;
      if (r.error) fail(clean(r.error));
      return r.data;
    }
    async function uid() {
      var r = await sb.auth.getSession();
      var s = r.data && r.data.session;
      return s ? s.user : null;
    }
    async function notify(payload) {
      // Mail is best effort: the record is already saved even if a mail fails.
      try {
        var r = await sb.functions.invoke('notify', { body: payload });
        if (r.error) return { sent: false, reason: clean(r.error) };
        return r.data || { sent: true };
      } catch (e) { return { sent: false, reason: clean(e) }; }
    }
    return {
      mode: 'supabase',
      appUrl: appUrl,
      joinWaitlist: function (email, source) {
        return run(sb.from('waitlist').insert({ email: email, consent: true, source: source || null })).catch(function (e) {
          if (/already saved/.test(e.message)) return null; // already on the list: treat as success
          throw e;
        });
      },
      settings: async function () { return (await run(sb.from('app_settings').select('*').eq('id', 1).single())); },
      sendMagicLink: function (email, next) {
        return run(sb.auth.signInWithOtp({ email: email, options: { emailRedirectTo: signInUrl(next), shouldCreateUser: true } }));
      },
      // Email and password. With email confirmation on, a new account has no session until the link is clicked.
      signUp: async function (email, password, next) {
        var r = await sb.auth.signUp({ email: email, password: password, options: { emailRedirectTo: signInUrl(next) } });
        if (r.error) fail(clean(r.error));
        // For an email that is already registered, Supabase sends no mail and returns a user with no identities.
        var u = r.data && r.data.user;
        if (u && Array.isArray(u.identities) && u.identities.length === 0) fail('This email already has an account. Sign in, or reset your password below if you do not have one yet.');
        return { confirm: !r.data.session };
      },
      signInWithPassword: function (email, password) {
        return run(sb.auth.signInWithPassword({ email: email, password: password }));
      },
      sendPasswordReset: function (email) {
        return run(sb.auth.resetPasswordForEmail(email, { redirectTo: signInUrl('/set-password') }));
      },
      setPassword: function (password) { return run(sb.auth.updateUser({ password: password })); },
      user: uid,
      onAuth: function (cb) { sb.auth.onAuthStateChange(function (_e, s) { cb(s ? s.user : null); }); },
      signOut: function () { return sb.auth.signOut(); },
      profile: async function () { var u = await uid(); return run(sb.from('profiles').select('*').eq('id', u.id).single()); },
      saveName: async function (name) { var u = await uid(); return run(sb.from('profiles').update({ full_name: name }).eq('id', u.id)); },
      checkin: function () { return run(sb.rpc('checkin')); },
      saveCheckinSettings: async function (days, grace) { var u = await uid(); return run(sb.from('profiles').update({ checkin_days: days, grace_days: grace }).eq('id', u.id)); },
      checkinByToken: function (token) { return run(sb.rpc('checkin_by_token', { p_token: token })); },
      contactAlerts: function () { return run(sb.rpc('contact_alerts')); },
      contactConfirmsOk: function (ownerId) { return run(sb.rpc('contact_confirms_ok', { p_owner: ownerId })); },
      plan: async function () { var u = await uid(); return run(sb.from('plan_items').select('*').eq('owner_id', u.id).order('created_at')); },
      savePlanItem: async function (item) {
        var u = await uid();
        var row = { platform_id: item.platform_id, outcome: item.outcome, account_hint: item.account_hint || null, note: item.note || null };
        if (item.custom_name) row.custom_name = item.custom_name;
        var existing = await run(sb.from('plan_items').select('id').eq('owner_id', u.id).eq('platform_id', item.platform_id));
        if (existing.length) {
          var upd = { outcome: row.outcome, account_hint: row.account_hint, note: row.note, updated_at: new Date().toISOString() };
          if (row.custom_name) upd.custom_name = row.custom_name;
          return run(sb.from('plan_items').update(upd).eq('id', existing[0].id));
        }
        return run(sb.from('plan_items').insert(row));
      },
      removePlanItem: async function (platformId) { var u = await uid(); return run(sb.from('plan_items').delete().eq('owner_id', u.id).eq('platform_id', platformId)); },
      message: async function () { var u = await uid(); var r = await run(sb.from('final_messages').select('*').eq('owner_id', u.id)); return r[0] || null; },
      saveMessage: async function (body) {
        var u = await uid();
        var r = await run(sb.from('final_messages').select('owner_id').eq('owner_id', u.id));
        if (r.length) return run(sb.from('final_messages').update({ body: body, updated_at: new Date().toISOString() }).eq('owner_id', u.id));
        return run(sb.from('final_messages').insert({ body: body }));
      },
      // Personal messages: one for each trusted contact. Each contact reads only their own, after release.
      personalMessages: async function () {
        var u = await uid();
        try { return await run(sb.from('personal_messages').select('contact_id,body,updated_at').eq('owner_id', u.id)); }
        catch (e) { return []; } // table not created yet in this project
      },
      savePersonalMessage: async function (contactId, body) {
        var u = await uid();
        body = (body || '').trim();
        if (!body) return run(sb.from('personal_messages').delete().eq('owner_id', u.id).eq('contact_id', contactId));
        var r = await run(sb.from('personal_messages').select('contact_id').eq('owner_id', u.id).eq('contact_id', contactId));
        if (r.length) return run(sb.from('personal_messages').update({ body: body }).eq('owner_id', u.id).eq('contact_id', contactId));
        return run(sb.from('personal_messages').insert({ contact_id: contactId, body: body }));
      },
      contacts: async function () { var u = await uid(); return run(sb.from('contacts').select('id,name,email,relationship,status,invited_at,accepted_at,invite_sent_at').eq('owner_id', u.id).order('invited_at')); },
      addContact: async function (c) {
        var rows = await run(sb.from('contacts').insert({ name: c.name, email: c.email, relationship: c.relationship || null }).select('id'));
        var mail = await notify({ type: 'invite', contact_id: rows[0].id });
        return { id: rows[0].id, mail: mail };
      },
      resendInvite: async function (id) {
        await run(sb.rpc('reinvite_contact', { p_contact: id }));
        return { mail: await notify({ type: 'invite', contact_id: id }) };
      },
      revokeContact: function (id) { return run(sb.rpc('revoke_contact', { p_contact: id })); },
      removeContact: function (id) { return run(sb.from('contacts').delete().eq('id', id)); },
      invitesForMe: async function () {
        var u = await uid();
        var rows = await run(sb.from('contacts').select('id,owner_id,owner_name,relationship,status,invite_token,email,contact_user_id').neq('owner_id', u.id).in('status', ['invited', 'accepted']));
        var email = (u.email || '').toLowerCase();
        return rows.filter(function (c) {
          return (c.status === 'invited' && (c.email || '').toLowerCase() === email) || (c.status === 'accepted' && c.contact_user_id === u.id);
        });
      },
      inviteByToken: async function (token) {
        var r = await run(sb.from('contacts').select('id,owner_id,owner_name,status,email').eq('invite_token', token));
        return r[0] || null;
      },
      acceptInvite: function (token) { return run(sb.rpc('accept_invite', { p_token: token })); },
      declineInvite: function (token) { return run(sb.rpc('decline_invite', { p_token: token })); },
      requestRelease: async function (ownerId, statement) {
        var id = await run(sb.rpc('request_release', { p_owner: ownerId, p_statement: statement }));
        await notify({ type: 'release_requested', request_id: id });
        return id;
      },
      requestsAboutMe: async function () { var u = await uid(); return run(sb.from('release_requests').select('*').eq('owner_id', u.id).order('created_at', { ascending: false })); },
      myRequests: async function () { var u = await uid(); return run(sb.from('release_requests').select('*').eq('requested_by', u.id).order('created_at', { ascending: false })); },
      cancelRelease: function (id) { return run(sb.rpc('cancel_release', { p_request: id })); },
      released: async function (ownerId) {
        var ok = await run(sb.rpc('is_released', { p_owner: ownerId }));
        if (!ok) return null;
        // Only the name: since the 20261217090000 migration a contact cannot read the rest of the owner's profile.
        var ownerName = await run(sb.rpc('released_owner_name', { p_owner: ownerId }));
        var items = await run(sb.from('plan_items').select('*').eq('owner_id', ownerId).order('created_at'));
        var msg = await run(sb.from('final_messages').select('body').eq('owner_id', ownerId));
        // The database returns only the message written for the person who is signed in.
        var personal = [];
        try { personal = await run(sb.from('personal_messages').select('body').eq('owner_id', ownerId)); } catch (e) { personal = []; }
        return { ownerName: ownerName, items: items, message: msg[0] ? msg[0].body : '', personal: personal[0] ? personal[0].body : '' };
      },
      isAdmin: function () { return run(sb.rpc('is_admin')); },
      // Paid or free, the free account limit and when an unpaid free plan would be deleted. Decided in the database.
      planStatus: function () { return run(sb.rpc('my_plan_status')); },
      // Your own completed purchases in one Paddle environment (sandbox or production). Written only by the paddle-webhook function.
      // Gifts and family plans are kept apart: they make codes for other people, not a plan for the buyer.
      purchases: async function (env) {
        var u = await uid(); if (!u) return [];
        var rows = await run(sb.from('purchases').select('*').eq('user_id', u.id).eq('environment', env).order('occurred_at', { ascending: false }));
        return rows.filter(function (r) { return (r.kind || 'self') === 'self'; });
      },
      // Gift and family purchases, each with the codes it made.
      myGifts: async function (env) {
        var u = await uid(); if (!u) return [];
        var res = await Promise.all([
          run(sb.from('purchases').select('*').eq('user_id', u.id).eq('environment', env).in('kind', ['gift', 'family']).order('occurred_at', { ascending: false })),
          run(sb.from('plan_codes').select('code,transaction_id,seat,kind,environment,redeemed_at,revoked_at,created_at').eq('buyer_id', u.id).order('seat'))
        ]);
        return res[0].map(function (p) { return Object.assign({}, p, { codes: res[1].filter(function (c) { return c.transaction_id === p.transaction_id; }) }); });
      },
      // Uses a gift or family code for the signed in account. The paddle-webhook function checks it.
      redeemCode: async function (code) {
        var r0 = await sb.auth.getSession();
        var s = r0.data && r0.data.session;
        if (!s) fail('Please sign in again.');
        var res;
        try {
          res = await fetch(cfg.supabaseUrl + '/functions/v1/paddle-webhook/redeem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.access_token, apikey: cfg.supabaseAnonKey },
            body: JSON.stringify({ code: String(code || '') })
          });
        } catch (e) { fail('Could not reach Afterstate. Check your connection and try again.'); }
        var body = {};
        try { body = await res.json(); } catch (e) { body = {}; }
        if (!res.ok || !body.ok) fail(body.error || 'The code could not be used just now. Please try again.');
        return body;
      },
      pendingReviews: async function () {
        var reqs = await run(sb.from('release_requests').select('*').eq('status', 'pending').order('created_at'));
        var ids = reqs.map(function (r) { return r.contact_id; });
        var contacts = ids.length ? await run(sb.from('contacts').select('id,name,email,relationship,owner_name').in('id', ids)) : [];
        return reqs.map(function (r) { return Object.assign({}, r, { contact: contacts.find(function (c) { return c.id === r.contact_id; }) || {} }); });
      },
      review: function (id, check, approve, note) { return run(sb.rpc('review_release', { p_request: id, p_check: check, p_approve: approve, p_note: note })); },
      deleteAccount: async function () { await run(sb.rpc('delete_my_account')); await sb.auth.signOut(); }
    };
  }

  // -------------------------------------------------------------------------
  // Demo: same rules as the database, kept in localStorage
  // -------------------------------------------------------------------------
  function demoApi() {
    var KEY = 'afterstate_demo_db';
    function load() {
      try { var d = JSON.parse(localStorage.getItem(KEY)); if (d) return d; } catch (e) { /* start fresh */ }
      return { users: [], session: null, waitlist: [], profiles: {}, plan: [], messages: {}, contacts: [], requests: [], admins: [],
        settings: { verification_enabled: false, payments_enabled: false, waiting_days: 0 }, outbox: [], free: {} };
    }
    function save(d) { localStorage.setItem(KEY, JSON.stringify(d)); }
    function id() { return 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
    function now() { return new Date().toISOString(); }
    function me(d) { var u = d.users.find(function (x) { return x.id === d.session; }); if (!u) fail('Please sign in again.'); return u; }
    function validEmail(e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e || ''); }
    function isAdmin(d, u) { return d.admins.indexOf(u.id) >= 0; }
    // Demo people have the full plan unless the demo panel switches them to the free plan.
    var FREE_LIMIT = 3, FREE_DAYS = 30;
    function isMember(d, uid) { return d.admins.indexOf(uid) >= 0 || !(d.free || {})[uid]; }
    var FREE_CONTACTS = 'Trusted contacts come with the full plan. Buy Afterstate to invite someone.';
    function isReleased(d, ownerId, u) {
      return d.requests.some(function (r) {
        return r.owner_id === ownerId && r.status === 'verified' &&
          d.contacts.some(function (c) { return c.owner_id === ownerId && c.status === 'accepted' && c.contact_user_id === u.id; });
      });
    }
    function newProfile(uid) {
      return { id: uid, full_name: null, last_checkin_at: now(), free_started_at: now(), checkin_days: 60, grace_days: 14, checkin_token: id(),
        checkin_reminders: 0, contacts_alerted_at: null, ok_confirmed_by: null };
    }
    function resetCheckin(p) { p.last_checkin_at = now(); p.checkin_reminders = 0; p.contacts_alerted_at = null; p.ok_confirmed_by = null; }
    function aliveUrl(token) { return location.origin + '/alive?' + (mode === 'demo' ? 'demo=1&' : '') + 't=' + token; }
    // Same steps as checkin_due() in the database.
    function runDaily(d) {
      var day = 864e5;
      Object.keys(d.profiles).forEach(function (uid) {
        var p = d.profiles[uid]; var u = d.users.find(function (x) { return x.id === uid; });
        if (!u || p.contacts_alerted_at || !isMember(d, uid)) return;
        if (d.requests.some(function (r) { return r.owner_id === uid && r.status === 'verified'; })) return;
        var due = Date.parse(p.last_checkin_at) + p.checkin_days * day;
        var t = Date.now();
        if (t < due) return;
        if (p.checkin_reminders === 0 || (p.checkin_reminders === 1 && t >= due + p.grace_days * day / 2)) {
          p.checkin_reminders += 1;
          mail(d, u.email, 'Are you still there? A quick check from Afterstate', aliveUrl(p.checkin_token));
        } else if (p.checkin_reminders >= 2 && t >= due + p.grace_days * day) {
          p.checkin_reminders = 3; p.contacts_alerted_at = now();
          var cs = d.contacts.filter(function (c) { return c.owner_id === uid && c.status === 'accepted'; });
          cs.forEach(function (c) { mail(d, c.email, 'Can you check on ' + (p.full_name || 'your friend') + '?', appUrl('#/trusted')); });
          mail(d, u.email, 'We asked your trusted contacts to check on you', aliveUrl(p.checkin_token));
        }
      });
    }
    function mail(d, to, subject, text) { d.outbox.unshift({ to: to, subject: subject, text: text, at: now() }); }
    var listeners = [];
    function emit(d) { var u = d.users.find(function (x) { return x.id === d.session; }) || null; listeners.forEach(function (cb) { cb(u); }); }

    // Sign in from a demo "magic link"
    var loginEmail = params.get('demo_login');
    if (loginEmail) {
      var d0 = load();
      var u0 = d0.users.find(function (x) { return x.email === loginEmail; });
      if (!u0) { u0 = { id: id(), email: loginEmail }; d0.users.push(u0); d0.profiles[u0.id] = newProfile(u0.id); }
      u0.confirmed = true; d0.session = u0.id; save(d0);
      params.delete('demo_login');
      var rest = params.toString();
      history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    }

    async function tx(fn) { var d = load(); var r = fn(d); save(d); return r; }

    return {
      mode: 'demo',
      appUrl: appUrl,
      joinWaitlist: function (email, source) {
        return tx(function (d) {
          if (!validEmail(email)) fail('Please enter a valid email address.');
          if (!d.waitlist.some(function (w) { return w.email === email.toLowerCase(); })) d.waitlist.push({ email: email.toLowerCase(), source: source, at: now() });
        });
      },
      settings: function () { return tx(function (d) { return Object.assign({}, d.settings); }); },
      sendMagicLink: function (email, next) {
        return tx(function (d) {
          if (!validEmail(email)) fail('Please enter a valid email address.');
          mail(d, email.toLowerCase(), 'Your Afterstate sign in link', signInUrl(next, { demo_login: email.toLowerCase() }));
        });
      },
      // Demo only: passwords sit in this browser's localStorage. Real mode never sees or stores a password.
      signUp: function (email, password, next) {
        return tx(function (d) {
          email = (email || '').toLowerCase();
          if (!validEmail(email)) fail('Please enter a valid email address.');
          if ((password || '').length < 8) fail('Please choose a password of at least 8 characters.');
          var u = d.users.find(function (x) { return x.email === email; });
          if (u && u.confirmed !== false) fail('This email already has an account. Sign in, or reset your password below if you do not have one yet.');
          if (!u) { u = { id: id(), email: email }; d.users.push(u); d.profiles[u.id] = newProfile(u.id); }
          u.password = password; u.confirmed = false;
          mail(d, email, 'Confirm your Afterstate account', signInUrl(next, { demo_login: email }));
          return { confirm: true };
        });
      },
      signInWithPassword: function (email, password) {
        return tx(function (d) {
          var u = d.users.find(function (x) { return x.email === (email || '').toLowerCase(); });
          if (!u || !u.password || u.password !== password) fail('Email or password is not right. Try again, or reset your password.');
          if (u.confirmed === false) fail('Please confirm your email first. We sent you a link when you signed up.');
          d.session = u.id;
        }).then(function () { emit(load()); });
      },
      sendPasswordReset: function (email) {
        return tx(function (d) {
          email = (email || '').toLowerCase();
          if (!validEmail(email)) fail('Please enter a valid email address.');
          if (d.users.some(function (x) { return x.email === email; })) mail(d, email, 'Reset your Afterstate password', signInUrl('/set-password', { demo_login: email }));
        });
      },
      setPassword: function (password) {
        return tx(function (d) {
          if ((password || '').length < 8) fail('Please choose a password of at least 8 characters.');
          me(d).password = password;
        });
      },
      user: function () { return tx(function (d) { return d.users.find(function (x) { return x.id === d.session; }) || null; }); },
      onAuth: function (cb) { listeners.push(cb); },
      signOut: function () { return tx(function (d) { d.session = null; }).then(function () { emit(load()); }); },
      profile: function () { return tx(function (d) { return Object.assign({}, d.profiles[me(d).id]); }); },
      saveName: function (name) { return tx(function (d) { d.profiles[me(d).id].full_name = (name || '').slice(0, 120); }); },
      checkin: function () { return tx(function (d) { resetCheckin(d.profiles[me(d).id]); }); },
      saveCheckinSettings: function (days, grace) {
        return tx(function (d) {
          if ([30, 60, 90, 180].indexOf(days) < 0 || [7, 14, 30].indexOf(grace) < 0) fail('Please pick one of the offered periods.');
          var p = d.profiles[me(d).id]; p.checkin_days = days; p.grace_days = grace;
        });
      },
      checkinByToken: function (token) {
        return tx(function (d) {
          var uid = Object.keys(d.profiles).find(function (k) { return d.profiles[k].checkin_token === token; });
          if (!token || !uid) fail('This link was already used or is too old');
          var p = d.profiles[uid]; resetCheckin(p); p.checkin_token = id();
          return p.last_checkin_at;
        });
      },
      contactAlerts: function () {
        return tx(function (d) {
          var u = me(d);
          return d.contacts.filter(function (c) { return c.contact_user_id === u.id && c.status === 'accepted' && d.profiles[c.owner_id] && d.profiles[c.owner_id].contacts_alerted_at; })
            .map(function (c) { var p = d.profiles[c.owner_id]; return { owner_id: c.owner_id, owner_name: p.full_name, alerted_at: p.contacts_alerted_at, last_checkin_at: p.last_checkin_at }; });
        });
      },
      contactConfirmsOk: function (ownerId) {
        return tx(function (d) {
          var u = me(d);
          var c = d.contacts.find(function (x) { return x.owner_id === ownerId && x.contact_user_id === u.id && x.status === 'accepted'; });
          if (!c) fail('You are not a trusted contact for this plan');
          var p = d.profiles[ownerId];
          if (!p || !p.contacts_alerted_at) fail('Nobody asked about this plan');
          resetCheckin(p); p.ok_confirmed_by = c.name;
        });
      },
      plan: function () { return tx(function (d) { var u = me(d); return d.plan.filter(function (p) { return p.owner_id === u.id; }); }); },
      savePlanItem: function (item) {
        return tx(function (d) {
          var u = me(d);
          var p = d.plan.find(function (x) { return x.owner_id === u.id && x.platform_id === item.platform_id; });
          if (!p && !isMember(d, u.id) && d.plan.filter(function (x) { return x.owner_id === u.id; }).length >= FREE_LIMIT) {
            fail('The free plan holds up to ' + FREE_LIMIT + ' accounts. Buy Afterstate to add more.');
          }
          if (!p) { p = { id: id(), owner_id: u.id, platform_id: item.platform_id, created_at: now() }; d.plan.push(p); }
          p.outcome = item.outcome; p.account_hint = item.account_hint || null; p.note = item.note || null; p.updated_at = now();
          if (item.custom_name) p.custom_name = String(item.custom_name).slice(0, 80);
        });
      },
      removePlanItem: function (pid) { return tx(function (d) { var u = me(d); d.plan = d.plan.filter(function (x) { return !(x.owner_id === u.id && x.platform_id === pid); }); }); },
      message: function () { return tx(function (d) { var m = d.messages[me(d).id]; return m ? { body: m } : null; }); },
      saveMessage: function (body) { return tx(function (d) { d.messages[me(d).id] = (body || '').slice(0, 5000); }); },
      personalMessages: function () {
        return tx(function (d) {
          var u = me(d); d.personal = d.personal || {};
          return d.contacts.filter(function (c) { return c.owner_id === u.id && d.personal[c.id]; })
            .map(function (c) { return { contact_id: c.id, body: d.personal[c.id].body, updated_at: d.personal[c.id].updated_at }; });
        });
      },
      savePersonalMessage: function (cid, body) {
        return tx(function (d) {
          var u = me(d); d.personal = d.personal || {};
          var c = d.contacts.find(function (x) { return x.id === cid && x.owner_id === u.id; });
          if (!c) fail('That trusted contact is not in your plan');
          body = (body || '').trim();
          if (!body) { delete d.personal[cid]; return; }
          if (body.length > 2000) fail('Please keep each message under 2000 characters.');
          d.personal[cid] = { body: body, updated_at: now() };
        });
      },
      contacts: function () { return tx(function (d) { var u = me(d); return d.contacts.filter(function (c) { return c.owner_id === u.id; }); }); },
      addContact: function (c) {
        return tx(function (d) {
          var u = me(d);
          var email = (c.email || '').toLowerCase();
          if (!validEmail(email)) fail('Please enter a valid email address.');
          if (!isMember(d, u.id)) fail(FREE_CONTACTS);
          if (email === u.email) fail('You cannot add yourself as a trusted contact');
          if (d.contacts.filter(function (x) { return x.owner_id === u.id; }).length >= 10) fail('A plan can have at most 10 trusted contacts');
          if (d.contacts.some(function (x) { return x.owner_id === u.id && x.email === email; })) fail('That is already saved.');
          var row = { id: id(), owner_id: u.id, owner_name: d.profiles[u.id].full_name, name: c.name, email: email, relationship: c.relationship || null,
            status: 'invited', invite_token: id(), contact_user_id: null, invited_at: now(), invite_sent_at: now() };
          d.contacts.push(row);
          mail(d, email, (row.owner_name || 'Someone') + ' named you as a trusted contact', appUrl('#/invite/' + row.invite_token));
          return { id: row.id, mail: { sent: true } };
        });
      },
      resendInvite: function (cid) {
        return tx(function (d) {
          var u = me(d); var c = d.contacts.find(function (x) { return x.id === cid && x.owner_id === u.id; });
          if (!c) fail('Contact not found');
          if (!isMember(d, u.id)) fail(FREE_CONTACTS);
          c.status = 'invited'; c.contact_user_id = null; c.invite_token = id(); c.invite_sent_at = now();
          mail(d, c.email, (c.owner_name || 'Someone') + ' named you as a trusted contact', appUrl('#/invite/' + c.invite_token));
          return { mail: { sent: true } };
        });
      },
      revokeContact: function (cid) {
        return tx(function (d) {
          var u = me(d); var c = d.contacts.find(function (x) { return x.id === cid && x.owner_id === u.id; });
          if (!c) fail('Contact not found');
          c.status = 'revoked'; c.contact_user_id = null; c.invite_token = id();
          d.requests.forEach(function (r) { if (r.contact_id === cid && r.status === 'pending') r.status = 'cancelled'; });
        });
      },
      removeContact: function (cid) {
        return tx(function (d) {
          var u = me(d);
          if (d.contacts.some(function (x) { return x.id === cid && x.owner_id === u.id; }) && d.personal) delete d.personal[cid];
          d.contacts = d.contacts.filter(function (x) { return !(x.id === cid && x.owner_id === u.id); });
        });
      },
      invitesForMe: function () {
        return tx(function (d) {
          var u = me(d);
          return d.contacts.filter(function (c) {
            return c.owner_id !== u.id && ((c.status === 'invited' && c.email === u.email) || (c.status === 'accepted' && c.contact_user_id === u.id));
          });
        });
      },
      inviteByToken: function (token) {
        return tx(function (d) {
          var u = me(d); var c = d.contacts.find(function (x) { return x.invite_token === token; });
          if (!c || (c.email !== u.email && c.owner_id !== u.id)) return null;
          return c;
        });
      },
      acceptInvite: function (token) {
        return tx(function (d) {
          var u = me(d); var c = d.contacts.find(function (x) { return x.invite_token === token; });
          if (!c || ['invited', 'accepted'].indexOf(c.status) < 0) fail('This invitation is no longer valid');
          if (c.email !== u.email) fail('Sign in with the email address the invitation was sent to');
          c.status = 'accepted'; c.contact_user_id = u.id; c.accepted_at = c.accepted_at || now();
        });
      },
      declineInvite: function (token) {
        return tx(function (d) {
          var u = me(d); var c = d.contacts.find(function (x) { return x.invite_token === token && x.email === u.email; });
          if (!c) fail('This invitation is no longer valid');
          c.status = 'declined'; c.contact_user_id = null;
        });
      },
      requestRelease: function (ownerId, statement) {
        return tx(function (d) {
          var u = me(d);
          if (!d.settings.verification_enabled) fail('Verification is not open yet');
          var c = d.contacts.find(function (x) { return x.owner_id === ownerId && x.contact_user_id === u.id && x.status === 'accepted'; });
          if (!c) fail('You are not a trusted contact for this plan');
          if (d.requests.some(function (r) { return r.owner_id === ownerId && r.status === 'pending'; })) fail('A request is already open for this plan.');
          var r = { id: id(), owner_id: ownerId, contact_id: c.id, requested_by: u.id, statement: (statement || '').slice(0, 1000), status: 'pending',
            available_at: new Date(Date.now() + d.settings.waiting_days * 864e5).toISOString(), created_at: now() };
          d.requests.push(r);
          var owner = d.users.find(function (x) { return x.id === ownerId; });
          if (owner) mail(d, owner.email, 'Someone reported your death on Afterstate', 'If you are reading this, sign in and cancel the request: ' + appUrl('#/plan'));
          return r.id;
        });
      },
      requestsAboutMe: function () { return tx(function (d) { var u = me(d); return d.requests.filter(function (r) { return r.owner_id === u.id; }).reverse(); }); },
      myRequests: function () { return tx(function (d) { var u = me(d); return d.requests.filter(function (r) { return r.requested_by === u.id; }).reverse(); }); },
      cancelRelease: function (rid) {
        return tx(function (d) {
          var u = me(d); var r = d.requests.find(function (x) { return x.id === rid && x.owner_id === u.id && x.status === 'pending'; });
          if (!r) fail('Request not found');
          r.status = 'cancelled'; r.decision_note = 'Cancelled by the plan owner';
          resetCheckin(d.profiles[u.id]);
        });
      },
      released: function (ownerId) {
        return tx(function (d) {
          var u = me(d);
          if (!isReleased(d, ownerId, u)) return null;
          return { ownerName: d.profiles[ownerId] && d.profiles[ownerId].full_name,
            items: d.plan.filter(function (p) { return p.owner_id === ownerId; }), message: d.messages[ownerId] || '',
            personal: (function () {
              var c = d.contacts.find(function (x) { return x.owner_id === ownerId && x.contact_user_id === u.id && x.status === 'accepted'; });
              return c && d.personal && d.personal[c.id] ? d.personal[c.id].body : '';
            })() };
        });
      },
      isAdmin: function () { return tx(function (d) { return isAdmin(d, me(d)); }); },
      planStatus: function () {
        return tx(function (d) {
          var u = me(d); var p = d.profiles[u.id] || {};
          var start = Date.parse(p.free_started_at || now());
          return { member: isMember(d, u.id), admin: isAdmin(d, u), purchased_at: null, purchase_environment: null,
            free_account_limit: FREE_LIMIT, free_days: FREE_DAYS,
            accounts: d.plan.filter(function (x) { return x.owner_id === u.id; }).length,
            free_started_at: new Date(start).toISOString(), delete_on: new Date(start + FREE_DAYS * 864e5).toISOString(),
            keeps_account: d.contacts.some(function (c) { return c.contact_user_id === u.id && c.status === 'accepted'; }) };
        });
      },
      purchases: function () { return Promise.resolve([]); }, // demo mode never takes payments
      myGifts: function () { return Promise.resolve([]); },
      redeemCode: function () { var t = 'Gift codes work on the live site, not in the demo.'; return Promise.reject(Object.assign(new Error(t), { userMessage: t })); },
      pendingReviews: function () {
        return tx(function (d) {
          if (!isAdmin(d, me(d))) return [];
          return d.requests.filter(function (r) { return r.status === 'pending'; }).map(function (r) {
            return Object.assign({}, r, { contact: d.contacts.find(function (c) { return c.id === r.contact_id; }) || {} });
          });
        });
      },
      review: function (rid, check, approve, note) {
        return tx(function (d) {
          var u = me(d);
          if (!isAdmin(d, u)) fail('Not allowed');
          var r = d.requests.find(function (x) { return x.id === rid; });
          if (!r || r.status !== 'pending') fail('Request is not pending');
          if (!approve) { r.status = 'rejected'; r.decision_note = note; return 'rejected'; }
          if (Date.now() < Date.parse(r.available_at)) fail('The waiting period has not ended');
          if (check === 'death') { if (r.authority_verified_by === u.id) fail('A second reviewer must confirm this'); r.death_verified_by = u.id; }
          else { if (r.death_verified_by === u.id) fail('A second reviewer must confirm this'); r.authority_verified_by = u.id; }
          if (r.death_verified_by && r.authority_verified_by) { r.status = 'verified'; r.decision_note = note; }
          return r.status;
        });
      },
      deleteAccount: function () {
        return tx(function (d) {
          var u = me(d);
          d.users = d.users.filter(function (x) { return x.id !== u.id; });
          delete d.profiles[u.id]; delete d.messages[u.id];
          d.plan = d.plan.filter(function (x) { return x.owner_id !== u.id; });
          var mine = d.contacts.filter(function (x) { return x.owner_id === u.id; }).map(function (x) { return x.id; });
          if (d.personal) mine.forEach(function (cid) { delete d.personal[cid]; });
          d.contacts = d.contacts.filter(function (x) { return x.owner_id !== u.id; });
          d.contacts.forEach(function (x) { if (x.contact_user_id === u.id) { x.contact_user_id = null; } });
          d.requests = d.requests.filter(function (r) { return r.owner_id !== u.id && mine.indexOf(r.contact_id) < 0; });
          d.session = null;
        }).then(function () { emit(load()); });
      },
      // Demo only helpers, shown in the demo panel
      demo: {
        outbox: function () { return load().outbox; },
        settings: function (patch) { var d = load(); Object.assign(d.settings, patch); save(d); },
        // Moves time forward for every plan in this browser, then runs the daily check.
        skipDays: function (days) {
          var d = load(); var ms = days * 864e5;
          Object.keys(d.profiles).forEach(function (k) {
            var p = d.profiles[k]; p.last_checkin_at = new Date(Date.parse(p.last_checkin_at) - ms).toISOString();
            if (p.free_started_at) p.free_started_at = new Date(Date.parse(p.free_started_at) - ms).toISOString();
          });
          save(d);
        },
        runDaily: function () { var d = load(); runDaily(d); save(d); },
        // Switches the signed in demo person between the full plan and the free plan.
        setFree: function (on) { var d = load(); var u = me(d); d.free = d.free || {}; if (on) d.free[u.id] = true; else delete d.free[u.id]; save(d); },
        makeMeAdmin: function () { var d = load(); var u = me(d); if (d.admins.indexOf(u.id) < 0) d.admins.push(u.id); save(d); },
        reset: function () { localStorage.removeItem(KEY); }
      }
    };
  }

  function closedApi() {
    var msg = 'Sign up opens soon.';
    function no() { return Promise.reject(Object.assign(new Error(msg), { userMessage: msg })); }
    return { mode: 'closed', appUrl: appUrl, joinWaitlist: no, sendMagicLink: no, checkinByToken: no, settings: function () { return Promise.resolve({ verification_enabled: false, payments_enabled: false }); },
      user: function () { return Promise.resolve(null); }, onAuth: function () {}, purchases: function () { return Promise.resolve([]); } };
  }

  window.AfterstateApi = mode === 'supabase' ? supabaseApi() : mode === 'demo' ? demoApi() : closedApi();
  if (mode === 'closed') console.warn('Afterstate: add the Supabase anon key in assets/js/config.js to open sign up.');
})();
