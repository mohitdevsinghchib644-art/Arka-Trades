// Arka Trades · order-flow maths (stage 50). Pure functions on candles {t, o, h, l, c, v}; no page code, so they are tested on their own.
// Honest limits: Angel One gives candles and a five-level book, not the trade tape. VWAP and the volume profile are exact to the candle size used.
// "Delta" and "big volume" are ESTIMATES from candles: a bar's volume is split into buying and selling by where it closed in its range.
const sum = (a) => a.reduce((x, y) => x + y, 0);
const day = (t) => t.slice(0, 10), hm = (t) => t.slice(11, 16);
export const TF = { "5m": { fine: "ONE_MINUTE", days: 5, mins: 5, label: "5 minutes · last 5 days" }, "15m": { fine: "FIVE_MINUTE", days: 20, mins: 15, label: "15 minutes · last 20 days" },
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
