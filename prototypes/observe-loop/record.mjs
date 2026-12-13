// 試作11 の反応を動画（webm）で撮る: 目（すぐもう1回）→ 体（すぐもう1回）→ まわり（火のある場面は崖の火、無ければ地面）→ 空 → 観察ノート。
//   node prototypes/observe-loop/record.mjs 出力先 [c2820]
// ヘッドレスはソフトウェア描画なので、動きのなめらかさは実機の目安にならない。mp4 にするなら ffmpeg で変換する
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const [out, subject = ''] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp' };
const server = createServer(async (req, res) => { const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); const f = join(ROOT, p); if (!f.startsWith(ROOT)) { res.writeHead(403).end(); return; } try { res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(await readFile(f)); } catch { res.writeHead(404).end(); } }).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, recordVideo: { dir: out, size: { width: 390, height: 844 } } });
const page = await ctx.newPage();
await page.goto(`${base}/prototypes/observe-loop/index.html?fresh${subject ? '&subject=' + subject : ''}`);
await page.waitForFunction(() => window.__tg?.map, null, { timeout: 60000 });
await page.waitForTimeout(2200);
const m = await page.evaluate(() => { const m = window.__tg.map; return { face: m.faceP, core: m.coreP, coreR: m.coreR, lens: m.lens, R: m.R }; });
const U = (u, v) => [m.lens[0] + u * m.R, m.lens[1] + v * m.R];
const taps = [m.face, [m.core[0] + m.coreR * 0.45, m.core[1] + m.coreR * 0.2], subject === 'c2820' ? U(-0.8, 0.08) : U(0.2, 0.62), U(0.35, -0.62)];
// 目と体は、2回目を 0.3 秒後に重ねる（連打は弱い反応で、記録もしない）
for (const [k, [x, y]] of taps.entries()) {
  await page.mouse.click(x, y);
  if (k < 2) { await page.waitForTimeout(300); await page.mouse.click(x, y); }
  await page.waitForTimeout(2300);
}
await page.click('#note-btn'); await page.waitForTimeout(1500);
const v = page.video(); await ctx.close(); console.log(await v.path());
await browser.close(); server.close();
