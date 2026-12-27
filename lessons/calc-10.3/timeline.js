// 节奏：每个镜头里的“变化”按拍点排（beatmap.js），相邻变化至少隔一拍；镜头切点都在原速拍点上。
export const UNIT = 60 / (112.79 * 0.85);   // 慢单位（场景里写时间用的单位）
export const BEAT = 60 / 132;               // 微积分配乐一拍 ≈ 0.4545 s
export const GRID0 = -0.3485;               // 第 0 拍（重拍）；音频从第 0.77 拍开始
export const grid = n => GRID0 + n * BEAT;
import { MUSIC_DUR } from './music_meta.js';
import { BEATMAP } from './beatmap.js';
import { PAD } from './pad.js';
import { LIST } from './list.js';
export { LIST };
const R = UNIT / BEAT;
export const STEPB = 16;
function mapU(id, k0) {
  const p = BEATMAP[id]?.p; if (!p || !p.length) return k0;
  for (let i = 1; i < p.length; i++) if (k0 <= p[i][0] + 1e-9) { const [e0, u0] = p[i - 1], [e1, u1] = p[i]; return u0 + (u1 - u0) * (k0 - e0) / (e1 - e0); }
  const [e, u] = p.at(-1); return k0 + (u - e);
}
export function shotBeats([id, units, o = {}]) {
  if (o.beats) return o.beats;
  return BEATMAP[id]?.beats ?? Math.round(units * R);
}
// 没有应用时：配乐从原曲第 0 拍开始，结尾要落在原曲第 312 拍（尾声），往回跳的距离是 32 拍的倍数。
// 差的几个小节，轮流加在 PADEND 里那几个“解完停一下”的镜头末尾。
import { PADEND } from './pad.js';
const HASAPP = LIST.some(e => e[0] === 'app1');
function build(extra) {
  let n = 1; const out = [];
  LIST.forEach((e, i) => {
    const o = e[2] || {};
    let beats, introB, stepBs;
    if (o.steps) {
      introB = Math.round(mapU(e[0], e[1]) * R) + (PAD[e[0]] || 0);
      while (((n + introB) % 4 + 4) % 4) introB++;
      stepBs = o.stepBs || Array(o.steps).fill(o.stepB ?? STEPB);
      beats = introB + stepBs.reduce((a, b) => a + b, 0) + (o.tailB || 0);
    } else beats = shotBeats(e) + (PAD[e[0]] || 0);
    const nx = LIST[i + 1];
    if ((nx && nx[0] === 'app1') || (!nx && !HASAPP)) { const end = n + beats; beats += ((0 - end) % 4 + 4) % 4; }
    if (nx && nx[2] && nx[2].at != null) beats = Math.max(beats, nx[2].at - n);   // 下一个镜头要落在原曲某一拍（如副歌第一拍）
    beats += extra[e[0]] || 0;
    const t0 = grid(n); n += beats;
    out.push({ id: e[0], units: e[1], beats, introB, stepBs, stepB: o.stepB ?? STEPB, n0: n - beats, t0, t1: grid(n) });
  });
  return { out, n };
}
let { out: SH, n } = build({});
// 配乐计划：原曲 352 拍（8 主歌 72 安静 104 高潮 176 安静 208 主歌 272 很安静 304 高潮 352 完）。
// 不够长：第 272 拍接回第 72 拍（两处几乎一样），一圈 200 拍；太长：主歌里跳过 32 拍（40→72、240→272）。
export function musicPlan(N) {
  for (let q = 0; q < 6; q++) { const over = 352 + 200 * q - N; if (over >= 0 && over % 32 === 0 && over / 32 <= 2 + q) return { q, skip: over / 32 }; }
  return null;
}
{
  let need = 0; while (!musicPlan(n + need)) need += 4;
  const extra = {}; let i = 0;
  while (need > 0) { const id = PADEND[i++ % PADEND.length]; extra[id] = (extra[id] || 0) + 4; need -= 4; }
  ({ out: SH, n } = build(extra));
}
export const PLAN = musicPlan(n);
export const SHOTS = SH;
SHOTS.at(-1).t1 = Math.max(SHOTS.at(-1).t1, MUSIC_DUR);
export const CONTENT_END = grid(n);
export const DUR = SHOTS.at(-1).t1;
export const HOLDS = [[CONTENT_END, DUR]]; export const DROPS = []; export const CUES = [];
export const b = k => k * UNIT;
