import { DUR, SHOTS, UNIT, BEAT, CONTENT_END } from './timeline.js';
import { BEATMAP } from './beatmap.js';
import { seg, lerp, clamp, ease, glide, stageSize, setupCanvas, camera3d, loadFonts } from './motion.js';
import katex from '../_shared/katex/katex.mjs';

const { W, H } = stageSize();
const S = W / 1920;
document.getElementById('wrap').style.transform = `scale(${S})`;
function mkCtx(id) {
  const cv = document.getElementById(id), c = setupCanvas(cv, 1920, 1080), dpr = (window.devicePixelRatio || 1) * S;
  cv.width = 1920 * dpr; cv.height = 1080 * dpr; c.setTransform(dpr, 0, 0, dpr, 0, 0); return c;
}
// 两层：底层（画布 c + 文字 dom）放讲解内容；顶层（画布 c2 + 文字 dom2）放弹出的框和框里的字，
// 所以弹框一定盖住底层的公式和符号。
const ctx1 = mkCtx('c'), ctx2 = mkCtx('c2');
// 背景层（纸面 + 标准大框）和外框层单独画：换幕时只有内容飞走，背景和外框不动
const ctxBg = mkCtx('cbg'), ctxFr = mkCtx('cfr');
let PANELA = 1, TRANS = { f: 0, nb: null };
let ctx = ctx1, LAYER = 1;
function onCtx(c, fn) { const pc = ctx; ctx = c; try { fn(); } finally { ctx = pc; } }
function top(fn) { const pc = ctx, pl = LAYER; ctx = ctx2; LAYER = 2; try { fn(); } finally { ctx = pc; LAYER = pl; } }

const shot = id => SHOTS.find(s => s.id === id);
// ── 卡点：镜头里每个“变化”的时刻 k0（慢单位）都映射到拍点上，相邻两个变化至少隔一拍。
//    映射表 beatmap.js 由 tools/beatmap.mjs 扫一遍全片生成（?rec=1 时只记录、不映射）。
const B = BEAT / UNIT;                       // 一拍 = 0.85 个慢单位
const REC = new URLSearchParams(location.search).get('rec') === '1';
let CURSHOT = null; const RECSET = {}, RECSUB = {};
function Q(k0) {
  if (REC) { if (!QUIET) (RECSET[CURSHOT] ||= new Set()).add(+k0.toFixed(3)); return k0; }
  const p = BEATMAP[CURSHOT]?.p; if (!p || !p.length) return k0;
  if (k0 <= p[0][0]) return k0 + (p[0][1] - p[0][0]);
  for (let i = 1; i < p.length; i++) if (k0 <= p[i][0] + 1e-9) { const [e0, u0] = p[i - 1], [e1, u1] = p[i]; return u0 + (u1 - u0) * (k0 - e0) / (e1 - e0); }
  const [e, u] = p.at(-1); return k0 + (u - e);
}
window.__rec = () => Object.fromEntries(Object.entries(RECSET).map(([k, v]) => [k, [...v].sort((a, b) => a - b)]));
window.__recSub = () => RECSUB;
// ── 二次元彩色漫画 · 配色参考“轻链”的色调（宝蓝偏紫、冰蓝、银白、灰蓝、金色点缀；只借颜色）
const C = {
  paper: '#ECF0F7', panel: '#FBFCFF', ink: '#1B2A78', ink2: '#56679C', tone: '#3D5AC2', mid: '#4A68CF', midL: '#C9D6F3', line: '#8EA3E0', trim: '#C9A24E',
  cyan: '#7CC6EE', gold: '#E8C468', violet: '#A58BEA', orange: '#2575C4', red: '#A58BEA', green: '#4CC2A4',
  cyanD: '#2575C4', goldD: '#9C7618', greenD: '#1F8E73', orangeD: '#2575C4', violetD: '#6F4BC8', redD: '#6F4BC8',
};
// ── DOM 文字：每帧按 key 复用节点
const doms = { 1: document.getElementById('dom'), 2: document.getElementById('dom2') };
const nodes = new Map(); let used = new Set();
const texCache = new Map();
const tex = (s, display = false) => { const k = s + display; if (!texCache.has(k)) texCache.set(k, katex.renderToString(s, { throwOnError: false, displayMode: display, trust: true, strict: false })); return texCache.get(k); };
/** 放一段文字/公式。$...$ 按 KaTeX 排。k + o：以 o 为中心整体缩放（弹框出现时字跟着框一起缩放） */
function put(key, html, { x, y, size = 44, color = C.ink, weight = 500, a = 1, anchor = 'l', dy = 0, extra = '', layer, k, o, rot = 0 } = {}) {
  if (!(a > 0.001)) return null;
  const lay = layer ?? LAYER;
  used.add(key);
  let n = nodes.get(key);
  const content = html.replace(/\$([^$]+)\$/g, (_, m) => tex(m));
  if (!n) { n = document.createElement('div'); n.className = 't'; nodes.set(key, n); n._c = null; }
  if (n._lay !== lay) { doms[lay].appendChild(n); n._lay = lay; }
  if (n._c !== content) { n.innerHTML = content; n._c = content; }
  if (k !== undefined && o) { x = o[0] + (x - o[0]) * k; y = o[1] + (y - o[1]) * k; }
  const tx = anchor === 'c' ? '-50%' : anchor === 'r' ? '-100%' : '0';
  let tr = `translate(${tx},${-50 + dy}%)`;
  if (rot) tr += ` rotate(${rot}deg)`;
  if (k !== undefined) tr += ` scale(${k})`;
  n._x = x; n._y = y; n._anc = anchor;
  n.style.cssText = `left:${x}px;top:${y}px;font-size:${size}px;color:${color};font-weight:${weight};opacity:${a};transform:${tr};display:block;${extra}`;
  return n;
}
// ── 代入：公式里用 \htmlClass{类名}{...} 标出“格子”，可以查到它在画面上的位置
const wrapEl = document.getElementById('wrap');
function toStage(r) { const w = wrapEl.getBoundingClientRect(), sc = w.width / 1920; return [(r.left + r.width / 2 - w.left) / sc, (r.top + r.height / 2 - w.top) / sc]; }
function slots(key, cls) { const n = nodes.get(key); if (!n || !used.has(key)) return []; return [...n.getElementsByClassName('s-' + cls)].map(el => { const r = el.getBoundingClientRect(), [x, y] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920; return { el, x, y, w: r.width / sc, h: r.height / sc }; }); }
function ctr(key, dx = 0) { const n = nodes.get(key); if (!n || !used.has(key)) return null; const [x, y] = toStage(n.getBoundingClientRect()); const r = [x + dx, y]; r.node = true; return r; }   // node：这是整个节点的中心（land 起飞时按节点对齐）
const hide = key => { const n = nodes.get(key); if (n) n.style.display = 'none'; used.delete(key); };
const sizeOf = n => n ? [n.offsetWidth, n.offsetHeight] : [0, 0];
// ── 音效提示：每帧记录“正在出现”的事件，扫一遍就能得到每个音效的起点
let CUENOW = new Map();
let QUIET = false;   // true 时：不发音效、不记卡点事件（用来画上一页留下的静态内容）
function cue(key, kind, on = true) { if (on && !QUIET) CUENOW.set(key, kind); }
window.__cues = () => [...CUENOW.entries()];
// ── 自查用：登记每个框的几何形状（文字不能压到框线）
let BOXES = [];
function reg(b) { if (window.__CHECK) BOXES.push({ layer: LAYER, ...b }); }
window.__boxes = () => BOXES;

const LB = `-webkit-text-stroke:7px ${C.paper};paint-order:stroke fill;`;
/** 漫画拟声字 / 手写大字：彩色填充 + 粗描边，可旋转；出现时配音效 kind */
function sfx(key, text, x, y, size, fill, rot, a = 1, kind = 'pop', extra = '') {
  if (a > 0.02 && kind) cue(key, kind);
  put(key, text, { x, y, size, weight: 900, color: fill, a, anchor: 'c', rot,
    extra: `-webkit-text-stroke:${Math.round(size / 11)}px ${C.ink};paint-order:stroke fill;letter-spacing:2px;${extra}` });
}
function endFrame() { for (const [k, n] of nodes) if (!used.has(k)) n.style.display = 'none'; used = new Set(); }

const reveal = (t, t0, d = 0.9) => ease.inOutCubic(seg(t, t0, t0 + d));
const fadeIn = (t, t0, d = 0.5) => ease.outCubic(seg(t, t0, t0 + d));

// ── 漫画基础画法（全部只由参数决定，无随机）
const hsh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
function tone(f, alpha = 1, step = 14, rect = [0, 0, 1920, 1080], colr = C.tone) {
  ctx.save(); ctx.fillStyle = colr; ctx.globalAlpha = alpha;
  const [x0, y0, w, h] = rect;
  for (let y = y0 + step / 2; y < y0 + h; y += step) {
    const odd = Math.round((y - y0) / step) % 2;
    for (let x = x0 + step / 2 + odd * step / 2; x < x0 + w; x += step) {
      const r = f(x, y) * step * 0.42;
      if (r > 0.35) { ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill(); }
    }
  }
  ctx.restore();
}
/** 纸面：灰蓝白底，两个角落一层中蓝网点 */
function bgManga() {
  onCtx(ctxBg, () => {
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
    tone((x, y) => clamp(1 - Math.hypot(x - 1920, y - 1080) / 760, 0, 1), 0.22, 16);
    tone((x, y) => clamp(1 - Math.hypot(x, y) / 520, 0, 1), 0.16, 16);
  });
}
/** 漫画格：银白底 + 深宝蓝粗框 + 金色细内线 */
function panel(x, y, w, h, a = 1, fill = C.panel) {
  if (x === 70 && y === 210 && w === 1780 && h === 700) {     // 标准大框画在背景层，换幕时不动
    const pa = PANELA; return onCtx(ctxBg, () => { ctx.save(); ctx.globalAlpha = pa; ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); ctx.strokeStyle = C.line; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h); ctx.restore(); reg({ kind: 'rect', x, y, w, h, inset: 5, outset: 3 }); });
  }
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = C.line; ctx.lineWidth = 3; ctx.lineJoin = 'miter'; ctx.strokeRect(x, y, w, h);
  ctx.restore();
  reg({ kind: 'rect', x, y, w, h, inset: 5, outset: 3 });
}
/** 旁白框：白底 + 框线 + 错位的中蓝投影 + 金色细内线 */
function caption(x, y, w, h, a = 1) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = C.mid; ctx.fillRect(x + 10, y + 10, w, h);
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = C.trim; ctx.lineWidth = 2; ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
  ctx.restore();
  reg({ kind: 'rect', x, y, w: w + 10, h: h + 10, inset: 11, outset: 4 });
}
/** 椭圆对话框（实心白底），tail = 尾巴尖的位置，k = 弹出缩放 */
function bubble(x, y, w, h, tail, a = 1, k = 1) {
  ctx.save(); ctx.globalAlpha = a;
  const cx = x + w / 2, cy = y + h / 2;
  ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-cx, -cy);
  const path = () => {
    ctx.beginPath(); ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, 6.283);
    if (tail) {
      const ang = Math.atan2(tail[1] - cy, tail[0] - cx), d = 0.16;
      const p1 = [cx + Math.cos(ang - d) * w / 2 * 0.92, cy + Math.sin(ang - d) * h / 2 * 0.92];
      const p2 = [cx + Math.cos(ang + d) * w / 2 * 0.92, cy + Math.sin(ang + d) * h / 2 * 0.92];
      ctx.moveTo(p1[0], p1[1]); ctx.quadraticCurveTo((p1[0] + tail[0]) / 2, (p1[1] + tail[1]) / 2 - 6, tail[0], tail[1]);
      ctx.quadraticCurveTo((p2[0] + tail[0]) / 2, (p2[1] + tail[1]) / 2 + 6, p2[0], p2[1]);
    }
  };
  ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.lineJoin = 'round'; path(); ctx.stroke();
  ctx.fillStyle = '#FFFFFF'; path(); ctx.fill();
  ctx.restore();
  reg({ kind: 'ell', cx, cy, rx: w / 2 * k, ry: h / 2 * k, inset: 7 * k, outset: 7 * k, tail: tail && [cx + (tail[0] - cx) * k, cy + (tail[1] - cy) * k] });
}
/** 爆炸对话框（实心白底） */
function shout(x, y, w, h, a = 1, k = 1) {
  ctx.save(); ctx.globalAlpha = a;
  const cx = x + w / 2, cy = y + h / 2; ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-cx, -cy);
  const n = 30; ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const th = i / n * 6.283, r = i % 2 ? 1.12 : 0.9 + hsh(i) * 0.06;
    const px = cx + Math.cos(th) * w / 2 * r, py = cy + Math.sin(th) * h / 2 * r * 1.05;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath(); ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 7; ctx.lineJoin = 'round'; ctx.fill(); ctx.stroke();
  ctx.restore();
  reg({ kind: 'ell', cx, cy, rx: w / 2 * 0.88 * k, ry: h / 2 * 0.9 * k, inset: 4, outset: 0, shout: true });
}
/** 弹出的框 + 框里的字（都在顶层）。框按文字大小自动定尺寸，出现时字和框一起缩放。
 *  lines: [{ h, size, w, c, a }]；shape: 'bubble' | 'shout' | 'cap' */
function popBox(key, shape, lines, cx, cy, k, o = {}) {
  if (!(k > 0)) return null;
  let res = null;
  top(() => {
    const gap = o.gap ?? 8;
    const ms = lines.map((L, i) => sizeOf(put(key + i, L.h, { x: cx, y: cy, size: L.size ?? 46, weight: L.w ?? 900, color: L.c ?? C.ink, anchor: 'c' })));
    const Wt = Math.max(...ms.map(m => m[0])), Ht = ms.reduce((s, m) => s + m[1], 0) + gap * (lines.length - 1);
    let yy = cy - Ht / 2;
    const ys = ms.map(m => { const y = yy + m[1] / 2; yy += m[1] + gap; return y; });
    let rx, ry;
    if (shape === 'bubble') { rx = Wt / 2 * 1.414 + 34; ry = Ht / 2 * 1.414 + 24; }
    else if (shape === 'shout') { rx = (Wt / 2 * 1.414 + 20) / 0.88; ry = (Ht / 2 * 1.414 + 16) / 0.9; }
    else { rx = Wt / 2 + 52; ry = Ht / 2 + 24; }
    rx = Math.max(rx, o.minRx || 0); ry = Math.max(ry, o.minRy || 0);
    if (o.overlay) { ctx.save(); ctx.globalAlpha = o.overlay; ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080); ctx.restore(); if (o.overlay > 0.5) reg({ kind: 'overlay' }); }
    if (shape === 'bubble') bubble(cx - rx, cy - ry, 2 * rx, 2 * ry, o.tail, 1, k);
    else if (shape === 'shout') shout(cx - rx, cy - ry, 2 * rx, 2 * ry, 1, k);
    else {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(o.rot || 0); ctx.scale(k, k); ctx.translate(-cx, -cy);
      const BX = window.__CHECK; window.__CHECK = false; caption(cx - rx, cy - ry, 2 * rx, 2 * ry); window.__CHECK = BX; ctx.restore();
      reg({ kind: 'rect', x: cx - rx * k, y: cy - ry * k, w: 2 * rx * k + 10, h: 2 * ry * k + 10, inset: 11, outset: 4 });
    }
    lines.forEach((L, i) => {
      const a = L.a ?? 1;
      if (a > 0.001) put(key + i, L.h, { x: cx, y: ys[i], size: L.size ?? 46, weight: L.w ?? 900, color: L.c ?? C.ink, anchor: 'c', k, o: [cx, cy], a, rot: o.rot ? o.rot * 57.3 : 0, extra: L.extra || '' });
      else hide(key + i);
    });
    cue(key, o.sound ?? 'pop');
    res = { rx, ry };
  });
  return res;
}
/** 集中线：只在真正的高潮点用 */
function speedLines(cx, cy, a, r0 = 360, n = 110, seed = 0) {
  if (a <= 0.01) return;
  ctx.save(); ctx.fillStyle = C.ink; ctx.globalAlpha = a;
  for (let i = 0; i < n; i++) {
    const th = (i + hsh(i + seed) * 0.9) / n * 6.283, w = 0.003 + hsh(i + 7 + seed) * 0.011, r = r0 + hsh(i + 3 + seed) * 300, R = 1600;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(th) * r, cy + Math.sin(th) * r);
    ctx.lineTo(cx + Math.cos(th - w) * R, cy + Math.sin(th - w) * R); ctx.lineTo(cx + Math.cos(th + w) * R, cy + Math.sin(th + w) * R);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
/** 墨线：两端细、中间粗 */
function inkLine(p, q, w, col = C.ink, a = 1) {
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, N = 16;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = col; ctx.beginPath();
  const pts = [];
  for (let i = 0; i <= N; i++) { const u = i / N, ww = w * (0.35 + 0.65 * Math.sin(Math.PI * u)) / 2; pts.push([p[0] + dx * u, p[1] + dy * u, ww]); }
  pts.forEach(([x, y, ww], i) => i ? ctx.lineTo(x + nx * ww, y + ny * ww) : ctx.moveTo(x + nx * ww, y + ny * ww));
  for (let i = N; i >= 0; i--) { const [x, y, ww] = pts[i]; ctx.lineTo(x - nx * ww, y - ny * ww); }
  ctx.closePath(); ctx.fill(); ctx.restore();
}
/** 赛璐璐线条：粗描边 + 平涂 + 一道硬边高光 */
function celLine(p, q, w, fill, a = 1) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.lineCap = 'round';
  ctx.strokeStyle = C.ink; ctx.lineWidth = w + 8; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  ctx.strokeStyle = fill; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, ox = -dy / L * w * 0.22, oy = dx / L * w * 0.22;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(1.5, w * 0.18);
  ctx.beginPath(); ctx.moveTo(p[0] + dx * 0.08 - ox, p[1] + dy * 0.08 - oy); ctx.lineTo(q[0] - dx * 0.35 - ox, q[1] - dy * 0.35 - oy); ctx.stroke();
  ctx.restore();
}
/** 荧光笔：圆角色块，从左往右刷出来，精确盖住 [x0,x1]×[y0,y1] */
function hl(x0, y0, x1, y1, col, k = 1, a = 0.5) {
  if (k <= 0 || a <= 0) return;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = col; ctx.beginPath();
  ctx.roundRect(x0, y0, (x1 - x0) * k, y1 - y0, 10); ctx.fill(); ctx.restore();
}
/** 外框（画在顶层，盖住超出边距的一切） */
const FT = 92;   // 外框顶边（上面一条留给知识点小字）
function frame(fa = 1) {
  onCtx(ctxFr, () => {
    ctx.save(); ctx.globalAlpha = fa;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, FT); ctx.fillRect(0, 1052, 1920, 28); ctx.fillRect(0, 0, 28, 1080); ctx.fillRect(1892, 0, 28, 1080);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.strokeRect(28, FT, 1864, 1052 - FT);
    ctx.strokeStyle = C.trim; ctx.lineWidth = 2; ctx.strokeRect(38, FT + 10, 1844, 1032 - FT);
    ctx.restore();
  });
}

// ── 3D：数学坐标 (x1, x2, x3) → 世界 (x1, x3 向上, −x2)
const M = ([a, b, c]) => [a, c, -b];

const pr = (cam, P) => cam.project(M(P));
function axes3(cam, a, L = 4.2) {
  for (let i = -4; i <= 4; i++) {
    const s1 = pr(cam, [i, -4, 0]), e1 = pr(cam, [i, 4, 0]), s2 = pr(cam, [-4, i, 0]), e2 = pr(cam, [4, i, 0]);
    ctx.save(); ctx.globalAlpha = a * 0.2; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(e1[0], e1[1]); ctx.moveTo(s2[0], s2[1]); ctx.lineTo(e2[0], e2[1]); ctx.stroke(); ctx.restore();
  }
  [[[-L, 0, 0], [L, 0, 0]], [[0, -L, 0], [0, L, 0]], [[0, 0, -2.6], [0, 0, 3.2]]].forEach(([p, q]) => inkLine(pr(cam, p), pr(cam, q), 4.5, C.ink, a * 0.85));
  [['$x_1$', [L + 0.35, 0, 0]], ['$x_2$', [0, L + 0.35, 0]], ['$x_3$', [0, 0, 3.5]]].forEach(([s, P], i) => {
    const p = pr(cam, P); put('ax' + i, s, { x: p[0], y: p[1], size: 36, color: C.ink, a, anchor: 'c', extra: LB });
  });
}

// ════════════════════════════════════════════════════════════════
// 通用：按“慢单位”计时（k = 本镜头内第几个单位）
// 变化都从拍点开始，动作短而利落（顿挫感）
const A = (k, k0, d = 0.8) => { const s = Q(k0); return ease.outCubic(seg(k, s, s + Math.min(d, 0.4))); };
const RV = (k, k0, d = 1.6) => { const s = Q(k0); return ease.outQuart(seg(k, s, s + Math.min(d, 0.75))); };
const POP = (k, k0, d = 0.55) => { const s = Q(k0); const v = ease.outBack(seg(k, s, s + Math.min(d, 0.45))); return v > 0.001 ? v : 0; };
/** 到达式：动作在 k0 那一拍“落地” */
const ARR = (k, k0, d = 0.6) => { const s = Q(k0); return ease.outCubic(seg(k, s - d, s)); };
const OUT = (k, k0, d = 0.35) => { const s = Q(k0); return 1 - seg(k, s, s + d); };
/** 代入（v9：看不出是复制的）：
 *  · 复制品起飞那一帧和源头一模一样（同颜色、同字号、同位置），看起来像字自己飞起来；
 *  · 飞行中颜色、字号慢慢变成目标格子的样子（目标的颜色和字号直接从格子量），没有描边光圈；
 *  · 落地那一帧复制品的字形和目标字形完全重合，再交给目标显示，看不出“换字”。
 *  src：点或点列。ctr() 量出的点按节点中心对齐，其他点（slots 量的格子）按字形中心对齐。
 *  o.from：源头颜色（默认 = o.color 或目标颜色）；o.size：源头字号；o.arc：弧高；o.silent：不发音效。
 *  src 比格子多时，多出来的都飞向第一个格子（合并）。 */
function rgbOf(c) { if (c[0] === '#') { const v = parseInt(c.slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; } const m = c.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0]; }
const mixC = (a, b, t) => { const p = rgbOf(a), q = rgbOf(b); return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], t))).join(',')})`; };
function glyphColor(el) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.nodeValue.trim()) return getComputedStyle(n.parentElement).color; return getComputedStyle(el).color; }
const pxOf = el => parseFloat(getComputedStyle(el).fontSize);
/** 放一段公式，让里面类名为 cls 的部分的中心正好落在 (x, y)（先放一次量偏移，再放到位） */
function putAt(key, html, cls, opts) {
  let n = put(key, html, { ...opts, anchor: 'c' }); if (!n) return null;
  const el = n.getElementsByClassName('s-' + cls)[0]; if (!el) return n;
  const [gx, gy] = toStage(el.getBoundingClientRect());
  return put(key, html, { ...opts, anchor: 'c', x: 2 * opts.x - gx, y: 2 * opts.y - gy });
}
/** 代入飞行至少 FD 个慢单位（约 2 秒）；GAP 告诉 beatmap：k0 这个落点前/后要留多少时间 */
const FD = 3.3, SLOW = d => d >= 1.2 ? Math.max(d, FD) : d;
function GAP(k0, before = 0, after = 0) { if (!REC || QUIET) return; const m = ((window.__gap ||= {})[CURSHOT] ||= {}), e = +k0.toFixed(3), g = m[e] ||= [0, 0]; g[0] = Math.max(g[0], before); g[1] = Math.max(g[1], after); }
function land(k, key, cls, src, texes, k0, o = {}) {
  const T = slots(key, cls); if (!T.length) return;
  const S = (src && Array.isArray(src[0]) ? src : [src]).filter(Boolean);
  const d = SLOW(o.d ?? 1.7); GAP(k0, d);
  const u = S.length ? seg(k, Q(k0) - d, Q(k0)) : (src != null && k < Q(k0) ? 0 : 1);   // 源头还没出现：目标先藏着
  T.forEach(t => { t.el.style.visibility = u >= 1 ? 'visible' : 'hidden'; });
  if (!o.silent) cue(`${key}~${cls}`, 'tick', u >= 1 && k < Q(k0) + 0.3);
  if (!S.length || !(u > 0 && u < 1)) return;
  const e = ease.inOutCubic(u), n = Math.max(T.length, S.length), s0 = o.size ?? 46;
  const late = T.length === 1 && S.length > 1 && Array.isArray(o.fromTex) && o.fromTex.some(f => f !== texes);   // 几个数算成一个：各自保持原样靠拢，碰到一起才变成结果
  // 放一个飞行节点：先按当前字号放一次量出“节点中心 → 字形中心”的偏移，再按字形中心放到位
  const fly = (kk, tx, size, color, a, gx, gy) => {
    const html = '$' + hc('fly', tx) + '$', n1 = put(kk, html, { x: 0, y: 0, size, color, anchor: 'c', layer: 1 }); if (!n1) return null;
    const g = n1.getElementsByClassName('s-fly')[0], [fx, fy] = toStage(g.getBoundingClientRect()), [nx, ny] = toStage(n1.getBoundingClientRect());
    const off = [fx - nx, fy - ny];
    if (gx !== undefined) { if (a > 0.001) put(kk, html, { x: gx - off[0], y: gy - off[1], size, color, anchor: 'c', layer: 1, a }); else hide(kk); }
    return { off, g };
  };
  for (let i = 0; i < n; i++) {
    const t = T[i < T.length ? i : 0], p = S[i % S.length], tx = Array.isArray(texes) ? texes[i % texes.length] : texes;
    const ft = o.fromTex ? (Array.isArray(o.fromTex) ? o.fromTex[i % o.fromTex.length] : o.fromTex) : tx;   // 起飞时的样子（默认就是目标的字）
    const kk = `${key}~${cls}${i}`, CM = /color/, toC = CM.test(tx) ? getComputedStyle(t.el).color : glyphColor(t.el), fromC = CM.test(ft) ? toC : o.froms?.[i % S.length] ?? o.from ?? o.color ?? toC;   // 式子里自带颜色的部分按自己的颜色，其余用底色
    const m0 = fly(kk, tx, s0, fromC); if (!m0) continue;
    const R = pxOf(m0.g) / s0, sz = lerp(s0, pxOf(t.el) / R, e);            // 目标格子的真实字号
    const fm = ft !== tx ? fly(kk + 'f', ft, sz, fromC) : null;
    const srcOff = (fm || fly(kk, tx, sz, fromC)).off;
    const gsx = p.node ? p[0] + srcOff[0] : p[0], gsy = p.node ? p[1] + srcOff[1] : p[1];   // 起点字形中心
    const gx = lerp(gsx, t.x, e), gy = lerp(gsy, t.y, e) - (o.arc ?? 34) * Math.sin(Math.PI * e);
    const ma = i >= T.length ? 1 - seg(e, 0.55, 0.92) : 1;           // 合并：多出来的几份快到时淡掉，只留一份落地，不糊成一团
    // 起飞时是源头的字，飞到最高点附近很快换成目标的字（换的那一下很短，还带一点放大，不会半透明糊着）
    const mi = fm ? ease.outCubic(seg(e, 0.4, 0.55)) : 1, mo = fm ? 1 - seg(e, 0.35, 0.5) : 0;
    const col = mixC(fromC, toC, e);
    if (late && fm) {
      fly(kk + 'f', ft, sz, fromC, 1 - seg(e, 0.62, 0.88), gx, gy);
      if (i === 0) { const w = ease.outCubic(seg(e, 0.76, 0.98)); fly(kk, tx, sz * lerp(0.7, 1, w), toC, w, t.x, t.y); } else hide(kk);
      continue;
    }
    if (late) { fly(kk, tx, sz, fromC, 1 - seg(e, 0.62, 0.88), gx, gy); if (i === 0) { const w = ease.outCubic(seg(e, 0.76, 0.98)); fly(kk + 'r', tx, sz * lerp(0.7, 1, w), toC, w, t.x, t.y); } continue; }
    fly(kk, tx, fm ? sz * lerp(0.7, 1, mi) : sz, col, ma * mi, gx, gy);
    if (fm) fly(kk + 'f', ft, sz * lerp(1, 0.8, seg(e, 0.35, 0.5)), col, ma * mo, gx, gy);
  }
}
/** 先移过去、再原地合并：src 那一块（格子类名）整块平移到 dst 那一块的位置（TG 起），停一下，再在原地变成 dst（T 落地）。
 *  map: [[目标格子, 源格子|[源格子…], 目标tex, [起飞tex…], arc]…]；br / ops：dst 的第 i 个括号 / 运算符来自 src 的第几个（-1 = 淡入）。
 *  要在 dst 那一行 put 之后调用；括号滑着收窄，不闪。 */
function fold(k, o) {
  const dG = 3.2, { key, src, dst, size, TG, T, map } = o;
  GAP(TG, 0, dG + 0.4 + FD);
  const tg = Q(TG), t1 = Q(T), tm = Math.max(t1 - FD, tg + 0.1), ge = Math.min(tg + dG, tm), D = slots(...dst)[0], S = slots(...src)[0];
  if (S) S.el.style.opacity = '';
  if (!D || !S) { hide(key); return; }
  if (Math.abs(S.y - D.y) < 12 && k > tg && k < ge) { const w = (k - tg) / (ge - tg); S.el.style.opacity = 1 - 0.8 * ease.outCubic(seg(w, 0, 0.25)) * (1 - seg(w, 0.7, 1)); }   // 往右移时从原式上面经过：原式先变淡，不糊在一起
  if (window.__foldlog) window.__foldlog[CURSHOT + ' ' + key] = [tg, ge, tm, t1];
  const leaf = (el, sel, cl) => [...el.querySelectorAll(sel)].filter(x => { for (let p = x; p && p !== el; p = p.parentElement) if (cl.some(c => p.classList.contains('s-' + c))) return false; return true; });
  const BR = '.mopen,.mclose', OP = '.mbin,.mrel', dc = map.map(m => m[0]), sc = [...new Set(map.flatMap(m => m[1]))];
  const db = leaf(D.el, BR, dc), dop = leaf(D.el, OP, dc);
  [...db, ...dop].forEach(e => { e.style.position = e.style.left = e.style.top = e.style.opacity = ''; });
  D.el.style.visibility = k < tm ? 'hidden' : 'visible';
  if (k >= tg && k < t1) {
    const html = '$' + hc('reg', o.tex) + '$', at = (x, y) => put(key, html, { x, y, size, color: o.color ?? C.ink });
    at(600, 500); const r = slots(key, 'reg')[0], ox = r.x - r.w / 2 - 600, oy = r.y - 500, u = ease.inOutCubic(seg(k, tg, ge));
    at(lerp(S.x - S.w / 2, D.x - D.w / 2, u) - ox, lerp(S.y, D.y, u) - oy);
    cue(key + '-g', 'whoosh', k < tg + 0.3);
    const R = slots(key, 'reg')[0].el, sb = leaf(R, BR, sc), sop = leaf(R, OP, sc), on = k >= tm, v = seg(k, tm, t1), e = ease.inOutCubic(v);
    const bm = o.br || (sb.length === db.length ? db.map((_, i) => i) : db.map(() => -1)), om = o.ops || (sop.length === dop.length ? dop.map((_, i) => i) : dop.map(() => -1));
    if (o.br && o.br.length !== db.length || o.ops && o.ops.length !== dop.length) console.log('FOLD?', key, db.length, dop.length, sb.length, sop.length);
    [[sb, db, bm], [sop, dop, om]].forEach(([s, d, m]) => {
      if (on) d.forEach((el, i) => {
        if (m[i] < 0) { el.style.opacity = seg(v, 0.45, 0.8); return; }
        const p = toStage(s[m[i]].getBoundingClientRect()), q = toStage(el.getBoundingClientRect());
        el.style.position = 'relative'; el.style.left = (p[0] - q[0]) * (1 - e) + 'px'; el.style.top = (p[1] - q[1]) * (1 - e) + 'px';
      });
      s.forEach((el, i) => { el.style.opacity = !on ? '' : m.includes(i) ? 0 : 1 - seg(v, 0, 0.25); });
    });
    sc.forEach(c => slots(key, c).forEach(t => { t.el.style.opacity = on ? 0 : ''; }));
  } else hide(key);
  map.forEach(([c, s, tx, ft, arc], n) => land(k, dst[0], c, (Array.isArray(s) ? s : [s]).map(q => sp(key, q)), tx, T, { froms: (Array.isArray(s) ? s : [s]).map(q => { const z = slots(key, q)[0]; return z ? glyphColor(z.el) : undefined; }), d: FD, size, arc: arc ?? 0, fromTex: ft, silent: n > 0 }));
}
/** 容器（括号、等号、“x =”）跟着飞行一起淡入，不先空着等内容 */
function boxIn(key, cls, k, t0, t1) {
  const a = ease.inOutCubic(seg(k, t0, t1));
  slots(key, cls).forEach(t => { t.el.style.visibility = a > 0 ? 'visible' : 'hidden'; t.el.style.opacity = a; });
}
/** 知识点标注：右上角小牌子“知识点 1.3.x 标题”，出现一会儿就收起 */
function kpTag(k, k0, k1, no, name) {
  const a = A(k, k0, 0.3) * OUT(k, k1); if (a <= 0.001) return;
  const n = put('kp', `<span style="color:${C.ink2};font-weight:700">知识点</span>&nbsp;<span style="color:${C.orangeD}">${no}</span>&nbsp;${name}`, { x: 1836, y: 112, size: 30, weight: 900, color: C.ink, a, anchor: 'r' });
  const [w, h] = sizeOf(n), x0 = 1836 - w - 24, y0 = 112 - h / 2 - 10;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.line; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(x0, y0, w + 48, h + 20, 12); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x0, y: y0, w: w + 48, h: h + 20, inset: 4, outset: 3 });
  cue('kp' + no, 'pop', k < Q(k0) + 0.3);
}
/** 术语：浅蓝荧光笔 */
const TM = s => `<span style="color:${C.cyanD};background:linear-gradient(transparent 50%, #D2EAFB 50%);padding:0 4px;border-radius:3px">${s}</span>`;
const hc = (c, s) => `\\htmlClass{s-${c}}{${s}}`;   // 类名加 s- 前缀，免得和页面样式（.t 等）撞名
/** 字幕（以后的口播稿）：放在最底下，避开右下角水印 */
let SUBDARK = false;
function say(k, lines, raw = false) {
  if (REC && !QUIET && !raw) { const m = (RECSUB[CURSHOT] ||= {}); for (const [k0, txt] of lines) m[+k0.toFixed(3)] = txt.replace(/[\s，。：；？！、“”—（）]/g, '').length; }
  let cur = null;
  for (const [k0, txt] of lines) if (k >= (raw ? k0 : Q(k0)) - 1e-6) cur = txt;
  if (cur) put('sub', cur, { x: 880, y: 1004, size: 38, weight: 700, color: SUBDARK ? '#F3F6FF' : C.ink, anchor: 'c', layer: 2, extra: `-webkit-text-stroke:7px ${SUBDARK ? '#111214' : '#FFFFFF'};paint-order:stroke fill;` });
  window.__subNow = cur || '';
}
const typeOn = (k, k0, n) => (Q(k0), 1);   // Ethan 2026-12-10：文字整句直接出现，不再逐字
const clipX = r => `clip-path:inset(-40px ${100 - 100 * r}% -40px -40px);`;
const col = (c, s) => `\\textcolor{${c}}{${s}}`;
const P_ = s => col(C.goldD, s), V_ = s => col(C.cyanD, s), T_ = s => col(C.violetD, s);
const vec = a => `\\begin{bmatrix} ${a.join(' \\\\ ')} \\end{bmatrix}`;
const tri = s => 1 - Math.abs(2 * s - 1);
/** 本页标题旁白框（左上），宽度跟着字走 */
// KPN / EPNO 由每集的 src_ep.js 定义
function head(key, label, title, a = 1) {
  const m = new RegExp(EPNO.replace('.', '\\.') + '\\.(\\d)').exec(label || ''); if (!m) return;
  const [zh, en] = KPN[m[1]];
  put('kph', `<span style="color:${C.orangeD}">${EPNO}.${m[1]}</span>&nbsp;&nbsp;${zh}&nbsp;&nbsp;<span style="color:${C.ink2};font-weight:700;font-size:0.72em">${en}</span>`, { x: 40, y: 48, size: 40, weight: 900, color: C.ink, a, layer: 2 });
}
const BIG = () => panel(70, 210, 1780, 700);
/** 背景压暗 + 中间一个爆炸框喊出问题（都在顶层） */
function bigShout(key, k, k0, l1, l2 = '', sub2 = '') {
  const kq = POP(k, k0); if (!kq) return;
  const lines = [{ h: l1, size: 60 }];
  if (l2) lines.push({ h: l2, size: 54, a: A(k, k0 + 1.2, 0.4) });
  if (sub2) lines.push({ h: sub2, size: 32, w: 700, c: C.ink2, a: A(k, k0 + 1.6, 0.4) });
  popBox(key, 'shout', lines, 960, 520, kq, { overlay: 0.9 * A(k, k0, 0.4), sound: 'shout' });
}

// ── 方程组 / 增广矩阵：每个数、每一项都是单独的字，位置已知（计算动画、高亮都靠它）
const EQX = [[250, 'r'], [292, 'c'], [430, 'r'], [472, 'c'], [610, 'r'], [655, 'c'], [745, 'r']];   // 项 · 号 · 项 · 号 · 项 · = · 右边
function eqCells(c, r) {
  const out = ['', '', '', '', '', '=', String(r)]; let first = true;
  for (let i = 0; i < 3; i++) {
    const v = c[i]; if (v === 0) continue;
    const m = Math.abs(v), term = `${m === 1 ? '' : m}x_${i + 1}`;
    if (first) { out[2 * i] = (v < 0 ? '-' : '') + term; first = false; }
    else { out[2 * i - 1] = v < 0 ? '-' : '+'; out[2 * i] = term; }
  }
  if (first) out[4] = '0';
  return out;
}
function eqRow(key, cells, y, { size = 50, a = 1, color = C.ink, dx = 0, sc = 1 } = {}) {
  cells.forEach((s, i) => { if (s) put(key + i, '$' + s + '$', { x: dx + EQX[i][0] * sc, y, size, color, a, anchor: EQX[i][1] }); else hide(key + i); });
}
const MG3 = { x: [1100, 1240, 1380, 1560], bar: 1478, l: 1035, r: 1668 };
const MG2 = { x: [1130, 1290, 1470], bar: 1388, l: 1060, r: 1560 };
let MG = MG3;   // 每集/每幕按矩阵列数切换
const fmt = v => String(v);
const MXX = (j, v, size = 50) => MG.x[j] - (+v < 0 ? 0.39 * size : 0);   // 负数的数字对齐列中心，负号挤到左边
const sgn = v => v > 0 ? '+' + v : String(v);
function brackets(x0, x1, y0, y1, a = 1, barX = 0, kk = 1) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.lineCap = 'square';
  const h = (y1 - y0) * kk, m = (y0 + y1) / 2;
  ctx.beginPath(); ctx.moveTo(x0 + 18, m - h / 2); ctx.lineTo(x0, m - h / 2); ctx.lineTo(x0, m + h / 2); ctx.lineTo(x0 + 18, m + h / 2);
  ctx.moveTo(x1 - 18, m - h / 2); ctx.lineTo(x1, m - h / 2); ctx.lineTo(x1, m + h / 2); ctx.lineTo(x1 - 18, m + h / 2); ctx.stroke();
  if (barX) { ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(barX, m - h / 2 + 10); ctx.lineTo(barX, m + h / 2 - 10); ctx.stroke(); }
  ctx.restore();
  reg({ kind: 'seg', x0, y0, x1: x0, y1, w: 6 }); reg({ kind: 'seg', x0: x1, y0, x1, y1, w: 6 });
  if (barX) reg({ kind: 'seg', x0: barX, y0: y0 + 10, x1: barX, y1: y1 - 10, w: 4 });
}
function matrix(key, rows, ys, { size = 50, a = 1, color } = {}) {
  rows.forEach((r, i) => r.forEach((v, j) => put(`${key}${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v, size), y: ys[i], size, color: color ? color(i, j) : C.ink, a, anchor: 'c' })));
  brackets(MG.l, MG.r, ys[0] - 52, ys.at(-1) + 52, a, MG.bar);
}
/** 一次行变换的“脑内计算”：R_tgt ← R_tgt + m·R_src。每步 4 小节，从重拍开始（kk 是本步内的慢单位，T(b) = 第 b 拍）
 *  第1小节：源行高亮 → 四个数一起拎出来；第2小节：×m 小牌子一拍一列，那个数变成乘积；
 *  第3小节：从重拍开始，每拍一个数跑到目标行对应的数旁边“敲”一下，敲中的瞬间那个数变成结果；第4小节：结果。 */
const STY = 335, CHY = 262, STEPB = 16;
const SCH = fast => fast ? { lift: 1, mul: j => 2, moveChip: false, tgtIn: 3, srcOut: 4, tap: j => 4 + j, tgtOut: 8 }
                         : { lift: 2, mul: j => 4 + j, moveChip: true, tgtIn: 7, srcOut: 8, tap: j => 8 + j, tgtOut: 12 };
const tapB = (j, fast) => SCH(fast).tap(j);
function rowOp(key, kk, st, op, ys, fast = false) {
  const { src, tgt, m } = op, T = b => b * B, H = SCH(fast);
  const cur = st.map(r => r.slice());
  const prod = st[src].map(v => m * v);
  const hk = ease.outCubic(seg(kk, 0, T(0.4))) * (1 - seg(kk, T(H.srcOut), T(H.srcOut + 0.4)));
  hl(MG.x[0] - 48, ys[src] - 34, MG.x.at(-1) + 40, ys[src] + 34, C.midL, hk, 0.75);
  const tk = ease.outCubic(seg(kk, T(H.tgtIn), T(H.tgtIn + 0.4))) * (1 - seg(kk, T(H.tgtOut), T(H.tgtOut + 0.4)));
  hl(MG.x[0] - 48, ys[tgt] - 34, MG.x.at(-1) + 40, ys[tgt] + 34, C.cyan, tk, 0.28);
  const chipIn = ease.outBack(seg(kk, T(H.mul(0)) - T(0.3), T(H.mul(0)))), chipOut = 1 - seg(kk, T(H.srcOut), T(H.srcOut + 0.3));
  if (chipIn > 0.001 && chipOut > 0.01) {
    let cx = H.moveChip ? MG.x[0] : (MG.x[1] + MG.x[2]) / 2;
    if (H.moveChip) for (let c = 1; c < MG.x.length; c++) cx = lerp(cx, MG.x[c], ease.outCubic(seg(kk, T(4 + c) - T(0.3), T(4 + c))));
    const n = put(key + 'chip', (m < 0 ? `$\\times(${m})$` : `$\\times ${m}$`), { x: cx, y: CHY, size: 40, color: C.orangeD, anchor: 'c', a: chipOut, k: chipIn, o: [cx, CHY] });
    const [w] = sizeOf(n), pw = (w + 34) * chipIn, ph = 62 * chipIn;
    ctx.save(); ctx.globalAlpha = chipOut; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(cx - pw / 2, CHY - ph / 2, pw, ph, ph / 2); ctx.fill(); ctx.stroke(); ctx.restore();
    reg({ kind: 'rect', x: cx - pw / 2, y: CHY - ph / 2, w: pw, h: ph, inset: 4, outset: 3 });
  }
  for (let j = 0; j < MG.x.length; j++) {
    const X = MG.x[j], LJ = j === MG.x.length - 1, HX = X + (LJ ? 56 : 66), TX = X + (LJ ? 40 : 46);
    const lu = ease.outCubic(seg(kk, T(H.lift) - T(0.45), T(H.lift)));
    if (lu <= 0) continue;
    const mulB = H.mul(j), done = kk >= T(mulB);
    const lb = H.tap(j), fu = seg(kk, T(lb) - T(0.6), T(lb));
    let x, y;
    if (fu <= 0) { x = MXX(j, st[src][j]) + 66 * Math.sin(Math.PI * lu) * (src > 0 ? 1 : 0); y = lerp(ys[src], STY, lu); }
    else { const e = ease.inCubic(fu); x = lerp(X, TX, Math.min(1, e * 2.5)); y = lerp(STY, ys[tgt], e); }
    const after = seg(kk, T(lb), T(lb + 0.6));
    if (after > 0) x = lerp(TX, HX, ease.outCubic(Math.min(1, after * 3)));
    const pk = done ? POPb(kk, T(mulB)) : 1;
    put(`${key}cp${j}`, '$' + (done ? sgn(prod[j]) : fmt(st[src][j])) + '$', { x, y, size: done ? 42 : 50, color: done ? C.goldD : C.ink, anchor: 'c', a: 1 - after,
      k: done ? Math.max(pk, 0.01) : undefined, o: [x, y], extra: LB });
    cue(`${key}mul${j}`, 'tick', done && kk < T(mulB + 0.3) && (H.moveChip || j === 0));
    if (kk >= T(lb)) cur[tgt][j] = st[tgt][j] + prod[j];
    cue(`${key}tap${j}`, 'tap', kk >= T(lb) && kk < T(lb + 0.3));
    const fl = seg(kk, T(lb), T(lb + 0.7));
    if (fl > 0 && fl < 1) {
      ctx.save(); ctx.globalAlpha = 1 - fl; ctx.strokeStyle = C.gold; ctx.lineWidth = 6;
      for (let r = 0; r < 8; r++) { const th = r / 8 * 6.283, r0 = 36 + 10 * fl, r1 = 50 + 18 * fl; ctx.beginPath(); ctx.moveTo(X + Math.cos(th) * r0, ys[tgt] + Math.sin(th) * r0); ctx.lineTo(X + Math.cos(th) * r1, ys[tgt] + Math.sin(th) * r1); ctx.stroke(); }
      ctx.restore();
    }
  }
  return cur;
}
const POPb = (kk, s) => { const v = ease.outBack(seg(kk, s, s + 0.4)); return v > 0.001 ? v : 0; };
const OPS4 = [{ src: 0, tgt: 1, m: -2 }, { src: 0, tgt: 2, m: -1 }, { src: 1, tgt: 2, m: -1 }, { src: 1, tgt: 0, m: -3 }];
const aug = (Ea, Rb) => Ea.map((r, i) => [...r, Rb[i]]);

// ════════════════════════════════════════════════════════════════
// 3D 场景
function cam3(k, total, opt = {}) {
  const u = seg(k, 0, total);
  return camera3d({ W: 1920, H: 1080, pitch: opt.pitch ?? 0.38, yaw: lerp(opt.yaw0 ?? 0.08, opt.yaw1 ?? 0.3, u), dist: 24,
    focal: lerp(opt.f0 ?? 2500, opt.f1 ?? 2700, u), target: M(opt.target ?? [0.5, 0.5, 0]), cx: opt.cx ?? 1300, cy: opt.cy ?? 500 });
}
function originDot(cam, a = 1) { ctx.save(); ctx.globalAlpha = a; const o = pr(cam, [0, 0, 0]); ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(o[0], o[1], 8, 0, 6.283); ctx.fill(); ctx.restore(); }
function dotAt(p, fill, r = 11, a = 1) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], r + 4, 0, 6.283); ctx.fill(); ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 6.283); ctx.fill(); ctx.restore(); }
function dashed(p, q, colr, w = 4, a = 1) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.setLineDash([14, 10]); ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore(); }
function arrow(p, q, fill, w = 7, a = 1) {
  if (a <= 0.001) return;
  if (fill === C.ink) { ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = w + 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore(); }   // 坐标轴：纯墨线，不要高光条
  else celLine(p, q, w, fill, a);
  const ang = Math.atan2(q[1] - p[1], q[0] - p[0]), L = 26;
  ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(q[0] + Math.cos(ang) * 10, q[1] + Math.sin(ang) * 10);
  ctx.lineTo(q[0] - Math.cos(ang - 0.45) * L, q[1] - Math.sin(ang - 0.45) * L); ctx.lineTo(q[0] - Math.cos(ang + 0.45) * L, q[1] - Math.sin(ang + 0.45) * L); ctx.closePath();
  ctx.fillStyle = fill; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill(); ctx.restore();
}
const vignette = (a = 0.12) => onCtx(ctxBg, () => tone((x, y) => clamp(1.1 - Math.hypot((x - 960) / 1500, (y - 540) / 900) * 1.9, 0, 1), a));
// ── 方程：每个系数、未知数、符号都是单独的字（代入、搬进矩阵、高亮都靠它）
//    ex：把省略的 1 和 0 补出来的程度（0 = 平时的写法，1 = 0x₁ + 1x₂ … 全写出来）
const CXr = [205, 385, 565], VXl = [207, 387, 567], SXc = [305, 485], EQc = 665, KXr = 790;
function eqLine(key, row, y, { ex = 0, size = 50, a = 1, color = C.ink, exColor = C.ink2, dx = 0, dy = 0 } = {}) {
  const n = row.length - 1, dq = (3 - n) * 180, f = row.slice(0, n).findIndex(v => v !== 0);
  for (let i = 0; i < n; i++) {
    const v = row[i], m = Math.abs(v), yy = y + (Array.isArray(dy) ? dy[i] : dy);
    let txt = '', ca = a, cc = color, va = a;
    if (v === 0) { txt = '0'; ca = va = a * ex; cc = exColor; }
    else if (i === f) txt = (v < 0 ? '-' : '') + (m === 1 ? '' : m);
    else txt = m === 1 ? '' : String(m);
    if (txt && txt !== '-') put(`${key}c${i}`, '$' + hc('m', txt) + '$', { x: dx + CXr[i], y: yy, size, color: cc, a: ca, anchor: 'r' }); else hide(`${key}c${i}`);
    if (txt === '-') put(`${key}n${i}`, '$-$', { x: dx + CXr[i], y: yy, size, color, a, anchor: 'r' }); else hide(`${key}n${i}`);
    if (m === 1) put(`${key}o${i}`, '$1$', { x: dx + CXr[i] - (txt === '-' ? 0 : 0), y: yy, size, color: exColor, a: a * ex, anchor: 'r' }); else hide(`${key}o${i}`);
    put(`${key}v${i}`, `$x_${i + 1}$`, { x: dx + VXl[i], y: yy, size, color: v === 0 ? exColor : color, a: va, anchor: 'l' });
    if (i < n - 1) {
      const nv = row[i + 1], earlier = row.slice(0, i + 1).some(w => w !== 0);
      const sa = nv === 0 ? a * ex : earlier ? a : a * ex;
      const sg = nv < 0 && earlier ? '-' : '+';
      put(`${key}s${i}`, '$' + sg + '$', { x: dx + SXc[i], y: yy, size, color: sa < a ? exColor : color, a: sa, anchor: 'c' });
    }
  }
  put(`${key}q`, '$=$', { x: dx + EQc - dq, y: y + (Array.isArray(dy) ? dy[n - 1] : dy), size, color, a, anchor: 'c' });
  put(`${key}k`, '$' + hc('m', String(row[n])) + '$', { x: dx + KXr - dq, y: y + (Array.isArray(dy) ? dy[n - 1] : dy), size, color, a, anchor: 'r' });
}
/** 系数 i 所在的字（补出来的 1 在 o 节点里） */
const coefKey = (key, row, i) => (Math.abs(row[i]) === 1 ? `${key}o${i}` : `${key}c${i}`);
const RY = [470, 570, 670];
/** 量一个节点的实际范围（舞台坐标） */
function boxOf(key) { const n = nodes.get(key); if (!n || !used.has(key)) return null; const r = n.getBoundingClientRect(), w = wrapEl.getBoundingClientRect(), sc = w.width / 1920; return { x0: (r.left - w.left) / sc, y0: (r.top - w.top) / sc, x1: (r.right - w.left) / sc, y1: (r.bottom - w.top) / sc }; }
/** 术语标签：中文 + 英文两行 */
function term(key, zh, en, x, y, a, anchor = 'l', size = 40) {
  put(key, TM(zh), { x, y, size, weight: 900, color: C.ink, a, anchor });
  if (en) put(key + 'e', TM(en), { x, y: y + size * 0.95, size: size * 0.62, weight: 700, color: C.ink2, a, anchor });
}

/** 术语标签排成一行（行距才能处处一样） */
function term1(key, zh, en, x, y, a, size = 40) {
  put(key, TM(zh), { x, y, size, weight: 900, color: C.ink, a });
  put(key + 'e', TM(en), { x: x + size * zh.length + 24, y: y + 2, size: size * 0.66, weight: 700, color: C.ink2, a });
}

/** 交换：两行（方程和矩阵）沿弧线互换位置；kk 是本步内的慢单位 */
function swapAnim(kk, a, b) { const T = x => x * B; return ease.inOutCubic(seg(kk, T(2), T(4))); }
/** 倍乘：×(num/den) 小牌子在这一行上方逐列走，一拍敲一个数，敲中的数变成结果 */
const SCS = fast => fast ? { chip: 0.5, tap: j => 2 + j, out: 6 } : { chip: 1, tap: j => 4 + j, out: 9 };
function scaleAnim(key, kk, st, op, ys, fast) {
  const T = x => x * B, H = SCS(fast), cur = st.map(r => r.slice());
  const hk = ease.outCubic(seg(kk, 0, T(0.4))) * (1 - seg(kk, T(H.out), T(H.out + 0.4)));
  hl(MG.x[0] - 48, ys[op.r] - 34, MG.x.at(-1) + 40, ys[op.r] + 34, C.cyan, hk, 0.28);
  const ci = ease.outBack(seg(kk, T(H.chip) - T(0.3), T(H.chip))), co = 1 - seg(kk, T(H.out), T(H.out + 0.3));
  if (ci > 0.001 && co > 0.01) {
    let cx = MG.x[0];
    for (let c = 1; c < MG.x.length; c++) cx = lerp(cx, MG.x[c], ease.outCubic(seg(kk, T(H.tap(c)) - T(0.45), T(H.tap(c)) - T(0.1))));
    const n = put(key + 'chip', (op.chip ? op.chip : op.den === 1 ? `$\\times ${op.num}$` : `$\\times\\frac{${op.num}}{${op.den}}$`), { x: cx, y: CHY, size: 40, color: C.orangeD, anchor: 'c', a: co, k: ci, o: [cx, CHY] });
    const [w, h] = sizeOf(n), pw = (w + 34) * ci, ph = Math.max(62, h + 10) * ci;
    ctx.save(); ctx.globalAlpha = co; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(cx - pw / 2, CHY - ph / 2, pw, ph, ph / 2); ctx.fill(); ctx.stroke(); ctx.restore();
    reg({ kind: 'rect', x: cx - pw / 2, y: CHY - ph / 2, w: pw, h: ph, inset: 4, outset: 3 });
    // 小牌子到被敲的那一格之间画一道虚线，表示“这一格乘它”
    const cj = [0, 1, 2, 3].findLast(j => kk >= T(H.tap(j)) - T(0.1)) ?? 0, dl = ci * co;
    if (kk >= T(H.tap(0)) - T(0.45) && kk < T(H.tap(MG.x.length - 1) + 0.8)) dashed([cx, CHY + ph / 2 + 4], [cx, ys[op.r] - 40], C.orangeD, 3, dl * 0.7);
  }
  for (let j = 0; j < MG.x.length; j++) {
    const tb = T(H.tap(j));
    if (kk >= tb) cur[op.r][j] = st[op.r][j] * op.num / op.den;
    cue(`${key}tap${j}`, 'tap', kk >= tb && kk < tb + T(0.3));
    const fl = seg(kk, tb, tb + T(0.7));
    if (fl > 0 && fl < 1) { ctx.save(); ctx.globalAlpha = 1 - fl; ctx.strokeStyle = C.gold; ctx.lineWidth = 6;
      for (let r = 0; r < 8; r++) { const th = r / 8 * 6.283, r0 = 36 + 10 * fl, r1 = 50 + 18 * fl; ctx.beginPath(); ctx.moveTo(MG.x[j] + Math.cos(th) * r0, ys[op.r] + Math.sin(th) * r0); ctx.lineTo(MG.x[j] + Math.cos(th) * r1, ys[op.r] + Math.sin(th) * r1); ctx.stroke(); }
      ctx.restore(); }
  }
  return cur;
}
const tapOf = (op, j, fast) => op.t === 'scale' ? SCS(fast).tap(j) : op.t === 'add' ? tapB(j, fast) : 3;
const OPN = { swap: ['交换', 'interchange'], scale: ['倍乘', 'scaling'], add: ['倍加', 'replacement'] };
// ════════════════════════════════════════════════════════════════
// 2.3 线性无关 —— 主线：a₁=(1,2)、a₂=(2,1)、a₃=(5,4)，a₃ = 1a₁ + 2a₂
const EPNO = '2.3';
const KPN = { 1: ['线性相关与线性无关', 'Linear Dependence and Independence'], 2: ['线性相关的刻画', 'Characterizing Dependent Sets'],
  3: ['个数多于维数、含零向量', 'More Vectors than Entries; the Zero Vector'] };
const SYS = [[1, 2, 5], [2, 1, 4]];
function clipGrid(fn) { ctx.save(); const p = gp(G.X[0], G.Y[1]), q = gp(G.X[1], G.Y[0]); ctx.beginPath(); ctx.rect(p[0], p[1], q[0] - p[0], q[1] - p[1]); ctx.clip(); fn(); ctx.restore(); }
const PC = [[C.cyan, C.cyanD], [C.gold, C.goldD], [C.violet, C.violetD]];
const V1 = [1, 2], V2 = [2, 1], BV = [5, 4], O2 = [0, 0];
const G = { ox: 1180, oy: 720, s: 95, X: [-1.6, 5.7], Y: [-2.4, 5.5] };
const gp = (x, y, g = G) => [g.ox + g.s * x, g.oy - g.s * y];
const add2 = (p, q, c = 1) => [p[0] + c * q[0], p[1] + c * q[1]];
const mul2 = (c, p) => [c * p[0], c * p[1]];
const sp = (key, cls) => { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; };
const spOff = (key, cls, dx, dy) => { const p = sp(key, cls); return p ? [p[0] + dx, p[1] + dy] : null; };
/** 先复制一份：复制品在 [Q(T0), Q(T0)+d] 从原位平移到 (x1, y1)；飞行开始（Q(T1)−df）后很快淡掉，交给飞行 */
function copyGlide(k, key, html, o, x1, y1, T0, T1, df, d = 2.6) {
  df = SLOW(df); d = Math.max(d, 2.6); GAP(T0, 0, d);
  if (k < Q(T0)) { hide(key); return; }
  const u = ease.inOutCubic(seg(k, Q(T0), Q(T0) + d)), fo = 1 - seg(k, Q(T1) - df, Q(T1) - df + 0.3);
  if (fo <= 0) { hide(key); return; }
  pl(key, html, { ...o, x: lerp(o.x, x1, u), y: lerp(o.y, y1, u), a: fo });
  if (u > 0 && u < 1) cue(key + '-g', 'whoosh', k < Q(T0) + 0.3);
}
/** 复制品淡掉的同时，目标式子（括号、等号）接上 */
const takeA = (k, T1, df) => ease.outCubic(seg(k, Q(T1) - SLOW(df), Q(T1) - SLOW(df) + 0.3));

const cvt = (arr, cls) => `\\begin{bmatrix}${arr.map((v, i) => cls ? hc(cls + i, v) : v).join('\\\\')}\\end{bmatrix}`;
const bv1 = col(C.cyanD, '\\mathbf{a}_1'), bv2 = col(C.goldD, '\\mathbf{a}_2'), bb = col(C.redD, '\\mathbf{b}');
const W1 = s => s;   // 颜色：a₁ 蓝、a₂ 金、a₃ 紫（图和公式一致）；系数、文字一律墨蓝；结论和变化的数用蓝。不用大红
/** 从镜头开头数，k0 之后的第一个小节第一拍 */
function DB(s, k0) { let bi = Math.round(Q(k0) / B - 1e-6); while (((s.n0 + bi) % 4 + 4) % 4) bi++; return bi * B; }
/** 连续画：从 k0 开始，nb 拍画完 */
const DR = (k, k0, nb = 2) => ease.inOutSine(seg(k, Q(k0), Q(k0) + nb * B));
// 左边的讲解在镜头末尾整块往左飞走（图留着，下一幕接上）
let LSH = 0;
const pl = (key, html, o) => put(key, html, { ...o, x: o.x + LSH });
function leftOut(k, s, d = 1.1) { const K = (s.t1 - s.t0) / UNIT, u = ease.inCubic(seg(k, K - d, K - 0.05)); LSH = -1100 * u; return u; }
const withL = fn => { ctx.save(); ctx.translate(LSH, 0); try { fn(); } finally { ctx.restore(); } };

// ── 平面坐标（只标刻度，不标 x₁、x₂：x₁、x₂ 留给权重）
function grid(a = 1, g = G) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.5;
  for (let i = Math.ceil(g.X[0]); i <= Math.floor(g.X[1]); i++) { if (!i) continue; const p = gp(i, g.Y[0], g), q = gp(i, g.Y[1], g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  for (let i = Math.ceil(g.Y[0]); i <= Math.floor(g.Y[1]); i++) { if (!i) continue; const p = gp(g.X[0], i, g), q = gp(g.X[1], i, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  ctx.restore();
  arrow(gp(g.X[0], 0, g), gp(g.X[1] + 0.15, 0, g), C.ink, 3, a); arrow(gp(0, g.Y[0], g), gp(0, g.Y[1] + 0.15, g), C.ink, 3, a);
  for (let i = -1; i <= 5; i++) { if (!i) continue; const p = gp(i, 0, g); put('gx' + i, '$' + i + '$', { x: p[0] + (i < 0 ? -8 : 0), y: p[1] + 26, size: 26, color: C.ink2, a, anchor: 'c' }); }
  for (let i = -2; i <= 5; i++) { if (!i) continue; const p = gp(0, i, g); put('gy' + i, '$' + i + '$', { x: p[0] - 22, y: p[1], size: 26, color: C.ink2, a, anchor: 'c' }); }
  put('g0', '$0$', { x: gp(0, 0, g)[0] - 20, y: gp(0, 0, g)[1] + 24, size: 26, color: C.ink2, a, anchor: 'c' });
}
/** 向量箭头（数学坐标 p0 → p1），prog：画到哪 */
function va(p0, p1, fill, prog = 1, a = 1, w = 7, g = G) {
  if (prog <= 0.001 || a <= 0.001) return;
  const P = gp(...p0, g), R = gp(...p1, g), q = [lerp(P[0], R[0], prog), lerp(P[1], R[1], prog)];
  if (Math.hypot(q[0] - P[0], q[1] - P[1]) < 8) return;
  arrow(P, q, fill, w, a);
}
function vlab(key, tx, p, color, a, dx = 0, dy = 0, g = G, size = 40) { if (a <= 0.001) return; const P = gp(...p, g); put(key, '$' + tx + '$', { x: P[0] + dx, y: P[1] + dy, size, color, a, anchor: 'c', extra: LB }); }
function bpt(a, g = G, key = 'g-b') { if (a <= 0.001) return; const P = gp(...BV, g); dotAt(P, C.red, 12, a); vlab(key, '\\mathbf{b}', BV, C.redD, a, 32, -32, g); }
/** v₁、v₂ 两支基本箭头 */
function base2(a = 1, g = G, la = 1) {
  va(O2, V1, C.cyan, 1, a, 7, g); va(O2, V2, C.gold, 1, a, 7, g);
  vlab('g-v1', '\\mathbf{a}_1', V1, C.cyanD, a * la, -38, -14, g); vlab('g-v2', '\\mathbf{a}_2', V2, C.goldD, a * la, 34, 22, g);
}
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
const pulse = (k, k0) => tri(seg(k, Q(k0), Q(k0) + 2 * B));
function bar(p, q, colr, a = 1, w = 9) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }



// ════════════════════════════════════════════════════════════════
// 镜头
const bv3 = col(C.redD, '\\mathbf{a}_3'), Z0 = '\\mathbf{0}', V3 = BV;
const XV = W1;
/** 一组飞行：[目标格, 源头节点, 源头格, 目标字, 起飞字?] */
function flyAll(k, dst, list, k0, d = 1.6, size = 50) {
  list.forEach(([dc, sk, sc, tx, ft], n) => land(k, dst, dc, sp(sk, sc), tx, k0, { d, size, fromTex: ft, silent: n > 0 }));
}
function a3arrow(a = 1, g = G, la = 1, prog = 1) { va(O2, V3, C.red, prog, a, 7, g); vlab('g-v3', '\\mathbf{a}_3', V3, C.redD, a * la * (prog >= 1 ? 1 : 0), 40, -30, g); }

/** Hook：第三支箭头能用前两支走出来 —— 它是不是多余的？ */
function hook(t, k) {
  bgManga(); LSH = 0;
  const MV = 9.5, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const g = { ...G, ox: lerp(790, 1180, mv) };
  grid(ease.outCubic(seg(k, 0, 0.3)), g);
  const p1 = ease.inOutSine(seg(k, 0, 2 * B)), p2 = ease.inOutSine(seg(k, Q(1.8), Q(1.8) + 2 * B)), p3 = ease.inOutSine(seg(k, Q(3.5), Q(3.5) + 2 * B));
  va(O2, V1, C.cyan, p1, 1, 7, g); va(O2, V2, C.gold, p2, 1, 7, g);
  vlab('hk-l1', '\\mathbf{a}_1', V1, C.cyanD, p1 >= 1 ? 1 : 0, -38, -14, g); vlab('hk-l2', '\\mathbf{a}_2', V2, C.goldD, p2 >= 1 ? 1 : 0, 34, 22, g);
  va(O2, V3, C.red, p3, 1, 7, g); vlab('hk-l3', '\\mathbf{a}_3', V3, C.redD, p3 >= 1 ? 1 : 0, 40, -30, g);
  [p1, p2, p3].forEach((p, i) => { if (p > 0 && p < 1) cue('hk-a' + i, 'whoosh'); });
  const c1 = DR(k, 5.5, 2), c2 = DR(k, 7, 2);
  va(V1, add2(V1, V2), C.gold, c1, 1, 6, g); va(add2(V1, V2), V3, C.gold, c2, 1, 6, g);
  if ((c1 > 0 && c1 < 1) || (c2 > 0 && c2 < 1)) cue('hk-w' + (c2 > 0 ? 2 : 1), 'whoosh');
  const hit = Q(7) + 2 * B, hu = seg(k, hit, hit + 1.2);
  if (k >= hit && hu < 1) { const P = gp(...V3, g); ring(P[0], P[1], 20 + 34 * hu, C.red, 1 - hu, 5); }
  cue('hk-hit', 'ding', k >= hit && k < hit + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const br = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (br > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * br); ctx.restore(); }
  put('hk-q1', `$${bv3}$ 能用 $${bv1}$、$${bv2}$ 走出来`, { x: 168, y: 300, size: 46, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `那它是不是<span class="hk-key" style="color:${C.orangeD}">多余</span>的？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 44;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '两个向量 a₁、a₂'], [3.5, '再来一支箭头 a₃'], [5.5, '走 1 次 a₁、2 次 a₂，就到 a₃ 的尖上'],
    [MV, '那 a₃ 是不是多余的？']]);
  frame();
}

function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '2.3 线性无关', en = 'Linear Independence';
  put('tt-f1', zh, { x: 960, y: 500, size: 112, weight: 900, color: 'transparent', anchor: 'c' });
  put('tt-f2', en, { x: 960, y: 610, size: 40, weight: 700, color: 'transparent', anchor: 'c' });
  ctx.save(); ctx.translate(960, 540); ctx.scale(sc, sc); ctx.translate(-960, -540);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '900 112px SC'; ctx.letterSpacing = '8px';
  ctx.globalAlpha = a; ctx.fillStyle = '#F5F3EE';
  ctx.shadowColor = 'rgba(255,240,210,0.16)'; ctx.shadowBlur = 80; ctx.fillText(zh, 960, 500);
  ctx.shadowColor = 'rgba(255,255,255,0.28)'; ctx.shadowBlur = 30; ctx.fillText(zh, 960, 500);
  ctx.shadowBlur = 0; ctx.fillText(zh, 960, 500);
  ctx.font = '700 40px SC'; ctx.letterSpacing = '6px'; ctx.globalAlpha = a2; ctx.fillStyle = '#E3C26A'; ctx.fillText(en, 960, 610);
  ctx.restore();
  cue('title', 'rumble', k < 0.4);
  SUBDARK = TRANS.f < 0.5;
  say(k, [[0, '2.3，线性无关']]);
  frame(TRANS.f);
}

/** 2.3.1 线性相关：a₃ 搬到左边 → 走一圈回到原点 → 非零解 → 命名 */
function depS(t, k, s) {
  bgManga(); LSH = 0;
  head('dp', '— 2.3.1', '', 1);
  grid(1);
  const out = leftOut(k, s), fade = 1 - out;
  base2(1); a3arrow(1);
  const Y = [290, 380, 470, 560, 650, 740, 830];
  const H1 = `$${hc('k', XV('1'))}\\,${hc('l', bv3)}=${hc('p1', XV('1'))}\\,${hc('u1', bv1)}+${hc('p2', XV('2'))}\\,${hc('u2', bv2)}$`;
  pl('dp-1', H1, { x: 140, y: Y[0], size: 46, color: C.ink, a: A(k, 0) });
  const TG = 2.5, T2 = 5.5, dY = Y[1] - Y[0], e2 = takeA(k, T2, 1.8);
  copyGlide(k, 'dp-cp', H1, { x: 140, y: Y[0], size: 46, color: C.ink }, 140, Y[1], TG, T2, 1.8);
  pl('dp-2', `$${hc('c1', XV('1'))}\\,${hc('v1', bv1)}+${hc('c2', XV('2'))}\\,${hc('v2', bv2)}${hc('c3', XV('-1'))}\\,${hc('v3', bv3)}=${Z0}$`, { x: 140, y: Y[1], size: 46, color: C.ink, a: e2 });
  [['c1', 'p1', XV('1')], ['v1', 'u1', bv1], ['c2', 'p2', XV('2')], ['v2', 'u2', bv2], ['c3', 'k', XV('-1'), XV('1')], ['v3', 'l', bv3]].forEach(([dc, sc, tx, ft], n) => land(k, 'dp-2', dc, spOff('dp-1', sc, 0, dY), tx, T2, { d: 1.8, size: 46, fromTex: ft, arc: dc[1] === '3' ? 60 : 30, silent: n > 0 }));
  // 图上走一圈
  const c1 = DR(k, 9.5, 2), c2 = ease.inOutSine(seg(k, Q(9.5) + 2 * B, Q(9.5) + 4 * B)), c3 = DR(k, 11.5, 2);
  const wa = fade * OUT(k, 17.5, 0.5);
  const p1 = pulse(k, 8); if (p1 > 0) celLine(gp(...O2), gp(...V1), 18, C.cyan, 0.45 * p1 * fade);
  va(V1, add2(V1, V2), C.gold, c1, wa, 6); va(add2(V1, V2), V3, C.gold, c2, wa, 6);
  const SH = [0.16, -0.12]; va(add2(V3, SH), SH, '#D6CBF6', c3, wa, 6);
  [[c1, 1], [c2, 2], [c3, 3]].forEach(([c, i]) => { if (c > 0 && c < 1) cue('dp-w' + i, 'whoosh'); });
  const hit = Q(11.5) + 2 * B, hu = seg(k, hit, hit + 1.2);
  if (k >= hit && hu < 1) { const P = gp(...O2); ring(P[0], P[1], 20 + 34 * hu, C.red, (1 - hu) * fade, 5); }
  cue('dp-hit', 'ding', k >= hit && k < hit + 0.3);
  vlab('dp-o', '\\text{回到原点}', [-0.05, 0.45], C.ink, A(k, 14) * wa, -120, 0, G, 32);
  // 一般的问题
  pl('dp-3', `$${XV('x_1')}${bv1}+${XV('x_2')}${bv2}+${XV('x_3')}${bv3}=${Z0}$`, { x: 140, y: Y[2], size: 46, color: C.ink, a: A(k, 15) });
  pl('dp-4', `$${XV('x_1')}=${XV('x_2')}=${XV('x_3')}=${XV('0')}$：当然成立`, { x: 140, y: Y[3], size: 40, weight: 700, color: C.ink, a: A(k, 18) });
  pl('dp-5', `$(${XV(hc('n1', '1'))},${XV(hc('n2', '2'))},${XV(hc('n3', '-1'))})$：不全是 $0$，也成立`, { x: 140, y: Y[4], size: 40, weight: 700, color: C.ink, a: ease.inOutCubic(seg(k, Q(21) - SLOW(1.4), Q(21))) });
  flyAll(k, 'dp-5', [['n1', 'dp-2', 'c1', XV('1')], ['n2', 'dp-2', 'c2', XV('2')], ['n3', 'dp-2', 'c3', XV('-1')]], 21, 1.4, 40);
  pl('dp-d1', '有不全为 $0$ 的解 →', { x: 140, y: Y[5], size: 40, weight: 700, color: C.ink, a: A(k, 24.5) });
  term1('dp-t1', '线性相关', 'linearly dependent', 510 + LSH, Y[5], A(k, 24.5));
  pl('dp-d2', '只有全 $0$ 的解 →', { x: 140, y: Y[6], size: 40, weight: 700, color: C.ink, a: A(k, 28.5) });
  term1('dp-t2', '线性无关', 'linearly independent', 510 + LSH, Y[6], A(k, 28.5));
  say(k, [[0, 'a₃ 等于 1 份 a₁ 加 2 份 a₂'], [TG, '把 a₃ 搬到左边，前面变成 −1'], [8, '在图上走一遍：先走 a₁'], [9.5, '再走 2 份 a₂'],
    [11.5, '最后倒着走一次 a₃'], [14, '绕了一圈，回到原点'],
    [15, '一般地问：x₁、x₂、x₃ 取什么，能让这三支凑成 0？'], [18, '全取 0 当然行，这个不稀奇'], [21, '可这里还有不全是 0 的解：1、2、−1'],
    [24.5, '有这种解，就叫线性相关：有一支是多余的'], [28.5, '反过来，只有全 0 这一个解，就叫线性无关']]);
  frame();
}

// ── 行化简（第二次做，快进）
const ys2 = [440, 540];
function mkST(S0, OPS) { const s = [S0.map(r => r.slice())]; for (const op of OPS) { const c = s.at(-1).map(r => r.slice()); if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den + 0); else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]); s.push(c); } return s; }
const OPSX = [{ t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'scale', r: 1, num: -1, den: 3, chip: '$\\times(-\\tfrac{1}{3})$' }, { t: 'add', src: 1, tgt: 0, m: -2 }];
const SI = [[1, 2, 0], [2, 1, 0]], STI = mkST(SI, OPSX);
const SD = [[1, 2, 5, 0], [2, 1, 4, 0]], STD = mkST(SD, OPSX);
function drawMat(cur, op, kk, ys, pre = 'mx') {
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapOf(op, jj, true) * B : 0, ch = op && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt, pk = ch ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`${pre}${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: ys[i], size: 50, color: ch ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys.at(-1) + 52, 1, MG.bar);
  cur.forEach((r, i) => eqLine('eq' + i, r, ys[i]));
}
function stepper(k, s, ST, OPS, key) {
  const I = s.introB * B;
  if (k < I) { drawMat(ST[0], null, 0, ys2); return { j: -1, kk: k, I }; }
  let kk = k - I, j = 0;
  for (; j < OPS.length - 1 && kk >= s.stepBs[j] * B; j++) kk -= s.stepBs[j] * B;
  const op = OPS[j], st = ST[j];
  const cur = op.t === 'scale' ? scaleAnim(key + 's', kk, st, op, ys2, true) : rowOp(key + 'o', kk, st, op, ys2, true);
  drawMat(cur, op, kk, ys2);
  return { j, kk, I };
}
const stepSay = (s, I, SUBS) => SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [I + (a0 + b) * B, txt]); });

/** 2.3.1 a₁、a₂：只有全 0 的解 → 线性无关 */
function indep(t, k, s) {
  bgManga(); BIG(); LSH = 0; MG = MG2;
  head('in', '— 2.3.1', '', 1);
  put('in-v', `$${XV('x_1')}\\mathbf{a}_1+${XV('x_2')}\\mathbf{a}_2=${Z0}$`, { x: 160, y: 340, size: 50, color: C.ink, a: A(k, 0) });
  const { j, kk, I } = stepper(k, s, STI, OPSX, 'in');
  if (k < I) { say(k, [[0, '只看 a₁、a₂ 两支呢？'], [2, '解这个方程：矩阵最右边一列全是 0']]); frame(); return; }
  say(k, stepSay(s, I, [[[0, '解方程组：第二行减去第一行的 2 倍']], [[0, '第二行乘 −1/3']], [[0, '第一行减去第二行的 2 倍']]]), true);
  frame();
}
function indep2(t, k) {
  bgManga(); BIG(); LSH = 0; MG = MG2;
  head('in', '— 2.3.1', '', 1);
  put('in-v', `$${XV('x_1')}\\mathbf{a}_1+${XV('x_2')}\\mathbf{a}_2=${Z0}$`, { x: 160, y: 340, size: 50, color: C.ink, a: 1 });
  drawMat(STI.at(-1), null, 0, ys2);
  [0, 1].forEach(i => ring(MG.x[i], ys2[i], 38, C.cyanD, A(k, 0.5 + i * 1.2, 0.3)));
  put('in-p', '每一列都有主元：没有自由变量', { x: 1310, y: 640, size: 38, weight: 700, color: C.ink, a: A(k, 2), anchor: 'c' });
  const ha = RV(k, 4.5, 0.6);
  [0, 1].forEach(i => { const b = boxOf(`eq${i}k`), v = boxOf(`eq${i}v${i}`); if (b && v) hl(v.x0 - 10, ys2[i] - 32, b.x1 + 10, ys2[i] + 32, C.gold, ha, 0.4); });
  put('in-c', `解只有一个：$${XV('x_1')}=${XV('x_2')}=${XV('0')}$`, { x: 160, y: 640, size: 40, weight: 700, color: C.ink, a: A(k, 4.5) });
  put('in-c2', `所以 $\\{\\mathbf{a}_1,\\mathbf{a}_2\\}$`, { x: 160, y: 740, size: 40, weight: 700, color: C.ink, a: A(k, 7.5) });
  term1('in-t', '线性无关', 'linearly independent', 480, 740, A(k, 7.5));
  say(k, [[0.5, '第一列有主元'], [1.7, '第二列也有'], [2, '每一列都有主元，没有自由变量'], [4.5, '所以解只有一个，就是全 0'], [7.5, 'a₁、a₂ 线性无关：谁也不多余']]);
  frame();
}

/** 2.3.1 三支一起：第三列没主元 → 自由变量 → 非零解 */
function dep3(t, k, s) {
  bgManga(); BIG(); LSH = 0; MG = MG3;
  head('d3', '— 2.3.1', '', 1);
  put('d3-v', `$${XV('x_1')}\\mathbf{a}_1+${XV('x_2')}\\mathbf{a}_2+${XV('x_3')}\\mathbf{a}_3=${Z0}$`, { x: 160, y: 340, size: 50, color: C.ink, a: A(k, 0) });
  const { I } = stepper(k, s, STD, OPSX, 'd3');
  if (k < I) { say(k, [[0, '三支一起呢？同样解 x₁ a₁ + x₂ a₂ + x₃ a₃ = 0'], [3, '矩阵多了一列']]); frame(); return; }
  say(k, stepSay(s, I, [[[0, '同样三步，快进']], [[0, '第二行乘 −1/3']], [[0, '第一行减去第二行的 2 倍']]]), true);
  frame();
}
function dep3b(t, k) {
  bgManga(); BIG(); LSH = 0; MG = MG3;
  head('d3', '— 2.3.1', '', 1);
  put('d3-v', `$${XV('x_1')}\\mathbf{a}_1+${XV('x_2')}\\mathbf{a}_2+${XV('x_3')}\\mathbf{a}_3=${Z0}$`, { x: 160, y: 340, size: 50, color: C.ink, a: 1 });
  drawMat(STD.at(-1), null, 0, ys2);
  [0, 1].forEach(i => ring(MG.x[i], ys2[i], 38, C.cyanD, A(k, 0.5, 0.3)));
  hl(MG.x[2] - 40, ys2[0] - 40, MG.x[2] + 40, ys2[1] + 40, C.violet, RV(k, 2, 0.6), 0.25);
  put('d3-f', `第 3 列没有主元：$x_3$ 是自由变量`, { x: 1300, y: 640, size: 38, weight: 700, color: C.ink, a: A(k, 2), anchor: 'c' });
  const HR = `$x_1=-${hc('a', 'x_3')},\\quad x_2=-2${hc('b', 'x_3')}$`;
  put('d3-r', HR, { x: 160, y: 640, size: 42, color: C.ink, a: A(k, 5) });
  put('d3-x0', `$x_3=${hc('m', XV('-1'))}$`, { x: 660, y: 640, size: 42, color: C.ink, a: A(k, 7.5) });
  const GX = 9.5, TX = 12, TR = 15, DX = 1.8;
  copyGlide(k, 'd3-cp', HR, { x: 160, y: 640, size: 42, color: C.ink }, 160, 740, GX, TX, DX);
  put('d3-x', `$x_1=-(${hc('a', XV('-1'))})${hc('r1', '=' + XV('1'))},\\quad x_2=-2\\cdot(${hc('b', XV('-1'))})${hc('r2', '=' + XV('2'))}$`, { x: 160, y: 740, size: 42, color: C.ink, a: takeA(k, TX, DX) });
  land(k, 'd3-x', 'a', sp('d3-x0', 'm'), XV('-1'), TX, { d: DX, size: 42, arc: 50 }); land(k, 'd3-x', 'b', sp('d3-x0', 'm'), XV('-1'), TX + 1.2, { d: DX, size: 42, arc: 50 });
  ['r1', 'r2'].forEach((c, i) => { const ra = A(k, TR + 1.5 * i); slots('d3-x', c).forEach(t => { t.el.style.opacity = ra; }); cue('d3-' + c, 'pop', k >= Q(TR + 1.5 * i) && k < Q(TR + 1.5 * i) + 0.3); });
  put('d3-s', '正是刚才绕圈的那组', { x: 1300, y: 740, size: 38, weight: 700, color: C.ink, a: A(k, 18), anchor: 'c' });
  put('d3-g', '有自由变量 → 取个非零的数 → 不全为 0 的解 → 线性相关', { x: 160, y: 840, size: 38, weight: 700, color: C.orangeD, a: A(k, 21) });
  say(k, [[0.5, '前两列有主元'], [2, '第三列没有：x₃ 是自由变量，想取几就取几'], [5, '移项读出来：x₁ = −x₃，x₂ = −2x₃'],
    [7.5, '让 x₃ 取 −1'], [GX, '把 −1 代进去'], [TR, '算出来 x₁ = 1，x₂ = 2'], [18, '就是刚才绕回原点的那组'],
    [21, '规律：只要有自由变量，就让它取个非零的数，得到不全为 0 的解，就是线性相关'], [26, '反过来，每一列都有主元，解只有一个，就是全 0：线性无关']]);
  frame();
}

/** 2.3.2 相关 ⟺ 某一支是别的组合 */
function charS(t, k) {
  bgManga(); BIG(); LSH = 0;
  head('ch', '— 2.3.2', '', 1);
  const X = 160, Y = [290, 390, 490, 590, 690, 790];
  const H0 = `$${hc('k', XV('1'))}\\,${hc('l', bv3)}=${hc('p1', XV('1'))}\\,${hc('u1', bv1)}+${hc('p2', XV('2'))}\\,${hc('u2', bv2)}$`;
  put('ch-0', H0, { x: X, y: Y[0], size: 48, color: C.ink, a: A(k, 0) });
  const G1 = 2, T1 = 4.5, e1 = takeA(k, T1, 1.8);
  copyGlide(k, 'ch-c1', H0, { x: X, y: Y[0], size: 48, color: C.ink }, X, Y[1], G1, T1, 1.8);
  const H1 = `$${hc('c1', XV('1'))}\\,${hc('v1', bv1)}+${hc('c2', XV('2'))}\\,${hc('v2', bv2)}+(${hc('c3', XV('-1'))})\\,${hc('v3', bv3)}=${Z0}$`;
  put('ch-1', H1, { x: X, y: Y[1], size: 48, color: C.ink, a: e1 });
  [['c1', 'p1', XV('1')], ['v1', 'u1', bv1], ['c2', 'p2', XV('2')], ['v2', 'u2', bv2], ['c3', 'k', XV('-1'), XV('1')], ['v3', 'l', bv3]].forEach(([dc, sc, tx, ft], n) => land(k, 'ch-1', dc, spOff('ch-0', sc, 0, Y[1] - Y[0]), tx, T1, { d: 1.8, size: 48, fromTex: ft, arc: dc[1] === '3' ? 60 : 30, silent: n > 0 }));
  const r3 = slots('ch-1', 'c3')[0]; if (r3) hl(r3.x - r3.w / 2 - 6, r3.y - r3.h / 2 - 2, r3.x + r3.w / 2 + 6, r3.y + r3.h / 2 + 2, C.red, A(k, 6.5, 0.3), 0.22);
  put('ch-n1', `$-1\\neq 0$：不全为 $0$ → 线性相关`, { x: 1080, y: Y[1], size: 36, weight: 700, color: C.cyanD, a: A(k, 6.5) });
  // 反过来
  const H2 = `$${hc('c1', XV('2'))}\\,${hc('v1', bv1)}+${hc('c2', XV('4'))}\\,${hc('v2', bv2)}${hc('c3', XV('-2'))}\\,${hc('v3', bv3)}=${Z0}$`;
  put('ch-2', H2, { x: X, y: Y[2], size: 48, color: C.ink, a: A(k, 10.5) });
  put('ch-n2', `随便一个非零解（$x_3$ 取 $-2$）`, { x: 1080, y: Y[2], size: 36, weight: 700, color: C.ink, a: A(k, 10.5) });
  const G3 = 13, T3 = 15.5, e3 = takeA(k, T3, 1.8);
  copyGlide(k, 'ch-c3', H2, { x: X, y: Y[2], size: 48, color: C.ink }, X, Y[3], G3, T3, 1.8);
  const H3 = `$${hc('c3', XV('2'))}\\,${hc('v3', bv3)}=${hc('c1', XV('2'))}\\,${hc('v1', bv1)}+${hc('c2', XV('4'))}\\,${hc('v2', bv2)}$`;
  put('ch-3', H3, { x: X, y: Y[3], size: 48, color: C.ink, a: e3 });
  [['c3', 'c3', XV('2'), XV('-2')], ['v3', 'v3', bv3], ['c1', 'c1', XV('2')], ['v1', 'v1', bv1], ['c2', 'c2', XV('4')], ['v2', 'v2', bv2]].forEach(([dc, sc, tx, ft], n) => land(k, 'ch-3', dc, spOff('ch-2', sc, 0, Y[3] - Y[2]), tx, T3, { d: 1.8, size: 48, fromTex: ft, arc: dc[1] === '3' ? 60 : 30, silent: n > 0 }));
  const G4 = 18.5, T4 = 21, e4 = takeA(k, T4, 1.8);
  copyGlide(k, 'ch-c4', H3, { x: X, y: Y[3], size: 48, color: C.ink }, X, Y[4], G4, T4, 1.8);
  put('ch-4', `$${hc('v3', bv3)}=${hc('c1', XV('1'))}\\,${hc('v1', bv1)}+${hc('c2', XV('2'))}\\,${hc('v2', bv2)}$`, { x: X, y: Y[4], size: 48, color: C.ink, a: e4 });
  [['v3', 'v3', bv3], ['c1', 'c1', XV('1'), XV('2')], ['v1', 'v1', bv1], ['c2', 'c2', XV('2'), XV('4')], ['v2', 'v2', bv2]].forEach(([dc, sc, tx, ft], n) => land(k, 'ch-4', dc, spOff('ch-3', sc, 0, Y[4] - Y[3]), tx, T4, { d: 1.8, size: 48, fromTex: ft, silent: n > 0 }));
  put('ch-n4', `两边除以 $2$：$${bv3}$ 是别的组合`, { x: 1080, y: Y[4], size: 36, weight: 700, color: C.ink, a: A(k, T4) });
  put('ch-n3', `$${bv3}$ 前面的数不是 $0$，才能除过去`, { x: 1080, y: Y[3], size: 36, weight: 700, color: C.ink, a: A(k, 17.5) });
  put('ch-5', `一般地：$c_1${bv1}+c_2${bv2}+c_3${bv3}=${Z0}$，$c_3\\neq0$ $\\Rightarrow$ $${bv3}=-\\dfrac{c_1}{c_3}${bv1}-\\dfrac{c_2}{c_3}${bv2}$`, { x: X, y: Y[5], size: 38, color: C.ink, a: A(k, 25) });
  say(k, [[0, '多余到底是什么意思？先看一个方向'], [G1, '如果 a₃ 是别人的组合，就把它搬到另一边'], [6.5, '前面的 −1 不是 0，这就是一个不全为 0 的解：线性相关'],
    [10.5, '反方向：拿到任意一个不全为 0 的解，比如这组'], [G3, '把带 a₃ 的那项挪到另一边'], [17.5, 'a₃ 前面不是 0'], [G4, '两边除以 2'],
    [T4 + 1.5, 'a₃ 就写成了 a₁、a₂ 的组合：它确实是多余的'],
    [25, '一般的情况一模一样：挑一个系数不是 0 的向量，移过去再除掉，它就是其他向量的组合']]);
  frame();
}

/** 2.3.3 个数 > 维数 ⟹ 一定相关 */
function more(t, k) {
  bgManga(); BIG(); LSH = 0;
  head('mo', '— 2.3.3', '', 1);
  put('mo-0', `$\\mathbb{R}^2$ 里的 $3$ 个向量 $\\to$ 矩阵 $2$ 行 $3$ 列`, { x: 160, y: 370, size: 42, weight: 700, color: C.ink, a: A(k, 0) });
  const SX = [820, 960, 1100], SY = [470, 570];
  const ga = A(k, 1.5);
  SY.forEach((y, i) => SX.forEach((x, j) => put(`mo-s${i}${j}`, '$*$', { x, y: y - 5, size: 52, color: C.ink, a: ga, anchor: 'c' })));
  if (ga > 0) brackets(SX[0] - 70, SX[2] + 70, SY[0] - 52, SY[1] + 52, ga, 0);
  // 每行最多一个主元
  ring(SX[0], SY[0], 36, C.cyanD, A(k, 4, 0.3)); ring(SX[1], SY[1], 36, C.cyanD, A(k, 5, 0.3));
  put('mo-1', '每一行最多一个主元', { x: 160, y: 470, size: 38, weight: 700, color: C.ink, a: A(k, 4) });
  put('mo-2', '主元最多 $2$ 个 $<$ $3$ 列', { x: 160, y: 570, size: 38, weight: 700, color: C.ink, a: A(k, 7) });
  hl(SX[2] - 40, SY[0] - 40, SX[2] + 40, SY[1] + 40, C.violet, RV(k, 9.5, 0.6), 0.25);
  put('mo-3', '至少一列没主元 → 自由变量 → 线性相关', { x: 160, y: 670, size: 38, weight: 700, color: C.cyanD, a: A(k, 9.5) });
  put('mo-4', `一般地：$\\mathbb{R}^m$ 里放 $n$ 个向量，$n>m$ $\\Rightarrow$ 一定线性相关`, { x: 160, y: 770, size: 40, weight: 900, color: C.ink, a: A(k, 13.5) });
  say(k, [[0, '平面里随便画三支箭头，会怎样？拼成矩阵：2 行 3 列'], [4, '主元在阶梯的拐角上，每一行最多一个'], [7, '两行，最多两个主元，可是有三列'],
    [9.5, '至少一列没有主元，就有自由变量：一定线性相关'], [13.5, '推广：向量的个数比每个向量的数字个数多，一定线性相关']]);
  frame();
}

/** 2.3.3 含零向量 ⟹ 一定相关 */
function zero(t, k, s) {
  bgManga(); LSH = 0;
  head('ze', '— 2.3.3', '', 1);
  grid(1);
  va(O2, V1, C.cyan, 1, 1); vlab('g-v1', '\\mathbf{a}_1', V1, C.cyanD, 1, -38, -14);
  const za = POP(k, 1.5); if (za) { dotAt(gp(0, 0), C.violet, 11, Math.min(1, za)); vlab('ze-0', '\\mathbf{0}', [0, 0], C.violetD, Math.min(1, za), -44, -40, G, 40); }
  put('ze-1', `$\\{${bv1},\\ ${col(C.violetD, Z0)}\\}$`, { x: 160, y: 300, size: 50, color: C.ink, a: A(k, 0) });
  put('ze-2', `$${hc('a', XV('0'))}\\cdot${bv1}+${hc('b', XV('1'))}\\cdot${col(C.violetD, Z0)}=${Z0}$`, { x: 160, y: 400, size: 50, color: C.ink, a: A(k, 4) });
  const rb = slots('ze-2', 'b')[0]; if (rb) hl(rb.x - rb.w / 2 - 8, rb.y - rb.h / 2 - 2, rb.x + rb.w / 2 + 8, rb.y + rb.h / 2 + 2, C.red, A(k, 7, 0.3), 0.22);
  put('ze-3', '系数 $1\\neq0$：不全为 $0$ → 线性相关', { x: 160, y: 500, size: 40, weight: 700, color: C.cyanD, a: A(k, 7) });
  put('ze-4', `只要有 $${Z0}$：给它配 $1$，其他都配 $0$`, { x: 160, y: 600, size: 40, weight: 700, color: C.ink, a: A(k, 10.5) });
  say(k, [[0, '最后一种：里面混进了零向量'], [1.5, '零向量就是原点上的一个点'], [4, '给 a₁ 配 0，给零向量配 1'],
    [7, '系数 1 不是 0，所以这是不全为 0 的解：线性相关'], [10.5, '不管其他向量是谁，只要有零向量，就一定线性相关']]);
  frame();
}

const EP_SCENES = { hook, title, depS, indep, indep2, dep3, dep3b, charS, more, zero };
const EP_CONT = new Set(['indep2', 'dep3b']);
const EP_FADE = new Set(['hook>title', 'title>depS']);
const EP_NOPANEL = new Set(['hook', 'title', 'depS', 'zero']);
const EP_KPOF = { depS: 1, indep: 1, indep2: 1, dep3: 1, dep3b: 1, charS: 2, more: 3, zero: 3 };
const SCENES = EP_SCENES;
window.DUR = DUR;
const LEAD = 0.07;   // 画面整体比拍点提前一点点，看起来更“卡”
// ── 换幕：背景和外框不动；左半边的东西往左飞走、右半边的往右飞走、知识点小标题往上飞；新一幕反过来飞进来。
//    CONT 里的镜头和上一幕画面连着（同样的方程/矩阵在同一个位置），直接接上，不飞。
const TX = 0.55;
const CONT = EP_CONT;
const FADE = EP_FADE;
const fadeEl = (() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;background:#141519;pointer-events:none;opacity:0;'; document.getElementById('wrap').appendChild(d); return d; })();
const NOPANEL = EP_NOPANEL;
const KPOF = EP_KPOF;
const tmpCv = document.createElement('canvas'), tmpC = tmpCv.getContext('2d', { willReadFrequently: true });
// 画布上的东西按“物体”分组：把画面切成小格，连在一起的非空格算一个物体，物体整块按自己的重心往左或往右飞（不从中间切开）
const CELL = 24;
let COMPAT = () => null;   // 文字正好压在某个画布物体上时，跟着那个物体走
function flyCv(c, px) {
  const cv = c.canvas, W = cv.width, H = cv.height, sc = W / 1920, cs = Math.max(4, Math.round(CELL * sc));
  if (tmpCv.width !== W || tmpCv.height !== H) { tmpCv.width = W; tmpCv.height = H; }
  tmpC.clearRect(0, 0, W, H); tmpC.drawImage(cv, 0, 0);
  const d = c.getImageData(0, 0, W, H).data, nx = Math.ceil(W / cs), ny = Math.ceil(H / cs), on = new Uint8Array(nx * ny);
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    let hit = 0;
    for (let y = gy * cs; y < Math.min(H, gy * cs + cs) && !hit; y += 2) for (let x = gx * cs; x < Math.min(W, gx * cs + cs); x += 2) if (d[(y * W + x) * 4 + 3] > 6) { hit = 1; break; }
    on[gy * nx + gx] = hit;
  }
  const lab = new Int32Array(nx * ny).fill(-1), comps = [];
  for (let i = 0; i < nx * ny; i++) {
    if (!on[i] || lab[i] >= 0) continue;
    const id = comps.length, st = [i], cells = []; lab[i] = id; let sx = 0;
    while (st.length) { const j = st.pop(), gx = j % nx, gy = (j / nx) | 0; cells.push(j); sx += gx;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const x = gx + ox, y = gy + oy; if (x < 0 || y < 0 || x >= nx || y >= ny) continue; const q = y * nx + x; if (on[q] && lab[q] < 0) { lab[q] = id; st.push(q); } } }
    comps.push({ cells, cx: (sx / cells.length + 0.5) * cs / sc });
  }
  if (c === ctx1) COMPAT = (x, y) => { const gx = Math.floor(x * sc / cs), gy = Math.floor(y * sc / cs); if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) return null; const l = lab[gy * nx + gx]; return l >= 0 ? comps[l].cx : null; };
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
  for (const o of comps) {
    const dx = (o.cx < 960 ? -px : px) * sc;
    c.save(); c.beginPath(); for (const j of o.cells) c.rect((j % nx) * cs + dx, ((j / nx) | 0) * cs, cs, cs); c.clip();   // 裁剪区跟着物体一起移动（之前裁剪区不动，物体滑出去就被切成一段一段）
    c.drawImage(tmpCv, dx, 0); c.restore();
  }
  c.restore();
}
function flyDom(f, kpFly) {
  const D = 1500 * f;
  for (const [key, n] of nodes) {
    if (!used.has(key) || key === 'sub' || key.startsWith('keep')) continue;
    let dx = 0, dy = 0;
    if (key === 'kph') { if (!kpFly) continue; dy = -170 * f; }
    else if (key.startsWith('tt')) dy = -760 * f;
    else { const w = n.offsetWidth, cx = n._anc === 'c' ? n._x : n._anc === 'r' ? n._x - w / 2 : n._x + w / 2, oc = COMPAT(cx, n._y); dx = (oc ?? cx) < 960 ? -D : D; }
    n.style.transform = `translate(${dx}px,${dy}px) ` + n.style.transform;
  }
}
function drawShot(s, t) {
  const i = SHOTS.indexOf(s), pv = SHOTS[i - 1], nx = SHOTS[i + 1];
  let f = 0, nb = null;
  if (nx && !CONT.has(nx.id) && t > s.t1 - TX) { f = ease.inCubic(seg(t, s.t1 - TX, s.t1)); nb = nx; }
  else if (pv && !CONT.has(s.id) && t < s.t0 + TX) { f = 1 - ease.outCubic(seg(t, s.t0, s.t0 + TX)); nb = pv; }
  let fade = 0;
  if (nb && FADE.has(nb === nx ? `${s.id}>${nb.id}` : `${nb.id}>${s.id}`)) {
    fade = nb === nx ? ease.inOutSine(seg(t, s.t1 - TX, s.t1)) : 1 - ease.inOutSine(seg(t, s.t0, s.t0 + TX));
    f = 0; nb = null;
  }
  fadeEl.style.opacity = fade.toFixed(4);
  PANELA = nb && NOPANEL.has(nb.id) !== NOPANEL.has(s.id) ? 1 - f : 1;
  TRANS = { f, nb };
  SUBDARK = false;
  CUENOW = new Map(); BOXES = [];
  ctx1.clearRect(0, 0, 1920, 1080); ctx2.clearRect(0, 0, 1920, 1080); ctxFr.clearRect(0, 0, 1920, 1080);
  ctx = ctx1; LAYER = 1;
  ctx1.save(); ctx2.save();
  CURSHOT = s.id;
  SCENES[s.id](t, (t - s.t0) / UNIT, s);
  ctx1.restore(); ctx2.restore();
  COMPAT = () => null;
  if (f > 0.0005) { flyCv(ctx1, 1500 * f); flyCv(ctx2, 1500 * f); flyDom(f, (KPOF[s.id] ?? 0) !== (KPOF[nb.id] ?? 0)); }
  endFrame();
}
window.render = t => {
  t = clamp(t + LEAD, 0, DUR - 1e-6);
  window.__subNow = '';
  const s = SHOTS.find(s => t >= s.t0 && t < s.t1) || SHOTS[SHOTS.length - 1];
  drawShot(s, t);
  window.__shot = s.id;
};

await loadFonts(['400 40px "SC"', '500 40px "SC"', '700 40px "SC"', '900 40px "SC"', '40px KaTeX_Main', '40px KaTeX_Math', 'bold 40px KaTeX_Main']);
window.__dbg = { nodes, used: () => used };
window.__renderShot = (id, k) => drawShot(shot(id), shot(id).t0 + k * UNIT);
window.render(0);
window.READY = true;
