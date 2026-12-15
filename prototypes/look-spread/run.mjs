// 試作12: 見た目の重なりを、案ごとに同じ測り方で比べる。
// 使い方: node prototypes/look-spread/run.mjs    （各案を子プロセスで2回ずつ回し、結果が一致するかも確かめる）
//
// 出すもの:
//   - 主役の惑星（#284、単細胞40系統）の表。組み合わせの数、最大の群、重なりの割合、色相と大きさの幅
//   - 合成の惑星（soak-0〜39、各惑星の単細胞がいちばん多かった時点）の中央値と、全体の重なり
//   - 収斂の確認（計算の結果、体の型、本番の look の再現）。どれかが一致しなければ止まる（終了コード1）
//   - results.json（表の数字だけ。生の出力は out/ にある）
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const HERE = new URL('.', import.meta.url);
const ORDER = ['real', 'base', 'A', 'B', 'C', 'D'];
const NAMES = { real: '本番（いまのきまり）', base: '検査（置き換え版）', A: 'A 色味のずれ', B: 'B 左右の非対称', C: 'C 大きさ', D: 'D A+B+C' };

// 同じ案を2回回して、出力が1バイトも違わないかを確かめる
const runOnce = n => execFileSync(process.execPath, [new URL('runner.mjs', HERE).pathname, n], { encoding: 'utf8' });
const data = {}, deterministic = {};
for (const n of ORDER) {
  runOnce(n);
  const a = readFileSync(new URL('out/' + n + '.json', HERE), 'utf8');
  runOnce(n);
  const b = readFileSync(new URL('out/' + n + '.json', HERE), 'utf8');
  deterministic[n] = a === b;
  data[n] = JSON.parse(b);
}

const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const range = a => (a.length ? [Math.min(...a), Math.max(...a)] : [null, null]);
const fmt = (x, d = 0) => (x === null || x === undefined ? '-' : Number(x).toFixed(d));
const KEYS = ['keyBase', 'keyVis', 'keyExt'];

// 1つの図鑑（単細胞の集まり）の指標
function stats(cells) {
  const out = {};
  for (const k of KEYS) {
    const cnt = new Map();
    for (const c of cells) cnt.set(c[k], (cnt.get(c[k]) || 0) + 1);
    const shared = cells.filter(c => cnt.get(c[k]) > 1).length;
    out[k] = { n: cells.length, combos: cnt.size, maxGroup: Math.max(0, ...cnt.values()), shared };
  }
  return out;
}

// 主役の惑星
const main = {};
for (const n of ORDER) {
  const cells = data[n].main.cells;
  const s = stats(cells);
  main[n] = {
    ...s,
    hueDrawn: range(cells.map(c => c.hueDrawn)), hueEngine: range(cells.map(c => c.hueEngine)),
    sizeUm: range(cells.map(c => c.sizeUm)), drift: range(cells.map(c => c.drift)),
    asymOn: cells.filter(c => c.asym).length,
    szLevels: [0, 1, 2, 3, 4].map(i => cells.filter(c => c.szI === i).length),
    distinct: {
      drift: new Set(cells.map(c => c.drift)).size,
      counts: new Set(cells.map(c => `${c.org}|${c.rung}|${c.arc}`)).size,
      hueDrawn: new Set(cells.map(c => c.hueDrawn)).size,
      patterns: new Set(cells.map(c => c.pattern)).size,
      places: new Set(cells.map(c => c.place)).size,
    },
  };
}

// 合成の惑星: 惑星ごとに、いちばん多く単細胞がいた時点の図鑑で数える
const synth = {};
for (const n of ORDER) {
  const snaps = data[n].synth.flatMap(s => s.planets.map(p => p.cells));
  const per = snaps.map(cells => stats(cells));
  const allCells = snaps.flat();
  // 同じ星の中での色相の幅（惑星ごとの最大と最小の差）。星の色が違う惑星どうしは比べない
  const spreads = data[n].synth.flatMap(s => s.planets).filter(p => p.cells.length >= 2)
    .map(p => Math.max(...p.cells.map(c => c.hueDrawn)) - Math.min(...p.cells.map(c => c.hueDrawn)));
  const starCount = { red: 0, yellow: 0, blue: 0 };
  for (const s of data[n].synth) for (const p of s.planets) starCount[p.star]++;
  synth[n] = {
    planets: snaps.length, cellsMed: med(snaps.map(c => c.length)),
    combos: Object.fromEntries(KEYS.map(k => [k, med(per.map(p => p[k].combos))])),
    maxGroup: Object.fromEntries(KEYS.map(k => [k, med(per.map(p => p[k].maxGroup))])),
    // 重なりの割合は、惑星をまとめて（系統の数で重み付けして）出す
    sharedPct: Object.fromEntries(KEYS.map(k => [k, per.reduce((t, p) => t + p[k].shared, 0) / Math.max(1, per.reduce((t, p) => t + p[k].n, 0))])),
    hueDrawn: range(allCells.map(c => c.hueDrawn)), hueEngine: range(allCells.map(c => c.hueEngine)),
    sizeUm: range(allCells.map(c => c.sizeUm)),
    hueSpreadInPlanet: { med: med(spreads), max: spreads.length ? Math.max(...spreads) : null, n: spreads.length },
    starCount,
  };
}

// 収斂の確認（本番と比べる）
const R = data.real;
const check = {};
for (const n of ORDER) {
  const d = data[n];
  check[n] = {
    calc: d.main.calcHash === R.main.calcHash && d.synth.every((s, i) => s.calcHash === R.synth[i].calcHash),
    form: d.main.formHash === R.main.formHash && d.synth.every((s, i) => s.formHash === R.synth[i].formHash),
    lookSame: d.main.lookHash === R.main.lookHash && d.synth.every((s, i) => s.lookHash === R.synth[i].lookHash),
    deterministic: deterministic[n],
  };
}
const problems = [];
if (!R.check?.manifestHistoryHashOK || !R.check?.restoreCellsSameAsRun || (R.check?.restoreProblems ?? []).length) problems.push('本番の復元が data/ と合わない');
const k = main.real;
if (k.keyBase.combos !== 21 || k.keyBase.maxGroup !== 10 || k.keyBase.shared !== 25 || k.keyBase.n !== 40) {
  problems.push(`いまのきまりが11-24の数字（21通り・最大10・重なり25/40）と合わない: ${k.keyBase.combos}・${k.keyBase.maxGroup}・${k.keyBase.shared}/${k.keyBase.n}`);
}
for (const n of ORDER) {
  if (!check[n].calc || !check[n].form || !check[n].deterministic) problems.push(`案 ${n}: 計算・体の型・2回目の一致のどれかが合わない`);
}
if (!check.base.lookSame) problems.push('検査用の置き換え版が本番の look と合わない（置き換えの写し方が違う）');

// 表
const L = [];
L.push(`## 主役の惑星（#${R.main.issueNo}、単細胞 ${data.real.main.cells.length}系統）`);
L.push('');
L.push('| 案 | 組（11-24の測り方） | 最大の群 | 重なり | 組（見える差） | 最大の群 | 重なり | 組（大きさを含む） | 最大の群 | 重なり | drift 最小〜最大 | 色相（描く）最小〜最大 | 色相（計算）最小〜最大 | 大きさ µm 最小〜最大 | 左右が非対称 | 本番と同じ（計算・体の型・2回目） |');
L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const n of ORDER) {
  const m = main[n];
  const pct = x => `${Math.round(x.shared / x.n * 100)}%（${x.shared}/${x.n}）`;
  L.push(`| ${NAMES[n]} | ${m.keyBase.combos} | ${m.keyBase.maxGroup} | ${pct(m.keyBase)} | ${m.keyVis.combos} | ${m.keyVis.maxGroup} | ${pct(m.keyVis)} | ${m.keyExt.combos} | ${m.keyExt.maxGroup} | ${pct(m.keyExt)} | ${fmt(m.drift[0])}〜${fmt(m.drift[1])} | ${fmt(m.hueDrawn[0])}〜${fmt(m.hueDrawn[1])} | ${fmt(m.hueEngine[0])}〜${fmt(m.hueEngine[1])} | ${fmt(m.sizeUm[0], 1)}〜${fmt(m.sizeUm[1], 1)} | ${m.asymOn} | ${check[n].calc && check[n].form && check[n].deterministic ? '一致' : '不一致'} |`);
}
L.push('');
L.push('見た目の内訳（主役、単細胞40系統の中の種類の数）: ' + ORDER.map(n => `${NAMES[n]} 色味 ${main[n].distinct.drift}・器官と桟と弧の組 ${main[n].distinct.counts}・描く色相 ${main[n].distinct.hueDrawn}・模様 ${main[n].distinct.patterns}`).join(' / '));
L.push('');
L.push(`## 合成の惑星（soak-0〜39、惑星 ${synth.real.planets}個。各惑星の単細胞がいちばん多かった時点）`);
L.push('');
L.push('| 案 | 惑星の単細胞（中央値） | 組 11-24（中央値） | 組 見える差（中央値） | 組 大きさを含む（中央値） | 最大の群 見える差（中央値） | 重なり 11-24 | 重なり 見える差 | 重なり 大きさを含む | 同じ星での色相の幅（中央値 / 最大） | 色相（描く）全体 | 大きさ µm 最小〜最大 | 本番と同じ（計算・体の型・2回目） |');
L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const n of ORDER) {
  const s = synth[n];
  const pc = x => `${Math.round(x * 100)}%`;
  L.push(`| ${NAMES[n]} | ${s.cellsMed} | ${s.combos.keyBase} | ${s.combos.keyVis} | ${s.combos.keyExt} | ${s.maxGroup.keyVis} | ${pc(s.sharedPct.keyBase)} | ${pc(s.sharedPct.keyVis)} | ${pc(s.sharedPct.keyExt)} | ${fmt(s.hueSpreadInPlanet.med)} / ${fmt(s.hueSpreadInPlanet.max)} | ${fmt(s.hueDrawn[0])}〜${fmt(s.hueDrawn[1])} | ${fmt(s.sizeUm[0], 1)}〜${fmt(s.sizeUm[1], 1)} | ${check[n].calc && check[n].form && check[n].deterministic ? '一致' : '不一致'} |`);
}
L.push('');
L.push('## 収斂の確認');
for (const n of ORDER) L.push(`- ${NAMES[n]}: 計算の結果 ${check[n].calc ? '一致' : '不一致'} / 体の型と目・動く部分・覆い・模様・関節・場所 ${check[n].form ? '一致' : '不一致'} / 本番の look（大きさの段階を除く） ${check[n].lookSame ? '一致' : '不一致'} / 同じ入力で2回回した結果 ${check[n].deterministic ? '一致' : '不一致'}`);
L.push('');
L.push(`本番の復元: 途中経過 #${R.check.restoreFrom} から組み立て、manifest の historyHash と ${R.check.manifestHistoryHashOK ? '一致' : '不一致'}、単細胞の組も ${R.check.restoreCellsSameAsRun ? '一致' : '不一致'}。`);
console.log(L.join('\n'));

const summary = { main, synth, check, problems, names: NAMES };
writeFileSync(new URL('results.json', HERE), JSON.stringify(summary, null, 1) + '\n');
if (problems.length) { console.error('\n止まる条件に当たった:\n- ' + problems.join('\n- ')); process.exit(1); }
