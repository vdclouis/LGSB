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
(function () {
  var base = document.title;
  var clips = [];   // labels of the clips playing, the latest last
  var show = null;  // what the show is playing, or null when it isn't

  function render() {
    var now = clips.length ? '« ' + clips[clips.length - 1] + ' »' : show;
    var title = now ? now + ' · ' + base : base;
    if (document.title !== title) document.title = title;
  }

  function drop(label) {
    var i = clips.indexOf(label);
    if (i >= 0) clips.splice(i, 1);
  }

  window.tabTitle = {
    clipStarted: function (label) { drop(label); clips.push(label); render(); },
    clipStopped: function (label) { drop(label); render(); },
    show: function (text) { show = text || null; render(); }
  };
})();
