// Small shared pieces: toast and action sheet.
let toastEl = null;
let toastTimer = 0;

export function toast(message) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    document.body.append(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

// actions: [{ label, danger?, value }]; resolves with the chosen value, or
// null when dismissed.
export function sheet(actions) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sheet-back';
    const panel = document.createElement('div');
    panel.className = 'sheet';
    panel.setAttribute('role', 'dialog');
    const group = document.createElement('div');
    group.className = 'sheet-group';
    for (const a of actions) {
      const b = document.createElement('button');
      b.className = `sheet-btn${a.danger ? ' danger' : ''}`;
      b.innerHTML = `<span>${a.label}</span>`;
      b.addEventListener('click', () => close(a.value));
      group.append(b);
    }
    const cancel = document.createElement('button');
    cancel.className = 'sheet-btn sheet-cancel';
    cancel.innerHTML = '<span>취소</span>';
    cancel.addEventListener('click', () => close(null));
    panel.append(group, cancel);
    back.addEventListener('click', (e) => { if (e.target === back) close(null); });
    back.append(panel);
    document.body.append(back);
    requestAnimationFrame(() => back.classList.add('show'));
    function close(v) {
      back.classList.remove('show');
      setTimeout(() => back.remove(), 220);
      resolve(v);
    }
  });
}

// Fills a button's progress layer (0..1) or clears it (null).
export function setProgress(button, p) {
  button.classList.toggle('busy', p !== null);
  button.style.setProperty('--p', String(p ?? 1));
}
