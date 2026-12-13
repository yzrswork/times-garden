// record.mjs で撮った動画に、窓が開いたあと（1.5秒以降）窓の中がほぼ真っ黒になるコマが無いかを数える（回帰の確認）。
//   node prototypes/observe-loop/blackframes.mjs 動画.webm [...]
// 2026-12-13: 描画の解像度を自動で下げるとき、描いたあとに canvas を作り直していたため、そのコマだけ窓が真っ黒になっていた。
//   直す前は 2388 と 2820 の動画でそれぞれ3コマ（2.3秒と4.3秒の前後）、直した後は0コマ。ffmpeg が要る。
import { spawnSync } from 'node:child_process';

const W = 390, H = 844, FPS = 25;
let bad = 0;
for (const path of process.argv.slice(2)) {
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-vf', `fps=${FPS},scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) { console.error(`${path}: ffmpeg が失敗した`); process.exitCode = 2; continue; }
  const buf = r.stdout, n = Math.floor(buf.length / (W * H)), black = [];
  for (let i = Math.ceil(1.5 * FPS); i < n; i++) {
    let s = 0, c = 0;
    for (let y = 250; y < 400; y += 3) for (let x = 120; x < 270; x += 3) { s += buf[i * W * H + y * W + x]; c++; }   // 窓の中央付近（主役のあたり）
    if (s / c < 12) black.push((i / FPS).toFixed(2));
  }
  bad += black.length;
  console.log(`${path}: コマ ${n}、窓が真っ黒 ${black.length}${black.length ? '（' + black.slice(0, 8).join('、') + ' 秒）' : ''}`);
}
if (bad) process.exitCode = 1;
