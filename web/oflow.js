// Arka Trades · Order flow (stage 50; views rebuilt in stages 52 and 53): VWAP, volume profile, estimated delta, big-volume bars and the live five-level book, for ANY NSE share
// Angel One lists (F&O or not), on 5-minute to daily charts. The maths is in ofmath.js. Candles and quotes only: read-only data, no orders.
import { S, api, paint, esc, num, sgn, pc, cls, rs, nice, toast } from "./app.js";
import * as O from "./ofmath.js";
import { hd, hdFocus } from "./hdchart.js";
import { lineChart } from "./charts.js";

const ST = { sym: "", tf: "15m", view: "chart", range: "all", anchor: "low", data: {}, state: "idle", err: "", book: null, bookAt: 0, bookErr: "", timer: null, busyBook: false, opt: {}, tape: {}, x: {}, n: 0, lvAll: false };
const UP = "#36C68B", DN = "#F0626B", AMB = "#F5A524", CY = "#6CB8F5", PU = "#A98FF3", GR = "#56617A", PK = "#E879F9", SL = "#8FA3BF", WH = "#DCE2EC";
const RANGES = { intra: [["all", "Everything shown"], ["5", "Last 5 sessions"], ["1", "Latest session"]], day: [["all", "All 250 days"], ["60", "Last 60 days"], ["20", "Last 20 days"]] };
const ANCH = [["low", "The lowest low"], ["high", "The highest high"], ["vol", "The biggest-volume day"], ["start", "The start of the chart"]];
const VIEWS = [["chart", "Chart"], ["prof", "Profiles"], ["heat", "Heatmap"], ["fp", "Footprint"], ["live", "Live"]], POLL = 3, SPBY = { "5m": "day", "15m": "day", "1h": "week", "1D": "month" }, SPN = { day: "session", week: "week", month: "month" };      // the live tape samples the book every 3 seconds
const mktOpen = () => { const n = new Date(Date.now() + 19800000), m = n.getUTCHours() * 60 + n.getUTCMinutes(), d = n.getUTCDay(); return d >= 1 && d <= 5 && m >= 555 && m <= 930; };
const key = () => ST.sym + "|" + ST.tf, ckey = () => `of:${ST.sym}:${ST.tf}:${ST.view}`, coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const sh = (v) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e7 ? "₹" + num(a / 1e7, 2) + " Cr" : a >= 1e5 ? "₹" + num(a / 1e5, 2) + " L" : "₹" + num(a, 0)); };
const qty = (v) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e7 ? num(a / 1e7, 2) + " Cr" : a >= 1e5 ? num(a / 1e5, 2) + " L" : a >= 1e3 ? num(a / 1e3, 1) + "K" : num(a, 0)); };
const ist = (ms) => new Date(ms + 19800000).toISOString().slice(0, 19);

async function load(force) {
  if (!ST.sym) return; const k = key(), tf = O.TF[ST.tf];
  if (ST.data[k] && !force && Date.now() - ST.data[k].at < (mktOpen() ? 120000 : 3600000)) return;
  ST.state = "loading"; ST.err = ""; paint();
  try { const d = await api(`/api/angel?op=candles&s=${encodeURIComponent(ST.sym)}&i=${tf.fine}&days=${tf.days}`), F = O.clean(d);
    if (F.t.length < 10) throw new Error("Angel One sent too few candles for " + ST.sym + ".");
    ST.data[k] = { at: Date.now(), F, B: O.aggregate(F, tf.mins) }; ST.state = "ready"; }
  catch (e) { const miss = /No Angel One token/.test(e.message); ST.err = e.message === "signed out" ? "" : miss ? `${ST.sym} is not in the site's ticker list.` : e.message; ST.state = "idle";
    if (miss) { ST.near = []; const sym = ST.sym; api("/api/angel?op=find&q=" + encodeURIComponent(sym.slice(0, Math.max(3, Math.min(5, sym.length - 2))))).then((d) => { if (sym === ST.sym) { ST.near = d.hits || []; paint(); } }).catch(() => {}); } }
  paint();
}
function loadX() {                                           // what every share has, options or not: daily candles (52-week levels, gaps), NSE delivery figures and reported bulk and block deals
  const sym = ST.sym; if (!sym || ST.x[sym]) return; const X = (ST.x[sym] = { dy: null, dlv: null, deals: [] }), done = () => { if (sym === ST.sym && S.tab === "oflow") paint(); };
  api(`/api/angel?op=candles&s=${encodeURIComponent(sym)}&i=ONE_DAY&days=400`).then((d) => { const F = O.clean(d); if (F.t.length >= 30) { X.dy = F; done(); } }).catch(() => {});
  api("/api/dlv?s=" + encodeURIComponent(sym)).then((d) => { if (d && d.d && d.d.length) { X.dlv = d; done(); } }).catch(() => {});
  api("/api/deals?s=" + encodeURIComponent(sym)).then((d) => { const r = ((d && d.deals) || []).filter((x) => x.sym === sym); if (r.length) { X.deals = r; done(); } }).catch(() => {});
}
function loadOpt() {                                         // option walls for F&O names, from the evening's options map; a stock without options simply has none
  const sym = ST.sym; if (!sym || sym in ST.opt) return; ST.opt[sym] = null;
  api("/api/desk?f=oms&s=" + encodeURIComponent(sym)).then((d) => { ST.opt[sym] = O.optLevels(d); if (ST.opt[sym] && sym === ST.sym) paint(); }).catch(() => {});
}
export function record(q, at = Date.now()) {                  // one book snapshot into the live tape (kept in this browser tab only, for today)
  const sym = ST.sym; if (!sym || !q) return; const dayNow = ist(at).slice(0, 10), T = ST.tape[sym] && ST.tape[sym].day === dayNow ? ST.tape[sym] : (ST.tape[sym] = { day: dayNow, rows: [] });
  const r = O.tapeStep(T.rows[T.rows.length - 1] || null, q, at); if (!r || r.bid == null || r.ask == null) return; T.rows.push(r); if (T.rows.length > 2400) T.rows.splice(0, T.rows.length - 2400);
}
export const tapeSize = () => (ST.tape[ST.sym] ? ST.tape[ST.sym].rows.length : 0);
async function loadBook() {
  if (!ST.sym || ST.busyBook) return; ST.busyBook = true; const sym = ST.sym;
  try { const d = await api("/api/angel?op=depth&s=" + encodeURIComponent(sym)); if (sym === ST.sym) { ST.book = d; ST.bookAt = Date.now(); ST.bookErr = ""; if (mktOpen()) record(d); } }
  catch (e) { if (sym === ST.sym && !ST.book) ST.bookErr = e.message === "signed out" ? "" : e.message; }
  ST.busyBook = false; if (S.tab !== "oflow") return; const el = document.getElementById("of-book"), tp = document.getElementById("of-tape");
  if (ST.view === "live") paint(); else { if (el) el.innerHTML = bookHtml(); if (tp) tp.innerHTML = tapeHtml(); }
}
function tick() { ST.n++; if (S.tab !== "oflow" || !ST.sym || document.hidden) return; const open = mktOpen(); if (open ? ST.n % POLL === 0 : !ST.book && ST.n % 5 === 0) loadBook(); }
export function open(sym) { ST.sym = String(sym || "").toUpperCase().replace(/[^A-Z0-9&_-]/g, ""); ST.book = null; ST.bookErr = ""; ST.near = []; sugN++; if (ST.sym) { load(); loadBook(); loadOpt(); loadX(); } paint(); }
export function act(name, el) {
  if (name === "oftf") { ST.tf = el.dataset.v; ST.range = "all"; if (ST.view === "live") ST.view = "chart"; load(); return paint(); }
  if (name === "ofview") { ST.view = el.dataset.v; return paint(); }
  if (name === "oflv") { ST.lvAll = !ST.lvAll; return paint(); }
  if (name === "ofpick") return open(el.dataset.s);
  if (name === "ofrefresh") { load(true); loadBook(); return; }
  if (name === "ofbar") { const D = ST.data[key()], i = +el.dataset.i; if (!D) return; if (ST.view === "live") { ST.view = "chart"; paint(); } const j = el.dataset.j != null ? +el.dataset.j : D.B.from.findIndex((f, k) => i >= f && i <= D.B.to[k]); if (j >= 0) setTimeout(() => hdFocus(ckey(), j), 0); return; }      // a table row: bring that bar to the middle of the chart
}
const SER = { BE: "trade-to-trade", BZ: "trade-to-trade", SM: "SME", ST: "SME", SZ: "SME" };
const sugHtml = (hits) => hits.map((h) => `<button type="button" data-act="ofpick" data-s="${esc(h.s)}"><b>${esc(h.s)}</b>${h.t ? `<small>${esc(SER[h.t] || h.t)}</small>` : ""}</button>`).join("");
let sugT = 0, sugN = 0;
export function type(el) {                                    // suggestions under the ticker box while typing: tickers that start with, or contain, the letters
  const q = el.value.toUpperCase().replace(/[^A-Z0-9&_-]/g, ""), box = document.getElementById("of-sug"); clearTimeout(sugT); if (!box) return; if (q.length < 2) { box.innerHTML = ""; return; }
  sugT = setTimeout(async () => { const n = ++sugN; try { const d = await api("/api/angel?op=find&q=" + encodeURIComponent(q)); if (n !== sugN || !document.getElementById("of-sug")) return; document.getElementById("of-sug").innerHTML = d.hits && d.hits.length ? sugHtml(d.hits) : `<span>No NSE ticker has “${esc(q)}” in it</span>`; } catch { /* the box simply stays empty */ } }, 140);
}
export function input(el) { if (el.dataset.of === "range") ST.range = el.value; if (el.dataset.of === "anchor") ST.anchor = el.value; paint(); }
export function submit(form) { const v = new FormData(form).get("sym"); if (!String(v || "").trim()) return toast("Type a stock's NSE ticker"); open(v); }

function view() {                                            // everything the screens need for the chosen stock, timeframe, profile range and anchor
  const D = ST.data[key()]; if (!D) return null;
  const { F, B } = D, daily = ST.tf === "1D", days = [...new Set(F.t.map((t) => t.slice(0, 10)))], n = ST.range === "all" ? days.length : Math.min(days.length, +ST.range);
  const firstDay = days[days.length - n], i0 = F.t.findIndex((t) => t.slice(0, 10) >= firstDay), P = O.profile(F, i0), sv = O.sessionVwap(F);
  let aIdx = 0;                                              // the anchored VWAP's first fine bar
  if (ST.anchor === "low") { let m = Infinity; F.l.forEach((x, i) => { if (x < m) { m = x; aIdx = i; } }); }
  else if (ST.anchor === "high") { let m = -Infinity; F.h.forEach((x, i) => { if (x > m) { m = x; aIdx = i; } }); }
  else if (ST.anchor === "dlv" || ST.anchor === "deal") { const X0 = ST.x[ST.sym] || {}, D0 = ST.anchor === "dlv" ? (X0.dlv && O.delivery(X0.dlv) || {}).top : O.dealRows(X0.deals || [], ST.sym)[0], i = D0 ? F.t.findIndex((t) => t.slice(0, 10) >= D0.day) : -1; aIdx = i >= 0 ? i : 0; }
  else if (ST.anchor === "vol") { const dv = {}; F.t.forEach((t, i) => { dv[t.slice(0, 10)] = (dv[t.slice(0, 10)] || 0) + F.v[i]; }); const top = Object.entries(dv).sort((a, b) => b[1] - a[1])[0][0]; aIdx = F.t.findIndex((t) => t.slice(0, 10) === top); }
  const aStart = F.t.findIndex((t) => t.slice(0, 10) === F.t[aIdx].slice(0, 10)), av = O.vwapFrom(F, aStart), avAt = new Map(av.map((x) => [x.i, x]));
  const big = O.bigBars(F, daily ? 3 : 4), last = ST.book && ST.book.ltp > 0 ? ST.book.ltp : F.c[F.c.length - 1];
  const dayV = {}; let dToday = 0, dAll = 0; B.d.forEach((x) => { dAll += x; }); const lastDay = days[days.length - 1]; const dl = O.estDelta(F); F.t.forEach((t, i) => { if (t.slice(0, 10) === lastDay) { dToday += dl[i]; dayV.v = (dayV.v || 0) + F.v[i]; } });
  const SS = D.SS || (D.SS = O.sessions(F)), EV = D.EV || (D.EV = O.events(B)), opt = ST.opt[ST.sym] || null, X = ST.x[ST.sym] || {}, DV = X.dlv ? O.delivery(X.dlv) : null, DR = O.dealRows(X.deals || [], ST.sym);
  const extra = [...O.bandLevels(ST.book), ...O.dailyLevels(X.dy, last).filter((x) => !(daily && /^[hl]52$/.test(x.k))), ...(daily ? [] : O.pivots(SS[SS.length - 2])), ...O.roundLevels(last), ...O.shelves(P), ...O.deliveryLevels(DV), ...O.dealLevels(DR)];
  const L = O.keyLevels(F, SS, { last, daily, opt, extra }), Z = O.confluence(L, last);
  return { D, F, B, P, sv, av, avAt, aStart, big, last, daily, days, i0, dToday, dayVol: dayV.v || 0, dAll, lastDay, SS, EV, L, Z, opt, DV, DR, A: daily ? [] : O.auction(SS), read: O.read(F, B, P, daily ? av : sv, last) };
}
const LCOL = { prev: SL, day: WH, opt: PK, band: "#FF7A59", dlv: "#2DD4BF", deal: "#FACC15", vol: CY, htf: "#B8C2D6", gap: "#C084FC", piv: "#7F8AA0", rnd: "#7F8AA0" }, WALL = new Set(["opt", "band", "dlv", "deal", "vol"]), core = (x) => (WALL.has(x.g) && !/^(cw|pw)\d$/.test(x.k)) || /^(pd[hlc]|open|ib[hl])$/.test(x.k), PRI = { opt: 5, band: 4, dlv: 4, deal: 4, prev: 3, day: 3, vol: 2 };      // on the chart by default: the walls and the session's own marks; the rest sit one chip away
const GRP = { prev: "Earlier sessions", day: "Today", opt: "Options", band: "Price band", dlv: "Delivery", deal: "Bulk or block deal", vol: "Volume profile", htf: "Higher timeframe", gap: "Gap", piv: "Pivots", rnd: "Round number" };
function chart(V) {                                          // the spec for the HD chart in the chosen view: Chart, Profiles, Heatmap or Footprint
  const { D, F, B, P, sv, avAt, daily } = V, n = B.t.length, day = (j) => B.t[j].slice(0, 10), vw = ST.view, heatV = vw === "heat", fpV = vw === "fp", prV = vw === "prof", plain = !heatV && !fpV && !prV;
  const lines = [], col = (f) => { const a = new Array(n).fill(null); for (let j = 0; j < n; j++) a[j] = f(j); return a; }, brk = col((j) => j > 0 && day(j) !== day(j - 1));
  let vwl = null; const av = col((j) => { const x = avAt.get(B.to[j]); return x ? x.vwap : null; });
  if (!daily) { const g = (f) => col((j) => { const x = sv[B.to[j]]; return x ? f(x) : null; }); vwl = g((x) => x.vwap);
    if (plain) for (const [k, m] of [["u2", 2], ["u1", 1], ["d1", -1], ["d2", -2]]) lines.push({ id: k, layer: "bands", n: `VWAP ${m > 0 ? "+" : "−"}${Math.abs(m)}σ`, c: AMB, a: Math.abs(m) === 1 ? 0.55 : 0.32, w: 1, dash: true, v: g((x) => x.vwap + m * x.sd), brk, scale: false, tag: false });
    lines.push({ id: "vwap", layer: "vwap", n: "Session VWAP", c: AMB, w: 1.7, v: vwl, brk, scale: false }); }
  lines.push({ id: "avwap", layer: "avwap", n: "Anchored VWAP", c: PU, w: 1.7, v: av, scale: false });
  const marks = [], a0 = av.findIndex((x) => x != null); if (a0 >= 0) marks.push({ i: a0, shape: "dot", pos: "at", p: av[a0], c: PU, layer: "avwap", tip: `Anchored VWAP starts here (${(ANCH.find((x) => x[0] === ST.anchor) || [0, ST.anchor === "dlv" ? "the heaviest delivery day" : "the latest bulk or block deal"])[1].toLowerCase()})` });
  const fp = heatV || fpV ? D.fp || (D.fp = O.clusters(F, B)) : null, by = SPBY[ST.tf], SP = prV ? D.sp || (D.sp = O.sprofiles(F, B, by)) : null;
  if (SP) { const gs = new Set(SP.list.map((g) => g.a)); lines.push({ id: "dpoc", layer: "dpoc", n: "Developing POC", c: "#FFD27A", w: 1.2, v: SP.dpoc, brk: col((j) => gs.has(j)), step: true, scale: false, tag: false }); }
  if (heatV) { const vs = B.v.slice().sort((a, b) => a - b), ref = vs[Math.floor(vs.length * 0.985)] || 1, floor = vs[Math.floor(vs.length * 0.86)] || 0, dots = [];      // volume dots, as on a liquidity map: one per busy bar at its busiest price; size is volume, the green share is estimated buying
    for (let j = 0; j < n; j++) if (B.v[j] >= floor && B.v[j] > 0) { const c = fp.bars[j], buy = (B.d[j] / B.v[j] + 1) / 2; dots.push({ i: j, shape: "bubble", pos: "at", p: c.lo + (c.poc + 0.5) * fp.step, r: 2.5 + 8 * Math.sqrt(Math.min(1.6, B.v[j] / ref)), buy, c: buy >= 0.5 ? UP : DN, layer: "bub",
        tip: `${qty(B.v[j])} shares traded, most of it near ${num(c.lo + (c.poc + 0.5) * fp.step)} · estimated ${Math.round(buy * 100)}% buying` }); }
    dots.sort((a, b) => b.r - a.r); marks.push(...dots); }
  else if (plain) for (const b of V.big) { const j = B.from.findIndex((f, k) => b.i >= f && b.i <= B.to[k]); if (j < 0) continue;
    marks.push({ i: j, shape: "ring", pos: b.side === "sell" ? "above" : "below", c: b.side === "buy" ? UP : b.side === "sell" ? DN : "#C9D1E0", r: Math.min(8, 3.5 + Math.log2(b.x) * 0.8), layer: "big",
      tip: `Big volume ${b.t.slice(11, 16) && !daily ? b.t.slice(11, 16) + " · " : ""}${num(b.x, 1)}× usual · ${sh(b.value)} · leaned ${b.side === "buy" ? "buying" : b.side === "sell" ? "selling" : "two-way"}` }); }
  if (plain || heatV) for (const e of V.EV.list) marks.push({ i: e.j, shape: e.side === "up" ? "up" : "dn", pos: e.side === "up" ? "below" : "above", c: e.side === "up" ? UP : DN, text: e.k, layer: "ev", tip: `${EVN[e.k]}: ${e.d}` });
  const cum = V.EV.cvd, levels = P ? [{ p: P.poc, n: "POC", c: CY, w: 1.5, layer: "va", pri: 6, tip: "the busiest price of the profile range" }, { p: P.vah, n: "VAH", c: CY, dash: true, layer: "va", pri: 3, tip: "top of the value area, where 70% of the volume traded" }, { p: P.val, n: "VAL", c: CY, dash: true, layer: "va", pri: 3, tip: "bottom of the value area, where 70% of the volume traded" }] : [];
  const strong = new Set(["opt", "band", "dlv", "deal"]), nCore = V.L.filter(core).length;
  V.L.forEach((x) => levels.push({ p: x.p, n: x.n, c: LCOL[x.g], dash: strong.has(x.g), dot: !strong.has(x.g), a: strong.has(x.g) ? 0.8 : 0.55, layer: core(x) ? "lv" : "lv2", tag: strong.has(x.g) || /^pd[hlc]$/.test(x.k), pri: PRI[x.g] || 1, tip: x.why }));
  if (SP) for (const g of SP.list) if (g.naked) levels.push({ p: g.pocP, n: "nPOC", c: AMB, dash: true, a: 0.85, layer: "sp", x0: g.b, pri: 4, tip: `busiest price of ${g.name}, not traded since (a naked POC)` });
  let run = 0; const scvd = col((j) => { if (!daily && brk[j]) run = 0; run += B.d[j]; return run; });      // the footprint's running delta restarts every session
  const chips = [...(heatV ? [{ id: "heat", n: "Volume memory", c: "#22C7E6" }, { id: "bub", n: "Volume dots", c: UP }] : []), ...(fpV ? [{ id: "fp", n: "Footprint", c: WH }] : []), ...(SP ? [{ id: "sp", n: `Profile per ${SPN[by]}`, c: "#5B8FD9" }, { id: "dpoc", n: "Developing POC", c: "#FFD27A" }] : []),
    ...(daily ? [] : [{ id: "vwap", n: "Session VWAP", c: AMB, v: vwl }, ...(plain ? [{ id: "bands", n: "Bands ±1σ ±2σ", c: "#8A6A2A" }] : [])]), { id: "avwap", n: "Anchored VWAP", c: PU, v: av },
    ...(P ? [{ id: "va", n: prV ? "Whole-range POC" : "POC", c: CY, v: () => num(P.poc) }, ...(fpV ? [] : [{ id: "profile", n: prV ? "Whole-range profile" : "Profile", c: UP }])] : []), { id: "lv", n: `Levels ${nCore}`, c: V.opt ? PK : "#2DD4BF" }, ...(V.L.length > nCore ? [{ id: "lv2", n: `More levels ${V.L.length - nCore}`, c: "#7F8AA0" }] : []),
    ...(plain || heatV ? [{ id: "ev", n: `Reads ${V.EV.list.length}`, c: WH }] : []), ...(plain ? [{ id: "big", n: "Big volume", c: "#C9D1E0" }] : []), ...(fpV ? [] : [{ id: "vol", n: "Volume", c: GR }, { id: "delta", n: "Est. delta", c: "#E8ECF4", v: B.d, fmt: qty }])];
  const touch = coarse(), hint = fpV ? (touch ? "Pinch to zoom until the numbers show: selling × buying at each price · hold on a cell to read it" : "Selling (left) × buying (right) at each price · boxed = the bar's busiest price · blue bracket = the bar's value area · bright = one side 3× the other · point at a cell to read it")
    : heatV ? "Brighter band = more volume traded at that price recently · dot size = volume, green share = estimated buying · point anywhere to read it"
    : prV ? `One volume profile per ${SPN[by]} · amber = busiest price (POC) · brighter rows = value area (70% of volume) · a POC not traded since runs on as nPOC` : touch ? "Drag to move · pinch to zoom · hold to read a bar" : "Scroll to zoom · drag to move · double-click to reset · click a chip to hide that layer";
  return hd(ckey(), { kind: "of4" + (heatV ? "h" : fpV ? "f" : prV ? "p" : ""), title: ST.sym, sub: ST.tf, label: `${ST.sym} ${O.TF[ST.tf].label} ${heatV ? "volume memory heatmap" : fpV ? "footprint" : prV ? "volume profile per " + SPN[by] : "price with VWAP, volume profile and estimated delta"}`, t: B.t, mode: daily ? "day" : "intra", candles: { o: B.o, h: B.h, l: B.l, c: B.c },
    vol: fpV ? null : B.v, lines, marks, chips, levels, hide: prV ? ["lv2", "lv", "va", "vwap", "avwap", "dpoc"] : ["lv2"], dark: heatV,
    heat: heatV ? { ...(D.mem || (D.mem = O.memory(F, B))), layer: "heat", name: "Volume memory", say: (v, p) => `Volume memory at ${p}: ${qty(v)} shares traded here recently` } : null,
    fp: fpV ? { ...fp, stat: [{ n: "Volume", kind: "vol", v: B.v }, { n: "Delta", kind: "delta", v: B.d }, { n: "Delta %", kind: "pct", v: col((j) => (B.v[j] ? (B.d[j] / B.v[j]) * 100 : null)) }, { n: daily ? "Cum. delta" : "Day delta", kind: "delta", v: scvd }] } : null,
    sprof: SP ? { ...SP, layer: "sp" } : null, view: fpV ? (innerWidth < 700 ? 3 : innerWidth < 1100 ? 8 : 12) : 0, off: fpV ? 1 : undefined,
    zones: P ? [{ lo: P.val, hi: P.vah, c: CY, a: heatV ? 0.03 : 0.055, layer: "va" }] : [], profile: P && !fpV ? { lo: P.lo, step: P.step, vol: P.vol, del: P.del, pocK: P.pocK, vah: P.vah, val: P.val, layer: "profile", name: prV ? "Whole range" : "Profile" } : null,
    panes: fpV ? [] : [{ id: "delta", layer: "delta", n: innerWidth < 700 ? "Estimated delta · line: running total" : "Estimated delta per bar · line: running total (CVD)", h: 104, hm: 84, bars: B.d, line: { v: cum, c: "#C9D1E0" }, fmt: qty }], h: fpV ? 660 : 600, hm: fpV ? 520 : 450, hint });
}
function liveChart(T, R) {                                   // the live tape as a liquidity map: the recorded book as heat, the book now as a column, the last price, every sampled trade as a dot, and the true running delta
  const rows = T.rows, n = rows.length, G = O.tapeGrid(rows), dvs = rows.map((r) => r.dv).filter((x) => x > 0).sort((a, b) => a - b), mx = dvs[Math.floor(dvs.length * 0.95)] || 1, dots = [], marks = [];
  rows.forEach((r, i) => { if (r.dv > 0) dots.push({ i, shape: "bubble", pos: "at", p: r.ltp, r: 2 + 7.5 * Math.sqrt(Math.min(1.8, r.dv / mx)), buy: r.side > 0 ? 1 : r.side < 0 ? 0 : 0.5, c: r.side > 0 ? UP : r.side < 0 ? DN : "#9AA6BA", layer: "prints", tip: `${qty(r.dv)} traded at ${num(r.ltp)} · ${r.side > 0 ? "at the offer (buying)" : r.side < 0 ? "at the bid (selling)" : "between bid and offer"}` }); });
  dots.sort((a, b) => b.r - a.r); marks.push(...dots);
  for (const e of R.ev.slice(-8)) marks.push({ i: e.i, shape: e.side === "up" ? "up" : "dn", pos: "at", p: e.p, c: e.side === "up" ? UP : DN, text: e.k, layer: "lev", tip: e.d });
  return hd(`ofl:${ST.sym}`, { kind: "ofl2", title: ST.sym, sub: `Live · ${POLL} s`, label: `${ST.sym} live tape`, t: rows.map((r) => ist(r.t)), mode: "intra", big: true, tools: true, pan: "free", wheel: "free", off: 8, dark: true, view: innerWidth < 700 ? 90 : 220, marks,
    lines: [{ id: "ask", n: "Offer", c: DN, w: 1, a: 0.85, v: rows.map((r) => r.ask), tag: false, step: true }, { id: "bid", n: "Bid", c: UP, w: 1, a: 0.85, v: rows.map((r) => r.bid), tag: false, step: true }, { id: "ltp", n: "Last", c: "#FFFFFF", w: 1.7, v: rows.map((r) => r.ltp), step: true },
      { id: "hi", c: "#000", a: 0, tag: false, v: rows.map((r) => (r.s.length ? r.s[r.s.length - 1][0] : r.ask)) }, { id: "lo", c: "#000", a: 0, tag: false, v: rows.map((r) => (r.b.length ? r.b[r.b.length - 1][0] : r.bid)) }],
    heat: G ? { lo: G.lo, step: G.step, n: G.n, v: G.v, ref: G.ref, q: G.q, layer: "book", name: "Resting orders", say: (v, p) => `Resting at ${p}: about ${qty(v)} shares (dimmer cells are the size last seen there, outside today's five live levels)` } : null,
    cob: G && G.cob.length ? { rows: G.cob, n: "Book now", layer: "cob" } : null,
    chips: [{ id: "book", n: "Resting orders", c: "#22C7E6" }, { id: "cob", n: "Book now", c: UP }, { id: "prints", n: "Trades", c: UP }, { id: "lev", n: `Reads ${R.ev.length}`, c: WH }, { id: "cvd", n: "Delta", c: "#E8ECF4", v: rows.map((r) => r.side * r.dv), fmt: qty }],
    panes: [{ id: "cvd", layer: "cvd", n: innerWidth < 700 ? "Delta per sample · line: running total" : "Delta per sample (trades at the offer − trades at the bid) · line: running total (CVD)", h: 104, hm: 84, bars: rows.map((r) => r.side * r.dv), line: { v: R.cvd, c: "#C9D1E0" }, fmt: qty }],
    h: 600, hm: 450, hint: "Brighter band = more shares resting at that price · dimmer = last seen, now outside the five live levels · dot = traded volume, green at the offer, red at the bid" });
}
function bookHtml() {                                        // the depth ladder: offers above, bids below, the spread between them
  const q = ST.book, K = O.book(q);
  if (!q) return `<div class="note">${ST.bookErr ? esc(ST.bookErr) : "Loading the order book from Angel One…"}</div>`;
  if (!K) return `<div class="note">No bids and offers right now${mktOpen() ? "" : ": the market is closed, so the book is empty"}. Day VWAP ${q.vwap ? num(q.vwap) : "—"} · last ${num(q.ltp)}.</div>`;
  const bar = (v) => `<i style="width:${((v / K.max) * 100).toFixed(0)}%"></i>`, wb = K.bidWall && K.bidWall.price, ws = K.askWall && K.askWall.price;
  const ask = q.sell.filter((x) => x.price > 0).slice().reverse().map((r) => `<div class="of-dl s${r.price === ws ? " w" : ""}"><span></span><b>${num(r.price)}</b><span class="q">${bar(r.quantity)}<em>${qty(r.quantity)}</em><small>${r.orders}</small></span></div>`).join("");
  const bid = q.buy.filter((x) => x.price > 0).map((r) => `<div class="of-dl b${r.price === wb ? " w" : ""}"><span class="q">${bar(r.quantity)}<em>${qty(r.quantity)}</em><small>${r.orders}</small></span><b>${num(r.price)}</b><span></span></div>`).join("");
  const wall = K.bidWall || K.askWall ? `<div class="fl ${K.bidWall ? "ok" : "watch"}"><b>${K.bidWall ? "Bid wall" : "Offer wall"} at ${num((K.bidWall || K.askWall).price)}</b><span>${qty((K.bidWall || K.askWall).quantity)} shares, over half of that side's five levels. Walls can be pulled: a level to watch, not a promise.</span></div>` : "";
  return `<div class="of-dom"><div class="of-dh"><span>Bid size</span><span>Price</span><span>Offer size</span></div>${ask}<div class="of-dm"><span>spread ${num(K.spread)} <small>${num(K.spreadPct, 3)}%</small></span><b class="${q.ltp >= (q.prev || q.ltp) ? "up" : "dn"}">${num(q.ltp)}</b><span>last ${q.lastQty == null ? "—" : qty(q.lastQty)}</span></div>${bid}</div>
    <div class="of-imb"><i style="width:${(50 + (K.imb5 || 0) / 2).toFixed(0)}%"></i></div>
    <div class="of-bs"><span>5-level imbalance <b class="${cls(K.imb5)}">${sgn(K.imb5, 0)}%</b> <small>${qty(K.bq)} bid · ${qty(K.sq)} offered</small></span><span>All pending orders <b class="${cls(K.imbAll)}">${K.imbAll == null ? "—" : sgn(K.imbAll, 0) + "%"}</b> <small>${qty(q.totBuy)} buy · ${qty(q.totSell)} sell</small></span>
      <span>Day VWAP <b>${q.vwap ? num(q.vwap) : "—"}</b></span>${q.lower && q.upper ? `<span>Circuits <b>${num(q.lower)} – ${num(q.upper)}</b></span>` : ""}</div>${wall ? `<div class="flags" style="margin-top:10px">${wall}</div>` : ""}
    <div class="mini">Angel One · ${q.time ? esc(String(q.time)) : "time not given"}${mktOpen() ? ` · sampled every ${POLL} seconds` : " · market closed"} · best five levels only: this feed shows no deeper book</div>`;
}
function tapeHtml() {                                        // time and sales, as far as a sampled feed allows: the volume traded between two samples, and which side took it
  const T = ST.tape[ST.sym], rows = T ? T.rows.filter((r) => r.dv > 0) : []; if (!rows.length) return `<div class="note">${mktOpen() ? "Recording. Trades appear here within a few seconds." : "The tape records while this page is open in market hours (9:15 am to 3:30 pm). Nothing is stored outside this tab."}</div>`;
  const R = O.tapeRead(T.rows), tot = R.buy + R.sell || 1, big = new Set(R.big.map((r) => r.t));
  return `<div class="of-tk"><span>At the offer <b class="up">${qty(R.buy)}</b></span><span>At the bid <b class="dn">${qty(R.sell)}</b></span><span>Delta <b class="${cls(R.buy - R.sell)}">${sgn(((R.buy - R.sell) / tot) * 100, 0)}%</b></span><span>${(() => { const m = Math.round((Math.max(...T.rows.map((r) => r.t)) - Math.min(...T.rows.map((r) => r.t))) / 60000); return m < 1 ? "under a minute recorded" : m + " min recorded"; })()}</span></div>
    <div class="of-tp">${rows.slice(-14).reverse().map((r) => `<div class="${r.side > 0 ? "b" : r.side < 0 ? "s" : ""}${big.has(r.t) ? " big" : ""}"><span>${ist(r.t).slice(11)}</span><b>${num(r.ltp)}</b><em>${qty(r.dv)}</em><i>${r.side > 0 ? "offer" : r.side < 0 ? "bid" : "mid"}</i></div>`).join("")}</div>`;
}
const chips = () => { const a = [...new Set([...(S.pf && S.pf.lots ? S.pf.lots.map((l) => l.sym) : []), ...((S.wl && S.wl.rows) || []).map((r) => r.sym || r.symbol).filter(Boolean)])].slice(0, 14);
  return a.length ? `<div class="of-chips">${a.map((s) => `<button class="chip${s === ST.sym ? " g" : ""}" data-act="ofpick" data-s="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : ""; };

const EVN = { ABS: "Absorption", REJ: "Rejection", EXH: "Exhaustion", TRAP: "Trapped traders", DIV: "Delta divergence", WALL: "Large order", PULL: "Order pulled", SWEEP: "Sweep" };
export function page() {
  if (!ST.timer) ST.timer = setInterval(tick, 1000);
  const daily = ST.tf === "1D", RG = daily ? RANGES.day : RANGES.intra, live = ST.view === "live";
  const find = `<form id="offind" class="of-find"><input name="sym" value="${esc(ST.sym)}" placeholder="NSE ticker, for example SBIN" aria-label="NSE ticker" autocomplete="off" spellcheck="false" autocapitalize="characters"><button class="btn pri" type="submit">Open</button><div id="of-sug" class="of-sug" role="listbox" aria-label="Matching tickers"></div></form>`;
  const head = `<div class="hd"><div><h1>Order flow</h1><div class="sub">Session profiles, volume heatmap, footprint, VWAP, key levels and a live tape, for any NSE share</div></div></div>`;
  if (!ST.sym) return `<div class="of">${head}<div class="ctl of-bar">${find}</div>${chips()}<div class="card"><div class="empty"><b>Pick a stock</b>Type any NSE ticker. It does not need to be an F&amp;O stock: every share Angel One lists works, on 5-minute to daily charts.</div></div></div>`;
  const bar = `<div class="ctl of-bar">${find}<div class="seg of-vw" role="group" aria-label="View">${VIEWS.map(([k, l]) => `<button class="${k === ST.view ? "on" : ""}" data-act="ofview" data-v="${k}" aria-pressed="${k === ST.view}">${l}${k === "live" && mktOpen() ? '<i class="of-rec"></i>' : ""}</button>`).join("")}</div>
    <div class="seg of-tf" role="group" aria-label="Timeframe">${Object.keys(O.TF).map((k) => `<button class="${k === ST.tf && !live ? "on" : ""}" data-act="oftf" data-v="${k}" aria-pressed="${k === ST.tf && !live}">${k}</button>`).join("")}</div>
    <button class="btn sm rf" data-act="ofrefresh">Refresh</button></div><div class="ctl of-bar2">${live ? "" : `<select data-of="range" aria-label="Volume profile range">${RG.map(([v, l]) => `<option value="${v}"${ST.range === v ? " selected" : ""}>Profile: ${l}</option>`).join("")}</select>
    <select data-of="anchor" aria-label="Anchored VWAP from">${[...ANCH, ...((ST.x[ST.sym] || {}).dlv ? [["dlv", "The heaviest delivery day"]] : []), ...(((ST.x[ST.sym] || {}).deals || []).length ? [["deal", "The latest bulk or block deal"]] : [])].map(([v, l]) => `<option value="${v}"${ST.anchor === v ? " selected" : ""}>Anchor: ${l}</option>`).join("")}</select>`}${chips()}</div>`;
  const V = view(), T = ST.tape[ST.sym], R = T && T.rows.length ? O.tapeRead(T.rows) : null;
  const bookCard = `<h2>Depth <span>the five best bids and offers</span></h2><div class="card pad" id="of-book">${bookHtml()}</div><h2>Tape <span>sampled trades, newest first</span></h2><div class="card pad" id="of-tape">${tapeHtml()}</div>`;
  if (!V) return `<div class="of">${head}${bar}<div class="card"><div class="note">${ST.err ? `<span class="dn">${esc(ST.err)}</span>${/ticker list/.test(ST.err) ? ` If it trades on NSE in the trade-to-trade (BE) or SME series, it appears after the next Market data run with this stage's market_export.py.${ST.near && ST.near.length ? `<div class="of-near">Close matches: ${ST.near.map((h) => `<button class="chip" data-act="ofpick" data-s="${esc(h.s)}">${esc(h.s)}</button>`).join("")}</div>` : ""}` : ""}` : "Loading candles from Angel One…"}</div></div>${ST.err ? "" : bookCard}</div>`;
  const P = V.P, sv = V.sv[V.sv.length - 1], av = V.av[V.av.length - 1], px = V.last, kp = (l, v, s = "", c = "") => `<div><span>${l}</span><b class="${c}">${v}</b><small>${s}</small></div>`;
  const where = P ? (px > P.vah ? ["Above value", "up"] : px < P.val ? ["Below value", "dn"] : ["Inside value", ""]) : ["—", ""];
  const k1 = [kp(`${esc(ST.sym)} last`, num(px), `${nice(V.lastDay)} · ${O.TF[ST.tf].label}`), kp(daily ? "Anchored VWAP" : "Session VWAP", num(daily ? av.vwap : sv.vwap), `price is ${pc((px / (daily ? av.vwap : sv.vwap) - 1) * 100, 2)} from it`, px >= (daily ? av.vwap : sv.vwap) ? "up" : "dn"),
    kp("Busiest price (POC)", P ? num(P.poc) : "—", P ? `value area ${num(P.val)} – ${num(P.vah)}` : ""), kp("Price against value", where[0], P ? "where 70% of the volume traded" : "", where[1])];
  const k2 = [kp(daily ? "Anchored from" : "Anchored VWAP", daily ? nice(V.F.t[V.aStart].slice(0, 10)) : num(av.vwap), daily ? (ANCH.find((a) => a[0] === ST.anchor) || [0, ST.anchor === "dlv" ? "the heaviest delivery day" : "the latest bulk or block deal"])[1].toLowerCase() : `from ${nice(V.F.t[V.aStart].slice(0, 10))} · ${pc((px / av.vwap - 1) * 100, 2)}`, px >= av.vwap ? "up" : "dn"),
    R && R.buy + R.sell > 0 ? kp("Live delta, recorded", qty(R.buy - R.sell), `${qty(R.buy)} at the offer · ${qty(R.sell)} at the bid`, cls(R.buy - R.sell)) : kp("Estimated delta, latest session", qty(V.dToday), V.dayVol ? `${sgn((V.dToday / V.dayVol) * 100, 0)}% of that session's volume` : "", cls(V.dToday)),
    kp("Estimated delta, whole chart", qty(V.dAll), P ? `${sgn((V.dAll / (V.B.v.reduce((a, b) => a + b, 0) || 1)) * 100, 0)}% of volume` : "", cls(V.dAll)), kp("Big-volume bars", String(V.big.length), V.big.length ? `largest ${sh(V.big[0].value)} at ${num(V.big[0].x, 1)}× usual` : `none at ${daily ? 3 : 4}× usual or more`)];
  // what the flow says: auction context, where price sits, then the latest effort-against-result reads
  const fl = (c, t, d, extra = "") => `<div class="fl ${c === "up" ? "ok" : c === "dn" ? "alert" : "info"}"${extra}><b>${esc(t)}</b><span>${esc(d)}</span></div>`;
  const evs = V.EV.list.slice(-4).reverse().map((e) => fl(e.side, `${EVN[e.k]} · ${nice(V.B.t[e.j].slice(0, 10)).replace(/ \d{4}$/, "")}${daily ? "" : " " + V.B.t[e.j].slice(11, 16)}`, e.d[0].toUpperCase() + e.d.slice(1) + ".", ` data-act="ofbar" data-j="${e.j}" tabindex="0" title="Show this bar on the chart"`));
  const lev = R ? R.ev.slice(-3).reverse().map((e) => fl(e.side, `Live · ${EVN[e.k]} · ${ist(T.rows[e.i].t).slice(11)}`, e.d[0].toUpperCase() + e.d.slice(1) + ".")) : [];
  const reads = `<div class="flags">${[...lev, ...V.A.map(([c, t, d]) => fl(c, t, d)), ...V.read.map(([c, t, d]) => fl(c, t, d)), ...evs].join("")}</div>`;
  const thin = P && P.thin.length ? `<div class="mini">Thin zones inside the value area (little volume traded, price tends to move through quickly): ${[...new Set(P.thin.map((p) => num(p, p < 100 ? 2 : 1)))].slice(0, 6).join(" · ")}</div>` : "";
  // key levels, nearest the price in the middle, with any confluence zone marked
  const zone = (p) => V.Z.find((z) => p >= z.lo - 1e-9 && p <= z.hi + 1e-9), grp = { ...GRP, day: daily ? "Averages" : "Today" };
  const lrow = (x) => { const z = zone(x.p), d = (x.p / px - 1) * 100; return `<tr class="${x.g}"><td><b>${esc(x.n)}</b>${z ? ` <span class="chip a">confluence ×${z.n}</span>` : ""}<small>${esc(x.why)}</small></td><td class="r"><b>${num(x.p)}</b></td><td class="r ${cls(d)}">${sgn(d, 2)}%</td><td class="mu">${grp[x.g]}</td></tr>`; };
  const nearL = V.L.filter((x) => Math.abs(x.p / px - 1) <= 0.04 || WALL.has(x.g)), shown = ST.lvAll ? V.L : nearL, up = shown.filter((x) => x.p >= px), dn = shown.filter((x) => x.p < px);
  const more = V.L.length > nearL.length ? `<button class="btn sm of-all" data-act="oflv">${ST.lvAll ? "Show only the walls and the levels within 4%" : `Show all ${V.L.length} levels`}</button>` : "";
  const lvT = V.L.length ? `<div class="card tw"><table class="tb of-kl"><thead><tr><th>Level</th><th class="r">Price</th><th class="r">From last</th><th>Kind</th></tr></thead><tbody>${up.map(lrow).join("")}<tr class="now"><td><b>Last price</b></td><td class="r"><b>${num(px)}</b></td><td></td><td></td></tr>${dn.map(lrow).join("")}</tbody></table></div>${more}` : `<div class="card"><div class="note">No levels yet: they need at least two sessions of candles.</div></div>`;
  const optNote = V.opt ? `Option walls are from the evening's options map (expiry ${esc(String(V.opt.exp || "—"))}, put-call ratio ${V.opt.pcr != null ? num(V.opt.pcr, 2) : "—"}); they move only when you run the F&O data.` : `${esc(ST.sym)} has no options here. Its walls are the day's price band, the heaviest delivery days, reported bulk and block deals and the volume shelves.`;
  // delivery (NSE's daily figure, for every share) and reported bulk and block deals
  const DV = V.DV, k40 = DV ? Math.max(0, DV.pct.length - 40) : 0;
  const dlvCard = DV ? `<h2>Delivery <span>shares taken home, not day-traded · NSE, to ${esc(nice(DV.day))}</span></h2><div class="card kp kp3 in of-kp" style="margin:0 0 8px">${kp("Latest session", DV.last == null ? "—" : num(DV.last, 0) + "%", "of the volume was delivered")}${kp("Last 5 sessions", DV.r5 == null ? "—" : num(DV.r5, 0) + "%", DV.a20 ? `${sgn((DV.r5 / DV.a20 - 1) * 100, 0)}% against usual` : "", DV.a20 && DV.r5 >= 1.2 * DV.a20 ? "up" : "")}${kp("Usual (20 sessions)", DV.a20 == null ? "—" : num(DV.a20, 0) + "%", "the share's own normal")}</div>
    <div class="card pad">${lineChart(DV.dates.slice(k40), [{ n: "Delivered", c: "#2DD4BF", v: DV.pct.slice(k40) }], { h: 120, bars: true, barColor: (v) => (DV.a20 && v >= 1.4 * DV.a20 ? "#2DD4BF" : "#3B4A63"), fmt: (v) => num(v, 0) + "%" })}${DV.read ? `<div class="flags" style="margin-top:10px">${fl(DV.read[0], DV.read[1], DV.read[2])}</div>` : ""}
    ${DV.days.length ? `<div class="mini" style="margin-top:8px">Heaviest delivery days (marked on the chart as levels): ${DV.days.map((x) => `<b>${esc(nice(x.day).replace(/ \d{4}$/, ""))}</b> ${num(x.pct, 0)}% delivered, ${num(x.x, 1)}× usual, closed ${num(x.close)}`).join(" · ")}</div>` : ""}</div>` : "";
  const dealCard = V.DR.length ? `<h2>Bulk and block deals <span>reported to the exchange · ${V.DR.length} line${V.DR.length === 1 ? "" : "s"}</span></h2><div class="card tw"><table class="tb"><thead><tr><th>Day</th><th>Deal</th><th>Who</th><th class="r">Shares</th><th class="r">Avg price</th><th class="r">Value</th></tr></thead><tbody>${V.DR.slice(0, 8).map((x) => `<tr><td>${esc(nice(x.day).replace(/ \d{4}$/, ""))}</td><td><span class="${x.side === "buy" ? "up" : "dn"}">${esc(x.kind)} ${x.side}</span></td><td class="of-who">${esc(x.who[0] || "—")}${x.who.length > 1 ? ` <small>+${x.who.length - 1} more</small>` : ""}</td><td class="r">${qty(x.qty)}</td><td class="r">${num(x.price)}</td><td class="r">₹${num(x.cr, 1)} Cr</td></tr>`).join("")}</tbody></table></div>` : "";
  const bigT = V.big.length ? `<div class="card tw"><table class="tb of-big"><thead><tr><th>When</th><th class="r">Price</th><th class="r">Shares</th><th class="r">Value</th><th class="r">Against usual</th><th>Leaned</th></tr></thead><tbody>${V.big.map((b) => `<tr data-act="ofbar" data-i="${b.i}" tabindex="0" title="Show this bar on the chart"><td>${esc(nice(b.t.slice(0, 10)))} ${daily ? "" : esc(b.t.slice(11, 16))}</td><td class="r">${num(b.price)}</td><td class="r">${qty(b.vol)}</td><td class="r">${sh(b.value)}</td><td class="r">${num(b.x, 1)}×</td><td><span class="${b.side === "buy" ? "up" : b.side === "sell" ? "dn" : "mu"}">${b.side === "buy" ? "Buying" : b.side === "sell" ? "Selling" : "Two-way"}</span></td></tr>`).join("")}</tbody></table></div>` : `<div class="card"><div class="note">No bar reached ${daily ? 3 : 4} times its usual volume in this window.</div></div>`;
  const liveCard = T && T.rows.length >= 4 ? `<div class="card hdc-card">${liveChart(T, R)}</div>`
    : `<div class="card"><div class="empty"><b>${mktOpen() ? "Recording the tape…" : "The live tape records in market hours"}</b>${mktOpen() ? `A sample of the book is taken every ${POLL} seconds while this page is open. The chart appears after a few samples.` : "Open this page between 9:15 am and 3:30 pm and leave it open: every 3 seconds it records the five best bids and offers and the volume traded, and draws them as a liquidity map with trade dots and a true running delta. Until then, Profiles, Heatmap and Footprint show the same ideas from candle history."}</div></div>`;
  return `<div class="of">${head}${bar}
    ${live ? liveCard : `<div class="card hdc-card">${chart(V)}${thin}</div>`}
    <div class="card kp kp4 of-kp">${k1.join("")}</div><div class="card kp kp4 of-kp">${k2.join("")}</div>
    <div class="of-2"><div>${bookCard}${dlvCard}${dealCard}</div><div><h2>What the flow says <span>readings, not signals</span></h2><div class="card pad">${reads}</div><h2>Key levels <span>${V.Z.length ? `${V.Z.length} confluence zone${V.Z.length === 1 ? "" : "s"}` : "sorted by price"}</span></h2>${lvT}<div class="mini" style="padding:8px 2px 0">${optNote}</div></div></div>
    <h2>Big-volume bars <span>pick a row to see it on the chart</span></h2>${bigT}
    <div class="note" style="padding:14px 2px"><b>What is exact and what is estimated.</b> VWAP, the volume profiles, the heatmap and the footprint's volume at each price come from Angel One ${esc(O.TF[ST.tf].fine.replace("_", " ").toLowerCase())} candles and are exact to that candle size. In history, the split into buying and selling is an estimate from where each candle closed in its range, because this feed has no trade-by-trade record. The heatmap is volume memory: at every bar it shows the volume traded at each price so far, with older trading fading. It shows where shares changed hands, not resting orders, because nobody sells past order-book depth for NSE shares to a retail account. The live tape is different: it uses the real bid, offer and traded volume, sampled every ${POLL} seconds from the five best levels while this page is open. Its map keeps the size last seen at prices that have left the five live levels, drawn dimmer because it is no longer confirmed. It is not every trade and not the full order book; a full-depth liquidity map needs a paid 20-level or tick-by-tick feed. A big-volume bar is ${daily ? "an hour" : "a bar"} with several times the usual volume for that time of day. The reads (absorption, rejection, exhaustion, trapped traders, divergence) follow fixed rules and have not been backtested here as trade signals. Not investment advice.</div></div>`;
}
