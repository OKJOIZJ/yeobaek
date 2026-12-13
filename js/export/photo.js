// Photo export.
//   'orig' + JPEG source  -> lossless margin (js/export/jpeg.js): the
//                            source blocks are copied, not re-encoded
//   otherwise              -> pixels on a canvas, saved as PNG; at k = 1
//                            the picture is copied pixel for pixel, below
//                            1 it is scaled once with Lanczos-3
import { bgCanvas, bgSize, paintBackground } from '../background.js';
import { layout, outputLayout, ratioValue } from '../geometry.js';
import { drawItem, p3Supported } from '../media.js';
import { workerCall } from './client.js';

// Long side of the margin picture used for export; margins are blurred or
// flat, so this resolution is stretched without visible steps.
const BG_EXPORT_LONG = 480;

function margin(item, spec, L, colorSpace) {
  const [bw, bh] = bgSize(L.W, L.H, BG_EXPORT_LONG);
  const c = bgCanvas(bw, bh, colorSpace);
  paintBackground(c, spec, L, drawItem(item), item.analysis);
  return c;
}

async function lossless(item, spec, L) {
  const colorSpace = item.jpeg.iccSpace === 'p3' ? 'display-p3' : 'srgb';
  const c = margin(item, spec, L, colorSpace);
  const img = c.getContext('2d', c.__opts).getImageData(0, 0, c.width, c.height, { colorSpace });
  const bytes = await item.file.arrayBuffer();
  const res = await workerCall('pad', {
    bytes, W: L.W, H: L.H, x: L.x, y: L.y,
    bg: { data: img.data, width: c.width, height: c.height },
  }, [bytes]);
  return { blob: new Blob([res.bytes], { type: 'image/jpeg' }), ext: 'jpg', width: L.W, height: L.H };
}

async function pixels(item, spec, L, O) {
  const colorSpace = item.colorSpace;
  const canvas = document.createElement('canvas');
  canvas.width = O.W;
  canvas.height = O.H;
  const ctx = canvas.getContext('2d', { colorSpace });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(margin(item, spec, L, colorSpace), 0, 0, O.W, O.H);
  if (O.k === 1) {
    ctx.drawImage(item.el, O.x, O.y);
  } else {
    const src = document.createElement('canvas');
    src.width = item.w;
    src.height = item.h;
    const sctx = src.getContext('2d', { colorSpace, willReadFrequently: true });
    sctx.drawImage(item.el, 0, 0);
    const sd = sctx.getImageData(0, 0, item.w, item.h, { colorSpace });
    src.width = 1;
    src.height = 1;
    const res = await workerCall('resample', { data: sd.data, sw: item.w, sh: item.h, dw: O.cw, dh: O.ch }, [sd.data.buffer]);
    const tmp = document.createElement('canvas');
    tmp.width = O.cw;
    tmp.height = O.ch;
    tmp.getContext('2d', { colorSpace }).putImageData(new ImageData(res.data, O.cw, O.ch, { colorSpace }), 0, 0);
    ctx.drawImage(tmp, O.x, O.y);
  }
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png');
  });
  canvas.width = 1;
  canvas.height = 1;
  return { blob, ext: 'png', width: O.W, height: O.H };
}

// How a photo will be saved: the lossless JPEG path needs no canvas, so the
// browser's canvas size limit applies only to the pixel path.
export function photoPlan(item, ratio, mode) {
  const L = layout(item.w, item.h, ratioValue(ratio), item.pos);
  const j = item.jpeg;
  const space = j?.iccSpace;
  const lossless = mode === 'orig' && !!j
    && (space === 'none' || space === 'srgb' || (space === 'p3' && p3Supported));
  return { L, lossless, O: lossless ? { ...L, k: 1 } : outputLayout(L, mode) };
}

export async function exportPhoto(item, ratio, spec, mode) {
  const plan = photoPlan(item, ratio, mode);
  if (plan.lossless) {
    try {
      return await lossless(item, spec, plan.L);
    } catch (e) {
      console.warn('lossless margin failed, saving pixels instead:', e);
    }
  }
  return pixels(item, spec, plan.L, outputLayout(plan.L, mode));
}
