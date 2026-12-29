#!/usr/bin/env node
// 把 src 下的模板、样式、脚本和两个 vendor 库内联成单个 index.html。
import fs from 'node:fs/promises';

const root = new URL('./', import.meta.url);
const read = p => fs.readFile(new URL('src/' + p, root), 'utf8');

const [tpl, css, js, lib, qr, lic] = await Promise.all([
  read('index.template.html'), read('style.css'), read('app.js'),
  read('vendor/fflate.umd.js'), read('vendor/qrcode.js'), read('vendor/fflate.LICENSE')
]);

const fields = {
  css,
  lib: '/* fflate 0.8.2 — MIT\n' + lic.trim() + '\n*/\n' + lib,
  qr: '/* qrcode-generator 2.0.4 — MIT, Copyright 2016 Kazuhiko Arase */\n' + qr,
  js
};
const page = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in fields ? fields[k] : m));
if (/\{\{\w+\}\}/.test(page)) throw new Error('模板里还有未替换的占位符');

await fs.writeFile(new URL('index.html', root), page);
console.log('index.html', (Buffer.byteLength(page) / 1024).toFixed(0) + ' KB');
