// Thumbnail strip under the stage: tap opens an item; hold and drag moves it
// (the others make room); dragging onto the trash removes it; + adds files.
import { icons } from './icons.js';

const HOLD_MS = 260;

export function createStrip(el, trash, { onSelect, onMove, onRemove, onAdd }) {
  const add = document.createElement('button');
  add.className = 'thumb thumb-add';
  add.setAttribute('aria-label', '추가');
  add.innerHTML = icons.plus;
  add.addEventListener('click', onAdd);

  let drag = null;

  function render(items, index) {
    const thumbs = items.map((it, i) => {
      const b = document.createElement('button');
      b.className = 'thumb';
      b.dataset.i = String(i);
      b.setAttribute('aria-label', String(i + 1));
      const img = new Image();
      img.src = it.thumbUrl;
      img.alt = '';
      img.draggable = false;
      b.append(img);
      if (it.kind === 'video') b.insertAdjacentHTML('beforeend', `<span class="thumb-badge">${icons.play}</span>`);
      return b;
    });
    el.replaceChildren(...thumbs, add);
    select(index);
  }

  function select(index) {
    el.querySelectorAll('.thumb[data-i]').forEach((b) => {
      const on = Number(b.dataset.i) === index;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    const cur = el.querySelector('.thumb.on');
    if (cur) {
      const r = cur.getBoundingClientRect();
      const s = el.getBoundingClientRect();
      if (r.left < s.left || r.right > s.right) cur.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }

  const thumbsOf = () => [...el.querySelectorAll('.thumb[data-i]')];

  function lift() {
    const list = thumbsOf();
    const a = list[0].getBoundingClientRect();
    const b = list[1]?.getBoundingClientRect();
    drag.slot = b ? b.left - a.left : a.width + 8;
    drag.count = list.length;
    drag.lifted = true;
    drag.scroll0 = el.scrollLeft;
    drag.el.classList.add('lifted');
    el.classList.add('dragging');
    trash.hidden = false;
    requestAnimationFrame(() => trash.classList.add('show'));
    try { el.setPointerCapture(drag.id); } catch { /* pointer already gone */ }
  }

  function follow(x, y) {
    const dx = x - drag.x0 + (el.scrollLeft - drag.scroll0);
    const dy = y - drag.y0;
    drag.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.08)`;
    const to = Math.max(0, Math.min(drag.count - 1, drag.i + Math.round(dx / drag.slot)));
    drag.to = to;
    thumbsOf().forEach((t, j) => {
      if (j === drag.i) return;
      let shift = 0;
      if (j > drag.i && j <= to) shift = -drag.slot;
      if (j < drag.i && j >= to) shift = drag.slot;
      t.style.transform = shift ? `translateX(${shift}px)` : '';
    });
    const r = trash.getBoundingClientRect();
    const hot = x > r.left - 16 && x < r.right + 16 && y > r.top - 16 && y < r.bottom + 16;
    drag.overTrash = hot;
    trash.classList.toggle('hot', hot);
    // Scroll the strip when the finger nears its ends.
    const s = el.getBoundingClientRect();
    if (x < s.left + 28) el.scrollLeft -= 6;
    else if (x > s.right - 28) el.scrollLeft += 6;
  }

  function drop() {
    const { i, to, overTrash } = drag;
    thumbsOf().forEach((t) => { t.style.transform = ''; });
    drag.el.classList.remove('lifted');
    el.classList.remove('dragging');
    trash.classList.remove('show', 'hot');
    setTimeout(() => { if (!trash.classList.contains('show')) trash.hidden = true; }, 200);
    if (overTrash) onRemove(i);
    else if (to !== undefined && to !== i) onMove(i, to);
  }

  el.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.thumb[data-i]');
    if (!t || e.button > 0) return;
    drag = { i: Number(t.dataset.i), el: t, x0: e.clientX, y0: e.clientY, id: e.pointerId, lifted: false, mouse: e.pointerType === 'mouse' };
    if (!drag.mouse) drag.timer = setTimeout(() => { if (drag) lift(); }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.lifted) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) {
        if (drag.mouse) lift();
        else { clearTimeout(drag.timer); drag = null; return; }
      } else return;
    }
    follow(e.clientX, e.clientY);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    clearTimeout(drag.timer);
    if (drag.lifted) drop();
    else if (e.type === 'pointerup') onSelect(drag.i);
    drag = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // A held thumb must not scroll the strip or the page.
  el.addEventListener('touchmove', (e) => { if (drag?.lifted) e.preventDefault(); }, { passive: false });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (e.target.closest('.thumb[data-i]')) e.preventDefault(); });

  return { render, select };
}
