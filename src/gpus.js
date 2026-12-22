// Memory bandwidth (GB/s) and usual VRAM (GB). Bandwidth is what limits
// token generation speed, so it matters more here than core counts.
const TABLE = {
  // NVIDIA desktop
  'rtx 5090': [1792, 32], 'rtx 5080': [960, 16], 'rtx 5070 ti': [896, 16], 'rtx 5070': [672, 12],
  'rtx 5060 ti': [448, 16], 'rtx 5060': [448, 8], 'rtx 5050': [320, 8],
  'rtx 4090': [1008, 24], 'rtx 4080 super': [736, 16], 'rtx 4080': [717, 16], 'rtx 4070 ti super': [672, 16],
  'rtx 4070 ti': [504, 12], 'rtx 4070 super': [504, 12], 'rtx 4070': [504, 12], 'rtx 4060 ti': [288, 8], 'rtx 4060': [272, 8],
  'rtx 3090 ti': [1008, 24], 'rtx 3090': [936, 24], 'rtx 3080 ti': [912, 12], 'rtx 3080': [760, 10],
  'rtx 3070 ti': [608, 8], 'rtx 3070': [448, 8], 'rtx 3060 ti': [448, 8], 'rtx 3060': [360, 12], 'rtx 3050': [224, 8],
  'rtx 2080 ti': [616, 11], 'rtx 2080 super': [496, 8], 'rtx 2080': [448, 8], 'rtx 2070': [448, 8], 'rtx 2060': [336, 6],
  'gtx 1660 ti': [288, 6], 'gtx 1660 super': [336, 6], 'gtx 1660': [192, 6], 'gtx 1650': [128, 4],
  'gtx 1080 ti': [484, 11], 'gtx 1080': [320, 8], 'gtx 1070': [256, 8], 'gtx 1060': [192, 6], 'gtx 1050 ti': [112, 4],
  // NVIDIA laptop
  'rtx 5090 laptop': [896, 24], 'rtx 5080 laptop': [896, 16], 'rtx 5070 ti laptop': [672, 12], 'rtx 5070 laptop': [448, 8],
  'rtx 5060 laptop': [448, 8], 'rtx 5050 laptop': [448, 8],
  'rtx 4090 laptop': [576, 16], 'rtx 4080 laptop': [432, 12], 'rtx 4070 laptop': [256, 8], 'rtx 4060 laptop': [256, 8], 'rtx 4050 laptop': [192, 6],
  'rtx 3080 ti laptop': [512, 16], 'rtx 3080 laptop': [448, 8], 'rtx 3070 ti laptop': [448, 8], 'rtx 3070 laptop': [448, 8],
  'rtx 3060 laptop': [336, 6], 'rtx 3050 ti laptop': [192, 4], 'rtx 3050 laptop': [192, 4],
  // NVIDIA workstation / datacenter
  'rtx pro 6000': [1792, 96], 'rtx 6000 ada': [960, 48], 'rtx 5000 ada': [576, 32], 'rtx 4000 ada': [360, 20],
  'rtx a6000': [768, 48], 'rtx a5000': [768, 24], 'rtx a4000': [448, 16], 'rtx a2000': [288, 6],
  'h200': [4800, 141], 'h100': [3350, 80], 'a100': [2039, 80], 'l40s': [864, 48], 'l4': [300, 24], 'a10g': [600, 24], 'a10': [600, 24],
  'v100': [900, 16], 'tesla t4': [320, 16], 'tesla p40': [347, 24],
  // AMD
  'rx 9070 xt': [645, 16], 'rx 9070': [645, 16], 'rx 9060 xt': [322, 16],
  'rx 7900 xtx': [960, 24], 'rx 7900 xt': [800, 20], 'rx 7900 gre': [576, 16], 'rx 7800 xt': [624, 16], 'rx 7700 xt': [432, 12],
  'rx 7600 xt': [288, 16], 'rx 7600': [288, 8],
  'rx 6950 xt': [576, 16], 'rx 6900 xt': [512, 16], 'rx 6800 xt': [512, 16], 'rx 6800': [512, 16], 'rx 6750 xt': [432, 12], 'rx 6700 xt': [384, 12],
  'rx 6650 xt': [280, 8], 'rx 6600 xt': [256, 8], 'rx 6600': [224, 8], 'rx 5700 xt': [448, 8], 'rx 580': [256, 8],
  // Intel
  'arc b580': [456, 12], 'arc b570': [380, 10], 'arc a770': [560, 16], 'arc a750': [512, 8], 'arc a580': [512, 8], 'arc a380': [186, 6],
};

const APPLE = {
  'm1': 68, 'm1 pro': 200, 'm1 max': 400, 'm1 ultra': 800,
  'm2': 100, 'm2 pro': 200, 'm2 max': 400, 'm2 ultra': 800,
  'm3': 100, 'm3 pro': 150, 'm3 max': 400, 'm3 ultra': 819,
  'm4': 120, 'm4 pro': 273, 'm4 max': 546,
  'm5': 153, 'm5 pro': 307, 'm5 max': 614,
};

const norm = s => ` ${String(s).toLowerCase().replace(/\((r|tm)\)/g, ' ').replace(/(rtx|gtx|rx)(?=\d)/g, '$1 ')
  .replace(/(\d)(ti|xtx|xt)\b/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Longest table key whose words all appear, in order, in the GPU name. */
export function lookupGpu(name) {
  let n = norm(name);
  if (/ (laptop|mobile|max q) /.test(n)) n = n.replace(/ (laptop|mobile|max q) .*/, ' laptop ');
  let best = null;
  for (const key of Object.keys(TABLE)) {
    if (n.includes(` ${key} `) && (!best || key.length > best.length)) best = key;
  }
  return best && { key: best, bandwidth: TABLE[best][0], vram: TABLE[best][1] };
}

export function lookupApple(chip) {
  const m = norm(chip).match(/ (m\d+)(?: (pro|max|ultra))? /);
  if (!m) return null;
  return APPLE[m[2] ? `${m[1]} ${m[2]}` : m[1]] ?? null;
}

/** GPUs with no memory of their own: they borrow system RAM. */
export function isIntegrated(name) {
  const n = norm(name);
  if (lookupGpu(name)) return false;
  return / (iris|uhd|hd graphics|vega \d+|radeon graphics|radeon \d{3}m|adreno|apple) /.test(n)
    || (/ intel /.test(n) && !/ arc (pro )?[ab]\d+ /.test(n))
    || / radeon (tm )?graphics /.test(n) || / radeon \d{4}s /.test(n);
}

/** Rough guess for GPUs missing from the table, by memory size. */
export const guessBandwidth = vram => (vram >= 20 ? 700 : vram >= 12 ? 450 : vram >= 8 ? 300 : 150);
