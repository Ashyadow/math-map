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
  cyan: '#7CC6EE', gold: '#E8C468', violet: '#A58BEA', orange: '#3B62E0', red: '#E5534B', green: '#4CC2A4',
  cyanD: '#2479BD', goldD: '#9C7618', greenD: '#1F8E73', orangeD: '#3B62E0', violetD: '#7A4FD6', redD: '#C93A33',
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
    const gx = lerp(gsx, t.x, e), gy = lerp(gsy, t.y, e) - (o.arc ?? 34) * Math.sin(Math.PI * e);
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
function say(k, lines, raw = false) {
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
  const m = new RegExp(EPNO.replace('.', '\\.') + '\\.(\\d)').exec(label || ''); if (!m) return;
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
  put(key, TM(zh), { x, y, size, weight: 900, color: C.ink, a, anchor });
  if (en) put(key + 'e', TM(en), { x, y: y + size * 0.95, size: size * 0.62, weight: 700, color: C.ink2, a, anchor });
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
// 2.2 矩阵方程 Ax = b —— 主线：A = [a₁ a₂] = [[1,2],[2,1]]，x = (1,2)，b = (5,4)；对比矩阵 M = [[1,2],[2,4]]
const EPNO = '2.2';
const KPN = { 1: ['矩阵与向量的乘积', 'The Matrix-Vector Product $A\\mathbf{x}$'], 2: ['矩阵方程的三种写法', 'Three Equivalent Forms of $A\\mathbf{x}=\\mathbf{b}$'], 3: ['行-向量规则', 'Row-Vector Rule'],
  4: ['$A\\mathbf{x}$ 的线性性质', 'Linearity of $A\\mathbf{x}$'], 5: ['列张成 $\\mathbb{R}^m$ 的等价条件', 'When the Columns Span $\\mathbb{R}^m$'] };
const SYS = [[1, 2, 5], [2, 1, 4]];
function clipGrid(fn) { ctx.save(); const p = gp(G.X[0], G.Y[1]), q = gp(G.X[1], G.Y[0]); ctx.beginPath(); ctx.rect(p[0], p[1], q[0] - p[0], q[1] - p[1]); ctx.clip(); fn(); ctx.restore(); }
const PC = [[C.cyan, C.cyanD], [C.gold, C.goldD], [C.violet, C.violetD]];
const V1 = [1, 2], V2 = [2, 1], BV = [5, 4], O2 = [0, 0];
const G = { ox: 1180, oy: 720, s: 95, X: [-1.6, 5.7], Y: [-2.4, 5.5] };
const gp = (x, y, g = G) => [g.ox + g.s * x, g.oy - g.s * y];
const add2 = (p, q, c = 1) => [p[0] + c * q[0], p[1] + c * q[1]];
const mul2 = (c, p) => [c * p[0], c * p[1]];
const sp = (key, cls) => { const s = slots(key, cls)[0]; return s ? [s.x, s.y] : null; };
const spOff = (key, cls, dx, dy) => { const p = sp(key, cls); return p ? [p[0] + dx, p[1] + dy] : null; };
/** 先复制一份：复制品在 [Q(T0), Q(T0)+d] 从原位平移到 (x1, y1)；飞行开始（Q(T1)−df）后很快淡掉，交给飞行 */
function copyGlide(k, key, html, o, x1, y1, T0, T1, df, d = 2.6) {
  df = SLOW(df); d = Math.max(d, 2.6); GAP(T0, 0, d);
  if (k < Q(T0)) { hide(key); return; }
  const u = ease.inOutCubic(seg(k, Q(T0), Q(T0) + d)), fo = 1 - seg(k, Q(T1) - df, Q(T1) - df + 0.3);
  if (fo <= 0) { hide(key); return; }
  pl(key, html, { ...o, x: lerp(o.x, x1, u), y: lerp(o.y, y1, u), a: fo });
  if (u > 0 && u < 1) cue(key + '-g', 'whoosh', k < Q(T0) + 0.3);
}
/** 复制品淡掉的同时，目标式子（括号、等号）接上 */
const takeA = (k, T1, df) => ease.outCubic(seg(k, Q(T1) - SLOW(df), Q(T1) - SLOW(df) + 0.3));

const cvt = (arr, cls) => `\\begin{bmatrix}${arr.map((v, i) => cls ? hc(cls + i, v) : v).join('\\\\')}\\end{bmatrix}`;
const bv1 = col(C.cyanD, '\\mathbf{a}_1'), bv2 = col(C.goldD, '\\mathbf{a}_2'), bb = col(C.redD, '\\mathbf{b}');
const W1 = s => col(C.orangeD, s);
/** 从镜头开头数，k0 之后的第一个小节第一拍 */
function DB(s, k0) { let bi = Math.round(Q(k0) / B - 1e-6); while (((s.n0 + bi) % 4 + 4) % 4) bi++; return bi * B; }
/** 连续画：从 k0 开始，nb 拍画完 */
const DR = (k, k0, nb = 2) => ease.inOutSine(seg(k, Q(k0), Q(k0) + nb * B));
// 左边的讲解在镜头末尾整块往左飞走（图留着，下一幕接上）
let LSH = 0;
const pl = (key, html, o) => put(key, html, { ...o, x: o.x + LSH });
function leftOut(k, s, d = 1.1) { const K = (s.t1 - s.t0) / UNIT, u = ease.inCubic(seg(k, K - d, K - 0.05)); LSH = -1100 * u; return u; }
const withL = fn => { ctx.save(); ctx.translate(LSH, 0); try { fn(); } finally { ctx.restore(); } };

// ── 平面坐标（只标刻度，不标 x₁、x₂：x₁、x₂ 留给权重）
function grid(a = 1, g = G) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.5;
  for (let i = Math.ceil(g.X[0]); i <= Math.floor(g.X[1]); i++) { if (!i) continue; const p = gp(i, g.Y[0], g), q = gp(i, g.Y[1], g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  for (let i = Math.ceil(g.Y[0]); i <= Math.floor(g.Y[1]); i++) { if (!i) continue; const p = gp(g.X[0], i, g), q = gp(g.X[1], i, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  ctx.restore();
  arrow(gp(g.X[0], 0, g), gp(g.X[1] + 0.15, 0, g), C.ink, 3, a); arrow(gp(0, g.Y[0], g), gp(0, g.Y[1] + 0.15, g), C.ink, 3, a);
  for (let i = -1; i <= 5; i++) { if (!i) continue; const p = gp(i, 0, g); put('gx' + i, '$' + i + '$', { x: p[0] + (i < 0 ? -8 : 0), y: p[1] + 26, size: 26, color: C.ink2, a, anchor: 'c' }); }
  for (let i = -2; i <= 5; i++) { if (!i) continue; const p = gp(0, i, g); put('gy' + i, '$' + i + '$', { x: p[0] - 22, y: p[1], size: 26, color: C.ink2, a, anchor: 'c' }); }
  put('g0', '$0$', { x: gp(0, 0, g)[0] - 20, y: gp(0, 0, g)[1] + 24, size: 26, color: C.ink2, a, anchor: 'c' });
}
/** 向量箭头（数学坐标 p0 → p1），prog：画到哪 */
function va(p0, p1, fill, prog = 1, a = 1, w = 7, g = G) {
  if (prog <= 0.001 || a <= 0.001) return;
  const P = gp(...p0, g), R = gp(...p1, g), q = [lerp(P[0], R[0], prog), lerp(P[1], R[1], prog)];
  if (Math.hypot(q[0] - P[0], q[1] - P[1]) < 8) return;
  arrow(P, q, fill, w, a);
}
function vlab(key, tx, p, color, a, dx = 0, dy = 0, g = G, size = 40) { if (a <= 0.001) return; const P = gp(...p, g); put(key, '$' + tx + '$', { x: P[0] + dx, y: P[1] + dy, size, color, a, anchor: 'c', extra: LB }); }
function bpt(a, g = G, key = 'g-b') { if (a <= 0.001) return; const P = gp(...BV, g); dotAt(P, C.red, 12, a); vlab(key, '\\mathbf{b}', BV, C.redD, a, 32, -32, g); }
/** v₁、v₂ 两支基本箭头 */
function base2(a = 1, g = G, la = 1) {
  va(O2, V1, C.cyan, 1, a, 7, g); va(O2, V2, C.gold, 1, a, 7, g);
  vlab('g-v1', '\\mathbf{a}_1', V1, C.cyanD, a * la, -38, -14, g); vlab('g-v2', '\\mathbf{a}_2', V2, C.goldD, a * la, 34, 22, g);
}
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
const pulse = (k, k0) => tri(seg(k, Q(k0), Q(k0) + 2 * B));
function bar(p, q, colr, a = 1, w = 9) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }



// ════════════════════════════════════════════════════════════════
// 镜头
const ba1 = bv1, ba2 = bv2;   // a₁、a₂
const Am = (c = true) => `\\begin{bmatrix}${c ? col(C.cyanD, '1') : '1'}&${c ? col(C.goldD, '2') : '2'}\\\\${c ? col(C.cyanD, '2') : '2'}&${c ? col(C.goldD, '1') : '1'}\\end{bmatrix}`;
const AmS = pre => `\\begin{bmatrix}${hc(pre + '00', col(C.cyanD, '1'))}&${hc(pre + '01', col(C.goldD, '2'))}\\\\${hc(pre + '10', col(C.cyanD, '2'))}&${hc(pre + '11', col(C.goldD, '1'))}\\end{bmatrix}`;
const XV = W1;   // x 的数用橙色

/** Hook：两个方向的走法 —— 能不能写成一个乘法？ */
function hook(t, k) {
  bgManga(); LSH = 0;
  const MV = 9, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const g = { ...G, ox: lerp(790, 1180, mv) };
  grid(ease.outCubic(seg(k, 0, 0.3)), g);
  const p1 = ease.inOutSine(seg(k, 0, 2 * B)), p2 = ease.inOutSine(seg(k, Q(1.8), Q(1.8) + 2 * B));
  va(O2, V1, C.cyan, p1, 1, 7, g); va(O2, V2, C.gold, p2, 1, 7, g);
  vlab('hk-l1', '\\mathbf{a}_1', V1, C.cyanD, p1 >= 1 ? 1 : 0, -38, -14, g); vlab('hk-l2', '\\mathbf{a}_2', V2, C.goldD, p2 >= 1 ? 1 : 0, 34, 22, g);
  if (p1 > 0 && p1 < 1) cue('hk-a1', 'whoosh'); if (p2 > 0 && p2 < 1) cue('hk-a2', 'whoosh');
  bpt(Math.min(1, POP(k, 3.5)), g, 'hk-b');
  const c1 = DR(k, 5, 2), c2 = DR(k, 6.5, 2);
  va(V1, add2(V1, V2), C.gold, c1, 1, 7, g); va(add2(V1, V2), BV, C.gold, c2, 1, 7, g);
  if ((c1 > 0 && c1 < 1) || (c2 > 0 && c2 < 1)) cue('hk-w' + (c2 > 0 ? 2 : 1), 'whoosh');
  const hit = Q(6.5) + 2 * B, hu = seg(k, hit, hit + 1.2);
  if (k >= hit) { const P = gp(...BV, g); ring(P[0], P[1], 20 + 34 * hu, C.red, 1 - hu, 5); }
  cue('hk-hit', 'ding', k >= hit && k < hit + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const br = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (br > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * br); ctx.restore(); }
  put('hk-q1', '走 1 次 $\\mathbf{a}_1$，再走 2 次 $\\mathbf{a}_2$，到达 $\\mathbf{b}$', { x: 168, y: 300, size: 46, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `能写成<span class="hk-key" style="color:${C.orangeD}">一个乘法</span>吗？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 44;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '平面上的两个方向'], [3.5, '和那个目标点 b'], [5, '走 1 次第一个方向，再走 2 次第二个，正好到 b'],
    [MV, '这句话写下来要一长串。能不能缩成一个乘法？']]);
  frame();
}

function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '2.2 矩阵方程 Ax = b', en = 'The Matrix Equation Ax = b';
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
  say(k, [[0, '2.2，矩阵方程 Ax = b']]);
  frame(TRANS.f);
}

// ── 一行式子分成几块：'in' = 直接出现；'fly' = 里面的数字从源头飞来，括号跟着浮出来
const eqA = (k, tg) => k < Q(tg) ? 0 : Math.max(0.002, ease.outCubic(seg(k, Q(tg) + 2.4, Q(tg) + 3.1)));   // 往右移的式子到位时，等号才出现
function row(k, key, parts, o) {
  const st = Math.min(...parts.map(p => p.tg != null ? Q(p.tg) : p.fly ? Q(p.T) - FD : Q(p.T)));
  parts.forEach(p => Q(p.T));
  if (k < st) return;
  pl(key, '$' + parts.map((p, i) => hc('gg' + i, p.tx)).join('') + '$', { size: 48, color: C.ink, ...o, a: o.a ?? 1 });
  parts.forEach((p, i) => { const a = p.tg != null ? (i ? eqA(k, p.tg) : A(k, p.tg)) : p.fly ? ease.inOutSine(seg(k, Q(p.T) - 2, Q(p.T) - 0.2)) : ease.outCubic(seg(k, Q(p.T), Q(p.T) + 0.4)); slots(key, 'gg' + i).forEach(t => { t.el.style.opacity = a; }); });
}
/** 一批数字从 [源节点, 源格子] 慢慢移到目标格子；颜色不变 */
function flyN(k, dst, T, list, o = {}) {
  list.forEach(([dc, sk, sc, tx, ft], n) => {
    const src = Array.isArray(sk) ? sk.map(([a, b]) => sp(a, b)) : sp(sk, sc);
    land(k, dst, dc, src, tx, T, { d: FD, size: 48, arc: 0, ...o, fromTex: ft, silent: n > 0 });
  });
  cue(dst + '-fly' + T, 'whoosh', k >= Q(T) - FD && k < Q(T) - FD + 0.3);
}
/** 单独一个节点从 src 移到 dst（舞台坐标），落地后交给目标自己显示 */
function flyPt(k, key, html, src, dst, T, size, color) {
  GAP(T, FD); const u = seg(k, Q(T) - FD, Q(T));
  if (!src || !dst || u <= 0 || u >= 1) { hide(key); return; }
  const e = ease.inOutCubic(u); put(key, html, { x: lerp(src[0], dst[0], e), y: lerp(src[1], dst[1], e), size, color, anchor: 'c', layer: 1 });
}
const cy = s => col(C.cyanD, s), go = s => col(C.goldD, s), re = s => col(C.redD, s);
const C1 = ['1', '2'], C2 = ['2', '1'];
const c1v = cls => cvt(C1.map(cy), cls), c2v = cls => cvt(C2.map(go), cls), bvv = cls => cvt(['5', '4'].map(re), cls);
const PL = '\\;+\\;', EQ = '\\;=\\;';
const mark = (key, cls, c, a, px = 14, py = 8) => slots(key, cls).forEach(t => hl(t.x - t.w / 2 - px, t.y - t.h / 2 - py, t.x + t.w / 2 + px, t.y + t.h / 2 + py, c, 1, 0.34 * a));
const markCol = (key, a, b, c, al) => { const p = slots(key, a)[0], q = slots(key, b)[0]; if (p && q) hl(p.x - 24, p.y - 30, q.x + 24, q.y + 30, c, 1, 0.34 * al); };
const markRow = (key, a, b, c, al) => { const p = slots(key, a)[0], q = slots(key, b)[0]; if (p && q) hl(p.x - p.w / 2 - 14, p.y - 30, q.x + q.w / 2 + 14, p.y + 30, c, 1, 0.34 * al); };
const win = (k, a, b) => ease.outCubic(seg(k, Q(a), Q(a) + 0.5)) * OUT(k, b, 0.5);
const WP = add2(V1, V2);
function walk2(k, p1, p2, a) { va(V1, WP, C.gold, p1, a); va(WP, BV, C.gold, p2, a); }
const BL = '\\mathbf{b}=(5,4)';
function bcoord(a, key = 'g-bc') { if (a <= 0.001) return; const P = gp(...BV); put(key, `$${col(C.redD, `(${hc('n0', '5')},\\,${hc('n1', '4')})`)}$`, { x: P[0] + 58, y: P[1] + 34, size: 38, color: C.redD, a, anchor: 'c', extra: LB }); }

/** 2.2.1 定义：把列并排拼成 A，权重竖着拼成 x；Ax 一步一步写出来 */
function prod(t, k, s) {
  bgManga(); LSH = 0; head('pr', '— 2.2.1', '', 1); grid(1);
  leftOut(k, s);
  base2(1); bpt(1);
  const Y = [270, 415, 560, 705], X = 140;
  const TA = 8, TX = 13, T1 = 19, T2 = 24, D1 = 30, D2 = 36, TT = 38.5, TW = 47, TR = 57;
  pl('p1', `$${XV(hc('w0', '1'))}${c1v('c')}${PL}${XV(hc('w1', '2'))}${c2v('d')}$`, { x: X, y: Y[0], size: 48, color: C.ink, a: A(k, 0) });
  row(k, 'p2', [{ T: TA, fly: 1, tx: `A=${AmS('m')}` }], { x: X, y: Y[1] });
  flyN(k, 'p2', TA, [['m00', 'p1', 'c0', cy('1')], ['m10', 'p1', 'c1', cy('2')], ['m01', 'p1', 'd0', go('2')], ['m11', 'p1', 'd1', go('1')]]);
  row(k, 'p2x', [{ T: TX, fly: 1, tx: `\\mathbf{x}=${cvt([XV('1'), XV('2')], 'x')}` }], { x: 430, y: Y[1] });
  flyN(k, 'p2x', TX, [['x0', 'p1', 'w0', XV('1')], ['x1', 'p1', 'w1', XV('2')]]);
  // Ax = [A][x]：先写 Ax，再代入 A，再代入 x
  row(k, 'p3', [{ T: 15, tx: `A\\mathbf{x}${EQ}` }, { T: T1, fly: 1, tx: AmS('m') }, { T: T2, fly: 1, tx: cvt([XV('1'), XV('2')], 'x') }], { x: X, y: Y[2] });
  flyN(k, 'p3', T1, ['m00', 'm10', 'm01', 'm11'].map((c, i) => [c, 'p2', c, i < 2 ? cy(C1[i]) : go(C2[i - 2])]));
  flyN(k, 'p3', T2, [['x0', 'p2x', 'x0', XV('1')], ['x1', 'p2x', 'x1', XV('2')]]);
  // 定义：第 1 个数配第 1 列，加上第 2 个数配第 2 列
  const m1 = win(k, 25.5, D1 + 1), m2 = win(k, 32, D2 + 1);
  markCol('p3', 'm00', 'm10', C.cyan, m1); mark('p3', 'x0', C.cyan, m1);
  markCol('p3', 'm01', 'm11', C.gold, m2); mark('p3', 'x1', C.gold, m2);
  row(k, 'p4', [{ T: D1, fly: 1, tx: `${EQ}${XV(hc('w0', '1'))}${c1v('c')}` }, { T: D2, fly: 1, tx: `${PL}${XV(hc('w1', '2'))}${c2v('d')}` }, { T: TR, fly: 1, tx: `${EQ}${bvv('r')}` }], { x: 212, y: Y[3] });
  flyN(k, 'p4', D1, [['w0', 'p3', 'x0', XV('1')], ['c0', 'p3', 'm00', cy('1')], ['c1', 'p3', 'm10', cy('2')]]);
  flyN(k, 'p4', D2, [['w1', 'p3', 'x1', XV('2')], ['d0', 'p3', 'm01', go('2')], ['d1', 'p3', 'm11', go('1')]]);
  term('pr-t', '矩阵与向量的乘积', 'matrix-vector product', 640 + LSH, Y[2] - 16, A(k, TT));
  const sN = (c, x) => `<span style="color:${c}">${x}</span>`;
  pl('pr-d', `${sN(C.orangeD, '第 1 个数')} × ${sN(C.cyanD, '第 1 列')} ＋ ${sN(C.orangeD, '第 2 个数')} × ${sN(C.goldD, '第 2 列')}`, { x: X, y: 845, size: 38, weight: 700, color: C.ink, a: A(k, TT + 1.5) });
  // 图上走一遍
  const w1 = DR(k, TW, 2), w2 = DR(k, TW + 2.5, 2); walk2(k, w1, w2, k >= Q(TW) ? 1 : 0);
  if ((w1 > 0 && w1 < 1) || (w2 > 0 && w2 < 1)) cue('pr-w' + (w2 > 0 ? 2 : 1), 'whoosh');
  bcoord(A(k, TW + 5));
  flyN(k, 'p4', TR, [['r0', 'g-bc', 'n0', re('5')], ['r1', 'g-bc', 'n1', re('4')]], { size: 38 });
  say(k, [[0, '走 1 次 a₁，再走 2 次 a₂'], [TA - 3.5, '把两列并排放，拼成一个矩阵，叫 A'], [TX - 3.5, '把 1 和 2 竖着写，拼成一个向量，叫 x'],
    [15, 'A 乘 x，应该是什么？'], [T1 - 3.4, '先把 A 写进来'], [T2 - 3.4, '再把 x 写进来'],
    [25.5, '我们这样定义：x 的第 1 个数，乘 A 的第 1 列'], [32, '加上 x 的第 2 个数，乘 A 的第 2 列'],
    [TT, '这就是矩阵与向量的乘积'], [TT + 4, '列再多也一样：一个数配一列，全部加起来'],
    [TW, '在图上走一遍'], [TW + 5, '正好走到 (5, 4)'], [TR - 3.4, '所以 Ax 等于 (5, 4)，也就是 b']]);
  frame();
}

/** 斜格子：沿 a₁、a₂ 的方向画满 */
function lattice(a, u1 = 1, u2 = 1) {
  if (a <= 0.001) return;
  clipGrid(() => { ctx.save(); ctx.globalAlpha = a * 0.55; ctx.lineWidth = 2.5;
    for (let i = -7; i <= 7; i++) {
      const p = mul2(i, V2), q = mul2(i, V1), L = 9;
      ctx.strokeStyle = C.cyanD; ctx.globalAlpha = a * u1 * (i ? 0.38 : 0.95); ctx.lineWidth = i ? 2.5 : 5; ctx.beginPath(); ctx.moveTo(...gp(...add2(p, V1, -L))); ctx.lineTo(...gp(...add2(p, V1, L))); ctx.stroke();
      ctx.strokeStyle = C.goldD; ctx.globalAlpha = a * u2 * (i ? 0.38 : 0.95); ctx.lineWidth = i ? 2.5 : 5; ctx.beginPath(); ctx.moveTo(...gp(...add2(q, V2, -L))); ctx.lineTo(...gp(...add2(q, V2, L))); ctx.stroke();
    } ctx.restore(); });
}
function axisLine(v, c, u, a) { if (u <= 0 || a <= 0) return; clipGrid(() => { ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = c; ctx.lineWidth = 4; const p = gp(...mul2(-6 * u, v)), q = gp(...mul2(6 * u, v)); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }); }

/** 2.2.1 x = (1,2) 是“把 a₁、a₂ 当坐标轴”时的位置 */
function axes(t, k, s) {
  bgManga(); LSH = 0; head('pr', '— 2.2.1', '', 1);
  leftOut(k, s);
  const TN = 3, TB = 9.5, T1 = 12, T2 = 16, TL = 20, W1T = 24, W2T = 28, TX = 35, TM2 = 45;
  const Kend = 54, gd = 1 - 0.55 * ease.inOutSine(seg(k, Q(T1), Q(T1) + 1.5)) * OUT(k, Kend - 6, 1);
  grid(gd);
  const la = OUT(k, Kend - 2, 1.5);
  const f1 = ease.inOutSine(seg(k, Q(TL), Q(TL) + 2.5));
  axisLine(V1, C.cyanD, DR(k, T1, 2), 0.8 * la); axisLine(V2, C.goldD, DR(k, T2, 2), 0.8 * la);
  if (f1 > 0) lattice(f1 * la);
  // 普通坐标：横 5 格、竖 4 格
  const h = DR(k, TN, 2), v = DR(k, TN + 2.5, 2), na = OUT(k, T1, 0.6);
  bar(gp(0, 0), gp(5 * h, 0), C.red, (h > 0 ? 1 : 0) * na, 8); bar(gp(5, 0), gp(5, 4 * v), C.red, (v > 0 ? 1 : 0) * na, 8);
  const tag = (key, n, p, a, c) => { if (a > 0.001) put(key, `$${hc('n', col(c, n))}$ 格`, { x: p[0], y: p[1], size: 34, weight: 700, color: c, a, anchor: 'c', extra: LB }); };
  tag('ax-h', '5', [gp(2.5, 0)[0], gp(0, 0)[1] + 66], A(k, TN + 1) * na, C.redD); tag('ax-v', '4', [gp(5, 0)[0] + 52, gp(0, 2)[1]], A(k, TN + 3.5) * na, C.redD);
  base2(1);
  const old = OUT(k, 0.6, 0.6), w1 = DR(k, W1T, 2), w2 = DR(k, W2T, 2), w3 = DR(k, W2T + 2.5, 2);
  walk2(k, 1, 1, old); if (k >= Q(W2T)) { va(V1, WP, C.gold, w2, 1); va(WP, BV, C.gold, w3, 1); }
  const pw = tri(seg(k, Q(W1T), Q(W1T) + 4 * B)); if (pw > 0) celLine(gp(0, 0), gp(...V1), 18, C.cyan, 0.45 * pw);
  if (w1 > 0 && w1 < 1) cue('ax-1', 'whoosh'); if ((w2 > 0 && w2 < 1) || (w3 > 0 && w3 < 1)) cue('ax-2' + (w3 > 0), 'whoosh');
  const oa = OUT(k, Kend - 2, 0.6);
  tag('ax-n1', '1', [gp(-0.85, 0)[0], gp(0, 1.5)[1]], A(k, W1T + 1) * oa, C.orangeD); tag('ax-n2', '2', [gp(3, 3)[0] - 60, gp(0, 3.45)[1]], A(k, W2T + 3) * oa, C.orangeD);
  bpt(1); bcoord(1);
  // 左边
  pl('ax-t1', '用横轴、竖轴', { x: 140, y: 236, size: 38, weight: 700, color: C.ink2, a: A(k, TN) });
  row(k, 'ax-b', [{ T: TB, fly: 1, tx: `\\mathbf{b}=${bvv('b')}` }], { x: 140, y: 340 });
  flyN(k, 'ax-b', TB, [['b0', 'ax-h', 'n', re('5')], ['b1', 'ax-v', 'n', re('4')]], { size: 34 });
  pl('ax-t2', `把 $${bv1}$、$${bv2}$ 当坐标轴`, { x: 140, y: 458, size: 38, weight: 700, color: C.ink2, a: A(k, T1) });
  row(k, 'ax-x', [{ T: TX, fly: 1, tx: `\\mathbf{x}=${cvt([XV('1'), XV('2')], 'x')}` }], { x: 140, y: 560 });
  flyN(k, 'ax-x', TX, [['x0', 'ax-n1', 'n', XV('1')], ['x1', 'ax-n2', 'n', XV('2')]], { size: 34 });
  row(k, 'ax-e', [{ T: 41, tx: AmS('m') }, { T: TM2, fly: 1, tx: cvt([XV('1'), XV('2')], 'x') }, { T: TM2 + 4, fly: 1, tx: `${EQ}${bvv('b')}` }], { x: 140, y: 745 });
  flyN(k, 'ax-e', TM2, [['x0', 'ax-x', 'x0', XV('1')], ['x1', 'ax-x', 'x1', XV('2')]]);
  flyN(k, 'ax-e', TM2 + 4, [['b0', 'ax-b', 'b0', re('5')], ['b1', 'ax-b', 'b1', re('4')]]);
  pl('ax-c', `$${bv1}$、$${bv2}$ 轴上的位置 → 普通坐标`, { x: 140, y: 855, size: 36, weight: 700, color: C.ink, a: A(k, TM2 + 5) });
  say(k, [[0, '1 和 2 为什么能单独拎出来，还叫它向量？'], [TN, '先看 (5, 4)：横着走 5 格，再竖着走 4 格'], [TB - 3.4, '这是用横轴和竖轴读出来的位置'],
    [T1, '现在换两条轴：a₁ 当第一条轴的 1 格'], [T2, 'a₂ 当第二条轴的 1 格'], [TL, '照着这两个方向，画满格子'],
    [W1T, '还是走到同一个点：第一条轴走 1 格'], [W2T, '第二条轴走 2 格'], [TX - 3.4, '所以在这两条轴上，它的位置是 (1, 2)'],
    [37, 'x 也是一个位置，只是换了坐标轴，所以它也是向量'], [41, '那 A 乘 x 在干什么？'], [TM2 - 3.4, '把 a₁、a₂ 轴上的位置 (1, 2)'], [TM2 + 0.6, '换成普通坐标里的 (5, 4)']]);
  frame();
}

/** 2.2.1 x 多一个数：没有第 3 列可以配 */
function bad3(t, k, s) {
  bgManga(); LSH = 0; head('pr', '— 2.2.1', '', 1); grid(1);
  const out = leftOut(k, s), fd = 1 - out;
  base2(1); bpt(1); bcoord(1); walk2(k, 1, 1, fd);
  const T1 = 7, T2 = 13, T3 = 19;
  pl('b3-1', `$${AmS('m')}${cvt([XV('1'), XV('2'), XV('3')], 'x')}$`, { x: 140, y: 310, size: 48, color: C.ink, a: A(k, 0) });
  mark('b3-1', 'x2', C.red, win(k, 1.5, T1 - 3.4));
  const m1 = win(k, T1 - 3.3, T1 + 0.5), m2 = win(k, T2 - 3.3, T2 + 0.5);
  markCol('b3-1', 'm00', 'm10', C.cyan, m1); mark('b3-1', 'x0', C.cyan, m1); markCol('b3-1', 'm01', 'm11', C.gold, m2); mark('b3-1', 'x1', C.gold, m2);
  row(k, 'b3-2', [{ T: T1, fly: 1, tx: `${EQ}${XV(hc('w0', '1'))}${c1v('c')}` }, { T: T2, fly: 1, tx: `${PL}${XV(hc('w1', '2'))}${c2v('d')}` }, { T: T3, fly: 1, tx: `${PL}${XV(hc('w2', '3'))}\\;${hc('hole', '\\phantom{\\begin{bmatrix}2\\\\1\\end{bmatrix}}')}` }], { x: 140, y: 520 });
  flyN(k, 'b3-2', T1, [['w0', 'b3-1', 'x0', XV('1')], ['c0', 'b3-1', 'm00', cy('1')], ['c1', 'b3-1', 'm10', cy('2')]]);
  flyN(k, 'b3-2', T2, [['w1', 'b3-1', 'x1', XV('2')], ['d0', 'b3-1', 'm01', go('2')], ['d1', 'b3-1', 'm11', go('1')]]);
  flyN(k, 'b3-2', T3, [['w2', 'b3-1', 'x2', XV('3')]]);
  const ha = A(k, T3 + 1.2), ho = slots('b3-2', 'hole')[0];
  if (ho && ha > 0) { ctx.save(); ctx.globalAlpha = ha; ctx.setLineDash([12, 9]); ctx.strokeStyle = C.redD; ctx.lineWidth = 4; ctx.strokeRect(ho.x - 34, ho.y - 56, 68, 112); ctx.restore(); put('b3-q', '?', { x: ho.x, y: ho.y, size: 60, weight: 900, color: C.redD, a: ha, anchor: 'c' }); }
  cue('b3-bz', 'buzz', k >= Q(T3 + 1.2) && k < Q(T3 + 1.2) + 0.3);
  // 图上：第 3 种走法没有方向
  const da = A(k, T3 + 6) * fd;
  if (da > 0) { const P = gp(...BV); [[-165, -15], [-90, -105], [10, -130], [-20, 130]].forEach(([dx, dy], i) => { dashed([P[0] + dx * 0.25, P[1] + dy * 0.25], [P[0] + dx, P[1] + dy], C.redD, 4, da * 0.8); put('b3-d' + i, '?', { x: P[0] + dx * 1.25, y: P[1] + dy * 1.25, size: 36, weight: 900, color: C.redD, a: da, anchor: 'c', extra: LB }); }); }
  pl('b3-t', '3 份什么？第 3 列根本不存在', { x: 140, y: 680, size: 42, weight: 700, color: C.redD, a: A(k, T3 + 2.5) });
  pl('b3-n', `$A$ 有几列，$\\mathbf{x}$ 就要有几个数`, { x: 140, y: 790, size: 42, weight: 700, color: C.ink, a: A(k, T3 + 11) });
  say(k, [[0, '要是 x 多出一个数呢？'], [T1 - 3.4, '照定义来：1 配第 1 列'], [T2 - 3.4, '2 配第 2 列'], [T3 - 3.4, '那 3 呢？'], [T3 + 1.2, 'A 只有两列，没有第 3 列给它配'],
    [T3 + 6, '就像有人跟你说“再走 3 份”，却不说往哪走'], [T3 + 11, '所以 A 有几列，x 就要有几个数，不然没法乘']]);
  frame();
}

/** 2.2.2 先提出问题，再把它写成 Ax = b */
const VEQ = `${hc('x1', XV('x_1'))}${c1v('c')}${PL}${hc('x2', XV('x_2'))}${c2v('d')}${EQ}${bvv('b')}`;
function meq(t, k, s) {
  bgManga(); LSH = 0; head('me', '— 2.2.2', '', 1); grid(1);
  base2(1); bpt(1); bcoord(1);
  const X = 140, Y = [260, 375, 510, 670, 810], T1 = 13, T2 = 18, T3 = 23, M1 = 30, M2 = 35, M3 = 40;
  pl('me-0', `$${bv1}=${c1v('c')},\\quad ${bv2}=${c2v('d')},\\quad ${bb}=${bvv('b')}$`, { x: X, y: Y[0], size: 44, color: C.ink, a: A(k, 0) });
  pl('me-q', `$${bv1}$、$${bv2}$ 各走几份，才能到 $${bb}$？`, { x: X, y: Y[1], size: 44, weight: 900, color: C.ink, a: A(k, 3) });
  if (k >= Q(T1) - FD) {
    const parts = [{ T: T1, tx: `${hc('x1', XV('x_1'))}${c1v('c')}` }, { T: T2, tx: `${PL}${hc('x2', XV('x_2'))}${c2v('d')}` }, { T: T3, tx: `${EQ}${bvv('b')}` }];
    row(k, 'keep-v', parts.map(p => ({ ...p, fly: 1 })), { x: X, y: Y[2] });
  } else [T1, T2, T3].forEach(T => Q(T));
  flyN(k, 'keep-v', T1, [['c0', 'me-0', 'c0', cy('1')], ['c1', 'me-0', 'c1', cy('2')]], { size: 44 });
  flyN(k, 'keep-v', T2, [['d0', 'me-0', 'd0', go('2')], ['d1', 'me-0', 'd1', go('1')]], { size: 44 });
  flyN(k, 'keep-v', T3, [['b0', 'me-0', 'b0', re('5')], ['b1', 'me-0', 'b1', re('4')]], { size: 44 });
  row(k, 'me-3', [{ T: M1, fly: 1, tx: AmS('m') }, { T: M2, fly: 1, tx: cvt([XV('x_1'), XV('x_2')], 'x') }, { T: M3, fly: 1, tx: `${EQ}${bvv('b')}` }], { x: X, y: Y[3] });
  flyN(k, 'me-3', M1, [['m00', 'keep-v', 'c0', cy('1')], ['m10', 'keep-v', 'c1', cy('2')], ['m01', 'keep-v', 'd0', go('2')], ['m11', 'keep-v', 'd1', go('1')]]);
  flyN(k, 'me-3', M2, [['x0', 'keep-v', 'x1', XV('x_1')], ['x1', 'keep-v', 'x2', XV('x_2')]]);
  flyN(k, 'me-3', M3, [['b0', 'keep-v', 'b0', re('5')], ['b1', 'keep-v', 'b1', re('4')]]);
  pl('me-4', `$A\\mathbf{x}=${bb}$`, { x: X, y: Y[4], size: 52, color: C.ink, a: A(k, 42) });
  term('me-t', '矩阵方程', 'matrix equation', 400 + LSH, Y[4] - 14, A(k, 45));
  say(k, [[0, '现在倒过来：起点有了，终点 b 也有了'], [3, 'a₁、a₂ 各走几份，才能走到 b？'], [7, '份数还不知道，先叫它们 x₁、x₂'],
    [T1 - 3.4, 'x₁ 份 a₁'], [T2 - 3.4, '加上 x₂ 份 a₂'], [T3 - 3.4, '要等于 b'],
    [24.5, '几份第 1 列，加几份第 2 列：不就是矩阵乘向量吗'], [M1 - 3.4, '两列并排，拼成 A'], [M2 - 3.4, '两个未知数竖着放，拼成 x'], [M3 - 3.4, '等号右边还是 b'],
    [42, '写短一点：Ax = b'], [45, '这叫矩阵方程：找一个 x，让 A 乘它等于 b']]);
  frame();
}

// ── 拆成两个方程 → 增广矩阵 → 快进解出来
const RY2 = [480, 580], MCOL = [C.cyanD, C.goldD, C.redD];
const OPS2 = [{ t: 'add', src: 0, tgt: 1, m: -2 }, { t: 'scale', r: 1, num: -1, den: 3, chip: '$\\times(-\\tfrac{1}{3})$' }, { t: 'add', src: 1, tgt: 0, m: -2 }];
const ST2 = (() => { const s = [SYS.map(r => r.slice())]; for (const op of OPS2) { const c = s.at(-1).map(r => r.slice()); if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den + 0); else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]); s.push(c); } return s; })();
const setCol = (key, c, a) => { const n = nodes.get(key); if (n && used.has(key)) { n.style.color = c; if (a !== undefined) n.style.opacity = a; } };
function eqTint(i) { [0, 1].forEach(j => { ['c', 'o', 'n'].forEach(p => setCol(`eq${i}${p}${j}`, MCOL[j])); setCol(`eq${i}v${j}`, C.orangeD); }); setCol(`eq${i}k`, C.redD); }
function mat2(cur, op, kk) {
  cur.forEach((r, i) => r.forEach((v, j) => {
    const tt = op ? tapOf(op, j, true) * B : 0, ch = op && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt, pk = ch ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v), y: RY2[i], size: 50, color: MCOL[j], anchor: 'c', k: pk, o: [MXX(j, v), RY2[i]] });
  }));
  brackets(MG.l, MG.r, RY2[0] - 52, RY2[1] + 52, 1, MG.bar);
}
const keepV = (x, y) => put('keep-v', '$' + [`${hc('x1', XV('x_1'))}${c1v('c')}`, `${PL}${hc('x2', XV('x_2'))}${c2v('d')}`, `${EQ}${bvv('b')}`].map((p, i) => hc('gg' + i, p)).join('') + '$', { x, y, size: 48, color: C.ink });
function split(t, k) {
  bgManga(); BIG(); LSH = 0; MG = MG2; head('me', '— 2.2.2', '', 1);
  const mv = ease.inOutCubic(seg(k, 0, 2.6)); keepV(lerp(140, 160, mv), lerp(510, 310, mv));
  const TE = [8, 14], TM3 = 22;
  SYS.forEach((r, i) => {
    const T = TE[i], on = k >= Q(T), fl = k >= Q(T) - FD, pa = ease.inOutSine(seg(k, Q(T) - 1.6, Q(T) - 0.1)), ex = OUT(k, 27, 0.8);
    if (fl) { eqLine('eq' + i, r, RY2[i], { ex: 1 }); eqTint(i);
      [0, 1].forEach(j => { const ck = coefKey('eq' + i, r, j), vk = `eq${i}v${j}`;
        const cc = ctr(ck), vc = ctr(vk); setCol(ck, MCOL[j], on ? (ck.includes('o') ? ex : 1) : 0); setCol(vk, C.orangeD, on ? 1 : 0);
        flyPt(k, `sf${i}c${j}`, `$${r[j]}$`, sp('keep-v', (j ? 'd' : 'c') + i), cc, T, 50, MCOL[j]); flyPt(k, `sf${i}v${j}`, `$x_${j + 1}$`, sp('keep-v', 'x' + (j + 1)), vc, T, 50, C.orangeD); });
      const kc = ctr(`eq${i}k`); setCol(`eq${i}k`, C.redD, on ? 1 : 0); flyPt(k, `sf${i}k`, `$${r[2]}$`, sp('keep-v', 'b' + i), kc, T, 50, C.redD);
      setCol(`eq${i}s0`, C.ink, pa); setCol(`eq${i}q`, C.ink, pa); cue('sf' + i, 'whoosh', k < Q(T) - FD + 0.3); }
    const m = win(k, T - 3.4, T + 0.3); ['c', 'd', 'b'].forEach((c, j) => mark('keep-v', c + i, [C.cyan, C.gold, C.red][j], m, 10, 2));
  });
  if (k >= Q(TM3) - FD) {
    const on = k >= Q(TM3); mat2(SYS, null, 0);
    SYS.forEach((r, i) => r.forEach((v, j) => { const mk = `mx${i}_${j}`, d = ctr(mk); setCol(mk, MCOL[j], on ? 1 : 0); flyPt(k, 'mf' + mk, `$${v}$`, ctr(j < 2 ? coefKey('eq' + i, r, j) : `eq${i}k`), d, TM3, 50, MCOL[j]); }));
    cue('mf', 'whoosh', k < Q(TM3) - FD + 0.3);
  }
  term('sp-t', '增广矩阵', 'augmented matrix', 1310, 720, A(k, TM3 + 1), 'c');
  say(k, [[0, '怎么找？两边一格一格对着看'], [TE[0] - 3.4, '第一格：x₁ 份 1，加 x₂ 份 2，等于 5'], [TE[1] - 3.4, '第二格：x₁ 份 2，加 x₂ 份 1，等于 4'],
    [15.5, '两格都对上，两边才相等：所以这就是一个方程组'], [TM3 - 3.4, '只留下数字，就是增广矩阵'], [TM3 + 1.5, '三种写法，问的是同一件事'], [27, '化简一下，把它解出来']]);
  frame();
}
function msol(t, k, s) {
  bgManga(); BIG(); LSH = 0; MG = MG2; head('me', '— 2.2.2', '', 1);
  keepV(160, 310);
  const I = s.introB * B; let kk = k - I, j = 0, cur = SYS, op = null;
  if (k >= I) {
    for (; j < OPS2.length - 1 && kk >= s.stepBs[j] * B; j++) kk -= s.stepBs[j] * B;
    op = OPS2[j]; cur = op.t === 'scale' ? scaleAnim('sos', kk, ST2[j], op, RY2, true) : rowOp('soo', kk, ST2[j], op, RY2, true);
  }
  mat2(cur, op, kk); cur.forEach((r, i) => { eqLine('eq' + i, r, RY2[i]); eqTint(i); });
  const SUBS = ['第二行减去第一行的 2 倍', '第二行乘 −1/3', '第一行减去第二行的 2 倍'];
  say(k, [[0, '化简一下，把它解出来'], ...SUBS.map((x, i) => [I + s.stepBs.slice(0, i).reduce((a, b) => a + b, 0) * B, x])], true);
  frame();
}
function msol2(t, k) {
  bgManga(); BIG(); LSH = 0; MG = MG2; head('me', '— 2.2.2', '', 1);
  keepV(160, 310); const cur = ST2.at(-1), T = 6;
  mat2(cur, null, 0); cur.forEach((r, i) => { eqLine('eq' + i, r, RY2[i]); eqTint(i); });
  [0, 1].forEach(i => { const b = boxOf(`eq${i}k`), v = boxOf(`eq${i}v${i}`); if (b && v) hl(v.x0 - 10, RY2[i] - 32, b.x1 + 10, RY2[i] + 32, C.gold, RV(k, 0.5, 0.6), 0.35); });
  row(k, 'ms-x', [{ T, fly: 1, tx: `\\mathbf{x}=${cvt([re('1'), re('2')], 'x')}` }], { x: 250, y: 760 });
  const c = [0, 1].map(i => ctr(`eq${i}k`));
  [0, 1].forEach(i => { if (c[i]) land(k, 'ms-x', 'x' + i, c[i], re(String(i + 1)), T, { d: FD, size: 50, arc: 0, silent: i > 0 }); });
  put('ms-c', `沿 $${bv1}$ 走 1 份，沿 $${bv2}$ 走 2 份`, { x: 560, y: 760, size: 42, weight: 700, color: C.ink, a: A(k, T + 1.5) });
  say(k, [[0.5, 'x₁ = 1，x₂ = 2'], [T - 3.4, '竖着写，就是要找的 x'], [T + 1.5, '1 份 a₁，加 2 份 a₂，走到 b'], [T + 6, '写的时候 Ax = b 最短，算的时候增广矩阵最顺手']]);
  frame();
}

/** 2.2.3 行-向量规则：颜色跟着数字走；证明用同一组数字 */
function rowv(t, k) {
  bgManga(); BIG(); LSH = 0; head('rv', '— 2.2.3', '', 1);
  const X = 160, Y0 = 330, RX = 760, RY3 = [285, 385], S = 52;
  const T0 = 8, T1 = 16, TZ = 24, P0 = 31, P1 = 37, P2 = 44, P3 = 51, H0 = 54, H1 = 58;
  put('rv-p', `$${AmS('m')}${cvt([XV('1'), XV('2')], 'x')}$`, { x: X, y: Y0, size: S, color: C.ink, a: A(k, 0) });
  const vals = [['1', '2'], ['2', '1']];
  const ent = i => `${hc('a' + i, cy(vals[i][0]))}\\cdot${hc('p' + i, XV('1'))}+${hc('b' + i, go(vals[i][1]))}\\cdot${hc('q' + i, XV('2'))}`;
  [T0, T1].forEach((T, i) => {
    const m = win(k, T - 3.4, T + 0.6); markRow('rv-p', `m${i}0`, `m${i}1`, C.midL, m * 2); markCol('rv-p', 'x0', 'x1', C.midL, m * 2);
    row(k, 'rv-r' + i, [{ T, fly: 1, tx: hc('all', ent(i)) }, { T: T + 3.6, tg: T + 2, tx: `${EQ}${hc('R', hc('r', re(['5', '4'][i])))}` }], { x: RX, y: RY3[i], size: S });
    flyN(k, 'rv-r' + i, T, [['a' + i, 'rv-p', `m${i}0`, cy(vals[i][0])], ['p' + i, 'rv-p', 'x0', XV('1')], ['b' + i, 'rv-p', `m${i}1`, go(vals[i][1])], ['q' + i, 'rv-p', 'x1', XV('2')]], { size: S });
    fold(k, { key: 'rv-g' + i, src: ['rv-r' + i, 'all'], dst: ['rv-r' + i, 'R'], tex: ent(i), size: S, TG: T + 2, T: T + 3.6, map: [['r', ['a', 'p', 'b', 'q'].map(c => c + i), re(['5', '4'][i]), [cy(vals[i][0]), XV('1'), go(vals[i][1]), XV('2')]]] });
  });
  row(k, 'rv-z', [{ T: TZ, fly: 1, tx: `=${bvv('z')}` }], { x: X + 262, y: Y0, size: S });
  flyN(k, 'rv-z', TZ, [['z0', 'rv-r0', 'r', re('5')], ['z1', 'rv-r1', 'r', re('4')]], { size: S });
  term('rv-t', '行-向量规则', 'row-vector rule', 1330, 318, A(k, TZ + 1.5));
  // 证明：回到定义，数字一个都不算，最后和上面一模一样
  const YP = 590, YQ = 790;
  const E1 = `${XV(hc('w0', '1'))}${c1v('c')}${PL}${XV(hc('w1', '2'))}${c2v('d')}`;
  const E2 = `\\begin{bmatrix}${hc('a0', cy('1'))}\\cdot${hc('p0', XV('1'))}\\\\${hc('a1', cy('2'))}\\cdot${hc('p1', XV('1'))}\\end{bmatrix}${PL}\\begin{bmatrix}${hc('b0', go('2'))}\\cdot${hc('q0', XV('2'))}\\\\${hc('b1', go('1'))}\\cdot${hc('q1', XV('2'))}\\end{bmatrix}`;
  row(k, 'rv-d', [{ T: P0, tx: `A\\mathbf{x}${EQ}` }, { T: P1, fly: 1, tx: hc('R1', E1) }, { T: P2, tg: P2 - 3.4, tx: `${EQ}${hc('R2', E2)}` }], { x: X, y: YP, size: S });
  flyN(k, 'rv-d', P1, [['w0', 'rv-p', 'x0', XV('1')], ['c0', 'rv-p', 'm00', cy('1')], ['c1', 'rv-p', 'm10', cy('2')], ['w1', 'rv-p', 'x1', XV('2')], ['d0', 'rv-p', 'm01', go('2')], ['d1', 'rv-p', 'm11', go('1')]], { size: S });
  fold(k, { key: 'rv-g2', src: ['rv-d', 'R1'], dst: ['rv-d', 'R2'], tex: E1, size: S, TG: P2 - 3.4, T: P2, ops: [-1, -1, 0, -1, -1], map: [0, 1].flatMap(i => [['a' + i, 'c' + i, cy(C1[i])], ['p' + i, 'w0', XV('1'), undefined, i ? -46 : 46], ['b' + i, 'd' + i, go(C2[i])], ['q' + i, 'w1', XV('2'), undefined, i ? -46 : 46]]) });
  row(k, 'rv-f', [{ T: P3, tg: P3 - 3.4, tx: `${EQ}${hc('R', `\\begin{bmatrix}${hc('u0', ent(0))}\\\\${hc('u1', ent(1))}\\end{bmatrix}`)}` }], { x: 660, y: YQ, size: S });
  fold(k, { key: 'rv-g3', src: ['rv-d', 'R2'], dst: ['rv-f', 'R'], tex: E2, size: S, TG: P3 - 3.4, T: P3, br: [0, 3], ops: [0, 2, 3, 1, 2, 4], map: [0, 1].flatMap(i => [['a' + i, 'a' + i, cy(vals[i][0])], ['p' + i, 'p' + i, XV('1')], ['b' + i, 'b' + i, go(vals[i][1])], ['q' + i, 'q' + i, XV('2')]]) });
  [H0, H1].forEach((T, i) => { const m = k >= Q(T) ? A(k, T) * (i ? 1 : OUT(k, H1, 0.5)) : 0; mark('rv-r' + i, 'all', C.green, m * 1.2, 10, 4); mark('rv-f', 'u' + i, C.green, m * 1.2, 6, 0); cue('rv-h' + i, 'ding', k >= Q(T) && k < Q(T) + 0.3); });
  say(k, [[0, '一列一列配，要写一长串。换成一行一行算试试'], [T0 - 3.4, '第一行配 x：1 乘 1，加上 2 乘 2'], [T0 + 2, '等于 5'],
    [T1 - 3.4, '第二行配 x：2 乘 1，加上 1 乘 2'], [T1 + 2, '等于 4'], [TZ - 3.4, '竖着放好，就是 Ax'], [TZ + 1.5, '这叫行-向量规则'],
    [P0 - 2.5, '凭什么能这么算？回到定义'], [P1 - 3.4, '1 份第 1 列，加上 2 份第 2 列'], [P2 - 3.4, '把 1 和 2 乘进去，先别急着算'],
    [P3 - 3.4, '两个向量相加：同一个位置的并到一起'], [H0, '看第一行：和刚才的第一行一模一样'], [H1, '第二行也一样'], [H1 + 3, '换成别的数、更多的列，每一步都照样成立']]);
  frame();
}

/** 2.2.4 线性：先用数字在图上看，再用字母证 */
const UU = [2, 0], VV = [-1, 2], AUV = [2, 4], AVV = [3, 0];
const vi = s => col(C.violetD, s), gr = s => col(C.greenD, s), ph = s => '\\phantom{-}' + s;
const AmK = pre => `\\begin{bmatrix}${hc(pre + '00', '1')}&${hc(pre + '01', '2')}\\\\${hc(pre + '10', '2')}&${hc(pre + '11', '1')}\\end{bmatrix}`;
function linGraph(k, st) {      // st：各箭头的进度
  va(O2, AUV, C.violet, st.u, 1); vlab('li-au', vi('A\\mathbf{u}'), AUV, C.violetD, st.u >= 1 ? 1 : 0, -54, -30, G, 40);
  if (st.v > 0) { const o = mul2(st.m, AUV); if (st.m > 0) va(O2, AVV, C.green, 1, 0.22); va(o, add2(o, AVV), C.green, st.v, 1); vlab('li-av', gr('A\\mathbf{v}'), add2(o, [1.6, 0]), C.greenD, st.v >= 1 ? 1 : 0, 0, -44, G, 40); }
}
function lin(t, k, s) {
  bgManga(); LSH = 0; head('li', '— 2.2.4', '', 1); grid(1); leftOut(k, s);
  const X = 140, Y = [255, 390, 525, 665, 805], S = 40, TU = 8, TU2 = 13, GU = 15, TV = 22, TV2 = 27, GV = 29, MV = 35, TS = 45, TS2 = 50, TA = 57, TA2 = 62;
  const wk = OUT(k, GU, 0.5); base2(0.35 * wk);
  pl('li-A', `$A=${AmK('m')}$`, { x: X, y: Y[0], size: S, color: C.ink, a: A(k, 0) });
  pl('li-u', `$\\mathbf{u}=${cvt([vi('2'), vi('0')], 'u')}$`, { x: 400, y: Y[0], size: S, color: C.violetD, a: A(k, 1.5) });
  pl('li-v', `$\\mathbf{v}=${cvt([gr(hc('v0', '-1')), gr('\\phantom{-}' + hc('v1', '2'))])}$`, { x: 620, y: Y[0], size: S, color: C.greenD, a: A(k, 1.5) });
  const calc = (key, name, cc, cn, ns, src, sc, T, T2, res, y) => {
    const e = i => `${hc('a' + i, ['1', '2'][i])}\\cdot${hc('p' + i, cc(ns[0]))}+${hc('b' + i, ['2', '1'][i])}\\cdot${hc('q' + i, cc(ns[1]))}`, mt = `\\begin{bmatrix}${e(0)}\\\\${e(1)}\\end{bmatrix}`;
    row(k, key, [{ T, fly: 1, tx: `${name}=${hc('R1', mt)}` }, { T: T2, tg: T2 - 3.4, tx: `=${hc('R2', cvt(res.map(v => cc(v)), 'r'))}` }], { x: X, y, size: S });
    flyN(k, key, T, [0, 1].flatMap(i => [['a' + i, 'li-A', `m${i}0`, ['1', '2'][i]], ['b' + i, 'li-A', `m${i}1`, ['2', '1'][i]], ['p' + i, src, sc + 0, cc(ns[0]), cc(ns[0].replace(/[()]/g, ''))], ['q' + i, src, sc + 1, cc(ns[1])]]), { size: S });
    fold(k, { key: key + 'g', src: [key, 'R1'], dst: [key, 'R2'], tex: mt, size: S, TG: T2 - 3.4, T: T2, map: [0, 1].map(i => ['r' + i, ['a', 'p', 'b', 'q'].map(c => c + i), cc(res[i]), [['1', '2'][i], cc(ns[0]), ['2', '1'][i], cc(ns[1])]]) });
  };
  calc('li-1', vi('A\\mathbf{u}'), vi, 0, ['2', '0'], 'li-u', 'u', TU, TU2, ['2', '4'], Y[1]);
  calc('li-2', gr('A\\mathbf{v}'), gr, 0, ['(-1)', '2'], 'li-v', 'v', TV, TV2, ['3', '0'], Y[2]);
  const mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + FD)); GAP(MV, 0, FD);
  linGraph(k, { u: DR(k, GU, 2), v: DR(k, GV, 2), m: mv });
  cue('li-g1', 'whoosh', k >= Q(GU) && k < Q(GU) + 0.3); cue('li-g2', 'whoosh', k >= Q(GV) && k < Q(GV) + 0.3); cue('li-mv', 'whoosh', k >= Q(MV) && k < Q(MV) + 0.3);
  const EN = MV + 4, da = A(k, EN); dotAt(gp(...BV), C.ink, 9, da); vlab('li-b', '(5,4)', BV, C.ink, da, 66, -34, G, 38); cue('li-hit', 'ding', k >= Q(EN) && k < Q(EN) + 0.3);
  const UVm = `\\begin{bmatrix}${vi(hc('u0', '2'))}+${gr('(' + hc('v0', '-1') + ')')}\\\\${vi(hc('u1', '0'))}+${gr(hc('v1', '2'))}\\end{bmatrix}`;
  row(k, 'li-3', [{ T: TS, fly: 1, tx: `\\mathbf{u}+\\mathbf{v}=${hc('R1', UVm)}` }, { T: TS2, tg: TS2 - 3.4, tx: `=${hc('R2', cvt(['1', '2'], 's'))}` }], { x: X, y: Y[3], size: S });
  flyN(k, 'li-3', TS, [['u0', 'li-u', 'u0', vi('2')], ['u1', 'li-u', 'u1', vi('0')], ['v0', 'li-v', 'v0', gr('-1')], ['v1', 'li-v', 'v1', gr('2')]], { size: S });
  fold(k, { key: 'li-3g', src: ['li-3', 'R1'], dst: ['li-3', 'R2'], tex: UVm, size: S, TG: TS2 - 3.4, T: TS2, br: [0, 3], map: [0, 1].map(i => ['s' + i, ['u' + i, 'v' + i], ['1', '2'][i], [vi(['2', '0'][i]), gr(['-1', '2'][i])]]) });
  calc('li-4', 'A(\\mathbf{u}+\\mathbf{v})', x => x, 0, ['1', '2'], 'li-3', 's', TA, TA2, ['5', '4'], Y[4]);
  const fa = DR(k, TA2 + 1.5, 3); va(O2, BV, C.mid, fa, 1); vlab('li-ab', 'A(\\mathbf{u}+\\mathbf{v})', [2.9, 2.3], C.ink, fa >= 1 ? 1 : 0, 70, 34, G, 36); cue('li-hit2', 'ding', fa >= 1 && k < Q(TA2 + 1.5) + 3 * B + 0.3);
  say(k, [[0, '还是这个 A，再拿两个向量 u 和 v'], [TU - 3.4, 'A 乘 u：第 1 行配 u，第 2 行配 u'], [TU2 - 3.4, '得到 (2, 4)'], [GU, '画出来，这是 Au'],
    [TV - 3.4, 'A 乘 v，同样一行一行算'], [TV2 - 3.4, '得到 (3, 0)'], [GV, '画出来，这是 Av'], [MV, '把 Av 原样搬到 Au 的箭头尖上'], [EN, 'Au + Av，走到了 (5, 4)'],
    [TS - 3.4, '换个顺序：先把 u 和 v 加起来'], [TS2 - 3.4, '等于 (1, 2)'], [TA - 3.4, '再用 A 去乘'], [TA2 - 3.4, '算出来'], [TA2 + 1.5, '也是 (5, 4)：两条路，同一个终点']]);
  frame();
}
function lin2(t, k, s) {
  bgManga(); LSH = 0; head('li', '— 2.2.4', '', 1); grid(1);
  linGraph(k, { u: 1, v: 1, m: 1 }); dotAt(gp(...BV), C.ink, 9, 1); vlab('li-b', '(5,4)', BV, C.ink, 1, 66, -34, G, 38); va(O2, BV, C.mid, 1, 1); vlab('li-ab', 'A(\\mathbf{u}+\\mathbf{v})', [2.9, 2.3], C.ink, 1, 70, 34, G, 36);
  const X = 140, XR = 306, S = 40, a1 = '\\mathbf{a}_1', a2 = '\\mathbf{a}_2', cc = XV('c');
  const Y = [270, 405, 480, 555, 630, 745, 815, 885], T1 = 10, T2 = 17, T3 = 23, T4 = 29, T5 = 37, T6 = 43, T7 = 49;
  const U = i => vi('u_' + i), V = i => gr('v_' + i);
  pl('l2-A', `$A=\\begin{bmatrix}${hc('a1', a1)}&${hc('a2', a2)}\\end{bmatrix}$`, { x: X, y: Y[0], size: S, color: C.ink, a: A(k, 0) });
  pl('l2-u', `$\\mathbf{u}=${cvt([U(1), U(2)], 'u')}$`, { x: 440, y: Y[0], size: S, color: C.violetD, a: A(k, 0) });
  pl('l2-v', `$\\mathbf{v}=${cvt([V(1), V(2)], 'v')}$`, { x: 680, y: Y[0], size: S, color: C.greenD, a: A(k, 0) });
  pl('l2-1a', '$A(\\mathbf{u}+\\mathbf{v})$', { x: X, y: Y[1], size: S, color: C.ink, a: A(k, 5) });
  const L1 = `(${hc('u1', U(1))}+${hc('v1', V(1))})${hc('a1', a1)}+(${hc('u2', U(2))}+${hc('v2', V(2))})${hc('a2', a2)}`;
  row(k, 'l2-1', [{ T: T1, fly: 1, tx: '=' + hc('R', L1) }], { x: XR, y: Y[1], size: S });
  flyN(k, 'l2-1', T1, [['u1', 'l2-u', 'u0', U(1)], ['u2', 'l2-u', 'u1', U(2)], ['v1', 'l2-v', 'v0', V(1)], ['v2', 'l2-v', 'v1', V(2)], ['a1', 'l2-A', 'a1', a1], ['a2', 'l2-A', 'a2', a2]], { size: S });
  const TXT = { u1: U(1), A1: a1, v1: V(1), B1: a1, u2: U(2), A2: a2, v2: V(2), B2: a2 }, h2 = c => hc(c, TXT[c]);
  const AU = vi('A\\mathbf{u}'), AV = gr('A\\mathbf{v}');
  const L2 = `${h2('u1')}${h2('A1')}+${h2('v1')}${h2('B1')}+${h2('u2')}${h2('A2')}+${h2('v2')}${h2('B2')}`, L3 = `(${h2('u1')}${h2('A1')}+${h2('u2')}${h2('A2')})+(${h2('v1')}${h2('B1')}+${h2('v2')}${h2('B2')})`;
  const step = (n, T, tx, from, ftx, o) => { row(k, 'l2-' + n, [{ T, tg: T - 3.4, tx: '=' + hc('R', tx) }], { x: XR, y: Y[n], size: S }); fold(k, { key: 'l2-g' + n, src: ['l2-' + from, 'R'], dst: ['l2-' + n, 'R'], tex: ftx, size: S, TG: T - 3.4, T, ...o }); };
  step(2, T2, L2, 1, L1, { map: Object.keys(TXT).map(c => [c, { A1: 'a1', B1: 'a1', A2: 'a2', B2: 'a2' }[c] || c, TXT[c]]) });
  step(3, T3, L3, 2, L2, { map: Object.keys(TXT).map(c => [c, c, TXT[c], undefined, { u2: 44, A2: 44, v1: -44, B1: -44 }[c] || 0]) });
  step(4, T4, `${hc('au', AU)}+${hc('av', AV)}`, 3, L3, { ops: [1], map: [['au', ['u1', 'A1', 'u2', 'A2'], AU, [U(1), a1, U(2), a2]], ['av', ['v1', 'B1', 'v2', 'B2'], AV, [V(1), a1, V(2), a2]]] });
  pl('l2-5a', `$A(${cc}\\mathbf{u})$`, { x: X, y: Y[5], size: S, color: C.ink, a: A(k, 32.5) });
  const L5 = `(${hc('c1', cc)}${hc('u1', U(1))})${hc('a1', a1)}+(${hc('c2', cc)}${hc('u2', U(2))})${hc('a2', a2)}`, L6 = `${hc('c', cc)}(${hc('u1', U(1))}${hc('a1', a1)}+${hc('u2', U(2))}${hc('a2', a2)})`;
  row(k, 'l2-5', [{ T: T5, fly: 1, tx: '=' + hc('R', L5) }], { x: XR, y: Y[5], size: S });
  flyN(k, 'l2-5', T5, [['u1', 'l2-u', 'u0', U(1)], ['u2', 'l2-u', 'u1', U(2)], ['a1', 'l2-A', 'a1', a1], ['a2', 'l2-A', 'a2', a2]], { size: S });
  step(6, T6, L6, 5, L5, { br: [0, 3], ops: [0], map: [['c', ['c1', 'c2'], cc, [cc, cc]], ['u1', 'u1', U(1)], ['a1', 'a1', a1], ['u2', 'u2', U(2)], ['a2', 'a2', a2]] });
  step(7, T7, `${hc('c', cc)}\\,${hc('au', AU)}`, 6, L6, { map: [['c', 'c', cc], ['au', ['u1', 'a1', 'u2', 'a2'], AU, [U(1), a1, U(2), a2]]] });
  term('l2-t', '线性', 'linearity', 640, 870, A(k, T7 + 1.5));
  say(k, [[0, '换成别的数也对吗？把每个数都换成字母'], [T1 - 3.4, 'u + v 的第 1 个数配第 1 列，第 2 个数配第 2 列'], [T2 - 3.4, '括号拆开'], [T3 - 3.4, '带 u 的放一起，带 v 的放一起'],
    [T4 - 3.4, '第一堆就是 Au，第二堆就是 Av'], [32.5, '乘一个数 c 呢？'], [T5 - 3.4, '每个数前面都多一个 c'], [T6 - 3.4, 'c 是公共的，提到外面'], [T7 - 3.4, '括号里就是 Au'],
    [T7 + 1.5, '能拆开加，也能把数提出来：这叫线性']]);
  frame();
}

// ── 2.2.5：每一行都有主元 ⟹ 任何 b 都有解；没有 ⟹ 找得到无解的 b
const MGS = { x: [1110, 1250], bar: 1340, l: 1040, r: 1620 }, CX3 = 1480;
/** 一次行变换（前两列是数，最后一列是字母式子）：R_tgt += m·R_src */
function symOp(key, kk, st, rhs, rhsNew, op, ys) {
  MG = MGS;
  const cur = rowOp(key, kk, st, op, ys, false);
  const T = b => b * B, lb = 10, lu = ease.outCubic(seg(kk, T(2) - T(0.45), T(2))), done = kk >= T(6);
  const fu = seg(kk, T(lb) - T(0.6), T(lb)), after = seg(kk, T(lb), T(lb + 0.6));
  if (lu > 0 && after < 1) {
    const y = fu > 0 ? lerp(STY, ys[op.tgt], ease.inCubic(fu)) : lerp(ys[op.src], STY, lu);
    put(key + 'sy', '$' + (done ? `${op.m < 0 ? '-' : '+'}${Math.abs(op.m)}${rhs[op.src]}` : rhs[op.src]) + '$', { x: CX3 + (fu > 0 ? 60 * ease.inCubic(fu) : 0), y, size: done ? 42 : 50, color: done ? C.goldD : C.ink, anchor: 'c', a: 1 - after, extra: LB });
  }
  cue(key + 'syt', 'tap', kk >= T(lb) && kk < T(lb + 0.3));
  const fl = seg(kk, T(lb), T(lb + 0.7));
  if (fl > 0 && fl < 1) { ctx.save(); ctx.globalAlpha = 1 - fl; ctx.strokeStyle = C.gold; ctx.lineWidth = 6; for (let r = 0; r < 8; r++) { const th = r / 8 * 6.283, r0 = 50 + 10 * fl, r1 = 64 + 18 * fl; ctx.beginPath(); ctx.moveTo(CX3 + Math.cos(th) * r0, ys[op.tgt] + Math.sin(th) * r0 * 0.6); ctx.lineTo(CX3 + Math.cos(th) * r1, ys[op.tgt] + Math.sin(th) * r1 * 0.6); ctx.stroke(); } ctx.restore(); }
  return { cur, rhs: rhs.map((v, i) => i === op.tgt && kk >= T(lb) ? rhsNew : v) };
}
function symMat(pre, rows, rhs, ys, op, kk, colr) {
  MG = MGS;
  rows.forEach((r, i) => r.forEach((v, j) => {
    const tt = op ? tapB(j, false) * B : 0, ch = op && i === op.tgt && kk >= tt, pk = ch ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`${pre}${i}_${j}`, '$' + col(colr ? colr[j] : C.ink, fmt(v)) + '$', { x: MXX(j, v), y: ys[i], size: 50, color: ch ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(j, v), ys[i]] });
  }));
  rhs.forEach((s0, i) => put(`${pre}r${i}`, '$' + s0 + '$', { x: CX3, y: ys[i], size: 50, color: op && i === op.tgt && kk >= 10 * B ? C.orangeD : C.redD, anchor: 'c' }));
  brackets(MG.l, MG.r, ys[0] - 52, ys.at(-1) + 52, 1, MG.bar);
}
/** 左边对应的方程（一整行一个节点） */
function symEq(key, r, rhs, y, a = 1) {
  const t2 = (c, x, first) => c === 0 ? (first ? `0${x}` : `+\\,0${x}`) : `${c < 0 ? '-' : first ? '' : '+'}${Math.abs(c) === 1 ? '' : Math.abs(c)}${x}`;
  put(key, `$${t2(r[0], 'x_1', true)}${t2(r[1], 'x_2', false)}=${col(C.redD, rhs)}$`, { x: 170, y, size: 50, color: C.ink, a });
}
const RYS = [470, 570];
const AOP = { src: 0, tgt: 1, m: -2 };
const A2 = [[1, 2], [0, -3]];
function allb(t, k, s) {
  bgManga(); BIG(); LSH = 0;
  head('ab', '— 2.2.5', '', 1);
  const I = s.introB * B;
  const rhs0 = ['b_1', 'b_2'], rhs1 = ['b_1', 'b_2-2b_1'];
  let rows = SYS.map(r => r.slice(0, 2)), rhs = rhs0, op = null, kk = 0;
  if (k >= I) { kk = k - I; op = AOP; const r = symOp('ab', kk, rows, rhs0, rhs1[1], AOP, RYS); rows = r.cur; rhs = r.rhs; }
  symMat('am', rows, rhs, RYS, op, kk, null);
  rows.forEach((r, i) => symEq('ae' + i, r, rhs[i], RYS[i]));
  if (k < I) {
    put('ab-q', `$\\mathbf{b}=${cvt([col(C.redD, 'b_1'), col(C.redD, 'b_2')])}$`, { x: 1240, y: 760, size: 46, color: C.ink, a: A(k, 1.5) * OUT(k, 7, 0.4) });
    say(k, [[0, 'A 的两列随便组合，真能走到平面上每一个点吗？'], [1.5, '随便挑一个 b：两个数先叫 b₁、b₂'], [5, '一样化简']]);
    frame(); return;
  }
  say(k, [[I, '第二行减去第一行的 2 倍'], [I + 4 * B, '字母那一格也照样算：b₂ 减 2b₁']], true);
  frame();
}
function allb2(t, k) {
  bgManga(); BIG(); LSH = 0;
  head('ab', '— 2.2.5', '', 1);
  const rows = A2, rhs = ['b_1', 'b_2-2b_1'];
  symMat('am', rows, rhs, RYS, null, 0, null);
  rows.forEach((r, i) => symEq('ae' + i, r, rhs[i], RYS[i]));
  [[0, 0, 0.5], [1, 1, 2]].forEach(([i, j, t0]) => ring(MGS.x[j], RYS[i], 38, C.red, A(k, t0, 0.3)));
  put('ab-pv', '每一行都有主元', { x: 1330, y: 720, size: 40, weight: 900, color: C.redD, a: A(k, 3.5), anchor: 'c' });
  put('ab-c1', '最后一列不会出现 $0 = $ 非零数 → 一定有解', { x: 160, y: 760, size: 38, weight: 700, color: C.ink, a: A(k, 6) });
  put('ab-c2', `对每个 $\\mathbf{b}$ 都成立：两列张成整个平面`, { x: 160, y: 840, size: 38, weight: 700, color: C.ink, a: A(k, 10) });
  say(k, [[0.5, '看主元：第一行有'], [2, '第二行也有'], [3.5, '每一行都有主元'],
    [6, '那最后一列就不可能出现“0 = 非零数”，没有矛盾，就一定有解'],
    [10, '不管 b 是什么都成立：所以这两列真的张成了整个平面']]);
  frame();
}

/** 对比：两列在同一条线上 → 只能走到这条线 */
const M1 = [1, 2], M2 = [2, 4];
function line(t, k, s) {
  bgManga(); LSH = 0;
  head('ln', '— 2.2.5', '', 1);
  grid(1);
  const out = leftOut(k, s), fade = 1 - out;
  pl('ln-m', `$M=\\begin{bmatrix}${col(C.cyanD, '1')}&${col(C.goldD, '2')}\\\\${col(C.cyanD, '2')}&${col(C.goldD, '4')}\\end{bmatrix}$`, { x: 140, y: 330, size: 54, color: C.ink, a: A(k, 0) });
  const d1 = DR(k, 1.5, 2), d2 = DR(k, 3.5, 2);
  va(O2, M2, C.gold, d2, fade, 9); va(O2, M1, C.cyan, d1, fade, 6);
  if ((d1 > 0 && d1 < 1) || (d2 > 0 && d2 < 1)) cue('ln-w' + (d2 > 0 ? 2 : 1), 'whoosh');
  vlab('ln-l1', '\\text{第 1 列}', M1, C.cyanD, (d1 >= 1 ? 1 : 0) * fade, 84, 14, G, 30);
  vlab('ln-l2', '\\text{第 2 列}', M2, C.goldD, (d2 >= 1 ? 1 : 0) * fade, 84, 14, G, 30);
  const la = A(k, 6) * fade;
  if (la > 0) clipGrid(() => celLine(gp(...mul2(-30, M1)), gp(...mul2(30, M1)), 6, C.cyanD, la * 0.6));
  vlab('ln-sp', '\\mathrm{Span}', [2.6, 5.1], C.cyanD, la, 90, 0, G, 36);
  const ba = POP(k, 9.5); if (ba) { dotAt(gp(0, 1), C.red, 12, Math.min(1, ba) * fade); vlab('ln-b', '\\mathbf{b}=(0,1)', [0, 1], C.redD, Math.min(1, ba) * fade, -112, -6, G, 34); }
  cue('ln-bz', 'buzz', k >= Q(12) && k < Q(12) + 0.3);
  pl('ln-t', '第 2 列 = 2 × 第 1 列', { x: 140, y: 500, size: 40, weight: 700, color: C.ink, a: A(k, 3.5) });
  say(k, [[0, '换一个矩阵 M 看看'], [1.5, '第一列'], [3.5, '第二列正好是第一列的 2 倍：两支箭头在同一条线上'],
    [6, '怎么配权重，都只能走在这条线上'], [9.5, '线外的点，比如 b = (0, 1)'], [12, '永远走不到。用行化简怎么看出来？']]);
  frame();
}

const MOP = { src: 0, tgt: 1, m: -2 };
function bad(t, k, s) {
  bgManga(); BIG(); LSH = 0;
  head('bd', '— 2.2.5', '', 1);
  const I = s.introB * B;
  let rows = [M1.slice(), M2.slice()].map((_, i) => [[1, 2], [2, 4]][i]), rhs = ['b_1', 'b_2'], op = null, kk = 0;
  const after = k >= I;
  if (after) { kk = k - I; op = MOP; const r = symOp('bd', kk, rows, rhs, 'b_2-2b_1', MOP, RYS); rows = r.cur; rhs = r.rhs; }
  symMat('bm', rows, rhs, RYS, after ? op : null, kk, null);
  rows.forEach((r, i) => symEq('be' + i, r, rhs[i], RYS[i]));
  if (!after) say(k, [[0, '对 M 也随便取一个 b'], [2, '第二行减去第一行的 2 倍']]);
  else say(k, [[I, '第二行减去第一行的 2 倍']], true);
  frame();
}
function bad2(t, k) {
  bgManga(); BIG(); LSH = 0;
  head('bd', '— 2.2.5', '', 1);
  const T1 = 4, T2 = 8.5, T3 = 13;
  let rhsShow = ['b_1', 'b_2-2b_1'], rowsShow = [[1, 2], [0, 0]];
  if (k >= Q(T1)) rhsShow = ['0', '1'];
  if (k >= Q(T2) + 2 * B) rowsShow = [[1, 2], [2, 4]];
  symMat('bm', rowsShow, rhsShow, RYS, null, 0, null);
  rowsShow.forEach((r, i) => symEq('be' + i, r, rhsShow[i], RYS[i]));
  ring(MGS.x[0], RYS[0], 38, C.red, A(k, 0.5, 0.3));
  const za = A(k, 1.8) * OUT(k, T2, 0.4);
  hl(MGS.x[0] - 48, RYS[1] - 34, MGS.x[1] + 40, RYS[1] + 34, C.red, za, 0.18);
  put('bd-np', '这一行没有主元', { x: 1330, y: 680, size: 40, weight: 900, color: C.redD, a: za, anchor: 'c' });
  const sw = seg(k, Q(T1), Q(T1) + 0.4); if (sw > 0 && sw < 1) tapRingAt(CX3, RYS[1], sw);
  cue('bd-1', 'pop', k >= Q(T1) && k < Q(T1) + 0.3);
  put('bd-x', '$0 = 1$：不成立', { x: 170, y: 690, size: 40, weight: 900, color: C.redD, a: A(k, T1 + 1.5) * OUT(k, T2, 0.4) });
  const ba = A(k, T2) * OUT(k, T3 + 4, 0.4);
  if (ba > 0) { ctx.save(); ctx.globalAlpha = ba; ctx.strokeStyle = C.orangeD; ctx.lineWidth = 5; const y = 730, x0 = 1560, x1 = 1120; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x1 + 22, y - 14); ctx.lineTo(x1 + 22, y + 14); ctx.closePath(); ctx.fillStyle = C.orangeD; ctx.fill(); ctx.restore(); }
  put('bd-u', '撤销：第二行加回第一行的 2 倍', { x: 1340, y: 785, size: 32, weight: 700, color: C.orangeD, a: ba, anchor: 'c' });
  const ut = Q(T2) + 2 * B; cue('bd-un', 'tap', k >= ut && k < ut + 0.3);
  const uf = seg(k, ut, ut + 0.7); if (uf > 0 && uf < 1) [0, 1].forEach(j => tapRingAt(MGS.x[j], RYS[1], uf));
  put('bd-g', `$\\mathbf{b}=${cvt([col(C.redD, '0'), col(C.redD, '1')])}$：无解`, { x: 170, y: 790, size: 44, weight: 900, color: C.ink, a: A(k, T3) });
  say(k, [[0.5, '第一行有主元'], [1.8, '第二行全成了 0：没有主元'],
    [T1, '故意让右边等于 1'], [T1 + 1.5, '0 = 1，不成立'], [T2, '每一步行变换都能撤销：倒着做回去，解的情况不变'],
    [T3, '右边变成 (0, 1)：正是图上那个走不到的 b']]);
  frame();
}
function tapRingAt(x, y, fl) { ctx.save(); ctx.globalAlpha = 1 - fl; ctx.strokeStyle = C.gold; ctx.lineWidth = 6; for (let r = 0; r < 8; r++) { const th = r / 8 * 6.283, r0 = 36 + 10 * fl, r1 = 50 + 18 * fl; ctx.beginPath(); ctx.moveTo(x + Math.cos(th) * r0, y + Math.sin(th) * r0); ctx.lineTo(x + Math.cos(th) * r1, y + Math.sin(th) * r1); ctx.stroke(); } ctx.restore(); }

/** 四句话等价：每一个箭头都指回刚才证过的东西 */
function equiv(t, k) {
  bgManga(); BIG(); LSH = 0;
  head('eqv', '— 2.2.5', '', 1);
  const X = 200, Y = [300, 430, 560, 690], T = [2.5, 9, 16, 23];
  const L = ['任何 $\\mathbf{b}$，$A\\mathbf{x}=\\mathbf{b}$ 都有解', '任何 $\\mathbf{b}$ 都是 $A$ 的列的线性组合', '$A$ 的列张成整个 $\\mathbb{R}^m$（$m$ = $A$ 的行数）', '$A$ 的每一行都有主元'];
  L.forEach((s0, i) => {
    const a = A(k, T[i]);
    put('ev-n' + i, '①②③④'[i], { x: X, y: Y[i], size: 44, weight: 900, color: C.mid, a, anchor: 'c' });
    put('ev-l' + i, s0, { x: X + 50, y: Y[i], size: 44, weight: 700, color: C.ink, a });
  });
  // ①⇔②、②⇔③：右边竖线连起来；④⇒①、①⇒④：写在下面两行
  [[0, 1, 29, '$\\Leftrightarrow$ 同一个方程的两种写法'], [1, 2, 36, '$\\Leftrightarrow$ 张成 = 所有线性组合']].forEach(([a, b, t0, why], n) => {
    const al = A(k, t0); if (al <= 0) return;
    const xx = 1240, y0 = Y[a] + 8, y1 = Y[b] - 8;
    ctx.save(); ctx.globalAlpha = al; ctx.strokeStyle = C.mid; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(xx - 22, y0); ctx.lineTo(xx, y0); ctx.lineTo(xx, y1); ctx.lineTo(xx - 22, y1); ctx.stroke(); ctx.restore();
    put('ev-w' + n, why, { x: xx + 30, y: (Y[a] + Y[b]) / 2, size: 34, weight: 700, color: C.ink2, a: al });
    cue('ev-c' + n, 'tick', k >= Q(t0) && k < Q(t0) + 0.3);
  });
  [[43, '④ $\\Rightarrow$ ①：每行有主元，最后一列不会出现 $0=$ 非零数，一定有解'], [51, '① $\\Rightarrow$ ④：某行没主元，就能像刚才的 $M$ 那样造出无解的 $\\mathbf{b}$']].forEach(([t0, s0], n) => {
    const al = A(k, t0);
    put('ev-d' + n, s0, { x: X - 22, y: 800 + n * 64, size: 34, weight: 700, color: C.orangeD, a: al });
    cue('ev-d' + n, 'tick', k >= Q(t0) && k < Q(t0) + 0.3);
  });
  say(k, [[0, '把刚才的发现整理成四句话'], [2.5, '第一句：不管 b 是什么，Ax = b 都有解'], [9, '第二句：不管 b 是什么，都能用 A 的列组合出来'], [16, '第三句：A 的列张成整个 Rᵐ，m 是 A 的行数'], [23, '第四句：A 的每一行都有主元'],
    [29, '第一句和第二句，是同一个方程的两种写法'], [36, '第二句和第三句：张成，本来就是所有线性组合放在一起'],
    [43, '第四句推出第一句：每行有主元，就不会出现 0 = 非零数'], [51, '反过来，要是某行没有主元，刚才那招就能造出一个无解的 b'],
    [59, '四句话要么全对，要么全错'], [62, '最好查的是第四句：化简一下就知道']]);
  frame();
}

const EP_SCENES = { hook, title, prod, axes, bad3, meq, split, msol, msol2, rowv, lin, lin2, allb, allb2, line, bad, bad2, equiv };
const EP_CONT = new Set(['axes', 'bad3', 'meq', 'msol', 'msol2', 'lin2', 'allb2', 'bad2']);
const EP_FADE = new Set(['hook>title', 'title>prod']);
const EP_NOPANEL = new Set(['hook', 'title', 'prod', 'axes', 'bad3', 'meq', 'lin', 'lin2', 'line']);
const EP_KPOF = { prod: 1, axes: 1, bad3: 1, meq: 2, split: 2, msol: 2, msol2: 2, rowv: 3, lin: 4, lin2: 4, allb: 5, allb2: 5, line: 5, bad: 5, bad2: 5, equiv: 5 };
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
