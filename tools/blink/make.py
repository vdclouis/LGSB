"""Make img/blink@2x.png, the frames of the head's blink, from img/tete@2x.png.

The eyes are closed with the photo's own pixels, so the lids match his skin:
each upper lid continues the real upper lid's band of skin, between the
crease and the lashes, down over the eye, the way it unfolds in a blink.
Closed, the lower lid's skin rises a little to meet it, covering the real
lower lashes. At the corners the opening is filled in from the skin around it
(a harmonic fill: every filled pixel is the average of its neighbours). A
lash line is drawn where the lids meet, and grain like the photo's goes on
top. The lash line and the half-closed lid's edge follow each eye's traced
shape, between its own corners.
The edges are feathered into the photo, so there is no seam.

Two frames, stacked: half-closed on top (the upper lid crosses the irises),
closed below. Both cover the same box of the photo, BOX, which css/main.css
places over the head.

Needs Python 3 with Pillow and numpy:

    python3 tools/blink/make.py
"""
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SRC = os.path.join(ROOT, 'img', 'tete@2x.png')
OUT = os.path.join(ROOT, 'img', 'blink@2x.png')

# The part of the photo the frames cover: left, top, right, bottom.
BOX = (34, 54, 256, 104)

# Each eye, traced on the photo from corner to corner, left to right: the
# upper lid's line (the top of the upper lashes) and the lower lid's line
# (along the lower lashes). Both start and end at the eye's corners. Points
# are the photo's pixels, viewer's left eye first.
EYES = [
    {
        'upper': [(46, 85), (52, 77), (60, 71), (70, 68), (80, 67.5), (90, 68.5), (100, 71),
                  (108, 75), (113, 82)],
        'lower': [(46, 85), (52, 89.5), (60, 91.5), (70, 92.5), (80, 93), (90, 92.5), (100, 91),
                  (108, 87.5), (113, 82)],
    },
    {
        'upper': [(170, 82), (172, 76), (180, 72), (190, 69), (200, 68), (210, 68), (220, 70),
                  (228, 73), (235, 78), (240, 83), (246, 88.5)],
        'lower': [(170, 82), (180, 86), (190, 88.5), (200, 91), (210, 92.5), (220, 93), (230, 92.5),
                  (238, 91), (246, 88.5)],
    },
]

# Where the lids meet when closed, and where the upper lid's edge is in the
# half-closed frame, as a share of the way from the lower lid's line up to
# the upper lid's. Closed, the lower lid rises a little to meet the upper one
# and its lashes tuck under it.
CLOSED_AT = 0.3
HALF_AT = 0.65

# The grain's strength, measured on his cheeks.
GRAIN = 6
SUPERSAMPLE = 8
# How far, in pixels, the filled lids reach past the traced openings, so
# they cover the lashes and the fill reads the skin around them.
GROW = 2
# How many rows above the upper lashes to read the upper lid's skin from.
BAND = 4.5
# How far across columns, in pixels, the lid's tone is smoothed.
TONE_SMOOTH = 4
# A pixel is lash rather than skin when it's darker than this share of the
# band's skin.
LASH_DARK = 0.85
# The lower lashes' tips are fainter, so they count as lash sooner.
LOWER_LASH_DARK = 0.92
# Over how many pixels the lid's top settles from the photo's own pixels to
# the band's smoothed tone.
SETTLE = 2.5
# How much darker the lid gets towards the lashes.
LID_SHADE = 0.2


def mask_from(polygon, size, offset, grow=0):
    """A 0-1 float mask of a polygon, anti-aliased, optionally grown by pixels."""
    w, h = size
    m = Image.new('L', (w * SUPERSAMPLE, h * SUPERSAMPLE), 0)
    pts = [((x - offset[0]) * SUPERSAMPLE, (y - offset[1]) * SUPERSAMPLE) for x, y in polygon]
    ImageDraw.Draw(m).polygon(pts, fill=255)
    m = m.resize(size, Image.LANCZOS)
    if grow:
        m = m.filter(ImageFilter.MaxFilter(2 * grow + 1))
    return np.asarray(m, dtype=np.float64) / 255


def soften(mask, radius):
    """Blur a 0-1 mask."""
    img = Image.fromarray(np.round(mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius))
    return np.asarray(img, dtype=np.float64) / 255


def harmonic_fill(img, hole, iterations=4000):
    """Fill the pixels where hole is True from the pixels around them."""
    out = img.copy()
    out[hole] = img[~hole].mean()
    for _ in range(iterations):
        avg = (np.roll(out, 1, 0) + np.roll(out, -1, 0) + np.roll(out, 1, 1) + np.roll(out, -1, 1)) / 4
        out[hole] = avg[hole]
    return out


def smooth_curve(points, steps=60):
    """A Catmull-Rom curve through the points."""
    pts = [points[0]] + list(points) + [points[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = (np.array(p, dtype=np.float64) for p in pts[i - 1:i + 3])
        for t in np.linspace(0, 1, steps, endpoint=False):
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(np.array(points[-1], dtype=np.float64))
    return out


def along(points, xs):
    """The y of the smooth curve through the points at each x."""
    curve = np.array(smooth_curve(points, steps=20))
    return np.interp(xs, np.maximum.accumulate(curve[:, 0]), curve[:, 1])


def shapes(eye):
    """An eye's opening, and its lines at a share of the way up from the lower lid."""
    xs = np.linspace(eye['upper'][0][0], eye['upper'][-1][0], 80)
    up, low = along(eye['upper'], xs), along(eye['lower'], xs)
    opening = list(zip(xs, up)) + list(zip(xs[::-1], low[::-1]))

    def line(share, trim=0):
        n = len(xs)
        keep = slice(int(n * trim), n - int(n * trim))
        return list(zip(xs[keep], (low + (up - low) * share)[keep]))

    return opening, line


def lash_mask(points, size, offset, thickness):
    """A lash line along the points: thickest in the middle, tapering to the corners."""
    curve = smooth_curve(points, steps=4)
    n = len(curve)
    top, bottom = [], []
    for i, p in enumerate(curve):
        a = curve[max(i - 1, 0)]
        b = curve[min(i + 1, n - 1)]
        d = b - a
        normal = np.array([-d[1], d[0]]) / (np.hypot(*d) or 1)
        t = i / (n - 1)
        half = thickness / 2 * (0.25 + 0.75 * np.sin(np.pi * t) ** 0.6)
        top.append(p - normal * half * 0.4)
        bottom.append(p + normal * half * 1.6)
    return mask_from([tuple(p) for p in top + bottom[::-1]], size, offset)


def main():
    photo = Image.open(SRC).convert('RGBA')
    x0, y0, x1, y1 = BOX
    size = (x1 - x0, y1 - y0)
    box = np.asarray(photo.crop(BOX), dtype=np.float64)
    assert box[..., 3].min() == 255, 'BOX must sit inside the face'
    rgb = box[..., :3]
    grey = rgb.mean(axis=2)

    # Grain like the photo's: its skin varies by about GRAIN grey levels
    # from pixel to pixel. Seeded, so the frames come out the same each time.
    noise = np.random.default_rng(7).normal(0, 1, grey.shape)
    noise = np.asarray(Image.fromarray(np.clip(noise * 40 + 128, 0, 255).astype(np.uint8))
                       .filter(ImageFilter.GaussianBlur(0.6)), dtype=np.float64) - 128
    grain = noise / noise.std() * GRAIN

    # Fill from a little outside the openings, so the fill reads the skin
    # around the lashes rather than the lashes themselves.
    holes = np.zeros(grey.shape, dtype=np.float64)
    for eye in EYES:
        holes = np.maximum(holes, mask_from(shapes(eye)[0], size, (x0, y0), grow=GROW))
    filled = harmonic_fill(grey, holes > 0.02) + grain

    cols = np.arange(size[0])
    xs = x0 + cols + 0.5                          # the photo's x of each column
    rows = y0 + np.arange(size[1])[:, None] + 0.5  # the photo's y of each row

    def sample(ys):
        """The grey at each column's y (between rows, interpolated)."""
        src = ys - y0 - 0.5
        r0 = np.clip(np.floor(src).astype(int), 0, size[1] - 2)
        f = np.clip(src - r0, 0, 1)
        return grey[r0, cols] * (1 - f) + grey[r0 + 1, cols] * f

    def smooth(values, sigma):
        """Values per column, smoothed across columns."""
        reach = int(3 * sigma) + 1
        kernel = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
        return np.convolve(np.pad(values, reach, mode='edge'), kernel / kernel.sum(), mode='valid')

    def unfold(eye, edge):
        """The lid as the upper lid's skin coming down over the eye.

        When the eye is open, the upper lid shows as a band of skin between
        the crease and the lashes; closing, that skin comes down over the eye.
        The band and the crease stay as they are, and the lid starts right
        under them, at the lashes, in the band's tone: each column takes the
        brightest of the band's skin (the crease is darker), smoothed across
        columns so they don't streak. Down the lid it darkens a little
        towards the lashes, and gets the photo's grain. Returns the lid,
        where it is (0-1), and the row it starts at in each column.
        """
        up = along(eye['upper'], xs)
        ex, ey = zip(*edge)
        bottom = np.interp(xs, ex, ey)
        band = np.sort([sample(up - k) for k in np.arange(0.5, BAND, 0.5)], axis=0)
        tone = band[-3:].mean(axis=0)
        tone = smooth(tone, TONE_SMOOTH)
        # Where the lashes really start in each column, to the pixel: the
        # first pixel, near the trace, much darker than the band's skin.
        bright = band[-3:].mean(axis=0)
        top = up + 1.5
        for k in np.arange(1.5, -3.25, -0.25):
            dark = sample(up + k) < bright * LASH_DARK
            top = np.where(dark, up + k, top)
        top = top - 0.5
        # Right under the band, each column starts from the photo's own
        # pixel above it, so the lid's top edge matches all along.
        above = smooth(sample(top - 1), 1)
        t = (rows - top) / np.maximum(bottom - top, 0.5)
        inside = (xs > eye['upper'][0][0]) & (xs < eye['upper'][-1][0])
        # From a little above the top (where the lid is the photo itself, so
        # feathering its edge blends in nothing else) down past the edge.
        where = ((rows >= top - 2) & (t <= 1.15) & inside[None, :]).astype(np.float64)
        t = np.clip(t, 0, 1)
        start = np.exp(-np.maximum(rows - top, 0) / SETTLE)
        skin = (tone + (above - tone) * start) * (1 - LID_SHADE * t ** 2) + grain * (1 - start)
        skin = np.where(rows < top, grey, skin)
        return skin, where, top, bottom

    def rise(eye, edge_y):
        """The lower lid's skin, coming up from under the lower lashes to edge_y.

        Closing, the lower lid rises a little to meet the upper one, and its
        lashes tuck under. Like the upper lid: the skin under the lower lashes
        stays as it is, and the lid starts right above it, in that skin's
        tone, settling from the photo's own pixels. Returns the lid and where
        it is (0-1).
        """
        low = along(eye['lower'], xs)
        band = np.sort([sample(low + k) for k in np.arange(1, 1 + BAND, 0.5)], axis=0)
        bright = band[-3:].mean(axis=0)
        tone = smooth(bright, TONE_SMOOTH)
        # Where the lower lashes really end in each column: the last pixel,
        # near the trace, much darker than the skin under them.
        end = low - 1
        for k in np.arange(-1, 5.25, 0.25):
            dark = sample(low + k) < bright * LOWER_LASH_DARK
            end = np.where(dark, low + k, end)
        # A pixel past the last dark one, so the lashes' faint tips go too.
        end = end + 1.5
        below = smooth(sample(end + 1), 1)
        u = np.clip((end - rows) / np.maximum(end - edge_y, 0.5), 0, 1)
        inside = (xs > eye['lower'][0][0]) & (xs < eye['lower'][-1][0])
        where = ((rows >= edge_y) & (rows <= end + 2) & inside[None, :]).astype(np.float64)
        start = np.exp(-np.maximum(end - rows, 0) / SETTLE)
        skin = (tone + (below - tone) * start) * (1 - LID_SHADE * u ** 2) + grain * (1 - start)
        skin = np.where(rows > end, grey, skin)
        return skin, where

    def frame(share):
        closed = share == CLOSED_AT
        lid = np.zeros(grey.shape, dtype=np.float64)
        lashes = np.zeros(grey.shape, dtype=np.float64)
        shadow = np.zeros(grey.shape, dtype=np.float64)
        skin = np.zeros(grey.shape, dtype=np.float64)
        unfolded = np.zeros(grey.shape, dtype=np.float64)
        for eye in EYES:
            opening, line = shapes(eye)
            edge = line(share)
            lid_skin, where, top, bottom = unfold(eye, edge)
            low_where = 0
            if closed:
                # The upper lid down to where the lids meet, the lower lid
                # under it.
                where = where * (rows < bottom)
                low_skin, low_where = rise(eye, bottom)
                skin = skin + low_skin * low_where
                unfolded = np.maximum(unfolded, low_where)
            skin = skin + lid_skin * where
            unfolded = np.maximum(unfolded, where)
            # The opening, but not above the lid's top: the real upper lid's
            # skin and crease stay as they are.
            hole = mask_from(opening, size, (x0, y0), grow=GROW) * (rows >= top[None, :])
            if not closed:
                # Only the part of the opening above the upper lid's edge.
                (ax, ay), (bx, by) = edge[0], edge[-1]
                above = [(ax - 6, ay)] + edge + [(bx + 6, by), (bx + 6, y0), (ax - 6, y0)]
                hole = hole * mask_from(above, size, (x0, y0))
            lid = np.maximum(lid, np.maximum(np.maximum(hole, where), low_where))
            lashes = np.maximum(lashes, lash_mask(edge, size, (x0, y0), 3.2))
            shadow = np.maximum(shadow, lash_mask(edge, size, (x0, y0), 6))
        # Feather the lids into the photo.
        lid = soften(lid, 1.2)
        lashes = soften(lashes, 0.6)
        # The lashes' soft shadow on the lid below them.
        shadow = soften(shadow, 1.6)
        # The unfolded skin, with the fill around it at the corners and
        # under the lashes.
        unfolded = soften(unfolded, 0.7)
        base = filled * (1 - unfolded) + skin * unfolded
        out = grey * (1 - lid) + base * lid
        out = out * (1 - shadow * 0.3)
        out = out * (1 - lashes * 0.9) + 20 * lashes * 0.9
        # Back to the photo's colour: the photo is grey, but keep its exact pixels outside the lids.
        changed = np.maximum(np.maximum(lid, lashes), shadow)[..., None]
        return rgb * (1 - changed) + out[..., None] * changed

    half = frame(HALF_AT)
    closed = frame(CLOSED_AT)
    for f in (half, closed):
        # The frames must leave the box's edges as the photo has them, or
        # their edges would show over the head.
        same = np.abs(np.round(f) - rgb) < 1
        assert same[[0, -1]].all() and same[:, [0, -1]].all(), 'a frame changes the edge of BOX'
    sprite = np.concatenate([half, closed], axis=0)
    sprite = np.clip(np.round(sprite), 0, 255).astype(np.uint8)
    Image.fromarray(sprite).save(OUT, optimize=True)
    print('wrote', os.path.relpath(OUT, ROOT), sprite.shape[1], 'x', sprite.shape[0])


if __name__ == '__main__':
    main()
