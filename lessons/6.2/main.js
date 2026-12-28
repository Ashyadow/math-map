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
// 6.2 维数与秩 —— 还是上一集那个 A：Col A = 平面 P，Nul A = 一条线
const EPNO = '6.2';
const KPN = { 1: ['相对于基的坐标', 'Coordinates Relative to a Basis'], 2: ['维数', 'Dimension'], 3: ['秩', 'Rank'], 4: ['秩定理', 'The Rank Theorem'],
  5: ['基定理', 'The Basis Theorem'], 6: ['行空间', 'Row Space Row A'], 7: ['行空间与列空间维数相等', 'dim Row A = dim Col A'], 8: ['四个基本子空间', 'The Four Fundamental Subspaces'] };
const AM = [[1, 0, 1], [0, 1, 1], [1, 2, 3]];
const AT = [[1, 0, 1], [0, 1, 2], [1, 1, 3]];
const a1 = [1, 0, 1], a2 = [0, 1, 2], a3 = [1, 1, 3], NV = [-1, -1, 1], NT = [-1, -2, 1];
const R1 = [1, 0, 1], R2 = [0, 1, 1], R3 = [1, 2, 3];
const PROW = [1, 2, -1, 0], ROWP = [1, 1, -1, 0];
const BB = [2, -1, 0];   // P 上的点 b = 2a₁ − a₂
const CA = [C.cyan, C.cyanD], CB = [C.gold, C.goldD], CC = [C.violet, C.violetD], CP_ = [C.mid, C.tone], CR = [C.red, C.redD], CG = [C.green, C.greenD];
const applyOp = (S, op) => { const c = S.map(r => r.slice()); c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]); return c; };
const chain = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp(s.at(-1), op)), s), [S0.map(r => r.slice())]);
const ROPS = [{ t: 'add', src: 0, tgt: 2, m: -1 }, { t: 'add', src: 1, tgt: 2, m: -2 }];
const RST = chain(AM, ROPS);                     // A 的行：最后一行变 0
const TOPS = [{ t: 'add', src: 0, tgt: 2, m: -1 }, { t: 'add', src: 1, tgt: 2, m: -1 }];
const TST = chain(AT, TOPS);                     // Aᵀ：最后一行变 0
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
// 平面 P 上的斜网格（a₁、a₂ 方向），裁在盒子里
function clipSeg(P0, d) {
  let lo = -1e9, hi = 1e9;
  for (let ax = 0; ax < 3; ax++) {
    if (Math.abs(d[ax]) < 1e-9) { if (P0[ax] < BX[ax][0] || P0[ax] > BX[ax][1]) return null; continue; }
    const t0 = (BX[ax][0] - P0[ax]) / d[ax], t1 = (BX[ax][1] - P0[ax]) / d[ax]; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
  }
  return lo < hi ? [add3(P0, sc3(lo, d)), add3(P0, sc3(hi, d))] : null;
}
function gridP(cam, a, prog = 1) {
  if (a <= 0.001) return;
  for (let c = -2; c <= 3; c++) {
    [[sc3(c, a1), a2, CB[1]], [sc3(c, a2), a1, CA[1]]].forEach(([P0, d, colr]) => {
      const sgm = clipSeg(P0, d); if (!sgm) return;
      const m = sc3(0.5, add3(sgm[0], sgm[1])), A0 = add3(m, sc3(prog, add3(sgm[0], sc3(-1, m)))), A1 = add3(m, sc3(prog, add3(sgm[1], sc3(-1, m))));
      line3(cam, A0, A1, colr, 1.6, a * 0.55);
    });
  }
}
const DIMS = (s) => `<span style="color:${C.orangeD}">${s}</span>`;

// ════════════════════════════════════════════════════════════════
// Hook：平面上的一个点，三个数 → 两个数
function hook(t, k) {
  bgManga();
  const MV = 9.5, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const cam = cam61(k, 18, { cx: lerp(980, 1360, mv), cy: 580 });
  axes61(cam, ease.outCubic(seg(k, 0, 0.3)));
  plane61(cam, PROW, CP_, ease.inOutCubic(seg(k, 0, Q(0.8))), ease.inOutCubic(seg(k, 0, Q(0.8))));
  cue('hk-p', 'whoosh', k < 0.3);
  const pb = POP(k, 1);
  if (pb) { endDot(pr(cam, BB), C.red, Math.min(1, pb), 10); }
  tag3('hk-b3', pr(cam, BB), '$(2,\\,-1,\\,0)$', 40, 70, CR, A(k, 1) * OUT(k, 8, 0.4), 32);
  cue('hk-pb', 'pop', pb > 0 && k < Q(1) + 0.2);
  const gp = ease.inOutCubic(seg(k, Q(3.5), Q(3.5) + 1.4));
  gridP(cam, gp > 0 ? 1 : 0, gp);
  cue('hk-g', 'whoosh', gp > 0 && k < Q(3.5) + 0.3);
  const w1 = ARR(k, 5.5, 0.8), w2 = ARR(k, 6.6, 0.8);
  arr3(cam, sc3(2 * w1, a1), CA[0], w1 > 0 ? 1 : 0);
  arr3(cam, add3(sc3(2, a1), sc3(-w2, a2)), CB[0], w2 > 0 ? 1 : 0, sc3(2, a1));
  tag3('hk-b2', pr(cam, BB), '$(2,\\,-1)$', 40, 70, CR, A(k, 8), 32);
  cue('hk-w1', 'pop', w1 > 0 && k < Q(5.5) + 0.2); cue('hk-w2', 'pop', w2 > 0 && k < Q(6.6) + 0.2);
  const mvEnd = Q(MV) + 1.6;
  const q1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), q2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '三个数，还是两个数？', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: q1, dy: (1 - q1) * 20 });
  const n2 = put('hk-q2', `这个平面到底是<span class="hk-key" style="color:${C.orangeD}">几维</span>的？`, { x: 168, y: 396, size: 60, weight: 900, color: C.ink, a: q2, dy: (1 - q2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 40;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '这个点在空间里要三个数：2、−1、0'], [3.5, '在平面上铺一张斜网格'],
    [5.5, '沿 a₁ 走 2 步，沿 a₂ 退 1 步'], [8, '两个数就够：2、−1'], [MV, '三个数还是两个数？']]);
  frame();
}

function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '6.2 维数与秩', en = 'Dimension & Rank';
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
  say(k, [[0, '6.2，维数与秩']]);
  frame(TRANS.f);
}

// ════════════════════════════════════════════════════════════════
// 6.2.1 相对于基的坐标
const LX = 130;
function coord(t, k) {
  bgManga();
  head('co', '— 6.2.1', '', 1);
  const cam = cam61(k, 36, { cx: 1420, spin: [36, 42, 2.4] });
  axes61(cam, 1);
  plane61(cam, PROW, CP_, 1);
  gridP(cam, 1);
  shade3(cam, sc3(2, a1), ARR(k, 2.5, 0.8)); shade3(cam, a2, 1);
  arr3(cam, a1, CA[0], 1); arr3(cam, a2, CB[0], 1);
  tag3('co-a1', pr(cam, a1), '$a_1 = (1,\\,0,\\,1)$', -250, 70, CA, 1); tag3('co-a2', pr(cam, a2), '$a_2 = (0,\\,1,\\,2)$', -40, -60, CB, 1);
  const w1 = ARR(k, 2.5, 0.8), w2 = ARR(k, 3.6, 0.8);
  arr3(cam, sc3(2 * w1, a1), CA[0], (w1 > 0 ? 1 : 0) * 0.85, [0, 0, 0], 5);
  arr3(cam, add3(sc3(2, a1), sc3(-w2, a2)), CB[0], (w2 > 0 ? 1 : 0) * 0.85, sc3(2, a1), 5);
  endDot(pr(cam, BB), C.red, 1, 10);
  tag3('co-b', pr(cam, BB), '$\\mathbf{b}$', 50, 50, CR, 1);
  L('co-B', `$P:\\ x_1 + 2x_2 - x_3 = 0$，一组基 $\\mathcal{B} = \\{a_1, a_2\\}$`, LX, 200, A(k, 0), { size: 40 });
  L('co-e', `$\\mathbf{b} = 2\\,a_1 - 1\\,a_2$`, LX, 290, A(k, 4.8), { size: 44 });
  term('co-term', '坐标', 'coordinates', LX, 400, A(k, 6.5), 'l', 46);
  L('co-c', `$[\\mathbf{b}]_{\\mathcal{B}} = ${vt([2, -1])}$`, nextTo('co-term', LX + 280), 410, A(k, 7.3), { size: 44 });
  // 怎么算：前两格直接读
  const CP = 10.5, o2 = OUT(k, 19, 0.5);
  L('co-k0', `$c_1 ${vt([1, 0, 1])} + c_2 ${vt([0, 1, 2])} = ${vt([hc('l0', 'c_1'), hc('l1', 'c_2'), 'c_1 + 2c_2'])} = ${vt([hc('r0', '2'), hc('r1', '-1'), '0'], '')}$`, LX, 590, A(k, CP) * o2, { size: 34 });
  L('co-k1', `$c_1 = ${hc('s0', '2')},\\quad c_2 = ${hc('s1', '-1')}$`, LX, 720, A(k, CP + 3) * o2, { size: 40 });
  land(k, 'co-k1', 's0', slots('co-k0', 'r0').map(q => [q.x, q.y]), '2', CP + 3, { size: 34, d: 2 });
  land(k, 'co-k1', 's1', slots('co-k0', 'r1').map(q => [q.x, q.y]), '-1', CP + 3, { size: 34, d: 2, silent: true });
  const hh = RV(k, CP + 1.5, 0.5) * o2; ['l0', 'l1'].forEach(c => { const q = slots('co-k0', c)[0]; if (q) hl(q.x - 28, q.y - 22, q.x + 28, q.y + 22, C.gold, hh, 0.45); });
  // 为什么只有一组
  const U0 = 19.5;
  L('co-u0', `$\\mathbf{b} = c_1a_1 + c_2a_2 = d_1a_1 + d_2a_2$`, LX, 580, A(k, U0), { size: 38 });
  L('co-u1', `$\\Rightarrow (c_1 - d_1)\\,a_1 + (c_2 - d_2)\\,a_2 = \\mathbf{0}$`, LX, 660, A(k, U0 + 2.5), { size: 38 });
  L('co-u2', `$a_1, a_2$ 无关 $\\Rightarrow c_1 = d_1,\\; c_2 = d_2$`, LX, 740, A(k, U0 + 5), { size: 38 });
  L('co-u3', '坐标只有一组：这正是基要“无关”的原因', LX, 830, A(k, U0 + 7.5), { size: 36, weight: 900, color: C.tone });
  say(k, [[0, '平面 P：x₁ + 2x₂ − x₃ = 0。a₁、a₂ 不多不少，正好拼出整个 P，是它的一组基。斜网格就是它们织出来的'], [2.5, '从原点沿 a₁ 走 2 步'], [3.6, '再沿 a₂ 退 1 步，到达 b'],
    [4.8, 'b 就等于 2 份 a₁ 减 1 份 a₂'], [6.5, '这两个份数排起来，叫 b 在基 B 下的坐标'],
    [CP, '怎么算？设 b = c₁a₁ + c₂a₂，左边写成一个向量'], [CP + 1.5, '前两格正好就是 c₁、c₂'], [CP + 3, '和 b 的前两格对上：c₁ = 2，c₂ = −1'],
    [U0, '坐标会不会有两组？假设有两种写法'], [U0 + 2.5, '两式相减'], [U0 + 5, 'a₁、a₂ 无关，系数只能全是 0：两组一模一样'],
    [U0 + 7.5, '所以基一定要无关：不然同一个点，会有好几个坐标']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.2.2 维数：0、1、2、3
const E3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
function dimsc(t, k) {
  bgManga();
  head('dm', '— 6.2.2', '', 1);
  const cam = cam61(k, 50, { cx: 1440, yaw0: 0.4, yaw1: 0.28, spin: [41, 47, -2.2] });
  axes61(cam, 1);
  term('dm-term', '维数', 'dimension', LX, 220, A(k, 0), 'l', 48);
  L('dm-def', `$\\dim H$ = $H$ 的基里有几根向量`, nextTo('dm-term', LX + 230), 220, A(k, 0.8), { size: 40 });
  L('dm-why', '同一个子空间，每组基根数都一样，所以这个数说得清', LX, 310, A(k, 2.5), { size: 32, weight: 700, color: C.ink2 });
  const S = [19, 22, 25, 28];
  // 为什么每组基根数一样：P 里任挑 3 根都能用 a₁、a₂ 拼 → 组合 = 0 是 2 个方程 3 个未知数 → 有非零解 → 相关；1 根只能拼一条线
  const pf = OUT(k, S[0] - 0.2, 0.5), V3 = [[1, 1, 3], [1, -1, -1], [2, 1, 4]], VC = [CR, CG, [C.ink2, C.ink]];
  { const a = A(k, 4) * pf; if (a > 0) { plane61(cam, PROW, CP_, a); arr3(cam, a1, CA[0], a); arr3(cam, a2, CB[0], a); V3.forEach((v, i) => { const r = ARR(k, 4 + 0.5 * i, 0.6) * pf; arr3(cam, sc3(r, v), VC[i][0], r > 0 ? a : 0); tag3('dm-v3' + i, pr(cam, v), `$v_${i + 1}$`, [-90, -70, 60][i], [-44, 30, -30][i], VC[i], (r >= 1 ? 1 : 0) * a, 30); }); } else V3.forEach((v, i) => hide('dm-v3' + i)); }
  { const a = A(k, 14) * pf, b = ease.inOutCubic(seg(k, Q(14), Q(14) + 1.5)); if (a > 0) line3(cam, sc3(-0.35 * b, V3[0]), sc3(1.0 * b, V3[0]), C.red, 5, a, [10, 8]); }
  const PY = [400, 480, 570, 650, 730], cv = (i, s) => col(VC[i][1], s);
  L('dm-p0', `$${cv(0, 'v_1')} = a_1 + a_2,\\;\\; ${cv(1, 'v_2')} = a_1 - a_2,\\;\\; ${cv(2, 'v_3')} = 2a_1 + a_2$`, LX, PY[0], A(k, 5.5) * pf, { size: 36 });
  L('dm-p1', `$x_1${cv(0, 'v_1')} + x_2${cv(1, 'v_2')} + x_3${cv(2, 'v_3')} = (x_1 + x_2 + 2x_3)\\,a_1 + (x_1 - x_2 + x_3)\\,a_2$`, LX, PY[1], A(k, 6.5) * pf, { size: 34 });
  L('dm-p2', `$= \\mathbf{0}$：两个括号都得是 0 → 2 个方程、3 个未知数 → 有自由变量`, LX, PY[2], A(k, 9) * pf, { size: 32 });
  L('dm-p5', `→ $P$ 的每组基都正好 2 根`, LX, PY[4] + 80, A(k, 16.5) * pf, { size: 36, weight: 900, color: C.orangeD });
  L('dm-p3', `取 $x_3 = 2$，解出 $x = (-3,\\,-1,\\,2)$：$-3${cv(0, 'v_1')} - ${cv(1, 'v_2')} + 2${cv(2, 'v_3')} = \\mathbf{0}$ → 3 根相关`, LX, PY[3], A(k, 11.5) * pf, { size: 34, color: C.orangeD });
  L('dm-p4', `只有 1 根：只能拼出一条线，铺不满 $P$`, LX, PY[4], A(k, 14) * pf, { size: 34, weight: 700 });

  const o = (i) => A(k, S[i]) * (i < 3 ? OUT(k, S[i + 1], 0.5) : 1) ;
  // 0 维：原点
  { const a = o(0); const p = pr(cam, [0, 0, 0]); ring(p[0], p[1], 22, C.red, a); }
  // 1 维：零空间那条线
  { const a = A(k, S[1]) * OUT(k, S[2], 0.5); if (a > 0) { line3(cam, sc3(-1.3, NV), sc3(2.0, NV), C.red, 6, a); arr3(cam, NV, CC[0], a); } }
  // 2 维：P
  { const a = A(k, S[2]) * OUT(k, S[3], 0.5); plane61(cam, PROW, CP_, a); if (a > 0) { arr3(cam, a1, CA[0], a); arr3(cam, a2, CB[0], a); } }
  // 3 维：整个空间
  { const a = A(k, S[3]); if (a > 0) E3.forEach((e, i) => { arr3(cam, sc3(1.4, e), [C.orange, C.green, C.violet][i], a, [0, 0, 0], 7); tag3('dm-e' + i, pr(cam, sc3(1.4, e)), `$e_${i + 1}$`, [-40, 50, 50][i], [40, 30, -10][i], [[C.orange, C.orangeD], CG, CC][i], a, 30); }); else E3.forEach((e, i) => hide('dm-e' + i)); }
  const rows = [[`$\\{\\mathbf{0}\\}$`, '只有原点：一根都不用', '0'], [`$\\mathrm{Nul}\\,A$`, '基 $\\{[-1,-1,1]\\}$', '1'], [`$P = \\mathrm{Col}\\,A$`, '基 $\\{a_1, a_2\\}$', '2'], [`$\\mathbb{R}^3$`, '基 $\\{e_1, e_2, e_3\\}$', '3']];
  rows.forEach(([n, d, v], i) => { const a = A(k, S[i]); L('dm-n' + i, n, LX, 420 + i * 80, a, { size: 40 }); L('dm-d' + i, d, LX + 300, 420 + i * 80, a, { size: 34, weight: 700, color: C.ink2 }); L('dm-v' + i, `${v} 维`, LX + 760, 420 + i * 80, a, { size: 42, weight: 900, color: C.orangeD }); });
  L('dm-e3', `$x_1e_1 + x_2e_2 + x_3e_3 = ${vt(['x_1', 'x_2', 'x_3'])}$：能拼出全部；等于 $\\mathbf{0}$ 只能全 0`, LX, 790, A(k, S[3] + 2) * OUT(k, 34, 0.5), { size: 30 });
  L('dm-f', `$\\dim \\mathrm{Nul}\\,A$ = 自由变量个数`, LX, 770, A(k, 34.5), { size: 38, weight: 900 });
  L('dm-g', `$\\dim \\mathrm{Col}\\,A$ = 主元列个数`, LX, 850, A(k, 37), { size: 38, weight: 900 });
  say(k, [[0, '一个子空间的基里有几根向量，就叫它的维数'], [2.5, '为什么每组基根数都一样？拿 P 来看'], [4, 'P 里随便挑 3 根，都能用 a₁、a₂ 拼出来'], [6.5, '把它们组合起来，按 a₁、a₂ 重新分组'], [9, '要等于 0：两个方程、三个未知数，一定有自由变量'], [11.5, '所以有不全是 0 的解，3 根一定相关'], [14, '只有 1 根呢？只能拼出一条线，铺不满 P'], [16.5, '所以 P 的每组基都正好 2 根。换成别的子空间，道理一样'],
    [S[0], '只有原点的子空间：一根都不用，0 维'], [S[1], '零空间那条线：基只有一根，1 维'], [S[2], '平面 P：基 a₁、a₂ 两根，2 维'], [S[3], '整个空间：e₁、e₂、e₃ 三根，3 维'],
    [S[3] + 2, '为什么它们是基？任何 x 都是 x₁e₁ + x₂e₂ + x₃e₃，而组合等于 0 只能三个数全是 0'],
    [34.5, '解 Ax = 0 时，每个自由变量带出一根基向量，所以零空间的维数 = 自由变量个数'], [37, '列空间的基是主元列，所以列空间的维数 = 主元列个数']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.2.3 秩 + 6.2.4 秩定理
const RREFA = RST.at(-1).map((r, i) => i === 2 ? r : r);   // [[1,0,1],[0,1,1],[0,0,0]]
const mtx = (rows, cls) => `\\begin{bmatrix} ${rows.map((r, i) => r.map((v, j) => hc(`${cls}${i}${j}`, v)).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
function rank(t, k) {
  bgManga(); BIG();
  const TH = 9;
  head('rk', k < Q(TH) ? '— 6.2.3' : '— 6.2.4', '', 1);
  L('rk-A', `$A = ${mtx(AM, 'a')} \\;\\to\\; ${mtx(RREFA, 'r')}$`, 160, 400, A(k, 0), { size: 50 });
  const pv = A(k, 1);
  ['r00', 'r11'].forEach(c => { const q = slots('rk-A', c)[0]; if (q) ring(q.x, q.y, 30, C.red, pv, 5); });
  cue('rk-pv', 'ding', k >= Q(1) && k < Q(1) + 0.3);
  term('rk-term', '秩', 'rank', 1000, 300, A(k, 2.5), 'l', 56);
  L('rk-d', `$\\mathrm{rank}\\,A = \\dim \\mathrm{Col}\\,A$ = 主元个数 = ${DIMS('2')}`, 1000, 420, A(k, 3.3), { size: 40 });
  // 秩定理：每一列要么主元，要么自由
  const lab = [['主元', C.redD], ['主元', C.redD], ['自由', C.goldD]];
  lab.forEach(([s, c], j) => { const q = slots('rk-A', `r2${j}`)[0]; if (q) L('rk-l' + j, s, q.x, q.y + 90, A(k, TH + j * 1), { size: 34, weight: 900, color: c, anchor: 'c' }); });
  const fq = slots('rk-A', 'r02')[0], fq2 = slots('rk-A', 'r22')[0];
  if (fq && fq2) hl(fq.x - 26, fq.y - 30, fq.x + 26, fq2.y + 30, C.gold, RV(k, TH + 2, 0.5), 0.35);
  L('rk-t', `$\\mathrm{rank}\\,A + \\dim \\mathrm{Nul}\\,A = n$`, 1000, 560, A(k, TH + 4), { size: 46 });
  L('rk-t2', `$${hc('p', '2')} + ${hc('q', '1')} = ${hc('n', '3')}$`, 1000, 660, A(k, TH + 6.5), { size: 46 });
  L('rk-t3', '（$n$ = 列数）', 1500, 560, A(k, TH + 4), { size: 32, weight: 700, color: C.ink2 });
  L('rk-pf', '每一列：要么主元，要么自由，不重不漏', 1000, 780, A(k, TH + 9), { size: 36, weight: 900, color: C.tone });
  L('rk-pf2', '主元列个数 = 秩，自由变量个数 = 零空间维数', 1000, 840, A(k, TH + 11), { size: 32, weight: 700, color: C.ink2 });
  say(k, [[0, '还是这个 A，和它的简化行阶梯形'], [1, '两个主元'], [2.5, '列空间的维数，有个专门的名字：秩'], [3.3, 'rank A = 主元个数 = 2'],
    [TH, '再给每一列贴个标签：第一列有主元'], [TH + 1, '第二列有主元'], [TH + 2, '第三列没有，它对应自由变量'],
    [TH + 4, '秩，加上零空间的维数，等于列数 n：这叫秩定理'], [TH + 6.5, '这里：2 + 1 = 3'],
    [TH + 9, '为什么？每一列要么是主元列，要么对应一个自由变量，不重不漏'], [TH + 11, '主元列数出秩，自由变量数出零空间的维数，加起来正好是列数'],
    [TH + 14, '好处是：只要知道秩，不用解方程，就知道解集有多少维']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.2.5 基定理：P 是 2 维，a₁、a₃ 无关 → 自动张成 P
function basisthm(t, k) {
  bgManga();
  head('bt', '— 6.2.5', '', 1);
  const cam = cam61(k, 40, { cx: 1440, spin: [30, 36, 2.4] });
  axes61(cam, 1);
  const g = ease.inOutCubic(seg(k, Q(6), Q(6) + 2.4));
  plane61(cam, PROW, CP_, g > 0 ? 1 : 0, g);
  if (g > 0 && g < 1) { const th = g * 6.283 * 1.2, c1 = 1.1 * Math.cos(th) * g, c3 = 0.6 * Math.sin(th) * g; arr3(cam, add3(sc3(c1, a1), sc3(c3, a3)), C.red, 1, [0, 0, 0], 5); }
  cue('bt-g', 'whoosh', g > 0 && k < Q(6) + 0.3);
  const r = [ARR(k, 3, 0.7), ARR(k, 3.6, 0.7)];
  shade3(cam, a1, r[0]); shade3(cam, a3, r[1]);
  arr3(cam, sc3(r[0], a1), CA[0], r[0] > 0 ? 1 : 0); arr3(cam, sc3(r[1], a3), CC[0], r[1] > 0 ? 1 : 0);
  tag3('bt-a1', pr(cam, a1), '$a_1$', -64, 40, CA, r[0] >= 1 ? 1 : 0); tag3('bt-a3', pr(cam, a3), '$a_3$', 66, -24, CC, r[1] >= 1 ? 1 : 0);
  term('bt-term', '基定理', 'the basis theorem', LX, 210, A(k, 0), 'l', 44);
  L('bt-s1', `$p$ 维子空间里：$p$ 根无关 → 自动张成`, LX + 10, 300, A(k, 0.8), { size: 36, weight: 900 });
  L('bt-s2', `$\\phantom{p\\ 维子空间里：}p$ 根张成 → 自动无关`, LX + 10, 360, A(k, 1.6), { size: 36, weight: 900 });
  const oE = OUT(k, 10.5, 0.5);
  L('bt-x0', `$c_1 ${vt([1, 0, 1])} + c_3 ${vt([1, 1, 3])} = \\mathbf{0}$：第二格 $c_3 = 0$，再 $c_1 = 0$`, LX, 480, A(k, 3.6) * oE, { size: 32 });
  L('bt-x1', `$\\dim P = 2$，两根无关 → 自动拼出整个 $P$`, LX, 590, A(k, 6) * oE, { size: 36, weight: 900, color: C.tone });
  const P0 = 11;
  L('bt-p0', `若拼不满：$P$ 里有 $\\mathbf{v}$ 不在 $\\mathrm{Span}\\{a_1, a_3\\}$`, LX, 470, A(k, P0), { size: 34 });
  L('bt-p1', `$c_1a_1 + c_3a_3 + c\\,\\mathbf{v} = \\mathbf{0}$：$c \\ne 0$ 则 $\\mathbf{v}$ 能被拼出，矛盾`, LX, 540, A(k, P0 + 2.5), { size: 34 });
  L('bt-p2', `$\\Rightarrow c = 0 \\Rightarrow c_1 = c_3 = 0$：3 根无关`, LX, 610, A(k, P0 + 5), { size: 34 });
  L('bt-p3', '可 2 维的 P 里最多 2 根无关：矛盾', LX, 680, A(k, P0 + 7.5), { size: 34, weight: 900, color: C.redD });
  L('bt-q0', '张成却相关：删掉多余的一根，照样张成', LX, 770, A(k, P0 + 10), { size: 34 });
  L('bt-q1', '→ 基不到 $p$ 根：矛盾', LX, 840, A(k, P0 + 12.5), { size: 34, weight: 900, color: C.redD });
  say(k, [[0, '最后一条关于基的定理：基定理'], [0.8, '在 p 维的子空间里，拿 p 根无关的向量，它们自动就能张成整个子空间'], [1.6, '反过来，p 根能张成的，自动无关'],
    [3, '比如 P 里的 a₁ 和 a₃'], [3.6, '它们无关：看第二格，c₃ 只能是 0，接着 c₁ 也是 0'], [6, 'P 是 2 维，两根无关，自动铺满整个 P'],
    [P0, '为什么？假设铺不满，P 里就有一根 v 拼不出来'], [P0 + 2.5, '把 v 加进去，设组合为 0：要是 v 的系数不是 0，v 就能被拼出来，矛盾'],
    [P0 + 5, '所以 v 的系数是 0，另外两个也只能是 0：三根无关'], [P0 + 7.5, '可 2 维的 P 里最多只有 2 根无关，矛盾'],
    [P0 + 10, '另一半：p 根能张成却相关，就能删掉多余的一根，照样张成'], [P0 + 12.5, '一直删到无关，基就不到 p 根，和维数矛盾'],
    [P0 + 15, '所以只要个数对上维数，无关、张成，只用验证一个']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.2.6 行空间：行变换不改变行空间
const MGR = { x: [1340, 1460, 1580], bar: 0, l: 1275, r: 1645 };
const RY0 = [470, 570, 670];
function phase(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
const stepSubs = (s, SUBS) => SUBS.flatMap((L2, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L2.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });
function drawRows(cur, op, kk, fast, labels = true) {
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapB(jj, fast) * B : 0, changed = op && i === op.tgt && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: RY0[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), RY0[i]] });
  }));
  brackets(MG.l, MG.r, RY0[0] - 52, RY0[2] + 52, 1, 0);
  if (labels) cur.forEach((r, i) => put('rl' + i, `$r_${i + 1}$`, { x: MG.l - 50, y: RY0[i], size: 40, color: C.greenD, anchor: 'c' }));
}
function rowsp(t, k, s) {
  bgManga(); BIG(); MG = MGR;
  head('rs', '— 6.2.6', '', 1);
  const P = phase(k, s);
  term('rs-term', '行空间', 'row space', 160, 290, 1, 'l', 46);
  L('rs-d', `$\\mathrm{Row}\\,A = \\mathrm{Span}\\{r_1, r_2, r_3\\}$：每一行看成一根向量`, 160, 380, P.intro ? A(k, 1) : 1, { size: 36 });
  if (P.intro) {
    drawRows(AM, null, 0, true);
    say(k, [[0, '把 A 的每一行，也看成一根向量'], [1, '这三根的所有组合，叫 A 的行空间，记作 Row A'], [4, '行变换会不会改变它？消一下看看']]);
    frame(); MG = MG3; return;
  }
  const j = P.tail ? ROPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = ROPS[j];
  const cur = rowOp('ro' + j + '-', kk, RST[j], op, RY0, true);
  drawRows(cur, op, kk, true);
  if (P.tail) {
    const T = P.kk;
    L('rs-p0', '新的行 = 旧的行的组合 → 行空间不会变大', 160, 500, A(T, 0.3), { size: 34 });
    L('rs-p1', '行变换能倒回去 → 也不会变小', 160, 570, A(T, 2.8), { size: 34 });
    L('rs-p2', '行空间一点没变', 160, 640, A(T, 5.3), { size: 36, weight: 900, color: C.tone });
    const bz = RV(T, 8, 0.5); [0, 1].forEach(i => hl(MG.x[0] - 46, RY0[i] - 34, MG.x[2] + 46, RY0[i] + 34, C.green, bz, 0.25));
    L('rs-b', `非零行 $\\{[1,0,1],\\,[0,1,1]\\}$：$\\mathrm{Row}\\,A$ 的基`, 160, 740, A(T, 8), { size: 34, weight: 900, color: C.greenD });
    L('rs-i', `$c_1[1,0,1] + c_2[0,1,1] = [${hc('u', 'c_1')},\\, ${hc('v', 'c_2')},\\, c_1{+}c_2] = \\mathbf{0} \\Rightarrow c_1 = c_2 = 0$`, 160, 820, A(T, 10.5), { size: 32 });
    L('rs-n', '和列空间相反：这次可以直接拿阶梯形的行', 160, 500, 0);
  }
  say(k, stepSubs(s, [[[0, '第三行减去第一行']], [[0, '再减去两倍的第二行'],
    [8, '每一步，新的行都是旧的行加加减减，所以行空间不会多出东西'], [8 + 2.8 / B, '行变换又能倒回去，所以也不会少东西'], [8 + 5.3 / B, '行空间一点没变'],
    [8 + 8 / B, '阶梯形里不是零的行，就是行空间的基：和列空间相反，这次可以直接拿阶梯形的行'], [8 + 10.5 / B, '它们无关：看主元那两格，系数只能是 0']]]), true);
  frame(); MG = MG3;
}

// ════════════════════════════════════════════════════════════════
// 6.2.7 dim Row A = dim Col A
function rowcol(t, k) {
  bgManga(); BIG();
  head('rc', '— 6.2.7', '', 1);
  L('rc-M', `$${mtx(RREFA, 'r')}$`, 300, 520, 1, { size: 64 });
  const pv = A(k, 0);
  ['r00', 'r11'].forEach(c => { const q = slots('rc-M', c)[0]; if (q) ring(q.x, q.y, 36, C.red, pv, 5); });
  // 每个主元：占一行（绿），也占一列（蓝）
  const rb = RV(k, 2, 0.6) * OUT(k, 7, 0.5), cb = RV(k, 4.5, 0.6) * OUT(k, 7, 0.5);
  [0, 1].forEach(i => { const q0 = slots('rc-M', `r${i}0`)[0], q2 = slots('rc-M', `r${i}2`)[0]; if (q0 && q2) hl(q0.x - 36, q0.y - 36, q2.x + 36, q0.y + 36, C.green, rb, 0.25); });
  [0, 1].forEach(j => { const q0 = slots('rc-M', `r0${j}`)[0], q2 = slots('rc-M', `r2${j}`)[0]; if (q0 && q2) hl(q0.x - 30, q0.y - 40, q0.x + 30, q2.y + 40, C.cyan, cb, 0.3); });
  L('rc-1', `$\\dim \\mathrm{Row}\\,A$ = 非零行个数 = 主元个数`, 860, 380, A(k, 2), { size: 40, color: C.greenD });
  L('rc-1b', '每个非零行，正好有一个主元', 860, 440, A(k, 2.8), { size: 32, weight: 700, color: C.ink2 });
  L('rc-2', `$\\dim \\mathrm{Col}\\,A$ = 主元列个数 = 主元个数`, 860, 540, A(k, 4.5), { size: 40, color: C.cyanD });
  L('rc-3', `$\\dim \\mathrm{Row}\\,A = \\dim \\mathrm{Col}\\,A = \\mathrm{rank}\\,A$`, 860, 660, A(k, 7.5), { size: 44, weight: 900 });
  L('rc-4', `$A^T$ 的列就是 $A$ 的行：$\\mathrm{Col}\\,A^T = \\mathrm{Row}\\,A$`, 860, 770, A(k, 10.5), { size: 36 });
  L('rc-5', `$\\Rightarrow\\; \\mathrm{rank}\\,A^T = \\mathrm{rank}\\,A$`, 860, 840, A(k, 13), { size: 40, weight: 900, color: C.tone });
  say(k, [[0, '行空间和列空间：一个装行，一个装列，维数会一样吗？'], [2, '行空间的维数：阶梯形里非零行的个数'], [2.8, '每个非零行，正好有一个主元'],
    [4.5, '列空间的维数：主元列的个数，每个主元也正好占一列'], [7.5, '数的是同一批主元，所以两个维数相等，都等于秩'],
    [10.5, '转置一下：A 转置的列，就是 A 的行'], [13, '所以 A 转置的秩，等于 A 的秩']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
// 6.2.8 第四个子空间：Nul Aᵀ（快速消一遍）
const ETA = AT.map(r => [...r, 0]), ETST = chain(ETA, TOPS);
function drawMatE(cur, op, kk, fast) {
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapB(jj, fast) * B : 0, changed = op && i === op.tgt && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: RY0[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), RY0[i]] });
  }));
  brackets(MG.l, MG.r, RY0[0] - 52, RY0[2] + 52, 1, MG.bar);
  cur.forEach((r, i) => eqLine('eq' + i, r, RY0[i], { ex: r.slice(0, 3).every(v => v === 0) ? 1 : 0 }));
}
function nulT(t, k, s) {
  bgManga(); BIG();
  head('nt', '— 6.2.8', '', 1);
  const P = phase(k, s);
  if (P.intro) {
    L('nt-q', `还差一个：$A^T\\mathbf{x} = \\mathbf{0}$ 的解，$\\mathrm{Nul}\\,A^T$`, 140, 290, A(k, 0), { size: 42, weight: 900 });
    drawMatE(ETA, null, 0, true);
    say(k, [[0, '还差一个子空间：A 转置的零空间'], [2, 'A 转置的方程组，直接消']]);
    frame(); return;
  }
  const j = P.tail ? TOPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = TOPS[j];
  const cur = rowOp('nt' + j + '-', kk, ETST[j], op, RY0, true);
  drawMatE(cur, op, kk, true);
  if (P.tail) {
    // 读解：移项变号（越过等号的一瞬间变号、闪一下），再写 x₃ = x₃，然后写成向量、提出 x₃。全部按拍：B = 一拍
    const T = P.kk, bt = b => b * B, W = (b0, nb) => ease.inOutCubic(seg(T, bt(b0), bt(b0 + nb)));
    const RX = EQc + 52;
    const mv = [W(1, 4), W(7, 4)];
    [0, 1].forEach(i => {
      const w = mv[i], y = RY0[i], arc = -64 * Math.sin(Math.PI * w), flip = w >= 0.5;
      hide(`eq${i}s1`); hide(`eq${i}v2`); hide(`eq${i}c2`); hide(`eq${i}k`); hide(`eq${i}o2`);
      const x3x = i === 0 ? RX + 24 : RX + 50;
      put(`ntm${i}s`, flip ? '$-$' : '$+$', { x: lerp(SXc[1], RX, w), y: y + arc, size: 50, color: w > 0 && w < 1 ? C.orangeD : C.ink, anchor: 'c', k: 1 + 0.45 * tri(seg(w, 0.4, 0.6)), o: [lerp(SXc[1], RX, w), y + arc] });
      if (i === 1) put('ntm1c', '$2$', { x: lerp(CXr[2], RX + 48, w), y: y + arc, size: 50, color: C.ink, anchor: 'r' });
      put(`ntm${i}x`, '$x_3$', { x: lerp(VXl[2], x3x, w), y: y + arc, size: 50, color: C.ink, anchor: 'l' });
      put(`ntm${i}k`, '$0$', { x: KXr, y, size: 50, color: C.ink, anchor: 'r', a: 1 - seg(w, 0.15, 0.45) });
      cue(`ntm${i}a`, 'whoosh', T >= bt(i ? 7 : 1) && T < bt(i ? 7 : 1) + 0.3);
      cue(`ntm${i}f`, 'pop', w >= 0.5);
    });
    const r3 = ease.outCubic(seg(T, bt(12), bt(12.5)));
    if (r3 > 0) { if (r3 < 1) eqLine('eq2', [0, 0, 0, 0], RY0[2], { ex: 1, a: 1 - r3 }); else ['c0','c1','c2','n0','n1','n2','o0','o1','o2','v0','v1','v2','s0','s1','q','k'].forEach(x => hide('eq2' + x)); put('ntm2v', '$x_3$', { x: VXl[0], y: RY0[2], size: 50, color: C.ink, anchor: 'l', a: r3 }); put('ntm2q', '$=$', { x: EQc, y: RY0[2], size: 50, color: C.ink, anchor: 'c', a: r3 }); put('ntm2x', '$x_3$', { x: RX + 24, y: RY0[2], size: 50, color: C.goldD, anchor: 'l', a: r3 }); }
    cue('ntm2', 'pop', r3 > 0);
    const CY = 818, f1 = W(15, 4), f2 = W(21, 4);
    const n1 = L('nt-c1', `$\\mathbf{x} = ${vt([hc('g0', '-x_3'), hc('g1', '-2x_3'), hc('g2', 'x_3')])}$`, 150, CY, Math.max(T >= bt(15) ? 0.002 : 0, ease.inOutCubic(seg(T, bt(17), bt(19)))), { size: 36 });
    const mid = (a, b, d) => { const p = boxOf(a), q = boxOf(b); return p && q ? (p.x0 + q.x1) / 2 : d; };
    const SRC = [[mid('ntm0s', 'ntm0x', RX + 29), RY0[0]], [mid('ntm1s', 'ntm1x', RX + 42), RY0[1]], [mid('ntm2x', 'ntm2x', RX + 49), RY0[2]]], TX = ['-x_3', '-2x_3', 'x_3'];
    if (n1) [0, 1, 2].forEach(i => { const sl = slots('nt-c1', 'g' + i)[0]; if (!sl) return; sl.el.style.visibility = f1 >= 1 ? 'visible' : 'hidden';
      if (f1 > 0 && f1 < 1) put('ntf' + i, '$' + TX[i] + '$', { x: lerp(SRC[i][0], sl.x, f1), y: lerp(SRC[i][1], sl.y, f1), size: lerp(50, 36, f1), color: i === 2 ? C.goldD : C.ink, anchor: 'c', layer: 1 }); else hide('ntf' + i); });
    cue('ntf', 'whoosh', T >= bt(15) && T < bt(15) + 0.3);
    const n2 = L('nt-c2', `$= ${hc('h', 'x_3')}\\, ${vt([-1, -2, 1])}$`, 430, CY, Math.max(T >= bt(21) ? 0.002 : 0, ease.inOutCubic(seg(T, bt(23), bt(25)))), { size: 36 });
    if (n2) { const hs = slots('nt-c2', 'h')[0]; if (hs) { hs.el.style.visibility = f2 >= 1 ? 'visible' : 'hidden';
      [0, 1, 2].forEach(i => { const sl = slots('nt-c1', 'g' + i)[0]; if (sl && f2 > 0 && f2 < 1) put('ntg' + i, '$x_3$', { x: lerp(sl.x + sl.w / 2 - 14, hs.x, f2), y: lerp(sl.y, hs.y, f2), size: 36, color: C.ink, anchor: 'c', layer: 1, a: i === 0 ? 1 : 1 - seg(f2, 0.6, 0.9) }); else hide('ntg' + i); }); } }
    cue('ntg', 'whoosh', T >= bt(21) && T < bt(21) + 0.3);
  }
  say(k, stepSubs(s, [[[0, '第三行减去第一行']], [[0, '再减去第二行'], [9, '把 x₃ 移到右边：x₁ = −x₃'], [15, '第二行也一样：x₂ = −2x₃'], [20, 'x₃ 自己随便取'], [23, '写成向量'], [29, '提出 x₃：又是一条过原点的线']]]), true);
  frame();
}

/** 6.2.8 四个基本子空间：输入那边、输出那边 */
function four(t, k) {
  bgManga();
  head('fo', '— 6.2.8', '', 1);
  const FSP = window.__CAMO && window.__CAMO.fsp != null ? window.__CAMO.fsp : ease.inOutSine(seg(k, Q(20), Q(28)));
  const camL = camera3d({ W: 1920, H: 1080, pitch: 0.45, yaw: lerp(0.35, 0.25, seg(k, 0, 30)) + FSP * ((window.__CAMO && window.__CAMO.fl) ?? -2.4), dist: 26, focal: 2300, target: M([0.4, 0.4, 0.9]), cx: 520, cy: 570 });
  const camR = camera3d({ W: 1920, H: 1080, pitch: 0.45, yaw: lerp(-1.15, -1.25, seg(k, 0, 30)) + FSP * ((window.__CAMO && window.__CAMO.fr) ?? -2.4), dist: 26, focal: 2300, target: M([0.4, 0.4, 0.9]), cx: 1400, cy: 575 });
  // 中间一道细线分开两边
  ctx.save(); ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.setLineDash([10, 8]); ctx.beginPath(); ctx.moveTo(960, 230); ctx.lineTo(960, 900); ctx.stroke(); ctx.restore();
  reg({ kind: 'seg', x0: 960, y0: 230, x1: 960, y1: 900, w: 4 });
  L('fo-L', `输入：$\\mathbf{x}$ 住在 $\\mathbb{R}^{${hc('n', 'n')}}$（$n = 3$）`, 480, 190, A(k, 0), { size: 36, weight: 900, anchor: 'c' });
  L('fo-R', `输出：$A\\mathbf{x}$ 住在 $\\mathbb{R}^{m}$（$m = 3$）`, 1440, 190, A(k, 0.8), { size: 36, weight: 900, anchor: 'c' });
  axes61(camL, A(k, 0));
  // axes61 用固定 key，右边的轴标签单独画
  const ar = A(k, 0.8);
  if (ar > 0) {
    [[[-1.7, 0, 0], [2.9, 0, 0]], [[0, -1.7, 0], [0, 2.9, 0]], [[0, 0, -1.3], [0, 0, 3.7]]].forEach(([p, q]) => line3(camR, p, q, C.ink, 3.5, ar));
    [['$x_1$', [3.25, 0, 0]], ['$x_2$', [0, 3.2, 0]], ['$x_3$', [0, 0, 4.0]]].forEach(([s, P], i) => { const p = pr(camR, P); put('axR' + i, s, { x: p[0], y: p[1], size: 34, color: C.ink, a: ar, anchor: 'c', extra: LB }); });
  }
  const S = [2, 5, 8, 11];
  const ga = [A(k, S[0]), A(k, S[1]), A(k, S[2]), A(k, S[3])];
  plane61(camL, ROWP, CG, ga[0]);
  if (ga[1] > 0) line3(camL, sc3(-1.3, NV), sc3(2.0, NV), C.red, 6, ga[1]);
  plane61(camR, PROW, CP_, ga[2]);
  if (ga[3] > 0) line3(camR, sc3(-1.1, NT), sc3(1.6, NT), C.violetD, 6, ga[3]);
  const tags = [['$\\mathrm{Row}\\,A$：$r = 2$ 维', 200, 300, CG], ['$\\mathrm{Nul}\\,A$：$n - r = 1$ 维', 200, 860, CR], ['$\\mathrm{Col}\\,A$：$r = 2$ 维', 1120, 300, CP_], ['$\\mathrm{Nul}\\,A^T$：$m - r = 1$ 维', 1120, 860, CC]];
  tags.forEach(([h, x, y, cl], i) => { const a = ga[i]; if (a <= 0.001) { hide('fo-t' + i); return; } const n = put('fo-t' + i, h, { x, y, size: 34, weight: 900, color: cl[1], a }); const [w, hh] = sizeOf(n); ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = cl[1]; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x - 14, y - hh / 2 - 6, w + 28, hh + 12, 10); ctx.fill(); ctx.stroke(); ctx.restore(); reg({ kind: 'rect', x: x - 14, y: y - hh / 2 - 6, w: w + 28, h: hh + 12, inset: 2, outset: 0 }); });
  L('fo-sL', `$2 + 1 = 3 = n$`, 620, 860, A(k, 14), { size: 38, weight: 900, color: C.orangeD });
  L('fo-sR', `$2 + 1 = 3 = m$`, 1560, 860, A(k, 15.5), { size: 38, weight: 900, color: C.orangeD });
  say(k, [[0, '最后，把一个矩阵的四个子空间放在一起。左边是 x 住的地方'], [0.8, '右边是 Ax 住的地方'],
    [S[0], '输入这边：行空间，维数是秩 r，这里是 2'], [S[1], '零空间：秩定理说它是 n − r 维，这里是 1'],
    [S[2], '输出这边：列空间，也是 r 维'], [S[3], 'A 转置的零空间：对 A 转置用秩定理，它的列数是 m、秩还是 r，所以是 m − r 维'],
    [14, '输入这边：2 + 1 = 3，正好是 n'], [15.5, '输出这边：2 + 1 = 3，正好是 m'], [17.5, '一个秩 r，就把四个子空间的大小全定下来了']]);
  frame();
}

const EP_SCENES = { hook, title, coord, dimsc, rank, basisthm, rowsp, rowcol, nulT, four };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>coord']);
const EP_NOPANEL = new Set(['hook', 'title', 'coord', 'dimsc', 'basisthm', 'four']);
const EP_KPOF = { coord: 1, dimsc: 2, rank: 3, basisthm: 5, rowsp: 6, rowcol: 7, nulT: 8, four: 8 };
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
