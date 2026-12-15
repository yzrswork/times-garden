// 試作12: 測り方。単細胞の「見た目の組」と、重なり、色味、大きさ、収斂の確認用ハッシュを作る。
//
// 見た目の組（キー）は3つ。同じ測り方で全案を比べるため、3つとも全案で出す。
//   keyBase  11-24 の測り方（いまのきまり）。模様、器官の数、桟の数、核の弧、場所、明るさ（0.05刻み）。
//            試作08 v4 の破綻4 の数字（40系統で21通り、最大の群10、重なり25/40）を再現するためのもの。
//   keyVis   keyBase に、左右の非対称（asym）と、描かれる色相（bodyHSL の h）を足したもの。絵に出る差だけ。
//   keyExt   keyVis に、大きさの段階（szI）を足したもの。大きさは絵にも文字にも出ないので、数字の上の差。
import { bestiary, bodySize } from '../../engine/traits.mjs';
import { cellPlan } from '../../viewer/plan.mjs';
import { bodyHSL } from '../../viewer/palette.mjs';
import { hash } from '../../engine/random.mjs';
import { chainHash } from '../../engine/checkpoint.mjs';
import { SIZE_LEVELS, SIZE_START } from './knobs.mjs';

const szOf = L => (Number.isInteger(L?.szI) ? L.szI : SIZE_START);

// 単細胞1体の見た目の情報（図鑑に出る値と、絵の設計図の数）
export function cellInfo(e, W) {
  const L = e.look ?? {};
  const p = cellPlan(e, W);                       // 絵の設計図（viewer/plan.mjs）。見た目を決める値はここから取る
  const light = Math.round(e.color.light / 0.05) * 0.05;
  const place = e.hab === 'land' ? '陸' : '海' + (L.depth || '');
  const szI = szOf(L);
  const hueDrawn = bodyHSL(W.star, L, e.color.light).h;
  const sizeUm = bodySize(e, W) * SIZE_LEVELS[szI] * 1e6;
  const asym = L.asym ? 1 : 0;
  const base = [L.pattern, p.organelles.length, p.band.pattern.items.length, p.nucleus.pattern.items.length, place, light.toFixed(2)];
  return {
    id: e.id, cx: e.cx, hab: e.hab, place, form: L.form, pattern: L.pattern,
    org: p.organelles.length, rung: p.band.pattern.items.length, arc: p.nucleus.pattern.items.length,
    asym, drift: L.drift, hueDrawn, hueEngine: e.color.hue, light: e.color.light, szI, sizeUm,
    keyBase: base.join('|'),
    keyVis: [...base, 'a' + asym, 'h' + hueDrawn].join('|'),
    keyExt: [...base, 'a' + asym, 'h' + hueDrawn, 's' + szI].join('|'),
  };
}

// 1つの図鑑（同じ時点の単細胞の集まり）の重なり。
export function groupStats(infos, keyName) {
  const cnt = new Map();
  for (const c of infos) cnt.set(c[keyName], (cnt.get(c[keyName]) || 0) + 1);
  const shared = infos.filter(c => cnt.get(c[keyName]) > 1).length;
  return {
    n: infos.length,
    combos: cnt.size,
    maxGroup: Math.max(0, ...cnt.values()),
    shared,
  };
}

// 生きている単細胞（真核、cx === 2）の情報。bestiary は本番の関数をそのまま使う。
export function livingCells(W) {
  return bestiary(W).filter(e => e.cx === 2);
}

// 収斂の確認用。見た目の層（系統の look）を除いた計算の結果のハッシュ。
// 系統の数、親子、生まれた号、複雑さ、生息域、個体数、記録（snapshots の連鎖）を含む。
export function calcHash(W, snapshots) {
  const sp = W.species.map(({ look, ...rest }) => rest);
  return hash(JSON.stringify(sp) + '\n' + chainHash(snapshots));
}

// 体の型と、見た目の値のうち本番と同じはずのもの（目、動く部分、覆い、模様、関節、場所）。
export function formHash(W) {
  return hash(JSON.stringify(W.species.map(s => {
    const L = s.look ?? {};
    return [s.id, L.form, L.eyeKind, L.eyeN, L.limb, L.limbN, L.cover, L.pattern, L.joint, L.depth];
  })));
}

// 置き換え版が本番と同じ look を出すか（szI は置き換え版だけが持つので除く）。
export function lookHash(W) {
  return hash(JSON.stringify(W.species.map(s => {
    const { szI, ...L } = s.look ?? {};
    return [s.id, L];
  })));
}
