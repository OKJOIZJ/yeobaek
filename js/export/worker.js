// Export worker: the lossless JPEG margin and Lanczos resampling, off the
// main thread so the screen keeps responding.
import { padJpeg } from './jpeg.js';
import { resample } from './lanczos.js';

self.onmessage = (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === 'pad') {
      const r = padJpeg(new Uint8Array(payload.bytes), payload);
      const bytes = r.bytes.slice();
      self.postMessage({ id, result: { bytes, x: r.x, y: r.y } }, [bytes.buffer]);
    } else if (type === 'resample') {
      const { data, sw, sh, dw, dh } = payload;
      const out = resample(data, sw, sh, dw, dh);
      self.postMessage({ id, result: { data: out } }, [out.buffer]);
    } else {
      throw new Error(`unknown job ${type}`);
    }
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
