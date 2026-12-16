// A small window of effect buttons. It talks to the engine through extension
// storage, so it works while your slides, not the call, are in front.
import { loadPack, DEFAULT_PACK } from '../packs/packs.js';

const { pack } = await chrome.storage.local.get({ pack: DEFAULT_PACK });
for (const [k, v] of Object.entries((await loadPack(pack)).theme)) document.documentElement.style.setProperty('--' + k, v);

for (const b of document.querySelectorAll('[data-do]')) {
  b.addEventListener('click', async () => {
    const error = document.getElementById('error');
    // The timestamp makes every press a change, even the same button twice.
    try { await chrome.storage.local.set({ remote: { action: b.dataset.do, at: Date.now() } }); error.textContent = ''; }
    catch (e) { error.textContent = 'The extension was reloaded. Close this window and open the remote again.'; }
  });
}
