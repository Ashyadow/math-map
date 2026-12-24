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
  // 亚像素平滑：left/top 只取整数，零头放进 transform；will-change 让文字按亚像素移动（不然会一像素一像素地跳，和画布上的括号对不齐，看着卡）
  const ix = Math.floor(x), iy = Math.floor(y);
  n.style.cssText = `left:${ix}px;top:${iy}px;font-size:${size}px;color:${color};font-weight:${weight};opacity:${a};transform:translate(${(x - ix).toFixed(3)}px,${(y - iy).toFixed(3)}px) ${tr};will-change:transform;display:block;${extra}`;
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
const V = [-1, 1, 1], P0 = [1, 1, 0], HL = 2.2;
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
    const ma = (i >= T.length ? 1 - seg(e, 0.55, 0.92) : 1) * (o.split ? seg(e, 0.04, 0.3) : 1);   // split：和另一份从同一个源头起飞时，等分开了再显出来，不叠成粗体           // 合并：多出来的几份快到时淡掉，只留一份落地，不糊成一团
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
// 向量里有负数时：所有数字对齐在同一条竖线上，负号挤到左边（没有负号的格子左边补一个看不见的负号宽度）
const NEGRE = /^((?:\\htmlClass\{[^}]*\}\{|\\textcolor\{[^}]*\}\{|\{|\s)*)-/;
const vec = a => { const neg = a.some(e => NEGRE.test(e)); const b = neg ? a.map(e => NEGRE.test(e) ? e : '\\phantom{-}' + e) : a;
  return `\\begin{bmatrix} ${b.join(' \\\\ ')} \\end{bmatrix}`; };
const tri = s => 1 - Math.abs(2 * s - 1);
/** 本页标题旁白框（左上），宽度跟着字走 */
const KPN = { 1: ['解集的参数表示', 'Parametric Form'], 2: ['齐次方程组与非平凡解', 'Homogeneous Systems'], 3: ['参数向量形式', 'Parametric Vector Form'], 4: ['非齐次解 = 特解 + 齐次通解', 'Solutions of Ax = b'] };
function head(key, label, title, a = 1) {
  const m = /1\.3\.(\d)/.exec(label || ''); if (!m) return;
  const [zh, en] = KPN[m[1]];
  put('kph', `<span style="color:${C.orangeD}">1.3.${m[1]}</span>&nbsp;&nbsp;${zh}&nbsp;&nbsp;<span style="color:${C.ink2};font-weight:700;font-size:0.72em">${en}</span>`, { x: 40, y: 48, size: 40, weight: 900, color: C.ink, a, layer: 2 });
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
const MG = { x: [1100, 1240, 1380, 1560], bar: 1478, l: 1035, r: 1668 };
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
  hl(MG.x[0] - 48, ys[src] - 34, MG.x[3] + 40, ys[src] + 34, C.midL, hk, 0.75);
  const tk = ease.outCubic(seg(kk, T(H.tgtIn), T(H.tgtIn + 0.4))) * (1 - seg(kk, T(H.tgtOut), T(H.tgtOut + 0.4)));
  hl(MG.x[0] - 48, ys[tgt] - 34, MG.x[3] + 40, ys[tgt] + 34, C.cyan, tk, 0.28);
  const chipIn = ease.outBack(seg(kk, T(H.mul(0)) - T(0.3), T(H.mul(0)))), chipOut = 1 - seg(kk, T(H.srcOut), T(H.srcOut + 0.3));
  if (chipIn > 0.001 && chipOut > 0.01) {
    let cx = H.moveChip ? MG.x[0] : (MG.x[1] + MG.x[2]) / 2;
    if (H.moveChip) for (let c = 1; c < 4; c++) cx = lerp(cx, MG.x[c], ease.outCubic(seg(kk, T(4 + c) - T(0.3), T(4 + c))));
    const n = put(key + 'chip', `$\\times(${m})$`, { x: cx, y: CHY, size: 40, color: C.orangeD, anchor: 'c', a: chipOut, k: chipIn, o: [cx, CHY] });
    const [w] = sizeOf(n), pw = (w + 34) * chipIn, ph = 62 * chipIn;
    ctx.save(); ctx.globalAlpha = chipOut; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(cx - pw / 2, CHY - ph / 2, pw, ph, ph / 2); ctx.fill(); ctx.stroke(); ctx.restore();
    reg({ kind: 'rect', x: cx - pw / 2, y: CHY - ph / 2, w: pw, h: ph, inset: 4, outset: 3 });
  }
  for (let j = 0; j < 4; j++) {
    const X = MG.x[j], HX = X + (j === 3 ? 56 : 66), TX = X + (j === 3 ? 40 : 46);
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

// 例题数据（新编，不用讲义例题）
const E = [
  [[1, 3, -2], [2, 7, -5], [1, 4, -3]],
  [[1, 3, -2], [0, 1, -1], [1, 4, -3]],
  [[1, 3, -2], [0, 1, -1], [0, 1, -1]],
  [[1, 3, -2], [0, 1, -1], [0, 0, 0]],
  [[1, 0, 1], [0, 1, -1], [0, 0, 0]],
];
const Z = [0, 0, 0];
const RB = [[4, 9, 5], [4, 1, 5], [4, 1, 1], [4, 1, 0], [1, 1, 0]];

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
  celLine(p, q, w, fill, a);
  const ang = Math.atan2(q[1] - p[1], q[0] - p[0]), L = 26;
  ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(q[0] + Math.cos(ang) * 10, q[1] + Math.sin(ang) * 10);
  ctx.lineTo(q[0] - Math.cos(ang - 0.45) * L, q[1] - Math.sin(ang - 0.45) * L); ctx.lineTo(q[0] - Math.cos(ang + 0.45) * L, q[1] - Math.sin(ang + 0.45) * L); ctx.closePath();
  ctx.fillStyle = fill; ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill(); ctx.restore();
}
const vignette = (a = 0.12) => onCtx(ctxBg, () => tone((x, y) => clamp(1.1 - Math.hypot((x - 960) / 1500, (y - 540) / 900) * 1.9, 0, 1), a));

// ════════════════════════════════════════════════════════════════
// 镜头
function hook(t, k) {
  bgManga();
  // 坐标轴先放在屏幕正中间；两条线画完后整体往右移，给左边的问题留地方
  const mv = ease.inOutCubic(seg(k, Q(7.2), Q(7.2) + 1.6));
  const cam = cam3(k, 16, { cx: lerp(960, 1390, mv), cy: lerp(560, 520, mv) });
  const aAx = ease.outCubic(seg(k, 0, 0.3));
  const g = ease.outCubic(seg(k, 0, Q(2)));                      // 第一秒直接展开第一条直线，落在拍上
  const m = ease.inOutCubic(seg(k, Q(5.5) - 1.6, Q(5.5)));        // 平移：落地那一拍
  axes3(cam, aAx);
  if (g > 0) celLine(pr(cam, V.map(v => -HL * g * v)), pr(cam, V.map(v => HL * g * v)), 9, C.cyan);
  if (k >= Q(5.5) - 1.6) {
    const off = P0.map(v => v * m);
    dashed(pr(cam, [0, 0, 0]), pr(cam, off), C.goldD, 4, 1);
    celLine(pr(cam, off.map((v, i) => v - HL * V[i])), pr(cam, off.map((v, i) => v + HL * V[i])), 9, C.gold, 1);
    const mid = pr(cam, off.map(v => v / 2));
    put('pl', '$\\mathbf{p}$', { x: mid[0] + 10, y: mid[1] + 38, size: 50, color: C.goldD, a: A(k, 5.5), anchor: 'c', extra: LB });
    const q = pr(cam, off.map((v, i) => v + HL * V[i]));
    put('l2', '$A\\mathbf{x}=\\mathbf{b}$', { x: q[0] + 30, y: q[1] + 16, size: 46, color: C.goldD, a: A(k, 6.5), anchor: 'l', extra: LB });
    cue('hkw', 'whoosh', k < Q(5.5) - 1.2);
  }
  originDot(cam, aAx);
  { const p = pr(cam, V.map(v => HL * v)); put('l1', '$A\\mathbf{x}=\\mathbf{0}$', { x: p[0] - 26, y: p[1] + 10, size: 46, color: C.cyanD, a: A(k, 3), anchor: 'r', extra: LB }); }
  // 左边的问题：不加框，大字 + 左侧色条 + “平移”下面手绘下划线
  const mvEnd = Q(7.2) + 1.6;                                     // 坐标轴刚移动完，文字就到
  const a1 = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.1)), a2 = ease.inOutCubic(seg(k, mvEnd + 0.6, mvEnd + 2.0));   // 慢慢出来（Ethan：字出现的速度变慢）
  const bar = ease.inOutCubic(seg(k, mvEnd - 0.3, mvEnd + 1.6));
  if (bar > 0) { ctx.save(); ctx.fillStyle = C.mid; ctx.fillRect(120, 300 - 50, 12, 200 * bar); ctx.restore(); }
  put('hk-q1', '方程右边从 $\\mathbf{0}$ 换成 $\\mathbf{b}$', { x: 168, y: 300, size: 50, weight: 700, color: C.ink2, a: a1, dy: (1 - a1) * 20 });
  const n2 = put('hk-q2', `解集为什么只是<span class="hk-key" style="color:${C.orangeD}">平移</span>了一下？`, { x: 168, y: 396, size: 64, weight: 900, color: C.ink, a: a2, dy: (1 - a2) * 20 });
  const ul = ease.inOutCubic(seg(k, mvEnd + 1.4, mvEnd + 2.4));           // 下划线跟着“平移”这行字一起画出来
  if (n2 && ul > 0) {
    const el = n2.querySelector('.hk-key'), r = el.getBoundingClientRect(), [cx, cy] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920, w = r.width / sc;
    const x0 = cx - w / 2 - 6, x1 = x0 + (w + 12) * ul, y = cy + 42;
    ctx.save(); ctx.strokeStyle = C.gold; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.restore();
  }
  say(k, [[0, '这条直线，是一个方程组的全部解'], [4.5, '把方程右边的 0 换成别的数，整条线就平移了出去'], [8.5, '为什么只是平移，不转个圈？这期就讲这个']]);
  frame();
}

/** 标题：深色背景，片名从中间出现、慢慢变大（电影片头的感觉），2 小节 */
function title(t, k, s) {
  bgManga();
  const K = (s.t1 - s.t0) / UNIT;
  const g = ctx.createRadialGradient(960, 520, 80, 960, 540, 1150);
  g.addColorStop(0, '#2B2C31'); g.addColorStop(0.55, '#17181C'); g.addColorStop(1, '#0B0B0E');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
  const u = seg(k, 0, K), sc = lerp(0.62, 1.12, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.15, 1.2));
  const ls = lerp(0.02, 0.1, ease.outQuad(u));
  put('tt1', '1.3 解集的结构', { x: 960, y: 500, size: 112, weight: 900, color: '#F5F3EE', anchor: 'c', a, k: sc, o: [960, 540],
    extra: `letter-spacing:${ls}em;text-shadow:0 0 30px rgba(255,255,255,${0.28 * a}),0 0 80px rgba(255,240,210,${0.16 * a});` });
  put('tt2', 'Structure of Solution Sets', { x: 960, y: 610, size: 40, weight: 700, color: '#E3C26A', anchor: 'c', a: a * ease.outCubic(seg(k, 0.8, 2)), k: sc, o: [960, 540],
    extra: `letter-spacing:${ls * 2}em;` });
  cue('title', 'rumble', k < 0.4);
  SUBDARK = TRANS.f < 0.5;
  say(k, [[0, '1.3，解集的结构']]);
  frame(TRANS.f);                      // 进来时外框随深色门一起淡出，离开时淡入
}

function motive(t, k) {
  bgManga();
  panel(70, 210, 1780, 700, A(k, 0.3));
  E[0].forEach((r, i) => eqRow('mo-e' + i, eqCells(r, 0), RY[i], { a: A(k, 0.8) }));
  const v = ['0', '0', '0'].map(x => hc('z', x));
  put('mo-t0', `$\\mathbf{x} = (${v.join(',\\,')})$`, { x: 150, y: 790, size: 44, color: C.ink, a: A(k, 3), extra: clipX(RV(k, 3, 0.9)) });
  sfx('mo-c0', '✓', 1500, 790, 50, C.green, -6, A(k, 6.2, 0.3), 'ding');
  // 0 真的代进第一个方程
  put('mo-s', `代进第 1 个：$${hc('z', '0')} + ${hc('c', '3')}\\cdot ${hc('z', '0')} - ${hc('c', '2')}\\cdot ${hc('z', '0')} = 0$`, { x: 620, y: 790, size: 36, weight: 700, color: C.ink, a: A(k, 3.8, 0.2) });
  land(k, 'mo-s', 'z', slots('mo-t0', 'z').map(q => [q.x, q.y]), '0', 5.2, { color: C.cyanD, size: 36 });
  land(k, 'mo-s', 'c', [ctr('mo-e02', -16), ctr('mo-e04', -16)], ['3', '2'], 5.2, { color: C.ink, size: 36 });
  say(k, [[0, '先看这个方程组，它有几个解？'], [3, '试一下全是 0'], [5.2, '代进去：0 + 0 − 0 = 0，成立，白送的']]);
  frame();
}

function chapterCard(t, k, no, tl1, en, tl2, prev1, prev2, sayCard) {
  bgManga();
  const kk = ease.outCubic(seg(k, 0, 0.35));
  ctx.save(); ctx.beginPath(); ctx.moveTo(0, 700); ctx.lineTo(1920, 380); ctx.lineTo(1920, 760); ctx.lineTo(0, 1080); ctx.closePath(); ctx.clip();
  tone(() => 0.55, 0.22 * kk); ctx.restore();
  sfx('cn', no, 300 - 60 * (1 - kk), 520, no.length > 3 ? 140 : 250, C.orange, -7, kk, 'pop');
  const a1 = A(k, 0, 0.3);
  const n1 = put('ct1', tl1, { x: 595, y: 410, size: tl1.length > 9 ? 62 : 80, weight: 900, color: C.ink, a: a1 });
  const w1 = sizeOf(n1)[0];
  const ne = en ? put('cen', en, { x: 595 + w1 + 24, y: 422, size: 32, weight: 700, color: C.ink2, a: a1 }) : null;
  put('cl', '— 知识点', { x: 595, y: 322, size: 28, weight: 500, color: C.ink2, a: a1 });
  caption(560, 280, w1 + (ne ? sizeOf(ne)[0] + 24 : 0) + 80, 200, a1);
  popBox('ct2', 'bubble', [{ h: tl2, size: 58 }], 1000, 690, POP(k, 0.85), { tail: [560, 880] });
  const ap = A(k, 1.7, 0.3);
  if (ap > 0) {
    ctx.save(); ctx.translate(1645, 470); ctx.rotate(0.05); ctx.translate(-1645, -470); panel(1500, 360, 290, 220, ap); ctx.restore();
    put('cp1', prev1, { x: 1645, y: 445, size: 54, color: C.ink, a: ap, anchor: 'c', rot: 3 });
    put('cp2', prev2, { x: 1645, y: 520, size: 30, weight: 700, color: C.ink2, a: ap, anchor: 'c', rot: 3 });
    cue('cprev', 'pop');
  }
  say(k, [[0, sayCard]]);
  frame();
}
const card1 = (t, k) => chapterCard(t, k, '1.3.1', '解集的参数表示', 'Parametric Form', '无穷多个解，怎么一行写完？', '$x_3 = t$', '自由变量当参数', '1.3.1，解集的参数表示');
const card2 = (t, k) => chapterCard(t, k, '1.3.2', '齐次方程组与非平凡解', '', '0 永远是解，那别的呢？', '$A\\mathbf{x}=\\mathbf{0}$', '右边全是 0', '1.3.2，齐次方程组与非平凡解');
const card3 = (t, k) => chapterCard(t, k, '1.3.3', '参数向量形式', 'Parametric Vector Form', '写成向量，一眼看出形状', '$t\\mathbf{v}$', '一个向量的倍数', '1.3.3，参数向量形式');
const card4 = (t, k) => chapterCard(t, k, '1.3.4', '非齐次解 = 特解 + 齐次通解', '', '右边不是 0，解集会怎样？', '$\\mathbf{p}+t\\mathbf{v}$', '整体平移', '1.3.4，非齐次解等于特解加齐次通解');

function def(t, k) {
  bgManga();
  head('df', '— 1.3.2 定义 definition', '齐次方程组', A(k, 0));
  panel(70, 210, 1780, 700, A(k, 0.3));
  put('df-1', `右边全是 0 的方程组，叫做 ${TM('齐次方程组')}`, { x: 130, y: 285, size: 46, weight: 700, color: C.ink, a: A(k, 1), extra: clipX(RV(k, 1, 1.2)) });
  put('df-1e', TM('homogeneous system'), { x: 130, y: 345, size: 30, weight: 700, color: C.ink2, a: A(k, 2) });
  put('df-ax', '$A\\mathbf{x} = \\mathbf{0}$', { x: 130, y: 472, size: 52, color: C.ink, a: A(k, 3.5) });
  put('df-bz', '比如', { x: 380, y: 472, size: 36, weight: 700, color: C.ink2, a: A(k, 3.8) });
  const DX = 330, SC = 0.9;
  E[0].forEach((r, i) => eqRow('df-e' + i, eqCells(r, 0), 410 + i * 62, { size: 42, a: A(k, 3.8), dx: DX, sc: SC }));
  put('df-ax2', `${TM('简写')}：$A$ = 系数，$\\mathbf{x}$ = 未知数，$A\\mathbf{x}=\\mathbf{0}$ 就是整个方程组（2.2 会细讲）`, { x: 130, y: 590, size: 26, weight: 700, color: C.ink2, a: A(k, 5) });
  // 右边一列 0：精确高亮
  const zx = DX + EQX[6][0] * SC;
  hl(zx - 34, 410 - 28, zx + 12, 410 + 2 * 62 + 28, C.cyan, RV(k, 6, 0.8), 0.55);
  sfx('df-z', '全是 0', zx + 140, 472, 44, C.cyan, -6, A(k, 6.5, 0.3));
  // 代入 x = 0
  put('df-3', `把 $\\mathbf{x} = ${hc('z', '\\mathbf{0}')}$ 代进去：`, { x: 130, y: 640, size: 42, weight: 700, color: C.ink, a: A(k, 10.5) });
  const Z0 = hc('z', col(C.cyanD, '0'));
  const coef = [['', '3', '2'], ['2', '7', '5'], ['', '4', '3']];
  const ops = [['+', '-'], ['+', '-'], ['+', '-']];
  const zsrc = slots('df-3', 'z').map(t => [t.x, t.y]);
  coef.forEach((cf, i) => {
    const term = j => cf[j] ? `${hc('c', cf[j])}\\cdot ${Z0}` : Z0;
    const row = `${term(0)} ${ops[i][0]} ${term(1)} ${ops[i][1]} ${term(2)} = 0`;
    put('df-s' + i, '$' + row + '$', { x: 160, y: 715 + i * 60, size: 40, color: C.ink, a: A(k, 10.6 + i * 1.6, 0.2) });
    land(k, 'df-s' + i, 'z', zsrc, '0', 12 + i * 1.6, { color: C.cyanD, size: 40 });
    const cs = [0, 1, 2].filter(j => cf[j]).map(j => ctr(`df-e${i}${2 * j}`, -14));
    land(k, 'df-s' + i, 'c', cs, cf.filter(x => x), 12 + i * 1.6, { color: C.ink, size: 40 });
    sfx('df-c' + i, '✓', 720, 715 + i * 60, 44, C.green, -6, A(k, 12.8 + i * 1.6, 0.3), 'ding');
  });
  popBox('df-b', 'bubble', [{ h: '$\\mathbf{x}=\\mathbf{0}$ 永远是解', size: 46 }, { h: `叫做 ${TM('平凡解 trivial solution')}`, size: 32, w: 700, c: C.ink2 }], 1390, 700, POP(k, 17) * OUT(k, 20.4, 0.3), { tail: [880, 760] });
  // 反过来：没有自由变量 → 只有 0
  put('df-u1', '反过来：没有自由变量呢？', { x: 1060, y: 620, size: 34, weight: 900, color: C.ink, a: A(k, 21) });
  put('df-u2', '$\\begin{array}{rcrcl} x_1 &+& x_2 &=& 0 \\\\ x_1 &-& x_2 &=& 0 \\end{array}$', { x: 1080, y: 712, size: 40, color: C.ink, a: A(k, 22.4) });
  put('df-u3', '两式相加 → $x_1 = 0$，再得 $x_2 = 0$', { x: 1060, y: 800, size: 32, weight: 700, color: C.ink, a: A(k, 24) });
  put('df-u4', `没有自由变量 → 只有${TM('平凡解')}`, { x: 1060, y: 860, size: 32, weight: 900, color: C.violetD, a: A(k, 25.6) });
  say(k, [[0, '右边全是 0 的方程组，叫齐次方程组'], [5, 'Ax = 0 是它的简写，A 是系数，x 是未知数'], [10.5, '把 x = 0 代进去，每个方程都成立'], [17, '0 永远是解，叫平凡解，平凡到没人想提'], [21, '反过来，没有自由变量会怎样？'], [24, '两式相加，x₁ 只能是 0，x₂ 也是'], [25.6, '没有自由变量，就只有平凡解'], [27.5, '所以：有自由变量，当且仅当有非平凡解'], [30, '刚才那条直线上，原点以外全是非平凡解']]);
  bigShout('df-q', k, 27.5, `有自由变量 ⇔ 有${TM('非平凡解')}`, '⇔ 读作“当且仅当”：两边同真同假', TM('nontrivial solution'));
  frame();
}

/** 1.3.2：回到开头那个方程组 / 矩阵，给它起名：右边全是 0 → 齐次方程组 */
function homog(t, k, s) {
  bgManga();
  head('hg', '— 1.3.1', '', 1);
  panel(70, 210, 1780, 700);
  const ex = ease.inCubic(seg(k, (s.t1 - s.t0) / UNIT - 0.9, (s.t1 - s.t0) / UNIT)), dx = 1500 * ex;
  E[0].forEach((r, i) => eqRow('mo-e' + i, eqCells(r, 0), RY[i]));
  hl(EQX[6][0] - 36, RY[0] - 34, EQX[6][0] + 12, RY[2] + 34, C.cyan, RV(k, 1, 0.8) * (1 - ex), 0.5);
  put('hg-1', `右边全是 0 → ${TM('齐次方程组')}`, { x: 1000 + dx, y: RY[0] + 20, size: 46, weight: 700, color: C.ink, a: A(k, 2.5) });
  put('hg-1e', TM('homogeneous system'), { x: 1000 + dx, y: RY[0] + 84, size: 30, weight: 700, color: C.ink2, a: A(k, 2.5) });
  say(k, [[0, '先看这个方程组：右边全是 0'], [2.5, '这种方程组叫齐次方程组，homogeneous system'], [7.5, '右边清一色全是 0，所以也可以叫 homo（sexual）system']]);
  frame();
}

/** 行化简：一个大框，左边方程组、右边增广矩阵；每一步都把“脑子里的计算”演出来 */
const RY = [470, 570, 670];
function elimScene(k, { sid, R, intro, label, title, notes, noteCol, fly, introSubs, subs, endCol = (i, j) => i === 2 ? C.ink2 : C.ink }) {
  bgManga();
  panel(70, 210, 1780, 700);
  const states = [aug(E[0], R[0])];
  OPS4.forEach(op => { const s = states.at(-1).map(r => r.slice()); s[op.tgt] = s[op.tgt].map((v, j) => v + op.m * s[op.src][j]); states.push(s); });
  const I = shot(sid).introB * B;
  if (k < I) {
    say(k, introSubs);
    head('el', label, title(0), 1);
    const st = states[0];
    st.forEach((r, i) => eqRow('eq' + i, eqCells(r.slice(0, 3), r[3]), RY[i]));
    if (fly) {
      // 系数从方程里飞进矩阵
      st.forEach((r, i) => r.forEach((v, j) => {
        const u = seg(k, Q(4) - 3.6, Q(4));                             // 12 个数一起慢慢平移，落地在拍上
        if (u <= 0) return;
        const x0 = j < 3 ? EQX[2 * j][0] - 40 : EQX[6][0] - 14;
        put(`mx${i}_${j}`, '$' + fmt(v) + '$', { x: lerp(x0, MXX(j, v), ease.inOutCubic(u)), y: RY[i] - 60 * Math.sin(Math.PI * u), size: 50, color: u < 1 ? C.orangeD : C.ink, anchor: 'c', extra: u < 1 ? LB : '' });
        if (i === 0 && j === 0) { cue('elfly', 'whoosh', u > 0 && k < Q(4) - 3.4); cue('elland', 'tap', u >= 1 && k < Q(4) + 0.25); }
      }));
      brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, A(k, 4.4, 0.3), MG.bar, RV(k, 4.4, 0.4));
      sfx('el-aug', '增广矩阵 augmented matrix', 1340, 800, 36, C.cyan, -4, A(k, 5.2, 0.3) * OUT(k, intro));
    } else matrix('mx', st, RY, { color: (i, j) => j === 3 ? C.goldD : C.ink });
    frame(); return;
  }
  const SB = shot(sid).stepB, fast = SB < 12, per = SB * B, kk0 = k - I, j = Math.min(3, Math.floor(kk0 / per)), kk = kk0 - j * per;
  head('el', label, title(j + 1), 1);
  // Ethan 12-14：做完最后一步，整块（方程 + 矩阵）直接往上平移、缩到读解页的位置和字号，下一幕从这里接着讲，不拆开重来
  const tailB = shot(sid).tailB || 0, lu = tailB ? ease.inOutCubic(seg(kk0, 4 * per + (tailB - 4) * B, 4 * per + tailB * B)) : 0;
  const ys = RY.map((y, i) => lerp(y, RY2[i], lu)), sz = 50;   // 只平移，不改字号（改字号会让字一顿一顿）
  const cur = rowOp('op' + j + '-', kk, states[j], OPS4[j], ys, fast);
  // 敲过的格子：数字变成结果（刚变的那一下放大一点）
  cur.forEach((r, i) => r.forEach((v, jj) => {
    const tt = tapB(jj, fast) * B, changed = i === OPS4[j].tgt && kk >= tt;
    const pk = changed ? 1 + 0.25 * tri(seg(kk, tt, tt + 0.5 * B)) : 1;
    const c0 = changed ? C.orangeD : C.ink, c1 = endCol(i, jj);
    put(`mx${i}_${jj}`, '$' + fmt(v) + '$', { x: MXX(jj, v, sz), y: ys[i], size: sz, color: lu > 0 ? mixC(c0, c1, lu) : c0, anchor: 'c', k: pk, o: [MXX(jj, v, sz), ys[i]] });
  }));
  brackets(MG.l, MG.r, ys[0] - 52, ys[2] + 52, 1, MG.bar);
  cur.forEach((r, i) => eqRow('eq' + i, eqCells(r.slice(0, 3), r[3]), ys[i], { color: lu > 0 && i === 2 ? mixC(C.ink, C.ink2, lu) : C.ink, size: sz }));
  if (notes[j]) sfx('elNote' + j, notes[j], 440, 805, 48, noteCol, -5, ease.outCubic(seg(kk, 12 * B, 12.4 * B)) * (j < 3 ? 1 - seg(kk, per - 0.35, per) : 1));
  say(k, subs.flatMap((L, jj) => L.map(([b, txt]) => [I + jj * per + b * B, txt])), true);
  frame();
}
const elim = (t, k) => elimScene(k, { R: [Z, Z, Z, Z, Z], sid: 'elim', intro: 6, fly: true, introSubs: [[0, '先化简：系数搬进增广矩阵']],
  subs: [[[0, '第二行，减去两倍的第一行'], [8, '一个一个敲上去']], [[0, '第三行减去第一行']], [[0, '第三行再减去第二行'], [8, '整行变成 0 = 0，一句废话']], [[0, '最后，第一行减去三倍的第二行']]], label: '— 1.3.1 例题', title: s => s ? `解 $A\\mathbf{x}=\\mathbf{0}$ · 第 ${s} 步` : '解 $A\\mathbf{x}=\\mathbf{0}$ · 写成矩阵',
  notes: ['', '', '', ''], noteCol: C.green });
const elim2 = (t, k) => elimScene(k, { R: RB, sid: 'elim2', intro: 0.85, fly: false, introSubs: [[0, '同样的四步，这次快进']],
  subs: [[[0, '同样的四步，这次快进']], [[0, '最后一列也跟着算']], [[0, '第三步，熟悉的味道']], [[0, '最后一步，右边变成 1、1、0']]], label: '— 1.3.4 同样的行变换', title: s => s ? `解 $A\\mathbf{x}=\\mathbf{b}$ · 第 ${s} 步` : '解 $A\\mathbf{x}=\\mathbf{b}$',
  notes: ['', '', '', ''], noteCol: C.gold, endCol: (i, j) => i === 2 ? C.ink2 : j === 3 ? C.goldD : C.ink });

/** 读出解：主元、自由变量；移项 → 向量形式；两种写法 */
const RY2 = [300, 380, 460];
/** 读解页上半部分：化简后的矩阵 + 左边方程移项成 x1 = …, x2 = …, x3 = x3 */
function readTop(k) {
  const fin = aug(E[4], Z);
  matrix('rm', fin, RY2, { size: 50, color: (i, j) => i === 2 ? C.ink2 : C.ink });
  [[0, 0], [1, 1]].forEach(([i, j], n) => {
    const pk = RV(k, 2 + n * 0.8, 0.8);
    if (pk > 0) { ctx.save(); ctx.strokeStyle = C.orange; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(MG.x[j], RY2[i], 31, -1.8, -1.8 + 6.4 * pk); ctx.stroke(); ctx.restore(); }
  });
  sfx('rd-pv', '主元 pivot', 1170, 565, 34, C.orange, -4, A(k, 3.6, 0.3));
  hl(MG.x[2] - 36, RY2[0] - 30, MG.x[2] + 36, RY2[2] + 30, C.violet, RV(k, 6, 0.8), 0.45);
  put('rd-f1', `$x_3$ 是${TM('自由变量')}`, { x: 1500, y: 565, size: 34, weight: 700, color: C.violetD, a: A(k, 7), anchor: 'c' });
  put('rd-f2', TM('free variable'), { x: 1500, y: 612, size: 26, weight: 700, color: C.ink2, a: A(k, 7.5), anchor: 'c' });
  const s0 = [ease.inOutCubic(seg(k, Q(11), Q(11) + 1.7)), ease.inOutCubic(seg(k, Q(13.6), Q(13.6) + 1.7))];
  const tidy = ARR(k, 17, 0.8);
  const SZ = 50;   // 和行变换那一幕一样大，上移时只平移不缩放
  put('re00', '$x_1$', { x: lerp(250, 600, tidy), y: RY2[0], size: SZ, anchor: 'r' });
  put('re10', '$x_2$', { x: lerp(430, 600, tidy), y: RY2[1], size: SZ, anchor: 'r' });
  [0, 1].forEach(i => {
    const u = s0[i], y = RY2[i] - 26 * Math.sin(Math.PI * u), flip = u >= 0.5;
    const sg = i === 0 ? (flip ? '-' : '+') : (flip ? '+' : '-');
    const sgA = i === 1 && flip ? 1 - seg(u, 0.75, 1) : 1;
    put('rs' + i, '$' + sg + '$', { x: lerp(472, 714, u), y, size: SZ, anchor: 'c', a: sgA, color: flip ? C.orangeD : C.ink });
    put('rt' + i, '$x_3$', { x: lerp(610, 786, u), y, size: SZ, anchor: 'r', color: u > 0.5 ? C.violetD : C.ink });
    put('rq' + i, '$=$', { x: 655, y: RY2[i], size: SZ, anchor: 'c' });
    put('r0' + i, '$0$', { x: 745, y: RY2[i], size: SZ, anchor: 'r', a: 1 - seg(u, 0.2, 0.5) });
    cue('rflip' + i, 'tick', u >= 0.5 && u < 0.6);
  });
  const a3 = 1 - A(k, 16.4, 0.5);
  put('r2z', '$0$', { x: EQX[4][0], y: RY2[2], size: SZ, anchor: 'r', color: C.ink2, a: a3 });
  put('r2q', '$=$', { x: 655, y: RY2[2], size: SZ, anchor: 'c', color: a3 > 0.5 ? C.ink2 : C.ink });
  put('r2r', '$0$', { x: 745, y: RY2[2], size: SZ, anchor: 'r', color: C.ink2, a: a3 });
  put('r2a', '$x_3$', { x: 600, y: RY2[2], size: SZ, anchor: 'r', a: A(k, 17.2) });
  put('r2b', '$x_3$', { x: 786, y: RY2[2], size: SZ, anchor: 'r', color: C.violetD, a: A(k, 17.2) });
}
/** 1.3.1：读出自由变量，令 x3 = t，写出全部解 */
function read(t, k) {
  bgManga();
  head('rd', '— 1.3.1 读出解', '哪个是自由变量？', 1);
  BIG();
  readTop(k);
  // 竖着写成向量：三步，每一步几样东西一起慢慢飞到位（不再一拍一个符号）
  const S1 = 21.5, S2 = S1 + 3.6, S3 = S2 + 3.6 + 6 * B, S4 = S3 + 3.2, DF = 3;   // Ethan 12-14：[−x₃, x₃, x₃] 多停一小节           // 每步落地的时刻；飞行 3 个慢单位 ≈ 1.9 秒
  const q = (c, s) => hc('q' + c, s);
  const vq = (c, a) => q(c, vec(a));
  const tex = `${q('a0', '\\mathbf{x}')} ${q('a1', '=')} ${vq('b0', [q('b1', 'x_1'), q('b2', 'x_2'), q('b3', 'x_3')])} ${q('a2', '=')} `
    + `${vq('c0', [T_(q('c1m', '-') + q('c1x', 'x_3')), q('c2', T_('x_3')), q('c3', T_('x_3'))])} ${q('a3', '=')} ${q('d0', T_('x_3'))}\\,${V_(vq('e0', [q('e1m', '-') + q('e1n', '1'), q('e2', '1'), q('e3', '1')]))}`;
  put('rk-v', '$' + tex + '$', { x: 130, y: 700, size: 46, color: C.ink, a: k >= Q(S1) - DF ? 1 : 0 });
  // 括号、等号跟着飞行一起淡进来，不先摆一个空括号
  boxIn('rk-v', 'qa0', k, Q(S1) - DF, Q(S1) - DF + 0.6); boxIn('rk-v', 'qa1', k, Q(S1) - DF, Q(S1) - DF + 0.6);
  boxIn('rk-v', 'qb0', k, Q(S1) - DF * 0.65, Q(S1) - DF * 0.1);
  boxIn('rk-v', 'qa2', k, Q(S2) - DF, Q(S2) - DF + 0.6);
  boxIn('rk-v', 'qc0', k, Q(S2) - DF * 0.65, Q(S2) - DF * 0.1);
  const O = { d: DF };
  land(k, 'rk-v', 'qb1', ctr('re00'), 'x_1', S1, O); land(k, 'rk-v', 'qb2', ctr('re10'), 'x_2', S1, O); land(k, 'rk-v', 'qb3', ctr('r2a'), 'x_3', S1, O);
  // −x₃：负号和 x₃ 各自从上面那一行飞下来，合成一格
  land(k, 'rk-v', 'qc1m', ctr('rs0'), '-', S2, { ...O, silent: true }); land(k, 'rk-v', 'qc1x', ctr('rt0'), 'x_3', S2, O);
  land(k, 'rk-v', 'qc2', ctr('rt1'), 'x_3', S2, { ...O, silent: true }); land(k, 'rk-v', 'qc3', ctr('r2b'), 'x_3', S2, { ...O, silent: true });
  // 第三步：整列 [−x₃, x₃, x₃] 复制一份平移到右边（等号随后淡入）
  //   → 第四步：三个 x₃ 从格子里飞出来合成外面的 x₃；负号滑到新位置；1、1、1 在原地长出来；括号收窄成新的
  { const PA0 = Q(S3) - DF, PA1 = Q(S3), PB0 = Q(S4) - DF, PB1 = Q(S4);
    const c0 = slots('rk-v', 'qc0')[0], e0 = slots('rk-v', 'qe0')[0];
    boxIn('rk-v', 'qa3', k, PA0 + DF * 0.55, PA1);
    boxIn('rk-v', 'qe0', k, PB0, PB0 + 0.01);
    ['qe1n', 'qe2', 'qe3'].forEach(c => boxIn('rk-v', c, k, PB0 + DF * 0.45, PB1));
    // 新括号先藏着：复制品的括号滑过去收窄、颜色变成青色，正好重合时再交接
    const dl = e0 ? [e0.el.querySelector('.mopen'), [...e0.el.querySelectorAll('.mclose')].pop()] : [];
    dl.forEach(el => { if (el) el.style.visibility = k >= PB1 ? 'visible' : 'hidden'; });
    if (c0 && e0 && k >= PA0 && k < PB1) {
      const u = ease.inOutCubic(seg(k, PA0, PA1)), v = ease.inOutCubic(seg(k, PB0 + DF * 0.35, PB1 - DF * 0.05));
      const cpTex = vec([T_(hc('m1', '-') + hc('x1', 'x_3')), T_(hc('x2', 'x_3')), T_(hc('x3', 'x_3'))]);
      const n = putAt('rk-cp', '$' + hc('cpv', cpTex) + '$', 'cpv', { x: lerp(c0.x, e0.x, u), y: lerp(c0.y, e0.y, u) - 22 * Math.sin(Math.PI * u), size: 46, color: mixC(C.ink, C.cyanD, v) });
      ['x1', 'x2', 'x3'].forEach(c => slots('rk-cp', c).forEach(t => { t.el.style.visibility = k >= PB0 ? 'hidden' : 'visible'; }));
      slots('rk-cp', 'm1').forEach(t => { t.el.style.visibility = k >= PB1 - DF * 0.35 ? 'hidden' : 'visible'; });   // 负号等 x₃ 走开了再挪
      const cl = n ? [n.querySelector('.mopen'), [...n.querySelectorAll('.mclose')].pop()] : [];
      const sc = wrapEl.getBoundingClientRect().width / 1920;
      cl.forEach((el, i) => { if (!el || !dl[i]) return; el.style.position = 'relative'; el.style.left = '0px';
        const a = el.getBoundingClientRect(), b = dl[i].getBoundingClientRect();
        el.style.left = ((b.left - a.left) / sc * v).toFixed(2) + 'px'; });
      cue('rk-cpw', 'whoosh', k < PA0 + 0.4);
    }
    const G = c => slots('rk-cp', c).map(t => [t.x, t.y]);
    land(k, 'rk-v', 'qe1m', G('m1'), '-', S4, { d: DF * 0.35, from: C.violetD, arc: 8, silent: true });
    land(k, 'rk-v', 'qd0', [...G('x2'), ...G('x1'), ...G('x3')], 'x_3', S4, { d: DF, arc: 60 });   // 中间那份留下来落地
    cue('rk-e', 'tick', k >= PB1 && k < PB1 + 0.3); }
  { const e = slots('rk-v', 'qd0')[0]; if (e) { put('rk-pv', TM('参数向量形式'), { x: e.x - 20, y: 822, size: 30, weight: 700, color: C.ink2, a: A(k, S4 + 1.2) }); put('rk-pve', TM('parametric vector form'), { x: e.x - 20, y: 862, size: 24, weight: 700, color: C.ink2, a: A(k, S4 + 1.2) }); } }
  say(k, [[0, '化简完了。每行第一个 1，叫主元'], [6, '第三列没有主元：x₃ 是自由变量'], [8, '没有哪一行专门管它，它想取几取几'], [11, '把 x₃ 移到等号右边'], [17, '再补一句 x₃ = x₃，像废话，其实有用'],
    [S1 - DF, '把 x₁、x₂、x₃ 竖着排成一列'], [S2 - DF, '每一个都换成用 x₃ 表示'], [S3 - DF, '把这一列复制一份，挪到右边'], [S4 - DF, '三行都有 x₃，把它提到外面'], [S4 + 1.2, '剩下 −1、1、1：这就是参数向量形式']]);
  frame();
}
/** 1.3.3：把同一个解写成向量 */
function readVec(t, k) {
  bgManga();
  head('rv', '— 1.3.3 参数向量形式', '把解写成一个向量', 1);
  BIG();
  QUIET = true; readTop(99); QUIET = false;
  // 新朋友：向量 = 一列数打包
  const oi = OUT(k, 7);
  put('vi-1', `把几个数竖着排成一列，打包成一个 ${TM('向量 vector')}`, { x: 1100, y: 672, size: 30, weight: 700, color: C.ink, a: A(k, 0.4) * oi });
  put('vi-2', `$(-1,\\,1,\\,1)\\ \\longrightarrow\\ ${vec(['-1', '1', '1'])}$`, { x: 1180, y: 785, size: 40, color: C.ink, a: A(k, 1.6) * oi });
  put('vi-3', '（2.1 会细讲）', { x: 1180, y: 884, size: 26, weight: 700, color: C.ink2, a: A(k, 1.6) * oi });
  const vx = `\\mathbf{x} = ${vec([hc('a', 'x_1'), hc('a', 'x_2'), hc('a', 'x_3')])}`;
  const v2 = `= ${vec([hc('b', T_('-x_3')), hc('b', T_('x_3')), hc('b', T_('x_3'))])}`;
  const v3 = `= ${hc('c', T_('x_3'))}\\,${V_(vec([hc('d', '-1'), hc('d', '1'), hc('d', '1')]))}`;
  const nA = put('rv1', '$' + vx + '$', { x: 130, y: 770, size: 46, a: A(k, 2, 0.2) });
  const wA = sizeOf(nA)[0];
  const nB = put('rv2', '$' + v2 + '$', { x: 130 + wA + 14, y: 770, size: 46, a: A(k, 4.4, 0.2) });
  const wB = sizeOf(nB)[0];
  put('rv3', '$' + v3 + '$', { x: 130 + wA + wB + 28, y: 770, size: 46, a: A(k, 8, 0.2) });
  land(k, 'rv1', 'a', [ctr('re00'), ctr('re10'), ctr('r2a')], ['x_1', 'x_2', 'x_3'], 3.4);
  { const r0 = ctr('rt0'), s0p = ctr('rs0'); land(k, 'rv2', 'b', [r0 && s0p ? [(r0[0] + s0p[0]) / 2, r0[1]] : r0, ctr('rt1'), ctr('r2b')], ['-x_3', 'x_3', 'x_3'], 5.8, { color: C.violetD }); }
  const B2 = slots('rv2', 'b');
  // 每一行都有 x3：圈出来
  const hx = RV(k, 7, 0.6) * OUT(k, 12.4);
  { const wx = Math.min(...B2.map(q => q.w)); B2.forEach(q => { const R = q.x + q.w / 2 + 4; hl(R - wx - 7, q.y - 26, R, q.y + 26, C.violet, hx, 0.35); }); }   // 只盖住 x3（-x3 那格不盖负号），宽度按实际排版量
  land(k, 'rv3', 'c', B2.map(q => [q.x + 10, q.y]), 'x_3', 9.4, { color: C.violetD });
  land(k, 'rv3', 'd', B2.map(q => [q.x - 14, q.y]), ['-1', '1', '1'], 10.8, { color: C.cyanD });
  put('vm', `数乘：每个分量都乘 $x_3$，乘回去就是左边`, { x: 130 + wA + wB + 28, y: 886, size: 24, weight: 700, color: C.ink2, a: A(k, 12) });
  put('rt-1', `$x_3$ 换个名字叫 $${hc('t', T_('t'))}$：`, { x: 1180, y: 690, size: 38, weight: 700, color: C.ink, a: A(k, 13.6) });
  put('rt-2', `$\\mathbf{x} = ${hc('t', T_('t'))}\\,${V_(vec([hc('e', '-1'), hc('e', '1'), hc('e', '1')]))}$`, { x: 1180, y: 805, size: 46, a: A(k, 14, 0.2) });
  land(k, 'rt-2', 't', slots('rt-1', 't').map(t => [t.x, t.y]), 't', 15.4, { color: C.violetD });
  land(k, 'rt-2', 'e', slots('rv3', 'd').map(t => [t.x, t.y]), ['-1', '1', '1'], 15.4, { color: C.cyanD });
  put('rt-3', TM('参数向量形式'), { x: 1480, y: 785, size: 30, weight: 700, color: C.ink2, a: A(k, 16.8) });
  put('rt-4', TM('parametric vector form'), { x: 1480, y: 828, size: 24, weight: 700, color: C.ink2, a: A(k, 16.8) });
  say(k, [[0, '先认识个新朋友：向量'], [1.6, '把几个数竖着排成一列，打包在一起'], [3.4, '解的三个分量，也打包成一个向量 x'], [5.8, '每个分量都从上面搬下来'], [7, '注意：每一行都有 x₃'], [9.4, '把 x₃ 提到外面'], [10.8, '里面剩下 −1、1、1'], [12, '乘回去，每个分量乘 x₃，一模一样'], [13.6, 'x₃ 换个名字叫 t，也一样'], [16.8, '这就是参数向量形式'], [18.6, '解集：一个向量的所有倍数']]);
  popBox('rv-c', 'cap', [{ h: `解集 = $${V_('\\mathbf{v}')}$ 的所有倍数 = 一条<span style="color:${C.orange}">过原点的直线</span>`, size: 40 }], 1290, 116, POP(k, 18.6));
  frame();
}

/** Ethan 12-14：先画向量 (−1, 1, 1)（x₃ = 1），再让 x₃ 变：箭头拉长、掉头，箭头尖走过的地方连成一条线 */
function line3d(t, k) {
  bgManga(); vignette();
  const cam = cam3(k, 44, { yaw0: 0.12, yaw1: 0.32 });
  axes3(cam, 1);
  head('ln', '— 1.3.2', '', 1);
  const VA = 3.4, SW1 = VA + 2 * B + 3.4, SW2 = SW1 + 2 * B + 3, LN = SW2 + 4 * B + 1, S0 = LN + 3.4, T1 = S0 + 1.6;
  const grow = ease.inOutCubic(seg(k, Q(VA), Q(VA) + 2 * B));          // 2 拍画出箭头
  const g1 = ease.inOutSine(seg(k, Q(SW1), Q(SW1) + 2 * B));            // x₃：1 → 2.2
  const g2 = ease.inOutSine(seg(k, Q(SW2), Q(SW2) + 4 * B));            // x₃：2.2 → −2.2
  const back = ease.inOutCubic(seg(k, Q(S0), Q(S0) + 1.6));             // 回到 0
  const tv = k < Q(SW2) ? lerp(1, HL, g1) : k < Q(S0) ? lerp(HL, -HL, g2) : lerp(-HL, 0, back);
  // 箭头尖走过的范围就是画出来的线（一开始只有 0 到 1 那一段，被箭头盖着）
  const hi = Math.max(1, lerp(1, HL, g1)), lo = k < Q(SW2) ? 0 : Math.min(0, lerp(HL, -HL, g2));
  if (k >= Q(SW1)) celLine(pr(cam, V.map(v => lo * v)), pr(cam, V.map(v => hi * v)), 9, C.cyan);
  originDot(cam);
  const sNow = k < Q(SW1) ? grow : tv;
  const o = pr(cam, [0, 0, 0]), tip = pr(cam, V.map(v => v * sNow)), len = Math.hypot(tip[0] - o[0], tip[1] - o[1]);
  if (k >= Q(VA)) arrow(o, tip, C.cyanD, 8, clamp((len - 20) / 50, 0, 1));
  // 向量的三个数从左边的式子飞到箭头尖旁边；x₃ 一开始变就收起来
  const v1 = pr(cam, V), la = k < Q(SW1) ? 1 : OUT(k, SW1, 0.5);
  put('ln-vl', `$${V_(vec([hc('vl', '-1'), hc('vl', '1'), hc('vl', '1')]))}$`, { x: v1[0] - 40, y: v1[1] - 10, size: 40, color: C.ink, anchor: 'r', a: k >= Q(VA + 2 * B) - 1.7 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(VA + 2 * B) - 1.5, Q(VA + 2 * B) - 0.2))) * la : 0 });   // 括号跟着飞行淡进来
  if (la > 0) land(k, 'ln-vl', 'vl', slots('ln-eq', 'le').map(q => [q.x, q.y]), ['-1', '1', '1'], VA + 2 * B, { size: 54, arc: 50 });
  // x₃ = 0：平凡解；其他点：非平凡解
  put('ln-tr', `${TM('平凡解')} trivial solution`, { x: o[0] + 70, y: o[1] + 88, size: 34, weight: 700, color: C.ink, a: A(k, T1), extra: LB });
  const pn = pr(cam, V.map(v => 1.5 * v));
  if (k >= Q(T1 + 2)) dotAt(pn, C.cyan, 9, A(k, T1 + 2));
  put('ln-nt', `${TM('非平凡解')} nontrivial solution`, { x: pn[0] - 30, y: pn[1] + 4, size: 34, weight: 700, color: C.ink, a: A(k, T1 + 2), anchor: 'r', extra: LB });
  // 左边：刚才的解 + x₃ 的数值（连续变化）
  put('ln-eq', `$\\mathbf{x} = ${T_('x_3')}\\,${V_(vec([hc('le', '-1'), hc('le', '1'), hc('le', '1')]))}$`, { x: 120, y: 330, size: 54, color: C.ink, a: A(k, 0.4) });
  const a = A(k, 1.6);
  if (a > 0) {
    caption(110, 760, 640, 130, a);
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(180, 848); ctx.lineTo(680, 848); ctx.stroke(); ctx.restore();
    const kx = lerp(180, 680, (tv + HL) / (2 * HL)); dotAt([kx, 848], C.violet, 14, a);
    put('ln-t', `$${T_('x_3')} = ${T_((Math.abs(tv) < 0.005 ? 0 : tv).toFixed(2))}$`, { x: 180, y: 800, size: 40, color: C.ink, a });
    put('ln-r', '$-2.2$ … $2.2$', { x: 680, y: 800, size: 30, color: C.ink2, a, anchor: 'r' });
  }
  say(k, [[0, '刚才的解：x 等于 x₃ 乘 −1、1、1'], [1.6, '先让 x₃ 取 1'], [VA, 'x 就是 −1、1、1：从原点画一个箭头'],
    [SW1, 'x₃ 变大，箭头跟着拉长'], [SW2, 'x₃ 变成负数，箭头掉头，指向反方向'], [LN, '箭头尖走过的地方，连成一条线'],
    [S0, 'x₃ 取 0 的时候，箭头缩没了，x 就是原点：全是 0'],
    [T1, '全 0 的解叫平凡解，trivial solution，平平无奇，白送的'], [T1 + 2, '线上其他的点都不是 0，叫非平凡解'], [T1 + 4, '所有解连成一条过原点的直线']]);
  popBox('ln-c', 'bubble', [{ h: '所有解连成一条<span style="color:' + C.orange + '">过原点的直线</span>', size: 46 }], 1240, 900, POP(k, T1 + 4), { tail: [1100, 700] });
  frame();
}

/** 1 个方程、2 个自由变量 → 平面 */
function plane(t, k) {
  bgManga();
  head('pn', '— 1.3.3 再看一个', '只有 1 个方程会怎样？', 1);
  panel(70, 210, 820, 700);
  put('pn-e', `$x_1 + ${hc('c2', '2')}${hc('e2', 'x_2')} - ${hc('e3', 'x_3')} = 0$`, { x: 120, y: 300, size: 50, color: C.ink, a: A(k, 0.5), extra: clipX(RV(k, 0.5, 1.2)) });
  put('pn-1', `$x_2$、$x_3$ 都是自由变量`, { x: 120, y: 400, size: 40, weight: 700, color: C.violetD, a: A(k, 3), extra: clipX(typeOn(k, 3, 4)) });
  // 移项后补上 x2 = x2、x3 = x3，三行竖着对齐；最后的向量里的数字都从这三行飞过去，x2、x3 直接出现
  put('pn-3', `$x_1 = ${hc('m', '-2')}${hc('s', T_('x_2'))} \\:${hc('pl', '+')}\\: ${hc('t', T_('x_3'))}$`, { x: 120, y: 470, size: 44, color: C.ink, a: A(k, 6.4, 0.2) });
  put('pn-3b', `$x_2 = ${hc('r2', T_('x_2'))}$`, { x: 120, y: 535, size: 44, color: C.ink, a: A(k, 9, 0.2) });
  put('pn-3c', `$x_3 = ${hc('r3', T_('x_3'))}$`, { x: 120, y: 600, size: 44, color: C.ink, a: A(k, 9, 0.2) });
  const E2 = slots('pn-e', 'e2').map(q => [q.x, q.y]), E3 = slots('pn-e', 'e3').map(q => [q.x, q.y]);
  land(k, 'pn-3', 'm', slots('pn-e', 'c2').map(q => [q.x, q.y]), '-2', 8, { size: 50, fromTex: '2' });   // 2 越过等号变成 −2
  land(k, 'pn-3', 's', E2, 'x_2', 8, { from: C.ink, size: 50, silent: true });
  land(k, 'pn-3', 't', E3, 'x_3', 8, { from: C.ink, size: 50, silent: true });
  // Ethan 12-14：分三步写，不一步到位
  //   A：x = [−2x₂ + x₃, x₂, x₃]（每一块从上面三行飞下来）
  //   B：拆成两个向量相加 [−2x₂, x₂, 0] + [x₃, 0, x₃]（x₂ 的留在左边，x₃ 的飞到右边，0 补空位）
  //   C：把 x₂、x₃ 提到外面 x₂[−2, 1, 0] + x₃[1, 0, 1]（先 x₂ 一批，再 x₃ 一批，不同时飞）
  const SA = 12.6, SB = SA + 4.4, SC = SB + 4.4, SC2 = SC + 2.6, DA = 2.6, VY = 775;
  const at = (key, c) => slots(key, c).map(q => [q.x, q.y]);
  const vis = (key, cs, on) => cs.forEach(c => slots(key, c).forEach(q => { q.el.style.visibility = on ? 'visible' : 'hidden'; }));
  const dl = (key, c) => { const e = slots(key, c)[0]; return e ? [e.el.querySelector('.mopen'), [...e.el.querySelectorAll('.mclose')].pop()] : []; };
  const sc = wrapEl.getBoundingClientRect().width / 1920;
  // 旧括号滑到新括号的位置（颜色一路变），到了再交接；新括号在那之前藏着
  const slide = (O, N, t0, t1, cA, cB) => {
    const v = ease.inOutCubic(seg(k, t0, t1));
    N.forEach(e => { if (e) e.style.visibility = k >= t1 ? 'visible' : 'hidden'; });
    O.forEach((e, i) => { if (!e) return; e.style.position = 'relative'; e.style.left = '0px'; e.style.top = '0px'; e.style.color = ''; e.style.visibility = k >= t1 ? 'hidden' : 'visible';
      if (k < t0 || k >= t1 || !N[i]) return;
      const r0 = e.getBoundingClientRect(), r1 = N[i].getBoundingClientRect();
      e.style.left = ((r1.left - r0.left) / sc * v).toFixed(2) + 'px'; e.style.top = ((r1.top - r0.top) / sc * v).toFixed(2) + 'px';
      if (cA) e.style.color = mixC(cA, cB, v); });
  };
  const ramp = (els, t0, t1) => { const v = ease.inOutCubic(seg(k, t0, t1)); els.forEach(e => { if (e) { e.style.visibility = v > 0 ? 'visible' : 'hidden'; e.style.opacity = v; } }); };
  const X = hc('xe', '\\mathbf{x} =');
  const fA = k >= Q(SA) - DA ? Math.max(0.002, ease.inOutCubic(seg(k, Q(SA) - DA * 0.75, Q(SA) - DA * 0.1))) : 0;
  const nA = k < Q(SB) ? put('pn-4a', `$${X}\\ ${hc('av', vec([hc('a1m', '-2') + hc('a1s', T_('x_2')) + '\\:' + hc('a1p', '+') + '\\:' + hc('a1t', T_('x_3')), hc('a2', T_('x_2')), hc('a3', T_('x_3'))]))}$`, { x: 120, y: VY, size: 46, color: C.ink, a: fA }) : null;
  const nB = k >= Q(SB) - DA && k < Q(SC2) ? put('pn-4b', `$${X}\\ ${hc('bv1', vec([hc('b1m', '-2') + hc('b1s', T_('x_2')), hc('b2', T_('x_2')), hc('b3', '0')]))} \\:${hc('bp', '+')}\\: ${hc('bv2', vec([hc('c1', T_('x_3')), hc('c2', '0'), hc('c3', T_('x_3'))]))}$`, { x: 120, y: VY, size: 46, color: C.ink }) : null;
  const nC = k >= Q(SC) - DA ? put('pn-4c', `$${X}\\ ${hc('cx2', T_('x_2'))}${hc('cv1', V_(vec([hc('u1', '-2'), hc('u2', '1'), hc('z1', '0')])))} \\:${hc('cp', '+')}\\: ${hc('cx3', T_('x_3'))}${hc('cv2', V_(vec([hc('w1', '1'), hc('z2', '0'), hc('w3', '1')])))}$`, { x: 120, y: VY, size: 46, color: C.ink }) : null;
  const D = { d: DA };
  // A：从上面三行飞下来
  land(k, 'pn-4a', 'a1m', at('pn-3', 'm'), '-2', SA, D);
  land(k, 'pn-4a', 'a1s', at('pn-3', 's'), 'x_2', SA, { ...D, silent: true });
  land(k, 'pn-4a', 'a1p', at('pn-3', 'pl'), '+', SA, { ...D, silent: true });
  land(k, 'pn-4a', 'a1t', at('pn-3', 't'), 'x_3', SA, { ...D, silent: true });
  land(k, 'pn-4a', 'a2', at('pn-3b', 'r2'), 'x_2', SA, { ...D, silent: true });
  land(k, 'pn-4a', 'a3', at('pn-3c', 'r3'), 'x_3', SA, { ...D, silent: true });
  // B：x₂ 的几块挪到左边的向量，x₃ 的几块飞到右边的向量，“+” 飞到两个向量中间
  if (nB) {
    land(k, 'pn-4b', 'b1m', at('pn-4a', 'a1m'), '-2', SB, D);
    land(k, 'pn-4b', 'b1s', at('pn-4a', 'a1s'), 'x_2', SB, { ...D, silent: true });
    land(k, 'pn-4b', 'b2', at('pn-4a', 'a2'), 'x_2', SB, { ...D, silent: true });
    land(k, 'pn-4b', 'c1', at('pn-4a', 'a1t'), 'x_3', SB, { ...D, arc: 70, silent: true });
    land(k, 'pn-4b', 'c3', at('pn-4a', 'a3'), 'x_3', SB, { ...D, arc: 50, silent: true });
    land(k, 'pn-4b', 'bp', at('pn-4a', 'a1p'), '+', SB, { ...D, arc: 50, silent: true });
    vis('pn-4b', ['xe'], k >= Q(SB));
    ramp(['b3', 'c2'].flatMap(c => slots('pn-4b', c).map(q => q.el)), Q(SB) - DA * 0.3, Q(SB));
    const B1 = dl('pn-4b', 'bv1'), B2 = dl('pn-4b', 'bv2');
    if (nA) vis('pn-4a', ['a1m', 'a1s', 'a1p', 'a1t', 'a2', 'a3'], k < Q(SB) - DA && k >= Q(SA));
    slide(nA ? dl('pn-4a', 'av') : [], [B1[0], B2[1]], Q(SB) - DA, Q(SB));
    ramp([B1[1], B2[0]], Q(SB) - DA * 0.6, Q(SB));
  }
  // C：x₂ 一批（−2 留下，x₂ 提出去、剩下 1），再 x₃ 一批
  if (nC) {
    land(k, 'pn-4c', 'cx2', [...at('pn-4b', 'b1s'), ...at('pn-4b', 'b2')], 'x_2', SC, { ...D, arc: 60 });
    land(k, 'pn-4c', 'u1', at('pn-4b', 'b1m'), '-2', SC, { ...D, from: C.ink, silent: true });
    land(k, 'pn-4c', 'u2', at('pn-4b', 'b2'), '1', SC, { ...D, split: true, from: C.violetD, fromTex: 'x_2', silent: true });
    land(k, 'pn-4c', 'z1', at('pn-4b', 'b3'), '0', SC, { ...D, from: C.ink, silent: true });
    land(k, 'pn-4c', 'cx3', [...at('pn-4b', 'c1'), ...at('pn-4b', 'c3')], 'x_3', SC2, { ...D, arc: 60 });
    land(k, 'pn-4c', 'w1', at('pn-4b', 'c1'), '1', SC2, { ...D, split: true, from: C.violetD, fromTex: 'x_3', silent: true });
    land(k, 'pn-4c', 'z2', at('pn-4b', 'c2'), '0', SC2, { ...D, from: C.ink, silent: true });
    land(k, 'pn-4c', 'w3', at('pn-4b', 'c3'), '1', SC2, { ...D, split: true, from: C.violetD, fromTex: 'x_3', silent: true });
    land(k, 'pn-4c', 'cp', at('pn-4b', 'bp'), '+', SC2, { ...D, arc: 10, silent: true });
    vis('pn-4c', ['xe'], k >= Q(SC2));
    if (nB) {
      if (k >= Q(SB)) { vis('pn-4b', ['b1m', 'b1s', 'b2', 'b3'], k < Q(SC) - DA); vis('pn-4b', ['c1', 'c2', 'c3', 'bp'], k < Q(SC2) - DA); }
      slide(dl('pn-4b', 'bv1'), dl('pn-4c', 'cv1'), Q(SC) - DA * 0.6, Q(SC), C.ink, C.cyanD);
      slide(dl('pn-4b', 'bv2'), dl('pn-4c', 'cv2'), Q(SC2) - DA * 0.6, Q(SC2), C.ink, C.cyanD);
    } else { slide([], dl('pn-4c', 'cv1'), 0, Q(SC)); slide([], dl('pn-4c', 'cv2'), 0, Q(SC2)); }
  }
  const O8 = SC2 - 12.6 + 1;   // 后面画平面的时间整体往后推
  const AU = 16 + O8, LU = AU + 2.2, AW = LU + 2.2, LW = AW + 2.2, O9 = LW + 2.4 - (19 + O8);   // 两个箭头各自标上是哪个向量（Ethan 12-14）
  say(k, [[0, '如果只有一个方程呢？'], [3, '只有 x₁ 被管着，x₂、x₃ 都自由了'], [6.4, '移项：x₁ = −2x₂ + x₃'], [9, '再补上 x₂ = x₂、x₃ = x₃'],
    [SA - DA, '把这三行竖着排成一个向量'], [SB - DA, '按 x₂、x₃ 拆开：拆成两个向量相加'], [SC - DA, '把 x₂ 提到外面'], [SC2 - DA, '再把 x₃ 提到外面'],
    [AU, 'x₂ 管 −2、1、0 这个方向'], [AW, 'x₃ 管 1、0、1 这个方向'], [19 + O8 + O9, '两个方向一铺开，就是一个平面'], [24 + O8 + O9, '解集是一个过原点的平面，比直线大方']]);
  const cam = cam3(k, 28 + O8 + O9, { cx: 1420, cy: 470, yaw0: 0.35, yaw1: 0.6, pitch: 0.42, f0: 2500, f1: 2650, target: [0, 0, 0.3] });
  ctx.save(); ctx.beginPath(); ctx.rect(910, 190, 980, 760); ctx.clip();
  axes3(cam, 1, 3.6);
  const U = [-2, 1, 0], W2 = [1, 0, 1], R = 1.6 * ARR(k, 19 + O8 + O9, 1.3);
  if (R > 0) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, tt]) => pr(cam, U.map((u, i) => R * (s * u * 0.75 + tt * W2[i]))));
    ctx.save(); ctx.globalAlpha = 0.45; ctx.fillStyle = C.cyan; ctx.beginPath(); c.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.beginPath(); c.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); ctx.restore();
    for (let g = -2; g <= 2; g++) {
      const a1 = pr(cam, U.map((u, i) => R * (g / 2 * u * 0.75 - W2[i]))), b1 = pr(cam, U.map((u, i) => R * (g / 2 * u * 0.75 + W2[i])));
      const a2 = pr(cam, U.map((u, i) => R * (-u * 0.75 + g / 2 * W2[i]))), b2 = pr(cam, U.map((u, i) => R * (u * 0.75 + g / 2 * W2[i])));
      ctx.save(); ctx.globalAlpha = 0.35; ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(a1[0], a1[1]); ctx.lineTo(b1[0], b1[1]); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.stroke(); ctx.restore();
    }
  }
  const o = pr(cam, [0, 0, 0]);
  const tu = pr(cam, U), tw = pr(cam, W2);
  const gu = ease.inOutCubic(seg(k, Q(AU), Q(AU) + 2 * B)), gw = ease.inOutCubic(seg(k, Q(AW), Q(AW) + 2 * B));   // 箭头 2 拍画出来
  if (gu > 0) arrow(o, pr(cam, U.map(u => u * gu)), C.cyan, 7, clamp(gu * 4, 0, 1));
  if (gw > 0) arrow(o, pr(cam, W2.map(w => w * gw)), C.cyan, 7, clamp(gw * 4, 0, 1));
  originDot(cam);
  ctx.restore();
  // 箭头尖旁边标上它是哪个向量：数字从左边式子里飞过来
  // 标签放在平面外面的空地上，不透明小牌子 + 细引线指到箭头尖，不压任何线
  const lab = (key, cls, tip, k0, dx, dy) => { const q = [tip[0] + dx, tip[1] + dy], fa = k >= Q(k0) - 1.7 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(k0) - 1.3, Q(k0) - 0.2))) : 0;
    if (fa <= 0.001) return;
    const n = put(key, `$${V_(vec(cls))}$`, { x: q[0], y: q[1], size: 34, color: C.ink, anchor: 'c', a: fa }); const [w, h] = sizeOf(n);
    ctx.save(); ctx.globalAlpha = fa; ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.setLineDash([7, 6]);
    const ex = q[0], ey = q[1] + h / 2 + 10; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tip[0], tip[1] - 12); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = C.panel; ctx.beginPath(); ctx.roundRect(q[0] - w / 2 - 14, q[1] - h / 2 - 10, w + 28, h + 20, 12); ctx.fill(); ctx.stroke(); ctx.restore(); };
  lab('pn-lu', [hc('lu', '-2'), hc('lu', '1'), hc('lu', '0')], tu, LU, -150, -120);
  lab('pn-lw', [hc('lw', '1'), hc('lw', '0'), hc('lw', '1')], tw, LW, 60, -175);
  land(k, 'pn-lu', 'lu', ['u1', 'u2', 'z1'].flatMap(c => at('pn-4c', c)), ['-2', '1', '0'], LU, { size: 46, arc: 70 });
  land(k, 'pn-lw', 'lw', ['w1', 'z2', 'w3'].flatMap(c => at('pn-4c', c)), ['1', '0', '1'], LW, { size: 46, arc: 70 });
  popBox('pn-c', 'bubble', [{ h: '解集是一个<span style="color:' + C.orange + '">过原点的平面</span>', size: 44 }], 1440, 850, POP(k, 24 + O8 + O9), { tail: [1380, 690] });
  frame();
}

function nonhom(t, k) {
  bgManga();
  head('nh', '— 1.3.4', '', 1);
  panel(70, 210, 1780, 700);
  const st = aug(E[0], RB[0]);
  const sw = A(k, 2.5);
  E[0].forEach((r, i) => {
    eqRow('nh-e' + i, eqCells(r, 0).slice(0, 6).concat(['']), RY[i]);
    put('nh-z' + i, '$0$', { x: EQX[6][0], y: RY[i], size: 50, anchor: 'r', a: 1 - sw });
    put('nh-b' + i, '$' + RB[0][i] + '$', { x: EQX[6][0], y: RY[i], size: 50, anchor: 'r', color: C.goldD, a: sw, k: 1 + 0.3 * tri(seg(k, Q(2.5), Q(2.5) + 0.6)), o: [EQX[6][0] - 14, RY[i]] });
  });
  hl(EQX[6][0] - 36, RY[0] - 32, EQX[6][0] + 12, RY[2] + 32, C.gold, RV(k, 4, 0.8) * OUT(k, 7.5), 0.45);
  // 12 个数一起慢慢平移进矩阵（约 2 秒）
  const u = seg(k, Q(7.5) - 3.6, Q(7.5));
  st.forEach((r, i) => r.forEach((v, j) => {
    if (u <= 0) return;
    const x0 = j < 3 ? EQX[2 * j][0] - 40 : EQX[6][0] - 14;
    put(`nh-m${i}_${j}`, '$' + fmt(v) + '$', { x: lerp(x0, MXX(j, v), ease.inOutCubic(u)), y: RY[i] - 60 * Math.sin(Math.PI * u), size: 50, color: u < 1 ? C.orangeD : (j === 3 ? C.goldD : C.ink), anchor: 'c', extra: u < 1 ? LB : '' });
  }));
  cue('nhfly', 'whoosh', u > 0 && k < Q(7.5) - 3.4);
  cue('nhland', 'tap', u >= 1 && k < Q(7.5) + 0.25);
  brackets(MG.l, MG.r, RY[0] - 52, RY[2] + 52, A(k, 8, 0.3), MG.bar, RV(k, 8, 0.4));
  say(k, [[0, '还是同一个 A，右边换成 4、9、5'], [4, '整个搬进增广矩阵，直接开算']]);
  frame();
}

function read2(t, k) {
  bgManga();
  head('r2', '— 1.3.4 读出解', '$x_3$ 还是自由变量', 1);
  BIG();
  const fin = aug(E[4], RB[4]);
  matrix('r2m', fin, RY2, { size: 50, color: (i, j) => i === 2 ? C.ink2 : j === 3 ? C.goldD : C.ink });
  hl(MG.x[2] - 36, RY2[0] - 30, MG.x[2] + 36, RY2[2] + 30, C.violet, RV(k, 1, 0.8) * OUT(k, 9), 0.45);
  const SZ = 46, SZT = 50;   // 上面的方程组和矩阵用 50 号字：和行变换那一幕一样大，上移时只平移不缩放
  const s0 = [ease.inOutCubic(seg(k, Q(3), Q(3) + 1.7)), ease.inOutCubic(seg(k, Q(5.6), Q(5.6) + 1.7))];
  const tidy = ARR(k, 9, 0.8);
  put('r2x0', '$x_1$', { x: lerp(250, 600, tidy), y: RY2[0], size: SZT, anchor: 'r' });
  put('r2x1', '$x_2$', { x: lerp(430, 600, tidy), y: RY2[1], size: SZT, anchor: 'r' });
  [0, 1].forEach(i => {
    const u = s0[i], y = RY2[i] - 26 * Math.sin(Math.PI * u), flip = u >= 0.5;
    const sg = i === 0 ? (flip ? '-' : '+') : (flip ? '+' : '-');
    put('r2s' + i, '$' + sg + '$', { x: lerp(472, 775, u), y, size: SZT, anchor: 'c', color: flip ? C.orangeD : C.ink });
    put('r2t' + i, '$x_3$', { x: lerp(610, 846, u), y, size: SZT, anchor: 'r', color: u > 0.5 ? C.violetD : C.ink });
    put('r2q' + i, '$=$', { x: 655, y: RY2[i], size: SZT, anchor: 'c' });
    put('r2o' + i, '$1$', { x: 745, y: RY2[i], size: SZT, anchor: 'r', color: C.goldD });
    cue('r2flip' + i, 'tick', u >= 0.5 && u < 0.6);
  });
  const a3 = 1 - A(k, 7.6, 0.5);
  put('r2z', '$0$', { x: EQX[4][0], y: RY2[2], size: SZT, anchor: 'r', color: C.ink2, a: a3 });
  put('r2qq', '$=$', { x: 655, y: RY2[2], size: SZT, anchor: 'c', color: a3 > 0.5 ? C.ink2 : C.ink });
  put('r2r', '$0$', { x: 745, y: RY2[2], size: SZT, anchor: 'r', color: C.ink2, a: a3 });
  put('r2a', '$x_3$', { x: 600, y: RY2[2], size: SZT, anchor: 'r', a: A(k, 8.4) });
  put('r2b', '$x_3$', { x: 722, y: RY2[2], size: SZT, color: C.violetD, a: A(k, 8.4) });
  // 下面：写成向量，每个数都从上面飞下来
  const VY = 730;
  // Ethan 12-14：每一步落地后至少停一小节，再开始下一步的飞行
  const V1 = 11.4, V2 = V1 + 4 * B + 1.7, V3 = V2 + 4 * B + 2, V4 = V3 + 4 * B + 2, SH = V4 - 19;
  const e1 = (c, sg) => hc('b', hc('k', P_(c)) + hc('w', T_(hc('ws', sg) + hc('wx', 'x_3'))));
  // 括号和等号跟着飞行一起淡进来（不先摆空括号）；飞行一开始节点就在，这样格子位置量得到
  const fa = (k0, d) => k >= Q(k0) - d ? Math.max(0.002, ease.inOutCubic(seg(k, Q(k0) - d * 0.7, Q(k0) - d * 0.1))) : 0;
  const n1 = put('r2v1', `$\\mathbf{x} = ${vec([hc('a', 'x_1'), hc('a', 'x_2'), hc('a', 'x_3')])}$`, { x: 130, y: VY, size: SZ, a: fa(11.4, 1.7) });
  const x2 = 130 + sizeOf(n1)[0] + 14;
  const n2 = put('r2v2', `$= ${vec([e1('1', '-'), e1('1', '+'), hc('b', hc('w', T_(hc('wx', 'x_3'))))])}$`, { x: x2, y: VY, size: SZ, a: fa(V2, 1.7) });
  const x3 = x2 + sizeOf(n2)[0] + 14;
  const n3 = put('r2v3', `$= ${P_(vec([hc('p', '1'), hc('p', '1'), '0']))}$`, { x: x3, y: VY, size: SZ, a: fa(V3, 2) });
  const x4 = x3 + sizeOf(n3)[0] + 40;
  put('r2v4', `$+\\ ${hc('c', T_('x_3'))}\\,${V_(vec([hc('d', '-1'), hc('d', '1'), hc('d', '1')]))}$`, { x: x4, y: VY, size: SZ, a: fa(V4, 2) });
  land(k, 'r2v1', 'a', [ctr('r2x0'), ctr('r2x1'), ctr('r2a')], ['x_1', 'x_2', 'x_3'], 11.4);
  const mid = i => { const p = ctr('r2o' + i), q = ctr('r2t' + i); return p && q ? [(p[0] + q[0]) / 2, p[1]] : p; };
  // 每一块各自从上面飞下来：1 从 1 来，符号从符号来，x₃ 从 x₃ 来
  land(k, 'r2v2', 'k', [ctr('r2o0'), ctr('r2o1')], '1', V2, { silent: true });
  land(k, 'r2v2', 'ws', [ctr('r2s0'), ctr('r2s1')], ['-', '+'], V2, { from: C.orangeD, silent: true });
  land(k, 'r2v2', 'wx', [ctr('r2t0'), ctr('r2t1'), ctr('r2b')], 'x_3', V2);
  const K = slots('r2v2', 'k').map(q => [q.x, q.y]), W = slots('r2v2', 'w').map(q => [q.x, q.y]);
  land(k, 'r2v3', 'p', K, ['1', '1'], V3, { d: 2 });           // 上一批落地之后再起飞，不和别的同时飞
  land(k, 'r2v4', 'c', slots('r2v2', 'wx').map(q => [q.x, q.y]), 'x_3', V4, { d: 2, arc: 130 });   // 跳过中间的金色向量
  land(k, 'r2v4', 'd', W, ['-1', '1', '1'], V4, { from: C.violetD, d: 2, arc: 130, fromTex: ['-x_3', '+x_3', 'x_3'], silent: true });   // −x₃ 一边飞一边变成 −1
  const cp = ctr('r2v3'), cv = ctr('r2v4', 10);
  if (cp) { put('r2-p', `特解 $${P_('\\mathbf{p}')}$`, { x: cp[0] + 8, y: 852, size: 32, weight: 900, color: C.goldD, anchor: 'c', a: A(k, 20.4 + SH) });
    put('r2-pe', TM('particular solution'), { x: cp[0] + 8, y: 886, size: 22, weight: 700, color: C.ink2, anchor: 'c', a: A(k, 20.4 + SH) }); }
  // x3 那部分：和刚才齐次的答案并排
  if (cv) { put('r2-v', '齐次解', { x: cv[0], y: 852, size: 32, weight: 900, color: C.cyanD, anchor: 'c', a: A(k, 22 + SH) });
    put('r2-ve', '和刚才一样', { x: cv[0], y: 886, size: 22, weight: 700, color: C.ink2, anchor: 'c', a: A(k, 29 + SH, 0.6) }); }
  put('r2m1', '刚才 $A\\mathbf{x}=\\mathbf{0}$ 的答案：', { x: 1120, y: 620, size: 32, weight: 700, color: C.ink, a: A(k, 24 + SH, 0.6) });
  put('r2m2', `$\\mathbf{x} = x_3\\,${V_(vec(['-1', '1', '1']))}$`, { x: 1150, y: 740, size: 46, color: C.ink, a: A(k, 26 + SH, 0.6) });
  hl(cv ? cv[0] - 120 : 0, 645, cv ? cv[0] + 120 : 0, 815, C.cyan, cv ? RV(k, 28 + SH, 0.9) : 0, 0.25);
  // sfx('r2-same', '一模一样！', 1640, 740, 42, C.cyan, -6, A(k, 24.4, 0.3));
  say(k, [[0, 'x₃ 还是自由变量'], [3, '一样，把 x₃ 移到右边'], [7.6, 'x₃ = x₃，熟悉的“废话”'], [10, '写成向量'], [V3 - 2.2, '拆开：常数部分，加上 x₃ 的部分'], [20.4 + SH, '常数部分记作 p，叫特解'], [22 + SH, '再看 x₃ 那部分'], [24 + SH, '还记得刚才 Ax = 0 的答案吗'], [28 + SH, '和刚才齐次的答案一模一样，老熟人']]);
  frame();
}

function shift3d(t, k) {
  bgManga(); vignette();
  head('s3', '— 1.3.4', '', 1);
  const cam = cam3(k, 30, { yaw0: 0.18, yaw1: 0.34 });
  axes3(cam, 1);
  const P1 = 1.5 + 2 * B + 1, PL = P1 + 2.2, S2 = PL + 4 * B;   // PL：p 的三个数飞到箭头旁边；之后停一小节再画金线
  const sweep = (k0, n) => ease.inOutSine(seg(k, Q(k0), Q(k0) + n * B));
  const tip = (P, c) => { ctx.save(); ctx.fillStyle = c; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(P[0], P[1], 9, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); };
  // ① 先画齐次的解：x = x3·v，x3 连续变化
  const g1 = sweep(1.5, 2), t1 = lerp(-HL, HL, g1);
  if (k >= Q(1.5)) { celLine(pr(cam, V.map(v => -HL * v)), pr(cam, V.map(v => t1 * v)), 9, C.cyan); if (g1 < 1) tip(pr(cam, V.map(v => t1 * v)), C.violet); }
  put('s3-f1', `$A\\mathbf{x}=\\mathbf{0}$：$\\mathbf{x} = ${T_('x_3')}\\,${V_(vec(['-1', '1', '1']))}$`, { x: 110, y: 280, size: 44, color: C.cyanD, a: A(k, 0.5) });
  // ② 加上特解 p：从原点到 p
  const ap = A(k, P1);
  if (ap > 0) {
    const o = pr(cam, [0, 0, 0]), pp = pr(cam, P0);
    const gp = ease.inOutCubic(seg(k, Q(P1) + 0.3, Q(P1) + 0.3 + 2 * B));         // 2 拍画出从原点到 p 的金色箭头
    arrow(o, pr(cam, P0.map(v => v * gp)), C.gold, 7, ap * clamp(gp * 4, 0, 1));
    // 箭头旁边标上 p = (1, 1, 0)：三个数从左边式子里的金色向量飞过来
    const fa = k >= Q(PL) - 1.7 ? Math.max(0.002, ease.inOutCubic(seg(k, Q(PL) - 1.3, Q(PL) - 0.2))) : 0;
    put('s3-p', `$${P_('\\mathbf{p}')} = ${P_(vec([hc('pv', '1'), hc('pv', '1'), hc('pv', '0')]))}$`, { x: pp[0] + 40, y: pp[1] - 70, size: 34, color: C.goldD, a: fa, extra: LB });
  }
  put('s3-f2', `$A\\mathbf{x}=\\mathbf{b}$：$\\mathbf{x} = ${P_(vec([hc('fp', '1'), hc('fp', '1'), hc('fp', '0')]))} + ${T_('x_3')}\\,${V_(vec(['-1', '1', '1']))}$`, { x: 110, y: 470, size: 44, color: C.goldD, a: A(k, P1) });
  land(k, 's3-p', 'pv', slots('s3-f2', 'fp').map(q => [q.x, q.y]), ['1', '1', '0'], PL, { size: 44, arc: 60 });
  // ③ 再画非齐次的解：x = p + x3·v，同样连续画出来
  const g2 = sweep(S2, 2), t2 = lerp(-HL, HL, g2);
  if (k >= Q(S2)) { const at = s => pr(cam, P0.map((v, i) => v + s * V[i])); celLine(at(-HL), at(t2), 9, C.gold); if (g2 < 1) tip(at(t2), C.violet); }
  originDot(cam);
  say(k, [[0, '先把齐次的解画出来'], [1.5, 'x₃ 连续地变，画出一条过原点的直线'], [P1, '再加上特解 p：从原点指到 1、1、0'], [S2, '同样让 x₃ 连续变，画出非齐次的解'], [S2 + 3 * B, '两条线方向一样，只差一个 p']]);
  popBox('s3-c', 'bubble', [{ h: '每个解都多了同一个 $\\mathbf{p}$', size: 46 }, { h: '整条线就<span style="color:' + C.orange + '">平移</span>了', size: 46, a: A(k, S2 + 4 * B, 0.4) }], 520, 820, POP(k, S2 + 3 * B), { tail: [1000, 620] });
  frame();
}

function theorem(t, k) {
  bgManga();
  head('th', '— 1.3.4 定理 theorem', '解集的结构', 1);
  const kp = POP(k, 0.5, 0.6);
  if (kp) {
    ctx.save(); ctx.translate(960, 540); ctx.scale(kp, kp); ctx.translate(-960, -540);
    const BX = window.__CHECK; window.__CHECK = false; panel(200, 320, 1520, 440); window.__CHECK = BX;
    ctx.strokeStyle = C.gold; ctx.lineWidth = 8; ctx.strokeRect(224, 344, 1472, 392); ctx.restore();
    reg({ kind: 'rect', x: 960 - 760 * kp, y: 540 - 220 * kp, w: 1520 * kp, h: 440 * kp, inset: 30 * kp, outset: 4 });
    cue('th', 'pop');
  }
  put('th-1', `如果 $A\\mathbf{x}=\\mathbf{b}$ 有一个解 $${P_('\\mathbf{p}')}$，那么`, { x: 290, y: 430, size: 48, weight: 700, color: C.ink, a: A(k, 1.5) });
  put('th-2', `$A\\mathbf{x}=\\mathbf{b}$ 的全部解 $= ${P_('\\mathbf{p}')} + $ <span style="color:${C.cyanD}">$A\\mathbf{x}=\\mathbf{0}$ 的全部解</span>`, { x: 290, y: 540, size: 56, weight: 900, color: C.ink, a: A(k, 3.5), extra: clipX(RV(k, 3.5, 1.6)) });
  say(k, [[0, '定理：如果 Ax = b 有一个解 p'], [3.5, '它的全部解 = p + 齐次的全部解'], [6.5, '就是把齐次解集整体搬家，搬 p 那么远'], [9.5, '这句话是本集最重要的，多看两眼']]);
  put('th-3', '也就是：把 $A\\mathbf{x}=\\mathbf{0}$ 的解集整体平移 $\\mathbf{p}$', { x: 290, y: 650, size: 40, weight: 700, color: C.ink2, a: A(k, 6.5) });
  sfx('th-k', '本集最重要！', 1500, 800, 44, C.gold, -6, A(k, 9.5, 0.3));
  frame();
}

function proof(t, k) {
  bgManga();
  head('pf', '— 1.3.4 为什么', '两步说清楚', 1);
  BIG();
  put('pf-a', '① $\\mathbf{p}$ + 齐次解，一定是解', { x: 120, y: 275, size: 40, weight: 900, color: C.ink, a: A(k, 0.5) });
  const pi = i => P_(`p_${i}`), vi = i => V_(`v_${i}`);
  const L = [
    [`$${P_('\\mathbf{p}')}$ 满足第 1 个方程：$${pi(1)} + 3${pi(2)} - 2${pi(3)} = ${hc('b', '4')}$`, 2],
    [`$${V_('\\mathbf{v}')}$ 满足：$${vi(1)} + 3${vi(2)} - 2${vi(3)} = ${hc('z', '0')}$`, 4],
    [`把 $${P_('\\mathbf{p}')}+${V_('\\mathbf{v}')}$ 代进去：`, 6],
    [`$(${pi(1)}+${vi(1)}) + 3(${pi(2)}+${vi(2)}) - 2(${pi(3)}+${vi(3)})$`, 7.6],
    [`$= (${pi(1)} + 3${pi(2)} - 2${pi(3)}) + (${vi(1)} + 3${vi(2)} - 2${vi(3)})$`, 10],
    [`$= ${hc('b5', '4')} + ${hc('z5', '0')} = 4$`, 12],
  ];
  L.forEach(([s, k0], i) => put('pf-l' + i, s, { x: 140, y: 350 + i * 80, size: 36, weight: 700, color: C.ink, a: A(k, k0), extra: clipX(RV(k, k0, 1.2)) }));
  const at = (key, c) => slots(key, c).map(q => [q.x, q.y]);
  land(k, 'pf-l5', 'b5', at('pf-l0', 'b'), '4', 13.4, { color: C.ink, size: 36 });
  land(k, 'pf-l5', 'z5', at('pf-l1', 'z'), '0', 13.4, { color: C.ink, size: 36 });
  sfx('pf-ok1', '✓ 是解（其他方程同理）', 560, 840, 36, C.green, -5, A(k, 14.6, 0.3), 'ding');
  put('pf-b', '② 每个解都长这样', { x: 1000, y: 275, size: 40, weight: 900, color: C.ink, a: A(k, 17) });
  const R2 = [
    [`任取一个解 $\\mathbf{x}$：$x_1 + 3x_2 - 2x_3 = ${hc('b', '4')}$`, 18.5],
    [`把 $\\mathbf{x}-${P_('\\mathbf{p}')}$ 代进去：`, 20.5],
    [`$(x_1-${pi(1)}) + 3(x_2-${pi(2)}) - 2(x_3-${pi(3)})$`, 22],
    [`$= ${hc('a', '4')} - ${hc('a', '4')} = 0$`, 24],
    [`所以 $\\mathbf{x}-${P_('\\mathbf{p}')}$ 是齐次解`, 27],
    [`$\\mathbf{x} = ${P_('\\mathbf{p}')} + (\\mathbf{x}-${P_('\\mathbf{p}')})$`, 29],
  ];
  R2.forEach(([s, k0], i) => put('pf-r' + i, s, { x: 1010, y: 350 + i * 80, size: 36, weight: 700, color: C.ink, a: A(k, k0), extra: clipX(RV(k, k0, 1.2)) }));
  land(k, 'pf-r3', 'a', [at('pf-r0', 'b')[0], at('pf-l0', 'b')[0]].filter(Boolean), '4', 25.4, { color: C.ink, size: 36 });
  sfx('pf-ok2', '✓ 就是 p + 齐次解', 1440, 840, 40, C.green, -5, A(k, 31, 0.3), 'ding');
  say(k, [[0, '分两步。第一步：p 加齐次解，一定是解'], [2, '先看第 1 个方程：p 代进去等于 4'], [4, 'v 代进去等于 0'], [6, '把 p + v 代进去'], [10, '拆成两堆：p 的一堆，v 的一堆'], [12, '一堆是 4，一堆是 0，加起来还是 4'], [14.6, '其他方程同理，所以 p + v 是解'], [17, '第二步：随便拿一个解 x'], [20.5, '把 x − p 代进去'], [24, '4 − 4 = 0'], [27, '所以 x − p 是齐次解'], [29, 'x = p + 齐次解。证完，收工']]);
  frame();
}

function counter(t, k) {
  bgManga();
  head('ct', '— 1.3.4 前提', '$A\\mathbf{x}=\\mathbf{b}$ 得先有一个解', 1);
  BIG();
  const S2 = s => `\\begin{array}{rcrcl} x_1 &+& x_2 &=& ${hc('o', '1')} \\\\ ${hc('L', 'x_1')} &+& ${hc('L', 'x_2')} &=& ${hc('o', s)} \\end{array}`;
  put('ct-s', '$' + S2(3) + '$', { x: 140, y: 360, size: 52, color: C.ink, a: A(k, 0.5) });
  // 第 2 行减第 1 行：直接把结果写出来，0 和 2 用红色
  put('ct-ar', '$\\Downarrow$', { x: 290, y: 500, size: 48, color: C.ink2, a: A(k, 3), anchor: 'c' });
  put('ct-r', `$\\begin{array}{rcrcl} x_1 &+& x_2 &=& 1 \\\\ & & ${hc('z', col(C.redD, '0'))} &=& ${hc('t', col(C.redD, '2'))} \\end{array}$`, { x: 140, y: 640, size: 52, color: C.ink, a: A(k, 4.5), extra: clipX(RV(k, 4.5, 1.2)) });
  land(k, 'ct-r', 'z', slots('ct-s', 'L').map(q => [q.x, q.y]), ['x_1', 'x_2'], 5.9, { color: C.redD, size: 52 });
  { const O = slots('ct-s', 'o').map(q => [q.x, q.y]); land(k, 'ct-r', 't', [O[1], O[0]], ['3', '1'], 5.9, { color: C.redD, size: 52 }); }
  sfx('ct-x', '0 = 2？矛盾！', 600, 810, 50, C.red, -6, A(k, 7, 0.3), 'buzz');
  const ox = 1340, oy = 620, s = 70, a = A(k, 9);
  ctx.save(); ctx.beginPath(); ctx.rect(990, 222, 848, 676); ctx.clip();
  inkLine([1000, oy], [1830, oy], 4, C.ink, a * 0.8); inkLine([ox, 880], [ox, 240], 4, C.ink, a * 0.8);
  const ln = (c, colr, aa) => celLine([ox + (c + 4) * s, oy + 4 * s], [ox + (c - 6) * s, oy - 6 * s], 7, colr, aa);
  ln(1, C.cyan, A(k, 10)); ln(3, C.gold, A(k, 11.5));
  ctx.restore();
  put('ct-l1', '$x_1+x_2=1$', { x: ox - 170, y: oy - 220, size: 36, color: C.cyanD, a: A(k, 10.5), anchor: 'r', extra: LB });
  put('ct-l2', '$x_1+x_2=3$', { x: ox + 330, y: oy + 60, size: 36, color: C.goldD, a: A(k, 12), extra: LB });
  sfx('ct-np', '平行，没有交点', 1620, 300, 40, C.red, -5, A(k, 13.5, 0.3));
  say(k, [[0, '不过有个前提：得先有一个解'], [3, '第二行减去第一行'], [5.9, '得到 0 = 2？数学老师要生气了'], [9, '两条平行线，永远碰不到'], [16.5, '没有特解，就没有平移的起点']]);
  bigShout('ct-c', k, 16.5, '没有特解 $\\mathbf{p}$', '就没有平移的起点');
  frame();
}

function example(t, k) {
  bgManga();
  head('ex', '— 1.3.4 小例子', '直接读出 $\\mathbf{p}$ 和 $\\mathbf{v}$', 1);
  BIG();
  put('ex-m', `$\\left[\\begin{array}{rrr|r} 1 & 0 & ${hc('m', '2')} & ${hc('m', '3')} \\\\ 0 & 1 & -1 & ${hc('m', '1')} \\end{array}\\right]$`, { x: 140, y: 330, size: 52, color: C.ink, a: A(k, 0.5) });
  put('ex-e', `$\\begin{array}{rcrcl} x_1 &+& ${hc('e', '2')}x_3 &=& ${hc('e', '3')} \\\\ x_2 &-& x_3 &=& ${hc('e', '1')} \\end{array}$`, { x: 140, y: 510, size: 48, color: C.ink, a: A(k, 4), extra: clipX(RV(k, 4, 1.2)) });
  const at = (key, c) => slots(key, c).map(q => [q.x, q.y]);
  land(k, 'ex-e', 'e', at('ex-m', 'm'), ['2', '3', '1'], 5.4, { size: 48 });
  put('ex-f', `$x_3$ 自由：令 $x_3 = ${hc('u', T_('t'))}$`, { x: 140, y: 665, size: 42, weight: 700, color: C.violetD, a: A(k, 8.5) });
  put('ex-s', `$x_1 = ${hc('s', '3')} - ${hc('s', '2')}${hc('u', T_('t'))},\\quad x_2 = ${hc('s', '1')} + ${hc('u', T_('t'))}$`, { x: 140, y: 765, size: 42, color: C.ink, a: A(k, 12, 0.2) });
  { const Ee = at('ex-e', 'e'); land(k, 'ex-s', 's', [Ee[1], Ee[0], Ee[2]], ['3', '2', '1'], 13.4, { size: 42 }); }
  land(k, 'ex-s', 'u', at('ex-f', 'u').concat(at('ex-f', 'u')), 't', 13.4, { color: C.violetD, size: 42 });
  put('ex-v', `$\\mathbf{x} = ${P_(vec([hc('p', '3'), hc('p', '1'), hc('p0', '0')]))} + ${hc('u', T_('t'))}\\,${V_(vec([hc('q', '-2'), hc('q', '1'), hc('q', '1')]))}$`, { x: 1020, y: 400, size: 58, color: C.ink, a: A(k, 16, 0.2) });
  { const Ss = at('ex-s', 's'), Us = at('ex-s', 'u'), Uf = at('ex-f', 'u');
    land(k, 'ex-v', 'p', [Ss[0], Ss[2]], ['3', '1'], 17.4, { color: C.goldD, size: 58 });
    land(k, 'ex-v', 'u', Us, 't', 17.4, { color: C.violetD, size: 58 });
    land(k, 'ex-v', 'q', [Ss[1], Us[1], Uf[0]], ['-2', '1', '1'], 17.4, { color: C.cyanD, size: 58 }); }
  put('ex-p', '常数部分 = $\\mathbf{p}$', { x: 1205, y: 555, size: 34, weight: 900, color: C.goldD, anchor: 'c', a: A(k, 21) });
  put('ex-vv', '$t$ 的系数 = $\\mathbf{v}$', { x: 1560, y: 555, size: 34, weight: 900, color: C.cyanD, anchor: 'c', a: A(k, 23) });
  { const Pp = at('ex-v', 'p'), P0 = at('ex-v', 'p0'), Qq = at('ex-v', 'q');
    put('ex-c1', `验算 $${P_('\\mathbf{p}')}$：$${hc('a', '3')} + 2\\cdot ${hc('a', '0')} = 3,\\quad ${hc('a', '1')} - ${hc('a', '0')} = 1$`, { x: 1020, y: 690, size: 36, weight: 700, color: C.ink, a: A(k, 27) });
    land(k, 'ex-c1', 'a', [Pp[0], P0[0], Pp[1], P0[0]], ['3', '0', '1', '0'], 28.4, { color: C.goldD, size: 36 });
    put('ex-c2', `验算 $${V_('\\mathbf{v}')}$（右边是 0）：$${hc('b', '-2')} + 2\\cdot ${hc('b', '1')} = 0,\\quad ${hc('b', '1')} - ${hc('b', '1')} = 0$`, { x: 1020, y: 780, size: 36, weight: 700, color: C.ink, a: A(k, 30) });
    land(k, 'ex-c2', 'b', [Qq[0], Qq[2], Qq[1], Qq[2]], ['-2', '1', '1', '1'], 31.4, { color: C.cyanD, size: 36 }); }
  sfx('ex-ok', '✓', 1770, 860, 60, C.green, -6, A(k, 33, 0.3), 'ding');
  say(k, [[0, '最后来个小例子'], [4, '把矩阵写回方程'], [8.5, 'x₃ 是自由变量，令它等于 t'], [12, '解出 x₁ 和 x₂'], [16, '写成向量'], [21, '常数部分就是 p，t 的系数就是 v'], [27, 'p 代回原方程：全对'], [30, 'v 代回齐次方程：也全对，收工']]);
  frame();
}

/** 应用之前：你已经学会了 1.3 */
function learned(t, k) {
  bgManga();
  const kk = POP(k, 0, 0.6);
  put('lr1', '你现在已经学会了', { x: 960, y: 330, size: 46, weight: 900, color: C.ink2, anchor: 'c', a: A(k, 0) });
  if (kk) {
    const n1 = put('lr2', '1.3 解集的结构', { x: 960, y: 470, size: 96, weight: 900, color: C.ink, anchor: 'c', k: kk, o: [960, 470], rot: -1.5 });
    const w = sizeOf(n1)[0] + 140;
    ctx.save(); ctx.translate(960, 470); ctx.rotate(-0.026); ctx.scale(kk, kk); ctx.translate(-960, -470);
    caption(960 - w / 2, 380, w, 180); ctx.restore();
    cue('learned', 'pop');
  }
  say(k, [[0, '你现在已经学会了：1.3 解集的结构']]);
  frame();
}
// ── 现实应用（风格化插画，不冒充真实影像）：说明尽量画在图上
function appCaption(k, k0) {
  popBox('apC', 'cap', [{ h: `这里用的就是：<span style="color:${C.goldD}">特解</span> + <span style="color:${C.cyanD}">齐次解</span>`, size: 46 }], 540, 845, POP(k, k0), { rot: -0.02 });
}
function callout(key, text, x, y, to, a, colr = C.goldD) {
  if (a <= 0.001) return;
  const n = put(key, text, { x, y, size: 38, weight: 900, color: C.ink, a, anchor: 'c', extra: LB });
  const [w] = sizeOf(n);
  ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = 4; ctx.setLineDash([10, 8]);
  ctx.beginPath(); ctx.moveTo(x + w / 2 + 14, y); ctx.lineTo(to[0], to[1]); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = colr; ctx.beginPath(); ctx.arc(to[0], to[1], 8, 0, 6.283); ctx.fill(); ctx.restore();
  cue(key, 'pop');
}
function app1(t, k) {   // CT：一条射线 = 一个方程，一个小格 = 一个未知数
  bgManga();
  head('ap1', '', 'CT 扫描');
  const cx = 1400, cy = 500, R = 285, g = 6, s0 = 300 / g;
  ctx.save(); ctx.lineWidth = 46; ctx.strokeStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.283); ctx.stroke();
  ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.arc(cx, cy, R + 23, 0, 6.283); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, R - 23, 0, 6.283); ctx.stroke(); ctx.restore();
  tone(() => 0.5, 0.25, 12, [cx - R - 23, cy - R - 23, 2 * R + 46, 2 * R + 46].map(Math.round), C.mid);
  const img = (i, j, h) => clamp(0.25 + 0.55 * hsh(i * 7 + j * 13 + 3) + h * (((i + j) % 2) ? 0.3 : -0.3), 0.05, 1);
  ctx.save(); ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(cx, cy, 130, 165, 0, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.clip();
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    ctx.fillStyle = C.cyan; ctx.globalAlpha = img(i, j, 0) * A(k, 0, 0.3); ctx.fillRect(cx - 150 + i * s0 + 2, cy - 150 + j * s0 + 2, s0 - 4, s0 - 4);
  }
  const pk = A(k, 0, 0.3);
  if (pk > 0) { ctx.globalAlpha = pk; ctx.fillStyle = C.gold; ctx.fillRect(cx - 150 + 3 * s0 + 2, cy - 150 + 1 * s0 + 2, s0 - 4, s0 - 4); }
  ctx.globalAlpha = 0.5; ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
  for (let i = 0; i <= g; i++) { ctx.beginPath(); ctx.moveTo(cx - 150 + i * s0, cy - 170); ctx.lineTo(cx - 150 + i * s0, cy + 170); ctx.moveTo(cx - 150, cy - 150 + i * s0); ctx.lineTo(cx + 150, cy - 150 + i * s0); ctx.stroke(); }
  ctx.restore();
  // 旋转的射线扇；中间那条加粗
  const th = 0.35 * t, src = [cx + Math.cos(th) * (R - 23), cy + Math.sin(th) * (R - 23)];
  let mid = null;
  for (let i = -4; i <= 4; i++) {
    const ph = th + Math.PI + i * 0.11, dst = [cx + Math.cos(ph) * (R - 23), cy + Math.sin(ph) * (R - 23)];
    const hi = i === 0;
    ctx.save(); ctx.globalAlpha = hi ? 1 : 0.7; ctx.strokeStyle = hi ? C.goldD : C.gold; ctx.lineWidth = hi ? 7 : 3; ctx.beginPath(); ctx.moveTo(src[0], src[1]); ctx.lineTo(dst[0], dst[1]); ctx.stroke(); ctx.restore();
    if (i === 0) mid = [lerp(src[0], dst[0], 0.18), lerp(src[1], dst[1], 0.18)];
  }
  dotAt(src, C.gold, 14);
  callout('ap1-a', '一条 X 光 = 一个方程', 560, 300, mid, A(k, 0));
  callout('ap1-b', '一个小格 = 一个未知数', 560, 400, [cx - 150 + 3.5 * s0, cy - 150 + 1.5 * s0], A(k, 0), C.goldD);
  // 数据不够：三张都符合测量的图 = p + 不同的齐次解
  [0, 1, 2].forEach(n => {
    const a = A(k, 0), x0 = 150 + n * 230, y0 = 500, sz = 150, hh = [-0.6, 0.15, 0.8][n];
    if (a <= 0) return;
    const sel = n === 1 ? A(k, 1.7, 0.3) : 0;
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x0, y0, sz, sz);
    for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) { ctx.fillStyle = C.cyan; ctx.globalAlpha = a * img(i, j, hh); ctx.fillRect(x0 + i * 25 + 1, y0 + j * 25 + 1, 23, 23); }
    ctx.globalAlpha = a; ctx.strokeStyle = sel > 0.5 ? C.gold : C.ink; ctx.lineWidth = sel > 0.5 ? 9 : 5; ctx.strokeRect(x0, y0, sz, sz); ctx.restore();
    put('ap1-t' + n, `$\\mathbf{p}+\\mathbf{h}_${n + 1}$`, { x: x0 + sz / 2, y: y0 + sz + 40, size: 34, color: C.ink, a, anchor: 'c' });
    sfx('ap1-c' + n, '✓', x0 + sz - 8, y0 + 12, 44, C.green, -6, A(k, 0.85, 0.3), 'ding');
  });
  sfx('ap1-s', '挑最合理的一张', 375, 465, 34, C.gold, -4, A(k, 1.7, 0.3));
  appCaption(k, 2.55);
  say(k, [[0, 'CT 扫描：每一条 X 光，就是一个方程']]);
  frame();
}
function app2(t, k) {   // 地震中的楼：楼的晃动 = 跟着地面晃（特解）+ 自己的摆动（齐次解）
  bgManga();
  head('ap2', '', '地震里的高楼');
  const tau = 4 + k * UNIT;
  const xf = tt => 30 * Math.sin(5.2 * tt - 0.5), xh = tt => 26 * Math.exp(-0.18 * tt) * Math.sin(2.1 * tt);
  const gx = 18 * Math.sin(5.2 * tau), top = xf(tau) + xh(tau);
  ctx.save(); ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.fillRect(1020 + gx, 760, 760, 120); ctx.strokeRect(1020 + gx, 760, 760, 120); ctx.restore();
  tone(() => 0.6, 0.3, 12, [1023 + gx, 763, 754, 114], C.mid);
  const bx0 = 1300 + gx, bw = 200, bh = 560, by = 760;
  ctx.save(); ctx.beginPath(); ctx.moveTo(bx0, by); ctx.lineTo(bx0 + bw, by); ctx.lineTo(bx0 + bw + top, by - bh); ctx.lineTo(bx0 + top, by - bh); ctx.closePath();
  ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.stroke(); ctx.clip();
  for (let r = 0; r < 10; r++) for (let c = 0; c < 3; c++) { const yy = by - 40 - r * 52, sh = top * (by - yy) / bh; ctx.fillStyle = C.cyan; ctx.globalAlpha = 0.6; ctx.fillRect(bx0 + 25 + c * 58 + sh, yy - 30, 36, 30); }
  ctx.restore();
  sfx('ap2-s', '轰隆隆', 1660, 700, 54, C.gold, -8, A(k, 0, 0.3), 'rumble');
  // 左边三条波形：同一时刻的值，和右边楼顶的偏移对得上
  const plots = [[xf, C.gold, C.goldD, `$${P_('x_p(t)')}$ 跟着地面晃`, 0], [xh, C.cyan, C.cyanD, `$${V_('x_h(t)')}$ 自己的摆动`, 0], [tt => xf(tt) + xh(tt), C.mid, C.ink, `$x(t) = ${P_('x_p')} + ${V_('x_h')}$`, 0.85]];
  plots.forEach(([fn, c1, c2, lab, k0], i) => {
    const a = A(k, k0), y0 = 330 + i * 150, X0 = 130, X1 = 860;
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a * 0.5; ctx.strokeStyle = C.ink2; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X0, y0); ctx.lineTo(X1, y0); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.ink; ctx.lineWidth = 9; ctx.lineJoin = 'round'; ctx.beginPath();
    for (let x = X0; x <= X1; x += 4) { const tt = tau - (X1 - x) / 160; const v = tt < 0 ? 0 : fn(tt); x === X0 ? ctx.moveTo(x, y0 - v * 1.4) : ctx.lineTo(x, y0 - v * 1.4); }
    ctx.stroke(); ctx.strokeStyle = c1; ctx.lineWidth = 5; ctx.stroke(); ctx.restore();
    dotAt([X1, y0 - fn(tau) * 1.4], c1, 8, a);
    put('ap2-l' + i, lab, { x: X0, y: y0 - 72, size: 32, weight: 700, color: C.ink, a, extra: LB });
  });
  appCaption(k, 2.55);
  say(k, [[0, '地震里的高楼：晃动 = 特解 + 齐次解']]);
  frame();
}
function app3(t, k) {   // 一个街区的车流：x = p + t(1,1,1,1)
  bgManga();
  head('ap3', '', '城市路网的车流');
  const X0 = 1160, Y0 = 290, Wd = 470;
  const corners = [[X0, Y0], [X0 + Wd, Y0], [X0 + Wd, Y0 + Wd], [X0, Y0 + Wd]];
  ctx.save(); ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.fillRect(X0 + 40, Y0 + 40, Wd - 80, Wd - 80); ctx.strokeRect(X0 + 40, Y0 + 40, Wd - 80, Wd - 80); ctx.restore();
  tone(() => 0.5, 0.28, 12, [X0 + 43, Y0 + 43, Wd - 86, Wd - 86], C.mid);
  [[[X0 - 170, Y0], [X0, Y0]], [[X0 + Wd, Y0], [X0 + Wd + 150, Y0]], [[X0 + Wd, Y0 + Wd + 150], [X0 + Wd, Y0 + Wd]], [[X0, Y0 + Wd], [X0, Y0 + Wd + 150]]]
    .forEach(([p, q]) => arrow(p, q, '#FFFFFF', 7, 0.9));
  const glow = A(k, 0.85, 0.3);
  for (let i = 0; i < 4; i++) celLine(corners[i], corners[(i + 1) % 4], 12 + 6 * glow, glow > 0.5 ? C.cyan : C.gold);
  for (let c = 0; c < 10; c++) {
    const u = ((t * 0.09 + c / 10) % 1) * 4, i = Math.floor(u), f = u - i, p = corners[i], q = corners[(i + 1) % 4];
    dotAt([lerp(p[0], q[0], f), lerp(p[1], q[1], f)], glow > 0.5 ? C.gold : C.cyan, 9 + 3 * glow);
  }
  corners.forEach(p => dotAt(p, '#FFFFFF', 14));
  put('ap3-x1', '$x_1$', { x: X0 + Wd / 2, y: Y0 - 40, size: 36, color: C.ink, anchor: 'c', extra: LB });
  put('ap3-x2', '$x_2$', { x: X0 + Wd + 45, y: Y0 + Wd / 2, size: 36, color: C.ink, anchor: 'c', extra: LB });
  put('ap3-x3', '$x_3$', { x: X0 + Wd / 2, y: Y0 + Wd + 40, size: 36, color: C.ink, anchor: 'c', extra: LB });
  put('ap3-x4', '$x_4$', { x: X0 - 45, y: Y0 + Wd / 2, size: 36, color: C.ink, anchor: 'c', extra: LB });
  sfx('ap3-io', '进 = 出', X0 - 120, Y0 - 70, 38, C.gold, -5, A(k, 0, 0.3));
  // 左边：公式和图对应起来
  const np = put('ap3-f1', `$\\mathbf{x} = ${P_('\\mathbf{p}')}$`, { x: 140, y: 440, size: 64, color: C.ink, a: A(k, 0) });
  put('ap3-f1l', '一种行得通的车流', { x: 140 + sizeOf(np)[0] - 24, y: 530, size: 30, weight: 700, color: C.goldD, a: A(k, 0), anchor: 'c' });
  const w1 = sizeOf(np)[0];
  const nt = put('ap3-f2', `$+\\ ${T_('t')}\\,${V_('(1,1,1,1)')}$`, { x: 140 + w1 + 16, y: 440, size: 64, color: C.ink, a: A(k, 0.85), extra: clipX(RV(k, 0.85, 0.5)) });
  put('ap3-f2l', '绕着街区转圈的车', { x: 140 + w1 + 16 + sizeOf(nt)[0] / 2 + 40, y: 590, size: 30, weight: 700, color: C.cyanD, a: A(k, 0.85), anchor: 'c' });
  appCaption(k, 2.55);
  say(k, [[0, '城市车流：绕圈的那部分车流，就是齐次解']]);
  frame();
}

// ════════════════════════════════════════════════════════════════
const SCENES = { homog, hook, title, motive, card1, elim, read, line3d, card2, def, card3, readVec, plane, card4, nonhom, elim2, read2, shift3d, theorem, proof, counter, example, learned, app1, app2, app3 };
window.DUR = DUR;
const LEAD = 0.07;   // 画面整体比拍点提前一点点，看起来更“卡”
// ── 换幕：背景和外框不动；左半边的东西往左飞走、右半边的往右飞走、知识点小标题往上飞；新一幕反过来飞进来。
//    CONT 里的镜头和上一幕画面连着（同样的方程/矩阵在同一个位置），直接接上，不飞。
const TX = 0.55;
const CONT = new Set(['elim', 'elim2', 'read', 'read2']);   // read/read2：行变换做完整块上移，直接接上（Ethan 12-14）
const FADE = new Set(['hook>title', 'title>homog']);   // 这两处换场用淡出淡入（经过深色），不用飞
const fadeEl = (() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;background:#141519;pointer-events:none;opacity:0;'; document.getElementById('wrap').appendChild(d); return d; })();
const NOPANEL = new Set(['hook', 'title', 'line3d', 'shift3d', 'plane']);
const KPOF = { homog: 1, elim: 1, read: 1, line3d: 2, plane: 3, nonhom: 4, elim2: 4, read2: 4, shift3d: 4 };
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
// 预热：先把全片每半秒画一遍，公式排版都进缓存、节点都建好，播放到换幕时不会因为临时排版而卡一下
if (!REC) for (let t = 0; t < DUR; t += 0.5) window.render(t);
window.render(0);
window.READY = true;
