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
// ── 技能 9 通用：坐标纸、箭头、牌子、左边式子组换幕、标题
// ════════════════════════════════════════════════════════════════
const R = String.raw;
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
const sp = (key, cls) => { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; };
function dot2(x, y, fill, a = 1, r = 8) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 6.283); ctx.fill(); ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill(); ctx.restore(); }
/** 直角记号：at 处，沿 d1、d2 两个方向（数学坐标里的单位向量） */
function rightMark(at, d1, d2, a = 1, s = 0.32) {
  if (a <= 0.001) return;
  const n1 = Math.hypot(...d1), n2 = Math.hypot(...d2), e1 = d1.map(v => v / n1 * s), e2 = d2.map(v => v / n2 * s);
  const p = P2(at[0] + e1[0], at[1] + e1[1]), q = P2(at[0] + e1[0] + e2[0], at[1] + e1[1] + e2[1]), r = P2(at[0] + e2[0], at[1] + e2[1]);
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.redD; ctx.lineWidth = 4; ctx.lineJoin = 'miter'; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); ctx.restore();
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


function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = TZH, en = TEN;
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
  say(k, [[0, TSAY]]);
  frame(TRANS.f);
}

// ════════════════════════════════════════════════════════════════
// 9.2 正交集与正交矩阵 —— 一个例子贯穿到底：u₁ = [2,1]，u₂ = [−1,2]（互相垂直），y = [3,4] = 2u₁ + 1u₂
const EPNO = '9.2';
const KPN = { 1: ['正交集与正交基', 'Orthogonal Sets & Bases'], 2: ['正交基下的坐标权重公式', 'Weights in an Orthogonal Basis'], 3: ['向量在直线上的正交投影', 'Projection onto a Line'],
  4: ['标准正交集与标准正交基', 'Orthonormal Sets & Bases'], 5: ['正交矩阵', 'Orthogonal Matrices'] };
const TZH = '9.2 正交集与正交矩阵', TEN = 'Orthogonal Sets & Matrices', TSAY = '9.2，正交集与正交矩阵';
const U1 = [2, 1], U2 = [-1, 2], Y = [3, 4];
function labU1(a) { const p = P2(3.45, 0.6); plate('l1', '$' + vtex('u_1', 2, 1, 'a') + '$', p[0], p[1], C.cyanD, a); }
function labU2(a) { const p = P2(-1.75, 3.0); plate('l2', '$' + vtex('u_2', -1, 2, 'b') + '$', p[0], p[1], C.violetD, a); }
function labY(a) { const p = P2(1.75, 5.2); plate('ly', '$' + vtex('y', 3, 4, 'y') + '$', p[0], p[1], C.goldD, a); }
function tipDash(P, col, a) { if (a <= 0.001) return; dashLine([P[0], 0], P, col, a * 0.55, 2); dashLine([0, P[1]], P, col, a * 0.55, 2); }
function baseU(k, a = 1, o = {}) {
  const p1 = o.d1 != null ? RV(k, o.d1, 1.2) : 1, p2 = o.d2 != null ? RV(k, o.d2, 1.2) : 1;
  vArrow([0, 0], U1, C.cyan, a, p1); vArrow([0, 0], U2, C.violet, a * (o.a2 ?? 1), p2);
  if (o.d1 != null) cue('bu1', 'whoosh', p1 > 0 && p1 < 1);
  if (o.d2 != null) cue('bu2', 'whoosh', p2 > 0 && p2 < 1);
  tipDash(U1, C.cyanD, a * (o.d1 != null ? A(k, o.d1 + 1) : 1)); tipDash(U2, C.violetD, a * (o.a2 ?? 1) * (o.d2 != null ? A(k, o.d2 + 1) : 1));
  if (!o.noL) { labU1(a * (o.d1 != null ? A(k, o.d1 + 1) : 1)); labU2(a * (o.a2 ?? 1) * (o.d2 != null ? A(k, o.d2 + 1) : 1)); }
}
function baseY(k, a = 1, d) { const p = d != null ? RV(k, d, 1.2) : 1; vArrow([0, 0], Y, C.gold, a, p); tipDash(Y, C.goldD, a * (d != null ? A(k, d + 1) : 1)); if (d != null) cue('by', 'whoosh', p > 0 && p < 1); labY(a * (d != null ? A(k, d + 1) : 1)); }
/** 方框把关键式子框起来（左边组） */
function keyBox(key, a) { const b = boxOf(key); if (!b || a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.trim; ctx.lineWidth = 3; ctx.strokeRect(b.x0 - 18, b.y0 - 10, b.x1 - b.x0 + 36, b.y1 - b.y0 + 20); ctx.restore(); reg({ kind: 'rect', x: b.x0 - 18, y: b.y0 - 10, w: b.x1 - b.x0 + 36, h: b.y1 - b.y0 + 20, inset: 3, outset: 3 }); }
/** 斜线删掉一格 */
function strike(key, cls, a) { const s = slots(key, cls)[0]; if (!s || a <= 0.001) return; ctx.save(); ctx.globalAlpha = Math.min(1, a * 3); ctx.strokeStyle = C.ink2; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(s.x - s.w / 2 - 4, s.y + s.h / 2); ctx.lineTo(s.x - s.w / 2 - 4 + (s.w + 8) * a, s.y + s.h / 2 - s.h * a); ctx.stroke(); ctx.restore(); }
/** 被矩阵 M 变换过的网格 */
function gridM(M, a) {
  if (a <= 0.001) return;
  const T = (x, y) => [M[0][0] * x + M[0][1] * y, M[1][0] * x + M[1][1] * y];
  const [x0, y0] = P2(XR[0], YR[1]), [x1, y1] = P2(XR[1], YR[0]);
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.globalAlpha = a * 0.55; ctx.strokeStyle = C.violet; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = -9; i <= 10; i++) { const p = P2(...T(i, -9)), q = P2(...T(i, 10)); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); const r = P2(...T(-9, i)), w = P2(...T(10, i)); ctx.moveTo(r[0], r[1]); ctx.lineTo(w[0], w[1]); }
  ctx.stroke(); ctx.restore();
}

// ════════════════════════════════════════════════════════════════
/** Hook：两根斜着、互相垂直的坐标轴，y 在它们上的坐标是多少？ */
function hook(t, k) {
  bgManga();
  const MV = 9.5, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  PO = [lerp(960 - 1.2 * SC, OX0, mv), lerp(560 + 2.2 * SC, OY0, mv)];
  plane2(ease.outCubic(seg(k, 0, 0.4)));
  const l1 = RV(k, 1.2, 1.2), l2 = RV(k, 2.8, 1.2);
  if (l1 > 0) fullLine(U1, C.cyan, 0.9, 5, -1.0 * l1, 3.65 * l1);
  if (l2 > 0) fullLine(U2, C.violet, 0.9, 5, -0.5 * l2, 3.4 * l2);
  cue('hk-l1', 'whoosh', l1 > 0 && l1 < 0.3); cue('hk-l2', 'whoosh', l2 > 0 && l2 < 0.3);
  const rm = POP(k, 4.2); rightMark([0, 0], U1, U2, Math.min(1, rm)); cue('hk-rm', 'ding', rm > 0 && k < Q(4.2) + 0.3);
  const py = RV(k, 5.6, 1.2); vArrow([0, 0], Y, C.gold, 1, py); cue('hk-y', 'whoosh', py > 0 && py < 0.3);
  { const p = P2(1.75, 5.2); plate('hk-ly', '$' + vtex('y', 3, 4) + '$', p[0], p[1], C.goldD, A(k, 6.6)); }
  const sh = A(k, 7.8);
  dashLine(Y, [4, 2], C.goldD, sh, 3); dashLine(Y, [-1, 2], C.goldD, sh, 3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 330 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '换一副斜着的坐标轴，y 的坐标是多少？', { x: 168, y: 330, size: 44, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `不解方程，<span class="hk-key" style="color:${C.orangeD}">一步</span>算出来`, { x: 168, y: 426, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '平时的坐标轴：一横一竖'], [1.2, '换一副斜的'], [4.2, '两根轴还是垂直'], [5.6, '箭头 y：3、4'],
    [7.8, '它在斜坐标轴上的坐标是多少？']]);
  frame();
}

/** 9.2.1 正交集 → 一定线性无关 → 正交基 */
function oset(t, k, s) {
  pre(t, s, 1);
  baseU(k, 1, { d1: 0.6, d2: 2.2 });
  const Y1 = 280, Y3 = 365, Y4 = 490, Y5 = 575, Y6 = 660, Y7 = 745, Y8 = 845;
  const K = 5;
  L('o-1', R`$u_1\cdot u_2 = ${hc('a', '2')}\cdot(${hc('c', '-1')}) + ${hc('b', '1')}\cdot ${hc('d', '2')} = ${hc('r', '0')}$`, { x: X0, y: Y1, a: FI(k, K) });
  land(k, 'o-1', 'a', sp('l1', 'a1'), '2', K, { size: 32, from: C.cyanD }); land(k, 'o-1', 'b', sp('l1', 'a2'), '1', K, { size: 32, from: C.cyanD, silent: true });
  land(k, 'o-1', 'c', sp('l2', 'b1'), '-1', K + 2.4, { size: 32, from: C.violetD }); land(k, 'o-1', 'd', sp('l2', 'b2'), '2', K + 2.4, { size: 32, from: C.violetD, silent: true });
  slotA('o-1', 'r', POP(k, K + 4.4));
  const rm = POP(k, K + 4.4); rightMark([0, 0], U1, U2, Math.min(1, rm) * GA); cue('o-rm', 'ding', rm > 0 && k < Q(K + 4.4) + 0.3);
  lterm('o-t', '正交集', 'orthogonal set', 0, Y1, A(k, 11), 'o-1');
  L('o-3', R`$\text{不含 }0\text{ 的正交集}\ \Longrightarrow\ \text{线性无关}$`, { x: X0, y: Y3, a: A(k, 14.5) });
  mvChain(k, 'oc', [
    { T: 17.5, a: A(k, 17.5), y: 450, pre: '', tok: { a: 'c_1', u: 'u_1', b: 'c_2', w: 'u_2', z: '0' }, f: h => `${h.a}${h.u} + ${h.b}${h.w} = ${h.z}` },
    { T: 22.4, y: 535, pre: '', tok: { a: 'c_1', u: 'u_1', b: 'c_2', w: 'u_2', p: R`\cdot\, u_1`, z: '0', q: R`\cdot\, u_1` }, f: h => `(${h.a}${h.u} + ${h.b}${h.w})${h.p} = ${h.z}${h.q}`, br: [-1, -1], ops: [0, -1, 1, -1] },
    { T: 27.4, y: 620, pre: '', tok: { a: 'c_1', u: 'u_1', p: R`\cdot\, u_1`, b: 'c_2', w: 'u_2', q: R`\cdot\, u_1`, z: '0' }, f: h => R`${h.a}\,(${h.u}${h.p}) + ${h.b}\,(${h.w}${h.q}) = ${h.z}`, from: { q: 'p', z: ['z', 'q'] }, br: [-1, -1, -1, -1], ops: [0, 1] }], { x: X0 + LXO, size: 44 });
  const K2 = 32;
  L('o-6n', R`$c_1\,(${hc('a', '2')}\cdot ${hc('e', '2')} + ${hc('b', '1')}\cdot ${hc('f', '1')}) + c_2\,${hc('z', R`(${hc('c', '-1')}\cdot ${hc('g', '2')} + ${hc('d', '2')}\cdot ${hc('h', '1')})`)} = 0$`, { x: X0, y: 705, a: FI(k, K2) });
  land(k, 'o-6n', 'a', sp('l1', 'a1'), '2', K2, { size: 32, from: C.cyanD }); land(k, 'o-6n', 'e', sp('l1', 'a1'), '2', K2, { size: 32, from: C.cyanD, silent: true });
  land(k, 'o-6n', 'b', sp('l1', 'a2'), '1', K2, { size: 32, from: C.cyanD, silent: true }); land(k, 'o-6n', 'f', sp('l1', 'a2'), '1', K2, { size: 32, from: C.cyanD, silent: true });
  land(k, 'o-6n', 'c', sp('l2', 'b1'), '-1', K2 + 2.4, { size: 32, from: C.violetD }); land(k, 'o-6n', 'd', sp('l2', 'b2'), '2', K2 + 2.4, { size: 32, from: C.violetD, silent: true });
  land(k, 'o-6n', 'g', sp('l1', 'a1'), '2', K2 + 4.8, { size: 32, from: C.cyanD }); land(k, 'o-6n', 'h', sp('l1', 'a2'), '1', K2 + 4.8, { size: 32, from: C.cyanD, silent: true });
  slotHL('o-6n', 'z', C.gold, A(k, 39) * 0.45); strike('o-6n', 'z', RV(k, 39, 0.6) * GA);
  L('o-7', R`$5\,c_1 + 0 = 0 \ \Longrightarrow\ c_1 = 0\qquad \text{同理}\ c_2 = 0$`, { x: X0, y: 790, a: A(k, 41.5) });
  L('o-8', R`$\{u_1,u_2\}\ \text{是}\ \mathbb R^2\ \text{的一组基}$`, { x: X0, y: Y8 + 25, a: A(k, 47) });
  lterm('o-t2', '正交基', 'orthogonal basis', 0, Y8 + 25, A(k, 48), 'o-8');
  say(k, [[0, '先来两根箭头：u₁ 是 2、1'], [2.2, 'u₂ 是负 1、2'], [K - 1.7, '点一下：2 乘负 1，加 1 乘 2'], [K + 4.4, '等于 0，互相垂直'],
    [11, '一组向量两两都垂直，就叫正交集'], [14.5, '好消息：只要里面没有零向量，它们一定线性无关'], [17.5, '证明：假设某个组合等于零向量，要证系数全是 0'],
    [19, '两边同时和 u₁ 点一下'], [24, '内积能像乘法一样拆开'], [K2 - 1.7, '把 u₁、u₂ 的数字代进去'],
    [39, '第二个括号：u₂ 和 u₁ 垂直，正好是 0'], [41.5, '第一个括号是 5，不是 0，所以 c₁ 只能是 0'], [43.5, '和 u₂ 点一下，同样得到 c₂ 等于 0'],
    [45, '换成别的正交向量、更多根，也一样：和谁点，就只剩谁'],
    [47, '线性无关的两根，就能当 R² 的一组基'], [48, '这叫正交基'], [51, '不过零向量不能混进来：它和谁都垂直，却让整组变得线性相关']]);
  frame();
}

/** 9.2.2 权重公式：和谁点一下，再除以它自己点自己 */
function wts(t, k, s) {
  pre(t, s, 2);
  baseU(k, 1); baseY(k, 1, 0.6);
  const Y1 = 290, Y2 = 390, Y3 = 510, Y4 = 640, Y5 = 760, Y6 = 860;
  L('w-1', R`$y = c_1u_1 + c_2u_2$`, { x: X0, y: Y1, a: A(k, 2.5) });
  L('w-2', R`$y\cdot u_1 = c_1\,(u_1\cdot u_1) + c_2\,${hc('z', R`(u_2\cdot u_1)`)}$`, { x: X0, y: Y2, a: A(k, 6) });
  strike('w-2', 'z', RV(k, 8, 0.6) * GA);
  L('w-3', R`$c_1 = \dfrac{y\cdot u_1}{u_1\cdot u_1}$`, { x: X0, y: Y3, size: 50, a: A(k, 10) });
  keyBox('w-3', A(k, 10.6) * GA);
  lterm('w-t', '权重公式', 'weight formula', 0, Y3, A(k, 11.5), 'w-3');
  const K = 15;
  L('w-4', R`$c_1 = \dfrac{${hc('a', '3')}\cdot ${hc('c', '2')} + ${hc('b', '4')}\cdot ${hc('d', '1')}}{${hc('e', '2')}^2 + ${hc('f', '1')}^2}${hc('r', R` = \dfrac{10}{5} = 2`)}$`, { x: X0, y: Y4, a: FI(k, K) });
  land(k, 'w-4', 'a', sp('ly', 'y1'), '3', K, { size: 32, from: C.goldD }); land(k, 'w-4', 'b', sp('ly', 'y2'), '4', K, { size: 32, from: C.goldD, silent: true });
  land(k, 'w-4', 'c', sp('l1', 'a1'), '2', K + 2.4, { size: 32, from: C.cyanD }); land(k, 'w-4', 'd', sp('l1', 'a2'), '1', K + 2.4, { size: 32, from: C.cyanD, silent: true });
  land(k, 'w-4', 'e', sp('l1', 'a1'), '2', K + 4.8, { size: 32, from: C.cyanD }); land(k, 'w-4', 'f', sp('l1', 'a2'), '1', K + 4.8, { size: 32, from: C.cyanD, silent: true });
  slotA('w-4', 'r', POP(k, K + 7));
  const K5 = 25;
  L('w-5', R`$c_2 = \dfrac{y\cdot u_2}{u_2\cdot u_2} = \dfrac{${hc('a', '3')}\cdot(${hc('c', '-1')}) + ${hc('b', '4')}\cdot ${hc('d', '2')}}{(${hc('e', '-1')})^2 + ${hc('f', '2')}^2}${hc('r', R` = \dfrac{5}{5} = 1`)}$`, { x: X0, y: Y5, size: 38, a: FI(k, K5) });
  land(k, 'w-5', 'a', sp('ly', 'y1'), '3', K5, { size: 32, from: C.goldD }); land(k, 'w-5', 'b', sp('ly', 'y2'), '4', K5, { size: 32, from: C.goldD, silent: true });
  land(k, 'w-5', 'c', sp('l2', 'b1'), '-1', K5 + 2.4, { size: 32, from: C.violetD }); land(k, 'w-5', 'd', sp('l2', 'b2'), '2', K5 + 2.4, { size: 32, from: C.violetD, silent: true });
  land(k, 'w-5', 'e', sp('l2', 'b1'), '-1', K5 + 4.8, { size: 32, from: C.violetD }); land(k, 'w-5', 'f', sp('l2', 'b2'), '2', K5 + 4.8, { size: 32, from: C.violetD, silent: true });
  slotA('w-5', 'r', POP(k, K5 + 7));
  const p1 = RV(k, 34, 1.2), p2 = RV(k, 36, 1.2);
  vArrow([0, 0], [4, 2], C.cyan, GA, p1, 9); cue('w-p1', 'whoosh', p1 > 0 && p1 < 0.3);
  vArrow([4, 2], Y, C.violet, GA, p2, 7); cue('w-p2', 'whoosh', p2 > 0 && p2 < 0.3);
  { const p = P2(4.9, 2.1); plate('w-2u', R`$2u_1$`, p[0], p[1], C.cyanD, A(k, 35) * GA, 30); }
  { const p = P2(4.2, 3.35); plate('w-1u', R`$1u_2$`, p[0], p[1], C.violetD, A(k, 37) * GA, 30); }
  L('w-6', R`$y = 2u_1 + 1u_2\qquad c_j = \dfrac{y\cdot u_j}{u_j\cdot u_j}$`, { x: X0, y: Y6, size: 40, a: A(k, 38.5) });
  say(k, [[0, '主角登场：y 是 3、4'], [2.5, '它在这组正交基下的坐标 c₁、c₂ 是多少？'], [4.5, '这回不解方程组'],
    [6, '两边和 u₁ 点一下，跟刚才同一招'], [8, 'u₂ 和 u₁ 垂直，这项又没了'], [10, '除过去，c₁ 就出来了'], [11.5, '这就是正交基下的权重公式'],
    [K - 1.7, '代数字：分子是 y 点 u₁'], [K + 4.8, '分母是 u₁ 点 u₁'], [K + 7, '10 除以 5，c₁ 等于 2'],
    [K5 - 1.7, 'c₂ 用同一个公式，换成 u₂ 的数'], [K5 + 7, '5 除以 5，c₂ 等于 1'],
    [34, '拼起来看：先走 2 倍的 u₁'], [36, '再走 1 倍的 u₂，正好到 y'], [38.5, '几根基向量都一样：想要谁的权重，就和谁点一下']]);
  frame();
}

/** 9.2.3 投影到直线：y = ŷ + z，z ⊥ u₁，解出唯一的 c */
function proj(t, k, s) {
  pre(t, s, 3);
  vArrow([0, 0], U2, C.violet, 1 - A(k, 0.5), 1); labU2(1 - A(k, 0.5));
  const la = RV(k, 1, 1.4);
  if (la > 0) fullLine(U1, C.cyan, 0.85, 5, -1.0 * la, 3.65 * la);
  { const p = P2(7.0, 3.85); put('pj-L', '$L$', { x: p[0], y: p[1], size: 44, color: C.cyanD, a: A(k, 2.2), anchor: 'c', extra: LB }); }
  vArrow([0, 0], U1, C.cyan, 1, 1, 7); labU1(1);
  baseY(k, 1);
  const S0 = Q(4), sl = ease.inOutSine(seg(k, S0, S0 + 4 * B)), bk = ease.inOutSine(seg(k, Q(20), Q(20) + 2 * B));
  const c = k < S0 ? 0.6 : lerp(lerp(0.6, 3, sl), 2, bk);
  const ga = A(k, 3.5) * GA;
  if (ga > 0) {
    const cv = [U1[0] * c, U1[1] * c], pc = P2(...cv);
    vArrow([0, 0], cv, C.green, ga, 1, 9); vArrow(cv, Y, C.violet, ga, 1, 6); dot2(pc[0], pc[1], C.green, ga, 7);
    const lp = P2(5.2, 5.9);
    plate('pj-rd', `$c = ${c.toFixed(2)}$`, lp[0], lp[1], C.greenD, ga * (1 - A(k, 26)), 30, 'c');
    const at2 = Math.abs(c - 2) < 0.005;
    rightMark(cv, [-2, -1], [Y[0] - cv[0], Y[1] - cv[1]], ga * (at2 ? 1 : 0) * A(k, 21), 0.3);
    { const p = P2(5.0, 1.55); plate('pj-yh', R`$\hat y = \begin{bmatrix}4\\2\end{bmatrix}$`, p[0], p[1], C.greenD, (at2 ? 1 : 0) * A(k, 26) * GA, 30); }
    { const p = P2(4.75, 3.5); plate('pj-z', '$' + vtex('z', -1, 2, 'z') + '$', p[0], p[1], C.violetD, (at2 ? 1 : 0) * A(k, 29) * GA, 30); }
  }
  const Y1 = 290, Y2 = 390, Y3 = 490, Y4 = 620, Y5 = 745, Y6 = 850;
  L('p-1', R`$y = \hat y + z,\quad \hat y = c\,u_1,\quad z \perp u_1$`, { x: X0, y: Y1, a: A(k, 7.5) });
  mvChain(k, 'pc', [
    { T: 11, a: A(k, 11), y: Y2, pre: '', tok: { y: 'y', c: 'c', u: 'u_1', p: R`\cdot\, u_1`, z: '0' }, f: h => `(${h.y} - ${h.c}\\,${h.u})${h.p} = ${h.z}` },
    { T: 16, y: Y3, pre: '', tok: { y: 'y', p: R`\cdot\, u_1`, c: 'c', u: 'u_1', q: R`\cdot\, u_1`, z: '0' }, f: h => `${h.y}${h.p} - ${h.c}\\,(${h.u}${h.q}) = ${h.z}`, from: { q: 'p' }, br: [0, 1], ops: [0, 1] }], { x: X0 + LXO, size: 40 });
  L('p-3', R`$\Longrightarrow\ c = \dfrac{y\cdot u_1}{u_1\cdot u_1} = 2$`, { x: X0 + 415, y: Y3, size: 40, a: A(k, 17.5) });
  L('p-4', R`$\mathrm{proj}_L\,y = \dfrac{y\cdot u_1}{u_1\cdot u_1}\,u_1$`, { x: X0, y: Y4, size: 50, a: A(k, 24) });
  keyBox('p-4', A(k, 24.6) * GA);
  lterm('p-t', '正交投影', 'orthogonal projection', 0, Y4, A(k, 25), 'p-4');
  L('p-5', R`$\mathrm{dist}(y, L) = ${NR('z')} = \sqrt{(${hc('a', '-1')})^2 + ${hc('b', '2')}^2}${hc('r', R` = \sqrt5`)}$`, { x: X0, y: Y5, a: FI(k, 32) });
  land(k, 'p-5', 'a', sp('pj-z', 'z1'), '-1', 32, { size: 30, from: C.violetD }); land(k, 'p-5', 'b', sp('pj-z', 'z2'), '2', 32, { size: 30, from: C.violetD, silent: true });
  slotA('p-5', 'r', POP(k, 34));
  L('p-6', R`$u_1 \to 3u_1:\ \ \dfrac{y\cdot 3u_1}{3u_1\cdot 3u_1}\,3u_1 = \dfrac{9}{9}\cdot\dfrac{y\cdot u_1}{u_1\cdot u_1}\,u_1$`, { x: X0, y: Y6, size: 38, a: A(k, 37) });
  say(k, [[0, '只留一根 u₁'], [1, '它伸缩出一整条线，叫 L'], [3.5, 'y 在这条线上的影子是哪一根？'],
    [4, '在线上挑一点 c 倍的 u₁，从它连到 y'], [7.5, '我们想把 y 拆成两段：一段躺在线上，一段和线垂直'],
    [11, '垂直的条件写出来'], [12.6, '把括号拆开'], [17.5, '解出来，c 只有一个：和刚才算 c₁ 的式子一样，等于 2'],
    [20, '滑回 c 等于 2，连线正好垂直'], [24, '这一段就叫 y 在 L 上的正交投影'], [26, 'y 的影子是 4、2'],
    [29, '剩下的 z 是负 1、2'], [30.6, 'z 的长度就是 y 到这条线的距离'], [34, '算出来是根号 5'],
    [37, '换一根方向向量，比如 3 倍的 u₁？上下各多一个 9，约掉：影子只跟直线有关']]);
  frame();
}

/** 9.2.4 标准正交：缩成长度 1，权重就是内积 */
function onb(t, k, s) {
  pre(t, s, 4);
  const sh = ease.inOutCubic(seg(k, Q(2.5) - 1.6, Q(2.5))), f = lerp(1, 1 / Math.sqrt(5), sh);
  const ca = A(k, 1) * GA;
  if (ca > 0) { const o = P2(0, 0); ctx.save(); ctx.globalAlpha = ca * 0.9; ctx.setLineDash([8, 8]); ctx.strokeStyle = C.ink2; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(o[0], o[1], SC, 0, 6.283); ctx.stroke(); ctx.restore(); }
  vArrow([0, 0], U1.map(v => v * f), C.cyan, 1, 1, 7); vArrow([0, 0], U2.map(v => v * f), C.violet, 1, 1, 7);
  cue('n-sh', 'whoosh', sh > 0 && sh < 0.2);
  labU1(1 - A(k, 1)); labU2(1 - A(k, 1));
  { const p = P2(1.45, -0.85); plate('n-q1', R`$q_1$`, p[0], p[1], C.cyanD, A(k, 3)); }
  { const p = P2(-1.35, 1.25); plate('n-q2', R`$q_2$`, p[0], p[1], C.violetD, A(k, 3)); }
  baseY(k, 1);
  const Y1 = 290, Y2 = 400, Y3 = 555, Y4 = 665, Y5 = 770, Y6 = 865;
  L('n-1', R`$q_1 = \dfrac{u_1}{${NR('u_1')}} = \dfrac{1}{\sqrt5}\begin{bmatrix}${hc('a', '2')}\\${hc('b', '1')}\end{bmatrix},\quad q_2 = \dfrac{1}{\sqrt5}\begin{bmatrix}${hc('c', '-1')}\\${hc('d', '2')}\end{bmatrix}$`, { x: X0, y: Y1, a: A(k, 2.5) });
  L('n-2', R`$q_1\cdot q_1 = q_2\cdot q_2 = 1,\quad q_1\cdot q_2 = 0$`, { x: X0, y: Y2, a: A(k, 6.5) });
  lterm('n-t', '标准正交基', 'orthonormal basis', X0, 465, A(k, 8));
  L('n-3', R`$c_j = \dfrac{y\cdot q_j}{${hc('d', R`q_j\cdot q_j`)}} = y\cdot q_j$`, { x: X0, y: Y3, size: 48, a: A(k, 12) });
  slotHL('n-3', 'd', C.gold, A(k, 13.5) * 0.45);
  const K4 = 18, K6 = 25;
  L('n-4', R`$y\cdot q_1 = \dfrac{${hc('a', '3')}\cdot ${hc('c', '2')} + ${hc('b', '4')}\cdot ${hc('d', '1')}}{\sqrt5}${hc('r', R` = \dfrac{10}{\sqrt5} = 2\sqrt5`)}$`, { x: X0, y: Y4, size: 38, a: FI(k, K4) });
  land(k, 'n-4', 'a', sp('ly', 'y1'), '3', K4, { size: 32, from: C.goldD }); land(k, 'n-4', 'b', sp('ly', 'y2'), '4', K4, { size: 32, from: C.goldD, silent: true });
  land(k, 'n-4', 'c', sp('n-1', 'a'), '2', K4 + 2.4, { size: 44, from: C.cyanD }); land(k, 'n-4', 'd', sp('n-1', 'b'), '1', K4 + 2.4, { size: 44, from: C.cyanD, silent: true });
  slotA('n-4', 'r', POP(k, K4 + 4.6));
  L('n-4b', R`$y\cdot q_2 = \dfrac{${hc('a', '3')}\cdot(${hc('c', '-1')}) + ${hc('b', '4')}\cdot ${hc('d', '2')}}{\sqrt5}${hc('r', R` = \dfrac{5}{\sqrt5} = \sqrt5`)}$`, { x: X0, y: Y5, size: 38, a: FI(k, K6) });
  land(k, 'n-4b', 'a', sp('ly', 'y1'), '3', K6, { size: 32, from: C.goldD }); land(k, 'n-4b', 'b', sp('ly', 'y2'), '4', K6, { size: 32, from: C.goldD, silent: true });
  land(k, 'n-4b', 'c', sp('n-1', 'c'), '-1', K6 + 2.4, { size: 44, from: C.violetD }); land(k, 'n-4b', 'd', sp('n-1', 'd'), '2', K6 + 2.4, { size: 44, from: C.violetD, silent: true });
  slotA('n-4b', 'r', POP(k, K6 + 4.6));
  L('n-5', R`$y = 2\sqrt5\,q_1 + \sqrt5\,q_2$`, { x: X0, y: Y6, a: A(k, 32.5) });
  say(k, [[0, '再省一步：把两根基向量都缩成长度 1'], [2.5, '各除以自己的长度根号 5，得到 q₁、q₂'],
    [6.5, '两两垂直，每根长度又都是 1'], [8, '这叫标准正交基'], [12, '权重公式的分母变成 1'], [13.5, '权重就是一个内积，连除法都省了'],
    [K4 - 1.7, '代数字：y 点 q₁'], [K4 + 4.6, '等于 2 倍根号 5'], [K6 - 1.7, 'y 点 q₂'], [K6 + 4.6, '等于根号 5'],
    [32.5, '这两个数就是 y 在 q₁、q₂ 这副坐标轴上的坐标']]);
  frame();
}

/** 9.2.5 正交矩阵：UᵀU = I，U⁻¹ = Uᵀ，保内积 → 保长度保角度 */
function omat(t, k, s) {
  pre(t, s, 5);
  const ph = Math.atan2(1, 2);
  const rt = ease.inOutCubic(seg(k, Q(37) - 3, Q(37)));
  const M = [[Math.cos(ph * rt), -Math.sin(ph * rt)], [Math.sin(ph * rt), Math.cos(ph * rt)]];
  const qa = A(k, 35) * GA;
  gridM(M, qa);
  cue('m-rot', 'whoosh', rt > 0 && rt < 0.15);
  const e1 = [M[0][0], M[1][0]], e2 = [M[0][1], M[1][1]];
  const s5 = Math.sqrt(5);
  vArrow([0, 0], [2 / s5, 1 / s5], C.cyan, 1 - qa, 1, 7); vArrow([0, 0], [-1 / s5, 2 / s5], C.violet, 1 - qa, 1, 7);
  vArrow([0, 0], e1, C.cyan, qa, 1, 7); vArrow([0, 0], e2, C.violet, qa, 1, 7);
  { const p = P2(1.45, -0.85); plate('n-q1', R`$q_1$`, p[0], p[1], C.cyanD, 1 - A(k, 34)); }
  { const p = P2(-1.35, 1.25); plate('n-q2', R`$q_2$`, p[0], p[1], C.violetD, 1 - A(k, 34)); }
  const Yr = [M[0][0] * 3 + M[0][1] * 4, M[1][0] * 3 + M[1][1] * 4];
  vArrow([0, 0], Y, C.gold, 1 - 0.6 * qa, 1); labY(1 - A(k, 34));
  if (k >= Q(37) - 3) vArrow([0, 0], Yr, C.goldD, GA, 1, 7);
  { const p = P2(Yr[0] - 1.6, Yr[1] + 0.55); plate('m-ly', `$${NR('Uy')} = ${Math.hypot(...Yr).toFixed(2)}$`, p[0], p[1], C.goldD, (k >= Q(37) - 3 ? 1 : 0) * GA, 28); }
  const Y1 = 280, Y2 = 395, Y3 = 500, Y4 = 770, Y5 = 895;
  L('m-1', R`$U = \begin{bmatrix} q_1 & q_2 \end{bmatrix} = \dfrac{1}{\sqrt5}\begin{bmatrix} ${hc('a', '2')} & ${hc('c', '-1')} \\ ${hc('b', '1')} & ${hc('d', '2')} \end{bmatrix}$`, { x: X0, y: Y1, a: A(k, 0.5) });
  L('m-2', R`$U^{\mathsf T}U = \begin{bmatrix} q_1\cdot q_1 & q_1\cdot q_2 \\ q_2\cdot q_1 & q_2\cdot q_2 \end{bmatrix} = \begin{bmatrix} 1 & 0 \\ 0 & 1 \end{bmatrix}$`, { x: X0, y: Y2, size: 38, a: A(k, 3.5) });
  lterm('m-t', '正交矩阵', 'orthogonal matrix', 400, Y3, A(k, 9));
  L('m-3', R`$U^{-1} = U^{\mathsf T}$`, { x: X0, y: Y3, size: 46, a: A(k, 13) });
  keyBox('m-3', A(k, 13.6) * GA);
  const KA = 18, KB = 24;
  L('m-n1', R`$Uy = \dfrac{1}{\sqrt5}\begin{bmatrix} ${hc('a', '2')}\cdot ${hc('y', '3')} + (${hc('c', '-1')})\cdot ${hc('z', '4')} \\ ${hc('b', '1')}\cdot ${hc('w', '3')} + ${hc('d', '2')}\cdot ${hc('v', '4')} \end{bmatrix}${hc('r', R` = \dfrac{1}{\sqrt5}\begin{bmatrix} 2 \\ 11 \end{bmatrix}`)}$`, { x: X0, y: 595, size: 34, a: FI(k, KA) });
  land(k, 'm-n1', 'a', sp('m-1', 'a'), '2', KA, { size: 44, from: C.cyanD }); land(k, 'm-n1', 'b', sp('m-1', 'b'), '1', KA, { size: 44, from: C.cyanD, silent: true });
  land(k, 'm-n1', 'c', sp('m-1', 'c'), '-1', KA, { size: 44, from: C.violetD, silent: true }); land(k, 'm-n1', 'd', sp('m-1', 'd'), '2', KA, { size: 44, from: C.violetD, silent: true });
  land(k, 'm-n1', 'y', sp('ly', 'y1'), '3', KA + 2.4, { size: 32, from: C.goldD }); land(k, 'm-n1', 'w', sp('ly', 'y1'), '3', KA + 2.4, { size: 32, from: C.goldD, silent: true });
  land(k, 'm-n1', 'z', sp('ly', 'y2'), '4', KA + 2.4, { size: 32, from: C.goldD, silent: true }); land(k, 'm-n1', 'v', sp('ly', 'y2'), '4', KA + 2.4, { size: 32, from: C.goldD, silent: true });
  slotA('m-n1', 'r', POP(k, KA + 4.6));
  L('m-n2', R`$${NR('Uy')}^2 = \dfrac{2^2 + 11^2}{5} = 25 = ${hc('a', '3')}^2 + ${hc('b', '4')}^2 = ${NR('y')}^2$`, { x: X0, y: 690, size: 34, a: A(k, KB) });
  land(k, 'm-n2', 'a', sp('ly', 'y1'), '3', KB + 2, { size: 32, from: C.goldD }); land(k, 'm-n2', 'b', sp('ly', 'y2'), '4', KB + 2, { size: 32, from: C.goldD, silent: true });
  L('m-4', R`$(Ux)\cdot(Uw) = (Ux)^{\mathsf T}(Uw) = x^{\mathsf T}\,${hc('i', R`U^{\mathsf T}U`)}\,w = x\cdot w$`, { x: X0, y: Y4, size: 36, a: A(k, 29) });
  slotHL('m-4', 'i', C.gold, A(k, 30.5) * 0.45);
  L('m-5', R`$${NR('Ux')} = ${NR('x')},\quad \text{夹角也不变}$`, { x: X0, y: Y4 + 75, size: 36, a: A(k, 33) });
  say(k, [[0, '把 q₁、q₂ 排成一个矩阵 U'], [3.5, 'U 转置乘 U：每个格子正好是两根列的内积'], [6.5, '自己点自己是 1，不同的点是 0：单位矩阵'],
    [9, '列标准正交的方阵叫正交矩阵，名字有点坑，其实是“标准正交”'], [13, 'U 是方阵，UᵀU 等于 I，按可逆矩阵定理，U 的逆就是 U 转置'],
    [15, '求逆矩阵？转个置就完了，计算机最爱'], [KA - 1.7, '拿 y 试试：U 乘 y'], [KA + 4.6, '算出来是根号 5 分之 2、11'],
    [KB, '长度的平方：4 加 121，除以 5，等于 25'], [KB + 2.2, '正好是 3² 加 4²：长度没变'],
    [29, '换成别的向量也一样：内积写成行乘列，中间碰出单位矩阵'], [31, '所以乘 U 前后，内积完全不变'],
    [33, '长度是自己点自己，夹角靠内积算，所以长度和夹角都不变'],
    [34.5, '看图：U 把整张网格转了一个角度'], [37, 'y 跟着转过去，长度还是 5：只转不拉，不会变形']]);
  frame();
}

const EP_SCENES = { hook, title, oset, wts, proj, onb, omat };
const EP_CONT = new Set(['wts', 'proj', 'onb', 'omat']);
const EP_FADE = new Set(['hook>title', 'title>oset']);
const EP_NOPANEL = new Set(Object.keys(EP_SCENES));
const EP_KPOF = { oset: 1, wts: 2, proj: 3, onb: 4, omat: 5 };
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
