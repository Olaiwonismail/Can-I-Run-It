// The PC a page is about, and what runs on it. Shared by the live picker and the
// ready-made pages, so both always show the same numbers.
import { analyse } from '../src/estimate.js';
import { chipName, lookupApple, lookupGpu } from '../src/gpus.js';
import { rate } from '../src/recommend.js';

export const GIB = 1.073741824, RAM = [8, 16, 24, 32, 48, 64, 96, 128], CONTEXT = 8192;
export const isApple = gpu => gpu !== 'none' && !!lookupApple(gpu);
export const cardOf = gpu => (gpu === 'none' || isApple(gpu) ? null : lookupGpu(gpu));

/** A page can't see memory speed, so it counts on ordinary DDR5. Apple chips have a known one. */
export function buildPc(ram, gpu) {
  const apple = isApple(gpu) && lookupApple(gpu), card = cardOf(gpu);
  return { simulated: true, platform: apple ? 'darwin' : 'win32', cpu: { name: '' }, unified: !!apple, integrated: [], measured: null, diskFree: null,
    ram: { total: ram * GIB, free: null, bandwidth: apple ? apple.bandwidth : 83.2, bench: apple ? apple.bench : null },
    gpus: card ? [{ name: chipName(gpu), vram: card.vram * GIB, bandwidth: card.bandwidth, bench: card.bench }] : [] };
}
export const rated = (hw, models) => rate(hw, analyse(hw, models, CONTEXT));

/** "NVIDIA-Nemotron-3.5" already has the lab next to it. */
export const modelName = m => m.name.replace(/^NVIDIA-/, '');
/** "RTX 4060 laptop", "Radeon RX 7900 XTX", "Intel Arc B580", "Apple M4 Pro". */
export const cardName = k => (isApple(k) ? `Apple ${chipName(k)}` : /^rx/.test(k) ? `Radeon ${chipName(k)}` : /^arc/.test(k) ? `Intel ${chipName(k)}` : chipName(k).replace('Laptop', 'laptop'));

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const modelPath = m => `models/${slug(modelName(m))}/`;
export const cardPath = k => `gpu/${slug(cardName(k).replace(/^(Radeon|Intel) /, ''))}/`;
export const ramPath = n => `ram/${n}gb/`;
export const vramPath = n => `vram/${n}gb/`;
