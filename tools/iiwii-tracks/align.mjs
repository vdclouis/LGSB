// Estimate where each track starts in a show from track lengths and dips in the waveform.
const median = a => { const s = a.filter(x => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

// Smoothed loudness, and its level over the few minutes around each sample.
function levels(samples, duration) {
  const S = samples.length, dt = duration / S;
  const v = samples.map((_, k) => median(samples.slice(Math.max(0, k - 1), k + 2)));
  const half = Math.max(5, Math.round(150 / dt));
  const base = v.map((_, k) => { const w = v.slice(Math.max(0, k - half), k + half).sort((a, b) => a - b); return w[Math.floor(w.length * 0.6)]; });
  return { v, base, dt };
}

// Places where the loudness steps up or down and stays there: tracks are
// mastered at different levels, so one often marks a change in a seamless mix.
export function stepsOf(samples, duration) {
  const { v, base, dt } = levels(samples, duration);
  const w = Math.max(3, Math.round(30 / dt)), S = v.length;
  const mean = (a, b) => { let t = 0; for (let k = a; k < b; k++) t += v[k]; return t / (b - a); };
  const step = v.map((_, k) => k < w || k > S - w ? 0 : Math.abs(mean(k, k + w) - mean(k - w, k)) / base[k]);
  const out = [];
  for (let k = w; k < S - w; k++) {
    if (step[k] < 0.12) continue;
    let top = true;
    for (let j = Math.max(0, k - w); j < Math.min(S, k + w); j++) if (step[j] > step[k]) { top = false; break; }
    if (top) out.push({ t: k * dt, strength: Math.min(1, (step[k] - 0.08) * 4) });
  }
  return out;
}

export function dipsOf(samples, duration) {
  const S = samples.length;
  const { v, base, dt } = levels(samples, duration);
  const dips = [];
  for (let k = 0; k < S; k++) {
    if (!(v[k] < 0.8 * base[k])) continue;
    let j = k; while (j < S && v[j] < 0.85 * base[j]) j++;
    const last = dips[dips.length - 1];
    if (last && (k - last.to) * dt < 8) { last.to = j; last.sum += v.slice(k, j).reduce((a, b) => a + b, 0); last.bsum += base.slice(k, j).reduce((a, b) => a + b, 0); }
    else dips.push({ from: k, to: j, sum: v.slice(k, j).reduce((a, b) => a + b, 0), bsum: base.slice(k, j).reduce((a, b) => a + b, 0) });
    k = j;
  }
  return dips.map(d => {
    const len = (d.to - d.from) * dt, depth = 1 - d.sum / d.bsum;
    return { start: d.from * dt, end: d.to * dt, strength: Math.min(1, depth * 2.5) * Math.min(1, len / 15) };
  }).filter(d => d.end - d.start >= 4 && d.start > 20 && d.end < duration - 20);
}

const INTRO_TYPICAL = 45; // s: the jingle and a few words
const INTRO_MAX = 300;    // s: the latest the first track may start

export function align(tracks, samples, duration, opts = {}) {
  const N = tracks.length;
  if (!N) return null;
  const known = tracks.map(t => t.seconds || null);
  const typical = median(known) || 330;
  const e = known.map(x => x || typical);
  const r = Math.min(1.2, Math.max(0.45, duration / e.reduce((a, b) => a + b, 0)));
  const dips = dipsOf(samples, duration);
  const bonus = opts.bonus ?? 3;
  // Candidate starts: the end of every dip (the next track comes in), plus a grid for seamless mixes.
  const cands = [{ t: 0, s: 0 }];
  for (const d of dips) cands.push({ t: d.end, s: d.strength, dip: d });
  for (const st of stepsOf(samples, duration)) {
    if (!dips.some(d => Math.abs(d.end - st.t) < 20 || (st.t > d.start && st.t < d.end))) cands.push({ t: st.t, s: 0.6 * st.strength, step: true });
  }
  for (let t = 20; t < duration - 20; t += 15) cands.push({ t, s: 0 });
  cands.sort((a, b) => a.t - b.t);
  const C = cands.length;
  const cost = (L, i) => {
    const exp = r * e[i], sd = known[i] ? 0.22 * exp + 20 : 0.5 * exp;
    const z = (L - exp) / sd; return 0.5 * z * z;
  };
  // The first track comes after the show's intro: a jingle of about 33 s,
  // then usually Laurent talking, which shows as a dip ending when the
  // music starts. So it may start at any candidate in the first few
  // minutes; one before the jingle ends costs a lot, a long intro a little.
  const introCost = t => t < 30 ? 2 : t <= INTRO_TYPICAL ? 0 : 0.5 * ((t - INTRO_TYPICAL) / 120) ** 2;
  // best[i][c]: best score with track i starting at candidate c.
  const best = Array.from({ length: N }, () => new Float64Array(C).fill(-Infinity));
  const from = Array.from({ length: N }, () => new Int32Array(C).fill(-1));
  for (let c = 0; c < C && cands[c].t <= INTRO_MAX; c++) best[0][c] = cands[c].s * bonus - introCost(cands[c].t);
  for (let i = 1; i < N; i++) {
    for (let c = 1; c < C; c++) {
      const bc = cands[c].s * bonus;
      let b = -Infinity, f = -1;
      for (let p = 0; p < c; p++) {
        if (best[i - 1][p] === -Infinity) continue;
        const L = cands[c].t - cands[p].t;
        if (L < 45) continue;
        const sc = best[i - 1][p] - cost(L, i - 1) + bc;
        if (sc > b) { b = sc; f = p; }
      }
      best[i][c] = b; from[i][c] = f;
    }
  }
  let end = -1, top = -Infinity;
  for (let c = 0; c < C; c++) {
    if (best[N - 1][c] === -Infinity) continue;
    const sc = best[N - 1][c] - cost(duration - cands[c].t, N - 1);
    if (sc > top) { top = sc; end = c; }
  }
  if (end < 0) return null;
  const pick = new Array(N); pick[N - 1] = end;
  for (let i = N - 1; i > 0; i--) pick[i - 1] = from[i][pick[i]];
  return { r, dips, starts: pick.map(c => ({ t: Math.round(cands[c].t), onDip: !!cands[c].dip, onStep: !!cands[c].step })) };
}
