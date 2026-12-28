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
  const nz = put(key, TM(zh), { x, y, size, weight: 900, color: C.ink, a, anchor }); if (!nz) return;
  if (en) put(key + 'e', TM(en), { x: anchor === 'l' ? x + sizeOf(nz)[0] + 16 : x, y: anchor === 'l' ? y + 2 : y + size * 0.95, size: size * 0.66, weight: 700, color: C.ink2, a, anchor });   // 中英文同一行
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
const EPNO = '4.3';
let NOFRAC = false;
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
const fmtN = v => { if (typeof v === 'string') return v; const r = Math.round(v * 1000) / 1000; if (NOFRAC) return String(r === 0 ? 0 : r); if (Math.abs(r - 0.5) < 1e-9) return '\\tfrac12'; if (Math.abs(r + 0.5) < 1e-9) return '-\\tfrac12'; return String(r === 0 ? 0 : r); };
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
const EPZH = '分块矩阵与 LU 分解', EPEN = 'Block Matrices & LU Factorization';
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
// ════════════════════════════════════════════════════════════════
// 4.3 分块矩阵与 LU 分解 —— 主线：A = [[2,1,1],[4,3,3],[8,7,9]] = L U，L = [[1,0,0],[2,1,0],[4,3,1]]，U = [[2,1,1],[0,1,1],[0,0,2]]
const KPN = { 1: ['分块矩阵与分块乘法', 'Block Matrices & Block Multiplication'], 2: ['列-行展开', 'Column-Row Expansion'], 3: ['分块求逆与舒尔补', 'Block Inverses & Schur Complement'],
  4: ['LU 分解', 'LU Factorization'], 5: ['用 LU 解方程组', 'Solving Ax = b with LU'], 6: ['PA = LU 与置换矩阵', 'PA = LU & Permutation Matrices'], 7: ['投入产出模型', 'The Leontief Input-Output Model'] };
const A3 = [[2, 1, 1], [4, 3, 3], [8, 7, 9]], L3 = [[1, 0, 0], [2, 1, 0], [4, 3, 1]], U3 = [[2, 1, 1], [0, 1, 1], [0, 0, 2]];
const BT = [C.violet, C.green, C.gold, C.cyan];            // 四个块的底色：左上、右上、左下、右下
const BTD = [C.violetD, C.greenD, C.goldD, C.cyanD];
const blkOf = (i, j) => (i < 2 ? 0 : 2) + (j < 2 ? 0 : 1);
/** 3×3 矩阵切成 2+1：四块分别铺底色 */
function tint(G, a, al = 0.22) {
  if (a <= 0.001) return;
  [[[0, 0], [1, 1]], [[0, 2], [1, 2]], [[2, 0], [2, 1]], [[2, 2], [2, 2]]].forEach(([p, q], b) => cellsHL(G, [p, q], BT[b], 1, al * a, 4));
}
/** 切口：竖线在第 2、3 列之间，横线在第 2、3 行之间，u1/u2 = 画出的进度 */
function cuts(G, u1, u2, nc = 3, nr = 3) {
  const xm = G.cell(0, 1)[0] + G.cw / 2, ym = G.cell(1, 0)[1] + G.rh / 2;
  if (u1 > 0 && nc === 3) dashed([xm, G.t], [xm, lerp(G.t, G.b, u1)], C.ink2, 3);
  if (u2 > 0 && nr === 3) dashed([G.l, ym], [lerp(G.l, G.r, u2), ym], C.ink2, 3);
}
/** 一个 bmatrix 的 KaTeX，每格带 htmlClass（cls+i+j），可被 land() 代入 */
const bm = (rows, cls, colf) => `\\begin{bmatrix}${rows.map((r, i) => r.map((v, j) => { const s = hc(cls + i + j, fmtN(v)); return colf ? col(colf(i, j), s) : s; }).join(' & ')).join(' \\\\ ')}\\end{bmatrix}`;
/** 到点才显示（算出来的结果），带一声 tick */
function popIn(key, cls, k, k0, silent) { slots(key, cls).forEach(t => { t.el.style.visibility = k >= Q(k0) ? 'visible' : 'hidden'; }); if (!silent) cue(`${key}^${cls}`, 'tick', k >= Q(k0) && k < Q(k0) + 0.3); }
const bx = (c, s) => hc(c, s);
/** 把 mat() 的格子飞进 KaTeX 的格子：rows 给出源格 [i,j]，按 cls+r+c 排 */
function flyCells(k, key, cls, src, map, k0, o = {}) {
  map.forEach((r, ri) => r.forEach(([si, sj, tx, ftx], ci) => land(k, key, cls + ri + ci, ctr(`${src}${si}_${sj}`), tx, k0, { d: o.d ?? 1.6, size: o.size ?? 44, from: o.from, fromTex: ftx, silent: ri + ci > 0 || o.silent })));
}

/** Hook：同一个 A，b 换了又换，每次都从头消元 */
function hook(t, k) {
  bgManga();
  const MV = 10, mvu = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const cx = lerp(900, 1260, mvu), y = 560;
  const BS = [[4, 10, 24], [1, 3, 9], [3, 8, 20], [0, 2, 6], [5, 11, 27], [2, 6, 16]];
  const cyc = 2, n = Math.max(0, Math.min(BS.length - 1, Math.floor((k - Q(1)) / (cyc * 1.0))));
  const rows = A3.map((r, i) => [...r, BS[n][i]]);
  const a0 = ease.outCubic(seg(k, 0, 0.4));
  const G = mat('hk', rows, cx, y, { size: 56, cw: 104, rh: 92, a: a0, col: (i, j) => j === 3 ? C.orangeD : C.ink, k: (i, j) => j === 3 ? 1 + 0.25 * tri(seg(k - Q(1) - n * cyc, 0, 0.5)) : 1 });
  const bx = (G.cell(0, 2)[0] + G.cell(0, 3)[0]) / 2;
  ctx.save(); ctx.globalAlpha = a0; ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(bx, G.t + 12); ctx.lineTo(bx, G.b - 12); ctx.stroke(); ctx.restore();
  // 每一轮：三个要消成 0 的位置依次闪一下
  if (k >= Q(1)) {
    const kk = (k - Q(1)) - n * cyc;
    [[1, 0], [2, 0], [2, 1]].forEach(([i, j], q) => { const s = 0.35 + q * 0.4, u = seg(kk, s, s + 0.35); if (u > 0 && u < 1) { cellsHL(G, [[i, j]], C.gold, 1, 0.55 * tri(u), 6); } cue(`hk-t${n}${q}`, 'tap', kk >= s && kk < s + 0.3); });
    put('hk-n', `第 ${n + 1} 次消元`, { x: cx, y: G.t - 50, size: 40, weight: 900, color: C.orangeD, anchor: 'c', k: 1 + 0.2 * tri(seg(kk, 0, 0.4)), o: [cx, G.t - 50] });
  }
  const mvEnd = Q(MV) + 1.6;
  const q1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), q2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(110, 450 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '同一个 A，b 换了又换', { x: 158, y: 450, size: 50, weight: 700, color: C.ink2, a: q1, dy: (1 - q1) * 20 });
  const n2 = put('hk-q2', `消元能不能<span class="hk-key" style="color:${C.orangeD}">存起来</span>？`, { x: 158, y: 546, size: 64, weight: 900, color: C.ink, a: q2, dy: (1 - q2) * 20 });
  underline(n2, 'hk-key', ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4)));
  say(k, [[0, '解 A x = b：消元'], [1, '来了个新的 b'], [3, '又得从头消一遍'], [5, '再换，再消'], [7.5, 'A 没变，活却一遍遍重干'],
    [MV, '消元的功夫，能存起来吗？']]);
  frame();
}

/** 4.3.1 分块矩阵：切两刀，四块飞出来，A 变成“矩阵的矩阵” */
function blk(t, k) {
  bgManga(); BIG();
  head('bk', '— 4.3.1');
  const y = 560, sz = { size: 58, cw: 110, rh: 96 };
  const G = mat('bkA', A3, 420, y, sz); nm('bkAn', 'A =', G.l - 20, y, C.ink);
  const c1 = ease.inOutCubic(seg(k, Q(1.5), Q(1.5) + 1.2)), c2 = ease.inOutCubic(seg(k, Q(3), Q(3) + 1.2));
  cuts(G, c1, c2); cue('bk-c1', 'whoosh', c1 > 0 && k < Q(1.5) + 0.3); cue('bk-c2', 'whoosh', c2 > 0 && k < Q(3) + 0.3);
  tint(G, A(k, 5));
  // 四块一起飞到右边，散开一点
  const FL = 7, u = ease.inOutCubic(seg(k, Q(FL), Q(FL) + 2)), DX = 640, gap = 34;
  const BL = [[[0, 2], [0, 2], -1, -1], [[0, 2], [2, 3], 1, -1], [[2, 3], [0, 2], -1, 1], [[2, 3], [2, 3], 1, 1]];
  const NAMES = ['A_{11}', 'A_{12}', 'A_{21}', 'A_{22}'];
  BL.forEach(([[r0, r1], [c0, c1_], sx, sy], b) => {
    if (u <= 0) return;
    const sub = A3.slice(r0, r1).map(r => r.slice(c0, c1_));
    const scx = (G.cell(0, c0)[0] + G.cell(0, c1_ - 1)[0]) / 2, scy = (G.cell(r0, 0)[1] + G.cell(r1 - 1, 0)[1]) / 2;
    const S = mat('bkB' + b, sub, scx + DX * u + sx * gap * u, scy + sy * gap * u, { ...sz, ba: u, brCol: BTD[b] });
    cellsHL(S, [[0, 0], [sub.length - 1, sub[0].length - 1]], BT[b], 1, 0.22 * u, 4);
    const la = A(k, FL + 3 + b * 0.5);
    put('bkN' + b, '$' + NAMES[b] + '$', { x: (S.l + S.r) / 2, y: sy < 0 ? S.t - 34 : S.b + 36, size: 44, color: BTD[b], anchor: 'c', a: la });
  });
  const BF = FL + 6.5;
  fm('bk-f', `$A = \\begin{bmatrix} ${col(BTD[0], 'A_{11}')} & ${col(BTD[1], 'A_{12}')} \\\\ ${col(BTD[2], 'A_{21}')} & ${col(BTD[3], 'A_{22}')} \\end{bmatrix}$`, 1450, y, A(k, BF), { size: 50 });
  term('bk-t', '分块矩阵', 'block matrix', 1450, 760, A(k, BF + 2));
  say(k, [[0, '这次的主角：一个 3×3 的矩阵 A'], [1.5, '竖着切一刀'], [3, '再横着切一刀'], [5, '切成了四块'],
    [FL, '每一块本身也是一个矩阵'], [FL + 3, '左上叫 A 一一，右上 A 一二，左下 A 二一，右下 A 二二'],
    [BF, '这样看，A 就成了一个 2×2 的“矩阵的矩阵”'], [BF + 2, '这叫分块矩阵。切法随你，只要横着竖着都切到底']]);
  frame();
}

/** 4.3.1 分块乘法：A x，把块当成数来乘；证明：每个数的那串和按切口分两段 */
const X3 = [1, -1, 1];
function bmul(t, k) {
  bgManga(); BIG();
  head('bm', '— 4.3.1');
  const y1 = 330, sz = { size: 42, cw: 72, rh: 62 };
  const G = mat('bmA', A3, 230, y1, sz); tint(G, 1); cuts(G, 1, 1);
  const GX = mat('bmx', X3.map(v => [v]), 430, y1, { ...sz, cw: 80 });
  cuts(GX, 0, 1, 1, 3);
  put('bmx1', '$x_1$', { x: GX.r + 34, y: (GX.cell(0, 0)[1] + GX.cell(1, 0)[1]) / 2, size: 34, color: C.ink2, anchor: 'c' });
  put('bmx2', '$x_2$', { x: GX.r + 34, y: GX.cell(2, 0)[1], size: 34, color: C.ink2, anchor: 'c' });
  const a1 = A(k, 2.5);
  put('bm-eq', '$=$', { x: 560, y: y1, size: 46, anchor: 'c', a: a1 });
  const B1 = `${col(BTD[0], 'A_{11}')}x_1 + ${col(BTD[1], 'A_{12}')}x_2`, B2 = `${col(BTD[2], 'A_{21}')}x_1 + ${col(BTD[3], 'A_{22}')}x_2`;
  fm('bm-bf', `$\\begin{bmatrix} ${B1} \\\\ ${B2} \\end{bmatrix}$`, 600, y1, a1, { size: 44 });
  // 四个小乘法，数字从 A 和 x 飞过去
  const P1 = 6, ys = [520, 640, 760], o2 = OUT(k, 30);
  const L1 = `$${col(BTD[0], 'A_{11}')}x_1 = ${bx('ba', bm([[2, 1], [4, 3]], 'a', () => BTD[0]))}${bx('bx', bm([[1], [-1]], 'x'))} ${bx('br', '= ' + bm([[1], [1]], 'r'))}$`;
  const L2 = `$${col(BTD[1], 'A_{12}')}x_2 = ${bx('ba', bm([[1], [3]], 'a', () => BTD[1]))}\\cdot ${hc('x00', '1')} ${bx('br', '= ' + bm([[1], [3]], 'r'))}$`;
  const L3_ = `$${col(BTD[2], 'A_{21}')}x_1 = ${bx('ba', bm([[8, 7]], 'a', () => BTD[2]))}${bx('bx', bm([[1], [-1]], 'x'))} = ${hc('r00', '1')}$`;
  const L4 = `$${col(BTD[3], 'A_{22}')}x_2 = ${hc('a00', col(BTD[3], '9'))}\\cdot ${hc('x00', '1')} = ${hc('r00', '9')}$`;
  const LS = [[L1, 130, 540, P1], [L2, 760, 540, P1 + 5], [L3_, 130, 720, P1 + 9], [L4, 760, 720, P1 + 13]];
  LS.forEach(([h, x, y, k0], i) => {
    const a = (k >= Q(k0) - 2 ? 1 : 0) * o2; if (a <= 0) return;
    fm('bmL' + i, h, x, y, a, { size: 40 });
  });
  const fl = (i, cls, srcs, k0) => srcs.forEach(([key, tx], q) => land(k, 'bmL' + i, cls + q, ctr(key), tx, k0, { d: 1.6, size: 42, silent: q > 0 }));
  if (o2 > 0) {
    // L1
    flyCells(k, 'bmL0', 'a', 'bmA', [[[0, 0, '2'], [0, 1, '1']], [[1, 0, '4'], [1, 1, '3']]], P1, { size: 42 });
    flyCells(k, 'bmL0', 'x', 'bmx', [[[0, 0, '1']], [[1, 0, '-1']]], P1 + 1.8, { size: 42 });
    popIn('bmL0', 'r00', k, P1 + 3.4); popIn('bmL0', 'r10', k, P1 + 3.4, 1); boxIn('bmL0', 'ba', k, Q(P1) - 1.6, Q(P1)); boxIn('bmL0', 'bx', k, Q(P1 + 1.8) - 1.6, Q(P1 + 1.8)); boxIn('bmL0', 'br', k, Q(P1 + 3.4) - 0.4, Q(P1 + 3.4));
    // L2
    flyCells(k, 'bmL1', 'a', 'bmA', [[[0, 2, '1']], [[1, 2, '3']]], P1 + 5, { size: 42 });
    land(k, 'bmL1', 'x00', ctr('bmx2_0'), '1', P1 + 6.2, { d: 1.4, size: 42, silent: true });
    popIn('bmL1', 'r00', k, P1 + 7.4); popIn('bmL1', 'r10', k, P1 + 7.4, 1); boxIn('bmL1', 'ba', k, Q(P1 + 5) - 1.6, Q(P1 + 5)); boxIn('bmL1', 'br', k, Q(P1 + 7.4) - 0.4, Q(P1 + 7.4));
    // L3
    flyCells(k, 'bmL2', 'a', 'bmA', [[[2, 0, '8'], [2, 1, '7']]], P1 + 9, { size: 42 });
    flyCells(k, 'bmL2', 'x', 'bmx', [[[0, 0, '1']], [[1, 0, '-1']]], P1 + 10.4, { size: 42 });
    popIn('bmL2', 'r00', k, P1 + 11.6); boxIn('bmL2', 'ba', k, Q(P1 + 9) - 1.6, Q(P1 + 9)); boxIn('bmL2', 'bx', k, Q(P1 + 10.4) - 1.6, Q(P1 + 10.4));
    // L4
    land(k, 'bmL3', 'a00', ctr('bmA2_2'), '9', P1 + 13, { d: 1.4, size: 42 });
    land(k, 'bmL3', 'x00', ctr('bmx2_0'), '1', P1 + 14.2, { d: 1.4, size: 42, silent: true });
    popIn('bmL3', 'r00', k, P1 + 15.4);
  }
  // 合起来：= [2, 4, 10]
  const SUM = P1 + 17.5;
  put('bm-eq2', '$=$', { x: 940, y: y1, size: 46, anchor: 'c', a: A(k, SUM - 1.6) });
  fm('bm-res', `$${bx('bs', bm([[2], [4], [10]], 's'))}$`, 980, y1, A(k, SUM - 1.6), { size: 44 });
  boxIn('bm-res', 'bs', k, Q(SUM) - 1.8, Q(SUM));
  if (o2 > 0) {
    const c = (i, cls) => { const s = slots('bmL' + i, cls)[0]; return s ? [s.x, s.y] : null; };
    land(k, 'bm-res', 's00', [c(0, 'r00'), c(1, 'r00')].filter(Boolean), '2', SUM, { d: 1.8, size: 44, fromTex: ['1', '1'] });
    land(k, 'bm-res', 's10', [c(0, 'r10'), c(1, 'r10')].filter(Boolean), '4', SUM + 1, { d: 1.8, size: 44, fromTex: ['1', '3'], silent: true });
    land(k, 'bm-res', 's20', [c(2, 'r00'), c(3, 'r00')].filter(Boolean), '10', SUM + 2, { d: 1.8, size: 44, fromTex: ['1', '9'], silent: true });
  }
  // 证明：第 1 个数的那串和，按切口分两段
  const PR = 31, pa = A(k, PR);
  const brace = (s, c, lab) => `\\underbrace{${s}}_{\\textstyle ${col(c, lab)}}`;
  fm('bm-p1', `$\\text{第 1 个数} = ${brace('2\\cdot 1 + 1\\cdot(-1)', BTD[0], 'A_{11}x_1\\text{ 的第 1 个数}')} + ${brace('1\\cdot 1', BTD[1], 'A_{12}x_2\\text{ 的第 1 个数}')}$`, 130, 560, pa, { size: 40 });
  line('bm-p2', '每个数都是“一行乘一列”的一串乘积之和；把这串和在切口处分成两段，就是两块的乘积相加', 130, 720, A(k, PR + 4), { size: 40, color: C.ink2 });
  line('bm-p3', '只要 A 的列和 x 的行在同一处切开，任何切法、任何矩阵相乘都成立', 130, 790, A(k, PR + 7), { size: 40, w: 900, color: C.orangeD });
  say(k, [[0, '分块有什么用？拿 A 去乘一个向量 x'], [1, 'x 也在同一个位置切一刀：上面两个数叫 x₁，下面一个叫 x₂'],
    [2.5, '把块当成数，像 2×2 矩阵乘向量一样写出来'],
    [P1, '先算 A 一一乘 x₁'], [P1 + 3, '得到 1，1'], [P1 + 5, 'A 一二乘 x₂：1，3'], [P1 + 9, 'A 二一乘 x₁：8 减 7，得 1'], [P1 + 13, 'A 二二乘 x₂：9'],
    [SUM, '上下两块各加起来：2，4，10'], [SUM + 3.5, '直接用 A 乘 x，结果也是这三个数。为什么分块也对？'],
    [PR, '看第一个数：它本来是三项乘积相加'], [PR + 2, '前两项正好是 A 一一乘 x₁，最后一项是 A 一二乘 x₂'],
    [PR + 4, '每个数都是一串乘积的和，按切口把这串和分成两段，就是两块乘积相加'], [PR + 7, '所以只要切口对得上，分块乘法永远成立']]);
  frame();
}

/** 4.3.2 列-行展开：两个矩阵相乘 = 每一列乘对应的那一行，再加起来 */
const LL = [[1, 0], [2, 1]], UU = [[2, 1], [0, 1]];
function outer(t, k) {
  bgManga(); BIG();
  head('ou', '— 4.3.2');
  const y1 = 330, sz = { size: 46, cw: 80, rh: 68 };
  const GL = mat('ouL', LL, 230, y1, { ...sz, color: C.violetD }), GU = mat('ouU', UU, 430, y1, { ...sz, color: C.greenD });
  const a1 = A(k, 1.5);
  put('ou-eq', '$=$', { x: 550, y: y1, size: 46, anchor: 'c', a: a1 });
  const MP = mulPop(k, GL, GU, 'ou', 2, 2, 2, 1.5, 1);
  mat('ouR', mm(LL, UU), 660, y1, { ...sz, ba: MP.ba, ca: MP.ca, k: MP.pk }); MP.draw();
  // 拆：L 的第 1 列 × U 的第 1 行
  const S1 = MP.end + 2.5, y2 = 640;
  const tk = (k0) => ease.inOutCubic(seg(k, Q(k0), Q(k0) + 1.8));
  const u1 = tk(S1), u2 = tk(S1 + 7);
  const piece = (key, sub, G, si, sj, tx, ty, u, c) => {
    if (u <= 0) return null;
    const sx = sub[0].length === 1 ? G.cell(0, sj)[0] : (G.cell(0, 0)[0] + G.cell(0, 1)[0]) / 2, sy = sub.length === 1 ? G.cell(si, 0)[1] : (G.cell(0, 0)[1] + G.cell(1, 0)[1]) / 2;
    return mat(key, sub, lerp(sx, tx, u), lerp(sy, ty, u), { ...sz, color: c, ba: u });
  };
  if (u1 > 0) { cellsHL(GL, [[0, 0], [1, 0]], C.violet, 1, 0.25 * (1 - seg(k, Q(S1 + 6), Q(S1 + 6.5))), 6); cellsHL(GU, [[0, 0], [0, 1]], C.green, 1, 0.25 * (1 - seg(k, Q(S1 + 6), Q(S1 + 6.5))), 6); }
  const C1 = piece('ouc1', [[1], [2]], GL, 0, 0, 180, y2, u1, C.violetD), R1 = piece('our1', [[2, 1]], GU, 0, 0, 340, y2, u1, C.greenD);
  if (u2 > 0) { cellsHL(GL, [[0, 1], [1, 1]], C.violet, 1, 0.25 * (1 - seg(k, Q(S1 + 13), Q(S1 + 13.5))), 6); cellsHL(GU, [[1, 0], [1, 1]], C.green, 1, 0.25 * (1 - seg(k, Q(S1 + 13), Q(S1 + 13.5))), 6); }
  const C2 = piece('ouc2', [[0], [1]], GL, 0, 1, 880, y2, u2, C.violetD), R2 = piece('our2', [[0, 1]], GU, 1, 0, 1040, y2, u2, C.greenD);
  let M1, M2;
  if (C1 && R1) {
    put('ou-e1', '$=$', { x: 470, y: y2, size: 46, anchor: 'c', a: A(k, S1 + 2) });
    M1 = mulPop(k, C1, R1, 'ou1', 2, 2, 1, S1 + 2.5, 0.8);
    mat('ouO1', [[2, 1], [4, 2]], 600, y2, { ...sz, ba: M1.ba, ca: M1.ca, k: M1.pk }); M1.draw();
  }
  if (C2 && R2) {
    put('ou-pl', '$+$', { x: 790, y: y2, size: 46, anchor: 'c', a: A(k, S1 + 7) });
    put('ou-e2', '$=$', { x: 1160, y: y2, size: 46, anchor: 'c', a: A(k, S1 + 9) });
    M2 = mulPop(k, C2, R2, 'ou2', 2, 2, 1, S1 + 9.5, 0.6);
    mat('ouO2', [[0, 0], [0, 1]], 1290, y2, { ...sz, ba: M2.ba, ca: M2.ca, k: M2.pk }); M2.draw();
  }
  const SM = S1 + 14.5;
  put('ou-e3', '$=$', { x: 1420, y: y2, size: 46, anchor: 'c', a: A(k, SM) });
  const GS = mat('ouS', [[2, 1], [4, 3]], 1550, y2, { ...sz, ba: A(k, SM), ca: () => (k >= Q(SM + 0.6) ? 1 : 0) });
  if (C1 && C2) [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(([i, j], q) => land(k, 'ouS' + i + '_' + j, 'm', [ctr(`ouO1${i}_${j}`), ctr(`ouO2${i}_${j}`)].filter(Boolean), fmtN([[2, 1], [4, 3]][i][j]), SM + 0.6, { d: 1.6, size: 46, silent: q > 0 }));
  line('ou-same', '和上面一样', 1550, y2 + 100, A(k, SM + 2.5), { size: 40, color: C.greenD, anchor: 'c' });
  term('ou-t', '外积', 'outer product：列 × 行', 140, 470, A(k, S1 + 4.5));
  const PR = SM + 5;
  fm('ou-p', `$\\begin{bmatrix} ${col(C.violetD, 'c_1')} & ${col(C.violetD, 'c_2')} \\end{bmatrix}\\begin{bmatrix} ${col(C.greenD, 'r_1')} \\\\ ${col(C.greenD, 'r_2')} \\end{bmatrix} = ${col(C.violetD, 'c_1')}${col(C.greenD, 'r_1')} + ${col(C.violetD, 'c_2')}${col(C.greenD, 'r_2')}$`, 900, 330, A(k, PR), { size: 44 });
  line('ou-p2', '左边按列切、右边按行切，用分块乘法', 900, 430, A(k, PR + 2), { size: 40, color: C.ink2 });
  say(k, [[0, '再看两个矩阵相乘。这两个是特意挑的，后面会揭晓'], [1.5, '行乘列，算出来是 2，1，4，3'],
    [S1, '换个算法：拿左边的第一列，配右边的第一行'], [S1 + 2.5, '一列乘一行：每个格子就是两个数相乘，乘法表一样'], [S1 + 4.5, '一列乘一行叫外积'],
    [S1 + 7, '第二列配第二行，也做一次外积'], [SM, '两个外积加起来'], [SM + 2.5, '和行乘列算的完全一样'],
    [PR, '为什么？把左边按列切开，右边按行切开，当成分块乘法'], [PR + 2, '块乘块，正好是第一列乘第一行，加上第二列乘第二行'], [PR + 4.5, '所以任何矩阵乘积，都能拆成一列乘一行的外积之和']]);
  frame();
}
// ════════════════════════════════════════════════════════════════
/** 4.3.3 舒尔补：像 2×2 消元那样，用块消掉左下角 */
function schur(t, k) {
  bgManga(); BIG();
  head('sc', '— 4.3.3');
  const X = 130;
  const fr = (a, b) => `\\tfrac{${a}}{${b}}`;
  fm('sc-0', `$\\begin{bmatrix} 1 & 0 \\\\ -${fr('c', 'a')} & 1 \\end{bmatrix}\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix} = \\begin{bmatrix} a & b \\\\ 0 & d - ${fr('c', 'a')}\\,b \\end{bmatrix}$`, X, 300, A(k, 1), { size: 40 });
  line('sc-0n', '第 2 行减去 c/a 倍的第 1 行：行变换就是左乘初等矩阵', 960, 300, A(k, 3), { size: 30, color: C.ink2 });
  const B11 = col(BTD[0], 'A_{11}'), B12 = col(BTD[1], 'A_{12}'), B21 = col(BTD[2], 'A_{21}'), B22 = col(BTD[3], 'A_{22}');
  fm('sc-1', `$\\begin{bmatrix} I & 0 \\\\ -${B21}${B11}^{-1} & I \\end{bmatrix}\\begin{bmatrix} ${B11} & ${B12} \\\\ ${B21} & ${B22} \\end{bmatrix} = \\begin{bmatrix} ${B11} & ${B12} \\\\ 0 & ${B22} - ${B21}${B11}^{-1}${B12} \\end{bmatrix}$`, X, 440, A(k, 6), { size: 40 });
  line('sc-1n', '假设 A₁₁ 可逆；A₁₁⁻¹ 放在 A₂₁ 右边（乘法不能交换顺序）', X + 40, 535, A(k, 8.5), { size: 30, color: C.ink2 });
  fm('sc-2', `$\\text{左下：}-${B21}${B11}^{-1}\\,${B11} + I\\,${B21} = -${B21} + ${B21} = 0$`, X + 40, 620, A(k, 12), { size: 44 });
  fm('sc-3', `$\\text{右下：}-${B21}${B11}^{-1}\\,${B12} + I\\,${B22}$`, X + 40, 690, A(k, 15.5), { size: 44 });
  line('sc-3n', '分块乘法，把块当成数', 1200, 655, A(k, 12), { size: 30, color: C.ink2 });
  const TM0 = 19;
  term('sc-t', '舒尔补', 'Schur complement', X, 790, A(k, TM0));
  fm('sc-S', `$S = ${B22} - ${B21}${B11}^{-1}${B12}$`, 640, 790, A(k, TM0), { size: 46 });
  say(k, [[0, '换成字母，每一步都一样。先看 2×2 的消元'], [1, '第二行减去 a 分之 c 倍的第一行，左下角变成 0'], [3, '这一步就是左乘一个初等矩阵'],
    [6, '把每个数换成块，一模一样的操作，也能把左下那块消成 0'], [8.5, '只是除以 a 要换成乘 A 一一的逆，而且要放对位置'],
    [12, '为什么对？用分块乘法，把块当成数来乘：左下正好抵消成 0'], [15.5, '右下剩下 A 二二减去这一串'],
    [TM0, '右下这块叫 A 一一的舒尔补，记作 S'], [TM0 + 2.5, '刚才算出的 2，就是我们 A 的舒尔补']]);
  frame();
}

/** 4.3.3 在我们的 A 上算 S：A₁₁⁻¹（4.2.2 公式）→ A₂₁A₁₁⁻¹ → S = 2 */
function schurN(t, k) {
  bgManga(); BIG();
  head('sn', '— 4.3.3');
  const y = 560, sz = { size: 54, cw: 100, rh: 88 };
  const G = mat('snA', A3, 385, y, sz); tint(G, 1); cuts(G, 1, 1); nm('snAn', 'A =', G.l - 20, y, C.ink);
  const X = 720, h = '\\tfrac12';
  // 1) A11 的逆：det = 2·3 − 1·4 = 2
  const P1 = 1;
  fm('sn-1', `$${col(BTD[0], 'A_{11}')}^{-1} = ${bx('b1', `${h}\\begin{bmatrix} ${hc('i00', '3')} & ${hc('i01', '-1')} \\\\ ${hc('i10', '-4')} & ${hc('i11', '2')} \\end{bmatrix}`)}$`, X, 330, A(k, P1), { size: 42 });
  boxIn('sn-1', 'b1', k, Q(P1 + 2.5) - 2, Q(P1 + 2.5));
  [['i00', 1, 1, '3', '3'], ['i11', 0, 0, '2', '2'], ['i01', 0, 1, '-1', '1'], ['i10', 1, 0, '-4', '4']].forEach(([c, i, j, tx, ft], q) =>
    land(k, 'sn-1', c, ctr(`snA${i}_${j}`), tx, P1 + 2.5, { d: 2, size: 54, from: C.ink, fromTex: ft, silent: q > 0 }));
  line('sn-1n', 'ad − bc = 2·3 − 1·4 = 2', X + 520, 330, A(k, P1 + 4), { size: 30, color: C.ink2 });
  // 2) A21 A11⁻¹ = [−2 3]
  const P2 = P1 + 7.5;
  fm('sn-2', `$${col(BTD[2], 'A_{21}')}${col(BTD[0], 'A_{11}')}^{-1} = ${bx('b2', `\\begin{bmatrix} ${hc('a0', '8')} & ${hc('a1', '7')} \\end{bmatrix}\\cdot${h}\\begin{bmatrix} 3 & -1 \\\\ -4 & 2 \\end{bmatrix}`)} ${bx('r2', `= \\begin{bmatrix} ${hc('r0', '-2')} & ${hc('r1', '3')} \\end{bmatrix}`)}$`, X, 470, A(k, P2) , { size: 42 });
  boxIn('sn-2', 'b2', k, Q(P2 + 1.6) - 1.6, Q(P2 + 1.6));
  land(k, 'sn-2', 'a0', ctr('snA2_0'), '8', P2 + 1.6, { d: 1.6, size: 54 }); land(k, 'sn-2', 'a1', ctr('snA2_1'), '7', P2 + 1.6, { d: 1.6, size: 54, silent: true });
  boxIn('sn-2', 'r2', k, Q(P2 + 4) - 0.4, Q(P2 + 4)); popIn('sn-2', 'r0', k, P2 + 4); popIn('sn-2', 'r1', k, P2 + 4, 1);
  line('sn-2n', '½·(8·3 + 7·(−4))＝−2，½·(8·(−1) + 7·2)＝3', X, 545, A(k, P2 + 4), { size: 28, color: C.ink2 });
  // 3) S = 9 − [−2 3][1;3] = 2
  const P3 = P2 + 8;
  fm('sn-3', `$\\text{右下} = ${bx('b3', `${hc('d', '9')} - ${bx('bm3', `\\begin{bmatrix} ${hc('m0', '-2')} & ${hc('m1', '3')} \\end{bmatrix}`)}\\begin{bmatrix} ${hc('c0', '1')} \\\\ ${hc('c1', '3')} \\end{bmatrix}`)} ${bx('r3', '= 9 - 7 = ' + hc('s', '2'))}$`, X, 650, A(k, P3), { size: 44 });
  boxIn('sn-3', 'b3', k, Q(P3 + 1.6) - 1.6, Q(P3 + 1.6));
  land(k, 'sn-3', 'd', ctr('snA2_2'), '9', P3 + 1.6, { d: 1.6, size: 54 });
  land(k, 'sn-3', 'c0', ctr('snA0_2'), '1', P3 + 1.6, { d: 1.6, size: 54, silent: true }); land(k, 'sn-3', 'c1', ctr('snA1_2'), '3', P3 + 1.6, { d: 1.6, size: 54, silent: true });
  const s2 = slots('sn-2', 'r0')[0], s3 = slots('sn-2', 'r1')[0];
  boxIn('sn-3', 'bm3', k, Q(P3 + 3.4) - 1.6, Q(P3 + 3.4));
  land(k, 'sn-3', 'm0', s2 ? [s2.x, s2.y] : null, '-2', P3 + 3.4, { d: 1.6, size: 42 }); land(k, 'sn-3', 'm1', s3 ? [s3.x, s3.y] : null, '3', P3 + 3.4, { d: 1.6, size: 42, silent: true });
  boxIn('sn-3', 'r3', k, Q(P3 + 6) - 0.4, Q(P3 + 6));
  const ok = A(k, P3 + 8.5);
  line('sn-ok', '右下剩下 2：一个数，而且不是 0', X, 780, ok, { size: 40, w: 900, color: C.orangeD });
  say(k, [[0, '分块还能做什么？像消元一样，把左下那块 8、7 消成 0'], [P1, '要用 A 一一的逆：2×2 的逆矩阵公式'], [P1 + 2.5, '对角两个数换位置，另外两个变号'], [P1 + 4, 'ad 减 bc 等于 2，所以前面乘二分之一'],
    [P2, '第二块行要减去多少倍的第一块行？A 二一乘 A 一一的逆'], [P2 + 2.5, '因为它再乘 A 一一，正好是 A 二一，左下就消成 0'], [P2 + 4, '得到 −2 和 3'],
    [P3, '右下也跟着减：9 减去它，再乘右上那块'], [P3 + 3.4, '−2 乘 1，加 3 乘 3，是 7'], [P3 + 6, '9 减 7，右下剩 2'], [P3 + 8.5, '记住这个 2，它马上还会再出现']]);
  frame();
}

/** 4.3.3 分块求逆：块上三角的逆 + “A 可逆 ⇔ S 可逆” */
function binv(t, k) {
  bgManga(); BIG();
  head('bi', '— 4.3.3');
  const X = 130;
  const B11 = col(BTD[0], 'A_{11}'), B12 = col(BTD[1], 'A_{12}');
  fm('bi-0', `$\\begin{bmatrix} ${B11} & ${B12} \\\\ 0 & S \\end{bmatrix}^{-1} = \\begin{bmatrix} ${B11}^{-1} & -${B11}^{-1}${B12}S^{-1} \\\\ 0 & S^{-1} \\end{bmatrix}$`, X, 320, A(k, 1), { size: 42 });
  line('bi-0n', '先猜：对角两块各自取逆', 1220, 320, A(k, 1), { size: 30, color: C.ink2 });
  fm('bi-1', `$\\text{乘一下：右上} = ${B11}\\big(-${B11}^{-1}${B12}S^{-1}\\big) + ${B12}S^{-1} = -${B12}S^{-1} + ${B12}S^{-1} = 0$`, X, 460, A(k, 4.5), { size: 44 });
  fm('bi-2', `$\\text{左上} = ${B11}${B11}^{-1} = I,\\quad \\text{右下} = SS^{-1} = I,\\quad \\text{左下} = 0$`, X, 540, A(k, 8.5), { size: 44 });
  line('bi-3', '反过来乘也一样是 I（右上：A₁₁⁻¹A₁₂ − A₁₁⁻¹A₁₂S⁻¹S = 0）', X, 610, A(k, 11.5), { size: 30, color: C.ink2 });
  const C0 = 15;
  fm('bi-4', `$E\\,A = \\begin{bmatrix} ${B11} & ${B12} \\\\ 0 & S \\end{bmatrix},\\quad E = \\begin{bmatrix} I & 0 \\\\ -${col(BTD[2], 'A_{21}')}${B11}^{-1} & I \\end{bmatrix}\\ \\text{可逆}$`, X, 720, A(k, C0), { size: 44 });
  line('bi-5', 'A₁₁ 可逆时：A 可逆 ⟺ S 可逆，并且 A⁻¹ = (EA)⁻¹ E', X, 820, A(k, C0 + 3.5), { size: 40, w: 900, color: C.orangeD });
  line('bi-6', '我们的 A：S = 2 ≠ 0 → A 可逆', 1150, 820, A(k, C0 + 7), { size: 40, color: C.greenD });
  say(k, [[0, '消完以后，矩阵变成了块的上三角。它的逆长什么样？'], [1, '猜：对角两块各自取逆，右上角配一个修正项'],
    [4.5, '乘一下验证这个猜测：右上角，前一项是负的 A 一二 S 逆，后一项正好抵消'], [8.5, '另外三块，一个是 I，一个是 I，一个是 0'], [11.5, '反过来乘也是 I，所以它确实是逆'],
    [C0, '而消元用的矩阵 E 也可逆，把左下的符号反过来就撤销了'], [C0 + 3.5, '所以：A 一一可逆时，A 可逆，当且仅当舒尔补 S 可逆'], [C0 + 7, '我们的 S 是 2，不是 0，所以 A 可逆']]);
  frame();
}

/** 4.3.4 LU 分解：只用“下面减上面”消元，把乘数记下来 */
const MGL = { x: [480, 610, 740], bar: 0, l: 415, r: 805 };
const LY = [450, 570, 690];
const LOPS = [{ t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'add', src: 0, tgt: 2, m: -4 }, { t: 'add', src: 1, tgt: 2, m: -3 }];
const LST = chain(A3, LOPS);
const LSLOT = [[1, 0], [2, 0], [2, 1]];
function lu(t, k, s) {
  bgManga(); BIG();
  head('lu', '— 4.3.4');
  MG = MGL;
  const P = phase(k, s);
  const done = P.intro ? 0 : P.tail ? 3 : P.j;
  // 右边：记账，再填进 L
  const LX = 1180, LYc = 570, lsz = { size: 50, cw: 96, rh: 120 };
  const lshow = A(k, 1.5);
  const GLm = mat('luL', L3, LX, LYc, { ...lsz, color: C.violetD, a: lshow, ca: (i, j) => i > j ? 0 : 1 });
  nm('luLn', 'L =', GLm.l - 20, LYc, C.violetD, lshow);
  const TL = LOPS.map((op, q) => s.introB * B + s.stepBs.slice(0, q + 1).reduce((a, b) => a + b, 0) * B - 1);
  LSLOT.forEach(([i, j], q) => {
    const p = GLm.cell(i, j);
    if (k < TL[q] - 1.4) { ctx.save(); ctx.globalAlpha = 0.5 * lshow; ctx.setLineDash([6, 6]); ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.strokeRect(p[0] - 26, p[1] - 30, 52, 60); ctx.restore(); }
  });
  // 每步做完：乘数从小牌子的位置飞进 L
  LOPS.forEach((op, q) => {
    const tl = TL[q];
    const [i, j] = LSLOT[q], tgt = GLm.cell(i, j), from = [MGL.x[0] - 10, CHY];
    const u = ease.inOutCubic(seg(k, tl - 2.2, tl)), m = String(-op.m);
    if (k >= tl) put(`luL${i}_${j}`, '$' + m + '$', { x: tgt[0], y: tgt[1], size: 50, color: C.violetD, anchor: 'c', k: 1 + 0.25 * tri(seg(k, tl, tl + 0.5)), o: tgt });
    else if (u > 0) {
      const v = 1 - u, bz = (a, b, c, d) => v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;   // 直线会压过矩阵，从上面的空地绕过去
      const xx = bz(from[0], 900, 950, tgt[0]), yy = bz(from[1], CHY, CHY + 60, tgt[1]);
      put(`luF${q}`, '$' + (u < 0.5 ? String(op.m) : m) + '$', { x: xx, y: yy, size: lerp(40, 50, u), color: mixC(C.orangeD, C.violetD, u), anchor: 'c', layer: 1 });
    }
    cue('luF' + q, 'tick', k >= tl && k < tl + 0.3);
  });
  if (P.intro) {
    drawRows('lu', A3, null, 0, false, LY, () => C.ink);
    nm('luAn', 'A =', MGL.l - 20, LY[1], C.ink);
    say(k, [[0, '回到开头的问题：消元的功夫怎么存？'], [1.5, '准备一个本子 L，专门记账']]);
    frame(); return;
  }
  const j = P.tail ? LOPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = LOPS[j], fast = j > 0;
  const cur = rowOp('lu' + j + '-', kk, LST[j], op, LY, fast);
  drawRows('lu', cur, op, kk, fast, LY, () => C.ink);
  const isU = P.tail;
  nm('luAn', isU ? 'U =' : '', MGL.l - 20, LY[1], C.greenD, isU ? 1 : 0);
  let sub = stepSubs(s, [
    [[0, '只用一种行变换：下面的行减去上面某行的几倍'], [8, '第二行减去两倍的第一行'], [14, '减了 2 倍，就在 L 的这个位置记下 2']],
    [[0, '第三行减去四倍的第一行，记下 4']],
    [[0, '第三行减去三倍的第二行，记下 3']]]);
  if (P.tail) {
    const T0 = P.I + s.stepBs.reduce((a, b) => a + b, 0) * B;
    const a1 = ease.outCubic(seg(k, T0 + 0.2, T0 + 0.8));
    // U 的下三角高亮 0
    cellsHL({ cell: (i, jj) => [MGL.x[jj], LY[i]], cw: 120, rh: 110 }, [[1, 0], [2, 1]], C.green, 1, 0.0 * a1);
    const t2 = T0 + 2 * B, t3 = T0 + 6 * B, t4 = T0 + 10 * B;
    fm('lu-f', `$A = ${col(C.violetD, 'L')}\\,${col(C.greenD, 'U')}$`, 1450, 450, ease.outCubic(seg(k, t3, t3 + 0.5)), { size: 64 });
    line('lu-n1', 'L：下三角，对角线是 1', 1420, 560, ease.outCubic(seg(k, t2, t2 + 0.5)), { size: 38, color: C.violetD });
    line('lu-n2', 'U：上三角', 1420, 620, ease.outCubic(seg(k, t2, t2 + 0.5)), { size: 40, color: C.greenD });
    term('lu-t', 'LU 分解', 'LU factorization', 1420, 760, ease.outCubic(seg(k, t4, t4 + 0.5)));
    cue('lu-ff', 'pop', k >= t3 && k < t3 + 0.3);
    sub = sub.concat([[T0, '消完了：左下全是 0，这是上三角矩阵，叫它 U'], [t2, '本子上的 L 是下三角，对角线是 1'], [t3, '神奇的是：A 正好等于 L 乘 U'], [t4, '这叫 LU 分解。消元的功夫，就存在 L 和 U 里了']]);
  }
  say(k, sub, true);
  frame();
}

/** 4.3.4 证明 A = LU：E₃E₂E₁A = U → A = E₁⁻¹E₂⁻¹E₃⁻¹U；倒着把撤销步骤做在 I 上，每步只往空位写一个数 */
function luP(t, k) {
  bgManga(); BIG();
  head('lp', '— 4.3.4');
  const X = 130;
  fm('lp-0', `$E_3E_2E_1\\,A = U$`, X, 300, A(k, 0.5), { size: 46 });
  line('lp-0n', '每一步行变换 = 左乘一个初等矩阵', 560, 300, A(k, 0.5), { size: 30, color: C.ink2 });
  fm('lp-1', `$A = E_1^{-1}E_2^{-1}E_3^{-1}\\,U$`, X, 390, A(k, 3.5), { size: 46 });
  line('lp-1n', '两边依次左乘 E₃⁻¹、E₂⁻¹、E₁⁻¹', 560, 390, A(k, 3.5), { size: 30, color: C.ink2 });
  fm('lp-2', `$E_1^{-1}E_2^{-1}E_3^{-1} = E_1^{-1}E_2^{-1}E_3^{-1}\\,I$`, X, 480, A(k, 7), { size: 40 });
  line('lp-2n', '从右往左：先对 I 做 E₃ 的撤销，再 E₂、E₁ 的撤销', 820, 480, A(k, 7), { size: 30, color: C.ink2 });
  // I 依次做 R3+3R2、R3+4R1、R2+2R1
  const S0 = 10.5, ST = 3, steps = [[2, 1, 3, 'R_3 + 3R_2'], [2, 0, 4, 'R_3 + 4R_1'], [1, 0, 2, 'R_2 + 2R_1']];
  const cur = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const y = 700, G0 = { cell: (i, j) => [560 + j * 110, 610 + i * 90] };
  steps.forEach(([i, j, m], q) => { if (k >= Q(S0 + q * ST + 1.2)) cur[i][j] = m; });
  const ga = A(k, S0 - 1);
  const G = mat('lpI', cur, 670, y, { size: 50, cw: 110, rh: 90, a: ga, col: (i, j) => i > j && cur[i][j] ? C.violetD : C.ink,
    k: (i, j) => { const q = steps.findIndex(s => s[0] === i && s[1] === j); return q < 0 ? 1 : 1 + 0.3 * tri(seg(k, Q(S0 + q * ST + 1.2), Q(S0 + q * ST + 1.2) + 0.5)); } });
  steps.forEach(([i, j, m, lab], q) => {
    const k0 = S0 + q * ST, a = A(k, k0) * OUT(k, k0 + ST);
    if (a > 0) { cellsHL(G, [[j, 0], [j, 2]], C.midL, 1, 0.6 * a); cellsHL(G, [[i, 0], [i, 2]], C.cyan, 1, 0.25 * a); }
    fm('lp-s' + q, `$${lab}$`, 990, 610 + q * 90, A(k, k0), { size: 44, color: q === steps.length - 1 || k < Q(k0 + ST) ? C.orangeD : C.ink2 });
    cue('lp-t' + q, 'tap', k >= Q(k0 + 1.2) && k < Q(k0 + 1.2) + 0.3);
  });
  const EN = S0 + 3 * ST + 1;
  fm('lp-e', `$= ${col(C.violetD, 'L')}$`, G.r + 30, y, A(k, EN), { size: 50 });
  line('lp-w1', '加进来的行：除了自己的 1 全是 0', 1215, 610, A(k, EN + 2), { size: 30, color: C.ink2 });
  line('lp-w2', '→ 每一步只往空位里写进一个乘数', 1215, 700, A(k, EN + 2), { size: 30, color: C.ink2 });
  line('lp-w3', '所以 A = LU，L 就是乘数原样摆好', 1215, 790, A(k, EN + 5), { size: 40, w: 900, color: C.orangeD });
  say(k, [[0, '为什么 A 等于 L 乘 U？每一步行变换都是左乘一个初等矩阵'], [3.5, '三个都可逆，逐个撤销，A 等于它们的逆乘 U'],
    [7, '前面那串乘积是什么？把它乘在 I 上算出来。从右往左，先撤销最后一步'], [S0, '撤销“减三倍第二行”：第三行加回三倍的第二行'],
    [S0 + ST, '撤销“减四倍第一行”：加回四倍'], [S0 + 2 * ST, '最后撤销第一步：第二行加回两倍的第一行'],
    [EN, '结果正好是 L'], [EN + 2, '因为每次加进来的那一行，除了它自己的 1 都是 0，所以每一步只往空位里写进一个数'], [EN + 5, '所以 A 等于 L 乘 U，L 就是把乘数原样摆好']]);
  frame();
}
// ════════════════════════════════════════════════════════════════
/** 4.3.5 用 LU 解 Ax = b：先 Ly = b（从上往下），再 Ux = y（从下往上） */
function lusolve(t, k) {
  bgManga(); BIG();
  head('ls', '— 4.3.5');
  fm('ls-0', `$A\\,x = b \\;\\Rightarrow\\; ${col(C.violetD, 'L')}(${col(C.greenD, 'U')}x) = b$`, 130, 290, A(k, 0.5), { size: 44 });
  line('ls-0n', '记 y = Ux：先解 Ly = b，再解 Ux = y', 760, 290, A(k, 2.5), { size: 40, color: C.ink2 });
  const sz = { size: 44, cw: 78, rh: 66 };
  // 增广矩阵按步骤变：只有被改的那一行跳一下
  const aug = (key, cx, cy, states, times, colL, a, caR, rows) => {
    let idx = 0; times.forEach((tt, n) => { if (k >= Q(tt)) idx = n + 1; });
    const cur = states[idx], prev = states[Math.max(0, idx - 1)], tt = times[idx - 1];
    const G = mat(key, cur, cx, cy, { ...sz, a, col: (i, j) => j < 3 ? colL : C.ink, ca: caR ? (i, j) => j < 3 ? 1 : caR(i) : undefined,
      k: (i, j) => idx && cur[i][j] !== prev[i][j] ? 1 + 0.25 * tri(seg(k, Q(tt), Q(tt) + 0.5)) : 1 });
    if (a > 0) { const xs = (G.cell(0, 2)[0] + G.cell(0, 3)[0]) / 2; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink2; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(xs, G.t + 6); ctx.lineTo(xs, G.b - 6); ctx.stroke(); ctx.restore(); reg({ kind: 'seg', x0: xs, y0: G.t, x1: xs, y1: G.b, w: 4 }); }
    if (a > 0 && idx && rows) { const [sr, tg] = rows[idx - 1], h = OUT(k, tt + 2.4) * a; if (sr >= 0) cellsHL(G, [[sr, 0], [sr, 3]], C.midL, 1, 0.6 * h); cellsHL(G, [[tg, 0], [tg, 3]], C.cyan, 1, 0.25 * h); }
    times.forEach((tt2, n) => cue(key + 'op' + n, 'tap', k >= Q(tt2) && k < Q(tt2) + 0.3));
    return G;
  };
  const F = 6, ST = 3.2;
  const LS = [[[1, 0, 0, 4], [2, 1, 0, 10], [4, 3, 1, 24]], [[1, 0, 0, 4], [0, 1, 0, 2], [4, 3, 1, 24]], [[1, 0, 0, 4], [0, 1, 0, 2], [0, 3, 1, 8]], [[1, 0, 0, 4], [0, 1, 0, 2], [0, 0, 1, 2]]];
  const LT = [F, F + ST, F + 2 * ST], LO = ['R_2 - 2R_1', 'R_3 - 4R_1', 'R_3 - 3R_2'];
  aug('lsL', 420, 560, LS, LT, C.violetD, A(k, 3.5), null, [[0, 1], [0, 2], [1, 2]]);
  fm('lsLn', `$[\\,${col(C.violetD, 'L')}\\mid b\\,]$`, 420, 420, A(k, 3.5), { size: 40, anchor: 'c' });
  LO.forEach((o, n) => fm('lsLo' + n, `$${o}$`, 640, 480 + n * 72, A(k, LT[n]), { size: 36, color: C.violetD }));
  const G2 = F + 3 * ST + 1.5, YT = G2 + 1.5;
  const US = [[[2, 1, 1, 4], [0, 1, 1, 2], [0, 0, 2, 2]], [[2, 1, 1, 4], [0, 1, 1, 2], [0, 0, 1, 1]], [[2, 1, 1, 4], [0, 1, 0, 1], [0, 0, 1, 1]],
              [[2, 1, 0, 3], [0, 1, 0, 1], [0, 0, 1, 1]], [[2, 0, 0, 2], [0, 1, 0, 1], [0, 0, 1, 1]], [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]];
  const UO = ['\\tfrac12 R_3', 'R_2 - R_3', 'R_1 - R_3', 'R_1 - R_2', '\\tfrac12 R_1'];
  const UT = UO.map((_, n) => YT + 2 + n * ST);
  aug('lsU', 1240, 560, US, UT, C.greenD, A(k, G2), i => k >= Q(YT) - FD ? 1 : 0, [[-1, 2], [2, 1], [2, 0], [1, 0], [-1, 0]]);
  fm('lsUn', `$[\\,${col(C.greenD, 'U')}\\mid y\\,]$`, 1240, 420, A(k, G2), { size: 40, anchor: 'c' });
  [0, 1, 2].forEach(i => land(k, `lsU${i}_3`, 'm', ctr(`lsL${i}_3`), String(LS[3][i][3]), YT, { d: 2, size: 44, silent: i > 0 }));
  UO.forEach((o, n) => fm('lsUo' + n, `$${o}$`, 1460, 440 + n * 62, A(k, UT[n]), { size: 34, color: C.greenD }));
  const E = UT[4] + 2.5;
  fm('ls-x', '$x = (1,\\ 1,\\ 1)$', 1240, 720, A(k, E), { size: 44, anchor: 'c', color: C.orangeD });
  line('ls-e', '换一个新的 b：只重做这两轮，不用再从 A 消元', 130, 840, A(k, E + 2), { size: 40, w: 1300, color: C.orangeD });
  say(k, [[0, '有了 A 等于 L U，解 A x 等于 b 就变成两步'], [2.5, '把 U x 叫做 y：先解 L y 等于 b，再解 U x 等于 y'],
    [3.5, '比如 b 是 4，10，24，写成增广矩阵'], [F, '用第一行消掉下面的 2'], [F + ST, '再消掉 4'], [F + 2 * ST, '最后消掉 3：左边成了 I'],
    [G2, '右边就是 y：4，2，2'], [YT, '把 y 搬到 U 旁边'], [UT[0], '再从下往上消：第三行先除以 2'], [UT[1], '用它消掉上面两个 1'],
    [UT[3], '再用第二行消掉第一行的 1'], [UT[4], '第一行除以 2：左边又成了 I'],
    [E, '直接读出解：1，1，1'], [E + 2, '换一个 b，L 和 U 不变，消元的功夫全省了']]);
  frame();
}

/** 4.3.6 PA = LU：主元位置碰到 0 → 先换行 */
const MGP = { x: [400, 530, 660], bar: 0, l: 335, r: 725 };
const PY = [450, 570, 690];
const AP = [[2, 1, 1], [4, 2, 3], [8, 7, 9]];
const POPS = [{ t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'add', src: 0, tgt: 2, m: -4 }, { t: 'swap', a: 1, b: 2 }];
const PST = chain(AP, POPS);
function perm(t, k, s) {
  bgManga(); BIG();
  head('pm', '— 4.3.6');
  MG = MGP;
  const P = phase(k, s);
  if (P.intro) {
    const ch = k >= Q(2.5);
    drawRows('pm', ch ? AP : A3, null, 0, false, PY, (i, j) => (i === 1 && j === 1 ? C.goldD : C.ink));
    if (ch) put('pm1_1', '$2$', { x: MGP.x[1], y: PY[1], size: 50, color: C.goldD, anchor: 'c', k: 1 + 0.3 * tri(seg(k, Q(2.5), Q(2.5) + 0.5)), o: [MGP.x[1], PY[1]] });
    cue('pm-ch', 'pop', k >= Q(2.5) && k < Q(2.5) + 0.3);
    nm('pmAn', ch ? "A' =" : 'A =', MGP.l - 20, PY[1], C.ink);
    say(k, [[0, 'LU 分解总能做吗？把 A 中间的 3 改成 2，叫它 A 撇'], [2.5, '照样消元']]);
    frame(); return;
  }
  nm('pmAn', P.tail ? "U' =" : "A' =", MGP.l - 20, PY[1], P.tail ? C.greenD : C.ink);
  const j = P.tail ? POPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = POPS[j], fast = true;
  if (op.t === 'swap') {
    const sw = ease.inOutCubic(seg(kk, 3 * B, 5 * B)), ys = [PY[0], lerp(PY[1], PY[2], sw), lerp(PY[2], PY[1], sw)], dx = Math.sin(Math.PI * sw) * 60;
    PST[j].forEach((r, i) => r.forEach((v, jj) => put(`pm${i}_${jj}`, '$' + fmtN(v) + '$', { x: MXX(jj, v) + (i === 1 ? dx : i === 2 ? -dx : 0), y: ys[i], size: 50, color: C.ink, anchor: 'c' })));
    brackets(MGP.l, MGP.r, PY[0] - 52, PY[2] + 52, 1);
    const ra = (kk < 3 * B ? ease.outCubic(seg(kk, 0, 0.5)) : 1 - seg(kk, 3 * B, 3 * B + 0.4));
    ring(MGP.x[1], PY[1], 40, C.goldD, ra); put('pm-z', '← 0 当不了主元', { x: MGP.r + 30, y: PY[1], size: 32, weight: 900, color: C.goldD, a: ra, extra: LB });
    cue('pm-sw', 'whoosh', kk >= 3 * B && kk < 3 * B + 0.3);
  } else {
    const cur = rowOp('pm' + j + '-', kk, PST[j], op, PY, fast);
    drawRows('pm', cur, op, kk, fast, PY, () => C.ink);
  }
  let sub = stepSubs(s, [[[0, '第二行减去两倍的第一行']], [[0, '第三行减去四倍的第一行']], [[0, '糟了：第二个主元的位置是 0，没法拿它去消下面'], [3, '只好交换第二、三行']]]);
  if (P.tail) {
    const T0 = P.I + s.stepBs.reduce((a, b) => a + b, 0) * B, at = x => ease.outCubic(seg(k, T0 + x * B, T0 + x * B + 0.5));
    const t1 = 1, t2 = 9, t3 = 17, t4 = 25;
    fm('pm-P', `$P = \\begin{bmatrix}1&0&0\\\\0&0&1\\\\0&1&0\\end{bmatrix}$`, 900, 330, at(t1), { size: 44 });
    line('pm-Pn', '把 I 的第二、三行交换', 1275, 300, at(t1), { size: 30, color: C.ink2 });
    term('pm-t', '置换矩阵', 'permutation matrix', 1275, 360, at(t1 + 2));
    fm('pm-PA', `$PA' = \\begin{bmatrix}2&1&1\\\\8&7&9\\\\4&2&3\\end{bmatrix}$`, 900, 540, at(t2), { size: 44 });
    line('pm-PAn', '先换行，再消元 → 直接得到 U′', 1275, 540, at(t2 + 2), { size: 30, color: C.ink2 });
    fm('pm-LU', `$PA' = ${col(C.violetD, `\\begin{bmatrix}1&0&0\\\\4&1&0\\\\2&0&1\\end{bmatrix}`)}${col(C.greenD, `\\begin{bmatrix}2&1&1\\\\0&3&5\\\\0&0&1\\end{bmatrix}`)} = ${col(C.violetD, "L'")}${col(C.greenD, "U'")}$`, 900, 740, at(t3), { size: 44 });
    line('pm-e', '要换的行提前换好：PA = LU', 900, 860, at(t4), { size: 40, w: 900, color: C.orangeD });
    cue('pm-ff', 'pop', k >= T0 + t3 * B && k < T0 + t3 * B + 0.3);
    sub = sub.concat([[T0 + t1 * B, '交换两行，就是左乘一个把 I 换了两行的矩阵 P，叫置换矩阵'],
      [T0 + t2 * B, '那就一开始先换好：P 乘 A 撇'], [T0 + (t2 + 2) * B, '换行不改变每一行自己的内容，原来那两步消元只是跟着行换了位置，做完直接就是 U 撇'],
      [T0 + t3 * B, '乘数 4 和 2 记进 L 撇：P 乘 A 撇等于 L 撇乘 U 撇'], [T0 + t4 * B, '所以碰到 0 主元也不怕：要换的行提前换好，就有 P A 等于 L U']]);
  }
  say(k, sub, true);
  frame();
}

/** 4.3.7 投入产出模型：两个部门，x = Cx + d → (I − C)x = d，用 LU 解 */
function leon(t, k) {
  bgManga(); BIG();
  head('le', '— 4.3.7');
  // 右边：消耗表
  const TX = 1110, TY = 330, cwT = 200, rhT = 80, ta = A(k, 0.5);
  const cell = (i, j) => [TX + 320 + j * cwT, TY + i * rhT];
  line('le-h0', '每生产 1 亿元 →', TX, TY - 0, ta, { size: 28, color: C.ink2 });
  ['农业', '工业'].forEach((s, j) => line('le-hc' + j, s, cell(0, j)[0], TY, ta, { size: 40, w: 900, anchor: 'c', color: j ? C.cyanD : C.greenD }));
  ['用掉农业', '用掉工业'].forEach((s, i) => line('le-hr' + i, s, TX, cell(i + 1, 0)[1], ta, { size: 40, color: i ? C.cyanD : C.greenD }));
  const CT = [['0.5', '0.5'], ['0.25', '0.5']];
  CT.forEach((r, i) => r.forEach((v, j) => put(`leT${i}_${j}`, '$' + v + '$', { x: cell(i + 1, j)[0], y: cell(i + 1, j)[1], size: 40, color: C.ink, anchor: 'c', a: A(k, 1.5 + i * 0.5) })));
  if (ta > 0) { ctx.save(); ctx.globalAlpha = ta; ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(TX, TY + 40); ctx.lineTo(TX + 720, TY + 40); ctx.moveTo(TX + 215, TY - 30); ctx.lineTo(TX + 215, TY + 200); ctx.stroke(); ctx.restore(); }
  line('le-d', '外面还要：农业 1 亿元、工业 1 亿元', TX, TY + 232, A(k, 4), { size: 30, color: C.orangeD });
  // 左边推导
  const X = 130;
  line('le-0', '总产出 = 内部用掉的 + 外面要的', X, 300, A(k, 6), { size: 40, color: C.ink2 });
  fm('le-1', `$x = ${bx('bc', `\\begin{bmatrix}${hc('c00', '0.5')}&${hc('c01', '0.5')}\\\\${hc('c10', '0.25')}&${hc('c11', '0.5')}\\end{bmatrix}`)}x + \\begin{bmatrix}1\\\\1\\end{bmatrix}$`, X, 390, A(k, 8), { size: 44 });
  boxIn('le-1', 'bc', k, Q(9.8) - 2, Q(9.8));
  [['c00', 0, 0], ['c01', 0, 1], ['c10', 1, 0], ['c11', 1, 1]].forEach(([c, i, j], q) => land(k, 'le-1', c, ctr(`leT${i}_${j}`), CT[i][j], 9.8, { d: 2, size: 40, silent: q > 0 }));
  line('le-1n', 'x₁、x₂：农业、工业各该生产多少', X, 462, A(k, 11), { size: 28, color: C.ink2 });
  fm('le-2', `$(I - C)\\,x = d:\\quad \\begin{bmatrix}0.5&-0.5\\\\-0.25&0.5\\end{bmatrix}x = \\begin{bmatrix}1\\\\1\\end{bmatrix}$`, X, 545, A(k, 13.5), { size: 44 });
  fm('le-3', `$R_2 + 0.5R_1:\\quad ${col(C.violetD, 'L')} = \\begin{bmatrix}1&0\\\\-0.5&1\\end{bmatrix},\\ ${col(C.greenD, 'U')} = \\begin{bmatrix}0.5&-0.5\\\\0&0.25\\end{bmatrix}$`, X, 650, A(k, 17.5), { size: 44 });
  fm('le-4', `$Ly = d:\\ y = (1,\\ 1.5)\\qquad Ux = y:\\ 0.25\\,x_2 = 1.5 \\Rightarrow x_2 = 6,\\ \\ 0.5\\,x_1 - 3 = 1 \\Rightarrow x_1 = 8$`, X, 750, A(k, 21.5), { size: 44 });
  const R0 = 26;
  line('le-r', '农业要生产 8 亿元，工业 6 亿元', X, 845, A(k, R0), { size: 40, w: 900, color: C.orangeD });
  put('le-r1', '$8$', { x: cell(3, 0)[0], y: cell(3, 0)[1] + 72, size: 46, color: C.orangeD, anchor: 'c', a: A(k, R0 + 1) });
  put('le-r2', '$6$', { x: cell(3, 1)[0], y: cell(3, 1)[1] + 72, size: 46, color: C.orangeD, anchor: 'c', a: A(k, R0 + 1) });
  line('le-rn', '总产出', TX, cell(3, 0)[1] + 72, A(k, R0 + 1), { size: 30, color: C.orangeD });
  term('le-t', '投入产出模型', 'Leontief input-output model', 1180, 830, A(k, R0 + 3));
  say(k, [[0, '最后看个真实用处：经济里的各个部门，互相要用对方的产品'], [1.5, '比如农业每生产 1 亿元，自己要用掉 0.5，还要用掉 0.25 的工业品'], [3, '工业每生产 1 亿元，用掉农业 0.5、工业 0.5'],
    [4, '外面的人还要农业、工业各 1 亿元。各该生产多少？'], [6, '生产出来的东西，一部分内部用掉，一部分给外面'], [8, '写成矩阵：x 等于 C x 加 d'], [9.8, 'C 的数就是这张表'],
    [13.5, '移项：I 减 C，乘 x，等于 d'], [17.5, '用 LU：第二行加上 0.5 倍第一行，记下乘数'], [21.5, '两轮代入：先 y，再 x'],
    [R0, '农业要生产 8 亿元，工业 6 亿元，才够内部用加外面要'], [R0 + 3, '这就是列昂惕夫的投入产出模型。需求一变，L 和 U 不用重算']]);
  frame();
}

const EP_SCENES = { hook, title, blk, bmul, outer, schur, schurN, binv, lu, luP, lusolve, perm, leon };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>blk']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { blk: 1, bmul: 1, outer: 2, schur: 3, schurN: 3, binv: 3, lu: 4, luP: 4, lusolve: 5, perm: 6, leon: 7 };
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
