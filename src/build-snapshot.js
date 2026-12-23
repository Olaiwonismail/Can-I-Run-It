// Refreshes data/snapshot.json, the copy used when there is no internet. It runs before
// every publish, so a slow moment at Hugging Face must not stop one.
import fs from 'node:fs';
import { fetchCatalog } from './catalog.js';

const file = new URL('../data/snapshot.json', import.meta.url), TRIES = 3, FRESH_DAYS = 7;
let data = null, error;
for (let i = 1; i <= TRIES && !data; i++) {
  try { data = await fetchCatalog(undefined, 30000); }
  catch (e) { error = e; console.log(`Try ${i} of ${TRIES} failed: ${e.message}`); }
}
if (data) {
  fs.writeFileSync(file, JSON.stringify(data));
  console.log(`Saved ${data.models.length} models.`);
} else {
  let days = Infinity;
  try { days = (Date.now() - Date.parse(JSON.parse(fs.readFileSync(file, 'utf8')).fetched)) / 864e5; } catch { /* no saved list */ }
  if (!(days <= FRESH_DAYS)) throw error;
  console.log(`Keeping the saved list, which is ${days < 1 ? 'less than a day' : `${Math.floor(days)} days`} old.`);
}
