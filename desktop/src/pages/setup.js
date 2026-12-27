const $ = (id) => document.getElementById(id);
const slugify = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
let slugEdited = false;
const restoreOnly = new URLSearchParams(location.search).get('mode') === 'restore';

$('name').addEventListener('input', () => { if (!slugEdited) $('slug').value = slugify($('name').value); });
$('slug').addEventListener('input', () => { slugEdited = true; $('slug').value = $('slug').value.toLowerCase().replace(/[^a-z0-9-]/g, ''); });

$('create').addEventListener('click', async () => {
  $('create').disabled = true; $('err1').textContent = 'Checking your school online...';
  const r = await window.iem.linkSchool({ name: $('name').value, slug: $('slug').value, password: $('password').value });
  if (r && r.error) { $('err1').textContent = r.error; $('create').disabled = false; }
  else $('err1').textContent = '';
});

function addOption(file, label) {
  const o = document.createElement('option'); o.value = file; o.textContent = label;
  $('file').prepend(o); $('file').value = file;
}

async function showRestore() {
  $('new').classList.add('hidden'); $('restore').classList.remove('hidden');
  if (restoreOnly) $('toNew').classList.add('hidden');
  $('file').innerHTML = '';
  const list = await window.iem.listBackups();
  list.reverse().forEach((b) => addOption(b.file, `${b.school || 'School'}: ${new Date(b.createdAt).toLocaleString()}`));
  if (!list.length) $('err2').textContent = 'No backups found on a plugged-in IEM USB. Plug it in, or choose a backup file.';
}

$('toRestore').addEventListener('click', showRestore);
$('toNew').addEventListener('click', () => { $('restore').classList.add('hidden'); $('new').classList.remove('hidden'); });
$('browse').addEventListener('click', async () => {
  const f = await window.iem.chooseBackup();
  if (f) { addOption(f, f.split(/[\\/]/).pop()); $('err2').textContent = ''; }
});
$('doRestore').addEventListener('click', async () => {
  if (!$('file').value) { $('err2').textContent = 'Choose a backup first.'; return; }
  $('doRestore').disabled = true; $('err2').textContent = 'Restoring... this can take a minute.';
  const r = await window.iem.restore($('file').value, $('pw').value);
  if (r && r.error) { $('err2').textContent = r.error; $('doRestore').disabled = false; }
});

if (restoreOnly) showRestore();

async function usbPoll() {
  try {
    const st = await window.iem.usbStatus();
    $('usbLine').classList.toggle('ok', st.found);
    $('usbText').textContent = st.found ? 'IEM USB found.' : 'Plug in the IEM USB stick.';
    $('usbNew').classList.toggle('hidden', st.found);
  } catch { /* window closing */ }
  setTimeout(usbPoll, 2000);
}
$('usbNew').addEventListener('click', async () => {
  const r = await window.iem.usbPrepare();
  if (r && r.error) $('err1').textContent = r.error;
});
usbPoll();
