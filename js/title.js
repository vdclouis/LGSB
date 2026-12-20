// The tab's title says what's playing.
//
// While a soundboard clip plays, the tab is named after it (« Le
// Dancefloor »); while the It Is What It Is show plays, after the track
// under the playhead (estimated, as in the player: js/player.js), or the
// show itself before its first track. A clip comes first, since it is what
// is heard. The site's name follows, so the tab still says where it is;
// when nothing plays, the site's name alone comes back.
//
// The show's name breaks in the player (the car-radio cycle) don't reach
// the tab: it changes only when the track does.
//
// A tab shows only the start of its title, so when what plays is too long
// to fit there, the title slides by, like a car-radio display: it rests at
// its start for a moment, then moves a character at a time and comes round
// again. Its spaces become non-breaking ones while it moves, since browsers
// drop a title's leading spaces, which would make it jump. A change of
// track starts it over from the beginning. People who prefer reduced
// motion keep the still title, cut off by the tab as before.
//
// It slides only while the tab is in the background, when the tab strip is
// where you look to see what plays. In front, the player shows the whole
// name (and slides it itself), and the whole title stays still for what
// reads it there: the window's title, and a screen reader on coming to the
// tab.
(function () {
  var base = document.title;
  var clips = [];   // labels of the clips playing, the latest last
  var show = null;  // what the show is playing, or null when it isn't

  // What plays slides once it is longer than this many characters, about
  // what a tab shows when a few are open. Shorter, it fits, and only the
  // site's name after it is cut off.
  var FITS = 24;
  var STEP = 300;   // ms per character
  var REST = 2000;  // ms at the start of each round
  var GAP = '\u00a0\u00a0\u00a0·\u00a0\u00a0\u00a0'; // between rounds

  var calm = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)');
  var title = base; // the whole title, still
  var timer = null;

  function slide(chars, at) {
    var shown = chars.slice(at).concat(chars.slice(0, at)).join('');
    document.title = shown;
    var next = (at + 1) % chars.length;
    timer = setTimeout(function () { slide(chars, next); },
      at === 0 ? REST : STEP);
  }

  function render() {
    var now = clips.length ? '« ' + clips[clips.length - 1] + ' »' : show;
    var next = now ? now + ' · ' + base : base;
    var moving = !!now && now.length > FITS && document.hidden &&
      !(calm && calm.matches);
    if (next === title && moving === (timer !== null)) return;
    title = next;
    clearTimeout(timer);
    timer = null;
    if (moving) {
      // By code point, so an emoji in a track's name stays whole.
      slide(Array.from((title + GAP).replace(/ /g, '\u00a0')), 0);
    } else {
      document.title = title;
    }
  }

  function drop(label) {
    var i = clips.indexOf(label);
    if (i >= 0) clips.splice(i, 1);
  }

  if (calm && calm.addEventListener) calm.addEventListener('change', render);
  document.addEventListener('visibilitychange', render);

  window.tabTitle = {
    clipStarted: function (label) { drop(label); clips.push(label); render(); },
    clipStopped: function (label) { drop(label); render(); },
    show: function (text) { show = text || null; render(); }
  };
})();
