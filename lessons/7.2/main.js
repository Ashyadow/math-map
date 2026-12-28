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
// 7.2 线性映射与基变换 —— 给抛出的球拍两张快照：T(h) = (h(0), h(1))
const EPNO = '7.2';
const KPN = { 1: ['一般线性变换的核与像', 'Kernel & Image'], 2: ['秩-零化度定理', 'Rank–Nullity Theorem'],
  3: ['线性变换在一组基下的矩阵', 'Matrix of T Relative to a Basis'], 4: ['基变换矩阵', 'Change-of-Coordinates Matrix'], 5: ['线性映射空间', 'The Space of Linear Maps'] };
const H1 = [1, 8, -5], H2 = [0, 2, 0], HS = [1, 10, -5];
const pv = c => t => c[0] + c[1] * t + c[2] * t * t;
const h1 = pv(H1), h2 = pv(H2), hs = pv(HS), h12 = t => 2 * h1(t);
const T1END = (8 + Math.sqrt(84)) / 10;          // h₁ 落地的时刻
// 每个对象整期一个颜色
const K1 = [C.orange, C.orangeD], K2 = [C.gold, C.goldD], KS = [C.violet, C.violetD], KM = [C.cyan, C.cyanD], KG = [C.green, C.greenD];
const KB = [[C.cyan, C.cyanD], [C.gold, C.goldD], ['#8D9BC9', '#5A6796']];   // 积木 1、t、t²
const BT = ['1', 't', 't^2'];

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
// ── 7.2 主线：两张快照 T(h) = (h(0), h(1))
const HM = [1, 4, -1], hM = pv(HM), HK = [0, 4, -4], hK = pv(HK);
const KE = K1, KP = KM, KK = KS;                     // 地球的球、小星球的球、核里的轨迹
const v2 = (a, b, pre) => vecT([a, b], pre);
/** 快照：t 时刻一条红虚线，曲线和它的交点打红点 */
function snap(P, t, a, key, lab = true) {
  if (a <= 0.001) { hide(key + 'l'); return; }
  dashed(px(P, t, P.hb), px(P, t, P.ht + 0.2), C.redD, 3, a * 0.8);
  if (lab) chip(key + 'l', `第 ${t} 秒`, px(P, t, P.ht + 0.2)[0] - (t === 0 ? 62 : 0), px(P, t, P.ht + 0.2)[1] - 6, a, C.redD, 28);
}
function snapDot(P, f, t, a, key, side = 'l', col = C.redD) {
  if (a <= 0.001) { hide(key); return null; }
  const p = px(P, t, f(t)); dotAt(p, C.red, 9, a);
  const v = Math.round(f(t) * 100) / 100;
  return chip(key, '$' + v + '$', p[0] + (side === 'l' ? -44 : 44), p[1] - 30, a, col, 30);
}
const PH2 = mkP(560, 800, 440, 75, 0, 1.85, 0, 5.4);
function hook(t, k) {
  bgManga();
  const MV = 9, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const P = shiftP(PH2, 420 * mv);
  axesP(P, ease.outCubic(seg(k, 0, 0.4)), 'hk');
  const F0 = Q(0.6), F1 = Q(4.6), u = seg(k, F0, F1), tt = 1.85 * u;
  curveP(P, hE_, 0, Math.min(tt, T1END), KE[0]); curveP(P, hM, 0, tt, KP[0]);
  ball(px(P, Math.min(tt, T1END), Math.max(0, hE_(Math.min(tt, T1END)))), ease.outCubic(seg(k, 0, 0.4)), 13, KE[0]);
  ball(px(P, tt, hM(tt)), ease.outCubic(seg(k, 0, 0.4)), 13, KP[0]);
  cue('hk-fly', 'whoosh', u > 0 && k < F0 + 0.3);
  const k1 = F0 + (F1 - F0) / 1.85;
  const s0 = ease.outCubic(seg(k, F0, F0 + 0.3)), s1 = ease.outCubic(seg(k, k1, k1 + 0.3));
  snap(P, 0, s0, 'hk-s0'); snap(P, 1, s1, 'hk-s1');
  cue('hk-f0', 'pop', s0 > 0 && k < F0 + 0.3); cue('hk-f1', 'pop', s1 > 0 && k < k1 + 0.3);
  const ca = A(k, 6);
  snapDot(P, hE_, 0, ca, 'hk-d0', 'l'); snapDot(P, hE_, 1, ca, 'hk-d1', 'l');
  const la = A(k, 2.5);
  chip('hk-le', '地球', px(P, 1.5, hE_(1.5))[0] + 30, px(P, 1.5, hE_(1.5))[1] + 4, la, KE[1], 28, 'l');
  chip('hk-lm', '重力小的星球', px(P, 1.6, hM(1.6))[0], px(P, 1.6, hM(1.6))[1] - 40, la, KP[1], 28);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '两条完全不同的轨迹', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `照片却<span class="hk-key" style="color:${C.orangeD}">一模一样</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) { const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc; ulLine(cx - w / 2 - 6, cx + w / 2 + 6, cy + 42, ul); }
  say(k, [[0, '地球和小星球上，各扔一个球'], [2.5, '第 0 秒、第 1 秒各拍一张'],
    [6, '两张照片一模一样：1 米，4 米'], [MV, '分得出是哪个球吗？']]);
  frame();
}
const hE_ = h1;
const PA = mkP(1180, 820, 340, 80, 0, 1.85, 0, 6.6);
/** 7.2.1（一）：拍照是一个线性变换 */
function map(t, k) {
  bgManga();
  head('mp', '— 7.2.1');
  const P = PA;
  axesP(P, 1, 'mp');
  curveP(P, hE_, 0, T1END, KE[0]);
  snap(P, 0, 1, 'mp-s0'); snap(P, 1, 1, 'mp-s1');
  put('mp-T', `拍照：$T(\\mathbf h) = ${v2('h(0)', 'h(1)', 'td')}$`, { x: LX, y: 250, size: 40, color: C.ink, a: A(k, 0.5) });
  put('mp-T2', '$T:\\ \\mathbb P_2 \\to \\mathbb R^2$', { x: 600, y: 250, size: 40, color: C.ink2, a: A(k, 2) });
  // h_E 的两张照片
  const d0 = A(k, 3.5);
  snapDot(P, hE_, 0, d0, 'mp-e0', 'l', KE[1]); snapDot(P, hE_, 1, d0, 'mp-e1', 'r', KE[1]);
  const L1 = 6.5;
  put('mp-1', `$T(\\mathbf h_E) = ${v2('1', '4', 'a')}$`, { x: LX, y: 380, size: 38, color: KE[1], a: k >= Q(L1) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L1) - FD, Q(L1)))) : 0 });
  if (k >= Q(L1) - FD) { land(k, 'mp-1', 'a0', ctr('mp-e0'), '1', L1, { from: KE[1], d: 1.8 }); land(k, 'mp-1', 'a1', ctr('mp-e1'), '4', L1, { from: KE[1], d: 1.8, silent: true }); }
  // 电梯 h₂ = 2t
  const E0 = 9, e2 = ease.inOutSine(seg(k, Q(E0), Q(E0) + 3 * B));
  curveP(P, h2, 0, 1.85 * e2, K2[0]);
  cue('mp-el', 'whoosh', e2 > 0 && k < Q(E0) + 0.3);
  const d2 = A(k, E0 + 2.5);
  snapDot(P, h2, 0, d2, 'mp-g0', 'r', K2[1]); snapDot(P, h2, 1, d2, 'mp-g1', 'r', K2[1]);
  const L2 = E0 + 5;
  put('mp-2', `$T(\\mathbf h_2) = ${v2('0', '2', 'b')}$`, { x: LX, y: 510, size: 38, color: K2[1], a: k >= Q(L2) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L2) - FD, Q(L2)))) : 0 });
  if (k >= Q(L2) - FD) { land(k, 'mp-2', 'b0', ctr('mp-g0'), '0', L2, { from: K2[1], d: 1.8 }); land(k, 'mp-2', 'b1', ctr('mp-g1'), '2', L2, { from: K2[1], d: 1.8, silent: true }); }
  chip('mp-lh2', '$h_2 = 2t$', px(P, 1.7, h2(1.7))[0] - 20, px(P, 1.7, h2(1.7))[1] + 44, A(k, E0 + 2), K2[1], 30);
  // 和：先加再拍 = 先拍再加
  const S0 = L2 + 2.5, es = ease.inOutSine(seg(k, Q(S0), Q(S0) + 4 * B));
  if (es > 0) { curveP(P, hs, 0, 1.85 * es, KS[0], 1, 7); cue('mp-su', 'whoosh', k < Q(S0) + 0.3); }
  const d3 = A(k, S0 + 2.5);
  snapDot(P, hs, 0, d3, 'mp-s0d', 'r', KS[1]); snapDot(P, hs, 1, d3, 'mp-s1d', 'r', KS[1]);
  const L3 = S0 + 4.5;
  put('mp-3', `$T(\\mathbf h_E + \\mathbf h_2) = ${v2('1', '6', 'c')}$`, { x: LX, y: 640, size: 38, color: C.ink, a: k >= Q(L3) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L3) - FD, Q(L3)))) : 0 });
  if (k >= Q(L3) - FD) { land(k, 'mp-3', 'c0', ctr('mp-s0d'), '1', L3, { from: KS[1], d: 1.8 }); land(k, 'mp-3', 'c1', ctr('mp-s1d'), '6', L3, { from: KS[1], d: 1.8, silent: true }); }
  const ta = A(k, L3 + 1.5); if (ta > 0) tick('mp-k3', rEnd('mp-3') + 40, 640, ta);
  // 一般的证明
  const G0 = L3 + 4;
  const ga = FA(k, G0);
  put('mp-g', `$= ${v2(hc('p0', '1') + ' + ' + hc('q0', '0'), hc('p1', '4') + ' + ' + hc('q1', '2'), 'gg')} = T(\\mathbf h_E) + T(\\mathbf h_2)$`, { x: LX + 255, y: 760, size: 38, color: C.ink, a: ga });
  if (ga > 0) [0, 1].forEach(i => { land(k, 'mp-g', 'p' + i, sp('mp-1', 'a' + i), ['1', '4'][i], G0, { from: KE[1], silent: i > 0 }); land(k, 'mp-g', 'q' + i, sp('mp-2', 'b' + i), ['0', '2'][i], G0, { from: K2[1], silent: true }); });
  term('mp-lin', '$T(2\\mathbf h_E) = 2\\,T(\\mathbf h_E)$ 也一样：$T$ 是线性变换', 'linear transformation', LX, 880, A(k, G0 + 3), 'l', 36);
  chip('mp-lhE', '$h_E = 1 + 8t - 5t^2$', px(P, 1.2, 4.9)[0] + 40, px(P, 1.2, 4.9)[1] - 20, 1, KE[1], 30);
  say(k, [[0, '把拍照写成一个变换'], [0.5, 'T 把一条轨迹，送到两张照片里的高度'], [2, '从 P₂ 送到 R²'],
    [3.5, '地球那个球：第 0 秒 1 米，第 1 秒 4 米'], [L1 - 1.8, '写成一列：这个球的照片是 1、4'],
    [E0, '再拿电梯 h₂ 等于 2t 来拍'], [L2 - 1.8, '照片是 0 和 2'], [S0, '在电梯里扔球，轨迹是两个相加'],
    [L3 - 1.8, '它的照片 1 和 6，正好是两组照片相加'], [G0 - FD, '为什么？每个时刻，高度本来就是两个相加'], [G0 + 1, '1 加 0，4 加 2'],
    [G0 + 3, '乘一个数也一样，换成别的轨迹也一样'], [G0 + 4.5, '所以拍照 T 是一个线性变换']]);
  frame();
}
/** 7.2.1（二）：核 —— 两张照片都是 0 的轨迹 */
const bK = [4, 8, 12];
function ker(t, k) {
  bgManga();
  head('ke', '— 7.2.1');
  const P = PA;
  axesP(P, 1, 'ke');
  snap(P, 0, 1, 'ke-s0'); snap(P, 1, 1, 'ke-s1');
  put('ke-0', `两张照片都是 0：$T(\\mathbf h) = ${v2('0', '0', 'z')}$`, { x: LX, y: 250, size: 40, color: C.ink, a: A(k, 0.5) });
  put('ke-1', '$\\mathbf h = a + bt + ct^2$：$h(0) = a = 0$', { x: LX, y: 370, size: 38, color: C.ink, a: A(k, 2.5) });
  put('ke-2', '$h(1) = a + b + c = 0$，所以 $c = -b$', { x: LX, y: 450, size: 38, color: C.ink, a: A(k, 5) });
  put('ke-3', '$\\mathbf h = bt - bt^2 = b\\,(t - t^2)$', { x: LX, y: 540, size: 40, color: KK[1], a: A(k, 7.5) });
  bK.forEach((b, i) => {
    const k0 = 10 + i * 1.6, e = ease.inOutSine(seg(k, Q(k0), Q(k0) + 3 * B));
    if (e <= 0) return;
    const f = t => b * (t - t * t);
    curveP(P, f, 0, e, KK[0]);
    if (e < 1) ball(px(P, e, f(e)), 1, 11, KK[0]);
    cue('ke-b' + i, 'whoosh', k < Q(k0) + 0.3);
    chip('ke-lb' + i, `$b = ${b}$`, px(P, 0.5, f(0.5))[0], px(P, 0.5, f(0.5))[1] - 34, A(k, k0 + 3 * B), KK[1], 28);
  });
  const za = A(k, 10);
  dotAt(px(P, 0, 0), C.red, 9, za); dotAt(px(P, 1, 0), C.red, 9, za);
  term('ke-t', '核：$\\ker T$ = 所有 $b\\,(t - t^2)$', 'kernel', LX, 650, A(k, 15.5), 'l', 44);
  const R = [['① $\\mathbf 0 = 0\\,(t - t^2)$：$b = 0$', 19], ['② $4\\,(t - t^2) + 8\\,(t - t^2) = 12\\,(t - t^2)$', 21], ['③ $3\\cdot 4\\,(t - t^2) = 12\\,(t - t^2)$', 23.5]];
  R.forEach(([s, k0], i) => { const x = [LX, LX + 300, LX][i], y = [770, 770, 860][i]; });
  put('ke-r0', R[0][0], { x: LX, y: 745, size: 34, color: C.ink, a: A(k, 19) }); if (A(k, 19) > 0) tick('ke-k0', rEnd('ke-r0') + 34, 745, A(k, 20));
  put('ke-r1', R[1][0], { x: LX, y: 815, size: 34, color: C.ink, a: A(k, 21) }); if (A(k, 21) > 0) tick('ke-k1', rEnd('ke-r1') + 34, 815, A(k, 22.5));
  put('ke-r2', R[2][0], { x: LX, y: 885, size: 34, color: C.ink, a: A(k, 23.5) }); if (A(k, 23.5) > 0) tick('ke-k2', rEnd('ke-r2') + 34, 885, A(k, 25));
  say(k, [[0, '哪些轨迹拍出来，两张照片都是 0'], [2.5, '写成 a 加 bt 加 ct 平方：第 0 秒是 0，所以 a 等于 0'],
    [5, '第 1 秒也是 0：a 加 b 加 c 等于 0，所以 c 等于负 b'], [7.5, '只剩一种样子：b 乘 t 减 t 平方'],
    [10, '这就是从地面扔、正好第 1 秒落地的球，扔多快都行'], [15.5, '它们叫 T 的核，就像矩阵的零空间'],
    [19, '核是子空间吗？过三关：零多项式就是 b 等于 0'], [21, 'b 等于 4 和 8 的加起来，是 b 等于 12 那条'], [23.5, '乘 3，也是 b 等于 12：还在核里'], [25, '换成别的 b 也一样：三关全过，核是子空间']]);
  frame();
}
/** 7.2.1（三）：两个球的差在核里 → 照片一样 */
function same(t, k) {
  bgManga();
  head('sa', '— 7.2.1');
  const P = PA;
  axesP(P, 1, 'sa');
  snap(P, 0, 1, 'sa-s0'); snap(P, 1, 1, 'sa-s1');
  curveP(P, hE_, 0, T1END, KE[0]); curveP(P, hM, 0, 1.85, KP[0]);
  chip('sa-le', '地球', px(P, 1.5, hE_(1.5))[0] + 30, px(P, 1.5, hE_(1.5))[1] + 4, 1, KE[1], 28, 'l');
  chip('sa-lm', '小星球', px(P, 1.6, hM(1.6))[0], px(P, 1.6, hM(1.6))[1] - 40, 1, KP[1], 28);
  put('sa-e', `$\\mathbf h_E = ${polyT(H1, 'e')}$`, { x: LX, y: 250, size: 40, color: KE[1], a: A(k, 0) });
  put('sa-m', `$\\mathbf h_M = ${polyT(HM, 'm')}$`, { x: LX, y: 330, size: 40, color: KP[1], a: A(k, 0) });
  const F0 = 3.5, fa = k >= Q(F0) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(F0) - FD, Q(F0)))) : 0;
  put('sa-d', `$\\mathbf h_E - \\mathbf h_M = (${hc('p0', '1')} - ${hc('q0', '1')}) + (${hc('p1', '8')} - ${hc('q1', '4')})t + (${hc('p2', '-5')} - (${hc('q2', '-1')}))t^2$`, { x: LX, y: 430, size: 38, color: C.ink, a: fa });
  if (fa > 0) [0, 1, 2].forEach(i => { land(k, 'sa-d', 'p' + i, sp('sa-e', 'e' + i), String(H1[i]), F0, { fromTex: String(Math.abs(H1[i])), from: KE[1], d: 2, silent: i > 0 }); land(k, 'sa-d', 'q' + i, sp('sa-m', 'm' + i), String(HM[i]), F0, { fromTex: String(Math.abs(HM[i])), from: KP[1], d: 2, silent: true }); });
  put('sa-r', '$= 4t - 4t^2 = 4\\,(t - t^2)$', { x: LX + 175, y: 520, size: 40, color: KK[1], a: A(k, F0 + 2.5) });
  const ed = ease.inOutSine(seg(k, Q(F0 + 2.5), Q(F0 + 2.5) + 5 * B)), td = ed;
  if (ed > 0) {
    curveP(P, hK, 0, td, KK[0], 1, 6);
    if (ed < 1) { barP(P, td, hM(td), hE_(td), KK[0], 0.85); }
    cue('sa-dd', 'whoosh', k < Q(F0 + 2.5) + 0.3);
  }
  chip('sa-lk', '差：$b = 4$ 那条', px(P, 0.5, hK(0.5))[0] + 10, px(P, 0.5, hK(0.5))[1] + 40, A(k, F0 + 2.5 + 5 * B), KK[1], 28);
  term('sa-in', '在核里', '', LX + 680, 520, A(k, F0 + 5.5), 'l', 40);
  const G0 = F0 + 8;
  put('sa-g', '$T(\\mathbf h_E) - T(\\mathbf h_M) = T(\\mathbf h_E - \\mathbf h_M) = \\mathbf 0$', { x: LX, y: 640, size: 40, color: C.ink, a: A(k, G0) });
  put('sa-c', '两张照片一模一样：差别全被核吃掉了', { x: LX, y: 750, size: 44, weight: 900, color: C.orangeD, a: A(k, G0 + 3) });
  say(k, [[0, '回到开头的两个球'], [F0 - 2, '两个多项式相减，系数一对一对减'], [F0 + 2.5, '差是 4t 减 4t 平方，正好是核里 b 等于 4 的那条'],
    [F0 + 5.5, '差在核里'], [G0, 'T 是线性的：照片的差，等于差的照片，等于 0'], [G0 + 3, '所以两张照片一模一样：差别全被核吃掉了']]);
  frame();
}
/** 7.2.1（四）：像 —— 能拍出哪些照片 */
function img(t, k) {
  bgManga();
  head('im', '— 7.2.1');
  const P = PA;
  axesP(P, 1, 'im');
  snap(P, 0, 1, 'im-s0'); snap(P, 1, 1, 'im-s1');
  put('im-0', `想要的照片：$${v2('2', '5', 'w')}$`, { x: LX, y: 260, size: 40, color: C.ink, a: A(k, 0.5) });
  const da = A(k, 2);
  dotAt(px(P, 0, 2), C.red, 10, da); dotAt(px(P, 1, 5), C.red, 10, da);
  chip('im-d0', '$2$', px(P, 0, 2)[0] - 44, px(P, 0, 2)[1] - 26, da, C.cyanD, 30); chip('im-d1', '$5$', px(P, 1, 5)[0] - 44, px(P, 1, 5)[1] - 26, da, C.cyanD, 30);
  const L0 = 4.5, fa = k >= Q(L0) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L0) - FD, Q(L0)))) : 0;
  put('im-1', `$\\mathbf h = ${hc('u0', '2')} + (${hc('u1', '5')} - ${hc('u2', '2')})t = 2 + 3t$`, { x: LX, y: 380, size: 40, color: C.cyanD, a: fa });
  if (fa > 0) { land(k, 'im-1', 'u0', ctr('im-d0'), '2', L0, { from: C.cyanD, d: 1.8 }); land(k, 'im-1', 'u1', ctr('im-d1'), '5', L0, { from: C.cyanD, d: 1.8, silent: true }); land(k, 'im-1', 'u2', ctr('im-d0'), '2', L0, { from: C.cyanD, d: 1.8, silent: true }); }
  const e = ease.inOutSine(seg(k, Q(L0 + 1.5), Q(L0 + 1.5) + 3 * B)), f = t => 2 + 3 * t;
  if (e > 0) { curveP(P, f, 0, 1.85 * e, C.cyan, 1, 6); cue('im-l', 'whoosh', k < Q(L0 + 1.5) + 0.3); }
  chip('im-lf', '匀速上升的气球', px(P, 0.55, f(0.55))[0] + 120, px(P, 0.55, f(0.55))[1] + 34, A(k, L0 + 1.5 + 3 * B), C.cyanD, 28);
  put('im-2', `任何照片 $${v2('p', 'q', 'v')}$：$\\mathbf h = p + (q - p)\\,t$`, { x: LX, y: 520, size: 40, color: C.ink, a: A(k, L0 + 5) });
  term('im-t', '像：$\\operatorname{im} T = \\mathbb R^2$', 'image', LX, 650, A(k, L0 + 8), 'l', 44);
  say(k, [[0, '反过来：能拍出哪些照片'], [0.5, '比如想要第 0 秒 2 米，第 1 秒 5 米'], [L0 - 1.8, '起点放 2，每秒升 5 减 2 等于 3 米'],
    [L0 + 1.5, '一个匀速上升的气球就行'], [L0 + 5, '任何两个数 p、q 都这样凑：所有照片都拍得出来'], [L0 + 8, '能拍出来的照片叫 T 的像，就像矩阵的列空间'], [L0 + 9.5, '这里像就是整个 R²']]);
  frame();
}
/** 积木图：t ∈ [0, 1.85]，h ∈ [0, 3.5]（右上） */
const PM = mkP(1180, 600, 330, 80, 0, 1.85, 0, 3.5);
const BF = [t => 1, t => t, t => t * t], BN = ['1', 't', 't^2'];
const fK = t => t - t * t;
/** 7.2.2 秩-零化度定理：核的基补成整个空间的基 */
function rank(t, k) {
  bgManga();
  head('rk', '— 7.2.2');
  const P = PM;
  axesP(P, 1, 'rk', { hlab: 1 });
  snap(P, 0, 1, 'rk-s0'); snap(P, 1, 1, 'rk-s1');
  // 核的基 t − t²（紫），补上 1（冰蓝）和 t（绿）
  const ek = ease.inOutSine(seg(k, Q(0.5), Q(0.5) + 3 * B));
  if (ek > 0) { curveP(P, fK, 0, 1.25 * ek, KK[0]); cue('rk-k', 'whoosh', k < Q(0.5) + 0.3); }
  chip('rk-lk', '$t - t^2$', px(P, 0.5, 0)[0], px(P, 0.5, 0)[1] + 36, A(k, 2), KK[1], 28);
  [0, 1].forEach(i => {
    const k0 = 4 + i * 1.5, e = ease.inOutSine(seg(k, Q(k0), Q(k0) + 2 * B));
    if (e > 0) { curveP(P, BF[i], 0, 1.85 * e, KB[i][0]); cue('rk-b' + i, 'whoosh', k < Q(k0) + 0.3); }
  });
  chip('rk-l0', '$1$', px(P, 1.6, 1)[0], px(P, 1.6, 1)[1] + 30, A(k, 4), KB[0][1], 28);
  chip('rk-l1', '$t$', px(P, 1.6, 1.6)[0] - 30, px(P, 1.6, 1.6)[1] - 20, A(k, 5.5), KB[1][1], 28);
  const dk = A(k, 2.5); dotAt(px(P, 0, 0), C.red, 8, dk); dotAt(px(P, 1, 0), C.red, 8, dk);
  put('rk-1', `核的基：$${hc('k', 't - t^2')}$`, { x: LX, y: 240, size: 40, color: C.ink, a: A(k, 0.5) });
  put('rk-2', '补成 $\\mathbb P_2$ 的基：$t - t^2,\\ 1,\\ t$', { x: LX, y: 330, size: 40, color: C.ink, a: A(k, 4) });
  put('rk-3', '$\\mathbf h_E = 1 + 8t - 5t^2 = 1\\cdot 1 + 3\\cdot t + 5\\,(t - t^2)$', { x: LX, y: 425, size: 38, color: KE[1], a: A(k, 8) });
  put('rk-3b', '对系数：$t^2$ 只有最后一块有 → $5$；$t$：$8 - 5 = 3$；常数 → $1$', { x: LX, y: 495, size: 32, color: C.ink2, a: A(k, 9.5) });
  put('rk-4', '$T(\\mathbf h_E) = 1\\cdot T(1) + 3\\cdot T(t) + 5\\cdot\\mathbf 0$：只靠 $T(1),\\ T(t)$', { x: LX, y: 575, size: 38, color: C.ink, a: A(k, 12) });
  put('rk-5', `$a\\,${v2('1', '1', 'e')} + b\\,${v2('0', '1', 'f')} = ${v2('a', 'a + b', 'g')} = \\mathbf 0$ → $a = b = 0$：无关`, { x: LX, y: 685, size: 38, color: C.ink, a: A(k, 16) });
  put('rk-6', '像的维数 $2$，核的维数 $1$：$1 + 2 = 3 = \\dim \\mathbb P_2$', { x: LX, y: 785, size: 40, weight: 700, color: C.ink, a: A(k, 20) });
  term('rk-t', '秩-零化度定理：$\\dim \\ker T + \\dim \\operatorname{im} T = \\dim V$', 'rank–nullity theorem', LX, 870, A(k, 27), 'l', 40);
  say(k, [[0, '核是 1 维，像是 2 维，加起来正好是 P₂ 的 3 维。是巧合吗'], [0.5, '先拿核的一组基：t 减 t 平方'],
    [4, '再补两块，补成 P₂ 的一组基：1 和 t'], [8, '拿地球那个球，用这三块来拼'],
    [9.5, '对系数：t 平方只有最后一块有，是 5；t 是 8 减 5 等于 3'],
    [12, '拍照的时候，核那块变成 0'], [13.5, '剩下的照片只靠 T(1) 和 T(t)'], [14.5, '换成别的多项式也一样：它们张成像'],
    [16, '它们还线性无关：组合出 0，a 和 b 只能都是 0'], [20, '所以像的维数是 2，核是 1，1 加 2 等于 3'],
    [23, '换成任何空间都一样：核的基补成整个空间的基'], [25, '补上的那几个送过去，正好是像的一组基'], [27, '这就是秩-零化度定理']]);
  frame();
}
/** 7.2.3 T 在基 B 下的矩阵：看每块积木拍出什么 */
function mat(t, k) {
  bgManga();
  head('ma', '— 7.2.3');
  const P = PM;
  axesP(P, 1, 'ma', { hlab: 1 });
  snap(P, 0, 1, 'ma-s0'); snap(P, 1, 1, 'ma-s1');
  const VX = [LX + 10, LX + 330, LX + 650];
  BF.forEach((f, i) => {
    const k0 = 0.5 + i * 3, e = ease.inOutSine(seg(k, Q(k0), Q(k0) + 2 * B));
    if (e > 0) { curveP(P, f, 0, 1.85 * e, KB[i][0]); cue('ma-b' + i, 'whoosh', k < Q(k0) + 0.3); }
    const da = A(k, k0 + 1);
    const ys = [f(0), f(1)].map(v => Math.round(v));
    [0, 1].forEach(j => { const p = px(P, j, ys[j]); dotAt(p, C.red, 8, da); chip(`ma-d${i}${j}`, '$' + ys[j] + '$', j ? p[0] + 40 + i * 44 : p[0] - 40 - (i === 2 ? 40 : 0), j ? p[1] + 34 : p[1] + (i ? -22 : -26), da, KB[i][1], 26); });
    const L = k0 + 2.3, fa = k >= Q(L) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(L) - FD, Q(L)))) : 0;
    put('ma-v' + i, `$T(${BN[i]}) = ${v2(String(ys[0]), String(ys[1]), 'c' + i)}$`, { x: VX[i], y: 270, size: 38, color: KB[i][1], a: fa });
    if (fa > 0) [0, 1].forEach(j => land(k, 'ma-v' + i, `c${i}${j}`, ctr(`ma-d${i}${j}`), String(ys[j]), L, { from: KB[i][1], d: 1.6, silent: j > 0 }));
  });
  const M0 = 11.5, ma = k >= Q(M0) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(M0) - FD, Q(M0)))) : 0;
  const MT = [[1, 0, 0], [1, 1, 1]];
  put('ma-m', `$[T]_{\\mathcal B} = \\begin{bmatrix} ${MT.map((r, i) => r.map((v, j) => hc(`m${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}$`, { x: LX, y: 450, size: 42, color: C.ink, a: ma });
  if (ma > 0) MT.forEach((r, i) => r.forEach((v, j) => land(k, 'ma-m', `m${i}${j}`, sp('ma-v' + j, `c${j}${i}`), String(v), M0, { from: KB[j][1], d: 2, silent: !(i === 0 && j === 0) })));
  term('ma-t', '$T$ 在基 $\\mathcal B$ 下的矩阵', 'matrix of T relative to B', LX, 575, A(k, M0 + 1.5), 'l', 38);
  const C0 = M0 + 4.5;
  put('ma-c', `$[T]_{\\mathcal B}\\,[\\mathbf h_E]_{\\mathcal B} = \\begin{bmatrix} 1 & 0 & 0 \\\\ 1 & 1 & 1 \\end{bmatrix}${vecT(H1, 'q')}$`, { x: LX, y: 700, size: 38, color: C.ink, a: A(k, C0) });
  const C1 = C0 + 4, c1a = FA(k, C1), C2 = C0 + 7.5, c2a = FA(k, C2);
  if (c1a > 0) {
    put('ma-c1', `$= ${v2(hc('r0', '1'), hc('r1', '1') + ' + ' + hc('r2', '8') + hc('r3', '-5'), 'rr')}$`, { x: boxOf('ma-c').x1 + 14, y: 700, size: 38, color: C.ink, a: c1a });
    [['r0', 0, '1'], ['r1', 0, '1'], ['r2', 1, '8'], ['r3', 2, '-5']].forEach(([c, i, s], n) => land(k, 'ma-c1', c, sp('ma-c', 'q' + i), s, C1, { silent: n > 0 }));
  } else hide('ma-c1');
  if (c2a > 0) {
    put('ma-c2', `$= ${v2('1', '4', 's')} = T(\\mathbf h_E)$`, { x: boxOf('ma-c1').x1 + 14, y: 700, size: 38, color: C.ink, a: c2a });
    land(k, 'ma-c2', 's0', sp('ma-c1', 'r0'), '1', C2, {}); land(k, 'ma-c2', 's1', ['r1', 'r2', 'r3'].map(c => sp('ma-c1', c)).filter(Boolean), '4', C2, { fromTex: ['1', '8', '-5'], silent: true });
  } else hide('ma-c2');
  const ta = A(k, C2 + 0.8); if (ta > 0) tick('ma-k', rEnd('ma-c2') + 40, 700, ta);
  put('ma-p', '为什么：$T(\\mathbf h_E) = 1\\cdot T(1) + 8\\cdot T(t) - 5\\cdot T(t^2) = [T]_{\\mathcal B}\\,[\\mathbf h_E]_{\\mathcal B}$', { x: LX, y: 840, size: 36, color: C.ink, a: A(k, C0 + 10.5) });
  say(k, [[0, '抽象的拍照，也能写成一个矩阵'], [0.5, '看每块积木拍出什么：常数 1，两张都是 1'], [3.5, 't：第 0 秒 0，第 1 秒 1'], [6.5, 't 平方：也是 0 和 1'],
    [M0 - 2, '三组照片当作三列，排成一个矩阵'], [M0 + 1.5, '这叫 T 在基 B 下的矩阵'],
    [C0, '拿地球那个球的坐标乘它'], [C0 + 4 - FD, '第一格是 1，第二格是 1 加 8 减 5'], [C0 + 7.5, '算出来 1 和 4，正好是它的照片'],
    [C0 + 10.5, '为什么一定对？这个球是 1 份 1、8 份 t、负 5 份 t 平方'], [C0 + 12.5, 'T 是线性的：照片就是三列各取这么多份'], [C0 + 14, '换成别的多项式也一样：就是矩阵乘坐标']]);
  frame();
}
/** 7.2.4（一）：换一组基，基变换矩阵 P */
const PCOB = [[1, 0, 0], [0, 1, 0], [0, 1, -1]];
function cob(t, k) {
  bgManga();
  head('cb', '— 7.2.4');
  put('cb-0', '换一组基：$\\mathcal C = \\{\\,1,\\ t,\\ t - t^2\\,\\}$', { x: LX, y: 240, size: 42, color: C.ink, a: A(k, 0.5) });
  const nm = ['1', 't', 't - t^2'];
  const XS = [LX, LX + 260, LX + 520];
  nm.forEach((s, i) => put('cb-c' + i, `$[${s}]_{\\mathcal B} = ${vecT(PCOB[i], 'c' + i)}$`, { x: XS[i] + (i === 2 ? 0 : 0), y: 390, size: 36, color: C.ink, a: A(k, 2.5 + i * 1.2) }));
  const M0 = 8, ma = k >= Q(M0) - FD ? Math.max(0.002, ease.inOutCubic(seg(k, Q(M0) - FD, Q(M0)))) : 0;
  const Pm = [0, 1, 2].map(i => [0, 1, 2].map(j => PCOB[j][i]));
  put('cb-P', `$P_{\\mathcal B \\leftarrow \\mathcal C} = \\begin{bmatrix} ${Pm.map((r, i) => r.map((v, j) => hc(`p${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}$`, { x: 1150, y: 390, size: 40, color: C.ink, a: ma });
  if (ma > 0) Pm.forEach((r, i) => r.forEach((v, j) => land(k, 'cb-P', `p${i}${j}`, sp('cb-c' + j, `c${j}${i}`), String(v), M0, { d: 2, silent: !(i === 0 && j === 0) })));
  term('cb-t', '基变换矩阵', 'change-of-coordinates matrix', 1150, 515, A(k, M0 + 1.5), 'l', 38);
  put('cb-e', '$\\mathbf h_E = 1 + 8t - 5t^2 = 1\\cdot 1 + 3\\cdot t + 5\\,(t - t^2)$', { x: LX, y: 560, size: 38, color: KE[1], a: A(k, M0 + 4) });
  { const P = PCB2, pa = A(k, 0.5);
    axesP(P, pa, 'cb', { hlab: 2 });
    [[t => 1, KB[0][0]], [t => t, KB[1][0]], [fK, KK[0]]].forEach(([f, c], i) => { const e = ease.inOutSine(seg(k, Q(0.5 + i * 0.6), Q(0.5 + i * 0.6) + 2 * B)); if (e > 0) curveP(P, f, 0, 1.85 * e, c); });
    const ee = ease.inOutSine(seg(k, Q(M0 + 4), Q(M0 + 4) + 3 * B)); if (ee > 0) { curveP(P, hE_, 0, T1END * ee, KE[0]); cue('cb-he', 'whoosh', k < Q(M0 + 4) + 0.3); }
    chip('cb-lh', '$\\mathbf h_E$', px(P, 0.8, hE_(0.8))[0], px(P, 0.8, hE_(0.8))[1] - 30, A(k, M0 + 5), KE[1], 26); }
  const X0 = M0 + 7.5;
  put('cb-x', `$P_{\\mathcal B \\leftarrow \\mathcal C}\\,[\\mathbf h_E]_{\\mathcal C} = \\begin{bmatrix} 1 & 0 & 0 \\\\ 0 & 1 & 1 \\\\ 0 & 0 & -1 \\end{bmatrix}${vecT([1, 3, 5], 'u')}$`, { x: LX, y: 780, size: 36, color: C.ink, a: A(k, X0) });
  const X1 = X0 + 4, x1a = FA(k, X1);
  if (x1a > 0) {
    put('cb-x1', `$= ${vecT([hc('w0', '1'), hc('w1', '3') + ' + ' + hc('w2', '5'), hc('w3', '-5')], 'ww')}$`, { x: boxOf('cb-x').x1 + 14, y: 780, size: 36, color: C.ink, a: x1a });
    [['w0', 0, '1', '1'], ['w1', 1, '3', '3'], ['w2', 2, '5', '5'], ['w3', 2, '-5', '5']].forEach(([c, i, s, f], n) => land(k, 'cb-x1', c, sp('cb-x', 'u' + i), s, X1, { fromTex: f, silent: n > 0 }));
    put('cb-x2', '$= [\\mathbf h_E]_{\\mathcal B}$', { x: boxOf('cb-x1').x1 + 14, y: 780, size: 36, color: C.ink, a: A(k, X0 + 5.5) });
  } else { hide('cb-x1'); hide('cb-x2'); }
  const ta = A(k, X0 + 6.3); if (ta > 0) tick('cb-k', rEnd('cb-x2') + 40, 780, ta);
  say(k, [[0, '同一个球，换一组积木来拼'], [0.5, '新的基 C：1，t，还有核里的 t 减 t 平方'], [2.5, '先把新积木用旧的基 B 写成坐标'],
    [M0 - 2, '三列排起来，就是从 C 坐标换到 B 坐标的基变换矩阵'], [M0 + 4, '地球那个球刚才拼过：1 份 1，3 份 t，5 份 t 减 t 平方'], [M0 + 5.5, '所以它的新坐标是 1、3、5'], [X0, '拿 P 乘新坐标 1、3、5'], [X0 + 4 - FD, '一格一格算：1，3 加 5，负 5'], [X0 + 5.5, '正好是旧坐标 1、8、负 5']]);
  frame();
}
const PCC = mkP(1290, 860, 280, 70, 0, 1.85, 0, 2.6);
const PCB2 = mkP(1290, 860, 280, 55, 0, 1.85, 0, 4.3);
/** 7.2.4（二）：为什么 P 管用；新基下 T 的矩阵 */
function cob2(t, k) {
  bgManga();
  head('cc', '— 7.2.4');
  put('cc-1', '$\\mathbf h_E = 1\\cdot\\mathbf c_1 + 3\\cdot\\mathbf c_2 + 5\\cdot\\mathbf c_3$ → $[\\mathbf h_E]_{\\mathcal B} = 1\\cdot[\\mathbf c_1]_{\\mathcal B} + 3\\cdot[\\mathbf c_2]_{\\mathcal B} + 5\\cdot[\\mathbf c_3]_{\\mathcal B} = P\\,[\\mathbf h_E]_{\\mathcal C}$', { x: LX, y: 250, size: 36, color: C.ink, a: A(k, 0.5) });
  put('cc-2', 'P 的列是一组基的坐标 → 线性无关 → P 可逆：$[\\mathbf h]_{\\mathcal C} = P^{-1}_{\\mathcal B\\leftarrow\\mathcal C}\\,[\\mathbf h]_{\\mathcal B}$', { x: LX, y: 350, size: 36, color: C.ink, a: A(k, 4.5) });
  const M0 = 9;
  put('cc-3', `$[T]_{\\mathcal C} = \\big[\\,T(1)\\ \\ T(t)\\ \\ T(t - t^2)\\,\\big] = \\begin{bmatrix} 1 & 0 & ${hc('z0', '0')} \\\\ 1 & 1 & ${hc('z1', '0')} \\end{bmatrix}$`, { x: LX, y: 500, size: 42, color: C.ink, a: A(k, M0) });
  { const P = PCC, ca = A(k, M0 - 1);
    axesP(P, ca, 'cc', { hlab: 1 }); snap(P, 0, ca, 'cc-s0', false); snap(P, 1, ca, 'cc-s1', false);
    [[t => 1, KB[0][0]], [t => t, KB[1][0]], [fK, KK[0]]].forEach(([f, c], i) => { const e = ease.inOutSine(seg(k, Q(M0 + i * 0.75), Q(M0 + i * 0.75) + 2 * B)); if (e > 0) curveP(P, f, 0, 1.85 * e, c); });
    const za = A(k, M0 + 2.5); dotAt(px(P, 0, 0), C.red, 8, za); dotAt(px(P, 1, 0), C.red, 8, za);
    chip('cc-lk', '$t - t^2$', px(P, 0.5, 0)[0], px(P, 0.5, 0)[1] + 36, za, KK[1], 26); }
  const hz = A(k, M0 + 2.5);
  if (hz > 0) { const a = slots('cc-3', 'z0')[0], b = slots('cc-3', 'z1')[0]; if (a && b) hl(a.x - 26, a.y - 30, b.x + 26, b.y + 30, KK[0], hz, 0.35); }
  put('cc-4', '$= [T]_{\\mathcal B}\\,P$（因为 $[T]_{\\mathcal B}[\\mathbf h_E]_{\\mathcal B} = [T]_{\\mathcal B}P\\,[\\mathbf h_E]_{\\mathcal C}$）', { x: LX, y: 600, size: 36, color: C.ink, a: A(k, M0 + 5) });
  put('cc-5', '选对基：第三列全是 0，一眼看出哪个方向被吃掉', { x: LX, y: 740, size: 46, weight: 900, color: C.orangeD, a: A(k, M0 + 8.5) });
  say(k, [[0, '为什么乘 P 就能换坐标？拿地球那个球'], [2, '坐标映射是线性的：旧坐标就是三列各取 1、3、5 份'], [3.5, '换成别的多项式也一样'],
    [4.5, 'P 的三列是一组基的坐标，线性无关，所以 P 可逆：反过来乘 P 的逆'],
    [M0, '在新基下，拍照的矩阵是什么？还是看每块积木拍出什么'], [M0 + 2.5, '第三块在核里，拍出来是 0：第三列全是 0'],
    [M0 + 5, '它也等于旧矩阵乘 P，先换回旧坐标再拍照'], [M0 + 8.5, '选对一组基，矩阵立刻变简单：被吃掉的方向一眼就看出来']]);
  frame();
}
/** 7.2.5（一）：线性映射也能相加、数乘 */
function lmap(t, k) {
  bgManga();
  head('lm', '— 7.2.5');
  const P = PA;
  axesP(P, 1, 'lm');
  curveP(P, hE_, 0, T1END, KE[0]);
  snap(P, 0, 1, 'lm-s0'); snap(P, 1, 1, 'lm-s1');
  put('lm-0', `再换个时间拍：$S(\\mathbf h) = ${v2('h(0)', 'h(1.5)', 's')}$`, { x: LX, y: 250, size: 40, color: C.ink, a: A(k, 0.5) });
  const e = A(k, 1.5); dashed(px(P, 1.5, 0), px(P, 1.5, P.ht + 0.2), C.violetD, 3, e * 0.8); chip('lm-s15', '第 1.5 秒', px(P, 1.5, P.ht + 0.2)[0], px(P, 1.5, P.ht + 0.2)[1] - 6, e, C.violetD, 28);
  put('lm-1', '$(T + S)(\\mathbf h) = T(\\mathbf h) + S(\\mathbf h)$，$(cT)(\\mathbf h) = c\\,T(\\mathbf h)$', { x: LX, y: 400, size: 38, color: C.ink, a: A(k, 4) });
  put('lm-2', '$(T + S)(\\mathbf h_E + \\mathbf h_2) = T(\\mathbf h_E) + T(\\mathbf h_2) + S(\\mathbf h_E) + S(\\mathbf h_2)$', { x: LX, y: 500, size: 36, color: C.ink, a: A(k, 7.5) });
  put('lm-3', '$= (T + S)(\\mathbf h_E) + (T + S)(\\mathbf h_2)$：还是线性的', { x: LX + 190, y: 580, size: 36, color: C.ink, a: A(k, 9.5) });
  const ta = A(k, 10.5); if (ta > 0) tick('lm-k', rEnd('lm-3') + 34, 580, ta);
  term('lm-t', '所有 $\\mathbb P_2 \\to \\mathbb R^2$ 的线性映射：向量空间 $L(\\mathbb P_2, \\mathbb R^2)$', 'the space of linear maps', LX, 720, A(k, 13), 'l', 33);
  say(k, [[0, '最后套个娃：拍照的方式本身，也能当向量'], [0.5, '再来一种拍法 S：第 0 秒和第 1.5 秒'], [4, '两种拍法相加：同一条轨迹，两组照片相加；乘个数也一样'],
    [7.5, '加出来的还是线性的吗？拿地球的球和电梯试试'], [8.5, '展开，重新组合'], [9.5, '是的，还是线性的'], [11, '换成别的轨迹也一样'],
    [13, '十条规则每一条都落到 R² 的照片上'], [15, '所以所有线性映射也组成一个向量空间']]);
  frame();
}
const PL = mkP(1290, 860, 280, 70, 0, 1.85, 0, 3.4);
/** 7.2.5（二）：L(P₂, R²) ≅ 2×3 矩阵，维数 6 */
function lmap2(t, k) {
  bgManga();
  head('ln', '— 7.2.5');
  const MT = [[1, 0, 0], [1, 1, 1]], MS = [[1, 0, 0], [1, 1.5, 2.25]], MU = [[2, 0, 0], [2, 2.5, 3.25]];
  const mx = (M, p) => `\\begin{bmatrix} ${M.map((r, i) => r.map((v, j) => hc(`${p}${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
  const P = PL, pa = A(k, 0.5);
  axesP(P, pa, 'ln', { hlab: 1, tlab: [1, 1.5] }); snap(P, 0, pa, 'ln-s0'); snap(P, 1.5, pa, 'ln-s1');
  BF.forEach((f, i) => { const e = ease.inOutSine(seg(k, Q(0.5 + i * 0.5), Q(0.5 + i * 0.5) + 2 * B)); if (e > 0) curveP(P, f, 0, 1.85 * e, KB[i][0]); });
  const da = A(k, 1.5);
  [0, 1.5].forEach((tt, r) => BF.forEach((f, j) => { const q = px(P, tt, f(tt)); dotAt(q, C.red, 7, da); chip(`ln-d${r}${j}`, '$' + MS[r][j] + '$', q[0] + (r ? 44 : -40), q[1] + (r ? (j === 0 ? 22 : -8) : (j ? 30 - 36 * (j - 1) : -26)), da, KB[j][1], 24); }));
  const L1 = 3.5, L0 = 6.5, fa = k >= Q(L1) - FD ? Math.max(0.002, A(k, 0.3)) : 0;
  put('ln-0', `$[T]_{\\mathcal B} + [S]_{\\mathcal B} = ${mx(MT, 'a')} + ${mx(MS, 'b')} = ${mx(MU, 'c')} = [T + S]_{\\mathcal B}$`, { x: LX, y: 300, size: 40, color: C.ink, a: Math.max(fa, 0) });
  if (fa > 0) MS.forEach((r, i) => r.forEach((v, j) => land(k, 'ln-0', `b${i}${j}`, ctr(`ln-d${i}${j}`), String(v), L1, { from: KB[j][1], d: 1.8, silent: i + j > 0 })));
  if (k >= Q(L0) - FD) [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]].forEach(([i, j], q) => land(k, 'ln-0', `c${i}${j}`, [sp('ln-0', `a${i}${j}`), sp('ln-0', `b${i}${j}`)].filter(Boolean), String(MU[i][j]), L0, { fromTex: [String(MT[i][j]), String(MS[i][j])], d: 2, silent: q > 0 }));
  else slots('ln-0', 'c00').length && ['c00','c01','c02','c10','c11','c12'].forEach(c => slots('ln-0', c).forEach(t => t.el.style.visibility = 'hidden'));
  put('ln-1', '每个线性映射 ↔ 一个 $2\\times 3$ 矩阵', { x: LX, y: 470, size: 38, color: C.ink, a: A(k, 8.5) });
  put('ln-2', '线性 · 一对一（基的去处定了映射）· 映上（任何矩阵都能当拍法）', { x: LX, y: 540, size: 32, color: C.ink2, a: A(k, 10.5) });
  term('ln-t', '$L(\\mathbb P_2, \\mathbb R^2) \\cong M_{2\\times 3}$，维数 $2 \\times 3 = 6$', 'isomorphic', LX, 650, A(k, 12.5), 'l', 46);
  const ca = POP(k, 15.5);
  if (ca) { put('ln-c', '拍照这件事，只是 6 维空间里的一个点', { x: LX, y: 790, size: 46, weight: 900, color: C.orangeD, k: ca, o: [LX + 400, 790] }); cue('ln-c', 'pop', k < Q(15.5) + 0.3); }
  say(k, [[0, '每种拍法都有它的矩阵'], [1.5, 'S 的矩阵也是看积木拍出什么：第 0 秒和第 1.5 秒'], [L0 - 2, '两个映射相加，矩阵也一格一格相加'],
    [8.5, '映射和矩阵一一对应：基的去处定了映射'], [10.5, '任何矩阵也都能当一种拍法'], [12.5, '所以这些线性映射和 2 乘 3 的矩阵同构，维数是 6'],
    [15.5, '拍照这件事，只是 6 维空间里的一个点']]);
  frame();
}

const EPTITLE = ['线性映射与基变换', 'Linear Maps & Change of Basis'];
const EP_SCENES = { hook, title, map, ker, same, img, rank, mat, cob, cob2, lmap, lmap2 };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>map']);
const EP_NOPANEL = new Set(Object.keys(EP_SCENES));
const EP_KPOF = { map: 1, ker: 1, same: 1, img: 1, rank: 2, mat: 3, cob: 4, cob2: 4, lmap: 5, lmap2: 5 };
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
