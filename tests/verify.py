"""Decodes every padded output with libjpeg (Pillow) and checks it.

- The file opens and decodes completely, at the canvas size the engine reported.
- Luma (Y) of the source region equals the source's decoded luma exactly.
- Chroma inside the region (one MCU in from its edges, where the decoder's
  chroma smoothing reaches across the border) equals the source's exactly.
- A flat margin decodes to the requested color.
Called by tests/run.mjs with the path of cases.json.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

spec = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
fix = Path(spec["fixtures"])
out = Path(spec["out"])


def raw(path):
    im = Image.open(path)
    if im.mode != "L":
        im.draft("YCbCr", im.size)
    im.load()
    a = np.asarray(im)
    return a if a.ndim == 3 else a[:, :, None]


failures = 0
for c in spec["cases"]:
    problems = []
    src = raw(fix / c["src"])
    try:
        dst = raw(out / c["out"])
    except Exception as e:  # noqa: BLE001
        print(f"FAIL {c['out']}: does not decode: {e}")
        failures += 1
        continue
    st = c["stored"]
    if dst.shape[1] != st["width"] or dst.shape[0] != st["height"]:
        problems.append(f"size {dst.shape[1]}x{dst.shape[0]} != {st['width']}x{st['height']}")
    x, y, w, h = st["x"], st["y"], c["srcW"], c["srcH"]
    if c["rebuilt"]:
        # Edge blocks were re-quantized on purpose; compare the whole MCUs.
        w = (w // c["mcuW"]) * c["mcuW"]
        h = (h // c["mcuH"]) * c["mcuH"]
    region = dst[y:y + h, x:x + w]
    ref = src[:h, :w]
    if not np.array_equal(region[:, :, 0], ref[:, :, 0]):
        n = int(np.count_nonzero(region[:, :, 0] != ref[:, :, 0]))
        problems.append(f"luma differs at {n} px")
    if src.shape[2] == 3:
        m = max(c["mcuW"], c["mcuH"])
        inner = (slice(m, h - m), slice(m, w - m))
        if not np.array_equal(region[inner][:, :, 1:], ref[inner][:, :, 1:]):
            n = int(np.count_nonzero(region[inner][:, :, 1:] != ref[inner][:, :, 1:]))
            problems.append(f"chroma differs at {n} samples inside the region")
    if c["flat"]:
        rgb = np.asarray(Image.open(out / c["out"]).convert("RGB")).astype(int)
        margin_mask = np.ones(rgb.shape[:2], bool)
        pad = 24
        margin_mask[max(0, y - pad):y + c["srcH"] + pad, max(0, x - pad):x + c["srcW"] + pad] = False
        if margin_mask.any():
            px = rgb[margin_mask]
            want = np.array(c["flat"])
            if c["gray"]:
                lum = 0.299 * want[0] + 0.587 * want[1] + 0.114 * want[2]
                want = np.array([lum, lum, lum])
            err = np.abs(px - want).max()
            if err > 3:
                problems.append(f"margin color off by {err}")
    if problems:
        failures += 1
        print(f"FAIL {c['out']}: " + "; ".join(problems))
print(f"verify: {len(spec['cases']) - failures}/{len(spec['cases'])} decoded and matched")
sys.exit(1 if failures else 0)
