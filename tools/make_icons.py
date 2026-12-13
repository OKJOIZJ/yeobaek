"""Writes the app icons in icons/ (PNG sizes the manifest and iOS ask for).

The mark: a picture with margin above and below, on paper. Same drawing as
icons/icon.svg. Run: python tools/make_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

PAPER = (243, 241, 237)
INK = (20, 20, 20)
root = Path(__file__).resolve().parent.parent / "icons"


def draw(size):
    s = 4  # supersample, then scale down for smooth edges
    big = size * s
    im = Image.new("RGB", (big, big), PAPER)
    d = ImageDraw.Draw(im)
    # 40 x 24 on a 64 grid, centered: margins above and below the picture.
    x0, y0, x1, y1 = 12 / 64, 20 / 64, 52 / 64, 44 / 64
    d.rounded_rectangle([x0 * big, y0 * big, x1 * big, y1 * big], radius=1.5 / 64 * big, fill=INK)
    return im.resize((size, size), Image.Resampling.LANCZOS)


for size in (180, 192, 512):
    draw(size).save(root / f"icon-{size}.png", optimize=True)
print("icons written")
