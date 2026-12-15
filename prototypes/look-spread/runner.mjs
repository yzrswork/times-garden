// 試作12: 1つの案を、主役の惑星（#284）と合成の惑星40本で回し、結果を out/<案>.json に書く。
// 使い方: node prototypes/look-spread/runner.mjs <案>   （案は real（本番）、base、A、B、C、D）
// run.mjs から子プロセスとして呼ばれる。案ごとにプロセスを分ける（読み替えのフックはプロセスに1つしか置けないため）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const name = process.argv[2] ?? 'real';
if (name !== 'real') {
  const { useVariant } = await import('./register.mjs');
  useVariant(name); // 以降の engine/life.mjs の import だけ、variant-traits.mjs に読み替えられる
}

const E = await import('../../engine/world.mjs');
const O = await import('../../engine/observations.mjs');
const M = await import('./measure.mjs');
const { MAIN_SEED, MAIN_TIMING_FROM, PATHS } = await import('../../pipeline/config.mjs');
const { synthLedger } = await import('../../tests/helpers.mjs');

const ROOT = PATHS.root;
const J = p => JSON.parse(readFileSync(ROOT + p, 'utf8'));
const SYNTH_SEEDS = 40, SYNTH_LEN = 1000;

const out = { variant: name, simVersion: E.SIM_VERSION, main: {}, synth: [] };

// ---- 主役の惑星（本番の台帳から、創刊号から計算する。見た目の受け継ぎが系統の系譜に効くので全部回す）
const ledger = J('data/ledger.json').issues;
const run = E.runAll(MAIN_SEED, ledger, { timingFrom: MAIN_TIMING_FROM });
const { W, snapshots } = run;
const cells = M.livingCells(W);
out.main = {
  issueNo: W.issueNo, planetNo: W.planetNo, star: W.star, gravity: W.gravity, nSpecies: W.species.length,
  historyHash: E.historyHash(E.summarize(W, snapshots)),
  calcHash: M.calcHash(W, snapshots), formHash: M.formHash(W), lookHash: M.lookHash(W),
  cells: cells.map(e => M.cellInfo(e, W)),
  entries: cells,                           // 絵（contact.mjs）に使う。bestiary() の1件ずつ
};

// 本番の「組み立て」と照らし合わせる（本番の案だけ）。公開データから restore して、創刊号からの計算と同じか。
if (name === 'real') {
  const manifest = J('data/manifest.json');
  const chunks = manifest.checkpoints.map(n => J('data/observations/' + O.fileName(n)));
  const checkpoints = manifest.checkpoints.map(n => J('data/checkpoints/' + O.fileName(n)));
  const rr = O.restore({ manifest, ledger, chunks, checkpoints });
  out.check = {
    restoreFrom: rr.from, restoreProblems: rr.problems,
    manifestHistoryHashOK: E.historyHash(E.summarize(rr.W, rr.snapshots)) === manifest.historyHash,
    restoreCellsSameAsRun: JSON.stringify(M.livingCells(rr.W).map(e => M.cellInfo(e, rr.W).keyBase))
      === JSON.stringify(cells.map(e => M.cellInfo(e, W).keyBase)),
    manifestHistoryHash: manifest.historyHash,
  };
}

// ---- 合成の惑星（tests/soak.mjs と同じ作り方。種は soak-0 から soak-39）
// 10号ごとに、その時点で生きている単細胞を見る。惑星ごとに、いちばん多く単細胞がいた時点を1つ取る。
for (let k = 0; k < SYNTH_SEEDS; k++) {
  const seed = 'soak-' + k;
  const L = synthLedger(seed, SYNTH_LEN);
  const Wk = E.initWorld(seed, { timingFrom: 1 });
  const snaps = [];
  const best = new Map();
  for (const issue of L) {
    snaps.push(E.stepIssue(Wk, issue));
    if (issue.issueNo % 10 !== 0 || !Wk.life) continue;
    const cs = M.livingCells(Wk);
    const cur = best.get(Wk.planetNo);
    if (cs.length && (!cur || cs.length > cur.n)) {
      best.set(Wk.planetNo, { issue: issue.issueNo, star: Wk.star, n: cs.length, cells: cs.map(e => M.cellInfo(e, Wk)) });
    }
  }
  out.synth.push({
    seed, calcHash: M.calcHash(Wk, snaps), formHash: M.formHash(Wk), lookHash: M.lookHash(Wk),
    planets: [...best.entries()].map(([planetNo, b]) => ({ planetNo, ...b })),
  });
}

mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
const file = new URL('./out/' + name + '.json', import.meta.url);
writeFileSync(file, JSON.stringify(out) + '\n');
console.log(`案 ${name}: 主役 #${out.main.issueNo} の単細胞 ${out.main.cells.length}系統、合成 ${out.synth.length}本（惑星 ${out.synth.reduce((t, s) => t + s.planets.length, 0)}個）。書き出し: ${file.pathname}`);
