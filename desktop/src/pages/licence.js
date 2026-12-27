const $ = (id) => document.getElementById(id);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nice = (d) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '—');
const STATE = {
  active: ['Active', 'ok-text'], ending: ['Ending soon', 'warn-text'], grace: ['Ended: grace days', 'warn-text'],
  expired: ['Ended: read-only', 'bad-text'], suspended: ['Paused by IEM: read-only', 'bad-text'], none: ['No months yet: read-only', 'bad-text'],
};

async function load() {
  const s = await window.iem.licenceStatus();
  const [label, cls] = STATE[s.state] || [s.state, ''];
  const rows = [
    ['Licence', label, cls],
    ['Paid until', nice(s.paidUntil)],
    ['Read-only from', s.graceEnds ? `${nice(s.graceEnds)} (after the grace days)` : '—'],
    ['Last checked online', s.lastCheck ? `${new Date(s.lastCheck.at).toLocaleString()}${s.lastCheck.ok ? '' : ' (no answer)'}` : 'Not yet since IEM opened'],
  ];
  $('rows').innerHTML = '';
  for (const [k, v, c] of rows) {
    const d = document.createElement('div');
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('b'); b.textContent = v; if (c) b.className = c;
    d.append(a, b); $('rows').append(d);
  }
}

$('check').addEventListener('click', async () => {
  $('check').disabled = true; $('msg').textContent = 'Checking with IEM...';
  const r = await window.iem.licenceCheck();
  $('check').disabled = false; $('msg').textContent = r.error || 'Up to date.';
  load();
});
$('apply').addEventListener('click', async () => {
  if (!$('code').value.trim()) return;
  $('apply').disabled = true;
  const r = await window.iem.licenceCode($('code').value);
  $('apply').disabled = false;
  $('msg').textContent = r.error || (r.changed ? `Thank you. Paid until ${nice(r.paidUntil)}.` : `This code is for ${nice(r.paidUntil)} or earlier; nothing changed.`);
  load();
});
load();
