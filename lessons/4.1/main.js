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
    // 直线飞（Ethan 2026-12-26）；路上有字挡着时才用 o.via = [[x1,y1],[x2,y2]] 绕过去（三次贝塞尔）
    let gx = lerp(gsx, t.x, e), gy = lerp(gsy, t.y, e) - (o.arc ?? 0) * Math.sin(Math.PI * e);
    if (o.via) { const [c1, c2] = o.via, f = 1 - e; gx = f * f * f * gsx + 3 * f * f * e * c1[0] + 3 * f * e * e * c2[0] + e * e * e * t.x; gy = f * f * f * gsy + 3 * f * f * e * c1[1] + 3 * f * e * e * c2[1] + e * e * e * t.y; }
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
/** 字幕一行不超过 20 个字：太长就在最靠中间的标点处断开，后半句放在到下一句的一半处 */
const subLen = s => s.replace(/[\s，。：；？！、“”—（）]/g, '').length;
function cutSub(t) {
  if (subLen(t) <= 20) return [t];
  const mid = t.length / 2; let best = -1, bd = 1e9;
  for (let i = 1; i < t.length - 1; i++) if ('，：；？。！'.includes(t[i])) { const d = Math.abs(i - mid); if (d < bd) { bd = d; best = i; } }
  if (best < 0) for (let i = 1; i < t.length - 1; i++) if (t[i] === ' ') { const d = Math.abs(i - mid); if (d < bd) { bd = d; best = i; } }
  if (best < 0) best = Math.round(mid);
  const a = t.slice(0, best).trim(), b = t.slice(best + 1).trim();
  return [...cutSub(a), ...cutSub(b)];
}
function splitSubs(lines) {
  const out = [];
  lines.forEach(([k0, txt], i) => {
    const parts = cutSub(txt); if (parts.length === 1) { out.push([k0, txt]); return; }
    const nx = i + 1 < lines.length ? lines[i + 1][0] : k0 + 1.5 * parts.length, w = (nx - k0) / parts.length;
    parts.forEach((p, j) => out.push([j ? k0 + w * j : k0, p]));
  });
  return out;
}
function say(k, lines, raw = false) {
  lines = splitSubs(lines);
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
  const m = new RegExp(EPNO.replace('.', '\\.') + '\\.(\\d+)').exec(label || ''); if (!m) return;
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
  if (en) put(key + 'e', TM(en), { x: anchor === 'l' ? x + size * zh.length + 20 : x, y: anchor === 'l' ? y + 2 : y + size * 0.95, size: size * 0.66, weight: 700, color: C.ink2, a, anchor });   // 中英文同一行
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
// 式子一行一行写：整块移到新的一行 → 原地合并 → 出结果（2026-12-26 从技能 2 搬来）
const sp = (key, cls) => { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; };
const eqA = (k, tg) => k < Q(tg) ? 0 : Math.max(0.002, ease.outCubic(seg(k, Q(tg) + 2.4, Q(tg) + 3.1)));   // 式子移到位时，等号才出现
/** 一行式子分成几块：默认直接出现；fly = 数字从源头飞来，括号跟着浮出来；tg = 等 fold 把式子移到位 */
function row(k, key, parts, o) {
  const st = Math.min(...parts.map(p => p.tg != null ? Q(p.tg) : p.fly ? Q(p.T) - FD : Q(p.T)));
  parts.forEach(p => Q(p.T));
  if (k < st) return;
  put(key, '$' + parts.map((p, i) => hc('gg' + i, p.tx)).join('') + '$', { size: 48, color: C.ink, ...o, a: o.a ?? 1 });
  parts.forEach((p, i) => { const a = p.tg != null ? (i ? eqA(k, p.tg) : A(k, p.tg)) : p.fly ? ease.inOutSine(seg(k, Q(p.T) - 2, Q(p.T) - 0.2)) : ease.outCubic(seg(k, Q(p.T), Q(p.T) + 0.4)); slots(key, 'gg' + i).forEach(t => { t.el.style.opacity = a; }); });
}
/** 一批数字从 [源节点, 源格子] 慢慢移到目标格子；颜色不变；[目标格, 源节点(或 [节点,格子] 列表), 源格, 字, 起飞字] */
function flyN(k, dst, T, list, o = {}) {
  list.forEach(([dc, sk, sc, tx, ft], n) => {
    const src = Array.isArray(sk) ? sk.map(([a, b]) => sp(a, b)) : sp(sk, sc);
    land(k, dst, dc, src, tx, T, { d: FD, size: 48, arc: 0, ...o, fromTex: ft, silent: n > 0 });
  });
  cue(dst + '-fly' + T, 'whoosh', k >= Q(T) - FD && k < Q(T) - FD + 0.3);
}
/** 术语标签：中英文排在同一行（行距才能处处一样） */
function term1(key, zh, en, x, y, a, size = 40) {
  put(key, TM(zh), { x, y, size, weight: 900, color: C.ink, a });
  put(key + 'e', TM(en), { x: x + size * zh.length + 24, y: y + 2, size: size * 0.66, weight: 700, color: C.ink2, a });
}
/** 一串推导：每一步先把上一行整块移到新的一行，再原地变成这一行。
 *  L = [{ T, pre, tok: {格子: tex}, f: h => 整行 tex, from: {格子: 源格子|[源格子…]}, br, ops, x, y }]；第一行直接出现。 */
const mkTx = l => { const h = {}; for (const c in l.tok) h[c] = hc(c, l.tok[c]); return l.f(h); };
function mvChain(k, id, L, o = {}) {
  L.forEach((l, n) => { if (l.skip) return;
    const key = id + n, size = l.size ?? o.size ?? 46, TG = l.TG ?? l.T - 3.4, pre = l.pre ?? '=\\;';
    row(k, key, [{ T: l.T, tg: n ? TG : undefined, tx: pre }, { T: l.T, tg: undefined, tx: hc('R', mkTx(l)) }], { x: l.x ?? o.x, y: l.y ?? o.y0 + n * o.dy, size, a: l.a ?? o.a });
    if (!n) return;
    slots(key, 'gg0').forEach(t => { t.el.style.opacity = eqA(k, TG); }); slots(key, 'gg1').forEach(t => { t.el.style.opacity = 1; });
    const p = L[l.prev ?? n - 1], map = [];
    for (const c in l.tok) {
      const s = l.from?.[c] ?? (c in p.tok ? c : null);
      if (s == null) { boxIn(key, c, k, Q(l.T) - 1.2, Q(l.T)); continue; }
      const S = Array.isArray(s) ? s : [s], ft = S.map(q => p.tok[q]);
      map.push([c, S, l.tok[c], ft.every(f => f === l.tok[c]) ? undefined : ft]);
    }
    fold(k, { key: id + 'g' + n, src: [id + (l.prev ?? n - 1), 'R'], dst: [key, 'R'], tex: mkTx(p), size, TG, T: l.T, map, br: l.br, ops: l.ops });
  });
}
/** 2×2 矩阵的 tex（元素可带格子） */
const m2x = (a, b, c, d) => `\\begin{bmatrix}${a}&${b}\\\\${c}&${d}\\end{bmatrix}`;
const v2x = (a, b) => `\\begin{bmatrix}${a}\\\\${b}\\end{bmatrix}`;
// ════════════════════════════════════════════════════════════════
// 4.1 矩阵运算 —— 主线：S（推一下）和 R（转 90°），整集都在这两个矩阵上讲
const EPNO = '4.1';
const KPN = { 1: ['矩阵记号与特殊矩阵', 'Matrix Notation & Special Matrices'], 2: ['矩阵加法与数乘', 'Matrix Addition & Scalar Multiplication'],
  3: ['矩阵乘法', 'Matrix Multiplication'], 4: ['线性变换的复合 = 矩阵乘积', 'Composition = Matrix Product'], 5: ['乘法的性质', 'Properties of Matrix Multiplication'],
  6: ['矩阵的幂', 'Powers of a Matrix'], 7: ['转置', 'Transpose'], 8: ['三角矩阵', 'Triangular Matrices'], 9: ['对称矩阵与反对称矩阵', 'Symmetric & Skew-Symmetric Matrices'], 10: ['迹', 'Trace'] };
// ── 2×2 小工具
const mm = (A, B) => A.map((r, i) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const madd = (A, B) => A.map((r, i) => r.map((v, j) => v + B[i][j]));
const msc = (c, A) => A.map(r => r.map(v => c * v));
const mT = A => A[0].map((_, j) => A.map(r => r[j]));
const mv = (A, x) => A.map(r => r.reduce((s, v, k) => s + v * x[k], 0));
const I2 = [[1, 0], [0, 1]], O2 = [[0, 0], [0, 0]];
const SM = [[1, 1], [0, 1]];            // S：推一下（水平错切）
const RM = [[0, -1], [1, 0]];           // R：逆时针转 90°
const RS = mm(RM, SM), SR = mm(SM, RM); // [[0,-1],[1,1]]、[[1,-1],[1,0]]
const shear = u => [[1, u], [0, 1]];
const rot = u => { const c = Math.cos(u * Math.PI / 2), s = Math.sin(u * Math.PI / 2); return [[c, -s], [s, c]]; };
const lerpM = (A, B, u) => A.map((r, i) => r.map((v, j) => lerp(v, B[i][j], u)));
const fmtN = v => { if (typeof v === 'string') return v; const r = Math.round(v * 1000) / 1000; if (Math.abs(r - 0.5) < 1e-9) return '\\tfrac12'; if (Math.abs(r + 0.5) < 1e-9) return '-\\tfrac12'; return String(r === 0 ? 0 : r); };
// 颜色：S 金、R 青；e₁ 的像金、e₂ 的像青
const CS = C.goldD, CR = C.cyanD, CE1 = C.gold, CE2 = C.cyan;

/** 一个矩阵：每个数单独一个节点（键 key+i_j），可被代入；返回格子位置和括号范围 */
function mat(key, rows, cx, cy, o = {}) {
  const size = o.size ?? 46, cw = o.cw ?? size * 1.75, rh = o.rh ?? size * 1.4, n = rows.length, m = rows[0].length, a = o.a ?? 1;
  const x0 = cx - (m - 1) * cw / 2, y0 = cy - (n - 1) * rh / 2;
  const cell = (i, j) => [x0 + j * cw, y0 + i * rh];
  rows.forEach((r, i) => r.forEach((v, j) => {
    const s = fmtN(v), neg = s.startsWith('-') && !s.includes('frac'), ca = (o.ca ? o.ca(i, j) : 1) * a;
    const [x, y] = cell(i, j);
    if (ca > 0.001) put(`${key}${i}_${j}`, '$' + hc('m', s) + '$', { x: x - (neg ? 0.39 * size : 0), y, size, color: o.col ? o.col(i, j) : (o.color ?? C.ink), a: ca, anchor: 'c', k: o.k ? o.k(i, j) : undefined, o: o.k ? [x, y] : undefined, layer: o.layer });
    else hide(`${key}${i}_${j}`);
  }));
  const negL = rows.some(r => { const s = fmtN(r[0]); return s.startsWith('-') && !s.includes('frac'); }) ? 0.3 * size : 0;
  const l = x0 - cw / 2 - (o.padL ?? 6) - negL, r = x0 + (m - 1) * cw + cw / 2 + (o.padR ?? 6), t = y0 - rh / 2 - 4, b = y0 + (n - 1) * rh + rh / 2 + 4;
  const ba = (o.ba ?? 1) * a;
  if (ba > 0.001 && !o.noBr) bracketsC(l, r, t, b, ba, o.brCol);
  return { cell, l, r, t, b, cx, cy, cw, rh };
}
function bracketsC(x0, x1, y0, y1, a = 1, col = C.ink) {
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.lineCap = 'square';
  ctx.beginPath(); ctx.moveTo(x0 + 14, y0); ctx.lineTo(x0, y0); ctx.lineTo(x0, y1); ctx.lineTo(x0 + 14, y1);
  ctx.moveTo(x1 - 14, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 - 14, y1); ctx.stroke(); ctx.restore();
  reg({ kind: 'seg', x0, y0, x1: x0, y1, w: 6 }); reg({ kind: 'seg', x0: x1, y0, x1, y1, w: 6 });
}
/** 矩阵名字（大写字母），放在矩阵左边 */
const nm = (key, s, x, y, col, a = 1, size = 50) => put(key, '$' + s + '$', { x, y, size, color: col, a, anchor: 'r', weight: 700 });

// ── 二维网格：M 是当前的变换；原网格淡淡留着，变换后的网格画成中蓝；F 字看出方向
const FPOLY = [[0.2, 0], [0.65, 0], [0.65, 0.9], [1.25, 0.9], [1.25, 1.3], [0.65, 1.3], [0.65, 1.6], [1.6, 1.6], [1.6, 2.05], [0.2, 2.05]];
function plane(key, M, o = {}) {
  const cx = o.cx ?? 1420, cy = o.cy ?? 600, u = o.u ?? 92, rc = o.rect ?? [1010, 240, 820, 640], a = o.a ?? 1;
  const P = v => [cx + u * (M[0][0] * v[0] + M[0][1] * v[1]), cy - u * (M[1][0] * v[0] + M[1][1] * v[1])];
  const P0 = v => [cx + u * v[0], cy - u * v[1]];
  if (a <= 0.001) return { P, P0 };
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(...rc);
  ctx.beginPath(); ctx.rect(...rc); ctx.clip();
  const N = 14;
  // 原来的网格（淡）
  ctx.strokeStyle = C.midL; ctx.lineWidth = 1.3; ctx.beginPath();
  for (let i = -N; i <= N; i++) { let p = P0([i, -N]), q = P0([i, N]); ctx.moveTo(...p); ctx.lineTo(...q); p = P0([-N, i]); q = P0([N, i]); ctx.moveTo(...p); ctx.lineTo(...q); }
  ctx.stroke();
  // 变换后的网格
  if (!o.noGrid) {
    ctx.strokeStyle = C.mid; ctx.globalAlpha = a * 0.55; ctx.lineWidth = 1.8; ctx.beginPath();
    for (let i = -N; i <= N; i++) { if (!i) continue; let p = P([i, -N]), q = P([i, N]); ctx.moveTo(...p); ctx.lineTo(...q); p = P([-N, i]); q = P([N, i]); ctx.moveTo(...p); ctx.lineTo(...q); }
    ctx.stroke(); ctx.globalAlpha = a;
    ctx.strokeStyle = C.tone; ctx.lineWidth = 2.6; ctx.beginPath();
    let p = P([0, -N]), q = P([0, N]); ctx.moveTo(...p); ctx.lineTo(...q); p = P([-N, 0]); q = P([N, 0]); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke();
  }
  // 坐标轴（不动）
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.globalAlpha = a * 0.75; ctx.beginPath();
  ctx.moveTo(rc[0], cy); ctx.lineTo(rc[0] + rc[2], cy); ctx.moveTo(cx, rc[1]); ctx.lineTo(cx, rc[1] + rc[3]); ctx.stroke(); ctx.globalAlpha = a;
  // 幽灵 F（对比用）
  for (const g of o.ghosts || []) if (g.a > 0.001) fShape(v => [cx + u * (g.M[0][0] * v[0] + g.M[0][1] * v[1]), cy - u * (g.M[1][0] * v[0] + g.M[1][1] * v[1])], g.col, a * g.a, g.dash);
  if (!o.noF) fShape(P, o.fCol ?? C.gold, a * (o.fa ?? 1));
  ctx.restore();
  // 边框：一条淡蓝细线
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.strokeRect(...rc); ctx.restore();
  reg({ kind: 'rect', x: rc[0], y: rc[1], w: rc[2], h: rc[3], inset: 3, outset: 2 });
  put(key + 'x1', '$x_1$', { x: rc[0] + rc[2] - 26, y: cy + 30, size: 32, color: C.ink, a, anchor: 'c', extra: LB });
  put(key + 'x2', '$x_2$', { x: cx - 30, y: rc[1] + 26, size: 32, color: C.ink, a, anchor: 'c', extra: LB });
  return { P, P0 };
}
function fShape(P, col, a, dash) {
  if (a <= 0.001) return;
  const q = FPOLY.map(P);
  ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath();
  if (dash) { ctx.setLineDash([10, 8]); ctx.strokeStyle = col; ctx.lineWidth = 3.5; ctx.stroke(); }
  else { ctx.globalAlpha = a * 0.85; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.restore();
}
/** 向量箭头 + 端点旁的小牌子（数字可以从牌子飞走） */
function vArrow(pl, v, col, a = 1, w = 6) { if (a <= 0.001) return; const o = pl.P0([0, 0]), q = pl.P0(v); if (Math.hypot(q[0] - o[0], q[1] - o[1]) < 4) return; arrow(o, q, col, w, a); }
function vTag(key, pl, v, txt, off, col, a = 1, size = 34) {
  if (a <= 0.001) { hide(key); return null; }
  const q = pl.P0(v), x = q[0] + off[0], y = q[1] + off[1];
  const n = put(key, txt, { x, y, size, color: col, a, anchor: 'c', weight: 700 });
  const [w, h] = sizeOf(n);
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x - w / 2 - 12, y - h / 2 - 8, w + 24, h + 16, 10); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - w / 2 - 12, y: y - h / 2 - 8, w: w + 24, h: h + 16, inset: 3, outset: 2 });
  return n;
}
const cvec = (a, b, cls = 'v') => `\\begin{bmatrix}${hc(cls + '0', fmtN(a))}\\\\${hc(cls + '1', fmtN(b))}\\end{bmatrix}`;
/** 一行讲解文字（左边），整句直接出现 */
function line(key, html, x, y, a, o = {}) { return put(key, html, { x, y, size: o.size ?? 40, weight: o.w ?? 700, color: o.color ?? C.ink, a, anchor: o.anchor ?? 'l', dy: o.dy ?? 0, extra: o.extra ?? '' }); }
/** 格子荧光：盖住 mat() 的某些格子 */
function cellsHL(G, list, col, k, a = 0.4, pad = 6) {
  if (k <= 0) return;
  const xs = list.map(([i, j]) => G.cell(i, j)), x0 = Math.min(...xs.map(p => p[0])) - G.cw / 2 + pad, x1 = Math.max(...xs.map(p => p[0])) + G.cw / 2 - pad;
  const y0 = Math.min(...xs.map(p => p[1])) - G.rh / 2 + pad, y1 = Math.max(...xs.map(p => p[1])) + G.rh / 2 - pad;
  hl(x0, y0, x1, y1, col, k, a);
}
/** 下划直线（关键词） */
function underline(n, cls, u, col = C.gold, dy = 42) {
  if (!n || u <= 0) return; const el = n.querySelector('.' + cls); if (!el) return;
  const r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
  const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * u;
  ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, cy + dy); ctx.lineTo(x1, cy + dy); ctx.stroke(); ctx.restore();
}

// ════════════════════════════════════════════════════════════════
// 镜头
/** Hook：网格上一个 F。先推一下，再转一下。演示往右移，左边出问题 */
function hook(t, k) {
  bgManga();
  const MV = 10, mvu = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const sh = ease.inOutCubic(seg(k, Q(2.5), Q(2.5) + 1.6)), ro = ease.inOutCubic(seg(k, Q(6), Q(6) + 1.8));
  const M = mm(rot(ro), shear(sh));
  const cx = lerp(960, 1420, mvu), rc = [cx - 420, 160, 840, 760];
  const pl = plane('hk', M, { cx, cy: 560, u: 80, rect: rc, a: ease.outCubic(seg(k, 0, 0.4)) });
  cue('hk-sh', 'whoosh', sh > 0 && k < Q(2.5) + 0.3); cue('hk-ro', 'whoosh', ro > 0 && k < Q(6) + 0.3);
  const ta = (u0, u1) => A(k, u0) * OUT(k, u1);
  // 动作名字贴在 F 旁边
  put('hk-l1', '推', { x: cx + 250, y: 300, size: 60, weight: 900, color: C.goldD, a: ta(2.5, 5.5), anchor: 'c', extra: LB });
  put('hk-l2', '转', { x: cx - 250, y: 300, size: 60, weight: 900, color: C.cyanD, a: ta(6, MV), anchor: 'c', extra: LB });
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(110, 400 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '先推一下，再转一下', { x: 158, y: 400, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `能不能<span class="hk-key" style="color:${C.orangeD}">一步</span>到位？`, { x: 158, y: 496, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  underline(n2, 'hk-key', ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4)));
  say(k, [[0, '一张网格，上面画了个 F'], [2.5, '先把整个平面往右推一下'], [6, '再转 90 度'],
    [MV, '两个动作，能不能合成一个矩阵，一步到位？']]);
  frame();
}

/** 标题：深色背景，片名从中间出现、慢慢变大，2 小节 */
function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = EPNO + ' ' + EPZH, en = EPEN;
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
  say(k, [[0, EPNO + '，' + EPZH]]);
  frame(TRANS.f);
}
const EPZH = '矩阵运算', EPEN = 'Matrix Operations';

/** 4.1.1 记号：“推”的矩阵 S 从网格上读出来；m×n；第 i 行第 j 列 */
const ML = [430, 560];   // 左边主矩阵的位置
function note(t, k) {
  bgManga(); BIG();
  head('n', '— 4.1.1');
  const sh = ease.inOutCubic(seg(k, Q(1.5), Q(1.5) + 1.4));
  const pl = plane('pn', shear(sh), { fa: 0.3 });
  const ea = A(k, 0.5);
  vArrow(pl, [1, 0], CE1, ea); vArrow(pl, [sh, 1], CE1, ea);
  cue('n-sh', 'whoosh', sh > 0 && k < Q(1.5) + 0.3);
  const ta = A(k, 3.5);
  vTag('n-t1', pl, [1, 0], '$' + cvec(1, 0, 'a') + '$', [60, 80], C.goldD, ta, 38);
  vTag('n-t2', pl, [1, 1], '$' + cvec(1, 1, 'b') + '$', [-90, -60], C.goldD, ta, 38);
  put('n-e1', '$e_1$', { x: pl.P0([0.5, 0])[0], y: pl.P0([0.5, 0])[1] + 34, size: 32, color: C.goldD, a: ea * OUT(k, 3.5), anchor: 'c', extra: LB });
  put('n-e2', '$e_2$', { x: pl.P0([0, 0.5])[0] - 34, y: pl.P0([0, 0.5])[1], size: 32, color: C.goldD, a: ea * OUT(k, 1.5), anchor: 'c', extra: LB });
  // 两个像飞到左边，拼成 S
  const FL = 7;
  const G = mat('nS', SM, ML[0], ML[1], { size: 60, cw: 110, rh: 90, color: CS, ba: ease.inOutCubic(seg(k, Q(FL) - 1.4, Q(FL))), ca: () => k >= Q(FL) - 2 ? 1 : 0 });
  [0, 1].forEach(i => { land(k, `nS${i}_0`, 'm', slotC('n-t1', 'a' + i), fmtN(SM[i][0]), FL, { d: 2, size: 34, from: C.goldD, silent: i > 0 }); land(k, `nS${i}_1`, 'm', slotC('n-t2', 'b' + i), fmtN(SM[i][1]), FL, { d: 2, size: 34, from: C.goldD, silent: true }); });
  nm('nSn', 'S =', G.l - 22, ML[1], C.ink, A(k, FL));
  // 行、列
  const rw = RV(k, 10.5, 0.5) * OUT(k, 13.5);
  cellsHL(G, [[0, 0], [0, 1]], C.midL, rw, 0.7); cellsHL(G, [[1, 0], [1, 1]], C.midL, RV(k, 11.3, 0.5) * OUT(k, 13.5), 0.7);
  line('n-r', '2 行', G.r + 40, ML[1] - 45, A(k, 10.5) * OUT(k, 13.5), { color: C.ink2 });
  const cl = RV(k, 12.2, 0.5) * OUT(k, 13.5);
  cellsHL(G, [[0, 0], [1, 0]], C.gold, cl, 0.35); cellsHL(G, [[0, 1], [1, 1]], C.gold, RV(k, 12.8, 0.5) * OUT(k, 13.5), 0.35);
  line('n-c', '2 列', G.r + 40, ML[1] + 45, A(k, 12.2) * OUT(k, 13.5), { color: C.ink2 });
  const da = A(k, 13.5);
  put('n-dim', `$S$ 是 ${TM('2×2 矩阵')}`, { x: 140, y: 790, size: 42, weight: 900, color: C.ink, a: da });
  put('n-dim2', `$m$ 行 $n$ 列：${TM('m×n 矩阵')}`, { x: 140, y: 855, size: 36, weight: 700, color: C.ink2, a: A(k, 15.5) });
  // 第 1 行第 2 列
  const e12 = RV(k, 18.5, 0.6);
  cellsHL(G, [[0, 0], [0, 1]], C.midL, e12 * OUT(k, 24), 0.8); cellsHL(G, [[0, 1], [1, 1]], C.cyan, RV(k, 19.3, 0.6) * OUT(k, 24), 0.3);
  ring(G.cell(0, 1)[0], G.cell(0, 1)[1], 46, C.violetD, A(k, 20.5) * OUT(k, 24));
  const sa = A(k, 20.5) * OUT(k, 24);
  put('n-s12', `$s_{12} = 1$`, { x: 140, y: 300, size: 50, color: C.ink, a: sa });
  put('n-s12b', '第 1 行、第 2 列', { x: 360, y: 300, size: 34, weight: 700, color: C.ink2, a: sa });
  put('n-gen', '$s_{ij}$ = 第 $i$ 行、第 $j$ 列的数', { x: 140, y: 300, size: 42, weight: 700, color: C.ink, a: A(k, 24.5) });
  say(k, [[0, '两个轴上各取一格长的箭头：e₁ 和 e₂'], [1.5, '推一下：e₁ 没动，e₂ 被推到了 1,1'], [FL - 2, '把这两个落点并排一放，就是“推”的矩阵 S'],
    [10.5, '横着数，2 行'], [12.2, '竖着数，2 列'], [13.5, '所以 S 叫 2×2 矩阵，先说行数再说列数'], [15.5, 'm 行 n 列的，就叫 m×n 矩阵'],
    [18.5, '第 1 行和第 2 列交叉的那个数'], [20.5, '记作 s 一二，下标先写行再写列'], [24.5, '一般地，s i j 就是第 i 行第 j 列的数']]);
  frame();
}
/** 量公式里某个格子（\htmlClass）的中心，作为飞行起点 */
function slotC(key, cls) { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; }
// ════════════════════════════════════════════════════════════════
/** 一个“术语槽”：左下角，一次只放一个术语 */
const TERMY = 800;
/** 公式（左对齐） */
const fm = (key, html, x, y, a, o = {}) => put(key, html, { x, y, size: o.size ?? 44, color: o.color ?? C.ink, a, anchor: o.anchor ?? 'l', weight: o.w ?? 500, layer: o.layer });
/** 快速乘法：结果一格一拍弹出来，同时高亮左边那一行和右边那一列（同一种计算第二次出现时用） */
function mulPop(k, GA, GB, key, n, m, inner, k0, step = 1.2) {
  const tOf = (i, j) => k0 + (i * m + j) * step;
  const ca = (i, j) => (k >= Q(tOf(i, j)) - 1e-6 ? 1 : 0);
  const pk = (i, j) => 1 + 0.25 * tri(seg(k, Q(tOf(i, j)), Q(tOf(i, j)) + 0.5));
  const draw = () => {
    let cur = null; for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (k >= Q(tOf(i, j)) - 0.5) cur = [i, j];
    if (!cur) return; const a = OUT(k, tOf(n - 1, m - 1) + 1.2); if (a <= 0) return;
    const [i, j] = cur;
    cellsHL(GA, Array.from({ length: inner }, (_, c) => [i, c]), C.midL, 1, 0.75 * a);
    cellsHL(GB, Array.from({ length: inner }, (_, r) => [r, j]), C.cyan, 1, 0.3 * a);
    for (let i2 = 0; i2 < n; i2++) for (let j2 = 0; j2 < m; j2++) cue(key + 'pop' + i2 + j2, 'tick', k >= Q(tOf(i2, j2)) && k < Q(tOf(i2, j2)) + 0.3);
  };
  return { ca, pk, draw, end: tOf(n - 1, m - 1), ba: A(k, k0, 0.3) };
}

/** 4.1.1 特殊矩阵：主对角线 → 对角矩阵（沿轴拉伸）→ 单位矩阵（不动）→ 零矩阵（压成一点） */
const DM = [[3, 0], [0, 2]];
function special(t, k) {
  bgManga(); BIG();
  head('sp', '— 4.1.1');
  const T1 = 14, T2 = 32;
  const toI = ease.inOutCubic(seg(k, Q(T1), Q(T1) + 1)), toO = ease.inOutCubic(seg(k, Q(T2), Q(T2) + 1));
  const Mx = k < Q(T2) ? lerpM(DM, I2, toI) : lerpM(I2, O2, toO);
  const ga = ease.inOutCubic(seg(k, Q(6), Q(6) + 1.4));
  const Mg = k < Q(T1) ? lerpM(I2, DM, ga) : Mx;
  const pl = plane('psp', Mg, { u: 70, cy: 660 });
  const ea = A(k, 6);
  vArrow(pl, mv(Mg, [1, 0]), CE1, ea); vArrow(pl, mv(Mg, [0, 1]), CE2, ea);
  cue('sp-g', 'whoosh', ga > 0 && k < Q(6) + 0.3);
  const tg = A(k, 8) * OUT(k, T1);
  vTag('sp-t1', pl, [3, 0], '$' + cvec(3, 0) + '$', [0, 80], C.goldD, tg, 36); vTag('sp-t2', pl, [0, 2], '$' + cvec(0, 2) + '$', [-90, 0], C.cyanD, tg, 36);
  if (k >= Q(T2) + 1) { dotAt(pl.P0([0, 0]), C.gold, 10); }
  const vals = Mx.map(r => r.map(v => Math.round(v * 100) / 100));
  const shown = k < Q(T1) ? DM : k < Q(T2) ? (toI < 0.5 ? DM : I2) : (toO < 0.5 ? I2 : O2);
  const swk = (k >= Q(T1) && k < Q(T1) + 1) || (k >= Q(T2) && k < Q(T2) + 1);
  const G = mat('spD', shown, ML[0], 340, { size: 60, cw: 110, rh: 90, a: A(k, 0), k: (i, j) => swk ? 1 + 0.25 * tri(seg(k, k < Q(T2) ? Q(T1) : Q(T2), (k < Q(T2) ? Q(T1) : Q(T2)) + 1)) : 1 });
  const nmS = k < Q(T1) ? 'D =' : k < Q(T2) ? 'I =' : 'O =';
  nm('spn', nmS, G.l - 22, 340, C.ink, A(k, 0));
  cue('sp-toI', 'pop', k >= Q(T1) && k < Q(T1) + 0.3); cue('sp-toO', 'pop', k >= Q(T2) && k < Q(T2) + 0.3);
  // 主对角线：一条斜的荧光带
  const dg = RV(k, 1.5, 0.8) * (k < Q(T2) ? 1 : OUT(k, T2 + 3));
  if (dg > 0) { const p = G.cell(0, 0), q = G.cell(1, 1); ctx.save(); ctx.globalAlpha = 0.45; ctx.strokeStyle = C.gold; ctx.lineWidth = 64; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p[0] - 10, p[1] - 10); ctx.lineTo(lerp(p[0] - 10, q[0] + 10, dg), lerp(p[1] - 10, q[1] + 10, dg)); ctx.stroke(); ctx.restore(); }
  const z = RV(k, 4, 0.5) * OUT(k, T1);
  ring(G.cell(0, 1)[0], G.cell(0, 1)[1], 40, C.ink2, z, 3); ring(G.cell(1, 0)[0], G.cell(1, 0)[1], 40, C.ink2, z, 3);
  const tA = (u0, u1) => A(k, u0) * OUT(k, u1);
  term('sp-md', '主对角线', 'main diagonal', 140, TERMY, tA(1.5, 4));
  term('sp-dg', '对角矩阵', 'diagonal matrix', 140, TERMY, tA(4, T1));
  line('sp-dx', '只沿坐标轴拉伸：x₁ 方向 ×3，x₂ 方向 ×2', 140, 490, tA(8, T1), { size: 40, color: C.ink2 });
  term('sp-id', '单位矩阵', 'identity matrix', 140, TERMY, tA(T1 + 1, T2));
  line('sp-ix', '什么都不动', 140, 490, tA(T1 + 1.5, T1 + 5), { size: 40, color: C.ink2 });
  // 证明 Ix = x：两列从 I 里飞出来
  const PF = T1 + 5, pa = A(k, PF) * OUT(k, T2);
  if (pa > 0) {
    const X1 = 'x_1', X2 = 'x_2';
    row(k, 'spq0', [{ T: PF, tx: `I${v2x(X1, X2)}=\\;` }, { T: PF + 2, fly: 1, tx: hc('R', `${hc('a', X1)}${v2x(hc('i00', '1'), hc('i10', '0'))}+${hc('b', X2)}${v2x(hc('i01', '0'), hc('i11', '1'))}`) }], { x: 120, y: 525, size: 44, a: pa });
    [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([i, j]) => land(k, 'spq0', `i${i}${j}`, ctr(`spD${i}_${j}`), String(I2[i][j]), PF + 2, { d: 2, size: 60, silent: i + j > 0 }));
    mvChain(k, 'spq', [{ T: -1, tok: { a: X1, b: X2, i00: '1', i10: '0', i01: '0', i11: '1' }, f: h => `${h.a}${v2x(h.i00, h.i10)}+${h.b}${v2x(h.i01, h.i11)}`, skip: 1 },
      { T: PF + 5.6, x: 120, y: 660, tok: { p: '1', a: X1, q: '0', b: X2, r: '0', c: X1, s: '1', d: X2 }, f: h => v2x(`${h.p}\\,${h.a}+${h.q}\\,${h.b}`, `${h.r}\\,${h.c}+${h.s}\\,${h.d}`), from: { p: 'i00', q: 'i01', r: 'i10', s: 'i11', c: 'a', d: 'b' } },
      { T: PF + 9.4, x: 470, y: 660, tok: { a: X1, b: X2 }, f: h => v2x(h.a, h.b), from: { a: ['p', 'a', 'q', 'b'], b: ['r', 'c', 's', 'd'] } }], { size: 44, a: pa });
  }
  term('sp-zo', '零矩阵', 'zero matrix', 140, TERMY, A(k, T2 + 1));
  line('sp-zx', '整个平面压成原点一个点', 140, 490, A(k, T2 + 1.5), { size: 40, color: C.ink2 });
  say(k, [[0, '下面认识几个长相特别的矩阵'], [1.5, '从左上到右下这一斜排，叫主对角线'], [4, '主对角线以外全是 0 的，叫对角矩阵'],
    [6, '它对平面做了什么？'], [8, 'e₁ 变成 3 倍，e₂ 变成 2 倍：只沿坐标轴拉伸，不歪'],
    [T1, '对角线全换成 1'], [T1 + 1, '这个叫单位矩阵，记作 I'], [T1 + 1.5, '网格一动不动'],
    [PF, '为什么？I 乘 x，就是用 x₁、x₂ 去组合 I 的两列'], [PF + 2.2, '合成一列：第 1 个数是 1 个 x₁ 加 0 个 x₂'], [PF + 6, '第 2 个数同理。组合回来还是 x 自己'], [PF + 9.6, 'I 就像数字里的 1，乘谁都不变'],
    [T2, '再把 1 也换成 0'], [T2 + 1, '全是 0 的叫零矩阵，记作 O'], [T2 + 1.5, '不管 x 是谁，0 倍加 0 倍都是 0：整个平面被压成一个点']]);
  frame();
}

/** 4.1.2 加法：R 从网格读出来；S + R 同位置相加；为什么：(S+R)x = Sx + Rx */
const MY = 430;
const PX = [250, 400, 545, 690, 835];   // S、+、R、=、结果
function add(t, k) {
  bgManga(); BIG();
  head('ad', '— 4.1.2');
  const ro = ease.inOutCubic(seg(k, Q(1), Q(1) + 1.4));
  const PH = 18;   // 第二阶段：网格换成 x = [1,1] 的箭头
  const pl = plane('pad', k < Q(PH) ? rot(ro) : I2, { fa: k < Q(PH) ? 0.3 : 0, noGrid: k >= Q(PH) });
  const ea = A(k, 0.5) * OUT(k, PH - 0.5);
  vArrow(pl, mv(rot(ro), [1, 0]), C.cyan, ea); vArrow(pl, mv(rot(ro), [0, 1]), C.cyan, ea);
  cue('ad-ro', 'whoosh', ro > 0 && k < Q(1) + 0.3);
  const ta = A(k, 2.5) * OUT(k, PH - 0.5);
  vTag('ad-t1', pl, [0, 1], '$' + cvec(0, 1, 'a') + '$', [70, -20], CR, ta, 36);
  vTag('ad-t2', pl, [-1, 0], '$' + cvec(-1, 0, 'b') + '$', [-10, 90], CR, ta, 36);
  const Y = [330, 460, 590, 720, 850], X = 120, FL = 5, G = P_, B_ = V_;
  // 第 1 行：S + R
  const TA = { a: G('1'), b: G('1'), c: G('0'), d: G('1'), e: B_('0'), f: B_('-1'), g: B_('1'), h: B_('0') };
  const F1 = h => `${m2x(h.a, h.b, h.c, h.d)}+${m2x(h.e, h.f, h.g, h.h)}`;
  const H1 = {}; for (const c in TA) H1[c] = hc(c, TA[c]);
  row(k, 'adc0', [{ T: 0, tx: '\\phantom{=\\;}' }, { T: 0, tx: hc('R', `${hc('sm', m2x(H1.a, H1.b, H1.c, H1.d))}${hc('op', '+')}${hc('rm', m2x(H1.e, H1.f, H1.g, H1.h))}`) }], { x: X, y: Y[0], size: 48 });
  boxIn('adc0', 'op', k, Q(7) - 0.4, Q(7)); boxIn('adc0', 'rm', k, Q(FL) - 2, Q(FL));
  [['e', 'ad-t1', 'a0'], ['g', 'ad-t1', 'a1'], ['f', 'ad-t2', 'b0'], ['h', 'ad-t2', 'b1']].forEach(([c, n, s], i) => land(k, 'adc0', c, slotC(n, s), TA[c], FL, { d: 2, size: 36, silent: i > 0 }));
  const lab = (key, cls, s, c, a) => { const p = sp('adc0', cls); if (p) put(key, `$${s}$`, { x: p[0], y: Y[0] - 82, size: 38, color: c, a, anchor: 'c' }); };
  lab('ad-nS', 'sm', 'S', CS, 1); lab('ad-nR', 'rm', 'R', CR, A(k, FL));
  // 第 2 行：整块移下来，并成一个矩阵，再算
  mvChain(k, 'adc', [{ T: -1, skip: 1, tok: TA, f: F1 },
    { T: 12, x: X, y: Y[1], tok: TA, f: h => m2x(`${h.a}+${h.e}`, `${h.b}+(${h.f})`, `${h.c}+${h.g}`, `${h.d}+${h.h}`), br: [0, -1, -1, 3], ops: [0, 0, 0, 0] },
    { T: 16, x: X + 472, y: Y[1], tok: { p: '1', q: '0', r: '1', s: '1' }, f: h => m2x(h.p, h.q, h.r, h.s), br: [0, 3], from: { p: ['a', 'e'], q: ['b', 'f'], r: ['c', 'g'], s: ['d', 'h'] } }], { size: 48 });
  // 为什么：x = [1,1]，Sx + Rx 首尾相接 = (S+R)x
  const W0 = PH + 0.5, xa = A(k, W0);
  const sx = mv(SM, [1, 1]), rx = mv(RM, [1, 1]);
  if (k >= Q(PH)) {
    const u1 = RV(k, W0 + 1, 1), u2 = RV(k, W0 + 2.5, 1), u3 = RV(k, W0 + 4, 1), u4 = RV(k, W0 + 8, 1);
    vArrow(pl, [1, 1], C.ink2, xa * OUT(k, W0 + 1, 0.6), 5);
    vTag('ad-x', pl, [1, 1], '$x$', [40, -30], C.ink2, xa * OUT(k, W0 + 1, 0.6), 36);
    vArrow(pl, [sx[0] * u1, sx[1] * u1], C.gold, u1 > 0 ? 1 : 0);
    if (u2 > 0) { const o = pl.P0(sx), q = pl.P0([sx[0] + rx[0] * u2, sx[1] + rx[1] * u2]); arrow(o, q, C.cyan, 6, 1); }
    vTag('ad-sx', pl, sx, '$Sx$', [60, 10], CS, A(k, W0 + 1), 36);
    vTag('ad-rx', pl, [sx[0] + rx[0] / 2, sx[1] + rx[1] / 2], '$Rx$', [72, -26], CR, A(k, W0 + 2.5), 36);
    if (u3 > 0) { const o = pl.P0([0, 0]), q = pl.P0([1 * u3, 2 * u3]); ctx.save(); ctx.setLineDash([10, 8]); ctx.strokeStyle = C.violetD; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(...o); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }
    if (u4 > 0) arrow(pl.P0([0, 0]), pl.P0([u4, 2 * u4]), C.violet, 7, 1);
    vTag('ad-sum', pl, [1, 2], '$(S+R)x$', [-110, -10], C.violetD, A(k, W0 + 8), 36);
    cue('ad-match', 'ding', k >= Q(W0 + 8) + 0.6 && k < Q(W0 + 8) + 0.9);
    // 证明：按列拆，用的还是 S、R 的列
    const L1 = W0 + 11, L2 = L1 + 7, TB = { x: 'x_1', a: G('1'), c: G('0'), y: 'x_2', b: G('1'), d: G('1'), z: 'x_1', e: B_('0'), g: B_('1'), w: 'x_2', f: B_('-1'), h: B_('0') };
    mvChain(k, 'adp', [
      { T: L1, x: X, y: Y[2], pre: 'Sx+Rx=', tok: TB, f: h => `${h.x}${v2x(h.a, h.c)}+${h.y}${v2x(h.b, h.d)}+${h.z}${v2x(h.e, h.g)}+${h.w}${v2x(h.f, h.h)}` },
      { T: L2, x: X + 132, y: Y[3], tok: { x: 'x_1', a: TB.a, c: TB.c, e: TB.e, g: TB.g, y: 'x_2', b: TB.b, d: TB.d, f: TB.f, h: TB.h }, from: { x: ['x', 'z'], y: ['y', 'w'] },
        f: h => `${h.x}\\left(${v2x(h.a, h.c)}+${v2x(h.e, h.g)}\\right)+${h.y}\\left(${v2x(h.b, h.d)}+${v2x(h.f, h.h)}\\right)` }], { size: 42 });
    line('ad-p3', '每一列相加 = 同一个位置的数相加', X, Y[4], A(k, L2 + 3), { size: 40, color: C.orangeD });
  }
  say(k, [[0, '刚才的“推”叫 S。再看“转 90 度”'], [1, 'e₁ 转到了 0,1，e₂ 转到了 −1,0'], [FL - 2, '并排一放，这就是“转”的矩阵 R'],
    [7, '两个矩阵怎么相加？'], [8.6, '同一个位置的数，加在一起'], [12.6, '算出来，这就是矩阵加法'],
    [PH, '凭什么这么加？拿一个向量 x 试试'], [W0 + 1, 'S 把 x 送到这'], [W0 + 2.5, 'R 把 x 送到这，两个箭头首尾一接'], [W0 + 4, '加起来到了这个点'],
    [W0 + 8, '再用加出来的矩阵直接乘 x：正好落在同一个点'],
    [W0 + 11, '换成任意的 x：Sx 和 Rx 都是列的组合'], [W0 + 14.6, '按 x₁、x₂ 合并：两列正好各自相加'], [W0 + 21, '列相加，就是同一个位置的数相加。别的矩阵也一样']]);
  frame();
}

/** 4.1.2 数乘：2S，每个数都乘 2；为什么：(2S)x = 2(Sx) */
function scal(t, k) {
  bgManga(); BIG();
  head('sc', '— 4.1.2');
  const Y = [330, 460, 590, 720, 850], X = 120, T0 = 2.5, G = P_;
  const TS = { m: '2', a: G('1'), b: G('1'), c: G('0'), d: G('1') };
  row(k, 'scc0', [{ T: T0, tx: '2S=' }, { T: 0, tx: hc('R', `${hc('m', '2')}${hc('sm', m2x(hc('a', TS.a), hc('b', TS.b), hc('c', TS.c), hc('d', TS.d)))}`) }], { x: X, y: Y[0], size: 48 });
  boxIn('scc0', 'm', k, Q(T0), Q(T0) + 0.4);
  { const p = sp('scc0', 'sm'); if (p) put('sc-nS', '$S$', { x: p[0], y: Y[0] - 82, size: 38, color: CS, anchor: 'c' }); }
  mvChain(k, 'scc', [{ T: -1, skip: 1, tok: TS, f: h => `${h.m}${m2x(h.a, h.b, h.c, h.d)}` },
    { T: 7.5, x: X + 66, y: Y[1], tok: { p: '2', a: TS.a, q: '2', b: TS.b, r: '2', c: TS.c, s: '2', d: TS.d }, f: h => m2x(`${h.p}\\cdot${h.a}`, `${h.q}\\cdot${h.b}`, `${h.r}\\cdot${h.c}`, `${h.s}\\cdot${h.d}`), from: { p: 'm', q: 'm', r: 'm', s: 'm' } },
    { T: 11.3, x: X + 430, y: Y[1], tok: { a: G('2'), b: G('2'), c: G('0'), d: G('2') }, f: h => m2x(h.a, h.b, h.c, h.d), from: { a: ['p', 'a'], b: ['q', 'b'], c: ['r', 'c'], d: ['s', 'd'] } }], { size: 48 });
  const W0 = 15;
  term('sc-t', '数乘', 'scalar multiplication', X, Y[2], A(k, 12) * OUT(k, W0 + 4));
  // 图上：Sx 接着再走一个 Sx
  const pl = plane('psc', I2, { noGrid: true, noF: true });
  const sx = mv(SM, [1, 1]);
  vArrow(pl, sx, C.gold, A(k, W0)); vTag('sc-sx', pl, sx, '$Sx$', [50, 40], CS, A(k, W0), 36);
  const u = RV(k, W0 + 2, 1);
  if (u > 0) arrow(pl.P0(sx), pl.P0([sx[0] * (1 + u), sx[1] * (1 + u)]), C.gold, 6, 1);
  vTag('sc-2sx', pl, [4, 2], '$(2S)x$', [-30, -50], C.violetD, A(k, W0 + 2), 36);
  const L1 = W0 + 5, L2 = L1 + 6.5, TB = { m: '2', x: 'x_1', a: G('1'), c: G('0'), y: 'x_2', b: G('1'), d: G('1') };
  mvChain(k, 'scp', [
    { T: L1, x: X, y: Y[2], pre: '2(Sx)=', tok: TB, f: h => `${h.m}\\left(${h.x}${v2x(h.a, h.c)}+${h.y}${v2x(h.b, h.d)}\\right)` },
    { T: L2, x: X + 106, y: Y[3], tok: { x: 'x_1', p: '2', a: TB.a, q: '2', c: TB.c, y: 'x_2', r: '2', b: TB.b, s: '2', d: TB.d }, from: { p: 'm', q: 'm', r: 'm', s: 'm' },
      f: h => `${h.x}${v2x(`${h.p}\\cdot${h.a}`, `${h.q}\\cdot${h.c}`)}+${h.y}${v2x(`${h.r}\\cdot${h.b}`, `${h.s}\\cdot${h.d}`)}` }], { size: 42 });
  line('sc-p2', '每一列乘 2 = 每个数乘 2', X, Y[4], A(k, L2 + 3), { size: 40, color: C.orangeD });
  say(k, [[0, '再看数乘：拿一个数去乘整个矩阵'], [T0 + 1.6, '规则更简单：每个数都乘上它'], [12, '这叫数乘'],
    [W0, '还是看它对向量做了什么'], [W0 + 2, '2S 把 x 送到的地方，正好是 Sx 的 2 倍'], [L1, '因为 Sx 是两列的组合'], [L2 - 3.4, '把 2 乘进去，每一列都乘 2'],
    [L2 + 3, '每一列乘 2，也就是每个数乘 2']]);
  frame();
}
// ════════════════════════════════════════════════════════════════
/** 4.1.3 乘法：R 一次乘两个向量 s₁、s₂ → RS = [Rs₁ Rs₂]；行乘列；形状规则 */
const QX = [230, 470, 790], MYm = 420;   // R、S、结果
function mul(t, k) {
  bgManga(); BIG();
  head('mu', '— 4.1.3');
  const C2 = C1 + 14, DEF = C2 + 14.5, RC = DEF + 5, SH = RC + 12;
  const sz = { size: 50, cw: 88, rh: 74 };
  const GR = mat('muR', RM, QX[0], MYm, { ...sz, color: CR });
  nm('muRn', 'R', QX[0], MYm - 100, CR, 1, 40);
  const GS = mat('muS', SM, QX[1], MYm, { ...sz, color: CS, a: A(k, 1.5) });
  put('muS1', '$s_1$', { x: GS.cell(0, 0)[0], y: MYm - 100, size: 36, color: CS, a: A(k, 1.5), anchor: 'c' });
  put('muS2', '$s_2$', { x: GS.cell(0, 1)[0], y: MYm - 100, size: 36, color: CS, a: A(k, 1.5), anchor: 'c' });
  put('mu-eq', '$=$', { x: 640, y: MYm, size: 54, color: C.ink, a: A(k, 4), anchor: 'c' });
  // 网格：s₁、s₂ 两个箭头，被 R 转走，变成 RS 的两列（紫）
  const pl = plane('pmu', I2, { noGrid: true, noF: true, u: 130, cy: 640 });
  const T1 = C1 + 12, T2 = C2 + 12;
  const r1 = ease.inOutCubic(seg(k, Q(T1), Q(T1) + 1.2)), r2 = ease.inOutCubic(seg(k, Q(T2), Q(T2) + 1.2));
  const s1 = mv(rot(r1), [1, 0]), s2 = mv(rot(r2), [1, 1]);
  vArrow(pl, s1, r1 > 0.5 ? C.violet : C.gold, A(k, 1.5)); vArrow(pl, s2, r2 > 0.5 ? C.violet : C.gold, A(k, 1.5));
  vTag('mu-v1', pl, s1, r1 >= 1 ? '$Rs_1$' : '$s_1$', r1 >= 1 ? [70, -20] : [40, 50], r1 >= 1 ? C.violetD : CS, A(k, 1.5) * (r1 > 0 && r1 < 1 ? 0 : 1), 38);
  vTag('mu-v2', pl, s2, r2 >= 1 ? '$Rs_2$' : '$s_2$', r2 >= 1 ? [-80, -30] : [60, -30], r2 >= 1 ? C.violetD : CS, A(k, 1.5) * (r2 > 0 && r2 < 1 ? 0 : 1), 38);
  cue('mu-r1', 'whoosh', r1 > 0 && k < Q(T1) + 0.3); cue('mu-r2', 'whoosh', r2 > 0 && k < Q(T2) + 0.3);
  // 结果矩阵：两列分别算出来，飞进去
  const GT = mat('muT', RS, QX[2], MYm, { ...sz, color: C.violetD, ba: ease.inOutCubic(seg(k, Q(T1) - 1.8, Q(T1))), ca: (i, j) => k >= Q(j ? T2 : T1) - 1.8 ? 1 : 0 });
  // 第 j 列：用 s_j 的两个数去组合 R 的两列；整块移下来，合并，算出来，再搬进结果
  const YC = [620, 760], VI = s => col(C.violetD, s);
  const colCalc = (j, K0, key) => {
    const s = SM.map(r => r[j]), rj = mv(RM, s), a = OUT(k, (j ? DEF : C2) - 0.4);
    if (a <= 0 || k < Q(K0) - 0.01) return;
    const T0 = { p: P_(String(s[0])), a: V_('0'), c: V_('1'), q: P_(String(s[1])), b: V_('-1'), d: V_('0') }, F0 = h => `${h.p}${v2x(h.a, h.c)}+${h.q}${v2x(h.b, h.d)}`, h0 = {};
    for (const c in T0) h0[c] = hc(c, T0[c]);
    row(k, key + '0', [{ T: K0, tx: `R${P_(j ? 's_2' : 's_1')}=\\;` }, { T: K0 + 3, fly: 1, tx: hc('R', F0(h0)) }], { x: 120, y: YC[0], size: 46, a });
    flyN(k, key + '0', K0 + 3, [['p', `muS0_${j}`, 'm', T0.p], ['q', `muS1_${j}`, 'm', T0.q], ['a', 'muR0_0', 'm', T0.a], ['c', 'muR1_0', 'm', T0.c], ['b', 'muR0_1', 'm', T0.b], ['d', 'muR1_1', 'm', T0.d]], { size: 50 });
    mvChain(k, key, [{ T: -1, skip: 1, tok: T0, f: F0 },
      { T: K0 + 6.8, x: 190, y: YC[1], tok: { p: T0.p, a: T0.a, q: T0.q, b: T0.b, r: T0.p, c: T0.c, s: T0.q, d: T0.d }, f: h => v2x(`${h.p}\\cdot${h.a}+${h.q}\\cdot(${h.b})`, `${h.r}\\cdot${h.c}+${h.s}\\cdot${h.d}`), from: { r: 'p', s: 'q' } },
      { T: K0 + 10.2, x: 600, y: YC[1], tok: { u: VI(fmtN(rj[0])), v: VI(fmtN(rj[1])) }, f: h => v2x(h.u, h.v), from: { u: ['p', 'a', 'q', 'b'], v: ['r', 'c', 's', 'd'] } }], { size: 46, a });
    [0, 1].forEach(i => land(k, `muT${i}_${j}`, 'm', slotC(key + '2', i ? 'v' : 'u'), fmtN(rj[i]), K0 + 12, { d: 1.8, size: 46, from: C.violetD, silent: i > 0 }));
  };
  colCalc(0, C1, 'muA'); colCalc(1, C2, 'muB');
  fm('mu-def', `$${V_('R')}${P_('S')} = [\\,${V_('R')}${P_('s_1')}\\;\\; ${V_('R')}${P_('s_2')}\\,]$`, 120, YC[0], A(k, DEF) * OUT(k, RC - 0.4), { size: 48 });
  term('mu-tm', '矩阵乘法', 'matrix multiplication', 120, 720, A(k, DEF + 1.5) * OUT(k, RC - 0.4));
  // 行乘列：第 2 行第 2 列
  const rcA = A(k, RC) * OUT(k, SH - 0.4);
  cellsHL(GR, [[1, 0], [1, 1]], C.cyan, RV(k, RC, 0.5) * OUT(k, SH - 0.4), 0.35);
  cellsHL(GS, [[0, 1], [1, 1]], C.gold, RV(k, RC + 0.8, 0.5) * OUT(k, SH - 0.4), 0.35);
  ring(GT.cell(1, 1)[0], GT.cell(1, 1)[1], 40, C.violetD, A(k, RC) * OUT(k, SH - 0.4), 3.5);
  fm('mu-rc', `$${hc('p0', V_('1'))}${hc('d0', '\\cdot')}${hc('q0', P_('1'))} ${hc('pl', '+')} ${hc('p1', V_('0'))}${hc('d1', '\\cdot')}${hc('q1', P_('1'))} ${hc('eq', '=')} ${hc('z', col(C.violetD, '1'))}$`, 120, YC[0], rcA, { size: 48 });
  if (rcA > 0) {
    const L2 = [['p0', 'muR1_0', V_('1')], ['q0', 'muS0_1', P_('1')], ['p1', 'muR1_1', V_('0')], ['q1', 'muS1_1', P_('1')]];
    L2.forEach(([c, s, tx], n) => land(k, 'mu-rc', c, ctr(s), tx, n < 2 ? RC + 3 : RC + 5, { d: 2, size: 50, from: n % 2 ? CS : CR, silent: n % 2 > 0 }));
    boxIn('mu-rc', 'd0', k, Q(RC + 3) - 1.6, Q(RC + 3)); boxIn('mu-rc', 'pl', k, Q(RC + 5) - 1.6, Q(RC + 5)); boxIn('mu-rc', 'd1', k, Q(RC + 5) - 1.6, Q(RC + 5)); boxIn('mu-rc', 'eq', k, Q(RC + 6.5) - 0.3, Q(RC + 6.5)); boxIn('mu-rc', 'z', k, Q(RC + 6.5), Q(RC + 6.5) + 0.3);
  }
  line('mu-rr2', '第 2 行 · 第 2 列 → 第 2 行第 2 列', 120, 720, A(k, RC + 8) * OUT(k, SH - 0.4), { size: 40, color: C.ink });
  term('mu-rr', '行乘列', 'row-column rule', 120, 820, A(k, RC + 8) * OUT(k, SH - 0.4));
  // 形状
  const sa = A(k, SH);
  const dim = (x, txt, key) => put(key, txt, { x, y: MYm + 110, size: 38, weight: 700, color: C.ink2, a: sa, anchor: 'c' });
  dim(QX[0], `$2\\times ${hc('in1', '2')}$`, 'mu-dA'); dim(QX[1], `$${hc('in2', '2')}\\times 2$`, 'mu-dB'); dim(QX[2], '$2\\times 2$', 'mu-dT');
  const ia = RV(k, SH + 1.2, 0.6);
  if (ia > 0) { const p = slotC('mu-dA', 'in1'), q = slotC('mu-dB', 'in2'); if (p && q) { ctx.save(); ctx.strokeStyle = C.orangeD; ctx.lineWidth = 3.5; ctx.globalAlpha = ia; ctx.beginPath(); ctx.moveTo(p[0], p[1] + 24); ctx.lineTo(p[0], p[1] + 46); ctx.lineTo(q[0], q[1] + 46); ctx.lineTo(q[0], q[1] + 24); ctx.stroke(); ctx.restore(); ring(p[0], p[1], 22, C.orangeD, ia, 3.5); ring(q[0], q[1], 22, C.orangeD, ia, 3.5); } }
  fm('mu-gen', `$(m\\times ${col(C.orangeD, 'n')})\\,(${col(C.orangeD, 'n')}\\times p) = m\\times p$`, 120, 720, A(k, SH + 4), { size: 48 });
  say(k, [[0, '现在让 R 去转两个向量：s₁ 和 s₂'], [1.5, '就是 S 的两列'], [4, '能不能一次算完？'],
    [C1, '先算 R 乘 s₁：用 s₁ 的两个数，组合 R 的两列'], [C1 + 3.4, '每个位置乘好，加起来'], [C1 + 10.2, '得到 0,1'], [C1 + 12, 's₁ 被转到了这。把它放进第一列'],
    [C2, '再算 R 乘 s₂，做法一样'], [C2 + 10.2, '得到 −1,1'], [C2 + 12, '放进第二列'],
    [DEF, '我们这样定义 R 乘 S：R 分别去乘 S 的每一列，并排放好'], [DEF + 1.5, '这叫矩阵乘法'],
    [RC, '其实每个数还能直接算：看第 2 行第 2 列那个数'], [RC + 1, '拿 R 的第 2 行，对上 S 的第 2 列'], [RC + 3.4, '对应相乘，再相加'], [RC + 6.5, '等于 1，和刚才算的一样'],
    [RC + 8, '因为 R 乘 s₂ 的第 2 个数，就是 R 的第 2 行碰 s₂'],
    [SH, '还有个规矩：形状'], [SH + 1.2, 'R 有几列，S 的每一列就得有几个数'], [SH + 2.6, '不然多出来的数，没有列可以配'], [SH + 4, '左边的列数等于右边的行数，才能乘；乘出来是左边的行数乘右边的列数']]);
  frame();
}
const C1 = 6;

/** 4.1.4 复合：先 S 后 R；证明 R(Sx) = (RS)x；RS 一步到位，和两步完全重合 */
function comp(t, k) {
  bgManga(); BIG();
  head('co', '— 4.1.4');
  const sh = ease.inOutCubic(seg(k, Q(1), Q(1) + 1.4)), ro = ease.inOutCubic(seg(k, Q(3.5), Q(3.5) + 1.6));
  const ON = 24, one = ease.inOutCubic(seg(k, Q(ON), Q(ON) + 2.2));
  const pl = plane('pco', mm(rot(ro), shear(sh)), { ghosts: [{ M: lerpM(I2, RS, one), col: C.violet, a: k >= Q(ON) - 0.6 ? 1 : 0 }] });
  cue('co-sh', 'whoosh', sh > 0 && k < Q(1) + 0.3); cue('co-ro', 'whoosh', ro > 0 && k < Q(3.5) + 0.3);
  put('co-s', '$S$', { x: 1100, y: 830, size: 46, color: CS, a: A(k, 1) * OUT(k, 3.5), anchor: 'c', extra: LB });
  put('co-r', '$R$', { x: 1160, y: 830, size: 46, color: CR, a: A(k, 3.5) * OUT(k, ON), anchor: 'c', extra: LB });
  put('co-rs', '一步：$RS$', { x: 1160, y: 830, size: 46, color: C.violetD, a: A(k, ON), anchor: 'c', extra: LB });
  cue('co-fit', 'ding', k >= Q(ON) + 2.2 && k < Q(ON) + 2.5);
  // 证明链（竖着）：每一步先把上一行移下来，再改写
  const P0 = 7, X = 120, S5 = 4.6, RR = V_('R'), s1 = P_('s_1'), s2 = P_('s_2');
  mvChain(k, 'cop', [
    { T: P0, x: X, y: 300, pre: `${RR}(${P_('S')}x)=\\;`, tok: { r: RR, x: 'x_1', a: s1, y: 'x_2', b: s2 }, f: h => `${h.r}(${h.x}${h.a}+${h.y}${h.b})` },
    { T: P0 + S5, x: X + 126, y: 400, tok: { x: 'x_1', r: RR, a: s1, y: 'x_2', q: RR, b: s2 }, f: h => `${h.x}${h.r}${h.a}+${h.y}${h.q}${h.b}`, from: { q: 'r' } },
    { T: P0 + 2 * S5, x: X + 126, y: 500, tok: { r: RR, a: s1, q: RR, b: s2, x: 'x' }, f: h => `[\\,${h.r}${h.a}\\;\\;${h.q}${h.b}\\,]\\,${h.x}`, from: { x: ['x', 'y'] } },
    { T: P0 + 3 * S5, x: X + 126, y: 600, tok: { r: RR, a: P_('S'), x: 'x' }, f: h => `(${h.r}${h.a})\\,${h.x}`, from: { r: ['r', 'q'], a: ['a', 'b'] } }], { size: 46 });
  const nt = (key, s, y, k0) => line(key, s, 690, y, A(k, k0), { size: 34, color: C.ink2 });
  nt('co-n1', '组合 S 的两列', 300, P0); nt('co-n2', 'R 是线性变换', 400, P0 + S5); nt('co-n3', '列的组合', 500, P0 + 2 * S5); nt('co-n4', '矩阵乘法的定义', 600, P0 + 3 * S5);
  slots('cop3', 'gg1').forEach(t => hl(t.x - t.w / 2 - 12, t.y - 36, t.x + t.w / 2 + 12, t.y + 36, C.violet, RV(k, P0 + 3 * S5 + 2, 0.6), 0.3));
  // 先做的写右边
  const OR = ON + 5.5, oa = A(k, OR);
  fm('co-o', `$${col(CR, 'R')}\\,${col(CS, 'S')}\\,x$`, 120, 710, oa, { size: 56 });
  if (oa > 0) { const ps = ctr('co-o', 30), u = RV(k, OR + 0.5, 1);
    ctx.save(); ctx.globalAlpha = oa; ctx.strokeStyle = C.orangeD; ctx.lineWidth = 4; ctx.beginPath(); const y = 752, x1 = 216, x0 = lerp(216, 120, u); ctx.moveTo(x1, y); ctx.lineTo(x0, y); ctx.stroke(); ctx.restore(); }
  line('co-o2', '① 先 S　② 再 R', 300, 710, A(k, OR + 0.5), { size: 40, color: C.orangeD });
  term('co-t', '复合', 'composition', 120, 820, A(k, OR + 3));
  say(k, [[0, '回到开头的问题'], [1, '先推，S 把 x 送到 Sx'], [3.5, '再转，R 把 Sx 送到 R(Sx)'],
    [P0, '算一下 R(Sx)：Sx 是 S 两列的组合'], [P0 + 1.3, 'R 是线性变换，可以一项一项拆进去'], [P0 + 1.3 + S5, '这又是用 x₁、x₂ 组合 Rs₁、Rs₂'], [P0 + 1.3 + 2 * S5, '而 Rs₁、Rs₂ 并排，正是 RS'],
    [P0 + 3 * S5 + 2, '所以先 S 后 R，就等于直接乘一个矩阵 RS'],
    [ON, '一步到位试试：直接用 RS 变一次'], [ON + 2.5, '和两步走的结果完全重合'],
    [OR, '注意顺序：先做的 S 写在右边，紧挨着 x'], [OR + 3, '和函数套函数一个习惯：从右往左读']]);
  frame();
}

/** 4.1.5 顺序：SR ≠ RS（先转后推，F 变成另一个样子） */
function order(t, k) {
  bgManga(); BIG();
  head('or', '— 4.1.5');
  const sz = { size: 46, cw: 80, rh: 68 };
  const y1 = 370, y2 = 640, xa = [306, 496, 740];
  const mk = (key, a, b, ca, cb, y, al) => { const g1 = mat(key + '1', a, xa[0], y, { ...sz, color: ca, a: al }), g2 = mat(key + '2', b, xa[1], y, { ...sz, color: cb, a: al }); put(key + 'e', '$=$', { x: 617, y, size: 48, color: C.ink, a: al, anchor: 'c' }); return [g1, g2]; };
  mk('orp', RM, SM, CR, CS, y1, 1);
  mat('orA', RS, xa[2], y1, { ...sz, color: C.violetD });
  fm('orAn', `$${col(CR, 'R')}${col(CS, 'S')} =$`, 92, y1, 1, { size: 46 });
  line('orA2', '先推后转', 846, y1, 1, { size: 36, color: C.violetD });
  // SR：快算
  const [GS, GR] = mk('orq', SM, RM, CS, CR, y2, A(k, 1));
  const MP = mulPop(k, GS, GR, 'or', 2, 2, 2, 2.5, 1.2);
  mat('orB', SR, xa[2], y2, { ...sz, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  fm('orBn', `$${col(CS, 'S')}${col(CR, 'R')} =$`, 92, y2, A(k, 1), { size: 46 });
  line('orB2', '先转后推', 846, y2, A(k, 1), { size: 36, color: C.ink });
  const ne = POP(k, 8);
  put('or-ne', '$\\neq$', { x: 740, y: (y1 + y2) / 2, size: 64, color: C.ink, a: ne > 0 ? 1 : 0, anchor: 'c', k: ne || 0.01, o: [740, (y1 + y2) / 2] });
  // 网格：紫 F = RS，红 F = 先转后推
  const r1 = ease.inOutCubic(seg(k, Q(9.5), Q(9.5) + 1.4)), s1 = ease.inOutCubic(seg(k, Q(11.5), Q(11.5) + 1.4));
  plane('por', mm(shear(s1), rot(r1)), { fCol: C.midL, ghosts: [{ M: RS, col: C.violet, a: 1 }] });
  cue('or-r', 'whoosh', r1 > 0 && k < Q(9.5) + 0.3); cue('or-s', 'whoosh', s1 > 0 && k < Q(11.5) + 0.3);
  line('or-c', '顺序不能换', 140, 820, A(k, 14.5), { size: 46, w: 900, color: C.orangeD });
  say(k, [[0, '那反过来，先转后推呢？'], [2.5, '算 S 乘 R：这次快一点，行碰列'], [8, '和 RS 不一样！'],
    [9.5, '网格上看：先转'], [11.5, '再推'], [13, '得到的 F 和紫色的完全是两个样子'],
    [14.5, '数字乘法 2 乘 3 等于 3 乘 2，矩阵可不行：顺序一换，结果就变']]);
  frame();
}

/** 4.1.5 零因子：P、Q 都不是零矩阵，PQ 却是零矩阵；所以不能“约掉” */
const PM = [[1, 0], [0, 0]], QM = [[0, 0], [0, 1]];
function zero(t, k) {
  bgManga(); BIG();
  head('ze', '— 4.1.5');
  const sz = { size: 46, cw: 80, rh: 68 };
  const y = 400;
  const GP = mat('zeP', PM, 260, y, { ...sz, color: C.greenD, a: A(k, 0) });
  nm('zePn', 'P', 260, y - 95, C.greenD, A(k, 0), 40);
  const GQ = mat('zeQ', QM, 470, y, { ...sz, color: C.violetD, a: A(k, 3.5) });
  nm('zeQn', 'Q', 470, y - 95, C.violetD, A(k, 3.5), 40);
  put('ze-eq', '$=$', { x: 610, y, size: 50, color: C.ink, a: A(k, 9.5), anchor: 'c' });
  const MP = mulPop(k, GP, GQ, 'ze', 2, 2, 2, 11, 1.2);
  mat('zeT', mm(PM, QM), 750, y, { ...sz, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  line('ze-l1', '压到 x₁ 轴', 260, 500, A(k, 0) * OUT(k, 9.5), { size: 30, color: C.greenD, anchor: 'c' });
  line('ze-l2', '压到 x₂ 轴', 470, 500, A(k, 3.5) * OUT(k, 9.5), { size: 30, color: C.violetD, anchor: 'c' });
  // 网格：先 Q 再 P
  const PG = 5.5, q = ease.inOutCubic(seg(k, Q(PG), Q(PG) + 1.4)), p = ease.inOutCubic(seg(k, Q(PG + 2.5), Q(PG + 2.5) + 1.4));
  const Mq = mm(lerpM(I2, PM, p), lerpM(I2, QM, q));
  const pl = plane('pze', Mq, {});
  if (k >= Q(PG + 2.5) + 1.4) dotAt(pl.P0([0, 0]), C.gold, 9);
  cue('ze-q', 'whoosh', q > 0 && k < Q(PG) + 0.3); cue('ze-p', 'whoosh', p > 0 && k < Q(PG + 2.5) + 0.3);
  // 不能约掉
  const CA = MP.end + 3;
  fm('ze-c1', `$${col(C.greenD, 'P')}${col(C.violetD, 'Q')} = O = ${col(C.greenD, 'P')}\\,O$`, 140, 640, A(k, CA), { size: 46 });
  fm('ze-c2', `$\\text{但 } ${col(C.violetD, 'Q')} \\neq O$`, 140, 730, A(k, CA + 2.5), { size: 46 });
  line('ze-c3', '两边不能“约掉” P', 140, 820, A(k, CA + 5), { size: 44, w: 900, color: C.orangeD });
  say(k, [[0, '再来两个矩阵。P：把整个平面压扁到 x₁ 轴上'], [3.5, 'Q：压扁到 x₂ 轴上'],
    [PG, '先用 Q 压到竖线上'], [PG + 2.5, '再用 P 往横线上压：竖线上的点全掉到了原点'],
    [9.5, '所以 PQ 应该是零矩阵。算一下'], [MP.end + 1, '果然全是 0：两个都不是零矩阵，乘出来却是零'],
    [CA, '这就麻烦了：PQ 和 P 乘 O 都等于 O'], [CA + 2.5, '可 Q 并不是 O'], [CA + 5, '所以矩阵不能像数字那样，两边同时约掉一个 P：P 把信息压没了，退不回来']]);
  frame();
}

/** 4.1.5 结合律、分配律、单位矩阵：证明 */
function assoc(t, k) {
  bgManga(); BIG();
  head('as', '— 4.1.5');
  // 流水线：x → C → B → A
  const PY = 330, bx = [1140, 1400, 1660], lab = ['C', 'B', 'A'], cols = [C.goldD, C.cyanD, C.violetD];
  const pa = A(k, 0);
  if (pa > 0) {
    ctx.save(); ctx.globalAlpha = pa; ctx.strokeStyle = C.ink2; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(1020, PY); ctx.lineTo(1800, PY); ctx.stroke(); ctx.restore();
    bx.forEach((x, i) => { ctx.save(); ctx.globalAlpha = pa; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = cols[i]; ctx.lineWidth = 4; ctx.beginPath(); ctx.roundRect(x - 55, PY - 50, 110, 100, 14); ctx.fill(); ctx.stroke(); ctx.restore(); reg({ kind: 'rect', x: x - 55, y: PY - 50, w: 110, h: 100, inset: 4, outset: 3 }); put('as-b' + i, '$' + lab[i] + '$', { x, y: PY, size: 54, color: cols[i], a: pa, anchor: 'c' }); });
    put('as-x', '$x$', { x: 1000, y: PY - 40, size: 40, color: C.ink, a: pa, anchor: 'c', extra: LB });
  }
  // 括号：(AB)C 把 A、B 框在一起；A(BC) 把 B、C 框在一起
  const g1 = A(k, 3) * OUT(k, 7), g2 = A(k, 7) * OUT(k, 11);
  const grp = (x0, x1, a, colr) => { if (a <= 0) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = 4; ctx.setLineDash([12, 8]); ctx.beginPath(); ctx.roundRect(x0, PY - 72, x1 - x0, 144, 20); ctx.stroke(); ctx.restore(); };
  grp(1330, 1730, g1, C.orangeD); grp(1070, 1470, g2, C.orangeD);
  // 证明
  const X = 120;
  fm('as-1', `$((AB)C)\\,x = (AB)(Cx) = A(B(Cx))$`, X, 290, A(k, 3), { size: 40 });
  fm('as-2', `$(A(BC))\\,x = A((BC)x) = A(B(Cx))$`, X, 370, A(k, 7), { size: 40 });
  line('as-3', '对每个 x 都一样 → 取 x = e₁、e₂：每一列都一样', X, 450, A(k, 11), { size: 40, color: C.ink2 });
  fm('as-4', `$(AB)C = A(BC)$`, X, 530, A(k, 14), { size: 46, color: C.orangeD });
  term('as-t1', '结合律', 'associative law', 520, 530, A(k, 14));
  // 分配律
  const D0 = 18;
  fm('as-5', `$A(B+C)\\text{ 的第 } j \\text{ 列} = A(b_j + c_j) = Ab_j + Ac_j$`, X, 610, A(k, D0), { size: 44 });
  fm('as-6', `$(B+C)A\\text{ 的第 } j \\text{ 列} = (B+C)a_j = Ba_j + Ca_j$`, X, 690, A(k, D0 + 3.5), { size: 44 });
  fm('as-7', `$I A = A = A I$`, X, 770, A(k, D0 + 7.5), { size: 44, color: C.orangeD });
  line('as-8', 'I aⱼ = aⱼ，A eⱼ = aⱼ', 520, 770, A(k, D0 + 7.5), { size: 40, color: C.ink2 });
  term('as-t2', '分配律', 'distributive law', 1080, 650, A(k, D0 + 2));
  say(k, [[0, '换顺序不行，那哪些老规矩还在？任取三个矩阵 A、B、C'], [3, '(AB)C 乘 x：一层一层剥开：先 C、再 B、再 A'],
    [7, 'A(BC) 乘 x：剥开也是先 C、再 B、再 A'], [11, '对每个 x 结果都一样。取 x = e₁、e₂，两个矩阵的每一列就一样'], [14, '所以 (AB)C = A(BC)，叫结合律：括号随便加'],
    [D0, '分配律也成立：一列一列看，A 是线性的，可以分开乘'], [D0 + 3.5, '右边乘也一样，用的是加法的定义：同位置相加'],
    [D0 + 7.5, '单位矩阵 I 乘在哪边都不变：每一列都原样留着']]);
  frame();
}
// ════════════════════════════════════════════════════════════════
/** 4.1.6 幂：R 转四次回到原样；R² 算出来是 −I；R⁴ = R²R² = I */
const R2 = mm(RM, RM);
function power(t, k) {
  bgManga(); BIG();
  head('pw', '— 4.1.6');
  const st = [1, 3, 5, 7].map(u => ease.inOutCubic(seg(k, Q(u), Q(u) + 1.3)));
  const MPE = 13.5 + 3 * 1.2, h1 = ease.inOutCubic(seg(k, Q(MPE + 1.5), Q(MPE + 1.5) + 1.8)), h2 = ease.inOutCubic(seg(k, Q(MPE + 5), Q(MPE + 5) + 1.8));
  const ang = st.reduce((a, b) => a + b, 0) + 2 * h1 + 2 * h2;
  cue('pw-h1', 'whoosh', h1 > 0 && k < Q(MPE + 1.5) + 0.3); cue('pw-h2', 'whoosh', h2 > 0 && k < Q(MPE + 5) + 0.3);
  plane('ppw', rot(ang), {});
  st.forEach((v, i) => cue('pw-r' + i, 'whoosh', v > 0 && k < Q(1 + 2 * i) + 0.3));
  const back = h1 > 0.5 && h2 <= 0.5, n = back ? 2 : st.filter(v => v > 0.5).length;
  if (n) put('pw-n', n === 1 ? '$R$' : `$R^{${n}}$`, { x: 1130, y: 830, size: 54, color: CR, anchor: 'c', extra: LB });
  if (n === 4) put('pw-n4', '$= I$', { x: 1240, y: 830, size: 54, color: C.ink, anchor: 'c', a: A(k, 7.5), extra: LB });
  fm('pw-def', `$R^k = \\underbrace{R\\,R\\cdots R}_{k\\text{ 个}}$`, 120, 290, A(k, 9.5), { size: 46 });
  term('pw-t', '幂', 'power', 560, 290, A(k, 9.5));
  const y = 430, sz = { size: 46, cw: 80, rh: 68 };
  const GA = mat('pwA', RM, 340, y, { ...sz, color: CR, a: A(k, 12) }), GB = mat('pwB', RM, 536, y, { ...sz, color: CR, a: A(k, 12) });
  put('pw-eq', '$=$', { x: 662, y, size: 50, color: C.ink, a: A(k, 12), anchor: 'c' });
  const MP = mulPop(k, GA, GB, 'pw', 2, 2, 2, 13.5, 1.2);
  mat('pwT', R2, 796, y, { ...sz, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  fm('pw-r2', '$R^2 =$', 120, y, A(k, 12), { size: 40, anchor: 'l' });
  line('pw-r2b', 'R² = −I：转 180°，每个向量掉头', 120, 560, A(k, MP.end + 1.5), { size: 40, color: C.ink2 });
  fm('pw-r4', `$R^4 = R^2R^2 = (-I)(-I) = I$`, 120, 650, A(k, MP.end + 5), { size: 44 });
  fm('pw-r0', `$R^0 = I$`, 120, 740, A(k, MP.end + 9), { size: 44 });
  line('pw-sq', '只有方阵能自己乘自己：列数 = 行数', 120, 830, A(k, MP.end + 11.5), { size: 40, color: C.ink2 });
  say(k, [[0, '同一个矩阵连着乘，会怎样？'], [1, '转一次'], [3, '再转'], [5, '再转'], [7, '第四次：转满一圈，回到原样'],
    [9.5, '同一个矩阵乘 k 次，叫它的 k 次幂'], [12, '验证一下：先算 R 的平方'], [MP.end + 1.5, '负的单位矩阵：转 180 度，每个向量都掉头'],
    [MP.end + 5, '结合律让我们可以两个两个乘：R⁴ 就是 R² 再平方，等于 I'], [MP.end + 9, '规定 R 的 0 次方是 I：一次都不转'],
    [MP.end + 11.5, 'A 乘 A 要求列数等于行数，所以只有方阵才有幂']]);
  frame();
}

/** 4.1.7 转置：沿主对角线翻过去 */
function trans(t, k) {
  bgManga(); BIG();
  head('tr', '— 4.1.7');
  const cx = 560, cy = 520, cw = 130, rh = 110;
  const f = ease.inOutCubic(seg(k, Q(3), Q(3) + 2));
  const G = mat('trS', SM, cx, cy, { size: 66, cw, rh, a: 0 });
  bracketsC(G.l, G.r, G.t, G.b, 1);
  // 对角线镜子
  const ma = A(k, 1.5) * OUT(k, 7);
  if (ma > 0) { const p = G.cell(0, 0), q = G.cell(1, 1); dashed([p[0] - 70, p[1] - 60], [q[0] + 70, q[1] + 60], C.goldD, 3, ma); }
  SM.forEach((r, i) => r.forEach((v, j) => {
    const p = G.cell(i, j), q = G.cell(j, i), e = f, mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    const bend = i === j ? 0 : (i < j ? 1 : -1) * 70 * Math.sin(Math.PI * e);
    const x = lerp(p[0], q[0], e) + bend * 0.7, y = lerp(p[1], q[1], e) - bend * 0.7;
    put(`trc${i}${j}`, '$' + v + '$', { x, y, size: 66, color: i ? C.cyanD : C.goldD, anchor: 'c' });
  }));
  cue('tr-flip', 'whoosh', f > 0 && k < Q(3) + 0.3);
  nm('trn', f < 0.5 ? 'S =' : 'S^{\\mathsf T} =', G.l - 22, cy, C.ink, 1, 56);
  term('tr-t', '转置', 'transpose', 140, TERMY, A(k, 6));
  line('tr-l', `${col2('第 1 行', C.goldD)} 变成 ${col2('第 1 列', C.goldD)}，${col2('第 2 行', C.cyanD)} 变成 ${col2('第 2 列', C.cyanD)}`, 140, 300, A(k, 8.5), { size: 40 });
  line('tr-g', '第 i 行第 j 列 → 第 j 行第 i 列', 1000, 520, A(k, 11.5), { size: 40, color: C.ink });
  line('tr-g2', 'm×n 矩阵转置后是 n×m', 1000, 600, A(k, 14), { size: 40, color: C.ink2 });
  say(k, [[0, '还是 S，这次换个玩法'], [1.5, '以主对角线为镜子'], [3, '翻过去'], [6, '这叫转置，写成 S 右上角一个 T'],
    [8.5, '原来的第 1 行，变成了第 1 列'], [11.5, '一般地：第 i 行第 j 列的数，跑到第 j 行第 i 列'], [14, '所以 m 行 n 列的矩阵，转置后是 n 行 m 列']]);
  frame();
}
const col2 = (s, c) => `<span style="color:${c}">${s}</span>`;

/** 4.1.7 (RS)ᵀ = SᵀRᵀ：先在 R、S 上算，再证明 */
const RT = mT(RM), ST = mT(SM);
function transP(t, k) {
  bgManga(); BIG();
  head('tp', '— 4.1.7');
  const sz = { size: 42, cw: 74, rh: 62 }, ys = [320, 510, 700];
  const xA = 470, xB = 672, xE = 804, xR = 934;
  // (RS)ᵀ
  fm('tp-l0', '$(RS)^{\\mathsf T}$', 130, ys[0], 1, { size: 44, color: C.violetD });
  put('tp-e0', '$=$', { x: xE, y: ys[0], size: 46, color: C.ink, anchor: 'c' });
  const G0 = mat('tpA0', RS, xA + 90, ys[0], { ...sz, color: C.violetD, a: OUT(k, 2) });
  mat('tpR0', mT(RS), xR, ys[0], { ...sz, color: C.violetD, ca: () => k >= Q(2) + 0.6 ? 1 : 0, ba: A(k, 2) });
  [0, 1].forEach(i => [0, 1].forEach(j => land(k, `tpR0${i}_${j}`, 'm', ctr(`tpA0${j}_${i}`), fmtN(RS[j][i]), 2.6, { d: 1.4, size: 42, silent: i + j > 0 })));
  line('tp-n0', '把 RS 翻过去', 1080, ys[0], A(k, 0), { size: 40, color: C.ink2 });
  // SᵀRᵀ
  const a1 = A(k, 5);
  fm('tp-l1', `$S^{\\mathsf T}R^{\\mathsf T}$`, 130, ys[1], a1, { size: 44 });
  const GA1 = mat('tpA1', ST, xA, ys[1], { ...sz, color: CS, a: a1 }), GB1 = mat('tpB1', RT, xB, ys[1], { ...sz, color: CR, a: a1 });
  put('tp-e1', '$=$', { x: xE, y: ys[1], size: 46, color: C.ink, anchor: 'c', a: a1 });
  const M1 = mulPop(k, GA1, GB1, 'tp1', 2, 2, 2, 6.5, 1.1);
  mat('tpR1', mm(ST, RT), xR, ys[1], { ...sz, ba: M1.ba, ca: M1.ca, k: M1.pk }); M1.draw();
  const ok = POP(k, M1.end + 1);
  put('tp-ok', '$\\checkmark$ 一样', { x: 1080, y: ys[1], size: 46, color: C.orangeD, a: ok > 0 ? 1 : 0, anchor: 'l', k: ok || 0.01, o: [1080, ys[1]] });
  // RᵀSᵀ
  const T2 = M1.end + 3.5, a2 = A(k, T2);
  fm('tp-l2', `$R^{\\mathsf T}S^{\\mathsf T}$`, 130, ys[2], a2, { size: 44 });
  const GA2 = mat('tpA2', RT, xA, ys[2], { ...sz, color: CR, a: a2 }), GB2 = mat('tpB2', ST, xB, ys[2], { ...sz, color: CS, a: a2 });
  put('tp-e2', '$=$', { x: xE, y: ys[2], size: 46, color: C.ink, anchor: 'c', a: a2 });
  const M2 = mulPop(k, GA2, GB2, 'tp2', 2, 2, 2, T2 + 1.5, 1.1);
  mat('tpR2', mm(RT, ST), xR, ys[2], { ...sz, ba: M2.ba, ca: M2.ca, k: M2.pk }); M2.draw();
  const no = POP(k, M2.end + 1);
  put('tp-no', '$\\times$ 不一样', { x: 1080, y: ys[2], size: 46, color: C.ink2, a: no > 0 ? 1 : 0, anchor: 'l', k: no || 0.01, o: [1080, ys[2]] });
  line('tp-law', '(RS)ᵀ = SᵀRᵀ：转置以后，顺序倒过来', 130, 860, A(k, M2.end + 3), { size: 40, w: 900, color: C.orangeD });
  say(k, [[0, '乘积转置以后会怎样？先把 RS 翻过去'], [5, '猜一猜：是 S 转置乘 R 转置吗？'], [6.5, '算一下'], [M1.end + 1, '一模一样'],
    [T2, '那按原来顺序 R 转置乘 S 转置呢？'], [M2.end + 1, '不对'], [M2.end + 3, '乘积的转置，等于转置倒过来乘。就像先穿袜子再穿鞋，脱的时候得先脱鞋']]);
  frame();
}

/** 4.1.7 证明 (RS)ᵀ = SᵀRᵀ：先用 R、S 本身的数（不算出来），再说一般位置 */
function transQ(t, k) {
  bgManga(); BIG();
  head('tq', '— 4.1.7');
  const sz = { size: 50, cw: 78, rh: 68 }, y0 = 320;
  const GA = mat('tqA', RM, 290, y0, { ...sz, color: CR });
  nm('tqAn', 'R =', GA.l - 18, y0, CR, 1, 48);
  const GB = mat('tqB', SM, 640, y0, { ...sz, color: CS });
  nm('tqBn', 'S =', GB.l - 18, y0, CS, 1, 48);
  const r = (i, j) => col(CR, RM[i][j] < 0 ? `(${fmtN(RM[i][j])})` : fmtN(RM[i][j])), s_ = (i, j) => col(CS, fmtN(SM[i][j]));
  const L1 = 2, L2 = L1 + 7;
  cellsHL(GA, [[1, 0], [1, 1]], C.cyan, RV(k, L1 + 1.5, 0.5) * OUT(k, L2 - 0.5), 0.35);
  cellsHL(GB, [[0, 0], [1, 0]], C.gold, RV(k, L1 + 1.5, 0.5) * OUT(k, L2 - 0.5), 0.35);
  fm('tq-1', `$(RS)^{\\mathsf T}\\text{ 第 1 行第 2 列} = RS\\text{ 第 2 行第 1 列}$`, 120, 460, A(k, L1), { size: 44 });
  const FA = k0 => ease.inOutCubic(seg(k, Q(k0) - FD, Q(k0)));
  fm('tq-1b', `$= ${hc('p', `${hc('a', r(1, 0))}\\cdot ${hc('b', s_(0, 0))} + ${hc('c', r(1, 1))}\\cdot ${hc('d', s_(1, 0))}`)}$`, 820, 550, FA(L1 + 4), { size: 48 });
  [['a', 'tqA1_0', RM[1][0]], ['b', 'tqB0_0', SM[0][0]], ['c', 'tqA1_1', RM[1][1]], ['d', 'tqB1_0', SM[1][0]]].forEach(([c, src, v], n) =>
    land(k, 'tq-1b', c, ctr(src), fmtN(v), L1 + 4, { d: 2, size: 50, from: n % 2 ? CS : CR, silent: n > 0 }));
  const GBT = mat('tqBT', mT(SM), 1180, y0, { ...sz, color: CS, a: A(k, L2) });
  nm('tqBTn', 'S^{\\mathsf T} =', GBT.l - 18, y0, CS, A(k, L2), 48);
  const GAT = mat('tqAT', mT(RM), 1560, y0, { ...sz, color: CR, a: A(k, L2) });
  nm('tqATn', 'R^{\\mathsf T} =', GAT.l - 18, y0, CR, A(k, L2), 48);
  cellsHL(GBT, [[0, 0], [0, 1]], C.gold, RV(k, L2 + 1.5, 0.5), 0.35);
  cellsHL(GAT, [[0, 1], [1, 1]], C.cyan, RV(k, L2 + 1.5, 0.5), 0.35);
  fm('tq-2', `$(S^{\\mathsf T}R^{\\mathsf T})\\text{ 第 1 行第 2 列}$`, 120, 640, A(k, L2), { size: 44 });
  fm('tq-2b', `$= ${hc('q', `${hc('a', s_(0, 0))}\\cdot ${hc('b', r(1, 0))} + ${hc('c', s_(1, 0))}\\cdot ${hc('d', r(1, 1))}`)}$`, 820, 730, FA(L2 + 4), { size: 48 });
  [['a', 'tqBT0_0', SM[0][0]], ['b', 'tqAT0_1', RM[1][0]], ['c', 'tqBT0_1', SM[1][0]], ['d', 'tqAT1_1', RM[1][1]]].forEach(([c, src, v], n) =>
    land(k, 'tq-2b', c, ctr(src), fmtN(v), L2 + 4, { d: 2, size: 50, from: n % 2 ? CR : CS, silent: n > 0 }));
  const G0 = L2 + 11, eq = A(k, L2 + 7) * OUT(k, G0);
  line('tq-3', '同样两对数，只是每对相乘的先后换了', 120, 820, eq, { size: 40, color: C.orangeD, w: 1000 });
  line('tq-g', '换成别的数、别的位置，每一步都一样：每个位置都相等 ✓', 120, 820, A(k, G0), { size: 40, w: 1300, color: C.orangeD });
  say(k, [[0, '为什么一定是倒过来？就用 R 和 S 本身的数来看'], [L1, '左边：RS 转置的第 1 行第 2 列'], [L1 + 1.5, '就是 RS 的第 2 行第 1 列：R 的第 2 行碰 S 的第 1 列'],
    [L1 + 4, '把这四个数搬下来，先不算'],
    [L2, '右边：S 转置的第 1 行，正是 S 的第 1 列'], [L2 + 1.5, 'R 转置的第 2 列，正是 R 的第 2 行'], [L2 + 4, '一碰：还是这四个数'],
    [L2 + 7, '同样两对数，只是每对乘的先后换了'], [G0, '换成别的数、别的位置，每一步都一样'], [G0 + 3, '所以 RS 转置等于 S 转置乘 R 转置']]);
  frame();
}

/** 4.1.8 三角矩阵：S 是上三角；两个上三角相乘还是上三角 */
const STAR = '\\ast';
const UA = [[STAR, STAR, STAR], [0, STAR, STAR], [0, 0, STAR]];
function tri3(t, k) {
  bgManga(); BIG();
  head('tr3', '— 4.1.8');
  const sz = { size: 56, cw: 100, rh: 84 }, P2 = 11;
  const a1 = OUT(k, P2 - 0.5);
  const GS = mat('t3S', SM, 380, 470, { ...sz, color: CS, a: a1 });
  nm('t3Sn', 'S =', GS.l - 18, 470, CS, a1, 50);
  const GT = mat('t3T', ST, 1100, 470, { ...sz, color: CS, a: A(k, 5) * a1 });
  nm('t3Tn', 'S^{\\mathsf T} =', GT.l - 18, 470, CS, A(k, 5) * a1, 50);
  const tri = (G, lower, a) => { if (a <= 0) return; const p = G.cell(0, 0), q = G.cell(1, 1), w = G.cw / 2, h = G.rh / 2; ctx.save(); ctx.globalAlpha = a * 0.35; ctx.fillStyle = C.gold; ctx.beginPath();
    if (!lower) { ctx.moveTo(p[0] - w + 8, p[1] + h); ctx.lineTo(q[0] - w, q[1] + h - 6); ctx.lineTo(p[0] - w + 8, q[1] + h - 6); }
    else { ctx.moveTo(p[0] + w, p[1] - h + 6); ctx.lineTo(q[0] + w - 8, p[1] - h + 6); ctx.lineTo(q[0] + w - 8, q[1] - h); }
    ctx.closePath(); ctx.fill(); ctx.restore(); };
  cellsHL(GS, [[1, 0]], C.gold, RV(k, 1.5, 0.5) * a1, 0.4);
  cellsHL(GT, [[0, 1]], C.gold, RV(k, 5, 0.5) * a1, 0.4);
  term('t3-u', '上三角矩阵', 'upper triangular', 230, 680, A(k, 2) * a1);
  term('t3-l', '下三角矩阵', 'lower triangular', 950, 680, A(k, 6) * a1);
  line('t3-n', '对角线下面全是 0', 230, 800, A(k, 1.5) * a1, { size: 40, color: C.ink2 });
  line('t3-n2', '对角线上面全是 0', 950, 800, A(k, 6) * a1, { size: 40, color: C.ink2 });
  // 第二部分：3×3 上三角相乘
  const b = A(k, P2), sz3 = { size: 44, cw: 70, rh: 66 }, y = 450;
  const GA = mat('t3A', UA, 300, y, { ...sz3, a: b, col: (i, j) => i > j ? C.orangeD : C.ink });
  const GB = mat('t3B', UA, 620, y, { ...sz3, a: b, col: (i, j) => i > j ? C.orangeD : C.ink });
  put('t3-eq', '$=$', { x: 800, y, size: 50, a: b, anchor: 'c' });
  const pos = [[2, 0], [1, 0], [2, 1]], ph = pos.map((_, n) => P2 + 2 + n * 4);
  const cur = ph.findLastIndex(u => k >= Q(u)), shown = (i, j) => { const n = pos.findIndex(p => p[0] === i && p[1] === j); return n < 0 ? (i <= j ? (k >= Q(P2 + 14) ? 1 : 0) : 0) : k >= Q(ph[n] + 2) ? 1 : 0; };
  mat('t3C', [[STAR, STAR, STAR], [0, STAR, STAR], [0, 0, STAR]], 970, y, { ...sz3, ba: A(k, ph[0] + 2, 0.3), ca: shown, col: (i, j) => i > j ? C.orangeD : C.ink });
  if (cur >= 0 && k < Q(P2 + 14)) {
    const [i, j] = pos[cur];
    cellsHL(GA, [0, 1, 2].map(c => [i, c]), C.midL, 1, 0.8); cellsHL(GB, [0, 1, 2].map(r => [r, j]), C.cyan, 1, 0.35);
    const prs = [0, 1, 2].map(c => `${UA[i][c] === 0 ? col(C.orangeD, '0') : STAR}\\cdot${UA[c][j] === 0 ? col(C.orangeD, '0') : STAR}`).join(' + ');
    fm('t3-pr', `$${prs} = 0$`, 140, 700, 1, { size: 44 });
    cue('t3-c' + cur, 'tick', k < Q(ph[cur]) + 0.3);
  }
  fm('t3-g', `$i > j$：第 $i$ 行前面是 0，第 $j$ 列后面是 0`, 140, 700, A(k, P2 + 14), { size: 44 });
  line('t3-g2', '每一对乘积里总有一个 0 → 对角线下面全是 0', 140, 790, A(k, P2 + 17), { size: 40, w: 900, color: C.orangeD });
  say(k, [[0, '你可能注意到了：S 有个特点'], [1.5, '对角线下面全是 0'], [2, '这叫上三角矩阵。其实你早见过：方阵化成阶梯形，就是上三角'],
    [5, '把它转置，0 跑到了对角线上面'], [6, '这叫下三角矩阵'],
    [P2, '两个上三角相乘，还是上三角吗？拿两个 3×3 的看，星号代表随便什么数'], [ph[0], '对角线下面这格：第 3 行碰第 1 列'], [ph[0] + 2, '每一对里总有个 0，结果是 0'],
    [ph[1], '这格：第 2 行碰第 1 列，也是 0'], [ph[2], '这格也一样'],
    [P2 + 14, '一般地，第 i 行开头那些是 0，第 j 列下面那些是 0'], [P2 + 17, '行号比列号大的时候，两段 0 正好盖住所有位置：所以还是上三角']]);
  frame();
}

/** 4.1.9 对称与反对称：Rᵀ = −R；S + Sᵀ 翻过去不变 */
function sym(t, k) {
  bgManga(); BIG();
  head('sy', '— 4.1.9');
  const sz = { size: 52, cw: 92, rh: 78 }, y1 = 350, y2 = 770;
  const GR = mat('syR', RM, 330, y1, { ...sz, color: CR });
  nm('syRn', 'R =', GR.l - 18, y1, CR, 1, 48);
  const GT = mat('syT', RT, 780, y1, { ...sz, color: CR, ba: A(k, 1), ca: () => k >= Q(1) + 0.4 ? 1 : 0 });
  [0, 1].forEach(i => [0, 1].forEach(j => land(k, `syT${i}_${j}`, 'm', ctr(`syR${j}_${i}`), fmtN(RM[j][i]), 2.2, { d: 1.6, size: 52, silent: i + j > 0 })));
  nm('syTn', 'R^{\\mathsf T} =', GT.l - 18, y1, CR, A(k, 1), 48);
  fm('sy-neg', '$= -R$', GT.r + 30, y1, A(k, 4.5), { size: 52, color: C.orangeD });
  term('sy-sk', '反对称矩阵', 'skew-symmetric', 1240, y1 - 30, A(k, 6));
  ring(GT.cell(0, 0)[0], GT.cell(0, 0)[1], 38, C.orangeD, A(k, 9) * OUT(k, 15)); ring(GT.cell(1, 1)[0], GT.cell(1, 1)[1], 38, C.orangeD, A(k, 9) * OUT(k, 15));
  fm('sy-d', `$a_{ii} = -a_{ii} \\Rightarrow a_{ii} = 0$`, 1240, y1 + 60, A(k, 10), { size: 44 });
  // 对称
  const S2 = madd(SM, ST), b = A(k, 15);
  const TU = { a: P_('1'), b: P_('1'), c: P_('0'), d: P_('1'), e: P_('1'), f: P_('0'), g: P_('1'), h: P_('1') };
  mvChain(k, 'sya', [{ T: 15, x: 180, y: 600, pre: `${P_('S')}+${P_('S^{\\mathsf T}')}=\\;`, tok: TU, f: h => `${m2x(h.a, h.b, h.c, h.d)}+${m2x(h.e, h.f, h.g, h.h)}` },
    { T: 19.5, x: 340, y: y2, tok: TU, f: h => m2x(`${h.a}+${h.e}`, `${h.b}+${h.f}`, `${h.c}+${h.g}`, `${h.d}+${h.h}`), br: [0, 3], ops: [0, 0, 0, 0] }], { size: 48 });
  put('sy-e2', '$=$', { x: 745, y: y2, size: 48, color: C.ink, a: A(k, 23), anchor: 'c' });
  const GU = mat('syU', S2, 890, y2, { ...sz, color: C.violetD, ba: ease.inOutCubic(seg(k, Q(23) - 1.5, Q(23))), ca: () => k >= Q(23) - FD ? 1 : 0 });
  [['a', 'e'], ['b', 'f'], ['c', 'g'], ['d', 'h']].forEach(([p, q], n) => land(k, `syU${n >> 1}_${n % 2}`, 'm', [sp('sya1', p), sp('sya1', q)], fmtN(S2[n >> 1][n % 2]), 23, { d: FD, size: 48, from: CS, fromTex: [TU[p], TU[q]], silent: n > 0 }));
  const f = ease.inOutCubic(seg(k, Q(25), Q(25) + 1.6));
  if (f > 0 && f < 1) { [[0, 1], [1, 0]].forEach(([i, j]) => { const p = GU.cell(i, j), q = GU.cell(j, i), bend = (i < j ? 1 : -1) * 60 * Math.sin(Math.PI * f); put(`syf${i}${j}`, '$1$', { x: lerp(p[0], q[0], f) + bend * 0.7, y: lerp(p[1], q[1], f) - bend * 0.7, size: 52, color: C.violetD, anchor: 'c' }); }); hide('syU0_1'); hide('syU1_0'); }
  if (f > 0 && f < 1) { const p = GU.cell(0, 0), q = GU.cell(1, 1); dashed([p[0] - 60, p[1] - 50], [q[0] + 60, q[1] + 50], C.goldD, 3, 1); }
  cue('sy-f', 'whoosh', f > 0 && k < Q(25) + 0.3);
  fm('sy-eq', '翻过去还是自己：$A^{\\mathsf T} = A$', 1240, y2 + 45, A(k, 27), { size: 40 });
  term('sy-sy', '对称矩阵', 'symmetric', 1240, y2 - 40, A(k, 27.5));
  say(k, [[0, '把 R 转置一下'], [2.2, '翻过去'], [4.5, '每个数都变成了相反数：R 转置等于负 R'], [6, '转置等于自己的相反数，叫反对称矩阵'],
    [9, '它的对角线一定是 0：翻的时候对角线不动，自己等于自己的相反数，只能是 0'],
    [15, '再看 S 加 S 转置：同一个位置的数相加'], [25, '翻过去'], [27, '一点没变'], [27.5, '转置等于自己的，叫对称矩阵：沿对角线照镜子，两边一模一样']]);
  frame();
}

/** 4.1.9 任何方阵 = 对称 + 反对称 */
function symD(t, k) {
  bgManga(); BIG();
  head('sd', '— 4.1.9');
  const sz = { size: 46, cw: 84, rh: 70 }, y = 350;
  const Sy = msc(0.5, madd(SM, ST)), Sk = msc(0.5, madd(SM, msc(-1, ST)));
  const G0 = mat('sdS', SM, 280, y, { ...sz, color: CS });
  nm('sdSn', 'S =', G0.l - 18, y, CS, 1, 46);
  put('sd-eq', '$=$', { x: 420, y, size: 48, anchor: 'c', a: A(k, 1) });
  mat('sdA', Sy, 560, y, { ...sz, color: C.violetD, a: A(k, 1) });
  put('sd-pl', '$+$', { x: 700, y, size: 48, anchor: 'c', a: A(k, 1) });
  mat('sdB', Sk, 850, y, { ...sz, color: CR, a: A(k, 1) });
  line('sd-l1', '½(S+Sᵀ)：对称', 560, y + 100, A(k, 2.5), { size: 32, color: C.violetD, anchor: 'c', w: 900 });
  line('sd-l2', '½(S−Sᵀ)：反对称', 890, y + 100, A(k, 2.5), { size: 32, color: CR, anchor: 'c', w: 900 });
  const X = 120, P0 = 6;
  fm('sd-g', `$A = \\tfrac12(A + A^{\\mathsf T}) + \\tfrac12(A - A^{\\mathsf T})$`, X, 570, A(k, P0), { size: 44 });
  fm('sd-p1', `$(A + A^{\\mathsf T})^{\\mathsf T} = A^{\\mathsf T} + A$　对称 ✓`, X, 660, A(k, P0 + 3.5), { size: 44 });
  fm('sd-p2', `$(A - A^{\\mathsf T})^{\\mathsf T} = A^{\\mathsf T} - A = -(A - A^{\\mathsf T})$　反对称 ✓`, X, 750, A(k, P0 + 7.5), { size: 44 });
  line('sd-n', '翻两次回原样；先加后翻 = 先翻后加', X, 840, A(k, P0 + 3.5), { size: 36, color: C.ink2 });
  say(k, [[0, '更妙的是：S 能拆成一个对称矩阵加一个反对称矩阵'], [2.5, '不只是 S，任何方阵都行'],
    [P0, '拆法是：一半的 A 加 A 转置，加上一半的 A 减 A 转置；两半一合，正好是 A'],
    [P0 + 3.5, '第一块转置一下：翻两次回原样，加法也能先翻后加，结果还是自己：对称'],
    [P0 + 7.5, '第二块转置，变成自己的相反数：反对称']]);
  frame();
}

/** 4.1.10 迹：主对角线加起来；tr(RS) = tr(SR) */
function trace(t, k) {
  bgManga(); BIG();
  head('tc', '— 4.1.10');
  const sz = { size: 52, cw: 92, rh: 78 }, y = 400;
  const GS = mat('tcS', SM, 330, y, { ...sz, color: CS });
  nm('tcSn', 'S =', GS.l - 18, y, CS, 1, 48);
  const GR = mat('tcR', RM, 900, y, { ...sz, color: CR, a: A(k, 6) });
  nm('tcRn', 'R =', GR.l - 18, y, CR, A(k, 6), 48);
  const dg = (G, a) => { if (a <= 0) return; const p = G.cell(0, 0), q = G.cell(1, 1); ctx.save(); ctx.globalAlpha = 0.4 * a; ctx.strokeStyle = C.gold; ctx.lineWidth = 60; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1] - 6); ctx.lineTo(q[0] + 6, q[1] + 6); ctx.stroke(); ctx.restore(); };
  dg(GS, RV(k, 1, 0.6)); dg(GR, RV(k, 6.5, 0.6));
  fm('tc-s', `$\\operatorname{tr} S = ${hc('a', '1')} + ${hc('b', '1')} ${hc('z', '= 2')}$`, 180, 590, A(k, 1.5), { size: 46 });
  land(k, 'tc-s', 'a', ctr('tcS0_0'), '1', 3, { d: 1.6, size: 52, from: CS }); land(k, 'tc-s', 'b', ctr('tcS1_1'), '1', 3, { d: 1.6, size: 52, from: CS, silent: true });
  boxIn('tc-s', 'z', k, Q(3), Q(3) + 0.4); boxIn('tc-s', 'p', k, Q(3) - 1, Q(3));
  term('tc-t', '迹', 'trace', 180, 690, A(k, 4));
  fm('tc-r', `$\\operatorname{tr} R = ${hc('a', '0')} + ${hc('b', '0')} ${hc('z', '= 0')}$`, 750, 590, A(k, 7), { size: 46 });
  land(k, 'tc-r', 'a', ctr('tcR0_0'), '0', 8.3, { d: 1.6, size: 52, from: CR }); land(k, 'tc-r', 'b', ctr('tcR1_1'), '0', 8.3, { d: 1.6, size: 52, from: CR, silent: true });
  boxIn('tc-r', 'z', k, Q(8.3), Q(8.3) + 0.4);
  fm('tc-l', `$\\operatorname{tr}(A+B) = \\operatorname{tr}A + \\operatorname{tr}B,\\quad \\operatorname{tr}(cA) = c\\operatorname{tr}A$`, 750, 690, A(k, 11), { size: 44 });
  line('tc-l2', '对角线上的数各自相加、相乘', 750, 790, A(k, 11), { size: 36, color: C.ink2 });
  say(k, [[0, '最后一个：迹'], [1, '只看主对角线'], [1.5, '把对角线上的数加起来'], [4, '这个和叫迹，写作 tr'], [6, '再看 R'], [7, '对角线全是 0，迹是 0'],
    [11, '矩阵相加、数乘，对角线上的数也跟着相加、数乘，所以迹也跟着相加、数乘']]);
  frame();
}
const AB2 = [['ae + bg', 'af + bh'], ['ce + dg', 'cf + dh']];
function traceP(t, k) {
  bgManga(); BIG();
  head('tq2', '— 4.1.10');
  const sz = { size: 46, cw: 84, rh: 70 }, y = 340;
  const G1 = mat('tpRS', RS, 330, y, { ...sz, color: C.violetD });
  fm('tpRSn', '$RS =$', G1.l - 18, y, 1, { size: 44, anchor: 'r', color: C.violetD });
  const G2 = mat('tpSR', SR, 1000, y, { ...sz, color: C.orangeD });
  fm('tpSRn', '$SR =$', G2.l - 18, y, 1, { size: 44, anchor: 'r', color: C.orangeD });
  put('tp-ne', '$\\neq$', { x: 665, y, size: 56, color: C.ink, anchor: 'c' });
  const dg = (G, a) => { if (a <= 0) return; const p = G.cell(0, 0), q = G.cell(1, 1); ctx.save(); ctx.globalAlpha = 0.4 * a; ctx.strokeStyle = C.gold; ctx.lineWidth = 56; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1] - 6); ctx.lineTo(q[0] + 6, q[1] + 6); ctx.stroke(); ctx.restore(); };
  dg(G1, RV(k, 1, 0.6)); dg(G2, RV(k, 1, 0.6));
  fm('tp-t1', '$\\operatorname{tr} = 0 + 1 = 1$', 330, y + 105, A(k, 1.5), { size: 44, anchor: 'c' });
  fm('tp-t2', '$\\operatorname{tr} = 1 + 0 = 1$', 1000, y + 105, A(k, 1.5), { size: 44, anchor: 'c' });
  const GRr = mat('tpRr', RM, 1440, y, { size: 42, cw: 70, rh: 60, color: CR, a: A(k, 5.5) }), GSs = mat('tpSs', SM, 1740, y, { size: 42, cw: 70, rh: 60, color: CS, a: A(k, 5.5) });
  nm('tpRrn', 'R =', GRr.l - 16, y, CR, A(k, 5.5), 42); nm('tpSsn', 'S =', GSs.l - 16, y, CS, A(k, 5.5), 42);
  // 证明：用 R、S 本身的数，不算出来
  const P0 = 7, X = 120;
  const nb = v => v < 0 ? `(${fmtN(v)})` : fmtN(v);
  const ex = (key, pairs, y0, k0, a) => {
    fm(key, `$\\operatorname{tr}(${key === 'tp-a' ? 'RS' : 'SR'}) = ` + pairs.map(([m1, i1, j1, m2, i2, j2], n) => {
      const c1 = m1 === 'R' ? CR : CS, c2 = m2 === 'R' ? CR : CS, v1 = (m1 === 'R' ? RM : SM)[i1][j1], v2 = (m2 === 'R' ? RM : SM)[i2][j2];
      return `${hc('u' + n, col(c1, nb(v1)))}\\cdot ${hc('v' + n, col(c2, nb(v2)))}`;
    }).join(' + ') + '$', X, y0, a, { size: 46 });
    pairs.forEach(([m1, i1, j1, m2, i2, j2], n) => {
      const sr = m => m === 'R' ? 'tpRr' : 'tpSs';
      land(k, key, 'u' + n, ctr(`${sr(m1)}${i1}_${j1}`), nb((m1 === 'R' ? RM : SM)[i1][j1]), k0, { d: 2, size: 42, from: m1 === 'R' ? CR : CS, silent: n > 0, fromTex: fmtN((m1 === 'R' ? RM : SM)[i1][j1]) });
      land(k, key, 'v' + n, ctr(`${sr(m2)}${i2}_${j2}`), nb((m2 === 'R' ? RM : SM)[i2][j2]), k0, { d: 2, size: 42, from: m2 === 'R' ? CR : CS, silent: true, fromTex: fmtN((m2 === 'R' ? RM : SM)[i2][j2]) });
    });
  };
  const FA = k0 => ease.inOutCubic(seg(k, Q(k0) - FD, Q(k0)));
  ex('tp-a', [['R', 0, 0, 'S', 0, 0], ['R', 0, 1, 'S', 1, 0], ['R', 1, 0, 'S', 0, 1], ['R', 1, 1, 'S', 1, 1]], 600, P0 + 1, FA(P0 + 1));
  ex('tp-b', [['S', 0, 0, 'R', 0, 0], ['S', 1, 0, 'R', 0, 1], ['S', 0, 1, 'R', 1, 0], ['S', 1, 1, 'R', 1, 1]], 690, P0 + 4.5, FA(P0 + 4.5));
  line('tp-c', '同样四对数，每对只是先后换了', X, 780, A(k, P0 + 6.5), { size: 40, w: 1200, color: C.orangeD });
  line('tp-g', '换成别的数、多大的方阵都一样：迹永远相等', X, 865, A(k, P0 + 10), { size: 42, w: 1400, color: C.ink });
  say(k, [[0, 'RS 和 SR 不相等'], [1, '各自算一下迹'], [3, '居然一样，都是 1。巧合吗？'], [5.5, '把 R 和 S 请回来'],
    [P0, 'RS 对角线：R 的第 1 行碰 S 的第 1 列，加上 R 的第 2 行碰 S 的第 2 列'], [P0 + 3.5, 'SR 对角线也一样展开，按同样的配对排好'],
    [P0 + 6.5, '一对一对比：同样四对数，只是乘的先后不同'], [P0 + 10, '换成别的数、多大的方阵都一样'], [P0 + 12.5, '所以矩阵不相等，迹却永远相等']]);
  frame();
}
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
const EP_SCENES = { hook, title, note, special, add, scal, mul, comp, order, zero, assoc, power, trans, transP, transQ, tri3, sym, symD, trace, traceP };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>note']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { note: 1, special: 1, add: 2, scal: 2, mul: 3, comp: 4, order: 5, zero: 5, assoc: 5, power: 6, trans: 7, transP: 7, transQ: 7, tri3: 8, sym: 9, symD: 9, trace: 10, traceP: 10 };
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
  document.querySelectorAll('[style*="visibility: hidden"]').forEach(e => { e.style.visibility = ''; });   // __visreset：上一帧飞行时藏起来的格子先放出来，拖进度条也不会丢字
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
