// The It Is What It Is player in the sidebar.
//
// The shows live on SoundCloud, one playlist per season (_data/iiwii.yml).
// A hidden SoundCloud embed plays them; this script draws the controls and
// drives the embed through SoundCloud's Widget API:
// https://developers.soundcloud.com/docs/api/html5-widget
// Season 1 isn't on SoundCloud: its shows are MP3s on archive.org, listed
// one by one, and a hidden <audio> element plays them through mp3Player(),
// which answers the same calls as the embed, so the rest doesn't care
// which of the two is playing. An archive.org MP3 takes a second or two to
// start, so the Season 1 show the player is likely to go to next is loaded
// ahead (see warmShow).
//
// - It plays the seasons in order, oldest first. Within a season the embed
//   moves from show to show by itself; at the end of a season this loads
//   the next one, and after the last season it starts over.
// - Shuffle picks a random show from all the seasons, each show as likely
//   as any other; previous retraces them.
// - It tries to start on arrival. Browsers block sound until the visitor
//   does something, so if that fails it starts on their first click or key.
// - It keeps going with the tab in the background, where browsers hold
//   back sound from an embed that hasn't played yet (see prime).
// - While a soundboard clip plays, the show fades out so the clip comes
//   through, and back in when it ends.
// - It remembers where the visitor stopped, and on their next visit picks
//   the show up there, with their shuffle, volume and mute (see Resuming).
// - It tells the equalizer above the head (js/equalizer.js) where the show
//   is and how loud it gets, so the bars dance to it.
// - The title row names the show, then after a few seconds the track
//   playing in it, the track's artist taking Laurent Garnier's place above
//   (the show's name stays through its intro); the old name blurs away as
//   the new one rises in. Like a car radio's RDS display,
//   the show's name comes back for a few seconds now and then.
//   The shows' descriptions
//   list their tracks but not when they play, so the start times in
//   data/iiwii-tracks.json are estimates, made by tools/iiwii-tracks from
//   each track's length and the show's waveform (dips where Laurent talks
//   between tracks, steps in loudness).
(function () {
  var seasons = window.IIWII_SEASONS || [];
  var root = document.querySelector('.player');
  if (!root || !seasons.length) return;

  var $ = function (selector) { return root.querySelector(selector); };
  var ui = {
    artistRow: $('.player-artist'),
    titleRow: $('.player-title'),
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
    volume: $('[data-volume]')
  };

  var RESTART_AFTER = 3000; // ms in: past this, previous restarts the show
  var MAX_FAILURES = 10;    // shows in a row that won't play before giving up
  var SHOW_NAME_FOR = 3000; // ms the show's name stays up before its track
  var TRACK_FOR = 30000;    // ms a track's name stays up before a break...
  var BREAK_FOR = 5000;     // ...in which the show's name comes back

  var widget;
  var ready = false;
  var playing = false;
  var arriving = false;  // the autoplay on arrival, until it's heard (see autoplay)
  var userPaused = false;
  var failures = 0;      // shows in a row that wouldn't play
  var season = 0;        // index into seasons
  var index = 0;         // show index within the season's playlist
  var counts = {};       // season index -> number of shows
  var durationMs = 0;
  var positionMs = 0;
  var seeking = false;
  var shuffle = false;
  var history = [];      // shows played, for previous in shuffle mode
  var shuffleSeason = null; // the season shuffle goes to next, picked ahead
  var shuffleShow = null;   // and its show, when that's Season 1 (warmShow)
  var showId = null;     // the current show's SoundCloud id, or Season 1 page
  var resume = null;     // where the last visit stopped, until it's gone to
  var resumeAt = null;   // ms the resumed show seeks to, until it's there
  var resumeTries = 0;
  var resumeSent = 0;
  var resuming = false;  // resumeShow is on its way to the show
  var keepPlace = false; // the resume gave up short of the spot: keep it saved
  var afterLoad = null;  // what to do once a newly loaded season is ready
  var pendingMove = null; // next or previous, pressed while it loaded
  var volume = 100;
  var muted = false;
  var volIcon = ui.mute.querySelector('.player-vol');
  var ducked = false;     // a soundboard clip is playing
  var level = 100;        // the embed's volume now, 0-100
  var fadeTimer;
  var waveforms = {};     // waveform URL -> loudness samples
  var waveformUrl = null; // the current show's
  var tracklists = null;  // promise of data/iiwii-tracks.json
  var showKey = null;     // the current show's SoundCloud path
  var tracks = null;      // its tracks: [start in seconds, artist, title]
  var trackIndex = -1;    // the one under the playhead; -1 in the intro
  // The two lines that swap: the artist (Laurent Garnier, or the track's
  // artist) and the title (the show, or the track's title). Each has two
  // slots, the one in view and a hidden one the next name goes into.
  function line(el) {
    return { el: el, slots: el.querySelectorAll('.player-slot'), active: 0, key: null };
  }
  var lines = { artist: line(ui.artistRow), title: line(ui.titleRow) };
  var laurent = lines.artist.slots[0].firstElementChild.cloneNode(true);
  var show = {            // the show named in the title row
    text: lines.title.slots[0].textContent.trim(),
    href: lines.title.slots[0].querySelector('a').href
  };
  lines.artist.key = 'laurent';
  lines.title.key = 'show:' + show.href;
  var showSince = 0;      // when its name went up
  var nameHeld = false;   // ...and has been up long enough to give way
  var shownTrack = -1;    // the track the title row names; -1: the show
  var revealTimer;
  var nameBreak = false;  // the show's name is back for a moment
  var cycleTimer;
  var hovering = false;   // the pointer is on the title row
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)');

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

  // Poppins has no tabular figures (a 1 is half as wide as a 0), so each
  // digit gets a box as wide as the widest one: the times keep their width
  // and the timeline between them stays put while the playhead moves.
  function showTime(el, text) {
    if (el.textContent === text) return;
    el.replaceChildren();
    for (var k = 0; k < text.length; k++) {
      var c = text.charAt(k);
      if (c >= '0' && c <= '9') {
        var digit = document.createElement('span');
        digit.className = 'player-digit';
        digit.textContent = c;
        el.appendChild(digit);
      } else {
        el.appendChild(document.createTextNode(c));
      }
    }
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
    showTime(ui.elapsed, clock(shownMs, hours));
    showTime(ui.duration, clock(durationMs, hours));
    ui.fill.style.setProperty('--progress', progress);
    if (!seeking) ui.seek.value = Math.round(progress * 1000);
    ui.seek.setAttribute('aria-valuetext', clock(shownMs, hours) + ' sur ' + clock(durationMs, hours));
    // Mid-skip the playhead is back at 0 but the show is still the old one:
    // leave its names alone until the new show arrives.
    if (!landing) renderTrack(shownMs);
    keysPosition();
  }

  // Put a new name in a line, unless it already shows it (key). It goes
  // into the hidden slot, which rises into view as the other blurs away
  // (css/main.css); without animate, as while scrubbing, the swap is
  // instant.
  function swap(l, key, node, animate, dir) {
    if (key === l.key) return;
    l.key = key;
    var outgoing = l.slots[l.active];
    var incoming = l.slots[1 - l.active];
    var hadFocus = outgoing.contains(document.activeElement);
    incoming.replaceChildren(node);
    incoming.className = 'player-slot' + (animate ? ' enter' + (dir ? ' from-' + dir : '') : '');
    outgoing.className = 'player-slot ' + (animate ? 'leave' + (dir ? ' to-' + dir : '') : 'gone');
    incoming.inert = false;
    incoming.removeAttribute('aria-hidden');
    outgoing.inert = true;
    outgoing.setAttribute('aria-hidden', 'true');
    l.active = 1 - l.active;
    slideName(l);
    // A name that slid keeps moving as it leaves, then stops once out of
    // sight, so a hidden slot doesn't animate on (CSS leave: 300ms).
    var left = outgoing.firstElementChild;
    if (left && left.slides) {
      if (animate) setTimeout(function () { stillName(left); }, 400);
      else stillName(left);
    }
    if (hadFocus) node.focus({ preventScroll: true });
  }

  // A name too long for its line slides by while the show plays, like a
  // car-radio display (and the tab: js/title.js): it rests at its start
  // for a moment, then moves left and comes round again, a copy following
  // it with a gap between. The line's edges fade, the left one only while
  // it moves. Paused, or for people who prefer reduced motion, the name
  // stays still and ends in an ellipsis, as before. The copy is hidden
  // from screen readers, so a link keeps its name.
  var SLIDE_SPEED = 40;   // px a second
  var SLIDE_REST = 2000;  // ms at the start of each round
  var SLIDE_FADE = 16;    // px, as in css/main.css

  function stillName(node) {
    if (node.slideText == null) return;
    node.slides.forEach(function (a) { a.cancel(); });
    node.textContent = node.slideText;
    node.slideText = node.slides = null;
    node.classList.remove('sliding');
  }

  function slideName(l) {
    var node = l.slots[l.active].firstElementChild;
    if (!node) return;
    stillName(node);
    if (!playing || calm.matches || node.scrollWidth <= node.clientWidth) return;
    var text = node.textContent;
    var box = document.createElement('span');
    var strip = document.createElement('span');
    var copy = document.createElement('span');
    box.className = 'player-marquee';
    copy.textContent = text;
    var echo = copy.cloneNode(true);
    echo.setAttribute('aria-hidden', 'true');
    strip.append(copy, echo);
    box.append(strip);
    node.slideText = text;
    node.replaceChildren(box);
    node.classList.add('sliding');
    // One round: rest, then move by the name and its gap, so the copy
    // ends where the name began.
    var distance = copy.offsetWidth;
    var duration = SLIDE_REST + distance / SLIDE_SPEED * 1000;
    var rest = SLIDE_REST / duration;
    var fade = Math.min(SLIDE_FADE / distance, 0.5) * (1 - rest);
    var timing = { duration: duration, iterations: Infinity };
    node.slides = [
      strip.animate([
        { transform: 'translateX(0)' },
        { transform: 'translateX(0)', offset: rest },
        { transform: 'translateX(' + -distance + 'px)' }
      ], timing),
      // The left edge fades in as the name sets off, and out again as
      // the copy settles where it began.
      box.animate([
        { '--player-fade': '0px' },
        { '--player-fade': '0px', offset: rest },
        { '--player-fade': SLIDE_FADE + 'px', offset: rest + fade },
        { '--player-fade': SLIDE_FADE + 'px', offset: 1 - fade },
        { '--player-fade': '0px' }
      ], timing)
    ];
  }

  function slideNames() {
    slideName(lines.artist);
    slideName(lines.title);
  }
  // Again when the lines change width, and once the font has loaded.
  if (window.ResizeObserver) {
    var lineWidths = new ResizeObserver(slideNames);
    lineWidths.observe(ui.artistRow);
    lineWidths.observe(ui.titleRow);
  }
  if (document.fonts) document.fonts.ready.then(slideNames);

  // Name the show (i < 0: Laurent Garnier and the show) or track i (its
  // artist and title). dir ('next' or 'prev') slides them that way.
  function setTitle(i, animate, dir) {
    var t = i < 0 ? null : tracks[i];
    if (t && t[2]) swap(lines.artist, 'track:' + t[1], trackPart(t[1]), animate, dir);
    else swap(lines.artist, 'laurent', laurent.cloneNode(true), animate, dir);
    if (t) swap(lines.title, 'track:' + i, trackPart(t[2] || t[1]), animate, dir);
    else swap(lines.title, 'show:' + show.href, showName(), animate, dir);
  }

  // The show's name, linking to it on SoundCloud (on archive.org for
  // Season 1).
  function showName() {
    var link = document.createElement('a');
    link.href = show.href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.lang = 'en';
    link.title = show.title || '';
    link.textContent = show.text;
    return link;
  }

  function setShow(text, title, href) {
    if (text === show.text && href === show.href) return;
    show = { text: text, title: title, href: href || show.href };
    clearTimeout(revealTimer);
    nameHeld = false;
    nameBreak = false;
    shownTrack = -1;
    showSince = Date.now();
    // A show that arrives soon after next or previous slides in that way.
    var dir = skipped && Date.now() - skipped.at < 8000 ? skipped.dir : null;
    skipped = null;
    setTitle(-1, true, dir);
    cycle();
    updateTab();
  }

  // Name the tab after what plays (js/title.js): the track under the
  // playhead, or the show before its first track; nothing while paused.
  // It follows the track only, not the show's name breaks in the player.
  function updateTab() {
    var t = tracks && trackIndex >= 0 ? tracks[trackIndex] : null;
    keysMetadata();
    if (!window.tabTitle) return;
    var text = t ? (t[2] ? t[1] + ' – ' + t[2] : t[1]) : show.text;
    window.tabTitle.show(playing ? text : null);
  }

  // A track's artist or title.
  function trackPart(text) {
    var name = document.createElement('span');
    name.className = 'player-track';
    name.title = 'Estimé d’après la tracklist de l’émission';
    name.textContent = text;
    return name;
  }

  // The title row names the track under the playhead once the show's name
  // has been up a moment, and the show again during its intro and its
  // breaks (not while scrubbing: then it says where a release would land).
  function updateTitle(animate) {
    var want = nameHeld && !(nameBreak && !seeking) ? trackIndex : -1;
    if (want === shownTrack) return;
    // Not while the row is pointed at or has keyboard focus: a track name
    // can't take focus, so swapping a focused link for one would drop it.
    // The row catches up when they leave (releaseTitle).
    if (holdingTitle() && !seeking) return;
    shownTrack = want;
    setTitle(want, animate);
  }

  function revealTrack() {
    nameHeld = true;
    updateTitle(true);
    cycle();
  }

  // The breaks, as on a car radio: after a track's name has been up a
  // while, the show's name comes back for a few seconds. Not while paused,
  // while someone points at or focuses the title, and not with Reduce
  // Motion (then nothing changes by itself).
  function holdingTitle() {
    return hovering || ui.artistRow.contains(document.activeElement) || ui.titleRow.contains(document.activeElement);
  }
  function cycle() {
    clearTimeout(cycleTimer);
    if (!playing || calm.matches) return;
    cycleTimer = setTimeout(function () {
      if (holdingTitle() || (!nameBreak && shownTrack < 0)) return cycle();
      nameBreak = !nameBreak;
      updateTitle(true);
      cycle();
    }, nameBreak ? BREAK_FOR : TRACK_FOR);
  }
  function endBreak() {
    nameBreak = false;
    updateTitle(true);
    cycle();
  }
  calm.addEventListener('change', endBreak);
  calm.addEventListener('change', slideNames);
  function releaseTitle() {
    // On focusout the focus hasn't moved yet: look once it has.
    setTimeout(function () { updateTitle(true); }, 0);
  }
  [ui.artistRow, ui.titleRow].forEach(function (row) {
    row.addEventListener('pointerenter', function () { hovering = true; });
    row.addEventListener('pointerleave', function () { hovering = false; releaseTitle(); });
    row.addEventListener('focusout', releaseTitle);
  });

  // The track under the playhead: while scrubbing too, so the title says
  // where a release would land. Before the first track starts, none: the
  // show opens with a jingle and Laurent's words.
  function renderTrack(ms) {
    if (!tracks) return;
    var i = -1;
    while (i + 1 < tracks.length && tracks[i + 1][0] * 1000 <= ms) i++;
    if (seeking) nameBreak = false;
    if (i !== trackIndex) {
      trackIndex = i;
      nameBreak = false; // a new track gets its full time
      cycle();
      updateTab();
    }
    updateTitle(!seeking);
  }

  // Load the tracks of the show at this SoundCloud path, if it has any.
  function loadTracks(key) {
    if (key === showKey) return;
    showKey = key;
    tracks = null;
    trackIndex = -1;
    clearTimeout(revealTimer);
    updateTab();
    if (!tracklists) {
      tracklists = fetch('data/iiwii-tracks.json').then(function (response) {
        return response.json();
      }).catch(function () { return {}; });
    }
    tracklists.then(function (all) {
      if (key !== showKey || !all[key] || !all[key].length) return;
      tracks = all[key];
      renderTrack(seeking ? ui.seek.value / 1000 * durationMs : positionMs);
      revealTimer = setTimeout(revealTrack, Math.max(0, SHOW_NAME_FOR - (Date.now() - showSince)));
    });
  }

  function setPlaying(value) {
    var changed = value !== playing;
    playing = value;
    if (changed) { endBreak(); slideNames(); }
    root.classList.toggle('playing', value);
    clearTimeout(iconTimer);
    showPause(value);
    ui.play.setAttribute('aria-label', value ? 'Pause' : 'Lecture');
    keysPlaying(value);
    updateTab();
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

  // While another season loads (most of a second), the show being left
  // plays on, from its start once it's rewound (see leaveShow). Keep it
  // silent until the new season is ready, or its opening is heard. So too
  // a resumed show, until it has got to where the last visit stopped.
  function applyVolume(fade) {
    setLevel(muted || ducked || !ready || resumeAt !== null ? 0 : volume, fade);
    tellEqualizer({ audible: playing && !muted && volume > 0 });
    ui.mute.setAttribute('aria-pressed', String(muted));
    ui.mute.setAttribute('aria-label', muted ? 'Remettre le son' : 'Couper le son');
    ui.volume.value = muted ? 0 : volume;
    ui.volume.style.setProperty('--level', muted ? 0 : volume / 100);
    var heard = muted ? 0 : volume;
    volIcon.setAttribute('data-level', heard > 50 ? 2 : heard > 0 ? 1 : 0);
  }

  // Read the show that is now loaded: title, link, length. In a long
  // playlist the embed fetches a show's details only when it gets to it,
  // so try again shortly if they aren't there yet.
  var refreshTimer;
  function refreshSound(tries) {
    tries = tries || 0;
    clearTimeout(refreshTimer);
    // Between a skip and its show starting, the embed may report another
    // show: at the end of a show in shuffle mode it moves on to the next
    // one in the playlist by itself. The jump's own play reads the show.
    if (landing) return;
    widget.getCurrentSoundIndex(function (i) {
      index = i || 0;
      prepare();
    });
    widget.getCurrentSound(function (sound) {
      if (!sound || !sound.title) {
        if (tries < 20) refreshTimer = setTimeout(function () { refreshSound(tries + 1); }, 500);
        return;
      }
      showId = sound.id || sound.permalink_url || null;
      artwork = sound.artwork_url ? sound.artwork_url.replace('-large.', '-t500x500.') : null;
      setShow(displayTitle(sound.title), sound.title, sound.permalink_url);
      durationMs = sound.full_duration || sound.duration || durationMs;
      loadTracks((sound.permalink_url || '').replace(/^https:\/\/soundcloud\.com\//, ''));
      render();
      tellEqualizer({ duration: durationMs });
      loadWaveform(sound.waveform_url);
    });
  }

  // The show's waveform, for the equalizer: SoundCloud publishes it as
  // JSON, about 1,800 loudness samples over the whole show. Season 1's are
  // files of this site's own, in the same format (data/iiwii-waves).
  function loadWaveform(url) {
    if (url === waveformUrl) return;
    waveformUrl = url;
    if (!url || !/^(https:\/\/wave\.sndcdn\.com\/|data\/iiwii-waves\/)/.test(url)) {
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
  //
  // The seek to the start isn't enough on its own: going back to a show
  // played before, the embed resumes it at once, and a seek sent while it
  // gets going is often lost, so the show went on from where it had been
  // left. So the show we leave is rewound first: coming back to it, or
  // the embed moving on to it by itself, starts it from the top. Not a
  // show that failed, though (failures counts it until a show plays): it
  // never got anywhere, and a seek makes the embed try it again, which
  // can fail once more and skip a second show.
  function leaveShow() {
    if (widget && !failures) widget.seekTo(0);
  }

  var jumpId = 0;
  var landing = false; // a skip is on its way (refreshSound waits)
  function jump(move, loaded) {
    var id = ++jumpId;
    landing = true;
    showId = null;
    cancelResume();
    // Right after a season loads, the embed is on that season's first
    // show, which nobody has left: a seek would only start it playing.
    if (!loaded) leaveShow();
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
        landing = false;
        arriving = false;
        widget.seekTo(0);
        widget.play();
        refreshSound();
      });
    })();
  }

  function loadSeason(s, then) {
    s = (s + seasons.length) % seasons.length;
    // Season 1: its shows are always at hand, in the MP3 player.
    if (seasons[s].shows) {
      if (embeds.live !== mp3s) {
        retire(embeds.live);
        embeds.live = mp3s;
      }
      mp3s.sc.use(seasons[s].shows);
      season = s;
      ready = false;
      afterLoad = then || null;
      positionMs = 0;
      render();
      onReady();
      return;
    }
    // A season the spare embed has ready needs no load (see prepare).
    if (takeSpare(s)) {
      if (then) then();
      nudge();
      return;
    }
    season = s;
    index = 0;
    ready = false; // until onReady has counted its shows
    afterLoad = then || null;
    pendingMove = null;
    positionMs = 0;
    render();
    applyVolume();
    // Leaving Season 1 there's no embed to load the season into, unless
    // the spare had it: a new one loads it, and says READY once it has.
    // So too in a background tab: loading a season replaces the page in
    // the embed, and with it what let the embed play there (see prime).
    // The embed is kept for its season instead, and a new one starts this
    // season once the tab is shown again.
    if (embeds.live === mp3s || (document.hidden && embeds.live.played)) {
      retire(embeds.live);
      var embed = track(embedFrame(seasons[s].url), s);
      handlers.forEach(function (h) { listen(embed, h[0], h[1]); });
      embeds.live = embed;
      return;
    }
    leaveShow();
    embeds.live.season = s;
    embeds.live.played = false;
    widget.load(seasons[season].url, {
      auto_play: false,
      single_active: false,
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
    cancelResume();
    landing = true; // also through a season load, until jump plays
    var pick = function (loaded) {
      var n = counts[season] || 1;
      var target = i === 'random' ? Math.floor(Math.random() * n) : i < 0 ? n - 1 : Math.min(i, n - 1);
      index = target;
      jump(function () { widget.skip(target); }, loaded);
    };
    if (s === season && ready && counts[s]) pick();
    else loadSeason(s, function () { pick(true); });
  }

  // The season shuffle goes to: picked in proportion to its shows, then a
  // show in it at random (go), so every show is as likely as any other.
  // Picking a season first and then a show favoured the short seasons: a
  // show of Season 6 (8 shows) came up five times as often as one of
  // Season 2 (44). A season's own count once the player has loaded it,
  // else the one in _data/iiwii.yml. In a background tab, only among the
  // seasons that can start there (startable).
  function shuffleTo() {
    var sizes = seasons.map(function (s, i) {
      return startable(i) ? counts[i] || s.count || 1 : 0;
    });
    var r = Math.random() * sizes.reduce(function (a, b) { return a + b; }, 0);
    for (var i = 0; i < sizes.length - 1; i++) {
      if ((r -= sizes[i]) < 0) return i;
    }
    return sizes.length - 1;
  }

  function remember() {
    history.push([season, index]);
    if (history.length > 50) history.shift();
  }

  // A season can take a while to load (seconds on a slow connection).
  // A skip pressed meanwhile isn't lost: it's done once the season is
  // ready, in place of the show the load was for (see onReady).
  function next() {
    if (!ready) {
      if (afterLoad) pendingMove = next;
      return;
    }
    userPaused = false;
    remember();
    if (shuffle) {
      var s = shuffleSeason !== null && startable(shuffleSeason) ? shuffleSeason : shuffleTo();
      var i = s === shuffleSeason && shuffleShow !== null ? shuffleShow : 'random';
      shuffleSeason = null;
      shuffleShow = null;
      go(s, i);
    } else if (index < (counts[season] || 1) - 1) {
      index += 1;
      jump(function () { widget.next(); });
    } else {
      go(season + 1, 0);
    }
  }

  function previous() {
    if (!ready) {
      if (afterLoad) pendingMove = previous;
      return;
    }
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
      var then = afterLoad, move = pendingMove;
      afterLoad = null;
      pendingMove = null;
      if (move) move();
      else if (then) then();
      refreshSound();
      applyVolume();
    });
  }

  // Changing season. Loading another season into the embed replaces the
  // page inside it, and takes it most of a second. Safari lets a page
  // that hasn't played yet start sound only within a second of a click
  // (passed on to it with the messages sent during the click), so the new
  // season didn't play: it said PLAY, then PAUSE, and sat at 0:00. So a
  // second, spare embed has the season the next skip will likely go to
  // loaded ahead of time (prepare), and the skip switches to it (takeSpare)
  // and has it play within the click (nudge). Other browsers play either way;
  // there it saves waiting for the load.
  //
  // widget stands for the embed in use: it passes calls on to that one,
  // and passes on that one's events only. Season 1's MP3 player (mp3s)
  // counts as an embed too, one with no frame that is always ready.
  var embeds = { live: null, spare: null };
  var handlers = []; // [event, handler] that start binds, for every embed
  var mp3s = null;   // { sc: mp3Player() }, made by start

  function connect(embed) {
    embeds.live = embed;
    var stand = {
      bind: function (event, handler) {
        handlers.push([event, handler]);
        listen(embeds.live, event, handler);
      }
    };
    ['play', 'pause', 'seekTo', 'skip', 'next', 'prev', 'load', 'setVolume',
      'getCurrentSound', 'getCurrentSoundIndex', 'getSounds'].forEach(function (name) {
      stand[name] = function () {
        var sc = embeds.live.sc;
        return sc[name].apply(sc, arguments);
      };
    });
    return stand;
  }

  function listen(embed, event, handler) {
    embed.sc.bind(event, function (e) {
      if (embed === embeds.live) handler(e);
    });
  }

  // An embed, with season s loaded (or loading). played: it has played
  // since its season loaded (see prime); at: where its show is, in ms.
  function track(frame, s) {
    var embed = { frame: frame, sc: SC.Widget(frame), season: s, ready: false, played: false, at: 0 };
    embed.sc.bind(SC.Widget.Events.PLAY_PROGRESS, function (e) {
      embed.at = e.currentPosition;
      if (e.currentPosition > 0) embed.played = true;
    });
    embed.sc.bind(SC.Widget.Events.READY, function () {
      if (embed !== embeds.spare) return;
      embed.sc.getSounds(function (sounds) {
        counts[s] = sounds ? sounds.length : 1;
        embed.ready = true;
        prime(embed);
      });
    });
    return embed;
  }

  // Keep the spare on the season the next skip will likely go to: in
  // shuffle mode, the one shuffle goes to next (picked now); otherwise the
  // previous season from a season's first show, else the next. Only once
  // the show moves: a visit that never plays loads a single season, and an
  // autoplay the browser blocks says PLAY too, before its PAUSE.
  var prepareTimer;
  function prepare() {
    clearTimeout(prepareTimer);
    if (!playing || !ready) return;
    if (!positionMs) {
      prepareTimer = setTimeout(prepare, 1000);
      return;
    }
    if (shuffle && shuffleSeason === null) shuffleSeason = shuffleTo();
    var s = shuffle ? shuffleSeason : index === 0 ? season - 1 : season + 1;
    s = (s + seasons.length) % seasons.length;
    warmShow(s);
    // Season 1 needs no spare: the MP3 player is always there.
    if (s === season || seasons[s].shows || kept[s] || (embeds.spare && embeds.spare.season === s)) return;
    if (embeds.spare) retire(embeds.spare);
    embeds.spare = track(embedFrame(seasons[s].url), s);
    handlers.forEach(function (h) { listen(embeds.spare, h[0], h[1]); });
  }

  // Switch to the spare if it has season s ready, or to an embed kept
  // for it in a background tab (retire). The embed left behind goes:
  // kept, it would pick its show up where it was left, and its paused
  // player could take the system's play and pause keys. prepare loads a
  // new spare once the new show moves.
  // Load ahead the Season 1 show the player is likely to go to next, s
  // being the season prepare readies: in shuffle the show it will pick
  // (picked here, ahead, another than the one playing), otherwise the
  // season's next show, or Season 1's first or last when next or previous
  // leads there.
  function warmShow(s) {
    var list = seasons[s].shows, here = seasons[season].shows, url = null;
    if (shuffle) {
      if (!list) return;
      if (shuffleShow === null) {
        var n = list.length;
        shuffleShow = s === season && n > 1
          ? (index + 1 + Math.floor(Math.random() * (n - 1))) % n
          : Math.floor(Math.random() * n);
      }
      url = list[shuffleShow].audio;
    } else if (here && index < here.length - 1) {
      url = here[index + 1].audio;
    } else if (list) {
      url = list[index === 0 ? list.length - 1 : 0].audio;
    }
    if (url) mp3s.sc.warm(url);
  }

  function takeSpare(s) {
    var spare = embeds.spare;
    if (spare && spare.ready && spare.season === s) embeds.spare = null;
    else if (kept[s]) {
      spare = kept[s];
      delete kept[s];
    } else return false;
    retire(embeds.live);
    embeds.live = spare;
    season = s;
    ready = true;
    applyVolume();
    return true;
  }

  // After a switch to the spare: an embed that hasn't played yet starts a
  // play a moment after it's asked, too late for the click, unless its
  // show is all set; so the jump's play, right after the skip, is often
  // refused (PLAY, then PAUSE), at times most of a second later. Safari
  // passes the click on to timers set during it, for just under a second:
  // from a few of those, as the skip settles, ask again, but only after
  // such a refusal. Each ask pauses and restarts the embed for an
  // instant, and a show that failed would be tried again.
  function nudge() {
    var id = jumpId;
    [250, 400, 550, 700, 850, 950].forEach(function (ms) {
      setTimeout(function () {
        if (id === jumpId && !landing && !playing && !positionMs && !userPaused && !failures) {
          widget.play();
        }
      }, ms);
    });
  }

  // Done with an embed: a SoundCloud one goes (see takeSpare), unless
  // the tab is in the background and it has played: then it's paused and
  // kept for its season, as a new one couldn't start there (see prime).
  // Rewound first, as leaveShow does: coming back to that show, a jump's
  // own seek to the start is often lost.
  // The MP3 player stays for the next visit to Season 1, but stops
  // downloading its show, which otherwise goes on and slows the next
  // season's load.
  var kept = {}; // season -> embed kept while the tab is in the background
  function retire(embed) {
    if (!embed.frame) {
      embed.sc.stop();
    } else if (document.hidden && embed.played) {
      if (!failures) embed.sc.seekTo(0);
      embed.sc.pause();
      if (kept[embed.season] && kept[embed.season] !== embed) kept[embed.season].frame.remove();
      kept[embed.season] = embed;
    } else {
      embed.frame.remove();
    }
  }

  // A tab in the background. There Chrome lets an embed start sound only
  // if it has played before, and only in the season it has loaded: a new
  // embed, or one that loads another season, waits silently at 0:00 until
  // the tab is shown again. A skip within the season goes on playing, as
  // does the MP3 player once the page has played (its silence, see
  // keysPlaying). So the spare, once it has its season, plays a moment
  // here at volume 0 while the tab is shown, and stops back at the start:
  // with the tab in the background the skip to it then plays. Not on
  // phones, where an embed's volume can't be set. Embeds are made with
  // single_active=false, or the spare starting would pause the show.
  // Only while the show plays: with it paused, the spare starting would
  // take over the play and pause keys (the show's PLAY tries again).
  var quietSpares = window.matchMedia('(pointer: fine)').matches;
  function prime(embed) {
    if (!quietSpares || !playing || embed.played || embed.priming || document.hidden) return;
    embed.priming = true;
    embed.sc.setVolume(0);
    var tries = 0;
    (function check() {
      // Taken (takeSpare set its volume) or dropped meanwhile: leave it be.
      if (embed !== embeds.spare) {
        embed.priming = false;
      } else if (embed.at > 500 || ++tries > 30) {
        // A first play is now and then ignored: asked again every 5 s.
        embed.priming = false;
        embed.sc.pause();
        embed.sc.seekTo(0);
      } else {
        if (tries % 10 === 1) embed.sc.play();
        setTimeout(check, 500);
      }
    })();
  }

  // Can season i start with the tab in the background?
  function startable(i) {
    if (!document.hidden || i === season || seasons[i].shows || kept[i]) return true;
    var spare = embeds.spare;
    return !!(spare && spare.season === i && spare.ready && spare.played);
  }

  // The kept embeds go once they're no longer needed: they could take the
  // play and pause keys (see takeSpare). So back in front, and when the
  // visitor pauses: with nothing playing, the play key could start one.
  function dropKept() {
    Object.keys(kept).forEach(function (s) {
      kept[s].frame.remove();
      delete kept[s];
    });
  }

  // Back in front, a spare that came while away gets its moment too.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    dropKept();
    if (embeds.spare && embeds.spare.ready) prime(embeds.spare);
  });

  // Season 1's shows, MP3s on archive.org, played by an <audio> element
  // that answers the embed's calls and sends its events, so the player
  // drives it as it drives SoundCloud. Like the embed it moves on to the
  // season's next show by itself when one ends, unless the FINISH handler
  // has just sent it elsewhere (moves counts the calls that do).
  //
  // It has two <audio> elements: one plays (audio), the other (spare)
  // holds a show loaded ahead (warm), which select swaps in. An MP3's
  // archive.org link redirects to the server that has the file, which is
  // slow to answer: a show took a second or two to start, against none
  // for one loaded ahead. Only its first seconds load (preload metadata).
  function mp3Player() {
    var E = SC.Widget.Events;
    function element() {
      var a = document.createElement('audio');
      a.preload = 'metadata';
      root.appendChild(a); // without controls it isn't drawn
      return a;
    }
    var audio = element(), spare = element();
    var shows = [], at = 0, moves = 0, bound = {};

    function emit(event, e) {
      (bound[event] || []).forEach(function (fn) { fn(e); });
    }
    // The embed answers asynchronously; so does this.
    function later(fn, value) {
      Promise.resolve().then(function () { fn(value); });
    }
    function sound(i) {
      var s = shows[i];
      return s && {
        id: s.page,
        title: s.title,
        permalink_url: s.page,
        duration: s.duration * 1000, // ahead of the MP3's own, which needs a fetch
        full_duration: s.duration * 1000,
        waveform_url: s.waveform || null,
        artwork_url: null
      };
    }
    function loaded() { return audio.hasAttribute('src'); }
    function clear(a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    // The show's MP3 goes in only when it's played, skipped to or likely
    // next, so a visit that never plays fetches nothing.
    function select(i) {
      at = Math.max(0, Math.min(i, shows.length - 1));
      var url = shows[at].audio;
      if (spare.getAttribute('src') === url && !spare.error && audio.getAttribute('src') !== url) {
        var old = audio;
        audio = spare;
        spare = old;
        clear(spare);
      } else audio.src = url;
    }
    function play() {
      if (!loaded()) select(at);
      var playing = audio.play();
      // Blocked until the visitor does something: the embed says PAUSE then.
      if (playing && playing.catch) playing.catch(function (e) {
        if (e && e.name === 'NotAllowedError') emit(E.PAUSE);
      });
    }
    function move(fn) {
      return function () {
        moves++;
        return fn.apply(null, arguments);
      };
    }

    // Only the playing element's events count.
    function on(type, fn) {
      [audio, spare].forEach(function (a) {
        a.addEventListener(type, function () { if (a === audio) fn(); });
      });
    }
    on('play', function () { emit(E.PLAY); });
    // A show that ends pauses too; the embed says only FINISH then.
    on('pause', function () { if (!audio.ended) emit(E.PAUSE); });
    on('timeupdate', function () {
      if (!audio.paused) emit(E.PLAY_PROGRESS, { currentPosition: audio.currentTime * 1000 });
    });
    on('ended', function () {
      var before = moves;
      emit(E.FINISH);
      if (moves === before && at < shows.length - 1) {
        select(at + 1);
        play();
      }
    });
    on('error', function () { if (loaded()) emit(E.ERROR); });

    return {
      // Put a season's shows in, at its first.
      use: function (list) {
        this.stop();
        shows = list;
        at = 0;
      },
      // Pause and drop the MP3, so it stops downloading.
      stop: function () { clear(audio); },
      // Load a show's MP3 ahead in the spare element, by its address.
      warm: function (url) {
        if (spare.getAttribute('src') !== url && audio.getAttribute('src') !== url) spare.src = url;
      },
      ready: function () { later(function () { emit(E.READY); }); },
      bind: function (event, fn) { (bound[event] = bound[event] || []).push(fn); },
      play: move(play),
      pause: move(function () { audio.pause(); }),
      seekTo: move(function (ms) {
        if (!loaded()) return;
        try { audio.currentTime = ms / 1000; } catch (e) {}
      }),
      skip: move(select),
      next: move(function () { select(at + 1); }),
      prev: move(function () { select(at - 1); }),
      setVolume: function (v) {
        audio.volume = spare.volume = Math.max(0, Math.min(1, v / 100));
      },
      getCurrentSound: function (fn) { later(fn, sound(at)); },
      getCurrentSoundIndex: function (fn) { later(fn, at); },
      getSounds: function (fn) { later(fn, shows.map(function (s, i) { return sound(i); })); }
    };
  }

  // A copy of the embed (made below), playing another playlist.
  function embedFrame(url) {
    var frame = iframe.cloneNode();
    frame.src = iframe.src.replace(/url=[^&]*/, 'url=' + encodeURIComponent(url));
    root.appendChild(frame);
    return frame;
  }

  // The page starts on Season 1's first show, or where the last visit
  // stopped (resume): in that show's season, made ready below.
  function start() {
    mp3s = { frame: null, sc: mp3Player(), ready: true };
    season = startSeason;
    var first = seasons[season].shows;
    if (first) mp3s.sc.use(first);
    widget = connect(first ? mp3s : track(iframe, season));
    widget.bind(SC.Widget.Events.READY, function () {
      if (resume) {
        landing = true; // onReady's look at the show waits for resumeShow
        onReady();
        resumeShow();
        return;
      }
      onReady();
      autoplay();
    });
    widget.bind(SC.Widget.Events.PLAY, function () {
      if (!arriving) setPlaying(true);
      refreshSound();
      applyVolume();
      if (embeds.spare && embeds.spare.ready) prime(embeds.spare);
    });
    widget.bind(SC.Widget.Events.PAUSE, function () {
      arriving = false;
      setPlaying(false);
      save();
    });
    widget.bind(SC.Widget.Events.PLAY_PROGRESS, function (e) {
      if (arriving) {
        arriving = false;
        setPlaying(true);
        prepare(); // refreshSound's call came while this play didn't count yet
      }
      if (e.currentPosition > 0) failures = 0;
      if (resumeAt !== null && !reached(e.currentPosition)) return;
      positionMs = e.currentPosition;
      render();
      tellEqualizer({ position: positionMs });
      if (Date.now() - savedAt > SAVE_EVERY) save();
    });
    // The embed moves to the next show in a season by itself. After the
    // season's last show, or in shuffle mode, pick the next one here.
    widget.bind(SC.Widget.Events.FINISH, function () {
      // Until the next show is read (refreshSound) and moves, the place
      // would be the next show at the end of this one.
      showId = null;
      positionMs = 0;
      keepPlace = false;
      var wasLast = index >= (counts[season] || 1) - 1;
      if (shuffle || wasLast) next();
      else remember();
    });
    // A show that won't play (removed, blocked in this country): skip it.
    // After a run of them (the sets blocked where the visitor is, say),
    // give up rather than cycle through every season for ever.
    widget.bind(SC.Widget.Events.ERROR, function () {
      arriving = false;
      landed();
      if (userPaused || ++failures > MAX_FAILURES) return;
      setTimeout(next, 500);
    });
    // The MP3 player gets the same handlers. Starting the page, it says
    // READY as the embed would.
    if (first) mp3s.sc.ready();
    else handlers.forEach(function (h) { listen(mp3s, h[0], h[1]); });
  }

  // Try to start on arrival; if the browser blocks sound, start on the
  // visitor's first click, tap, Enter or Space, unless they paused.
  // The embed says PLAY as soon as it's asked, before the browser has let
  // it: with sound blocked, a PAUSE follows a moment later and nothing
  // plays. So this first play only counts once the show moves, at its
  // first progress; otherwise the pause icon flashes on arrival. Any play
  // the visitor asks for counts at once, as before.
  // quiet: don't play now, only start on that first click (see resumeShow).
  var triedAutoplay = false;
  function autoplay(quiet) {
    if (triedAutoplay) return;
    triedAutoplay = true;
    if (!quiet) {
      arriving = true;
      widget.play();
    }
    setTimeout(function () {
      if (playing || userPaused) return;
      var events = ['pointerdown', 'keydown'];
      var begin = function (e) {
        // Moving around with Tab or the arrows isn't asking for sound.
        if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
        events.forEach(function (type) { document.removeEventListener(type, begin, true); });
        // The play button starts the show itself, on its click. Started
        // here, on the press, the show says PLAY before the button is
        // released (an MP3 does in a few ms), and the click then pauses it.
        if (ui.play.contains(e.target)) return;
        if (!playing && !userPaused) {
          arriving = false;
          widget.play();
        }
      };
      events.forEach(function (type) { document.addEventListener(type, begin, true); });
    }, 1500);
  }

  // Controls.
  // The icon answers the tap at once: SoundCloud can take up to a second
  // to say it's playing. If it hasn't said so in a few seconds (a blocked
  // or failed play), the icon goes back to what's true.
  var iconTimer;
  function showPause(on) {
    root.classList.toggle('showing-pause', on);
  }
  ui.play.addEventListener('click', function () {
    if (!widget) return;
    showPause(!playing);
    clearTimeout(iconTimer);
    iconTimer = setTimeout(function () { showPause(playing); }, 4000);
    userPaused = playing;
    arriving = false;
    if (playing) {
      dropKept();
      widget.pause();
    } else widget.play();
  });
  // Next and previous: the arrows squash into the bar (css/main.css), and
  // the show they bring slides in from that side.
  var skipped = null;
  function skip(button, dir, then) {
    var icon = button.querySelector('.player-skip');
    var kick = icon.classList.contains('kick-a') ? 'kick-b' : 'kick-a';
    icon.classList.remove('kick-a', 'kick-b');
    icon.classList.add(kick);
    skipped = { dir: dir, at: Date.now() };
    then();
  }
  ui.next.addEventListener('click', function () { skip(ui.next, 'next', next); });
  ui.prev.addEventListener('click', function () { skip(ui.prev, 'prev', previous); });
  // Shuffle re-shuffles its icon on every tap, on and off: the tails
  // slide until the arrows run straight, the heads reach 2.2 units
  // forward, then the arrows cross back (520 ms, the strong ease-in-out).
  // A tap during the move lets it finish rather than restart it.
  var reshuffling = 0;
  function bezier(x) {   // cubic-bezier(0.77, 0, 0.175, 1)
    function at(t, a, b) { var u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t; }
    var lo = 0, hi = 1, t = x;
    for (var k = 0; k < 20; k++) { t = (lo + hi) / 2; if (at(t, 0.77, 0.175) < x) lo = t; else hi = t; }
    return at(t, 0, 1);
  }
  function shaft(tail, head, reach) {
    return 'M1.67,' + tail.toFixed(2) + ' L4,' + tail.toFixed(2) + ' L13.5,' + head + ' L' + (15.6 + reach).toFixed(2) + ',' + head;
  }
  function reshuffle() {
    if (reshuffling || calm.matches) return;
    var icon = ui.shuffle.querySelector('.player-shuffle');
    var a = icon.querySelector('.a'), b = icon.querySelector('.b');
    var gap = icon.querySelector('.gap'), heads = icon.querySelector('.heads');
    var start = performance.now();
    function frame(now) {
      var u = Math.min(1, (now - start) / 520);
      var out = Math.sin(Math.PI * bezier(u));   // 0, to 1 at straight, back to 0
      var reach = 2.2 * out;
      var pathA = shaft(15.15 - 9.53 * out, 5.62, reach);
      a.setAttribute('d', pathA);
      gap.setAttribute('d', pathA);
      b.setAttribute('d', shaft(4.8 + 9.5 * out, 14.3, reach));
      heads.setAttribute('transform', 'translate(' + reach.toFixed(2) + ' 0)');
      reshuffling = u < 1 ? requestAnimationFrame(frame) : 0;
    }
    reshuffling = requestAnimationFrame(frame);
  }
  ui.shuffle.addEventListener('click', function () {
    shuffle = !shuffle;
    if (shuffle) history = []; // previous retraces only the shuffled shows
    ui.shuffle.setAttribute('aria-pressed', String(shuffle));
    reshuffle();
    prepare();
    save();
  });
  var toggledTimer = null;
  ui.mute.addEventListener('click', function () {
    // Choreograph this change (see .toggled in css/main.css); slider drags
    // stay immediate.
    volIcon.classList.add('toggled');
    clearTimeout(toggledTimer);
    toggledTimer = setTimeout(function () { volIcon.classList.remove('toggled'); }, 450);
    if (muted) {
      muted = false;
      if (volume === 0) volume = 100;
    } else {
      muted = true;
    }
    applyVolume();
    save();
  });
  ui.volume.addEventListener('input', function () {
    volume = Number(ui.volume.value);
    muted = volume === 0;
    applyVolume();
  });
  ui.volume.addEventListener('change', save);

  // Seeking. The range input under the timeline handles the keyboard
  // (arrow keys, Home, End). Pointers are handled here, on the whole bar:
  // press anywhere and the playhead jumps there and follows the finger or
  // cursor; the show seeks on release. A native range wouldn't do on
  // phones: iOS only drags it from its thumb, which is hidden here.
  function seekTo() {
    seeking = false;
    root.classList.remove('scrubbing');
    if (!widget || !durationMs) return render();
    seekShow(ui.seek.value / 1000 * durationMs);
  }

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
    keysMine(); // on a phone, a clip can take the lock screen
    var now = clipPlaying();
    if (now === ducked) return;
    ducked = now;
    applyVolume(true);
  }
  ['play', 'pause', 'ended'].forEach(function (type) {
    document.addEventListener(type, duck, true);
  });

  // The keyboard's media keys, and the system's Now Playing controls.
  // The browser hands them to the frame that makes the sound: here that's
  // SoundCloud's embed, which answers play and pause but not previous or
  // next, and Chrome ignores this page's answers while the page itself
  // plays nothing. So while the show plays, the page also plays a few
  // seconds of silence on a loop: the keys then come here, and do what
  // the player's own buttons do. The system shows what this page says
  // plays (keysMetadata) instead of what the embed says.
  // Only with a mouse or trackpad, where there are media keys (keys): on
  // phones a second player might interrupt the show, and it's untried
  // there. A phone's lock screen is told what plays too (session), but
  // only for Season 1, which this page plays itself (see keysMine).
  var session = 'mediaSession' in navigator && 'MediaMetadata' in window;
  var keys = session && window.matchMedia('(pointer: fine)').matches;
  var silence = null;
  var artwork = null;     // the show's square picture on SoundCloud
  // The site's own square picture (tools/artwork/make.py), for a show
  // without one: Season 1's, and any SoundCloud show that has none.
  var ARTWORK = new URL('img/artwork.png', document.baseURI).href;

  // Ten seconds of silence as a WAV file: long enough that Chrome counts
  // it as something playing, not a short sound effect.
  function silentWav(seconds) {
    var rate = 8000, n = rate * seconds;
    var data = new DataView(new ArrayBuffer(44 + n));
    var text = function (at, s) {
      for (var i = 0; i < s.length; i++) data.setUint8(at + i, s.charCodeAt(i));
    };
    text(0, 'RIFF'); data.setUint32(4, 36 + n, true); text(8, 'WAVE');
    text(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
    data.setUint16(22, 1, true); data.setUint32(24, rate, true);
    data.setUint32(28, rate, true); data.setUint16(32, 1, true);
    data.setUint16(34, 8, true); text(36, 'data'); data.setUint32(40, n, true);
    for (var i = 0; i < n; i++) data.setUint8(44 + i, 128); // 8-bit silence
    return URL.createObjectURL(new Blob([data.buffer], { type: 'audio/wav' }));
  }

  // Follow the show: silence while it plays, none while it's paused. The
  // show can start on arrival with no click yet, but the browser may not
  // let the page itself play then: until the visitor's first click or
  // key, the keys stay with the embed (play and pause only), as before.
  var keysWaiting = false;
  function keysPlaying(on) {
    if (on) heard = true;
    if (!keysMine()) return;
    navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
    if (!keys) return;
    if (on) {
      if (!silence) {
        silence = new Audio(silentWav(10));
        silence.loop = true;
      }
      silence.play().catch(function () {
        if (keysWaiting) return;
        keysWaiting = true;
        var retry = function () {
          ['pointerdown', 'keydown'].forEach(function (type) {
            document.removeEventListener(type, retry, true);
          });
          keysWaiting = false;
          if (playing) keysPlaying(true);
        };
        ['pointerdown', 'keydown'].forEach(function (type) {
          document.addEventListener(type, retry, true);
        });
      });
    } else {
      if (silence) silence.pause();
      keysHeld = document.hasFocus();
    }
  }

  // A soundboard clip that starts while the show is paused takes the
  // page's place with Chrome, which then forgets the paused show. A clip
  // is too short to take the keys itself, and once it ends the page has
  // nothing left playing or paused: the play key went nowhere. So when a
  // clip ends with the show paused, play the silence for an instant to
  // bring the page back, paused, and the play key starts the show again.
  // But only if the visitor hasn't left the page since pausing the show:
  // they may have started something else meanwhile, in another app, and
  // the keys belong to that now. The page can't see what the system plays,
  // only that its window lost focus, so after that the clip leaves the
  // keys alone, as before.
  var keysHeld = false;   // paused here, and the window kept its focus
  window.addEventListener('blur', function () { keysHeld = false; });
  function keysBack(e) {
    if (!keys || !silence || playing || !keysHeld || clipPlaying()) return;
    if (!e.target.matches || !e.target.matches('.data audio')) return;
    silence.play().then(function () {
      if (!playing) silence.pause();
    }).catch(function () {});
  }
  document.addEventListener('ended', keysBack, true);

  // What the system shows: the track and its artist, or the show and
  // Laurent Garnier, as the player does.
  function keysMetadata() {
    if (!keysMine()) return;
    var t = tracks && trackIndex >= 0 ? tracks[trackIndex] : null;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t ? t[2] || t[1] : show.text,
      artist: t && t[2] ? t[1] : 'Laurent Garnier',
      album: show.text,
      artwork: artwork ? [{ src: artwork, sizes: '500x500' }]
        : [{ src: ARTWORK, sizes: '512x512', type: 'image/png' }]
    });
  }

  // Where the show is, else the system would count the silence's ten
  // seconds over and over.
  function keysPosition() {
    if (!keysMine() || !durationMs || !navigator.mediaSession.setPositionState) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: durationMs / 1000,
        position: Math.min(positionMs, durationMs) / 1000,
        playbackRate: 1
      });
    } catch (e) {}
  }

  // What the system's controls do.
  var controls = {
    // Play and pause as a tap on the button does, so the icon answers too.
    play: function () { if (!playing) ui.play.click(); },
    pause: function () { if (playing) ui.play.click(); },
    previoustrack: function () {
      if (stuck(previousSeason())) return restart();
      skip(ui.prev, 'prev', previous);
    },
    nexttrack: function () {
      if (stuck(nextSeason())) return;
      skip(ui.next, 'next', next);
    },
    // Dragging the system's position bar seeks as the page's own bar does.
    // The embed answered this before; now the page owns Now Playing.
    seekto: function (details) {
      if (details.seekTime == null) return;
      seekShow(details.seekTime * 1000);
    }
  };

  function seekShow(ms) {
    if (!widget || !durationMs) return;
    keepPlace = false;
    landed();
    positionMs = Math.max(0, Math.min(ms, durationMs));
    widget.seekTo(positionMs);
    render();
    tellEqualizer({ position: positionMs });
  }
  function restart() { seekShow(0); }

  // The season previous and next lead to (as they pick it themselves; in
  // shuffle, next only picks seasons that can start).
  function previousSeason() {
    if (positionMs > RESTART_AFTER) return season;
    if (shuffle && history.length) return history[history.length - 1][0];
    return index > 0 ? season : season - 1;
  }
  function nextSeason() {
    return shuffle || index < (counts[season] || 1) - 1 ? season : season + 1;
  }
  // On a locked phone a SoundCloud season can't start (see prime): going
  // there would stop the show and leave silence. So from the lock screen,
  // previous restarts the show instead, and next does nothing.
  function stuck(s) {
    return !keys && !startable((s + seasons.length) % seasons.length);
  }

  // Is Now Playing this page's to fill in? With media keys, always. On a
  // phone, only for a Season 1 show, which this page plays itself: the
  // SoundCloud embed fills it in for its own shows, and its own play
  // button works there, where one passed on from here may be refused. And
  // not before the show has played, nor for a clip that plays while it's
  // paused: that would put the show's name and length on the clip.
  // When that changes, hand the controls over, or take them back.
  var mine = false;
  var heard = false;      // the show has played on this visit
  function keysMine() {
    if (!session) return false;
    var now = keys || (heard && embeds.live === mp3s && (playing || !clipPlaying()));
    if (now === mine) return mine;
    mine = now;
    Object.keys(controls).forEach(function (action) {
      // A browser throws on an action it doesn't know.
      try {
        navigator.mediaSession.setActionHandler(action, mine ? controls[action] : null);
      } catch (e) {}
    });
    if (!mine) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      try { navigator.mediaSession.setPositionState(); } catch (e) {}
    } else if (heard) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      keysMetadata();
      keysPosition();
    }
    return mine;
  }
  keysMine();

  var firstUrl = null;
  seasons.forEach(function (s, i) {
    if (s.shows) counts[i] = s.shows.length;
    else if (!firstUrl) firstUrl = s.url;
  });

  // Resuming. Where the visitor is goes into localStorage, on their device
  // only: the show (its SoundCloud id, or a Season 1 show's archive.org
  // page; its season and place in the playlist), how far in, and shuffle,
  // volume and mute. It's saved every few seconds as the show plays, on
  // pause, and as the page goes away. On the next visit the page starts
  // in that show's season, goes to the show and seeks to where it was
  // (resumeShow), muted until it's there. The arrival's autoplay then
  // plays it, or the visitor's first click does, as on any visit.
  // A show that was in its last minute starts the next one instead, and
  // after a month the place is forgotten (the settings stay).
  var STORE = 'lgsb-player';
  var SAVE_EVERY = 5000;
  var NEAR_END = 60000;
  var FORGET_AFTER = 30 * 24 * 3600 * 1000;
  var savedAt = 0;

  function load() {
    try {
      var r = JSON.parse(localStorage.getItem(STORE) || 'null');
      return r && typeof r === 'object' ? r : null;
    } catch (e) { return null; }
  }

  // The place is kept as it was while the player isn't on a show of its
  // own yet: between shows, or on the way to the saved spot, or after a
  // resume that never got there, until the visitor seeks or moves on.
  var PLACE = ['season', 'index', 'id', 'at', 'duration', 'saved'];
  function save() {
    savedAt = Date.now();
    var r = { shuffle: shuffle, volume: volume, muted: muted };
    if (showId && ready && !landing && resumeAt === null && !keepPlace) {
      r.season = seasons[season].season;
      r.index = index;
      r.id = showId;
      r.at = Math.round(positionMs);
      r.duration = Math.round(durationMs);
      r.saved = Date.now();
    } else {
      var old = load() || {};
      PLACE.forEach(function (k) { if (k in old) r[k] = old[k]; });
    }
    try { localStorage.setItem(STORE, JSON.stringify(r)); } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) save();
  });
  window.addEventListener('pagehide', save);

  // The saved settings, and the show to start on (resume, startSeason).
  var startSeason = 0;
  (function restore() {
    var r = load();
    if (!r) return;
    if (typeof r.shuffle === 'boolean') {
      shuffle = r.shuffle;
      ui.shuffle.setAttribute('aria-pressed', String(shuffle));
    }
    if (typeof r.volume === 'number' && r.volume >= 0 && r.volume <= 100) volume = r.volume;
    if (typeof r.muted === 'boolean') muted = r.muted;
    applyVolume();
    var s = -1;
    seasons.forEach(function (x, k) { if (x.season === r.season) s = k; });
    if (s < 0 || typeof r.index !== 'number' || r.index < 0 || !(Date.now() - r.saved < FORGET_AFTER)) return;
    var i = r.index, id = r.id, at = typeof r.at === 'number' && r.at > 0 ? r.at : 0;
    if (r.duration && at > r.duration - NEAR_END) {
      at = 0;
      id = null;
      if (++i >= (counts[s] || seasons[s].count || 0)) {
        s = (s + 1) % seasons.length;
        i = 0;
      }
    }
    if (!s && !i && at < RESTART_AFTER) return; // where a visit starts anyway
    resume = { index: i, id: id, at: at };
    startSeason = s;
  })();

  // Once the season is ready: find the show (by its id, in case the
  // playlist has changed; else by its place), go to it, and seek. The MP3
  // player can seek before it plays; the embed loses a seek sent before
  // its show moves, so it's sent again as it plays (reached).
  // A skip or a change of season meanwhile (the visitor's, or after an
  // error) calls it off (cancelResume): that move owns landing then, and
  // plays its own show; only the first-click start is still set up here.
  function resumeShow() {
    var r = resume;
    resume = null;
    resuming = true;
    arriving = true; // its play counts once the show moves (see autoplay)
    var abandoned = function () {
      if (resuming) return false;
      autoplay(true);
      return true;
    };
    widget.getSounds(function (sounds) {
      if (abandoned()) return;
      var n = sounds ? sounds.length : 1, i = -1, at = r.at;
      if (r.id != null && sounds) {
        sounds.forEach(function (x, k) { if (x && x.id === r.id) i = k; });
      }
      if (i < 0) {
        i = Math.max(0, Math.min(r.index, n - 1));
        // Another show in its place now: play that one from the start.
        if (r.id != null && sounds && sounds[i] && sounds[i].id != null) at = 0;
      }
      index = i;
      if (i > 0 || seasons[season].shows) widget.skip(i);
      if (at > RESTART_AFTER) {
        resumeAt = at;
        resumeTries = 0;
        resumeSent = Date.now();
        positionMs = at;
        applyVolume();
        widget.seekTo(at);
      }
      var tries = 0;
      (function settle() {
        widget.getCurrentSound(function (sound) {
          if (abandoned()) return;
          if ((!sound || !sound.title) && ++tries < 25) {
            setTimeout(settle, 200);
            return;
          }
          resuming = false;
          landing = false;
          refreshSound();
          render();
          autoplay();
        });
      })();
    });
  }

  // The resumed show is playing at ms: there yet? If not, ask again, at
  // most once a second, and after a few tries play on from where it is,
  // keeping the saved place for the next visit (keepPlace).
  function reached(ms) {
    if (Math.abs(ms - resumeAt) < 3000) {
      landed();
      return true;
    }
    if (resumeTries >= 8) {
      keepPlace = true;
      landed();
      return true;
    }
    if (Date.now() - resumeSent > 1000) {
      resumeTries++;
      resumeSent = Date.now();
      widget.seekTo(resumeAt);
    }
    return false;
  }

  // The visitor went to another show: the resume is off, and that show's
  // place is the one to save.
  function cancelResume() {
    resuming = false;
    keepPlace = false;
    landed();
  }

  // The resume is over (there, or the visitor went elsewhere): sound on.
  function landed() {
    if (resumeAt === null) return;
    resumeAt = null;
    applyVolume();
  }

  // The hidden embed, and SoundCloud's Widget API. Starting on Season 1,
  // the page starts on the MP3 player, and this embed is only the pattern
  // the others are copied from (embedFrame); resuming a later season, it
  // has that season.
  var iframe = document.createElement('iframe');
  iframe.className = 'player-embed';
  iframe.title = 'SoundCloud';
  iframe.allow = 'autoplay';
  iframe.tabIndex = -1;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(seasons[startSeason].url || firstUrl || '') +
    '&auto_play=false&single_active=false&visual=false&show_artwork=false&show_comments=false&sharing=false&buying=false&download=false';
  if (!seasons[startSeason].shows) root.appendChild(iframe);

  var api = document.createElement('script');
  api.src = 'https://w.soundcloud.com/player/api.js';
  api.onload = start;
  document.head.appendChild(api);

  render();
})();
