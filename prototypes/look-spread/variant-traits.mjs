// 試作12: 見た目の受け継ぎの置き換え版。
//
// hooks.mjs が、engine/life.mjs の import する './traits.mjs' だけをこのファイルに読み替える。
// 本番の engine/ は一行も変えない。このファイルは engine/traits.mjs の inheritLook をほぼそのまま写し、
// 試作の案（knobs.mjs）で変えたい所だけを差し替える。
//
// 乱数の扱い（収斂を保つための約束）:
//   - 本番と同じ流れ（rng('look', seed, born, id)）の引く回数と順番は、変えない所では一度も変えない。
//     体の型、目、動く部分、覆い、模様、関節は、本番と同じ値になる（試作12の formHash で確かめる）。
//   - 案で増やす・変える乱数は、別の流れ（look-spread-*）から作る。本番の流れを1回も余分に引かない。
//   - 計算（engine/world.mjs など）の乱数には、ここから一度も触らない。だから計算の歴史は変わらない。
import * as T from '../../engine/traits.mjs';
import { C } from '../../engine/constants.mjs';
import { clamp } from '../../engine/math.mjs';
import { rng } from '../../engine/random.mjs';
import { KNOBS, SIZE_LEVELS, SIZE_START } from './knobs.mjs';

// 本番の traits.mjs の残りの輸出（SIZE_LABELS、bodySize、bestiary など）はそのまま使う
export * from '../../engine/traits.mjs';

const NAME = new URL(import.meta.url).searchParams.get('v') ?? 'base';
const K = KNOBS[NAME] ?? {};

// 本番の firstLook と同じ（見た目の値は変えない）。大きさの段階だけ足す。
export function firstLook(seed, issueNo, id) {
  return { ...T.firstLook(seed, issueNo, id), szI: SIZE_START };
}

// 以下は本番の engine/traits.mjs から、輸出されていない部品を写したもの（同じ引き方）
const i0 = v => { const n = Math.round(v); return n === 0 ? 0 : n; };
const mid = r => (r() + r() + r()) / 3;
const pick = (r, arr) => arr[Math.min(arr.length - 1, Math.floor(r() * arr.length))];
function limbForForm(r, form, hab) {
  const opts = C.limbByForm[form] ?? C.limbByForm.blob;
  let limb = pick(r, opts);
  if (hab === 'ocean' && (limb === 'leg' || limb === 'wing')) limb = 'fin';
  if (hab === 'land' && limb === 'fin') limb = 'leg';
  const n = limb === 'none' ? 0 : limb === 'fin' ? 2 + i0(r() * 4) : limb === 'tentacle' ? 4 + 2 * i0(r() * 4) : 2 + 2 * i0(r() * 3);
  return { limb, limbN: n };
}

// 本番の inheritLook と同じ手順。差し替えは「asym の単細胞への拡張」「drift の流れ」「大きさ」の3か所だけ。
export function inheritLook(parent, s, seed) {
  const r = rng('look', seed, s.born, s.id);
  const L = { ...(parent.look ?? parent) };

  if ((parent.cx ?? s.cx) < C.lookCxForm && s.cx >= C.lookCxForm) {
    L.form = pick(r, T.FORMS);
    L.cover = r() < C.lookCoverAtMulti ? pick(r, T.COVERS) : 'bare';
    Object.assign(L, limbForForm(r, L.form, s.hab));
  }
  if (s.hab === 'land') L.depth = '';
  else if (!L.depth) L.depth = 'shallow';

  if (s.cx >= C.lookCxForm && r() < C.lookFormChance) {
    L.form = pick(r, T.FORMS);
    Object.assign(L, limbForForm(r, L.form, s.hab));
  }

  if (s.cx >= C.lookCxEye) {
    if (L.eyeKind === 'none' && r() < C.lookEyeGain) {
      L.eyeKind = r() < C.lookCompoundShare ? 'compound' : 'lens';
      L.eyeN = 2; L.eyeSize = C.lookEyeSize0;
    } else if (L.eyeKind !== 'none') {
      if (r() < C.lookEyeLose) { L.eyeKind = 'none'; L.eyeN = 0; L.eyeSize = 0; }
      else {
        if (r() < C.lookEyeNChance) L.eyeN = clamp(L.eyeN + (r() < 0.5 ? -1 : 1), C.lookEyeNRange[0], C.lookEyeNRange[1]);
        if (r() < C.lookEyeSizeChance) L.eyeSize = Math.round(clamp(L.eyeSize + (mid(r) - 0.5) * C.lookEyeSizeStep, C.lookEyeSizeRange[0], C.lookEyeSizeRange[1]) * 100) / 100;
      }
    }
  }

  if (s.cx >= C.lookCxLimb) {
    if (r() < C.lookCoverChance) L.cover = pick(r, T.COVERS);
    if (r() < C.lookLimbChance) Object.assign(L, limbForForm(r, L.form, s.hab));
    if (s.hab === 'land' && L.limb === 'fin') Object.assign(L, limbForForm(r, L.form, 'land'));
  }

  if (r() < C.lookPatternChance) L.pattern = pick(r, T.PATTERNS);

  // 左右の非対称と関節。本番は多細胞（lookCxForm 以上）だけ。案 B は単細胞にも asym を振る（別の流れ）。
  if (s.cx >= C.lookCxForm) {
    if (r() < C.lookQuirkChance) L.asym = L.asym ? 0 : 1;
    if (r() < C.lookQuirkChance) L.joint = clamp(L.joint + (r() < 0.5 ? -1 : 1), C.lookJointRange[0], C.lookJointRange[1]);
  } else if (K.asymAll) {
    const ra = rng('look-spread-asym', seed, s.born, s.id);
    if (ra() < K.asymChance) L.asym = L.asym ? 0 : 1;
  }

  // 色味のずれ drift。本番は main の流れの最後の1回。案 A は別の流れで、幅と確率を増やす。
  if (K.driftStep) {
    const rd = rng('look-spread-drift', seed, s.born, s.id);
    if (rd() < K.driftChance) {
      const step = 1 + Math.min(K.driftStep - 1, Math.floor(rd() * K.driftStep));
      L.drift = clamp(L.drift + (rd() < 0.5 ? -step : step), -C.lookDriftSpan, C.lookDriftSpan);
    }
  } else if (r() < C.lookDriftChance) {
    L.drift = clamp(L.drift + (r() < 0.5 ? -1 : 1), -C.lookDriftSpan, C.lookDriftSpan);
  }

  // 大きさの段階（案 C）。本番にはない。別の流れで、1段ずつ動く。
  if (K.sizeChance) {
    const rs = rng('look-spread-size', seed, s.born, s.id);
    const cur = Number.isInteger(L.szI) ? L.szI : SIZE_START;
    const moves = rs() < K.sizeChance;
    const dir = rs() < 0.5 ? -1 : 1;
    L.szI = moves ? clamp(cur + dir, 0, SIZE_LEVELS.length - 1) : cur;
  }
  return L;
}
