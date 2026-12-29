#!/usr/bin/env node
// 用无头 Chrome 跑真实页面流程，并把导出结果与 Node 版产物逐像素对比。
// 用法：HONGBAO_WS=/path/to/wechat-hongbao-workspace node verify.mjs
// 说明：需要本地已有上游 Node 工具链（sharp + 参考产物），见 README「验证」一节。
import http from 'node:http';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const WS = process.env.HONGBAO_WS || '/Users/kris/WorkBuddy/2026-12-23-16-41-54';
const SKILL = process.env.HONGBAO_SKILL || join(WS, 'wechat-hongbao/skill/wechat-hongbao');
const require = createRequire(join(SKILL, 'package.json'));
const sharp = require('sharp');
const {unzipSync} = require('fflate');

const TYPES = {png: 'image/png', html: 'text/html; charset=utf-8', js: 'text/javascript', json: 'application/json'};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const map = {
    '/': join(here, 'index.html'),
    '/index.html': join(here, 'index.html'),
    '/photo.html': join(here, 'photo.html'),
    '/sample-master.png': join(here, 'sample-master.png'),
    '/proof-master.png': join(WS, 'hongbao-demo/proof/master.png')
  };
  const file = map[url.pathname];
  if (!file) { res.writeHead(404); res.end('nope'); return; }
  const buf = await fs.readFile(file);
  res.writeHead(200, {'content-type': TYPES[file.split('.').pop()] || 'application/octet-stream'});
  res.end(buf);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

const port = 9300 + Math.floor(Math.random() * 400);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--remote-allow-origins=*',
  '--remote-debugging-port=' + port, '--user-data-dir=/tmp/hb-chrome-' + port,
  '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--window-size=1320,1900', 'about:blank'
], {stdio: 'ignore'});
const watchdog = setTimeout(() => { console.error('超时：验证脚本 240 秒内没跑完'); chrome.kill(); process.exit(2); }, 240000);
const step = msg => console.log('· ' + msg);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(250);
  try {
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    target = list.find(t => t.type === 'page');
  } catch (e) { /* 还没起来 */ }
}
if (!target) { console.error('Chrome 没起来'); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error('WebSocket 连接超时')), 15000);
  ws.onopen = () => { clearTimeout(t); ok(); };
  ws.onerror = e => { clearTimeout(t); no(new Error('WebSocket 连接失败')); };
});
step('已连上 Chrome');
let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const {ok, no} = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? no(new Error(msg.error.message)) : ok(msg.result);
  } else if (msg.method) events.push(msg);
};
ws.onclose = () => { for (const {no} of pending.values()) no(new Error('连接断开')); pending.clear(); };
const send = (method, params = {}) => new Promise((ok, no) => {
  const id = ++seq;
  pending.set(id, {ok, no});
  ws.send(JSON.stringify({id, method, params}));
});
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true});
  if (r.exceptionDetails) throw new Error('页面报错：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', {url: base + '/'});
for (let i = 0; i < 40; i++) {
  if (await evaluate('document.readyState') === 'complete') break;
  await sleep(200);
}
await sleep(300);
step('页面已加载');
const earlyErrors = events.filter(e => e.method === 'Runtime.exceptionThrown')
  .map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
if (earlyErrors.length) console.log('页面初始化异常：', earlyErrors);

const consoleErrors = events.filter(e => e.method === 'Runtime.exceptionThrown')
  .map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);

// 1. 载入与 Node 版完全相同的母图和参数
const loaded = await evaluate(`(async () => {
  const blob = await (await fetch('/proof-master.png')).blob();
  await window.__hongbao.loadBlob(blob, 'proof-master.png');
  const s = window.__hongbao.state;
  return {hasAn: !!s.an, an: s.an && {left: s.an.left, top: s.an.top, width: s.an.width, height: s.an.height}, err: s.error};
})()`);
console.log('载入：', JSON.stringify(loaded));

const result = await evaluate(`(async () => {
  const s = window.__hongbao.state;
  s.p.mode = 'fill';
  s.p.box = [5, 5, 1042, 1736];
  s.p.matte = '#82271d';
  s.p.matteTouched = true;
  s.p.textShade = 0.25;
  s.p.waistOn = true;
  s.p.waistStart = 1180;
  s.p.band = [31, 69, 50];
  s.p.bubble = false;
  window.__hongbao.refresh();
  if (s.error) return {error: s.error};
  const t0 = performance.now();
  const {blob, name, report} = await window.__hongbao.exportZip();
  const ms = Math.round(performance.now() - t0);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return {name, ms, bytes: buf.length, report, zip: btoa(bin)};
})()`);
if (result.error) { console.error('页面报错：', result.error); process.exit(1); }
console.log('导出：', result.name, (result.bytes / 1024).toFixed(0) + ' KB', result.ms + ' ms');
console.log('报告：', JSON.stringify(result.report));

// 2. 与 Node 产物逐像素对比
const files = unzipSync(Buffer.from(result.zip, 'base64'));
const ref = join(WS, 'hongbao-demo/proof/result/upload');
const cmp = async (type, mine, theirs) => {
  const a = await sharp(mine).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const b = await sharp(theirs).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    return {type, ok: false, note: `尺寸不同 ${a.info.width}×${a.info.height} vs ${b.info.width}×${b.info.height}`};
  }
  // alpha 单独比；RGB 只在双方都不透明的像素上比（透明处 RGB 无意义）
  let aSum = 0, aBad = 0, rgbSum = 0, rgbN = 0, rgbMax = 0;
  for (let p = 0; p < a.data.length; p += 4) {
    const da = Math.abs(a.data[p + 3] - b.data[p + 3]);
    aSum += da; if (da > 8) aBad++;
    if (a.data[p + 3] >= 250 && b.data[p + 3] >= 250) {
      for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[p + c] - b.data[p + c]); rgbSum += d; if (d > rgbMax) rgbMax = d; }
      rgbN += 3;
    }
  }
  const alphaMean = +(aSum / (a.data.length / 4)).toFixed(3);
  const rgbMean = +(rgbSum / Math.max(1, rgbN)).toFixed(2);
  return {
    type, ok: alphaMean < 2 && aBad < a.data.length / 4 * 0.02 && rgbMean < 4,
    alphaMean, alphaOver8Px: aBad, rgbMean, rgbMax,
    mineBytes: mine.length, refBytes: theirs.length
  };
};
const rows = [];
for (const name of ['封面图.jpg', '封面挂件.png']) {
  if (!files['upload/' + name]) { rows.push({type: name, ok: false, note: 'ZIP 里缺少 ' + name}); continue; }
  rows.push(await cmp(name, Buffer.from(files['upload/' + name]), await fs.readFile(join(ref, name))));
}
console.log('ZIP 文件清单：', Object.keys(files).join(', '));
console.log('对比：');
for (const r of rows) console.log(' ', JSON.stringify(r));

const refReport = JSON.parse(await fs.readFile(join(WS, 'hongbao-demo/proof/result/report.json'), 'utf8'));
const mine = result.report;
console.log('bounds 对比：mine', JSON.stringify(mine.pendant.bounds), 'ref', JSON.stringify(refReport.pendant.bounds));
console.log('可见像素：mine', mine.pendant.visiblePixels, 'ref', refReport.pendant.visiblePixels);
console.log('越界像素：mine', mine.pendant.outsideBodyPixels, 'ref', refReport.pendant.outsideBodyPixels);

// 3. 顺手截一张图
await evaluate(`(async()=>{ window.__hongbao.refresh(); })()`);
await sleep(400);
const shot = await send('Page.captureScreenshot', {format: 'jpeg', quality: 80});
await fs.writeFile('/tmp/hongbao-web-desktop.jpg', Buffer.from(shot.data, 'base64'));
await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 1500, deviceScaleFactor: 2, mobile: true});
await sleep(400);
const shot2 = await send('Page.captureScreenshot', {format: 'jpeg', quality: 80});
await fs.writeFile('/tmp/hongbao-web-mobile.jpg', Buffer.from(shot2.data, 'base64'));

console.log('页面异常：', consoleErrors.length ? consoleErrors : '无');
clearTimeout(watchdog);
ws.close();
chrome.kill();
server.close();
const bad = rows.filter(r => !r.ok);
process.exit(bad.length ? 1 : 0);
