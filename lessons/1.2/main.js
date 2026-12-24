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
// 1.2 消元法与行阶梯形 —— 一个方程组贯穿到底（三个平面交成一条线）
const EPNO = '1.2';
const KPN = { 1: ['行阶梯形与简化行阶梯形', 'Echelon & Reduced Echelon Form'], 2: ['主元、主元位置、主元列', 'Pivots, Pivot Positions & Pivot Columns'],
  3: ['高斯消元与高斯-若尔当消元', 'Gaussian & Gauss–Jordan Elimination'], 4: ['基本变量与自由变量', 'Basic & Free Variables'],
  5: ['解的个数', 'Number of Solutions'], 6: ['存在性与唯一性定理', 'Existence & Uniqueness Theorem'], 7: ['超定与欠定方程组', 'Overdetermined & Underdetermined Systems'] };
// 主线方程组：解集是一条线 (2 − x₃, 3 − x₃, x₃)
const E0 = [[1, 1, 2, 5], [0, 1, 1, 3], [2, -1, 1, 1]];
const E3A = [2, -1, 1, 2];   // 右边 1 → 2：无解
const E3B = [2, -1, 2, 1];   // x₃ 的系数 1 → 2：唯一解 (2, 3, 0)
const PC = [[C.cyan, C.cyanD], [C.gold, C.goldD], [C.violet, C.violetD]];
const applyOp = (S, op) => { const c = S.map(r => r.slice());
  if (op.t === 'swap') [c[op.a], c[op.b]] = [c[op.b], c[op.a]];
  else if (op.t === 'scale') c[op.r] = c[op.r].map(v => v * op.num / op.den);
  else c[op.tgt] = c[op.tgt].map((v, j) => v + op.m * c[op.src][j]);
  return c; };
const chain = (S0, ops) => ops.reduce((s, op) => (s.push(applyOp(s.at(-1), op)), s), [S0.map(r => r.slice())]);
// 高斯消元（往下）
const OPS = [{ t: 'add', src: 0, tgt: 2, m: -2 }, { t: 'add', src: 1, tgt: 2, m: 3 }];
const STATES = chain(E0, OPS);
const ECH = STATES.at(-1);                                   // [[1,1,2,5],[0,1,1,3],[0,0,0,0]]
const ECH2 = applyOp(ECH, { t: 'scale', r: 1, num: 2, den: 1 });   // 第二行 ×2：还是阶梯形
// 往上消（高斯-若尔当）
const JOPS = [{ t: 'scale', r: 1, num: 1, den: 2 }, { t: 'add', src: 1, tgt: 0, m: -1 }];
const JSTATES = chain(ECH2, JOPS);
const RREF = JSTATES.at(-1);                                 // [[1,0,1,2],[0,1,1,3],[0,0,0,0]]
// 超定：加一个方程
const OV0 = [RREF[0], RREF[1], [1, -1, 0, 0]];
const VOPS = [{ t: 'add', src: 0, tgt: 2, m: -1 }, { t: 'add', src: 1, tgt: 2, m: 1 }];
const VSTATES = chain(OV0, VOPS);
const isZ = r => r.slice(0, 3).every(v => v === 0);

// ── 3D
const BOX = [[-0.5, 2.7], [0.5, 3.7], [-0.5, 2.7]];
const LP = t => [2 - t, 3 - t, t];
const TL = [-0.5, 2.5];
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
function axes11(cam, a, top = [3.6, 4.6, 3.6]) {
  if (a <= 0.001) return;
  for (let i = 0; i <= 3; i++) {
    const s1 = pr(cam, [i, 0, 0]), e1 = pr(cam, [i, 4, 0]), s2 = pr(cam, [0, i + 1, 0]), e2 = pr(cam, [3, i + 1, 0]);
    ctx.save(); ctx.globalAlpha = a * 0.22; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(e1[0], e1[1]); ctx.moveTo(s2[0], s2[1]); ctx.lineTo(e2[0], e2[1]); ctx.stroke(); ctx.restore();
  }
  [[[-0.6, 0, 0], [top[0], 0, 0]], [[0, -0.6, 0], [0, top[1], 0]], [[0, 0, -0.4], [0, 0, top[2]]]].forEach(([p, q]) => inkLine(pr(cam, p), pr(cam, q), 4.5, C.ink, a * 0.85));
  [['$x_1$', [top[0] + 0.35, 0, 0]], ['$x_2$', [0, top[1] + 0.35, 0]], ['$x_3$', [0, 0, top[2] + 0.3]]].forEach(([s, P], i) => {
    const p = pr(cam, P); put('ax' + i, s, { x: p[0], y: p[1], size: 36, color: C.ink, a, anchor: 'c', extra: LB });
  });
}
function cam12(k, total, o = {}) {
  if (window.__CAMO) o = { ...o, ...window.__CAMO };
  const u = seg(k, 0, total);
  return camera3d({ W: 1920, H: 1080, pitch: o.pitch ?? 0.3, yaw: lerp(o.yaw0 ?? -0.12, o.yaw1 ?? -0.3, u), dist: 26,
    focal: o.f ?? 3800, target: M(o.target ?? [1, 2, 1.1]), cx: o.cx ?? 1330, cy: o.cy ?? 560 });
}
function threePlanes(cam, pa, rows = E0) {
  const order = [0, 1, 2].map(i => { const poly = planePoly(rows[i].slice(0, 3), rows[i][3]); const c = poly.length ? pr(cam, poly.reduce((s, p) => s.map((v, a) => v + p[a] / poly.length), [0, 0, 0])) : [0, 0, 0]; return [i, c[2]]; }).sort((a, b) => b[1] - a[1]);
  for (const [i] of order) drawPlane(cam, rows[i], PC[i][0], pa[i]);
}
function planeLabel(cam, i, key, a, rows = E0) {
  if (a <= 0.001) return;
  const poly = planePoly(rows[i].slice(0, 3), rows[i][3]); if (!poly.length) return;
  const q = poly.map(p => pr(cam, p)), sc = [[1, -0.3], [-1, -0.3], [0.3, 1]][i];
  const best = q.reduce((b, p) => (p[0] * sc[0] + p[1] * sc[1] > b[0] * sc[0] + b[1] * sc[1] ? p : b), q[0]);
  const off = [[52, -10], [-52, -10], [20, 50]][i];
  badge(key, i, best[0] + off[0], best[1] + off[1], a);
}
function badge(key, i, x, y, a, txt = '①②③'[i], s = 44) {
  if (a <= 0.001) return;
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = PC[i][0]; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, 9); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: x - s / 2, y: y - s / 2, w: s, h: s, inset: 2, outset: 0 });
  put(key, txt, { x, y: y + 1, size: s * 0.66, weight: 900, color: C.ink, a, anchor: 'c' });
}
/** 解集那条线：t 从 t0 画到 t1 */
function solLine(cam, t0, t1, a = 1, w = 9) {
  if (a <= 0.001 || Math.abs(t1 - t0) < 1e-4) return;
  celLine(pr(cam, LP(t0)), pr(cam, LP(t1)), w, C.red, a);
}
const fx2 = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);

// ── 1.2 的三维图：和 1.1 一样画在第一卦限的“房间”里（地面 + 两面墙），平面裁在房间里
const RB = [[0, 4], [0, 4], [0, 3]];
function camR(k, total, o = {}) {
  if (window.__CAMO) o = { ...o, ...window.__CAMO };
  const u = seg(k, 0, total);
  return camera3d({ W: 1920, H: 1080, pitch: o.pitch ?? 0.6, yaw: lerp(o.yaw0 ?? -1.18, o.yaw1 ?? -1.32, u), dist: 26,
    focal: o.f ?? 4000, target: M(o.target ?? [1.4, 2, 1.1]), cx: o.cx ?? 1340, cy: o.cy ?? 560 });
}
function roomR(cam, a) {
  if (a <= 0.001) return;
  const X = RB[0][1], Y = RB[1][1], Z = RB[2][1];
  const F = [[[0, 0, 0], [X, 0, 0], [X, Y, 0], [0, Y, 0]], [[0, 0, 0], [0, Y, 0], [0, Y, Z], [0, 0, Z]], [[0, 0, 0], [X, 0, 0], [X, 0, Z], [0, 0, Z]]];
  F.forEach((poly, f) => { const q = poly.map(p => pr(cam, p)); ctx.save(); ctx.globalAlpha = a * [0.10, 0.06, 0.06][f]; ctx.fillStyle = C.mid; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore(); });
  ctx.save(); ctx.globalAlpha = a * 0.2; ctx.strokeStyle = C.mid; ctx.lineWidth = 1.3; ctx.beginPath();
  const seg3 = (p, q) => { const P = pr(cam, p), Q2 = pr(cam, q); ctx.moveTo(P[0], P[1]); ctx.lineTo(Q2[0], Q2[1]); };
  for (let i = 1; i <= 5; i++) {
    if (i <= X) { seg3([i, 0, 0], [i, Y, 0]); seg3([i, 0, 0], [i, 0, Z]); }
    if (i <= Y) { seg3([0, i, 0], [X, i, 0]); seg3([0, i, 0], [0, i, Z]); }
    if (i <= Z) { seg3([0, 0, i], [0, Y, i]); seg3([0, 0, i], [X, 0, i]); }
  }
  ctx.stroke(); ctx.restore();
  [[X + 0.9, 0, 0], [0, Y + 0.9, 0], [0, 0, Z + 0.9]].forEach(q => inkLine(pr(cam, [0, 0, 0]), pr(cam, q), 4.5, C.ink, a * 0.9));
  for (let i = 1; i <= 5; i++) for (let ax = 0; ax < 3; ax++) {
    if (i > RB[ax][1]) continue;
    const P = [0, 0, 0]; P[ax] = i; const p = pr(cam, P);
    ctx.save(); ctx.globalAlpha = a * 0.8; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, 6.283); ctx.fill(); ctx.restore();
  }
  [['$x_1$', [X + 1.3, 0, 0]], ['$x_2$', [0, Y + 1.3, 0]], ['$x_3$', [0, 0, Z + 1.2]]].forEach(([s, P], i) => { const p = pr(cam, P); put('rx' + i, s, { x: p[0], y: p[1], size: 36, color: C.ink, a, anchor: 'c', extra: LB }); });
}
/** 一个平面：裁在房间里，细边 + 端点小圆点；g < 1 时从地面往上长出来 */
function planeR(cam, row, i, a, g = 1) {
  if (a <= 0.001 || g <= 0) return;
  const box = g >= 1 ? RB : [RB[0], RB[1], [0, Math.max(1e-3, RB[2][1] * g)]];
  const poly = planePoly(row.slice(0, 3), row[3], box); if (poly.length < 3) return;
  const q = poly.map(p => pr(cam, p));
  ctx.save(); ctx.globalAlpha = a * 0.36; ctx.fillStyle = PC[i][0]; ctx.beginPath(); q.forEach((p, j) => j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = a; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
  q.forEach(p => endDot(p, PC[i][0], a, 5, PC[i][1]));
}
function planesR(cam, rows, pa, gr = [1, 1, 1]) {
  const order = [0, 1, 2].map(i => { const poly = planePoly(rows[i].slice(0, 3), rows[i][3], RB); const c = poly.length ? pr(cam, poly.reduce((s, p) => s.map((v, a) => v + p[a] / poly.length), [0, 0, 0])) : [0, 0, 0]; return [i, c[2]]; }).sort((a, b) => b[1] - a[1]);
  for (const [i] of order) planeR(cam, rows[i], i, pa[i], gr[i]);
}
function endDot(p, fill, a, r = 6, bd = C.ink) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = fill; ctx.strokeStyle = bd; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); }
/** 平面的小牌子：放在平面边上某个角外面 */
function planeLabelR(cam, i, key, a, rows = E0, off = [[40, 44], [-56, -10], [40, 44]]) {
  if (a <= 0.001) return;
  const poly = planePoly(rows[i].slice(0, 3), rows[i][3], RB); if (!poly.length) return;
  const q = poly.map(p => pr(cam, p)), sc = [[1, -0.4], [-1, -0.4], [0.4, 1]][i];
  const best = q.reduce((b, p) => (p[0] * sc[0] + p[1] * sc[1] > b[0] * sc[0] + b[1] * sc[1] ? p : b), q[0]);
  badge(key, i, best[0] + off[i][0], best[1] + off[i][1], a);
}
/** 平面和坐标轴的交点数字：白色小牌子（离得远就加虚线引线） */
function interceptsR(cam, row, i, a, key, offs) {
  [0, 1, 2].forEach(ax => {
    const kk = key + ax; if (!row[ax] || a <= 0.001) { hide(kk); return; }
    const t = row[3] / row[ax]; if (t <= 0 || t > RB[ax][1] + 0.01) { hide(kk); return; }
    const P = [0, 0, 0]; P[ax] = t; const p = pr(cam, P), off = offs[ax];
    const lab = Number.isInteger(t) ? String(t) : t.toFixed(1);
    const lx = p[0] + off[0], ly = p[1] + off[1];
    if (Math.hypot(off[0], off[1]) > 60) { ctx.save(); ctx.globalAlpha = a * 0.8; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(lx, ly); ctx.stroke(); ctx.restore(); }
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PC[i][1]; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(lx - 30, ly - 21, 60, 42, 10); ctx.fill(); ctx.stroke(); ctx.restore();
    put(kk, '$' + lab + '$', { x: lx, y: ly, size: 32, color: PC[i][1], a, anchor: 'c', extra: LB });
  });
}
/** 两个平面的交线（裁在房间里）：从中间往两头画，两端小圆点 */
function lineOf(r1, r2) {
  const n1 = r1.slice(0, 3), n2 = r2.slice(0, 3), d1 = r1[3], d2 = r2[3];
  const d = [n1[1] * n2[2] - n1[2] * n2[1], n1[2] * n2[0] - n1[0] * n2[2], n1[0] * n2[1] - n1[1] * n2[0]];
  const dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; if (dd < 1e-9) return null;
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], a11 = dot(n1, n1), a22 = dot(n2, n2), a12 = dot(n1, n2), det = a11 * a22 - a12 * a12;
  const c1 = (d1 * a22 - d2 * a12) / det, c2 = (d2 * a11 - d1 * a12) / det;
  const p0 = [0, 1, 2].map(ax => c1 * n1[ax] + c2 * n2[ax]);
  let lo = -1e9, hi = 1e9;
  for (let ax = 0; ax < 3; ax++) {
    if (Math.abs(d[ax]) < 1e-9) { if (p0[ax] < RB[ax][0] - 1e-6 || p0[ax] > RB[ax][1] + 1e-6) return null; continue; }
    const t0 = (RB[ax][0] - p0[ax]) / d[ax], t1 = (RB[ax][1] - p0[ax]) / d[ax]; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
  }
  if (lo >= hi) return null;
  const P = t => p0.map((v, ax) => v + d[ax] * t);
  return [P(lo), P(hi)];
}
function pairR(cam, r1, r2, prog, a, col = C.ink, w = 4.5) {
  if (a <= 0.001 || prog <= 0) return;
  const L = lineOf(r1, r2); if (!L) return;
  const m = L[0].map((v, ax) => (v + L[1][ax]) / 2), A0 = L[0].map((v, ax) => lerp(m[ax], v, prog)), A1 = L[1].map((v, ax) => lerp(m[ax], v, prog));
  const p0 = pr(cam, A0), p1 = pr(cam, A1);
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke(); ctx.restore();
  endDot(p0, '#FFFFFF', a); endDot(p1, '#FFFFFF', a);
}
/** 解集那条线（红）：x₃ 从 t0 到 t1；房间外面的部分画虚线 */
function solR(cam, t0, t1, a = 1, w = 6) {
  if (a <= 0.001 || Math.abs(t1 - t0) < 1e-4) return;
  const lo = Math.min(t0, t1), hi = Math.max(t0, t1), cl = [Math.max(lo, 0), Math.min(hi, 2)];
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.red; ctx.lineCap = 'round';
  if (cl[1] > cl[0]) { const p = pr(cam, LP(cl[0])), q = pr(cam, LP(cl[1])); ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
  ctx.lineWidth = w - 1.5; ctx.setLineDash([12, 10]);
  if (lo < 0) { const p = pr(cam, LP(lo)), q = pr(cam, LP(Math.min(0, hi))); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
  if (hi > 2) { const p = pr(cam, LP(Math.max(2, lo))), q = pr(cam, LP(hi)); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
  ctx.restore();
}

// ════════════════════════════════════════════════════════════════
// 镜头
/** Hook：三个平面一个一个长出来，交成一整条线；演示往右移，左边出问题 */
function hook(t, k) {
  // 2026-12-19 Ethan：开头整段放在副歌之前（原曲第 32 拍出标题）。第 1 小节：第 1/2/3 拍依次展开三个平面，第 4 拍画出交线；
  // 之后一直慢慢转；第 4 小节（原曲第 12 拍）开始出字。时间都按原曲拍号写（本镜头从第 −1 拍开始），不经过 beatmap。
  bgManga();
  const SB = n => (n + 1) * B;
  const mv = ease.inOutCubic(seg(k, SB(8), SB(11.5)));
  const rot = ease.inOutSine(seg(k, SB(4), SB(33)));
  const yaw = lerp(-1.45, -0.2, rot);   // 转 72°（起点让平面①不是侧对镜头）：再往后转会从墙背面看，平面挤成一团（试过 180°）
  const cam = camR(k, 1, { yaw0: yaw, yaw1: yaw, f: 3300, cx: lerp(960, 1320, mv), cy: 540 });
  roomR(cam, ease.outCubic(seg(k, 0, SB(0))));
  const g = [0, 1, 2].map(i => ease.outCubic(seg(k, SB(i), SB(i) + 0.8 * B)));
  planesR(cam, E0, g.map(v => v > 0 ? 1 : 0), g);
  [0, 1, 2].forEach(i => { if (g[i] <= 0) return; planeLabelR(cam, i, 'hk-p' + i, g[i] >= 1 ? 1 : 0); cue('hkpl' + i, 'whoosh', k < SB(i) + 0.3); });
  const la = ease.outCubic(seg(k, SB(3), SB(3) + 0.9 * B));
  solR(cam, 1 - la, 1 + la, la > 0 ? 1 : 0);
  cue('hk-line', 'ding', la > 0 && k < SB(3) + 0.3);
  const a1 = ease.outCubic(seg(k, SB(12), SB(12) + 0.9 * B)), a2 = ease.outCubic(seg(k, SB(14), SB(14) + 0.9 * B));
  const bar = ease.inOutCubic(seg(k, SB(12), SB(12) + 1.5 * B));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  cue('hk-q1', 'pop', a1 > 0 && k < SB(12) + 0.3); cue('hk-q2', 'pop', a2 > 0 && k < SB(14) + 0.3);
  put('hk-q1', '三个平面，交成一整条线', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `解到底有<span class="hk-key" style="color:${C.orangeD}">几个</span>？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, SB(16), SB(16) + B));
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[SB(0), '三个方程，就是空间里的三个平面'], [SB(8), '它们不交在一个点，而是交成一整条线'], [SB(17), '线上每个点都是解。解到底有几个？'], [SB(26), '不画图，怎么看出来？']], true);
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
  const zh = '1.2 消元法与行阶梯形', en = 'Elimination & Echelon Forms';
  // 片名画在 canvas 上，用 ctx.scale 做亚像素平滑缩放（DOM 文字逐帧缩放 + 改字间距会抖）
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
  say(k, [[0, '1.2，消元法与行阶梯形']]);
  frame(TRANS.f);
}

// ── 方程 + 矩阵（同一个大画面）
const cellHL = (i, j, col, kk, a = 0.4, ys = RY) => hl(MG.x[j] - 40, ys[i] - 34, MG.x[j] + 40, ys[i] + 34, col, kk, a);
function ring(x, y, r, colr, a = 1, w = 5) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke(); ctx.restore(); }
const pivRing = (i, j, a, ys = RY, colr = C.red) => ring(MG.x[j], ys[i], 38, colr, a);
/** 行变换镜头的相位：intro / 第 j 步 / 收尾 */
function phase(k, s) {
  const I = s.introB * B; if (k < I) return { intro: true };
  let kk = k - I, j = 0, acc = 0;
  for (; j < s.stepBs.length && kk >= (acc + s.stepBs[j]) * B; j++) acc += s.stepBs[j];
  if (j >= s.stepBs.length) return { tail: true, kk: k - I - acc * B, I };
  return { j, kk: kk - acc * B, I };
}
function stepDraw(pre, kk, op, st, fast) {
  if (op.t === 'scale') return scaleAnim(pre, kk, st, op, RY, fast);
  return rowOp(pre, kk, st, op, RY, fast);
}
function drawMat(cur, op, kk, fast, ys = RY, n = cur.length) {
  cur.slice(0, n).forEach((r, i) => r.forEach((v, jj) => {
    const tt = op ? tapOf(op, jj, fast) * B : 0, changed = op && op.t !== 'swap' && i === (op.t === 'scale' ? op.r : op.tgt) && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v), y: ys[i], size: 50, color: changed ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [MXX(jj, v), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys[n - 1] + 52, 1, MG.bar);
  cur.slice(0, n).forEach((r, i) => eqLine('eq' + i, r, ys[i], { ex: isZ(r) ? 1 : 0 }));
}
const stepSubs = (s, SUBS) => SUBS.flatMap((L, jj) => { const a0 = s.stepBs.slice(0, jj).reduce((x, y) => x + y, 0); return L.map(([b, txt]) => [s.introB * B + (a0 + b) * B, txt]); });

/** 1.2.3（高斯消元）：列出来就开始消 */
function elim(t, k, s) {
  bgManga(); BIG();
  head('el', '— 1.2.3', '', 1);
  const P = phase(k, s);
  if (P.intro) {
    const ex = ease.inOutCubic(seg(k, Q(1.5), Q(1.5) + 1.2)) * (1 - ease.inOutCubic(seg(k, Q(10), Q(10) + 1)));
    E0.forEach((r, i) => eqLine('eq' + i, r, RY[i], { ex }));
    cue('el-ex', 'pop', ex > 0.05 && k < Q(1.5) + 0.4);
    const FL = 8;
    E0.forEach((r, i) => r.forEach((v, j) => {
      const tk = `mx${i}_${j}`; put(tk, '$' + hc('m', fmt(v)) + '$', { x: MXX(j, v), y: RY[i], size: 50, color: C.ink, anchor: 'c', a: k >= Q(FL) - 3.6 ? 1 : 0 });
      const src = j < 3 ? ctr(r[j] === 0 ? `eq${i}c${j}` : coefKey('eq' + i, r, j)) : ctr(`eq${i}k`);
      const fi = r.slice(0, 3).findIndex(w => w !== 0);
      land(k, tk, 'm', src, fmt(v), FL, { fromTex: j < 3 && v < 0 && j !== fi ? String(-v) : fmt(v), d: 3.6, size: 50, from: r[j] === 0 || Math.abs(r[j]) === 1 && j < 3 ? C.ink2 : C.ink, silent: !(i === 0 && j === 0), arc: 50 });
    }));
    cue('elfly', 'whoosh', k >= Q(FL) - 3.6 && k < Q(FL) - 3.3);
    brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, A(k, FL + 0.3, 0.3), MG.bar, RV(k, FL + 0.3, 0.4));
    const h1 = RV(k, 9.5, 0.6);
    cellHL(0, 0, C.cyan, h1, 0.35); cellHL(2, 0, C.gold, h1, 0.45); cellHL(1, 0, C.green, RV(k, 11.5, 0.6), 0.3);
    say(k, [[0, '三个方程，三个未知数'], [1.5, '先补上省略的 1 和 0'], [FL - 3.6, '数字一起搬进增广矩阵'],
      [9.5, '第一列：只让第一行留着 x₁，下面都消成 0'], [11.5, '第二行本来就是 0，省一步']]);
    frame(); return;
  }
  const j = P.tail ? OPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = OPS[j], fast = s.stepBs[j] <= 8;
  const cur = stepDraw('op' + j + '-', kk, op, STATES[j], fast);
  drawMat(cur, op, kk, fast);
  say(k, stepSubs(s, [
    [[0, '第三行减去两倍的第一行'], [4, '第一行每个数乘 −2'], [8, '一拍敲一个'], [12, '第一列下面全是 0 了']],
    [[0, '第二列：第三行加上三倍的第二行']],
  ]), true);
  frame();
}

/** 1.2.1 行阶梯形 → 1.2.2 主元 → 1.2.3 高斯消元的名字（和上一幕连着） */
function stair(t, k) {
  bgManga(); BIG();
  const kp = k < Q(10.5) ? '1' : '2';
  head('st', '— 1.2.' + kp, '', 1);
  drawMat(ECH, null, 0, true);
  // 台阶线
  const sp = RV(k, 0.5, 1.2), sa = sp * (1 - 0.7 * seg(k, Q(10.5), Q(10.5) + 0.5));
  if (sa > 0) {
    const xa = MG.x[0] - 52, xb = MG.x[1] - 52, xe = MG.bar - 14, ya = RY[0] - 46, y1 = RY[0] + 50, y2 = RY[1] + 50;
    const pts = [[xa, ya], [xa, y1], [xb, y1], [xb, y2], [xe, y2]], L = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])), T = L.reduce((a, b) => a + b);
    let d = T * sp;
    ctx.save(); ctx.globalAlpha = sa; ctx.strokeStyle = C.gold; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(...pts[0]);
    for (let i = 0; i < L.length && d > 0; i++) { const u = Math.min(1, d / L[i]); ctx.lineTo(lerp(pts[i][0], pts[i + 1][0], u), lerp(pts[i][1], pts[i + 1][1], u)); d -= L[i]; }
    ctx.stroke(); ctx.restore();
  }
  const o1 = OUT(k, 10.3, 0.5);
  term('st-ech', '行阶梯形', 'row echelon form', 1040, 800, A(k, 2.5) * o1);
  const z = RV(k, 5, 0.6) * o1;
  hl(130, RY[2] - 36, 820, RY[2] + 36, C.gold, z, 0.4); hl(MG.l + 8, RY[2] - 36, MG.r - 8, RY[2] + 36, C.gold, z, 0.4);
  put('st-r1', '全是 0 的行，在最下面', { x: 140, y: 780, size: 38, weight: 900, color: C.goldD, a: A(k, 5) * o1 });
  const f2 = RV(k, 7.5, 0.6) * o1;
  cellHL(0, 0, C.cyan, f2, 0.4); cellHL(1, 1, C.cyan, f2, 0.4);
  if (f2 > 0) arrow([MG.x[0] + 30, RY[0] + 26], [lerp(MG.x[0] + 30, MG.x[1] - 34, f2), lerp(RY[0] + 26, RY[1] - 22, f2)], C.cyan, 5, o1);
  put('st-r2', '每行第一个非零数，比上一行的更靠右', { x: 140, y: 850, size: 38, weight: 900, color: C.cyanD, a: A(k, 7.5) * o1 });
  // 主元、主元列
  const pa = A(k, 10.5);
  pivRing(0, 0, pa); pivRing(1, 1, pa);
  cue('st-piv', 'ding', k >= Q(10.5) && k < Q(10.5) + 0.3);
  term('st-p', '主元', 'pivot', 140, 800, pa);
  const ca = RV(k, 13, 0.8);
  [0, 1].forEach(j => hl(MG.x[j] - 42, RY[0] - 46, MG.x[j] + 42, RY[2] + 46, C.cyan, ca, 0.3));
  term('st-pc', '主元列', 'pivot column', 1040, 800, A(k, 13));
  say(k, [[0, '消完长这样：像一级一级的台阶'], [2.5, '这叫行阶梯形'], [5, '规矩一：全是 0 的行，沉到最下面'], [7.5, '规矩二：每行第一个非零数，都比上一行的更靠右'],
    [10.5, '每行第一个非零数，叫主元'], [13, '主元所在的列，叫主元列，这里是第一列和第二列']]);
  frame();
}

/** 1.2.3 高斯消元：框每轮往右下缩一格；主元位置是 0 就换行；整列是 0 就跳过 */
const E0S = [E0[1], E0[0], E0[2]];   // 换个顺序写：第一行开头是 0
function gauss(t, k) {
  bgManga(); BIG();
  head('ga', '— 1.2.3', '', 1);
  // 0–14：在消完的矩阵上回放三轮
  const SW = 14.5, oa = OUT(k, SW, 0.4);
  brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, 1, MG.bar);
  if (oa > 0.001) {
    ECH.forEach((r, i) => { r.forEach((v, j) => put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v), y: RY[i], size: 50, color: C.ink, anchor: 'c', a: oa })); eqLine('eq' + i, r, RY[i], { a: oa, ex: isZ(r) ? 1 : 0 }); });
    pivRing(0, 0, oa); pivRing(1, 1, oa);
    [0, 1].forEach(j => hl(MG.x[j] - 42, RY[0] - 46, MG.x[j] + 42, RY[2] + 46, C.cyan, OUT(k, 0.5, 0.4), 0.3));
    const R = [[0, 1.5], [1, 5], [2, 8.5]], gi = k < Q(5) ? 0 : k < Q(8.5) ? 1 : 2;
    const m = gi ? ease.inOutCubic(seg(k, Q(R[gi][1]), Q(R[gi][1]) + 0.7)) : 1, cc = lerp(Math.max(0, gi - 1), gi, m), ga = A(k, 1.5) * oa;
    if (ga > 0) {
      const x0 = MG.x[0] - 50 + cc * (MG.x[1] - MG.x[0]), y0 = RY[0] - 44 + cc * (RY[1] - RY[0]);
      ctx.save(); ctx.globalAlpha = ga; ctx.strokeStyle = C.orangeD; ctx.lineWidth = 5; ctx.setLineDash([16, 10]); ctx.strokeRect(x0, y0, MG.x[2] + 50 - x0, RY[2] + 44 - y0); ctx.restore();
      if (gi > 0 && m < 1) cue('ga-g' + gi, 'whoosh');
    }
    // 每轮：框里左上角是主元，下面那几格被消成 0
    const r1 = RV(k, 2.5, 0.5) * OUT(k, 5, 0.4); cellHL(1, 0, C.gold, r1, 0.45); cellHL(2, 0, C.gold, r1, 0.45);
    const r2 = RV(k, 6, 0.5) * OUT(k, 8.5, 0.4); cellHL(2, 1, C.gold, r2, 0.45);
    const r3 = RV(k, 9.5, 0.5) * oa; cellHL(2, 2, C.red, r3, 0.35);
    term('ga-g', '高斯消元', 'Gaussian elimination', 1040, 800, A(k, 11.5) * oa);
  }
  if (k >= Q(SW)) {
    // 换个顺序写方程组：第一行开头是 0 → 先交换
    const sa = ease.inOutCubic(seg(k, Q(SW + 3), Q(SW + 3) + 1.4));
    const ys = [lerp(RY[0], RY[1], sa), lerp(RY[1], RY[0], sa), RY[2]];
    const fi = A(k, SW, 0.5), sx = Math.sin(Math.PI * sa) * 70;
    E0S.forEach((r, i) => {
      const dx = i === 0 ? sx : i === 1 ? -sx : 0;
      r.forEach((v, j) => put(`gs${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v) + dx, y: ys[i], size: 50, color: C.ink, anchor: 'c', a: fi }));
      eqLine('gq' + i, r, ys[i], { a: fi, dx });
    });
    cellHL(0, 0, C.red, RV(k, SW + 1, 0.5) * (1 - sa), 0.35);
    cue('ga-sw', 'whoosh', sa > 0 && k < Q(SW + 3) + 0.3);
    if (sa >= 1) pivRing(0, 0, A(k, SW + 5.5));
  }
  say(k, [[0, '刚才的消法，其实就是一轮一轮来'], [1.5, '第一轮：框住整个矩阵，左上角是主元'], [2.5, '用它把下面这一列消成 0'],
    [5, '框往右下缩一格，第二轮：主元把下面消成 0'], [8.5, '再缩一格，只剩右下角'], [9.5, '这一列在框里全是 0：没有主元，跳过'],
    [11.5, '这套做法叫高斯消元。框越来越小，所以一定能做完'],
    [SW, '要是方程换个顺序写，左上角是 0 呢？'], [SW + 3, '0 当不了主元：从下面找一行换上来'], [SW + 5.5, '换完照常消']]);
  frame();
}

/** 1.2.3 往上消：主元变成 1，主元上面也消成 0 */
function jordan(t, k, s) {
  bgManga(); BIG();
  const P = phase(k, s);
  head('jo', P.intro && k >= Q(11.5) - 0.3 ? '— 1.2.2' : '— 1.2.3', '', 1);
  if (P.intro) {
    const SC = 3, kk = k - Q(SC), op = { t: 'scale', r: 1, num: 2, den: 1 };
    const cur = kk >= 0 ? scaleAnim('jo-sc', kk, ECH, op, RY, true) : ECH;
    drawMat(cur, kk >= 0 ? op : null, kk, true);
    const pa = A(k, 0.5);
    pivRing(0, 0, pa); pivRing(1, 1, pa);
    term('jo-pp', '主元位置', 'pivot position', 1040, 800, A(k, 11.5));
    say(k, [[0, '高斯消元做到这里，已经能解了'], [SC, '不过第二行乘 2 会怎样？'], [SC + 4, '还是阶梯形。所以阶梯形不止一种'],
      [11.5, '主元从 1 变成了 2，但位置没变：这叫主元位置'], [15.5, '想要一个标准答案：继续往上消']]);
    frame(); return;
  }
  const j = P.tail ? JOPS.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = JOPS[j], fast = s.stepBs[j] <= 8;
  const cur = stepDraw('jo' + j + '-', kk, op, JSTATES[j], fast);
  drawMat(cur, op, kk, fast);
  say(k, stepSubs(s, [[[0, '先把主元变成 1：第二行乘二分之一']], [[0, '第一行减去第二行，主元上面也成了 0']]]), true);
  frame();
}

/** 1.2.1 简化行阶梯形 + 1.2.3 高斯-若尔当消元的名字 */
function rref(t, k) {
  bgManga();
  // 收尾：矩阵、标签往两边飞走，面板淡掉，上面两个方程留下来，挪到下一幕的位置
  const MV = 14, m1 = ease.inCubic(seg(k, Q(MV), Q(MV) + 1.1)), m2 = ease.inOutCubic(seg(k, Q(MV) + 0.7, Q(MV) + 2.3));
  PANELA = 1 - m1; BIG(); PANELA = 1;
  head('rr', k < Q(8) ? '— 1.2.1' : '— 1.2.3', '', 1);
  const DX = 1300 * m1;
  RREF.forEach((r, i) => r.forEach((v, j) => put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v) + DX, y: RY[i], size: 50, color: C.ink, anchor: 'c' })));
  brackets(MG.l + DX, MG.r + DX, RY[0] - 52, RY[2] + 52, 1, MG.bar + DX);
  [0, 1].forEach(i => eqLine('eq' + i, RREF[i], lerp(RY[i], FY[i], m2)));
  eqLine('eq2', RREF[2], RY[2], { ex: 1, dx: -DX });
  const pa = A(k, 0.5);
  [0, 1].forEach(i => ring(MG.x[i] + DX, RY[i], 38, C.red, pa));
  cue('rr-piv', 'ding', k >= Q(0.5) && k < Q(0.5) + 0.3);
  const ca = RV(k, 2.5, 0.8) * OUT(k, 8, 0.4);
  [[1, 0], [2, 0], [0, 1], [2, 1]].forEach(([i, j]) => cellHL(i, j, C.gold, ca, 0.45));
  term('rr-n', '简化行阶梯形', 'reduced row echelon form', 1040 + DX, 800, A(k, 5));
  term('rr-gj', '高斯-若尔当消元', 'Gauss–Jordan elimination', 140 - DX, 800, A(k, 8));
  const ea = RV(k, 11, 0.6) * OUT(k, MV - 0.3, 0.4);
  [0, 1].forEach(i => { const b = boxOf(`eq${i}v${i}`); if (b) hl(b.x0 - 10, RY[i] - 32, b.x1 + 10, RY[i] + 32, C.cyan, ea, 0.4); });
  if (m1 > 0 && m1 < 1) cue('rr-out', 'whoosh');
  say(k, [[0.5, '现在每个主元都是 1'], [2.5, '主元所在的列，其他数全是 0'], [5, '这叫简化行阶梯形'],
    [8, '往下消、往上消、主元变 1：这一整套叫高斯-若尔当消元'], [11, '每个方程只剩一个主元的未知数，直接就能读']]);
  frame();
}

/** 1.2.4 基本变量与自由变量：移项写出 x₁、x₂，x₃ 一路变，解一路画出那条线 */
const FY = [300, 400];
function free(t, k) {
  bgManga();
  head('fr', '— 1.2.4', '', 1);
  const cam = camR(k, 30, { cx: 1380, cy: 560 });
  const ra = ease.outCubic(seg(k, 0, 1.2));
  roomR(cam, ra);
  planesR(cam, E0, [0.75 * ra, 0.75 * ra, 0.75 * ra]);
  pairR(cam, E0[0], E0[1], 1, ra);
  [0, 1].forEach(i => eqLine('eq' + i, RREF[i], FY[i]));
  const ba = RV(k, 1, 0.6) * OUT(k, 6, 0.4), fa = RV(k, 3.5, 0.6) * OUT(k, 6, 0.4);
  [0, 1].forEach(i => { const v = boxOf(`eq${i}v${i}`); if (v) hl(v.x0 - 10, FY[i] - 32, v.x1 + 10, FY[i] + 32, C.cyan, ba, 0.4); });
  [0, 1].forEach(i => { const v = boxOf(`eq${i}v2`); if (v) hl(v.x0 - 10, FY[i] - 32, v.x1 + 10, FY[i] + 32, C.gold, fa, 0.5); });
  term('fr-b', '基本变量', 'basic variable', 140, 850, A(k, 1));
  term('fr-f', '自由变量', 'free variable', 470, 850, A(k, 3.5));
  // 移项变号：整条方程先往下滑一份，再把“+ x₃”跳过等号，落在右边变成“− x₃”（两行先后来）
  const VY = [540, 630, 720], TT = [6, 9.5], VX = 207, EQX = 300, KX = 378, SX = 425, X3X = 455;
  [0, 1].forEach(i => {
    const T = Q(TT[i]); if (k < T) { ['v', 's', 'x', 'q', 'k'].forEach(c => hide(`tp${i}${c}`)); return; }
    const u = ease.inOutCubic(seg(k, T, T + 1.3)), w = ease.inOutCubic(seg(k, T + 1.6, T + 3.4));
    const y = lerp(FY[i], VY[i], u), arc = -78 * Math.sin(Math.PI * w);
    put(`tp${i}v`, `$x_${i + 1}$`, { x: lerp(VXl[i], VX, w), y, size: 50, color: C.ink, anchor: 'l' });
    put(`tp${i}q`, '$=$', { x: lerp(EQc, EQX, w), y, size: 50, color: C.ink, anchor: 'c' });
    put(`tp${i}k`, '$' + RREF[i][3] + '$', { x: lerp(KXr, KX, w), y, size: 50, color: C.ink, anchor: 'r' });
    const flip = w >= 0.5, pk = 1 + 0.35 * tri(seg(w, 0.4, 0.6));
    const sx = lerp(SXc[1], SX, w), sy = y + arc;
    put(`tp${i}s`, flip ? '$-$' : '$+$', { x: sx, y: sy, size: 50, color: w > 0 && w < 1 ? C.orangeD : C.ink, anchor: 'c', k: pk, o: [sx, sy] });
    put(`tp${i}x`, '$x_3$', { x: lerp(VXl[2], X3X, w), y: y + arc, size: 50, color: C.ink, anchor: 'l' });
    cue(`tp${i}a`, 'whoosh', k >= T && k < T + 0.3); cue(`tp${i}b`, 'tick', k >= T + 3.4 && k < T + 3.7);
  });
  const x3a = POP(k, 13);
  if (x3a) { put('tp2v', '$x_3$', { x: VX, y: VY[2], size: 50, color: C.ink, anchor: 'l', a: Math.min(1, x3a) }); put('tp2q', '$=$', { x: EQX, y: VY[2], size: 50, color: C.ink, anchor: 'c', a: Math.min(1, x3a) }); put('tp2x', '$x_3$', { x: KX - 26, y: VY[2], size: 50, color: C.goldD, anchor: 'l', a: Math.min(1, x3a) }); }
  cue('tp2', 'pop', k >= Q(13) && k < Q(13) + 0.3);
  // x₃ 一路变，点沿着交线走，走过的地方画成红线
  const S0 = Q(17), u1 = ease.inOutSine(seg(k, S0, S0 + 3 * B)), u2 = ease.inOutSine(seg(k, Q(21), Q(21) + 3 * B));
  const x3 = k < S0 ? 0 : u2 > 0 ? lerp(2, 2.8, u2) : lerp(0, 2, u1);
  const pa = A(k, 15.5);
  if (pa > 0) {
    solR(cam, 0, Math.min(x3, 2), 1);
    if (u2 > 0) solR(cam, -0.8 * u2, 0, 1), solR(cam, 2, x3, 1);
    const P = pr(cam, LP(x3));
    dotAt(P, C.red, 11, pa);
    put('fr-pt', `$(${fx2(2 - x3)},\\,${fx2(3 - x3)},\\,${fx2(x3)})$`, { x: P[0] > 1450 ? P[0] - 30 : P[0] + 30, y: P[1] - 46, size: 34, color: C.redD, a: pa, extra: LB, anchor: P[0] > 1450 ? 'r' : 'l' });
    put('fr-x3', `$x_3 = ${fx2(x3)}$`, { x: 560, y: VY[2], size: 44, color: C.goldD, a: pa });
    cue('fr-sw', 'whoosh', k >= S0 && k < S0 + 0.3);
  }
  say(k, [[0, '消完只剩两个方程'], [1, '有主元的 x₁、x₂，叫基本变量'], [3.5, '没有主元的 x₃，叫自由变量'],
    [6, '把 x₃ 移到等号右边：加号变减号'], [9.5, '第二个方程也一样'], [13, 'x₃ 自己没人管，就写 x₃ = x₃：想取几就取几'],
    [15.5, '先让 x₃ = 0：x₁ = 2，x₂ = 3，点在地面上'], [17, 'x₃ 一变，x₁、x₂ 跟着变，点就沿着三个平面的交线走'],
    [21, '穿出房间也还在延伸：x₃ 取几都行，无穷多个解']]);
  frame();
}

/** 1.2.1 简化行阶梯形只有一个（证明：每个数都被解集定死） */
const amatS = (rows, pre) => `\\left[\\begin{array}{rrr|r} ${rows.map((r, i) => r.map((v, j) => hc(`${pre}${i}${j}`, String(v))).join(' & ')).join(' \\\\ ')} \\end{array}\\right]`;
function uniq(t, k) {
  bgManga();
  head('un', '— 1.2.1', '', 1);
  const cam = cam12(k, 34, { yaw0: -0.3, yaw1: -0.4 });
  axes11(cam, 1);
  threePlanes(cam, [0.4, 0.4, 0.4]);
  solLine(cam, TL[0], TL[1], 1);
  const P0 = pr(cam, LP(0)), P1 = pr(cam, LP(1));
  const pa0 = A(k, 15), pa1 = A(k, 23);
  dotAt(P0, C.red, 12, pa0); dotAt(P1, C.red, 12, pa1);
  put('un-p0', `$(${hc('u0', '2')},\\,${hc('u1', '3')},\\,${hc('u2', '0')})$`, { x: P0[0] + 30, y: P0[1] + 40, size: 38, color: C.redD, a: pa0, extra: LB });
  put('un-p1', `$(${hc('w0', '1')},\\,${hc('w1', '2')},\\,${hc('w2', '1')})$`, { x: P1[0] + 30, y: P1[1] - 44, size: 38, color: C.redD, a: pa1, extra: LB });
  // 左上：解集（竖写）
  const VY = [290, 360, 430];
  ['x_1 = 2 - x_3', 'x_2 = 3 - x_3', 'x_3 = x_3'].forEach((s, i) => put('uv' + i, `$${s}$`, { x: 140, y: VY[i], size: 40, color: C.ink }));
  const g5 = RV(k, 5, 0.5) * OUT(k, 11.5, 0.4);
  { const b = boxOf('uv2'); if (b) hl(b.x0 - 8, VY[2] - 28, b.x1 + 8, VY[2] + 28, C.gold, g5, 0.45); }
  if (k >= Q(8.5)) { const u = RV(k, 8.5, 0.8) * OUT(k, 11.5, 0.4); arrow([370, VY[2] - 8], [370, lerp(VY[2] - 8, VY[1] + 18, u)], C.gold, 5, u); arrow([400, VY[1] - 8], [400, lerp(VY[1] - 8, VY[0] + 18, u)], C.gold, 5, u * ease.outCubic(seg(k, Q(8.5) + 0.6, Q(8.5) + 1.2))); }
  // 简化行阶梯形的样子：主元在第 1、2 列，剩下 4 个数待定
  const FP = 20.5, FB = 29, fillP = k >= Q(FP) - 1.8, fill = k >= Q(FB) - 1.8, ta = A(k, 11.5);
  const TPL = [[1, 0, fill ? 1 : 'a', fillP ? 2 : 'p'], [0, 1, fill ? 1 : 'b', fillP ? 3 : 'q']];
  put('un-t', '$' + amatS(TPL, 'm') + '$', { x: 140, y: 570, size: 44, color: C.ink, a: ta });
  ['m00', 'm11'].forEach(c => { const q = slots('un-t', c)[0]; if (q) ring(q.x, q.y, 30, C.red, ta); });
  put('un-te', '$x_1 + a\\,x_3 = p \\qquad x_2 + b\\,x_3 = q$', { x: 470, y: 570, size: 36, color: C.ink2, a: A(k, 11.5) * OUT(k, FB - 2, 0.4) });
  // x₃ = 0：x₁ = p，x₂ = q；解集里那个点是 (2, 3, 0)
  const l1a = A(k, 15) * OUT(k, 32, 0.4);
  put('un-l1', `$x_3 = 0:\\quad p = ${hc('p', '2')},\\; q = ${hc('q', '3')}$`, { x: 140, y: 720, size: 40, color: C.ink, a: l1a });
  land(k, 'un-l1', 'p', slots('un-p0', 'u0').map(q => [q.x, q.y]), '2', 18, { size: 38, d: 1.8, from: C.redD, arc: 80 });
  land(k, 'un-l1', 'q', slots('un-p0', 'u1').map(q => [q.x, q.y]), '3', 18, { size: 38, d: 1.8, from: C.redD, arc: 80, silent: true });
  const l2a = k >= Q(25.5) - 2 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(25.5) - 1.6, Q(25.5) - 0.3))) * OUT(k, 32, 0.4) : 0;
  put('un-l2', `$x_3 = 1:\\quad ${hc('i', '1')} + a = ${hc('j', '2')},\\;\\; ${hc('k', '2')} + b = ${hc('l', '3')}\\;\\Rightarrow\\; a = ${hc('a', '1')},\\; b = ${hc('b', '1')}$`, { x: 140, y: 810, size: 40, color: C.ink, a: l2a });
  land(k, 'un-l2', 'i', slots('un-p1', 'w0').map(q => [q.x, q.y]), '1', 25.5, { size: 38, d: 1.8, from: C.redD, arc: 80 });
  land(k, 'un-l2', 'k', slots('un-p1', 'w1').map(q => [q.x, q.y]), '2', 25.5, { size: 38, d: 1.8, from: C.redD, arc: 80, silent: true });
  land(k, 'un-l2', 'j', slots('un-l1', 'p').map(q => [q.x, q.y]), '2', 25.5, { size: 40, d: 1.8, silent: true });
  land(k, 'un-l2', 'l', slots('un-l1', 'q').map(q => [q.x, q.y]), '3', 25.5, { size: 40, d: 1.8, silent: true });
  slots('un-l2', 'a').concat(slots('un-l2', 'b')).forEach(q => { q.el.style.visibility = k >= Q(27) ? 'visible' : 'hidden'; });
  cue('un-ab', 'tick', k >= Q(27) && k < Q(27) + 0.3);
  // 四个数飞回去
  if (fillP) {
    land(k, 'un-t', 'm03', slots('un-l1', 'p').map(q => [q.x, q.y]), '2', FP, { size: 40, d: 1.8 });
    land(k, 'un-t', 'm13', slots('un-l1', 'q').map(q => [q.x, q.y]), '3', FP, { size: 40, d: 1.8, silent: true });
  }
  if (fill) {
    land(k, 'un-t', 'm02', slots('un-l2', 'a').map(q => [q.x, q.y]), '1', FB, { size: 40, d: 1.8, silent: true });
    land(k, 'un-t', 'm12', slots('un-l2', 'b').map(q => [q.x, q.y]), '1', FB, { size: 40, d: 1.8, silent: true });
    const tb = boxOf('un-t'), ba = A(k, FB, 0.3);
    if (tb && ba > 0) { ctx.save(); ctx.globalAlpha = ba; ctx.strokeStyle = C.redD; ctx.lineWidth = 4; ctx.strokeRect(tb.x0 - 16, tb.y0 - 12, tb.x1 - tb.x0 + 32, tb.y1 - tb.y0 + 24); ctx.restore(); reg({ kind: 'rect', x: tb.x0 - 16, y: tb.y0 - 12, w: tb.x1 - tb.x0 + 32, h: tb.y1 - tb.y0 + 24, inset: 4, outset: 3 }); }
  }
  put('un-c', '只有这一个', { x: 560, y: 570, size: 40, weight: 900, color: C.redD, a: A(k, FB + 1.5) });
  say(k, [[0, '换一种顺序消，最后的简化行阶梯形会不会不一样？'], [3, '不会。先看主元在哪几列'],
    [5, '解集里 x₃ 想取几就取几，所以 x₃ 那列不可能有主元'], [8.5, 'x₃ 一定，x₂ 就定了；x₂、x₃ 一定，x₁ 也定了'],
    [11.5, '所以主元只能在第一、二列，剩下四个格子先空着，记作 a、b、p、q'], [15, '在线上挑一个点：x₃ = 0 的那个'],
    [18, '它是 (2, 3, 0)。代进去，x₃ 那项没了：p = 2，q = 3'], [FP, '填进矩阵，两个格子定了'],
    [23, '再挑一个点：x₃ = 1 的那个，(1, 2, 1)'], [25.5, '代进去：1 + a = 2，2 + b = 3'], [27, '所以 a 和 b 都是 1'],
    [FB, '四个格子全被解集定死：简化行阶梯形只有一个'],
    [32.5, '不管换什么顺序消，只要解集不变，答案就是这一个']]);
  frame();
}

/** 1.2.6 存在性与唯一性定理（改一个数，看最后一行）→ 1.2.5 解的个数 */
function count(t, k, s) {
  bgManga();
  const z = 1.25, Z = x => x * z;   // 整幕放慢
  head('ct', k < Q(Z(37)) ? '— 1.2.6' : '— 1.2.5', '', 1);
  // 2026-12-19 Ethan：一边讲一边转。整幕来回摆一趟：yaw −1.45 → −0.45 → −1.45（这个范围里房间和平面都看得清）
  const cu = seg(k, 0, (s.t1 - s.t0) / UNIT), yaw = -0.95 - 0.5 * Math.cos(2 * Math.PI * cu);
  const cam = camR(k, 1, { yaw0: yaw, yaw1: yaw, cx: 1340, cy: 590, f: 3000 });
  roomR(cam, 1);
  const D = 2.2;
  const mA = ease.inOutCubic(seg(k, Q(Z(6)), Q(Z(6)) + D)) * (1 - ease.inOutCubic(seg(k, Q(Z(17)), Q(Z(17)) + D)));
  const mB = ease.inOutCubic(seg(k, Q(Z(17)), Q(Z(17)) + D)) * (1 - ease.inOutCubic(seg(k, Q(Z(27)), Q(Z(27)) + D)));
  const r3 = E0[2].map((v, j) => v + (E3A[j] - v) * mA + (E3B[j] - v) * mB);
  const rows = [E0[0], E0[1], r3];
  planesR(cam, rows, [0.8, 0.8, 0.8]);
  [0, 1, 2].forEach(i => planeLabelR(cam, i, 'ct-p' + i, 1, rows));
  // 两两的交线：原来三条重合；改右边 → 三条平行（没有公共点）；改系数 → 三条交在一个点
  pairR(cam, rows[0], rows[1], 1, 1); pairR(cam, rows[0], rows[2], 1, 1); pairR(cam, rows[1], rows[2], 1, 1);
  const base = 1 - Math.max(mA, mB);
  solR(cam, 0, 2, Math.pow(base, 3));
  dotAt(pr(cam, [2, 3, 0]), C.red, 12, mB > 0.97 ? 1 : 0);
  const vA = mA > 0.5, vB = mB > 0.5;
  badge('ct-b3', 2, 162, 290, 1);
  put('ct-e3', `$2x_1 - x_2 + ${vB ? col(C.orangeD, '2') : ''}x_3 = ${vA ? col(C.orangeD, '2') : '1'}$`, { x: 210, y: 290, size: 42, color: C.ink });
  cue('ct-chA', 'pop', k >= Q(Z(6)) && k < Q(Z(6)) + 0.3); cue('ct-chB', 'pop', k >= Q(Z(17)) && k < Q(Z(17)) + 0.3); cue('ct-chC', 'pop', k >= Q(Z(27)) && k < Q(Z(27)) + 0.3);
  const sh = vA ? (k >= Q(Z(8.5)) ? 'A' : '0') : vB ? (k >= Q(Z(19.5)) ? 'B' : '0') : '0';
  const last = sh === 'A' ? [0, 0, 0, 1] : sh === 'B' ? [0, 0, 1, 0] : [0, 0, 0, 0];
  put('ct-m', '$' + amatS([ECH[0], ECH[1], last], 'm') + '$', { x: 140, y: 450, size: 44, color: C.ink });
  const lc = slots('ct-m', 'm20')[0], le = slots('ct-m', 'm23')[0];
  if (lc && le && sh !== '0') hl(lc.x - 26, lc.y - 26, le.x + 26, le.y + 26, sh === 'A' ? C.red : C.gold, RV(k, Z(sh === 'A' ? 8.5 : 19.5), 0.5), 0.3);
  cue('ct-last' + sh, 'tap', sh !== '0' && k < Q(Z(sh === 'A' ? 8.5 : 19.5)) + 0.3);
  ['m00', 'm11'].concat(sh === 'B' ? ['m22'] : []).forEach(c => { const q = slots('ct-m', c)[0]; if (q) ring(q.x, q.y, 28, C.red, 1, 4); });
  const rd = sh === 'A' ? '$0 = 1$' : sh === 'B' ? '$x_3 = 0$' : '$0 = 0$';
  put('ct-rd', rd, { x: 660, y: 450, size: 48, color: sh === 'A' ? C.redD : C.ink, anchor: 'c' });
  cue('ct-buzz', 'buzz', k >= Q(Z(11)) && k < Q(Z(11)) + 0.3);
  const TR = [['有一行是 0 = 非零数', '没有解', C.redD, Z(11)], ['没有这种行，没有自由变量', '只有一个解', C.cyanD, Z(22)], ['没有这种行，有自由变量', '无穷多个解', C.goldD, Z(27)]];
  TR.forEach(([l, r, c, k0], i) => { const a = A(k, k0); put('ct-tl' + i, l, { x: 140, y: 630 + i * 72, size: 40, weight: 900, color: C.ink, a }); put('ct-tr' + i, '→ ' + r, { x: 650, y: 630 + i * 72, size: 40, weight: 900, color: c, a }); });
  if (k >= Q(Z(33)) && k < Q(Z(36.5))) { const i = k < Q(Z(33)) + 2 * B ? 1 : 0; const q = slots('ct-m', `m${i}${i}`)[0], e = slots('ct-m', `m${i}3`)[0]; if (q && e) hl(q.x - 30, q.y - 26, e.x + 30, e.y + 26, C.cyan, 1, 0.3); }
  put('ct-n', `解的个数：${TM('0、1、无穷多')}`, { x: 140, y: 870, size: 40, weight: 900, color: C.ink, a: A(k, Z(37)) });
  say(k, [[0, '有没有解、有几个，看消完的最后一行'], [Z(3), '现在最后一行是 0 = 0：永远成立，不碍事'],
    [Z(6), '把第三个方程右边的 1 改成 2'], [Z(8.5), '同样两步消下来，最后一行变成 0 0 0 | 1'],
    [Z(11), '0 乘谁加起来都是 0，不可能等于 1'], [Z(13), '图上：三条交线互相平行，没有公共点'], [Z(14.5), '行变换不改解集，所以原来的方程组也没有解'],
    [Z(17), '改回来，这次把 x₃ 前面的 1 改成 2'], [Z(19.5), '最后一行变成 0 0 1 | 0：x₃ 也有了主元'],
    [Z(22), '没有自由变量：x₃ = 0，往上代，x₂、x₁ 全被定死'], [Z(25), '只有一个解：三条交线交在地面上的一个点'],
    [Z(27), '改回原样：x₃ 自由，每个 x₃ 一个解，无穷多'],
    [Z(30.5), '没有 0 = 非零数 的行，为什么一定有解？'], [Z(33), '自由变量随便取，从下往上，每行解出它的主元变量'],
    [Z(37), '所以解的个数只有三种：0 个、1 个、无穷多个'], [Z(40.5), '绝不会刚好两个']]);
  frame();
}

/** 1.2.7 欠定、超定：在主线方程组上删一个、加两个方程（屏幕上数得清有几个方程） */
const OV4 = [RREF[0], RREF[1], [0, 0, 1, 1], [1, -1, 0, 0]];
const VOPS4 = [{ t: 'add', src: 0, tgt: 3, m: -1 }, { t: 'add', src: 1, tgt: 3, m: 1 }];
const VST4 = chain(OV4, VOPS4);
const RY4 = [420, 510, 600, 690];
const cnt = (ne, rel, nu, a) => put('ov-cnt', `<span style="color:${C.orangeD}">${ne}</span> 个方程 ${rel} <span style="color:${C.cyanD}">${nu}</span> 个未知数`, { x: 140, y: 800, size: 40, weight: 900, color: C.ink, a });
function over(t, k, s) {
  bgManga(); BIG();
  head('ov', '— 1.2.7', '', 1);
  const P = phase(k, s);
  if (P.intro) {
    const AD = 13.5, mv = ease.inOutCubic(seg(k, Q(AD), Q(AD) + 1.4)), add = k >= Q(AD);
    const ys = [lerp(RY[0], RY4[0], mv), lerp(RY[1], RY4[1], mv), RY4[2], RY4[3]];
    const pa = POP(k, AD + 1.2), n = add ? 4 : 2;
    OV4.slice(0, n).forEach((r, i) => {
      const a = i < 2 ? 1 : Math.min(1, pa), cc = i >= 2 ? C.orangeD : C.ink;
      r.forEach((v, j) => put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: MXX(j, v), y: ys[i], size: 50, color: cc, anchor: 'c', a }));
      eqLine('eq' + i, r, ys[i], { a, color: cc });
    });
    // 一开始还留着 0 = 0 那一行：划掉它
    const za = add ? 0 : 1 - seg(k, Q(3.5), Q(3.5) + 0.5);
    if (za > 0.001) {
      [0, 0, 0, 0].forEach((v, j) => put(`ovz_${j}`, '$0$', { x: MXX(j, 0), y: RY[2], size: 50, color: C.ink, anchor: 'c', a: za }));
      eqLine('ovz', [0, 0, 0, 0], RY[2], { a: za, ex: 1, exColor: C.ink });
      const st = RV(k, 1.5, 0.5);
      if (st > 0) { ctx.save(); ctx.globalAlpha = za; ctx.strokeStyle = C.redD; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(120, RY[2]); ctx.lineTo(lerp(120, MG.r, st), RY[2]); ctx.stroke(); ctx.restore(); }
      cue('ov-strike', 'whoosh', st > 0 && k < Q(1.5) + 0.3);
    }
    cue('ov-add', 'pop', k >= Q(AD + 1.2) && k < Q(AD + 1.2) + 0.3);
    const yb = add ? lerp(RY[1], RY4[3], ease.inOutCubic(seg(k, Q(AD) + 0.4, Q(AD) + 1.6))) : RY[1] + 100 * (1 - seg(k, Q(3.5), Q(3.5) + 0.6));
    brackets(MG.l, MG.r, ys[0] - 52, yb + 52, 1, MG.bar);
    // 数一数：方程几个，未知数几个
    if (!add) cnt(2, '<', 3, A(k, 4) * OUT(k, AD - 0.3, 0.3)); else cnt(4, '>', 3, A(k, AD + 2.5));
    term('ov-u', '欠定', 'underdetermined', 1040, 800, A(k, 4) * OUT(k, AD - 0.3, 0.3));
    const pv = A(k, 5.5) * OUT(k, AD - 0.3, 0.3);
    pivRing(0, 0, pv); pivRing(1, 1, pv);
    hl(MG.x[2] - 42, RY[0] - 46, MG.x[2] + 42, RY[1] + 46, C.gold, RV(k, 8, 0.8) * OUT(k, AD - 0.3, 0.3), 0.45);
    term('ov-o', '超定', 'overdetermined', 1040, 800, A(k, AD + 2.5));
    say(k, [[0, '消完的方程组：最后一行是 0 = 0'], [1.5, '0 乘谁都是 0：这行永远成立，等于没说，划掉'],
      [4, '剩下 2 个方程，却有 3 个未知数：方程比未知数少，叫欠定'],
      [5.5, '每个主元独占一行：两行最多两个主元'], [8, '三列里至少一列没主元：一定有自由变量'],
      [10.5, '所以欠定方程组：要么没解，要么无穷多，绝不会只有一个'],
      [AD, '反过来，再加两个方程：x₃ = 1 和 x₁ − x₂ = 0'], [AD + 2.5, '4 个方程，3 个未知数：方程比未知数多，叫超定'],
      [AD + 5.5, '方程一多，就可能互相打架。消一下看看']]);
    frame(); return;
  }
  const j = P.tail ? VOPS4.length - 1 : P.j, kk = P.tail ? 99 : P.kk, op = VOPS4[j];
  const cur = rowOp('ov' + j + '-', kk, VST4[j], op, RY4, true);
  drawMat(cur, op, kk, true, RY4);
  term('ov-o', '超定', 'overdetermined', 1040, 800, 1);
  if (P.tail) {
    const za = ease.outCubic(seg(P.kk, 0, 0.4));
    cnt(4, '>', 3, 1 - za);
    hl(120, RY4[3] - 36, MG.r - 8, RY4[3] + 36, C.red, za, 0.25);
    put('ov-z', '$0 = 1$：没有解', { x: 140, y: 800, size: 44, weight: 900, color: C.redD, a: za });
    cue('ov-buzz', 'buzz', P.kk < 0.3);
  } else cnt(4, '>', 3, 1);
  say(k, stepSubs(s, [[[0, '第四行减去第一行']], [[0, '再加上第二行'], [8, '最后一行 0 = 1：没有解'], [14, '超定：多出来的方程，可能刚好对得上，也可能和别人打架']]]), true);
  frame();
}

/** 应用之前：你已经学会了 1.2 */
function learned(t, k) {
  bgManga();
  const kk = POP(k, 0, 0.6);
  put('lr1', '你现在已经学会了', { x: 960, y: 330, size: 46, weight: 900, color: C.ink2, anchor: 'c', a: A(k, 0) });
  if (kk) {
    const n1 = put('lr2', '1.2 消元法与行阶梯形', { x: 960, y: 470, size: 96, weight: 900, color: C.ink, anchor: 'c', k: kk, o: [960, 470], rot: -1.5 });
    const w = sizeOf(n1)[0] + 140;
    ctx.save(); ctx.translate(960, 470); ctx.rotate(-0.026); ctx.scale(kk, kk); ctx.translate(-960, -470);
    caption(960 - w / 2, 380, w, 180); ctx.restore();
    cue('learned', 'pop');
  }
  put('lr3', '接下来可以去手搓这些了！', { x: 960, y: 650, size: 46, weight: 900, color: C.orangeD, anchor: 'c', a: A(k, 1.2) });
  say(k, [[0, '你现在已经学会了 1.2 消元法与行阶梯形，接下来可以去手搓这些了']]);
  frame();
}

// ── 现实应用
function appTag(text, a) { popBox('apC', 'cap', [{ h: text, size: 44 }], 540, 845, a, { rot: -0.02 }); }
function app1(t, k) {   // 《九章算术》方程章：数摆成方阵，一列一列消
  bgManga();
  const X0 = 1080, Y0 = 250, W = 700, H = 560;
  ctx.save(); ctx.fillStyle = '#F3E3BE'; ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.beginPath(); ctx.roundRect(X0, Y0, W, H, 16); ctx.fill(); ctx.stroke(); ctx.restore();
  reg({ kind: 'rect', x: X0, y: Y0, w: W, h: H, inset: 6, outset: 3 });
  const colsN = [['三', '二', '一', '三十九'], ['二', '三', '一', '三十四'], ['一', '二', '三', '二十六']];   // 古人竖着摆，从右往左
  ['上禾', '中禾', '下禾', '实'].forEach((s, i) => put('a1-rl' + i, s, { x: X0 + 90, y: Y0 + 90 + i * 120, size: 36, weight: 900, color: C.goldD, anchor: 'c' }));
  colsN.forEach((c, j) => c.forEach((s, i) => {
    const x = X0 + W - 120 - j * 160, y = Y0 + 90 + i * 120, hot = (Math.floor(t * 1.9) % 3) === j;
    put(`a1-n${j}_${i}`, s, { x, y, size: s.length > 1 ? 34 : 44, weight: 900, color: hot ? C.redD : C.ink, anchor: 'c' });
  }));
  put('a1-t', '《九章算术》· 方程', { x: 140, y: 330, size: 50, weight: 900, color: C.ink });
  put('a1-e', '两千年前：数摆成方阵，一列一列消', { x: 140, y: 440, size: 38, weight: 700, color: C.ink2 });
  appTag('中国古代的消元法', POP(k, 0.85));
  say(k, [[0, '两千年前的《九章算术》，就这样摆方阵消元']]);
  frame();
}
function app2(t, k) {   // 手机定位：卫星比未知数多 —— 超定
  bgManga();
  const E = [1380, 740], R = 180;
  ctx.save(); ctx.beginPath(); ctx.arc(E[0], E[1], R, 0, 6.283); ctx.fillStyle = C.cyan; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.stroke();
  ctx.globalAlpha = 0.35; ctx.lineWidth = 3; ctx.strokeStyle = C.cyanD; ctx.beginPath(); ctx.ellipse(E[0], E[1], R, R * 0.35, 0, 0, 6.283); ctx.moveTo(E[0], E[1] - R); ctx.ellipse(E[0], E[1], R * 0.4, R, 0, -Math.PI / 2, Math.PI * 1.5); ctx.stroke(); ctx.restore();
  const U = [E[0], E[1] - R];
  const sats = [[1000, 330], [1180, 250], [1380, 300], [1560, 240], [1740, 320], [1820, 470]];
  sats.forEach((p, i) => {
    const ph = (t * 1.4 + i * 0.37) % 1;
    dashed(p, U, C.goldD, 3, 0.75);
    ctx.save(); ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.fillRect(p[0] - 16, p[1] - 16, 32, 32); ctx.strokeRect(p[0] - 16, p[1] - 16, 32, 32);
    ctx.fillStyle = C.mid; ctx.fillRect(p[0] - 52, p[1] - 8, 30, 16); ctx.fillRect(p[0] + 22, p[1] - 8, 30, 16); ctx.restore();
    dotAt([lerp(p[0], U[0], ph), lerp(p[1], U[1], ph)], C.gold, 6, 1 - ph);
  });
  dotAt(U, C.red, 14);
  put('a2-t', '手机定位', { x: 140, y: 330, size: 50, weight: 900, color: C.ink });
  put('a2-e', '未知数 4 个：x、y、z、钟差', { x: 140, y: 440, size: 38, weight: 700, color: C.ink2 });
  put('a2-e2', '一颗卫星，一个方程', { x: 140, y: 520, size: 38, weight: 700, color: C.ink2 });
  appTag('卫星往往比 4 颗多：超定', POP(k, 0.85));
  say(k, [[0, '手机定位：卫星比未知数多，是个超定方程组']]);
  frame();
}
function app3(t, k) {   // 超算排名：比谁解大方程组最快
  bgManga();
  const X0 = 1000, Y0 = 250, RW = 120, RH = 520;
  for (let r = 0; r < 6; r++) {
    const x = X0 + r * (RW + 20);
    ctx.save(); ctx.fillStyle = '#2A3566'; ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.fillRect(x, Y0, RW, RH); ctx.strokeRect(x, Y0, RW, RH); ctx.restore();
    for (let i = 0; i < 16; i++) for (let j = 0; j < 3; j++) {
      const on = Math.sin(t * 9 + r * 3.1 + i * 1.7 + j * 2.3) > 0.2;
      ctx.save(); ctx.fillStyle = on ? (j === 1 ? C.gold : C.cyan) : '#3C4A85'; ctx.fillRect(x + 18 + j * 32, Y0 + 20 + i * 31, 18, 10); ctx.restore();
    }
  }
  reg({ kind: 'rect', x: X0, y: Y0, w: 6 * (RW + 20) - 20, h: RH, inset: 4, outset: 3 });
  put('a3-t', '全球超级计算机排名', { x: 140, y: 330, size: 50, weight: 900, color: C.ink });
  put('a3-e', '比赛项目：解一个超大的线性方程组', { x: 140, y: 440, size: 38, weight: 700, color: C.ink2 });
  put('a3-e2', '用的方法：高斯消元', { x: 140, y: 520, size: 38, weight: 700, color: C.ink2 });
  appTag('比谁高斯消元最快', POP(k, 0.85));
  say(k, [[0, '超算排名，比的就是谁高斯消元最快']]);
  frame();
}

const EP_SCENES = { hook, title, elim, stair, gauss, jordan, rref, free, count, over };
const EP_CONT = new Set(['stair', 'gauss', 'jordan', 'rref', 'free']);
const EP_FADE = new Set(['hook>title', 'title>elim']);
const EP_NOPANEL = new Set(['hook', 'title', 'free', 'uniq', 'count', 'learned', 'app1', 'app2', 'app3']);
const EP_KPOF = { elim: 3, stair: 1, gauss: 3, jordan: 3, rref: 3, free: 4, uniq: 1, count: 6, over: 7 };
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
