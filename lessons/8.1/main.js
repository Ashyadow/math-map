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
/** 字幕每行不超过 20 个汉字（字母数字算半个）：太长就在靠中间的标点处断成两句，后半句按字数比例往后放 */
const subW = s => [...s].reduce((a, c) => a + (c === ' ' ? 0 : /[\u4e00-\u9fff，。：；！？“”（）、]/.test(c) ? 1 : 0.5), 0);
function splitSubs(lines) {
  const out = [];
  lines.forEach(([k0, txt], i) => {
    const k1 = i + 1 < lines.length ? lines[i + 1][0] : k0 + 3;
    const parts = [txt];
    for (let guard = 0; guard < 4; guard++) {
      const j = parts.findIndex(p => subW(p) > 20); if (j < 0) break;
      const p = parts[j], W = subW(p); let best = -1, bs = 1e9, acc = 0;
      [...p].forEach((c, n) => { acc += subW(c); if ('，：；。？！、'.includes(c) && n < p.length - 1) { const sc = Math.abs(acc - W / 2); if (sc < bs) { bs = sc; best = n; } } });
      if (best < 0) { acc = 0; [...p].forEach((c, n) => { acc += subW(c); if (c === ' ') { const sc = Math.abs(acc - W / 2); if (sc < bs) { bs = sc; best = n; } } }); }
      if (best < 0) break;
      const a = [...p].slice(0, best + 1).join('').replace(/[，：；、\s]+$/, ''), b = [...p].slice(best + 1).join('').trim();
      parts.splice(j, 1, a, b);
    }
    const tot = parts.reduce((x, p) => x + subW(p) + 1.4, 0); let acc = 0;
    parts.forEach(p => { out.push([+(k0 + (k1 - k0) * acc / tot).toFixed(3), p]); acc += subW(p) + 1.4; });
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
// 技能 8 通用：二维平面、箭头、矩阵式子、行变换（2 列 + 增广）
const P2 = { ox: 1380, oy: 560, s: 40, clip: null };
const p2 = (v, P = P2) => [P.ox + v[0] * P.s, P.oy - v[1] * P.s];
const mv2 = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]];
const lerpM2 = (A_, B_, u) => A_.map((r, i) => r.map((x, j) => lerp(x, B_[i][j], u)));
const I2 = [[1, 0], [0, 1]];
function clipOn(P = P2) { if (P.clip) { ctx.beginPath(); ctx.rect(...P.clip); ctx.clip(); } }
/** 网格（可被矩阵 M 变换）+ 坐标轴；R = 网格范围 */
function grid2(a = 1, M = null, { P = P2, R = 11, ry = 9, labels = true, key = 'g2', lineA = 0.26 } = {}) {
  if (a <= 0.001) return;
  const T = v => M ? mv2(M, v) : v;
  ctx.save(); clipOn(P);
  ctx.globalAlpha = a * lineA; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.5; ctx.beginPath();
  const E = 40;
  for (let i = -E; i <= E; i++) { const p = p2(T([i, -E]), P), q = p2(T([i, E]), P); ctx.moveTo(...p); ctx.lineTo(...q); const p_ = p2(T([-E, i]), P), q_ = p2(T([E, i]), P); ctx.moveTo(...p_); ctx.lineTo(...q_); }
  ctx.stroke(); ctx.restore();
  ctx.save(); clipOn(P);
  inkLine(p2([-R, 0], P), p2([R, 0], P), 4.5, C.ink, a * 0.85); inkLine(p2([0, -ry], P), p2([0, ry], P), 4.5, C.ink, a * 0.85);
  ctx.restore();
  if (labels) {
    put(key + 'x1', '$x_1$', { x: p2([R, 0], P)[0] - 4, y: p2([0, 0], P)[1] + 30, size: 32, color: C.ink, a, anchor: 'r', extra: LB });
    put(key + 'x2', '$x_2$', { x: p2([0, 0], P)[0] + 16, y: p2([0, ry], P)[1] + 16, size: 32, color: C.ink, a, anchor: 'l', extra: LB });
  } else { hide(key + 'x1'); hide(key + 'x2'); }
}
/** 箭头（数学坐标），g = 长出来的进度 */
function vec2(v, fill, a = 1, { P = P2, w = 7, g = 1, from = [0, 0] } = {}) {
  if (a <= 0.001 || g <= 0.001) return;
  const q = [from[0] + v[0] * g, from[1] + v[1] * g];
  if (Math.hypot(v[0] * g, v[1] * g) * P.s < 10) return;
  ctx.save(); clipOn(P); arrow(p2(from, P), p2(q, P), fill, w, a); ctx.restore();
}
/** 过原点的直线（方向 d），从原点往两头长出来；dash = 虚线 */
function line2(d, colr, a = 1, { P = P2, w = 5, g = 1, L = 30, dash = false } = {}) {
  if (a <= 0.001 || g <= 0.001) return;
  const n = Math.hypot(...d), u = [d[0] / n * L * g, d[1] / n * L * g];
  ctx.save(); clipOn(P); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineCap = 'round';
  if (dash) ctx.setLineDash([14, 12]);
  ctx.beginPath(); ctx.moveTo(...p2([-u[0], -u[1]], P)); ctx.lineTo(...p2(u, P)); ctx.stroke(); ctx.restore();
}
/** 线段（数学坐标 t0→t1 沿方向 d） */
function seg2(d, t0, t1, colr, a = 1, { P = P2, w = 6 } = {}) {
  if (a <= 0.001 || Math.abs(t1 - t0) < 1e-4) return;
  ctx.save(); clipOn(P); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(...p2([d[0] * t0, d[1] * t0], P)); ctx.lineTo(...p2([d[0] * t1, d[1] * t1], P)); ctx.stroke(); ctx.restore();
}
/** 小牌子标签（不透明白底 + 彩色细边），贴在箭头旁；lead = 引线终点 */
function tag2(key, html, x, y, colr, a = 1, { size = 32, lead = null, anchor = 'c' } = {}) {
  if (a <= 0.001) { hide(key); return; }
  const n = put(key, html, { x, y, size, weight: 900, color: colr, a, anchor });
  cue(key + '~pop', 'pop', true);   // 小牌子出现带一声（出现时刻由调用处的 A(k, 拍) 卡在拍上）
  const [w, h] = sizeOf(n), x0 = anchor === 'c' ? x - w / 2 : anchor === 'r' ? x - w : x;
  if (lead) { ctx.save(); ctx.globalAlpha = a * 0.8; ctx.strokeStyle = colr; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(...lead); ctx.lineTo(x, y); ctx.stroke(); ctx.restore(); }
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = colr; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x0 - 12, y - h / 2 - 4, w + 24, h + 8, 10); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x0 - 12, y: y - h / 2 - 4, w: w + 24, h: h + 8, inset: 2, outset: 0 });
}
const vS = (v, pre) => `\\begin{bmatrix} ${v.map((x, i) => pre ? hc(pre + i, String(x)) : String(x)).join(' \\\\ ')} \\end{bmatrix}`;
const mS = (M, pre) => `\\begin{bmatrix} ${M.map((r, i) => r.map((x, j) => pre ? hc(`${pre}${i}${j}`, String(x)) : String(x)).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
const SL = (key, cls, i = 0) => { const s = slots(key, cls)[i]; return s ? [s.x, s.y] : null; };
/** 把几段公式从左到右接着放（每段一个节点），返回每段的左边 x；a[i] 是每段的透明度 */
function chainRow(key, parts, x, y, { size = 44, color = C.ink, a = [], gap = 18 } = {}) {
  let xx = x; const xs = [];
  parts.forEach((h, i) => {
    const ai = a[i] ?? 1, n = put(key + i, h, { x: xx, y, size, color, anchor: 'l' });
    const w = sizeOf(n)[0]; xs.push(xx);
    if (ai <= 0.001) hide(key + i); else put(key + i, h, { x: xx, y, size, color, anchor: 'l', a: ai });
    xx += w + gap;
  });
  return xs;
}
/** 2 列增广矩阵 [M | 0] 的行变换：用 1.2 的 rowOp / scaleAnim（MG2） */
const RY2 = [500, 620];
const applyOp8 = (S, op) => { const c = S.map(r => r.slice());
  if (op.t === 'swap') [c[op.a], c[op.b]] = [c[op.b], c[op.a]];
  else if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  return c.map(r => r.map(v => Object.is(v, -0) ? 0 : v)); };
const chain8 = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp8(s.at(-1), op)), s), [S0.map(r => r.slice())]);
function stepDraw8(pre, kk, op, st, fast, ys = RY2) { return op.t === 'scale' ? scaleAnim(pre, kk, st, op, ys, fast) : rowOp(pre, kk, st, op, ys, fast); }
function drawMat8(cur, op, kk, fast, ys = RY2, eq = true) {
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapOf(op, jj, fast) * B : 0, changed = op && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: ys[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys.at(-1) + 52, 1, MG.bar);
  if (eq) cur.forEach((r, i) => eqLine('eq' + i, r, ys[i], { ex: r.slice(0, 2).every(v => v === 0) ? 1 : 0 }));
}
/** 行变换镜头的相位 */
function phase8(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
const stepSubs8 = (s, SUBS) => SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });
function ring8(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
/** 标题页（深色、片名慢慢变大） */
function titleScene(t, k, s) {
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
/** 钩子问题：左侧色条 + 两行大字，关键词变色 + 直下划线 */
function hookQ(k, t0, l1, l2, keyCls = 'hk-key') {
  const a1 = ease.inOutCubic(seg(k, t0, t0 + 2 * B)), a2 = ease.inOutCubic(seg(k, t0 + 2 * B, t0 + 4 * B)), bar = ease.inOutCubic(seg(k, t0, t0 + 2 * B));   // 每行从拍点开始浮出
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(110, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', l1, { x: 158, y: 300, size: 46, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', l2, { x: 158, y: 396, size: 62, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, t0 + 4 * B, t0 + 5 * B));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.' + keyCls); if (!el) return;
    const r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
}
const KEYW = s => `<span class="hk-key" style="color:${C.orangeD}">${s}</span>`;
function polyS8(pts, fill, a = 1) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(...q) : ctx.moveTo(...q)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(); ctx.restore(); }
// ════════════════════════════════════════════════════════════════
// 8.1 特征值与特征向量 —— 一个矩阵 A = [4 2; 1 3] 贯穿到底
const EPNO = '8.1', EPZH = '特征值与特征向量', EPEN = 'Eigenvalues & Eigenvectors';
const KPN = { 1: ['特征值与特征向量的定义', 'Eigenvalues & Eigenvectors'], 2: ['特征空间', 'Eigenspace'], 3: ['三角矩阵的特征值是对角元', 'Eigenvalues of Triangular Matrices'],
  4: ['0 是特征值 ⟺ 不可逆', 'λ = 0 ⟺ Not Invertible'], 5: ['不同特征值的特征向量线性无关', 'Distinct Eigenvalues ⇒ Independent'] };
const AM = [[4, 2], [1, 3]];
const V5 = [2, 1], V2 = [-1, 1];
const C5 = [C.green, C.greenD], C2 = [C.violet, C.violetD], CX = [C.cyan, C.cyanD], CA = [C.gold, C.goldD];
const TH5 = Math.atan2(1, 2), TH2 = 3 * Math.PI / 4;
const setP = (ox, oy, s = 40, R = 11, ry = 8) => { P2.ox = ox; P2.oy = oy; P2.s = s; P2.clip = [ox - R * s, oy - ry * s, 2 * R * s, 2 * ry * s]; };
const neg = v => (v < 0 ? `(${v})` : String(v));

/** Hook：x 转一整圈，Ax 跟着转；只有两条线上 Ax 和 x 不拐弯 */
function hook(t, k) {
  bgManga();
  const MV = 12, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  setP(lerp(960, 1380, mv), 560, 40, 11, 9);
  grid2(ease.outCubic(seg(k, 0, 0.4)), null, { ry: 9 });
  const KF = [[0.6, 0], [3, TH5], [5, TH5], [6.5, TH2], [8.5, TH2], [9.8, TH5 + Math.PI], [10.3, TH5 + Math.PI], [11.2, TH2 + Math.PI], [11.6, TH2 + Math.PI], [12, 2 * Math.PI]];
  let th = 0;
  for (let i = 0; i < KF.length - 1; i++) { const [a0, v0] = KF[i], [a1, v1] = KF[i + 1]; if (k >= Q(a0)) th = lerp(v0, v1, ease.inOutSine(seg(k, Q(a0), Q(a1)))); }
  const R0 = 2.2, x = [R0 * Math.cos(th), R0 * Math.sin(th)], ax = mv2(AM, x);
  const l5 = RV(k, 3, 1.2), l2 = RV(k, 6.5, 1.2);
  line2(V5, C5[0], 0.9, { g: l5, w: 6 }); line2(V2, C2[0], 0.9, { g: l2, w: 6 });
  cue('hk-l5', 'ding', k >= Q(3) && k < Q(3) + 0.3); cue('hk-l2', 'ding', k >= Q(6.5) && k < Q(6.5) + 0.3);
  cue('hk-l5b', 'ding', k >= Q(9.8) && k < Q(9.8) + 0.3); cue('hk-l2b', 'ding', k >= Q(11.2) && k < Q(11.2) + 0.3);
  const xa = ease.outCubic(seg(k, 0, 0.4));
  line2(x, C.cyanD, 0.55 * xa * (1 - Math.max(l5 * (k < Q(5) ? 1 : 0), 0)), { dash: true, w: 3 });
  vec2(ax, C.gold, xa, { w: 8 }); vec2(x, C.cyan, xa, { w: 8 });
  const lab = (key, v, s, colr, a, side) => { const n = Math.hypot(...v), p0 = p2([v[0] + v[0] / n * 0.9, v[1] + v[1] / n * 0.9]), p = [p0[0] - v[1] / n * 34 * side, p0[1] - v[0] / n * 34 * side]; put(key, s, { x: p[0], y: p[1], size: 40, color: colr, a, anchor: 'c', extra: LB }); };
  lab('hk-x', x, '$\\mathbf{x}$', C.cyanD, xa, 1); lab('hk-ax', ax, '$A\\mathbf{x}$', C.goldD, xa, -1);
  // 对齐时：倍数小牌子
  const m5 = A(k, 3) * OUT(k, 5, 0.4), m2 = A(k, 6.5) * OUT(k, 8.5, 0.4);
  if (m5 > 0) { const p = p2([ax[0] * 0.55, ax[1] * 0.55]); tag2('hk-m5', '$\\times 5$', p[0] + 46, p[1] + 40, C5[1], m5); } else hide('hk-m5');
  if (m2 > 0) { const p = p2([ax[0] * 0.6, ax[1] * 0.6]); tag2('hk-m2', '$\\times 2$', p[0] - 56, p[1] - 30, C2[1], m2); } else hide('hk-m2');
  hookQ(k, Q(MV) + 2 * B, '让 x 转一整圈，Ax 几乎一直在拐弯', `怎么找出${KEYW('不拐弯')}的方向？`);
  say(k, [[0, 'x 转一整圈，A 乘 x 跟着拐弯'], [3, '停！这里两支箭头同一条线，长 5 倍'],
    [6.5, '这里也是：同一条线，2 倍'], [MV, '只有这两个方向不拐弯。怎么找？']]);
  frame();
}
const title = titleScene;

// ── 8.1.1 定义：A 乘几个向量，算出来看方向
const LX = 130, ROWY = [385, 525, 665];
function calcRow(key, k, k0, v, lam, y, tagKey, fast = false) {
  const z = fast ? 0.6 : 1, T = d => k0 + d * z;
  const res = mv2(AM, v), vs = v.map(neg);
  const cx = (c, v) => col(C.cyanD, hc(c, v));   // 代入后保持源头（x 的小牌子）的颜色
  const p1 = `$= \\begin{bmatrix} ${hc('a00', 4)}\\cdot ${cx('x0', vs[0])} + ${hc('a01', 2)}\\cdot ${cx('x1', vs[1])} \\\\ ${hc('a10', 1)}\\cdot ${cx('y0', vs[0])} + ${hc('a11', 3)}\\cdot ${cx('y1', vs[1])} \\end{bmatrix}$`;
  const parts = [`$A${col(C.cyanD, vS(v, 'v'))}$`, p1, `$= ${col(C.goldD, vS(res, 'r'))}$`];
  if (lam) parts.push(`$= ${hc('l', lam)}${col(C.cyanD, vS(v, 'w'))}$`);
  const al = [A(k, T(1.5) - 1.7, 0.8), A(k, T(3.5) - 1.7, 0.8), POP(k, T(7)), lam ? A(k, T(9) - 1.7, 0.8) : 0];
  chainRow(key, parts, LX, y, { size: 40, a: al.map(x => Math.min(1, x)) });
  // 代入：x 的两个数从平面上的小牌子飞过来；A 的四个数从上面飞下来
  [0, 1].forEach(i => land(k, key + '0', 'v' + i, SL(tagKey, 't' + i), String(v[i]), T(1.5), { size: 32, silent: i > 0 }));
  [['a00', '00'], ['a01', '01'], ['a10', '10'], ['a11', '11']].forEach(([c, ij], n) => land(k, key + '1', c, SL('d-A', 'A' + ij), String(AM[+ij[0]][+ij[1]]), T(3.5), { size: 44, silent: n > 0 }));
  [['x0', 0], ['x1', 1], ['y0', 0], ['y1', 1]].forEach(([c, i], n) => land(k, key + '1', c, SL(key + '0', 'v' + i), vs[i], T(5.5), { size: 40, fromTex: String(v[i]), silent: n > 0 }));
  cue(key + 'res', 'ding', k >= Q(T(7)) && k < Q(T(7)) + 0.3);
  if (lam) { [0, 1].forEach(i => land(k, key + '3', 'w' + i, SL(key + '0', 'v' + i), String(v[i]), T(9), { size: 40, silent: i > 0 })); }
  if (lam) hl(...(() => { const s = slots(key + '3', 'l')[0]; return s ? [s.x - 22, s.y - 26, s.x + 22, s.y + 26] : [0, 0, 0, 0]; })(), (lam === 5 ? C5 : C2)[0], RV(k, T(9) + 0.5, 0.5), 0.45);
  return res;
}
function xTag(key, v, a, off = [40, -40]) { const p = p2(v); tag2(key, `$\\mathbf{x} = ${vS(v, 't')}$`, p[0] + off[0], p[1] + off[1], C.cyanD, a, { size: 30, anchor: off[0] < 0 ? 'r' : 'l' }); }
function axTag(key, v, a, off) { const p = p2(v); tag2(key, `$A\\mathbf{x}$`, p[0] + off[0], p[1] + off[1], C.goldD, a, { size: 30 }); }
function def(t, k) {
  bgManga();
  head('df', '— 8.1.1', '', 1);
  setP(1400, 600, 40, 11, 8);
  grid2(1);
  put('d-A', `$A = ${mS(AM, 'A')}$`, { x: LX, y: 240, size: 44, color: C.ink, a: A(k, 0.3) });
  // ① x = (1, 1)：方向变了
  const R1 = 1.5, R2 = 14, R3 = 31;
  const g1 = ARR(k, R1, 0.8), g2 = ARR(k, R2, 0.8), g3 = ARR(k, R3, 0.8);
  const o1 = 1 - 0.75 * seg(k, Q(R2) - 1, Q(R2));
  vec2([1, 1], C.cyan, o1, { g: g1 }); if (g1 >= 1) xTag('d-t1', [1, 1], o1, [-30, -40]); else hide('d-t1');
  calcRow('d-r1', k, R1, [1, 1], 0, ROWY[0], 'd-t1');
  const a1 = ARR(k, R1 + 8, 0.8);
  vec2([6, 4], C.gold, o1, { g: a1 }); if (a1 >= 1) axTag('d-at1', [6, 4], o1, [56, -10]); else hide('d-at1');
  line2([1, 1], C.cyanD, 0.6 * A(k, R1 + 10) * o1, { dash: true, w: 3 });
  // ② x = (2, 1)：只伸长 5 倍
  vec2(V5, C.cyan, 1, { g: g2 }); if (g2 >= 1) xTag('d-t2', V5, 1, [50, 74]); else hide('d-t2');
  calcRow('d-r2', k, R2, V5, 5, ROWY[1], 'd-t2');
  const a2 = ARR(k, R2 + 8, 0.8);
  line2(V5, C5[0], 0.9, { g: RV(k, R2 + 11, 1.2), w: 5 });
  vec2([10, 5], C.gold, 1, { g: a2 }); vec2(V5, C.cyan, g2 >= 1 && a2 > 0 ? 1 : 0, { w: 8 });
  if (a2 >= 1) axTag('d-at2', [10, 5], 1, [-30, -46]); else hide('d-at2');
  // 命名：Ax = λx
  const DY = 840, nd = A(k, R2 + 13.5);
  put('d-def', `$A\\mathbf{x} = ${col(C.orangeD, '\\lambda')}\\,\\mathbf{x}$`, { x: LX, y: DY, size: 52, color: C.ink, a: nd });
  term('d-tv', '特征向量', 'eigenvector', 470, DY - 34, A(k, R2 + 14.5), 'l', 36);
  term('d-tl', '特征值', 'eigenvalue', 470, DY + 36, A(k, R2 + 16.5), 'l', 36);
  const vb = boxOf('d-def');
  if (vb) { const r = RV(k, R2 + 14.5, 0.5); hl(vb.x1 - 34, DY - 30, vb.x1 + 4, DY + 30, C.cyan, r, 0.35); const r2 = RV(k, R2 + 16.5, 0.5); hl(vb.x1 - 72, DY - 30, vb.x1 - 40, DY + 30, C.gold, r2, 0.45); }
  const l5 = A(k, R2 + 17.5); if (l5 > 0) { const p = p2([-6.5, -3.25]); tag2('d-l5', '$\\lambda = 5$', p[0] + 20, p[1] + 34, C5[1], l5, { size: 32 }); } else hide('d-l5');
  // ③ x = (−1, 1)：第二遍快进
  vec2(V2, C.cyan, 1, { g: g3 }); if (g3 >= 1) xTag('d-t3', V2, 1, [-34, 46]); else hide('d-t3');
  calcRow('d-r3', k, R3, V2, 2, ROWY[2], 'd-t3', true);
  const a3 = ARR(k, R3 + 0.6 * 8, 0.8);
  line2(V2, C2[0], 0.9, { g: RV(k, R3 + 0.6 * 9 + 1, 1.2), w: 5 });
  vec2([-2, 2], C.gold, 1, { g: a3 }); vec2(V2, C.cyan, g3 >= 1 && a3 > 0 ? 1 : 0, { w: 8 });
  if (a3 >= 1) axTag('d-at3', [-2, 2], 1, [-40, -46]); else hide('d-at3');
  const l2 = A(k, R3 + 0.6 * 9 + 2); if (l2 > 0) { const p = p2([-5.5, 5.5]); tag2('d-l2', '$\\lambda = 2$', p[0] + 30, p[1] - 30, C2[1], l2, { size: 32 }); } else hide('d-l2');
  say(k, [[0, '主角：这个 2 乘 2 的矩阵 A'], [R1, '先拿 x = (1, 1) 试试'], [R1 + 3.5, '矩阵乘向量：每一行和 x 对应相乘再相加'], [R1 + 7, '得到 (6, 4)'],
    [R1 + 10, '6 比 4 不等于 1 比 1：方向变了，拐弯了'],
    [R2, '再试 x = (2, 1)'], [R2 + 7, '得到 (10, 5)'], [R2 + 9, '10 和 5 正好都是 2 和 1 的 5 倍'], [R2 + 11, 'Ax 就躺在 x 那条线上：没拐弯，只是拉长 5 倍'],
    [R2 + 13.5, '写成式子：A 乘 x 等于一个数乘 x'], [R2 + 14.5, '这样的 x 叫特征向量'], [R2 + 16.5, '那个倍数 λ 叫特征值，这里 λ = 5'],
    [R3, '(−1, 1) 也试一下，这次快一点'], [R3 + 0.6 * 9, '得到 2 倍的自己：它也是特征向量，特征值 2']]);
  frame();
}

/** 8.1.1 为什么 x 不能是 0：A0 = 0 = λ0，谁都成了特征值 */
function nonzero(t, k) {
  bgManga(); BIG();
  head('nz', '— 8.1.1', '', 1);
  put('nz-def', `$A\\mathbf{x} = ${col(C.orangeD, '\\lambda')}\\,\\mathbf{x}$`, { x: 160, y: 330, size: 56, color: C.ink });
  // x 换成 0：每个 λ 都成立
  const z = A(k, 1.5);
  const LAMS = [5, 2, 7, -3, 100], li = k < Q(4) ? 0 : Math.min(LAMS.length - 1, 1 + Math.floor((k - Q(4)) / (1.2 * B * 2)));
  const lam = LAMS[li];
  put('nz-0', `$A\\mathbf{0} = ${vS([0, 0])} = ${col(C.orangeD, String(lam))}\\cdot\\mathbf{0}$`, { x: 160, y: 520, size: 50, color: C.ink, a: z });
  if (k >= Q(4)) cue('nz-l' + li, 'tick', true && (k - Q(4)) % (1.2 * B * 2) < 0.3);
  put('nz-r', `每个数都成了“特征值”`, { x: 900, y: 520, size: 44, weight: 900, color: C.redD, a: A(k, 9) });
  const fx = A(k, 12);
  put('nz-fix', `$A\\mathbf{x} = \\lambda\\,\\mathbf{x}$，并且 $${hc('nzx', '\\mathbf{x} \\neq \\mathbf{0}')}$`, { x: 160, y: 720, size: 50, color: C.ink, a: fx });
  const b = slots('nz-fix', 'nzx')[0]; if (b) hl(b.x - b.w / 2 - 8, 720 - 34, b.x + b.w / 2 + 8, 720 + 34, C.gold, RV(k, 12.5, 0.5), 0.45);
  put('nz-ok', `特征值 $\\lambda$ 可以是 0，特征向量 $\\mathbf{x}$ 不能是 $\\mathbf{0}$`, { x: 160, y: 830, size: 38, weight: 700, color: C.ink2, a: A(k, 15) });
  say(k, [[0, '要是 x 取零向量呢？'], [1.5, 'A 乘零向量还是零向量'], [4, '等于 5 乘它，也等于 2 乘、100 乘'],
    [9, '每个数都成了特征值，没意义'], [12, '所以规定：特征向量不能是零向量'], [15, '特征值倒是可以是 0']]);
  frame();
}

// ── 8.1.2 特征空间：Ax = 5x ⟺ (A − 5I)x = 0
function es1(t, k) {
  bgManga(); BIG();
  head('e1', '— 8.1.2', '', 1);
  const X0 = 150, YS = [300, 410, 520, 630], x_ = '\\mathbf{x}';
  mvChain(k, 'e1c', [
    { T: 0, a: A(k, 0), y: YS[0], pre: '', tok: { a: 'A', x: x_, f: '5', y: x_ }, f: h => `${h.a}${h.x} = ${h.f}\\,${h.y}` },
    { T: 5.2, y: YS[1], pre: '', tok: { a: 'A', x: x_, f: '5', y: x_, z: '\\mathbf{0}' }, f: h => `${h.a}${h.x} - ${h.f}\\,${h.y} = ${h.z}`, ops: [-1, 0] },
    { T: 10, y: YS[2], pre: '', tok: { a: 'A', x: x_, f: '5', i: col(C.cyanD, 'I'), y: x_, z: '\\mathbf{0}' }, f: h => `${h.a}${h.x} - ${h.f}\\,${h.i}${h.y} = ${h.z}`, ops: [0, 1] },
    { T: 14.8, y: YS[3], pre: '', tok: { a: 'A', f: '5', i: col(C.cyanD, 'I'), x: x_, z: '\\mathbf{0}' }, f: h => `(${h.a} - ${h.f}${h.i})\\,${h.x} = ${h.z}`, from: { x: ['x', 'y'] }, ops: [0, 1] }], { x: X0, size: 46 });
  put('e1-I', `$I\\mathbf{x} = \\mathbf{x}$`, { x: 620, y: YS[2], size: 38, color: C.cyanD, a: A(k, 7.5) * OUT(k, 14, 0.4) });
  put('e1-d', '提出 x（分配律）', { x: 620, y: YS[3], size: 34, weight: 700, color: C.ink2, a: A(k, 15) });
  // A − 5I：5 落到对角线上
  const MX = 980, MY = 470, a5 = A(k, 18);
  const p0 = `$A - 5I = ${mS(AM)} - ${mS([[5, 0], [0, 5]], 'i')}$`;
  put('e1-m', p0, { x: MX, y: MY, size: 44, color: C.ink, a: a5 });
  ['i00', 'i11'].forEach((c, n) => land(k, 'e1-m', c, SL('e1c3', 'f'), '5', 21.5, { size: 46, silent: n > 0 }));
  const m2 = `$= ${mS([[`${hc('u00', '4-5')}`, '2'], ['1', `${hc('u11', '3-5')}`]])} = ${mS([[-1, 2], [1, -2]], 'z')}$`;
  put('e1-m2', m2, { x: MX + 160, y: MY + 160, size: 44, color: C.ink, a: A(k, 24) });
  const hk = RV(k, 24, 0.5) * OUT(k, 28, 0.4);
  ['u00', 'u11'].forEach(c => { const s = slots('e1-m2', c)[0]; if (s) hl(s.x - s.w / 2 - 6, s.y - 26, s.x + s.w / 2 + 6, s.y + 26, C.gold, hk, 0.4); });
  cue('e1-res', 'ding', k >= Q(26) && k < Q(26) + 0.3);
  ['z00', 'z11'].forEach(c => { const s = slots('e1-m2', c)[0]; if (s) s.el.style.visibility = k >= Q(26) ? 'visible' : 'hidden'; });
  say(k, [[0, '要找特征值 5 的所有特征向量'], [1.8, '把 5x 挪到左边'], [6.6, '5x 写成 5 乘单位矩阵再乘 x，因为 I 乘 x 还是 x'],
    [11.4, '用分配律把 x 提出来'], [18, 'A 减 5I：5I 只在对角线上有 5'], [24, '所以对角线上各减 5'], [26, '得到这个矩阵'],
    [28, '解这个方程组，就得到所有特征向量']]);
  frame();
}
const ES5 = [[-1, 2, 0], [1, -2, 0]];
const EOPS5 = [{ t: 'add', src: 0, tgt: 1, m: 1 }, { t: 'scale', r: 0, num: -1, den: 1, chip: '$\\times(-1)$' }];
const EST5 = chain8(ES5, EOPS5);
function es2(t, k, s) {
  bgManga(); BIG(); MG = MG2;
  head('e2', '— 8.1.2', '', 1);
  const P = phase8(k, s);
  if (P.intro) {
    drawMat8(ES5, null, 0, false);
    put('e2-l', `$(A - 5I)\\,\\mathbf{x} = \\mathbf{0}$`, { x: 150, y: 330, size: 40, color: C.ink2 });
    say(k, [[0, '写成增广矩阵，右边一列全是 0'], [3, '照常行变换']]);
    frame(); MG = MG3; return;
  }
  const j = P.tail ? EOPS5.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = EOPS5[j], fast = s.stepBs[j] <= 8;
  const cur = stepDraw8('e2' + j + '-', kk, op, EST5[j], fast);
  drawMat8(cur, op, kk, fast);
  put('e2-l', `$(A - 5I)\\,\\mathbf{x} = \\mathbf{0}$`, { x: 150, y: 330, size: 40, color: C.ink2 });
  if (P.tail) { pivRing8(0, 0, A(P.kk, 0.5)); }
  say(k, stepSubs8(s, [[[0, '第二行加上第一行'], [4, '第一行每个数乘 1'], [8, '一拍敲一个'], [12, '第二行全是 0']], [[0, '第一行乘 −1，主元变成 1']]]).concat(P.tail ? [[P.I + (s.stepBs.reduce((a, b) => a + b, 0)) * B + 0.5, '只有一个主元：x₂ 没有主元，是自由变量']] : []), true);
  frame(); MG = MG3;
}
const pivRing8 = (i, j, a, ys = RY2) => ring8(MG.x[j], ys[i], 38, C.red, a);
/** 读解 + 平面上连续画出特征空间 */
function es3(t, k) {
  bgManga();
  head('e3', '— 8.1.2', '', 1);
  setP(1420, 560, 40, 10, 8);
  grid2(1);
  // 移项：x₁ − 2x₂ = 0 → x₁ = 2x₂
  const Y0 = 260, w = ease.inOutCubic(seg(k, Q(1), Q(1) + 1.8));
  put('e3-x1', '$x_1$', { x: 150, y: Y0, size: 46, color: C.ink });
  const sy = Y0 - 70 * Math.sin(Math.PI * w);
  put('e3-s', '$-$', { a: 1 - seg(w, 0.4, 0.6), x: lerp(232, 262, w), y: sy, size: 46, color: w > 0 && w < 1 ? C.orangeD : C.ink, anchor: 'c' });
  put('e3-2', `$2x_2$`, { x: lerp(258, 285, w), y: sy, size: 46, color: C.ink, anchor: 'l' });
  put('e3-eq', '$=$', { x: lerp(380, 245, w), y: Y0, size: 46, color: C.ink, anchor: 'c' });
  put('e3-0', '$0$', { x: 430, y: Y0, size: 46, color: C.ink, a: 1 - seg(w, 0.3, 0.7), anchor: 'c' });
  cue('e3-tp', 'whoosh', k >= Q(1) && k < Q(1) + 0.3);
  const fa = POP(k, 4);
  if (fa) put('e3-f', '$x_2 = x_2$', { x: 150, y: Y0 + 90, size: 46, color: C.ink, a: Math.min(1, fa) });
  cue('e3-fp', 'pop', k >= Q(4) && k < Q(4) + 0.3);
  // 链：x = [x₁; x₂] = [2x₂; x₂] = x₂ [2; 1]
  const CY = 500;
  const parts = [`$\\mathbf{x} = \\begin{bmatrix} x_1 \\\\ x_2 \\end{bmatrix}$`, `$= \\begin{bmatrix} ${hc('c0', '2x_2')} \\\\ ${hc('c1', 'x_2')} \\end{bmatrix}$`, `$= ${hc('k', 'x_2')}\\begin{bmatrix} ${hc('d0', '2')} \\\\ ${hc('d1', '1')} \\end{bmatrix}$`];
  chainRow('e3-c', parts, 150, CY, { size: 46, a: [A(k, 6.5), A(k, 9.5 - 2, 1), A(k, 12.5 - 2, 1)] });
  land(k, 'e3-c1', 'c0', [285 + 30, Y0], '2x_2', 9.5, { d: 3, size: 46 }); land(k, 'e3-c1', 'c1', [150 + 60, Y0 + 90 + 0], 'x_2', 9.5, { d: 3, size: 46, silent: true });
  land(k, 'e3-c2', 'k', [SL('e3-c1', 'c0'), SL('e3-c1', 'c1')].filter(Boolean), 'x_2', 12.5, { d: 3, size: 46 });
  land(k, 'e3-c2', 'd0', SL('e3-c1', 'c0'), '2', 12.5, { d: 3, size: 46, fromTex: '2', silent: true });
  const d1 = slots('e3-c2', 'd1')[0]; if (d1) d1.el.style.visibility = k >= Q(12.5) ? 'visible' : 'hidden';
  // x₂ 连续变：箭头 x₂·(2,1) 拉长、掉头，箭头尖画出整条线
  const S0 = 16, u1 = ease.inOutSine(seg(k, Q(S0), Q(S0) + 3 * B)), u2 = ease.inOutSine(seg(k, Q(S0 + 4), Q(S0 + 4) + 4 * B)), u3 = ease.inOutSine(seg(k, Q(S0 + 8), Q(S0 + 8) + 3 * B));
  const x2 = k < Q(S0 + 4) ? lerp(1, 4.5, u1) : k < Q(S0 + 8) ? lerp(4.5, -4.5, u2) : lerp(-4.5, 1, u3);
  const sa = A(k, 15);
  const lo = k < Q(S0 + 4) ? 1 : Math.min(1, x2), hi = k < Q(S0 + 4) ? x2 : 4.5;
  seg2(V5, Math.min(lo, 1), Math.max(hi, 1), C5[0], sa, { w: 6 });
  if (k >= Q(S0 + 8)) seg2(V5, -4.5, 4.5, C5[0], 1, { w: 6 });
  else if (k >= Q(S0 + 4)) seg2(V5, x2, 4.5, C5[0], 1, { w: 6 });
  vec2([2 * x2, x2], C5[0], sa, { w: 8 });
  put('e3-rd', `$x_2 = ${x2.toFixed(2)}$`, { x: 150, y: 650, size: 44, color: C5[1], a: sa });
  cue('e3-sw', 'whoosh', k >= Q(S0) && k < Q(S0) + 0.3);
  // 命名
  const NY = 800, na = A(k, S0 + 12);
  term('e3-t', '特征空间', 'eigenspace', 150, NY - 18, na, 'l', 40);
  put('e3-n', `$= \\mathrm{Nul}(A - 5I)$`, { x: (boxOf('e3-te')?.x1 ?? 400) + 26, y: NY - 18, size: 40, color: C.ink, a: A(k, S0 + 14) });
  put('e3-sub', '零空间是子空间 ⇒ 特征空间也是子空间', { x: 150, y: NY + 70, size: 34, weight: 700, color: C.ink2, a: A(k, S0 + 16) });
  const la = A(k, S0 + 12); if (la > 0) { const p = p2([7, 3.5]); tag2('e3-l5', '$\\lambda = 5$ 的特征空间', p[0] - 150, p[1] + 6, C5[1], la, { size: 28, anchor: 'r' }); } else hide('e3-l5');
  say(k, [[0, '最后一行全是 0，只剩一个方程'], [1, '把 2x₂ 移到右边：x₁ = 2x₂'], [4, 'x₂ 是自由变量，想取几就取几'],
    [6.5, '所以 x 写成'], [9.5, '把 x₁ 换成 2x₂'], [12.5, '提出 x₂：x₂ 乘 (2, 1)'],
    [15, '让 x₂ 连续变'], [S0, 'x₂ 越大，箭头越长'], [S0 + 4, 'x₂ 变成负数，箭头掉头'], [S0 + 8, '箭头尖走过的地方，是一整条线'],
    [S0 + 12, '这些特征向量加上零向量，叫特征空间'], [S0 + 14, '它就是 A − 5I 的零空间'], [S0 + 16, '零空间是子空间，所以特征空间也是子空间']]);
  frame();
}
/** λ = 2：同样的做法，快进 */
const ES2 = [[2, 2, 0], [1, 1, 0]];
const EOPS2 = [{ t: 'scale', r: 0, num: 1, den: 2 }, { t: 'add', src: 0, tgt: 1, m: -1 }];
const EST2 = chain8(ES2, EOPS2);
function es4(t, k, s) {
  bgManga(); BIG(); MG = MG2;
  head('e4', '— 8.1.2', '', 1);
  const P = phase8(k, s);
  put('e4-m', `$A - 2I = ${mS([['4-2', 2], [1, '3-2']])}$`, { x: 150, y: 330, size: 40, color: C.ink, a: A(k, 0) });
  if (P.intro) {
    drawMat8(ES2, null, 0, true);
    say(k, [[0, '特征值 2 也一样，快进：对角线上各减 2']]);
    frame(); MG = MG3; return;
  }
  const j = P.tail ? EOPS2.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = EOPS2[j];
  const cur = stepDraw8('e4' + j + '-', kk, op, EST2[j], true);
  drawMat8(cur, op, kk, true);
  if (P.tail) {
    pivRing8(0, 0, A(P.kk, 0.3));
    put('e4-r', `$x_1 = -x_2 \\;\\Rightarrow\\; \\mathbf{x} = x_2\\begin{bmatrix} -1 \\\\ 1 \\end{bmatrix}$`, { x: 150, y: 820, size: 42, color: C2[1], a: A(P.kk, 1) });
  }
  say(k, stepSubs8(s, [[[0, '第一行乘二分之一']], [[0, '第二行减第一行']]]).concat(P.tail ? [[P.I + s.stepBs.reduce((a, b) => a + b, 0) * B + 1, '又是一个自由变量：x₁ = −x₂，x 是 x₂ 乘 (−1, 1)']] : []), true);
  frame(); MG = MG3;
}
/** 两个特征空间一起画 */
function es5(t, k) {
  bgManga();
  head('e5', '— 8.1.2', '', 1);
  setP(1420, 560, 40, 10, 8);
  grid2(1);
  seg2(V5, -4.5, 4.5, C5[0], 1, { w: 6 });
  const p = p2([-3.5, -4.1]); tag2('e3-l5', '$\\lambda = 5$ 的特征空间', p[0], p[1], C5[1], 1, { size: 28, anchor: 'c' });
  put('e5-r', `$\\mathbf{x} = ${hc('k', 'x_2')}\\begin{bmatrix} -1 \\\\ 1 \\end{bmatrix}$`, { x: 150, y: 420, size: 46, color: C2[1] });
  const S0 = 1.5, u1 = ease.inOutSine(seg(k, Q(S0), Q(S0) + 3 * B)), u2 = ease.inOutSine(seg(k, Q(S0 + 3), Q(S0 + 3) + 4 * B));
  const x2 = k < Q(S0 + 3) ? lerp(1, 6.5, u1) : lerp(6.5, -6.5, u2);
  const hi = k < Q(S0 + 3) ? x2 : 6.5, lo = k < Q(S0 + 3) ? 1 : x2;
  seg2(V2, lo, hi, C2[0], A(k, 0.5), { w: 6 });
  vec2([-x2, x2], C2[0], A(k, 0.5), { w: 8 });
  put('e5-rd', `$x_2 = ${x2.toFixed(2)}$`, { x: 150, y: 560, size: 44, color: C2[1], a: A(k, 0.5) });
  cue('e5-sw', 'whoosh', k >= Q(S0) && k < Q(S0) + 0.3);
  const la = A(k, S0 + 7); if (la > 0) { const q = p2([-5.5, 5.5]); tag2('e5-l2', '$\\lambda = 2$ 的特征空间', q[0] + 80, q[1] - 4, C2[1], la, { size: 28, anchor: 'l' }); } else hide('e5-l2');
  put('e5-n', '开头 x 转圈时停下的两条线 = 这两个特征空间', { x: 150, y: 760, size: 34, weight: 700, color: C.ink2, a: A(k, S0 + 9) });
  say(k, [[0, '同样连续画出来'], [S0 + 3, '又是一整条过原点的线'], [S0 + 7, '这是特征值 2 的特征空间'], [S0 + 9, '开头停下的两条线，就是它们']]);
  frame();
}

// ── 8.1.3 三角矩阵：特征值就是对角线上的数
const UM = [[4, 2], [0, 3]];
function triS(t, k) {
  bgManga(); BIG();
  head('tr', '— 8.1.3', '', 1);
  // A 左下角的 1 改成 0 → 上三角矩阵 U
  const ch = k >= Q(2);
  put('tr-U', `$${ch ? 'U' : 'A'} = \\begin{bmatrix} ${col(C.orangeD, '4')} & 2 \\\\ ${hc('z', ch ? '0' : '1')} & ${col(C.orangeD, '3')} \\end{bmatrix}$`, { x: 150, y: 290, size: 46, color: C.ink });
  const zs = slots('tr-U', 'z')[0]; if (zs) hl(zs.x - 22, zs.y - 26, zs.x + 22, zs.y + 26, C.gold, RV(k, 2, 0.4) * OUT(k, 6, 0.4), 0.45);
  cue('tr-z', 'tap', k >= Q(2) && k < Q(2) + 0.3);
  term('tr-n', '上三角矩阵', 'upper triangular matrix', 450, 290, A(k, 3.5), 'l', 36);
  // λ 连续变：U − λI 对角线上跟着变
  const S0 = 8, KF = [[S0, 0.5], [S0 + 3, 3], [S0 + 8, 3], [S0 + 10, 4], [S0 + 15, 4], [S0 + 17, 5.5]];
  let lam = 0.5; for (let i = 0; i < KF.length - 1; i++) { const [a0, v0] = KF[i], [a1, v1] = KF[i + 1]; if (k >= Q(a0)) lam = lerp(v0, v1, ease.inOutSine(seg(k, Q(a0), Q(a1)))); }
  const la = A(k, 6), f = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);
  const d1 = 4 - lam, d2 = 3 - lam;
  const zc = v => Math.abs(v) < 0.01 ? C.redD : C.ink;
  put('tr-L', `$\\lambda = ${f(lam)}$`, { x: 150, y: 450, size: 46, color: C.orangeD, a: la });
  put('tr-M', `$U - \\lambda I = \\begin{bmatrix} ${hc('dg0', '4-\\lambda')} & 2 \\\\ 0 & ${hc('dg1', '3-\\lambda')} \\end{bmatrix} = \\begin{bmatrix} ${col(zc(d1), f(d1))} & 2 \\\\ 0 & ${col(zc(d2), f(d2))} \\end{bmatrix}$`, { x: 150, y: 590, size: 44, color: C.ink, a: la });
  // λ = 3：右下角 0 → 第二列没有主元 → x₂ 自由 → 有非零解
  const at3 = k >= Q(S0 + 3) && k < Q(S0 + 8), at4 = k >= Q(S0 + 10) && k < Q(S0 + 15);
  cue('tr-3', 'ding', k >= Q(S0 + 3) && k < Q(S0 + 3) + 0.3); cue('tr-4', 'ding', k >= Q(S0 + 10) && k < Q(S0 + 10) + 0.3);
  put('tr-c3', '第二列没有主元 → $x_2$ 自由 → 有非零解 ✓', { x: 150, y: 730, size: 36, weight: 700, color: C.greenD, a: at3 ? A(k, S0 + 4.5) : 0 });
  put('tr-c4', '第一列全是 0 → $x_1$ 自由 → 有非零解 ✓', { x: 150, y: 730, size: 36, weight: 700, color: C.greenD, a: at4 ? A(k, S0 + 11.5) : 0 });
  put('tr-c0', '对角线都不是 0 → 两个主元 → 只有零解 ✗', { x: 150, y: 730, size: 36, weight: 700, color: C.redD, a: k < Q(S0 + 3) ? A(k, S0 + 1) * (k >= Q(S0) ? 1 : 0) : k >= Q(S0 + 17) ? A(k, S0 + 17.5) : 0 });
  // 证明里说“三角矩阵的行列式 = 对角线相乘”时，把对角线上两格圈出来
  const dr = RV(k, S0 + 22.5, 0.5) * OUT(k, S0 + 27, 0.5);
  ['dg0', 'dg1'].forEach(c => { const q = slots('tr-M', c)[0]; if (q) hl(q.x - q.w / 2 - 8, q.y - 28, q.x + q.w / 2 + 8, q.y + 28, C.gold, dr, 0.45); });
  // 一般证明（右边）
  const GX = 1070, gy = [330, 430, 530, 630, 730];
  const G = [['$U - \\lambda I$ 还是三角矩阵', S0 + 20], ['$\\det(U - \\lambda I) = (4-\\lambda)(3-\\lambda)$', S0 + 22.5], ['有非零解 ⟺ 不可逆 ⟺ $\\det = 0$', S0 + 25.5], [`⟺ $\\lambda = 4$ 或 $\\lambda = 3$`, S0 + 28.5], [`三角矩阵的特征值 = ${TM('对角线上的数')}`, S0 + 31]];
  G.forEach(([h, k0], i) => put('tr-g' + i, h, { x: GX, y: gy[i], size: 36, weight: 700, color: i === 4 ? C.ink : C.ink2, a: A(k, k0) }));
  say(k, [[0, '有没有一眼就能看出特征值的矩阵？'], [2, '把 A 左下角的 1 换成 0'], [3.5, '对角线下面全是 0：叫上三角矩阵'],
    [6, 'λ 要让这个方程有非零解'], [7, '让 λ 连续变，盯着对角线'], [S0 + 1, 'λ = 0.5：对角线都不是 0，只有零解'],
    [S0 + 3, 'λ 走到 3，右下角变成 0'], [S0 + 4.5, '第二列没主元，有非零解：3 是特征值'],
    [S0 + 10, 'λ 走到 4，左上角变成 0'], [S0 + 11.5, '第一列全是 0，有非零解：4 也是'], [S0 + 17, '别的 λ，对角线都不是 0，都不行'],
    [S0 + 20, '为什么一般也成立？U 减 λI 还是三角矩阵'], [S0 + 22.5, '三角矩阵的行列式，等于对角线相乘'],
    [S0 + 25.5, '有非零解，等于不可逆，等于行列式是 0'], [S0 + 28.5, '乘积是 0，就是某个因子是 0：λ 等于 4 或 3'], [S0 + 31, '所以三角矩阵的特征值，就是对角线上的数']]);
  frame();
}

// ── 8.1.4 0 是特征值 ⟺ 不可逆：拿刚才的 A − 2I
const BM = [[2, 2], [1, 1]];
function zero(t, k) {
  bgManga();
  head('zr', '— 8.1.4', '', 1);
  setP(1420, 560, 40, 10, 8);
  const u = ease.inOutCubic(seg(k, Q(9), Q(9) + 2.4));
  const M = lerpM2(I2, BM, u);
  grid2(1);
  ctx.save(); clipOn();
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const q = p2(mv2(M, [i, j])); ctx.globalAlpha = A(k, 8) * 0.85; ctx.fillStyle = mixC(C.cyan, C.gold, (i + 4) / 8); ctx.beginPath(); ctx.arc(q[0], q[1], 6, 0, 6.283); ctx.fill(); }
  ctx.restore();
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1]].map(v => p2(mv2(M, v))); polyS8(sq, C.gold, A(k, 8) * 0.45);
  const vio = mv2(M, [-2, 2]);
  vec2([-2, 2], C.violet, 0.35 * A(k, 10), { w: 5 });
  if (u >= 1) dotAt(p2([0, 0]), C.violet, 10, A(k, 12));
  vec2(vio, C.violet, A(k, 1), { w: 9 });
    cue('zr-sq', 'whoosh', k >= Q(9) && k < Q(9) + 0.3);
  if (u >= 1) { line2([2, 1], C.ink2, 0.5, { w: 3, dash: true }); }
  put('zr-B', `$B = A - 2I = ${mS(BM, 'b')}$`, { x: 150, y: 290, size: 44, color: C.ink });
  put('zr-c', `$B${vS([-1, 1])} = ${vS([0, 0])} = ${col(C.orangeD, '0')}\\cdot${vS([-1, 1])}$`, { x: 150, y: 450, size: 44, color: C.ink, a: A(k, 2.5) });
  term('zr-t', '特征值 0', 'eigenvalue 0', 150, 560, A(k, 5.5), 'l', 36);
  put('zr-p1', '0 是 $B$ 的特征值', { x: 150, y: 680, size: 38, weight: 700, color: C.ink, a: A(k, 15) });
  put('zr-p2', '⟺ $B\\mathbf{x} = 0\\,\\mathbf{x} = \\mathbf{0}$ 有非零解', { x: 150, y: 760, size: 38, weight: 700, color: C.ink, a: A(k, 17) });
  put('zr-p3', '⟺ $B$ 不可逆（可逆矩阵定理）', { x: 150, y: 840, size: 38, weight: 900, color: C.redD, a: A(k, 20) });
  say(k, [[0, '拿刚才的 A − 2I，叫它 B'], [2.5, 'B 乘 (−1, 1)，得到零向量'], [5.5, '零向量就是 0 乘 (−1, 1)：0 是 B 的特征值'],
    [8, '看看 B 对整个平面做了什么：每个点都跟着动'], [9, '整个平面压成一条线，紫箭头压成一个点'], [12, '压扁了就还原不回来：B 不可逆'],
    [15, '一般地：0 是特征值'], [17, '就是 Bx = 0 有非零解'], [20, '可逆矩阵定理说，这正好等于 B 不可逆']]);
  frame();
}

// ── 8.1.5 不同特征值的特征向量线性无关
function indep(t, k) {
  bgManga();
  head('id', '— 8.1.5', '', 1);
  setP(1480, 560, 46, 8, 7.5);
  grid2(1);
  line2(V5, C5[0], 0.5, { w: 4 }); line2(V2, C2[0], 0.5, { w: 4 });
  vec2(V5, C5[0], 1, { w: 9 }); vec2(V2, C2[0], 1, { w: 9 });
  { const p = p2(V5); tag2('id-v1', '$\\mathbf{v}_1$，$\\lambda_1 = 5$', p[0] + 20, p[1] + 44, C5[1], 1, { size: 28, anchor: 'l' }); }
  { const p = p2(V2); tag2('id-v2', '$\\mathbf{v}_2$，$\\lambda_2 = 2$', p[0] - 20, p[1] - 40, C2[1], 1, { size: 28, anchor: 'r' }); }
  const X0 = 140, Y = [260, 360, 460, 560, 660, 780], S = 38;
  put('id-0', `$c_1\\mathbf{v}_1 + c_2\\mathbf{v}_2 = \\mathbf{0}$ <span style="color:${C.ink2}">①</span>`, { x: X0, y: Y[0], size: S, color: C.ink, a: A(k, 1) });
  put('id-1', `乘 $A$：$\\;${hc('l1', '5')}c_1\\mathbf{v}_1 + ${hc('l2', '2')}c_2\\mathbf{v}_2 = \\mathbf{0}$ <span style="color:${C.ink2}">②</span>`, { x: X0, y: Y[1], size: S, color: C.ink, a: A(k, 4 - 1.7, 0.8) });
  const t1 = SL('id-v1', 'l1') || (() => { const n = boxOf('id-v1'); return n ? [n.x1 - 20, (n.y0 + n.y1) / 2] : null; })();
  const lb1 = boxOf('id-v1'), lb2 = boxOf('id-v2');
  land(k, 'id-1', 'l1', lb1 ? [lb1.x1 - 14, (lb1.y0 + lb1.y1) / 2] : null, '5', 4, { size: 28, from: C5[1] });
  land(k, 'id-1', 'l2', lb2 ? [lb2.x1 - 14, (lb2.y0 + lb2.y1) / 2] : null, '2', 4, { size: 28, from: C2[1], silent: true });
  put('id-2', `② − 2×①：$\\;(5-2)\\,c_1\\mathbf{v}_1 + ${hc('hz', '(2-2)')}\\,c_2\\mathbf{v}_2 = \\mathbf{0}$`, { x: X0, y: Y[2], size: S, color: C.ink, a: A(k, 7) });
  put('id-3', `$3\\,c_1\\mathbf{v}_1 = \\mathbf{0}$`, { x: X0, y: Y[3], size: S, color: C.ink, a: A(k, 10) });
  const hb = slots('id-2', 'hz')[0]; if (hb) { const r = RV(k, 8.5, 0.5) * OUT(k, 12, 0.4); hl(hb.x - hb.w / 2 - 4, Y[2] - 28, hb.x + hb.w / 2 + 4, Y[2] + 28, C.gold, r, 0.45); }
  put('id-4', `$\\mathbf{v}_1 \\neq \\mathbf{0} \\Rightarrow c_1 = 0 \\Rightarrow c_2\\mathbf{v}_2 = \\mathbf{0} \\Rightarrow c_2 = 0$`, { x: X0, y: Y[4], size: S, color: C.ink, a: A(k, 12) });
  put('id-5', `只有 $c_1 = c_2 = 0$：$\\mathbf{v}_1, \\mathbf{v}_2$ ${TM('线性无关')}`, { x: X0, y: Y[5], size: 40, weight: 900, color: C.ink, a: A(k, 15.5) });
  say(k, [[0, '特征值不同的两个特征向量，会共线吗？'], [1, '设它们的组合等于零向量'], [4, '两边乘 A：v₁ 变成 5v₁，v₂ 变成 2v₂'],
    [7, '用第二个式子减去两倍的第一个'], [8.5, 'v₂ 前面是 2 减 2，消掉了'], [10, '只剩 3c₁v₁ = 0'],
    [12, 'v₁ 不是零向量，所以 c₁ = 0；代回去，c₂ 也是 0'], [15.5, '只有全零的组合：线性无关']]);
  frame();
}
/** 8.1.5 更多个：换一个 3×3 的三角矩阵 M（特征值 1、2、3），用同一组数走一遍证明 */
const MM = [[1, 1, 0], [0, 2, 1], [0, 0, 3]], MV3 = [[1, 0, 0], [1, 1, 0], [1, 2, 2]], MC = [C.cyanD, C.violetD, C.goldD];
function indep2(t, k) {
  bgManga(); BIG();
  head('i2', '— 8.1.5', '', 1);
  const X0 = 140, S = 36;
  const m3 = `\\begin{bmatrix} ${MM.map(r => r.join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
  put('i2-M', `$M = ${m3}$`, { x: X0, y: 300, size: 38, color: C.ink, a: A(k, 0) });
  // 对角线 1、2、3 圈出来：三角矩阵的特征值就是对角线上的数
  const dg = RV(k, 2, 0.5) * OUT(k, 5.5, 0.5), mb = boxOf('i2-M');
  // 三个特征向量：M v = λ v
  MV3.forEach((v, i) => {
    const vv = col(MC[i], vS(v)), vn = col(MC[i], `\\mathbf{v}_${i + 1}`);
    put('i2-e' + i, `$M${vn} = ${hc('e' + i, String(i + 1))}\\,${vn},\\;\\; ${vn} = ${vv}$`, { x: 560 + i * 420, y: 300, size: 30, color: C.ink, a: A(k, 4 + i * 0.8) });
  });
  if (mb && dg > 0) [0, 1, 2].forEach(i => { const cx = mb.x1 - 140 + i * 44, cy = 300 - 44 + i * 44; ring8(cx, cy, 22, C.gold, dg, 4); });
  const vn = i => col(MC[i], `\\mathbf{v}_${i + 1}`);
  const Y = [440, 525, 610, 695, 780, 860];
  const L = [
    [`假设线性相关：$${vn(2)} = c_1${vn(0)} + c_2${vn(1)}$ <span style="color:#56679C">①</span>`, 7],
    [`乘 $M$：$${hc('l3', '3')}\\,${vn(2)} = ${hc('l1', '1')}\\,c_1${vn(0)} + ${hc('l2', '2')}\\,c_2${vn(1)}$ <span style="color:#56679C">②</span>`, 13],
    [`② − 3×①：$\\mathbf{0} = (1-3)\\,c_1${vn(0)} + (2-3)\\,c_2${vn(1)}$`, 18],
    [`$${vn(0)}, ${vn(1)}$ 线性无关 ⇒ $(1-3)\\,c_1 = 0,\\;\\; (2-3)\\,c_2 = 0$ ⇒ $c_1 = c_2 = 0$`, 22],
    [`⇒ $${vn(2)} = \\mathbf{0}$，可特征向量不是零向量：<span style="color:${C.redD};font-weight:900">矛盾</span>`, 27],
    ['换成别的数、更多个向量，每一步都一样', 30],
  ];
  L.forEach(([h, k0], i) => put('i2-' + i, h, { x: X0, y: Y[i], size: i === 5 ? 32 : S, weight: 700, color: i === 5 ? C.ink2 : C.ink, a: i === 1 ? A(k, k0 - 1.7, 0.8) : A(k, k0) }));
  // 特征值 3、1、2 从上面三个式子飞下来（保持原色）
  [['l3', 'e2', '3'], ['l1', 'e0', '1'], ['l2', 'e1', '2']].forEach(([c, src, tx], n) => land(k, 'i2-1', c, SL('i2-e' + src[1], src), tx, 13, { size: S, silent: n > 0 }));
  cue('i2-x', 'buzz', k >= Q(27) && k < Q(27) + 0.3);
  say(k, [[0, '更多个也一样吗？换个 3 乘 3 的矩阵 M'], [2, '三角矩阵：特征值就是对角线 1、2、3'], [4, '各配一个特征向量'],
    [7, '假设它们线性相关'], [8.8, 'v₁、v₂ 特征值不同，刚才证过它们无关'], [10.6, '那只能是 v₃ 被 v₁、v₂ 表示'],
    [13, '两边乘 M：每个向量乘上自己的特征值'], [18, '第二式减去 3 倍的第一式'], [22, 'v₁、v₂ 线性无关，系数只能是 0'],
    [24, '1 减 3、2 减 3 都不是 0'], [25.5, '所以 c₁ 和 c₂ 都是 0'], [27, '那 v₃ 就是零向量：矛盾！'], [30, '换成别的数、更多个向量，每一步都一样'], [31.5, '下面用字母写一遍']]);
  frame();
}
/** 8.1.5 一般情况：p 个特征值互不相同 */
function indep3(t, k) {
  bgManga(); BIG();
  head('i3', '— 8.1.5', '', 1);
  const X0 = 140, Y = [290, 390, 490, 590, 690, 810], S = 36;
  const L = [
    ['$\\lambda_1, \\dots, \\lambda_p$ 互不相同，假设 $\\mathbf{v}_1, \\dots, \\mathbf{v}_p$ 线性相关', 0],
    ['取第一个能被前面表示的：$\\mathbf{v}_p = c_1\\mathbf{v}_1 + \\cdots + c_{p-1}\\mathbf{v}_{p-1}$，前面的线性无关 <span style="color:#56679C">①</span>', 3],
    ['乘 $A$：$\\lambda_p\\mathbf{v}_p = c_1\\lambda_1\\mathbf{v}_1 + \\cdots + c_{p-1}\\lambda_{p-1}\\mathbf{v}_{p-1}$ <span style="color:#56679C">②</span>', 7],
    ['② − $\\lambda_p$×①：$\\mathbf{0} = c_1(\\lambda_1 - \\lambda_p)\\mathbf{v}_1 + \\cdots + c_{p-1}(\\lambda_{p-1} - \\lambda_p)\\mathbf{v}_{p-1}$', 10.5],
    ['前面线性无关 ⇒ $c_i(\\lambda_i - \\lambda_p) = 0$；$\\lambda_i \\neq \\lambda_p$ ⇒ $c_i = 0$', 14],
    [`⇒ $\\mathbf{v}_p = \\mathbf{0}$，可特征向量不是零向量：<span style="color:${C.redD};font-weight:900">矛盾</span>`, 17.5],
  ];
  L.forEach(([h, k0], i) => put('i3-' + i, h, { x: X0, y: Y[i], size: S, weight: 700, color: i === 5 ? C.ink : C.ink, a: A(k, k0) }));
  cue('i3-x', 'buzz', k >= Q(17.5) && k < Q(17.5) + 0.3);
  say(k, [[0, '用字母再证一遍一般情况：先假设线性相关'], [3, '那一定有一个能被前面的表示'], [5, '取第一个这样的'],
    [7, '两边乘 A，每个向量都乘上自己的特征值'], [10.5, '第二个式子减去 λp 倍的第一个'], [14, '前面的线性无关，每个系数都是 0'], [15.8, '特征值互不相同，所以每个 cᵢ 是 0'],
    [17.5, '那 vₚ 就是零向量：矛盾！'], [19.5, '所以它们一定线性无关']]);
  frame();
}

const EP_SCENES = { hook, title, def, nonzero, es1, es2, es3, es4, es5, tri: triS, zero, indep, indep2, indep3 };
const EP_CONT = new Set(['es5']);
const EP_FADE = new Set(['hook>title', 'title>def']);
const EP_NOPANEL = new Set(['hook', 'title', 'def', 'es3', 'es5', 'zero', 'indep']);
const EP_KPOF = { def: 1, nonzero: 1, es1: 2, es2: 2, es3: 2, es4: 2, es5: 2, tri: 3, zero: 4, indep: 5, indep2: 5, indep3: 5 };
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
