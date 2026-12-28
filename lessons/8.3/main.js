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
// 8.3 对角化 —— 还是 A = [4 2; 1 3]，v₁ = (2,1)（λ=5），v₂ = (−1,1)（λ=2）
const EPNO = '8.3', EPZH = '对角化', EPEN = 'Diagonalization';
const KPN = { 1: ['几何重数', 'Geometric Multiplicity'], 2: ['对角化 A = PDP⁻¹', 'Diagonalization A = PDP⁻¹'], 3: ['用对角化算 Aᵏ', 'Computing Aᵏ'],
  4: ['可对角化的判定定理', 'Diagonalization Theorem'], 5: ['不可对角化的例子', 'A Non-Diagonalizable Matrix'], 6: ['线性变换的特征向量；B-矩阵', 'Eigenvectors of Linear Transformations; B-Matrix'], 7: ['可同时对角化', 'Simultaneous Diagonalization'] };
const AM = [[4, 2], [1, 3]], V5 = [2, 1], V2 = [-1, 1];
const C5 = [C.green, C.greenD], C2 = [C.violet, C.violetD];
const setP = (ox, oy, s = 40, R = 11, ry = 8) => { P2.ox = ox; P2.oy = oy; P2.s = s; P2.clip = [ox - R * s, oy - ry * s, 2 * R * s, 2 * ry * s]; };
/** 特征向量格子：平行 v₁ 的线（绿）、平行 v₂ 的线（紫），可被矩阵 M 变换 */
function eigGrid(a = 1, M = null, n = 8) {
  if (a <= 0.001) return;
  const T = v => M ? mv2(M, v) : v;
  ctx.save(); clipOn();
  [[V5, V2, C5[0]], [V2, V5, C2[0]]].forEach(([d, o, colr]) => {
    ctx.globalAlpha = a * 0.55; ctx.strokeStyle = colr; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = -n; i <= n; i++) { const p = T([o[0] * i - d[0] * 20, o[1] * i - d[1] * 20]), q = T([o[0] * i + d[0] * 20, o[1] * i + d[1] * 20]); ctx.moveTo(...p2(p)); ctx.lineTo(...p2(q)); }
    ctx.stroke();
  });
  ctx.restore();
}
const cell = (M, a, fill = C.gold) => polyS8([[0, 0], V5, [V5[0] + V2[0], V5[1] + V2[1]], V2].map(v => p2(M ? mv2(M, v) : v)), fill, a);

/** Hook：换成特征向量的格子，A 只是两个方向的拉伸 */
function hook(t, k) {
  bgManga();
  const MV = 10, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  setP(lerp(960, 1380, mv), 560, 30, 14, 12);
  grid2(ease.outCubic(seg(k, 0, 0.4)), null, { R: 14, ry: 12, labels: false, lineA: 0.15 });
  const ga = ease.outCubic(seg(k, 0, 0.5));
  const u = ease.inOutCubic(seg(k, Q(3), Q(3) + 2.4)), M = lerpM2(I2, AM, u);
  eigGrid(ga, M);
  cell(M, 0.4 * A(k, 1.2));
  vec2(mv2(M, V5), C5[0], ga, { w: 8 }); vec2(mv2(M, V2), C2[0], ga, { w: 8 });
  cue('hk-st', 'whoosh', k >= Q(3) && k < Q(3) + 0.3);
  const t5 = A(k, 6), t2 = A(k, 7.5);
  if (t5 > 0) { const p = p2(mv2(M, V5)); tag2('hk-5', '$\\times 5$', p[0] + 40, p[1] + 36, C5[1], t5); } else hide('hk-5');
  if (t2 > 0) { const p = p2(mv2(M, V2)); tag2('hk-2', '$\\times 2$', p[0] - 50, p[1] - 10, C2[1], t2); } else hide('hk-2');
  cue('hk-5c', 'ding', k >= Q(6) && k < Q(6) + 0.3); cue('hk-2c', 'ding', k >= Q(7.5) && k < Q(7.5) + 0.3);
  hookQ(k, Q(MV) + 2 * B, '换一套格子，A 只是沿两个方向拉伸', `那 $A^{100}$ 能不能${KEYW('一眼')}写出来？`);
  put('hk-A', `$A = ${mS(AM)}$`, { x: 150, y: 200, size: 34, color: C.ink, a: ga * (1 - mv) });
  say(k, [[0, '沿 A 的特征向量画格子'], [3, '用 A 变一下'], [6, '绿色方向拉长 5 倍'], [7.5, '紫色方向拉长 2 倍'],
    [MV, 'A 的 100 次方能一眼写出来吗？']]);
  frame();
}
const title = titleScene;

/** 8.3.1 几何重数 = 特征空间的维数 */
const TS = [[3, 1], [0, 3]];
function gm(t, k) {
  bgManga();
  head('gm', '— 8.3.1', '', 1);
  setP(1420, 560, 40, 10, 8);
  grid2(1);
  const ph2 = k >= Q(10), ph3 = k >= Q(18);
  if (!ph2) { line2(V5, C5[0], A(k, 0.5), { w: 6 }); line2(V2, C2[0], A(k, 0.5), { w: 6 }); }
  else if (!ph3) line2([1, 0], C.red, A(k, 11), { w: 7 });
  else { ctx.save(); clipOn(); ctx.globalAlpha = 0.18 * A(k, 19); ctx.fillStyle = C.red; ctx.fillRect(...P2.clip); ctx.restore(); }
  term('gm-t', '几何重数', 'geometric multiplicity', 150, 270, A(k, 1.5), 'l', 40);
  put('gm-d', '= 特征空间的维数', { x: 150, y: 360, size: 38, weight: 700, color: C.ink, a: A(k, 1.5) });
  put('gm-a', '$A$：两个特征空间都是直线 → 5 和 2 的几何重数都是 1', { x: 150, y: 450, size: 30, weight: 700, color: C.ink2, a: A(k, 4) * (ph2 ? 0.35 : 1) });
  put('gm-b', `$\\begin{bmatrix} 3 & 1 \\\\ 0 & 3 \\end{bmatrix}$：$\\lambda = 3$ 代数重数 2`, { x: 150, y: 570, size: 36, color: C.ink, a: A(k, 10) });
  put('gm-b2', `$A - 3I = \\begin{bmatrix} 0 & 1 \\\\ 0 & 0 \\end{bmatrix}$ → $x_2 = 0$，只有一条线 → 几何重数 1`, { x: 150, y: 680, size: 30, weight: 700, color: C.redD, a: A(k, 12) });
  put('gm-c', `$3I$：$A - 3I = 0$，整个平面 → 几何重数 2`, { x: 150, y: 790, size: 30, weight: 700, color: C.ink, a: A(k, 18) });
  put('gm-r', '几何重数 $\\ge 1$：特征值至少有一个非零特征向量', { x: 150, y: 880, size: 32, weight: 900, color: C.ink, a: A(k, 22) });
  say(k, [[0, '每个特征值都有一个特征空间'], [1.5, '特征空间的维数，叫这个特征值的几何重数'], [4, 'A 的两个特征空间都是直线，几何重数都是 1'],
    [10, '再看 3、1、0、3：特征多项式是 λ 减 3 的平方'], [11, '3 出现两次，代数重数 2'], [12, '可它减 3I 只给出 x₂ = 0'], [14, '特征空间是一条线：几何重数 1'],
    [18, '换成 3I：每个向量都乘 3'], [20, '特征空间是整个平面，几何重数 2'],
    [22, '几何重数至少是 1'], [23.5, '因为特征值一定有非零特征向量']]);
  frame();
}

/** 8.3.2 对角化：AP = PD */
const PM = [[2, -1], [1, 1]];
function dg(t, k) {
  bgManga(); BIG();
  head('dg', '— 8.3.2', '', 1);
  const X0 = 150, S = 42;
  put('dg-P', `$P = \\begin{bmatrix} ${col(C5[1], '2')} & ${col(C2[1], '-1')} \\\\ ${col(C5[1], '1')} & ${col(C2[1], '1')} \\end{bmatrix} = [\\,${col(C5[1], '\\mathbf{v}_1')}\\;\\; ${col(C2[1], '\\mathbf{v}_2')}\\,]$`, { x: X0, y: 290, size: S, color: C.ink, a: A(k, 0) });
  const v1 = col(C5[1], '\\mathbf{v}_1'), v2 = col(C2[1], '\\mathbf{v}_2');
  mvChain(k, 'dgc', [
    { T: 3, a: A(k, 3), y: 410, pre: 'AP = ', tok: { f: 'A', u: v1, g: 'A', w: v2 }, f: h => `[\\,${h.f}${h.u}\\;\\; ${h.g}${h.w}\\,]` },
    { T: 9, x: X0 + 70, y: 515, tok: { f: '5', u: v1, g: '2', w: v2 }, f: h => `[\\,${h.f}${h.u}\\;\\; ${h.g}${h.w}\\,]` },
    { T: 14.5, x: X0 + 70, y: 620, tok: { u: v1, w: v2, f: '5', o: '0', q: '0', g: '2', d: '= PD' }, f: h => `[\\,${h.u}\\;\\; ${h.w}\\,]\\begin{bmatrix} ${h.f} & ${h.o} \\\\ ${h.q} & ${h.g} \\end{bmatrix} ${h.d}` }], { x: X0, size: S });
  put('dg-l3', '$A = PDP^{-1}$', { x: X0 + 70, y: 725, size: S, color: C.ink, a: A(k, 19.5) });
  [['矩阵乘法：一列一列乘', 4], ['特征向量：$A\\mathbf{v} = \\lambda\\mathbf{v}$', 6.5], ['$PD$ 的第一列 $= 5\\mathbf{v}_1 + 0\\mathbf{v}_2$', 14.5], ['特征值不同 ⇒ $\\mathbf{v}_1, \\mathbf{v}_2$ 线性无关 ⇒ $P$ 可逆', 17]].forEach(([w, k0], i) => put('dg-w' + i, w, { x: 1060, y: 410 + i * 105, size: 30, weight: 700, color: C.ink2, a: A(k, k0) }));
  const b = boxOf('dg-l3'); if (b) hl(b.x0 - 8, 725 - 34, b.x1 + 8, 725 + 34, C.gold, RV(k, 20, 0.5), 0.45);
  term('dg-t', '可对角化', 'diagonalizable', X0, 850, A(k, 22), 'l', 40);
  put('dg-n', '$D$ 是对角矩阵：$P^{-1}$ 换到特征向量格子，$D$ 拉伸，$P$ 换回来', { x: (boxOf('dg-te')?.x1 ?? 520) + 30, y: 850, size: 32, weight: 700, color: C.ink, a: A(k, 24) });
  say(k, [[0, '把两个特征向量并排，当成矩阵 P 的两列'], [3, 'A 乘 P，就是 A 分别乘每一列'], [5.6, '每一列都是特征向量，乘完只是变成 5 倍、2 倍'],
    [11.1, '这正好是 P 乘一个对角矩阵 D：对角线上就是特征值'], [17, '特征值不同，v₁、v₂ 线性无关'], [19, '所以 P 可逆，两边右乘 P 逆'],
    [22, '能写成这样，就说 A 可对角化'], [24, '从右往左读：先换到特征向量格子，再拉伸，再换回来']]);
  frame();
}
/** 8.3.3 Aᵏ = PDᵏP⁻¹ */
function pw(t, k) {
  bgManga(); BIG();
  head('pw', '— 8.3.3', '', 1);
  const X0 = 150, S = 42;
  put('pw-0', `$A^2 = PD\\,${hc('c1', 'P^{-1}P')}\\,DP^{-1}$`, { x: X0, y: 290, size: S, color: C.ink, a: A(k, 0) });
  const c = slots('pw-0', 'c1')[0], cr = RV(k, 2, 0.5);
  if (c && cr > 0) { hl(c.x - c.w / 2 - 6, c.y - 30, c.x + c.w / 2 + 6, c.y + 30, C.gold, cr, 0.45); }
  put('pw-0b', '$= PD^2P^{-1}$', { x: 640, y: 290, size: S, color: C.ink, a: A(k, 3.5) });
  put('pw-0c', '$P^{-1}P = I$ 消掉', { x: 980, y: 290, size: 30, weight: 700, color: C.goldD, a: A(k, 2) });
  put('pw-1', '$A^k = PD^kP^{-1}$，$\\;D^k = \\begin{bmatrix} 5^k & 0 \\\\ 0 & 2^k \\end{bmatrix}$', { x: X0, y: 410, size: S, color: C.ink, a: A(k, 6) });
  put('pw-1w', '每多乘一个 $A$，中间又消掉一对', { x: 1100, y: 410, size: 30, weight: 700, color: C.ink2, a: A(k, 7) });
  put('pw-2', `$A^k = \\begin{bmatrix} 2 & -1 \\\\ 1 & 1 \\end{bmatrix}\\begin{bmatrix} 5^k & 0 \\\\ 0 & 2^k \\end{bmatrix}\\tfrac{1}{3}\\begin{bmatrix} 1 & 1 \\\\ -1 & 2 \\end{bmatrix} = \\tfrac{1}{3}\\begin{bmatrix} 2\\cdot 5^k + 2^k & 2\\cdot 5^k - 2\\cdot 2^k \\\\ 5^k - 2^k & 5^k + 2\\cdot 2^k \\end{bmatrix}$`, { x: X0, y: 560, size: 38, color: C.ink, a: A(k, 10) });
  put('pw-4', `$k = 100$：直接把 100 代进去`, { x: X0, y: 740, size: 36, weight: 900, color: C.orangeD, a: A(k, 14) });
  say(k, [[0, 'A 平方：两个 PDP 逆接在一起'], [2, '中间 P 逆乘 P 是单位矩阵，消掉'], [3.5, '只剩 D 平方夹在中间'],
    [6, 'k 次方也一样，中间一对对消掉'], [7.5, '对角矩阵的 k 次方：对角线各自 k 次方'],
    [10, 'P 逆用二阶逆矩阵公式'], [11.5, '乘出来，每格都是 5ᵏ 和 2ᵏ 的组合'],
    [14, '100 次方？把 100 代进去就行']]);
  frame();
}
/** 8.3.4 判定定理 */
function thm(t, k) {
  bgManga(); BIG();
  head('th', '— 8.3.4', '', 1);
  const X0 = 150;
  put('th-0', `$n\\times n$ 的 $A$ 可对角化 ⟺ $A$ 有 $n$ 个${TM('线性无关的特征向量')}`, { x: X0, y: 290, size: 42, weight: 900, color: C.ink, a: A(k, 0) });
  const L = [
    ['⟸：刚才的做法，把它们排成 $P$，$AP = PD$，$P$ 可逆', 3],
    ['⟹：$A = PDP^{-1}$ ⇒ $AP = PD$ ⇒ 第 $i$ 列：$A\\mathbf{p}_i = d_i\\,\\mathbf{p}_i$', 7],
    ['$P$ 可逆 ⇒ 各列非零、线性无关 ⇒ $n$ 个线性无关的特征向量', 11],
    ['推论：$n$ 个不同的特征值 ⇒ 特征向量线性无关 ⇒ 可对角化', 15],
  ];
  L.forEach(([h, k0], i) => put('th-l' + i, h, { x: X0, y: 410 + i * 95, size: 34, weight: 700, color: i >= 3 ? C.ink2 : C.ink, a: A(k, k0) }));
  put('th-A', '$A$：特征值 5 ≠ 2 ⇒ 可对角化 ✓', { x: 1150, y: 695, size: 32, weight: 900, color: C.greenD, a: A(k, 16) });
  say(k, [[0, '什么时候能对角化？n 乘 n 的矩阵，要有 n 个线性无关的特征向量'], [3, '有的话，刚才已经造出来了'],
    [7, '反过来：能对角化，就有 AP = PD，按列看，P 的每一列都是特征向量'], [11, 'P 可逆，所以这些列非零、线性无关'],
    [15, '特别地，n 个不同的特征值，一定可以对角化。A 就是这样']]);
  frame();
}
/** 8.3.5 不可对角化：[3 1; 0 3] */
function nd(t, k) {
  bgManga();
  head('nd', '— 8.3.5', '', 1);
  setP(1420, 560, 40, 10, 8);
  const u = ease.inOutCubic(seg(k, Q(3), Q(3) + 2.4)), M = lerpM2(I2, [[1, 1 / 3], [0, 1]], u);   // 只画“剪切”部分（3 倍的拉伸不画，免得跑出画面）
  grid2(1, null, { lineA: 0.12 });
  grid2(1, M, { labels: false, key: 'g2b', lineA: 0.3 });
  line2([1, 0], C.red, A(k, 6), { w: 6 });
  [[0, 1], [1, 1], [-1, 1.5]].forEach((v, i) => { vec2(mv2(M, [v[0] * 2.5, v[1] * 2.5]), C.cyan, A(k, 1), { w: 7 }); });
  vec2(mv2(M, [3, 0]), C.red, A(k, 1), { w: 9 });
  cue('nd-sh', 'whoosh', k >= Q(3) && k < Q(3) + 0.3);
  put('nd-M', `$\\begin{bmatrix} 3 & 1 \\\\ 0 & 3 \\end{bmatrix}$`, { x: 150, y: 300, size: 46, color: C.ink });
  put('nd-1', '只有一个特征值 3，特征空间是一条线', { x: 150, y: 450, size: 34, weight: 700, color: C.ink, a: A(k, 6) });
  put('nd-2', '找不到 2 个线性无关的特征向量', { x: 150, y: 540, size: 34, weight: 700, color: C.ink, a: A(k, 9) });
  put('nd-3', '⇒ 不可对角化', { x: 150, y: 640, size: 44, weight: 900, color: C.redD, a: A(k, 12) });
  put('nd-4', '几何重数 1 < 代数重数 2', { x: 150, y: 740, size: 32, weight: 700, color: C.ink2, a: A(k, 14) });
  cue('nd-x', 'buzz', k >= Q(12) && k < Q(12) + 0.3);
  say(k, [[0, '看一个反例：3、1、0、3'], [3, '它放大 3 倍，还把平面斜推一把'], [4.5, '为了画得下，这里只画推的那一下'],
    [6, '只有横着的方向不拐弯：唯一的特征值 3，特征空间只有一条线'], [9, '凑不齐两个线性无关的特征向量'], [12, '所以它不能对角化'], [14, '原因就是几何重数比代数重数少']]);
  frame();
}
/** 8.3.6 线性变换的 B-矩阵 */
function lt(t, k) {
  bgManga();
  head('lt', '— 8.3.6', '', 1);
  setP(1400, 600, 34, 13, 9);
  grid2(1, null, { R: 13, ry: 9, lineA: 0.12 });
  const u = ease.inOutCubic(seg(k, Q(9), Q(9) + 2.4)), M = lerpM2(I2, AM, u);
  eigGrid(1, null);
  const x = [V5[0] + V2[0], V5[1] + V2[1]], Tx = mv2(M, x);
  vec2(Tx, C.gold, A(k, 6), { w: 8 });
  if (u > 0) { vec2(mv2(M, V5), C5[0], 0.9, { w: 6, }); vec2(mv2(M, V2), C2[0], 0.9, { w: 6 }); }
  { const p = p2(Tx); tag2('lt-x', u >= 1 ? '$B$ 坐标 $(5, 2)$' : '$B$ 坐标 $(1, 1)$', p[0] + 20, p[1] - 30, C.goldD, A(k, 6), { size: 28, anchor: 'l' }); }
  put('lt-T', `$T(\\mathbf{x}) = A\\mathbf{x}$，基 $\\mathcal{B} = \\{${col(C5[1], '\\mathbf{v}_1')}, ${col(C2[1], '\\mathbf{v}_2')}\\}$`, { x: 150, y: 290, size: 40, color: C.ink });
  put('lt-1', `$T(${col(C5[1], '\\mathbf{v}_1')}) = 5${col(C5[1], '\\mathbf{v}_1')}$ → 坐标 $(5, 0)$`, { x: 150, y: 400, size: 36, color: C.ink, a: A(k, 2) });
  put('lt-2', `$T(${col(C2[1], '\\mathbf{v}_2')}) = 2${col(C2[1], '\\mathbf{v}_2')}$ → 坐标 $(0, 2)$`, { x: 150, y: 490, size: 36, color: C.ink, a: A(k, 4) });
  put('lt-3', `$[T]_{\\mathcal{B}} = \\begin{bmatrix} 5 & 0 \\\\ 0 & 2 \\end{bmatrix} = D$`, { x: 150, y: 620, size: 42, color: C.ink, a: A(k, 12) });
  term('lt-t', 'B-矩阵', 'B-matrix', 620, 620, A(k, 12), 'l', 36);
  put('lt-4', '$[T]_{\\mathcal{B}} = P^{-1}AP$：$P$ 把 $\\mathcal{B}$ 坐标换成普通坐标，$A$ 变，$P^{-1}$ 换回', { x: 150, y: 760, size: 29, weight: 700, color: C.ink2, a: A(k, 15) });
  put('lt-5', '用特征向量当基，变换的矩阵就是对角的', { x: 150, y: 850, size: 34, weight: 900, color: C.ink, a: A(k, 18) });
  say(k, [[0, '换成线性变换的语言：T 就是乘 A，选 v₁、v₂ 当基'], [2, 'T 把 v₁ 变成 5v₁，在这组基下坐标是 5、0'], [4, 'v₂ 变成 2v₂，坐标是 0、2'],
    [6, '拿一个 B 坐标是 1、1 的向量'], [9, '变一下：它在特征向量格子里，坐标变成 5、2'], [12, '所以 T 在这组基下的矩阵，叫 B-矩阵，正好是 D'],
    [15, 'P 把 B 坐标换成普通坐标'], [16.5, 'A 变换，P 逆再换回 B 坐标'], [18, '用特征向量当基，变换的矩阵就是对角的：这就是对角化的意思']]);
  frame();
}
/** 8.3.7 可同时对角化 */
function sd(t, k) {
  bgManga(); BIG();
  head('sd', '— 8.3.7', '', 1);
  const X0 = 150;
  put('sd-0', `$C = A - 2I = \\begin{bmatrix} 2 & 2 \\\\ 1 & 1 \\end{bmatrix}$：$\\;C${col(C5[1], '\\mathbf{v}_1')} = 3${col(C5[1], '\\mathbf{v}_1')},\\;\\; C${col(C2[1], '\\mathbf{v}_2')} = 0\\,${col(C2[1], '\\mathbf{v}_2')}$`, { x: X0, y: 290, size: 38, color: C.ink, a: A(k, 0) });
  put('sd-1', `$A = P\\begin{bmatrix} 5 & 0 \\\\ 0 & 2 \\end{bmatrix}P^{-1},\\quad C = P\\begin{bmatrix} 3 & 0 \\\\ 0 & 0 \\end{bmatrix}P^{-1}$：同一个 $P$`, { x: X0, y: 420, size: 38, color: C.ink, a: A(k, 3) });
  term('sd-t', '可同时对角化', 'simultaneously diagonalizable', X0, 540, A(k, 6), 'l', 38);
  const L = [
    ['⟹ $AC = PD_1P^{-1}PD_2P^{-1} = PD_1D_2P^{-1} = PD_2D_1P^{-1} = CA$（对角矩阵相乘可交换）', 9],
    ['⟸（$A$ 的特征值互不相同时）：$A(C\\mathbf{v}) = C(A\\mathbf{v}) = \\lambda\\,C\\mathbf{v}$', 13],
    ['$C\\mathbf{v}$ 落在 $\\lambda$ 的特征空间（一条线）⇒ $C\\mathbf{v} = \\mu\\mathbf{v}$ ⇒ $\\mathbf{v}$ 也是 $C$ 的特征向量', 16.5],
  ];
  L.forEach(([h, k0], i) => put('sd-l' + i, h, { x: X0, y: 660 + i * 85, size: 30, weight: 700, color: C.ink, a: A(k, k0) }));
  put('sd-r', '（$A$ 特征值互不相同）可同时对角化 ⟺ $AC = CA$', { x: (boxOf('sd-te')?.x1 ?? 800) + 30, y: 540, size: 32, weight: 900, color: C.orangeD, a: A(k, 7.5) });
  say(k, [[0, '最后一个问题：C = A − 2I，它的特征向量还是 v₁、v₂'], [3, '所以 A 和 C 能用同一个 P 对角化'], [6, '这叫可同时对角化'],
    [7.5, '判断方法：两个可对角化的矩阵，能同时对角化，当且仅当 AC = CA'], [9, '一个方向：中间消掉，对角矩阵乘法可以交换'],
    [13, '另一个方向，先看 A 的特征值互不相同：A 乘 Cv 等于 λ 倍的 Cv'], [16.5, '所以 Cv 也在这条特征线上'], [18, 'Cv 是 v 的倍数：v 也是 C 的特征向量']]);
  frame();
}

const EP_SCENES = { hook, title, gm, dg, pw, thm, nd, lt, sd };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>gm']);
const EP_NOPANEL = new Set(['hook', 'title', 'gm', 'nd', 'lt']);
const EP_KPOF = { gm: 1, dg: 2, pw: 3, thm: 4, nd: 5, lt: 6, sd: 7 };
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
