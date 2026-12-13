// Turning picked files into items: kind, display size, color space, the
// JPEG header facts the lossless export needs, a strip thumbnail and the
// color analysis for margin suggestions.
import { analyze } from './background.js';
import { iccSpace, inspectJpeg } from './export/jpeg.js';

export const p3Supported = (() => {
  try {
    const ctx = document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' });
    return ctx?.getContextAttributes?.().colorSpace === 'display-p3';
  } catch {
    return false;
  }
})();

const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

async function pngIccSpace(bytes) {
  let p = 8;
  while (p + 8 < bytes.length) {
    const len = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (type === 'iCCP') {
      const body = bytes.subarray(p + 8, p + 8 + len);
      const nul = body.indexOf(0);
      try {
        const stream = new Blob([body.subarray(nul + 2)]).stream().pipeThrough(new DecompressionStream('deflate'));
        return iccSpace(new Uint8Array(await new Response(stream).arrayBuffer()));
      } catch {
        return 'other';
      }
    }
    if (type === 'IDAT' || type === 'IEND') break;
    p += 12 + len;
  }
  return 'none';
}

async function headerOf(file) {
  let head = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
  if (isJpeg(head)) {
    let info = inspectJpeg(head);
    if (!info.ok && file.size > head.length) {
      head = new Uint8Array(await file.arrayBuffer());
      info = inspectJpeg(head);
    }
    return { jpeg: info, space: info.ok ? info.iccSpace : 'none' };
  }
  if (isPng(head)) return { jpeg: null, space: await pngIccSpace(head) };
  if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)) return { jpeg: null, space: 'p3' };
  return { jpeg: null, space: 'none' };
}

const once = (el, ok, bad = 'error') => new Promise((res, rej) => {
  el.addEventListener(ok, res, { once: true });
  el.addEventListener(bad, () => rej(new Error(`${ok} failed`)), { once: true });
});

let seq = 0;

export async function loadItem(file) {
  const video = file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(file.name);
  const url = URL.createObjectURL(file);
  const item = {
    id: ++seq,
    file,
    kind: video ? 'video' : 'image',
    name: file.name.replace(/\.[^.]+$/, '') || 'image',
    url,
    pos: { scale: 1, px: 0.5, py: 0.5 },
    bg: null,
    exports: new Map(),
  };
  try {
    if (video) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.src = url;
      await once(v, 'loadedmetadata');
      item.w = v.videoWidth;
      item.h = v.videoHeight;
      item.duration = v.duration;
      if (!item.w || !item.h) throw new Error('no video size');
      // iOS draws nothing from a video that never played.
      await v.play().catch(() => {});
      v.pause();
      v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
      await once(v, 'seeked').catch(() => {});
      item.el = v;
      item.space = 'srgb';
      item.jpeg = null;
    } else {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      item.el = img;
      item.w = img.naturalWidth;
      item.h = img.naturalHeight;
      const head = await headerOf(file);
      item.jpeg = head.jpeg && head.jpeg.ok ? head.jpeg : null;
      item.space = head.space;
    }
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  // Canvas color space for this item's pixels: P3 stays P3 where the
  // browser can hold it.
  item.colorSpace = item.space === 'p3' && p3Supported ? 'display-p3' : 'srgb';

  const s = 160 / Math.max(item.w, item.h);
  const aw = Math.max(1, Math.round(item.w * s));
  const ah = Math.max(1, Math.round(item.h * s));
  const a = document.createElement('canvas');
  a.width = aw;
  a.height = ah;
  const actx = a.getContext('2d', { willReadFrequently: true });
  actx.drawImage(item.el, 0, 0, aw, ah);
  item.analysis = analyze(actx.getImageData(0, 0, aw, ah));

  const t = document.createElement('canvas');
  t.width = t.height = 128;
  const side = Math.min(item.w, item.h);
  t.getContext('2d').drawImage(item.el, (item.w - side) / 2, (item.h - side) / 2, side, side, 0, 0, 128, 128);
  item.thumbUrl = t.toDataURL('image/jpeg', 0.85);
  return item;
}

export function disposeItem(item) {
  URL.revokeObjectURL(item.url);
  if (item.kind === 'video') item.el.removeAttribute('src');
}

// A drawing callback for the item's picture at its display orientation.
export const drawItem = (item) => (ctx, x, y, w, h) => ctx.drawImage(item.el, x, y, w, h);
