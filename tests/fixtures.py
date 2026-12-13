"""Test JPEGs for the lossless margin engine (js/export/jpeg.js).

Writes into the folder given as the first argument. Each file covers one
encoder layout the engine must read: chroma subsampling, progressive scans,
restart markers, grayscale, a size that is not a multiple of the MCU, EXIF
orientation and an embedded ICC profile.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)


def picture(w, h):
    y, x = np.mgrid[0:h, 0:w]
    r = (x * 255 / max(w - 1, 1))
    g = (y * 255 / max(h - 1, 1))
    b = 128 + 100 * np.sin(x / 23.0) * np.cos(y / 17.0)
    img = np.stack([r, g, b], axis=-1) + rng.normal(0, 18, (h, w, 3))
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")


def exif_with_orientation(value):
    exif = Image.Exif()
    exif[0x0112] = value
    exif.get_ifd(0x8769)[0x9003] = "2026:12:14 10:20:30"
    return exif.tobytes()


srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()

base = picture(1600, 1200)
base.save(out / "base420.jpg", quality=90, subsampling=2)
base.save(out / "prog420.jpg", quality=90, subsampling=2, progressive=True)
base.save(out / "s444.jpg", quality=95, subsampling=0)
base.save(out / "s422.jpg", quality=85, subsampling=1)
base.convert("L").save(out / "gray.jpg", quality=90)
picture(1001, 777).save(out / "odd420.jpg", quality=90, subsampling=2)
picture(1001, 777).save(out / "oddprog.jpg", quality=80, subsampling=2, progressive=True,
                        exif=exif_with_orientation(8))
base.save(out / "orient6.jpg", quality=90, subsampling=2, exif=exif_with_orientation(6))
base.save(out / "restart.jpg", quality=90, subsampling=2, restart_marker_blocks=37)
base.save(out / "icc.jpg", quality=90, subsampling=2, icc_profile=srgb)
print("fixtures ok")
