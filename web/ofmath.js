// Arka Trades · order-flow maths (stage 50). Pure functions on candles {t, o, h, l, c, v}; no page code, so they are tested on their own.
// Honest limits: Angel One gives candles and a five-level book, not the trade tape. VWAP and the volume profile are exact to the candle size used.
// "Delta" and "big volume" are ESTIMATES from candles: a bar's volume is split into buying and selling by where it closed in its range.
const sum = (a) => a.reduce((x, y) => x + y, 0);
export const CFG = { va: 0.7 };
export function valueArea(x, poc, share = CFG.va) {
  // The textbook method (Dalton, Mind Over Markets, appendix 1): start at the busiest row, add up the two rows above it and the two rows below it,
  // take the heavier pair into the value area, and repeat until the share is inside. Pairs go in whole, so the area holds at least the share. A tie goes up.
  const n = x.length, tot = sum(x), need = share * tot; let a = poc, z = poc, acc = x[poc] || 0;
  while (acc < need && (a > 0 || z < n - 1)) { const up = z < n - 1 ? x[z + 1] + (z + 2 < n ? x[z + 2] : 0) : -1, dn = a > 0 ? x[a - 1] + (a - 2 >= 0 ? x[a - 2] : 0) : -1;
    if (up >= dn) { z++; acc += x[z]; if (z < n - 1) { z++; acc += x[z]; } } else { a--; acc += x[a]; if (a > 0) { a--; acc += x[a]; } } }
  return [a, z];
}                             // stage 54: the share of volume that makes the value area (the page sets it from the reader's choice)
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
  const [a, b] = valueArea(vol, poc);                         // the value area: the classic two-rows-at-a-time method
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
export function heatCuts(sorted, shape = 2.2) {              // colour by rank: the price-time cells are ranked, and the palette is spread over the ranks (most cells cool, the top few per cent hot)
  const q = new Float32Array(256), m = sorted.length; if (!m) return q; for (let c = 0; c < 256; c++) q[c] = sorted[Math.min(m - 1, Math.floor(Math.pow(c / 255, 1 / shape) * (m - 1)))]; q[0] = 0; return q;
}
export function memory(F, B, o = {}) {
  // Volume memory: at every bar, the volume traded at each price so far, with older trading fading (it halves every `half` bars).
  // A price where a lot changed hands stays lit to the right as a band, so you see it before price comes back to it. It is traded volume,
  // exact to the candle size. It is not resting orders: nobody sells past order-book depth for NSE shares to retail accounts.
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < F.t.length; i++) { lo = Math.min(lo, F.l[i]); hi = Math.max(hi, F.h[i]); }
  if (!(hi > lo)) return null; const N = B.t.length, step = niceTick((hi - lo) / (o.rows || 170)), base = Math.floor(lo / step + 1e-9) * step, n = Math.max(1, Math.ceil((hi - base) / step - 1e-9));
  const half = o.half || Math.max(12, Math.round(N / 3.5)), keep = Math.pow(0.5, 1 / half), col = new Float64Array(n), v = new Float32Array(N * n);
  for (let j = 0; j < N; j++) { for (let k = 0; k < n; k++) col[k] *= keep;
    for (let i = B.from[j]; i <= B.to[j]; i++) { const a = Math.min(n - 1, Math.max(0, Math.floor((F.l[i] - base) / step))), z = Math.min(n - 1, Math.max(0, Math.floor((F.h[i] - base) / step))), w = F.v[i] / (z - a + 1); for (let k = a; k <= z; k++) col[k] += w; }
    for (let k = 0; k < n; k++) v[j * n + k] = col[k]; }
  const nz = Array.from(v.subarray(Math.floor(N * 0.4) * n)).filter((x) => x > 0).sort((x, y) => x - y);      // colours are ranked on the later 60% of the bars, where the memory has had time to build
  return { lo: base, step, n, v, half, max: nz[nz.length - 1] || 1, ref: nz[Math.floor(nz.length * 0.997)] || 1, q: heatCuts(nz, 4.2) };
}
const monday = (t) => { const d = new Date(t.slice(0, 10) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function sprofiles(F, B, by = "day", rows = 26) {
  // One volume profile per session (or per week, or per month): volume at each price, the busiest price (POC), the value area (70% of the volume),
  // whether the POC has traded again since (a "naked" POC has not), and how the POC moved while the session was building (the developing POC).
  const key = by === "month" ? (t) => t.slice(0, 7) : by === "week" ? monday : day, N = B.t.length, G = [], dl = estDelta(F);
  for (let j = 0; j < N; j++) { const k = key(B.t[j]); if (!G.length || G[G.length - 1].k !== k) G.push({ k, a: j, b: j }); else G[G.length - 1].b = j; }
  const rng = G.map((g) => { let h = -Infinity, l = Infinity; for (let j = g.a; j <= g.b; j++) { h = Math.max(h, B.h[j]); l = Math.min(l, B.l[j]); } return h - l; }).filter((x) => x > 0);
  const step = niceTick(med(rng) / rows) || 1, dpoc = new Array(N).fill(null), list = [];
  for (const g of G) { let h = -Infinity, l = Infinity; for (let j = g.a; j <= g.b; j++) { h = Math.max(h, B.h[j]); l = Math.min(l, B.l[j]); }
    const lo = Math.floor(l / step + 1e-9) * step, n = Math.max(1, Math.ceil((h - lo) / step - 1e-9)), vol = new Array(n).fill(0), del = new Array(n).fill(0); let pk = 0;
    for (let j = g.a; j <= g.b; j++) { for (let i = B.from[j]; i <= B.to[j]; i++) { const a = Math.min(n - 1, Math.max(0, Math.floor((F.l[i] - lo) / step))), z = Math.min(n - 1, Math.max(0, Math.floor((F.h[i] - lo) / step))), w = F.v[i] / (z - a + 1), dw = dl[i] / (z - a + 1); for (let k = a; k <= z; k++) { vol[k] += w; del[k] += dw; if (vol[k] > vol[pk]) pk = k; } }
      dpoc[j] = lo + (pk + 0.5) * step; }
    const tot = sum(vol); if (!(tot > 0)) continue; let poc = 0; const mid = (n - 1) / 2; vol.forEach((x, k) => { if (x > vol[poc] * (1 + 1e-9) || (x >= vol[poc] * (1 - 1e-9) && Math.abs(k - mid) < Math.abs(poc - mid))) poc = k; });      // equal rows: the one nearest the middle of the range
    const [va0, va1] = valueArea(vol, poc);
    const pocP = lo + (poc + 0.5) * step; let ext = N - 1, naked = g.b < N - 1; for (let j = g.b + 1; j < N; j++) if (B.l[j] <= pocP && B.h[j] >= pocP) { ext = j; naked = false; break; }
    const t0 = B.t[g.a], d0 = new Date(t0.slice(0, 10) + "T00:00:00Z"), name = by === "month" ? `${MON3[+t0.slice(5, 7) - 1]} ${t0.slice(0, 4)}` : by === "week" ? `Week of ${+g.k.slice(8)} ${MON3[+g.k.slice(5, 7) - 1]}` : `${DOW3[d0.getUTCDay()]} ${+t0.slice(8, 10)} ${MON3[+t0.slice(5, 7) - 1]}`;
    list.push({ k: g.k, name, a: g.a, b: g.b, lo, n, vol, del, poc, va0, va1, tot, delta: sum(del), max: vol[poc], pocP, vahP: lo + (va1 + 1) * step, valP: lo + va0 * step, hi: h, low: l, naked, ext, open: g.b === N - 1 }); }
  return { step, by, list, dpoc };
}
export function tpo(F, per = 30, rows = 30) {
  // Market Profile: every session is cut into periods of `per` minutes from 09:15, lettered A, B, C… A letter is printed at every price the period traded.
  // It needs only prices and time, so it is exact to the candle size. Per session: the letters at each price, the price with most letters (POC), the value
  // area (70% of the letters), the first hour (initial balance: the first 60 minutes), single prints, and a poor high or low (two or more letters at the extreme).
  const S = [], N = F.t.length; let s = 0; const rng = [];
  for (let i = 1; i <= N; i++) if (i === N || day(F.t[i]) !== day(F.t[s])) { let h = -Infinity, l = Infinity; for (let k = s; k < i; k++) { h = Math.max(h, F.h[k]); l = Math.min(l, F.l[k]); } S.push([s, i - 1, h, l]); if (h > l) rng.push(h - l); s = i; }
  const step = niceTick(med(rng) / rows) || 1, L = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", out = [];
  for (const [a, b, h, l] of S) { const lo = Math.floor(l / step + 1e-9) * step, n = Math.max(1, Math.ceil((h - lo) / step - 1e-9)), row = Array.from({ length: n }, () => ""), K = (p) => Math.min(n - 1, Math.max(0, Math.floor((p - lo) / step + 1e-9)));
    const P = new Map(); for (let k = a; k <= b; k++) { const j = Math.max(0, Math.floor((mins(F.t[k]) - 555) / per)), q = P.get(j) || [Infinity, -Infinity]; q[0] = Math.min(q[0], F.l[k]); q[1] = Math.max(q[1], F.h[k]); P.set(j, q); }
    const ib = Math.max(1, Math.round(60 / per)); let ibLo = Infinity, ibHi = -Infinity;
    for (const [j, [pl, ph]] of [...P.entries()].sort((x, y) => x[0] - y[0])) { const ch = L[j % 26]; for (let k = K(pl); k <= K(ph - 1e-9 > pl ? ph - 1e-9 : ph); k++) if (!row[k].includes(ch)) row[k] += ch; if (j < ib) { ibLo = Math.min(ibLo, pl); ibHi = Math.max(ibHi, ph); } }
    const cnt = row.map((x) => x.length), tot = sum(cnt), mid = (n - 1) / 2; let poc = 0; cnt.forEach((x, k) => { if (x > cnt[poc] || (x === cnt[poc] && Math.abs(k - mid) < Math.abs(poc - mid))) poc = k; });
    const [va0, va1] = valueArea(cnt, poc);
    const singles = []; for (let k = 1; k < n - 1; k++) if (cnt[k] === 1) singles.push(k);
    const d0 = new Date(F.t[a].slice(0, 10) + "T00:00:00Z");
    out.push({ day: day(F.t[a]), name: `${DOW3[d0.getUTCDay()]} ${+F.t[a].slice(8, 10)} ${MON3[+F.t[a].slice(5, 7) - 1]}`, i0: a, i1: b, lo, n, row, cnt, tot, poc, va0, va1, pocP: lo + (poc + 0.5) * step, vahP: lo + (va1 + 1) * step, valP: lo + va0 * step, hi: h, low: l,
      ibLo: isFinite(ibLo) ? ibLo : null, ibHi: isFinite(ibHi) ? ibHi : null, open: K(F.o[a]), close: K(F.c[b]), singles, poorHigh: cnt[n - 1] >= 2, poorLow: cnt[0] >= 2, periods: P.size,
      ext: isFinite(ibHi) ? (h > ibHi + 1e-9 && l < ibLo - 1e-9 ? "both sides of the first hour" : h > ibHi + 1e-9 ? "above the first hour" : l < ibLo - 1e-9 ? "below the first hour" : "inside the first hour") : "" }); }
  return { step, per, days: out };
}
export function periodVwap(F, by = "week") {                 // VWAP that restarts every week or month; a period that began before the loaded candles is left out (it would not be the true figure)
  const key = by === "month" ? (t) => t.slice(0, 7) : monday, out = new Array(F.t.length).fill(null); let s = 0, first = true;
  for (let i = 1; i <= F.t.length; i++) if (i === F.t.length || key(F.t[i]) !== key(F.t[s])) { if (!first) for (const x of vwapFrom(F, s, i - 1)) out[x.i] = x.vwap; first = false; s = i; }
  return out;
}
export function rvol(F, look = 10) {
  // Relative volume by time of day: a session's volume so far, against the average volume by the same clock time over the sessions before it (up to `look`).
  // 1.0 = a usual day so far. The first session in the data has nothing to compare with and is left empty.
  const N = F.t.length, out = new Array(N).fill(null), hist = [], S = []; let s = 0;
  for (let i = 1; i <= N; i++) if (i === N || day(F.t[i]) !== day(F.t[s])) { S.push([s, i - 1]); s = i; }
  for (const [a, b] of S) { const cum = new Map(); let c = 0; for (let k = a; k <= b; k++) { c += F.v[k]; cum.set(mins(F.t[k]), c); }
    const prev = hist.slice(-look); if (prev.length) { c = 0; for (let k = a; k <= b; k++) { c += F.v[k]; const m = mins(F.t[k]); let tot = 0, n = 0; for (const h of prev) { let v = null; for (const [mm, cv] of h) { if (mm <= m) v = cv; else break; } if (v != null) { tot += v; n++; } } out[k] = n && tot > 0 ? c / (tot / n) : null; } }
    hist.push([...cum.entries()]); }
  return { v: out, last: out[N - 1], days: Math.min(look, Math.max(0, S.length - 1)) };
}
export function versus(F, B, I) {                            // a share against an index: each bar's move minus the index's move over the same time, and the running total, in percentage points
  if (!I || !I.t || !I.t.length) return null; const at = new Map(); I.t.forEach((t, i) => at.set(t.slice(0, 16), I.c[i])); const n = B.t.length, ix = new Array(n).fill(null); let lastC = null, k = 0;
  for (let j = 0; j < n; j++) { const key = F.t[B.to[j]].slice(0, 16); if (at.has(key)) lastC = at.get(key); else { while (k < I.t.length && I.t[k].slice(0, 16) <= key) { lastC = I.c[k]; k++; } } ix[j] = lastC; }
  const bar = new Array(n).fill(null), run = new Array(n).fill(null); let j0 = ix.findIndex((x) => x > 0); if (j0 < 0) return null; let acc = 0; run[j0] = 0;
  for (let j = j0 + 1; j < n; j++) { if (!(ix[j] > 0) || !(ix[j - 1] > 0)) { run[j] = acc; continue; } const d = (B.c[j] / B.c[j - 1] - 1) * 100 - (ix[j] / ix[j - 1] - 1) * 100; bar[j] = d; acc += d; run[j] = acc; }
  const dayOf = (j) => B.t[j].slice(0, 10), lastDay = dayOf(n - 1); let f = n - 1; while (f > 0 && dayOf(f - 1) === lastDay) f--; const p = f > 0 ? f - 1 : f;      // the latest session against the close before it
  return { ix, bar, run, today: { stock: (B.c[n - 1] / B.c[p] - 1) * 100, index: ix[p] > 0 && ix[n - 1] > 0 ? (ix[n - 1] / ix[p] - 1) * 100 : null } };
}
export function buildup(H, n = 10) {                         // futures open interest against price, day by day: who is adding and who is leaving
  if (!H || !H.date || H.date.length < 2) return []; const out = [];
  for (let i = Math.max(1, H.date.length - n); i < H.date.length; i++) { const p0 = H.px[i - 1], p1 = H.px[i], o0 = H.oi[i - 1], o1 = H.oi[i]; if (!(p0 > 0 && p1 > 0 && o0 > 0 && o1 > 0)) continue; const dp = (p1 / p0 - 1) * 100, doi = (o1 / o0 - 1) * 100;
    const k = Math.abs(doi) < 0.5 ? "flat" : dp >= 0 && doi > 0 ? "long" : dp < 0 && doi > 0 ? "short" : dp >= 0 ? "cover" : "unwind";
    out.push({ day: H.date[i], dp, doi, oi: o1, k, name: { flat: "Little change in open interest", long: "Long build-up", short: "Short build-up", cover: "Short covering", unwind: "Long unwinding" }[k], side: k === "long" || k === "cover" ? "up" : k === "flat" ? "" : "dn",
      why: { flat: "open interest moved less than half a percent", long: "price up with open interest up: new longs", short: "price down with open interest up: new shorts", cover: "price up with open interest down: shorts buying back", unwind: "price down with open interest down: longs selling out" }[k] }); }
  return out;
}
function fpBar(lo, m, b, s, ratio) {                       // one footprint bar from its buying and selling at each price: busiest price, imbalances, stacked runs, value area
  let poc = 0; const tot = b.map((x, k) => x + s[k]); tot.forEach((x, k) => { if (x > tot[poc]) poc = k; }); const floor = 0.04 * sum(tot), ib = [], is = [];
  for (let k = 0; k < m; k++) { if (k > 0 && b[k] >= ratio * s[k - 1] && b[k] > floor) ib.push(k); if (k < m - 1 && s[k] >= ratio * b[k + 1] && s[k] > floor) is.push(k); }      // diagonal: buyers lifting at a price against sellers hitting one step lower
  const run = (a) => { let best = 0, cur = 0; a.forEach((k, i) => { cur = i && k === a[i - 1] + 1 ? cur + 1 : 1; best = Math.max(best, cur); }); return best; };
  const all = sum(tot), [va0, va1] = valueArea(tot, poc);
  const runs = (a) => { const out = []; let st = null; a.forEach((k, i) => { if (i && k === a[i - 1] + 1) return; if (st != null && a[i - 1] - st >= 2) out.push([st, a[i - 1]]); st = k; }); if (st != null && a.length && a[a.length - 1] - st >= 2) out.push([st, a[a.length - 1]]); return out; };      // three or more imbalances on neighbouring prices: a stacked imbalance
  return { lo, n: m, b, s, poc, ib, is, va0, va1, stackB: run(ib) >= 3, stackS: run(is) >= 3, runB: runs(ib), runS: runs(is), delta: sum(b) - sum(s), vol: all };
}
export function clustersRec(F, B, est, rec, fine = 1) {
  // Stage 58: where the recorder has a share's footprint (volume at each price per minute, side from the bid and offer), it replaces the estimate.
  // rec: { "YYYY-MM-DD": { "HH:MM": [[price in paise, bought, sold], ...] } }. A bar is used only if the recording holds at least 60% of the candle's volume.
  if (!rec || !Object.keys(rec).length) return { ...est, nRec: 0 }; const st = est.step, bars = est.bars.slice(); let nRec = 0;
  for (let j = 0; j < B.t.length; j++) { const D = rec[B.t[j].slice(0, 10)]; if (!D) continue; const m0 = mins(F.t[B.from[j]]), m1 = mins(F.t[B.to[j]]) + fine, cells = [];
    for (const [hm, list] of Object.entries(D)) { const mm = +hm.slice(0, 2) * 60 + +hm.slice(3, 5); if (mm >= m0 && mm < m1) for (const c of list) cells.push(c); }
    const got = sum(cells.map((c) => c[1] + c[2])); if (!cells.length || got < 0.6 * B.v[j]) continue;
    let lo = Math.floor(Math.min(B.l[j], ...cells.map((c) => c[0] / 100)) / st + 1e-9) * st; const hi = Math.max(B.h[j], ...cells.map((c) => c[0] / 100)), m = Math.max(1, Math.floor((hi - lo) / st + 1e-9) + 1), bb = new Array(m).fill(0), ss = new Array(m).fill(0);
    for (const [p, x, y] of cells) { const k = Math.min(m - 1, Math.max(0, Math.floor((p / 100 - lo) / st + 1e-9))); bb[k] += x; ss[k] += y; }
    bars[j] = { ...fpBar(lo, m, bb, ss, est.ratio), rec: true, cover: got / (B.v[j] || got) }; nRec++; }
  return { ...est, bars, nRec };
}
export function clusters(F, B, rows = 9, ratio = 3) {        // the footprint: inside every bar, volume at each price split into (estimated) selling and buying, with imbalances and the bar's busiest price
  const n = B.t.length, step = niceTick(med(B.h.map((h, j) => h - B.l[j]).filter((x) => x > 0)) / rows) || 1, dl = estDelta(F), bars = [];
  for (let j = 0; j < n; j++) { const lo = Math.floor(B.l[j] / step + 1e-9) * step, m = Math.max(1, Math.ceil((B.h[j] - lo) / step - 1e-9)), b = new Array(m).fill(0), s = new Array(m).fill(0);
    for (let i = B.from[j]; i <= B.to[j]; i++) { const a = Math.min(m - 1, Math.max(0, Math.floor((F.l[i] - lo) / step))), z = Math.min(m - 1, Math.max(0, Math.floor((F.h[i] - lo) / step))), w = F.v[i] / (z - a + 1), bs = F.v[i] > 0 ? (1 + dl[i] / F.v[i]) / 2 : 0.5;
      for (let k = a; k <= z; k++) { b[k] += w * bs; s[k] += w * (1 - bs); } }
    bars.push(fpBar(lo, m, b, s, ratio)); }
  return { step, bars, ratio };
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
  const X = o.opt; if (X) { const sh = X.basis || 0, at = (p) => (p > 0 ? p + sh : p), why = (t, p) => t + (sh && p > 0 ? ` · index strike ${inr2(p)}, drawn at the futures price (${sh > 0 ? "+" : "−"}${Math.abs(Math.round(sh))}, the futures' premium over the index)` : "");      // stage 62: option strikes are quoted on the index; on a futures chart they sit higher by the premium
    add("cw", "Call wall", at(X.call_wall), "opt", why("strike with the most call open interest: option writers defend it as a ceiling", X.call_wall)); add("pw", "Put wall", at(X.put_wall), "opt", why("strike with the most put open interest: option writers defend it as a floor", X.put_wall)); add("mp", "Max pain", at(X.max_pain), "opt", why("expiry price at which option buyers lose the most", X.max_pain));
    /* stage 62: no "gamma flip" line. Our pre-registered test (GEX_RULES.md, NIFTY 2019-2026) found next-day ranges no wider or narrower on either side of it. */ (X.puts || []).forEach((p, i) => add("pw" + (i + 2), "Put wall " + (i + 2), at(p), "opt", why("next-largest put open interest", p))); (X.calls || []).forEach((p, i) => add("cw" + (i + 2), "Call wall " + (i + 2), at(p), "opt", why("next-largest call open interest", p))); }
  for (const x of o.extra || []) if (x && x.p > 0 && isFinite(x.p) && !(o.daily && (x.g === "piv" || /^dma/.test(x.k)))) L.push(x);
  return L.filter((x) => x.g === "band" || /^[hl]52$/.test(x.k) || Math.abs(x.p / last - 1) < (o.daily ? 0.6 : 0.15)).sort((a, b) => b.p - a.p);
}
export function confluence(L, last, tol = 0.0025) {          // levels that sit on top of each other: three or more within a quarter of a percent make a zone
  const s = L.slice().sort((a, b) => a.p - b.p), out = []; let g = [];
  const flush = () => { if (g.length >= 3) out.push({ lo: g[0].p, hi: g[g.length - 1].p, n: g.length, names: g.map((x) => x.n), side: g[0].p > last ? "above" : g[g.length - 1].p < last ? "below" : "at" }); g = []; };
  for (const x of s) { if (g.length && x.p - g[0].p > tol * last) flush(); g.push(x); } flush(); return out;
}
export function optLevels(d) {                               // option walls from the evening's options map (F&O stocks and the indexes only)
  if (!d || !d.levels) return null; const L = d.levels, C = d.chain || {}, top = (oi, skip) => (C.strike && oi ? C.strike.map((k, i) => [k, oi[i] || 0]).filter(([k]) => k !== skip).sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]) : []);
  return { call_wall: L.call_wall, put_wall: L.put_wall, max_pain: L.max_pain, fut: L.fut, puts: top(C.pe_oi, L.put_wall), calls: top(C.ce_oi, L.call_wall), move5: L.move5, spot: L.spot, exp: L.m_exp, pcr: L.pcr };
}
export const SQ252 = Math.sqrt(252);
export const priced = (px, iv) => (px > 0 && iv > 0 ? (px * iv) / SQ252 : null);      // one session's move priced by options: one standard deviation, close to close
export function ivSource(days, known = {}) {
  // Stage 62. Which options the evening job's IV comes from on a day (fno_data.py): the front-month contract, or next month's when the front month has
  // under 5 calendar days left. Monthly expiry: the last Tuesday (Thursday before September 2025), or the trading day before it when that day is a holiday.
  // days: every known trading day ("YYYY-MM-DD"), to spot past holidays. known: the real expiry for a month, { "YYYY-MM": "YYYY-MM-DD" }, from the
  // options file (levels.m_exp): a holiday still ahead can't be seen in the data. Returns d -> { exp, left (calendar days), next (true when it reads next month's), sure }.
  const all = [...new Set(days)].filter(Boolean).sort(), have = new Set(all), maxK = all[all.length - 1] || "", memo = new Map(Object.entries(known)), dd = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const nextM = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
  const exp = (m) => { if (memo.has(m)) return memo.get(m); const y = +m.slice(0, 4), mo = +m.slice(5, 7), wd = m < "2025-09" ? 4 : 2, last = new Date(Date.UTC(y, mo, 0));
    let e = new Date(Date.UTC(y, mo - 1, last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7))).toISOString().slice(0, 10);
    if (e <= maxK && !have.has(e)) { let b = null; for (const d of all) { if (d >= e) break; if (d.slice(0, 7) === m) b = d; } if (b) e = b; }      // a holiday: the trading day before
    memo.set(m, e); return e; };
  return (d) => { let m = d.slice(0, 7), e = exp(m); if (d > e) { m = nextM(m); e = exp(m); }
    const sure = (x) => x in known || exp(x) <= maxK;      // the expiry is either given or already in the past of the data
    if (dd(e, d) < 5) { const n = nextM(m), e2 = exp(n); return { exp: e2, left: dd(e2, d), next: true, sure: sure(n) }; }
    return { exp: e, left: dd(e, d), next: false, sure: sure(m) }; };
}
export function ivStats(om, dy, o = {}) {
  // Stage 62. Implied volatility from the evening's options file (NSE's closing option prices, the F&O job), its 1-day and 5-day change
  // in volatility points, its percentile over the past year (from the file), and how this share's real sessions compared with the move
  // the options priced the evening before: Q = next session's high − low ÷ (price × IV ÷ √252). Today's unfinished candle is never used.
  // For a joined futures series (o.fut), the session after each monthly expiry is left out of close-to-close numbers: its jump can be the gap between two contracts.
  if (!om || !om.levels || !(om.levels.iv > 0)) return null;
  const L = om.levels, H = om.hist || {}, dt = H.date || [], ivs = H.iv || [], pxs = H.px || [], n = dt.length, today = o.today || "";
  const pts = (k) => (n > k && ivs[n - 1] > 0 && ivs[n - 1 - k] > 0 ? (ivs[n - 1] - ivs[n - 1 - k]) * 100 : null);
  const D = dy && dy.t ? dy.t.map((t) => t.slice(0, 10)) : [], at = new Map(D.map((d, i) => [d, i])), skip = new Set(o.fut ? rolls(D).map((r) => r.next) : []);
  const Q = [], ins = [];
  for (let i = 0; i < n; i++) { const iv = ivs[i], px = pxs[i], j = at.get(dt[i]); if (!(iv > 0) || !(px > 0) || j == null || j + 1 >= D.length || D[j + 1] === today) continue;
    if ((Date.parse(D[j + 1]) - Date.parse(D[j])) / 864e5 > 5) continue;
    const h = dy.h[j + 1], l = dy.l[j + 1]; if (h > 0 && l > 0 && h >= l) Q.push((h - l) / priced(px, iv));
    if (!skip.has(D[j + 1]) && dy.c[j] > 0) ins.push(Math.abs(dy.c[j + 1] - dy.c[j]) <= priced(dy.c[j], iv) ? 1 : 0); }
  Q.sort((a, b) => a - b); const q = (p) => (Q.length ? Q[Math.min(Q.length - 1, Math.round(p * (Q.length - 1)))] : null);
  let hv = null; const done = D.length && D[D.length - 1] === today ? D.length - 1 : D.length;      // realised volatility of the last 20 finished sessions
  if (done >= 21) { const r = []; for (let j = done - 20; j < done; j++) if (!skip.has(D[j]) && dy.c[j - 1] > 0 && dy.c[j] > 0) r.push(Math.log(dy.c[j] / dy.c[j - 1]));
    if (r.length >= 15) { const mu = r.reduce((a, b) => a + b, 0) / r.length; hv = Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / (r.length - 1)) * SQ252; } }
  // a reading that moved to another month's options is not a change in volatility: those pairs give no change (stage 62 fix)
  const src = ivSource([...dt, ...D], /^\d{4}-\d{2}-\d{2}$/.test(L.m_exp || "") ? { [L.m_exp.slice(0, 7)]: L.m_exp } : {}), S = dt.map((d) => src(d).exp), moved = (i) => i > 0 && S[i] !== S[i - 1];
  let d1 = pts(1), d5 = pts(5), since = null, sw = null;
  if (n > 1 && moved(n - 1)) { d1 = null; sw = dt[n - 1]; }
  for (let i = n - 1; i > n - 6 && i > 0; i--) if (moved(i)) { d5 = null; sw = dt[i]; if (i < n - 1 && ivs[n - 1] > 0 && ivs[i] > 0) since = { pts: (ivs[n - 1] - ivs[i]) * 100, from: dt[i], k: n - 1 - i }; break; }
  return { iv: L.iv, pct: L.iv_pct ?? null, at: n ? dt[n - 1] : null, d1, d5, since, sw, src: n ? src(dt[n - 1]) : null, hv, n: Q.length, q50: q(0.5), q25: q(0.25), q75: q(0.75),
    inside: ins.length ? ins.reduce((a, b) => a + b, 0) / ins.length : null, insideN: ins.length };
}
export const LAMBDA = 0.94;
export function usualMove(dy, o = {}) {
  // Stage 63. How far a share usually moves in a session, from its own daily candles (for shares with no options). Chosen by a test written
  // down before it ran (MOVE_RULES.md) on 2,343 NSE shares over two years: of five ways to measure the size of tomorrow's close-to-close move,
  // RiskMetrics' EWMA (lambda 0.94: recent sessions count most) was the most accurate in both the design year and the unseen year; for the
  // usual high-to-low, nothing beat Wilder's ATR(14), so ATR(14) stays, worked out as TradingView does (in rupees, Wilder's smoothing).
  // A day counts only with open/high/low/close above zero, a sane high and low, and volume. A move of 25% or more is a split, bonus or bad
  // print (NSE's widest band for a share without options is 20%): it is skipped, and ATR starts again after it. Today's unfinished candle is never used.
  if (!dy || !dy.t || dy.t.length < 22) return null;
  const D = dy.t.map((t) => t.slice(0, 10)); let n = D.length; if (n && o.today && D[n - 1] === o.today) n--;
  const good = (j) => dy.o[j] > 0 && dy.h[j] > 0 && dy.l[j] > 0 && dy.c[j] > 0 && dy.h[j] >= Math.max(dy.o[j], dy.c[j]) - 1e-9 && dy.l[j] <= Math.min(dy.o[j], dy.c[j]) + 1e-9 && (!dy.v || dy.v[j] > 0);
  const R = []; let prev = -1, hole = false, brk = null, brkJ = -1;
  for (let j = 0; j < n; j++) { if (!good(j)) { hole = true; continue; }
    if (prev >= 0) { const r = Math.log(dy.c[j] / dy.c[prev]), gap = (Date.parse(D[j]) - Date.parse(D[prev])) / 864e5;
      if (Math.abs(Math.exp(r) - 1) >= 0.25) { brk = D[j]; brkJ = j; } else if (!hole && gap <= 5) R.push({ j, r }); }
    prev = j; hole = false; }
  if (R.length < 21) return null;
  // EWMA: seeded with the variance of the first 20 moves; sig[k] is the forecast for move k, made before it
  const r20 = R.slice(0, 20).map((x) => x.r), mu = r20.reduce((a, b) => a + b, 0) / 20; let s2 = r20.reduce((a, b) => a + (b - mu) ** 2, 0) / 19;
  const sigAt = {}, ins = [];
  for (let k = 20; k < R.length; k++) { const sg = Math.sqrt(s2); sigAt[D[R[k].j]] = sg; if (sg > 0) ins.push(Math.abs(R[k].r) <= sg ? 1 : 0); s2 = LAMBDA * s2 + (1 - LAMBDA) * R[k].r ** 2; }
  const last = ins.slice(-120);
  // ATR(14), Wilder, in rupees, from the candle after the last split or bad print
  const tr = []; let p = -1; for (let j = Math.max(0, brkJ); j < n; j++) { if (!good(j)) continue; if (p >= 0) tr.push(Math.max(dy.h[j] - dy.l[j], Math.abs(dy.h[j] - dy.c[p]), Math.abs(dy.l[j] - dy.c[p]))); p = j; }
  let atr = null; if (tr.length >= 14) { atr = tr.slice(0, 14).reduce((a, b) => a + b, 0) / 14; for (let k = 14; k < tr.length; k++) atr = (atr * 13 + tr[k]) / 14; }
  let lj = n - 1; while (lj >= 0 && !good(lj)) lj--;
  const base = lj >= 0 ? dy.c[lj] : null;
  return { next: Math.sqrt(s2) || null, sigAt, lastDone: lj >= 0 ? D[lj] : null, base, atr, atrPct: atr && base ? atr / base : null, brk, n: R.length,
    inside: last.length ? last.reduce((a, b) => a + b, 0) / last.length : null, insideN: last.length };
}
export const band = (px, sg) => (px > 0 && sg > 0 ? { up: px * Math.exp(sg), dn: px * Math.exp(-sg) } : null);      // ±1σ of a log move, around a price
export function events(B, max = 14, floor = 0) {            // floor: a bar's usual traded value (rupees) below which nothing is read; quiet shares give noise
  // effort against result, by fixed rules on the display bars. Readings a tape reader would make; none is a tested signal.
  // ABS absorption: at least twice the usual volume, well under the usual range. REJ rejection: a new session extreme on heavy volume that closed back off it.
  // EXH exhaustion: a new session extreme on thin volume. TRAP: a heavy-volume break of the session extreme that the next two bars took back. DIV: a higher high (lower low) the running delta did not confirm.
  const n = B.t.length, ev = [], rng = B.h.map((h, j) => h - B.l[j]), brkH = [], brkL = []; let cum = 0, dh = -Infinity, dlw = Infinity, cur = "", hiAt = null, loAt = null; const C = [];
  for (let j = 0; j < n; j++) { cum += B.d[j]; C.push(cum); const d0 = day(B.t[j]); if (d0 !== cur) { cur = d0; dh = -Infinity; dlw = Infinity; hiAt = loAt = null; }
    const nh = B.h[j] > dh && dh > -Infinity, nl = B.l[j] < dlw && dlw < Infinity;
    if (j >= 20) { const mv = med(B.v.slice(j - 20, j)), mr = med(rng.slice(j - 20, j)), v = B.v[j], r = rng[j], up = (B.c[j] - B.l[j]) / (r || 1), w10h = Math.max(...B.h.slice(j - 10, j + 1)), w10l = Math.min(...B.l.slice(j - 10, j + 1)), pos = (B.c[j] - w10l) / (w10h - w10l || 1), x = mv > 0 ? v / mv : 0, f = (p) => p.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (mv > 0 && mr > 0 && mv * B.c[j] >= floor) {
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
export function tapeGrid(R, o = {}) {
  // The recorded book as a time-by-price grid of resting size, the way a liquidity heatmap is built: one cell per price row per sample.
  // The feed shows five levels a side. A positive cell is a size the feed showed in that sample. When price moves away, the size last seen at a level
  // is kept as a NEGATIVE cell (remembered, not confirmed) until price comes back to it, trades through it, or `ttl` samples pass.
  // Row size: the usual gap between two neighbouring levels of this share's book, so the five levels a side form one band instead of scattered stripes.
  const cap = o.cap || 240, win = o.win || 300, ttl = o.ttl || 400; let lo = Infinity, hi = -Infinity, tick = Infinity; const gaps = [];
  for (const r of R) { for (const side of [r.b, r.s]) for (let k = 0; k < side.length; k++) { const p = side[k][0]; if (p < lo) lo = p; if (p > hi) hi = p; if (k) { const g = Math.abs(p - side[k - 1][0]); if (g > 1e-9) { if (g < tick) tick = g; gaps.push(g); } } } if (r.ltp < lo) lo = r.ltp; if (r.ltp > hi) hi = r.ltp; }
  if (!(hi > lo) || !isFinite(tick)) return null; tick = +tick.toFixed(4);
  const mg = med(gaps) || tick, mult = [100, 50, 20, 10, 5, 2, 1].find((m) => m * tick <= mg * 1.001) || 1; let step = +(mult * tick).toFixed(4); while ((hi - lo) / step > cap) step *= 2;
  const base = Math.round(lo / step) * step, n = Math.round((hi - base) / step) + 2, K = (p) => Math.min(n - 1, Math.max(0, Math.round((p - base) / step))), N = R.length, v = new Float32Array(N * n), cur = new Float32Array(n), at = new Int32Array(n); let seen = 0, k0 = n, k1 = -1;
  R.forEach((r, i) => { const all = [...r.b, ...r.s].map((x) => [K(x[0]), x[1]]);
    if (all.length) { k0 = n; k1 = -1; for (const [k] of all) { if (k < k0) k0 = k; if (k > k1) k1 = k; }
      for (let k = k0; k <= k1; k++) cur[k] = 0;              // inside the five-level window the feed is the truth: a row it no longer lists holds no orders
      for (const [k, q] of all) { cur[k] += q; at[k] = i; } }
    if (i) { const p = R[i - 1], a = K(Math.min(p.ltp, r.ltp)), z = K(Math.max(p.ltp, r.ltp)); for (let k = a; k <= z; k++) if (k < k0 || k > k1) cur[k] = 0; }      // price traded through a remembered level: it is gone
    for (let k = 0; k < n; k++) { const x = cur[k]; if (!(x > 0)) continue; const live = all.length && k >= k0 && k <= k1; if (!live && i - at[k] > ttl) { cur[k] = 0; continue; } v[i * n + k] = live ? x : -x; if (!live) seen++; } });
  // The contrast scale, set from the sizes the feed showed lately (the last `win` samples): the brightest colour starts a little above the size that only
  // about 3 in 100 live cells reach. So an ordinary level is dark blue, and only the unusually large ones light up - whatever the share's usual size is.
  const recent = []; for (let i = Math.max(0, N - win); i < N; i++) for (let k = 0; k < n; k++) { const x = v[i * n + k]; if (x > 0) recent.push(x); } recent.sort((x, y) => x - y);
  const top = recent.length ? recent[Math.min(recent.length - 1, Math.floor(recent.length * 0.97))] / 0.6 : 1, last = R[N - 1], cob = last ? [...last.s.map((x) => ({ p: x[0], q: x[1], side: -1 })), ...last.b.map((x) => ({ p: x[0], q: x[1], side: 1 }))] : [];
  if (last && k1 >= 0) for (let k = 0; k < n; k++) if ((k < k0 || k > k1) && cur[k] > 0) cob.push({ p: base + k * step, q: cur[k], side: k < k0 ? 1 : -1, dim: true });      // sizes last seen outside the window, as on a depth ladder
  return { lo: base - step / 2, step, n, v, cut: [0, top], top, cob, seen, tick, rows: mult };
}

// ── levels every NSE share has, options or not (stage 52) ──
// The exchange's price band for the day, higher-timeframe highs, lows and averages, unfilled gaps, floor pivots and the central pivot range,
// round numbers, second-busiest prices in the profile, the days most shares were taken for delivery, and reported bulk and block deals.
const lv = (k, n, p, g, why) => ({ k, n, p, g, why }), inr2 = (p) => p.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function dailyLevels(Dy, last) {                      // from daily candles: 52-week extremes, last week's and last month's range, the long averages, and gaps not yet filled
  const out = [], n = Dy && Dy.t ? Dy.t.length : 0; if (n < 30) return out; const wk = (t) => { const d = new Date(t.slice(0, 10) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }, mo = (t) => t.slice(0, 7);
  const e = n - 1, a = Math.max(0, e - 250), hi = (i0, i1) => Math.max(...Dy.h.slice(i0, i1)), lo = (i0, i1) => Math.min(...Dy.l.slice(i0, i1));
  if (e - a >= 60) { out.push(lv("h52", "52-week high", hi(a, e), "htf", `highest price of the last ${e - a} sessions`)); out.push(lv("l52", "52-week low", lo(a, e), "htf", `lowest price of the last ${e - a} sessions`)); }
  const span = (key) => { const cur = key(Dy.t[e]); let j = e; while (j >= 0 && key(Dy.t[j]) === cur) j--; if (j < 0) return null; const prev = key(Dy.t[j]); let i = j; while (i >= 0 && key(Dy.t[i]) === prev) i--; return [i + 1, j + 1]; };
  const w = span(wk), m = span(mo); if (w) { out.push(lv("pwh", "Last week's high", hi(w[0], w[1]), "htf", "highest price of the previous week")); out.push(lv("pwl", "Last week's low", lo(w[0], w[1]), "htf", "lowest price of the previous week")); }
  if (m) { out.push(lv("pmh", "Last month's high", hi(m[0], m[1]), "htf", "highest price of the previous month")); out.push(lv("pml", "Last month's low", lo(m[0], m[1]), "htf", "lowest price of the previous month")); }
  for (const k of [20, 50, 200]) if (e >= k) out.push(lv("dma" + k, `${k}-day avg`, sum(Dy.c.slice(e - k, e)) / k, "htf", `average close of the ${k} sessions before today`));
  const gaps = []; for (let i = Math.max(1, e - 120); i < e; i++) { if (Dy.l[i] > Dy.h[i - 1]) { let top = Dy.l[i]; for (let j = i + 1; j <= e && top > Dy.h[i - 1]; j++) top = Math.min(top, Dy.l[j]); if (top > Dy.h[i - 1] * 1.002) gaps.push([Dy.t[i].slice(0, 10), Dy.h[i - 1], top, "up"]); }
    if (Dy.h[i] < Dy.l[i - 1]) { let bot = Dy.h[i]; for (let j = i + 1; j <= e && bot < Dy.l[i - 1]; j++) bot = Math.max(bot, Dy.h[j]); if (bot < Dy.l[i - 1] * 0.998) gaps.push([Dy.t[i].slice(0, 10), bot, Dy.l[i - 1], "dn"]); } }
  gaps.sort((x, y) => Math.abs((x[1] + x[2]) / 2 - last) - Math.abs((y[1] + y[2]) / 2 - last)).slice(0, 3).forEach(([d, b, t, s]) => { const far = last > t ? b : last < b ? t : null, tag = `${d.slice(8)}/${d.slice(5, 7)}`;
    out.push(lv("gap" + d, "Gap", far == null ? (b + t) / 2 : last > t ? t : b, "gap", `${s === "up" ? "gap up" : "gap down"} of ${tag}, still open between ${inr2(b)} and ${inr2(t)}: price has not traded through it since`)); });
  return out;
}
export function pivots(y) {                                  // floor pivots and the central pivot range from the previous session's high, low and close
  if (!y || !(y.h > 0)) return []; const P = (y.h + y.l + y.c) / 3, bc = (y.h + y.l) / 2, tc = 2 * P - bc, r = y.h - y.l;
  return [lv("pp", "Pivot", P, "piv", "(high + low + close) ÷ 3 of the previous session"), lv("r1", "R1", 2 * P - y.l, "piv", "first floor-pivot resistance"), lv("s1", "S1", 2 * P - y.h, "piv", "first floor-pivot support"), lv("r2", "R2", P + r, "piv", "second floor-pivot resistance"), lv("s2", "S2", P - r, "piv", "second floor-pivot support"),
    lv("tc", "CPR top", Math.max(tc, bc), "piv", "top of the central pivot range"), lv("bc", "CPR bottom", Math.min(tc, bc), "piv", "bottom of the central pivot range")];
}
export function roundLevels(last) {                          // whole numbers traders watch: the two above and the two below
  if (!(last > 0)) return []; const st = last < 50 ? 5 : last < 200 ? 10 : last < 1000 ? 50 : last < 5000 ? 100 : last < 20000 ? 500 : 1000, b = Math.floor(last / st) * st, out = [];
  for (const p of [b - st, b, b + st, b + 2 * st]) if (p > 0 && Math.abs(p - last) > st * 0.02) out.push(lv("rn" + p, "Round " + p.toLocaleString("en-IN"), p, "rnd", "a whole number: resting orders tend to collect at these"));
  return out;
}
export function shelves(P, max = 3) {                        // other busy prices in the profile besides the busiest: clear peaks with a dip between them and their neighbours
  if (!P) return []; const v = P.vol, n = v.length, top = v[P.pocK], out = [];
  for (let k = 2; k < n - 2; k++) { if (Math.abs(k - P.pocK) < 4 || v[k] < 0.55 * top || v[k] < v[k - 1] || v[k] < v[k + 1] || v[k] < v[k - 2] || v[k] < v[k + 2]) continue; const a = Math.min(k, P.pocK), b = Math.max(k, P.pocK); let dip = Infinity; for (let j = a + 1; j < b; j++) dip = Math.min(dip, v[j]); if (dip <= 0.75 * v[k]) out.push([v[k], P.lo + (k + 0.5) * P.step]); }
  return out.sort((x, y) => y[0] - x[0]).slice(0, max).map(([q, p], i) => lv("hvn" + i, "Volume shelf", p, "vol", `a second busy price: ${Math.round((q / top) * 100)}% of the volume at the busiest price traded here`));
}
export function delivery(d, look = 60) {                     // shares actually taken for delivery each day (NSE's own figure): the usual share, the latest, and the heaviest days
  if (!d || !d.d || d.d.length < 25) return null; const n = d.d.length, pct = d.d.map((_, i) => (d.v[i] > 0 ? (d.q[i] / d.v[i]) * 100 : null)), avg = (a, b) => { const x = pct.slice(a, b).filter((y) => y != null); return x.length ? sum(x) / x.length : null; };
  const a0 = Math.max(0, n - look), mq = med(d.q.slice(a0, n).filter((x) => x > 0)), days = [];
  for (let i = a0; i < n; i++) if (mq > 0 && d.q[i] >= 2 * mq && pct[i] != null) days.push({ i, day: d.d[i], close: d.c[i], pct: pct[i], x: d.q[i] / mq, qty: d.q[i], up: d.c[i] >= d.p[i] });
  days.sort((x, y) => y.qty - x.qty); const last = pct[n - 1], a5 = avg(n - 6, n - 1), a20 = avg(n - 21, n - 1), ch5 = d.c[n - 1] / d.c[Math.max(0, n - 6)] - 1, r5 = avg(n - 5, n);
  const read = r5 != null && a20 ? (r5 >= 1.2 * a20 ? (ch5 >= 0 ? ["up", "Delivery is rising with price", "More of the volume is being taken home than usual while price holds or rises: the mark of accumulation."] : ["dn", "Delivery is rising while price falls", "More shares are changing hands for keeps as price falls: holders are selling out to new owners."])
    : r5 <= 0.8 * a20 ? ["", "Delivery is below usual", "Most of the recent volume was intraday trading, not shares taken home: moves on it carry less weight."] : ["", "Delivery is near its usual share", "Nothing unusual in how much of the volume is taken for delivery."]) : null;
  return { day: d.d[n - 1], last, a5, a20, r5, pct, dates: d.d, days: days.slice(0, 3), read, top: days[0] || null };
}
export function deliveryLevels(D) { return D ? D.days.map((x, i) => lv("dlv" + i, "Delivery day", x.close, "dlv", `close of ${x.day.slice(8)}/${x.day.slice(5, 7)}, when ${x.pct.toFixed(0)}% of the volume was taken for delivery (${x.x.toFixed(1)}× the usual quantity)`)) : []; }
export function dealRows(rows, sym) {                        // reported bulk and block deals in this share: one line per day and side, biggest value first
  const by = new Map(), mon = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 }, iso = (s) => { const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(s || "").trim()); return m ? `${m[3]}-${String(mon[m[2].toUpperCase()] || 0).padStart(2, "0")}-${m[1].padStart(2, "0")}` : String(s || "").slice(0, 10); };
  for (const r of rows || []) { if (!r || r.sym !== sym || !(r.price > 0) || !(r.qty > 0)) continue; const day = iso(r.date), side = /^B/i.test(r.side) ? "buy" : "sell", k = day + "|" + side + "|" + r.kind, g = by.get(k) || { day, side, kind: r.kind, qty: 0, val: 0, cr: 0, who: new Map() }; g.qty += r.qty; g.val += r.qty * r.price; g.cr += r.cr || 0; g.who.set(r.who, (g.who.get(r.who) || 0) + r.qty); by.set(k, g); }
  return [...by.values()].map((g) => ({ day: g.day, side: g.side, kind: g.kind, qty: g.qty, price: g.val / g.qty, cr: g.cr, who: [...g.who.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]) })).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.cr - a.cr));
}
export function dealLevels(R, max = 3) { return R.slice().sort((a, b) => b.cr - a.cr).slice(0, max).map((x, i) => lv("deal" + i, `${x.kind} ${x.side}`, x.price, "deal", `${x.kind.toLowerCase()} deal of ${x.day.slice(8)}/${x.day.slice(5, 7)}: ${x.who[0] || "a reported party"}${x.who.length > 1 ? ` and ${x.who.length - 1} more` : ""} ${x.side === "buy" ? "bought" : "sold"} ₹${x.cr.toFixed(1)} Cr at an average of ${inr2(x.price)}`)); }
export function rolls(days) {
  // Stage 60. The monthly index futures of NSE expire on the last Tuesday of the month, or on the trading day before it when that Tuesday is a holiday
  // (rule in force since September 2025; Thursday before that, so earlier months get no mark). days: the sorted trading days in the data, "YYYY-MM-DD".
  // Returns [{ exp, next }]: the expiry day, and the first trading day after it, when a series that joins each month's nearest contract switches.
  const have = new Set(days), out = [], months = [...new Set(days.map((d) => d.slice(0, 7)))];
  for (const m of months) { if (m < "2025-09") continue; const y = +m.slice(0, 4), mo = +m.slice(5, 7), last = new Date(Date.UTC(y, mo, 0)), back = (last.getUTCDay() - 2 + 7) % 7, tue = new Date(Date.UTC(y, mo - 1, last.getUTCDate() - back)).toISOString().slice(0, 10);
    let exp = null; for (const d of days) if (d <= tue && d.slice(0, 7) === m) exp = d;      // that Tuesday, or the last trading day before it in the same month
    if (!exp || (exp !== tue && have.has(tue))) continue; const next = days.find((d) => d > exp); if (next) out.push({ exp, next }); }
  return out;
}
export function bandLevels(q, fut = false) { return q && q.upper > 0 && q.lower > 0 ? (fut      // a futures contract has an operating range, which NSE can widen during the day; a share has a fixed circuit
  ? [lv("ucl", "Upper band", q.upper, "band", "today's operating range for this futures contract, top: NSE can widen it during the day"), lv("lcl", "Lower band", q.lower, "band", "today's operating range for this futures contract, bottom: NSE can widen it during the day")]
  : [lv("ucl", "Upper circuit", q.upper, "band", "today's price band ceiling: the exchange accepts no trade above it"), lv("lcl", "Lower circuit", q.lower, "band", "today's price band floor: the exchange accepts no trade below it")]) : []; }
