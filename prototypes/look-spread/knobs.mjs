// 試作12 の定数表。試作の中だけで使う（本番の engine/constants.mjs は変えない）。
// 各値に、意味、単位、出典、状態を付ける。状態はすべて「思弁」（試作12の仮置き。合意も論争もまだない値）。
import { C } from '../../engine/constants.mjs';

// 大きさの段階（系統ごとの倍率）。単位: 倍（本番の大きさ bodySize に掛ける）。
// 意味: 単細胞の大きさに系統ごとの幅を持たせるための倍率の表。Math.pow を使わず、整数の段階で持つ。
// 出典: 試作12の仮置き（0.5〜2倍。細胞の大きさの幅として、桁の中で振る程度）。状態: 思弁
export const SIZE_LEVELS = [0.5, 0.75, 1, 1.5, 2];
// 最初の生命の段階（倍率1）。単位: 段階の番号。状態: 思弁（段階の番号は中央）
export const SIZE_START = 2;

// 比べる案。キーは案の名前、値は置き換えの設定（無いものは本番と同じ）。
// 単位の注意: driftChance は1分岐あたりの確率、driftStep は1回に動く最大の幅（度ではなく、drift の単位＝色相環の度数）。
export const KNOBS = {
  // 検査用: 置き換え版に本番の設定を入れたもの。本番の結果（見た目の層を含む）と一致するはず
  base: {
    label: '検査用（置き換え版に本番の設定）',
  },
  // A: 色味のずれ drift の幅と変わる確率を増やす
  A: {
    label: 'A 色味のずれ',
    // 変わる確率: C.lookDriftChance（0.3）→ 0.6。出典: 試作12の仮置き。状態: 思弁
    driftChance: 0.6,
    // 1回に動く幅: 1 → 1〜3（一様）。単位: 度（色相環）。出典: 試作12の仮置き。状態: 思弁
    driftStep: 3,
  },
  // B: 左右の非対称 asym を、単細胞にも振る（本番は cx が lookCxForm 以上でしか振らない）
  B: {
    label: 'B 左右の非対称',
    // 単細胞にも同じ確率で切り替える。確率は本番の lookQuirkChance（0.08/分岐）をそのまま使う。出典: 試作12の仮置き（本番の値の流用）。状態: 思弁
    asymAll: true,
    asymChance: C.lookQuirkChance,
  },
  // C: 大きさに系統ごとの幅を持たせる（本番は全系統が同じ大きさ）
  C: {
    label: 'C 大きさ',
    // 系統ごとの段階が1段動く確率。単位: /分岐。出典: 試作12の仮置き。状態: 思弁
    sizeChance: 0.3,
  },
  // D: A+B+C
  D: {
    label: 'D A+B+C',
    driftChance: 0.6, driftStep: 3,
    asymAll: true, asymChance: C.lookQuirkChance,
    sizeChance: 0.3,
  },
};
