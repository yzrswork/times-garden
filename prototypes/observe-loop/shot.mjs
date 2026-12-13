// 試作11 の確認: 主役の目、体、まわりに順に触れ、反応の瞬間と記録の札と、観察ノートのシートを撮る。
//   node prototypes/observe-loop/shot.mjs [出力先] [--subject=c2820]
// 反応は実時間で動くので、撮るのは「触ってから約 N ms 後」の目安の1枚（画素の一致は求めない）。
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const args = process.argv.slice(2);
const out = resolve(args.find(a => !a.startsWith('--')) ?? join(ROOT, 'prototypes/observe-loop/out'));
const subject = args.find(a => a.startsWith('--subject='))?.slice(10);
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: false });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
const tag = subject ? '-' + subject : '';
await page.goto(`${base}/prototypes/observe-loop/index.html?fresh${subject ? '&subject=' + subject : ''}`);
await page.waitForFunction(() => document.body.dataset.ready === '1' || document.getElementById('err').textContent, null, { timeout: 60000 });
await page.waitForFunction(() => window.__tg?.map, null, { timeout: 60000 });   // 最初の1フレームが描かれるまで
await page.waitForTimeout(2600);
await page.screenshot({ path: join(out, `0-idle${tag}.png`) });
const map = await page.evaluate(() => { const m = window.__tg.map; return { face: m.faceP, core: m.coreP, coreR: m.coreR, lens: m.lens, R: m.R }; });
const shots = [
  ['1-eye', map.face, 750],
  ['2-body', [map.core[0] + map.coreR * 0.45, map.core[1] + map.coreR * 0.2], 450],
  // まわり: 火のある場面は崖の火（窓の座標 u = (-0.8, 0.08)）、無ければ地面。そのあと空
  subject === 'c2820' ? ['3-fire', [map.lens[0] - map.R * 0.8, map.lens[1] + map.R * 0.08], 700] : ['3-ground', [map.lens[0] + map.R * 0.2, map.lens[1] + map.R * 0.62], 700],
  ['3b-sky', [map.lens[0] + map.R * 0.35, map.lens[1] - map.R * 0.62], 700],
];
for (const [name, [x, y], wait] of shots) {
  await page.mouse.click(x, y);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(out, `${name}${tag}.png`) });
  await page.waitForTimeout(2400);
}
// 同じ場所をもう一度: 次の行が記録される（目は2行ある）
await page.mouse.click(map.face[0], map.face[1]);
await page.waitForTimeout(750);
await page.screenshot({ path: join(out, `4-eye-again${tag}.png`) });
await page.waitForTimeout(600);
await page.click('#note-btn');
await page.waitForTimeout(600);
await page.screenshot({ path: join(out, `5-notes${tag}.png`) });
console.log('記録:', await page.textContent('#note-btn'));
console.log(errors.length ? errors.join('\n') : 'コンソールのエラーと警告: なし');
await browser.close();
server.close();
