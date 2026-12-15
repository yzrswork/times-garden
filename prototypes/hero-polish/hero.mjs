// 試作13: 試作10 の観測室のホーム画面を写し、描画の仕上げだけを変えたもの（hero-screen/hero.mjs が元）。
// 変えたのは、画面の版（4回目に固定）、品質の段（?q=）、待機中の 30fps、タブが隠れたら止めること。
// 公開データ（data/）から世界を組み立て、主役の系統を1体選び、WebGL の場面と HTML の枠を組む。
// 本番の viewer/ と engine/ は読むだけで、変えない。
import { load } from '../../viewer/bestiary.mjs';
import { bestiary, CX_JA } from '../../engine/traits.mjs';
import { describe as describeEvent } from '../../engine/events.mjs';
import { eraOf, ERA_JA } from '../../engine/era.mjs';
import { planetAge } from '../../engine/planet.mjs';
import { C } from '../../engine/constants.mjs';
import { palette } from '../../viewer/palette.mjs';
import { creatureSVG } from '../../viewer/draw.mjs';
import { buildRig, hexRGB } from './rig.mjs';
import { createRenderer } from './gl.mjs';

const STAR_JA = { red: '赤色矮星', yellow: '黄色い恒星', blue: '青白い恒星' };
const q = new URLSearchParams(location.search);
const $ = s => document.querySelector(s);

// 主役の選び方: 目のある系統を先に（焦点が立つ）、複雑さ → 形質の数 → 大きさ → 新しさの順。
// 決まった順に並べるだけなので、同じ公開データからは同じ系統が選ばれる。
export function pickHero(list) {
  const score = e => [e.look?.eyeN > 0 ? 1 : 0, e.cx, e.traits.length, e.sizeStep ?? 0, e.born];
  return [...list].sort((a, b) => {
    const A = score(a), B = score(b);
    for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return B[i] - A[i];
    return a.id - b.id;
  })[0];
}

const strHash = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) % 1000 / 10; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function sceneOf(W, hero) {
  const p = palette(W.star);
  const bg = hexRGB(p.bg), glow = hexRGB(p.glow), accent = hexRGB(p.accent), ground = hexRGB(p.ground), ink = hexRGB(p.ink);
  const hab = hero.hab === 'land' ? 2 : hero.look?.depth === 'deep' ? 1 : 0;
  const water0 = mix(mix(bg, accent, 0.34), glow, 0.08), water1 = mix(bg, accent, 0.06);
  return {
    seed: strHash(W.seed) + W.planetNo * 3.7,
    landTh: 0.47 + (0.5 - (W.land ?? 0.4)) * 0.3,
    ice: Math.min(1.2, Math.max(0.6, 0.75 + (W.T ?? 15) * 0.008)),
    hab,
    bounce: hab === 2 ? mix(ground, glow, 0.2) : mix(accent, glow, 0.3).map(v => v * 0.6),
    colors: {
      uBg0: mix(bg, accent, 0.05), uBg1: bg.map(v => v * 0.8), uGlow: glow, uAccent: accent,
      // 惑星は色を4つに絞る（深い海、浅い海、陸、高地）。雲は白1色
      uOcean: mix(bg, accent, 0.42), uShallow: mix(accent, glow, 0.3).map(v => v * 0.85),
      uLand: mix(ground, [0.66, 0.68, 0.52], 0.62), uLand2: mix(ground, [0.8, 0.79, 0.68], 0.72),
      uWater0: hab === 1 ? mix(bg, accent, 0.12) : water0, uWater1: hab === 1 ? bg.map(v => v * 0.6) : water1,
      uGround: mix(ground, accent, 0.12), uGroundTop: mix(mix(ground, accent, 0.35), glow, 0.18), uInk: ink,
    },
  };
}

// 背の低い画面（Safari の上下の帯が出ているスマホなど）では、幅で決めた窓が上の計器や名札とぶつかる
// （2026-12-13 Owner の実機 iPhone 375×667 で発覚。確かめは fit.mjs）。
// 窓が計器と名札のあいだに収まっていれば、いままでどおり。収まらなければ窓を縮め、
// 縮める幅が大きい（85% 未満になる）ときは「最近の出来事」を畳んで名札を下げ、窓に場所を譲る。
function fitLens() {
  const ui = $('.ui'), lens = $('#lens'), hud = $('.hud'), plate = $('.plate'), b = document.body;
  b.classList.remove('short', 'fit');
  ui.style.removeProperty('--lens-cy'); ui.style.removeProperty('--lens-d');
  // offsetTop は入場の動き（transform）に左右されない。窓は translate(-50%, -50%) なので offsetTop が中心
  const room = () => [hud.offsetTop + hud.offsetHeight + 2, plate.offsetTop - 14];   // 下は住む場所の札（窓の下に 10px はみ出す）のぶん
  const d0 = lens.offsetWidth, cy0 = lens.offsetTop;
  let [top, bot] = room();
  if (cy0 - d0 / 2 >= top && cy0 + d0 / 2 <= bot) return;
  if (bot - top < d0 * 0.85) { b.classList.add('short'); [top, bot] = room(); }
  b.classList.add('fit');
  ui.style.setProperty('--lens-d', `${Math.round(Math.max(120, Math.min(d0, bot - top)))}px`);
  ui.style.setProperty('--lens-cy', `${Math.round((top + bot) / 2)}px`);
}

function layoutOf() {
  fitLens();
  const lens = $('#lens').getBoundingClientRect();
  // 描く大きさは canvas の表示の箱から取る（innerHeight と箱の高さがずれると、絵が縦に伸びる）
  const cv = $('#gl').getBoundingClientRect();
  const vw = cv.width || innerWidth, vh = cv.height || innerHeight;
  return {
    view: [vw, vh],
    lens: [lens.left - cv.left + lens.width / 2, lens.top - cv.top + lens.height / 2, lens.width / 2 - 6],
    planet: document.body.classList.contains('v4') ? [vw * 0.86, vh * 0.135, Math.min(vw, 480) * 0.3] : [vw * 0.84, vh * 0.16, Math.min(vw, 480) * 0.34],
    star: [vw * 0.15, vh * 0.2],
  };
}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function fillUI(W, snapshots, hero) {
  const p = palette(W.star);
  const root = document.documentElement.style;
  root.setProperty('--accent', p.accent); root.setProperty('--glow', p.glow); root.setProperty('--bg', p.bg);
  root.setProperty('--text', p.text); root.setProperty('--dim', p.dim);
  const last = snapshots.at(-1);
  const age = planetAge(W);
  $('#planet-name').textContent = `${W.planetNo}つ目の星`;
  $('#star-name').textContent = STAR_JA[W.star] ?? W.star;
  $('#issue').textContent = `#${last.issueNo}`;
  $('#issue-date').textContent = `${last.date} ${last.edition === 'morning' ? '朝刊' : '昼刊'}`;
  $('#year-fill').style.width = `${Math.min(100, (age / C.yearIssues) * 100).toFixed(1)}%`;
  $('#year-text').textContent = `観測 ${age} / ${C.yearIssues}号`;
  const era = ERA_JA[eraOf(W)] ?? '';
  $('#era').textContent = era.endsWith('時代') ? era : `${era}の時代`;
  $('#habitat').textContent = hero.place;
  $('#lens-id').textContent = `図鑑 No.${hero.id}`;  // 開発用の「id」ではなく、世界の中の言い方に

  const [first, ...rest] = hero.traits;
  $('#hero-title').textContent = first ?? '生き物';
  $('#hero-sub').textContent = 'の系統';
  const chips = $('#chips'); chips.textContent = '';
  for (const t of rest) chips.append(el('span', 'chip', t));
  const pips = $('#pips'); pips.textContent = '';
  for (let i = 1; i <= 5; i++) pips.append(el('i', i <= hero.cx ? 'on' : ''));
  $('#cx-name').textContent = CX_JA[hero.cx] ?? '';
  // ?subject で別の惑星の系統を借りたときは、分かれた号がこの惑星の号より先になる。そのときは号の差を出さない
  const ago = last.issueNo - hero.born;
  $('#hero-meta').textContent = ago >= 0 ? `#${hero.born} に分かれた・${ago}号前` : `#${hero.born} に分かれた（別の惑星の系統）`;

  const recent = snapshots.slice(-60).flatMap(s => s.events
    .filter(e => e.k !== 'super' && !(e.k === 'impact' && e.size === 'small'))
    .map(e => ({ no: s.issueNo, text: describeEvent(e) })));
  const ul = $('#events'); ul.textContent = '';
  if (!recent.length) ul.append(el('li', 'none', '直近60号では大きな出来事はなかった'));
  for (const r of recent.slice(-2).reverse()) {
    const li = el('li');
    li.append(el('b', null, `#${r.no}`), el('span', null, r.text));
    ul.append(li);
  }
}

// 画面を組み立てて、描画の準備までする（試作11 からも使う）。WebGL2 が無ければ null
export async function setup() {
  const { W, snapshots } = await load();
  const list = bestiary(W);
  const want = Number(q.get('id'));
  let hero = (want && list.find(e => e.id === want)) || pickHero(list);
  let world = { star: W.star, gravity: W.gravity }, fixture = null;
  // ?subject=seg など: 試作09 の subjects.json（実値を固めたもの）から主役を借りる。確かめ専用
  if (q.has('subject')) {
    // 試作09 の subjects.json と、この試作の fixtures.json（手元で先の号まで取り込んだときの主役。push していない）
    const all = [];
    for (const f of ['../character/subjects.json', './fixtures.json']) {
      const j = await (await fetch(new URL(f, import.meta.url))).json();
      all.push(...(j.subjects ?? j));
    }
    const s = all.find(x => x.key === q.get('subject'));
    if (s) { hero = s.entry; world = { star: s.world.star, gravity: s.world.gravity }; fixture = s; }
  }
  // ?limb=leg&n=4: 主役の動く部分だけを差し替える（確かめ専用。今の惑星には脚のある体節型がまだいないため）
  if (hero && q.has('limb')) hero = { ...hero, look: { ...hero.look, limb: q.get('limb'), limbN: Number(q.get('n') || 4) } };
  if (!hero) throw new Error('いま生きている系統がない');
  fillUI(W, snapshots, hero);
  if (fixture?.entry && fixture.key?.startsWith('c')) $('#hero-meta').textContent = `#${hero.born} に分かれた（#312 まで手元で取り込んだときの主役）`;
  document.body.classList.add('ready');

  // 試作13 は4回目（v4）の画面だけを写した（?v3 と ?v3&big は試作10 で見る）
  const mode = 'v4';
  document.body.classList.add('v4');
  const rig = buildRig(hero, world, { face: true });
  const scene = sceneOf(W, hero);
  // 主役の系統の文明が「痕跡」（火と道具）の段階なら、崖のくぼみに火を灯す（4回目の陸の場面）
  const civ = fixture?.civ ?? (W.civs ?? []).find(c => c.id === hero.id);
  scene.fire = civ?.stage === 'trace';
  const canvas = $('#gl');
  let r;
  try { r = createRenderer(canvas, { rig, scene, pull: q.has('pull') ? Number(q.get('pull')) : 0.94, level: q.has('q') ? Number(q.get('q')) : null }); }
  catch (e) { // WebGL2 が無い端末: 本番の図鑑カードの絵を窓に置く
    console.warn(e);
    fitLens(); addEventListener('resize', fitLens);
    $('#lens').insertAdjacentHTML('afterbegin', `<div class="fallback">${creatureSVG(hero, world, { size: 300 })}</div>`);
    return null;
  }
  const relayout = () => r.resize(layoutOf());
  relayout();
  addEventListener('resize', relayout);
  return { W, snapshots, hero, world, fixture, civ, rig, scene, r, mode };
}

async function main() {
  const ctx = await setup();
  if (!ctx) return;
  const { r } = ctx;

  // ?t=秒 で、その時刻の1枚だけを描いて止める（スクリーンショットと比べのため）
  const freeze = q.has('t') ? Number(q.get('t')) : null;
  const ease = x => x >= 1 ? 1 : 1 - Math.pow(1 - x, 3);
  const openAt = 0.15, openDur = 1.1;
  const dbg = q.has('debug') ? $('#debug') : null;
  if (freeze != null) {
    r.frame(freeze, ease(Math.max(0, (freeze - openAt) / openDur)));
    document.body.dataset.frozen = '1';
    return;
  }
  // 入場（約3秒）は 60fps、そのあとの待機は 30fps（?fps=60 で 60fps のまま）。タブが隠れたら止める。
  //   動きは時刻の関数なので、間引いても動きの速さは変わらない
  const fps60 = q.get('fps') === '60';
  let t0 = performance.now(), prev = t0, acc = [], last = t0, raf = 0, hiddenAt = 0;
  const loop = now => {
    raf = requestAnimationFrame(loop);
    const t = (now - t0) / 1000;
    const idle = !fps60 && t > 3.2;
    const dt = now - prev;
    if (idle && dt < 1000 / 30 - 4) return;   // 30fps: 前に描いてから約 33ms たつまで描かない
    prev = now;
    r.adapt(dt, idle ? 40 : 20);   // 品質を下げる（canvas を作り直すと中身が消える）のは、描く前に
    r.frame(t, ease(Math.max(0, (t - openAt) / openDur)));
    if (dbg) {
      acc.push(dt);
      if (now - last > 500) { const s = [...acc].sort((a, b) => a - b); dbg.textContent = `${s[s.length >> 1].toFixed(1)}ms・段 ${r.level}（画面 x${r.scale}、主役 x${r.creScale}）${idle ? '・30fps' : ''}`; acc = []; last = now; }
    }
  };
  raf = requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); hiddenAt = performance.now(); }
    else { const now = performance.now(); t0 += now - hiddenAt; prev = now; raf = requestAnimationFrame(loop); }   // 隠れていた間は時刻を進めない
  });
}

// 試作11 などが部品として読み込むときは、globalThis.TG_NO_AUTOSTART を立ててから import する
if (!globalThis.TG_NO_AUTOSTART) main().catch(e => { $('#err').textContent = '組み立てに失敗しました: ' + (e?.message ?? e); console.error(e); });
