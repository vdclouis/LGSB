// Drives the equalizer above the head from whatever is playing.
//
// Soundboard clips: every <audio> element is routed through one Web Audio
// analyser, and each column shows the loudness of one frequency band, lows
// on the left and highs on the right, in whole segments like an LED meter.
//
// The It Is What It Is show (js/player.js): it plays inside SoundCloud's
// embed, whose sound the page cannot analyse. What the page can read is the
// show's waveform, which SoundCloud publishes: one loudness value every few
// seconds. So the bars play a steady house groove (kick in the lows,
// hi-hats in the highs, the mids in between) and the show's real loudness
// at that moment sets how high they go: quiet intros and breakdowns stay
// low, the peaks fill the columns.
//
// A clip wins over the show. With nothing playing, the bars settle back to
// the original artwork's shape (css/main.css) and stay still.
//
// Others can follow the bars with equalizer.listen(fn): fn gets each
// frame's segments per column (five numbers, 1-7), and null once nothing
// plays. js/favicon.js uses it to animate the tab's icon. Browsers stop
// animation frames in a hidden tab, where the icon matters most, so while
// the tab is hidden and someone listens the bars tick on a timer instead.
//
// People who prefer reduced motion keep the still artwork. Browsers without
// Web Audio (and older iOS, see below) play clips unrouted: the page can't
// hear them, so while one plays the bars play the show's groove at a
// steady loudness, following the clip's own position.
(function () {
  var reduceMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var eq = document.querySelector('.eq');
  if (reduceMotion || !eq) return;

  // Routing a clip through Web Audio puts it in Web Audio's audio session.
  // On iOS that session is muted by the ring/silent switch, which a plain
  // <audio> element is not. Ask for the media-playback session instead
  // (Safari 16.4+). Older iOS has no way to ask, so there the clips play
  // unrouted.
  var AudioCtx = window.AudioContext || window.webkitAudioContext;
  var ios = /iP(hone|ad|od)/.test(navigator.platform) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (navigator.audioSession) {
    try { navigator.audioSession.type = 'playback'; } catch (e) {}
  } else if (ios) {
    AudioCtx = null;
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
  // How many segments a column may drop per second once its level falls.
  var FALL = 14;
  // Segments per column at rest: the original artwork, as in css/main.css.
  var REST = [5, 3, 7, 5, 3];
  // How long the bars wait after the last sound before handing back to CSS.
  var IDLE_AFTER = 250;
  // The groove for the show, in beats per minute.
  var BPM = 124;
  // How loud the groove plays for a clip the page can't hear (0-1).
  var UNROUTED_LOUDNESS = 0.75;
  // Ticks per second while the tab is hidden. Browsers may slow timers in
  // a background tab (Chrome: to once a second), less so while it plays.
  var HIDDEN_FPS = 15;

  var ctx, analyser, data, frame, timer, running, last, quietSince;
  var listeners = [];
  var shown = REST.slice();
  var show = { audible: false, position: 0, at: 0, duration: 0, loudness: null };

  function inset(n) {
    // Same clip as the CSS keyframes: hide 7 - n segment pitches, and put the
    // edge in the middle of the gap so no sliver of a hidden segment shows.
    return 'inset(' + ((SEGMENTS - n) * 100 / SEGMENTS + 2.5429).toFixed(4) + '% 0 0 0)';
  }

  // A clip playing now that connect() marked with key: 'eqSource' for one
  // routed through the analyser, 'eqUnrouted' for one that isn't.
  function playingClip(key) {
    var sounds = document.getElementsByTagName('audio');
    for (var i = 0; i < sounds.length; i++) {
      if (sounds[i][key] && !sounds[i].paused && !sounds[i].ended) return sounds[i];
    }
    return null;
  }

  // Segments per column from the analyser.
  function clipTargets() {
    analyser.getByteFrequencyData(data);
    var targets = [];
    for (var i = 0; i < bars.length; i++) {
      var sum = 0, from = BANDS[i][0], to = BANDS[i][1];
      for (var b = from; b < to; b++) sum += data[b];
      var level = sum / (to - from) / 255;
      var lo = RANGE[i][0], hi = RANGE[i][1];
      targets.push(1 + Math.round((level - lo) / (hi - lo) * (SEGMENTS - 1)));
    }
    return targets;
  }

  // A fixed pseudo-random number in [0, 1) for a sixteenth note and column,
  // so the groove varies from step to step but never flickers within one.
  function chance(step, column) {
    var x = Math.sin(step * 12.9898 + column * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  // Loudness of the show (0.15-1) at a position, from its waveform.
  function loudnessAt(ms) {
    var samples = show.loudness;
    if (!samples || !show.duration) return 0.75;
    var at = Math.min(samples.length - 1, Math.max(0, ms / show.duration * samples.length));
    var i = Math.floor(at), f = at - i;
    var next = samples[Math.min(samples.length - 1, i + 1)];
    return samples[i] + (next - samples[i]) * f;
  }

  // Segments per column for a house groove ms into the music, scaled by
  // loudness (0-1).
  function grooveTargets(ms, loud) {
    var beats = ms / (60000 / BPM);
    var step = Math.floor(beats * 4); // sixteenth notes
    var kick = Math.exp(-(beats % 1) * 5); // on every beat, then decays
    var eighth = (beats * 2) % 1;
    var offbeat = Math.floor(beats * 2) % 2 === 1;
    var hat = Math.exp(-eighth * 8) * (offbeat ? 1 : 0.45); // open on the "and"
    var levels = [
      0.35 + 0.65 * kick,
      0.25 + 0.5 * kick + 0.25 * chance(step, 1),
      0.3 + 0.2 * kick + 0.5 * chance(step, 2),
      0.2 + 0.45 * hat + 0.35 * chance(step, 3),
      0.1 + 0.7 * hat + 0.2 * chance(step, 4)
    ];
    return levels.map(function (level) {
      return 1 + Math.round(level * loud * (SEGMENTS - 1));
    });
  }

  // Segments per column for the show: the groove at this point of the show,
  // scaled by how loud the show is there. The beat follows the show's
  // position, so it stops on pause and moves with a seek.
  function showTargets(now) {
    var ms = show.position + (now - show.at);
    if (show.duration) ms = Math.min(ms, show.duration);
    return grooveTargets(ms, loudnessAt(ms));
  }

  // A listener that throws mustn't stop the bars: report it and go on.
  function tell(levels) {
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](levels);
      } catch (e) {
        setTimeout(function () { throw e; });
      }
    }
  }

  // The next frame: an animation frame, or a timer in a hidden tab.
  function next() {
    if (document.hidden && listeners.length) {
      timer = setTimeout(function () { timer = null; draw(performance.now()); }, 1000 / HIDDEN_FPS);
    } else {
      frame = requestAnimationFrame(draw);
    }
  }

  function cancel() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = null;
  }

  function stop() {
    cancel();
    running = false;
    for (var i = 0; i < bars.length; i++) bars[i].style.clipPath = '';
    tell(null);
  }

  function draw(now) {
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;

    var clip = analyser && playingClip('eqSource');
    var unrouted = !clip && playingClip('eqUnrouted');
    var source = clip ? 'clip' : unrouted ? 'unrouted' : show.audible ? 'show' : null;
    var targets = source === 'clip' ? clipTargets() :
      source === 'unrouted' ? grooveTargets(unrouted.currentTime * 1000, UNROUTED_LOUDNESS) :
      source === 'show' ? showTargets(now) : REST;

    var settled = true;
    var levels = [];
    for (var i = 0; i < bars.length; i++) {
      var target = Math.max(1, Math.min(SEGMENTS, targets[i]));
      // Rise at once, fall at a steady rate, like a meter with peak release.
      shown[i] = target >= shown[i] ? target : Math.max(target, shown[i] - FALL * dt);
      var n = Math.max(1, Math.round(shown[i]));
      bars[i].style.clipPath = inset(n);
      levels.push(n);
      if (n !== REST[i]) settled = false;
    }
    tell(levels);

    if (source) {
      quietSince = null;
    } else if (settled) {
      quietSince = quietSince || now;
      if (now - quietSince > IDLE_AFTER) return stop();
    }
    next();
  }

  function run() {
    if (running) return;
    running = true;
    last = null;
    quietSince = null;
    shown = REST.slice();
    next();
  }

  // Switch between animation frames and the timer as the tab hides or shows.
  document.addEventListener('visibilitychange', function () {
    if (!running) return;
    cancel();
    next();
  });

  function listen(fn) {
    listeners.push(fn);
  }

  // A clip is about to play: route it through the analyser, or where that
  // isn't possible, have the bars play the groove while it plays.
  function connect(sound) {
    if (!AudioCtx) {
      sound.eqUnrouted = true;
      run();
      return;
    }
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
    run();
  }

  // Waveform values run from silence to the loudest point of the show.
  // Spread them over 0.15-1 between the show's quietest tenth and its peak,
  // so the bars react to the show's own dynamics.
  function normalise(samples) {
    if (!samples || !samples.length) return null;
    var sorted = samples.slice().sort(function (a, b) { return a - b; });
    var floor = sorted[Math.floor(sorted.length * 0.1)];
    var peak = sorted[sorted.length - 1];
    var span = Math.max(1, peak - floor);
    return samples.map(function (s) {
      return 0.15 + 0.85 * Math.max(0, Math.min(1, (s - floor) / span));
    });
  }

  // The player reports on the show. Any of: audible (playing and not
  // muted), position and duration in ms, and waveform (an array of
  // numbers, or null while it loads).
  function setShow(state) {
    var now = performance.now();
    if ('position' in state) {
      show.position = state.position;
      show.at = now;
    }
    if ('audible' in state && state.audible !== show.audible) {
      // Hold the position where it was when the show stopped or started.
      if (show.audible) show.position += now - show.at;
      show.audible = state.audible;
      show.at = now;
    }
    if ('duration' in state) show.duration = state.duration;
    if ('waveform' in state) show.loudness = normalise(state.waveform);
    if (show.audible) run();
  }

  window.equalizer = { connect: connect, show: setShow, listen: listen };
})();
