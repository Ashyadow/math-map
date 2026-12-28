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
// 9.4 格拉姆-施密特与 QR —— 一个例子贯穿到底（接着 9.3 的数）：
//   x₁ = [1,2,2]，x₂ = [3,3,0]，x₃ = [5,1,1]（歪的三根）→ v₁ = [1,2,2]，v₂ = [2,1,−2]，v₃ = [2,−2,1]（两两垂直，长度都是 3）
//   A = [x₁ x₂ x₃] = QR，Q = (1/3)[v₁ v₂ v₃]，R = [[3,3,3],[0,3,3],[0,0,3]]
const EPNO = '9.4';
const KPN = { 1: ['格拉姆-施密特正交化', 'Gram–Schmidt Process'], 2: ['QR 分解', 'QR Factorization'] };
const TZH = '9.4 格拉姆-施密特与 QR', TEN = 'The Gram–Schmidt Process & QR', TSAY = '9.4，格拉姆-施密特与 QR';
const X1 = [1, 2, 2], X2 = [3, 3, 0], X3 = [5, 1, 1], V1 = X1, V2 = [2, 1, -2], V3 = [2, -2, 1];
const U1 = V1, U2 = V2, O3 = [0, 0, 0];
const add3 = (a, b) => a.map((v, i) => v + b[i]), mul3 = (c, a) => a.map(v => v * c), lerp3 = (a, b, u) => a.map((v, i) => lerp(v, b[i], u));
// ── 3D：数学坐标 (x1,x2,x3) → 世界 (x1, x3 向上, −x2)；镜头随全片时间慢慢转（换幕时不跳）
let CAM = null, CAMX = 0, ZOOM = null;
function cam93(t, o = {}) {
  if (ZOOM) o = { ...ZOOM, ...o };
  if (window.__CAMO) o = { ...o, ...window.__CAMO };
  return camera3d({ W: 1920, H: 1080, pitch: o.pitch ?? 0.3, yaw: (o.yaw ?? -0.2) + 0.2 * Math.sin(t / 19), dist: 30,
    focal: o.f ?? 2900, target: M(o.target ?? [2.3, 1.6, 0.3]), cx: (o.cx ?? 1400) + CAMX, cy: o.cy ?? 560 });
}
const p3 = P => pr(CAM, P);
function axes93(a) {
  if (a <= 0.001) return;
  const T = [5.8, 4.2, 3.2];
  [[[-1, 0, 0], [T[0], 0, 0]], [[0, -1.5, 0], [0, T[1], 0]], [[0, 0, -2.4], [0, 0, T[2]]]].forEach(([p, q]) => inkLine(p3(p), p3(q), 4, C.ink, a * 0.8));
  for (let ax = 0; ax < 3; ax++) for (let i = 1; i <= Math.floor(T[ax] - 0.3); i++) { const P = [0, 0, 0]; P[ax] = i; const p = p3(P); ctx.save(); ctx.globalAlpha = a * 0.8; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, 6.283); ctx.fill(); ctx.restore(); }
  [['$x_1$', [T[0] + 0.45, 0, 0]], ['$x_2$', [0, T[1] + 0.45, 0]], ['$x_3$', [0, 0, T[2] + 0.4]]].forEach(([s, P], i) => { const p = p3(P), o = [[0, 0], [-34, 10], [-30, 0]][i]; put('ax' + i, s, { x: p[0] + o[0], y: p[1] + o[1], size: 34, color: C.ink, a, anchor: 'c', extra: LB }); });
}
/** 平面 W：u₁、u₂ 张成的一块平行四边形（g < 1 时从原点长出来） */
function planeW(a, g = 1) {
  if (a <= 0.001 || g <= 0) return;
  const S0 = -0.25, S1 = 1.6;
  const cs = [[S0, S0], [S1, S0], [S1, S1], [S0, S1]].map(([s, u]) => p3(add3(mul3(s * g, U1), mul3(u * g, U2))));
  ctx.save(); ctx.globalAlpha = a * 0.3; ctx.fillStyle = C.cyan; ctx.beginPath(); cs.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = a * 0.25; ctx.strokeStyle = C.cyanD; ctx.lineWidth = 1.2; ctx.beginPath();
  for (let i = 0; i <= 4; i++) { const s = lerp(S0, S1, i / 4) * g; const p = p3(add3(mul3(s, U1), mul3(S0 * g, U2))), q = p3(add3(mul3(s, U1), mul3(S1 * g, U2))); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); const r = p3(add3(mul3(S0 * g, U1), mul3(s, U2))), w = p3(add3(mul3(S1 * g, U1), mul3(s, U2))); ctx.moveTo(r[0], r[1]); ctx.lineTo(w[0], w[1]); }
  ctx.stroke();
  ctx.globalAlpha = a; ctx.strokeStyle = C.cyanD; ctx.lineWidth = 2.5; ctx.beginPath(); cs.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); ctx.restore();
  cs.forEach(p => { ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.cyanD; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); });
  const lp = p3(add3(mul3(S1 * g, U1), mul3(S0 * g, U2)));
  put('w-W', '$W$', { x: lp[0] - 34, y: lp[1] + 6, size: 46, color: C.cyanD, a: a * (g >= 1 ? 1 : 0), anchor: 'c', extra: LB });
}
function arr3(P, Q, fill, a = 1, prog = 1, w = 7) { if (a <= 0.001 || prog <= 0.001) return; const p = p3(P), q0 = p3(Q); arrow(p, [lerp(p[0], q0[0], prog), lerp(p[1], q0[1], prog)], fill, w, a); }
function dash3(P, Q, col, a = 1, w = 3) { dashed(p3(P), p3(Q), col, w, a); }
function dot3d(P, fill, a = 1, r = 8) { const p = p3(P); dot2(p[0], p[1], fill, a, r); }
function rightMark3(at, d1, d2, a = 1, s = 0.32) {
  if (a <= 0.001) return;
  const n = v => { const l = Math.hypot(...v); return v.map(x => x / l * s); }, e1 = n(d1), e2 = n(d2);
  const p = p3(add3(at, e1)), q = p3(add3(add3(at, e1), e2)), r = p3(add3(at, e2));
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink2; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); ctx.restore();
}
/** 3D 里的牌子：贴在点 P 旁边（dx, dy 像素偏移），有引线 */
function tag3(key, html, P, dx, dy, col, a, size = 30) {
  if (a <= 0.001) { hide(key); return; }
  const p = p3(P), o0 = p3([0, 0, 0]);
  if (Math.abs(dx) > 25 && Math.abs(p[0] - o0[0]) > 30) dx = Math.abs(dx) * Math.sign(p[0] - o0[0]);
  const x = p[0] + dx, y = p[1] + dy;
  if (Math.hypot(dx, dy) > 70) { ctx.save(); ctx.globalAlpha = a * 0.8; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(x, y); ctx.stroke(); ctx.restore(); }
  plate(key, html, x, y, col, a, size);
}
const v3 = (n, v, cl) => R`${n}=\begin{bmatrix}${v.map((x, i) => cl ? hc(cl + (i + 1), x) : x).join('\\\\')}\end{bmatrix}`;
function scene3(t, a = 1) { CAM = cam93(t); axes93(a); planeW(a); }

function pre3(t, s, kp) { if (!s || !['qr1', 'qr2'].includes(s.id)) ZOOM = null; bgManga(); grp(t, s, kp); head2(kp); CAMX = 0; CAM = cam93(t); axes93(1); }
// ── 牌子
const labX1 = a => tag3('lx1', '$' + v3('x_1', X1, 'p') + '$', X1, 105, -15, C.goldD, a);
const labX2 = a => tag3('lx2', '$' + v3('x_2', X2, 'q') + '$', X2, 40, 100, C.goldD, a);
const labX3 = a => tag3('lx3', '$' + v3('x_3', X3, 'r') + '$', X3, 95, -40, C.goldD, a);
const labV1 = a => tag3('lv1', '$' + v3('v_1', V1, 'a') + '$', V1, 105, -15, C.cyanD, a);
const labV2 = (a, P = V2) => tag3('lv2', '$' + v3('v_2', V2, 'b') + '$', P, 40, 70, C.violetD, a);
const labV3 = (a, P = V3) => tag3('lv3', '$' + v3('v_3', V3, 'c') + '$', P, 100, 92, C.greenD, a);
const small = (key, tex, P, dx, dy, col, a) => tag3(key, '$' + tex + '$', P, dx, dy, col, a, 28);

// ════════════════════════════════════════════════════════════════
/** Hook：三根歪的箭头 → 扶正成两两垂直 */
function hook(t, k) {
  ZOOM = null;
  bgManga();
  const MV = 10, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  CAMX = lerp(-420, 0, mv); CAM = cam93(t);
  axes93(ease.outCubic(seg(k, 0, 0.4)));
  const p1 = RV(k, 0.6, 1.2), p2 = RV(k, 1.6, 1.2), p3_ = RV(k, 2.6, 1.2);
  cue('hk1', 'whoosh', p1 > 0 && p1 < 0.3); cue('hk2', 'whoosh', p2 > 0 && p2 < 0.3); cue('hk3', 'whoosh', p3_ > 0 && p3_ < 0.3);
  // 扶正：x₂ → v₂，x₃ → v₃，颜色从金色变成蓝紫绿
  const f = ease.inOutCubic(seg(k, Q(6), Q(6) + 2.2));
  cue('hk-f', 'rumble', f > 0 && f < 0.2);
  const mix = (c1, c2, u) => u < 0.5 ? c1 : c2;
  arr3(O3, X1, mix(C.gold, C.cyan, f), 1, p1);
  arr3(O3, lerp3(X2, V2, f), mix(C.gold, C.violet, f), 1, p2);
  arr3(O3, lerp3(X3, V3, f), mix(C.gold, C.green, f), 1, p3_);
  const rm = POP(k, 8.2); if (rm) { const a = Math.min(1, rm); rightMark3(O3, V1, V2, a, 0.45); rightMark3(O3, V1, V3, a, 0.45); rightMark3(O3, V2, V3, a, 0.45); }
  cue('hk-rm', 'ding', rm > 0 && k < Q(8.2) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 330 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '随便给几根歪的箭头', { x: 168, y: 330, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `怎么把它们<span class="hk-key" style="color:${C.orangeD}">扶正</span>成两两垂直？`, { x: 168, y: 426, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '三根歪箭头'], [3.4, '张成整个空间，可互相不垂直'], [6, '垂直的基算权重最省事'],
    [8.2, '能把它们扶正吗？'], [MV, '一步一步算，不靠猜']]);
  frame();
}

/** 9.4.1 第一步：v₁ = x₁，v₂ = x₂ 减去它在 v₁ 方向上的影子 */
function gs1(t, k, s) {
  pre3(t, s, 1);
  const p1 = RV(k, 0.4, 1.2), p2 = RV(k, 1.6, 1.2), p3_ = RV(k, 2.8, 1.2);
  cue('g1', 'whoosh', p1 > 0 && p1 < 0.3); cue('g2', 'whoosh', p2 > 0 && p2 < 0.3); cue('g3', 'whoosh', p3_ > 0 && p3_ < 0.3);
  const xa = 1 - 0.65 * A(k, 5);                       // 讲第二根时，x₃ 先变淡
  arr3(O3, X3, C.gold, xa * GA, p3_); labX3(A(k, 3.2) * xa * GA);
  // x₁ 直接当 v₁：颜色换成青色
  const c1 = A(k, 5);
  arr3(O3, X1, c1 > 0.5 ? C.cyan : C.gold, 1, p1);
  labX1(A(k, 0.8) * (1 - c1)); labV1(c1);
  arr3(O3, X2, C.gold, 1, p2); labX2(A(k, 2.0));
  // v₁ 所在的直线；x₂ 往直线上落一根垂线，落点就是影子
  const ln = A(k, 7) * GA; if (ln > 0) dash3(mul3(-0.4, V1), mul3(1.9, V1), C.cyanD, ln, 2.5);
  const dp = RV(k, 8.5, 1.2) * GA; if (dp > 0) { dash3(X2, lerp3(X2, V1, dp), C.goldD, 1 * GA, 3); }
  const sh = POP(k, 9.5) * GA; if (sh) { dot3d(V1, C.green, Math.min(1, sh), 9); rightMark3(V1, add3(X2, mul3(-1, V1)), mul3(-1, V1), Math.min(1, sh), 0.35); }
  cue('g-sh', 'ding', sh > 0 && k < Q(9.5) + 0.3);
  // v₂：从影子指向 x₂ 的尖，再平移回原点
  const pv = RV(k, 32.8, 1.2) * GA, sl = ease.inOutCubic(seg(k, Q(35), Q(35) + 2.0));
  const base = lerp3(V1, O3, sl);
  arr3(base, add3(base, V2), C.violet, GA, pv, 7); cue('g-v2', 'whoosh', pv > 0 && pv < 0.3);
  labV2(A(k, 36.5) * GA);
  const rm = POP(k, 41) * GA; if (rm) rightMark3(O3, V1, V2, Math.min(1, rm), 0.45); cue('g-rm', 'ding', rm > 0 && k < Q(41) + 0.3);
  const Y1 = 290, Y2 = 395, Y3 = 510, Y4 = 650, Y5 = 890;
  L('g-1', R`$v_1 = x_1$`, { x: X0, y: Y1, size: 46, a: A(k, 5) });
  L('g-2', R`$v_2 = x_2 - \dfrac{x_2\cdot v_1}{v_1\cdot v_1}\,v_1$`, { x: X0, y: Y2, size: 44, a: A(k, 11) });
  const K = 14.5;
  L('g-3', R`$\dfrac{x_2\cdot v_1}{v_1\cdot v_1} = \dfrac{${hc('a', '3')}\cdot${hc('d', '1')} + ${hc('b', '3')}\cdot${hc('e', '2')} + ${hc('c', '0')}\cdot${hc('f', '2')}}{${hc('g', '1')}^2+${hc('h', '2')}^2+${hc('i', '2')}^2}${hc('r', R` = \dfrac{9}{9} = 1`)}$`, { x: X0, y: Y3, size: 40, a: FI(k, K) });
  land(k, 'g-3', 'a', sp('lx2', 'q1'), '3', K, { size: 30, from: C.goldD }); land(k, 'g-3', 'b', sp('lx2', 'q2'), '3', K, { size: 30, from: C.goldD, silent: true }); land(k, 'g-3', 'c', sp('lx2', 'q3'), '0', K, { size: 30, from: C.goldD, silent: true });
  land(k, 'g-3', 'd', sp('lv1', 'a1'), '1', K + 2.4, { size: 30, from: C.cyanD }); land(k, 'g-3', 'e', sp('lv1', 'a2'), '2', K + 2.4, { size: 30, from: C.cyanD, silent: true }); land(k, 'g-3', 'f', sp('lv1', 'a3'), '2', K + 2.4, { size: 30, from: C.cyanD, silent: true });
  land(k, 'g-3', 'g', sp('lv1', 'a1'), '1', K + 4.8, { size: 30, from: C.cyanD }); land(k, 'g-3', 'h', sp('lv1', 'a2'), '2', K + 4.8, { size: 30, from: C.cyanD, silent: true }); land(k, 'g-3', 'i', sp('lv1', 'a3'), '2', K + 4.8, { size: 30, from: C.cyanD, silent: true });
  slotA('g-3', 'r', POP(k, K + 6.6));
  const gT = { a: P_('3'), b: P_('3'), c: P_('0'), p: V_('1'), q: V_('2'), r: V_('2') };
  const g0 = { T: 24, skip: true, tok: gT, f: h => R`\begin{bmatrix}${h.a}\\${h.b}\\${h.c}\end{bmatrix} - \begin{bmatrix}${h.p}\\${h.q}\\${h.r}\end{bmatrix}` };
  L('gc0', `$v_2 = ${hc('R', mkTx(g0))}$`, { x: X0, y: 638, size: 34, a: FI(k, 26.4) });
  ['a', 'b', 'c'].forEach((c, i) => land(k, 'gc0', c, sp('lx2', 'q' + (i + 1)), gT[c], 26.4, { size: 30, silent: i > 0 }));
  ['p', 'q', 'r'].forEach((c, i) => land(k, 'gc0', c, sp('lv1', 'a' + (i + 1)), gT[c], 26.4, { size: 30, silent: true }));
  const gR = slots('gc0', 'R')[0], gX = gR ? gR.x - gR.w / 2 - 40 : 200;
  mvChain(k, 'gc', [g0, { T: 31.4, x: gX, y: 780, tok: gT, f: h => R`\begin{bmatrix}${h.a}-${h.p}\\${h.b}-${h.q}\\${h.c}-${h.r}\end{bmatrix}`, br: [0, 3], ops: [0, 0, 0] }], { size: 34 });
  put('g-4r', R`$= \begin{bmatrix}2\\1\\-2\end{bmatrix}$`, { x: gX + 225, y: 780, size: 34, color: C.violetD, a: A(k, 32.8) });
  L('g-5', R`$v_1\cdot v_2 = 1\cdot2 + 2\cdot1 + 2\cdot(-2) = 0$`, { x: X0, y: Y5, size: 40, a: A(k, 40) });
  say(k, [[0, '主角：三根歪箭头 x₁、x₂、x₃'], [2.8, 'x₁ 是 1、2、2，x₂ 是 3、3、0，x₃ 是 5、1、1'],
    [5, '第一根不用动，直接留下，叫 v₁'], [7, '第二根 x₂ 要和 v₁ 垂直，那就把它“靠着 v₁ 的那部分”减掉'],
    [8.5, '从 x₂ 的尖往 v₁ 这条线落一根垂线'], [9.5, '落点就是 x₂ 在这条线上的影子'], [11, '影子等于权重乘 v₁：权重是 x₂ 点 v₁，除以 v₁ 点 v₁'],
    [K - 1.7, '代数字：分子是 x₂ 点 v₁'], [K + 4.8, '分母是 v₁ 点 v₁'], [K + 6.6, '9 比 9，权重是 1'],
    [22.6, 'x₂ 减掉影子：影子就是 1 倍的 v₁'], [28, '对应的数相减'], [32.8, '剩下 2、1、负 2'],
    [35, '把它挪回原点，这就是 v₂'], [40, '点一下：1 乘 2，2 乘 1，2 乘负 2'], [41, '等于 0，v₁ 和 v₂ 垂直了']]);
  frame();
}

/** 9.4.1 第二步：v₃ = x₃ 减去它在平面 Span{v₁, v₂} 上的影子 */
function gs2(t, k, s) {
  pre3(t, s, 1);
  const g = ease.inOutCubic(seg(k, Q(1) - 1.0, Q(1) + 0.6)); planeW(g > 0 ? GA : 0, g);
  arr3(O3, V1, C.cyan, 1); labV1(1);
  arr3(O3, V2, C.violet, 1); labV2(1);
  rightMark3(O3, V1, V2, 1, 0.45);
  arr3(O3, X2, C.gold, 0.35 * GA); arr3(O3, X3, C.gold, 1); labX3(1);
  // 沿 v₁ 走 1 倍，再沿 v₂ 走 1 倍 → 影子 [3,3,0]（正好是 x₂ 的尖）
  const w1 = RV(k, 28, 1.2) * GA, w2 = RV(k, 29.5, 1.2) * GA;
  if (w1 > 0) arr3(O3, V1, C.cyan, GA, 1, 10);
  if (w2 > 0) arr3(V1, add3(V1, V2), C.violet, GA, w2, 7);
  cue('s-w2', 'whoosh', w2 > 0 && w2 < 0.3);
  const dp = RV(k, 4, 1.2) * GA; if (dp > 0) dash3(X3, lerp3(X3, X2, dp), C.goldD, GA, 3);
  const sh = POP(k, 5) * GA; if (sh) { dot3d(X2, C.green, Math.min(1, sh), 9); rightMark3(X2, V3, mul3(-1, X2), Math.min(1, sh), 0.35); }
  cue('s-sh', 'ding', sh > 0 && k < Q(5) + 0.3);
  const pv = RV(k, 42, 1.2) * GA, sl = ease.inOutCubic(seg(k, Q(44), Q(44) + 2.0));
  const base = lerp3(X2, O3, sl);
  arr3(base, add3(base, V3), C.green, GA, pv, 7); cue('s-v3', 'whoosh', pv > 0 && pv < 0.3);
  labV3(A(k, 45.5) * GA);
  const rm = POP(k, 49) * GA; if (rm) { rightMark3(O3, V1, V3, Math.min(1, rm), 0.45); rightMark3(O3, V2, V3, Math.min(1, rm), 0.45); }
  cue('s-rm', 'ding', rm > 0 && k < Q(49) + 0.3);
  const Y1 = 290, Y2 = 405, Y2b = 515, Y3 = 650, Y4 = 890;
  L('s-1', R`$v_3 = x_3 - \dfrac{x_3\cdot v_1}{v_1\cdot v_1}\,v_1 - \dfrac{x_3\cdot v_2}{v_2\cdot v_2}\,v_2$`, { x: X0, y: Y1, size: 40, a: A(k, 7) });
  const K = 11, K2 = 20;
  const wrow = (key, y, K0, lab, cl, nums, col) => {
    L(key, R`$\dfrac{x_3\cdot v_${lab}}{v_${lab}\cdot v_${lab}} = \dfrac{${hc('a', '5')}\cdot${hc('d', nums[0])} + ${hc('b', '1')}\cdot${hc('e', nums[1])} + ${hc('c', '1')}\cdot${nums[2][0] === '-' ? '(' + hc('f', nums[2]) + ')' : hc('f', nums[2])}}{${nums[0][0] === '-' ? '(' + hc('g', nums[0]) + ')' : hc('g', nums[0])}^2+${hc('h', nums[1])}^2+${nums[2][0] === '-' ? '(' + hc('i', nums[2]) + ')' : hc('i', nums[2])}^2}${hc('r', R` = \dfrac{9}{9} = 1`)}$`, { x: X0, y, size: 36, a: FI(k, K0) });
    land(k, key, 'a', sp('lx3', 'r1'), '5', K0, { size: 30, from: C.goldD }); land(k, key, 'b', sp('lx3', 'r2'), '1', K0, { size: 30, from: C.goldD, silent: true }); land(k, key, 'c', sp('lx3', 'r3'), '1', K0, { size: 30, from: C.goldD, silent: true });
    ['d', 'e', 'f'].forEach((c, i) => land(k, key, c, sp(cl[0], cl[1] + (i + 1)), nums[i], K0 + 2.4, { size: 30, from: col, silent: i > 0 }));
    ['g', 'h', 'i'].forEach((c, i) => land(k, key, c, sp(cl[0], cl[1] + (i + 1)), nums[i], K0 + 4.8, { size: 30, from: col, silent: i > 0 }));
    slotA(key, 'r', POP(k, K0 + 6.6));
  };
  wrow('s-2', Y2, K, '1', ['lv1', 'a'], ['1', '2', '2'], C.cyanD);
  wrow('s-2b', Y2b, K2, '2', ['lv2', 'b'], ['2', '1', '-2'], C.violetD);
  const sT = { a: P_('5'), b: P_('1'), c: P_('1'), p: V_('1'), q: V_('2'), r: V_('2'), u: T_('2'), v: T_('1'), w: T_('-2') };
  const s0 = { T: 31, skip: true, tok: sT, f: h => R`\begin{bmatrix}${h.a}\\${h.b}\\${h.c}\end{bmatrix} - \begin{bmatrix}${h.p}\\${h.q}\\${h.r}\end{bmatrix} - \begin{bmatrix}${h.u}\\${h.v}\\${h.w}\end{bmatrix}` };
  L('sc0', `$v_3 = ${hc('R', mkTx(s0))}$`, { x: X0, y: 638, size: 34, a: FI(k, 35.4) });
  ['a', 'b', 'c'].forEach((c, i) => land(k, 'sc0', c, sp('lx3', 'r' + (i + 1)), sT[c], 35.4, { size: 30, silent: i > 0 }));
  ['p', 'q', 'r'].forEach((c, i) => land(k, 'sc0', c, sp('lv1', 'a' + (i + 1)), sT[c], 35.4, { size: 30, silent: true }));
  ['u', 'v', 'w'].forEach((c, i) => land(k, 'sc0', c, sp('lv2', 'b' + (i + 1)), sT[c], 35.4, { size: 30, silent: true }));
  const sR = slots('sc0', 'R')[0], sX = sR ? sR.x - sR.w / 2 - 40 : 200;
  mvChain(k, 'sc', [s0, { T: 40.4, x: sX, y: 780, tok: { ...sT, w: T_('(-2)') }, f: h => R`\begin{bmatrix}${h.a}-${h.p}-${h.u}\\${h.b}-${h.q}-${h.v}\\${h.c}-${h.r}-${h.w}\end{bmatrix}`, br: [0, 5], ops: [0, 1, 0, 1, 0, 1] }], { size: 34 });
  put('s-3r', R`$= \begin{bmatrix}2\\-2\\1\end{bmatrix}$`, { x: sX + 312, y: 780, size: 34, color: C.greenD, a: A(k, 41.8) });
  L('s-4', R`$v_3\cdot v_1 = 2 - 4 + 2 = 0,\qquad v_3\cdot v_2 = 4 - 2 - 2 = 0$`, { x: X0, y: Y4, size: 38, a: A(k, 48) });
  say(k, [[0, '第三根 x₃：要和 v₁、v₂ 都垂直'], [1, 'v₁、v₂ 张成一块平面'], [4, '从 x₃ 的尖往平面落垂线'], [5, '落点是 x₃ 在平面上的影子'],
    [7, '平面上的影子：沿 v₁、v₂ 各投一次，加起来'], [K - 1.7, '代数字：x₃ 点 v₁'], [K + 4.8, '除以 v₁ 点 v₁'], [K + 6.6, '9 比 9，是 1'],
    [K2 - 1.7, 'v₂ 也这样算'], [K2 + 6.6, '也是 1'],
    [28, '先走一倍 v₁'], [29.5, '再走一倍 v₂，正好到影子'], [31.6, 'x₃ 减掉这两段影子'], [37, '对应的数相减'], [41.8, '剩下 2、负 2、1'], [44, '挪回原点，这就是 v₃'],
    [48, '和 v₁、v₂ 都点一下：都是 0，三根两两垂直']]);
  frame();
}

/** 9.4.1 为什么一定成功：垂直、张成不变、不会变成 0 */
function gsw(t, k, s) {
  pre3(t, s, 1);
  planeW(0.6 * GA);
  arr3(O3, V1, C.cyan, 1); labV1(1); arr3(O3, V2, C.violet, 1); labV2(1); arr3(O3, V3, C.green, 1); labV3(1);
  rightMark3(O3, V1, V2, 1, 0.45); rightMark3(O3, V1, V3, 1, 0.45); rightMark3(O3, V2, V3, 1, 0.45);
  // x₂ = v₁ + v₂、x₃ = v₁ + v₂ + v₃：沿 v 走回 x 的尖
  const w1 = RV(k, 13, 1.2) * GA, w2 = RV(k, 14.5, 1.2) * GA, w3 = RV(k, 16, 1.2) * GA;
  if (w1 > 0) { dash3(V1, lerp3(V1, X2, w1), C.violetD, GA, 3); }
  if (w2 > 0) { dash3(X2, lerp3(X2, X3, w2), C.greenD, GA, 3); }
  const xs = A(k, 14.5) * GA; if (xs) { dot3d(X2, C.gold, xs, 9); small('w-x2', 'x_2', X2, 60, 50, C.goldD, xs); }
  const xs3 = A(k, 16) * GA; if (xs3) { dot3d(X3, C.gold, xs3, 9); small('w-x3', 'x_3', X3, 70, -30, C.goldD, xs3); }
  const Y1 = 255, Y2 = 442, Y3 = 520, Y4 = 610, Y5 = 720, Y6 = 830;
  L('w-1', R`$v_k = x_k - \displaystyle\sum_{j<k}\dfrac{x_k\cdot v_j}{v_j\cdot v_j}\,v_j$`, { x: X0, y: Y1, size: 42, a: A(k, 0.5) });
  lterm('w-t', '格拉姆-施密特正交化', 'Gram–Schmidt process', X0, 350, A(k, 2));
  L('w-2', R`$v_k\cdot v_i = x_k\cdot v_i - \dfrac{x_k\cdot v_i}{v_i\cdot v_i}\,(v_i\cdot v_i) - 0 = 0\quad (i<k)$`, { x: X0, y: Y2, size: 38, a: A(k, 6) });
  L('w-3', R`$x_2 = v_1 + v_2,\qquad x_3 = v_1 + v_2 + v_3$`, { x: X0, y: Y3, size: 40, a: A(k, 13) });
  L('w-4', R`$\mathrm{Span}\{x_1, x_2, x_3\} = \mathrm{Span}\{v_1, v_2, v_3\}$`, { x: X0, y: Y4, size: 40, a: A(k, 18) });
  L('w-5', R`$\text{若 } v_3 = 0:\ \ x_3 = v_1 + v_2 \in \mathrm{Span}\{x_1, x_2\}$`, { x: X0, y: Y5, size: 38, a: A(k, 22) });
  L('w-6', R`$\Longrightarrow\ x_1, x_2, x_3\ \text{线性相关，矛盾}$`, { x: X0, y: Y6, size: 38, a: A(k, 25) });
  say(k, [[0, '每一根都这么做：减掉它在前面所有 v 上的影子'], [2, '这套流程叫格拉姆-施密特正交化'],
    [4, '为什么一定成功？第一，减完一定垂直：刚才两次点出来都是 0'], [6, '换成任何一根也一样：和 vᵢ 点一下，前两项抵消，其余的 v 本来就和 vᵢ 垂直'],
    [11, '第二，张成的空间没变'], [13, '每个 x 都能用 v 拼回来：沿着 v 走，正好回到 x 的尖'],
    [18, '反过来每个 v 也是 x 的组合，所以两组张成同一个空间'], [22, '第三，不会减成 0：假如 v₃ 是 0，x₃ 就落在 x₁、x₂ 的平面里'],
    [25, '可 x 们线性无关，矛盾；所以每一根 v 都不是 0']]);
  frame();
}

/** 9.4.2 QR：缩成长度 1 → A = QR */
function qr1(t, k, s) {
  { const z = ease.inOutCubic(seg(k, Q(4), Q(4) + 2.0)); ZOOM = { f: lerp(2900, 3700, z), cx: lerp(1400, 1330, z), cy: lerp(560, 600, z) }; }
  pre3(t, s, 2);
  const sc = 1 - (2 / 3) * ease.inOutCubic(seg(k, Q(4), Q(4) + 2.0));
  arr3(O3, X1, C.gold, 0.4); arr3(O3, X2, C.gold, 0.4); arr3(O3, X3, C.gold, 0.4);
  arr3(O3, mul3(sc, V1), C.cyan, 1); arr3(O3, mul3(sc, V2), C.violet, 1); arr3(O3, mul3(sc, V3), C.green, 1);
  cue('q-sc', 'whoosh', sc < 0.99 && sc > 0.9);
  const lv = 1 - A(k, 4), lq = A(k, 6);
  labV1(lv); labV2(lv); labV3(lv);
  small('q1', 'q_1', mul3(1 / 3, V1), 45, -45, C.cyanD, lq); small('q2', 'q_2', mul3(1 / 3, V2), 40, 50, C.violetD, lq); small('q3', 'q_3', mul3(1 / 3, V3), 55, -50, C.greenD, lq);
  rightMark3(O3, V1, V2, lq, 0.3); rightMark3(O3, V1, V3, lq, 0.3); rightMark3(O3, V2, V3, lq, 0.3);
  const Y1 = 290, Y2 = 400, Y3 = 600, Y4 = 800;
  L('r-1', R`$\|v_k\| = \sqrt{1 + 4 + 4} = 3,\qquad q_k = \tfrac13\,v_k$`, { x: X0, y: Y1, size: 42, a: A(k, 0.5) });
  L('r-2', R`$x_1 = ${hc('a', '3')}q_1,\quad x_2 = ${hc('b', '3')}q_1 + ${hc('c', '3')}q_2,\quad x_3 = ${hc('d', '3')}q_1 + ${hc('e', '3')}q_2 + ${hc('f', '3')}q_3$`, { x: X0, y: Y2, size: 38, a: A(k, 9) });
  L('r-3', R`$\underbrace{\begin{bmatrix}1&3&5\\2&3&1\\2&0&1\end{bmatrix}}_{A} = \underbrace{\tfrac13\begin{bmatrix}1&2&2\\2&1&-2\\2&-2&1\end{bmatrix}}_{Q}\underbrace{\begin{bmatrix}${hc('A', '3')}&${hc('B', '3')}&${hc('D', '3')}\\0&${hc('C', '3')}&${hc('E', '3')}\\0&0&${hc('F', '3')}\end{bmatrix}}_{R}$`, { x: X0, y: Y3, size: 40, a: FI(k, 16) });
  [['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D'], ['e', 'E'], ['f', 'F']].forEach(([s0, t0], i) => land(k, 'r-3', t0, sp('r-2', s0), '3', 16 + Math.floor(i / 2) * 0, { size: 38, from: C.ink, silent: i > 0 }));
  L('r-4', R`$A = QR$`, { x: X0, y: Y4, size: 54, a: A(k, 21) });
  lterm('r-t', 'QR 分解', 'QR factorization', 0, Y4, A(k, 22), 'r-4');
  say(k, [[0, '最后一步：三根 v 的长度都是 3'], [4, '各除以 3，缩成长度 1：标准正交基 q₁、q₂、q₃'],
    [9, '刚才的拼法乘个 3：每个 x 都是 q 的组合'], [13, '把系数一列一列排起来'],
    [16, '左边是 A，中间是 Q，右边这些系数是 R'], [21, 'A 等于 Q 乘 R'], [22, '这叫 QR 分解']]);
  frame();
}

/** 9.4.2 R = QᵀA，为什么是上三角 */
function qr2(t, k, s) {
  ZOOM = { f: 3700, cx: 1330, cy: 600 };
  pre3(t, s, 2);
  arr3(O3, X3, C.gold, 1); labX3(1);
  arr3(O3, mul3(1 / 3, V1), C.cyan, 1); arr3(O3, mul3(1 / 3, V2), C.violet, 1); arr3(O3, mul3(1 / 3, V3), C.green, 1);
  small('q1', 'q_1', mul3(1 / 3, V1), 45, -45, C.cyanD, 1); small('q2', 'q_2', mul3(1 / 3, V2), 40, 50, C.violetD, 1); small('q3', 'q_3', mul3(1 / 3, V3), 55, -50, C.greenD, 1);
  // x₃ 在 q₂ 方向上的影子 = 3q₂
  const ln = A(k, 6) * GA; if (ln > 0) dash3(mul3(-0.3, V2), mul3(1.5, V2), C.violetD, ln, 2.5);
  const dp = RV(k, 7, 1.2) * GA; if (dp > 0) dash3(X3, lerp3(X3, V2, dp), C.goldD, GA, 3);
  const sh = POP(k, 8) * GA; if (sh) { dot3d(V2, C.violet, Math.min(1, sh), 9); small('q-3q2', '3q_2', V2, 50, 60, C.violetD, Math.min(1, sh)); }
  cue('q-sh', 'ding', sh > 0 && k < Q(8) + 0.3);
  const Y1 = 290, Y2 = 400, Y3 = 520, Y4 = 660, Y5 = 820;
  L('t-1', R`$Q^{\mathsf T}Q = I\ \Longrightarrow\ Q^{\mathsf T}A = R,\qquad r_{jk} = q_j\cdot x_k$`, { x: X0, y: Y1, size: 40, a: A(k, 0.5) });
  const K = 6;
  L('t-2', R`$r_{23} = q_2\cdot x_3 = \tfrac13\,(2\cdot${hc('a', '5')} + 1\cdot${hc('b', '1')} - 2\cdot${hc('c', '1')}) = 3$`, { x: X0, y: Y2, size: 40, a: FI(k, K) });
  land(k, 't-2', 'a', sp('lx3', 'r1'), '5', K, { size: 30, from: C.goldD }); land(k, 't-2', 'b', sp('lx3', 'r2'), '1', K, { size: 30, from: C.goldD, silent: true }); land(k, 't-2', 'c', sp('lx3', 'r3'), '1', K, { size: 30, from: C.goldD, silent: true });
  L('t-3', R`$j > k:\ \ x_k \in \mathrm{Span}\{q_1,\dots,q_k\} \perp q_j\ \Longrightarrow\ r_{jk} = 0$`, { x: X0, y: Y3, size: 38, a: A(k, 12) });
  L('t-4', R`$R = \begin{bmatrix}${hc('d1', '3')}&3&3\\${hc('z1', '0')}&${hc('d2', '3')}&3\\${hc('z2', '0')}&${hc('z3', '0')}&${hc('d3', '3')}\end{bmatrix}$`, { x: X0, y: Y4, size: 40, a: A(k, 12) });
  const hz = A(k, 14) * GA; ['z1', 'z2', 'z3'].forEach(c => slotHL('t-4', c, C.cyan, hz * 0.45));
  lterm('t-t', '上三角', 'upper triangular', 0, Y4, A(k, 15), 't-4');
  L('t-5', R`$r_{kk} = q_k\cdot x_k = q_k\cdot v_k = \|v_k\| > 0$`, { x: X0, y: Y5, size: 40, a: A(k, 19) });
  const hd = A(k, 21) * GA; ['d1', 'd2', 'd3'].forEach(c => slotHL('t-4', c, C.gold, hd * 0.45));
  say(k, [[0, 'R 怎么直接算？Q 的列标准正交，Q 转置乘 Q 是单位矩阵'], [3, '所以两边左乘 Q 转置：R 等于 Q 转置乘 A，每个格子是 q 点 x'],
    [6, '比如第 2 行第 3 列：x₃ 点 q₂'], [8, '图上就是 x₃ 在 q₂ 方向上的影子：3 倍 q₂'],
    [12, '为什么下面全是 0？x₁ 只用到 q₁，和后面的 q 都垂直；x₂ 只用到 q₁、q₂'], [15, '所以 R 是上三角矩阵'],
    [19, '对角线呢？每个 x 里，除了自己那段 v，其他都和自己的 q 垂直，点出来正好是那段 v 的长度'], [21, '都是正数：这里全是 3']]);
  frame();
}

const EP_SCENES = { hook, title, gs1, gs2, gsw, qr1, qr2 };
const EP_CONT = new Set(['gs2', 'gsw', 'qr1', 'qr2']);
const EP_FADE = new Set(['hook>title', 'title>gs1']);
const EP_NOPANEL = new Set(Object.keys(EP_SCENES));
const EP_KPOF = { gs1: 1, gs2: 1, gsw: 1, qr1: 2, qr2: 2 };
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
