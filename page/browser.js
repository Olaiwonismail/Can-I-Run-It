// What a web page can learn about the PC it is open on, and nothing it can't.
//   Chrome and Edge  the real graphics card or Apple chip, and memory rounded to a power
//                    of two that stops at 32 GB (at 8 GB before version 147)
//   Firefox          a stand-in card on purpose ("GeForce GTX 980, or similar"), no memory
//   Safari           "Apple GPU" for every chip, no memory
import { chipName, isIntegrated, lookupApple, lookupGpu } from '../src/gpus.js';

/** The card's name without the driver around it: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x2882) Direct3D11 ...)". */
export function rendererName(s) {
  const inner = String(s || '').match(/^ANGLE \([^,]+, (.*)\)$/)?.[1] ?? String(s || '');
  return inner.replace(/^ANGLE Metal Renderer: /, '').replace(/\((R|TM)\)/gi, '').replace(/ ?\(0x[0-9a-f]+\).*| Direct3D.*| ?\((?:TM|DRM|LLVM|radeonsi|RADV).*|, (?:Unspecified|OpenGL|Version|D3D|or similar).*|\/PCIe.*/gi, '').replace(/\s+/g, ' ').trim();
}

/** { ram, gpu, sure: { ram, gpu }, says } from the raw values. `gpu` is a key of the picker. */
export function readBrowser({ ua = '', memory, threads, renderer = '', touch = false }) {
  const mac = /Macintosh/.test(ua), phone = /Android|iPhone|iPad|Mobile/.test(ua) || (mac && touch);
  if (phone) return { phone: true, ram: null, gpu: null, sure: {}, says: 'You’re on a phone or tablet, so this is an example PC. Pick yours below.' };
  const top = +(ua.match(/Chrome\/(\d+)/)?.[1] || 0) >= 147 ? 32 : 8, name = rendererName(renderer);
  const out = { phone: false, ram: null, gpu: null, sure: {} }, known = [], missing = [];

  const apple = lookupApple(name), card = lookupGpu(name);
  if (/or similar/i.test(renderer) || !name || /swiftshader|llvmpipe|basic render/i.test(name)) missing.push(mac ? 'chip' : 'graphics card');
  else if (apple) {
    out.gpu = apple.key; out.sure.gpu = !apple.guessed;
    known.push(name.match(/Apple [AM]\d+(?: (?:Pro|Max|Ultra))?/)?.[0] || name);
  } else if (/^Apple/.test(name)) missing.push('chip');
  else if (mac) { out.gpu = 'none'; out.sure.gpu = true; known.push(name); }     // Intel Macs: only the processor counts
  else if (card) { out.gpu = card.key; out.sure.gpu = true; known.push(`${/ intel | arc /i.test(` ${name} `) ? 'Intel ' : ''}${chipName(card.key)}`); }
  else if (isIntegrated(name)) { out.gpu = 'none'; out.sure.gpu = true; known.push(name); }
  else missing.push('graphics card');

  if (memory >= 4) {
    const more = memory >= top;
    known.push(`${memory} GB of memory${more ? ' or more' : ''}`);
    if (memory === 8 && more) missing.push('exact memory size');                 // could be anything from 8 up
    else { out.ram = memory; out.sure.ram = !more; }
  } else missing.push('memory size');
  if (threads) known.push(`${threads} processor threads`);

  const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);
  out.says = `${known.length ? `Your browser reports ${list(known)}. ` : ''}${missing.length ? `It won’t say your ${list(missing)}, so pick ${missing.length > 1 ? 'those' : 'that'} below.` : 'Change anything it got wrong.'}`;
  return out;
}
