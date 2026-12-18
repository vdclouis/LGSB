LGSB
====

Le soundboard de Laurent Garnier: a one-page soundboard of clips from his
podcast *It is what it is*. Tap a tile to play its clip; the equalizer above
the head follows the sound.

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
| `js/equalizer.js` | Drives the equalizer from the playing clip (Web Audio) |
| `audio/` | The MP3 clips |

`public_url` in `_config.yml` sets the address used in share links and
preview images.

## Add a sound

1. Put the MP3 in `audio/`.
2. Add an entry to `_data/sounds.yml`:

   ```yaml
   - label: "Panorama Bar"
     file: panoramabar.mp3
   ```

The list order is the tile order.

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
