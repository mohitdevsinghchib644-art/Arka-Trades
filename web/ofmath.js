// Arka Trades · order-flow maths (stage 50). Pure functions on candles {t, o, h, l, c, v}; no page code, so they are tested on their own.
// Honest limits: Angel One gives candles and a five-level book, not the trade tape. VWAP and the volume profile are exact to the candle size used.
// "Delta" and "big volume" are ESTIMATES from candles: a bar's volume is split into buying and selling by where it closed in its range.
const sum = (a) => a.reduce((x, y) => x + y, 0);
const day = (t) => t.slice(0, 10), hm = (t) => t.slice(11, 16);
export const TF = { "5m": { fine: "ONE_MINUTE", days: 5, mins: 5, label: "5 minutes · last 5 days" }, "15m": { fine: "ONE_MINUTE", days: 12, mins: 15, label: "15 minutes · last 12 days" },
  "1h": { fine: "FIFTEEN_MINUTE", days: 60, mins: 60, label: "1 hour · last 60 days" }, "1D": { fine: "ONE_HOUR", days: 250, mins: 0, label: "Daily · last 250 days" } };

export function clean(d) {                                   // drop empty bars, keep time order
  const out = { t: [], o: [], h: [], l: [], c: [], v: [] }; if (!d || !d.t) return out;
  const ix = d.t.map((_, i) => i).filter((i) => d.c[i] > 0 && d.h[i] >= d.l[i] && d.l[i] > 0).sort((a, b) => (d.t[a] < d.t[b] ? -1 : 1));
  for (const i of ix) { out.t.push(d.t[i]); out.o.push(+d.o[i]); out.h.push(+d.h[i]); out.l.push(+d.l[i]); out.c.push(+d.c[i]); out.v.push(Math.max(0, +d.v[i] || 0)); }
  return out;
}
export function estDelta(F) {                                // each fine bar's signed volume: +v when it closed at its high, −v at its low, in proportion between
  return F.t.map((_, i) => { const r = F.h[i] - F.l[i]; if (r > 0) return F.v[i] * ((2 * (F.c[i] - F.l[i])) / r - 1); const p = i ? F.c[i - 1] : F.o[i]; return F.v[i] * Math.sign(F.c[i] - p); });
}
export function aggregate(F, mins) {                         // fine bars -> display bars: `mins` minutes from 09:15, or one bar a day when mins is 0. Keeps which fine bars made each one
  const B = { t: [], o: [], h: [], l: [], c: [], v: [], d: [], from: [], to: [] }, dl = estDelta(F); let key = null;
  F.t.forEach((t, i) => { const m = +t.slice(11, 13) * 60 + +t.slice(14, 16), k = mins ? day(t) + "|" + Math.floor((m - 555) / mins) : day(t);
    if (k !== key) { key = k; B.t.push(t); B.o.push(F.o[i]); B.h.push(F.h[i]); B.l.push(F.l[i]); B.c.push(F.c[i]); B.v.push(F.v[i]); B.d.push(dl[i]); B.from.push(i); B.to.push(i); }
    else { const j = B.t.length - 1; B.h[j] = Math.max(B.h[j], F.h[i]); B.l[j] = Math.min(B.l[j], F.l[i]); B.c[j] = F.c[i]; B.v[j] += F.v[i]; B.d[j] += dl[i]; B.to[j] = i; } });
  return B;
}
export function vwapFrom(F, i0, i1 = F.t.length - 1) {       // anchored VWAP from fine bar i0: the volume-weighted average price since then, with its volume-weighted spread
  let pv = 0, vv = 0, p2 = 0; const out = [];
  for (let i = i0; i <= i1; i++) { const p = (F.h[i] + F.l[i] + F.c[i]) / 3, v = F.v[i]; pv += p * v; vv += v; p2 += p * p * v; const m = vv > 0 ? pv / vv : p; out.push({ i, vwap: m, sd: vv > 0 ? Math.sqrt(Math.max(0, p2 / vv - m * m)) : 0 }); }
  return out;
}
export function sessionVwap(F) {                             // the standard intraday VWAP: restarts every session
  const out = new Array(F.t.length); let s = 0;
  for (let i = 1; i <= F.t.length; i++) if (i === F.t.length || day(F.t[i]) !== day(F.t[s])) { for (const x of vwapFrom(F, s, i - 1)) out[x.i] = x; s = i; }
  return out;
}
export function profile(F, i0 = 0, i1 = F.t.length - 1, bins = 48) {
  // volume at price: each fine bar's volume (and its estimated delta) spread evenly over the prices it traded between
  let lo = Infinity, hi = -Infinity; for (let i = i0; i <= i1; i++) { lo = Math.min(lo, F.l[i]); hi = Math.max(hi, F.h[i]); }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins, vol = new Array(bins).fill(0), del = new Array(bins).fill(0), dl = estDelta(F);
  for (let i = i0; i <= i1; i++) { const a = Math.min(bins - 1, Math.floor((F.l[i] - lo) / step)), b = Math.min(bins - 1, Math.floor((F.h[i] - lo) / step)), n = b - a + 1;
    for (let k = a; k <= b; k++) { vol[k] += F.v[i] / n; del[k] += dl[i] / n; } }
  const tot = sum(vol); if (!(tot > 0)) return null;
  let poc = 0; vol.forEach((v, k) => { if (v > vol[poc]) poc = k; });
  let a = poc, b = poc, acc = vol[poc];                      // the value area: grow from the busiest price until 70% of the volume is inside
  while (acc < 0.7 * tot && (a > 0 || b < bins - 1)) { const dn = a > 0 ? vol[a - 1] : -1, up = b < bins - 1 ? vol[b + 1] : -1; if (up >= dn) { b++; acc += vol[b]; } else { a--; acc += vol[a]; } }
  const mean = tot / bins, mid = (k) => lo + (k + 0.5) * step, thin = [];
  for (let k = 1; k < bins - 1; k++) if (vol[k] < 0.3 * mean && k > a && k < b) thin.push(mid(k));
  return { lo, hi, step, bins, vol, del, tot, poc: mid(poc), pocK: poc, vah: lo + (b + 1) * step, val: lo + a * step, thin, delta: sum(del) };
}
export function bigBars(F, mult = 4, top = 12) {
  // fine bars with several times the usual volume for that time of day (the median of the same slot on the other days), biggest first. Activity, not single orders
  const slot = {}; F.t.forEach((t, i) => { (slot[hm(t)] = slot[hm(t)] || []).push(F.v[i]); });
  const med = {}; for (const [k, a] of Object.entries(slot)) { const s = a.slice().sort((x, y) => x - y); med[k] = s[s.length >> 1]; }
  const all = F.v.slice().sort((x, y) => x - y), base = all[all.length >> 1] || 0, dl = estDelta(F), out = [];
  F.t.forEach((t, i) => { const m = Math.max(med[hm(t)] || 0, base * 0.5); if (m > 0 && F.v[i] >= mult * m && slot[hm(t)].length >= 3) out.push({ i, t, price: (F.h[i] + F.l[i] + F.c[i]) / 3, vol: F.v[i], value: F.v[i] * F.c[i], x: F.v[i] / m, side: dl[i] > 0.2 * F.v[i] ? "buy" : dl[i] < -0.2 * F.v[i] ? "sell" : "two-way" }); });
  return out.sort((x, y) => y.value - x.value).slice(0, top);
}
export function book(q) {                                    // the five-level book from Angel One's quote: imbalance, spread, and any level far bigger than the rest
  if (!q || !q.buy || !q.sell || !q.buy.length || !q.sell.length) return null;
  const b = q.buy.filter((x) => x.price > 0), s = q.sell.filter((x) => x.price > 0); if (!b.length || !s.length) return null;
  const bq = sum(b.map((x) => x.quantity)), sq = sum(s.map((x) => x.quantity)), bid = b[0].price, ask = s[0].price, mid = (bid + ask) / 2;
  const wall = (rows) => { const tot = sum(rows.map((x) => x.quantity)); const w = rows.slice().sort((x, y) => y.quantity - x.quantity)[0]; return rows.length >= 3 && w.quantity >= 0.5 * tot && w.quantity >= 3 * ((tot - w.quantity) / (rows.length - 1)) ? w : null; };
  return { bid, ask, mid, spread: ask - bid, spreadPct: mid > 0 ? ((ask - bid) / mid) * 100 : null, bq, sq, imb5: bq + sq > 0 ? ((bq - sq) / (bq + sq)) * 100 : null,
    imbAll: q.totBuy + q.totSell > 0 ? ((q.totBuy - q.totSell) / (q.totBuy + q.totSell)) * 100 : null, max: Math.max(...b.map((x) => x.quantity), ...s.map((x) => x.quantity)), bidWall: wall(b), askWall: wall(s),
    value5: bq * bid + sq * ask };
}
export function read(F, B, P, sv, last) {                    // the plain-words reading under the chart: where price sits against VWAP and the value area, and which way the estimated flow leans
  const out = [], px = last || F.c[F.c.length - 1], v = sv[sv.length - 1];
  if (v && v.vwap > 0) out.push([px >= v.vwap ? "up" : "dn", `Price is ${Math.abs((px / v.vwap - 1) * 100).toFixed(2)}% ${px >= v.vwap ? "above" : "below"} VWAP`, px >= v.vwap ? "Buyers since the anchor are in profit on average; VWAP is the first support." : "Buyers since the anchor are under water on average; VWAP is the first resistance."]);
  if (P) { const pos = px > P.vah ? "above the value area" : px < P.val ? "below the value area" : "inside the value area";
    out.push([px > P.vah ? "up" : px < P.val ? "dn" : "", `Price is ${pos}`, px > P.vah ? "Trading above where 70% of the volume changed hands: accepted higher prices unless it falls back inside." : px < P.val ? "Trading below where 70% of the volume changed hands: accepted lower prices unless it climbs back inside." : "Inside the range most volume traded in: expect two-way trade between its edges.", ]);
    const tot = P.tot || 1, sh = (P.delta / tot) * 100; out.push([sh > 5 ? "up" : sh < -5 ? "dn" : "", `Estimated flow: ${sh >= 0 ? "+" : ""}${sh.toFixed(0)}% of volume`, sh > 5 ? "Bars closed nearer their highs on balance: buying pressure." : sh < -5 ? "Bars closed nearer their lows on balance: selling pressure." : "Buying and selling roughly balanced."]); }
  return out;
}

// ── stage 52: what a desk's order-flow screen is built from ──
// Traded-volume heat by time and price, footprint clusters, session structure (auction theory), key levels with confluence, effort-against-result
// readings (absorption, rejection, exhaustion, trapped traders, delta divergence) and a live tape made from successive book snapshots.
// Honest limits, again: history comes from candles (exact volume to the fine candle; the buy/sell split is an estimate). The live tape is the
// real bid, ask and traded volume, but sampled every few seconds from a five-level feed: it is not every trade and not the full book.
const med = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const mins = (t) => +t.slice(11, 13) * 60 + +t.slice(14, 16);
export function niceTick(x) { if (!(x > 0)) return 1; const m = Math.pow(10, Math.floor(Math.log10(x))), r = x / m; return +((r < 1.5 ? 1 : r < 3.5 ? 2.5 : r < 7.5 ? 5 : 10) * m).toPrecision(6); }

export function heat(F, B, bins = 96) {                      // volume traded in each display bar at each price: a time-by-price map of where business was done
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < F.t.length; i++) { lo = Math.min(lo, F.l[i]); hi = Math.max(hi, F.h[i]); }
  if (!(hi > lo)) return null; const step = (hi - lo) / bins, n = B.t.length, v = new Float32Array(n * bins);
  for (let j = 0; j < n; j++) for (let i = B.from[j]; i <= B.to[j]; i++) { const a = Math.min(bins - 1, Math.floor((F.l[i] - lo) / step)), b = Math.min(bins - 1, Math.floor((F.h[i] - lo) / step)), w = F.v[i] / (b - a + 1); for (let k = a; k <= b; k++) v[j * bins + k] += w; }
  const nz = Array.from(v).filter((x) => x > 0).sort((x, y) => x - y); return { lo, step, n: bins, v, max: nz[nz.length - 1] || 1, ref: nz[Math.floor(nz.length * 0.96)] || 1 };
}
export function clusters(F, B, rows = 9, ratio = 3) {        // the footprint: inside every bar, volume at each price split into (estimated) selling and buying, with imbalances and the bar's busiest price
  const n = B.t.length, step = niceTick(med(B.h.map((h, j) => h - B.l[j]).filter((x) => x > 0)) / rows) || 1, dl = estDelta(F), bars = [];
  for (let j = 0; j < n; j++) { const lo = Math.floor(B.l[j] / step + 1e-9) * step, m = Math.max(1, Math.ceil((B.h[j] - lo) / step - 1e-9)), b = new Array(m).fill(0), s = new Array(m).fill(0);
    for (let i = B.from[j]; i <= B.to[j]; i++) { const a = Math.min(m - 1, Math.max(0, Math.floor((F.l[i] - lo) / step))), z = Math.min(m - 1, Math.max(0, Math.floor((F.h[i] - lo) / step))), w = F.v[i] / (z - a + 1), bs = F.v[i] > 0 ? (1 + dl[i] / F.v[i]) / 2 : 0.5;
      for (let k = a; k <= z; k++) { b[k] += w * bs; s[k] += w * (1 - bs); } }
    let poc = 0; const tot = b.map((x, k) => x + s[k]); tot.forEach((x, k) => { if (x > tot[poc]) poc = k; }); const floor = 0.04 * sum(tot), ib = [], is = [];
    for (let k = 0; k < m; k++) { if (k > 0 && b[k] >= ratio * s[k - 1] && b[k] > floor) ib.push(k); if (k < m - 1 && s[k] >= ratio * b[k + 1] && s[k] > floor) is.push(k); }      // diagonal: buyers lifting at a price against sellers hitting one step lower
    const run = (a) => { let best = 0, cur = 0; a.forEach((k, i) => { cur = i && k === a[i - 1] + 1 ? cur + 1 : 1; best = Math.max(best, cur); }); return best; };
    bars.push({ lo, n: m, b, s, poc, ib, is, stackB: run(ib) >= 3, stackS: run(is) >= 3, delta: sum(b) - sum(s), vol: sum(tot) }); }
  return { step, bars };
}
export function sessions(F) {                                // one record a day: range, value area, the first hour (initial balance) and the first 15 minutes (opening range)
  const out = [], N = F.t.length, dl = estDelta(F); let s = 0;
  for (let i = 1; i <= N; i++) if (i === N || day(F.t[i]) !== day(F.t[s])) { const e = i - 1, P = profile(F, s, e, 30); let h = -Infinity, l = Infinity, vol = 0, d = 0, ibh = -Infinity, ibl = Infinity, orh = -Infinity, orl = Infinity;
      for (let k = s; k <= e; k++) { h = Math.max(h, F.h[k]); l = Math.min(l, F.l[k]); vol += F.v[k]; d += dl[k]; const m = mins(F.t[k]); if (m < 615) { ibh = Math.max(ibh, F.h[k]); ibl = Math.min(ibl, F.l[k]); } if (m < 570) { orh = Math.max(orh, F.h[k]); orl = Math.min(orl, F.l[k]); } }
      out.push({ day: day(F.t[s]), i0: s, i1: e, o: F.o[s], h, l, c: F.c[e], vol, delta: d, poc: P ? P.poc : null, vah: P ? P.vah : null, val: P ? P.val : null, ibh: ibh > 0 ? ibh : null, ibl: isFinite(ibl) ? ibl : null, orh: orh > 0 ? orh : null, orl: isFinite(orl) ? orl : null }); s = i; }
  return out;
}
export function auction(S) {                                 // auction theory in two sentences: where today opened against yesterday's value, and where today's value is building against it
  if (S.length < 2) return []; const t = S[S.length - 1], y = S[S.length - 2], out = []; if (y.vah == null || t.vah == null) return out;
  const open = t.o > y.h ? ["up", "Opened above yesterday's range", "A gap above everything traded yesterday: buyers must hold the gap, or it fills back to yesterday's high."] : t.o < y.l ? ["dn", "Opened below yesterday's range", "A gap below everything traded yesterday: sellers must hold it, or it fills back to yesterday's low."]
    : t.o > y.vah ? ["up", "Opened above yesterday's value", "Above where most volume traded yesterday but inside its range: acceptance above the value-area high keeps buyers in control."] : t.o < y.val ? ["dn", "Opened below yesterday's value", "Below where most volume traded yesterday but inside its range: acceptance below the value-area low keeps sellers in control."]
    : ["", "Opened inside yesterday's value", "Inside yesterday's value area: a balanced open, two-way trade until one edge is accepted."];
  const sh = t.val >= y.vah ? ["up", "Value is building above yesterday's", "No overlap with yesterday's value area: the market has accepted higher prices."] : t.vah <= y.val ? ["dn", "Value is building below yesterday's", "No overlap with yesterday's value area: the market has accepted lower prices."]
    : t.vah <= y.vah && t.val >= y.val ? ["", "Value is inside yesterday's", "A narrower value area inside yesterday's: balance, energy building for a move out of it."] : t.poc > y.vah || (t.vah > y.vah && t.val > y.val) ? ["up", "Value is overlapping to higher", "Today's value area sits higher than yesterday's with some overlap: a slow auction up."]
    : t.poc < y.val || (t.vah < y.vah && t.val < y.val) ? ["dn", "Value is overlapping to lower", "Today's value area sits lower than yesterday's with some overlap: a slow auction down."] : ["", "Value is wider than yesterday's", "Today's value area covers yesterday's on both sides: two-way trade, no side in control."];
  return [open, sh];
}
export function keyLevels(F, S, o = {}) {                    // the levels a desk marks before the open: yesterday's range and value, the opening ranges, untested busiest prices, and option walls where there are options
  const L = [], add = (k, n, p, g, why) => { if (p > 0 && isFinite(p)) L.push({ k, n, p, g, why }); }, last = o.last || F.c[F.c.length - 1], t = S[S.length - 1], y = S[S.length - 2];
  if (!o.daily) { if (t) { add("open", "Open", t.o, "day", "today's first trade"); if (t.ibh && t.i1 - t.i0 >= 1) { add("ibh", "IB high", t.ibh, "day", "top of the first hour's range (initial balance)"); add("ibl", "IB low", t.ibl, "day", "bottom of the first hour's range (initial balance)"); } }
    if (y) { add("pdh", "PDH", y.h, "prev", "yesterday's high"); add("pdl", "PDL", y.l, "prev", "yesterday's low"); add("pdc", "PDC", y.c, "prev", "yesterday's close"); add("ypoc", "yPOC", y.poc, "prev", "yesterday's busiest price"); add("yvah", "yVAH", y.vah, "prev", "top of yesterday's value area"); add("yval", "yVAL", y.val, "prev", "bottom of yesterday's value area"); }
    const naked = []; for (let k = S.length - 3; k >= 0 && naked.length < 3; k--) { const p = S[k].poc; if (p == null || Math.abs(p / last - 1) > 0.08) continue; let hit = false; for (let i = S[k].i1 + 1; i < F.t.length && !hit; i++) if (F.l[i] <= p && F.h[i] >= p) hit = true; if (!hit) naked.push([S[k].day, p]); }
    naked.forEach(([d, p]) => add("npoc" + d, "nPOC", p, "prev", `busiest price of ${d.slice(8)}/${d.slice(5, 7)}, not traded since (a naked POC)`)); }
  else { const n = S.length, hi = (a, b) => Math.max(...S.slice(a, b).map((x) => x.h)), lo = (a, b) => Math.min(...S.slice(a, b).map((x) => x.l)), avg = (k) => (n >= k ? sum(S.slice(n - k).map((x) => x.c)) / k : null);
    if (n > 6) { add("w1h", "5-day high", hi(n - 6, n - 1), "prev", "highest price of the last five sessions"); add("w1l", "5-day low", lo(n - 6, n - 1), "prev", "lowest price of the last five sessions"); }
    if (n > 21) { add("m1h", "20-day high", hi(n - 21, n - 1), "prev", "highest price of the last 20 sessions"); add("m1l", "20-day low", lo(n - 21, n - 1), "prev", "lowest price of the last 20 sessions"); }
    if (n > 60) { add("yh", `${Math.min(n - 1, 250)}-day high`, hi(Math.max(0, n - 251), n - 1), "prev", "highest price in the loaded history"); add("yl", `${Math.min(n - 1, 250)}-day low`, lo(Math.max(0, n - 251), n - 1), "prev", "lowest price in the loaded history"); }
    for (const k of [20, 50, 200]) add("ma" + k, `${k}-day avg`, avg(k), "day", `average close of the last ${k} sessions`); }
  const X = o.opt; if (X) { add("cw", "Call wall", X.call_wall, "opt", "strike with the most call open interest: option writers defend it as a ceiling"); add("pw", "Put wall", X.put_wall, "opt", "strike with the most put open interest: option writers defend it as a floor"); add("mp", "Max pain", X.max_pain, "opt", "expiry price at which option buyers lose the most");
    add("gf", "Gamma flip", X.flip, "opt", "above it dealers' hedging steadies price, below it their hedging adds to moves"); (X.puts || []).forEach((p, i) => add("pw" + (i + 2), "Put wall " + (i + 2), p, "opt", "next-largest put open interest")); (X.calls || []).forEach((p, i) => add("cw" + (i + 2), "Call wall " + (i + 2), p, "opt", "next-largest call open interest")); }
  return L.filter((x) => Math.abs(x.p / last - 1) < (o.daily ? 0.6 : 0.15)).sort((a, b) => b.p - a.p);
}
export function confluence(L, last, tol = 0.0025) {          // levels that sit on top of each other: three or more within a quarter of a percent make a zone
  const s = L.slice().sort((a, b) => a.p - b.p), out = []; let g = [];
  const flush = () => { if (g.length >= 3) out.push({ lo: g[0].p, hi: g[g.length - 1].p, n: g.length, names: g.map((x) => x.n), side: g[0].p > last ? "above" : g[g.length - 1].p < last ? "below" : "at" }); g = []; };
  for (const x of s) { if (g.length && x.p - g[0].p > tol * last) flush(); g.push(x); } flush(); return out;
}
export function optLevels(d) {                               // option walls from the evening's options map (F&O stocks and the indexes only)
  if (!d || !d.levels) return null; const L = d.levels, C = d.chain || {}, top = (oi, skip) => (C.strike && oi ? C.strike.map((k, i) => [k, oi[i] || 0]).filter(([k]) => k !== skip).sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]) : []);
  return { call_wall: L.call_wall, put_wall: L.put_wall, max_pain: L.max_pain, flip: C.flip, puts: top(C.pe_oi, L.put_wall), calls: top(C.ce_oi, L.call_wall), move5: L.move5, spot: L.spot, exp: L.m_exp, pcr: L.pcr };
}
export function events(B, max = 14) {
  // effort against result, by fixed rules on the display bars. Readings a tape reader would make; none is a tested signal.
  // ABS absorption: at least twice the usual volume, well under the usual range. REJ rejection: a new session extreme on heavy volume that closed back off it.
  // EXH exhaustion: a new session extreme on thin volume. TRAP: a heavy-volume break of the session extreme that the next two bars took back. DIV: a higher high (lower low) the running delta did not confirm.
  const n = B.t.length, ev = [], rng = B.h.map((h, j) => h - B.l[j]), brkH = [], brkL = []; let cum = 0, dh = -Infinity, dlw = Infinity, cur = "", hiAt = null, loAt = null; const C = [];
  for (let j = 0; j < n; j++) { cum += B.d[j]; C.push(cum); const d0 = day(B.t[j]); if (d0 !== cur) { cur = d0; dh = -Infinity; dlw = Infinity; hiAt = loAt = null; }
    const nh = B.h[j] > dh && dh > -Infinity, nl = B.l[j] < dlw && dlw < Infinity;
    if (j >= 20) { const mv = med(B.v.slice(j - 20, j)), mr = med(rng.slice(j - 20, j)), v = B.v[j], r = rng[j], up = (B.c[j] - B.l[j]) / (r || 1), w10h = Math.max(...B.h.slice(j - 10, j + 1)), w10l = Math.min(...B.l.slice(j - 10, j + 1)), pos = (B.c[j] - w10l) / (w10h - w10l || 1), x = mv > 0 ? v / mv : 0, f = (p) => p.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (mv > 0 && mr > 0) {
        if (x >= 2 && r <= 0.6 * mr && (pos >= 0.7 || pos <= 0.3)) ev.push({ j, k: "ABS", side: pos >= 0.7 ? "dn" : "up", p: pos >= 0.7 ? B.h[j] : B.l[j], d: `${x.toFixed(1)}× usual volume in ${(r / mr).toFixed(1)}× the usual range, near the ${pos >= 0.7 ? "top" : "bottom"} of the last ten bars: ${pos >= 0.7 ? "buying met resting sellers (absorption at highs)" : "selling met resting buyers (absorption at lows)"}` });
        else if (x >= 1.8 && nl && up >= 0.6) ev.push({ j, k: "REJ", side: "up", p: B.l[j], d: `new session low ${f(B.l[j])} on ${x.toFixed(1)}× usual volume, closed back in the top ${Math.round((1 - up) * 100) || 1}% of the bar: lower prices rejected` });
        else if (x >= 1.8 && nh && up <= 0.4) ev.push({ j, k: "REJ", side: "dn", p: B.h[j], d: `new session high ${f(B.h[j])} on ${x.toFixed(1)}× usual volume, closed back in the bottom ${Math.round(up * 100) || 1}% of the bar: higher prices rejected` });
        else if (x <= 0.55 && nh && B.c[j] > B.o[j]) ev.push({ j, k: "EXH", side: "dn", p: B.h[j], d: `new session high ${f(B.h[j])} on only ${x.toFixed(1)}× usual volume: buyers thinning out at the highs` });
        else if (x <= 0.55 && nl && B.c[j] < B.o[j]) ev.push({ j, k: "EXH", side: "up", p: B.l[j], d: `new session low ${f(B.l[j])} on only ${x.toFixed(1)}× usual volume: sellers thinning out at the lows` });
        for (const q of [1, 2]) { const b = j - q; if (b < 20 || day(B.t[b]) !== d0) continue; const bx = B.v[b] / (med(B.v.slice(b - 20, b)) || 1), br = rng[b] || 1;
          if (bx >= 1.5 && brkH[b] && (B.c[b] - B.l[b]) / br >= 0.7 && B.c[j] < B.l[b] && !ev.some((e) => e.k === "TRAP" && e.ref === b)) ev.push({ j, k: "TRAP", side: "dn", ref: b, p: B.h[b], d: `the break to a new session high at ${f(B.h[b])} (${bx.toFixed(1)}× volume) was taken back below ${f(B.l[b])}: breakout buyers are trapped above` });
          if (bx >= 1.5 && brkL[b] && (B.c[b] - B.l[b]) / br <= 0.3 && B.c[j] > B.h[b] && !ev.some((e) => e.k === "TRAP" && e.ref === b)) ev.push({ j, k: "TRAP", side: "up", ref: b, p: B.l[b], d: `the break to a new session low at ${f(B.l[b])} (${bx.toFixed(1)}× volume) was taken back above ${f(B.h[b])}: breakdown sellers are trapped below` }); }
        if (nh && hiAt != null && j - hiAt >= 4 && C[j] < C[hiAt] - 0.5 * mv) ev.push({ j, k: "DIV", side: "dn", p: B.h[j], d: `a higher high than ${B.t[hiAt].slice(11, 16)}'s, but the running delta is lower than it was then: the new high was not bought as hard` });
        if (nl && loAt != null && j - loAt >= 4 && C[j] > C[loAt] + 0.5 * mv) ev.push({ j, k: "DIV", side: "up", p: B.l[j], d: `a lower low than ${B.t[loAt].slice(11, 16)}'s, but the running delta is higher than it was then: the new low was not sold as hard` }); } }
    brkH[j] = nh; brkL[j] = nl; if (B.h[j] >= dh) { dh = B.h[j]; hiAt = j; } if (B.l[j] <= dlw) { dlw = B.l[j]; loAt = j; } }
  return { list: ev.slice(-max), cvd: C };
}

// ── the live tape: successive five-level book snapshots turned into trades with a side, a running delta and liquidity events ──
export function tapeStep(prev, q, at) {                      // one snapshot -> one row. Volume since the last snapshot is the quantity traded; its side comes from where the last price sat against the previous bid and ask
  if (!q || !(q.ltp > 0)) return null; const b = (q.buy || []).filter((x) => x.price > 0).map((x) => [x.price, x.quantity]), s = (q.sell || []).filter((x) => x.price > 0).map((x) => [x.price, x.quantity]);
  const r = { t: at, ltp: q.ltp, bid: b.length ? b[0][0] : null, ask: s.length ? s[0][0] : null, b, s, vol: q.vol || 0, dv: 0, side: 0, bq: sum(b.map((x) => x[1])), sq: sum(s.map((x) => x[1])), lq: q.lastQty || 0 };
  if (prev && r.vol >= prev.vol && prev.vol > 0) { r.dv = r.vol - prev.vol; if (r.dv > 0) { const mid = prev.bid != null && prev.ask != null ? (prev.bid + prev.ask) / 2 : null;
      r.side = prev.ask != null && r.ltp >= prev.ask ? 1 : prev.bid != null && r.ltp <= prev.bid ? -1 : mid != null && r.ltp > mid ? 1 : mid != null && r.ltp < mid ? -1 : r.ltp > prev.ltp ? 1 : r.ltp < prev.ltp ? -1 : prev.side || 0; } }
  return r;
}
export function tapeRead(R, win = 20) {                      // the running delta, the large prints, and what the book did: absorption, walls that appear, walls that are pulled, sweeps
  const cvd = []; let c = 0, buy = 0, sell = 0; for (const r of R) { c += r.side * r.dv; cvd.push(c); if (r.side > 0) buy += r.dv; else if (r.side < 0) sell += r.dv; }
  const seen = new Map(), once = (k, p, i) => { const id = k + "|" + p, was = seen.get(id); seen.set(id, i); return was == null || i - was > 3 * win; };      // the same read at the same price is said once, not on every sample
  const tr = R.filter((r) => r.dv > 0), mdv = med(tr.map((r) => r.dv)) || 0, big = tr.filter((r) => mdv > 0 && r.dv >= 5 * mdv), ev = [], lv = med(R.flatMap((r) => [...r.b, ...r.s].map((x) => x[1]))) || 0, f = (p) => p.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (let i = win; i < R.length; i++) { const W = R.slice(i - win + 1, i + 1), v = sum(W.map((r) => r.dv)), sv = sum(W.filter((r) => r.side < 0).map((r) => r.dv)), bv = sum(W.filter((r) => r.side > 0).map((r) => r.dv)), a = R[i - win], z = R[i];
    if (mdv > 0 && v >= 3 * mdv * win * 0.5 && a.bid != null && z.bid != null) { const last = ev[ev.length - 1];
      if (sv >= 0.65 * v && z.bid >= a.bid && !(last && last.k === "ABS" && i - last.i < win)) ev.push({ i, k: "ABS", side: "up", p: z.bid, d: `${Math.round((sv / v) * 100)}% of the last ${win} samples' volume hit the bid, and the bid at ${f(z.bid)} did not fall: selling absorbed` });
      else if (bv >= 0.65 * v && z.ask <= a.ask && !(last && last.k === "ABS" && i - last.i < win)) ev.push({ i, k: "ABS", side: "dn", p: z.ask, d: `${Math.round((bv / v) * 100)}% of the last ${win} samples' volume lifted the offer, and the offer at ${f(z.ask)} did not rise: buying absorbed` }); }
    const p = R[i - 1]; if (lv > 0) for (const [side, rows, prow, nm] of [["up", z.b, p.b, "bid"], ["dn", z.s, p.s, "offer"]]) { for (const [px, q] of prow) if (q >= 6 * lv) { const now = rows.find((x) => x[0] === px), inBook = side === "up" ? px <= (z.bid ?? px) : px >= (z.ask ?? px);
          if (inBook && (!now || now[1] < 0.3 * q) && z.dv < 0.5 * q && once("PULL", px, i)) ev.push({ i, k: "PULL", side: side === "up" ? "dn" : "up", p: px, d: `a ${nm} of ${q.toLocaleString("en-IN")} at ${f(px)} was pulled before it traded` }); }
      for (const [px, q] of rows) if (q >= 6 * lv) { const was = prow.find((x) => x[0] === px); if ((!was || was[1] < 0.3 * q) && once("WALL", px, i)) ev.push({ i, k: "WALL", side, p: px, d: `a large ${nm} of ${q.toLocaleString("en-IN")} appeared at ${f(px)} (${(q / lv).toFixed(0)}× the usual level)` }); } }
    if (p.ask != null && p.bid != null && z.dv > 0 && mdv > 0 && z.dv >= 3 * mdv) { const tk = Math.abs(z.ltp - p.ltp), sp = Math.max(p.ask - p.bid, 1e-9); if (tk >= 4 * sp) ev.push({ i, k: "SWEEP", side: z.ltp > p.ltp ? "up" : "dn", p: z.ltp, d: `${z.dv.toLocaleString("en-IN")} traded as price moved ${f(tk)} in one sample: a sweep through several levels` }); } }
  return { cvd, buy, sell, mdv, big, ev: ev.slice(-16), lv };
}
export function tapeGrid(R, cap = 220) {                     // the recorded book as a time-by-price grid of resting size (the liquidity ribbon around price)
  let lo = Infinity, hi = -Infinity, gap = Infinity; for (const r of R) { for (const side of [r.b, r.s]) for (let k = 0; k < side.length; k++) { lo = Math.min(lo, side[k][0]); hi = Math.max(hi, side[k][0]); if (k) { const g = Math.abs(side[k][0] - side[k - 1][0]); if (g > 1e-9) gap = Math.min(gap, g); } } lo = Math.min(lo, r.ltp); hi = Math.max(hi, r.ltp); }
  if (!(hi > lo) || !isFinite(gap)) return null; let step = +gap.toFixed(4); while ((hi - lo) / step > cap) step *= 2;
  const n = Math.floor((hi - lo) / step + 1e-6) + 1, v = new Float32Array(R.length * n); R.forEach((r, i) => { for (const [p, q] of [...r.b, ...r.s]) { const k = Math.min(n - 1, Math.max(0, Math.round((p - lo) / step))); v[i * n + k] += q; } });
  const nz = Array.from(v).filter((x) => x > 0).sort((x, y) => x - y); return { lo: lo - step / 2, step, n, v, max: nz[nz.length - 1] || 1, ref: nz[Math.floor(nz.length * 0.97)] || 1 };
}
