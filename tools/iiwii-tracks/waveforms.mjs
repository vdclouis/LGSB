// Step 2: fetch each show's waveform (about 1,800 loudness samples) into work/waves.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), 'work'));
const shows = JSON.parse(fs.readFileSync('shows.json', 'utf8'));
const waves = fs.existsSync('waves.json') ? JSON.parse(fs.readFileSync('waves.json', 'utf8')) : {};
for (const s of shows) {
  if (waves[s.url] || !/^https:\/\/wave\.sndcdn\.com\//.test(s.waveform)) continue;
  waves[s.url] = (await (await fetch(s.waveform)).json()).samples;
}
fs.writeFileSync('waves.json', JSON.stringify(waves));
console.log(Object.keys(waves).length, 'waveforms');
