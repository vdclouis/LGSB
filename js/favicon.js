// The tab's icon dances with the equalizer above the head.
//
// The icon (favicon.ico) is already a little equalizer: a white column of
// five segments and a black one of three, on orange. While something plays
// (a soundboard clip or the It Is What It Is show), the two columns follow
// the bars: white the lows (the kick), black the highs (the hi-hats). When
// nothing plays, the still icon comes back.
//
// Each change is drawn on a 32px canvas and handed to <link rel="icon"> as
// a PNG data URL, the only way that moves in Chrome: browsers show just the
// first frame of an animated SVG or GIF icon. Firefox and Safari take the
// drawn icon too; Firefox for Android keeps the first one.
//
// In a hidden tab the equalizer ticks on a timer (js/equalizer.js), so the
// icon keeps moving where it matters most. Chrome lets a tab that plays
// sound run it at full speed, and slows a silent one.
//
// People who prefer reduced motion keep the still icon (the equalizer
// doesn't run for them either).
(function () {
  var reduceMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var link = document.querySelector('link[rel~="icon"]');
  var eq = window.equalizer;
  if (reduceMotion || !link || !eq || !eq.listen) return;

  var still = link.getAttribute('href');
  // At most this many new icons a second. The bars change on sixteenth
  // notes (about 8 a second at 124 BPM) and as they fall.
  var MAX_FPS = 20;

  // The icon's own geometry and colours (favicon.ico, 32px): columns 10px
  // wide at x 4 and 18, segments 4px tall on a 6px pitch from y 26 up.
  var ORANGE = '#EC7404', WHITE = '#F8F8F8', BLACK = '#011010';
  var SEGMENTS = 5;

  var canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  var g = canvas.getContext('2d');
  if (!g) return;
  var drawn = '', lastAt = 0;

  function setIcon(href) {
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }

  // The equalizer has 7 segments a column, the icon 5.
  function scale(n) {
    return Math.max(1, Math.ceil(n * SEGMENTS / 7));
  }

  function column(x, colour, n) {
    g.fillStyle = colour;
    for (var i = 0; i < n; i++) g.fillRect(x, 26 - i * 6, 10, 4);
  }

  eq.listen(function (levels) {
    if (!levels) {
      drawn = '';
      return setIcon(still);
    }
    var white = scale(levels[0]), black = scale(levels[4]);
    var key = white + ',' + black;
    var now = performance.now();
    // Unchanged, or too soon: the equalizer calls again next frame.
    if (key === drawn || now - lastAt < 1000 / MAX_FPS) return;
    drawn = key;
    lastAt = now;
    g.fillStyle = ORANGE;
    g.fillRect(0, 0, 32, 32);
    column(4, WHITE, white);
    column(18, BLACK, black);
    setIcon(canvas.toDataURL('image/png'));
  });
})();
