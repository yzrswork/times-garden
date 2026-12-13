// 試作11: 観察ノート（触る → 反応 → 記録）。
// 試作10 の画面（4回目以降）をそのまま使い、主役に触れると、触れた場所（目、体、まわり）に応じて反応が返り、
// 気づいたことが観察ノートに1行ずつ残る。まだ見えない行は「？？？」として、何が起きると見えるかだけを書く。
// ノートは端末の中（localStorage）にだけ残す。サーバー、報酬、通知、毎日の呼び戻しは使わない（柱の「やらないこと」）。
// 描く内容は (公開データ, 時刻, 触った記録) で決まる。乱数は使わない。
globalThis.TG_NO_AUTOSTART = true;
const { setup } = await import('../hero-screen/hero.mjs');
const { blinkAt } = await import('../hero-screen/rig.mjs');
const { CX_JA } = await import('../../engine/traits.mjs');

const $ = s => document.querySelector(s);
const q = new URLSearchParams(location.search);

const FORM = {
  seg: { ja: '体節型', note: '丸い節が前から後ろへ細くなる体', earth: '甲殻類では、カニの形が少なくとも5回、別々に生まれた（Keiler ほか 2017）。' },
  radial: { ja: '放射腕', note: '中央の塊から腕が放射状に出る体', earth: 'ヒトデやクモヒトデも、中心から腕が出る体のつくり（五放射相称）を持つ。' },
  bell: { ja: '傘型', note: '波打つ縁のドームの体', earth: 'クラゲも、傘を縮めて水を押し出して進む。' },
  spore: { ja: '胞子型', note: '丸い核のまわりに針の出た体', earth: '' },
  blob: { ja: '不定形', note: '決まった形を持たない体', earth: '' },
};
const COVER_JA = { bare: '体はむき出し。触れると身をすくめる', scale: '体はうろこに覆われている', fur: '体は毛に覆われている', shell: '体は殻に覆われている。触れると殻の中へ縮こまる' };
const PATTERN_JA = { spots: '体に斑点がある', stripes: '体にしま模様がある', bands: '体に帯の模様がある', glow: '体の一部が光る', plain: '体に目立つ模様はない' };
const LIMB_JA = { wing: '翼', fin: 'ひれ', tentacle: '触手', leg: '脚' };
const STAR_NOTE = { blue: 'この星の恒星は青白い。だから景色も体の色も寒色に寄る', yellow: 'この星の恒星は黄色い。景色は地球に近い色になる', red: 'この星の恒星は赤く暗い。目の大きい生き物が多くなりやすい' };
const STAGE_JA = { trace: '火と道具の痕跡', village: '集落', town: '町', city: '都市', future: '未来都市' };

// 数え方: 9つまでは「つ」、10からは数だけ（「14つ」としない）
const tsu = n => n < 10 ? `${n}つ` : `${n}`;
// 観察の行（データから決まる）。region: eye（目）/ body（体）/ around（まわり）
function notesOf(ctx) {
  const { hero, world, civ, W, rig, scene } = ctx;
  const L = hero.look ?? {};
  const out = [];
  // spot: まわりの中の、触れる場所（sky 空、ground 地面、fire 崖の火、any どこでも）
  const add = (region, key, text, earth = '', spot = 'any') => out.push({ region, key, text, earth, spot });
  if ((L.eyeN ?? 0) > 0) {
    const kind = L.eyeKind === 'compound' ? '複眼' : 'レンズの目';
    add('eye', 'eye-n', `目は${L.eyeN}つ。${kind}。のぞき込むと、こちらを見返す`, '目は、生き物の歴史の中で40〜65回、別々に生まれたと見積もられている（Salvini-Plawen と Mayr 1977）。');
    add('eye', 'eye-size', (L.eyeSize ?? 0) >= 0.3 ? '目は体のわりに大きい。暗いところでも見えるのかもしれない' : '目は体のわりに小さい');
  } else {
    add('eye', 'eye-none', '目がない。触れても見返さず、体全体で身をすくめる');
  }
  const f = FORM[L.form] ?? { ja: hero.traits[0], note: '', earth: '' };
  add('body', 'form', `${f.ja}。${f.note}`, f.earth);
  add('body', 'cover', COVER_JA[L.cover] ?? '体の覆いはよく分からない');
  add('body', 'pattern', PATTERN_JA[L.pattern] ?? PATTERN_JA.plain);
  add('body', 'size', `大きさは「${hero.sizeLabel ?? '?'}」。複雑さは${hero.cx}段目（${CX_JA[hero.cx] ?? ''}）`);
  // 慣れ（馴化）: 体に続けて何度も触れたときだけ見える行。しばらく触れないと、また身をすくめるようになる（自然回復）
  add('body', 'habit', 'くり返し触れると、身をすくめなくなった（慣れ）。しばらく離れると、また身をすくめる',
    'アメフラシも、くり返し触れられると、えらを引っ込めなくなる。記憶の神経のしくみを調べる出発点になった（Pinsker ほか 1970）。', 'repeat');
  if (L.limb && L.limb !== 'none' && LIMB_JA[L.limb]) {
    add('around', 'limb', `${LIMB_JA[L.limb]}が${L.limbN}本。体のまわりでゆっくり動いている`, L.limb === 'wing' ? '飛ぶ力は、昆虫、翼竜、鳥、コウモリで別々に生まれた。' : '');
  }
  add('around', 'place', `住む場所は「${hero.place}」`, '', 'ground');
  add('around', 'born', hero.parent != null ? `#${hero.born} に、系統 ${hero.parent} から分かれた` : `#${hero.born} に分かれた`);
  add('around', 'star', STAR_NOTE[world.star] ?? '', '', 'sky');
  if (civ) {
    add('around', 'civ', `崖のくぼみに火がある。#${civ.from ?? civ.stageFrom} から、この系統には${STAGE_JA[civ.stage] ?? civ.stage}がある`,
      'ヒトの祖先が火を使った跡は、およそ100万年前の洞窟の地層から見つかっている（Wonderwerk 洞窟、Berna ほか 2012）。日常的に使い始めた時期は論争中。', civ.stage === 'trace' ? 'fire' : 'any');
  }
  // しぐさ（5回目、Muse 15:20「触らないと出ない具体が増えるほど、観察する理由になる」の裏返し）:
  //   触れずに見ていたときだけ記録される行。主役が触れられていない間に見せるしぐさ（試作10 の idleEvent）と1対1。
  //   spot はしぐさの種類（glance よそ見、stretch 伸び、shift 体勢の直し）
  if (ctx.mode === 'v4') {
    if (rig.eyes.length) add('watch', 'watch-glance', scene.fire && scene.hab > 1.5
      ? 'ときどき崖の火のほうへ目をやる。そこに火があることを知っている'
      : 'ときどき空や横へ目をやる。まわりの気配を確かめているよう', '', 'glance');
    const strandJa = L.limb && L.limb !== 'wing' && LIMB_JA[L.limb] && rig.strands.length ? LIMB_JA[L.limb] : null;
    add('watch', 'watch-stretch', L.limb === 'wing' && rig.membranes.length ? 'ときどき翼を大きく広げて、伸びをする'
      : strandJa ? `ときどき${strandJa}をゆっくり伸ばして、また戻す` : 'ときどき息を吸うように、体を少しふくらませる',
      '野生の動物のふだんのふるまいは、手を出さずに長く見ていると見えてくる。グドールがチンパンジーの道具使いを記録したのも、ゴンベで見続けて数か月たった1960年の秋だった。', 'stretch');
    add('watch', 'watch-shift', 'ときどき体の向きを少し直す。じっとしているようで、休んではいない', '', 'shift');
  }
  // 星（9回目、Muse 15:52 の資料4「年代記: 出来事を拾って記録する」と、柱2「二つの視点」）: 右上の惑星に触れると、
  //   この系統の歴史を神の視点で記録する。行は公開データ（号ごとの出来事、いま生きている系統の親子）から決まる
  const mass = (ctx.snapshots ?? []).flatMap(s => s.events.filter(e => e.k === 'mass').map(e => ({ no: s.issueNo, lost: e.lost })));
  const before = mass.filter(m => m.no <= hero.born).at(-1), after = mass.find(m => m.no > hero.born);
  const pct = m => Math.round((m.lost ?? 0) * 100);
  if (before && hero.born - before.no <= 30) add('planet', 'hist-radiation',
    `#${before.no} の大量絶滅（系統の${pct(before)}%が消えた）の${hero.born - before.no}号あとに分かれた。空いた場所へ広がった系統のひとつ`,
    '白亜紀末の大量絶滅のあと、有胎盤類（いまの哺乳類の大半）が急に種類を増やしたとする研究がある（O\'Leary ほか 2013。時期は論争中）。');
  else if (before) add('planet', 'hist-after', `#${before.no} の大量絶滅（系統の${pct(before)}%が消えた）から${hero.born - before.no}号あとに分かれた。絶滅の前の世界を知らない系統`,
    '地球の海の化石の記録では、大量絶滅が少なくとも5回見つかっている（Raup と Sepkoski 1982）。');
  if (after) add('planet', 'hist-survivor', `この系統は、#${after.no} の大量絶滅（系統の${pct(after)}%が消えた）をくぐり抜けた`,
    '地球の海の化石の記録では、大量絶滅が少なくとも5回見つかっている（Raup と Sepkoski 1982）。');
  const live = W.species ?? [], me = live.find(s => s.id === hero.id);
  if (me) {   // ?subject で別の惑星の系統を借りたときは、この惑星の親子と比べない
    const sib = live.filter(s => s.parent === hero.parent && s.id !== hero.id).length, kids = live.filter(s => s.parent === hero.id).length;
    const parentAlive = live.some(s => s.id === hero.parent);
    add('planet', 'hist-kin', `親の系統 ${hero.parent} は${parentAlive ? 'いまも生きている' : 'もういない'}。同じ親から分かれた系統は、${sib ? `ほかに${tsu(sib)}生きている` : 'ほかに生き残っていない'}`
      + (kids ? `。この系統から分かれた子の系統が${tsu(kids)}ある` : ''));
    const rank = [...live].sort((a, b) => b.pop - a.pop || a.id - b.id).findIndex(s => s.id === hero.id) + 1;
    add('planet', 'hist-rank', `いまこの星に生きている${live.length}の系統のうち、数の多さで${rank}番目`);
  }
  // まだ見えない行: 何が起きると見えるかだけを書く（予告であって、報酬ではない）
  const locked = [];
  if (civ) {
    if (civ.stage === 'trace') locked.push({ region: 'around', key: 'lock-village', text: '？？？ 住まいの姿', when: '文明が集落に進むと見える' });
    locked.push({ region: 'around', key: 'lock-town', text: '？？？ 町の明かり', when: '文明が町に進むと見える' });
  } else {
    locked.push({ region: 'around', key: 'lock-fate', text: '？？？ この系統の行く末', when: '号が進むと見える（新しい系統が分かれるか、化石になるか）' });
  }
  return { notes: out.filter(n => n.text), locked, planetNo: W.planetNo };
}

// 触った記録は端末の中だけ。?fresh で空から始める（撮影用）
function store(key) {
  if (q.has('fresh')) try { localStorage.removeItem(key); } catch { }
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { }
  return { seen: new Set(seen), save(set) { try { localStorage.setItem(key, JSON.stringify([...set])); } catch { } } };
}

// ばね: 触った瞬間 A から始まり、揺れながら 0 へ戻る
const spring = (dt, A, w = 15, damp = 5.5) => dt < 0 ? 0 : A * Math.exp(-damp * dt) * Math.cos(w * dt);
const decay = (dt, A, k = 3) => dt < 0 ? 0 : A * Math.exp(-k * dt);
const ease = x => x >= 1 ? 1 : 1 - Math.pow(1 - x, 3);
// 点が多角形の内側か（偶奇の規則）
const inPoly = ([x, y], pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
// 整数から 0〜1 の値（反応のゆらぎ用。乱数の代わりの決まった散らし）
const h01 = n => { let x = (n >>> 0) ^ 0x9e3779b9; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };

async function main() {
  const ctx = await setup();
  if (!ctx) return;
  const { r, hero } = ctx;
  const { notes, locked } = notesOf(ctx);
  const total = notes.length;
  const st = store(`tg-observe:${ctx.W.planetNo}:${hero.id}`);
  const lens = $('#lens'), toast = $('#toast'), btn = $('#note-btn'), sheet = $('#sheet');
  const count = btn.querySelector('b');
  const shown = () => notes.filter(n => st.seen.has(n.key)).length;
  count.textContent = `${shown()}/${total}`;
  if (shown() > 0) $('#hint').classList.add('gone');
  // そろった印（Muse 15:52「祝祭より、記録が閉じた感じ。系統の名前の横に小さな印、ノートの末尾に号と一言」）
  const issueNo = ctx.snapshots?.at(-1)?.issueNo;
  function markClosed() {
    btn.classList.add('done');
    if (!$('#closed-mark')) $('#hero-sub').after(Object.assign(document.createElement('span'), { id: 'closed-mark', textContent: issueNo != null ? `記録済み #${issueNo}` : '記録済み' }));
  }
  if (shown() === total) markClosed();

  // 反応: 触った時刻と場所と種類
  let tap = null;
  const t0 = performance.now();
  const now = () => (performance.now() - t0) / 1000;
  const shellK = hero.look?.cover === 'shell' ? 1.5 : 1;
  const wing = hero.look?.limb === 'wing';
  // 8回目（Muse 15:36「2388 は目が2つとも小さく、見返しの読みが弱い」）: 小さい目は見返しの瞳をもっと大きく開く
  const smallEye = (hero.look?.eyeSize ?? 0.3) < 0.3 ? 1.7 : 1;
  // 慣れ: 体に触れた回数を、触れない時間で減らしながら数える（40秒で約1/e）。身のすくめ方は回数とともに弱まる
  let habitN = 0, habitT = 0, nTap = 0, lastTapT = -9, lastRecT = -9;
  const TAP_LIFE = 5.5;   // 触れてからの反応（余韻を含む）の長さ。その間は待機のしぐさが出ない
  const habitK = () => Math.exp(-Math.max(0, habitN - 1) * 0.45);

  // 反応（Muse 15:11「視線を先に、ばらつきと間、連打は弱く、体は触れた方から逃げる」を受けた2回目）:
  //   1. 目は触れた瞬間にそちらへ向く。体の反応は、そのあと lag 秒（0.1〜0.3）遅れて始まる
  //   2. まばたきの回数（1〜3）、遅れ、気分（ふつう／小さく／そっぽを向く）は、触れた回数と系統から決まるゆらぎ（乱数なし）
  //   3. 連打（前に触れてから 0.7 秒未満）は反応を弱め、観察ノートにも書かない（記録は前の記録から 1.5 秒あける）
  //   4. 体は、触れた方向と逆へ逃げるように身をすくめる
  function react(t) {
    if (!tap) return null;
    const dt = t - tap.t, db = dt - tap.lag, w = tap.weak;
    if (dt > TAP_LIFE) { tap = null; return null; }
    const toward = tap.dir;   // 顔から触った場所への向き（-1〜1）
    const idle = [Math.sin(t * 0.37) * 0.8, Math.sin(t * 0.53) * 0.5];
    // 視線: 触れた瞬間（0.06秒）にそちらへ。そっぽを向く気分なら、遅れのあと反対へそらし、1秒ほどで戻る
    let tgt = toward;
    if (tap.mood === 'away' && db > 0 && db < 1.1) tgt = [-toward[0] * 0.9, toward[1] * 0.3 - 0.3];
    // 戻りの余韻（Muse 15:36「元の姿勢へ正確に戻ると機械っぽい」）: 視線は 2.4秒で2割ほど残し、そこから約1.5秒かけてゆっくり戻す
    const lookMix = Math.min(1, dt / 0.06) * (1 - 0.8 * ease(Math.max(0, (dt - 1.6) / 0.8))) * (dt > 2.4 ? Math.exp(-(dt - 2.4) / 1.5) : 1);
    const look = [idle[0] + (tgt[0] - idle[0]) * lookMix, idle[1] + (tgt[1] - idle[1]) * lookMix];
    const on = db > 0 ? 1 : 0;
    if (tap.region === 'eye') {
      // 目（Muse 15:20「見返されたと感じる場所なのに瞳の動きが読めない」を受けた3回目）:
      //   触れた瞬間、瞳は触れた側へ寄って縮む（驚き）→ 遅れのあと、ゆっくり1回まばたき →
      //   開き直すと、瞳はまっすぐこちらを向き、大きく開いて（見返す）、2秒ほどで戻る。2回目以降のまばたきは速く
      const slow = Math.max(0, 1 - Math.abs(db - 0.1) / 0.11);
      const b = (c) => Math.max(0, 1 - Math.abs(db - c) / 0.07);
      let bl = Math.max(blinkAt(t, hero.id), slow);
      for (let i = 1; i < tap.blinks; i++) bl = Math.max(bl, b(0.1 + i * 0.3));
      const back = db > 0.2 && tap.mood !== 'away';                 // まばたきのあと、こちらを見返す
      const eyeLook = back ? [look[0] * (1 - lookMix), look[1] * (1 - lookMix)] : look;
      // そろったときの見返し（tap.done）は驚かない: 瞳は縮めず、まばたきのあと、いつもより大きく開いて長くこちらを見る
      const pupil = tap.done ? 1 + (back ? 0.42 * Math.exp(-(db - 0.2) * 0.8) : 0)
        : db < 0.2 ? 1 - 0.3 * Math.min(1, dt / 0.08) * w : 1 + (back ? 0.32 * smallEye * w * Math.exp(-(db - 0.2) * 1.2) : 0);
      return { look: eyeLook, blink: bl, pupil, pop: spring(db, 0.035 * w, 12, 4.5) * on };
    }
    if (tap.region === 'body') {
      // 体: 触れた方向と逆へ逃げるように身をすくめ（縮んでばねで戻る）、縁が光り、小さく震える
      const h = (tap.habit ?? 1) * w;   // 慣れるほど、連打ほど弱く
      const flee = decay(db, 14 * h, 3.2) * on;
      return { look, pop: spring(db, -0.075 * shellK * h, 15, 5.5 / shellK) * on, rim: decay(db, (0.35 + 0.65 * h), 3.2) * on,
        shift: [-toward[0] * flee + Math.sin(db * 55) * decay(db, 2.2 * h, 7) * on, -toward[1] * flee * 0.5], blink: db > 0 && db < 0.25 * h ? 0.85 : undefined,
        limbs: { curl: Math.min(1, Math.max(0, db) / 0.08) * decay(db, h, 1.8), flap: wing ? decay(db, 0.8 * h, 2.6) * on : 0, ft: Math.max(0, db) } };   // 触手は縮み、翼は驚いてはためく
    }
    // まわり: 先に目がそちらへ向き、遅れて少し寄っていく（好奇心）。崖の火なら火がぱっと明るくなる。そっぽを向く気分なら寄らない
    const lean = tap.mood === 'away' ? 0 : Math.sin(Math.min(1, Math.max(0, db) / 1.4) * Math.PI) * 9 * w;
    const fire = tap.spot === 'fire' ? Math.min(1, dt / 0.06) * decay(dt, 1, 1.1) : 0;
    // 翼のある系統は羽ばたきながら寄る。触手のある系統は、触手の先を触れた側へ伸ばす（Muse 15:20「翼のない系統なりの応え」）
    const env = tap.mood === 'away' ? 0 : Math.sin(Math.min(1, Math.max(0, db) / 1.3) * Math.PI) * w;
    const limbs = wing ? (env ? { flap: env * 0.7, ft: Math.max(0, db) } : null)
      : ctx.rig.strands.length ? { reach: [toward[0] * 9 * env, toward[1] * 9 * env], ft: Math.max(0, db) } : null;
    const gTop = r.map?.gBase > -5 ? r.map.gBase + 0.1 : 0.41;   // 地面の上面（背骨で動く系統は腹の下端に合わせて上がっている）
    // 海では、触れた点から水の波紋が広がる（Muse 15:20 の提案）。陸の地面では、触れた所の土ぼこりが平たい輪になって広がる
    //   （Muse 15:36「触れた点の UI の波紋は押した場所の印に見える。環境側の変化に置き換える」）
    const ripple = !tap.u ? null : hero.place !== '陸' ? [tap.u[0], tap.u[1], dt, 1]
      : tap.spot === 'ground' ? [tap.u[0], Math.min(gTop + 0.05, Math.max(tap.u[1], gTop)), dt, 2] : null;   // 土ぼこりは地面の上面に立てる
    return { look, shift: [toward[0] * lean, toward[1] * lean * 0.5], pop: spring(db - 0.1, 0.015 * w, 9, 3) * (db > 0.1 ? 1 : 0), fire, limbs,
      pupil: 1 + 0.15 * env, ripple };   // 気になるものを見るときは、瞳が少し開く
  }

  function regionAt(x, y) {
    const m = r.map;
    if (!m) return { region: 'around', dir: [0, 0] };
    const fx = x - m.faceP[0], fy = y - m.faceP[1];
    const dir = [Math.max(-1, Math.min(1, fx / 90)), Math.max(-1, Math.min(1, fy / 90))];
    // 星: 窓の外で、右上の惑星の円の中。主役はそちらを見上げる
    if (m.planet && Math.hypot(x - m.lens[0], y - m.lens[1]) > m.R && Math.hypot(x - m.planet[0], y - m.planet[1]) < m.planet[2]) return { region: 'planet', dir, spot: 'any', u: null };
    const eyeR = Math.max(34, m.R * 0.2);
    // 目: 触れた点の、目の中での向き（瞳を大きく寄せる。触れた点はほぼ目の上なので、顔からの向きでは小さすぎた）
    const ed = (v) => Math.max(-1.5, Math.min(1.5, v / (eyeR * 0.5)));
    if ((hero.look?.eyeN ?? 0) > 0 && Math.hypot(fx, fy) < eyeR) return { region: 'eye', dir: [ed(fx), ed(fy)] };
    // 体: 設計図の楕円（少し広め）と体の多角形に入っているか。体の塊の外接円だと、細長い体では地面まで「体」になった
    const rp = [(x - m.focus[0]) / m.ppuA + m.ctr.cx, (y - m.focus[1]) / m.ppuA + m.ctr.cy];
    const inEll = ctx.rig.ellipses.some(([ex, ey, rx, ry]) => ((rp[0] - ex) / (rx * 1.15)) ** 2 + ((rp[1] - ey) / (ry * 1.15)) ** 2 < 1);
    if (inEll || ctx.rig.polys.some(p => p.group === 0 && inPoly(rp, p.pts))) return { region: 'body', dir };
    // まわり: 窓の座標 u（中心 0、半径 1、下が正）で、崖の火、地面、空に分ける（試作10 の shaders.mjs の位置と同じ）
    const u = [(x - m.lens[0]) / m.R, (y - m.lens[1]) / m.R];
    const fire = ctx.scene.fire && hero.place === '陸' && Math.hypot(u[0] + 0.8, u[1] - 0.08) < 0.16;
    const spot = fire ? 'fire' : u[1] > 0.33 ? 'ground' : u[1] < -0.12 ? 'sky' : 'any';
    return { region: 'around', dir, spot, u };
  }

  const REG_JA = { eye: '目', body: '体', around: 'まわり', watch: 'しぐさ', planet: '星' };
  const SPOT_JA = { sky: '空', ground: '地面', fire: '崖の火' };
  function record(region, spot = 'any') {
    // まわりは、触れた場所（空、地面、崖の火）の行を先に。無ければ、どこでもよい行
    // 慣れの行（spot 'repeat'）は、体に続けて4回触れたときだけ。そのときは、ほかの行より先に記録する
    const open = x => x.region === region && !st.seen.has(x.key) && (x.spot !== 'repeat' || (region === 'body' && habitN >= 4));
    const n = region === 'around'
      ? notes.find(x => open(x) && x.spot === spot) ?? notes.find(x => open(x) && x.spot === 'any')
      : region === 'watch' ? notes.find(x => open(x) && x.spot === spot)
      : notes.find(x => open(x) && x.spot === 'repeat') ?? notes.find(open);
    if (region === 'watch' && !n) return;   // しぐさは、新しく分かったときだけ札を出す（見ているだけの人をせかさない）
    const k = toast.querySelector('.k'), p = toast.querySelector('p');
    k.textContent = ''; p.textContent = '';
    if (n) {
      st.seen.add(n.key); st.save(st.seen);
      // 札は脇役（Muse 15:36「毎回同じ形で件数が増えるのは正解通知の手応え」）: 件数は札に出さず、ボタンの数字だけ静かに変える
      k.append(Object.assign(document.createElement('span'), { className: 'new', textContent: '記録' }), `観察ノート・${region === 'watch' ? '触れずに見ていた' : REG_JA[region]}`);
      p.textContent = n.text;
      if (n.earth) p.append(Object.assign(document.createElement('span'), { className: 'earth', textContent: '地球では: ' + n.earth }));
      count.textContent = `${shown()}/${total}`;
      // そろった瞬間（6回目）: いまの号で見えることを全部記録したら、札に一言足し、主役がゆっくりまばたきしてこちらを見返す。
      //   ごほうびではなく区切り。次に何かが見えるのは号が進んだとき（毎日来させる仕組みにはしない）
      if (shown() === total) {
        p.append(Object.assign(document.createElement('span'), { className: 'done', textContent: 'この号で見えることは、これですべて記録した。号が進むと、また何かが変わる' }));
        toast.classList.add('long'); markClosed();
        if (ctx.rig.eyes.length) setTimeout(() => {
          tap = { t: now(), region: 'eye', dir: [0, 0], spot: 'any', u: [0, 0], habit: 1, lag: 0.35, blinks: 1, mood: 'normal', weak: 1, done: true };
        }, 900);
      }
    } else {
      const left = notes.filter(x => !st.seen.has(x.key));
      const where = region === 'around' && SPOT_JA[spot] ? SPOT_JA[spot] : REG_JA[region];
      // 次に触れる場所の手がかり: まだ行の残っている場所を1つだけ挙げる
      const nx = left.find(n => n.spot !== 'repeat') ?? left[0];
      const hint = !nx ? '' : nx.spot === 'repeat' ? '体に続けて何度も触れる' : nx.region === 'watch' ? '触れずにしばらく見ている' : nx.region === 'planet' ? '右上の星' : nx.region === 'around' && SPOT_JA[nx.spot] ? SPOT_JA[nx.spot] : REG_JA[nx.region];
      k.append(`観察ノート・${where}`);
      p.textContent = left.length
        ? `${where}のことは、いまはこれ以上分からない。まだ記録していないことが${tsu(left.length)}ある（たとえば${hint}）`
        : 'いま見えることは、すべて記録した。号が進むと、また新しいことが見えてくる';
    }
    if (!n || shown() < total) toast.classList.remove('long');
    toast.classList.remove('show'); void toast.offsetWidth; toast.classList.add('show');
    if (sheet.classList.contains('open')) fillSheet();
  }

  function onTap(e) {
    const x = e.clientX, y = e.clientY;
    const { region, dir, spot, u } = regionAt(x, y);
    const t = now();
    if (region === 'body') { habitN = habitN * Math.exp(-(t - habitT) / 40) + 1; habitT = t; }
    // ゆらぎ: 触れた回数と系統の番号から決める（乱数は使わない）。5回に1回ほど小さく、7回に1回ほどそっぽを向く
    nTap++;
    const r1 = h01(hero.id * 7919 + nTap), r2 = h01(hero.id * 104729 + nTap * 31), r3 = h01(nTap * 2654435761 + hero.id);
    const rapid = t - lastTapT < 0.7; lastTapT = t;
    // 最初の1回（その日の出会い）は、いつもふつうに応える
    const mood = nTap === 1 ? 'normal' : rapid ? 'small' : region !== 'body' && r1 < 0.14 ? 'away' : r1 < 0.34 ? 'small' : 'normal';
    tap = { t, region, dir, spot, u, habit: region === 'body' ? habitK() : 1, lag: 0.1 + r2 * 0.2, blinks: mood === 'small' ? 1 : 1 + Math.floor(r3 * 3),
      mood, weak: rapid ? 0.35 : mood === 'small' ? 0.55 : 1 };
    // 触れた点の UI の波紋は出さない（Muse 15:36）。手応えは、主役の反応と、水面・地面・崖の火の変化だけ
    $('#hint').classList.add('gone');
    // 記録は、前の記録から 1.5 秒あけたときだけ（連打で行を埋めるのが近道にならないように）。
    // 札は主役の反応が始まってから 0.3 秒あとに出す（Muse 15:20「生き物が反応して、それを記録した」の順に）
    if (t - lastRecT >= 1.5) { lastRecT = t; if (e.now) record(region, spot); else setTimeout(() => record(region, spot), (tap.lag + 0.3) * 1000); }
  }
  lens.addEventListener('pointerdown', onTap);
  // 窓の外は、惑星に触れたときだけ受ける（UI の層は触れた点を下の canvas へ通す）
  $('#gl').addEventListener('pointerdown', e => { if (regionAt(e.clientX, e.clientY).region === 'planet') onTap(e); });

  function fillSheet() {
    const ol = sheet.querySelector('ol'); ol.textContent = '';
    sheet.querySelector('.sub').textContent = `${hero.traits[0]}の系統（図鑑 No.${hero.id}）・記録 ${shown()}/${total}。`
      + (shown() === total ? 'この号で見えることは、すべて記録した' : '触れた場所と、触れずに見ていた時間で、記録されることが変わる');
    // 場所ごとにまとめる。記録した行を並べ、まだの行は「あと N つ」の1行にまとめる（同じ空行を並べない）
    const row = (tag, cls, fill) => {
      const li = document.createElement('li'); if (cls) li.className = cls;
      li.append(Object.assign(document.createElement('span'), { className: 'r', textContent: tag }));
      const body = document.createElement('span'); fill(body); li.append(body); ol.append(li);
    };
    for (const reg of ['eye', 'body', 'around', 'watch', 'planet']) {
      const all = notes.filter(n => n.region === reg);
      if (!all.length) continue;
      for (const n of all.filter(n => st.seen.has(n.key))) row(REG_JA[reg], '', body => {
        body.textContent = n.text;
        if (n.earth) body.append(Object.assign(document.createElement('span'), { className: 'earth', textContent: '地球では: ' + n.earth }));
      });
      const rest = all.filter(n => !st.seen.has(n.key));
      if (rest.length) {
        const spots = [...new Set(rest.map(n => SPOT_JA[n.spot]).filter(Boolean))];
        const again = rest.some(n => n.spot === 'repeat') ? '。何度も触れて分かることもある' : '';
        row(REG_JA[reg], 'locked', body => { body.textContent = reg === 'watch' ? `あと${tsu(rest.length)}（触れずに、しばらく見ていると分かる）`
          : reg === 'planet' ? `あと${tsu(rest.length)}（右上の星に触れると、この系統の歴史が分かる）`
          : `あと${tsu(rest.length)}（${reg === 'around' && spots.length ? spots.join('、') + 'など、' : ''}${REG_JA[reg]}に触れると分かる${again}）`; });
      }
    }
    if (shown() === total) row(issueNo != null ? `#${issueNo}` : '', 'closed', body => { body.textContent = 'この号で見えることを、すべて記録した。次に何かが見えるのは、号が進んだとき'; });
    for (const n of locked) row('予告', 'locked future', body => { body.textContent = `${n.text}（${n.when}）`; });
  }
  btn.addEventListener('click', () => { fillSheet(); sheet.classList.add('open'); });
  sheet.querySelector('.close').addEventListener('click', () => sheet.classList.remove('open'));

  // 撮影用: ?taps=eye,body,around で、その順に触ったことにする（位置は顔と体と窓の端から決める）
  if (q.has('taps')) {
    await new Promise(res => requestAnimationFrame(res));
    r.frame(0.01, 1);
    for (const reg of q.get('taps').split(',')) {
      const m = r.map;
      const U = { fire: [-0.8, 0.08], sky: [0.35, -0.62], ground: [0.2, 0.62], around: [-0.75, 0.45] }[reg];
      const pt = reg === 'eye' ? m.faceP : reg === 'body' ? [m.coreP[0] + m.coreR * 0.45, m.coreP[1] + m.coreR * 0.2] : [m.lens[0] + U[0] * m.R, m.lens[1] + U[1] * m.R];
      lastRecT = -9; lastTapT = -9;   // 撮影用の一括の触れ方は、連打の扱いにしない
      onTap({ clientX: pt[0], clientY: pt[1], now: true });
    }
  }
  if (q.has('notes')) { fillSheet(); sheet.classList.add('open'); }

  // 見守り: しぐさが終わったとき、そのしぐさの間ずっと触れていなければ（最後に触れてから5秒以上）、しぐさの行を記録する。
  //   札はしぐさが終わってから出す（「生き物がしぐさをして、それを記録した」の順）
  const KIND = ['glance', 'stretch', 'shift'];
  let watchK = -1, watchEv = null;
  function watch(t) {
    const ev = r.idleAt?.(t);
    if (ev) { watchEv = ev; return; }
    if (!watchEv || watchEv.k === watchK) return;
    const ev0 = watchEv; watchEv = null; watchK = ev0.k;
    if (ev0.dt < 1.8 || t - lastTapT < TAP_LIFE + 2.1 || t - lastRecT < 1.5 || sheet.classList.contains('open')) return;
    lastRecT = t;
    setTimeout(() => record('watch', KIND[ev0.kind]), 300);
  }

  const openAt = 0.15, openDur = 1.1;
  let prev = performance.now();
  const loop = nowMs => {
    const t = (nowMs - t0) / 1000;
    // 解像度を下げる（canvas を作り直すと中身が消える）のは、描く前に。描いたあとだと、そのコマは窓が真っ黒になる
    r.adapt(nowMs - prev); prev = nowMs;
    r.frame(t, ease(Math.max(0, (t - openAt) / openDur)), react(t));
    watch(t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__tg = { get map() { return r.map; }, get tap() { return tap; }, get scale() { return r.scale; }, keys: notes.map(n => n.key), storeKey: `tg-observe:${ctx.W.planetNo}:${hero.id}` };   // 撮影用: 顔と体の画面上の位置、いまの反応
  document.body.dataset.ready = '1';
}

main().catch(e => { $('#err').textContent = '組み立てに失敗しました: ' + (e?.message ?? e); console.error(e); });
