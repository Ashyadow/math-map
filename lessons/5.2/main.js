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
const PL = C.mid, MI = '#9AA6C4', NEU = '#9FB0D8';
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
  if (res != null) hlSlot(key, 'r', C.gold, RV(k, Tr, 0.4), 0.45); cue(key + '-r', 'ding', res != null && k >= Q(Tr) && k < Q(Tr) + 0.3);
  if (k < Q(T0) - 3) return;
  line(key, `$${hc('e', '=\\;')}${hc('R', as.map((a, j) => `${hc('s' + j, sg[j] ? `\\;${sg[j]}\\;` : '')}${hc('a' + j, a)}${hc('d' + j, '\\cdot')}${hc('v' + j, vs[j])}`).join(''))}${res == null ? '' : hc('z', '\\;=\\;') + hc('r', res)}$`, x, y, 1, { size });
  as.forEach((a, j) => {
    const T = T0 + j * dT; ['s', 'd'].forEach(c => boxIn(key, c + j, k, Q(T) - 0.6, Q(T))); if (!j) boxIn(key, 'e', k, Q(T) - 0.8, Q(T));
    land(k, key, 'a' + j, sl(src, 'a' + j), String(a), T, { d: 2, size });
    land(k, key, 'v' + j, sl(src, 'M' + j), String(vs[j]), T, { d: 2, size, silent: true });
  });
  ['z', 'r'].forEach(c => boxIn(key, c, k, Q(Tr), Q(Tr) + 0.3));
}
const vm2 = (p, v) => `\\begin{vmatrix} ${hc(p + '0', v[0][0])} & ${hc(p + '1', v[0][1])} \\\\ ${hc(p + '2', v[1][0])} & ${hc(p + '3', v[1][1])} \\end{vmatrix}`;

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
const AL = [0, 1, 2].map(i => [0, 1, 2].map(j => `a_{${i + 1}${j + 1}}`));
const SIX = [[[0, 0], [1, 1], [2, 2], 1], [[0, 0], [1, 2], [2, 1], -1], [[0, 1], [1, 0], [2, 2], -1], [[0, 1], [1, 2], [2, 0], 1], [[0, 2], [1, 0], [2, 1], 1], [[0, 2], [1, 1], [2, 0], -1]];
const sixTex = (pre) => SIX.map(([p, q, r, s], n) => `${n === 0 ? '' : s > 0 ? '+' : '-'}${hc(pre + n, `${AL[p[0]][p[1]]}${AL[q[0]][q[1]]}${AL[r[0]][r[1]]}`)}`).join(' ');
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
// ════════════════════════════════════════════════════════════════
// 5.2 行列式的性质 —— 主线还是 5.1 的 A = [[2,1,1],[1,3,0],[0,1,4]]，det A = 21
const EPNO = '5.2';
const KPN = { 1: ['行变换对行列式的影响', 'Row Operations & Determinants'], 2: ['A 可逆 ⟺ det A ≠ 0', 'Invertibility & det A ≠ 0'],
  3: ['det Aᵀ = det A', 'Determinant of the Transpose'], 4: ['det(AB) = det A · det B', 'Multiplicative Property'],
  5: ['det(A⁻¹) = 1 / det A', 'Determinant of the Inverse'], 6: ['det(A+B) ≠ det A + det B', 'No Additive Property'], 7: ['柯西-比内公式', 'Cauchy–Binet Formula'] };
const A3 = [[2, 1, 1], [1, 3, 0], [0, 1, 4]];
const det2 = m => m[0][0] * m[1][1] - m[0][1] * m[1][0];
const minorOf = (m, i, j) => m.filter((_, r) => r !== i).map(r => r.filter((_, c) => c !== j));
const det3 = m => m[0].reduce((s, v, j) => s + (j % 2 ? -1 : 1) * v * det2(minorOf(m, 0, j)), 0);
function phase(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
const stepSubs = (s, SUBS) => SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });
// 行列式竖线（矩阵格子画在 MG 的列上）
const MGD = { x: [300, 420, 540], bar: 0, l: 236, r: 604 };
function dbars(x0, x1, y0, y1, a = 1) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y1); ctx.moveTo(x1, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.restore();
  reg({ kind: 'seg', x0, y0, x1: x0, y1, w: 6 }); reg({ kind: 'seg', x0: x1, y0, x1, y1, w: 6 });
}
const DY = [450, 540, 630];
function drawDet(cur, op, kk, fast, ys = DY, pre = 'mx', o = {}) {
  cur.forEach((r, i) => r.forEach((v, j) => {
    const tt = op ? tapOf(op, j, fast) * B : 0, changed = op && op.t !== 'swap' && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`${pre}${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v), y: ys[i], size: 50, color: changed ? C.orangeD : (o.col ? o.col(i, j) : C.ink), anchor: 'c', k: pk, o: [MXX(j, v), ys[i]] });
  }));
  dbars(MG.l, MG.r, ys[0] - 50, ys.at(-1) + 50);
}
const applyOp = (S, op) => { const c = S.map(r => r.slice());
  if (op.t === 'swap') [c[op.a], c[op.b]] = [c[op.b], c[op.a]];
  else if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  return c; };
const chainOps = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp(s.at(-1), op)), s), [S0.map(r => r.slice())]);
/** 交换两行：沿弧线互换（kk 是本步内的慢单位） */
function swapRows(pre, kk, st, op, ys) {
  const u = ease.inOutCubic(seg(kk, 2 * B, 4 * B));
  cue(pre + 'sw', 'whoosh', kk >= 2 * B && kk < 2 * B + 0.3);
  st.forEach((r, i) => r.forEach((v, j) => {
    let y = ys[i], dx = 0;
    if (i === op.a) { y = lerp(ys[op.a], ys[op.b], u); dx = 60 * Math.sin(Math.PI * u); }
    if (i === op.b) { y = lerp(ys[op.b], ys[op.a], u); dx = -60 * Math.sin(Math.PI * u); }
    put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v) + dx, y, size: 50, color: i === op.a || i === op.b ? C.orangeD : C.ink, anchor: 'c' });
  }));
  const hk = ease.outCubic(seg(kk, 0, 0.4 * B)) * (1 - seg(kk, 5 * B, 5.5 * B));
  [op.a, op.b].forEach(i => hl(MG.x[0] - 48, ys[i] - 34, MG.x.at(-1) + 40, ys[i] + 34, C.cyan, hk * (u > 0 && u < 1 ? 0 : 1), 0.28));
  dbars(MG.l, MG.r, ys[0] - 50, ys.at(-1) + 50);
  return u >= 1 ? applyOp(st, op) : st;
}

// ════════════════════════════════════════════════════════════════
/** Hook：棋盘一阶一阶变大，项数爆炸 */
function hook(t, k) {
  bgManga();
  const MV = 9, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const cx = lerp(960, 1340, mv);
  const n = Math.min(10, 2 + Math.floor(Math.max(0, k - 0.3) / (Q(7) / 8)));
  const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800][n];
  const S = 520, cs = S / n, x0 = cx - S / 2, y0 = 200;
  const perm = [...Array(n).keys()].map(i => (i * 3 + Math.floor(t * 4)) % n);
  // 一个 n×n 棋盘，车每拍换一种摆法
  ctx.save(); ctx.globalAlpha = ease.outCubic(seg(k, 0, 0.3));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { ctx.fillStyle = (i + j) % 2 ? '#DCE3F5' : '#F8FAFF'; ctx.fillRect(x0 + j * cs, y0 + i * cs, cs, cs); }
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.strokeRect(x0, y0, S, S);
  const pp = [...Array(n).keys()].map(i => { const h = hsh(i * 7 + Math.floor(t * 3) * 13); return h; });
  const order = [...Array(n).keys()].sort((a, b) => pp[a] - pp[b]);
  order.forEach((j, i) => { ctx.fillStyle = C.gold; ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x0 + (j + 0.5) * cs, y0 + (i + 0.5) * cs, cs * 0.36, 0, 6.283); ctx.fill(); ctx.stroke(); });
  ctx.restore();
  reg({ kind: 'rect', x: x0, y: y0, w: S, h: S, inset: 3, outset: 3 });
  put('hk-n', `${n} 阶`, { x: cx, y: y0 + S + 50, size: 40, weight: 900, color: C.ink2, anchor: 'c' });
  put('hk-c', `${fact.toLocaleString('en-US')} 项`, { x: cx, y: y0 + S + 120, size: 64, weight: 900, color: n >= 8 ? C.redD : C.ink, anchor: 'c' });
  cue('hk-t' + n, 'tap', n > 2);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '十阶行列式：三百多万项', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `有没有<span class="hk-key" style="color:${C.orangeD}">捷径</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [qx, qy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const xa = qx - w / 2 - 6, xb = xa + (w + 12) * ul, y = qy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(xa, y); ctx.lineTo(xb, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '莱布尼茨公式：每一种摆车的方法，算一项'], [3.5, '阶数一大，摆法多得吓人'], [7, '十阶：三百六十多万项'],
    [MV, '一项一项乘，电脑都嫌慢。有没有捷径？']]);
  frame();
}
function title(t, k, s) { titleCard(t, k, s, '5.2 行列式的性质', 'Properties of Determinants', '5.2，行列式的性质', 'title'); }

/** 5.2.1 倍乘：某一行 ×c，沿这一行展开，每项 ×c */
function rowS(t, k, s) {
  bgManga(); BIG(); MG = MGD;
  head('rs', '— 5.2.1', '', 1);
  const SC = 9, kk = k - Q(SC), op = { t: 'scale', r: 1, num: 2, den: 1 };
  const cur = kk >= 0 ? scaleAnim('rs-sc', kk, A3, op, DY, false) : A3;
  drawDet(cur, kk >= 0 ? op : null, kk, false, DY, 'mx', { col: (i) => i === 1 ? C.cyanD : C.ink });
  put('rs-d', '$\\det$', { x: 120, y: DY[1], size: 46, color: C.ink, anchor: 'l' });
  // 沿第二行展开
  const two = kk >= 0 ? [0, 1, 2].map(j => kk >= SCS(false).tap(j) * B) : [false, false, false];
  const co = j => (two[j] ? 2 : 1) * A3[1][j];
  const mins = [0, 1, 2].map(j => minorOf(A3, 1, j));
  const ex = `$= ${[0, 1, 2].map(j => `${['-', '+', '-'][j]} ${hc('a' + j, `\\textcolor{${two[j] ? C.orangeD : C.cyanD}}{${co(j)}}`)} ${hc('M' + j, vm2('m' + j, mins[j]))}`).join(' ')}$`;
  line('rs-e', ex, 700, 450, A(k, 1.5), { size: 42 });
  const ma = RV(k, 4, 0.5) * OUT(k, SC, 0.3);
  [0, 1, 2].forEach(j => hlSlot('rs-e', 'M' + j, C.gold, ma, 0.35, 2));
  put('rs-n', '这三块都不含第二行', { x: 980, y: 560, size: 34, weight: 700, color: C.goldD, a: ma, anchor: 'c' });
  const or = v => `\\textcolor{${C.orangeD}}{${v}}`, cy = v => `\\textcolor{${C.cyanD}}{${v}}`, dt_ = '\\cdot';
  const V0 = { a0: or(2), a1: or(6), a2: or(0), v0: '3', v1: '8', v2: '1', d0: dt_, d1: dt_, d2: dt_, s0: '\\;-\\;', s1: '\\;+\\;', s2: '\\;-\\;' };
  evalRow(k, 'rsc0', 'rs-e', SC + 8.6, 1.2, ['-', '+', '-'], [or(2), or(6), or(0)], [3, 8, 1], null, 700, 560, 42);
  const all = ['s0', 'b0', 'd0', 'v0', 's1', 'b1', 'd1', 'v1', 's2', 'b2', 'd2', 'v2'];
  mvChain(k, 'rsc', [{ skip: true, tok: V0, f: h => `${h.s0}${h.a0}${h.d0}${h.v0}${h.s1}${h.a1}${h.d1}${h.v1}${h.s2}${h.a2}${h.d2}${h.v2}` },
    { T: SC + 16.5, tok: { c: or(2), b0: cy(1), b1: cy(3), b2: cy(0), v0: '3', v1: '8', v2: '1', d0: dt_, d1: dt_, d2: dt_, s0: '\\;-\\;', s1: '\\;+\\;', s2: '\\;-\\;' },
      f: h => `${h.c}\\times(${h.s0}${h.b0}${h.d0}${h.v0}${h.s1}${h.b1}${h.d1}${h.v1}${h.s2}${h.b2}${h.d2}${h.v2})`, from: { c: ['a0', 'a1'], b0: 'a0', b1: 'a1', b2: 'a2' } },
    { T: SC + 21.6, tok: { c: or(2), v: '21' }, f: h => `${h.c}\\times ${h.v}`, from: { v: all }, ops: [0] }], { x: 700, y0: 560, dy: 90, size: 42 });
  line('rs-r', `$= ${hc('r', '42')}$`, 888, 740, A(k, SC + 23), { size: 42 });
  hlSlot('rs-r', 'r', C.gold, RV(k, SC + 23.4, 0.4), 0.45);
  line('rs-c', `某一行 $\\times c$ $\\Rightarrow$ 行列式 $\\times c$`, 700, 840, A(k, SC + 25), { size: 44, w: 900, c: C.orangeD });
  say(k, [[0, '先看三种行变换，各自让行列式怎么变'], [1.5, '沿第二行展开 A'], [4, '注意这三个小行列式：都不含第二行的数'],
    [SC, '现在把第二行乘 2'], [SC + 4, '展开式里，只有前面那三个数跟着翻倍'], [SC + 8, '三个小行列式没变，还是 3、8、1'], [SC + 13.1, '前面三个数，都提出一个 2'], [SC + 18.2, '括号里正好是原来的 21'], [SC + 23, '所以是 42'],
    [SC + 25, '某一行乘 c，行列式就乘 c。任意阶都一样：沿那一行展开就行']]);
  frame(); MG = MG3;
}

/** 5.2.1 交换：相邻两行交换，只有这两个车之间的关系翻转 → 每一项变号 */
function rowW(t, k) {
  bgManga(); BIG();
  head('rw', '— 5.2.1', '', 1);
  const BX = 200, BY = 300, cs = 120;
  const P = [1, 2, 0];   // (2,3,1)：两个逆序
  const SW = 5, u = ease.inOutCubic(seg(k, Q(SW), Q(SW) + 1.2));
  const sw = u >= 1;
  const perm = sw ? [P[1], P[0], P[2]] : P, rows = sw ? [A3[1], A3[0], A3[2]] : A3;
  // 换行时：第 1、2 行一起滑动
  if (u > 0 && u < 1) {
    board('rwB', [[null, null, null], [null, null, null], [null, null, null]], BX, BY, cs, null);
    [0, 1, 2].forEach(i => {
      const yy = i === 0 ? lerp(0, 1, u) : i === 1 ? lerp(1, 0, u) : i;
      A3[i].forEach((v, j) => { const x = BX + (j + 0.5) * cs, y = BY + (yy + 0.5) * cs; if (P[i] === j) { ctx.save(); ctx.fillStyle = C.gold; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, cs * 0.4, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); } put(`rwm${i}_${j}`, '$' + v + '$', { x, y, size: 56, color: C.ink, a: P[i] === j ? 1 : 0.35, anchor: 'c' }); });
    });
    cue('rw-sw', 'whoosh', k < Q(SW) + 0.3);
  } else {
    [0, 1, 2].forEach(i => [0, 1, 2].forEach(j => hide(`rwm${i}_${j}`)));
    board('rwB', rows, BX, BY, cs, perm, { dim: true, invA: RV(k, 1.5, 0.5), size: 56 });
  }
  // 那一对：第 1、2 行的两个车
  const pa = RV(k, 7, 0.5) * OUT(k, 15, 0.3);
  if (pa > 0) { hl(BX - 14, BY + 6, BX + 3 * cs + 14, BY + 2 * cs - 6, C.orange, pa, 0.16); }
  const R = 760;
  line('rw-1', `交换前：逆序 $${hc('a', '2')}$ 对`, R, 310, A(k, 1.5), { size: 38 });
  line('rw-2', `交换后：逆序 $${hc('b', '1')}$ 对`, R, 400, A(k, SW + 1.5), { size: 38 });
  line('rw-3', `被换的两个车：上下颠倒，是不是“右上方”正好翻转`, R, 490, A(k, 7), { size: 38 });
  line('rw-4', `和别的车：谁在谁上面、谁在谁右边，都没变`, R, 580, A(k, 10), { size: 38 });
  line('rw-5', `逆序个数 $\\pm 1$ → 每一项变号 → $\\det$ 变号`, R, 670, A(k, 13), { size: 38, w: 900, c: C.orangeD });
  line('rw-6', `隔开的两行：换第 1、3 行 = 相邻换 3 次（奇数次）→ 还是变号`, R, 760, A(k, 16.5), { size: 35 });
  line('rw-7', `两行相同：换一下 $\\det$ 不变，又要变号 → $\\det = -\\det$ → $\\det = 0$`, R, 850, A(k, 20.5), { size: 35, w: 900 });
  say(k, [[0, '交换两行呢？回到放车的棋盘'], [1.5, '这种摆法有两对逆序'], [SW, '交换第一、二行：车跟着行一起走'], [SW + 1.5, '现在只剩一对'],
    [7, '被换的这两个车，上下颠倒了：原来是右上方，现在不是了，反过来也一样'], [10, '和其他车的关系呢？上下、左右都没变'],
    [13, '所以逆序个数正好多一个或少一个：每一项都变号，行列式变号'],
    [16.5, '隔着的两行，可以用奇数次相邻交换完成，所以也变号'],
    [20.5, '顺带一个结论：两行一模一样，交换以后行列式既不变又变号，只能是 0']]);
  frame();
}

/** 5.2.1 倍加：第三行 + c × 第一行，沿第三行展开，多出来那块是“两行相同” = 0 */
function rowR(t, k) {
  bgManga(); BIG();
  head('rr', '— 5.2.1', '', 1);
  const X = 140, c1 = v => `\\textcolor{${C.cyanD}}{${v}}`, c3 = v => `\\textcolor{${C.goldD}}{${v}}`;
  put('rr-op', `第三行 $+\\,2\\,\\times$ 第一行：`, { x: X, y: 290, size: 42, weight: 900, color: C.ink2 });
  const R3 = [0, 1, 4], R1 = [2, 1, 1];
  line('rr-m', `$\\begin{vmatrix} ${R1.map(c1).join(' & ')} \\\\ 1 & 3 & 0 \\\\ ${[0, 1, 2].map(j => hc('r3', `${c3(R3[j])} + 2\\cdot ${c1(R1[j])}`)).join(' & ')} \\end{vmatrix}$`, X, 450, A(k, 0.5), { size: 44 });
  hlSlot('rr-m', 'r3', C.gold, RV(k, 2, 0.5) * OUT(k, 7, 0.3), 0.3);
  const J = [0, 1, 2], tk = (p, g) => Object.fromEntries(J.map(j => [p + j, g(j)]));
  mvChain(k, 'rrc', [
    { T: 3, pre: '\\text{沿第三行展开}=\\;', tok: { ...tk('p', j => c3(R3[j])), ...tk('t', () => '2'), ...tk('q', j => c1(R1[j])), ...tk('C', j => `C_{3${j + 1}}`) }, f: h => J.map(j => `(${h['p' + j]} + ${h['t' + j]}\\cdot ${h['q' + j]})${h['C' + j]}`).join(' + ') },
    { T: 9.6, tok: { ...tk('P', j => `${c3(R3[j])}C_{3${j + 1}}`), t: '2', ...tk('Z', j => `${c1(R1[j])}C_{3${j + 1}}`) }, f: h => `${hc('pp', `(${h.P0} + ${h.P1} + ${h.P2})`)} + ${h.t}\\,${hc('qq', `(${h.Z0} + ${h.Z1} + ${h.Z2})`)}`,
      from: { ...tk('P', j => ['p' + j, 'C' + j]), t: ['t0', 't1', 't2'], ...tk('Z', j => ['q' + j, 'C' + j]) }, ops: [2, 5, -1, -1, -1] }], { x: X, y0: 610, dy: 90, size: 42 });
  hlSlot('rrc1', 'pp', C.cyan, RV(k, 10.8, 0.5), 0.3); hlSlot('rrc1', 'qq', C.gold, RV(k, 13.4, 0.5), 0.4);
  line('rr-p', `$= \\det A$`, X, 790, A(k, 10.8), { size: 44, c: C.orangeD });
  line('rr-q', `$\\begin{vmatrix} ${R1.map(c1).join(' & ')} \\\\ 1 & 3 & 0 \\\\ ${R1.map(v => hc('r3q', c1(v))).join(' & ')} \\end{vmatrix} = 0$`, 1180, 450, A(k, 13.4), { size: 44 });
  hlSlot('rr-q', 'r3q', C.gold, RV(k, 15, 0.5), 0.4);
  put('rr-qn', '两行相同', { x: 1490, y: 500, size: 38, weight: 900, color: C.goldD, a: A(k, 15) });
  line('rr-c', `倍加：$\\det$ 不变`, X + 640, 790, A(k, 18.4), { size: 48, w: 900, c: C.orangeD });
  say(k, [[0, '最后是倍加：第三行加上 2 倍的第一行'], [3, '沿第三行展开：C 是划掉那一行那一列剩下的小行列式，带上正负号'], [6.2, '每个数拆成两部分，整个和也拆成两块'],
    [10.8, '第一块就是原来的 det A'], [13.4, '第二块：相当于把第三行换成第一行再展开'], [15, '这个行列式两行相同，刚证过，是 0'],
    [18.4, '换成别的倍数、别的两行，每一步都一样：倍加不改变行列式']]);
  frame();
}

/** 5.2.1 应用：A 化成三角形，一路记下行列式乘了什么 */
const ROPS = [{ t: 'swap', a: 0, b: 1 }, { t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'swap', a: 1, b: 2 }, { t: 'add', src: 1, tgt: 2, m: 5 }];
const RST = chainOps(A3, ROPS);
const FAC = ['(-1)', '1', '(-1)', '1'];
function reduce(t, k, s) {
  bgManga(); BIG(); MG = MGD;
  head('rd', '— 5.2.1', '', 1);
  const P = phase(k, s);
  put('rd-d', '$\\det$', { x: 120, y: DY[1], size: 46, color: C.ink, anchor: 'l' });
  const done = P.intro ? 0 : P.tail ? 4 : P.j;
  // 右边：一路记账
  const fT = j => ROPS[j].t === 'swap' ? 4 : 13;
  const tally = FAC.slice(0, P.tail ? 4 : P.intro ? 0 : (P.kk >= fT(done) * B ? done + 1 : done));
  line('rd-t', `$\\det A = ${tally.map(f => f + '\\cdot').join('')} \\det U$`, 760, 450, A(k, 1.5), { size: 42 });
  if (P.intro) {
    drawDet(A3, null, 0, false);
    const zh = RV(k, 3, 0.5); hl(MG.x[0] - 40, DY[0] - 34, MG.x[0] + 40, DY[0] + 34, C.gold, zh, 0.4);
    say(k, [[0, '有了这三条，就能用行变换算行列式'], [1.5, '每做一步，记下行列式乘了几'], [3, '先把左上角换成 1，算起来方便']]);
    frame(); MG = MG3; return;
  }
  if (P.tail) {
    drawDet(RST[4], null, 0, false, DY, 'mx', { col: (i, j) => i === j ? C.orangeD : C.ink });
    const ta = P.kk, ap = b => ease.outCubic(seg(ta, b * B, b * B + 0.4));
    line('rd-u', `$\\det U = 1 \\cdot 1 \\cdot 21 = 21$`, 760, 560, ap(0), { size: 42 });
    line('rd-r', `$\\det A = (-1)\\cdot 1\\cdot(-1)\\cdot 1\\cdot 21 = ${hc('r', '21')}$`, 760, 670, ap(8), { size: 42 });
    hlSlot('rd-r', 'r', C.gold, ap(10), 0.45);
    cue('rd-ok', 'ding', ta > 10 * B && ta < 10 * B + 0.3);
    line('rd-s', `和一项一项乘出来的一样`, 760, 790, ap(16), { size: 38, w: 900, c: C.orangeD });
    const T0 = (s.introB + s.stepBs.reduce((a, b) => a + b, 0)) * B;
    say(k, [[T0, '三角形了：对角线一乘，21'], [T0 + 8 * B, '再乘上一路记下的数：负负得正，还是 21'], [T0 + 16 * B, '和一项一项乘出来的一样，但十阶也只要几百次乘法']], true);
    frame(); MG = MG3; return;
  }
  const op = ROPS[P.j], st = RST[P.j], fast = false;
  if (op.t === 'swap') swapRows('rd' + P.j, P.kk, st, op, DY);
  else { const cur = rowOp('rd' + P.j + '-', P.kk, st, op, DY, fast); drawDet(cur, op, P.kk, fast); }
  const f0 = fT(P.j), fk = ease.outBack(seg(P.kk, f0 * B, f0 * B + 0.4));
  if (fk > 0.001) { put('rd-f' + P.j, `$\\times ${FAC[P.j]}$`, { x: 680, y: DY[op.t === 'swap' ? op.b : op.tgt], size: 40, color: op.t === 'swap' ? C.orangeD : C.orangeD, anchor: 'l', k: Math.max(0.01, fk), o: [700, DY[1]], a: 1 - seg(P.kk, (f0 + 2.5) * B, (f0 + 3) * B) }); cue('rd-fc' + P.j, 'pop', P.kk < f0 * B + 0.3); }
  say(k, stepSubs(s, [[[0, '交换第一、二行：行列式变号，记一个负一']], [[0, '第二行减去两倍的第一行'], [13, '倍加：乘 1，不变']],
    [[0, '再交换第二、三行：又一个负一']], [[0, '第三行加上五倍的第二行'], [13, '还是不变']]]), true);
  frame(); MG = MG3;
}

/** 5.2.2 可逆 ⟺ det ≠ 0 */
const AS = [[2, 1, 1], [1, 3, 0], [3, 4, 1]];   // 第三行 = 第一行 + 第二行
function invt(t, k) {
  bgManga(); BIG();
  head('iv', '— 5.2.2', '', 1);
  const X = 140;
  line('iv-1', `化成阶梯形 $U$：每一步只让 $\\det$ 乘上 $-1$、$c\\,(\\neq 0)$ 或 $1$`, X, 300, A(k, 0.5), { size: 38 });
  line('iv-2', `$\\det A = (\\text{不是 0 的数}) \\times \\det U$`, X + 60, 380, A(k, 3.5), { size: 40 });
  line('iv-3', `$U$ 是三角形：$\\det U =$ 对角线乘积`, X, 470, A(k, 6), { size: 38 });
  line('iv-4', `$A$ 可逆 $\\iff$ 每列都有主元 $\\iff$ $U$ 的对角线没有 0`, X, 560, A(k, 8.5), { size: 38 });
  line('iv-5', `$\\iff \\det U \\neq 0 \\iff \\det A \\neq 0$`, X + 60, 640, A(k, 12), { size: 44, w: 900, c: C.orangeD });
  // 例子
  const ea = A(k, 15);
  if (ea > 0) {
    MG = { x: [900, 1000, 1100], bar: 0, l: 846, r: 1154 };
    const ys = [740, 810, 880].map(y => y - 20);
    const zr = k >= Q(18);
    const rows = zr ? [AS[0], AS[1], [0, 0, 0]] : AS;
    rows.forEach((r, i) => r.forEach((v, j) => put(`ivm${i}_${j}`, '$' + v + '$', { x: MG.x[j], y: ys[i], size: 40, color: i === 2 ? C.redD : C.ink, a: ea, anchor: 'c' })));
    dbars(MG.l + 20, MG.r - 20, ys[0] - 36, ys[2] + 36, ea);
    put('iv-x', '第三行 = 第一行 + 第二行', { x: 1200, y: ys[0], size: 34, weight: 700, color: C.ink2, a: ea * OUT(k, 18, 0.3) });
    put('iv-y', '$R_3 - R_1 - R_2$：一整行 0', { x: 1200, y: ys[1], size: 34, weight: 700, color: C.redD, a: A(k, 18) });
    put('iv-z', '$\\det = 0$，不可逆', { x: 1200, y: ys[2], size: 34, weight: 900, color: C.redD, a: A(k, 20) });
    cue('iv-buzz', 'buzz', k >= Q(20) && k < Q(20) + 0.3);
    MG = MG3;
  }
  say(k, [[0, '为什么行列式能判断可逆？先把 A 化成阶梯形'], [3.5, '每一步只乘上不是 0 的数，所以 det A 和 det U 要么都是 0，要么都不是'],
    [6, '阶梯形是三角形：行列式就是对角线乘积'], [8.5, '可逆，就是化简后每一列都有主元，也就是对角线上没有 0'],
    [12, '所以：A 可逆，当且仅当 det A 不是 0'], [15, '比如把 A 的第三行改成前两行的和'], [18, '一消，整行变 0'], [20, '行列式是 0，不可逆']]);
  frame();
}

/** 5.2.3 转置：棋盘沿主对角线翻过来，逆序一对不少 */
function trans(t, k) {
  bgManga(); BIG();
  head('tp', '— 5.2.3', '', 1);
  const BX = 200, BY = 300, cs = 120;
  const P = [1, 2, 0];
  const FL = 6, u = ease.inOutCubic(seg(k, Q(FL), Q(FL) + 1.6));
  // 翻转：每个格子 (i,j) 走向 (j,i)
  ctx.save(); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { ctx.fillStyle = (i + j) % 2 ? '#E3E9F7' : '#F8FAFF'; ctx.fillRect(BX + j * cs, BY + i * cs, cs, cs); } ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.strokeRect(BX, BY, 3 * cs, 3 * cs); ctx.restore();
  reg({ kind: 'rect', x: BX, y: BY, w: 3 * cs, h: 3 * cs, inset: 3, outset: 3 });
  const da = RV(k, 3, 0.6);
  if (da > 0) { ctx.save(); ctx.setLineDash([12, 8]); ctx.strokeStyle = C.orangeD; ctx.lineWidth = 4; ctx.globalAlpha = da; ctx.beginPath(); ctx.moveTo(BX - 10, BY - 10); ctx.lineTo(BX + 3 * cs + 10, BY + 3 * cs + 10); ctx.stroke(); ctx.restore(); }
  const pos = (i, j) => [BX + (lerp(j, i, u) + 0.5) * cs, BY + (lerp(i, j, u) + 0.5) * cs];
  const ia = RV(k, 1.5, 0.5);
  if (ia > 0) for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) if (P[a] > P[b]) { const p = pos(a, P[a]), q = pos(b, P[b]); ctx.save(); ctx.globalAlpha = ia; ctx.strokeStyle = C.red; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const [x, y] = pos(i, j), on = P[i] === j;
    if (on) { ctx.save(); ctx.fillStyle = C.gold; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, cs * 0.4, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); }
    put(`tpm${i}_${j}`, '$' + A3[i][j] + '$', { x, y, size: 56, color: C.ink, a: on ? 1 : 0.35, anchor: 'c' });
  }
  if (u > 0 && u < 1) cue('tp-fl', 'whoosh');
  const R = 760;
  line('tp-1', `$A^{T}$：沿主对角线翻过来，第 $i$ 行变成第 $i$ 列`, R, 320, A(k, 3), { size: 36 });
  line('tp-2', `每种摆法翻过去还是一种摆法，乘积不变`, R, 400, A(k, FL + 2), { size: 36 });
  line('tp-3', `一个在另一个右上方 → 翻过去：还是一个在另一个右上方`, R, 480, A(k, FL + 5), { size: 36 });
  line('tp-4', `逆序个数不变 → 符号不变 → $\\det A^{T} = \\det A$`, R, 560, A(k, FL + 9), { size: 38, w: 900, c: C.orangeD });
  line('tp-5', `所以对行成立的，对列也都成立：换两列变号、两列相同为 0……`, R, 640, A(k, FL + 12.5), { size: 36 });
  say(k, [[0, '转置：把矩阵沿主对角线翻过来'], [1.5, '还是看放车：这种摆法两对逆序'], [3, '第一行变成第一列，第二行变成第二列'],
    [FL, '翻'], [FL + 2, '每个车跟着翻，翻过去还是一种合法摆法，乘的还是那三个数'],
    [FL + 5, '两个车本来一个在另一个右上方，翻过去，还是一个在另一个右上方：连线一条不少'],
    [FL + 9, '所以每一项符号都不变：转置不改变行列式'], [FL + 12.5, '这下行能做的，列都能做：交换两列变号，两列相同就是 0']]);
  frame();
}

/** 5.2.3 之后：补上 5.1 欠的 n 阶范德蒙德（列的倍加） */
function vdn(t, k) {
  bgManga(); BIG();
  head('vn', '— 5.2.3', '', 1);
  const X = 140;
  line('vn-ops', `列的倍加，从右往左：每一列 $- 1\\times$ 左边那一列`, X, 290, A(k, 2.5), { size: 40 });
  const I4 = [0, 1, 2, 3], ij = (R, S, g) => Object.fromEntries(R.flatMap(i => S.map(j => [`e${i}${j}`, g(i, j)])));
  const pw = (a, n) => n === 0 ? '1' : n === 1 ? `${a}` : `${a}^${n}`, V = m => `\\begin{vmatrix} ${m} \\end{vmatrix}`, mt = (h, R, S, p = 'e') => R.map(i => S.map(j => h[`${p}${i}${j}`]).join(' & ')).join(' \\\\ ');
  const J3 = [1, 2, 3], df = i => `${i + 1} - 1`;
  mvChain(k, 'vnc', [
    { T: 0.5, pre: '', x: X, y: 460, tok: ij(I4, I4, (i, j) => String((i + 1) ** j)), f: h => V(mt(h, I4, I4)) },
    { T: 8.4, x: 480, y: 460, tok: ij(I4, I4, (i, j) => j === 0 ? '1' : i === 0 ? '0' : j === 1 ? df(i) : `${j === 2 ? i + 1 : `${i + 1}^2`}(${df(i)})`), f: h => V(mt(h, I4, I4)), from: ij(I4, J3, (i, j) => [`e${i}${j}`, `e${i}${j - 1}`]) },
    { T: 16.4, x: 480, y: 700, tok: { ...Object.fromEntries(J3.map(i => ['f' + i, df(i)])), ...Object.fromEntries(J3.flatMap(i => J3.map(j => [`m${i}${j}`, pw(i + 1, j - 1)]))) },
      f: h => `(${h.f1})(${h.f2})(${h.f3}) \\cdot ${V(mt(h, J3, J3, 'm'))}`, from: { ...Object.fromEntries(J3.map(i => ['f' + i, J3.map(j => `e${i}${j}`)])), ...Object.fromEntries(J3.flatMap(i => J3.map(j => [`m${i}${j}`, `e${i}${j}`]))) },
      br: [-1, -1, -1, -1, -1, -1, 0, 1], ops: [-1] }], { size: 40 });
  line('vn-4', `换成任意四个数 $t_1, t_2, t_3, t_4$：所有两两之差 $(t_j - t_i)$ 相乘`, X, 850, A(k, 21), { size: 38, w: 900, c: C.orangeD });
  say(k, [[0, '每一行是 1、t、t 的平方、t 的立方，这次 t 取 1、2、3、4'], [2.5, '现在列也能做倍加了：从右往左，每一列减去 1 乘左边那一列'],
    [8.8, '第一行除了 1 全变成 0，其他每一行都冒出 2 减 1、3 减 1、4 减 1'], [13, '沿第一行展开；每一行有公因子，提出来'],
    [16.8, '剩下的正好是 2、3、4 的同一种行列式，小一号'], [21, '换成任意四个数，每一步都一样；一层层剥下去，就是所有两两之差相乘']]);
  frame();
}

/** 5.2.4 det(AB) = det A det B */
const BB = [[1, 0, 0], [0, 2, 0], [1, 0, 1]];
const AB = [[3, 2, 1], [1, 6, 0], [4, 2, 4]];
function prodS(t, k) {
  bgManga(); BIG();
  head('pd', '— 5.2.4', '', 1);
  const X = 140;
  const bm = m => `\\begin{bmatrix} ${m.map(r => r.join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
  line('pd-ex', `$${bm(A3)} ${bm(BB)} = ${bm(AB)}$`, X, 330, A(k, 0.5), { size: 40 });
  line('pd-v', `$\\det A = 21,\\quad \\det B = 2,\\quad \\det(AB) = ${hc('r', '42')}$`, X, 455, A(k, 3), { size: 42 });
  hlSlot('pd-v', 'r', C.gold, RV(k, 5, 0.4), 0.45);
  line('pd-1', `$B = ${bm([[1, 0, 0], [0, 2, 0], [0, 0, 1]])} ${bm([[1, 0, 0], [0, 1, 0], [1, 0, 1]])}$`, X, 575, A(k, 7.5), { size: 34 });
  line('pd-2', `$A$ 乘第一个：第 2 列 $\\times 2$ → $\\det = 21 \\cdot 2$`, X, 690, A(k, 11.5), { size: 42 });
  line('pd-3', `再乘第二个：第 1 列 $+$ 第 3 列（倍加）→ $\\det = 21 \\cdot 2 \\cdot 1 = 42$`, X, 765, A(k, 15.5), { size: 42 });
  line('pd-4', `换成别的 $B$，每一步都一样；$B$ 不可逆时两边都是 0`, X, 840, A(k, 19.5), { size: 38, c: C.ink2 });
  line('pd-c', `$\\det(AB) = \\det A \\cdot \\det B$`, 1150, 330, A(k, 23), { size: 46, w: 900, c: C.orangeD });
  say(k, [[0, '两个矩阵相乘，行列式怎么样？'], [3, 'A 是 21，B 是 2，乘积是 42：正好相乘'],
    [7.5, 'B 拆成两个矩阵：第一个是对单位矩阵做第 2 行乘 2，第二个是做第 3 行加第 1 行'],
    [11.5, 'A 右乘第一个，就是把 A 的第 2 列乘 2：行列式乘 2'], [15.5, '再右乘第二个，就是第 1 列加上第 3 列：倍加，不变'],
    [19.5, '可逆的 B 都能这样拆成一串，每乘一个就做一次列变换，行列式乘的正好是那个矩阵的行列式'],
    [21.2, 'B 不可逆，AB 也不可逆：要是 AB 可逆，AB 的逆乘 A 再乘 B 就是单位矩阵'], [23, '所以乘积的行列式，等于行列式的乘积']]);
  frame();
}

/** 5.2.5 det(A⁻¹) */
function invd(t, k) {
  bgManga(); BIG();
  head('id', '— 5.2.5', '', 1);
  const X = 400;
  line('id-1', `$A A^{-1} = I$`, X, 360, A(k, 0.5), { size: 52 });
  line('id-2', `$\\det A \\cdot \\det(A^{-1}) = \\det I = 1$`, X, 480, A(k, 2.5), { size: 52 });
  line('id-3', `$\\det(A^{-1}) = \\dfrac{1}{\\det A} = \\dfrac{1}{21}$`, X, 640, A(k, 5.5), { size: 52, c: C.orangeD });
  say(k, [[0, 'A 乘它的逆，等于单位矩阵'], [2.5, '两边取行列式，用刚证的乘法：单位矩阵是三角形，行列式 1'], [5.5, '所以逆矩阵的行列式，就是倒数：二十一分之一']]);
  frame();
}

/** 5.2.6 加法不行；数乘是 cⁿ */
function sumS(t, k, s) {
  bgManga(); BIG(); MG = MGD;
  head('sm', '— 5.2.6', '', 1);
  const X = 760;
  line('sm-1', `$\\det(I + I) = \\det(2I) = 2 \\cdot 2 \\cdot 2 = 8$`, X, 330, A(k, 0.5), { size: 40 });
  line('sm-2', `$\\det I + \\det I = 1 + 1 = 2$`, X, 420, A(k, 3), { size: 40 });
  line('sm-x', `对不上：$8 \\neq 2$`, X, 490, A(k, 4.5), { size: 38, w: 900, c: C.redD });
  cue('sm-bz', 'buzz', k >= Q(4.5) && k < Q(4.5) + 0.3);
  // 2A：三行各乘 2
  const S0 = 8, ops = [0, 1, 2].map(r => ({ t: 'scale', r, num: 2, den: 1 }));
  let cur = A3; const per = 7 * B;
  for (let r = 0; r < 3; r++) { const kk = k - Q(S0) - r * per; if (kk < 0) break; cur = kk < per ? scaleAnim('sm-s' + r, kk, cur, ops[r], DY, true) : applyOp(cur, ops[r]); if (kk < per) { drawDet(cur, ops[r], kk, true); break; } }
  if (k < Q(S0) || k >= Q(S0) + 3 * per) drawDet(cur, null, 0, true);
  put('sm-d', '$\\det$', { x: 120, y: DY[1], size: 46, color: C.ink, anchor: 'l' });
  line('sm-3', `每一行都乘 2：$\\det(2A) = 2^3 \\det A = 8 \\times 21 = 168$`, X, 560, A(k, S0 + 19), { size: 38 });
  line('sm-4', `$\\det(cA) = c^{\\,n} \\det A$`, X, 680, A(k, S0 + 22), { size: 46, w: 900, c: C.orangeD });
  say(k, [[0, '最常见的坑：行列式不能拆加法'], [3, '单位矩阵加单位矩阵，行列式是 8；分开算再相加，才是 2'], [4.5, '对不上'],
    [S0, '倒是数乘有规律：2A 是每一行都乘 2'], [S0 + 2, '每一行乘 2，行列式就乘一次 2'], [S0 + 19, '乘了三次 2：8 乘 21'], [S0 + 22, 'n 阶矩阵乘 c，行列式乘 c 的 n 次方']]);
  frame(); MG = MG3;
}

/** 5.2.7 柯西-比内（2×3 乘 3×2） */
function cbS(t, k) {
  bgManga(); BIG();
  head('cb', '— 5.2.7', '', 1);
  const X = 140;
  line('cb-1', `$A = \\begin{bmatrix} 1 & 0 & 1 \\\\ 0 & 1 & 1 \\end{bmatrix}$（2 行 3 列），$A A^{T} = \\begin{bmatrix} 2 & 1 \\\\ 1 & 2 \\end{bmatrix}$，$\\det = ${hc('r', '3')}$`, X, 320, A(k, 0.5), { size: 42 });
  line('cb-2', `挑两列：$\\begin{vmatrix} 1 & 0 \\\\ 0 & 1 \\end{vmatrix} = 1,\\ \\begin{vmatrix} 1 & 1 \\\\ 0 & 1 \\end{vmatrix} = 1,\\ \\begin{vmatrix} 0 & 1 \\\\ 1 & 1 \\end{vmatrix} = -1$ → $1^2 + 1^2 + (-1)^2 = ${hc('r', '3')}$`, X, 440, A(k, 4), { size: 42 });
  hlSlot('cb-1', 'r', C.gold, RV(k, 8, 0.4) * OUT(k, 12.5, 0.3), 0.45); hlSlot('cb-2', 'r', C.gold, RV(k, 8, 0.4) * OUT(k, 12.5, 0.3), 0.45);
  const P0 = 12.5, fade = 1 - 0.55 * seg(k, Q(P0), Q(P0) + 0.5);
  line('cb-p1', `$AA^T$ 第 1 列 $= 1\\,\\mathbf a_1 + 0\\,\\mathbf a_2 + 1\\,\\mathbf a_3$，第 2 列 $= 0\\,\\mathbf a_1 + 1\\,\\mathbf a_2 + 1\\,\\mathbf a_3$`, X, 560, A(k, P0), { size: 40 });
  line('cb-p2', `两列都拆开；挑到同一列两次的：两列相同，是 0`, X, 640, A(k, P0 + 4), { size: 40 });
  line('cb-p3', `$= \\det[\\mathbf a_1\\,\\mathbf a_2](1\\cdot1 - 0\\cdot0) + \\det[\\mathbf a_1\\,\\mathbf a_3](1\\cdot1 - 1\\cdot0) + \\det[\\mathbf a_2\\,\\mathbf a_3](0\\cdot1 - 1\\cdot1)$`, X, 730, A(k, P0 + 8), { size: 40 });
  line('cb-p4', `$= 1\\cdot1 + 1\\cdot1 + (-1)(-1) = 3$：括号里正好是 $A^T$ 挑同样两行的行列式`, X, 820, A(k, P0 + 13), { size: 40 });
  term('cb-t', '柯西-比内公式', 'Cauchy–Binet formula', 1290, 320, A(k, 10), 'l', 32);
  say(k, [[0, 'A 和 B 不是方阵，但 AB 是方阵呢？比如 2 行 3 列的 A，乘它的转置'], [4, '从 A 里挑两列，有三种挑法，各算一个小行列式；平方加起来'],
    [8, '也是 3'], [10, '这叫柯西-比内公式 Cauchy–Binet：挑法的小行列式，两两相乘再加起来'],
    [P0, '为什么？乘积的每一列，都是 A 的三列按 A 转置的数组合起来'], [P0 + 4, '行列式对每一列都能拆开；挑到同一列两次的，两列相同，是 0'],
    [P0 + 8, 'a₃、a₂ 这种顺序反了的，换回来要变号：每一对的系数正好凑成一个二阶行列式'],
    [P0 + 13, '算出来还是 3。换成别的数，每一步都一样']]);
  frame();
}

const EP_SCENES = { hook, title, rowS, rowW, rowR, reduce, invt, trans, vdn, prodS, invd, sumS, cbS };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>rowS']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { rowS: 1, rowW: 1, rowR: 1, reduce: 1, invt: 2, trans: 3, vdn: 3, prodS: 4, invd: 5, sumS: 6, cbS: 7 };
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
