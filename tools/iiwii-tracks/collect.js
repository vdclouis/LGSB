// Step 1: collect every show's title, length, description and waveform URL.
// SoundCloud gives these to its embed, so this runs in a browser: open the
// site (bundle exec jekyll serve, or the Docker command in the README),
// paste this into the console and wait a few minutes. It downloads
// shows.json; move it to tools/iiwii-tracks/work/.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const frame = document.createElement('iframe');
  frame.allow = 'autoplay';
  // Season 1's shows are MP3s on archive.org, not on SoundCloud: skip it.
  const playlists = IIWII_SEASONS.filter(s => s.url);
  frame.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(playlists[0].url) + '&auto_play=false';
  document.body.appendChild(frame);
  const w = SC.Widget(frame);
  await new Promise(r => w.bind(SC.Widget.Events.READY, r));
  const get = f => new Promise(r => w[f](r));
  const shows = [];
  for (const s of playlists) {
    await new Promise(r => w.load(s.url, { auto_play: false, callback: r }));
    await sleep(500);
    const n = (await get('getSounds')).length;
    for (let i = 0; i < n; i++) {
      w.skip(i); w.pause(); w.setVolume(0);
      let sound = null;
      // The embed fetches a show's details only when it gets to it.
      for (let k = 0; k < 40; k++) {
        sound = await get('getCurrentSound');
        if (sound && sound.title && (await get('getCurrentSoundIndex')) === i) break;
        sound = null; await sleep(150);
      }
      w.pause();
      if (!sound) { console.warn('No details for show', i + 1, 'of season', s.season); continue; }
      shows.push({ season: s.season, index: i, title: sound.title, url: sound.permalink_url, duration: sound.full_duration || sound.duration, description: sound.description || '', waveform: sound.waveform_url });
    }
  }
  frame.remove();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(shows, null, 1)], { type: 'application/json' }));
  a.download = 'shows.json';
  a.click();
  console.log(shows.length, 'shows');
})();
