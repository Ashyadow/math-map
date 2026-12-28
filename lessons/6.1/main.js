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
/** 字幕一行最多 20 个汉字（英文、数字算半个）：长句在标点处自动断成几行，按字数分配这句的时长 */
const subLen = s => [...s.replace(/\s/g, '')].reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.5 : 1), 0);
function splitSub(txt) {
  if (subLen(txt) <= 20) return [txt];
  const pack = (parts) => { const out = []; let cur = ''; for (const p of parts) { if (cur && subLen(cur + p) > 20) { out.push(cur); cur = p; } else cur += p; } if (cur) out.push(cur); return out; };
  // 先按句号、问号、叹号分句，句子太长再在逗号、冒号、分号处断
  const sents = txt.split(/(?<=[。？！])/).filter(x => x.trim());
  let out = [];
  for (const st of sents) out.push(...(subLen(st) <= 20 ? [st] : pack(st.split(/(?<=[，：；])/))));
  // 相邻两段合起来不超过 20 字就合并（但不跨句号）
  const res = [];
  for (let c of out) {   // 一段本身超过 20 字：在中间附近找空格断开
    while (subLen(c) > 20) { const ch = [...c]; let cut = Math.ceil(ch.length / 2); const sp = ch.findIndex((x, i) => i >= cut - 4 && i <= cut + 4 && x === ' '); if (sp > 0) cut = sp; res.push(ch.slice(0, cut).join('')); c = ch.slice(cut).join(''); }
    res.push(c);
  }
  return res.map(c => c.trim().replace(/[，、：；。]+$/, '')).filter(Boolean);
}
const subW = c => subLen(c) / 4 + 0.35;
function say(k, lines, raw = false) {
  if (REC && !QUIET && !raw) { const m = (RECSUB[CURSHOT] ||= {}); for (const [k0, txt] of lines) m[+k0.toFixed(3)] = txt.replace(/[\s，。：；？！、“”—（）]/g, '').length + 1.4 * (splitSub(txt).length - 1); }
  let ci = -1;
  for (let i = 0; i < lines.length; i++) if (k >= (raw ? lines[i][0] : Q(lines[i][0])) - 1e-6) ci = i;
  let cur = null;
  if (ci >= 0) {
    const txt = lines[ci][1], ch = splitSub(txt);
    if (ch.length === 1) cur = ch[0];
    else {
      const s0 = raw ? lines[ci][0] : Q(lines[ci][0]), W = ch.map(subW), tot = W.reduce((a, b) => a + b, 0);
      const e0 = ci + 1 < lines.length ? (raw ? lines[ci + 1][0] : Q(lines[ci + 1][0])) : s0 + tot / UNIT;
      let acc = 0; cur = ch[0];
      for (let i = 0; i < ch.length; i++) { if (k >= s0 + (e0 - s0) * acc / tot - 1e-6) cur = ch[i]; acc += W[i]; }
    }
  }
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
  const n = row.length - 1, dq = (3 - n) * 180, f = row.slice(0, n).findIndex(v => v !== 0), E = i => Array.isArray(ex) ? ex[i] : ex;
  for (let i = 0; i < n; i++) {
    const v = row[i], m = Math.abs(v), yy = y + (Array.isArray(dy) ? dy[i] : dy);
    let txt = '', ca = a, cc = color, va = a;
    if (v === 0) { txt = '0'; ca = va = a * E(i); cc = exColor; }
    else if (i === f) txt = (v < 0 ? '-' : '') + (m === 1 ? '' : m);
    else txt = m === 1 ? '' : String(m);
    if (txt && txt !== '-') put(`${key}c${i}`, '$' + hc('m', txt) + '$', { x: dx + CXr[i], y: yy, size, color: cc, a: ca, anchor: 'r' }); else hide(`${key}c${i}`);
    if (txt === '-') put(`${key}n${i}`, '$-$', { x: dx + CXr[i], y: yy, size, color, a, anchor: 'r' }); else hide(`${key}n${i}`);
    if (m === 1) put(`${key}o${i}`, '$1$', { x: dx + CXr[i] - (txt === '-' ? 0 : 0), y: yy, size, color: exColor, a: a * E(i), anchor: 'r' }); else hide(`${key}o${i}`);
    put(`${key}v${i}`, `$x_${i + 1}$`, { x: dx + VXl[i], y: yy, size, color: v === 0 ? exColor : color, a: va, anchor: 'l' });
    if (i < n - 1) {
      const nv = row[i + 1], earlier = row.slice(0, i + 1).some(w => w !== 0);
      const sa = nv === 0 ? a * E(i + 1) : earlier ? a : a * E(i);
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

//const E = i =>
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
// 6.1 子空间与基 —— 一个矩阵 A 贯穿到底：三列都在平面 P：x₁ + 2x₂ − x₃ = 0 上
const EPNO = '6.1';
const KPN = { 1: ['子空间的定义', 'Definition of a Subspace'], 2: ['列空间', 'Column Space Col A'], 3: ['零空间', 'Null Space Nul A'],
  4: ['子空间的基', 'Basis of a Subspace'], 5: ['求 Nul A 与 Col A 的基', 'Bases for Nul A and Col A'], 6: ['子空间的交与和、维数公式', 'Intersection, Sum & Dimension Formula'] };
const AM = [[1, 0, 1], [0, 1, 1], [1, 2, 3]];
const a1 = [1, 0, 1], a2 = [0, 1, 2], a3 = [1, 1, 3], NV = [-1, -1, 1], WV = [-2, 1, 0], E1 = [1, 0, 0];
const PROW = [1, 2, -1, 0], QROW = [1, 2, -1, -1], FLOOR = [0, 0, 1, 0];
const CA = [C.cyan, C.cyanD], CB = [C.gold, C.goldD], CC = [C.violet, C.violetD], CP_ = [C.mid, C.tone], CR = [C.red, C.redD];
const applyOp = (S, op) => { const c = S.map(r => r.slice());
  if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  return c; };
const chain = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp(s.at(-1), op)), s), [S0.map(r => r.slice())]);
const E0 = AM.map(r => [...r, 0]);
const OPS = [{ t: 'add', src: 0, tgt: 2, m: -1 }, { t: 'add', src: 1, tgt: 2, m: -2 }];
const STATES = chain(E0, OPS);
const RREF = STATES.at(-1);              // [[1,0,1,0],[0,1,1,0],[0,0,0,0]]
const isZ = r => r.slice(0, 3).every(v => v === 0);

// ── 3D：坐标轴过原点（零空间的方向有负数），平面裁在一个盒子里
const BX = [[-1.2, 2.2], [-1.2, 2.2], [-1.2, 3.4]];
function planePoly(n, d, box = BX) {
  const [X, Y, Z] = box, P = [];
  const f = p => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d;
  const cs = []; for (const x of X) for (const y of Y) for (const z of Z) cs.push([x, y, z]);
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
    const p = cs[i], q = cs[j], diff = p.filter((v, a) => v !== q[a]).length; if (diff !== 1) continue;
    const fp = f(p), fq = f(q);
    if (Math.abs(fp) < 1e-9) P.push(p);
    else if (fp * fq < 0) { const u = fp / (fp - fq); P.push(p.map((v, a) => v + (q[a] - v) * u)); }
  }
  if (P.length < 3) return [];
  const c = [0, 1, 2].map(a => P.reduce((s, p) => s + p[a], 0) / P.length);
  const nn = Math.hypot(...n), un = n.map(v => v / nn);
  let e1 = Math.abs(un[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const dt = e1[0] * un[0] + e1[1] * un[1] + e1[2] * un[2]; e1 = e1.map((v, a) => v - dt * un[a]);
  const l1 = Math.hypot(...e1); e1 = e1.map(v => v / l1);
  const e2 = [un[1] * e1[2] - un[2] * e1[1], un[2] * e1[0] - un[0] * e1[2], un[0] * e1[1] - un[1] * e1[0]];
  const ang = p => { const v = p.map((x, a) => x - c[a]); return Math.atan2(v[0] * e2[0] + v[1] * e2[1] + v[2] * e2[2], v[0] * e1[0] + v[1] * e1[1] + v[2] * e1[2]); };
  const out = []; for (const p of P.sort((a, b) => ang(a) - ang(b))) if (!out.length || Math.hypot(...p.map((v, a) => v - out.at(-1)[a])) > 1e-6) out.push(p);
  return out;
}
function endDot(p, fill, a, r = 6, bd = C.ink) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = fill; ctx.strokeStyle = bd; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); }
function cam61(k, total, o = {}) {
  if (window.__CAMO) o = { ...o, ...window.__CAMO };
  const u = seg(k, 0, total);
  // 一张图讲完后再慢慢多转一段：spin = [开始, 结束, 转多少弧度]（开始、结束都卡在拍上）
  if (o.spin) Q(o.spin[1] + 3);   // 转完停一小节再换幕
  const su = o.spin ? seg(k, Q(o.spin[0]), Q(o.spin[1])) : 0, sp = o.spin ? o.spin[2] * ease.inOutSine(su) : 0;
  const cam = camera3d({ W: 1920, H: 1080, pitch: o.pitch ?? 0.5, yaw: lerp(o.yaw0 ?? -0.5, o.yaw1 ?? -0.62, u) + sp, dist: 26,
    focal: o.f ?? 3500, target: M(o.target ?? [0.5, 0.6, 1.0]), cx: o.cx ?? 1380, cy: o.cy ?? 580 });
  TAGO = su > 0 ? { o: pr(cam, [0, 0, 0]), w: ease.inOutSine(seg(su, 0, 0.2)), rects: [] } : null;
  return cam;
}
function axes61(cam, a) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.3; ctx.beginPath();
  const sg = (p, q) => { const P = pr(cam, p), Q2 = pr(cam, q); ctx.moveTo(P[0], P[1]); ctx.lineTo(Q2[0], Q2[1]); };
  for (let i = -1; i <= 2; i++) { sg([i, -1.5, 0], [i, 2.5, 0]); sg([-1.5, i, 0], [2.5, i, 0]); }
  ctx.stroke(); ctx.restore();
  [[[-1.7, 0, 0], [2.9, 0, 0]], [[0, -1.7, 0], [0, 2.9, 0]], [[0, 0, -1.3], [0, 0, 3.7]]].forEach(([p, q]) => {
    const P = pr(cam, p), Q2 = pr(cam, q); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(P[0], P[1]); ctx.lineTo(Q2[0], Q2[1]); ctx.stroke(); ctx.restore(); });
  for (let i = -1; i <= 3; i++) for (let ax = 0; ax < 3; ax++) { if (!i || (ax < 2 && i > 2)) continue; const P = [0, 0, 0]; P[ax] = i; const p = pr(cam, P); ctx.save(); ctx.globalAlpha = a * 0.8; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, 6.283); ctx.fill(); ctx.restore(); }
  [['$x_1$', [3.25, 0, 0]], ['$x_2$', [0, 3.2, 0]], ['$x_3$', [0, 0, 4.0]]].forEach(([s, P], i) => { const p = pr(cam, P); put('ax' + i, s, { x: p[0], y: p[1], size: 34, color: C.ink, a, anchor: 'c', extra: LB }); });
  const o = pr(cam, [0, 0, 0]); ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(o[0], o[1], 6, 0, 6.283); ctx.fill(); ctx.restore();
}
/** 平面：裁在盒子里，细边 + 端点小圆点；g < 1 时从原点往外长出来 */
function plane61(cam, row, cl, a, g = 1, box = BX) {
  if (a <= 0.001 || g <= 0.001) return;
  const bx = g >= 1 ? box : box.map(([l, h]) => [l * g, h * g]);
  const poly = planePoly(row.slice(0, 3), row[3], bx); if (poly.length < 3) return;
  const q = poly.map(p => pr(cam, p));
  ctx.save(); ctx.globalAlpha = a * 0.3; ctx.fillStyle = cl[0]; ctx.beginPath(); q.forEach((p, j) => j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = a; ctx.strokeStyle = cl[1]; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
  if (g >= 1) q.forEach(p => endDot(p, cl[0], a, 5, cl[1]));
}
const add3 = (u, v) => u.map((x, i) => x + v[i]), sc3 = (c, u) => u.map(x => c * x);
function arr3(cam, v, fill, a, from = [0, 0, 0], w = 7) { if (a <= 0.001 || Math.hypot(...v.map((x, i) => x - from[i])) < 1e-3) return; arrow(pr(cam, from), pr(cam, v), fill, w, a); }
/** 影子：箭头在地面上的投影（灰线）+ 虚线连到箭头尖，看得出它悬在哪 */
function shade3(cam, v, a) {
  if (a <= 0.001 || Math.abs(v[2]) < 0.25 || Math.hypot(v[0], v[1]) < 0.3) return;
  line3(cam, [0, 0, 0], [v[0], v[1], 0], '#7F8AA8', 5, a * 0.3); line3(cam, [v[0], v[1], 0], v, '#7F8AA8', 2, a * 0.45, [6, 6]);
}
const nextTo = (key, x) => { const b = boxOf(key + 'e'); return b ? Math.max(x, b.x1 + 28) : x; };   // 术语英文后面接着写
/** 向量的小牌子：不透明白底 + 彩色边，虚线引线连到箭头 */
/** 旋转镜头时（TAGO = 原点在屏幕上的位置），标签自动放到箭头尖外侧，跟着换边 */
let TAGO = null;
function tag3(key, p, html, dx, dy, cl, a, size = 34) {
  if (a <= 0.001) { hide(key); return; }
  cue(key + '~pop', 'pop', a > 0.001);
  if (TAGO && TAGO.w > 0) { const vx = p[0] - TAGO.o[0], vy = p[1] - TAGO.o[1], L0 = Math.hypot(vx, vy) || 1, R0 = Math.max(70, Math.hypot(dx, dy)); dx = lerp(dx, vx / L0 * R0, TAGO.w); dy = lerp(dy, vy / L0 * R0, TAGO.w); }
  let x = p[0] + dx, y = p[1] + dy;
  let n = put(key, html, { x, y, size, color: cl[1], a, anchor: 'c', weight: 900 }); const [w, h] = sizeOf(n);
  if (TAGO && TAGO.w > 0) {   // 旋转时别和这一帧已经放好的标签撞上：沿外侧方向再推远一点
    const hit = (x0, y0) => TAGO.rects.some(r => Math.abs(r[0] - x0) < (r[2] + w) / 2 + 30 && Math.abs(r[1] - y0) < (r[3] + h) / 2 + 14);
    const L1 = Math.hypot(dx, dy) || 1, ux = dx / L1, uy = dy / L1;
    for (let i = 1; i <= 12 && hit(x, y); i++) { const sgn = i % 2 ? 1 : -1, m = Math.ceil(i / 2); x = p[0] + dx + ux * 22 * m - uy * 26 * m * sgn * 0.6; y = p[1] + dy + uy * 22 * m + ux * 26 * m * sgn * 0.6; }
    n = put(key, html, { x, y, size, color: cl[1], a, anchor: 'c', weight: 900 });
    TAGO.rects.push([x, y, w + 24, h + 8]);
  }
  ctx.save(); ctx.globalAlpha = a * 0.85; ctx.strokeStyle = cl[1]; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(x, y); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = cl[1]; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x - w / 2 - 12, y - h / 2 - 4, w + 24, h + 8, 10); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - w / 2 - 12, y: y - h / 2 - 4, w: w + 24, h: h + 8, inset: 2, outset: 0 });
}
function line3(cam, P, Q2, col, w, a, dash) { if (a <= 0.001) return; const p = pr(cam, P), q = pr(cam, Q2); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; if (dash) ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore(); }
/** 向量（KaTeX）：有负数时，其他格补一个看不见的负号宽度，数字竖着对齐 */
const vt = (a, cls) => { const neg = a.some(v => String(v).trim().startsWith('-')); return `\\begin{bmatrix} ${a.map((v, i) => { let s = String(v); if (neg && !s.trim().startsWith('-')) s = '\\phantom{-}' + s; return cls ? hc(cls + i, s) : s; }).join(' \\\\ ')} \\end{bmatrix}`; };
/** 左边一行公式：淡入 + 小位移（整句直接出现） */
function L(key, tx, x, y, a, o = {}) { if (!(a > 0.001)) { hide(key); return null; } return put(key, tx, { x, y, size: o.size ?? 42, color: o.color ?? C.ink, a: Math.min(1, a), weight: o.weight ?? 500, dy: (1 - Math.min(1, a)) * 12, anchor: o.anchor ?? 'l', extra: o.extra ?? '' }); }
function okMark(key, x, y, a, good = true) { if (a <= 0.001) { hide(key); return; } put(key, good ? '✓' : '✗', { x, y, size: 46, weight: 900, color: good ? C.greenD : C.redD, a, anchor: 'c' }); cue(key, good ? 'ding' : 'buzz', a > 0.02 && a < 0.6); }
function okAfter(key, line, a, good = true) { const b = boxOf(line); if (!b) { hide(key); return; } okMark(key, b.x1 + 36, (b.y0 + b.y1) / 2, a, good); }
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
function badgeP(key, x, y, a, txt = 'P', cl = CP_) {
  if (a <= 0.001) { hide(key); return; } const s = 44;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = cl[0]; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, 9); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - s / 2, y: y - s / 2, w: s, h: s, inset: 2, outset: 0 });
  put(key, `$${txt}$`, { x, y: y + 1, size: 30, weight: 900, color: '#FFFFFF', a, anchor: 'c' });
}
const fx2 = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);
const fadeNode = (key, a) => { const n = nodes.get(key); if (n && used.has(key)) n.style.opacity = Math.min(+n.style.opacity || 1, a); };

// ════════════════════════════════════════════════════════════════
// Hook：两根箭头的所有组合铺成一个平面；再平移一份
function hook(t, k) {
  bgManga();
  const MV = 9, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const cam = cam61(k, 16, { cx: lerp(980, 1330, mv), cy: 560 });
  axes61(cam, ease.outCubic(seg(k, 0, 0.3)));
  const g = ease.inOutCubic(seg(k, Q(2.4), Q(2.4) + 2.4));
  const sQ = ease.inOutCubic(seg(k, Q(7), Q(7) + 1.4));
  plane61(cam, PROW, CP_, 1, g);
  if (sQ > 0) plane61(cam, [1, 2, -1, -sQ], [C.green, C.greenD], 1);
  cue('hk-q', 'whoosh', sQ > 0 && k < Q(7) + 0.3);
  cue('hk-p', 'whoosh', g > 0 && k < Q(2.4) + 0.3);
  if (g > 0 && g < 1) { const th = g * 6.283 * 1.2, c1 = 1.4 * Math.cos(th) * g, c2 = 0.9 * Math.sin(th) * g, P = add3(sc3(c1, a1), sc3(c2, a2)); arr3(cam, P, C.red, 1, [0, 0, 0], 5); }
  const r1 = ARR(k, 0.6, 0.7), r2 = ARR(k, 1.4, 0.7);
  arr3(cam, sc3(r1, a1), CA[0], r1 > 0 ? 1 : 0); arr3(cam, sc3(r2, a2), CB[0], r2 > 0 ? 1 : 0);
  tag3('hk-a1', pr(cam, a1), '$a_1$', -64, 40, CA, r1 >= 1 ? 1 : 0); tag3('hk-a2', pr(cam, a2), '$a_2$', 62, -6, CB, r2 >= 1 ? 1 : 0);
  cue('hk-r1', 'pop', r1 > 0 && k < Q(0.6) + 0.2); cue('hk-r2', 'pop', r2 > 0 && k < Q(1.4) + 0.2);
  const mvEnd = Q(MV) + 1.6;
  const q1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), q2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '两个一模一样的平面', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: q1, dy: (1 - q1) * 20 });
  const n2 = put('hk-q2', `为什么只有一个能叫<span class="hk-key" style="color:${C.orangeD}">子空间</span>？`, { x: 168, y: 396, size: 60, weight: 900, color: C.ink, a: q2, dy: (1 - q2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 40;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '两根箭头 a₁、a₂'], [2.4, '随便拉长、缩短、相加'], [4.6, '能到的地方铺成一个平面'],
    [7, '整个平面往上抬一格'], [MV, '一样的平面，为啥只有一个叫子空间？']]);
  frame();
}

function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '6.1 子空间与基', en = 'Subspaces & Bases';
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
  say(k, [[0, '6.1，子空间与基']]);
  frame(TRANS.f);
}

// ════════════════════════════════════════════════════════════════
// 6.1.1 子空间的定义：平面 P 上任取 u、v —— 加起来、乘一个数、零，都还在 P 上
const LX = 130;
function sub(t, k) {
  bgManga();
  head('sb', '— 6.1.1', '', 1);
  const cam = cam61(k, 49, { cx: 1400 });
  axes61(cam, 1);
  plane61(cam, PROW, CP_, 1);
  L('sb-eq', `$x_1 + 2x_2 - x_3 = 0$`, LX + 60, 180, 1, { color: C.tone, size: 44 });
  badgeP('sb-P', LX + 18, 180, 1);
  const ru = ARR(k, 2.5, 0.7), rv = ARR(k, 2.5 + 1.2, 0.7);
  const S1 = 5, mvv = ease.inOutCubic(seg(k, Q(S1), Q(S1) + 1.4)), sv = RV(k, S1 + 2.2, 0.8);
  const SC = 27;
  let cdel = 1;
  if (k >= Q(SC)) { const w = seg(k, Q(SC), Q(SC) + 4.5); cdel = w < 0.5 ? lerp(1, 2, ease.inOutSine(w * 2)) : lerp(2, -1, ease.inOutSine(w * 2 - 1)); }
  const fadeSum = OUT(k, SC - 0.5, 0.5);
  shade3(cam, sc3(cdel, a1), ru); shade3(cam, a2, rv * fadeSum); shade3(cam, a3, sv * fadeSum);
  arr3(cam, sc3(ru * cdel, a1), CA[0], ru > 0 ? 1 : 0);
  arr3(cam, sc3(rv, a2), CB[0], (rv > 0 ? 1 : 0) * fadeSum);
  if (mvv > 0) { arr3(cam, add3(sc3(mvv, a1), a2), CB[0], 0.55 * fadeSum, sc3(mvv, a1), 6); }
  if (sv > 0) arr3(cam, sc3(sv, a3), C.red, fadeSum, [0, 0, 0], 8);
  // 证明用 u、v 自己的数字（u = a₁ = (1,0,1)，v = a₂ = (0,1,2)），颜色跟着各自的箭头
  const uN = ['1', '0', '1'], vN = ['0', '1', '2'];
  const uTag = k < Q(SC) ? `$u = (${uN.map((d, i) => hc('u' + i, d)).join(',\\,')})$` : `$${fx1(cdel)}\\,u$`;
  tag3('sb-u', pr(cam, sc3(cdel, a1)), uTag, cdel > 0 ? 150 : -100, cdel > 0 ? 24 : -10, CA, ru >= 1 ? 1 : 0);
  tag3('sb-v', pr(cam, a2), `$v = (${vN.map((d, i) => hc('v' + i, d)).join(',\\,')})$`, 120, -4, CB, (rv >= 1 ? 1 : 0) * fadeSum);
  tag3('sb-uv', pr(cam, a3), '$u+v$', 80, -20, CR, (sv >= 1 ? 1 : 0) * fadeSum);
  if (sv >= 1 && fadeSum > 0) endDot(pr(cam, a3), C.red, fadeSum, 9);
  const cu = d => col(CA[1], d), cv = d => col(CB[1], d);
  const SL = (key, cls) => slots(key, cls).map(q => [q.x, q.y]);
  const T0 = 9.5, T1 = 12.5, T2 = 15.5, T3 = 18.5, T4 = 21.5;
  const flA = T => Math.max(k >= Q(T) - FD ? 0.002 : 0, ease.inOutCubic(seg(k, Q(T) - 1.1, Q(T))));   // 式子的骨架跟着飞行一起浮出来
  const Y = [300, 380, 480, 560, 640], X2 = LX, keep0 = OUT(k, SC + 12, 0.5), fade1 = OUT(k, SC - 0.6, 0.5);
  L('sb-l0', `$${hc('a0', cu(uN[0]))} + 2\\cdot ${hc('a1', cu(uN[1]))} - ${hc('a2', cu(uN[2]))} = ${hc('z0', '0')}$`, X2, Y[0], flA(T0) * keep0);
  L('sb-l1', `$${hc('b0', cv(vN[0]))} + 2\\cdot ${hc('b1', cv(vN[1]))} - ${hc('b2', cv(vN[2]))} = ${hc('z1', '0')}$`, X2, Y[1], flA(T1) * fade1);
  L('sb-l2', `$(${hc('c0', cu('1'))}{+}${hc('d0', cv('0'))}) + 2(${hc('c1', cu('0'))}{+}${hc('d1', cv('1'))}) - (${hc('c2', cu('1'))}{+}${hc('d2', cv('2'))})$`, X2, Y[2], flA(T2) * fade1);
  L('sb-l3', `$= (${hc('e0', cu('1'))} + 2\\cdot ${hc('e1', cu('0'))} - ${hc('e2', cu('1'))}) + (${hc('f0', cv('0'))} + 2\\cdot ${hc('f1', cv('1'))} - ${hc('f2', cv('2'))})$`, X2, Y[3], flA(T3) * fade1);
  L('sb-l4', `$= ${hc('w0', '0')} + ${hc('w1', '0')} = 0$`, X2, Y[4], flA(T4) * fade1);
  [0, 1, 2].forEach(i => land(k, 'sb-l0', 'a' + i, SL('sb-u', 'u' + i), uN[i], T0, { size: 34, d: FD, arc: 0, silent: i > 0 }));
  [0, 1, 2].forEach(i => land(k, 'sb-l1', 'b' + i, SL('sb-v', 'v' + i), vN[i], T1, { size: 34, d: FD, arc: 0, silent: i > 0 }));
  [0, 1, 2].forEach(i => { land(k, 'sb-l2', 'c' + i, SL('sb-l0', 'a' + i), uN[i], T2, { size: 42, d: FD, arc: 0, silent: i > 0 }); land(k, 'sb-l2', 'd' + i, SL('sb-l1', 'b' + i), vN[i], T2, { size: 42, d: FD, arc: 0, silent: true }); });
  [0, 1, 2].forEach(i => { land(k, 'sb-l3', 'e' + i, SL('sb-l2', 'c' + i), uN[i], T3, { size: 42, d: FD, arc: 0, silent: i > 0 }); land(k, 'sb-l3', 'f' + i, SL('sb-l2', 'd' + i), vN[i], T3, { size: 42, d: FD, arc: 0, silent: true }); });
  land(k, 'sb-l4', 'w0', SL('sb-l0', 'z0'), '0', T4, { size: 42, d: FD, arc: 0 });
  land(k, 'sb-l4', 'w1', SL('sb-l1', 'z1'), '0', T4, { size: 42, d: FD, arc: 0, silent: true });
  [T0, T1, T2, T3, T4].forEach(T => cue('sb-wh' + T, 'whoosh', k >= Q(T) - FD && k < Q(T) - FD + 0.3));
  const CK = [[24, '加起来，还在里面'], [SC + 10.5, '乘一个数，还在里面'], [SC + 16.5, '零向量在里面']];
  CK.forEach(([k0, s], i) => { const a = A(k, k0); L('sb-c' + i, s, LX + 60, 760 + i * 66, a, { size: 38, weight: 900 }); okMark('sb-ck' + i, LX + 22, 760 + i * 66, a); });
  const mo = OUT(k, SC + 12, 0.5), M0 = SC + 6, M1 = SC + 9;
  L('sb-m0', `$(2\\cdot ${hc('g0', cu('1'))}) + 2(2\\cdot ${hc('g1', cu('0'))}) - (2\\cdot ${hc('g2', cu('1'))})$`, X2, Y[1], flA(M0) * mo);
  L('sb-m1', `$= 2\\,(${hc('h0', cu('1'))} + 2\\cdot ${hc('h1', cu('0'))} - ${hc('h2', cu('1'))}) = 2 \\cdot 0 = 0$`, X2, Y[2], flA(M1) * mo);
  [0, 1, 2].forEach(i => land(k, 'sb-m0', 'g' + i, SL('sb-l0', 'a' + i), uN[i], M0, { size: 42, d: FD, arc: 0, silent: i > 0 }));
  [0, 1, 2].forEach(i => land(k, 'sb-m1', 'h' + i, SL('sb-m0', 'g' + i), uN[i], M1, { size: 42, d: FD, arc: 0, silent: i > 0 }));
  [M0, M1].forEach(T => cue('sb-wh' + T, 'whoosh', k >= Q(T) - FD && k < Q(T) - FD + 0.3));
  const za = A(k, SC + 13.5) * OUT(k, SC + 18.7, 0.4);
  L('sb-o0', `$0 + 2\\cdot 0 - 0 = 0$`, X2, Y[0], za);
  if (za > 0) { const o = pr(cam, [0, 0, 0]); ring(o[0], o[1], 20, C.red, za); }
  const ta = A(k, SC + 19);
  term('sb-term', '子空间', 'subspace', LX, 420, ta, 'l', 52);
  L('sb-term2', '满足这三条的集合', nextTo('sb-term', LX + 200), 420, ta, { size: 36, weight: 700, color: C.ink2 });
  say(k, [[0, '先看这个平面 P：所有满足 x₁ + 2x₂ − x₃ = 0 的点'], [2.5, '在 P 上挑两个点 u 和 v'],
    [S1, '把它们加起来：v 平移到 u 的箭头尖上'], [S1 + 2.2, '和 u + v 落在哪？还在 P 上'],
    [8, '凭什么？把 u 的三个数代进方程左边'], [T0, '等于 0，所以 u 在 P 上'], [T1, 'v 也一样'], [T2 - 1.5, '再把 u + v 的三个数代进去'],
    [T3 - 1.5, '重新分组：u 那一份，加上 v 那一份'], [T4 - 1, '0 加 0，还是 0'], [T4 + 1, '换成 P 上别的两个点，每一步都一样'], [24, '第一条：加起来，跑不出去'],
    [SC, '再把 u 拉长：2 倍，再反过来，负 1 倍'], [SC + 2.5, '箭头尖始终在 P 上'], [SC + 4.5, '拿 2 倍来算：每个数都乘 2'], [M1 - 1, '把 2 提出来：2 乘 0，还是 0'], [M1 + 1, '换成别的倍数，也一样'], [SC + 10.5, '第二条：乘一个数，也跑不出去'],
    [SC + 13.5, '最后，原点代进去：0 = 0'], [SC + 16.5, '第三条：零向量在里面'],
    [SC + 19, '满足这三条的集合，就叫子空间：加、乘，永远出不去']]);
  frame();
}
const fx1 = v => { const r = Math.round(v * 10) / 10; return r === 1 ? '' : r === -1 ? '-' : r.toFixed(1); };

/** 6.1.1 反例：往上平移一格的平面 Q */
const qu = [1, 0, 2], qv = [-1, 0, 0];
function nots(t, k) {
  bgManga();
  head('nq', '— 6.1.1', '', 1);
  const cam = cam61(k, 20, { cx: 1400 });
  axes61(cam, 1);
  plane61(cam, PROW, CP_, 0.3);
  plane61(cam, QROW, [C.green, C.greenD], 1);
  L('nq-eq', `$x_1 + 2x_2 - x_3 = -1$`, LX + 60, 180, 1, { color: C.greenD, size: 44 });
  badgeP('nq-Q', LX + 18, 180, 1, 'Q', [C.green, C.greenD]);
  const oa = A(k, 1.5);
  L('nq-o', `$0 + 2\\cdot 0 - 0 = 0 \\ne -1$`, LX, 300, oa);
  okAfter('nq-x0', 'nq-o', A(k, 3), false);
  if (oa > 0) { const o = pr(cam, [0, 0, 0]); ring(o[0], o[1], 20, C.red, oa); }
  const S = 6, ru = ARR(k, S, 0.7), rv = ARR(k, S + 1, 0.7), mvv = ease.inOutCubic(seg(k, Q(S + 2.5), Q(S + 2.5) + 1.4)), sv = RV(k, S + 4.5, 0.8);
  const uv = add3(qu, qv);
  shade3(cam, qu, ru);
  arr3(cam, sc3(ru, qu), CA[0], ru > 0 ? 1 : 0); arr3(cam, sc3(rv, qv), CB[0], rv > 0 ? 1 : 0);
  if (mvv > 0) arr3(cam, add3(sc3(mvv, qu), qv), CB[0], 0.55, sc3(mvv, qu), 6);
  if (sv > 0) arr3(cam, sc3(sv, uv), C.red, 1, [0, 0, 0], 8);
  tag3('nq-u', pr(cam, qu), '$u$', 64, -14, CA, ru >= 1 ? 1 : 0); tag3('nq-v', pr(cam, qv), '$v$', -40, 44, CB, rv >= 1 ? 1 : 0);
  tag3('nq-uv', pr(cam, uv), '$u+v$', -100, -20, CR, sv >= 1 ? 1 : 0);
  if (sv >= 1) endDot(pr(cam, uv), C.red, 1, 9);
  L('nq-s0', `$(\\cdots) + (\\cdots) = (-1) + (-1) = -2 \\ne -1$`, LX, 420, A(k, S + 6.5));
  okAfter('nq-x1', 'nq-s0', A(k, S + 8), false);
  L('nq-c', 'Q 不是子空间', LX, 540, A(k, S + 10), { size: 46, weight: 900, color: C.redD });
  say(k, [[0, '再看往上平移了一格的平面 Q：右边变成 −1'], [1.5, '原点代进去：左边是 0，不等于 −1'], [3, '零向量不在 Q 上，第三条就不满足'],
    [S, 'Q 上挑两个点 u、v'], [S + 2.5, '一加'], [S + 4.5, '跑到 Q 外面去了'], [S + 6.5, '代进左边：u 那份是 −1，v 那份也是 −1，加起来 −2，不是 −1'],
    [S + 10, '所以 Q 不是子空间。子空间一定穿过原点']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.1.2 列空间：A 的三列都在 P 上，Col A 正好就是 P
const AMtex = (cls = 'c') => `A = \\begin{bmatrix} ${[0, 1, 2].map(i => [0, 1, 2].map(j => hc(`${cls}${i}${j}`, col([C.cyanD, C.goldD, C.violetD][j], AM[i][j]))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
function colsp(t, k) {
  bgManga();
  head('cs', '— 6.1.2', '', 1);
  const cam = cam61(k, 55, { cx: 1420, spin: [58, 64, 2.4] });
  axes61(cam, 1);
  plane61(cam, PROW, CP_, A(k, 19.5));
  L('cs-A', '$' + AMtex() + '$', LX, 250, A(k, 0), { size: 40 });
  const r = [ARR(k, 1.5, 0.7), ARR(k, 2.5, 0.7), ARR(k, 3.5, 0.7)];
  [a1, a2, a3].forEach((v, j) => shade3(cam, v, r[j]));
  [a1, a2, a3].forEach((v, j) => { const cl = [CA, CB, CC][j]; arr3(cam, sc3(r[j], v), cl[0], r[j] > 0 ? 1 : 0); cue('cs-r' + j, 'pop', r[j] > 0 && k < Q(1.5 + j) + 0.2); });
  tag3('cs-t0', pr(cam, a1), '$a_1$', -64, 40, CA, r[0] >= 1 ? 1 : 0); tag3('cs-t1', pr(cam, a2), '$a_2$', 62, 10, CB, r[1] >= 1 ? 1 : 0); tag3('cs-t2', pr(cam, a3), '$a_3$', 66, -24, CC, r[2] >= 1 ? 1 : 0);
  const oA = OUT(k, 12.6, 0.5);
  L('cs-ax', `$A\\mathbf{x} = x_1 ${col(C.cyanD, 'a_1')} + x_2 ${col(C.goldD, 'a_2')} + x_3 ${col(C.violetD, 'a_3')}$`, LX, 420, A(k, 5.5) * oA);
  const sw = seg(k, Q(7.5), Q(7.5) + 3.2);
  if (sw > 0 && sw < 1) { const th = sw * 6.283, c1 = 1.2 * Math.cos(th), c2 = 0.8 * Math.sin(th), P = add3(sc3(c1, a1), sc3(c2, a2)); arr3(cam, P, C.red, 1, [0, 0, 0], 5); }
  term('cs-term', '列空间', 'column space', LX, 520, A(k, 10) * oA, 'l', 48);
  L('cs-def', `$\\mathrm{Col}\\,A$ = 所有 $A\\mathbf{x}$ = $\\mathrm{Span}\\{a_1, a_2, a_3\\}$`, LX, 640, A(k, 10.8) * oA, { size: 38 });
  const CY = [430, 500, 570], CK0 = 14.5, o26 = OUT(k, 27.5, 0.5);
  [a1, a2, a3].forEach((v, j) => {
    const k0 = CK0 + j * 1.5;
    L('cs-chk' + j, `$${hc('p0', v[0])} + 2\\cdot ${hc('p1', v[1])} - ${hc('p2', v[2])} = 0$`, LX, CY[j], Math.max(0.002, ease.inOutCubic(seg(k, Q(k0) - 1, Q(k0)))) * (k >= Q(k0) - 1 ? 1 : 0) * o26);
    [0, 1, 2].forEach(i => land(k, 'cs-chk' + j, 'p' + i, slots('cs-A', `c${i}${j}`).map(q => [q.x, q.y]), String(v[i]), k0, { size: 40, d: 2, silent: i > 0 }));
    okAfter('cs-ok' + j, 'cs-chk' + j, A(k, k0 + 0.6) * o26);
  });
  L('cs-sub', '三列都在 P 上；P 是子空间，怎么组合都出不去', LX, 650, A(k, 19.5) * o26, { size: 36, weight: 900, color: C.tone });
  L('cs-in1', `$\\mathrm{Col}\\,A$ 装在 $P$ 里`, LX, 730, A(k, 21) * o26, { size: 40, weight: 900 });
  const R0 = 27.5, o41 = OUT(k, 47.5, 0.5);
  L('cs-x3', `$P$ 上任一点：$x_3 = x_1 + 2x_2$`, LX, 430, A(k, R0) * o41);
  const v3 = (a, b, c) => `\\begin{bmatrix}${a}\\\\${b}\\\\${c}\\end{bmatrix}`, c1_ = s => col(C.cyanD, s), c2_ = s => col(C.goldD, s);
  mvChain(k, 'csp', [
    { T: R0 + 2.5, a: o41, y: 570, pre: `${v3('x_1', 'x_2', 'x_3')} = `, tok: { A: 'x_1', B: 'x_2', C: 'x_1', D: '2x_2' }, f: h => v3(h.A, h.B, `${h.C} + ${h.D}`) },
    { T: R0 + 8.4, a: o41, x: LX + 440, y: 570, tok: { p: 'x_1', q: 'x_2', e0: c1_('1'), e1: c1_('0'), e2: c1_('1'), f0: c2_('0'), f1: c2_('1'), f2: c2_('2') }, f: h => `${h.p}${v3(h.e0, h.e1, h.e2)} + ${h.q}${v3(h.f0, h.f1, h.f2)}`,
      from: { p: ['A', 'C'], q: ['B', 'D'], e0: 'A', e2: 'C', f1: 'B', f2: 'D' }, br: [0, 1, 0, 1], ops: [-1] },
    { T: R0 + 13.4, a: o41, x: LX + 440, y: 722, tok: { p: 'x_1', q: 'x_2', e: c1_('a_1'), f: c2_('a_2') }, f: h => `${h.p}\\,${h.e} + ${h.q}\\,${h.f}`, from: { e: ['e0', 'e1', 'e2'], f: ['f0', 'f1', 'f2'] }, ops: [0] }], { x: LX, size: 38 });
  L('cs-in2', `$P$ 装在 $\\mathrm{Col}\\,A$ 里`, LX, 790, A(k, R0 + 15.5) * o41, { size: 40, weight: 900 });
  L('cs-eq', `$\\mathrm{Col}\\,A = P$`, LX, 430, A(k, 47.5), { size: 52, weight: 900, color: C.tone });
  const MB = 49.5, ba = A(k, MB), bb = [0, 0, 2];
  if (ba > 0) { arr3(cam, sc3(ba, bb), C.red, 1, [0, 0, 0], 7); tag3('cs-b', pr(cam, bb), '$\\mathbf{b}$', -120, 50, CR, ba >= 1 ? 1 : 0, 34); }
  L('cs-bq', `$\\mathbf{b} = ${vt([0, 0, 2])}:\\; 0 + 2\\cdot 0 - 2 = -2 \\ne 0$`, LX, 560, A(k, MB + 2), { size: 38 });
  okAfter('cs-bx', 'cs-bq', A(k, MB + 3), false);
  L('cs-bc', `$A\\mathbf{x} = \\mathbf{b}$ 无解`, LX, 690, A(k, MB + 4.5), { size: 44, weight: 900, color: C.redD });
  say(k, [[0, '现在来一个矩阵 A'], [1.5, '它的三列，画成三根箭头 a₁、a₂、a₃'], [5.5, 'A 乘 x，就是用 x 的三个数当权重，把三列组合起来'],
    [7.5, 'x 取遍所有可能，Ax 就跑遍所有组合'], [10, '所有 Ax 放在一起，叫 A 的列空间，记作 Col A'],
    [CK0, '这三列在哪？代进 P 的方程看看'], [CK0 + 1.5, '第二列'], [CK0 + 3, '第三列，全都是 0'], [19.5, '三列都在 P 上，P 又是子空间，组合来组合去都出不去'], [21, '所以 Col A 装在 P 里'],
    [R0, '反过来，P 上随便一点：x₃ = x₁ + 2x₂'], [R0 + 2.5, '把它写成向量'], [R0 + 5, '按 x₁、x₂ 拆开'], [R0 + 10, '正好是 x₁ 份 a₁，加 x₂ 份 a₂'], [R0 + 15.5, '所以 P 上每个点都在 Col A 里'],
    [47.5, '两边互相装得下：Col A 就是平面 P'],
    [MB, '那 P 外面的点呢？比如这个 b'], [MB + 2, '代进去：不等于 0，b 不在 P 上'], [MB + 4.5, '没有任何组合能到 b：Ax = b 无解。有没有解，就看 b 在不在列空间里']]);
  frame();
}

/** 6.1.2 列空间永远是子空间（任意矩阵） */
function colsub(t, k) {
  bgManga(); BIG();
  head('cu', '— 6.1.2', '', 1);
  const X = 200, Y = [400, 530, 660];
  L('cu-0', `任意矩阵 $A$：$\\mathrm{Col}\\,A$ 都是子空间`, X, 290, A(k, 0), { size: 44, weight: 900 });
  const rows = [[`$\\mathbf{0} = A\\mathbf{0}$`, '零向量就是 A 乘零'], [`$A\\mathbf{u} + A\\mathbf{v} = A(\\mathbf{u} + \\mathbf{v})$`, '两个 Ax 加起来，还是 Ax'], [`$c\\,(A\\mathbf{u}) = A(c\\,\\mathbf{u})$`, '乘一个数，还是 Ax']];
  rows.forEach(([f, d], i) => { const a = A(k, 2.5 + i * 3.5); L('cu-f' + i, f, X + 70, Y[i], a, { size: 46 }); L('cu-d' + i, d, X + 820, Y[i], a, { size: 36, weight: 700, color: C.ink2 }); okMark('cu-ok' + i, X + 14, Y[i], A(k, 3.5 + i * 3.5)); });
  say(k, [[0, '其实不只这个 A：任何矩阵的列空间，都是子空间'], [2.5, '零向量：A 乘零向量就是零'], [6, '两个 Ax 加起来：按 Ax 的线性性质，等于 A 乘 u + v'],
    [9.5, '乘一个数：c 可以挪进去，还是 Ax'], [12, '三条全满足']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.1.3 零空间：解 Ax = 0
const RY0 = [470, 570, 670];
function phase(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
function drawMat(cur, op, kk, fast, ys = RY0, eqA = 1) {
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapB(jj, fast) * B : 0, changed = op && i === op.tgt && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: ys[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys[2] + 52, 1, MG.bar);
  cur.forEach((r, i) => eqLine('eq' + i, r, ys[i], { ex: isZ(r) ? 1 : 0, a: eqA }));
}
const stepSubs = (s, SUBS) => SUBS.flatMap((L2, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L2.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });
function nul(t, k, s) {
  bgManga(); BIG();
  head('nu', '— 6.1.3', '', 1);
  const P = phase(k, s);
  if (P.intro) {
    L('nu-q', `反过来问：哪些 $\\mathbf{x}$，被 $A$ 送到 $\\mathbf{0}$？`, 140, 290, A(k, 0), { size: 44, weight: 900 });
    const ea = A(k, 2.5);
    const EXO = 1 - ease.inOutCubic(seg(k, Q(16), Q(16) + 1)), NM = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0]], Tn = n => 4.5 + n * 0.8;
    const exs = [0, 1, 2].map(i => [0, 1, 2].map(j => { const n = NM.findIndex(q => q[0] === i && q[1] === j); return n < 0 ? 0 : RV(k, Tn(n), 0.35) * EXO; }));
    E0.forEach((r, i) => eqLine('eq' + i, r, RY0[i], { ex: exs[i], a: ea }));
    NM.forEach((_, n) => cue('nu-ex' + n, 'tick', k >= Q(Tn(n)) && k < Q(Tn(n)) + 0.25));
    const FL = 14;
    E0.forEach((r, i) => r.forEach((v, j) => {
      const tk = `mx${i}_${j}`; put(tk, '$' + hc('m', fmt(v)) + '$', { x: MXX(j, v), y: RY0[i], size: 50, color: C.ink, anchor: 'c', a: k >= Q(FL) - 3 ? 1 : 0 });
      const src = j < 3 ? ctr(r[j] === 0 ? `eq${i}c${j}` : coefKey('eq' + i, r, j)) : ctr(`eq${i}k`);
      land(k, tk, 'm', src, fmt(v), FL, { d: 3, size: 50, from: r[j] === 0 || (Math.abs(r[j]) === 1 && j < 3) ? C.ink2 : C.ink, silent: !(i === 0 && j === 0), arc: 0 });
    }));
    cue('nufly', 'whoosh', k >= Q(FL) - 3 && k < Q(FL) - 2.7);
    brackets(MG.l, MG.r, RY0[0] - 52, RY0[2] + 52, A(k, FL + 0.3, 0.3), MG.bar, RV(k, FL + 0.3, 0.4));
    say(k, [[0, '刚才问的是 A 能送到哪；现在反过来问'], [2.5, 'Ax = 0，写成方程组'], [4.5, '补上省略的 1 和 0，一个一个来'], [FL - 3, '数字一起搬进增广矩阵，开始消']]);
    frame(); return;
  }
  const j = P.tail ? OPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = OPS[j], fast = s.stepBs[j] <= 8;
  const cur = rowOp('op' + j + '-', kk, STATES[j], op, RY0, fast);
  // 收尾：矩阵往右飞走，上面两个方程挪到下一幕的位置
  let m1 = 0, m2 = 0;
  if (P.tail) { m1 = ease.inCubic(seg(P.kk, 3 * B, 3 * B + 1.1)); m2 = ease.inOutCubic(seg(P.kk, 3 * B + 0.5, 3 * B + 2.1)); }
  PANELA = 1 - m1;
  if (!P.tail) drawMat(cur, op, kk, fast);
  else {
    const DX = 1300 * m1;
    RREF.forEach((r, i) => r.forEach((v, jj) => put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v) + DX, y: RY0[i], size: 50, color: C.ink, anchor: 'c' })));
    brackets(MG.l + DX, MG.r + DX, RY0[0] - 52, RY0[2] + 52, 1, MG.bar + DX);
    [0, 1].forEach(i => eqLine('eq' + i, RREF[i], lerp(RY0[i], NLY[i], m2), { dx: lerp(0, -57, m2) }));
    eqLine('eq2', RREF[2], RY0[2], { ex: 1, dx: -DX });
    const pa = A(P.kk, 0.3) * (1 - m1); ring(MG.x[0], RY0[0], 38, C.red, pa); ring(MG.x[1], RY0[1], 38, C.red, pa);
    if (m1 > 0 && m1 < 1) cue('nu-out', 'whoosh');
  }
  say(k, stepSubs(s, [[[0, '第三行减去第一行'], [4, '第一行每个数乘 −1'], [8, '一拍敲一个']], [[0, '第三行再减去两倍的第二行'], [8, '最后一行全是 0，主元在第一、二列']]]), true);
  frame();
}
const NLY = [300, 380];

/** 6.1.3 读解：移项 → x = x₃[−1,−1,1]，在 3D 里连续画出那条线；命名零空间并证明是子空间 */
function nulline(t, k) {
  bgManga();
  head('nl', '— 6.1.3', '', 1);
  const cam = cam61(k, 45, { cx: 1440, yaw0: 0.42, yaw1: 0.3, spin: [37, 43, -2.2] });
  axes61(cam, ease.outCubic(seg(k, 0, 1.2)));
  const VY = [300, 380, 460], TT = [0.8, 3.6], VX = 150, EQX = 245, KX = 300, X3X = 318;
  [0, 1].forEach(i => {
    const T = Q(TT[i]), w = ease.inOutCubic(seg(k, T, T + 1.8)), arc = -70 * Math.sin(Math.PI * w), y = VY[i];
    put(`np${i}v`, `$x_${i + 1}$`, { x: lerp(VXl[i] - 57, VX, w), y, size: 50, color: C.ink, anchor: 'l' });
    const sx = lerp(SXc[1] - 57, KX + 2, w), sy = y + arc, flip = w >= 0.5;
    put(`np${i}s`, flip ? '$-$' : '$+$', { x: sx, y: sy, size: 50, color: w > 0 && w < 1 ? C.orangeD : C.ink, anchor: 'c', k: 1 + 0.35 * tri(seg(w, 0.4, 0.6)), o: [sx, sy] });
    put(`np${i}x`, '$x_3$', { x: lerp(VXl[2] - 57, X3X, w), y: y + arc, size: 50, color: C.ink, anchor: 'l' });
    put(`np${i}q`, '$=$', { x: lerp(EQc - 57, EQX, w), y, size: 50, color: C.ink, anchor: 'c' });
    put(`np${i}k`, '$0$', { x: KXr - 57, y, size: 50, color: C.ink, anchor: 'r', a: 1 - seg(w, 0.2, 0.5) });
    cue(`np${i}a`, 'whoosh', k >= T && k < T + 0.3);
  });
  const x3a = A(k, 6.5);
  put('np2v', '$x_3$', { x: VX, y: VY[2], size: 50, color: C.ink, anchor: 'l', a: x3a }); put('np2q', '$=$', { x: EQX, y: VY[2], size: 50, color: C.ink, anchor: 'c', a: x3a }); put('np2x', '$x_3$', { x: X3X, y: VY[2], size: 50, color: C.goldD, anchor: 'l', a: x3a });
  const PF = 28, ob = OUT(k, PF - 0.5, 0.5);
  const v3 = (a, b, c) => `\\begin{bmatrix}${a}\\\\${b}\\\\${c}\\end{bmatrix}`, T1 = 10.8, SRC = [0, 1, 2].map(i => { const q = ctr(`np${i}x`), s = i < 2 ? ctr(`np${i}s`) : null; return s ? [(q[0] + s[0]) / 2, q[1]] : q; });
  const tk0 = { g0: '-x_3', g1: '-x_3', g2: '\\phantom{-}x_3' }, f0 = h => v3(h.g0, h.g1, h.g2);
  L('npc0', `$\\mathbf{x} = ${hc('R', mkTx({ tok: tk0, f: f0 }))}$`, 140, 620, Math.max(k >= Q(T1) - FD ? 0.002 : 0, ease.inOutCubic(seg(k, Q(T1) - 1.1, Q(T1)))) * ob, { size: 42 });
  if (k > Q(T1) - FD - 0.2) [0, 1, 2].forEach(i => land(k, 'npc0', 'g' + i, [SRC[i]], tk0['g' + i], T1, { size: 50, d: FD, arc: 0, silent: i > 0 }));
  mvChain(k, 'npc', [{ skip: true, tok: tk0, f: f0 },
    { T: T1 + 5, a: ob, x: 380, y: 620, tok: { c: 'x_3', m0: '-1', m1: '-1', m2: '\\phantom{-}1' }, f: h => `${h.c}\\,${v3(h.m0, h.m1, h.m2)}`, from: { c: ['g0', 'g1', 'g2'], m0: 'g0', m1: 'g1', m2: 'g2' } }], { size: 42 });
  const S0 = 17.5, ar = ARR(k, S0, 0.7);
  const u1 = ease.inOutSine(seg(k, Q(S0 + 1.5), Q(S0 + 1.5) + 2 * B)), u2 = ease.inOutSine(seg(k, Q(S0 + 3.5), Q(S0 + 3.5) + 2 * B));
  const x3 = u2 > 0 ? lerp(2.2, -1.4, u2) : lerp(1, 2.2, u1);
  if (ar > 0) {
    const lo = u2 > 0 ? Math.min(1, x3) : 1, hi = u2 > 0 ? 2.2 : x3;
    if (hi > lo + 1e-3) line3(cam, sc3(lo, NV), sc3(hi, NV), C.red, 6, 1);
    shade3(cam, sc3(x3, NV), ar);
    arr3(cam, sc3(ar * x3, NV), CC[0], 1, [0, 0, 0], 7);
    tag3('np-v', pr(cam, sc3(x3, NV)), `$x_3 = ${fx2(x3)}$`, x3 > 0 ? -120 : -30, x3 > 0 ? -24 : 70, CC, ar >= 1 ? 1 : 0, 30);
    cue('np-sw', 'whoosh', k >= Q(S0 + 1.5) && k < Q(S0 + 1.5) + 0.3);
  }
  const NA = S0 + 7;
  term('np-term', '零空间', 'null space', 140, 785, A(k, NA), 'l', 46);
  L('np-def', `$\\mathrm{Nul}\\,A$ = 所有满足 $A\\mathbf{x} = \\mathbf{0}$ 的 $\\mathbf{x}$`, nextTo('np-term', 420), 785, A(k, NA + 0.8), { size: 38 });
  L('np-p0', `$A\\mathbf{0} = \\mathbf{0}$`, 140, 560, A(k, PF), { size: 40 });
  L('np-p1', `$${vt([-1, -1, 1])} + ${vt([-2, -2, 2])} = ${vt([-3, -3, 3])} = 3 ${vt([-1, -1, 1])}$`, 140, 665, A(k, PF + 2.5), { size: 30 });
  L('np-p2', `$-2 ${vt([-1, -1, 1])} = ${vt([2, 2, -2])}$`, 690, 665, A(k, PF + 5), { size: 30 });
  okMark('np-ok0', 110, 560, A(k, PF + 1)); okAfter('np-ok1', 'np-p1', A(k, PF + 3.5)); okAfter('np-ok2', 'np-p2', A(k, PF + 6));
  say(k, [[0, '消完只剩两个方程，x₃ 是自由变量'], [0.8, '把 x₃ 移到右边：x₁ = −x₃'], [3.6, '第二个也一样：x₂ = −x₃'], [6.5, 'x₃ 自己随便取'],
    [7.6, '把解写成向量'], [T1 + 1.6, '提出 x₃：x 就是 x₃ 份的 −1、−1、1'],
    [S0, '画出来：x₃ = 1 是这根箭头'], [S0 + 1.5, 'x₃ 变大，箭头拉长'], [S0 + 3.5, '过了 0 掉头，箭头尖走过的地方连成一条线'],
    [NA, '这条过原点的线上，每个 x 都被 A 送到 0。它叫 A 的零空间，记作 Nul A'],
    [PF, '它也是子空间：零向量被送到零'], [PF + 2.5, '线上两个点：x₃ 取 1 和 2，加起来是 x₃ 取 3，还在线上'], [PF + 5, '乘一个数，比如负 2：还是这根向量的倍数'], [PF + 7, '换成线上别的点、别的倍数，每一步都一样']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.1.4 子空间的基：三根箭头拼出 P，a₃ 多余，删掉 a₂ 又不够；{a₁, a₂} 刚刚好
function basis(t, k) {
  bgManga();
  head('bs', '— 6.1.4', '', 1);
  const cam = cam61(k, 40, { cx: 1420 });
  axes61(cam, 1);
  const R2 = 11, back = 14.5, sh = ease.inOutCubic(seg(k, Q(R2), Q(R2) + 1.2)) * (1 - ease.inOutCubic(seg(k, Q(back), Q(back) + 1.2)));
  plane61(cam, PROW, CP_, 1 - sh);
  if (sh > 0) line3(cam, sc3(-1.4, a1), sc3(2.3, a1), C.cyanD, 6, sh);
  const ga = OUT(k, 7.5, 0.6), g2 = 1 - sh;
  arr3(cam, a1, CA[0], 1); arr3(cam, a2, CB[0], g2); arr3(cam, a3, CC[0], ga);
  tag3('bs-t0', pr(cam, a1), '$a_1$', -64, 40, CA, 1); tag3('bs-t1', pr(cam, a2), '$a_2$', 62, 10, CB, g2); tag3('bs-t2', pr(cam, a3), '$a_3$', 66, -24, CC, ga);
  const pg = RV(k, 2, 0.8) * OUT(k, 7.5, 0.5);
  if (pg > 0) { line3(cam, a1, add3(a1, sc3(pg, a2)), C.goldD, 3, 0.8, [8, 7]); line3(cam, a2, add3(a2, sc3(pg, a1)), C.cyanD, 3, 0.8, [8, 7]); }
  const o17 = OUT(k, 17, 0.5);
  L('bs-e', `$${col(C.violetD, 'a_3')} = ${col(C.cyanD, 'a_1')} + ${col(C.goldD, 'a_2')}$`, LX, 300, A(k, 2) * o17, { size: 44 });
  L('bs-e2', `$c_1a_1 + c_2a_2 + c_3${col(C.violetD, 'a_3')} = (c_1{+}c_3)\\,a_1 + (c_2{+}c_3)\\,a_2$`, LX, 400, A(k, 4.5) * o17, { size: 36 });
  L('bs-r', '$a_3$ 多余：拿掉，还是整个 $P$', LX, 490, A(k, 7.5) * o17, { size: 38, weight: 900, color: C.violetD });
  L('bs-r2', '再拿掉 $a_2$：只剩一条线，不够', LX, 570, A(k, R2) * o17, { size: 38, weight: 900, color: C.cyanD });
  const BA = 17;
  term('bs-term', '基', 'basis', LX, 290, A(k, BA), 'l', 56);
  L('bs-d1', '① 线性无关：没有多余的', LX + 10, 400, A(k, BA + 1.5), { size: 38, weight: 900 });
  L('bs-d2', '② 张成整个子空间：够用', LX + 10, 470, A(k, BA + 3), { size: 38, weight: 900 });
  const PF = BA + 6;
  L('bs-p0', `$c_1 ${vt([1, 0, 1])} + c_2 ${vt([0, 1, 2])} = ${vt([hc('u0', 'c_1'), hc('u1', 'c_2'), 'c_1 + 2c_2'])}$`, LX, 610, A(k, PF), { size: 36 });
  L('bs-p1', `$= \\mathbf{0} \\;\\Rightarrow\\; c_1 = 0,\\; c_2 = 0$`, LX, 740, A(k, PF + 3), { size: 38 });
  const hh = RV(k, PF + 3, 0.5); ['u0', 'u1'].forEach(c => { const q = slots('bs-p0', c)[0]; if (q) hl(q.x - 30, q.y - 22, q.x + 30, q.y + 22, C.gold, hh, 0.45); });
  okAfter('bs-ok', 'bs-p1', A(k, PF + 4.5));
  L('bs-c', `$\\{a_1, a_2\\}$ 是 $P$ 的一组基`, LX, 830, A(k, PF + 6), { size: 40, weight: 900, color: C.tone });
  say(k, [[0, '平面 P，三根箭头都能拼出它'], [2, '可是 a₃ 就是 a₁ 加 a₂'], [4.5, '所以任何用到 a₃ 的组合，都能改写成只用 a₁、a₂'],
    [7.5, 'a₃ 是多余的：拿掉它，还是整个平面'], [R2, '再拿掉 a₂ 呢？只剩一条线，不够了'], [back, '放回来'],
    [BA, '不多不少，刚好能拼出整个子空间的一组向量，叫基'], [BA + 1.5, '不多：线性无关，没有谁能被别人拼出来'], [BA + 3, '不少：能张成整个子空间'],
    [PF, '检查 a₁、a₂：组合等于 0'], [PF + 3, '看前两格：c₁、c₂ 只能是 0'], [PF + 4.5, '线性无关'], [PF + 6, '前面又证过它们能拼出 P，所以 a₁、a₂ 是 P 的一组基']]);
  frame();
}

/** 6.1.4 基里的个数一定一样：P 里任意三根向量一定线性相关 */
function bcount(t, k) {
  bgManga(); BIG();
  head('bc', '— 6.1.4', '', 1);
  const X = 160, o = OUT(k, 20, 0.5);
  L('bc-q', `基不止一组。可每组都是 <span style="color:${C.orangeD}">2</span> 根吗？`, X, 265, A(k, 0), { size: 44, weight: 900 });
  L('bc-1', `$P$ 里任取 3 根 $v_1, v_2, v_3$：每根都能用 $a_1, a_2$ 拼出来`, X, 345, A(k, 2.5), { size: 38 });
  L('bc-2', `$v_j = c_{1j}\\,a_1 + c_{2j}\\,a_2$`, X + 40, 420, A(k, 4.5), { size: 40 });
  L('bc-3', `$\\begin{bmatrix} v_1 & v_2 & v_3 \\end{bmatrix} = \\begin{bmatrix} a_1 & a_2 \\end{bmatrix} \\begin{bmatrix} c_{11} & c_{12} & c_{13} \\\\ c_{21} & c_{22} & c_{23} \\end{bmatrix}$`, X + 40, 520, A(k, 7), { size: 40 });
  L('bc-3n', `$C$：2 行 3 列`, X + 900, 520, A(k, 9), { size: 36, weight: 900, color: C.orangeD });
  L('bc-4', `$C\\mathbf{x} = \\mathbf{0}$：方程比未知数少，有自由变量 → 有非零解 $\\mathbf{x}$`, X, 620, A(k, 11), { size: 38 });
  L('bc-5', `$\\begin{bmatrix} v_1 & v_2 & v_3 \\end{bmatrix}\\mathbf{x} = \\begin{bmatrix} a_1 & a_2 \\end{bmatrix} (C\\mathbf{x}) = \\mathbf{0}$`, X, 700, A(k, 14), { size: 40 });
  L('bc-6', '3 根一定线性相关：P 里最多 2 根无关', X, 780, A(k, 17), { size: 40, weight: 900, color: C.redD });
  L('bc-7', '只有 1 根的基？同理 $a_1, a_2$ 会相关，矛盾', X, 860, A(k, 20.5), { size: 40, weight: 900 });
  say(k, [[0, '基不止一组，比如把 a₂ 换成 2a₂，照样不多不少。那每一组基，都正好 2 根吗？'], [2.5, '先证：P 里随便拿 3 根向量，一定线性相关'],
    [4.5, 'a₁、a₂ 是基，每根都能用它们拼出来，系数记下来'], [7, '写成矩阵：三根 v 排成的矩阵，等于 a₁ a₂ 乘一个系数矩阵 C'],
    [9, 'C 只有 2 行，却有 3 列'], [11, 'C x = 0：方程比未知数少，一定有自由变量，有非零解'],
    [14, '用这组 x 去组合 v：等于 a₁ a₂ 乘 C x，就是 0'], [17, '所以 3 根一定线性相关：P 里最多只有 2 根无关'],
    [20.5, '要是有一组基只有 1 根，a₁、a₂ 就都能用它拼出来，同样的道理，a₁、a₂ 会相关，矛盾'],
    [25, '所以 P 的每组基都正好 2 根。换成别的子空间、别的个数，道理一模一样']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.1.5 求 Nul A 与 Col A 的基
const RT = (cls = 'r') => `\\begin{bmatrix} ${RREF.map((r, i) => r.slice(0, 3).map((v, j) => hc(`${cls}${i}${j}`, v)).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
function bases(t, k) {
  bgManga();
  head('bb', '— 6.1.5', '', 1);
  const cam = cam61(k, 44, { cx: 1480, f: 3300, yaw0: 0.4, yaw1: 0.3 });
  axes61(cam, 1);
  const o9 = OUT(k, 9.5, 0.5);
  L('bb-n', `$\\mathrm{Nul}\\,A$：$\\mathbf{x} = x_3 ${vt([-1, -1, 1])}$`, LX, 260, A(k, 0) * o9, { size: 40 });
  L('bb-n2', `基：$\\left\\{ ${vt([-1, -1, 1])} \\right\\}$`, LX, 420, A(k, 2) * o9, { size: 40, weight: 900, color: C.violetD });
  L('bb-n3', '每个解都是它的倍数：张成；只有一根、不是 0：无关', LX, 560, A(k, 4) * o9, { size: 32, weight: 700, color: C.ink2 });
  const na = A(k, 0) * OUT(k, 9.5, 0.5);
  if (na > 0) { line3(cam, sc3(-1.4, NV), sc3(2.2, NV), C.red, 6, na); arr3(cam, NV, CC[0], na); }
  const C0 = 9.5;
  L('bb-A', '$' + AMtex('d') + '$', LX, 280, A(k, C0), { size: 40 });
  L('bb-R', `$\\to\\; ${RT()}$`, LX + 330, 280, A(k, C0 + 1), { size: 40 });
  const pv = A(k, C0 + 2.5);
  ['r00', 'r11'].forEach(c => { const q = slots('bb-R', c)[0]; if (q) ring(q.x, q.y, 24, C.red, pv, 4); });
  cue('bb-pv', 'ding', k >= Q(C0 + 2.5) && k < Q(C0 + 2.5) + 0.3);
  const pc = RV(k, C0 + 4.5, 0.6);
  [0, 1].forEach(j => { const q0 = slots('bb-A', `d0${j}`)[0], q2 = slots('bb-A', `d2${j}`)[0]; if (q0 && q2) hl(q0.x - 24, q0.y - 26, q0.x + 24, q2.y + 26, j ? C.gold : C.cyan, pc, 0.3); });
  L('bb-c', `$\\mathrm{Col}\\,A$ 的基：$\\{a_1, a_2\\}$ —— 原来 $A$ 的主元列`, LX, 440, A(k, C0 + 4.5), { size: 38, weight: 900, color: C.tone });
  const FL = C0 + 7.5, fa = A(k, FL) * OUT(k, FL + 6, 0.6), pa = A(k, C0 + 4.5);
  plane61(cam, PROW, CP_, pa * (1 - 0.6 * fa));
  shade3(cam, a1, pa * (1 - fa)); shade3(cam, a2, pa * (1 - fa));
  arr3(cam, a1, CA[0], pa); arr3(cam, a2, CB[0], pa);
  tag3('bb-t0', pr(cam, a1), '$a_1$', -64, 40, CA, pa); tag3('bb-t1', pr(cam, a2), '$a_2$', 62, 10, CB, pa);
  if (fa > 0) { plane61(cam, FLOOR, CB, fa); arr3(cam, [1, 0, 0], C.orangeD, fa, [0, 0, 0], 6); arr3(cam, [0, 1, 0], C.orangeD, fa, [0, 0, 0], 6); }
  L('bb-f', '最简形的前两列：张成地面，不是 $P$！', LX, 530, fa, { size: 36, weight: 900, color: C.goldD });
  const W0 = FL + 6.5;
  L('bb-w1', `$-a_1 - a_2 + a_3 = \\mathbf{0}$`, LX, 540, A(k, W0 + 2), { size: 38 });
  L('bb-w2', `$-r_1 - r_2 + r_3 = \\mathbf{0}$`, LX + 480, 540, A(k, W0 + 3.5), { size: 38 });
  L('bb-w3', '行变换不改解集 → 列之间的关系一模一样', LX, 630, A(k, W0 + 5), { size: 34, weight: 900, color: C.ink2 });
  L('bb-w4', `$c_1a_1 + c_2a_2 = \\mathbf{0} \\Rightarrow c_1r_1 + c_2r_2 = \\mathbf{0} \\Rightarrow c_1 = c_2 = 0$`, LX, 720, A(k, W0 + 8), { size: 36 });
  L('bb-w5', '$a_1, a_2$ 无关；$a_3 = a_1 + a_2$：拼得出整个 $\\mathrm{Col}\\,A$', LX, 810, A(k, W0 + 11), { size: 36, weight: 900, color: C.tone });
  say(k, [[0, '先拿零空间：通解就是 x₃ 份的这根向量'], [2, '它自己就是一组基'], [4, '每个解都是它的倍数，所以能张成；只有一根，又不是零，所以无关'],
    [C0, '列空间：把 A 和它的简化行阶梯形放一起'], [C0 + 2.5, '主元在第一、二列'], [C0 + 4.5, '回到原来的 A，拿它的第一、二列：a₁、a₂'],
    [FL, '为什么不直接拿最简形的列？它们是 1 0 0 和 0 1 0，张成的是地面'], [FL + 3, '地面和 P 根本不是一个平面：行变换会改变列空间'],
    [W0, '但行变换不改 Ax = 0 的解。还是刚才那个解：−1、−1、1'], [W0 + 2, '对 A 来说，就是 −a₁ − a₂ + a₃ = 0'], [W0 + 3.5, '对最简形的列 r 来说，也是同一个关系'],
    [W0 + 5, '解一样，列之间的关系就一模一样'], [W0 + 8, '最简形的两个主元列显然无关，所以 a₁、a₂ 也无关'], [W0 + 11, '其他列都能用主元列拼出来，所以原矩阵的主元列，就是列空间的基']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.1.6 子空间的交与和：P 和地面
function sumint(t, k) {
  bgManga();
  head('si', '— 6.1.6', '', 1);
  const cam = cam61(k, 50, { cx: 1460, f: 3100, spin: [49, 57, -2.6] });
  axes61(cam, 1);
  plane61(cam, PROW, CP_, 1);
  plane61(cam, FLOOR, CB, A(k, 0.5));
  badgeP('si-U', LX + 18, 200, A(k, 0), 'U'); L('si-Ud', '$= P$', LX + 60, 200, A(k, 0), { size: 40 });
  badgeP('si-W', LX + 258, 200, A(k, 0.5), 'W', CB); L('si-Wd', '$=$ 地面 $x_3 = 0$', LX + 300, 200, A(k, 0.5), { size: 40 });
  const IA = 2.5, il = RV(k, IA, 1);
  if (il > 0) line3(cam, sc3(-0.8 * il, WV), sc3(1.25 * il, WV), C.red, 7, 1);
  term('si-cap', '交', 'intersection', LX, 300, A(k, IA), 'l', 42);
  L('si-cap2', `$U \\cap W$：两边都在的点（一条线）`, nextTo('si-cap', LX + 290), 300, A(k, IA + 0.8), { size: 36 });
  const SA = 6.5, tb = [1, 1, 2.5], o17 = OUT(k, 17, 0.5);
  const su = ARR(k, SA + 1.5, 0.7), sw = ARR(k, SA + 2.5, 0.7), sb = RV(k, SA + 3.5, 0.6);
  const uu = sc3(tb[2], a1), ww = add3(tb, sc3(-1, uu));
  arr3(cam, sc3(su, uu), CA[0], (su > 0 ? 1 : 0) * o17);
  arr3(cam, add3(uu, sc3(sw, ww)), C.gold, (sw > 0 ? 1 : 0) * o17, uu, 6);
  if (sb > 0) endDot(pr(cam, tb), C.red, o17, 10);
  tag3('si-tb', pr(cam, tb), '$\\mathbf{b}$', 64, -30, CR, (sb >= 1 ? 1 : 0) * o17);
  term('si-sum', '和', 'sum', LX, 400, A(k, SA), 'l', 42);
  L('si-sum2', `$U + W$：所有 $\\mathbf{u} + \\mathbf{w}$`, LX + 290, 400, A(k, SA + 0.8), { size: 36 });
  const F0 = 25;
  L('si-s3', `$\\mathbf{b} = b_3\\,a_1 + ${vt(['b_1 - b_3', 'b_2', '0'])}$`, LX, 560, A(k, SA + 5) * o17, { size: 36 });
  L('si-s4', '任何一点都够得着：$U + W$ 是整个空间', LX, 690, A(k, SA + 8) * o17, { size: 36, weight: 900, color: C.tone });
  const oF = OUT(k, F0 - 0.3, 0.4);
  L('si-q0', `$\\mathbf{u}, \\mathbf{v}$ 都在 $U$ 和 $W$ 里 → $\\mathbf{u}{+}\\mathbf{v},\\, c\\mathbf{u}$ 也都在：交是子空间`, LX, 540, A(k, 17.5) * oF, { size: 32 });
  L('si-q1', `$(\\mathbf{u}_1{+}\\mathbf{w}_1) + (\\mathbf{u}_2{+}\\mathbf{w}_2) = (\\mathbf{u}_1{+}\\mathbf{u}_2) + (\\mathbf{w}_1{+}\\mathbf{w}_2)$`, LX, 620, A(k, 20) * oF, { size: 32 });
  L('si-q2', `$c(\\mathbf{u}{+}\\mathbf{w}) = c\\mathbf{u} + c\\mathbf{w},\\quad \\mathbf{0} = \\mathbf{0} + \\mathbf{0}$：和是子空间`, LX, 700, A(k, 22) * oF, { size: 32 });
  const fa = [A(k, F0), A(k, F0 + 2), A(k, F0 + 4)];
  if (fa[0] > 0) { arr3(cam, WV, C.red, fa[0], [0, 0, 0], 7); tag3('si-w', pr(cam, WV), '$\\mathbf{w}$', -50, 40, CR, fa[0], 30); }
  if (fa[1] > 0) { arr3(cam, a1, CA[0], fa[1]); tag3('si-a1', pr(cam, a1), '$a_1$', -64, 40, CA, fa[1], 30); }
  if (fa[2] > 0) { arr3(cam, E1, C.orange, fa[2], [0, 0, 0], 7); tag3('si-e1', pr(cam, E1), '$e_1$', 50, 56, [C.orange, C.orangeD], fa[2], 30); }
  const G0 = F0 + 9, og = OUT(k, G0 - 0.3, 0.4);
  L('si-b0', `$U \\cap W$ 的基：$\\{\\mathbf{w}\\}$`, LX, 520, fa[0] * og, { size: 36 });
  L('si-b1', `补成 $U$ 的基：$\\{\\mathbf{w}, a_1\\}$`, LX, 590, fa[1] * og, { size: 36 });
  L('si-b2', `补成 $W$ 的基：$\\{\\mathbf{w}, e_1\\}$`, LX, 660, fa[2] * og, { size: 36 });
  L('si-b3', `合起来 $\\{\\mathbf{w}, a_1, e_1\\}$：能拼出 $U + W$`, LX, 760, A(k, F0 + 6), { size: 36, weight: 900 });
  L('si-g0', `$c_1\\mathbf{w} + c_2a_1 + c_3e_1 = \\mathbf{0} \\Rightarrow c_2a_1 = -c_1\\mathbf{w} - c_3e_1$`, LX, 520, A(k, G0), { size: 32 });
  L('si-g1', `左边在 $U$，右边在 $W$ → 在交里 → $c_2a_1 = d\\,\\mathbf{w}$ → $c_2 = 0$`, LX, 590, A(k, G0 + 3), { size: 32 });
  L('si-g2', `再由 $\\{\\mathbf{w}, e_1\\}$ 无关 → $c_1 = c_3 = 0$`, LX, 660, A(k, G0 + 6), { size: 32 });
  const N0 = G0 + 9.5;
  L('si-n', `$\\underbrace{3}_{U+W} = \\underbrace{2}_{U} + \\underbrace{2}_{W} - \\underbrace{1}_{U\\cap W}$`, LX, 860, A(k, N0), { size: 42 });
  L('si-n2', `一般：$k + (p{-}k) + (q{-}k) = p + q - k$`, LX + 470, 860, A(k, N0 + 4), { size: 36, weight: 700 });
  say(k, [[0, '最后，两个子空间放一起：U 是平面 P'], [0.5, 'W 是地面'], [IA, '两边都在的点，叫交：这里是一条线'],
    [SA, '各拿一个加起来，所有能拼出的点，叫和'], [SA + 1.5, '比如这个点 b：先在 U 里走一段'], [SA + 2.5, '再在 W 里走一段，到了'],
    [SA + 5, '任何点都这样拆：先走 b₃ 份 a₁，剩下那段第三格是 0，正好在地面上'], [SA + 8, '所以 U + W 是整个空间'],
    [17.5, '交和和也都是子空间。交：两个点同时在 U 和 W 里，加起来、乘个数，也同时在两边'], [20, '和：两个和加起来，重新分组，还是一个 U 里的加一个 W 里的'], [22, '乘个数也一样，零向量就是零加零'],
    [F0, '数一数基的个数。先拿交的基：一根 w'], [F0 + 2, '往 U 里补一根，成了 U 的基'], [F0 + 4, '往 W 里补一根，成了 W 的基'], [F0 + 6, '三根合起来，能拼出 U + W'],
    [G0, '它们无关吗？设组合等于 0，把 a₁ 那项单独放一边'], [G0 + 3, '左边在 U 里，右边在 W 里，所以它在交里，只能是 w 的倍数，c₂ 只能是 0'],
    [G0 + 6, '剩下的 w、e₁ 本来就无关，系数全是 0'], [N0, '数一下：3 = 2 + 2 − 1。交的那根被 U、W 各数了一次，要减掉'],
    [N0 + 4, '一般地：交有 k 根，U 补 p − k 根，W 补 q − k 根，加起来 p + q − k']]);
  frame();
}

const EP_SCENES = { hook, title, sub, nots, colsp, colsub, nul, nulline, basis, bcount, bases, sumint };
const EP_CONT = new Set(['nulline']);
const EP_FADE = new Set(['hook>title', 'title>sub']);
const EP_NOPANEL = new Set(['hook', 'title', 'sub', 'nots', 'colsp', 'nulline', 'basis', 'bases', 'sumint']);
const EP_KPOF = { sub: 1, nots: 1, colsp: 2, colsub: 2, nul: 3, nulline: 3, basis: 4, bcount: 4, bases: 5, sumint: 6 };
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
