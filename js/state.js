// App state and saved preferences.
import { BLUR_DEFAULT } from './background.js';

const PREFS_KEY = 'yeobaek:prefs';
const prefs = (() => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
})();

const blur = {
  amount: Number.isFinite(prefs.blur?.amount) ? prefs.blur.amount : BLUR_DEFAULT.amount,
  dim: Number.isFinite(prefs.blur?.dim) ? prefs.blur.dim : BLUR_DEFAULT.dim,
};

export const state = {
  items: [],
  index: 0,
  ratioId: '4:5',
  // Margin for every item while linked; an unlinked item may carry its own.
  bg: { kind: 'blur', ...blur },
  linked: true,
  // Last blur strength and light, reused when blur is picked again.
  lastBlur: blur,
  output: prefs.output === 'orig' ? 'orig' : 'ig',
};

export function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ blur: state.lastBlur, output: state.output }));
  } catch { /* storage unavailable */ }
}

export const specOf = (item) => (state.linked || !item.bg ? state.bg : item.bg);

export function setSpec(spec, item) {
  if (state.linked) {
    state.bg = spec;
    for (const it of state.items) it.bg = null;
  } else {
    item.bg = spec;
  }
  if (spec.kind === 'blur') {
    state.lastBlur = { amount: spec.amount, dim: spec.dim };
    savePrefs();
  }
}
