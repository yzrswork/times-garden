// 試作10 の描画。WebGL2 を素で使う（ライブラリなし、ビルドなし）。
// パス: 生き物（観測窓の大きさのテクスチャ）→ 場面 → 明るいところを1/4に縮小 → ぼかし2回 → 合成。
// 性能（art-bible 8）: DPR は2まで。1フレームが20msを2秒続けて超えたら、描く解像度を下げる。
import { VS, CREATURE_FS, SCENE_FS, BRIGHT_FS, BLUR_FS, COMPOSE_FS } from './shaders.mjs';
import { pose, blinkAt, TEX_W, TEX_H } from './rig.mjs';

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
function target(gl, w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fb, w, h };
}
const set = (gl, loc, name, v) => {
  const l = loc[name]; if (l == null) return;
  if (typeof v === 'number') gl.uniform1f(l, v);
  else if (v.length === 2) gl.uniform2fv(l, v);
  else if (v.length === 3) gl.uniform3fv(l, v);
  else gl.uniform4fv(l, v);
};
const seti = (gl, loc, name, v) => { if (loc[name] != null) gl.uniform1i(loc[name], v); };

// mode: 'v4'（4回目、既定）、'v3'（3回目までの既定）、'v3big'（3回目の ?big）
export function createRenderer(canvas, { rig, scene, mode = 'v4', pull = 0.94 }) {
  const big = mode === 'v3big', v4 = mode === 'v4';
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 が使えない');
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const P = {
    cre: program(gl, CREATURE_FS), scene: program(gl, SCENE_FS),
    bright: program(gl, BRIGHT_FS), blur: program(gl, BLUR_FS), compose: program(gl, COMPOSE_FS),
  };
  const data = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, data);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, TEX_H, 0, gl.RGBA, gl.FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const poseBuf = new Float32Array(TEX_W * TEX_H * 4);

  let T = {}, layout = null, scale = 1, dpr = 1;
  function resize(lay) {
    layout = lay;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const k = dpr * scale;
    const W = Math.round(lay.view[0] * k), H = Math.round(lay.view[1] * k);
    canvas.width = W; canvas.height = H;
    const cs = Math.round(lay.lens[2] * 2 * k);
    for (const t of Object.values(T)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    T = {
      cre: target(gl, cs, cs), scene: target(gl, W, H),
      b0: target(gl, Math.max(1, W >> 2), Math.max(1, H >> 2)), b1: target(gl, Math.max(1, W >> 2), Math.max(1, H >> 2)),
    };
  }

  function quad() { gl.drawArrays(gl.TRIANGLES, 0, 3); }

  // react（試作11 の観察→反応→記録から使う。無ければいつもの姿）:
  //   { look: [x, y] 目の向き（-1〜1）, blink: 0〜1, pop: 大きさの増減（0.05 で5%大きく）, rim: 縁の光の増し（0〜1）, shift: [x, y] CSS px,
//     fire: 崖の火の明るさの増し（0〜1。火のある場面だけ）, limbs: rig.mjs の pose の act（羽ばたき、触手を縮める、伸ばす）,
//     pupil: 瞳の大きさ（1 がいつも）, ripple: [x, y, 秒, 強さ] 窓の座標の波紋 }
  let map = null;
  // 7回目: 触れていない間のしぐさ（v4。Muse 15:20「毎回同じ手応えから外れる」）。系統ごとに決まった間隔（8〜12秒）で、
  //   よそ見（崖の火があればそちら、無ければ上か横）、伸び（翼を広げる、触手を伸ばす）、体勢の小さな直し、のどれか1つを約2秒。
  //   時刻と系統の番号だけで決まる（乱数なし）
  const h01 = n => { let x = (n >>> 0) ^ 0x9e3779b9; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
  // いま起きているしぐさ: { k 何回目, dt 始まってからの秒, kind 0 よそ見 1 伸び 2 体勢の直し, glance よそ見の先 } か null。
  //   観察ノート（試作11）が「触れずに見ていた」記録に使う
  function idleEvent(t) {
    if (!v4 || t < 4) return null;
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
  function frame(t, lensOpen = 1, react = null) {
    if (!react) react = idleAct(t);
    const { view, lens, planet, star } = layout;
    const k = dpr * scale;
    const R = lens[2];
    // 設計図の単位 → CSS px。外接の箱が窓の直径の 0.62 に収まるように。
    // big（見比べ用）: 体の塊が窓の直径の 0.65 になるまで寄る。触手や翼の先は窓の外へはみ出してよい
    // v4（4回目、Muse 2026-12-13「主役を画面の4〜5割、顔が焦点」）: 体の塊が窓の直径の 0.72 まで寄り、
    //   顔（目の平均）と体の塊の中心のあいだを、窓の中心の少し上に置く。付属器の先は窓の縁で切れてよい
    // 5回目: Muse のレビューで全体を 0.94 倍に引く（触手が一斉に窓の縁で切れて「押し込まれた」感じを和らげる。?pull=0.92 などで見比べ）
    // 6回目: 目のない型（不定形の多く）は焦点になる顔がなく、0.72 まで寄ると窓いっぱいの石に見える。体の塊を 0.54 に抑え、住む場所を見せる
    const coreK = rig.eyes.length ? 0.72 : 0.54;
    const ppu = v4 ? Math.min((R * 2 * coreK * pull) / (rig.core.r * 2), (R * 4.4 * pull) / (rig.box.r * 2))
      : big ? Math.min((R * 1.3) / (rig.core.r * 2), (R * 3.2) / (rig.box.r * 2)) : (R * 1.4) / (rig.box.r * 2);
    const lim = (d) => Math.max(-rig.core.r * 0.3, Math.min(rig.core.r * 0.3, d * 0.55));   // 長い体で尾が切れすぎないように
    const ctr = v4 ? { cx: rig.core.cx + lim(rig.face.cx - rig.core.cx), cy: rig.core.cy + lim(rig.face.cy - rig.core.cy) }
      : big ? rig.core : rig.box;
    const pop = 0.88 + 0.12 * Math.min(1, lensOpen) + Math.sin(Math.min(1, lensOpen) * Math.PI) * 0.05; // 開くときに少しはねる
    const ppuA = ppu * pop * (1 + (react?.pop ?? 0));
    // 6回目（Muse のレビュー）: 陸の v4 は、体の底（尾）を地面の上面（窓の中心から 0.38R 下）に下ろして、浮いて見えないようにする。
    //   顔が窓の上半分に残る範囲（中心から 0.1R 上〜0.06R 下）でだけ動かす
    const landSit = v4 && scene.hab > 1.5;
    const fy = landSit ? Math.max(-0.1 * R, Math.min(0.06 * R, 0.38 * R - (rig.box.y1 - ctr.cy) * ppuA)) : -R * (v4 ? 0.1 : 0.08);
    // 11回目: 脚で立つ系統は、shift で画面ごとずらさず、体だけをずらす（足先が地面の上を滑らないように）
    const bodyShift = rig.legs ? react?.shift : null;
    const focus = [lens[0] + (bodyShift ? 0 : react?.shift?.[0] ?? 0), lens[1] + fy + (bodyShift ? 0 : react?.shift?.[1] ?? 0)];   // 窓の中心より少し上（足もとに地面を見せる）
    const half = R / ppuA;                          // テクスチャの半分の幅（設計図の単位）
    const box = [ctr.cx - half + (lens[0] - focus[0]) / ppuA, ctr.cy - half + (lens[1] - focus[1]) / ppuA, half * 2];

    // 1. 生き物
    const ps = pose(rig, t, poseBuf, v4 ? 2.2 / ppuA : 0, bodyShift ? { ...react?.limbs, body: [bodyShift[0] / ppuA, bodyShift[1] / ppuA] } : react?.limbs);   // v4: 付属器の先も 4.4 CSS px より細くしない
    gl.bindTexture(gl.TEXTURE_2D, data);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, TEX_H, gl.RGBA, gl.FLOAT, ps.data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.cre.fb);
    gl.viewport(0, 0, T.cre.w, T.cre.h);
    gl.useProgram(P.cre.p);
    const L = P.cre.loc, c = rig.colors;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, data); seti(gl, L, 'uData', 0);
    seti(gl, L, 'uNPoly', ps.nPoly); seti(gl, L, 'uNEll', ps.nEll); seti(gl, L, 'uNStr', ps.nStr);
    seti(gl, L, 'uNEye', ps.nEye); seti(gl, L, 'uNSpot', ps.nSpot);
    seti(gl, L, 'uPattern', rig.pattern); seti(gl, L, 'uCover', rig.cover);
    set(gl, L, 'uBox', box); set(gl, L, 'uRes', [T.cre.w, T.cre.h]);
    set(gl, L, 'uOutline', 2.1 / ppuA); set(gl, L, 'uK', rig.smooth); set(gl, L, 'uSteps3', rig.steps3);
    // 6回目: 出会いの一瞬（v4）。窓が開いたあと、主役がこちらに気づいて見返し、1回まばたきしてから、いつもの目の動きに戻る
    const gIn = Math.max(0, Math.min(1, (t - 1.25) / 0.22)), gOut = Math.max(0, Math.min(1, (t - 2.7) / 0.6));
    const greet = v4 ? gIn * (1 - gOut) : 0;
    const idleLook = [Math.sin(t * 0.37) * 0.8, Math.sin(t * 0.53) * 0.5];
    const greetBlink = v4 ? Math.max(0, 1 - Math.abs(t - 1.62) / 0.07) : 0;
    set(gl, L, 'uBlink', react?.blink ?? Math.max(blinkAt(t, rig.id), greetBlink)); set(gl, L, 'uTime', t); set(gl, L, 'uH', rig.h); set(gl, L, 'uW', rig.w); set(gl, L, 'uFaceK', v4 ? 1 : 0); set(gl, L, 'uPupil', react?.pupil ?? 1);
    set(gl, L, 'uLook', react?.look ?? [idleLook[0] * (1 - greet), idleLook[1] * (1 - greet)]);
    for (const [u, v] of [['uBase', c.base], ['uShade', c.shade], ['uLight', c.light], ['uBack', c.back], ['uPat', c.pat],
      ['uInk', c.ink], ['uRim', c.rim.map(x => x * (1 + 1.6 * (react?.rim ?? 0)))], ['uAccent', c.accent], ['uIris', c.iris], ['uBounce', scene.bounce]]) set(gl, L, u, v);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    quad();

    // 2. 場面
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.scene.fb);
    gl.viewport(0, 0, T.scene.w, T.scene.h);
    gl.useProgram(P.scene.p);
    const S = P.scene.loc;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.cre.tex); seti(gl, S, 'uCreature', 0);
    set(gl, S, 'uView', view); set(gl, S, 'uDpr', k); set(gl, S, 'uTime', t);
    set(gl, S, 'uSeed', scene.seed); set(gl, S, 'uLandTh', scene.landTh); set(gl, S, 'uIce', scene.ice);
    set(gl, S, 'uLensOpen', lensOpen); set(gl, S, 'uHab', scene.hab);
    set(gl, S, 'uPlanet', planet); set(gl, S, 'uLens', lens); set(gl, S, 'uStar', star);
    set(gl, S, 'uCreRect', [lens[0] - R, lens[1] - R, R * 2, R * 2]);
    // 顔の位置（窓の座標 u）。v4 は窓の中の光と陰りを顔に合わせて、視線を顔に集める
    const faceP = [focus[0] + (rig.face.cx - ctr.cx) * ppuA, focus[1] + (rig.face.cy - ctr.cy) * ppuA];
    // 画面の位置と設計図の位置の対応（触った場所の判定に使う）
    map = { faceP, focus, ctr, ppuA, R, lens, planet, coreR: rig.core.r * ppuA, coreP: [focus[0] + (rig.core.cx - ctr.cx) * ppuA, focus[1] + (rig.core.cy - ctr.cy) * ppuA] };
    set(gl, S, 'uFace', [(faceP[0] - lens[0]) / R, (faceP[1] - lens[1]) / R]); set(gl, S, 'uFocusK', v4 ? 1 : 0); set(gl, S, 'uFire', scene.fire ? 1 + (react?.fire ?? 0) : 0); set(gl, S, 'uRipple', react?.ripple ?? [0, 0, 0, 0]);
    // 接地影: 体の底（外接の箱の下端）の真下の地面。浮く種は広く薄く、上下の揺れで大きさが変わる
    const bottom = focus[1] + (rig.box.y1 - ctr.cy) * ppuA;
    // 9回目: 背骨で動く系統（体節型）は、地面の上面を静止の姿勢の腹の下端に合わせる（腹が地面に着き、すき間に浮いて見えない）。
    //   地面の上面は基準より下がり（ブロックの高さとばらつき）、描いた腹は輪郭のぶん設計図より少し上に出る。
    //   2820 の画面のピクセルで測ると、基準を腹の下端から 0.13R 上に置くと、腹の下端が草の上面に少し沈む
    const belly = rig.spine ? focus[1] + ((rig.legs ? rig.ground : Math.max(...rig.ellipses.map(e => e[1] + e[3]))) - ctr.cy) * ppuA : null;   // 11回目: 脚で立つ系統は足先
    const gBase = landSit && belly != null ? Math.max(0.2, Math.min(0.5, (belly - lens[1]) / R - 0.13)) : -9;
    set(gl, S, 'uGroundY', gBase); map.gBase = gBase; map.belly = belly;
    const groundY = gBase > -5 ? lens[1] + R * (gBase + 0.11) : lens[1] + R * (scene.hab > 1.5 ? (v4 ? 0.39 : 0.62) : 0.68);
    const lift = Math.max(0, groundY - bottom - ps.bob * ppuA);
    // v4: 体の塊の長さの約65%の楕円（Muse）。浮くほど広く薄く
    const spread = v4 ? rig.core.r * 2 * 0.33 * ppuA * (1 + Math.min(0.6, lift / R))
      : (rig.box.x1 - rig.box.x0) * 0.5 * ppuA * (0.7 + Math.min(0.6, lift / R));
    set(gl, S, 'uShadow', [v4 ? map.coreP[0] : focus[0], groundY, spread, spread * 0.22]);   // v4: 体の塊の真下
    for (const [u, v] of Object.entries(scene.colors)) set(gl, S, u, v);
    quad();

    // 3. ブルーム
    gl.useProgram(P.bright.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.b0.fb); gl.viewport(0, 0, T.b0.w, T.b0.h);
    gl.bindTexture(gl.TEXTURE_2D, T.scene.tex); seti(gl, P.bright.loc, 'uTex', 0);
    set(gl, P.bright.loc, 'uTexel', [1 / T.b0.w, 1 / T.b0.h]);
    quad();
    gl.useProgram(P.blur.p);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.b1.fb); gl.bindTexture(gl.TEXTURE_2D, T.b0.tex);
      set(gl, P.blur.loc, 'uDir', [(1 + i) / T.b0.w, 0]); set(gl, P.blur.loc, 'uRes', [T.b0.w, T.b0.h]); quad();
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.b0.fb); gl.bindTexture(gl.TEXTURE_2D, T.b1.tex);
      set(gl, P.blur.loc, 'uDir', [0, (1 + i) / T.b0.h]); quad();
    }

    // 4. 合成
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(P.compose.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.scene.tex); seti(gl, P.compose.loc, 'uScene', 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.b0.tex); seti(gl, P.compose.loc, 'uBloom', 1);
    gl.activeTexture(gl.TEXTURE0);
    set(gl, P.compose.loc, 'uRes', [canvas.width, canvas.height]); set(gl, P.compose.loc, 'uBloomK', 0.7);
    quad();
  }

  // 解像度の自動調整（1, 0.75, 0.5）
  const steps = [1, 0.75, 0.5];
  let slow = 0;
  function adapt(dtMs) {
    if (dtMs > 20) slow += dtMs; else slow = Math.max(0, slow - dtMs * 0.5);
    if (slow > 2000) {
      const i = steps.indexOf(scale);
      if (i < steps.length - 1) { scale = steps[i + 1]; resize(layout); }
      slow = 0;
    }
  }

  return { resize, frame, adapt, idleAt: idleEvent, get scale() { return scale; }, get map() { return map; }, gl };
}
