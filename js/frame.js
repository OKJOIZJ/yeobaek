// One composed frame on screen: margin canvas plus the picture (img or
// video) placed by the layout rules. The editor and the preview both show
// items through this, with the same margin renderer the export uses.
import { bgCanvas, bgSize, paintBackground } from './background.js';
import { layout, ratioValue } from './geometry.js';
import { specOf } from './state.js';

// Margin resolution on screen: still pictures, and video (repainted every
// frame while it plays).
const LONG_STILL = 320;
const LONG_LIVE = 160;

export class FrameView {
  constructor(item) {
    this.item = item;
    this.el = document.createElement('div');
    this.el.className = 'frame';
    this.bg = bgCanvas(1, 1);
    this.bg.className = 'frame-bg';
    if (item.kind === 'video') {
      const v = document.createElement('video');
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.preload = 'auto';
      v.src = item.url;
      this.media = v;
    } else {
      const img = new Image();
      img.src = item.url;
      img.alt = '';
      img.draggable = false;
      this.media = img;
    }
    this.media.className = 'frame-media';
    this.el.append(this.bg, this.media);
    this.key = '';
    this.active = false;
    this.loop = 0;
  }

  // Sizes the frame to box (CSS px) for the given ratio: 'contain' fits it
  // inside, 'cover' fills the box (the profile grid crops it).
  render(ratio, box, fit = 'contain') {
    const { item } = this;
    const L = layout(item.w, item.h, ratioValue(ratio), item.pos);
    const s = fit === 'cover' ? Math.max(box.w / L.W, box.h / L.H) : Math.min(box.w / L.W, box.h / L.H);
    this.el.style.width = `${Math.round(L.W * s)}px`;
    this.el.style.height = `${Math.round(L.H * s)}px`;
    const m = this.media.style;
    m.left = `${(L.x / L.W) * 100}%`;
    m.top = `${(L.y / L.H) * 100}%`;
    m.width = `${(L.cw / L.W) * 100}%`;
    m.height = `${(L.ch / L.H) * 100}%`;
    this.L = L;
    this.px = s;
    this.paint();
  }

  get live() {
    return this.item.kind === 'video' && specOf(this.item).kind === 'blur';
  }

  source() {
    const v = this.media;
    if (this.item.kind === 'video' && v.readyState >= 2) return v;
    return this.item.el;
  }

  paint(force = false) {
    const spec = specOf(this.item);
    const { L } = this;
    if (!L) return;
    const long = this.live ? LONG_LIVE : LONG_STILL;
    const geometry = spec.kind === 'edge' ? [L.x, L.y, L.cw, L.ch] : spec.kind === 'blur' ? [L.cw, L.ch] : 0;
    const key = JSON.stringify([spec, L.W, L.H, geometry, long]);
    if (force || key !== this.key) {
      this.key = key;
      const [bw, bh] = bgSize(L.W, L.H, long);
      if (this.bg.width !== bw || this.bg.height !== bh) {
        this.bg.width = bw;
        this.bg.height = bh;
      }
      paintBackground(this.bg, spec, L, (ctx, x, y, w, h) => ctx.drawImage(this.source(), x, y, w, h), this.item.analysis);
    }
    this.syncLoop();
  }

  setActive(on) {
    this.active = on;
    if (this.item.kind === 'video') {
      if (on) this.media.play().catch(() => {});
      else this.media.pause();
    }
    this.syncLoop();
  }

  syncLoop() {
    const want = this.active && this.live;
    if (want && !this.loop) {
      const v = this.media;
      const tick = () => {
        if (!this.loop) return;
        this.paint(true);
        this.loop = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      };
      this.loop = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    } else if (!want && this.loop) {
      const v = this.media;
      if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(this.loop);
      else cancelAnimationFrame(this.loop);
      this.loop = 0;
    }
  }

  destroy() {
    this.active = false;
    this.syncLoop();
    if (this.item.kind === 'video') {
      this.media.pause();
      this.media.removeAttribute('src');
      this.media.load();
    }
    this.el.remove();
  }
}
