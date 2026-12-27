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
const ROWS = []; let LASTA = null;
const TOUCHED = new Set();   // 被动过透明度/显隐的格子：每帧开头恢复原样，拖进度条跳着看也不会缺字
const untouch = () => { for (const e of TOUCHED) { e.style.visibility = ''; e.style.opacity = ''; } TOUCHED.clear(); ROWS.length = 0; LASTA = null; };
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
const A = (k, k0, d = 0.8) => { const s = Q(k0); if (k0 > 0) cue('ev' + CURSHOT + k0, 'pop', k >= s && k < s + 0.3); const v = ease.outCubic(seg(k, s, s + Math.min(d, 0.4))); LASTA = { k, k0, v }; return v; };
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
// ── 2026-12-25 重做 1.2、1.3 时加的
/** 本幕最后 d 个单位淡出（画面连着的幕收尾用） */
const tailA = (k, s, d = 0.9) => 1 - seg(k, KLEN(s) - d, KLEN(s) - 0.1);
/** 两条横虚线（高度的要求）：从 y 轴画到右边；l 写了就标 l+ε、l−ε */
function hLines(g, y, e, a, { c = C.crimD, l, eps = Y_('\\varepsilon'), key = 'hl' } = {}) {
  if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, ax = clamp(PT(g, 0, 0)[0], x0, x1), P = PT(g, 0, y + e)[1], Z = PT(g, 0, y - e)[1];
  if (P >= y0 - 2) seg2([ax, P], [x1, P], c, 4, a, [1, 9]); if (Z <= y1 + 2) seg2([ax, Z], [x1, Z], c, 4, a, [1, 9]); seg2([ax, Math.max(P, y0)], [ax, Math.min(Z, y1)], c, 11, a);
  if (l !== undefined) { const w = clamp((Z - P - 44) / 30, 0, 1); put(key + 'p', `$${l} + ${eps}$`, { x: x1 + 8, y: P - 2, size: 34, a: a * w, extra: HALO, at: [x1, P] }); put(key + 'm', `$${l} - ${eps}$`, { x: x1 + 8, y: Z + 2, size: 34, a: a * w, extra: HALO, at: [x1, Z] }); }
}
/** 两条竖虚线（x 的窗口）：l 写了就标 l−δ、l+δ */
function vLines(g, x, d, a, { c = C.amb, l, top, key = 'vl' } = {}) {
  if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, ay = clamp(PT(g, 0, 0)[1], y0, y1), p = PT(g, x - d, 0)[0], q = PT(g, x + d, 0)[0], t = top ?? y0;
  if (p >= x0) seg2([p, t], [p, ay], c, 4, a, [1, 9]); if (q <= x1) seg2([q, t], [q, ay], c, 4, a, [1, 9]); seg2([Math.max(p, x0), ay], [Math.min(q, x1), ay], c, 11, a);
  if (l !== undefined) { const w = clamp(((q - p) / 2 - 78) / 20, 0, 1), D = X_('\\delta'); if (p > x0) put(key + 'm', `$${l} - ${D}$`, { x: p, y: ay + 42, size: 34, a: a * w, anchor: 'c', extra: HALO, at: [p, ay] }); if (q < x1) put(key + 'p', `$${l} + ${D}$`, { x: q, y: ay + 42, size: 34, a: a * w, anchor: 'c', extra: HALO, at: [q, ay] }); }
}
/** 越靠近 0 抖得越快的曲线 y = amp(x)·sin(1/x)（x 对称画两边）：每个来回都采样，密到分不开就填实 */
function wiggle(g, amp, X, { a = 1, u = 1, colr = C.crim, w = 6, c = 1 } = {}) {
  if (a <= 0.001) return; const [x0, y0, x1, y1] = g.box, hm = Math.min(X, Math.max(UNPT(g, x1, 0)[0], -UNPT(g, x0, 0)[0])), v0 = c / hm, vd = Math.max(v0 + 12, Math.sqrt(g.sx * c / 1.6)), v1 = lerp(v0, vd, u), N = Math.min(9000, Math.ceil((v1 - v0) / 0.12));
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.globalAlpha = a; ctx.strokeStyle = ctx.fillStyle = colr; ctx.lineWidth = LW(w); ctx.lineJoin = 'round';
  for (const sd of [1, -1]) { ctx.beginPath(); for (let j = 0; j <= N; j++) { const v = lerp(v0, v1, j / N), h = c / v; ctx.lineTo(...PT(g, sd * h, amp(h) * Math.sin(sd * v))); } ctx.stroke(); if (u >= 1) { const h = c / v1; ctx.beginPath(); for (let j = 0; j <= 40; j++) ctx.lineTo(...PT(g, sd * h * j / 40, amp(h * j / 40))); for (let j = 40; j >= 0; j--) ctx.lineTo(...PT(g, sd * h * j / 40, -amp(h * j / 40))); ctx.fill(); } } ctx.restore();
}
/** 色块（面积、长条）：浅色填充 + 细边 */
function blk(x, y, w, h, colr, a = 1, f = 0.16) { if (a <= 0.001 || Math.abs(w) < 0.3 || Math.abs(h) < 0.3) return; ctx.save(); ctx.globalAlpha = a * f; ctx.fillStyle = colr; ctx.fillRect(x, y, w, h); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h); ctx.restore(); }
const polyF = (P, colr, f, a = 1, w = 2.4) => { if (a <= 0.001) return; ctx.save(); ctx.beginPath(); P.forEach(p => ctx.lineTo(...p)); ctx.closePath(); ctx.globalAlpha = a * f; ctx.fillStyle = colr; ctx.fill(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore(); };

// ════════ 自动代入（2026-12-26）════════
/** 一行里的每个字（KaTeX 的叶子），带位置 */
const TXT = s => s.replace(/[\u200b\s]/g, '');
function leaves(n) {
  const out = [], sc = wrapEl.getBoundingClientRect().width / 1920; n.querySelectorAll('.katex-html').forEach(h => { const w = document.createTreeWalker(h, NodeFilter.SHOW_TEXT); let q; while ((q = w.nextNode())) { const s = TXT(q.nodeValue); if (!s) continue; const el = q.parentElement, r = el.getBoundingClientRect(); if (!(r.width > 0)) continue; const [x, y] = toStage(r); out.push({ el, s, x, y, w: r.width / sc }); } }); return out;
}
const sn_ = n => leaves(n).map(l => l.s).join('');
const OPW = s => /^[=+\-−·⋅()\[\]|,<>≤≥→⇒≈{}]$/.test(s) ? 0.3 : 1;
/** 两行字的最长公共子序列（按权重），返回 [得分, [[来源序号, 目标序号], …]] */
function lcsW(a, b) {
  const n = a.length, m = b.length, D = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) D[i][j] = Math.max(D[i + 1][j], D[i][j + 1], a[i].s === b[j].s ? D[i + 1][j + 1] + OPW(b[j].s) : 0);
  const P = []; let i = 0, j = 0; while (i < n && j < m) { if (a[i].s === b[j].s && Math.abs(D[i][j] - D[i + 1][j + 1] - OPW(b[j].s)) < 1e-4) { P.push([i, j]); i++; j++; } else if (D[i + 1][j] >= D[i][j + 1]) i++; else j++; } return [D[0][0], P];
}
/** 写一行。透明度用 A(k, 时刻) 给出时，这一行里和已经在屏幕上的某一行相同的字，花约 2 秒从那里走过来，其余的随后淡入。o.nf = true 不要这个动画；o.min 是最少要有几成相同 */
function autoRow(key, tex, o) {
  const L = LASTA; LASTA = null; const { nf, min = /[\u4e00-\u9fff]/.test(tex) ? 0.75 : 0.5, ...q } = o, plain = () => { const n = put(key, tex, q); if (n && (q.a ?? 1) > 0.99) ROWS.push([key, n]); return n; };
  if (nf || (typeof EP_NF !== 'undefined' && EP_NF.has(CURSHOT + '.' + key)) || !L || q.a !== L.v || L.k0 < 0.6 || !(L.v > 0) || !tex.includes('$')) return plain();
  const u = seg(L.k, Q(L.k0), Q(L.k0) + FD); if (u >= 1) return plain();
  const n = put(key, tex, { ...q, a: 1 }); if (!n) return n; const D = leaves(n), tot = D.reduce((s, d) => s + OPW(d.s), 0); let best = null;
  for (const [sk, sn] of ROWS) { if (sk === key || !used.has(sk)) continue; const S = leaves(sn); if (!S.length) continue; const [sc, P] = lcsW(S, D); if (P.filter(p => OPW(D[p[1]].s) === 1).length >= 2 && sc / tot >= min && (!best || sc > best.sc + 1e-6 || (sc > best.sc - 1e-6))) best = { sc, P, S, sn }; }
  if (!best) { n.style.opacity = q.a; return n; }
  if (window.__CHECK) (window.__FLY ||= {})[CURSHOT + '.' + key] = [sn_(best.sn), sn_(n)];
  GAP(L.k0, 0, FD); n.style.opacity = Math.max(0.0011, ease.inOutCubic(seg(u, 0.05, 0.75))); const e = ease.inOutCubic(u);
  { // 中间隔着的行先让一让（变淡），飞过去以后再亮回来
    const R = m => m.getBoundingClientRect(), a = R(best.sn), b = R(n), y0 = Math.min(a.top + a.bottom, b.top + b.bottom) / 2, y1 = Math.max(a.top + a.bottom, b.top + b.bottom) / 2, x0 = Math.min(a.left, b.left), x1 = Math.max(a.right, b.right), dim = 1 - 0.86 * Math.min(1, seg(u, 0, 0.16), 1 - seg(u, 0.8, 1));
    for (const [sk, m] of ROWS) if (m !== best.sn && m !== n && used.has(sk)) { const q = R(m), c = (q.top + q.bottom) / 2; if (c > y0 + 4 && c < y1 - 4 && q.left < x1 && q.right > x0) m.style.opacity = dim; }
  }
  best.P.forEach(([i, j]) => { const s = best.S[i], d = D[j], sS = pxOf(s.el), sD = pxOf(d.el), cS = glyphColor(s.el), cD = glyphColor(d.el), arc = Math.abs(s.y - d.y) < 60 && Math.abs(s.x - d.x) > 60 ? (s.y < 300 ? -112 : 84) : 0; TOUCHED.add(d.el); d.el.style.visibility = 'hidden'; ghost(`${key}~a${j}`, d.el, lerp(s.x, d.x, e), lerp(s.y, d.y, e) - arc * Math.sin(Math.PI * e), lerp(sS, sD, e), cS === cD ? null : mixC(cS, cD, seg(e, 0.6, 1)), 1); const gn = nodes.get(`${key}~a${j}`); if (gn) gn.dataset.g = 1; });
  return n;
}
// 1.3 极限的计算（2026-12-25 重做）。全集追一个问题：不想每次都从 ε-δ 证起，极限怎么算？工具一个个造出来，最后拿下 sin x / x。
// 颜色：x = 宝蓝；f、函数值、极限 = 金棕；第二个函数 g = 青；要约掉的 x − 2 用红线划掉。
const EPNO = '1.3', EPZH = '极限的计算', EPEN = 'Computing Limits', EPWEL = '', EPSAY = '极限的计算';
const KPN = { 1: ['极限运算法则及其证明', 'Limit Laws & Their Proofs'], 2: ['直接代入', 'Direct Substitution'], 3: ['代数变形求极限', 'Algebraic Manipulation'], 4: ['夹逼定理', 'The Squeeze Theorem'], 5: ['重要极限 sin x / x → 1', 'The Limit of sin x / x'], 6: ['怎样选择求极限的方法', 'Choosing a Method'] };
const lf = (key, tex, y, size, a = 1, o = {}) => autoRow(key, tex, { x: 80, y, size, a, extra: HALO, ...o });
const mk = (key, tex, x, y, size, a = 1, o = {}) => autoRow(key, tex, { x, y, size, a, anchor: 'c', extra: HALO, ...o });
const FR = (n, d) => `\\dfrac{${n}}{${d}}`, x_ = X_('x'), EP = '\\varepsilon', F_ = Y_('f(x)'), Gx = U_('g(x)'), p_ = Y_('p'), q_ = U_('q'), en = s => ` <span style="font-size:.62em;color:${C.ink2}">${s}</span>`, bold = { weight: 700 };
const LT = at => `\\lim\\limits_{${x_} ${X_('\\to')} ${X_(at)}}`, sc = x => Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x;

// ── 开头：上面奔着 0，下面也奔着 0
const GH = mkG({ x: [-0.25, 1.7], y: [-0.18, 1.5], box: [420, 90, 1500, 740] });
function hook(t, k) {
  const R = roll(k, 3 * B, [[1, 2], [1, 4], [2, 8], [2, 16]], true), g = ease.outCubic(seg(k, 0, 1.6 * B)), x = 1.35 * 0.88 ** R.i, a = seg(k, 1.4 * B, 1.8 * B), P = PT(GH, x, 0), S = PT(GH, x, Math.sin(x)), Y = PT(GH, x, x);
  cue('hk1', 'tick', a > 0 && a < 1); seg2([420, P[1]], [1500, P[1]], C.axis, 2.5, g); curve(GH, v => v, 0, 1.5 * g, { w: 8, n: 2, colr: C.amb }); curve(GH, Math.sin, 0, 1.65 * g, { w: 8, colr: C.crimD });
  mk('h1', `$${Y_(`\\sin x`)}$`, ...PT(GH, 1.6, 0.86), 52, seg(k, B, 1.4 * B)); mk('h2', `$${X_('x')}$`, ...PT(GH, 1.38, 1.5), 52, seg(k, B, 1.4 * B));
  seg2([P[0] - 5, P[1]], [P[0] - 5, S[1]], C.crimD, 9, a); seg2([P[0] + 5, P[1]], [P[0] + 5, Y[1]], C.amb, 9, a); glow(S, 13, C.crimD, a); glow(Y, 13, C.amb, a);
  mk('hf', `$${FR(Y_('\\sin x'), X_('x'))}$`, 640, 270, 92, seg(k, 3 * B, 3.6 * B)); mk('hq', '0 除以 0，等于几？', 960, 850, 76, ease.inOutCubic(seg(k, 9.4 * B, 11 * B)), bold);
  say(k, [[0, '上面奔着 0，下面也奔着 0'], [5.4 * B, '一除，会奔着几？'], [9.4 * B, '0 除以 0，等于几？']], true);
}
const title = titleScene;

// ── 1.3.1 加、乘、除
const LAW = (op, L, M, r) => `${LT('a')} \\big(${F_} ${op} ${Gx}\\big) = ${L} ${op} ${M}${r}`;
const HD = (a1, a2) => { lf('hf', `$${LT('a')} ${F_} = ${hc('r', Y_('3'))}$`, 212, 72, a1); lf('hg', `$${LT('a')} ${Gx} = ${hc('r', U_('2'))}$`, 212, 72, a2, { x: 480 }); };
function sum(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, ask: 5, f: 9.5, g: 14, st: 18.5, tot: 22, sh: 26, no: 31, e: 35, half: 39, both: 43.5, win: 47.5, law: 51.5 };
  const u = GL(k, T.st, 2.6), R = roll(k, T.sh, [[2, 1], [2, 2], [2, 4]], false, { ding: true }), rs = GL(k, T.no, 1.6), z = rs > 0 ? rs : 0.72 ** R.i, p = 0.6 * z, q = 0.5 * z, H = 100, Y0 = 860, W = 150, X1 = 980, X2 = 1210, X3 = 1520, a1 = A(k, T.f), a2 = A(k, T.g);
  HD(A(k, T.f), A(k, T.g)); lf('s0', `$${LT('a')} \\big(${F_} + ${Gx}\\big) = {?}$`, 345, 72, A(k, 1.6) * OUT(k, T.law - 0.8));
  const base = seg(k, 0.3, 1.4); seg2([940, Y0], [1780, Y0], C.axis, 2.5, base);
  const B_ = (x0, y0, x1, y1, h, c, a, lab, key) => { blk(x0, y0 - h * H, W, h * H, c, a * (1 - 0)); if (lab) mk(key, `$${lab}$`, x0 + W / 2, y0 - h * H / 2, 56, a); if (u > 0) { const x = lerp(x0, x1, u), y = lerp(y0, y1, u); blk(x, y - h * H, W, h * H, c, a, 0.16 * seg(u, 0.1, 0.5)); if (lab) mk(key + 'c', `$${lab}$`, x + W / 2, y - h * H / 2, 56, a); } };
  B_(X1, Y0, X3, Y0, 3, C.crimD, a1, Y_('3'), 'b3'); B_(X2, Y0, X3, Y0 - 3 * H, 2, C.u, a2, U_('2'), 'b2'); B_(X1, Y0 - 3 * H, X3, Y0 - 5 * H, p, C.crimD, a1); B_(X2, Y0 - 2 * H, X3, Y0 - (5 + p) * H, q, C.u, a2);
  { const vis = clamp((z - 0.55) / 0.2, 0, 1); mk('lp', `$${p_}$`, X1 + W + 26, Y0 - (3 + p / 2) * H, 44, a1 * vis); mk('lq', `$${q_}$`, X2 + W + 26, Y0 - (2 + q / 2) * H, 44, a2 * vis); const w = seg(u, 0.95, 1) * vis; mk('lp2', `$${p_}$`, X3 + W + 26, Y0 - (5 + p / 2) * H, 44, w); mk('lq2', `$${q_}$`, X3 + W + 26, Y0 - (5 + p + q / 2) * H, 44, w); }
  mk('nf', `$${F_}$`, X1 + W / 2, Y0 + 44, 42, a1); mk('ng', `$${Gx}$`, X2 + W / 2, Y0 + 44, 42, a2); mk('nfg', `$${F_} + ${Gx}$`, X3 + W / 2, Y0 + 44, 42, seg(u, 0.9, 1));
  { const a = seg(u, 0.95, 1), y = Y0 - 5 * H; seg2([X3 - 60, y], [X3 + W + 90, y], C.ink, 4, a, [1, 9]); mk('l5', '$5$', X3 - 84, y, 44, a); const e = A(k, T.e), y2 = Y0 - 6.24 * H; seg2([X3 - 60, y2], [X3 + W + 90, y2], C.red, 4, e, [1, 9]); mk('l5e', `$5 + ${EP}$`, X3 - 110, y2, 44, e); }
  lf('s1', `总误差 $= ${p_} + ${q_}$`, 470, 60, A(k, T.tot)); lf('s2', `要求：总误差 $< ${EP}$`, 575, 60, A(k, T.e));
  lf('s3', `$|${p_}| < ${FR(EP, '2')} \\qquad |${q_}| < ${FR(EP, '2')}$`, 690, 66, A(k, T.half)); lf('s4', `$|${p_} + ${q_}| \\le |${p_}| + |${q_}| < ${EP}$`, 815, 66, A(k, T.both));
  lf('law1', `$${LT('a')} \\big(${F_} + ${Gx}\\big) = ${hc('L', Y_('3'))} + ${hc('M', U_('2'))}$`, 345, 72, FLA(k, T.law)); flow(k, null, 'law1', { L: 'hf/r', M: 'hg/r' }, T.law);
  say(k, [[T.a, '每个极限都从 ε-δ 证起，太累了'], [T.ask, '能不能拆成小块，一块一块算？'], [T.f, 'f(x) 奔着 3，还差的这点叫 p'], [T.g, 'g(x) 奔着 2，还差的叫 q'], [T.st, '加起来，就是把它们叠在一起'], [T.tot, '比 5 多出来的，就是 p 加 q'], [T.sh, 'x 越走越近，p 和 q 一起缩没'], [T.no, '光看着没了不算，要接得住 ε'], [T.e, '你要总误差不到 ε'], [T.half, '那就一人一半，各自不到二分之 ε'], [T.both, '合起来，正好不到 ε'], [T.win, '两边的窗口取小的，就都做得到'], [T.law - 2, '和的极限，就是极限的和']]);
}
function prod(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, in: 5, s1: 9, s2: 12, s3: 15, tot: 18.5, sh: 22.5, one: 28, cor: 32, sum: 36, div: 41, fin: 45.5, gen: 49.5, law: 54, sb: 58.5 };
  const U = 150, X0 = 1120, Y0 = 800, R = roll(k, T.sh, [[2, 1], [2, 2], [2, 4]], false, { ding: true }), rs = GL(k, T.one, 1.6), z = rs > 0 ? rs : 0.72 ** R.i, p = 0.62 * z, q = 0.52 * z, W = 3 * U, H = 2 * U, P = p * U, Qh = q * U, gr = ease.inOutCubic(seg(k, 0.4, 2)), vis = clamp((z - 0.3) / 0.2, 0, 1);
  HD(1, 1); if (k < Q(T.law)) lf('p0', `$${LT('a')} \\big(${F_} \\cdot ${Gx}\\big) = {?}$`, 335, 72, A(k, 1.6) * OUT(k, T.law - 0.8));
  blk(X0, Y0 - H - Qh, (W + P) * gr, H + Qh, C.ink, 1, 0.04); mk('pf', `$${F_} = 3 + ${p_}$`, X0 + (W + P) / 2, Y0 + 46, 44, A(k, 2.4)); put('pg', `$${Gx} = 2 + ${q_}$`, { x: X0 - 24, y: Y0 - (H + Qh) / 2, size: 44, a: A(k, 2.4), anchor: 'r', extra: HALO });
  const ai = A(k, T.in), a1 = A(k, T.s1), a2 = A(k, T.s2), a3 = A(k, T.s3); blk(X0, Y0 - H, W, H, C.amb, ai, 0.14); mk('m6', '$3 \\times 2 = 6$', X0 + W / 2, Y0 - H / 2, 56, ai);
  blk(X0 + W, Y0 - H, P, H, C.crimD, a1, 0.3); mk('m1', `$2${p_}$`, X0 + W + P / 2, Y0 - H / 2, 44, a1 * vis); blk(X0, Y0 - H - Qh, W, Qh, C.u, a2, 0.3); mk('m2', `$3${q_}$`, X0 + W / 2, Y0 - H - Qh / 2, 44, a2 * vis); blk(X0 + W, Y0 - H - Qh, P, Qh, C.red, a3, 0.3); mk('m3', `$${p_}${q_}$`, X0 + W + P / 2, Y0 - H - Qh / 2, 40, a3 * vis);
  lf('p1', `多出来 $= ${hc('a', `2${p_}`)} + ${hc('b', `3${q_}`)} + ${hc('c', `${p_}${q_}`)}$`, 450, 60, A(k, T.tot)); lf('p2', `先让 $|${p_}| < 1$`, 550, 58, A(k, T.one)); lf('p3', `$|${p_}${q_}| < |${q_}|$`, 550, 60, A(k, T.cor), { x: 420 });
  const gn = A(k, T.gen); lf('p4', `多出来 $< 2|${p_}| + 4|${q_}|$`, 650, 60, A(k, T.sum)); lf('p5', `$|${p_}| < ${FR(EP, '4')} \\qquad |${q_}| < ${FR(EP, '8')}$`, 755, 64, A(k, T.div)); lf('p6', `$< 2 \\cdot ${FR(EP, '4')} + 4 \\cdot ${FR(EP, '8')} = ${EP}$`, 870, 64, A(k, T.fin) * (1 - gn), { x: 200 });
  lf('p7', `换成 $${Y_('L')}$、$${U_('M')}$：$< |${U_('M')}|\\,|${p_}| + (|${Y_('L')}| + 1)\\,|${q_}|$`, 870, 54, gn);
  const lw = A(k, T.sb); lf('law2', `$${LT('a')} \\big(${F_} \\cdot ${Gx}\\big) = ${hc('L', Y_('3'))} \\cdot ${hc('M', U_('2'))}$`, 335, 72, FLA(k, T.law)); flow(k, null, 'law2', { L: 'hf/r', M: 'hg/r' }, T.law);
  put('lsb', `$${F_} - ${Gx} = ${F_} + (-1) \\cdot ${Gx}$`, { x: 1150, y: 250, size: 54, a: lw, extra: HALO });
  say(k, [[T.a, '乘法呢？长乘宽，是一块面积'], [T.in, '里面这块 3 乘 2，是我们要的'], [T.s1, '右边多出一条，2 乘 p'], [T.s2, '上边多出一条，3 乘 q'], [T.s3, '角上还有一小块，p 乘 q'], [T.tot, '误差就是这三块'], [T.sh, 'p 和 q 一缩，三块全没了'], [T.one, '来接 ε：先让 p 不到 1'], [T.cor, '角上那块，就比 q 还小'], [T.sum, '算下来，不到 2 份 p 加 4 份 q'], [T.div, 'p 分到四分之 ε，q 分到八分之 ε'], [T.fin, '加起来正好不到 ε'], [T.gen, '换成 L 和 M，只是份数变了'], [T.law - 2, '积的极限，就是极限的积'], [T.sb, '减法呢？减 g，就是加上负 1 倍 g']]);
}
const GQ = mkG({ x: [-0.4, 4.3], y: [-0.3, 3.3], box: [960, 165, 1780, 850] }), rc = x => 1 / x;
function quo(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, gr: 5, go: 9.5, d: 14.5, top: 19, bad: 23, w: 29, two: 33.5, le: 37.5, e: 42, M: 46.5, M2: 51, nz: 55.5, law: 60 };
  const m = GL(k, T.go, 3), b = GL(k, T.bad, 3.2), bk = GL(k, T.w, 1.8), x = lerp(lerp(lerp(3.4, 2.12, m), 0.32, b), 2.5, bk), g = A(k, T.gr), gn = A(k, T.M), wz = 1 - gn, w = A(k, T.w + 2);
  axes(GQ, g, { xt: [gn ? [2, 'M'] : 2], yt: [[0.5, gn ? '\\tfrac{1}{M}' : '\\tfrac{1}{2}']], xl: 'g', yl: '', gr: ease.outCubic(seg(k, Q(T.gr), Q(T.gr) + 1.3)) }); curve(GQ, rc, 0.3, lerp(0.3, 4.15, GL(k, T.gr, 2.2)), { w: 8, al: g });
  put('q1g', `$${Y_('1/g')}$`, { x: PT(GQ, 0, 0)[0] - 18, y: 185, size: 42, a: g, anchor: 'r', extra: HALO });
  seg2(PT(GQ, 0, 0.5), PT(GQ, 4.1, 0.5), C.crimD, 3, A(k, T.go), [1, 9]); probe(GQ, x, 1 / x, A(k, T.go), 14); if (b > 0) curve(GQ, rc, 0.3, 0.8, { w: 12, al: seg(b, 0.5, 1) * (1 - bk), colr: C.red });
  vLines(GQ, 2, 1, w); if (w && !gn) { mk('q1', `$${X_('1')}$`, PT(GQ, 1, 0)[0], PT(GQ, 1, 0)[1] + 44, 40, w); } if (gn) mk('q1m', `$${X_('\\tfrac{M}{2}')}$`, PT(GQ, 1, 0)[0], PT(GQ, 1, 0)[1] + 50, 40, gn); if (w) curve(GQ, rc, 1, 3, { w: 11, al: w, colr: C.u });
  lf('u0', `$${FR(F_, Gx)} = ${F_} \\cdot ${FR('1', Gx)}$`, 220, 66, A(k, 1.6)); const gg = U_('g');
  lf('u1', `$\\left|${FR('1', gg)} - ${FR('1', '2')}\\right| = ${FR(hc('n', `|${gg} - 2|`), hc('d', `2\\,|${gg}|`))}$`, 385, 68, A(k, T.d) * wz); lf('u1m', `$\\left|${FR('1', gg)} - ${FR('1', 'M')}\\right| = ${FR(`|${gg} - M|`, `|M|\\,|${gg}|`)}$`, 385, 68, gn);
  lf('u2', `$|${gg} - 2| < 1 \\ \\Rightarrow\\ ${gg} > 1$`, 530, 64, A(k, T.w) * wz); lf('u3', `误差 $< ${FR(`|${gg} - 2|`, '2')}$`, 640, 64, A(k, T.le) * wz); lf('u4', `$|${gg} - 2| < 2${EP}$ 时，误差 $< ${EP}$`, 775, 60, A(k, T.e) * wz);
  const g2 = A(k, T.M2); lf('v2', `$|${gg} - M| < ${FR('|M|', '2')} \\ \\Rightarrow\\ |${gg}| > ${FR('|M|', '2')}$`, 535, 60, g2); lf('v3', `误差 $< ${FR(`2\\,|${gg} - M|`, 'M^2')}$`, 670, 62, seg(k, Q(T.M2) + 2, Q(T.M2) + 2.5)); { const z = A(k, T.nz); lf('v4', '条件：$M \\ne 0$', 670, 56, z, { x: 580, ...bold }); }
  lf('law3', `$${LT('a')} ${FR(F_, Gx)} = ${FR(Y_('L'), U_('M'))}$`, 820, 72, A(k, T.law));
  say(k, [[T.a, '除以 g，就是乘上 g 分之 1'], [T.gr, '横着是 g，竖着是 g 分之 1'], [T.go, 'g 奔着 2，它就奔着二分之一'], [T.d, '差多少？相减，通分'], [T.top, '上面是 g 的误差，会缩没'], [T.bad, '怕就怕下面：g 贴近 0，就爆炸了'], [T.w, '所以先让 g 离 2 不到 1'], [T.two, '那 g 就大于 1，离 0 远远的'], [T.le, '误差不到 g 误差的一半'], [T.e, 'g 的误差压到 2ε，就接住了'], [T.M, '换成 M，也是一样的办法'], [T.M2, 'g 离 M 不到一半，就碰不到 0'], [T.nz, '只有 M 是 0 时，躲都没处躲'], [T.law, '所以分母的极限不是 0，就能除']]);
}

// ── 1.3.2 直接代入
const GS = mkG({ x: [-0.4, 4.3], y: [-0.4, 4.6], box: [1060, 165, 1780, 850] });
function sub(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, two: 5, x: 9, c: 14, sq: 19, in: 24.5, v: 28, same: 31.5, poly: 36, ra: 42, ne: 46.5, z: 50.5 };
  const g = A(k, T.x), c = A(k, T.c), m = GL(k, T.x, 3.4), x = lerp(3.5, 2.12, m), m2 = GL(k, T.c, 3), xx = c ? lerp(3.5, 2.12, m2) : x;
  axes(GS, g, { xt: [2], yt: [2, ...(c ? [3] : [])], yl: 'y', gr: ease.outCubic(seg(k, Q(T.x), Q(T.x) + 1.2)) }); curve(GS, v => v, 0, 4.2, { n: 2, w: 8, al: g }); if (g) tagP('sx', `$y = ${x_}$`, PT(GS, 3.9, 3.9), -30, 60, g, { size: 42 }); curve(GS, () => 3, 0, 4.2, { n: 2, w: 8, al: c, colr: C.crimD }); if (c) tagP('s3', `$y = ${Y_('3')}$`, PT(GS, 0.5, 3), 0, -36, c, { size: 42 });
  if (g) { if (!c) probe(GS, x, x, g, 14); else { seg2(PT(GS, xx, 0), PT(GS, xx, 3), C.amb, 3, c, [1, 9]); glow(PT(GS, xx, 3), 14, C.crimD, c); glow(PT(GS, xx, 0), 8, C.amb, c); glow(PT(GS, 2, 2), 14, C.crim, c); } }
  const X = c => hc(c, X_('x')); lf('e0', `$${LT('2')} \\big(${hc('A', X_('x^2'))} + 3${X('c')} + 4\\big)$`, 220, 76, A(k, 1));
  lf('e1', `$${LT('2')} ${x_} = ${hc('r', X_('2'))}$`, 350, 68, A(k, T.x + 2)); lf('e2', `$${LT('2')} ${Y_('3')} = ${Y_('3')}$`, 350, 68, A(k, T.c + 1.5), { x: 480 });
  lf('e3', `$= ${LT('2')} \\big(${X('a')} \\cdot ${X('b')} + 3 \\cdot ${X('c')} + 4\\big)$`, 480, 72, A(k, T.sq)); lf('e4', `$= ${hc('a', X_('2'))} \\cdot ${hc('b', X_('2'))} + 3 \\cdot ${hc('c', X_('2'))} + 4$`, 600, 72, FLA(k, T.in)); flow(k, null, 'e4', { a: 'e1/r', b: 'e1/r', c: 'e1/r' }, T.in); lf('e5', `$= ${Y_('14')}$`, 600, 72, A(k, T.v), { x: 560 });
  lf('e6', `${TM('多项式')}${en('polynomial')}`, 725, 58, A(k, T.poly)); lf('e7', `$${LT('a')} P(${x_}) = P(${X_('a')})$`, 725, 68, A(k, T.poly + 2), { x: 470 }); lf('e8', `$${LT('a')} ${FR(`P(${x_})`, `Q(${x_})`)} = ${FR(`P(${X_('a')})`, `Q(${X_('a')})`)}$`, 850, 66, A(k, T.ra)); lf('e9', `只要 $Q(${X_('a')}) \\ne 0$`, 850, 56, A(k, T.ne), { x: 600 });
  say(k, [[T.a, '会拆了，那就拆到底'], [T.two, '最小的零件只有两种：x 和常数'], [T.x, 'x 离 2 多近，它自己就离 2 多近'], [T.c, '常数 3 动都不动，误差是 0'], [T.sq, 'x 的平方，就是 x 乘 x'], [T.in - 2, '每块都能拆开，x 全换成 2'], [T.v, '算出来，是 14'], [T.same, '这不就是直接把 2 代进去嘛'], [T.poly, '只有加和乘的式子，叫多项式'], [T.poly + 2, '多项式，都能直接代'], [T.ra, '两个多项式相除，也能直接代'], [T.ne, '前提是代进去，分母不是 0'], [T.z, '可要是分母就是 0 呢？']]);
}

// ── 1.3.3 三种变形，都是为了约掉 x − 2
const gA = mkG({ x: [-0.4, 3.9], y: [-0.7, 6.4], box: [1200, 165, 1780, 720] }), gB = mkG({ x: [-0.4, 3.9], y: [-0.95, 0.25], box: [1200, 165, 1780, 720] }), gC = mkG({ x: [-0.4, 3.9], y: [-0.06, 0.4], box: [1200, 165, 1780, 720] });
const Dx = c => hc(c, `(${x_} - 2)`), ZZ = (k, T, y, o = {}) => { lf('zz', `代进去：$${FR('0', '0')}$`, y, 56, A(k, T), o); };
function holeG(k, g, f, y0, lab, a, fill, u) { axes(g, a, { xt: [2], yt: [[y0, lab]], yl: 'y' }); curve(g, f, y0 < 0 ? 0.35 : 0, lerp(y0 < 0 ? 0.35 : 0, 3.75, u), { w: 8, al: a }); const p = PT(g, 2, y0); ring(p, 19, a * (1 - fill)); if (fill) glow(p, 17, C.u, fill); seg2(PT(g, 0, y0), [p[0] - 14, p[1]], C.crimD, 3, a, [1, 9]); }
function alg(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, g: 5, no: 9, fi: 12.5, f: 17.5, c: 21.5, r: 24.5, v: 28 };
  holeG(k, gA, x => x + 2, 4, '4', A(k, T.g), A(k, T.r + 1), GL(k, T.g, 2.2));
  lf('a0', `$${LT('2')} ${FR(hc('n', Y_(`x^2 - 4`)), hc('d', `${x_} - 2`))}$`, 235, 80); ZZ(k, 2.6, 235, { x: 480 });
  lf('a1', `$= ${LT('2')} ${FR(`${Dx('p')}\\,${hc('q', `(${x_} + 2)`)}`, Dx('r'))}$`, 415, 78, FLA(k, T.f)); flow(k, null, 'a1', { r: 'a0/d' }, T.f); strike('a1', 'p', A(k, T.c)); strike('a1', 'r', A(k, T.c));
  lf('a2', `$= ${LT('2')} ${hc('q', `(${x_} + 2)`)}$`, 580, 78, FLA(k, T.r)); flow(k, 'a1', 'a2', { q: 'q' }, T.r); lf('a3', `$= ${Y_('4')}$`, 580, 78, A(k, T.v), { x: 560 }); lf('an', `$${x_} \\ne 2$，可以约`, 415, 48, A(k, T.c), { x: 700 });
  say(k, [[T.a, '上面也是 0：又是 0 除以 0'], [T.g, '画出来，就是图上一个洞'], [T.no, '极限从来不看洞，只看旁边'], [T.fi, '那就换一个没有洞的，别处都一样'], [T.f - 2, '上面拆开，藏着一个 x 减 2'], [T.c, 'x 不是 2，所以能约掉'], [T.r - 0.6, '剩下 x 加 2，洞填上了'], [T.v, '直接代：4']]);
}
function al2(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, z: 5, c: 9, n: 13.5, st: 18, r: 20.5, v: 24.5 };
  holeG(k, gB, x => -1 / (2 * x), -0.25, '-\\tfrac14', A(k, T.z), A(k, T.r + 1), GL(k, T.z, 2.2));
  lf('b0', `$${LT('2')} ${FR(Y_('\\tfrac{1}{x} - \\tfrac{1}{2}'), hc('d', `${x_} - 2`))}$`, 235, 80); ZZ(k, T.z, 235, { x: 480 });
  lf('b1', `$= ${LT('2')} ${FR(hc('n', `2 - ${x_}`), `2${x_}\\,${Dx('r')}`)}$`, 405, 78, FLA(k, T.c)); flow(k, null, 'b1', { r: 'b0/d' }, T.c);
  lf('b2', `$= ${LT('2')} ${FR(`-${Dx('p')}`, `2${x_}\\,${Dx('r')}`)}$`, 575, 78, FLA(k, T.n)); flow(k, 'b1', 'b2', { p: 'n', r: 'r' }, T.n); strike('b2', 'p', A(k, T.st)); strike('b2', 'r', A(k, T.st));
  lf('b3', `$= ${LT('2')} ${FR('-1', `2${x_}`)}$`, 745, 78, A(k, T.r)); lf('b4', `$= ${Y_('-\\tfrac{1}{4}')}$`, 745, 82, A(k, T.v), { x: 480 });
  say(k, [[T.a, '上面换成 x 分之 1，藏得深一点'], [T.z, '还是 0 除以 0，还是一个洞'], [T.c - 2, '分式套分式，先把上面通分'], [T.n - 2, '2 减 x，就是负的 x 减 2'], [T.st, '找到了，约掉'], [T.r, '洞没了，剩下负的 2x 分之 1'], [T.v, '代进去，负四分之一']]);
}
function al3(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, z: 5, m: 10, d: 16, st: 20, r: 22.5, q: 27, e: 31, v: 36 }, SQ = `\\sqrt{${x_} + 2}`;
  holeG(k, gC, x => 1 / (Math.sqrt(x + 2) + 2), 0.25, '\\tfrac14', A(k, T.z), A(k, T.r + 1), GL(k, T.z, 2.2));
  lf('c0', `$${LT('2')} ${FR(hc('n', Y_('\\sqrt{x + 2} - 2')), hc('d', `${x_} - 2`))}$`, 235, 80); ZZ(k, T.z - 2.4, 235, { x: 560 });
  lf('c1', `$= ${LT('2')} ${FR(`${hc('n', `(${SQ} - 2)`)}${hc('m', `(${SQ} + 2)`)}`, `${Dx('r')}${hc('w', `(${SQ} + 2)`)}`)}$`, 405, 76, FLA(k, T.m)); flow(k, null, 'c1', { r: 'c0/d' }, T.m);
  lf('c2', `$= ${LT('2')} ${FR(hc('p', `${x_} + 2 - 4`), `${Dx('r')}${hc('w', `(${SQ} + 2)`)}`)}$`, 575, 76, FLA(k, T.d)); flow(k, 'c1', 'c2', { r: 'r', w: 'w' }, T.d); strike('c2', 'p', A(k, T.st)); strike('c2', 'r', A(k, T.st));
  lf('c3', `$= ${LT('2')} ${FR('1', hc('w', `${SQ} + 2`))}$`, 745, 76, FLA(k, T.r)); flow(k, 'c2', 'c3', { w: 'w' }, T.r); lf('c4', `$= ${Y_('\\tfrac{1}{4}')}$`, 745, 82, A(k, T.v), { x: 620 });
  lf('c5', `$|${SQ} - 2| = ${FR(`|${x_} - 2|`, `${SQ} + 2`)} < ${FR(`|${x_} - 2|`, '2')}$`, 868, 56, A(k, T.e), { x: 760 });
  say(k, [[T.a, '再换成带根号的，这回拆不动了'], [T.z, '怎么把 x 减 2 逼出来？'], [T.m - 2.2, '上下同乘根号加 2，凑出平方差'], [T.d - 2, '根号没了，剩 x 加 2 减 4'], [T.st, '正好是 x 减 2，约掉'], [T.r, '分母不再是 0 了'], [T.q, '可是根号，能直接代吗？'], [T.e, '它的误差，不到 x 误差的一半'], [33.5, '跟得上，那就能代'], [T.v, '四分之一。这招叫有理化']]);
}

// ── 1.3.4 夹逼
const ZX = 0.32, GZ = mkG({ x: [-0.33, 0.33], y: [-0.1, 0.1], box: [900, 165, 1780, 890] });
function sqz(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, g: 4.5, no: 9, b: 13.5, m: 18.5, go: 23, z: 30, nm: 34, e: 38.5, w: 43, in: 47, gen: 51 };
  const R = roll(k, T.go, [[2, 2], [2, 4], [2, 8], [2, 16]]), bk = GL(k, T.e - 1.5, 1.6), i = R.i, zf = (1.055 ** (R.i ? R.u : 0)), zz = lerp(zf, 1, bk), g = view(GZ, { cx: 0, cy: 0, z: zz, zy: zz * zz }), q = x => x * x, ed = A(k, T.m);
  axes({ ...g, zoomed: true }, 1, { xt: [], yt: [], yl: '', gr: ease.outCubic(seg(k, 0.4, 1.4)) }); mk('o', `$${X_('0')}$`, PT(g, 0, 0)[0] - 22, PT(g, 0, 0)[1] + 36, 40);
  const e = A(k, T.e), w = A(k, T.w), hm = 0.325 / zz; wiggle(g, q, 0.325, { u: ease.inOutCubic(seg(k, Q(T.g) - 1.5, Q(T.g) + 2.5)), w: 6, a: k >= Q(T.g) - 1.5 ? 1 : 0 });
  curve(g, q, -hm, hm, { w: 8, al: ed, colr: C.crimD }); curve(g, x => -x * x, -hm, hm, { w: 8, al: ed, colr: C.u }); tagP('zu', `$${Y_('x^2')}$`, PT(g, 0.285 / zz, q(0.285 / zz)), -70, -10, ed, { size: 46 }); tagP('zd', `$${U_('-x^2')}$`, PT(g, 0.285 / zz, -q(0.285 / zz)), -110, 14, ed, { size: 46 });
  const eps = 0.036, d = Math.sqrt(0.036), ox = PT(GZ, 0, 0); if (e) { for (const sd of [1, -1]) { const y = PT(GZ, 0, sd * eps)[1]; seg2([900, y], [1780, y], C.red, 4, e, [1, 9]); put('ze' + sd, `$${sd > 0 ? '' : '-'}${EP}$`, { x: 1792, y, size: 42, a: e, extra: HALO, at: [1780, y] }); } } if (w) { for (const sd of [1, -1]) { const x = PT(GZ, sd * d, 0)[0]; seg2([x, 230], [x, 830], C.amb, 4, w, [1, 9]); } seg2([PT(GZ, -d, 0)[0], ox[1]], [PT(GZ, d, 0)[0], ox[1]], C.amb, 11, w); }
  const sn = `\\sin ${FR('1', x_)}`; lf('z0', `$${LT('0')} ${hc('a', Y_('x^2'))}\\,${hc('b', sn)}$`, 230, 78); lf('z0r', `$= ${Y_('0')}$`, 230, 78, A(k, T.z), { x: 480 });
  lf('z1', `$-1 \\le ${hc('b', sn)} \\le 1$`, 390, 70, FLA(k, T.b)); flow(k, 'z0', 'z1', { b: 'b' }, T.b); lf('z2', `$${U_('-x^2')} \\le ${Y_('x^2')}\\,${sn} \\le ${Y_('x^2')}$`, 540, 70, A(k, T.m));
  lf('z3', `${TM('夹逼定理')}${en('squeeze theorem')}`, 665, 60, A(k, T.nm)); lf('z4', `$${U_('g(x)')} \\le f(x) \\le ${Y_('h(x)')}$`, 760, 62, A(k, T.gen)); lf('z5', `$${U_('g')},\\ ${Y_('h')} \\to L \\ \\Rightarrow\\ f \\to L$`, 855, 62, A(k, T.gen + 2));
  say(k, [[T.a, '有的式子，怎么变都约不掉'], [T.g, '越靠近 0，它抖得越疯'], [T.no, 'sin 那块没有极限，拆开也没用'], [T.b - 2, '可再疯，也跑不出负 1 到 1'], [T.m, '乘上 x 平方，就有了上下两条边'], [T.go, '往 0 里看，两条边越合越拢'], [T.z, '夹在中间的，只能跟着去 0'], [T.nm, '这一招，叫夹逼定理'], [T.e, '也得接 ε：你给上下各一个 ε'], [T.w, 'x 够近，两条边都进来了'], [T.in, '中间那条夹在里面，想跑也跑不掉'], [T.gen, '换成别的三条线，也是这样'], [T.gen + 2, '两边奔着同一个数，中间也一样']]);
}

// ── 1.3.5 sin x / x
const UO = [980, 850], UR = 560, UP = x => [UO[0] + UR * Math.cos(x), UO[1] - UR * Math.sin(x)];
const SN = `\\sin ${x_}`, CS = `\\cos ${x_}`, TN = `\\tan ${x_}`;
function arc(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, no: 4.5, c: 8, h: 13, t1: 17, s1: 22, s2: 25.5, t2: 30.5, ta: 34, o: 38, d: 42.5, tn: 46.5, r: 50.5 }, X = 0.85, c = GL(k, T.c, 2.2), x = X * c, P = UP(x), F = [P[0], UO[1]], E = [UO[0] + UR, UO[1]], Tp = [E[0], UO[1] - UR * Math.tan(X)], h = A(k, T.h), a1 = A(k, T.t1), as = A(k, T.s1), a2 = GL(k, T.t2, 1.4);
  { const a = (1 - seg(k, Q(T.c) - 1, Q(T.c))), g = mkG({ x: [-0.25, 1.7], y: [-0.18, 1.5], box: [1000, 220, 1740, 840] }); if (a > 0) { seg2([1000, PT(g, 0, 0)[1]], [1740, PT(g, 0, 0)[1]], C.axis, 2.5, a); curve(g, v => v, 0, 1.45, { w: 8, n: 2, colr: C.amb, al: a }); curve(g, Math.sin, 0, 1.6, { w: 8, colr: C.crimD, al: a }); mk('w1', `$${x_}$`, ...PT(g, 1.24, 1.42), 46, a); mk('w2', `$${Y_('\\sin x')}$`, ...PT(g, 1.55, 0.84), 46, a); } }
  const sec = (al, f) => { if (al <= 0) return; ctx.save(); ctx.beginPath(); ctx.moveTo(...UO); ctx.arc(...UO, UR, 0, -x, true); ctx.closePath(); ctx.globalAlpha = al * f; ctx.fillStyle = C.amb; ctx.fill(); ctx.restore(); };
  if (a2) polyF([UO, E, [E[0], lerp(E[1], Tp[1], a2)]], C.u, 0.05, seg(a2, 0, 0.3)); sec(as, 0.13); if (a1) polyF([UO, E, P], C.crimD, 0.16 - 0.1 * as, a1);
  if (c > 0) { ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(...UO, UR, 0, -x, true); ctx.stroke(); ctx.restore(); seg2(UO, E, C.ink, 5); seg2(UO, P, C.ink, 5); ctx.save(); ctx.strokeStyle = C.amb; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(...UO, 70, 0, -x, true); ctx.stroke(); ctx.restore(); mk('ax', `$${x_}$`, UO[0] + 105, UO[1] - 42, 46, seg(c, 0.8, 1)); mk('a1', '$1$', (UO[0] + P[0]) / 2 - 24, (UO[1] + P[1]) / 2 - 26, 44, seg(c, 0.8, 1)); mk('ab', '$1$', UO[0] + UR / 2, UO[1] + 32, 44, a1); }
  if (h) { seg2(P, F, C.crimD, 8, h); put('ah', `$${Y_('\\sin x')}$`, { x: P[0] - 14, y: (P[1] + F[1]) / 2 + 60, size: 44, a: h, anchor: 'r', extra: HALO, at: P }); } if (a2) put('at', `$${U_('\\tan x')}$`, { x: E[0] + 20, y: (E[1] + Tp[1]) / 2, size: 46, a: seg(a2, 0.7, 1), extra: HALO, at: E });
  lf('keepS', `$${LT('0')} ${FR(Y_('\\sin x'), x_)}$`, 230, 80); const up = 0;
  lf('r1', `小三角形 $= ${FR(`1 \\cdot ${Y_('\\sin x')}`, '2')}$`, 375, 58, A(k, T.t1 + 1.6) * OUT(k, T.d)); lf('r2', `扇形 $= \\pi \\cdot ${FR(x_, '2\\pi')} = ${FR(x_, '2')}$`, 495, 58, A(k, T.s2) * OUT(k, T.d)); lf('r3', `大三角形 $= ${FR(`1 \\cdot ${U_('\\tan x')}`, '2')}$`, 615, 58, A(k, T.ta) * OUT(k, T.d));
  const o = GL(k, T.d, 1.6), yO = lerp(745, 385, o); lf('r4', `$${Y_('\\sin x')} < ${x_} < ${U_('\\tan x')}$`, yO, 68, A(k, T.o)); lf('r5', `$1 < ${FR(x_, Y_('\\sin x'))} < ${FR('1', U_('\\cos x'))}$`, 520, 70, A(k, T.tn - 2)); lf('keepR', `$${U_('\\cos x')} < ${FR(Y_('\\sin x'), x_)} < 1$`, 675, 76, A(k, T.r));
  say(k, [[T.a, '最后拿下开头那个：sin x 除以 x'], [T.no, '约不掉，那就想办法夹住它'], [T.c, '画个半径 1 的圆，转 x 弧度'], [T.h, '这段高，就是 sin x'], [T.t1, '小三角形：底是 1，高是 sin x'], [T.s1, '扇形，比它大一圈'], [T.s2, '整圆 2π 弧度，面积 π，它占一份'], [T.t2, '再套个大三角形，高是 tan x'], [T.ta, '底还是 1，面积是一半的 tan x'], [T.o, '小、中、大，一半都约掉'], [T.d + 0.8, '三个都除以 sin x'], [T.r - 2, '再全部倒过来，大小也跟着反'], [T.r + 1.6, '夹住了']]);
}
const GC = mkG({ x: [-1.75, 1.75], y: [-0.1, 1.28], box: [900, 165, 1780, 860] });
function cosl(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, sn: 5, sq: 9.5, co: 14.5, ch: 19.5, sz: 24, one: 28.5, r: 33, neg: 37.5, end: 41.5 };
  const g0 = GL(k, T.a, 2.4), R = roll(k, T.one, [[1, 2], [1, 4], [1, 8], [1, 16]]), x = R.i ? 1.3 * 0.84 ** R.i : 1.3, q = v => 1 - v * v, a3 = A(k, T.ch), pb = A(k, T.one);
  axes(GC, 1, { xt: [], yt: [], yl: '', gr: ease.outCubic(seg(k, 0.3, 1.4)) }); const H = 1.6 * g0; seg2(PT(GC, -1.7, 1), PT(GC, 1.7, 1), C.ink, 4, 1, [1, 9]); curve(GC, Math.cos, -H, H, { w: 7, colr: C.u }); curve(GC, sc, -H, H, { w: 8, colr: C.crimD }); curve(GC, q, -1.04, 1.04, { w: 6, al: a3, colr: C.tone }); tagP('g1', `$${U_('\\cos x')}$`, PT(GC, 1.3, Math.cos(1.3)), 26, -14, g0, { size: 42 }); tagP('g2', `$${FR(Y_('\\sin x'), x_)}$`, PT(GC, 1.6, sc(1.6)), 14, 34, g0, { size: 40 }); tagP('g3', `$1 - ${X_('x^2')}$`, PT(GC, 0.93, q(0.93)), -190, 0, a3, { size: 42 });
  mk('g0', '$1$', PT(GC, 1.7, 1)[0] + 26, PT(GC, 0, 1)[1] - 2, 42, g0);
  if (pb) for (const sd of [1, -1]) { if (sd < 0 && k < Q(T.neg)) continue; const v = sd < 0 ? 1.3 * (1 - 0.93 * GL(k, T.neg, 2.4)) : x; seg2(PT(GC, sd * v, 0), PT(GC, sd * v, 1), C.amb, 3, pb, [1, 9]); glow(PT(GC, sd * v, Math.cos(v)), 12, C.u, pb); glow(PT(GC, sd * v, sc(v)), 14, C.crimD, pb); } ring(PT(GC, 0, 1), 19);
  lf('keepS', `$${LT('0')} ${FR(Y_('\\sin x'), x_)}$`, 230, 80); lf('l1', `$= 1$`, 230, 80, A(k, T.r), { x: 355 }); lf('keepR', `$${U_('\\cos x')} < ${FR(Y_('\\sin x'), x_)} < 1$`, lerp(675, 385, g0), 76);
  lf('t1', `$${Y_('\\sin x')} < ${x_}$`, 520, 66, A(k, T.sn)); lf('t2', `$${U_('\\cos^2 x')} = 1 - ${Y_('\\sin^2 x')} > 1 - ${X_('x^2')}$`, 625, 64, A(k, T.sq + 2)); lf('t2a', `$${Y_('\\sin^2 x')} < ${X_('x^2')}$`, 520, 66, A(k, T.sq), { x: 420 }); lf('t3', `$1 > ${U_('\\cos x')} \\ge ${U_('\\cos^2 x')} > 1 - ${X_('x^2')}$`, 735, 64, A(k, T.co)); lf('t4', `$${LT('0')} ${U_('\\cos x')} = 1$`, 850, 70, A(k, T.sz));
  say(k, [[T.a, '右边是 1，左边 cos x 奔着哪儿？'], [T.sn, '刚量过，sin x 比 x 小'], [T.sq, 'cos 平方，等于 1 减 sin 平方'], [T.co, 'cos x 不到 1，平方只会更小'], [T.ch, '所以它在 1 和 1 减 x 平方中间'], [T.sz, '再夹一次：cos x 奔着 1'], [T.one, '两边都合到 1'], [T.r, '夹在中间的它，也只能是 1'], [T.neg, 'x 是负的？上下一起变号，一样'], [T.end, '0 除以 0，这一次等于 1']]);
}

// ── 1.3.6 怎样选
function choose(t, k, s) {
  kp(k, s, 6); const T = { a: 0.4, n: 5, z: 9, w: 13.5, l0: 18, zz: 22.5, c1: 26, c2: 29.5, c3: 33, c4: 36.5, s: 40.5, m: 45, u: 49.5, v: 54 };
  const br = (p, q, a) => { if (a <= 0) return; const m = p[0] + 46; seg2(p, [m, p[1]], C.line, 5, a); seg2([m, p[1]], [m, q[1]], C.line, 5, a); seg2([m, q[1]], q, C.line, 5, a); };
  const r0 = [300, 420], Z = [[430, 215], [430, 345], [430, 640]], S = [[720, 455], [720, 570], [720, 685], [720, 800]], z = [A(k, T.n), A(k, T.z), A(k, T.zz)], c = [T.c1, T.c2, T.c3, T.c4].map(v => A(k, v)); lf('c0', '先代进去', 420, 58, A(k, 1.2), bold); Z.forEach((p, i) => br(r0, [p[0] - 18, p[1]], z[i]));
  lf('n1', `得到 $${Y_('14')}$：就是答案`, 215, 52, z[0], { x: 430 }); lf('n2', `$${FR('5', '0')}$：没有极限`, 345, 52, z[1], { x: 430 }); lf('n3', `$${FR('0', '0')}$`, 640, 76, z[2], { x: 430 }); S.forEach((p, i) => br([500, 640], [p[0] - 18, p[1]], c[i]));
  const M = [[FR(`${x_}^2 - 4`, `${x_} - 2`), '能拆，约分'], [FR(`\\tfrac{1}{${x_}} - \\tfrac12`, `${x_} - 2`), '分式套分式，通分'], [FR(`\\sqrt{${x_} + 2} - 2`, `${x_} - 2`), '有根号，有理化'], [`${x_}^2 \\sin ${FR('1', x_)}`, '抖个不停，夹住它']]; M.forEach(([f, w], i) => { lf('m' + i, `$${f}$`, S[i][1], 46, c[i], { x: 720 }); lf('w' + i, w, S[i][1], 46, c[i], { x: 985 }); });
  const w = A(k, T.w) * OUT(k, T.zz); lf('y0', `要是商奔着 $L$`, 215, 46, w, { x: 1010 }); lf('y1', `上面 $=$ 商 $\\cdot$ 下面 $\\to L \\cdot 0 = 0$`, 300, 46, w, { x: 1010 }); lf('y2', `可上面奔着 $5$，矛盾`, 385, 46, A(k, T.l0) * OUT(k, T.zz), { x: 1010, ...bold });
  const X = 1410, sA = A(k, T.s); lf('s0', `$${LT('0')} ${FR('\\sin 3x', X_('x'))}$`, 300, 66, sA, { x: X }); lf('s1', `$= ${LT('0')}\\, 3 \\cdot ${FR(`\\sin ${hc('a', X_('3x'))}`, hc('b', X_('3x')))}$`, 465, 66, A(k, T.m), { x: X }); lf('s2', `$${X_('3x')} \\to 0$`, 600, 56, A(k, T.u), { x: X }); lf('s3', `$= 3 \\cdot 1 = ${Y_('3')}$`, 710, 68, A(k, T.v), { x: X });
  say(k, [[T.a, '以后拿到一个极限，先代进去'], [T.n, '代出一个数，就是答案'], [T.z, '下面是 0，上面不是 0，没有极限'], [T.w, '为什么？商乘回下面，就是上面'], [T.l0, '乘以 0 只能得 0，凑不出 5'], [T.zz, '0 除以 0，才要动手'], [T.c1, '能拆，就约分'], [T.c2, '分式套分式，就通分'], [T.c3, '有根号，就有理化'], [T.c4, '抖个不停，就两边夹'], [T.s, '看到 sin，就往 sin x 除以 x 上靠'], [T.m, '里面是 3x，下面也凑一个 3x'], [T.u, '3x 也奔着 0，这块就是 1'], [T.v, '答案是 3']]);
}
const EP_SCENES = { hook, title, sum, prod, quo, sub, alg, al2, al3, sqz, arc, cosl, choose };
const EP_CONT = new Set();
const EP_FADE = new Set(['hook>title', 'title>sum']);
const EP_KPOF = { sum: 1, prod: 1, quo: 1, sub: 2, alg: 3, al2: 3, al3: 3, sqz: 4, arc: 5, cosl: 5, choose: 6 };
const EP_VIEW = {};

const EP_NF = new Set(['al3.c5']);   // 这些行直接写出来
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
