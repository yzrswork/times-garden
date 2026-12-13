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

// 観察の行（データから決まる）。region: eye（目）/ body（体）/ around（まわり）
function notesOf(ctx) {
  const { hero, world, civ, W } = ctx;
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

  // 反応: 触った時刻と場所と種類
  let tap = null;
  const t0 = performance.now();
  const now = () => (performance.now() - t0) / 1000;
  const shellK = hero.look?.cover === 'shell' ? 1.5 : 1;
  const wing = hero.look?.limb === 'wing';
  // 慣れ: 体に触れた回数を、触れない時間で減らしながら数える（40秒で約1/e）。身のすくめ方は回数とともに弱まる
  let habitN = 0, habitT = 0;
  const habitK = () => Math.exp(-Math.max(0, habitN - 1) * 0.45);

  function react(t) {
    if (!tap) return null;
    const dt = t - tap.t;
    if (dt > 3) { tap = null; return null; }
    const toward = tap.dir;   // 顔から触った場所への向き（-1〜1）
    const lookMix = Math.min(1, dt / 0.08) * (1 - ease(Math.max(0, (dt - 1.6) / 0.8)));
    const idle = [Math.sin(t * 0.37) * 0.8, Math.sin(t * 0.53) * 0.5];
    const look = [idle[0] + (toward[0] - idle[0]) * lookMix, idle[1] + (toward[1] - idle[1]) * lookMix];
    if (tap.region === 'eye') {
      // 目: 触った方を見返し、2回まばたきして、少しはねる
      const b = (c) => Math.max(0, 1 - Math.abs(dt - c) / 0.07);
      return { look, blink: Math.max(b(0.32), b(0.55), blinkAt(t, hero.id)), pop: spring(dt - 0.05, 0.035, 12, 4.5) * (dt > 0.05 ? 1 : 0) };
    }
    if (tap.region === 'body') {
      // 体: 身をすくめ（縮んでばねで戻る）、縁が光り、小さく震える
      const h = tap.habit ?? 1;   // 慣れるほど弱く（1 → 0 へ）
      return { look, pop: spring(dt, -0.075 * shellK * h, 15, 5.5 / shellK), rim: decay(dt, 0.35 + 0.65 * h, 3.2), shift: [Math.sin(dt * 55) * decay(dt, 2.2 * h, 7), 0], blink: dt < 0.25 * h ? 0.85 : undefined,
        limbs: { curl: Math.min(1, dt / 0.08) * decay(dt, h, 1.8), flap: wing ? decay(dt, 0.8 * h, 2.6) : 0, ft: dt } };   // 触手は縮み、翼は驚いてはためく
    }
    // まわり: そちらを見て、少しだけ寄っていく（好奇心）。崖の火なら火がぱっと明るくなり、主役はそちらを長く見る
    const lean = Math.sin(Math.min(1, dt / 1.4) * Math.PI) * 9;
    const fire = tap.spot === 'fire' ? Math.min(1, dt / 0.06) * decay(dt, 1, 1.1) : 0;
    return { look, shift: [toward[0] * lean, toward[1] * lean * 0.5], pop: spring(dt - 0.1, 0.015, 9, 3) * (dt > 0.1 ? 1 : 0), fire,
      limbs: wing ? { flap: Math.sin(Math.min(1, dt / 1.2) * Math.PI) * 0.7, ft: dt } : null };   // 翼のある系統は、そちらへ寄るときに羽ばたく
  }

  function regionAt(x, y) {
    const m = r.map;
    if (!m) return { region: 'around', dir: [0, 0] };
    const fx = x - m.faceP[0], fy = y - m.faceP[1];
    const dir = [Math.max(-1, Math.min(1, fx / 90)), Math.max(-1, Math.min(1, fy / 90))];
    const eyeR = Math.max(34, m.R * 0.2);
    if ((hero.look?.eyeN ?? 0) > 0 && Math.hypot(fx, fy) < eyeR) return { region: 'eye', dir };
    const cx = x - m.coreP[0], cy = y - m.coreP[1];
    if (Math.hypot(cx, cy) < m.coreR * 0.95) return { region: 'body', dir };
    // まわり: 窓の座標 u（中心 0、半径 1、下が正）で、崖の火、地面、空に分ける（試作10 の shaders.mjs の位置と同じ）
    const u = [(x - m.lens[0]) / m.R, (y - m.lens[1]) / m.R];
    const fire = ctx.scene.fire && hero.place === '陸' && Math.hypot(u[0] + 0.8, u[1] - 0.08) < 0.16;
    const spot = fire ? 'fire' : u[1] > 0.33 ? 'ground' : u[1] < -0.12 ? 'sky' : 'any';
    return { region: 'around', dir, spot };
  }

  const REG_JA = { eye: '目', body: '体', around: 'まわり' };
  const SPOT_JA = { sky: '空', ground: '地面', fire: '崖の火' };
  function record(region, spot = 'any') {
    // まわりは、触れた場所（空、地面、崖の火）の行を先に。無ければ、どこでもよい行
    // 慣れの行（spot 'repeat'）は、体に続けて4回触れたときだけ。そのときは、ほかの行より先に記録する
    const open = x => x.region === region && !st.seen.has(x.key) && (x.spot !== 'repeat' || (region === 'body' && habitN >= 4));
    const n = region === 'around'
      ? notes.find(x => open(x) && x.spot === spot) ?? notes.find(x => open(x) && x.spot === 'any')
      : notes.find(x => open(x) && x.spot === 'repeat') ?? notes.find(open);
    const k = toast.querySelector('.k'), p = toast.querySelector('p');
    k.textContent = ''; p.textContent = '';
    if (n) {
      st.seen.add(n.key); st.save(st.seen);
      k.append(Object.assign(document.createElement('span'), { className: 'new', textContent: '記録' }),
        Object.assign(document.createElement('b'), { textContent: `${shown()}/${total}` }), `観察ノート・${REG_JA[region]}`);
      p.textContent = n.text;
      if (n.earth) p.append(Object.assign(document.createElement('span'), { className: 'earth', textContent: '地球では: ' + n.earth }));
      count.textContent = `${shown()}/${total}`;
      count.classList.remove('bump'); void count.offsetWidth; count.classList.add('bump');
    } else {
      const left = notes.filter(x => !st.seen.has(x.key));
      const where = region === 'around' && SPOT_JA[spot] ? SPOT_JA[spot] : REG_JA[region];
      // 次に触れる場所の手がかり: まだ行の残っている場所を1つだけ挙げる
      const nx = left.find(n => n.spot !== 'repeat') ?? left[0];
      const hint = !nx ? '' : nx.spot === 'repeat' ? '体に続けて何度も触れる' : nx.region === 'around' && SPOT_JA[nx.spot] ? SPOT_JA[nx.spot] : REG_JA[nx.region];
      k.append(`観察ノート・${where}`);
      p.textContent = left.length
        ? `${where}のことは、いまはこれ以上分からない。まだ記録していないことが${left.length}つある（たとえば${hint}）`
        : 'いま見えることは、すべて記録した。号が進むと、また新しいことが見えてくる';
    }
    toast.classList.remove('show'); void toast.offsetWidth; toast.classList.add('show');
    if (sheet.classList.contains('open')) fillSheet();
  }

  function onTap(e) {
    const x = e.clientX, y = e.clientY;
    const { region, dir, spot } = regionAt(x, y);
    const t = now();
    if (region === 'body') { habitN = habitN * Math.exp(-(t - habitT) / 40) + 1; habitT = t; }
    tap = { t, region, dir, spot, habit: region === 'body' ? habitK() : 1 };
    const rp = Object.assign(document.createElement('i'), { className: 'ripple' });
    const lb = lens.getBoundingClientRect();
    rp.style.left = `${x - lb.left}px`; rp.style.top = `${y - lb.top}px`;
    lens.append(rp); setTimeout(() => rp.remove(), 800);
    $('#hint').classList.add('gone');
    record(region, spot);
  }
  lens.addEventListener('pointerdown', onTap);

  function fillSheet() {
    const ol = sheet.querySelector('ol'); ol.textContent = '';
    sheet.querySelector('.sub').textContent = `${hero.traits[0]}の系統（図鑑 No.${hero.id}）・記録 ${shown()}/${total}。触れた場所で、記録されることが変わる`;
    // 場所ごとにまとめる。記録した行を並べ、まだの行は「あと N つ」の1行にまとめる（同じ空行を並べない）
    const row = (tag, cls, fill) => {
      const li = document.createElement('li'); if (cls) li.className = cls;
      li.append(Object.assign(document.createElement('span'), { className: 'r', textContent: tag }));
      const body = document.createElement('span'); fill(body); li.append(body); ol.append(li);
    };
    for (const reg of ['eye', 'body', 'around']) {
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
        row(REG_JA[reg], 'locked', body => { body.textContent = `あと${rest.length}つ（${reg === 'around' && spots.length ? spots.join('、') + 'など、' : ''}${REG_JA[reg]}に触れると分かる${again}）`; });
      }
    }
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
      onTap({ clientX: pt[0], clientY: pt[1] });
    }
  }
  if (q.has('notes')) { fillSheet(); sheet.classList.add('open'); }

  const openAt = 0.15, openDur = 1.1;
  let prev = performance.now();
  const loop = nowMs => {
    const t = (nowMs - t0) / 1000;
    r.frame(t, ease(Math.max(0, (t - openAt) / openDur)), react(t));
    r.adapt(nowMs - prev); prev = nowMs;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__tg = { get map() { return r.map; } };   // 撮影用: 顔と体の画面上の位置
  document.body.dataset.ready = '1';
}

main().catch(e => { $('#err').textContent = '組み立てに失敗しました: ' + (e?.message ?? e); console.error(e); });
