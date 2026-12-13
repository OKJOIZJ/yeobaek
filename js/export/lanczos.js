// Lanczos-3 resampling of RGBA pixels, separable (rows, then columns).
// Used for the 1080 output, where the picture is scaled down once by this
// filter instead of by Instagram.

const lanczos = (x) => {
  if (x === 0) return 1;
  if (x <= -3 || x >= 3) return 0;
  const px = Math.PI * x;
  return (3 * Math.sin(px) * Math.sin(px / 3)) / (px * px);
};

function weights(srcLen, dstLen) {
  const scale = srcLen / dstLen;
  const support = 3 * Math.max(scale, 1);
  const stretch = Math.max(scale, 1);
  const starts = new Int32Array(dstLen);
  const counts = new Int32Array(dstLen);
  const taps = Math.ceil(support * 2) + 2;
  const w = new Float32Array(dstLen * taps);
  for (let i = 0; i < dstLen; i++) {
    const center = (i + 0.5) * scale - 0.5;
    const first = Math.max(0, Math.floor(center - support) + 1);
    const last = Math.min(srcLen - 1, Math.floor(center + support));
    let sum = 0;
    let n = 0;
    for (let j = first; j <= last; j++) {
      const v = lanczos((j - center) / stretch);
      w[i * taps + n] = v;
      sum += v;
      n++;
    }
    for (let k = 0; k < n; k++) w[i * taps + k] /= sum || 1;
    starts[i] = first;
    counts[i] = n;
  }
  return { starts, counts, w, taps };
}

export function resample(src, sw, sh, dw, dh) {
  let opaque = true;
  for (let i = 3; i < src.length; i += 4) if (src[i] !== 255) { opaque = false; break; }
  const s = opaque ? src : new Float32Array(src.length);
  if (!opaque) {
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3] / 255;
      s[i] = src[i] * a; s[i + 1] = src[i + 1] * a; s[i + 2] = src[i + 2] * a; s[i + 3] = src[i + 3];
    }
  }
  const hx = weights(sw, dw);
  const mid = new Float32Array(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4;
    for (let x = 0; x < dw; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      const base = x * hx.taps;
      let p = row + hx.starts[x] * 4;
      for (let k = 0; k < hx.counts[x]; k++, p += 4) {
        const wt = hx.w[base + k];
        r += s[p] * wt; g += s[p + 1] * wt; b += s[p + 2] * wt; a += s[p + 3] * wt;
      }
      const o = (y * dw + x) * 4;
      mid[o] = r; mid[o + 1] = g; mid[o + 2] = b; mid[o + 3] = a;
    }
  }
  const vy = weights(sh, dh);
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const base = y * vy.taps;
    for (let x = 0; x < dw; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      let p = (vy.starts[y] * dw + x) * 4;
      for (let k = 0; k < vy.counts[y]; k++, p += dw * 4) {
        const wt = vy.w[base + k];
        r += mid[p] * wt; g += mid[p + 1] * wt; b += mid[p + 2] * wt; a += mid[p + 3] * wt;
      }
      const o = (y * dw + x) * 4;
      if (opaque) {
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
      } else {
        const k = a > 0 ? 255 / a : 0;
        out[o] = r * k; out[o + 1] = g * k; out[o + 2] = b * k; out[o + 3] = a;
      }
    }
  }
  return out;
}
