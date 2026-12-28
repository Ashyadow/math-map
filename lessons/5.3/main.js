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
// 5.3 行列式的几何与公式 —— 主线：5.1 开头那两个箭头 u = [2,1]、v = [1,3]，A = [u v]，det A = 5
const EPNO = '5.3';
const KPN = { 1: ['行列式的几何意义：面积、体积', 'Area & Volume'], 2: ['线性变换对面积的缩放', 'Linear Maps Scale Area'],
  3: ['克拉默法则', "Cramer's Rule"], 4: ['伴随矩阵求逆', 'Inverse via the Adjugate'], 5: ['行列式的公理化', 'Axioms of the Determinant'] };
const dt = (a, b) => a[0] * b[1] - a[1] * b[0];
const L2 = (p, q, u) => [lerp(p[0], q[0], u), lerp(p[1], q[1], u)];
const add2 = (p, q) => [p[0] + q[0], p[1] + q[1]];
const f1 = v => { const s = (Math.abs(v - Math.round(v)) < 1e-6 ? String(Math.round(v)) : v.toFixed(1)).replace(/\.0$/, ''); return s === '-0' ? '0' : s; };
const bm2 = (c1, c2, col1 = C.cyanD, col2 = C.goldD) => `\\begin{bmatrix} \\textcolor{${col1}}{${f1(c1[0])}} & \\textcolor{${col2}}{${f1(c2[0])}} \\\\ \\textcolor{${col1}}{${f1(c1[1])}} & \\textcolor{${col2}}{${f1(c2[1])}} \\end{bmatrix}`;
/** 两个列向量张成的平行四边形（带两根箭头） */
function pg(c1, c2, a = 1, g = G, fill = C.mid, alpha = 0.3, arr = true) {
  poly2([[0, 0], c1, add2(c1, c2), c2], fill, a, g, alpha, C.ink);
  if (arr) { vec2(c1, C.cyanD, 1, a, g); vec2(c2, C.goldD, 1, a, g); }
}
function gridN(a, g, X, Y) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4;
  for (let i = 1; i <= X; i++) { const p = gp(i, 0, g), q = gp(i, Y - 0.2, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  for (let i = 1; i <= Math.floor(Y - 0.2); i++) { const p = gp(0, i, g), q = gp(X, i, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  ctx.restore();
  arrow(gp(-0.3, 0, g), gp(X + 0.4, 0, g), C.ink, 3, a); arrow(gp(0, -0.3, g), gp(0, Y, g), C.ink, 3, a);
  for (let i = 1; i <= X; i++) put('gnx' + i, '$' + i + '$', { x: gp(i, 0, g)[0], y: gp(i, 0, g)[1] + 26, size: 24, color: C.ink2, a, anchor: 'c' });
  for (let i = 1; i <= Math.floor(Y - 0.2); i++) put('gny' + i, '$' + i + '$', { x: gp(0, i, g)[0] - 20, y: gp(0, i, g)[1], size: 24, color: C.ink2, a, anchor: 'c' });
}
/** 小牌子：贴在图上的数据 */
function tag(key, html, p, a, colr = C.ink, g = G, dx = 0, dy = 0, size = 32) {
  if (a <= 0.001) { hide(key); return; }
  const q = gp(p[0], p[1], g);
  put(key, html, { x: q[0] + dx, y: q[1] + dy, size, weight: 900, color: colr, a, anchor: 'c', extra: LB });
}

// ════════════════════════════════════════════════════════════════
/** Hook：单位正方形被 A 拉成平行四边形，面积 1 → 5 */
function hook(t, k) {
  bgManga();
  const MV = 8, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const g = { ox: lerp(800, 1180, mv), oy: 830, s: 112 };
  grid2(ease.outCubic(seg(k, 0, 0.4)), g);
  const m = ease.inOutCubic(seg(k, Q(2), Q(2) + 2.2));
  const c1 = L2([1, 0], U2, m), c2 = L2([0, 1], V2, m);
  pg(c1, c2, ease.outCubic(seg(k, 0, 0.5)), g);
  const ar = Math.abs(dt(c1, c2));
  tag('hk-ar', `面积 ${ar.toFixed(2)}`, add2(add2(c1, c2), [0, 0]), A(k, 0.5), C.ink, g, 0, -44);
  cue('hk-m', 'whoosh', k >= Q(2) && k < Q(2) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '面积从 1 变成 5', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `为什么正好是 <span class="hk-key" style="color:${C.orangeD}">det A</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [qx, qy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const xa = qx - w / 2 - 6, xb = xa + (w + 12) * ul, y = qy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(xa, y); ctx.lineTo(xb, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '一个边长为 1 的正方形'], [2, '用矩阵 A 一变：两条边变成 A 的两列 u 和 v'], [5, '面积变成 5，正好是 det A'], [MV, '巧合吗？换别的矩阵也这样吗？']]);
  frame();
}
function title(t, k, s) { titleCard(t, k, s, '5.3 行列式的几何与公式', 'Geometry & Formulas', '5.3，行列式的几何与公式', 'title'); }

/** 5.3.1 面积 = |det|：剪切两次变成长方形，面积和 det 都不变 */
function areaS(t, k) {
  bgManga(); BIG();
  head('ar', '— 5.3.1', '', 1);
  const S1 = 4, S2 = 12, m1 = ease.inOutCubic(seg(k, Q(S1), Q(S1) + 2.2)), m2 = ease.inOutCubic(seg(k, Q(S2), Q(S2) + 2.2));
  const c2 = L2(V2, [0, 2.5], m1), c1 = L2(U2, [2, 0], m2);
  grid2(1);
  // 滑轨：顶边沿着 u 的方向滑（第一次）、右边沿着 v' 的方向滑（第二次）
  const r1 = RV(k, S1 - 1.5, 0.5) * OUT(k, S1 + 4.5, 0.4), r2 = RV(k, S2 - 1.5, 0.5) * OUT(k, S2 + 4.5, 0.4);
  dashed(gp(-0.6, 2.2), gp(3.0, 4.0), C.goldD, 3, r1 * 0.8);
  dashed(gp(2, -0.3), gp(2, 4.2), C.cyanD, 3, r2 * 0.8);
  pg(c1, c2, 1);
  // 高（底边 u 不动，高不变）
  const ha = RV(k, S1 + 2.5, 0.5) * OUT(k, S1 + 6, 0.4);
  tag('ar-a', `面积 ${f1(Math.abs(dt(c1, c2)))}`, [1.1, 1.6], 1, C.ink, G, 0, 0, 34);
  tag('ar-u', 'u', c1, 1, C.cyanD, G, 26, c1[1] < 0.4 ? -30 : 22, 34); tag('ar-v', 'v', c2, 1, C.goldD, G, c2[0] < 0.4 ? 30 : -28, c2[0] < 0.4 ? 30 : -8, 34);
  const X = 140;
  line('ar-m', `$\\det ${bm2(c1, c2)} = ${f1(dt(c1, c2))}$`, X, 330, A(k, 0.5), { size: 48 });
  line('ar-1', `第 2 列 $-\\tfrac12\\times$ 第 1 列：顶边沿 u 滑动`, X, 440, A(k, S1), { size: 40 });
  line('ar-1b', `底不变、高不变 → 面积不变；列的倍加 → det 不变`, X, 520, A(k, S1 + 3), { size: 38, c: C.ink2 });
  line('ar-2', `第 1 列 $-\\tfrac25\\times$ 第 2 列：右边沿 v 滑动`, X, 600, A(k, S2), { size: 40 });
  line('ar-3', `长方形：面积 $= 2 \\times 2.5 = 5 =$ 对角线乘积 $= \\det$`, X, 680, A(k, S2 + 4), { size: 38, w: 900, c: C.ink });
  cue('ar-ok', 'ding', k >= Q(S2 + 4) && k < Q(S2 + 4) + 0.3);
  const GN = S2 + 8;
  line('ar-g1', `任意两个箭头都能这样剪成长方形`, X, 760, A(k, GN), { size: 38 });
  line('ar-g2', `交换列只变号 → 面积 $= |\\det|$`, X, 840, A(k, GN + 4), { size: 40, w: 900, c: C.orangeD });
  say(k, [[0, '还是 u 和 v，面积 5'], [S1, '第二列减去半个第一列，也就是列的倍加：顶边沿着 u 的方向滑过去'], [S1 + 3, '底没变，高也没变，面积还是 5；这是列的倍加，行列式也不变'],
    [S2, '再让第一列减去 0.4 个第二列：右边竖着滑下来'], [S2 + 4, '变成长方形了：面积 2 乘 2.5，正好是对角线乘积，也就是行列式'],
    [GN, '任意两个箭头都能这么一步步剪成长方形，每一步面积、行列式都不变'], [GN + 4, '交换两列，图形不变、行列式变号：所以面积等于行列式的绝对值；两根箭头共线时两边都是 0']]);
  frame();
}
/** 5.3.1 三维：平行六面体，同样的道理 */
function volS(t, k) {
  bgManga(); BIG();
  head('vo', '— 5.3.1', '', 1);
  // 简单的斜投影小盒子：底面不动，顶面平移
  const O = [1320, 760], ex = [150, 0], ey = [70, -55], ez = [0, -170];
  const P = (a, b, c) => [O[0] + a * ex[0] + b * ey[0] + c * ez[0], O[1] + a * ex[1] + b * ey[1] + c * ez[1]];
  const m = ease.inOutCubic(seg(k, Q(4), Q(4) + 2.2));
  const sh = [lerp(0.9, 0, m), lerp(0.5, 0, m)];
  const top = (a, b) => P(a + sh[0], b + sh[1], 1.6);
  const base = [P(0, 0, 0), P(2, 0, 0), P(2, 1.4, 0), P(0, 1.4, 0)], tp = [top(0, 0), top(2, 0), top(2, 1.4), top(0, 1.4)];
  const a = A(k, 0.3);
  ctx.save(); ctx.globalAlpha = a;
  const face = (q, f, al) => { ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath(); ctx.globalAlpha = a * al; ctx.fillStyle = f; ctx.fill(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(); };
  face(base, C.cyan, 0.35); face([base[0], base[1], tp[1], tp[0]], C.mid, 0.18); face([base[1], base[2], tp[2], tp[1]], C.mid, 0.25); face(tp, C.gold, 0.4);
  ctx.restore();
  const ha = RV(k, 6.5, 0.5);
  if (ha > 0) { dashed(top(1, 0.7), P(1 + 0, 0.7, 0), C.redD, 3, ha); }
  put('vo-h', '高', { x: P(1, 0.7, 0.8)[0] + 30, y: P(1, 0.7, 0.8)[1], size: 32, weight: 900, color: C.redD, a: ha, anchor: 'l', extra: LB });
  const X = 140;
  line('vo-1', `三个箭头张成平行六面体`, X, 330, A(k, 0.5), { size: 42 });
  line('vo-2', `列的倍加：顶面平移，底面积、高都不变`, X, 430, A(k, 4), { size: 38 });
  line('vo-3', `一直剪到长方体：体积 = 对角线乘积 = det`, X, 520, A(k, 8.5), { size: 38 });
  line('vo-4', `体积 $= |\\det A|$`, X, 630, A(k, 11.5), { size: 48, w: 900, c: C.orangeD });
  say(k, [[0, '三维也一样：三个箭头张成一个斜的盒子'], [4, '列的倍加，就是把顶面平移：底面积不变，高不变'], [6.5, '体积不变'], [8.5, '一直剪成长方体，体积就是对角线乘积'], [11.5, '所以体积等于行列式的绝对值']]);
  frame();
}

/** 5.3.2 线性变换让所有面积都乘 |det A| */
const CIR = [...Array(48).keys()].map(i => [0.55 + 0.45 * Math.cos(i / 48 * 6.283), 0.6 + 0.45 * Math.sin(i / 48 * 6.283)]);
const Ap = (p, m) => [p[0] + m * (2 * p[0] + p[1] - p[0]), p[1] + m * (p[0] + 3 * p[1] - p[1])];
function scaleS(t, k) {
  bgManga(); BIG();
  head('sc', '— 5.3.2', '', 1);
  grid2(1);
  const M1 = 3, m1 = ease.inOutCubic(seg(k, Q(M1), Q(M1) + 2.2));
  const sqA = OUT(k, 13, 0.5);
  // 四个小方格
  [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]].forEach(([x, y], i) => {
    const pts = [[x, y], [x + 0.5, y], [x + 0.5, y + 0.5], [x, y + 0.5]].map(p => Ap(p, m1));
    poly2(pts, i % 3 ? C.cyan : C.gold, sqA, G, 0.45, C.ink);
  });
  tag('sc-s', `每格 ${m1 > 0.99 ? '1.25' : '0.25'}`, Ap([0.5, 0.5], m1), sqA * A(k, 1), C.ink, G, 0, m1 > 0.5 ? -110 : -80, 30);
  cue('sc-m', 'whoosh', k >= Q(M1) && k < Q(M1) + 0.3);
  // 圆 → 椭圆
  const M2 = 15, m2 = ease.inOutCubic(seg(k, Q(M2), Q(M2) + 2.2)), ca = A(k, 13.5);
  poly2(CIR.map(p => Ap(p, m2)), C.cyan, ca, G, 0.4, C.orangeD);
  tag('sc-c', m2 > 0.99 ? '面积 3.18 = 5 × 0.64' : '面积 0.64', Ap([0.55, 0.6], m2), ca, C.orangeD, G, m2 > 0.5 ? 290 : 170, 0, 30);
  cue('sc-m2', 'whoosh', k >= Q(M2) && k < Q(M2) + 0.3);
  const X = 140;
  line('sc-0', `$T(x) = A\\,x$`, X, 320, A(k, 0.5), { size: 44 });
  line('sc-1', `小方格 $[p\\ q]$ → $[A p\\ \\ A q]$：`, X, 410, A(k, 6), { size: 40 });
  line('sc-2', `面积 $= |\\det(A[p\\ q])| = |\\det A|\\cdot|\\det[p\\ q]|$`, X, 500, A(k, 8.5), { size: 38 });
  put('sc-2b', '（乘积的行列式 = 行列式相乘）', { x: X + 40, y: 560, size: 28, weight: 700, color: C.ink2, a: A(k, 8.5) });
  line('sc-3', `任意形状：用小方格铺满，每格 $\\times |\\det A|$`, X, 650, A(k, 17.5), { size: 38 });
  line('sc-4', `面积 $\\times |\\det A|$`, X, 745, A(k, 21), { size: 48, w: 900, c: C.orangeD });
  say(k, [[0, '把 A 看成一个变换：每个点 x 送到 A x'], [M1, '整张方格纸跟着变'], [6, '一个小方格，两条边 p、q，变完以后边变成 A p、A q'],
    [8.5, '面积是 A 乘 p q 的行列式，用乘积公式拆开：det A 乘原来的面积'], [13.5, '圆这样的曲线图形呢？'],
    [17.5, '用很小的方格把它铺满，每一格都乘 5'], [21, '所以 A 把所有面积都放大 det A 的绝对值倍']]);
  frame();
}

/** 5.3.3 克拉默法则：b 和 v 张成的面积 = x₁ × (u 和 v 张成的面积) */
const GC = { ox: 1260, oy: 880, s: 64 };
const B2 = [4, 7];
function cramer(t, k) {
  bgManga(); BIG();
  head('cr', '— 5.3.3', '', 1);
  gridN(1, GC, 5, 7.6);
  const SH = 8, m = ease.inOutCubic(seg(k, Q(SH), Q(SH) + 2.2));
  const bb = L2(B2, U2, m);
  const pa = A(k, 4) * OUT(k, 32, 0.4);
  poly2([[0, 0], bb, add2(bb, V2), V2], C.gold, pa, GC, 0.3, C.ink);
  vec2(U2, C.cyanD, 1, 1, GC); vec2(V2, C.goldD, 1, 1, GC);
  vec2(bb, C.redD, ease.outCubic(seg(k, Q(1.5), Q(1.5) + 0.8)), 1, GC);
  tag('cr-u', 'u', U2, 1, C.cyanD, GC, 26, 18, 32); tag('cr-v', 'v', V2, 1, C.goldD, GC, -26, -6, 32);
  tag('cr-b', m > 0.99 ? 'b − 2v' : 'b', bb, A(k, 1.5), C.redD, GC, m > 0.99 ? 40 : -30, m > 0.99 ? -22 : -6, 32);
  tag('cr-ar', `面积 ${f1(Math.abs(dt(bb, V2)))}`, add2(add2(bb, V2), [0, 0]).map(v => v * 0.5), pa, C.ink, GC, 0, 0, 30);
  const X = 140;
  line('cr-0', `$${bm2(U2, V2)}\\begin{bmatrix} x_1 \\\\ x_2 \\end{bmatrix} = \\begin{bmatrix} \\textcolor{${C.redD}}{4} \\\\ \\textcolor{${C.redD}}{7} \\end{bmatrix}$：$\\textcolor{${C.redD}}{b} = x_1 u + x_2 v$`, X, 320, A(k, 0.5), { size: 38 });
  mvChain(k, 'crc', [
    { T: 4, pre: '\\text{第 1 列换成 }b\\text{：}\\det[\\,b\\ \\ v\\,]=\\;', x: X, tok: { x: 'x_1', u: 'u', y: 'x_2 v', v: 'v' }, f: h => `\\det[\\,${h.x}${h.u} + ${h.y}\\ \\ ${h.v}\\,]` },
    { T: 13, tok: { x: 'x_1', u: 'u', v: 'v' }, f: h => `\\det[\\,${h.x}${h.u}\\ \\ ${h.v}\\,]` },
    { T: 18, tok: { x: 'x_1', u: 'u', v: 'v' }, f: h => `${h.x}\\det[\\,${h.u}\\ \\ ${h.v}\\,]` }], { x: 493, y0: 412, dy: 68, size: 38 });
  slots('crcg1', 'y').forEach(t => { t.el.style.opacity = 1 - seg(k, Q(13) - FD, Q(13) - FD + 0.9); });
  line('cr-2', `$= x_1 \\det A$`, 780, 548, A(k, 19.2), { size: 38 });
  line('cr-3', `$x_1 = \\dfrac{\\det[\\,b\\ \\ v\\,]}{\\det A} = \\dfrac{\\begin{vmatrix} 4 & 1 \\\\ 7 & 3 \\end{vmatrix}}{5} = \\dfrac{5}{5} = ${hc('x1', '1')}$`, X, 650, A(k, SH + 13), { size: 34 });
  line('cr-4', `$x_2 = \\dfrac{\\det[\\,u\\ \\ b\\,]}{\\det A} = \\dfrac{\\begin{vmatrix} 2 & 4 \\\\ 1 & 7 \\end{vmatrix}}{5} = \\dfrac{10}{5} = ${hc('x2', '2')}$`, X, 768, A(k, SH + 17.5), { size: 34 });
  hlSlot('cr-3', 'x1', C.gold, RV(k, SH + 14, 0.4), 0.45); hlSlot('cr-4', 'x2', C.gold, RV(k, SH + 18.5, 0.4), 0.45);
  term('cr-t', '克拉默法则', "Cramer's rule", X + 690, 650, A(k, SH + 21), 'l', 34);
  line('cr-5', `$n$ 阶一样：其余各项都有两列相同 → 0`, X, 875, A(k, SH + 23), { size: 36, c: C.ink2 });
  say(k, [[0, '解方程 A x 等于 b：意思是 b 由几个 u、几个 v 拼成'], [4, '把第一列换成 b，看 b 和 v 张成的平行四边形'],
    [SH, '减去 x₂ 个 v：b 沿着 v 的方向滑'], [SH + 2.4, '第一列减 x₂ 个第二列，行列式不变'], [SH + 6.6, '再把 x₁ 提到外面'], [SH + 11.2, '剩下的正好是 det A'],
    [SH + 13, '所以 x₁ 就是两个行列式相除：5 除以 5，等于 1'], [SH + 17.5, '把第二列换成 b，同样得到 x₂ 等于 2'],
    [SH + 21, '这叫克拉默法则 Cramer’s rule'], [SH + 23, 'n 阶也一样：把 b 拆开，其余各项都有两列相同，是 0']]);
  frame();
}

/** 5.3.4 伴随矩阵 */
const A2 = [[2, 1], [1, 3]];
const COF = [[3, -1], [-1, 2]];
function adjS(t, k) {
  bgManga(); BIG();
  head('ad', '— 5.3.4', '', 1);
  const X0 = 260, Y0 = 380;
  dm('ad-A', A2, X0, Y0, { mat: true, dx: 100, dy: 90, size: 50 });
  put('ad-An', '$A =$', { x: 90, y: Y0 + 45, size: 46, color: C.ink, anchor: 'l' });
  // 四个代数余子式：一格一格划掉
  const st = 2, per = 2.2;
  let idx = -1; for (let n = 0; n < 4; n++) if (k >= Q(st + n * per)) idx = n;
  if (idx >= 0 && idx < 4 && k < Q(st + 4 * per)) { const i = idx >> 1, j = idx & 1; crossRC(X0, Y0, i, j, 2, ease.outCubic(seg(k, Q(st + idx * per), Q(st + idx * per) + 0.5)), 1, { dx: 100, dy: 90 }); }
  const cof = (i, j) => (k >= Q(st + (2 * i + j) * per) + 0.6);
  const CX = 700;
  put('ad-Cn', '代数余子式', { x: CX - 20, y: Y0 - 80, size: 30, weight: 900, color: C.ink2, a: A(k, st) });
  dm('ad-C', COF, CX + 60, Y0, { mat: true, dx: 110, dy: 90, size: 50, ca: (i, j) => cof(i, j) ? 1 : 0, barA: A(k, st), col: () => C.violetD });
  line('ad-adj', `$\\operatorname{adj}A = C^{T} = \\begin{bmatrix} 3 & -1 \\\\ -1 & 2 \\end{bmatrix}$`, 1060, Y0 + 45, A(k, 12), { size: 34 });
  term('ad-t', '伴随矩阵', 'adjugate', 1060, Y0 - 60, A(k, 12), 'l', 32);
  put('ad-sym', '这里 A 对称，转置后一样', { x: 1060, y: Y0 + 140, size: 28, weight: 700, color: C.ink2, a: A(k, 12) });
  const P0 = 15;
  line('ad-p', `$A\\,\\operatorname{adj}A = \\begin{bmatrix} 2\\cdot 3 + 1\\cdot(-1) & 2\\cdot(-1) + 1\\cdot 2 \\\\ 1\\cdot 3 + 3\\cdot(-1) & 1\\cdot(-1) + 3\\cdot 2 \\end{bmatrix} = \\begin{bmatrix} ${hc('d', '5')} & ${hc('z', '0')} \\\\ ${hc('z', '0')} & ${hc('d', '5')} \\end{bmatrix}$`, 140, 610, A(k, P0), { size: 34 });
  hlSlot('ad-p', 'd', C.cyan, RV(k, P0 + 3, 0.4), 0.3); hlSlot('ad-p', 'z', C.gold, RV(k, P0 + 6, 0.4), 0.4);
  line('ad-w1', `对角线：第 $i$ 行 × 自己的代数余子式 = 沿第 $i$ 行展开 = $\\det A$`, 140, 730, A(k, P0 + 3), { size: 36, c: C.orangeD });
  line('ad-w2', `其他：第 $i$ 行 × 第 $j$ 行的代数余子式 = 把第 $j$ 行换成第 $i$ 行再展开 = 两行相同 = 0`, 140, 790, A(k, P0 + 6), { size: 34, c: C.goldD });
  line('ad-r', `$A^{-1} = \\dfrac{1}{\\det A}\\operatorname{adj}A = \\dfrac15\\begin{bmatrix} 3 & -1 \\\\ -1 & 2 \\end{bmatrix}$`, 1220, 610, A(k, P0 + 11), { size: 36, c: C.orangeD });
  say(k, [[0, '还是这个 A：求它的逆，有一个公式'], [st, '每个位置算代数余子式：划掉那一行那一列，剩下的数，配上正负号'],
    [12, '排成矩阵再转置，叫伴随矩阵 adjugate'], [P0, 'A 乘它的伴随矩阵：一格一格算'], [P0 + 3, '对角线上，正好是沿那一行展开：det A'],
    [P0 + 6, '对角线外，相当于把另一行换成这一行再展开：两行相同，是 0'], [P0 + 11, '所以 A 乘伴随等于 5 倍的单位矩阵，除以 5 就是逆']]);
  frame();
}

/** 5.3.5 公理化：满足三条的函数只能是 det */
function axS(t, k) {
  bgManga(); BIG();
  head('ax', '— 5.3.5', '', 1);
  const X = 140, TX = 1560;
  line('ax-0', `一个函数 $D$：输入方阵，输出一个数。只要满足三条：`, X, 290, A(k, 0.5), { size: 40 });
  line('ax-1', `① 每一行都是线性的：$D(\\ldots, c\\,r + s, \\ldots) = c\\,D(\\ldots, r, \\ldots) + D(\\ldots, s, \\ldots)$`, X, 365, A(k, 2.5), { size: 36 });
  line('ax-2', `② 两行相同 → $D = 0$`, X, 435, A(k, 5), { size: 38 });
  line('ax-3', `③ $D(I) = 1$`, X, 505, A(k, 7), { size: 38 });
  term('ax-t1', '多重线性', 'multilinear', TX, 365, A(k, 2.5), 'l', 30);
  term('ax-t2', '交错', 'alternating', TX, 435, A(k, 5), 'l', 30);
  term('ax-t3', '规范', 'normalized', TX, 505, A(k, 7), 'l', 30);
  const P = 10, r1 = `\\textcolor{${C.cyanD}}{2} & \\textcolor{${C.cyanD}}{1}`, r2 = `\\textcolor{${C.goldD}}{1} & \\textcolor{${C.goldD}}{3}`;
  line('ax-4', `倍加：$D\\begin{bmatrix} ${r1} \\\\ 1 - \\frac12\\cdot 2 & 3 - \\frac12\\cdot 1 \\end{bmatrix} = D(A) - \\tfrac12\\, D\\begin{bmatrix} ${r1} \\\\ ${r1} \\end{bmatrix} = D(A)$`, X, 605, A(k, P), { size: 36 });
  line('ax-5', `交换：$0 = D\\begin{bmatrix} 2+1 & 1+3 \\\\ 2+1 & 1+3 \\end{bmatrix} = D\\begin{bmatrix} ${r1} \\\\ ${r2} \\end{bmatrix} + D\\begin{bmatrix} ${r2} \\\\ ${r1} \\end{bmatrix}$`, X, 710, A(k, P + 4), { size: 36 });
  line('ax-6', `$D(A) = D\\begin{bmatrix} 2 & 1 \\\\ 0 & 2.5 \\end{bmatrix} = D\\begin{bmatrix} 2 & 0 \\\\ 0 & 2.5 \\end{bmatrix} = 2 \\cdot 2.5\\, D(I) = ${hc('r', '5')}$`, X, 815, A(k, P + 8.5), { size: 38 });
  hlSlot('ax-6', 'r', C.gold, RV(k, P + 10, 0.4), 0.45);
  line('ax-7', `→ $D$ 只能是 det`, X + 1100, 815, A(k, P + 12.5), { size: 42, w: 900, c: C.orangeD });
  say(k, [[0, '最后换个角度：行列式到底被什么决定？'], [2.5, '第一条：对每一行都是线性的'], [5, '第二条：两行相同就是 0'], [7, '第三条：单位矩阵是 1'],
    [P, '只靠这三条：第二行减半个第一行，多出来那块两行相同，是 0，所以倍加不变'], [P + 4, '交换两行也变号：把两行都换成它们的和，展开后两行相同的项都是 0'],
    [P + 8.5, '那就一路化简到单位矩阵：还是 5'], [P + 12.5, '换成别的矩阵，每一步都一样；不可逆的会化出一整行 0，由第一条得 0。所以满足三条的只有行列式']]);
  frame();
}

const EP_SCENES = { hook, title, areaS, volS, scaleS, cramer, adjS, axS };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>areaS']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { areaS: 1, volS: 1, scaleS: 2, cramer: 3, adjS: 4, axS: 5 };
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
