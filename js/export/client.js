// Main-thread side of the export worker.
let worker = null;
let seq = 0;
const pending = new Map();

function start() {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    if (e.data.error) {
      job.reject(new Error(e.data.error));
    } else {
      job.resolve(e.data.result);
    }
  };
  w.onerror = (e) => {
    for (const job of pending.values()) job.reject(new Error(e.message || 'worker failed'));
    pending.clear();
    worker = null;
  };
  return w;
}

export function workerCall(type, payload, transfer = []) {
  worker ||= start();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, payload }, transfer);
  });
}
