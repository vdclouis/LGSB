// Split a show description into { artist, title, label } tracks, in play order.
const HEADER = /it is what it is|saison\s*\d|season\s*\d|episode\s*\d|artwork|https?:|www\.|instagram|^radio ?show|^dj ?(mix|set)|recorded|no (track|play) ?list/i;
export function parse(desc) {
  const tracks = [];
  for (let line of desc.split(/\r?\n/)) {
    line = line.replace(/\s+/g, ' ').trim();
    const numbered = /^\d{1,2}\s*[-–.)]/.test(line);
    if (!line || (!numbered && HEADER.test(line))) continue;
    line = line.replace(/^\d{1,2}\s*[-–.)]\s*/, '');
    if (/^[-–—_\s]*$/.test(line)) continue;
    let p = line.split(/\s+[-–—]+\s*|\s*[-–—]+\s+/).map(x => x.trim()).filter(Boolean);
    if (p.length < 2) p = line.split(/\s*[-–—]+\s*/).map(x => x.trim()).filter(Boolean);
    if (p.length < 2) {
      // A numbered line is still a track in the running order, even without a title.
      if (numbered && p.length) tracks.push({ artist: p[0].replace(/^[-–—]+/, ''), title: '', label: null });
      continue;
    }
    tracks.push({ artist: p[0], title: p[1], label: p.slice(2).join(' – ') || null });
  }
  return tracks;
}
