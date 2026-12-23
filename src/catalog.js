import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { FIELDS, familyKey, isChat, lookup, lookupError, pool, readModel, request, tidyQuery } from './hub.js';
import { matches } from './render.js';
export { familyKey, licenseOf, parseConfig, parseQuants, sizeFromName } from './hub.js';

const TTL = 12 * 3600e3;
const VERSION = 3;
const cacheFile = (name = 'models.json') => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'spec2model', name);
const snapshotFile = new URL('../data/snapshot.json', import.meta.url);

const SKIP_NAME = /embed|guard|diffusion|flux|image|video|tts|asr|ocr|rerank|bge-|-base\b|uncensored|abliterated/i;

const listUrl = (author, sort, n) => `/api/models?author=${author}&filter=gguf&sort=${sort}&direction=-1&limit=${n}&${FIELDS}`;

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
    const model = await readModel(get, m);
    onProgress(`reading model files ${++done}/${chosen.length}`);
    return model;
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

/** Any model on Hugging Face by name. What it finds is kept, so it can be found again offline. */
export async function findModels(query, { known = [], offline = false, limit, signal } = {}) {
  const file = cacheFile('searched.json'), saved = read(file)?.models || [];
  let error = 'Looking up other models needs the internet.';
  if (!offline) {
    try {
      const models = await lookup(query, { known, limit, signal });
      const ids = new Set(models.map(m => m.id));
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ version: VERSION, models: [...models, ...saved.filter(m => !ids.has(m.id))].slice(0, 200) })); } catch { /* cache is optional */ }
      return models;
    } catch (e) {
      if (signal?.aborted) throw e;
      error = lookupError(e);
    }
  }
  const have = new Set(known.map(m => m.id)), old = saved.filter(m => !have.has(m.id) && matches(m, tidyQuery(query)));
  if (old.length) return old;
  throw new Error(error);
}

/** "9h ago", for a list that may be old. */
export function ageOf(cat) {
  const hours = Math.round((Date.now() - Date.parse(cat.fetched)) / 3600e3);
  return hours < 1 ? 'just now' : hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)} days ago`;
}
