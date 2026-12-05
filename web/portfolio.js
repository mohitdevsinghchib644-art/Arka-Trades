// Arka Trades · the Portfolio page, stage 49 (limits, pre-trade check, factor risk, live intraday; on stage 48's six tabs): a desk view in six tabs (Overview, Positions, Risk, Performance, Tax & income, Ledger).
// The desk's real positions: only the admin sees this page (the worker refuses everyone else). Every number comes from pf.js.
import { S, api, paint, esc, num, sgn, pc, cls, rs, nice, todayStr, field, toast } from "./app.js";
import * as M from "./pf.js";
import * as MD from "./model.js";
import { lineChart, resetCharts } from "./charts.js";
import { stockNews } from "./news.js";
import { loadFlow } from "./flow.js";
import * as SV from "./surv.js";                            // stage 70: NSE surveillance on your holdings

export const VIEWS = ["Overview", "Positions", "Risk", "Performance", "Tax & income", "Ledger"];
const OLDVIEW = { Dashboard: "Overview", "Swing desk": "Positions", Holdings: "Positions", Analysis: "Risk", Rebalance: "Risk", Income: "Tax & income", Tax: "Tax & income", Transactions: "Ledger", News: "Overview" };
const NDAYS = { "24 hours": 1, "3 days": 3, "7 days": 7 };
const QUAD_C = { Leading: "#36C68B", Weakening: "#EFC94C", Lagging: "#F0626B", Improving: "#6CB8F5" };
const BENCH = { "NIFTY 50": "^NSEI", "NIFTY 500": "^CRSLDX", "Midcap 100": "NIFTY_MIDCAP_100.NS" };
const PAL = ["#F5A524", "#6CB8F5", "#A98FF3", "#36C68B", "#FF6482", "#5E8CFF", "#EFC94C", "#64D2FF", "#AC8E68", "#FF8A5B", "#7BD88F", "#C7A6FF"];
const GREY = "#56617A", UP = "var(--up)", DN = "var(--dn)", AMB = "var(--amber)", CY = "#6CB8F5", PU = "#A98FF3";
const KEEP_RANK = 80;                                       // the swing model sells a long once its rank falls outside the top 80 (arka_model.KEEP_RANK)
export const pfDefaults = () => ({ lots: [], sells: [], plan: {}, can_sell: true, can_plan: true, can_book: true, loaded: false, err: "", view: "Overview", book: M.ALL, bench: "NIFTY 50", sort: "value", secF: "", find: "",
  news: {}, nver: 0, nDays: "3 days", nKey: "", nAt: 0, nState: "idle", snaps: [], settings: {}, can_snap: true, can_set: true, snapDone: {}, events: null, evState: "idle",
  factors: null, fState: "idle", intra: null, iState: "idle", iAt: 0, candles: {}, wi: { sym: "", qty: "", price: "", stop: "" }, wiRes: null, wiState: "idle", wiErr: "", limOpen: false, xver: 0,
  hist: {}, benchData: {}, sectors: null, histState: "idle", ver: 0, hver: 0, ps: { cap: "", risk: "1", entry: "", stop: "" }, st: { mkt: "-10", sec: "", shock: "-15" } });

// ── formatting ──
const sh = (v, signed) => {                               // short rupees: ₹1.25 L, ₹2.10 Cr
  if (v == null || isNaN(v)) return "—";
  const a = Math.abs(v), t = a >= 1e7 ? num(a / 1e7, 2) + " Cr" : a >= 1e5 ? num(a / 1e5, 2) + " L" : num(a, 0);
  return (v < 0 ? "−" : signed && v > 0 ? "+" : "") + "₹" + t;
};
const shs = (v) => sh(v, true);
const q4 = (v) => (v == null ? "—" : num(v, Math.abs(v % 1) > 1e-9 ? 2 : 0));
const tone = (v) => (v == null || isNaN(v) || v === 0 ? "" : v > 0 ? "up" : "dn");
const sym = (s) => `<button class="lnk" data-sym="${esc(s)}">${esc(s)}</button>`;
const sub = (t) => `<small>${t}</small>`;
const kpi = (l, v, s = "", c = "") => `<div><span>${l}</span><b class="${c}">${v}</b><small>${s}</small></div>`;
const kpis = (cards, n = 4) => `<div class="card kp kp${n}">${cards.join("")}</div>`;
const note = (t) => `<div class="card"><div class="note">${t}</div></div>`;
const sec = (t, s = "") => `<h2>${t}${s ? ` <span>${s}</span>` : ""}</h2>`;
function tbl(head, rows, right = [], cls2 = "") {
  if (!rows.length) return "";
  const r = new Set(right);
  return `<div class="card tw ${cls2}"><table class="tb"><thead><tr>${head.map((h, i) => `<th${r.has(i) ? ' class="r"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((c, i) => `<td${r.has(i) ? ' class="r"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const col = (v) => `<span class="${cls(v)}">`;

const pct = (v, d = 1) => (v == null || isNaN(v) ? "—" : num(v, d) + "%");
const pc0 = (v) => (v == null || isNaN(v) ? "—" : Math.abs(v) < 0.5 ? "0%" : pc(v, 0));
const volShare = (v) => (v == null ? "—" : v < 0.01 ? "under 0.01%" : num(v, v < 1 ? 2 : 1) + "%");

// ── charts ──
function donut(items, centre) {                           // items: [{n, w, c}]
  const C = 2 * Math.PI * 40; let acc = 0;
  const arcs = items.map((x) => { const len = (C * x.w) / 100, a = `<circle cx="50" cy="50" r="40" fill="none" stroke="${x.c}" stroke-width="13" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`; acc += len; return a; }).join("");
  return `<div class="donut"><div class="dn-c"><svg viewBox="0 0 100 100" style="transform:rotate(-90deg)">${arcs}</svg><b>${centre}</b></div><div class="lg">${
    items.slice(0, 8).map((x) => `<div><i style="background:${x.c}"></i><span>${esc(x.n)}</span><b>${num(x.w, 1)}%</b></div>`).join("")}${items.length > 8 ? `<div><i></i><span>${items.length - 8} more</span><b></b></div>` : ""}</div></div>`;
}
function hbars(items, fmt = (v) => num(v, 1) + "%") {       // items: [{l, v, c}]; negative values grow to the left of a centre line
  if (!items.length) return '<div class="note">Nothing to show yet.</div>';
  const mx = Math.max(1e-9, ...items.map((x) => Math.abs(x.v))), neg = items.some((x) => x.v < 0);
  return `<div class="hb">${items.map((x) => { const w = (Math.abs(x.v) / mx) * (neg ? 50 : 100);
    return `<div><span>${x.l}</span><span class="t"><i style="${neg ? (x.v >= 0 ? "left:50%" : "right:50%") : "left:0"};width:${w.toFixed(1)}%;background:${x.c || AMB}"></i></span><b class="${neg ? tone(x.v) : ""}">${fmt(x.v)}</b></div>`; }).join("")}</div>`;
}
function monthHeat(m) {                                     // {"2026-11": pct}
  const years = [...new Set(Object.keys(m).map((k) => k.slice(0, 4)))].sort().reverse(), MN = "JFMAMJJASOND".split("");
  const cell = (v) => (v == null ? "<td></td>" : `<td style="background:rgba(${v >= 0 ? "47,208,103" : "255,82,71"},${Math.min(0.55, 0.08 + Math.abs(v) / 22).toFixed(2)})">${sgn(v, 1)}</td>`);
  return `<div class="card tw"><table class="tb heat"><thead><tr><th></th>${MN.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${
    years.map((y) => `<tr><th>${y}</th>${MN.map((_, i) => cell(m[y + "-" + String(i + 1).padStart(2, "0")])).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function corrTable(c) {
  const bg = (v) => (v == null ? "" : `background:rgba(${v >= 0 ? "255,159,10" : "90,200,250"},${Math.min(0.6, Math.abs(v) * 0.6).toFixed(2)})`);
  return `<div class="card tw"><table class="tb heat"><thead><tr><th></th>${c.syms.map((s) => `<th>${esc(s.slice(0, 6))}</th>`).join("")}</tr></thead><tbody>${
    c.syms.map((s, i) => `<tr><th>${esc(s)}</th>${c.m[i].map((v) => `<td style="${bg(v)}">${v == null ? "" : (Math.abs(v) < 0.005 ? 0 : v).toFixed(2)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

// ── data ──
export const books = () => [...new Set([M.MAIN, ...S.pf.lots.map((l) => l.book || M.MAIN), ...S.pf.sells.map((x) => x.book || M.MAIN), ...(S.pf.extraBooks || [])])];
export async function loadHistory(force) {                // 10 years of daily candles per stock (the 2020 crash replay needs them), with splits and dividends; and the index
  const P = S.pf, syms = [...new Set([...P.lots, ...P.sells].map((x) => x.sym))], todo = syms.filter((s) => force || !P.hist[s] || !P.hist[s].ok), jobs = [];
  if (!P.sectors) jobs.push(fetch("/sectors.json").then((r) => (r.ok ? r.json() : {})).then((j) => { P.sectors = j; }).catch(() => { P.sectors = {}; }));
  for (let i = 0; i < todo.length; i += 6)
    jobs.push(api("/api/history?range=10y&s=" + encodeURIComponent(todo.slice(i, i + 6).join(","))).then((d) => { for (const h of d.history) P.hist[h.sym] = h.ok ? { ...h, tech: M.tech(h) } : { ok: false }; })
      .catch(() => { todo.slice(i, i + 6).forEach((s) => { if (!P.hist[s]) P.hist[s] = { ok: false }; }); }));
  const bs = [...new Set(["^NSEI", BENCH[P.bench]])].filter((s) => force || !P.benchData[s]);
  if (bs.length && syms.length) jobs.push(api("/api/history?range=10y&s=" + encodeURIComponent(bs.join(","))).then((d) => { for (const h of d.history) if (h.ok) P.benchData[h.sym] = { d: h.d, c: h.c }; }).catch(() => {}));
  if (force) loadExtras(true);
  if (!jobs.length) return;
  P.histState = "loading"; paint();
  await Promise.all(jobs);
  P.histState = "ready"; P.hver++; paint();
}
const openSyms = () => [...new Set(S.pf.lots.map((l) => l.sym))].filter((s) => calc().E.alots.some((l) => l.sym === s && l.open > 1e-9));
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } })); }
export async function loadPfNews(force) {                    // portfolio_page.holding_news: each holding's headlines over the chosen window, kept 10 minutes
  const P = S.pf, syms = openSyms(), days = NDAYS[P.nDays] || 1, key = syms.join(",") + "|" + days;
  if (P._nRun || !syms.length || (!force && P.nKey === key && Date.now() - P.nAt < 600000)) return;
  P._nRun = true; P.nState = "loading"; if (P.nKey.split("|")[1] !== String(days)) P.news = {};
  const names = (S.nw && S.nw.names) || {}, out = {};
  await pool(syms, 4, async (s) => { const l = P.lots.find((x) => x.sym === s && x.name), nm = (l && l.name) || ((S.q[s] || {}).name) || names[s] || null;
    try { out[s] = await stockNews(s, days, nm); } catch { out[s] = []; } });
  P.news = out; P.nKey = key; P.nAt = Date.now(); P.nver++; P._nRun = false; P.nState = "ready"; paint();
}
export function loadExtras(force) { loadPfNews(force); if (!S.mf.d) loadFlow("main"); if (!S.md.d) MD.load(); loadFactors(force); loadIntraday(force); }
async function loadFactors(force) {                           // the nightly factor returns the model job writes (arka_data/model/factors.json)
  const P = S.pf; if (P.fState === "loading" || (P.factors && !force)) return; P.fState = "loading";
  try { const d = await api("/api/desk?f=mfactors"); P.factors = d && d.d && d.f ? d : null; P.fState = P.factors ? "ready" : "missing"; } catch { P.fState = "missing"; }
  P.xver++; paint();
}
const mktOpen = () => { const n = new Date(Date.now() + 19800000), m = n.getUTCHours() * 60 + n.getUTCMinutes(), d = n.getUTCDay(); return d >= 1 && d <= 5 && m >= 555 && m <= 930; };
export async function loadIntraday(force) {                   // five-minute candles from Angel One for every holding: the portfolio's P&L through the latest session
  const P = S.pf, syms = openSyms(), age = Date.now() - P.iAt;
  if (P.iState === "loading" || !syms.length || (!force && P.iAt && age < (mktOpen() ? 300000 : 3600000))) return;
  P.iState = "loading"; let got = 0;
  await pool(syms, 2, async (s) => { try { const d = await api("/api/angel?op=candles&i=FIVE_MINUTE&days=4&s=" + encodeURIComponent(s)); if (d && d.t && d.t.length) { P.candles[s] = { t: d.t, c: d.c }; got++; } } catch { /* a stock Angel has no token for is left out */ } });
  P.iAt = Date.now(); P.iState = got ? "ready" : "none"; P.xver++; paint();
}
const normSec = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
function stageMap() {                                        // {sector: quadrant} from Money flow's nightly file (portfolio_page._rotation_map)
  const d = S.mf && S.mf.d; if (!d || !d.sectors) return {};
  return Object.fromEntries(d.sectors.filter((r) => r.quadrant).map((r) => [normSec(r.sector), r.quadrant]));
}
export const bookKey = () => (S.pf.book === M.ALL ? "ALL" : S.pf.book);
function snapshot(A) {                                       // portfolio_page._snapshot: one row a day per book, saved when the page is open
  const P = S.pf, key = bookKey(), flag = A.today + "|" + key, T = A.T;
  if (!P.can_snap || P.snapDone[flag] || A.waiting || !A.histReady || !(T.val > 0)) return;
  P.snapDone[flag] = true;
  const row = { d: A.today, book: key, inv: T.inv, val: T.val, real: A.realisedTotal, div: A.divTotal };
  api("/api/portfolio/snapshot", { method: "POST", body: JSON.stringify({ book: key, inv: row.inv, val: row.val, real: row.real, div: row.div }) })
    .then((r) => { if (r && r.missing) P.can_snap = false; }).catch(() => {});
  P.snaps = P.snaps.filter((x) => !(x.d === row.d && x.book === key)).concat([row]);
}
let memo = { key: "", A: null };
const accountSize = () => { const a = (S.pf.settings || {}).account; return a && a.size > 0 ? +a.size : null; };
function modelMap() {                                         // the swing model's nightly view of every F&O stock: rank of 218, win chance, next results
  const d = S.md && S.md.d, U = (d && d.universe) || []; return { n: U.length, asof: d ? d.asof : null, by: Object.fromEntries(U.map((u) => [u.sym, u])) };
}
export function calc() {                                    // everything the page shows, recomputed only when the inputs change
  const P = S.pf, mm = modelMap(), key = [P.ver, P.hver, S.qv, P.book, P.bench, P.nver, S.mf && S.mf.d ? 1 : 0, mm.asof, SV.asof(), JSON.stringify(P.settings || null), P.xver].join("|");
  if (memo.key === key && memo.A) return memo.A;
  const today = todayStr(), splits = {}, divs = {}, closes = {}, techs = {}, hist = {};
  for (const [s, h] of Object.entries(P.hist)) if (h.ok) { splits[s] = h.splits; divs[s] = h.divs; closes[s] = { d: h.d, c: h.c }; techs[s] = h.tech; hist[s] = { d: h.d, c: h.c, v: h.v }; }
  const E = M.engine(P.lots, P.sells, splits), inb = (x) => P.book === M.ALL || x.book === P.book;
  const alots = E.alots.filter(inb), realised = E.realised.filter(inb), adjSells = E.adjSells.filter(inb), quotes = {};
  for (const l of alots) { const q = S.q[l.sym]; if (q && q.ok) quotes[l.sym] = { price: q.price, prev: q.prev, name: q.name }; }
  const holds = M.aggregate(alots, quotes, P.plan, P.sectors || {}, techs, P.book), rmap = stageMap();
  for (const h of holds) { const arts = P.news[h.sym] || [], u = mm.by[h.sym] || null;
    Object.assign(h, { arts, newsN: arts.length, tone: M.newsTone(arts), stage: rmap[normSec(h.sector)] || null, model: u, em: M.expectedMove(h.ltp, h.tech),
      resDays: u && u.res ? M.daysBetween(today, u.res.slice(0, 10)) : null, held: h.firstDate ? M.daysBetween(h.firstDate, today) : null }); }
  const T = M.totals(holds, alots), sectors = M.groupBy(holds, "sector"), conc = M.concentration(holds), rates = { ...M.TAX_DEFAULTS, ...((P.settings || {}).tax || {}) };
  const nifty = P.benchData["^NSEI"] || null, bench = P.benchData[BENCH[P.bench]] || nifty, benchName = P.benchData[BENCH[P.bench]] ? P.bench : "NIFTY 50";
  const risk = M.riskMetrics(holds, closes, nifty), dv = M.dividends(alots, divs, today), tax = M.taxSummary(realised, rates), x = M.portfolioXirr(alots, adjSells, holds, today);
  let tl = null; try { tl = M.timeline(alots, adjSells, closes, bench); } catch { tl = null; }
  let desk = null; try { desk = M.deskRisk(holds, hist, nifty); } catch { desk = null; }
  const betas = { ...((risk || {}).betas || {}) }; if (desk) for (const r of desk.rows) if (r.beta != null) betas[r.sym] = r.beta;
  const rshare = {}; if (desk) for (const r of desk.rows) rshare[r.sym] = r;
  for (const h of holds) h.rk = rshare[h.sym] || null;
  const scol = {}; sectors.forEach((s, i) => { scol[s.name] = s.name === "Unclassified" ? GREY : PAL[i % PAL.length]; });
  const A = { today, E, alots, realised, adjSells, holds, T, sectors, scol, conc, risk, desk, betas, divs: dv, divTotal: dv.reduce((a, d) => a + d.amount, 0), tax, xirr: x.xirr, xirrDays: x.days, tl, bench, benchName, nifty, quotes,
    realisedTotal: realised.reduce((a, r) => a + r.gain, 0), realisedN: new Set(realised.map((r) => r.sellId)).size, journal: M.journal(realised), model: mm,
    waiting: holds.some((h) => !S.q[h.sym]), histReady: P.histState === "ready", rates, account: accountSize() };
  A.cur = tax[M.fy(today)] || null; A.headroom = A.cur ? A.cur.exemptLeft : rates.exempt;
  A.twr = tl ? M.twrStats(tl, bench) : null; A.dd = M.drawdown(tl); A.mvs = M.marketVsSelection(tl, nifty);
  A.replay = A.histReady ? M.replay(holds, hist, P.benchData["^NSEI"] || null, betas) : []; A.hist = hist;
  A.limits = { ...M.LIMIT_DEFAULTS, ...((P.settings || {}).limits || {}) }; A.base = A.account || T.val || 0;
  const topS = holds.filter((h) => h.weight != null).sort((a, b) => b.weight - a.weight)[0], topSec = sectors.filter((x) => x.weight > 0).sort((a, b) => b.weight - a.weight)[0];
  A.openRisk = holds.filter((h) => h.sl != null).reduce((a, h) => a + (h.risk || 0), 0);
  A.lim = M.limitsCheck(A.limits, { base: A.base, day: T.day, ddNow: A.dd ? A.dd.now : null, openRisk: A.openRisk, topStock: topS ? [topS.sym, topS.weight] : null, topSector: topSec ? [topSec.name, topSec.weight] : null });
  try { A.fx = A.histReady ? M.factorSplit(holds, hist, P.factors) : null; } catch { A.fx = null; }
  try { A.vbt = A.histReady ? M.varBacktest(holds, hist) : null; } catch { A.vbt = null; }
  A.ruin = M.riskOfRuin(realised, A.account, A.limits.dd);
  const prev = {}; for (const h of holds) { const q = S.q[h.sym]; if (q && q.prev > 0) prev[h.sym] = q.prev; }
  try { A.intra = M.intraday(holds, P.candles, prev); } catch { A.intra = null; }
  A.actions = actions(A);
  memo = { key, A };
  return A;
}
export function sellProblem(x) {                            // "" when the sell fits what is held in that book on that date (split-aware)
  const P = S.pf, splits = {}; for (const [s, h] of Object.entries(P.hist)) if (h.ok) splits[s] = h.splits;
  const before = M.engine(P.lots, P.sells, splits).problems.length, after = M.engine(P.lots, [...P.sells, { id: "new", ...x }], splits).problems;
  return after.length > before ? after[after.length - 1].replace(/ Check the sell.*$/, "") : "";
}


// ── what needs you today: every check a desk runs on open positions, most urgent first ──
function actions(A) {
  const SHORT = [[/^Stop hit/, "Stop hit"], [/^No stop/, "No stop"], [/^Stop within/, "Near stop"], [/^Results today/, "Results today"], [/^Results in/, "Results soon"], [/swing model/, "Model would sell"],
    [/50-day/, "Below 50-day"], [/21-day/, "Below 21 EMA"], [/^Target/, "At target"], [/^Stalled/, "Stalled"], [/^Large/, "Over limit"], [/^Slow/, "Slow to exit"], [/^Limit broken/, "Limit broken"], [/^NSE surveillance/, "Surveillance"]];
  const out = [], add = (lv, sym, t, d) => out.push({ lv, sym, t, d, s: (SHORT.find(([re]) => re.test(t)) || [0, t])[1] }), tot = A.T.val || 0;
  for (const h of A.holds) {
    const t = h.tech || {}, ltp = h.ltp; if (ltp == null) continue;
    if (h.slHit) add(0, h.sym, "Stop hit", `Last ${num(ltp)} is at or below your stop ${num(h.sl)}.`);
    else if (h.sl == null) add(2, h.sym, "No stop set", "Every swing position needs one. Tap the stock to save a stop.");
    else if (t.atr && ltp - h.sl < t.atr) add(1, h.sym, "Stop within one day's range", `${num(ltp - h.sl)} away; the stock moves ${num(t.atr)} on a normal day.`);
    if (h.resDays != null && h.resDays >= 0 && h.resDays <= 5) add(h.resDays <= 1 ? 0 : 1, h.sym, h.resDays === 0 ? "Results today" : `Results in ${h.resDays} day${h.resDays > 1 ? "s" : ""}`, `${nice(h.model.res.slice(0, 10))}. The price can gap past your stop; decide before then.`);
    if (h.model && h.model.rl > KEEP_RANK) add(1, h.sym, "The swing model has dropped it", `Ranked ${h.model.rl} of ${A.model.n} tonight. The model sells a long once it falls outside the top ${KEEP_RANK}.`);
    if (t.sma50 && ltp < t.sma50) add(1, h.sym, "Below its 50-day average", `${ltp / t.sma50 - 1 > -0.005 ? "Just" : pc((ltp / t.sma50 - 1) * 100, 1)} under it: the trend that carried it has broken.`);
    else if (t.ema21 && ltp < t.ema21) add(2, h.sym, "Below its 21-day EMA", "The first trail most swing traders use.");
    if (h.target != null && ltp >= h.target) add(3, h.sym, "Target reached", `Last ${num(ltp)} against your target ${num(h.target)}. Book it or raise the stop.`);
    if (h.rMult != null && h.held != null && h.held >= 15 && h.rMult < 0.5) add(2, h.sym, `Stalled: ${h.held} days, under 0.5R`, "Money tied up that is not working. Time stops free it for the next setup.");
    if (A.limits.stock > 0 && h.weight != null && h.weight > A.limits.stock) add(1, h.sym, "Large position", `${num(h.weight, 1)}% of the portfolio in one stock; your limit is ${num(A.limits.stock, 0)}%.`);
    if (h.rk && h.rk.exitDays != null && h.rk.exitDays > 1) add(1, h.sym, "Slow to exit", `About ${num(h.rk.exitDays, 1)} days to sell at a fifth of its usual daily volume.`);
  }
  for (const c of SV.holdingChecks(A.holds.map((h) => h.sym))) add(c.sev === 0 ? 1 : 2, c.sym, c.t, c.d);       // stage 70: NSE's ASM, GSM, ESM, insolvency…
  if (A.desk) for (const g of A.desk.groups) if (g.weight > 40) add(1, null, "Positions that move as one", `${g.syms.join(", ")}: ${num(g.weight, 0)}% of the money, and their daily moves are 0.6 or more correlated.`);
  for (const l of A.lim) if (l.breach && l.k !== "stock") add(l.k === "sector" ? 1 : 0, null, `Limit broken: ${l.label.toLowerCase()}`,
    l.k === "daily" ? `Down ${num(l.used, 1)}% today against your ${num(l.limit, 1)}% limit. Your rule: no new trades today.` : l.k === "dd" ? `${num(l.used, 1)}% below your high against a ${num(l.limit, 0)}% limit. Cut size until you are back above it.`
      : l.k === "risk" ? `${sh(A.openRisk)} to your stops is ${num(l.used, 1)}% of the ${A.account ? "account" : "portfolio"}; your limit is ${num(l.limit, 0)}%.` : `${l.what} is ${num(l.used, 1)}% of the portfolio; your limit is ${num(l.limit, 0)}%.`);
  return out.sort((a, b) => a.lv - b.lv);
}
function grouped(items) {                                    // one line per stock: its most urgent check first, the rest named after it
  const by = new Map(), out = [];
  for (const a of items) { if (!a.sym) { out.push(a); continue; } if (!by.has(a.sym)) { const g = { ...a, more: [] }; by.set(a.sym, g); out.push(g); } else by.get(a.sym).more.push(a.t); }
  return out.sort((a, b) => a.lv - b.lv);
}
const LV = ["alert", "watch", "info", "ok"];
function actionList(all, limit) {
  const items = grouped(all);
  if (!items.length) return '<div class="note">Nothing needs you right now: no stops hit, no results due, every position has a stop and is in trend.</div>';
  const show = limit ? items.slice(0, limit) : items;
  return `<div class="flags">${show.map((a) => `<div class="fl ${LV[a.lv]}"><b>${a.sym ? `<button class="lnk" data-sym="${esc(a.sym)}">${esc(a.sym)}</button> · ` : ""}${esc(a.t)}</b><span>${esc(a.d)}${a.more && a.more.length ? ` Also: ${esc(a.more.map((t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t)).join(" · "))}.` : ""}</span></div>`).join("")}</div>${
    limit && items.length > limit ? `<div class="mini">${items.length - limit} more stock${items.length - limit === 1 ? "" : "s"} under Positions.</div>` : ""}`;
}
const chipsFor = (A, sym) => { const x = A.actions.filter((a) => a.sym === sym); if (!x.length) return ""; const a = x[0];
  return x.slice(0, 2).map((y) => `<span class="chip ${y.lv === 0 ? "r" : y.lv === 3 ? "g" : "a"}" title="${esc(y.t + ": " + y.d)}">${esc(y.s)}</span>`).join(" ") + (x.length > 2 ? `<small>and ${x.length - 2} more</small>` : ""); };

// ── views ──
const waitHist = (A) => (A.histReady ? "" : '<div class="note">Loading ten years of price history for your stocks. Charts, XIRR, risk and dividends fill in when it arrives.</div>');
function growth(A, h = 230) {
  if (!A.tl) return note(A.histReady ? "The growth chart needs buys with a date, and price history." : "Loading price history…");
  const tl = A.tl, n = tl.d.length - 1, s = [{ n: "Your holdings", c: "#F5A524", v: tl.value, fill: true, w: 2 }, { n: "Money put in", c: "#8C96A8", v: tl.net, dash: true }];
  if (tl.bench) s.push({ n: A.benchName + " with the same cash", c: CY, v: tl.bench });
  const diff = tl.bench ? tl.value[n] - tl.bench[n] : null;
  return `<div class="card pad">${lineChart(tl.d, s, { h, fmt: (v) => sh(v) })}${diff == null ? "" : `<div class="mini">Against ${esc(A.benchName)} bought and sold on the same days: <b class="${cls(diff)}">${shs(diff)}</b></div>`}</div>`;
}
function acctForm(A) {
  return `<form id="pfacct" class="pf-acct"><label class="f"><span>Trading account size (₹)</span><input name="size" inputmode="decimal" value="${A.account ? esc(String(A.account)) : ""}" placeholder="for example 500000" autocomplete="off"></label><button class="btn sm" type="submit"${S.pf.can_set ? "" : " disabled"}>Save</button><span class="err"></span></form>`;
}
function limitsCard(A) {
  const P = S.pf, bar = (l) => { const f = Math.min(1, l.frac), c = l.breach ? DN : f >= 0.75 ? AMB : UP;
    return `<div class="pf-lim${l.on ? "" : " off"}"><div><b>${l.label}</b><span>${l.on ? `${num(l.used, 1)}% of ${num(l.limit, l.limit % 1 ? 1 : 0)}%` : "off"}</span></div><div class="t"><i style="width:${(f * 100).toFixed(0)}%;background:${c}"></i></div><small>${l.on ? (l.breach ? `<span class="dn">Broken</span> · ${esc(l.what)}` : `room ${num(l.room, 1)} points · ${esc(l.what)}`) : esc(l.what)}</small></div>`; };
  const f = (l, k, hi) => `<label class="f"><span>${l}</span><input name="${k}" type="number" min="0" max="${hi}" step="0.5" value="${esc(A.limits[k])}" inputmode="decimal"></label>`;
  return `<div class="card pad">${A.lim.map(bar).join("")}<details class="pf-limed"${P.limOpen ? " open" : ""}><summary>Change limits</summary><form id="pflimits" class="form"><div class="g2">${f("Daily loss %", "daily", 50)}${f("Fall from peak %", "dd", 90)}${f("Open risk to stops %", "risk", 100)}${f("One stock %", "stock", 100)}${f("One sector %", "sector", 100)}</div>
    <div class="err"></div><button class="btn sm pri" type="submit"${P.can_set ? "" : " disabled"}>Save limits</button><div class="mini">Percentages of your account size (of holdings if no size is set). 0 switches a limit off. A stop hit, a target reached and the daily loss limit also go to Telegram during market hours.</div></form></details></div>`;
}
export async function saveLimits(form) {
  const P = S.pf, err = form.querySelector(".err"), r = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, Number(v)]));
  if (Object.values(r).some((v) => !isFinite(v) || v < 0)) { if (err) err.textContent = "Every limit must be a number, zero or more."; return; }
  try { const d = await api("/api/portfolio/settings", { method: "POST", body: JSON.stringify({ limits: r }) }); P.settings = { ...(P.settings || {}), limits: d.limits }; P.limOpen = false; toast("Limits saved"); paint(); }
  catch (e) { if (err) err.textContent = e.message; }
}
function todayLive(A) {
  const P = S.pf, I = A.intra;
  if (!I) return `<div class="card"><div class="note">${P.iState === "loading" || P.iState === "idle" ? "Loading five-minute prices from Angel One…" : "No five-minute prices for your holdings right now. The curve needs Angel One's feed and at least one holding it lists."}</div></div>`;
  const con = A.holds.filter((h) => I.by[h.sym]).map((h) => [h.sym, I.by[h.sym][I.by[h.sym].length - 1]]).sort((a, b) => b[1] - a[1]);
  return `<div class="card pad">${lineChart(I.t, [{ n: "P&L", c: I.last >= 0 ? "#36C68B" : "#F0626B", v: I.pnl, fill: true, w: 2 }], { h: 200, fmt: (v) => shs(v), hlines: [[0, "#8C96A8"]] })}
    <div class="mini">${nice(I.day)} · ${I.n} of ${A.holds.length} holdings · high <b class="up">${shs(I.hi)}</b> at ${I.hiAt} · low <b class="dn">${shs(I.lo)}</b> at ${I.loAt} · five-minute prices from Angel One${mktOpen() ? ", refreshed every five minutes" : ""}</div></div>
    <div class="card pad" style="margin-top:10px">${hbars(con.slice(0, 5).concat(con.slice(-5).filter((x) => !con.slice(0, 5).includes(x))).map(([s2, v]) => ({ l: esc(s2), v, c: v >= 0 ? UP : DN })), (v) => shs(v))}</div>`;
}
export async function saveAccount(form) {
  const P = S.pf, err = form.querySelector(".err"), v = Number(String(new FormData(form).get("size") || "").replace(/[,₹\s]/g, ""));
  if (!(v > 0)) { if (err) err.textContent = "Enter the money you trade with, in rupees."; return; }
  try { const d = await api("/api/portfolio/settings", { method: "POST", body: JSON.stringify({ account: { size: v } }) }); P.settings = { ...(P.settings || {}), account: d.account }; toast("Account size saved"); paint(); }
  catch (e) { if (err) err.textContent = e.message; }
}
function overview(A) {
  const T = A.T, x = A.xirr, acc = A.account, open = A.holds.filter((h) => h.sl != null).reduce((a, h) => a + (h.risk || 0), 0), nStop = A.holds.filter((h) => h.sl != null).length;
  const tl = A.tl, bDiff = tl && tl.bench ? tl.value[tl.value.length - 1] - tl.bench[tl.bench.length - 1] : null, D = A.desk;
  const k = [kpi("Today", shs(T.day), pc(T.dayPct), tone(T.day)), kpi("Unrealised P&amp;L", shs(T.pnl), pc(T.pnlPct), tone(T.pnl)),
    kpi("Open risk to stops", nStop ? sh(open) : "—", nStop ? `${num((open / (acc || T.val || 1)) * 100, 1)}% of ${acc ? "account" : "value"} · ${nStop} of ${T.n} with a stop` : "set stops to see it", nStop && open / (acc || T.val || 1) > 0.06 ? "dn" : nStop < T.n ? "am" : ""),
    kpi("XIRR", x != null ? pc(x * 100, 1) : "—", bDiff != null ? `${shs(bDiff)} against ${esc(A.benchName)} with the same cash` : x != null ? "money-weighted" : A.histReady ? "needs 60+ days" : "loading history…", x != null ? tone(x) : ""),
    kpi("Fall from peak", A.dd ? pc(A.dd.now, 1) : "—", A.dd ? `worst ${pc(A.dd.max, 1)}${A.dd.maxAt ? " on " + nice(A.dd.maxAt) : ""}` : "needs price history", A.dd && A.dd.now < -10 ? "dn" : A.dd && A.dd.now < -5 ? "am" : ""),
    kpi("Money in stocks", acc ? pct((T.val / acc) * 100, 0) : "—", acc ? `cash about ${sh(Math.max(0, acc - T.inv))} of ${sh(acc)}` : "set your account size below"),
    kpi("Beta-adjusted exposure", D && D.betaExp != null ? sh(D.betaExp) : "—", D && D.beta != null ? `beta ${num(D.beta, 2)}: a 1% NIFTY move is about ${sh(D.betaExp / 100)}` : "loading risk…"),
    kpi("Realised this year", A.cur ? shs(A.cur.stNet + A.cur.ltNet) : "₹0", `${M.fy(A.today)} · all years ${shs(A.realisedTotal)}`, A.cur ? tone(A.cur.stNet + A.cur.ltNet) : "")];
  const movers = (() => { const r = A.holds.filter((h) => h.chg != null).sort((a, b) => b.chg - a.chg); if (!r.length) return '<div class="note">No live price changes yet.</div>';
    const up = r.slice(0, 3), dn = r.slice().reverse().slice(0, 3).filter((h) => !up.includes(h));
    return [...up, ...dn].map((h) => `<button class="row two" data-sym="${esc(h.sym)}"><span class="a"><b>${esc(h.sym)}</b><small>${shs(h.dayPnl)} today</small></span><span class="z"><b class="${cls(h.chg)}">${pc(h.chg)}</b></span></button>`).join(""); })();
  const rsk = D ? hbars(D.rows.slice(0, 8).map((r) => ({ l: esc(r.sym), v: r.riskShare, c: r.riskShare > 1.5 * r.weight ? DN : AMB }))) : `<div class="note">${A.histReady ? "Needs about three months of prices for your holdings." : "Loading price history…"}</div>`;
  return kpis(k.slice(0, 4)) + kpis(k.slice(4)) + (T.nValid < T.n && !A.waiting ? '<div class="note">Some holdings have no live price right now and are left out of the totals.</div>' : "") +
    `<div class="pf-2 wide"><div>${sec("What needs you today", (() => { const g = grouped(A.actions).length; return `${g} item${g === 1 ? "" : "s"} · most urgent first`; })())}<div class="card pad">${actionList(A.actions, 8)}</div></div>
      <div>${sec("Your limits", `${A.lim.filter((l) => l.breach).length} broken`)}${limitsCard(A)}
        ${sec("Account")}<div class="card pad">${acctForm(A)}<div class="mini">Used for limits, exposure and cash. Saved with your portfolio, never sent anywhere else.</div></div></div></div>
    <div class="pf-2 wide"><div>${sec("Today, as it happened", "the portfolio's rupee P&L through the session, and what moved it")}${todayLive(A)}</div><div>${sec("Today's movers")}<div class="card">${movers}</div>
        ${sec("Where the risk sits", "share of the portfolio's daily swings")}<div class="card pad">${rsk}</div></div></div>
    ${sec("Growth of your money", "value, money put in, and the index with identical buys and sells")}${growth(A)}
    <div class="pf-2"><div>${sec("Sector allocation")}<div class="card pad">${donut(A.sectors.filter((s) => s.weight > 0).map((s) => ({ n: s.name, w: s.weight, c: A.scol[s.name] })), sh(T.val))}</div></div>
      <div>${sec("Headlines on your holdings", "last " + esc(S.pf.nDays))}${headlines(A)}</div></div>`;
}
function headlines(A) {
  const P = S.pf, rows = A.holds.filter((h) => h.newsN).sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 8);
  const ctl = `<div class="ctl"><select data-pf="nDays" aria-label="News window">${Object.keys(NDAYS).map((d) => `<option${P.nDays === d ? " selected" : ""}>${d}</option>`).join("")}</select>${P._nRun ? '<span class="mu">Checking headlines…</span>' : ""}<span class="sp"></span><button class="btn sm" data-act="pfnews">Refresh</button></div>`;
  if (!rows.length) return ctl + note(P._nRun || P.nState === "idle" ? "Checking headlines for your holdings…" : `No headlines on your holdings in the last ${esc(P.nDays)}.`);
  return ctl + `<div class="card">${rows.map((h) => { const a = h.arts[0] || {};
    return `<a class="pf-art ${/positive/.test(a.sentiment) ? "pos" : /negative/.test(a.sentiment) ? "neg" : ""}" href="${esc(a.link || "#")}" target="_blank" rel="noopener"><b>${esc(h.sym)} · ${esc(a.title || "")}</b><small>${esc(a.source || "")} · ${esc(a.time_str || "")}${h.newsN > 1 ? ` · ${h.newsN - 1} more` : ""}</small></a>`; }).join("")}</div>`;
}
function psOut(A) {
  const P = S.pf.ps, tot = A.T.val || 0, cap = +P.cap || A.account || Math.round(tot / 1000) * 1000 || 500000, rp = +P.risk || 1, entry = +P.entry, stop = +P.stop;
  if (!(entry > 0) || !(stop > 0)) return '<div class="note">Enter an entry price and a stop-loss to see the size.</div>';
  if (stop >= entry) return '<div class="note">The stop-loss must be below the entry price for a long trade.</div>';
  const z = M.positionSize(cap, rp, entry, stop); if (!z) return "";
  return `<div class="kp kp4 in">${kpi("Shares to buy", num(z.qty, 0), z.capped ? "limited by capital" : "risk " + rs(z.per, 2) + " per share", "am")}${kpi("Position value", sh(z.value), num((z.value / cap) * 100, 0) + "% of capital")}${
    kpi("Loss if stopped", sh(z.loss), num((z.loss / cap) * 100, 2) + "% of capital", "dn")}${kpi("Stop distance", num((z.per / entry) * 100, 1) + "%", "below entry")}</div>
    <div class="lv">${[1, 2, 3, 5].map((k) => `<div><span>${k}R</span><b>${rs(entry + k * z.per, 2)}</b><em>${pc(((k * z.per) / entry) * 100, 1)} · ${sh(z.qty * k * z.per)}</em></div>`).join("")}</div>${
    z.qty === 0 ? '<div class="note">The risk amount is smaller than the risk on a single share. Raise the risk, or use a tighter stop.</div>' : ""}`;
}
const SORTS = { value: ["Value, high to low", (h) => -(h.value || 0)], risk: ["Risk share, high to low", (h) => -((h.rk && h.rk.riskShare) || 0)], pnlD: ["Profit ₹, high to low", (h) => -(h.pnl || 0)], pnlA: ["Profit ₹, low to high", (h) => h.pnl || 0],
  pctD: ["Profit %, high to low", (h) => -(h.pnlPct || 0)], pctA: ["Profit %, low to high", (h) => h.pnlPct || 0], dayD: ["Today %, high to low", (h) => -(h.chg || 0)], dayA: ["Today %, low to high", (h) => h.chg || 0],
  stop: ["Closest to stop", (h) => (h.sl != null && h.ltp ? h.ltp / h.sl - 1 : 9)], rank: ["Model rank", (h) => (h.model ? h.model.rl : 999)], az: ["A to Z", null] };
const stagePill = (st, long) => (st ? `<span class="chip" style="color:${QUAD_C[st] || "inherit"}">${long ? "Sector " + esc(st.toLowerCase()) : esc(st)}</span>` : `<span class="mu">${long ? "Sector not ranked" : "—"}</span>`);
const newsWords = (h) => (!h.newsN ? "no headlines" : `${h.newsN} headline${h.newsN > 1 ? "s" : ""}, <span class="${h.tone > 0.3 ? "up" : h.tone < -0.3 ? "dn" : ""}">${h.tone > 0.3 ? "positive" : h.tone < -0.3 ? "negative" : "neutral"}</span>`);
const toneHtml = (h) => (h.tone == null ? '<span class="mu">—</span>' : `<span class="${h.tone > 0.3 ? "up" : h.tone < -0.3 ? "dn" : ""}">${h.newsN} · ${h.tone >= 0 ? "+" : "−"}${Math.abs(h.tone).toFixed(1)}</span>`);
const fsHtml = (fs) => (fs ? `<span class="${fs[0] / fs[1] >= 0.75 ? "up" : fs[0] / fs[1] >= 0.45 ? "am" : "dn"}">${fs[0]} of ${fs[1]}</span>` : '<span class="mu">—</span>');
const newsDot = (h) => (h.newsN ? ` <i class="pf-ndot" title="${esc(h.newsN + " headline" + (h.newsN > 1 ? "s" : "") + " · latest: " + (h.arts[0] || {}).title)}"></i>` : "");
function blotter(A) {
  const P = S.pf, f = P.find.trim().toUpperCase(), rows = A.holds.filter((h) => (!P.secF || h.sector === P.secF) && (!f || h.sym.includes(f)));
  const key = SORTS[P.sort] || SORTS.value; rows.sort(key[1] ? (a, b) => key[1](a) - key[1](b) : (a, b) => (a.sym < b.sym ? -1 : 1));
  if (!rows.length) return note("No holdings match.");
  const lv = (v, ltp) => (v == null ? "—" : num(v) + sub(ltp ? pc((v / ltp - 1) * 100, 1) : ""));
  const modelCell = (h) => (!h.model ? '<span class="mu">not in F&amp;O</span>' : `<span class="${h.model.rl > KEEP_RANK ? "dn" : h.model.rl <= 20 ? "up" : ""}">${h.model.rl} of ${A.model.n}</span>` + sub(h.model.rl > KEEP_RANK ? "would sell" : h.model.rl <= 20 ? "top 20" : "keep"));
  const trend = (h) => { const t = h.tech || {}, ltp = h.ltp; if (ltp == null || !t.ema21) return "—"; const ok = [t.ema10, t.ema21, t.sma50].filter(Boolean).map((v) => ltp >= v);
    return (ok.every(Boolean) ? '<span class="up">Above all</span>' : !ok.some(Boolean) ? '<span class="dn">Below all</span>' : '<span class="am">Mixed</span>') + sub("10 · 21 · 50 " + ok.map((v) => (v ? "✓" : "✕")).join(" ")); };
  const phone = rows.map((h) => `<button class="row two" data-sym="${esc(h.sym)}"><span class="a"><b>${esc(h.sym)}${newsDot(h)}${SV.chip(h.sym)}${h.slHit ? ' <span class="chip r">Stop hit</span>' : ""}</b><small>${q4(h.qty)} at ${num(h.avg)} · ${h.weight != null ? num(h.weight, 1) + "%" : "—"}</small><small class="pf-m2">${h.sl != null ? "stop " + num(h.sl) : '<span class="am">no stop</span>'}${h.rMult != null ? " · " + sgn(h.rMult, 1) + "R" : ""}${h.model ? ` · rank <span class="${h.model.rl > KEEP_RANK ? "dn" : ""}">${h.model.rl}</span>` : ""}${(() => { const x = A.actions.find((y) => y.sym === h.sym && y.lv <= 1); return x ? ` · <span class="${x.lv === 0 ? "dn" : "am"}">${esc(x.s)}</span>` : ""; })()}</small></span>
    <span class="z"><b>${h.value == null ? '<span class="mu">—</span>' : rs(h.value)}</b><small class="${cls(h.pnl)}">${h.pnl == null ? "no price" : shs(h.pnl) + " (" + pc(h.pnlPct, 1) + ")"}</small></span></button>`).join("");
  const desk = tbl(["Stock", "Qty · avg", "Last · today", "P&amp;L", "Open R", "Stop", "Trend", "Weight · risk", "Swing model", "Next 5 days", "Check"], rows.map((h) => {
    const t = h.tech || {}, ltp = h.ltp;
    return [sym(h.sym) + newsDot(h) + SV.chip(h.sym) + sub(`<i class="dot" style="background:${A.scol[h.sector] || GREY}" title="${esc(h.sector)}"></i>${h.held != null ? h.held + " days held" : "no buy date"}${P.book === M.ALL && h.books.length && (h.books.length > 1 || h.books[0] !== M.MAIN) ? " · " + esc(h.books.join(", ")) : ""}`),
      q4(h.qty) + sub(num(h.avg)), (ltp == null ? "—" : num(ltp)) + sub(`${col(h.chg)}${pc(h.chg)}</span>`), `${col(h.pnl)}${shs(h.pnl)}</span>${sub(`${col(h.pnl)}${pc(h.pnlPct, 1)}</span>`)}`,
      h.rMult != null ? `${col(h.rMult)}${sgn(h.rMult, 2)}R</span>` + sub(h.risk != null ? "risk " + sh(h.risk) : "") : h.sl != null && h.avg <= h.sl ? '<span class="up">Locked</span>' + sub("stop above cost") : '<span class="mu">—</span>',
      h.sl == null ? '<span class="am">not set</span>' + sub(t.atr && ltp ? "ATR " + num((t.atr / ltp) * 100, 1) + "%" : "") : `<span class="${h.slHit ? "dn" : ""}">${num(h.sl)}</span>` + sub(ltp ? pc((h.sl / ltp - 1) * 100, 1) + (t.atr ? " · " + num((ltp - h.sl) / t.atr, 1) + " ATR" : "") : ""), trend(h),
      (h.weight == null ? "—" : num(h.weight, 1) + "%") + sub(h.rk && h.rk.riskShare != null ? `<span class="${h.rk.riskShare > 1.5 * h.weight ? "dn" : ""}">risk ${num(h.rk.riskShare, 1)}%</span>` : "risk —"),
      modelCell(h), (h.em ? `${num(h.em.lo)} – ${num(h.em.hi)}` : "—") + sub((h.em ? "± " + num(h.em.pct, 1) + "%" : "") + (h.resDays != null && h.resDays >= 0 ? `${h.em ? " · " : ""}<span class="${h.resDays <= 5 ? "am" : ""}">results ${nice(h.model.res.slice(0, 10))}</span>` : "")),
      chipsFor(A, h.sym) || '<span class="up">In order</span>'];
  }), [1, 2, 3, 4, 5, 7, 9], "stick");
  return `<div class="only-m card">${phone}</div><div class="only-d">${desk}</div>`;
}
export async function whatIf() {                             // the pre-trade check: add a buy on paper and see the portfolio after it, before any money moves
  const P = S.pf, w = P.wi, sy = String(w.sym || "").toUpperCase().replace(/[^A-Z0-9&_-]/g, ""), qty = Number(w.qty), stop = Number(w.stop) || 0; let price = Number(w.price) || 0;
  P.wiErr = ""; P.wiRes = null;
  if (!sy || !(qty > 0)) { P.wiErr = "Give the stock and how many shares."; return paint(); }
  P.wiState = "loading"; paint();
  try {
    if (!S.q[sy] || !S.q[sy].ok) { const d = await api("/api/quotes?s=" + encodeURIComponent(sy)); if (d.quotes[0]) S.q[sy] = d.quotes[0]; }
    if (!(price > 0)) price = S.q[sy] && S.q[sy].ok ? S.q[sy].price : 0;
    if (!(price > 0)) throw new Error(sy + " was not found on NSE. Check the ticker, or type the entry price.");
    if (stop && stop >= price) throw new Error("The stop must be below the entry price for a long trade.");
    let hx = P.hist[sy] && P.hist[sy].ok ? P.hist[sy] : (P.wiHist || {})[sy];
    if (!hx) { const d = await api("/api/history?range=10y&s=" + encodeURIComponent(sy)), h = d.history[0]; if (h && h.ok) { hx = { ...h, tech: M.tech(h) }; P.wiHist = { ...(P.wiHist || {}), [sy]: hx }; } }
    const A = calc(), cost = qty * price, old = A.holds.find((h) => h.sym === sy), sector = (old && old.sector) || (P.sectors || {})[sy] || "Unclassified";
    const H2 = A.holds.filter((h) => h.value > 0).map((h) => (h.sym === sy ? { ...h, qty: h.qty + qty, value: h.value + cost } : { ...h }));
    if (!old) H2.push({ sym: sy, sector, qty, value: cost, ltp: price, tech: hx ? hx.tech : null });
    const tot2 = H2.reduce((a, h) => a + h.value, 0), hist2 = { ...A.hist }; if (hx) hist2[sy] = { d: hx.d, c: hx.c, v: hx.v };
    for (const h of H2) h.weight = (h.value / tot2) * 100;
    let D2 = null; try { D2 = M.deskRisk(H2, hist2, A.nifty); } catch { D2 = null; }
    const secW = (HH, t) => { const m = {}; for (const h of HH) m[h.sector] = (m[h.sector] || 0) + h.value; return Object.entries(m).map(([k, v]) => [k, (v / t) * 100]).sort((a, b) => b[1] - a[1]); };
    const sw1 = secW(A.holds.filter((h) => h.value > 0), A.T.val || 1), sw2 = secW(H2, tot2), top2 = H2.slice().sort((a, b) => b.weight - a.weight)[0], risk2 = A.openRisk + (stop ? qty * (price - stop) : 0);
    const base2 = A.account || tot2, lim2 = M.limitsCheck(A.limits, { base: base2, day: A.T.day, ddNow: A.dd ? A.dd.now : null, openRisk: risk2, topStock: [top2.sym, top2.weight], topSector: sw2[0] });
    const mine2 = H2.find((h) => h.sym === sy), r1 = A.desk ? A.desk.rows.find((r) => r.sym === sy) : null, r2 = D2 ? D2.rows.find((r) => r.sym === sy) : null, u = A.model.by[sy] || null, resDays = u && u.res ? M.daysBetween(A.today, u.res.slice(0, 10)) : null;
    const warn = [];
    for (const l of lim2) { const was = A.lim.find((x) => x.k === l.k); if (l.breach) warn.push([0, `${was && was.breach ? "Still breaks" : "Breaks"} your ${l.label.toLowerCase()} limit: ${num(l.used, 1)}% against ${num(l.limit, l.limit % 1 ? 1 : 0)}%.`]); }
    if (A.account && A.T.inv + cost > A.account) warn.push([0, `Needs ${sh(cost)} but only about ${sh(Math.max(0, A.account - A.T.inv))} of the account is free.`]);
    if (!stop) warn.push([1, "No stop given: the open-risk numbers below leave this trade out."]);
    if (resDays != null && resDays >= 0 && resDays <= 5) warn.push([1, `Results ${resDays === 0 ? "today" : "in " + resDays + " day" + (resDays > 1 ? "s" : "")} (${nice(u.res.slice(0, 10))}): the price can gap past a stop.`]);
    if (u && u.rl > KEEP_RANK) warn.push([1, `The swing model ranks it ${u.rl} of ${A.model.n} tonight, outside the top ${KEEP_RANK} it keeps.`]);
    if (r2 && r2.exitDays > 1) warn.push([1, `About ${num(r2.exitDays, 1)} days to sell at a fifth of its usual volume.`]);
    if (D2 && A.desk && r2 && r2.riskShare > 1.5 * mine2.weight) warn.push([1, `It would carry ${num(r2.riskShare, 1)}% of the risk on ${num(mine2.weight, 1)}% of the money.`]);
    if (!hx) warn.push([2, "No price history for this stock, so the risk rows could not include it."]);
    const g = (L, k) => L.find((x) => x.k === k), secOf = (sw) => (sw.find((x) => x[0] === sector) || [0, 0])[1];
    P.wiRes = { sym: sy, qty, price, stop, cost, sector, warn, ok: !warn.some((x) => x[0] === 0), rows: [
      [`${sy} in the portfolio`, old ? pct(old.weight) : "not held", pct(mine2.weight), mine2.weight > A.limits.stock && A.limits.stock > 0],
      [`${sector} sector`, pct(secOf(sw1)), pct(secOf(sw2)), A.limits.sector > 0 && secOf(sw2) > A.limits.sector],
      ["Money in stocks", A.account ? pct((A.T.val / A.account) * 100, 0) : sh(A.T.val), A.account ? pct((tot2 / A.account) * 100, 0) : sh(tot2), A.account ? tot2 > A.account : false],
      ["Open risk to stops", pct(g(A.lim, "risk").used), pct(g(lim2, "risk").used), g(lim2, "risk").breach],
      ["1-day VaR, 95%", A.desk ? sh(A.desk.var95) : "—", D2 ? sh(D2.var95) : "—", false], ["Expected shortfall, 95%", A.desk ? sh(A.desk.es95) : "—", D2 ? sh(D2.es95) : "—", false],
      ["Volatility, a year", A.desk ? pct(A.desk.vol) : "—", D2 ? pct(D2.vol) : "—", false], ["Beta to NIFTY 50", A.desk && A.desk.beta != null ? num(A.desk.beta, 2) : "—", D2 && D2.beta != null ? num(D2.beta, 2) : "—", false],
      [`${sy}'s share of the risk`, r1 ? pct(r1.riskShare) : "—", r2 ? pct(r2.riskShare) : "—", !!(r2 && r2.riskShare > 1.5 * mine2.weight)],
      ["Loss if this stop is hit", "—", stop ? `${sh(qty * (price - stop))} · ${pct(((qty * (price - stop)) / base2) * 100, 2)}` : "no stop", false]] };
    P.wiState = "ready";
  } catch (e) { P.wiErr = e.message === "signed out" ? "" : e.message; P.wiState = "idle"; }
  paint();
}
function whatIfCard(A) {
  const P = S.pf, w = P.wi, R = P.wiRes, inp = (l, k, ph, mode = "decimal") => `<label class="f"><span>${l}</span><input data-pf="wi.${k}" value="${esc(w[k])}" inputmode="${mode}" placeholder="${ph}" autocomplete="off" spellcheck="false"${k === "sym" ? ' style="text-transform:uppercase"' : ""}></label>`;
  let out = `<div class="card pad"><div class="g4">${inp("Stock", "sym", "for example SBIN", "text")}${inp("Shares", "qty", "0")}${inp("Entry price (₹)", "price", "last price if empty")}${inp("Stop-loss (₹)", "stop", "none")}</div>
    <div class="ctl" style="margin:12px 0 0"><button class="btn pri sm" data-act="pfwhatif"${P.wiState === "loading" ? " disabled" : ""}>${P.wiState === "loading" ? "Checking…" : "Check this trade"}</button>${P.wiErr ? `<span class="dn">${esc(P.wiErr)}</span>` : ""}</div>`;
  if (R) out += `<div class="pf-wi ${R.ok ? "ok" : "no"}"><b>${R.ok ? "Inside your limits" : "Breaks a limit"}</b><span>${esc(R.sym)} · ${q4(R.qty)} shares at ${num(R.price)} · ${sh(R.cost)}${R.stop ? " · stop " + num(R.stop) : ""}</span></div>` +
    (R.warn.length ? `<div class="flags" style="margin-top:10px">${R.warn.map(([lv, t]) => `<div class="fl ${LV[lv]}"><span>${esc(t)}</span></div>`).join("")}</div>` : "") +
    `<table class="tb pf-wit"><thead><tr><th></th><th class="r">Now</th><th class="r">After this buy</th></tr></thead><tbody>${R.rows.map(([l, a, b, bad]) => `<tr><td>${esc(l)}</td><td class="r">${a}</td><td class="r"><b class="${bad ? "dn" : ""}">${b}</b></td></tr>`).join("")}</tbody></table>`;
  return out + "</div>";
}
function positions(A) {
  const P = S.pf, secs = [...new Set(A.holds.map((h) => h.sector))].sort(), nStop = A.holds.filter((h) => h.sl != null).length;
  const ctl = `<div class="ctl"><select data-pf="sort" aria-label="Sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${P.sort === k ? " selected" : ""}>${v[0]}</option>`).join("")}</select>
    <select data-pf="secF" aria-label="Sector"><option value="">All sectors</option>${secs.map((s) => `<option${P.secF === s ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>
    <input data-pf="find" value="${esc(P.find)}" placeholder="Find a stock" autocomplete="off" spellcheck="false"><span class="sp"></span><button class="btn sm" data-act="pfcsv" data-v="holdings">Export CSV</button></div>`;
  const cap = String(A.account || Math.round((A.T.val || 0) / 1000) * 1000 || 500000), pp = S.pf.ps, inp = (l, k, ph) => `<label class="f"><span>${l}</span><input data-pf="ps.${k}" value="${esc(pp[k])}" inputmode="decimal" placeholder="${ph}" autocomplete="off"></label>`;
  return kpis([kpi("Open positions", String(A.T.n), `${A.sectors.filter((s) => s.name !== "Unclassified").length} sectors`), kpi("With a stop", `${nStop} of ${A.T.n}`, "every swing trade should have one", nStop === A.T.n ? "" : "am"),
      kpi("Need attention", String(new Set(A.actions.filter((a) => a.sym && a.lv <= 1).map((a) => a.sym)).size), "stop, results, trend or model", A.actions.some((a) => a.lv === 0) ? "dn" : ""),
      kpi("Dropped by the model", String(A.holds.filter((h) => h.model && h.model.rl > KEEP_RANK).length), `ranked outside the top ${KEEP_RANK} tonight`)]) +
    ctl + waitHist(A) + `<div id="pf-hl">${blotter(A)}</div>` +
    '<div class="note">Open R is the profit in units of the risk you took (average cost minus stop). Risk is this stock\'s share of the portfolio\'s daily swings: red when it is more than one and a half times its weight. Stop shows its distance from the last price, in % and in days\' ranges (ATR). Swing model is the Arka model\'s rank of the stock among all F&amp;O stocks tonight; the model sells a long once it falls outside the top 80. Next 5 days is one expected move from the last 20 days\' volatility (about two moves in three stay inside it) and the next results date when the model file has one (F&amp;O stocks only). Tap a stock for its buys, stop, target and selling.</div>' +
    sec("Pre-trade check", "add a buy on paper: what it does to your risk and your limits, before you place it") + whatIfCard(A) +
    sec("Position size calculator", "how many shares to buy so a stop-out costs exactly the risk you choose") +
    `<div class="card pad"><div class="g4">${inp("Trading capital (₹)", "cap", cap)}${inp("Risk per trade (%)", "risk", "1")}${inp("Entry price (₹)", "entry", "0.00")}${inp("Stop-loss (₹)", "stop", "0.00")}</div><div id="pf-ps">${psOut(A)}</div></div>`;
}
function factorView(A) {
  const P = S.pf, X = A.fx, head = sec("Factor risk", "how much of your risk is the market, styles and sectors, and how much is your own stock picks");
  if (!X) return head + note(P.fState === "missing" ? "The factor file is not in the repository yet. It is written by the next Arka Model run (tonight); this section fills in after that." : P.fState === "ready" ? (A.histReady ? "Needs about six months of prices for your holdings." : "Loading price history…") : "Loading the factor file…");
  const style = X.fac.filter((f) => !f.sector), secs = X.fac.filter((f) => f.sector).sort((a, b) => Math.abs(b.share) - Math.abs(a.share)), mk = style.find((f) => f.k === "MKT");
  const says = { MKT: (e) => `Moves ${num(e, 2)}% for each 1% in the F&O market.`, MOM: (e) => (e > 0.15 ? "Tilted to recent winners." : e < -0.15 ? "Tilted to recent losers: a dip-buyer's book." : "No momentum tilt."),
    SIZE: (e) => (e > 0.15 ? "Tilted to smaller, less traded names." : e < -0.15 ? "Tilted to the largest names." : "No size tilt."), VOL: (e) => (e > 0.15 ? "Tilted to high-volatility names." : e < -0.15 ? "Tilted to calm names." : "No volatility tilt.") };
  return head + kpis([kpi("Factor risk", pct(X.factorShare, 0), "explained by the market, styles and sectors"), kpi("Stock-specific risk", pct(X.specShare, 0), "your own picks; diversifies as you add names", X.specShare > 60 ? "am" : ""),
      kpi("Market alone", mk ? pct(mk.share, 0) : "—", mk ? `exposure ${num(mk.exp, 2)}` : ""), kpi("Styles · sectors", `${pct(Math.abs(X.styleShare - (mk ? mk.share : 0)) < 0.5 ? 0 : X.styleShare - (mk ? mk.share : 0), 0)} · ${pct(X.sectorShare, 0)}`, `model volatility ${pct(X.vol)} a year`)]) +
    `<div class="pf-2"><div>${tbl(["Style factor", "Your exposure", "Share of risk", "What it tells you"], style.map((f) => [f.name, num(f.exp, 2), pct(f.share), says[f.k](f.exp)]), [1, 2])}</div>
      <div>${secs.length ? tbl(["Sector factor", "Your exposure", "Share of risk"], secs.slice(0, 8).map((f) => [esc(f.name), num(f.exp, 2), pct(f.share)]), [1, 2]) : note("None of your sectors has four or more F&O stocks to build a sector factor from.")}</div></div>` +
    tbl(["Stock", "Weight", "Market", "Momentum", "Small size", "High volatility", "Own sector", "Explained (R²)", "Stock-specific volatility"], X.rows.map((r) => (!r.ok ? [sym(r.sym), pct(r.w), "—", "—", "—", "—", "—", "—", "too little history"] :
      [sym(r.sym) + sub(esc(r.sector)), pct(r.w), num(r.ex.MKT, 2), num(r.ex.MOM, 2), num(r.ex.SIZE, 2), num(r.ex.VOL, 2), r.ex["SEC:" + r.sector] == null ? "—" : num(r.ex["SEC:" + r.sector], 2), r.r2 == null ? "—" : pct(r.r2 * 100, 0), pct(r.specVol, 0)])), [1, 2, 3, 4, 5, 6, 7, 8], "stick") +
    `<div class="note">Built from the ${P.factors.n} F&amp;O stocks, to ${nice(X.asof)}, over ${X.days} sessions. Market is the equal-weight return of that universe. Momentum, small size and high volatility are each the best third minus the worst third, ranked the evening before. A sector factor is the sector's return minus the market's. Each of your stocks is regressed on these; what the factors do not explain is stock-specific and is treated as independent between stocks, so the two parts add to 100%. A model built on our own data, far simpler than a commercial one: read it for direction, not decimals.</div>`;
}
function riskView(A) {
  const D = A.desk, R = A.risk, holds = A.holds, tot = A.T.val || 0;
  let out = "";
  if (!D) return note(A.histReady ? "Risk numbers need about three months of price history for your holdings." : "Loading price history…");
  out += sec("Risk at a glance", `today's positions over the last ${D.days} sessions`) + kpis([kpi("Volatility", pct(D.vol), "a year, from daily swings"), kpi("1-day VaR", sh(D.var95), `95%, from history · bell-curve ${sh(D.varP95)} · 99% ${sh(D.var99)}`, "dn"),
    kpi("Expected shortfall", sh(D.es95), `average of the worst 5% of days · worst 1%: ${sh(D.es99)}`, "dn"), kpi("Beta to NIFTY 50", D.beta == null ? "—" : num(D.beta, 2), D.betaExp != null ? "beta-adjusted " + sh(D.betaExp) : ""),
    kpi("Diversification ratio", D.divRatio == null ? "—" : num(D.divRatio, 2), "above 1.3 means the stocks offset each other well", D.divRatio != null && D.divRatio < 1.15 ? "am" : ""), kpi("Max fall, last year", R ? pc(R.mdd, 1) : "—", "today's weights, peak to trough", "dn"),
    kpi("Active risk", D.te == null ? "—" : pct(D.te), "forecast gap to NIFTY 50, a year"), kpi("Positions that move as one", String(D.groups.length), D.groups.length ? D.groups.map((g) => g.syms.length + " stocks, " + num(g.weight, 0) + "%").join(" · ") : "no pair above 0.6 correlation")]);
  if (A.vbt) out += `<div class="card pad pf-mvs"><b>Was the VaR honest?</b><span>Over the last ${A.vbt.n} sessions, today's holdings lost more than their 95% VaR on <b class="${A.vbt.breaches > 1.6 * A.vbt.expected ? "dn" : ""}">${A.vbt.breaches} days</b>; an honest 95% VaR is beaten on about ${num(A.vbt.expected, 0)}. ${A.vbt.breaches > 1.6 * A.vbt.expected ? "It has been understating your risk: lean on the expected shortfall and the crash replays." : A.vbt.breaches < 0.5 * A.vbt.expected ? "It has been cautious lately." : "That is in line."}</span></div>`;
  out += sec("Limits", "your own rules and the room left") + tbl(["Limit", "Now", "Your limit", "Room", "What it measures"], A.lim.map((l) => [l.label, `<b class="${l.breach ? "dn" : ""}">${num(l.used, 1)}%</b>`, l.on ? num(l.limit, l.limit % 1 ? 1 : 0) + "%" : "off", !l.on ? "—" : l.breach ? '<span class="dn">Broken</span>' : num(l.room, 1) + " points", esc(l.what)]), [1, 2, 3]);
  out += factorView(A);
  out += sec("Where the risk sits", "each stock's share of the portfolio's daily swings and of the gap to NIFTY 50, against its share of the money") +
    tbl(["Stock", "Weight", "Risk share", "Risk ÷ weight", "Active risk share", "Volatility", "Beta", "Of a day's volume", "12-month momentum"], D.rows.map((r) => [sym(r.sym) + sub(esc(r.sector)), pct(r.weight), `<b class="${r.riskShare > 1.5 * r.weight ? "dn" : ""}">${pct(r.riskShare)}</b>`,
      r.weight ? num(r.riskShare / r.weight, 2) + "×" : "—", r.activeShare == null ? "—" : pct(r.activeShare), pct(r.vol, 0), r.beta == null ? "—" : num(r.beta, 2), r.ofVol == null ? "—" : `<span class="${r.exitDays > 1 ? "am" : ""}">${volShare(r.ofVol)}</span>` + (r.exitDays > 1 ? sub(num(r.exitDays, 1) + " days to exit") : ""), r.mom == null ? "—" : `${col(r.mom)}${pc0(r.mom)}</span>`]), [1, 2, 3, 4, 5, 6, 7, 8], "stick");
  if (D.groups.length) out += sec("Positions that move as one", "linked when their daily moves are 0.6 or more correlated") + `<div class="card pad"><div class="flags">${D.groups.map((g) => `<div class="fl ${g.weight > 40 ? "alert" : "watch"}"><b>${g.syms.map(esc).join(", ")}</b><span>${num(g.weight, 1)}% of the money behaves like one position.</span></div>`).join("")}</div></div>`;
  out += sec("Past crashes on today's holdings", "each stock's own move where it was listed then; otherwise its beta times NIFTY's move");
  out += A.replay.length ? tbl(["Scenario", "When", "NIFTY 50", "Your estimated impact", "% of value", "Biggest hit", "Method"], A.replay.map((r) => [esc(r.name), `${nice(r.from)} to ${nice(r.to)}`, `<span class="dn">${pc(r.nifty, 1)}</span>`, `${col(r.impact)}${shs(r.impact)}</span>`,
    pc(tot ? (r.impact / tot) * 100 : 0, 1), r.worst ? `${sym(r.worst.sym)} ${col(r.worst.mv)}${pc(r.worst.mv * 100, 0)}</span>` : "—", r.est ? `${r.act} own · ${r.est} by beta` : "own moves"]), [2, 3, 4]) : note("Loading NIFTY's history…");
  const st = S.pf.st, secs = [...new Set(holds.map((h) => h.sector).filter((s) => s !== "Unclassified"))].sort();
  out += sec("Your own scenario", "a straight-line estimate from each stock's beta") + `<div class="card pad"><div class="g3"><label class="f"><span>NIFTY 50 move (%)</span><input type="range" min="-30" max="20" step="1" data-pf="st.mkt" value="${esc(st.mkt)}"></label>
      <label class="f"><span>Extra sector shock</span><select data-pf="st.sec"><option value="">None</option>${secs.map((s) => `<option${st.sec === s ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
      <label class="f"><span>Sector move (%)</span><input type="range" min="-40" max="20" step="1" data-pf="st.shock" value="${esc(st.shock)}"></label></div><div id="pf-st">${stOut(A)}</div></div>`;
  const F = D.factors, frow = (l, mine, idx, d, mean) => [l, mine == null ? "—" : d(mine), idx == null ? "—" : d(idx), mean];
  out += sec("Factor profile", "what kind of stocks you own, value-weighted, against NIFTY 50") + tbl(["Factor", "Your portfolio", "NIFTY 50", "What it tells you"], [
    frow("Momentum, 12 months less the last", F.mom[0], F.mom[1], pc0, F.mom[0] != null && F.mom[1] != null ? (F.mom[0] > F.mom[1] + 10 ? "You own leaders: strong in trends, hit hardest when momentum reverses." : F.mom[0] < F.mom[1] - 10 ? "You own laggards or turnarounds." : "Close to the market's own trend.") : ""),
    frow("Volatility, a year", F.vol[0], F.vol[1], (v) => pct(v, 0), F.vol[0] != null && F.vol[1] != null ? `Your stocks swing about ${num(F.vol[0] / F.vol[1], 1)} times as much as the index.` : ""),
    frow("Beta", F.beta[0], F.beta[1], (v) => num(v, 2), F.beta[0] != null ? `A 1% NIFTY move is about ${pc(F.beta[0], 2)} for you.` : ""),
    frow("Size: rupees traded a day", F.size[0], null, (v) => sh(v), F.size[0] != null ? (F.size[0] > 5e9 ? "Large, liquid names." : F.size[0] > 5e8 ? "Mid-sized names." : "Small, thin names: wider spreads and slower exits.") : "")]);
  const withSl = holds.filter((h) => h.sl != null && h.value);
  out += sec("Stop-loss risk", "what you lose if every stop is hit");
  if (withSl.length) { const rsum = withSl.reduce((a, h) => a + (h.risk || 0), 0), cover = tot ? (withSl.reduce((a, h) => a + h.value, 0) / tot) * 100 : 0, hit = holds.filter((h) => h.slHit).length;
    out += kpis([kpi("₹ at risk to stops", sh(rsum), `${num((rsum / (A.account || tot || 1)) * 100, 1)}% of ${A.account ? "account" : "portfolio"}`, "dn"), kpi("Value covered by stops", num(cover, 0) + "%", `${withSl.length} of ${holds.length} holdings`), kpi("Stops breached", String(hit), "price at or below stop", hit ? "dn" : "")], 3) +
      tbl(["Stock", "Last", "Stop", "Distance", "₹ at risk", "Open R", "Target", "Reward : risk"], withSl.sort((a, b) => (b.risk || 0) - (a.risk || 0)).map((h) => [sym(h.sym), num(h.ltp), num(h.sl), pc((h.sl / h.ltp - 1) * 100, 1), `<span class="dn">${sh(h.risk)}</span>`,
        h.rMult == null ? "—" : num(h.rMult, 2), h.target ? num(h.target) : "—", h.target && h.ltp > h.sl ? num((h.target - h.ltp) / (h.ltp - h.sl), 2) : "—"]), [1, 2, 3, 4, 5, 6, 7], "stick"); }
  else out += note("No stop-losses set. Tap a stock and save a stop-loss.");
  if (R && R.corr && R.corr.syms.length >= 2) out += sec("Correlation of the largest holdings", "closer to 1.00 means they move together") + corrTable(R.corr);
  return out + '<div class="note">VaR is the loss on a bad day you should expect about once in 20 (95%) or once in 100 (99%) sessions, from the last year of daily moves at today\'s weights. Expected shortfall is the average loss on the days worse than that: it is what banks report because it sees the tail. Risk share splits the portfolio\'s volatility by stock (weight × covariance with the portfolio); it adds to 100%. Of a day\'s volume is your holding against the stock\'s average daily volume over 20 sessions; above 20% it takes more than a day to sell without moving the price. Estimates from the past, not forecasts.</div>';
}
function stOut(A) {
  const st = S.pf.st, tot = A.T.val || 0, z = M.stress(A.holds, (A.risk || {}).betas || {}, +st.mkt, st.sec, +st.shock);
  return `<div class="mini">NIFTY 50 <b>${sgn(+st.mkt, 0)}%</b>${st.sec ? ` · ${esc(st.sec)} a further <b>${sgn(+st.shock, 0)}%</b>` : ""}</div>
    <div class="kp kp3 in">${kpi("Scenario impact", shs(z.total), pc(tot ? (z.total / tot) * 100 : 0, 1), tone(z.total))}${kpi("Portfolio after", sh(tot + z.total), "estimated value")}${kpi("Stocks without beta", String(z.noBeta), "assumed beta 1.0")}</div>` +
    tbl(["Stock", "Beta", "Estimated move", "Impact"], z.rows.slice(0, 15).map((r) => [sym(r.h.sym) + sub(esc(r.h.sector)), num(r.beta, 2), `${col(r.move)}${pc(r.move, 1)}</span>`, `${col(r.impact)}${shs(r.impact)}</span>`]), [1, 2, 3]);
}
function performance(A) {
  if (!A.tl) return note(A.histReady ? "Performance needs buys with a date, and price history." : "Loading price history…");
  const tl = A.tl, t = A.twr, x = A.xirr, m = M.monthlyReturns(tl), months = Object.keys(m), V = A.mvs, dd = A.dd;
  const beat = t.benchMonthly ? months.filter((k) => m[k] - (t.benchMonthly[k] ?? 0) > 0).length : null;
  const con = M.contributions(A.holds, A.realised, A.divs), show = con.slice(0, 8).concat(con.slice(-6).filter((x2) => !con.slice(0, 8).includes(x2)));
  const bySec = {}; for (const [s, v] of con) { const k = (S.pf.sectors || {})[s] || "Unclassified"; bySec[k] = (bySec[k] || 0) + v; }
  let out = kpis([kpi("Time-weighted return", pc(t.twr, 1), "since " + nice(tl.d[0]), tone(t.twr)), kpi("Annualised", t.ann != null ? pc(t.ann, 1) : "—", t.ann == null ? "needs a year" : "a year, time-weighted", tone(t.ann)),
    kpi(esc(A.benchName) + " same period", t.bench != null ? pc(t.bench, 1) : "—", t.bench != null ? `you ${t.twr - t.bench >= 0 ? "ahead" : "behind"} by ${num(Math.abs(t.twr - t.bench), 1)} points` : "price index", t.bench != null ? tone(t.twr - t.bench) : ""),
    kpi("XIRR", x != null ? pc(x * 100, 1) : "—", "your actual cash flows", x != null ? tone(x) : ""), kpi("Worst fall", dd ? pc(dd.max, 1) : "—", dd && dd.maxAt ? "on " + nice(dd.maxAt) + " · now " + pc(dd.now, 1) : "", "dn"),
    kpi("Return ÷ worst fall", t.ann != null && dd && dd.max < 0 ? num(t.ann / Math.abs(dd.max), 2) : "—", "the Calmar ratio; above 1 is good"),
    kpi("Beta · alpha", V ? `${num(V.beta, 2)} · ${pc(V.alphaAnn, 1)}` : "—", V ? "alpha a year, after NIFTY's part" : "needs 60 days"), kpi("Tracking error", V ? pct(V.te) : "—", V ? `R² ${num(V.r2, 2)}: share of your swings NIFTY explains` : "")]);
  if (V) out += `<div class="card pad pf-mvs"><b>Market or selection?</b><span>Of your ${pc(V.total, 1)} time-weighted return over ${V.n} sessions, about <b class="${cls(V.market)}">${pc(V.market, 1)}</b> is what NIFTY's moves give at your beta of ${num(V.beta, 2)}. The other <b class="${cls(V.selection)}">${pc(V.selection, 1)}</b> came from which stocks you picked and when you held them.</span></div>`;
  out += `<div class="pf-2"><div>${sec("Growth of your money", "against the index bought and sold with the same cash")}${growth(A, 220)}</div>
      <div>${sec("Fall from peak", "time-weighted, %")}<div class="card pad">${dd ? lineChart(dd.d, [{ n: "Fall from peak", c: "#F0626B", v: dd.dd, fill: true, w: 2 }], { h: 220, fmt: (v) => num(v, 1) + "%" }) : ""}</div></div></div>` +
    sec("Time-weighted index (start = 100)", "removes the effect of when you added money") + `<div class="card pad">${lineChart(tl.d, [{ n: "You", c: "#F5A524", v: t.idx, w: 2 }].concat(t.bIdx ? [{ n: A.benchName, c: CY, v: t.bIdx }] : []), { h: 220, fmt: (v) => num(v, 1) })}</div>` +
    sec("Monthly returns", "time-weighted, %") + monthHeat(m) + (beat != null ? `<div class="note">Beat ${esc(A.benchName)} in ${beat} of ${months.length} months (partial first and current months included).</div>` : "") +
    sec("What drove your returns", "unrealised + realised + estimated dividends") + `<div class="pf-2"><div class="card pad">${hbars(show.map(([s, v]) => ({ l: esc(s), v, c: v >= 0 ? UP : DN })), (v) => shs(v))}</div>
      <div class="card pad">${hbars(Object.entries(bySec).sort((a, b) => b[1] - a[1]).map(([s, v]) => ({ l: esc(s), v, c: v >= 0 ? UP : DN })), (v) => shs(v))}</div></div>`;
  return out + journalView(A) + ruinView(A) + recorded();
}
function ruinView(A) {
  const head = sec("Risk of ruin", "your own closed trades, re-drawn at random for the next 100 trades"), Z = A.ruin;
  if (!Z) return head + note(!A.account ? "Set your account size on Overview to see this." : !(A.limits.dd > 0) ? "Set a fall-from-peak limit on Overview to see this." : "Needs 10 closed trades. It then shows the chance of hitting your fall-from-peak limit if you keep trading the way you have.");
  return head + kpis([kpi(`Chance of a ${num(A.limits.dd, 0)}% fall`, pct(Z.ruin, Z.ruin < 10 ? 1 : 0), `in the next ${Z.nTrades} trades`, Z.ruin > 25 ? "dn" : Z.ruin > 10 ? "am" : "up"), kpi("Typical result", pc(Z.median, 1), `on the account · 1 in 20 worse than ${pc(Z.p5, 1)}`, tone(Z.median)),
      kpi("Typical worst fall", pc(Z.ddMedian, 1), `1 in 20 paths fall ${pc(Z.ddBad, 1)}`, "dn"), kpi("Position size used", pct(Z.f, 0), `of the account · from ${Z.n} closed trades`)]) +
    `<div class="note">${Z.sims.toLocaleString("en-IN")} paths, each drawing ${Z.nTrades} of your past trade results at random at your usual position size. It assumes your next trades look like your past ones and come one at a time; with ${Z.n} trades to draw from${Z.n < 30 ? ", this is a rough guide until you have 30 or more" : ""}. Not a forecast.</div>`;
}
function journalView(A) {
  const J = A.journal; let out = sec("Trade journal", "from the sells you recorded; each matched buy counts as one trade");
  if (!J) return out + note("No closed trades yet. Record sells and this fills in: win rate, expectancy, profit factor, how your results spread and how long you hold winners against losers.");
  out += kpis([kpi("Closed trades", String(J.n), num(J.win, 0) + "% won"), kpi("Expectancy", pc(J.exp, 2), "average result per trade", tone(J.exp)),
    kpi("Average win / loss", `<span class="up">${pc(J.avgWin, 1)}</span> / <span class="dn">${pc(J.avgLoss, 1)}</span>`, J.payoff ? "payoff " + num(J.payoff, 2) : "no losing trades yet"),
    kpi("Profit factor", J.pf == null ? "∞" : num(J.pf, 2), "money won ÷ money lost"), kpi("Holding time", J.daysWin != null && J.daysLoss != null ? `${num(J.daysWin, 0)} / ${num(J.daysLoss, 0)} days` : "—", "winners / losers"),
    kpi("Net realised", shs(J.net), "longest losing run " + J.streak, tone(J.net))], 3);
  const tips = [];
  if (J.n < 20) tips.push(`Only ${J.n} closed trades: these numbers will move a lot until you have 30 or more.`);
  if (J.payoff && J.win && J.exp < 0) tips.push(`With a payoff of ${num(J.payoff, 2)} you need to win more than ${num(100 / (1 + J.payoff), 0)}% of trades to make money; you win ${num(J.win, 0)}%.`);
  if (J.daysWin != null && J.daysLoss != null && J.daysLoss > J.daysWin * 1.3) tips.push(`You hold losers longer (${num(J.daysLoss, 0)} days) than winners (${num(J.daysWin, 0)} days). Cutting losers sooner usually raises expectancy.`);
  if (tips.length) out += note(tips.map(esc).join("<br>"));
  const mk = Object.keys(J.months).sort().reverse().slice(0, 12);
  return out + `<div class="pf-2"><div>${sec("How your results spread", "number of trades in each band")}<div class="card pad">${hbars(J.buckets.map((b) => ({ l: b.l, v: b.n, c: /−|Below/.test(b.l) ? DN : UP })), (v) => String(v))}</div></div>
    <div>${sec("By month")}${tbl(["Month", "Trades closed", "Won", "Realised"], mk.map((k2) => { const v = J.months[k2]; return [new Date(k2 + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" }), v[0], num((v[1] / v[0]) * 100, 0) + "%", `${col(v[2])}${shs(v[2])}</span>`]; }), [1, 2, 3])}</div></div>` +
    '<div class="note">Percentages are on the buy cost of each matched buy, before brokerage and taxes.</div>';
}
function recorded() {                                         // portfolio_page._view_performance: Recorded history
  const P = S.pf, key = bookKey(), sn = P.snaps.filter((x) => x.book === key).sort((a, b) => (a.d < b.d ? -1 : 1));
  const head = sec("Recorded history", "a snapshot is saved each day you open this page");
  if (sn.length < 2) return head + note(`${sn.length} snapshot${sn.length === 1 ? "" : "s"} recorded so far. The curve appears from the second day you open the portfolio${P.can_snap ? "." : ". Saving needs the portfolio_snapshots table: open Portfolio in the classic app once and run the SQL it shows."}`);
  return head + `<div class="card pad">${lineChart(sn.map((x) => x.d), [{ n: "Value", c: "#F5A524", v: sn.map((x) => x.val), w: 2 }, { n: "Invested (open)", c: "#8C96A8", v: sn.map((x) => x.inv), dash: true }, { n: "Realised P&L", c: PU, v: sn.map((x) => x.real) }], { h: 220, fmt: (v) => sh(v) })}</div>`;
}
function income(A) {
  const divs = A.divs, byFy = {}, per = {}, cur = M.fy(A.today), yearAgo = new Date(Date.parse(A.today) - 365 * 864e5).toISOString().slice(0, 10);
  for (const d of divs) { byFy[d.fy] = (byFy[d.fy] || 0) + d.amount; per[d.sym] = (per[d.sym] || 0) + d.amount; }
  const ttm = divs.filter((d) => d.exDate >= yearAgo).reduce((a, d) => a + d.amount, 0), inv = A.T.inv || 0;
  let out = sec("Dividend income", "estimated from the dividend history and the dates you held each buy (gross, before TDS)") + waitHist(A) +
    kpis([kpi("Total received (est.)", sh(A.divTotal), divs.length + " payouts", A.divTotal ? "up" : ""), kpi("Last 12 months", sh(ttm), "gross"), kpi(`This year (${cur})`, sh(byFy[cur] || 0), "financial year"), kpi("Yield on cost (12M)", inv ? num((ttm / inv) * 100, 2) + "%" : "—", "on open invested amount")]);
  if (!divs.length) return out + (A.histReady ? note("No dividends found for the periods you held these stocks.") : "");
  const last = (s) => divs.filter((d) => d.sym === s).map((d) => d.exDate).sort().pop();
  return out + `<div class="pf-2"><div>${sec("By financial year")}<div class="card pad">${hbars(Object.keys(byFy).sort().map((k) => ({ l: k, v: byFy[k], c: UP })), (v) => sh(v))}</div></div>
    <div>${sec("By stock")}${tbl(["Stock", "Received (est.)", "Total yield on cost", "Last ex-date"], Object.entries(per).sort((a, b) => b[1] - a[1]).map(([s, amt]) => { const h = A.holds.find((x) => x.sym === s);
      return [sym(s), sh(amt), h && h.invested ? num((amt / h.invested) * 100, 1) + "%" : "sold", nice(last(s))]; }), [1, 2])}</div></div>` + events(A);
}
export async function loadEvents() {                          // results and dividend dates Yahoo publishes for each holding
  const P = S.pf, A = calc(); if (P.evState === "loading") return;
  P.evState = "loading"; paint();
  const out = [], to = new Date(Date.parse(A.today) + 120 * 864e5).toISOString().slice(0, 10);
  await pool(A.holds.map((h) => h.sym), 4, async (s) => { try { const d = await api("/api/yinfo?s=" + encodeURIComponent(s)), c = d.cal || {};
    for (const [v, lab] of [[c.earnings, "Results"], [c.exdiv, "Ex-dividend"], [c.paid, "Dividend paid"]]) for (const x of [].concat(v || [])) if (x && x >= A.today && x <= to) out.push([x, s, lab]); } catch { /* skip */ } });
  P.events = out.sort((a, b) => (a[0] + a[1] + a[2] < b[0] + b[1] + b[2] ? -1 : 1)); P.evState = "ready"; paint();
}
function events(A) {
  const P = S.pf, head = sec("Upcoming events", "results and ex-dividend dates published by Yahoo (often incomplete for NSE)");
  if (P.evState === "idle") return head + `<div class="card pad"><button class="btn sm" data-act="pfevents">Load event calendar</button></div>`;
  if (P.evState === "loading") return head + note("Checking calendars…");
  if (!P.events.length) return head + note("No upcoming results or dividend dates were published for your holdings in the next 120 days.");
  const day = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
  return head + tbl(["Date", "Stock", "Event", "In"], P.events.map(([d, s, l]) => [day(d), sym(s), l, Math.round((Date.parse(d) - Date.parse(A.today)) / 864e5) + " days"]), [3]);
}
function taxView(A) {
  const T = A.rates, cur = M.fy(A.today), c = A.cur || { stNet: 0, ltNet: 0, tax: 0, exemptLeft: T.exempt }, u = M.unrealisedByTerm(A.alots, A.quotes, A.today);
  let out = taxForm(T) + sec("This financial year · " + cur) + kpis([kpi("Realised P&amp;L (total)", shs(A.realisedTotal), `${A.realisedN} matched sells, all years`, tone(A.realisedTotal)), kpi("Net STCG this year", shs(c.stNet), "after set-off", tone(c.stNet)),
    kpi("Net LTCG this year", shs(c.ltNet), "after set-off", tone(c.ltNet)), kpi("Tax-free LTCG left", sh(c.exemptLeft), "of the annual exemption", "up"), kpi("Estimated tax this year", sh(c.tax), "including cess", "am")], 5);
  out += tbl(["Financial year", "Sale value", "Net STCG", "Net LTCG", "Taxable LTCG", "Est. tax", "Loss to carry forward"], Object.entries(A.tax).map(([f, v]) => [f, sh(v.proceeds), `${col(v.stNet)}${shs(v.stNet)}</span>`, `${col(v.ltNet)}${shs(v.ltNet)}</span>`, sh(v.ltTaxable), sh(v.tax), v.carryLoss ? sh(v.carryLoss) : "—"]), [1, 2, 3, 4, 5, 6]);
  out += sec("Unrealised gains by tax term", "what selling today would realise") + kpis([kpi("Unrealised short-term", shs(u.st), "held 12 months or less", tone(u.st)), kpi("Unrealised long-term", shs(u.lt), "held more than 12 months", tone(u.lt)),
    kpi("LTCG you could book tax-free", sh(Math.min(Math.max(u.lt, 0), c.exemptLeft)), "this year (" + cur + ")", "up")], 3);
  if (u.soon.length) out += note("<b>Turning long-term soon.</b> Waiting could cut the tax rate on these gains from the short-term rate to the long-term rate.") +
    tbl(["Stock", "Bought", "Long-term from", "Days left", "Open gain"], u.soon.map((x) => [sym(x.lot.sym), nice(x.lot.date), nice(x.on), x.days, shs(x.gain)]), [3, 4]);
  out += sec("Realised trades", "each sell matched to your oldest buys");
  if (!A.realised.length) return out + note("No sells recorded yet. Record them from a stock's sheet or under Ledger.") + taxNote(T);
  out += `<div class="ctl"><span class="sp"></span><button class="btn sm" data-act="pfcsv" data-v="realised">Download realised P&amp;L (CSV)</button></div>` +
    tbl(["Sold", "Stock", "Qty", "Bought", "Buy", "Sell", "Gain", "Held", "Term", "Year"], A.realised.slice().sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1)).map((x) => [nice(x.sellDate), sym(x.sym) + (x.book !== M.MAIN ? sub(esc(x.book)) : ""), q4(x.qty), nice(x.buyDate), num(x.buyPrice), num(x.sellPrice),
      `${col(x.gain)}${rs(x.gain)}</span>`, x.days == null ? "—" : x.days + "d", `<span class="chip ${x.term === "LT" ? "" : "a"}">${x.term === "LT" ? "Long-term" : "Short-term"}</span>`, x.fy]), [2, 4, 5, 6, 7], "stick");
  return out + taxNote(T);
}
function taxForm(T) {                                        // portfolio_page._view_tax: Tax assumptions (editable), saved in portfolio_settings
  const P = S.pf, f = (l, k, step, max) => `<label class="f"><span>${l}</span><input name="${k}" type="number" min="0"${max ? ` max="${max}"` : ""} step="${step}" value="${esc(T[k])}" inputmode="decimal"></label>`;
  return `<details class="card pad pf-tax"${P.taxOpen ? " open" : ""}><summary>Tax assumptions <span class="mu">· editable</span></summary><form id="pftax" class="form"><div class="g4">${f("Short-term gains rate %", "stcg", 0.5, 50)}${f("Long-term gains rate %", "ltcg", 0.5, 50)}${f("Tax-free long-term gains ₹ a year", "exempt", 5000)}${f("Cess %", "cess", 0.5, 10)}</div>
    <div class="err"></div><div class="ctl"><button class="btn pri sm" type="submit"${P.can_set ? "" : " disabled"}>Save</button><button class="btn sm" type="button" data-act="pftaxreset">Use the defaults</button></div>
    <div class="mini">Defaults: listed equity with STT. Short-term 20%, long-term 12.5% above ₹1.25 lakh a year, long-term means held more than 12 months (rates from 23 Jul 2024, unchanged in Budget 2026), 4% cess.${P.can_set ? "" : " Saving needs the portfolio_settings table: open Portfolio in the classic app once and run the SQL it shows."}</div></form></details>`;
}
export async function saveTax(form, rates) {
  const P = S.pf, err = form.querySelector(".err"), b = form.querySelector("button[type=submit]");
  const r = rates || Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, Number(v)]));
  if (Object.values(r).some((v) => !isFinite(v) || v < 0)) { if (err) err.textContent = "Every rate must be a number, zero or more."; return; }
  if (b) b.disabled = true;
  try { const d = await api("/api/portfolio/settings", { method: "POST", body: JSON.stringify({ tax: r }) }); P.settings = { ...(P.settings || {}), tax: d.tax }; P.taxOpen = true; toast("Tax assumptions saved"); paint(); }
  catch (e) { if (err) err.textContent = e.message; if (b) b.disabled = false; }
}
const taxNote = (T) => `<div class="note">Assumptions: listed equity with STT, short-term gains ${T.stcg}%, long-term gains ${T.ltcg}% above ₹${num(T.exempt, 0)} a year, long-term means held more than 12 months, ${T.cess}% cess. Surcharge, carried-forward losses and pre-2018 grandfathering are not modelled. An estimate to help planning, not tax advice: use your broker's capital-gains statement or AIS for filing.</div>`;
function taxIncome(A) { return taxView(A) + income(A); }
function transactions(A) {
  const P = S.pf, open = A.holds, bk = books();
  const led = P.lots.map((l) => ({ d: l.date, t: "BUY", ...l })).concat(P.sells.map((x) => ({ d: x.date, t: "SELL", ...x }))).filter((x) => P.book === M.ALL || (x.book || M.MAIN) === P.book).sort((a, b) => ((a.d || "") < (b.d || "") ? 1 : -1));
  const bookSel = (name, v) => (bk.length > 1 ? `<label class="f"><span>Book</span><select name="${name}">${bk.map((b) => `<option${b === v ? " selected" : ""}>${esc(b)}</option>`).join("")}</select></label>` : "");
  const sellForm = !open.length ? note("Nothing to sell yet.") : !P.can_sell ? note("Selling needs the extra portfolio tables. Open Portfolio in the classic app once and run the SQL it shows.") :
    `<form id="sell" class="card pad form"><label class="f"><span>Stock</span><select name="sym">${open.map((h) => `<option value="${esc(h.sym)}">${esc(h.sym)} · ${q4(h.qty)} held</option>`).join("")}</select></label>
      <div class="g2">${field("Shares", "qty", "", 'inputmode="decimal" required')}${field("Sell price (₹)", "price", "", 'inputmode="decimal" required')}</div>
      <div class="g2">${field("Sell date", "date", A.today, 'type="date" max="' + A.today + '"')}${bookSel("book", P.book === M.ALL ? M.MAIN : P.book)}</div><div class="err"></div><button class="btn red full" type="submit">Record sell</button></form>`;
  return `<div class="pf-2"><div>${sec("Add a buy", "the same stock at another price is another buy")}<div class="card pad"><button class="btn pri full" data-act="buyform">Add a buy</button><div class="mini">Pick the book in the form. A new book name creates the book.</div></div>
      ${sec("Books", "separate portfolios such as Long term, Trading, Family")}<div class="card pad">${bk.map((b) => `<span class="chip a">${esc(b)}</span>`).join(" ")} <button class="btn sm" data-act="newbook">New book</button></div></div>
      <div>${sec("Record a sell", "matched against your oldest buys in that book")}${sellForm}</div></div>` +
    (A.E.problems.length ? sec("Data checks") + `<div class="card pad">${flagsHtml(A.E.problems.map((p) => ({ level: "alert", title: "Sell larger than holding", detail: p })))}</div>` : "") +
    sec("Ledger", "every buy and sell, newest first") + (led.length ? tbl(["Date", "Type", "Stock", "Book", "Qty", "Price", "Amount", "Note", ""], led.map((x) => [nice(x.d), `<span class="chip ${x.t === "BUY" ? "g" : "r"}">${x.t === "BUY" ? "Buy" : "Sell"}</span>`, sym(x.sym), esc(x.book || M.MAIN),
      q4(x.qty), num(x.price), rs(x.qty * x.price), esc(x.note || ""), `<button class="del" data-act="${x.t === "BUY" ? "dellot" : "delsell"}" data-id="${x.id}">Delete</button>`]), [4, 5, 6], "stick") : note("No buys or sells yet.")) +
    `<div class="note">The ledger shows quantities and prices exactly as entered; the analysis uses split and bonus adjusted figures. ${P.can_sell && P.can_plan && P.can_book ? "All portfolio data is saved in Supabase, the same tables the classic app uses." :
      "Some extra portfolio tables are missing, so sells, stops or books cannot be saved yet. Open Portfolio in the classic app once and run the SQL it shows under Transactions → Storage."}</div>`;
}
const VIEW = { Overview: overview, Positions: positions, Risk: riskView, Performance: performance, "Tax & income": taxIncome, Ledger: transactions };

// ── the monthly review: a printable page built in the browser ──
export function report() {
  const P = S.pf, A = calc(), T = A.T, D = A.desk, cl = (v) => ((v || 0) >= 0 ? "pos" : "neg"), k = (l, v, c = "") => `<div class="k"><span class="s">${l}</span><b class="${c}">${v}</b></div>`;
  const css = "body{font-family:Inter,Arial,sans-serif;color:#111;margin:32px;}h1{margin:0;font-size:22px}h2{font-size:14px;margin:26px 0 8px;border-bottom:2px solid #F5A524;padding-bottom:4px}" +
    "table{border-collapse:collapse;width:100%;font-size:11px}th,td{padding:5px 6px;border-bottom:1px solid #ddd;text-align:left}td.r,th.r{text-align:right}" +
    ".k{display:inline-block;margin:0 18px 8px 0}.k b{display:block;font-size:16px}.s{color:#666;font-size:11px}.pos{color:#0a7a2f}.neg{color:#b3261e}";
  const rows = A.holds.map((h) => `<tr><td>${esc(h.sym)}</td><td>${esc(h.sector)}</td><td class="r">${q4(h.qty)}</td><td class="r">${num(h.avg)}</td><td class="r">${h.ltp == null ? "—" : num(h.ltp)}</td><td class="r">${h.value == null ? "—" : num(h.value, 0)}</td>` +
    `<td class="r ${cl(h.pnl)}">${h.pnl == null ? "—" : num(h.pnl, 0) + " (" + pc(h.pnlPct, 1) + ")"}</td><td class="r">${h.weight == null ? "—" : num(h.weight, 1) + "%"}</td><td class="r">${h.rk && h.rk.riskShare != null ? num(h.rk.riskShare, 1) + "%" : "—"}</td><td class="r">${h.sl == null ? "—" : num(h.sl)}</td></tr>`).join("");
  const secs = A.sectors.map((s) => `<tr><td>${esc(s.name)}</td><td class="r">${s.n}</td><td class="r">${sh(s.value)}</td><td class="r">${num(s.weight, 1)}%</td><td class="r ${cl(s.pnlPct)}">${pc(s.pnlPct, 1)}</td><td>${esc(s.stage || "")}</td></tr>`).join("");
  const acts = A.actions.filter((a) => a.lv <= 1).map((a) => `<li><b>${a.sym ? esc(a.sym) + " · " : ""}${esc(a.t)}</b>: ${esc(a.d)}</li>`).join("");
  const rp = A.replay.map((r) => `<tr><td>${esc(r.name)}</td><td>${nice(r.from)} to ${nice(r.to)}</td><td class="r">${pc(r.nifty, 1)}</td><td class="r ${cl(r.impact)}">${shs(r.impact)}</td></tr>`).join("");
  const taxr = Object.entries(A.tax).map(([f, v]) => `<tr><td>${f}</td><td class="r">${shs(v.stNet)}</td><td class="r">${shs(v.ltNet)}</td><td class="r">${sh(v.tax)}</td></tr>`).join("");
  const now = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }), x = A.xirr;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Arka portfolio review</title><style>${css}</style></head><body>` +
    `<h1>Portfolio review · ${esc(P.book)}</h1><div class="s">Arka Trades · ${esc(now)} IST · prices delayed · not investment advice</div>` +
    `<h2>Summary</h2>${k("Invested (open)", sh(T.inv))}${k("Value", sh(T.val))}${k("Unrealised P&amp;L", shs(T.pnl) + " (" + pc(T.pnlPct, 1) + ")", cl(T.pnl))}${k("Realised P&amp;L", shs(A.realisedTotal), cl(A.realisedTotal))}` +
    `${k("Dividends (est.)", sh(A.divTotal))}${k("XIRR", x != null ? pc(x * 100, 1) : "—", cl(x))}${k("Fall from peak", A.dd ? pc(A.dd.now, 1) : "—")}` +
    (D ? `${k("1-day VaR 95%", sh(D.var95))}${k("Expected shortfall 95%", sh(D.es95))}${k("Beta", D.beta == null ? "—" : num(D.beta, 2))}` : "") +
    `<h2>Holdings</h2><table><tr><th>Stock</th><th>Sector</th><th class="r">Qty</th><th class="r">Avg</th><th class="r">Last</th><th class="r">Value</th><th class="r">P&amp;L</th><th class="r">Weight</th><th class="r">Risk share</th><th class="r">Stop</th></tr>${rows}</table>` +
    `<h2>Sectors</h2><table><tr><th>Sector</th><th class="r">Stocks</th><th class="r">Value</th><th class="r">Weight</th><th class="r">P&amp;L</th><th>Money flow stage</th></tr>${secs}</table>` +
    `<h2>What needs attention</h2><ul>${acts || "<li>Nothing urgent.</li>"}</ul>` +
    (rp ? `<h2>Past crashes on today's holdings</h2><table><tr><th>Scenario</th><th>When</th><th class="r">NIFTY 50</th><th class="r">Estimated impact</th></tr>${rp}</table>` : "") +
    `<h2>Capital gains (estimate)</h2><table><tr><th>Financial year</th><th class="r">Net STCG</th><th class="r">Net LTCG</th><th class="r">Est. tax</th></tr>${taxr || '<tr><td colspan="4">No sells.</td></tr>'}</table>` +
    `<p class="s">Benchmark used for performance: ${esc(A.benchName)}. Print this page or save it as PDF from your browser.</p></body></html>`;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = `arka_portfolio_review_${A.today.slice(0, 4)}_${A.today.slice(5, 7)}.html`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Downloaded " + a.download);
}
export const partial = { ps: ["pf-ps", psOut], st: ["pf-st", stOut], find: ["pf-hl", blotter], wi: ["pf-none", () => ""] };      // the pre-trade boxes do not repaint the page while you type

export function page() {
  const P = S.pf; resetCharts();
  const head = (subt, extra = "") => `<div class="hd"><div><h1>Portfolio</h1><div class="sub">${subt}</div></div><button class="btn pri" data-act="buyform">Add a buy</button></div>${extra}`;
  if (!S.me || S.me.role !== "admin") return `<div>${head("")}<div class="card"><div class="empty"><b>Portfolio is private to the desk</b>Your watchlist and the Signals page are open to you.</div></div></div>`;
  if (!P.loaded) return `<div>${head("Loading…")}<div class="card"><div class="note">Loading your portfolio…</div></div></div>`;
  if (P.err) return `<div>${head("")}<div class="card"><div class="empty"><b>Portfolio is not available</b>${esc(P.err)}</div></div></div>`;
  if (!P.lots.length) return `<div>${head("No holdings yet")}<div class="card"><div class="empty"><b>No holdings yet</b>Tap “Add a buy” and enter the stock, how many shares and the price you paid. Everything else on this page builds itself from your buys and sells.</div></div></div>`;
  if (OLDVIEW[P.view]) P.view = OLDVIEW[P.view];
  const A = calc(), T = A.T, bk = books(), view = VIEW[P.view] ? P.view : "Overview";
  queueMicrotask(() => { loadExtras(); snapshot(A); });
  const urgent = A.actions.filter((a) => a.lv === 0).length;
  const hero = `<div class="card hero"><div><span>Portfolio value${P.book !== M.ALL ? " · " + esc(P.book) : ""}</span><b>${A.waiting ? '<i class="sk">₹00,00,000</i>' : sh(T.val)}</b>
      <small><span class="${cls(T.pnl)}">${shs(T.pnl)} (${pc(T.pnlPct)}) unrealised</span> · <span class="${cls(T.day)}">${shs(T.day)} today</span></small></div>
    <div class="ctl">${bk.length > 1 ? `<select data-pf="book" aria-label="Book">${[M.ALL, ...bk].map((b) => `<option${P.book === b ? " selected" : ""}>${esc(b)}</option>`).join("")}</select>` : ""}
      <select data-pf="bench" aria-label="Benchmark">${Object.keys(BENCH).map((b) => `<option${P.bench === b ? " selected" : ""}>${b}</option>`).join("")}</select><button class="btn sm" data-act="pfrefresh">Refresh</button><button class="btn sm" data-act="pfreport" title="A printable page: open it and use Print, then Save as PDF">Monthly review</button></div></div>`;
  const pills = `<div class="seg">${VIEWS.map((v) => `<button class="${v === view ? "on" : ""}" data-act="pfview" data-v="${v}">${v}${v === "Overview" && urgent ? ` <i class="pf-badge">${urgent}</i>` : ""}</button>`).join("")}</div>`;
  const empty = !A.holds.length && !["Ledger", "Tax & income", "Performance"].includes(view);
  return `<div class="pf">${head(`${T.n} holding${T.n === 1 ? "" : "s"} · ${A.sectors.filter((s) => s.name !== "Unclassified").length} sectors · against ${esc(A.benchName)}`, hero + pills)}${
    empty ? note(`No open positions${P.book !== M.ALL ? " in " + esc(P.book) : ""}. Realised trades and tax are under Tax &amp; income; add buys under Ledger.`) : VIEW[view](A)}
    <div class="note" style="padding:16px 2px">${S.live ? "Prices are live from Angel One; history is from Yahoo Finance." : "Prices and history from Yahoo Finance; they can trail the exchange."} Model ranks and results dates from tonight's Arka model file. Sectors use the Arka sector map. P&amp;L excludes brokerage, taxes and charges. Information, not investment advice.</div></div>`;
}

// ── the holding inside the stock sheet: numbers, levels, stop and target, sell, the buys ──
export function positionBlock(s) {
  const P = S.pf; if (!P.loaded || !P.lots.some((l) => l.sym === s)) return "";
  const A = calc(), h = A.holds.find((x) => x.sym === s); if (!h) return "";
  const t = h.tech || {}, ltp = h.ltp, bk = books(), ch = M.chandelier(h.tech, h.firstDate), lv = (v) => (v == null ? "—" : num(v) + (ltp ? ` <em class="${cls(v - ltp)}">${pc((v / ltp - 1) * 100, 1)}</em>` : ""));
  const lots = h.lots.map((l) => { const lp = ltp != null ? (ltp - l.price) * l.open : null, on = l.date ? M.addMonths(l.date, 12) : null, term = !on ? "" : A.today > on ? "long-term" : "long-term from " + nice(on);
    return `<div class="lot"><span><b>${nice(l.date)}</b> · ${q4(l.open)}${l.open < l.qty - 1e-9 ? " of " + q4(l.qty) : ""} at ${num(l.price)}${l.factor !== 1 ? ` <em>entered ${q4(l.rawQty)} at ${num(l.rawPrice)}, ×${+l.factor.toFixed(4)}</em>` : ""}
      <em>${l.book !== M.MAIN || bk.length > 1 ? esc(l.book) + " · " : ""}<span class="${cls(lp)}">${lp == null ? "" : shs(lp)}</span>${term ? " · " + term : ""}${l.note ? " · " + esc(l.note) : ""}</em></span><button data-act="dellot" data-id="${l.id}">Delete</button></div>`; }).join("");
  const rr = h.target && h.sl != null && ltp > h.sl ? (h.target - ltp) / (ltp - h.sl) : null;
  return `<h2>Your position${h.splitAdj ? " <span>split or bonus adjusted</span>" : ""}</h2><div class="stats" style="border-radius:14px;overflow:hidden"><div><span>Shares · average price</span><b>${q4(h.qty)} · ${num(h.avg)}</b></div>
      <div><span>Profit or loss${h.pnl == null ? "" : " · " + pc(h.pnlPct, 1)}</span><b class="${cls(h.pnl)}">${h.pnl == null ? "—" : shs(h.pnl)}</b></div>
      <div><span>Value · weight</span><b>${sh(h.value)} · ${h.weight == null ? "—" : num(h.weight, 1) + "%"}</b></div><div><span>Open R · reward : risk</span><b>${h.rMult == null ? "—" : sgn(h.rMult, 2) + "R"} · ${rr == null ? "—" : num(rr, 2)}</b></div></div>
    ${h.tech ? `<div class="lvl"><div><span>21 EMA</span><b>${lv(t.ema21)}</b></div><div><span>10-day low</span><b>${lv(t.lo10)}</b></div><div><span>3 × ATR trail</span><b>${lv(ch)}</b></div><div><span>ATR · RSI</span><b>${t.atr && ltp ? num((t.atr / ltp) * 100, 1) + "%" : "—"} · ${t.rsi == null ? "—" : num(t.rsi, 0)}</b></div></div>` : ""}
    ${P.can_plan ? `<form id="plan" class="form" data-s="${esc(s)}" data-book="${esc(h.planBook)}"><div class="g2">${field("Stop-loss (₹)", "stop", h.sl ?? "", 'inputmode="decimal" placeholder="none"')}${field("Target (₹)", "target", h.target ?? "", 'inputmode="decimal" placeholder="none"')}</div>
      ${h.sl != null && ltp != null ? `<div class="mini">Distance to stop <b>${pc((h.sl / ltp - 1) * 100, 1)}</b> · at risk <b>${sh(h.risk)}</b></div>` : ""}<div class="err"></div><button class="btn full" type="submit">Save stop and target</button></form>` : ""}
    ${P.can_sell ? `<form id="sell" class="form" data-s="${esc(s)}"><div class="g2">${field("Sell shares", "qty", "", 'inputmode="decimal" placeholder="' + q4(h.qty) + '" required')}${field("Sell price (₹)", "price", ltp ?? "", 'inputmode="decimal" required')}</div>
      <div class="g2">${field("Sell date", "date", A.today, 'type="date" max="' + A.today + '"')}${h.books.length > 1 ? `<label class="f"><span>Book</span><select name="book">${h.books.map((b) => `<option>${esc(b)}</option>`).join("")}</select></label>` : `<input type="hidden" name="book" value="${esc(h.books[0])}">`}</div>
      <div class="err"></div><button class="btn red full" type="submit">Record sell</button></form>` : ""}
    <h2>Your buys</h2><div class="card">${lots}</div>
    ${P.can_book ? `<form id="move" class="form" data-s="${esc(s)}"><div class="g2"><label class="f"><span>Move a buy</span><select name="lot">${h.lots.map((l) => `<option value="${l.id}">${nice(l.date)} · ${q4(l.open)} at ${num(l.price)}</option>`).join("")}</select></label>
      <label class="f"><span>To book</span><input name="book" list="pf-books" placeholder="Trading" maxlength="24" required><datalist id="pf-books">${bk.map((b) => `<option>${esc(b)}</option>`).join("")}</datalist></label></div><div class="err"></div><button class="btn full" type="submit">Move to book</button></form>` : ""}`;
}
export function csv(kind) {                                 // a download built in the browser; nothing is sent anywhere
  const A = calc(), r2 = (v) => (v == null ? "" : Math.round(v * 100) / 100), cell = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? ""));
  const rows = kind === "realised" ? [["Sell date", "Symbol", "Book", "Quantity", "Buy date", "Buy price", "Sell price", "Cost", "Proceeds", "Gain", "Days held", "Term", "Financial year"],
      ...A.realised.map((x) => [x.sellDate, x.sym, x.book, r2(x.qty), x.buyDate, r2(x.buyPrice), r2(x.sellPrice), r2(x.cost), r2(x.proceeds), r2(x.gain), x.days, x.term, x.fy])]
    : [["Symbol", "Name", "Books", "Sector", "Quantity", "Avg cost", "Last price", "Invested", "Value", "P&L", "P&L %", "Weight %", "Risk share %", "Beta", "Days to exit", "Stop-loss", "Target", "Risk to stop", "Open R", "Model rank", "Next results", "5-day low", "5-day high", "Sector stage"],
      ...A.holds.map((h) => [h.sym, h.name, h.books.join(" / "), h.sector, r2(h.qty), r2(h.avg), h.ltp, r2(h.invested), r2(h.value), r2(h.pnl), r2(h.pnlPct), r2(h.weight), h.rk ? r2(h.rk.riskShare) : "", h.rk ? r2(h.rk.beta) : "", h.rk ? r2(h.rk.exitDays) : "",
        h.sl, h.target, r2(h.risk), r2(h.rMult), h.model ? h.model.rl : "", h.model && h.model.res ? h.model.res.slice(0, 10) : "", h.em ? r2(h.em.lo) : "", h.em ? r2(h.em.hi) : "", h.stage || ""])];
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  a.download = kind === "realised" ? "arka_realised_pnl.csv" : "arka_portfolio.csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Downloaded " + a.download);
}
