/* 异形红包工坊 · 浏览器端实现
 * 移植自 Return7-T/wechat-hongbao（MIT）的 object.mjs / pack.mjs / preview.mjs。
 * sharp 换成 Canvas 2D，坐标沿用 2026-11-30 官方模板。
 * 所有处理都在本机浏览器完成，不上传任何图片。
 */
(() => {
'use strict';

/* ---------- 常量 ---------- */
const W = 1053, H = 1746;
const SPECS = {cover: [957, 1278, 500000], pendant: [1053, 1746, 300000], bubble: [480, 384, 300000]};
const NAMES = {cover: '封面图.jpg', pendant: '封面挂件.png', bubble: '气泡挂件.png'};
const FULL_BOX = [5, 5, 1042, 1736];
const MAX_SIDE = 4096;

const $ = s => document.querySelector(s);
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ctx = c => c.getContext('2d', {willReadFrequently: true});
const ease = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/* ---------- PNG 编码（自写，支持真彩与调色板） ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
}
/* 逐行挑选最省字节的滤波器（PNG 类型：0 None / 1 Sub / 2 Up / 4 Paeth） */
const FILTERS = [0, 1, 2, 4];
function filterScanlines(bytes, bpp, width, height) {
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  const cand = FILTERS.map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const row = y * stride, prev = row - stride;
    let best = 0, bestSum = Infinity;
    for (let k = 0; k < FILTERS.length; k++) {
      const f = FILTERS[k], c = cand[k];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const x = bytes[row + i];
        const a = i >= bpp ? bytes[row + i - bpp] : 0;
        const b = y > 0 ? bytes[prev + i] : 0;
        const cc = (i >= bpp && y > 0) ? bytes[prev + i - bpp] : 0;
        const v = f === 0 ? x : f === 1 ? x - a : f === 2 ? x - b : x - paeth(a, b, cc);
        const u = v & 255;
        c[i] = u;
        sum += u > 127 ? 256 - u : u;
      }
      if (sum < bestSum) { bestSum = sum; best = k; }
    }
    const o = y * (stride + 1);
    out[o] = FILTERS[best];
    out.set(cand[best], o + 1);
  }
  return out;
}
function writePng(width, height, colorType, palette, trns, raw) {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = colorType;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr)];
  if (palette) parts.push(pngChunk('PLTE', palette));
  if (trns) parts.push(pngChunk('tRNS', trns));
  parts.push(pngChunk('IDAT', fflate.zlibSync(raw, {level: 9})));
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return new Blob(parts, {type: 'image/png'});
}
function encodeRgbaPng(img) {
  return writePng(img.width, img.height, 6, null, null, filterScanlines(img.data, 4, img.width, img.height));
}
/* 中位切分调色板量化，必要时用它在体积预算内落地 */
function medianCut(colors, maxColors) {
  const boxes = [colors];
  const span = box => {
    let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0, amin = 255, amax = 0, count = 0;
    for (const c of box) {
      rmin = Math.min(rmin, c.r); rmax = Math.max(rmax, c.r);
      gmin = Math.min(gmin, c.g); gmax = Math.max(gmax, c.g);
      bmin = Math.min(bmin, c.b); bmax = Math.max(bmax, c.b);
      amin = Math.min(amin, c.a); amax = Math.max(amax, c.a);
      count += c.c;
    }
    return {r: rmax - rmin, g: gmax - gmin, b: bmax - bmin, a: amax - amin, count};
  };
  const KEYS = ['r', 'g', 'b', 'a'];
  while (boxes.length < maxColors) {
    let bi = -1, best = 0, bestCh = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      const s = span(box);
      const ch = s.r >= s.g && s.r >= s.b && s.r >= s.a ? 0 : (s.g >= s.b && s.g >= s.a ? 1 : (s.b >= s.a ? 2 : 3));
      const width = [s.r, s.g, s.b, s.a][ch];
      const score = width * Math.log2(2 + s.count);
      if (width > 0 && score > best) { best = score; bi = i; bestCh = ch; }
    }
    if (bi < 0) break;
    const box = boxes[bi], key = KEYS[bestCh];
    box.sort((p, q) => p[key] - q[key]);
    let total = 0;
    for (const c of box) total += c.c;
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) { acc += box[i].c; cut = i + 1; if (acc >= total / 2) break; }
    boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
  }
  return boxes;
}
function encodePalettePng(img, maxColors) {
  const {width, height, data} = img;
  const hist = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = data[i + 3] === 0 ? 0 : data[i] * 16777216 + data[i + 1] * 65536 + data[i + 2] * 256 + data[i + 3];
    hist.set(key, (hist.get(key) || 0) + 1);
  }
  const colors = Array.from(hist, ([k, c]) => ({key: k, r: k >>> 24, g: (k >>> 16) & 255, b: (k >>> 8) & 255, a: k & 255, c}));
  const boxes = medianCut(colors, maxColors);
  const map = new Map(), pal = [], trns = [];
  for (const box of boxes) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (const c of box) { r += c.r * c.c; g += c.g * c.c; b += c.b * c.c; a += c.a * c.c; n += c.c; map.set(c.key, pal.length); }
    pal.push([Math.round(r / n), Math.round(g / n), Math.round(b / n)]);
    trns.push(Math.round(a / n));
  }
  if (!trns.includes(0)) { pal.push([0, 0, 0]); trns.push(0); map.set(0, pal.length - 1); }
  if (pal.length > 256) throw new Error('调色板超出 256 色');
  const idx = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < idx.length; p++, i += 4) {
    const key = data[i + 3] === 0 ? 0 : data[i] * 16777216 + data[i + 1] * 65536 + data[i + 2] * 256 + data[i + 3];
    const v = map.get(key);
    idx[p] = v === undefined ? 0 : v;
  }
  const plte = new Uint8Array(pal.length * 3);
  pal.forEach((c, i) => plte.set(c, i * 3));
  return writePng(width, height, 3, plte, new Uint8Array(trns), filterScanlines(idx, 1, width, height));
}
async function encodePngLimited(img, limit) {
  const full = encodeRgbaPng(img);
  if (full.size <= limit) return full;
  for (const n of [256, 192, 128, 96, 64]) {
    const b = encodePalettePng(img, n);
    if (b.size <= limit) return b;
  }
  throw new Error('PNG 超出体积预算，请减少装饰面积或细节');
}
function jpegBlob(canvas, q) {
  return new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('JPEG 编码失败')), 'image/jpeg', q));
}
async function encodeJpegLimited(canvas, limit) {
  for (const q of [0.95, 0.92, 0.89, 0.85, 0.80, 0.75, 0.70, 0.65, 0.60]) {
    const b = await jpegBlob(canvas, q);
    if (b.size <= limit) return b;
  }
  throw new Error('封面图仍超过 500 KB，请简化细碎纹理');
}

/* ---------- 图像分析 ---------- */
function analyze(img) {
  const {width: w, height: h, data} = img;
  let l = w, r = -1, t = h, b = -1, clear = 0;
  const cov = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a === 0) clear++;
      if (a < 40) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
      cov[y]++;
    }
  }
  if (!clear || r < 0) throw new Error('需要透明底完整物件。JPG、白底图请先抠成透明 PNG，或打开「纯色底抠图」。');
  return {left: l, top: t, width: r - l + 1, height: b - t + 1, clear, cov, srcW: w, srcH: h};
}
/* 四角泛洪，去掉纯色背景 */
function removeSolidBg(img, tol) {
  const {width: w, height: h, data: d} = img;
  const seen = new Uint8Array(w * h);
  for (const [sx, sy] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    const si = (sy * w + sx) * 4, sr = d[si], sg = d[si + 1], sb = d[si + 2];
    const q = [sy * w + sx];
    while (q.length) {
      const p = q.pop();
      if (seen[p]) continue;
      seen[p] = 1;
      const i = p * 4;
      if (Math.abs(d[i] - sr) + Math.abs(d[i + 1] - sg) + Math.abs(d[i + 2] - sb) > tol * 3) continue;
      d[i + 3] = 0;
      const x = p % w, y = (p - x) / w;
      if (x > 0) q.push(p - 1);
      if (x < w - 1) q.push(p + 1);
      if (y > 0) q.push(p - w);
      if (y < h - 1) q.push(p + w);
    }
  }
}
/* 取包围盒边缘的不透明像素中位数，作为填补透明空隙的底色 */
function edgeColor(an, img) {
  const {left, top, width: bw, height: bh} = an;
  const {width: w, data} = img;
  const rs = [], gs = [], bs = [];
  const pick = (x, y) => {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 200) return;
    rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  };
  for (let x = left; x < left + bw; x += 3) { pick(x, top); pick(x, top + bh - 1); }
  for (let y = top; y < top + bh; y += 3) { pick(left, y); pick(left + bw - 1, y); }
  if (!rs.length) return '#b31b12';
  const med = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
  return hex(med(rs), med(gs), med(bs));
}
/* 估算需要保持等比的主体纵向范围：覆盖率最高的一段连续行 */
function estimateBand(an) {
  const {top, height: bh, width: bw, cov} = an;
  let max = 0;
  for (let y = 0; y < bh; y++) max = Math.max(max, cov[top + y]);
  const thr = max * 0.6;
  let bestLen = 0, bestStart = 0, cur = 0, curStart = 0;
  for (let y = 0; y < bh; y++) {
    if (cov[top + y] >= thr) { if (!cur) curStart = y; cur++; if (cur > bestLen) { bestLen = cur; bestStart = curStart; } }
    else cur = 0;
  }
  if (bestLen < bh * 0.15) return null;
  const lo = Math.max(5, Math.round(bestStart / bh * 100));
  const hi = Math.min(95, Math.round((bestStart + bestLen) / bh * 100));
  return lo < hi ? [lo, hi] : null;
}

/* ---------- 版式计算（对应 object.mjs） ---------- */
function subjectGuides(bw, bh, width, height, band) {
  if (!Array.isArray(band) || band.length !== 3 || !band.every(Number.isFinite)) throw new Error('主体分段应为起点、终点、中心三个百分比');
  const [lo, hi, center] = band;
  if (!(lo > 0 && lo < hi && hi < 100 && center > 0 && center < 100)) throw new Error('主体范围越界');
  const start = Math.round(bh * lo / 100), stop = Math.round(bh * hi / 100);
  const size = Math.round((stop - start) * width / bw);
  const top = Math.round(height * center / 100 - size / 2), bottom = top + size;
  if (!(size > 0 && top > 0 && bottom < height && start > 0 && stop < bh)) throw new Error('等比主体超出画布，请重构原画或调整定位框');
  for (const k of [top * bw / (start * width), (height - bottom) * bw / ((bh - stop) * width)]) {
    if (!(k >= 0.59 && k <= 1.65)) throw new Error('主体上下空间不足（缩放 ' + k.toFixed(2) + ' 倍），请调中心位置或改用等比适配');
  }
  return [[lo, 100 * top / height], [hi, 100 * bottom / height]];
}
function fitBands(src, an, width, height, guides) {
  if (!Array.isArray(guides) || guides.length < 1 || guides.length > 8) throw new Error('分段应有 1 至 8 对');
  const out = mk(width, height), g = ctx(out);
  g.imageSmoothingQuality = 'high';
  let y = 0, dest = 0;
  for (const pair of [...guides, [100, 100]]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n => Number.isFinite(n) && n > 0 && n <= 100)) throw new Error('分段必须是两列百分比');
    const next = Math.round(an.height * pair[0] / 100), end = Math.round(height * pair[1] / 100);
    if (!(next > y && end > dest)) throw new Error('分段两列各自要递增，且不能有空段');
    const ratio = an.width * (end - dest) / (width * (next - y));
    if (!(ratio >= 0.5 && ratio <= 3.5)) throw new Error('分段缩放过大（' + ratio.toFixed(2) + ' 倍），请留出更宽的纯色区或重新构图');
    g.drawImage(src, an.left, an.top + y, an.width, next - y, 0, dest, width, end - dest);
    y = next; dest = end;
  }
  return out;
}
function autoBox(an) {
  const s = Math.min(1042 / an.width, 1736 / an.height);
  const w = Math.round(an.width * s), h = Math.round(an.height * s);
  return [Math.round(5 + (1042 - w) / 2), Math.round(5 + (1736 - h) / 2), w, h];
}
function pickCenter(band, an, box) {
  const [, , width, height] = box;
  for (const c of [50, 45, 55, 40, 60, 35, 65, 30, 70, 25, 75]) {
    try { subjectGuides(an.width, an.height, width, height, [band[0], band[1], c]); return c; } catch (e) { /* 继续找 */ }
  }
  return 50;
}

/* ---------- 渲染 ---------- */
function blendWaist(img, start) {
  if (!(Number.isInteger(start) && start >= 1040 && start <= 1300)) throw new Error('腰封起始行应在 1040 至 1300 之间');
  const d = img.data;
  for (let y = start; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 4 * (W * y + x), r = d[i], g = d[i + 1], b = d[i + 2];
      if (!d[i + 3]) continue;
      const red = ease((r - 115) / 65) * ease((r - Math.max(g, b) - 35) / 60) * ease((115 - g) / 40);
      const side = Math.min(x, W - 1 - x);
      const w = red * ease((y - start) / (1326 - start)) * ease((side - 18) / 108) * ease((1745 - y) / 82);
      d[i] = Math.round(r + (244 - r) * w);
      d[i + 1] = Math.round(g + (86 - g) * w);
      d[i + 2] = Math.round(b + (68 - b) * w);
    }
  }
}
function maskPendant(img) {
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const side = Math.min(x, W - 1 - x);
      const edge = ease((144 - side) / 46);
      const feather = Math.max(edge, ease((y - 1626) / 60));
      const opacity = y < 158 ? 1 : y < 1220 ? (side < 80 ? 1 : 0) : feather;
      const i = (y * W + x) * 4;
      if (!opacity) { d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 0; }
      else if (opacity < 1) d[i + 3] = Math.round(d[i + 3] * opacity);
    }
  }
}
function applyTextShade(cover, shade) {
  if (!(shade > 0)) return;
  const g = ctx(cover), id = g.getImageData(0, 0, 957, 1278), d = id.data;
  for (let y = 100; y < 653; y++) {
    for (let x = 32; x < 925; x++) {
      const q = Math.pow((x - 478) / 446, 4) + Math.pow((y - 375) / 263, 4);
      const a = Math.round(255 * shade * Math.pow(Math.max(0, 1 - q), 2));
      if (!a) continue;
      const i = (957 * y + x) * 4, af = a / 255;
      d[i] = Math.round(d[i] * (1 - af) + 45 * af);
      d[i + 1] = Math.round(d[i + 1] * (1 - af) + 8 * af);
      d[i + 2] = Math.round(d[i + 2] * (1 - af) + 2 * af);
    }
  }
  g.putImageData(id, 0, 0);
}

/* ---------- 校验（对应 pack.mjs 的 inspect） ---------- */
function inspectPixels(type, img, bytes) {
  const [w, h, limit] = SPECS[type];
  if (img.width !== w || img.height !== h) throw new Error(type + ' 画布错误，要求 ' + w + '×' + h);
  if (bytes > limit) throw new Error(type + ' 文件超出 ' + limit + ' 字节');
  const out = {width: w, height: h, bytes, format: type === 'cover' ? 'jpeg' : 'png'};
  if (type === 'cover') return out;
  const d = img.data;
  let n = 0, blocked = 0, ui = 0, waist = 0, left = w, top = h, right = -1, bottom = -1, opaque = 0, over = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = d[(y * w + x) * 4 + 3];
      if (!a) continue;
      n++;
      if (a >= 64) opaque++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (type === 'bubble' && y >= 96 && y < 312) blocked++;
      if (type === 'pendant') {
        if ((y >= 363 && y < 602 && x >= 189 && x < 863) || Math.hypot(x - 527, y - 1371) < 156) ui++;
        if (y >= 1326 && y < 1626 && x >= 144 && x < 909) waist++;
        if (y < 114 || x < 48 || x >= 1005 || y >= 1698) over++;
      }
    }
  }
  if (!opaque) throw new Error(type + ' 没有可见图案');
  if (n >= w * h) throw new Error(type + ' 没有完全透明像素，请提供真透明的 PNG');
  if (blocked) throw new Error('气泡挂件中间禁区有 ' + blocked + ' 个非透明像素');
  out.bounds = [left, top, right + 1, bottom + 1];
  out.visiblePixels = n;
  if (type === 'bubble') out.forbiddenPixels = blocked;
  else {
    out.outsideBodyPixels = over; out.nearUiPixels = ui; out.waistBoxPixels = waist;
    out.review = [];
    if (!over) out.review.push('图案未越过红包外沿，复核异形效果');
    if (ui) out.review.push('与文字或金币参考范围交叠，在手机上检查');
    if (waist) out.review.push('触及腰封遮挡区外接框，需核对弧线');
  }
  return out;
}
async function decodeBlob(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}); }
  catch (e) { bmp = await createImageBitmap(blob); }
  const c = mk(bmp.width, bmp.height);
  ctx(c).drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  return ctx(c).getImageData(0, 0, c.width, c.height);
}

/* ---------- 状态 ---------- */
const state = {
  raw: null, rawName: '', src: null, srcData: null, an: null,
  p: {mode: 'fit', box: null, matte: '#82271d', matteTouched: false, textShade: 0.25,
      waistOn: false, waistStart: 1180, band: [31, 69, 50], bubble: true, bubbleY: 55,
      bgOn: false, bgTol: 12},
  out: null, busy: false, error: ''
};

function prepareSource() {
  if (!state.raw) return;
  let data = ctx(state.raw).getImageData(0, 0, state.raw.width, state.raw.height);
  if (state.p.bgOn) {
    const copy = new ImageData(new Uint8ClampedArray(data.data), data.width, data.height);
    removeSolidBg(copy, state.p.bgTol);
    data = copy;
  }
  state.srcData = data;
  const c = mk(data.width, data.height);
  ctx(c).putImageData(data, 0, 0);
  state.src = c;
  state.an = analyze(data);
}
function autoParams(resetBox) {
  const an = state.an, p = state.p;
  if (!p.matteTouched) p.matte = edgeColor(an, state.srcData);
  if (resetBox || !p.box) p.box = p.mode === 'fill' ? FULL_BOX.slice() : autoBox(an);
  // 只在换图或切换模式时自动估算主体段；否则会覆盖用户刚拖过的分段值
  if (resetBox || !p.band) {
    const band = estimateBand(an);
    if (band) p.band = [band[0], band[1], pickCenter(band, an, p.box)];
  }
}

/* 渲染全部图层（不编码，用于实时预览） */
function render() {
  const {src, an, p} = state;
  const [left, top, width, height] = p.box;
  if (![left, top, width, height].every(Number.isInteger) || left < 0 || top < 0 || width <= 0 || height <= 0 ||
      left + width > W || top + height > H) throw new Error('定位框越界，必须落在 1053×1746 画布内');

  let obj;
  if (p.mode === 'fill') {
    const core = subjectGuides(an.width, an.height, width, height, p.band);
    obj = fitBands(src, an, width, height, core.sort((a, b) => a[0] - b[0]));
  } else {
    const stretch = width * an.height / (height * an.width);
    if (!(stretch > 0.78 && stretch < 1.23)) throw new Error('轮廓比例离目标太远（' + stretch.toFixed(2) + ' 倍），会挤变形。请改用等比适配，或开启主体分段');
    obj = mk(width, height);
    const g = ctx(obj);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, an.left, an.top, an.width, an.height, 0, 0, width, height);
  }

  const master = mk(W, H), mg = ctx(master);
  mg.imageSmoothingQuality = 'high';
  mg.drawImage(obj, left, top);
  if (p.waistOn) {
    const id = mg.getImageData(0, 0, W, H);
    blendWaist(id, p.waistStart);
    mg.putImageData(id, 0, 0);
  }

  const cover = mk(957, 1278), cg = ctx(cover);
  cg.fillStyle = p.matte;
  cg.fillRect(0, 0, 957, 1278);
  cg.imageSmoothingQuality = 'high';
  cg.drawImage(master, 48, 114, 957, 1278, 0, 0, 957, 1278);
  applyTextShade(cover, p.textShade);

  const pendant = new ImageData(new Uint8ClampedArray(mg.getImageData(0, 0, W, H).data), W, H);
  maskPendant(pendant);

  let bubble = null, strip = null;
  if (p.bubble) {
    const mini = mk(230, 382), mig = ctx(mini);
    mig.imageSmoothingQuality = 'high';
    mig.drawImage(master, 0, 0, 230, 382);
    const bb = mk(480, 384), bg = ctx(bb);
    bg.drawImage(mini, 236, 1);
    strip = mk(720, 264);
    const sg = ctx(strip);
    sg.fillStyle = p.matte;
    sg.fillRect(0, 0, 720, 264);
    sg.drawImage(bb, 0, 60, 480, 264, 228, 0, 480, 264);
    bubble = bg.getImageData(0, 0, 480, 384);
    bubble.data.fill(0, 96 * 480 * 4, 312 * 480 * 4);
  }
  return {master, cover, pendant, bubble, strip};
}

/* ---------- 预览 ---------- */
function paintPreview(out) {
  const cc = $('#cvCover').getContext('2d');
  cc.clearRect(0, 0, 957, 1278);
  cc.drawImage(out.cover, 0, 0);
  $('#cvPendant').getContext('2d').putImageData(out.pendant, 0, 0);
  const bubbleEl = $('#cvBubble');
  bubbleEl.hidden = !out.bubble;
  if (out.bubble) bubbleEl.getContext('2d').putImageData(out.bubble, 0, 0);
  const sc = $('#cvStrip').getContext('2d');
  if (out.strip) sc.drawImage(out.strip, 0, 0);
  else {
    // 与 CSS object-fit:cover + object-position 等价：从封面图里按 bubbleY 取景
    const scale = Math.max(720 / 957, 264 / 1278);
    const srcH = 264 / scale, topY = (1278 - srcH) * state.p.bubbleY / 100;
    sc.drawImage(out.cover, 0, topY, 957, srcH, 0, 0, 720, 264);
  }
}
function liveReport(out) {
  const rows = [];
  const cover = {width: 957, height: 1278};
  rows.push({ok: true, text: '封面图 957×1278 · 上限 500 KB'});
  const pend = inspectPixels('pendant', out.pendant, 0);
  rows.push({ok: true, text: '封面挂件 1053×1746 · 可见像素 ' + pend.visiblePixels.toLocaleString() + ' · 外沿越界 ' + pend.outsideBodyPixels});
  for (const r of pend.review) rows.push({warn: true, text: r});
  if (out.bubble) {
    const bub = inspectPixels('bubble', out.bubble, 0);
    rows.push({ok: true, text: '气泡挂件 480×384 · 可见像素 ' + bub.visiblePixels.toLocaleString() + ' · 中间禁区 ' + bub.forbiddenPixels});
  } else rows.push({warn: true, text: '未生成气泡挂件，聊天预览用封面图取景'});
  void cover;
  return rows;
}

/* ---------- 导出 ---------- */
async function exportZip() {
  const out = state.out, p = state.p;
  if (!out) throw new Error('先上传一张透明母图');
  status('正在编码封面图…');
  const coverBlob = await encodeJpegLimited(out.cover, SPECS.cover[2]);
  status('正在编码封面挂件…');
  const pendantBlob = await encodePngLimited(out.pendant, SPECS.pendant[2]);
  let bubbleBlob = null, stripBlob = null;
  if (out.bubble) {
    status('正在编码气泡挂件…');
    bubbleBlob = await encodePngLimited(out.bubble, SPECS.bubble[2]);
    stripBlob = await jpegBlob(out.strip, 0.95);
  }
  status('正在回读校验…');
  const report = {};
  report.cover = inspectPixels('cover', await decodeBlob(coverBlob), coverBlob.size);
  report.pendant = inspectPixels('pendant', await decodeBlob(pendantBlob), pendantBlob.size);
  if (bubbleBlob) report.bubble = inspectPixels('bubble', await decodeBlob(bubbleBlob), bubbleBlob.size);
  if (stripBlob) report.optional = {width: 720, height: 264, bytes: stripBlob.size, usage: '仅在平台允许更换气泡图时使用'};

  const files = {};
  const put = async (name, blob) => { files[name] = new Uint8Array(await blob.arrayBuffer()); };
  await put('upload/' + NAMES.cover, coverBlob);
  await put('upload/' + NAMES.pendant, pendantBlob);
  if (bubbleBlob) await put('upload/' + NAMES.bubble, bubbleBlob);
  if (stripBlob) await put('optional/bubble-background.jpg', stripBlob);
  files['report.json'] = fflate.strToU8(JSON.stringify(report, null, 2) + '\n');
  files['说明.txt'] = fflate.strToU8(
    '打开 upload 文件夹，把封面图.jpg、封面挂件.png、气泡挂件.png 分别上传到微信后台的同名栏位。' +
    (report.optional ? '另附 optional 气泡背景，需后台支持更换气泡图并符合来源要求。' : '聊天使用独立挂件，后台请按预览选取主图区域。') +
    '请用手机复核遮挡并确认素材授权。本包由「异形红包工坊」网页在本机生成，图片未上传服务器。');
  const zip = fflate.zipSync(files, {level: 0});
  const back = fflate.unzipSync(zip);
  for (const k of Object.keys(files)) {
    const a = files[k], b = back[k];
    if (!b || a.length !== b.length) throw new Error('ZIP 回读校验失败');
  }
  const name = (state.rawName || '异形红包').replace(/\.[^.]+$/, '') + '-红包封面.zip';
  return {blob: new Blob([zip], {type: 'application/zip'}), name, report};
}

/* ---------- 界面 ---------- */
function status(msg, isError) {
  const el = $('#status');
  el.textContent = msg;
  el.dataset.error = isError ? 'true' : 'false';
  const bar = $('#barNote');
  if (bar) bar.textContent = msg.length > 26 ? msg.slice(0, 26) + '…' : msg;
}
function setBusy(v) {
  state.busy = v;
  for (const id of ['#export', '#exportBar', '#share', '#sample']) $(id).disabled = v;
}
let timer = 0;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(refresh, 90);
}
function refresh() {
  if (!state.raw) return;
  try {
    prepareSource();
    autoParams(false);
    const out = render();
    state.out = out;
    state.error = '';
    paintPreview(out);
    renderReport(liveReport(out));
    $('#stageEmpty').hidden = true;
    $('#stageWrap').hidden = false;
    status('预览已更新。导出时会再回读校验一次。');
  } catch (e) {
    state.out = null;
    state.error = e.message;
    renderReport([{err: true, text: e.message}]);
    status(e.message, true);
  }
  syncControls();
}
function renderReport(rows) {
  const ul = $('#report');
  ul.textContent = '';
  for (const r of rows) {
    const li = document.createElement('li');
    li.className = r.err ? 'err' : r.warn ? 'warn' : 'ok';
    li.textContent = (r.err ? '✕ ' : r.warn ? '! ' : '✓ ') + r.text;
    ul.append(li);
  }
}
function syncControls() {
  const p = state.p, an = state.an;
  $('#modeSeg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === p.mode)));
  $('#modeHint').textContent = p.mode === 'fit'
    ? '按原图比例缩放并居中，不拉伸。上下或左右留白由底色补齐。'
    : '铺满 1053×1746 画框，只压缩主体上下的背景，主体保持等比。';
  $('#bandField').hidden = p.mode !== 'fill';
  $('#bandLo').value = p.band[0]; $('#bandHi').value = p.band[1]; $('#bandC').value = p.band[2];
  $('#bandLoOut').textContent = p.band[0] + '%';
  $('#bandHiOut').textContent = p.band[1] + '%';
  $('#bandCOut').textContent = p.band[2] + '%';
  if (p.mode === 'fill' && an) {
    try {
      subjectGuides(an.width, an.height, p.box[2], p.box[3], p.band);
      $('#bandNote').textContent = '主体段保持等比，上下背景按需伸缩。';
      $('#bandNote').dataset.error = 'false';
    } catch (e) {
      $('#bandNote').textContent = e.message;
      $('#bandNote').dataset.error = 'true';
    }
  }
  ['boxL', 'boxT', 'boxW', 'boxH'].forEach((id, i) => {
    if (document.activeElement !== $('#' + id)) $('#' + id).value = (p.box || FULL_BOX)[i];
  });
  $('#matte').value = p.matte;
  $('#matteHex').textContent = p.matte;
  $('#shade').value = p.textShade; $('#shadeOut').textContent = Number(p.textShade).toFixed(2);
  $('#waistOn').checked = p.waistOn; $('#waistField').hidden = !p.waistOn;
  $('#waist').value = p.waistStart; $('#waistOut').textContent = p.waistStart;
  $('#bubbleOn').checked = p.bubble; $('#bubbleField').hidden = !p.bubble;
  $('#bubbleY').value = p.bubbleY; $('#bubbleYOut').textContent = p.bubbleY + '%';
  $('#bgOn').checked = p.bgOn; $('#bgField').hidden = !p.bgOn;
  $('#bgTol').value = p.bgTol; $('#bgTolOut').textContent = p.bgTol;
  $('#export').disabled = !state.out || state.busy;
  $('#exportBar').disabled = !state.out || state.busy;
}
function renderDetect() {
  const an = state.an, box = $('#detect');
  box.textContent = '';
  if (!an) { box.hidden = true; return; }
  box.hidden = false;
  const ratio = an.width / an.height;
  const chips = [
    '原图 ' + an.srcW + '×' + an.srcH,
    '主体 ' + an.width + '×' + an.height,
    '比例 ' + ratio.toFixed(3) + (ratio > 0.48 && ratio < 0.77 ? '（适合异形）' : '（偏' + (ratio > 0.77 ? '宽' : '窄') + '，会留白）'),
    '透明像素 ' + (an.clear / (an.srcW * an.srcH) * 100).toFixed(1) + '%'
  ];
  for (const t of chips) {
    const s = document.createElement('span');
    s.textContent = t;
    box.append(s);
  }
}
async function loadBlob(blob, name) {
  try {
    let bmp;
    try { bmp = await createImageBitmap(blob, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}); }
    catch (e) { bmp = await createImageBitmap(blob); }
    let w = bmp.width, h = bmp.height;
    if (Math.max(w, h) > MAX_SIDE) { const s = MAX_SIDE / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
    const c = mk(w, h), g = ctx(c);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    state.raw = c;
    state.rawName = name || '异形红包';
    const t = $('#thumb');
    t.src = c.toDataURL('image/png');
    t.hidden = false;
    $('#dropTitle').textContent = state.rawName;
    try {
      prepareSource();
      autoParams(true);
      $('#detectErr').hidden = true;
      renderDetect();
      refresh();
    } catch (e) {
      state.out = null;
      $('#detectErr').hidden = false;
      $('#detectErr').textContent = e.message;
      renderDetect();
      status(e.message, true);
      syncControls();
    }
  } catch (e) {
    status('无法解码这张图片，请换 PNG 或 JPG。' + e.message, true);
  }
}
function clearAll() {
  state.raw = null; state.src = null; state.srcData = null; state.an = null; state.out = null;
  $('#thumb').hidden = true;
  $('#dropTitle').textContent = '选择或拖入图片';
  $('#detect').hidden = true;
  $('#detectErr').hidden = true;
  $('#stageEmpty').hidden = false;
  $('#stageWrap').hidden = true;
  renderReport([]);
  status('已清空。');
  syncControls();
}
async function loadSample() {
  setBusy(true);
  status('正在载入示例…');
  try {
    const r = await fetch('sample-master.png');
    if (!r.ok) throw new Error('示例文件缺失');
    await loadBlob(await r.blob(), '示例-橘猫福袋.png');
  } catch (e) {
    status('示例载入失败：' + e.message, true);
  } finally { setBusy(false); syncControls(); }
}
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function doExport() {
  if (!state.out || state.busy) return;
  setBusy(true);
  try {
    const {blob, name, report} = await exportZip();
    state.lastZip = {blob, name};
    saveBlob(blob, name);
    const rows = [];
    for (const [k, v] of Object.entries(report)) {
      if (k === 'optional') { rows.push({ok: true, text: '气泡背景 720×264 · ' + (v.bytes / 1024).toFixed(0) + ' KB'}); continue; }
      const label = {cover: '封面图', pendant: '封面挂件', bubble: '气泡挂件'}[k];
      rows.push({ok: true, text: label + ' ' + v.width + '×' + v.height + ' · ' + (v.bytes / 1024).toFixed(0) + ' KB' + (v.review && v.review.length ? ' · ' + v.review.join('；') : '')});
    }
    renderReport(rows);
    status('已导出 ' + name + '（' + (blob.size / 1024 / 1024).toFixed(2) + ' MB）。解压后按中文文件名上传微信后台。');
    const share = $('#share');
    try {
      const f = new File([blob], name, {type: 'application/zip'});
      share.hidden = !(navigator.canShare && navigator.canShare({files: [f]}));
      share.onclick = () => navigator.share({files: [f], title: name}).catch(() => {});
    } catch (e) { share.hidden = true; }
  } catch (e) {
    status('导出失败：' + e.message, true);
  } finally { setBusy(false); syncControls(); }
}

function switchTab(which) {
  const obj = which === 'object';
  $('#tabObject').setAttribute('aria-selected', String(obj));
  $('#tabPhoto').setAttribute('aria-selected', String(!obj));
  $('#viewObject').hidden = !obj;
  $('#viewPhoto').hidden = obj;
  if (!obj && !$('#photoFrame').src) $('#photoFrame').src = 'photo.html';
}

function init() {
  $('#tabObject').onclick = () => switchTab('object');
  $('#tabPhoto').onclick = () => switchTab('photo');
  $('#drop').onclick = () => $('#file').click();
  $('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadBlob(f, f.name); };
  window.addEventListener('paste', e => { const f = e.clipboardData && e.clipboardData.files[0]; if (f) loadBlob(f, f.name); });
  window.ondragover = e => { e.preventDefault(); document.body.classList.add('drag'); };
  window.ondragleave = () => document.body.classList.remove('drag');
  window.ondrop = e => {
    e.preventDefault();
    document.body.classList.remove('drag');
    if (e.dataTransfer.files[0]) loadBlob(e.dataTransfer.files[0], e.dataTransfer.files[0].name);
  };
  $('#sample').onclick = loadSample;
  $('#clear').onclick = clearAll;
  $('#modeSeg').querySelectorAll('button').forEach(b => b.onclick = () => {
    state.p.mode = b.dataset.mode;
    state.p.box = b.dataset.mode === 'fill' ? FULL_BOX.slice() : autoBox(state.an);
    if (b.dataset.mode === 'fill') {
      const band = estimateBand(state.an);
      if (band) state.p.band = [band[0], band[1], pickCenter(band, state.an, state.p.box)];
    }
    schedule();
  });
  $('#bandAuto').onclick = () => {
    const band = estimateBand(state.an);
    if (!band) { status('没找到明显的主体段，请手动拖三个滑块。', true); return; }
    state.p.band = [band[0], band[1], pickCenter(band, state.an, state.p.box)];
    schedule();
  };
  $('#bandLo').oninput = e => { state.p.band[0] = Number(e.target.value); schedule(); };
  $('#bandHi').oninput = e => { state.p.band[1] = Number(e.target.value); schedule(); };
  $('#bandC').oninput = e => { state.p.band[2] = Number(e.target.value); schedule(); };
  ['boxL', 'boxT', 'boxW', 'boxH'].forEach((id, i) => {
    $('#' + id).oninput = e => {
      const v = Math.round(Number(e.target.value));
      if (!Number.isFinite(v)) return;
      state.p.box[i] = v;
      schedule();
    };
  });
  $('#matte').oninput = e => { state.p.matte = e.target.value; state.p.matteTouched = true; schedule(); };
  $('#matteAuto').onclick = () => { state.p.matte = edgeColor(state.an, state.srcData); state.p.matteTouched = false; schedule(); };
  $('#shade').oninput = e => { state.p.textShade = Number(e.target.value); schedule(); };
  $('#waistOn').onchange = e => { state.p.waistOn = e.target.checked; schedule(); };
  $('#waist').oninput = e => { state.p.waistStart = Number(e.target.value); schedule(); };
  $('#bubbleOn').onchange = e => { state.p.bubble = e.target.checked; schedule(); };
  $('#bubbleY').oninput = e => { state.p.bubbleY = Number(e.target.value); schedule(); };
  $('#bgOn').onchange = e => { state.p.bgOn = e.target.checked; autoParams(true); renderDetect(); schedule(); };
  $('#bgTol').oninput = e => { state.p.bgTol = Number(e.target.value); schedule(); };
  for (const k of ['tLong', 'tClean', 'tOff']) $('#' + k).onchange = e => document.body.classList.toggle(k.slice(1).toLowerCase(), e.target.checked);
  $('#export').onclick = doExport;
  $('#exportBar').onclick = doExport;
  if (/^https?:$/.test(location.protocol)) {
    try {
      if (typeof qrcode === 'function') {
        qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
        const qr = qrcode(0, 'M');
        qr.addData(location.href);
        qr.make();
        $('#qr').innerHTML = qr.createSvgTag(4, 2);
        $('#qrLink').textContent = location.href;
        $('#qrBox').hidden = false;
      }
    } catch (e) { /* 二维码只是便利功能，失败不影响使用 */ }
  }
  syncControls();
}
try { init(); } catch (e) { status('初始化失败：' + e.message, true); console.error(e); }
window.__hongbao = {state, render, exportZip, loadBlob, refresh, SPECS, encodeRgbaPng, encodePalettePng, encodePngLimited, encodeJpegLimited, decodeBlob, inspectPixels};
})();