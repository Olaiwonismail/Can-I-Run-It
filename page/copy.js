// Click a command to copy it.
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; t.className = 'hidden';   // older browsers, or no permission
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}
const status = document.querySelector('#copied');
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  const ok = await copy(b.dataset.copy), tag = b.querySelector('.tag');
  b.focus();
  tag.textContent = ok ? 'Copied' : 'Not copied';
  status.textContent = ok ? 'Command copied' : 'The browser blocked copying. Type the command instead.';
  setTimeout(() => { tag.textContent = 'Copy'; status.textContent = ''; }, 2000);
});
