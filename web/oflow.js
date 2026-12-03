// Arka Trades · Order flow (stage 50): VWAP, volume profile, estimated delta, big-volume bars and the live five-level book, for ANY NSE share
// Angel One lists (F&O or not), on 5-minute to daily charts. The maths is in ofmath.js. Candles and quotes only: read-only data, no orders.
import { S, api, paint, esc, num, sgn, pc, cls, rs, nice, toast } from "./app.js";
import * as O from "./ofmath.js";
import { hd, hdFocus } from "./hdchart.js";

const ST = { sym: "", tf: "15m", range: "all", anchor: "low", data: {}, state: "idle", err: "", book: null, bookAt: 0, bookErr: "", timer: null, busyBook: false };
const UP = "#36C68B", DN = "#F0626B", AMB = "#F5A524", CY = "#6CB8F5", PU = "#A98FF3", GR = "#56617A";
const RANGES = { intra: [["all", "Everything shown"], ["5", "Last 5 sessions"], ["1", "Latest session"]], day: [["all", "All 250 days"], ["60", "Last 60 days"], ["20", "Last 20 days"]] };
const ANCH = [["low", "The lowest low"], ["high", "The highest high"], ["vol", "The biggest-volume day"], ["start", "The start of the chart"]];
const mktOpen = () => { const n = new Date(Date.now() + 19800000), m = n.getUTCHours() * 60 + n.getUTCMinutes(), d = n.getUTCDay(); return d >= 1 && d <= 5 && m >= 555 && m <= 930; };
const key = () => ST.sym + "|" + ST.tf;
const sh = (v) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e7 ? "₹" + num(a / 1e7, 2) + " Cr" : a >= 1e5 ? "₹" + num(a / 1e5, 2) + " L" : "₹" + num(a, 0)); };
const qty = (v) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e7 ? num(a / 1e7, 2) + " Cr" : a >= 1e5 ? num(a / 1e5, 2) + " L" : a >= 1e3 ? num(a / 1e3, 1) + "K" : num(a, 0)); };

async function load(force) {
  if (!ST.sym) return; const k = key(), tf = O.TF[ST.tf];
  if (ST.data[k] && !force && Date.now() - ST.data[k].at < (mktOpen() ? 120000 : 3600000)) return;
  ST.state = "loading"; ST.err = ""; paint();
  try { const d = await api(`/api/angel?op=candles&s=${encodeURIComponent(ST.sym)}&i=${tf.fine}&days=${tf.days}`), F = O.clean(d);
    if (F.t.length < 10) throw new Error("Angel One sent too few candles for " + ST.sym + ".");
    ST.data[k] = { at: Date.now(), F, B: O.aggregate(F, tf.mins) }; ST.state = "ready"; }
  catch (e) { ST.err = e.message === "signed out" ? "" : /No Angel One token/.test(e.message) ? `${ST.sym} is not in Angel One's NSE list. Check the ticker.` : e.message; ST.state = "idle"; }
  paint();
}
async function loadBook() {
  if (!ST.sym || ST.busyBook) return; ST.busyBook = true; const sym = ST.sym;
  try { const d = await api("/api/angel?op=depth&s=" + encodeURIComponent(sym)); if (sym === ST.sym) { ST.book = d; ST.bookAt = Date.now(); ST.bookErr = ""; } }
  catch (e) { if (sym === ST.sym && !ST.book) ST.bookErr = e.message === "signed out" ? "" : e.message; }
  ST.busyBook = false; const el = document.getElementById("of-book"); if (el && S.tab === "oflow") el.innerHTML = bookHtml(); else if (S.tab === "oflow") paint();
}
function tick() { if (S.tab === "oflow" && ST.sym && !document.hidden && (mktOpen() || !ST.book)) loadBook(); }
export function open(sym) { ST.sym = String(sym || "").toUpperCase().replace(/[^A-Z0-9&_-]/g, ""); ST.book = null; ST.bookErr = ""; if (ST.sym) { load(); loadBook(); } paint(); }
export function act(name, el) {
  if (name === "oftf") { ST.tf = el.dataset.v; ST.range = "all"; load(); return paint(); }
  if (name === "ofpick") return open(el.dataset.s);
  if (name === "ofrefresh") { load(true); loadBook(); return; }
  if (name === "ofbar") { const D = ST.data[key()], i = +el.dataset.i; if (!D) return; const j = D.B.from.findIndex((f, k) => i >= f && i <= D.B.to[k]); if (j >= 0) hdFocus(`of:${ST.sym}:${ST.tf}`, j); return; }      // a row of the big-volume table: bring that bar to the middle of the chart
}
export function input(el) { if (el.dataset.of === "range") ST.range = el.value; if (el.dataset.of === "anchor") ST.anchor = el.value; paint(); }
export function submit(form) { const v = new FormData(form).get("sym"); if (!String(v || "").trim()) return toast("Type a stock's NSE ticker"); open(v); }

function view() {                                            // everything the chart needs for the chosen stock, timeframe, profile range and anchor
  const D = ST.data[key()]; if (!D) return null;
  const { F, B } = D, daily = ST.tf === "1D", days = [...new Set(F.t.map((t) => t.slice(0, 10)))], n = ST.range === "all" ? days.length : Math.min(days.length, +ST.range);
  const firstDay = days[days.length - n], i0 = F.t.findIndex((t) => t.slice(0, 10) >= firstDay), P = O.profile(F, i0), sv = O.sessionVwap(F);
  let aIdx = 0;                                              // the anchored VWAP's first fine bar
  if (ST.anchor === "low") { let m = Infinity; F.l.forEach((x, i) => { if (x < m) { m = x; aIdx = i; } }); }
  else if (ST.anchor === "high") { let m = -Infinity; F.h.forEach((x, i) => { if (x > m) { m = x; aIdx = i; } }); }
  else if (ST.anchor === "vol") { const dv = {}; F.t.forEach((t, i) => { dv[t.slice(0, 10)] = (dv[t.slice(0, 10)] || 0) + F.v[i]; }); const top = Object.entries(dv).sort((a, b) => b[1] - a[1])[0][0]; aIdx = F.t.findIndex((t) => t.slice(0, 10) === top); }
  const aStart = F.t.findIndex((t) => t.slice(0, 10) === F.t[aIdx].slice(0, 10)), av = O.vwapFrom(F, aStart), avAt = new Map(av.map((x) => [x.i, x]));
  const big = O.bigBars(F, daily ? 3 : 4), last = ST.book && ST.book.ltp > 0 ? ST.book.ltp : F.c[F.c.length - 1];
  const dayV = {}; let dToday = 0, dAll = 0; B.d.forEach((x) => { dAll += x; }); const lastDay = days[days.length - 1]; const dl = O.estDelta(F); F.t.forEach((t, i) => { if (t.slice(0, 10) === lastDay) { dToday += dl[i]; dayV.v = (dayV.v || 0) + F.v[i]; } });
  return { F, B, P, sv, av, avAt, aStart, big, last, daily, days, i0, dToday, dayVol: dayV.v || 0, dAll, lastDay, read: O.read(F, B, P, daily ? av : sv, last) };
}
function chart(V) {                                          // the spec for the HD chart: candles, volume, VWAPs, value area, big-volume marks, the profile strip and the delta pane
  const { F, B, P, sv, avAt, daily } = V, n = B.t.length, day = (j) => B.t[j].slice(0, 10), coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const lines = [], col = (f) => { const a = new Array(n).fill(null); for (let j = 0; j < n; j++) a[j] = f(j); return a; }, brk = col((j) => j > 0 && day(j) !== day(j - 1));
  let vw = null; const av = col((j) => { const x = avAt.get(B.to[j]); return x ? x.vwap : null; });
  if (!daily) { const g = (f) => col((j) => { const x = sv[B.to[j]]; return x ? f(x) : null; }); vw = g((x) => x.vwap);
    for (const [k, m] of [["u2", 2], ["u1", 1], ["d1", -1], ["d2", -2]]) lines.push({ id: k, layer: "bands", n: `VWAP ${m > 0 ? "+" : "−"}${Math.abs(m)}σ`, c: AMB, a: Math.abs(m) === 1 ? 0.55 : 0.32, w: 1, dash: true, v: g((x) => x.vwap + m * x.sd), brk, scale: false, tag: false });
    lines.push({ id: "vwap", layer: "vwap", n: "Session VWAP", c: AMB, w: 1.7, v: vw, brk, scale: false }); }
  lines.push({ id: "avwap", layer: "avwap", n: "Anchored VWAP", c: PU, w: 1.7, v: av, scale: false });
  const marks = [], a0 = av.findIndex((x) => x != null); if (a0 >= 0) marks.push({ i: a0, shape: "dot", pos: "at", p: av[a0], c: PU, layer: "avwap", tip: `Anchored VWAP starts here (${ANCH.find((x) => x[0] === ST.anchor)[1].toLowerCase()})` });
  for (const b of V.big) { const j = B.from.findIndex((f, k) => b.i >= f && b.i <= B.to[k]); if (j < 0) continue;
    marks.push({ i: j, shape: "ring", pos: b.side === "sell" ? "above" : "below", c: b.side === "buy" ? UP : b.side === "sell" ? DN : "#C9D1E0", r: Math.min(8, 3.5 + Math.log2(b.x) * 0.8), layer: "big",
      tip: `Big volume ${b.t.slice(11, 16) && !daily ? b.t.slice(11, 16) + " · " : ""}${num(b.x, 1)}× usual · ${sh(b.value)} · leaned ${b.side === "buy" ? "buying" : b.side === "sell" ? "selling" : "two-way"}` }); }
  const cum = []; let c0 = 0; B.d.forEach((x) => { c0 += x; cum.push(c0); });
  const chips = [...(daily ? [] : [{ id: "vwap", n: "Session VWAP", c: AMB, v: vw }, { id: "bands", n: "Bands ±1σ ±2σ", c: "#8A6A2A" }]), { id: "avwap", n: "Anchored VWAP", c: PU, v: av },
    ...(P ? [{ id: "va", n: "POC", c: CY, v: () => num(P.poc) }, { id: "profile", n: "Profile", c: UP }] : []), { id: "big", n: "Big volume", c: "#C9D1E0" }, { id: "vol", n: "Volume", c: GR }, { id: "delta", n: "Est. delta", c: "#E8ECF4", v: B.d, fmt: qty }];
  return hd(`of:${ST.sym}:${ST.tf}`, { kind: "of", title: ST.sym, sub: ST.tf, label: `${ST.sym} ${O.TF[ST.tf].label} price with VWAP, volume profile and estimated delta`, t: B.t, mode: daily ? "day" : "intra", candles: { o: B.o, h: B.h, l: B.l, c: B.c }, vol: B.v, lines, marks, chips,
    zones: P ? [{ lo: P.val, hi: P.vah, c: CY, a: 0.055, layer: "va" }] : [], levels: P ? [{ p: P.poc, n: "POC", c: CY, w: 1.5, layer: "va" }, { p: P.vah, n: "VAH", c: CY, dash: true, layer: "va" }, { p: P.val, n: "VAL", c: CY, dash: true, layer: "va" }] : [],
    profile: P ? { lo: P.lo, step: P.step, vol: P.vol, del: P.del, pocK: P.pocK, vah: P.vah, val: P.val, layer: "profile" } : null,
    panes: [{ id: "delta", layer: "delta", n: "Estimated delta per bar · line: running total", h: 104, hm: 84, bars: B.d, line: { v: cum, c: "#C9D1E0" }, fmt: qty }],
    h: 580, hm: 440, hint: coarse ? "Drag to move · pinch to zoom · hold to read a bar" : "Scroll to zoom · drag to move · double-click to reset · click a chip to hide that layer" });
}
function bookHtml() {
  const q = ST.book, K = O.book(q);
  if (!q) return `<div class="note">${ST.bookErr ? esc(ST.bookErr) : "Loading the order book from Angel One…"}</div>`;
  if (!K) return `<div class="note">No bids and offers right now${mktOpen() ? "" : ": the market is closed, so the book is empty"}. Day VWAP ${q.vwap ? num(q.vwap) : "—"} · last ${num(q.ltp)}.</div>`;
  const row = (r, side) => `<div class="of-lv ${side}"><span class="q">${qty(r.quantity)}<small>${r.orders} order${r.orders === 1 ? "" : "s"}</small></span><span class="p">${num(r.price)}</span><i style="width:${((r.quantity / K.max) * 100).toFixed(0)}%"></i></div>`;
  const wall = K.bidWall || K.askWall ? `<div class="fl ${K.bidWall ? "ok" : "watch"}"><b>${K.bidWall ? "Bid wall" : "Offer wall"} at ${num((K.bidWall || K.askWall).price)}</b><span>${qty((K.bidWall || K.askWall).quantity)} shares, over half of that side's five levels. Walls can be pulled: treat as a level to watch, not a promise.</span></div>` : "";
  return `<div class="of-bk"><div><div class="of-bh"><b class="up">Bids</b><span>${qty(K.bq)} in 5 levels</span></div>${q.buy.filter((x) => x.price > 0).map((r) => row(r, "b")).join("")}</div>
      <div><div class="of-bh"><b class="dn">Offers</b><span>${qty(K.sq)} in 5 levels</span></div>${q.sell.filter((x) => x.price > 0).map((r) => row(r, "s")).join("")}</div></div>
    <div class="of-imb"><i style="width:${(50 + (K.imb5 || 0) / 2).toFixed(0)}%"></i></div>
    <div class="of-bs"><span>5-level imbalance <b class="${cls(K.imb5)}">${sgn(K.imb5, 0)}%</b></span><span>All pending orders <b class="${cls(K.imbAll)}">${K.imbAll == null ? "—" : sgn(K.imbAll, 0) + "%"}</b> <small>${qty(q.totBuy)} buy · ${qty(q.totSell)} sell</small></span>
      <span>Spread <b>${num(K.spread)}</b> <small>${num(K.spreadPct, 3)}%</small></span><span>Day VWAP <b>${q.vwap ? num(q.vwap) : "—"}</b></span><span>Last trade <b>${q.lastQty == null ? "—" : qty(q.lastQty)}</b> <small>at ${num(q.ltp)}</small></span>
      ${q.lower && q.upper ? `<span>Circuits <b>${num(q.lower)} – ${num(q.upper)}</b></span>` : ""}</div>${wall ? `<div class="flags" style="margin-top:10px">${wall}</div>` : ""}
    <div class="mini">Angel One · ${q.time ? esc(String(q.time)) : "time not given"}${mktOpen() ? " · refreshes every 5 seconds" : " · market closed"} · best five levels only, the exchange shows no more through this feed</div>`;
}
const chips = () => { const a = [...new Set([...(S.pf && S.pf.lots ? S.pf.lots.map((l) => l.sym) : []), ...((S.wl && S.wl.rows) || []).map((r) => r.sym || r.symbol).filter(Boolean)])].slice(0, 14);
  return a.length ? `<div class="of-chips">${a.map((s) => `<button class="chip${s === ST.sym ? " g" : ""}" data-act="ofpick" data-s="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : ""; };

export function page() {
  if (!ST.timer) ST.timer = setInterval(tick, 5000);
  const daily = ST.tf === "1D", RG = daily ? RANGES.day : RANGES.intra;
  const find = `<form id="offind" class="of-find"><input name="sym" value="${esc(ST.sym)}" placeholder="NSE ticker, for example SBIN" aria-label="NSE ticker" autocomplete="off" spellcheck="false" autocapitalize="characters"><button class="btn pri" type="submit">Open</button></form>`;
  const head = `<div class="hd"><div><h1>Order flow</h1><div class="sub">VWAP, volume profile, estimated delta and the live order book, for any NSE share</div></div></div>`;
  if (!ST.sym) return `<div class="of">${head}<div class="ctl of-bar">${find}</div>${chips()}<div class="card"><div class="empty"><b>Pick a stock</b>Type any NSE ticker. It does not need to be an F&amp;O stock: every share Angel One lists works, on 5-minute to daily charts.</div></div></div>`;
  const bar = `<div class="ctl of-bar">${find}<div class="seg" role="group" aria-label="Timeframe">${Object.keys(O.TF).map((k) => `<button class="${k === ST.tf ? "on" : ""}" data-act="oftf" data-v="${k}" aria-pressed="${k === ST.tf}">${k}</button>`).join("")}</div>
    <button class="btn sm rf" data-act="ofrefresh">Refresh</button><select data-of="range" aria-label="Volume profile range">${RG.map(([v, l]) => `<option value="${v}"${ST.range === v ? " selected" : ""}>Profile: ${l}</option>`).join("")}</select>
    <select data-of="anchor" aria-label="Anchored VWAP from">${ANCH.map(([v, l]) => `<option value="${v}"${ST.anchor === v ? " selected" : ""}>Anchor: ${l}</option>`).join("")}</select></div>${chips()}`;
  const V = view(), bookCard = `<h2>Order book <span>the five best bids and offers, live</span></h2><div class="card pad" id="of-book">${bookHtml()}</div>`;
  if (!V) return `<div class="of">${head}${bar}<div class="card"><div class="note">${ST.err ? `<span class="dn">${esc(ST.err)}</span>` : "Loading candles from Angel One…"}</div></div>${bookCard}</div>`;
  const P = V.P, sv = V.sv[V.sv.length - 1], av = V.av[V.av.length - 1], px = V.last, kp = (l, v, s = "", c = "") => `<div><span>${l}</span><b class="${c}">${v}</b><small>${s}</small></div>`;
  const where = P ? (px > P.vah ? ["Above value", "up"] : px < P.val ? ["Below value", "dn"] : ["Inside value", ""]) : ["—", ""];
  const k1 = [kp(`${esc(ST.sym)} last`, num(px), `${nice(V.lastDay)} · ${O.TF[ST.tf].label}`), kp(daily ? "Anchored VWAP" : "Session VWAP", num(daily ? av.vwap : sv.vwap), `price is ${pc((px / (daily ? av.vwap : sv.vwap) - 1) * 100, 2)} from it`, px >= (daily ? av.vwap : sv.vwap) ? "up" : "dn"),
    kp("Busiest price (POC)", P ? num(P.poc) : "—", P ? `value area ${num(P.val)} – ${num(P.vah)}` : ""), kp("Price against value", where[0], P ? "where 70% of the volume traded" : "", where[1])];
  const k2 = [kp(daily ? "Anchored from" : "Anchored VWAP", daily ? nice(V.F.t[V.aStart].slice(0, 10)) : num(av.vwap), daily ? ANCH.find((a) => a[0] === ST.anchor)[1].toLowerCase() : `from ${nice(V.F.t[V.aStart].slice(0, 10))} · ${pc((px / av.vwap - 1) * 100, 2)}`, px >= av.vwap ? "up" : "dn"),
    kp("Estimated delta, latest session", qty(V.dToday), V.dayVol ? `${sgn((V.dToday / V.dayVol) * 100, 0)}% of that session's volume` : "", cls(V.dToday)), kp("Estimated delta, whole chart", qty(V.dAll), P ? `${sgn((V.dAll / (V.B.v.reduce((a, b) => a + b, 0) || 1)) * 100, 0)}% of volume` : "", cls(V.dAll)),
    kp("Big-volume bars", String(V.big.length), V.big.length ? `largest ${sh(V.big[0].value)} at ${num(V.big[0].x, 1)}× usual` : `none at ${daily ? 3 : 4}× usual or more`)];
  const reads = V.read.length ? `<div class="flags">${V.read.map(([c, t, d]) => `<div class="fl ${c === "up" ? "ok" : c === "dn" ? "alert" : "info"}"><b>${esc(t)}</b><span>${esc(d)}</span></div>`).join("")}</div>` : "";
  const thin = P && P.thin.length ? `<div class="mini">Thin zones inside the value area (little volume traded, price tends to move through quickly): ${[...new Set(P.thin.map((p) => num(p, p < 100 ? 2 : 1)))].slice(0, 6).join(" · ")}</div>` : "";
  const bigT = V.big.length ? `<div class="card tw"><table class="tb of-big"><thead><tr><th>When</th><th class="r">Price</th><th class="r">Shares</th><th class="r">Value</th><th class="r">Against usual</th><th>Leaned</th></tr></thead><tbody>${V.big.map((b) => `<tr data-act="ofbar" data-i="${b.i}" tabindex="0" title="Show this bar on the chart"><td>${esc(nice(b.t.slice(0, 10)))} ${daily ? "" : esc(b.t.slice(11, 16))}</td><td class="r">${num(b.price)}</td><td class="r">${qty(b.vol)}</td><td class="r">${sh(b.value)}</td><td class="r">${num(b.x, 1)}×</td><td><span class="${b.side === "buy" ? "up" : b.side === "sell" ? "dn" : "mu"}">${b.side === "buy" ? "Buying" : b.side === "sell" ? "Selling" : "Two-way"}</span></td></tr>`).join("")}</tbody></table></div>` : `<div class="card"><div class="note">No bar reached ${daily ? 3 : 4} times its usual volume in this window.</div></div>`;
  return `<div class="of">${head}${bar}
    <div class="card hdc-card">${chart(V)}${thin}</div>
    <div class="card kp kp4 of-kp">${k1.join("")}</div><div class="card kp kp4 of-kp">${k2.join("")}</div>
    <div class="of-2"><div>${bookCard}</div><div><h2>What it says <span>a reading, not a signal</span></h2><div class="card pad">${reads}</div></div></div>
    <h2>Big-volume bars <span>pick a row to see it on the chart</span></h2>${bigT}
    <div class="note" style="padding:14px 2px">VWAP and the volume profile are computed from Angel One ${esc(O.TF[ST.tf].fine.replace("_", " ").toLowerCase())} candles and are exact to that candle size. Delta and the buy/sell split are estimates: a bar's volume is counted as buying or selling by where it closed in its range, because this feed has no trade-by-trade tape. A big-volume bar is ${daily ? "an hour" : "a bar"} with several times the usual volume for that time of day: heavy activity, not a single order. Tools for reading a chart; none of them has been backtested as a trade signal here. Not investment advice.</div></div>`;
}
