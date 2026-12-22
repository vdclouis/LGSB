LGSB
====

Le soundboard de Laurent Garnier: a one-page soundboard of clips from his
podcast *It is what it is*. Tap a tile to play its clip; the equalizer above
the head follows the sound, and now and then the head blinks.

Live at https://vdclouis.github.io/LGSB/, published by GitHub Pages from the
`gh-pages` branch.

## How it's built

A static [Jekyll](https://jekyllrb.com) site with no build step beyond Jekyll
itself:

| Path | What it holds |
| --- | --- |
| `_data/sounds.yml` | The clips: label and MP3 file, in tile order |
| `index.html` | Generates the tiles and `<audio>` elements from that list |
| `_layouts/default.html` | Page shell: head, sidebar, `playSound()` |
| `css/main.css` | All styles, including the CSS equalizer |
| `js/equalizer.js` | Drives the equalizer from the playing clip (Web Audio) or show |
| `js/favicon.js` | Makes the tab's icon dance with the equalizer while something plays |
| `js/title.js` | Names the tab after the playing clip, or the show's track |
| `js/player.js` | The *It Is What It Is* player in the sidebar (SoundCloud embed; an `<audio>` element for Season 1) |
| `_data/iiwii.yml` | The player's seasons, in order: one SoundCloud playlist each, and Season 1's shows one by one (MP3s on archive.org) |
| `data/iiwii-tracks.json` | Each show's tracks, with estimated start times |
| `tools/iiwii-tracks/` | The scripts that make that file (not published) |
| `audio/` | The MP3 clips |
| `img/og-image.jpg`, `img/og-video.mp4` | The link preview: a still, and a video of its bars dancing |
| `tools/og-video/` | Makes them (not published) |
| `img/blink@2x.png` | The blink's frames: the head's eyes half-closed, then closed |
| `tools/blink/make.py` | Makes them from `img/tete@2x.png` (not published) |
| `img/artwork.png` | The square picture on the lock screen and other Now Playing controls, for a show without its own |
| `tools/artwork/make.py` | Makes it from `img/tete@2x.png` (not published) |
| `llms.txt` | A guide to the site for AI agents ([llmstxt.org](https://llmstxt.org)), built from the clip and season lists |
| `humans.txt` | Who made the site, and who it thanks ([humanstxt.org](https://humanstxt.org)) |
| `robots.txt` | Lets crawlers in everywhere and points to the two files above. Crawlers only read it at a host's root, so it takes effect once the site has its own domain |

`public_url` in `_config.yml` sets the address used in share links and
preview images.

## Update the link preview

Shared links show a card: the head under its equalizer and the title, on
orange. Every platform shows the still; Messages, Discord and Telegram play
the video instead, with the bars running a loop of their own. Both are
made from `tools/og-video/card.html`, so after changing the head, the
title or the equalizer, remake them with Node 20 or later, Google Chrome
and ffmpeg:

```bash
cd tools/og-video
npm install
node capture.mjs
```

## Remake the blink

The blink's frames are made from the head's photo: the script brings the
skin of each real upper lid down over the eye and the lower lid's skin up to
meet it, fills the corners from the skin around them, adds the photo's grain
and draws a lash line where the lids meet. After changing `img/tete@2x.png`, retrace the eyes in `EYES` at
the top of the script, then run it with Python 3, Pillow and numpy:

```bash
python3 tools/blink/make.py
```

## Add a sound

1. Put the MP3 in `audio/`.
2. Add an entry to `_data/sounds.yml`:

   ```yaml
   - label: "Panorama Bar"
     file: panoramabar.mp3
   ```

The list order is the tile order.

## Update the show tracklists

The player names the track playing in a show. The shows' SoundCloud
descriptions list their tracks but not when each one starts, so
`tools/iiwii-tracks` estimates it: it looks up each track's length on
Deezer, then fits the tracks into the show, putting the changes where the
show's waveform dips (Laurent talking between tracks) and keeping each
track close to its length. The first track comes after the show's intro
(a jingle of about 33 seconds, then usually Laurent talking), which runs
from half a minute to a few minutes. Times can be off by a minute or more, and a
track can be missed in a seamless mix; hovering the track name says it's
an estimate. Names are put in title case (`casing.mjs`), since the
descriptions write artists in capitals and titles in lower case.

To rebuild it after new shows go up, with Node 18 or later:

1. Run the site locally, paste `tools/iiwii-tracks/collect.js` into the
   browser console, and move the `shows.json` it downloads to
   `tools/iiwii-tracks/work/`.
2. `node tools/iiwii-tracks/archive.mjs`, which adds Season 1. Its shows
   aren't on SoundCloud, so their tracklists come from
   `tools/iiwii-tracks/season-1.json` (from MixesDB) and their waveforms
   from decoding the MP3s with ffmpeg (a few minutes the first time). It
   also writes those waveforms to `data/iiwii-waves/`, for the equalizer.
3. `node tools/iiwii-tracks/waveforms.mjs`
4. `node tools/iiwii-tracks/lookup.mjs` (about a second per new track;
   it keeps what it found in `work/`, so a rerun only looks up new ones)
5. `node tools/iiwii-tracks/build.mjs`, which writes `data/iiwii-tracks.json`

## Run it locally

With Jekyll installed:

```bash
jekyll serve
```

Or with Docker, without installing Ruby:

```bash
docker run --rm -p 4000:4000 -v "$PWD":/srv/jekyll jekyll/jekyll:4.2.2 \
  sh -c "gem install webrick --no-document -q && jekyll serve --host 0.0.0.0 --force_polling"
```

On Apple silicon, add `--platform linux/amd64` after `docker run`.

Then open http://localhost:4000.

## Deploy

Push to `gh-pages`. GitHub Pages builds and publishes the site.
