// 节奏：每个镜头里的“变化”按拍点排（beatmap.js），相邻变化至少隔一拍；镜头切点都在原速拍点上。
export const UNIT = 60 / (112.79 * 0.85);   // 慢单位（场景里写时间用的单位）
export const BEAT = 60 / 112.79;            // 原速一拍 ≈ 0.532 s
export const GRID0 = 0.4266;                // 原曲第一拍
export const grid = n => GRID0 + n * BEAT;
import { MUSIC_DUR } from './music_meta.js';
import { BEATMAP } from './beatmap.js';
import { PAD } from './pad.js';
const R = UNIT / BEAT, Bu = BEAT / UNIT;
export const STEPB = 16;   // 行变换每步 4 小节
// [id, 场景里写的长度（慢单位）, 选项]：标题和章节卡 2 小节；三个应用各 2 小节
export const LIST = [
  ['hook', 11.5], ['title', 2, { beats: 8 }], ['homog', 11],
  ['elim', 6, { steps: 4, tail: 4 }], ['read', 34 + 6 * 0.85], ['line3d', 27],
  ['plane', 33 + 12.4 + 4.6],
  ['nonhom', 9.5], ['elim2', 0.85, { steps: 4, stepB: 8, tail: 8 }], ['read2', 28 + 8.3], ['shift3d', 13 + 3.1],
];
function mapU(id, k0) {
  const p = BEATMAP[id]?.p; if (!p || !p.length) return k0;
  for (let i = 1; i < p.length; i++) if (k0 <= p[i][0] + 1e-9) { const [e0, u0] = p[i - 1], [e1, u1] = p[i]; return u0 + (u1 - u0) * (k0 - e0) / (e1 - e0); }
  const [e, u] = p.at(-1); return k0 + (u - e);
}
export function shotBeats([id, units, o = {}]) {
  if (o.beats) return o.beats;
  return BEATMAP[id]?.beats ?? Math.round(units * R);
}
let n = -1;                                   // 开头从第 −1 拍算起（t=0 时已经进入第一拍前的一点点），这样开头的变化也都落在拍上
export const SHOTS = LIST.map((e, i) => {
  const o = e[2] || {};
  let beats, introB;
  if (o.steps) {                               // 行变换镜头：每一步都从重拍（小节第一拍）开始
    introB = Math.round(mapU(e[0], e[1]) * R) + (PAD[e[0]] || 0);
    while (((n + introB) % 4 + 4) % 4) introB++;
    beats = introB + o.steps * (o.stepB ?? STEPB) + (o.tail || 0);   // tail：最后整块上移接下一幕
  } else beats = shotBeats(e) + (PAD[e[0]] || 0);
  const t0 = grid(n); n += beats;
  return { id: e[0], units: e[1], beats, introB, stepB: o.stepB ?? STEPB, tailB: o.tail || 0, n0: n - beats, t0, t1: grid(n) };
});
SHOTS.at(-1).t1 = Math.max(SHOTS.at(-1).t1, MUSIC_DUR);
export const CONTENT_END = grid(n);
export const DUR = SHOTS.at(-1).t1;
export const HOLDS = [[CONTENT_END, DUR]]; export const DROPS = []; export const CUES = [];
export const b = k => k * UNIT;
