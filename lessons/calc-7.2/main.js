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
// 7.2 定积分的定义与性质（2026-12-26 重做）。全集追一个问题：你切你的，我切我的，加起来会是同一个数吗？
// 宽 = 宝蓝，高 = 金棕，面积 / 积分 = 青，天花板和缝 = 红。
const EPNO = '7.2', EPZH = '定积分的定义与性质', EPEN = 'Definition & Properties of the Integral', EPWEL = '', EPSAY = '今天，给这个数起个名字';
const KPN = { 1: ['定积分：黎曼和的极限', 'The Definite Integral'], 2: ['连续函数一定可积', 'Continuous Functions Are Integrable'], 3: ['有向面积与几何法', 'Signed Area & Geometry'], 4: ['线性、可加性、交换上下限', 'Linearity, Additivity & Reversal'], 5: ['积分的比较性质', 'Comparison Properties'], 6: ['奇函数与偶函数的积分', 'Integrals of Odd & Even Functions'] };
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
/** 一行从上一行（或图上）走过来：T0 是起飞时刻，约 2 秒后落地。map = 'x a<b c<别的行/d'，o.m = { 格子: [x, y] }，o.cx = 居中放在这个 x */
function fw(k, src, key, tex, y, size, T0, map = '', o = {}) { const T1 = T0 + 3.4, M = { ...(o.m || {}) }; map.split(' ').filter(Boolean).forEach(q => { const [d, f] = q.split('<'); M[d] = f ? (f.includes('+') ? f.split('+') : f) : d; }); const { m, cx, d, arc, ...oo } = o; if (cx != null) mk(key, tex, cx, y, size, FLA(k, T1), oo); else lf(key, tex, y, size, FLA(k, T1), oo); flow(k, src, key, M, T1, { d: d || FD, arc: arc || 0 }); }
/** 图上从 x0 到 x1、高 h（从高 h0 起）的一条长方形 */
const bar = (g, x0, x1, h, c, t = 0.2, a = 1, h0 = 0) => { const p = PT(g, x0, h0), q = PT(g, x1, h); rct(p[0], p[1], q[0] - p[0], p[1] - q[1], c, t, a); };
/** 把 [a,b] 切 n 片，每片的高听第 m 处（0 左、1 右、0.5 中间）；gr 是长高的进度。片数多时画成一整块 */
function nbars(g, f, a, b, n, m, c, { t = 0.2, al = 1, gr = 1, upto = n } = {}) {
  if (al <= 0.001) return; const d = (b - a) / n; if (n <= 90) { for (let i = 0; i < upto; i++) { const u = clamp(gr * (1 + 0.12 * n) - 0.12 * i, 0, 1); bar(g, a + i * d, a + (i + 1) * d, f(a + (i + m) * d) * ease.outCubic(u), c, t, al); } return; }
  const N = Math.min(n, 700), e = (b - a) / N, P = [PT(g, a, 0)]; for (let i = 0; i < N; i++) { const h = f(a + (i + m) * e); P.push(PT(g, a + i * e, h), PT(g, a + (i + 1) * e, h)); } P.push(PT(g, b, 0)); face(P, c, t, al, 2);
}
/** 曲线下面的一块（f 到 h，默认到 x 轴） */
function area(g, f, a, b, c, t = 0.2, al = 1, h = () => 0) { if (al <= 0.001 || Math.abs(b - a) < 1e-6) return; const P = [], N = 90; for (let i = 0; i <= N; i++) { const x = a + (b - a) * i / N; P.push(PT(g, x, f(x))); } for (let i = N; i >= 0; i--) { const x = a + (b - a) * i / N; P.push(PT(g, x, h(x))); } ctx.save(); ctx.globalAlpha = al; ctx.beginPath(); P.forEach(p => ctx.lineTo(...p)); ctx.closePath(); ctx.fillStyle = hx2('#F2F8FF', c, t); ctx.fill(); ctx.restore(); }
const box = [1000, 165, 1720, 880], rr = s => `\\textcolor{${C.red}}{${s}}`;
const FAZ = x => 3 + 1.25 * Math.sin(1.55 * x + 0.2) + 0.3 * x, IA = (() => { let s = 0; for (let i = 0; i < 4000; i++) s += FAZ((i + 0.5) / 1000) / 1000; return s; })();
const rnd = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
const cutR = (n, sd) => Array.from({ length: n + 1 }, (_, i) => i === 0 ? 0 : i === n ? 4 : 4 * (i + 0.8 * (rnd(i, sd) - 0.5)) / n);
const ext = (f, a, b) => { let lo = 1e9, hi = -1e9; for (let i = 0; i <= 40; i++) { const v = f(a + (b - a) * i / 40); lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
const G = mkG({ x: [-0.35, 4.5], y: [-0.5, 6.6], box }), IT = (a, b, s) => `\\displaystyle\\int_{${a}}^{${b}} ${s}\\,dx`, fx = Y_('f(x)'), gx = '\\textcolor{' + C.amb + '}{g(x)}';
/** 切口 P、每片在 m 处取高的柱子 */
function pbars(g, f, P, pick, c, { t = 0.2, al = 1, gr = 1 } = {}) { let S = 0; for (let i = 0; i + 1 < P.length; i++) { const x = P[i] + pick(i) * (P[i + 1] - P[i]), h = f(x); S += h * (P[i + 1] - P[i]); bar(g, P[i], P[i + 1], h * ease.outCubic(clamp(gr * (1 + 0.12 * P.length) - 0.12 * i, 0, 1)), c, t, al); } return S; }
function hook(t, k) {
  const L = mkG({ x: [-0.1, 4.2], y: [0, 6.2], box: [160, 200, 860, 760] }), R = mkG({ x: [-0.1, 4.2], y: [0, 6.2], box: [1060, 200, 1760, 760] }), P1 = [0, 0.8, 2.1, 2.7, 4], P2 = [0, 1.5, 1.9, 3.1, 4], a = ease.outCubic(seg(k, 0, 1)), b = ease.outCubic(seg(k, 2.4, 3.6));
  const s1 = pbars(L, FAZ, P1, i => [0.2, 0.7, 0.5, 0.9][i], C.u, { gr: a }); const s2 = pbars(R, FAZ, P2, i => [0.8, 0.3, 0.4, 0.2][i], C.crimD, { gr: b, al: b }); curve(L, FAZ, 0, 4, { w: 8 }); curve(R, FAZ, 0, 4, { w: 8 }); [L, R].forEach(g => seg2(PT(g, -0.05, 0), PT(g, 4.1, 0), C.axis, 4));
  mk('w1', `$${U_(s1.toFixed(2))}$`, 510, 160, 64, a); mk('w2', `$${Y_(s2.toFixed(2))}$`, 1410, 160, 64, b); mk('hq', '你切你的，我切我的，会是同一个数吗？', 960, 880, 66, ease.inOutCubic(seg(k, 6, 7.6)), bold);
  say(k, [[0, '同一条曲线，你这么切'], [2.4, '我那么切，加起来不一样'], [6, '要是都切得无限细呢？']], true);
}
const title = titleScene;
function dfn(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, b: 6, c: 12, d: 18, e: 26, go: 33, z: 49, nm: 56, eps: 63 }, R = roll(k, T.go, [[2, 2], [2, 4], [2, 8], [2, 16], [2, 24]]), P0 = [0, 0.8, 2.1, 2.7, 4], P1 = [0, 1.5, 1.9, 3.1, 4], M0 = [0.25, 0.65, 0.4, 0.8], M1 = [0.8, 0.3, 0.6, 0.35], q = GL(k, T.e, 2.4), n = R.i ? Math.round(5 * 1.065 ** R.i) : 4, ca = GL(k, T.a + 2, 2), g = G;
  let S = 0, P = P0.map((v, i) => lerp(v, P1[i], q)), m = i => lerp(M0[i], M1[i], q); if (R.i) { P = cutR(n, R.i); m = i => rnd(i, R.i + 0.5); }
  if (n <= 70) { S = pbars(g, FAZ, P, m, C.u, { gr: GL(k, T.c, 2.2), al: A(k, T.c) }); } else { for (let i = 0; i < n; i++) S += FAZ(P[i] + m(i) * (P[i + 1] - P[i])) * (P[i + 1] - P[i]); nbars(g, FAZ, 0, 4, 200, 0.5, C.u); }
  axes(g, 1, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); curve(g, FAZ, 0, 4 * ease.inOutCubic(seg(k, 0.4, 2)), { w: 8 }); if (n <= 12) { for (let i = 1; i < P.length - 1; i++) seg2(PT(g, P[i], 0), PT(g, P[i], lerp(0, FAZ(P[i]), ca)), C.amb, 5, ca * (1 - A(k, T.c))); const pa = A(k, T.b); for (let i = 0; i + 1 < P.length; i++) { const x = P[i] + m(i) * (P[i + 1] - P[i]); glow(PT(g, x, FAZ(x)), 13, C.crim, pa); } }
  lf('s0', `一根：$${Y_('f(x_k)')}\\,${X_('\\Delta x_k')}$`, 270, 64, A(k, T.c + 2)); lf('s1', `和：$\\displaystyle\\sum_{k=1}^{n} ${Y_('f(x_k)')}\\,${X_('\\Delta x_k')}$`, 410, 64, A(k, T.d)); const sa = A(k, T.d + 3); put('s2', '加起来', { x: 80, y: 560, size: 60, a: sa, extra: HALO }); put('s3', `$${U_(S.toFixed(k > R.e ? 3 : 2))}$`, { x: 300, y: 560, size: 66, a: sa, extra: HALO }); lf('s4', `这个数：${TM('定积分')}${en('definite integral')}`, 700, 62, A(k, T.nm)); lf('s5', '不管怎么切、怎么挑，切细了都奔着它', 820, 54, A(k, T.eps));
  say(k, [[T.a, '从 a 到 b，随便切几刀'], [T.b, '每片里挑一个点，也随便挑'], [T.c, '点有多高，柱子就多高'], [T.d, '高乘宽，全加起来'], [T.e, '换个切法，和就变了'], [T.go, '让最宽的那片，也越来越窄'], [T.z, '抖着抖着，抖不动了'], [T.nm, '它奔着的这个数，就叫定积分'], [T.eps, '你要多近，切得够细就有多近']]);
}
function nota(t, k, s) {
  kp(k, s, 1); const T = { a: 0.4, s: 6, f: 14, d: 21, l: 28, r: 35 }, X0 = 480; area(G, FAZ, 0, 4, C.u, 0.2); axes(G, 1, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '' }); curve(G, FAZ, 0, 4, { w: 8 });
  mk('n0', `$${hc('s', '\\displaystyle\\sum')}\\;\\, ${hc('f', Y_('f(x_k)'))}\\;${hc('d', X_('\\Delta x_k'))}$`, X0, 320, 96, 1); 
  mk('n1', `$\\displaystyle{${hc('s', '\\int')}}_{\\,${hc('a', 'a')}}^{\\;${hc('b', 'b')}}\\; ${hc('f', Y_('f(x)'))}\\;${hc('d', X_('dx'))}$`, X0, 590, 110, seg(k, Q(T.s) - 0.01, Q(T.s))); [['s', T.s], ['f', T.f], ['d', T.d]].forEach(([c, t0]) => flow(k, 'n0', 'n1', { [c]: c }, t0 + 3.4)); ['a', 'b'].forEach((c, i) => { const u = A(k, T.l + i * 1.2); show('n1', c, u); });
  mk('n2', '从 $a$ 到 $b$ 的定积分', X0, 790, 60, A(k, T.r));
  say(k, [[T.a, '写这么一长串，手都酸了'], [T.s, '求和 Sum 的 S，拉长成一条'], [T.f, '每个点都轮得到，不用编号了'], [T.d, '细到极致的宽，写成 dx'], [T.l, '下面写起点，上面写终点'], [T.r, '读作：f 从 a 到 b 的定积分']]);
}
const PC = [0, 1.1, 1.9, 3, 4];
function floor2(g, f, P, { lo = 1, hi = 1, drop = 0, y0 = null } = {}) { for (let i = 0; i + 1 < P.length; i++) { const [m, M] = ext(f, P[i], P[i + 1]); if (lo) bar(g, P[i], P[i + 1], m, C.u, 0.2, lo * (1 - drop)); if (hi) bar(g, P[i], P[i + 1], lerp(M, M - m, drop), C.red, 0.2, hi, lerp(m, 0, drop)); } }
function flr(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, w: 6.5, lo: 13, hi: 20, p: 27, e: 34 }, g = G; floor2(g, FAZ, PC, { lo: A(k, T.lo), hi: A(k, T.hi) }); axes(g, 1, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '' }); curve(g, FAZ, 0, 4, { w: 8 });
  const pa = A(k, T.p); if (pa) for (let i = 0; i < 4; i++) { const u = 0.5 + 0.48 * Math.sin((k - Q(T.p)) * 0.8 + i * 1.7), x = lerp(PC[i], PC[i + 1], u); seg2(PT(g, PC[i], FAZ(x)), PT(g, PC[i + 1], FAZ(x)), C.crimD, 8, pa); glow(PT(g, x, FAZ(x)), 13, C.crim, pa); }
  lf('f0', `每片用最低的高：${U_ ? '' : ''}地板和`, 290, 60, A(k, T.lo)); lf('f1', `每片用最高的高：${RD('天花板和')}`, 400, 60, A(k, T.hi), { nf: true }); lf('f2', '地板和 $\\le$ 随便一个和 $\\le$ 天花板和', 580, 58, A(k, T.e), bold);
  say(k, [[T.a, '等等，凭什么都奔着同一个数？'], [T.w, '曲线只要连续就行，一步步证'], [T.lo, '每片都用最低的高，叫地板'], [T.hi, '都用最高的高，叫天花板'], [T.p, '点随便挑，高度都在两者之间'], [T.e, '所以随便哪个和，都夹在中间']]);
}
const PJ = [0, 1.4, 2.9, 4], PY = [0, 0.8, 2.2, 3.4, 4], PU = [0, 0.8, 1.4, 2.2, 2.9, 3.4, 4], inP = (P, x) => { for (let i = 0; i + 1 < P.length; i++) if (x < P[i + 1]) return [P[i], P[i + 1]]; };
function mrg(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, y: 7, u: 14, j2: 21, y2: 28, e: 35 }, g = G, uj = GL(k, T.j2, 2.4), uy = GL(k, T.y2, 2.4), aj = A(k, T.a), ay = A(k, T.y), au = A(k, T.u); const E = [], F = []; for (let i = 0; i < 6; i++) { const a = PU[i], b = PU[i + 1], mid = (a + b) / 2, lo = lerp(ext(FAZ, ...inP(PJ, mid))[0], ext(FAZ, a, b)[0], uj), hi = lerp(ext(FAZ, ...inP(PY, mid))[1], ext(FAZ, a, b)[1], uy); E.push([a, b, lo]); F.push([a, b, hi]); }
  area(g, x => 0, 0, 4, C.u, 0); E.forEach(([a, b, h]) => { const p = PT(g, a, 0), q = PT(g, b, h); ctx.save(); ctx.globalAlpha = aj; ctx.fillStyle = hx2('#F2F8FF', C.u, 0.2); ctx.fillRect(p[0], q[1], q[0] - p[0] + 0.6, p[1] - q[1]); ctx.restore(); }); const step = (L, c, al, w) => { ctx.save(); ctx.globalAlpha = al; ctx.strokeStyle = c; ctx.lineWidth = LW(w); ctx.beginPath(); L.forEach(([a, b, h], i) => { const p = PT(g, a, h), q = PT(g, b, h); i ? ctx.lineTo(...p) : ctx.moveTo(...p); ctx.lineTo(...q); }); ctx.stroke(); ctx.restore(); }; if (aj) step(E, C.u, aj, 7); if (ay) step(F, C.red, ay, 7);
  axes(g, 1, { xt: [], yt: [], yl: '' }); curve(g, FAZ, 0, 4, { w: 7 }); PJ.slice(1, -1).forEach(x => seg2(PT(g, x, -0.3), PT(g, x, lerp(0.3, 6.2, au)), C.u, 5, aj, au > 0.02 ? [2, 9] : null)); PY.slice(1, -1).forEach(x => seg2(PT(g, x, -0.3), PT(g, x, lerp(0.3, 6.2, au)), C.red, 5, ay, au > 0.02 ? [2, 9] : null));
  lf('m0', '甲切甲的，只看他的地板', 280, 58, aj, { nf: true }); lf('m1', `乙切乙的，只看${RD('他的天花板')}`, 380, 58, ay, { nf: true }); lf('m2', '两人的刀口合起来：', 520, 58, au); lf('m3', '甲的地板只会升高', 620, 58, A(k, T.j2 + 1), { x: 130 }); lf('m4', `${RD('乙的天花板')}只会降低`, 715, 58, A(k, T.y2 + 1), { x: 130, nf: true }); lf('m5', '谁的地板 $\\le$ 谁的天花板', 850, 60, A(k, T.e), bold);
  say(k, [[T.a, '甲切甲的，看他的地板'], [T.y, '乙切乙的，看他的天花板'], [T.u, '把两个人的刀口合到一起'], [T.j2, '半片里的最低点，只会更高'], [T.y2, '半片里的最高点，只会更低'], [T.e, '这时地板还在下面，合之前更在下面']]);
}
function sup(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, c: 6, i: 12, m: 19, q: 26 }, y = 470, X = v => 960 + v * 620; seg2([220, y], [1700, y], C.axis, 4); const fa = GL(k, T.a, 2.4), ca = GL(k, T.c, 2.4); for (let i = 0; i < 26; i++) { const d = 0.1 + 0.95 * rnd(i, 1) ** 1.3; glow([X(-d), y], 15, C.u, clamp(fa * 2 - i / 26, 0, 1)); glow([X(0.1 + 0.95 * rnd(i, 2) ** 1.3), y], 15, C.red, clamp(ca * 2 - i / 26, 0, 1)); } 
  mk('u0', '所有的地板和', X(-0.62), y + 80, 56, A(k, T.a)); mk('u1', RD('所有的天花板和'), X(0.62), y + 80, 56, A(k, T.c)); const ia = A(k, T.i); seg2([X(0), y - 60], [X(0), y + 60], C.crimD, 9, ia); mk('ui', `$${Y_('I')}$`, X(0), y - 105, 84, ia); mk('u2', `$${Y_('I')}$ = 地板和的最小上界`, 960, 700, 62, ia); mk('u3', `地板和 $\\le ${Y_('I')} \\le$ 天花板和`, 960, 810, 64, A(k, T.m), { ...bold, nf: true });
  say(k, [[T.a, '把所有切法的地板和，都画上来'], [T.c, '天花板和，全在它们右边'], [T.i, '地板有上界，就有最小上界，叫它 I'], [T.m, '每个天花板都是上界，不会比 I 小'], [T.q, '那中间的缝，能缩到没有吗？']]);
}
const PG = Array.from({ length: 15 }, (_, i) => 4 * i / 14);
function strip(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, g: 6.5, d: 14, w: 21, e: 28 }, g = G, dr = GL(k, T.d, 3); const mx = Math.max(...PG.slice(0, -1).map((p, i) => { const [m, M] = ext(FAZ, p, PG[i + 1]); return M - m; })); floor2(g, FAZ, PG, { drop: dr, lo: 1, hi: A(k, T.g) }); axes(g, 1, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '' }); curve(g, FAZ, 0, 4, { w: 7, al: 1 - 0.75 * dr }); const wa = A(k, T.w); if (wa) { const p = PT(g, 0, 0), q = PT(g, 4, mx); ctx.save(); ctx.globalAlpha = wa; ctx.strokeStyle = C.red; ctx.lineWidth = LW(6); ctx.strokeRect(p[0], q[1], q[0] - p[0], p[1] - q[1]); ctx.restore(); mk('gh', `$${rr('0.1')}$`, PT(g, 0, 0)[0] - 42, PT(g, 0, mx / 2)[1], 46, wa); mk('gw', `$${X_('b - a')}$`, PT(g, 2, 0)[0], q[1] - 40, 48, wa); }
  lf('g0', '假如每片的高低差，都不超过 $0.1$', 290, 56, A(k, T.g)); fw(k, 'gw', 'g1', `缝 $\\le ${hc('h', rr('0.1'))} \\times (${hc('w', X_('b - a'))})$`, 430, 64, T.w + 1.5, '', { m: { h: PT(g, -0.28, mx / 2), w: PT(g, 2, mx * 1.4) } }); lf('g2', '高低差切得多小，缝就多小', 570, 58, A(k, T.e), bold);
  say(k, [[T.a, '地板和天花板的差，就是红的缝'], [T.g, '假如每一片，高低只差 0.1'], [T.d, '让缝全掉到地上'], [T.w, '装进高 0.1 的长条，绰绰有余'], [T.e, '高低差换得更小，缝就更小']]);
}
function uni(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, b: 6.5, h: 13, h2: 20, go: 27, p: 36, z: 43, z2: 50, e: 57, e2: 63 }, S = [[0, 4], [2, 4], [2, 3], [2.5, 3], [2.5, 2.75], [2.625, 2.75], [2.625, 2.6875]], p = 2.66, st = k < Q(T.h) ? 0 : k < Q(T.h2) ? GL(k, T.h, 1.8) : k < Q(T.go) ? 1 + GL(k, T.h2, 1.8) : 2 + 4 * seg(k, Q(T.go), Q(T.go) + 6), i = Math.min(5, Math.floor(st)), u = ease.inOutCubic(st - i), a = lerp(S[i][0], S[i + 1][0], u), b = lerp(S[i][1], S[i + 1][1], u), z = GL(k, T.z, 3.4), g = z > 0 ? view(G, { cx: lerp(2, p, z), cy: lerp(3.05, FAZ(p), z), z: 1 + z * z * 11, zy: 1 + z * z * 24, hx: lerp(PT(G, 2, 3.05)[0], 1360, z), hy: lerp(PT(G, 2, 3.05)[1], 520, z) }) : G;
  ctx.save(); ctx.beginPath(); ctx.rect(box[0] - 20, box[1], box[2] - box[0] + 30, box[3] - box[1]); ctx.clip(); curve(g, FAZ, z > 0.5 ? 2 : 0, z > 0.5 ? 3.3 : 4, { w: 8 }); curve(g, FAZ, a, b, { w: 10, colr: C.red, al: A(k, T.b) }); const ba = A(k, T.z2); [0.05, -0.05].forEach(d => seg2([box[0], PT(g, p, FAZ(p) + d)[1]], [box[2], PT(g, p, FAZ(p) + d)[1]], C.u, 5, ba, [2, 9])); const pa = A(k, T.p); glow(PT(g, p, FAZ(p)), 15, C.crim, pa); ctx.restore(); if (z < 0.5) axes(G, 1 - z * 2, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '' });
  mk('pp', `$${X_('p')}$`, PT(g, p, FAZ(p))[0] + 4, PT(g, p, FAZ(p))[1] - 46, 56, pa * (z > 0 && z < 1 ? 0.999 : 1)); mk('b1', `$${U_('0.1')}$`, 1690, PT(g, p, FAZ(p))[1], 50, ba);
  lf('v0', '能切到每片高低差 $\\le 0.1$ 吗？', 280, 56, 1); lf('v1', `假如这一段，${RD('怎么切都不行')}`, 390, 56, A(k, T.b)); lf('v2', '劈两半，总有一半还不行', 500, 56, A(k, T.h), { nf: true }); lf('v3', `一直劈，缩到一个点 $${X_('p')}$`, 610, 56, A(k, T.go), { nf: true }); lf('v4', `$${X_('p')}$ 处连续：附近高低差 $< 0.1$`, 720, 56, A(k, T.z2), { nf: true }); lf('v5', '矛盾，所以一定切得成', 850, 60, A(k, T.e2), bold);
  say(k, [[T.a, '可真能切成那样吗？'], [T.b, '反过来想，假如怎么切都不行'], [T.h, '劈两半，要是都行，拼起来就行了'], [T.h2, '所以总有一半不行，挑它继续劈'], [T.go, '再劈，再劈，越缩越小'], [T.p, '缩到只剩一个点 p'], [T.z, '凑近了看 p'], [T.z2, '曲线连续，p 附近高低差不到 0.1'], [T.e, '坏的那段早钻进来了，不用切就行'], [T.e2, '说好的怎么都不行呢？矛盾']]);
}
function fin2(t, k, s) {
  kp(k, s, 2); const T = { a: 0.4, b: 7, c: 14, s: 21, e: 29, f: 36 }, y = 380, X = v => 260 + v * 1400; [0, 0.25, 0.5, 0.75, 1].forEach(v => seg2([X(v), y - 70], [X(v), y + 10], C.u, 7)); seg2([X(0), y - 30], [X(1), y - 30], C.u, 6); for (let i = 0; i < 4; i++) mk('l' + i, '$\\le 0.1$', X(i / 4 + 0.125), y - 78, 46, 1); const na = A(k, T.b), sl = 0.44 + 0.07 * Math.sin((k - Q(T.b)) * 0.7) * (1 - A(k, T.s)); seg2([X(sl), y + 55], [X(sl + 0.13), y + 55], C.crimD, 12, na); [sl, sl + 0.13].forEach(v => seg2([X(v), y + 30], [X(v), y + 80], C.crimD, 7, na)); mk('nn', `${'别人的一片'}：高低差 $\\le 0.1 + 0.1$`, 960, y + 140, 56, A(k, T.c));
  mk('i0', `$|\\,\\text{和} - ${Y_('I')}\\,| \\le 0.2\\,(b - a)$`, 960, 660, 72, A(k, T.s)); mk('i1', '$0.1$ 可以换成任意小的 $\\varepsilon$', 960, 760, 58, A(k, T.e), { nf: true }); mk('i2', '连续函数，一定可积', 960, 865, 66, A(k, T.f), bold);
  say(k, [[T.a, '好，这就是切成的那一种'], [T.b, '别人来切，只要片片比它还窄'], [T.c, '一片最多跨两格，高低差不过 0.2'], [T.s, '和跟 I 都在缝里，差不过缝那么大'], [T.e, '0.1 换多小都行，差就要多小有多小'], [T.f, '不管谁切，都只能奔着 I']]);
}
const GN = mkG({ x: [-0.5, 3.6], y: [-1.7, 2.7], box });
function geo(t, k, s) {
  kp(k, s, 3); const T = { a: 0.4, n: 6.5, s: 13, g: 20, p: 27, q: 34, e: 42 }, g = GN, f = x => x - 1, na = A(k, T.n), one = seg(k, Q(T.s) - 0.5, Q(T.s) + 0.6); area(g, f, 0, 1, C.red, 0.2, A(k, T.s)); area(g, f, 1, 3, C.u, 0.2, A(k, T.s)); bar(g, 0.3, 0.42, f(0.36), C.red, 0.3, na * (1 - one)); bar(g, 2.2, 2.32, f(2.26), C.u, 0.3, na * (1 - one));
  axes(g, 1, { xt: [1, 3], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); curve(g, f, 0, 3 * ease.inOutCubic(seg(k, 0.6, 2.4)), { w: 8 }); mk('sm', `$${rr('-')}$`, PT(g, 0.3, 0)[0], PT(g, 0, -0.3)[1], 70, A(k, T.s) * (1 - A(k, T.p))); mk('sp', `$${U_('+')}$`, PT(g, 2.35, 0)[0], PT(g, 0, 0.5)[1], 70, A(k, T.s) * (1 - A(k, T.q))); mk('v1', `$${hc('v', rr('-\\frac 12'))}$`, PT(g, 0.24, 0)[0], PT(g, 0, -0.33)[1], 44, A(k, T.p)); mk('v2', `$${hc('v', U_('2'))}$`, PT(g, 2.35, 0)[0], PT(g, 0, 0.5)[1], 60, A(k, T.q));
  lf('e0', `$x$ 轴下面：高是负的，面积算${RD('负')}`, 280, 58, A(k, T.n + 1.5)); lf('e1', '定积分 = 带正负的面积', 390, 60, A(k, T.s), bold); lf('e2', `左边：$-\\tfrac12 \\times 1 \\times 1 = ${rr('-\\tfrac12')}$`, 520, 58, A(k, T.p)); lf('e3', `右边：$\\tfrac12 \\times 2 \\times 2 = ${U_('2')}$`, 630, 58, A(k, T.q), { nf: true }); fw(k, 'v1', 'e4', `$\\displaystyle\\int_0^3 (x - 1)\\,dx = ${hc('a', rr('-\\dfrac12'))} + ${hc('b', U_('2'))} ${hc('r', '{}= 1.5')}$`, 780, 62, T.e, 'a<v1/v b<v2/v'); show('e4', 'r', A(k, T.e + 4.6));
  say(k, [[T.a, '曲线跑到 x 轴下面去呢？'], [T.n, '宽还是正的，高成了负的，一乘是负'], [T.s, '所以上面算正，下面算负'], [T.g, '形状规整的话，一根柱子都不用立'], [T.p, '左边三角形，底 1 高 1，算负的'], [T.q, '右边三角形，底 2 高 2'], [T.e, '一加，1.5']]);
}
function linr(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, d: 6.5, k1: 13, kf: 20, g: 28, st: 34, r: 41, ff: 48, nm: 55 }, g = mkG({ x: [-0.25, 3.5], y: [-0.5, 6.8], box }), H = [2, 1, 3], K = [1, 2, 1], db = GL(k, T.d, 2.4), bk = GL(k, T.g, 2), m = (1 + db) * 1 - bk * db, ga = A(k, T.g + 2), up = GL(k, T.st, 2.6);
  for (let i = 0; i < 3; i++) { bar(g, i, i + 1, H[i], C.crimD, 0.2); if (m > 1.01) bar(g, i, i + 1, H[i] * m, C.crimD, 0.34, 1, H[i]); if (ga) bar(g, i, i + 1, lerp(4.4, H[i], up) + K[i], C.amb, 0.22, ga, lerp(4.4, H[i], up)); mk('h' + i, `$${hc('v', Y_(H[i]))}$`, PT(g, i + 0.5, 0)[0], PT(g, 0, H[i] / 2)[1], 56, 1); mk('k' + i, `$${hc('v', X_(K[i]))}$`, PT(g, i + 0.5, 0)[0], PT(g, 0, lerp(4.4, H[i], up) + K[i] / 2)[1], 56, ga); }
  axes(g, 1, { xt: [1, 2, 3], yt: [], yl: '' }); lf('l0', `$${Y_('2 + 1 + 3 = 6')}$`, 260, 62, A(k, T.a + 1.5)); lf('l1', `都长高到 $2$ 倍：$${Y_('4 + 2 + 6')} = 2 \\times 6$`, 360, 56, A(k, T.k1), { nf: true }); lf('l2', `$\\displaystyle\\int_a^b ${'k'}\\,${fx}\\,dx = k\\int_a^b ${fx}\\,dx$`, 490, 58, A(k, T.kf)); lf('l3', `摞起来：$${Y_('6')} + ${X_('4')} = 10$`, 630, 58, A(k, T.r)); lf('l4', `$\\displaystyle\\int_a^b \\big(${fx} + ${gx}\\big)dx = \\int_a^b ${fx}\\,dx + \\int_a^b ${gx}\\,dx$`, 760, 45, A(k, T.ff), { nf: true }); lf('l5', `${TM('线性')}${en('linearity')}`, 870, 60, A(k, T.nm));
  say(k, [[T.a, '三根柱子，宽都是 1，加起来 6'], [T.d, '每根都长高一倍'], [T.k1, '总和当然也翻倍'], [T.kf, '切得再细也一样，常数能提出来'], [T.g, '再来一排柱子，加起来 4'], [T.st, '摞到它们头上'], [T.r, '总和就是 6 加 4'], [T.ff, '所以加起来的积分，能拆成两个'], [T.nm, '提常数，拆加法，合起来叫线性']]);
}
function addv(t, k, s) {
  kp(k, s, 4); const T = { a: 0.4, c: 6, sp: 12, f: 18, r: 26, r2: 32, r3: 39, z: 46 }, g = G, b = 2.4, sp = GL(k, T.sp, 2.2) * (1 - GL(k, T.f + 3.4, 1.8)), sh = 0.16 * sp, r = A(k, T.r), gl = mkG({ x: [-0.35, 4.5], y: [-0.5, 6.6], box }); area(g, x => FAZ(x + sh), -sh, b - sh, C.u, 0.2, 1 - 0); area(g, x => FAZ(x - sh), b + sh, 4 + sh, C.amb, 0.18, 1 - r); axes(g, 1, { xt: [], yt: [], yl: '' }); curve(g, x => FAZ(x + sh), -sh, b - sh, { w: 8 }); curve(g, x => FAZ(x - sh), b + sh, 4 + sh, { w: 8, al: 1 - r }); seg2(PT(g, b, 0), PT(g, b, FAZ(b)), C.red, 7, A(k, T.c) * (1 - sp)); const lb = (key, nm, x, a) => mk(key, `$${nm}$`, PT(g, x, 0)[0], PT(g, 0, 0)[1] + 38, 52, a); lb('xa', 'a', -sh * 1, 1); lb('xb', 'b', b, A(k, T.c)); lb('xc', 'c', 4 + sh, 1 - r);
  const w = r ? (k < Q(T.r2) ? lerp(0, b, GL(k, T.r, 2.8)) : lerp(b, 0, GL(k, T.r2, 2.8))) : 0; if (r) { const p = PT(g, w, FAZ(w)); seg2(PT(g, w, 0), p, C.crimD, 8, r); const d = k < Q(T.r2) ? 1 : -1, y = PT(g, 0, 0.7)[1], ar = r * (1 - seg(k, Q(T.r2) + 2.6, Q(T.r2) + 3.4)); seg2([p[0], y], [p[0] + d * 70, y], C.crimD, 7, ar); seg2([p[0] + d * 70, y], [p[0] + d * 54, y - 10], C.crimD, 7, ar); seg2([p[0] + d * 70, y], [p[0] + d * 54, y + 10], C.crimD, 7, ar); }
  lf('a0', `$\\displaystyle\\int_a^c ${fx}\\,dx = ${U_(`\\int_a^b ${fx}\\,dx`)} + ${X_(`\\int_b^c ${fx}\\,dx`)}$`, 330, 56, A(k, T.f)); lf('a1', `从 $a$ 到 $b$：每步的宽是正的`, 480, 56, A(k, T.r)); lf('a2', `从 $b$ 回 $a$：每步的宽是${RD('负')}的`, 580, 56, A(k, T.r2), { nf: true }); lf('a3', `$\\displaystyle\\int_b^a ${fx}\\,dx = ${rr('-')}\\int_a^b ${fx}\\,dx$`, 710, 60, A(k, T.r3), { nf: true }); lf('a4', `$\\displaystyle\\int_a^a ${fx}\\,dx = 0$`, 855, 60, A(k, T.z));
  say(k, [[T.a, '从 a 到 c，一整块'], [T.c, '在 b 这里切一刀'], [T.sp, '分成两块'], [T.f, '拼回去，还是整块，所以能拆开算'], [T.r, '从 a 往右走，每一步的宽都是正的'], [T.r2, '掉头往回走，宽就成了负的'], [T.r3, '高没变，所以整个变号'], [T.z, '原地不动，宽是 0，积分也是 0']]);
}
function comp(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, b: 6, c: 13, m: 20, M: 26, r: 33 }, g = G, gu = x => FAZ(x) * 0.55 + 0.2, sw = A(k, T.m), [m, M] = ext(FAZ, 0, 4); area(g, FAZ, 0, 4, C.u, 0.2, sw); if (!sw || sw < 1) { nbars(g, FAZ, 0, 4, 10, 0.5, C.amb, { al: 1 - sw, t: 0.14, gr: GL(k, T.b, 2.2) }); nbars(g, gu, 0, 4, 10, 0.5, C.crimD, { al: 1 - sw, t: 0.24, gr: GL(k, T.b, 2.2) }); } bar(g, 0, 4, m, C.crimD, 0.2, A(k, T.m + 1.5)); const Ma = A(k, T.M); if (Ma) { const p = PT(g, 0, 0), q = PT(g, 4, M); ctx.save(); ctx.globalAlpha = Ma; ctx.strokeStyle = C.red; ctx.lineWidth = LW(7); ctx.strokeRect(p[0], q[1], q[0] - p[0], p[1] - q[1]); ctx.restore(); }
  axes(g, 1, { xt: [[0, 'a'], [4, 'b']], yt: [], yl: '' }); curve(g, FAZ, 0, 4, { w: 8, colr: sw > 0.5 ? undefined : C.amb }); curve(g, gu, 0, 4, { w: 8, colr: C.crimD, al: 1 - sw }); mk('cg', `$${X_('g')}$`, PT(g, 4, 0)[0] + 36, PT(g, 0, FAZ(4))[1], 54, 1 - sw); mk('cf', `$${Y_('f')}$`, PT(g, 4, 0)[0] + 36, PT(g, 0, gu(4))[1], 54, 1 - sw); mk('mm', `$${Y_('m')}$`, PT(g, 0, 0)[0] - 36, PT(g, 0, m)[1], 52, A(k, T.m + 1.5)); mk('MM', `$${rr('M')}$`, PT(g, 0, 0)[0] - 40, PT(g, 0, M)[1], 52, Ma);
  lf('c0', `$${fx} \\le ${gx}$`, 270, 62, A(k, T.a + 1)); lf('c1', `$\\displaystyle\\int_a^b ${fx}\\,dx \\le \\int_a^b ${gx}\\,dx$`, 400, 62, A(k, T.c)); lf('c2', `$${Y_('m')} \\le f(x) \\le ${rr('M')}$`, 570, 62, A(k, T.M + 2), { nf: true }); lf('c3', `$${Y_('m')}(b - a) \\le \\displaystyle\\int_a^b f(x)\\,dx \\le ${rr('M')}(b - a)$`, 710, 60, A(k, T.r), { nf: true });
  say(k, [[T.a, 'f 处处不比 g 高'], [T.b, '那每根柱子，也不比对面的高'], [T.c, '加起来，当然不会更大'], [T.m, '拿曲线和平线比，最低的高叫 m'], [T.M, '最高的高叫 M'], [T.r, '还没开始算，范围先有了']]);
}
function absv(t, k, s) {
  kp(k, s, 5); const T = { a: 0.4, b: 7, f: 14, c: 21, r: 28 }, g = mkG({ x: [-0.3, 2.5], y: [-3, 4], box }), fl = GL(k, T.f, 2.6); bar(g, 0.15, 1.05, 3, C.u, 0.22); bar(g, 1.15, 2.05, lerp(-2, 2, fl), C.red, 0.22); axes(g, 1, { xt: [], yt: [], yl: '' }); mk('b0', `$${hc('v', U_('3'))}$`, PT(g, 0.6, 0)[0], PT(g, 0, 1.5)[1], 62, 1); mk('b1', `$${hc('v', rr(fl < 0.5 ? '-2' : '2'))}$`, PT(g, 1.6, 0)[0], PT(g, 0, lerp(-1, 1, fl))[1], 62, Math.abs(fl - 0.5) < 0.12 ? 0 : 1);
  fw(k, 'b0', 'd0', `先加再取绝对值：$|\\,${hc('a', U_('3'))} + (${hc('b', rr('-2'))})\\,| ${hc('r', '{}= 1')}$`, 330, 58, T.b, k < Q(T.f) ? 'a<b0/v b<b1/v' : 'a<b0/v b<b0/v'); show('d0', 'r', A(k, T.b + 4.4)); fw(k, 'b0', 'd1', `先取绝对值再加：$${hc('a', U_('3'))} + ${hc('b', rr('2'))} ${hc('r', '{}= 5')}$`, 470, 58, T.c, 'a<b0/v b<b1/v'); show('d1', 'r', A(k, T.c + 4.4)); lf('d2', `$\\left|\\displaystyle\\int_a^b f(x)\\,dx\\right| \\le \\int_a^b |f(x)|\\,dx$`, 670, 66, A(k, T.r));
  say(k, [[T.a, '有正有负的时候，还有一个比较'], [T.b, '直接加，正负抵消，只剩 1'], [T.f, '先把负的翻上来'], [T.c, '一点不抵消，得 5'], [T.r, '所以绝对值放在里面，只会更大']]);
}
function symm(t, k, s) {
  kp(k, s, 6); const T = { a: 0.4, b: 6, c: 12, d: 19, o: 27, p: 33, q: 40, r: 47 }, od = GL(k, T.o, 2.6), g = mkG({ x: [-3.4, 3.5], y: [lerp(-0.8, -4.6, od), lerp(5.4, 5, od)], box }), E = x => 1 + 0.36 * x * x, O = x => 1.75 * x - 0.1 * x ** 3, f = x => x >= 0 ? lerp(E(x), O(x), od) : lerp(E(-x), -O(-x), od), w = k < Q(T.o) ? 0.4 + 2 * GL(k, T.b, 4) : 0.4 + 2 * GL(k, T.p, 4), ba = (A(k, T.b) * (1 - A(k, T.c))) + (k > T.o ? A(k, T.p) * (1 - A(k, T.q)) : 0), fa = A(k, T.c) * (1 - seg(od, 0, 0.3)) + A(k, T.q);
  area(g, f, 0, 2.9, C.u, 0.2, clamp(fa, 0, 1)); area(g, f, -2.9, 0, od > 0.5 ? C.red : C.u, 0.2, clamp(fa, 0, 1)); bar(g, w - 0.1, w + 0.1, f(w), C.u, 0.34, clamp(ba, 0, 1)); bar(g, -w - 0.1, -w + 0.1, f(-w), od > 0.5 ? C.red : C.u, 0.34, clamp(ba, 0, 1)); axes(g, 1, { xt: [], yt: [], yl: 'y', gr: ease.outCubic(seg(k, 0.2, 1.4)) }); mk('la', `$${X_('-a')}$`, PT(g, -2.9, 0)[0], PT(g, 0, 0)[1] + lerp(36, -34, od), 48, seg(k, 1, 2)); mk('lb', `$${X_('a')}$`, PT(g, 2.9, 0)[0], PT(g, 0, 0)[1] + 36, 48, seg(k, 1, 2)); if (od < 0.02 || od > 0.98) curve(g, f, -2.9, 2.9, { w: 8 }); else { curve(g, f, -2.9, 0, { w: 8 }); curve(g, f, 0, 2.9, { w: 8 }); }
  lf('y0', `偶函数：$f(-x) = f(x)$`, 280, 60, A(k, T.a + 1.5)); lf('y1', `$\\displaystyle\\int_{-a}^{a} f(x)\\,dx = 2\\int_0^a f(x)\\,dx$`, 420, 62, A(k, T.d)); lf('y2', `奇函数：$f(-x) = ${rr('-')}f(x)$`, 620, 60, A(k, T.o + 2), { nf: true }); lf('y3', `$\\displaystyle\\int_{-a}^{a} f(x)\\,dx = 0$`, 760, 66, A(k, T.r), { nf: true });
  say(k, [[T.a, '偶函数，左右照镜子'], [T.b, '右边每根柱子，左边都有双胞胎'], [T.c, '两边的面积一样大'], [T.d, '只算一半，再乘 2'], [T.o, '奇函数呢？右边朝上，左边就朝下'], [T.p, '右边正多少，左边就负多少'], [T.q, '一对一对，全抵消'], [T.r, '答案是 0，连笔都不用动']]);
}
const EP_SCENES = { hook, title, dfn, nota, flr, mrg, sup, strip, uni, fin2, geo, linr, addv, comp, absv, symm };
const EP_CONT = new Set([]);
const EP_FADE = new Set(['hook>title', 'title>dfn']);
const EP_KPOF = { dfn: 1, nota: 1, flr: 2, mrg: 2, sup: 2, strip: 2, uni: 2, fin2: 2, geo: 3, linr: 4, addv: 4, comp: 5, absv: 5, symm: 6 };
const EP_VIEW = {};
const EP_NF = new Set(['nota.n2', 'addv.a1']);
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
