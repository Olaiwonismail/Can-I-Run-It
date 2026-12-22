// Opens a model's page in the default browser.
import { spawn } from 'node:child_process';

/** The maker's own page. Null if the id is not a plain "lab/model" name. */
export const pageUrl = m => (/^[\w.-]+\/[\w.-]+$/.test(m.id) ? `https://huggingface.co/${m.id}` : null);

/** The program that opens links here, or null where there is no browser to open. */
export function opener(platform = process.platform, env = process.env) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return null;             // it would open on the other computer
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler']];
  if (platform === 'darwin') return ['open', []];
  return env.DISPLAY || env.WAYLAND_DISPLAY ? ['xdg-open', []] : null;
}

/** Resolves true once the opener has started. No shell is involved. */
export function openUrl(url) {
  const o = opener();
  if (!o || !url) return Promise.resolve(false);
  return new Promise(done => {
    const p = spawn(o[0], [...o[1], url], { stdio: 'ignore', detached: true, windowsHide: true });
    p.once('error', () => done(false));
    p.once('spawn', () => { p.unref(); done(true); });
  });
}
