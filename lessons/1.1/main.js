import { DUR, SHOTS, UNIT, BEAT, CONTENT_END } from './timeline.js';
import { BEATMAP } from './beatmap.js';
import { seg, lerp, clamp, ease, glide, stageSize, setupCanvas, camera3d, loadFonts } from './motion.js';
import katex from './node_modules/katex/dist/katex.mjs';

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
function land(k, key, cls, src, texes, k0, o = {}) {
  const T = slots(key, cls); if (!T.length) return;
  const S = (src && Array.isArray(src[0]) ? src : [src]).filter(Boolean);
  const d = o.d ?? 1.7, u = S.length ? seg(k, Q(k0) - d, Q(k0)) : 1;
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
    const gx = lerp(gsx, t.x, e), gy = lerp(gsy, t.y, e) - (o.arc ?? 34) * Math.sin(Math.PI * e);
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
// 1.1 方程组与行变换 —— 一个方程组贯穿到底
const EPNO = '1.1';
const KPN = { 1: ['线性方程与线性方程组', 'Linear Equations & Systems'], 2: ['解、解集、相容与不相容', 'Solutions & Consistency'], 3: ['方程组的几何意义', 'Geometry of a System'],
  4: ['系数矩阵与增广矩阵', 'Coefficient & Augmented Matrices'], 5: ['初等行变换', 'Elementary Row Operations'], 6: ['行等价', 'Row Equivalence'] };
// 主线方程组（增广矩阵的行）：解 (1, 2, 3)
const E0 = [[0, 2, 2, 10], [1, 1, 1, 6], [2, 1, 3, 13]];
const E3X = [1, 3, 3, 17];                  // 不相容版本的第三个方程（左边 = ① + ②，右边却是 17）
const SOL = [1, 2, 3];
const PC = [[C.cyan, C.cyanD], [C.gold, C.goldD], [C.violet, C.violetD]];   // 三个平面（方程）的颜色，整期不变
// 行变换序列（1.1.5）
const OPS = [{ t: 'swap', a: 0, b: 1 }, { t: 'scale', r: 1, num: 1, den: 2 }, { t: 'add', src: 0, tgt: 2, m: -2 }, { t: 'add', src: 1, tgt: 2, m: 1 }, { t: 'scale', r: 2, num: 1, den: 2 },
  { t: 'add', src: 2, tgt: 1, m: -1 }, { t: 'add', src: 2, tgt: 0, m: -1 }, { t: 'add', src: 1, tgt: 0, m: -1 }];   // 往上消：每行只剩一个 1
const STATES = (() => { const s = [E0.map(r => r.slice())]; for (const op of OPS) { const c = s.at(-1).map(r => r.slice());
  if (op.t === 'swap') [c[op.a], c[op.b]] = [c[op.b], c[op.a]];
  else if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  s.push(c); } return s; })();

// ── 3D：坐标轴、平面（平面 ∩ 盒子 → 多边形）
const BOX = [[-0.6, 2.6], [0.4, 3.6], [1.4, 4.6]];
function planePoly(n, d, box = BOX) {
  const [X, Y, Z] = box, P = [];
  const f = p => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d;
  const cs = []; for (const x of X) for (const y of Y) for (const z of Z) cs.push([x, y, z]);
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
    const p = cs[i], q = cs[j], diff = p.filter((v, a) => v !== q[a]).length; if (diff !== 1) continue;
    const fp = f(p), fq = f(q);
    if (Math.abs(fp) < 1e-9) P.push(p);
    else if (fp * fq < 0) { const u = fp / (fp - fq); P.push(p.map((v, a) => v + (q[a] - v) * u)); }
  }
  if (P.length < 3) return [];
  const c = [0, 1, 2].map(a => P.reduce((s, p) => s + p[a], 0) / P.length);
  const nn = Math.hypot(...n), un = n.map(v => v / nn);
  let e1 = Math.abs(un[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const dt = e1[0] * un[0] + e1[1] * un[1] + e1[2] * un[2]; e1 = e1.map((v, a) => v - dt * un[a]);
  const l1 = Math.hypot(...e1); e1 = e1.map(v => v / l1);
  const e2 = [un[1] * e1[2] - un[2] * e1[1], un[2] * e1[0] - un[0] * e1[2], un[0] * e1[1] - un[1] * e1[0]];
  const ang = p => { const v = p.map((x, a) => x - c[a]); return Math.atan2(v[0] * e2[0] + v[1] * e2[1] + v[2] * e2[2], v[0] * e1[0] + v[1] * e1[1] + v[2] * e1[2]); };
  const out = []; for (const p of P.sort((a, b) => ang(a) - ang(b))) if (!out.length || Math.hypot(...p.map((v, a) => v - out.at(-1)[a])) > 1e-6) out.push(p);
  return out;
}
function drawPlane(cam, row, fill, a = 1, box = BOX, edge = true) {
  if (a <= 0.001) return;
  const poly = planePoly(row.slice(0, 3), row[3], box); if (poly.length < 3) return;
  const q = poly.map(p => pr(cam, p));
  ctx.save(); ctx.globalAlpha = a * 0.42; ctx.fillStyle = fill; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  if (edge) { ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.restore();
}
function axes11(cam, a, top = [4.7, 5, 4.9]) {
  if (a <= 0.001) return;
  for (let i = 0; i <= 4; i++) {
    const s1 = pr(cam, [i, 0, 0]), e1 = pr(cam, [i, 4.5, 0]), s2 = pr(cam, [0, i, 0]), e2 = pr(cam, [4.3, i, 0]);
    ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(e1[0], e1[1]); ctx.moveTo(s2[0], s2[1]); ctx.lineTo(e2[0], e2[1]); ctx.stroke(); ctx.restore();
  }
  [[[-0.6, 0, 0], [top[0], 0, 0]], [[0, -0.6, 0], [0, top[1], 0]], [[0, 0, -0.4], [0, 0, top[2]]]].forEach(([p, q]) => inkLine(pr(cam, p), pr(cam, q), 4.5, C.ink, a * 0.85));
  for (let i = 1; i <= 4; i++) for (let ax = 0; ax < 3; ax++) {
    const P = [0, 0, 0]; P[ax] = i; const p = pr(cam, P);
    ctx.save(); ctx.globalAlpha = a * 0.8; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 6.283); ctx.fill(); ctx.restore();
  }
  [['$x_1$', [top[0] + 0.35, 0, 0]], ['$x_2$', [0, top[1] + 0.35, 0]], ['$x_3$', [0, 0, top[2] + 0.3]]].forEach(([s, P], i) => {
    const p = pr(cam, P); put('ax' + i, s, { x: p[0], y: p[1], size: 36, color: C.ink, a, anchor: 'c', extra: LB });
  });
}
function cam11(k, total, o = {}) {
  if (window.__CAMO) o = { ...o, ...window.__CAMO };
  const u = seg(k, 0, total);
  return camera3d({ W: 1920, H: 1080, pitch: o.pitch ?? 0.3, yaw: lerp(o.yaw0 ?? -0.45, o.yaw1 ?? -0.62, u), dist: 26,
    focal: o.f ?? 3500, target: M(o.target ?? [1, 2, 2.5]), cx: o.cx ?? 1250, cy: o.cy ?? 440 });
}
/** 三个平面 + 公共点；pa[i] 每个平面的透明度；pt 公共点透明度 */
function threePlanes(cam, pa, rows = E0) {
  const order = [0, 1, 2].map(i => { const poly = planePoly(rows[i].slice(0, 3), rows[i][3]); const c = poly.length ? pr(cam, poly.reduce((s, p) => s.map((v, a) => v + p[a] / poly.length), [0, 0, 0])) : [0, 0, 0]; return [i, c[2]]; }).sort((a, b) => b[1] - a[1]);
  for (const [i] of order) drawPlane(cam, rows[i], PC[i][0], pa[i]);
}
/** 平面的标签：贴在平面边缘离公共点最远、朝固定方向（①右 ②左 ③下）的那个角外面 */
function planeLabel(cam, i, txt, key, a, rows = E0) {
  if (a <= 0.001) return;
  const poly = planePoly(rows[i].slice(0, 3), rows[i][3]); if (!poly.length) return;
  const q = poly.map(p => pr(cam, p)), sc = [[1, 0], [-1, 0], [0, 1]][i];
  const best = q.reduce((b, p) => (p[0] * sc[0] + p[1] * sc[1] > b[0] * sc[0] + b[1] * sc[1] ? p : b), q[0]);
  const off = [[50, -24], [-60, -10], [34, 54]][i];
  badge(key, i, best[0] + off[0] + [20, -20, 20][i], best[1] + off[1], a, txt);
}
/** 方程的小牌子：平面颜色的圆角方块 + ①②③（整期同一个颜色） */
function badge(key, i, x, y, a, txt = '①②③'[i], s = 44) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = PC[i][0]; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, 9); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - s / 2, y: y - s / 2, w: s, h: s, inset: 2, outset: 0 });
  put(key, txt.length > 1 ? '①②③'[i] : txt, { x, y: y + 1, size: s * 0.66, weight: 900, color: C.ink, a, anchor: 'c' });
}
/** 公共点 + 到坐标轴的虚线 + 坐标标签 */
function solPoint(cam, a, key = 'sp', lab = true, o = {}) {
  if (a <= 0.001) return;
  const P = pr(cam, SOL), f = pr(cam, [SOL[0], SOL[1], 0]), fx = pr(cam, [SOL[0], 0, 0]), fy = pr(cam, [0, SOL[1], 0]);
  dashed(P, f, C.ink2, 3, a * 0.8); dashed(f, fx, C.ink2, 3, a * 0.8); dashed(f, fy, C.ink2, 3, a * 0.8);
  dotAt(P, C.red, 13, a);
  if (lab) {   // 标签放在平面外面，用一条细线连到点上（不压平面的边）
    const right = o.auto && P[0] < 1330;   // 转到左边去了：标签改放右边，别压到左边的方程
    const L = [P[0] + (right ? 1 : -1) * Math.abs(o.lx ?? -300), P[1] - (o.ly ?? 210)];
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.redD; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(P[0] + (right ? 10 : -10), P[1] - 12); ctx.lineTo(L[0] + (right ? -8 : 8), L[1] + 22); ctx.stroke(); ctx.restore();
    put(key + 'l', '$(1,\\,2,\\,3)$', { x: L[0], y: L[1], size: 44, color: C.redD, a, anchor: right ? 'l' : 'r', extra: LB });
  }
}

// ════════════════════════════════════════════════════════════════
/** 标题：深色背景，片名从中间出现、慢慢变大，2 小节 */
/** 副歌第一拍：欢迎来到线性代数！（和标题同一种样式） */
function welcome(t, k, s) { titleCard(t, k, s, '欢迎来到线性代数！', 'Welcome to Linear Algebra', '欢迎来到线性代数', 'welcome'); }
function title(t, k, s) { titleCard(t, k, s, '1.1 方程组与行变换', 'Systems & Row Operations', '1.1，方程组与行变换', 'title'); }
function titleCard(t, k, s, zh, en, sub, cueKey) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2)), a2 = a * ease.outCubic(seg(k, 0.8, 2));
  // 片名画在 canvas 上，用 ctx.scale 做亚像素平滑缩放（DOM 文字逐帧缩放 + 改字间距会抖）
  put('tt-f1', zh, { x: 960, y: 500, size: 112, weight: 900, color: 'transparent', anchor: 'c' });   // 只为让网页先加载这个字重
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
  cue(cueKey, 'rumble', k < 0.4);
  SUBDARK = TRANS.f < 0.5;
  say(k, [[0, sub]]);
  frame(TRANS.f);
}

/** 1.1.3：为什么一个线性方程是一个平面；三个平面的公共点就是解 */
function lineAtZ(row, c, box = BOX) {   // 平面和“x₃ = c”这一层的交线，裁在盒子里
  const [X, Y] = box, a = row[0], b = row[1], d = row[3] - row[2] * c, P = [];
  for (const x of X) if (Math.abs(b) > 1e-9) { const y = (d - a * x) / b; if (y >= Y[0] - 1e-9 && y <= Y[1] + 1e-9) P.push([x, y, c]); }
  for (const y of Y) if (Math.abs(a) > 1e-9) { const x = (d - b * y) / a; if (x >= X[0] - 1e-9 && x <= X[1] + 1e-9) P.push([x, y, c]); }
  return P.length >= 2 ? [P[0], P.reduce((m, p) => (Math.hypot(p[0] - P[0][0], p[1] - P[0][1]) > Math.hypot(m[0] - P[0][0], m[1] - P[0][1]) ? p : m), P[0])] : null;
}
function eqList(k, k0, rows = E0, y0 = 300, dyy = 80, keys = 'gl', sel = -1, morph = null) {
  rows.forEach((r, i) => {
    const a = A(k, k0 + i * 0.01);
    if (a <= 0) return;
    const y = y0 + i * dyy;
    badge(keys + 'n' + i, i, 138, y, a, '①②③'[i], 42);
    if (i === sel) hl(110, y - 34, 820, y + 34, C.midL, 1, 0.5);
    eqLine(keys + i, morph && morph[i] ? morph[i] : r, y, { size: 44, a, dx: 15 });
  });
}
// 1.1.3 的三维图：第一卦限里的“房间”（地面 + 两面墙），平面裁在房间里
const BOXO = [[0, 6.5], [0, 6.5], [0, 6.5]];
const isW = (p, a) => Math.abs(p[a]) < 1e-6;
function room(cam, a) {
  if (a <= 0.001) return;
  const L = 6.5, F = [[[0, 0, 0], [L, 0, 0], [L, L, 0], [0, L, 0]], [[0, 0, 0], [0, L, 0], [0, L, L], [0, 0, L]], [[0, 0, 0], [L, 0, 0], [L, 0, L], [0, 0, L]]];
  F.forEach((poly, f) => { const q = poly.map(p => pr(cam, p)); ctx.save(); ctx.globalAlpha = a * [0.10, 0.06, 0.06][f]; ctx.fillStyle = C.mid; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore(); });
  ctx.save(); ctx.globalAlpha = a * 0.2; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.3; ctx.beginPath();
  for (let i = 1; i <= 6; i++) {
    [[[i, 0, 0], [i, L, 0]], [[0, i, 0], [L, i, 0]], [[0, i, 0], [0, i, L]], [[0, 0, i], [0, L, i]], [[i, 0, 0], [i, 0, L]], [[0, 0, i], [L, 0, i]]].forEach(([p, q]) => { const P = pr(cam, p), Q2 = pr(cam, q); ctx.moveTo(P[0], P[1]); ctx.lineTo(Q2[0], Q2[1]); });
  }
  ctx.stroke(); ctx.restore();
  [[[0, 0, 0], [7.3, 0, 0]], [[0, 0, 0], [0, 7.3, 0]], [[0, 0, 0], [0, 0, 7.2]]].forEach(([p, q]) => inkLine(pr(cam, p), pr(cam, q), 4.5, C.ink, a * 0.9));
  for (let i = 1; i <= 6; i++) for (let ax = 0; ax < 3; ax++) {
    const P = [0, 0, 0]; P[ax] = i; const p = pr(cam, P);
    ctx.save(); ctx.globalAlpha = a * 0.8; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, 6.283); ctx.fill(); ctx.restore();
  }
  [['$x_1$', [7.7, 0, 0]], ['$x_2$', [0, 7.7, 0]], ['$x_3$', [0, 0, 7.6]]].forEach(([s, P], i) => { const p = pr(cam, P); put('rx' + i, s, { x: p[0], y: p[1], size: 36, color: C.ink, a, anchor: 'c', extra: LB }); });
}
/** 平面裁在房间里；贴在墙/地面上的边加粗（= 平面在墙上的“影子”） */
function planeO(cam, i, a, zc = null) {
  if (a <= 0.001) return;
  const box = zc == null ? BOXO : [BOXO[0], BOXO[1], [0, Math.max(1e-3, zc)]];
  const poly = planePoly(E0[i].slice(0, 3), E0[i][3], box); if (poly.length < 3) return;
  const q = poly.map(p => pr(cam, p));
  ctx.save(); ctx.globalAlpha = a * 0.38; ctx.fillStyle = PC[i][0]; ctx.beginPath(); q.forEach((p, j) => j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = a; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
  q.forEach(p => endDot(p, PC[i][0], a, 5, PC[i][1]));
}
/** 线段端点：小圆点（白边墨线），平面的边和交线都用它 */
function endDot(p, fill, a, r = 6, bd = C.ink) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = fill; ctx.strokeStyle = bd; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); }
/** 平面和坐标轴的交点（在房间里的才画），打点 + 数字 */
function intercepts(cam, i, a, key) {
  const r = E0[i];
  [0, 1, 2].forEach(ax => {
    const kk = key + ax; if (!r[ax] || a <= 0.001) { hide(kk); return; }
    const t = r[3] / r[ax]; if (t <= 0 || t > 6.6) { hide(kk); return; }
    const P = [0, 0, 0]; P[ax] = t; const p = pr(cam, P);
    const lab = Number.isInteger(t) ? String(t) : t.toFixed(1);
    const off = [[[0, 44], [6, 52], [-52, 0]], [[0, 44], [-44, 34], [-52, 0]], [[64, 96], [-44, 34], [110, 40]]][i][ax];
    const lx = p[0] + off[0], ly = p[1] + off[1];
    if (Math.hypot(off[0], off[1]) > 60) { ctx.save(); ctx.globalAlpha = a * 0.8; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(lx, ly); ctx.stroke(); ctx.restore(); }
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(lx - 30, ly - 21, 60, 42, 10); ctx.fill(); ctx.stroke(); ctx.restore();
    put(kk, '$' + lab + '$', { x: lx, y: ly, size: 32, color: PC[i][1], a, anchor: 'c', extra: LB });
  });
}
/** 两个平面的交线：都过 (1,2,3)，方向 = 两个法向量的叉乘；裁在房间里，从公共点往两头画 */
function pairLine(cam, i, j, prog, a) {
  if (a <= 0.001 || prog <= 0) return;
  const n1 = E0[i].slice(0, 3), n2 = E0[j].slice(0, 3);
  const d = [n1[1] * n2[2] - n1[2] * n2[1], n1[2] * n2[0] - n1[0] * n2[2], n1[0] * n2[1] - n1[1] * n2[0]];
  let lo = -1e9, hi = 1e9;
  for (let ax = 0; ax < 3; ax++) { if (Math.abs(d[ax]) < 1e-9) continue; const t0 = (BOXO[ax][0] - SOL[ax]) / d[ax], t1 = (BOXO[ax][1] - SOL[ax]) / d[ax]; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1)); }
  const P = t => SOL.map((v, ax) => v + d[ax] * t);
  const p0 = pr(cam, P(lo * prog)), p1 = pr(cam, P(hi * prog));
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke(); ctx.restore();
  endDot(p0, '#FFFFFF', a); endDot(p1, '#FFFFFF', a);
}
function geo(t, k, s) {
  bgManga(); vignette();
  head('ge', '— 1.1.3', '', 1);
  // 前 22.5 单位慢慢转到 −1.0；讲完以后再缓缓转半圈（180°），从背面再看一遍三个平面和公共点
  const R0 = DB(s, 22.5), RD = 20 * B, yaw = lerp(-0.4, -1.0, seg(k, 0, R0)) + Math.PI * ease.inOutSine(seg(k, R0, R0 + RD));   // 从重拍开始，正好转 5 小节
  const cam = cam11(k, 30, { yaw0: yaw, yaw1: yaw, pitch: 0.32, f: 2150, target: [2.6, 2.6, 2.4], cx: 1300, cy: 600 });
  room(cam, 1);
  eqList(k, 0.3, E0, 300, 80, 'gl', k >= Q(2) && k < Q(9) ? 1 : -1);
  // 方程②：x₃ 固定成 c，x₁ + x₂ = 6 − c 是一条线；c 往上调，扫出平面
  const c1 = 6, u = ease.inOutSine(seg(k, Q(6), Q(6) + 3 * B)), c = lerp(0, c1, u), sl = A(k, 2.5);
  const fade = 1 - 0.45 * seg(k, Q(19.5), Q(19.5) + 1), ifade = 1 - seg(k, Q(19.5), Q(19.5) + 1);
  if (k >= Q(6) && k < Q(9)) planeO(cam, 1, 1, c);
  if (k >= Q(9)) planeO(cam, 1, fade);
  const ln = lineAtZ(E0[1], k < Q(6) ? 0 : c, BOXO), la = A(k, 3.5) * OUT(k, 9.5, 0.6);
  if (ln && la > 0) celLine(pr(cam, ln[0]), pr(cam, ln[1]), 9, C.gold, la);
  if (sl > 0) {
    const aa = sl * OUT(k, 9.5, 0.6);
    caption(110, 560, 640, 150, aa);
    ctx.save(); ctx.globalAlpha = aa; ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(180, 668); ctx.lineTo(680, 668); ctx.stroke(); ctx.restore();
    dotAt([lerp(180, 680, c / c1), 668], C.gold, 14, aa);
    put('ge-c', `$x_3 = ${c.toFixed(2)}$`, { x: 180, y: 615, size: 40, color: C.ink, a: aa });
    put('ge-cl', `$x_1 + x_2 = ${(6 - c).toFixed(2)}$`, { x: 680, y: 615, size: 34, color: C.goldD, a: aa * A(k, 3.5), anchor: 'r' });
  }
  intercepts(cam, 1, A(k, 10.5) * ifade, 'gi1');
  // ① 和 ③
  const g0 = ARR(k, 13, 0.8), g2 = ARR(k, 16.5, 0.8);
  planeO(cam, 0, g0 * fade); intercepts(cam, 0, A(k, 13.5) * ifade, 'gi0');
  planeO(cam, 2, g2 * fade); intercepts(cam, 2, A(k, 17) * ifade, 'gi2');
  const bps = [];   // 三个小牌子：贴在平面最高的角上；转镜头时互相挤到一起就往右错开
  [0, 1, 2].forEach(i => { const ab = i === 1 ? A(k, 9) : i === 0 ? g0 : g2; const poly = planePoly(E0[i].slice(0, 3), E0[i][3], BOXO); if (!poly.length || ab <= 0) return;
    const q = poly.map(p => pr(cam, p)), best = q.reduce((b, p) => (p[1] < b[1] ? p : b), q[0]); let x = best[0] + [-40, 40, 40][i], y = best[1] - 34;
    for (let it = 0; it < 4; it++) for (const b of bps) if (Math.abs(b[0] - x) < 54 && Math.abs(b[1] - y) < 54) x = b[0] + 58;
    bps.push([x, y]); badge('ge-p' + i, i, x, y, ab); });
  // 两两的交线
  // 新平面出现的同时，画出它和已有平面的交线（同样的线 + 端点）
  [[0, 1, 13], [1, 2, 16.5], [0, 2, 16.5]].forEach(([i, j, k0]) => pairLine(cam, i, j, ease.inOutCubic(seg(k, Q(k0) - 0.6, Q(k0) + 1.0)), 1));
  solPoint(cam, POP(k, 19.5), 'ge', true, { lx: -260, ly: 160, auto: true });
  put('ge-s', `解 = 三个平面的${TM('公共点')}`, { x: 120, y: 640, size: 40, weight: 900, color: C.ink, a: A(k, 21) });
  say(k, [[0, '为什么一个方程是一个平面？看方程 ②'], [2.5, '先把 x₃ 固定成一个数'], [3.5, '剩下 x₁ + x₂ 等于一个数：一条直线'],
    [6, 'x₃ 往上调，直线平移，扫出一个平面'], [10.5, '它和三条轴交在 6、6、6：位置就钉死了'],
    [13, '① 里没有 x₁：平面顺着 x₁ 方向，交 x₂、x₃ 轴于 5'], [14.5, '两个平面交成一条线'],
    [16.5, '③ 也是一个平面，和前两个各交出一条线'], [19.5, '三条线交在同一个点 (1, 2, 3)'], [21, '解方程组 = 找三个平面的公共点'], [22.5, '转半圈，换个角度再看'], [30, '不管从哪边看，三个平面都只碰在这一个点上']]);
  frame();
}
function elim(t, k, s) {
  bgManga();
  BIG();
  MG = MG3;
  const I = s.introB * B;
  if (k < I) {
    head('el', '— 1.1.5', '', 1);
    const ex = ease.inOutCubic(seg(k, Q(1.5), Q(1.5) + 1.2)) * (1 - ease.inOutCubic(seg(k, Q(16.5), Q(16.5) + 1)));
    E0.forEach((r, i) => eqLine('eq' + i, r, RY[i], { ex }));
    cue('el-ex', 'pop', ex > 0.05 && k < Q(1.5) + 0.4);
    // 12 个数一起从方程里飞进矩阵（约 2 秒），飞的字起飞时和源头一模一样
    const FL = 7.5;
    E0.forEach((r, i) => r.forEach((v, j) => {
      const tk = `mx${i}_${j}`; put(tk, '$' + hc('m', fmt(v)) + '$', { x: MXX(j, v), y: RY[i], size: 50, color: C.ink, anchor: 'c', a: k >= Q(FL) - 3.6 ? 1 : 0 });
      const src = j < 3 ? ctr(r[j] === 0 ? `eq${i}c${j}` : coefKey('eq' + i, r, j)) : ctr(`eq${i}k`);
      land(k, tk, 'm', src, fmt(v), FL, { d: 3.6, size: 50, from: r[j] === 0 || Math.abs(r[j]) === 1 && j < 3 ? C.ink2 : C.ink, silent: !(i === 0 && j === 0), arc: 50 });
    }));
    cue('elfly', 'whoosh', k >= Q(FL) - 3.6 && k < Q(FL) - 3.3);
    brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, A(k, FL + 0.3, 0.3), MG.bar, RV(k, FL + 0.3, 0.4));
    // 目标：左下角三格都变成 0
    const gz = RV(k, 9.5, 0.6) * OUT(k, 16, 0.4);
    [[1, 0], [2, 0], [2, 1]].forEach(([i, j]) => hl(MG.x[j] - 40, RY[i] - 34, MG.x[j] + 40, RY[i] + 34, C.gold, gz, 0.5));
    const ga = RV(k, 14.6, 0.6) * OUT(k, 16.5, 0.4);
    hl(MG.x[0] - 40, RY[0] - 34, MG.x[0] + 40, RY[0] + 34, C.red, ga, 0.3);
    say(k, [[0, '三个未知数，三个方程'], [1.5, '补上省略的 1 和 0'], [FL - 3.6, '照样搬进增广矩阵'],
      [9.5, '目标：左下角这三格全变成 0'], [12.3, '这样最后一行只剩 x₃，再往上把上面也消干净'], [14.6, '可第一行没有 x₁，拿它消不了别人']]);
    frame(); return;
  }
  // 行变换：每一步从重拍开始
  let kk = k - I, j = 0, acc = 0;
  for (; j < OPS.length - 1 && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  kk -= acc * B; if (j >= OPS.length) j = OPS.length - 1;
  const op = OPS[j], st = STATES[j], fast = s.stepBs[j] <= 8, first = OPS.findIndex(o => o.t === op.t) === j;
  head('el', '— 1.1.5', '', 1);
  let cur = st, rowY = RY.slice(), dxm = [0, 0, 0];
  if (op.t === 'swap') {
    const u = swapAnim(kk, op.a, op.b);
    const hk = ease.outCubic(seg(kk, 0, 0.4 * B)) * (1 - seg(kk, 5 * B, 5.4 * B));
    hl(130, RY[op.a] - 36, 820, RY[op.a] + 36, C.cyan, hk, 0.28); hl(130, RY[op.b] - 36, 820, RY[op.b] + 36, C.cyan, hk, 0.28);
    rowY[op.a] = lerp(RY[op.a], RY[op.b], u); rowY[op.b] = lerp(RY[op.b], RY[op.a], u);
    dxm[op.a] = 70 * Math.sin(Math.PI * u); dxm[op.b] = -70 * Math.sin(Math.PI * u);
    cue('swp' + j, 'whoosh', u > 0 && u < 0.15); cue('swl' + j, 'tap', u >= 1 && kk < 4.3 * B);
    if (u >= 1) { cur = STATES[j + 1]; rowY = RY.slice(); dxm = [0, 0, 0]; }
  } else if (op.t === 'scale') cur = scaleAnim('sc' + j + '-', kk, st, op, RY, fast);
  else cur = rowOp('op' + j + '-', kk, st, op, RY, fast);
  // 矩阵（敲过的格子变成结果，刚变的那一下放大一点）
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = tapOf(op, jj, fast) * B, changed = op.t !== 'swap' && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v) + dxm[i], y: rowY[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v) + dxm[i], rowY[i]] });
  }));
  brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, 1, MG.bar);
  cur.forEach((r, i) => eqLine('eq' + i, r, rowY[i], { dx: -dxm[i] }));
  if (first && op.t === 'swap') term('el-op' + j, ...OPN[op.t], 140, 800, ease.outCubic(seg(kk, 0.5 * B, 1 * B)) * (1 - seg(kk, s.stepBs[j] * B - 0.4, s.stepBs[j] * B)));
  if (op.t === 'swap') term('el-ero', '初等行变换', 'elementary row operations', 560, 800, ease.outCubic(seg(kk, 8 * B, 8.5 * B)) * (1 - seg(kk, s.stepBs[j] * B - 0.4, s.stepBs[j] * B)));
  const SUBS = [
    [[0, '新的一招，交换：第一行和第二行换个位置'], [4.5, '方程还是那三个，再换一次就回来了'], [8, '倍加、倍乘、交换，合称初等行变换']],
    [[0, '第二行乘 ½']],
    [[0, '第三行减去第一行的 2 倍']],
    [[0, '第三行加上第二行']],
    [[0, '第三行乘 ½'], [4, '最后一行只剩 x₃ = 3']],
    [[0, '往上消：第二行减去第三行']],
    [[0, '第一行减去第三行']],
    [[0, '第一行减去第二行']],
  ];
  say(k, SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [I + (a0 + b) * B, txt]); }), true);
  frame();
}

/** 解出来：每行只剩一个 1，直接读出 x₁、x₂、x₃ */
function back(t, k) {
  bgManga();
  head('bk', '— 1.1.5', '', 1);
  BIG();
  const fin = STATES.at(-1);
  matrix('mx', fin, RY);
  fin.forEach((r, i) => eqLine('eq' + i, r, RY[i]));
  // 主对角线上的三个 1 依次圈出来
  [0, 1, 2].forEach(i => { const a = RV(k, 0.5 + i * 0.8, 0.5) * OUT(k, 4.5, 0.4); hl(MG.x[i] - 40, RY[i] - 34, MG.x[i] + 40, RY[i] + 34, C.gold, a, 0.5); cue('bk-h' + i, 'tick', k >= Q(0.5 + i * 0.8) && k < Q(0.5 + i * 0.8) + 0.3); });
  // 结果：(1, 2, 3)，每个数都从方程右边飞来
  const K1 = 5, RX = 1350, RYY = 815, ra = k >= Q(K1) - 2 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(K1) - 1.5, Q(K1) - 0.3))) : 0;
  const n = put('bk-x', `$(x_1,\\,x_2,\\,x_3) = (${hc('p', '1')},\\,${hc('q', '2')},\\,${hc('s', '3')})$`, { x: RX, y: RYY, size: 46, color: C.redD, anchor: 'c', a: ra });
  land(k, 'bk-x', 'p', ctr('eq0k'), '1', K1, { size: 50, d: 2, from: C.ink, arc: 60 });
  land(k, 'bk-x', 'q', ctr('eq1k'), '2', K1, { size: 50, d: 2, from: C.ink, silent: true, arc: 60 });
  land(k, 'bk-x', 's', ctr('eq2k'), '3', K1, { size: 50, d: 2, from: C.ink, silent: true, arc: 60 });
  if (n) { const ba = A(k, K1, 0.3); const [w, h] = sizeOf(n); ctx.save(); ctx.globalAlpha = ba; ctx.strokeStyle = C.redD; ctx.lineWidth = 4; ctx.strokeRect(RX - w / 2 - 22, RYY - h / 2 - 12, w + 44, h + 24); ctx.restore(); reg({ kind: 'rect', x: RX - w / 2 - 22, y: RYY - h / 2 - 12, w: w + 44, h: h + 24, inset: 4, outset: 3 }); }
  say(k, [[0.5, '每一行只剩一个 1：x₁ = 1，x₂ = 2，x₃ = 3'], [K1, '解就是 (1, 2, 3)，正是三个平面的公共点']]);
  frame();
}
/** 1.1.6：行等价；严格证明“行变换不改变解集”：旧解 ⇒ 新解（对相等的做同样的运算），新解 ⇒ 旧解（每一步都能撤销） */
const amat = (rows, sz = '') => `\\left[\\begin{array}{rrr|r} ${rows.map(r => r.join(' & ')).join(' \\\\ ')} \\end{array}\\right]`;
const CHIP = [['⇅', '⇅'], ['$\\times\\frac12$', '$\\times 2$'], ['$-2\\times$', '$+2\\times$'], ['$+$', '$-$'], ['$\\times\\frac12$', '$\\times 2$'], ['$-$', '$+$'], ['$-$', '$+$'], ['$-$', '$+$']];
function chip(key, html, x, y, a, k = 1, col = C.orangeD, bd = C.ink) {
  if (a <= 0.001) return;
  const n = put(key, html, { x, y, size: 32, weight: 900, color: col, anchor: 'c', a, k, o: [x, y] });
  const [w, h] = sizeOf(n), pw = (w + 26) * k, ph = Math.max(50, h + 8) * k;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = bd; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.roundRect(x - pw / 2, y - ph / 2, pw, ph, ph / 2); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - pw / 2, y: y - ph / 2, w: pw, h: ph, inset: 3, outset: 3 });
}

// ════════════════════════════════════════════════════════════════
// 两个未知数：初中的加减消元 = 行变换（平面直角坐标里两条直线）
const L1 = [1, 2, 5], L2 = [3, 1, 5], L2N = [0, -5, -10], L2S = [0, 1, 2], SOL2 = [1, 2];
const L2X = [2, 4, 7];                       // 不相容：和 ① 平行
const PC2 = [[C.cyan, C.cyanD], [C.gold, C.goldD]];
const G2 = { ox: 1160, oy: 840, s: 140, X: [-0.5, 4.6], Y: [-0.5, 4.3] };
const gp = (x, y, g = G2) => [g.ox + g.s * x, g.oy - g.s * y];
/** 从镜头开头数，k0 之后的第一个小节第一拍（行变换的“敲”都从重拍开始） */
function DB(s, k0) { let bi = Math.round(Q(k0) / B - 1e-6); while (((s.n0 + bi) % 4 + 4) % 4) bi++; return bi * B; }
function axes2(a = 1, g = G2) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a * 0.25; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.5;
  for (let i = 1; i <= 4; i++) { let p = gp(i, g.Y[0], g), q = gp(i, g.Y[1], g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); p = gp(g.X[0], i, g); q = gp(g.X[1], i, g); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
  ctx.restore();
  arrow(gp(g.X[0], 0, g), gp(g.X[1] + 0.15, 0, g), C.ink, 3, a); arrow(gp(0, g.Y[0], g), gp(0, g.Y[1] + 0.15, g), C.ink, 3, a);
  for (let i = 1; i <= 4; i++) {
    put('g2x' + i, '$' + i + '$', { x: gp(i, 0, g)[0], y: gp(i, 0, g)[1] + 30, size: 28, color: C.ink2, a, anchor: 'c' });
    put('g2y' + i, '$' + i + '$', { x: gp(0, i, g)[0] - 24, y: gp(0, i, g)[1], size: 28, color: C.ink2, a, anchor: 'c' });
  }
  put('g2l1', '$x_1$', { x: gp(g.X[1] + 0.3, 0, g)[0], y: gp(0, 0, g)[1] + 36, size: 36, color: C.ink, a, anchor: 'c' });
  put('g2l2', '$x_2$', { x: gp(0, 0, g)[0] + 40, y: gp(0, g.Y[1] + 0.25, g)[1], size: 36, color: C.ink, a, anchor: 'c' });
}
/** a x₁ + b x₂ = c 这条直线在框里的两端 */
function ends2(r, g = G2) {
  const [a, b, c] = r, P = [], X0 = 0, X1 = g.X[1], Y0 = 0, Y1 = g.Y[1];   // 直线只画第一象限，不压坐标轴上的数字
  if (Math.abs(b) > 1e-9) for (const x of [X0, X1]) { const y = (c - a * x) / b; if (y >= Y0 - 1e-9 && y <= Y1 + 1e-9) P.push([x, y]); }
  if (Math.abs(a) > 1e-9) for (const y of [Y0, Y1]) { const x = (c - b * y) / a; if (x >= X0 - 1e-9 && x <= X1 + 1e-9) P.push([x, y]); }
  if (P.length < 2) return null;
  P.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  return [P[0], P.at(-1)];
}
function line2(r, i, a = 1, prog = 1, g = G2) {
  if (a <= 0.001 || prog <= 0) return null;
  const e = ends2(r, g); if (!e) return null;
  const p = gp(...e[0], g), q = gp(...e[1], g);
  celLine(p, [lerp(p[0], q[0], prog), lerp(p[1], q[1], prog)], 8, PC2[i][0], a);
  return [p, q];
}
/** 直线的小牌子：贴在线的右端（框内） */
function lineBadge(r, i, key, a, g = G2) {
  const e = ends2(r, g); if (!e || a <= 0.001) return;
  const q = e[1], u = 0.86, p = gp(lerp(e[0][0], q[0], u), lerp(e[0][1], q[1], u), g);
  badge(key, i, p[0] + (i ? 34 : 0), p[1] - 40, a);
}
function sol2(a, key, g = G2, lab = true) {
  if (a <= 0.001) return;
  const P = gp(1, 2, g);
  dotAt(P, C.red, 12, a);
  if (lab) put(key, `$(${hc('x', '1')},\\,${hc('y', '2')})$`, { x: P[0] + 26, y: P[1] - 40, size: 40, color: C.redD, a, extra: LB });
}
const EY = [400, 500];       // 两个方程的位置
const EDX = 60;
function eq2(i, row, y, o = {}) { badge('eb' + i, i, 120, y, o.a ?? 1); eqLine('e' + i, row, y, { dx: EDX, ...o }); }
/** 敲一下的金色光圈 */
function tapRing(x, y, kk, t0) { const fl = seg(kk, t0, t0 + 0.7 * B); if (fl <= 0 || fl >= 1) return; ctx.save(); ctx.globalAlpha = 1 - fl; ctx.strokeStyle = C.gold; ctx.lineWidth = 6; for (let r = 0; r < 8; r++) { const th = r / 8 * 6.283, r0 = 36 + 10 * fl, r1 = 50 + 18 * fl; ctx.beginPath(); ctx.moveTo(x + Math.cos(th) * r0, y + Math.sin(th) * r0); ctx.lineTo(x + Math.cos(th) * r1, y + Math.sin(th) * r1); ctx.stroke(); } ctx.restore(); }
/** 一个方程里第 j 个数（系数或右边）的位置 */
function numPos(key, row, j) {
  const n = row.length - 1;
  if (j === n) return ctr(key + 'k');
  return ctr(Math.abs(row[j]) === 1 ? `${key}v${j}` : `${key}c${j}`);
}

/** Hook：两条直线交于一点（先居中，画完右移，左边出问题） */
function hook(t, k) {
  bgManga();
  const MV = 8, mv = ease.inOutCubic(seg(k, Q(MV), Q(MV) + 1.6));
  const g = { ...G2, ox: lerp(790, 1160, mv), oy: lerp(820, 840, mv) };
  axes2(ease.outCubic(seg(k, 0, 0.3)), g);
  const p1 = ease.inOutSine(seg(k, 0, 2 * B)), p2 = ease.inOutSine(seg(k, Q(3.2), Q(3.2) + 2 * B));
  line2(L1, 0, 1, p1, g); line2(L2, 1, 1, p2, g);
  lineBadge(L1, 0, 'hk-b0', p1 >= 1 ? 1 : 0, g); lineBadge(L2, 1, 'hk-b1', p2 >= 1 ? 1 : 0, g);
  if (p1 > 0 && p1 < 1) cue('hk-l0', 'whoosh'); if (p2 > 0 && p2 < 1) cue('hk-l1', 'whoosh');
  sol2(POP(k, 5.5), 'hk-s', g);
  cue('hk-pt', 'ding', k >= Q(5.5) && k < Q(5.5) + 0.3);
  const mvEnd = Q(MV) + 1.6;
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '两条直线的交点，初中就会算', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `未知数一多，<span class="hk-key" style="color:${C.orangeD}">怎么算</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '一个方程，画出来是一条直线'], [3.2, '再来一个方程，又是一条直线'], [5.5, '交点同时在两条线上，它就是答案'],
    [MV, '两个未知数，初中就会算。三个、一百个呢？这期就讲这个']]);
  frame();
}

/** 1.1.1 线性方程、方程组 → 1.1.2 解（都在这两个方程上命名） */
function sys(t, k) {
  bgManga();
  head('sy', k < Q(8) ? '— 1.1.1' : '— 1.1.2', '', 1);
  axes2(1); line2(L1, 0); line2(L2, 1); lineBadge(L1, 0, 'g-b0', 1); lineBadge(L2, 1, 'g-b1', 1);
  eq2(0, L1, EY[0]); eq2(1, L2, EY[1]);
  // 未知数乘一个数，再相加
  const h1 = RV(k, 1.5, 0.6) * OUT(k, 5.5, 0.4);
  [0, 1].forEach(i => [0, 1].forEach(j => { const b = boxOf(Math.abs([L1, L2][i][j]) === 1 ? `e${i}v${j}` : `e${i}c${j}`), v = boxOf(`e${i}v${j}`); if (b && v) hl(b.x0 - 6, EY[i] - 30, v.x1 + 6, EY[i] + 30, C.cyan, h1, 0.45); }));
  term('sy-l', '线性方程', 'linear equation', 120, 640, A(k, 3.5) * OUT(k, 8, 0.4));
  const gl = A(k, 3.5) * OUT(k, 5.5, 0.4);
  if (gl > 0) { const e = ends2(L1); celLine(gp(...e[0]), gp(...e[1]), 16, C.cyan, gl * 0.5); }
  // 方程组：一个大括号括起来
  const br = RV(k, 5.5, 0.8);
  if (br > 0) { ctx.save(); ctx.strokeStyle = C.mid; ctx.lineWidth = 5; ctx.lineCap = 'round'; const x = 84, y0 = EY[0] - 40, y1 = EY[1] + 40, m = (y0 + y1) / 2, h = (y1 - y0) / 2 * br;
    ctx.beginPath(); ctx.moveTo(x + 18, m - h); ctx.quadraticCurveTo(x, m - h, x, m - h + 26); ctx.lineTo(x, m - 14); ctx.lineTo(x - 14, m); ctx.lineTo(x, m + 14); ctx.lineTo(x, m + h - 26); ctx.quadraticCurveTo(x, m + h, x + 18, m + h); ctx.stroke(); ctx.restore(); }
  term('sy-s', '线性方程组', 'system of linear equations', 380, 640, A(k, 5.5) * OUT(k, 8, 0.4));
  // 解：把 (1, 2) 代进去，两个方程都成立
  sol2(A(k, 8), 'sy-pt');
  term('sy-x', '解', 'solution', 120, 660, A(k, 10.5));
  put('sy-xv', '$(1,\\,2)$', { x: 196, y: 660, size: 44, color: C.redD, a: A(k, 11) });
  say(k, [[0, '两个方程，两个未知数 x₁、x₂'], [1.5, '每个未知数乘上一个数，再加起来'], [3.5, '这样的方程叫线性方程：画出来正好是直线'],
    [5.5, '几个线性方程放在一起，叫线性方程组'], [8, '交点 (1, 2) 同时在两条线上，两个方程都成立'],
    [10.5, '让每个方程都成立的一组数，叫方程组的解：(1, 2) 就是']]);
  frame();
}

/** 1.1.5 起步：初中的加减消元 —— 就是行变换；图上看交点为什么不动 */
function elim2(t, k, s) {
  bgManga();
  head('e2', '— 1.1.5', '', 1);
  axes2(1);
  const YW = 600, YR = 720, BARY = 660;
  // ① 乘 3：第一个方程复制一份滑到下面，再一拍敲一个数
  const T3 = DB(s, 3), TS = DB(s, 9), TR = Q(13.5), TPR = Q(17), TBK = Q(22.5), TUP = Q(27);
  const w = [L1[0], L1[1], L1[2]].map((v, j) => k >= T3 + j * B ? 3 * v : v);
  const sl = ease.inOutCubic(seg(k, Q(2), Q(2) + 1.4)), wa = (k >= Q(2) ? 1 : 0) * OUT(k, 27, 0.5);
  if (wa > 0) eqLine('w', w, lerp(EY[0], YW, sl), { dx: EDX, a: wa, color: sl < 1 ? C.ink : C.goldD });
  [0, 1, 2].forEach(j => { cue('e2t3' + j, 'tap', k >= T3 + j * B && k < T3 + j * B + 0.3); if (sl >= 1) { const p = numPos('w', w, j); if (p) tapRing(p[0], p[1], k, T3 + j * B); } });
  chip('e2-x3', '$\\times 3$', 96, YW, A(k, 2.4) * (1 - seg(k, TS - 0.5, TS - 0.2)), 1);
  // 第二个方程减去它：一列一列敲，结果写在横线下面
  const ma = k >= TS - 0.5 ? OUT(k, 27, 0.5) : 0;
  if (ma > 0) { put('e2-m', '$-$', { x: 96, y: YW, size: 56, color: C.ink, a: ma, anchor: 'c' });
    const bw = ease.outCubic(seg(k, TS - 0.5, TS)); ctx.save(); ctx.globalAlpha = ma; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(150, BARY); ctx.lineTo(150 + 520 * bw, BARY); ctx.stroke(); ctx.restore(); }
  const done = [0, 1, 2].map(j => k >= TS + j * B), rr = [0, -5, -10];
  const up = ease.inOutCubic(seg(k, TUP, TUP + 1.6));
  [0, 1, 2].forEach(j => { cue('e2ts' + j, 'tap', k >= TS + j * B && k < TS + j * B + 0.3); });
  if (done[0] && up < 1) {
    const ry = YR, ra = OUT(k, TUP, 0.2) || 0;
    put('e2-r0', '$0x_1$', { x: EDX + CXr[0] + 10, y: ry, size: 50, color: C.ink2, a: 1 - up, anchor: 'r' });
    if (done[1]) put('e2-r1', '$-5x_2$', { x: EDX + VXl[1] + 50, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'r' });
    if (done[2]) { put('e2-rq', '$=$', { x: EDX + EQc - 180, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'c' }); put('e2-r2', '$-10$', { x: EDX + KXr - 180, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'r' }); }
    [0, 1, 2].forEach(j => tapRing([EDX + CXr[0], EDX + VXl[1] + 20, EDX + KXr - 200][j], ry, k, TS + j * B));
  }
  // 图上：第二条线绕着交点转成横线（新方程 = ② − u·3·①）
  const u = ease.inOutCubic(seg(k, TR, TR + 2 * B));
  // 证明那段：来回转（都过这个点）；再把 3 倍 ① 加回去，又转回 ②
  let v = u;
  if (k >= TPR && k < TBK) v = 0.5 + 0.5 * Math.cos(Math.PI * 2 * seg(k, TPR, TPR + 4 * B));
  if (k >= TBK) { const b1 = ease.inOutCubic(seg(k, TBK, TBK + 2 * B)), b2 = ease.inOutCubic(seg(k, TBK + 3 * B, TBK + 5 * B)); v = 1 - b1 + b2; }
  const L2v = L2.map((x, j) => x - v * 3 * L1[j]);
  line2(L1, 0); line2(L2v, 1); lineBadge(L1, 0, 'g-b0', 1); lineBadge(L2v, 1, 'g-b1', 1);
  sol2(1, 'g-pt');
  cue('e2-rot', 'whoosh', k >= TR && k < TR + 0.3);
  chip('e2-back', '$+3\\times$①', 980, 330, A(k, 22.5) * OUT(k, 26.5, 0.4), 1, C.goldD);
  // 第二个方程换成新的（结果飞上去）
  eq2(0, L1, EY[0]);
  if (up <= 0) eq2(1, L2, EY[1]);
  else { const yy = lerp(YR, EY[1], up); eq2(1, L2N, yy, { a: 1 }); }
  hl(60, YR - 36, 700, YR + 36, C.gold, RV(k, 13.5, 0.6) * OUT(k, 17, 0.4), 0.35);
  term('e2-op', '倍加', 'row replacement', 120, 830, A(k, 28.5));
  say(k, [[0, '目标：先让一个方程里只剩一个未知数'], [2, '把第一个方程两边乘 3'], [5, 'x₁ 前面也变成 3 了'],
    [9, '第二个方程减去它，一列一列减'], [12, 'x₁ 被减没了'], [13.5, '新方程画出来，第二条线转成了一条横线'], [15.5, '交点一点没动'],
    [17, '为什么不动？(1, 2) 让两个方程都成立'], [19.5, '相等的减去相等的，结果还相等'],
    [22.5, '反过来，把 3 倍的第一个方程加回去，又变回原来那个'], [25, '所以一个解也不多，一个也不少'],
    [27, '第二个方程就换成新的'], [28.5, '这叫倍加：一个方程加上另一个方程的几倍']]);
  frame();
}

/** 1.1.5 倍乘（乘 −1/5 得 x₂ = 2）→ 再用倍加：① − 2×② 得 x₁ = 1 */
const L1S = [1, 0, 1];
function scale2(t, k, s) {
  bgManga();
  head('s2', '— 1.1.5', '', 1);
  axes2(1);
  const TT = DB(s, 1);
  const row = L2N.map((v, j) => (j > 0 && k >= TT + (j - 1) * B) ? v / -5 : v);
  const YW = 600, YR = 720, BARY = 660;
  const T2 = DB(s, 10), TS = DB(s, 14.5), TR = Q(18.5), TUP = Q(22);
  const up = ease.inOutCubic(seg(k, TUP, TUP + 1.6));
  // 图：① 绕着交点转成竖线 x₁ = 1
  const v = ease.inOutCubic(seg(k, TR, TR + 2 * B)), L1v = L1.map((x, j) => x - v * 2 * L2S[j]);
  line2(L1v, 0); line2(L2N, 1, 1); lineBadge(L1v, 0, 'g-b0', 1); lineBadge(L2N, 1, 'g-b1', 1);
  cue('s2-rot', 'whoosh', k >= TR && k < TR + 0.3);
  sol2(1, 'g-pt');
  // 方程
  if (up <= 0) eq2(0, L1, EY[0]); else eq2(0, L1S, lerp(YR, EY[0], up), { dx: EDX + 230 * Math.sin(Math.PI * up) });
  eq2(1, k >= Q(8) ? L2S : row, EY[1]);
  chip('s2-c', '$\\times(-\\tfrac{1}{5})$', 820, EY[1], A(k, 0.5) * OUT(k, 6, 0.4), 1);
  [1, 2].forEach(j => { cue('s2t' + j, 'tap', k >= TT + (j - 1) * B && k < TT + (j - 1) * B + 0.3); const p = numPos('e1', row, j); if (p) tapRing(p[0], p[1], k, TT + (j - 1) * B); });
  term('s2-op', '倍乘', 'scaling', 120, 830, A(k, 4) * OUT(k, 8, 0.4));
  // ② 复制一份滑下来，乘 2：一拍敲一个数
  const w = L2S.map((x, j) => k >= T2 + (j - 1) * B && j > 0 ? 2 * x : x);
  const sl = ease.inOutCubic(seg(k, Q(8.5), Q(8.5) + 1.4)), wa = (k >= Q(8.5) ? 1 : 0) * OUT(k, 22, 0.5);
  if (wa > 0) eqLine('w', w, lerp(EY[1], YW, sl), { dx: EDX, a: wa, color: sl < 1 ? C.ink : C.goldD });
  [1, 2].forEach(j => { cue('s2w' + j, 'tap', k >= T2 + (j - 1) * B && k < T2 + (j - 1) * B + 0.3); if (sl >= 1) { const p = numPos('w', w, j); if (p) tapRing(p[0], p[1], k, T2 + (j - 1) * B); } });
  chip('s2-x2', '$\\times 2$', 820, YW, A(k, 9) * (1 - seg(k, TS - 0.5, TS - 0.2)), 1);
  // ① 减去它：一列一列敲
  const ma = k >= TS - 0.5 ? OUT(k, 22, 0.5) : 0;
  if (ma > 0) { put('s2-m', '$-$', { x: 96, y: YW, size: 56, color: C.ink, a: ma, anchor: 'c' });
    const bw = ease.outCubic(seg(k, TS - 0.5, TS)); ctx.save(); ctx.globalAlpha = ma; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(150, BARY); ctx.lineTo(150 + 520 * bw, BARY); ctx.stroke(); ctx.restore(); }
  // 被减的是 ①：一列一列减时，① 那一行先高亮
  hl(60, EY[0] - 36, 700, EY[0] + 36, C.cyan, RV(k, 13.5, 0.5) * OUT(k, 18, 0.4), 0.3);
  const done = [0, 1, 2].map(j => k >= TS + j * B);
  [0, 1, 2].forEach(j => cue('s2ts' + j, 'tap', k >= TS + j * B && k < TS + j * B + 0.3));
  if (done[0] && up < 1) {
    const ry = YR;
    put('s2-r0', '$x_1$', { x: EDX + VXl[0] + 50, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'r' });
    if (done[1]) put('s2-r1', '$+ 0x_2$', { x: EDX + VXl[1] + 50, y: ry, size: 50, color: C.ink2, a: 1 - up, anchor: 'r' });
    if (done[2]) { put('s2-rq', '$=$', { x: EDX + EQc - 180, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'c' }); put('s2-r2', '$1$', { x: EDX + KXr - 180, y: ry, size: 50, color: C.ink, a: 1 - up, anchor: 'r' }); }
    [0, 1, 2].forEach(j => tapRing([EDX + CXr[0], EDX + VXl[1] + 20, EDX + KXr - 200][j], ry, k, TS + j * B));
  }
  hl(60, YR - 36, 700, YR + 36, C.gold, RV(k, 18.5, 0.6) * OUT(k, 22, 0.4), 0.35);
  // 答案：从两个方程右边飞过去
  const K1 = 25, RX = 400, RYY = 760, ra = k >= Q(K1) - 2 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(K1) - 1.6, Q(K1) - 0.3))) : 0;
  const n = put('s2-x', `$(x_1,\\,x_2) = (${hc('p', '1')},\\,${hc('q', '2')})$`, { x: RX, y: RYY, size: 46, color: C.redD, anchor: 'c', a: ra });
  land(k, 's2-x', 'p', ctr('e0k'), '1', K1, { size: 50, d: 1.8, from: C.ink, arc: 60 });
  land(k, 's2-x', 'q', ctr('e1k'), '2', K1, { size: 50, d: 1.8, from: C.ink, silent: true, arc: 60 });
  if (n) { const ba = A(k, K1, 0.3); const [w2, h] = sizeOf(n); ctx.save(); ctx.globalAlpha = ba; ctx.strokeStyle = C.redD; ctx.lineWidth = 4; ctx.strokeRect(RX - w2 / 2 - 22, RYY - h / 2 - 12, w2 + 44, h + 24); ctx.restore(); reg({ kind: 'rect', x: RX - w2 / 2 - 22, y: RYY - h / 2 - 12, w: w2 + 44, h: h + 24, inset: 4, outset: 3 }); }
  say(k, [[0, '第二个方程两边乘 −1/5'], [3, 'x₂ = 2'], [4, '这叫倍乘：方程两边乘同一个数'], [6, '图上还是那条线：乘 −5 就能变回去，解没变'],
    [8.5, '再把 x₁ 也解出来：第二个方程乘 2'], [13.5, '第一个方程减去它，一列一列减'], [18.5, 'x₂ 被减没了，第一条线转成了竖线 x₁ = 1'],
    [22, '第一个方程换成新的'], [K1, '答案 (1, 2)，正是那个交点']]);
  frame();
}

/** 1.1.4 系数矩阵与增广矩阵：x₁、x₂ 不用每次都抄 —— 同样两步在矩阵上快进一遍 */
const RY2 = [470, 570];
const OPS2 = [{ t: 'add', src: 0, tgt: 1, m: -3 }, { t: 'scale', r: 1, num: -1, den: 5, chip: '$\\times(-\\tfrac{1}{5})$' }, { t: 'add', src: 1, tgt: 0, m: -2 }];
const ST2 = (() => { const s = [[L1.slice(), L2.slice()]]; for (const op of OPS2) { const c = s.at(-1).map(r => r.slice()); if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den + 0); else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]); s.push(c); } return s; })();
function mat2(t, k, s) {
  bgManga(); BIG();
  MG = MG2;
  head('m2', '— 1.1.4', '', 1);
  const I = s.introB * B;
  if (k < I) {
    const ex = ease.inOutCubic(seg(k, Q(1.5), Q(1.5) + 1.2)) * (1 - ease.inOutCubic(seg(k, Q(13), Q(13) + 1)));
    [L1, L2].forEach((r, i) => eqLine('eq' + i, r, RY2[i], { ex }));
    cue('m2-ex', 'pop', ex > 0.05 && k < Q(1.5) + 0.4);
    const FL = 7;
    [L1, L2].forEach((r, i) => r.forEach((v, j) => {
      const tk = `mx${i}_${j}`; put(tk, '$' + hc('m', fmt(v)) + '$', { x: MXX(j, v), y: RY2[i], size: 50, color: C.ink, anchor: 'c', a: k >= Q(FL) - 3.2 ? 1 : 0 });
      const src = j < 2 ? ctr(coefKey('eq' + i, r, j)) : ctr(`eq${i}k`);
      land(k, tk, 'm', src, fmt(v), FL, { d: 3.2, size: 50, from: Math.abs(r[j]) === 1 && j < 2 ? C.ink2 : C.ink, silent: !(i === 0 && j === 0), arc: 50 });
    }));
    cue('m2fly', 'whoosh', k >= Q(FL) - 3.2 && k < Q(FL) - 2.9);
    brackets(MG.l, MG.r, RY2[0] - 52, RY2[1] + 52, A(k, FL + 0.3, 0.3), MG.bar, RV(k, FL + 0.3, 0.4));
    // 系数（含补出来的 1）→ 系数矩阵；右边 → 常数项 → 增广矩阵
    const c1 = RV(k, 8, 0.6) * OUT(k, 13, 0.4);
    [L1, L2].forEach((r, i) => [0, 1].forEach(j => { const b = boxOf(coefKey('eq' + i, r, j)); if (b) hl(b.x0 - 6, RY2[i] - 30, b.x1 + 6, RY2[i] + 30, C.cyan, c1, 0.5); }));
    hl(MG.l + 12, RY2[0] - 44, MG.bar - 12, RY2[1] + 44, C.cyan, c1, 0.3);
    term('m2-c', '系数', 'coefficient', 140, 760, A(k, 8) * OUT(k, 15, 0.4));
    term('m2-cm', '系数矩阵', 'coefficient matrix', 1040, 760, A(k, 8) * OUT(k, 10.5, 0.4));
    const c2 = RV(k, 10.5, 0.6) * OUT(k, 13, 0.4);
    [0, 1].forEach(i => { const b = boxOf(`eq${i}k`); if (b) hl(b.x0 - 6, RY2[i] - 30, b.x1 + 6, RY2[i] + 30, C.gold, c2, 0.5); });
    hl(MG.l + 8, RY2[0] - 48, MG.r - 8, RY2[1] + 48, C.gold, c2, 0.25);
    term('m2-k', '常数项', 'constant term', 400, 760, A(k, 10.5) * OUT(k, 15, 0.4));
    term('m2-am', '增广矩阵', 'augmented matrix', 1040, 760, A(k, 10.5) * OUT(k, 15, 0.4));
    say(k, [[0, '每次都抄 x₁、x₂，太累了'], [1.5, '先补上省略的 1'], [FL - 3.2, '只把数字按位置搬出来'],
      [8, '未知数前面的数叫系数，排成一块，叫系数矩阵'], [10.5, '带上右边的常数项，用竖线隔开，叫增广矩阵'], [13, '刚才那两步，在矩阵上再做一遍']]);
    frame(); return;
  }
  let kk = k - I, j = 0;
  for (; j < OPS2.length - 1 && kk >= s.stepBs[j] * B; j++) kk -= s.stepBs[j] * B;
  const op = OPS2[j], st = ST2[j], fast = false;
  const cur = op.t === 'scale' ? scaleAnim('m2s', kk, st, op, RY2, fast) : rowOp('m2o', kk, st, op, RY2, fast);
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = tapOf(op, jj, fast) * B, ch = i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt, pk = ch ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: RY2[i], size: 50, color: ch ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), RY2[i]] });
  }));
  brackets(MG.l, MG.r, RY2[0] - 52, RY2[1] + 52, 1, MG.bar);
  cur.forEach((r, i) => eqLine('eq' + i, r, RY2[i]));
  const SUBS = [[[0, '第二行减去第一行的 3 倍'], [4, '第一行每个数乘 −3，一拍一个'], [8, '再一列一列加到第二行']], [[0, '第二行乘 −1/5']], [[0, '第一行减去第二行的 2 倍'], [12, 'x₁ = 1，x₂ = 2：和刚才一模一样，只是不用写 x₁、x₂']]];
  say(k, SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [I + (a0 + b) * B, txt]); }), true);
  frame();
}

/** 1.1.2 相容与不相容、解集：把第二个方程换成平行线 */
function incons(t, k, s) {
  bgManga();
  head('ic', '— 1.1.2', '', 1);
  axes2(1);
  const TT = DB(s, 6);
  const row = L2X.map((v, j) => k >= TT + j * B ? v - 2 * L1[j] : v);
  line2(L1, 0); lineBadge(L1, 0, 'g-b0', 1);
  line2(L2X, 1, 1); lineBadge(L2X, 1, 'g-b1', 1);
  eq2(0, L1, EY[0]);
  const z = row.slice(0, 2).every(v => v === 0);
  eq2(1, row, EY[1], { ex: z ? 1 : 0, color: k >= TT + 2 * B ? C.redD : C.ink });
  chip('ic-c', '$-2\\times$①', 820, EY[1], A(k, 5) * OUT(k, 12, 0.4), 1);
  [0, 1, 2].forEach(j => { cue('ict' + j, 'tap', k >= TT + j * B && k < TT + j * B + 0.3); const p = numPos('e1', row, j); if (p) tapRing(p[0], p[1], k, TT + j * B); });
  cue('ic-buzz', 'buzz', k >= Q(12) && k < Q(12) + 0.3);
  // 三行对齐的小表：术语在左，说明在右（同一条基线）
  const DX = 400, RW = [640, 745, 850];
  term('ic-n', '不相容', 'inconsistent', 120, RW[0], A(k, 15));
  put('ic-n1', '这次：一个解都没有', { x: DX, y: RW[0], size: 36, weight: 700, color: C.redD, a: A(k, 15) });
  term('ic-y', '相容', 'consistent', 120, RW[1], A(k, 17.5));
  put('ic-y1', '刚才：有解 (1, 2)', { x: DX, y: RW[1], size: 36, weight: 700, color: C.cyanD, a: A(k, 17.5) });
  term('ic-s', '解集', 'solution set', 120, RW[2], A(k, 20));
  put('ic-s1', `<span style="color:${C.cyanD}">刚才：一个点 (1, 2)</span>　　<span style="color:${C.redD}">这次：空的</span>`, { x: DX, y: RW[2], size: 36, weight: 700, color: C.ink, a: A(k, 20) });
  const sep = A(k, 15);
  if (sep > 0) { ctx.save(); ctx.globalAlpha = sep * 0.35; ctx.strokeStyle = C.mid; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(DX - 30, RW[0] - 34); ctx.lineTo(DX - 30, RW[2] + 34); ctx.stroke(); ctx.restore(); }
  say(k, [[0, '要是第二个方程换成 2x₁ + 4x₂ = 7 呢？'], [3, '两条线平行，没有交点：一个解都没有'], [5, '用消元算一下：减去两倍的第一个方程'],
    [12, 'x₁、x₂ 全没了，剩下 0 = −3：怎么取都不成立'],
    [15, '一个解都没有的方程组，叫不相容'], [17.5, '有解的，比如刚才那个，叫相容'], [20, '所有解放在一起叫解集：刚才只有一个点，这次是空的']]);
  frame();
}

/** 1.1.6 行等价：每一步都能撤销 → 解集一模一样 */
function equiv(t, k, s) {
  bgManga(); BIG();
  MG = MG3;
  head('eqv', '— 1.1.6', '', 1);
  const fin = STATES.at(-1), LX = 330, RX = 1590, CY = 470;
  put('eqv-L', '$' + amat(E0) + '$', { x: LX, y: CY, size: 36, color: C.ink, anchor: 'c', a: 1 });
  put('eqv-R', '$' + amat(fin) + '$', { x: RX, y: CY, size: 36, color: C.ink, anchor: 'c', a: 1 });
  const X0 = 530, X1 = 1390, L = X1 - X0, N = CHIP.length;
  // 一拍一个牌子，都从重拍开始；箭头头正好在那一拍扫到对应的牌子
  const F0 = DB(s, 0.3), B0 = DB(s, 10.5);
  const xs = CHIP.map((_, i) => lerp(X0 + 60, X1 - 60, i / (N - 1)));
  const frac = (kk, t0) => clamp((60 + (kk - t0) / B * (L - 120) / (N - 1)) / L, 0, 1);
  const fa = k >= F0 - 0.6 * B ? frac(k, F0) : 0, ba = k >= B0 - 0.6 * B ? frac(k, B0) : 0;
  if (fa > 0) arrow([X0, CY - 34], [lerp(X0, X1, fa), CY - 34], C.cyan, 6, 1);
  if (ba > 0) arrow([X1, CY + 44], [lerp(X1, X0, ba), CY + 44], C.gold, 6, 1);
  CHIP.forEach(([f, b], i) => {
    const tf = F0 + i * B, tb = B0 + (N - 1 - i) * B;
    const pf = ease.outBack(seg(k, tf, tf + 0.45)), pb = ease.outBack(seg(k, tb, tb + 0.45));
    chip('eqv-f' + i, f, xs[i], CY - 90, k >= tf ? 1 : 0, Math.max(pf, 0.001));
    chip('eqv-b' + i, b, xs[i], CY + 100, k >= tb ? 1 : 0, Math.max(pb, 0.001), C.goldD);
    cue('eqv-cf' + i, 'tap', k >= tf && k < tf + 0.3); cue('eqv-cb' + i, 'tap', k >= tb && k < tb + 0.3);
  });
  term('eqv-n', '行等价', 'row equivalent', 960, 680, A(k, 9), 'c');
  put('eqv-c', '解集一模一样', { x: 960, y: 800, size: 40, weight: 900, color: C.ink, a: A(k, 19.5), anchor: 'c' });
  put('eqv-s', '$(1,\\,2,\\,3)$', { x: RX, y: CY + 130, size: 40, color: C.redD, a: A(k, 22.5), anchor: 'c' });
  say(k, [[0, '从开头的矩阵，一路行变换变到最后这个'], [9, '能这样一步步变过去的两个矩阵，叫行等价'],
    [10.5, '每一步都能撤销：从最后一步开始，倒着一步步变回去'], [19.5, '每一步都不改变解，所以行等价的方程组，解集一模一样'],
    [22.5, '左边看不出答案，右边一眼看穿：这就是行变换的本事']]);
  frame();
}

const EP_SCENES = { hook, welcome, title, sys, elim2, scale2, mat2, incons, geo, elim, back, equiv };
const EP_CONT = new Set(['elim2', 'scale2', 'back']);
const EP_FADE = new Set(['hook>welcome', 'welcome>title', 'title>sys']);
const EP_NOPANEL = new Set(['hook', 'welcome', 'title', 'sys', 'elim2', 'scale2', 'incons', 'geo']);
const EP_KPOF = { sys: 1, elim2: 5, scale2: 5, mat2: 4, incons: 2, geo: 3, elim: 5, back: 5, equiv: 6 };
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
