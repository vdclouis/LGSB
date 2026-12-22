"""Make img/artwork.png, the square picture the system's Now Playing shows
(lock screen, Control Center, media keys' overlay) for a show that has no
picture of its own: js/player.js falls back to it.

The head under the equalizer at rest, on the orange, as in the sidebar
(css/main.css): the bars are drawn here from the same measurements.

Needs Python 3 with Pillow:

    python3 tools/artwork/make.py
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SRC = os.path.join(ROOT, 'img', 'tete@2x.png')
OUT = os.path.join(ROOT, 'img', 'artwork.png')

SIZE = 512
ORANGE = (0xED, 0x78, 0x39)
WHITE, DARK = (0xFF, 0xFF, 0xFF), (0x11, 0x11, 0x11)

# The equalizer's box over the 350px-wide head, as in css/main.css (.eq).
EQ_H = 160
PITCH, BAR = 163 / 7, 15           # a segment and its gap; the segment alone
GAP = 5                            # between the bars and the head
# Each column: left edge, width, colour, segments at rest.
COLUMNS = [(9, 59, WHITE, 5), (76, 59, DARK, 3), (143, 59, DARK, 7),
           (210, 60, WHITE, 5), (278, 59, DARK, 3)]

head = Image.open(SRC).convert('RGBA')
w, h = head.size

# Draw at the photo's size, bars above the head, then fit it in the square.
art = Image.new('RGBA', (w, EQ_H + h), ORANGE + (255,))
draw = ImageDraw.Draw(art)
for left, width, colour, segments in COLUMNS:
    for i in range(segments):
        bottom = EQ_H - GAP - i * PITCH
        draw.rectangle([left, round(bottom - BAR), left + width - 1, round(bottom) - 1], fill=colour)
art.alpha_composite(head, (0, EQ_H))

scale = SIZE * 0.8 / art.height
art = art.resize((round(art.width * scale), round(art.height * scale)), Image.LANCZOS)
out = Image.new('RGB', (SIZE, SIZE), ORANGE)
out.paste(art, ((SIZE - art.width) // 2, (SIZE - art.height) // 2))
out.save(OUT, optimize=True)
