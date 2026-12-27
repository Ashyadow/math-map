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
// 4.4 隐函数与反函数求导（2026-12-25 重做）。全集一招：写不出 y 等于几，就两边一起求导。
// 颜色：x = 宝蓝，y = 金棕，斜率 / y' = 青，会消失 / 矛盾 = 红。
const EPNO = '4.4', EPZH = '隐函数与反函数求导', EPEN = 'Implicit & Inverse Differentiation', EPWEL = '', EPSAY = '隐函数与反函数求导';
const KPN = { 1: ['隐函数求导', 'Implicit Differentiation'], 2: ['隐函数的二阶导数', 'Second Derivative, Implicitly'], 3: ['反函数的导数', 'Derivative of an Inverse'], 4: ['对数与一般指数函数的导数', 'Logarithms & General Exponentials'], 5: ['反三角函数的导数', 'Inverse Trig Functions'], 6: ['对数求导法', 'Logarithmic Differentiation'], 7: ['任意实数次幂', 'Any Real Power'] };
const lf = (key, tex, y, size, a = 1, o = {}) => autoRow(key, tex, { x: 80, y, size, a, extra: HALO, ...o });
const mk = (key, tex, x, y, size, a = 1, o = {}) => autoRow(key, tex, { x, y, size, a, anchor: 'c', extra: HALO, ...o });
const FR = (n, d) => `\\dfrac{${n}}{${d}}`, x_ = X_('x'), h_ = X_('h'), a_ = X_('a'), en = s => ` <span style="font-size:.62em;color:${C.ink2}">${s}</span>`, bold = { weight: 700 }, sq = x => x * x;
const LH = `\\lim\\limits_{${h_} \\to 0}`, RD = s => `<span style="color:${C.red};font-weight:700">${s}</span>`;
const OX = (g, x) => [PT(g, x, 0)[0], clamp(PT(g, 0, 0)[1], g.box[1], g.box[3])], OY = (g, y) => [clamp(PT(g, 0, 0)[0], g.box[0], g.box[2]), PT(g, 0, y)[1]];
/** 过 (x0,y0)、斜率 m 的直线，裁在图框里 */
function sline(g, x0, y0, m, c, w = 6, a = 1, r) { if (a <= 0.001) return; const [bx0, by0, bx1, by1] = g.box; ctx.save(); ctx.beginPath(); ctx.rect(bx0, by0, bx1 - bx0, by1 - by0); ctx.clip(); const L = r ? x0 - r : UNPT(g, bx0, 0)[0], R = r ? x0 + r : UNPT(g, bx1, 0)[0]; seg2(PT(g, L, y0 + m * (L - x0)), PT(g, R, y0 + m * (R - x0)), c, w, a); ctx.restore(); }
/** 两种颜色按 t 混（十六进制） */
const hx2 = (a, b, t) => { const f = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), p = f(a), q = f(b); return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * t)).join(',')})`; };
/** 不透明的面：浅色填充 + 细边 */
function face(P, colr, t = 0.2, a = 1, w = 3) { if (a <= 0.001) return; ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); P.forEach(p => ctx.lineTo(...p)); ctx.closePath(); ctx.fillStyle = hx2('#F2F8FF', colr, t); ctx.fill(); ctx.strokeStyle = colr; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore(); }
const rct = (x, y, w, h, colr, t = 0.2, a = 1) => { if (Math.abs(w) > 0.4 && Math.abs(h) > 0.4) face([[x, y], [x + w, y], [x + w, y - h], [x, y - h]], colr, t, a); };
/** 等轴测的盒子：从 (x,y,z) 起，三边 dx,dy,dz；I 是投影函数 */
function box3(I, x, y, z, dx, dy, dz, colr, a = 1, t = 0.2) { if (dx <= 0 || dy <= 0 || dz <= 0) return; const p = (i, j, k) => I(x + i * dx, y + j * dy, z + k * dz); face([p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], colr, t + 0.12, a); face([p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)], colr, t, a); face([p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], colr, t * 0.5, a); }
const isoP = (cx, cy, s) => (x, y, z) => [cx + (x - y) * 0.866 * s, cy + (x + y) * 0.5 * s - z * s];
const red = s => `\\textcolor{${C.red}}{${s}}`, y_ = Y_('y'), dy_ = U_("y'"), PI = Math.PI, E1 = Math.E, up = x => Math.sqrt(Math.max(0, 25 - x * x));
const GC = mkG({ x: [-6, 6], y: [-6, 6], box: [1000, 160, 1720, 880] });
function circ(g, a, w = 7, f = 0, t = 2 * PI, colr = C.ink) { if (a <= 0.001 || t - f < 0.001) return; const O = PT(g, 0, 0); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = colr; ctx.lineWidth = LW(w); ctx.beginPath(); ctx.arc(...O, 5 * g.sx, -t, -f); ctx.stroke(); ctx.restore(); }
function hook(t, k) {
  const g = mkG({ x: [-6, 6], y: [-6, 6], box: [600, 90, 1320, 810] }), u = ease.inOutCubic(seg(k, 0.2, 2.4)); axes(g, 1, { xt: [], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0, 1.2)) }); circ(g, 1, 8, 0, u * 2 * PI); const a = ease.inOutCubic(seg(k, 3.4, 4.2)); sline(g, 3, 4, -0.75, C.u, 6, a, 2.6); glow(PT(g, 3, 4), 15, C.crim, a); mk('hq', '写不出 y 等于几，怎么求导？', 960, 880, 70, ease.inOutCubic(seg(k, 7, 8.4)), bold);
  say(k, [[0, '一个圆'], [3.4, '这一点上，有多陡？'], [6.8, '可它连 y 等于几都写不出来']], true);
}
const title = titleScene;
function imp(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, two: 5.5, loc: 11, f: 16.5, d: 22, dx: 27, dy: 32, dc: 38, s: 43, r: 49, l: 54.5, sw: 60 }, g = GC, tw = A(k, T.two) * (1 - A(k, T.loc)), lc = A(k, T.loc), tg = A(k, T.r), th = k > Q(T.sw) ? lerp(Math.atan2(4, 3), 0.03, GL(k, T.sw + 1, 4)) : Math.atan2(4, 3), px = 5 * Math.cos(th), py = 5 * Math.sin(th);
  axes(g, 1, { xt: [], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); circ(g, 1 - 0.65 * lc, 7, 0, 2 * PI * ease.inOutCubic(seg(k, 0.3, 2))); circ(g, lc, 9, 0.35, 1.5);
  if (tw) { seg2(PT(g, 3, -5.7), PT(g, 3, 5.7), C.amb, 4, tw, [1, 9]); glow(PT(g, 3, -4), 14, C.red, tw); } if (tg) sline(g, px, py, -px / py, C.u, 6, tg, Math.max(0.05, 2.6 * Math.sin(th))); if (tg && th < 0.9) sline(g, px, py, -px / py, C.u, 6, seg(k, Q(T.sw) + 1, Q(T.sw) + 2), 2.6 * Math.sin(th)); glow(PT(g, px, py), 14, C.crim); mk('pt', '$(3, 4)$', PT(g, 3, 4)[0] + 80, PT(g, 3, 4)[1] - 26, 44, 1 - A(k, T.sw));
  lf('a0', `$${x_}^2 + ${y_}^2 = 25$`, 235, 80); lf('a1', `$${hc('x', X_('2x'))} ${hc('y', `+ ${Y_('2y')} \\cdot ${dy_}`)} ${hc('c', '= 0')}$`, 365, 80, A(k, T.dx)); show('a1', 'y', A(k, T.dy)); show('a1', 'c', A(k, T.dc));
  lf('a2', `$2 \\cdot ${hc('x', X_('3'))} + 2 \\cdot ${hc('y', Y_('4'))} \\cdot ${dy_} = 0$`, 495, 74, FLA(k, T.s + 3.4)); flow(k, 'a1', 'a2', { x: PT(g, 3, 4), y: PT(g, 3, 4) }, T.s + 3.4); lf('a3', `$${dy_} = -\\tfrac{3}{4}$`, 615, 80, A(k, T.r)); lf('a4', `$${dy_} = -\\dfrac{${x_}}{${y_}}$`, 770, 80, A(k, T.l));
  say(k, [[T.a, '圆的式子，x、y 混在一起'], [T.two, '一个 x，还对着两个 y'], [T.loc, '那就只看这一小段'], [T.f, '一个 x 只有一个 y，y 就是 x 的函数'], [T.d, '写不出来没关系，两边一起求导'], [T.dx, 'x 平方，变成 2x'], [T.dy, 'y 平方套了一层，还得乘 y 撇'], [T.dc, '25 不会动，变成 0'], [T.s, '把这个点的 3 和 4 放进去'], [T.r, '斜率，负的 4 分之 3'], [T.l, '不放数字，就是负的 x 除以 y'], [T.sw, '沿着圆往下，越来越陡，最后竖起来']]);
}
function ok(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, w: 5.5, r: 11, c: 17, l: 23, ch: 29, e: 35 }, g = GC; axes(g, 1, { xt: [], yt: [], yl: 'y' }); circ(g, 0.35, 7); circ(g, 1, 9, 0.02, PI - 0.02); sline(g, 3, 4, -0.75, C.u, 6, A(k, T.ch), 2.6); glow(PT(g, 3, 4), 14, C.crim);
  lf('b0', `$${y_} = \\sqrt{25 - ${x_}^2}$`, 235, 76, A(k, T.w)); lf('b1', `$${FR(`\\sqrt{t + h} - \\sqrt{t}`, 'h')}$`, 380, 66, A(k, T.r)); lf('b2', `$= ${FR('h', 'h(\\sqrt{t + h} + \\sqrt{t})')}$`, 380, 66, A(k, T.c), { x: 415 }); lf('b3', `$\\to\\ ${U_(FR('1', '2\\sqrt{t}'))}$`, 552, 70, A(k, T.l)); lf('b4', `$${dy_} = ${U_('\\dfrac{1}{2\\sqrt{25 - x^2}}')} \\cdot ${X_('(-2x)')} = -\\dfrac{${x_}}{${y_}}$`, 735, 70, A(k, T.ch));
  say(k, [[T.a, '等等，y 真的有斜率吗？'], [T.w, '上半圆其实写得出来，一个根号'], [T.r, '根号的斜率，还没算过'], [T.c, '上下都乘两个根号的和'], [T.l, 'h 约掉，剩 2 倍根号 t 分之 1'], [T.ch, '里面再套一层，链式法则'], [T.e, '斜率真的有，而且一模一样']]);
}
function sec(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, q: 5.5, d: 11, p: 17, r: 23, m: 29, x: 34, e: 40 }, g = GC, xs = [0, 1.6, 3, 4.1]; axes(g, 1, { xt: [], yt: [], yl: 'y' }); circ(g, 0.35, 7); circ(g, 1, 9, 0.35, 1.75); xs.forEach((x, i) => { const a = A(k, T.a + i * 0.9) * (x === 3 ? 1 : 1 - 0.65 * A(k, T.d)); sline(g, x, up(x), -x / up(x), C.u, 5, a, 1.5 * up(x) / 5); glow(PT(g, x, up(x)), 12, C.crim, a); });
  lf('c0', `$${dy_} = -\\dfrac{${x_}}{${y_}}$`, 245, 74); lf('c1', `$${U_("y''")} = -\\dfrac{1 \\cdot ${y_} - ${x_} \\cdot ${dy_}}{${y_}^2}$`, 400, 72, A(k, T.d)); lf('c2', `$= -\\dfrac{4 - 3 \\cdot ${U_('(-\\tfrac34)')}}{16} = ${U_('-\\tfrac{25}{64}')}$`, 565, 70, A(k, T.p) * (1 - A(k, T.m)), { x: 145 });
  lf('c3', `$${U_("y''")} = -\\dfrac{${y_} + \\frac{x^2}{y}}{${y_}^2} = -\\dfrac{${y_}^2 + ${x_}^2}{${y_}^3}$`, 575, 70, A(k, T.m + 0.8)); lf('c4', `$= -\\dfrac{25}{${y_}^3}$`, 745, 74, A(k, T.x), { x: 145 });
  say(k, [[T.a, '斜率自己，也一路在变'], [T.q, '再求一次导，就知道它怎么变'], [T.d, '是除法，用商法则'], [T.p, '里面又冒出 y 撇，刚算过，放进去'], [T.r, '负的，说明一直在往下弯'], [T.m, '不放数字，上下都乘 y'], [T.x, '上面正好凑出圆，就是 25'], [T.e, '上半圆 y 是正的，所以处处往下弯']]);
}
const GI = mkG({ x: [-1.6, 3.6], y: [-1.6, 3.6], box: [1000, 160, 1720, 880] }), L2 = Math.LN2;
function inv(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, s: 5.5, m: 11.5, sw: 17, r: 23, hk: 29, rec: 35, need: 41, it: 46.5, it2: 52, u: 57.5, n0: 63, e: 68 }, g = GI, mv = GL(k, T.m + 1, 2.8), M = (x, y) => PT(g, lerp(x, y, mv), lerp(y, x, mv)), poly = (f, a, b, w, c, al, m) => { if (al <= 0) return; ctx.save(); ctx.globalAlpha = al; ctx.beginPath(); for (let i = 0; i <= 80; i++) { const x = lerp(a, b, i / 80); ctx.lineTo(...m(x, f(x))); } ctx.strokeStyle = c; ctx.lineWidth = LW(w); ctx.stroke(); ctx.restore(); };
  const c1 = Math.log(3.35), f = Math.exp, bk = A(k, T.need), tri = A(k, T.s) * (1 - bk);
  axes(g, 1, { xt: [], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); seg2(PT(g, -1.5, -1.5), PT(g, 3.4, 3.4), C.ink2, 2.5, A(k, T.m) * (1 - bk), [2, 10]); poly(f, -1.5, c1, 8, C.ink, mv > 0 ? 0.28 + 0.72 * bk : 1, (x, y) => PT(g, x, y)); if (mv > 0) poly(f, -1.5, c1, 8, C.crimD, 1 - bk, M);
  if (tri) { const w = 0.5, P0 = M(L2, 2), P1 = M(L2 + w, 2), P2 = M(L2 + w, 3), tL = M(L2 - 0.55, 2 - 1.1), tR = M(L2 + 0.65, 3.3); seg2(tL, tR, C.u, 6, tri); seg2(P0, P1, C.amb, 7, tri); seg2(P1, P2, C.crimD, 7, tri); glow(P0, 14, C.crim, tri); const f1 = 1 - A(k, T.m), f2 = A(k, T.sw); mk('i1', '$1$', P1[0] - 0.25 * g.sx, P0[1] + 34, 40, tri * f1); mk('i2', '$2$', P1[0] + 30, (P1[1] + P2[1]) / 2, 40, tri * f1); mk('i3', '$1$', P0[0] - 28, (P0[1] + P1[1]) / 2, 40, tri * f2); mk('i4', '$2$', (P1[0] + P2[0]) / 2, P1[1] - 34, 40, tri * f2); }
  if (bk) { const A0 = L2, w = lerp(0.42, 0.1, GL(k, T.u + 1, 2.6)), xs = [A0 - w, A0 + w]; glow(PT(g, A0, 2), 14, C.crim, bk); xs.forEach((x, i) => { const a = A(k, T.it); seg2(PT(g, x, 0), PT(g, x, f(x)), C.amb, 4, a, [1, 9]); seg2(PT(g, x, f(x)), PT(g, 0, f(x)), C.crimD, 4, A(k, T.it2), [1, 9]); glow(PT(g, x, f(x)), 11, C.crimD, a); }); seg2(PT(g, xs[0], 0), PT(g, xs[1], 0), C.amb, 11, A(k, T.it)); seg2(PT(g, 0, f(xs[0])), PT(g, 0, f(xs[1])), C.crimD, 11, A(k, T.it2)); mk('ih', `$${X_('h')}$`, PT(g, A0, 0)[0], PT(g, 0, 0)[1] + 42, 42, A(k, T.it)); mk('ik', `$${Y_('k')}$`, PT(g, 0, 0)[0] - 34, PT(g, 0, 2)[1], 42, A(k, T.it2)); }
  lf('d0', `$e^{${x_}}$：高 $2$，斜率 $${U_('2')}$`, 240, 62, A(k, T.s)); lf('d1', `$\\ln ${x_}$：斜率 $${U_('\\tfrac12')}$`, 345, 62, A(k, T.r)); lf('d2', `$${FR(Y_('k'), X_('h'))} \\to ${U_("f'(a)")}$`, 480, 70, A(k, T.hk)); lf('d3', `$${FR(X_('h'), Y_('k'))} = 1 \\Big/ ${FR(Y_('k'), X_('h'))} \\to ${U_("\\dfrac{1}{f'(a)}")}$`, 640, 70, A(k, T.rec)); lf('d4', `$${Y_('k')} \\to 0$，$${X_('h')}$ 就 $\\to 0$`, 775, 58, A(k, T.u)); lf('d5', `$${U_("f'(a)")} \\ne 0$`, 865, 60, A(k, T.n0));
  say(k, [[T.a, '再看一类写不出来的：反函数'], [T.s, 'e 的 x 次方，横走 1，竖走 2'], [T.m, '反函数，就是沿对角线翻过去'], [T.sw, '横的变竖，竖的变横'], [T.r, '横走 2，竖走 1，斜率 2 分之 1'], [T.hk, '一般地，横走 h，竖走 k'], [T.rec, '翻过来，就是它的倒数'], [T.need, '只差一件事：k 缩到 0，h 也得缩'], [T.it, '在点的两边，随便划一小段'], [T.it2, '它一路往上，对应的高度也是一段'], [T.u, '高度不出这段，h 就跑不出那段'], [T.n0, '原来的斜率不能是 0，0 没有倒数'], [T.e, '所以反函数的斜率，就是倒数']]);
}
const GL2 = mkG({ x: [-0.6, 5.4], y: [-2.1, 2.6], box: [1000, 170, 1720, 870] });
function lnx(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, b: 5, c: 10.5, d: 16, sw: 21.5, lg: 28, lg2: 33.5, tw: 39, tw2: 44.5, tw3: 50, an: 56, e: 61 }, g = GL2, X = lerp(0.35, 4.6, GL(k, T.sw + 1, 4)), a = A(k, T.d);
  axes(g, 1, { xt: [], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); curve(g, Math.log, 0.125, lerp(0.125, 5.2, ease.inOutCubic(seg(k, 0.4, 3))), { w: 8 }); sline(g, X, Math.log(X), 1 / X, C.u, 6, a, 0.95 / Math.hypot(1, 1 / X)); glow(PT(g, X, Math.log(X)), 14, C.crim, a); mk('ll', `$\\ln x$`, PT(g, 4.9, 0)[0], PT(g, 0, 1.2)[1], 46, 1);
  lf('e0', `$${y_} = \\ln ${x_}$`, 235, 72); lf('e1', `$e^{${y_}} = ${x_}$`, 235, 72, A(k, T.b), { x: 420 }); lf('e2', `$e^{${y_}} \\cdot ${dy_} = 1$`, 350, 72, A(k, T.c)); lf('e3', `$${dy_} = \\dfrac{1}{e^{y}} = ${U_('\\dfrac{1}{x}')}$`, 350, 72, A(k, T.d), { x: 460 });
  lf('f0', `$(\\log_a x)' = \\left(\\dfrac{\\ln x}{\\ln a}\\right)' = ${U_('\\dfrac{1}{x \\ln a}')}$`, 510, 66, A(k, T.lg)); lf('g0', `$2^{${x_}} = (e^{\\ln 2})^{${x_}} = e^{${x_}\\ln 2}$`, 640, 66, A(k, T.tw)); lf('g1', `$(2^{${x_}})' = 2^{${x_}} \\cdot ${U_('\\ln 2')}$`, 745, 66, A(k, T.tw2)); lf('g2', `$${U_('= 0.6931\\ldots')}$`, 745, 56, A(k, T.tw3), { x: 510 }); lf('g3', `$(a^{${x_}})' = a^{${x_}} \\cdot ${U_('\\ln a')}$`, 855, 72, A(k, T.an));
  say(k, [[T.a, '先收拾 ln x'], [T.b, '换个写法，e 的 y 次方等于 x'], [T.c, '老办法，两边一起求导'], [T.d, 'e 的 y 次方就是 x，斜率 x 分之 1'], [T.sw, '越往右，越爬不动'], [T.lg, '换成底数 a，只是除以 ln a'], [T.lg2, 'ln a 是个固定的数，放着就行'], [T.tw, '2 的 x 次方，也换成 e'], [T.tw2, '外面不变，里面掉出一个 ln 2'], [T.tw3, '那个怪怪的 0.6931，就是 ln 2'], [T.an, '底数换成 a，一步都不变'], [T.e, 'a 是 e 的时候，ln e 就是 1']]);
}
function trg(P, a, L) { const [Ap, Bp, Cp] = P; seg2(Ap, Bp, C.u, 7, a); seg2(Bp, Cp, C.amb, 7, a); seg2(Ap, Cp, C.ink, 5, a); const q = 26; seg2([Bp[0] - q, Bp[1]], [Bp[0] - q, Bp[1] - q], C.ink2, 2.5, a); seg2([Bp[0] - q, Bp[1] - q], [Bp[0], Bp[1] - q], C.ink2, 2.5, a); const th = Math.atan2(Ap[1] - Cp[1], Cp[0] - Ap[0]); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.crimD; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(...Ap, 82, -th, 0); ctx.stroke(); ctx.restore(); mk('ty', `$${y_}$`, Ap[0] + 118 * Math.cos(th / 2), Ap[1] - 118 * Math.sin(th / 2), 50, a); L.forEach(([z, w, b], i) => { const p = [[(Ap[0] + Bp[0]) / 2, Ap[1] + 56], [Bp[0] + w, (Bp[1] + Cp[1]) / 2], [(Ap[0] + Cp[0]) / 2 - (z.length > 3 ? 115 : 60), (Ap[1] + Cp[1]) / 2 - 46]][i]; mk('tl' + i, `$${z}$`, ...p, 56, a * b); }); }
function arc(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, b: 5.5, c: 11, d: 16.5, t: 22, t2: 28, r: 34, pos: 39.5, cs: 45.5, cs2: 51, e: 57 }, cs = A(k, T.cs);
  trg([[1090, 760], [1560, 760], [1560, 320]], A(k, T.t), [['\\sqrt{1 - x^2}', 0, A(k, T.t2)], [x_, 50, 1], ['1', 0, 1]]); mk('tz', `$${Y_('z')}$`, 1524, 440, 46, cs); 
  lf('h0', `$${y_} = \\arcsin ${x_}$`, 240, 70); lf('h1', `$\\sin ${y_} = ${x_}$`, 340, 70, A(k, T.b)); lf('h2', `$\\cos ${y_} \\cdot ${dy_} = 1$`, 440, 70, A(k, T.c)); lf('h3', `$${dy_} = \\dfrac{1}{\\cos ${y_}}$`, 570, 70, A(k, T.d)); lf('h3b', `$= ${U_('\\dfrac{1}{\\sqrt{1 - x^2}}')}$`, 570, 70, A(k, T.r), { x: 355 }); lf('h4', `$${y_} + ${Y_('z')} = \\tfrac{\\pi}{2}$，$${Y_('z')} = \\arccos ${x_}$`, 720, 58, cs); lf('h5', `$(\\arccos ${x_})' = ${U_('-\\dfrac{1}{\\sqrt{1 - x^2}}')}$`, 845, 66, A(k, T.cs2));
  say(k, [[T.a, '再来，反正弦：知道正弦，找那个角'], [T.b, '也就是 sin y 等于 x'], [T.c, '两边求导，cos y 乘 y 撇等于 1'], [T.d, '可是 cos y，得换回 x'], [T.t, '画个三角形，斜边 1，对边 x'], [T.t2, '勾股定理，邻边是根号 1 减 x 方'], [T.r, '邻边比斜边，正是 cos y'], [T.pos, '角在正负 90 度之间，它不会是负的'], [T.cs, '上面那个角 z，就是反余弦'], [T.cs2, '一个变大，另一个就变小'], [T.e, '所以只差一个负号']]);
}
function arct(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, b: 6, c: 12, t: 18, r: 24, e: 30.5 };
  trg([[1090, 760], [1560, 760], [1560, 320]], A(k, T.b), [['1', 0, 1], [x_, 50, 1], ['\\sqrt{1 + x^2}', 0, A(k, T.t)]]);
  lf('j0', `$${y_} = \\arctan ${x_}$`, 260, 72); lf('j1', `$\\tan ${y_} = ${x_}$`, 375, 72, A(k, T.b)); lf('j2', `$\\sec^2 ${y_} \\cdot ${dy_} = 1$`, 490, 72, A(k, T.c)); lf('j3', `$\\sec ${y_} = \\sqrt{1 + ${x_}^2}$`, 605, 72, A(k, T.t)); lf('j4', `$${dy_} = \\dfrac{1}{\\sec^2 ${y_}} = ${U_('\\dfrac{1}{1 + x^2}')}$`, 760, 78, A(k, T.r));
  say(k, [[T.a, '反正切，一样的办法'], [T.b, '邻边取 1，对边就是 x'], [T.c, 'tan 的导数是 sec 平方'], [T.t, 'sec 是斜边比邻边，就是斜边'], [T.r, '平方一下，根号都没了'], [T.e, '三角函数进去，出来一个分式']]);
}
const GP2 = mkG({ x: [-0.35, 2.7], y: [-0.5, 4.8], box: [1000, 165, 1720, 880] });
function logd(t, k, s) {
  kp(k, s, 6); const T = { a: 0.4, n1: 6, n2: 11, ln: 17, d: 23, d2: 28.5, r: 34, sw: 40 }, g = GP2, f = x => x ** x, m = x => f(x) * (Math.log(x) + 1), X = lerp(0.12, 2.05, GL(k, T.sw + 1, 4)), a = A(k, T.sw);
  axes(g, 1, { xt: [1, 2], yt: [1], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); curve(g, f, 0.002, lerp(0.002, 2.17, ease.inOutCubic(seg(k, 0.6, 3.4))), { w: 8 }); sline(g, X, f(X), m(X), C.u, 6, a, 0.5 / Math.hypot(1, m(X) * g.sy / g.sx)); glow(PT(g, X, f(X)), 14, C.crim, a);
  lf('k0', `$${y_} = ${x_}^{${x_}}$`, 240, 84); lf('k1', '幂法则：指数不能动', 345, 50, A(k, T.n1) * (1 - A(k, T.ln))); lf('k2', '指数函数：底数不能动', 425, 50, A(k, T.n2) * (1 - A(k, T.ln))); lf('k3', `$\\ln ${y_} = ${x_}\\ln ${x_}$`, 370, 76, A(k, T.ln)); lf('k4', `$\\dfrac{1}{${y_}} \\cdot ${dy_}$`, 520, 74, A(k, T.d)); lf('k5', `$= \\ln ${x_} + ${x_} \\cdot \\dfrac{1}{${x_}}$`, 520, 74, A(k, T.d2), { x: 262 }); lf('k6', `$${dy_} = ${Y_('x^x')}\\,(\\ln ${x_} + 1)$`, 690, 84, A(k, T.r));
  say(k, [[T.a, '最后几个硬骨头，x 的 x 次方'], [T.n1, '幂法则，要指数不动'], [T.n2, '指数函数，要底数不动，都不行'], [T.ln, '两边取 ln，指数就掉下来了'], [T.d, '左边套了一层，y 分之 1 乘 y 撇'], [T.d2, '右边是乘法，轮流求导'], [T.r, '把 y 乘过去，y 就是 x 的 x 次方'], [T.sw, '先往下，再往上，斜率都听它的']]);
}
function real(t, k, s) {
  kp(k, s, 7); const T = { a: 0.4, b: 6, c: 12, d: 18, e: 24, f: 30, g: 36 }, g = mkG({ x: [-0.3, 2.3], y: [-0.4, 4], box: [1000, 165, 1720, 880] }), rs = [[Math.SQRT2, C.ink, '\\sqrt2', T.a, 1.9], [0.5, C.amb, '\\tfrac12', T.f, 2.15], [Math.PI, C.crimD, '\\pi', T.f + 1.2, 1.5]];
  axes(g, 1, { xt: [1], yt: [1], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); rs.forEach(([r, c, z, t0, xm], i) => { const u = GL(k, t0 + 0.6, 2); if (u > 0) curve(g, x => Math.max(x, 1e-9) ** r, 0, u * xm, { w: i ? 6 : 8, colr: c }); mk('v' + i, `$x^{${z}}$`, PT(g, xm, 0)[0] + (i === 1 ? 10 : 56), PT(g, 0, xm ** r)[1] + (i === 1 ? -44 : 0), 46, A(k, t0 + 2.2)); });
  lf('l0', `$(${x_}^{\\sqrt 2})' = \\ ?$`, 240, 78); lf('l1', `$${x_}^{\\sqrt 2} = (e^{\\ln x})^{\\sqrt 2} = e^{\\sqrt 2 \\ln x}$`, 370, 66, A(k, T.b)); lf('l2', `$(${x_}^{\\sqrt 2})' = ${x_}^{\\sqrt 2} \\cdot \\dfrac{\\sqrt 2}{${x_}}$`, 520, 72, A(k, T.c)); lf('l3', `$= \\sqrt 2\\,${x_}^{\\sqrt 2 - 1}$`, 655, 76, A(k, T.d)); lf('l4', `$(${x_}^{${U_('r')}})' = ${U_('r')}\\,${x_}^{${U_('r')} - 1}$`, 805, 88, A(k, T.e));
  say(k, [[T.a, '指数是根号 2，数不清乘了几次'], [T.b, '还是请 e 出来，x 就是 e 的 ln x'], [T.c, '外面不变，里面的导数乘上去'], [T.d, '除以 x，指数正好减 1'], [T.e, '根号 2 换成谁，都是这几步'], [T.f, '2 分之 1 行，π 也行'], [T.g, '写不出 y，也照样求得出导']]);
}
const EP_SCENES = { hook, title, imp, ok, sec, inv, lnx, arc, arct, logd, real };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>imp']);
const EP_KPOF = { imp: 1, ok: 1, sec: 2, inv: 3, lnx: 4, arc: 5, arct: 5, logd: 6, real: 7 };
const EP_VIEW = {};

const EP_NF = new Set(['real.v1', 'inv.d5']);   // 这些行直接写出来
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
