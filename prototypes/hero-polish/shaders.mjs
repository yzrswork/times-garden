// 試作13 のシェーダー。試作10 の shaders.mjs を写して、描画の仕上げを変えた。
// 描画側なので Math.sin などを使ってよい（CLAUDE.md の決定論はシミュレーションの決まり）。
// 雑音は座標のハッシュから作り、乱数は使わない。同じ (状態, 時刻) からは同じ絵になる。
//
// 試作10 との違い（パスの組み方）:
//   焼き置き（解像度が変わったときだけ）: 宇宙（BG_FS。星の明るさは別の通り道に）、惑星の地図（MAP_FS）、
//     窓の中の奥（HAB_FS の層0。半分の解像度で描いて2回ぼかす＝ピントの外）、窓の中の地面（層1。くっきり）
//   毎フレーム: 生き物（外接矩形の中だけ）→ 生き物の明るいところだけのブルーム（窓の 1/4）→ 合成（COMPOSE_FS）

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
float vnoise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y); }
float fbm2(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vnoise2(p); p = p * 2.07 + 5.3; a *= .5; } return s; }
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
vec3 rotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c*p.x + s*p.z, p.y, -s*p.x + c*p.z); }
vec3 rotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, c*p.y - s*p.z, s*p.y + c*p.z); }
`;

/* ---------- 生き物（観測窓の中の主役） ---------- */
// 出力は乗算済みアルファ。光の縁と発光は、アルファを増やさずに色へ足す（加算になる）。
// 試作13 で変えたところ:
//   - 縁の光の硬い切り替え（step）をやめ、なめらかにした（触手の縁の段々の主な原因）
//   - 3段のはっきりしたセル陰影 → 段は残したまま境目を広くぼかし、回り込み（wrap）と上下の環境光の差を足す
//   - 柔らかい陰（AO）: 部品がなめらかに溶け合うくぼみ（smin と min の差）、目のまわり、体の後ろの触手や膜
//   - 薄い所の透け: 体の縁と触手の内側に、光を通した明るい色
//   - つやは、小さな硬い点から、やわらかいハイライトに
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
uniform float uPupil;
uniform float uFaceK;
uniform float uCut;        // 試作13: これより遠い距離は求めない（設計図の単位）。遠い部品の計算を飛ばす
out vec4 o;

vec4 T(int x, int y){ return texelFetch(uData, ivec2(x, y), 0); }
vec2 P(int k){ vec4 t = T(k >> 1, 0); return (k & 1) == 0 ? t.xy : t.zw; }
float sdEll(vec2 p, vec2 r){ float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.) / max(k1, 1e-4); }
float sdSeg(vec2 p, vec2 a, vec2 b, float ra, float rb){
  vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
  return length(pa - ba * h) - mix(ra, rb, h);
}
vec4 sdSegG(vec2 p, vec2 a, vec2 b, float ra, float rb){
  vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
  vec2 q = pa - ba * h; float l = length(q); float r = mix(ra, rb, h);
  return vec4(l - r, q / max(l, 1e-5), r);
}
float sdPoly(vec2 p, int s, int n, out vec2 g){
  vec2 v0 = P(s); float d = dot(p - v0, p - v0), sg = 1.; vec2 bb = p - v0; float d2 = 1e9;
  for (int i = 0; i < n; i++){
    int j = i == 0 ? n - 1 : i - 1;
    vec2 vi = P(s + i), vj = P(s + j), e = vj - vi, w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0., 1.);
    float db = dot(b, b);
    if (db < d){ d2 = d; d = db; bb = b; } else d2 = min(d2, db);
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) sg = -sg;
  }
  float r1 = sqrt(d), r2 = sqrt(d2);
  // 2回目: 内側で、いちばん近い辺と2番目に近い辺がほぼ同じ近さのところ（とげの中心線）は勾配を弱める。
  //   多角形の距離場の勾配は中心線で折れ、腕が円錐のような稜線に見えていた。弱めた勾配は法線を上向きにして、稜線を丸くする
  float flat_ = sg < 0. ? smoothstep(0., .6 * r1 + .4, r2 - r1) : 1.;
  g = sg * bb / max(r1, 1e-5) * flat_;
  return sg * r1;
}
// 試作13: 距離と、その勾配（解析的）と、その場所の太さを一緒に持つ (d, gx, gy, r)。
// 画面の微分（dFdx）の勾配は 2x2 画素ごとに一定で、細い触手のつやと縁の光が段々になっていた。
// なめらかな最小（smin）の勾配は、2つの勾配を同じ重みで混ぜたもの
vec4 sminG(vec4 a, vec4 b, float k){
  float h = max(k - abs(a.x - b.x), 0.) / k;
  vec4 lo = a.x < b.x ? a : b, hi = a.x < b.x ? b : a;
  vec4 r = mix(lo, hi, h * .5);
  r.x = lo.x - h * h * k * .25;
  return r;
}
vec4 minG(vec4 a, vec4 b){ return a.x < b.x ? a : b; }
float sdBoxD(vec2 p, vec4 b){ vec2 c = (b.xy + b.zw) * .5, e = (b.zw - b.xy) * .5; vec2 q = abs(p - c) - e; return length(max(q, 0.)) + min(max(q.x, q.y), 0.); }

// 擬似法線: 距離場の勾配を横向き成分に、内側への深さを上向き成分にする（膨らませた形）。
// 試作13: 縁から内へ丸く立ち上がる曲線（円の断面）にして、縁の近くの光の回り込みをなめらかに
vec3 nrm(float d, vec2 g, float R){
  float k = clamp(-d / R, 0., 1.); float z = sqrt(max(0., 1. - (1. - k) * (1. - k)));
  return normalize(vec3(g * (1. - z * .8), z * .85 + .1));
}
// 2回目: 主光の向きは、窓から見た恒星の方向（gl.mjs が渡す。試作10 の固定の左上とほぼ同じ向きになる）
uniform vec3 uL;

// やわらかいセル陰影: 段（陰、地の色、光）は残し、境目を広くぼかす。光は回り込ませる（wrap）
vec3 cel(vec3 alb, vec3 n, float steps3){
  float lam = dot(n, normalize(uL));
  float w = (lam + .12) / 1.12;
  float a1 = smoothstep(.34, .6, w), a2 = smoothstep(.76, .94, w);
  vec3 sh = alb * uShade / max(uBase, vec3(.02));
  vec3 li = alb * uLight / max(uBase, vec3(.02));
  vec3 c = mix(sh, alb, a1);
  c = mix(c, li, a2 * steps3);
  // 上下の環境光: 上を向く面は空（水面）の光で少し明るく、下を向く面は少し沈む
  c *= mix(.8, 1.06, clamp(.5 - n.y * 1.1, 0., 1.));
  return c;
}

const float FINGERS = 4.;
float wing(vec2 p, float d, int s, int n, out vec4 w){
  vec2 b = P(s), f = P(s + 4), e = P(s + n - 1), W = P(s + 2);
  float L = max(length(f - b), 1.);
  float dArm = 1e3;
  for (int k = 0; k < 4; k++) dArm = min(dArm, sdSeg(p, P(s + k), P(s + k + 1), mix(1.3, .45, float(k) * .25), mix(1.3, .45, float(k + 1) * .25)));
  vec2 v = p - W, df = normalize(f - W), de = normalize(e - W);
  float span = max(acos(clamp(dot(df, de), -1., 1.)), .3);
  float sg = sign(df.x * de.y - df.y * de.x) + step(0., -abs(df.x * de.y - df.y * de.x));
  float av = atan(sg * (df.x * v.y - df.y * v.x), dot(df, v));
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
  vec3 c = mix(root, tip, smoothstep(.0, .9, t));
  c += uRim * (1. - smoothstep(0., 2.4, -(d + ow))) * .25;
  // 2回目: 薄い膜の透け。先ほど光を通して明るく、骨の近くは膜が厚く見えて少し沈む
  c += mix(uRim, uLight, .4) * .16 * smoothstep(.25, 1., t) * smoothstep(0., 2.5, w.y);
  c *= mix(.8, 1., smoothstep(0., 1.6, min(w.x, w.y)));
  float am = mix(.9, .55, smoothstep(.1, .9, t));
  float fin = 1. - smoothstep(-aa, aa, w.y);
  c = mix(c, bone * .78, fin);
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

  // dMin: 部品の距離のふつうの最小。なめらかに溶け合わせた dB との差が、部品のつなぎ目のくぼみ（AO に使う）
  float R = min(uH, uW) * .42;
  // 試作13: 距離は uCut まで。部品の外接矩形までの距離が、いまの距離＋溶け合わせの幅より遠ければ、その部品は結果を変えないので計算しない
  vec4 fB = vec4(uCut, 0., 0., R), fK = vec4(uCut, 0., 0., 2.2);
  float dWf = 1e3, dWb = 1e3, dCore = 1e3, dMin = uCut;
  vec4 wF = vec4(0), wB = vec4(0);
  for (int i = 0; i < uNEll; i++){ vec4 e = T(i, 2); vec2 q = p - e.xy;
    if (sdBoxD(p, vec4(e.xy - e.zw, e.xy + e.zw)) > fB.x + uK) continue;
    float d = sdEll(q, e.zw);
    fB = sminG(fB, vec4(d, normalize(q / (e.zw * e.zw) + 1e-6), min(min(e.z, e.w), R)), uK); dCore = min(dCore, d); dMin = min(dMin, d); }
  for (int i = 0; i < uNPoly; i++){
    vec4 r = T(i, 1); int gr = int(r.z);
    float db = sdBoxD(p, T(i, 6));
    if (gr == 0 ? db > fB.x + uK * .8 : gr == 1 ? db > fK.x : db > 2.5) continue;
    vec2 g; float d = sdPoly(p, int(r.x), int(r.y), g);
    if (gr == 0){ fB = sminG(fB, vec4(d, g, R * .7), uK * .8); dCore = min(dCore, d + 1.5); dMin = min(dMin, d); }
    else if (gr == 1) fK = minG(fK, vec4(d, g, 2.2));
    else {
      vec4 w; d = wing(p, d, int(r.x), int(r.y), w);
      if (gr == 2){ if (d < dWf){ dWf = d; wF = w; } }
      else if (d < dWb){ dWb = d; wB = w; }
    }
  }
  int grp = 0, si = -1; bool skip = false; vec4 prev = vec4(0); vec4 fT = vec4(1e3, 0., 0., 1.);
  for (int i = 0; i < uNStr; i++){
    vec4 s = T(i, 3);
    if (s.w > .5){
      if (grp == 1){ fB = sminG(fB, fT, 1.4); dMin = min(dMin, fT.x); } else if (grp > 1) fK = sminG(fK, fT, 1.0);
      grp = int(s.w + .5); prev = s; fT = vec4(1e3, 0., 0., 1.); si++;
      float db = sdBoxD(p, T(si, 7));
      skip = grp == 1 ? db > fB.x + 1.4 : db > fK.x + 1.0;
      continue;
    }
    if (skip) continue;
    fT = minG(fT, sdSegG(p, prev.xy, s.xy, prev.z, s.z));
    prev = s;
  }
  if (grp == 1){ fB = sminG(fB, fT, 1.4); dMin = min(dMin, fT.x); } else if (grp > 1) fK = sminG(fK, fT, 1.0);
  float dB = fB.x, dK = fK.x;
  if (uCover == 2){ // 毛: 輪郭をぎざぎざにする
    float a = atan(p.y - uBox.y - uBox.z * .5, p.x - uBox.x - uBox.z * .5);
    dB -= .55 * (.5 + .5 * sin(a * 46.)) * smoothstep(-2.5, 0., dB);
  }

  float px = uBox.z / uRes.x;
  vec2 gB = normalize(fB.yz + 1e-6), gK = normalize(fK.yz + 1e-6);
  vec2 gBn = fB.yz / max(1., length(fB.yz));   // 法線用（長さ1以下のまま）
  float aa = px * 1.2;
  float ow = uOutline;

  vec3 col = vec3(0); float A = 0.; vec3 add = vec3(0);
  #define OVER(c, a) col = (c) * (a) + col * (1. - (a)); A = (a) + A * (1. - (a));

  // 体が後ろの層に落とす柔らかい陰（体の縁から外へ薄れる）
  float occ = mix(.5, 1., smoothstep(-ow, R * .5, dB));

  // 1. 後ろの層（後ろの触手、胞子の棘）
  {
    vec3 n = nrm(dK, gK, max(fK.w, ow * 1.5));
    vec3 c = cel(uBack, n, 0.) * occ;
    c += mix(uBack, uRim, .5) * .14 * (1. - smoothstep(0., 2.2, -dK));   // 薄い所の透け
    c = mix(c, uInk, smoothstep(-aa, aa, dK + ow * .9));
    float a = 1. - smoothstep(-aa, aa, dK);
    OVER(c, a)
  }
  // 2. 後ろの膜（翼、ひれ）
  {
    float a; vec3 c = wingColor(uBack, mix(uBack * 1.3, uRim, .2), uBack * 1.25, wB, dWb, aa, ow, a);
    c += uRim * (1. - smoothstep(0., 3.4, -(dWb + ow))) * .18 * uFaceK;
    c *= mix(.7, 1., occ);
    OVER(c, a)
  }
  // 3. 体
  {
    vec3 n = nrm(dB, gBn, max(fB.w, ow * 1.5));
    vec3 alb = uBase;
    float inCore = 1. - smoothstep(-1.2, 0., dCore);
    if (uPattern == 1){
      vec2 eye0 = uNEye > 0 ? T(0, 4).xy : vec2(-1e3);
      for (int i = 0; i < uNSpot; i++){ vec4 s = T(i, 5); float d = length(p - s.xy) - s.z;
        float nearF = uFaceK * (1. - smoothstep(uH * .3, uH * .75, length(s.xy - eye0)));
        // 斑点の縁を少しぼかす（皮膚の下の色素に見せる）
        alb = mix(alb, uPat, (1. - smoothstep(-aa - s.z * .25, aa, d)) * .75 * inCore * (1. - .65 * nearF)); }
    } else if (uPattern == 2){
      float v = (p.x + (p.y - uBox.y - uBox.z * .5) * .5) / 6.5; float f = abs(fract(v) - .5);
      alb = mix(alb, uPat, (1. - smoothstep(.2, .2 + aa / 6.5 + .03, f)) * .7 * inCore);
    } else if (uPattern == 3){
      float v = (p.y - uBox.y - uBox.z * .5) / (uH * .28); float f = abs(fract(v) - .5);
      alb = mix(alb, uPat, (1. - smoothstep(.12, .12 + aa + .02, f)) * .7 * inCore);
    }
    if (uCover == 1){ // うろこ: 半円の重なり。下の縁に細い陰
      vec2 q = (p - uBox.xy) / vec2(3.6, 2.9);
      float row = floor(q.y); q.x += mod(row, 2.) * .5;
      vec2 f = fract(q) - vec2(.5, 0.);
      float arc = abs(length(f * vec2(1., 1.25)) - .5);
      float k = clamp(-dB / (R * .6), 0., 1.);
      alb = mix(alb, alb * .74, (1. - smoothstep(.03, .11, arc)) * step(f.y, .62) * k * inCore * .75);
    }
    vec3 c = cel(alb, n, uSteps3);
    float lam = dot(n, normalize(uL));
    // 柔らかい陰（AO）: 部品のつなぎ目のくぼみ
    float crease = clamp((dMin - dB) / max(uK * .22, .3), 0., 1.);
    float ao = 1. - .38 * smoothstep(0., 1., crease);
    // 目のまわりのくぼみ（目が体に埋まって見える）
    for (int i = 0; i < uNEye; i++){ vec4 e = T(i, 4); float r = e.z * 2.0; float de = length(p - e.xy) - r;
      ao *= 1. - .3 * (1. - smoothstep(0., r * .55, de)) * step(0., de - ow * .5); }
    c *= ao;
    // 腹（下を向く側）を少し沈める。試作10 の段をやわらかく
    c = mix(c, c * .76, uFaceK * smoothstep(.15, .75, gB.y) * inCore * (1. - smoothstep(.1, 1., -dB / R)));
    // 薄い所の透け: 縁の内側と細い触手に、光を通した色。光から遠い側ほど強い
    float thin = 1. - smoothstep(0., 3.2, -dB);
    float away = smoothstep(-.2, .8, dot(gB, -normalize(uL.xy)));
    c += mix(uLight, uRim, .55) * thin * (.08 + .14 * away);
    // やわらかいハイライト（濡れた肌）と、小さな強い光
    vec3 H = normalize(normalize(uL) + vec3(0., 0., 1.));
    float sp = pow(max(dot(n, H), 0.), 26.);
    c += vec3(1.) * sp * (uCover == 3 ? .36 : .14) + vec3(1.) * smoothstep(.95, .99, lam) * .06;
    // 下からの照り返し（水底や地面の色）
    c += uBounce * smoothstep(.2, .9, gB.y) * (1. - clamp(-dB / R, 0., 1.)) * .24;
    // 輪郭: 暗く一貫した線（art-bible 3）。線の色に体の色をわずかに混ぜ、黒い縁取りの硬さを和らげる
    vec3 ink = mix(uInk, c * .35, .18);
    c = mix(c, ink, smoothstep(-aa, aa, dB + ow));
    float a = 1. - smoothstep(-aa, aa, dB);
    OVER(c, a)
    // 縁の光: 光の当たる側の外縁。試作10 の step（硬い切り替え）をやめた
    float rimBand = (1. - smoothstep(0., 1.8, -(dB + ow))) * (1. - smoothstep(-aa, aa, dB + ow));
    float facing = smoothstep(.1, .8, dot(gB, normalize(uL.xy)));
    add += uRim * rimBand * (facing * .6 + .07) * a;
    if (uPattern == 4){
      float pulse = .75 + .25 * sin(uTime * 2.1);
      add += uAccent * inCore * .35 * pulse * a;
      add += uAccent * exp(-max(dB, 0.) / 7.) * .32 * pulse * (1. - a);
    }
  }
  // 4. 前の膜
  {
    float a; vec3 c = wingColor(mix(uBase, uShade, .45), mix(uLight, uRim, .22), uBase, wF, dWf, aa, ow, a);
    a *= 1. - .7 * (1. - smoothstep(-aa, aa, dB + ow));
    OVER(c, a)
  }
  // 5. 目（焦点）
  for (int i = 0; i < uNEye; i++){
    vec4 e = T(i, 4); vec2 q = p - e.xy; float r = e.z * 2.0;
    float open = 1. - uBlink * .92;
    vec2 qe = vec2(q.x, q.y / max(open, .08));
    float d = length(qe) - r;
    if (e.w > 1.5){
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
    // レンズの目: 白目 → 虹彩 → 瞳 → 光。白目の上の縁にまぶたの落とす陰、虹彩の中に放射の筋
    vec3 sclera = mix(vec3(.96, .95, .91), vec3(.70, .76, .86), smoothstep(-.1 * r, .8 * r, qe.y));
    sclera *= 1. - .22 * smoothstep(-.2 * r, -.95 * r, qe.y);
    vec2 lk = uLook * r * .22;
    vec2 qi = qe - lk;
    float di = length(qi) - r * .64;
    vec3 iris = mix(uIris * 1.25, uIris * .55, smoothstep(-r * .64, r * .5, qi.y));
    iris = mix(iris, uIris * 1.5, smoothstep(r * .1, r * .6, qi.y) * .45);          // 下側に光が溜まる
    iris *= .88 + .12 * sin(atan(qi.y, qi.x) * 22.);                                   // 放射の筋
    vec3 c = mix(sclera, iris, 1. - smoothstep(-aa, aa, di));
    c = mix(c, uIris * 1.6, (1. - smoothstep(-aa, aa, abs(di + r * .05) - r * .04)) * .6);
    c = mix(c, vec3(.05, .04, .08), 1. - smoothstep(-aa, aa, length(qe - lk * 1.15) - r * .32 * uPupil));
    c = mix(c, vec3(1.), 1. - smoothstep(-aa, aa, length(qe - lk - vec2(-.28, -.32) * r) - r * .2));
    c = mix(c, vec3(1.), (1. - smoothstep(-aa, aa, length(qe - lk - vec2(.24, .22) * r) - r * .08)) * .85);
    c = mix(c, uInk, smoothstep(-aa, aa, d + ow * .75));
    float a = 1. - smoothstep(-aa, aa, d);
    if (uBlink > .01){ c = mix(c, uShade, smoothstep(.1, .5, uBlink)); }
    OVER(c, a)
    add += vec3(1.) * (1. - smoothstep(-aa, aa, length(qe - lk - vec2(-.28, -.32) * r) - r * .2)) * .25 * a;
  }
  o = vec4(col + add, A);
}`;

/* ---------- 焼き置き: 宇宙（解像度が変わったときだけ描く） ---------- */
// 出力: rgb は空、星雲、恒星のまぶしさ、惑星の外側のにじみ。a は星の明るさ（またたきは合成で掛ける）
export const BG_FS = COMMON + `
uniform vec2 uView; uniform float uDpr, uSeed;
uniform vec3 uPlanet; uniform vec2 uStar;
uniform vec3 uBg0, uBg1, uGlow, uAccent;
out vec4 o;
void main(){
  vec2 p = vec2(gl_FragCoord.x, uView.y * uDpr - gl_FragCoord.y) / uDpr;
  float v = p.y / uView.y;
  vec3 col = mix(uBg0, uBg1, smoothstep(0., 1., v));
  float n = fbm2(p * .0035 + uSeed);
  col += uAccent * .07 * smoothstep(.45, .85, n) * (1. - v * .6);
  // 星雲にもう1段、ごく淡い大きな濃淡（色の階調を出す）
  col += mix(uAccent, uGlow, .4) * .03 * smoothstep(.3, .9, fbm2(p * .0016 + uSeed + 4.)) * (1. - v * .5);
  float star = 0.;
  for (int k = 0; k < 2; k++){
    float sz = k == 0 ? 22. : 9.;
    vec2 cell = floor(p / sz), f = fract(p / sz) - .5;
    float h = hash12(cell + uSeed + float(k) * 7.1);
    float th = k == 0 ? .78 : .93;
    if (h > th){
      vec2 off = vec2(hash12(cell + 1.3), hash12(cell + 2.7)) - .5;
      float r = mix(.45, k == 0 ? 1.5 : .8, hash12(cell + 5.1));
      float d = length((f - off * .6) * sz);
      star += (smoothstep(r + .8, 0., d) * 1.1 + exp(-d / (r * 2.5)) * .25) * (k == 0 ? 1. : .55);
    }
  }
  float dS = length(p - uStar);
  float sk = .75;
  col += uGlow * (exp(-dS / 13.) * 1.4 + exp(-dS / 70.) * .35 + exp(-dS / 220.) * .12) * sk;
  col += vec3(1.) * smoothstep(4., 1.5, dS) * 1.5 * sk;
  vec2 q = p - uStar;
  float ray = exp(-abs(q.y) * 1.1) * exp(-abs(q.x) / 75.) + exp(-abs(q.x) * 1.4) * exp(-abs(q.y) / 24.) * .45;
  col += uGlow * ray * .26;
  // 惑星の外側のにじみ（惑星は回るが、にじみは動かない）
  vec3 L3 = normalize(vec3(-.62, -.42, .66));
  float edge = length(p - uPlanet.xy) - uPlanet.z;
  vec2 dir = normalize(p - uPlanet.xy);
  float lit = .35 + .65 * smoothstep(-.4, .8, dot(dir, normalize(L3.xy)));
  col += uAccent * exp(-max(edge, 0.) / 9.) * .75 * lit * step(0., edge);
  col += uGlow * exp(-max(edge, 0.) / 40.) * .1 * lit * step(0., edge);
  o = vec4(col, clamp(star, 0., 1.));
}`;

/* ---------- 焼き置き: 惑星の地図（一度だけ） ---------- */
// 経度と緯度の地図に、地表の色（rgb）と雲（a）を描く。毎フレームは、回した向きでこの地図を引くだけ
export const MAP_FS = COMMON + `
uniform vec2 uRes; uniform float uSeed, uLandTh, uIce;
uniform vec3 uOcean, uShallow, uLand, uLand2;
out vec4 o;
void main(){
  vec2 t = gl_FragCoord.xy / uRes;
  float lon = (t.x - .5) * 6.28318, lat = (t.y - .5) * 3.14159;
  vec3 s = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  float h = fbm3lo(s * 1.8 + uSeed);
  float e = .006;
  vec3 surf = mix(uOcean, uShallow, smoothstep(uLandTh - .06 - e, uLandTh - .06 + e, h));
  surf = mix(surf, uLand, smoothstep(uLandTh - e, uLandTh + e, h));
  surf = mix(surf, uLand2, smoothstep(uLandTh + .09 - e, uLandTh + .09 + e, h));
  surf = mix(surf, mix(uShallow, vec3(1.), .5), smoothstep(.006, .0, abs(h - uLandTh + .004)) * .7);
  surf = mix(surf, vec3(.86, .93, 1.), smoothstep(uIce - e, uIce + e, abs(s.y) + (h - .5) * .25));
  float cl = smoothstep(.70 - e, .70 + e, fbm3lo(s * vec3(3.4, 7.5, 3.4) + uSeed + 7.));
  o = vec4(surf, cl);
}`;

/* ---------- 焼き置き: 窓の中（層0 奥、層1 地面） ---------- */
// 層0（奥）: 水や空、遠景の丘、崖、雲、空の星、主役の背後の光、もや。a は水底の光の網を受ける割合。
//   半分の解像度で描いて、2回ぼかす（主役にピントが来て、奥がぼける）
// 層1（地面）: 角を丸めた塊を、なめらかにつないだ地面。乗算済みアルファ。くっきり描く
export const HAB_FS = COMMON + `
uniform vec2 uRes;
uniform float uSeed, uHab, uLayer, uGroundY;
uniform vec2 uFace;
uniform float uShadowX;      // 主役の体の塊の真下（窓の座標 u の x）
uniform vec3 uBg0, uBg1, uGlow, uAccent, uWater0, uWater1, uGround, uGroundTop, uLand, uInk;
uniform float uLensPx;       // 窓の半径（CSS px）
out vec4 o;

// 2回目: 陸の遠い山なみ（ぼかす層）と、中景の崖と近い丘（くっきり描く層）を分けた。
//   ピントの面は主役とその足元の地面。ぼかすのは遠い層だけ（1回目は崖までぼけて沈んだ）
float farLine(vec2 u){ return .11 - (fbm2(vec2(u.x * 2.1 + uSeed * .7, 7.)) - .5) * .2 - .045 * abs(sin(u.x * 2.7 + uSeed)); }
vec3 landFar(vec3 col, vec2 u, vec3 hor, vec3 mid){
  float farY = farLine(u);
  vec3 farC = mid * .62 + hor * .16;
  col = mix(col, farC, smoothstep(farY - .004, farY + .004, u.y));
  col += hor * .12 * exp(-abs(u.y - farY) * 70.) * step(u.y, farY + .01);
  col = mix(col, hor * .55 + mid * .3, .35 * exp(-abs(u.y - farY - .06) * 18.) * step(farY, u.y));
  return col;
}
// 乗算済みアルファ（rgb, a）
vec4 landMid(vec2 u, vec3 hor, vec3 mid){
  vec4 m = vec4(0.);
  float nearY = .29 - (fbm2(vec2(u.x * 1.5 + uSeed + 3., 2.)) - .5) * .1;
  vec3 nearC = mix(uGround, uBg1, .6) * .3;
  float an = smoothstep(nearY - .004, nearY + .004, u.y);
  m = vec4(nearC * an, an);
  m.rgb += hor * .1 * exp(-abs(u.y - nearY) * 90.) * step(u.y, nearY + .006);
  for (int k = 0; k < 2; k++){
    float sgn = k == 0 ? -1. : 1.;
    vec2 c = k == 0 ? vec2(-1.02, .16) : vec2(1.06, .26);
    vec2 hb = k == 0 ? vec2(.42, .52) : vec2(.34, .44);
    vec2 q = u - c;
    q.x += .035 * sin(q.y * 11. + uSeed + float(k)) + .02 * sin(q.y * 23. + float(k) * 3.);
    float d = sdRoundBox(q, hb, .09);
    if (d < .02){
      vec3 cliff = mix(mix(uGround, uBg1, .5), mid, .3) * .66;
      float strata = smoothstep(.35, .5, abs(fract(q.y * 13. + sin(q.x * 6.) * .2) - .5));
      cliff *= .86 + .14 * strata;
      cliff = mix(cliff, hor * .4 + mid * .3, .1 * smoothstep(-.2, .5, q.y));   // 下ほどわずかにもやへ（1回目の .25 から弱めた）
      // 崖の縁に細い暗い輪郭。その内側に、窓の内側を向く縁の光（輪郭で光を消さない）
      cliff = mix(cliff, uInk * 1.2, smoothstep(-.006, -.0015, d) * .6);
      float inner = smoothstep(-.12, -.004, d) * (1. - smoothstep(-.004, -.001, d)) * step(0., -sgn * q.x);
      cliff += mix(hor, uGlow, .3) * .6 * inner;
      cliff = mix(cliff, cliff * 1.4 + hor * .14, smoothstep(.035, 0., abs(q.y + hb.y - .02)) * .8);
      if (k == 0){
        vec2 cv = (u - vec2(-.8, .06)) / vec2(.075, .05);
        float cave = length(vec2(cv.x, max(cv.y, 0.) * 1.4 + min(cv.y, 0.)));
        cliff = mix(cliff, uInk * 1.4, (1. - smoothstep(.92, 1.08, cave)) * .9);
      }
      float a = 1. - smoothstep(-.003, .003, d);
      m = vec4(cliff * a + m.rgb * (1. - a), a + m.a * (1. - a));
    }
  }
  return m;
}

vec4 back(vec2 u){
  vec3 col;
  bool land = uHab > 1.5, deep = uHab > .5 && uHab < 1.5;
  vec3 mid = mix(uBg1 * 1.1, uAccent, .11);
  float a = 0.;
  if (!land){
    col = mix(uWater0, uWater1, smoothstep(-1., 1., u.y));
    // 水面の帯と波は合成で毎フレーム描く（2回目）。ここには水面の下の明るい層だけ
    if (!deep) col += mix(uGlow, uWater0, .5) * .1 * exp(-max(u.y + .8, 0.) * 3.2);
  } else {
    vec3 top = uBg0 * 1.15 + uAccent * .02, hor = mix(uGlow, uAccent, .5) * .45;
    col = mix(top, mid, smoothstep(-1., -.1, u.y));
    col = mix(col, hor, smoothstep(-.15, .38, u.y));
    col += mix(uGlow, uAccent, .3) * .3 * exp(-length((u - vec2(.35, .42)) * vec2(.7, 2.4)) * 2.2);
    col = mix(col * .78, col, smoothstep(-.9, .1, u.y));
    col += mix(uGlow, uAccent, .4) * .3 * exp(-abs(u.y - .07) * 13.);
    // 空の星と雲は合成で毎フレーム（またたき、流れ）。a は空が見える割合（遠い山なみの上）
    float farY = farLine(u);
    a = 1. - smoothstep(farY - .01, farY + .01, u.y);
    col = landFar(col, u, hor, mid);
  }
  float ground = land ? (uGroundY > -5. ? uGroundY : .3) : .56;
  if (!land){
    for (int k = 0; k < 2; k++){
      float fk = float(k);
      float ridge = ground + .02 - fk * .07 - (fbm2(vec2(u.x * (1.6 + fk) + uSeed + fk * 9., fk)) - .5) * .22;
      vec3 far = mix(col, uWater1 * .55 + uGround * .45, .38 - fk * .14);
      col = mix(col, far, smoothstep(ridge - .004, ridge + .004, u.y));
    }
    col = mix(col, uWater1 * .9 + uGlow * .03, .3 * smoothstep(ground - .25, ground + .1, u.y));
  }
  return vec4(col, a);
}

// 地面: 角を丸めた塊を、なめらかにつなぐ（試作10 は四角いブロックが並んでいた）。
// 返り値: 地面までの距離。top は上面の高さ、crease はつなぎ目のくぼみ
float groundSD(vec2 u, out float top, out float crease){
  bool land = uHab > 1.5;
  float ground = land ? (uGroundY > -5. ? uGroundY : .3) : .56;
  float dG = 1e3, dMin = 1e3; top = ground + .1;
  for (int k = 0; k < 7; k++){
    float fk = float(k);
    float w = .19 + hash12(vec2(fk, uSeed)) * .07;
    float cx = -1.05 + fk * .34 + (hash12(vec2(fk, uSeed + 1.)) - .5) * .06;
    float vk = land ? 1. : 0.;
    float tp = ground + .06 + hash12(vec2(fk, uSeed + 2.)) * mix(.1, .05, vk) + vk * .13 * cx * cx;
    tp += vk * .035 * (cx - uShadowX);
    vec2 q = u - vec2(cx, tp + .6);
    // 上面をゆるい弧にする（塊の肩が丸い）
    q.y += .05 * (q.x * q.x) / (w * w) - .02;
    float d = sdRoundBox(q, vec2(w, .6), .13);
    if (land){
      float bump = .5 + .5 * sin(u.x * 46. + fk * 2.1) * sin(u.x * 19. + fk);
      d -= .014 * bump * smoothstep(.05, .0, abs(u.y - tp)) * step(abs(u.x - cx), w - .03);
      d -= .018 * sin(u.x * 9. + fk * 1.3 + uSeed) * smoothstep(.06, .0, abs(u.y - tp));
    }
    // 2回目: 上面の高さは、弧になった実際の上面に合わせる（平らな箱の上面で測ると、草の帯の厚みが場所でばらついて縁がぼやけた）
    float qx = clamp(u.x - cx, -w, w), tl = tp + .02 - .05 * qx * qx / (w * w);
    float h = max(.09 - abs(dG - d), 0.) / .09;
    top = d < dG ? mix(tl, top, h * .5) : mix(top, tl, h * .5);
    dG = smin(dG, d, .09); dMin = min(dMin, d);
  }
  crease = clamp((dMin - dG) / .02, 0., 1.);
  return dG;
}

vec4 near(vec2 u, vec2 p){
  bool land = uHab > 1.5;
  float topY, crease;
  float dG = groundSD(u, topY, crease);
  float px = 1. / uLensPx;
  if (dG > px * 2.) return vec4(0.);
  float y = u.y - topY;
  vec3 g = mix(uGroundTop * 1.2, uGround, smoothstep(.0, .1, y));
  g = mix(g, uGround * .5, smoothstep(.06, .5, y));
  if (!land){
    // 上面に、上からの光を受ける明るい帯（やわらかく）
    g += mix(uGlow, uGroundTop, .5) * .2 * (1. - smoothstep(-.01, .06, y));
  } else {
    vec3 grass = mix(mix(uGroundTop, uLand, .5), uGlow, .1) * 1.3;
    float cap = 1. - smoothstep(.05, .06, y + .01 * sin(u.x * 33.));   // 2回目: 草の下の縁をはっきり（試作10 と同じ幅）
    g = mix(g, grass, cap);
    g = mix(g, grass * 1.4, (1. - smoothstep(-.02, .012, y)) * .85);
    g = mix(g, g * .65, smoothstep(.05, .08, y) * (1. - smoothstep(.08, .16, y)));
    g = mix(g, mix(uGround, uGlow, .18) * .9, .45 * smoothstep(.08, .25, y));
    g += mix(uGlow, uAccent, .4) * .06 * smoothstep(.1, .3, y) * (1. - smoothstep(.3, .7, y));
    g *= .45 + .55 * exp(-pow(u.x - uShadowX, 2.) * 2.4);
  }
  // 柔らかい陰: つなぎ目のくぼみと、塊の縁の内側（丸みの陰）
  g *= 1. - .4 * crease * smoothstep(.07, .1, y) * (1. - smoothstep(.1, .2, y));
  if (!land) g *= mix(.72, 1., smoothstep(0., .05, -dG));   // 丸みの陰は海だけ（陸では草の上面を暗くしていた）
  // 遠い両端ほどもやに沈む（空気の層）
  vec3 haze = land ? mix(uGlow, uAccent, .5) * .2 : uWater1 * .9;
  g = mix(g, haze, (land ? .08 : .2) * smoothstep(.6, 1., abs(u.x)));
  // 輪郭: 地面は主役の足元でピントの面にある。陸は暗い輪郭で上面の縁を立てる（1回目は淡すぎて縁が沈んだ）
  g = mix(g, mix(uInk, g, land ? .08 : .35), smoothstep(-px * 1.6, 0., dG));
  float a = 1. - smoothstep(-px * .6, px * .6, dG - px * 1.);
  return vec4(g * a, a);
}

void main(){
  vec2 t = gl_FragCoord.xy / uRes; t.y = 1. - t.y;
  vec2 u = t * 2. - 1.;
  if (uLayer < .5){
    vec4 b = back(u);
    if (uHab < .5){   // 浅い海: a は水底の光の網を受ける割合（地面の上面の近く）
      float topY, crease; float dG = groundSD(u, topY, crease);
      b.a = (1. - smoothstep(0., .1, u.y - topY)) * step(dG, .01);
    }
    o = b;
  } else if (uLayer < 1.5) o = near(u, u * uLensPx);
  else {
    vec3 mid = mix(uBg1 * 1.1, uAccent, .11), hor = mix(uGlow, uAccent, .5) * .45;
    o = uHab > 1.5 ? landMid(u, hor, mid) : vec4(0.);
  }
}`;

/* ---------- 毎フレーム: 生き物の明るいところだけ（ブルーム） ---------- */
export const BRIGHT_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uTh; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c = vec3(0);
  for (int i = 0; i < 4; i++){ vec2 o2 = vec2(i & 1, i >> 1) - .5; c += texture(uTex, uv + o2 * uTexel * .5).rgb; }
  c *= .25;
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(uTh, uTh + .38, l), 1.);
}`;

export const BLUR_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
uniform vec2 uRes;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 c = texture(uTex, uv) * .227;
  c += (texture(uTex, uv + uDir * 1.385) + texture(uTex, uv - uDir * 1.385)) * .316;
  c += (texture(uTex, uv + uDir * 3.23) + texture(uTex, uv - uDir * 3.23)) * .07;
  o = c;
}`;

// 焼き置きの宇宙に、その明るいところのぼかしを足して1枚にする（一度だけ）
export const MERGE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex, uBloom; uniform vec2 uRes; uniform float uK; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy / uRes; vec4 c = texture(uTex, uv); o = vec4(c.rgb + texture(uBloom, uv).rgb * uK, c.a); }`;

/* ---------- 毎フレーム: 合成 ---------- */
// 焼き置きの層を引いて重ね、動くもの（星のまたたき、惑星の自転、光の筋、浮遊物、手前の葉、火）だけを計算する
export const COMPOSE_FS = COMMON + `
uniform vec2 uView, uRes; uniform float uDpr, uTime, uSeed, uLensOpen, uHab, uFire, uLite;
uniform vec3 uPlanet, uLens;
uniform vec4 uShadow; uniform vec2 uFace;
uniform sampler2D uBg, uMap, uHabB, uHabN, uHabM, uCre, uCreBloom;
uniform vec3 uBg0, uBg1, uGlow, uAccent, uWater0, uWater1, uGround, uInk;
out vec4 o;

vec3 planetDisk(vec2 p, vec3 col){
  vec2 q = (p - uPlanet.xy) / uPlanet.z;
  float rr = dot(q, q);
  if (rr >= 1.) return col;
  vec3 L3 = normalize(vec3(-.62, -.42, .66));
  vec3 n = vec3(q.x, q.y, sqrt(1. - rr));
  vec3 s = rotX(rotY(n, uTime * .025 + uSeed), .38);
  vec3 cs = rotX(rotY(n, uTime * .04 + uSeed), .38);
  vec2 ls = vec2(atan(s.z, s.x) / 6.28318 + .5, asin(clamp(s.y, -1., 1.)) / 3.14159 + .5);
  vec2 lc = vec2(atan(cs.z, cs.x) / 6.28318 + .5, asin(clamp(cs.y, -1., 1.)) / 3.14159 + .5);
  vec3 surf = texture(uMap, ls).rgb;
  float cl = texture(uMap, lc).a;
  surf = mix(surf, vec3(.93, .97, 1.), cl * .9);
  float lam = dot(n, L3);
  float day = smoothstep(-.05, .06, lam), hi = smoothstep(.45, .6, lam);
  vec3 c = surf * mix(.09, .62, day);
  c = mix(c, surf * 1.02 + .02, hi * .75);
  c += vec3(1., .55, .32) * .2 * smoothstep(.12, 0., abs(lam - .01)) * day;
  c += uAccent * pow(1. - n.z, 3.) * .5 * (.2 + day);
  float px = 1. / uPlanet.z;
  c = mix(c, uInk, smoothstep(1. - px * 2.4, 1. - px * .6, sqrt(rr)) * (1. - day * .6));
  return mix(col, c, smoothstep(1., 1. - px * 1.2, sqrt(rr)));
}

float sdBlade(vec2 u, vec2 b, float a, float l, float w){
  vec2 d = u - b; float c = cos(a), s = sin(a);
  vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
  float t = clamp(q.x / l, 0., 1.);
  float wid = w * (.35 + 1.1 * t * (1. - t) * 2.2) * (1. - t * .55);
  return (length(vec2((q.x - l * .5) / (l * .5), q.y / max(wid, 1e-3))) - 1.) * min(l * .5, wid);
}
// いちばん手前の葉や海藻。ピントの外なので、縁を大きくぼかす（試作10 より広く）
vec4 foreground(vec2 u){
  bool land = uHab > 1.5;
  float t = uTime, d = 1e3;
  for (int k = 0; k < 5; k++){
    float fk = float(k);
    float side = k < 3 ? -1. : 1.;
    float j = k < 3 ? fk : fk - 3.;
    float th = 3.14159 * (k < 3 ? .64 + j * .08 : .34 - j * .09);
    vec2 b = vec2(cos(th), sin(th)) * 1.06;
    float a = th + 3.14159 - side * (.12 + j * .1) + sin(t * (land ? .7 : .45) + fk * 1.9) * (land ? .035 : .07);
    float l = ((land ? .5 : .62) - j * .07) * (k < 3 ? 1. : .85);
    d = min(d, sdBlade(u, b, a, l, land ? .1 : .06));
  }
  vec3 ink = land ? mix(uInk, uBg1, .35) * .9 : mix(uInk, uWater1, .45) * .8;
  float edge = smoothstep(.016, -.03, d);
  vec3 c = ink + mix(uGlow, uAccent, .4) * .16 * smoothstep(-.03, .01, d);
  return vec4(c, edge * .9);
}

// 浮遊物: 細かい粒（ピントの面）と、大きくぼけた粒（手前、ピントの外）
vec3 motes(vec2 u, bool land, vec3 col){
  float t = uTime;
  for (int k = 0; k < 2; k++){
    float sz = k == 0 ? .11 : .05;
    vec2 q = u + vec2(sin(t * .2 + float(k)) * .02, -t * (land ? -.01 : .012) * (1. + float(k)));
    vec2 cell = floor(q / sz), f = fract(q / sz) - .5;
    float h = hash12(cell + float(k) * 3.3 + uSeed);
    if (h > (k == 0 ? (land ? .93 : .86) : (land ? .97 : .93))){
      vec2 off = vec2(hash12(cell + 7.), hash12(cell + 9.)) - .5;
      vec2 dv = (f - off * .6) * sz * uLens.z; dv.y *= .7;
      float d = length(dv);
      float r = k == 0 ? 2.2 : 1.;
      if (land){
        float pul = .5 + .5 * sin(t * (1.3 + h * 2.) + h * 30.);
        col += mix(uAccent, uGlow, .3) * (smoothstep(1.6, 0., d) * .55 + exp(-d / 3.5) * .16) * pul * (k == 0 ? 1. : .5);
      } else
      col += mix(uGlow, uAccent, .6) * (smoothstep(r + 1.2, 0., d) * .22 + exp(-d / (r * 2.)) * .08) * (k == 0 ? 1. : .6);
    }
  }
  return col;
}
vec3 bokeh(vec2 u, bool land, vec3 col){
  if (uLite > .5) return col;
  float t = uTime, sz = .34;
  vec2 q = u + vec2(t * .006, -t * (land ? -.004 : .007));
  vec2 cell = floor(q / sz), f = fract(q / sz) - .5;
  float h = hash12(cell + uSeed + 41.);
  if (h > .74){
    vec2 off = (vec2(hash12(cell + 3.1), hash12(cell + 8.3)) - .5) * .5;
    float r = mix(.16, .3, hash12(cell + 5.7));
    float d = length(f - off) / r;
    float disc = smoothstep(1., .82, d) * (.75 + .25 * smoothstep(.55, .95, d));   // 縁が少し明るい丸（レンズのぼけ）
    vec3 bc = land ? mix(uAccent, uGlow, .5) : mix(uGlow, uAccent, .5);
    col += bc * disc * .055 * (.6 + .4 * sin(t * .5 + h * 20.));
  }
  return col;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  vec4 bg = texture(uBg, uv);
  vec3 col = bg.rgb;
  // 星のまたたき（明るさは焼き置き、位相は格子のハッシュ）
  float hh = hash12(floor(p / 22.) + uSeed);
  col += mix(uGlow, vec3(1., .9, .78), .35) * bg.a * (.55 + .45 * sin(uTime * (.8 + hh * 2.5) + hh * 40.));
  if (length(p - uPlanet.xy) < uPlanet.z + 1.) col = planetDisk(p, col);

  vec2 lc = uLens.xy; float R = uLens.z * uLensOpen;
  float dL = length(p - lc) - R;
  vec2 u = (p - lc) / max(uLens.z, 1.);
  if (dL < 2.){
    bool land = uHab > 1.5;
    vec2 luv = vec2(u.x * .5 + .5, .5 - u.y * .5);
    vec4 hb = texture(uHabB, luv);
    vec3 h = hb.rgb;
    float t = uTime;
    // 2回目: 焼き置きで止まっていた動きを、合成で安い式だけ重ねて戻す（窓の中でも、その場所の行だけ計算する）
    if (!land && uHab < .5 && u.y < -.66){
      // 水面の帯と波（試作10 と同じ式。遠いので縁を少しやわらかく）
      float surf = -.80 + .012 * sin(u.x * 16. + t * 1.3) + .008 * sin(u.x * 31. - t * 2.1);
      h = mix(h, mix(uWater0 * 1.8 + .08, uGlow, .35), smoothstep(surf + .026, surf - .026, u.y));
      h += uGlow * .5 * exp(-abs(u.y - surf) * 75.);
    }
    if (land && hb.a > .01){
      vec3 mid = mix(uBg1 * 1.1, uAccent, .11), hor = mix(uGlow, uAccent, .5) * .45;
      // 空の星（ゆっくりまたたく）
      vec2 sc = floor(u * 26.), sf = fract(u * 26.) - .5;
      float sh = hash12(sc + uSeed);
      if (sh > .955 && u.y < .1){
        float tw = .6 + .4 * sin(t * (1. + sh * 2.) + sh * 40.);
        h += uGlow * smoothstep(.16, .0, length(sf - (vec2(hash12(sc + 3.), hash12(sc + 5.)) - .5) * .6)) * tw * .7 * smoothstep(.1, -.6, u.y) * hb.a;
      }
      // 横に流れる雲（平たい帯）。帯の近くの行だけ計算する
      for (int k = 0; k < 2; k++){
        float fk = float(k);
        float cy = -.42 + fk * .3;
        if (abs(u.y - cy) > .16) continue;
        float n = fbm2(vec2(u.x * (1.4 + fk * .6) + t * (.01 + fk * .006) + uSeed + fk * 4., fk * 3.));
        float band = smoothstep(.07 + n * .05, .0, abs(u.y - cy - (n - .5) * .12)) * smoothstep(.42, .62, n);
        vec3 cc = mix(mid * 1.25, hor * 1.15, smoothstep(cy - .05, cy + .05, u.y) * .6 + fk * .3);
        h = mix(h, cc, band * (.55 - fk * .1) * .55 * hb.a);
      }
    }
    // 主役の背後の淡い光。顔について行く（入場の跳ねにも）
    h += uGlow * (.13 + .07 * (land ? -.9 : 1.)) * exp(-length((u - uFace - vec2(0., .04)) * vec2(1., 1.3)) * 3.2);
    if (!land && uHab < .5){
      // 光の筋: 斜め上から。試作10 より幅を広く、縁をやわらかく、ゆっくり明滅する
      float x = u.x + u.y * .38;
      float r = .55 * exp(-pow(sin(x * 4.5 + t * .17) * 2.6, 2.)) + .45 * exp(-pow(sin(x * 8.5 - t * .25 + 1.7) * 3.2, 2.)) * (.6 + .4 * sin(t * .4))
        + .3 * exp(-pow(sin(x * 15. + t * .3 + .6) * 4., 2.));
      h += uGlow * r * .24 * smoothstep(.8, -.85, u.y);
      // 遠くの影（ほかの系統の気配）。遠いのでぼかす
      for (int k = 0; k < 3; k++){
        float fk = float(k);
        vec2 c = vec2(mod(.4 + fk * .77 + t * (.012 + fk * .004), 2.6) - 1.3, -.35 + fk * .22);
        vec2 d2 = (u - c) / vec2(.07 - fk * .012, .028 - fk * .005);
        h = mix(h, mix(h, uWater1 * .5, .6), smoothstep(1.25, .45, length(d2)) * .45);
      }
    }
    if (land){
      // 空を渡る小さな群れ
      if (u.y < -.35) for (int k = 0; k < 5; k++){
        float fk = float(k);
        vec2 c = vec2(mod(.2 + fk * .13 + t * .02, 2.6) - 1.3 + sin(fk * 2.3) * .05, -.55 + sin(fk * 1.7) * .05 + sin(t * .7 + fk) * .01);
        vec2 d2 = (u - c) / vec2(.022, .006);
        float wingV = abs(d2.x) * .35 - d2.y * .9 * (1. + .4 * sin(t * 5. + fk));
        h = mix(h, mix(uBg1 * 1.1, uAccent, .11) * .6, smoothstep(.9, .5, length(vec2(d2.x, wingV))) * .5);
      }
      // 中景: 崖と近い丘（くっきり。焼き置き）
      vec4 hm = texture(uHabM, luv);
      h = hm.rgb + h * (1. - hm.a);
      // 崖の横穴の火（痕跡の段階）
      if (uFire > .5 && length(u - vec2(-.8, .08)) < .45){
        float fl = .75 + .25 * sin(t * 9.) * sin(t * 5.3 + 1.) + .1 * sin(t * 17.);
        vec2 fp = (u - vec2(-.8, .08)) / vec2(.03, .045 * fl);
        float flame = smoothstep(1., .2, length(vec2(fp.x * (1. + fp.y * .6), fp.y)));
        vec3 fire = mix(vec3(1., .55, .22), uGlow, .25);
        vec2 cv = (u - vec2(-.8, .06)) / vec2(.075, .05);
        float cave = length(vec2(cv.x, max(cv.y, 0.) * 1.4 + min(cv.y, 0.)));
        h = mix(h, fire * 1.35, flame * .9);
        h += fire * .26 * exp(-length((u - vec2(-.8, .08)) * vec2(1., 1.6)) * 10.) * fl;
        h += fire * .2 * fl * (1. - smoothstep(.85, 1.05, cave)) * (.55 + .45 * smoothstep(-.6, .5, cv.y));
        h += fire * .04 * fl * exp(-length((u - vec2(-.8, .1)) * vec2(1., 1.3)) * 3.4);
      }
    }
    // 地面（くっきり）。接地影と、水底の光の網は毎フレーム
    vec4 hn = texture(uHabN, luv);
    if (hn.a > 0.){
      vec3 g = hn.rgb;
      if (hb.a > 0. && uLite < .5){
        vec2 cq = u * 11. + vec2(t * .25, t * .18);
        float c1 = abs(sin(cq.x + sin(cq.y * 1.3 + t * .4))) * abs(sin(cq.y + sin(cq.x * 1.1 - t * .3)));
        g += uGlow * pow(1. - c1, 6.) * .7 * hb.a * hn.a;
      }
      vec2 sd = (p - uShadow.xy) / uShadow.zw;
      float sh = .55 * smoothstep(1.1, .0, length(sd));
      if (land) sh = max(sh, .3 * smoothstep(2.4, .4, length(sd * vec2(.8, 1.4))));
      g *= 1. - sh;
      h = g + h * (1. - hn.a);
    }
    h = motes(u, land, h);
    // 生き物（乗算済みアルファ）と、そのブルーム
    vec4 cr = texture(uCre, luv);
    h = cr.rgb + h * (1. - cr.a);
    h += texture(uCreBloom, luv).rgb * .55;
    // 主役の手前のもや（ごく薄く。窓の中に空気の層があるように）
    h += (land ? mix(uGlow, uAccent, .5) * .02 : mix(uGlow, uWater1, .4) * .025) * smoothstep(-1., .6, u.y);
    h = bokeh(u, land, h);
    vec4 fg = foreground(u); h = mix(h, fg.rgb, fg.a);
    float rl = length(u) / max(uLensOpen, .01);
    h *= 1. - .45 * smoothstep(.62, 1., rl);
    h *= .66 + .34 * exp(-pow(length((u - uFace) * vec2(1., .9)) * 1.25, 2.));
    float gl = smoothstep(.04, 0., abs(length(u - vec2(-.18, -.22)) - .86)) * smoothstep(.2, -.6, u.x + u.y);
    h += vec3(.9, .95, 1.) * gl * .07;
    col = mix(col, h, 1. - smoothstep(-.8, .8, dL));
  }
  float ring = abs(dL - 3.) - 2.4;
  if (ring < 1.){
    vec2 dir = normalize(p - lc);
    float lit = .5 + .5 * dot(dir, normalize(vec2(-.6, -.8)));
    vec3 metal = mix(uAccent * .35, mix(uAccent, vec3(1.), .55), lit);
    metal = mix(metal, uInk, smoothstep(.0, 1., abs(dL - 3.) - 1.6));
    col = mix(col, metal, (1. - smoothstep(-.6, .6, ring)) * step(.02, uLensOpen));
  }
  col += uAccent * .22 * exp(-max(dL - 5., 0.) / 10.) * step(5., dL) * uLensOpen;

  // トーンマッピング: 明るいところだけを、色相を保ってなめらかに肩へ寄せる（階調をつぶさない）
  float l = max(col.r, max(col.g, col.b));
  float lm = l < .72 ? l : .72 + .28 * (1. - exp(-(l - .72) / .28));
  col *= lm / max(l, 1e-4);
  // 控えめな色の調整: 中間の明暗差だけを少し上げる。色温度は変えない（世界の色温度は恒星の種類が決める。art-bible 4）
  col = mix(col, col * col * (3. - 2. * col), .14);
  vec2 d = uv - .5; d.x *= uRes.x / uRes.y;
  col *= 1. - .22 * smoothstep(.35, .95, length(d));
  col += (hash12(floor(gl_FragCoord.xy * .5)) - .5) * .018;   // 静かな紙目（動かさない）。暗い階調の帯を散らすディザも兼ねる
  o = vec4(col, 1.);
}`;
