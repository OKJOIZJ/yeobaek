// Lossless margin for JPEG files.
//
// The source picture is never decoded to pixels: its quantized DCT
// coefficients are read from the entropy-coded data and written unchanged
// into a larger frame. Only the 8x8 blocks of the added margin are newly
// encoded (with the source's own quantization tables), so the source region
// keeps every bit of its compressed data. The placement is snapped to the
// MCU grid (8 or 16 px), which is what makes the copy possible.
//
// Pure module without DOM access: it runs in the export worker and in the
// Node tests (tests/run.mjs).

export const ZIGZAG = Int32Array.of(
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
);

export class JpegUnsupported extends Error {}

const read16 = (b, p) => (b[p] << 8) | b[p + 1];

// ---------------------------------------------------------------- metadata

// EXIF fields this app keeps: orientation (needed to display the file the
// right way up) and the capture time (so a saved copy sorts where the
// original does). Everything else, GPS included, is dropped.
function parseExif(seg) {
  const out = { orientation: 1, dateTimeOriginal: null, offsetTimeOriginal: null };
  if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 4)) !== 'Exif') return out;
  const t = seg.subarray(6);
  const le = t[0] === 0x49;
  const u16 = (p) => (le ? t[p] | (t[p + 1] << 8) : (t[p] << 8) | t[p + 1]);
  const u32 = (p) => (le
    ? (t[p] | (t[p + 1] << 8) | (t[p + 2] << 16) | (t[p + 3] << 24)) >>> 0
    : ((t[p] << 24) | (t[p + 1] << 16) | (t[p + 2] << 8) | t[p + 3]) >>> 0);
  const ascii = (p, n) => {
    let s = '';
    for (let i = 0; i < n && p + i < t.length && t[p + i]; i++) s += String.fromCharCode(t[p + i]);
    return s;
  };
  const readIfd = (off, visit) => {
    if (off + 2 > t.length) return;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > t.length) return;
      visit(u16(e), u16(e + 2), u32(e + 4), e + 8);
    }
  };
  try {
    let exifIfd = 0;
    readIfd(u32(4), (tag, type, count, valPos) => {
      if (tag === 0x0112) out.orientation = u16(valPos);
      if (tag === 0x8769) exifIfd = u32(valPos);
    });
    if (exifIfd) {
      readIfd(exifIfd, (tag, type, count, valPos) => {
        if (type !== 2) return;
        const p = count > 4 ? u32(valPos) : valPos;
        if (tag === 0x9003) out.dateTimeOriginal = ascii(p, count);
        if (tag === 0x9011) out.offsetTimeOriginal = ascii(p, count);
      });
    }
  } catch { /* malformed EXIF: keep defaults */ }
  if (!(out.orientation >= 1 && out.orientation <= 8)) out.orientation = 1;
  return out;
}

function buildExif({ orientation, dateTimeOriginal, offsetTimeOriginal }) {
  const exifTags = [];
  if (dateTimeOriginal) exifTags.push([0x9003, dateTimeOriginal]);
  if (offsetTimeOriginal) exifTags.push([0x9011, offsetTimeOriginal]);
  if (orientation === 1 && !exifTags.length) return null;
  const ifd0 = [[0x0112, 3, 1, orientation]];
  if (exifTags.length) ifd0.push([0x8769, 4, 1, 0]); // offset patched below
  const bytes = [];
  const w16 = (v) => bytes.push((v >> 8) & 255, v & 255);
  const w32 = (v) => bytes.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
  bytes.push(0x4d, 0x4d); w16(42); w32(8);
  const ifd0Size = 2 + ifd0.length * 12 + 4;
  const exifIfdOff = 8 + ifd0Size;
  w16(ifd0.length);
  for (const [tag, type, count, value] of ifd0) {
    w16(tag); w16(type); w32(count);
    if (type === 3) { w16(value); w16(0); } else w32(tag === 0x8769 ? exifIfdOff : value);
  }
  w32(0);
  if (exifTags.length) {
    const dataOff = exifIfdOff + 2 + exifTags.length * 12 + 4;
    const data = [];
    w16(exifTags.length);
    for (const [tag, str] of exifTags) {
      const s = [...str].map((c) => c.charCodeAt(0) & 255).concat(0);
      w16(tag); w16(2); w32(s.length);
      if (s.length <= 4) { for (let i = 0; i < 4; i++) bytes.push(s[i] || 0); }
      else { w32(dataOff + data.length); data.push(...s); if (data.length & 1) data.push(0); }
    }
    w32(0);
    bytes.push(...data);
  }
  return Uint8Array.from([0x45, 0x78, 0x69, 0x66, 0, 0, ...bytes]);
}

function findAscii(bytes, str) {
  outer: for (let i = 0; i + str.length <= bytes.length; i++) {
    for (let j = 0; j < str.length; j++) if (bytes[i + j] !== str.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}

function findUtf16(bytes, str) {
  outer: for (let i = 0; i + str.length * 2 <= bytes.length; i++) {
    for (let j = 0; j < str.length; j++) {
      if (bytes[i + j * 2] !== 0 || bytes[i + j * 2 + 1] !== str.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

// Which RGB space an embedded ICC profile describes, by its description text.
export function iccSpace(profile) {
  if (!profile || !profile.length) return 'none';
  const has = (s) => findAscii(profile, s) || findUtf16(profile, s);
  if (has('Display P3')) return 'p3';
  if (has('sRGB')) return 'srgb';
  return 'other';
}

// --------------------------------------------------------------- parsing

function buildDecodeTable(counts, values) {
  // 16-bit lookup: entry = (code length << 8) | symbol; length 0 = invalid.
  const table = new Int32Array(65536);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len - 1]; i++) {
      const shift = 16 - len;
      table.fill((len << 8) | values[k++], code << shift, (code + 1) << shift);
      code++;
    }
    code <<= 1;
  }
  return table;
}

function prepareFrame(frame) {
  if (frame.components.length === 1) {
    // A single-component scan always uses one block per MCU.
    frame.components[0].h = 1;
    frame.components[0].v = 1;
  }
  let hmax = 1;
  let vmax = 1;
  for (const c of frame.components) { hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v); }
  frame.hmax = hmax;
  frame.vmax = vmax;
  frame.mcusPerLine = Math.ceil(frame.width / (8 * hmax));
  frame.mcusPerColumn = Math.ceil(frame.height / (8 * vmax));
  for (const c of frame.components) {
    c.sampleWidth = Math.ceil((frame.width * c.h) / hmax);
    c.sampleHeight = Math.ceil((frame.height * c.v) / vmax);
    c.blocksPerLine = Math.ceil(c.sampleWidth / 8);
    c.blocksPerColumn = Math.ceil(c.sampleHeight / 8);
    c.blocksPerLineForMcu = frame.mcusPerLine * c.h;
    c.blocksPerColumnForMcu = frame.mcusPerColumn * c.v;
  }
}

// Reads markers and frame parameters. With decode = true it also entropy-
// decodes every scan into per-component coefficient arrays (natural order,
// quantized values).
export function parseJpeg(bytes, { decode = false } = {}) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new JpegUnsupported('not a JPEG file');
  const qt = [];
  const qtPrecision = [];
  const dcTables = [];
  const acTables = [];
  const app = [];
  let frame = null;
  let resetInterval = 0;
  let adobeTransform = null;
  let jfif = false;
  let exif = { orientation: 1, dateTimeOriginal: null, offsetTimeOriginal: null };
  const iccChunks = [];
  let pos = 2;
  scanning: while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) { pos++; continue; }
    const marker = bytes[pos + 1];
    if (marker === 0xff) { pos++; continue; }
    pos += 2;
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const len = read16(bytes, pos);
    const start = pos + 2;
    const end = pos + len;
    switch (marker) {
      case 0xdb: {
        let p = start;
        while (p < end) {
          const pq = bytes[p] >> 4;
          const tq = bytes[p] & 15;
          p++;
          const table = new Uint16Array(64);
          for (let k = 0; k < 64; k++) {
            table[ZIGZAG[k]] = pq ? read16(bytes, p) : bytes[p];
            p += pq ? 2 : 1;
          }
          qt[tq] = table;
          qtPrecision[tq] = pq;
        }
        break;
      }
      case 0xc4: {
        let p = start;
        while (p < end) {
          const tc = bytes[p] >> 4;
          const th = bytes[p] & 15;
          p++;
          const counts = bytes.subarray(p, p + 16);
          let total = 0;
          for (let i = 0; i < 16; i++) total += counts[i];
          p += 16;
          const table = buildDecodeTable(counts, bytes.subarray(p, p + total));
          p += total;
          (tc === 0 ? dcTables : acTables)[th] = table;
        }
        break;
      }
      case 0xdd:
        resetInterval = read16(bytes, start);
        break;
      case 0xc0: case 0xc1: case 0xc2: {
        if (frame) throw new JpegUnsupported('multiple frames');
        const precision = bytes[start];
        if (precision !== 8) throw new JpegUnsupported(`${precision}-bit samples`);
        const n = bytes[start + 5];
        const components = [];
        for (let i = 0; i < n; i++) {
          const p = start + 6 + i * 3;
          components.push({ id: bytes[p], h: bytes[p + 1] >> 4, v: bytes[p + 1] & 15, tq: bytes[p + 2] });
        }
        frame = {
          progressive: marker === 0xc2,
          height: read16(bytes, start + 1),
          width: read16(bytes, start + 3),
          components,
        };
        if (!frame.width || !frame.height) throw new JpegUnsupported('frame size missing (DNL)');
        if (n !== 1 && n !== 3) throw new JpegUnsupported(`${n} components`);
        prepareFrame(frame);
        if (!decode) break scanning;
        for (const c of components) {
          c.coeffs = new Int16Array(c.blocksPerLineForMcu * c.blocksPerColumnForMcu * 64);
        }
        break;
      }
      case 0xc3: case 0xc5: case 0xc6: case 0xc7: case 0xc9: case 0xca: case 0xcb:
      case 0xcd: case 0xce: case 0xcf:
        throw new JpegUnsupported('lossless, hierarchical or arithmetic-coded JPEG');
      case 0xda: {
        if (!frame) throw new JpegUnsupported('scan before frame');
        const n = bytes[start];
        const comps = [];
        let p = start + 1;
        for (let i = 0; i < n; i++) {
          const c = frame.components.find((x) => x.id === bytes[p]);
          if (!c) throw new JpegUnsupported('scan names an unknown component');
          c.dcTable = dcTables[bytes[p + 1] >> 4];
          c.acTable = acTables[bytes[p + 1] & 15];
          comps.push(c);
          p += 2;
        }
        const ss = bytes[p];
        const se = bytes[p + 1];
        const ah = bytes[p + 2] >> 4;
        const al = bytes[p + 2] & 15;
        pos = decodeScan(bytes, end, frame, comps, resetInterval, ss, se, ah, al);
        continue scanning;
      }
      default:
        if (marker >= 0xe0 && marker <= 0xef) {
          const data = bytes.subarray(start, end);
          app.push({ marker, data });
          if (marker === 0xe0 && findAscii(data.subarray(0, 5), 'JFIF')) jfif = true;
          if (marker === 0xe1 && findAscii(data.subarray(0, 4), 'Exif')) exif = parseExif(data);
          if (marker === 0xe2 && findAscii(data.subarray(0, 11), 'ICC_PROFILE')) {
            iccChunks.push({ seq: data[12], data: data.subarray(14) });
          }
          if (marker === 0xee && findAscii(data.subarray(0, 5), 'Adobe')) adobeTransform = data[11];
        }
    }
    pos = end;
  }
  if (!frame) throw new JpegUnsupported('no frame');
  iccChunks.sort((a, b) => a.seq - b.seq);
  const iccLength = iccChunks.reduce((s, c) => s + c.data.length, 0);
  const icc = new Uint8Array(iccLength);
  let o = 0;
  for (const c of iccChunks) { icc.set(c.data, o); o += c.data.length; }
  const ids = frame.components.map((c) => c.id);
  let color = 'ycc';
  if (frame.components.length === 1) color = 'gray';
  else if (adobeTransform === 0 || (ids[0] === 82 && ids[1] === 71 && ids[2] === 66)) color = 'rgb';
  return { frame, qt, qtPrecision, app, jfif, exif, icc, iccSpace: iccSpace(icc), color };
}

// Header-only look at a file, for deciding on the main thread whether the
// lossless path applies.
export function inspectJpeg(bytes) {
  try {
    const p = parseJpeg(bytes, { decode: false });
    const f = p.frame;
    return {
      ok: true,
      width: f.width,
      height: f.height,
      orientation: p.exif.orientation,
      mcuW: 8 * f.hmax,
      mcuH: 8 * f.vmax,
      color: p.color,
      iccSpace: p.iccSpace,
      progressive: f.progressive,
    };
  } catch (e) {
    return { ok: false, reason: String(e.message || e) };
  }
}

// --------------------------------------------------------- entropy decode

class BitReader {
  constructor(data, pos) {
    this.data = data;
    this.pos = pos;
    this.buf = 0;
    this.bits = 0;
    this.atMarker = false;
  }

  fill() {
    while (this.bits <= 24) {
      let b = 0;
      if (!this.atMarker && this.pos < this.data.length) {
        b = this.data[this.pos];
        if (b === 0xff) {
          const next = this.data[this.pos + 1];
          if (next === 0) this.pos += 2;
          else if (next === 0xff) { this.pos++; continue; }
          else { this.atMarker = true; b = 0; }
        } else {
          this.pos++;
        }
      }
      this.buf = (this.buf << 8) | b;
      this.bits += 8;
    }
  }

  receive(n) {
    if (n === 0) return 0;
    this.fill();
    this.bits -= n;
    return (this.buf >>> this.bits) & ((1 << n) - 1);
  }

  receiveExtend(n) {
    if (n === 0) return 0;
    const v = this.receive(n);
    return v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  }

  huffman(table) {
    this.fill();
    const entry = table[(this.buf >>> (this.bits - 16)) & 0xffff];
    const len = entry >> 8;
    if (!len) throw new JpegUnsupported('invalid Huffman code');
    this.bits -= len;
    return entry & 255;
  }

  // Drops the bits left in the current entropy segment and returns the
  // marker that follows (pos stays on its 0xFF byte).
  nextMarker() {
    this.buf = 0;
    this.bits = 0;
    this.atMarker = false;
    const d = this.data;
    while (this.pos + 1 < d.length) {
      if (d[this.pos] === 0xff && d[this.pos + 1] !== 0 && d[this.pos + 1] !== 0xff) return d[this.pos + 1];
      this.pos++;
    }
    return null;
  }
}

function decodeScan(data, offset, frame, components, resetInterval, ss, se, ah, al) {
  const br = new BitReader(data, offset);
  let eobrun = 0;
  let acState = 0;
  let acNext = 0;

  const baseline = (c, off) => {
    const blk = c.coeffs;
    const t = br.huffman(c.dcTable);
    c.pred += t === 0 ? 0 : br.receiveExtend(t);
    blk[off] = c.pred;
    let k = 1;
    while (k < 64) {
      const rs = br.huffman(c.acTable);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) break;
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) break;
      blk[off + ZIGZAG[k]] = br.receiveExtend(s);
      k++;
    }
  };
  const dcFirst = (c, off) => {
    const t = br.huffman(c.dcTable);
    c.pred += t === 0 ? 0 : br.receiveExtend(t) * (1 << al);
    c.coeffs[off] = c.pred;
  };
  const dcRefine = (c, off) => {
    if (br.receive(1)) c.coeffs[off] |= 1 << al;
  };
  const acFirst = (c, off) => {
    if (eobrun > 0) { eobrun--; return; }
    let k = ss;
    while (k <= se) {
      const rs = br.huffman(c.acTable);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) { eobrun = br.receive(r) + (1 << r) - 1; break; }
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) break;
      c.coeffs[off + ZIGZAG[k]] = br.receiveExtend(s) * (1 << al);
      k++;
    }
  };
  const acRefine = (c, off) => {
    const blk = c.coeffs;
    let k = ss;
    let r = 0;
    while (k <= se) {
      const z = off + ZIGZAG[k];
      const coef = blk[z];
      const sign = coef < 0 ? -1 : 1;
      switch (acState) {
        case 0: {
          const rs = br.huffman(c.acTable);
          const s = rs & 15;
          r = rs >> 4;
          if (s === 0) {
            if (r < 15) { eobrun = br.receive(r) + (1 << r); acState = 4; }
            else { r = 16; acState = 1; }
          } else {
            if (s !== 1) throw new JpegUnsupported('invalid AC refinement');
            acNext = br.receiveExtend(s);
            acState = r ? 2 : 3;
          }
          continue;
        }
        case 1:
        case 2:
          if (coef) blk[z] += sign * (br.receive(1) << al);
          else { r--; if (r === 0) acState = acState === 2 ? 3 : 0; }
          break;
        case 3:
          if (coef) blk[z] += sign * (br.receive(1) << al);
          else { blk[z] = acNext * (1 << al); acState = 0; }
          break;
        case 4:
          if (coef) blk[z] += sign * (br.receive(1) << al);
          break;
      }
      k++;
    }
    if (acState === 4) { eobrun--; if (eobrun === 0) acState = 0; }
  };

  let fn;
  if (!frame.progressive) fn = baseline;
  else if (ss === 0) fn = ah === 0 ? dcFirst : dcRefine;
  else fn = ah === 0 ? acFirst : acRefine;

  const single = components.length === 1;
  const total = single
    ? components[0].blocksPerLine * components[0].blocksPerColumn
    : frame.mcusPerLine * frame.mcusPerColumn;
  let mcu = 0;
  while (mcu < total) {
    for (const c of components) c.pred = 0;
    eobrun = 0;
    acState = 0;
    const limit = resetInterval ? Math.min(mcu + resetInterval, total) : total;
    if (single) {
      const c = components[0];
      for (; mcu < limit; mcu++) {
        const row = (mcu / c.blocksPerLine) | 0;
        const col = mcu % c.blocksPerLine;
        fn(c, 64 * (row * c.blocksPerLineForMcu + col));
      }
    } else {
      for (; mcu < limit; mcu++) {
        const mr = (mcu / frame.mcusPerLine) | 0;
        const mc = mcu % frame.mcusPerLine;
        for (const c of components) {
          for (let j = 0; j < c.v; j++) {
            for (let i = 0; i < c.h; i++) {
              fn(c, 64 * ((mr * c.v + j) * c.blocksPerLineForMcu + mc * c.h + i));
            }
          }
        }
      }
    }
    const m = br.nextMarker();
    if (m !== null && m >= 0xd0 && m <= 0xd7) { br.pos += 2; continue; }
    break;
  }
  if (mcu < total) {
    // A scan that ends early (truncated file) leaves the rest at zero, as
    // decoders show it.
  }
  const m = br.nextMarker();
  return m === null ? data.length : br.pos;
}

// ------------------------------------------------------------------- DCT

const DCT = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    DCT[u * 8 + x] = ((u === 0 ? Math.SQRT1_2 : 1) / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

const tmp = new Float64Array(64);

// samples: 64 values (row-major y*8+x, level-shifted by -128) -> quantized
// coefficients in natural order (v*8+u).
function fdctQuantize(samples, q, out) {
  for (let y = 0; y < 8; y++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += samples[y * 8 + x] * DCT[u * 8 + x];
      tmp[y * 8 + u] = s;
    }
  }
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += DCT[v * 8 + y] * tmp[y * 8 + u];
      out[v * 8 + u] = Math.round(s / q[v * 8 + u]);
    }
  }
}

// Quantized coefficients -> samples (level-shifted, unclamped floats).
function idct(coeffs, q, out) {
  for (let v = 0; v < 8; v++) {
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += coeffs[v * 8 + u] * q[v * 8 + u] * DCT[u * 8 + x];
      tmp[v * 8 + x] = s;
    }
  }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let v = 0; v < 8; v++) s += DCT[v * 8 + y] * tmp[v * 8 + x];
      out[y * 8 + x] = Math.min(127, Math.max(-128, s));
    }
  }
}

// ---------------------------------------------------------- orientation

// EXIF orientation: maps between display coordinates (as the viewer shows
// the picture) and stored coordinates (as the file holds it). Continuous
// coordinates; W x H is the display size of the whole canvas.
export function displayToStored(o, x, y, W, H) {
  switch (o) {
    case 2: return [W - x, y];
    case 3: return [W - x, H - y];
    case 4: return [x, H - y];
    case 5: return [y, x];
    case 6: return [y, W - x];
    case 7: return [H - y, W - x];
    case 8: return [H - y, x];
    default: return [x, y];
  }
}

export function storedToDisplay(o, sx, sy, W, H) {
  switch (o) {
    case 2: return [W - sx, sy];
    case 3: return [W - sx, H - sy];
    case 4: return [sx, H - sy];
    case 5: return [sy, sx];
    case 6: return [W - sy, sx];
    case 7: return [W - sy, H - sx];
    case 8: return [sy, H - sx];
    default: return [sx, sy];
  }
}

// -------------------------------------------------------- entropy encode

class BitWriter {
  constructor(capacity) {
    this.out = new Uint8Array(capacity);
    this.len = 0;
    this.acc = 0;
    this.n = 0;
  }

  byte(b) {
    if (this.len === this.out.length) {
      const grown = new Uint8Array(this.out.length * 2);
      grown.set(this.out);
      this.out = grown;
    }
    this.out[this.len++] = b;
  }

  bytes(arr) {
    for (let i = 0; i < arr.length; i++) this.byte(arr[i]);
  }

  put(code, size) {
    if (!size) return;
    this.acc = (this.acc << size) | (code & ((1 << size) - 1));
    this.n += size;
    while (this.n >= 8) {
      this.n -= 8;
      const b = (this.acc >>> this.n) & 255;
      this.byte(b);
      if (b === 0xff) this.byte(0);
    }
    this.acc &= (1 << this.n) - 1;
  }

  flush() {
    if (this.n > 0) this.put((1 << (8 - this.n)) - 1, 8 - this.n);
  }
}

const bitLength = (v) => (v === 0 ? 0 : 32 - Math.clz32(v));

// Optimal code lengths for the gathered symbol counts, limited to 16 bits
// (ITU T.81 Annex K.2, as in libjpeg's jpeg_gen_optimal_table).
function optimalTable(counts) {
  const freq = new Float64Array(257);
  let used = 0;
  for (let i = 0; i < 256; i++) { freq[i] = counts[i]; used += counts[i]; }
  if (!used) freq[0] = 1;
  freq[256] = 1;
  const codesize = new Int32Array(257);
  const others = new Int32Array(257).fill(-1);
  for (;;) {
    let c1 = -1;
    let v = Infinity;
    for (let i = 0; i <= 256; i++) if (freq[i] && freq[i] <= v) { v = freq[i]; c1 = i; }
    let c2 = -1;
    v = Infinity;
    for (let i = 0; i <= 256; i++) if (freq[i] && freq[i] <= v && i !== c1) { v = freq[i]; c2 = i; }
    if (c2 < 0) break;
    freq[c1] += freq[c2];
    freq[c2] = 0;
    codesize[c1]++;
    while (others[c1] >= 0) { c1 = others[c1]; codesize[c1]++; }
    others[c1] = c2;
    codesize[c2]++;
    while (others[c2] >= 0) { c2 = others[c2]; codesize[c2]++; }
  }
  const bits = new Int32Array(33);
  for (let i = 0; i <= 256; i++) if (codesize[i]) bits[codesize[i]]++;
  for (let i = 32; i > 16; i--) {
    while (bits[i] > 0) {
      let j = i - 2;
      while (bits[j] === 0) j--;
      bits[i] -= 2;
      bits[i - 1]++;
      bits[j + 1] += 2;
      bits[j]--;
    }
  }
  let i = 16;
  while (bits[i] === 0) i--;
  bits[i]--;
  const values = [];
  for (let len = 1; len <= 32; len++) {
    for (let s = 0; s < 256; s++) if (codesize[s] === len) values.push(s);
  }
  const lengths = bits.slice(1, 17);
  // Canonical codes (Annex C).
  const code = new Int32Array(256);
  const size = new Int32Array(256);
  let c = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let n = 0; n < lengths[len - 1]; n++) {
      code[values[k]] = c;
      size[values[k]] = len;
      k++;
      c++;
    }
    c <<= 1;
  }
  return { lengths, values: Uint8Array.from(values.slice(0, k)), code, size };
}

// --------------------------------------------------------------- padding

function makeSampler(bg, orientation, W, H) {
  // bg: { data: RGBA bytes, width, height } covering the display canvas W x H.
  const { data, width: bw, height: bh } = bg;
  let constant = true;
  for (let i = 4; i < data.length && constant; i += 4) {
    if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) constant = false;
  }
  // storedToDisplay is affine for every orientation: read its coefficients
  // once, folded with the scale to the margin picture.
  const [cx, cy] = storedToDisplay(orientation, 0, 0, W, H);
  const [ax, ay] = storedToDisplay(orientation, 1, 0, W, H);
  const [bx, by] = storedToDisplay(orientation, 0, 1, W, H);
  const kx = bw / W;
  const ky = bh / H;
  const uX = (ax - cx) * kx;
  const uY = (bx - cx) * kx;
  const u0 = cx * kx - 0.5;
  const vX = (ay - cy) * ky;
  const vY = (by - cy) * ky;
  const v0 = cy * ky - 0.5;
  const rgb = [0, 0, 0];
  const sample = (X, Y) => {
    if (constant) { rgb[0] = data[0]; rgb[1] = data[1]; rgb[2] = data[2]; return rgb; }
    let u = u0 + uX * X + uY * Y;
    let v = v0 + vX * X + vY * Y;
    u = Math.min(Math.max(u, 0), bw - 1);
    v = Math.min(Math.max(v, 0), bh - 1);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, bw - 1);
    const y1 = Math.min(y0 + 1, bh - 1);
    const fx = u - x0;
    const fy = v - y0;
    const i00 = (y0 * bw + x0) * 4;
    const i10 = (y0 * bw + x1) * 4;
    const i01 = (y1 * bw + x0) * 4;
    const i11 = (y1 * bw + x1) * 4;
    for (let ch = 0; ch < 3; ch++) {
      const top = data[i00 + ch] + (data[i10 + ch] - data[i00 + ch]) * fx;
      const bot = data[i01 + ch] + (data[i11 + ch] - data[i01 + ch]) * fx;
      rgb[ch] = top + (bot - top) * fy;
    }
    return rgb;
  };
  return { sample, constant };
}

function componentValue(color, ci, r, g, b) {
  if (color === 'rgb') return ci === 0 ? r : ci === 1 ? g : b;
  if (ci === 0) return 0.299 * r + 0.587 * g + 0.114 * b;
  if (ci === 1) return -0.168735892 * r - 0.331264108 * g + 0.5 * b + 128;
  return 0.5 * r - 0.418687589 * g - 0.081312411 * b + 128;
}

function segment(w, marker, payload) {
  const len = payload.length + 2;
  w.bytes([0xff, marker, len >> 8, len & 255]);
  w.bytes(payload);
}

/**
 * Pads a JPEG to a larger canvas without re-encoding the source blocks.
 *
 * @param {Uint8Array} bytes source file
 * @param {object} o
 * @param {number} o.W display width of the output canvas
 * @param {number} o.H display height of the output canvas
 * @param {number} o.x requested left of the picture in display pixels
 * @param {number} o.y requested top of the picture in display pixels
 * @param {{data: Uint8ClampedArray, width: number, height: number}} o.bg
 *   margin picture covering the whole display canvas, in the file's color space
 * @returns {{bytes: Uint8Array, x: number, y: number, fixedBlocks: number}}
 *   the file and the picture's actual display position after MCU snapping
 */
export function padJpeg(bytes, o) {
  const src = parseJpeg(bytes, { decode: true });
  const f = src.frame;
  const orient = src.exif.orientation;
  const swap = orient >= 5;
  const dispW = swap ? f.height : f.width;
  const dispH = swap ? f.width : f.height;
  const W = Math.round(o.W);
  const H = Math.round(o.H);
  if (W < dispW || H < dispH) throw new Error('canvas smaller than the picture');
  const Ws = swap ? H : W;
  const Hs = swap ? W : H;

  // Requested placement in stored coordinates, snapped to the MCU grid.
  const [ax, ay] = displayToStored(orient, o.x, o.y, W, H);
  const [bx, by] = displayToStored(orient, o.x + dispW, o.y + dispH, W, H);
  const mcuW = 8 * f.hmax;
  const mcuH = 8 * f.vmax;
  const snap = (v, room, step) => Math.min(Math.max(Math.round(v / step) * step, 0), Math.floor(room / step) * step);
  const offX = snap(Math.min(ax, bx), Ws - f.width, mcuW);
  const offY = snap(Math.min(ay, by), Hs - f.height, mcuH);
  const [p0x, p0y] = storedToDisplay(orient, offX, offY, W, H);
  const [p1x, p1y] = storedToDisplay(orient, offX + f.width, offY + f.height, W, H);

  // Output frame: same components, sampling and tables, larger size.
  const out = {
    width: Ws,
    height: Hs,
    components: f.components.map((c) => ({ id: c.id, h: c.h, v: c.v, tq: c.tq })),
  };
  prepareFrame(out);
  const { sample, constant } = makeSampler(o.bg, orient, W, H);

  const samples = new Float64Array(64);
  const blockBuf = new Int16Array(64);
  const constantBlocks = [];

  const comps = out.components.map((c, ci) => {
    const sc = f.components[ci];
    const q = src.qt[c.tq];
    if (!q) throw new JpegUnsupported('missing quantization table');
    const sxScale = f.hmax / c.h;
    const syScale = f.vmax / c.v;
    // Source region in this component's block grid.
    const ox = (offX / sxScale) / 8;
    const oy = (offY / syScale) / 8;
    return {
      ...c, ci, sc, q, sxScale, syScale, ox, oy,
      srcValidW: sc.sampleWidth,
      srcValidH: sc.sampleHeight,
      fixed: new Map(),
    };
  });

  const bgBlock = (c, bxc, byc, dst) => {
    if (constant && constantBlocks[c.ci]) { dst.set(constantBlocks[c.ci]); return; }
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const X = (bxc * 8 + x + 0.5) * c.sxScale;
        const Y = (byc * 8 + y + 0.5) * c.syScale;
        const [r, g, b] = sample(X, Y);
        samples[y * 8 + x] = componentValue(src.color, c.ci, r, g, b) - 128;
      }
    }
    fdctQuantize(samples, c.q, dst);
    if (constant) constantBlocks[c.ci] = Int16Array.from(dst);
  };

  // Source blocks that hold samples past the picture's edge (the encoder's
  // MCU padding) get those samples replaced with the margin wherever they
  // fall inside the visible canvas. This is the only place where source
  // data is re-quantized, and it happens only when the picture's size is
  // not a multiple of the MCU and the margin continues past that edge.
  const recon = new Float64Array(64);
  let fixedBlocks = 0;
  for (const c of comps) {
    const outW = c.sampleWidth;
    const outH = c.sampleHeight;
    for (let j = 0; j < c.sc.blocksPerColumnForMcu; j++) {
      for (let i = 0; i < c.sc.blocksPerLineForMcu; i++) {
        const sx0 = i * 8;
        const sy0 = j * 8;
        const junkX = sx0 + 8 > c.srcValidW;
        const junkY = sy0 + 8 > c.srcValidH;
        if (!junkX && !junkY) continue;
        let visibleJunk = false;
        for (let y = 0; y < 8 && !visibleJunk; y++) {
          for (let x = 0; x < 8; x++) {
            const inside = sx0 + x < c.srcValidW && sy0 + y < c.srcValidH;
            const gx = c.ox * 8 + sx0 + x;
            const gy = c.oy * 8 + sy0 + y;
            if (!inside && gx < outW && gy < outH) { visibleJunk = true; break; }
          }
        }
        if (!visibleJunk) continue;
        const srcOff = 64 * (j * c.sc.blocksPerLineForMcu + i);
        const coeffs = c.sc.coeffs.subarray(srcOff, srcOff + 64);
        idct(coeffs, c.q, recon);
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            if (sx0 + x < c.srcValidW && sy0 + y < c.srcValidH) {
              samples[y * 8 + x] = recon[y * 8 + x];
            } else {
              const X = (c.ox * 8 + sx0 + x + 0.5) * c.sxScale;
              const Y = (c.oy * 8 + sy0 + y + 0.5) * c.syScale;
              const [r, g, b] = sample(X, Y);
              samples[y * 8 + x] = componentValue(src.color, c.ci, r, g, b) - 128;
            }
          }
        }
        const fixedBlock = new Int16Array(64);
        fdctQuantize(samples, c.q, fixedBlock);
        c.fixed.set(j * c.sc.blocksPerLineForMcu + i, fixedBlock);
        fixedBlocks++;
      }
    }
  }

  // Margin blocks are computed in pass 1 and replayed in pass 2 from a tape
  // (both passes visit blocks in the same order).
  let tape = new Int16Array(64 * 4096);
  let tapeLen = 0;
  let replay = false;
  let tapePos = 0;
  const getBlock = (c, bxc, byc) => {
    const i = bxc - c.ox;
    const j = byc - c.oy;
    if (i >= 0 && j >= 0 && i < c.sc.blocksPerLineForMcu && j < c.sc.blocksPerColumnForMcu) {
      const key = j * c.sc.blocksPerLineForMcu + i;
      const fixedBlock = c.fixed.get(key);
      if (fixedBlock) return fixedBlock;
      return c.sc.coeffs.subarray(key * 64, key * 64 + 64);
    }
    if (constant) { bgBlock(c, bxc, byc, blockBuf); return blockBuf; }
    if (replay) { tapePos += 64; return tape.subarray(tapePos - 64, tapePos); }
    bgBlock(c, bxc, byc, blockBuf);
    if (tapeLen + 64 > tape.length) {
      const grown = new Int16Array(tape.length * 2);
      grown.set(tape);
      tape = grown;
    }
    tape.set(blockBuf, tapeLen);
    tapeLen += 64;
    return blockBuf;
  };

  // Table assignment: luma on table 0, chroma on table 1.
  const tableOf = (ci) => (ci === 0 ? 0 : 1);
  const nTables = comps.length > 1 ? 2 : 1;
  const dcCounts = Array.from({ length: nTables }, () => new Float64Array(256));
  const acCounts = Array.from({ length: nTables }, () => new Float64Array(256));

  const forEachBlock = (visit) => {
    if (comps.length === 1) {
      const c = comps[0];
      for (let by = 0; by < c.blocksPerColumn; by++) {
        for (let bx = 0; bx < c.blocksPerLine; bx++) visit(c, getBlock(c, bx, by));
      }
      return;
    }
    for (let my = 0; my < out.mcusPerColumn; my++) {
      for (let mx = 0; mx < out.mcusPerLine; mx++) {
        for (const c of comps) {
          for (let j = 0; j < c.v; j++) {
            for (let i = 0; i < c.h; i++) visit(c, getBlock(c, mx * c.h + i, my * c.v + j));
          }
        }
      }
    }
  };

  // Pass 1: symbol statistics for optimal Huffman tables.
  let pred = new Int32Array(comps.length);
  forEachBlock((c, blk) => {
    const t = tableOf(c.ci);
    const diff = blk[0] - pred[c.ci];
    pred[c.ci] = blk[0];
    dcCounts[t][bitLength(Math.abs(diff))]++;
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = blk[ZIGZAG[k]];
      if (v === 0) { run++; continue; }
      while (run > 15) { acCounts[t][0xf0]++; run -= 16; }
      acCounts[t][(run << 4) | bitLength(Math.abs(v))]++;
      run = 0;
    }
    if (run > 0) acCounts[t][0]++;
  });
  const dcTables = dcCounts.map(optimalTable);
  const acTables = acCounts.map(optimalTable);

  // Header.
  const w = new BitWriter(Math.max(1 << 20, bytes.length * 2));
  w.bytes([0xff, 0xd8]);
  for (const a of src.app) {
    if (a.marker === 0xe0 && findAscii(a.data.subarray(0, 5), 'JFIF')) segment(w, 0xe0, a.data);
  }
  const exif = buildExif(src.exif);
  if (exif) segment(w, 0xe1, exif);
  for (const a of src.app) {
    const isIcc = a.marker === 0xe2 && findAscii(a.data.subarray(0, 11), 'ICC_PROFILE');
    const isAdobe = a.marker === 0xee && findAscii(a.data.subarray(0, 5), 'Adobe');
    if (isIcc || isAdobe) segment(w, a.marker, a.data);
  }
  const usedQt = [...new Set(comps.map((c) => c.tq))];
  let extended = false;
  for (const id of usedQt) {
    const pq = src.qtPrecision[id];
    if (pq) extended = true;
    const payload = [(pq << 4) | id];
    for (let k = 0; k < 64; k++) {
      const v = src.qt[id][ZIGZAG[k]];
      if (pq) payload.push(v >> 8, v & 255); else payload.push(v);
    }
    segment(w, 0xdb, payload);
  }
  const sof = [8, Hs >> 8, Hs & 255, Ws >> 8, Ws & 255, comps.length];
  for (const c of comps) sof.push(c.id, (c.h << 4) | c.v, c.tq);
  segment(w, extended ? 0xc1 : 0xc0, sof);
  const dht = [];
  for (let t = 0; t < nTables; t++) {
    dht.push(0x00 | t, ...dcTables[t].lengths, ...dcTables[t].values);
    dht.push(0x10 | t, ...acTables[t].lengths, ...acTables[t].values);
  }
  segment(w, 0xc4, dht);
  const sos = [comps.length];
  for (const c of comps) sos.push(c.id, (tableOf(c.ci) << 4) | tableOf(c.ci));
  sos.push(0, 63, 0);
  segment(w, 0xda, sos);

  // Pass 2: entropy-coded data.
  replay = true;
  pred = new Int32Array(comps.length);
  forEachBlock((c, blk) => {
    const t = tableOf(c.ci);
    const dc = dcTables[t];
    const ac = acTables[t];
    const diff = blk[0] - pred[c.ci];
    pred[c.ci] = blk[0];
    const ds = bitLength(Math.abs(diff));
    w.put(dc.code[ds], dc.size[ds]);
    w.put(diff < 0 ? diff - 1 : diff, ds);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = blk[ZIGZAG[k]];
      if (v === 0) { run++; continue; }
      while (run > 15) { w.put(ac.code[0xf0], ac.size[0xf0]); run -= 16; }
      const s = bitLength(Math.abs(v));
      const sym = (run << 4) | s;
      w.put(ac.code[sym], ac.size[sym]);
      w.put(v < 0 ? v - 1 : v, s);
      run = 0;
    }
    if (run > 0) w.put(ac.code[0], ac.size[0]);
  });
  w.flush();
  w.bytes([0xff, 0xd9]);
  return {
    bytes: w.out.subarray(0, w.len),
    x: Math.min(p0x, p1x),
    y: Math.min(p0y, p1y),
    stored: { x: offX, y: offY, width: Ws, height: Hs },
    fixedBlocks,
  };
}
