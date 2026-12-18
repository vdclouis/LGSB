// Makes the link preview's video and still from card.html: the head under
// its equalizer on the left, the title on the right, on orange.
//
// img/og-video.mp4: the bars run the site's idle loop (css/main.css, one
// 4/4 bar at 120 BPM every 2 seconds), four times over, 8 seconds in all.
// It's 24 fps, so each sixteenth-note step (125 ms) lasts exactly 3 frames.
// The video starts on a downbeat and ends just before one, so it loops
// without a seam. Messages, Discord and Telegram play it in previews.
//
// img/og-image.jpg: the first frame, where the bars hold the original
// artwork's shape. Every other platform shows it, and so do these until
// the video loads.
//
// The frames are rendered, not recorded: the bars' CSS animations are
// paused and set to each frame's time, so none are dropped. Each frame is
// shot at 2x and scaled down, for sharp text.
//
// Needs Node 20+, Google Chrome and ffmpeg. In this folder:
//
//   npm install
//   node capture.mjs
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const frames = path.join(here, 'frames');

const WIDTH = 1200, HEIGHT = 630, SCALE = 2;
const FPS = 24;
const LOOPS = 4;

fs.rmSync(frames, { recursive: true, force: true });
fs.mkdirSync(frames);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({
  viewport: { width: WIDTH, height: HEIGHT },
  deviceScaleFactor: SCALE,
  reducedMotion: 'no-preference',
});
await page.goto(pathToFileURL(path.join(here, 'card.html')).href);
// The idle loop's length, read from the bars' CSS animations, so the video
// still loops cleanly if it changes.
const LOOP = await page.evaluate(async () => {
  await document.fonts.ready;
  // fonts.check() also passes when no Poppins face exists at all (say the
  // stylesheet didn't load), so look for the loaded faces themselves.
  const loaded = (weight) => [...document.fonts].some((f) =>
    f.family.replace(/["']/g, '') === 'Poppins' && f.weight === weight && f.status === 'loaded');
  if (!loaded('700') || !loaded('800')) throw new Error('Poppins did not load: are you online?');
  const animations = document.getAnimations();
  if (!animations.length) throw new Error('The bars are not animated');
  const durations = new Set(animations.map((a) => a.effect.getComputedTiming().duration));
  if (durations.size !== 1) throw new Error('The bars loop at different lengths: ' + [...durations]);
  for (const a of animations) a.pause();
  return [...durations][0];
});
const COUNT = Math.round(LOOP * LOOPS / 1000 * FPS); // 192 frames for a 2 s loop

for (let i = 0; i < COUNT; i++) {
  const t = i * 1000 / FPS;
  await page.evaluate((t) => {
    for (const a of document.getAnimations()) a.currentTime = t;
  }, t);
  await page.screenshot({ path: path.join(frames, String(i).padStart(4, '0') + '.png') });
}
await browser.close();

const scale = `scale=${WIDTH}:${HEIGHT}:flags=lanczos`;
// H.264 in MP4 without sound, which every preview that plays video takes.
// yuv420p and faststart so players can start it straight away.
execFileSync('ffmpeg', [
  '-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', path.join(frames, '%04d.png'),
  '-vf', scale, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-tune', 'animation',
  '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-an',
  path.join(root, 'img/og-video.mp4'),
]);
execFileSync('ffmpeg', [
  '-loglevel', 'error', '-y', '-i', path.join(frames, '0000.png'),
  '-vf', scale, '-q:v', '2', path.join(root, 'img/og-image.jpg'),
]);
fs.rmSync(frames, { recursive: true, force: true });
for (const f of ['img/og-video.mp4', 'img/og-image.jpg']) {
  console.log(f, Math.round(fs.statSync(path.join(root, f)).size / 1024), 'KB');
}
console.log(`${COUNT} frames, ${LOOP * LOOPS / 1000}s at ${FPS} fps`);
