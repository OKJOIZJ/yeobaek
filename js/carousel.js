// Horizontal paging of slides (editor stage, preview post). The caller feeds
// drag offsets from its own gesture handling; this keeps index, follows the
// finger, resists past the ends and settles on release.
const SETTLE = 'transform 280ms cubic-bezier(0.2, 0.8, 0.2, 1)';

export function createCarousel(viewport, track, onChange) {
  let index = 0;
  let count = 0;
  let offset = 0;
  const width = () => viewport.clientWidth;
  const apply = (animate) => {
    track.style.transition = animate ? SETTLE : 'none';
    track.style.transform = `translate3d(${-index * width() + offset}px, 0, 0)`;
  };
  const clamp = (i) => Math.max(0, Math.min(count - 1, i));
  return {
    get index() { return index; },
    setCount(n) {
      count = n;
      index = clamp(index);
      apply(false);
    },
    go(i, animate = true) {
      const next = clamp(i);
      const changed = next !== index;
      index = next;
      offset = 0;
      apply(animate);
      if (changed) onChange(index);
    },
    drag(dx) {
      const pastEnd = (index === 0 && dx > 0) || (index === count - 1 && dx < 0);
      offset = pastEnd ? dx * 0.3 : dx;
      apply(false);
    },
    release(dx, velocity) {
      const w = width();
      let next = index;
      if (dx < -w * 0.18 || velocity < -0.45) next++;
      else if (dx > w * 0.18 || velocity > 0.45) next--;
      this.go(next, true);
    },
    relayout() { apply(false); },
  };
}

// One-finger swipe for a carousel that needs nothing else (the preview).
export function attachSwipe(el, carousel) {
  let start = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId, axis: null };
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.axis && Math.hypot(dx, dy) > 6) {
      start.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (start.axis === 'x') el.setPointerCapture(e.pointerId);
    }
    if (start.axis === 'x') carousel.drag(dx);
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (start.axis === 'x') {
      const dx = e.clientX - start.x;
      carousel.release(dx, dx / Math.max(1, e.timeStamp - start.t));
    }
    start = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
