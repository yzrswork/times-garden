// 試作12: 単細胞40系統を並べた絵（コンタクトシート）と、案ごとに絵が変わった系統の数。
// 使い方: node prototypes/look-spread/contact.mjs [案 ...]   （既定: real A。先に run.mjs で out/ を作る）
// 絵は本番の viewer/cell.mjs（cellSVG）をそのまま使う。Chromium（Playwright）で PNG に書き出す。
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { cellSVG } from '../../viewer/cell.mjs';
import { bodyHSL } from '../../viewer/palette.mjs';

const ORDER = ['real', 'base', 'A', 'B', 'C', 'D'];
const SHEETS = process.argv.slice(2).length ? process.argv.slice(2) : ['real', 'A'];
const OUT = new URL('./sample/', import.meta.url);
const load = n => JSON.parse(readFileSync(new URL('out/' + n + '.json', import.meta.url), 'utf8'));
const data = Object.fromEntries(ORDER.map(n => [n, load(n)]));
const world = { star: data.real.main.star, gravity: data.real.main.gravity };
const svg = (e, size = 360) => cellSVG(e, world, { size });

// 1. 絵が本番から変わった系統の数（系統の id で比べる。系統の集合は全案で同じ）
const realSvg = new Map(data.real.main.entries.map(e => [e.id, svg(e)]));
const changed = {};
for (const n of ORDER) {
  const ids = data[n].main.entries.map(e => e.id);
  const same = ids.length === realSvg.size && ids.every(id => realSvg.has(id));
  const diff = data[n].main.entries.filter(e => svg(e) !== realSvg.get(e.id)).length;
  changed[n] = { same, diff, n: ids.length };
}

// 2. 大きさの段階で絵が変わるか（変わらなければ、大きさの差は絵に出ていない）
const sizeInvariant = data.real.main.entries.every(e => svg(e) === svg({ ...e, sizeStep: 5 }));

// 3. 絵の色（描く色相）の一覧。同じ星の中で、色の候補がどこから来るか
const hueOf = e => bodyHSL(world.star, e.look, e.color.light).h;

console.log('案ごとの、本番から絵が変わった系統（主役 40系統、同じ id で比べる）:');
for (const n of ORDER) console.log(`  ${n}: ${changed[n].diff}/${changed[n].n} 系統`);
console.log(`大きさの段階 0 と 5 で絵が変わるか: ${sizeInvariant ? '変わらない（大きさは絵に出ない）' : '変わる'}`);

// 4. 並べた絵
const PAT = { stripes: 'しま', spots: '斑点', bands: '帯', glow: '光る', plain: '無地' };
const page = (n) => {
  const entries = data[n].main.entries;
  const cards = entries.map(e => {
    const L = e.look;
    return `<figure><div class="art">${svg(e)}</div>`
      + `<figcaption>id${e.id}<br>${PAT[L.pattern] ?? L.pattern}・${e.hab === 'land' ? '陸' : '海' + (L.depth ? '（' + L.depth + '）' : '')}`
      + `<br>drift ${L.drift ?? 0}・色相 ${hueOf(e)}・${L.asym ? '非対称' : '左右対称'}</figcaption></figure>`;
  }).join('');
  const title = { real: '本番（いまのきまり）', base: '検査（置き換え版）', A: 'A 色味のずれ', B: 'B 左右の非対称', C: 'C 大きさ', D: 'D A+B+C' }[n];
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><body><style>
    body { margin:0; padding:18px; background:#0a0f16; color:#e3edf5;
      font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif; }
    h1 { font-size:15px; letter-spacing:.1em; margin:0 0 4px; }
    .sub { margin:0 0 14px; font-size:11px; color:#86979f; font-family:ui-monospace,Menlo,monospace; }
    .grid { display:grid; grid-template-columns:repeat(8, 190px); gap:10px; }
    figure { margin:0; background:#121a24; border:1px solid rgba(255,255,255,.07); border-radius:10px; overflow:hidden; }
    .art { line-height:0; } .art svg { width:100%; height:auto; display:block; }
    figcaption { padding:5px 7px 7px; font-size:9.5px; line-height:1.5; color:#86979f; font-variant-numeric:tabular-nums; }
  </style>
  <h1>試作12 ${title} — 単細胞の絵（viewer/cell.mjs）</h1>
  <p class="sub">#${data[n].main.issueNo} ・ 生きている単細胞 ${entries.length}系統 ・ 青白い恒星 / 重力${world.gravity}倍 ・ 本番から絵が変わった系統 ${changed[n].diff}/${changed[n].n}</p>
  <div class="grid">${cards}</div></body></html>`;
};

mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
for (const n of SHEETS) {
  const p = await browser.newPage({ viewport: { width: 1660, height: 1000 }, deviceScaleFactor: 1 });
  await p.setContent(page(n), { waitUntil: 'networkidle' });
  const file = new URL('contact-' + n + '.png'  /* 撮ったあと webp に変換して sample/ に置いた */, OUT);
  await p.screenshot({ path: file.pathname, fullPage: true });
  console.log('書き出し:', file.pathname);
  await p.close();
}
await browser.close();
