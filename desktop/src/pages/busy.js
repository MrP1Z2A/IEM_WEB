const msg = document.getElementById('msg');
msg.textContent = new URLSearchParams(location.search).get('message') || 'Please wait...';
window.iem.onBusyMessage((m) => { msg.textContent = m; });
