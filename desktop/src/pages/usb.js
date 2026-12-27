const $ = (id) => document.getElementById(id);
let busy = false;

function show(status) {
  const registerMode = status.reason === 'other' || status.reason === 'unlinked';
  $('none').classList.toggle('hidden', registerMode);
  $('register').classList.toggle('hidden', !registerMode);
  if (status.reason === 'unlinked') {
    $('regTitle').textContent = 'Register this PC';
    $('regText').textContent = 'This PC is not registered with IEM yet. Register it once with the IEM USB plugged in. This needs the internet and the school password.';
  }
}

async function poll() {
  if (!busy) { try { show(await window.iem.usbStatus()); } catch { /* window closing */ } }
  setTimeout(poll, 2000);
}

$('newStick').addEventListener('click', async () => {
  $('err').textContent = '';
  const r = await window.iem.usbPrepare();
  if (r && r.error) $('err').textContent = r.error;
  else if (r) show(r);
});
$('doRegister').addEventListener('click', async () => {
  busy = true; $('doRegister').disabled = true; $('err').textContent = 'Registering with IEM...';
  const r = await window.iem.usbRegister($('pw').value);
  busy = false; $('doRegister').disabled = false;
  $('err').textContent = r && r.error ? r.error : 'Registered.';
});
$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('doRegister').click(); });
$('quit').addEventListener('click', () => window.iem.quit());
poll();
