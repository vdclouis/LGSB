// Step 1b: add Season 1 to work/shows.json and work/waves.json, and write
// each show's waveform where _data/iiwii.yml says (waveform), for the
// equalizer. Its shows
// aren't on SoundCloud (collect.js skips them): they're MP3s on archive.org,
// listed in _data/iiwii.yml, with their tracklists in season-1.json. Each
// MP3 is decoded with ffmpeg (needs it on the PATH; about an hour of audio
// each, streamed, not saved) into a waveform like SoundCloud's: 1,800
// loudness samples over the show. Run it after collect.js, which rewrites
// shows.json; shows already in waves.json aren't decoded again.
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.join(here, 'work'));

const SAMPLES = 1800, RATE = 4000; // Hz, plenty for loudness

// The seasons in _data/iiwii.yml that list their shows. A small reader for
// that file's own layout, not YAML in general: "- season: n", then under
// "shows:" one "- title:" per show, followed by its page, audio, duration
// and waveform.
function archiveSeasons() {
  const out = [];
  let season = null, show = null;
  for (const line of fs.readFileSync(path.join(here, '../../_data/iiwii.yml'), 'utf8').split('\n')) {
    let m;
    if ((m = /^- season:\s*(\d+)/.exec(line))) { season = { season: +m[1], shows: [] }; out.push(season); show = null; }
    else if ((m = /^\s+- title:\s*"?(.*?)"?\s*$/.exec(line)) && season) { show = { title: m[1] }; season.shows.push(show); }
    else if ((m = /^\s+(page|audio|duration|waveform):\s*(\S+)/.exec(line)) && show) show[m[1]] = m[1] === 'duration' ? +m[2] : m[2];
  }
  return out.filter(s => s.shows.length);
}

// Decode an MP3 to mono 16-bit samples and return its waveform (RMS per
// slice, scaled to 0-140 like SoundCloud's) and its length in ms.
function waveform(url) {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', url, '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1']);
    const chunks = [];
    let err = '';
    ff.stdout.on('data', c => chunks.push(c));
    ff.stderr.on('data', c => { err += c; });
    ff.on('error', reject);
    ff.on('close', code => {
      if (code) return reject(new Error('ffmpeg: ' + err.trim()));
      const buf = Buffer.concat(chunks);
      const n = Math.floor(buf.length / 2), per = n / SAMPLES;
      const rms = [];
      for (let i = 0; i < SAMPLES; i++) {
        let sum = 0;
        const a = Math.floor(i * per), b = Math.max(a + 1, Math.floor((i + 1) * per));
        for (let k = a; k < b; k++) { const v = buf.readInt16LE(k * 2); sum += v * v; }
        rms.push(Math.sqrt(sum / (b - a)));
      }
      const peak = Math.max(...rms) || 1;
      resolve({ samples: rms.map(v => Math.round(v / peak * 140)), ms: Math.round(n / RATE * 1000) });
    });
  });
}

const tracklists = JSON.parse(fs.readFileSync(path.join(here, 'season-1.json'), 'utf8'));
let shows = JSON.parse(fs.readFileSync('shows.json', 'utf8'));
const waves = fs.existsSync('waves.json') ? JSON.parse(fs.readFileSync('waves.json', 'utf8')) : {};
const lengths = fs.existsSync('archive-lengths.json') ? JSON.parse(fs.readFileSync('archive-lengths.json', 'utf8')) : {};

for (const s of archiveSeasons()) {
  shows = shows.filter(x => x.season !== s.season);
  for (const [i, show] of s.shows.entries()) {
    const list = tracklists[show.page];
    if (!waves[show.page] || !lengths[show.page]) {
      process.stdout.write('Decoding season ' + s.season + ' show ' + (i + 1) + '... ');
      // archive.org sometimes times out: try again a couple of times.
      let w;
      for (let attempt = 1; !w; attempt++) {
        try { w = await waveform(show.audio); }
        catch (e) { if (attempt === 3) throw e; console.log('failed, retrying'); }
      }
      waves[show.page] = w.samples;
      lengths[show.page] = w.ms;
      console.log(Math.round(w.ms / 1000) + ' s');
      fs.writeFileSync('waves.json', JSON.stringify(waves));
      fs.writeFileSync('archive-lengths.json', JSON.stringify(lengths));
    }
    // In SoundCloud's waveform format, so the player reads both alike.
    if (show.waveform) {
      const file = path.join(here, '../..', show.waveform);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ width: waves[show.page].length, height: 140, samples: waves[show.page] }) + '\n');
    }
    if (!list) console.warn('No tracklist for', show.page);
    shows.push({
      season: s.season,
      index: i,
      title: show.title,
      url: show.page,
      duration: lengths[show.page],
      // Numbered, so parse.mjs keeps every line as a track.
      description: list ? list.tracks.map((t, k) => (k + 1) + '. ' + t).join('\n') : '',
      waveform: show.audio
    });
  }
}
shows.sort((a, b) => a.season - b.season || a.index - b.index);
fs.writeFileSync('shows.json', JSON.stringify(shows, null, 1));
console.log(shows.length, 'shows');
