// Margin backgrounds: analysis of a picture, the suggested list, and the one
// renderer that both the editor and the export use, so the saved file shows
// exactly what the editor showed.
//
// A margin spec is one of
//   { kind: 'blur', amount: 0..1, dim: -1..1 }  the picture itself, blurred
//   { kind: 'edge' }                            each margin continues the
//                                               color of the edge it touches
//   { kind: 'color', rgb: [r, g, b] }           flat color (sRGB)

export const BLUR_DEFAULT = { kind: 'blur', amount: 0.5, dim: 0.12 };
export const WHITE = [255, 255, 255];
export const BLACK = [0, 0, 0];

// ------------------------------------------------------------ color math

const toLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
};

export function rgbToOklab([r, g, b]) {
  const R = toLinear(r);
  const G = toLinear(g);
  const B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
export const sameRgb = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
export const rgbCss = ([r, g, b]) => `rgb(${r} ${g} ${b})`;
export const rgbHex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// -------------------------------------------------------------- analysis

/**
 * Reads a small sRGB thumbnail of the picture (ImageData, about 160 px).
 * edges:   mean color of a strip along each side
 * spread:  how much each strip varies (OKLab distance; < 0.05 is calm)
 * tones:   palette-derived margin colors, most fitting first
 */
export function analyze(img) {
  const { data, width: w, height: h } = img;
  const px = (x, y) => {
    const i = (y * w + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  // The outermost 3% along a side. The median (per OKLab channel) keeps a
  // detail that touches the edge from pulling the color away from what most
  // of the edge shows.
  const strip = (side) => {
    const n = Math.max(1, Math.round((side === 'top' || side === 'bottom' ? h : w) * 0.03));
    const labs = [];
    if (side === 'top' || side === 'bottom') {
      for (let y = 0; y < n; y++) for (let x = 0; x < w; x++) labs.push(rgbToOklab(px(x, side === 'top' ? y : h - 1 - y)));
    } else {
      for (let y = 0; y < h; y++) for (let x = 0; x < n; x++) labs.push(rgbToOklab(px(side === 'left' ? x : w - 1 - x, y)));
    }
    const median = [0, 1, 2].map((c) => {
      const v = labs.map((l) => l[c]).sort((a, b) => a - b);
      return v[v.length >> 1];
    });
    let spread = 0;
    for (const l of labs) spread += dist(l, median) ** 2;
    return { rgb: oklabToRgb(median), spread: Math.sqrt(spread / labs.length) };
  };
  const edges = {};
  const spread = {};
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const s = strip(side);
    edges[side] = s.rgb;
    spread[side] = s.spread;
  }
  return { edges, spread, tones: palette(img) };
}

// k-means in OKLab on a sample of the thumbnail; deterministic seeding.
function palette(img) {
  const { data } = img;
  const pts = [];
  const step = Math.max(1, Math.floor(data.length / 4 / 3000));
  for (let i = 0; i < data.length / 4; i += step) {
    pts.push(rgbToOklab([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]));
  }
  const k = Math.min(5, pts.length);
  const centers = [pts[0]];
  while (centers.length < k) {
    let far = pts[0];
    let farD = -1;
    for (const p of pts) {
      let d = Infinity;
      for (const c of centers) d = Math.min(d, dist(p, c));
      if (d > farD) { farD = d; far = p; }
    }
    centers.push(far);
  }
  const assign = new Int32Array(pts.length);
  for (let it = 0; it < 10; it++) {
    for (let i = 0; i < pts.length; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = dist(pts[i], centers[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      assign[i] = best;
    }
    for (let c = 0; c < k; c++) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < pts.length; i++) {
        if (assign[i] !== c) continue;
        sum[0] += pts[i][0]; sum[1] += pts[i][1]; sum[2] += pts[i][2]; n++;
      }
      if (n) centers[c] = [sum[0] / n, sum[1] / n, sum[2] / n];
    }
  }
  const weight = new Array(k).fill(0);
  for (const a of assign) weight[a]++;
  const clusters = centers.map((c, i) => ({ lab: c, w: weight[i] })).filter((c) => c.w > 0).sort((a, b) => b.w - a.w);

  // Margin tones: a pale tint and a deep tone of the main color, and a muted
  // mid tone of the next distinct color. Chroma is held low so the margin
  // stays behind the picture.
  const chromaOf = (lab) => Math.hypot(lab[1], lab[2]);
  const withLC = (lab, L, cMax) => {
    const c = chromaOf(lab);
    const k2 = c > cMax ? cMax / c : 1;
    return oklabToRgb([L, lab[1] * k2, lab[2] * k2]);
  };
  const main = clusters[0].lab;
  const second = clusters.find((c) => dist(c.lab, main) > 0.12)?.lab;
  const tones = [withLC(main, 0.94, 0.03), withLC(main, 0.3, 0.05)];
  if (second) tones.push(withLC(second, 0.74, 0.06));
  const out = [];
  for (const t of tones) {
    const lab = rgbToOklab(t);
    const nearNeutral = dist(lab, rgbToOklab(WHITE)) < 0.03 || dist(lab, rgbToOklab(BLACK)) < 0.03;
    if (!nearNeutral && out.every((o) => dist(rgbToOklab(o), lab) > 0.05)) out.push(t);
  }
  return out;
}

// Which side pair carries the margin: 'tb' when the picture fills the width.
export const marginAxis = (L) => ((L.W - L.cw) / L.W < (L.H - L.ch) / L.H ? 'tb' : 'lr');

// Whether the edges a margin would continue are calm enough (sky, wall,
// plain background) for a flat continuation to look like part of the picture.
export function edgesCalm(analysis, L) {
  const sides = marginAxis(L) === 'tb' ? ['top', 'bottom'] : ['left', 'right'];
  return Math.max(...sides.map((s) => analysis.spread[s])) < 0.06;
}

// The swatch list for one picture in its current frame, best fit first: the
// edge continuation leads when the edges it would continue are calm.
export function suggestions(analysis, L) {
  const edge = { kind: 'edge' };
  const list = edgesCalm(analysis, L) ? [edge, BLUR_DEFAULT] : [BLUR_DEFAULT, edge];
  for (const rgb of analysis.tones) list.push({ kind: 'color', rgb });
  list.push({ kind: 'color', rgb: WHITE }, { kind: 'color', rgb: BLACK });
  return list;
}

export function sameSpec(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'color') return sameRgb(a.rgb, b.rgb);
  return true;
}

// ------------------------------------------------------------- rendering

// Margin picture size for a frame of W x H at a given long side.
export function bgSize(W, H, long) {
  const s = long / Math.max(W, H);
  return [Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))];
}

// Three box passes approximate a Gaussian; edges clamp, so the border does
// not darken.
function boxBlur(data, w, h, r) {
  if (r < 1) return;
  const tmp = new Float32Array(Math.max(w, h) * 3);
  const pass = (len, count, idx) => {
    for (let n = 0; n < count; n++) {
      for (let i = 0; i < len; i++) {
        const p = idx(n, i);
        tmp[i * 3] = data[p];
        tmp[i * 3 + 1] = data[p + 1];
        tmp[i * 3 + 2] = data[p + 2];
      }
      const span = 2 * r + 1;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let i = -r; i <= r; i++) {
        const j = Math.min(len - 1, Math.max(0, i)) * 3;
        s0 += tmp[j]; s1 += tmp[j + 1]; s2 += tmp[j + 2];
      }
      for (let i = 0; i < len; i++) {
        const p = idx(n, i);
        data[p] = s0 / span;
        data[p + 1] = s1 / span;
        data[p + 2] = s2 / span;
        const add = Math.min(len - 1, i + r + 1) * 3;
        const sub = Math.max(0, i - r) * 3;
        s0 += tmp[add] - tmp[sub];
        s1 += tmp[add + 1] - tmp[sub + 1];
        s2 += tmp[add + 2] - tmp[sub + 2];
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(w, h, (y, x) => (y * w + x) * 4);
    pass(h, w, (x, y) => (y * w + x) * 4);
  }
}

/**
 * Paints the margin for a frame into `canvas` (already sized, any
 * resolution; it is stretched over the whole frame).
 *   L        layout of the frame (W, H, x, y, cw, ch in any one unit)
 *   draw     (ctx, x, y, w, h) => void, draws the picture; used by 'blur'
 *   analysis result of analyze() for the picture; used by 'edge'
 */
export function paintBackground(canvas, spec, L, draw, analysis) {
  const ctx = canvas.getContext('2d', canvas.__opts);
  const bw = canvas.width;
  const bh = canvas.height;
  if (spec.kind === 'color') {
    ctx.fillStyle = rgbCss(spec.rgb);
    ctx.fillRect(0, 0, bw, bh);
    return;
  }
  if (spec.kind === 'edge') {
    const sx = bw / L.W;
    const sy = bh / L.H;
    if (marginAxis(L) === 'tb') {
      const split = Math.round((L.y + L.ch / 2) * sy);
      ctx.fillStyle = rgbCss(analysis.edges.top);
      ctx.fillRect(0, 0, bw, split);
      ctx.fillStyle = rgbCss(analysis.edges.bottom);
      ctx.fillRect(0, split, bw, bh - split);
    } else {
      const split = Math.round((L.x + L.cw / 2) * sx);
      ctx.fillStyle = rgbCss(analysis.edges.left);
      ctx.fillRect(0, 0, split, bh);
      ctx.fillStyle = rgbCss(analysis.edges.right);
      ctx.fillRect(split, 0, bw - split, bh);
    }
    return;
  }
  // Blur: the picture covers the whole frame, then is blurred and dimmed.
  const cover = Math.max(bw / L.cw, bh / L.ch);
  const dw = L.cw * cover;
  const dh = L.ch * cover;
  ctx.imageSmoothingQuality = 'high';
  draw(ctx, (bw - dw) / 2, (bh - dh) / 2, dw, dh);
  const colorSpace = canvas.__opts?.colorSpace;
  const img = colorSpace
    ? ctx.getImageData(0, 0, bw, bh, { colorSpace })
    : ctx.getImageData(0, 0, bw, bh);
  const radius = Math.round((0.012 + 0.07 * spec.amount) * Math.max(bw, bh));
  boxBlur(img.data, bw, bh, Math.max(1, Math.round(radius / 1.7)));
  const d = img.data;
  const dim = spec.dim || 0;
  if (dim > 0) {
    const f = 1 - 0.65 * dim;
    for (let i = 0; i < d.length; i += 4) { d[i] *= f; d[i + 1] *= f; d[i + 2] *= f; }
  } else if (dim < 0) {
    const f = 0.65 * -dim;
    for (let i = 0; i < d.length; i += 4) {
      d[i] += (255 - d[i]) * f;
      d[i + 1] += (255 - d[i + 1]) * f;
      d[i + 2] += (255 - d[i + 2]) * f;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// A canvas for margin pictures in the given color space ('srgb' or
// 'display-p3'); the options are kept so every getContext call matches.
export function bgCanvas(w, h, colorSpace = 'srgb') {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.__opts = { colorSpace, willReadFrequently: true };
  return c;
}
