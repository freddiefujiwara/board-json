const out = document.getElementById('out');
try {
  const mod = await import('./index.mjs');
  const board = await (await fetch('./demo-board.json')).json();
  out.textContent = JSON.stringify({exports: Object.keys(mod), board}, null, 2);
} catch (e) {
  out.textContent = 'failed to load preview module: ' + e.message;
}
