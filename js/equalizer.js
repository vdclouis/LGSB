// Drives the equalizer above the head from the sound that is playing.
//
// Every <audio> element is routed through one Web Audio analyser. While a
// clip plays, each column shows the loudness of one frequency band, lows on
// the left and highs on the right, in whole segments like an LED meter.
// When the sound stops the bars fall back and the CSS idle loop takes over.
//
// Browsers without Web Audio, and people who prefer reduced motion, keep the
// plain behaviour: the clip plays and the bars stay as the CSS draws them.
(function () {
  var AudioCtx = window.AudioContext || window.webkitAudioContext;
  var reduceMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var eq = document.querySelector('.eq');
  if (!AudioCtx || reduceMotion || !eq) return;

  // Routing a clip through Web Audio puts it in Web Audio's audio session.
  // On iOS that session is muted by the ring/silent switch, which a plain
  // <audio> element is not. Ask for the media-playback session instead
  // (Safari 16.4+). Older iOS has no way to ask, so there the clips play
  // unrouted and the bars keep their CSS loop.
  var ios = /iP(hone|ad|od)/.test(navigator.platform) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (navigator.audioSession) {
    try { navigator.audioSession.type = 'playback'; } catch (e) {}
  } else if (ios) {
    return;
  }

  var bars = eq.querySelectorAll('span');
  var SEGMENTS = 7;
  // FFT bins for each column, [from, to). With fftSize 512 a bin is the
  // sample rate / 512 wide: about 94 Hz at 48 kHz (most devices) and 86 Hz
  // at 44.1 kHz. At 48 kHz the columns cover roughly 95-280 Hz, 280-750 Hz,
  // 0.75-1.9 kHz, 1.9-4.7 kHz and 4.7-10.9 kHz. RANGE was measured on the
  // real clips, so it already accounts for this.
  var BANDS = [[1, 3], [3, 8], [8, 20], [20, 50], [50, 116]];
  // Band level (0-1) that shows one segment, and the level that fills the
  // column. Measured on the 15 clips: the lows are always loud and the highs
  // mostly quiet, so each column gets its own range to keep all five moving.
  var RANGE = [[0.45, 0.80], [0.25, 0.70], [0.08, 0.50], [0.04, 0.48], [0.03, 0.50]];
  // How many segments a column may drop per second once the band goes quiet.
  var FALL = 14;
  // How long the bars wait after the last sound before handing back to CSS.
  var IDLE_AFTER = 250;

  var ctx, analyser, data, frame, last, quietSince;
  var shown = [0, 0, 0, 0, 0];

  function inset(n) {
    // Same clip as the CSS keyframes: hide 7 - n segment pitches, and put the
    // edge in the middle of the gap so no sliver of a hidden segment shows.
    return 'inset(' + ((SEGMENTS - n) * 100 / SEGMENTS + 2.5429).toFixed(4) + '% 0 0 0)';
  }

  function anyPlaying() {
    var sounds = document.getElementsByTagName('audio');
    for (var i = 0; i < sounds.length; i++) {
      if (!sounds[i].paused && !sounds[i].ended) return true;
    }
    return false;
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = null;
    eq.classList.remove('live');
    for (var i = 0; i < bars.length; i++) bars[i].style.clipPath = '';
  }

  function draw(now) {
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    analyser.getByteFrequencyData(data);

    var settled = true;
    for (var i = 0; i < bars.length; i++) {
      var sum = 0, from = BANDS[i][0], to = BANDS[i][1];
      for (var b = from; b < to; b++) sum += data[b];
      var level = sum / (to - from) / 255;
      var lo = RANGE[i][0], hi = RANGE[i][1];
      var target = 1 + Math.round((level - lo) / (hi - lo) * (SEGMENTS - 1));
      target = Math.max(1, Math.min(SEGMENTS, target));
      // Rise at once, fall at a steady rate, like a meter with peak release.
      shown[i] = target >= shown[i] ? target : Math.max(target, shown[i] - FALL * dt);
      var n = Math.max(1, Math.round(shown[i]));
      bars[i].style.clipPath = inset(n);
      if (n > 1) settled = false;
    }

    if (anyPlaying()) {
      quietSince = null;
    } else if (settled) {
      quietSince = quietSince || now;
      if (now - quietSince > IDLE_AFTER) return stop();
    }
    frame = requestAnimationFrame(draw);
  }

  function connect(sound) {
    if (!ctx) {
      ctx = new AudioCtx();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      analyser.minDecibels = -80;
      analyser.maxDecibels = -20;
      data = new Uint8Array(analyser.frequencyBinCount);
      analyser.connect(ctx.destination);
    }
    // Tapping a tile is the user gesture that lets the context start, or
    // restart: besides 'suspended', Safari reports 'interrupted' after a
    // phone call or Siri. A routed clip is silent until the context runs.
    if (ctx.state !== 'running') {
      var resumed = ctx.resume();
      if (resumed && resumed.catch) resumed.catch(function () {});
    }
    if (!sound.eqSource) {
      sound.eqSource = ctx.createMediaElementSource(sound);
      sound.eqSource.connect(analyser);
    }
    if (!frame) {
      eq.classList.add('live');
      last = null;
      quietSince = null;
      shown = [0, 0, 0, 0, 0];
      frame = requestAnimationFrame(draw);
    }
  }

  window.equalizer = { connect: connect };
})();
