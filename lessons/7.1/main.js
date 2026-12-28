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
  if (o.from && !o.recolor) T.forEach(t => { t.el.style.color = o.from; });   // 落地后保持源头的颜色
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
/** 字幕每行不超过 20 个汉字（字母数字算半个）：超了就在标点处断开，后半句稍后接上 */
const subW = s => [...s.replace(/[\s，。：；？！、“”—（）]/g, '')].reduce((a, c) => a + (/[\u0000-\u00ff₀-₉²³ⁿ]/.test(c) ? 0.5 : 1), 0);
function subCut(t) {
  t = t.replace(/[，。；：、]+$/, '');
  if (subW(t) <= 20) return [t];
  let best = -1, bd = 1e9;
  [...t].forEach((c, i) => { if ('，：；？！。'.includes(c) && i > 0 && i < t.length - 1) { const d = Math.abs(subW(t.slice(0, i)) - subW(t.slice(i + 1))); if (d < bd) { bd = d; best = i; } } });
  if (best < 0) { const sp = [...t].map((c, i) => c === ' ' ? i : -1).filter(i => i > 0); if (!sp.length) return [t]; best = sp.reduce((b, i) => Math.abs(i - t.length / 2) < Math.abs(b - t.length / 2) ? i : b); }
  const c = t[best], L = t.slice(0, best) + ('？！'.includes(c) ? c : ''), R = t.slice(best + 1).trim();
  return [...subCut(L), ...subCut(R)];
}
function subSplit(lines, raw) {
  const out = [];
  lines.forEach(([k0, t], i) => {
    const parts = subCut(t), nx = i + 1 < lines.length ? lines[i + 1][0] : k0 + (raw ? 3 : 4);
    const st = Math.min(raw ? 0.3 : 0.25, (nx - k0) / (parts.length + 1));
    parts.forEach((p, j) => out.push([k0 + j * st, p]));
  });
  return out;
}
function say(k, lines, raw = false) {
  lines = subSplit(lines, raw);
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
// 7.1 向量空间 —— 一个抛球轨迹 h₁ = 1 + 8t − 5t² 贯穿到底
const EPNO = '7.1';
const KPN = { 1: ['向量空间公理', 'Vector Space Axioms'], 2: ['例子：多项式、函数、矩阵空间', 'Polynomial, Function & Matrix Spaces'],
  3: ['一般向量空间的子空间', 'Subspaces'], 4: ['线性无关与基', 'Linear Independence & Bases'], 5: ['坐标映射', 'Coordinate Mapping'],
  6: ['一般空间的维数', 'Dimension'], 7: ['同构', 'Isomorphism'] };
const H1 = [1, 8, -5], H2 = [0, 2, 0], HS = [1, 10, -5];
const pv = c => t => c[0] + c[1] * t + c[2] * t * t;
const h1 = pv(H1), h2 = pv(H2), hs = pv(HS), h12 = t => 2 * h1(t);
const T1END = (8 + Math.sqrt(84)) / 10;          // h₁ 落地的时刻
// 每个对象整期一个颜色
const K1 = [C.orange, C.orangeD], K2 = [C.gold, C.goldD], KS = [C.violet, C.violetD], KM = [C.cyan, C.cyanD], KG = [C.green, C.greenD];
const KB = [[C.cyan, C.cyanD], [C.gold, C.goldD], [C.violet, C.violetD]];   // 积木 1、t、t²
const BT = ['1', 't', 't^2'];

/** 补省略的 0：原来的各项先沿直线滑开留出空位，再一拍补一个。parts = [[格子, 是不是新补的]] 从左到右 */
function spread(k, key, T0, parts, dT = 0.8) {
  const u = ease.inOutCubic(seg(k, Q(T0) - 1.5, Q(T0) - 0.3)), els = parts.map(([c]) => slots(key, c)[0]?.el); if (els.some(x => !x)) return;
  els.forEach(x => { x.style.position = 'relative'; x.style.left = '0px'; });
  const sc = wrapEl.getBoundingClientRect().width / 1920, L0 = els.map(x => x.getBoundingClientRect().left / sc); let w = 0, n = 0;
  parts.forEach(([c, isNew], i) => {
    els[i].style.left = `${-w * (1 - u)}px`;
    if (isNew) { const T = T0 + n * dT; w += L0[i + 1] - L0[i]; els[i].style.opacity = RV(k, T, 0.35); cue(key + 'sp' + n, 'tick', k >= Q(T) && k < Q(T) + 0.25); n++; }
  });
}
// ── 平面坐标图（t 秒 → h 米）
const mkP = (ox, oy, sx, sy, t0, t1, hb, ht) => ({ ox, oy, sx, sy, t0, t1, hb, ht });
const px = (P, t, h) => [P.ox + t * P.sx, P.oy - h * P.sy];
const shiftP = (P, dx, dy = 0) => ({ ...P, ox: P.ox + dx, oy: P.oy + dy });
function axesP(P, a, key, o = {}) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.2; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.3; ctx.beginPath();
  for (let h = Math.ceil(P.hb); h <= P.ht + 1e-9; h++) if (h) { const [x0, y] = px(P, P.t0, h), [x1] = px(P, P.t1, h); ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  const ts = o.tstep ?? 0.5;
  for (let t = Math.ceil(P.t0 / ts - 1e-9) * ts; t <= P.t1 + 1e-9; t += ts) if (Math.abs(t) > 1e-9) { const [x, y0] = px(P, t, P.hb), [, y1] = px(P, t, P.ht); ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
  ctx.stroke(); ctx.restore();
  arrow(px(P, P.t0 - 0.06, 0), px(P, P.t1 + 0.12, 0), C.ink, 2.5, a);
  arrow([P.ox, px(P, 0, P.hb)[1] + (P.hb < 0 ? 0 : 14)], px(P, 0, P.ht + 0.55), C.ink, 2.5, a);
  (o.tlab ?? [1]).forEach(t => { const [x, y] = px(P, t, 0); put(`${key}tl${t}`, '$' + t + '$', { x, y: y + 30, size: 28, color: C.ink2, a, anchor: 'c' }); });
  const hs_ = o.hlab ?? 2;
  for (let h = Math.ceil(P.hb); h <= P.ht + 1e-9; h++) if (h && h % hs_ === 0) { const [x, y] = px(P, 0, h); put(`${key}hl${h}`, '$' + h + '$', { x: x - 16, y, size: 26, color: C.ink2, a, anchor: 'r' }); }
  const [ex, ey] = px(P, P.t1 + 0.12, 0), [hx, hy] = px(P, 0, P.ht + 0.55);
  put(key + 'tn', '$t$<span style="font-size:0.66em">（秒）</span>', { x: ex + 14, y: ey + 34, size: 34, color: C.ink, a, anchor: 'r' });
  put(key + 'hn', '$h$<span style="font-size:0.66em">（米）</span>', { x: hx + 20, y: hy + 6, size: 34, color: C.ink, a });
}
/** 曲线：墨边 + 彩色芯；超出图的部分不画 */
function curveP(P, f, ta, tb, col, a = 1, w = 6) {
  if (a <= 0.001 || tb - ta < 1e-4) return;
  const N = Math.max(8, Math.ceil((tb - ta) * 120)), pts = [];
  for (let i = 0; i <= N; i++) { const t = lerp(ta, tb, i / N), h = f(t); pts.push(h >= P.hb - 0.02 && h <= P.ht + 0.3 ? px(P, t, h) : null); }
  const path = () => { ctx.beginPath(); let on = false; for (const p of pts) { if (!p) { on = false; continue; } on ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); on = true; } };
  ctx.save(); ctx.globalAlpha = a; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = C.ink; ctx.lineWidth = w + 5; path(); ctx.stroke();
  ctx.strokeStyle = col; ctx.lineWidth = w; path(); ctx.stroke();
  ctx.restore();
}
const ball = (p, a = 1, r = 14, fill = C.gold) => dotAt(p, fill, r, a);
/** 小牌子：白底细框（贴在曲线、箭头旁边） */
function chip(key, html, x, y, a, col = C.ink, size = 34, anchor = 'c') {
  if (a <= 0.001) { hide(key); return null; }
  const n = put(key, html, { x, y, size, weight: 700, color: col, a, anchor }); if (!n) return null;
  const [w, h] = sizeOf(n), x0 = anchor === 'c' ? x - w / 2 : anchor === 'r' ? x - w : x;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.line; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.roundRect(x0 - 12, y - h / 2 - 3, w + 24, h + 6, 10); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x0 - 12, y: y - h / 2 - 3, w: w + 24, h: h + 6, inset: 3, outset: 2 });
  return n;
}
/** 竖条：t 处从高度 ha 到 hb */
function barP(P, t, ha, hb, col, a = 1, w = 16) {
  if (a <= 0.001 || Math.abs(hb - ha) < 1e-3) return;
  const [x, y0] = px(P, t, ha), [, y1] = px(P, t, hb);
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = col; ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.rect(x - w / 2, Math.min(y0, y1), w, Math.abs(y1 - y0)); ctx.fill(); ctx.stroke(); ctx.restore();
}
// ── 公式
const sp = (key, cls, i = 0) => { const s = slots(key, cls)[i]; return s ? [s.x, s.y] : null; };
function polyT(c, pre, ex = false) {
  const V = ['', 't', 't^2']; let s = '', first = true;
  for (let i = 0; i < 3; i++) {
    const v = c[i]; if (v === 0 && !ex) continue;
    const m = Math.abs(v), body = hc(pre + i, String(m)) + V[i], g = v === 0 ? `\\textcolor{${C.ink2}}{${body}}` : body;
    s += first ? (v < 0 ? '-' : '') + g : (v < 0 ? ' - ' : ' + ') + g; first = false;
  }
  return s || '0';
}
function vecT(vals, pre) {
  const neg = vals.some(v => String(v).trim().startsWith('-'));
  return `\\begin{bmatrix} ${vals.map((v, i) => { const s = String(v); return (neg && !s.startsWith('-') ? '\\phantom{-}' : '') + hc(pre + i, s); }).join(' \\\\ ')} \\end{bmatrix}`;
}
const LX = 130;
const tick = (key, x, y, a) => sfx(key, '✓', x, y, 46, C.green, 0, a, 'ding');
const cross = (key, x, y, a) => sfx(key, '✗', x, y, 46, C.red, 0, a, 'buzz');
function ulLine(x0, x1, y, u, colr = C.gold) { if (u <= 0) return; ctx.save(); ctx.strokeStyle = colr; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(lerp(x0, x1, u), y); ctx.stroke(); ctx.restore(); }
/** 一行字的右端（放 ✓ 用） */
const rEnd = key => { const b = boxOf(key); return b ? b.x1 : 0; };
/** 上一幕留下的左边公式整块往左飞走 */
function flyOutL(k, items) {
  const out = ease.inCubic(seg(k, 0, 0.9)); if (out >= 1) return;
  items.forEach(([kk, s, y, c, size = 44]) => put(kk, s, { x: LX - 1500 * out, y, size, color: c }));
  if (out > 0) cue('fo' + items[0][0], 'whoosh', k < 0.3);
}
const PCB = [[C.cyan, C.cyanD], [C.gold, C.goldD]];
function badge(key, i, x, y, a, txt, s = 44) {
  if (a <= 0.001) { hide(key); return; }
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = PCB[i][0]; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, 9); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - s / 2, y: y - s / 2, w: s, h: s, inset: 2, outset: 0 });
  put(key, txt, { x, y: y + 1, size: s * 0.6, weight: 900, color: C.ink, a, anchor: 'c' });
}
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
/** 代入目标式子的淡入：和飞行同步（FD），落地时完全显出 */
const FA = (k, L) => k >= Q(L) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L) - FD, Q(L)))) : 0;
// ════════════════════════════════════════════════════════════════
// 镜头
const PH = mkP(560, 800, 440, 75, 0, 1.85, 0, 5.2);
function hook(t, k) {
  bgManga();
  const MV = 8.5, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const P = shiftP(PH, 420 * mv);
  axesP(P, ease.outCubic(seg(k, 0, 0.4)), 'hk');
  const u = seg(k, Q(0.6), Q(4.6)), tt = T1END * u;            // 时间匀速走：真实的抛体
  curveP(P, h1, 0, tt, K1[0], 1, 6);
  cue('hk-fly', 'whoosh', u > 0 && k < Q(0.6) + 0.3);
  ball(px(P, tt, Math.max(0, h1(tt))), ease.outCubic(seg(k, 0, 0.4)));
  const la = POP(k, 5), lp = px(P, 1.28, 4.7);
  chip('hk-lab', `$h = ${polyT(H1, 'hk')}$`, lp[0], lp[1], la ? Math.min(1, la) : 0, K1[1], 38);
  cue('hk-lab', 'pop', la > 0 && k < Q(5) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '这条抛物线', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `也是一个<span class="hk-key" style="color:${C.orangeD}">向量</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) { const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc; ulLine(cx - w / 2 - 6, cx + w / 2 + 6, cy + 42, ul); }
  say(k, [[0, '扔一个球，高度画出一条抛物线'], [5, 'h 等于 1 加 8t 减 5t 平方'],
    [MV, '向量不是箭头，就是一列数'], [MV + 2.5, '那抛物线也算向量吗？']]);
  frame();
}
function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = EPNO + ' ' + EPTITLE[0], en = EPTITLE[1];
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
  say(k, [[0, EPNO + '，' + EPTITLE[0]]]);
  frame(TRANS.f);
}

// 讲解用的标准图（右边）
const PA = mkP(1010, 830, 430, 52, 0, 1.85, 0, 9);
const ADDL = [['ad-h1', `$h_1 = ${polyT(H1, 'a1')}$`, 260, K1[1], 46], ['ad-h2', '$h_2 = 2t$', 340, K2[1], 46], ['ad-hs', '$(h_1 + h_2)(t) = h_1(t) + h_2(t)$', 450, KS[1]],
  ['ad-hm', '$(2h_1)(t) = 2\\cdot h_1(t)$', 560, KM[1]]];
function plotA(P, labs = 1) {
  axesP(P, 1, 'ad');
  curveP(P, h1, 0, T1END, K1[0]); curveP(P, h2, 0, 1.85, K2[0]); curveP(P, hs, 0, 1.85, KS[0], 1, 7); curveP(P, h12, 0, T1END, KM[0]);
  if (labs) labsA(P, 1, 1, 1, 1);
}
function labsA(P, a1, a2, a3, a4) {
  chip('ad-l1', '$h_1$', px(P, 1.5, h1(1.5))[0] + 34, px(P, 1.5, h1(1.5))[1] - 6, a1, K1[1], 32, 'l');
  chip('ad-l2', '$h_2$', px(P, 1.72, h2(1.72))[0] + 6, px(P, 1.72, h2(1.72))[1] + 40, a2, K2[1], 32, 'l');
  chip('ad-ls', '$h_1+h_2$', px(P, 1.62, hs(1.62))[0] + 30, px(P, 1.62, hs(1.62))[1] - 14, a3, KS[1], 32, 'l');
  chip('ad-lm', '$2h_1$', px(P, 0.42, h12(0.42))[0] - 30, px(P, 0.42, h12(0.42))[1] - 8, a4, KM[1], 32, 'r');
}
/** 7.1.1（一）：抛物线也能相加、数乘 —— 电梯里扔球 = 两个高度叠起来 */
function add(t, k) {
  bgManga();
  head('ad', '— 7.1.1');
  const P = PA;
  axesP(P, 1, 'ad');
  curveP(P, h1, 0, T1END, K1[0]);
  put('ad-h1', ADDL[0][1], { x: LX, y: 260, size: 46, color: K1[1] });
  const e2 = ease.inOutSine(seg(k, Q(1.5), Q(1.5) + 3 * B));
  curveP(P, h2, 0, 1.85 * e2, K2[0]);
  if (e2 > 0 && e2 < 1) dotAt(px(P, 1.85 * e2, h2(1.85 * e2)), K2[0], 9);
  cue('ad-e', 'whoosh', e2 > 0 && k < Q(1.5) + 0.3);
  put('ad-h2', '$h_2 = 2t$', { x: LX, y: 340, size: 46, color: K2[1], a: A(k, 1.5) });
  const S0 = 5, es = ease.inOutSine(seg(k, Q(S0), Q(S0) + 6 * B)), ts = 1.85 * es;
  if (es > 0) {
    curveP(P, hs, 0, ts, KS[0], 1, 7);
    if (es < 1) { barP(P, ts, 0, h1(ts), K1[0], 0.85); barP(P, ts, h1(ts), hs(ts), K2[0], 0.95); dotAt(px(P, ts, hs(ts)), KS[0], 10); }
    cue('ad-s', 'whoosh', k < Q(S0) + 0.3);
  }
  put('ad-hs', ADDL[2][1], { x: LX, y: 450, size: 44, color: KS[1], a: A(k, S0) });
  // 停在 t = 1：4 + 2 = 6
  const R1 = 10, ra = A(k, R1), ro = OUT(k, R1 + 6.5, 0.5);
  if (ra > 0 && ro > 0) {
    const a = ra * ro;
    barP(P, 1, 0, 4, K1[0], 0.85 * a); barP(P, 1, 4, 6, K2[0], 0.95 * a); dotAt(px(P, 1, 6), KS[0], 10, a);
    chip('ad-c4', '$4$', px(P, 1, 2)[0] - 50, px(P, 1, 2)[1], a, K1[1], 34);
    chip('ad-c2', '$2$', px(P, 1, 5)[0] - 50, px(P, 1, 5)[1], a, K2[1], 34);
    chip('ad-c6', '$6$', px(P, 1, 6)[0] - 54, px(P, 1, 6)[1] - 34, a, KS[1], 34);
  } else ['ad-c4', 'ad-c2', 'ad-c6'].forEach(hide);
  const L4 = R1 + 2.5, na = FA(k, L4) * ro;
  if (ro > 0) {
    put('ad-n', `$(h_1 + h_2)(1) = ${hc('x4', '4')} ${hc('o1', '+')} ${hc('x2', '2')} ${hc('o2', '=')} ${hc('x6', '6')}$`, { x: LX, y: 540, size: 44, color: C.ink, a: na });
    boxIn('ad-n', 'o1', k, Q(L4 + 1.8) - 1.7, Q(L4 + 1.8)); boxIn('ad-n', 'o2', k, Q(L4 + 3.6) - 1.7, Q(L4 + 3.6));
    land(k, 'ad-n', 'x4', ctr('ad-c4'), '4', L4, { from: K1[1] });
    land(k, 'ad-n', 'x2', ctr('ad-c2'), '2', L4 + 1.8, { from: K2[1] });
    land(k, 'ad-n', 'x6', ctr('ad-c6'), '6', L4 + 3.6, { from: KS[1] });
  }
  const M0 = R1 + 7.5, em = ease.inOutSine(seg(k, Q(M0), Q(M0) + 5 * B)), tm = T1END * em;
  if (em > 0) {
    curveP(P, h12, 0, tm, KM[0], 1, 6);
    if (em < 1) { barP(P, tm, 0, h1(tm), K1[0], 0.85); barP(P, tm, h1(tm), h12(tm), KM[0], 0.85); dotAt(px(P, tm, h12(tm)), KM[0], 10); }
    cue('ad-m', 'whoosh', k < Q(M0) + 0.3);
  }
  put('ad-hm', ADDL[3][1], { x: LX, y: 560, size: 44, color: KM[1], a: A(k, M0) });
  labsA(P, 1, A(k, 3.5), A(k, S0 + 4), A(k, M0 + 3.5));
  say(k, [[0, '我们手上的向量，能做两件事：相加，乘一个数'], [1.5, '电梯每秒上升 2 米，电梯的高度 h₂ 等于 2t'],
    [S0, '在电梯里扔这个球，地上的人看到的高度，就是两个高度叠起来'], [R1, '比如第 1 秒：球比电梯高 4 米，电梯离地 2 米'], [L4, '一共 6 米'],
    [M0, '乘一个数也一样：每个时刻的高度都乘 2'], [M0 + 3.5, '加完、乘完，还是一条曲线']]);
  frame();
}
/** 7.1.1（二）：十条规则，满足就叫向量空间 */
const AXR = [
  ['$\\mathbf u + \\mathbf v$ 还在 $V$ 里', 0], ['$\\mathbf u + \\mathbf v = \\mathbf v + \\mathbf u$', 0], ['$(\\mathbf u + \\mathbf v) + \\mathbf w = \\mathbf u + (\\mathbf v + \\mathbf w)$', 0],
  ['有 $\\mathbf 0$：$\\mathbf u + \\mathbf 0 = \\mathbf u$', 0], ['有 $-\\mathbf u$：$\\mathbf u + (-\\mathbf u) = \\mathbf 0$', 0],
  ['$c\\mathbf u$ 还在 $V$ 里', 1], ['$c(\\mathbf u + \\mathbf v) = c\\mathbf u + c\\mathbf v$', 1], ['$(c + d)\\mathbf u = c\\mathbf u + d\\mathbf u$', 1],
  ['$c(d\\mathbf u) = (cd)\\mathbf u$', 1], ['$1\\mathbf u = \\mathbf u$', 1]];
const AXX = [130, 1000], AXY = i => 300 + (i % 5) * 90;
const AXK = i => i < 5 ? 2 + i * 1.6 : 11.2 + (i - 5) * 1.6;
const AXS = ['加完还在 V 里', '能交换', '能结合', '有零向量：加了它不变', '有相反向量：加起来是零', '乘完还在 V 里', '乘法对向量的加法能分配', '对数的加法也能分配', '连乘两个数，能结合', '乘 1 不变'];
function axioms(t, k) {
  bgManga();
  head('ax', '— 7.1.1');
  const out = ease.inCubic(seg(k, 0, 0.9));
  if (out < 1) { ADDL.forEach(([kk, s, y, c, size = 44]) => put(kk, s, { x: LX - 1500 * out, y, size, color: c })); plotA(shiftP(PA, 1500 * out)); cue('ax-out', 'whoosh', out > 0 && k < 0.3); }
  put('ax-g0', '加法', { x: AXX[0], y: 226, size: 40, weight: 900, color: C.orangeD, a: A(k, 1) });
  put('ax-g1', '数乘', { x: AXX[1], y: 226, size: 40, weight: 900, color: C.orangeD, a: A(k, AXK(5) - 0.6) });
  AXR.forEach(([s, g], i) => {
    const k0 = AXK(i), a = A(k, k0);
    if (a <= 0) { hide('ax-b' + i); hide('ax-r' + i); return; }
    badge('ax-b' + i, g === 0 ? 0 : 1, AXX[g] + 22, AXY(i), a, String(i + 1), 40);
    put('ax-r' + i, s, { x: AXX[g] + 66, y: AXY(i), size: 42, color: C.ink, a });
    cue('ax-r' + i, 'tick', k < Q(k0) + 0.3);
  });
  const D0 = 19.5, da = A(k, D0);
  if (da > 0) {
    ctx.save(); ctx.globalAlpha = da; ctx.strokeStyle = C.gold; ctx.lineWidth = 5; ctx.beginPath(); ctx.roundRect(100, 186, 1720, 548, 18); ctx.stroke(); ctx.restore();
    reg({ kind: 'rect', x: 100, y: 186, w: 1720, h: 548, inset: 4, outset: 4 });
    term('ax-vs', '满足这十条的集合 $V$：向量空间', 'vector space', 130, 800, da, 'l', 44);
    term('ax-vv', '里面的东西：向量', 'vector', 1000, 800, A(k, D0 + 1.5), 'l', 44);
  }
  say(k, [[0, '相加、数乘，要守哪些规矩？一共十条'], [1, '加法五条'], ...AXS.map((x, i) => [AXK(i), x]).slice(0, 5), [AXK(5) - 0.6, '数乘也是五条'], ...AXS.map((x, i) => [AXK(i), x]).slice(5),
    [D0, '数学家干脆这样定义：满足这十条的集合，就叫向量空间'],
    [D0 + 1.5, '里面的东西就叫向量，不管它长得像箭头还是像曲线'], [D0 + 4, '为什么这么定？线性组合、子空间、线性无关，说的全是加法和数乘'],
    [D0 + 7, '只要守这十条，这些概念就能原样搬过来；要数个数的事，待会儿用坐标搬回 Rⁿ']]);
  frame();
}
/** 7.1.2（一）：二次以内的多项式 —— 相加就是系数相加 */
const PL1 = `$h_1 + h_2 = (${polyT(H1, 'p', true)}) + (${hc('n0', hc('q0', '0') + ' + ')}${hc('o1', hc('q1', '2') + 't')}${hc('n2', ' + ' + hc('q2', '0') + 't^2')}${hc('o3', ')')}$`;
const PL2 = `$= (${hc('r0', '1')} + ${hc('s0', '0')}) + (${hc('r1', '8')} + ${hc('s1', '2')})t + (${hc('r2', '-5')} + ${hc('s2', '0')})t^2$`;
const PL3 = `$= ${polyT(HS, 'u')}$`;
function poly(t, k) {
  bgManga();
  head('po', '— 7.1.2');
  plotA(PA, 0); labsA(PA, 1, 1, 1, 0);
  put('po-1', PL1, { x: LX, y: 260, size: 42, color: C.ink, a: A(k, 0.3) });
  spread(k, 'po-1', 3, [['n0', 1], ['o1', 0], ['n2', 1], ['o3', 0]]);
  const F0 = 9.5, fa = Math.max(0.002, ease.inOutCubic(seg(k, Q(F0) - FD, Q(F0) - 0.4)));
  put('po-2', PL2, { x: LX + 150, y: 360, size: 42, color: C.ink, a: fa });
  [0, 1, 2].forEach(i => {
    land(k, 'po-2', 'r' + i, sp('po-1', 'p' + i), H1[i] < 0 ? '-5' : String(H1[i]), F0, { fromTex: String(Math.abs(H1[i])), d: 2.4, silent: i > 0 });
    land(k, 'po-2', 's' + i, sp('po-1', 'q' + i), String(H2[i]), F0, { d: 2.4, silent: true });
  });
  const G0 = F0 + 3;
  put('po-3', PL3, { x: LX + 150, y: 460, size: 42, color: KS[1], a: k >= Q(G0) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(G0) - FD, Q(G0)))) : 0 });
  [0, 1, 2].forEach(i => land(k, 'po-3', 'u' + i, [sp('po-2', 'r' + i), sp('po-2', 's' + i)].filter(Boolean), String(Math.abs(HS[i])), G0,
    { fromTex: [String(Math.abs(H1[i])), String(H2[i])], d: 1.8, silent: i > 0 }));
  const N0 = G0 + 5;
  term('po-t', '二次以内的多项式：$\\mathbb P_2$', 'polynomials of degree ≤ 2', LX, 590, A(k, N0), 'l', 40);
  const c1 = A(k, N0 + 2.5);
  if (c1 > 0) { put('po-c1', '加完还是二次以内：第 1 条', { x: LX, y: 720, size: 38, weight: 700, color: C.ink2, a: c1 }); tick('po-k1', rEnd('po-c1') + 40, 720, c1); }
  say(k, [[0, '先看最熟的：二次以内的多项式'], [0.3, '两个多项式相加'], [2, '先把省略的 0 补出来，一个一个来'], [F0 - 2.4, '常数和常数加，t 的系数和 t 的系数加，t 平方和 t 平方加'],
    [G0, '算出来，正好是图上紫色那条'], [N0, '所有二次以内的多项式放一起，叫 P₂'], [N0 + 2.5, '两个加起来，次数不会变高，还在 P₂ 里']]);
  frame();
}
/** 7.1.2（二）：十条为什么都成立 —— 每一条都落到系数上的普通数 */
const PB = mkP(1080, 520, 380, 46, 0, 1.85, -5, 6.2);
function poly2(t, k) {
  bgManga();
  head('pp', '— 7.1.2');
  flyOutL(k, [['po-1', PL1.replace(/\\htmlClass\{[^}]*\}/g, ''), 260, C.ink, 42], ['po-2', PL2.replace(/\\htmlClass\{[^}]*\}/g, ''), 360, C.ink, 42], ['po-3', PL3.replace(/\\htmlClass\{[^}]*\}/g, ''), 460, KS[1], 42]]);
  const pin = ease.outCubic(seg(k, 0, 0.9));
  const P = shiftP(PB, 1500 * (1 - pin));
  axesP(P, 1, 'pb', { hlab: 2 });
  curveP(P, h1, 0, T1END, K1[0]);
  chip('pb-l1', `$h_1 = ${polyT(H1, 'z')}$`, px(P, 0.8, 5.3)[0], px(P, 0.8, 5.3)[1], 1, K1[1], 32);
  if (pin < 1) { plotA(shiftP(PA, 1500 * (1 - ease.inCubic(seg(k, 0, 0.9))))); }
  // 用同一组数：h₁ + h₂ 的系数，换个顺序加
  curveP(P, h2, 0, 1.85, K2[0], A(k, 0.5));
  chip('pb-l2', `$h_2 = ${polyT(H2, 'zz', true)}$`, px(P, 1.55, h2(1.55))[0], px(P, 1.55, h2(1.55))[1] + 46, A(k, 0.5), K2[1], 32);
  const F0 = 4.5, sa = FA(k, F0);
  const PS1 = `$h_1 + h_2 = (${hc('c0', '1')} + ${hc('d0', '0')}) + (${hc('c1', '8')} + ${hc('d1', '2')})t + (${hc('c2', '-5')} + ${hc('d2', '0')})t^2$`;
  put('pp-s', PS1, { x: LX, y: 260, size: 40, color: C.ink, a: sa });
  if (sa > 0) [0, 1, 2].forEach(i => { land(k, 'pp-s', 'c' + i, sp('pb-l1', 'z' + i), String(H1[i]), F0, { fromTex: String(Math.abs(H1[i])), from: K1[1], silent: i > 0 }); land(k, 'pp-s', 'd' + i, sp('pb-l2', 'zz' + i), String(H2[i]), F0, { from: K2[1], silent: true }); });
  // 交换律：换一行写，每对数交换位置
  const W0 = F0 + 4, wa = FA(k, W0);
  put('pp-w', `$h_2 + h_1 = (${hc('e0', '0')} + ${hc('f0', '1')}) + (${hc('e1', '2')} + ${hc('f1', '8')})t + (${hc('e2', '0')} + ${hc('f2', '(-5)')})t^2$`, { x: LX, y: 360, size: 40, color: C.ink, a: wa });
  if (wa > 0) [0, 1, 2].forEach(i => { land(k, 'pp-w', 'f' + i, sp('pp-s', 'c' + i), i === 2 ? '(-5)' : String(H1[i]), W0, { fromTex: String(H1[i]), from: K1[1], silent: i > 0 }); land(k, 'pp-w', 'e' + i, sp('pp-s', 'd' + i), String(H2[i]), W0, { from: K2[1], silent: true }); });
  const ca = A(k, W0 + 2);
  if (ca > 0) { put('pp-wc', '$1 + 0 = 0 + 1$：普通的数能交换，第 2 条', { x: LX, y: 460, size: 38, weight: 700, color: C.ink2, a: ca }); tick('pp-wk', rEnd('pp-wc') + 40, 460, ca); }
  const R0 = W0 + 5, ra = A(k, R0);
  if (ra > 0) { put('pp-r', '其他几条：也都落到系数上的普通数', { x: LX, y: 545, size: 38, weight: 700, color: C.ink2, a: ra }); tick('pp-rk', rEnd('pp-r') + 40, 545, ra); }
  // 零向量：球一直躺在地上
  const Z0 = R0 + 4, za = A(k, Z0);
  put('pp-z', '$\\mathbf 0 = 0 + 0t + 0t^2$', { x: LX, y: 640, size: 42, color: KG[1], a: za });
  if (za > 0) { ctx.save(); ctx.globalAlpha = za; ctx.strokeStyle = C.ink; ctx.lineWidth = 15; ctx.beginPath(); ctx.moveTo(...px(P, 0, 0)); ctx.lineTo(...px(P, 1.85, 0)); ctx.stroke(); ctx.strokeStyle = KG[0]; ctx.lineWidth = 10; ctx.stroke(); ctx.restore(); }
  chip('pb-lz', '$\\mathbf 0$：球一直躺在地上', px(P, 1.25, 0)[0], px(P, 1.25, 0)[1] - 44, za, KG[1], 30);
  // 相反向量：每个系数变号，图上翻到下面
  const N0 = Z0 + 3.5, nf = FA(k, N0);
  put('pp-n', `$-h_1 = ${hc('n0', '-1')} ${hc('n1', '-\\,8')}t + ${hc('n2', '5')}t^2$`, { x: LX, y: 750, size: 42, color: K1[1], a: k >= Q(N0) - FD ? nf : 0 });
  if (k >= Q(N0) - FD) [0, 1, 2].forEach(i => land(k, 'pp-n', 'n' + i, sp('pb-l1', 'z' + i), ['-1', '-\\,8', '5'][i], N0, { fromTex: ['1', '8', '5'][i], d: 1.8, silent: i > 0, from: K1[1] }));
  const en = ease.inOutSine(seg(k, Q(N0 + 1), Q(N0 + 1) + 4 * B)), tn = T1END * en;
  if (en > 0) { curveP(P, t => -h1(t), 0, tn, K1[0], 0.55); if (en < 1) { barP(P, tn, 0, h1(tn), K1[0], 0.8); barP(P, tn, 0, -h1(tn), K1[0], 0.45); } cue('pp-neg', 'whoosh', k < Q(N0 + 1) + 0.3); }
  chip('pb-ln', '$-h_1$', px(P, 1.5, -h1(1.5))[0] + 34, px(P, 1.5, -h1(1.5))[1] + 6, A(k, N0 + 1 + 4 * B), K1[1], 32, 'l');
  const N2 = N0 + 4;
  if (A(k, N2) > 0) { put('pp-n2', '加起来每个时刻都是 0：第 5 条', { x: LX, y: 840, size: 38, weight: 700, color: C.ink2, a: A(k, N2) }); tick('pp-nk', rEnd('pp-n2') + 40, 840, A(k, N2)); }
  say(k, [[0, '十条为什么都成立？还是这两个多项式'], [F0 - 3.3, '相加就是三对系数分别相加'],
    [W0 - 3.3, '比如交换律：换个顺序，先写 h₂'], [W0 + 2, '1 加 0 等于 0 加 1：普通的数本来就能交换'],
    [R0, '其他几条也一样，最后都落到系数上，那全是普通的数'], [R0 + 2, '换成别的多项式，每一步都一样'], [Z0, '零向量就是零多项式：球一直躺在地上，高度永远是 0'],
    [N0 - 1.8, '相反向量：每个系数变号'], [N0 + 1, '图上就是整条曲线翻到地面下面'], [N2, '两个一加，每个时刻都是 0'],
    [N2 + 2.5, '十条全部成立，所以 P₂ 是一个向量空间'], [N2 + 4, 'n 次以内的 Pₙ 也一模一样']]);
  frame();
}
/** 7.1.2（三）：函数空间、矩阵空间 —— 同一个证明 */
const PF = mkP(1010, 800, 245, 48, 0, 3.2, 0, 9);
const T1 = T1END, V2 = 0.6 * (10 * T1 - 8), T2 = T1 + 2 * V2 / 10, V3 = 0.6 * V2, T3 = T2 + 2 * V3 / 10;
const hb = t => t < T1 ? h1(t) : t < T2 ? V2 * (t - T1) - 5 * (t - T1) ** 2 : t < T3 ? V3 * (t - T2) - 5 * (t - T2) ** 2 : 0;
const MA = [[1, 2], [0, 3]], MB = [[4, 0], [1, 1]], MC = [[5, 2], [1, 4]];
const m2 = (M, pre) => `\\begin{bmatrix} ${M.map((r, i) => r.map((v, j) => hc(`${pre}${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
function more(t, k) {
  bgManga();
  head('mo', '— 7.1.2');
  const M0 = 13, mo = ease.inCubic(seg(k, Q(M0), Q(M0) + 0.9));
  const P = shiftP(PF, 1500 * mo);
  if (mo < 1) {
    axesP(P, 1, 'mf', { tlab: [1, 2, 3] });
    const e = seg(k, Q(0.5), Q(0.5) + 6 * B), tt = 3.2 * e;
    curveP(P, hb, 0, tt, K1[0]);
    if (e > 0 && e < 1) ball(px(P, tt, hb(tt)));
    cue('mo-b', 'whoosh', e > 0 && k < Q(0.5) + 0.3);
    chip('mo-lb', '$f$：会弹的球', px(P, 2.35, 8.2)[0], px(P, 2.35, 8.2)[1], A(k, 3.5), K1[1], 32);
    const es = ease.inOutSine(seg(k, Q(6.5), Q(6.5) + 5 * B)), ts = 3.2 * es, fg = t => hb(t) + 2 * t;
    if (es > 0) { curveP(P, h2, 0, 3.2, K2[0], A(k, 6.5)); curveP(P, fg, 0, ts, KS[0], 1, 7); if (es < 1) { barP(P, ts, 0, hb(ts), K1[0], 0.85); barP(P, ts, hb(ts), fg(ts), K2[0], 0.95); dotAt(px(P, ts, fg(ts)), KS[0], 10); } cue('mo-s', 'whoosh', k < Q(6.5) + 0.3); }
    chip('mo-lg', '$g = 2t$', px(P, 1.2, 2.4)[0] + 40, px(P, 1.2, 2.4)[1] + 44, A(k, 6.5), K2[1], 32);
    chip('mo-ls', '$f + g$', px(P, 2.7, fg(2.7))[0] - 20, px(P, 2.7, fg(2.7))[1] - 40, A(k, 6.5 + 5 * B), KS[1], 32);
    if (mo > 0) cue('mo-out', 'whoosh', k < Q(M0) + 0.3);
  }
  put('mo-1', '落地还会弹起来：这条曲线不是多项式', { x: LX, y: 250, size: 38, weight: 700, color: C.ink2, a: A(k, 3.5) });
  term('mo-t', '所有函数放一起：函数空间', 'function space', LX, 350, A(k, 5), 'l', 44);
  put('mo-2', '$(f + g)(t) = f(t) + g(t)$', { x: LX, y: 480, size: 42, color: KS[1], a: A(k, 6.5) });
  const ca = A(k, 10);
  if (ca > 0) { put('mo-3', '每个时刻都是普通的数相加：十条全成立', { x: LX, y: 570, size: 38, weight: 700, color: C.ink2, a: ca }); tick('mo-k', rEnd('mo-3') + 40, 570, ca); }
  // 矩阵：一格一格加
  const mx = 1050, my = 400, m1a = A(k, M0 + 1.2);
  put('mo-ma', `$${m2(MA, 'a')} + ${m2(MB, 'b')} = ${m2(MC, 'c')}$`, { x: mx, y: my, size: 46, color: C.ink, a: Math.max(m1a, k > Q(M0) ? 0.002 : 0) });
  if (k > Q(M0)) {
    const L0 = M0 + 3;
    [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(([i, j], q) => land(k, 'mo-ma', `c${i}${j}`, [sp('mo-ma', `a${i}${j}`), sp('mo-ma', `b${i}${j}`)].filter(Boolean), String(MC[i][j]), L0 + q * 0.9,
      { fromTex: [String(MA[i][j]), String(MB[i][j])], d: 1.6, silent: q > 0 }));
    term('mo-mt', '2×2 矩阵：矩阵空间 $M_{2\\times 2}$', 'matrix space', mx, 600, A(k, L0 + 4.5), 'l', 44);
    const c2 = A(k, L0 + 6);
    if (c2 > 0) { put('mo-m3', '一格一格都是普通的数相加：十条全成立', { x: mx, y: 730, size: 38, weight: 700, color: C.ink2, a: c2 }); tick('mo-mk', rEnd('mo-m3') + 40, 730, c2); }
  }
  say(k, [[0, '再看一个不是多项式的'], [0.5, '球落地以后还会弹起来，这条曲线分好几段，不是多项式'],
    [5, '所有函数放在一起，叫函数空间'], [6.5, '两个函数相加，就是每个时刻的高度相加'], [10, '每个时刻都是普通的数相加，所以十条照样成立'],
    [M0 + 1.2, '2 乘 2 的矩阵也一样'], [M0 + 3, '一格对一格地加'], [M0 + 7.5, '所以矩阵也组成向量空间：同一个证明，换身衣服']]);
  frame();
}
/** 7.1.3 子空间：从地面扔出的轨迹 */
const KT = KS;
const fG = t => 6 * t - 5 * t * t, fGS = t => fG(t) + 2 * t;
const fU = t => 1 + fG(t), gU = t => 1 + 2 * t, fUS = t => fU(t) + gU(t);
function sub(t, k) {
  bgManga();
  head('su', '— 7.1.3');
  const P = PA, X0 = 13;
  axesP(P, 1, 'su');
  const g1 = 1 - A(k, X0), g2 = A(k, X0 + 0.5);
  const d1 = ease.inOutSine(seg(k, Q(0.5), Q(0.5) + 3 * B)), d2 = ease.inOutSine(seg(k, Q(2), Q(2) + 3 * B)), d3 = ease.inOutSine(seg(k, Q(3.5), Q(3.5) + 4 * B));
  if (g1 > 0) {
    curveP(P, fG, 0, 1.2 * d1, KG[0], g1); curveP(P, h2, 0, 1.85 * d2, K2[0], g1); curveP(P, fGS, 0, 1.6 * d3, KT[0], g1, 7);
    if (d3 > 0 && d3 < 1) { const tt = 1.6 * d3; barP(P, tt, 0, fG(tt), KG[0], 0.85); barP(P, tt, fG(tt), fGS(tt), K2[0], 0.95); }
    chip('su-lf', '$f = 6t - 5t^2$', px(P, 1.05, fG(1.05))[0] + 34, px(P, 1.05, fG(1.05))[1], A(k, 0.5) * g1, KG[1], 32, 'l');
    chip('su-lg', '$g = 2t$', px(P, 1.7, h2(1.7))[0] + 10, px(P, 1.7, h2(1.7))[1] + 40, A(k, 2) * g1, K2[1], 32, 'l');
    chip('su-ls', '$f + g$', px(P, 1.35, fGS(1.35))[0] + 30, px(P, 1.35, fGS(1.35))[1] - 10, A(k, 3.5 + 4 * B) * g1, KT[1], 32, 'l');
    ring(...px(P, 0, 0), 22, C.goldD, A(k, 1.5) * g1, 5);
    chip('su-o', '$0$', px(P, 0, 0)[0] - 50, px(P, 0, 0)[1] - 34, A(k, 1.5) * g1, C.ink, 32);
    ['d1', 'd2', 'd3'].forEach((s, i) => cue('su-' + s, 'whoosh', [d1, d2, d3][i] > 0 && k < Q([0.5, 2, 3.5][i]) + 0.3));
  } else ['su-lf', 'su-lg', 'su-ls', 'su-o'].forEach(hide);
  if (g2 > 0) {
    const e1 = ease.inOutSine(seg(k, Q(X0 + 0.5), Q(X0 + 0.5) + 3 * B)), e3 = ease.inOutSine(seg(k, Q(X0 + 2), Q(X0 + 2) + 4 * B));
    curveP(P, fU, 0, 1.4 * e1, KG[0]); curveP(P, gU, 0, 1.85 * e1, K2[0]); curveP(P, fUS, 0, 1.55 * e3, KT[0], 1, 7);
    ring(...px(P, 0, 1), 20, C.ink2, g2, 4); ring(...px(P, 0, 2), 22, C.red, A(k, X0 + 2), 5);
    chip('su-u1', '$1$', px(P, 0, 1)[0] - 50, px(P, 0, 1)[1], g2, C.ink, 32);
    chip('su-u2', '$2$', px(P, 0, 2)[0] - 50, px(P, 0, 2)[1] - 10, A(k, X0 + 2), C.redD, 32);
    cue('su-x1', 'whoosh', e1 > 0 && k < Q(X0 + 0.5) + 0.3);
  }
  put('su-w', '$W$ = 所有从地面扔出的轨迹：$h(0) = 0$', { x: LX, y: 250, size: 40, color: C.ink, a: A(k, 1.5) });
  const rows = [['① $\\mathbf 0(0) = 0$', 5.5], ['② $(f + g)(0) = f(0) + g(0) = ' + hc('z1', '0') + ' + ' + hc('z2', '0') + ' = 0$', 7.5], ['③ $(3f)(0) = 3\\cdot f(0) = 3\\cdot ' + hc('z3', '0') + ' = 0$', 10]];
  const ro = 1 - A(k, X0);
  rows.forEach(([s, k0], i) => {
    const a = Math.max((i === 0 ? A(k, k0) : FA(k, [0, 8.6, 11.1][i])) * ro, 0); const y = 350 + i * 90;
    put('su-r' + i, s, { x: LX, y, size: 40, color: C.ink, a: a > 0 ? Math.max(a, 0.002) : 0 });
    if (a > 0) tick('su-k' + i, rEnd('su-r' + i) + 40, y, A(k, k0 + 1.6) * ro);
  });
  if (ro > 0) { land(k, 'su-r1', 'z1', ctr('su-o'), '0', 8.6, { from: C.ink }); land(k, 'su-r1', 'z2', ctr('su-o'), '0', 8.6, { from: C.ink, silent: true }); land(k, 'su-r2', 'z3', ctr('su-o'), '0', 11.1, { from: C.ink }); }
  term('su-t', '$W$ 是 $\\mathbb P_2$ 的子空间', 'subspace', LX, 640, A(k, 12.2) * ro, 'l', 44);
  const ua = A(k, X0 + 0.5);
  put('su-u', '换成都从 1 米高扔：$h(0) = 1$', { x: LX, y: 350, size: 40, color: C.ink, a: ua });
  const ub = A(k, X0 + 2);
  if (ub > 0) { put('su-v', `$(f + g)(0) = 1 + 1 = 2$，跑出去了`, { x: LX, y: 450, size: 40, color: C.ink, a: ub }); cross('su-x', rEnd('su-v') + 40, 450, A(k, X0 + 3)); }
  const uc = A(k, X0 + 4.5);
  if (uc > 0) { put('su-z', '$\\mathbf 0$ 的 $h(0) = 0 \\ne 1$，零向量都不在里面', { x: LX, y: 550, size: 40, color: C.ink, a: uc }); cross('su-x2', rEnd('su-z') + 40, 550, A(k, X0 + 5.5)); }
  put('su-n', '不是子空间', { x: LX, y: 660, size: 46, weight: 900, color: C.redD, a: A(k, X0 + 7) });
  say(k, [[0, '向量空间里也有子空间：从地面扔出去的所有轨迹'], [1.5, '它们都从 0 出发：h(0) 等于 0'],
    [5.5, '子空间要过三关。第一关：零多项式在 0 时刻是 0，在里面'], [7.5, '第二关：两个加起来，起点是 0 加 0，还是 0'],
    [10, '第三关：乘一个数，比如 3：3 乘 0 还是 0'], [11.6, '换成别的轨迹、别的数也一样'], [12.2, '三关全过，W 是 P₂ 的一个子空间'],
    [X0, '换成都从 1 米高扔呢'], [X0 + 2, '两个加起来，起点变成 2 米，跑出去了'], [X0 + 4.5, '而且零多项式起点是 0，不是 1，零向量都不在里面'],
    [X0 + 7, '所以这个不是子空间']]);
  frame();
}
/** 7.1.4 线性无关、基：1、t、t² 三块积木 */
const PI4 = mkP(1290, 560, 265, 52, -1.3, 1.85, -3.6, 4.6);
function basis(t, k) {
  bgManga();
  head('ba', '— 7.1.4');
  const P = PI4;
  axesP(P, 1, 'ba', { tlab: [-1, 1] });
  const fns = [t => 1, t => t, t => t * t], bk = [1.5, 2.7, 3.9];
  fns.forEach((f, i) => {
    const e = ease.inOutSine(seg(k, Q(bk[i]), Q(bk[i]) + 2 * B));
    curveP(P, f, -1.3, lerp(-1.3, 1.85, e), KB[i][0], 1, 6);
    cue('ba-b' + i, 'whoosh', e > 0 && k < Q(bk[i]) + 0.3);
  });
  chip('ba-l0', '$1$', px(P, 0.55, 1)[0], px(P, 0.55, 1)[1] - 32, A(k, 1.5), KB[0][1], 32);
  chip('ba-l1', '$t$', px(P, 1.6, 1.6)[0] + 14, px(P, 1.6, 1.6)[1] + 38, A(k, 2.7), KB[1][1], 32);
  chip('ba-l2', '$t^2$', px(P, -1.12, 1.25)[0], px(P, -1.12, 1.25)[1] - 40, A(k, 3.9), KB[2][1], 32);
  put('ba-h', `$h_1 = ${polyT(H1, 'y')}$`, { x: LX, y: 250, size: 42, color: K1[1], a: A(k, 0.5) });
  const F0 = 7.5, fa = Math.max(0.002, ease.inOutCubic(seg(k, Q(F0) - FD, Q(F0) - 0.3)));
  put('ba-c', `$= ${hc('e0', '1')}\\cdot\\textcolor{${KB[0][1]}}{1} + ${hc('e1', '8')}\\cdot\\textcolor{${KB[1][1]}}{t} + (${hc('e2', '-5')})\\cdot\\textcolor{${KB[2][1]}}{t^2}$`, { x: LX + 72, y: 340, size: 42, color: C.ink, a: fa });
  [0, 1, 2].forEach(i => land(k, 'ba-c', 'e' + i, sp('ba-h', 'y' + i), String(H1[i]), F0, { fromTex: String(Math.abs(H1[i])), d: 2, silent: i > 0, from: K1[1] }));
  // 线性无关：一个组合处处为 0 → 系数全是 0
  const I0 = F0 + 3.5, O1 = I0 + 18, lo = ease.inCubic(seg(k, Q(O1), Q(O1) + 0.9)), dx = -1500 * lo;
  const z = A(k, I0);
  if (z > 0) { ctx.save(); ctx.globalAlpha = z; ctx.strokeStyle = C.ink; ctx.lineWidth = 15; ctx.beginPath(); ctx.moveTo(...px(P, -1.3, 0)); ctx.lineTo(...px(P, 1.85, 0)); ctx.stroke(); ctx.strokeStyle = C.mid; ctx.lineWidth = 10; ctx.stroke(); ctx.restore(); }
  if (lo < 1) {
    put('ba-i', '$c_0\\cdot 1 + c_1 t + c_2 t^2 = 0$<span style="font-size:0.8em">（每个 $t$ 都成立）</span>', { x: LX + dx, y: 450, size: 40, color: C.ink, a: z });
    const subs = [[0, I0 + 3.5, `代 $t = ${hc('t', '0')}$：$c_0 = 0$`], [1, I0 + 7.5, `代 $t = ${hc('t', '1')}$：$c_1 + c_2 = 0$`], [-1, I0 + 11.5, `代 $t = ${hc('t', '-1')}$：$-c_1 + c_2 = 0$`]];
    subs.forEach(([tv, k0, s], i) => {
      const da = A(k, k0 - 2.5, 0.3), y = 540 + i * 90;
      dotAt(px(P, tv, 0), C.red, 10, da);
      chip('ba-d' + i, `$t = ${tv}$`, px(P, tv, 0)[0] + (tv === 0 ? 62 : 0), px(P, tv, 0)[1] + 44, da * (1 - lo), C.ink2, 30); if (da * (1 - lo) > 0.01 && tv) hide('batl' + tv);
      put('ba-s' + i, s, { x: LX + dx, y, size: 40, color: C.ink, a: FA(k, k0) });
      if (k >= Q(k0) - FD) land(k, 'ba-s' + i, 't', ctr('ba-d' + i, 22), String(tv), k0, { from: C.ink2, d: 1.6 });
    });
    put('ba-sum', '两式相加：$2c_2 = 0$，所以 $c_2 = 0$，$c_1 = 0$', { x: LX + dx, y: 810, size: 40, color: C.ink, a: A(k, I0 + 14.5) });
    cue('ba-lo', 'whoosh', lo > 0 && k < Q(O1) + 0.3);
  }
  const N0 = O1 + 1;
  put('ba-l0t', '只有系数全是 0 才行', { x: LX, y: 440, size: 38, weight: 700, color: C.ink, a: A(k, N0) });
  term('ba-li', '$1, t, t^2$ 线性无关', 'linearly independent', LX, 530, A(k, N0 + 0.8), 'l', 42);
  put('ba-sp', '任何 $a + bt + ct^2$ 都是它们的组合：张成 $\\mathbb P_2$', { x: LX, y: 620, size: 38, weight: 700, color: C.ink, a: A(k, N0 + 3) });
  term('ba-b', '$\\mathcal B = \\{1, t, t^2\\}$ 是 $\\mathbb P_2$ 的一组基', 'basis', LX, 710, A(k, N0 + 6), 'l', 44);
  say(k, [[0, '每条抛物线都能拆成几块积木'], [1.5, '三块积木：常数 1，t，还有 t 平方'],
    [F0 - 2, '球的轨迹就是：1 份常数，8 份 t，负 5 份 t 平方'],
    [I0, '这三块积木线性无关吗？假设某个组合处处都等于 0'], [I0 + 1, '在图上挑几个时刻代进去'], [I0 + 3.5, '代 t 等于 0，后两项都没了：c₀ 等于 0'],
    [I0 + 7.5, '代 t 等于 1：c₁ 加 c₂ 等于 0'], [I0 + 11.5, '代 t 等于负 1：负 c₁ 加 c₂ 等于 0'], [I0 + 14.5, '两式一加，c₂ 等于 0，c₁ 也只能是 0'],
    [N0, '只有全取 0 才行：这三块积木线性无关'], [N0 + 3, '而每个二次以内的多项式，本来就是它们的组合'], [N0 + 6, '又无关、又张成：1、t、t 平方是 P₂ 的一组基']]);
  frame();
}
/** 7.1.5 坐标映射：多项式 → 一列数 */
function coord(t, k) {
  bgManga();
  head('co', '— 7.1.5');
  put('co-h', `$h_1 = ${polyT(H1, 'w')}$`, { x: LX, y: 250, size: 44, color: K1[1], a: A(k, 0) });
  const F0 = 3, fa = Math.max(0.002, ease.inOutCubic(seg(k, Q(F0) - FD, Q(F0) - 0.3)));
  put('co-v', `$[\\mathbf h_1]_{\\mathcal B} = ${vecT(H1, 'v')}$`, { x: LX, y: 420, size: 44, color: C.ink, a: k >= Q(F0) - FD ? fa : 0 });
  if (k >= Q(F0) - FD) [0, 1, 2].forEach(i => land(k, 'co-v', 'v' + i, sp('co-h', 'w' + i), String(H1[i]), F0, { fromTex: String(Math.abs(H1[i])), d: 2.2, silent: i > 0, from: K1[1] }));
  ['初始高度（米）', '初速度（米/秒）', '重力那一项'].forEach((s, i) => { const p = sp('co-v', 'v' + i); if (p) put('co-lb' + i, s, { x: (boxOf('co-v')?.x1 ?? p[0] + 50) + 24, y: p[1], size: 30, weight: 700, color: C.ink2, a: A(k, F0 + 1.5 + i * 0.9) }); });
  term('co-t', '坐标映射：$\\mathbf h \\mapsto [\\mathbf h]_{\\mathcal B}$', 'coordinate mapping', LX, 620, A(k, F0 + 5.5), 'l', 44);
  // 右边：电梯里的球 —— 先加再取坐标 = 先取坐标再加（同一组数，不算出来）
  const S0 = F0 + 8;
  put('co-h2', `$h_2 = ${polyT(H2, 'q', true)}$`, { x: 1000, y: 250, size: 44, color: K2[1], a: A(k, S0) });
  const L1 = S0 + 2, a1 = FA(k, L1);
  put('co-s', `$[\\mathbf h_1 + \\mathbf h_2]_{\\mathcal B} = ${vecT([hc('s0', '1') + ' + ' + hc('t0', '0'), hc('s1', '8') + ' + ' + hc('t1', '2'), hc('s2', '-5') + ' + ' + hc('t2', '0')], 'sx')}$`, { x: 1000, y: 400, size: 40, color: C.ink, a: a1 });
  if (a1 > 0) [0, 1, 2].forEach(i => { land(k, 'co-s', 's' + i, sp('co-v', 'v' + i), String(H1[i]), L1, { from: K1[1], silent: i > 0 }); land(k, 'co-s', 't' + i, sp('co-h2', 'q' + i), String(H2[i]), L1, { from: K2[1], silent: true }); });
  const L2 = L1 + 4, a2 = FA(k, L2);
  put('co-s2', `$= ${vecT(H1.map((v, i) => hc('x' + i, String(v))), 'xx')} + ${vecT(H2.map((v, i) => hc('y' + i, String(v))), 'yy')} = [\\mathbf h_1]_{\\mathcal B} + [\\mathbf h_2]_{\\mathcal B}$`, { x: 1060, y: 570, size: 40, color: C.ink, a: a2 });
  if (a2 > 0) [0, 1, 2].forEach(i => { land(k, 'co-s2', 'x' + i, sp('co-s', 's' + i), String(H1[i]), L2, { from: K1[1], silent: i > 0 }); land(k, 'co-s2', 'y' + i, sp('co-s', 't' + i), String(H2[i]), L2, { from: K2[1], silent: true }); });
  const sa = A(k, L2 + 2);
  if (sa > 0) { put('co-sc', '先加再取坐标 = 先取坐标再加', { x: 1000, y: 705, size: 36, weight: 700, color: C.ink2, a: sa }); tick('co-sk', rEnd('co-sc') + 40, 705, sa); }
  // 数乘：每个系数都乘 2
  const L3 = L2 + 5, a3 = FA(k, L3);
  put('co-c', `$[2\\mathbf h_1]_{\\mathcal B} = ${vecT(H1.map((v, i) => '2\\cdot ' + hc('m' + i, v < 0 ? '(' + v + ')' : String(v))), 'mm')}$`, { x: LX, y: 800, size: 38, color: C.ink, a: a3 });
  if (a3 > 0) [0, 1, 2].forEach(i => { land(k, 'co-c', 'm' + i, sp('co-v', 'v' + i), H1[i] < 0 ? '(' + H1[i] + ')' : String(H1[i]), L3, { fromTex: String(H1[i]), from: K1[1], silent: i > 0 }); });
  const L4 = L3 + 4, a4 = FA(k, L4);
  if (a4 > 0) put('co-c2', `$= 2\\,${vecT(H1.map((v, i) => hc('n' + i, String(v))), 'nn')}$`, { x: (boxOf('co-c')?.x1 ?? 560) + 14, y: 800, size: 38, color: C.ink, a: a4 }); else hide('co-c2');
  if (a4 > 0) [0, 1, 2].forEach(i => land(k, 'co-c2', 'n' + i, sp('co-c', 'm' + i), String(H1[i]), L4, { fromTex: H1[i] < 0 ? '(' + H1[i] + ')' : String(H1[i]), from: K1[1], silent: i > 0 }));
  term('co-lin', '换成别的也一样：坐标映射是线性的', 'linear', 1000, 820, A(k, L4 + 2), 'l', 38);
  say(k, [[0, '有了基，每个多项式都能翻译成一列数'], [F0 - 2.2, '三个系数一起飞过去：这叫 h₁ 相对于基 B 的坐标'],
    [F0 + 1.5, '1 是初始高度，8 是初速度，负 5 是重力那一项'], [F0 + 5.5, '把每个向量送到它的坐标，这个对应叫坐标映射'],
    [S0, '电梯的高度 h₂，也写出三个系数'], [L1 - FD, '两个加起来再取坐标：系数一对一对相加'],
    [L2 - FD, '拆开，正好是两列坐标相加'], [L2 + 2, '先加再取坐标，等于先取坐标再加'],
    [L3 - FD, '乘一个数：每个系数都乘 2'], [L4 - FD, '把 2 提到外面，就是 2 乘原来的坐标'],
    [L4 + 2, '换成别的多项式、别的数，每一步都一样：坐标映射是线性的']]);
  frame();
}
/** 右上角的小示意：ℙ₂ → ℝ³（4 个点） */
const DPT = [[0.3, 0.3], [0.7, 0.25], [0.35, 0.72], [0.72, 0.68]];
function boxes2(key, X, Y, a, link = 0, sz = [220, 200], cols = [K1[0], K2[0], KS[0], KM[0]], rlab = '$\\mathbb R^3$') {
  if (a <= 0.001) return;
  const [w, h] = sz, gap = 120;
  [[X, '$\\mathbb P_2$'], [X + w + gap, rlab]].forEach(([x, lab], b) => {
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.line; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x, Y, w, h, 16); ctx.fill(); ctx.stroke(); ctx.restore();
    reg({ kind: 'rect', x, y: Y, w, h, inset: 4, outset: 3 });
    put(`${key}bl${b}`, lab, { x: x + w / 2, y: Y - 26, size: 36, color: C.ink, a, anchor: 'c' });
    DPT.forEach(([u, v], i) => dotAt([x + u * w, Y + v * h], cols[i], 9, a));
  });
  arrow([X + w + 14, Y + h / 2], [X + w + gap - 14, Y + h / 2], C.ink, 3, a);
  put(key + 'al', '坐标', { x: X + w + gap / 2, y: Y + h / 2 - 30, size: 28, weight: 700, color: C.ink2, a, anchor: 'c' });
  if (link > 0) DPT.forEach(([u, v], i) => { const p = [X + u * w, Y + v * h], q = [X + w + gap + u * w, Y + v * h]; dashed(p, [lerp(p[0], q[0], link), lerp(p[1], q[1], link)], cols[i], 3, a * 0.8); });
}
/** 7.1.6（一）：为什么每组基一样多 —— 用坐标搬回 ℝ³ */
function dim(t, k) {
  bgManga();
  head('di', '— 7.1.6');
  boxes2('di', 1300, 240, A(k, 0), ease.inOutCubic(seg(k, Q(3), Q(3) + 1.2)));
  const E = (v, p) => vecT(v.map((x, i) => hc(p + i, String(x))), p + 'v');
  put('di-0', `$\\mathbb P_2$ 里拿 4 个：$1,\\ t,\\ t^2,\\ h_1 = ${polyT(H1, 'h')}$`, { x: LX, y: 240, size: 38, color: C.ink, a: A(k, 0.5) });
  const L1 = 4, a1 = FA(k, L1);
  put('di-1', `坐标：$${vecT([1, 0, 0])},\\ ${vecT([0, 1, 0])},\\ ${vecT([0, 0, 1])},\\ ${E(H1, 'c')}$`, { x: LX, y: 360, size: 36, color: C.ink, a: a1 });
  if (a1 > 0) [0, 1, 2].forEach(i => land(k, 'di-1', 'c' + i, sp('di-0', 'h' + i), String(H1[i]), L1, { fromTex: String(Math.abs(H1[i])), from: K1[1], silent: i > 0 }));
  put('di-2', '$\\mathbb R^3$ 里 4 个向量一定相关：3 个方程、4 个未知数，一定有自由变量', { x: LX, y: 470, size: 34, color: C.ink, a: A(k, L1 + 2.5) });
  const L3 = L1 + 6.5, a3 = FA(k, L3);
  put('di-3', `$${hc('k0', '1')}\\cdot${vecT([1, 0, 0])} + ${hc('k1', '8')}\\cdot${vecT([0, 1, 0])} ${hc('k2', '-\\,5')}\\cdot${vecT([0, 0, 1])} - 1\\cdot${E(H1, 'd')} = \\mathbf 0$`, { x: LX, y: 580, size: 36, color: C.ink, a: a3 });
  if (a3 > 0) { [0, 1, 2].forEach(i => land(k, 'di-3', 'k' + i, sp('di-1', 'c' + i), ['1', '8', '-\\,5'][i], L3, { fromTex: String(H1[i]), from: K1[1], silent: i > 0 })); [0, 1, 2].forEach(i => land(k, 'di-3', 'd' + i, sp('di-1', 'c' + i), String(H1[i]), L3, { from: K1[1], silent: true })); }
  put('di-4', '坐标映射是线性的：$[\\,1\\cdot 1 + 8\\cdot t - 5\\cdot t^2 - h_1\\,]_{\\mathcal B} = \\mathbf 0$', { x: LX, y: 700, size: 36, color: C.ink, a: A(k, L3 + 3) });
  put('di-5', '坐标是 0 的只有零多项式：$1\\cdot 1 + 8\\cdot t - 5\\cdot t^2 - h_1 = 0$，4 个相关', { x: LX, y: 790, size: 36, color: C.ink, a: A(k, L3 + 6) });
  term('di-t', '每组基都正好 3 个：维数 $\\dim \\mathbb P_2 = 3$', 'dimension', LX, 880, A(k, L3 + 12), 'l', 40);
  say(k, [[0, '维数就是基里有几个向量'], [0.3, '可是换一组基，个数会不会变'], [0.5, '在 P₂ 里随便拿 4 个'],
    [L1 - FD, '用坐标映射送到 R³'], [L1 + 2.5, 'R³ 里 4 个向量：3 个方程、4 个未知数'], [L1 + 4, '一定有自由变量，所以一定线性相关'],
    [L3 - FD, '比如这一组：1 份、8 份、负 5 份，再减 1 份'], [L3 + 3, '坐标映射是线性的，这个组合的坐标是 0'],
    [L3 + 6, '坐标全是 0，只能是零多项式：这 4 个也相关'], [L3 + 8, '换成任何 4 个，每一步都一样'],
    [L3 + 9.5, '所以 P₂ 里无关的最多 3 个：任何一组基最多 3 个'], [L3 + 11, '要是有一组基只有 2 个，坐标就落在 R² 里'], [L3 + 11.5, '1、t、t 平方送过去，3 个必然相关，矛盾：基至少 3 个'],
    [L3 + 12, '每组基都正好 3 个：P₂ 的维数是 3']]);
  frame();
}
/** 7.1.6（二）：别的空间的维数；函数空间是无限维 */
const PSp = mkP(1060, 740, 115, 150, 0, 6, 0, 1.6);
const unitM = (i, j) => `\\begin{bmatrix} ${[0, 1].map(r => [0, 1].map(c => (r === i && c === j ? '1' : '0')).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
function dim2(t, k) {
  bgManga();
  head('dj', '— 7.1.6');
  const rows = [['$\\mathbb P_2$：$1,\\ t,\\ t^2$', '$3$', 0.5], ['$\\mathbb P_n$：$1,\\ t,\\ \\dots,\\ t^n$', '$n + 1$', 2], [`$M_{2\\times 2}$：$${unitM(0, 0)}\\ ${unitM(0, 1)}\\ ${unitM(1, 0)}\\ ${unitM(1, 1)}$`, '$4$', 4]];
  rows.forEach(([s, d, k0], i) => { const y = [250, 340, 460][i]; put('dj-r' + i, s, { x: LX, y, size: 38, color: C.ink, a: A(k, k0) }); put('dj-d' + i, '维数 ' + d, { x: 860, y, size: 38, weight: 900, color: C.orangeD, a: A(k, k0 + 1) }); });
  // 函数空间：尖峰函数
  const S0 = 7.5;
  axesP(PSp, A(k, S0), 'sp', { tlab: [1, 2, 3, 4, 5], hlab: 1, tstep: 1 });
  const KC5 = [K1, K1, K1, K1, K1];
  for (let j = 1; j <= 5; j++) {
    const a = A(k, S0 + 1 + (j - 1) * 0.6); if (a <= 0) continue;
    const p = px(PSp, j, 0), q = px(PSp, j, a);
    ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.strokeStyle = KC5[j - 1][0]; ctx.lineWidth = 5; ctx.stroke(); ctx.restore();
    dotAt(q, KC5[j - 1][0], 9);
    put('sp-d' + j, `$\\delta_${j}$`, { x: q[0], y: q[1] - 36, size: 32, color: KC5[j - 1][1], a, anchor: 'c' });
    cue('sp-s' + j, 'tick', k < Q(S0 + 1 + (j - 1) * 0.6) + 0.3);
  }
  chip('sp-c', '$\\delta_k$：只在第 $k$ 秒是 1，别的时刻都是 0', 1400, 350, A(k, S0 + 1), C.ink, 32);
  put('dj-f', '函数空间：', { x: LX, y: 580, size: 38, color: C.ink, a: A(k, S0) });
  put('dj-p1', '$c_1\\delta_1 + c_2\\delta_2 + \\dots + c_N\\delta_N = 0$', { x: LX, y: 670, size: 38, color: C.ink, a: A(k, S0 + 5) });
  put('dj-p2', '代 $t = k$：只剩 $c_k\\cdot 1 = 0$，所以每个 $c_k = 0$', { x: LX, y: 760, size: 38, color: C.ink, a: A(k, S0 + 7.5) });
  const ka = A(k, S0 + 7.5);
  if (ka > 0) { const jj = 1 + Math.floor(Math.max(0, seg(k, Q(S0 + 7.5), Q(S0 + 7.5) + 5 * B)) * 4.99); ring(...px(PSp, jj, 1), 24, C.red, ka, 5); }
  term('dj-inf', '$N$ 想多大就多大：没有有限的基，无限维', 'infinite-dimensional', LX, 860, A(k, S0 + 11), 'l', 40);
  put('dj-d3', '维数 $\\infty$', { x: 860, y: 580, size: 38, weight: 900, color: C.orangeD, a: A(k, S0 + 11) });
  say(k, [[0, '其他空间也一样，数一数基'], [0.5, 'P₂ 是 3'], [2, 'n 次以内的多项式，有 n 加 1 块积木'], [4, '2 乘 2 的矩阵，四个格子各放一个 1：维数是 4'],
    [S0, '那所有函数呢？'], [S0 + 1, '做一种尖峰函数：只在第 k 秒等于 1，其他时刻都是 0'], [S0 + 5, '假设它们的某个组合处处为 0'],
    [S0 + 7.5, '代 t 等于 k，别的尖峰都是 0，只剩第 k 个系数：它只能是 0'],
    [S0 + 11, '要多少个无关的都有。如果维数是有限的 d，d 加 1 个就一定相关，矛盾：函数空间是无限维的']]);
  frame();
}
/** 7.1.7（一）：坐标映射又线性、又一一对应 → 同构 */
function iso(t, k) {
  bgManga();
  head('is', '— 7.1.7');
  boxes2('is', 1300, 240, A(k, 0), ease.inOutCubic(seg(k, Q(3), Q(3) + 1.2)));
  put('is-0', '坐标映射 $\\mathbf h \\mapsto [\\mathbf h]_{\\mathcal B}$：', { x: LX, y: 250, size: 40, color: C.ink, a: A(k, 0) });
  const R = [['① 线性的（刚证过）', 1], ['② 一对一：坐标 $(1, 8, -5)$ 只能来自 $1 + 8t - 5t^2$', 3], ['③ 映上：任何三个数，比如 $(2, 0, 3)$，都来自 $2 + 3t^2$', 6.5]];
  R.forEach(([s, k0], i) => { const y = 350 + i * 100, a = A(k, k0); put('is-r' + i, s, { x: LX, y, size: 38, color: C.ink, a }); if (a > 0) tick('is-k' + i, rEnd('is-r' + i) + 40, y, A(k, k0 + 1.5)); });
  term('is-t', '又线性、又一一对应：同构', 'isomorphism', LX, 700, A(k, 10), 'l', 46);
  const ca = POP(k, 12.5);
  if (ca) { put('is-c', '$\\mathbb P_2 \\cong \\mathbb R^3$', { x: LX + 40, y: 840, size: 64, color: C.orangeD, anchor: 'l', k: ca, o: [LX + 200, 840] }); cue('is-c', 'pop', k < Q(12.5) + 0.3); }
  say(k, [[0, '把坐标映射的性质凑齐'], [1, '它是线性的，刚证过'], [3, '一对一：坐标就是系数，同一列数只能来自同一个多项式'],
    [6.5, '映上：随便给三个数，比如 2、0、3，2 加 3t 平方就是它'], [8.5, '换成别的数也一样'], [10, '又线性、又一一对应，这种映射叫同构'], [12.5, 'P₂ 和 R³ 同构']]);
  frame();
}
/** 7.1.7（二）：左边加抛物线，右边加箭头，一模一样 */
const PI7 = mkP(190, 800, 330, 42, 0, 1.85, 0, 9);
const S3 = 0.45, VV3 = c => [c[0] * S3, c[1] * S3, c[2] * S3];
function iso2(t, k) {
  bgManga();
  head('i2', '— 7.1.7');
  const P = PI7;
  axesP(P, A(k, 0), 'i2');
  const cam = camera3d({ W: 1920, H: 1080, pitch: (window.__P ?? 0.32), yaw: lerp((window.__Y ?? 1.9), (window.__Y ?? 1.9) + 0.15, seg(k, 0, 24)), dist: 24, focal: (window.__F ?? 3000), target: M([0.3, 2.3, -1.1]), cx: 1390, cy: 560 });
  const ax = A(k, 0);
  if (ax > 0) {
    [[[-0.8, 0, 0], [1.8, 0, 0]], [[0, -0.6, 0], [0, 5.3, 0]], [[0, 0, -2.9], [0, 0, 1.4]]].forEach(([p, q]) => arrow(pr(cam, p), pr(cam, q), C.ink, 2.5, ax));
    [['$x_1$', [2.15, 0, 0]], ['$x_2$', [0, 5.7, 0]], ['$x_3$', [0, 0, 1.75]]].forEach(([s, Pp], i) => { const p = pr(cam, Pp); put('i2ax' + i, s, { x: p[0], y: p[1], size: 34, color: C.ink, a: ax, anchor: 'c', extra: LB }); });
  }
  const steps = [[H1, h1, K1, 1, T1END, 'h_1'], [H2, h2, K2, 4.5, 1.85, 'h_2'], [HS, hs, KS, 8, 1.85, 'h_1 + h_2']];
  steps.forEach(([c, f, K, k0, te, nm], i) => {
    const e = ease.inOutSine(seg(k, Q(k0), Q(k0) + 4 * B)); if (e <= 0) return;
    curveP(P, f, 0, te * e, K[0], 1, i === 2 ? 7 : 6);
    const v = VV3(c).map(x => x * e);
    if (i === 2) { dashed(pr(cam, VV3(H1)), pr(cam, VV3(HS).map((x, j) => lerp(VV3(H1)[j], x, e))), K2[0], 3, 0.9); dashed(pr(cam, VV3(H2)), pr(cam, VV3(HS).map((x, j) => lerp(VV3(H2)[j], x, e))), K1[0], 3, 0.9); }
    arrow(pr(cam, [0, 0, 0]), pr(cam, v), K[0], 7, 1);
    cue('i2-' + i, 'whoosh', k < Q(k0) + 0.3);
    const la = A(k, k0 + 4 * B / 1), tip = pr(cam, VV3(c));
    chip('i2-v' + i, `$(${c.join(',\\,')})$`, tip[0] + [-20, 0, 110][i], tip[1] + [46, -48, -10][i], la, K[1], 30);
    const tq = [0.55, 1.5, 1.15][i], lp = px(P, tq, f(tq));
    chip('i2-p' + i, `$${nm}$`, lp[0] + [0, 10, 20][i], lp[1] + [44, 40, -36][i], la, K[1], 30, 'c');
  });
  const F0 = 13, fa = A(k, F0);
  if (fa > 0) {
    ctx.save(); ctx.globalAlpha = fa; ctx.fillStyle = C.mid; ctx.fillRect(120, 170, 12, 110); ctx.restore();
    const n = put('i2-f', `每个 $n$ 维向量空间 <span class="i2-k" style="color:${C.orangeD}">$\\cong \\mathbb R^n$</span>`, { x: 156, y: 225, size: 54, weight: 900, color: C.ink, a: fa });
    const ul = ease.inOutCubic(seg(k, Q(F0) + 0.6, Q(F0) + 1.4));
    if (n && ul > 0) { const el = n.querySelector('.i2-k'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc; ulLine(cx - w / 2 - 4, cx + w / 2 + 4, cy + 40, ul); }
  }
  say(k, [[0, '最后把两边放在一起看'], [1, '左边一条抛物线，右边就是一根箭头'], [4.5, '电梯的高度，对应另一根箭头'],
    [8, '左边两条曲线叠起来，右边两根箭头按平行四边形加起来，落点正好是 1、10、负 5'],
    [F0, '任何一个 n 维空间，取一组基，坐标映射就是同构：它就是换了身衣服的 Rⁿ'], [F0 + 4, '所以前面在 Rⁿ 里学的所有方法，在这里全都能用']]);
  frame();
}

const EPTITLE = ['向量空间', 'Vector Spaces'];
const EP_SCENES = { hook, title, add, axioms, poly, poly2, more, sub, basis, coord, dim, dim2, iso, iso2 };
const EP_CONT = new Set(['axioms', 'poly2']);
const EP_FADE = new Set(['hook>title', 'title>add']);
const EP_NOPANEL = new Set(Object.keys(EP_SCENES));
const EP_KPOF = { add: 1, axioms: 1, poly: 2, poly2: 2, more: 2, sub: 3, basis: 4, coord: 5, dim: 6, dim2: 6, iso: 7, iso2: 7 };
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
