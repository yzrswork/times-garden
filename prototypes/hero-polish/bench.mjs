// 試作13 の負荷の比べ: 試作10 と試作13 を同じ条件で測る。
//   node prototypes/hero-polish/bench.mjs [--n=20] [--only=2388,c2820,2351] [--runs=hero-screen:0,hero-polish:0]
// 測るもの（主役ごと、解像度の段ごと）:
//   - 1フレームの描画時間の中央値: frame() を直接呼び、1画素を読み戻して描き終わるのを待つ（ヘッドレス Chromium、ソフトウェア描画）。
//     実機の GPU の目安にはならない。同じ機械で並べた相対の比べとしてだけ使う
//   - 1フレームの描画呼び出し数（drawArrays の回数）と、パスごとの描画ピクセル数（ビューポート、試作13 は切り抜き（scissor）の面積）
// 焼き置き（試作13 の bake）は解像度が変わったときだけなので、毎フレームの数には入れず、別に1回の時間を出す。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const args = process.argv.slice(2);
const N = Number(args.find(a => a.startsWith('--n='))?.slice(4) ?? 20);
const SUBJECTS = { 2388: '', c2820: 'subject=c2820', 2351: 'id=2351' };
const only = args.find(a => a.startsWith('--only='))?.slice(7).split(',') ?? Object.keys(SUBJECTS);
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(ROOT, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
await page.addInitScript(() => {
  globalThis.TG_NO_AUTOSTART = true;
  // 描画呼び出しとビューポートを記録する（どちらの試作のコードも変えずに数える）
  const P = WebGL2RenderingContext.prototype, vp = P.viewport, da = P.drawArrays;
  globalThis.__draws = [];
  P.viewport = function (x, y, w, h) { this.__vp = [w, h]; return vp.call(this, x, y, w, h); };
  P.drawArrays = function (...a) { globalThis.__draws.push(this.__vp ? this.__vp[0] * this.__vp[1] : 0); return da.apply(this, a); };
});

async function run(dir, q, steps) {
  await page.goto(`${base}/prototypes/${dir}/index.html?${q}`);
  return page.evaluate(async ({ dir, N, steps }) => {
    const m = await import(`/prototypes/${dir}/hero.mjs`);
    const tb = performance.now();
    const c = await m.setup();
    const r = c.r, gl = r.gl, px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    sync();
    const setupMs = performance.now() - tb;
    for (let i = 0; i < steps; i++) r.adapt(2100, 20);   // 解像度を1段ずつ下げる（試作10 は 1 → 0.75 → 0.5）
    let bakeMs = null;
    if (dir.startsWith('hero-polish')) { const t0 = performance.now(); r.rebake(); sync(); bakeMs = performance.now() - t0; }
    for (let i = 0; i < 3; i++) { r.frame(3 + i / 30, 1); sync(); }
    const ms = [];
    let draws = 0, pxs = [], st = null;
    for (let i = 0; i < N; i++) {
      globalThis.__draws = [];
      const t0 = performance.now();
      r.frame(3.1 + i / 30, 1); sync();
      ms.push(performance.now() - t0);
      if (i === 0) { draws = globalThis.__draws.length; pxs = [...globalThis.__draws]; st = r.stats ? JSON.parse(JSON.stringify(r.stats)) : null; }
    }
    ms.sort((a, b) => a - b);
    return { med: ms[ms.length >> 1], min: ms[0], max: ms.at(-1), draws, pxs, st, scale: r.scale, level: r.level ?? null, cre: r.creScale ?? null, canvas: [gl.canvas.width, gl.canvas.height], setupMs, bakeMs };
  }, { dir, N, steps });
}

const fmt = n => (n / 1e6).toFixed(2) + 'M';
const rows = [];
for (const key of only) {
  const q = SUBJECTS[key] ?? key;
  // --runs=dir:段,dir:段 で測る組を指定できる（例: 1回目のコードを一時的に別の名前で置いて、同じ回に交互に測る）
  const runs = args.find(x => x.startsWith('--runs='))?.slice(7).split(',').map(x => { const [d, n] = x.split(':'); return [d, Number(n)]; })
    ?? [['hero-screen', 0], ['hero-polish', 0], ['hero-screen', 2], ['hero-polish', 1], ['hero-polish', 2], ['hero-polish', 3], ['hero-polish', 4]];
  for (const [dir, steps] of runs) {
    const r = await run(dir, q, steps);
    const tag = dir === 'hero-screen' ? `試作10 x${r.scale}` : `${dir === 'hero-polish' ? '試作13' : dir} 段${r.level}（画面 x${r.scale}、主役 x${r.cre}）`;
    const total = r.pxs.reduce((a, b) => a + b, 0);
    let detail;
    if (r.st) detail = Object.entries(r.st.px).map(([k, v]) => `${k} ${fmt(v)}`).join('、');
    else { const names = ['生き物', '場面', '明るいところ', 'ぼかし', 'ぼかし', 'ぼかし', 'ぼかし', '合成']; const by = {}; r.pxs.forEach((v, i) => { by[names[i] ?? i] = (by[names[i] ?? i] ?? 0) + v; }); detail = Object.entries(by).map(([k, v]) => `${k} ${fmt(v)}`).join('、'); }
    const pxTotal = r.st ? Object.values(r.st.px).reduce((a, b) => a + b, 0) : total;
    rows.push({ key, tag, med: r.med.toFixed(1), min: r.min.toFixed(1), max: r.max.toFixed(1), draws: r.draws, px: fmt(pxTotal), detail, canvas: r.canvas.join('x'), bake: r.bakeMs?.toFixed(0) ?? '-' });
    console.log(`${key}\t${tag}\t中央 ${r.med.toFixed(1)}ms（${r.min.toFixed(1)}〜${r.max.toFixed(1)}）\t描画 ${r.draws}回\t${fmt(pxTotal)}px（${detail}）\tcanvas ${r.canvas.join('x')}\t焼き置き ${r.bakeMs?.toFixed(0) ?? '-'}ms`);
  }
}
console.log(errors.length ? errors.join('\n') : 'コンソールのエラーと警告: なし');
await browser.close();
server.close();
