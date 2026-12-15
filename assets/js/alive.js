// The page behind the "I'm still here" button in a check in email.
// It needs a click on purpose: mail scanners open links, and an open alone must not count as a check in.
(function () {
  var api = window.AfterstateApi;
  var token = new URLSearchParams(location.search).get('t') || '';
  var btn = document.getElementById('alive-btn');
  var msg = document.getElementById('alive-msg');
  // Keep the token out of the address bar and the history once it is read.
  history.replaceState(null, '', location.pathname + (api.mode === 'demo' ? '?demo=1' : ''));
  if (!/^[0-9a-z-]{8,40}$/i.test(token)) {
    btn.hidden = true;
    msg.className = 'msg err';
    msg.textContent = 'This link is missing a part. Sign in instead, which counts as a check in.';
    return;
  }
  btn.addEventListener('click', async function () {
    btn.disabled = true;
    try {
      await api.checkinByToken(token);
      btn.hidden = true;
      msg.className = 'msg ok';
      msg.textContent = 'Thank you, you are checked in. We will ask again next time.';
    } catch (err) {
      msg.className = 'msg err';
      msg.textContent = (err && (err.userMessage || err.message)) + '. Sign in instead, which counts as a check in.';
      btn.disabled = false;
    }
  });
})();
