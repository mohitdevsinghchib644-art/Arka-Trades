// Arka Trades · HD charts (stage 51).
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

let LUT = null;                                              // the heat palette: nothing, deep blue, blue, cyan, yellow, orange, red, white (the liquidity-map convention)
function heatLut() { if (LUT) return LUT; const st = [[0, 8, 20, 60, 0], [0.06, 14, 40, 110, 0.5], [0.3, 30, 95, 210, 0.8], [0.5, 34, 199, 230, 0.9], [0.68, 246, 208, 77, 0.95], [0.82, 245, 138, 31, 1], [0.93, 229, 57, 47, 1], [1, 255, 255, 255, 1]]; LUT = [];
  for (let i = 0; i < 256; i++) { const t = i / 255; let k = 1; while (k < st.length - 1 && st[k][0] < t) k++; const a = st[k - 1], b = st[k], u = (t - a[0]) / (b[0] - a[0] || 1), m = (j) => a[j] + (b[j] - a[j]) * u; LUT.push(`rgba(${Math.round(m(1))},${Math.round(m(2))},${Math.round(m(3))},${m(4).toFixed(3)})`); } return LUT; }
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
    marks: (s.marks || []).filter((m) => m.i >= 0 && m.i < N).map((m) => ({ ...m, c: colr(m.c) })), profile: s.profile || null, panes: s.panes || [], xbands: s.xbands || [], heat: s.heat || null, fp: s.fp || null, style: s.style || "candles", dark: !!s.dark,
    fmt: s.fmt || ((v) => inr(v, 2)), log: !!s.log, off: s.off ?? (C ? 3 : 0), pan: s.pan || (C ? "free" : "zoom"), wheel: s.wheel || (C ? "free" : "ctrl"), tools: s.tools ?? !!C, big: s.big ?? !!C,
    h: s.h || 300, hm: s.hm || s.h || 240, title: s.title || "", sub: s.sub || "", hint: s.hint || "", chips: s.chips || [], extra: s.extra || null, kind: s.kind || "", viewN: s.view || 0, last: s.last ?? !!C, label: s.label || "",
    ident: `${mode}|${C ? 1 : 0}|${s.style || ""}|${s.fp ? "fp" : ""}|${lines.map((L) => L.id).join(",")}` };
}
const height = (S) => (small() ? S.hm : S.h);
export function hd(key, spec) {                             // the HTML slot for a chart; the engine fills it right after the page paints
  SPECS.set(key, spec); if (SPECS.size > 240) for (const k of SPECS.keys()) { if (SPECS.size <= 160) break; if (!REG.has(k)) SPECS.delete(k); }
  const c = REG.get(key), h = (small() ? spec.hm || spec.h || 240 : spec.h || 300) + 24;
  return `<div class="hdc-slot" data-hd="${esc(key)}" style="min-height:${c && c.lastH ? c.lastH : h}px"></div>`;
}

const hiddenOf = (kind) => { try { return new Set(JSON.parse(localStorage.getItem("arka_hd_" + kind) || "[]")); } catch { return new Set(); } };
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
    const prev = this.spec, S = (this.spec = S0), same = prev && prev.ident === S.ident;
    if (!same) { this.view = null; this.hover = null; this.sticky = false; this.scaleW = 0; this.hidden = S.kind ? hiddenOf(S.kind) : new Set(); }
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
    for (const c of [this.cv, this.ov]) { c.width = W; c.height = H; } this.W = W; this.H = H; this.d = d; this.root.classList.toggle("hdc-nw", w < 600); return true;
  }
  paint() { this.draw(); this.over(); this.legend(); }
  redraw() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.root.isConnected) this.paint(); }); }
  on(x) { return !x.layer || !this.hidden.has(x.layer); }

  draw() {
    const S = this.spec, ctx = this.ctx, d = this.d, W = this.W, H = this.H; if (!S || !W || !S.N) return;
    const T = theme(), f = (v) => Math.round(v * d), hair = Math.max(1, Math.floor(d)), sm = small();
    const font = (px, w = 500) => `${w} ${Math.round(px * d * 10) / 10}px Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const lines = S.lines.filter((L) => this.on(L)), panes = S.panes.filter((p) => this.on(p)), prof = S.profile && this.on(S.profile) && S.profile.vol && S.profile.vol.length ? S.profile : null, volOn = !!S.vol && !this.hidden.has("vol");
    const marks = S.marks.filter((m) => this.on(m)), levels = S.levels.filter((L) => this.on(L)), C = S.candles, fp = S.fp && !this.hidden.has("fp") ? S.fp : null, bgc = S.dark ? "#070A0F" : T.bg;
    const timeH = f(26), subH = panes.map((p) => f(sm ? p.hm || p.h || 80 : p.h || 96)), mainB = H - timeH - subH.reduce((a, b) => a + b, 0);
    const profW = prof ? clamp(Math.round(W * (sm ? 0.17 : 0.14)), f(54), f(168)) : 0;
    if (!this.view) { const est = (W - f(64) - profW) / d, n = (S.viewN ? Math.min(S.N, S.viewN) : C ? clamp(Math.round(est / (sm ? 5.5 : 7.5)), Math.min(24, S.N), S.N) : S.N) + S.off; this.view = { a: S.N + S.off - n, n }; }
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
    const mk = marks.length ? f(20) : 0, volH = volOn ? Math.round(mainB * 0.16) : 0, fpFoot = fp ? f(36) : 0, top = f(10) + mk, bot = mainB - f(6) - mk - (volH ? volH + f(8) : 0) - fpFoot;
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
    const fpText = !!fp && sp >= f(50), fpHist = !!fp && !fpText && sp >= f(9), cw = fpText ? f(4) : fpHist ? Math.max(wk, Math.min(bw, f(3))) : bw, cX = (i) => (fpText ? Math.round(X(i) - sp / 2) + f(6) : fpHist ? Math.round(X(i) - sp * 0.3) : Math.round(X(i)));      // in a footprint the candle is a slim bar at the left of its column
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
    for (const [a, b, c] of S.xbands) { const x0 = Math.round(X(a) - sp / 2), x1 = Math.round(X(b) + sp / 2); if (x1 < plotL || x0 > plotR) continue; ctx.fillStyle = alpha(colr(c), 0.12); ctx.fillRect(x0, 0, Math.max(1, x1 - x0), mainB); }
    ticks.forEach((t) => hline(Y(t), plotL, plotR, "rgba(255,255,255,.05)"));
    tt.forEach((t) => vline(t.x, 0, mainB, "rgba(255,255,255,.035)"));
    let nDays = 0; if (S.mode === "intra") for (let i = Math.max(1, i0); i <= i1; i++) if (S.tw[i] >= 40) nDays++;
    if (nDays && plotW / nDays > f(46)) for (let i = Math.max(1, i0); i <= i1; i++) if (S.tw[i] >= 40) vline(X(i) - sp / 2, 0, mainB, "rgba(255,255,255,.13)", hair, [f(2), f(4)]);      // a new session
    if (S.heat && this.on(S.heat)) { const Hm = S.heat, st = Hm.step, lut = heatLut(), k0 = clamp(Math.floor((inv(mainB) - Hm.lo) / st), 0, Hm.n - 1), k1 = clamp(Math.ceil((inv(0) - Hm.lo) / st), 0, Hm.n - 1);      // volume (or resting size) by time and price
      for (let i = i0; i <= i1; i++) { const xa = Math.round(X(i) - sp / 2), w = Math.max(1, Math.round(X(i) + sp / 2) - xa), base = i * Hm.n; if (base >= Hm.v.length) break;
        for (let k = k0; k <= k1; k++) { const x = Hm.v[base + k]; if (!(x > 0)) continue; const ya = Math.round(Y(Hm.lo + (k + 1) * st)), yb = Math.round(Y(Hm.lo + k * st)); ctx.fillStyle = lut[Math.min(255, Math.floor(255 * Math.pow(Math.min(1, x / Hm.ref), 0.6)))]; ctx.fillRect(xa, ya, w, Math.max(1, yb - ya)); } } }
    for (const z of S.zones) if (this.on(z)) { const y0 = Math.round(Y(z.hi)), y1 = Math.round(Y(z.lo)); ctx.fillStyle = alpha(z.c, z.a ?? 0.06); ctx.fillRect(plotL, y0, plotW, Math.max(1, y1 - y0)); }
    if (volOn) { let m = 0; for (let i = i0; i <= i1; i++) if (fin(S.vol[i])) m = Math.max(m, S.vol[i]); m = m || 1;
      for (let i = i0; i <= i1; i++) { const x = S.vol[i]; if (!fin(x) || x <= 0) continue; const cx = Math.round(X(i)), h = Math.max(hair, Math.round((x / m) * volH)), up = !C || C.c[i] >= C.o[i]; ctx.fillStyle = alpha(up ? T.up : T.dn, 0.34); ctx.fillRect(cx - Math.floor(bw / 2), mainB - h, bw, h); } }
    const a0 = Math.max(0, i0 - 1), a1 = Math.min(S.N - 1, i1 + 1);
    const trace = (L, Yf) => { ctx.beginPath(); let pen = false, x0 = null, x1 = null; const skip = (x) => !fin(x) || (S.log && x <= 0 && Yf === Y);
      if (sp >= 0.75) { for (let i = a0; i <= a1; i++) { const x = L.v[i]; if (skip(x)) { pen = false; continue; } if (L.brk && L.brk[i]) pen = false; const px = X(i), py = Yf(x); if (pen) ctx.lineTo(px, py); else ctx.moveTo(px, py); pen = true; if (x0 == null) x0 = px; x1 = px; } }
      else { let cx = null, fy, mn, mx, ly; const flush = () => { if (cx == null) return; if (pen) ctx.lineTo(cx, fy); else ctx.moveTo(cx, fy); ctx.lineTo(cx, mn); ctx.lineTo(cx, mx); ctx.lineTo(cx, ly); pen = true; if (x0 == null) x0 = cx; x1 = cx; cx = null; };      // many points per pixel: keep each column's first, low, high and last
        for (let i = a0; i <= a1; i++) { const x = L.v[i]; if (skip(x)) { flush(); pen = false; continue; } const px = Math.round(X(i)), py = Yf(x); if (px !== cx) { flush(); cx = px; fy = mn = mx = ly = py; } else { if (py < mn) mn = py; if (py > mx) mx = py; ly = py; } } flush(); }
      return [x0, x1]; };
    const stroke = (L, Yf) => { ctx.strokeStyle = alpha(L.c, L.a ?? 1); ctx.lineWidth = Math.max(hair, Math.round(L.w * d * 2) / 2); ctx.setLineDash(L.dash ? [f(5), f(4)] : []); ctx.stroke(); ctx.setLineDash([]); };
    for (const L of lines) if (L.fill) { const [x0, x1] = trace(L, Y); if (x0 == null) continue; ctx.lineTo(x1, mainB); ctx.lineTo(x0, mainB); ctx.closePath(); const g = ctx.createLinearGradient(0, top, 0, mainB); g.addColorStop(0, alpha(L.c, 0.24)); g.addColorStop(1, alpha(L.c, 0.01)); ctx.fillStyle = g; ctx.fill(); }
    if (S.bars) { const z = Math.round(Y(0)); for (let i = i0; i <= i1; i++) { const x = S.bars.v[i]; if (!fin(x)) continue; const cx = Math.round(X(i)), y = Math.round(Y(x)); ctx.fillStyle = colr(S.bars.color ? S.bars.color(x) : S.bars.c); ctx.fillRect(cx - Math.floor(bw / 2), Math.min(y, z), bw, Math.max(hair, Math.abs(y - z))); } hline(z, plotL, plotR, "rgba(255,255,255,.16)"); }
    if (fp && (fpText || fpHist)) { ctx.textBaseline = "middle";      // the footprint: selling × buying at each price inside the bar, the busiest price boxed, imbalances in bold colour
      for (let i = i0; i <= i1; i++) { const b = fp.bars[i]; if (!b) continue; let mx = 0; for (let k = 0; k < b.n; k++) mx = Math.max(mx, b.b[k] + b.s[k]); if (!mx) continue;
        const xL = fpText ? Math.round(X(i) - sp / 2) + f(12) : Math.round(X(i) - sp * 0.2), xR = fpText ? Math.round(X(i) + sp / 2) - f(3) : Math.round(X(i) + sp / 2) - hair, mid = Math.round((xL + xR) / 2);
        for (let k = 0; k < b.n; k++) { const tot = b.b[k] + b.s[k]; if (!(tot > 0)) continue; const ya = Math.round(Y(b.lo + (k + 1) * fp.step)), yb = Math.round(Y(b.lo + k * fp.step)), rh = yb - ya; if (yb < 0 || ya > mainB) continue; const share = (b.b[k] - b.s[k]) / tot, w8 = tot / mx;
          if (fpText) { ctx.fillStyle = alpha(share >= 0 ? T.up : T.dn, 0.05 + 0.36 * Math.abs(share) * (0.35 + 0.65 * w8) + 0.1 * w8); ctx.fillRect(xL, ya + hair, xR - xL, Math.max(1, rh - hair));
            if (k === b.poc) { ctx.strokeStyle = alpha(T.tx, 0.7); ctx.lineWidth = hair; ctx.strokeRect(xL + hair / 2, ya + hair + hair / 2, xR - xL - hair, Math.max(1, rh - 2 * hair)); }
            if (rh >= f(11)) { let fs = clamp(rh / d - 3, 9, 11); const isB = b.ib.includes(k), isS = b.is.includes(k), yy = (ya + yb) / 2 + hair / 2, ts = tiny(b.s[k]), tb = tiny(b.b[k]); ctx.font = font(fs, 700); const need = ctx.measureText(ts).width + ctx.measureText(tb).width + f(14); if (need > xR - xL) fs = Math.max(7, (fs * (xR - xL)) / need); ctx.textAlign = "right"; ctx.font = font(fs, isS ? 700 : 500); ctx.fillStyle = isS ? "#FF8A92" : T.tx2; ctx.fillText(tiny(b.s[k]), mid - f(5), yy);
              ctx.textAlign = "left"; ctx.font = font(fs, isB ? 700 : 500); ctx.fillStyle = isB ? "#5EE3AB" : T.tx2; ctx.fillText(tiny(b.b[k]), mid + f(5), yy); ctx.textAlign = "center"; ctx.font = font(fs - 1, 500); ctx.fillStyle = alpha(T.tx3, 0.7); ctx.fillText("×", mid, yy); } }
          else { const w = Math.max(hair, Math.round(w8 * (xR - xL))), wb = Math.round(w * clamp(0.5 + share / 2, 0, 1)), h = Math.max(1, rh - (rh >= 3 * hair ? hair : 0)), al = k === b.poc ? 0.95 : 0.6; ctx.fillStyle = alpha(T.up, al); ctx.fillRect(xL, ya, wb, h); ctx.fillStyle = alpha(T.dn, al); ctx.fillRect(xL + wb, ya, w - wb, h); } } }
      if (fpText && sp >= f(46)) { ctx.font = font(10, 600); ctx.textAlign = "center"; for (let i = i0; i <= i1; i++) { const b = fp.bars[i]; if (!b) continue; const x = Math.round(X(i)) + f(4); ctx.fillStyle = b.delta >= 0 ? T.up : T.dn; ctx.fillText((b.delta >= 0 ? "+" : "") + tiny(b.delta), x, mainB - f(25)); ctx.fillStyle = T.tx3; ctx.fillText(tiny(b.vol), x, mainB - f(10)); }
        hline(mainB - f(35), plotL, plotR, "rgba(255,255,255,.07)"); } }
    if (C && S.style === "line") { ctx.beginPath(); let pen = false; for (let i = a0; i <= a1; i++) { if (!fin(C.c[i])) { pen = false; continue; } if (pen) ctx.lineTo(X(i), Y(C.c[i])); else ctx.moveTo(X(i), Y(C.c[i])); pen = true; } ctx.strokeStyle = alpha(T.tx, 0.92); ctx.lineWidth = Math.max(hair, Math.round(1.5 * d)); ctx.stroke(); }
    else if (C) {
      if (sp >= 1) for (const up of [true, false]) { ctx.fillStyle = up ? T.up : T.dn; for (let i = i0; i <= i1; i++) { if (!fin(C.c[i]) || C.c[i] >= C.o[i] !== up) continue; const cx = cX(i), yh = Math.round(Y(C.h[i])), yl = Math.round(Y(C.l[i])), yo = Math.round(Y(C.o[i])), yc = Math.round(Y(C.c[i])), yt = Math.min(yo, yc);
          ctx.fillRect(cx - Math.floor(wk / 2), yh, wk, Math.max(hair, yl - yh)); if (cw > wk) ctx.fillRect(cx - Math.floor(cw / 2), yt, cw, Math.max(hair, Math.abs(yc - yo))); } }
      else { let cx = null, o, h, l, c; const flush = () => { if (cx == null) return; ctx.fillStyle = c >= o ? T.up : T.dn; const yh = Math.round(Y(h)), yl = Math.round(Y(l)); ctx.fillRect(cx, yh, 1, Math.max(1, yl - yh)); };      // zoomed far out: one column per pixel
        for (let i = i0; i <= i1; i++) { if (!fin(C.c[i])) continue; const px = Math.round(X(i)); if (px !== cx) { flush(); cx = px; o = C.o[i]; h = C.h[i]; l = C.l[i]; } else { h = Math.max(h, C.h[i]); l = Math.min(l, C.l[i]); } c = C.c[i]; } flush(); }
    }
    for (const L of lines) { trace(L, Y); stroke(L, Y); }
    // levels: a line across the pane with a small name tag on the left; the price sits on the scale
    ctx.font = font(10.5, 600); const pills = [];
    for (const L of levels) { const y = Math.round(Y(L.p)); if (y < 0 || y > mainB) continue; hline(y, plotL, plotR, alpha(L.c, L.a ?? 0.9), L.w ? Math.max(hair, Math.round(L.w * d)) : hair, L.dash ? [f(5), f(4)] : null);
      if (L.n) { const tw = ctx.measureText(L.n).width, h = f(16); let x = plotL + f(8 + (L.nx || 0)); for (let g = 0; g < 8 && pills.some((q) => Math.abs(q[1] - y) < h + f(2) && x < q[2] + f(6) && x + tw + f(12) > q[0] - f(6)); g++) x = Math.max(...pills.filter((q) => Math.abs(q[1] - y) < h + f(2)).map((q) => q[2])) + f(8); pills.push([x, y, x + tw + f(12)]); /* name tags of levels that sit close together step to the right instead of covering each other */ rr(x, y - h / 2, tw + f(12), h, f(4)); ctx.fillStyle = alpha(bgc, 0.94); ctx.fill(); ctx.strokeStyle = alpha(L.c, 0.55); ctx.lineWidth = hair; ctx.stroke(); ctx.fillStyle = L.c; ctx.textAlign = "left"; ctx.fillText(L.n, x + f(6), y + hair / 2); } }
    if (lastP != null) { const y = Math.round(Y(lastP)), c = lastP >= (S.N > 1 ? C.c[S.N - 2] : C.o[S.N - 1]) ? T.up : T.dn; hline(y, plotL, plotR, alpha(c, 0.85), hair, [hair, hair * 2]); }
    // marks: trades, big-volume bars, anchors
    { const stack = new Map(), boxes = [], s = clamp(sp * 0.9, f(5), f(8)); ctx.font = font(10, 600);
      for (const m of marks) { if (m.i < i0 || m.i > i1) continue; const cx = Math.round(X(m.i)), below = m.pos !== "above", key = m.i + (below ? "b" : "a"), k = stack.get(key) || 0; stack.set(key, k + 1);
        let y = m.pos === "at" ? Y(m.p) : below ? Y(C ? C.l[m.i] : m.p) + f(5) + k * (s + f(13)) : Y(C ? C.h[m.i] : m.p) - f(5) - k * (s + f(13)); y = Math.round(y);
        if (m.shape === "bubble") { const r = clamp(f(m.r || 6), f(2), f(26)), y0 = Math.round(Y(m.p)), g = ctx.createRadialGradient(cx - r * 0.3, y0 - r * 0.3, r * 0.1, cx, y0, r); g.addColorStop(0, alpha(m.c, 0.95)); g.addColorStop(1, alpha(m.c, 0.4)); ctx.beginPath(); ctx.arc(cx, y0, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = alpha(m.c, 0.95); ctx.lineWidth = hair; ctx.stroke(); continue; }      // traded volume as a dot: size is quantity, colour is the side
        if (m.shape === "ring" || m.shape === "dot") { const r = m.shape === "dot" ? f(3.5) : clamp(f(m.r || 5), f(3.5), f(8)), yy = m.pos === "at" ? y : below ? y + r : y - r; ctx.beginPath(); ctx.arc(cx + (hair % 2 ? 0.5 : 0), yy, r, 0, Math.PI * 2);
          if (m.shape === "dot") { ctx.fillStyle = m.c; ctx.fill(); ctx.strokeStyle = bgc; ctx.lineWidth = hair * 1.5; ctx.stroke(); } else { ctx.fillStyle = alpha(m.c, 0.16); ctx.fill(); ctx.strokeStyle = m.c; ctx.lineWidth = Math.max(hair, 1.5 * d); ctx.stroke(); } continue; }
        const up = m.shape === "up"; ctx.beginPath(); if (up) { ctx.moveTo(cx, y); ctx.lineTo(cx + s * 0.8, y + s); ctx.lineTo(cx - s * 0.8, y + s); } else { ctx.moveTo(cx, y); ctx.lineTo(cx + s * 0.8, y - s); ctx.lineTo(cx - s * 0.8, y - s); } ctx.closePath();
        ctx.fillStyle = m.c; ctx.fill(); ctx.strokeStyle = bgc; ctx.lineWidth = hair; ctx.stroke();
        if (m.text) { const tw = ctx.measureText(m.text).width, ty = up ? y + s + f(8) : y - s - f(8), bx = [cx - tw / 2 - f(2), ty - f(7), cx + tw / 2 + f(2), ty + f(7)];
          if (boxes.every((b) => bx[2] < b[0] || bx[0] > b[2] || bx[3] < b[1] || bx[1] > b[3])) { boxes.push(bx); ctx.textAlign = "center"; ctx.lineWidth = f(3); ctx.strokeStyle = alpha(bgc, 0.92); ctx.strokeText(m.text, cx, ty); ctx.fillStyle = m.c; ctx.fillText(m.text, cx, ty); } } } }
    ctx.restore();

    // ── volume profile strip: volume traded at each price, split into estimated buying and selling ──
    if (prof) { const x0 = plotR, mx = Math.max(...prof.vol) || 1, wMax = profW - f(8); ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, profW, mainB); ctx.clip(); ctx.fillStyle = "rgba(0,0,0,.14)"; ctx.fillRect(x0, 0, profW, mainB);
      for (let k = 0; k < prof.vol.length; k++) { const p0 = prof.lo + k * prof.step, ya = Math.round(Y(p0 + prof.step)), yb = Math.round(Y(p0)); if (yb < 0 || ya > mainB || !prof.vol[k]) continue;
        const h = Math.max(1, yb - ya - (yb - ya >= 3 * hair ? hair : 0)), w = Math.max(hair, Math.round((prof.vol[k] / mx) * wMax)), buy = clamp(0.5 + (prof.del ? prof.del[k] : 0) / (2 * prof.vol[k]), 0, 1), wb = Math.round(w * buy);
        const mid = p0 + prof.step / 2, inVA = prof.val == null || (mid >= prof.val && mid <= prof.vah), al = k === prof.pocK ? 1 : inVA ? 0.78 : 0.34;
        ctx.fillStyle = alpha(T.up, al); ctx.fillRect(x0 + hair, ya, wb, h); ctx.fillStyle = alpha(T.dn, al); ctx.fillRect(x0 + hair + wb, ya, w - wb, h); }
      ctx.restore(); vline(x0, 0, mainB, T.line);
      for (const L of levels) { const y = Math.round(Y(L.p)); if (y >= 0 && y <= mainB) hline(y, plotR, scaleL, alpha(L.c, 0.5), hair, L.dash ? [f(5), f(4)] : null); } }

    // ── sub-panes ──
    for (const q of P) { const p = q.p; hline(q.t0, 0, W, T.line); ctx.save(); ctx.beginPath(); ctx.rect(plotL, q.t0 + hair, plotW, q.b0 - q.t0 - hair); ctx.clip();
      tt.forEach((t) => vline(t.x, q.t0, q.b0, "rgba(255,255,255,.035)")); hline(q.mid, plotL, plotR, "rgba(255,255,255,.14)");
      for (let i = i0; i <= i1; i++) { const x = p.bars[i]; if (!fin(x) || !x) continue; const cx = Math.round(X(i)), y = Math.round(q.yb(x)); ctx.fillStyle = alpha(x >= 0 ? T.up : T.dn, 0.8); ctx.fillRect(cx - Math.floor(bw / 2), Math.min(y, q.mid), bw, Math.max(hair, Math.abs(y - q.mid))); }
      if (p.line) { const L = { v: p.line.v, c: colr(p.line.c), w: p.line.w || 1.4 }; trace(L, q.yl); stroke(L, q.yl); }
      ctx.restore();
      if (p.n) { ctx.font = font(10.5, 500); ctx.textAlign = "left"; const tw = ctx.measureText(p.n).width; ctx.fillStyle = alpha(bgc, 0.86); ctx.fillRect(plotL + f(6), q.t0 + f(4), tw + f(8), f(15)); ctx.fillStyle = T.tx3; ctx.fillText(p.n, plotL + f(10), q.t0 + f(12)); } }

    // ── price scale ──
    vline(scaleL, 0, H - timeH, T.line); ctx.textAlign = "left";
    for (const L of lines) if (L.tag !== false) { const i = lastIdx(L.v, i1); if (i >= 0) tags.push({ y: Y(L.v[i]), t: S.fmt(L.v[i]), c: L.c, pri: 1 }); }
    for (const L of levels) if (L.tag !== false) tags.push({ y: Y(L.p), t: S.fmt(L.p), c: L.c, pri: 2 });
    if (lastP != null) tags.push({ y: Y(lastP), t: S.fmt(lastP), c: lastP >= (S.N > 1 ? C.c[S.N - 2] : C.o[S.N - 1]) ? T.up : T.dn, pri: 3 });
    { const th = f(18), vis = tags.filter((g) => g.y >= 0 && g.y <= mainB).sort((a, b) => a.y - b.y || a.pri - b.pri); vis.forEach((g) => (g.y = clamp(Math.round(g.y), th / 2, mainB - th / 2)));      // tags never overlap: the lower one steps down, the stack steps back up if it hits the floor
      for (let k = 1; k < vis.length; k++) if (vis[k].y < vis[k - 1].y + th) { if (vis[k].pri > vis[k - 1].pri && vis[k - 1].y - th >= th / 2 && (k < 2 || vis[k - 2].y + th <= vis[k].y - th)) vis[k - 1].y = vis[k].y - th; else vis[k].y = vis[k - 1].y + th; }
      for (let k = vis.length - 1; k >= 0; k--) { const max = k === vis.length - 1 ? mainB - th / 2 : vis[k + 1].y - th; if (vis[k].y > max) vis[k].y = max; }
      ctx.font = font(11, 500); ctx.fillStyle = T.tx3;
      if (fpText && sp >= f(46)) { ctx.fillText("Δ", scaleL + f(8), mainB - f(25)); ctx.fillText("Vol", scaleL + f(8), mainB - f(10)); }      // the names of the two footprint footer rows
      ticks.forEach((t, k) => { const y = Math.round(Y(t)); if (y > f(8) && y < mainB - f(8) - fpFoot && vis.every((g) => Math.abs(g.y - y) > th / 2 + f(6))) ctx.fillText(tl[k], scaleL + f(8), y + hair / 2); });      // a tick label gives way to a tag
      for (const q of P) q.tk.forEach((t, k) => ctx.fillText(q.tl[k], scaleL + f(8), Math.round(q.yb(t)) + hair / 2));
      ctx.font = font(11, 600);
      for (const g of vis) { rr(scaleL + hair, g.y - th / 2 + hair, scaleW - hair - f(2), th - hair, [0, f(3), f(3), 0]); ctx.fillStyle = g.c; ctx.fill(); ctx.fillStyle = dark(g.c) ? "#0B0E14" : "#FFFFFF"; ctx.fillText(g.t, scaleL + f(8), g.y + hair); } }

    // ── time axis ──
    hline(H - timeH, 0, W, T.line); ctx.textAlign = "center";
    for (const t of tt) { ctx.font = font(11, t.major ? 600 : 500); ctx.fillStyle = t.major ? T.tx2 : T.tx3; ctx.fillText(t.txt, Math.round(t.x), H - timeH / 2 + hair); }

    this.G = { W, H, d, f, hair, font, T, plotL, plotR, plotW, scaleL, scaleW, sp, X, Y, inv, mainB, timeH, i0, i1, P, lines, bw, prof };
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

  legend() {                                                 // the reading row above the chart: real text, so it is always sharp and wraps on a phone
    const S = this.spec, hov = this.hover, i = hov ? hov.i : S.N - 1, key = i + "|" + (hov && hov.y != null ? Math.round(hov.y / 3) : "") + "|" + [...this.hidden].join(",") + "|" + this.full + "|" + S.N + "|" + (this.zoomed() ? 1 : 0); if (key === this.lgKey) return; this.lgKey = key;
    const T = S.T[i], when = `<span class="hdc-d"><span class="w">${esc(fullText(T, S.mode))}</span><span class="n">${esc(shortText(T, S.mode))}</span></span>`; let h = "";
    const tools = S.tools || (S.big && !S.candles) ? `<span class="hdc-tools">${ib("zout", "Zoom out")}${ib("zin", "Zoom in")}${ib("fit", "Reset the view")}${ib("save", "Save as an image")}${ib(this.full ? "exit" : "full", this.full ? "Close full screen" : "Full screen")}</span>` : "";
    const chip = (id, n, c, val, off) => `<button type="button" class="hdc-k${off ? " off" : ""}" data-hdl="${esc(id)}" aria-pressed="${!off}" title="${off ? "Show" : "Hide"} ${esc(n)}"><i style="background:${esc(c)}"></i>${esc(n)}${val != null && !off ? ` <b>${esc(val)}</b>` : ""}</button>`;
    if (S.candles) { const C = S.candles, pc = i > 0 ? C.c[i - 1] : C.o[i], ch = C.c[i] - pc, cl = C.c[i] >= C.o[i] ? "up" : "dn", fm = S.fmt;
      h += `<div class="hdc-l1"><span class="hdc-h"><b class="hdc-t">${esc(S.title)}</b>${S.sub ? `<span class="hdc-s">${esc(S.sub)}</span>` : ""}</span><span class="hdc-q ${cl}"><span><i>O</i>${fm(C.o[i])}</span><span><i>H</i>${fm(C.h[i])}</span><span><i>L</i>${fm(C.l[i])}</span><span><i>C</i>${fm(C.c[i])}</span></span><span class="hdc-c ${ch >= 0 ? "up" : "dn"}">${ch >= 0 ? "+" : "−"}${fm(Math.abs(ch))} (${ch >= 0 ? "+" : "−"}${inr(Math.abs(pc ? (ch / pc) * 100 : 0), 2)}%)</span>${S.vol ? `<span class="hdc-v"><i>Vol</i>${qtyShort(S.vol[i] || 0)}</span>` : ""}${when}${tools}</div>`;
      if (S.chips.length) h += `<div class="hdc-l2">${S.chips.map((c) => chip(c.id, c.n, colr(c.c), c.v ? (typeof c.v === "function" ? c.v(i) : fin(c.v[i]) ? (c.fmt || S.fmt)(c.v[i]) : null) : null, this.hidden.has(c.id))).join("")}</div>`;
      const tips = S.marks.filter((m) => m.i === i && m.tip && this.on(m)).map((m) => m.tip); let at = "";
      if (hov && hov.y != null && this.G && this.G.prof && hov.y < this.G.mainB) { const p = this.G.inv(hov.y), pr = this.G.prof, k = Math.floor((p - pr.lo) / pr.step); if (k >= 0 && k < pr.vol.length && pr.vol[k] > 0) at = `At ${fm(pr.lo + (k + 0.5) * pr.step)}: ${qtyShort(pr.vol[k])} shares traded, ${Math.round(clamp(0.5 + (pr.del ? pr.del[k] : 0) / (2 * pr.vol[k]), 0, 1) * 100)}% estimated buying`; }
      if (S.marks.some((m) => m.tip) || S.profile) h += `<div class="hdc-l3">${esc([...tips, at].filter(Boolean).join(" · ")) || (S.hint ? esc(S.hint) : "&nbsp;")}</div>`;
    } else if (S.big) { const fm = S.fmt;
      h += `<div class="hdc-l1"><span class="hdc-h"><b class="hdc-t">${esc(S.title)}</b>${S.sub ? `<span class="hdc-s">${esc(S.sub)}</span>` : ""}</span><span class="hdc-q">${S.lines.filter((L) => L.n && L.a !== 0).map((L) => `<span><i>${esc(L.n)}</i>${fin(L.v[i]) ? fm(L.v[i]) : "—"}</span>`).join("")}</span>${when}${tools}</div>`;
      if (S.chips.length) h += `<div class="hdc-l2">${S.chips.map((c) => chip(c.id, c.n, colr(c.c), c.v ? (typeof c.v === "function" ? c.v(i) : fin(c.v[i]) ? (c.fmt || S.fmt)(c.v[i]) : null) : null, this.hidden.has(c.id))).join("")}</div>`;
      const tips = S.marks.filter((m) => m.i === i && m.tip && this.on(m)).map((m) => m.tip); h += `<div class="hdc-l3">${esc(tips.join(" · ")) || (S.hint ? esc(S.hint) : "&nbsp;")}</div>`;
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
  fix() { const S = this.spec, v = this.view, mn = Math.min(S.N, 6), mx = Math.max(mn, S.pan === "zoom" ? S.N + S.off : S.N + 2 * S.off + 4); v.n = clamp(v.n, mn, mx);
    if (S.pan === "zoom") v.a = clamp(v.a, 0, Math.max(0, S.N + S.off - v.n)); else v.a = clamp(v.a, Math.min(4, S.N) - v.n, S.N - Math.min(4, S.N)); }
  zoom(k, x) { const G = this.G, v = this.view; if (!G) return; const fx = clamp((x - G.plotL) / G.plotW, 0, 1), idx = v.a + fx * v.n; v.n *= k; this.fix(); v.a = idx - fx * v.n; this.fix(); this.redraw(); }
  reset() { this.view = null; this.sticky = false; this.hover = null; this.lgKey = ""; this.redraw(); }
  latest() { const S = this.spec; this.view.a = S.N + S.off - this.view.n; this.fix(); this.redraw(); }
  wheel(e) { const S = this.spec, G = this.G, ctrl = e.ctrlKey || e.metaKey; if (!G || !this.view) return;
    if (S.wheel === "ctrl" && !ctrl) return; if (!e.cancelable) { wheelOut = performance.now(); wheelXY = [e.clientX, e.clientY]; return; }      // the browser is already scrolling the page with this gesture: leave it alone
    if (!ctrl && performance.now() - wheelOut < 700 && Math.hypot(e.clientX - wheelXY[0], e.clientY - wheelXY[1]) < 6) { wheelOut = performance.now(); return; }
    e.preventDefault(); e.stopPropagation(); const p = this.pos(e), unit = e.deltaMode === 1 ? 32 : 1;
    if (!ctrl && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2) { if (this.canPan()) { this.view.a += (e.deltaX * unit * this.d) / G.sp; this.fix(); this.redraw(); } return; }
    this.zoom(Math.exp(clamp(e.deltaY * unit, -160, 160) * (ctrl ? 0.012 : 0.0024)), Math.min(p.x, G.plotR)); }
  keys(e) { const v = this.view, G = this.G; if (!v || !G) return; const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { if (!this.canPan()) return; v.a += (k === "ArrowLeft" ? -1 : 1) * Math.max(1, v.n * 0.1); this.fix(); this.redraw(); }
    else if (k === "+" || k === "=") this.zoom(0.8, G.plotR); else if (k === "-" || k === "_") this.zoom(1.25, G.plotR); else if (k === "0" || k === "Home") this.reset(); else if (k === "End") this.latest(); else if (k === "Escape" && this.full) this.setFull(false); else return;
    e.preventDefault(); }
  down(e) { if (e.pointerType === "mouse" && e.button !== 0) return; const p = this.pos(e), G = this.G; if (!G || !this.view) return; this.pts.set(e.pointerId, p);
    if (this.pts.size === 1) { this.drag = { id: e.pointerId, x: p.x, y: p.y, a: this.view.a, moved: false, touch: e.pointerType === "touch", scrub: false };
      window.addEventListener("pointermove", this.onMove); window.addEventListener("pointerup", this.onUp); window.addEventListener("pointercancel", this.onUp);
      if (this.drag.touch) { if (!this.canPan()) { this.drag.scrub = true; this.sticky = true; this.hoverAt(p); } else this.lp = setTimeout(() => { const D = this.drag; if (D && !D.moved && !this.pinch) { D.scrub = true; this.sticky = true; this.hoverAt(this.pts.get(D.id) || p); } }, 340); }
      else if (this.canPan()) this.ov.style.cursor = "grabbing"; }
    else if (this.pts.size === 2) { clearTimeout(this.lp); const [a, b] = [...this.pts.values()]; this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, a: this.view.a, n: this.view.n }; if (this.drag) { this.drag.moved = true; this.drag.scrub = false; } this.sticky = false; this.hover = null; } }
  move(e) { if (!this.pts.has(e.pointerId) || !this.view || !this.G) return; const p = this.pos(e), G = this.G, v = this.view; this.pts.set(e.pointerId, p);
    if (this.pinch && this.pts.size >= 2) { const [a, b] = [...this.pts.values()], dist = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, P = this.pinch, idx = P.a + ((P.mx - G.plotL) / G.plotW) * P.n; v.n = (P.n * P.dist) / dist; this.fix(); v.a = idx - ((mx - G.plotL) / G.plotW) * v.n; this.fix(); return this.redraw(); }
    const D = this.drag; if (!D || e.pointerId !== D.id) return; if (D.scrub) return this.hoverAt(p);
    const dx = p.x - D.x; if (!D.moved && Math.abs(dx) < 4 * this.d && Math.abs(p.y - D.y) < 4 * this.d) return; D.moved = true; clearTimeout(this.lp);
    if (this.canPan()) { v.a = D.a - dx / G.sp; this.fix(); if (D.touch) { this.sticky = false; this.hover = null; } else this.hover = { i: clamp(this.idxAt(Math.min(p.x, G.plotR - 1)), 0, this.spec.N - 1), y: p.y < G.H - G.timeH ? p.y : null }; this.redraw(); }
    else this.hoverAt(p); }
  up(e) { const had = this.pts.get(e.pointerId); this.pts.delete(e.pointerId); if (this.pts.size < 2) this.pinch = null; const D = this.drag;
    if (D && e.pointerId === D.id) { clearTimeout(this.lp);
      if (D.touch && e.type === "pointerup" && !D.scrub && !D.moved && had && this.G) { const i = this.idxAt(Math.min(had.x, this.G.plotR - 1)); if (this.sticky && this.hover && this.hover.i === i) { this.sticky = false; this.setHover(null); } else { this.sticky = true; this.hoverAt(had); } }      // a tap pins the reading; a second tap on the same bar clears it
      this.drag = null; this.ov.style.cursor = "";
      const rest = [...this.pts.entries()][0]; if (rest) this.drag = { id: rest[0], x: rest[1].x, y: rest[1].y, a: this.view.a, moved: true, touch: true, scrub: false }; }
    if (!this.pts.size) { window.removeEventListener("pointermove", this.onMove); window.removeEventListener("pointerup", this.onUp); window.removeEventListener("pointercancel", this.onUp); } }
  tool(e) { const b = e.target.closest("[data-hdb]"), k = e.target.closest("[data-hdl]"), G = this.G; if (!b && !k) return; e.preventDefault(); e.stopPropagation();
    if (k) { const id = k.dataset.hdl; if (this.hidden.has(id)) this.hidden.delete(id); else this.hidden.add(id); if (this.spec.kind) try { localStorage.setItem("arka_hd_" + this.spec.kind, JSON.stringify([...this.hidden])); } catch { /* private mode */ } this.scaleW = 0; return this.redraw(); }
    const a = b.dataset.hdb; if (a === "zin") this.zoom(0.72, G.plotR - G.sp * (this.spec.off + 0.5)); else if (a === "zout") this.zoom(1.4, G.plotR - G.sp * (this.spec.off + 0.5)); else if (a === "fit") this.reset(); else if (a === "full" || a === "exit") this.setFull(!this.full); else if (a === "save") this.save(); }
  setFull(on) { this.full = on; this.root.classList.toggle("hdc-full", on); document.documentElement.classList.toggle("hdc-lock", on);
    if (on) { document.body.appendChild(this.root); this.box.style.height = ""; } else if (this.slot && this.slot.isConnected) { this.slot.appendChild(this.root); this.box.style.height = height(this.spec) + "px"; } else this.root.remove();
    this.lgKey = ""; this.view = null; this.size(); this.paint(); if (on) this.ov.focus({ preventScroll: true }); }
  save() { const S = this.spec, d = this.d, T = theme(), head = Math.round(38 * d), c = document.createElement("canvas"); c.width = this.W; c.height = this.H + head; const x = c.getContext("2d");
    x.fillStyle = S.dark ? "#070A0F" : T.bg; x.fillRect(0, 0, c.width, c.height); x.drawImage(this.cv, 0, head); x.textBaseline = "middle"; x.font = `600 ${Math.round(14 * d)}px Inter, system-ui, sans-serif`; x.fillStyle = T.tx; x.fillText(S.title, Math.round(14 * d), head / 2);
    const tw = x.measureText(S.title).width; x.font = `500 ${Math.round(12 * d)}px Inter, system-ui, sans-serif`; x.fillStyle = T.tx3; x.fillText(`${S.sub}  ·  ${fullText(S.T[S.N - 1], S.mode)}`, Math.round(14 * d) + tw + Math.round(10 * d), head / 2); x.textAlign = "right"; x.fillText("Arka Trades", c.width - Math.round(14 * d), head / 2);
    c.toBlob((b) => { if (!b) return; this.lastSave = b.size; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `arka-${(S.title || "chart").replace(/[^A-Za-z0-9&_-]+/g, "-")}-${(S.sub || "").replace(/[^A-Za-z0-9]+/g, "")}-${(S.T[S.N - 1].day || "").replace(/-/g, "")}.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, "image/png"); }
}
const lastFin = (v) => { for (let i = v.length - 1; i >= 0; i--) if (fin(v[i])) return v[i]; return null; };
const lastIdx = (v, from) => { for (let i = Math.min(from, v.length - 1); i >= 0; i--) if (fin(v[i])) return i; return -1; };

// ── putting charts into their slots ──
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
  c.view.a = i - c.view.n * 0.6; c.fix(); c.sticky = true; c.hover = { i, y: null }; c.lgKey = ""; c.redraw();
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; c.root.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" }); return true;
}
export const hdCount = () => REG.size;
