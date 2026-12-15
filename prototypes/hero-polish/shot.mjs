// 試作13 の確認（試作10 の shot.mjs を写して、撮る先を試作13 にした）: 静的サーバーを立て、Chromium で撮る。
//   node prototypes/hero-polish/shot.mjs [出力先ディレクトリ] [--id=系統 | --subject=c2820] [--q=q=4] [--perf]
// 撮るもの: 入場の途中（0.5秒）と落ち着いた姿（3秒、6秒）、比べ用にいまの本番の最初の画面。
// --perf はアニメーションを3秒回し、1フレームの中央値を出す（ヘッドレスはソフトウェア描画なので実機の目安にはならない）。
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const args = process.argv.slice(2);
const out = resolve(args.find(a => !a.startsWith('--')) ?? join(ROOT, 'prototypes/hero-polish/out'));
const id = args.find(a => a.startsWith('--id='))?.slice(5);
const subject = args.find(a => a.startsWith('--subject='))?.slice(10);
const perf = args.includes('--perf');
const big = args.includes('--big');
const extra = args.find(a => a.startsWith('--q='))?.slice(4) ?? '';   // 例: --q=q=4 で品質の段を4に固定
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(ROOT, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
// 撮影の読み出しで出る GPU の性能警告（ReadPixels）は数えない
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));

const q = (id ? `&id=${id}` : '') + (subject ? `&subject=${subject}` : '') + (big ? '&big' : '') + (extra ? '&' + extra : '');
const tag = (id ? '-' + id : subject ? '-' + subject : '') + (big ? '-big' : '') + (extra ? '-' + extra.replace(/[^a-z0-9]+/gi, '') : '');
for (const t of [0.5, 3, 6]) {
  await page.goto(`${base}/prototypes/hero-polish/index.html?t=${t}${q}`);
  await page.waitForFunction(() => document.body.dataset.frozen === '1' || document.getElementById('err').textContent, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `hero-t${t}${tag}.png`) });
}
// 同じ時刻を2回描いて、画素が一致するか（描画も (状態, 時刻) の関数になっているか）
{
  const grab = async () => {
    await page.goto(`${base}/prototypes/hero-polish/index.html?t=3${q}`);
    await page.waitForFunction(() => document.body.dataset.frozen === '1', null, { timeout: 60000 });
    return page.evaluate(() => document.getElementById('gl').toDataURL('image/png'));
  };
  const a = await grab(), b = await grab();
  console.log(`同じ時刻の2回の描画: ${a === b ? '一致' : '不一致'}（${a.length} 文字の PNG）`);
}
if (perf) {
  await page.goto(`${base}/prototypes/hero-polish/index.html?debug${q}`);
  await page.waitForTimeout(4000);
  const ms = await page.evaluate(() => new Promise(res => {
    const a = []; let p = performance.now();
    const f = now => { a.push(now - p); p = now; if (a.length < 90) requestAnimationFrame(f); else res(a.sort((x, y) => x - y)[45]); };
    requestAnimationFrame(f);
  }));
  console.log(`1フレームの中央値（ヘッドレス、ソフトウェア描画）: ${ms.toFixed(1)}ms`);
  console.log('debug:', await page.textContent('#debug'));
}
// 比べ: いまの本番の最初の画面
await page.goto(`${base}/index.html`);
await page.waitForSelector('.facts', { timeout: 60000 });
await page.waitForTimeout(500);
await page.screenshot({ path: join(out, 'production-top.png') });

console.log(errors.length ? errors.join('\n') : 'コンソールのエラーと警告: なし');
await browser.close();
server.close();
