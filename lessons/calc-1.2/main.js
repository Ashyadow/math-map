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
// 1.2 极限的严格定义（2026-12-25 重做）。全集只追一个问题：x 往 1 走，2x+1 离 3 越来越近，离 3.4 也越来越近，凭什么极限是 3？
// 颜色：x、δ = 宝蓝；高度、ε、极限 = 金棕；合格的那段曲线 = 青；不合格、猜错的 3.4 = 红。
const EPNO = '1.2', EPZH = '极限的严格定义', EPEN = 'The Precise Definition of a Limit', EPWEL = '', EPSAY = '极限的严格定义';
const KPN = { 1: ['ε-δ 定义', 'The Epsilon-Delta Definition'], 2: ['用 ε-δ 证明一次函数的极限', 'Proving a Linear Limit'], 3: ['用 ε-δ 证明二次函数的极限', 'Proving a Quadratic Limit'], 4: ['极限的唯一性', 'Uniqueness of the Limit'] };
const lf = (key, tex, y, size, a = 1, o = {}) => put(key, tex, { x: 80, y, size, a, extra: HALO, ...o });
const FR = (n, d) => `\\dfrac{${n}}{${d}}`, EP = Y_('\\varepsilon'), DE = X_('\\delta'), x_ = X_('x'), fx = Y_('f(x)'), en = s => ` <span style="font-size:.62em;color:${C.ink2}">${s}</span>`;
const RD = s => col(C.red, s), bold = { weight: 700 };
const DEF = (a = 1, h = `$${hc('f', fx)} = ${hc('b', `${hc('t', '2')}${x_} + ${hc('o', '1')}`)}$`) => put('keepF', h, { x: 80, y: 205, size: 72, a, extra: HALO });
const LIM = (at, L, a = 1, key = 'keepL', o = {}) => put(key, `$\\lim\\limits_{${x_} ${X_('\\to')} ${hc('a', X_(at))}} ${hc('f', fx)} = ${hc('L', Y_(L))}$`, { x: 520, y: 214, size: 72, a, extra: HALO, ...o });
const f = x => 2 * x + 1, sq = x => x * x;
const G = mkG({ x: [-0.3, 2.5], y: [-0.45, 5.5], box: [900, 165, 1780, 850] }), P1 = PT(G, 1, 3);
/** 以洞为中心放大 z 倍（最多 10⁶，再往上画面本来就一样） */
const gz = (z, cy = 3) => view(G, { cx: 1, cy, z: Math.min(z, 1e6), hx: P1[0], hy: 490 + (P1[1] - 490) * (z > 1 ? 1 / Math.min(z, 10) : 1) });
const ln = (g, fn = f, al = 1, lo0 = -0.15, hi0 = 2.22, n = 2) => { const lo = Math.max(lo0, UNPT(g, g.box[0], 0)[0]), hi = Math.min(hi0, UNPT(g, g.box[2], 0)[0]); curve(g, fn, lo, hi, { n, al, w: 8 }); };
/** 两条横虚线（高度的要求）：从 y 轴画到右边，右端写名字 */
function hb(g, y, e, a, o = {}) {
  if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, ax = clamp(PT(g, 0, 0)[0], x0, x1), c = o.c || C.crimD, P = PT(g, 0, y + e)[1], Z = PT(g, 0, y - e)[1];
  if (P >= y0 - 2) seg2([ax, P], [x1, P], c, 4, a, [1, 9]); if (Z <= y1 + 2) seg2([ax, Z], [x1, Z], c, 4, a, [1, 9]); seg2([ax, Math.max(P, y0)], [ax, Math.min(Z, y1)], c, 11, a);
  if (o.l) { const w = clamp((Z - P - 44) / 30, 0, 1), N = o.l; put('hbp', `$${N} + ${EP}$`, { x: x1 + 8, y: P - 2, size: 34, a: a * w, extra: HALO, at: [x1, P] }); put('hbm', `$${N} - ${EP}$`, { x: x1 + 8, y: Z + 2, size: 34, a: a * w, extra: HALO, at: [x1, Z] }); }
}
/** 两条竖虚线（x 的窗口） */
function vb(g, x, d, a, o = {}) {
  if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, ay = clamp(PT(g, 0, 0)[1], y0, y1), c = o.c || C.amb, p = PT(g, x - d, 0)[0], q = PT(g, x + d, 0)[0], t = o.top ?? y0;
  if (p >= x0) seg2([p, t], [p, ay], c, 4, a, [1, 9]); if (q <= x1) seg2([q, t], [q, ay], c, 4, a, [1, 9]); seg2([Math.max(p, x0), ay], [Math.min(q, x1), ay], c, 11, a);
  if (o.l) { const w = clamp(((q - p) / 2 - 78) / 20, 0, 1), N = o.l; if (p > x0) put('vbm', `$${N} - ${DE}$`, { x: p, y: ay + 42, size: 34, a: a * w, anchor: 'c', extra: HALO, at: [p, ay] }); if (q < x1) put('vbp', `$${N} + ${DE}$`, { x: q, y: ay + 42, size: 34, a: a * w, anchor: 'c', extra: HALO, at: [q, ay] }); }
}
/** 窗口里的那段曲线：进了两条横线之间 = 青，跑出去 = 红（只对增函数，inv 是反函数） */
function win(g, fn, inv, c, d, L, e, a = 1, n = 2) {
  const cut = [c - d, ...[L - e, L + e].map(inv).filter(v => Math.abs(v - c) < d * (1 - 1e-9)), c + d].sort((p, q) => p - q);
  for (let i = 0; i + 1 < cut.length; i++) { const m = (cut[i] + cut[i + 1]) / 2, ok = Math.abs(fn(m) - L) <= e * (1 + 1e-9); curve(g, fn, cut[i], cut[i + 1], { n, al: a, colr: ok ? C.u : C.red, w: 12 }); }
}
const inv = y => (y - 1) / 2;
const tail = (k, s, d = 0.9) => 1 - seg(k, KLEN(s) - d, KLEN(s) - 0.1);

// ── 开头：离 3 越来越近，离 3.4 也越来越近
const GH = mkG({ x: [-0.15, 1.75], y: [0.2, 4.6], box: [420, 90, 1500, 740] });
function hook(t, k) {
  const R = roll(k, 2 * B, [[1, 2], [2, 4], [2, 8], [2, 16]], true), g = ease.outCubic(seg(k, 0, 1.6 * B)), d = 0.9 * 0.86 ** R.i, x = 1 - Math.max(d, 0.012), p = PT(GH, x, f(x)), a1 = seg(k, B, 1.3 * B), a2 = seg(k, 5 * B, 5.4 * B); cue('hk1', 'tick', a1 > 0 && a1 < 1); cue('hk2', 'pop', a2 > 0 && a2 < 1);
  curve(GH, f, -0.15, lerp(-0.15, 1.72, g), { n: 2, w: 8 });
  const L3 = PT(GH, 0, 3)[1], L4 = PT(GH, 0, 3.4)[1]; seg2([420, L3], [1500, L3], C.crimD, 4, a1, [1, 9]); seg2([420, L4], [1500, L4], C.red, 4, a2, [1, 9]);
  put('h3', `$${Y_('3')}$`, { x: 398, y: L3, size: 54, a: a1, anchor: 'r', extra: HALO }); put('h4', `$${RD('3.4')}$`, { x: 398, y: L4, size: 54, a: a2, anchor: 'r', extra: HALO });
  seg2(p, [p[0], L3], C.crimD, 8, a1); seg2([p[0] - 14, p[1]], [p[0] - 14, L4], C.red, 8, a2); glow(p, 15, C.amb, a1);
  put('hkq', '凭什么极限是 3，不是 3.4？', { x: 960, y: 850, size: 76, weight: 700, anchor: 'c', a: ease.inOutCubic(seg(k, 9.6 * B, 11.2 * B)), extra: HALO });
  say(k, [[0, '它离 3，越来越近'], [5 * B, '可离 3.4，也越来越近'], [9.6 * B, '凭什么说，极限是 3？']], true);
}
const title = titleScene;

// ── 1.2.1
const Y34 = PT(G, 0, 3.4)[1];
function why(t, k, s) {
  kp(k, s, 1); const T = { c: 0.4, go: 4, l: 8.5, w: 12, re: 16, too: 20, fuz: 24, gap: 28, any: 33, q: 38 };
  const m1 = GL(k, T.go, 3), re = GL(k, T.re, 1), m2 = GL(k, T.too, 3), m3 = GL(k, T.gap, 1.6), m4 = GL(k, T.any, 3), out = tail(k, s);
  const d = k < Q(T.re) ? lerp(0.9, 0.04, m1) : m4 > 0 ? 0.03 * 0.03 ** m4 : m3 > 0 ? lerp(0.12, 0.03, m3) : m2 > 0 ? lerp(0.6, 0.12, m2) : lerp(0.04, 0.9, re) - (re >= 1 ? 0.3 * ease.inOutCubic(seg(k, Q(T.re) + 1, Q(T.re) + 3)) : 0), x = 1 - d, xv = 1 - Math.max(d, 0.012), p = PT(G, xv, f(xv));
  axes(G, 1, { xt: [1], yt: [3], gr: ease.outCubic(seg(k, 0.1, 1.4)) }); curve(G, f, -0.15, lerp(-0.15, 2.22, ease.inOutCubic(seg(k, 0.3, 2.4))), { n: 2, w: 8 });
  DEF(A(k, 1.4)); LIM('1', '3', A(k, T.l));
  const w = A(k, T.w), b = A(k, T.re), b2 = A(k, T.too), a = A(k, T.go), ax = PT(G, 0, 0)[0];
  if (w) { seg2([ax, Y34], [1780, Y34], C.red, 4, w * out, [1, 9]); put('t34', `$${RD('3.4')}$`, { x: ax - 22, y: Y34 - 8, size: 40, a: w * out, anchor: 'r', extra: HALO, at: [ax, Y34] }); } if (w) seg2(PT(G, 0, 3), [1780, PT(G, 0, 3)[1]], C.crimD, 4, w, [1, 9]);
  probe(G, xv, f(xv), a * (1 - b)); if (b) { seg2(p, PT(G, xv, 0), C.amb, 3, b * out, [1, 9]); glow(PT(G, xv, 0), 8, C.amb, b * out); }
  if (b) seg2([p[0] + 5, p[1]], [p[0] + 5, PT(G, 0, 3)[1]], C.crimD, 9, b * out); if (b2) seg2([p[0] - 7, p[1]], [p[0] - 7, Y34], C.red, 9, b2 * out); if (b) glow(p, 14, C.crim, b * out);
  lf('d3', `离 $${Y_('3')}$ 还差 $${Y_((2 * d).toFixed(3))}$`, 390, 60, b * out); lf('d4', `离 $${RD('3.4')}$ 还差 $${RD((0.4 + 2 * d).toFixed(3))}$`, 490, 60, b2 * out);
  lf('any', '“想多近，就能多近”', 640, 66, A(k, T.any) * out, bold); lf('anyq', '怎么写成数学？', 740, 54, A(k, T.q) * out);
  say(k, [[T.c, '看这条直线：2x 加 1'], [T.go, 'x 往 1 走，高度就往 3 走'], [T.l, '所以极限是 3，没毛病'], [T.w, '可要是有人说，极限是 3.4 呢？'], [T.re, '你说离 3 越来越近，对'], [T.too, '可离 3.4，也越来越近啊'], [T.fuz, '光说“越来越近”，分不出真假'], [T.gap, '差在哪？离 3.4，总隔着 0.4'], [T.any, '离 3 呢，想多近，就能多近'], [T.q, '这句话，得写成数学才算数']]);
}
const R1 = (L = Y_('3')) => `$${hc('l', '|')}${hc('f', fx)} ${hc('m', '-')} ${hc('L', L)}${hc('r', '|')} ${hc('e', `< ${EP}`)}$`, R2 = (a = X_('1')) => `$${hc('z', '0 <')} |${hc('x', x_)} ${hc('m', '-')} ${hc('a', a)}| ${hc('d', `< ${DE}`)}$`;
const YR = { e: 340, r1: 440, d: 600, r2: 700 };
const SHR = [[2, 1], [2, 2], [1, 4], [0.5, 8]];
function game(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, e: 4, nm: 7.5, ds: 11, ab: 14.5, lt: 18, my: 22, d: 26, rule: 30, bad: 34, ok: 38, not1: 42, why1: 46, e1: 50, z: 54, no: 57.5, ok1: 61, ro: 66, all: 73, end: 77 };
  const e1 = GL(k, T.e1, 1.8), z1 = GL(k, T.z, 2.2), R = roll(k, T.ro, SHR, false, { ding: true }), n = 1 + R.i, ex = z1 + (R.i ? R.i - 1 + ease.outCubic(clamp(R.u - R.i + 1, 0, 1)) : 0), zr = 10 ** Math.min(ex, 6), sc = 10 ** (ex - Math.min(ex, 6)), g = gz(zr), out = tail(k, s, 1.2);
  const e = R.i ? 10 ** -n : lerp(1, 0.1, e1), c5 = GL(k, T.ok, 1.8), c6 = GL(k, T.ok1, 1.8), d = R.i ? 0.5 * 10 ** -n : lerp(lerp(1, 0.5, c5), 0.05, c6), b = A(k, T.e), v = A(k, T.d), w = A(k, T.rule), cap = 0.95 * 880 / g.sx;
  axes(g, 1, { xt: [1], yt: [3] }); DEF(); LIM('1', '3');

  if (b) hb(g, 3, e * sc, b * out, { l: Y_('3') }); if (v) vb(g, 1, d * sc, v * out, { l: X_('1') }); ln(g); if (w) win(g, f, inv, 1, Math.min(d * sc, cap), 3, e * sc, w * out);
  { const h = A(k, T.not1); if (h) ring(PT(g, 1, 3), 18, h); }
  const ev = R.i ? dec(e, 1) : e1 > 0 ? (e1 >= 1 ? '0.1' : e.toFixed(2)) : '1', dv = R.i ? dec(d, 1) : c6 > 0 ? (c6 >= 1 ? '0.05' : d.toFixed(2)) : c5 > 0 ? (c5 >= 1 ? '0.5' : d.toFixed(2)) : '1';
  lf('g1', '你定', YR.e, 48, b, bold); lf('g2', `$${EP} = ${hc('v', Y_(ev))}$`, YR.e, 66, b, { x: 200 }); show('g2', 'v', out); lf('g2n', '读作 epsilon', YR.e, 40, A(k, T.nm) * OUT(k, T.e1), { x: 480, color: C.ink2 });
  lf('keepR1', R1(), YR.r1, 66, A(k, T.ds) * 1, { x: 200 }); show('keepR1', 'l', A(k, T.ab)); show('keepR1', 'r', A(k, T.ab)); show('keepR1', 'e', A(k, T.lt));
  lf('g3', '我回', YR.d, 48, v, bold); lf('g4', `$${DE} = ${hc('v', X_(dv))}$`, YR.d, 66, v, { x: 200 }); show('g4', 'v', out); lf('g4n', '读作 delta', YR.d, 40, v * OUT(k, T.e1), { x: 480, color: C.ink2 });
  lf('keepR2', R2(), YR.r2, 66, A(k, T.rule), { x: 200 }); show('keepR2', 'z', A(k, T.why1));
  say(k, [[T.a, '换个玩法：你来出题，我来接招'], [T.e, '你先定一个数：多近，才算近'], [T.nm, '这个数叫 epsilon，先取 1'], [T.ds, '高度离 3 多远，减一下就知道'], [T.ab, '远近不分正负，套个绝对值'], [T.lt, '不到 ε，就在这两条线中间'], [T.my, '高度我管不着，我只管得了 x'], [T.d, '我也回你一个数，叫 delta'], [T.rule, 'x 离 1 不到 δ，高度就都得合格'], [T.bad, 'δ 取 1，红的那两截出界了'], [T.ok, '缩到 0.5，全进来了，过关'], [T.not1, '对了，x 就是 1 的时候不算'], [T.why1, '极限不看那一点，所以要大于 0'], [T.e1, '你不服，把 ε 缩到 0.1'], [T.z, '太细了，放大 10 倍看'], [T.no, '果然，我的 0.5 又不够用了'], [T.ok1, '那我缩到 0.05，又全进来了'], [T.ro, '你再缩，我再缩'], [T.all, '你给多小，我都接得住'], [T.end, '这才是“想多近，就能多近”']]);
}
function wrong(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, e: 5, ok: 8, e1: 12, d: 16, no: 20, all: 24.5 };
  const u = GL(k, T.a, 2.2), u2 = GL(k, T.e1, 2.4), z = u2 > 0 ? 3 ** u2 : 10 ** (6 * (1 - u)), g = u2 > 0 ? view(G, { cx: 1, cy: lerp(3, 3.2, u2), z, hx: P1[0], hy: lerp(P1[1], 500, u2) }) : gz(z), a = A(k, T.e), e = lerp(1, 0.1, u2), d = lerp(0.25, 0.015, GL(k, T.d, 3)), out = tail(k, s), sw = A(k, T.a + 2.4), y4 = PT(g, 0, 3.4)[1], ax = clamp(PT(g, 0, 0)[0], g.box[0], g.box[2]);
  axes(g, 1, { xt: [1], yt: [3] }); DEF(); LIM('1', '3'); hb(g, 3.4, e, a * out); vb(g, 1, d, a * out); ln(g); win(g, f, inv, 1, d, 3.4, e, a * out); seg2([ax, y4], [g.box[2], y4], C.red, 4, sw * out, [1, 9]); put('t34', `$${RD('3.4')}$`, { x: ax - 22, y: y4 - 8 * (1 - u2), size: 40, a: sw * out, anchor: 'r', extra: HALO, at: [ax, y4] }); ring(PT(g, 1, 3), 18);
  { const w = u2 >= 1 ? A(k, T.no) * out : 0; if (w) { const q = PT(g, 0, 3.3)[1]; put('t33', `$${Y_('3.3')}$`, { x: g.box[2] + 8, y: q, size: 38, a: w, extra: HALO, at: [g.box[2], q] }); } }
  lf('g1', '你定', YR.e, 48, 1, bold); lf('g2', `$${EP} = ${hc('v', Y_(u2 >= 1 ? '0.1' : u2 > 0 ? e.toFixed(2) : '1'))}$`, YR.e, 66, 1, { x: 200 }); show('g2', 'v', a * out);
  lf('keepR1', R1(sw ? RD('3.4') : Y_('3')), YR.r1, 66, 1, { x: 200 }); if (sw) show('keepR1', 'L', sw);
  lf('g3', '我回', YR.d, 48, 1, bold); lf('g4', `$${DE} = ${hc('v', X_(d.toFixed(d < 0.1 ? 3 : 2)))}$`, YR.d, 66, 1, { x: 200 }); show('g4', 'v', a * out); lf('keepR2', R2(), YR.r2, 66, 1, { x: 200 });
  say(k, [[T.a, '用同样的规矩，审一审 3.4'], [T.e, '你给 ε 等于 1，我回 0.25'], [T.ok, '咦，它居然混过去了'], [T.e1, 'ε 一缩到 0.1，就露馅了'], [T.d, 'x 离 1 再近，高度也只在 3 附近'], [T.no, '连 3.3 都够不着，δ 怎么缩都没用'], [T.all, '所以每一个 ε 都接得住，才算数']]);
}
function defn(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, e: 4, d: 8, i: 12, o: 16, ord: 20.5, dep: 24.5, ab: 29, nm: 34 };
  const u = GL(k, T.a, 2.4), g = view(G, { cx: 1, cy: lerp(3.2, 3, u), z: 3 ** (1 - u), hx: P1[0], hy: lerp(500, P1[1], u) }), L = k >= Q(T.ab), P = L ? A(k, T.ab) : 1, X = 200, hl = (T0, T1) => A(k, T0) * (1 - 0) , y1 = 700, y2 = 590;
  axes(g, 1, { xt: [L ? [1, 'a'] : 1], yt: [L ? [3, 'L'] : 3] }); { const h = A(k, T.e), v = A(k, T.d), q = A(k, T.dep) ? 1 - 0.45 * Math.sin(Math.PI * GL(k, T.dep, 3)) : 1; hb(g, 3, 1 * q, h, { l: Y_(L ? 'L' : '3') }); vb(g, 1, 0.5 * q, v, { l: X_(L ? 'a' : '1') }); ln(g); win(g, f, inv, 1, 0.5 * q, 3, q, A(k, T.o)); } ring(PT(g, 1, 3), 18);
  DEF(1 - seg(k, Q(T.ab) - 0.6, Q(T.ab))); LIM(L ? 'a' : '1', L ? 'L' : '3'); if (L) { show('keepL', 'a', P); show('keepL', 'L', P); }
  const m1 = GL(k, T.o, 2), m2 = GL(k, T.i, 2), f0 = 1 - seg(k, 0, 0.8), W = e => 380 * Math.sin(Math.PI * e);
  lf('n1', '对每个', 360, 54, A(k, T.e)); lf('n1f', `$${EP} > 0$`, 360, 66, A(k, T.e), { x: 260 }); lf('n2', '都有一个', 475, 54, A(k, T.d)); lf('n2f', `$${DE} > 0$`, 475, 66, A(k, T.d), { x: 310 });
  lf('n3', '只要', y2, 54, A(k, T.i)); lf('n4', '就有', y1, 54, A(k, T.o));
  if (f0) { lf('g1', '你定', YR.e, 48, f0, bold); lf('g2', `$${EP} =$`, YR.e, 66, f0, { x: 200 }); lf('g3', '我回', YR.d, 48, f0, bold); lf('g4', `$${DE} =$`, YR.d, 66, f0, { x: 200 }); }
  const w1 = A(k, 1.6); lf('keepR1', R1(w1 ? Y_(L ? 'L' : '3') : RD('3.4')), lerp(YR.r1, y1, m0(k, T)), 66, 1, { x: lerp(200, X, m1) + 0 }); if (L) show('keepR1', 'L', P); lf('keepR2', R2(X_(L ? 'a' : '1')), lerp(YR.r2, y2, m0(k, T)), 66, 1, { x: X + W(m0(k, T)) }); if (L) show('keepR2', 'a', P);
  { const o = A(k, T.ord) * OUT(k, T.ab); if (o) { arrowS([500, 372], [500, 452], C.ink, 5, o); put('ordt', '先出题，后接招', { x: 530, y: 415, size: 42, a: o, extra: HALO }); } }
  lf('dn', `${TM('ε-δ 定义')}${en('epsilon-delta definition')}`, 815, 58, A(k, T.nm));
  say(k, [[T.a, '把这套规矩，写成一句话'], [T.e, '不管你给哪个 ε'], [T.d, '我都能回你一个 δ'], [T.i, '只要 x 离 1 不到 δ'], [T.o, '高度离 3，就不到 ε'], [T.ord, '顺序不能反：先有 ε，才有 δ'], [T.dep, 'ε 变小，δ 也得跟着变小'], [T.ab, '1 换成 a，3 换成 L，到处能用'], [T.nm, '极限的严格定义，就这么一句']]);
}
const m0 = (k, T) => GL(k, T.a, 2.6);

// ── 1.2.2 直线：误差永远放大 2 倍
function find(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, inf: 4.5, fm: 9, g1: 13.5, g2: 18, k2: 22.5, e1: 27, e2: 31, e3: 35, e4: 39, x2: 43 };
  const m = GL(k, T.g2, 1.8), d = lerp(0.5, 0.2, m), a = A(k, T.g1);
  axes(G, 1, { xt: [1], yt: [3] }); ln(G); DEF(); LIM('1', '3');
  if (a) { legs(G, 1, 3, 1 + d, f(1 + d), GL(k, T.g1, 1.2), GL(k, T.g1 + 1.6, 1.2)); const w = seg(k, Q(T.g1) + 2, Q(T.g1) + 2.6), p = PT(G, 1 + d / 2, 3), q = PT(G, 1 + d, 3 + d); tagP('ga', `$${X_(m >= 1 ? '0.2' : m > 0 ? d.toFixed(2) : '0.5')}$`, p, 0, 38, w, { anchor: 'c' }); tagP('gb', `$${Y_(m >= 1 ? '0.4' : m > 0 ? (2 * d).toFixed(2) : '1')}$`, q, 24, 4, w); solid(G, 1 + d, f(1 + d), w, C.crim, 12); } ring(P1, 18);
  lf('q0', `你给 $${EP}$，我回 $${DE} = \\ ?$`, 350, 58, A(k, T.fm) * OUT(k, T.e1 - 1.6), bold); lf('q1', '高度差 = $2$ 倍的 $x$ 差', 450, 54, A(k, T.k2) * OUT(k, T.e1 - 1.6));
  const S = 72, X = 80, abs = q => `|${q}|`;
  lf('e1', `$${hc('l', abs(`${hc('f', fx)} - ${hc('L', Y_('3'))}`))} ${hc('q', '=')} |${hc('b', `2${x_} + 1`)} ${hc('m', '-')} ${hc('c', '3')}|$`, 350, S, FLA(k, T.e2)); if (k < Q(T.e2)) show('e1', 'l', A(k, T.e1)); lf('e0', `$${abs(`${fx} - ${Y_('3')}`)}$`, 350, S, k < Q(T.e2) ? Math.max(0.002, A(k, T.e1)) : 0.002);
  flow(k, null, 'e1', { b: 'keepF/b' }, T.e2); if (k < Q(T.e2)) slots('e1', 'l').forEach(q => { q.el.style.visibility = 'hidden'; });
  const w1 = sizeOf(nodes.get('e0'))[0]; lf('e2', `$= |2${x_} ${hc('m', '-')} ${hc('c', '2')}|$`, 460, S, FLA(k, T.e3), { x: 92 + w1 }); flow(k, 'e1', 'e2', { c: 'c' }, T.e3);
  lf('e3', `$= ${hc('t', '2')}\\,|${x_} - 1|$`, 570, S, FLA(k, T.e4), { x: 92 + w1 }); flow(k, 'e2', 'e3', { t: 'c' }, T.e4);
  say(k, [[T.a, '那怎么证明，极限真的是 3？'], [T.inf, 'ε 有无数个，总不能一个个接吧'], [T.fm, '得有个公式：你报 ε，我秒回 δ'], [T.g1, '看图：x 走 0.5，高度差 1'], [T.g2, 'x 走 0.2，高度差 0.4'], [T.k2, '斜率是 2，所以永远是 2 倍'], [T.e1, '用式子写：高度离 3 多远'], [T.e2 - 2.2, 'f(x) 就是 2x 加 1'], [T.e3 - 2.2, '1 减 3，剩下负 2'], [T.e4 - 2.2, '把 2 提到外面'], [T.x2, '高度的误差，正好是 x 误差的 2 倍']]);
}
function proof(t, k, s) {
  kp(k, s, 2); const T = { up: 0.4, lt: 1.5, dv: 6, de: 10.5, tw: 15, rev: 22, st: 26.5, ml: 31.5, dn: 36, fin: 40 };
  const u = GL(k, T.up, 2), tw = GL(k, T.tw, 5.5), e = 1 + 0.55 * Math.sin(2 * Math.PI * tw), b = A(k, T.lt), v = A(k, T.de);
  axes(G, 1, { xt: [1], yt: [3] }); hb(G, 3, e, b, { l: Y_('3') }); vb(G, 1, e / 2, v, { l: X_('1') }); ln(G); win(G, f, inv, 1, e / 2, 3, e, v); ring(P1, 18); DEF(); LIM('1', '3');
  { const l0 = 1 - seg(k, 0, 0.6); if (l0) { legs(G, 1, 3, 1.2, 3.4, 1, 1, l0); tagP('ga', `$${X_('0.2')}$`, PT(G, 1.1, 3), 0, 38, l0, { anchor: 'c' }); tagP('gb', `$${Y_('0.4')}$`, PT(G, 1.2, 3.2), 24, 4, l0); solid(G, 1.2, 3.4, l0, C.crim, 12); } }
  const S = 72, fo = 1 - seg(k, 0, 0.7), dm = 1 - 0.55 * A(k, T.rev);
  lf('e0', `$|${fx} - ${Y_('3')}|$`, 350, S); const w1 = sizeOf(nodes.get('e0'))[0]; lf('e1b', `$= |2${x_} + 1 - 3|$`, 350, S, fo, { x: 92 + w1 }); lf('e2', `$= |2${x_} - 2|$`, 460, S, fo, { x: 92 + w1 }); lf('e3', `$${hc('q', '=')} ${hc('b', `2\\,|${x_} - 1|`)}$`, lerp(570, 350, u), S, 1, { x: 92 + w1 });
  lf('p1', `$${hc('b', `${hc('t', '2')}\\,${hc('d', `|${x_} - 1|`)}`)} < ${hc('e', EP)}$`, 460, S, FLA(k, T.lt + 2) * dm); flow(k, 'e3', 'p1', { b: 'b' }, T.lt + 2);
  lf('p2', `$${hc('d', `|${x_} - 1|`)} < ${FR(hc('e', EP), hc('t', '2'))}$`, 575, S, FLA(k, T.dv) * dm); flow(k, 'p1', 'p2', { d: 'd', e: 'e', t: 't' }, T.dv);
  lf('p3', `$${DE} = ${hc('r', FR(EP, '2'))}$`, 575, 76, FLA(k, T.de), { x: 560 }); flow(k, null, 'p3', { r: 'p2/e' }, T.de);
  const nt = A(k, T.rev); lf('pt', '证明', 708, 50, nt, bold); lf('pc0', `$${hc('x', `0 < |${x_} - 1| < ${hc('r', FR(EP, '2'))}`)}$`, 708, 66, FLA(k, T.st), { x: 210 }); flow(k, null, 'pc0', { r: 'p3/r' }, T.st);
  lf('pc', `$|${fx} - ${Y_('3')}| = 2\\,${hc('d', `|${x_} - 1|`)} ${hc('a', `< 2 \\cdot ${hc('r', FR(EP, '2'))}`)} ${hc('z', `= ${EP}`)}$`, 840, 60, A(k, T.ml - 2.6)); show('pc', 'a', FLA(k, T.ml)); flow(k, null, 'pc', { r: 'pc0/r' }, T.ml); show('pc', 'z', A(k, T.dn));
  say(k, [[T.lt - 0.6, '你要它不到 ε'], [T.dv - 2.2, '两边除以 2，x 的误差不到二分之 ε'], [T.de - 2.2, '所以 δ 就取二分之 ε'], [T.tw, '你随便拧 ε，窗口都跟得上'], [T.rev, '不过刚才是倒着找，证明要正着走'], [T.st - 2.2, '从 δ 出发：x 的误差不到二分之 ε'], [T.ml - 2.2, '乘上 2，就是高度的误差'], [T.dn, '正好不到 ε'], [T.fin, 'ε 随便给都行，极限就是 3']]);
}

// ── 1.2.3 曲线：倍数会变
const Q1 = mkG({ x: [-0.3, 3.6], y: [-0.8, 11], box: [900, 165, 1780, 850] }), Q10 = mkG({ x: [-0.9, 11], y: [-8, 118], box: [900, 165, 1780, 850] }), QW = mkG({ x: [-0.5, 4.5], y: [-7.5, 18], box: [900, 165, 1780, 850] });
const DEFQ = `$${hc('f', fx)} = ${hc('b', Y_(`x^2`))}$`, isq = y => y <= 0 ? -1e3 : Math.sqrt(y);
const cq = (g, hi = 3.3) => curve(g, sq, -0.25, hi, { w: 8 });
const sec = (g, x, a = 1) => lineM(g, 2, 4, x + 2, a, { colr: C.u, w: 6 });
const MUL = (p, a, v) => put('mul', `放大 $${U_(v)}$ 倍`, { x: 80, y: 440, size: 58, a, extra: HALO, ...p });
function quad(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, go: 4.5, q: 9, l1: 13, m1: 16.5, l2: 21, m2: 24.5, ch: 28, f1: 32, f2: 36, f3: 40, f4: 44 };
  const m = GL(k, T.l2, 2), d = lerp(1, 0.1, m), g = view(Q1, { cx: 2, cy: 4, z: lerp(1, 3.2, m), hx: lerp(PT(Q1, 2, 4)[0], 1330, m), hy: lerp(PT(Q1, 2, 4)[1], 560, m) }), a = A(k, T.l1), pg = GL(k, T.go, 3), pa = A(k, T.go) * OUT(k, T.l1 - 1);
  axes(g, 1, { xt: [2], yt: [4], gr: ease.outCubic(seg(k, 0.1, 1.4)) }); curve(g, sq, -0.25, lerp(-0.25, 3.3, ease.inOutCubic(seg(k, 0.3, 2.6))), { w: 8 });
  DEF(1, DEFQ); LIM('2', '4', A(k, T.go + 2)); if (pa) { const x = lerp(0.9, 1.96, pg); probe(g, x, sq(x), pa); }
  if (a) { const y = sq(2 + d); sec(g, 2 + d, A(k, T.m1)); legs(g, 2, 4, 2 + d, y, GL(k, T.l1, 1.1), GL(k, T.l1 + 1.4, 1.1), tail(k, s)); const w = seg(k, Q(T.l1) + 1.8, Q(T.l1) + 2.4) * tail(k, s); tagP('ga', `$${X_(m >= 1 ? '0.1' : m > 0 ? d.toFixed(2) : '1')}$`, PT(g, 2 + d / 2, 4), 0, 38, w, { anchor: 'c' }); tagP('gb', `$${Y_(m >= 1 ? '0.41' : m > 0 ? (y - 4).toFixed(2) : '5')}$`, PT(g, 2 + d, (4 + y) / 2), 24, 6, w); solid(g, 2 + d, y, w > 0 ? 1 : 0, C.crim, 12); } solid(g, 2, 4, seg(k, 2, 2.4), C.crim, 11);
  lf('mq', '误差放大几倍？', 345, 58, A(k, T.q), bold); MUL({ y: 440 }, A(k, T.m1) , m >= 1 ? '4.1' : m > 0 ? (d + 4).toFixed(2) : '5');
  lf('m0', `$|${hc('b', Y_('x^2'))} ${hc('m', '-')} ${hc('c', Y_('4'))}| ${hc('e', '=')} ${hc('p', `|${x_} - 2|`)}\\,${hc('q', `|${x_} + 2|`)}$`, 620, 78, A(k, T.f1)); show('m0', 'e', A(k, T.f2)); show('m0', 'p', A(k, T.f2)); show('m0', 'q', A(k, T.f2));
  const und = (c, key, txt, colr, a) => { const S = slots('m0', c)[0]; if (S && a) { seg2([S.x - S.w / 2 + 4, 670], [S.x + S.w / 2 - 4, 670], colr, 5, a); put(key, txt, { x: S.x, y: 712, size: 42, a, anchor: 'c', extra: HALO }); } }; und('p', 'mu1', `$${x_}$ 的误差`, C.amb, A(k, T.f3)); und('q', 'mu2', '放大的倍数', C.u, A(k, T.f4));
  say(k, [[T.a, '直线好对付，换条弯的：x 的平方'], [T.go, 'x 往 2 走，高度往 4 走'], [T.q, '老问题：误差放大了几倍？'], [T.l1, 'x 走 1，高度差了 5'], [T.m1, '放大 5 倍，也就是这条线的斜率'], [T.l2, '只走 0.1，高度差 0.41'], [T.m2, '这回放大 4.1 倍'], [T.ch, '麻烦了：曲线是弯的，倍数会变'], [T.f1, '看看式子：高度离 4 多远'], [T.f2, '又是平方差，直接拆'], [T.f3, '前一块，是 x 的误差'], [T.f4, '后一块，就是那个会变的倍数']]);
}
function tame(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, far: 3, bad: 8, back: 12, any: 16.5, r1: 21, r2: 25, r3: 29.5, le: 34, ep: 39 };
  const g0 = view(Q1, { cx: 2, cy: 4, z: 3.2, hx: 1330, hy: 560 }), z0 = GL(k, T.a, 2.2), z1 = GL(k, T.far, 3), z2 = GL(k, T.back, 2.4), sw = GL(k, T.r3, 3.4), v = A(k, T.back + 2.6), X = 80;
  const x = z2 > 0 ? lerp(lerp(10, 3, z2), 1 + 0.02, 0) + 0 : z1 > 0 ? lerp(3, 10, z1) : lerp(2.1, 3, z0), xs = v ? lerp(lerp(3, 1.02, seg(sw, 0, 0.45)), 2.98, seg(sw, 0.5, 1)) : x;
  const g = z0 < 1 ? { ...Q1, ...view(Q1, { cx: 2, cy: 4, z: lerp(3.2, 1, z0), hx: lerp(1330, PT(Q1, 2, 4)[0], z0), hy: lerp(560, PT(Q1, 2, 4)[1], z0) }) } : mixG(Q1, Q10, z1 * (1 - z2));
  axes(g, 1, { xt: [2, ...(z1 > 0.9 && z2 < 0.1 ? [10] : [])], yt: z1 > 0.6 && z2 < 0.4 ? [] : [4] }); curve(g, sq, -0.25, lerp(3.3, 10.6, z1 * (1 - z2)), { w: 8 }); DEF(1, DEFQ); LIM('2', '4');
  const sa = v ? A(k, T.r3) * 1 : 1; sec(g, xs, v ? sa : 1 - seg(z2, 0.7, 1)); if (v) vb(g, 2, 1, v); solid(g, xs, sq(xs), v ? sa : 1 - seg(z2, 0.7, 1), C.crim, 12); solid(g, 2, 4, 1, C.crim, 11);
  if (v) { const p = PT(g, 1, 0), q = PT(g, 3, 0); put('w1', `$${X_('1')}$`, { x: p[0], y: p[1] + 44, size: 40, a: v, anchor: 'c', extra: HALO, at: p }); put('w3', `$${X_('3')}$`, { x: q[0], y: q[1] + 44, size: 40, a: v, anchor: 'c', extra: HALO, at: q }); }
  const mo = 1 - seg(k, Q(T.back), Q(T.back) + 0.6), mb = v ? sa : 0; lf('mq', '误差放大几倍？', 345, 58, mo, bold); MUL({}, mo, (x + 2).toFixed(1).replace('.0', '')); tagP('ms', `$${U_((xs + 2).toFixed(1))}$ 倍`, PT(g, xs, sq(xs)), xs > 2 ? -170 : -150, -14, mb * seg(sw, 0.001, 0.03) * (1 - 0), { size: 40 });
  const M0 = `$|${hc('b', Y_('x^2'))} - ${Y_('4')}| = ${hc('p', `|${x_} - 2|`)}\\,${hc('q', `|${x_} + 2|`)}$`, up = GL(k, T.back, 2);
  lf('m0', M0, lerp(620, 345, up), 78); { const w = 1 - seg(k, Q(T.back), Q(T.back) + 0.6); const und = (c, key, txt, colr) => { const S = slots('m0', c)[0]; if (S && w) { const yy = S.y; seg2([S.x - S.w / 2 + 4, yy + 50], [S.x + S.w / 2 - 4, yy + 50], colr, 5, w); put(key, txt, { x: S.x, y: yy + 92, size: 42, a: w, anchor: 'c', extra: HALO }); } }; und('p', 'mu1', `$${x_}$ 的误差`, C.amb); und('q', 'mu2', '放大的倍数', C.u); }
  lf('t1', `$|${x_} - 2| < 1$`, 445, 66, v); lf('t2', `$1 < ${x_} < 3$`, 530, 66, A(k, T.r1)); lf('t3', `$3 < ${x_} + 2 < ${hc('v', '5')}$`, 615, 66, A(k, T.r2));
  lf('t4', `$|${Y_('x^2')} - ${Y_('4')}| < ${hc('v', '5')}\\,${hc('p', `|${x_} - 2|`)}$`, 715, 74, FLA(k, T.le)); flow(k, null, 't4', { v: 't3/v', p: 'm0/p' }, T.le);
  lf('t5', `$${hc('a', `|${x_} - 2|`)} < ${FR(EP, hc('v', '5'))}$`, 825, 74, FLA(k, T.ep)); flow(k, 't4', 't5', { v: 'v', a: 'p' }, T.ep);
  say(k, [[T.a, '更糟的是，x 跑得越远'], [T.far, '倍数就越大：跑到 10，就是 12 倍'], [T.bad, '倍数没个上限，δ 就定不下来'], [T.back, '那我先立个规矩：x 离 2 不到 1'], [T.any, '换成别的数也行，1 最好算'], [T.r1, 'x 就只能在 1 和 3 之间'], [T.r2, '加上 2，倍数在 3 和 5 之间'], [T.r3, '看，线再怎么转，也到不了 5 倍'], [T.le - 2.2, '所以高度的误差，不到 5 倍'], [T.ep - 2.2, '要它不到 ε，除以 5 就行']]);
}
function minn(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, e: 5, d: 9, o: 13, w: 17.5, r: 22, mn: 26.5, sl: 31, sm: 35, st: 40, c1: 44, c2: 48.5, f: 52.5 };
  const u = GL(k, T.a, 2.2), g = mixG(Q1, QW, u), sl = GL(k, T.sm, 3.2), e = lerp(10, 2, sl), rr = GL(k, T.r, 1.8), d = k >= Q(T.r) ? Math.min(lerp(2, 1, rr), k >= Q(T.sm) ? e / 5 : 9) : 2, h = A(k, T.e), v = A(k, T.d), op = A(k, T.o), fo = 1 - seg(k, 0, 0.7), S = 74;
  axes(g, 1, { xt: [2], yt: [4] }); hb(g, 4, e, h); vb(g, 2, d, v); curve(g, sq, -0.45, lerp(3.3, 4.2, u), { w: 8 }); if (v) win(g, sq, isq, 2, d, 4, e, v, 80); solid(g, 2, 4, 1, C.crim, 11);
  DEF(1, DEFQ); LIM('2', '4'); if (h) { const b1 = 1780, F = (key, val, a) => put(key, `$${Y_(val)}$`, { x: b1 + 8, y: PT(g, 0, +val)[1], size: 38, a, extra: HALO, at: [b1, PT(g, 0, +val)[1]] }); const q = h * (1 - seg(k, Q(T.sm) - 0.5, Q(T.sm))); F('b14', '14', q); F('b6', '-6', q); }
  if (op) { const w = op * (1 - rr); solid(g, 4, 16, w, C.red, 14); tagP('p16', `$${RD('16')}$`, PT(g, 4, 16), -64, -8, w, { size: 42 }); }
  if (v) { const p = PT(g, 2 + 2, 0), q = PT(g, 3, 0); put('x4', `$${X_('4')}$`, { x: p[0], y: p[1] + 44, size: 40, a: v * (1 - rr), anchor: 'c', extra: HALO, at: p }); put('x3', `$${X_('3')}$`, { x: q[0], y: q[1] + 44, size: 40, a: seg(rr, 0.9, 1) * (1 - seg(sl, 0.3, 0.5)), anchor: 'c', extra: HALO, at: q }); }
  if (fo) { vb(g, 2, 1, fo); lf('m0', `$|${Y_('x^2')} - ${Y_('4')}| = |${x_} - 2|\\,|${x_} + 2|$`, 345, 78, fo); lf('t1x', `$|${x_} - 2| < 1$`, 445, 66, fo); lf('t2', `$1 < ${x_} < 3$`, 530, 66, fo); lf('t3', `$3 < ${x_} + 2 < 5$`, 615, 66, fo); }
  const q1 = A(k, T.a + 2.6), Yt = lerp(715, 350, u); lf('t4', `$${hc('A', `|${Y_('x^2')} - ${Y_('4')}| < 5\\,|${x_} - 2|`)}$`, Yt, S); lf('t5', `$|${x_} - 2| < ${FR(EP, '5')}$`, 825, S, 1 - seg(u, 0, 0.4));
  const ho = 1 - seg(k, Q(T.mn) - 0.8, Q(T.mn)); lf('n0', `$${DE} = ${FR(EP, '5')}$ ？`, 465, S, q1 * ho); lf('n1', `$${EP} = ${Y_('10')}$`, 580, 66, h * ho); lf('n2', `$${DE} = ${X_('2')}$`, 580, 66, v * ho, { x: 350 }); lf('n3', '规矩是：离 $2$ 不到 $1$', 690, 50, A(k, T.w) * ho);
  const so = 1 - seg(k, Q(T.st) - 0.6, Q(T.st)), mn = A(k, T.mn); lf('mn', `$${DE} = \\min\\left(1,\\ ${hc('r', FR(EP, '5'))}\\right)$`, 480, 80, mn); lf('mnt', '取小的那个', 480, 46, mn * so, { x: 560, color: C.ink2 });
  lf('sv', `$${EP} = ${Y_(e >= 10 ? '10' : e.toFixed(1))}$`, 600, 66, A(k, T.sl) * so); lf('sd', `$${DE} = ${X_(d >= 1 ? '1' : d.toFixed(2))}$`, 600, 66, A(k, T.sl) * so, { x: 380 });
  lf('pt', '证明', 610, 50, A(k, T.st), bold); lf('pc0', `$0 < |${x_} - 2| < ${DE}$`, 610, 66, A(k, T.st), { x: 210 });
  lf('pc', `$|${Y_('x^2')} - ${Y_('4')}| = ${hc('q', `|${x_} + 2|`)}\\,${hc('p', `|${x_} - 2|`)}$`, 725, 70, A(k, T.c1)); lf('pc2', `$${hc('a', `< ${hc('w', '5')} \\cdot ${hc('r', FR(EP, '5'))}`)} ${hc('z', `= ${EP}`)}$`, 830, 70, FLA(k, T.c2), { x: 300 }); flow(k, null, 'pc2', { w: 'pc/q', r: 'mn/r' }, T.c2); show('pc2', 'z', A(k, T.f));
  say(k, [[T.a, '那 δ 直接取五分之 ε，行不行？'], [T.e, '你要是给个大的，ε 等于 10'], [T.d, 'δ 就是 2，x 能一路跑到 4'], [T.o, '4 的平方是 16，出界了'], [T.w, '因为它坏了规矩：离 2 不到 1'], [T.r, '守住规矩，窗口最多就是 1'], [T.mn, '两个都要满足，就取小的那个'], [T.sl, 'ε 大的时候，用 1'], [T.sm, 'ε 小下来，就用五分之 ε'], [T.st, '还是正着走一遍，从 δ 出发'], [T.c1, '高度的误差，是两块相乘'], [T.c2 - 2.2, '倍数不到 5，x 误差不到五分之 ε'], [T.f, '乘起来不到 ε，极限就是 4']]);
}

// ── 1.2.4 唯一性
const GU = mkG({ x: [-0.35, 3], y: [1.2, 5.4], box: [900, 165, 1780, 850] }), UA = 1.6, UX = 1.75;
const uax = (l, a = 1) => { const [x0, y0, x1, y1] = GU.box, ox = PT(GU, 0, 0)[0]; seg2([x0, y1], [x1 - 4, y1], C.axis, 2.5, a); seg2([ox, y1], [ox, y0 + 4], C.axis, 2.5, a); const hd = (x, y, r) => { ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.rotate(r); ctx.strokeStyle = C.axis; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-14, -9); ctx.lineTo(0, 0); ctx.lineTo(-14, 9); ctx.stroke(); ctx.restore(); }; hd(x1, y1, 0); hd(ox, y0, -Math.PI / 2);
  put('uxl', `$${x_}$`, { x: x1 + 18, y: y1, size: 42, a, extra: HALO, at: [x1, y1] }); put('uyl', `$${fx}$`, { x: ox + 26, y: y0 + 4, size: 42, a, extra: HALO, at: [ox, y0] }); const p = PT(GU, UA, 0)[0]; seg2([p, y1 - 8], [p, y1 + 8], C.axis, 2.5, a); put('uat', `$${X_('a')}$`, { x: p, y: y1 + 44, size: 40, a, anchor: 'c', extra: HALO, at: [p, y1] });
  [[3, l[0], Y_], [4, l[1], U_]].forEach(([v, h, c], i) => { const q = PT(GU, 0, v); seg2([ox - 8, q[1]], [ox + 8, q[1]], C.axis, 2.5, a); put('ut' + i, `$${hc('t', c(h))}$`, { x: ox - 24, y: q[1], size: 46, a, anchor: 'r', extra: HALO, at: q }); }); return ox; };
const strip = (lo, hi, a, c, d = 0) => { if (a <= 0.001) return; const ox = PT(GU, 0, 0)[0], p = PT(GU, 0, hi)[1] + d, q = PT(GU, 0, lo)[1] - d; seg2([ox, p], [1780, p], c, 4, a, [1, 9]); seg2([ox, q], [1780, q], c, 4, a, [1, 9]); seg2([ox, p + 2], [ox, q - 2], c, 11, a); };
const wnd = (d, a, c, y) => { if (a <= 0.001) return; const [, y0, , y1] = GU.box, p = PT(GU, UA - d, 0)[0], q = PT(GU, UA + d, 0)[0]; for (const v of [p, q]) seg2([v, y0 + 20], [v, y1], c, 4, a, [1, 9]); seg2([p, y], [q, y], c, 11, a); };
function uniq(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, eq: 4.5, two: 9, gp: 13, e: 17, b1: 21.5, b2: 26, sep: 30, d1: 34.5, d2: 38.5, mn: 42.5, x: 46.5, lo: 50, hi: 53, no: 56.5 };
  const b1 = A(k, T.b1), b2 = A(k, T.b2), w1 = A(k, T.d1), w2 = A(k, T.d2), mn = A(k, T.mn), xx = A(k, T.x), ox = uax(['3', '4'], 1), gp = A(k, T.gp), y3 = PT(GU, 0, 3)[1], y4 = PT(GU, 0, 4)[1];
  { const g = gp * (1 - b1), X = ox + 60; if (g) { arrowS([X, (y3 + y4) / 2], [X, y4 + 3], C.ink, 5, g); arrowS([X, (y3 + y4) / 2], [X, y3 - 3], C.ink, 5, g); put('ug', '$1$', { x: X + 24, y: (y3 + y4) / 2 + 20, size: 46, a: g * (1 - b1), extra: HALO, at: [X, y3] }); } }
  strip(2.5, 3.5, b1, C.crimD, 2); strip(3.5, 4.5, b2, C.u, 2);
  const Y1 = GU.box[3]; wnd(0.85, w1 * (1 - 0.8 * mn), C.crimD, Y1); wnd(0.45, w2 * (1 - mn), C.u, Y1); wnd(0.45, mn, C.amb, Y1); { const p = PT(GU, UA + 0.85, 0)[0], q = PT(GU, UA - 0.45, 0)[0]; put('ud1', `$${Y_('\\delta_1')}$`, { x: p, y: 160, size: 40, a: w1 * (1 - mn), anchor: 'c', extra: HALO, at: [p, 190] }); put('ud2', `$${U_('\\delta_2')}$`, { x: q, y: 160, size: 40, a: w2 * (1 - mn), anchor: 'c', extra: HALO, at: [q, 190] }); }
  const p = PT(GU, UX, 0)[0], lo = A(k, T.lo), hi = A(k, T.hi), no = A(k, T.no), q3 = PT(GU, 0, 3.05)[1], q4 = PT(GU, 0, 3.9)[1]; if (xx) { seg2([p, Y1], [p, lerp(Y1, 200, ease.outCubic(seg(k, Q(T.x), Q(T.x) + 1)))], C.amb, 5, xx); glow([p, Y1], 12, C.amb, xx); put('uxx', `$${x_}$`, { x: p + 10, y: Y1 - 34, size: 44, a: xx, extra: HALO, at: [p, Y1] }); } glow([p, q3], 16, C.crimD, lo); glow([p, q4], 16, C.u, hi);
  if (no) { const h = 26; seg2([p + 90 - h, (q3 + q4) / 2 - h], [p + 90 + h, (q3 + q4) / 2 + h], C.red, 11, no); seg2([p + 90 - h, (q3 + q4) / 2 + h], [p + 90 + h, (q3 + q4) / 2 - h], C.red, 11, no); }
  const LI = (key, L, c, y, a) => lf(key, `$\\lim\\limits_{${x_} ${X_('\\to')} ${X_('a')}} ${fx} = ${hc('L', c(L))}$`, y, 78, a);
  LI('u1', '3', Y_, 215, A(k, T.eq)); LI('u2', '4', U_, 335, A(k, T.two)); lf('u3', `$${EP} = ${Y_('0.5')}$`, 470, 72, A(k, T.e));
  lf('u4', `离 $${Y_('3')}$ 不到 $0.5$：在下面`, 580, 50, b1); lf('u5', `离 $${U_('4')}$ 不到 $0.5$：在上面`, 660, 50, b2); lf('u6', '一个 $x$，只有一个高度', 780, 56, no, bold);
  say(k, [[T.a, '最后一个问题：极限会不会有两个？'], [T.eq, '极限等于 3，写的是等号'], [T.two, '要是它又等于 4，等号就乱套了'], [T.gp, '假设真有两个，3 和 4 隔着 1'], [T.e, '那 ε 就取一半，0.5'], [T.b1, '离 3 不到 0.5，得在下面这层'], [T.b2, '离 4 不到 0.5，得在上面这层'], [T.sep, '两层楼，中间不通'], [T.d1, '极限是 3：δ₁ 窗口里，全在楼下'], [T.d2, '极限是 4：δ₂ 窗口里，全在楼上'], [T.mn, '取小的窗口，两句话都得成立'], [T.x, '在里面随便挑一个 x'], [T.lo, '它的高度，得在楼下'], [T.hi, '又得在楼上'], [T.no, '可一个 x，只有一个高度，矛盾']]);
}
function uniq2(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, e: 5, f: 9.5, w1: 13, w2: 17, sm: 21, lt: 25.5, eq: 30, no: 34, fin: 38 };
  const sw = A(k, T.a), fo = 1 - seg(k, 0, 0.7), ox = uax([sw ? 'L' : '3', sw ? 'M' : '4']); if (sw) { show('ut0', 't', sw); show('ut1', 't', sw); }
  const Y1 = GU.box[3], p = PT(GU, UX, 0)[0], y3 = PT(GU, 0, 3)[1], y4 = PT(GU, 0, 4)[1], ff = A(k, T.f), v = lerp(3.05, 3.42, GL(k, T.f, 1.6)), yf = PT(GU, 0, v)[1], a1 = GL(k, T.w1, 1.4), a2 = GL(k, T.w2, 1.4);
  strip(2.5, 3.5, fo, C.crimD, 2); strip(3.5, 4.5, fo, C.u, 2); wnd(0.45, 1, C.amb, Y1); seg2([p, Y1], [p, 200], C.amb, 5, 1); glow([p, Y1], 12, C.amb); put('uxx', `$${x_}$`, { x: p + 10, y: Y1 - 34, size: 44, extra: HALO, at: [p, Y1] });
  { const no = fo, q3 = PT(GU, 0, 3.05)[1], q4 = PT(GU, 0, 3.9)[1], h = 26, m = (q3 + q4) / 2; glow([p, q3], 16, C.crimD, Math.max(fo, 0)); glow([p, q4], 16, C.u, fo); if (no) { seg2([p + 90 - h, m - h], [p + 90 + h, m + h], C.red, 11, no); seg2([p + 90 - h, m + h], [p + 90 + h, m - h], C.red, 11, no); } }
  for (const [y, c] of [[y3, C.crimD], [y4, C.u]]) seg2([ox, y], [1780, y], c, 4, 1 - fo, [1, 9]);
  if (a1 > 0) { seg2([p - 34, y3], [p - 34, lerp(y3, yf, a1)], C.crimD, 11); tagP('uw1', `$< ${EP}$`, [p - 34, (y3 + yf) / 2], -16, 0, seg(a1, 0.7, 1), { anchor: 'r', size: 44 }); } if (a2 > 0) { seg2([p - 34, yf], [p - 34, lerp(yf, y4, a2)], C.u, 11); tagP('uw2', `$< ${EP}$`, [p - 34, (y4 + yf) / 2], -16, 0, seg(a2, 0.7, 1), { anchor: 'r', size: 44 }); }
  if (ff) { glow([p, yf], 16, C.crim, ff); tagP('uf', `$${fx}$`, [p, yf], 26, 0, ff, { size: 44 }); }
  const LI = (key, L, c, y) => { lf(key, `$\\lim\\limits_{${x_} ${X_('\\to')} ${X_('a')}} ${fx} = ${hc('L', c(L))}$`, y, 78); if (sw) show(key, 'L', sw); }; LI('u1', sw ? 'L' : '3', Y_, 215); LI('u2', sw ? 'M' : '4', U_, 335);
  lf('u3', `$${EP} = ${Y_('0.5')}$`, 470, 72, fo); lf('u4', `离 $${Y_('3')}$ 不到 $0.5$：在下面`, 580, 50, fo); lf('u5', `离 $${U_('4')}$ 不到 $0.5$：在上面`, 660, 50, fo); lf('u6', '一个 $x$，只有一个高度', 780, 56, fo, bold);
  const LM = `|${Y_('L')} - ${U_('M')}|`; lf('v0', `$${EP} = ${FR(LM, '2')}$`, 470, 72, A(k, T.e));
  lf('v1', `$${LM} \\le |${Y_('L')} - ${fx}| + |${fx} - ${U_('M')}|$`, 610, 54, A(k, T.sm)); lf('v2', `$< ${EP} + ${EP} ${hc('z', `= ${LM}`)}$`, 705, 54, A(k, T.lt), { x: 190 }); show('v2', 'z', A(k, T.eq)); lf('v3', '自己比自己还小，矛盾', 815, 56, A(k, T.no), bold);
  say(k, [[T.a, '换成任意两个数，L 和 M'], [T.e, 'ε 还是取它们距离的一半'], [T.f, 'f(x) 在哪儿都行，先放这里'], [T.w1, '从 L 走到 f(x)，不到 ε'], [T.w2, '从 f(x) 走到 M，也不到 ε'], [T.sm, 'L 到 M 直着走，不会比绕道远'], [T.lt, '两段加起来，不到两个 ε'], [T.eq, '可两个 ε，正好是 L 到 M'], [T.no, '自己比自己还小，不可能'], [T.fin, '所以极限只有一个，放心写等号']]);
}
const EP_SCENES = { hook, title, why, game, wrong, defn, find, proof, quad, tame, minn, uniq, uniq2 };
const EP_CONT = new Set(['game', 'wrong', 'defn', 'proof', 'tame', 'minn', 'uniq2']);
const EP_FADE = new Set(['hook>title', 'title>why']);
const EP_KPOF = { why: 1, game: 1, wrong: 1, defn: 1, find: 2, proof: 2, quad: 3, tame: 3, minn: 3, uniq: 4, uniq2: 4 };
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
