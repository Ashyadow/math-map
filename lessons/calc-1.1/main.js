import { DUR, SHOTS, UNIT, BEAT, CONTENT_END } from './timeline.js';
import { BEATMAP } from './beatmap.js';
import { seg, lerp, clamp, ease, glide, stageSize, setupCanvas, camera3d, loadFonts } from './motion.js';
import katex from '../_shared/katex/katex.mjs';

const { W, H } = stageSize();
const S = W / 1920;
document.getElementById('wrap').style.transform = `scale(${S})`;
window.__FAST = /[?&](fast|rec)=1/.test(location.search);   // 扫描卡点/音效时不真画，快很多
function mkCtx(id) {
  const cv = document.getElementById(id), c = setupCanvas(cv, 1920, 1080), dpr = (window.devicePixelRatio || 1) * S;
  if (window.__FAST) { cv.width = cv.height = 8; return c; } cv.width = 1920 * dpr; cv.height = 1080 * dpr; c.setTransform(dpr, 0, 0, dpr, 0, 0); return c;
}
// 两层：底层（画布 c + 文字 dom）放讲解内容；顶层（画布 c2 + 文字 dom2）放弹出的框和框里的字，
// 所以弹框一定盖住底层的公式和符号。
const ctx1 = mkCtx('c'), ctx2 = mkCtx('c2');
// 背景层（纸面 + 标准大框）和外框层单独画：换幕时只有内容飞走，背景和外框不动
const ctxFr = mkCtx('cfr');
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
// ── 配色：76A 樱枝·芙宁娜浅色。amb = 自变量 x（宝蓝），crimD = 函数值（金棕），crim = 曲线（深墨蓝），u = 换元（青），ink = 正文，ink2 = 次要字，paper = 浅底色块，red = 错误/划掉
const C = {
  paper: '#F1F7FD', panel: '#F1F7FD', ink: '#1F2A5C', ink2: '#5F6C96', amb: '#3F4FB8', crim: '#1F2A5C', crimD: '#94630B', u: '#0B7F8C', glow: 'rgba(0,0,0,0)', axis: 'rgba(31,42,92,.68)',
  tone: '#7C88AE', mid: '#3F4FB8', midL: '#C9DAF1', line: '#93A6D2', trim: '#3F4FB8', gold: '#94630B', cyan: '#94630B', orangeD: '#94630B', orange: '#1F2A5C', goldD: '#3F4FB8', cyanD: '#94630B', violetD: '#94630B', green: '#1D8A63', red: '#C23B4B', term: '#1D6FC0',
};
const HALO = 'text-shadow:0 0 5px #E3F0FA,0 0 10px #E3F0FA;';
// ── 旧画风（黑底）的颜色字面量自动换成浅底能看清的颜色：画布、公式、文字都走这里。浅底上的白色块请写 C.paper，别写 #FFFFFF。
const INKC = '31,42,92', OLD = { 'ffffff': C.ink, 'fff': C.ink, 'ffe3dc': C.ink, 'ffd9d2': '#5B7FD0', 'fff2f0': C.ink, '26060e': C.paper, '1a050b': C.paper, '1c050c': C.paper, '0e0205': C.paper, '8fc7ff': C.u, 'bfa0a4': C.ink2, 'a06570': C.tone, '8a5560': C.tone, '6b3a44': C.line, 'ffc065': C.amb, 'ff8b95': C.crimD, 'ff5168': C.crim, '7fe3c4': C.green, '7a3a46': C.line };
const OLDA = { '255,232,230': INKC, '255,242,240': INKC, '255,200,200': INKC, '255,255,255': INKC, '255,192,101': '63,79,184', '255,139,149': '148,99,11', '255,81,104': INKC, '255,120,90': INKC, '143,199,255': '11,127,140', '30,6,13': '241,247,253', '8,1,4': '241,247,253' };
const LIGHTC = new Map();
function light(c) { if (typeof c !== 'string') return c; let r = LIGHTC.get(c); if (r === undefined) { r = c.replace(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, (m, h) => OLD[h.toLowerCase()] || m).replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g, (m, a, b, d) => OLDA[`${a},${b},${d}`] ? m.slice(0, m.indexOf('(') + 1) + OLDA[`${a},${b},${d}`] : m); if (LIGHTC.size > 5000) LIGHTC.clear(); LIGHTC.set(c, r); } return r; }
for (const c of [ctx1, ctx2]) {
  for (const p of ['strokeStyle', 'fillStyle']) { const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, p); Object.defineProperty(c, p, { get() { return d.get.call(this); }, set(v) { d.set.call(this, light(v)); } }); }
  Object.defineProperty(c, 'shadowBlur', { get: () => 0, set() {} });   // 浅底不要发光
}
/** 字号统一缩小（Ethan：字太大）：44 以下不变，再大的只留 62%：98 → 77，72 → 61，60 → 54 */
const FS = z => z <= 44 ? z : 44 + (z - 44) * 0.62;
// ── DOM 文字：每帧按 key 复用节点
const doms = { 1: document.getElementById('dom'), 2: document.getElementById('dom2') };
const nodes = new Map(); let used = new Set();
const texCache = new Map();
const tex = (s, display = false) => { const k = s + display; if (!texCache.has(k)) texCache.set(k, katex.renderToString(s, { throwOnError: false, displayMode: display, trust: true, strict: false })); return texCache.get(k); };
/** 放一段文字/公式。$...$ 按 KaTeX 排。raw：字号照写的用，不缩小。k + o：以 o 为中心整体缩放（弹框出现时字跟着框一起缩放） */
function put(key, html, { x, y, size = 44, color = C.ink, weight = 500, a = 1, anchor = 'l', dy = 0, extra = '', layer, k, o, rot = 0, at, raw } = {}) {
  if (!(a > 0.001)) return null;
  const lay = layer ?? LAYER;
  html = light(html); color = light(color); if (extra) extra = light(extra); if (!raw) size = FS(size);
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
  n._x = x; n._y = y; n._anc = anchor; n._at = at;   // at：贴着画布上哪个点（换幕时跟那个物体一起飞）
  n.style.cssText = `left:${x}px;top:${y}px;font-size:${size}px;color:${color};font-weight:${weight};opacity:${a};transform:${tr};display:block;${extra}`;
  return n;
}
// ── 代入：公式里用 \htmlClass{类名}{...} 标出“格子”，可以查到它在画面上的位置
const wrapEl = document.getElementById('wrap');
function toStage(r) { const w = wrapEl.getBoundingClientRect(), sc = w.width / 1920; return [(r.left + r.width / 2 - w.left) / sc, (r.top + r.height / 2 - w.top) / sc]; }
const TOUCHED = new Set();   // 被动过透明度/显隐的格子：每帧开头恢复原样，拖进度条跳着看也不会缺字
const untouch = () => { for (const e of TOUCHED) { e.style.visibility = ''; e.style.opacity = ''; } TOUCHED.clear(); };
function slots(key, cls) { const n = nodes.get(key); if (!n || !used.has(key)) return []; return [...n.getElementsByClassName('s-' + cls)].map(el => { TOUCHED.add(el); const r = el.getBoundingClientRect(), [x, y] = toStage(r), sc = wrapEl.getBoundingClientRect().width / 1920; return { el, x, y, w: r.width / sc, h: r.height / sc }; }); }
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

const hsh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// ════════════════════════════════════════════════════════════════
// 通用：按“慢单位”计时（k = 本镜头内第几个单位）
// 变化都从拍点开始，动作短而利落（顿挫感）
const A = (k, k0, d = 0.8) => { const s = Q(k0); if (k0 > 0) cue('ev' + CURSHOT + k0, 'pop', k >= s && k < s + 0.3); return ease.outCubic(seg(k, s, s + Math.min(d, 0.4))); };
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
  const e = ease.inOutCubic(u), n = Math.max(T.length, S.length), s0 = FS(o.size ?? 46);
  // 放一个飞行节点：先按当前字号放一次量出“节点中心 → 字形中心”的偏移，再按字形中心放到位
  const fly = (kk, tx, size, color, a, gx, gy) => {
    const html = '$' + hc('fly', tx) + '$', n1 = put(kk, html, { x: 0, y: 0, size, color, anchor: 'c', layer: 1, raw: true }); if (!n1) return null;
    const g = n1.getElementsByClassName('s-fly')[0], [fx, fy] = toStage(g.getBoundingClientRect()), [nx, ny] = toStage(n1.getBoundingClientRect());
    const off = [fx - nx, fy - ny];
    if (gx !== undefined) { if (a > 0.001) put(kk, html, { x: gx - off[0], y: gy - off[1], size, color, anchor: 'c', layer: 1, a, raw: true }); else hide(kk); }
    return { off, g };
  };
  for (let i = 0; i < n; i++) {
    const t = T[i < T.length ? i : 0], p = S[i % S.length], tx = Array.isArray(texes) ? texes[i % texes.length] : texes;
    const ft = o.fromTex ? (Array.isArray(o.fromTex) ? o.fromTex[i % o.fromTex.length] : o.fromTex) : tx;   // 起飞时的样子（默认就是目标的字）
    const kk = `${key}~${cls}${i}`, toC = glyphColor(t.el), fromC = light(o.from ?? o.color ?? toC);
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
/** 术语：亮蓝粗体 */
const TM = s => `<span style="color:${C.term};font-weight:900">${s}</span>`;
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
  if (cur) put('sub', cur, { x: 960, y: 1000, size: 44, weight: 500, color: C.ink, anchor: 'c', layer: 2, extra: HALO });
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
  put('kph', `<span style="color:${C.orangeD}">${EPNO}.${m[1]}</span>&nbsp;&nbsp;${zh}&nbsp;&nbsp;<span style="color:${C.ink2};font-weight:500;font-size:0.78em">${en}</span>`, { x: 80, y: 66, size: 40, weight: 500, color: C.ink, a, layer: 2 });
}
// ════════════════════════════════════════════════════════════════
// 画风：76A“樱枝”（芙宁娜浅色）。银白到冰蓝的渐变底，宝蓝花枝只在右上角、左下角，两侧几片慢慢落的花瓣；中间留空。
// VDEF / VGR / EP_VIEW 是旧画风（粒子时空）的背景参数，现在不起作用，留着是为了旧的 src_ep.js 不报错。
const VDEF = { wx: 960, hz: 650, amp: 0.75, dim: 1, sh: [960, 420, 700, 260] };
const VGR = { wx: 1260, hz: 455, amp: 1, sh: [400, 520, 460, 280] };
const SAKURA = (() => {
  const TAU = Math.PI * 2; let sd = 7; const R = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; }, rr = (a, b) => a + (b - a) * R();
  const flower = (c, x, y, r, a) => {
    for (let i = 0; i < 5; i++) { c.save(); c.translate(x, y); c.rotate(a + i * TAU / 5); const g = c.createLinearGradient(0, 0, 0, -r); g.addColorStop(0, '#3F4FB8'); g.addColorStop(.5, '#6F8FDC'); g.addColorStop(1, '#A9D4F0'); c.fillStyle = g;
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(-r * .62, -r * .35, -r * .42, -r * 1.02, -r * .08, -r * .98); c.lineTo(0, -r * .88); c.lineTo(r * .08, -r * .98); c.bezierCurveTo(r * .42, -r * 1.02, r * .62, -r * .35, 0, 0); c.fill(); c.restore(); }
    for (let i = 0; i < 7; i++) { const t = i * TAU / 7 + a, p = [x + Math.cos(t) * r * .34, y + Math.sin(t) * r * .34]; c.strokeStyle = '#EEF2F7'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y); c.lineTo(...p); c.stroke(); c.fillStyle = '#D9B04E'; c.beginPath(); c.arc(...p, 1.8, 0, TAU); c.fill(); }
  };
  const BR = [[[1960, 30], [1850, 58], [1750, 62], [1650, 46], [1550, 58], [1470, 38]], [[-30, 1010], [60, 985], [150, 990], [230, 1018], [310, 1012]]]
    .map(P => ({ P, F: P.slice(1).flatMap(p => [0, 1, 2].map(() => [p[0] + rr(-46, 46), p[1] + rr(-34, 34), rr(19, 31), rr(0, 6)])) }));
  /** 画两条花枝（1920×1080 坐标）；which：0 右上、1 左下 */
  const branch = (c, which) => { const { P, F } = BR[which]; c.save(); c.strokeStyle = '#2B3A78'; c.lineCap = 'round'; for (let i = 0; i < P.length - 1; i++) { c.lineWidth = 9 - 6.5 * i / P.length; c.beginPath(); c.moveTo(...P[i]); c.lineTo(...P[i + 1]); c.stroke(); } F.forEach(f => flower(c, ...f)); c.restore(); };
  const paint = c => {   // 底色逐像素算，加一点抖动，渐变不出色带
    const cv = c.canvas, w = cv.width, h = cv.height, im = c.createImageData(w, h), d = im.data, A = [241, 244, 249], Z = [191, 221, 242]; let s = 1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const X = x * 1920 / w, Y = y * 1080 / h, e = clamp((Y + .25 * (960 - X)) / 1080, 0, 1), u = e * e * (3 - 2 * e), g = 10.2 * Math.exp(-Math.hypot((X - 900) / 800, (Y - 480) / 420)); s = (s * 16807) % 2147483647; const n = s / 2147483647 - .5;
      d[i] = A[0] + (Z[0] - A[0]) * u + g + n; d[i + 1] = A[1] + (Z[1] - A[1]) * u + g + n; d[i + 2] = A[2] + (Z[2] - A[2]) * u + g + n; d[i + 3] = 255; }
    c.putImageData(im, 0, 0); c.setTransform(w / 1920, 0, 0, h / 1080, 0, 0); branch(c, 0); branch(c, 1);
  };
  // 两侧的花瓣：[横坐标, 起始高度, 初始角度, 每秒落多少像素, 左右摆幅, 大小]
  const PET = [[26, 360, .9, 13, 10, 1], [44, 720, 2.4, 10, 9, .85], [1862, 560, .5, 12, 16, 1], [1888, 240, 1.7, 9, 12, .8]];
  const petals = (c, t) => { c.clearRect(0, 0, 1920, 1080); for (const [x, y0, a, v, amp, z] of PET) { const y = (y0 + v * t - 130 + 1e4 * 780) % 780 + 130, al = clamp((y - 130) / 80, 0, 1) * clamp((910 - y) / 80, 0, 1); c.save(); c.globalAlpha = .85 * al; c.translate(x + amp * Math.sin(t * .35 + a * 3), y); c.rotate(a + .5 * Math.sin(t * .27 + a)); c.fillStyle = '#7FA6E2'; c.beginPath(); c.ellipse(0, 0, 13 * z, 7 * z * (.7 + .3 * Math.cos(t * .4 + a)), 0, 0, TAU); c.fill(); c.restore(); } };
  return { branch, paint, petals, flower };
})();
{ if (!window.__FAST) SAKURA.paint(mkCtx('cbg')); }
const ctxPt = mkCtx('cbl');
/** 背景：花枝不动，只有两侧的花瓣慢慢落 */
function drawBg(t) { SAKURA.petals(ctxPt, t); }

// ── 前景通用
const X_ = s => col(C.amb, s), Y_ = s => col(C.crimD, s), U_ = s => col(C.u, s);          // 自变量 = 宝蓝，函数值 = 金棕，换元的 u = 青（全系列不变）
const TXK = 0.55 / UNIT;
const SL = (key, cls, i = 0) => { const s = slots(key, cls)[i]; return s ? [s.x, s.y] : null; };
const GL = (k, k0, d) => { const s = Q(k0); GAP(k0, 0, d); return ease.inOutCubic(seg(k, s, s + d)); };
const FA = (k, k0, d = FD) => ease.inOutCubic(seg(k, Q(k0) - d, Q(k0) - d * 0.35));
const KLEN = s => (s.t1 - s.t0) / UNIT;
const show = (key, cls, a) => slots(key, cls).forEach(t => { t.el.style.visibility = a > 0 ? 'visible' : 'hidden'; t.el.style.opacity = a; });
let LDX = 0;   // 画面连着的幕：左栏文字自己滑进滑出
const pl = (key, h, o) => put(key, h, { ...o, x: o.x + LDX });
const slide = (k, s, inn = true, out = true) => { LDX = (inn ? -1100 * (1 - ease.outCubic(seg(k, 0, TXK))) : 0) + (out ? -1100 * ease.inCubic(seg(k, KLEN(s) - TXK, KLEN(s))) : 0); };
function kp(k, s, no, inn = false, out = false) {
  head('kp', '— ' + EPNO + '.' + no, '');
  const dy = (inn ? -170 * (1 - ease.outCubic(seg(k, 0, TXK))) : 0) + (out ? -170 * ease.inCubic(seg(k, KLEN(s) - TXK, KLEN(s))) : 0);
  const n = nodes.get('kph'); if (n && dy) n.style.transform = `translate(0,${dy}px) ` + n.style.transform;
}
/** 快速卡点：spec = [[几拍, 每拍几下], …]。返回 u（连续步数）、i（已经跳了几下）、n（总步数）、on（还在跳）
 *  132 BPM：每拍 4 下 ≈ 9 次/秒，8 下 ≈ 18，16 下 ≈ 35，24 下 ≈ 53。时刻记进 __ROLLS，音效按它逐下放。
 *  只用在“无限接近”的地方；试一两个数不要用。最后一档每拍 ≥16 下时，跳完自动接一声很响的“叮”（ding:false 关掉）。 */
const RSTEPS = spec => spec.reduce((a, [b, r]) => a + b * r, 0), RBEATS = spec => spec.reduce((a, [b]) => a + b, 0);
window.__ROLLS = {};
function roll(k, k0, spec, raw = false, { ding = spec.at(-1)[1] >= 16 } = {}) {
  const s = raw ? k0 : Q(k0); if (!raw) GAP(k0, 0, RBEATS(spec) * B);
  let b = (k - s) / B, u = 0, n = RSTEPS(spec);
  for (const [bt, r] of spec) { const q = clamp(b, 0, bt); u += q * r; b -= bt; if (b <= 0) break; }
  if (!REC && !QUIET) { const id = CURSHOT + k0; if (!window.__ROLLS[id]) { const T = []; let b0 = 0; for (const [bt, r] of spec) { for (let i = 0; i < bt * r; i++) T.push([+(shot(CURSHOT).t0 + (s + (b0 + i / r) * B) * UNIT).toFixed(4), r]); b0 += bt; } if (ding) T.push([+(shot(CURSHOT).t0 + (s + b0 * B) * UNIT).toFixed(4), 0]); window.__ROLLS[id] = T; } }
  return { u, i: k < s ? 0 : Math.min(n, Math.floor(u + 1e-6) + 1), n, on: k >= s && u < n, p: u / n, s, e: s + RBEATS(spec) * B };
}
const DIVE = [[2, 2], [2, 4], [2, 8], [2, 16], [2, 24]], DIVES = [[1, 2], [1, 4], [2, 8], [2, 16], [2, 24]];
/** 小数：最多留两位有效数字，前面的 0 全写出来 */
function dec(d, sig = 2) { if (d >= 0.1) return String(+d.toFixed(sig)); const e = Math.floor(Math.log10(d)), m = Math.round(d / 10 ** (e - sig + 1)); const mm = m >= 10 ** sig ? 10 ** (sig - 1) : m, ee = m >= 10 ** sig ? e + 1 : e; return '0.' + '0'.repeat(-ee - 1) + mm; }

/** 线宽统一变细（Ethan：不要粗线）：写 6 画 3.4，写 2.5 画 1.6；16 以上当色块，不变 */
const LW = w => w > 16 || w < 0.7 ? w : 0.5 * w + 0.35;
function seg2(p, q, colr, w, a = 1, dash) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = dash ? Math.max(2, LW(w)) : LW(w); ctx.lineCap = dash ? 'round' : 'butt'; if (dash) ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }
function glow(p, r, colr, a = 1) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = Math.min(1, a); ctx.fillStyle = colr; ctx.beginPath(); ctx.arc(p[0], p[1], r * 0.72, 0, 6.2832); ctx.fill(); ctx.restore(); }
function ring(p, r, a = 1, w = 4) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = Math.min(1, a); ctx.fillStyle = '#F6FAFE'; ctx.strokeStyle = C.crim; ctx.lineWidth = LW(w) + 0.4; ctx.beginPath(); ctx.arc(p[0], p[1], r * 0.68, 0, 6.2832); ctx.fill(); ctx.stroke(); ctx.restore(); }
// 坐标图：洞永远在 (HX, HY)；放大时以洞为中心
const GR = { hx: 1260, hy: 390, sx: 410, sy: 230, x0: 1, y0: 2, box: [850, 150, 1800, 852], xr: 2.3, yr: 3.02 };
const PT = (g, x, y, z = 1) => [g.hx + (x - g.x0) * g.sx * z, g.hy - (y - g.y0) * g.sy * z];
/** 换镜头：以 (cx, cy) 为中心放大 z 倍，中心放到屏幕 (hx, hy)；返回新图，线宽和字号不变 */
const view = (g, { cx = g.x0, cy = g.y0, z = 1, zy = z, hx = PT(g, cx, cy)[0], hy = PT(g, cx, cy)[1] } = {}) => (z = Math.min(z, 1e9), zy = Math.min(zy, 1e9), {   // 超过 10⁹ 倍双精度就不够了，封顶
   ...g, x0: cx, y0: cy, sx: g.sx * z, sy: g.sy * zy, hx, hy, zoomed: z > 1.001 || zy > 1.001 || g.zoomed });
/** 按“坐标范围 + 屏幕方框”造一张图：mkG({ x:[-1,3], y:[0,4], box:[左,上,右,下] })；几张图上下叠放时 x 范围和左右边相同就对齐 */
function mkG({ x, y, box, xr, yr, eq }) { let [l, t, r, b] = box, sx = (r - l) / (x[1] - x[0]), sy = (b - t) / (y[1] - y[0]); if (eq) { const s = Math.min(sx, sy), cx = (l + r) / 2, cy = (t + b) / 2; sx = sy = s; l = cx - s * (x[1] - x[0]) / 2; r = 2 * cx - l; t = cy - s * (y[1] - y[0]) / 2; b = 2 * cy - t; box = [l, t, r, b]; } return { hx: l - x[0] * sx, hy: b + y[0] * sy, sx, sy, x0: 0, y0: 0, box, xr: xr ?? x[1], yr: yr ?? y[1], x, y }; }
const UNPT = (g, px, py) => [g.x0 + (px - g.hx) / g.sx, g.y0 - (py - g.hy) / g.sy];
const nice = d => { const e = 10 ** Math.floor(Math.log10(d)), m = d / e; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e; };
const fmtN = (v, st = 1) => String(+v.toFixed(Math.max(0, Math.min(12, -Math.floor(Math.log10(st) + 1e-9)))));
/** 坐标轴。xt/yt：刻度数组（数，或 [数, 'TeX']）；'auto' = 按当前放大倍数自动选刻度。轴不在画面里时，刻度贴在方框边上。gr：画出来的进度 0–1 */
function axes(g, a = 1, { xt = [], yt = [], xl = 'x', yl = 'f(x)', key = 'ax', gr = 1, size = 40, dyx = 44, yc = Y_ } = {}) {
  if (a <= 0.001) return;
  const [bx0, by0, bx1, by1] = g.box, O = PT(g, 0, 0), AX = C.axis;
  const inX = O[1] >= by0 && O[1] <= by1 + 2, inY = O[0] >= bx0 - 2 && O[0] <= bx1, oy = inX ? O[1] : by1, ox = inY ? O[0] : bx0;
  const L = g.zoomed || g.x ? bx0 : O[0] - 32, Rr = g.zoomed ? bx1 : Math.min(bx1, PT(g, g.xr, 0)[0]), Tt = g.zoomed ? by0 : Math.max(by0, PT(g, 0, g.yr)[1]), Bt = g.zoomed || g.y ? by1 : O[1] + 32;
  const ex = lerp(Math.max(L, ox), Rr, gr), ey = lerp(Math.min(Bt, oy), Tt, gr), hd = (x, y, r) => { ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.rotate(r); ctx.strokeStyle = AX; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-14, -9); ctx.lineTo(0, 0); ctx.lineTo(-14, 9); ctx.stroke(); ctx.restore(); };
  if (inX) { seg2([L, oy], [ex - 4, oy], AX, 2.5, a); hd(ex, oy, 0); } if (inY) { seg2([ox, Bt], [ox, ey + 4], AX, 2.5, a); hd(ox, ey, -Math.PI / 2); }
  const at = (t, i) => { if (t !== 'auto') return t; const s = i ? g.sy : g.sx, st0 = nice((i ? 95 : 150) / s), st = i ? st0 : nice(Math.max(150, 26 * (3 + Math.max(0, -Math.floor(Math.log10(st0))))) / s), lo = i ? UNPT(g, 0, by1)[1] : UNPT(g, bx0, 0)[0], hi = i ? UNPT(g, 0, by0)[1] : UNPT(g, bx1, 0)[0], o = []; for (let n = 0, v0 = Math.ceil(lo / st) * st; n < 40 && v0 + n * st < hi; n++) { const v = v0 + n * st; if (Math.abs(v) > st / 2) o.push([v, fmtN(v, st)]); } return o; };
  at(xt, 0).forEach((e, i) => { const [v, s] = Array.isArray(e) ? e : [e, e], x = PT(g, v, 0)[0]; if (x > ex - 20 || x < bx0) return; seg2([x, oy - 8], [x, oy + 8], AX, 2.5, a); put(key + 'x' + i, `$${hc('t', X_(s))}$`, { x, y: oy + dyx, size, a, anchor: 'c', extra: HALO, at: [x, oy] }); });
  at(yt, 1).forEach((e, i) => { const [v, s] = Array.isArray(e) ? e : [e, e], y = PT(g, 0, v)[1]; if (y < ey + 14 || y > by1) return; seg2([ox - 8, y], [ox + 8, y], AX, 2.5, a); put(key + 'y' + i, `$${hc('t', yc(s))}$`, { x: ox - 22, y, size, a, anchor: 'r', extra: HALO, at: [ox, y] }); });
  if (inX && xl) put(key + 'xl', `$${X_(xl)}$`, { x: ex + 22, y: oy, size: size + 2, a: a * gr, anchor: 'l', extra: HALO, at: [ex - 4, oy] }); if (inY && yl) put(key + 'yl', `$${yc(yl)}$`, { x: ox + 26, y: ey + 4, size: size + 2, a: a * gr, anchor: 'l', extra: HALO, at: [ox, ey + 6] });
}
/** 曲线：x 从 a 画到 b（white 是旧参数，不起作用） */
function curve(g, f, a, b, { z = 1, al = 1, n = 160, w = 6, white = true, colr = C.crim } = {}) {
  if (al <= 0.001 || Math.abs(b - a) < 1e-12) return;
  const [bx0, by0, bx1, by1] = g.box; ctx.save(); ctx.beginPath(); ctx.rect(bx0, by0 - 8, bx1 - bx0, by1 - by0 + 8); ctx.clip(); ctx.globalAlpha = al; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); let on = false; for (let i = 0; i <= n; i++) { const x = lerp(a, b, i / n), p = PT(g, x, f(x), z); if (p[1] < -3000 || p[1] > 4000) { on = false; continue; } on ? ctx.lineTo(...p) : ctx.moveTo(...p); on = true; }
  ctx.strokeStyle = colr; ctx.lineWidth = LW(w); ctx.stroke(); ctx.restore();
}
/** 从两边往洞里跳的点：第 j 个点离洞 q^j。u = 连续步数；放大倍数让最新的点总在洞边 */
const DQ = 0.62, DK = 5, dz = u => Math.max(1, DQ ** -(u - DK));
function diveDots(g, f, u, i, { z = dz(u), sides = [-1, 1], a = 1, r0 = 11 } = {}) {
  for (const sd of sides) for (let j = Math.max(0, i - 14); j < i; j++) {
    const d = DQ ** j * 0.92, dy = d > 1e-5 ? f(g.x0 + sd * d) - g.y0 : sd * d * (f(g.x0 + 1e-5) - f(g.x0 - 1e-5)) / 2e-5, p = [g.hx + sd * d * g.sx * z, g.hy - dy * g.sy * z]; if (p[0] < g.box[0] || p[0] > g.box[2] || p[1] < g.box[1] || p[1] > g.box[3]) continue;
    const born = clamp(u - j, 0, 1), off = Math.abs(p[0] - g.hx); glow(p, clamp(3.4 + off / 24, 4, r0) * (1 + 0.9 * (1 - born)), C.amb, a);
  }
}
/** 横带 / 竖带（容许的范围）：不涂半透明方块（Ethan 看着乱），只画两条细虚线，再在方框边上标出这一段 */
function hband(g, y, h, a, z = 1, colr = C.crimD) { if (a <= 0.001) return; if (colr === C.crim) colr = C.crimD; const [x0, y0, x1, y1] = g.box, P = PT(g, 0, y + h, z)[1], Z = PT(g, 0, y - h, z)[1], p = Math.max(y0, P), q = Math.min(y1, Z); if (P >= y0) seg2([x0, p], [x1, p], colr, 3, a, [1, 9]); if (Z <= y1) seg2([x0, q], [x1, q], colr, 3, a, [1, 9]); { const o = PT(g, 0, 0)[0], x = o >= x0 && o <= x1 ? o : x0; seg2([x, p], [x, q], colr, 9, a); } }
function vband(g, xa, xb, a, z = 1, colr = C.amb) { if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, P = PT(g, xa, 0, z)[0], Z = PT(g, xb, 0, z)[0], p = clamp(P, x0, x1), q = clamp(Z, x0, x1); if (P >= x0) seg2([p, y0], [p, y1], colr, 3, a, [1, 9]); if (Z <= x1) seg2([q, y0], [q, y1], colr, 3, a, [1, 9]); { const o = PT(g, 0, 0)[1], y = o >= y0 && o <= y1 ? o : y1; seg2([p, y], [q, y], colr, 9, a); } }
// ── 更多通用件（各技能共用）
/** 实心点 / 空心点 / 竖线虚线投影 */
const solid = (g, x, y, a = 1, colr = C.amb, r = 11) => glow(PT(g, x, y), r, colr, a);
const hole = (g, x, y, a = 1, r = 14) => ring(PT(g, x, y), r, a);
function drop(g, x, y, a = 1, { ax = true, ay = true } = {}) { const p = PT(g, x, y), o = PT(g, 0, 0); if (ax) seg2(p, [p[0], clamp(o[1], g.box[1], g.box[3])], C.amb, 2.5, a, [1, 11]); if (ay) seg2(p, [clamp(o[0], g.box[0], g.box[2]), p[1]], C.crimD, 2.5, a, [1, 11]); }
/** 极限的标准演示（Ethan 指定）：曲线上一个点，虚线垂直连到 x 轴和 y 轴，轴上各一个小点。x 由 roll() 一步步推着走 */
function probe(g, x, y, a = 1, r = 12, cy = C.crimD) { if (a <= 0.001) return; const p = PT(g, x, y), o = PT(g, 0, 0), X = [p[0], clamp(o[1], g.box[1], g.box[3])], Y = [clamp(o[0], g.box[0], g.box[2]), p[1]]; seg2(p, X, C.amb, 3, a, [1, 9]); seg2(p, Y, cy, 3, a, [1, 9]); glow(X, 8, C.amb, a); glow(Y, 8, cy, a); glow(p, r, C.crim, a); }
/** 过点 (x, y)、斜率 m 的直线（切线/割线），画满方框或只画左右各 r（坐标单位） */
function lineM(g, x, y, m, a = 1, { colr = C.ink, w = 4.5, r } = {}) { if (a <= 0.001) return; const [l, t, R, b] = g.box, xa = r ? x - r : UNPT(g, l, 0)[0], xb = r ? x + r : UNPT(g, R, 0)[0]; ctx.save(); ctx.beginPath(); ctx.rect(l, t - 8, R - l, b - t + 8); ctx.clip(); ctx.globalAlpha = a; ctx.lineCap = 'round'; ctx.shadowColor = colr; ctx.shadowBlur = 16; ctx.strokeStyle = colr; ctx.lineWidth = LW(w); ctx.beginPath(); ctx.moveTo(...PT(g, xa, y + m * (xa - x))); ctx.lineTo(...PT(g, xb, y + m * (xb - x))); ctx.stroke(); ctx.restore(); }
const secant = (g, f, a0, b0, a = 1, o) => lineM(g, a0, f(a0), (f(b0) - f(a0)) / (b0 - a0), a, o);
/** 两条曲线之间（f 和 h，h 不给就是 x 轴）从 a 到 b 涂色：面积、误差的缝 */
function fillB(g, f, h, a, b, al = 0.3, colr = C.amb, n = 160) { if (al <= 0.001) return; const [l, t, R, bt] = g.box; ctx.save(); ctx.beginPath(); ctx.rect(l, t - 8, R - l, bt - t + 8); ctx.clip(); ctx.globalAlpha = al; ctx.fillStyle = colr; ctx.beginPath(); for (let i = 0; i <= n; i++) { const x = lerp(a, b, i / n); ctx.lineTo(...PT(g, x, f(x))); } for (let i = n; i >= 0; i--) { const x = lerp(a, b, i / n); ctx.lineTo(...PT(g, x, h ? h(x) : 0)); } ctx.closePath(); ctx.fill(); ctx.restore(); }
/** 黎曼和的 n 个长条；at：0 左端点、1 右端点、.5 中点；gr：长出来的进度 */
function bars(g, f, a, b, n, al = 1, { at = 0, colr = C.amb, gr = 1 } = {}) { if (al <= 0.001) return; const d = (b - a) / n; ctx.save(); ctx.globalAlpha = al; ctx.lineWidth = Math.min(1.6, d * g.sx / 6); for (let i = 0; i < n; i++) { const p = PT(g, a + i * d, f(a + (i + at) * d) * gr), q = PT(g, a + (i + 1) * d, 0); ctx.fillStyle = 'rgba(63,79,184,.16)'; ctx.strokeStyle = colr; ctx.fillRect(p[0], Math.min(p[1], q[1]), q[0] - p[0], Math.abs(q[1] - p[1])); if (ctx.lineWidth > 0.5) ctx.strokeRect(p[0], Math.min(p[1], q[1]), q[0] - p[0], Math.abs(q[1] - p[1])); } ctx.restore(); }
/** 参数曲线 (X(t), Y(t))，t 从 a 到 b，可以打圈；不裁剪 */
function paramC(g, X, Y, a, b, al = 1, { colr = C.crim, w = 6, n = 300 } = {}) { if (al <= 0.001 || a === b) return; ctx.save(); ctx.globalAlpha = al; ctx.lineCap = ctx.lineJoin = 'round'; ctx.beginPath(); for (let i = 0; i <= n; i++) { const s = lerp(a, b, i / n); ctx.lineTo(...PT(g, X(s), Y(s))); } ctx.strokeStyle = colr; ctx.lineWidth = LW(w); ctx.stroke(); ctx.restore(); }
/** 箭头：屏幕坐标 p → q */
function arrowS(p, q, colr = C.amb, w = 6, a = 1) { const L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (a <= 0.001 || L < 2) return; const th = Math.atan2(q[1] - p[1], q[0] - p[0]), h = Math.min(20, L * 0.5), e = [q[0] - Math.cos(th) * h * 0.8, q[1] - Math.sin(th) * h * 0.8]; ctx.save(); ctx.globalAlpha = a; ctx.shadowColor = colr; ctx.shadowBlur = 16; ctx.strokeStyle = ctx.fillStyle = colr; ctx.lineWidth = LW(w); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...e); ctx.stroke(); ctx.beginPath(); ctx.moveTo(...q); ctx.lineTo(q[0] - Math.cos(th - 0.42) * h, q[1] - Math.sin(th - 0.42) * h); ctx.lineTo(q[0] - Math.cos(th + 0.42) * h, q[1] - Math.sin(th + 0.42) * h); ctx.fill(); ctx.restore(); }
/** 数轴：水平 numLine({x0,x1,y,lo,hi})，竖直再加 vert:true（这时 x0/x1 是上下端的 y，y 是横坐标）。返回 数→屏幕点 */
function numLine(o, a = 1, { ticks = [], key = 'nl', colr = X_, size = 40 } = {}) {
  const P = v => { const p = lerp(o.x0, o.x1, (v - o.lo) / (o.hi - o.lo)); return o.vert ? [o.y, p] : [p, o.y]; }; if (a <= 0.001) return P;
  const A_ = C.axis, e = 26 * Math.sign(o.x1 - o.x0); seg2(o.vert ? [o.y, o.x0 - e] : [o.x0 - e, o.y], o.vert ? [o.y, o.x1 + e] : [o.x1 + e, o.y], A_, 2.5, a);
  ticks.forEach((t, i) => { const [v, s] = Array.isArray(t) ? t : [t, t], p = P(v); seg2(o.vert ? [p[0] - 9, p[1]] : [p[0], p[1] - 9], o.vert ? [p[0] + 9, p[1]] : [p[0], p[1] + 9], A_, 2.5, a); put(key + i, `$${hc('t', colr(s))}$`, { x: o.vert ? p[0] - 24 : p[0], y: o.vert ? p[1] : p[1] + 46, size, a, anchor: o.vert ? 'r' : 'c', extra: HALO, at: p }); }); return P;
}
/** 数轴或坐标轴上的亮线段（区间） */
function span(p, q, a = 1, colr = C.amb, w = 10) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.shadowColor = colr; ctx.lineWidth = LW(w); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); ctx.restore(); }
/** 高频滚动读数：标签 + 数字，数字左对齐不抖 */
function readout(key, label, val, x, y, a = 1, { size = 60, colr = C.amb, gap = 0 } = {}) { put(key + 'l', label, { x, y, size: size * 0.72, weight: 500, color: C.ink, a, extra: HALO }); const n = nodes.get(key + 'l'), w = gap || (n ? sizeOf(n)[0] : 0) + 28; put(key + 'v', `$${col(colr, val)}$`, { x: x + w, y, size, a, extra: HALO }); }

/** 复制一整行、平移（可缩放）到新位置：从 A = {x,y,size} 到 B，k0 是落地的时刻，飞 d 个单位；原来那行不动 */
function copyTo(k, key, html, A0, B0, k0, { d = FD, color = C.ink, extra = HALO } = {}) {
  GAP(k0, d); const u = ease.inOutCubic(seg(k, Q(k0) - d, Q(k0))); if (u <= 0) return null; const sc = FS(B0.size) / FS(A0.size);
  if (u >= 1) return put(key, html, { x: B0.x, y: B0.y, size: B0.size, color, extra });
  const n = put(key, html, { x: 0, y: 0, size: A0.size, color, extra }), w = sizeOf(n)[0], z = lerp(1, sc, u), x = lerp(A0.x, B0.x, u) - w * (1 - z) / 2, y = lerp(A0.y, B0.y, u);
  return put(key, html, { x, y, size: A0.size, color, extra, k: z, o: [x, y] });
}

/** 标题页：浅底，花枝放大当画框，片名慢慢变大 */
function titleScene(t, k, s) {
  const K = KLEN(s), u = seg(k, 0, K), sc = lerp(0.8, 1.06, ease.outQuad(u)), a = ease.outCubic(seg(k, 0.1, 0.9)), a2 = a * ease.outCubic(seg(k, 0.6, 1.5)), z = lerp(1.75, 1.95, ease.outQuad(u));
  ctx.drawImage(document.getElementById('cbg'), 700, 160, 480, 270, 0, 0, 1920, 1080);   // 盖住小花枝，换成放大的
  ctx.save(); ctx.translate(1920, 0); ctx.scale(z, z); ctx.translate(-1920, 0); SAKURA.branch(ctx, 0); ctx.restore(); ctx.save(); ctx.translate(0, 1080); ctx.scale(z * 0.72, z * 0.72); ctx.translate(0, -1080); SAKURA.branch(ctx, 1); ctx.restore();
  put('tt-f1', EPZH + EPWEL + EPNO, { x: 960, y: 500, size: 112, weight: 900, color: 'transparent', anchor: 'c' }); hide('tt-f1');
  ctx.save(); ctx.translate(960, 540); ctx.scale(sc, sc); ctx.translate(-960, -540); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '500 36px SC'; ctx.letterSpacing = '6px'; ctx.globalAlpha = a; ctx.fillStyle = C.amb; ctx.fillText(EPWEL, 960, 376);
  ctx.font = '900 116px SC'; ctx.letterSpacing = '10px'; ctx.fillStyle = C.crimD; const w1 = ctx.measureText(EPNO + ' ').width, w2 = ctx.measureText(EPZH).width; ctx.textAlign = 'left'; ctx.fillText(EPNO, 960 - (w1 + w2) / 2, 505); ctx.fillStyle = C.ink; ctx.fillText(EPZH, 960 - (w1 + w2) / 2 + w1, 505); ctx.textAlign = 'center';
  ctx.font = '500 40px SC'; ctx.letterSpacing = '8px'; ctx.globalAlpha = a2; ctx.fillStyle = C.ink2; ctx.fillText(EPEN, 960, 628); ctx.restore();
  cue('tt', 'boom', k > 0.05 && k < 0.5); say(k, [[0.3, EPSAY]], true);
}
// ════════════════════════════════════════════════════════════════
// 推导动画（2026-12-25 重做微积分时加的）：式子一步变成下一步时，每一块都从上一行（或图上）真的走过来
/** 一行式子里没有来源的部分（等号、分数线、括号）在飞行后半段跟着淡入；放在 put 的 a 里 */
const FLA = (k, T, d = FD) => ease.inOutCubic(seg(k, Q(T) - d, Q(T) - d * 0.3));
/** flow(k, 来源行, 目标行, 映射, 落地时刻)
 *  映射 = { 目标格子: 来源 }，来源可以是 '格子'、'别的行/格子'、[x, y]（图上一点，用目标的样子飞）、或几个来源的数组（合成一份）。
 *  直接拿页面上的字形来飞，不用再写一遍 TeX；来源的字和目标不一样时，在路中间换字。颜色保持来源的，落地前才变成目标的。 */
function flow(k, src, dst, map, T, { d = FD, arc = 0, quiet = false } = {}) {
  GAP(T, d); const u = seg(k, Q(T) - d, Q(T)), e = ease.inOutCubic(u);
  Object.entries(map).forEach(([dc, from], n) => {
    const D = slots(dst, dc)[0]; if (!D) return;
    D.el.style.visibility = u >= 1 ? 'visible' : 'hidden';
    if (!quiet && !n) cue(`${dst}~${dc}`, 'tick', u >= 1 && k < Q(T) + 0.3);
    if (!(u > 0 && u < 1)) return;
    const list = Array.isArray(from) && typeof from[0] !== 'number' ? from : [from];
    list.forEach((f, i) => {
      let S = null, p; if (Array.isArray(f)) p = { x: f[0], y: f[1] }; else { const [a, b] = f.includes('/') ? f.split('/') : [src, f]; S = p = slots(a, b)[0]; } if (!p) return;
      const kk = `${dst}~${dc}${i}`, x = lerp(p.x, D.x, e), y = lerp(p.y, D.y, e) - arc * Math.sin(Math.PI * e), sD = pxOf(D.el), sS = S ? pxOf(S.el) : sD, cD = glyphColor(D.el), cS = S ? glyphColor(S.el) : cD, same = !S || S.el.textContent === D.el.textContent, fade = i ? 1 - seg(e, 0.6, 0.95) : 1;
      const mi = same ? 1 : ease.outCubic(seg(e, 0.45, 0.62)), mo = same ? 0 : 1 - seg(e, 0.4, 0.55);
      const wS = S ? S.w : D.w;
      ghost(kk, D.el, x, y, lerp(sS, sD, e) * (same ? 1 : lerp(0.8, 1, mi)), cS === cD ? null : mixC(cS, cD, seg(e, 0.6, 1)), mi * fade);
      if (mo) ghost(kk + 's', S.el, x, y, lerp(sS, sD, e), null, mo * fade);
    });
  });
}
/** 把页面上一个字形的替身放到 (x, y)（按中心对齐），字号 size 像素 */
function ghost(key, el, x, y, size, color, a) {
  if (a <= 0.001) return; const c = el.cloneNode(true); c.style.visibility = c.style.opacity = ''; if (color) c.querySelectorAll('[style*="color"]').forEach(n => { n.style.color = 'inherit'; }); if (color) c.style.color = 'inherit';
  const html = `<span class="katex"><span class="katex-html"><span class="katex-base">${c.outerHTML}</span></span></span>`, o = { size, color: color || getComputedStyle(el).color, anchor: 'c', layer: 1, raw: true, extra: HALO };
  const n = put(key, html, { ...o, x: 0, y: 0, a: 0.01 }); if (!n) return; const g = n.querySelector('.katex-base').firstChild, [gx, gy] = toStage(g.getBoundingClientRect());
  put(key, html, { ...o, x: x - gx, y: y - gy, a });
}
/** 约掉：给格子画一道红斜线，字变淡 */
const strike = (key, cl, c, w = 5) => slots(key, cl).forEach(q => { q.el.style.opacity = 1 - 0.65 * c; if (c) seg2([q.x - q.w / 2 - 2, q.y + 22], [q.x - q.w / 2 - 2 + (q.w + 4) * c, q.y - 22], C.red, w); });
/** 斜率的两条边：从 (x0,y0) 横着走到 x1（宝蓝），再竖着走到 y1（金棕）；m1、m2 是画出来的进度 */
function legs(g, x0, y0, x1, y1, m1 = 1, m2 = 1, a = 1) { const p = PT(g, x0, y0), q = PT(g, x1, y0), r = PT(g, x1, y1); if (m1 > 0) seg2(p, [lerp(p[0], q[0], m1), p[1]], C.amb, 7.5, a); if (m2 > 0) seg2(q, [q[0], lerp(q[1], r[1], m2)], C.crimD, 7.5, a); }
/** 图上的标签：贴着 p 点，偏 (dx, dy) */
const tagP = (key, html, p, dx, dy, a = 1, o = {}) => put(key, html, { x: p[0] + dx, y: p[1] + dy, size: 40, a, extra: HALO, at: p, ...o });
/** 两张坐标图之间平滑过渡（方框和坐标范围一起变） */
const mixG = (A0, B0, u) => { if (u <= 0) return A0; if (u >= 1) return B0; const v = (a, b) => a.map((q, i) => lerp(q, b[i], u)); return mkG({ x: v(A0.x, B0.x), y: v(A0.y, B0.y), box: v(A0.box, B0.box) }); };
// 1.1 极限（2026-12-25 重做）。全集只追一个问题：算斜率要两个点，只有一个点，有多陡？
// 颜色：横着走 = 宝蓝，高度 = 金棕，斜率 = 青（图上的线、式子里的 f(x)、极限的 2 都是青）。
const EPNO = '1.1', EPZH = '极限', EPEN = 'Limit', EPWEL = '欢迎来到微积分  Welcome to Calculus', EPSAY = '欢迎来到微积分！今天讲极限';
const KPN = { 1: ['为什么需要极限', 'Why We Need Limits'], 2: ['极限的直观理解与记号', 'The Idea & Notation of a Limit'], 3: ['用化简求极限', 'Finding a Limit by Simplifying'],
  4: ['左极限与右极限', 'One-Sided Limits'], 5: ['极限不存在的三种情形', 'When a Limit Does Not Exist'] };
const S_ = U_, SC = C.u, sq = x => x * x, f = x => x + 1;                      // f(x) = (x²−1)/(x−1)，x ≠ 1
const lf = (key, tex, y, size, a = 1, o = {}) => put(key, tex, { x: 80, y, size, a, extra: HALO, ...o });
const FR = (n, d) => `\\dfrac{${n}}{${d}}`, x_ = X_('x'), en = s => ` <span style="font-size:.62em;color:${C.ink2}">${s}</span>`;
const FDEF = `$${hc('f', S_('f(x)'))} ${hc('e', '=')} ${FR(`${hc('a', Y_('x^2'))} ${hc('m', '-')} ${hc('p', Y_('1'))}`, `${hc('b', X_('x'))} ${hc('n', '-')} ${hc('q', X_('1'))}`)}$`;
const LIM = (sub, r, fn = 'f(x)', nm = 'v') => `$${hc('L', `\\lim\\limits_{${X_(sub)}} ${S_(fn)}`)} ${hc(nm, `= ${hc('r', S_(r))}`)}$`;
const YD = 215;                                                                  // f(x) 的定义固定放在左上角这一行
const DEF = (a = 1) => put('keepF', FDEF, { x: 80, y: YD, size: 80, a, extra: HALO });
const NO = (key, fn, y, a, o = {}) => lf(key, `$\\lim\\limits_{${X_('x \\to 1')}} ${S_(fn)}$ ${TM('不存在')}${en('does not exist')}`, y, 66, a, o);
const lim0 = { w: 8 };
// 两张图：曲线、它的斜率
const G1 = mkG({ x: [-0.3, 2.5], y: [-0.45, 5], box: [900, 165, 1800, 890] }), G1s = mkG({ x: [-0.3, 2.5], y: [-0.45, 5], box: [100, 325, 780, 900] });
const G2 = mkG({ x: [-0.3, 2.4], y: [-0.4, 3.4], box: [1010, 215, 1790, 900] }), GF = mkG({ x: [-0.3, 2.4], y: [-0.4, 3.4], box: [880, 165, 1800, 890] });
const XT = [1, 2], YT = [1, 2, 3];
const sline = (g, x, m, a = 1, y = sq(1), o = {}) => lineM(g, 1, y, m, a, { colr: SC, w: 7, ...o });

// ── 开头：两个点才有斜率。第二个点一路冲过来，最后只剩一个点
const GH = mkG({ x: [-0.6, 2.9], y: [-0.6, 5.2], box: [420, 90, 1500, 760] });
function hook(t, k) {
  const R = roll(k, 3 * B, [[1, 2], [1, 4], [2, 8], [2, 16]], true), g = ease.outCubic(seg(k, 0, 1.6 * B)), d = R.i ? 0.8 ** R.i : 1, x = 1 + (R.i ? Math.max(d, 0) : 1);
  curve(GH, sq, -0.55, lerp(-0.55, 2.27, g), { w: 8 });
  const a1 = seg(k, 1 * B, 1.3 * B), a2 = seg(k, 2 * B, 2.3 * B), gone = seg(k, 9 * B, 9.35 * B); cue('hk1', 'tick', a1 > 0 && a1 < 1); cue('hk2', 'tick', a2 > 0 && a2 < 1);
  sline(GH, x, x + 1, a2 * (1 - gone)); solid(GH, x, sq(x), a2 * (1 - gone), C.amb, 14); solid(GH, 1, 1, a1, C.amb, 14);
  put('hkq', '只剩一个点，还有斜率吗？', { x: 960, y: 850, size: 76, weight: 700, anchor: 'c', a: ease.inOutCubic(seg(k, 9 * B, 10.6 * B)), extra: HALO });
  say(k, [[0, '算斜率，要用两个点'], [4.5 * B, '第二个点，越靠越近'], [9 * B, '最后只剩一个点呢？']], true);
}
const title = titleScene;

// ── 1.1.1 问题：x² 在 1 这一点，有多陡？
const LG = (x, a) => { const p = PT(G1, (1 + x) / 2, 1), q = PT(G1, x, (1 + sq(x)) / 2); return [p, q]; };
function ask(t, k, s) {
  kp(k, s, 1);
  const T = { P: 4, S: 11, B: 17, h: 20.5, v: 24, q: 29, c: 33, avg: 40, far: 44, m1: 48, c1: 51, m2: 55, c2: 58, x: 63, fx: 69, nm: 73 };
  const v1 = GL(k, T.m1, 2), v2 = GL(k, T.m2, 2), v3 = GL(k, T.x, 2.4), b = lerp(lerp(lerp(2, 1.5, v1), 1.1, v2), 1.7, v3), on = A(k, T.B), st = k < Q(T.m1) ? 0 : k < Q(T.m2) ? 1 : k < Q(T.x) ? 2 : 3;
  axes(G1, 1, { xt: [1, ...(st ? [] : [2])], yt: [1, ...(st ? [] : [4])], yl: 'y', gr: ease.outCubic(seg(k, 0.1, 1.4)) }); curve(G1, sq, -0.28, lerp(-0.28, 2.23, ease.inOutCubic(seg(k, 0.3, 2.6))), { w: 8 }); tagP('cv', `$y = ${x_}^2$`, PT(G1, 2.1, sq(2.1)), -190, -20, A(k, 2.4), { size: 46 });
  const mm = b + 1, sa = A(k, T.c); sline(G1, b, mm, sa);
  legs(G1, 1, 1, b, sq(b), GL(k, T.h, 1.6), GL(k, T.v, 1.6)); solid(G1, b, sq(b), on, C.amb, 14); solid(G1, 1, 1, A(k, T.P), C.amb, 14);
  { const w = 1 - A(k, T.S - 0.6); const p = PT(G1, 1, 1), pu = A(k, T.P); if (pu * w) { ctx.save(); ctx.globalAlpha = pu * w; ctx.strokeStyle = SC; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(...p, 26 + 5 * Math.sin((k - Q(T.P)) / B * Math.PI), 0, 7); ctx.stroke(); ctx.restore(); } tagP('ptq', '这里有多陡？', p, 44, 34, pu * (1 - A(k, T.h - 0.6)), { size: 44, weight: 700 }); }
  // 借来的点：把 x、高度标在轴上
  if (st && st < 3 || st === 3) { const X = PT(G1, b, 0), Y = PT(G1, 0, sq(b)), lab = st === 1 ? ['1.5', '2.25'] : st === 2 ? ['1.1', '1.21'] : ['x', 'x^2'], T0 = [0, T.m1, T.m2, T.x][st], a = seg(k, Q(T0) + 1.5, Q(T0) + 2.1), a0 = a; seg2(PT(G1, b, 1), X, C.amb, 2.5, a, [1, 11]); seg2(PT(G1, b, sq(b)), Y, C.crimD, 2.5, a, [1, 11]); put('bx', `$${hc('t', X_(lab[0]))}$`, { x: X[0] + (st === 2 ? 34 : 0), y: X[1] + 44, size: 40, a, anchor: 'c', extra: HALO, at: X }); put('by', `$${hc('t', Y_(lab[1]))}$`, { x: Y[0] - 22, y: Y[1] - (st === 2 ? 26 : 0), size: 40, a, anchor: 'r', extra: HALO, at: Y }); }
  // 左边：横着、竖着、相除
  lf('ra', `横着走 $${hc('p', X_('2'))} ${hc('m', '-')} ${hc('q', X_('1'))}$`, 215, 56, FLA(k, T.h + 1.7) * OUT(k, T.m1)); flow(k, null, 'ra', { p: 'axx1/t', q: 'axx0/t' }, T.h + 1.7);
  lf('rb', `往上爬 $${hc('p', Y_('4'))} ${hc('m', '-')} ${hc('q', Y_('1'))}$`, 310, 56, FLA(k, T.v + 1.7) * OUT(k, T.m1)); flow(k, null, 'rb', { p: 'axy1/t', q: 'axy0/t' }, T.v + 1.7);
  const NS = [['4', '2', '3', '1', '3'], ['2.25', '1.5', '1.25', '0.5', '2.5'], ['1.21', '1.1', '0.21', '0.1', '2.1']], key = 'rc' + Math.min(st, 2), Tc = [T.c - 1, T.c1, T.c2][Math.min(st, 2)], Yc = lerp(455, 260, GL(k, T.m1, 1.6));
  const FRC2 = (N, w = '') => `$${hc('s', `\\text{斜率}`)} = ${hc('F', FR(`${hc('a', Y_(N[0]))} - ${hc('b', Y_('1'))}`, `${hc('c', X_(N[1]))} - ${hc('d', X_('1'))}`))} ${hc('r', `= ${FR(hc('u', Y_(N[2])), hc('w', X_(N[3])))}`)} ${hc('z', `= ${hc('n', S_(N[4]))}`)}$`;
  if (!st) { lf(key, FRC2(NS[0]), Yc, 74, FLA(k, Tc)); flow(k, 'rb', key, { a: 'p', b: 'q', c: 'ra/p', d: 'ra/q' }, Tc); show(key, 'r', A(k, T.c + 0.8)); show(key, 'z', A(k, T.c + 2.4)); }
  else if (st < 3) { const go = k >= Q(Tc), pv = 'rc' + (st - 1), q = Q(Tc), nw = k >= q - 0.9;   // 旧分数先淡掉，新分数跟着飞来的数一起出现
    if (!nw) { lf(pv, FRC2(NS[st - 1]), Yc, 74); show(pv, 'F', 1 - seg(k, q - 1.6, q - 0.9)); show(pv, 'r', 1 - seg(k, q - 2.6, q - 1.8)); show(pv, 'z', 1 - seg(k, q - 2.6, q - 1.8)); }
    lf(key, FRC2(NS[st]), Yc, 74, nw ? 1 : 0.002); show(key, 'r', go ? A(k, Tc + 0.9) : 0); show(key, 'z', go ? A(k, Tc + 2) : 0); if (nw) slots(key, 'F').forEach(e => { e.el.style.opacity = seg(k, q - 0.9, q - 0.15); }); flow(k, null, key, { a: 'by/t', c: 'bx/t' }, Tc, { d: 2.6 }); }
  else lf(key, FRC2(NS[2]), Yc, 74);
  put('rs', `${TM('斜率')}${en('slope')}`, { x: 80, y: 215, size: 60, a: A(k, T.S) * OUT(k, T.h - 0.8), extra: HALO });
  if (st === 0) { const [p, q] = LG(2); tagP('l1', `$${X_('1')}$`, p, 0, 40, A(k, T.c + 1.2), { anchor: 'c' }); tagP('l2', `$${Y_('3')}$`, q, 26, 0, A(k, T.c + 1.2)); }
  lf('rav', `${TM('平均变化率')}${en('average rate of change')}`, 610, 54, A(k, T.avg) * OUT(k, T.m1));
  // 换成 x
  lf('rd', FDEF, 500, 80, FLA(k, T.fx)); if (k < Q(T.fx)) show('rd', 'f', 0); flow(k, key, 'rd', { a: 'by/t', p: 'b', b: 'bx/t', q: 'd' }, T.fx); show('rd', 'f', A(k, T.nm)); show('rd', 'e', A(k, T.nm));
  say(k, [[0.4, '这条曲线是 y 等于 x 的平方'], [T.P, '盯住它上面的一个点'], [7.4, '就问一件事：它在这里有多陡？'], [T.S, '有多陡，初中就会算：斜率'], [14, '可是算斜率，得有两个点'], [T.B, '那就借一个：x 等于 2 的这个点'], [T.h, '横着走了 2 减 1'], [T.v, '往上爬了 4 减 1'], [T.q, '爬的除以走的，就是斜率'], [T.c + 2.4, '等于 3：每走 1，爬高 3'], [T.avg, '这叫从 1 到 2 的平均变化率'], [T.far, '可它说的是一整段，不是那一个点'], [T.m1, '借得太远了，挪近一点，到 1.5'], [T.c1, '再算一遍，变成 2.5'], [T.m2, '还不够近，挪到 1.1'], [T.c2, '又得重算一遍，2.1'], [60.5, '每挪一次都要重算，太累了'], [T.x, '干脆不写死，管它叫 x'], [66, 'x 的高度，就是 x 的平方'], [T.fx, '这个式子，x 是几都能算'], [T.nm, '给它起个名字，叫 f(x)']]);
}
/** 两个点并成一个：0/0，什么斜率都行 */
function zero(t, k, s) {
  kp(k, s, 1); const T = { up: 0.4, go: 3.5, in: 8, z: 12, w: 17, s1: 21, s2: 23.5, s3: 26, all: 29, ok: 33 };
  const u = GL(k, T.up, 1.8), g = GL(k, T.go, 2.8), b = lerp(1.7, 1, g), lone = k >= Q(T.go) + 2.8;
  axes(G1, 1, { xt: [1], yt: [1], yl: 'y' }); curve(G1, sq, -0.28, 2.23, { w: 8 }); tagP('cv', `$y = ${x_}^2$`, PT(G1, 2.1, sq(2.1)), -190, -20, 1, { size: 46 });
  { const X = PT(G1, b, 0), Y = PT(G1, 0, sq(b)), a = clamp((b - 1.12) / 0.2, 0, 1); seg2(PT(G1, b, 1), X, C.amb, 2.5, a, [1, 11]); seg2(PT(G1, b, sq(b)), Y, C.crimD, 2.5, a, [1, 11]); put('bx', `$${hc('t', X_('x'))}$`, { x: X[0], y: X[1] + 44, size: 40, a, anchor: 'c', extra: HALO, at: X }); put('by', `$${hc('t', Y_('x^2'))}$`, { x: Y[0] - 22, y: Y[1], size: 40, a, anchor: 'r', extra: HALO, at: Y }); }
  const m = [1, 2, 7], i = k >= Q(T.s3) ? 2 : k >= Q(T.s2) ? 1 : 0, sa = A(k, T.s1), prev = i ? m[i - 1] : 2, th = lerp(Math.atan(prev), Math.atan(m[i]), ease.outCubic(seg(k, Q([T.s1, T.s2, T.s3][i]), Q([T.s1, T.s2, T.s3][i]) + 0.7)));
  const zq = 1 - seg(k, KLEN(s) - 0.9, KLEN(s) - 0.1), spin = GL(k, T.all, 3.2), th2 = th + spin * Math.PI;
  if (!lone) { sline(G1, b, b + 1, 1 - seg(g, 0.9, 1)); legs(G1, 1, 1, b, sq(b)); solid(G1, b, sq(b), 1, C.amb, 14); }
  if (sa) { const p = PT(G1, 1, 1), L = 420, an = Math.atan2(Math.sin(th2) * G1.sy, Math.cos(th2) * G1.sx), c = Math.cos(an) * L, d = Math.sin(an) * L; ctx.save(); ctx.beginPath(); ctx.rect(G1.box[0], G1.box[1], 900, 740); ctx.clip(); seg2([p[0] - c, p[1] + d], [p[0] + c, p[1] - d], SC, 7, sa * zq); ctx.restore(); }
  solid(G1, 1, 1, 1, C.amb, 14);
  const zo = 1 - seg(k, KLEN(s) - 0.9, KLEN(s) - 0.1);
  // f(x) 从下面移到左上角，前面那次试算飞走
  put('rc2', `$\\text{斜率} = ${FR(`${Y_('1.21')} - ${Y_('1')}`, `${X_('1.1')} - ${X_('1')}`)} = ${FR(Y_('0.21'), X_('0.1'))} = ${S_('2.1')}$`, { x: 80, y: 260 - 60 * u, size: 74, a: 1 - seg(u, 0, 0.4), extra: HALO });
  put('keepF', FDEF, { x: 80, y: lerp(500, YD, u), size: 80, extra: HALO });
  const F1 = `$${hc('f', S_('f(1)'))} ${hc('e', '=')} ${FR(`${hc('a', Y_('1^2'))} ${hc('m', '-')} ${hc('p', Y_('1'))}`, `${hc('b', X_('1'))} ${hc('n', '-')} ${hc('q', X_('1'))}`)} ${hc('z', `= ${FR(hc('t', Y_('0')), hc('w', X_('0')))}`)}$`;
  lf('z1', F1, 400, 80, FLA(k, T.in + 2) * zo); flow(k, 'keepF', 'z1', { f: 'f', e: 'e', a: 'a', m: 'm', p: 'p', b: 'b', n: 'n', q: 'q' }, T.in + 2); show('z1', 'z', A(k, T.z));
  lf('z2', `$${sa ? S_(String(m[i])) : S_('?')} \\times ${X_('0')} = ${Y_('0')}$`, 580, 76, A(k, T.w) * zo); lf('z3', '谁都行，等于没有答案', 720, 56, A(k, T.all) * zo, { weight: 700 });
  say(k, [[0.4, '我们真正想要的，是那一个点'], [T.go, '那就让两个点并在一起'], [T.in, '也就是把 1 代进去'], [T.z, '走了 0，爬了 0：0 除以 0'], [T.w, '这是在问：几乘 0 等于 0？'], [T.s1, '斜率是 1，行'], [T.s2, '是 2，也行'], [T.s3, '是 7？照样行'], [T.all, '一个点，线爱怎么转就怎么转'], [T.ok, '所以 x 不许等于 1'], [35.5, '可是没人说，不许靠近 1']]);
}
// ── 1.1.2 把每个 x 的斜率画成高度
function pair(a2, gr2, u = 1, o = {}) { axes(mixG(G1, G1s, u), 1, { xt: [1], yt: [1], yl: 'y' }); curve(mixG(G1, G1s, u), sq, -0.28, 2.23, { w: 8 }); axes(G2, a2, { xt: XT, yt: YT, yl: 'f(x)', key: 'bx2', yc: S_, gr: gr2 }); }
function draw(t, k, s) {
  kp(k, s, 2); const T = { mv: 0.4, ax: 4, st: 8, l: 12, hole: 18, r: 22, ln: 28 };
  const u = GL(k, T.mv, 2.4), g = mixG(G1, G1s, u), a2 = A(k, T.ax), l = GL(k, T.l, 4), r = GL(k, T.r, 4), x = r > 0 ? lerp(1.03, 2.15, r) : lerp(0, 0.97, l), on = A(k, T.st), wz = 1 - seg(k, KLEN(s) - 1, KLEN(s) - 0.2), inh = k >= Q(T.hole) - 0.1 && r <= 0, h = inh ? 0 : 1;
  pair(a2, ease.outCubic(seg(k, Q(T.ax), Q(T.ax) + 1.4)), u); tagP('cv', `$y = ${x_}^2$`, PT(g, 2.1, sq(2.1)), lerp(-190, -170, u), -20, 1, { size: 46 });
  if (on && h) { sline(g, x, x + 1, on); solid(g, x, sq(x), on, C.amb, 13); } solid(g, 1, 1, 1, C.amb, 13);
  DEF();
  if (on) { if (l > 0) curve(G2, f, 0, inh || r > 0 ? 1 : x, { n: 2, w: 8, colr: SC }); if (r > 0) curve(G2, f, 1, x, { n: 2, w: 8, colr: SC }); }
  if (on && h) { const p = PT(G2, x, f(x)), q = PT(G2, x, 0), z = PT(G2, 0, f(x)), vv = (x + 1).toFixed(2); seg2(p, q, C.amb, 3, on * wz, [1, 9]); seg2(p, z, SC, 3, on * wz, [1, 9]); glow(q, 8, C.amb, on * wz); glow(p, 14, SC, on * wz);
    const w = 1 - seg(k, Q(T.ln) - 0.3, Q(T.ln)); put('sl', `斜率 $${S_(vv)}$`, { x: 590, y: 785, size: 46, a: on * w, extra: HALO }); tagP('sr', `$${S_(vv)}$`, p, 24, 38, on * w, { size: 44 }); }
  if (k >= Q(T.hole)) ring(PT(G2, 1, 2), 19, A(k, T.hole)); if (inh) tagP('no', '没有斜率', PT(G2, 1, 2), 34, 44, A(k, T.hole), { size: 42 });
  say(k, [[0.4, '先看看 1 旁边都是什么情况'], [T.ax, '右边再画一张图，专门记斜率'], [T.st, '左边线有多陡，右边点就有多高'], [T.l, 'x 从 0 走过来，线越来越陡'], [T.hole, '到了 1，两点重合，算不出来'], [20.2, '右边只好空一个洞'], [T.r, '过了 1，线又回来了，接着画'], [T.ln, '除了这个洞，哪里都不缺'], [31, '还画出一条直线，这事后面再说']]);
}
/** x 一步步走向 1 */
const STEP = [[4, 1], [4, 2], [2, 4], [2, 8], [2, 16]], dOf = i => 0.92 * 0.76 ** i, vis = (d, g = GF) => Math.max(d, 15 / g.sx);
const num = (b, sd, d) => (b + sd * d).toFixed(Math.min(9, Math.max(2, Math.ceil(-Math.log10(d)) + 1)));
const fgr = (g, al = 1, ar = 1) => { const h = 13 / g.sx; curve(g, f, 0, 1 - h, { n: 2, al, w: 8, colr: SC }); curve(g, f, 1 + h, 2.15, { n: 2, al: ar, w: 8, colr: SC }); };
function near(t, k, s) {
  kp(k, s, 2); const T = { mv: 0.4, L: 4, Lr: 7.5, R: 21, Rr: 24.5, two: 37, why: 41, nm: 45 };
  const u = GL(k, T.mv, 2.2), g = mixG(G2, GF, u), rt = k >= Q(T.R), R = rt ? roll(k, T.Rr, STEP) : roll(k, T.Lr, STEP); if (rt) roll(k, T.Lr, STEP); else roll(k, T.Rr, STEP);
  const sd = rt ? 1 : -1, d = dOf(R.i), a = rt ? A(k, T.R) : A(k, T.L), two = A(k, T.two), dx = -1000 * u;
  DEF(); if (u < 1) { const q = { ...G1s, hx: G1s.hx + dx, box: [G1s.box[0] + dx, G1s.box[1], G1s.box[2] + dx, G1s.box[3]] }; axes(q, 1, { xt: [1], yt: [1], yl: 'y' }); curve(q, sq, -0.28, 2.23, { w: 8 }); tagP('cv', `$y = ${x_}^2$`, PT(q, 2.1, sq(2.1)), -170, -20, 1, { size: 46 }); sline(q, 2.15, 3.15, 1); solid(q, 2.15, sq(2.15), 1, C.amb, 13); solid(q, 1, 1, 1, C.amb, 13); }
  axes(g, 1, { xt: XT, yt: YT, key: 'bx2', yc: S_ }); fgr(g);
  if (two) seg2(PT(g, 0, 2), PT(g, 0.96, 2), SC, 3, two, [1, 9]);
  if (a) probe(g, 1 + sd * vis(d, g), 2 + sd * vis(d, g), a * (1 - two), 14, SC); ring(PT(g, 1, 2), 19);
  const nx = k >= Q(T.nm) ? null : num(1, sd, d);
  if (nx) { lf('gx', `$${x_} = ${X_(nx)}$`, 440, 64, a); lf('gy', `$${S_('f(x)')} = ${S_(num(2, sd, d))}$`, 545, 64, a); }
  lf('gw', `${TM('极限')}${en('limit')}`, 440, 84, A(k, T.nm));
  say(k, [[0.4, '洞里没有答案，就去问它的邻居'], [T.L, 'x 先站在 1 的左边'], [T.Lr, '往 1 挪，一点，一点，再一点'], [T.Lr + 8, '高度跟着往上贴，贴到了 2'], [T.R, '是不是碰巧？再从右边来一遍'], [T.Rr, '还是一点一点往 1 挪'], [T.Rr + 8, '这次从上往下，贴到的还是 2'], [T.two, '从哪边来，奔的都是同一个高度'], [T.why, '想贴多近都行，就是踩不到'], [T.nm, '这个奔着的数，就叫极限']]);
}
/** 写法，和“极限不看那一点” */
function name(t, k, s) {
  kp(k, s, 2); const T = { lm: 0.8, x: 4, o: 5, n: 6, f: 9.5, v: 13, rd: 17, p3: 24, p1: 29, why: 33 };
  const y = k >= Q(T.p1) ? 1 : 3, b = k >= Q(T.p1) ? A(k, T.p1) : A(k, T.p3), p = PT(GF, 1, y), zo = 1 - seg(k, KLEN(s) - 0.9, KLEN(s) - 0.1);
  DEF(); axes(GF, 1, { xt: XT, yt: YT, key: 'bx2', yc: S_ }); fgr(GF); seg2(PT(GF, 0, 2), PT(GF, 0.96, 2), SC, 3, 1, [1, 9]);
  if (b) { seg2(p, PT(GF, 1, 0), C.amb, 3, b * zo, [1, 9]); glow(p, 14, SC, b * zo); } ring(PT(GF, 1, 2), 19);
  lf('gw', `${TM('极限')}${en('limit')}`, 440, 84, zo);
  lf('lm', `$\\lim\\limits_{${hc('x', x_)} ${hc('o', X_('\\to'))} ${hc('n', X_('1'))}} ${hc('f', S_('f(x)'))} ${hc('v', `= ${S_('2')}`)}$`, 580, 98, A(k, T.lm) * zo);
  show('lm', 'x', A(k, T.x)); show('lm', 'o', A(k, T.o)); show('lm', 'n', A(k, T.n)); show('lm', 'f', A(k, T.f)); show('lm', 'v', A(k, T.v));
  lf('lmr', '$x$ 趋近于 1 时，$f(x)$ 的极限是 2', 710, 42, A(k, T.rd) * zo); lf('dt', `$${S_('f(1)')} = ${S_(String(y))}$`, 820, 66, A(k, T.p3) * zo);
  say(k, [[T.lm, '写的时候，先写 lim'], [T.x, '下面写 x 往哪去：趋近于 1'], [T.f, '右边写，看谁的极限'], [T.v, '最后写它奔着的数，2'], [T.rd, '读作：x 趋近于 1 时'], [19.5, 'f(x) 的极限是 2'], [T.p3, '要是有人在这儿硬塞一个点呢？'], [T.p1, '塞高塞低，极限都还是 2'], [T.why, '因为我们从头到尾，没踩过 1'], [36.5, '极限只问往哪去，不问到没到'], [40, '不过 2 是看出来的，还没算出来']]);
}
// ── 1.1.3 化简：平方差公式以前学过，直接用（Ethan 2026-12-25：学过的不重复证明）
const GM = mkG({ x: [-0.3, 2.4], y: [-0.4, 3.4], box: [1290, 165, 1800, 590] });
function fac(t, k, s) {
  kp(k, s, 3); const T = { mv: 0.4, bad: 3.5, eq: 11, sub: 16, ne: 20, st: 24, r: 27.5, l: 32, two: 36 };
  DEF(); const u = GL(k, T.mv, 2.2), g = mixG(GF, GM, u), c = GL(k, T.l, 3);
  axes(g, 1, { xt: XT, yt: YT, key: 'bx2', yc: S_ }); fgr(g); if (c > 0) probe(g, lerp(0.1, 0.94, c), lerp(1.1, 1.94, c), A(k, T.l), 13, SC); else seg2(PT(g, 0, 2), PT(g, 0.96, 2), SC, 3, 1, [1, 9]); ring(PT(g, 1, 2), 19);
  tagP('gmy', `$y = ${x_} + 1$`, PT(g, 2, 3), -215, -6, A(k, T.r + 1.6), { size: 42 });
  const P = c => hc(c, `(${x_} - 1)`), Pp = c => hc(c, `(${x_} + 1)`);
  lf('f0', `$${x_} = 1$ 时，上下都是 $0$`, 360, 46, A(k, T.bad) * OUT(k, T.eq - 2.4));
  lf('f1', `$${hc('a', Y_('x^2'))} ${hc('m', '-')} ${hc('c', Y_('1'))} = ${P('p')}${Pp('q')}$`, 400, 76, FLA(k, T.eq, 2)); flow(k, 'keepF', 'f1', { a: 'a', m: 'm', c: 'p' }, T.eq, { d: 2 });
  lf('f3', `$${hc('f', S_('f(x)'))} ${hc('e', '=')} ${FR(`${P('p')}${Pp('q')}`, P('r'))} ${hc('g', `= ${hc('h', `${x_} + 1`)}`)}$`, 595, 80, FLA(k, T.sub)); flow(k, 'f1', 'f3', { p: 'p', q: 'q', r: 'keepF/b', f: 'keepF/f', e: 'keepF/e' }, T.sub); show('f3', 'g', FLA(k, T.r)); flow(k, 'f3', 'f3', { h: 'q' }, T.r); strike('f3', 'p', A(k, T.st)); strike('f3', 'r', A(k, T.st));
  put('f4', `$${x_} \\neq 1$，所以 $${x_} - 1 \\neq 0$`, { x: 1010, y: 690, size: 44, a: A(k, T.ne), extra: HALO });
  put('keepL', LIM('x \\to 1', '2'), { x: 80, y: 820, size: 90, a: A(k, T.l), extra: HALO }); show('keepL', 'v', A(k, T.two));
  say(k, [[0.4, '图上像 2，会不会是 2.0001 呢？'], [T.bad, '难在哪？1 代进去，上下都是 0'], [7, '要是能把这个 0 约掉就好了'], [T.eq, '上面用平方差公式，直接拆开'], [T.sub, '换进 f(x) 里'], [T.ne, 'x 不许等于 1，下面就不是 0'], [T.st, '刚才那条规矩，现在让我们能约分'], [T.r, '只剩 x 加 1，难怪是条直线'], [T.l, 'x 往 1 贴，x 加 1 就往 2 贴'], [T.two, '极限就是 2，一点不差']]);
}
function back(t, k, s) {
  kp(k, s, 3); const T = { ln: 4.5, two: 8 }; axes(G1, 1, { xt: [1], yt: [1], yl: 'y' }); curve(G1, sq, -0.28, 2.23, { w: 8 }); tagP('cv', `$y = ${x_}^2$`, PT(G1, 2.1, sq(2.1)), -190, -20, 1, { size: 46 });
  const u = GL(k, T.ln, 2.2); if (u > 0) sline(G1, 1, 2, 1, 1, { r: lerp(0.02, 1.4, u) }); solid(G1, 1, 1, 1, C.amb, 14);
  put('keepL', LIM('x \\to 1', '2'), { x: 80, y: 820, size: 90, extra: HALO });
  DEF(); tagP('bk', `斜率 $${hc('n', S_('2'))}$`, PT(G1, 1, 1), 60, 46, FLA(k, T.two + 1.5), { size: 48 }); flow(k, 'keepL', 'bk', { n: 'r' }, T.two + 1.5);
  say(k, [[0.4, '现在回到开头那一个点'], [T.ln, '它也有斜率了'], [T.two, '就是这个极限，2']]);
}
// ── 1.1.4
function sides(t, k, s) {
  kp(k, s, 4); const T = { L: 4, Lr: 7.5, nL: 13, wL: 16, sg: 19.5, R: 23, Rr: 25, nR: 29, wR: 31.5, two: 35, eq: 39 }, SP = [[2, 2], [2, 4], [1, 8]];
  const rt = k >= Q(T.R), Lr = roll(k, T.Lr, SP, false, { ding: false }), Rr = roll(k, T.Rr, SP, false, { ding: false }), R = rt ? Rr : Lr, sd = rt ? 1 : -1, d = 0.92 * 0.8 ** R.i, a = rt ? A(k, T.R) : A(k, T.L), all = A(k, T.two), D = GL(k, T.R, 1.2), dm = A(k, T.L);
  axes(GF, 1, { xt: XT, yt: YT, key: 'bx2', yc: S_ }); fgr(GF, Math.max(lerp(1, 0.22, D), all), Math.max(lerp(1 - 0.78 * dm, 1, D), all));
  if (a) probe(GF, 1 + sd * vis(d), 2 + sd * vis(d), a * (1 - all), 14, SC); if (all) seg2(PT(GF, 0, 2), PT(GF, 0.96, 2), SC, 3, all, [1, 9]); ring(PT(GF, 1, 2), 19);
  if (all) { const e = 0.9 - 0.12 * Math.sin((k - Q(T.two)) / B * Math.PI / 2); [-1, 1].forEach(j => arrowS(PT(GF, 1 + j * 0.62, 2 + j * 0.62 + 0.28), PT(GF, 1 + j * 0.2, 2 + j * 0.2 + 0.28), C.amb, 6, all)); }
  lf('s1', TM('左极限') + en('left-hand limit'), 210, 60, A(k, T.nL)); lf('s2', `$\\lim\\limits_{${X_('x \\to 1')}${hc('g', X_('^{-}'))}} ${S_('f(x)')} = ${S_('2')}$`, 330, 84, A(k, T.wL));
  { const g = slots('s2', 'g')[0], a = A(k, T.sg) * OUT(k, T.R - 0.6); if (g && a) { ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.amb; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.arc(g.x, g.y, 20, 0, 7); ctx.stroke(); ctx.restore(); } }
  lf('s3', TM('右极限') + en('right-hand limit'), 480, 60, A(k, T.nR)); lf('s4', `$\\lim\\limits_{${X_('x \\to 1^{+}')}} ${S_('f(x)')} = ${S_('2')}$`, 600, 84, A(k, T.wR));
  lf('s5', `$\\Longleftrightarrow\\ \\ \\lim\\limits_{${X_('x \\to 1')}} ${S_('f(x)')} = ${S_('2')}$`, 775, 90, A(k, T.eq));
  say(k, [[0.4, '刚才两边都来过，可以分开说'], [T.L, '只从左边走，x 一直比 1 小'], [T.Lr, '往 1 靠，奔着 2'], [T.nL, '只看左边，就叫左极限'], [T.wL, '1 的右上角，挂一个小减号'], [T.sg, '它不是负 1，是“从小的那边来”'], [T.R, '只从右边走，x 一直比 1 大'], [T.nR, '这叫右极限'], [T.wR, '挂一个小加号'], [T.two, '要靠近 1，只有这两条路'], [T.eq, '两条路都到 2，极限就是 2'], [42, '反过来，极限是 2，两边也都得到 2'], [45, '那万一，两边谈不拢呢？']]);
}
// ── 1.1.5 换三条曲线，还问 1 这一点有多陡
const GJ = mkG({ x: [-0.35, 2.45], y: [-0.35, 1.75], box: [100, 330, 780, 890] }), GS = mkG({ x: [-0.3, 2.4], y: [-1.7, 1.9], box: [1100, 215, 1790, 890] });
const YN = k => 1;
function jump(t, k, s) {
  kp(k, s, 5); const T = { ln: 4, ax: 8, L: 11.5, L2: 14, R: 20, R2: 22.5, lm: 27.5, rm: 30, no: 37 }, ab = x => Math.abs(x - 1);
  const l = GL(k, T.L2, 3.4), r = GL(k, T.R2, 3.4), rt = k >= Q(T.R), x = rt ? lerp(2.2, 1.06, r) : lerp(0, 0.94, l), a = rt ? A(k, T.R) : A(k, T.L), a2 = A(k, T.ax), both = A(k, T.no - 3.5);
  axes(GJ, 1, { xt: [1], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); curve(GJ, ab, -0.3, lerp(-0.3, 2.4, ease.inOutCubic(seg(k, 0.4, 3))), { w: 8, n: 540 }); tagP('jc', `$y = |${x_} - 1|$`, PT(GJ, 1.6, 0.6), -150, -205, A(k, 3), { size: 46 });
  if (a) { sline(GJ, x, rt ? 1 : -1, a, 0); solid(GJ, x, ab(x), a, C.amb, 13); } solid(GJ, 1, 0, A(k, T.ln), C.amb, 13);
  lf('j0', `$${S_('s(x)')} = ${FR(Y_(`|x - 1| - 0`), X_('x - 1'))}$`, YD, 74, A(k, T.ax));
  axes(GS, a2, { xt: XT, yt: [-1, 1], yl: 's(x)', key: 'jx', yc: S_ });
  if (k >= Q(T.L2)) { curve(GS, () => -1, 0, rt ? 0.965 : lerp(0, 0.965, l), { n: 2, w: 8, colr: SC }); ring(PT(GS, 1, -1), 19, seg(l, 0.9, 1)); } if (rt) { curve(GS, () => 1, 2.2, lerp(2.2, 1.035, r), { n: 2, w: 8, colr: SC }); ring(PT(GS, 1, 1), 19, seg(r, 0.9, 1)); }
  if (a) glow(PT(GS, x, rt ? 1 : -1), 13, SC, a * (rt ? 1 - seg(r, .9, 1) : 1 - seg(l, .9, 1)));
  const p = PT(GS, 1, -1), q = PT(GS, 1, 1);
  tagP('jl', `$\\lim\\limits_{${X_('x \\to 1^{-}')}} ${S_('s(x)')} = ${S_('-1')}$`, p, 40, 34, A(k, T.lm), { size: 52 }); tagP('jr', `$\\lim\\limits_{${X_('x \\to 1^{+}')}} ${S_('s(x)')} = ${S_('1')}$`, q, 40, 96, A(k, T.rm), { size: 52 });
  NO('jn', 's(x)', YD, A(k, T.no), { x: 625, size: 48 });
  say(k, [[0.4, '换一条带尖角的曲线'], [T.ln, '还问那件事：1 这里有多陡？'], [T.ax, '走法不变：爬的除以走的'], [T.L, '从左边借点，一路都在下坡'], [T.L2 + 1.2, '借得再近，斜率也是负 1'], [T.R, '从右边借点，一路都在上坡'], [T.R2 + 1.2, '借得再近，斜率也是 1'], [T.lm, '左极限是负 1'], [T.rm, '右极限是 1'], [T.no - 3.5, '两边都很坚决，就是不一样'], [T.no, '没有共同的数，极限就不存在'], [40, '第一种：左右不相等']]);
}
const cb = x => Math.cbrt(x - 1), GB = mkG({ x: [-0.35, 2.5], y: [-1.35, 1.55], box: [900, 165, 1800, 890] });
function blow(t, k, s) {
  kp(k, s, 5); const T = { ln: 4, b2: 7.5, s2: 11, m3: 16, s3: 19.5, n: 24.5, gen: 28.5, r: 33, go: 36.5, cap: 44, un: 48, no: 51 };
  const R = roll(k, T.go, [[2, 2], [2, 4], [2, 8], [2, 16]]), i = R.i, st = k >= Q(T.n) ? 2 : k >= Q(T.m3) ? 1 : 0, mv = GL(k, T.m3, 1.8), n = i ? Math.round(3 * 1.16 ** i) : 3, nn = i ? n : lerp(2, 3, mv), h = 1 / nn ** 3, a = A(k, T.b2);
  axes(GB, 1, { xt: [2], yt: [1], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); { const u = ease.inOutCubic(seg(k, 0.4, 3)), F = v => v; ctx.save(); ctx.strokeStyle = C.crim; ctx.lineWidth = LW(8); ctx.lineCap = 'round'; ctx.beginPath(); for (let j = 0; j <= 200; j++) { const y = lerp(-1.09, lerp(-1.09, 1.13, u), j / 200); ctx.lineTo(...PT(GB, 1 + y ** 3, y)); } ctx.stroke(); ctx.restore(); } { const o = PT(GB, 1, 0); tagP('b0', `$${X_('1')}$`, o, -36, 38, 1, { anchor: 'c' }); } tagP('bc', `$y = \\sqrt[3]{${x_} - 1}$`, PT(GB, 2.1, 1), -150, 90, A(k, 3), { size: 46 });
  if (a) { sline(GB, 0, nn * nn, a, 0); legs(GB, 1, 0, 1 + h, 1 / nn, a, a); solid(GB, 1 + h, 1 / nn, a, C.amb, 13); } solid(GB, 1, 0, A(k, T.ln), C.amb, 13);
  const q = PT(GB, 1 + h, 1 / nn / 2);
  if (!i) { const lb = st ? ['\\tfrac{1}{3}', '\\tfrac{1}{27}'] : ['\\tfrac12', '\\tfrac18'], al = st ? A(k, T.m3 + 1.9) : a * (k >= Q(T.m3) ? 0 : 1); tagP('b1', `$${hc('t', Y_(lb[0]))}$`, q, 26, st ? -4 : 0, al * OUT(k, T.go - 0.5), { size: 48 }); tagP('b2', `$${hc('t', X_(lb[1]))}$`, PT(GB, 1 + h / 2, 0), 26, 62, al * OUT(k, T.go - 0.5), { size: 48, anchor: 'c' }); }
  const row = (key, u, w, z, y, al, T0) => { lf(key, `$\\text{斜率} = ${FR(hc('a', Y_(u)), hc('b', X_(w)))} ${hc('z', `= ${S_(z)}`)}$`, y, 68, al); };
  row('r2', '1/2', '1/8', '4', 225, FLA(k, T.s2)); flow(k, null, 'r2', { a: 'b1/t', b: 'b2/t' }, T.s2); show('r2', 'z', A(k, T.s2 + 1.5));
  row('r3', '1/3', '1/27', '9', 388, FLA(k, T.s3 + 1)); flow(k, null, 'r3', { a: 'b1/t', b: 'b2/t' }, T.s3 + 1); show('r3', 'z', A(k, T.s3 + 2.3));
  row('rn', '1/n', '1/n^3', 'n^2', 551, A(k, T.n)); show('rn', 'z', A(k, T.gen));
  if (k >= Q(T.r)) { lf('bn', `$n = ${n}$`, 690, 60, A(k, T.r)); put('bm', `$${S_('n^2')} = ${S_(String(n * n))}$`, { x: 380, y: 690, size: 60, a: A(k, T.r), extra: HALO }); }
  lf('bu', `${TM('无界')}${en('unbounded')}`, 800, 62, A(k, T.un)); lf('bz', `极限${TM('不存在')}`, 800, 62, A(k, T.no), { x: 480 });
  say(k, [[0.4, '第二条曲线，走到 1 几乎竖起来'], [T.ln, '1 这里有多陡？照样借点'], [T.b2, '横着走八分之一'], [9.2, '开立方，就爬了二分之一'], [T.s2, '斜率是 4'], [T.m3, '近一点，走二十七分之一'], [T.s3, '爬三分之一，斜率变成 9'], [T.n, '走 n 的三次方分之一'], [26.6, '开立方，就爬 n 分之一'], [T.gen, '斜率正好是 n 的平方'], [T.r, 'n 越大，借的点就越近'], [T.go, '看它往哪奔'], [T.go + 4, '线越来越竖，数越来越大'], [T.cap, '你说一个上限，它都能超过'], [T.un, '这叫无界，没有上限'], [T.no, '不奔着任何数，极限不存在']]);
}
const wv = x => x === 1 ? 0 : (x - 1) * Math.sin(Math.PI / (x - 1)), GO = mkG({ x: [0.93, 1.72], y: [-0.62, 0.62], box: [900, 165, 1800, 890] });
function osc(t, k, s) {
  kp(k, s, 5); const T = { ln: 4, sl: 8, can: 12.5, a: 17, b: 21, go: 25.5, zz: 34, nm: 37, no: 42, end: 46 };
  const R = roll(k, T.go, [[2, 2], [2, 4], [2, 8], [2, 16]]), st = k >= Q(T.b), mv = GL(k, T.b, 1.4), i = R.i ? 3 + R.i : 0, hh = i ? 1 / (i + 0.5) : lerp(2 / 5, 2 / 7, mv), z = i ? Math.max(1, 0.4 / (1 / (3.5 + R.u))) : 1, g = z > 1 ? view(GO, { cx: 1, cy: 0, z, hx: PT(GO, 1, 0)[0], hy: PT(GO, 1, 0)[1] }) : GO, sg = i ? (i % 2 ? -1 : 1) : mv >= 1 || (st && mv > 0.5) ? -1 : 1, a = A(k, T.a);
  const vS = i ? sg : Math.sin(Math.PI / hh);
  axes({ ...g, zoomed: true }, 1, { xt: [1], yl: '', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); 
  { const hm = (GO.box[2] - PT(GO, 1, 0)[0]) / g.sx, u = ease.inOutCubic(seg(k, 0.4, 3.4)), v0 = 1 / hm, vd = Math.max(v0 + 4, Math.sqrt(2 * g.sx / 4)), v1 = lerp(v0, vd, u), N = Math.min(5000, Math.ceil((v1 - v0) / 0.06)); ctx.save(); ctx.beginPath(); ctx.rect(900, 165, 900, 725); ctx.clip(); ctx.strokeStyle = ctx.fillStyle = C.crim; ctx.lineWidth = LW(6.5); ctx.lineJoin = 'round'; ctx.beginPath(); for (let j = 0; j <= N; j++) { const h = 1 / lerp(v0, v1, j / N); ctx.lineTo(...PT(g, 1 + h, h * Math.sin(Math.PI / h))); } ctx.stroke();
    if (u >= 1) { const h = 1 / (v1 - 1.5); ctx.beginPath(); ctx.moveTo(...PT(g, 1, 0)); ctx.lineTo(...PT(g, 1 + h, h)); ctx.lineTo(...PT(g, 1 + h, -h)); ctx.fill(); } ctx.restore(); }
  { const e = A(k, T.a - 1); [1, -1].forEach(m => { const p = PT(GO, 1, 0), q = [1800, p[1] - m * (1800 - p[0]) * GO.sy / GO.sx]; ctx.save(); ctx.beginPath(); ctx.rect(900, 165, 900, 725); ctx.clip(); seg2(p, q, SC, 3, 0.75 * e, [1, 10]); ctx.restore(); const r = PT(GO, 1.47, m * 0.47); tagP('oe' + (m + 1), `斜率 $${S_(m)}$`, r, -30, m > 0 ? -56 : 60, e, { size: 40, anchor: 'r' }); }); }
  if (a) { ctx.save(); lineM(g, 1, 0, vS, a, { colr: SC, w: 7 }); solid(g, 1 + hh, hh * vS, a, C.amb, 13); ctx.restore(); } solid(GO, 1, 0, A(k, T.ln), C.amb, 13);
  const y1 = `(${x_} - 1)`, sn = `\\sin ${FR('\\pi', `${x_} - 1`)}`;
  lf('o0', `$${hc('y', 'y =')} ${hc('a', y1)}\\,${hc('b', sn)}$`, 225, 62, A(k, 3));
  lf('o1', `$${S_('h(x)')} = ${FR(`${hc('a', y1)}\\,${hc('b', sn)}`, hc('c', y1))}$`, 395, 66, FLA(k, T.sl + 1.5)); flow(k, 'o0', 'o1', { a: 'a', b: 'b' }, T.sl + 1.5); strike('o1', 'a', A(k, T.can)); strike('o1', 'c', A(k, T.can));
  lf('o2', `$${S_('h(x)')} = ${hc('b', sn)}$`, 570, 66, FLA(k, T.can + 2.6)); flow(k, 'o1', 'o2', { b: 'b' }, T.can + 2.6);
  lf('o3', `$${S_('h(x)')} = ${S_(vS > 0 ? '1' : '-1')}$`, 700, 66, a * (!i && mv > 0 && mv < 1 ? 0 : 1) * OUT(k, T.nm));
  lf('o4', `${TM('振荡')}${en('oscillating')}`, 700, 62, A(k, T.nm)); NO('o5', 'h(x)', 820, A(k, T.no + 1), { size: 62 });
  say(k, [[0.4, '第三条，越靠近 1，抖得越密'], [T.ln, '还是问：1 这里有多陡？'], [T.sl, '爬的，除以走的'], [T.can, 'x 减 1 约掉，剩一个 sin'], [T.a, '借在 sin 等于 1 的地方，斜率是 1'], [T.b, '再近一点，sin 是负 1，斜率也是'], [T.go, '1，负 1，1，负 1'], [T.go + 3.5, '挪得越近，跳得越快'], [T.zz, '放大多少倍，它都在跳'], [T.nm, '这叫振荡'], [40, '1 和负 1，不可能都贴着同一个数'], [T.no + 1, '所以极限不存在'], [T.end, '所以极限问的，只有一句话'], [49, '一路走近时，奔着的是同一个数吗？']]);
}
const EP_SCENES = { hook, title, ask, zero, draw, near, name, fac, back, sides, jump, blow, osc };
const EP_CONT = new Set(['zero', 'draw', 'near', 'name', 'fac']);
const EP_FADE = new Set(['hook>title', 'title>ask']);
const EP_KPOF = { ask: 1, zero: 1, draw: 2, near: 2, name: 2, fac: 3, back: 3, sides: 4, jump: 5, blow: 5, osc: 5 };
const EP_VIEW = {};
const SCENES = EP_SCENES;
window.DUR = DUR;
const LEAD = 0.07;   // 画面整体比拍点提前一点点，看起来更“卡”
// ── 换幕：背景和外框不动；左半边的东西往左飞走、右半边的往右飞走、知识点小标题往上飞；新一幕反过来飞进来。
//    CONT 里的镜头和上一幕画面连着（同样的方程/矩阵在同一个位置），直接接上，不飞。
const TX = 0.55;
const CONT = EP_CONT;
const FADE = EP_FADE;
const fadeEl = (() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;background:#EAF2FB;pointer-events:none;opacity:0;'; document.getElementById('wrap').appendChild(d); return d; })();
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
/** 相邻一幕在切点上也有的 keep 节点：这些不飞，原地接上；别的 keep 节点照常飞走 */
let KEEPN = new Set(); const KEEPC = {};
function keepsOf(id, end) {
  const key = id + (end ? '>' : '<'); if (KEEPC[key]) return KEEPC[key];
  const s = shot(id), t = end ? s.t1 - 1e-4 : s.t0 + 1e-4, q = QUIET; QUIET = true; CURSHOT = id; ctx = ctx1; LAYER = 1; ctx1.save(); ctx2.save();
  LDX = 0; SCENES[id](t, (t - s.t0) / UNIT, s); ctx1.restore(); ctx2.restore(); QUIET = q;
  const r = new Set([...used].filter(k => k.startsWith('keep'))); endFrame(); return KEEPC[key] = r;
}
function flyDom(f, kpFly) {
  const D = 1900 * f;
  for (const [key, n] of nodes) {
    if (!used.has(key) || key === 'sub' || (key.startsWith('keep') && KEEPN.has(key))) continue;
    let dx = 0, dy = 0;
    if (key === 'kph') { if (!kpFly) continue; dy = -170 * f; }
    else if (key.startsWith('tt')) dy = -760 * f;
    else { const w = n.offsetWidth, cx = n._anc === 'c' ? n._x : n._anc === 'r' ? n._x - w / 2 : n._x + w / 2, oc = n._at ? COMPAT(...n._at) ?? n._at[0] : COMPAT(cx, n._y); dx = (oc ?? cx) < 960 ? -D : D; }
    n.style.transform = `translate(${dx}px,${dy}px) ` + n.style.transform;
  }
}
function drawShot(s, t) {
  untouch();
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
  TRANS = { f, nb };
  if (f > 0.0005 && !window.__FAST) KEEPN = keepsOf(nb.id, nb === pv);
  SUBDARK = false;
  CUENOW = new Map(); BOXES = [];
  ctx1.clearRect(0, 0, 1920, 1080); ctx2.clearRect(0, 0, 1920, 1080); ctxFr.clearRect(0, 0, 1920, 1080);
  ctx = ctx1; LAYER = 1; if (!window.__FAST) drawBg(t, s);
  ctx1.save(); ctx2.save();
  CURSHOT = s.id;
  LDX = 0;   // slide() 的偏移只管这一帧，不带到下一幕
  SCENES[s.id](t, (t - s.t0) / UNIT, s);
  ctx1.restore(); ctx2.restore();
  COMPAT = () => null;
  if (f > 0.0005 && !window.__FAST) { flyCv(ctx1, 1900 * f); flyCv(ctx2, 1900 * f); flyDom(f, (KPOF[s.id] ?? 0) !== (KPOF[nb.id] ?? 0)); }
  endFrame();
}
window.render = t => {
  t = clamp(t + LEAD, 0, DUR - 1e-6);
  window.__subNow = '';
  const s = SHOTS.find(s => t >= s.t0 && t < s.t1) || (t < SHOTS[0].t0 ? SHOTS[0] : SHOTS[SHOTS.length - 1]);
  drawShot(s, t);
  window.__shot = s.id;
};

await loadFonts(['400 40px "SC"', '500 40px "SC"', '700 40px "SC"', '900 40px "SC"', '40px KaTeX_Main', '40px KaTeX_Math', 'bold 40px KaTeX_Main']);
window.__rolls = () => { for (const s of SHOTS) drawShot(s, s.t0 + 0.6 * (s.t1 - s.t0)); return window.__ROLLS; };
window.FPS = 60;
window.__dbg = { nodes, used: () => used };
window.__renderShot = (id, k) => drawShot(shot(id), shot(id).t0 + k * UNIT);
window.render(0);
window.READY = true;
