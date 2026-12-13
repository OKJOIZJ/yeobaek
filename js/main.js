// Screens and file intake: start -> editor -> preview.
import { edgesCalm } from './background.js';
import { createEditor } from './editor.js';
import { CAROUSEL_MAX, layout, ratioById, ratioValue, suggestRatio } from './geometry.js';
import { disposeItem, loadItem } from './media.js';
import { createPreview } from './preview.js';
import { state } from './state.js';
import { setProgress, sheet, toast } from './ui.js';

const screens = {
  start: document.getElementById('start'),
  editor: document.getElementById('editor'),
  preview: document.getElementById('preview'),
};
const picker = document.getElementById('picker');
const pickButton = document.getElementById('pick');
let currentScreen = 'start';
let loading = false;

const editor = createEditor(screens.editor, {
  onClose: () => confirmDiscard(),
  onNext: () => go('preview'),
  onAdd: () => picker.click(),
  onRemove: (i) => removeItem(i),
});
const preview = createPreview(screens.preview, {
  onBack: () => history.back(),
});

function show(name) {
  if (name === currentScreen) return;
  if (currentScreen === 'editor') editor.show(false);
  if (currentScreen === 'preview') preview.show(false);
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  currentScreen = name;
  if (name === 'editor') editor.show(true);
  if (name === 'preview') preview.show(true);
}

// Each screen is a history entry, so the system back gesture steps back
// inside the app instead of leaving it.
function go(name) {
  history.pushState({ screen: name }, '');
  show(name);
}

window.addEventListener('popstate', (e) => {
  const target = e.state?.screen || 'start';
  if (target === 'start' && state.items.length) {
    history.pushState({ screen: 'editor' }, '');
    show('editor');
    confirmDiscard();
    return;
  }
  show(target);
});

async function confirmDiscard() {
  const choice = await sheet([{ label: '모두 지우기', danger: true, value: 'discard' }]);
  if (choice !== 'discard') return;
  for (const it of state.items) disposeItem(it);
  state.items = [];
  state.index = 0;
  editor.sync();
  history.replaceState({ screen: 'start' }, '');
  show('start');
}

function removeItem(i) {
  const [gone] = state.items.splice(i, 1);
  disposeItem(gone);
  if (state.index >= state.items.length) state.index = state.items.length - 1;
  if (!state.items.length) {
    state.index = 0;
    editor.sync();
    history.replaceState({ screen: 'start' }, '');
    show('start');
    return;
  }
  editor.sync();
}

async function addFiles(fileList) {
  if (loading) return;
  const room = CAROUSEL_MAX - state.items.length;
  const files = [...fileList].filter((f) => /^(image|video)\//.test(f.type) || /\.(heic|heif|mov|mp4|m4v)$/i.test(f.name));
  if (!files.length) return;
  if (room <= 0) { toast(`${CAROUSEL_MAX}개까지 넣을 수 있습니다`); return; }
  const take = files.slice(0, room);
  const first = state.items.length === 0;
  loading = true;
  const bar = first ? pickButton : null;
  if (bar) setProgress(bar, 0);
  let failed = 0;
  const added = [];
  for (let i = 0; i < take.length; i++) {
    try {
      added.push(await loadItem(take[i]));
    } catch (e) {
      console.warn(take[i].name, e);
      failed++;
    }
    if (bar) setProgress(bar, (i + 1) / take.length);
  }
  loading = false;
  if (bar) setProgress(bar, null);
  if (files.length > room) toast(`${CAROUSEL_MAX}개까지 넣을 수 있습니다`);
  else if (failed) toast(`열 수 없는 파일 ${failed}개`);
  if (!added.length) return;
  state.items.push(...added);
  if (first) {
    state.ratioId = suggestRatio(state.items.map((it) => ({ w: it.w, h: it.h })));
    // The margin applies to every item, so it starts as the edge continuation
    // only when that fits every picture; blur fits any picture.
    const R = ratioValue(ratioById(state.ratioId));
    const allCalm = state.items.every((it) => edgesCalm(it.analysis, layout(it.w, it.h, R)));
    state.bg = allCalm ? { kind: 'edge' } : { kind: 'blur', ...state.lastBlur };
    state.index = 0;
    editor.sync();
    go('editor');
  } else {
    state.index = state.items.length - added.length;
    editor.sync();
  }
}

pickButton.addEventListener('click', () => { if (!loading) picker.click(); });
picker.addEventListener('change', () => {
  const files = [...picker.files];
  picker.value = '';
  addFiles(files);
});

// Computer: drop files anywhere, or paste them.
document.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) {
    e.preventDefault();
    document.body.classList.add('dropping');
  }
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  if (currentScreen !== 'preview') addFiles(e.dataTransfer.files);
});
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length && currentScreen !== 'preview') addFiles(files);
});

history.replaceState({ screen: 'start' }, '');

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
