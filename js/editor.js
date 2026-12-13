// Editor screen: the stage (swipe between items, drag to place, pinch to
// shrink), the strip, and the ratio and margin tools.
import { hexRgb, marginAxis, rgbCss, rgbHex, sameSpec, suggestions } from './background.js';
import { createCarousel } from './carousel.js';
import { FrameView } from './frame.js';
import { RATIOS, SCALE_MIN, ratioById } from './geometry.js';
import { icons } from './icons.js';
import { setSpec, specOf, state } from './state.js';
import { createStrip } from './strip.js';

const STAGE_PAD = 16;
const SNAP_PX = 6;

export function createEditor(root, hooks) {
  root.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="close" aria-label="닫기">${icons.close}</button>
      <button class="text-btn" data-act="next"><span>다음</span></button>
    </header>
    <div class="stage">
      <div class="track"></div>
      <div class="guide guide-v"></div>
      <div class="guide guide-h"></div>
      <div class="trash" hidden>${icons.trash}</div>
    </div>
    <div class="dots"></div>
    <div class="strip"></div>
    <div class="tools">
      <div class="tool-row ratios" role="radiogroup" aria-label="비율"></div>
      <div class="tool-row adjust" hidden>
        <span class="adj-icon">${icons.blur}</span>
        <input class="range" type="range" data-k="amount" min="0" max="1" step="0.01" aria-label="흐림">
        <span class="adj-icon">${icons.sun}</span>
        <input class="range" type="range" data-k="light" min="-1" max="1" step="0.01" aria-label="밝기">
        <button class="icon-btn" data-act="adjust-done" aria-label="완료">${icons.check}</button>
      </div>
      <div class="tool-row swatches"></div>
    </div>
    <input class="color-input" type="color" tabindex="-1" aria-hidden="true">
  `;
  const $ = (s) => root.querySelector(s);
  const stage = $('.stage');
  const track = $('.track');
  const dots = $('.dots');
  const ratiosEl = $('.ratios');
  const swatchesEl = $('.swatches');
  const adjustEl = $('.adjust');
  const colorInput = $('.color-input');
  const guideV = $('.guide-v');
  const guideH = $('.guide-h');

  let views = [];
  let visible = false;

  const current = () => state.items[state.index];
  const currentView = () => views[state.index];
  const ratio = () => ratioById(state.ratioId);
  const box = () => ({ w: stage.clientWidth - 2 * STAGE_PAD, h: stage.clientHeight - 2 * STAGE_PAD });

  const carousel = createCarousel(stage, track, (i) => {
    state.index = i;
    strip.select(i);
    renderDots();
    renderSwatches();
    activate();
  });

  const strip = createStrip($('.strip'), $('.trash'), {
    onSelect: (i) => carousel.go(i),
    onMove: (from, to) => {
      const [moved] = state.items.splice(from, 1);
      state.items.splice(to, 0, moved);
      const cur = state.items.indexOf(views[state.index].item);
      state.index = cur;
      sync();
    },
    onRemove: (i) => hooks.onRemove(i),
    onAdd: () => hooks.onAdd(),
  });

  // ------------------------------------------------------------ rendering

  function sync() {
    const byItem = new Map(views.map((v) => [v.item, v]));
    views = state.items.map((it) => byItem.get(it) || new FrameView(it));
    for (const [it, v] of byItem) if (!state.items.includes(it)) v.destroy();
    track.replaceChildren(...views.map((v) => {
      let slide = v.el.parentElement;
      if (!slide || !slide.classList.contains('slide')) {
        slide = document.createElement('div');
        slide.className = 'slide';
        slide.append(v.el);
      }
      return slide;
    }));
    state.index = Math.min(state.index, Math.max(0, views.length - 1));
    carousel.setCount(views.length);
    carousel.go(state.index, false);
    renderFrames();
    renderRatios();
    renderSwatches();
    renderDots();
    strip.render(state.items, state.index);
    activate();
  }

  function renderFrames() {
    const r = ratio();
    const b = box();
    if (b.w <= 0 || b.h <= 0) return;
    for (const v of views) v.render(r, b);
  }

  function renderDots() {
    const n = state.items.length;
    dots.classList.toggle('empty', n < 2);
    if (dots.childElementCount !== n) dots.replaceChildren(...state.items.map(() => document.createElement('i')));
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === state.index));
  }

  function renderRatios() {
    ratiosEl.replaceChildren(...RATIOS.map((r) => {
      const b = document.createElement('button');
      b.className = 'ratio';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(r.id === state.ratioId));
      b.dataset.id = r.id;
      const k = 20 / Math.max(r.w, r.h);
      b.innerHTML = `<span class="ratio-box"><span class="ratio-shape" style="width:${Math.round(r.w * k)}px;height:${Math.round(r.h * k)}px"></span></span><span class="ratio-label">${r.id}</span>`;
      return b;
    }));
  }

  function swatchButton(spec, item, L, selected) {
    const b = document.createElement('button');
    b.className = 'swatch';
    if (selected) b.classList.add('on');
    b.setAttribute('aria-pressed', String(selected));
    const fill = document.createElement('span');
    fill.className = 'sw-fill';
    if (spec.kind === 'blur') {
      b.setAttribute('aria-label', '흐림');
      fill.innerHTML = `<img src="${item.thumbUrl}" alt="" draggable="false">`;
    } else if (spec.kind === 'edge') {
      const e = item.analysis.edges;
      const [a, c] = marginAxis(L) === 'tb' ? [e.top, e.bottom] : [e.left, e.right];
      const dir = marginAxis(L) === 'tb' ? 'to bottom' : 'to right';
      fill.style.background = `linear-gradient(${dir}, ${rgbCss(a)} 50%, ${rgbCss(c)} 50%)`;
      b.setAttribute('aria-label', '가장자리 색');
    } else {
      fill.style.background = rgbCss(spec.rgb);
      b.setAttribute('aria-label', rgbHex(spec.rgb));
    }
    b.append(fill);
    b.__spec = spec;
    return b;
  }

  function renderSwatches() {
    const item = current();
    if (!item) { swatchesEl.replaceChildren(); return; }
    const view = currentView();
    const L = view?.L;
    if (!L) return;
    const spec = specOf(item);
    const list = suggestions(item.analysis, L);
    const link = document.createElement('button');
    link.className = 'icon-btn link';
    link.dataset.act = 'link';
    link.setAttribute('aria-pressed', String(state.linked));
    link.setAttribute('aria-label', state.linked ? '모든 항목에 적용' : '이 항목에만 적용');
    link.innerHTML = state.linked ? icons.link : icons.unlink;
    const buttons = list.map((s) => swatchButton(s, item, L, sameSpec(s, spec)));
    const listed = list.some((s) => sameSpec(s, spec));
    const custom = document.createElement('button');
    custom.className = 'swatch swatch-custom';
    custom.dataset.act = 'custom';
    custom.setAttribute('aria-label', '색 고르기');
    custom.innerHTML = '<span class="sw-fill"></span>';
    if (!listed && spec.kind === 'color') {
      custom.classList.add('on');
      custom.style.setProperty('--custom', rgbCss(spec.rgb));
    }
    const sep = document.createElement('span');
    sep.className = 'sep';
    // Free color first: it is reachable without scrolling on any phone.
    swatchesEl.replaceChildren(link, sep, custom, ...buttons);
  }

  function repaint({ all = true } = {}) {
    if (all) for (const v of views) v.paint();
    else currentView()?.paint();
  }

  function applySpec(spec, opts) {
    setSpec(spec, current());
    repaint(opts);
    renderSwatches();
  }

  function activate() {
    views.forEach((v, i) => v.setActive(visible && i === state.index));
  }

  // --------------------------------------------------------------- tools

  ratiosEl.addEventListener('click', (e) => {
    const b = e.target.closest('.ratio');
    if (!b || b.dataset.id === state.ratioId) return;
    state.ratioId = b.dataset.id;
    for (const it of state.items) it.pos = { ...it.pos, px: 0.5, py: 0.5 };
    [...ratiosEl.children].forEach((c) => c.setAttribute('aria-checked', String(c === b)));
    renderFrames();
    renderSwatches();
  });

  function openAdjust() {
    const spec = specOf(current());
    adjustEl.querySelector('[data-k="amount"]').value = String(spec.amount);
    adjustEl.querySelector('[data-k="light"]').value = String(-spec.dim);
    ratiosEl.hidden = true;
    adjustEl.hidden = false;
  }
  function closeAdjust() {
    adjustEl.hidden = true;
    ratiosEl.hidden = false;
    repaint();
  }

  function pickColor(rgb) {
    colorInput.value = rgbHex(rgb || [255, 255, 255]);
    try { colorInput.showPicker(); } catch { colorInput.click(); }
  }

  swatchesEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const spec = specOf(current());
    if (b.dataset.act === 'link') {
      state.linked = !state.linked;
      if (state.linked) setSpec(spec, current());
      repaint();
      renderSwatches();
      return;
    }
    if (b.dataset.act === 'custom') {
      pickColor(spec.kind === 'color' ? spec.rgb : null);
      return;
    }
    const next = b.__spec;
    if (sameSpec(next, spec)) {
      if (next.kind === 'blur') { if (adjustEl.hidden) openAdjust(); else closeAdjust(); }
      else if (next.kind === 'color') pickColor(next.rgb);
      return;
    }
    if (!adjustEl.hidden) closeAdjust();
    if (next.kind === 'blur') {
      applySpec({ kind: 'blur', ...state.lastBlur });
    } else {
      applySpec(next);
    }
  });

  colorInput.addEventListener('input', () => {
    applySpec({ kind: 'color', rgb: hexRgb(colorInput.value) }, { all: false });
  });
  colorInput.addEventListener('change', () => repaint());

  adjustEl.addEventListener('input', (e) => {
    const spec = specOf(current());
    if (spec.kind !== 'blur') return;
    const k = e.target.dataset.k;
    const v = Number(e.target.value);
    setSpec({ ...spec, ...(k === 'amount' ? { amount: v } : { dim: -v }) }, current());
    repaint({ all: false });
  });
  adjustEl.addEventListener('change', () => repaint());

  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') hooks.onClose();
    if (act === 'next') hooks.onNext();
    if (act === 'adjust-done') closeAdjust();
  });

  // ------------------------------------------------------------ gestures

  const pts = new Map();
  let g = null;
  let lastTap = null;

  const setPos = (pos) => {
    const item = current();
    item.pos = pos;
    currentView().render(ratio(), box());
  };

  function place(pos0, dx, dy) {
    const v = currentView();
    const { L } = v;
    const s = v.px;
    const roomX = L.W - L.cw;
    const roomY = L.H - L.ch;
    let px = roomX > 0 ? pos0.px + dx / (s * roomX) : 0.5;
    let py = roomY > 0 ? pos0.py + dy / (s * roomY) : 0.5;
    px = Math.min(1, Math.max(0, px));
    py = Math.min(1, Math.max(0, py));
    const snapX = roomX > 0 && Math.abs(px - 0.5) * roomX * s < SNAP_PX;
    const snapY = roomY > 0 && Math.abs(py - 0.5) * roomY * s < SNAP_PX;
    if (snapX) px = 0.5;
    if (snapY) py = 0.5;
    guideV.classList.toggle('show', snapX);
    guideH.classList.toggle('show', snapY);
    return { ...pos0, px, py };
  }

  const hideGuides = () => { guideV.classList.remove('show'); guideH.classList.remove('show'); };

  stage.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || !current()) return;
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      g = { mode: 'pending', x0: e.clientX, y0: e.clientY, t: e.timeStamp, pos0: { ...current().pos }, samples: [] };
    } else if (pts.size === 2) {
      if (g?.mode === 'swipe') carousel.go(state.index);
      const [a, b] = [...pts.values()];
      g = {
        mode: 'pinch',
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        pos0: { ...current().pos },
      };
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.mode === 'pinch') {
      if (pts.size < 2) return;
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = Math.min(1, Math.max(SCALE_MIN, g.pos0.scale * (d / g.d0)));
      current().pos = { ...g.pos0, scale };
      currentView().render(ratio(), box());
      setPos(place({ ...g.pos0, scale }, m.x - g.m0.x, m.y - g.m0.y));
      return;
    }
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (g.mode === 'pending' && Math.hypot(dx, dy) > 6) {
      g.mode = Math.abs(dx) > Math.abs(dy) && state.items.length > 1 ? 'swipe' : 'move';
    }
    if (g.mode === 'swipe') {
      carousel.drag(dx);
      g.samples.push({ x: e.clientX, t: e.timeStamp });
      if (g.samples.length > 5) g.samples.shift();
    } else if (g.mode === 'move') {
      setPos(place(g.pos0, dx, dy));
    }
  });

  const endPointer = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (!g) return;
    if (g.mode === 'swipe') {
      const s = g.samples;
      const v = s.length > 1 ? (s[s.length - 1].x - s[0].x) / Math.max(1, s[s.length - 1].t - s[0].t) : 0;
      carousel.release(e.clientX - g.x0, v);
    } else if (g.mode === 'pending' && e.type === 'pointerup') {
      const now = e.timeStamp;
      if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24) {
        setPos({ scale: 1, px: 0.5, py: 0.5 });
        lastTap = null;
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    }
    if (g.mode !== 'pinch' || pts.size === 0) {
      g = null;
      hideGuides();
      renderSwatches();
      if (specOf(current()).kind === 'edge') currentView().paint();
    }
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);

  stage.addEventListener('wheel', (e) => {
    if (!current()) return;
    e.preventDefault();
    const pos = current().pos;
    const scale = Math.min(1, Math.max(SCALE_MIN, pos.scale * Math.exp(-e.deltaY * 0.0015)));
    setPos({ ...pos, scale });
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    if (!visible || e.target.closest?.('input')) return;
    if (e.key === 'ArrowRight') carousel.go(state.index + 1);
    if (e.key === 'ArrowLeft') carousel.go(state.index - 1);
  });

  new ResizeObserver(() => {
    renderFrames();
    carousel.relayout();
  }).observe(stage);

  return {
    sync,
    show(on) {
      visible = on;
      activate();
      if (on) requestAnimationFrame(() => { renderFrames(); carousel.relayout(); renderSwatches(); });
    },
  };
}
