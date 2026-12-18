// The It Is What It Is player in the sidebar.
//
// The shows live on SoundCloud, one playlist per season (_data/iiwii.yml).
// A hidden SoundCloud embed plays them; this script draws the controls and
// drives the embed through SoundCloud's Widget API:
// https://developers.soundcloud.com/docs/api/html5-widget
//
// - It plays the seasons in order, oldest first. Within a season the embed
//   moves from show to show by itself; at the end of a season this loads
//   the next one, and after the last season it starts over.
// - Shuffle picks a random show from any season; previous retraces them.
// - It tries to start on arrival. Browsers block sound until the visitor
//   does something, so if that fails it starts on their first click or key.
// - While a soundboard clip plays, the show fades out so the clip comes
//   through, and back in when it ends.
// - It tells the equalizer above the head (js/equalizer.js) where the show
//   is and how loud it gets, so the bars dance to it.
// - Under the show's title it names the track playing, and lists the show's
//   tracks. The shows' descriptions list their tracks but not when they
//   play, so the start times in data/iiwii-tracks.json are estimates, made
//   by tools/iiwii-tracks from each track's length and the show's waveform
//   (dips where Laurent talks between tracks, steps in loudness).
(function () {
  var seasons = window.IIWII_SEASONS || [];
  var root = document.querySelector('.player');
  if (!root || !seasons.length) return;

  var $ = function (selector) { return root.querySelector(selector); };
  var ui = {
    title: $('.player-title a'),
    elapsed: $('[data-elapsed]'),
    duration: $('[data-duration]'),
    fill: $('.player-fill'),
    bar: $('.player-bar'),
    seek: $('[data-seek]'),
    play: $('[data-play]'),
    prev: $('[data-prev]'),
    next: $('[data-next]'),
    shuffle: $('[data-shuffle]'),
    mute: $('[data-mute]'),
    volume: $('[data-volume]'),
    track: $('[data-track]'),
    trackNumber: $('[data-track-number]'),
    trackName: $('[data-track-name]'),
    tracklist: $('#player-tracklist'),
    tracks: $('[data-tracklist]')
  };

  var RESTART_AFTER = 3000; // ms in: past this, previous restarts the show

  var widget;
  var ready = false;
  var playing = false;
  var userPaused = false;
  var season = 0;        // index into seasons
  var index = 0;         // show index within the season's playlist
  var counts = {};       // season index -> number of shows
  var durationMs = 0;
  var positionMs = 0;
  var seeking = false;
  var shuffle = false;
  var history = [];      // shows played, for previous in shuffle mode
  var afterLoad = null;  // what to do once a newly loaded season is ready
  var volume = 100;
  var muted = false;
  var ducked = false;     // a soundboard clip is playing
  var level = 100;        // the embed's volume now, 0-100
  var fadeTimer;
  var waveforms = {};     // waveform URL -> loudness samples
  var waveformUrl = null; // the current show's
  var tracklists = null;  // promise of data/iiwii-tracks.json
  var showKey = null;     // the current show's SoundCloud path
  var tracks = null;      // its tracks: [start in seconds, artist, title]
  var trackIndex = -1;    // the one under the playhead

  // Pass news about the show to the equalizer, if it runs.
  function tellEqualizer(state) {
    if (window.equalizer && window.equalizer.show) window.equalizer.show(state);
  }

  // Times: 1:02:25 for an hour or more, else 13:51. Once the show is an
  // hour or longer, the elapsed time uses hours too (0:13:51), as designed.
  function clock(ms, withHours) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor(s / 60) % 60;
    var ss = ('0' + (s % 60)).slice(-2);
    if (h || withHours) return h + ':' + ('0' + m).slice(-2) + ':' + ss;
    return m + ':' + ss;
  }

  // "IIWII S02 - Show 01" and "IIWII - Season 6 - Show 01 (Novembre)" both
  // read "IIWII - Season 2 - Show 1"; the full title stays in the tooltip.
  function displayTitle(title) {
    var m = /^IIWII\s*-?\s*S(?:eason)?\s*0*(\d+)\s*-\s*Show\s*0*(\d+)/i.exec(title || '');
    return m ? 'IIWII - Season ' + m[1] + ' - Show ' + m[2] : (title || 'It Is What It Is');
  }

  function render() {
    var hours = durationMs >= 3600000;
    var shownMs = seeking ? ui.seek.value / 1000 * durationMs : positionMs;
    var progress = durationMs ? Math.min(1, shownMs / durationMs) : 0;
    ui.elapsed.textContent = clock(shownMs, hours);
    ui.duration.textContent = clock(durationMs, hours);
    ui.fill.style.setProperty('--progress', progress);
    if (!seeking) ui.seek.value = Math.round(progress * 1000);
    ui.seek.setAttribute('aria-valuetext', clock(shownMs, hours) + ' sur ' + clock(durationMs, hours));
    renderTrack(shownMs);
  }

  // The track under the playhead: while scrubbing too, so the line says
  // where a release would land.
  function trackLabel(t) {
    return t[2] ? t[1] + ' – ' + t[2] : t[1];
  }
  function renderTrack(ms) {
    if (!tracks) return;
    var i = 0;
    while (i + 1 < tracks.length && tracks[i + 1][0] * 1000 <= ms) i++;
    if (i === trackIndex) return;
    trackIndex = i;
    ui.trackNumber.textContent = ('0' + (i + 1)).slice(-2);
    ui.trackName.textContent = trackLabel(tracks[i]);
    var items = ui.tracks.children;
    for (var k = 0; k < items.length; k++) {
      if (k === i) items[k].setAttribute('aria-current', 'true');
      else items[k].removeAttribute('aria-current');
    }
  }

  // Show the tracks of the show at this SoundCloud path, if it has any.
  function loadTracks(key) {
    if (key === showKey) return;
    showKey = key;
    tracks = null;
    trackIndex = -1;
    ui.track.hidden = true;
    showTracklist(false);
    if (!tracklists) {
      tracklists = fetch('data/iiwii-tracks.json').then(function (response) {
        return response.json();
      }).catch(function () { return {}; });
    }
    tracklists.then(function (all) {
      if (key !== showKey || !all[key] || !all[key].length) return;
      tracks = all[key];
      ui.tracks.innerHTML = '';
      tracks.forEach(function (t, k) {
        var item = document.createElement('li');
        var button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = '<span class="player-tracklist-number"></span><span class="player-tracklist-name"></span><span class="player-tracklist-time"></span>';
        button.children[0].textContent = ('0' + (k + 1)).slice(-2);
        button.children[1].textContent = trackLabel(t);
        button.children[2].textContent = clock(t[0] * 1000);
        button.addEventListener('click', function () { playFrom(t[0] * 1000); });
        item.appendChild(button);
        ui.tracks.appendChild(item);
      });
      ui.track.hidden = false;
      renderTrack(seeking ? ui.seek.value / 1000 * durationMs : positionMs);
    });
  }

  function showTracklist(open) {
    ui.tracklist.hidden = !open;
    ui.track.setAttribute('aria-expanded', String(open));
    if (!open) return;
    var current = ui.tracks.children[trackIndex];
    if (current) current.scrollIntoView({ block: 'nearest' });
  }

  function setPlaying(value) {
    playing = value;
    root.classList.toggle('playing', value);
    ui.play.setAttribute('aria-label', value ? 'Pause' : 'Lecture');
    tellEqualizer({ audible: playing && !muted && volume > 0, position: positionMs });
  }

  // Set the embed's volume: at once, or with fade, over a moment: out
  // quickly when a clip starts, back in gently when it ends.
  function setLevel(target, fade) {
    clearInterval(fadeTimer);
    if (!widget) return;
    if (!fade || Math.abs(target - level) < 1) {
      level = target;
      widget.setVolume(Math.round(level));
      return;
    }
    var from = level, start = Date.now(), ms = target < from ? 150 : 600;
    fadeTimer = setInterval(function () {
      var t = Math.min(1, (Date.now() - start) / ms);
      level = from + (target - from) * t;
      widget.setVolume(Math.round(level));
      if (t >= 1) clearInterval(fadeTimer);
    }, 30);
  }

  function applyVolume(fade) {
    setLevel(muted || ducked ? 0 : volume, fade);
    tellEqualizer({ audible: playing && !muted && volume > 0 });
    ui.mute.setAttribute('aria-pressed', String(muted));
    ui.mute.setAttribute('aria-label', muted ? 'Remettre le son' : 'Couper le son');
    ui.volume.value = muted ? 0 : volume;
    ui.volume.style.setProperty('--level', muted ? 0 : volume / 100);
  }

  // Read the show that is now loaded: title, link, length. In a long
  // playlist the embed fetches a show's details only when it gets to it,
  // so try again shortly if they aren't there yet.
  var refreshTimer;
  function refreshSound(tries) {
    tries = tries || 0;
    clearTimeout(refreshTimer);
    widget.getCurrentSoundIndex(function (i) { index = i || 0; });
    widget.getCurrentSound(function (sound) {
      if (!sound || !sound.title) {
        if (tries < 20) refreshTimer = setTimeout(function () { refreshSound(tries + 1); }, 500);
        return;
      }
      ui.title.textContent = displayTitle(sound.title);
      ui.title.title = sound.title;
      if (sound.permalink_url) ui.title.href = sound.permalink_url;
      durationMs = sound.full_duration || sound.duration || durationMs;
      loadTracks((sound.permalink_url || '').replace(/^https:\/\/soundcloud\.com\//, ''));
      render();
      tellEqualizer({ duration: durationMs });
      loadWaveform(sound.waveform_url);
    });
  }

  // The show's waveform, for the equalizer: SoundCloud publishes it as
  // JSON, about 1,800 loudness samples over the whole show.
  function loadWaveform(url) {
    if (url === waveformUrl) return;
    waveformUrl = url;
    if (!url || !/^https:\/\/wave\.sndcdn\.com\//.test(url)) {
      tellEqualizer({ waveform: null });
      return;
    }
    if (waveforms[url]) {
      tellEqualizer({ waveform: waveforms[url] });
      return;
    }
    tellEqualizer({ waveform: null });
    fetch(url).then(function (response) {
      return response.json();
    }).then(function (json) {
      if (!json || !json.samples) return;
      waveforms[url] = json.samples;
      if (url === waveformUrl) tellEqualizer({ waveform: json.samples });
    }).catch(function () {});
  }

  // Change show and play it from the start. The embed would otherwise pick
  // a show up wherever it last stopped. It preloads only a season's first
  // few shows and ignores play for a later one until that show's details
  // have arrived, so wait for them (a few hundred ms) before playing.
  var jumpId = 0;
  function jump(move) {
    var id = ++jumpId;
    move();
    positionMs = 0;
    render();
    tellEqualizer({ position: 0 });
    var tries = 0;
    (function start() {
      widget.getCurrentSound(function (sound) {
        if (id !== jumpId) return; // a newer jump took over
        if ((!sound || !sound.title) && ++tries < 25) {
          setTimeout(start, 200);
          return;
        }
        widget.seekTo(0);
        widget.play();
      });
    })();
  }

  function loadSeason(s, then) {
    season = (s + seasons.length) % seasons.length;
    afterLoad = then || null;
    positionMs = 0;
    render();
    widget.load(seasons[season].url, {
      auto_play: false,
      visual: false,
      show_artwork: false,
      show_comments: false,
      sharing: false,
      buying: false,
      download: false,
      callback: onReady
    });
  }

  // Go to show i of season s, playing. Loads the season when it isn't the
  // one in the embed; i = -1 means its last show, 'random' any show.
  function go(s, i) {
    s = (s + seasons.length) % seasons.length;
    var pick = function () {
      var n = counts[season] || 1;
      var target = i === 'random' ? Math.floor(Math.random() * n) : i < 0 ? n - 1 : Math.min(i, n - 1);
      index = target;
      jump(function () { widget.skip(target); });
    };
    if (s === season && ready && counts[s]) pick();
    else loadSeason(s, pick);
  }

  function remember() {
    history.push([season, index]);
    if (history.length > 50) history.shift();
  }

  function next() {
    if (!ready) return;
    userPaused = false;
    remember();
    if (shuffle) {
      var s = Math.floor(Math.random() * seasons.length);
      go(s, 'random');
    } else if (index < (counts[season] || 1) - 1) {
      index += 1;
      jump(function () { widget.next(); });
    } else {
      go(season + 1, 0);
    }
  }

  function previous() {
    if (!ready) return;
    userPaused = false;
    if (positionMs > RESTART_AFTER) {
      jump(function () {});
    } else if (shuffle && history.length) {
      var last = history.pop();
      go(last[0], last[1]);
    } else if (index > 0) {
      index -= 1;
      jump(function () { widget.prev(); });
    } else {
      go(season - 1, -1);
    }
  }

  function onReady() {
    ready = true;
    widget.getSounds(function (sounds) {
      counts[season] = sounds ? sounds.length : 1;
      var then = afterLoad;
      afterLoad = null;
      if (then) then();
      refreshSound();
      applyVolume();
    });
  }

  function start() {
    widget = SC.Widget(iframe);
    widget.bind(SC.Widget.Events.READY, function () {
      onReady();
      autoplay();
    });
    widget.bind(SC.Widget.Events.PLAY, function () {
      setPlaying(true);
      refreshSound();
      applyVolume();
    });
    widget.bind(SC.Widget.Events.PAUSE, function () { setPlaying(false); });
    widget.bind(SC.Widget.Events.PLAY_PROGRESS, function (e) {
      positionMs = e.currentPosition;
      render();
      tellEqualizer({ position: positionMs });
    });
    // The embed moves to the next show in a season by itself. After the
    // season's last show, or in shuffle mode, pick the next one here.
    widget.bind(SC.Widget.Events.FINISH, function () {
      var wasLast = index >= (counts[season] || 1) - 1;
      if (shuffle || wasLast) next();
      else remember();
    });
    // A show that won't play (removed, blocked in this country): skip it.
    widget.bind(SC.Widget.Events.ERROR, function () {
      if (!userPaused) setTimeout(next, 500);
    });
  }

  // Try to start on arrival; if the browser blocks sound, start on the
  // visitor's first click, tap or key press, unless they paused.
  var triedAutoplay = false;
  function autoplay() {
    if (triedAutoplay) return;
    triedAutoplay = true;
    widget.play();
    setTimeout(function () {
      if (playing || userPaused) return;
      var events = ['pointerdown', 'keydown'];
      var begin = function () {
        events.forEach(function (type) { document.removeEventListener(type, begin, true); });
        if (!playing && !userPaused) widget.play();
      };
      events.forEach(function (type) { document.addEventListener(type, begin, true); });
    }, 1500);
  }

  // Controls.
  ui.play.addEventListener('click', function () {
    if (!widget) return;
    userPaused = playing;
    if (playing) widget.pause();
    else widget.play();
  });
  ui.next.addEventListener('click', next);
  ui.prev.addEventListener('click', previous);
  ui.shuffle.addEventListener('click', function () {
    shuffle = !shuffle;
    ui.shuffle.setAttribute('aria-pressed', String(shuffle));
  });
  ui.mute.addEventListener('click', function () {
    if (muted) {
      muted = false;
      if (volume === 0) volume = 100;
    } else {
      muted = true;
    }
    applyVolume();
  });
  ui.volume.addEventListener('input', function () {
    volume = Number(ui.volume.value);
    muted = volume === 0;
    applyVolume();
  });

  // Seeking. The range input under the timeline handles the keyboard
  // (arrow keys, Home, End). Pointers are handled here, on the whole bar:
  // press anywhere and the playhead jumps there and follows the finger or
  // cursor; the show seeks on release. A native range wouldn't do on
  // phones: iOS only drags it from its thumb, which is hidden here.
  function seekTo() {
    seeking = false;
    root.classList.remove('scrubbing');
    if (!widget || !durationMs) return render();
    positionMs = ui.seek.value / 1000 * durationMs;
    widget.seekTo(positionMs);
    render();
    tellEqualizer({ position: positionMs });
  }

  // From the tracklist: go to a track's (estimated) start, and play.
  function playFrom(ms) {
    if (!widget || !durationMs) return;
    positionMs = ms;
    widget.seekTo(ms);
    render();
    tellEqualizer({ position: ms });
    userPaused = false;
    if (!playing) widget.play();
  }

  ui.track.addEventListener('click', function () {
    showTracklist(ui.tracklist.hidden);
  });

  ui.seek.addEventListener('input', function () {
    seeking = true;
    render();
  });
  ui.seek.addEventListener('change', seekTo);

  function scrub(e) {
    var rect = ui.bar.getBoundingClientRect();
    var at = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    ui.seek.value = Math.round(at * 1000);
    render();
  }
  ui.bar.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || !durationMs) return;
    e.preventDefault();
    ui.bar.setPointerCapture(e.pointerId);
    seeking = true;
    root.classList.add('scrubbing');
    scrub(e);
  });
  ui.bar.addEventListener('pointermove', function (e) {
    if (ui.bar.hasPointerCapture(e.pointerId)) scrub(e);
  });
  ui.bar.addEventListener('pointerup', function (e) {
    if (!ui.bar.hasPointerCapture(e.pointerId)) return;
    scrub(e);
    seekTo();
  });
  // The browser took the touch over (a vertical scroll, say), or the bar
  // lost the pointer without a release: drop the scrub. After a normal
  // release seekTo has already ended it.
  function cancelScrub() {
    if (!seeking) return;
    seeking = false;
    root.classList.remove('scrubbing');
    render();
  }
  ui.bar.addEventListener('pointercancel', cancelScrub);
  ui.bar.addEventListener('lostpointercapture', cancelScrub);

  // Fade the show out while a soundboard clip plays. Media events don't
  // bubble, so listen in the capture phase.
  function clipPlaying() {
    var clips = document.querySelectorAll('.data audio');
    for (var i = 0; i < clips.length; i++) {
      if (!clips[i].paused && !clips[i].ended) return true;
    }
    return false;
  }
  function duck() {
    var now = clipPlaying();
    if (now === ducked) return;
    ducked = now;
    applyVolume(true);
  }
  ['play', 'pause', 'ended'].forEach(function (type) {
    document.addEventListener(type, duck, true);
  });

  // The hidden embed, and SoundCloud's Widget API.
  var iframe = document.createElement('iframe');
  iframe.className = 'player-embed';
  iframe.title = 'SoundCloud';
  iframe.allow = 'autoplay';
  iframe.tabIndex = -1;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(seasons[0].url) +
    '&auto_play=false&visual=false&show_artwork=false&show_comments=false&sharing=false&buying=false&download=false';
  root.appendChild(iframe);

  var api = document.createElement('script');
  api.src = 'https://w.soundcloud.com/player/api.js';
  api.onload = start;
  document.head.appendChild(api);

  render();
})();
