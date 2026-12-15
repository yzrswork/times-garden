// 試作13 の描画。試作10 の gl.mjs を写して、パスの組み方を変えた。WebGL2 を素で使う（ライブラリなし、ビルドなし）。
//
// 焼き置き（解像度や画面の大きさが変わったときだけ。bake）:
//   宇宙 → その明るいところのぼかしを足して1枚（bg）、惑星の地図（map、一度だけ）、
//   窓の中の奥（hb、半分の解像度で描いて2回ぼかす）、窓の中の地面（hn、くっきり）
// 毎フレーム（frame）: 生き物（外接矩形の中だけ）→ 生き物の明るいところ（窓の 1/4）を縦横にぼかす → 合成（画面）
//
// 性能（art-bible 8）: DPR は2まで。1フレームが予算（60fps では 20ms、30fps では 40ms）を2秒続けて超えたら、品質を1段下げる。
//   段: 画面（背景と合成）の倍率を先に下げ、主役の倍率は1段遅れて下げる（主役が先に粗くならないように）
import { VS, CREATURE_FS, BG_FS, MAP_FS, HAB_FS, BRIGHT_FS, BLUR_FS, MERGE_FS, COMPOSE_FS } from './shaders.mjs';
import { pose, blinkAt, TEX_W, TEX_H } from './rig.mjs';

export const LEVELS = [
  { bg: 1, cre: 1 }, { bg: 0.75, cre: 1 }, { bg: 0.75, cre: 0.75 }, { bg: 0.5, cre: 0.75 }, { bg: 0.5, cre: 0.5 },
];

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n').slice(0, 4000));
  return s;
}
function program(gl, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i); loc[u.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, u.name); }
  return { p, loc };
}
function target(gl, w, h, wrap = gl.CLAMP_TO_EDGE) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fb, w, h };
}
const drop = (gl, t) => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } };
const set = (gl, loc, name, v) => {
  const l = loc[name]; if (l == null) return;
  if (typeof v === 'number') gl.uniform1f(l, v);
  else if (v.length === 2) gl.uniform2fv(l, v);
  else if (v.length === 3) gl.uniform3fv(l, v);
  else gl.uniform4fv(l, v);
};
const seti = (gl, loc, name, v) => { if (loc[name] != null) gl.uniform1i(loc[name], v); };

// level: 品質の段を固定する（?q=0〜4。比べと測定用）。null なら自動
export function createRenderer(canvas, { rig, scene, pull = 0.94, level: fixedLevel = null }) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 が使えない');
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const P = {
    cre: program(gl, CREATURE_FS), bg: program(gl, BG_FS), map: program(gl, MAP_FS), hab: program(gl, HAB_FS),
    bright: program(gl, BRIGHT_FS), blur: program(gl, BLUR_FS), merge: program(gl, MERGE_FS), compose: program(gl, COMPOSE_FS),
  };
  const data = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, data);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, TEX_H, 0, gl.RGBA, gl.FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const poseBuf = new Float32Array(TEX_W * TEX_H * 4);

  // 測定: パスごとの描画ピクセル数と、描画呼び出し数（bench.mjs が読む）
  const stats = { draws: 0, px: {} };
  function quad(name, w, h) { gl.drawArrays(gl.TRIANGLES, 0, 3); stats.draws++; stats.px[name] = (stats.px[name] ?? 0) + Math.round(w * h); }
  function to(t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); gl.viewport(0, 0, t ? t.w : canvas.width, t ? t.h : canvas.height); }
  function blur(src, tmp, w, h, step, name) {   // 縦横に1回ずつ（結果は src に戻る）
    gl.useProgram(P.blur.p); const B = P.blur.loc;
    gl.activeTexture(gl.TEXTURE0); seti(gl, B, 'uTex', 0);
    to(tmp); gl.bindTexture(gl.TEXTURE_2D, src.tex); set(gl, B, 'uDir', [step / w, 0]); set(gl, B, 'uRes', [w, h]); quad(name, w, h);
    to(src); gl.bindTexture(gl.TEXTURE_2D, tmp.tex); set(gl, B, 'uDir', [0, step / h]); quad(name, w, h);
  }

  // 惑星の地図（場面が決まれば一度だけ）
  const MAP_W = 1024, MAP_H = 512;
  const map = target(gl, MAP_W, MAP_H, gl.REPEAT);
  {
    to(map); gl.useProgram(P.map.p); const M = P.map.loc;
    set(gl, M, 'uRes', [MAP_W, MAP_H]); set(gl, M, 'uSeed', scene.seed); set(gl, M, 'uLandTh', scene.landTh); set(gl, M, 'uIce', scene.ice);
    for (const u of ['uOcean', 'uShallow', 'uLand', 'uLand2']) set(gl, M, u, scene.colors[u]);
    quad('bake', MAP_W, MAP_H);
  }

  let T = {}, layout = null, dpr = 1, level = fixedLevel ?? 0, k = 1, kc = 1;
  const lv = () => LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];

  let map_ = null;
  // 7回目: 触れていない間のしぐさ（v4。Muse 15:20「毎回同じ手応えから外れる」）。系統ごとに決まった間隔（8〜12秒）で、
  //   よそ見（崖の火があればそちら、無ければ上か横）、伸び（翼を広げる、触手を伸ばす）、体勢の小さな直し、のどれか1つを約2秒。
  //   時刻と系統の番号だけで決まる（乱数なし）
  const h01 = n => { let x = (n >>> 0) ^ 0x9e3779b9; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
  // いま起きているしぐさ: { k 何回目, dt 始まってからの秒, kind 0 よそ見 1 伸び 2 体勢の直し, glance よそ見の先 } か null。
  //   観察ノート（試作11）が「触れずに見ていた」記録に使う
  function idleEvent(t) {
    if (t < 4) return null;
    const P = 8 + 4 * h01(rig.id * 13 + 7), k = Math.floor((t - 4) / P);
    const dt = t - (4 + k * P + h01(rig.id * 31 + k) * (P - 2.5));
    if (dt < 0 || dt > 2) return null;
    // 最初の3回は3種類を1回ずつ（順番は系統で決まる）。そのあとは系統と回数で決まる散らし。
    //   完全に散らすと、3種類そろうまでに系統によっては3分以上かかった（中央49秒）
    const r0 = Math.floor(h01(rig.id * 97) * 3), dir = h01(rig.id * 89) < 0.5 ? 1 : 2;
    let kind = k < 3 ? (r0 + k * dir) % 3 : Math.floor(h01(rig.id * 97 + k * 7) * 3);
    if (kind === 0 && !rig.eyes.length) kind = 2;   // 目のない型はよそ見が見えないので、体勢の直しにする
    const glance = kind ? null : scene.fire && scene.hab > 1.5 ? 'fire' : h01(rig.id + k) < 0.5 ? 'up' : 'side';
    return { k, dt, kind, glance };
  }
  function idleAct(t) {
    const ev = idleEvent(t);
    if (!ev) return null;
    const { k, dt, kind } = ev, env = Math.sin(dt / 2 * Math.PI);
    const idle = [Math.sin(t * 0.37) * 0.8, Math.sin(t * 0.53) * 0.5];
    if (kind === 0) {
      const m = Math.min(1, dt / 0.15) * (1 - Math.max(0, Math.min(1, (dt - 1.5) / 0.4)));
      const tgt = ev.glance === 'fire' ? [-1.4, 0.2] : ev.glance === 'up' ? [0.3, -1.3] : [1.3 * (h01(k * 3 + 1) < 0.5 ? -1 : 1), 0];
      return { look: [idle[0] + (tgt[0] - idle[0]) * m, idle[1] + (tgt[1] - idle[1]) * m], pupil: 1 + 0.12 * env };
    }
    if (kind === 1) {
      const limbs = rig.limb === 'wing' ? { flap: env * 0.8, ft: dt } : rig.strands.length ? { curl: -0.45 * env, ft: dt } : null;
      return { limbs, pop: 0.025 * env };
    }
    return { shift: [(h01(rig.id * 5 + k) < 0.5 ? -1 : 1) * 6 * env, 2 * env], pop: 0.012 * env };
  }

  // 主役の置き場所（試作10 の frame の前半と同じ計算）。焼き置きは、窓が開ききって反応の無い姿（rest）で計算する
  function place(lensOpen, react) {
    const { lens } = layout;
    const R = lens[2];
    const coreK = rig.eyes.length ? 0.72 : 0.54;
    const ppu = Math.min((R * 2 * coreK * pull) / (rig.core.r * 2), (R * 4.4 * pull) / (rig.box.r * 2));
    const lim = (d) => Math.max(-rig.core.r * 0.3, Math.min(rig.core.r * 0.3, d * 0.55));
    const ctr = { cx: rig.core.cx + lim(rig.face.cx - rig.core.cx), cy: rig.core.cy + lim(rig.face.cy - rig.core.cy) };
    const pop = 0.88 + 0.12 * Math.min(1, lensOpen) + Math.sin(Math.min(1, lensOpen) * Math.PI) * 0.05;
    const ppuA = ppu * pop * (1 + (react?.pop ?? 0));
    const landSit = scene.hab > 1.5;
    const fy = landSit ? Math.max(-0.1 * R, Math.min(0.06 * R, 0.38 * R - (rig.box.y1 - ctr.cy) * ppuA)) : -R * 0.1;
    const bodyShift = rig.legs ? react?.shift : null;
    const focus = [lens[0] + (bodyShift ? 0 : react?.shift?.[0] ?? 0), lens[1] + fy + (bodyShift ? 0 : react?.shift?.[1] ?? 0)];
    const half = R / ppuA;
    const box = [ctr.cx - half + (lens[0] - focus[0]) / ppuA, ctr.cy - half + (lens[1] - focus[1]) / ppuA, half * 2];
    const faceP = [focus[0] + (rig.face.cx - ctr.cx) * ppuA, focus[1] + (rig.face.cy - ctr.cy) * ppuA];
    const coreP = [focus[0] + (rig.core.cx - ctr.cx) * ppuA, focus[1] + (rig.core.cy - ctr.cy) * ppuA];
    const belly = rig.spine ? focus[1] + ((rig.legs ? rig.ground : Math.max(...rig.ellipses.map(e => e[1] + e[3]))) - ctr.cy) * ppuA : null;
    const gBase = landSit && belly != null ? Math.max(0.2, Math.min(0.5, (belly - lens[1]) / R - 0.13)) : -9;
    return { R, ppuA, ctr, focus, box, faceP, coreP, belly, gBase, bodyShift, landSit };
  }

  function resize(lay) {
    layout = lay;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    k = dpr * lv().bg; kc = dpr * lv().cre;
    const W = Math.round(lay.view[0] * k), H = Math.round(lay.view[1] * k);
    canvas.width = W; canvas.height = H;
    const R = lay.lens[2];
    const cs = Math.round(R * 2 * kc), ls = Math.round(R * 2 * k);
    for (const t of Object.values(T)) drop(gl, t);
    T = {
      cre: target(gl, cs, cs), cb0: target(gl, cs / 4, cs / 4), cb1: target(gl, cs / 4, cs / 4),
      bg: target(gl, W, H), hb: target(gl, ls / 2, ls / 2), hn: target(gl, ls, ls),
      hm: scene.hab > 1.5 ? target(gl, ls, ls) : target(gl, 1, 1),   // 2回目: 陸の中景（崖と近い丘）。くっきり
    };
    bake();
  }

  // 焼き置き。動かない層を1回だけ描く
  function bake() {
    const { view, lens, planet, star } = layout;
    const R = lens[2];
    const pl = place(1, null);
    const W = T.bg.w, H = T.bg.h;
    // 宇宙: 描いて、明るいところを 1/4 でぼかして足す（試作10 では毎フレームしていたブルームのうち、動かない部分）
    const raw = target(gl, W, H), b0 = target(gl, W / 4, H / 4), b1 = target(gl, W / 4, H / 4);
    to(raw); gl.useProgram(P.bg.p);
    const G = P.bg.loc;
    set(gl, G, 'uView', view); set(gl, G, 'uDpr', k); set(gl, G, 'uSeed', scene.seed);
    set(gl, G, 'uPlanet', planet); set(gl, G, 'uStar', star);
    for (const u of ['uBg0', 'uBg1', 'uGlow', 'uAccent']) set(gl, G, u, scene.colors[u]);
    quad('bake', W, H);
    to(b0); gl.useProgram(P.bright.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, raw.tex);
    seti(gl, P.bright.loc, 'uTex', 0); set(gl, P.bright.loc, 'uTexel', [1 / b0.w, 1 / b0.h]); set(gl, P.bright.loc, 'uTh', 0.62);
    quad('bake', b0.w, b0.h);
    for (let i = 0; i < 2; i++) blur(b0, b1, b0.w, b0.h, 1 + i, 'bake');
    to(T.bg); gl.useProgram(P.merge.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, raw.tex); seti(gl, P.merge.loc, 'uTex', 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b0.tex); seti(gl, P.merge.loc, 'uBloom', 1);
    gl.activeTexture(gl.TEXTURE0);
    set(gl, P.merge.loc, 'uRes', [W, H]); set(gl, P.merge.loc, 'uK', 0.7);
    quad('bake', W, H);
    drop(gl, raw); drop(gl, b0); drop(gl, b1);

    // 窓の中: 奥（半分の解像度で描いて2回ぼかす）と、地面（くっきり）
    gl.useProgram(P.hab.p);
    const Hb = P.hab.loc;
    set(gl, Hb, 'uSeed', scene.seed); set(gl, Hb, 'uHab', scene.hab); set(gl, Hb, 'uGroundY', pl.gBase);
    set(gl, Hb, 'uFace', [(pl.faceP[0] - lens[0]) / R, (pl.faceP[1] - lens[1]) / R]);
    set(gl, Hb, 'uShadowX', (pl.coreP[0] - lens[0]) / R); set(gl, Hb, 'uLensPx', R);
    for (const u of ['uBg0', 'uBg1', 'uGlow', 'uAccent', 'uWater0', 'uWater1', 'uGround', 'uGroundTop', 'uLand', 'uInk']) set(gl, Hb, u, scene.colors[u]);
    to(T.hb); set(gl, Hb, 'uRes', [T.hb.w, T.hb.h]); set(gl, Hb, 'uLayer', 0); quad('bake', T.hb.w, T.hb.h);
    to(T.hn); gl.useProgram(P.hab.p); set(gl, Hb, 'uRes', [T.hn.w, T.hn.h]); set(gl, Hb, 'uLayer', 1); quad('bake', T.hn.w, T.hn.h);
    if (scene.hab > 1.5) { to(T.hm); set(gl, Hb, 'uRes', [T.hm.w, T.hm.h]); set(gl, Hb, 'uLayer', 2); quad('bake', T.hm.w, T.hm.h); }
    else { to(T.hm); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    const tmp = target(gl, T.hb.w, T.hb.h);
    blur(T.hb, tmp, T.hb.w, T.hb.h, 1, 'bake');   // ぼかしは1回（2回では水面や遠景の形が消えた）
    drop(gl, tmp);
    stats.draws = 0; stats.px = {};
  }

  // 生き物の外接矩形（設計図の単位）。姿勢のデータから毎フレーム求める
  function bounds(ps) {
    const d = ps.data, W4 = TEX_W * 4;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const add = (x, y, r) => { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
    for (let i = 0; i < ps.nPoly; i++) {
      const s = d[W4 + i * 4], n = d[W4 + i * 4 + 1];
      for (let j = s; j < s + n; j++) { const o = (j >> 1) * 4 + (j & 1) * 2; add(d[o], d[o + 1], 0); }
    }
    for (let i = 0; i < ps.nEll; i++) { const o = 2 * W4 + i * 4; x0 = Math.min(x0, d[o] - d[o + 2]); x1 = Math.max(x1, d[o] + d[o + 2]); y0 = Math.min(y0, d[o + 1] - d[o + 3]); y1 = Math.max(y1, d[o + 1] + d[o + 3]); }
    for (let i = 0; i < ps.nStr; i++) { const o = 3 * W4 + i * 4; add(d[o], d[o + 1], d[o + 2]); }
    for (let i = 0; i < ps.nEye; i++) { const o = 4 * W4 + i * 4; add(d[o], d[o + 1], d[o + 2] * 2.2); }
    return [x0, y0, x1, y1];
  }

  function frame(t, lensOpen = 1, react = null) {
    if (!react) react = idleAct(t);
    const { view, lens, planet } = layout;
    const pl = place(lensOpen, react);
    const { R, ppuA, ctr, focus, box, bodyShift } = pl;
    stats.draws = 0; stats.px = {};

    // 1. 生き物（外接矩形の中だけ）
    const ps = pose(rig, t, poseBuf, 2.2 / ppuA, bodyShift ? { ...react?.limbs, body: [bodyShift[0] / ppuA, bodyShift[1] / ppuA] } : react?.limbs);
    gl.bindTexture(gl.TEXTURE_2D, data);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, TEX_H, gl.RGBA, gl.FLOAT, ps.data);
    to(T.cre);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const ow = 2.1 / ppuA;
    const m = 3 + ow * 2 + (rig.pattern === 4 ? 28 : 0) + (rig.cover === 2 ? 1 : 0);
    const bb = bounds(ps), cs = T.cre.w, toPx = v => v / box[2] * cs;
    const sx0 = Math.max(0, Math.floor(toPx(bb[0] - m - box[0]))), sx1 = Math.min(cs, Math.ceil(toPx(bb[2] + m - box[0])));
    const sy0 = Math.max(0, Math.floor(toPx(bb[1] - m - box[1]))), sy1 = Math.min(cs, Math.ceil(toPx(bb[3] + m - box[1])));
    const sw = Math.max(0, sx1 - sx0), sh = Math.max(0, sy1 - sy0);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(sx0, cs - sy1, sw, sh);
    gl.useProgram(P.cre.p);
    const L = P.cre.loc, c = rig.colors;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, data); seti(gl, L, 'uData', 0);
    seti(gl, L, 'uNPoly', ps.nPoly); seti(gl, L, 'uNEll', ps.nEll); seti(gl, L, 'uNStr', ps.nStr);
    seti(gl, L, 'uNEye', ps.nEye); seti(gl, L, 'uNSpot', ps.nSpot);
    seti(gl, L, 'uPattern', rig.pattern); seti(gl, L, 'uCover', rig.cover);
    set(gl, L, 'uBox', box); set(gl, L, 'uRes', [cs, cs]);
    set(gl, L, 'uOutline', ow);
    { const dx = layout.star[0] - lens[0], dy = layout.star[1] - lens[1], dl = Math.hypot(dx, dy) || 1; set(gl, L, 'uL', [dx / dl * 0.65, dy / dl * 0.65, 0.76]); }
    // 求める距離の上限: 輪郭と縁の光、発光のにじみ、体が後ろの層に落とす陰の届く範囲
    const hasBack = rig.polys.some(p => p.group === 1) || rig.strands.some(s => s.back) || rig.membranes.some(mb => mb.group === 3);
    set(gl, L, 'uCut', 4 + ow * 2 + (rig.pattern === 4 ? 28 : 0) + (hasBack ? Math.min(rig.h, rig.w) * 0.42 * 0.5 : 0)); set(gl, L, 'uK', rig.smooth); set(gl, L, 'uSteps3', rig.steps3);
    const gIn = Math.max(0, Math.min(1, (t - 1.25) / 0.22)), gOut = Math.max(0, Math.min(1, (t - 2.7) / 0.6));
    const greet = gIn * (1 - gOut);
    const idleLook = [Math.sin(t * 0.37) * 0.8, Math.sin(t * 0.53) * 0.5];
    const greetBlink = Math.max(0, 1 - Math.abs(t - 1.62) / 0.07);
    set(gl, L, 'uBlink', react?.blink ?? Math.max(blinkAt(t, rig.id), greetBlink)); set(gl, L, 'uTime', t); set(gl, L, 'uH', rig.h); set(gl, L, 'uW', rig.w); set(gl, L, 'uFaceK', 1); set(gl, L, 'uPupil', react?.pupil ?? 1);
    set(gl, L, 'uLook', react?.look ?? [idleLook[0] * (1 - greet), idleLook[1] * (1 - greet)]);
    for (const [u, v] of [['uBase', c.base], ['uShade', c.shade], ['uLight', c.light], ['uBack', c.back], ['uPat', c.pat],
      ['uInk', c.ink], ['uRim', c.rim.map(x => x * (1 + 1.6 * (react?.rim ?? 0)))], ['uAccent', c.accent], ['uIris', c.iris], ['uBounce', scene.bounce]]) set(gl, L, u, v);
    quad('creature', sw, sh);
    gl.disable(gl.SCISSOR_TEST);

    // 2. 生き物の明るいところ（目の光、縁の光、発光）だけを 1/4 でぼかす
    to(T.cb0); gl.useProgram(P.bright.p); gl.bindTexture(gl.TEXTURE_2D, T.cre.tex);
    seti(gl, P.bright.loc, 'uTex', 0); set(gl, P.bright.loc, 'uTexel', [1 / T.cb0.w, 1 / T.cb0.h]); set(gl, P.bright.loc, 'uTh', 0.62);
    quad('bloom', T.cb0.w, T.cb0.h);
    blur(T.cb0, T.cb1, T.cb0.w, T.cb0.h, 1.5, 'bloom');

    // 3. 合成
    const faceP = pl.faceP;
    map_ = { faceP, focus, ctr, ppuA, R, lens, planet, coreR: rig.core.r * ppuA, coreP: pl.coreP, gBase: pl.gBase, belly: pl.belly };
    const bottom = focus[1] + (rig.box.y1 - ctr.cy) * ppuA;
    const groundY = pl.gBase > -5 ? lens[1] + R * (pl.gBase + 0.11) : lens[1] + R * (scene.hab > 1.5 ? 0.39 : 0.68);
    const lift = Math.max(0, groundY - bottom - ps.bob * ppuA);
    const spread = rig.core.r * 2 * 0.33 * ppuA * (1 + Math.min(0.6, lift / R));
    to(null); gl.useProgram(P.compose.p);
    const C = P.compose.loc;
    const bind = (unit, tex, name) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); seti(gl, C, name, unit); };
    bind(0, T.bg.tex, 'uBg'); bind(1, map.tex, 'uMap'); bind(2, T.hb.tex, 'uHabB'); bind(3, T.hn.tex, 'uHabN');
    bind(4, T.cre.tex, 'uCre'); bind(5, T.cb0.tex, 'uCreBloom'); bind(6, T.hm.tex, 'uHabM');
    gl.activeTexture(gl.TEXTURE0);
    set(gl, C, 'uView', view); set(gl, C, 'uRes', [canvas.width, canvas.height]); set(gl, C, 'uDpr', k); set(gl, C, 'uTime', t);
    set(gl, C, 'uSeed', scene.seed); set(gl, C, 'uLensOpen', lensOpen); set(gl, C, 'uHab', scene.hab); set(gl, C, 'uFire', scene.fire ? 1 : 0);
    set(gl, C, 'uLite', level >= 3 ? 1 : 0);
    set(gl, C, 'uPlanet', planet); set(gl, C, 'uLens', lens);
    set(gl, C, 'uShadow', [pl.coreP[0], groundY, spread, spread * 0.22]);
    set(gl, C, 'uFace', [(faceP[0] - lens[0]) / R, (faceP[1] - lens[1]) / R]);
    for (const u of ['uBg0', 'uBg1', 'uGlow', 'uAccent', 'uWater0', 'uWater1', 'uGround', 'uInk']) set(gl, C, u, scene.colors[u]);
    quad('compose', canvas.width, canvas.height);
  }

  // 品質の自動調整
  let slow = 0;
  function adapt(dtMs, budget = 20) {
    if (fixedLevel != null) return;
    if (dtMs > budget) slow += dtMs; else slow = Math.max(0, slow - dtMs * 0.5);
    if (slow > 2000) {
      if (level < LEVELS.length - 1) { level++; resize(layout); }
      slow = 0;
    }
  }

  return {
    resize, frame, adapt, idleAt: idleEvent, stats, gl, rebake: () => resize(layout),
    get scale() { return lv().bg; }, get level() { return level; }, get creScale() { return lv().cre; }, get map() { return map_; },
  };
}
