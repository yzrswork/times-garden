// 試作13 の確認: 試作10 と試作13 を同じ時刻で撮り、左右に並べた比べ絵を作る。同じ時刻の2回の描画が一致するかも見る。
//   node prototypes/hero-polish/compare.mjs [出力先] [--t=3] [--only=2388,c2820,2351] [--crop]
// 出力: cmp-<主役>.webp（左が試作10、右が試作13）、--crop で主役のまわりを等倍で切り出した比べ絵も。
// 撮影は Chromium（ヘッドレス、ソフトウェア描画）、390x844、deviceScaleFactor 2。
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const args = process.argv.slice(2);
const out = resolve(args.find(a => !a.startsWith('--')) ?? join(ROOT, 'prototypes/hero-polish/out'));
const T = Number(args.find(a => a.startsWith('--t='))?.slice(4) ?? 3);
const crop = args.includes('--crop');
const motion = args.find(a => a.startsWith('--motion='))?.slice(9).split(',').map(Number);   // 試作13 だけを2つの時刻で撮り、窓のまわりを並べる（動きの確認）
const live = Number(args.find(a => a.startsWith('--live='))?.slice(7) ?? 0);   // 動かしたまま N 秒待って撮る（解像度の自動調整が効いたあとの見え方）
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
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));

async function open(dir, q, t) {
  if (live) {   // 動かしたまま撮る（時刻はそろわない。見え方の比べだけ）
    await page.goto(`${base}/prototypes/${dir}/index.html?debug${q ? '&' + q : ''}`);
    await page.waitForTimeout(live * 1000);
    return;
  }
  await page.goto(`${base}/prototypes/${dir}/index.html?t=${t}${q ? '&' + q : ''}`);
  await page.waitForFunction(() => document.body.dataset.frozen === '1' || document.getElementById('err').textContent, null, { timeout: 90000 });
  const err = await page.textContent('#err');
  if (err) throw new Error(`${dir} ${q}: ${err}`);
  await page.waitForTimeout(300);
}

for (const key of only) {
  const q = SUBJECTS[key] ?? key;
  if (motion) {
    const fs = [];
    for (const t of motion) { await open('hero-polish', q, t); const f = join(out, `motion-${key}-t${t}.png`); await page.screenshot({ path: f }); fs.push(f); }
    execFileSync('python3', ['-c', `
from PIL import Image, ImageDraw
import sys
box = (20, 296, 760, 1050)
ims = [Image.open(f).convert('RGB').crop(box) for f in sys.argv[2:]]
im = Image.new('RGB', (740 * len(ims) + 16 * (len(ims) - 1), 754), (0, 0, 0))
for i, c in enumerate(ims): im.paste(c, (i * 756, 0))
im.save(sys.argv[1], 'WEBP', quality=90, method=6)
`, join(out, `motion-${key}.webp`), ...fs]);
    console.log(`${key}: 時刻 ${motion.join('、')} を並べた`);
    continue;
  }
  const files = [];
  for (const dir of ['hero-screen', 'hero-polish']) {
    await open(dir, q, T);
    const f = join(out, `${dir}-${key}-t${T}.png`);
    await page.screenshot({ path: f });
    files.push(f);
  }
  const py = `
from PIL import Image, ImageDraw
import sys
a, b = Image.open(sys.argv[1]).convert('RGB'), Image.open(sys.argv[2]).convert('RGB')
w, h = a.size
im = Image.new('RGB', (w * 2 + 16, h), (0, 0, 0)); im.paste(a, (0, 0)); im.paste(b, (w + 16, 0))
im.save(sys.argv[3], 'WEBP', quality=88, method=6)
if sys.argv[4] == '1':
    box = (20, 296, 760, 1050)   # 窓のまわり（デバイスのピクセル）
    ca, cb = a.crop(box), b.crop(box)
    im2 = Image.new('RGB', (740 * 2 + 16, 754), (0, 0, 0)); im2.paste(ca, (0, 0)); im2.paste(cb, (756, 0))
    im2.save(sys.argv[3].replace('.webp', '-lens.webp'), 'WEBP', quality=90, method=6)
`;
  if (live) {
    execFileSync('python3', ['-c', py, files[0], files[1], join(out, `live-${key}.webp`), crop ? '1' : '0']);
    continue;
  }
  // 同じ時刻の2回の描画（試作13）
  const grab = async () => { await open('hero-polish', q, T); return page.evaluate(() => document.getElementById('gl').toDataURL('image/png')); };
  const a = await grab(), b = await grab();
  console.log(`${key}: 同じ時刻の2回の描画は${a === b ? '一致' : '不一致'}（${a.length} 文字の PNG）`);
  execFileSync('python3', ['-c', py, files[0], files[1], join(out, `cmp-${key}.webp`), crop ? '1' : '0']);
}
console.log(errors.length ? errors.join('\n') : 'コンソールのエラーと警告: なし');
await browser.close();
server.close();
