// Licence notice bar inside the IEM window (offline edition only).
// Shows nothing while the licence is fine.
(function () {
  'use strict';
  var bar = null;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function nice(day) {
    if (!day) return '';
    var p = day.split('-');
    return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }
  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }
  function json(r) {
    if (!r.ok) throw new Error('IEM answered ' + r.status);
    return r.json();
  }
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(json);
  }
  var BTN = 'border:0;border-radius:8px;padding:6px 12px;font:600 13px system-ui,sans-serif;cursor:pointer;background:#fff;color:#0f172a;';

  function message(s) {
    switch (s.state) {
      case 'ending': return 'IEM licence: paid until ' + nice(s.paidUntil) + ' (' + s.daysLeft + (s.daysLeft === 1 ? ' day' : ' days') + ' left). Ask IEM to renew.';
      case 'grace': return 'The IEM licence ended on ' + nice(s.paidUntil) + '. Renew by ' + nice(s.graceEnds) + '; after that IEM becomes read-only.';
      case 'expired': return 'Read-only: the IEM licence ended on ' + nice(s.paidUntil) + '. You can look at everything but not change it. Connect to the internet after renewing, or enter a code from IEM.';
      case 'suspended': return 'Read-only: this school is paused by IEM. Please contact IEM.';
      default: return 'Read-only: no licence months yet. Ask IEM to add months, then connect to the internet or enter a code from IEM.';
    }
  }

  function render(s) {
    var show = s && s.state !== 'active';
    if (!show || (s.state === 'ending' && sessionStorage.getItem('iem-licence-hide') === s.paidUntil)) {
      if (bar) { bar.remove(); bar = null; }
      return;
    }
    if (bar) bar.remove();
    var red = s.readOnly;
    bar = el('div', 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;flex-wrap:wrap;align-items:center;gap:8px;'
      + 'padding:10px 16px;font:500 14px system-ui,sans-serif;color:#fff;box-shadow:0 -4px 16px rgba(0,0,0,.15);background:' + (red ? '#b91c1c' : '#b45309'));
    bar.setAttribute('role', 'status');
    var text = el('span', 'flex:1 1 320px', message(s));
    bar.appendChild(text);

    var input = el('input', 'width:170px;border:0;border-radius:8px;padding:6px 10px;font:500 13px ui-monospace,monospace;color:#0f172a');
    input.placeholder = 'Code from IEM';
    input.setAttribute('aria-label', 'Licence code from IEM');
    var apply = el('button', BTN, 'Apply code');
    var check = el('button', BTN, 'Check online');
    var note = el('span', 'flex-basis:100%;font-size:13px;opacity:.95');

    apply.onclick = function () {
      if (!input.value.trim()) { input.focus(); return; }
      apply.disabled = true; note.textContent = 'Checking the code...';
      post('/__iem/licence/code', { code: input.value }).then(function (r) {
        apply.disabled = false;
        note.textContent = r.error ? r.error : (r.changed ? 'Thank you. Paid until ' + nice(r.paidUntil) + '.' : 'This code is for ' + nice(r.paidUntil) + ' or earlier; nothing changed.');
        if (!r.error) setTimeout(refresh, 1500);
      }).catch(function () { apply.disabled = false; note.textContent = 'Something went wrong. Try again.'; });
    };
    check.onclick = function () {
      check.disabled = true; note.textContent = 'Checking with IEM...';
      post('/__iem/licence/check').then(function (r) {
        check.disabled = false;
        note.textContent = r.error ? r.error : 'Up to date. Paid until ' + (nice(r.paidUntil) || '(not set)') + '.';
        setTimeout(refresh, 1500);
      }).catch(function () { check.disabled = false; note.textContent = 'Something went wrong. Try again.'; });
    };
    input.onkeydown = function (e) { if (e.key === 'Enter') apply.onclick(); };
    bar.appendChild(input); bar.appendChild(apply); bar.appendChild(check);
    if (s.state === 'ending') {
      var hide = el('button', BTN + 'background:transparent;color:#fff', '\u00d7');
      hide.setAttribute('aria-label', 'Hide for now');
      hide.onclick = function () { sessionStorage.setItem('iem-licence-hide', s.paidUntil); render(s); };
      bar.appendChild(hide);
    }
    bar.appendChild(note);
    document.body.appendChild(bar);
  }

  function refresh() {
    // On an error, keep showing what was there (never a wrong "read-only" bar).
    fetch('/__iem/licence').then(json).then(render).catch(function () {});
  }
  refresh();
  setInterval(refresh, 5 * 60 * 1000);
})();
