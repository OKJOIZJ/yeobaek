// Preview screen: the post as it will appear (feed post, profile grid tile,
// or story), the output size, and share/save. Files are made as soon as the
// screen opens, so the share button works within the tap that presses it.
import { attachSwipe, createCarousel } from './carousel.js';
import { exportPhoto, photoPlan } from './export/photo.js';
import { exportVideo } from './export/video.js';
import { zip } from './export/zip.js';
import { FrameView } from './frame.js';
import { layout, outputLayout, ratioById, ratioValue } from './geometry.js';
import { icons } from './icons.js';
import { savePrefs, specOf, state } from './state.js';
import { setProgress, toast } from './ui.js';

const canShareFiles = (() => {
  try {
    return !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], 'a.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
})();

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export function createPreview(root, hooks) {
  root.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="back" aria-label="뒤로">${icons.back}</button>
      <div class="seg views" role="tablist"></div>
      <span class="bar-slot" aria-hidden="true"></span>
    </header>
    <div class="pv-body"></div>
    <footer class="pv-foot">
      <div class="pv-out">
        <div class="seg outs" role="radiogroup" aria-label="크기">
          <button role="radio" data-out="ig"><span>1080</span></button>
          <button role="radio" data-out="orig"><span>원본</span></button>
        </div>
        <span class="out-size"></span>
      </div>
      <div class="pv-actions">
        ${canShareFiles ? `<button class="icon-btn save" data-act="save" aria-label="저장">${icons.download}</button>` : ''}
        <button class="primary go" data-act="go"><span class="go-label">${canShareFiles ? '공유' : '저장'}</span></button>
      </div>
    </footer>`;
  const $ = (s) => root.querySelector(s);
  const body = $('.pv-body');
  const viewsEl = $('.views');
  const outsEl = $('.outs');
  const sizeEl = $('.out-size');
  const go = $('.go');

  let view = 'feed';
  let frames = [];
  let carousel = null;
  let job = 0;
  let abort = null;
  let results = null;
  let shown = 0;

  const isStory = () => ratioById(state.ratioId).story;

  function renderTabs() {
    const tabs = isStory() ? [['story', icons.story, '스토리']] : [['feed', icons.feed, '피드'], ['grid', icons.grid, '프로필']];
    if (!tabs.some(([id]) => id === view)) view = tabs[0][0];
    viewsEl.replaceChildren(...tabs.map(([id, icon, label]) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === view));
      b.setAttribute('aria-label', label);
      b.dataset.view = id;
      b.innerHTML = icon;
      return b;
    }));
    viewsEl.hidden = tabs.length < 2;
  }

  function clearFrames() {
    for (const f of frames) f.destroy();
    frames = [];
    carousel = null;
  }

  function renderBody() {
    clearFrames();
    const ratio = ratioById(state.ratioId);
    const items = state.items;
    if (view === 'grid') {
      const grid = document.createElement('div');
      grid.className = 'pgrid';
      for (let i = 0; i < 9; i++) {
        const tile = document.createElement('div');
        tile.className = 'ptile';
        grid.append(tile);
      }
      body.replaceChildren(grid);
      const tile = grid.firstChild;
      tile.classList.add('mine');
      const f = new FrameView(items[0]);
      frames.push(f);
      tile.append(f.el);
      if (items.length > 1) tile.insertAdjacentHTML('beforeend', `<span class="ptile-badge">${icons.carousel}</span>`);
      f.render(ratio, { w: tile.clientWidth, h: tile.clientHeight }, 'cover');
      f.setActive(true);
      shown = 0;
      renderSize();
      return;
    }
    const wrap = document.createElement('article');
    wrap.className = view === 'story' ? 'story' : 'post';
    if (view === 'story') {
      wrap.innerHTML = `
        <div class="story-media"><div class="track"></div></div>
        <div class="story-top"><div class="story-bars">${items.map(() => '<i></i>').join('')}</div>
          <div class="story-who"><span class="avatar"></span><span class="ph ph-name"></span></div></div>
        <div class="story-reply"></div>`;
    } else {
      wrap.innerHTML = `
        <div class="post-head"><span class="avatar"></span><span class="ph ph-name"></span><span class="post-more">${icons.more}</span></div>
        <div class="post-media"><div class="track"></div>${items.length > 1 ? '<span class="post-count"></span>' : ''}</div>
        <div class="post-actions">
          <span class="pa">${icons.heart}</span><span class="pa">${icons.comment}</span><span class="pa">${icons.send}</span>
          <span class="post-dots">${items.length > 1 ? items.map(() => '<i></i>').join('') : ''}</span>
          <span class="pa">${icons.bookmark}</span>
        </div>
        <div class="post-caption"><span class="ph"></span><span class="ph short"></span></div>`;
    }
    body.replaceChildren(wrap);
    const media = wrap.querySelector('.post-media, .story-media');
    const track = media.querySelector('.track');
    for (const it of items) {
      const f = new FrameView(it);
      const slide = document.createElement('div');
      slide.className = 'slide';
      slide.append(f.el);
      track.append(slide);
      frames.push(f);
    }
    const w = media.clientWidth;
    const h = view === 'story' ? media.clientHeight : w * 10;
    for (const f of frames) f.render(ratio, { w, h });
    if (view === 'feed') media.style.height = frames[0].el.style.height;
    carousel = createCarousel(media, track, (i) => { shown = i; onShown(); });
    carousel.setCount(frames.length);
    carousel.go(Math.min(shown, frames.length - 1), false);
    attachSwipe(media, carousel);
    onShown();
  }

  function onShown() {
    frames.forEach((f, i) => f.setActive(i === shown));
    const count = body.querySelector('.post-count');
    if (count) count.textContent = `${shown + 1}/${frames.length}`;
    body.querySelectorAll('.post-dots i, .story-bars i').forEach((d, i) => d.classList.toggle('on', i === shown));
    renderSize();
  }

  function renderOutputs() {
    outsEl.querySelectorAll('[data-out]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.out === state.output)));
  }

  function renderSize() {
    const item = state.items[shown];
    if (!item) return;
    const done = results?.[shown];
    let w;
    let h;
    if (done) {
      ({ width: w, height: h } = done);
    } else if (item.kind === 'video') {
      const L = layout(item.w, item.h, ratioValue(ratioById(state.ratioId)), item.pos);
      ({ W: w, H: h } = outputLayout(L, state.output, { even: true }));
    } else {
      ({ W: w, H: h } = photoPlan(item, ratioById(state.ratioId), state.output).O);
    }
    sizeEl.textContent = `${w} × ${h}`;
  }

  async function makeFiles() {
    const my = ++job;
    abort?.abort();
    abort = new AbortController();
    results = null;
    go.disabled = true;
    setProgress(go, 0);
    const items = [...state.items];
    const n = items.length;
    const ratio = ratioById(state.ratioId);
    const out = [];
    for (let i = 0; i < n; i++) {
      const it = items[i];
      const spec = specOf(it);
      const key = JSON.stringify([state.ratioId, it.pos, spec, state.output]);
      let res = it.exports.get(key);
      if (!res) {
        try {
          res = it.kind === 'video'
            ? await exportVideo(it, ratio, spec, state.output, {
              signal: abort.signal,
              onProgress: (p) => { if (my === job) setProgress(go, (i + p) / n); },
            })
            : await exportPhoto(it, ratio, spec, state.output);
        } catch (e) {
          if (my !== job) return;
          console.error(e);
          toast(`${i + 1}번째 파일을 만들지 못했습니다`);
          res = null;
        }
        if (my !== job) return;
        if (res) {
          it.exports.clear();
          it.exports.set(key, res);
        }
      }
      out.push(res);
      setProgress(go, (i + 1) / n);
    }
    // Unique names: two picks can share a camera file name.
    const seen = new Map();
    results = out.map((r, i) => {
      if (!r) return null;
      const base = `${items[i].name}-yb`;
      const k = seen.get(base) || 0;
      seen.set(base, k + 1);
      return { ...r, name: k ? `${base}-${k + 1}.${r.ext}` : `${base}.${r.ext}` };
    });
    setProgress(go, null);
    go.disabled = !results.some(Boolean);
    renderSize();
  }

  async function download() {
    const files = results.filter(Boolean);
    if (files.length === 1) saveBlob(files[0].blob, files[0].name);
    else saveBlob(await zip(files), `yeobaek-${new Date().toISOString().slice(0, 10)}.zip`);
  }

  async function share() {
    const files = results.filter(Boolean).map((r) => new File([r.blob], r.name, { type: r.blob.type }));
    try {
      await navigator.share({ files });
    } catch (e) {
      if (e.name !== 'AbortError') download();
    }
  }

  root.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.act === 'back') hooks.onBack();
    if (t.dataset.view && t.dataset.view !== view) {
      view = t.dataset.view;
      renderTabs();
      renderBody();
    }
    if (t.dataset.out && t.dataset.out !== state.output) {
      state.output = t.dataset.out;
      savePrefs();
      renderOutputs();
      renderSize();
      makeFiles();
    }
    if (t.dataset.act === 'go' && results) { if (canShareFiles) share(); else download(); }
    if (t.dataset.act === 'save' && results) download();
  });

  return {
    show(on) {
      if (on) {
        shown = Math.min(state.index, state.items.length - 1);
        renderTabs();
        renderOutputs();
        renderBody();
        makeFiles();
      } else {
        job++;
        abort?.abort();
        clearFrames();
        body.replaceChildren();
      }
    },
  };
}
