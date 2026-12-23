// Reads models from Hugging Face. No files and no Node here, so the command and the
// web page use the same code and always agree.
import { usesOf } from './recommend.js';
import { isMaker, squash } from './render.js';

const HF = 'https://huggingface.co', ID = /^[\w.-]+\/[\w.-]+$/;

/** `wait` is how long one try may take. A stuck connection must not hold up the saved copy for long. */
export async function request(url, { wait = 10000, tries = 2, signal } = {}) {
  for (let i = 0; ; i++) {
    let r;
    try { r = await fetch(HF + url, { signal: AbortSignal.any([signal, AbortSignal.timeout(wait)].filter(Boolean)), ...(typeof document === 'undefined' ? { headers: { 'user-agent': 'spec2model' } } : {}) }); }
    catch (e) { if (i + 1 >= tries || signal?.aborted) throw e; continue; }
    if (r.ok) return r.json();
    if (r.status !== 429 && r.status < 500) return null;      // gated or missing
    if (i + 1 >= tries) throw new Error(`Hugging Face answered ${r.status}`);
    await new Promise(s => setTimeout(s, 1500 * (i + 1)));
  }
}

export async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

const NOT_CHAT = /image|video|speech|audio|feature-extraction|sentence|translation|classification/;
export const isChat = m => m.pipeline_tag === 'image-text-to-text' || !NOT_CHAT.test(m.pipeline_tag || '');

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

export const FIELDS = ['gguf', 'createdAt', 'downloads', 'pipeline_tag', 'baseModels', 'tags'].map(x => `expand[]=${x}`).join('&');

/** Everything the maths needs about one entry of a model listing. `base` is the maker's own page. */
export async function readModel(get, m) {
  const short = m.short || m.base.split('/')[1];
  const [tree, st, cfg0] = await Promise.all([
    get(`/api/models/${m.id}/tree/main?recursive=true`),
    get(`/api/models/${m.base}?expand[]=safetensors&expand[]=createdAt&expand[]=tags&expand[]=cardData`),
    get(`/${m.base}/resolve/main/config.json`).catch(() => null),
  ]);
  const quants = parseQuants(Array.isArray(tree) ? tree : []);
  if (!quants.length) return null;
  const cfg = cfg0 || await get(`/unsloth/${short}/resolve/main/config.json`).catch(() => null);  // gated labs: public mirror
  let named = sizeFromName(short);
  if (named.params < m.gguf.total / 4e9) named = {};                   // "1M" can also be a context length
  const counted = Math.max(st?.safetensors?.total || 0, ...[Object.values(st?.safetensors?.parameters || {}).reduce((a, b) => a + b, 0)]) / 1e9;
  const full = quants.find(q => q.bits === 16 && q.table);            // table values are not "real" weights
  const params = named.params || (counted || m.gguf.total / 1e9) - (full ? full.table / 2 : 0);
  const conf = parseConfig(cfg, params), vision = /^(image-text-to-text|any-to-any)$/.test(m.pipeline_tag || '');
  return {
    id: m.base, repo: m.id, name: short.replace(/-(BF16|FP8)$/i, ''), lab: m.base.split('/')[0],
    params: +params.toFixed(3), active: +(named.active ?? conf.active ?? params).toFixed(3), arch: conf.arch, loop: conf.loop,
    context: m.gguf.context_length, created: (st?.createdAt || m.createdAt).slice(0, 10), downloads: m.downloads,
    vision, uses: usesOf(short, st?.tags || [], vision), license: licenseOf(st?.cardData, m.tags), quants,
  };
}

// ---- looking up a model by name --------------------------------------------
/** What people paste: a page address, an Ollama name (llama3.1:8b, hf.co/lab/model:Q4_K_M) or plain words. */
export function tidyQuery(s) {
  const q = String(s).trim().replace(/^ollama (run|pull) /i, '').replace(/^(https?:\/\/)?(www\.)?(huggingface\.co|hf\.co)\//i, '').replace(/[?#].*$/, '');
  return q.includes('/') ? q.split('/').slice(0, 2).join('/').replace(/:.*$/, '') : q.replace(/:latest$/i, '').replace(/:/g, ' ').replace(/\s+/g, ' ').trim();
}
const TRUSTED = ['unsloth', 'lmstudio-community', 'ggml-org', 'bartowski'];

/** Most downloads are copies of the same few models. Gives one entry per model, with the
 *  file from the most dependable uploader and the maker's page when it is known. */
export function groupUploads(list) {
  const groups = new Map();
  for (const m of list) {
    if (!m || !ID.test(m.id) || !isChat(m) || !(m.gguf?.context_length >= 512) || /mmproj|embed|rerank/i.test(m.id)) continue;
    const owner = m.id.split('/')[0], own = m.id.split('/')[1].replace(/[-_.]?(i1-)?gguf$/i, '').replace(/-i1$/i, '');
    const parent = m.baseModels?.relation === 'quantized' ? m.baseModels.models?.[0]?.id : null, name = parent?.split('/')[1] || '';
    // Some uploads name the model they were trained from as their parent, so the names have to agree.
    const same = ID.test(parent || '') && [own, own.replace(/^[^_]+_/, ''), own.replace(/^meta-/i, '')].some(n => squash(n) === squash(name));
    const short = same ? name : own, key = familyKey(short), trust = TRUSTED.indexOf(owner);
    const entry = { ...m, short, base: same ? parent : m.id, rank: same && owner === parent.split('/')[0] ? 0 : trust < 0 ? 9 : trust + 1 };
    const g = groups.get(key);
    if (!g) groups.set(key, { ...entry, known: same });
    else groups.set(key, { ...(entry.rank < g.rank ? entry : g), ...(g.known ? { short: g.short, base: g.base } : same ? { short, base: parent } : {}), known: g.known || same, downloads: Math.max(g.downloads, m.downloads) });
  }
  return [...groups.values()];
}

/** What to tell someone when a lookup fails. */
export const lookupError = e => (/429/.test(e.message) ? 'Hugging Face is busy. Try again in a few minutes.' : 'Could not reach Hugging Face to look it up.');

/** Models on Hugging Face by name, closest first. `known` are ones already on screen. */
export async function lookup(query, { known = [], limit = 8, signal } = {}) {
  const stop = new AbortController(), q = tidyQuery(query), have = new Set(known.map(m => familyKey(m.name)));
  const get = (url, o) => request(url, { signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, ...o });
  const list = s => get(`/api/models?search=${encodeURIComponent(s)}&filter=gguf&sort=downloads&direction=-1&limit=60&${FIELDS}`);
  try {
    let found = [];
    if (ID.test(q)) found = groupUploads([await get(`/api/models/${q}?${FIELDS}`)]);         // that very upload
    const words = q.split('/').pop(), spaced = words.replace(/([a-z])(\d)/gi, '$1 $2');      // "llama3.1" is "Llama-3.1" there
    if (!found.length) found = groupUploads(await list(words) || []);
    if (spaced !== words && found.length < 3) found = groupUploads([...found, ...(await list(spaced) || [])]);
    // The very name first, then models from their makers, then adapted ones that start with the words.
    const want = squash(words), near = m => { const at = squash(m.short.replace(/^meta-/i, '')).indexOf(want); return at < 0 ? 2 : at ? 1 : 0; };
    const exact = m => squash(m.short) === want, maker = m => isMaker(m.base.split('/')[0]);
    if (ID.test(q) && found.some(exact)) found = found.filter(exact);                       // a pasted link means that one
    const chosen = found.filter(m => !have.has(familyKey(m.short))).sort((a, b) => exact(b) - exact(a) || maker(b) - maker(a) || near(a) - near(b) || b.downloads - a.downloads).slice(0, limit);
    let failed;
    const models = (await pool(chosen, 8, m => readModel(get, m).catch(e => { failed = e; return null; }))).filter(Boolean);
    if (!models.length && failed) throw failed;
    return models;
  } finally { stop.abort(); }
}
