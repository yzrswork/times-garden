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

void main(){
  vec2 uv = gl_FragCoord.xy / uRes; uv.y = 1. - uv.y;
  vec2 p = uBox.xy + uv * uBox.z;

  float dB = 1e3, dK = 1e3, dWf = 1e3, dWb = 1e3, dCore = 1e3;
  for (int i = 0; i < uNEll; i++){ vec4 e = T(i, 2); float d = sdEll(p - e.xy, e.zw); dB = smin(dB, d, uK); dCore = min(dCore, d); }
  for (int i = 0; i < uNPoly; i++){
    vec4 r = T(i, 1); float d = sdPoly(p, int(r.x), int(r.y)); int g = int(r.z);
    if (g == 0){ dB = smin(dB, d, uK * .8); dCore = min(dCore, d + 1.5); }
    else if (g == 1) dK = min(dK, d);
    else if (g == 2) dWf = min(dWf, d);
    else dWb = min(dWb, d);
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
  // 2. 後ろの膜（翼、ひれ）: 透ける
  {
    vec3 c = mix(uBack * 1.15, uRim, .08);
    float edge = smoothstep(-aa, aa, dWb + ow * .8);
    c = mix(c, uInk, edge);
    float a = (1. - smoothstep(-aa, aa, dWb)) * mix(.55, .95, edge);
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
      for (int i = 0; i < uNSpot; i++){ vec4 s = T(i, 5); float d = length(p - s.xy) - s.z;
        alb = mix(alb, uPat, (1. - smoothstep(-aa, aa, d)) * .75 * inCore); }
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
  // 4. 前の膜
  {
    vec3 c = mix(uBase * 1.1, uRim, .12);
    float edge = smoothstep(-aa, aa, dWf + ow * .8);
    // 膜の筋
    c = mix(c, uShade, .25 * (1. - smoothstep(.0, .08, abs(fract(atan(p.y - 60., p.x - 60.) * 3.) - .5))));
    c = mix(c, uInk, edge);
    float a = (1. - smoothstep(-aa, aa, dWf)) * mix(.62, .95, edge);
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
    c = mix(c, vec3(.05, .04, .08), 1. - smoothstep(-aa, aa, length(qe - lk * 1.15) - r * .32));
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
  col += uGlow * (exp(-dS / 16.) * 1.4 + exp(-dS / 70.) * .35 + exp(-dS / 220.) * .12);
  col += vec3(1.) * smoothstep(5., 2., dS) * 1.5;
  // 光条（4本、控えめ）
  vec2 q = p - uStar;
  float ray = exp(-abs(q.y) * .9) * exp(-abs(q.x) / 60.) + exp(-abs(q.x) * .9) * exp(-abs(q.y) / 60.);
  col += uGlow * ray * .35;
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
vec3 habitat(vec2 p, vec2 u){
  float t = uTime;
  vec3 col;
  bool land = uHab > 1.5, deep = uHab > .5 && uHab < 1.5;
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
    col = mix(uBg0 * 1.6 + uAccent * .06, uBg1, smoothstep(-1., .6, u.y));
    col += uGlow * .12 * exp(-length(u - vec2(-.55, -.65)) * 2.2);
  }
  // 主役の背後の淡い光（図と地を分ける）
  col += uGlow * .13 * exp(-length((u - vec2(0., -.1)) * vec2(1., 1.3)) * 2.6);
  // 遠景の丸い岩（霞む）
  float ground = land ? .5 : .56;
  for (int k = 0; k < 2; k++){
    float fk = float(k);
    float ridge = ground + .02 - fk * .07 - (fbm2(vec2(u.x * (1.6 + fk) + uSeed + fk * 9., fk)) - .5) * .22;
    vec3 far = mix(col, uWater1 * .55 + uGround * .45, (land ? .5 : .38) - fk * .14);
    col = mix(col, far, smoothstep(ridge - .004, ridge + .004, u.y));
  }
  // 遠くの影（ほかの系統の気配）
  for (int k = 0; k < 3; k++){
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
    float top = ground + .06 + hash12(vec2(fk, uSeed + 2.)) * .12;
    float d = sdRoundBox(u - vec2(cx, top + .6), vec2(w, .6), .07);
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
    }
    // 接地影
    vec2 sd = (p - uShadow.xy) / uShadow.zw;
    g *= 1. - .55 * smoothstep(1., .1, length(sd));
    g = mix(g, uInk, smoothstep(-px * 1.4, 0., dG));           // 輪郭
    col = mix(col, g, 1. - smoothstep(-px * .5, px * .5, dG - px * 1.2));
  }
  // 漂う粒（マリンスノー、陸なら胞子）
  for (int k = 0; k < 2; k++){
    float sz = k == 0 ? .11 : .05;
    vec2 q = u + vec2(sin(t * .2 + float(k)) * .02, -t * (land ? -.01 : .012) * (1. + float(k)));
    vec2 cell = floor(q / sz), f = fract(q / sz) - .5;
    float h = hash12(cell + float(k) * 3.3 + uSeed);
    if (h > (k == 0 ? .86 : .93)){
      vec2 off = vec2(hash12(cell + 7.), hash12(cell + 9.)) - .5;
      vec2 dv = (f - off * .6) * sz * uLens.z; dv.y *= .7;      // 沈みながら少し縦に流れる
      float d = length(dv);
      float r = k == 0 ? 2.2 : 1.;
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
    // 生き物（乗算済みアルファ）
    vec2 cuv = (p - uCreRect.xy) / uCreRect.zw;
    if (all(greaterThanEqual(cuv, vec2(0.))) && all(lessThanEqual(cuv, vec2(1.)))){
      vec4 cr = texture(uCreature, vec2(cuv.x, 1. - cuv.y));
      h = cr.rgb + h * (1. - cr.a);
    }
    // 窓の内側の陰りと、ガラスの映り込み
    float rl = length(u) / max(uLensOpen, .01);
    h *= 1. - .45 * smoothstep(.62, 1., rl);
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
