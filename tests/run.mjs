// Tests for the lossless margin engine: `node tests/run.mjs`.
//
// 1. tests/fixtures.py writes JPEGs of every layout the engine reads.
// 2. Each is padded to several ratios with a flat and a varying margin.
// 3. The source's DCT coefficients must reappear unchanged in the output
//    (read back with the engine's own parser), outside the edge blocks the
//    engine reports as rebuilt.
// 4. tests/verify.py decodes every output with libjpeg (Pillow) and checks
//    the decoded source region pixel for pixel and the margin color.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectJpeg, padJpeg, parseJpeg } from '../js/export/jpeg.js';
import { layout } from '../js/geometry.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'out');
const fixDir = join(outDir, 'fixtures');
mkdirSync(fixDir, { recursive: true });

function python() {
  const candidates = [process.env.PYTHON, 'python', join(homedir(), 'AppData', 'Local', 'Python', 'bin', 'python.exe')];
  for (const c of candidates) {
    if (!c) continue;
    const r = spawnSync(c, ['-c', 'import PIL, numpy'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  throw new Error('Python with Pillow and numpy not found (set PYTHON)');
}
const py = python();
const run = (args) => {
  const r = spawnSync(py, ['-X', 'utf8', ...args], { encoding: 'utf8' });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  if (r.status !== 0) process.exit(r.status || 1);
};

run([join(here, 'fixtures.py'), fixDir]);

function marginPicture(kind, w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (kind === 'flat') { data[i] = 214; data[i + 1] = 196; data[i + 2] = 170; }
      else { data[i] = (x * 255) / (w - 1); data[i + 1] = 90; data[i + 2] = (y * 255) / (h - 1); }
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const RATIOS = [[4, 5], [1, 1], [16, 9], [3, 4]];
const cases = [];
let failures = 0;
for (const name of readdirSync(fixDir).filter((f) => f.endsWith('.jpg'))) {
  const bytes = new Uint8Array(readFileSync(join(fixDir, name)));
  const info = inspectJpeg(bytes);
  if (!info.ok) { console.error(`${name}: inspect failed: ${info.reason}`); failures++; continue; }
  const dispW = info.orientation >= 5 ? info.height : info.width;
  const dispH = info.orientation >= 5 ? info.width : info.height;
  for (const [rw, rh] of RATIOS) {
    for (const kind of ['flat', 'ramp']) {
      for (const scale of [1, 0.8]) {
        const L = layout(dispW, dispH, rw / rh, { scale, px: 0.5, py: 0.5 });
        const bg = marginPicture(kind, 40, Math.max(2, Math.round((40 * L.H) / L.W)));
        const t0 = performance.now();
        const res = padJpeg(bytes, { W: L.W, H: L.H, x: L.x, y: L.y, bg });
        const ms = performance.now() - t0;
        const outName = `${name.replace('.jpg', '')}_${rw}x${rh}_${kind}_${scale}.jpg`;
        writeFileSync(join(outDir, outName), res.bytes);

        // Coefficient identity check.
        const a = parseJpeg(bytes, { decode: true });
        const b = parseJpeg(res.bytes, { decode: true });
        let diffBlocks = 0;
        a.frame.components.forEach((ca, ci) => {
          const cb = b.frame.components[ci];
          const ox = (res.stored.x * ca.h) / a.frame.hmax / 8;
          const oy = (res.stored.y * ca.v) / a.frame.vmax / 8;
          for (let j = 0; j < ca.blocksPerColumn; j++) {
            for (let i = 0; i < ca.blocksPerLine; i++) {
              const sa = 64 * (j * ca.blocksPerLineForMcu + i);
              const sb = 64 * ((j + oy) * cb.blocksPerLineForMcu + (i + ox));
              for (let k = 0; k < 64; k++) {
                if (ca.coeffs[sa + k] !== cb.coeffs[sb + k]) { diffBlocks++; break; }
              }
            }
          }
        });
        const ok = diffBlocks <= res.fixedBlocks;
        if (!ok) failures++;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${outName} ${L.W}x${L.H} changed=${diffBlocks} rebuilt=${res.fixedBlocks} ${ms.toFixed(0)}ms`);
        cases.push({
          src: name,
          out: outName,
          stored: res.stored,
          srcW: a.frame.width,
          srcH: a.frame.height,
          mcuW: 8 * a.frame.hmax,
          mcuH: 8 * a.frame.vmax,
          rebuilt: res.fixedBlocks > 0,
          flat: kind === 'flat' ? [214, 196, 170] : null,
          gray: a.color === 'gray',
        });
      }
    }
  }
}
writeFileSync(join(outDir, 'cases.json'), JSON.stringify({ fixtures: fixDir, out: outDir, cases }, null, 1));
run([join(here, 'verify.py'), join(outDir, 'cases.json')]);
if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log('all passed');
