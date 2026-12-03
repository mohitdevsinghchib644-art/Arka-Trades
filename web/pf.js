// Arka Trades · portfolio maths. A line-by-line port of the Streamlit app's portfolio_page.py so both apps show the
// same numbers. Pure functions, no network. Dates are "YYYY-MM-DD" strings (they compare correctly as text).
export const TAX_DEFAULTS = { stcg: 20, ltcg: 12.5, exempt: 125000, cess: 4 };
const DAY = 86400000;
const ts = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const daysBetween = (a, b) => Math.round((ts(b) - ts(a)) / DAY);
export function addMonths(d, n) {
  let y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n; const day = +d.slice(8, 10);
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  const last = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}
export function fy(d) { const y = +d.slice(5, 7) >= 4 ? +d.slice(0, 4) : +d.slice(0, 4) - 1; return `FY${y}-${String((y + 1) % 100).padStart(2, "0")}`; }
const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ── buys, sells, splits ──
export function splitFactor(splits, since) {              // today's shares per share held at `since`
  let f = 1; if (since == null) return f;
  for (const [d, r] of splits || []) if (d > since) f *= r;
  return f;
}
export const MAIN = "Main", ALL = "All books";
export function engine(lots, sells, splits = {}) {         // split-adjust, then match sells to the oldest buys (FIFO) inside each book
  const groups = {};
  for (const l of lots) {
    const sym = String(l.sym).toUpperCase(), f = splitFactor(splits[sym], l.date || null), q = +l.qty, p = +l.price;
    const book = l.book || MAIN, k = book + "|" + sym;
    (groups[k] = groups[k] || []).push({ id: l.id, sym, book, date: l.date || null, qty: q * f, price: f ? p / f : p, rawQty: q, rawPrice: p, factor: f, note: l.note || "", open: q * f, consumed: [] });
  }
  for (const g of Object.values(groups)) g.sort((a, b) => cmp(a.date || "", b.date || "") || cmp(String(a.id), String(b.id)));
  const realised = [], problems = [], adjSells = [];
  const ordered = sells.slice().sort((a, b) => cmp(a.date || "", b.date || "") || cmp(String(a.id), String(b.id)));
  for (const s of ordered) {
    const sd = s.date || null, sym = String(s.sym).toUpperCase(), f = splitFactor(splits[sym], sd), q = s.qty * f, p = s.price / f;
    const book = s.book || MAIN;
    adjSells.push({ ...s, sym, book, date: sd, qty: q, price: p, rawQty: s.qty, rawPrice: s.price, factor: f });
    const pool = (groups[book + "|" + sym] || []).filter((l) => l.date == null || sd == null || l.date <= sd);
    const avail = sum(pool.map((l) => l.open));
    if (q > avail + 1e-6) problems.push(`Sell of ${+s.qty.toFixed(4)} ${sym} on ${s.date} is more than the ${+(f ? avail / f : avail).toFixed(4)} shares held then. Check the sell or add the missing buy.`);
    let rem = Math.min(q, avail);
    for (const l of pool) {
      if (rem <= 1e-9) break;
      const take = Math.min(l.open, rem);
      if (take <= 1e-9) continue;
      l.open -= take; l.consumed.push([sd, take]); rem -= take;
      const longTerm = Boolean(l.date && sd && sd > addMonths(l.date, 12));
      realised.push({ sym, book, sellId: s.id, sellDate: sd, buyDate: l.date, qty: take, buyPrice: l.price, sellPrice: p, cost: take * l.price, proceeds: take * p, gain: take * (p - l.price),
                      days: l.date && sd ? daysBetween(l.date, sd) : null, term: longTerm ? "LT" : "ST", fy: sd ? fy(sd) : "—" });
    }
  }
  return { alots: Object.values(groups).flat(), realised, problems, adjSells };
}
// quotes: {SYM: {price, prev}}   plans: {"Book|SYM": {stop, target}}   sectors: {SYM: name}   techs: {SYM: tech()}
export function aggregate(alots, quotes, plans = {}, sectors = {}, techs = {}, bookFilter = ALL) {
  const by = {};
  for (const l of alots) if (l.open > 1e-9) (by[l.sym] = by[l.sym] || []).push(l);
  const out = [];
  for (const [sym, ls] of Object.entries(by)) {
    const qty = sum(ls.map((l) => l.open)), invested = sum(ls.map((l) => l.open * l.price)), q = quotes[sym] || {};
    const ltp = q.price ?? null, prev = q.prev ?? null, value = ltp != null ? qty * ltp : null;
    const books = [...new Set(ls.map((l) => l.book))].sort(), planBook = books.length === 1 ? books[0] : bookFilter !== ALL ? bookFilter : books[0], plan = plans[planBook + "|" + sym] || {};
    const sl = plan.stop ?? null, tgt = plan.target ?? null, avg = qty ? invested / qty : 0;
    const dates = ls.map((l) => l.date).filter(Boolean).sort();
    out.push({ sym, books, planBook, name: q.name || "", sector: sectors[sym] || "Unclassified", qty, avg, invested, ltp, value, chg: ltp != null && prev ? (ltp / prev - 1) * 100 : null,
      pnl: value != null ? value - invested : null, pnlPct: value != null && invested ? (value / invested - 1) * 100 : null, dayPnl: ltp != null && prev ? qty * (ltp - prev) : null,
      lots: ls.slice().sort((a, b) => cmp(a.date || "", b.date || "")), splitAdj: ls.some((l) => l.factor !== 1), sl, target: tgt,
      risk: sl != null && ltp != null && ltp > sl ? qty * (ltp - sl) : sl != null && ltp != null ? 0 : null, reward: tgt != null && ltp != null && tgt > ltp ? qty * (tgt - ltp) : null,
      rMult: sl != null && ltp != null && avg > sl ? (ltp - avg) / (avg - sl) : null, slHit: sl != null && ltp != null && ltp <= sl, tech: techs[sym] || null, firstDate: dates[0] || null });
  }
  const total = sum(out.filter((h) => h.value != null).map((h) => h.value));
  for (const h of out) h.weight = h.value != null && total ? (h.value / total) * 100 : null;
  return out.sort((a, b) => (a.value == null) - (b.value == null) || (b.value || 0) - (a.value || 0));
}
export function totals(holds, alots) {
  const valid = holds.filter((h) => h.value != null), inv = sum(holds.map((h) => h.invested)), invV = sum(valid.map((h) => h.invested)), val = sum(valid.map((h) => h.value));
  const day = sum(valid.filter((h) => h.dayPnl != null).map((h) => h.dayPnl));
  const den = sum(holds.filter((h) => h.value).map((h) => h.value)), anyStop = holds.some((h) => h.sl != null);
  return { inv, val, pnl: val - invV, pnlPct: invV ? (val / invV - 1) * 100 : null, day, dayPct: val - day ? (day / (val - day)) * 100 : null, n: holds.length, nValid: valid.length,
           nLots: alots.filter((l) => l.open > 1e-9).length, heat: den && anyStop ? (sum(holds.filter((h) => h.sl != null).map((h) => h.risk || 0)) / den) * 100 : null };
}
export function dividends(alots, divs, today) {            // gross dividends received per buy, from the dividend history
  const rows = [];
  for (const l of alots) {
    if (l.date == null) continue;
    for (const [d, amt] of divs[l.sym] || []) {
      if (d <= l.date || d > today) continue;
      const held = l.qty - sum(l.consumed.filter(([sd]) => sd != null && sd < d).map(([, q]) => q));
      if (held > 1e-9) rows.push({ sym: l.sym, exDate: d, perShare: amt, qty: held, amount: held * amt, fy: fy(d) });
    }
  }
  return rows;
}

// ── performance ──
export function xirrOf(flows) {                            // flows: [[date, amount]]  money out negative, money in positive
  flows = flows.filter(([, a]) => a);
  if (flows.length < 2 || !flows.some(([, a]) => a > 0) || !flows.some(([, a]) => a < 0)) return null;
  const t0 = flows.map(([d]) => d).sort()[0], npv = (r) => sum(flows.map(([d, a]) => a / Math.pow(1 + r, daysBetween(t0, d) / 365)));
  let lo = -0.99, hi = 20, fLo = npv(lo); const fHi = npv(hi);
  if (!isFinite(fLo) || !isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 140; i++) { const mid = (lo + hi) / 2, fMid = npv(mid); if (fLo * fMid <= 0) hi = mid; else { lo = mid; fLo = fMid; } }
  return (lo + hi) / 2;
}
export function portfolioXirr(alots, adjSells, holds, today) {
  const flows = alots.filter((l) => l.date).map((l) => [l.date, -l.qty * l.price]).concat(adjSells.filter((s) => s.date).map((s) => [s.date, s.qty * s.price]));
  if (!flows.length) return { xirr: null, days: 0 };
  const span = daysBetween(flows.map(([d]) => d).sort()[0], today);
  if (span < 60) return { xirr: null, days: span };
  flows.push([today, sum(holds.filter((h) => h.value != null).map((h) => h.value))]);
  return { xirr: xirrOf(flows), days: span };
}
// closes: {SYM: {d: [dates], c: [closes]}}   bench: {d, c} or null
// -> {d, value, flow, net, r, bench} : daily holdings value, money put in, and an index bought and sold with the same cash
export function timeline(alots, adjSells, closes, bench) {
  const dated = alots.filter((l) => l.date != null && closes[l.sym]);
  if (!dated.length) return null;
  const start = dated.map((l) => l.date).sort()[0], syms = [...new Set(dated.map((l) => l.sym))].sort();
  const pre = new Date(ts(start) - 7 * DAY).toISOString().slice(0, 10);
  const all = [...new Set(syms.flatMap((s) => closes[s].d))].sort().filter((d) => d >= pre), idx = all.filter((d) => d >= start);
  if (idx.length < 2) return null;
  const px = {};                                           // forward-fill, then back-fill, on the window that starts a week early
  for (const s of syms) {
    const m = new Map(closes[s].d.map((d, i) => [d, closes[s].c[i]])), col = all.map((d) => (m.has(d) && m.get(d) != null ? m.get(d) : null));
    for (let i = 1; i < col.length; i++) if (col[i] == null) col[i] = col[i - 1];
    for (let i = col.length - 2; i >= 0; i--) if (col[i] == null) col[i] = col[i + 1];
    px[s] = col.slice(all.length - idx.length);
  }
  const n = idx.length, qty = Object.fromEntries(syms.map((s) => [s, new Array(n).fill(0)])), flow = new Array(n).fill(0);
  const snap = (d) => { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (idx[mid] < d) lo = mid + 1; else hi = mid; } return lo < n ? lo : -1; };
  for (const l of dated) { const t = snap(l.date); if (t < 0) continue; for (let i = t; i < n; i++) qty[l.sym][i] += l.qty; flow[t] += l.qty * l.price; }
  for (const s of adjSells) {
    if (s.date == null || !syms.includes(s.sym)) continue;
    const t = snap(s.date); if (t < 0) continue;
    const q = Math.min(s.qty, Math.max(0, qty[s.sym][t]));
    for (let i = t; i < n; i++) qty[s.sym][i] -= q; flow[t] -= q * s.price;
  }
  const value = idx.map((_, i) => sum(syms.map((s) => qty[s][i] * (px[s][i] ?? 0)))), net = [], r = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += flow[i]; net.push(run);
    const prev = i ? value[i - 1] : 0, denom = prev + Math.max(flow[i], 0);
    r.push(denom ? Math.max(-0.5, Math.min(0.5, (value[i] - prev - flow[i]) / denom)) : 0);
  }
  let benchV = null;
  if (bench && bench.d.length) {
    const b = new Array(n).fill(null); let j = 0, last = null;   // align: last close on or before each day, back-filled at the start
    for (let i = 0; i < n; i++) { while (j < bench.d.length && bench.d[j] <= idx[i]) { if (bench.c[j] != null) last = bench.c[j]; j++; } b[i] = last; }
    for (let i = n - 2; i >= 0; i--) if (b[i] == null) b[i] = b[i + 1];
    let units = 0; benchV = [];
    for (let i = 0; i < n; i++) { units += b[i] ? flow[i] / b[i] : 0; benchV.push(Math.max(0, units) * (b[i] || 0)); }
  }
  return { d: idx, value, flow, net, r, bench: benchV };
}
export function monthlyReturns(tl) {                       // {"2026-11": percent}
  const out = {};
  tl.d.forEach((d, i) => { const k = d.slice(0, 7); out[k] = (out[k] ?? 1) * (1 + tl.r[i]); });
  for (const k of Object.keys(out)) out[k] = (out[k] - 1) * 100;
  return out;
}

// ── daily-candle facts a swing trader checks ──
function ewm(a, alpha) { const out = []; let v = null; for (const x of a) { if (x == null || isNaN(x)) { out.push(v); continue; } v = v == null ? x : alpha * x + (1 - alpha) * v; out.push(v); } return out; }
export function tech(h) {                                  // h: {d, c, h, l, v}
  if (!h || !h.c) return null;
  const keep = h.c.map((x, i) => (x != null ? i : -1)).filter((i) => i >= 0);
  if (keep.length < 30) return null;
  const c = keep.map((i) => h.c[i]), hi = keep.map((i) => h.h[i] ?? h.c[i]), lo = keep.map((i) => h.l[i] ?? h.c[i]), d = keep.map((i) => h.d[i]), n = c.length;
  const tr = c.map((_, i) => (i ? Math.max(hi[i] - lo[i], Math.abs(hi[i] - c[i - 1]), Math.abs(lo[i] - c[i - 1])) : hi[i] - lo[i]));
  const diff = c.map((x, i) => (i ? x - c[i - 1] : null));
  const up = ewm(diff.map((x) => (x == null ? null : Math.max(x, 0))), 1 / 14).at(-1), dn = ewm(diff.map((x) => (x == null ? null : Math.max(-x, 0))), 1 / 14).at(-1);
  const out = { close: c[n - 1], atr: ewm(tr, 1 / 14).at(-1), rsi: dn === 0 ? 100 : 100 - 100 / (1 + up / dn), ema10: ewm(c, 2 / 11).at(-1), ema21: ewm(c, 2 / 22).at(-1),
                sma50: n >= 50 ? mean(c.slice(-50)) : null, sma200: n >= 200 ? mean(c.slice(-200)) : null, lo10: Math.min(...lo.slice(-10)), hi20: Math.max(...hi.slice(-20)),
                dates: d.slice(-260), highs: hi.slice(-260), relVol: null };
  if (h.v && n >= 21) { const v = keep.map((i) => h.v[i] || 0), avg = mean(v.slice(-21, -1)); out.relVol = avg ? v[n - 1] / avg : null; }
  if (n >= 21) { const lr = []; for (let i = n - 20; i < n; i++) if (c[i - 1] > 0 && c[i] > 0) lr.push(Math.log(c[i] / c[i - 1])); out.sd20 = lr.length >= 15 ? Math.sqrt(sum(lr.map((x) => (x - mean(lr)) ** 2)) / (lr.length - 1)) : null; }   // stage 48: daily volatility for the expected range
  if (h.v && n >= 20) { const v = keep.map((i) => h.v[i] || 0); out.adv20 = mean(v.slice(-20)); out.val20 = mean(v.slice(-20).map((x, k) => x * c[n - 20 + k])); }      // shares and rupees traded a day
  return out;
}
export function chandelier(t, since, mult = 3) {            // highest high since the buy, minus 3 x ATR
  if (!t || !t.atr) return null;
  const highs = t.highs.filter((_, i) => since == null || t.dates[i] >= since);
  return highs.length ? Math.max(...highs) - mult * t.atr : null;
}
export function positionSize(capital, riskPct, entry, stop) {
  const per = entry - stop;
  if (!(capital > 0) || !(riskPct > 0) || !(entry > 0) || !(per > 0)) return null;
  const byRisk = Math.floor((capital * riskPct / 100) / per), byCap = Math.floor(capital / entry), qty = Math.max(0, Math.min(byRisk, byCap));
  return { qty, capped: byCap < byRisk, per, value: qty * entry, loss: qty * per, r1: entry + per, r2: entry + 2 * per, r3: entry + 3 * per };
}

// ── shape of the portfolio ──
export function concentration(holds) {
  const w = holds.map((h) => h.weight).filter(Boolean).sort((a, b) => b - a);
  if (!w.length) return null;
  const hhi = sum(w.map((x) => (x / 100) ** 2));
  return { top1: w[0], top3: sum(w.slice(0, 3)), top5: sum(w.slice(0, 5)), hhi, effN: hhi ? 1 / hhi : null, n: w.length };
}
export function groupBy(holds, key) {
  const agg = {};
  for (const h of holds) { const k = h[key] || "Unclassified", a = (agg[k] = agg[k] || { name: k, n: 0, syms: [], invested: 0, investedV: 0, value: 0, day: 0, stage: null });
    a.n++; a.stage = a.stage || h.stage || null; a.syms.push(h.sym); a.invested += h.invested; if (h.value != null) { a.value += h.value; a.investedV += h.invested; } if (h.dayPnl != null) a.day += h.dayPnl; }
  const total = sum(Object.values(agg).map((a) => a.value));
  return Object.values(agg).map((a) => ({ ...a, pnl: a.value - a.investedV, pnlPct: a.investedV ? (a.value / a.investedV - 1) * 100 : null, weight: total ? (a.value / total) * 100 : 0 })).sort((a, b) => b.value - a.value);
}
// ── news tone and the basic risk numbers ──
export const newsTone = (arts) => (arts && arts.length ? sum(arts.map((a) => a.score || 0)) / arts.length : null);   // portfolio_page._news_tone
const variance = (a) => { const m = mean(a); return sum(a.map((x) => (x - m) ** 2)) / (a.length - 1); };
const cov = (a, b) => { const ma = mean(a), mb = mean(b); return sum(a.map((x, i) => (x - ma) * (b[i] - mb))) / (a.length - 1); };
function percentile(a, p) { const s = a.slice().sort((x, y) => x - y), k = ((s.length - 1) * p) / 100, f = Math.floor(k), c = Math.ceil(k); return s[f] + (s[c] - s[f]) * (k - f); }
export function riskMetrics(holds, closes, nifty) {
  const syms = holds.filter((h) => h.value && closes[h.sym]).map((h) => h.sym);
  if (!syms.length) return null;
  let dates = [...new Set(syms.flatMap((s) => closes[s].d))].sort();
  const px = {};
  for (const s of syms) { const m = new Map(closes[s].d.map((d, i) => [d, closes[s].c[i]])); let last = null; px[s] = dates.map((d) => { const v = m.get(d); if (v != null) last = v; return last; }); }
  const cut = Math.max(0, dates.length - 300); dates = dates.slice(cut);
  for (const s of syms) px[s] = px[s].slice(cut);
  let rd = dates.slice(1); const rets = {};
  for (const s of syms) rets[s] = rd.map((_, i) => (px[s][i] != null && px[s][i + 1] != null && px[s][i] !== 0 ? px[s][i + 1] / px[s][i] - 1 : null));
  const c2 = Math.max(0, rd.length - 252); rd = rd.slice(c2); for (const s of syms) rets[s] = rets[s].slice(c2);
  if (rd.length < 60) return null;
  const wRaw = Object.fromEntries(holds.filter((h) => syms.includes(h.sym)).map((h) => [h.sym, h.value])), wTot = sum(Object.values(wRaw));
  const port = [], pd = [];
  rd.forEach((d, i) => { let ws = 0, v = 0; for (const s of syms) { const r = rets[s][i]; if (r != null) { ws += wRaw[s] / wTot; v += r * (wRaw[s] / wTot); } } if (ws > 0) { port.push(v / ws); pd.push(d); } });
  if (port.length < 60) return null;
  const totalVal = sum(holds.filter((h) => h.value).map((h) => h.value));
  let cum = 1, peak = 0, mdd = 0; for (const r of port) { cum *= 1 + r; peak = Math.max(peak, cum); mdd = Math.min(mdd, cum / peak - 1); }
  const out = { nDays: port.length, vol: Math.sqrt(variance(port)) * Math.sqrt(252) * 100, mdd: mdd * 100, ret1y: (cum - 1) * 100, var95: -percentile(port, 5) * totalVal,
                beta: null, benchRet: null, avgCorr: null, topPair: null, betas: {}, corr: null };
  if (nifty && nifty.d.length > 1) {
    const nr = new Map(); for (let i = 1; i < nifty.d.length; i++) if (nifty.c[i] != null && nifty.c[i - 1]) nr.set(nifty.d[i], nifty.c[i] / nifty.c[i - 1] - 1);
    const join = (ds, vs) => { const a = [], b = []; ds.forEach((d, i) => { if (vs[i] != null && nr.has(d)) { a.push(vs[i]); b.push(nr.get(d)); } }); return [a, b]; };
    const [p, m] = join(pd, port); if (p.length >= 60 && variance(m) > 0) out.beta = cov(p, m) / variance(m);
    for (const s of syms) { const [a, b] = join(rd, rets[s]); if (a.length >= 60 && variance(b) > 0) out.betas[s] = cov(a, b) / variance(b); }
    const win = nifty.d.map((d, i) => [d, nifty.c[i]]).filter(([d, c]) => d >= pd[0] && d <= pd[pd.length - 1] && c != null);
    if (win.length > 10) out.benchRet = (win[win.length - 1][1] / win[0][1] - 1) * 100;
  }
  const top = holds.filter((h) => h.value && rets[h.sym]).sort((a, b) => b.value - a.value).slice(0, 12).map((h) => h.sym);
  if (top.length >= 2) {
    const pairs = [], mat = top.map((_, i) => top.map((_, j) => (i === j ? 1 : null)));
    for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
      const a = [], b = []; rd.forEach((_, k) => { const x = rets[top[i]][k], y = rets[top[j]][k]; if (x != null && y != null) { a.push(x); b.push(y); } });
      if (a.length >= 60 && variance(a) > 0 && variance(b) > 0) { const c = cov(a, b) / Math.sqrt(variance(a) * variance(b)); pairs.push([top[i], top[j], c]); mat[i][j] = mat[j][i] = c; }
    }
    out.corr = { syms: top, m: mat };
    if (pairs.length) { out.avgCorr = mean(pairs.map((x) => x[2])); out.topPair = pairs.reduce((m, x) => (x[2] > m[2] ? x : m)); }
  }
  return out;
}
export function taxSummary(realised, rates = TAX_DEFAULTS) { // Indian listed-equity capital gains by financial year (no surcharge, no carry-forward)
  const by = {};
  for (const r of realised) {
    const a = (by[r.fy] = by[r.fy] || { stGain: 0, stLoss: 0, ltGain: 0, ltLoss: 0, proceeds: 0, n: 0 });
    a.n++; a.proceeds += r.proceeds;
    const k = r.term === "ST" ? "st" : "lt";
    if (r.gain >= 0) a[k + "Gain"] += r.gain; else a[k + "Loss"] += -r.gain;
  }
  const out = {};
  for (const f of Object.keys(by).sort()) {
    const a = by[f], stSet = Math.min(a.stGain, a.stLoss), leftStl = a.stLoss - stSet, ltNet = a.ltGain - a.ltLoss - leftStl, stNet = Math.max(a.stGain - stSet, 0);
    const ltTaxable = ltNet > 0 ? Math.max(0, ltNet - rates.exempt) : 0;
    out[f] = { ...a, stNet, ltNet, ltTaxable, tax: ((stNet * rates.stcg + ltTaxable * rates.ltcg) / 100) * (1 + rates.cess / 100), exemptLeft: Math.max(0, rates.exempt - Math.max(ltNet, 0)), carryLoss: Math.max(0, -ltNet) };
  }
  return out;
}
export function journal(realised) {                        // each matched buy is one trade
  const tr = realised.filter((x) => x.cost);
  if (!tr.length) return null;
  const rets = tr.map((x) => (x.gain / x.cost) * 100), wins = tr.map((x, i) => [x, rets[i]]).filter(([x]) => x.gain > 0), loss = tr.map((x, i) => [x, rets[i]]).filter(([x]) => x.gain <= 0);
  const gw = sum(wins.map(([x]) => x.gain)), gl = -sum(loss.map(([x]) => x.gain)), aw = wins.length ? mean(wins.map(([, r]) => r)) : 0, al = loss.length ? mean(loss.map(([, r]) => r)) : 0;
  const days = (rows) => { const d = rows.map(([x]) => x.days).filter((v) => v != null); return rows.length ? sum(d) / Math.max(1, d.length) : null; };
  let streak = 0, worst = 0;
  for (const x of tr.slice().sort((a, b) => cmp(a.sellDate || "", b.sellDate || ""))) { streak = x.gain <= 0 ? streak + 1 : 0; worst = Math.max(worst, streak); }
  const months = {};
  for (const x of tr) if (x.sellDate) { const k = x.sellDate.slice(0, 7), m = (months[k] = months[k] || [0, 0, 0]); m[0]++; m[1] += x.gain > 0 ? 1 : 0; m[2] += x.gain; }
  const B = [[-Infinity, -10, "Below −10%"], [-10, -5, "−10 to −5%"], [-5, 0, "−5 to 0%"], [0, 5, "0 to +5%"], [5, 10, "+5 to +10%"], [10, 20, "+10 to +20%"], [20, Infinity, "Above +20%"]];
  const buckets = B.map(([lo, hi, l]) => ({ l, n: rets.filter((r) => r > lo && r <= hi).length, sum: sum(tr.filter((_, i) => rets[i] > lo && rets[i] <= hi).map((x) => x.gain)) }));
  return { buckets, n: tr.length, win: (wins.length / tr.length) * 100, avgWin: aw, avgLoss: al, payoff: al ? aw / Math.abs(al) : null, exp: mean(rets), pf: gl > 0 ? gw / gl : null,
           daysWin: days(wins), daysLoss: days(loss), best: Math.max(...rets), worst: Math.min(...rets), streak: worst, net: gw - gl, months };
}

// ── tax by term, stress ──
export function unrealisedByTerm(alots, quotes, today) {
  let st = 0, lt = 0; const soon = [];
  for (const l of alots) {
    if (l.open <= 1e-9) continue;
    const ltp = (quotes[l.sym] || {}).price; if (ltp == null) continue;
    const g = l.open * (ltp - l.price), on = l.date ? addMonths(l.date, 12) : null;
    if (on && today > on) lt += g; else { st += g; if (on && daysBetween(today, on) <= 60 && g > 0) soon.push({ on, lot: l, gain: g, days: daysBetween(today, on) }); }
  }
  return { st, lt, soon: soon.sort((a, b) => cmp(a.on, b.on)) };
}
export function stress(holds, betas, mkt, sector, shock) {  // linear estimate from each stock's beta to NIFTY 50
  const rows = [];
  for (const h of holds) { if (!h.value) continue; const b = betas[h.sym] ?? 1, move = b * mkt + (sector && h.sector === sector ? shock : 0); rows.push({ h, beta: b, move, impact: (h.value * move) / 100 }); }
  return { rows: rows.sort((a, b) => a.impact - b.impact), total: sum(rows.map((r) => r.impact)), noBeta: holds.filter((h) => h.value && betas[h.sym] == null).length };
}
export function worstMoves(nifty) {                        // worst NIFTY day (last 1,250 sessions) and worst calendar month (last 60)
  if (!nifty || nifty.d.length < 30) return null;
  const d = [], c = []; nifty.d.forEach((x, i) => { if (nifty.c[i] != null) { d.push(x); c.push(nifty.c[i]); } });
  let day = null;
  for (let i = Math.max(1, d.length - 1250); i < d.length; i++) { const r = c[i] / c[i - 1] - 1; if (!day || r < day.r) day = { r, when: d[i] }; }
  const ends = []; d.forEach((x, i) => { const k = x.slice(0, 7); if (ends.length && ends[ends.length - 1].k === k) ends[ends.length - 1].c = c[i]; else ends.push({ k, c: c[i] }); });
  let month = null;
  for (let i = Math.max(1, ends.length - 60); i < ends.length; i++) { const r = ends[i].c / ends[i - 1].c - 1; if (!month || r < month.r) month = { r, when: ends[i].k }; }
  return { day, month };
}
export function twrStats(tl, benchClose) {                  // time-weighted return of the portfolio and the price return of the index over the same days
  const n = tl.d.length, twr = (tl.r.reduce((a, r) => a * (1 + r), 1) - 1) * 100; let b = null, idx = null, bIdx = null;
  idx = []; let v = 100; for (const r of tl.r) { v *= 1 + r; idx.push(v); }
  if (benchClose && benchClose.d.length) {
    const al = []; let j = 0, last = null;
    for (let i = 0; i < n; i++) { while (j < benchClose.d.length && benchClose.d[j] <= tl.d[i]) { if (benchClose.c[j] != null) last = benchClose.c[j]; j++; } al.push(last); }
    for (let i = n - 2; i >= 0; i--) if (al[i] == null) al[i] = al[i + 1];
    if (al[0]) { b = (al[n - 1] / al[0] - 1) * 100; bIdx = al.map((x) => (x / al[0]) * 100); }
  }
  return { days: n, twr, ann: n > 250 ? (Math.pow(1 + twr / 100, 252 / n) - 1) * 100 : null, bench: b, idx, bIdx, benchMonthly: bIdx ? monthlyFromIndex(tl.d, bIdx) : null };
}
function monthlyFromIndex(d, idx) { const out = {}; d.forEach((x, i) => { const k = x.slice(0, 7), r = i ? idx[i] / idx[i - 1] : 1; out[k] = (out[k] ?? 1) * r; }); for (const k in out) out[k] = (out[k] - 1) * 100; return out; }
export function contributions(holds, realised, divs) {      // unrealised + realised + dividends, per stock
  const c = {};
  for (const h of holds) c[h.sym] = (c[h.sym] || 0) + (h.pnl || 0);
  for (const x of realised) c[x.sym] = (c[x.sym] || 0) + x.gain;
  for (const d of divs) c[d.sym] = (c[d.sym] || 0) + d.amount;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}

// ── stage 48: the desk's risk maths (Bloomberg PORT / bank risk style). Pure functions on daily closes ──
const at = (d, c, day) => { let lo = 0, hi = d.length; while (lo < hi) { const m = (lo + hi) >> 1; if (d[m] <= day) lo = m + 1; else hi = m; } for (let i = lo - 1; i >= 0; i--) if (c[i] != null) return [d[i], c[i]]; return null; };   // last close on or before a day
export function deskRisk(holds, hist, nifty, n = 252) {
  // hist[sym] = {d, c, v}. Returns per-stock risk share, VaR / expected shortfall, beta-adjusted exposure, groups that move together, liquidity and the factor profile.
  const H = holds.filter((h) => h.value > 0 && hist[h.sym] && hist[h.sym].d && hist[h.sym].d.length > 60);
  if (!H.length) return null;
  const syms = H.map((h) => h.sym), val = sum(H.map((h) => h.value)), w = H.map((h) => h.value / val);
  const days = [...new Set(syms.flatMap((s) => hist[s].d))].sort().slice(-(n + 1));
  const R = syms.map((s) => { const m = new Map(hist[s].d.map((d, i) => [d, hist[s].c[i]])); let last = null; const px = days.map((d) => { const v = m.get(d); if (v != null) last = v; return last; });
    return px.slice(1).map((x, i) => (x != null && px[i] != null && px[i] > 0 ? x / px[i] - 1 : null)); });
  const T = days.length - 1; if (T < 60) return null;
  const port = []; for (let t = 0; t < T; t++) { let ws = 0, v = 0; R.forEach((r, i) => { if (r[t] != null) { ws += w[i]; v += w[i] * r[t]; } }); port.push(ws > 0 ? v / ws : 0); }
  const k = syms.length, Z = R.map((r) => r.map((x) => (x == null ? 0 : x))), mu = Z.map(mean);
  const S2 = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => sum(Z[i].map((x, t) => (x - mu[i]) * (Z[j][t] - mu[j]))) / (T - 1)));
  const Sw = S2.map((row) => sum(row.map((x, j) => x * w[j]))), pv = sum(Sw.map((x, i) => x * w[i])), pvol = Math.sqrt(Math.max(pv, 0));
  const sorted = port.slice().sort((a, b) => a - b), tail = (p) => sorted.slice(0, Math.max(1, Math.floor(sorted.length * p)));
  const out = { days: T, val, vol: pvol * Math.sqrt(252) * 100, varP95: 1.645 * pvol * val, var95: -percentile(port, 5) * val, var99: -percentile(port, 1) * val, es95: -mean(tail(0.05)) * val, es99: -mean(tail(0.01)) * val, rows: [], groups: [], beta: null, betaExp: null };
  const nr = new Map(); if (nifty && nifty.d) for (let i = 1; i < nifty.d.length; i++) if (nifty.c[i] != null && nifty.c[i - 1]) nr.set(nifty.d[i], nifty.c[i] / nifty.c[i - 1] - 1);
  const rd = days.slice(1), beta = (r) => { const a = [], b = []; rd.forEach((d, t) => { if (r[t] != null && nr.has(d)) { a.push(r[t]); b.push(nr.get(d)); } }); return a.length >= 60 && variance(b) > 0 ? cov(a, b) / variance(b) : null; };
  const nifC = nifty && nifty.d ? nifty.c.filter((x) => x != null) : [];
  H.forEach((h, i) => { const r = R[i].filter((x) => x != null), hs = hist[h.sym], c = hs.c.filter((x) => x != null), nC = c.length, t = h.tech || {};
    const b = beta(R[i]), adv = t.adv20 || null, exitDays = adv ? h.qty / (0.2 * adv) : null, ofVol = adv ? (h.qty / adv) * 100 : null;
    out.rows.push({ sym: h.sym, sector: h.sector, value: h.value, weight: w[i] * 100, riskShare: pv > 0 ? ((w[i] * Sw[i]) / pv) * 100 : null, vol: r.length > 20 ? Math.sqrt(variance(r)) * Math.sqrt(252) * 100 : null,
      beta: b, mom: nC > 252 ? (c[nC - 22] / c[nC - 253] - 1) * 100 : null, val20: t.val20 || null, exitDays, ofVol }); });
  { // forecast active risk against NIFTY 50 at today's weights: the portfolio's return minus the index's, and each position's share of that gap's swings
    const act = [], use = []; rd.forEach((d, t) => { if (nr.has(d)) { act.push(port[t] - nr.get(d)); use.push(t); } });
    if (act.length >= 60 && variance(act) > 0) { const va = variance(act); out.te = Math.sqrt(va) * Math.sqrt(252) * 100;
      out.rows.forEach((row, i) => { const x = use.map((t) => (R[i][t] == null ? 0 : R[i][t]) - nr.get(rd[t])); row.activeShare = ((w[i] * cov(x, act)) / va) * 100; }); } }
  const bs = out.rows.filter((r) => r.beta != null); out.beta = bs.length ? sum(bs.map((r) => r.beta * r.value)) / sum(bs.map((r) => r.value)) : null;
  out.betaExp = bs.length ? sum(out.rows.map((r) => r.value * (r.beta ?? 1))) : null;
  out.divRatio = pvol > 0 ? sum(out.rows.map((r, i) => w[i] * (r.vol || 0) / 100 / Math.sqrt(252))) / pvol : null;     // above 1: the stocks offset each other
  // groups that move together: link every pair with a correlation of 0.6 or more over the window
  const par = syms.map((_, i) => i), find = (x) => (par[x] === x ? x : (par[x] = find(par[x])));
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) { const a = [], b = []; for (let t = 0; t < T; t++) if (R[i][t] != null && R[j][t] != null) { a.push(R[i][t]); b.push(R[j][t]); }
    if (a.length >= 60 && variance(a) > 0 && variance(b) > 0 && cov(a, b) / Math.sqrt(variance(a) * variance(b)) >= 0.6) par[find(i)] = find(j); }
  const g = {}; syms.forEach((s, i) => { (g[find(i)] = g[find(i)] || []).push(i); });
  out.groups = Object.values(g).filter((x) => x.length > 1).map((x) => ({ syms: x.map((i) => syms[i]), weight: sum(x.map((i) => w[i])) * 100 })).sort((a, b) => b.weight - a.weight);
  // the factor profile: value-weighted, against NIFTY 50 on the same measures
  const wavg = (key) => { const ok = out.rows.filter((r) => r[key] != null); return ok.length ? sum(ok.map((r) => r[key] * r.value)) / sum(ok.map((r) => r.value)) : null; };
  const nlr = []; for (let i = Math.max(1, nifC.length - 252); i < nifC.length; i++) nlr.push(nifC[i] / nifC[i - 1] - 1);
  out.factors = { mom: [wavg("mom"), nifC.length > 252 ? (nifC[nifC.length - 22] / nifC[nifC.length - 253] - 1) * 100 : null], vol: [wavg("vol"), nlr.length > 60 ? Math.sqrt(variance(nlr)) * Math.sqrt(252) * 100 : null],
                  beta: [out.beta, 1], size: [(() => { const ok = out.rows.filter((r) => r.val20); return ok.length ? Math.exp(sum(ok.map((r) => Math.log(r.val20) * r.value)) / sum(ok.map((r) => r.value))) : null; })(), null] };
  out.rows.sort((a, b) => (b.riskShare ?? -1) - (a.riskShare ?? -1));
  return out;
}
export const SCENARIOS = [["Covid crash", "2020-02-19", "2020-03-23"], ["War sell-off", "2022-01-17", "2022-03-07"], ["Election result day", "2024-06-03", "2024-06-04"],
  ["Autumn 2024 fall", "2024-09-26", "2025-03-04"], ["Tariff shock", "2025-04-02", "2025-04-07"]];
export function replay(holds, hist, nifty, betas) {         // each past crash on today's holdings: the stock's own move where it was listed then, otherwise its beta times NIFTY's move
  if (!nifty || !nifty.d || !nifty.d.length) return [];
  const out = [];
  for (const [name, a, b] of SCENARIOS) {
    const n0 = at(nifty.d, nifty.c, a), n1 = at(nifty.d, nifty.c, b); if (!n0 || !n1 || ts(a) - ts(n0[0]) > 7 * DAY) continue;
    const m = n1[1] / n0[1] - 1; let imp = 0, act = 0, est = 0, worst = null;
    for (const h of holds) { if (!h.value) continue; const x = hist[h.sym], p0 = x && x.d ? at(x.d, x.c, a) : null, p1 = x && x.d ? at(x.d, x.c, b) : null;
      const own = p0 && p1 && ts(a) - ts(p0[0]) <= 7 * DAY && p0[1] > 0, mv = own ? p1[1] / p0[1] - 1 : (betas[h.sym] ?? 1) * m, e = h.value * mv;
      imp += e; own ? act++ : est++; if (!worst || e < worst.e) worst = { sym: h.sym, e, mv }; }
    out.push({ name, from: a, to: b, nifty: m * 100, impact: imp, act, est, worst });
  }
  return out;
}
export function drawdown(tl) {                               // from the time-weighted index: the fall from the last peak, every day
  if (!tl) return null; let v = 1, pk = 1, mx = 0, mxAt = null; const dd = [];
  tl.r.forEach((r, i) => { v *= 1 + r; pk = Math.max(pk, v); const x = (v / pk - 1) * 100; dd.push(x); if (x < mx) { mx = x; mxAt = tl.d[i]; } });
  return { d: tl.d, dd, max: mx, maxAt: mxAt, now: dd[dd.length - 1] };
}
export function marketVsSelection(tl, nifty) {               // single-factor (CAPM) split of the time-weighted return: the part NIFTY's moves explain at your beta, and the rest
  if (!tl || !nifty || tl.d.length < 60) return null;
  const nr = new Map(); for (let i = 1; i < nifty.d.length; i++) if (nifty.c[i] != null && nifty.c[i - 1]) nr.set(nifty.d[i], nifty.c[i] / nifty.c[i - 1] - 1);
  const a = [], b = []; tl.d.forEach((d, i) => { if (nr.has(d)) { a.push(tl.r[i]); b.push(nr.get(d)); } });      // the first day counts too: a buy above that day's close is a real first-day loss
  if (a.length < 60 || !(variance(b) > 0)) return null;
  const beta = cov(a, b) / variance(b), alpha = mean(a) - beta * mean(b), r2 = cov(a, b) ** 2 / (variance(a) * variance(b));
  const tot = (a.reduce((x, r) => x * (1 + r), 1) - 1) * 100, mkt = (b.reduce((x, r) => x * (1 + beta * r), 1) - 1) * 100;
  return { n: a.length, beta, r2, total: tot, market: mkt, selection: tot - mkt, alphaAnn: (Math.pow(1 + alpha, 252) - 1) * 100, te: Math.sqrt(variance(a.map((x, i) => x - b[i]))) * Math.sqrt(252) * 100 };
}
export function expectedMove(ltp, t, days = 5) {             // one expected move over `days` sessions from the stock's 20-day volatility (about 68% of moves stay inside)
  if (!(ltp > 0) || !t || !(t.sd20 > 0)) return null;
  const m = ltp * t.sd20 * Math.sqrt(days); return { lo: ltp - m, hi: ltp + m, pct: (m / ltp) * 100 };
}

// ── stage 49: limits, the factor risk split, VaR back-test, risk of ruin ──
export const LIMIT_DEFAULTS = { daily: 2, dd: 10, risk: 6, stock: 20, sector: 35 };
export function limitsCheck(L, x) {                         // x: {base, day, ddNow, openRisk, topStock:[sym, %], topSector:[name, %]} -> one row per limit with the room left
  const row = (k, label, used, limit, what, unit = "%") => ({ k, label, used, limit, what, unit, on: limit > 0, room: limit > 0 ? limit - used : null, frac: limit > 0 ? Math.max(0, used) / limit : 0, breach: limit > 0 && used >= limit });
  const pctOf = (v) => (x.base > 0 ? (v / x.base) * 100 : 0);
  return [row("daily", "Daily loss", x.day < 0 ? pctOf(-x.day) : 0, L.daily, "today's loss against the account"), row("dd", "Fall from peak", x.ddNow != null && x.ddNow < 0 ? -x.ddNow : 0, L.dd, "time-weighted fall from your high"),
    row("risk", "Open risk to stops", pctOf(x.openRisk || 0), L.risk, "what you lose if every stop is hit"), row("stock", "Largest stock", x.topStock ? x.topStock[1] : 0, L.stock, x.topStock ? x.topStock[0] : "no holdings"),
    row("sector", "Largest sector", x.topSector ? x.topSector[1] : 0, L.sector, x.topSector ? x.topSector[0] : "no holdings")];
}
function solve(Amat, b) {                                    // Gaussian elimination with pivoting; null when the system is singular
  const n = b.length, M2 = Amat.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M2[r][c]) > Math.abs(M2[p][c])) p = r; if (Math.abs(M2[p][c]) < 1e-14) return null; [M2[c], M2[p]] = [M2[p], M2[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M2[r][c] / M2[c][c]; if (f) for (let k = c; k <= n; k++) M2[r][k] -= f * M2[c][k]; } }
  return M2.map((r, i) => r[n] / r[i]);
}
export const STYLE = [["MKT", "Market"], ["MOM", "Momentum"], ["SIZE", "Small size"], ["VOL", "High volatility"]];
export function factorSplit(holds, hist, F, n = 252) {
  // F: the nightly factor file {d, f:{MKT,MOM,SIZE,VOL}, sec:{name: []}}. Each holding's daily returns are regressed on the four style factors and its own sector's factor;
  // the portfolio's risk then splits into the part the factors explain and the stock-specific rest (residuals taken as independent between stocks).
  if (!F || !F.d || !F.f || !F.f.MKT) return null;
  const H = holds.filter((h) => h.value > 0 && hist[h.sym] && hist[h.sym].d); if (!H.length) return null;
  const fd = F.d.slice(-n), off = F.d.length - fd.length, val = sum(H.map((h) => h.value)), secs = [...new Set(H.map((h) => h.sector).filter((x) => F.sec && F.sec[x]))], names = [...STYLE.map((x) => x[0]), ...secs.map((x) => "SEC:" + x)];
  const series = (k) => (k.startsWith("SEC:") ? F.sec[k.slice(4)] : F.f[k]).slice(off), X = Object.fromEntries(names.map((k) => [k, series(k)])), K = names.length, B = new Array(K).fill(0), rows = []; let spec = 0, covered = 0;
  for (const h of H) { const hs = hist[h.sym], m = new Map(); for (let i = 1; i < hs.d.length; i++) if (hs.c[i] != null && hs.c[i - 1] > 0) m.set(hs.d[i], hs.c[i] / hs.c[i - 1] - 1);
    const use = [...STYLE.map((x) => x[0]), ...(F.sec && F.sec[h.sector] ? ["SEC:" + h.sector] : [])], y = [], Z = [];
    fd.forEach((d, t) => { if (!m.has(d)) return; const z = use.map((k) => X[k][t]); if (z.some((v) => v == null)) return; y.push(m.get(d)); Z.push([1, ...z]); });
    if (y.length < 120) { rows.push({ sym: h.sym, w: (h.value / val) * 100, ok: false }); continue; }
    const p = use.length + 1, XtX = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => sum(Z.map((z) => z[a] * z[b])))), Xty = Array.from({ length: p }, (_, a) => sum(Z.map((z, i) => z[a] * y[i]))), beta = solve(XtX, Xty);
    if (!beta) { rows.push({ sym: h.sym, w: (h.value / val) * 100, ok: false }); continue; }
    const res = y.map((v, i) => v - sum(Z[i].map((z, a) => z * beta[a]))), s2 = sum(res.map((e) => e * e)) / (y.length - p), vy = variance(y), w = h.value / val, ex = {};
    use.forEach((k, a) => { ex[k] = beta[a + 1]; B[names.indexOf(k)] += w * beta[a + 1]; });
    spec += w * w * s2; covered += w; rows.push({ sym: h.sym, sector: h.sector, w: w * 100, ok: true, ex, r2: vy > 0 ? Math.max(0, 1 - (s2 * (y.length - p)) / (vy * (y.length - 1))) : null, specVol: Math.sqrt(s2 * 252) * 100, alphaAnn: beta[0] * 252 * 100 }); }
  if (covered <= 0) return null;
  const ok = fd.map((_, t) => names.every((k) => X[k][t] != null)), cols = names.map((k) => X[k].filter((_, t) => ok[t])), SF = cols.map((a) => cols.map((b) => cov(a, b)));
  const SB = SF.map((r) => sum(r.map((x, j) => x * B[j]))), fvar = sum(SB.map((x, i) => x * B[i])), tot = fvar + spec;
  const fac = names.map((k, i) => ({ k, name: k.startsWith("SEC:") ? k.slice(4) : STYLE.find((x) => x[0] === k)[1], sector: k.startsWith("SEC:"), exp: B[i], vol: Math.sqrt(SF[i][i] * 252) * 100, share: tot > 0 ? ((B[i] * SB[i]) / tot) * 100 : 0 }));
  return { asof: F.asof, days: cols[0].length, covered: covered * 100, vol: Math.sqrt(tot * 252) * 100, factorShare: tot > 0 ? (fvar / tot) * 100 : null, specShare: tot > 0 ? (spec / tot) * 100 : null,
    styleShare: sum(fac.filter((f) => !f.sector).map((f) => f.share)), sectorShare: sum(fac.filter((f) => f.sector).map((f) => f.share)), fac, rows: rows.sort((a, b) => b.w - a.w) };
}
export function varBacktest(holds, hist, win = 250, test = 250) {     // was the 95% VaR honest? For each of the last `test` days: the VaR the previous `win` days gave, and whether that day's loss was worse
  const H = holds.filter((h) => h.value > 0 && hist[h.sym] && hist[h.sym].d && hist[h.sym].d.length > 60); if (!H.length) return null;
  const val = sum(H.map((h) => h.value)), days = [...new Set(H.flatMap((h) => hist[h.sym].d))].sort().slice(-(win + test + 1)); if (days.length < win + 60) return null;
  const port = new Array(days.length - 1).fill(0), wsum = new Array(days.length - 1).fill(0);
  for (const h of H) { const m = new Map(hist[h.sym].d.map((d, i) => [d, hist[h.sym].c[i]])); let last = null; const px = days.map((d) => { const v = m.get(d); if (v != null) last = v; return last; }), w = h.value / val;
    for (let t = 1; t < days.length; t++) if (px[t] != null && px[t - 1] > 0) { port[t - 1] += w * (px[t] / px[t - 1] - 1); wsum[t - 1] += w; } }
  const r = port.map((v, i) => (wsum[i] > 0 ? v / wsum[i] : 0)); let n = 0, br = 0, worst = 0;
  for (let t = win; t < r.length; t++) { const v = -percentile(r.slice(t - win, t), 5); n++; if (r[t] < -v) { br++; worst = Math.min(worst, r[t] + v); } }
  return n >= 60 ? { n, breaches: br, expected: 0.05 * n, rate: (br / n) * 100, worstOver: -worst * val } : null;
}
export function riskOfRuin(realised, account, ddLimit, nTrades = 100, sims = 2000) {
  // Re-draws your own closed trades (with replacement) for the next nTrades, each at your usual position size, and counts how often the account falls ddLimit% from its high.
  const tr = realised.filter((x) => x.cost > 0); if (tr.length < 10 || !(account > 0) || !(ddLimit > 0)) return null;
  const rets = tr.map((x) => x.gain / x.cost), costs = tr.map((x) => x.cost).sort((a, b) => a - b), f = Math.min(1, costs[costs.length >> 1] / account);
  let seed = 20261202; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let ruin = 0; const ends = [], dds = [];
  for (let s2 = 0; s2 < sims; s2++) { let eq = 1, pk = 1, dd = 0, hit = false; for (let i = 0; i < nTrades; i++) { eq += f * rets[Math.floor(rnd() * rets.length)]; pk = Math.max(pk, eq); dd = Math.min(dd, eq / pk - 1); if (dd <= -ddLimit / 100) hit = true; }
    if (hit) ruin++; ends.push(eq - 1); dds.push(dd); }
  ends.sort((a, b) => a - b); dds.sort((a, b) => a - b); const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  return { n: tr.length, f: f * 100, nTrades, sims, ruin: (ruin / sims) * 100, median: q(ends, 0.5) * 100, p5: q(ends, 0.05) * 100, p95: q(ends, 0.95) * 100, ddMedian: q(dds, 0.5) * 100, ddBad: q(dds, 0.05) * 100, exp: mean(rets) * 100 };
}
export function intraday(holds, candles, prev) {            // candles[sym] = {t, c} five-minute bars; prev[sym] = yesterday's close -> the portfolio's rupee P&L through the latest session
  const syms = holds.filter((h) => h.qty > 0 && candles[h.sym] && candles[h.sym].t && candles[h.sym].t.length && prev[h.sym] > 0).map((h) => h.sym); if (!syms.length) return null;
  const day = syms.map((s) => candles[s].t[candles[s].t.length - 1].slice(0, 10)).sort().pop(), times = [...new Set(syms.flatMap((s) => candles[s].t.filter((t) => t.slice(0, 10) === day)))].sort();
  if (times.length < 2) return null;
  const pnl = new Array(times.length).fill(0), by = {};
  for (const s of syms) { const q = holds.find((h) => h.sym === s).qty, m = new Map(candles[s].t.map((t, i) => [t, candles[s].c[i]])); let last = null; by[s] = times.map((t, i) => { const v = m.get(t); if (v != null) last = v; const x = last == null ? 0 : q * (last - prev[s]); pnl[i] += x; return x; }); }
  let lo = 0, hi = 0, loAt = 0, hiAt = 0; pnl.forEach((v, i) => { if (v < lo) { lo = v; loAt = i; } if (v > hi) { hi = v; hiAt = i; } });
  return { day, t: times.map((t) => t.slice(11, 16)), pnl, by, n: syms.length, lo, hi, loAt: times[loAt].slice(11, 16), hiAt: times[hiAt].slice(11, 16), last: pnl[pnl.length - 1] };
}

