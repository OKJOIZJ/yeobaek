// Ratios, placement and output sizes. Every rule about where a picture sits
// in its frame and how large the output is lives here.

// Instagram keeps feed photos 320–1080 px wide at their own size, scales
// wider ones down to 1080 px, and shows ratios from 1.91:1 to 3:4 uncropped
// [S1]. A post holds up to 20 items, all in the ratio chosen for it [S2].
export const IG_WIDTH = 1080;
export const CAROUSEL_MAX = 20;

// Tall to wide. 9:16 is the story and reels frame; the rest are feed ratios.
export const RATIOS = [
  { id: '9:16', w: 9, h: 16, story: true },
  { id: '3:4', w: 3, h: 4 },
  { id: '4:5', w: 4, h: 5 },
  { id: '1:1', w: 1, h: 1 },
  { id: '4:3', w: 4, h: 3 },
  { id: '16:9', w: 16, h: 9 },
  { id: '1.91:1', w: 1.91, h: 1 },
];

export const ratioById = (id) => RATIOS.find((r) => r.id === id) || RATIOS[2];
export const ratioValue = (r) => r.w / r.h;

// Smallest size of the picture relative to its fitted size (pinch limit).
export const SCALE_MIN = 0.4;

/**
 * Places a picture of cw x ch native pixels in a frame of ratio R without
 * resampling it: the frame grows around the picture.
 *   scale  size relative to the fitted size (1 = touches two opposite edges)
 *   px, py position within the free room, 0..1 (0.5 = centered)
 */
export function layout(cw, ch, R, { scale = 1, px = 0.5, py = 0.5 } = {}) {
  let W;
  let H;
  if (cw / ch >= R) {
    W = Math.max(cw, Math.round(cw / scale));
    H = Math.max(ch, Math.round(W / R));
  } else {
    H = Math.max(ch, Math.round(ch / scale));
    W = Math.max(cw, Math.round(H * R));
  }
  return { W, H, x: Math.round((W - cw) * px), y: Math.round((H - ch) * py), cw, ch };
}

// The same layout scaled by k (k <= 1), in whole pixels; `even` for video
// encoders, which need even frame sizes.
export function scaleLayout(L, k, even = false) {
  const r = even ? (v) => Math.max(2, 2 * Math.round(v / 2)) : (v) => Math.max(1, Math.round(v));
  const W = r(L.W * k);
  const H = r(L.H * k);
  const cw = Math.min(W, Math.round(L.cw * k));
  const ch = Math.min(H, Math.round(L.ch * k));
  const x = Math.min(W - cw, Math.round(L.x * k));
  const y = Math.min(H - ch, Math.round(L.y * k));
  return { W, H, x, y, cw, ch, k };
}

// Output modes: 'ig' scales to Instagram's stored width (never up);
// 'orig' keeps the picture's own pixels, within the browser's canvas limit.
export const CANVAS_MAX_PIXELS = 16_777_216; // iOS Safari canvas area limit

export function outputLayout(L, mode, { even = false } = {}) {
  let k = mode === 'ig' ? Math.min(1, IG_WIDTH / L.W) : 1;
  const area = L.W * L.H * k * k;
  if (area > CANVAS_MAX_PIXELS) k *= Math.sqrt(CANVAS_MAX_PIXELS / area);
  return scaleLayout(L, k, even);
}

// Default ratio for a set of pictures: the feed ratio with the least
// margin, squared per item so one picture swimming in margin weighs more
// than several with a thin strip.
export function suggestRatio(sizes) {
  let best = null;
  for (const r of RATIOS) {
    if (r.story) continue;
    const R = ratioValue(r);
    let cost = 0;
    for (const { w, h } of sizes) {
      const a = w / h;
      const fill = Math.min(a / R, R / a);
      cost += (1 - fill) ** 2;
    }
    if (!best || cost < best.cost - 1e-9) best = { id: r.id, cost };
  }
  return best ? best.id : '4:5';
}
