// Refreshes data/snapshot.json, the copy used when there is no internet.
import fs from 'node:fs';
import { fetchCatalog } from './catalog.js';
const data = await fetchCatalog();
fs.writeFileSync(new URL('../data/snapshot.json', import.meta.url), JSON.stringify(data));
console.log(`Saved ${data.models.length} models.`);
