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
  if (o.from && o.keep !== false) T.forEach(t => { t.el.style.color = o.from; });   // 2026-12-23：代入后保持源头的颜色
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
/** 字幕每行不超过 20 个字：长句在标点处断开，后半句紧跟着出（beatmap 会给每段留够时间） */
function splitSub(txt, M = 20) {
  const n = s => s.replace(/\s/g, '').length;
  if (n(txt) <= M) return [txt];
  const parts = txt.split(/(?<=[，：；？！])/); const out = []; let cur = '';
  for (const p of parts) { if (cur && n(cur + p) > M) { out.push(cur); cur = p; } else cur += p; }
  if (cur) out.push(cur);
  const res = [];
  for (let c of out) {
    while (n(c) > M) {   // 没有标点可断：在中间附近的空格断，实在没有就硬断
      const mid = Math.floor(c.length / 2); let at = -1;
      for (let d = 0; d < mid; d++) { if (c[mid + d] === ' ') { at = mid + d; break; } if (c[mid - d] === ' ') { at = mid - d; break; } }
      if (at < 0) at = Math.min(c.length - 1, M);
      res.push(c.slice(0, at)); c = c.slice(at);
    }
    res.push(c);
  }
  return res.map(c => c.trim().replace(/[，；、]$/, '')).filter(Boolean);
}
function splitLines(lines) {
  const out = [];
  lines.forEach(([k0, txt], i) => {
    const ch = splitSub(txt), kn = i + 1 < lines.length ? lines[i + 1][0] : k0 + 2;
    const st = Math.min(0.15, (kn - k0) / (ch.length + 1));
    ch.forEach((c, j) => out.push([+(k0 + j * st).toFixed(3), c]));
  });
  return out;
}
function say(k, lines, raw = false) {
  if (!raw) lines = splitLines(lines);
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
// 9.1 内积、长度与正交 —— 一个例子贯穿到底：u = [3,4]，v = [4,2]，u − v = [−1,2]（正好和 v 垂直）
const EPNO = '9.1';
const KPN = { 1: ['内积', 'Inner Product'], 2: ['长度与单位向量', 'Length & Unit Vectors'], 3: ['距离', 'Distance'], 4: ['夹角公式', 'Angle Formula'],
  5: ['正交与勾股定理', 'Orthogonality & Pythagorean Theorem'], 6: ['柯西-施瓦茨不等式', 'Cauchy–Schwarz Inequality'], 7: ['三角不等式', 'Triangle Inequality'],
  8: ['正交补', 'Orthogonal Complement'], 9: ['行空间与零空间互为正交补', '$(\\mathrm{Row}\\,A)^{\\perp}=\\mathrm{Nul}\\,A$'] };
const R = String.raw;
const U = [3, 4], V = [4, 2], D = [-1, 2], SUMV = [7, 6];
const NR = s => R`\lVert ${s}\rVert`;
// ── 平面：所有镜头共用同一张坐标纸（位置不动，换幕时只有左边的式子飞走）
const OX0 = 1165, OY0 = 838, SC = 92;
let PO = [OX0, OY0];
const P2 = (x, y) => [PO[0] + x * SC, PO[1] - y * SC];
const XR = [-2.6, 7.3], YR = [-1.05, 6.9];
function plane2(a) {
  if (a <= 0.001) return;
  const [x0, y0] = P2(XR[0], YR[1]), [x1, y1] = P2(XR[1], YR[0]);
  ctx.save(); ctx.globalAlpha = a * 0.24; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4; ctx.beginPath();
  for (let i = Math.ceil(XR[0]); i <= XR[1]; i++) { const p = P2(i, 0); ctx.moveTo(p[0], y0); ctx.lineTo(p[0], y1); }
  for (let j = Math.ceil(YR[0]); j <= YR[1]; j++) { const p = P2(0, j); ctx.moveTo(x0, p[1]); ctx.lineTo(x1, p[1]); }
  ctx.stroke(); ctx.restore();
  inkLine(P2(XR[0], 0), P2(XR[1] + 0.2, 0), 4.5, C.ink, a * 0.85); inkLine(P2(0, YR[0]), P2(0, YR[1] + 0.2), 4.5, C.ink, a * 0.85);
  const ex = P2(XR[1] + 0.55, 0), ey = P2(0, YR[1] + 0.5);
  put('px1', '$x_1$', { x: ex[0], y: ex[1], size: 34, color: C.ink, a, anchor: 'c', extra: LB });
  put('px2', '$x_2$', { x: ey[0], y: ey[1], size: 34, color: C.ink, a, anchor: 'c', extra: LB });
  for (let i = 1; i <= 7; i++) { const p = P2(i, 0); put('ptx' + i, String(i), { x: p[0], y: p[1] + 22, size: 20, weight: 700, color: C.ink2, a: a * 0.75, anchor: 'c' }); }
  for (let j = 1; j <= 6; j++) { const p = P2(0, j); put('pty' + j, String(j), { x: p[0] - 14, y: p[1], size: 20, weight: 700, color: C.ink2, a: a * 0.75, anchor: 'r' }); }
}
function vArrow(from, to, fill, a = 1, prog = 1, w = 7) {
  if (a <= 0.001 || prog <= 0.001) return;
  const p = P2(...from), q0 = P2(...to), q = [lerp(p[0], q0[0], prog), lerp(p[1], q0[1], prog)];
  arrow(p, q, fill, w, a);
}
/** 不透明小牌子（向量的名字和数） */
const PLA = new Map();   // 牌子出现时踩拍带一声“啵”（只在淡入时响，换幕飞行时不响）
function plate(key, html, x, y, col, a, size = 32, anchor = 'c', layer) {
  { const pk = CURSHOT + key, pa = PLA.get(pk) ?? 0; if (a > pa + 1e-4 && a > 0.02 && a < 0.7 && GA > 0.99) cue(key + '~in', 'pop'); PLA.set(pk, a); }
  if (a <= 0.001) { hide(key); return null; }
  const n = put(key, html, { x, y, size, color: col, a, anchor, weight: 700, layer }); if (!n) return null;
  const [w, h] = sizeOf(n), x0 = anchor === 'c' ? x - w / 2 : anchor === 'r' ? x - w : x;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.line; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.roundRect(x0 - 12, y - h / 2 - 6, w + 24, h + 12, 10); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x0 - 12, y: y - h / 2 - 6, w: w + 24, h: h + 12, inset: 3, outset: 2 });
  return n;
}
const vtex = (n, a, b, cl) => R`${n}=\begin{bmatrix}${cl ? hc(cl + '1', a) : a}\\${cl ? hc(cl + '2', b) : b}\end{bmatrix}`;
function labU(a) { const p = P2(1.75, 5.2); plate('lu', '$' + vtex('u', 3, 4, 'u') + '$', p[0], p[1], C.goldD, a); }
function labV(a) { const p = P2(5.75, 1.25); plate('lv', '$' + vtex('v', 4, 2, 'v') + '$', p[0], p[1], C.cyanD, a); }
function labD(a, at = [5.35, 3.9]) { const p = P2(...at); plate('ld', '$' + vtex('u-v', -1, 2, 'd') + '$', p[0], p[1], C.violetD, a); }
const sp = (key, cls) => { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; };
function dot2(x, y, fill, a = 1, r = 8) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 6.283); ctx.fill(); ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill(); ctx.restore(); }
/** 直角记号：at 处，沿 d1、d2 两个方向（数学坐标里的单位向量） */
function rightMark(at, d1, d2, a = 1, s = 0.32) {
  if (a <= 0.001) return;
  const n1 = Math.hypot(...d1), n2 = Math.hypot(...d2), e1 = d1.map(v => v / n1 * s), e2 = d2.map(v => v / n2 * s);
  const p = P2(at[0] + e1[0], at[1] + e1[1]), q = P2(at[0] + e1[0] + e2[0], at[1] + e1[1] + e2[1]), r = P2(at[0] + e2[0], at[1] + e2[1]);
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink2; ctx.lineWidth = 4; ctx.lineJoin = 'miter'; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); ctx.restore();
}
/** 夹角弧：在 at 处从数学角 a0 到 a1 */
function angArc(at, a0, a1, rpx, col, a = 1, prog = 1) {
  if (a <= 0.001 || prog <= 0) return;
  const p = P2(...at);
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(p[0], p[1], rpx, -a0, -(a0 + (a1 - a0) * prog), true); ctx.stroke(); ctx.restore();
}
function dashLine(p, q, col, a = 1, w = 3) { dashed(P2(...p), P2(...q), col, w, a); }
/** 通过原点、方向 dir 的整条直线（在坐标纸范围里），画到 prog */
function fullLine(dir, col, a = 1, w = 5, c0 = -3, c1 = 3) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round';
  const [x0, y0] = P2(XR[0], YR[1]), [x1, y1] = P2(XR[1], YR[0]);
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  const p = P2(dir[0] * c0, dir[1] * c0), q = P2(dir[0] * c1, dir[1] * c1);
  ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore();
}

// ── 左边的式子：整组跟着换幕飞（平面不动）
let LXO = 0, GA = 1, KPDY = 0;
function grp(t, s, kp) {
  const i = SHOTS.indexOf(s), nx = SHOTS[i + 1], pv = SHOTS[i - 1];
  const fin = pv && CONT.has(s.id) ? 1 - ease.outCubic(seg(t, s.t0, s.t0 + TX)) : 0;
  const fout = nx && CONT.has(nx.id) ? ease.inCubic(seg(t, s.t1 - TX, s.t1)) : 0;
  LXO = -1500 * (fin + fout); GA = 1 - Math.max(fin, fout);
  KPDY = (pv && CONT.has(s.id) && KPOF[pv.id] !== kp ? -170 * fin : 0) + (nx && CONT.has(nx.id) && KPOF[nx.id] !== kp ? -170 * fout : 0);
}
const L = (key, html, o) => put(key, html, { size: 44, color: C.ink, ...o, x: o.x + LXO });
function Lc(fn) { ctx.save(); ctx.translate(LXO, 0); fn(); ctx.restore(); }
function head2(no) {
  put('kph', `<span style="color:${C.orangeD}">${EPNO}.${no}</span>&nbsp;&nbsp;${KPN[no][0]}&nbsp;&nbsp;<span style="color:${C.ink2};font-weight:700;font-size:0.72em">${KPN[no][1]}</span>`, { x: 40, y: 48 + KPDY, size: 40, weight: 900, color: C.ink, layer: 2 });
}
function pre(t, s, kp) { bgManga(); grp(t, s, kp); head2(kp); PO = [OX0, OY0]; plane2(1); }
/** 飞行时整行（括号、等号）一起淡入 */
const FI = (k, k0, d = 1.7) => ease.inOutCubic(seg(k, Q(k0) - d, Q(k0)));
/** 公式里某一格的透明度（每帧都设） */
function slotA(key, cls, a) { slots(key, cls).forEach(t => { t.el.style.opacity = a; t.el.style.visibility = a > 0.001 ? 'visible' : 'hidden'; }); }
/** 术语标签：默认放在同一行公式的右边（量公式实际宽度）；after = 公式的 key */
function lterm(key, zh, en, x, y, a, after) {
  if (after) { const b = boxOf(after); if (b) x = b.x1 + 40 - LXO; }
  term(key, zh, en, x + LXO, y, a);
}
/** 圈出某一格（量实际位置） */
function slotHL(key, cls, col, a, pad = 8) { const s = slots(key, cls)[0]; if (!s || a <= 0.001) return; hl(s.x - s.w / 2 - pad, s.y - s.h / 2 - pad / 2, s.x + s.w / 2 + pad, s.y + s.h / 2 + pad / 2, col, 1, a); }
const X0 = 120;
function rowHL(key, c1, c2, a) { const p = slots(key, c1)[0], q = slots(key, c2)[0]; if (!p || !q || a <= 0.001) return; hl(p.x - p.w / 2 - 12, p.y - 30, q.x + q.w / 2 + 12, p.y + 30, C.cyan, 1, a); }

// ════════════════════════════════════════════════════════════════
// 镜头
/** Hook：一根箭头，另一根转过来，看起来正好垂直 —— 只看数字怎么判断？ */
function hook(t, k) {
  bgManga();
  const MV = 9.5, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  PO = [lerp(960 - 1.4 * SC, OX0, mv), lerp(560 + 2.1 * SC, OY0, mv)];
  plane2(ease.outCubic(seg(k, 0, 0.4)));
  const pv = RV(k, 1.5, 1.2);
  vArrow([0, 0], V, C.cyan, 1, pv);
  cue('hk-v', 'whoosh', pv > 0 && k < Q(1.5) + 0.3);
  const pw = RV(k, 3.4, 1.0), rot = ease.inOutCubic(seg(k, Q(5.6) - 1.6, Q(5.6)));
  const th = Math.atan2(2, 4) + lerp(0.62, Math.PI / 2, rot), Ld = Math.hypot(1, 2), W2 = [Ld * Math.cos(th), Ld * Math.sin(th)];
  vArrow([0, 0], W2, C.violet, 1, pw);
  cue('hk-w', 'whoosh', pw > 0 && k < Q(3.4) + 0.3);
  const ra = POP(k, 5.6);
  rightMark([0, 0], V, D, Math.min(1, ra));
  cue('hk-r', 'ding', ra > 0 && k < Q(5.6) + 0.3);
  const la = A(k, 7.2);
  { const p = P2(5.6, 1.2); plate('hk-lv', '$' + vtex('', 4, 2).replace('=', '') + '$', p[0], p[1], C.cyanD, la); }
  { const p = P2(-1.6, 3.4); plate('hk-lw', '$' + vtex('', -1, 2).replace('=', '') + '$', p[0], p[1], C.violetD, la); }
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 330 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '这两根箭头，看起来垂直', { x: 168, y: 330, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `只看数字，怎么<span class="hk-key" style="color:${C.orangeD}">判断</span>？`, { x: 168, y: 426, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '一根箭头：4、2'], [3.4, '再来一根，转到看起来垂直'], [7.2, '它的数字是负 1、2'], [MV, '只看数字，怎么判断垂直？']]);
  frame();
}

function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '9.1 内积、长度与正交', en = 'Inner Product, Length & Orthogonality';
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
  say(k, [[0, '9.1，内积、长度与正交']]);
  frame(TRANS.f);
}

/** 两根主角箭头 u、v（9.1.1 起一直在） */
/** 向量端点用垂直于坐标轴的虚线连到轴上的刻度 */
function tipDash(P, col, a) { if (a <= 0.001) return; dashLine([P[0], 0], P, col, a * 0.55, 2); dashLine([0, P[1]], P, col, a * 0.55, 2); }
function baseUV(k, a = 1, opt = {}) {
  tipDash(U, C.goldD, a * (opt.drawU != null ? A(k, opt.drawU + 1) : 1));
  if (!opt.noV) tipDash(V, C.cyanD, a * (opt.va ?? 1) * (opt.drawV != null ? A(k, opt.drawV + 1) : 1));
  const pu = opt.drawU != null ? RV(k, opt.drawU, 1.2) : 1, pv = opt.drawV != null ? RV(k, opt.drawV, 1.2) : 1;
  vArrow([0, 0], U, C.gold, a, pu); vArrow([0, 0], V, C.cyan, a * (opt.va ?? 1), pv);
  if (opt.drawU != null) cue('bu', 'whoosh', pu > 0 && pu < 1);
  if (opt.drawV != null) cue('bv', 'whoosh', pv > 0 && pv < 1);
  labU(a * (opt.drawU != null ? A(k, opt.drawU + 1) : 1));
  if (!opt.noV) labV(a * (opt.va ?? 1) * (opt.drawV != null ? A(k, opt.drawV + 1) : 1));
}

/** 9.1.1 内积：从勾股定理说起，对应分量相乘再相加 */
function dot(t, k, s) {
  pre(t, s, 1);
  baseUV(k, 1, { drawU: 0.6, drawV: 2.2 });
  // 勾股：u 下面的直角三角形
  const ga = A(k, 5) * GA;
  if (ga > 0) {
    dashLine([0, 0], [3, 0], C.goldD, ga, 4); dashLine([3, 0], [3, 4], C.goldD, ga, 4);
    rightMark([3, 0], [-1, 0], [0, 1], ga * 0.8, 0.28);
    const p = P2(1.5, -0.42), q = P2(3.42, 2.9);
    plate('lg3', '$' + hc('g', '3') + '$', p[0], p[1], C.goldD, ga, 30); plate('lg4', '$' + hc('g', '4') + '$', q[0], q[1], C.goldD, ga, 30);
  }
  const Y1 = 330, Y2 = 470, Y3 = 610, Y4 = 740;
  const K1 = 8;
  L('d-l1', `斜边$^2 = ${hc('a', '3')}\\cdot ${hc('b', '3')} + ${hc('c', '4')}\\cdot ${hc('d', '4')} = ${hc('r', '25')}$`, { x: X0, y: Y1, a: FI(k, K1) });
  land(k, 'd-l1', 'a', sp('lg3', 'g'), '3', K1, { size: 30, from: C.goldD }); land(k, 'd-l1', 'b', sp('lu', 'u1'), '3', K1, { size: 32, from: C.goldD, silent: true });
  land(k, 'd-l1', 'c', sp('lg4', 'g'), '4', K1 + 2.4, { size: 30, from: C.goldD }); land(k, 'd-l1', 'd', sp('lu', 'u2'), '4', K1 + 2.4, { size: 32, from: C.goldD, silent: true });
  slotA('d-l1', 'r', POP(k, K1 + 4.4)); cue('d-25', 'pop', k >= Q(K1 + 4.4) && k < Q(K1 + 4.4) + 0.3);
  const K2 = 16;
  L('d-l2', R`$u\cdot v = ${hc('a', '3')}\cdot ${hc('b', '4')} + ${hc('c', '4')}\cdot ${hc('d', '2')} = ${hc('r', '20')}$`, { x: X0, y: Y2, a: FI(k, K2), color: C.ink });
  land(k, 'd-l2', 'a', sp('lu', 'u1'), '3', K2, { size: 32, from: C.goldD }); land(k, 'd-l2', 'c', sp('lu', 'u2'), '4', K2, { size: 32, from: C.goldD, silent: true });
  land(k, 'd-l2', 'b', sp('lv', 'v1'), '4', K2 + 2.4, { size: 32, from: C.cyanD }); land(k, 'd-l2', 'd', sp('lv', 'v2'), '2', K2 + 2.4, { size: 32, from: C.cyanD, silent: true });
  slotA('d-l2', 'r', POP(k, K2 + 4.4)); cue('d-20', 'pop', k >= Q(K2 + 4.4) && k < Q(K2 + 4.4) + 0.3);
  lterm('d-t', '内积', 'inner product', 560, Y2, A(k, K2 + 6), 'd-l2');
  L('d-l3', R`$u\cdot v = u_1v_1 + u_2v_2 + \cdots + u_nv_n$`, { x: X0, y: Y3, a: A(k, 25) });
  L('d-l4', R`$= u^{\mathsf T}v = \begin{bmatrix}${hc('a', '3')} & ${hc('b', '4')}\end{bmatrix}\begin{bmatrix}${hc('c', '4')}\\${hc('d', '2')}\end{bmatrix} = 20$`, { x: X0 + 160, y: Y4, a: FI(k, 28.5) });
  land(k, 'd-l4', 'a', sp('lu', 'u1'), '3', 28.5, { size: 32, from: C.goldD }); land(k, 'd-l4', 'b', sp('lu', 'u2'), '4', 28.5, { size: 32, from: C.goldD, silent: true });
  land(k, 'd-l4', 'c', sp('lv', 'v1'), '4', 31, { size: 32, from: C.cyanD }); land(k, 'd-l4', 'd', sp('lv', 'v2'), '2', 31, { size: 32, from: C.cyanD, silent: true });
  say(k, [[0, '这一集只有一个目标：只用数字，算出长度和角度'], [0.6, '主角是两根箭头：u 是 3、4'], [2.2, 'v 是 4、2'],
    [5, '先看 u：往右 3、往上 4，下面藏着一个直角三角形'], [K1 - 1.7, '勾股定理：斜边的平方是 3 乘 3 加 4 乘 4，等于 25'],
    [K1 + 4.4, '说白了，就是 u 的分量自己乘自己，再加起来'],
    [K2 - 1.7, '换成两根不同的箭头：对应的分量相乘，再相加'], [K2 + 4.4, '3 乘 4 加 4 乘 2，得 20'], [K2 + 6, '这个数就叫内积，也叫点积，写成中间一个点'],
    [25, '几维都一样：一对一对乘起来，全部加在一起'], [27, '把 u 横过来写成一行，叫 u 转置'], [31, '一行乘一列，正好就是这个式子']]);
  frame();
}

/** 9.1.1 内积的三条性质，每条都从“对应相乘再相加”推出来 */
function dotp(t, k, s) {
  pre(t, s, 1);
  baseUV(k, 1);
  const Y1 = 300, Y1b = 390, Y2 = 520, Y2b = 610, Y3 = 740, Y3b = 830;
  // ① 交换
  L('p-1', R`$u\cdot v = v\cdot u$`, { x: X0, y: Y1, a: A(k, 0.5) });
  const sw = ease.inOutCubic(seg(k, Q(3.5), Q(3.5) + 1.6));
  cue('p-sw', 'whoosh', k >= Q(3.5) && k < Q(3.5) + 0.3);
  const e1 = A(k, 2);
  if (e1 > 0) {
    // 3·4 + 4·2 → 4·3 + 2·4：每一项的两个数沿弧线换位置
    const bx = X0 + 40 + LXO, y = Y1b, gap = 62;
    const pos = [bx, bx + gap * 2, bx + gap * 4, bx + gap * 6];
    const pairs = [['3', '4'], ['4', '2']];
    pairs.forEach(([a, b], i) => {
      const xa = pos[i * 2], xb = pos[i * 2 + 1];
      const ax = lerp(xa, xb, sw), bx2 = lerp(xb, xa, sw), arc = 40 * Math.sin(Math.PI * sw);
      put('p-a' + i, '$' + a + '$', { x: ax, y: y - arc, size: 44, color: C.goldD, a: e1, anchor: 'c' });
      put('p-b' + i, '$' + b + '$', { x: bx2, y: y + arc, size: 44, color: C.cyanD, a: e1, anchor: 'c' });
      put('p-m' + i, R`$\cdot$`, { x: (xa + xb) / 2, y, size: 44, color: C.ink, a: e1, anchor: 'c' });
    });
    put('p-pl', '$+$', { x: (pos[1] + pos[2]) / 2, y, size: 44, color: C.ink, a: e1, anchor: 'c' });
    put('p-eq', `$= ${hc('r', '20')}$`, { x: pos[3] + 40, y, size: 44, color: C.ink, a: e1 });
  }
  // ② 拆开
  L('p-2', R`$(2u)\cdot v = 2\,(u\cdot v)$`, { x: X0, y: Y2, a: A(k, 8) });
  L('p-2b', R`$(2\cdot ${P_('3')})\cdot ${V_('4')} + (2\cdot ${P_('4')})\cdot ${V_('2')} = 2\,(${P_('3')}\cdot ${V_('4')} + ${P_('4')}\cdot ${V_('2')})$`, { x: X0 + 40, y: Y2b, size: 38, color: C.ink, a: A(k, 10.5) });
  // ③ 自己点自己
  L('p-3', R`$u\cdot u = ${P_('3')}\cdot ${P_('3')} + ${P_('4')}\cdot ${P_('4')} \ \ge\ 0$`, { x: X0, y: Y3, a: A(k, 15.5) });
  L('p-3b', R`$u\cdot u = 0 \iff \text{每个分量都是 }0 \iff u = 0$`, { x: X0 + 40, y: Y3b, size: 36, color: C.ink2, a: A(k, 19) });
  Lc(() => { const cc = A(k, 15.5); ctx.save(); ctx.globalAlpha = cc * 0; ctx.restore(); });
  say(k, [[0, '内积有三条性质，后面每个证明都要用'], [2, '第一条：前后换一换，结果不变'], [3.5, '因为每一项都是两个数相乘，3 乘 4 就是 4 乘 3'],
    [8, '第二条：数乘可以提到外面'], [10.5, '每一项都多乘一个 2，提出来就行'], [13, '换成别的数、括号里加别的向量，也一样拆'],
    [15.5, '第三条：自己点自己，全是平方，不可能是负数'], [19, '等于 0 只有一种可能：每个分量都是 0'], [22.5, '刚才勾股定理里的 25，就是 u 点 u']]);
  frame();
}

/** 9.1.2 长度：自己点自己再开根号；单位向量 */
function len(t, k, s) {
  pre(t, s, 2);
  baseUV(k, 1);
  const ga = GA;
  dashLine([0, 0], [3, 0], C.goldD, ga * A(k, 0.3), 4); dashLine([3, 0], [3, 4], C.goldD, ga * A(k, 0.3), 4);
  const Y1 = 300, Y2 = 410, Y3 = 560, Y4 = 700, Y5 = 810;
  L('l-1', R`$${NR('u')} = \sqrt{u\cdot u} = \sqrt{${hc('a', '3')}^2 + ${hc('b', '4')}^2} = ${hc('r', '5')}$`, { x: X0, y: Y1, a: FI(k, 2.5) });
  land(k, 'l-1', 'a', sp('lu', 'u1'), '3', 2.5, { size: 32, from: C.goldD }); land(k, 'l-1', 'b', sp('lu', 'u2'), '4', 2.5, { size: 32, from: C.goldD, silent: true });
  slotA('l-1', 'r', POP(k, 4.5));
  lterm('l-t', '长度', 'length', 700, Y1, A(k, 5.5), 'l-1');
  L('l-2', R`$${NR('v')} = \sqrt{${hc('a', '4')}^2 + ${hc('b', '2')}^2} = \sqrt{20}$`, { x: X0, y: Y2, a: FI(k, 9.5) });
  land(k, 'l-2', 'a', sp('lv', 'v1'), '4', 9.5, { size: 32, from: C.cyanD }); land(k, 'l-2', 'b', sp('lv', 'v2'), '2', 9.5, { size: 32, from: C.cyanD, silent: true });
  // 单位向量：u 缩成长度 1
  const ca = A(k, 13) * ga;
  if (ca > 0) { const o = P2(0, 0); ctx.save(); ctx.globalAlpha = ca * 0.9; ctx.setLineDash([8, 8]); ctx.strokeStyle = C.goldD; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(o[0], o[1], SC, 0, 6.283); ctx.stroke(); ctx.restore(); }
  const sh = ease.inOutCubic(seg(k, Q(15) - 1.6, Q(15)));
  if (k >= Q(15) - 1.6) { const sc = lerp(1, 0.2, sh); vArrow([0, 0], [3 * sc, 4 * sc], C.goldD, ga, 1, 6); cue('l-sh', 'whoosh', sh > 0 && sh < 0.2); }
  if (sh >= 1) { const p = P2(-1.0, 1.35); plate('l-e', R`$\tfrac{u}{${NR('u')}}$`, p[0], p[1], C.goldD, ga * A(k, 15)); }
  L('l-3', R`$\dfrac{u}{${NR('u')}} = \dfrac{1}{${hc('n', '5')}}\begin{bmatrix}${hc('a', '3')}\\${hc('b', '4')}\end{bmatrix} = \begin{bmatrix}0.6\\0.8\end{bmatrix}$`, { x: X0, y: Y3, a: FI(k, 15) });
  land(k, 'l-3', 'n', sp('l-1', 'r'), '5', 15, { size: 44, from: C.ink }); land(k, 'l-3', 'a', sp('lu', 'u1'), '3', 15, { size: 32, from: C.goldD, silent: true }); land(k, 'l-3', 'b', sp('lu', 'u2'), '4', 15, { size: 32, from: C.goldD, silent: true });
  lterm('l-t2', '单位向量', 'unit vector', 640, Y3, A(k, 16.5), 'l-3');
  L('l-4', R`$\Big\lVert \tfrac15\,u \Big\rVert = \sqrt{(\tfrac15\cdot ${P_('3')})^2 + (\tfrac15\cdot ${P_('4')})^2}$`, { x: X0, y: Y4, a: A(k, 20) });
  L('l-5', R`$= \tfrac15\sqrt{${P_('3')}^2 + ${P_('4')}^2} = \tfrac15\cdot 5 = 1$`, { x: X0 + 180, y: Y5, a: A(k, 24) });
  say(k, [[0, '长度就从勾股定理来'], [0.8, '斜边的平方正好是 u 点 u，所以开个根号'], [4.5, '长度是 5'], [5.5, '这叫长度，也叫范数，两边各一道竖线'],
    [7.5, '三维用两次勾股定理，n 维就直接这么定义'], [9.5, 'v 的长度：根号 20'],
    [13, '有时候只关心方向，不关心多长：把长度变成 1'], [15, 'u 除以它的长度 5，就缩成这根小箭头'], [16.5, '它叫单位向量'],
    [20, '凭什么长度正好是 1？每个分量都乘了五分之一'], [24, '提到根号外面：五分之一乘 5，正好是 1'], [27, '换成别的向量，除以自己的长度，也一样是 1']]);
  frame();
}

/** 9.1.3 距离：两个尖之间的箭头就是 u − v */
function dist(t, k, s) {
  pre(t, s, 3);
  baseUV(k, 1);
  const tu = P2(...U), tv = P2(...V);
  dot2(tu[0], tu[1], C.gold, A(k, 0.5)); dot2(tv[0], tv[1], C.cyan, A(k, 0.5));
  const pd = RV(k, 3, 1.2);
  vArrow(V, U, C.violet, 1, pd, 6); cue('ds-a', 'whoosh', pd > 0 && pd < 0.3);
  labD(A(k, 6.5));
  const Y1 = 320, Y2 = 470, Y3 = 640, Y4 = 760;
  L('s-1', R`$v + (u - v) = u$`, { x: X0, y: Y1, a: A(k, 4.2) });
  L('s-2', R`$\mathrm{dist}(u,v) = ${NR('u-v')} = \sqrt{(${hc('a', '-1')})^2 + ${hc('b', '2')}^2} = ${hc('r', R`\sqrt5`)}$`, { x: X0, y: Y2, a: FI(k, 9) });
  land(k, 's-2', 'a', sp('ld', 'd1'), '-1', 9, { size: 32, from: C.violetD }); land(k, 's-2', 'b', sp('ld', 'd2'), '2', 9, { size: 32, from: C.violetD, silent: true });
  slotA('s-2', 'r', POP(k, 11));
  lterm('s-t', '距离', 'distance', X0, Y2 + 82, A(k, 11.5));
  L('s-3', R`$${NR('v-u')} = \sqrt{${T_('1')}^2 + (${T_('-2')})^2} = \sqrt5$`, { x: X0, y: Y3, a: A(k, 15) });
  say(k, [[0, '两个箭头尖之间有多远？'], [3, '从 v 的尖走到 u 的尖，走的这一步就是 u 减 v'], [4.2, '因为 v 加上它，正好到 u'],
    [6.5, 'u 减 v 是负 1、2'], [9, '所以距离就是 u 减 v 的长度：根号 5'], [11.5, '这就是距离'],
    [15, '反过来从 u 量到 v 呢？每个数只变个号，平方一样'], [18, '所以距离不分先后']]);
  frame();
}

/** 9.1.4 夹角：余弦定理 + 内积展开 → u·v = ‖u‖‖v‖cos θ */
function ang(t, k, s) {
  pre(t, s, 4);
  baseUV(k, 1);
  vArrow(V, U, C.violet, 1, 1, 6); labD(1);
  const a0 = Math.atan2(2, 4), a1 = Math.atan2(4, 3);
  const aa = A(k, 1) * GA;
  angArc([0, 0], a0, a1, 70, C.ink2, aa, RV(k, 1, 1));
  { const p = P2(1.25 * Math.cos((a0 + a1) / 2) * 1.35, 1.25 * Math.sin((a0 + a1) / 2) * 1.35); put('a-th', R`$\theta$`, { x: p[0], y: p[1], size: 36, color: C.ink2, a: aa, anchor: 'c', extra: LB }); }
  // 三条边长
  const sa = A(k, 2.5) * GA;
  { const p = P2(0.9, 2.3); plate('a-su', `$${hc('n', '5')}$`, p[0], p[1], C.goldD, sa, 28); }
  { const p = P2(2.4, 0.55); plate('a-sv', `$${hc('n', R`\sqrt{20}`)}$`, p[0], p[1], C.cyanD, sa, 28); }
  { const p = P2(3.95, 3.05); plate('a-sd', `$${hc('n', R`\sqrt5`)}$`, p[0], p[1], C.violetD, sa, 28); }
  const Y1 = 290, Y1n = 370, Y2 = 455, Y3 = 535, Y3n = 620, Y4 = 720, Y5 = 840;
  L('a-0', '余弦定理（高中）', { x: X0, y: Y1 - 60, size: 30, weight: 700, color: C.ink2, a: A(k, 5) });
  L('a-1', R`$${NR('u-v')}^2 = ${NR('u')}^2 + ${NR('v')}^2 - 2\,${NR('u')}\,${NR('v')}\cos\theta$`, { x: X0, y: Y1, size: 40, a: A(k, 5) });
  L('a-1n', R`$${hc('s', T_('5'))} = ${hc('p', P_('25'))} + ${hc('q', V_('20'))} - 2\cdot ${hc('m', P_('5'))}\cdot ${hc('n', V_(R`\sqrt{20}`))}\,\cos\theta$`, { x: X0, y: Y1n, size: 40, a: FI(k, 10.4) });
  [['s', 'a-sd', T_('5'), T_(R`\sqrt5`)], ['p', 'a-su', P_('25'), P_('5')], ['q', 'a-sv', V_('20'), V_(R`\sqrt{20}`)], ['m', 'a-su', P_('5')], ['n', 'a-sv', V_(R`\sqrt{20}`)]].forEach(([c, pl, tx, ft], i) => land(k, 'a-1n', c, sp(pl, 'n'), tx, 10.4, { size: 28, fromTex: ft, silent: i > 0 }));
  L('a-2', R`$(u-v)\cdot(u-v) = u\cdot u - 2\,u\cdot v + v\cdot v$`, { x: X0, y: Y2, size: 40, a: A(k, 13) });
  L('a-3', R`$${T_('5')} = ${hc('p', P_('25'))} - 2\cdot 20 + ${hc('q', V_('20'))}$`, { x: X0, y: Y3, size: 40, a: A(k, 15.5) });
  const hp = A(k, 18) * (1 - A(k, 20.5));
  slotHL('a-1n', 'p', C.gold, hp * 0.45); slotHL('a-3', 'p', C.gold, hp * 0.45); slotHL('a-1n', 'q', C.cyan, hp * 0.4); slotHL('a-3', 'q', C.cyan, hp * 0.4);
  L('a-3n', R`$2\cdot 20 = 2\cdot ${P_('5')}\cdot ${V_(R`\sqrt{20}`)}\,\cos\theta$`, { x: X0, y: Y3n, size: 40, a: A(k, 20.5) });
  L('a-4', R`$u\cdot v = ${NR('u')}\,${NR('v')}\cos\theta$`, { x: X0, y: Y4, size: 54, a: A(k, 23.5) });
  Lc(() => { const b = A(k, 24.1); if (b > 0) { ctx.save(); ctx.globalAlpha = b; ctx.strokeStyle = C.trim; ctx.lineWidth = 3; ctx.strokeRect(X0 - 20, Y4 - 46, 520, 92); ctx.restore(); reg({ kind: 'rect', x: X0 - 20 + LXO, y: Y4 - 46, w: 520, h: 92, inset: 3, outset: 3 }); } });
  L('a-5', R`$\cos\theta = \dfrac{20}{${hc('a', '5')}\cdot ${hc('b', R`\sqrt{20}`)}} \approx 0.894,\quad \theta \approx 26.6^\circ$`, { x: X0, y: Y5, size: 40, a: FI(k, 28.5) });
  land(k, 'a-5', 'a', sp('a-su', 'n'), '5', 28.5, { size: 28, from: C.goldD }); land(k, 'a-5', 'b', sp('a-sv', 'n'), R`\sqrt{20}`, 28.5, { size: 28, from: C.cyanD, silent: true });
  say(k, [[0, '有了长度，下一个是角度'], [1, 'u 和 v 之间夹着一个角，叫它 θ'], [2.5, '三条边的长度刚才都算过：5、根号 20、根号 5'],
    [5, '高中的余弦定理：对着 θ 的这条边，平方等于这个'], [7, '把三条边的长度代进去'], [13, '同一条边，用内积再算一遍：拆开括号'],
    [15.5, 'u 点 u 是 25，u 点 v 是 20，v 点 v 是 20'], [18, '两个式子一对：25 和 20 两边都有，消掉'], [20.5, '剩下：2 乘 20 等于 2 乘 5 乘根号 20 乘 cos θ'],
    [23.5, '20 就是 u 点 v，5 和根号 20 是两个长度'], [25.5, '换成别的两根箭头，每一步都一样：这就是夹角公式'],
    [28.5, '代进去：cos θ 约等于 0.894，θ 大约 26.6 度'], [31.5, '高维画不出角？就反过来，用这个式子定义夹角'], [34.5, '前提是右边那个比值不能超过 1，等会儿就证']]);
  frame();
}

/** 9.1.5 正交：v·(u−v) = 0 → 90°；勾股定理 */
function orth(t, k, s) {
  pre(t, s, 5);
  baseUV(k, 1);
  vArrow(V, U, C.violet, 1, 1, 6); labD(1);
  const Y1 = 290, Y2 = 400, Y3 = 520, Y4 = 640, Y5 = 740, Y6 = 840;
  L('o-1', R`$v\cdot(u-v) = ${hc('a', '4')}\cdot(${hc('c', '-1')}) + ${hc('b', '2')}\cdot ${hc('d', '2')} = ${hc('r', '0')}$`, { x: X0, y: Y1, a: FI(k, 2) });
  land(k, 'o-1', 'a', sp('lv', 'v1'), '4', 2, { size: 32, from: C.cyanD }); land(k, 'o-1', 'b', sp('lv', 'v2'), '2', 2, { size: 32, from: C.cyanD, silent: true });
  land(k, 'o-1', 'c', sp('ld', 'd1'), '-1', 4.4, { size: 32, from: C.violetD }); land(k, 'o-1', 'd', sp('ld', 'd2'), '2', 4.4, { size: 32, from: C.violetD, silent: true });
  slotA('o-1', 'r', POP(k, 6.6)); cue('o-0', 'pop', k >= Q(6.6) && k < Q(6.6) + 0.3);
  L('o-2', R`$\cos\theta = 0 \;\Longrightarrow\; \theta = 90^\circ$`, { x: X0, y: Y2, a: A(k, 8.5) });
  const rm = POP(k, 9.5);
  rightMark(V, [-4, -2], D, Math.min(1, rm) * GA, 0.34); cue('o-rm', 'ding', rm > 0 && k < Q(9.5) + 0.3);
  L('o-3', R`$u \perp v \iff u\cdot v = 0$`, { x: X0, y: Y3, size: 50, a: A(k, 12.5) });
  lterm('o-t', '正交', 'orthogonal', 560, Y3, A(k, 13.5), 'o-3');
  L('o-3b', R`$0\cdot v = 0\cdot v_1 + \cdots + 0\cdot v_n = 0$`, { x: X0 + 40, y: Y3 + 70, size: 34, color: C.ink2, a: A(k, 16.5) });
  L('o-4', R`$${NR('v+(u-v)')}^2 = ${NR('v')}^2 + ${hc('m', R`2\,v\cdot(u-v)`)} + ${NR('u-v')}^2$`, { x: X0, y: Y4 + 20, size: 40, a: A(k, 20) });
  slotHL('o-4', 'm', C.gold, A(k, 23) * 0.45);
  L('o-6', R`$${P_('25')} = ${V_('20')} + 2\cdot 0 + ${T_('5')}$`, { x: X0 + 40, y: Y5 + 10, size: 40, a: A(k, 23) });
  L('o-5', R`$${NR('x+y')}^2 = ${NR('x')}^2 + ${NR('y')}^2 \iff x \perp y$`, { x: X0, y: Y6 + 10, size: 40, a: A(k, 26.5) });
  lterm('o-t2', '勾股定理', 'Pythagorean theorem', 560, Y5 + 10, A(k, 27.5), 'o-6');
  say(k, [[0, '现在回到开头那个问题'], [2, '算 v 点 u 减 v：4 乘负 1'], [4.4, '加 2 乘 2'], [6.6, '正好是 0'],
    [8.5, '内积是 0，cos θ 就是 0，夹角正好 90 度'], [9.5, '开头那两根箭头，就是它俩'],
    [12.5, '所以定义：内积为 0，就叫正交，也就是垂直'], [16.5, '零向量点谁都是 0，所以零向量和谁都正交'],
    [20, '图上 v 接着 u 减 v，正好走到 u：把长度平方展开'], [23, '中间夹着两倍的内积，这里正好是 0：25 等于 20 加 5'],
    [26.5, '换成任何两根箭头都一样：内积是 0，平方就能直接相加'], [29.5, '反过来能相加，中间那项就只能是 0：这就是勾股定理']]);
  frame();
}

/** 9.1.6 柯西-施瓦茨：‖u − c v‖² ≥ 0，挑 c = u·v / v·v */
function cs(t, k, s) {
  pre(t, s, 6);
  baseUV(k, 1, { noV: 1 });
  // c 从 0 慢慢滑到 1.6，再回到 1：u − c v 的箭头一直跟着
  const S0 = Q(5), c = k < S0 ? 0.4 : lerp(lerp(0.4, 1.6, ease.inOutSine(seg(k, S0, S0 + 4 * B))), 1, ease.inOutSine(seg(k, Q(16), Q(16) + 2 * B)));
  const ga = A(k, 2) * GA;
  if (ga > 0) {
    fullLine(V, C.cyan, ga * 0.5, 3, -0.6, 1.9);
    const cv = [V[0] * c, V[1] * c], pc = P2(...cv);
    vArrow([0, 0], cv, C.cyan, ga, 1, 9);
    vArrow(cv, U, C.violet, ga, 1, 6);
    dot2(pc[0], pc[1], C.cyan, ga, 7);
    const Ln = Math.hypot(U[0] - cv[0], U[1] - cv[1]);
    const lp = P2(4.6, 5.9);
    plate('c-rd', `$c = ${c.toFixed(2)},\\ \\ ${NR('u-c\\,v')} = ${Ln.toFixed(2)}$`, lp[0], lp[1], C.violetD, ga, 28, 'c');
    rightMark(cv, [-4, -2], [U[0] - cv[0], U[1] - cv[1]], ga * A(k, 17) * (Math.abs(c - 1) < 0.01 ? 1 : 0), 0.3);
  }
  const Y0 = 235, Y1 = 390, Y2 = 490, Y3 = 490, Y5 = 840;
  L('c-0', R`$|u\cdot v| \le ${NR('u')}\,${NR('v')}$`, { x: X0, y: Y0, size: 50, a: A(k, 0.5) });
  lterm('c-t', '柯西-施瓦茨不等式', 'Cauchy–Schwarz inequality', X0, 312, A(k, 1.2));
  L('c-1', R`$${NR('u-c\\,v')}^2 \ge 0$`, { x: X0, y: Y1, a: A(k, 8) });
  const cT = { a: P_('25'), c: 'c', d: '20', e: 'c', f: V_('20') };
  mvChain(k, 'cc', [
    { T: 11, a: A(k, 11), y: Y2, pre: '', tok: cT, f: h => R`${h.a} - 2${h.c}\cdot ${h.d} + ${h.e}^2\cdot ${h.f} \ge 0` },
    { T: 24.6, y: 605, pre: '', tok: { ...cT, c: R`\tfrac{20}{20}`, e: R`\tfrac{20}{20}` }, f: h => R`${h.a} - 2\cdot ${h.c}\cdot ${h.d} + \big(${h.e}\big)^2\cdot ${h.f} \ge 0`, br: [-1, -1], ops: [0, -1, 1, 2, 3, 4] },
    { T: 29.6, y: 725, pre: '', tok: { a: P_('25'), m: R`\dfrac{20^2}{20}` }, f: h => R`${h.a} - ${h.m} \ge 0`, from: { m: ['c', 'd', 'e', 'f'] }, ops: [0, 5] }], { x: X0 + LXO, size: 44 });
  L('c-3', R`$c = \dfrac{20}{${V_('20')}} = 1$`, { x: X0 + 600, y: Y3, a: A(k, 16) });
  L('c-4', R`$\Longrightarrow\; 20^2 \le ${P_('25')}\cdot ${V_('20')}$`, { x: X0 + 330, y: 725, a: A(k, 31) });
  L('c-5', R`$(u\cdot v)^2 \le (u\cdot u)(v\cdot v) \;\Longrightarrow\; |u\cdot v| \le ${NR('u')}\,${NR('v')}$`, { x: X0, y: Y5, size: 40, a: A(k, 33.5) });
  say(k, [[0, '夹角公式要求：内积除以长度乘积，不能超过 1'], [1.2, '这就是柯西施瓦茨不等式'], [2, '二维有图，100 维呢？得证明'],
    [5, '让 v 伸缩成 c 倍，从 c v 的尖连到 u 的尖'], [8, '这根箭头不管 c 取几，长度平方都不会是负数'], [11, '拆开：u 点 u 是 25，u 点 v 是 20，v 点 v 是 20'],
    [13.5, 'c 取几都对，那就挑最聪明的：让这根箭头最短'], [16, 'c 等于 20 除以 20，正好是 1，箭头正好垂直'],
    [21, '把这个 c 代进去'], [26.2, '后两项合起来，剩下减去 20 的平方除以 20'], [31, '乘过去：20 的平方不超过 25 乘 20'], [33.5, '换成别的两根箭头，每一步都一样：开根号，证完'],
    [37, 'v 是零向量时两边都是 0；什么时候取等号？那根箭头长度为 0，也就是 u 正好是 v 的倍数']]);
  frame();
}

/** 9.1.7 三角不等式：‖u+v‖ ≤ ‖u‖+‖v‖ */
function tri2(t, k, s) {
  pre(t, s, 7);
  baseUV(k, 1, { va: 1 - 0.65 * A(k, 3) });
  const pm = RV(k, 2, 1.2), sh = [lerp(0, U[0], pm), lerp(0, U[1], pm)];
  if (k >= Q(2) - 0.1) { vArrow(sh, [sh[0] + V[0], sh[1] + V[1]], C.cyan, GA, 1); cue('t-m', 'whoosh', pm > 0 && pm < 0.3); }
  const ps = RV(k, 5, 1.2);
  vArrow([0, 0], SUMV, C.green, GA, ps, 7); cue('t-s', 'whoosh', ps > 0 && ps < 0.3);
  { const p = P2(4.6, 6.4); plate('t-ls', R`$u+v=\begin{bmatrix}7\\6\end{bmatrix}$`, p[0], p[1], C.greenD, A(k, 6.5) * GA, 30); }
  { const p = P2(5.0, 4.7); plate('t-nn', R`$\sqrt{85}\approx 9.22 \ \le\ 5 + \sqrt{20} \approx 9.47$`, p[0], p[1], C.ink, A(k, 9) * GA, 28, 'c'); }
  const Y1 = 265, Y2 = 450, Y3 = 560, Y4 = 670, Y5 = 790;
  L('t-1', R`$${NR('u+v')} \le ${NR('u')} + ${NR('v')}$`, { x: X0, y: Y1, size: 50, a: A(k, 7.5) });
  lterm('t-t', '三角不等式', 'triangle inequality', X0, 350, A(k, 8.2));
  const tX = () => { const r = slots('tc0', 'R')[0]; return r ? r.x - r.w / 2 - 50 : 330; };
  const tT = { a: P_('25'), m: R`2\cdot 20`, b: V_('20') };
  mvChain(k, 'tc', [
    { T: 13, a: A(k, 13), x: X0 + LXO, y: Y2, pre: R`${NR('u+v')}^2 = `, tok: tT, f: h => `${h.a} + ${h.m} + ${h.b}` },
    { T: 17.6, x: tX(), y: Y3, pre: R`\le\;`, tok: { ...tT, m: R`2\cdot ${P_('5')}\cdot ${V_(R`\sqrt{20}`)}` }, f: h => `${h.a} + ${h.m} + ${h.b}` },
    { T: 22.6, x: tX(), y: Y4, tok: { p: P_('5'), q: V_(R`\sqrt{20}`) }, f: h => R`\big(${h.p} + ${h.q}\big)^2`, from: { p: ['a', 'm'], q: ['b'] }, br: [-1, -1], ops: [1] }], { size: 44 });
  slotHL('tc0', 'm', C.gold, A(k, 14.2) * (1 - A(k, 19)) * 0.45); slotHL('tc1', 'm', C.gold, A(k, 17.6) * (1 - A(k, 19)) * 0.45);
  L('t-5', R`$\text{两边都} \ge 0\text{，开根号}$`, { x: X0, y: Y5, size: 38, color: C.ink2, a: A(k, 26) });
  say(k, [[0, '最后一个不等式，从走路说起'], [2, '先走 u，再接着走 v'], [5, '不如直接从起点走到终点：u 加 v'],
    [7.5, '直着走永远不比绕路远：两边之和不小于第三边'], [9, '图上：9.22 确实不超过 9.47'],
    [13, '证明：展开和的长度平方，25 加 2 乘 20 加 20'], [14.2, '中间的内积 20，用刚证的柯西施瓦茨放大成 5 乘根号 20'], [19.2, '正好凑成一个完全平方'],
    [26, '两边都不是负数，开根号'], [28, '换成别的两根箭头，每一步都一样：证完']]);
  frame();
}

/** 9.1.8 正交补：W = Span{v}，和 W 里每根向量都垂直的，组成另一条线 */
function perp(t, k, s) {
  pre(t, s, 8);
  vArrow([0, 0], V, C.cyan, 1, 1); labV(1 - A(k, 1.5));
  vArrow([0, 0], U, C.gold, 1 - A(k, 0.5), 1);
  hide('lu');
  // W：x₂ 的读数连续变化，c·v 的尖一路画出整条线
  const s1 = Q(2), u1 = ease.inOutSine(seg(k, s1, s1 + 4 * B)), cw = lerp(-0.5, 1.85, u1);
  if (k >= s1) {
    const p0 = P2(V[0] * -0.5, V[1] * -0.5), p1 = P2(V[0] * cw, V[1] * cw);
    ctx.save(); ctx.strokeStyle = C.cyan; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke(); ctx.restore();
    if (u1 < 1) dot2(p1[0], p1[1], C.cyan, 1, 7);
  }
  { const p = P2(6.6, 2.75); put('pw-W', '$W$', { x: p[0], y: p[1], size: 44, color: C.cyanD, a: A(k, 5.5), anchor: 'c', extra: LB }); }
  // W⊥：同样连续画出来（x₂ 的读数一路变）
  const s2 = Q(16), u2 = ease.inOutSine(seg(k, s2, s2 + 4 * B)), cx2 = lerp(-1.1, 4.8, u2);
  if (k >= s2) {
    const pd = [-0.5, 1], from = P2(pd[0] * -1.1, pd[1] * -1.1), to = P2(pd[0] * cx2, pd[1] * cx2);
    ctx.save(); ctx.strokeStyle = C.violet; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.lineTo(to[0], to[1]); ctx.stroke(); ctx.restore();
    if (u2 < 1) dot2(to[0], to[1], C.violet, 1, 7);
    const rp = P2(-1.2, 5.2);
    plate('pw-x2', `$x_2 = ${cx2.toFixed(2)}$`, rp[0], rp[1], C.violetD, GA * (1 - A(k, 18.4)), 28, 'c');
  }
  const d2 = A(k, 21);
  vArrow([0, 0], D, C.violet, d2 * GA, 1, 6);
  rightMark([0, 0], V, D, d2 * GA);
  { const p = P2(-2.0, 5.6); put('pw-Wp', R`$W^{\perp}$`, { x: p[0], y: p[1], size: 44, color: C.violetD, a: A(k, 19), anchor: 'c', extra: LB }); }
  const Y1 = 280, Y2 = 380, Y3 = 490, Y4 = 600, Y5 = 700, Y6 = 820;
  L('w-1', R`$W = \mathrm{Span}\{v\}$`, { x: X0, y: Y1, a: A(k, 4.5) });
  L('w-2', R`$W^{\perp} = \{\,x : x\cdot y = 0\ \text{对}\ W\ \text{里每个}\ y\,\}$`, { x: X0, y: Y2, a: A(k, 7.5) });
  lterm('w-t', '正交补', 'orthogonal complement', 760, Y1, A(k, 8.5), 'w-1');
  L('w-3', R`$x\perp v\ \Longrightarrow\ x\cdot(c\,v) = c\,(x\cdot v) = 0$`, { x: X0, y: Y3, a: A(k, 11) });
  L('w-4', R`$4x_1 + 2x_2 = 0 \;\Longrightarrow\; x = x_2\begin{bmatrix}-\tfrac12\\[2pt]1\end{bmatrix}$`, { x: X0, y: Y4 + 20, a: A(k, 14) });
  L('w-5', R`$(x+y)\cdot v = 0+0,\quad (c\,x)\cdot v = c\cdot 0,\quad 0\cdot v = 0$`, { x: X0, y: Y6, size: 38, a: A(k, 25) });
  say(k, [[0, '最后两个知识点，从直线讲到子空间'], [2, 'v 伸缩出来的整条线，叫 W'], [7.5, '和 W 里每一根向量都垂直的向量，全放在一起'], [8.5, '叫 W 的正交补，右上角一个垂直符号'],
    [11, 'W 里有无穷多根向量，要一根根查吗？不用：只要和 v 垂直，和 v 的倍数自动垂直'], [14, '所以解一个方程：v 点 x 等于 0'],
    [16, 'x₂ 一路变，点就画出整条线'], [19, '这条线就是 W 的正交补'], [21, 'x₂ 等于 2 时，正好是刚才那根 u 减 v'],
    [25, 'W 的正交补自己也是子空间：加起来、乘个数、零向量，都还和 v 垂直']]);
  frame();
}

/** 9.1.9 Nul A = (Row A)⊥；转置一下得 (Col A)⊥ = Nul Aᵀ */
function rownul(t, k, s) {
  pre(t, s, 9);
  vArrow([0, 0], V, C.cyan, 1, 1);
  fullLine(V, C.cyan, 1, 6, -0.5, 1.85); fullLine([-0.5, 1], C.violet, 1, 6, -1.1, 4.8);
  { const p = P2(6.6, 2.75); put('pw-W', R`$W$`, { x: p[0], y: p[1], size: 44, color: C.cyanD, a: 1 - A(k, 5), anchor: 'c', extra: LB }); }
  { const p = P2(-2.0, 5.6); put('pw-Wp', R`$W^{\perp}$`, { x: p[0], y: p[1], size: 44, color: C.violetD, a: 1 - A(k, 15), anchor: 'c', extra: LB }); }
  { const p = P2(5.5, 3.75); put('rn-r', R`$\mathrm{Row}\,A$`, { x: p[0], y: p[1] - 10, size: 40, color: C.cyanD, a: A(k, 5), anchor: 'c', extra: LB }); }
  { const p = P2(-1.6, 4.9); put('rn-n', R`$\mathrm{Nul}\,A$`, { x: p[0] + 10, y: p[1], size: 40, color: C.violetD, a: A(k, 15), anchor: 'c', extra: LB }); }
  const Y1 = 290, Y2 = 480, Y3 = 610, Y4 = 740, Y5 = 840;
  L('r-1', R`$A = \begin{bmatrix} ${hc('ra', '4')} & ${hc('rb', '2')} \\ ${hc('rc', '8')} & ${hc('rd', '4')} \end{bmatrix}$`, { x: X0, y: Y1, a: A(k, 0.5) });
  rowHL('r-1', 'ra', 'rb', A(k, 2) * 0.35); rowHL('r-1', 'rc', 'rd', A(k, 2.8) * 0.35);
  L('r-1a', R`$\text{两行：}\ v^{\mathsf T},\ 2v^{\mathsf T}$`, { x: X0 + 250, y: Y1, size: 38, a: A(k, 2) });
  L('r-1b', R`$\mathrm{Row}\,A = \mathrm{Span}\{v\} = W$`, { x: X0, y: Y1 + 95, size: 40, a: A(k, 3.5) });
  L('r-2', R`$Ax = \begin{bmatrix} (\text{第 1 行})\cdot x \\ (\text{第 2 行})\cdot x \end{bmatrix}$`, { x: X0, y: Y2, a: A(k, 8) });
  L('r-3', R`$Ax = 0 \iff x\ \perp\ \text{每一行} \iff x \perp \mathrm{Row}\,A$`, { x: X0, y: Y3, a: A(k, 11.5) });
  L('r-3b', R`$x\cdot(c_1 r_1 + c_2 r_2) = c_1\cdot 0 + c_2\cdot 0 = 0$`, { x: X0 + 40, y: Y3 + 62, size: 32, color: C.ink2, a: A(k, 13.5) });
  L('r-4', R`$\mathrm{Nul}\,A = (\mathrm{Row}\,A)^{\perp}$`, { x: X0, y: Y4 + 10, size: 54, a: A(k, 16.5) });
  L('r-5', R`$A \to A^{\mathsf T}:\ \ (\mathrm{Col}\,A)^{\perp} = \mathrm{Nul}\,A^{\mathsf T}$`, { x: X0, y: Y5 + 8, size: 40, color: C.ink, a: A(k, 21) });
  say(k, [[0, '最后，把正交补和矩阵连起来'], [2, 'A 的两行，一行是 v，一行是 2 倍的 v'], [3.5, '所以行空间就是刚才那条 W'],
    [8, '矩阵乘向量：每一行和 x 做一次内积，这就是行乘列'], [11.5, 'A x 等于 0，就是 x 和每一行都垂直'],
    [13.5, '和每一行垂直，就和行的任何组合都垂直，也就是和整个行空间垂直'],
    [16.5, '所以零空间正好是行空间的正交补：图上那条紫线'], [21, '把 A 换成 A 转置再用一次：行变成列，列空间的正交补就是 A 转置的零空间']]);
  frame();
}

const EP_SCENES = { hook, title, dot, dotp, len, dist, ang, orth, cs, tri2, perp, rownul };
const EP_CONT = new Set(['dotp', 'len', 'dist', 'ang', 'orth', 'cs', 'tri2', 'perp', 'rownul']);
const EP_FADE = new Set(['hook>title', 'title>dot']);
const EP_NOPANEL = new Set(Object.keys(EP_SCENES));
const EP_KPOF = { dot: 1, dotp: 1, len: 2, dist: 3, ang: 4, orth: 5, cs: 6, tri2: 7, perp: 8, rownul: 9 };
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
