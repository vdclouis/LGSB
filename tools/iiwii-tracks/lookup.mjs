// Look up each track's length on Deezer's public search. Resumable: results go to lengths.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), 'work'));
import { parse } from './parse.mjs';
const shows = JSON.parse(fs.readFileSync('shows.json', 'utf8'));
const cache = fs.existsSync('lengths.json') ? JSON.parse(fs.readFileSync('lengths.json', 'utf8')) : {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const words = s => norm(s).split(' ').filter(w => w.length > 1 && !['the', 'and', 'feat', 'ft', 'vs', 'meets', 'meet', 'presents'].includes(w));
const mainArtist = a => a.split(/\s+(?:&|feat\.?|ft\.?|vs\.?|meets?|and|x|with)\s+|,|\//i)[0].trim();
const plainTitle = t => t.replace(/\(.*?\)|\[.*?\]/g, '').replace(/\b(rmx|remix|edit|mix)\b.*$/i, '').trim() || t;
const remixer = t => { const m = t.match(/\(([^)]*?)\s*(?:rmx|remix|mix|edit|version|dub)\)/i); return m ? words(m[1]) : []; };
let last = 0;
async function search(q) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = 130 - (Date.now() - last); if (wait > 0) await sleep(wait);
    last = Date.now();
    try {
      const r = await fetch('https://api.deezer.com/search?limit=10&q=' + encodeURIComponent(q));
      const d = await r.json();
      if (d.error) { await sleep(2000); continue; }
      return d.data || [];
    } catch { await sleep(1000); }
  }
  return [];
}
function pick(hits, artist, title) {
  const aw = words(mainArtist(artist)), tw = words(plainTitle(title)), rw = remixer(title);
  if (!aw.length || !tw.length) return null;
  const scored = hits.map(h => {
    const ha = words(h.artist.name + ' ' + (h.contributors || []).map(c => c.name).join(' ')), ht = words(h.title + ' ' + (h.title_version || ''));
    const aOk = aw.filter(w => ha.includes(w)).length / aw.length;
    const tOk = tw.filter(w => ht.includes(w)).length / tw.length;
    const rOk = rw.length ? rw.filter(w => ht.includes(w)).length / rw.length : (/remix|rmx|mix\b/i.test(h.title) && !/mix/i.test(title) ? -0.3 : 0);
    const edit = /radio edit|edit\b/i.test(h.title) && !/edit/i.test(title) ? -0.4 : 0;
    return { h, score: aOk + tOk + 0.5 * rOk + edit, aOk, tOk };
  }).filter(s => s.aOk >= 0.5 && s.tOk >= 0.6).sort((a, b) => b.score - a.score);
  return scored[0] ? { seconds: scored[0].h.duration, id: scored[0].h.id, matched: scored[0].h.artist.name + ' – ' + scored[0].h.title, confidence: +scored[0].score.toFixed(2) } : null;
}
const todo = [];
for (const s of shows) for (const t of parse(s.description)) { const k = norm(t.artist) + '|' + norm(t.title); if (!(k in cache) && !todo.some(x => x.k === k)) todo.push({ k, ...t }); }
console.log('to look up', todo.length);
let done = 0;
for (const t of todo) {
  let res = null;
  if (t.title) {
    const a = mainArtist(t.artist), p = plainTitle(t.title);
    for (const q of [`artist:"${a}" track:"${p}"`, `${a} ${p}`]) { res = pick(await search(q), t.artist, t.title); if (res) break; }
  }
  cache[t.k] = res;
  if (++done % 25 === 0) { fs.writeFileSync('lengths.json', JSON.stringify(cache)); console.log(done, '/', todo.length, 'found', Object.values(cache).filter(Boolean).length); }
}
fs.writeFileSync('lengths.json', JSON.stringify(cache));
console.log('done', Object.keys(cache).length, 'found', Object.values(cache).filter(Boolean).length);
