// 試作10: 主役の1体を、距離場（SDF）の部品の表にする層。
// 試作13: 写したうえで、pose() の最後に部品ごとの外接矩形（行6: 多角形、行7: 紐）を足した（シェーダーが遠い部品の計算を飛ばすため）。形と動きは変えていない。
//
// 形質の解釈はしない。腕の本数、目の数と位置、触手の本数は viewer/plan.mjs の設計図のまま。
// ここで決めるのは見せ方だけ（部品を距離場の語彙に置き換える、揺れ方、まばたき）。
// 描画は gl.mjs のシェーダーが、この表をデータテクスチャとして読む。
import { bodyPlan, wob, C0 } from '../../viewer/plan.mjs';
import { palette } from '../../viewer/palette.mjs';

// 2次ベジェを点列にする（端点 a は含めない）
function quad(a, c, b, n, out) {
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
}

// 設計図の「塗る形」を多角形にする（ellipsoid 以外）
function polyOf(s) {
  if (s.type === 'spike') {
    if (s.straight) return [s.base, s.tip, s.end];
    const pts = [s.base];
    quad(s.base, s.mid, s.tip, 4, pts);
    quad(s.tip, s.mid2, s.end, 4, pts);
    return pts;
  }
  if (s.type === 'loop') { // draw.mjs の loopPath と同じつなぎ方（中点から中点へ、点を制御点に）
    const p = s.pts, n = p.length, pts = [];
    for (let i = 0; i < n; i++) {
      const q = p[(i + 1) % n], r = p[(i + 2) % n];
      const m1 = [(p[i][0] + q[0]) / 2, (p[i][1] + q[1]) / 2];
      const m2 = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
      if (i === 0) pts.push(m1);
      quad(m1, q, m2, 3, pts);
    }
    pts.pop(); // 最後は始点と同じ
    return pts;
  }
  if (s.type === 'dome') { // draw.mjs の domePath と同じ
    const p = s.pts, pts = [p[0]];
    for (let i = 1; i < p.length; i++) quad(p[i - 1], [(p[i - 1][0] + p[i][0]) / 2, p[i][1] - s.apexDrop], p[i], 3, pts);
    quad(p[p.length - 1], s.skirt, p[0], 4, pts);
    pts.pop();
    return pts;
  }
  return null;
}

// 2本の骨（長さ L1, L2）で付け根 a から足先 b へ届くときの、ひざの位置。out はひざを曲げる向き（-1 前、1 後ろ）。
// 届かないときは足先を付け根の側へ寄せたものとして解く（脚はまっすぐ伸びきる）。三角関数を使わず、平方根だけで解く
export function kneeOf(a, b, L1, L2, out) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d0 = Math.hypot(dx, dy) || 1e-6;
  const d = Math.max(Math.abs(L1 - L2) + 1e-3, Math.min(L1 + L2 - 1e-3, d0));
  const ux = dx / d0, uy = dy / d0, m = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - m * m));
  let px = -uy, py = ux;                       // 付け根から足先への向きに直交する2方向のうち、out の側（横）かつ上を選ぶ
  if (px * out < 0 || (Math.abs(px) < 1e-3 && py > 0)) { px = -px; py = -py; }
  return [a[0] + ux * m + px * h, a[1] + uy * m + py * h];
}

function membranePoly(s) {
  const pts = [s.base];
  quad(s.base, s.ctrl1, s.far, 4, pts);
  quad(s.far, s.ctrl2, s.end, 4, pts);
  return pts;
}

// sRGB の hsl → 0〜1 の rgb
export function hslRGB(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
export const hexRGB = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

const GROUP = { body: 0, back: 1, wingFront: 2, wingBack: 3 };
const PATTERN = { plain: 0, spots: 1, stripes: 2, bands: 3, glow: 4 };
const COVER = { bare: 0, scale: 1, fur: 2, shell: 3 };

// entry は engine/traits.mjs の bestiary() の1件、world は { star, gravity }
export function buildRig(entry, world, { face: faceFirst = false } = {}) {
  const plan = bodyPlan(entry, world);
  const look = entry.look || {};
  const P = palette(world.star);
  const c = plan.color;

  const ellipses = plan.body.filter(s => s.type === 'ellipsoid').map(s => [s.cx, s.cy, s.rx, s.ry]);
  const polys = [];
  plan.body.filter(s => s.type !== 'ellipsoid').forEach((s, i) => polys.push({ group: GROUP.body, pts: polyOf(s), arm: s.type === 'spike' ? i : -1 }));
  plan.back.forEach(s => polys.push({ group: GROUP.back, pts: polyOf(s), arm: -1 }));
  // 翼は、設計図のままだと後ろの縁がほぼまっすぐで、細い刃（葉っぱ）に見える。
  // 数と付け根と先端の位置はそのままに、後ろの縁を下へたわませて膜の幅を出す（見せ方の調整）
  const widen = s => {
    if (look.limb !== 'wing') return s;
    const by = s.base[1], hh = plan.h;
    return { ...s, ctrl2: [s.ctrl2[0], by + hh * 0.85], end: [s.end[0], by + hh * 0.3] };
  };
  const membranes = plan.limbs.filter(s => s.type === 'membrane').map(widen).map(s => ({
    group: s.layer === 'back' ? GROUP.wingBack : GROUP.wingFront,
    pts: membranePoly(s), pivot: s.base, side: Math.sign(s.far[0] - s.base[0]) || 1,
  }));
  const strands = plan.limbs.filter(s => s.type === 'strand').map(s => ({
    back: s.layer === 'back', pts: s.pts, w0: s.w0, w1: s.w1,
  }));
  const eyes = plan.eyes.map(e => [e.x, e.y, e.r, e.kind === 'compound' ? 2 : 1]);
  // 4回目（faceFirst）: 体節型は、設計図では目が胴の真ん中に付き、頭の節（いちばん前の大きい節）に顔がない。
  // 見せ方の調整として、頭の節を少し大きくし、目をその前寄りの上へ寄せる。目の数と種類は設計図のまま（Muse の意見）
  if (faceFirst && plan.form === 'seg' && ellipses.length && eyes.length) {
    const hd = ellipses[0];
    hd[2] *= 1.24; hd[3] *= 1.24; hd[0] -= hd[2] * 0.12; hd[1] -= hd[3] * 0.06;
    const n = eyes.length, rx = hd[2], ry = hd[3];
    eyes.forEach((e, i) => {
      e[0] = hd[0] - rx * 0.36 + (n > 1 ? (i - (n - 1) / 2) * rx * 0.5 : 0);   // 5回目: 進む向きへ少し前寄り（Muse）
      e[1] = hd[1] - ry * 0.16 - (n > 2 && (i === 0 || i === n - 1) ? -ry * 0.12 : 0);
      e[2] = Math.min(e[2] * 1.15, rx * (n > 1 ? 0.3 : 0.44));
    });
  }
  // 模様の位置は draw.mjs の patternSVG と同じ決め方（同じ系統なら同じ場所に斑点が出る）
  const spots = look.pattern === 'spots'
    ? Array.from({ length: 9 }, (_, i) => [C0 + wob(plan.id, i) * plan.w * 0.58, C0 + wob(plan.id, i + 20) * plan.h * 0.58, 1.8 + Math.abs(wob(plan.id, i + 40)) * 2.6])
    : [];

  let footY = null;    // 11回目: 脚のある体節型の、足先の高さ（設計図の単位）
  let spine = false;   // 9回目: 体節型の4回目以降の姿勢は、pose で背骨の鎖として動かす
  // 5回目（faceFirst、Muse のレビュー 2026-12-13 14:48）: 体節型の姿勢。水平に浮いた長い胴が芋虫に見えるため、
  // 頭の直後をくびれさせ、胴を少し詰め、翼を背中より上へ開き、頭側を上げて全体を約12度傾ける（尾が地面に近づく）。
  // どれも見せ方の調整で、節の数、目の数と種類、翼の本数は設計図のまま
  if (faceFirst && plan.form === 'seg' && ellipses.length > 2) {
    // 首のくびれ: 頭の節を前へ出し、2つ目の節を頭と3つ目の節のあいだの細い首にする（頭と胴が直接重ならないように）
    const hd = ellipses[0], nk = ellipses[1], s3 = ellipses[2];
    const fwd = hd[2] * 0.3;
    hd[0] -= fwd; hd[1] -= hd[3] * 0.08; eyes.forEach(e => { e[0] -= fwd; e[1] -= hd[3] * 0.08; });
    nk[2] = hd[2] * 0.42; nk[3] = hd[3] * 0.42;
    nk[0] = ((hd[0] + hd[2]) + (s3[0] - s3[2])) / 2; nk[1] = (hd[1] + s3[1]) / 2 + hd[3] * 0.1;
    // 6回目: 胴をゆるい S 字に（3つ目の節から下げ、尾の先で少し上げる）。腹の真ん中が地面に近づき、尾の先は軽く浮く
    const nS = ellipses.length;
    ellipses.forEach((e, i) => { if (i >= 2) { const u = nS > 3 ? (i - 2) / (nS - 3) : 0; e[1] += hd[3] * (0.34 - 0.5 * u * u); } });
    // 翼の付け根を背中の真ん中へ移し、背中の線より上に立てる（Muse 15:10: 頭の真後ろの小さな前の翼は耳か背びれに読める）。
    // 前の翼は3つ目の節の前寄り、後ろの翼は4つ目の節の上。2枚が胴を挟んで V の字に開く。前の翼は少し大きく
    const s4 = ellipses[3] ?? s3;
    // 同じ側に2枚以上あるとき（翼4本など）は、2枚目から付け根を後ろへずらし、角度を寝かせて重ならないようにする（本数を見せる）
    const nth = { [GROUP.wingFront]: 0, [GROUP.wingBack]: 0 };
    membranes.forEach(m => {
      const front = m.group === GROUP.wingFront, j = nth[m.group]++;
      const np = front ? [s3[0] - s3[2] * 0.25 + j * s3[2] * 0.45, s3[1] - s3[3] * 0.8] : [s4[0] + s4[2] * 0.1 + j * s4[2] * 0.4, s4[1] - s4[3] * 0.8];
      const k = (front ? 1.2 : 1) * (1 - j * 0.12), dx = np[0] - m.pivot[0], dy = np[1] - m.pivot[1];
      m.pts = m.pts.map(([x, y]) => [np[0] + (x + dx - np[0]) * k, np[1] + (y + dy - np[1]) * k]); m.pivot = np;
      // 8回目（Muse 15:36「前の翼がほぼ垂直で、帆か背びれに見える」）: 前の翼を少し後ろへ倒す
      m.lift = front ? 2.0 + j * 0.45 : 0.95 - j * 0.45;   // 2枚目は、どちらも1枚目より寝かせる
      m.anchor = front ? 2 : 3;   // 9回目: 背骨の鎖で動くとき、どの節について行くか
    });
    let ex0 = 1e9, ex1 = -1e9, ey0 = 1e9, ey1 = -1e9;
    ellipses.forEach(([x, y, rx, ry]) => { ex0 = Math.min(ex0, x - rx); ex1 = Math.max(ex1, x + rx); ey0 = Math.min(ey0, y - ry); ey1 = Math.max(ey1, y + ry); });
    const ocx = (ex0 + ex1) / 2, ocy = (ey0 + ey1) / 2;
    const tilt = 0.21, ct = Math.cos(tilt), st = Math.sin(tilt), squeeze = 0.88;
    const T = (x, y) => { const dx = (x - ocx) * squeeze, dy = y - ocy; return [ocx + dx * ct - dy * st, ocy + dx * st + dy * ct]; };
    const mv = a => { const [x, y] = T(a[0], a[1]); a[0] = x; a[1] = y; };
    ellipses.forEach(mv); eyes.forEach(mv); spots.forEach(mv);
    polys.forEach(p => p.pts = p.pts.map(([x, y]) => T(x, y)));
    strands.forEach(s2 => s2.pts = s2.pts.map(([x, y]) => T(x, y)));
    membranes.forEach(m => {
      const up = -m.side * (m.lift ?? 0.62), cu = Math.cos(up), su = Math.sin(up);   // 翼を背中より上へ開く
      m.pts = m.pts.map(([x, y]) => { const dx = x - m.pivot[0], dy = y - m.pivot[1]; return T(m.pivot[0] + dx * cu - dy * su, m.pivot[1] + dx * su + dy * cu); });
      m.pivot = T(m.pivot[0], m.pivot[1]);
    });
    spine = true;
    // 11回目（Muse 15:52 の資料1の残り「足先を地面に着ける」）: 脚のある体節型。設計図の脚は体の両端から下へ垂れる紐で、
    //   横から見た姿勢では胴の下に並ばない。見せ方の調整として、脚を胴の節の下へ対で付け直す（本数は設計図のまま）。
    //   手前の脚と奥の脚を1対にし、前の対は足先を前へ、後ろの対は後ろへ開く。体は脚の分だけ地面から持ち上がる。
    //   各脚は 付け根・ひざ・足先・つま先 の4点。pose で、付け根は節について行き、足先は地面に置いたまま、ひざを2本の骨の長さから解く
    if (look.limb === 'leg' && strands.length) {
      const n = ellipses.length, pairs = Math.max(1, Math.round(strands.length / 2));
      const G0 = Math.max(...ellipses.map(e => e[1] + e[3])), hdr = ellipses[0][3];
      footY = G0 + hdr * 0.8;
      const lo = 2, hi = Math.max(2, n - 2);
      strands.length = 0;
      for (let p = 0; p < pairs; p++) {
        const i = pairs === 1 ? Math.round((lo + hi) / 2) : Math.round(lo + p * (hi - lo) / (pairs - 1));
        const [x, y, rx, ry] = ellipses[Math.min(n - 1, i)];
        const spread = pairs === 1 ? 0.15 : 0.5 - p / (pairs - 1);   // 前の対ほど足先を前（頭の側、-x）へ
        const w0 = Math.max(3, ry * 0.22);
        for (const back of [true, false]) {
          const hip = [x + (back ? rx * 0.22 : -rx * 0.04) - Math.max(0, spread) * rx * 0.5, y + ry * (back ? 0.3 : 0.5)];   // 前の対は節の前寄りに付ける
          const foot = [hip[0] - spread * rx * 1.1 + (back ? rx * 0.1 : 0), footY - (back ? hdr * 0.12 : 0)];
          const d = Math.hypot(foot[0] - hip[0], foot[1] - hip[1]), L1 = d * 0.68, L2 = d * 0.66;
          const out = spread >= 0 ? -1 : 1;            // ひざは足先を開く側の上へ曲がる
          const knee = kneeOf(hip, foot, L1, L2, out);
          const toe = [foot[0] + out * w0 * 1.3, foot[1]];
          strands.push({ back, pts: [hip, knee, foot, toe], w0, w1: w0 * 0.6,
            leg: { seg: Math.min(n - 1, i), L1, L2, out, foot, toeD: out * w0 * 1.3, phase: p * 1.1 + (back ? 1.7 : 0), lead: p === 0 } });
        }
      }
    }
  }

  // 10回目（Muse 15:52 の資料3「模様は乱数の配置ではなく生成の規則で」）: 4回目以降の画面の斑点を、体の形から決まる規則で置き直す。
  //   体節型: 胴の節ごとに背中へ1つ（節の大きさに比例）、系統によっては腹側にも小さく1つおき。
  //   放射型: 腕の付け根の内側に1つずつ（放射相称）。目のある系統は顔の側（上半分）と目の近くには置かない。
  //   ほかの型はいままでどおり。図鑑の小さな絵（draw.mjs）とは置き場所が変わる（4回目以降の画面だけの変更）
  if (faceFirst && look.pattern === 'spots' && ellipses.length) {
    if (plan.form === 'seg' && ellipses.length > 2) {
      const belly = wob(plan.id, 61) > 0;
      spots.length = 0;
      ellipses.forEach(([x, y, rx, ry], i) => {
        if (i < 2) return;
        spots.push([x + rx * 0.08, y - ry * 0.45, ry * 0.36]);
        if (belly && i % 2 === 0) spots.push([x - rx * 0.38, y + ry * 0.22, ry * 0.2]);
      });
    } else if (plan.form === 'radial' && polys.some(p => p.arm >= 0)) {
      const [bx, by, brx, bry] = ellipses[0];
      const ang = polys.filter(p => p.arm >= 0).map(p => {
        const cx = p.pts.reduce((a, q) => a + q[0], 0) / p.pts.length, cy = p.pts.reduce((a, q) => a + q[1], 0) / p.pts.length;
        return Math.atan2(cy - by, cx - bx);
      }).sort((a, b) => a - b);
      spots.length = 0;
      // 腕の付け根の内側に1つずつ。目のある系統は顔の側（上半分）に置かない（額の斑点が3つ目の目に、真ん中の斑点が口に見えた）
      ang.forEach(a => {
        const sx = bx + Math.cos(a) * brx * 0.62, sy = by + Math.sin(a) * bry * 0.58;
        if (eyes.length && sy < by + bry * 0.05) return;
        if (eyes.some(e => Math.hypot(e[0] - sx, e[1] - sy) < brx * 0.32)) return;
        spots.push([sx, sy, bry * 0.22]);
      });
    }
  }

  // 外接の箱（揺れの余白を足す）。画面ではこの箱の中心を観測窓の中心に置く
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const add = (x, y, r = 0) => { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
  ellipses.forEach(([x, y, rx, ry]) => { add(x - rx, y - ry); add(x + rx, y + ry); });
  polys.forEach(p => p.pts.forEach(([x, y]) => add(x, y)));
  membranes.forEach(m => m.pts.forEach(([x, y]) => add(x, y)));
  strands.forEach(s => s.pts.forEach(([x, y]) => add(x, y, s.w0 + 2)));
  eyes.forEach(([x, y, r]) => add(x, y, r));

  // 体の塊だけの箱（触手、翼、ひれを除く）。?big で主役を大きく見せるときの基準
  let c0 = 1e9, d0 = 1e9, c1 = -1e9, d1 = -1e9;
  const addC = (x, y) => { c0 = Math.min(c0, x); d0 = Math.min(d0, y); c1 = Math.max(c1, x); d1 = Math.max(d1, y); };
  ellipses.forEach(([x, y, rx, ry]) => { addC(x - rx, y - ry); addC(x + rx, y + ry); });
  polys.filter(p => p.group === 0).forEach(p => p.pts.forEach(([x, y]) => addC(x, y)));

  // 顔の位置（目の平均。目のない型は体の塊の中心）。4回目の画面は、ここを窓の焦点に置く
  const face = eyes.length
    ? { cx: eyes.reduce((a, e) => a + e[0], 0) / eyes.length, cy: eyes.reduce((a, e) => a + e[1], 0) / eyes.length }
    : { cx: (c0 + c1) / 2, cy: (d0 + d1) / 2 };

  // 色。影は寒色側へ、光は暖色側へ少しだけ回す（art-bible 4、試作09 の陰影と同じ考え方）
  const rgb = (dl = 0, ds = 0, dh = 0) => hslRGB(c.h + dh, Math.min(100, Math.max(0, c.s + ds)), Math.min(96, Math.max(4, c.l + dl)));
  const formK = { seg: 3.2, bell: 2.4, radial: 2.2, spore: 1.6, blob: 2.6 }[plan.form] ?? 2.4;

  return {
    id: plan.id, form: plan.form, land: plan.land, deep: plan.deep, dark: plan.dark,
    w: plan.w, h: plan.h,
    box: { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 },
    core: { cx: (c0 + c1) / 2, cy: (d0 + d1) / 2, r: Math.max(c1 - c0, d1 - d0) / 2 },
    face,
    ellipses, polys, membranes, strands, eyes, spots, spine,
    legs: footY != null, ground: footY,   // 11回目: 脚で立つ系統は、地面の上面を足先に合わせる
    limb: look.limb || 'none',
    pattern: PATTERN[look.pattern] ?? 0,
    cover: COVER[look.cover] ?? 0,
    smooth: formK,
    steps3: ['seg', 'radial'].includes(plan.form) ? 1 : 0, // 試作09 の rig の表（体節型と放射腕は3段）
    colors: {
      base: rgb(), shade: rgb(-20, 6, -10), light: rgb(14, -4, 8),
      back: rgb(-24, 4, -6), pat: rgb(-22, 10, 14),
      ink: hslRGB(c.h, 40, 7), rim: hexRGB(P.glow), accent: hexRGB(P.accent),
      iris: hslRGB(42, 62, 50), // 焦点は目。強い色はここだけ（art-bible 4）
    },
  };
}

// 時刻 t（秒）の姿勢。描く内容は (系統の形質, t) だけで決まる（乱数は使わない）。
// 揺れは「遅れて追う」: 付け根から先へ、位相を少しずつ遅らせる（art-bible 3 の付属器）。
export const TEX_W = 128, TEX_H = 8;
// act（試作11 の反応。無ければいつもの姿）: { flap: 0〜1 羽ばたきの強さ, ft: 触れてからの秒, curl: 0〜1 触手を縮める,
//   reach: [x, y] 触手の先を寄せる向きと量（設計図の単位） }
// 9回目（Muse 15:52 の資料「背骨の鎖で、体節型に重さと接地を」。argonautcode/animal-proc-anim の距離の制約の考え方）:
//   頭が先にゆっくり動き（持ち上げ、前後）、後ろの節は時間を遅らせて同じ動きを追う。節と節の間の長さは保ち（距離の制約）、
//   曲がりすぎない（角度の制約）。胴は重さで下へ引かれ、地面（静止の姿勢でいちばん低い腹の下端）より下へは沈まない。
//   地面に着いた節は少しつぶれる。体全体の上下の揺れ（bob）はやめる（腹まで浮き沈みして「浮いている」に見えた）。
//   状態を持たず、時刻だけの関数（同じ時刻なら同じ絵）。返り値: 各節の位置と、静止の姿勢からのずれ、接地の深さ
function spinePose(rig, t) {
  const E = rig.ellipses, n = E.length;
  const G = Math.max(...E.map(e => e[1] + e[3]));
  const hd = E[0][3];
  const D = tt => [hd * (0.1 * Math.sin(tt * 0.47) + 0.045 * Math.sin(tt * 1.13 + 1)),
    hd * (-0.17 * (0.5 + 0.5 * Math.sin(tt * 0.61)) + 0.04 * Math.sin(tt * 1.7))];
  const P = [], dl = [], press = [];
  for (let i = 0; i < n; i++) {
    const f = i === 0 ? 1 : i === 1 ? 0.85 : Math.max(0.3, 0.6 - (i - 2) * 0.12) + (i === n - 1 ? 0.25 : 0);
    const d = D(t - i * 0.32);
    let x = E[i][0] + d[0] * f, y = E[i][1] + d[1] * f;
    if (i >= 2 && !rig.legs) y += hd * 0.09;                       // 重さ: 胴は地面へ引かれる（脚で立つ系統は脚が支える）
    if (i === n - 1 && n > 3) y -= hd * 0.05 * (0.5 + 0.5 * Math.sin(t * 0.9 - 2));   // 尾の先はときどき少し持ち上がる
    if (i > 0) {                                                   // 距離の制約と角度の制約（前の節から）
      const [px, py] = P[i - 1], L = Math.hypot(E[i][0] - E[i - 1][0], E[i][1] - E[i - 1][1]);
      const a0 = Math.atan2(E[i][1] - E[i - 1][1], E[i][0] - E[i - 1][0]);
      let a = Math.atan2(y - py, x - px), da = a - a0;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      a = a0 + Math.max(-0.35, Math.min(0.35, da));
      x = px + Math.cos(a) * L; y = py + Math.sin(a) * L;
    }
    const pen = rig.legs ? 0 : Math.max(0, y + E[i][3] - G);       // 地面より下へは沈まない。押しつけた分だけつぶれる
    y -= pen; press.push(Math.min(1, pen / (hd * 0.08)));
    P.push([x, y]); dl.push([x - E[i][0], y - E[i][1]]);
  }
  return { P, dl, press };
}
// 11回目: 脚1本の姿勢。付け根は節について行き、足先は地面に置いたまま、ひざを解き直す。
//   足先は決まった間隔（3.2秒、脚ごとに位相をずらす）で、そのときの付け根の位置へ 0.32秒で踏み直す（体が動いた分だけ持ち上げる）。
//   どの時刻の足先も、その時刻と前の踏み直しの時刻の付け根の位置だけで決まる（状態を持たない）。
//   触れた側へ寄るとき（act.reach）は、触れた側のいちばん前の手前の脚だけ、足先を持ち上げて前へ出す
function legPose(rig, s, t, act, dOf, X, minR, put, k) {
  const L = s.leg, hd = rig.ellipses[0][3], [hx, hy] = s.pts[0];
  const d = dOf(L.seg), hip = [hx + d[0], hy + d[1]];
  const P = 3.2, k0 = Math.floor((t - L.phase) / P), tk = L.phase + k0 * P;
  const hxAt = tt => spinePose(rig, tt).dl[L.seg][0];
  const X0 = hxAt(tk - P), X1 = hxAt(tk), u = Math.min(1, Math.max(0, (t - tk) / 0.32)), e = u * u * (3 - 2 * u);
  let fx = L.foot[0] + X0 + (X1 - X0) * e, fy = L.foot[1] - Math.sin(u * Math.PI) * Math.min(1, Math.abs(X1 - X0) / (hd * 0.04)) * hd * 0.1;
  const R = act?.reach;
  if (R && !s.back && L.lead) {
    const m = Math.min(1, Math.hypot(R[0], R[1]) / 9);
    fx += Math.sign(R[0] || -1) * hd * 0.25 * m; fy -= hd * 0.42 * m;   // 片方の前脚を持ち上げて、触れた側へ差し出す
  }
  const foot = [fx, fy], knee = kneeOf(hip, foot, L.L1, L.L2, L.out), toe = [fx + L.toeD, fy];
  [hip, knee, foot, toe].forEach(([x, y], j) => {
    const [px, py] = X(x, y);
    const r = Math.max(minR, (s.w0 + (s.w1 - s.w0) * Math.min(1, j / 2)) * 0.85 + 0.35) * (j === 3 ? 0.8 : 1);
    put(3, k++, px, py, r, j === 0 ? (s.back ? 2 : 1) : 0);
  });
  return k;
}
// 静止の姿勢で、点 (x, y) にいちばん近い節の番号
const nearestSeg = (E, x, y) => { let b = 0, bd = 1e9; E.forEach((e, i) => { const d = Math.hypot((x - e[0]) / e[2], (y - e[1]) / e[3]); if (d < bd) { bd = d; b = i; } }); return b; };

export function pose(rig, t, out = new Float32Array(TEX_W * TEX_H * 4), minR = 0, act = null) {
  out.fill(0);
  const { cx, cy } = rig.box;
  const sp = rig.spine ? spinePose(rig, t) : null;
  const bob = sp ? 0 : Math.sin(t * 0.9) * 1.1, tilt = sp ? 0 : Math.sin(t * 0.6) * 0.035;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const X = (x, y) => [cx + (x - cx) * ct - (y - cy) * st, cy + (x - cx) * st + (y - cy) * ct + bob];
  // 11回目: 脚で立つ系統は、体だけが動き、足先は地面に残る。act.curl（触れると縮む）は身を低くし、伸びは背を伸ばす。
  //   act.body（設計図の単位）は、画面全体をずらす代わりに体だけをずらす量（gl.mjs が shift から換算して渡す）
  const hdR = rig.ellipses[0]?.[3] ?? 0;
  const crouch = rig.legs ? (act?.curl ?? 0) * hdR * 0.22 : 0, bodyO = rig.legs && act?.body ? act.body : [0, 0];
  const dOf = i => sp ? [sp.dl[i][0] + bodyO[0], sp.dl[i][1] + bodyO[1] + crouch * (i === 0 ? 0.55 : 1)] : [0, 0];
  const put = (row, i, a, b, c2, d) => { const k = (row * TEX_W + i) * 4; out[k] = a; out[k + 1] = b; out[k + 2] = c2; out[k + 3] = d; };

  // 行0: 多角形の点（1テクセルに2点）、行1: 多角形の範囲、行2: 楕円、行3: 紐の点、行4: 目、行5: 斑点
  const pts = [];
  const ranges = [];
  const breathe = 1 + Math.sin(t * 1.8) * 0.022;
  rig.polys.forEach((p, i) => {
    const s = pts.length;
    // 放射腕の腕はゆっくり波打つ（中心のまわりに少し回し、伸び縮みする）
    const wave = p.arm >= 0 ? Math.sin(t * 1.1 + p.arm * 0.9) : 0;
    const a = wave * 0.05, k = 1 + wave * 0.035;
    // 9回目: 背骨で動く系統では、多角形は重心にいちばん近い節について行く
    const po = sp ? dOf(nearestSeg(rig.ellipses, p.pts.reduce((s2, q) => s2 + q[0], 0) / p.pts.length, p.pts.reduce((s2, q) => s2 + q[1], 0) / p.pts.length)) : [0, 0];
    for (const [x, y] of p.pts) {
      let dx = x - C0, dy = y - C0;
      if (p.arm >= 0) { const r = Math.hypot(dx, dy), g = Math.atan2(dy, dx) + a * Math.min(1, r / 30); dx = Math.cos(g) * r * k; dy = Math.sin(g) * r * k; }
      pts.push(X(C0 + dx + po[0], C0 + dy + po[1]));
    }
    ranges.push([s, p.pts.length, p.group]);
  });
  rig.membranes.forEach((m, i) => {
    const s = pts.length;
    const flap = (rig.limb === 'wing' ? Math.sin(t * 2.4 + i * 0.5) * 0.32 : Math.sin(t * 1.5 + i) * 0.14)
      + (act?.flap ? act.flap * Math.sin(act.ft * 17) * 0.55 : 0);   // 試作11: 驚いて速く羽ばたく
    const a = flap * m.side, ca = Math.cos(a), sa = Math.sin(a);
    const [ox, oy] = dOf(m.anchor ?? 0);                         // 9回目: 翼は付け根の節について行く
    for (const [x, y] of m.pts) {
      const dx = x - m.pivot[0], dy = y - m.pivot[1];
      pts.push(X(m.pivot[0] + ox + dx * ca - dy * sa, m.pivot[1] + oy + dx * sa + dy * ca));
    }
    ranges.push([s, m.pts.length, m.group]);
  });
  for (let i = 0; i < pts.length; i += 2) {
    const a = pts[i], b = pts[i + 1] || [0, 0];
    put(0, i >> 1, a[0], a[1], b[0], b[1]);
  }
  ranges.forEach((r, i) => put(1, i, r[0], r[1], r[2], 0));

  rig.ellipses.forEach(([x, y, rx, ry], i) => {
    const q = sp ? sp.press[i] : 0, [px, py] = X(x + dOf(i)[0], y + dOf(i)[1] + ry * 0.05 * q);   // 接地でつぶれた分、中心も下げて下端を地面に保つ
    put(2, i, px, py, rx * (2 - breathe) * (1 + 0.05 * q), ry * breathe * (1 - 0.05 * q));
  });

  let k = 0;
  rig.strands.forEach((s, si) => {
    const n = s.pts.length;
    if (s.leg) { k = legPose(rig, s, t, act, dOf, X, minR, put, k); return; }
    const phase = si * 1.3 + (s.back ? Math.PI : 0); // 前後で交互に振る
    const curl = 1 - 0.24 * (act?.curl ?? 0);          // 試作11: 触れると触手を根元へ縮める
    const [bx, by] = s.pts[0];
    const so = sp ? dOf(nearestSeg(rig.ellipses, bx, by)) : [0, 0];   // 9回目: 背骨で動く系統では、根元の節について行く
    // 試作11 の8回目（Muse 15:36「触手を一斉に伸ばすより、触れた側の触手だけが波打ち、先が持ち上がるほうが読める」）:
    //   触手の向き（根元から先）が触れた方向に近いほど大きく寄せて波打たせ、反対側の触手はほとんど動かさない
    const R = act?.reach;
    let rw = 0, nx = 0, ny = 0, rl = 0;
    if (R) {
      const [tx, ty] = s.pts[n - 1], dl = Math.hypot(tx - bx, ty - by) || 1;
      rl = Math.hypot(R[0], R[1]);
      const al = rl ? ((tx - bx) * R[0] + (ty - by) * R[1]) / (dl * rl) : 0;
      rw = Math.pow(Math.max(0, al), 1.5) * 1.7 + 0.1;
      nx = -(ty - by) / dl; ny = (tx - bx) / dl;
    }
    for (let j = 0; j < n; j++) {
      let [x, y] = s.pts[j];
      if (j > 0) {
        const [ax, ay] = s.pts[j - 1];
        const dx = x - ax, dy = y - ay, l = Math.hypot(dx, dy) || 1;
        const amp = 2.4 * Math.pow(j / (n - 1), 1.3);
        const sw = Math.sin(t * 1.7 - j * 0.75 + phase) * amp;
        x += (-dy / l) * sw; y += (dx / l) * sw;
      }
      const u = j / Math.max(1, n - 1), rk = R ? Math.pow(u, 1.3) * rw : 0;   // 先ほど大きく寄せる
      const wv = R ? Math.sin(j * 0.9 - (act.ft ?? 0) * 9) * Math.min(4, rl * 0.45) * rw * u : 0;   // 寄せた触手は波打つ
      const [px, py] = X(bx + so[0] + (x - bx) * curl + (R?.[0] ?? 0) * rk + nx * wv, by + so[1] + (y - by) * curl + (R?.[1] ?? 0) * rk + ny * wv);
      // 試作09: 触手は線ではなく塗る帯にする。4回目: 先の細いところにも最低の太さ（minR、Muse の意見）
      const r = Math.max(minR, (s.w0 + (s.w1 - s.w0) * (j / Math.max(1, n - 1))) * 0.85 + 0.35);
      put(3, k++, px, py, r, j === 0 ? (s.back ? 2 : 1) : 0);
    }
  });

  rig.eyes.forEach(([x, y, r, kind], i) => { const [px, py] = X(x + dOf(0)[0], y + dOf(0)[1]); put(4, i, px, py, r, kind); });
  rig.spots.forEach(([x, y, r], i) => { const d = sp ? dOf(nearestSeg(rig.ellipses, x, y)) : [0, 0]; const [px, py] = X(x + d[0], y + d[1]); put(5, i, px, py, r, 0); });

  // 試作13: 部品ごとの外接矩形。行6: 多角形（x0, y0, x1, y1）、行7: 紐1本ごと（太さを含む）
  ranges.forEach(([s, n], i) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let j = s; j < s + n; j++) { const [x, y] = pts[j]; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    put(6, i, x0, y0, x1, y1);
  });
  let si = -1, bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
  for (let i = 0; i < k; i++) {
    const o = (3 * TEX_W + i) * 4, x = out[o], y = out[o + 1], rr = out[o + 2];
    if (out[o + 3] > 0.5) { if (si >= 0) put(7, si, bx0, by0, bx1, by1); si++; bx0 = 1e9; by0 = 1e9; bx1 = -1e9; by1 = -1e9; }
    bx0 = Math.min(bx0, x - rr); by0 = Math.min(by0, y - rr); bx1 = Math.max(bx1, x + rr); by1 = Math.max(by1, y + rr);
  }
  if (si >= 0) put(7, si, bx0, by0, bx1, by1);

  return { data: out, nPoly: ranges.length, nEll: rig.ellipses.length, nStr: k, nEye: rig.eyes.length, nSpot: rig.spots.length, bob };
}

// まばたき（0 = 開いている、1 = 閉じている）。4.3秒ごとに0.16秒
export function blinkAt(t, id) {
  const T = 4.3 + (id % 7) * 0.13, f = (t % T) / T;
  const w = 0.16 / T;
  if (f < 1 - w) return 0;
  return Math.sin(((f - (1 - w)) / w) * Math.PI);
}
