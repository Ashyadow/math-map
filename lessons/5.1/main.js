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
/** 字幕：每行最多 20 个字（标点不算），长句在标点处断开，按字数比例插到这一句和下一句之间（beatmap 会给每段留够 字数÷4 秒） */
const subLen = s => s.replace(/[\s，。：；？！、“”—（）,.:;?!]/g, '').length;
function splitSub(txt, max = 20) {
  if (subLen(txt) <= max) return [txt];
  const parts = txt.split(/(?<=[，：；、？！。])/), out = []; let cur = '';
  for (const p of parts) {
    if (cur && subLen(cur + p) > max) { out.push(cur); cur = ''; }
    cur += p;
    while (subLen(cur) > max) { let n = 0, i = 0; for (; i < cur.length && n < max; i++) if (subLen(cur[i])) n++; const w = /[A-Za-z’'–-]+$/.exec(cur.slice(0, i)); if (w && w.index > 4 && /^[A-Za-z’'–-]/.test(cur.slice(i))) { const r = /^[A-Za-z’'–-]+[，：；、。]?/.exec(cur.slice(i))[0]; if (r.length <= 8) i += r.length; else i = w.index; } if (i >= cur.length) break; out.push(cur.slice(0, i)); cur = cur.slice(i); }
  }
  if (cur) out.push(cur);
  return out.map(x => x.replace(/[，：；、。]$/, ""));
}
function expandSubs(lines, raw) {
  const L = [...lines].sort((a, b) => a[0] - b[0]), out = [];
  L.forEach(([k0, txt], i) => {
    const ch = splitSub(txt); if (ch.length === 1) { out.push([k0, txt]); return; }
    const tot = ch.reduce((s, c) => s + subLen(c), 0), k1 = i + 1 < L.length ? L[i + 1][0] : null;
    let acc = 0;
    ch.forEach(c => { const off = k1 != null ? (k1 - k0) * acc / tot : (acc / 4 + 0.35 * (acc > 0)) / UNIT; out.push([+(k0 + off).toFixed(3), c]); acc += subLen(c); });
  });
  return out;
}
function say(k, lines, raw = false) {
  lines = expandSubs(lines, raw);
  if (REC && !QUIET && !raw) { const m = (RECSUB[CURSHOT] ||= {}); for (const [k0, txt] of lines) m[+k0.toFixed(3)] = subLen(txt); }
  let cur = null;
  for (const [k0, txt] of lines) if (k >= (raw ? k0 : Q(k0)) - 1e-6) cur = txt;
  if (cur) put('sub', cur, { x: 880, y: 1000, size: 44, weight: 700, color: '#FFFFFF', anchor: 'c', layer: 2, extra: `-webkit-text-stroke:2px #111214;paint-order:stroke fill;text-shadow:0 2px 6px rgba(0,0,0,0.45);` });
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
// 5.1 行列式的计算 —— 主线：两根箭头 [2,1]、[1,3] 和 3 阶矩阵 A（左上角就是这个 2 阶）
const EPNO = '5.1';
const KPN = { 1: ['二阶、三阶行列式', '2×2 & 3×3 Determinants'], 2: ['余子式与代数余子式展开', 'Minors & Cofactor Expansion'],
  3: ['三角矩阵的行列式', 'Determinant of a Triangular Matrix'], 4: ['排列与莱布尼茨公式', 'Permutations & the Leibniz Formula'],
  5: ['范德蒙德行列式', 'Vandermonde Determinant'], 6: ['分块矩阵的行列式', 'Determinant of a Block Matrix'] };
const A3 = [[2, 1, 1], [1, 3, 0], [0, 1, 4]];          // det = 21
const LT = [[2, 0, 0], [1, 3, 0], [0, 1, 4]];          // 下三角：24
const UT = [[2, 1, 1], [0, 3, 0], [0, 0, 4]];          // 上三角：24
const det2 = m => m[0][0] * m[1][1] - m[0][1] * m[1][0];
const PL = C.mid, MI = '#9AA6C4', NEU = '#9FB0D8';   // 加号 / 减号 / 中性块：不再多用一种彩色
const minorOf = (m, i, j) => m.filter((_, r) => r !== i).map(r => r.filter((_, c) => c !== j));

// ── 2D 网格（面积）
const G = { ox: 1180, oy: 830, s: 112 };
const gp = (x, y, g = G) => [g.ox + g.s * x, g.oy - g.s * y];
function grid2(a = 1, g = G, X = 4, Y = 4.6) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4;
  for (let i = 1; i <= X; i++) { const p = gp(i, 0, g), q = gp(i, Y - 0.2, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  for (let i = 1; i <= Math.floor(Y - 0.2); i++) { const p = gp(0, i, g), q = gp(X, i, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  ctx.restore();
  arrow(gp(-0.3, 0, g), gp(X + 0.4, 0, g), C.ink, 3, a); arrow(gp(0, -0.3, g), gp(0, Y, g), C.ink, 3, a);
  for (let i = 1; i <= X; i++) put('g2x' + i, '$' + i + '$', { x: gp(i, 0, g)[0], y: gp(i, 0, g)[1] + 28, size: 26, color: C.ink2, a, anchor: 'c' });
  for (let i = 1; i <= 4; i++) put('g2y' + i, '$' + i + '$', { x: gp(0, i, g)[0] - 22, y: gp(0, i, g)[1], size: 26, color: C.ink2, a, anchor: 'c' });
}
function poly2(pts, fill, a, g = G, alpha = 0.4, stroke = null) {
  if (a <= 0.001) return;
  const q = pts.map(p => gp(p[0], p[1], g));
  ctx.save(); ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath();
  ctx.globalAlpha = a * alpha; ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.globalAlpha = a; ctx.strokeStyle = stroke; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.restore();
}
const U2 = [2, 1], V2 = [1, 3];
const UC = [C.cyan, C.cyanD], VC = [C.gold, C.goldD];
function vec2(p, cc, prog, a = 1, g = G) { if (prog <= 0 || a <= 0.001) return; const o = gp(0, 0, g), q = gp(p[0] * prog, p[1] * prog, g); arrow(o, q, cc, 8, a); }
/** 箭头尖旁边的列向量标签（数字是可以飞出来的格子） */
function vlab(key, p, cc, dx, dy, a, g = G, pre = 'v') {
  if (a <= 0.001) { hide(key); return; }
  const q = gp(p[0], p[1], g);
  put(key, `$\\begin{bmatrix} ${hc(pre + '0', p[0])} \\\\ ${hc(pre + '1', p[1])} \\end{bmatrix}$`, { x: q[0] + dx, y: q[1] + dy, size: 34, color: cc, a, anchor: 'c', extra: LB });
}
function para(a, g = G, fill = C.mid, alpha = 0.32) { poly2([[0, 0], U2, [3, 4], V2], fill, a, g, alpha, C.ink); }

// ── 行列式的格子：每个数单独一个字，位置已知；两边竖线画在画布上
function dpos(x0, y0, i, j, o = {}) { return [x0 + j * (o.dx ?? 92), y0 + i * (o.dy ?? 80)]; }
function dm(key, rows, x0, y0, o = {}) {
  const { dx = 92, dy = 80, size = 48, a = 1, col, ca, bars = true, barA = a, mat = false } = o;
  rows.forEach((r, i) => r.forEach((v, j) => {
    const s = String(v), neg = s.startsWith('-'), aa = a * (ca ? ca(i, j) : 1);
    if (aa <= 0.001) { hide(`${key}${i}_${j}`); return; }
    put(`${key}${i}_${j}`, '$' + s + '$', { x: x0 + j * dx - (neg ? 0.39 * size : 0), y: y0 + i * dy, size, color: col ? col(i, j) : C.ink, a: aa, anchor: 'c' });
  }));
  if (bars && barA > 0.001) {
    const n = rows[0].length, m = rows.length, xl = x0 - dx * 0.5 - 4, xr = x0 + (n - 1) * dx + dx * 0.5 + 4, yt = y0 - dy * 0.5 - 4, yb = y0 + (m - 1) * dy + dy * 0.5 + 4;
    if (mat) brackets(xl, xr, yt, yb, barA);
    else {
      ctx.save(); ctx.globalAlpha = barA; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(xl, yt); ctx.lineTo(xl, yb); ctx.moveTo(xr, yt); ctx.lineTo(xr, yb); ctx.stroke(); ctx.restore();
      reg({ kind: 'seg', x0: xl, y0: yt, x1: xl, y1: yb, w: 6 }); reg({ kind: 'seg', x0: xr, y0: yt, x1: xr, y1: yb, w: 6 });
    }
  }
}
/** 划掉第 i 行、第 j 列（两道半透明红线，从中间往两头画出来） */
function crossRC(x0, y0, i, j, n, prog, a = 1, o = {}) {
  if (prog <= 0 || a <= 0.001) return;
  const dx = o.dx ?? 92, dy = o.dy ?? 80, [cx, cy] = dpos(x0, y0, i, j, o);
  const L = (n - 0.5) * dx * 0.5 + 20, Lv = (n - 0.5) * dy * 0.5 + 20, mx = x0 + (n - 1) * dx / 2, my = y0 + (n - 1) * dy / 2;
  ctx.save(); ctx.globalAlpha = a * 0.5; ctx.strokeStyle = MI; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(mx - L * prog, cy); ctx.lineTo(mx + L * prog, cy); ctx.moveTo(cx, my - Lv * prog); ctx.lineTo(cx, my + Lv * prog); ctx.stroke(); ctx.restore();
}
const ringAt = (x, y, r, colr, a = 1, w = 5) => { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); };
const sl = (key, cls) => slots(key, cls).map(q => [q.x, q.y]);
const cellC = (key, i, j) => ctr(`${key}${i}_${j}`);
const APV = new Map();   // 每行文字出现时踩拍 + 音效（只在变亮时响）
function line(key, html, x, y, a, o = {}) { const pa = APV.get(key) ?? 0; APV.set(key, a); cue('ap-' + key, 'pop', a > pa && a > 0.02 && a < 0.7 && !o.silent); return put(key, html, { x, y, size: o.size ?? 42, weight: o.w ?? 700, color: o.c ?? C.ink, a, anchor: o.anchor ?? 'l', dy: o.dy ?? 0 }); }
/** 一个格子（KaTeX 里的 \htmlClass）上画荧光笔 */
function hlSlot(key, cls, colr, k, a = 0.4, pad = 8) { if (k <= 0) return; slots(key, cls).forEach(q => hl(q.x - q.w / 2 - pad, q.y - q.h / 2 - 4, q.x + q.w / 2 + pad, q.y + q.h / 2 + 4, colr, k, a)); }
function strikeSlot(key, cls, prog, colr = C.ink2) {
  if (prog <= 0) return;
  slots(key, cls).forEach(q => { ctx.save(); ctx.strokeStyle = colr; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); const x0 = q.x - q.w / 2 - 4, y0 = q.y + q.h / 2 - 4, x1 = q.x + q.w / 2 + 4, y1 = q.y - q.h / 2 + 4; ctx.moveTo(x0, y0); ctx.lineTo(lerp(x0, x1, prog), lerp(y0, y1, prog)); ctx.stroke(); ctx.restore(); });
}
/** 算出一行 a₀·v₀ ± a₁·v₁ …：每一项连同它的符号一起出现，不先摆空位 */
function evalRow(k, key, src, T0, dT, sg, as, vs, res, x, y, size) {
  const n = as.length, Tr = T0 + (n - 1) * dT + 1.4;
  hlSlot(key, 'r', C.gold, RV(k, Tr, 0.4), 0.45); cue(key + '-r', 'ding', k >= Q(Tr) && k < Q(Tr) + 0.3);
  if (k < Q(T0) - 3) return;
  line(key, `$${hc('e', '=\\;')}${as.map((a, j) => `${hc('s' + j, sg[j] ? `\\;${sg[j]}\\;` : '')}${hc('a' + j, a)}${hc('d' + j, '\\cdot')}${hc('v' + j, vs[j])}`).join('')}${hc('z', '\\;=\\;')}${hc('r', res)}$`, x, y, 1, { size });
  as.forEach((a, j) => {
    const T = T0 + j * dT; ['s', 'd'].forEach(c => boxIn(key, c + j, k, Q(T) - 0.6, Q(T))); if (!j) boxIn(key, 'e', k, Q(T) - 0.8, Q(T));
    land(k, key, 'a' + j, sl(src, 'a' + j), String(a), T, { d: 2, size });
    land(k, key, 'v' + j, sl(src, 'M' + j), String(vs[j]), T, { d: 2, size, silent: true });
  });
  ['z', 'r'].forEach(c => boxIn(key, c, k, Q(Tr), Q(Tr) + 0.3));
}
const vm2 = (p, v) => `\\begin{vmatrix} ${hc(p + '0', v[0][0])} & ${hc(p + '1', v[0][1])} \\\\ ${hc(p + '2', v[1][0])} & ${hc(p + '3', v[1][1])} \\end{vmatrix}`;

// ════════════════════════════════════════════════════════════════
/** Hook：两根箭头一根一根画出来，围出平行四边形；演示右移，左边出问题 */
function hook(t, k) {
  bgManga();
  const MV = 8, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const g = { ...G, ox: lerp(760, G.ox, mv) };
  grid2(ease.outCubic(seg(k, 0, 0.3)), g);
  const p1 = ease.inOutSine(seg(k, 0, 2 * B)), p2 = ease.inOutSine(seg(k, Q(3), Q(3) + 2 * B));
  const pa = ease.inOutCubic(seg(k, Q(5.5), Q(5.5) + 1.2));
  para(pa, g);
  if (pa > 0) { const q1 = gp(...U2, g), q2 = gp(...V2, g), w = gp(3, 4, g); dashed(q1, [lerp(q1[0], w[0], pa), lerp(q1[1], w[1], pa)], C.ink2, 3, 1); dashed(q2, [lerp(q2[0], w[0], pa), lerp(q2[1], w[1], pa)], C.ink2, 3, 1); }
  vec2(U2, UC[0], p1, 1, g); vec2(V2, VC[0], p2, 1, g);
  vlab('hk-u', U2, UC[1], 70, 30, p1 >= 1 ? 1 : 0, g); vlab('hk-v', V2, VC[1], -70, -10, p2 >= 1 ? 1 : 0, g);
  if (p1 > 0 && p1 < 1) cue('hk-l0', 'whoosh'); if (p2 > 0 && p2 < 1) cue('hk-l1', 'whoosh');
  cue('hk-pa', 'ding', k >= Q(5.5) && k < Q(5.5) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '两根箭头，围出一块面积', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `能不能用四个数<span class="hk-key" style="color:${C.orangeD}">直接算</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '一根箭头走到 (2, 1)'], [3, '另一根走到 (1, 3)'], [5.5, '两根箭头围出一个平行四边形'],
    [MV, '它的面积，能不能只用 2、1、1、3 这四个数直接算出来？']]);
  frame();
}
function title(t, k, s) { titleCard(t, k, s, '5.1 行列式的计算', 'Computing Determinants', '5.1，行列式的计算', 'title'); }
function titleCard(t, k, s, zh, en, sub, cueKey) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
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
  cue(cueKey, 'rumble', k < 0.4);
  SUBDARK = TRANS.f < 0.5;
  say(k, [[0, sub]]);
  frame(TRANS.f);
}

/** 5.1.1 面积：大矩形减掉六块 → 数字 → 字母 → ad − bc */
const PIECES = [
  { pts: [[0, 0], [2, 0], [2, 1]], c: [C.cyan, C.cyanD], v: '1', L: '\\tfrac{ac}{2}', at: [1.45, 0.32], k0: 8 },
  { pts: [[3, 4], [1, 4], [1, 3]], c: [C.cyan, C.cyanD], v: '1', L: '\\tfrac{ac}{2}', at: [1.55, 3.68], k0: 8 },
  { pts: [[2, 1], [3, 1], [3, 4]], c: [C.gold, C.goldD], v: '1.5', L: '\\tfrac{bd}{2}', at: [2.72, 1.75], k0: 10.5 },
  { pts: [[0, 0], [1, 3], [0, 3]], c: [C.gold, C.goldD], v: '1.5', L: '\\tfrac{bd}{2}', at: [0.28, 2.25], k0: 10.5 },
  { pts: [[2, 0], [3, 0], [3, 1], [2, 1]], c: [NEU, C.ink2], v: '1', L: 'bc', at: [2.5, 0.5], k0: 13 },
  { pts: [[0, 3], [1, 3], [1, 4], [0, 4]], c: [NEU, C.ink2], v: '1', L: 'bc', at: [0.5, 3.5], k0: 13 },
];
function area(t, k) {
  bgManga();
  head('ar', '— 5.1.1', '', 1);
  const LET = 19;
  grid2(1);
  para(1);
  const ra = RV(k, 5, 0.8);
  if (ra > 0) { const p = gp(0, 0), q = gp(3, 4); ctx.save(); ctx.globalAlpha = ra; ctx.strokeStyle = C.orangeD; ctx.lineWidth = 4; ctx.setLineDash([14, 9]); ctx.strokeRect(p[0], q[1], q[0] - p[0], p[1] - q[1]); ctx.restore(); }
  const SL = [['2', [1, -0.8], C.cyanD], ['1', [2.5, -0.8], C.goldD], ['1', [3.36, 0.5], C.cyanD], ['3', [3.36, 2.5], C.goldD]];
  SL.forEach(([v, at, cc], i) => { const p = gp(...at); put('ar-s' + i, '$' + v + '$', { x: p[0], y: p[1], size: 38, color: cc, a: ra, anchor: 'c', extra: LB }); });
  cue('ar-sl', 'pop', k >= Q(5) && k < Q(5) + 0.3);
  if (ra > 0) {
    ctx.save(); ctx.globalAlpha = ra; ctx.strokeStyle = C.orangeD; ctx.lineWidth = 3;
    [[gp(0, -0.52), gp(2, -0.52)], [gp(2, -0.52), gp(3, -0.52)], [gp(3.12, 0), gp(3.12, 1)], [gp(3.12, 1), gp(3.12, 4)]].forEach(([p, q]) => { ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); [p, q].forEach(e => { ctx.beginPath(); const vert = p[0] === q[0]; ctx.moveTo(e[0] - (vert ? 8 : 0), e[1] - (vert ? 0 : 8)); ctx.lineTo(e[0] + (vert ? 8 : 0), e[1] + (vert ? 0 : 8)); ctx.stroke(); }); });
    ctx.restore();
  }
  PIECES.forEach((P, i) => {
    const a = RV(k, P.k0, 0.6);
    poly2(P.pts, P.c[0], a, G, 0.55, P.c[1]);
    const p = gp(...P.at); put('ar-pv' + i, '$' + hc('n', P.v) + '$', { x: p[0], y: p[1], size: 30, color: P.c[1], a, anchor: 'c', extra: LB });
    if (i % 2 === 0) cue('ar-pc' + i, 'pop', k >= Q(P.k0) && k < Q(P.k0) + 0.3);
  });
  vec2(U2, UC[0], 1); vec2(V2, VC[0], 1);
  const vla = OUT(k, 4.6, 0.5); vlab('ar-u', U2, UC[1], 70, 30, vla, G, 'u'); vlab('ar-v', V2, VC[1], -70, -10, vla, G, 'v');
  // 左边：矩阵（一直留着）
  const MX = 230, MY = 300;
  const mA = [[2, 1], [1, 3]];
  put('ar-A', '$A =$', { x: 140, y: MY + 40, size: 48, color: C.ink, a: A(k, 1.5), anchor: 'l' });
  mA.forEach((r, i) => r.forEach((v, j) => put(`ar-m${i}_${j}`, '$' + hc('m', v) + '$', { x: MX + 70 + j * 90, y: MY + i * 80, size: 48, color: j ? C.goldD : C.cyanD, anchor: 'c' })));
  [[0, 0, 'ar-u', 'u0'], [1, 0, 'ar-u', 'u1'], [0, 1, 'ar-v', 'v0'], [1, 1, 'ar-v', 'v1']].forEach(([i, j, key, c]) =>
    land(k, `ar-m${i}_${j}`, 'm', sl(key, c), String(mA[i][j]), 3, { d: 2.2, size: 34, silent: !(i === 0 && j === 0) }));
  brackets(MX + 70 - 50, MX + 70 + 90 + 50, MY - 44, MY + 80 + 44, A(k, 3 - 1.2));
  const F1 = 480;
  line('ar-f0', `大矩形：$3 \\times 4 = ${hc('R', '12')}$`, 140, F1, A(k, 6.5) * OUT(k, LET, 0.4), { size: 44 });
  const F2 = 580, nf = A(k, 16 - 2) * OUT(k, LET, 0.4);
  line('ar-f1', `面积 $= ${hc('R', '12')} - ${hc('p0', '1')} - ${hc('p1', '1')} - ${hc('p2', '1.5')} - ${hc('p3', '1.5')} - ${hc('p4', '1')} - ${hc('p5', '1')} = ${hc('res', '5')}$`, 140, F2, nf, { size: 44 });
  if (nf > 0) {
    boxIn('ar-f1', 'res', k, Q(17.5), Q(17.5) + 0.3);
    land(k, 'ar-f1', 'R', sl('ar-f0', 'R'), '12', 16, { d: 1.8, size: 44 });
    PIECES.forEach((P, i) => land(k, 'ar-f1', 'p' + i, sl('ar-pv' + i, 'n'), P.v, 16, { d: 2.0, size: 30, from: P.c[1], silent: true }));
  }
  cue('ar-five', 'ding', k >= Q(17.5) && k < Q(17.5) + 0.3);
  const fA = A(k, 17.5) * OUT(k, LET, 0.4); if (fA > 0) { const p = gp(1.5, 2); put('ar-big5', '$5$', { x: p[0], y: p[1], size: 64, color: C.ink, a: fA, anchor: 'c', extra: LB }); }
  // 不算出来：每一步都写成 2、1、1、3 的样子（颜色和矩阵里一样）
  const a_ = `\\textcolor{${C.cyanD}}{2}`, b_ = `\\textcolor{${C.goldD}}{1}`, c_ = `\\textcolor{${C.cyanD}}{1}`, d_ = `\\textcolor{${C.goldD}}{3}`;
  const G4 = 800, ac = `${a_}\\cdot${c_}`, ad = `${a_}\\cdot${d_}`, bc = `${b_}\\cdot${c_}`, bd = `${b_}\\cdot${d_}`;
  mvChain(k, 'arg', [
    { T: 22, pre: '\\text{面积}=\\;', x: 140, tok: { q0: `(${a_}+${b_})(${c_}+${d_})`, t1: ac, t2: bd, t3: `2\\cdot${bc}` }, f: h => `${h.q0} - ${h.t1} - ${h.t2} - ${h.t3}` },
    { T: 29, tok: { c1: ac, p: ad, c2: bc, c3: bd, c4: ac, c5: bd, q: `2\\cdot${bc}` }, f: h => `${h.c1} + ${h.p} + ${h.c2} + ${h.c3} - ${h.c4} - ${h.c5} - ${h.q}`,
      from: { c1: 'q0', p: 'q0', c2: 'q0', c3: 'q0', c4: 't1', c5: 't2', q: 't3' }, ops: [-1, -1, -1, 0, 1, 2] },
    { T: 38, tok: { p: ad, b: bc }, f: h => `${h.p} - ${h.b}`, from: { b: ['c2', 'q'] }, ops: [5] }], { x: 190, y0: 480, dy: 100, size: 40 });
  [['q0', C.orange, 22.5, 0.25], ['t1', C.cyan, 23, 0.4], ['t2', C.gold, 23.5, 0.4], ['t3', NEU, 24, 0.4]].forEach(([c, cc, T, al]) => hlSlot('arg0', c, cc, RV(k, T, 0.5) * OUT(k, 25.3, 0.3), al));
  strikeSlot('arg1', 'c1', RV(k, 30.5, 0.4)); strikeSlot('arg1', 'c4', RV(k, 30.5, 0.4));
  strikeSlot('arg1', 'c3', RV(k, 31.7, 0.4)); strikeSlot('arg1', 'c5', RV(k, 31.7, 0.4));
  hlSlot('arg1', 'c2', NEU, RV(k, 33, 0.4), 0.35); hlSlot('arg1', 'q', NEU, RV(k, 33, 0.4), 0.35);
  cue('ar-c1', 'tick', k >= Q(30.5) && k < Q(30.5) + 0.3); cue('ar-c2', 'tick', k >= Q(31.7) && k < Q(31.7) + 0.3);
  const La = `\\textcolor{${C.cyanD}}{a}`, Lb = `\\textcolor{${C.goldD}}{b}`, Lc = `\\textcolor{${C.cyanD}}{c}`, Ld = `\\textcolor{${C.goldD}}{d}`;
  line('ar-g4', `换成别的四个数 $\\begin{bmatrix} ${La} & ${Lb} \\\\ ${Lc} & ${Ld} \\end{bmatrix}$：$= ${La}${Ld} - ${Lb}${Lc}$`, 140, G4, A(k, 40.5), { size: 44, w: 900 });
  say(k, [[0, '先把两根箭头竖着写进一个矩阵，一根一列'], [5, '外面套一个大矩形：宽 2 加 1，高 1 加 3'], [6.5, '大矩形面积 12'],
    [8, '扣掉四周多出来的：两个小三角形，各是 1'], [10.5, '两个瘦长三角形，各是 1.5'], [13, '还有两个小方块，各是 1'],
    [16, '12 减去这六块'], [17.5, '剩下 5'],
    [LET, '再算一遍，这次不算出来，只写成 2、1、1、3 相乘的样子'], [22, '大矩形，减去三种小块，每种两块'],
    [25.6, '乘开'], [30.5, '同类项一对一对消掉'], [33, '一份 1 乘 1，减两份 1 乘 1'], [34.6, '只剩 2 乘 3，减 1 乘 1'], [40.5, '换成别的四个数，每一步都一样：左上乘右下，减右上乘左下']]);
  frame();
}

/** 5.1.1 定义二阶行列式；换两列 → 负号；4.2 逆矩阵公式的分母 */
function def2(t, k) {
  bgManga();
  head('d2', '— 5.1.1', '', 1);
  grid2(1);
  const SW = 11.5, sw = ease.inOutCubic(seg(k, Q(SW) + 0.2, Q(SW) + 1.4));
  para(1);
  vec2(U2, UC[0], 1); vec2(V2, VC[0], 1);
  vlab('ar-u', U2, UC[1], 70, 30, 1, G, 'u'); vlab('ar-v', V2, VC[1], -70, -10, 1, G, 'v');
  const ord = k >= Q(SW) + 0.8;
  [[U2, ord ? '②' : '①', UC], [V2, ord ? '①' : '②', VC]].forEach(([p, s, cc], i) => { const q = gp(p[0] * 0.5, p[1] * 0.5); put('d2-o' + i, s, { x: q[0] + (i ? -34 : 26), y: q[1] + (i ? 0 : 30), size: 34, weight: 900, color: cc[1], a: A(k, SW), anchor: 'c', extra: LB }); });
  const X0 = 330, Y0 = 330;
  put('d2-det', '$\\det A =$', { x: 140, y: Y0 + 40, size: 48, color: C.ink, anchor: 'l' });
  dm('d2', [['a', 'b'], ['c', 'd']], X0 + 40, Y0, { col: (i, j) => j ? C.goldD : C.cyanD });
  put('d2-eq', '$= ad - bc$', { x: X0 + 220, y: Y0 + 40, size: 48, color: C.ink, anchor: 'l' });
  term('d2-t', '行列式', 'determinant', 820, Y0 + 30, A(k, 0.5));
  const da = RV(k, 5, 0.8), db = RV(k, 6.2, 0.8);
  const [p00, p11, p01, p10] = [dpos(X0 + 40, Y0, 0, 0), dpos(X0 + 40, Y0, 1, 1), dpos(X0 + 40, Y0, 0, 1), dpos(X0 + 40, Y0, 1, 0)];
  if (da > 0) { ctx.save(); ctx.globalAlpha = 0.8; ctx.strokeStyle = PL; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p00[0] - 24, p00[1] - 18); ctx.lineTo(lerp(p00[0] - 24, p11[0] + 24, da), lerp(p00[1] - 18, p11[1] + 18, da)); ctx.stroke(); ctx.restore(); }
  if (db > 0) { ctx.save(); ctx.globalAlpha = 0.8; ctx.strokeStyle = MI; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p01[0] + 24, p01[1] - 18); ctx.lineTo(lerp(p01[0] + 24, p10[0] - 24, db), lerp(p01[1] - 18, p10[1] + 18, db)); ctx.stroke(); ctx.restore(); }
  const NY = 560;
  const cur = k < Q(SW) + 0.8 ? [[2, 1], [1, 3]] : [[1, 2], [3, 1]];
  const na = A(k, 8);
  const moving = k >= Q(SW) && k < Q(SW) + 1.6;
  dm('d2n', cur, X0 + 40, NY, { a: na, ca: () => moving ? 0 : 1, barA: na, col: (i, j) => (j === 0) !== ord ? C.cyanD : C.goldD });
  if (moving) [[2, 1], [1, 3]].forEach((r, i) => r.forEach((v, j) => { const x = lerp(X0 + 40 + j * 92, X0 + 40 + (1 - j) * 92, sw), y = NY + i * 80 + (j ? 1 : -1) * 34 * Math.sin(Math.PI * sw); put(`d2s${i}_${j}`, '$' + v + '$', { x, y, size: 48, color: j ? C.goldD : C.cyanD, anchor: 'c' }); }));
  cue('d2-sw', 'whoosh', k >= Q(SW) && k < Q(SW) + 0.3);
  const ea = A(k, 9.5) * OUT(k, SW, 0.3), eb = A(k, SW + 2);
  const ex = (m) => `$= ${hc('a', m[0][0])} \\cdot ${hc('d', m[1][1])} - ${hc('b', m[0][1])} \\cdot ${hc('c', m[1][0])} = ${hc('r', det2(m))}$`;
  if (ea > 0) { line('d2-x', ex([[2, 1], [1, 3]]), X0 + 220, NY + 40, ea, { size: 46 }); boxIn('d2-x', 'r', k, Q(10.5), Q(10.5) + 0.3); }
  if (eb > 0) { line('d2-y', ex(cur), X0 + 220, NY + 40, eb, { size: 46 }); boxIn('d2-y', 'r', k, Q(SW + 3.5), Q(SW + 3.5) + 0.3); }
  [['a', 0, 0], ['d', 1, 1], ['b', 0, 1], ['c', 1, 0]].forEach(([c, i, j], n) => {
    if (ea > 0) land(k, 'd2-x', c, cellC('d2n', i, j), String([[2, 1], [1, 3]][i][j]), 9.5, { d: 1.4, size: 48, silent: n > 0 });
    if (eb > 0) land(k, 'd2-y', c, cellC('d2n', i, j), String(cur[i][j]), SW + 2, { d: 1.4, size: 48, silent: n > 0 });
  });
  hlSlot('d2-y', 'r', C.gold, RV(k, SW + 3.5, 0.4), 0.45);
  line('d2-s', `面积一样，多了个负号：${TM('带正负号的面积')}`, 140, NY + 160, A(k, 16), { size: 38, w: 900 });
  const ia = A(k, 19);
  if (ia > 0) {
    line('d2-i', `求逆公式：$A^{-1} = \\dfrac{1}{${hc('den', 'ad - bc')}} \\begin{bmatrix} d & -b \\\\ -c & a \\end{bmatrix}$`, 140, NY + 290, ia, { size: 38 });
    hlSlot('d2-i', 'den', C.gold, RV(k, 20, 0.5), 0.45);
  }
  say(k, [[0, 'ad 减 bc 这个数，有个名字：行列式 determinant'], [2.5, '写法：把矩阵两边的括号换成竖线，或者写 det A'],
    [5, '好记的办法：主对角线相乘'], [6.2, '减去另一条对角线相乘'], [8, '刚才那两根箭头'], [9.5, '2 乘 3，减 1 乘 1，等于 5'],
    [SW, '要是把两列换个位置呢？'], [SW + 2, '1 乘 1，减 2 乘 3'], [SW + 3.5, '等于负 5'],
    [16, '面积还是 5，只多了个负号：行列式是带正负号的面积'],
    [19, '其实你见过它：二阶矩阵求逆的公式，分母就是它'], [22, '它不是 0，这个公式才能用']]);
  frame();
}

/** 5.1.1 三阶：照二阶“划掉行列”的样子定义 */
function pat3(t, k) {
  bgManga(); BIG();
  head('p3', '— 5.1.1', '', 1);
  const TY = 300, TX = 180, ta = OUT(k, 9, 0.4);
  dm('p3t', [[2, 1], [1, 3]], TX, TY, { size: 44, dx: 76, dy: 66, a: ta, col: (i, j) => j ? C.goldD : C.cyanD, ca: (i, j) => (k >= Q(2.5) && k < Q(5.3) && (i === 0 || j === 0) && !(i === 0 && j === 0)) || (k >= Q(5.5) && (i === 0 || j === 1) && !(i === 0 && j === 1)) ? 0.25 : 1 });
  crossRC(TX, TY, 0, 0, 2, RV(k, 2.5, 0.5) * OUT(k, 5.3, 0.3), ta, { dx: 76, dy: 66 });
  crossRC(TX, TY, 0, 1, 2, RV(k, 5.5, 0.5) * OUT(k, 8.5, 0.3), ta, { dx: 76, dy: 66 });
  line('p3t-e', `$= ${hc('a', `\\textcolor{${C.cyanD}}{2}`)} \\cdot ${hc('d', `|\\textcolor{${C.goldD}}{3}|`)} \\;-\\; ${hc('b', `\\textcolor{${C.goldD}}{1}`)} \\cdot ${hc('c', `|\\textcolor{${C.cyanD}}{1}|`)}$`, TX + 150, TY + 33, A(k, 2.5) * ta, { size: 46 });
  if (ta > 0) { land(k, 'p3t-e', 'a', cellC('p3t', 0, 0), '2', 2.5, { d: 1.2, size: 44, from: C.cyanD }); land(k, 'p3t-e', 'd', cellC('p3t', 1, 1), '|3|', 3.5, { d: 1.2, size: 44, fromTex: '3', from: C.goldD }); land(k, 'p3t-e', 'b', cellC('p3t', 0, 1), '1', 5.5, { d: 1.2, size: 44, from: C.goldD }); land(k, 'p3t-e', 'c', cellC('p3t', 1, 0), '|1|', 6.5, { d: 1.2, size: 44, fromTex: '1', from: C.cyanD }); }
  const AX = 270, AY = 470, D = 9;
  const term3 = k >= Q(11) ? (k < Q(15) ? 0 : k < Q(19) ? 1 : 2) : -1;
  put('p3-A', '$A =$', { x: 80, y: AY + 80, size: 46, color: C.ink, a: A(k, D), anchor: 'l' });
  dm('p3A', A3, AX, AY, { a: A(k, D), mat: true, ca: (i, j) => term3 >= 0 && k < Q(23) && (i === 0 || j === term3) && !(i === 0 && j === term3) ? 0.25 : 1,
    col: (i, j) => i === 0 && j === term3 && k < Q(23) ? C.orangeD : C.ink });
  [0, 1, 2].forEach(j => crossRC(AX, AY, 0, j, 3, RV(k, [11, 15, 19][j], 0.5) * OUT(k, [14.7, 18.7, 22.7][j], 0.3), 1));
  const EX = 560, EY = 520;
  const mins = [0, 1, 2].map(j => minorOf(A3, 0, j));
  const sg = ['', '-', '+'];
  const ex = `$\\det A = ${[0, 1, 2].map(j => `${hc('s' + j, sg[j])} ${hc('a' + j, A3[0][j])} ${hc('M' + j, vm2('m' + j, mins[j]))}`).join(' ')}$`;
  line('p3-e', ex, EX, EY, A(k, 11), { size: 44 });
  [0, 1, 2].forEach(j => {
    const k0 = [11, 15, 19][j] + 1.5;
    boxIn('p3-e', 's' + j, k, Q(k0 + 1.5) - 0.3, Q(k0 + 1.5));
    boxIn('p3-e', 'M' + j, k, Q(k0 + 1.5) - 1.6, Q(k0 + 1.5) - 0.9);
    land(k, 'p3-e', 'a' + j, cellC('p3A', 0, j), String(A3[0][j]), k0, { d: 1.4, size: 48 });
    let n = 0;
    for (let i = 1; i < 3; i++) for (let c = 0; c < 3; c++) { if (c === j) continue; land(k, 'p3-e', `m${j}${n}`, cellC('p3A', i, c), String(A3[i][c]), k0 + 1.5, { d: 1.6, size: 48, silent: n > 0 }); n++; }
    cue('p3-sg' + j, 'pop', j > 0 && k >= Q(k0 + 1.5) && k < Q(k0 + 1.5) + 0.3);
  });
  hlSlot('p3-e', 's1', MI, RV(k, 22.3, 0.4) * OUT(k, 23.4, 0.3), 0.35); hlSlot('p3-e', 's2', PL, RV(k, 22.3, 0.4) * OUT(k, 23.4, 0.3), 0.25);
  evalRow(k, 'p3-c', 'p3-e', 24.6, 1.5, ['', '-', '+'], [2, 1, 1], mins.map(det2), 21, EX + 125, 660, 44);
  term('p3-t', '三阶行列式', '3×3 determinant', 1300, 330, A(k, 9.5), 'l', 40);
  say(k, [[0, '三阶的行列式怎么算？先把二阶的换个眼光看'], [2.5, '2 乘 3：3 正好是划掉 2 的那一行、那一列，剩下的'],
    [5.5, '减 1 乘 1：这个 1 是划掉右上角那个 1 的行和列，剩下的'], [D, '三阶就照这个样子来，这就是三阶行列式的定义'],
    [11, '第一行第一个数 2：划掉它的行和列，剩下一个二阶行列式'], [15, '第二个数 1：同样划掉，前面是减号'], [19, '第三个数 1：又是加号，正负交替'],
    [23, '三个二阶行列式，用对角线算：12、4、1'], [29, '24 减 4 加 1，等于 21']]);
  frame();
}

/** 5.1.1 字母展开成六项 → 对角线画法（只对三阶） */
const RC = [C.cyanD, C.goldD, C.violetD];
const AL = [0, 1, 2].map(i => [0, 1, 2].map(j => `\\textcolor{${RC[i]}}{${A3[i][j]}}`));
const cdot3 = (p, q, r) => `${AL[p[0]][p[1]]}\\cdot${AL[q[0]][q[1]]}\\cdot${AL[r[0]][r[1]]}`;
const SIX = [[[0, 0], [1, 1], [2, 2], 1], [[0, 0], [1, 2], [2, 1], -1], [[0, 1], [1, 0], [2, 2], -1], [[0, 1], [1, 2], [2, 0], 1], [[0, 2], [1, 0], [2, 1], 1], [[0, 2], [1, 1], [2, 0], -1]];
const sixTex = (pre) => SIX.map(([p, q, r, s], n) => `${n === 0 ? '' : s > 0 ? '+' : '-'}${hc(pre + n, cdot3(p, q, r))}`).join(' ');
const SARD = [{ cells: [[0, 0], [1, 1], [2, 2]], n: 0 }, { cells: [[0, 1], [1, 2], [2, 3]], n: 3 }, { cells: [[0, 2], [1, 3], [2, 4]], n: 4 },
  { cells: [[2, 0], [1, 1], [0, 2]], n: 5 }, { cells: [[2, 1], [1, 2], [0, 3]], n: 1 }, { cells: [[2, 2], [1, 3], [0, 4]], n: 2 }];
function sarrus(t, k) {
  bgManga(); BIG();
  head('sa', '— 5.1.1', '', 1);
  const NUM = 20, num = k >= Q(NUM);
  const X0 = 210, Y0 = 330, dx = 108;
  const ext = j => j % 3;
  const rows5 = A3.map(r => [0, 1, 2, 3, 4].map(j => r[ext(j)]));
  const cp = RV(k, 8.5, 1.2);
  rows5.forEach((r, i) => r.forEach((v, j) => {
    if (j >= 3 && cp <= 0) { hide(`sa${i}_${j}`); return; }
    const x = j < 3 ? X0 + j * dx : lerp(X0 + (j - 3) * dx, X0 + j * dx, cp);
    put(`sa${i}_${j}`, '$' + v + '$', { x, y: Y0 + i * 80, size: 48, color: RC[i], a: j >= 3 ? 0.55 : 1, anchor: 'c' });
  }));
  const xl = X0 - dx / 2, xr = X0 + 2 * dx + dx / 2;
  ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.moveTo(xl, Y0 - 44); ctx.lineTo(xl, Y0 + 204); ctx.moveTo(xr, Y0 - 44); ctx.lineTo(xr, Y0 + 204); ctx.stroke(); ctx.restore();
  reg({ kind: 'seg', x0: xl, y0: Y0 - 44, x1: xl, y1: Y0 + 204, w: 6 }); reg({ kind: 'seg', x0: xr, y0: Y0 - 44, x1: xr, y1: Y0 + 204, w: 6 });
  mvChain(k, 'sal', [
    { T: 0.5, pre: '\\det A =\\;', tok: { a0: AL[0][0], x0: `${AL[1][1]}\\cdot${AL[2][2]}`, x1: `${AL[1][2]}\\cdot${AL[2][1]}`, a1: AL[0][1], x2: `${AL[1][0]}\\cdot${AL[2][2]}`, x3: `${AL[1][2]}\\cdot${AL[2][0]}`, a2: AL[0][2], x4: `${AL[1][0]}\\cdot${AL[2][1]}`, x5: `${AL[1][1]}\\cdot${AL[2][0]}` },
      f: h => `${h.a0}(${h.x0} - ${h.x1}) - ${h.a1}(${h.x2} - ${h.x3}) + ${h.a2}(${h.x4} - ${h.x5})` },
    { T: 6.6, tok: Object.fromEntries(SIX.map(([p, q, r], n) => ['t' + n, cdot3(p, q, r)])), f: h => `${h.t0} - ${h.t1} - ${h.t2} + ${h.t3} + ${h.t4} - ${h.t5}`,
      from: { t0: ['a0', 'x0'], t1: ['a0', 'x1'], t2: ['a1', 'x2'], t3: ['a1', 'x3'], t4: ['a2', 'x4'], t5: ['a2', 'x5'] }, ops: [0, 1, -1, 3, 4] }], { x: 140, y0: 610, dy: 90, size: 44 });
  SARD.forEach((d, n) => {
    const plus = n < 3, k0 = plus ? 10.5 + n * 1.2 : 14.5 + (n - 3) * 1.2, a = RV(k, k0, 0.6);
    if (a <= 0) return;
    const p = d.cells.map(([i, j]) => [X0 + j * dx, Y0 + i * 80]), s = p[0], e = p[2], ux = (e[0] - s[0]), uy = (e[1] - s[1]), L = Math.hypot(ux, uy);
    const ext0 = 30, sx = s[0] - ux / L * ext0, sy = s[1] - uy / L * ext0, ex = e[0] + ux / L * ext0, ey = e[1] + uy / L * ext0;
    ctx.save(); ctx.globalAlpha = 0.55; ctx.strokeStyle = plus ? PL : MI; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(lerp(sx, ex, a), lerp(sy, ey, a)); ctx.stroke(); ctx.restore();
    const hk = RV(k, k0 + 0.6, 0.4) * OUT(k, NUM, 0.4);
    if (!num) hlSlot('sal1', 't' + d.n, plus ? PL : MI, hk, 0.3);
    cue('sa-d' + n, 'tick', k >= Q(k0) && k < Q(k0) + 0.3);
  });
  const pr = SARD.map(d => d.cells.reduce((s, [i, j]) => s * A3[i][ext(j)], 1));
  if (num) {
    if (k > Q(NUM + 1.6) - 3) line('sa-n', `$${pr.map((v, n) => hc('s' + n, n === 0 ? '=\\;' : n < 3 ? '\\;+\\;' : '\\;-\\;') + hc('p' + n, v)).join('')}${hc('z', '\\;=\\;')}${hc('r', '21')}$`, 140, 790, 1, { size: 44 });
    pr.forEach((v, n) => { const d = SARD[n], e = d.cells[2], T = NUM + 1.6 + 0.8 * n; boxIn('sa-n', 's' + n, k, Q(T) - 0.6, Q(T)); land(k, 'sa-n', 'p' + n, sl('sal1', 't' + d.n), String(v), T, { d: 2, size: 44, fromTex: cdot3(...SIX[d.n]), silent: n > 0 }); });
    boxIn('sa-n', 'z', k, Q(26.6), Q(26.6) + 0.3);
    boxIn('sa-n', 'r', k, Q(26.6), Q(26.6) + 0.3); cue('sa-r', 'ding', k >= Q(26.6) && k < Q(26.6) + 0.3);
    hlSlot('sa-n', 'r', C.gold, RV(k, 26.6, 0.4), 0.45);
  }
  put('sa-w', '只对三阶有用', { x: 1240, y: 380, size: 44, weight: 900, color: C.orangeD, a: A(k, 28.6) });
  say(k, [[0, '把定义乘开，先不算出来：颜色表示数来自哪一行'], [3.2, '一共六项，每项三个数：每行各出一个'], [8.5, '有个好记的画法：前两列在右边再写一遍'],
    [10.5, '往右下的三条线：乘起来，取加号'], [14.5, '往右上的三条线：乘起来，取减号'], [18.3, '六条线正好对上这六项'],
    [NUM, '现在算出来'], [NUM + 1.6, '24 加 0 加 1，减 0 减 0 减 4'], [26.6, '还是 21'], [28.6, '换成别的三阶矩阵，每一步都一样；但这个画线法只对三阶有用']]);
  frame();
}

/** 5.1.2 余子式、代数余子式、沿任意行展开（数字） */
function cof(t, k) {
  bgManga(); BIG();
  head('cf', '— 5.1.2', '', 1);
  const AX = 270, AY = 330;
  const phase = k < Q(18) ? 0 : k < Q(31.6) ? 1 : 2;
  const ci = phase === 0 && k >= Q(3) && k < Q(12) ? [0, 1] : null;
  const row2 = phase === 1 && k >= Q(20) ? Math.min(2, Math.floor((k - Q(20)) / Math.max(1e-6, Q(21.3) - Q(20)))) : -1;
  const sel = phase === 1 && k >= Q(20) && k < Q(24.2) ? [1, row2] : null;
  put('cf-A', '$A =$', { x: 80, y: AY + 80, size: 46, color: C.ink, anchor: 'l' });
  const cr = ci || sel;
  dm('cfA', A3, AX, AY, { mat: true, ca: (i, j) => cr && (i === cr[0] || j === cr[1]) && !(i === cr[0] && j === cr[1]) ? 0.25 : 1, col: (i, j) => cr && i === cr[0] && j === cr[1] ? C.orangeD : (phase === 1 && i === 1) || (phase === 2 && j === 0) ? C.cyanD : C.ink });
  if (ci) crossRC(AX, AY, 0, 1, 3, RV(k, 3, 0.5), 1);
  if (sel) crossRC(AX, AY, 1, row2, 3, 1, 1);
  const NX = 620;
  line('cf-m', `余子式 $M_{12} = \\begin{vmatrix} 1 & 0 \\\\ 0 & 4 \\end{vmatrix}$`, NX, 330, A(k, 3.5) * OUT(k, 18, 0.3), { size: 40 });
  term('cf-tm', '余子式', 'minor', 1300, 300, A(k, 0.5) * OUT(k, 18, 0.3), 'l', 36);
  line('cf-c', `代数余子式 $C_{ij} = (-1)^{i+j} M_{ij}$`, NX, 470, A(k, 6) * OUT(k, 18, 0.3), { size: 40 });
  term('cf-tc', '代数余子式', 'cofactor', 1300, 440, A(k, 6) * OUT(k, 18, 0.3), 'l', 36);
  const BX = 700, BY = 600, bs = 64, ba = A(k, 9) * OUT(k, 18, 0.3);
  if (ba > 0) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const ev = (i + j) % 2 === 0, x = BX + j * bs, y = BY + i * bs, ap = ba * ease.outCubic(seg(k, Q(9) + 0.15 * (i * 3 + j), Q(9) + 0.15 * (i * 3 + j) + 0.4));
    ctx.save(); ctx.globalAlpha = ap; ctx.fillStyle = ev ? '#D3E3F8' : '#F3F5FA'; ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.fillRect(x - bs / 2, y - bs / 2, bs, bs); ctx.strokeRect(x - bs / 2, y - bs / 2, bs, bs); ctx.restore();
    put(`cf-b${i}${j}`, ev ? '+' : '−', { x, y, size: 40, weight: 900, color: ev ? C.orangeD : C.ink2, a: ap, anchor: 'c' });
  }
  line('cf-pw', `$i + j$ 是偶数取 $+$，奇数取 $-$`, BX + 185, BY + 64, A(k, 12) * OUT(k, 18, 0.3), { size: 40 });
  line('cf-r1', `第一行展开：$\\det A = a_{11}C_{11} + a_{12}C_{12} + a_{13}C_{13}$`, NX, 860, A(k, 15) * OUT(k, 18, 0.3), { size: 40 });
  if (phase >= 1) {
    const r2 = `$\\det A = ${[0, 1, 2].map(j => `${hc('s' + j, ['-', '+', '-'][j])} ${hc('a' + j, A3[1][j])} ${hc('M' + j, vm2('m' + j, minorOf(A3, 1, j)))}`).join(' ')}$`;
    line('cf-e', r2, 560, 380, A(k, 20), { size: 42 });
    [0, 1, 2].forEach(j => {
      const k0 = 20 + j * 1.3;
      land(k, 'cf-e', 'a' + j, cellC('cfA', 1, j), String(A3[1][j]), k0 + 0.6, { d: 1.2, size: 48 });
      boxIn('cf-e', 'M' + j, k, Q(k0 + 0.6) - 1.2, Q(k0 + 0.6) - 0.6);
      let n = 0; for (let i = 0; i < 3; i++) for (let c = 0; c < 3; c++) { if (i === 1 || c === j) continue; land(k, 'cf-e', `m${j}${n}`, cellC('cfA', i, c), String(A3[i][c]), k0 + 0.6, { d: 1.2, size: 48, silent: true }); n++; }
      boxIn('cf-e', 's' + j, k, Q(k0) + 0.3, Q(k0) + 0.6);
    });
    hlSlot('cf-e', 's0', MI, RV(k, 20.5, 0.4) * OUT(k, 24.4, 0.3), 0.35); hlSlot('cf-e', 's2', MI, RV(k, 23.2, 0.4) * OUT(k, 24.4, 0.3), 0.35);
    evalRow(k, 'cf-e2', 'cf-e', 25.4, 1.4, ['-', '+', '-'], [1, 3, 0], [3, 8, 1], 21, 690, 510, 42);
    if (phase === 2) {
      line('cf-f', `第一列：$\\det A = 2 \\cdot 12 - 1 \\cdot 3 + 0 \\cdot 1 = ${hc('r', '21')}$`, 560, 650, A(k, 31.6), { size: 42 });
      boxIn('cf-f', 'r', k, Q(33), Q(33) + 0.3); cue('cf-r2', 'ding', k >= Q(33) && k < Q(33) + 0.3); hlSlot('cf-f', 'r', C.gold, RV(k, 33, 0.4), 0.45);
      line('cf-lz', `哪一行（列）$0$ 多，就沿哪一行（列）展开`, 560, 790, A(k, 35), { size: 38, w: 900, c: C.orangeD });
    }
  }
  say(k, [[0, '刚才划掉一行一列剩下的小行列式，叫余子式 minor'], [3, '比如 M 一二：划掉第 1 行、第 2 列'],
    [6, '带上正负号，叫代数余子式 cofactor，记作 C'], [9, '正负号排成棋盘：左上角是加，然后加减交替'], [12, '也就是：i 加 j 是偶数取加，奇数取减'],
    [15, '三阶的定义，就是第一行每个数乘它的代数余子式，加起来'],
    [18, '其实沿哪一行展开都行，结果一样'], [20, '试试第二行：1、3、0，符号是减、加、减'], [24.4, '负 3 加 24 减 0'], [29.6, '还是 21'],
    [31.6, '每一列也可以，比如第一列'], [33, '一样是 21'], [35, '所以哪一行 0 多，就沿哪一行展开，0 那一项直接省掉']]);
  frame();
}

/** 5.1.2 证明（三阶）：沿第二行展开的六项，和定义的六项一一对上；n 阶的递推定义 */
const R2 = [[[1, 0], [0, 1], [2, 2], -1, 2], [[1, 0], [0, 2], [2, 1], 1, 4], [[1, 1], [0, 0], [2, 2], 1, 0], [[1, 1], [0, 2], [2, 0], -1, 5], [[1, 2], [0, 0], [2, 1], -1, 1], [[1, 2], [0, 1], [2, 0], 1, 3]];
function cofP(t, k) {
  bgManga(); BIG();
  head('cp', '— 5.1.2', '', 1);
  const L0 = 300;
  put('cp-d', '定义乘开的六项', { x: 140, y: L0 - 50, size: 32, weight: 700, color: C.ink2, a: A(k, 2.5) });
  line('cp-six', `$\\det A = ${sixTex('t')}$`, 140, L0 + 10, A(k, 2.5), { size: 44 });
  put('cp-AL', '$A =$', { x: 1455, y: 485, size: 48, color: C.ink, anchor: 'c', a: A(k, 0.3) });
  dm('cpA', A3, 1565, 400, { mat: true, a: A(k, 0.3), col: (i, j) => RC[i] });
  put('cp-r', '沿第二行展开', { x: 140, y: 420, size: 32, weight: 700, color: C.ink2, a: A(k, 5) });
  const pr2 = (p, q) => `${AL[p[0]][p[1]]}\\cdot${AL[q[0]][q[1]]}`;
  mvChain(k, 'cpx', [
    { T: 5, tok: Object.fromEntries([...R2.map(([, q, r], n) => ['x' + n, pr2(q, r)]), ...[0, 1, 2].map(j => ['b' + j, AL[1][j]])]), f: h => `-${h.b0}(${h.x0} - ${h.x1}) + ${h.b1}(${h.x2} - ${h.x3}) - ${h.b2}(${h.x4} - ${h.x5})` },
    { T: 10.6, tok: Object.fromEntries(R2.map(([p, q, r], n) => ['u' + n, cdot3(p, q, r)])), f: h => R2.map(([, , , s], n) => (s > 0 ? (n ? '+' : '') : '-') + h['u' + n]).join(' '),
      from: Object.fromEntries(R2.map((_, n) => ['u' + n, ['b' + (n >> 1), 'x' + n]])), ops: [-1, 1, 2, 3, -1] }], { x: 140, y0: 480, dy: 95, size: 44 });
  R2.forEach(([, , , s, m], n) => {
    const k0 = 12 + n * 0.8, a = RV(k, k0, 0.4) * OUT(k, 17, 0.3);
    hlSlot('cpx1', 'u' + n, s > 0 ? PL : MI, a, 0.3); hlSlot('cp-six', 't' + m, s > 0 ? PL : MI, a, 0.3);
    const p = slots('cp-six', 't' + m)[0];
    if (p && k >= Q(k0)) put('cp-ok' + n, '✓', { x: p.x, y: p.y + 50, size: 34, weight: 900, color: C.orangeD, anchor: 'c', a: A(k, k0) });
    cue('cp-t' + n, 'tick', k >= Q(k0) && k < Q(k0) + 0.3);
  });
  line('cp-q', `一项不多、一项不少，符号也一样`, 140, 680, A(k, 17), { size: 44, w: 900, c: C.orangeD });
  line('cp-n', `$n$ 阶：$\\det A = a_{11}C_{11} + a_{12}C_{12} + \\cdots + a_{1n}C_{1n}$`, 140, 790, A(k, 23), { size: 42 });
  line('cp-n2', `沿任意行、列展开都相等（任意 $n$）：下面用放车一次证完`, 140, 870, A(k, 26), { size: 38, c: C.ink2 });
  say(k, [[0, '凭什么沿哪一行都行？先看三阶'], [2.5, '定义乘开的六项在这里，颜色表示数来自哪一行'], [5, '沿第二行展开，也先不算出来'], [7.2, '乘开，也是六项'],
    [12, '一项一项对：每一项上面都有，符号也一样'], [17, '一项不多、一项不少：三阶沿第二行展开，和定义完全一样'], [20, '换成别的数，每一步都一样；第三行、每一列，也都能这样对上'],
    [23, '四阶、五阶，就照定义沿第一行展开，一层层降到三阶、二阶'], [26, '更高阶沿任意行展开为什么也对？下面换个看法，一次证完']]);
  frame();
}

/** 5.1.3 三角矩阵 */
function triS(t, k) {
  bgManga(); BIG();
  head('tr', '— 5.1.3', '', 1);
  const AX = 270, AY = 330;
  const zz = k >= Q(1);
  const UP = 25, up = k >= Q(UP);
  const M = up ? UT : zz ? LT : A3;
  const diagH = RV(k, 12, 0.5);
  put('tr-A', up ? '$U =$' : zz ? '$L =$' : '$A =$', { x: 80, y: AY + 80, size: 46, color: C.ink, anchor: 'l' });
  const st1 = k >= Q(4.5) && k < Q(12) && !up, st2 = k >= Q(8.5) && k < Q(12) && !up;
  dm('trA', M, AX, AY, { mat: true, ca: (i, j) => (st1 && (i === 0 || j === 0) && !(i === 0 && j === 0)) || (st2 && i === 1 && j === 2) ? 0.25 : 1,
    col: (i, j) => i === j && diagH > 0 ? C.orangeD : (zz && !up && j > i && k < Q(3)) || (up && i > j && k < Q(UP + 2)) ? C.orangeD : C.ink });
  if (k >= Q(1) && k < Q(3)) [[0, 1], [0, 2], [1, 2]].forEach(([i, j]) => { const p = dpos(AX, AY, i, j); ringAt(p[0], p[1], 34, C.orange, A(k, 1)); });
  if (k >= Q(UP) && k < Q(UP + 2)) [[1, 0], [2, 0], [2, 1]].forEach(([i, j]) => { const p = dpos(AX, AY, i, j); ringAt(p[0], p[1], 34, C.orange, A(k, UP)); });
  cue('tr-z', 'pop', k >= Q(1) && k < Q(1) + 0.3);
  term('tr-t', up ? '上三角矩阵' : '下三角矩阵', up ? 'upper triangular' : 'lower triangular', 1300, 330, A(k, 2.5));
  crossRC(AX, AY, 0, 0, 3, RV(k, 4.5, 0.5) * OUT(k, 12, 0.3), 1);
  if (!up) {
    line('tr-e1', `$\\det L = ${hc('a', '2')} ${hc('M', `\\begin{vmatrix} ${hc('m0', '3')} & ${hc('m1', '0')} \\\\ ${hc('m2', '1')} & ${hc('m3', '4')} \\end{vmatrix}`)} - 0 + 0$`, 600, 340, A(k, 4.5) * OUT(k, UP, 0.3), { size: 44 });
    land(k, 'tr-e1', 'a', cellC('trA', 0, 0), '2', 5.5, { d: 1.2, size: 48 });
    boxIn('tr-e1', 'M', k, Q(6.5) - 1.4, Q(6.5) - 0.8);
    [[1, 1], [1, 2], [2, 1], [2, 2]].forEach(([i, j], n) => land(k, 'tr-e1', 'm' + n, cellC('trA', i, j), String(LT[i][j]), 6.5, { d: 1.4, size: 48, silent: true }));
    line('tr-e2', `$= 2 \\cdot 3 \\cdot |4| - 0 = ${hc('r', '2 \\cdot 3 \\cdot 4')} = 24$`, 750, 470, A(k, 8.5) * OUT(k, UP, 0.3), { size: 44 });
    hlSlot('tr-e2', 'r', C.gold, diagH * OUT(k, UP, 0.3), 0.45);
  } else {
    line('tr-u1', `沿第一列展开：$\\det U = 2 \\cdot \\begin{vmatrix} 3 & 0 \\\\ 0 & 4 \\end{vmatrix} - 0 + 0 = 2 \\cdot 3 \\cdot 4 = 24$`, 600, 420, A(k, UP + 1), { size: 40 });
  }
  const GX = 1030, GY = 600, gdx = 70, gdy = 60, ga = A(k, 15) * OUT(k, UP, 0.3);
  const layer = k < Q(18) ? 0 : k < Q(19.5) ? 1 : k < Q(21) ? 2 : 3;
  const gm = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => j > i ? '0' : i === j ? `d_${i + 1}` : '*'));
  if (ga > 0) {
    dm('trg', gm, GX, GY, { dx: gdx, dy: gdy, size: 34, a: ga, ca: (i, j) => (i < layer || j < layer) ? 0.18 : 1, col: (i, j) => i === j ? C.orangeD : j > i ? C.ink2 : C.ink });
    for (let l = 0; l < layer; l++) crossRC(GX, GY, l, l, 4, 1, ga * 0.6, { dx: gdx, dy: gdy });
    const terms = ['d_1', 'd_1 d_2', 'd_1 d_2 d_3', 'd_1 d_2 d_3 d_4'];
    line('trg-e', `$\\det = ${terms[layer]}${layer < 3 ? ' \\cdot \\det(\\text{小一号})' : ''}$`, 140, 840, ga, { size: 40 });
    cue('trg-l' + layer, 'tap', layer > 0 && ga > 0.5);
  }
  line('tr-c', `三角矩阵：$\\det =$ 对角线乘积`, 140, 840, A(k, 28), { size: 44, w: 900, c: C.orangeD });
  say(k, [[0, '把 A 对角线上面的三个数，都换成 0'], [2.5, '这叫下三角矩阵'], [4.5, '沿第一行展开：后面两个数是 0，只剩 2 乘一个小行列式'],
    [8.5, '小的还是下三角，再展开：只剩 3 乘 4'], [12, '行列式就是 2 乘 3 乘 4：对角线上的数相乘'],
    [15, '任意大小都一样：第一行只有第一个数不是 0'], [18, '只剩它，乘一个小一号的下三角'], [19.5, '小的那个，第一行又只剩一个数'], [21, '一层一层剥到底，剩下的就是对角线乘积'],
    [UP, '上三角呢？把 A 对角线下面换成 0'], [UP + 1, '沿第一列展开，一模一样'], [28, '三角矩阵的行列式，就是对角线乘积']]);
  frame();
}

// ── 5.1.4 棋盘与车
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const inv = p => { let n = 0; for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) if (p[a] > p[b]) n++; return n; };
const invPairs = p => { const o = []; for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) if (p[a] > p[b]) o.push([a, b]); return o; };
/** 棋盘：rows 是数字（或 null），perm[i] = 第 i 行的车在第几列 */
function board(key, rows, x0, y0, cs, perm, o = {}) {
  const a = o.a ?? 1; if (a <= 0.001) { rows.forEach((r, i) => r.forEach((_, j) => hide(`${key}${i}_${j}`))); return; }
  const n = rows.length;
  ctx.save(); ctx.globalAlpha = a;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { ctx.fillStyle = (i + j) % 2 ? '#E3E9F7' : '#F8FAFF'; ctx.fillRect(x0 + j * cs, y0 + i * cs, cs, cs); }
  ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.strokeRect(x0, y0, n * cs, n * cs); ctx.restore();
  reg({ kind: 'rect', x: x0, y: y0, w: n * cs, h: n * cs, inset: 3, outset: 3 });
  const ia = o.invA ?? 0;
  if (perm && ia > 0) invPairs(perm).forEach(([p, q]) => { const P = [x0 + (perm[p] + 0.5) * cs, y0 + (p + 0.5) * cs], Q2 = [x0 + (perm[q] + 0.5) * cs, y0 + (q + 0.5) * cs]; ctx.save(); ctx.globalAlpha = a * ia; ctx.strokeStyle = C.red; ctx.lineWidth = Math.max(3, cs * 0.08); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...P); ctx.lineTo(lerp(P[0], Q2[0], ia), lerp(P[1], Q2[1], ia)); ctx.stroke(); ctx.restore(); });
  if (perm) perm.forEach((j, i) => { if (j == null) return; const x = x0 + (j + 0.5) * cs, y = y0 + (i + 0.5) * cs, r = cs * 0.4; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = (o.rc && o.rc(i)) || C.gold; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); });
  rows.forEach((r, i) => r.forEach((v, j) => { if (v == null) { hide(`${key}${i}_${j}`); return; } const on = perm && perm[i] === j; put(`${key}${i}_${j}`, '$' + v + '$', { x: x0 + (j + 0.5) * cs, y: y0 + (i + 0.5) * cs, size: o.size ?? cs * 0.5, color: C.ink, a: a * (on || !o.dim ? 1 : 0.35), anchor: 'c' }); }));
}
function leib(t, k) {
  bgManga(); BIG();
  head('lb', '— 5.1.4', '', 1);
  const sixA = SIX.map(([p, q, r]) => A3[p[0]][p[1]] * A3[q[0]][q[1]] * A3[r[0]][r[1]]);
  const BX = 140, BY = 270, cs = 100;
  const cyc = k >= Q(8) && k < Q(12) ? Math.min(5, Math.floor((k - Q(8)) / ((Q(12) - Q(8)) / 6))) : -1;
  let placed = null;
  if (k >= Q(5) && k < Q(8)) placed = [0, 1, 2].map(i => k >= Q(5) + i * 0.7 ? i : null);
  else if (cyc >= 0) placed = PERMS[cyc];
  else if (k >= Q(12)) placed = PERMS[3];
  board('lbB', A3, BX, BY, cs, placed, { dim: k >= Q(2), invA: RV(k, 15.5, 0.5) });
  if (k >= Q(2) && k < Q(5)) { const pa = RV(k, 2, 0.5); [[0, 0], [1, 1], [2, 2]].forEach(([i, j]) => ringAt(BX + (j + 0.5) * cs, BY + (i + 0.5) * cs, cs * 0.4, C.orangeD, pa, 5)); }
  cue('lb-cyc' + cyc, 'tap', cyc >= 0);
  [0, 1, 2].forEach(i => cue('lb-r' + i, 'tap', k >= Q(5) + i * 0.7 && k < Q(5) + i * 0.7 + 0.3));
  line('lb-cnt', `$3 \\times 2 \\times 1 = 6$ 种`, BX, BY + 3 * cs + 60, A(k, 8), { size: 40, w: 900 });
  const SX = 620, SY = 300, sc = 46, sa = A(k, 12);
  PERMS.forEach((p, n) => {
    const x = SX + (n % 3) * 330, y = SY + Math.floor(n / 3) * 230;
    board('lbs' + n, A3, x, y, sc, p, { a: sa, size: 24, dim: true, invA: RV(k, 15.5, 0.5) });
    const ni = inv(p), ia = A(k, 19);
    put('lbs-p' + n, `$(${p.map(v => v + 1).join(',\\,')})$`, { x: x + sc * 1.5, y: y - 28, size: 28, color: C.ink2, a: A(k, 12.5) * sa, anchor: 'c' });
    put('lbs-i' + n, `逆序 ${ni}`, { x: x + sc * 3 + 20, y: y + 36, size: 26, weight: 700, color: C.redD, a: ia, anchor: 'l' });
    const idx = SIX.findIndex(([a, b, c]) => a[1] === p[0] && b[1] === p[1] && c[1] === p[2]);
    put('lbs-s' + n, `$${ni % 2 ? '-' : '+'}\\,${sixA[idx]}$`, { x: x + sc * 3 + 20, y: y + 96, size: 34, color: ni % 2 ? C.ink2 : C.orangeD, a: A(k, 21), anchor: 'l' });
  });
  term('lb-perm', '排列', 'permutation', 1560, 250, A(k, 12.5) * OUT(k, 18.5, 0.3), 'l', 32);
  term('lb-inv', '逆序', 'inversion', 1560, 250, A(k, 19), 'l', 32);
  line('lb-sum', `$\\det A = 24 - 0 - 4 + 0 + 1 - 0 = 21$`, 620, 790, A(k, 28), { size: 40 });
  term('lb-lz', '莱布尼茨公式', 'Leibniz formula', 1300, 780, A(k, 31), 'l', 34);
  say(k, [[0, '回头看三阶定义的那六项'], [2, '每一项：每一行出一个数，每一列也出一个数'],
    [5, '就像在棋盘上放三个车：同一行、同一列不能有两个'], [8, '第一行 3 个位置可选，第二行剩 2 个，第三行 1 个：一共 6 种摆法'],
    [12, '依次写下每一行的车在第几列，叫一个排列 permutation'],
    [15.5, '正负号看这里：两个车，一个在另一个的右上方，连一条线'], [19, '这样的一对叫一个逆序 inversion'],
    [21, '连线偶数条取加号，奇数条取减号：和定义的六项一模一样'],
    [28, '把所有摆法的乘积带上符号，全部加起来，还是 21'],
    [31, '这叫莱布尼茨公式 Leibniz formula：任意 n 阶都能这样算']]);
  frame();
}

/** 5.1.4 证明：按第 i 行的车分组，和这个车有关的逆序个数 ≡ i + j（mod 2） */
const P4 = [2, 0, 3, 1];
function leibP(t, k) {
  bgManga(); BIG();
  head('lp', '— 5.1.4', '', 1);
  const BX = 200, BY = 280, cs = 104, I = 2, J = 3;
  const rows = [0, 1, 2, 3].map(() => [null, null, null, null]);
  const cutA = RV(k, 6, 0.5);
  board('lpB', rows, BX, BY, cs, P4, { rc: i => i === I ? C.orange : C.gold });
  put('lp-i', k >= Q(30) ? '第 $i$ 行' : '第 3 行', { x: BX - 16, y: BY + (I + 0.5) * cs, size: 28, weight: 700, color: C.orangeD, anchor: 'r', a: A(k, 3) });
  put('lp-j', k >= Q(30) ? '第 $j$ 列' : '第 4 列', { x: BX + (J + 0.5) * cs, y: BY - 28, size: 28, weight: 700, color: C.orangeD, anchor: 'c', a: A(k, 3) });
  if (cutA > 0) { ctx.save(); ctx.globalAlpha = 0.18 * cutA; ctx.fillStyle = C.red; ctx.fillRect(BX, BY + I * cs, 4 * cs, cs); ctx.fillRect(BX + J * cs, BY, cs, 4 * cs); ctx.restore(); }
  const rk = [BX + (J + 0.5) * cs, BY + (I + 0.5) * cs];
  const qa = RV(k, 14, 0.6);
  if (qa > 0) { ctx.save(); ctx.globalAlpha = qa; ctx.setLineDash([10, 8]); ctx.strokeStyle = C.orangeD; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(BX - 8, rk[1]); ctx.lineTo(BX + 4 * cs + 8, rk[1]); ctx.moveTo(rk[0], BY - 8); ctx.lineTo(rk[0], BY + 4 * cs + 8); ctx.stroke(); ctx.restore(); }
  [0, 1, 3].forEach(i => {
    const j = P4[i], p = [BX + (j + 0.5) * cs, BY + (i + 0.5) * cs], ul = i < I && j < J, dl = i > I && j < J;
    if (dl) { const e = RV(k, 14, 0.6); if (e > 0) { ctx.save(); ctx.strokeStyle = C.red; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); const L = Math.hypot(p[0] - rk[0], p[1] - rk[1]), q = [p[0] + (rk[0] - p[0]) * cs * 0.42 / L, p[1] + (rk[1] - p[1]) * cs * 0.42 / L]; ctx.moveTo(...rk); ctx.lineTo(lerp(rk[0], q[0], e), lerp(rk[1], q[1], e)); ctx.stroke(); ctx.restore(); } }
    const la = ul ? A(k, 18) : dl ? A(k, 22) : 0;
    if (la > 0) put('lp-q' + i, ul ? '左上' : '左下', { x: p[0], y: p[1] + 2, size: 24, weight: 900, color: C.ink, a: la, anchor: 'c' });
  });
  const X = 720;
  line('lp-1', `第 3 行的车在第 4 列：这一组的乘积都含这个格子的数`, X, 300, A(k, 3), { size: 36 });
  line('lp-2', `划掉第 3 行、第 4 列：剩下的车彼此之间的逆序不变`, X, 370, A(k, 6), { size: 36 });
  line('lp-3', `和这个车有关的逆序 = 右上方的 + 左下方的`, X, 450, A(k, 14), { size: 36 });
  line('lp-4', `上面有 $3-1$ 个车，左上 $2$ 个 → 右上 $3-1-2$ 个`, X, 520, A(k, 18), { size: 36 });
  line('lp-5', `左边有 $4-1$ 个车 → 左下 $4-1-2$ 个`, X, 590, A(k, 22), { size: 36 });
  line('lp-6', `合计 $3+4-2-2\\cdot 2$：奇偶和 $3+4$ 一样 → 符号 $(-1)^{3+4}$`, X, 660, A(k, 26), { size: 36, w: 900 });
  line('lp-7', `换成第 $i$ 行、第 $j$ 列、别的摆法，每一步都一样：$(-1)^{i+j}$`, X, 740, A(k, 30), { size: 36 });
  line('lp-8', `这一组之和 = 这个数 × $(-1)^{i+j}$ × 小矩阵的莱布尼茨和`, X, 810, A(k, 34), { size: 36 });
  line('lp-9', `$\\Rightarrow$ 沿任意一行（列）展开 $=$ 同一个莱布尼茨和`, X, 880, A(k, 38), { size: 38, w: 900, c: C.orangeD });
  say(k, [[0, '为什么莱布尼茨的总和，等于沿任意一行展开？'], [3, '把所有摆法，按第 3 行的车在哪一列分组。比如在第 4 列：这一组的乘积都含这个格子的数'],
    [6, '划掉这一行、这一列，剩下的车，正好是余子式的一种摆法'], [10, '剩下的车之间，谁在谁右上方，一点没变'],
    [14, '变的只是和这个车有关的逆序：在它右上方的，和在它左下方的'],
    [18, '它上面一共 2 个车；左上方有 2 个，右上方就是 3 减 1 减 2，0 个'], [22, '它左边一共 3 个车，左下方就是 4 减 1 减 2，1 个'],
    [26, '加起来是 3 加 4 减去一些偶数：奇偶只看 3 加 4'], [28, '换成别的行、别的列、别的摆法，每一步都一样：奇偶只看行号加列号'],
    [30, '所以这一组加起来，正好是这个数乘代数余子式的符号，乘小矩阵的莱布尼茨和'],
    [34, '余子式也照这样拆，一直拆到只剩一个数：莱布尼茨和就是它的行列式'],
    [38, '所以沿任何一行展开，都等于同一个总和；按列分组也一样']]);
  frame();
}

/** 5.1.5 范德蒙德：每行 1、t、t² */
const VD = [[1, 1, 1], [1, 2, 4], [1, 3, 9]];
function vander(t, k) {
  bgManga(); BIG();
  head('vd', '— 5.1.5', '', 1);
  const AX = 300, AY = 320;
  const lt = k >= Q(19);
  const rows = lt ? [1, 2, 3].map(i => ['1', `t_${i}`, `t_${i}^2`]) : VD;
  put('vd-V', '$V =$', { x: 120, y: AY + 80, size: 46, color: C.ink, anchor: 'l' });
  dm('vdA', rows, AX, AY, { dx: 104, col: (i, j) => j === 0 ? C.ink2 : j === 1 ? C.cyanD : C.violetD });
  const px0 = 1340, py0 = 700, pa = A(k, 3) * OUT(k, 19, 0.3);
  if (pa > 0) {
    ctx.save(); ctx.globalAlpha = pa; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(px0, py0); ctx.lineTo(px0 + 420, py0); ctx.moveTo(px0, py0); ctx.lineTo(px0, py0 - 330); ctx.stroke();
    ctx.strokeStyle = C.cyanD; ctx.lineWidth = 5; ctx.beginPath();
    for (let s = 0; s <= 4; s += 0.05) { const h = 5 + 30 * s - 7.5 * s * s; const x = px0 + s * 100, y = py0 - h * 9; s ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke(); ctx.restore();
    [1, 2, 3].forEach(s => { const h = 5 + 30 * s - 7.5 * s * s; dotAt([px0 + s * 100, py0 - h * 9], C.gold, 9, pa); put('vd-ts' + s, `$t=${s}$`, { x: px0 + s * 100, y: py0 + 30, size: 28, color: C.ink2, a: pa, anchor: 'c' }); });
    put('vd-h', '高度 $= c_0 + c_1 t + c_2 t^2$', { x: px0 - 40, y: py0 - 380, size: 30, weight: 700, color: C.ink2, a: pa });
  }
  if (!lt) {
    line('vd-l', `$\\det V = 2\\cdot3^2 + 1\\cdot2^2 + 1^2\\cdot3 - 1^2\\cdot2 - 1\\cdot3^2 - 2^2\\cdot3 = ${hc('r', '2')}$`, 140, 600, A(k, 7), { size: 42 });
    boxIn('vd-l', 'r', k, Q(11), Q(11) + 0.3); hlSlot('vd-l', 'r', C.gold, RV(k, 11, 0.4), 0.45);
    line('vd-p', `$(2-1)(3-1)(3-2)$`, 140, 690, A(k, 14), { size: 42 });
    const NS = ['2\\cdot3^2', '2^2\\cdot3', '1\\cdot2\\cdot3', '1\\cdot2^2', '1\\cdot3^2', '1\\cdot2\\cdot3', '1^2\\cdot3', '1^2\\cdot2'], NG = [1, -1, -1, 1, -1, 1, 1, -1];
    line('vd-p2', `$= ${NS.map((x, n) => `${n === 0 ? '' : NG[n] > 0 ? '+' : '-'}${hc('q' + n, x)}`).join(' ')} = ${hc('r', '2')}$`, 140, 780, A(k, 15.5), { size: 38 });
    strikeSlot('vd-p2', 'q2', RV(k, 17, 0.4)); strikeSlot('vd-p2', 'q5', RV(k, 17, 0.4));
    hlSlot('vd-p2', 'r', C.gold, RV(k, 17, 0.4), 0.45);
    cue('vd-eq', 'ding', k >= Q(17) && k < Q(17) + 0.3);
  } else {
    const LS = ['t_2t_3^2', 't_1t_2^2', 't_1^2t_3', 't_1^2t_2', 't_1t_3^2', 't_2^2t_3'];
    line('vd-L', `$\\det V = ${LS.map((s, n) => `${n === 0 ? '' : n < 3 ? '+' : '-'}${hc('l' + n, s)}`).join(' ')}$`, 640, 320, A(k, 19.5), { size: 38 });
    line('vd-R0', `$(t_2-t_1)(t_3-t_1)(t_3-t_2)$`, 640, 430, A(k, 23), { size: 38 });
    const RS = [['t_2t_3^2', 1, 0], ['t_2^2t_3', -1, 5], ['t_1t_2t_3', -1, -1], ['t_1t_2^2', 1, 1], ['t_1t_3^2', -1, 4], ['t_1t_2t_3', 1, -1], ['t_1^2t_3', 1, 2], ['t_1^2t_2', -1, 3]];
    line('vd-R', `$= ${RS.map(([s, g], n) => `${n === 0 ? '' : g > 0 ? '+' : '-'}${hc('r' + n, s)}`).join(' ')}$`, 640, 520, A(k, 25), { size: 34 });
    strikeSlot('vd-R', 'r2', RV(k, 27, 0.4)); strikeSlot('vd-R', 'r5', RV(k, 27, 0.4));
    cue('vd-cx', 'tick', k >= Q(27) && k < Q(27) + 0.3);
    let o = 0;
    RS.forEach(([, g, m], n) => { if (m < 0) return; const k0 = 28.5 + 0.5 * o++; const a = RV(k, k0, 0.4); hlSlot('vd-R', 'r' + n, g > 0 ? PL : MI, a, 0.3); hlSlot('vd-L', 'l' + m, g > 0 ? PL : MI, a, 0.3); cue('vd-m' + n, 'tick', k >= Q(k0) && k < Q(k0) + 0.3); });
    line('vd-c', `$\\det V = (t_2-t_1)(t_3-t_1)(t_3-t_2)$：两两之差相乘`, 640, 650, A(k, 31.5), { size: 40, w: 900 });
    term('vd-t', '范德蒙德行列式', 'Vandermonde determinant', 640, 760, A(k, 31.5), 'l', 38);
  }
  say(k, [[0, '有一种行列式特别常见：每一行是 1、t、t 的平方'], [3, '比如扔一个球，在第 1、2、3 秒量高度，想求出它的抛物线，就会碰到它'],
    [7, '先用对角线画法算一下'], [11, '等于 2'], [14, '再把 t 两两相减、乘起来：2 减 1，3 减 1，3 减 2'], [15.5, '乘开，先不算出来'], [17, '中间两项抵消，剩下六项和上面一项一项对上：也是 2'],
    [19, '每一步只用到乘法和加减，换成别的三个数也一样，所以直接写成 t₁、t₂、t₃'], [19.5, '左边按对角线画法，六项'], [23, '右边把三个括号乘开'], [25, '一共八项'], [27, '中间这两项正好抵消'],
    [28.5, '剩下六项，和左边一项一项对上'], [31.5, '这叫范德蒙德行列式 Vandermonde：等于所有两两之差相乘']]);
  frame();
}

/** 5.1.6 分块：[[A, B], [0, D]] 的行列式 = det A · det D（放车证明） */
const MB = [[2, 1, 5, 7], [1, 3, 6, 8], [0, 0, 4, 1], [0, 0, 2, 3]];
function block(t, k) {
  bgManga(); BIG();
  head('bk', '— 5.1.6', '', 1);
  const BX = 160, BY = 260, cs = 100;
  const ROOK = 14;
  const combos = [[[0, 1], [2, 3]], [[0, 1], [3, 2]], [[1, 0], [2, 3]], [[1, 0], [3, 2]]];
  const ci = k >= Q(31) ? Math.min(3, Math.floor((k - Q(31)) / (2 * B))) : -1;
  let perm = null;
  if (k >= Q(17) && k < Q(21)) perm = [1, 2, 0, 3];
  else if (k >= Q(21) && k < Q(31)) perm = [0, 1, 2, 3];
  else if (ci >= 0) perm = combos[ci].flat();
  cue('bk-c' + ci, 'tap', ci >= 0);
  board('bkB', MB, BX, BY, cs, perm, { size: 46, dim: perm != null, rc: i => perm && perm[i] < 2 && i >= 2 ? C.red : C.gold });
  const cut = RV(k, 0.5, 0.8);
  if (cut > 0) { ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(BX + 2 * cs, BY - 10); ctx.lineTo(BX + 2 * cs, BY - 10 + (4 * cs + 20) * cut); ctx.moveTo(BX - 10, BY + 2 * cs); ctx.lineTo(BX - 10 + (4 * cs + 20) * cut, BY + 2 * cs); ctx.stroke(); ctx.restore(); }
  const za = RV(k, 2.5, 0.5); if (za > 0) hl(BX + 6, BY + 2 * cs + 6, BX + 2 * cs - 6, BY + 4 * cs - 6, C.cyan, za, 0.25);
  const la = RV(k, 5, 0.5) * OUT(k, ROOK, 0.3), lb = RV(k, 8, 0.5) * OUT(k, ROOK, 0.3);
  if (la > 0) hl(BX + 6, BY + 6, BX + 2 * cs - 6, BY + 2 * cs - 6, C.gold, la, 0.3);
  if (lb > 0) hl(BX + 2 * cs + 6, BY + 2 * cs + 6, BX + 4 * cs - 6, BY + 4 * cs - 6, C.violet, lb, 0.3);
  [['A', -0.25, 1, C.goldD, 5], ['B', -0.25, 3, C.ink2, 2.5], ['0', 4.25, 1, C.cyanD, 2.5], ['D', 4.25, 3, C.violetD, 8]].forEach(([s, r, c, cc, k0], n) => put('bk-n' + n, '$' + s + '$', { x: BX + c * cs, y: BY + r * cs, size: 38, color: cc, a: A(k, k0), anchor: 'c' }));
  if (k >= Q(17) && k < Q(21)) { const p = [BX + 0.5 * cs, BY + 2.5 * cs]; put('bk-z', '$\\times 0$', { x: p[0] + 64, y: p[1] - 34, size: 32, color: C.redD, a: A(k, 17.5), anchor: 'c', extra: LB }); cue('bk-zz', 'buzz', k >= Q(17.5) && k < Q(17.5) + 0.3); }
  const X = 680;
  term('bk-t', '分块矩阵', 'block matrix', 1450, 300, A(k, 0.5), 'l', 36);
  line('bk-a', `$\\det A = \\begin{vmatrix} 2 & 1 \\\\ 1 & 3 \\end{vmatrix} = ${hc('a', '5')}$`, X, 330, A(k, 5), { size: 40 });
  line('bk-d', `$\\det D = \\begin{vmatrix} 4 & 1 \\\\ 2 & 3 \\end{vmatrix} = ${hc('d', '10')}$`, X, 450, A(k, 8), { size: 40 });
  line('bk-m', `整个 $\\det = ${hc('a', '5')} \\times ${hc('d', '10')} = 50$`, X, 570, A(k, 11), { size: 44, w: 900 });
  land(k, 'bk-m', 'a', sl('bk-a', 'a'), '5', 11.5, { d: 1.2, size: 40 }); land(k, 'bk-m', 'd', sl('bk-d', 'd'), '10', 11.5, { d: 1.2, size: 40, silent: true });
  line('bk-r1', `下面两行的车只能在右边，上面两行只能在左边`, X, 680, A(k, 21) * OUT(k, 31, 0.3), { size: 38 });
  line('bk-r2', `上面的车都在下面的车左上方：之间没有逆序`, X, 750, A(k, 25) * OUT(k, 31, 0.3), { size: 38 });
  line('bk-r3', `符号 = 上面那组的符号 × 下面那组的符号`, X, 820, A(k, 28) * OUT(k, 31, 0.3), { size: 38, w: 900 });
  if (k >= Q(25) && k < Q(31)) [[0, 2], [1, 3]].forEach(([i, j]) => { const p = [BX + (i + 0.5) * cs, BY + (i + 0.5) * cs], q = [BX + (j + 0.5) * cs, BY + (j + 0.5) * cs]; dashed(p, q, C.orangeD, 3, A(k, 25)); });
  line('bk-s', `$6\\cdot12 - 6\\cdot2 - 1\\cdot12 + 1\\cdot2 = (6 - 1)(12 - 2)$`, X, 670, A(k, 31), { size: 38 });
  line('bk-s2', `$= \\det A \\cdot \\det D$`, X + 330, 750, A(k, 35), { size: 42, w: 900, c: C.orangeD });
  line('bk-f', `左下是 0：$\\det\\begin{bmatrix} A & B \\\\ 0 & D \\end{bmatrix} = \\det A \\cdot \\det D$`, X, 845, A(k, 38), { size: 38, w: 900 });
  say(k, [[0, '最后：把一个四阶矩阵切成四块，叫分块矩阵 block matrix'], [2.5, '左下角这一块全是 0'],
    [5, '左上块，就是开头那两根箭头：行列式 5'], [8, '右下块：4 乘 3 减 1 乘 2，等于 10'],
    [11, '整个四阶行列式，正好是 5 乘 10，等于 50'], [ROOK, '右上那块是什么都不影响。为什么？还是放车'],
    [17, '下面两行的车，要是放在左边，就乘到 0：这一项是 0'], [21, '所以下面的车只能放右边，上面的车只能放左边'],
    [25, '上面的车都在下面的车的左上方：它们之间不用连线'], [28, '所以符号 = 上面那组的符号，乘下面那组的符号'],
    [31, '上面 2 种摆法，下面 2 种，一共 4 项'], [35, '加起来正好是 det A 乘 det D'], [38, '左下角是 0 的分块矩阵：行列式 = 对角两块的行列式相乘']]);
  frame();
}

const EP_SCENES = { hook, title, area, def2, pat3, sarrus, cof, cofP, tri: triS, leib, leibP, vander, block };
const EP_CONT = new Set(['def2']);
const EP_FADE = new Set(['hook>title', 'title>area']);
const EP_NOPANEL = new Set(['hook', 'title', 'area', 'def2']);
const EP_KPOF = { area: 1, def2: 1, pat3: 1, sarrus: 1, cof: 2, cofP: 2, tri: 3, leib: 4, leibP: 4, vander: 5, block: 6 };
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
    if (!used.has(key) || key === 'sub') continue;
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
