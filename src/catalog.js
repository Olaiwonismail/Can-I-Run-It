import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { usesOf } from './recommend.js';

const HF = 'https://huggingface.co';
const TTL = 12 * 3600e3;
const VERSION = 3;
const cacheFile = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'can-i-run-it', 'models.json');
const snapshotFile = new URL('../data/snapshot.json', import.meta.url);

/** `wait` is how long one try may take. A stuck connection must not hold up the saved copy for long. */
async function request(url, { wait = 10000, tries = 2, signal } = {}) {
  for (let i = 0; ; i++) {
    let r;
    try { r = await fetch(HF + url, { signal: AbortSignal.any([signal, AbortSignal.timeout(wait)]), headers: { 'user-agent': 'can-i-run-it' } }); }
    catch (e) { if (i + 1 >= tries || signal.aborted) throw e; continue; }
    if (r.ok) return r.json();
    if (r.status !== 429 && r.status < 500) return null;      // gated or missing
    if (i + 1 >= tries) throw new Error(`Hugging Face answered ${r.status}`);
    await new Promise(s => setTimeout(s, 1500 * (i + 1)));
  }
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

const NOT_CHAT = /image|video|speech|audio|feature-extraction|sentence|translation|classification/;
const isChat = m => m.pipeline_tag === 'image-text-to-text' || !NOT_CHAT.test(m.pipeline_tag || '');
const SKIP_NAME = /embed|guard|diffusion|flux|image|video|tts|asr|ocr|rerank|bge-|-base\b|uncensored|abliterated/i;

/** Same model re-uploaded (dated refresh, QAT, MTP build) collapses to one entry. */
export const familyKey = base => base.toLowerCase().replace(/-(bf16|fp8)$/, '').replace(/-qat.*$/, '').replace(/-\d{4}$/, '');

/** "35B-A3B" -> 35 billion weights, 3 billion used per token. */
export function sizeFromName(name) {
  const m = name.match(/(?:^|[-_])(\d+(?:\.\d+)?)([BMT])(?:-A(\d+(?:\.\d+)?)B)?(?=$|[-_])/i);
  if (!m) return {};
  const mul = { B: 1, M: 0.001, T: 1000 }[m[2].toUpperCase()];
  return { params: +m[1] * mul, active: m[3] ? +m[3] : undefined };
}

/** Group a repo's .gguf files into quants, adding up split files. */
export function parseQuants(files) {
  // Some models ship a big n-gram lookup table as one shard of every quant. The
  // engram/ folder holds the same tables, so a matching size identifies the shard.
  const tables = files.filter(f => /^engram\/.*gguf/i.test(f.path)).map(f => f.size);
  const isTable = size => tables.some(t => Math.abs(size - t) / t < 0.002);
  const map = new Map();
  for (const f of files) {
    if (!/\.gguf$/i.test(f.path)) continue;
    const parts = f.path.split('/'), file = parts.pop(), dir = parts.join('/');
    if (/mmproj|imatrix|^mtp-|dflash|dspark|draft/i.test(file)) continue;
    const m = file.match(/(?:UD-)?(?:I?Q(\d)(?:_[A-Z0-9]+)*|BF16|F16)(?=[-.]|$)/i);
    if (!m || (dir && !dir.toUpperCase().includes(m[0].toUpperCase()))) continue;
    const name = m[0].toUpperCase();
    const q = map.get(name) || { name, bits: m[1] ? +m[1] : 16, size: 0, files: 0 };
    q.size += f.size / 1e9; q.files++;
    if (tables.length && isTable(f.size)) q.table = (q.table || 0) + f.size / 1e9;
    map.set(name, q);
  }
  return [...map.values()]
    .map(q => ({ ...q, size: +q.size.toFixed(3), ...(q.table ? { table: +q.table.toFixed(3) } : {}) }))
    .sort((a, b) => a.bits - b.bits || a.size - b.size);
}

/** Pull what the maths needs out of a model's config.json. */
export function parseConfig(cfg, params) {
  const t = cfg?.text_config || cfg?.llm_config || cfg;
  if (!t) return {};
  const L = t.num_hidden_layers, h = t.hidden_size, heads = t.num_attention_heads;
  const out = {};
  const experts = t.n_routed_experts ?? t.num_experts ?? t.num_local_experts ?? t.moe_num_experts;
  const used = t.num_experts_per_tok ?? t.num_experts_per_token ?? t.moe_top_k;
  const inner = [t.moe_intermediate_size ?? t.intermediate_size].flat()[0];
  if (experts > 1 && used && inner && params) {
    const denseLayers = t.first_k_dense_replace ?? t.num_dense_layers ?? t.dense_mlp_idx ?? t.mlp_only_layers?.length
      ?? (Array.isArray(t.moe_layer_freq) ? t.moe_layer_freq.filter(x => !x).length : 0);
    const idle = (L - denseLayers) * (experts - used) * 3 * (t.moe_latent_size || h) * inner / 1e9;
    // Never below the share of experts used plus a little for attention: the
    // formula overshoots on labs that shape their experts differently.
    const floor = params * Math.min(1, used / experts + 0.02);
    out.active = Math.min(params, Math.max(params - idle, floor));
  }
  const loop = t.loop_config;
  if (loop?.num_passes > 1 && L) out.loop = 1 + ((loop.core_end - loop.core_start) * (loop.num_passes - 1)) / L;

  const kvHeads = [t.num_key_value_heads ?? t.num_attention_groups ?? heads].flat()[0], dim = t.head_dim ?? h / heads;
  if (L && (t.kv_lora_rank || (kvHeads && dim))) {
    const per = (t.kv_lora_rank ? (t.kv_lora_rank + (t.qk_rope_head_dim || 0)) * 2 : kvHeads * dim * 2 * 2) * (out.loop || 1);
    const types = t.layer_types ?? t.layers_block_type;
    let full = L, slide = 0;
    if (Array.isArray(types)) {
      slide = types.filter(x => /sliding|window/.test(x)).length;
      full = types.filter(x => !/sliding|window|linear|mamba|recurrent|conv|moe|mlp/.test(x)).length;
    } else if (typeof t.hybrid_override_pattern === 'string') full = (t.hybrid_override_pattern.match(/\*/g) || []).length;
    else if (Array.isArray(t.linear_attn_config?.full_attn_layers)) full = t.linear_attn_config.full_attn_layers.length;
    else if (Array.isArray(t.local_layer_ids)) { slide = t.local_layer_ids.length; full = Math.max(0, L - slide); }
    out.arch = { kvPerToken: full * per, kvPerTokenSliding: slide * per, window: t.sliding_window || t.sliding_window_size || 0 };
  }
  return out;
}

/** Labs with their own terms are filed as "other", with the real name beside it. */
export function licenseOf(card, tags = []) {
  const id = [card?.license].flat()[0] || tags.find(t => t.startsWith('license:'))?.slice(8) || 'unknown';
  return String(id === 'other' && card?.license_name ? card.license_name : id).toLowerCase().slice(0, 60);
}

const FIELDS = ['gguf', 'createdAt', 'downloads', 'pipeline_tag', 'baseModels', 'tags'].map(x => `&expand[]=${x}`).join('');
const listUrl = (author, sort, n) => `/api/models?author=${author}&filter=gguf&sort=${sort}&direction=-1&limit=${n}${FIELDS}`;

export async function fetchCatalog(onProgress, wait) {
  const stop = new AbortController();
  try { return await download(onProgress, wait, stop.signal); }
  finally { stop.abort(); }                                   // one failure ends the rest, so quitting never waits for them
}

async function download(onProgress = () => {}, wait = 8000, signal) {
  const get = (url, o) => request(url, { signal, ...o });
  onProgress('listing models');
  const lists = await Promise.all(['createdAt', 'downloads'].map(sort => get(listUrl('unsloth', sort, 100), { wait, tries: 1 })));
  const byFamily = new Map();
  for (const m of lists.flat().filter(Boolean)) {
    const base = m.baseModels?.models?.[0]?.id;
    if (!base || !/^[\w.-]+\/[\w.-]+$/.test(base) || !/^[\w.-]+\/[\w.-]+$/.test(m.id)) continue;
    if (!isChat(m) || SKIP_NAME.test(base) || !(m.gguf?.context_length >= 4096)) continue;
    const key = familyKey(base), old = byFamily.get(key);
    const plain = x => (/-(MTP|qat)/i.test(x.id) ? 0 : 1);
    const newer = old && (plain(m) - plain(old) || m.createdAt.localeCompare(old.createdAt));
    if (!old || newer > 0) byFamily.set(key, { ...m, base });
  }
  const all = [...byFamily.values()];
  const byNew = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const byUse = [...all].sort((a, b) => b.downloads - a.downloads);
  const chosen = [...new Set([...byNew.slice(0, 45), ...byUse.slice(0, 35)])];

  let done = 0;
  const models = await pool(chosen, 12, async m => {
    const [tree, st, cfg0] = await Promise.all([
      get(`/api/models/${m.id}/tree/main?recursive=true`),
      get(`/api/models/${m.base}?expand[]=safetensors&expand[]=createdAt&expand[]=tags&expand[]=cardData`),
      get(`/${m.base}/resolve/main/config.json`).catch(() => null),
    ]);
    const short = m.base.split('/')[1];
    const cfg = cfg0 || await get(`/unsloth/${short}/resolve/main/config.json`).catch(() => null);  // gated labs: public mirror
    onProgress(`reading model files ${++done}/${chosen.length}`);
    const quants = parseQuants(Array.isArray(tree) ? tree : []);
    if (!quants.length) return null;
    const named = sizeFromName(short);
    const counted = Math.max(st?.safetensors?.total || 0, ...[Object.values(st?.safetensors?.parameters || {}).reduce((a, b) => a + b, 0)]) / 1e9;
    const full = quants.find(q => q.bits === 16 && q.table);            // table values are not "real" weights
    const params = named.params || (counted || m.gguf.total / 1e9) - (full ? full.table / 2 : 0);
    const conf = parseConfig(cfg, params);
    return {
      id: m.base, repo: m.id, name: short.replace(/-(BF16|FP8)$/i, ''), lab: m.base.split('/')[0],
      params: +params.toFixed(3), active: +(named.active ?? conf.active ?? params).toFixed(3), arch: conf.arch, loop: conf.loop,
      context: m.gguf.context_length, created: (st?.createdAt || m.createdAt).slice(0, 10), downloads: m.downloads,
      vision: m.pipeline_tag === 'image-text-to-text' || m.pipeline_tag === 'any-to-any',
      uses: usesOf(short, st?.tags || [], /^(image-text-to-text|any-to-any)$/.test(m.pipeline_tag || '')),
      license: licenseOf(st?.cardData, m.tags), quants,
    };
  });
  const good = models.filter(Boolean);
  if (good.length < 5) throw new Error('Hugging Face returned too few models');
  return { version: VERSION, fetched: new Date().toISOString(), models: good.sort((a, b) => b.created.localeCompare(a.created)) };
}

const read = f => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d.version === VERSION ? d : null; } catch { return null; } };

/** Cache, then network, then whatever older copy exists. */
export async function loadCatalog({ refresh = false, offline = false, onProgress, wait } = {}) {
  const cached = read(cacheFile());
  if (cached && !refresh && Date.now() - Date.parse(cached.fetched) < TTL) return { ...cached, source: 'cache' };
  let error = null;
  if (!offline) {
    try {
      const data = await fetchCatalog(onProgress, wait);
      try { fs.mkdirSync(path.dirname(cacheFile()), { recursive: true }); fs.writeFileSync(cacheFile(), JSON.stringify(data)); } catch { /* cache is optional */ }
      return { ...data, source: 'live' };
    } catch (e) { error = e.cause?.code || e.message; }
  }
  const snap = read(snapshotFile);
  const old = [cached, snap].filter(Boolean).sort((a, b) => b.fetched.localeCompare(a.fetched))[0];
  if (!old) throw new Error(`Could not load the model list${error ? ` (${error})` : ''}.`);
  return { ...old, source: 'saved', error };
}

/** "9h ago", for a list that may be old. */
export function ageOf(cat) {
  const hours = Math.round((Date.now() - Date.parse(cat.fetched)) / 3600e3);
  return hours < 1 ? 'just now' : hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)} days ago`;
}
