// 試作10 のシェーダー。描画側なので Math.sin などを使ってよい（CLAUDE.md の決定論はシミュレーションの決まり）。
// 雑音は座標のハッシュから作り、乱数は使わない。同じ (状態, 時刻) からは同じ絵になる。

export const VS = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0., 1.); }`;

const COMMON = `#version 300 es
precision highp float;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash13(i), hash13(i+vec3(1,0,0)), f.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3lo(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 3; i++){ s += a * vnoise3(p); p = p * 2.03 + 11.7; a *= .5; } return s / .875; }
float fbm3(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * vnoise3(p); p = p * 2.03 + 11.7; a *= .5; } return s; }
float vnoise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y); }
float fbm2(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vnoise2(p); p = p * 2.07 + 5.3; a *= .5; } return s; }
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
`;

/* ---------- 生き物（観測窓の中の主役） ---------- */
// 出力は乗算済みアルファ。光の縁と発光は、アルファを増やさずに色へ足す（加算になる）。
export const CREATURE_FS = COMMON + `
uniform sampler2D uData;
uniform int uNPoly, uNEll, uNStr, uNEye, uNSpot;
uniform vec3 uBox;          // 設計図の座標で、テクスチャの左上 (x, y) と一辺
uniform vec2 uRes;
uniform float uOutline;     // 輪郭の太さ（設計図の単位）
uniform float uK, uSteps3, uBlink, uTime, uH, uW;
uniform int uPattern, uCover;
uniform vec3 uBase, uShade, uLight, uBack, uPat, uInk, uRim, uAccent, uIris, uBounce;
uniform vec2 uLook;
uniform float uPupil;       // 瞳の大きさ（1 がいつも。試作11 の反応で縮んだり開いたりする）
uniform float uFaceK;       // 1: 4回目以降の画面（顔のまわりの斑点を淡く、腹を一段暗く）
out vec4 o;

vec4 T(int x, int y){ return texelFetch(uData, ivec2(x, y), 0); }
vec2 P(int k){ vec4 t = T(k >> 1, 0); return (k & 1) == 0 ? t.xy : t.zw; }
float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float sdEll(vec2 p, vec2 r){ float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.) / max(k1, 1e-4); }
float sdSeg(vec2 p, vec2 a, vec2 b, float ra, float rb){
  vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float sdPoly(vec2 p, int s, int n){
  vec2 v0 = P(s); float d = dot(p - v0, p - v0), sg = 1.;
  for (int i = 0; i < n; i++){
    int j = i == 0 ? n - 1 : i - 1;
    vec2 vi = P(s + i), vj = P(s + j), e = vj - vi, w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0., 1.);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) sg = -sg;
  }
  return sg * sqrt(d);
}

// 擬似法線: 距離場の勾配を横向き成分に、内側への深さを上向き成分にする（膨らませた形）
vec3 nrm(float d, vec2 g, float R){
  float k = clamp(-d / R, 0., 1.); k = 1. - (1. - k) * (1. - k);
  return normalize(vec3(g * (1. - k), k + .18));
}
const vec3 L = vec3(-.42, -.5, .76);   // palette.mjs の LIGHT と同じ向き（左上から）
const vec2 RIM = vec2(-.62, -.78);

vec3 cel(vec3 alb, vec3 n, float steps3){
  float lam = dot(n, normalize(L));
  float a1 = smoothstep(.16, .22, lam), a2 = smoothstep(.70, .76, lam);
  vec3 sh = alb * uShade / max(uBase, vec3(.02));
  vec3 li = alb * uLight / max(uBase, vec3(.02));
  vec3 c = mix(sh, alb, a1);
  c = mix(c, li, a2 * steps3);
  return c;
}

// 膜（翼、ひれ）の骨組み。膜の点列は rig.mjs の membranePoly のとおり
//   0: 付け根、1〜4: 前縁（4 が先端）、5〜n-1: 後ろの縁（n-1 が終わり）
// 前縁に太い骨（腕）が通り、前縁の中ほど（手首）から指の骨が扇形に出る。後ろの縁は指と指のあいだがくぼむ。
// 葉っぱのような1枚の板に見えないよう、形そのものに骨の構造を持たせる（こうもりの翼、魚のひれ）。
const float FINGERS = 4.;
// w = (腕の骨までの距離, 指の骨までの距離, 付け根からの割合, 0)
float wing(vec2 p, float d, int s, int n, out vec4 w){
  vec2 b = P(s), f = P(s + 4), e = P(s + n - 1), W = P(s + 2);
  float L = max(length(f - b), 1.);
  float dArm = 1e3;
  for (int k = 0; k < 4; k++) dArm = min(dArm, sdSeg(p, P(s + k), P(s + k + 1), mix(1.3, .45, float(k) * .25), mix(1.3, .45, float(k + 1) * .25)));
  vec2 v = p - W, df = normalize(f - W), de = normalize(e - W);
  float span = max(acos(clamp(dot(df, de), -1., 1.)), .3);
  float sg = sign(df.x * de.y - df.y * de.x) + step(0., -abs(df.x * de.y - df.y * de.x));
  float av = atan(sg * (df.x * v.y - df.y * v.x), dot(df, v));   // 先端の向きから、終わりの向きへ測った角度
  float fa = clamp(av / span, 0., 1.) * FINGERS;
  float ang = clamp(floor(fa + .5), 1., FINGERS - 1.) / FINGERS * span;
  vec2 fd = cos(ang) * df + sin(ang) * sg * vec2(-df.y, df.x);
  float along = max(dot(v, fd), 0.);
  float dFin = av > 0. ? length(v - fd * along) - mix(.6, .22, clamp(along / L, 0., 1.)) : 1e3;
  float mid = av > 0. && av < span ? sin(fract(fa) * 3.14159) : 0.;
  float dm = d + L * .1 * mid * smoothstep(.25, .6, length(v) / L);
  w = vec4(dArm, dFin, length(p - b) / L, 0.);
  return min(dm, dArm);
}
vec3 wingColor(vec3 root, vec3 tip, vec3 bone, vec4 w, float d, float aa, float ow, out float a){
  float t = clamp(w.z, 0., 1.);
  // 膜: 根元は不透明で暗く、先へ行くほど光を通す
  vec3 c = mix(root, tip, smoothstep(.0, .9, t));
  c += uRim * (1. - smoothstep(0., 2.4, -(d + ow))) * .25;           // 縁の内側の明るい帯
  float am = mix(.9, .55, smoothstep(.1, .9, t));
  // 指の骨
  float fin = 1. - smoothstep(-aa, aa, w.y);
  c = mix(c, bone * .78, fin);
  // 腕の骨（前縁）: 体の色、上に光、外側に輪郭
  float arm = 1. - smoothstep(-aa, aa, w.x);
  vec3 armC = mix(bone, bone * 1.25, smoothstep(.0, -.9, w.x));
  armC = mix(armC, uInk, smoothstep(-aa, aa, w.x + ow * .55));
  c = mix(c, armC, arm);
  float edge = smoothstep(-aa, aa, d + ow * .8);
  c = mix(c, uInk, edge * (1. - arm));
  a = (1. - smoothstep(-aa, aa, d)) * mix(am, .97, max(max(edge, fin), arm));
  return c;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes; uv.y = 1. - uv.y;
  vec2 p = uBox.xy + uv * uBox.z;

  float dB = 1e3, dK = 1e3, dWf = 1e3, dWb = 1e3, dCore = 1e3;
  vec4 wF = vec4(0), wB = vec4(0);   // いちばん近い膜の骨組みでの位置（付け根からの距離、角度、骨までの距離、先端までの割合）
  for (int i = 0; i < uNEll; i++){ vec4 e = T(i, 2); float d = sdEll(p - e.xy, e.zw); dB = smin(dB, d, uK); dCore = min(dCore, d); }
  for (int i = 0; i < uNPoly; i++){
    vec4 r = T(i, 1); float d = sdPoly(p, int(r.x), int(r.y)); int g = int(r.z);
    if (g == 0){ dB = smin(dB, d, uK * .8); dCore = min(dCore, d + 1.5); }
    else if (g == 1) dK = min(dK, d);
    else {
      vec4 w; d = wing(p, d, int(r.x), int(r.y), w);
      if (g == 2){ if (d < dWf){ dWf = d; wF = w; } }
      else if (d < dWb){ dWb = d; wB = w; }
    }
  }
  int grp = 0; vec4 prev = vec4(0);
  for (int i = 0; i < uNStr; i++){
    vec4 s = T(i, 3);
    if (s.w > .5){ grp = int(s.w + .5); prev = s; continue; }
    float d = sdSeg(p, prev.xy, s.xy, prev.z, s.z);
    if (grp == 1) dB = smin(dB, d, 1.4); else dK = smin(dK, d, 1.0);
    prev = s;
  }
  if (uCover == 2){ // 毛: 輪郭をぎざぎざにする
    float a = atan(p.y - uBox.y - uBox.z * .5, p.x - uBox.x - uBox.z * .5);
    dB -= .55 * (.5 + .5 * sin(a * 46.)) * smoothstep(-2.5, 0., dB);
  }

  // 勾配（画面の微分）。分岐の外で全部の場について取る
  float px = uBox.z / uRes.x;
  vec2 gB = normalize(vec2(dFdx(dB), -dFdy(dB)) + 1e-6);
  vec2 gK = normalize(vec2(dFdx(dK), -dFdy(dK)) + 1e-6);
  vec2 gW = normalize(vec2(dFdx(min(dWf, dWb)), -dFdy(min(dWf, dWb))) + 1e-6);
  float aa = px * 1.2;
  float ow = uOutline;

  vec3 col = vec3(0); float A = 0.; vec3 add = vec3(0);
  #define OVER(c, a) col = (c) * (a) + col * (1. - (a)); A = (a) + A * (1. - (a));

  // 1. 後ろの層（後ろの触手、胞子の棘）: 暗く、輪郭つき
  {
    vec3 n = nrm(dK, gK, 2.2);
    vec3 c = cel(uBack, n, 0.);
    c = mix(c, uInk, smoothstep(-aa, aa, dK + ow * .9));
    float a = 1. - smoothstep(-aa, aa, dK);
    OVER(c, a)
  }
  // 2. 後ろの膜（翼、ひれ）: 暗く、透ける
  {
    float a; vec3 c = wingColor(uBack, mix(uBack * 1.3, uRim, .2), uBack * 1.25, wB, dWb, aa, ow, a);
    c += uRim * (1. - smoothstep(0., 3.4, -(dWb + ow))) * .18 * uFaceK;   // 8回目: 後ろの翼の縁をもう一段（背景に溶けて本数が数えられない）
    OVER(c, a)
  }
  // 3. 体（体の塊＋前の触手を、なめらかに溶け合わせた1つの形）
  {
    float R = min(uH, uW) * .42;
    vec3 n = nrm(dB, gB, R);
    vec3 alb = uBase;
    float inCore = 1. - smoothstep(-1.2, 0., dCore);
    // 模様（形質の言い分け。draw.mjs と同じ置き場所）
    if (uPattern == 1){
      // 6回目（Muse）: 顔のまわりの斑点は淡くして、目を斑点に埋もれさせない
      vec2 eye0 = uNEye > 0 ? T(0, 4).xy : vec2(-1e3);
      for (int i = 0; i < uNSpot; i++){ vec4 s = T(i, 5); float d = length(p - s.xy) - s.z;
        float nearF = uFaceK * (1. - smoothstep(uH * .3, uH * .75, length(s.xy - eye0)));
        alb = mix(alb, uPat, (1. - smoothstep(-aa, aa, d)) * .75 * inCore * (1. - .65 * nearF)); }
    } else if (uPattern == 2){
      float v = (p.x + (p.y - uBox.y - uBox.z * .5) * .5) / 6.5; float f = abs(fract(v) - .5);
      alb = mix(alb, uPat, (1. - smoothstep(.2, .2 + aa / 6.5, f)) * .7 * inCore);
    } else if (uPattern == 3){
      float v = (p.y - uBox.y - uBox.z * .5) / (uH * .28); float f = abs(fract(v) - .5);
      alb = mix(alb, uPat, (1. - smoothstep(.12, .12 + aa, f)) * .7 * inCore);
    }
    if (uCover == 1){ // うろこ: 半円の重なり
      vec2 q = (p - uBox.xy) / vec2(3.6, 2.9);
      float row = floor(q.y); q.x += mod(row, 2.) * .5;
      vec2 f = fract(q) - vec2(.5, 0.);
      float arc = abs(length(f * vec2(1., 1.25)) - .5);
      float k = clamp(-dB / (R * .6), 0., 1.);
      alb = mix(alb, alb * .72, (1. - smoothstep(.04, .1, arc)) * step(f.y, .62) * k * inCore * .8);
    }
    vec3 c = cel(alb, n, uSteps3);
    float lam = dot(n, normalize(L));
    // つや（濡れた肌の小さな光）
    c += vec3(1.) * smoothstep(.93, .97, lam) * (uCover == 3 ? .35 : .14);
    // 6回目（Muse）: 腹（下を向く側）を一段暗く。段の境ははっきりさせる（トゥーン）
    c = mix(c, c * .74, uFaceK * smoothstep(.3, .42, dot(gB, vec2(0., 1.))) * inCore);
    // 下からの照り返し（水底や地面の色）
    c += uBounce * smoothstep(.25, .9, dot(gB, vec2(0., 1.))) * (1. - clamp(-dB / R, 0., 1.)) * .22;
    // 輪郭
    c = mix(c, uInk, smoothstep(-aa, aa, dB + ow));
    float a = 1. - smoothstep(-aa, aa, dB);
    OVER(c, a)
    // 縁の光: 光の当たる側の外縁だけ。加算
    float rimBand = (1. - smoothstep(0., 1.5, -(dB + ow))) * step(dB + ow, 0.);
    float facing = smoothstep(.15, .75, dot(gB, RIM));
    add += uRim * rimBand * facing * .65 * a;
    if (uPattern == 4){ // 発光: 芯の明滅と、外ににじむ光
      float pulse = .75 + .25 * sin(uTime * 2.1);
      add += uAccent * inCore * .35 * pulse * a;
      add += uAccent * exp(-max(dB, 0.) / 7.) * .32 * pulse * (1. - a);
    }
  }
  // 4. 前の膜: 根元は体の色、先は光を通して明るく
  {
    float a; vec3 c = wingColor(mix(uBase, uShade, .45), mix(uLight, uRim, .22), uBase, wF, dWf, aa, ow, a);
    a *= 1. - .7 * (1. - smoothstep(-aa, aa, dB + ow));   // 体に重なるところは薄く（顔を隠さない）
    OVER(c, a)
  }
  // 5. 目（焦点）。まばたきで上下につぶれる
  for (int i = 0; i < uNEye; i++){
    vec4 e = T(i, 4); vec2 q = p - e.xy; float r = e.z * 2.0;   // 試作09 の rig: 目 x2〜2.4
    float open = 1. - uBlink * .92;
    vec2 qe = vec2(q.x, q.y / max(open, .08));
    float d = length(qe) - r;
    if (e.w > 1.5){ // 複眼: 小さな面の集まり
      vec3 c = uInk * 1.6;
      for (int k = 0; k < 7; k++){
        float ang = 6.2832 * float(k) / 6.; vec2 o2 = k == 6 ? vec2(0) : vec2(cos(ang), sin(ang)) * r * .52;
        float dk = length(qe - o2) - r * .38;
        vec3 fc = mix(uIris * .5, uIris * 1.2, smoothstep(r * .4, -r * .4, (qe - o2).y));
        c = mix(c, fc, 1. - smoothstep(-aa, aa, dk));
        c = mix(c, vec3(1.), (1. - smoothstep(-aa, aa, length(qe - o2 - vec2(-.12, -.14) * r) - r * .1)) * .8);
      }
      float a = 1. - smoothstep(-aa, aa, d - ow * .6);
      c = mix(c, uInk, smoothstep(-aa, aa, d));
      OVER(c, a)
      continue;
    }
    // レンズの目: 白目 → 虹彩 → 瞳 → 光
    vec3 sclera = mix(vec3(.96, .95, .91), vec3(.70, .76, .86), smoothstep(-.1 * r, .8 * r, qe.y));
    vec2 lk = uLook * r * .22;
    float di = length(qe - lk) - r * .64;
    vec3 iris = mix(uIris * 1.25, uIris * .55, smoothstep(-r * .64, r * .5, (qe - lk).y));
    vec3 c = mix(sclera, iris, 1. - smoothstep(-aa, aa, di));
    c = mix(c, uIris * 1.6, (1. - smoothstep(-aa, aa, abs(di + r * .05) - r * .04)) * .6);
    c = mix(c, vec3(.05, .04, .08), 1. - smoothstep(-aa, aa, length(qe - lk * 1.15) - r * .32 * uPupil));
    c = mix(c, vec3(1.), 1. - smoothstep(-aa, aa, length(qe - lk - vec2(-.28, -.32) * r) - r * .2));
    c = mix(c, vec3(1.), (1. - smoothstep(-aa, aa, length(qe - lk - vec2(.24, .22) * r) - r * .08)) * .85);
    c = mix(c, uInk, smoothstep(-aa, aa, d + ow * .75));
    float a = 1. - smoothstep(-aa, aa, d);
    // まぶた（体の色）が上から下りる
    if (uBlink > .01){ c = mix(c, uShade, smoothstep(.1, .5, uBlink)); }
    OVER(c, a)
    add += vec3(1.) * (1. - smoothstep(-aa, aa, length(qe - lk - vec2(-.28, -.32) * r) - r * .2)) * .25 * a;
  }
  o = vec4(col + add, A);
}`;

/* ---------- 場面（宇宙、惑星、観測窓の中の生息地） ---------- */
export const SCENE_FS = COMMON + `
uniform vec2 uView;          // CSS px
uniform float uTime, uSeed, uLandTh, uIce, uLensOpen, uHab;
uniform vec3 uPlanet, uLens; // cx, cy, r（CSS px）
uniform vec2 uStar;
uniform vec3 uBg0, uBg1, uGlow, uAccent, uOcean, uShallow, uLand, uLand2, uWater0, uWater1, uGround, uGroundTop, uInk;
uniform sampler2D uCreature;
uniform vec4 uCreRect;       // 生き物テクスチャの画面上の矩形（CSS px）
uniform vec4 uShadow;        // 接地影（cx, cy, rx, ry）
uniform float uGroundY;      // 9回目: 陸の地面の基準の高さ（窓の座標）。-9 ならいつもの高さ。背骨で動く系統は腹の下端に合わせる
uniform vec2 uFace;          // 顔の位置（窓の座標 u）
uniform float uFocusK;       // 1: 4回目の画面（窓の中の光と陰りを顔に合わせる、陸の層、手前の影）
uniform vec4 uRipple;        // 試作11: 触れた点の波紋（窓の座標 x, y、触れてからの秒、強さ）。強さ 0 なら描かない
uniform float uFire;         // 1: 主役の系統が文明の「痕跡」（火と道具）の段階。陸の崖のくぼみに小さな火を灯す
uniform float uDpr;
out vec4 o;

vec3 rotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c*p.x + s*p.z, p.y, -s*p.x + c*p.z); }
vec3 rotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, c*p.y - s*p.z, s*p.y + c*p.z); }

vec3 space(vec2 p){
  float v = p.y / uView.y;
  vec3 col = mix(uBg0, uBg1, smoothstep(0., 1., v));
  // 星雲: ゆっくりした大きな濃淡だけ（全画面の雑音にはしない）
  float n = fbm2(p * .0035 + uSeed);
  col += uAccent * .07 * smoothstep(.45, .85, n) * (1. - v * .6);
  // 星: 格子ごとに1つ。またたきはハッシュの位相
  for (int k = 0; k < 2; k++){
    float sz = k == 0 ? 22. : 9.;
    vec2 cell = floor(p / sz), f = fract(p / sz) - .5;
    float h = hash12(cell + uSeed + float(k) * 7.1);
    float th = k == 0 ? .78 : .93;
    if (h > th){
      vec2 off = vec2(hash12(cell + 1.3), hash12(cell + 2.7)) - .5;
      float r = mix(.45, k == 0 ? 1.5 : .8, hash12(cell + 5.1));
      float tw = .55 + .45 * sin(uTime * (.8 + h * 2.5) + h * 40.);
      float d = length((f - off * .6) * sz);
      vec3 sc = mix(uGlow, vec3(1., .86, .7), hash12(cell + 9.)) ;
      col += sc * tw * (smoothstep(r + .8, 0., d) * 1.1 + exp(-d / (r * 2.5)) * .25) * (k == 0 ? 1. : .55);
    }
  }
  // 恒星のまぶしさ
  float dS = length(p - uStar);
  // 5回目: 主役の目より目立たないよう、まぶしさを約25%落とし、芯を小さく（Muse）
  float sk = 1. - .25 * uFocusK;
  col += uGlow * (exp(-dS / (16. - 3. * uFocusK)) * 1.4 + exp(-dS / 70.) * .35 + exp(-dS / 220.) * .12) * sk;
  col += vec3(1.) * smoothstep(5. - uFocusK, 2. - uFocusK * .5, dS) * 1.5 * sk;
  // 光条（控えめ、横を長く縦を短く。左右対称の十字はレンズの安い光に見えるため）
  vec2 q = p - uStar;
  float ray = exp(-abs(q.y) * 1.1) * exp(-abs(q.x) / 75.) + exp(-abs(q.x) * 1.4) * exp(-abs(q.y) / 24.) * .45;
  col += uGlow * ray * .26;
  return col;
}

vec3 planet(vec2 p, vec3 col){
  vec2 q = (p - uPlanet.xy) / uPlanet.z;
  float rr = dot(q, q);
  float edge = length(p - uPlanet.xy) - uPlanet.z;
  vec3 L3 = normalize(vec3(-.62, -.42, .66));
  if (rr < 1.){
    // 写実にしない: 陸と海は平らな色の段、雲は縁のはっきりした塊、光は3段（art-bible 2, 6）
    vec3 n = vec3(q.x, q.y, sqrt(1. - rr));
    vec3 s = rotX(rotY(n, uTime * .025 + uSeed), .38);
    float h = fbm3lo(s * 1.8 + uSeed);
    float e = .006;
    vec3 surf = mix(uOcean, uShallow, smoothstep(uLandTh - .06 - e, uLandTh - .06 + e, h));
    surf = mix(surf, uLand, smoothstep(uLandTh - e, uLandTh + e, h));
    surf = mix(surf, uLand2, smoothstep(uLandTh + .09 - e, uLandTh + .09 + e, h));
    surf = mix(surf, mix(uShallow, vec3(1.), .5), smoothstep(.006, .0, abs(h - uLandTh + .004)) * .7);  // 波打ち際
    float lat = abs(s.y);
    surf = mix(surf, vec3(.86, .93, 1.), smoothstep(uIce - e, uIce + e, lat + (h - .5) * .25));
    vec3 cs = rotX(rotY(n, uTime * .04 + uSeed), .38) * vec3(3.4, 7.5, 3.4) + uSeed + 7.;   // 緯度方向に詰めて、横に流れる筋にする
    float cl = smoothstep(.70 - e, .70 + e, fbm3lo(cs));
    surf = mix(surf, vec3(.93, .97, 1.), cl * .9);
    float lam = dot(n, L3);
    float day = smoothstep(-.03, .03, lam), hi = smoothstep(.5, .54, lam);
    vec3 c = surf * mix(.09, .62, day);
    c = mix(c, surf * 1.02 + .02, hi * .75);
    c += vec3(1., .55, .32) * .2 * smoothstep(.1, 0., abs(lam - .01)) * day;     // 明暗境界の暖色
    c += uAccent * pow(1. - n.z, 3.) * .5 * (.2 + day);                          // 大気の内側
    float px = 1. / uPlanet.z;
    c = mix(c, uInk, smoothstep(1. - px * 2.4, 1. - px * .6, sqrt(rr)) * (1. - day * .6)); // 輪郭（夜側ほど濃い）
    col = mix(col, c, smoothstep(1., 1. - px * 1.2, sqrt(rr)));
  }
  // 大気の外側のにじみ（光の当たる側ほど強い）
  vec2 dir = normalize(p - uPlanet.xy);
  float lit = .35 + .65 * smoothstep(-.4, .8, dot(dir, normalize(L3.xy)));
  col += uAccent * exp(-max(edge, 0.) / 9.) * .75 * lit * step(0., edge);
  col += uGlow * exp(-max(edge, 0.) / 40.) * .1 * lit * step(0., edge);
  return col;
}

// 観測窓の中: 生き物の住む場所。u は窓の中心からの位置（半径で割ったもの）
// 葉や海藻の1枚（付け根 b から角度 a の方向へ長さ l、幅 w の、先の細い丸い葉）。負が内側
float sdBlade(vec2 u, vec2 b, float a, float l, float w){
  vec2 d = u - b; float c = cos(a), s = sin(a);
  vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);   // q.x: 葉の向き
  float t = clamp(q.x / l, 0., 1.);
  float wid = w * (.35 + 1.1 * t * (1. - t) * 2.2) * (1. - t * .55);
  return (length(vec2((q.x - l * .5) / (l * .5), q.y / max(wid, 1e-3))) - 1.) * min(l * .5, wid);
}

// 4回目: 陸の遠景と中景（遠い山なみ、左右の崖、崖のくぼみの小さな火）。窓の座標 u で描く
vec3 landLayers(vec3 col, vec2 u, vec3 hor, vec3 mid){
  float t = uTime;
  // 遠景: 地平線の少し上の山なみ。空の色に溶かして、地平線の光を受ける
  float farY = .11 - (fbm2(vec2(u.x * 2.1 + uSeed * .7, 7.)) - .5) * .2 - .045 * abs(sin(u.x * 2.7 + uSeed));
  vec3 farC = mid * .62 + hor * .16;
  col = mix(col, farC, smoothstep(farY - .004, farY + .004, u.y));
  col += hor * .12 * exp(-abs(u.y - farY) * 70.) * step(u.y, farY + .01);      // 稜線のふちの光
  // 近い丘: 地面の少し上に、暗い低い丘を1枚（遠景との明暗の差で奥行きを出す）
  float nearY = .29 - (fbm2(vec2(u.x * 1.5 + uSeed + 3., 2.)) - .5) * .1;
  vec3 nearC = mix(uGround, uBg1, .6) * .3;
  col = mix(col, nearC, smoothstep(nearY - .004, nearY + .004, u.y));
  col += hor * .1 * exp(-abs(u.y - nearY) * 90.) * step(u.y, nearY + .006);
  // 中景: 左右の崖。平たい頂、縦の面、横の地層。窓の内側を向く縁に光
  for (int k = 0; k < 2; k++){
    float sgn = k == 0 ? -1. : 1.;
    vec2 c = k == 0 ? vec2(-1.02, .16) : vec2(1.06, .26);
    vec2 hb = k == 0 ? vec2(.42, .52) : vec2(.34, .44);
    vec2 q = u - c;
    q.x += .035 * sin(q.y * 11. + uSeed + float(k)) + .02 * sin(q.y * 23. + float(k) * 3.);   // 縦の面のでこぼこ
    float d = sdRoundBox(q, hb, .09);
    if (d < .02){
      // 6回目: 崖が闇に沈んで輪郭が読めなかったので、地肌を少し明るく、窓の内側の縁と頂の光を強く（空気遠近で遠景よりは暗いまま）
      vec3 cliff = mix(mix(uGround, uBg1, .5), mid, .3) * .66;
      float strata = smoothstep(.35, .5, abs(fract(q.y * 13. + sin(q.x * 6.) * .2) - .5));
      cliff *= .86 + .14 * strata;
      float inner = smoothstep(-.12, 0., d) * step(0., -sgn * q.x);              // 窓の内側を向く縁
      cliff += mix(hor, uGlow, .3) * .55 * inner;
      cliff = mix(cliff, cliff * 1.4 + hor * .14, smoothstep(.035, 0., abs(q.y + hb.y - .02)) * .8);   // 頂の縁
      col = mix(col, cliff, 1. - smoothstep(-.004, .004, d));
      // 崖のくぼみ（暗い横穴）。痕跡の段階なら、奥に小さな火
      if (k == 0){
        vec2 cv = (u - vec2(-.8, .06)) / vec2(.075, .05);
        float cave = length(vec2(cv.x, max(cv.y, 0.) * 1.4 + min(cv.y, 0.)));
        col = mix(col, uInk * 1.4, (1. - smoothstep(.92, 1.08, cave)) * .9);
        if (uFire > .5){
          float boost = max(0., uFire - 1.);                 // 試作11: 触れると火がぱっと明るくなる（1 を超えたぶん）
          float fl = (.75 + .25 * sin(t * 9.) * sin(t * 5.3 + 1.) + .1 * sin(t * 17.)) * (1. + 1.1 * boost);
          vec2 fp = (u - vec2(-.8, .08)) / vec2(.03 * (1. + .5 * boost), .045 * fl);
          float flame = smoothstep(1., .2, length(vec2(fp.x * (1. + fp.y * .6), fp.y)));
          vec3 fire = mix(vec3(1., .55, .22), uGlow, .25);
          col = mix(col, fire * 1.35, flame * .9);
          // 横穴の内側を照らす橙のにじみ。6回目（Muse）: 炎は大きくせず、にじみの半径を約1.8倍に
          col += fire * .26 * exp(-length((u - vec2(-.8, .08)) * vec2(1., 1.6)) * (10. - 6.5 * boost)) * fl * (1. + 2. * boost);
          col += fire * .1 * boost * exp(-length(u - vec2(-.8, .08)) * 2.6);   // 試作11: 触れたときは崖の面まで照らす
          // 8回目（Muse 15:36「火のにじみは拾えるが、まだ小さい点」）: 横穴の中が火に照らされて揺れ（床ほど明るい）、崖の面もふだんから淡く暖まる
          col += fire * .2 * fl * (1. - smoothstep(.85, 1.05, cave)) * (.55 + .45 * smoothstep(-.6, .5, cv.y)) * uFocusK;
          col += fire * .04 * fl * exp(-length((u - vec2(-.8, .1)) * vec2(1., 1.3)) * 3.4) * uFocusK;
        }
      }
    }
  }
  return col;
}

// 4回目: いちばん手前の影（窓の下の両すみ）。陸は葉、海は海藻。生き物の手前に重ね、縁をやわらかくして奥行きを出す
vec4 foreground(vec2 u){
  bool land = uHab > 1.5;
  float t = uTime, d = 1e3;
  for (int k = 0; k < 5; k++){
    float fk = float(k);
    float side = k < 3 ? -1. : 1.;
    float j = k < 3 ? fk : fk - 3.;
    // 付け根は窓の縁のすぐ外（下の両すみ）。窓の中心へ向けて、少し上へ反らせて伸ばす
    float th = 3.14159 * (k < 3 ? .64 + j * .08 : .34 - j * .09);
    vec2 b = vec2(cos(th), sin(th)) * 1.06;
    float a = th + 3.14159 - side * (.12 + j * .1) + sin(t * (land ? .7 : .45) + fk * 1.9) * (land ? .035 : .07);
    float l = ((land ? .5 : .62) - j * .07) * (k < 3 ? 1. : .85);
    d = min(d, sdBlade(u, b, a, l, land ? .1 : .06));
  }
  vec3 ink = land ? mix(uInk, uBg1, .35) * .9 : mix(uInk, uWater1, .45) * .8;
  float edge = smoothstep(.006, -.014, d);                                // 縁はやわらかく（手前でぼける）
  vec3 c = ink + mix(uGlow, uAccent, .4) * .22 * smoothstep(-.016, .002, d);      // 縁にかすかな光（暗い背景から分ける）
  return vec4(c, edge * .96);
}

vec3 habitat(vec2 p, vec2 u){
  float t = uTime;
  vec3 col;
  bool land = uHab > 1.5, deep = uHab > .5 && uHab < 1.5;
  vec3 mid = mix(uBg1 * 1.1, uAccent, .11);
  if (!land){
    col = mix(uWater0, uWater1, smoothstep(-1., 1., u.y));
    if (!deep){
      // 水面（下から見上げた明るい帯）
      float surf = -.80 + .012 * sin(u.x * 16. + t * 1.3) + .008 * sin(u.x * 31. - t * 2.1);
      col = mix(col, mix(uWater0 * 1.8 + .08, uGlow, .35), smoothstep(surf + .02, surf - .02, u.y));
      col += uGlow * .5 * exp(-abs(u.y - surf) * 90.);
      // 光の筋（斜め上から）
      float x = u.x + u.y * .38;
      float r = pow(.5 + .5 * sin(x * 9. + t * .35), 6.) * .6 + pow(.5 + .5 * sin(x * 17. - t * .5 + 1.7), 8.) * .5 + pow(.5 + .5 * sin(x * 4.3 + t * .2), 4.) * .35;
      col += uGlow * r * .16 * smoothstep(.8, -.8, u.y);
    }
  } else {
    // 陸: 日の沈んだあとの空。上は夜の色、地平線は恒星の色に染まる（海の場面と見分ける）
    vec3 top = uBg0 * 1.15 + uAccent * .02, hor = mix(uGlow, uAccent, .5) * .45;
    col = mix(top, mid, smoothstep(-1., -.1, u.y));
    col = mix(col, hor, smoothstep(-.15, .38, u.y));
    // 沈んだ恒星の名残（地平線の下から広がる光）
    col += mix(uGlow, uAccent, .3) * .3 * exp(-length((u - vec2(.35, .42)) * vec2(.7, 2.4)) * 2.2);
    // 空の星（上のほうだけ、ゆっくりまたたく）
    vec2 sc = floor(u * 26.), sf = fract(u * 26.) - .5;
    float sh = hash12(sc + uSeed);
    if (sh > .955){
      float tw = .6 + .4 * sin(t * (1. + sh * 2.) + sh * 40.);
      col += uGlow * smoothstep(.16, .0, length(sf - (vec2(hash12(sc + 3.), hash12(sc + 5.)) - .5) * .6)) * tw * .7 * smoothstep(.1, -.6, u.y);
    }
    // 4回目: 空の上を深く、地平線の光を細く強く（灰色のくすみを減らす）
    if (uFocusK > .5){
      col = mix(col * .78, col, smoothstep(-.9, .1, u.y));
      col += mix(uGlow, uAccent, .4) * .3 * exp(-abs(u.y - .07) * 13.);   // 7回目: 地平線の光を少し上へ（遠い山なみを光を背にしたシルエットにする）
    }
    // 横に流れる雲（平たい帯。下側が地平線の光を受ける）
    for (int k = 0; k < 2; k++){
      float fk = float(k);
      float cy = -.42 + fk * .3;
      float n = fbm2(vec2(u.x * (1.4 + fk * .6) + t * (.01 + fk * .006) + uSeed + fk * 4., fk * 3.));
      float band = smoothstep(.07 + n * .05, .0, abs(u.y - cy - (n - .5) * .12)) * smoothstep(.42, .62, n);
      vec3 cc = mix(mid * 1.25, hor * 1.15, smoothstep(cy - .05, cy + .05, u.y) * .6 + fk * .3);
      col = mix(col, cc, band * (.55 - fk * .1) * (1. - uFocusK * .45));
    }
    if (uFocusK > .5) col = landLayers(col, u, hor, mid);
  }
  // 主役の背後の淡い光（図と地を分ける）
  vec2 lightC = mix(vec2(0., -.1), uFace + vec2(0., .04), uFocusK);
  col += uGlow * (.13 + .07 * uFocusK * (land ? -.9 : 1.)) * exp(-length((u - lightC) * vec2(1., 1.3)) * (2.6 + uFocusK * .6));
  // 遠景の丸い岩（霞む）。陸では丘を3枚重ね、遠いほど空の色に溶かす（空気遠近）
  float ground = land ? (uGroundY > -5. ? uGroundY : mix(.5, .3, uFocusK)) : .56;   // 5回目: 陸は地面を上げて、主役の尾を地面に近づける
  if (land && uFocusK < .5){
    for (int k = 0; k < 3; k++){
      float fk = float(k);
      float ridge = ground - .1 + fk * .06 - (fbm2(vec2(u.x * (1.1 + fk * .7) + uSeed + fk * 9., fk)) - .5) * (.26 - fk * .06);
      vec3 hill = mix(mix(uGround, uBg1, .35) * .8, col, .66 - fk * .24);
      hill += uGlow * .05 * (1. - fk * .3) * smoothstep(ridge + .03, ridge, u.y);   // 稜線のふちの光
      col = mix(col, hill, smoothstep(ridge - .004, ridge + .004, u.y));
    }
  } else {
    for (int k = 0; k < 2; k++){
      float fk = float(k);
      float ridge = ground + .02 - fk * .07 - (fbm2(vec2(u.x * (1.6 + fk) + uSeed + fk * 9., fk)) - .5) * .22;
      vec3 far = mix(col, uWater1 * .55 + uGround * .45, .38 - fk * .14);
      col = mix(col, far, smoothstep(ridge - .004, ridge + .004, u.y));
    }
  }
  // 遠くの影（ほかの系統の気配）。陸では空を渡る小さな群れ
  if (land){
    for (int k = 0; k < 5; k++){
      float fk = float(k);
      vec2 c = vec2(mod(.2 + fk * .13 + t * .02, 2.6) - 1.3 + sin(fk * 2.3) * .05, -.55 + sin(fk * 1.7) * .05 + sin(t * .7 + fk) * .01);
      vec2 d2 = (u - c) / vec2(.022, .006);
      float wingV = abs(d2.x) * .35 - d2.y * .9 * (1. + .4 * sin(t * 5. + fk));   // 小さな「へ」の字
      col = mix(col, mid * .6, smoothstep(.9, .5, length(vec2(d2.x, wingV))) * .55);
    }
  }
  for (int k = 0; k < 3; k++){
    if (land) break;
    float fk = float(k);
    vec2 c = vec2(mod(.4 + fk * .77 + t * (.012 + fk * .004), 2.6) - 1.3, -.35 + fk * .22);
    vec2 d2 = (u - c) / vec2(.07 - fk * .012, .028 - fk * .005);
    float a = smoothstep(1., .7, length(d2));
    col = mix(col, mix(col, uWater1 * .5, .7), a * .5);
  }
  // 近景: 丸いブロックの地面（art-bible 3）
  float dG = 1e3; float topY = 1e3;
  for (int k = 0; k < 7; k++){
    float fk = float(k);
    float w = .17 + hash12(vec2(fk, uSeed)) * .07;
    float cx = -1.05 + fk * .34 + (hash12(vec2(fk, uSeed + 1.)) - .5) * .06;
    float vk = uFocusK * (land ? 1. : 0.);
    // v4 の陸: 主役の下は段差を小さく（尾が乗る面）。6回目（Muse）: 平らな明るい帯が水面や氷の棚に読めるので、
    // 窓の両端へ向けてブロックを段々に下げ（丘の頂に見せる）、上面にゆるい起伏を付ける
    float top = ground + .06 + hash12(vec2(fk, uSeed + 2.)) * mix(.12, .05, vk) + vk * .13 * cx * cx;
    // 8回目（Muse 15:36「主役の真下だけ水平な台座に見える」）: 上面を主役の前後でわずかに傾け、真下の面を水平にしない
    top += vk * .035 * (cx - (uShadow.x - uLens.x) / uLens.z);
    float d = sdRoundBox(u - vec2(cx, top + .6), vec2(w, .6), .07);
    if (land){   // 上面に苔や草のこぶ（丸いでこぼこ）
      float bump = .5 + .5 * sin(u.x * 46. + fk * 2.1) * sin(u.x * 19. + fk);
      d -= .016 * bump * smoothstep(.05, .0, abs(u.y - top)) * step(abs(u.x - cx), w - .03);
      d -= vk * .018 * sin(u.x * 9. + fk * 1.3 + uSeed) * smoothstep(.06, .0, abs(u.y - top));   // ゆるい起伏
    }
    if (d < dG){ dG = d; topY = top; }
  }
  float px = 1. / uLens.z;
  if (dG < px * 2.5){
    float y = u.y - topY;                      // 上面からの深さ
    vec3 g = mix(uGroundTop * 1.25, uGround, smoothstep(.02, .07, y));
    g = mix(g, uGround * .55, smoothstep(.06, .4, y));
    if (!land){                                 // 水底の光の網（コースティクス）
      vec2 cq = u * 11. + vec2(t * .25, t * .18);
      float c1 = abs(sin(cq.x + sin(cq.y * 1.3 + t * .4))) * abs(sin(cq.y + sin(cq.x * 1.1 - t * .3)));
      g += uGlow * pow(1. - c1, 8.) * .8 * (1. - smoothstep(0., .1, y));
    } else {                                    // 陸: 上面は草の色、側面は空の光を受けて少し明るい
      vec3 grass = mix(mix(uGroundTop, uLand, .5), uGlow, .1) * 1.3;
      float cap = 1. - smoothstep(.05, .065, y + .01 * sin(u.x * 33.));
      g = mix(g, grass, cap);
      g = mix(g, grass * 1.35, (1. - smoothstep(-.02, .012, y)) * .8);          // 上面の光
      g = mix(g, g * .6, smoothstep(.05, .075, y) * (1. - smoothstep(.075, .12, y)));  // 苔の下の影
      g = mix(g, mix(uGround, uGlow, .18) * .9, .45 * smoothstep(.08, .22, y));   // 側面も空の光を受ける（浮いた板に見せない）
      g += mix(uGlow, uAccent, .4) * .06 * smoothstep(.1, .3, y) * (1. - smoothstep(.3, .7, y));
    }
    // 6回目（Muse）: 地面の明るさは主役の真下に絞り、両端を落とす
    if (land) g *= mix(1., .45 + .55 * exp(-pow((p.x - uShadow.x) / uLens.z, 2.) * 2.4), uFocusK);
    // 接地影
    vec2 sd = (p - uShadow.xy) / uShadow.zw;
    g *= 1. - .55 * smoothstep(1., .1, length(sd));
    if (land) g *= 1. - .3 * uFocusK * smoothstep(2.4, .6, length(sd * vec2(.8, 1.4)));   // 8回目: 主役の下に広く薄い影（明るい台座に見せない）
    g = mix(g, uInk, smoothstep(-px * 1.4, 0., dG));           // 輪郭
    col = mix(col, g, 1. - smoothstep(-px * .5, px * .5, dG - px * 1.2));
  }
  // 漂う粒（マリンスノー、陸なら胞子）
  for (int k = 0; k < 2; k++){
    float sz = k == 0 ? .11 : .05;
    vec2 q = u + vec2(sin(t * .2 + float(k)) * .02, -t * (land ? -.01 : .012) * (1. + float(k)));
    vec2 cell = floor(q / sz), f = fract(q / sz) - .5;
    float h = hash12(cell + float(k) * 3.3 + uSeed);
    if (h > (k == 0 ? (land ? .93 : .86) : (land ? .97 : .93))){
      vec2 off = vec2(hash12(cell + 7.), hash12(cell + 9.)) - .5;
      vec2 dv = (f - off * .6) * sz * uLens.z; dv.y *= .7;      // 沈みながら少し縦に流れる
      float d = length(dv);
      float r = k == 0 ? 2.2 : 1.;
      if (land){   // 陸: 小さく明滅する光（ホタルのような生き物の気配）
        float pul = .5 + .5 * sin(t * (1.3 + h * 2.) + h * 30.);
        col += mix(uAccent, uGlow, .3) * (smoothstep(1.6, 0., d) * .55 + exp(-d / 3.5) * .16) * pul * (k == 0 ? 1. : .5);
      } else
      col += mix(uGlow, uAccent, .6) * (smoothstep(r + 1.2, 0., d) * .22 + exp(-d / (r * 2.)) * .08) * (k == 0 ? 1. : .6);
    }
  }
  // 深い海: ところどころ光る粒
  if (deep){ col += uAccent * .3 * pow(fbm2(u * 6. + t * .05), 6.) * 4.; }
  return col;
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, uView.y * uDpr - gl_FragCoord.y) / uDpr;
  vec3 col = space(p);
  col = planet(p, col);

  // 観測窓
  vec2 lc = uLens.xy; float R = uLens.z * uLensOpen;
  float dL = length(p - lc) - R;
  vec2 u = (p - lc) / max(uLens.z, 1.);
  if (dL < 2.){
    vec3 h = habitat(p, u);
    // 試作11: 海で、まわりに触れた点から広がる波紋（3つの輪。広がりながら薄れる）。生き物より奥
    //   強さ 2 は陸の地面の土ぼこり（平たい輪が2つ、地面の色で薄く）
    if (uRipple.w > 0.){
      bool dust = uRipple.w > 1.5;
      float rr = length((u - uRipple.xy) * (dust ? vec2(1., 3.8) : vec2(1., 1.6))), age = uRipple.z;
      vec3 rc = dust ? mix(uGround * 1.7 + .08, uGlow, .3) : mix(uGlow, uWater1, .3) * .7;
      if (dust){
        // 10回目（Muse 16:05「土ぼこりが環境の出来事として読めない。輪がはっきりしすぎると UI の輪に戻る」）:
        //   かたまりを大きく長く、輪は1つで太くぼかし、舞い上がって消える粒を6つ（形を不定に）
        h += rc * .8 * exp(-rr * rr / (.003 + age * .03)) * exp(-age * 1.1);
        float ring = exp(-pow((rr - age * .22) / (.035 + age * .035), 2.));
        h += rc * .55 * ring * exp(-age * 1.);
        for (int k = 0; k < 6; k++){
          float a = hash12(vec2(float(k), 7.3)) * 6.2832, sp = .1 + hash12(vec2(float(k), 2.1)) * .12;
          vec2 c = uRipple.xy + vec2(cos(a) * sp * age, -abs(sin(a)) * sp * .55 * age - .05 * age * age * 0.);
          c.y -= (.09 + .06 * hash12(vec2(float(k), 5.))) * age;          // 粒は少し舞い上がる
          float pd = length((u - c) * vec2(1., 1.2));
          h += rc * 1.1 * exp(-pow(pd / (.011 + .01 * age), 2.)) * exp(-age * 1.3);
        }
      } else for (int k = 0; k < 3; k++){
        float a2 = age - float(k) * .22;
        if (a2 > 0.){
          float ring = exp(-pow((rr - a2 * .3) / (.012 + a2 * .018), 2.));
          h += rc * ring * exp(-a2 * 1.4);
        }
      }
    }
    // 生き物（乗算済みアルファ）
    vec2 cuv = (p - uCreRect.xy) / uCreRect.zw;
    if (all(greaterThanEqual(cuv, vec2(0.))) && all(lessThanEqual(cuv, vec2(1.)))){
      vec4 cr = texture(uCreature, vec2(cuv.x, 1. - cuv.y));
      h = cr.rgb + h * (1. - cr.a);
    }
    if (uFocusK > .5){ vec4 fg = foreground(u); h = mix(h, fg.rgb, fg.a); }
    // 窓の内側の陰りと、ガラスの映り込み
    float rl = length(u) / max(uLensOpen, .01);
    h *= 1. - .45 * smoothstep(.62, 1., rl);
    // 4回目: 顔から離れるほど少し沈める（視線の置き場を顔の1つにする）
    h *= mix(1., .66 + .34 * exp(-pow(length((u - uFace) * vec2(1., .9)) * 1.25, 2.)), uFocusK);
    float gl = smoothstep(.04, 0., abs(length(u - vec2(-.18, -.22)) - .86)) * smoothstep(.2, -.6, u.x + u.y);
    h += vec3(.9, .95, 1.) * gl * .07;
    col = mix(col, h, 1. - smoothstep(-.8, .8, dL));
  }
  // 窓の枠: 金属の輪（左上が明るい）＋外側の光
  float ring = abs(dL - 3.) - 2.4;
  if (ring < 1.){
    vec2 dir = normalize(p - lc);
    float lit = .5 + .5 * dot(dir, normalize(vec2(-.6, -.8)));
    vec3 metal = mix(uAccent * .35, mix(uAccent, vec3(1.), .55), lit);
    metal = mix(metal, uInk, smoothstep(.0, 1., abs(dL - 3.) - 1.6));
    col = mix(col, metal, (1. - smoothstep(-.6, .6, ring)) * step(.02, uLensOpen));
  }
  col += uAccent * .22 * exp(-max(dL - 5., 0.) / 10.) * step(5., dL) * uLensOpen;
  o = vec4(col, 1.);
}`;

/* ---------- 後処理: 明るいところだけを縮小してぼかし、足す ---------- */
export const BRIGHT_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uTexel; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c = vec3(0);
  // 4点平均で縮小しながら、しきい値より上だけを残す（しきい値なしのブルームはしない: art-bible 9）
  for (int i = 0; i < 4; i++){ vec2 o2 = vec2(i & 1, i >> 1) - .5; c += texture(uTex, uv + o2 * uTexel * .5).rgb; }
  c *= .25;
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(.62, 1.0, l), 1.);
}`;

export const BLUR_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
uniform vec2 uRes;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = texture(uTex, uv).rgb * .227;
  c += (texture(uTex, uv + uDir * 1.385).rgb + texture(uTex, uv - uDir * 1.385).rgb) * .316;
  c += (texture(uTex, uv + uDir * 3.23).rgb + texture(uTex, uv - uDir * 3.23).rgb) * .07;
  o = vec4(c, 1.);
}`;

export const COMPOSE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uScene, uBloom; uniform vec2 uRes; uniform float uBloomK; out vec4 o;
float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * uBloomK;
  c = c / (1. + max(c - .85, 0.) * .9);                 // 明るすぎるところだけ肩をつける
  vec2 d = uv - .5; d.x *= uRes.x / uRes.y;
  c *= 1. - .22 * smoothstep(.35, .95, length(d));      // 軽いビネット
  c += (h(floor(gl_FragCoord.xy * .5)) - .5) * .022;    // 静かな紙目（動かさない）
  o = vec4(c, 1.);
}`;
