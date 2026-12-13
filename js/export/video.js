// Video export with mediabunny (vendor/): every frame is drawn onto a canvas
// with its margin and encoded to H.264; audio packets are copied as they are.
// A margin needs a new frame size, so the video track is always re-encoded.
import { bgCanvas, bgSize, paintBackground } from '../background.js';
import { layout, outputLayout, ratioValue, scaleLayout } from '../geometry.js';

const bitrateFor = (o) => Math.round(Math.min(40e6, Math.max(8e6, o.W * o.H * 30 * 0.12)));

export async function exportVideo(item, ratio, spec, mode, { onProgress, signal } = {}) {
  const mb = await import('../../vendor/mediabunny.min.mjs');
  const L = layout(item.w, item.h, ratioValue(ratio), item.pos);
  let O = outputLayout(L, mode, { even: true });
  // Hardware encoders cap the frame size; step down until one accepts it.
  for (let i = 0; i < 10; i++) {
    const ok = await mb.canEncodeVideo('avc', { width: O.W, height: O.H, bitrate: bitrateFor(O) }).catch(() => false);
    if (ok) break;
    if (i === 9) throw new Error('이 브라우저에서 영상을 인코딩할 수 없음');
    O = scaleLayout(L, O.k * 0.8, true);
  }

  const input = new mb.Input({ source: new mb.BlobSource(item.file), formats: mb.ALL_FORMATS });
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new mb.BufferTarget(),
  });
  const canvas = document.createElement('canvas');
  canvas.width = O.W;
  canvas.height = O.H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const [bw, bh] = bgSize(O.W, O.H, 360);
  const bg = bgCanvas(bw, bh);
  const live = spec.kind === 'blur';
  if (!live) paintBackground(bg, spec, L, null, item.analysis);

  const conversion = await mb.Conversion.init({
    input,
    output,
    video: {
      codec: 'avc',
      bitrate: bitrateFor(O),
      forceTranscode: true,
      processedWidth: O.W,
      processedHeight: O.H,
      process: (sample) => {
        if (live) paintBackground(bg, spec, L, (c, x, y, w, h) => sample.draw(c, x, y, w, h), item.analysis);
        ctx.drawImage(bg, 0, 0, O.W, O.H);
        sample.draw(ctx, O.x, O.y, O.cw, O.ch);
        return canvas;
      },
    },
  });
  if (!conversion.isValid) {
    throw new Error(conversion.discardedTracks.map((t) => t.reason).join(', ') || 'conversion is not valid');
  }
  if (onProgress) conversion.onProgress = (p) => onProgress(p);
  const abort = () => { conversion.cancel(); };
  signal?.addEventListener('abort', abort);
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', abort);
  }
  return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), ext: 'mp4', width: O.W, height: O.H };
}
