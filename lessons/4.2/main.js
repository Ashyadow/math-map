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
const EPNO = '4.2';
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
const EPZH = '逆矩阵', EPEN = 'The Inverse of a Matrix';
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
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
// ════════════════════════════════════════════════════════════════
// 4.2 逆矩阵 —— 主线：A = [[2,1],[1,1]]，A⁻¹ = [[1,-1],[-1,2]]，b = [5,3] → x = [2,1]
const KPN = { 1: ['逆矩阵的定义', 'Definition of the Inverse'], 2: ['2×2 逆矩阵公式', 'The 2×2 Inverse Formula'], 3: ['用逆矩阵解 Ax = b', 'Solving Ax = b with A⁻¹'],
  4: ['逆的性质', 'Properties of Inverses'], 5: ['初等矩阵', 'Elementary Matrices'], 6: ['行化简求逆', 'Finding A⁻¹ by Row Reduction'],
  7: ['可逆线性变换', 'Invertible Linear Transformations'], 8: ['可逆矩阵定理', 'The Invertible Matrix Theorem'] };
const AM = [[2, 1], [1, 1]], AIv = [[1, -1], [-1, 2]], BV = [5, 3], XV = [2, 1];
const PM = [[1, 0], [0, 0]];
const CA = C.violetD, CB = C.greenD;
const SZ = { size: 54, cw: 96, rh: 80 };
const PLA = { u: 66, cy: 650 };   // 网格：A 会把 F 拉得很大，单位小一点

/** Hook：F 被 A 变形；能不能撤销？ */
function hook(t, k) {
  bgManga();
  const MV = 9, mvu = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const a1 = ease.inOutCubic(seg(k, Q(2.5), Q(2.5) + 1.8)), back = ease.inOutCubic(seg(k, Q(5.5), Q(5.5) + 1.8)) * (1 - ease.inOutCubic(seg(k, Q(7.2), Q(7.2) + 1.2)));
  const M = lerpM(I2, AM, a1 * (1 - 0.0 * back));
  const cx = lerp(960, 1420, mvu), rc = [cx - 420, 160, 840, 760];
  plane('hk', M, { cx, cy: 640, u: 66, rect: rc, a: ease.outCubic(seg(k, 0, 0.4)), ghosts: [{ M: lerpM(AM, I2, back), col: C.ink2, a: back > 0.02 ? 1 : 0, dash: true }] });
  cue('hk-a', 'whoosh', a1 > 0 && k < Q(2.5) + 0.3); cue('hk-b', 'whoosh', back > 0 && k < Q(5.5) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const q1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), q2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(110, 400 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '平面被一个矩阵拉歪了', { x: 158, y: 400, size: 50, weight: 700, color: C.ink2, a: q1, dy: (1 - q1) * 20 });
  const n2 = put('hk-q2', `能不能<span class="hk-key" style="color:${C.orangeD}">撤销</span>？`, { x: 158, y: 496, size: 64, weight: 900, color: C.ink, a: q2, dy: (1 - q2) * 20 });
  underline(n2, 'hk-key', ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4)));
  say(k, [[0, '一张网格，上面一个 F'], [2.5, '一个矩阵把整个平面拉歪了'], [5.5, '想变回去：撤销键在哪？'], [MV, '有没有一个矩阵，专门负责撤销？']]);
  frame();
}

/** 4.2.1 定义：A 从网格读出；撤销矩阵 B；BA = I、AB = I；唯一 */
function def(t, k) {
  bgManga(); BIG();
  head('d', '— 4.2.1');
  const a1 = ease.inOutCubic(seg(k, Q(0.5), Q(0.5) + 1.4)), un = ease.inOutCubic(seg(k, Q(6), Q(6) + 1.8));
  const M = un > 0 ? mm(lerpM(I2, AIv, un), AM) : lerpM(I2, AM, a1);
  const pl = plane('pd', M, { ...PLA, fa: 0.85 });
  cue('d-a', 'whoosh', a1 > 0 && k < Q(0.5) + 0.3); cue('d-un', 'whoosh', un > 0 && k < Q(6) + 0.3);
  const ta = A(k, 2) * OUT(k, 6);
  vArrow(pl, mv(M, [1, 0]), CE1, A(k, 0.3)); vArrow(pl, mv(M, [0, 1]), CE2, A(k, 0.3));
  vTag('d-t1', pl, [2, 1], '$' + cvec(2, 1, 'a') + '$', [70, 40], C.goldD, ta, 38);
  vTag('d-t2', pl, [1, 1], '$' + cvec(1, 1, 'b') + '$', [-80, -50], C.cyanD, ta, 38);
  const FL = 4.5, y = 400;
  const GA = mat('dA', AM, 300, y, { ...SZ, color: CA, ba: ease.inOutCubic(seg(k, Q(FL) - 1.6, Q(FL))), ca: () => k >= Q(FL) - 1.8 ? 1 : 0 });
  [0, 1].forEach(i => { land(k, `dA${i}_0`, 'm', slotC('d-t1', 'a' + i), fmtN(AM[i][0]), FL, { d: 1.8, size: 38, from: C.goldD, silent: i > 0 }); land(k, `dA${i}_1`, 'm', slotC('d-t2', 'b' + i), fmtN(AM[i][1]), FL, { d: 1.8, size: 38, from: C.cyanD, silent: true }); });
  nm('dAn', 'A =', GA.l - 20, y, CA, A(k, FL), 50);
  const GB = mat('dB', AIv, 760, y, { ...SZ, color: CB, a: A(k, 6) });
  nm('dBn', 'B =', GB.l - 20, y, CB, A(k, 6), 50);
  line('d-bn', '负责撤销', 760, y + 110, A(k, 6), { size: 40, color: CB, anchor: 'c' });
  // BA = I、AB = I
  const y2 = 680, sz = { size: 42, cw: 72, rh: 62 };
  const g1 = A(k, 10) * OUT(k, 15.5);
  const G1 = mat('dB1', AIv, 205, y2, { ...sz, color: CB, a: g1 }), G2 = mat('dA1', AM, 385, y2, { ...sz, color: CA, a: g1 });
  put('d-eq1', '$=$', { x: 504, y: y2, size: 46, a: g1, anchor: 'c' });
  const M1 = mulPop(k, G1, G2, 'd1', 2, 2, 2, 11, 1.1);
  mat('dR1', I2, 602, y2, { ...sz, ba: M1.ba * OUT(k, 15.5), ca: (i, j) => M1.ca(i, j) * OUT(k, 15.5), k: M1.pk }); M1.draw();
  fm('d-ba', '$BA = I$', 140, 830, A(k, M1.end + 1), { size: 46, color: C.ink });
  const g2 = A(k, 15.5);
  const G3 = mat('dA2', AM, 205, y2, { ...sz, color: CA, a: g2 }), G4 = mat('dB2', AIv, 396, y2, { ...sz, color: CB, a: g2 });
  put('d-eq2', '$=$', { x: 504, y: y2, size: 46, a: g2, anchor: 'c' });
  const M2 = mulPop(k, G3, G4, 'd2', 2, 2, 2, 16.5, 0.9);
  mat('dR2', I2, 602, y2, { ...sz, ba: M2.ba, ca: M2.ca, k: M2.pk }); M2.draw();
  fm('d-ab', '$AB = I$', 380, 830, A(k, M2.end + 1), { size: 46, color: C.ink });
  // 命名
  const NM = M2.end + 3;
  term('d-t', '逆矩阵', 'inverse', 725, 620, A(k, NM));
  fm('d-ai', `$${col(CB, 'B')} = ${col(CA, 'A')}^{-1}$`, 725, 715, A(k, NM + 1.5), { size: 46 });
  term('d-iv', '可逆', 'invertible', 725, 810, A(k, NM + 4));
  say(k, [[0, '先把这个矩阵读出来'], [0.5, 'e₁ 被拉到 2,1，e₂ 被拉到 1,1'], [FL - 1.8, '并排一放，就是 A'],
    [6, '再看这个矩阵 B：它一出手，网格就回到了原样'], [10, '先做 A、再做 B，等于什么都没做'], [11, '用矩阵乘法验证：B 乘 A'], [M1.end + 1, '正好是单位矩阵 I'],
    [15.5, '反过来先 B 后 A 呢？'], [M2.end + 1, '也是 I：两个顺序都撤销得干干净净'],
    [NM, '这样的 B 叫 A 的逆矩阵'], [NM + 1.5, '写成 A 的负一次方'], [NM + 4, '有逆矩阵的方阵，就叫可逆']]);
  frame();
}

/** 4.2.1 逆只有一个；P（压扁）没有逆 */
function uniq(t, k) {
  bgManga(); BIG();
  head('u', '— 4.2.1');
  fm('u-0', `$\\text{假如 } B \\text{ 和 } C \\text{ 都是 } A \\text{ 的逆：}$`, 130, 290, A(k, 0), { size: 42 });
  const cB = V_('B'), cC = P_('C'), cA = col(CA, 'A'), S0 = 1.5, ST = 4.4, YY = i => 370 + i * 80;
  mvChain(k, 'us', [
    { T: S0, pre: '', x: 180, y: YY(0), tok: { b: cB }, f: h => h.b },
    { T: S0 + ST, y: YY(1), tok: { b: cB, i: 'I' }, f: h => h.b + h.i },
    { T: S0 + 2 * ST, y: YY(2), tok: { b: cB, a: cA, c: cC }, f: h => `${h.b}(${h.a}${h.c})`, from: { a: 'i', c: 'i' } },
    { T: S0 + 3 * ST, y: YY(3), tok: { b: cB, a: cA, c: cC }, f: h => `(${h.b}${h.a})${h.c}` },
    { T: S0 + 4 * ST, y: YY(4), tok: { i: 'I', c: cC }, f: h => h.i + h.c, from: { i: ['b', 'a'] } },
    { T: S0 + 5 * ST, y: YY(5), tok: { c: cC }, f: h => h.c, from: { c: ['i', 'c'] } }], { x: 240, size: 46 });
  ['单位矩阵乘谁都不变', 'C 是逆：AC = I', '结合律：括号随便加', 'B 是逆：BA = I'].forEach((w, i) => line('u-w' + i, w, 560, YY(i + 1), A(k, S0 + (i + 1) * ST), { size: 34, color: C.ink2 }));
  const UC = S0 + 5 * ST + 2;
  line('u-c', '所以逆矩阵只有一个', 130, 855, A(k, UC), { size: 42, w: 900, color: C.orangeD });
  // 右边：P 压扁，撤销不了
  const P0 = UC + 2.5, sq = ease.inOutCubic(seg(k, Q(P0 + 1), Q(P0 + 1) + 1.4));
  const pl = plane('pu', lerpM(I2, PM, sq), { cx: 1430, cy: 600, u: 80, rect: [1040, 240, 780, 640], a: A(k, P0) });
  const pts = [[1, 2], [1, -1]], pa = A(k, P0 + 0.5);
  pts.forEach((p, i) => { const q = pl.P0([p[0], p[1] * (1 - sq)]); dotAt(q, i ? C.cyan : C.gold, 10, pa); });
  cue('u-sq', 'whoosh', sq > 0 && k < Q(P0 + 1) + 0.3);
  const ca = A(k, P0 + 3.5);
  if (ca > 0) ring(pl.P0([1, 0])[0], pl.P0([1, 0])[1], 26, C.orangeD, ca, 4);
  put('u-q', '从哪来的？', { x: pl.P0([1, 0])[0] + 30, y: pl.P0([1, 0])[1] + 60, size: 36, weight: 900, color: C.orangeD, a: A(k, P0 + 3.5), anchor: 'l', extra: LB });
  term('u-sg', '奇异矩阵', 'singular matrix', 575, 855, A(k, P0 + 6));
  say(k, [[0, '一个矩阵会不会有两个不同的逆？'], [1.5, '假设 B 和 C 都是。从 B 出发'], [S0 + ST - 3.4, '乘个 I 不改变它'], [S0 + 2 * ST - 3.4, '把 I 换成 AC'], [S0 + 3 * ST - 3.4, '结合律，括号挪一挪'], [S0 + 4 * ST - 3.4, 'BA 就是 I'], [S0 + 5 * ST - 3.4, 'I 乘 C，最后得到 C'],
    [UC, 'B 就是 C：逆矩阵只有一个，所以可以放心地叫它 A 的逆'],
    [P0, '但不是每个矩阵都有逆。看这个 P：把平面压扁成一条线'], [P0 + 1, '两个不同的点，被压到了同一个地方'], [P0 + 3.5, '想撤销：这个点该回到上面，还是下面？说不清'],
    [P0 + 6, '所以 P 没有逆，这种矩阵叫不可逆，也叫奇异矩阵']]);
  frame();
}

/** 4.2.2 公式：先在 A = [[2,1],[1,1]] 上做（数不算出来），再换成字母 */
const LA = [['a', 'b'], ['c', 'd']], LJ = [['d', '-b'], ['-c', 'a']];
function formula(t, k) {
  bgManga(); BIG();
  head('f', '— 4.2.2');
  const y = 322, sz = { size: 52, cw: 88, rh: 76 };
  const v = (c, x) => col(c, x < 0 ? `(${x})` : String(x));
  const G1 = mat('fA', AM, 330, y, { ...sz, color: CA });
  nm('fAn', 'A =', G1.l - 18, y, CA, 1, 50);
  GAP(4.5, FD); const sw = ease.inOutCubic(seg(k, Q(4.5) - FD, Q(4.5)));
  const G2 = mat('fJ', AIv, 630, y, { ...sz, color: CB, a: 0 });
  bracketsC(G2.l, G2.r, G2.t, G2.b, sw);
  if (sw > 0) {
    // 2 和 1 从 A 的对角线飞过来、交换位置；另外两个 1 飞过来后加负号
    const pa = G1.cell(0, 0), pd = G1.cell(1, 1), qa = G2.cell(0, 0), qd = G2.cell(1, 1);
    const u = sw, bend = 45 * Math.sin(Math.PI * u);
    put('fJa', '$2$', { x: lerp(pa[0], qd[0], u), y: lerp(pa[1], qd[1], u) - bend, size: 52, color: u > 0.5 ? CB : CA, anchor: 'c' });
    put('fJd', '$1$', { x: lerp(pd[0], qa[0], u), y: lerp(pd[1], qa[1], u) + bend, size: 52, color: u > 0.5 ? CB : CA, anchor: 'c' });
    const pb = G1.cell(0, 1), pc = G1.cell(1, 0), qb = G2.cell(0, 1), qc = G2.cell(1, 0);
    put('fJb', '$1$', { x: lerp(pb[0], qb[0], u), y: lerp(pb[1], qb[1], u) , size: 52, color: u > 0.5 ? CB : CA, anchor: 'c', a: k >= Q(6) ? 0 : 1 });
    put('fJc', '$1$', { x: lerp(pc[0], qc[0], u), y: lerp(pc[1], qc[1], u) , size: 52, color: u > 0.5 ? CB : CA, anchor: 'c', a: k >= Q(6) ? 0 : 1 });
    if (k >= Q(6)) {
      const pp = POP(k, 6) || 1;
      put('fJb2', '$-1$', { x: qb[0] - 18, y: qb[1], size: 52, color: CB, anchor: 'c', k: pp, o: [qb[0] - 18, qb[1]] });
      put('fJc2', '$-1$', { x: qc[0] - 18, y: qc[1], size: 52, color: CB, anchor: 'c', k: pp, o: [qc[0] - 18, qc[1]] });
    }
    cue('f-ng', 'pop', k >= Q(6) && k < Q(6) + 0.3); cue('f-sw', 'whoosh', sw > 0 && k < Q(4.5) - FD + 0.3);
  }
  put('f-eq', '$=$', { x: 790, y, size: 52, anchor: 'c', a: A(k, 7.5) });
  const RR = [[`${v(CA, 2)}\\cdot ${v(CB, 1)} + ${v(CA, 1)}\\cdot ${v(CB, -1)}`, `${v(CA, 2)}\\cdot ${v(CB, -1)} + ${v(CA, 1)}\\cdot ${v(CB, 2)}`],
              [`${v(CA, 1)}\\cdot ${v(CB, 1)} + ${v(CA, 1)}\\cdot ${v(CB, -1)}`, `${v(CA, 1)}\\cdot ${v(CB, -1)} + ${v(CA, 1)}\\cdot ${v(CB, 2)}`]];
  const ad = `${v(CA, 2)}\\cdot ${v(CA, 1)} - ${v(CA, 1)}\\cdot ${v(CA, 1)}`;
  const RZ = [[ad, '0'], ['0', ad]];
  const MP = mulPop(k, G1, G2, 'f', 2, 2, 2, 8.5, 1.8);
  const zz = A(k, MP.end + 2.5);
  mat('fR', zz > 0.5 ? RZ : RR, 1200, y, { size: 44, cw: 330, rh: 76, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  cue('f-zz', 'pop', k >= Q(MP.end + 2.5) && k < Q(MP.end + 2.5) + 0.3);
  fm('f-ri', `$= (${ad})\\,I$`, 1380, y + 116, A(k, MP.end + 4.5), { size: 44, anchor: 'c' });
  line('f-same', '= 1 · I：就是刚才负责撤销的 B', 1380, y + 186, A(k, MP.end + 7), { size: 40, color: CB, anchor: 'c', w: 800 });
  // 换成字母
  const L0 = MP.end + 10, yl = 615;
  fm('f-gen', `$\\begin{bmatrix} a & b \\\\ c & d\\end{bmatrix}\\begin{bmatrix} d & -b \\\\ -c & a\\end{bmatrix} = (ad - bc)\\,I$`, 130, yl, A(k, L0), { size: 46 });
  fm('f-rev', `$\\begin{bmatrix} d & -b \\\\ -c & a\\end{bmatrix}\\begin{bmatrix} a & b \\\\ c & d\\end{bmatrix} = (ad - bc)\\,I$`, 1010, yl, A(k, L0 + 3), { size: 46 });
  const C0 = L0 + 6;
  fm('f-inv', `$ad - bc \\neq 0:\\quad A^{-1} = \\dfrac{1}{ad - bc}\\begin{bmatrix} d & -b \\\\ -c & a\\end{bmatrix}$`, 130, 750, A(k, C0), { size: 46 });
  term('f-det', '行列式', 'determinant', 1240, 715, A(k, C0 + 3));
  fm('f-det2', '$\\det A = ad - bc$', 1240, 790, A(k, C0 + 3), { size: 44 });
  fm('f-0', `$ad - bc = 0:$ 若 $A^{-1}$ 存在，左乘 $\\Rightarrow \\begin{bmatrix} d & -b \\\\ -c & a\\end{bmatrix} = O \\Rightarrow A = O$，矛盾`, 130, 860, A(k, C0 + 6.5), { size: 38 });
  say(k, [[0, '逆矩阵怎么找？就拿 A 来试'], [1.5, '把它改造一下：2 和 1 换个位置'], [6, '另外两个数加上负号'],
    [7.5, '把两个乘起来看看，先不算'], [8.5, '左上：A 的第 1 行碰第 1 列'], [10.3, '右上'], [12.1, '左下'], [13.9, '右下'],
    [MP.end + 2.5, '算一下：右上、左下都抵消成 0'], [MP.end + 4.5, '剩下的正好是同一个数乘单位矩阵'], [MP.end + 7, '这个数是 1：改造出来的就是 A 的逆'],
    [L0, '换成别的数，每一步都一样：交换、变号、相乘'], [L0 + 3, '反过来乘，同样四个位置算一遍，结果一样'],
    [C0, '只要 ad − bc 不是 0，两边除以它，就得到逆矩阵'], [C0 + 3, 'ad − bc 这个数叫行列式'],
    [C0 + 6.5, '要是 ad − bc 等于 0：假如有逆，左乘它'], [C0 + 8.5, '改造后的矩阵就成了零矩阵'], [C0 + 10.5, '那 a、b、c、d 全是 0，A 本身就是零矩阵'], [C0 + 13, '零矩阵乘谁都是零，不可能有逆。矛盾']]);
  frame();
}

/** 4.2.3 解 Ax = b */
function solve(t, k) {
  bgManga(); BIG();
  head('so', '— 4.2.3');
  const X = 130, cA = col(CA, 'A'), cI = col(CB, 'A^{-1}'), cb = P_('b'), gi = v => col(CB, v);
  const BT = { u: P_('5'), v: P_('3') }, MT = { m0: gi('1'), m1: gi('-1'), m2: gi('-1'), m3: gi('2') }, H = o => Object.fromEntries(Object.entries(o).map(([c, x]) => [c, hc(c, x)]));
  const hB = H(BT), hM = H(MT);
  fm('so-b', `$${cb} = ${v2x(hB.u, hB.v)}$`, 420, 290, A(k, 0), { size: 44 });
  fm('so-Ai', `$${cI} = ${m2x(hM.m0, hM.m1, hM.m2, hM.m3)}$`, 640, 290, A(k, 0.8), { size: 44 });
  const T1 = 6, T2 = 11, T3 = 16, T4 = 21, T5 = 23;
  mvChain(k, 'so', [
    { T: 0, pre: '', tok: { a: cA, x: 'x', b: cb }, f: h => `${h.a}${h.x} = ${h.b}` },
    { T: T1, pre: '', tok: { p: cI, a: cA, x: 'x', q: cI, b: cb }, f: h => `${h.p}${h.a}${h.x} = ${h.q}${h.b}` },
    { T: T2, pre: '', tok: { i: 'I', x: 'x', q: cI, b: cb }, f: h => `${h.i}${h.x} = ${h.q}${h.b}`, from: { i: ['p', 'a'] } },
    { T: T3, pre: '', tok: { x: 'x', q: cI, b: cb }, f: h => `${h.x} = ${h.q}${h.b}`, from: { x: ['i', 'x'] } }], { x: X, y0: 290, dy: 95, size: 48 });
  line('so-w2', '两边左乘 A⁻¹', 640, 385, A(k, T1 - 3.4) * OUT(k, T4 - 2.4), { size: 36, color: C.ink2 });
  line('so-w3', 'A⁻¹A = I', 640, 480, A(k, T2 - 3.4) * OUT(k, T4 - 2.4), { size: 36, color: C.ink2 });
  row(k, 'so4', [{ T: T4, fly: 1, tx: `=\\;${m2x(hM.m0, hM.m1, hM.m2, hM.m3)}${v2x(hB.u, hB.v)}` }, { T: T5, tx: `\\;=\\;${v2x('2', '1')}` }], { x: X + 30, y: 685, size: 46 });
  flyN(k, 'so4', T4, [...Object.keys(MT).map(c => [c, 'so-Ai', c, MT[c]]), ...Object.keys(BT).map(c => [c, 'so-b', c, BT[c]])], { size: 44 });
  cue('so-x', 'ding', k >= Q(T5) && k < Q(T5) + 0.3);
  const ex = A(k, T5 + 5);
  line('so-u', '解只能是它（唯一）', X, 790, A(k, T5 + 3), { size: 40, w: 900, color: C.orangeD });
  fm('so-e', `$${cA}(${cI}${cb}) = (${cA}${cI})${cb} = ${cb}$：确实是解`, X, 862, ex, { size: 44 });
  // 网格：b 点被 A⁻¹ 送回 x
  const g = ease.inOutCubic(seg(k, Q(T5), Q(T5) + 1.8));
  const pl = plane('pso', mm(lerpM(I2, AIv, g), AM), { ...PLA, cx: 1300, fa: 0, noF: true });
  const pb = mv(lerpM(I2, AIv, g), BV);
  dotAt(pl.P0(pb), C.gold, 11, A(k, 0.5));
  vTag('so-tb', pl, BV, '$b$', [40, -30], C.goldD, A(k, 0.5) * OUT(k, T5), 38);
  vTag('so-tx', pl, XV, '$x$', [40, -30], C.goldD, A(k, T5) * seg(g, 0.95, 1), 38);
  cue('so-g', 'whoosh', g > 0 && k < Q(T5) + 0.3);
  say(k, [[0, '有了逆矩阵，解方程组就是一步的事。比如 A x = b'], [T1 - 3.4, '两边同时左乘 A 的逆'], [T2 - 3.4, 'A 逆乘 A 是 I，左边只剩 x'],
    [T3 - 3.4, 'I 乘 x 就是 x'], [T4 - 2, '把 A 的逆和 b 的数放进来'], [T5, '行乘列，x 等于 2,1。网格上看：A 的逆把 b 送回了 x'],
    [T5 + 3, '而且只要 A x = b，就只能推出这个 x：解是唯一的'], [T5 + 5, '它也确实是解：A 乘 A 逆 b，结合律一合，就是 b']]);
  frame();
}

/** 4.2.4 性质：(A⁻¹)⁻¹ = A；(AB)⁻¹ = B⁻¹A⁻¹（流水线） */
function props(t, k) {
  bgManga(); BIG();
  head('pp', '— 4.2.4');
  const X = 130;
  fm('pp-1', `$AA^{-1} = A^{-1}A = I$`, X, 300, A(k, 0), { size: 44 });
  line('pp-1w', '反过来读：A 就是 A⁻¹ 的逆', X + 520, 300, A(k, 1.5), { size: 40, color: C.ink2 });
  fm('pp-1c', `$(A^{-1})^{-1} = A$`, X, 380, A(k, 3.5), { size: 44, color: C.orangeD });
  // 流水线：x → B → A；撤销：A⁻¹ → B⁻¹
  const PY = 490, bx = [800, 1060], P1 = 7;
  const pa = A(k, P1);
  if (pa > 0) {
    ctx.save(); ctx.globalAlpha = pa; ctx.strokeStyle = C.ink2; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(660, PY); ctx.lineTo(1780, PY); ctx.stroke(); ctx.restore();
    const box = (x, s, c, a, key) => { if (a <= 0) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = c; ctx.lineWidth = 4; ctx.beginPath(); ctx.roundRect(x - 60, PY - 48, 120, 96, 14); ctx.fill(); ctx.stroke(); ctx.restore(); reg({ kind: 'rect', x: x - 60, y: PY - 48, w: 120, h: 96, inset: 4, outset: 3 }); put(key, '$' + s + '$', { x, y: PY, size: 46, color: c, a, anchor: 'c' }); };
    put('pp-x', '$x$', { x: 640, y: PY - 40, size: 40, a: pa, anchor: 'c', extra: LB });
    box(bx[0], 'B', C.cyanD, pa, 'pp-bB'); box(bx[1], 'A', CA, pa, 'pp-bA');
    box(1340, 'A^{-1}', CB, A(k, P1 + 3), 'pp-bAi'); box(1600, 'B^{-1}', C.cyanD, A(k, P1 + 4.5), 'pp-bBi');
    put('pp-y', '$x$', { x: 1800, y: PY - 40, size: 40, a: A(k, P1 + 4.5), anchor: 'c', extra: LB });
  }
  fm('pp-2', `$(AB)^{-1} = B^{-1}A^{-1}$`, X, 610, A(k, P1 + 6), { size: 46, color: C.orangeD });
  const bm = (r, c) => `\\textcolor{${c}}{\\begin{bmatrix} ${r[0].join(' & ')} \\\\ ${r[1].join(' & ')} \\end{bmatrix}}`;
  const BMt = [['1', '1'], ['0', '1']], BIt = [['1', '-1'], ['0', '1']], AMt = [['2', '1'], ['1', '1']], AIt = [['1', '-1'], ['-1', '2']];
  fm('pp-ex', `$A = ${bm(AMt, CA)},\\quad B = ${bm(BMt, C.cyanD)},\\quad B^{-1} = ${bm(BIt, C.cyanD)}$`, 760, 600, A(k, P1 + 7.5), { size: 40 });
  const tA = col(CA, 'A'), tB = V_('B'), tC = V_('B^{-1}'), tD = col(CB, 'A^{-1}'), oa = OUT(k, P1 + 24.6);
  if (oa > 0) mvChain(k, 'ppc', [
    { T: P1 + 9, pre: '', y: 700, tok: { a: tA, b: tB, c: tC, d: tD }, f: h => `(${h.a}${h.b})(${h.c}${h.d})` },
    { T: P1 + 13.9, y: 800, x: X + 40, tok: { a: tA, b: bm(BMt, C.cyanD), c: bm(BIt, C.cyanD), d: tD }, f: h => `${h.a}\\big(${h.b}${h.c}\\big)${h.d}` },
    { T: P1 + 18.9, y: 800, x: 770, tok: { a: tA, i: 'I', d: tD }, f: h => `${h.a}\\,${h.i}\\,${h.d}`, from: { i: ['b', 'c'] } },
    { T: P1 + 23.2, y: 800, x: 1010, tok: { r: 'I' }, f: h => h.r, from: { r: ['a', 'i', 'd'] } }], { x: X, size: 44, a: oa });
  fm('pp-3', `$(AB)(B^{-1}A^{-1}) = A(BB^{-1})A^{-1} = AIA^{-1} = AA^{-1} = I$`, X, 720, A(k, P1 + 25), { size: 44 });
  fm('pp-4', `$(B^{-1}A^{-1})(AB) = B^{-1}(A^{-1}A)B = B^{-1}B = I$`, X, 810, A(k, P1 + 28), { size: 44 });
  say(k, [[0, '逆矩阵有几条好用的性质。先看定义'], [1.5, '反过来读：A 也把 A 逆撤销了'], [3.5, '所以 A 逆的逆，就是 A 自己'],
    [P1, '再看两个矩阵的乘积 AB：先做 B，再做 A'], [P1 + 3, '想撤销，得先撤销最后做的 A'], [P1 + 4.5, '再撤销 B'],
    [P1 + 6, '所以 AB 的逆是 B 逆乘 A 逆，顺序倒过来。就像先穿袜子再穿鞋，脱的时候得先脱鞋'],
    [P1 + 7.5, '拿具体的数试：A，再配一个推一下的 B'], [P1 + 9, '乘一下 AB 和 B 逆 A 逆'], [P1 + 10.5, '结合律：让中间的 B 和 B 逆先碰面'], [P1 + 15.5, '它们一乘是 I'], [P1 + 20.5, '剩下 A 乘 A 逆，也是 I'],
    [P1 + 25, '换成别的可逆矩阵，每一步都一样'], [P1 + 28, '另一个顺序也一样是 I']]);
  frame();
}
function propsT(t, k) {
  bgManga(); BIG();
  head('pt', '— 4.2.4');
  const X = 130;
  fm('pt-0', `$(A^{\\mathsf T})^{-1} = (A^{-1})^{\\mathsf T}$`, X, 320, A(k, 0), { size: 50, color: C.orangeD });
  fm('pt-1', `$A^{\\mathsf T}(A^{-1})^{\\mathsf T} = (A^{-1}A)^{\\mathsf T} = I^{\\mathsf T} = I$`, X, 460, A(k, 2.5), { size: 44 });
  line('pt-1w', '乘积转置 = 转置倒过来乘', X + 900, 460, A(k, 2.5), { size: 30, color: C.ink2 });
  fm('pt-2', `$(A^{-1})^{\\mathsf T}A^{\\mathsf T} = (AA^{-1})^{\\mathsf T} = I^{\\mathsf T} = I$`, X, 560, A(k, 6.5), { size: 44 });
  // 在 A 上看
  const y = 720, sz = { size: 44, cw: 76, rh: 64 };
  line('pt-e2', '例：A 是对称矩阵（Aᵀ = A），它的逆也对称：(A⁻¹)ᵀ = A⁻¹ ✓', X, y, A(k, 10), { size: 40, color: C.ink2 });
  say(k, [[0, '转置的逆，等于逆的转置'], [2.5, '证明：A 转置乘 A 逆的转置，乘积的转置等于转置倒过来乘，倒着合并'], [6.5, '另一个顺序也是 I'],
    [10, '我们的 A 恰好是对称矩阵，A 逆也对称，两边一样']]);
  frame();
}
// ════════════════════════════════════════════════════════════════
/** 行变换镜头的相位：intro / 第 j 步 / 收尾 */
function phase(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
const stepSubs = (s, SUBS) => SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });
const applyOp = (S, op) => { const c = S.map(r => r.slice());
  if (op.t === 'swap') [c[op.a], c[op.b]] = [c[op.b], c[op.a]];
  else if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  return c; };
const chain = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp(s.at(-1), op)), s), [S0.map(r => r.slice())]);
/** 画一个按 MG 排的矩阵（行变换用），被敲中的格子变色弹一下 */
function drawRows(pre, cur, op, kk, fast, ys, colf) {
  cur.forEach((r, i) => r.forEach((v, j) => {
    const tt = op ? tapOf(op, j, fast) * B : 0, changed = op && op.t !== 'swap' && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`${pre}${i}_${j}`, '$' + fmtN(v) + '$', { x: MXX(j, v), y: ys[i], size: 50, color: changed ? C.orangeD : colf(i, j), anchor: 'c', k: pk, o: [MXX(j, v), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys.at(-1) + 52, 1, MG.bar);
}

/** 4.2.5 初等矩阵：I 做一次行变换 → E；EA = 直接对 A 做这次行变换；E 可逆 */
const MGE = { x: [300, 430], bar: 0, l: 235, r: 495 };
const EY = [480, 600];
const E2 = [[1, 0], [-2, 1]];
function elem(t, k) {
  bgManga(); BIG();
  head('el', '— 4.2.5');
  MG = MGE;
  const OP = 2.5, op = { t: 'add', src: 0, tgt: 1, m: -2 }, kk = k - Q(OP);
  const cur = kk >= 0 ? rowOp('el-', kk, I2, op, EY, false) : I2;
  drawRows('el', cur, kk >= 0 ? op : null, kk, false, EY, () => C.ink);
  const done = OP + 14;
  nm('eln', k >= Q(done) ? 'E =' : 'I =', MG.l - 20, (EY[0] + EY[1]) / 2, k >= Q(done) ? C.orangeD : C.ink, 1, 50);
  term('el-t', '初等矩阵', 'elementary matrix', 140, 800, A(k, done));
  // E 乘 A
  const P1 = done + 4, y = 420, sz = { size: 44, cw: 76, rh: 64 }, a1 = A(k, P1);
  const GE = mat('elE', E2, 760, y, { ...sz, color: C.orangeD, a: a1 }), GA = mat('elA', AM, 940, y, { ...sz, color: CA, a: a1 });
  put('el-eq', '$=$', { x: 1060, y, size: 46, anchor: 'c', a: a1 });
  const MP = mulPop(k, GE, GA, 'el', 2, 2, 2, P1 + 1.5, 1.1);
  mat('elR', mm(E2, AM), 1180, y, { ...sz, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  const c2 = MP.end + 2;
  fm('el-c', `$A\\text{ 直接做 }R_2 - 2R_1:\\ [\\,1\\ \\ 1\\,] - 2[\\,2\\ \\ 1\\,] = [\\,-3\\ \\ -1\\,]$`, 700, 590, A(k, c2), { size: 44 });
  line('el-ok', '✓ 一样', 1680, 590, A(k, c2 + 2), { size: 40, w: 900, color: C.greenD });
  fm('el-w', `$EA\\text{ 第 2 行} = (-2)\\cdot(A\\text{ 第 1 行}) + 1\\cdot(A\\text{ 第 2 行})$`, 700, 680, A(k, c2 + 4), { size: 44 });
  const IV = c2 + 8.5;
  fm('el-i', `$\\text{撤销：}R_2 + 2R_1 \\Rightarrow E^{-1} = \\begin{bmatrix}1&0\\\\2&1\\end{bmatrix}$`, 700, 800, A(k, IV), { size: 40 });
  say(k, [[0, '单位矩阵 I，对它做一次行变换'], [OP, '第二行减去两倍的第一行'], [done, '得到的矩阵叫初等矩阵，记作 E'],
    [P1, '它有什么用？拿 E 去乘 A'], [P1 + 1.5, '行乘列，算一下'], [c2, '再直接对 A 做同一个行变换'], [c2 + 2, '结果一模一样'],
    [c2 + 4, '为什么？行乘列：EA 的第 2 行，就是用 E 第 2 行的 −2 和 1 去组合 A 的两行'], [c2 + 6.5, '所以：做一次行变换，就等于左乘一个初等矩阵'],
    [IV, '而每个行变换都能撤销：加回两倍的第一行。所以每个初等矩阵都可逆']]);
  frame();
}

/** 4.2.6 [A | I] 行化简 → [I | A⁻¹] */
const MGA = { x: [560, 690, 890, 1020], bar: 790, l: 495, r: 1085 };
const AY = [480, 600];
const AUG0 = [[2, 1, 1, 0], [1, 1, 0, 1]];
const AOPS = [{ t: 'swap', a: 0, b: 1 }, { t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'scale', r: 1, num: -1, den: 1 }, { t: 'add', src: 1, tgt: 0, m: -1 }];
const AST = chain(AUG0, AOPS);
const EL = [[[0, 1], [1, 0]], [[1, 0], [-2, 1]], [[1, 0], [0, -1]], [[1, -1], [0, 1]]];
function augR(t, k, s) {
  bgManga(); BIG();
  head('au', '— 4.2.6');
  MG = MGA;
  const P = phase(k, s);
  const colf = (i, j) => j < 2 ? CA : C.ink;
  // 右边：每一步的初等矩阵
  const done = P.intro ? 0 : P.tail ? 4 : P.j;
  EL.forEach((E, j) => { const a = j < done ? 1 : 0; const G = mat('auE' + j, E, 1260 + j * 150, 780, { size: 30, cw: 46, rh: 40, color: C.orangeD, a }); put('auEn' + j, `$E_${j + 1}$`, { x: 1260 + j * 150, y: 715, size: 32, color: C.orangeD, a, anchor: 'c' }); });
  if (P.intro) {
    const a = A(k, 0.5);
    AUG0.forEach((r, i) => r.forEach((v, j) => put(`au${i}_${j}`, '$' + fmtN(v) + '$', { x: MXX(j, v), y: AY[i], size: 50, color: colf(i, j), anchor: 'c', a: j < 2 ? 1 : a })));
    const ea = ease.inOutCubic(a);
    brackets(MG.l, lerp(MG.x[1] + 65, MG.r, ea), AY[0] - 52, AY[1] + 52, 1, ea > 0.6 ? MG.bar : 0);
    put('au-A', '$A$', { x: 625, y: 380, size: 40, color: CA, anchor: 'c' }); put('au-I', '$I$', { x: 955, y: 380, size: 40, color: C.ink, anchor: 'c', a });
    say(k, [[0, '逆矩阵还有一个更通用的求法：把 A 和 I 并排写'], [0.5, '然后只管对整个大矩阵做行变换，把左边化成 I']]);
    frame(); return;
  }
  const j = P.tail ? AOPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = AOPS[j], fast = s.stepBs[j] <= 8;
  let cur;
  if (op.t === 'swap') {
    const sw = ease.inOutCubic(seg(kk, 2 * B, 4 * B)), ys = [lerp(AY[0], AY[1], sw), lerp(AY[1], AY[0], sw)], dx = Math.sin(Math.PI * sw) * 60;
    AST[j].forEach((r, i) => r.forEach((v, jj) => put(`au${i}_${jj}`, '$' + fmtN(v) + '$', { x: MXX(jj, v) + (i ? -dx : dx), y: ys[i], size: 50, color: colf(i, jj), anchor: 'c' })));
    brackets(MG.l, MG.r, AY[0] - 52, AY[1] + 52, 1, MG.bar);
    cue('au-sw', 'whoosh', kk >= 2 * B && kk < 2 * B + 0.3);
  } else {
    cur = op.t === 'scale' ? scaleAnim('au' + j + '-', kk, AST[j], op, AY, fast) : rowOp('au' + j + '-', kk, AST[j], op, AY, fast);
    drawRows('au', cur, op, kk, fast, AY, colf);
  }
  if (P.tail) {
    const h = RV(k, s.introB * B + s.stepBs.reduce((a, b) => a + b, 0) * B + 0.5, 0.6);
    hl(MG.x[2] - 50, AY[0] - 40, MG.x[3] + 50, AY[1] + 40, C.green, h, 0.3);
    put('au-r', '$A^{-1}$', { x: 955, y: 380, size: 44, color: CB, anchor: 'c', a: h });
    put('au-l', '$I$', { x: 625, y: 380, size: 44, color: C.ink, anchor: 'c', a: h });
    cue('au-done', 'ding', P.kk < 0.3);
  }
  say(k, stepSubs(s, [
    [[0, '第一步：交换两行，让左上角是 1']],
    [[0, '第二行减去两倍的第一行'], [8, '左下角消成 0']],
    [[0, '第二行乘负一，主元变成 1']],
    [[0, '最后第一行减去第二行'], [8, '左边成了 I，右边正是 A 的逆，和公式算的一样']],
  ]), true);
  frame();
}
/** 4.2.6 为什么右边就是 A⁻¹ */
function augP(t, k) {
  bgManga(); BIG();
  head('ap', '— 4.2.6');
  EL.forEach((E, j) => { mat('apE' + j, E, 1260 + j * 150, 300, { size: 30, cw: 46, rh: 40, color: C.orangeD }); put('apEn' + j, `$E_${j + 1}$`, { x: 1260 + j * 150, y: 235, size: 32, color: C.orangeD, anchor: 'c' }); });
  const X = 130, L = [
    [0, `每一步行变换 = 左乘一个初等矩阵`, 0],
    [2.5, `$E_4E_3E_2E_1\\,[\\,A \\mid I\\,] = [\\,E_4E_3E_2E_1A \\mid E_4E_3E_2E_1 I\\,]$`, 1],
    [6.5, `记 $M = E_4E_3E_2E_1$。左边化成了 $I$：$MA = I$`, 1],
    [10.5, `每个 $E$ 可逆 $\\Rightarrow M$ 可逆$\\Rightarrow A = M^{-1}(MA) = M^{-1}$`, 1],
    [14.5, `$A^{-1} = (M^{-1})^{-1} = M$`, 1],
    [17.5, `右边 $= MI = M = A^{-1}$ ✓`, 2]];
  L.forEach(([k0, h, ty], i) => { const y = 290 + i * 100 + (i ? 60 : 0); if (ty === 0) line('ap' + i, h, X, y, A(k, k0), { size: 40, color: C.ink2 }); else fm('ap' + i, h, X, y, A(k, k0), { size: ty === 2 ? 46 : 40, color: ty === 2 ? C.orangeD : C.ink }); });
  line('ap-n', '乘法按列来：左右两半各乘各的', X + 1000, 450, A(k, 2.5), { size: 28, color: C.ink2 });
  say(k, [[0, '为什么右边一定是 A 逆？刚才 4 步，分别等于左乘 E₁ 到 E₄'], [2.5, '四个一起乘在大矩阵上：乘法按列来，左右两半各乘各的'],
    [6.5, '把四个乘积记作 M。左边变成了 I，就是 M 乘 A 等于 I'], [10.5, '每个初等矩阵都可逆，乘起来的 M 也可逆，所以 A 等于 M 的逆'],
    [14.5, '再取逆：A 的逆就是 M'], [17.5, '而右边 M 乘 I 正好是 M：右边就是 A 的逆。证毕']]);
  frame();
}

/** 4.2.7 可逆线性变换 */
function tinv(t, k) {
  bgManga(); BIG();
  head('ti', '— 4.2.7');
  const cyc = 6, u = (k % cyc) / cyc, f = ease.inOutCubic(seg(u, 0.05, 0.4)) * (1 - ease.inOutCubic(seg(u, 0.55, 0.9)));
  plane('pti', lerpM(I2, AM, f), { ...PLA, cx: 1430, rect: [1090, 240, 740, 640] });
  put('ti-T', u < 0.5 ? '$T$' : '$T^{-1}$', { x: 1180, y: 840, size: 46, color: u < 0.5 ? CA : CB, anchor: 'c', extra: LB });
  const X = 130;
  fm('ti-0', `$T(x) = Ax$ 可逆 $\\iff A$ 可逆`, X, 300, A(k, 0), { size: 46 });
  term('ti-t', '可逆线性变换', 'invertible linear transformation', X, 380, A(k, 1.5));
  fm('ti-1', `$A$ 可逆：令 $S(x) = A^{-1}x$`, X, 500, A(k, 4.5), { size: 40 });
  fm('ti-2', `$S(T(x)) = A^{-1}Ax = x,\\quad T(S(x)) = AA^{-1}x = x$`, X, 570, A(k, 6.5), { size: 44 });
  fm('ti-3', `反过来：$T$ 有逆 $S$。$T(S(u)+S(v)) = u+v = T(S(u+v))$`, X, 680, A(k, 11), { size: 32 });
  line('ti-3b', 'T 有逆 → 单射 → S(u)+S(v) = S(u+v)，数乘同理', X, 735, A(k, 14.5), { size: 28, color: C.ink2 });
  fm('ti-4', `$S$ 的矩阵 $B$：$BAx = ABx = x$ 对所有 $x$ $\\Rightarrow BA = AB = I$`, X, 820, A(k, 18), { size: 32 });
  say(k, [[0, '换成变换的语言：T 把 x 变成 A x'], [1.5, '能被撤销的线性变换，叫可逆线性变换，撤销它的记作 T 的逆'],
    [4.5, '如果 A 可逆，就让 S 去乘 A 的逆'], [6.5, '先 T 后 S，或先 S 后 T，x 都回到原地：S 就是 T 的逆'],
    [11, '反过来，如果 T 能撤销，撤销它的 S 是线性变换吗？把 S(u) 加 S(v) 交给 T'], [14.5, 'T 能撤销，就不会把两个不同的点送到一起，所以两边相等'],
    [18, '于是 S 有标准矩阵 B，BA 和 AB 对每个 x 都不改变 x，都等于 I：A 可逆']]);
  frame();
}

/** 4.2.8 可逆矩阵定理：12 句话一起成立 */
const IMT = [['a', 'A 可逆'], ['b', 'A 行等价于 I'], ['c', 'A 有 n 个主元'], ['d', 'Ax = 0 只有零解'], ['e', 'A 的列线性无关'], ['f', 'x ↦ Ax 是单射'],
  ['g', 'Ax = b 对每个 b 都有解'], ['h', 'A 的列张成 Rⁿ'], ['i', 'x ↦ Ax 是满射'], ['j', '有 C 使 CA = I'], ['k', '有 D 使 AD = I'], ['l', 'Aᵀ 可逆']];
const IMTP = [
  ['a', 'j', 'C = A⁻¹'], ['j', 'd', 'Ax = 0 ⇒ x = CAx = C0 = 0'], ['d', 'c', '没有自由变量 ⇒ 每一列都有主元 ⇒ n 个主元'],
  ['c', 'b', 'n×n 有 n 个主元 ⇒ 主元都在对角线上 ⇒ 最简形是 I'], ['b', 'a', '能化成 I ⇒ 可逆'],
  ['a', 'k', 'D = A⁻¹'], ['k', 'g', 'x = Db：A(Db) = (AD)b = b'], ['g', 'c', '每个 b 都有解 ⇒ 每一行都有主元 ⇒ n 个主元'],
  ['d', 'e', 'd、e、f 是同一件事的三种说法'], ['g', 'h', 'g、h、i 也是同一件事'], ['a', 'l', '(Aᵀ)⁻¹ = (A⁻¹)ᵀ；反过来 A = (Aᵀ)ᵀ']];
function imt(t, k) {
  bgManga(); BIG();
  head('im', '— 4.2.8');
  put('im-h', '对 n×n 方阵 A，下面这些说法要么全对，要么全错：', { x: 130, y: 270, size: 34, weight: 900, color: C.ink });
  const P0 = 3, ST = 3.4, cur = IMTP.findLastIndex((_, i) => k >= Q(P0 + i * ST));
  const pos = i => [i < 6 ? 150 : 980, 350 + (i % 6) * 62];
  const hot = cur >= 0 && k < Q(P0 + IMTP.length * ST) ? IMTP[cur] : null;
  IMT.forEach(([id, s], i) => {
    const [x, y] = pos(i), on = hot && (hot[0] === id || hot[1] === id), seen = IMTP.slice(0, cur + 1).some(p => p[0] === id || p[1] === id);
    if (on) hl(x - 14, y - 26, x + 640, y + 26, hot[0] === id ? C.midL : C.gold, 1, hot[0] === id ? 0.8 : 0.45);
    put('im' + id, `<span style="color:${C.orangeD}">(${id})</span> ${s}`, { x, y, size: 34, weight: 700, color: seen ? C.ink : C.ink2, a: A(k, 0.5 + i * 0.12) });
  });
  if (hot) {
    put('im-p', `<span style="color:${C.orangeD}">(${hot[0]}) ⇒ (${hot[1]})</span>　${hot[2]}`, { x: 150, y: 760, size: 36, weight: 900, color: C.ink });
    IMTP.forEach((_, i) => cue('im-c' + i, 'tick', k >= Q(P0 + i * ST) && k < Q(P0 + i * ST) + 0.3));
  }
  const EN = P0 + IMTP.length * ST;
  line('im-e', '绕一圈全都能推回来：一个成立，全部成立', 150, 760, A(k, EN), { size: 40, w: 900, color: C.orangeD });
  term('im-t', '可逆矩阵定理', 'Invertible Matrix Theorem', 150, 850, A(k, EN + 2.5));
  line('im-x', '我们的 A：全对　压扁的 P：全错', 980, 850, A(k, EN + 5), { size: 40, color: C.ink2 });
  const sub = [[0, '最后，把前面学过的东西串起来'], [0.5, '对一个方阵，这 12 句话要么全对，要么全错']];
  const SUB = ['可逆，就取 C 等于 A 的逆', 'Ax = 0 两边左乘 C，x 只能是 0', '只有零解，说明没有自由变量，每一列都有主元', '方阵有 n 个主元，主元全在对角线上，最简形就是 I',
    '能化成 I，用刚才的方法就能求出逆', '另一条路：可逆就取 D 等于 A 的逆', '对每个 b，D 乘 b 就是一个解', '每个 b 都有解，说明每一行都有主元，又回到 n 个主元',
    '线性无关、单射，和只有零解，是同一件事的不同说法', '张成、满射，和每个 b 都有解，也是一回事', '转置那条：转置的逆等于逆的转置，两边互推'];
  SUB.forEach((s, i) => sub.push([P0 + i * ST, s]));
  sub.push([EN, '所以这 12 句话连成一个圈，一个成立，全部成立'], [EN + 2.5, '这就是可逆矩阵定理'], [EN + 5, '我们的 A 全都对，压扁的 P 全都错']);
  say(k, sub);
  frame();
}

const EP_SCENES = { hook, title, def, uniq, formula, solve, props, propsT, elem, augR, augP, tinv, imt };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>def']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { def: 1, uniq: 1, formula: 2, solve: 3, props: 4, propsT: 4, elem: 5, augR: 6, augP: 6, tinv: 7, imt: 8 };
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
