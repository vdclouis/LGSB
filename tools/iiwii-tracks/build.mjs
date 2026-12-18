// Step 4: estimate when each track starts and write data/iiwii-tracks.json,
// which js/player.js reads: { "laurent-garnier/<show>": [[start s, artist, title], ...] }.
import fs from 'fs';
import path from 'path';
import { parse } from './parse.mjs';
import { align } from './align.mjs';
const here = path.dirname(new URL(import.meta.url).pathname);
const read = f => JSON.parse(fs.readFileSync(path.join(here, 'work', f), 'utf8'));
const shows = read('shows.json'), waves = read('waves.json'), lengths = read('lengths.json');
const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const out = {};
let shows_ = 0, tracks_ = 0, known = 0, onDip = 0;
for (const s of shows) {
  const tracks = parse(s.description).map(t => ({ ...t, seconds: (lengths[norm(t.artist) + '|' + norm(t.title)] || {}).seconds || null }));
  if (!tracks.length || !waves[s.url]) continue;
  const a = align(tracks, waves[s.url], s.duration / 1000);
  if (!a) continue;
  out[s.url.replace(/^https:\/\/soundcloud\.com\//, '')] = tracks.map((t, i) => [a.starts[i].t, t.artist, t.title]);
  shows_++; tracks_ += tracks.length; known += tracks.filter(t => t.seconds).length; onDip += a.starts.filter(x => x.onDip).length;
}
fs.writeFileSync(path.join(here, '../../data/iiwii-tracks.json'), JSON.stringify(out));
console.log(`${shows_} shows, ${tracks_} tracks; lengths known for ${known}; ${onDip} of ${tracks_ - shows_} track changes at a quiet moment`);
