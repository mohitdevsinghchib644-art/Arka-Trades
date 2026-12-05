// Arka Trades · HD charts (stage 51; stage 53: heat as an image, per-session volume profiles, two-sided footprint, level names in the right margin).
// One canvas chart engine for the whole site. It draws at the screen's real pixel density (1x, 2x, 3x, a 4K monitor) and snaps every
// candle, line and label to whole device pixels, so nothing is stretched or soft. It has a price scale with tags, a time axis, a crosshair
// with price and time labels, zoom and pan, volume, overlay lines, labelled levels, trade marks, a volume-profile strip and sub-panes.
// No library and no network. A page describes a chart ("spec"), gets a slot back as HTML, and the engine fills the slot after the paint.
// A chart keeps its zoom, scroll and hidden layers when the page repaints, because the same canvas is moved into the new slot.

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REG = new Map(), SPECS = new Map();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fin = (v) => v != null && isFinite(v);
const inr = (v, dp = 2) => Number(v).toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const qtyShort = (v) => { const a = Math.abs(v), s = v < 0 ? "−" : ""; return s + (a >= 1e7 ? inr(a / 1e7, 2) + " Cr" : a >= 1e5 ? inr(a / 1e5, 2) + " L" : a >= 1e3 ? inr(a / 1e3, 1) + "K" : inr(a, 0)); };
const small = () => innerWidth < 700;

// ── colours ──
let TH = null;
const rootVar = (n, f) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || f;
const theme = () => TH || (TH = { bg: rootVar("--s1", "#151A23"), page: rootVar("--bg", "#0F131A"), line: rootVar("--line", "#1F2633"), line2: rootVar("--line2", "#2B3444"), tx: rootVar("--tx", "#E8EBF0"), tx2: rootVar("--tx2", "#A4ADBD"), tx3: rootVar("--tx3", "#7A8496"), up: rootVar("--up", "#36C68B"), dn: rootVar("--dn", "#F0626B"), amber: rootVar("--amber", "#F5A524") });
const colr = (c) => (typeof c === "string" && c.startsWith("var(") ? rootVar(c.slice(4, -1).trim(), "#8C96A8") : c || "#8C96A8");
const AC = new Map();
function alpha(c, a) {
  const k = c + "|" + a; let v = AC.get(k), m; if (v) return v;
  if ((m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c))) v = `rgba(${parseInt(m[1] + m[1], 16)},${parseInt(m[2] + m[2], 16)},${parseInt(m[3] + m[3], 16)},${a})`;
  else if ((m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c))) v = `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  else if ((m = /^rgba?\(([^)]+)\)$/i.exec(c))) { const p = m[1].split(",").map((x) => x.trim()); v = `rgba(${p[0]},${p[1]},${p[2]},${(p[3] != null ? +p[3] : 1) * a})`; }
  else v = c;
  AC.set(k, v); return v;
}
const dark = (c) => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c); return m ? (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255 > 0.55 : true; };      // is dark text readable on this colour?

// the heat palette (the liquidity-map convention): nothing, deep blue, blue, cyan, yellow, orange, red, near-white. Each stop is [position, r, g, b, opacity]
const HSTOPS = [[0, 9, 16, 34, 0], [0.05, 10, 24, 62, 0.5], [0.22, 17, 56, 148, 0.86], [0.42, 28, 120, 214, 0.96], [0.58, 36, 190, 226, 1], [0.7, 240, 210, 84, 1], [0.82, 246, 142, 36, 1], [0.92, 230, 62, 48, 1], [1, 255, 244, 220, 1]];
let LUT = null;
function heatLut() { if (LUT) return LUT; const st = HSTOPS, b = new Uint8ClampedArray(1024);
  for (let i = 0; i < 256; i++) { const t = i / 255; let k = 1; while (k < st.length - 1 && st[k][0] < t) k++; const a = st[k - 1], z = st[k], u = (t - a[0]) / (z[0] - a[0] || 1), m = (j) => a[j] + (z[j] - a[j]) * u; b[i * 4] = m(1); b[i * 4 + 1] = m(2); b[i * 4 + 2] = m(3); b[i * 4 + 3] = m(4) * 255; }
  return (LUT = { b }); }
const tiny = (v) => { const a = Math.abs(v), s = v < 0 ? "−" : ""; return s + (a >= 1e7 ? (a / 1e7).toFixed(1) + "Cr" : a >= 1e5 ? (a / 1e5).toFixed(1) + "L" : a >= 1e4 ? Math.round(a / 1e3) + "K" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : String(Math.round(a))); };
// ── time ──
const hm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const dow = (a) => new Date(Date.UTC(a.y, a.mo - 1, a.d)).getUTCDay();
function times(t) {                                         // "2026-12-02T09:15:00+05:30", "2026-12-02", "09:20" or any label
  const T = new Array(t.length); let mode = "cat";
  for (let i = 0; i < t.length; i++) { const s = String(t[i] ?? ""), m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
    if (m) { T[i] = { y: +m[1], mo: +m[2], d: +m[3], min: m[4] != null ? +m[4] * 60 + +m[5] : -1, sec: m[6] != null ? +m[6] : 0, day: s.slice(0, 10), raw: s }; if (m[4] != null) mode = "intra"; else if (mode !== "intra") mode = "day"; }
    else { const c = /^(\d{1,2}):(\d{2})$/.exec(s); T[i] = c ? { min: +c[1] * 60 + +c[2], raw: s } : { raw: s }; if (c && mode === "cat") mode = "clock"; } }
  return { T, mode };
}
const clockW = (m) => (m === 720 ? 30 : m % 60 === 0 ? 20 : m % 30 === 0 ? 10 : m % 15 === 0 ? 5 : 1);      // noon first, then the hours, half hours, quarters
function weights(T, mode) {                                 // how important each bar is as a time label: year > month > day > hour > minutes
  const w = new Float32Array(T.length);
  for (let i = 0; i < T.length; i++) { const a = T[i], b = T[i - 1];
    if (mode === "intra" || mode === "day") { if (a.y == null) { w[i] = 1; continue; }
      if (!b || b.y == null || a.y !== b.y) w[i] = 60; else if (a.mo !== b.mo) w[i] = 50; else if (a.day !== b.day) w[i] = mode === "intra" ? 40 : dow(a) < dow(b) ? 20 : 10; else w[i] = mode === "intra" ? (a.min === b.min ? 0 : clockW(a.min)) : 1; }      // several samples inside one minute (the live tape): only the first carries the minute's label
    else w[i] = mode === "clock" && a.min != null ? clockW(a.min) : 1; }
  return w;
}
const ss = (a) => (a.sec ? ":" + String(a.sec).padStart(2, "0") : "");
const tickText = (a, w, mode) => (mode === "intra" ? (w >= 40 ? a.d + " " + MON[a.mo - 1] : w === 0 ? hm(a.min) + ":" + String(a.sec || 0).padStart(2, "0") : hm(a.min)) : mode === "day" ? (w >= 60 ? String(a.y) : w >= 50 ? MON[a.mo - 1] : String(a.d)) : a.raw);
const fullText = (a, mode) => (a.y == null ? a.raw : mode === "intra" ? `${DOW[dow(a)]} ${a.d} ${MON[a.mo - 1]} '${String(a.y).slice(2)} · ${hm(a.min)}${ss(a)}` : `${DOW[dow(a)]} ${a.d} ${MON[a.mo - 1]} ${a.y}`);

const shortText = (a, mode) => (a.y == null ? a.raw : mode === "intra" ? `${a.d} ${MON[a.mo - 1]} · ${hm(a.min)}${ss(a)}` : `${a.d} ${MON[a.mo - 1]} ${a.y}`);
// ── scale ticks ──
function niceStep(range, n) { const raw = range / Math.max(1, n), mag = Math.pow(10, Math.floor(Math.log10(raw))), x = raw / mag; return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 2.5 ? 2.5 : x <= 5 ? 5 : 10) * mag; }
function niceFloor(m) { const mag = Math.pow(10, Math.floor(Math.log10(m))), x = m / mag; return (x >= 5 ? 5 : x >= 2.5 ? 2.5 : x >= 2 ? 2 : 1) * mag; }      // the largest round number that still fits
function linTicks(lo, hi, n) {
  if (!(hi > lo)) return []; const step = niceStep(hi - lo, n), out = [];
  for (let k = Math.ceil(lo / step - 1e-9), g = 0; k * step <= hi + step * 1e-9 && g < 80; k++, g++) out.push(+(k * step).toPrecision(12));
  return out;
}
function logTicks(lo, hi, Y, gap) {                         // round numbers first (1, then 2 and 5, then the rest), each kept only if it has room
  const out = [], take = (v) => { if (v < lo || v > hi) return; const y = Y(v); if (out.every((o) => Math.abs(o.y - y) >= gap)) out.push({ v, y }); };
  const k0 = Math.floor(Math.log10(lo)), k1 = Math.ceil(Math.log10(hi));
  for (const set of [[1], [2, 5], [3, 4, 6, 8], [1.5, 2.5, 7, 9], [1.1, 1.2, 1.3, 1.4, 1.6, 1.7, 1.8, 1.9, 2.2, 2.4, 2.6, 2.8, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5]]) for (let k = k0; k <= k1; k++) for (const m of set) take(+(m * Math.pow(10, k)).toPrecision(6));
  return out.map((o) => o.v);
}

// ── what a page hands over ──
function norm(s) {
  const tm = times(s.t || []), T = tm.T, mode = s.mode || tm.mode, N = T.length, C = s.candles || null;
  const lines = (s.lines || []).map((L, k) => ({ w: 1.5, ...L, id: L.id || "l" + k, c: colr(L.c) }));
  return { N, T, mode, tw: weights(T, mode), candles: C, vol: s.vol || null, lines, bars: s.bars ? { ...s.bars, c: colr(s.bars.c) } : null,
    levels: (s.levels || []).filter((L) => fin(L.p)).map((L) => ({ ...L, c: colr(L.c) })), zones: (s.zones || []).filter((z) => fin(z.lo) && fin(z.hi)).map((z) => ({ ...z, c: colr(z.c) })),
    marks: (s.marks || []).filter((m) => m.i >= 0 && m.i < N).map((m) => ({ ...m, c: colr(m.c) })), profile: s.profile || null, panes: s.panes || [], xbands: s.xbands || [], rolls: (s.rolls || []).filter((r) => r.i > 0 && r.i < N), heat: s.heat || null, fp: s.fp || null, sprof: s.sprof || null, cob: s.cob || null, tpo: s.tpo || null, hide: s.hide || [], style: s.style || "candles", dark: !!s.dark,
    fmt: s.fmt || ((v) => inr(v, 2)), log: !!s.log, off: s.off ?? (C ? 3 : 0), pan: s.pan || (C ? "free" : "zoom"), wheel: s.wheel || (C ? "free" : "ctrl"), tools: s.tools ?? !!C, big: s.big ?? !!C,
    h: s.h || 300, hm: s.hm || s.h || 240, title: s.title || "", sub: s.sub || "", hint: s.hint || "", chips: s.chips || [], extra: s.extra || null, kind: s.kind || "", viewN: s.view || 0, fixed: !!s.fixed, unit: s.unit ?? " shares", last: s.last ?? !!C, label: s.label || "",
    ident: `${mode}|${C ? 1 : 0}|${s.style || ""}|${s.fp ? "fp" : ""}${s.sprof ? "sp" : ""}${s.tpo ? "tpo" : ""}${s.heat ? "h" : ""}|${lines.map((L) => L.id).join(",")}` };
}
const height = (S) => (small() ? S.hm : S.h);
export function hd(key, spec) {                             // the HTML slot for a chart; the engine fills it right after the page paints
  SPECS.set(key, spec); if (SPECS.size > 240) for (const k of SPECS.keys()) { if (SPECS.size <= 160) break; if (!REG.has(k)) SPECS.delete(k); }
  const c = REG.get(key), h = (small() ? spec.hm || spec.h || 240 : spec.h || 300) + 24;
  if (c && c.slot && c.slot.isConnected) { RESPEC.set(key, spec); if (!respecQ) { respecQ = true; queueMicrotask(respec); } }      // stage 67: an in-place repaint keeps the slot, so the new data goes in here
  return `<div class="hdc-slot" data-hd="${esc(key)}" style="min-height:${c && c.lastH ? c.lastH : h}px"></div>`;
}

const hiddenOf = (kind, def) => { try { const v = localStorage.getItem("arka_hd_" + kind); return new Set(v == null ? def || [] : JSON.parse(v)); } catch { return new Set(def || []); } };      // layers a chart starts with hidden stay hidden until the reader shows them
const ICON = { zout: '<path d="M6 12h12"/>', zin: '<path d="M12 6v12M6 12h12"/>', fit: '<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5"/><path d="M4 4.5V9h4.5"/>', full: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>', exit: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>', save: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>' };
const ib = (k, t) => `<button type="button" data-hdb="${k}" title="${t}" aria-label="${t}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg></button>`;

let wheelOut = 0, wheelXY = [0, 0];                         // a page scroll that began outside a chart keeps scrolling the page while a chart passes under a still pointer
const RO = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((es) => { for (const e of es) { const c = e.target._hd; if (!c || !c.root.isConnected) continue; const b = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0]; c.dpx = b ? [b.inlineSize, b.blockSize, c.box.clientWidth, c.box.clientHeight, Math.max(1, window.devicePixelRatio || 1)] : null; if (c.size()) c.paint(); } });

class Chart {
  constructor(key) {
    this.key = key; this.spec = null; this.view = null; this.hover = null; this.sticky = false; this.scaleW = 0; this.pts = new Map(); this.full = false; this.lastH = 0; this.hidden = new Set(); this.G = null; this.raf = 0; this.lgKey = "";
    const r = (this.root = document.createElement("div")); r.className = "hdc";
    r.innerHTML = `<div class="hdc-lg"></div><div class="hdc-box"><canvas class="hdc-base"></canvas><canvas class="hdc-ov" tabindex="0"></canvas><button type="button" class="hdc-jump" title="Go to the latest bar" aria-label="Go to the latest bar" hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l6 6-6 6M13 6l6 6-6 6"/></svg></button></div>`;
    this.lg = r.firstChild; this.box = r.lastChild; [this.cv, this.ov, this.jump] = this.box.children; this.box._hd = this;
    this.ctx = this.cv.getContext("2d"); this.octx = this.ov.getContext("2d");
    const ov = this.ov;
    ov.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch" && !this.drag) this.hoverAt(this.pos(e)); });
    ov.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && !this.drag && !this.sticky) this.setHover(null); });
    ov.addEventListener("pointerdown", (e) => this.down(e));
    ov.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    ov.addEventListener("dblclick", () => this.reset());
    ov.addEventListener("keydown", (e) => this.keys(e));
    ov.addEventListener("focus", () => (this.focused = true)); ov.addEventListener("blur", () => { if (this.root.isConnected) this.focused = false; });
    this.lg.addEventListener("click", (e) => this.tool(e));
    this.jump.addEventListener("click", () => { this.latest(); });
    this.onMove = (e) => this.move(e); this.onUp = (e) => this.up(e);
  }
  mount(slot, spec) {
    const S0 = norm(spec); if (!S0.N) { slot.innerHTML = '<div class="note">Not enough history for a chart yet.</div>'; slot.style.minHeight = ""; return; }
    const prev = this.spec, S = (this.spec = S0), same = prev && prev.ident === S.ident; this.rawSpec = spec;
    if (!same) { this.view = null; this.touched = false; this.hover = null; this.sticky = false; this.scaleW = 0; this.hidden = S.kind ? hiddenOf(S.kind, S.hide) : new Set(S.hide || []); }
    else if (this.view) {                                    // fresh data under the same chart (a new candle, a window that slid forward): stay where the reader was
      const at = (i) => { const t = prev.T[clamp(Math.round(i), 0, prev.N - 1)].raw; if (S.T[Math.round(i)] && S.T[Math.round(i)].raw === t) return Math.round(i); for (let j = S.N - 1; j >= 0; j--) if (S.T[j].raw === t) return j; return -1; };
      if (this.view.a + this.view.n >= prev.N - 0.5) this.view.a += S.N - prev.N;      // was showing the latest bar: keep following it
      else { const k = clamp(Math.round(this.view.a + this.view.n / 2), 0, prev.N - 1), j = at(k); if (j < 0) this.view = null; else this.view.a += j - k; }
      if (this.hover) { const j = this.sticky ? at(this.hover.i) : -1; if (j < 0) { this.hover = null; this.sticky = false; } else this.hover.i = j; } }
    this.slot = slot; this.used = Date.now();
    this.root.classList.toggle("hdc-big", S.big); this.ov.setAttribute("role", "img"); this.ov.setAttribute("aria-label", S.label || (S.title ? `${S.title} ${S.sub} chart` : "Chart"));
    if (!this.full) { if (this.root.parentNode !== slot) slot.appendChild(this.root); this.box.style.height = height(S) + "px"; }
    if (RO && !this.watched) { this.watched = true; try { RO.observe(this.box, { box: "device-pixel-content-box" }); } catch { RO.observe(this.box); } }
    this.size(); this.lgKey = ""; this.draw(); this.over(); this.legend(); slot.style.minHeight = "";
    if (this.focused && document.activeElement !== this.ov) this.ov.focus({ preventScroll: true });
    requestAnimationFrame(() => { if (this.root.isConnected && !this.full) this.lastH = this.root.offsetHeight; });
  }
  size() {                                                   // the canvas holds exactly one cell per device pixel
    const d = Math.max(1, window.devicePixelRatio || 1), w = this.box.clientWidth, h = this.box.clientHeight; if (!w || !h) return false;
    const px = this.dpx && this.dpx[2] === w && this.dpx[3] === h && this.dpx[4] === d && Math.abs(this.dpx[0] - w * d) < 1.5 && Math.abs(this.dpx[1] - h * d) < 1.5 ? this.dpx : null, W = px ? px[0] : Math.round(w * d), H = px ? px[1] : Math.round(h * d);      // the browser's own device-pixel size when it reports a believable one
    if (W === this.W && H === this.H && d === this.d) return false;
    for (const c of [this.cv, this.ov]) { c.width = W; c.height = H; } this.W = W; this.H = H; this.d = d; this.root.classList.toggle("hdc-nw", w < 600); if (!this.touched) this.view = null; return true;      // a new size before the reader has zoomed or moved: lay the bars out again for this width
  }
  paint() { this.draw(); this.over(); this.legend(); }
  redraw() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.root.isConnected) this.paint(); }); }
  on(x) { return !x.layer || !this.hidden.has(x.layer); }
  heatImage(Hm) {                                            // the heat map as a small image, one pixel a cell; drawn scaled, so panning and zooming never rebuild it
    const c = this.hi, ck = Hm.cut ? Hm.cut[0] + ":" + Hm.cut[1] : ""; if (c && c.v === Hm.v && c.ref === Hm.ref && c.n === Hm.n && c.ck === ck) return c.cv;
    const N = Math.max(1, Math.floor(Hm.v.length / Hm.n)), cv = document.createElement("canvas"); cv.width = N; cv.height = Hm.n; const x = cv.getContext("2d"), im = x.createImageData(N, Hm.n), px = im.data, lut = heatLut().b, g = Hm.gamma || 0.6;
    const Q = Hm.q || null, cut = Hm.cut || null, span = cut ? Math.max(1e-9, cut[1] - cut[0]) : 1, rank = (val) => { let a = 0, b = 255; while (a < b) { const m = (a + b + 1) >> 1; if (Q[m] <= val) a = m; else b = m - 1; } return a; };
    // with cutoffs (a liquidity map): a size at or under the lower cutoff is the darkest colour, at or over the upper cutoff the brightest, in between by its place between the two.
    // a negative cell is a size last seen there but not confirmed now: the same colour, greyed and much fainter.
    for (let i = 0; i < N; i++) for (let k = 0; k < Hm.n; k++) { const raw = Hm.v[i * Hm.n + k], val = raw < 0 ? -raw : raw; if (!(val > 0)) continue;
      const q = (cut ? Math.max(13, Math.min(255, Math.floor(255 * Math.pow(Math.min(1, Math.max(0, val - cut[0]) / span), g)))) : Q ? rank(val) : Math.min(255, Math.floor(255 * Math.pow(Math.min(1, val / Hm.ref), g)))) * 4, o = ((Hm.n - 1 - k) * N + i) * 4;
      if (raw < 0) { const y = (lut[q] * 3 + lut[q + 1] * 6 + lut[q + 2]) / 10; px[o] = (lut[q] * 3 + y * 7) / 10; px[o + 1] = (lut[q + 1] * 3 + y * 7) / 10; px[o + 2] = (lut[q + 2] * 3 + y * 7 + 140) / 10; px[o + 3] = Math.round(lut[q + 3] * 0.3); }
      else { px[o] = lut[q]; px[o + 1] = lut[q + 1]; px[o + 2] = lut[q + 2]; px[o + 3] = lut[q + 3]; } }
    x.putImageData(im, 0, 0); this.hi = { v: Hm.v, ref: Hm.ref, n: Hm.n, ck, cv }; return cv;
  }

  draw() {
    const S = this.spec, ctx = this.ctx, d = this.d, W = this.W, H = this.H; if (!S || !W || !S.N) return;
    const T = theme(), f = (v) => Math.round(v * d), hair = Math.max(1, Math.floor(d)), sm = small();
    const font = (px, w = 500) => `${w} ${Math.round(px * d * 10) / 10}px Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const lines = S.lines.filter((L) => this.on(L)), panes = S.panes.filter((p) => this.on(p)), prof = S.profile && this.on(S.profile) && S.profile.vol && S.profile.vol.length ? S.profile : null, cob = !prof && S.cob && this.on(S.cob) ? S.cob : null, volOn = !!S.vol && !this.hidden.has("vol");
    const marks = S.marks.filter((m) => this.on(m)), levels = S.levels.filter((L) => this.on(L)), C = S.candles, fp = S.fp && !this.hidden.has("fp") ? S.fp : null, bgc = S.dark ? "#070A0F" : T.bg, LV = [], late = [], heatOn = !!S.heat && this.on(S.heat), sprof = S.sprof && this.on(S.sprof) ? S.sprof : null;
    const timeH = f(26), subH = panes.map((p) => f(sm ? p.hm || p.h || 80 : p.h || 96)), mainB = H - timeH - subH.reduce((a, b) => a + b, 0);
    const profW = prof || cob ? clamp(Math.round(W * (sm ? 0.15 : 0.14)), f(48), f(168)) : 0;
    if (!this.view) { const estPx = W - f(64) - profW; let gut = 0; ctx.font = font(10.5, 600);      // a candle chart keeps a clear margin at the right, wide enough for the names of its levels
      if (C) { for (const L of levels) if (L.n && L.x0 == null) gut = Math.max(gut, ctx.measureText(L.n).width); if (gut) gut = Math.min(Math.ceil(gut) + f(18), Math.round(estPx * (sm ? 0.22 : 0.17))); }
      const n0 = S.viewN ? (S.fixed ? S.viewN : Math.min(S.N, S.viewN)) : C ? clamp(Math.round((estPx - gut) / d / (sm ? 5.5 : 7.5)), Math.min(24, S.N), S.N) : S.N, off = Math.max(S.off, gut ? Math.ceil((gut * n0) / Math.max(1, estPx - gut)) : 0), n = n0 + off; this.off = off; this.gut = gut; this.view = { a: S.N + off - n, n }; }
    if (S.fixed) { const edge = S.N + (this.off ?? S.off); if (this.view.a + this.view.n > edge) this.view.a = edge - this.view.n; }      // stage 60: a live chart never shows empty time after the newest sample, whatever the zoom
    const v = this.view, i0 = clamp(Math.floor(v.a), 0, S.N - 1), i1 = clamp(Math.ceil(v.a + v.n) - 1, 0, S.N - 1);

    // the price range on screen
    const tr = S.log ? (x) => Math.log(x) : (x) => x, un = S.log ? (x) => Math.exp(x) : (x) => x;
    let lo = Infinity, hi = -Infinity; const ext = (x) => { if (!fin(x) || (S.log && x <= 0)) return; const y = tr(x); if (y < lo) lo = y; if (y > hi) hi = y; };
    if (C) for (let i = i0; i <= i1; i++) { ext(C.h[i]); ext(C.l[i]); }
    for (const L of lines) if (L.scale !== false) for (let i = i0; i <= i1; i++) ext(L.v[i]);
    if (S.bars) { for (let i = i0; i <= i1; i++) ext(S.bars.v[i]); ext(0); }
    for (const L of levels) if (L.fit) ext(L.p);
    if (lo === Infinity) { lo = 0; hi = 1; } if (hi - lo < 1e-9) { const e = Math.abs(hi) * 0.01 || 1; hi += e; lo -= e; }
    { const p = (hi - lo) * (C ? 0.035 : 0.06); hi += p; lo -= p; }
    const mk = marks.length ? f(20) : 0, volH = volOn ? Math.round(mainB * 0.16) : 0, fpFoot = fp ? (fp.stat ? fp.stat.length * f(17) + f(6) : 0) : 0, top = f(10) + mk, bot = mainB - f(6) - mk - (volH ? volH + f(8) : 0) - fpFoot;
    const Y = (p) => top + ((hi - tr(p)) / (hi - lo)) * (bot - top), inv = (y) => un(hi - ((y - top) / (bot - top)) * (hi - lo));

    // price ticks: round numbers, never two with the same text
    const yLo = inv(mainB - f(9)), yHi = inv(f(9)); let ticks = [], want = Math.max(3, Math.round(mainB / f(mainB < f(240) ? 34 : 40)));
    if (S.log) { ticks = logTicks(Math.max(yLo, 1e-9), yHi, Y, f(30)); if (ticks.length < 3) ticks = linTicks(yLo, yHi, want); }
    else for (let k = 0; k < 4; k++, want = Math.max(1, Math.floor(want / 2))) { ticks = linTicks(yLo, yHi, want); if (new Set(ticks.map(S.fmt)).size === ticks.length || want === 1) break; }
    const tl = ticks.map((t) => S.fmt(t));

    // sub-panes: a histogram around zero, with an optional running line on its own scale
    const P = []; { let py = mainB; panes.forEach((p, k) => { const ph = subH[k], t0 = py, b0 = py + ph; let m = 0; for (let i = i0; i <= i1; i++) if (fin(p.bars[i])) m = Math.max(m, Math.abs(p.bars[i])); m = m || 1;
      const mid = Math.round((t0 + b0) / 2), half = (b0 - t0) / 2 - f(12), yb = (x) => mid - (x / m) * half, st = niceFloor(m), fm = p.fmt || qtyShort, tk = b0 - t0 >= f(72) ? [st, 0, -st] : [0];
      let l0 = Infinity, l1 = -Infinity; if (p.line) for (let i = i0; i <= i1; i++) if (fin(p.line.v[i])) { l0 = Math.min(l0, p.line.v[i]); l1 = Math.max(l1, p.line.v[i]); } if (l1 - l0 < 1e-9) { l1 += 1; l0 -= 1; }
      P.push({ p, t0, b0, m, mid, yb, tk, tl: tk.map(fm), fm, yl: (x) => t0 + f(10) + ((l1 - x) / (l1 - l0)) * (b0 - t0 - f(20)), ib: (y) => ((mid - y) / half) * m }); py = b0; }); }

    // the scale is as wide as its widest label, and never shrinks while you scroll (no jitter)
    const lastP = C && S.last ? C.c[S.N - 1] : null, tags = [];
    ctx.font = font(11, 600); let sw = 0; const mw = (t) => { sw = Math.max(sw, ctx.measureText(t).width); };
    tl.forEach(mw); P.forEach((q) => q.tl.forEach(mw)); if (lastP != null) mw(S.fmt(lastP)); levels.forEach((L) => L.tag !== false && mw(S.fmt(L.p))); lines.forEach((L) => { if (L.tag !== false) { const x = lastFin(L.v); if (x != null) mw(S.fmt(x)); } });
    const scaleW = (this.scaleW = Math.max(this.scaleW, Math.ceil(sw) + f(17), f(46))), scaleL = W - scaleW, plotL = 0, plotR = scaleL - profW, plotW = plotR - plotL, sp = plotW / v.n;
    const X = (i) => plotL + (i - v.a + 0.5) * sp;
    let bw = Math.floor(sp * 0.76); if (bw < 1) bw = 1; const wk = Math.min(hair, bw); if ((bw - wk) % 2) bw = Math.max(wk, bw - 1); if (bw > wk && bw > sp - hair) bw = Math.max(wk, bw - 2);

    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); if (S.dark) { ctx.fillStyle = bgc; ctx.fillRect(0, 0, W, H); } ctx.lineJoin = "round"; ctx.lineCap = "butt"; ctx.textBaseline = "middle";
    const fpText = !!fp && sp >= f(58), fpHist = !!fp && !fpText && sp >= f(9), cw = fpText ? f(4) : fpHist ? Math.max(wk, Math.min(bw, f(3))) : bw, cX = (i) => (fpText ? Math.round(X(i) - sp / 2) + f(6) : fpHist ? Math.round(X(i) - sp / 2) + Math.ceil(cw / 2) + hair : Math.round(X(i)));      // in a footprint the candle is a slim bar at the left of its column
    const hline = (y, x0, x1, c, lw = hair, dash = null) => { ctx.beginPath(); const yy = Math.round(y) + (lw % 2 ? 0.5 : 0); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]); };
    const vline = (x, y0, y1, c, lw = hair, dash = null) => { ctx.beginPath(); const xx = Math.round(x) + (lw % 2 ? 0.5 : 0); ctx.moveTo(xx, y0); ctx.lineTo(xx, y1); ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]); };
    const rr = (x, y, w, h, r) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); };

    // time ticks: the biggest boundaries first (year, month, day, hour). A level is used only if its labels fit at one even spacing, so the axis never looks random
    const tt = []; if (S.mode !== "none") { ctx.font = font(11, 500); const gap = f(13), lab = (i) => { const txt = tickText(S.T[i], S.tw[i], S.mode), w = ctx.measureText(txt).width; return { i, x: X(i), w, txt, major: S.tw[i] >= (S.mode === "intra" ? 40 : 50) }; };
      const clear = (a, b) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + gap, inside = (o) => o.x - o.w / 2 >= plotL + f(2) && o.x + o.w / 2 <= plotR - f(2), lvls = new Set(); for (let i = i0; i <= i1; i++) lvls.add(S.tw[i]);
      for (const lv of [...lvls].sort((a, b) => b - a)) { const seq = []; let any = false; for (let i = i0; i <= i1; i++) if (S.tw[i] >= lv) { seq.push(i); if (S.tw[i] === lv && !any && inside(lab(i))) any = true; } if (!any) continue;      // nothing of this level fits on screen (a year label cut by the edge): try the next level
        const have = new Set(tt.map((o) => o.i)); let best = null, stride = 0;
        for (const st of tt.length < 3 ? [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 1000] : [1]) { if (st > 1 && st >= seq.length) break;      // only the coarsest level may skip (every 2nd month, every 5th day); finer levels are all or nothing
          for (let ph = 0; ph < st; ph++) { const sel = seq.filter((_, k) => k % st === ph), all = sel.filter((i) => S.tw[i] === lv).map(lab).filter(inside), news = all.filter((o) => tt.every((p) => clear(o, p)));
            const kept = []; for (const o of news) if (!kept.length || clear(kept[kept.length - 1], o)) kept.push(o); if (!kept.length || kept.length < all.length * 0.6) continue;      // a label beside a month name, or one short week, may drop out; more than that and this spacing is too tight
            const score = sel.filter((i) => have.has(i)).length * 1000 + kept.length; if (!best || score > best[0]) best = [score, kept]; }
          if (best) { stride = st; break; } }
        if (!best) break; tt.push(...best[1]); if (stride > 1) break; }
      tt.sort((a, b) => a.x - b.x); }

    // ── main pane ──
    ctx.save(); ctx.beginPath(); ctx.rect(plotL, 0, plotW, mainB); ctx.clip();
    if (!this.hidden.has("roll")) for (const r of S.rolls) { const x = Math.round(X(r.i) - sp / 2); if (x < plotL || x > plotR) continue; vline(x, 0, mainB, "rgba(255,206,92,.5)", hair, [f(3), f(4)]);      // stage 60: where a joined futures series switches to the next contract
      if (r.n && sp * (S.N > 1 ? 1 : 0) >= 0) { ctx.font = font(9.5, 600); ctx.textAlign = "left"; ctx.fillStyle = "rgba(255,206,92,.85)"; ctx.fillText(r.n, x + f(3), mainB - f(8)); } }
    for (const [a, b, c] of S.xbands) { const x0 = Math.round(X(a) - sp / 2), x1 = Math.round(X(b) + sp / 2); if (x1 < plotL || x0 > plotR) continue; ctx.fillStyle = alpha(colr(c), 0.12); ctx.fillRect(x0, 0, Math.max(1, x1 - x0), mainB); }
    ticks.forEach((t) => hline(Y(t), plotL, plotR, "rgba(255,255,255,.05)"));
    tt.forEach((t) => vline(t.x, 0, mainB, "rgba(255,255,255,.035)"));
    let nDays = 0; if (S.mode === "intra") for (let i = Math.max(1, i0); i <= i1; i++) if (S.tw[i] >= 40) nDays++;
    if (nDays && plotW / nDays > f(46)) for (let i = Math.max(1, i0); i <= i1; i++) if (S.tw[i] >= 40) vline(X(i) - sp / 2, 0, mainB, "rgba(255,255,255,.13)", hair, [f(2), f(4)]);      // a new session
    if (heatOn && !S.log) { const Hm = S.heat, img = this.heatImage(Hm), a = clamp(i0, 0, img.width - 1), b = clamp(i1, 0, img.width - 1);      // volume (or resting size) by time and price
      if (b >= a) { const dx0 = Math.round(X(a) - sp / 2), dx1 = Math.round(X(b) + sp / 2), dy0 = Math.round(Y(Hm.lo + Hm.n * Hm.step)), dy1 = Math.round(Y(Hm.lo)); ctx.imageSmoothingEnabled = false; ctx.drawImage(img, a, 0, b - a + 1, Hm.n, dx0, dy0, Math.max(1, dx1 - dx0), Math.max(1, dy1 - dy0));
        if (Hm.runOn !== false && b === img.width - 1 && dx1 < plotR) { ctx.globalAlpha = 0.5; ctx.drawImage(img, b, 0, 1, Hm.n, dx1, dy0, plotR - dx1, Math.max(1, dy1 - dy0)); ctx.globalAlpha = 1; }      // the latest column runs on to the right edge, dimmer: it is what price meets next
        ctx.imageSmoothingEnabled = true; } }
    for (const z of S.zones) if (this.on(z)) { const y0 = Math.round(Y(z.hi)), y1 = Math.round(Y(z.lo)); ctx.fillStyle = alpha(z.c, z.a ?? 0.06); ctx.fillRect(plotL, y0, plotW, Math.max(1, y1 - y0)); }
    if (sprof) { const st = sprof.step, cA = "#5B8FD9", cP = T.amber; ctx.textBaseline = "middle";      // one volume profile a session: rows of volume at price, the value area brighter, the busiest price (POC) in amber
      for (const g of sprof.list) { if (g.b < i0 - 1 || g.a > i1 + 1) continue; const x0 = Math.round(X(g.a) - sp / 2) + hair, x1 = Math.round(X(g.b) + sp / 2), wS = x1 - x0; if (wS < f(8)) continue;
        const wMax = Math.max(f(5), Math.round(Math.min(wS * 0.86, f(300)))), yv0 = Math.round(Y(g.lo + (g.va1 + 1) * st)), yv1 = Math.round(Y(g.lo + g.va0 * st)), yp = Math.round(Y(g.pocP));
        if (g.a > 0) vline(x0 - hair, 0, mainB, "rgba(255,255,255,.11)", hair, [f(2), f(4)]);
        ctx.fillStyle = alpha(cA, 0.05); ctx.fillRect(x0, yv0, wS, Math.max(1, yv1 - yv0));
        for (let k = 0; k < g.n; k++) { const x = g.vol[k]; if (!(x > 0)) continue; const ya = Math.round(Y(g.lo + (k + 1) * st)), yb = Math.round(Y(g.lo + k * st)); if (yb < 0 || ya > mainB) continue;
          const h = Math.max(1, yb - ya - (yb - ya >= 3 * hair ? hair : 0)), w = Math.max(hair, Math.round((x / g.max) * wMax)); ctx.fillStyle = k === g.poc ? alpha(cP, 0.88) : alpha(cA, k >= g.va0 && k <= g.va1 ? 0.52 : 0.24); ctx.fillRect(x0, ya, w, h); }
        hline(yv0, x0, x1, alpha(cA, 0.8), hair, [f(2), f(3)]); hline(yv1, x0, x1, alpha(cA, 0.8), hair, [f(2), f(3)]); hline(yp, x0, x1, alpha(cP, 0.95), Math.max(hair, Math.round(1.5 * d)));
        if (!g.open && !g.naked && g.ext > g.b) hline(yp, x1, Math.min(plotR, Math.round(X(g.ext))), alpha(cP, 0.42), hair, [f(3), f(3)]);      // the POC runs on until the bar that trades it again
        late.push(() => { ctx.textBaseline = "middle";
          if (wS >= f(96)) { ctx.font = font(9.5, 600); ctx.textAlign = "right"; const tx = x1 - f(5), lab = (t, y, c) => { const tw = ctx.measureText(t).width; ctx.fillStyle = alpha(bgc, 0.8); ctx.fillRect(tx - tw - f(3), y - f(6), tw + f(6), f(12)); ctx.fillStyle = c; ctx.fillText(t, tx, y + hair / 2); };
            lab("VAH", yv0 - f(7), "#9CC3F5"); if (Math.abs(yp - yv0) > f(26) && Math.abs(yp - yv1) > f(14)) lab("POC", yp - f(8), cP); if (yv1 - yv0 > f(30)) lab("VAL", yv1 + f(8), "#9CC3F5"); }
          if (wS >= f(72)) { ctx.font = font(10, 600); ctx.textAlign = "left"; const t = wS >= f(150) ? `${g.name} · ${tiny(g.tot)}` : g.name, tw = ctx.measureText(t).width; if (tw < wS - f(12)) { ctx.fillStyle = alpha(bgc, 0.8); ctx.fillRect(x0 + f(3), f(4), tw + f(8), f(15)); ctx.fillStyle = T.tx2; ctx.fillText(t, x0 + f(7), f(12)); } } }); } }
    if (S.tpo && this.on(S.tpo)) { const TP = S.tpo, st = TP.step, cI = "#6CB8F5", cS = "#C084FC", rh = Math.abs(Y(0) - Y(st)); ctx.textBaseline = "middle";      // Market Profile: a letter for every half hour a price traded. First-hour letters blue, the busiest price amber, single prints purple
      for (const g of TP.days) { if (g.b < i0 - 1 || g.a > i1 + 1) continue; const x0 = Math.round(X(g.a) - sp / 2) + f(4), wS = Math.round(X(g.b) + sp / 2) - x0 - f(6); if (wS < f(14)) continue; const mx = Math.max(...g.cnt, 1), cw = Math.min(wS / mx, f(13)), txt = rh >= f(8) && cw >= f(6.5), fs = clamp(Math.min(rh / d - 1, (cw / d) * 1.35), 7, 12.5);
        if (g.a > 0) vline(x0 - f(4), 0, mainB, "rgba(255,255,255,.11)", hair, [f(2), f(4)]);
        const yv0 = Math.round(Y(g.lo + (g.va1 + 1) * st)), yv1 = Math.round(Y(g.lo + g.va0 * st)); ctx.fillStyle = alpha(cI, 0.05); ctx.fillRect(x0 - f(2), yv0, wS + f(4), Math.max(1, yv1 - yv0)); vline(x0 - f(3), yv0, yv1, alpha(cI, 0.8), Math.max(hair, Math.round(1.5 * d)));
        ctx.textAlign = "center";
        for (let k = 0; k < g.n; k++) { const s = g.row[k]; if (!s) continue; const ya = Math.round(Y(g.lo + (k + 1) * st)), yb = Math.round(Y(g.lo + k * st)); if (yb < 0 || ya > mainB) continue; const yy = (ya + yb) / 2, isP = k === g.poc, one = g.singles.includes(k);
          if (isP) { ctx.fillStyle = alpha(T.amber, 0.16); ctx.fillRect(x0 - f(2), ya, Math.round(cw * s.length) + f(4), Math.max(1, yb - ya)); }
          for (let c = 0; c < s.length; c++) { const col = isP ? T.amber : one ? cS : s.charCodeAt(c) - 65 < TP.ib ? cI : T.tx2, cx = x0 + cw * (c + 0.5);
            if (txt) { ctx.font = font(fs, isP ? 700 : 500); ctx.fillStyle = col; ctx.fillText(s[c], Math.round(cx), yy + hair / 2); } else { ctx.fillStyle = alpha(col, isP ? 0.95 : 0.7); ctx.fillRect(Math.round(x0 + cw * c), ya + (yb - ya >= 3 * hair ? hair : 0), Math.max(1, Math.round(cw) - hair), Math.max(1, yb - ya - (yb - ya >= 3 * hair ? hair : 0))); } }
          if (k === g.close) { ctx.fillStyle = T.tx; const xe = Math.round(x0 + cw * s.length) + f(3); ctx.beginPath(); ctx.moveTo(xe + f(5), yy - f(3.5)); ctx.lineTo(xe, yy); ctx.lineTo(xe + f(5), yy + f(3.5)); ctx.closePath(); ctx.fill(); }      // ◂ the close
          if (k === g.open) { ctx.fillStyle = alpha(T.tx, 0.6); ctx.fillRect(x0 - f(2), Math.round(yy) - hair, f(1.5) + hair, 2 * hair + 1); } }
        late.push(() => { if (wS >= f(60)) { ctx.font = font(10, 600); ctx.textAlign = "left"; ctx.textBaseline = "middle"; const tw = ctx.measureText(g.name).width; if (tw < wS) { ctx.fillStyle = alpha(bgc, 0.8); ctx.fillRect(x0 - f(1), f(4), tw + f(8), f(15)); ctx.fillStyle = T.tx2; ctx.fillText(g.name, x0 + f(3), f(12)); } } }); } }
    if (volOn) { let m = 0; for (let i = i0; i <= i1; i++) if (fin(S.vol[i])) m = Math.max(m, S.vol[i]); m = m || 1;
      for (let i = i0; i <= i1; i++) { const x = S.vol[i]; if (!fin(x) || x <= 0) continue; const cx = Math.round(X(i)), h = Math.max(hair, Math.round((x / m) * volH)), up = !C || C.c[i] >= C.o[i]; ctx.fillStyle = alpha(up ? T.up : T.dn, 0.34); ctx.fillRect(cx - Math.floor(bw / 2), mainB - h, bw, h); } }
    const a0 = Math.max(0, i0 - 1), a1 = Math.min(S.N - 1, i1 + 1);
    const trace = (L, Yf) => { ctx.beginPath(); let pen = false, x0 = null, x1 = null, sy = 0; const skip = (x) => !fin(x) || (S.log && x <= 0 && Yf === Y);
      if (sp >= 0.75) { for (let i = a0; i <= a1; i++) { const x = L.v[i]; if (skip(x)) { pen = false; continue; } if (L.brk && L.brk[i]) pen = false; const px = X(i), py = Yf(x); if (pen) { if (L.step) ctx.lineTo(px, sy); ctx.lineTo(px, py); } else ctx.moveTo(px, py); sy = py; pen = true; if (x0 == null) x0 = px; x1 = px; } }
      else { let cx = null, fy, mn, mx, ly; const flush = () => { if (cx == null) return; if (pen) ctx.lineTo(cx, fy); else ctx.moveTo(cx, fy); ctx.lineTo(cx, mn); ctx.lineTo(cx, mx); ctx.lineTo(cx, ly); pen = true; if (x0 == null) x0 = cx; x1 = cx; cx = null; };      // many points per pixel: keep each column's first, low, high and last
        for (let i = a0; i <= a1; i++) { const x = L.v[i]; if (skip(x)) { flush(); pen = false; continue; } const px = Math.round(X(i)), py = Yf(x); if (px !== cx) { flush(); cx = px; fy = mn = mx = ly = py; } else { if (py < mn) mn = py; if (py > mx) mx = py; ly = py; } } flush(); }
      return [x0, x1]; };
    const stroke = (L, Yf) => { ctx.strokeStyle = alpha(L.c, L.a ?? 1); ctx.lineWidth = Math.max(hair, Math.round(L.w * d * 2) / 2); ctx.setLineDash(L.dash ? [f(5), f(4)] : []); ctx.stroke(); ctx.setLineDash([]); };
    for (const L of lines) if (L.fill) { const [x0, x1] = trace(L, Y); if (x0 == null) continue; ctx.lineTo(x1, mainB); ctx.lineTo(x0, mainB); ctx.closePath(); const g = ctx.createLinearGradient(0, top, 0, mainB); g.addColorStop(0, alpha(L.c, 0.24)); g.addColorStop(1, alpha(L.c, 0.01)); ctx.fillStyle = g; ctx.fill(); }
    if (S.bars) { const z = Math.round(Y(0)); for (let i = i0; i <= i1; i++) { const x = S.bars.v[i]; if (!fin(x)) continue; const cx = Math.round(X(i)), y = Math.round(Y(x)); ctx.fillStyle = colr(S.bars.color ? S.bars.color(x) : S.bars.c); ctx.fillRect(cx - Math.floor(bw / 2), Math.min(y, z), bw, Math.max(hair, Math.abs(y - z))); } hline(z, plotL, plotR, "rgba(255,255,255,.16)"); }
    if (fp && (fpText || fpHist)) { ctx.textBaseline = "middle"; const fpB = mainB - fpFoot;      // the footprint: inside each bar, selling (left) × buying (right) at every price; the busiest price boxed, the bar's value area bracketed, imbalances bright
      for (let i = i0; i <= i1; i++) { const b = fp.bars[i]; if (!b) continue; let mx = 0; for (let k = 0; k < b.n; k++) mx = Math.max(mx, b.b[k], b.s[k]); if (!mx) continue;
        const est = fp.est !== false && !b.rec, left = Math.round(X(i) - sp / 2), xL = left + (fpText ? f(16) : cw + f(4)), xR = Math.round(X(i) + sp / 2) - (fpText ? f(4) : hair), mid = Math.round((xL + xR) / 2), half = Math.max(1, mid - xL - hair), yT = Math.round(Y(b.lo + b.n * fp.step)), yB = Math.round(Y(b.lo));
        if (fpText) { ctx.fillStyle = "rgba(255,255,255,.022)"; ctx.fillRect(xL, yT, xR - xL, yB - yT); }
        for (let k = 0; k < b.n; k++) { const tot = b.b[k] + b.s[k]; if (!(tot > 0)) continue; const ya = Math.round(Y(b.lo + (k + 1) * fp.step)), yb = Math.round(Y(b.lo + k * fp.step)), rh = yb - ya; if (yb < 0 || ya > fpB) continue;
          const isB = b.ib.includes(k), isS = b.is.includes(k), h = Math.max(1, rh - (rh >= 3 * hair ? hair : 0)), ws = Math.round((b.s[k] / mx) * half), wb = Math.round((b.b[k] / mx) * half), y1 = ya + (rh >= 3 * hair ? hair : 0);
          ctx.fillStyle = alpha(T.dn, isS ? 0.7 : fpText ? 0.27 : 0.5); ctx.fillRect(mid - ws, y1, ws, h); ctx.fillStyle = alpha(T.up, isB ? 0.7 : fpText ? 0.27 : 0.5); ctx.fillRect(mid + hair, y1, wb, h);
          if (k === b.poc && (fpText || rh >= f(4))) { ctx.strokeStyle = alpha(T.tx, fpText ? 0.85 : 0.6); ctx.lineWidth = hair; ctx.strokeRect(xL + hair / 2, y1 + hair / 2, xR - xL - hair, Math.max(1, h - hair)); }
          if (fpText && rh >= f(11)) { let fs = clamp(rh / d - 3.5, 9, 11.5); const yy = y1 + h / 2 + hair / 2, ts = tiny(b.s[k]), tb = tiny(b.b[k]); ctx.font = font(fs, 700); const need = Math.max(ctx.measureText(ts).width, ctx.measureText(tb).width) + f(7); if (need > half) fs = Math.max(7, (fs * half) / need);
            ctx.textAlign = "right"; ctx.font = font(fs, isS ? 700 : 500); ctx.fillStyle = isS ? (est ? "rgba(255,179,184,.72)" : "#FFB3B8") : alpha(T.tx, est ? 0.6 : 0.86); ctx.fillText(ts, mid - f(5), yy); ctx.textAlign = "left"; ctx.font = font(fs, isB ? 700 : 500); ctx.fillStyle = isB ? (est ? "rgba(166,245,211,.72)" : "#A6F5D3") : alpha(T.tx, est ? 0.6 : 0.86); ctx.fillText(tb, mid + f(5) + hair, yy); } }
        if (fpText && fp.est !== false && yT - f(14) > 0 && yT < fpB) { ctx.font = font(9.5, 600); ctx.textAlign = "center"; ctx.fillStyle = est ? alpha(T.tx, 0.42) : "#6CB8F5"; ctx.fillText(est ? "est" : "rec", mid, yT - f(7)); }      // stage 60: where each bar's numbers come from
        vline(mid, Math.max(0, yT), Math.min(fpB, yB), "rgba(255,255,255,.16)");
        if (fpText) { if (b.va0 != null) vline(xL - f(4), Math.round(Y(b.lo + (b.va1 + 1) * fp.step)), Math.round(Y(b.lo + b.va0 * fp.step)), alpha("#6CB8F5", 0.85), Math.max(hair, Math.round(1.5 * d)));
          for (const [a, z] of b.runB || []) { ctx.fillStyle = T.up; ctx.fillRect(xR - f(2), Math.round(Y(b.lo + (z + 1) * fp.step)), f(2), Math.round(Y(b.lo + a * fp.step)) - Math.round(Y(b.lo + (z + 1) * fp.step))); }
          for (const [a, z] of b.runS || []) { ctx.fillStyle = T.dn; ctx.fillRect(xL, Math.round(Y(b.lo + (z + 1) * fp.step)), f(2), Math.round(Y(b.lo + a * fp.step)) - Math.round(Y(b.lo + (z + 1) * fp.step))); } } } }
    if (C && S.style === "line") { ctx.beginPath(); let pen = false; for (let i = a0; i <= a1; i++) { if (!fin(C.c[i])) { pen = false; continue; } if (pen) ctx.lineTo(X(i), Y(C.c[i])); else ctx.moveTo(X(i), Y(C.c[i])); pen = true; } ctx.strokeStyle = alpha(T.tx, 0.92); ctx.lineWidth = Math.max(hair, Math.round(1.5 * d)); ctx.stroke(); }
    else if (C && S.style !== "none") {
      if (sp >= 2 && heatOn && !S.log) { ctx.fillStyle = "rgba(4,7,12,.8)"; for (let i = i0; i <= i1; i++) { if (!fin(C.c[i])) continue; const cx = cX(i), yh = Math.round(Y(C.h[i])), yl = Math.round(Y(C.l[i])), yo = Math.round(Y(C.o[i])), yc = Math.round(Y(C.c[i])), yt = Math.min(yo, yc);
          ctx.fillRect(cx - Math.floor(wk / 2) - hair, yh - hair, wk + 2 * hair, Math.max(hair, yl - yh) + 2 * hair); if (cw > wk) ctx.fillRect(cx - Math.floor(cw / 2) - hair, yt - hair, cw + 2 * hair, Math.max(hair, Math.abs(yc - yo)) + 2 * hair); } }
      if (sp >= 1) for (const up of [true, false]) { ctx.fillStyle = up ? T.up : T.dn; for (let i = i0; i <= i1; i++) { if (!fin(C.c[i]) || C.c[i] >= C.o[i] !== up) continue; const cx = cX(i), yh = Math.round(Y(C.h[i])), yl = Math.round(Y(C.l[i])), yo = Math.round(Y(C.o[i])), yc = Math.round(Y(C.c[i])), yt = Math.min(yo, yc);
          ctx.fillRect(cx - Math.floor(wk / 2), yh, wk, Math.max(hair, yl - yh)); if (cw > wk) ctx.fillRect(cx - Math.floor(cw / 2), yt, cw, Math.max(hair, Math.abs(yc - yo))); } }
      else { let cx = null, o, h, l, c; const flush = () => { if (cx == null) return; ctx.fillStyle = c >= o ? T.up : T.dn; const yh = Math.round(Y(h)), yl = Math.round(Y(l)); ctx.fillRect(cx, yh, 1, Math.max(1, yl - yh)); };      // zoomed far out: one column per pixel
        for (let i = i0; i <= i1; i++) { if (!fin(C.c[i])) continue; const px = Math.round(X(i)); if (px !== cx) { flush(); cx = px; o = C.o[i]; h = C.h[i]; l = C.l[i]; } else { h = Math.max(h, C.h[i]); l = Math.min(l, C.l[i]); } c = C.c[i]; } flush(); }
    }
    for (const L of lines) { trace(L, Y); stroke(fpText ? { ...L, a: (L.a ?? 1) * 0.55, w: Math.min(L.w, 1.3) } : L, Y); }
    for (const fn of late) fn();
    // levels: a line across the pane, its price on the scale and its name at the end of the line (the right margin on a candle chart, the left on a line chart).
    // Names at one price share one label; a name with no room is left out, and the reading row still says it when the pointer is on the line.
    for (const L of levels) { const y = Math.round(Y(L.p)); if (y < 0 || y > mainB - fpFoot) continue; LV.push({ L, y }); const xa = L.x0 != null ? Math.max(plotL, Math.round(X(L.x0))) : plotL; if (xa < plotR) hline(y, xa, plotR, alpha(L.c, L.a ?? 0.9), L.w ? Math.max(hair, Math.round(L.w * d)) : hair, L.dot ? [hair, f(3)] : L.dash ? [f(5), f(4)] : null); }
    if (lastP != null) { const y = Math.round(Y(lastP)), c = lastP >= (S.N > 1 ? C.c[S.N - 2] : C.o[S.N - 1]) ? T.up : T.dn; hline(y, plotL, plotR, alpha(c, 0.85), hair, [hair, hair * 2]); }
    const names = () => { ctx.font = font(10.5, 600); ctx.textBaseline = "middle"; const lh = f(15), right = !!C, maxW = right && this.gut ? Math.max(f(60), this.gut - f(12)) : Math.max(f(64), Math.round(plotW * (sm ? 0.44 : 0.3))), yLo = Math.ceil(lh / 2) + hair, yHi = mainB - fpFoot - Math.ceil(lh / 2) - hair; let groups = [];
      for (const o of LV.filter((o) => o.L.n).sort((a, b) => (b.L.pri || 0) - (a.L.pri || 0))) { const g = groups.find((q) => Math.abs(q.y - o.y) <= f(2)); if (g) { if (!g.names.includes(o.L.n)) g.names.push(o.L.n); } else groups.push({ y: o.y, c: o.L.c, names: [o.L.n], pri: o.L.pri || 0 }); }
      groups.sort((a, b) => a.y - b.y); let pos = [];
      for (let guard = 0; guard < 40 && groups.length; guard++) { pos = groups.map((g) => clamp(g.y, yLo, yHi));
        for (let it = 0; it < 10; it++) { for (let k = 1; k < pos.length; k++) { const gap = pos[k] - pos[k - 1]; if (gap < lh) { const m = (lh - gap) / 2; pos[k - 1] -= m; pos[k] += m; } } for (let k = 0; k < pos.length; k++) pos[k] = clamp(pos[k], yLo, yHi); }
        let bad = -1; for (let k = 0; k < pos.length; k++) if (Math.abs(pos[k] - groups[k].y) > lh * 0.8 || (k && pos[k] - pos[k - 1] < lh - 1)) { const j = k && pos[k] - pos[k - 1] < lh - 1 && groups[k - 1].pri < groups[k].pri ? k - 1 : k; if (bad < 0 || groups[j].pri < groups[bad].pri) bad = j; }
        if (bad < 0) break; groups.splice(bad, 1); }
      groups.forEach((g, k) => { let txt = g.names.join(" · "); if (ctx.measureText(txt).width > maxW && g.names.length > 1) txt = g.names[0] + " +" + (g.names.length - 1); const tw = Math.ceil(ctx.measureText(txt).width), yy = Math.round(pos[k]), x1 = right ? plotR - f(7) : plotL + f(8) + tw;
        ctx.fillStyle = alpha(bgc, 0.9); ctx.fillRect(x1 - tw - f(5), yy - Math.floor(lh / 2), tw + f(10), lh - hair); ctx.fillStyle = g.c; ctx.textAlign = "right"; ctx.fillText(txt, x1, yy + hair / 2); }); };
    // marks: trades, big-volume bars, anchors
    { const stack = new Map(), boxes = [], s = clamp(sp * 0.9, f(5), f(8)); ctx.font = font(10, 600);
      for (const m of marks) { if (m.i < i0 || m.i > i1) continue; const cx = Math.round(X(m.i)), below = m.pos !== "above", key = m.i + (below ? "b" : "a"), k = stack.get(key) || 0; stack.set(key, k + 1);
        let y = m.pos === "at" ? Y(m.p) : below ? Y(C ? C.l[m.i] : m.p) + f(5) + k * (s + f(13)) : Y(C ? C.h[m.i] : m.p) - f(5) - k * (s + f(13)); y = Math.round(y);
        if (m.shape === "bubble") { const r = clamp(f(m.r || 6), f(2), f(26)), y0 = Math.round(Y(m.p)), A0 = -Math.PI / 2;      // traded volume as a dot: size is quantity, colour is the side
          if (m.buy != null && r >= f(3)) { const bs = clamp(m.buy, 0, 1), A1 = A0 + Math.PI * 2 * bs; ctx.globalAlpha = 0.88; if (bs > 0.004) { ctx.beginPath(); ctx.moveTo(cx, y0); ctx.arc(cx, y0, r, A0, A1); ctx.closePath(); ctx.fillStyle = T.up; ctx.fill(); } if (bs < 0.996) { ctx.beginPath(); ctx.moveTo(cx, y0); ctx.arc(cx, y0, r, A1, A0 + Math.PI * 2); ctx.closePath(); ctx.fillStyle = T.dn; ctx.fill(); } ctx.globalAlpha = 1;
            const g = ctx.createRadialGradient(cx - r * 0.35, y0 - r * 0.4, r * 0.05, cx, y0, r); g.addColorStop(0, "rgba(255,255,255,.36)"); g.addColorStop(0.55, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(0,0,0,.24)"); ctx.beginPath(); ctx.arc(cx, y0, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = "rgba(4,7,12,.72)"; ctx.lineWidth = hair; ctx.stroke(); }
          else { const g = ctx.createRadialGradient(cx - r * 0.3, y0 - r * 0.3, r * 0.1, cx, y0, r); g.addColorStop(0, alpha(m.c, 0.95)); g.addColorStop(1, alpha(m.c, 0.4)); ctx.beginPath(); ctx.arc(cx, y0, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = alpha(m.c, 0.95); ctx.lineWidth = hair; ctx.stroke(); }
          continue; }
        if (m.shape === "ring" || m.shape === "dot") { const r = m.shape === "dot" ? f(3.5) : clamp(f(m.r || 5), f(3.5), f(8)), yy = m.pos === "at" ? y : below ? y + r : y - r; ctx.beginPath(); ctx.arc(cx + (hair % 2 ? 0.5 : 0), yy, r, 0, Math.PI * 2);
          if (m.shape === "dot") { ctx.fillStyle = m.c; ctx.fill(); ctx.strokeStyle = bgc; ctx.lineWidth = hair * 1.5; ctx.stroke(); } else { ctx.fillStyle = alpha(m.c, 0.16); ctx.fill(); ctx.strokeStyle = m.c; ctx.lineWidth = Math.max(hair, 1.5 * d); ctx.stroke(); } continue; }
        const up = m.shape === "up"; ctx.beginPath(); if (up) { ctx.moveTo(cx, y); ctx.lineTo(cx + s * 0.8, y + s); ctx.lineTo(cx - s * 0.8, y + s); } else { ctx.moveTo(cx, y); ctx.lineTo(cx + s * 0.8, y - s); ctx.lineTo(cx - s * 0.8, y - s); } ctx.closePath();
        ctx.fillStyle = m.c; ctx.fill(); ctx.strokeStyle = bgc; ctx.lineWidth = hair; ctx.stroke();
        if (m.text) { const tw = ctx.measureText(m.text).width, ty = up ? y + s + f(8) : y - s - f(8), bx = [cx - tw / 2 - f(2), ty - f(7), cx + tw / 2 + f(2), ty + f(7)];
          if (boxes.every((b) => bx[2] < b[0] || bx[0] > b[2] || bx[3] < b[1] || bx[1] > b[3])) { boxes.push(bx); ctx.textAlign = "center"; ctx.lineWidth = f(3); ctx.strokeStyle = alpha(bgc, 0.92); ctx.strokeText(m.text, cx, ty); ctx.fillStyle = m.c; ctx.fillText(m.text, cx, ty); } } } }
    names();
    if (fp && fp.stat && (fpText || fpHist)) { const rowH = f(17), y0 = mainB - fpFoot + f(3); ctx.fillStyle = bgc; ctx.fillRect(plotL, mainB - fpFoot, plotW, fpFoot); hline(mainB - fpFoot, plotL, plotR, T.line); ctx.textAlign = "center";
      fp.stat.forEach((R, r) => { let mx = 0; for (let i = i0; i <= i1; i++) if (fin(R.v[i])) mx = Math.max(mx, Math.abs(R.v[i])); mx = mx || 1; const yy = y0 + r * rowH;
        for (let i = i0; i <= i1; i++) { const x = R.v[i]; if (!fin(x)) continue; const xa = Math.round(X(i) - sp / 2) + hair, xb = Math.round(X(i) + sp / 2) - hair, w8 = Math.min(1, Math.abs(x) / mx);
          ctx.fillStyle = R.kind === "vol" ? alpha("#6C8FD6", 0.08 + 0.42 * w8) : alpha(x >= 0 ? T.up : T.dn, 0.1 + 0.5 * w8); ctx.fillRect(xa, yy, Math.max(1, xb - xa), rowH - 2 * hair);
          if (sp >= f(36)) { ctx.font = font(sp >= f(54) ? 10.5 : 9.5, 600); ctx.fillStyle = R.kind === "vol" ? T.tx : x >= 0 ? "#B9F3DA" : "#FFC2C6"; ctx.fillText(R.kind === "pct" ? (x >= 0 ? "+" : "−") + Math.abs(Math.round(x)) + "%" : (R.kind !== "vol" && x > 0 ? "+" : "") + tiny(x), Math.round((xa + xb) / 2), yy + rowH / 2); } } }); }
    if (heatOn && S.heat.name) { ctx.font = font(10, 500); const nm = S.heat.name, tw = ctx.measureText(nm).width, bw2 = f(58), x = plotL + f(10), y = f(13), wAll = tw + bw2 + f(62);      // the heat scale, as on a liquidity map's toolbar
      rr(x - f(6), y - f(9), wAll + f(12), f(18), f(5)); ctx.fillStyle = alpha(bgc, 0.82); ctx.fill(); ctx.textAlign = "left"; ctx.fillStyle = T.tx2; ctx.fillText(nm, x, y + hair / 2);
      const gx = x + tw + f(34), g = ctx.createLinearGradient(gx, 0, gx + bw2, 0); for (const s of HSTOPS) g.addColorStop(s[0], `rgb(${s[1]},${s[2]},${s[3]})`); ctx.fillStyle = T.tx3; ctx.fillText("less", x + tw + f(9), y + hair / 2); ctx.fillText("more", gx + bw2 + f(5), y + hair / 2); ctx.fillStyle = g; ctx.fillRect(gx, y - f(2.5), bw2, f(5)); }
    ctx.restore();

    // ── volume profile strip: volume traded at each price, split into estimated buying and selling ──
    if (prof) { const x0 = plotR, mx = Math.max(...prof.vol) || 1, wMax = profW - f(8); ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, profW, mainB); ctx.clip(); ctx.fillStyle = "rgba(0,0,0,.14)"; ctx.fillRect(x0, 0, profW, mainB);
      for (let k = 0; k < prof.vol.length; k++) { const p0 = prof.lo + k * prof.step, ya = Math.round(Y(p0 + prof.step)), yb = Math.round(Y(p0)); if (yb < 0 || ya > mainB || !prof.vol[k]) continue;
        const h = Math.max(1, yb - ya - (yb - ya >= 3 * hair ? hair : 0)), w = Math.max(hair, Math.round((prof.vol[k] / mx) * wMax)), buy = clamp(0.5 + (prof.del ? prof.del[k] : 0) / (2 * prof.vol[k]), 0, 1), wb = Math.round(w * buy);
        const mid = p0 + prof.step / 2, inVA = prof.val == null || (mid >= prof.val && mid <= prof.vah), al = k === prof.pocK ? 1 : inVA ? 0.78 : 0.34;
        ctx.fillStyle = alpha(T.up, al); ctx.fillRect(x0 + hair, ya, wb, h); ctx.fillStyle = alpha(T.dn, al); ctx.fillRect(x0 + hair + wb, ya, w - wb, h); }
      ctx.restore(); vline(x0, 0, mainB, T.line);
      for (const o of LV) if (o.L.x0 == null) hline(o.y, plotR, scaleL, alpha(o.L.c, 0.5), hair, o.L.dash ? [f(5), f(4)] : null); }
    if (cob && cob.rows.length) { const x0 = plotR, wMax = profW - f(12), mx = Math.max(...cob.rows.filter((r) => !r.dim).map((r) => r.q), 1), rows = cob.rows.map((r) => ({ ...r, y: Math.round(Y(r.p)) })).filter((r) => r.y >= 0 && r.y <= mainB).sort((a, b) => a.y - b.y);      // the book now: one bar a price level, offers in red above bids in green; a size last seen outside the live levels is drawn faint
      ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, profW, mainB); ctx.clip(); ctx.fillStyle = "rgba(0,0,0,.2)"; ctx.fillRect(x0, 0, profW, mainB);
      let gapY = Infinity; for (let k = 1; k < rows.length; k++) if (rows[k].y > rows[k - 1].y) gapY = Math.min(gapY, rows[k].y - rows[k - 1].y); const rh = clamp(Math.floor((isFinite(gapY) ? gapY : f(12)) - hair), f(2), f(15));
      for (const r of rows) { const w = Math.max(hair, Math.round(Math.min(1, r.q / mx) * wMax)); ctx.fillStyle = alpha(r.side > 0 ? T.up : T.dn, r.dim ? 0.2 : 0.62); ctx.fillRect(x0 + hair, r.y - Math.floor(rh / 2), w, rh); }
      ctx.font = font(10, 600); ctx.textAlign = "right"; const used = [f(11)], need = f(11.5);      // the sizes as numbers: the largest first, and never one on top of another, so the big levels are always readable
      for (const r of rows.filter((r) => !r.dim).sort((a, b) => b.q - a.q)) { if (used.some((y) => Math.abs(y - r.y) < need)) continue; used.push(r.y); ctx.fillStyle = "#EEF2F8"; ctx.fillText(tiny(r.q), scaleL - f(5), r.y + hair / 2); }
      ctx.font = font(10, 500); ctx.textAlign = "left"; ctx.fillStyle = T.tx3; ctx.fillText(cob.n || "Book", x0 + f(7), f(11));
      ctx.restore(); vline(x0, 0, mainB, T.line); }

    // ── sub-panes ──
    for (const q of P) { const p = q.p; hline(q.t0, 0, W, T.line); ctx.save(); ctx.beginPath(); ctx.rect(plotL, q.t0 + hair, plotW, q.b0 - q.t0 - hair); ctx.clip();
      tt.forEach((t) => vline(t.x, q.t0, q.b0, "rgba(255,255,255,.035)")); hline(q.mid, plotL, plotR, "rgba(255,255,255,.14)");
      for (let i = i0; i <= i1; i++) { const x = p.bars[i]; if (!fin(x) || !x) continue; const cx = Math.round(X(i)), y = Math.round(q.yb(x)); ctx.fillStyle = alpha(x >= 0 ? T.up : T.dn, 0.8); ctx.fillRect(cx - Math.floor(bw / 2), Math.min(y, q.mid), bw, Math.max(hair, Math.abs(y - q.mid))); }
      if (p.line) { const L = { v: p.line.v, c: colr(p.line.c), w: p.line.w || 1.4 }; trace(L, q.yl); stroke(L, q.yl); }
      ctx.restore();
      if (p.n) { ctx.font = font(10.5, 500); ctx.textAlign = "left"; const tw = ctx.measureText(p.n).width; ctx.fillStyle = alpha(bgc, 0.86); ctx.fillRect(plotL + f(6), q.t0 + f(4), tw + f(8), f(15)); ctx.fillStyle = T.tx3; ctx.fillText(p.n, plotL + f(10), q.t0 + f(12)); } }

    // ── price scale ──
    vline(scaleL, 0, H - timeH, T.line); ctx.textAlign = "left";
    for (const L of lines) if (L.tag !== false) { const i = lastIdx(L.v, i1); if (i >= 0) tags.push({ y: Y(L.v[i]), t: S.fmt(L.v[i]), c: L.c, pri: 50 }); }
    for (const o of LV) if (o.L.tag !== false) tags.push({ y: o.y, t: S.fmt(o.L.p), c: o.L.c, pri: o.L.pri || 0, ghost: true });
    if (lastP != null) tags.push({ y: Y(lastP), t: S.fmt(lastP), c: lastP >= (S.N > 1 ? C.c[S.N - 2] : C.o[S.N - 1]) ? T.up : T.dn, pri: 100 });
    { const th = f(18), vis = [], floor = mainB - fpFoot;       // strongest first. A tag with no room moves at most one step; a level tag with no room, or at the price of a stronger tag, is left out (its line and name stay)
      for (const g of tags.filter((g) => g.y >= 0 && g.y <= floor).sort((a, b) => b.pri - a.pri)) { let y = clamp(Math.round(g.y), th / 2, floor - th / 2); const free = (yy) => vis.every((o) => Math.abs(o.y - yy) >= th);
        if (!free(y)) { if (g.ghost && vis.some((o) => Math.abs(o.y - y) <= f(3))) continue; const reach = g.ghost ? th * 0.7 : th * 5, cand = []; for (const o of vis) cand.push(o.y - th, o.y + th);
          const best = cand.filter((yy) => yy >= th / 2 && yy <= floor - th / 2 && Math.abs(yy - y) <= reach && free(yy)).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0]; if (best == null) continue; y = best; }
        g.y = y; vis.push(g); }
      ctx.font = font(11, 500); ctx.fillStyle = T.tx3;
      if (fp && (fpText || fpHist)) { ctx.font = font(10.5, 500); if (fp.stat) fp.stat.forEach((R, r) => ctx.fillText(R.n, scaleL + f(8), mainB - fpFoot + f(3) + r * f(17) + f(8))); ctx.font = font(11, 500); }      // the names of the footprint's statistic rows
      ticks.forEach((t, k) => { const y = Math.round(Y(t)); if (y > f(8) && y < floor - f(8) && vis.every((g) => Math.abs(g.y - y) > th / 2 + f(6))) ctx.fillText(tl[k], scaleL + f(8), y + hair / 2); });      // a tick label gives way to a tag
      for (const q of P) q.tk.forEach((t, k) => ctx.fillText(q.tl[k], scaleL + f(8), Math.round(q.yb(t)) + hair / 2));
      ctx.font = font(11, 600);
      for (const g of vis) { rr(scaleL + hair, g.y - th / 2 + hair, scaleW - hair - f(2), th - hair, [0, f(3), f(3), 0]);
        if (g.ghost) { ctx.fillStyle = bgc; ctx.fill(); ctx.strokeStyle = alpha(g.c, 0.6); ctx.lineWidth = hair; ctx.stroke(); ctx.fillStyle = g.c; } else { ctx.fillStyle = g.c; ctx.fill(); ctx.fillStyle = dark(g.c) ? "#0B0E14" : "#FFFFFF"; }
        ctx.fillText(g.t, scaleL + f(8), g.y + hair); } }

    // ── time axis ──
    hline(H - timeH, 0, W, T.line); ctx.textAlign = "center";
    for (const t of tt) { ctx.font = font(11, t.major ? 600 : 500); ctx.fillStyle = t.major ? T.tx2 : T.tx3; ctx.fillText(t.txt, Math.round(t.x), H - timeH / 2 + hair); }

    this.G = { W, H, d, f, hair, font, T, plotL, plotR, plotW, scaleL, scaleW, sp, X, Y, inv, mainB, timeH, i0, i1, P, lines, bw, prof, LV };
    const far = S.pan !== "zoom" && v.a + v.n < S.N - 0.5; if (this.jump.hidden === far) this.jump.hidden = !far; if (far) { this.jump.style.right = Math.round((scaleW + profW) / d + 10) + "px"; this.jump.style.bottom = Math.round((H - mainB) / d + 10) + "px"; }
  }

  over() {                                                   // the crosshair, on its own canvas so moving it never redraws the chart
    const o = this.octx, G = this.G, S = this.spec; if (!G) return; o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, G.W, G.H); const h = this.hover; if (!h) return;
    const { f, hair, T, font } = G, x = Math.round(G.X(h.i)) + (hair % 2 ? 0.5 : 0), yEnd = G.H - G.timeH; if (x < G.plotL || x > G.plotR) return;
    o.strokeStyle = "rgba(255,255,255,.38)"; o.lineWidth = hair; o.setLineDash([f(4), f(4)]); o.beginPath(); o.moveTo(x, 0); o.lineTo(x, yEnd); o.stroke();
    const lab = (txt, cx, cy, align) => { o.font = font(11, 600); const tw = o.measureText(txt).width, w = align === "scale" ? G.scaleW - hair - f(2) : tw + f(14), hh = f(19), bx = align === "scale" ? G.scaleL + hair : clamp(cx - w / 2, 0, G.scaleL - w), by = align === "scale" ? clamp(cy - hh / 2, 0, yEnd - hh) : G.H - G.timeH + hair + f(2);
      o.setLineDash([]); o.beginPath(); if (o.roundRect) o.roundRect(bx, by, w, hh, align === "scale" ? [0, f(3), f(3), 0] : f(3)); else o.rect(bx, by, w, hh); o.fillStyle = "#3D485C"; o.fill(); o.fillStyle = "#FFFFFF"; o.textBaseline = "middle"; o.textAlign = align === "scale" ? "left" : "center"; o.fillText(txt, align === "scale" ? G.scaleL + f(8) : bx + w / 2, by + hh / 2 + hair / 2); };
    if (h.y != null && h.y < yEnd) { const y = Math.round(h.y) + (hair % 2 ? 0.5 : 0); o.setLineDash([f(4), f(4)]); o.beginPath(); o.moveTo(G.plotL, y); o.lineTo(G.scaleL, y); o.stroke();
      const q = G.P.find((p) => h.y >= p.t0 && h.y < p.b0); lab(q ? q.fm(q.ib(h.y)) : S.fmt(G.inv(h.y)), 0, h.y, "scale"); }
    o.setLineDash([]);
    if (!S.candles) for (const L of G.lines) { if (L.a === 0) continue; const v = L.v[h.i]; if (!fin(v) || (S.log && v <= 0)) continue; const y = G.Y(v); if (y < 0 || y > G.mainB) continue; o.beginPath(); o.arc(x, y, f(3.5), 0, Math.PI * 2); o.fillStyle = L.c; o.fill(); o.strokeStyle = T.bg; o.lineWidth = hair * 1.5; o.stroke(); }
    if (S.mode !== "none") lab(fullText(S.T[h.i], S.mode), x, 0, "time");
  }

  under(i, hov) {                                            // in words, what is under the pointer: a level, a footprint cell, a heat cell, the profile row, the session
    const S = this.spec, G = this.G, out = [], fm = S.fmt; if (!G) return out; const rl = S.rolls.find((r) => r.i === i); if (rl && rl.tip && !this.hidden.has("roll")) out.push(rl.tip); const y = hov && hov.y != null && hov.y < G.mainB ? hov.y : null, p = y != null ? G.inv(y) : null;
    if (y != null && G.LV) { const near = G.LV.map((o) => [Math.abs(o.y - y), o.L]).filter((x) => x[0] <= G.f(5)).sort((a, b) => a[0] - b[0] || (b[1].pri || 0) - (a[1].pri || 0)).slice(0, 2); for (const [, x] of near) out.push(`${x.n || "Level"} ${fm(x.p)}${x.tip ? ": " + x.tip : ""}`); }
    if (p != null && S.fp && !this.hidden.has("fp")) { const b = S.fp.bars[i], st = S.fp.step, k = b ? Math.floor((p - b.lo) / st) : -1; if (b && k >= 0 && k < b.n && b.b[k] + b.s[k] > 0) out.push(`${fm(b.lo + k * st)} to ${fm(b.lo + (k + 1) * st)}: ${qtyShort(b.s[k])} sold × ${qtyShort(b.b[k])} bought${b.rec ? " (recorded)" : S.fp.est === false ? "" : " (estimated)"}${k === b.poc ? ", the bar's busiest price" : ""}`); }
    if (p != null && S.heat && S.heat.say && this.on(S.heat)) { const Hm = S.heat, k = Math.floor((p - Hm.lo) / Hm.step), val = k >= 0 && k < Hm.n && i >= 0 ? Hm.v[i * Hm.n + k] : 0; if (val) out.push(Hm.say(Math.abs(val), fm(Hm.lo + (k + 0.5) * Hm.step), val < 0)); }
    if (p != null && G.prof) { const pr = G.prof, k = Math.floor((p - pr.lo) / pr.step); if (k >= 0 && k < pr.vol.length && pr.vol[k] > 0) out.push(`${pr.name || "Profile"} at ${fm(pr.lo + (k + 0.5) * pr.step)}: ${qtyShort(pr.vol[k])}${S.unit}, ${Math.round(clamp(0.5 + (pr.del ? pr.del[k] : 0) / (2 * pr.vol[k]), 0, 1) * 100)}% estimated buying`); }
    if (S.tpo && this.on(S.tpo) && !out.length) { const g = S.tpo.days.find((q) => i >= q.a && i <= q.b); if (g) out.push(g.tip); }
    if (S.sprof && this.on(S.sprof) && !out.length) { const g = S.sprof.list.find((q) => i >= q.a && i <= q.b); if (g) out.push(`${g.name}: POC ${fm(g.pocP)}, value ${fm(g.valP)} to ${fm(g.vahP)}, ${qtyShort(g.tot)}${S.unit}, estimated delta ${qtyShort(g.delta)}${g.naked ? ", POC not traded since" : ""}`); }
    return out;
  }

  legend() {                                                 // the reading row above the chart: real text, so it is always sharp and wraps on a phone
    const S = this.spec, hov = this.hover, i = hov ? hov.i : S.N - 1, key = i + "|" + (hov && hov.y != null ? Math.round(hov.y / 3) : "") + "|" + [...this.hidden].join(",") + "|" + this.full + "|" + S.N + "|" + (this.zoomed() ? 1 : 0); if (key === this.lgKey) return; this.lgKey = key;
    const T = S.T[i], when = `<span class="hdc-d"><span class="w">${esc(fullText(T, S.mode))}</span><span class="n">${esc(shortText(T, S.mode))}</span></span>`; let h = "";
    const tools = S.tools || (S.big && !S.candles) ? `<span class="hdc-tools">${ib("zout", "Zoom out")}${ib("zin", "Zoom in")}${ib("fit", "Reset the view")}${ib("save", "Save as an image")}${ib(this.full ? "exit" : "full", this.full ? "Close full screen" : "Full screen")}</span>` : "";
    const chip = (id, n, c, val, off) => `<button type="button" class="hdc-k${off ? " off" : ""}" data-hdl="${esc(id)}" aria-pressed="${!off}" title="${off ? "Show" : "Hide"} ${esc(n)}"><i style="background:${esc(c)}"></i>${esc(n)}${val != null && !off ? ` <b>${esc(val)}</b>` : ""}</button>`;
    if (S.candles) { const C = S.candles, pc = i > 0 ? C.c[i - 1] : C.o[i], ch = C.c[i] - pc, cl = C.c[i] >= C.o[i] ? "up" : "dn", fm = S.fmt;
      h += `<div class="hdc-l1"><span class="hdc-h"><b class="hdc-t">${esc(S.title)}</b>${S.sub ? `<span class="hdc-s">${esc(S.sub)}</span>` : ""}</span><span class="hdc-q ${cl}"><span><i>O</i>${fm(C.o[i])}</span><span><i>H</i>${fm(C.h[i])}</span><span><i>L</i>${fm(C.l[i])}</span><span><i>C</i>${fm(C.c[i])}</span></span><span class="hdc-c ${ch >= 0 ? "up" : "dn"}">${ch >= 0 ? "+" : "−"}${fm(Math.abs(ch))} (${ch >= 0 ? "+" : "−"}${inr(Math.abs(pc ? (ch / pc) * 100 : 0), 2)}%)</span>${S.vol ? `<span class="hdc-v"><i>Vol</i>${qtyShort(S.vol[i] || 0)}</span>` : ""}${when}${tools}</div>`;
      if (S.chips.length) h += `<div class="hdc-l2">${S.chips.map((c) => chip(c.id, c.n, colr(c.c), c.v ? (typeof c.v === "function" ? c.v(i) : fin(c.v[i]) ? (c.fmt || S.fmt)(c.v[i]) : null) : null, this.hidden.has(c.id))).join("")}</div>`;
      const tips = S.marks.filter((m) => m.i === i && m.tip && this.on(m)).map((m) => m.tip), under = this.under(i, hov);
      if (S.marks.some((m) => m.tip) || S.profile || S.sprof || S.tpo || S.fp || S.heat || S.levels.some((x) => x.tip)) h += `<div class="hdc-l3">${esc([...tips, ...under].filter(Boolean).join(" · ")) || (S.hint ? esc(S.hint) : "&nbsp;")}</div>`;
    } else if (S.big) { const fm = S.fmt;
      h += `<div class="hdc-l1"><span class="hdc-h"><b class="hdc-t">${esc(S.title)}</b>${S.sub ? `<span class="hdc-s">${esc(S.sub)}</span>` : ""}</span><span class="hdc-q">${S.lines.filter((L) => L.n && L.a !== 0).map((L) => `<span><i>${esc(L.n)}</i>${fin(L.v[i]) ? fm(L.v[i]) : "—"}</span>`).join("")}</span>${when}${tools}</div>`;
      if (S.chips.length) h += `<div class="hdc-l2">${S.chips.map((c) => chip(c.id, c.n, colr(c.c), c.v ? (typeof c.v === "function" ? c.v(i) : fin(c.v[i]) ? (c.fmt || S.fmt)(c.v[i]) : null) : null, this.hidden.has(c.id))).join("")}</div>`;
      const tips = S.marks.filter((m) => m.i === i && m.tip && this.on(m)).map((m) => m.tip); h += `<div class="hdc-l3">${esc([...tips, ...this.under(i, hov)].join(" · ")) || (S.hint ? esc(S.hint) : "&nbsp;")}</div>`;
    } else {
      const ser = S.bars ? [{ id: "bars", n: S.bars.n || "", c: S.bars.color ? colr(S.bars.color(S.bars.v[i] || 0)) : S.bars.c, v: S.bars.v }] : S.lines;
      h += `<div class="hdc-l1 ln">${when}${S.extra ? S.extra(i) : ""}${ser.map((L) => (S.bars || S.lines.length < 2 ? `<span class="hdc-k st"><i style="background:${esc(L.c)}"></i>${esc(L.n || "")} <b>${fin(L.v[i]) ? esc(S.fmt(L.v[i])) : "—"}</b></span>` : chip(L.id, L.n || "", L.c, fin(L.v[i]) ? S.fmt(L.v[i]) : "—", this.hidden.has(L.id)))).join("")}${this.zoomed() ? `<button type="button" class="hdc-k rs" data-hdb="fit">Reset zoom</button>` : ""}</div>`;
    }
    this.lg.innerHTML = h;
  }

  // ── pointer, wheel, keys ──
  pos(e) { const r = this.ov.getBoundingClientRect(); return { x: ((e.clientX - r.left) * this.W) / (r.width || 1), y: ((e.clientY - r.top) * this.H) / (r.height || 1) }; }
  idxAt(x) { const G = this.G; return clamp(Math.floor((x - G.plotL) / G.sp + this.view.a), 0, this.spec.N - 1); }
  hoverAt(p) { const G = this.G; if (!G) return; if (p.x > G.scaleL) return this.setHover(null); const x = Math.min(p.x, G.plotR - 1); this.setHover({ i: clamp(this.idxAt(x), G.i0, G.i1), y: p.y < G.H - G.timeH ? p.y : null }); }
  setHover(h) { const a = this.hover; if (!h && !a) return; if (a && h && a.i === h.i && a.y === h.y) return; this.hover = h; this.over(); this.legend(); }
  canPan() { const S = this.spec; return S.pan !== "zoom" || this.zoomed(); }
  zoomed() { const S = this.spec; return !!this.view && this.view.n < S.N + S.off - 0.01 && !S.candles; }
  fix() { const S = this.spec, v = this.view, mn = Math.min(S.N, 6), mx = Math.max(mn, S.pan === "zoom" ? S.N + S.off : S.N + 2 * S.off + 4, S.fixed ? S.viewN + S.off : 0); v.n = clamp(v.n, mn, mx);
    if (S.pan === "zoom") v.a = clamp(v.a, 0, Math.max(0, S.N + S.off - v.n)); else v.a = clamp(v.a, Math.min(4, S.N) - v.n, S.N - Math.min(4, S.N)); }
  zoom(k, x) { const G = this.G, v = this.view; if (!G) return; this.touched = true; const fx = clamp((x - G.plotL) / G.plotW, 0, 1), idx = v.a + fx * v.n; v.n *= k; this.fix(); v.a = idx - fx * v.n; this.fix(); this.redraw(); }
  reset() { this.view = null; this.touched = false; this.sticky = false; this.hover = null; this.lgKey = ""; this.redraw(); }
  latest() { const S = this.spec; this.view.a = S.N + (this.off ?? S.off) - this.view.n; this.fix(); this.redraw(); }
  wheel(e) { const S = this.spec, G = this.G, ctrl = e.ctrlKey || e.metaKey; if (!G || !this.view) return;
    if (S.wheel === "ctrl" && !ctrl) return; if (!e.cancelable) { wheelOut = performance.now(); wheelXY = [e.clientX, e.clientY]; return; }      // the browser is already scrolling the page with this gesture: leave it alone
    if (!ctrl && performance.now() - wheelOut < 700 && Math.hypot(e.clientX - wheelXY[0], e.clientY - wheelXY[1]) < 6) { wheelOut = performance.now(); return; }
    e.preventDefault(); e.stopPropagation(); const p = this.pos(e), unit = e.deltaMode === 1 ? 32 : 1;
    if (!ctrl && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2) { if (this.canPan()) { this.touched = true; this.view.a += (e.deltaX * unit * this.d) / G.sp; this.fix(); this.redraw(); } return; }
    this.zoom(Math.exp(clamp(e.deltaY * unit, -160, 160) * (ctrl ? 0.012 : 0.0024)), Math.min(p.x, G.plotR)); }
  keys(e) { const v = this.view, G = this.G; if (!v || !G) return; const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { if (!this.canPan()) return; this.touched = true; v.a += (k === "ArrowLeft" ? -1 : 1) * Math.max(1, v.n * 0.1); this.fix(); this.redraw(); }
    else if (k === "+" || k === "=") this.zoom(0.8, G.plotR); else if (k === "-" || k === "_") this.zoom(1.25, G.plotR); else if (k === "0" || k === "Home") this.reset(); else if (k === "End") this.latest(); else if (k === "Escape" && this.full) this.setFull(false); else return;
    e.preventDefault(); }
  down(e) { if (e.pointerType === "mouse" && e.button !== 0) return; const p = this.pos(e), G = this.G; if (!G || !this.view) return; this.pts.set(e.pointerId, p);
    if (this.pts.size === 1) { this.drag = { id: e.pointerId, x: p.x, y: p.y, a: this.view.a, moved: false, touch: e.pointerType === "touch", scrub: false };
      window.addEventListener("pointermove", this.onMove); window.addEventListener("pointerup", this.onUp); window.addEventListener("pointercancel", this.onUp);
      if (this.drag.touch) { if (!this.canPan()) { this.drag.scrub = true; this.sticky = true; this.hoverAt(p); } else this.lp = setTimeout(() => { const D = this.drag; if (D && !D.moved && !this.pinch) { D.scrub = true; this.sticky = true; this.hoverAt(this.pts.get(D.id) || p); } }, 340); }
      else if (this.canPan()) this.ov.style.cursor = "grabbing"; }
    else if (this.pts.size === 2) { clearTimeout(this.lp); const [a, b] = [...this.pts.values()]; this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, a: this.view.a, n: this.view.n }; if (this.drag) { this.drag.moved = true; this.drag.scrub = false; } this.sticky = false; this.hover = null; } }
  move(e) { if (!this.pts.has(e.pointerId) || !this.view || !this.G) return; const p = this.pos(e), G = this.G, v = this.view; this.pts.set(e.pointerId, p);
    if (this.pinch && this.pts.size >= 2) { const [a, b] = [...this.pts.values()], dist = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, P = this.pinch, idx = P.a + ((P.mx - G.plotL) / G.plotW) * P.n; this.touched = true; v.n = (P.n * P.dist) / dist; this.fix(); v.a = idx - ((mx - G.plotL) / G.plotW) * v.n; this.fix(); return this.redraw(); }
    const D = this.drag; if (!D || e.pointerId !== D.id) return; if (D.scrub) return this.hoverAt(p);
    const dx = p.x - D.x; if (!D.moved && Math.abs(dx) < 4 * this.d && Math.abs(p.y - D.y) < 4 * this.d) return; D.moved = true; clearTimeout(this.lp);
    if (this.canPan()) { this.touched = true; v.a = D.a - dx / G.sp; this.fix(); if (D.touch) { this.sticky = false; this.hover = null; } else this.hover = { i: clamp(this.idxAt(Math.min(p.x, G.plotR - 1)), 0, this.spec.N - 1), y: p.y < G.H - G.timeH ? p.y : null }; this.redraw(); }
    else this.hoverAt(p); }
  up(e) { const had = this.pts.get(e.pointerId); this.pts.delete(e.pointerId); if (this.pts.size < 2) this.pinch = null; const D = this.drag;
    if (D && e.pointerId === D.id) { clearTimeout(this.lp);
      if (D.touch && e.type === "pointerup" && !D.scrub && !D.moved && had && this.G) { const i = this.idxAt(Math.min(had.x, this.G.plotR - 1)); if (this.sticky && this.hover && this.hover.i === i) { this.sticky = false; this.setHover(null); } else { this.sticky = true; this.hoverAt(had); } }      // a tap pins the reading; a second tap on the same bar clears it
      if (!D.moved && !D.scrub && e.type === "pointerup" && had && this.G && this.view) this.root.dispatchEvent(new CustomEvent("hdpick", { bubbles: true, detail: { key: this.key, i: this.idxAt(Math.min(had.x, this.G.plotR - 1)) } }));      // a plain click or tap on a bar: a page may use it (pick an anchor, pick a range)
      this.drag = null; this.ov.style.cursor = "";
      const rest = [...this.pts.entries()][0]; if (rest) this.drag = { id: rest[0], x: rest[1].x, y: rest[1].y, a: this.view.a, moved: true, touch: true, scrub: false }; }
    if (!this.pts.size) { window.removeEventListener("pointermove", this.onMove); window.removeEventListener("pointerup", this.onUp); window.removeEventListener("pointercancel", this.onUp); } }
  tool(e) { const b = e.target.closest("[data-hdb]"), k = e.target.closest("[data-hdl]"), G = this.G; if (!b && !k) return; e.preventDefault(); e.stopPropagation();
    if (k) { const id = k.dataset.hdl; if (this.hidden.has(id)) this.hidden.delete(id); else this.hidden.add(id); if (this.spec.kind) try { localStorage.setItem("arka_hd_" + this.spec.kind, JSON.stringify([...this.hidden])); } catch { /* private mode */ } this.scaleW = 0; return this.redraw(); }
    const a = b.dataset.hdb; if (a === "zin") this.zoom(0.72, G.plotR - G.sp * ((this.off ?? this.spec.off) + 0.5)); else if (a === "zout") this.zoom(1.4, G.plotR - G.sp * ((this.off ?? this.spec.off) + 0.5)); else if (a === "fit") this.reset(); else if (a === "full" || a === "exit") this.setFull(!this.full); else if (a === "save") this.save(); }
  setFull(on) { this.full = on; this.root.classList.toggle("hdc-full", on); document.documentElement.classList.toggle("hdc-lock", on);
    if (on) { document.body.appendChild(this.root); this.box.style.height = ""; } else if (this.slot && this.slot.isConnected) { this.slot.appendChild(this.root); this.box.style.height = height(this.spec) + "px"; } else this.root.remove();
    this.lgKey = ""; this.view = null; this.touched = false; this.size(); this.paint(); if (on) this.ov.focus({ preventScroll: true }); }
  save() { const S = this.spec, d = this.d, T = theme(), head = Math.round(38 * d), c = document.createElement("canvas"); c.width = this.W; c.height = this.H + head; const x = c.getContext("2d");
    x.fillStyle = S.dark ? "#070A0F" : T.bg; x.fillRect(0, 0, c.width, c.height); x.drawImage(this.cv, 0, head); x.textBaseline = "middle"; x.font = `600 ${Math.round(14 * d)}px Inter, system-ui, sans-serif`; x.fillStyle = T.tx; x.fillText(S.title, Math.round(14 * d), head / 2);
    const tw = x.measureText(S.title).width; x.font = `500 ${Math.round(12 * d)}px Inter, system-ui, sans-serif`; x.fillStyle = T.tx3; x.fillText(`${S.sub}  ·  ${fullText(S.T[S.N - 1], S.mode)}`, Math.round(14 * d) + tw + Math.round(10 * d), head / 2); x.textAlign = "right"; x.fillText("Arka Trades", c.width - Math.round(14 * d), head / 2);
    c.toBlob((b) => { if (!b) return; this.lastSave = b.size; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `arka-${(S.title || "chart").replace(/[^A-Za-z0-9&_-]+/g, "-")}-${(S.sub || "").replace(/[^A-Za-z0-9]+/g, "")}-${(S.T[S.N - 1].day || "").replace(/-/g, "")}.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, "image/png"); }
}
const lastFin = (v) => { for (let i = v.length - 1; i >= 0; i--) if (fin(v[i])) return v[i]; return null; };
const lastIdx = (v, from) => { for (let i = Math.min(from, v.length - 1); i >= 0; i--) if (fin(v[i])) return i; return -1; };

// ── putting charts into their slots ──
// Stage 67: pages are updated in place, so a chart's slot usually stays where it is; its new data is handed over right after the repaint.
// (When a page is drawn fresh the old slot is gone by then, and scan() below mounts the chart in the new one, as before.)
const RESPEC = new Map(); let respecQ = false;
function respec() {
  respecQ = false; const todo = [...RESPEC]; RESPEC.clear();
  for (const [key, spec] of todo) { const c = REG.get(key); if (!c || !c.slot || !c.slot.isConnected || c.slot.dataset.hd !== key || c.rawSpec === spec) continue;
    try { c.mount(c.slot, spec); } catch (e) { console.error("chart", key, e); } }
}
function scan() {
  const now = Date.now();
  const fresh = new Map(); document.querySelectorAll(".hdc-slot:not([data-on])").forEach((slot) => { slot.dataset.on = "1"; const k = slot.dataset.hd, have = fresh.get(k); if (!have || (!have.getClientRects().length && slot.getClientRects().length)) fresh.set(k, slot); });      // a page may print one chart twice (a phone copy and a desktop copy): the one on screen gets it
  for (const [key, slot] of fresh) { const spec = SPECS.get(key); if (!spec) continue; let c = REG.get(key); if (!c) { c = new Chart(key); REG.set(key, c); } try { c.mount(slot, spec); } catch (e) { console.error("chart", key, e); slot.innerHTML = '<div class="note">This chart could not be drawn.</div>'; } }
  for (const [k, c] of REG) { if (c.full && !(c.slot && c.slot.isConnected)) c.setFull(false); if (!c.root.isConnected && now - c.used > 45000) { if (RO) RO.unobserve(c.box); REG.delete(k); SPECS.delete(k); } else if (c.root.isConnected) c.used = now; }
}
if (typeof document !== "undefined") {
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("wheel", (e) => { if (!(e.target.closest && e.target.closest(".hdc-ov"))) { wheelOut = performance.now(); wheelXY = [e.clientX, e.clientY]; } }, { passive: true, capture: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") for (const c of REG.values()) if (c.full) { c.setFull(false); e.stopPropagation(); } }, true);
  const again = () => { TH = null; for (const c of REG.values()) if (c.root.isConnected) { c.scaleW = 0; c.lgKey = ""; c.paint(); } };
  if (document.fonts) { document.fonts.ready.then(again); document.fonts.addEventListener && document.fonts.addEventListener("loadingdone", again); }      // labels are measured again once Inter has loaded
  addEventListener("resize", () => { for (const c of REG.values()) if (c.root.isConnected && !c.full && c.spec) { const h = height(c.spec) + "px"; if (c.box.style.height !== h) c.box.style.height = h; } });
}
export function hdFocus(key, i) {                           // bring bar i into view and pin the reading on it (a table row that points at the chart)
  const c = REG.get(key); if (!c || !c.spec || !c.view || !c.root.isConnected) return false; i = clamp(Math.round(i), 0, c.spec.N - 1);
  c.touched = true; c.view.a = i - c.view.n * 0.6; c.fix(); c.sticky = true; c.hover = { i, y: null }; c.lgKey = ""; c.redraw();
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; c.root.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" }); return true;
}
export const hdCount = () => REG.size;
