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
/** 一段矩阵动画：从 k0 开始 d 个单位里 0→1 */
const MT = (k, k0, d = 2.4) => { const s = Q(k0); return easeIO(seg(k, s, s + d)); };
const moveCue = (key, k, k0) => cue(key, 'whoosh', k >= Q(k0) && k < Q(k0) + 0.3);
function dashT(p, q, colr, a) { dashed(p, q, colr, 3, a * 0.7); }
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
function hlSlot(key, cls, colr, a) { const s = slots(key, cls)[0]; if (!s || a <= 0) return; hl(s.x - s.w / 2 - 6, s.y - s.h / 2 - 4, s.x + s.w / 2 + 6, s.y + s.h / 2 + 4, colr, 1, 0.35 * a); }

/** 带颜色的格子；飞过去的数保持源头颜色 */
const hcc = (c, colr, s) => hc(c, col(colr, s));
/** 从另一个节点的格子飞过来（保持源头颜色） */
function flyS(k, key, cls, sk, sc, tx, k0, o = {}) { const s = slots(sk, sc)[0]; land(k, key, cls, s ? [s.x, s.y] : 0, tx, k0, o); }
function flyMany(k, key, list, k0, size, o = {}) { list.forEach(([d, sk, sc, tx], i) => flyS(k, key, d, sk, sc, tx, k0, { size, silent: i > 0, ...o })); }
/** 链式推导：某一段到 k0 才出现（一次一步） */
const stepIn = (key, cls, k, k0, d = 0.5) => boxIn(key, cls, k, Q(k0), Q(k0) + d);
/** 一行跟着飞行一起出现（飞行在 k0 落地，从 k0 − FD 起飞） */
const fA = (k, k0) => easeIO(seg(k, Q(k0) - FD, Q(k0) - FD + 0.5));
// ════════════════════════════════════════════════════════════════
// 3.2 线性变换的矩阵 —— 一个例子贯穿到底：关于直线 x₂ = x₁ 的镜面反射
const EPNO = '3.2';
const KPN = { 1: ['标准矩阵', 'Standard Matrix'], 2: ['线性映射的基本定理', 'Determined by T(e₁), …, T(eₙ)'],
  3: ['满射与单射', 'Onto & One-to-One'], 4: ['用标准矩阵判断单射、满射', 'Testing with the Standard Matrix'] };
const SW = [[0, 1], [1, 0]];                 // 主线：镜子（交换两个坐标）
const E1 = [1, 0], E2 = [0, 1];
const PL2 = { ...PLM, s: 84 };
/** 镜子：过原点、斜 45° 的金色虚线 */
function mirrorLine(pl, a) {
  if (a <= 0.001) return;
  ctx.save(); ctx.beginPath(); ctx.rect(...pl.clip); ctx.clip(); ctx.globalAlpha = a; ctx.strokeStyle = C.goldD; ctx.lineWidth = 5; ctx.setLineDash([18, 10]);
  const p = P(pl, [-8, -8]), q = P(pl, [8, 8]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore();
}
const eArrows = (pl, M, a, la = a, keys = ['e1', 'e2'], labs = ['$\\mathbf{e}_1$', '$\\mathbf{e}_2$']) => {
  const p1 = mv(M, E1), p2 = mv(M, E2);
  vArrow(pl, p1, C.cyan, a); vArrow(pl, p2, C.violet, a);
  const off = v => { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L * 58, -v[1] / L * 40]; };   // 标签放在箭头尖的延长线上
  lab2(keys[0], pl, p1, labs[0], C.cyanD, la, off(p1), 30);
  lab2(keys[1], pl, p2, labs[1], C.violetD, la, off(p2), 30);
};

// ════════════════════════════════════════════════════════════════
/** Hook：两根箭头一动，整张纸跟着动 */
const PH2 = { ox: 960, oy: 520, s: 88, clip: [34, 98, 1852, 852] };
const HM = [[[1, -0.6], [0.5, 1]], [[1.3, 0.5], [-0.4, 0.8]], [[0.6, 0.9], [0.8, 0.3]]];
function hook(t, k) {
  bgManga();
  const MV = 10, mvu = easeIO(seg(k, Q(MV), Q(MV) + 1.6));
  const pl = { ...PH2, ox: lerp(960, 1360, mvu), clip: [lerp(560, 960, mvu), 140, 800, 760] };
  let M = I2;
  [2, 4.5, 7].forEach((b, i) => { const u = MT(k, b, 1.6); if (u > 0) M = lerpM(i ? HM[i - 1] : I2, HM[i], u); moveCue('hw' + i, k, b); });
  const ga = ease.outCubic(seg(k, 0, 0.5));
  onCtx(ctx, () => { ctx.save(); ctx.globalAlpha = ga; ctx.fillStyle = '#FFFFFF'; ctx.fillRect(...pl.clip); ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.strokeRect(...pl.clip); ctx.restore(); });
  gridDraw(pl, M, ga, { N: 6 });
  shapeF(pl, M, A(k, 0.8, 0.4));
  eArrows(pl, M, A(k, 0.8, 0.4), A(k, 0.8, 0.4), ['hk-e1', 'hk-e2']);
  const mvEnd = Q(MV) + 1.6;
  const a1 = easeIO(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = easeIO(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = easeIO(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '只告诉你两根箭头去哪', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `整张纸就<span class="hk-key" style="color:${C.orangeD}">定死</span>了？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = easeIO(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '平面上两根最基本的箭头'], [2, '把它们挪个地方'], [4.5, '整张纸都跟着变'], [7, '再挪，还是跟着变'], [MV, '两根箭头，真能决定整张纸怎么动？']]);
  frame();
}
function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  const zh = '3.2 线性变换的矩阵', en = 'The Matrix of a Linear Transformation';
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
  say(k, [[0, '3.2，线性变换的矩阵']]);
  frame(TRANS.f);
}

// ════════════════════════════════════════════════════════════════
/** 3.2.1（上）镜子：先看它做什么，再确认它是线性的 */
const X0 = [3, 1], U = [2, 1], V = [1, -2], UV = add2(U, V);
function mirror(t, k) {
  bgManga(); BIG(); head('mi', '— 3.2.1');
  const pl = PL2;
  const gu = MT(k, 9, 2.6), M = lerpM(I2, SW, gu);
  planeBg(pl, M, 1); axLab(pl);
  mirrorLine(pl, A(k, 0));
  lab2('mi-ml', pl, [3.6, 3.6], '镜子', C.goldD, A(k, 0), [-56, 0], 30);
  // 一个点照镜子：垂直地穿过镜子，到对面同样远
  const pa = A(k, 2) * OUT(k, 8, 0.5), pu = MT(k, 3.5, 1.6);
  if (pa > 0) {
    const p0 = P(pl, X0), p1 = P(pl, [1, 3]), q = [lerp(p0[0], p1[0], pu), lerp(p0[1], p1[1], pu)];
    dashed(p0, q, C.ink2, 3, pa * 0.8); dotAt(p0, C.cyan, 9, pa);
    if (pu > 0) dotAt(q, C.gold, 9, pa);
    const m = P(pl, [2, 2]); if (pu > 0.5) { ctx.save(); ctx.globalAlpha = pa; ctx.strokeStyle = C.ink2; ctx.lineWidth = 2.5; const d = 12; ctx.beginPath(); ctx.moveTo(m[0] + d * 0.707, m[1] + d * 0.707); ctx.lineTo(m[0] + d * 1.414, m[1]); ctx.lineTo(m[0] + d * 0.707, m[1] - d * 0.707); ctx.stroke(); ctx.restore(); }
    lab2('mi-p0', pl, X0, '$(3,\\ 1)$', C.cyanD, pa, [66, 10], 30);
    lab2('mi-p1', pl, [1, 3], '$(1,\\ 3)$', C.goldD, pa * (pu >= 1 ? 1 : 0), [-70, -6], 30);
    moveCue('mi-mv', k, 3.5);
  }
  L('mi-0', `$T$：关于直线 $x_2 = x_1$ 照镜子`, 290, A(k, 0), { size: 42, weight: 700 });
  L('mi-q', `它的矩阵是什么？`, 390, A(k, 5.5), { size: 46, weight: 900 });
  // 线性：平行四边形照完镜子还是全等的平行四边形
  const qa = A(k, 7.5);
  const Tu = mv(M, U), Tv = mv(M, V), Tuv = mv(M, UV);
  if (qa > 0) {
    const ps = [[0, 0], Tu, Tuv, Tv].map(v => P(pl, v));
    ctx.save(); ctx.globalAlpha = qa * 0.18; ctx.fillStyle = C.mid; ctx.beginPath(); ps.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore();
    dashed(P(pl, Tu), P(pl, Tuv), C.ink2, 3, qa * 0.6); dashed(P(pl, Tv), P(pl, Tuv), C.ink2, 3, qa * 0.6);
    vArrow(pl, Tu, C.cyan, qa); vArrow(pl, Tv, C.violet, qa); vArrow(pl, Tuv, C.gold, qa);
    const mid = gu > 0 && gu < 1, fin = gu >= 1;
    lab2('mi-u', pl, Tu, fin ? '$T(\\mathbf{u})$' : '$\\mathbf{u}$', C.cyanD, qa * (mid ? 0 : 1), fin ? [-60, 0] : [40, 26], 30);
    lab2('mi-v', pl, Tv, fin ? '$T(\\mathbf{v})$' : '$\\mathbf{v}$', C.violetD, qa * (mid ? 0 : 1), fin ? [-10, -36] : [40, 10], 30);
    lab2('mi-uv', pl, Tuv, fin ? '$T(\\mathbf{u}+\\mathbf{v})$' : '$\\mathbf{u}+\\mathbf{v}$', C.goldD, qa * (mid ? 0 : 1), fin ? [-110, 0] : [70, 20], 30);
  }
  // 乘得开：T(v) 拉长两倍
  const sa = A(k, 15), su = MT(k, 15, 1.4);
  if (sa > 0) { vArrow(pl, mv(M, sc2(lerp(1, 2, su), V)), C.violet, sa, [0, 0], 5); lab2('mi-2v', pl, mv(M, sc2(2, V)), '$T(2\\mathbf{v})$', C.violetD, su >= 1 ? 1 : 0, [0, -36], 30); }
  moveCue('mi-g', k, 9);
  L('mi-1', `镜子里的平行四边形还是平行四边形`, 500, A(k, 12), { size: 36, weight: 700, color: C.ink2 });
  L('mi-2', `① $T(\\mathbf{u}+\\mathbf{v}) = T(\\mathbf{u}) + T(\\mathbf{v})$`, 580, A(k, 12), { size: 40 });
  L('mi-3', `箭头拉长几倍，镜子里也拉长几倍`, 690, A(k, 15), { size: 36, weight: 700, color: C.ink2 });
  L('mi-4', `② $T(c\\mathbf{u}) = c\\,T(\\mathbf{u})$`, 770, A(k, 15), { size: 40 });
  L('mi-5', `所以镜子是${TM('线性变换')}`, 870, A(k, 18), { size: 40, weight: 900 });
  say(k, [[0, '一面斜放的镜子：直线 x₂ 等于 x₁'], [2, '点 (3, 1) 照镜子'], [3.5, '垂直穿过镜子，到对面一样远：落在 (1, 3)'],
    [5.5, '这面镜子对应哪个矩阵？先确认它是线性的'], [7.5, '取两个向量和它们的和'], [9, '整张纸照一下镜子'],
    [12, '镜子里的平行四边形，和原来的一模一样，还是平行四边形：加得开'], [15, '箭头拉长几倍，镜子里的像也拉长几倍：乘得开'],
    [18, '所以镜子是线性变换']]);
  frame();
}
/** 3.2.1（下）标准矩阵：拆成 e₁、e₂，只要知道它们去哪 */
function stdm(t, k) {
  bgManga(); BIG(); head('sd', '— 3.2.1');
  const pl = PL2;
  const gu = MT(k, 9.5, 2.4), M = lerpM(I2, SW, gu);
  planeBg(pl, M, 1); axLab(pl);
  mirrorLine(pl, 1);
  // x = 3e₁ + 1e₂：首尾相接
  const da = A(k, 2) * OUT(k, 9, 0.5);
  if (da > 0) { vArrow(pl, [3, 0], C.cyan, da); vArrow(pl, [3, 1], C.violet, da, [3, 0]); dot2(pl, X0, C.ink, da, 7); lab2('sd-3', pl, [1.5, 0], '$3\\mathbf{e}_1$', C.cyanD, da, [0, 34], 30); lab2('sd-1', pl, [3, 0.5], '$1\\mathbf{e}_2$', C.violetD, da, [48, 0], 30); }
  const ea = A(k, 0);
  eArrows(pl, M, ea, ea * (gu > 0 && gu < 1 ? 0 : 1), ['sd-e1', 'sd-e2'], gu >= 1 ? ['$T(\\mathbf{e}_1)$', '$T(\\mathbf{e}_2)$'] : ['$\\mathbf{e}_1$', '$\\mathbf{e}_2$']);
  moveCue('sd-g', k, 9.5);
  L('sd-0', `$\\mathbf{x} = x_1\\mathbf{e}_1 + x_2\\mathbf{e}_2$`, 290, A(k, 0.5), { size: 44 });
  L('sd-0n', `$${pt(3, 1)} = 3\\mathbf{e}_1 + 1\\mathbf{e}_2$`, 290, A(k, 2), { x: 540, size: 38, color: C.ink2 });
  L('sd-1', `$T(\\mathbf{x}) = x_1 T(\\mathbf{e}_1) + x_2 T(\\mathbf{e}_2)$`, 390, A(k, 5), { size: 44 });
  L('sd-1n', '叠加原理', 390, A(k, 5), { x: 820, size: 30, weight: 700, color: C.ink2, anchor: 'r' });
  L('sd-2', `$= \\begin{bmatrix} T(\\mathbf{e}_1) & T(\\mathbf{e}_2) \\end{bmatrix}\\mathbf{x}$`, 480, A(k, 7.5), { x: LX + 98, size: 44 });
  L('sd-2n', '按列乘', 480, A(k, 7.5), { x: 820, size: 30, weight: 700, color: C.ink2, anchor: 'r' });
  // 镜子：e₁ 翻成 e₂，e₂ 翻成 e₁ → 两列直接抄
  const cn = L('sd-3m', `$A = ${hc('br', `\\begin{bmatrix} ${hc('a', '0')} & ${hc('c', '1')} \\\\ ${hc('b', '1')} & ${hc('d', '0')} \\end{bmatrix}`)}$`, 610, A(k, 13), { size: 48 });
  if (cn) {
    const p1 = P(pl, E2), p2 = P(pl, E1);
    land(k, 'sd-3m', 'a', [p1[0] - 20, p1[1]], '0', 14.5, { d: 2, size: 32, from: C.cyanD }); land(k, 'sd-3m', 'b', [p1[0], p1[1]], '1', 14.5, { d: 2, size: 32, from: C.cyanD, silent: true });
    land(k, 'sd-3m', 'c', [p2[0], p2[1] - 20], '1', 16.5, { d: 2, size: 32, from: C.violetD }); land(k, 'sd-3m', 'd', [p2[0], p2[1]], '0', 16.5, { d: 2, size: 32, from: C.violetD, silent: true });
    boxIn('sd-3m', 'br', k, Q(13), Q(13) + 0.6);
  }
  term('sd-t', '标准矩阵', 'standard matrix', 440, 600, A(k, 18.5), 'l', 40);
  // 验证：(3, 1) → (1, 3)，和照镜子一样
  L('sd-4', `$${m22(0, 1, 1, 0)}${cv(3, 1)} = ${cv(1, 3)}$`, 760, A(k, 21), { size: 42 });
  const va = A(k, 21);
  if (va > 0) { dot2(pl, [1, 3], C.gold, va); lab2('sd-p', pl, [1, 3], '$(1,\\ 3)$', C.goldD, va, [-70, -6], 30); }
  sfx('sd-ok', '✓', 560, 760, 56, C.green, 0, A(k, 22.5), 'ding');
  L('sd-5', `一般地：$A = \\begin{bmatrix} T(\\mathbf{e}_1) & \\cdots & T(\\mathbf{e}_n) \\end{bmatrix}$`, 870, A(k, 24), { size: 36, weight: 700 });
  say(k, [[0, '必杀技：平面上两根标准箭头 e₁、e₂'], [2, '任何向量都能拆成它们的组合：(3, 1) 就是 3 份 e₁ 加 1 份 e₂'],
    [5, 'T 是线性的，用叠加原理拆开：只要知道 e₁、e₂ 去哪'], [7.5, '矩阵乘向量：第 1 个数乘第 1 列，加第 2 个数乘第 2 列'], [8.5, '所以它就是一个矩阵乘 x，两列是 T(e₁)、T(e₂)'],
    [9.5, '镜子把 e₁、e₂ 送到哪？'], [13, 'e₁ 翻过去正好变成 e₂'], [14.5, '第一列抄 (0, 1)'], [16.5, 'e₂ 翻成 e₁，第二列抄 (1, 0)'],
    [18.5, '这样得到的矩阵，叫 T 的标准矩阵'], [21, '验算一下：(3, 1) 乘出来是 (1, 3)'], [22.5, '和照镜子的结果一样'],
    [24, '一般地，n 根标准箭头的去处，排成 n 列']]);
  frame();
}
/** 3.2.1 只能是这个矩阵（唯一性） */
function uniq(t, k) {
  bgManga(); BIG(); head('un', '— 3.2.1');
  const pl = PL2; planeBg(pl, SW, 1); axLab(pl); mirrorLine(pl, 1);
  eArrows(pl, SW, 1, 1, ['un-e1', 'un-e2'], ['$T(\\mathbf{e}_1)$', '$T(\\mathbf{e}_2)$']);
  L('un-0', `会不会还有别的矩阵 $B$ 也行？`, 290, A(k, 0), { size: 42, weight: 900 });
  L('un-1', `假设对所有 $\\mathbf{x}$：$T(\\mathbf{x}) = B\\mathbf{x}$`, 390, A(k, 2.5), { size: 40 });
  L('un-2', `$B\\mathbf{e}_1 = ${m22('b_{11}', 'b_{12}', 'b_{21}', 'b_{22}')}${cv(1, 0)} = ${cv('b_{11}', 'b_{21}')}$ = 第一列`, 520, A(k, 5), { size: 40 });
  L('un-3', `所以 $B$ 的第一列 $= T(\\mathbf{e}_1)$，第二列同理 $= T(\\mathbf{e}_2)$`, 650, A(k, 8), { size: 36, weight: 700 });
  L('un-4', `$B$ 只能是标准矩阵：${TM('有且只有一个')}`, 760, A(k, 11), { size: 40, weight: 900 });
  say(k, [[0, '会不会还有别的矩阵也能做到？'], [2.5, '假设矩阵 B 也能：对所有 x，T x 都等于 B x'], [5, '把 e₁ 代进去：B 乘 e₁，正好挑出 B 的第一列'],
    [8, '所以 B 的第一列只能是 T(e₁)，第二列只能是 T(e₂)'], [11, '矩阵被定死了，只有这一个']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.2.2 反过来：随便指定 e₁、e₂ 去哪，恰好有一个线性变换 */
const W1 = [2, 1], W2 = [-1, 2], WM = [[W1[0], W2[0]], [W1[1], W2[1]]];
function basic(t, k) {
  bgManga(); BIG(); head('ba', '— 3.2.2');
  const pl = PL2;
  const ta = A(k, 2.5), gu = MT(k, 6.5, 2.6), M = lerpM(I2, WM, gu);
  planeBg(pl, M, 1); axLab(pl);
  shapeF({ ...pl, s: pl.s * 0.6 }, M, A(k, 6.5, 0.5));
  // 目标位置：先画成虚线小圈
  if (ta > 0 && gu < 1) { [W1, W2].forEach((w, i) => { const p = P(pl, w); ring(p[0], p[1], 16, i ? C.violetD : C.cyanD, ta, 3); }); }
  lab2('ba-w1', pl, W1, `$\\mathbf{w}_1 = (${hc('a', 2)},\\ ${hc('b', 1)})$`, C.cyanD, ta, [96, 10], 30);
  lab2('ba-w2', pl, W2, `$\\mathbf{w}_2 = (${hc('a', -1)},\\ ${hc('b', 2)})$`, C.violetD, ta, [-30, -40], 30);
  eArrows(pl, M, 1, gu > 0 ? 0 : 1, ['ba-e1', 'ba-e2']);
  moveCue('ba-g', k, 6.5);
  L('ba-0', `随便指定：$\\mathbf{e}_1 \\to \\mathbf{w}_1$，$\\mathbf{e}_2 \\to \\mathbf{w}_2$`, 290, A(k, 0), { size: 42 });
  L('ba-1', `有这样的线性变换吗？有几个？`, 380, A(k, 0), { size: 38, weight: 700, color: C.ink2 });
  const nb = L('ba-2', `存在：$B = \\begin{bmatrix} \\mathbf{w}_1 & \\mathbf{w}_2 \\end{bmatrix} ${hc('e', '= ' + m22(hcc('p', C.cyanD, 2), hcc('q', C.violetD, -1), hcc('r', C.cyanD, 1), hcc('s', C.violetD, 2)))}$`, 520, A(k, 10), { size: 40 });
  if (nb) { boxIn('ba-2', 'e', k, Q(12) - FD, Q(12) - FD + 0.6); flyMany(k, 'ba-2', [['p', 'ba-w1', 'a', '2'], ['r', 'ba-w1', 'b', '1'], ['q', 'ba-w2', 'a', '-1'], ['s', 'ba-w2', 'b', '2']], 12, 30); }
  L('ba-2n', `$B\\mathbf{x}$ 是矩阵变换，所以线性；$B\\mathbf{e}_1 = \\mathbf{w}_1$，$B\\mathbf{e}_2 = \\mathbf{w}_2$`, 610, A(k, 14), { size: 32, weight: 700, color: C.ink2 });
  L('ba-3', `唯一：任何这样的 $T$ 都有 $T(\\mathbf{x}) = x_1\\mathbf{w}_1 + x_2\\mathbf{w}_2 = B\\mathbf{x}$`, 720, A(k, 16), { size: 34, weight: 700 });
  L('ba-4', `${TM('两根箭头的去处，决定整个线性变换')}`, 840, A(k, 19.5), { size: 40, weight: 900 });
  say(k, [[0, '反过来：随便指定 e₁、e₂ 要去哪'], [2.5, '比如 e₁ 去 (2, 1)，e₂ 去 (负 1, 2)'], [6.5, '整张纸跟着动，F 也跟着变'],
    [10, '一定有这样的线性变换：把两个去处当列，排成矩阵 B'], [12, 'w₁ 是第一列，w₂ 是第二列'], [14, 'B x 是矩阵变换，一定线性；B 乘 e₁ 挑出第一列，正好是 w₁'],
    [16, '而且只有一个：任何这样的线性变换，用叠加原理拆开，都等于 B x'], [19.5, '回答开头的问题：两根箭头的去处，决定了整张纸怎么动']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.2.3 满射与单射：镜子两样都是，投影两样都不是 */
const PJ = [[1, 0], [0, 0]];
function onto(t, k) {
  bgManga(); BIG(); head('on', '— 3.2.3');
  const pl = PL2;
  const PJ0 = 15;
  const gu = MT(k, PJ0 + 1.5, 2.2);
  const M = k < Q(PJ0) ? SW : lerpM(I2, PJ, gu);
  planeBg(pl, M, 1); axLab(pl);
  if (k < Q(PJ0)) mirrorLine(pl, OUT(k, PJ0 - 0.6, 0.5));
  term('on-t1', '满射', 'onto', LX, 290, A(k, 0));
  L('on-1', '陪域里每个点，都至少被打中一次', 290, A(k, 0), { x: LX + 120, size: 36, weight: 700 });
  term('on-t2', '单射', 'one-to-one', LX, 390, A(k, 2.5));
  L('on-2', '陪域里每个点，最多被打中一次', 390, A(k, 2.5), { x: LX + 120, size: 36, weight: 700 });
  // 镜子：目标 b → 镜子里的点正好打中它，而且只有它
  const ma = A(k, 5) * OUT(k, PJ0 - 0.6, 0.5);
  if (ma > 0) {
    const b = [-1, 3], pre = [3, -1], mu = MT(k, 7, 1.6), p0 = P(pl, pre), p1 = P(pl, b);
    ring(p1[0], p1[1], 18, C.red, ma, 4); lab2('on-b', pl, b, '$\\mathbf{b}$', C.redD, ma, [0, -40], 30);
    dot2(pl, pre, C.cyan, ma, 8); lab2('on-x', pl, pre, '$\\mathbf{b}$ 的镜像', C.cyanD, ma, [70, 30], 28);
    if (mu > 0) { const q = [lerp(p0[0], p1[0], mu), lerp(p0[1], p1[1], mu)]; dashed(p0, q, C.ink2, 3, ma * 0.7); dotAt(q, C.gold, 8, ma); }
    moveCue('on-mv', k, 7);
  }
  L('on-3', '镜子：$\\mathbf{b}$ 的镜像照回来正好是 $\\mathbf{b}$，别的点都照不到它', 520, A(k, 9) * OUT(k, PJ0 - 0.6, 0.5), { size: 32, weight: 700, color: C.ink2 });
  L('on-4', `镜子：满射 ✓　单射 ✓`, 600, A(k, 12) * OUT(k, PJ0 - 0.6, 0.5), { size: 40, weight: 900 });
  // 投影：(0, 2) 打不中；(2, 0) 被 (2, 1)、(2, 2) 一起打中
  moveCue('on-pg', k, PJ0 + 1.5);
  L('on-5', `投影 $${m22(1, 0, 0, 0)}$：`, 540, A(k, PJ0), { size: 40, weight: 700 });
  const qa = A(k, PJ0 + 4.5);
  if (qa > 0) { const b = P(pl, [-2, 2]); ring(b[0], b[1], 18, C.red, qa, 4); lab2('on-pb', pl, [-2, 2], '$(-2,\\ 2)$ 打不中', C.redD, qa, [0, -40], 30); }
  L('on-6', `纵坐标不是 0 的点打不中：${TM('不是满射')}`, 660, qa, { size: 34, weight: 700 });
  const ca = A(k, PJ0 + 7.5), cu = MT(k, PJ0 + 8.5, 1.6);
  if (ca > 0) {
    [[2, 1], [2, 3]].forEach((v, i) => { const p0 = P(pl, v), p1 = P(pl, [2, 0]); const q = [p0[0], lerp(p0[1], p1[1], cu)]; dashed(p0, q, C.ink2, 3, ca * 0.7); dotAt(q, i ? C.violet : C.cyan, 8, ca); });
    lab2('on-c1', pl, [2, 1], '$(2,\\ 1)$', C.cyanD, ca, [70, 0], 28); lab2('on-c2', pl, [2, 3], '$(2,\\ 3)$', C.violetD, ca, [70, 0], 28);
    if (cu >= 1) { const p = P(pl, [2, 0]); ring(p[0], p[1], 20, C.red, 1, 4); }
    moveCue('on-c', k, PJ0 + 8.5); cue('on-hit', 'buzz', cu >= 1 && k < Q(PJ0 + 8.5) + 1.9);
  }
  L('on-7', `两个点撞到同一个 $(2,\\ 0)$：${TM('不是单射')}`, 760, A(k, PJ0 + 11), { size: 34, weight: 700 });
  say(k, [[0, '陪域里每个点都至少被打中一次，叫满射，也叫映上'], [2.5, '每个点最多被打中一次，叫单射，也叫一对一'],
    [5, '镜子：随便一个目标 b'], [7, '它在镜子里的像，照回来正好打中 b'], [9, '别的点照过去都落在别处，所以只打中一次'], [12, '镜子既是满射，也是单射'],
    [PJ0, '再看另一种变换：投影，把每个点压到正下方的 x₁ 轴上'], [PJ0 + 1.5, '整张纸压扁到 x₁ 轴上'], [PJ0 + 4.5, '纵坐标不是 0 的点，谁也打不中：不是满射'],
    [PJ0 + 7.5, '(2, 1) 和 (2, 3) 落下来'], [PJ0 + 8.5, '撞在了同一个点上'], [PJ0 + 11, '一个点被打中两次，也不是单射']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
/** 3.2.4 用标准矩阵判断：单射 ⇔ Ax = 0 只有零解 ⇔ 每列都有主元；满射 ⇔ 每行都有主元。先用投影的同一组数看，再说一般 */
function test1(t, k) {
  bgManga(); BIG(); head('t1', '— 3.2.4');
  const cu = C.cyanD, cvv = C.violetD;
  const ys = [285, 365, 450, 530, 610, 695, 780, 858];
  const R = (i, a, html, o = {}) => L('t1-' + i, html, ys[i], a, { size: 34, weight: 700, ...o });
  R(0, A(k, 0), `${TM('单射')}：没有两个点撞到同一处。用矩阵怎么看出来？`, { size: 40, weight: 900 });
  // 投影：(2, 1)、(2, 3) 撞到 (2, 0)
  R(1, A(k, 2.5), `投影 $A = ${m22(1, 0, 0, 0)}$：$A${pt(hc('a', col(cu, 2)), hc('b', col(cu, 1)))} = A${pt(hc('c', col(cvv, 2)), hc('d', col(cvv, 3)))} = ${pt(2, 0)}$`);
  // 相减：A(2−2, 1−3) = (2,0) − (2,0) = 0
  const n2 = R(2, fA(k, 6.5), `$A${pt(`${hcc('p', cu, 2)} - ${hcc('q', cvv, 2)}`, `${hcc('r', cu, 1)} - ${hcc('s', cvv, 3)}`)} ${hc('e', `= ${pt(2, 0)} - ${pt(2, 0)} = \\mathbf{0}`)}$`, { x: LX + 40 });
  if (n2) { flyMany(k, 't1-2', [['p', 't1-1', 'a', '2'], ['q', 't1-1', 'c', '2'], ['r', 't1-1', 'b', '1'], ['s', 't1-1', 'd', '3']], 6.5, 34); stepIn('t1-2', 'e', k, 8.5); }
  R(3, A(k, 10.5), `$${pt('2 - 2', '1 - 3')} = ${pt(0, -2)} \\neq \\mathbf{0}$：$A\\mathbf{x} = \\mathbf{0}$ 有非零解`, { x: LX + 40 });
  R(4, A(k, 13), `反过来：有非零解 $\\mathbf{x}$，它和 $\\mathbf{0}$ 都被送到 $\\mathbf{0}$，撞车`, { x: LX + 40 });
  if (R(5, A(k, 16), `所以：${TM('单射')} $\\iff$ $A\\mathbf{x} = \\mathbf{0}$ 只有零解 <span class="s-f1">$\\iff$ 没有自由变量</span> <span class="s-f2">$\\iff$ ${TM('每一列都有主元')}</span>`, { size: 36, weight: 900, color: C.orangeD })) { stepIn('t1-5', 'f1', k, 17.5); stepIn('t1-5', 'f2', k, 19); }
  R(6, A(k, 22.5), `${TM('满射')} $\\iff$ $A\\mathbf{x} = \\mathbf{b}$ 对每个 $\\mathbf{b}$ 都有解 $\\iff$ ${TM('每一行都有主元')}`, { size: 36, weight: 900 });
  R(7, A(k, 26), `某行没主元：化简后这行全是 0，右边凑成 1，就是 $0 = 1$，打不中`, { size: 32, color: C.ink2 });
  say(k, [[0, '单射就是没有两个点撞车。用矩阵怎么一眼看出来？'], [2.5, '还是投影：(2, 1) 和 (2, 3) 撞到了同一个 (2, 0)'],
    [6.5, '把两个点相减再乘 A：矩阵变换是线性的，可以拆开'], [8.5, '两个结果一样，相减就是 0'], [10.5, '可 (0, 负 2) 不是 0：A x 等于 0 有了非零解'],
    [13, '反过来，有非零解，它就和 0 撞到同一个点：不是单射'], [14.5, '换成别的矩阵、别的两个点，每一步都一样'],
    [16, '所以：单射，正好就是 A x 等于 0 只有零解'], [17.5, '只有零解，就是没有自由变量：自由变量能随便取，就会有非零解'], [19, '没有自由变量，就是每一列都有主元'],
    [22.5, '满射就是每个 b 都打得中，也就是 A x 等于 b 总有解'],
    [26, '每行都有主元，就不会出现 0 等于非零数；某行没有主元，右边凑个 1，就打不中了']]);
  frame();
}
/** 3.2.4 用起来：镜子、投影，再看两个形状不一样的矩阵 */
const PIV = (key, rows, piv, y0, a, pa, x0 = LX) => {
  // 用 KaTeX 排矩阵，主元用红圈圈出来
  const html = `\\begin{bmatrix} ${rows.map((r, i) => r.map((v, j) => hc(`p${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
  L(key, '$' + html + '$', y0, a, { x: x0, size: 40 });
  piv.forEach(([i, j]) => { const s = slots(key, `p${i}${j}`)[0]; if (s) ring(s.x, s.y, 22, C.red, pa, 4); });
};
function test2(t, k) {
  bgManga(); BIG(); head('t2', '— 3.2.4');
  // 四个例子排成四列
  const XS = [130, 560, 990, 1420], Y = 430;
  const col = (i, k0, name, rows, red, piv, verdict, sub) => {
    const a = A(k, k0);
    L('t2-n' + i, name, 290, a, { x: XS[i], size: 34, weight: 900 });
    L('t2-s' + i, sub, 340, a, { x: XS[i], size: 28, weight: 700, color: C.ink2 });
    let vk = k0 + 3;
    if (red) {
      // 交换两行（先复制再变形）：原矩阵留着，右边写新矩阵；先把第 2 行直线飞到新矩阵第 1 行，落地后再把第 1 行飞到第 2 行（两批不同时飞，路线不交叉）
      const KS = k0 + 4, K2 = k0 + 5, st = Q(KS) - FD, X2 = XS[i] + 190;
      PIV('t2-o' + i, rows, [], Y + 20, a, 0, XS[i]);
      const ea = easeIO(seg(k, st, st + 0.6));
      L('t2-r' + i, '交换两行 $\\longrightarrow$', Y + 150, ea, { x: XS[i] + 40, size: 26, weight: 700, color: C.ink2 });   // 箭头放在下面，不挡飞行路线
      if (k >= st) {
        PIV('t2-m' + i, red, [], Y + 20, ea, 0, X2);
        for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
          const sq = slots('t2-o' + i, `p${1 - r}${c}`)[0], tq = slots('t2-m' + i, `p${r}${c}`)[0];
          // 第 1 列的数直线飞会压过原矩阵第 2 列的数：从下面（往上走的）或上面（往下走的）绕开，再从两矩阵之间平着进去
          const via = c === 0 && sq && tq ? [[sq.x + 30, sq.y + (r === 0 ? 70 : -70)], [tq.x - 90, tq.y]] : undefined;
          land(k, 't2-m' + i, `p${r}${c}`, sq ? [sq.x, sq.y] : 0, String(red[r][c]), r === 0 ? KS : K2, { size: 40, silent: c > 0, via });
        }
      }
      piv.forEach(([pr_, pc], j) => { const s2 = slots('t2-m' + i, `p${pr_}${pc}`)[0], ra = A(k, K2 + 1 + j); if (s2 && ra > 0) ring(s2.x, s2.y, 22, C.red, ra, 4); cue(`t2-pv${i}${j}`, 'pop', k >= Q(K2 + 1 + j) && k < Q(K2 + 1 + j) + 0.3); });
      vk = K2 + 3.5;
    }
    else PIV('t2-m' + i, rows, piv, Y + 20, a, A(k, k0 + 1.5), XS[i]);
    const va = A(k, vk);
    verdict.forEach((v, j) => L(`t2-v${i}${j}`, v, 700 + j * 80, va, { x: XS[i], size: 32, weight: 900, color: v.includes('✓') ? C.greenD : C.redD }));
  };
  col(0, 0, '镜子', [[0, 1], [1, 0]], [[1, 0], [0, 1]], [[0, 0], [1, 1]], ['单射 ✓', '满射 ✓'], '$\\mathbb{R}^2 \\to \\mathbb{R}^2$');
  col(1, 10, '投影', [[1, 0], [0, 0]], null, [[0, 0]], ['单射 ✗', '满射 ✗'], '$\\mathbb{R}^2 \\to \\mathbb{R}^2$');
  col(2, 15, '平面放进空间', [[1, 0], [0, 1], [0, 0]], null, [[0, 0], [1, 1]], ['单射 ✓', '满射 ✗'], '$\\mathbb{R}^2 \\to \\mathbb{R}^3$');
  col(3, 20, '空间压到地面', [[1, 0, 0], [0, 1, 0]], null, [[0, 0], [1, 1]], ['单射 ✗', '满射 ✓'], '$\\mathbb{R}^3 \\to \\mathbb{R}^2$');
  say(k, [[0, '镜子的标准矩阵'], [1.5, '先把两行交换一下'], [4, '第二行换到上面'], [5, '第一行换到下面'], [6, '化简好了：第一个主元'], [7, '第二个主元。每行每列都有主元'], [8.5, '既是单射又是满射，和刚才看到的一样'],
    [10, '投影：第二行、第二列都没有主元'], [13, '两样都不是，也和刚才一样'],
    [15, '把平面放进三维空间：两列都有主元，是单射'], [18, '第三行没有主元：空间里大部分点打不中，不是满射'],
    [20, '把空间压到地面：两行都有主元，是满射'], [23, '第三列没有主元：上下一串点撞到同一个影子，不是单射']]);
  frame();
}

const EP_SCENES = { hook, title, mirror, stdm, uniq, basic, onto, test1, test2 };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>mirror']);
const EP_NOPANEL = new Set(['hook', 'title']);
const EP_KPOF = { mirror: 1, stdm: 1, uniq: 1, basic: 2, onto: 3, test1: 4, test2: 4 };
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
