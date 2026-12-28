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
    const kk = `${key}~${cls}${i}`, toC = glyphColor(t.el), fromC = o.from ?? o.color ?? toC;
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
    fly(kk, tx, fm ? sz * lerp(0.7, 1, mi) : sz, col, ma * mi, gx, gy);
    if (fm) fly(kk + 'f', ft, sz * lerp(1, 0.8, seg(e, 0.35, 0.5)), col, ma * mo, gx, gy);
  }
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
// 3.1 线性变换入门 —— 一个例子贯穿到底：剪切 T(x₁, x₂) = (x₁ + x₂, x₂)，矩阵 [[1,1],[0,1]]
const EPNO = '3.1';
const KPN = { 1: ['变换、定义域、陪域、像、值域', 'Transformation, Domain, Codomain, Image, Range'], 2: ['矩阵变换 x ↦ Ax', 'Matrix Transformation'],
  3: ['线性变换的定义', 'Linear Transformation'], 4: ['T(0) = 0 与叠加原理', 'T(0) = 0 & Superposition'],
  5: ['几何变换：剪切、投影、伸缩、旋转、反射', 'Shear, Projection, Scaling, Rotation, Reflection'], 6: ['齐次坐标与计算机图形', 'Homogeneous Coordinates'] };

// ── 2×2 矩阵小工具
const I2 = [[1, 0], [0, 1]];
const SH = [[1, 1], [0, 1]];                 // 主线：剪切
const mv = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]];
const mm = (A, B) => [[A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]], [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]]];
const lerpM = (A, B, u) => A.map((r, i) => r.map((v, j) => lerp(v, B[i][j], u)));
const ROT = th => [[Math.cos(th), -Math.sin(th)], [Math.sin(th), Math.cos(th)]];
const add2 = (a, b) => [a[0] + b[0], a[1] + b[1]], sc2 = (c, a) => [c * a[0], c * a[1]];
// 字母 F（主线里一直用它看“整张图怎么动”）
const FSH = [[0, 0], [0.5, 0], [0.5, 1], [1.1, 1], [1.1, 1.4], [0.5, 1.4], [0.5, 1.7], [1.3, 1.7], [1.3, 2.1], [0, 2.1]];

// ── 平面：原点、每格像素、裁剪框
const PLM = { ox: 1372, oy: 586, s: 64, clip: [904, 216, 942, 688] };   // 讲解页：右半边
const P = (pl, v) => [pl.ox + pl.s * v[0], pl.oy - pl.s * v[1]];
/** 背景层上的方格纸（换幕时不飞）：淡淡的原网格 + 变换后的网格 + 坐标轴。M = 当前矩阵（可平移 tr） */
function planeBg(pl, M = I2, a = 1, o = {}) {
  if (a <= 0.001) return;
  onCtx(ctxBg, () => gridDraw(pl, M, a, o));
}
function gridDraw(pl, M, a, o = {}) {
  const N = o.N ?? 14, tr = o.tr ?? [0, 0], c = ctx;
  c.save(); if (pl.clip) { c.beginPath(); c.rect(...pl.clip); c.clip(); }
  if (o.base !== false) {   // 原来的方格（不动）
    c.globalAlpha = a * 0.8; c.strokeStyle = '#CBD5EE'; c.lineWidth = 1.3; c.beginPath();
    for (let i = -N; i <= N; i++) { let p = P(pl, [i, -N]), q = P(pl, [i, N]); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); p = P(pl, [-N, i]); q = P(pl, [N, i]); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); }
    c.stroke();
  }
  const T = v => add2(mv(M, v), tr);
  c.globalAlpha = a * 0.75; c.strokeStyle = o.gcol ?? '#8EA3E0'; c.lineWidth = 1.8; c.beginPath();
  for (let i = -N; i <= N; i++) { if (!i) continue; let p = P(pl, T([i, -N])), q = P(pl, T([i, N])); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); p = P(pl, T([-N, i])); q = P(pl, T([N, i])); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); }
  c.stroke();
  c.globalAlpha = a; c.strokeStyle = C.ink; c.lineWidth = 3.2; c.beginPath();
  let p = P(pl, T([-N, 0])), q = P(pl, T([N, 0])); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]);
  p = P(pl, T([0, -N])); q = P(pl, T([0, N])); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke();
  c.restore();
}
/** 轴名（在内容层，跟着换幕飞） */
function axLab(pl, a = 1) {
  const [x0, y0, w] = pl.clip;
  put('pax1', '$x_1$', { x: x0 + w - 30, y: pl.oy + 28, size: 32, color: C.ink2, a, anchor: 'c', extra: LB });
  put('pax2', '$x_2$', { x: pl.ox - 30, y: y0 + 28, size: 32, color: C.ink2, a, anchor: 'c', extra: LB });
}
/** F 的原位置：虚线轮廓（变换时留个参照） */
function ghostF(pl, a) {
  if (a <= 0.001) return;
  const q = FSH.map(v => P(pl, v));
  ctx.save(); ctx.globalAlpha = a * 0.6; ctx.setLineDash([7, 6]); ctx.strokeStyle = C.goldD; ctx.lineWidth = 2.5;
  ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); ctx.restore();
}
function shapeF(pl, M, a = 1, tr = [0, 0], fill = C.gold) {
  if (a <= 0.001) return;
  const q = FSH.map(v => P(pl, add2(mv(M, v), tr)));
  ctx.save(); if (pl.clip) { ctx.beginPath(); ctx.rect(...pl.clip); ctx.clip(); }
  ctx.globalAlpha = a * 0.9; ctx.fillStyle = fill; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.lineJoin = 'round';
  ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
}
const vArrow = (pl, v, fill, a = 1, from = [0, 0], w = 7) => { if (a <= 0.001 || Math.hypot(v[0] - from[0], v[1] - from[1]) < 0.05) return; arrow(P(pl, from), P(pl, v), fill, w, a); };
const dot2 = (pl, v, fill, a = 1, r = 10) => dotAt(P(pl, v), fill, r, a);
/** 平面上的小标签（白色描边字），off = 像素偏移 */
function lab2(key, pl, v, html, colr, a, off = [0, -40], size = 34) {
  const p = P(pl, v), n = put(key, html, { x: p[0] + off[0], y: p[1] + off[1], size, color: colr, a, anchor: 'c', weight: 700 }); if (!n) return;
  const [w, h] = sizeOf(n), x = p[0] + off[0], y = p[1] + off[1];   // 不透明小牌子：字不压网格线
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x - w / 2 - 8, y - h / 2 - 2, w + 16, h + 4, 8); ctx.fill(); ctx.stroke(); ctx.restore();
}
const cv = (a, b) => `\\begin{bmatrix} ${a} \\\\ ${b} \\end{bmatrix}`;
const m22 = (a, b, c, d) => `\\begin{bmatrix} ${a} & ${b} \\\\ ${c} & ${d} \\end{bmatrix}`;
const pt = (a, b) => `(${a},\\ ${b})`;
const LX = 130;   // 左边文字起点
/** 一行左边的文字：淡入 + 从下浮上来 */
const L = (key, html, y, a, o = {}) => put(key, html, { x: o.x ?? LX, y: y + (1 - a) * 16, size: o.size ?? 46, color: o.color ?? C.ink, weight: o.weight ?? 500, a, anchor: o.anchor ?? 'l' });
/** 盖在某一行公式下面的直线下划线 */
function underline(key, cls, u, colr = C.gold) {
  const s = slots(key, cls)[0]; if (!s || u <= 0) return;
  ctx.save(); ctx.strokeStyle = colr; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(s.x - s.w / 2 - 4, s.y + s.h / 2 + 6); ctx.lineTo(s.x - s.w / 2 - 4 + (s.w + 8) * u, s.y + s.h / 2 + 6); ctx.stroke(); ctx.restore();
}
const easeIO = u => ease.inOutCubic(clamp(u, 0, 1));
/** 带颜色的格子；飞过去的数保持源头颜色 */
const hcc = (c, colr, s) => hc(c, col(colr, s));
/** 从另一个节点的格子飞过来（保持源头颜色） */
function flyS(k, key, cls, sk, sc, tx, k0, o = {}) {
  const s = slots(sk, sc)[0];
  land(k, key, cls, s ? [s.x, s.y] : 0, tx, k0, o);
}
/** 链式推导：某一段到 k0 才出现（一次一步） */
const stepIn = (key, cls, k, k0, d = 0.5) => boxIn(key, cls, k, Q(k0), Q(k0) + d);
/** 一行跟着飞行一起出现（飞行在 k0 落地，从 k0 − FD 起飞） */
const fA = (k, k0) => easeIO(seg(k, Q(k0) - FD, Q(k0) - FD + 0.5));
/** 一段矩阵动画：从 k0 开始 d 个单位里 0→1 */
const MT = (k, k0, d = 2.4) => { const s = Q(k0); return easeIO(seg(k, s, s + d)); };
const moveCue = (key, k, k0) => cue(key, 'whoosh', k >= Q(k0) && k < Q(k0) + 0.3);
function dashT(p, q, colr, a) { dashed(p, q, colr, 3, a * 0.7); }
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
function hlSlot(key, cls, colr, a) { const s = slots(key, cls)[0]; if (!s || a <= 0) return; hl(s.x - s.w / 2 - 6, s.y - s.h / 2 - 4, s.x + s.w / 2 + 6, s.y + s.h / 2 + 4, colr, 1, 0.35 * a); }

// ════════════════════════════════════════════════════════════════
/** Hook：一张方格纸 + 字母 F：推、转、拉；然后整体往右移，左边出问题 */
const PH = { ox: 960, oy: 520, s: 50, clip: null };
function hook(t, k) {
  bgManga();
  const MV = 9.5, mvu = easeIO(seg(k, Q(MV), Q(MV) + 1.6));
  const pl = { ...PH, ox: lerp(960, 1330, mvu) };
  const u1 = MT(k, 2, 1.6), u2 = MT(k, 4.5, 1.8), u3 = MT(k, 7, 1.6);
  let M = lerpM(I2, SH, u1);
  M = mm(ROT(Math.PI / 2 * u2), M);
  M = mm([[lerp(1, 1.25, u3), 0], [0, lerp(1, 0.8, u3)]], M);
  const ga = ease.outCubic(seg(k, 0, 0.5));
  const N = 3.5, Tm = v => P(pl, mv(M, v));
  if (ga > 0) {
    const cs = [[-N, -N], [N, -N], [N, N], [-N, N]].map(Tm);
    ctx.save(); ctx.globalAlpha = ga; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); cs.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#8EA3E0'; ctx.lineWidth = 1.8; ctx.beginPath();
    for (let i = -3; i <= 3; i++) { if (!i) continue; let p = Tm([i, -N]), q = Tm([i, N]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); p = Tm([-N, i]); q = Tm([N, i]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); let p = Tm([-N, 0]), q = Tm([N, 0]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); p = Tm([0, -N]); q = Tm([0, N]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.beginPath(); cs.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke();
    ctx.restore();
  }
  shapeF({ ...pl, s: pl.s * 1.25 }, M, A(k, 0.8, 0.4));
  [2, 4.5, 7].forEach((b, i) => moveCue('hw' + i, k, b));
  const mvEnd = Q(MV) + 1.6;
  const a1 = easeIO(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = easeIO(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = easeIO(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '整张图，每个点一起动', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `电脑是<span class="hk-key" style="color:${C.orangeD}">怎么算</span>的？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = easeIO(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '一张方格纸，上面画个字母 F'], [2, '推一下，整张图斜了'], [4.5, '转一下'], [7, '再拉一下'], [MV, '每个点都跟着动。电脑是怎么算出来的？']]);
  frame();
}

/** 标题：深色背景，片名从中间出现、慢慢变大，2 小节 */
function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '3.1 线性变换入门', en = 'Introduction to Linear Transformations';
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
  say(k, [[0, '3.1，线性变换入门']]);
  frame(TRANS.f);
}

// ════════════════════════════════════════════════════════════════
/** 3.1.1 先定一个规则，看一个点被送到哪；命名变换、定义域、陪域、像 */
const U0 = [1, 2], TU0 = mv(SH, U0);
const LAT = []; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (!(i === 1 && j === 2) && !(i === 0 && j === 0)) LAT.push([i, j]);
function rule(t, k) {
  bgManga(); BIG(); head('ru', '— 3.1.1');
  const pl = PLM; planeBg(pl, I2, 1); axLab(pl);
  const r = `T${pt('x_1', 'x_2')} = ${pt('x_1 + x_2', 'x_2')}`;
  L('ru-r', '$' + r + '$', 290, A(k, 0), { size: 50 });
  // 拿 (1, 2) 试一下：1 和 2 从平面上那个点的标签飞过来
  const da = A(k, 2, 0.4), mu = MT(k, 7, 1.6);
  if (mu <= 0) { dot2(pl, U0, C.cyan, da); }
  lab2('ru-u', pl, U0, `$${pt(hc('a', '1'), hc('b', '2'))}$`, C.cyanD, da, [-62, -36]);
  const ca = A(k, 3);
  const n = put('ru-c', `$T${pt(hcc('i1', C.cyanD, '1'), hcc('i2', C.cyanD, '2'))} = ${pt(hcc('c1', C.cyanD, '1') + ' + ' + hcc('c2', C.cyanD, '2'), hcc('c3', C.cyanD, '2'))} ${hc('eq', '= ' + pt(col(C.goldD, '3'), col(C.goldD, '2')))}$`, { x: LX, y: 400, size: 50, color: C.ink, a: ca });
  if (n) {
    const sa = slots('ru-u', 'a')[0], sb = slots('ru-u', 'b')[0];
    land(k, 'ru-c', 'i1', sa && [sa.x, sa.y], '1', 3, { from: C.cyanD, size: 34 });
    land(k, 'ru-c', 'i2', sb && [sb.x, sb.y], '2', 3, { from: C.cyanD, size: 34, silent: true });
    const i1 = slots('ru-c', 'i1')[0], i2 = slots('ru-c', 'i2')[0];
    if (k >= Q(3)) { land(k, 'ru-c', 'c1', i1 && [i1.x, i1.y], '1', 4.5); land(k, 'ru-c', 'c2', i2 && [i2.x, i2.y], '2', 4.5, { silent: true }); land(k, 'ru-c', 'c3', i2 && [i2.x, i2.y], '2', 4.5, { silent: true }); }
    else ['c1', 'c2', 'c3'].forEach(c => slots('ru-c', c).forEach(s => s.el.style.visibility = 'hidden'));
    boxIn('ru-c', 'eq', k, Q(5.6), Q(5.6) + 0.5);
  }
  // 点被送过去：沿弧线走，身后留一道虚线
  if (mu > 0) {
    const p0 = P(pl, U0), p1 = P(pl, TU0), q = [lerp(p0[0], p1[0], mu), lerp(p0[1], p1[1], mu)];
    dashT(p0, q, C.goldD, 1); dot2(pl, U0, C.cyan, 1); dotAt(q, C.gold, 10, 1);
    moveCue('ru-mv', k, 7);
  }
  lab2('ru-v', pl, TU0, `$${pt(3, 2)}$`, C.goldD, A(k, 8.8), [64, -36]);
  // 平面上的每个点一起走
  const lu = MT(k, 10, 2.2), la = A(k, 10, 0.4) * OUT(k, 13.6, 0.6);
  if (la > 0) LAT.forEach((v, i) => { const p0 = P(pl, v), p1 = P(pl, mv(SH, v)); const q = [lerp(p0[0], p1[0], lu), lerp(p0[1], p1[1], lu)]; dashT(p0, q, C.ink2, la * 0.6); dotAt(q, i % 2 ? C.cyan : C.violet, 7, la); });
  moveCue('ru-all', k, 10);
  // 命名
  term('ru-t', '变换', 'transformation', LX, 520, A(k, 14));
  L('ru-td', '每个输入，配一个输出', 520, A(k, 14), { x: LX + 140, size: 38, color: C.ink2, weight: 700 });
  L('ru-n', `$T:\\ ${hc('d', '\\mathbb{R}^2')} \\to ${hc('cd', '\\mathbb{R}^2')}$`, 660, A(k, 16.5), { size: 54 });
  const sd = slots('ru-n', 'd')[0], scd = slots('ru-n', 'cd')[0];
  if (sd) term('ru-dm', '定义域', 'domain', sd.x, 760, A(k, 17.5), 'c', 34);
  if (scd) term('ru-cd', '陪域', 'codomain', scd.x + 60, 760, A(k, 20), 'c', 34);
  // 像：标在 (3, 2) 旁边
  const ia = A(k, 22.5);
  if (ia > 0) { const p = P(pl, TU0); term('ru-im', '像', 'image', p[0] + 64, p[1] + 34, ia, 'c', 32); ring(p[0], p[1], 22, C.orangeD, ia, 4); }
  say(k, [[0, '先定一个规则：横坐标加上纵坐标，纵坐标不变'], [2, '拿点 (1, 2) 试试'], [4.5, '1 加 2 等于 3，纵坐标还是 2'],
    [7, '所以点 (1, 2) 被送到了 (3, 2)'], [10, '平面上每个点，都按这个规则搬到一个新位置'],
    [14, '给每个输入配一个输出，这样的规则叫变换'], [16.5, '这里的输入、输出都是平面上的点，也就是 R2 里的向量'], [17.5, '输入从哪里来，叫定义域'],
    [20, '输出允许落在哪里，叫陪域'], [22.5, '(3, 2) 叫 (1, 2) 的像']]);
  frame();
}
/** 3.1.1 值域：所有像组成的集合；先拿一个具体目标 (−1, 2) 算出从哪出发，再说换成别的数也一样 */
const BT = [-1, 2], BP = [BT[0] - BT[1], BT[1]];
function range(t, k) {
  bgManga(); BIG(); head('ra', '— 3.1.1');
  const pl = PLM; planeBg(pl, I2, 1); axLab(pl);
  term('ra-t', '值域', 'range', LX, 290, A(k, 0));
  L('ra-td', '所有的像放在一起', 290, A(k, 0), { x: LX + 140, size: 38, color: C.ink2, weight: 700 });
  const lu = MT(k, 1.5, 2), la = A(k, 1.5, 0.4) * OUT(k, 5.5, 0.6);
  if (la > 0) LAT.forEach(v => { const p0 = P(pl, v), p1 = P(pl, mv(SH, v)); dotAt([lerp(p0[0], p1[0], lu), lerp(p0[1], p1[1], lu)], C.gold, 7, la); });
  moveCue('ra-all', k, 1.5);
  L('ra-q', `值域 = <span class="s-w">整个平面</span>？`, 380, A(k, 5.5), { size: 46, weight: 900 });
  // 先挑一个目标：(−1, 2)
  const ba = A(k, 7.5);
  if (ba > 0) { const p = P(pl, BT); ring(p[0], p[1], 20, C.goldD, ba, 5); dotAt(p, C.gold, 8, ba); lab2('ra-b', pl, BT, `$(${hc('b1', '-1')},\\ ${hc('b2', '2')})$`, C.goldD, ba, [0, -46]); }
  // (x₁ + x₂, x₂) = (−1, 2)：两个数从目标的牌子飞过来
  const ea = A(k, 9.5);
  const ne = L('ra-e', `$${pt('x_1 + x_2', 'x_2')} ${hc('eqs', '=')} ${hc('pa', pt(hcc('e1', C.goldD, '-1'), hcc('e2', C.goldD, '2')))}$`, 470, ea, { size: 46 });
  if (ne) { boxIn('ra-e', 'eqs', k, Q(11.5) - FD, Q(11.5) - FD + 0.5); boxIn('ra-e', 'pa', k, Q(11.5) - FD, Q(11.5) - FD + 0.5);
    flyS(k, 'ra-e', 'e1', 'ra-b', 'b1', '-1', 11.5, { size: 34, from: C.goldD }); flyS(k, 'ra-e', 'e2', 'ra-b', 'b2', '2', 11.5, { size: 34, from: C.goldD, silent: true }); }
  // 第二个坐标：x₂ = 2
  const n2 = L('ra-e2', `$x_2 = ${hcc('f2', C.goldD, '2')}$`, 560, fA(k, 15.5), { size: 46 });
  if (n2) flyS(k, 'ra-e2', 'f2', 'ra-e', 'e2', '2', 15.5, { size: 46 });
  // 第一个坐标：x₁ + 2 = −1 → 2 移过去变号 → x₁ = −1 − 2 = −3
  const n3 = L('ra-e3', `$x_1 + ${hcc('h2', C.goldD, '2')} = ${hcc('h1', C.goldD, '-1')} ${hc('imp', '\\;\\Rightarrow\\; x_1 =')} ${hcc('g1', C.goldD, '-1')} ${hcc('g2', C.goldD, '-\\,2')} ${hc('g3', '= ' + col(C.cyanD, '-3'))}$`, 650, fA(k, 19.5), { size: 46 });
  if (n3) { flyS(k, 'ra-e3', 'h2', 'ra-e2', 'f2', '2', 19.5, { size: 46 }); flyS(k, 'ra-e3', 'h1', 'ra-e', 'e1', '-1', 19.5, { size: 46, silent: true });
    stepIn('ra-e3', 'imp', k, 21.5); flyS(k, 'ra-e3', 'g1', 'ra-e3', 'h1', '-1', 23.5, { size: 46 }); flyS(k, 'ra-e3', 'g2', 'ra-e3', 'h2', '-\\,2', 23.5, { size: 46, fromTex: '+2', silent: true });
    stepIn('ra-e3', 'g3', k, 25.5); }
  // 从 (−3, 2) 出发，正好打中 (−1, 2)
  const fa = A(k, 27.5, 0.4), fu = MT(k, 28.5, 1.6);
  if (fa > 0) {
    const p0 = P(pl, BP), p1 = P(pl, BT), q = [lerp(p0[0], p1[0], fu), lerp(p0[1], p1[1], fu)];
    dot2(pl, BP, C.cyan, fa); lab2('ra-x', pl, BP, `$(${col(C.cyanD, '-3')},\\ ${col(C.goldD, '2')})$`, C.cyanD, fa, [-10, 44]);
    if (fu > 0) { dashT(p0, q, C.goldD, 1); dotAt(q, C.gold, 9, 1); }
    moveCue('ra-mv', k, 28.5); cue('ra-hit', 'ding', fu >= 1 && k < Q(28.5) + 1.9);
  }
  // 换成别的数，每一步都一样
  L('ra-g', `换成任意 $(b_1,\\ b_2)$：$x_2 = b_2,\\ \\ x_1 = b_1 - b_2$`, 760, A(k, 31.5), { size: 38, weight: 700 });
  underline('ra-q', 'w', A(k, 34.5, 0.8));
  say(k, [[0, '所有的像放在一起，叫值域'], [1.5, '刚才那些点落到的位置，都在值域里'], [5.5, '这个变换的值域，是不是整个平面？'],
    [7.5, '随便挑一个目标，比如 (负 1, 2)，看能不能打中'], [9.5, '要让送过去的点正好等于它'], [13.5, '第二个坐标：x₂ 只能是 2'],
    [17.5, '第一个坐标：x₁ 加 x₂ 等于负 1'], [19.5, 'x₂ 是 2，所以 x₁ 加 2 等于负 1'], [21.5, '把 2 移到右边'], [23.5, '移过去变成减 2'], [25.5, '所以 x₁ 是负 3'], [27.5, '从 (负 3, 2) 出发'], [28.5, '正好打中目标'],
    [31.5, '换成别的目标，每一步都一样：x₂ 取 b₂，x₁ 取 b₁ 减 b₂'], [34.5, '不管目标在哪都打得中，所以值域就是整个平面']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.1.2 这个规则其实就是乘一个矩阵；再拿 (1, 2) 按“第几个数乘第几列”算一遍 */
const A1 = [1, 0], A2 = [1, 1];
function matT(t, k) {
  bgManga(); BIG(); head('mt', '— 3.1.2');
  const pl = PLM;
  const GK = 38.5, gu = MT(k, GK, 2.6);
  planeBg(pl, lerpM(I2, SH, gu), 1); axLab(pl);
  shapeF(pl, lerpM(I2, SH, gu), A(k, GK, 0.5));
  moveCue('mt-g', k, GK);
  // 补上省略的 1 和 0：先把每一项挪到新位置（直线滑过去），再一拍一个长出 1、1、0 x₁ +、1
  const KS = 3.5, KP = [5, 6, 7.5, 8.5], slid = k >= Q(KS) - FD, fd = easeIO(seg(k, Q(KS) - FD, Q(KS) - FD + 0.6));
  L('mt-r0', `$T(\\mathbf{x}) = ${hc('ob', cv(`${hc('o1', 'x_1')} ${hc('op', '+')} ${hc('o2', 'x_2')}`, hc('o3', 'x_2')))}$`, 330, Math.max(0.002, A(k, 0) * (1 - fd)), { size: 46 });   // 滑走后留一个看不见的节点，好量源头位置
  if (slid) ['o1', 'op', 'o2', 'o3'].forEach(c => slots('mt-r0', c).forEach(q => { q.el.style.visibility = 'hidden'; }));
  const ln1 = `${hcc('p', C.ink2, '1')}\\,${hc('y1', 'x_1')} ${hc('yp', '+')} ${hcc('q', C.ink2, '1')}\\,${hc('y2', 'x_2')}`, ln2 = `${hc('zz', `${hcc('r', C.ink2, '0')}\\,x_1 +`)} ${hcc('s', C.ink2, '1')}\\,${hc('z2', 'x_2')}`;
  if (L('mt-r', `$T(\\mathbf{x}) = ${hc('nb', cv(ln1, ln2))}$`, 330, fd, { size: 46 })) {
    const SRC = {}; ['o1', 'op', 'o2', 'o3'].forEach(c => { const q = slots('mt-r0', c)[0]; if (q) SRC[c] = [q.x, q.y]; });
    [['y1', 'o1', 'x_1'], ['yp', 'op', '+'], ['y2', 'o2', 'x_2'], ['z2', 'o3', 'x_2']].forEach(([d, sc, tx], i) => land(k, 'mt-r', d, SRC[sc] || 0, tx, KS, { size: 46, silent: i > 0 }));
    [['p', KP[0]], ['q', KP[1]], ['zz', KP[2]], ['r', KP[2]], ['s', KP[3]]].forEach(([c, kk]) => { stepIn('mt-r', c, k, kk, 0.6); });
    [0, 1, 2, 3].forEach(i => cue('mt-pop' + i, 'pop', k >= Q(KP[i]) && k < Q(KP[i]) + 0.3));
  }
  GAP(12.5, FD + 2.5);   // 四个数都补上以后先停一下，再搬进矩阵
  const ma = k >= Q(12.5) - FD ? 1 : 0;
  const mn = L('mt-m', `$= ${hc('br', m22(hcc('m0', C.ink2, '1'), hcc('m1', C.ink2, '1'), hcc('m2', C.ink2, '0'), hcc('m3', C.ink2, '1')))}\\,${hc('xx', cv('x_1', 'x_2'))}$`, 338, ma, { x: 560, size: 46 });
  if (mn) {
    const src = ['p', 'q', 'r', 's'].map(c => { const s = slots('mt-r', c)[0]; return s && [s.x, s.y]; });
    ['m0', 'm1', 'm2', 'm3'].forEach((c, i) => land(k, 'mt-m', c, src[i], ['1', '1', '0', '1'][i], 12.5, { d: 3, size: 46, from: C.ink2, silent: i > 0 }));
    boxIn('mt-m', 'br', k, Q(12.5) - FD, Q(12.5) - FD + 0.6); boxIn('mt-m', 'xx', k, Q(12.5) - FD, Q(12.5) - FD + 0.6);
    const s0 = slots('mt-m', 'm0')[0], s1 = slots('mt-m', 'm1')[0];   // 这个矩阵叫 A，名字一直留在它头上
    if (s0 && s1) put('mt-A', '$A$', { x: (s0.x + s1.x) / 2, y: s0.y - 64, size: 34, color: C.ink, a: A(k, 14.5), anchor: 'c' });
  }
  term('mt-t', '矩阵变换', 'matrix transformation', LX, 458, A(k, 14.5));
  L('mt-td', `$\\mathbf{x} \\mapsto A\\mathbf{x}$`, 458, A(k, 14.5), { x: LX + 300, size: 46 });
  L('mt-mn', `$A$ 有 2 列：$\\mathbf{x}$ 要有 2 个数才能乘`, 553, A(k, 17), { size: 36, weight: 700 });
  L('mt-mm', `$A$ 有 2 行：$A\\mathbf{x}$ 就有 2 个数`, 620, A(k, 19.5), { size: 36, weight: 700 });
  L('mt-g2', `一般地，$m \\times n$ 的 $A$：$T:\\ \\mathbb{R}^n \\to \\mathbb{R}^m$`, 687, A(k, 22), { size: 36, weight: 700, color: C.ink2 });
  // 拿 (1, 2) 试：点的牌子 → A[1;2] → 1·第1列 + 2·第2列 → (3, 2)
  const pa = A(k, 24.5) * OUT(k, GK, 0.5);
  if (pa > 0) { dot2(pl, U0, C.cyan, pa); lab2('mt-u', pl, U0, `$(${hc('a', '1')},\\ ${hc('b', '2')})$`, C.cyanD, pa, [-62, -36]); }
  const chain = `A\\,${hc('vb', cv(hcc('v1', C.cyanD, '1'), hcc('v2', C.cyanD, '2')))} ${hc('s2', `= ${hcc('w1', C.cyanD, '1')}\\cdot${hc('c1', cv(hcc('k1', C.ink2, '1'), hcc('k2', C.ink2, '0')))} + ${hcc('w2', C.cyanD, '2')}\\cdot${hc('c2', cv(hcc('k3', C.ink2, '1'), hcc('k4', C.ink2, '1')))}`)} ${hc('s3', '= ' + cv(col(C.goldD, '3'), col(C.goldD, '2')))}`;
  const nc = L('mt-c', '$' + chain + '$', 798, fA(k, 27.5), { size: 40 });
  if (nc) {
    boxIn('mt-c', 'vb', k, Q(27.5) - FD, Q(27.5) - FD + 0.6);
    const vv = [[908, 700], [708, 800]];   // 绕开左边几行字
    flyS(k, 'mt-c', 'v1', 'mt-u', 'a', '1', 27.5, { size: 34, via: vv }); flyS(k, 'mt-c', 'v2', 'mt-u', 'b', '2', 27.5, { size: 34, silent: true, via: vv });
    // 第二步：两个数从向量里飞出来，两列从 A 里飞出来（一起飞）
    boxIn('mt-c', 's2', k, Q(32) - FD, Q(32) - FD + 0.6);
    flyS(k, 'mt-c', 'w1', 'mt-c', 'v1', '1', 32, { size: 40 }); flyS(k, 'mt-c', 'w2', 'mt-c', 'v2', '2', 32, { size: 40, silent: true });
    [['k1', 'm0'], ['k2', 'm2'], ['k3', 'm1'], ['k4', 'm3']].forEach(([d, sc]) => flyS(k, 'mt-c', d, 'mt-m', sc, d === 'k2' ? '0' : '1', 32, { size: 46, silent: true, via: [[908, 380], [908, 930]] }));   // 绕右边空地下来，不穿过中间几行字
    stepIn('mt-c', 's3', k, 34.5);
  }
  // 平面上：先走 1 份第 1 列，再走 2 份第 2 列，正好到 (3, 2)
  const ca = A(k, 34.5) * OUT(k, GK, 0.5);
  if (ca > 0) {
    const u1 = MT(k, 34.5, 1.2), u2 = MT(k, 34.5 + 1.5, 1.4);
    vArrow(pl, sc2(Math.max(u1, 0.02), A1), C.cyan, ca); if (u2 > 0) vArrow(pl, add2(A1, sc2(2 * u2, A2)), C.violet, ca, A1);
    lab2('mt-a1', pl, [0.5, 0], '$1\\cdot$第1列', C.cyanD, ca, [0, 36], 36);
    lab2('mt-a2', pl, [2, 1], '$2\\cdot$第2列', C.violetD, ca * (u2 >= 1 ? 1 : 0), [92, 24], 36);
    if (u2 >= 1) { dot2(pl, TU0, C.gold, ca); lab2('mt-o', pl, TU0, `$${pt(3, 2)}$`, C.goldD, ca, [72, -30]); }
    moveCue('mt-ar', k, 34.5);
  }
  say(k, [[0, '把规则竖着写成一个向量'], [KS - 2, '先把每一项挪开，留出位置'], [KP[0], 'x₁ 前面其实有个 1'], [KP[1], 'x₂ 前面也是 1'], [KP[2], '第二行没有 x₁：就是 0 个 x₁'], [KP[3], 'x₂ 前面还是 1'], [12.5, '系数一起搬出来，正好是一个矩阵乘向量'],
    [14.5, '这个矩阵叫 A。用乘矩阵来定义的变换，叫矩阵变换'], [17, '为什么输入是平面上的点？A 有两列，x 得有两个数才能乘'],
    [19.5, 'A 有两行，乘出来也是两个数'], [22, '一般地，m 行 n 列的矩阵，把 Rn 送到 Rm'],
    [24.5, '拿刚才的点 (1, 2) 算一遍'], [27.5, 'A 乘 (1, 2)'], [29.5, '矩阵乘向量的规则：第 1 个数乘第 1 列，加上第 2 个数乘第 2 列'],
    [32, '1 份第 1 列，加 2 份第 2 列'], [34.5, '在纸上走一走：正好走到 (3, 2)，和规则算的一样'],
    [GK, '整张方格纸一起乘'], [GK + 2.5, '开头那个“推一下”，算的就是这个']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.1.3 线性：加得开、乘得开（在主线例子上看出来） */
const U = [1, 2], V = [2, -1], UV = add2(U, V);
function lin(t, k) {
  bgManga(); BIG(); head('li', '— 3.1.3');
  const pl = PLM;
  const gu = MT(k, 7, 2.6), M = lerpM(I2, SH, gu);
  planeBg(pl, M, 1); axLab(pl);
  moveCue('li-g', k, 7);
  const Tu = mv(M, U), Tv = mv(M, V), Tuv = mv(M, UV);
  L('li-0', '向量只会两件事：相加、数乘', 290, A(k, 0), { size: 40, weight: 700, color: C.ink2 });
  const pa = A(k, 2.5);
  if (pa > 0) {
    const ps = [[0, 0], Tu, Tuv, Tv].map(v => P(pl, v));
    ctx.save(); ctx.globalAlpha = pa * 0.18; ctx.fillStyle = C.mid; ctx.beginPath(); ps.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore();
    dashed(P(pl, Tu), P(pl, Tuv), C.ink2, 3, pa * 0.6); dashed(P(pl, Tv), P(pl, Tuv), C.ink2, 3, pa * 0.6);
  }
  vArrow(pl, Tu, C.cyan, A(k, 1)); vArrow(pl, Tv, C.violet, A(k, 1.8)); vArrow(pl, Tuv, C.gold, pa);
  const pre = gu > 0.5, mid = gu > 0 && gu < 1;
  const nb = (c, a, b) => `(${hc(c + 'a', a)},\\ ${hc(c + 'b', b)})`;
  lab2('li-u', pl, Tu, pre ? `$T(\\mathbf{u}) = ${nb('tu', 3, 2)}$` : `$\\mathbf{u} = ${pt(1, 2)}$`, C.cyanD, A(k, 1) * (mid ? 0 : 1), pre ? [-70, -34] : [-36, -34], 30);
  lab2('li-v', pl, Tv, pre ? `$T(\\mathbf{v}) = ${nb('tv', 1, -1)}$` : `$\\mathbf{v} = ${pt(2, -1)}$`, C.violetD, A(k, 1.8) * (mid ? 0 : 1), pre ? [-40, 34] : [-70, 26], 30);
  lab2('li-uv', pl, Tuv, pre ? `$T(\\mathbf{u}+\\mathbf{v}) = ${nb('tw', 4, 1)}$` : '$\\mathbf{u}+\\mathbf{v}$', C.goldD, pa * (mid ? 0 : 1), pre ? [40, -40] : [84, -30], 30);
  L('li-1', `$T(\\mathbf{u}+\\mathbf{v}) = T(\\mathbf{u}) + T(\\mathbf{v})$`, 400, A(k, 10.5), { size: 46 });
  const n1 = L('li-1n', `$${cv(hcc('a1', C.goldD, 4), hcc('a2', C.goldD, 1))} = ${cv(hcc('b1', C.cyanD, 3), hcc('b2', C.cyanD, 2))} + ${cv(hcc('c1', C.violetD, 1), hcc('c2', C.violetD, -1))}$`, 520, fA(k, 13.5), { size: 40 });
  if (n1) [['a1', 'twa', '4'], ['a2', 'twb', '1'], ['b1', 'tua', '3'], ['b2', 'tub', '2'], ['c1', 'tva', '1'], ['c2', 'tvb', '-1']].forEach(([d, sc, tx], i) =>
    flyS(k, 'li-1n', d, sc.startsWith('tw') ? 'li-uv' : sc.startsWith('tu') ? 'li-u' : 'li-v', sc, tx, 13.5, { size: 30, silent: i > 0 }));
  const sa = A(k, 15.5), su = MT(k, 15.5, 1.4), c2 = lerp(1, 2, su);
  if (sa > 0) { vArrow(pl, mv(M, sc2(c2, V)), C.violet, sa, [0, 0], 5); lab2('li-2v', pl, mv(M, sc2(2, V)), '$T(2\\mathbf{v})$', C.violetD, A(k, 17), [60, 30]); }
  L('li-2', `$T(2\\mathbf{v}) = 2\\,T(\\mathbf{v})$`, 620, A(k, 17), { size: 46 });
  term('li-t', '线性变换', 'linear transformation', LX, 740, A(k, 20));
  L('li-t2', `① $T(\\mathbf{u}+\\mathbf{v}) = T(\\mathbf{u})+T(\\mathbf{v})$　② $T(c\\mathbf{u}) = c\\,T(\\mathbf{u})$`, 850, A(k, 21.5), { size: 32, weight: 700 });
  say(k, [[0, '向量只会两件事：相加，数乘'], [1, '取两个向量 u 和 v'], [2.5, '它们的和，是平行四边形的对角线'],
    [7, '现在整张纸变一下'], [9.5, '平行四边形还是平行四边形'], [10.5, '对角线送过去，正好是两条边送过去再相加'], [13.5, '数一数：(4, 1) 等于 (3, 2) 加 (1, 负 1)'],
    [15.5, '把 v 拉长两倍再送过去'], [17, '等于先送过去再拉长两倍'],
    [20, '对加法和数乘都这么守规矩的变换，叫线性变换'], [21.5, '两条规矩：加得开，乘得开，对所有 u、v、c 都要成立']]);
  frame();
}
/** 3.1.3 证明：每个矩阵变换都是线性的。用同一个 A、同一组 u = (1, 2)、v = (2, −1)，数字不算出来，颜色一一对应 */
function flyMany(k, key, list, k0, size, o = {}) { list.forEach(([d, sk, sc, tx], i) => flyS(k, key, d, sk, sc, tx, k0, { size, silent: i > 0, ...o })); }
function linpf(t, k) {
  bgManga(); BIG(); head('lp', '— 3.1.3');
  const pl = PLM; planeBg(pl, I2, 1); axLab(pl);
  const cu = C.cyanD, cvv = C.violetD, S = 36;
  const ea = A(k, 0);
  vArrow(pl, U, C.cyan, ea); vArrow(pl, V, C.violet, ea);
  lab2('lp-u', pl, U, `$\\mathbf{u} = (${hc('a', 1)},\\ ${hc('b', 2)})$`, cu, ea, [-30, -34], 30);
  lab2('lp-v', pl, V, `$\\mathbf{v} = (${hc('a', 2)},\\ ${hc('b', -1)})$`, cvv, ea, [20, 34], 30);
  // 第 0 行：还是这个 A，两列叫 a₁、a₂；矩阵乘向量的规则
  L('lp-A', `$A = ${m22(1, 1, 0, 1)}$`, 300, ea, { size: S });
  L('lp-r', `$A\\mathbf{x} = x_1\\mathbf{a}_1 + x_2\\mathbf{a}_2$`, 300, A(k, 2.5), { x: LX + 300, size: S, color: C.ink2 });
  // ① 第 1 行：A(u + v) = A[1+2; 2+(−1)]
  const r1 = L('lp-1', `$A(\\mathbf{u}+\\mathbf{v}) ${hc('e', '= A' + cv(`${hcc('p', cu, 1)} + ${hcc('q', cvv, 2)}`, `${hcc('r', cu, 2)} + ${hcc('s', cvv, '(-1)')}`))}$`, 395, A(k, 5), { size: S });
  if (r1) { boxIn('lp-1', 'e', k, Q(8) - FD, Q(8) - FD + 0.6); flyMany(k, 'lp-1', [['p', 'lp-u', 'a', '1'], ['q', 'lp-v', 'a', '2'], ['r', 'lp-u', 'b', '2'], ['s', 'lp-v', 'b', '(-1)']], 8, 30); }
  // 第 2 行：= (1+2)a₁ + (2+(−1))a₂
  const r2 = L('lp-2', `$= (${hcc('p', cu, 1)} + ${hcc('q', cvv, 2)})\\,\\mathbf{a}_1 + (${hcc('r', cu, 2)} + ${hcc('s', cvv, '(-1)')})\\,\\mathbf{a}_2$`, 478, fA(k, 11), { x: LX + 60, size: S });
  if (r2) flyMany(k, 'lp-2', [['p', 'lp-1', 'p', '1'], ['q', 'lp-1', 'q', '2'], ['r', 'lp-1', 'r', '2'], ['s', 'lp-1', 's', '(-1)']], 11, S);
  // 第 3 行：u 的部分、v 的部分分开收
  const r3 = L('lp-3', `$= (${hcc('p', cu, 1)}\\,\\mathbf{a}_1 + ${hcc('r', cu, 2)}\\,\\mathbf{a}_2) + (${hcc('q', cvv, 2)}\\,\\mathbf{a}_1 + ${hcc('s', cvv, '(-1)')}\\,\\mathbf{a}_2)$`, 552, fA(k, 14), { x: LX + 60, size: S });
  if (r3) flyMany(k, 'lp-3', [['p', 'lp-2', 'p', '1'], ['r', 'lp-2', 'r', '2'], ['q', 'lp-2', 'q', '2'], ['s', 'lp-2', 's', '(-1)']], 14, S);
  L('lp-4', `$= ${col(cu, 'A\\mathbf{u}')} + ${col(cvv, 'A\\mathbf{v}')}$　①`, 624, A(k, 16.5), { x: LX + 60, size: S });
  cue('lp-ok1', 'ding', k >= Q(16.5) && k < Q(16.5) + 0.3);
  // ② A(2u) = (2·1)a₁ + (2·2)a₂ = 2(1a₁ + 2a₂) = 2Au
  const r5 = L('lp-5', `$A(2\\mathbf{u}) ${hc('e', `= (2\\cdot${hcc('p', cu, 1)})\\,\\mathbf{a}_1 + (2\\cdot${hcc('r', cu, 2)})\\,\\mathbf{a}_2`)} ${hc('f', `= 2\\,(${hcc('p2', cu, 1)}\\,\\mathbf{a}_1 + ${hcc('r2', cu, 2)}\\,\\mathbf{a}_2)`)} ${hc('g', `= 2\\,${col(cu, 'A\\mathbf{u}')}`)}$`, 708, A(k, 19), { size: 31 });
  if (r5) {
    boxIn('lp-5', 'e', k, Q(22) - FD, Q(22) - FD + 0.6); flyMany(k, 'lp-5', [['p', 'lp-u', 'a', '1'], ['r', 'lp-u', 'b', '2']], 22, 30);
    boxIn('lp-5', 'f', k, Q(25) - FD, Q(25) - FD + 0.6); flyMany(k, 'lp-5', [['p2', 'lp-5', 'p', '1'], ['r2', 'lp-5', 'r', '2']], 25, 31);
    stepIn('lp-5', 'g', k, 27.5);
  }
  cue('lp-ok2', 'ding', k >= Q(27.5) && k < Q(27.5) + 0.3);
  L('lp-6', '换成别的数、别的矩阵，每一步都一样', 785, A(k, 30), { size: 34, weight: 700, color: C.ink2 });
  L('lp-c', `所以：${TM('每个矩阵变换都是线性变换')}`, 852, A(k, 32.5), { size: 36, weight: 900 });
  say(k, [[0, '为什么矩阵变换一定守这两条规矩？还用这个 A 和 u、v'], [2.5, 'A 的第 1 列叫 a₁，第 2 列叫 a₂：A 乘向量就是第 1 个数乘 a₁，加第 2 个数乘 a₂'],
    [5, '先看第一条：u 加 v 乘进去'], [8, 'u 加 v 的两个数，就是 1 加 2，2 加负 1'], [11, '按规则：第 1 个数乘 a₁，第 2 个数乘 a₂'],
    [14, '把 u 的部分和 v 的部分分开收集'], [16.5, '正好是 A u 加 A v，第一条成立'],
    [19, '再看第二条：把 u 拉长两倍再乘'], [22, '两个数都多了一个 2'], [25, '把 2 提到外面'], [27.5, '就是 2 倍的 A u，第二条也成立'],
    [30, '换成别的数、别的矩阵，每一步都一样'], [32.5, '所以每个矩阵变换，都是线性变换']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.1.4 T(0) = 0；平移不是线性的 */
function zero(t, k) {
  bgManga(); BIG(); head('ze', '— 3.1.4');
  const pl = PLM;
  const g1 = MT(k, 0.5, 2.2);
  const g2 = MT(k, 15, 2.4) * (1 - MT(k, 22.5, 1.6));
  const M = lerpM(SH, I2, g1);
  const tr = [2 * g2, 1 * g2];
  planeBg(pl, M, 1, { tr }); axLab(pl);
  shapeF(pl, M, 1, tr);
  moveCue('ze-g1', k, 0.5); moveCue('ze-g2', k, 15); moveCue('ze-g3', k, 22.5);
  const o = P(pl, tr);
  ring(o[0], o[1], 22, C.red, A(k, 3), 5);
  lab2('ze-o', pl, tr, g2 > 0.5 ? `$T(\\mathbf{0}) = ${pt(2, 1)}$` : '$\\mathbf{0}$', C.redD, A(k, 3) * (g2 > 0 && g2 < 1 ? 0 : 1), g2 > 0.5 ? [-40, 46] : [-40, 40]);
  L('ze-1', `$T(\\mathbf{0}) = \\mathbf{0}$`, 290, A(k, 3), { size: 50 });
  const z2 = L('ze-2', `$T(\\mathbf{0}) = T(0\\cdot ${pt(col(C.cyanD, 1), col(C.cyanD, 2))}) ${hc('s2', `= 0\\cdot T${pt(col(C.cyanD, 1), col(C.cyanD, 2))}`)} ${hc('s3', `= 0\\cdot ${pt(col(C.goldD, 3), col(C.goldD, 2))}`)} ${hc('s4', '= \\mathbf{0}')}$`, 400, A(k, 6), { size: 34 });
  if (z2) { stepIn('ze-2', 's2', k, 8.5); stepIn('ze-2', 's3', k, 10.5); stepIn('ze-2', 's4', k, 12); }
  L('ze-2n', '换成任何向量，每一步都一样', 480, A(k, 13), { size: 34, color: C.ink2, weight: 700 });
  L('ze-3', `平移：$T(\\mathbf{x}) = \\mathbf{x} + ${pt(2, 1)}$`, 610, A(k, 14), { size: 42 });
  L('ze-4', `$T(\\mathbf{0}) = ${pt(2, 1)} \\neq \\mathbf{0}$`, 700, A(k, 18), { size: 44, color: C.redD });
  L('ze-5', `所以平移${TM('不是')}线性变换`, 800, A(k, 20), { size: 42, weight: 900 });
  cue('ze-x', 'buzz', k >= Q(18) && k < Q(18) + 0.3);
  say(k, [[0.5, '再推一次，盯住原点'], [3, '原点一动不动：线性变换一定把 0 送到 0'],
    [6, '为什么？0 就是 0 倍的 (1, 2)'], [8.5, '用第二条规矩，把 0 提到外面'], [10.5, '(1, 2) 被送到 (3, 2)，再乘 0'], [12, '就是 0'],
    [13, '换成任何向量，每一步都一样'],
    [14, '反过来看“平移”：每个点都挪 (2, 1)'], [15, '整张纸平移过去'], [18, '原点被挪到了 (2, 1)，不是 0'],
    [20, '线性变换必须把 0 送到 0，所以平移不是线性变换'], [22.5, '看着很简单的动作，也不一定是线性的']]);
  frame();
}
/** 3.1.4 叠加原理；所以直线还是直线、等距还是等距 */
function superp(t, k) {
  bgManga(); BIG(); head('su', '— 3.1.4');
  const pl = PLM;
  const gu = MT(k, 12.5, 2.6), M = lerpM(I2, SH, gu);
  planeBg(pl, M, 1, { gcol: '#C3CEEB' }); axLab(pl);
  moveCue('su-g', k, 12.5);
  L('su-1', `$T(c\\mathbf{u} + d\\mathbf{v}) = T(c\\mathbf{u}) + T(d\\mathbf{v})$`, 290, A(k, 0), { size: 40 });
  L('su-1n', '①', 290, A(k, 0), { x: 800, size: 36, color: C.ink2, weight: 900 });
  L('su-2', `$= c\\,T(\\mathbf{u}) + d\\,T(\\mathbf{v})$`, 380, A(k, 2.5), { x: LX + 165, size: 40 });
  L('su-2n', '②', 380, A(k, 2.5), { x: 800, size: 36, color: C.ink2, weight: 900 });
  term('su-t', '叠加原理', 'superposition', LX, 480, A(k, 5));
  L('su-3', '组合进去，组合出来', 480, A(k, 5), { x: LX + 210, size: 38, color: C.ink2, weight: 700 });
  L('su-4', `$(x_1,\\ 1) = ${pt(hc('a', 0), hc('b', 1))} + x_1${pt(hc('c', 1), hc('d', 0))}$`, 600, A(k, 8), { size: 40 });
  const n5 = L('su-5', `$T(x_1,\\ 1) ${hc('e', `= T(${hc('a', 0)},\\ ${hc('b', 1)}) + x_1 T(${hc('c', 1)},\\ ${hc('d', 0)})`)}$`, 690, A(k, 15.5) * (k >= Q(15.5) ? 1 : 0), { size: 40 });
  if (n5) { boxIn('su-5', 'e', k, Q(17.5) - FD, Q(17.5) - FD + 0.6); flyMany(k, 'su-5', [['a', 'su-4', 'a', '0'], ['b', 'su-4', 'b', '1'], ['c', 'su-4', 'c', '1'], ['d', 'su-4', 'd', '0']], 17.5, 40); }
  L('su-6', `$= ${pt(1, 1)} + x_1${pt(1, 0)}$`, 770, A(k, 19.5), { x: LX + 125, size: 40 });
  L('su-7', '还是直线，点还是等距；方向一样的线还是平行', 860, A(k, 22), { size: 34, weight: 900, color: C.orangeD });
  const la = A(k, 8);
  for (const yy of [1, 2]) {
    const a = yy === 1 ? la : A(k, 23.5);
    if (a <= 0) continue;
    const col = yy === 1 ? C.red : C.violet;
    ctx.save(); ctx.beginPath(); ctx.rect(...pl.clip); ctx.clip(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = 4;
    const p = P(pl, mv(M, [-12, yy])), q = P(pl, mv(M, [12, yy])); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore();
    for (let i = -3; i <= 3; i++) dotAt(P(pl, mv(M, [i, yy])), col, 7, a);
  }
  lab2('su-t0', pl, mv(M, [0, 1]), '$x_1 = 0$', C.redD, la, [-44, 34], 28);
  lab2('su-t1', pl, mv(M, [1, 1]), '$x_1 = 1$', C.redD, la, [44, 34], 28);
  say(k, [[0, '两条规矩合起来用：先拆加法'], [2.5, '再把 c、d 提出来'], [5, '组合进去，组合出来，这叫叠加原理'],
    [8, '它有什么用？看横线上等距的点：x₁ 每加 1，就多走一个 (1, 0)'], [12.5, '变换一下'],
    [15.5, '用叠加原理'], [17.5, '起点送过去，方向也送过去'], [19.5, '起点到了 (1, 1)，每步还是 (1, 0)'],
    [22, '所以直线还是直线，等距的点还是等距'], [23.5, '另一条横线方向一样，送过去还是平行：这就是网格不会弯的原因']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.1.5 几何变换：每种先看动作，再把一般的点乘进去，看出为什么 */
const GEO = [
  { id: 'sh', M: SH, zh: '剪切', en: 'shear', m: m22(1, 1, 0, 1), r: cv('x_1 + x_2', 'x_2'), why: '每个点往右推，推的距离 = 高度 $x_2$' },
  { id: 'pj', M: [[1, 0], [0, 0]], zh: '投影', en: 'projection', m: m22(1, 0, 0, 0), r: cv('x_1', '0'), why: '只留横坐标：落到正下方的影子' },
  { id: 'sc', M: [[2, 0], [0, 2]], zh: '伸缩', en: 'scaling', m: m22(2, 0, 0, 2), r: cv('2x_1', '2x_2'), why: '每个坐标都乘 2：整体放大两倍' },
  { id: 'ro', M: [[0, -1], [1, 0]], zh: '旋转', en: 'rotation', m: m22(0, -1, 1, 0), r: cv('-x_2', 'x_1'), why: '', hideF: k => A(k, 7) * OUT(k, 19, 0.5) },
  { id: 'rf', M: [[1, 0], [0, -1]], zh: '反射', en: 'reflection', m: m22(1, 0, 0, -1), r: cv('x_1', '-x_2'), why: '纵坐标变号：关于 $x_1$ 轴照镜子' },
];
/** 一种几何变换：0 出名字和矩阵；1.5 整张纸变过去；4.5 把一般的点乘进去；7 原因；末尾变回来 */
function geoOne(k, g, k0, len, pl, extra) {
  if (!(k >= Q(k0) - 0.01 && k < Q(k0 + len) - 0.01)) return;
  const E = Q(k0 + len);   // 下一段开始的那一拍：变回来、收字都按它倒着算（不会在字幕还没念完时就变回去）
  const ga = A(k, k0, 0.4) * (1 - seg(k, E - B, E - 0.5 * B));
  const u = MT(k, k0 + 1.5, 2.2) * (1 - easeIO(seg(k, E - 3 * B, E - B)));
  const M = lerpM(I2, g.M, u);
  planeBg(pl, M, 1); ghostF(pl, Math.min(1, u * 4) * (1 - (g.hideF ? g.hideF(k) : 0))); shapeF(pl, M, 1 - (g.hideF ? g.hideF(k) : 0)); axLab(pl);
  moveCue(g.id + 'g1', k, k0 + 1.5); cue(g.id + 'g2', 'whoosh', k >= E - 3 * B && k < E - 3 * B + 0.3);
  term('g-' + g.id, g.zh, g.en, LX, 300, ga);
  const gm = L('g-' + g.id + 'm', `$${g.m}${cv('x_1', 'x_2')} ${hc('res', '= ' + g.r)}$`, 470, A(k, k0 + 4.5) * ga, { size: 46 });
  if (gm) stepIn('g-' + g.id + 'm', 'res', k, k0 + 5.75);
  if (g.why) L('g-' + g.id + 'w', g.why, 610, A(k, k0 + 7) * ga, { size: 38, weight: 700, color: C.ink2 });
  if (extra) extra(k, M, ga, u);
}
function geoA(t, k) {
  bgManga(); BIG(); head('ga', '— 3.1.5');
  const pl = PLM;
  geoOne(k, GEO[0], 0, 11, pl);
  geoOne(k, GEO[1], 11, 15, pl, (k, M, ga) => {
    const ra = A(k, 11 + 9.5) * ga;
    if (ra > 0) {
      ctx.save(); ctx.beginPath(); ctx.rect(...pl.clip); ctx.clip(); ctx.globalAlpha = ra * 0.6; ctx.strokeStyle = C.gold; ctx.lineWidth = 10;
      const p = P(pl, [-8, 0]), q = P(pl, [8, 0]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore();
      lab2('pj-r', pl, [-4.5, 0], '值域', C.goldD, ra, [0, -36], 32);
      const b = P(pl, [-3, 2]); ring(b[0], b[1], 18, C.red, ra, 4);
      lab2('pj-b', pl, [-3, 2], '$(-3,\\ 2)$ 打不中', C.redD, ra, [0, -44], 30);
    }
    L('pj-v', `值域只有 $x_1$ 轴：${TM('值域 ≠ 陪域')}`, 720, A(k, 11 + 9.5) * ga, { size: 38, weight: 700 });
  });
  geoOne(k, GEO[2], 26, 11, pl);
  if (k >= Q(37) - 0.01 || k < -0.01) { planeBg(pl, I2, 1); axLab(pl); }
  say(k, [[0, '我们的主线例子，其实有名字：剪切'], [1.5, '整张纸像一摞书，被横着推了一下'], [4.5, '一般的点乘进去'], [7, '每个点往右推，推多远看它有多高'],
    [11, '第二种：投影'], [12.5, '整张纸被压扁到 x₁ 轴上'], [15.5, '乘进去：纵坐标变成 0'], [18, '只留下横坐标，就是正下方的影子'],
    [20.5, '纵坐标不是 0 的点永远打不中：值域只有 x₁ 轴，比陪域小'],
    [26, '第三种：伸缩'], [27.5, '整张纸放大两倍'], [30.5, '乘进去：每个坐标都乘 2'], [33, '离原点的距离也变成两倍']]);
  frame();
}
function geoB(t, k) {
  bgManga(); BIG(); head('gb', '— 3.1.5');
  const pl = PLM;
  geoOne(k, GEO[3], 0, 21, pl, (k, M, ga) => {
    const ta = A(k, 7) * ga, th = Math.PI / 2 * MT(k, 10, 2.4), X = [3, 1.5];
    if (ta <= 0) return;
    const R = ROT(th), tri3 = [[0, 0], [X[0], 0], X].map(v => P(pl, mv(R, v)));
    if (th > 0) { const o3 = [[0, 0], [X[0], 0], X].map(v => P(pl, v)); ctx.save(); ctx.globalAlpha = ta * 0.5; ctx.setLineDash([8, 8]); ctx.strokeStyle = C.goldD; ctx.lineWidth = 3; ctx.beginPath(); o3.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); ctx.restore(); }
    ctx.save(); ctx.globalAlpha = ta; ctx.fillStyle = 'rgba(232,196,104,0.35)'; ctx.strokeStyle = C.goldD; ctx.lineWidth = 4; ctx.beginPath(); tri3.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    const fin = th >= Math.PI / 2 - 1e-6, pre = th <= 1e-6, la = ta * (pre || fin ? 1 : 0);
    lab2('ro-l1', pl, mv(R, [X[0] / 2, 0]), '$x_1$', C.goldD, la, fin ? [30, 0] : [0, 30], 32);
    lab2('ro-l2', pl, mv(R, [X[0], X[1] / 2]), '$x_2$', C.goldD, la, fin ? [0, -34] : [34, 0], 32);
    dotAt(P(pl, mv(R, X)), C.cyan, 9, ta);
    lab2('ro-p', pl, mv(R, X), fin ? '$(-x_2,\\ x_1)$' : '$(x_1,\\ x_2)$', C.cyanD, la, fin ? [-110, -10] : [90, -10], 32);
    moveCue('ro-tri', k, 10);
    L('ro-w', '整个三角形转 90°：横边竖起来，竖边倒向左边', 610, A(k, 13.5) * ga, { size: 34, weight: 700, color: C.ink2 });
    L('ro-w2', `顶点 $(x_1,\\ x_2)$ 就到了 $(-x_2,\\ x_1)$`, 690, A(k, 16) * ga, { size: 38, weight: 700 });
  });
  geoOne(k, GEO[4], 21, 11, pl);
  if (k >= Q(32) - 0.01) { planeBg(pl, I2, 1); axLab(pl); }
  say(k, [[0, '第四种：旋转'], [1.5, '整张纸逆时针转 90 度'], [4.5, '乘进去：(x₁, x₂) 变成 (负 x₂, x₁)'], [7, '为什么这就是转 90 度？看这个直角三角形'],
    [10, '把整个三角形转 90 度'], [13.5, '横边 x₁ 竖了起来，竖边 x₂ 倒向左边'], [16, '所以顶点正好落在 (负 x₂, x₁)，和矩阵算的一样'],
    [21, '最后一种：反射'], [22.5, '关于 x₁ 轴照镜子，F 上下颠倒'], [25.5, '乘进去：纵坐标变号'], [28, '上面的点翻到下面，离轴一样远，就是照镜子']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.1.6 齐次坐标：多写一个 1，平移就变成三维里的矩阵变换 */
function camH(k, total) {
  const u = seg(k, 0, total);
  return camera3d({ W: 1920, H: 1080, pitch: 0.42, yaw: lerp(-0.55, -0.75, u), dist: 26, focal: 3300, target: M([1.6, 1.4, 0.6]), cx: 1440, cy: 600 });
}
function homog(t, k) {
  bgManga(); BIG(); head('ho', '— 3.1.6');
  const cam = camH(k, 36);
  const ra = A(k, 0);
  const tu = MT(k, 22, 2.6);
  const layer = (z, a, col) => {
    if (a <= 0.001) return;
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.beginPath();
    for (let i = -1; i <= 5; i++) { let p = pr(cam, [i, -1, z]), q = pr(cam, [i, 5, z]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); p = pr(cam, [-1, i, z]); q = pr(cam, [5, i, z]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
    const cs = [[-1, -1, z], [5, -1, z], [5, 5, z], [-1, 5, z]].map(p => pr(cam, p));
    ctx.globalAlpha = a * 0.12; ctx.fillStyle = C.mid; ctx.beginPath(); cs.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
    ctx.restore();
  };
  layer(0, ra * 0.7, '#9FB0DF');
  [[[-1, 0, 0], [5.6, 0, 0]], [[0, -1, 0], [0, 5.6, 0]], [[0, 0, 0], [0, 0, 2.4]]].forEach(([p, q]) => inkLine(pr(cam, p), pr(cam, q), 4.5, C.ink, ra * 0.85));
  [['$x_1$', [6, 0, 0]], ['$x_2$', [0, 6, 0]], ['$x_3$', [0, 0, 2.75]]].forEach(([s, Pp], i) => { const p = pr(cam, Pp); put('hax' + i, s, { x: p[0], y: p[1], size: 34, color: C.ink, a: ra, anchor: 'c', extra: LB }); });
  const la = A(k, 6.5);
  layer(1, la, '#6F86D6');
  const z1 = pr(cam, [5, 5, 1]); put('h-z1', '$x_3 = 1$ 这一层', { x: z1[0] + 20, y: z1[1] - 30, size: 30, color: C.ink2, a: la, anchor: 'l', extra: LB, weight: 700 });
  const F3 = (z, off, a, fill) => { if (a <= 0.001) return; const q = FSH.map(v => pr(cam, [v[0] * 1.2 + off[0], v[1] * 1.2 + off[1], z])); ctx.save(); ctx.globalAlpha = a * 0.9; ctx.fillStyle = fill; ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); };
  // 黄色 F 的影子：竖直投到地面（灰色），四角用虚线连上去，一眼看出它在 x₃ = 1 这一层
  const sha = la, fo = [2 * tu, 1 * tu];
  if (sha > 0.001) {
    const q0 = FSH.map(v => pr(cam, [v[0] * 1.2 + fo[0], v[1] * 1.2 + fo[1], 0]));
    ctx.save(); ctx.globalAlpha = sha * 0.28; ctx.fillStyle = '#5A6680'; ctx.beginPath(); q0.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore();
    [0, 3, 8, 9].forEach(i => { const v = FSH[i]; dashed(pr(cam, [v[0] * 1.2 + fo[0], v[1] * 1.2 + fo[1], 0]), pr(cam, [v[0] * 1.2 + fo[0], v[1] * 1.2 + fo[1], 1]), C.ink2, 2, sha * 0.6); });
  }
  F3(0, [0, 0], A(k, 25.5), C.cyan);
  F3(1, fo, la, C.gold);
  // 一根从地面立到 x₃ = 1 的柱子：变换后底不动、顶挪 (2, 1)，整根被推斜（三维里的剪切）
  const pa2 = A(k, 19);
  if (pa2 > 0) { inkLine(pr(cam, [0, 0, 0]), pr(cam, [2 * tu, tu, 1]), 6, C.violetD, pa2); }
  moveCue('h-tr', k, 22);
  if (tu > 0) { const p = pr(cam, [0, 0, 1]), q = pr(cam, [2 * tu, tu, 1]); arrow(p, q, C.red, 5, Math.min(1, tu * 3)); }
  originDot(cam, ra);
  L('h-0', '平移不是线性的，可电脑只想做矩阵乘法', 290, A(k, 0), { size: 36, weight: 700, color: C.ink2 });
  L('h-1', `$${cv('x_1', 'x_2')} \\to \\begin{bmatrix} x_1 \\\\ x_2 \\\\ 1 \\end{bmatrix}$`, 420, A(k, 3), { size: 40 });
  term('h-t', '齐次坐标', 'homogeneous coordinates', 450, 410, A(k, 4.5), 'l', 38);
  const mt = `\\begin{bmatrix} 1 & 0 & ${hc('t1', '2')} \\\\ 0 & 1 & ${hc('t2', '1')} \\\\ 0 & 0 & 1 \\end{bmatrix}\\begin{bmatrix} x_1 \\\\ x_2 \\\\ 1 \\end{bmatrix} ${hc('res', `= \\begin{bmatrix} ${hc('r1', 'x_1 + 2')} \\\\ ${hc('r2', 'x_2 + 1')} \\\\ 1 \\end{bmatrix}`)}`;
  if (L('h-2', '$' + mt + '$', 630, A(k, 10), { size: 38 })) stepIn('h-2', 'res', k, 16);
  hlSlot('h-2', 't1', C.gold, A(k, 13.5)); hlSlot('h-2', 't2', C.gold, A(k, 13.5));
  hlSlot('h-2', 'r1', C.cyan, A(k, 16)); hlSlot('h-2', 'r2', C.cyan, A(k, 16));
  L('h-3', '在 $x_3 = 1$ 这一层上看：正好平移了 $(2,\\ 1)$', 800, A(k, 19), { size: 32, weight: 700 });
  L('h-4', `整个三维空间：地面不动，越高挪得越多，是${TM('线性的')}`, 870, A(k, 27.5), { size: 32, weight: 700 });
  const z0 = pr(cam, [0, 0, 0]); put('h-gf', '地面上的 F：不动', { x: z0[0] - 70, y: z0[1] + 58, size: 28, color: C.cyanD, a: A(k, 25.5), anchor: 'r', extra: LB, weight: 700 });
  say(k, [[0, '平移不是线性的，可电脑偏偏想把所有动作都写成矩阵'], [3, '妙招：每个点多写一个 1'], [4.5, '这叫齐次坐标'],
    [6.5, '在三维里看，这些点都在 x₃ 等于 1 的这一层上'], [10, '找一个 3 乘 3 的矩阵乘上去'], [13.5, '平移的量放在最后一列'],
    [16, '乘出来：x₁ 加 2，x₂ 加 1，最后还是 1'], [19, '在这一层上看，F 正好平移了 (2, 1)'], [22, '平移一下'],
    [25.5, '在二维里看，它确实是平移，不是线性的；可同一个矩阵乘地面上的 F，F 一动不动'],
    [27.5, '从地面立到这一层的柱子，底不动，顶挪了 (2, 1)：整个三维空间被推斜了'],
    [29.5, '越高挪得越多，原点不动：这是三维里的线性变换，平移只是它在 x₃ 等于 1 这一层的样子'],
    [32, '所以游戏里的移动、旋转、缩放，全都能写成矩阵，一乘就完']]);
  frame();
}

const EP_SCENES = { hook, title, rule, range, matT, lin, linpf, zero, superp, geoA, geoB, homog };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>rule']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { rule: 1, range: 1, matT: 2, lin: 3, linpf: 3, zero: 4, superp: 4, geoA: 5, geoB: 5, homog: 6 };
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
