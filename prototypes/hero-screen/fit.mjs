// 試作10・11 の配置の確認: いろいろな画面の高さで、観測窓が上の計器や名札とぶつからないか、絵が縦に伸びていないかを見る。
//   node prototypes/hero-screen/fit.mjs [出力先]
// 2026-12-13 Owner の実機（iPhone の Safari、375×667 で上下の帯あり）で、窓が計器と名札に重なり、絵が縦に伸びていた。
// - 重なり: 窓の大きさを幅だけで決めていたため。背の低い画面（375×500 など）で窓の上端が計器の下端より上、下端が名札の上端より下になる。
// - 伸び: 描画の canvas の高さを 100vh にしていた。iOS の Safari では 100vh が見えている高さ（innerHeight）より大きく、
//   描く絵の大きさ（innerHeight から決めていた）と表示の大きさがずれる。Chromium では 100vh と innerHeight が同じなので、
//   canvas の高さを 120vh にしてその状態をまねる（描いた絵の縦横比が、表示の縦横比と同じかを見る）。
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const out = resolve(process.argv[2] ?? join(ROOT, 'prototypes/hero-screen/out/fit'));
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

// 画面の大きさ（CSS px）: iPhone SE の Safari（帯あり、帯なし）、iPhone 14 の Safari、全画面の 390×844 と Pixel 7
const VIEWS = [[375, 500], [375, 548], [390, 664], [390, 844], [412, 839]];
const PAGES = [['hero', '/prototypes/hero-screen/index.html'], ['observe', '/prototypes/observe-loop/index.html?fresh&subject=c2820']];
let fails = 0;
for (const [name, path] of PAGES) {
  for (const [w, h] of VIEWS) {
    for (const tall of [false, true]) {   // tall: canvas を 120vh にして iOS の Safari をまねる
      if (tall && h !== 548) continue;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', e => errs.push(e.message));
      if (tall) await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style'); s.textContent = '#gl { height: 120vh !important; bottom: auto !important; }'; document.head.append(s);
      }));
      await page.goto(base + path);
      await page.waitForFunction(() => document.body.classList.contains('ready') || document.getElementById('err')?.textContent, null, { timeout: 60000 });
      await page.waitForTimeout(2800);   // 入場の動き（名札が下から上がる）が終わるまで
      const m = await page.evaluate(() => {
        const R = s => { const e = document.querySelector(s); if (!e || getComputedStyle(e).display === 'none') return null; const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; };
        const cv = document.getElementById('gl');
        return { hud: R('.hud'), lens: R('#lens'), plate: R('.plate'), news: R('.news'), nav: R('nav'),
          buf: [cv.width, cv.height], css: [cv.clientWidth, cv.clientHeight], err: document.getElementById('err')?.textContent ?? '' };
      });
      const bad = [];
      if (m.err) bad.push('エラー表示: ' + m.err);
      if (m.lens.t < m.hud.b - 0.5) bad.push(`窓の上端 ${m.lens.t.toFixed(0)} が計器の下端 ${m.hud.b.toFixed(0)} より上`);
      if (m.lens.b + 10 > m.plate.t + 0.5) bad.push(`窓の下端+札 ${(m.lens.b + 10).toFixed(0)} が名札の上端 ${m.plate.t.toFixed(0)} より下`);
      if (m.news && m.plate.b > m.news.t + 0.5) bad.push('名札と出来事が重なる');
      if (m.plate.b > (m.news?.t ?? m.nav.t) + 0.5 && !m.news) bad.push('名札と下のタブが重なる');
      const aBuf = m.buf[0] / m.buf[1], aCss = m.css[0] / m.css[1];
      if (Math.abs(aBuf / aCss - 1) > 0.02) bad.push(`絵の縦横比 ${aBuf.toFixed(3)} が表示の縦横比 ${aCss.toFixed(3)} と違う（縦に ${(aBuf / aCss).toFixed(2)} 倍に伸びる）`);
      if (errs.length) bad.push('pageerror: ' + errs.join(' | '));
      const tag = `${name}-${w}x${h}${tall ? '-120vh' : ''}`;
      await page.screenshot({ path: join(out, `${tag}.png`) });
      console.log(`${bad.length ? '失敗' : 'ok  '} ${tag}: 窓 ${m.lens.w.toFixed(0)}px（${m.lens.t.toFixed(0)}〜${m.lens.b.toFixed(0)}）計器の下端 ${m.hud.b.toFixed(0)} 名札 ${m.plate.t.toFixed(0)}〜${m.plate.b.toFixed(0)} 出来事 ${m.news ? m.news.t.toFixed(0) : 'なし'}${bad.length ? '\n     ' + bad.join('\n     ') : ''}`);
      fails += bad.length ? 1 : 0;
      await ctx.close();
    }
  }
}
console.log(fails ? `失敗 ${fails} 件` : 'すべて ok');
await browser.close();
server.close();
process.exitCode = fails ? 1 : 0;
