// Arka Trades · new app (stage 39: the check before the open, loss lines and the fills log; stage 38: five intraday names from a 1,000-configuration search; stage 37: trade alerts on every page): Home, Watchlist, Portfolio, the stock page with Research, Signals, Screener, Backtest lab, Arka AI, Money flow, News, Regime, Daily brief, Account, More (world markets live on Home). Plain JavaScript, no build step.
import * as PFV from "./portfolio.js";
import * as PFM from "./pf.js";
import * as WL from "./watchlist.js";
import * as DK from "./desk.js";
import * as MD from "./model.js";
import * as RG from "./regime.js";
import * as HM from "./home.js";
import * as MF from "./flow.js";
import * as NW from "./news.js";
import * as SK from "./stock.js";
import * as SC from "./scan.js";
import * as BX from "./btlab.js";
import * as AA from "./arkaai.js";
import * as BR from "./brief.js";
import * as AC from "./account.js";
import * as AL from "./alerts.js";
import * as OF from "./oflow.js";
import * as SY from "./symbols.js";                       // stage 66: the whole NSE list, searched in the browser
import { morph } from "./dom.js";                         // stage 67: every page updates in place
import { resolveCode, FN } from "./research.js";          // stage 68: research screen codes in the command bar
import * as SV from "./surv.js";                            // stage 70: NSE surveillance flags
import "./sympick.js";                                    // stage 66: the suggestion list under every stock box
const CLASSIC = "https://arka-trades-1.streamlit.app";       // the Streamlit app, for sections that have not moved yet
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ── what the pages show ──
const INDICES = [["NIFTY 50", "^NSEI"], ["SENSEX", "^BSESN"], ["BANK NIFTY", "^NSEBANK"], ["NIFTY 500", "^CRSLDX"]];
const SECTORS = [["Bank", "^NSEBANK"], ["Private bank", "NIFTY_PVT_BANK.NS"], ["PSU bank", "^CNXPSUBANK"], ["Financial services", "NIFTY_FIN_SERVICE.NS"], ["IT", "^CNXIT"],
  ["Auto", "^CNXAUTO"], ["FMCG", "^CNXFMCG"], ["Pharma", "^CNXPHARMA"], ["Metal", "^CNXMETAL"], ["Energy", "^CNXENERGY"], ["Realty", "^CNXREALTY"], ["Media", "^CNXMEDIA"],
  ["Infra", "^CNXINFRA"], ["PSE", "^CNXPSE"], ["Commodities", "^CNXCMDT"], ["Consumption", "^CNXCONSUM"], ["MNC", "^CNXMNC"], ["Services", "^CNXSERVICE"]];
const MARKETS = {
  India: [["NIFTY 50", "^NSEI"], ["SENSEX", "^BSESN"], ["BANK NIFTY", "^NSEBANK"], ["NIFTY 500", "^CRSLDX"], ["NIFTY Next 50", "^NSMIDCP"], ["Financial services", "NIFTY_FIN_SERVICE.NS"], ["India VIX", "^INDIAVIX"]],
  World: [["S&P 500", "^GSPC"], ["Nasdaq", "^IXIC"], ["Dow Jones", "^DJI"], ["FTSE 100", "^FTSE"], ["DAX", "^GDAXI"], ["CAC 40", "^FCHI"], ["Nikkei 225", "^N225"], ["Hang Seng", "^HSI"],
          ["Shanghai", "000001.SS"], ["KOSPI", "^KS11"], ["ASX 200", "^AXJO"]],
  Commodities: [["Gold", "GC=F"], ["Silver", "SI=F"], ["Brent crude", "BZ=F"], ["WTI crude", "CL=F"], ["Natural gas", "NG=F"], ["Copper", "HG=F"]],
  "Currencies and rates": [["USD / INR", "INR=X"], ["EUR / INR", "EURINR=X"], ["GBP / INR", "GBPINR=X"], ["JPY / INR", "JPYINR=X"], ["Dollar index", "DX-Y.NYB"], ["US 10-year yield", "^TNX"], ["CBOE VIX", "^VIX"]],
  Crypto: [["Bitcoin", "BTC-USD"], ["Ethereum", "ETH-USD"]],
};
const NAMES = Object.fromEntries([...INDICES, ...SECTORS, ...Object.values(MARKETS).flat()].map(([n, s]) => [s, n]));
// [key, name, icon, shown in the phone's bottom bar]. The brief sits under More on a phone.
const TABS = [["home", "Home", '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>', true], ["watchlist", "Watchlist", '<path d="M6 3h12v18l-6-4.5L6 21z"/>', true],
  ["portfolio", "Portfolio", '<path d="M3 7h18v13H3z"/><path d="M8 7V4h8v3M3 12h18"/>', true], ["signals", "Signals", '<path d="M3 17l5-6 4 4 8-10"/><path d="M15 5h5v5"/>', true],
  ["research", "Research", '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/><path d="M8 12.5v-2M10.5 12.5v-4M13 12.5v-3"/>', false],
  ["screener", "Screener", '<path d="M3 5h18l-7 8.5V20l-4-2v-4.5z"/>', false],
  ["backtest", "Backtest lab", '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M7.5 14h9"/>', false],
  ["arka", "Arka AI", '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>', false],
  ["flow", "Money flow", '<path d="M4 17c3-6 5 2 8-4s5-1 8-6"/><path d="M4 21h16"/>', false],
  ["news", "News", '<path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v8a2 2 0 0 1-2 2"/><path d="M8 9h5M8 13h5"/>', false],
  ["oflow", "Order flow", '<path d="M4 20V10M9 20V4M14 20v-7M19 20V8"/><path d="M3 14c4-1 6-6 9-6s4 4 9 2"/>', false],
  ["regime", "Regime", '<path d="M3 20h18"/><path d="M6 16l4-5 3 3 5-7"/><circle cx="18" cy="7" r="1.6"/>', false],
  ["brief", "Daily brief", '<path d="M5 3h11l3 3v15H5z"/><path d="M8 9h8M8 13h8M8 17h5"/>', false],
  ["account", "Account", '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', false],
  ["more", "More", '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>', true]];
const MORE = [];                                            // every section has moved over
// stage 40: the desktop side bar in four groups. The phone's bottom bar keeps its own order (set in the stylesheet).
const NAVG = [["", ["home"]], ["Trade", ["signals", "portfolio", "watchlist"]], ["Markets", ["oflow", "regime", "flow", "news", "brief"]], ["Research", ["research", "screener", "backtest", "arka"]], ["", ["more", "account"]]];

const S = { me: null, tab: "home", q: {}, at: {}, wl: { rows: [], list: "Main", loaded: false, err: "", ...WL.wlDefaults() }, sig: null, sigErr: "", fd: DK.deskDefaults(), md: MD.modelDefaults(), sigTab: "Leaders", mkTab: "India", sort: "order",
            pf: PFV.pfDefaults(), rg: RG.rgDefaults(), qv: 0, hm: HM.homeDefaults(), mf: MF.flowDefaults(), nw: NW.newsDefaults(), sk: SK.stockDefaults(), sc: SC.scanDefaults(), bx: BX.bxDefaults(), aa: AA.aaDefaults(), br: BR.briefDefaults(), deals: null,
            sheet: null, results: null, searching: false };

// ── small helpers ──
const num = (v, d = 2) => (v == null || isNaN(v) ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const sgn = (v, d = 2) => (v == null || isNaN(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), d));
const pc = (v, d = 2) => (v == null || isNaN(v) ? "—" : sgn(v, d) + "%");
const cls = (v) => (v == null || isNaN(v) || v === 0 ? "mu" : v > 0 ? "up" : "dn");
const qty = (v) => (v == null ? "—" : v >= 1e7 ? num(v / 1e7, 2) + " Cr" : v >= 1e5 ? num(v / 1e5, 2) + " L" : num(v, 0));
const frac = (v, d = 1) => pc(v == null ? null : v * 100, d);
const rs = (v, d = 0) => (v == null || isNaN(v) ? "—" : (v < 0 ? "−₹" : "₹") + num(Math.abs(v), d));
const srs = (v, d = 0) => (v == null || isNaN(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + "₹" + num(Math.abs(v), d));
const todayStr = () => { const t = ist(); return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"); };
const nice = (d) => { if (!d) return "no date"; const t = new Date(d + "T00:00:00"); return isNaN(t) ? d : t.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); };
function ist() { const n = new Date(); return new Date(n.getTime() + n.getTimezoneOffset() * 60000 + 330 * 60000); }
function marketOpen() { const t = ist(), m = t.getHours() * 60 + t.getMinutes(); return t.getDay() >= 1 && t.getDay() <= 5 && m >= 555 && m <= 930; }
function spark(pts, prev, w = 68, h = 26, fill = false) {
  const a = (pts || []).filter((v) => v != null);
  if (a.length < 2) return `<svg viewBox="0 0 ${w} ${h}"></svg>`;
  const all = prev != null ? a.concat(prev) : a, lo = Math.min(...all), hi = Math.max(...all), sp = hi - lo || 1;
  const y = (v) => (h - 3 - ((v - lo) / sp) * (h - 6)).toFixed(1), x = (i) => ((i / (a.length - 1)) * w).toFixed(1);
  const up = prev != null ? a[a.length - 1] >= prev : a[a.length - 1] >= a[0], col = up ? "var(--up)" : "var(--dn)";
  const line = a.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const base = prev != null ? `<line x1="0" x2="${w}" y1="${y(prev)}" y2="${y(prev)}" stroke="#4A556A" stroke-dasharray="2 3" stroke-width="1"/>` : "";
  const area = fill ? `<polygon points="0,${h} ${line} ${w},${h}" fill="${col}" opacity=".10"/>` : "";
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${base}${area}<polyline points="${line}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
const icon = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const SEARCH_I = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';

async function api(path, init) {
  const loud = !quietApi.test(path); if (loud) busy(1);
  try { return await api0(path, init); } finally { if (loud) busy(-1); }
}
async function api0(path, init) {
  const r = await fetch(path, { credentials: "same-origin", ...init, headers: { "content-type": "application/json", ...((init || {}).headers || {}) } });
  let data = null;
  try { data = await r.json(); } catch { /* not JSON */ }
  if (r.status === 401 && path !== "/api/login") { S.me = null; renderLogin(); throw new Error("signed out"); }
  if (!r.ok) throw new Error((data && data.error) || "Something went wrong (" + r.status + ").");
  return data;
}

// ── data ──
async function need(symbols) {                             // fetch quotes that are older than 25 seconds, 20 at a time (40 at once ran past the Worker's time limit and the whole batch was lost)
  const now = Date.now(), want = [...new Set(symbols)].filter((s) => s && now - (S.at[s] || 0) > 25000);
  if (!want.length) return;
  want.forEach((s) => (S.at[s] = now));
  for (let i = 0; i < want.length; i += 20) {
    try {
      const d = await api("/api/quotes?s=" + encodeURIComponent(want.slice(i, i + 20).join(",")));
      if (d.live > 0 && !S.live) { S.live = true; const mk = document.querySelector(".mk"); if (mk && !mk.querySelector(".lv")) mk.insertAdjacentHTML("beforeend", '<i class="lv" title="Share and index prices are live from Angel One">Live</i>'); }
      for (const q of d.quotes) S.q[q.sym] = q;
      S.qv++;
    } catch (e) { want.slice(i, i + 20).forEach((s) => { if (!S.q[s]) S.q[s] = { sym: s, ok: false }; S.at[s] = 0; }); }
    paint();
  }
}
async function loadWatchlist() {
  try { const d = await api("/api/watchlist"); S.wl.rows = d.rows; S.wl.lists = d.lists; S.wl.err = ""; if (S.wl.list !== "Arka desk" && !lists().includes(S.wl.list)) S.wl.list = lists()[0] || "Main"; }
  catch (e) { if (e.message !== "signed out") S.wl.err = e.message; }
  S.wl.loaded = true; S.wl.ver = (S.wl.ver || 0) + 1; paint(); refresh(); if (S.tab === "watchlist") WL.load();
}
async function loadSignals() {
  try { S.sig = await api("/api/signals"); S.sigErr = ""; } catch (e) { if (e.message !== "signed out") S.sigErr = e.message; }
  paint();
}
const isAdmin = () => !!(S.me && S.me.role === "admin");
async function loadPortfolio() {
  if (!isAdmin()) return;
  try { const d = await api("/api/portfolio"); Object.assign(S.pf, d, { err: "" }); S.pf.ver++; }
  catch (e) { if (e.message !== "signed out") S.pf.err = e.message; }
  S.pf.loaded = true; paint(); refresh(); PFV.loadHistory();
}
async function loadDeals() { if (S.deals) return; try { S.deals = (await api("/api/deals")).deals; } catch { S.deals = []; } paint(); }
const lists = () => [...new Set([...S.wl.rows.map((r) => r.list), ...(S.wl.extra || [])])];
const myList = () => (S.wl.list === "Arka desk" ? "Main" : S.wl.list);     // on the desk list, adding and notes go to your own Main list
const mine = () => S.wl.rows.filter((r) => r.list === myList()).map((r) => r.sym);
const inList = (sym) => S.wl.rows.some((r) => r.sym === sym && r.list === myList());
function pageSymbols() {
  const wl = mine();
  if (S.tab === "home") return [...HM.N50, ...S.pf.lots.map((l) => l.sym), ...wl.slice(0, 7)];
  if (S.tab === "watchlist") return [...WL.symbols(), "^NSEI"];
  if (S.tab === "portfolio") return [...new Set(S.pf.lots.map((l) => l.sym)), ...wl.slice(0, 12)];
  if (S.tab === "news") return [...new Set([...S.wl.rows.map((r) => r.sym), ...S.pf.lots.map((l) => l.sym)])].slice(0, 120);
  if (S.tab === "research") return [...new Set([...(() => { try { return JSON.parse(localStorage.getItem("arka_recent") || "[]"); } catch { return []; } })(), ...S.pf.lots.map((l) => l.sym), ...wl])].slice(0, 40);
  if (S.tab === "signals") return MD.liveCore();
  if (S.tab === "s") return [S.sk.sym, ...(S.sk.code === "RV" ? [] : [])].filter(Boolean);
  return wl.slice(0, 12);
}
const refresh = () => { need([...pageSymbols(), ...STRIP.map((x) => x[1])]); if (S.tab === "home") HM.loadHome(); };

// ── pieces ──
const qOf = (s) => S.q[s];
function stockRow(sym, opts = {}) {
  const q = qOf(sym), name = opts.name || (q && q.name) || NAMES[sym] || "";
  const z = !q ? '<b class="sk">0000.00</b><small class="sk">+0.00%</small>' : !q.ok ? '<b class="mu">—</b><small class="mu">no price</small>'
    : `<b>${num(q.price)}</b><small class="${cls(q.pct)}">${opts.wide ? sgn(q.chg) + " (" + pc(q.pct) + ")" : pc(q.pct)}</small>`;
  const x = opts.remove ? `<span class="x" data-act="remove" data-s="${esc(sym)}" title="Remove from this list">✕</span>` : "";
  const w = opts.remove ? S.wl.rows.find((r) => r.sym === sym && r.list === S.wl.list) : null;
  const hit = w && q && q.ok && ((w.above && q.price >= w.above) || (w.below && q.price <= w.below));
  const badge = (hit ? ' <span class="chip a">Alert hit</span>' : "") + (w && w.note ? ' <span class="pen" title="' + esc(w.note) + '">✎</span>' : "");
  return `<button class="row ${opts.remove ? "wl" : ""}" data-sym="${esc(sym)}"><span class="a"><b>${esc(opts.title || sym)}${badge}</b>${name && name !== (opts.title || sym) ? `<small>${esc(name)}</small>` : ""}</span>
    ${spark(q && q.spark, q && q.prev)}<span class="z">${z}</span>${x}</button>`;
}
function rail() {                                           // desktop: the watchlist stays next to every page
  const wl = mine();
  const body = !S.wl.loaded ? '<div class="note">Loading your watchlist…</div>' : S.wl.err ? `<div class="note">${esc(S.wl.err)}</div>`
    : !wl.length ? '<div class="empty"><b>No stocks yet</b>Search a stock above and add it to your watchlist.</div>' : wl.slice(0, 12).map((s) => stockRow(s)).join("");
  return `<aside class="rail-box only-d"><h2>Watchlist <a href="#/watchlist">Open</a></h2><div class="card">${body}</div></aside>`;
}

// ── pages ──
function modelOrders() {                                    // tonight's signals from both Arka Model books
  const d = S.md.d, out = []; if (!d) return out;
  for (const [k, act] of [["long", "Buy"], ["short", "Short"]]) { const B = d.books[k], by = Object.fromEntries(B.ranked.map((r) => [r.sym, r]));
    for (const s of B.picks) out.push({ book: k === "long" ? "Model long" : "Model short", act, sym: s, ref: by[s] ? by[s].close : null, stop: by[s] ? by[s].stop : null, rank: by[s] ? by[s].rank : null, test: B.status !== "live" }); }
  return out;
}
function orders() {
  if (S.md.d === undefined) return null;
  return modelOrders().map((o) => [o.act, o.act === "Buy" ? "g" : "r", o.sym, `Arka Model · rank ${o.rank ?? "—"}` + (o.stop ? " · stop " + num(o.stop) : "") + (o.test ? " · in test" : "")]);
}
const ordersOf = () => modelOrders();
function ordersCard(short) {
  const o = orders();
  if (!o) return `<div class="card"><div class="note">Loading…</div></div>`;
  const body = o.length ? o.slice(0, short ? 4 : 99).map(([a, c, sym, why]) => `<div class="order"><span class="chip ${c}">${a}</span><div><b>${esc(sym)}</b><small>${esc(why)}</small></div></div>`).join("")
    + (short && o.length > 4 ? `<div class="note">and ${o.length - 4} more</div>` : "")
    : `<div class="empty"><b>No trade for the next open</b>${S.md.d ? `Model run on the close of ${esc(S.md.d.asof)}: nothing cleared the rules. Regime: ${esc(S.md.d.market.regime)}.` : "The Arka Model has not run yet."}</div>`;
  return `<div class="card">${body}</div>`;
}
function more() {
  return `<div><div class="hd"><div><h1>More</h1></div></div>
    <div class="links only-m" style="margin-bottom:10px"><a class="link" href="#/research"><b>Research</b><small>Chart, financials, valuation and filings for any stock.</small></a><a class="link" href="#/screener"><b>Screener</b><small>Describe a setup, scan the market, test it on the past.</small></a><a class="link" href="#/backtest"><b>Backtest lab</b><small>Write a setup in plain words and test it on years of prices.</small></a><a class="link" href="#/arka"><b>Arka AI</b><small>Zones, levels and a trade plan checked against your own playbook.</small></a><a class="link" href="#/news"><b>News desk</b><small>Market wire, your stocks and exchange filings.</small></a><a class="link" href="#/flow"><b>Money flow</b><small>Sector rotation: where to be, and when.</small></a><a class="link" href="#/regime"><b>Market regime</b><small>Trend, breadth and volatility: how hard to push today.</small></a>
      <a class="link" href="#/brief"><b>Daily brief</b><small>What happened overnight and what can move stocks today.</small></a><a class="link" href="#/account"><b>Account</b><small>Profile, display, chart settings and this device.</small></a></div>
    ${MORE.length ? `<h2 style="margin-top:8px">Still in the classic app <span>opens in a new tab</span></h2>
    <div class="links">${MORE.map(([t, d]) => `<a class="link" href="${CLASSIC}" target="_blank" rel="noopener"><b>${t}</b><small>${d}</small></a>`).join("")}</div>` : ""}
    <h2>Account <a href="#/account">Open</a></h2><div class="card pad"><div style="margin-bottom:12px">Signed in as <b>${esc(AC.displayName())}</b> <span class="chip">${esc(S.me.role)}</span></div><button class="btn" data-act="logout">Sign out</button></div></div>`;
}
const PAGES = { oflow: OF.page, home: HM.page, watchlist: WL.page, portfolio: PFV.page, regime: RG.page, flow: MF.page, news: NW.page, s: SK.page, research: SK.landing, signals: DK.page, screener: SC.page, backtest: BX.page, arka: AA.page, brief: BR.page, account: AC.page, more };

// ── stage 64: the market strip, the collapsible side bar, the loading line ──
const STRIP = [["NIFTY 50", "^NSEI"], ["BANK NIFTY", "^NSEBANK"], ["India VIX", "^INDIAVIX"]];
const navMini = () => { try { return localStorage.getItem("arka_nav") === "mini"; } catch { return false; } };
function toggleNav() { const m = !navMini(); try { localStorage.setItem("arka_nav", m ? "mini" : "full"); } catch { /* private mode */ } const sh = document.querySelector(".shell"); if (sh) sh.classList.toggle("navmini", m); setTimeout(() => window.dispatchEvent(new Event("resize")), 220); }
const stripLast = {};
function stripHtml() {
  return STRIP.map(([n, sym]) => { const a = S.q[sym], h = S.hm.ov && S.hm.ov[sym], q = a && a.ok ? a : h && h.ok ? h : a;
    const ok = q && q.ok && q.price > 0, pct = ok ? (q.pct ?? q.chg ?? null) : null;
    return `<div class="mx" data-sx="${sym}" title="${n}${ok && q.live ? " · live" : ""}"><span>${n}</span><b>${ok ? num(q.price) : '<i class="sk" style="min-width:58px;height:12px"></i>'}</b>${ok ? `<small class="${cls(pct)}">${pc(pct)}</small>` : ""}</div>`; }).join("");
}
function paintStrip() {
  const el = $("#mstrip"); if (!el) return;
  const before = {}; STRIP.forEach(([, sym]) => { const a = S.q[sym], h = S.hm.ov && S.hm.ov[sym], q = a && a.ok ? a : h; before[sym] = q && q.ok ? q.price : null; });
  el.innerHTML = stripHtml();
  STRIP.forEach(([, sym]) => { const v = before[sym]; if (v != null && stripLast[sym] != null && v !== stripLast[sym]) { const x = el.querySelector(`[data-sx="${sym}"]`); if (x) x.classList.add("flash"); } stripLast[sym] = v; });
}
let busyN = 0, busyT = 0;
const quietApi = /^\/api\/(angel|quotes|alerts|tape|symbols|me\b)/;          // background polling never shows the loading line
function busy(d) { busyN = Math.max(0, busyN + d); clearTimeout(busyT); if (busyN) busyT = setTimeout(() => document.body.classList.add("busy"), 180); else document.body.classList.remove("busy"); }

// ── painting ──
function renderShell() {
  SY.load();                                                // stage 66: fetch the NSE list once after sign-in (a copy is kept on this device)
  const open = marketOpen();
  $("#app").innerHTML = `<div class="shell${navMini() ? " navmini" : ""}"><div id="busy" aria-hidden="true"></div>
    <header class="top"><a class="brand" href="#/home"><img src="/icon-180.png" alt="">ARKA <i>TRADES</i></a>
      <div class="field only-d"><svg viewBox="0 0 24 24">${SEARCH_I}</svg><input id="q" placeholder="Search, or a share and a command: sbin flow" aria-label="Search a stock" autocomplete="off" spellcheck="false"><span class="kbd" aria-hidden="true"><kbd>/</kbd></span><div id="drop"></div></div>
      <div class="mstrip only-d" id="mstrip" aria-label="Indices">${stripHtml()}</div>
      <span class="sp"></span><span class="mk ${open ? "on" : ""}"><b></b><span class="mkl"><em>Market </em>${open ? "open" : "closed"}</span>${S.live ? '<i class="lv" title="Share and index prices are live from Angel One">Live</i>' : ""}</span>
      ${AL.bell()}<button class="ib only-m" data-act="search" aria-label="Search">${icon(SEARCH_I)}</button></header>
    <div id="msearch"></div><main id="main"></main>
    <nav class="nav"><a class="brand only-d" href="#/home"><img src="/icon-180.png" alt="">ARKA <i>TRADES</i></a>
      ${NAVG.map(([g, keys]) => (g ? `<div class="navg">${g}</div>` : "") + keys.filter((k) => k !== "portfolio" || isAdmin()).map((k) => { const [, n, d, mob] = TABS.find((t) => t[0] === k); return `<a href="#/${k}" data-tab="${k}" data-tip="${n}"${mob ? "" : ' class="only-d"'}>${icon(d)}<span>${n}</span></a>`; }).join("")).join("")}
      <button class="navx only-d" data-act="navmini" aria-label="Collapse or expand the side bar" title="Collapse or expand the side bar ( [ )"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg><span>Collapse</span><kbd>[</kbd></button>
      <div class="who">Signed in as <b>${esc(AC.displayName())}</b><br>New app · stage 70.1</div></nav></div>`;
}
function paint() {
  const main = $("#main"); if (!main || !S.me) return;
  const phoneTab = TABS.some(([k, , , mob]) => k === S.tab && mob) ? S.tab : "more";      // the brief lights up More on a phone
  document.querySelectorAll(".nav a[data-tab]").forEach((a) => { a.classList.toggle("on", a.dataset.tab === (S.tab === "s" ? "research" : S.tab)); a.classList.toggle("onm", a.dataset.tab === phoneTab); });
  const withRail = !["home", "watchlist", "more", "brief", "portfolio", "oflow", "regime", "flow", "news", "s", "research", "signals", "screener", "backtest", "arka", "account"].includes(S.tab);
  const ae = document.activeElement;                       // typing in a Portfolio box: leave the page alone so the cursor stays put
  if (ae && main.contains(ae) && ((ae.dataset.pf && ae.tagName === "INPUT") || (ae.dataset.fd && ae.tagName === "INPUT") || (ae.dataset.md && ae.tagName === "INPUT" && ae.type !== "checkbox") || (ae.form && ae.form.dataset && ae.form.dataset.mdfill) || (ae.dataset.sc && /INPUT|TEXTAREA/.test(ae.tagName)) || (ae.dataset.bx && /INPUT|TEXTAREA/.test(ae.tagName)) || (ae.dataset.aa && /INPUT|TEXTAREA/.test(ae.tagName)) || (S.tab === "account" && /INPUT|TEXTAREA/.test(ae.tagName)) || (S.tab === "portfolio" && /INPUT|TEXTAREA/.test(ae.tagName) && ae.closest("form"))) && !/range|checkbox|file/.test(ae.type)) { if (S.sheet && !typingInSheet()) paintSheet(); return; }
  const keep = ae && main.contains(ae) && ae.dataset && (ae.dataset.nw || ae.dataset.rs === "find" || ae.dataset.wl === "q") ? [ae.dataset.nw ? "nw" : ae.dataset.wl ? "wl" : "rs", ae.dataset.nw || ae.dataset.wl || ae.dataset.rs, ae.selectionStart, ae.selectionEnd] : null;
  const fresh = !!S.enter, ent = S.enter || main.classList.contains("enter"); if (S.enter && main.classList.contains("enter")) { main.classList.remove("enter"); void main.offsetWidth; }      // restart the entrance when the page changes again mid-way
  main.className = (withRail ? "rail" : ["home", "portfolio", "oflow", "regime", "flow", "news", "s", "signals", "screener", "backtest", "arka"].includes(S.tab) ? "wide" : "") + (ent ? " enter" : ""); S.enter = false;
  if (!main.dataset.ae) { main.dataset.ae = "1"; main.addEventListener("animationend", (e) => { if (e.target === main) main.classList.remove("enter"); }); }
  paintStrip();
  const y = window.scrollY;
  const newsSide = (S.tab === "home" || S.tab === "watchlist") && innerWidth >= 1280, showNews = newsSide && railPref();      // stage 65: the stock page has news in its own side panel
  if (newsSide) {                                         // Home and the stock page on a wide screen: the news panel on the right (Streamlit's news rail)
    let wrap = main.querySelector(":scope > .nr-wrap");
    if (!wrap || wrap.dataset.show !== String(showNews)) { main.innerHTML = `<div class="nr-wrap${showNews ? " on" : ""}" data-show="${showNews}">${showNews ? "" : '<button class="nr-show" data-act="nrshow" title="Show the news panel"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v8a2 2 0 0 1-2 2"/><path d="M8 9h5M8 13h5"/></svg>Show news</button>'}<div id="nr-main"></div>${showNews ? '<aside id="nr-rail"></aside>' : ""}</div>`; wrap = main.firstElementChild; }
    main.dataset.pg = "news-wrap";                         // the wrap is not a page: the next page after it is drawn fresh
    const pm = wrap.querySelector("#nr-main");
    if (S.tab === "s") SK.paintInto(pm); else put(pm, S.tab, PAGES[S.tab](), fresh);
    if (showNews) { const rl = wrap.querySelector("#nr-rail"), rh = NW.rail(S.tab === "s" ? S.sk.sym : "", S.tab === "s" && S.nw.rmode === "SECURITY" ? SK.newsFor(S.sk.sym) : null); if (rl.dataset.pg === "rail") morph(rl, rh); else { rl.innerHTML = rh; rl.dataset.pg = "rail"; } }
  } else if (S.tab === "s") { SK.paintInto(main); main.dataset.pg = "s"; } else put(main, S.tab, PAGES[S.tab]() + (withRail ? rail() : ""), fresh);
  window.scrollTo(0, y);
  if (keep) { const el = main.querySelector(`[data-${keep[0]}="${keep[1]}"]`); if (el) { el.focus(); try { el.setSelectionRange(keep[2], keep[3]); } catch { /* not a text box */ } } }
  if (S.sheet && !typingInSheet()) paintSheet();
}
// Stage 67: the page on screen and a repaint of the same page are compared and only the differences change (dom.js), so hover, focus, scroll
// inside panels, open sections and the charts stay as they are. A new page, or the first paint after a change of page, is drawn fresh.
function put(el, key, html, fresh) { if (!fresh && el.dataset.pg === key) morph(el, html); else { el.innerHTML = html; el.dataset.pg = key; } }
const railPref = () => { try { return localStorage.getItem("arka_news_rail") !== "off"; } catch { return true; } };
const typingInSheet = () => { const a = document.activeElement; return !!(a && $("#sheet").contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)); };
function route() {
  if (S.results) endSearch();
  const parts = (location.hash.replace(/^#\/?/, "") || "home").split("/"), t = parts[0];
  if (t === "markets") { history.replaceState(null, "", "#/home"); S.tab = "home"; paint(); refresh(); setTimeout(() => { const el = document.getElementById("hm-world"); if (el) el.scrollIntoView(); }, 60); return; }   // the old Markets page: everything it showed is in Home's World section
  S.tab = PAGES[t] ? t : "home";
  if (S.tab === "portfolio" && !isAdmin()) { history.replaceState(null, "", "#/home"); S.tab = "home"; }      // stage 48: the Portfolio holds the desk's real positions; members do not get it
  if (S.tab === "s") { const sym = decodeURIComponent(parts[1] || "").toUpperCase().replace(/[^A-Z0-9&._-]/g, "");
    if (!sym) { location.hash = "#/home"; return; } SK.open(sym, (parts[2] || "").toUpperCase()); }
  window.scrollTo(0, 0); S.enter = true; paint(); refresh();
  if (S.tab === "brief" && S.br.data !== undefined && Date.now() - (S.br.at || 0) > 90000) BR.load(S.br.day);
  if (S.tab === "regime") RG.loadRegime();
  if (S.tab === "flow") MF.loadFlow();
  if (S.tab === "news") NW.loadNews();
  if (S.tab === "watchlist" && S.wl.loaded) WL.load();
  if (S.tab === "signals") DK.load();
  if (S.tab === "screener") SC.load();
  if (S.tab === "oflow" && parts[1]) { const sym = decodeURIComponent(parts[1]).toUpperCase().replace(/[^A-Z0-9&_-]/g, ""); history.replaceState(null, "", "#/oflow"); if (sym) OF.open(sym); }      // stage 65: "Order flow" from a stock page opens that share
  if (S.tab === "arka") AA.open(decodeURIComponent(parts[1] || "").toUpperCase().replace(/[^A-Z0-9&._^-]/g, ""));
}

// ── stock sheet ──
async function openSheet(sym) {
  S.sheet = { sym, d: null, range: "day", err: "" }; paintSheet();
  if (S.pf.lots.some((l) => l.sym === sym)) need(S.pf.lots.map((l) => l.sym));          // a holding: its weight needs every holding's price
  try { const d = await api("/api/stock?s=" + encodeURIComponent(sym)); if (S.sheet && S.sheet.sym === sym) { S.sheet.d = d; if (d.ok) S.q[sym] = { ...(S.q[sym] || {}), ...d }; } }
  catch (e) { if (S.sheet && S.sheet.sym === sym) S.sheet.err = e.message; }
  paintSheet();
}
function closeSheet() { S.sheet = null; $("#sheet").innerHTML = ""; }
function field(label, name, value, attrs = "") { return `<label class="f"><span>${label}</span><input name="${name}" value="${esc(value ?? "")}" ${attrs}></label>`; }
function buyForm() {
  $("#sheet").innerHTML = `<div class="scrim" data-act="close"></div><section class="sheet" role="dialog" aria-label="Add a buy"><div class="grab"></div>
    <div class="hd"><div><h1>Add a buy</h1><small>A purchase you made, so the app can track its profit.</small></div><button class="ib" data-act="close" aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></div>
    <form id="buy" class="form">${field("Stock (NSE ticker)", "sym", S.sheet.sym || "", 'placeholder="TCS or a company name" autocomplete="off" data-pick="stock" required')}
      <div class="g2">${field("Shares", "qty", "", 'inputmode="decimal" placeholder="10" required')}${field("Price paid (₹)", "price", "", 'inputmode="decimal" placeholder="3000" required')}</div>
      ${field("Buy date", "date", todayStr(), 'type="date" max="' + todayStr() + '"')}${field("Note (optional)", "note", "", 'placeholder="Why you bought it" maxlength="200"')}
      ${S.pf.can_book ? `<label class="f"><span>Book (optional)</span><input name="book" list="buy-books" value="${esc(S.pf.book !== "All books" ? S.pf.book : "Main")}" maxlength="24"><datalist id="buy-books">${PFV.books().map((b) => `<option>${esc(b)}</option>`).join("")}</datalist></label>` : ""}
      <div class="err"></div><button class="btn pri full" type="submit">Save buy</button></form></section>`;
}
function watchBlock(sym) {                                 // note, price alerts and moving between lists, for a stock in the open list
  const w = S.wl.rows.find((r) => r.sym === sym && r.list === myList()); if (!w) return "";
  const others = lists().filter((l) => l !== myList());
  return `<h2>Note and price alerts</h2><form id="wmeta" class="form" data-s="${esc(sym)}">${field("Note", "note", w.note || "", 'placeholder="Why it is on your list" maxlength="200"')}
    <div class="g2">${field("Alert above (₹)", "above", w.above ?? "", 'inputmode="decimal" placeholder="none"')}${field("Alert below (₹)", "below", w.below ?? "", 'inputmode="decimal" placeholder="none"')}</div>
    ${others.length ? `<label class="f"><span>Move to another list</span><select name="to"><option value="">Keep in ${esc(myList())}</option>${others.map((l) => `<option>${esc(l)}</option>`).join("")}</select></label>` : ""}
    <div class="err"></div><button class="btn full" type="submit">Save</button></form>`;
}
function paintSheet() {
  const sh = S.sheet; if (!sh) return;
  if (sh.form === "buy") return buyForm();
  const q = (sh.d && sh.d.ok ? sh.d : qOf(sh.sym)) || {}, d = sh.d || {};
  const isStock = !/[\^=.]|-USD$/.test(sh.sym);
  const title = NAMES[sh.sym] || sh.sym, name = NAMES[sh.sym] ? "" : q.name || "";
  const band = (lo, hi, v, lab) => (lo == null || hi == null || v == null || hi <= lo ? "" :
    `<div class="rg"><div class="l"><span>${lab}</span><b>${num(lo)} to ${num(hi)}</b></div><div class="t"><i style="left:${Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)).toFixed(1)}%"></i></div></div>`);
  const chart = sh.range === "day" ? spark(q.spark, q.prev, 400, 150, true) : spark(d.year, null, 400, 150, true);
  const trend = d.trend === "up" ? '<b class="up">Uptrend</b>' : d.trend === "down" ? '<b class="dn">Downtrend</b>' : d.trend === "side" ? "<b>Sideways</b>" : "<b>—</b>";
  const stat = (l, v) => `<div><span>${l}</span>${v}</div>`;
  const stats = sh.d ? `<div class="stats">${stat("1 week", `<b class="${cls(d.r1w)}">${pc(d.r1w, 1)}</b>`)}${stat("1 month", `<b class="${cls(d.r1m)}">${pc(d.r1m, 1)}</b>`)}${stat("3 months", `<b class="${cls(d.r3m)}">${pc(d.r3m, 1)}</b>`)}
      ${stat("1 year", `<b class="${cls(d.r1y)}">${pc(d.r1y, 1)}</b>`)}${stat("Trend", trend)}${stat("Volume today", `<b>${qty(q.vol)}</b>`)}</div>`
    : sh.err ? `<div class="note">${esc(sh.err)}</div>` : '<div class="note">Loading numbers…</div>';
  const has = inList(sh.sym), wlx = isStock && S.tab === "watchlist" ? WL.sheetBlocks(sh.sym) : null;
  const acts = isStock ? `<div class="acts"><button class="btn ${has ? "red" : "pri"}" data-act="${has ? "remove" : "add"}" data-s="${esc(sh.sym)}">${has ? "Remove" : "Add to watchlist"}</button>
      ${isAdmin() ? `<button class="btn" data-act="buyform" data-s="${esc(sh.sym)}">Add a buy</button>` : ""}</div><a class="btn full stockpage" href="#/s/${encodeURIComponent(sh.sym)}" data-act="close">Open the stock page · chart and full research</a><a class="btn full stockpage" href="#/arka/${encodeURIComponent(sh.sym)}" data-act="close">Arka AI analysis</a>` : "";
  $("#sheet").innerHTML = `<div class="scrim" data-act="close"></div><section class="sheet" role="dialog" aria-label="${esc(title)}"><div class="grab"></div>
    <div class="hd"><div><h1>${esc(title)}</h1><small>${esc(name)}</small></div><button class="ib" data-act="close" aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></div>
    <div class="px">${q.price != null ? num(q.price) : '<span class="sk">0000.00</span>'}<small class="${cls(q.pct)}">${q.price != null ? sgn(q.chg) + " (" + pc(q.pct) + ")" : ""}</small></div>
    <div class="chart">${chart}</div>
    <div class="seg"><button class="${sh.range === "day" ? "on" : ""}" data-act="range" data-v="day">Today</button><button class="${sh.range === "year" ? "on" : ""}" data-act="range" data-v="year">1 year</button></div>
    ${band(q.low, q.high, q.price, "Today's range")}${band(q.lo52, q.hi52, q.price, "52-week range")}${wlx ? wlx.stats : stats}${acts}${wlx ? wlx.more : ""}${isStock ? PFV.positionBlock(sh.sym) + watchBlock(sh.sym) : ""}</section>`;
  if (sh.keep != null) { $(".sheet").scrollTop = sh.keep; sh.keep = null; }
}

// ── search ──
let searchTimer = 0, searchSeq = 0;
function paintDrop() {
  const el = (S.searching && $("#mdrop")) || $("#drop") || $("#mdrop"); if (!el) return;   // stage 68 fix: on a phone the list goes under the phone search box (it went into the hidden desktop one)
  const r = S.results;
  const pg = S.pageHits || [];                          // stage 64: pages match too, so the box doubles as a quick way to jump anywhere
  const cm = S.cmds || [], strong = r && r[0] && r[0].v >= 760 && !(cm[0] && cm[0].h && cm[0].h.s === r[0].s), cmH = cm.length ? `<div class="dh">${cm[0].help ? "Commands" : "Do"}</div>${cm.map(cmdHtml).join("")}` : "";
  const qa = r && r.length && !cm.length && r[0].v >= 820 ? `<div class="dqa" aria-label="Quick actions for ${esc(r[0].s)}">${[["flow", "Order flow"], ["ai", "Arka AI"], ["watch", "+ Watchlist"], ["note", "Alerts"]].map(([k, l]) => `<button data-act="cmd" data-v="${k}" data-s="${esc(r[0].s)}">${l}</button>`).join("")}</div>` : "";
  const inner = r == null ? "" : `${!strong ? cmH : ""}${pg.length ? `<div class="dh">Pages</div>${pg.map(([k, n, d]) => `<a class="dpg" href="#/${k}" role="option">${icon(d)}<b>${esc(n)}</b><small>Go to page</small></a>`).join("")}${r.length ? '<div class="dh">Stocks</div>' : ""}` : ""}${r.length ? r.map((x, i) => `<button class="dsy" data-sym="${esc(x.s)}" data-fromsearch="1" role="option">${SY.rowHtml(x, S.sq || "")}</button>${i === 0 ? qa : ""}`).join("") + (strong ? cmH : "") : pg.length || cm.length ? (strong ? cmH : "")
    : SY.ready() ? `<div class="mu">Nothing on NSE matches “${esc(S.sq || "")}”. Try the ticker or the first word of the company name.</div>` : S.backup ? (S.bkWait ? '<div class="mu">Searching…</div>' : `<div class="mu">No match in the backup search for “${esc(S.sq || "")}”.</div>`) : '<div class="mu">Loading the NSE list…</div>'}${S.backup && !SY.ready() ? '<div class="mu dbk">The full NSE list could not load, so this is the backup search: main-board shares only, a little slower.</div>' : ""}`;
  const box = el.querySelector(".drop");                    // stage 70 fix: the open list is updated in place, so it does not flash (re-run its opening animation) on every key
  if (r == null) el.innerHTML = ""; else if (box) box.innerHTML = inner; else el.innerHTML = `<div class="drop" role="listbox">${inner}</div>`;
  const first = el.querySelector(".drop a, .drop button"); if (first) first.classList.add("act");      // Enter opens the first match
}
// ── stage 68: the search box is also a command bar, as in Koyfin and Bloomberg: a share and what to do with it ("sbin flow", "add tcs", "infy val") ──
const CMDS = [["flow", /^(of|flow|orderflow|footprint|tape|depth)$/i, "Order flow", "M4 20V10M9 20V4M14 20v-7M19 20v-4", false, "flow"], ["ai", /^(ai|arka|analyse|analyze)$/i, "Arka AI analysis", "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", false, "ai"],
  ["watch", /^(add|watch|wl|\+)$/i, "Add to watchlist", "M12 5v14M5 12h14", false, "add"], ["note", /^(alert|alerts|note|notes)$/i, "Note and alerts", "M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4", false, "alert"],
  ["buy", /^buy$/i, "Add a buy", "M3 3h2l2 12h12l2-8H7", true, "buy"], ["chart", /^(chart|stock|s)$/i, "Stock page", "M3 17l5-6 4 3 4-7 5 5", false, "chart"]];
function parseCmd(q) {                                       // -> { c: command row, code, rest } when the words hold a command, else null
  const t = q.trim().split(/\s+/); if (t.length < 2) return null;
  for (const c of CMDS) { if (c[4] && !isAdmin()) continue; if (c[1].test(t[0])) return { c, rest: t.slice(1).join(" ") }; if (c[1].test(t[t.length - 1])) return { c, rest: t.slice(0, -1).join(" ") }; }
  const lc = resolveCode(t[t.length - 1]); if (lc) return { code: lc, rest: t.slice(0, -1).join(" ") };
  const fc = resolveCode(t[0]); if (fc) return { code: fc, rest: t.slice(1).join(" ") };
  return null;
}
function cmdRows(q) {                                         // the action rows for what was typed
  if (/^(\?|help|commands?)$/i.test(q.trim())) return CMDS.filter((c) => !c[4] || isAdmin()).map((c) => ({ help: true, c }))      // a share's research screens answer to their codes too ("infy val", "sbin news")
    .concat([{ help: true, c: [0, 0, "Research screens", "M4 19V5h16v14zM8 15V11M12 15V8M16 15v-2", 0, "val"], more: "news, fa, dvd, tech, seas…" }]);
  const P = parseCmd(q); if (!P) return [];
  const h = SY.find(P.rest, { limit: 1 })[0]; if (!h || h.v < 700) return [];
  return [{ c: P.c, code: P.code, h }];
}
const cmdIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
function cmdHtml(r) {
  if (r.help) return `<div class="dcm hlp">${cmdIcon(r.c[3])}<b>${esc(r.c[2])}</b><small>for example <kbd>sbin ${esc(r.c[5])}</kbd>${r.more ? ", also " + esc(r.more) : ""}</small></div>`;
  const label = r.code ? `${(FN[r.code] || {}).name || r.code}` : r.c[2];
  return `<button class="dcm" data-act="cmd" data-v="${r.code ? "code" : r.c[0]}" data-s="${esc(r.h.s)}"${r.code ? ` data-code="${esc(r.code)}"` : ""} role="option">${cmdIcon(r.code ? "M4 19V5h16v14zM8 15V11M12 15V8M16 15v-2" : r.c[3])}<b>${esc(label)}</b><small>${esc(r.h.s)}${r.h.n ? " · " + esc(r.h.n) : ""}${r.code ? " · research " + esc(r.code) : ""}</small><kbd>Enter</kbd></button>`;
}
export function runCmd(k, sym, code) {
  sym = String(sym || "").toUpperCase(); if (!sym) return; endSearch(); const enc = encodeURIComponent(sym);
  if (k === "flow") location.hash = "#/oflow/" + enc;
  else if (k === "ai") location.hash = "#/arka/" + enc;
  else if (k === "watch") addStock(sym);
  else if (k === "note") openSheet(sym);
  else if (k === "buy" && isAdmin()) { S.sheet = { form: "buy", sym }; paintSheet(); const i = $("#buy input[name=qty]"); if (i) i.focus(); }
  else if (k === "code" && code) location.hash = `#/s/${enc}/${encodeURIComponent(code)}`;
  else location.hash = "#/s/" + enc;
}
function onSearch(v) {                                     // stage 66: matched in the browser against every NSE symbol and company name, as you type
  clearTimeout(searchTimer); S.sq = v.trim();
  if (!S.sq) { S.results = null; S.pageHits = []; paintDrop(); return; }
  const lv = S.sq.toLowerCase(); S.pageHits = lv.length < 2 ? [] : TABS.filter(([k, n]) => k !== "more" && (k !== "portfolio" || isAdmin()) && (n.toLowerCase().startsWith(lv) || n.toLowerCase().split(" ").some((w) => w.startsWith(lv)))).slice(0, 4);
  if (!SY.ready()) {                                          // stage 70 fix: wait for the list, or use the backup search when it cannot load
    const seq = ++searchSeq, q = S.sq;
    SY.load().then((ok) => {
      if (seq !== searchSeq || S.sq !== q) return; if (ok) return onSearch(v);
      clearTimeout(searchTimer); searchTimer = setTimeout(() => SY.remote(q).then((rows) => { if (seq === searchSeq && S.sq === q) { S.results = rows; S.backup = true; S.bkWait = false; paintDrop(); } })
        .catch(() => { if (seq === searchSeq && S.sq === q) { S.results = []; S.backup = true; S.bkWait = false; paintDrop(); } }), 220);
    });
    if (SY.failed()) { if (!(S.backup && S.results && S.results.length)) { S.results = []; S.backup = true; S.bkWait = true; } return paintDrop(); }   // keep the last matches on screen until the new ones arrive
  }
  S.backup = false;
  S.cmds = SY.ready() ? cmdRows(S.sq) : [];
  S.results = S.cmds.length && S.cmds[0].help ? [] : SY.find(S.sq, { limit: S.pageHits.length ? 6 : 8 });
  if (SY.ready() && !S.cmds.length && !S.results.length && /\s/.test(S.sq)) {     // stage 70 fix: half-typed command ("sbin fl"): keep showing the share, not "nothing matches"
    let head = S.sq; while (!S.results.length && /\s/.test(head)) { head = head.replace(/\s+\S*$/, ""); S.results = SY.find(head, { limit: S.pageHits.length ? 6 : 8 }); }
  }
  paintDrop();
}
function toggleMobileSearch(on) {
  S.searching = on; S.results = null;
  $("#msearch").innerHTML = on ? `<div style="padding:4px 16px 8px"><div class="field"><svg viewBox="0 0 24 24">${SEARCH_I}</svg><input id="mq" placeholder="A stock, or a stock and a command: sbin flow" autocomplete="off" spellcheck="false"><div id="mdrop"></div></div></div>` : "";
  if (on) $("#mq").focus();
}
function dropMove(dir) {                                   // arrow keys walk the results, Enter opens the highlighted one
  const items = [...document.querySelectorAll(".drop a, .drop button:not(.dqa button)")]; if (!items.length) return false;   // stage 68: the quick-action pills are for a tap; arrows walk shares and actions
  let i = items.findIndex((x) => x.classList.contains("act")); if (i >= 0) items[i].classList.remove("act");
  i = dir === 0 ? Math.max(i, 0) : (i + dir + items.length) % items.length; items[i].classList.add("act"); items[i].scrollIntoView({ block: "nearest" });
  if (dir === 0) items[i].click(); return true;
}
function endSearch() { S.results = null; S.pageHits = []; S.cmds = []; S.backup = false; paintDrop(); const q = $("#q"); if (q) q.value = ""; if (S.searching) toggleMobileSearch(false); }

// ── watchlist changes ──
let toastTimer = 0;
function toast(text, undo) {
  clearTimeout(toastTimer);
  $("#toast").innerHTML = `<div class="toast"><span>${esc(text)}</span>${undo ? '<button data-act="undo">Undo</button>' : ""}</div>`;
  S.undo = undo || null; toastTimer = setTimeout(() => ($("#toast").innerHTML = ""), undo ? 7000 : 2600);
}
async function addStock(sym, quiet) {
  if (inList(sym)) return;
  const list = myList();
  S.wl.rows.push({ sym, list, note: "" }); S.wl.ver = (S.wl.ver || 0) + 1; paint(); need([sym]);
  try { await api("/api/watchlist", { method: "POST", body: JSON.stringify({ sym, list }) }); if (!quiet) toast(sym + " added to " + list); if (S.tab === "watchlist") WL.load(); }
  catch (e) { S.wl.rows = S.wl.rows.filter((r) => !(r.sym === sym && r.list === list)); S.wl.ver++; paint(); toast("Could not add " + sym + ". " + e.message); }
}
async function removeStock(sym) {
  const list = myList(), before = S.wl.rows.slice();
  S.wl.rows = S.wl.rows.filter((r) => !(r.sym === sym && r.list === list)); S.wl.ver = (S.wl.ver || 0) + 1; paint();
  try { await api(`/api/watchlist?s=${encodeURIComponent(sym)}&list=${encodeURIComponent(list)}`, { method: "DELETE" }); toast(sym + " removed", () => addStock(sym, true)); }
  catch (e) { S.wl.rows = before; paint(); toast("Could not remove " + sym + ". " + e.message); }
}

// ── sign-in ──
function renderLogin(err = "") {
  $("#sheet").innerHTML = ""; $("#toast").innerHTML = "";
  $("#app").innerHTML = `<div class="login"><form id="login"><div class="brand"><img src="/icon-180.png" alt="">ARKA <i>TRADES</i></div><h1>Sign in</h1><p>The market terminal for Indian traders</p>
    <input name="user" placeholder="User name" autocomplete="username" autocapitalize="none" required><input name="pass" type="password" placeholder="Password" autocomplete="current-password" required>
    <div class="err">${esc(err)}</div><button class="btn pri full" type="submit">Sign in</button></form></div>`;
}
async function start() {
  AC.applyLayout(); renderShell(); route(); loadWatchlist(); loadSignals(); MD.load(); if (isAdmin()) loadPortfolio(); AL.start(); SV.load();
}
// stage 69: the opening screen (index.html) stays until we know who you are; if the site cannot be reached it says so and tries again
const SPL_HEAD = '<div class="spl-b"><img src="/icon-180.png" alt="">ARKA <i>TRADES</i></div>';
let bootTry = 0, bootTimer = 0;
async function boot() {
  clearTimeout(bootTimer);
  try { S.me = await api("/api/me"); bootTry = 0; start(); }
  catch (er) {
    if (S.me === null && $("#app .login")) return;          // signed out: the sign-in screen is showing
    const wait = Math.min(30, 3 * 2 ** bootTry++), off = navigator.onLine === false;
    $("#app").innerHTML = `<div class="splash" role="alert">${SPL_HEAD}<p>${off ? "You are offline. Arka Trades will open when the connection is back." : "Arka Trades could not be reached: " + esc(/fetch|network|load failed/i.test(er.message || "") ? "the connection failed" : er.message || "the connection failed") + "."}<br>Trying again in ${wait} seconds.</p><button type="button" id="spl-retry">Try again now</button></div>`;
    $("#spl-retry").addEventListener("click", retryBoot); bootTimer = setTimeout(retryBoot, wait * 1000);
  }
}
function retryBoot() {
  clearTimeout(bootTimer); if (S.me) return;
  $("#app").innerHTML = `<div class="splash" role="status">${SPL_HEAD}<span class="spl-bar" aria-hidden="true"><i></i></span><p>Connecting…</p></div>`; boot();
}
window.addEventListener("online", () => { if (!S.me && $("#spl-retry")) retryBoot(); });

// ── events ──
const formErr = (form, msg) => { const el = form.querySelector(".err"); if (el) el.textContent = msg; const b = form.querySelector("button[type=submit]"); if (b) b.disabled = false; };
async function sendForm(form, path, body, method = "POST") {
  const b = form.querySelector("button[type=submit]"); if (b) b.disabled = true;
  try { await api(path, { method, body: JSON.stringify(body) }); return true; } catch (er) { formErr(form, er.message); return false; }
}
document.addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("pf-tax")) S.pf.taxOpen = e.target.open; if (e.target.classList && e.target.classList.contains("wl-man")) S.wl.manage = e.target.open; if (e.target.dataset && (e.target.dataset.scd || e.target.dataset.scm)) SC.toggle(e.target); if (e.target.dataset && e.target.dataset.bxd) BX.toggle(e.target); if (e.target.dataset && e.target.dataset.aad) AA.toggle(e.target); if (e.target.dataset && e.target.dataset.mfd) S.mf.dataOpen = e.target.open; if (e.target.dataset && e.target.dataset.mfs) S.mf.setOpen = e.target.open; if (e.target.dataset && e.target.dataset.acd) AC.toggle(e.target); if (e.target.dataset && e.target.dataset.mdset) S.md.setOpen = e.target.open; }, true);
document.addEventListener("submit", async (e) => {
  const f = e.target, id = f.getAttribute("id");       // not f.id: a field named "id" would hide it
  if (f.dataset && f.dataset.mdfill) { e.preventDefault(); return MD.fill(f); }        // "I placed it" on the Live tab
  if (id === "thesis") { e.preventDefault(); return SK.saveNote(f); }
  if (id === "acprof") { e.preventDefault(); return AC.submit(f); }
  if (id === "wladd") { e.preventDefault(); const t = f.querySelector("[name=text]").value; f.querySelector("[name=text]").value = ""; document.activeElement && document.activeElement.blur(); return WL.addText(t); }
  if (id === "wlren") { e.preventDefault(); return WL.rename(f); }
  if (id === "pftax") { e.preventDefault(); document.activeElement && document.activeElement.blur(); return PFV.saveTax(f); }
  if (id === "offind") { e.preventDefault(); document.activeElement && document.activeElement.blur(); return OF.submit(f); }
  if (id === "pflimits") { e.preventDefault(); document.activeElement && document.activeElement.blur(); S.pf.limOpen = true; return PFV.saveLimits(f); }
  if (id === "pfacct") { e.preventDefault(); document.activeElement && document.activeElement.blur(); return PFV.saveAccount(f); }
  if (["buy", "sell", "plan", "wmeta", "move"].includes(id)) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f)), sym = (f.dataset.s || v.sym || "").toUpperCase().trim().replace(/\.NS$/, "");
    const keep = () => { if (S.sheet) S.sheet.keep = ($(".sheet") || {}).scrollTop || 0; };
    if (id === "buy") {
      if (!/^[A-Z0-9&._-]{1,24}$/.test(sym)) return formErr(f, "Type the NSE ticker, for example TCS.");
      if (!(Number(v.qty) > 0) || !(Number(v.price) > 0)) return formErr(f, "Shares and price must be numbers above zero.");
      const b = f.querySelector("button[type=submit]"); b.disabled = true;
      try { const d = await api("/api/quotes?s=" + encodeURIComponent(sym)); if (!d.quotes[0] || !d.quotes[0].ok) return formErr(f, sym + " was not found on NSE. Check the ticker."); S.q[sym] = d.quotes[0]; }
      catch (er) { return formErr(f, er.message); }
      const book = (v.book || "Main").replace(/[^\w &.-]/g, "").trim().slice(0, 24) || "Main";
      const b2 = f.querySelector("button[type=submit]"); b2.disabled = true;
      try { const r = await api("/api/portfolio", { method: "POST", body: JSON.stringify({ sym, qty: Number(v.qty), price: Number(v.price), date: v.date, note: v.note, book }) });
        closeSheet(); toast(r.booked === false ? "Buy saved in Main: the book could not be saved" : "Buy saved: " + sym); await loadPortfolio(); }
      catch (er) { formErr(f, er.message); }
    } else if (id === "sell") {
      if (!(Number(v.qty) > 0) || !(Number(v.price) > 0)) return formErr(f, "Shares and price must be numbers above zero.");
      const x = { sym, qty: Number(v.qty), price: Number(v.price), date: v.date || todayStr(), book: v.book || "Main" }, why = PFV.sellProblem(x);
      if (why) return formErr(f, why);
      if (await sendForm(f, "/api/portfolio/sell", x)) { toast("Sell recorded: " + sym); keep(); document.activeElement && document.activeElement.blur(); await loadPortfolio(); paintSheet(); }
    } else if (id === "plan") {
      if (Number(v.stop) > 0 && Number(v.target) > 0 && Number(v.target) <= Number(v.stop)) return formErr(f, "The target must be above the stop-loss.");
      if (await sendForm(f, "/api/portfolio/plan", { sym, stop: v.stop, target: v.target, book: f.dataset.book || "Main" })) { toast("Stop and target saved"); keep(); document.activeElement && document.activeElement.blur(); await loadPortfolio(); paintSheet(); }
    } else if (id === "move") {
      if (await sendForm(f, "/api/portfolio/move", { id: v.lot, book: v.book })) { toast("Moved to " + v.book); keep(); document.activeElement && document.activeElement.blur(); await loadPortfolio(); paintSheet(); }
    } else {
      if (await sendForm(f, "/api/watchlist", { sym, list: myList(), note: v.note, above: v.above, below: v.below, to: v.to || "" }, "PATCH")) {
        toast(v.to ? sym + " moved to " + v.to : "Saved"); keep(); await loadWatchlist(); document.activeElement && document.activeElement.blur(); paintSheet(); }
    }
    return;
  }
  if (e.target.id !== "login") return;
  e.preventDefault();
  const fd = new FormData(e.target), btn = e.target.querySelector("button");
  btn.disabled = true; btn.textContent = "Signing in…";
  try { S.me = await api("/api/login", { method: "POST", body: JSON.stringify({ user: fd.get("user"), pass: fd.get("pass") }) }); start(); }
  catch (er) { renderLogin(er.message); }
});
function pfInput(el, ev) {                                // a control on the Portfolio page changed
  const P = S.pf, k = el.dataset.pf, [g, f] = k.split("."), text = el.tagName === "INPUT" && !/range|checkbox/.test(el.type);
  if (text !== (ev === "input") && !(el.type === "range" && ev === "input")) return;       // text boxes react as you type, the rest when they change
  if (f) P[g][f] = el.type === "checkbox" ? el.checked : el.value; else P[k] = el.value;
  const part = PFV.partial[f ? g : k];
  if (part) { const box = document.getElementById(part[0]); if (box) box.innerHTML = part[1](PFV.calc()); return; }
  if (k === "bench") PFV.loadHistory();
  if (k === "nDays") PFV.loadPfNews();
  paint();
}
let nwTimer = 0;
document.addEventListener("hdpick", (e) => { if (S.tab === "oflow") OF.pick(e.detail); });      // stage 56: a bar clicked on a chart (anchor a VWAP, pick a profile range)
document.addEventListener("input", (e) => { if (e.target.dataset && e.target.dataset.of === "rppos") return OF.scrub(e.target); if (e.target.name === "sym" && e.target.form && e.target.form.id === "offind") return OF.type(e.target); if (e.target.id === "q" || e.target.id === "mq") onSearch(e.target.value); else if (e.target.dataset.pf) pfInput(e.target, "input"); else if (e.target.dataset.wl) WL.input(e.target, "input"); else if (e.target.dataset.sc) SC.input(e.target, "input"); else if (e.target.dataset.bx) BX.input(e.target, "input"); else if (e.target.dataset.aa) AA.input(e.target, "input"); else if (e.target.dataset.ac) AC.input(e.target, "input"); else if (e.target.dataset.rs) SK.input(e.target, "input");
  else if (e.target.dataset.nw) { S.nw[e.target.dataset.nw] = e.target.value; clearTimeout(nwTimer); nwTimer = setTimeout(paint, 180); } });
document.addEventListener("change", (e) => { if (e.target.dataset.of) return OF.input(e.target); if (e.target.dataset.md) return MD.input(e.target, "change"); if (e.target.dataset.sc) return SC.input(e.target, "change"); if (e.target.dataset.bx) return BX.input(e.target, "change"); if (e.target.dataset.aa) return AA.input(e.target, "change"); if (e.target.dataset.ac) return AC.input(e.target, "change"); if (e.target.dataset.rs) return SK.input(e.target, "change"); if (e.target.dataset.wl) return WL.input(e.target, "change"); if (e.target.dataset.fd) return DK.input(e.target, "change"); if (e.target.dataset.mf === "pick") { S.mf.pick = e.target.value; paint(); return; } if (e.target.dataset.act === "sort") { S.sort = e.target.value; paint(); } else if (e.target.dataset.pf) pfInput(e.target, "change"); });
document.addEventListener("mouseover", (e) => { if (S.tab === "screener") SC.hover(e); }, { passive: true });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (S.sheet) closeSheet(); else endSearch(); }
  if ((e.target.id === "q" || e.target.id === "mq") && S.results) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); dropMove(e.key === "ArrowDown" ? 1 : -1); return; } if (e.key === "Enter") { e.preventDefault(); dropMove(0); return; } }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "") || (document.activeElement && document.activeElement.isContentEditable);
  if (S.me && ((e.key === "/" && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k"))) { const q = $("#q"); if (q && q.offsetParent) { e.preventDefault(); q.focus(); q.select(); return; } if (!typing) { e.preventDefault(); toggleMobileSearch(true); return; } }
  if (S.me && e.key === "[" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && innerWidth >= 900) { e.preventDefault(); toggleNav(); return; }
  if (e.key === "Enter" && e.target.dataset && /^k\.t(Sym|Date)$/.test(e.target.dataset.sc || "")) { e.preventDefault(); return SC.act("sctest", e.target); }
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.bx === "q") { e.preventDefault(); return BX.enter(e.target); }
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.aa && e.target.tagName === "INPUT") { if (AA.enter(e.target)) e.preventDefault(); return; }
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.rs) { e.preventDefault(); SK.input(e.target, e.target.dataset.rs === "cmd" ? "enter" : "change"); } });
document.addEventListener("click", async (e) => {
  const a = e.target.closest("[data-act]"), act = a && a.dataset.act;
  if (act) {
    if (act === "navmini") { e.preventDefault(); return toggleNav(); }
    if (act && act.startsWith("al")) { e.preventDefault(); AL.act(act, a); return; }       // the bell, the pop-ups and the test alert
    if (act && act.startsWith("of") && S.tab === "oflow") { e.preventDefault(); return OF.act(act, a); }      // stage 50: the Order flow page
    if (act && act.startsWith("wl")) { e.preventDefault(); e.stopPropagation(); return WL.act(act, a); }
    if (act === "remove") { e.preventDefault(); e.stopPropagation(); if (S.tab === "watchlist" && S.wl.list !== "Arka desk") { closeSheet(); return WL.remove([a.dataset.s], true); } await removeStock(a.dataset.s); if (S.sheet) paintSheet(); return; }
    if (act === "add") { await addStock(a.dataset.s); if (S.sheet) paintSheet(); return; }
    if (act === "undo") { const u = S.undo; $("#toast").innerHTML = ""; if (u) u(); return; }
    if (act === "close") { if (a.tagName === "A") { closeSheet(); return; } return closeSheet(); }
    if (SK.act(act, a)) return;
    if (act === "nrhide" || act === "nrshow") { try { localStorage.setItem("arka_news_rail", act === "nrhide" ? "off" : "on"); } catch { /* private mode */ } return paint(); }
    if (act === "nrmode") { if (a.closest(".dk-news")) S.sk.nmode = a.dataset.v; else S.nw.rmode = a.dataset.v; return paint(); }
    if (act === "sksheet") return openSheet(a.dataset.s);
    if (act === "range") { S.sheet.range = a.dataset.v; return paintSheet(); }
    if (act === "list") { S.wl.list = a.dataset.v; S.wl.flt = "All"; S.wl.q = ""; S.wl.addMsg = ""; S.wl.sel = {}; paint(); refresh(); return WL.load(); }
    if (act && act.startsWith("fd")) return DK.act(act, a);
    if (act && /^md(list|per|chart|side|live|lsort|lall|setsave|ck|ckre|lim|fe|fx|fall|fclear|ek)$/.test(act)) return MD.act(act, a);
    if (act && act.startsWith("sc")) return SC.act(act, a);
    if (act && act.startsWith("bx")) return BX.act(act, a);
    if (act && act.startsWith("aa")) return AA.act(act, a);
    if (act && act.startsWith("br") && BR.act(act, a)) return;
    if (act && act.startsWith("ac") && AC.act(act, a)) return;
    if (act === "cmd") return runCmd(a.dataset.v, a.dataset.s, a.dataset.code);
    if (act === "buyform") { S.sheet = { form: "buy", sym: a.dataset.s || "" }; paintSheet(); const i = $("#buy input[name=" + (a.dataset.s ? "qty" : "sym") + "]"); if (i) i.focus(); return; }
    if (act === "dellot") { if (!confirm("Delete this buy? This cannot be undone.")) return; try { await api("/api/portfolio?id=" + a.dataset.id, { method: "DELETE" }); toast("Buy deleted"); } catch (er) { toast(er.message); }
      await loadPortfolio(); return paintSheet(); }
    if (act === "hmgo") return HM.go(a.dataset.v);
    if (act === "nwrefresh") { S.nw.at = 0; NW.loadNews(true); return paint(); }
    if (act === "nwdays") { S.nw.days = +a.dataset.v; S.nw.at = 0; NW.loadNews(true); return paint(); }
    if (act === "nwsort") { S.nw.sort = a.dataset.v; return paint(); }
    if (act === "nwmode") { S.nw.mode = a.dataset.v; return paint(); }
    if (act === "nwpart") { S.nw.part = a.dataset.v; return paint(); }
    if (act === "mfview") { S.mf.view = a.dataset.v; window.scrollTo(0, 0); return paint(); }
    if (act === "mfsec") { e.preventDefault(); S.mf.pick = a.dataset.v; S.mf.view = "Sector"; window.scrollTo(0, 0); return paint(); }
    if (act.startsWith("mfdata-")) return MF.setData(act.slice(7), a.dataset.v);
    if (act === "mfixr") { S.mf.ixr = a.dataset.v; return paint(); }
    if (act.startsWith("mfset-")) { const k = act.slice(6); S.mf[k] = k === "regime" ? a.dataset.v === "1" : +a.dataset.v; return paint(); }
    if (act === "mfshow") { S.mf.show = a.dataset.v; return paint(); }
    if (act === "mftail") { S.mf.tail = +a.dataset.v; return paint(); }
    if (act === "mffpi") { S.mf.fpiN = +a.dataset.v; return paint(); }
    if (act === "mfsort") { const id = a.dataset.id, k = a.dataset.v, cur = S.mf.sort[id]; S.mf.sort[id] = [k, cur && cur[0] === k ? -cur[1] : -1]; return paint(); }
    if (act === "mfcsv") return MF.csv();
    if (act === "rgset") { S.rg[a.dataset.k] = a.dataset.v; if (a.dataset.k === "uni") RG.loadRegime(); return paint(); }
    if (act === "pfview") { S.pf.view = a.dataset.v; window.scrollTo(0, 0); return paint(); }
    if (act === "pfcsv") return PFV.csv(a.dataset.v);
    if (act === "pfwhatif") { document.activeElement && document.activeElement.blur(); return PFV.whatIf(); }
    if (act === "pfreport") return PFV.report();
    if (act === "pfevents") return PFV.loadEvents();
    if (act === "pfnews") return PFV.loadPfNews(true);
    if (act === "pftaxreset") { const f = a.closest("form"); return f && PFV.saveTax(f, { ...PFM.TAX_DEFAULTS }); }
    if (act === "pfrefresh") { S.at = {}; toast("Refreshing prices and history"); refresh(); return PFV.loadHistory(true); }
    if (act === "delsell") { if (!confirm("Delete this sell? This cannot be undone.")) return; try { await api("/api/portfolio/sell?id=" + a.dataset.id, { method: "DELETE" }); toast("Sell deleted"); } catch (er) { toast(er.message); } return loadPortfolio(); }
    if (act === "newbook") { const n = (prompt("Name for the new book (for example Trading or Long term)") || "").replace(/[^\w &.-]/g, "").trim().slice(0, 24); if (!n) return;
      S.pf.extraBooks = [...new Set([...(S.pf.extraBooks || []), n])]; paint(); return toast("Book “" + n + "” is ready. Choose it when you add a buy."); }
    if (act === "newlist") { const n = (prompt("Name for the new list (for example Swing or Long term)") || "").replace(/[^\w &.-]/g, "").trim().slice(0, 24); if (!n) return;
      S.wl.extra = [...new Set([...(S.wl.extra || []), n])]; S.wl.list = n; paint(); return toast("List “" + n + "” is ready. It is saved when you add its first stock."); }
    if (act === "search") return toggleMobileSearch(!S.searching);
    if (act === "logout") { try { await api("/api/logout", { method: "POST" }); } catch { /* ignore */ } S.me = null; return renderLogin(); }
  }
  const ds = e.target.closest(".fd span.s > b, .fd .fd-oc > div > b, .fo .fo-t td:first-child");      // a symbol on the desk opens its stock page
  if (ds && ds.closest(".fo") && /^[A-Z0-9&_-]{1,24}$/.test(ds.textContent)) return DK.openOm(ds.textContent);      // a row of the F&O stock table opens that stock's option chain below
  if (ds && /^[A-Z0-9&_-]{1,24}$/.test(ds.textContent)) { location.hash = "#/s/" + encodeURIComponent(ds.textContent); return; }
  const s = e.target.closest("[data-sym]");
  if (s) {                                                 // a search result, or a stock on the stock page, opens the full stock page; elsewhere the quick sheet
    if (s.dataset.fromsearch) { endSearch(); if (!/[\^=.]|-USD$/.test(s.dataset.sym)) { location.hash = "#/s/" + encodeURIComponent(s.dataset.sym); return; } }
    if (S.tab === "s" && !$("#sheet").contains(s) && !/[\^=.]|-USD$/.test(s.dataset.sym)) { location.hash = "#/s/" + encodeURIComponent(s.dataset.sym); return; }
    return openSheet(s.dataset.sym);
  }
  if (S.results && !e.target.closest(".field")) { S.results = null; paintDrop(); }
});
window.addEventListener("hashchange", route);
window.addEventListener("scroll", () => { if (S.tab === "home") HM.spy(); }, { passive: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me) refresh(); });
// Live prices from Angel One, every 5 seconds while the market is open: only the price fields are replaced, nothing else is refetched.
let liveBusy = false;
async function liveTick() {
  if (!S.me || !S.live || liveBusy || document.hidden || (!marketOpen() && !(S.tab === "signals" && MD.afterHours()))) return;
  const el = document.activeElement; if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;      // do not repaint under someone typing
  const ov = S.tab === "home" ? HM.allTickers().filter((t) => /^\^(NSE|CNX|CRS|INDIAVIX|NSMIDCP)|^NIFTY_/.test(t)) : [];
  const syms = [...new Set([...pageSymbols(), ...ov, ...STRIP.map((x) => x[1]), ...(S.tab === "signals" ? MD.monitorChunk() : [])])].filter((x) => x && !/=|-USD$/.test(x)).slice(0, 150); if (!syms.length) return;
  liveBusy = true; let hit = 0;
  try {
    for (let i = 0; i < syms.length; i += 50) {
      const d = await api("/api/angel?op=quote&s=" + encodeURIComponent(syms.slice(i, i + 50).join(",")));
      for (const [k, v] of Object.entries(d.quotes || {})) { if (!(v.ltp > 0)) continue; hit++;
        if (!/^\^|\./.test(k) && !(S.q[k] && S.q[k].ok)) S.q[k] = { sym: k, ok: true, name: "", hi52: v.hi52 ?? null, lo52: v.lo52 ?? null, cur: "INR", spark: [], pts: [], high: null, low: null, open: null, vol: null, prev: v.prev > 0 ? v.prev : null, chg: null, pct: null };      // a share Yahoo did not answer for
        if (/^\^|\./.test(k) && !(S.hm.ov[k] && S.hm.ov[k].ok) && v.prev > 0) S.hm.ov[k] = { sym: k, ok: true, d: todayStr(), price: v.ltp, prev: v.prev, pts: 0, chg: 0, open: null, high: null, low: null, pdh: null, pdl: null, w1: null, m1: null, ytd: null, hi52: v.hi52 ?? null, lo52: v.lo52 ?? null, spark: [], angelOnly: true };      // an index Yahoo did not answer for
        const q = S.q[k]; if (q && q.ok) { const prev = v.prev > 0 ? v.prev : q.prev; Object.assign(q, { price: v.ltp, prev, chg: prev ? v.ltp - prev : q.chg, pct: prev ? (v.ltp / prev - 1) * 100 : q.pct, high: v.high > 0 ? v.high : q.high, low: v.low > 0 ? v.low : q.low, open: v.open > 0 ? v.open : q.open, vol: v.vol ?? q.vol, bq: v.buy ?? null, sq: v.sell ?? null, t: v.t, live: true }); S.at[k] = Date.now(); }
        const o = S.hm.ov[k]; if (o && o.ok) { const prev = v.prev > 0 ? v.prev : o.prev; Object.assign(o, { price: v.ltp, prev, pts: v.ltp - prev, chg: prev ? (v.ltp / prev - 1) * 100 : o.chg, high: v.high > 0 ? v.high : o.high, low: v.low > 0 ? v.low : o.low, open: v.open > 0 ? v.open : o.open, live: true }); } }
    }
    if (hit) { S.qv++; paint(); }
  } catch { /* the 30-second refresh still runs */ }
  liveBusy = false;
}
setInterval(liveTick, 5000);
setInterval(() => { if (S.me && !document.hidden && marketOpen() && !(S.tab === "watchlist" && !S.wl.auto)) refresh(); if (S.me && !document.hidden && S.tab === "watchlist") paint(); if (S.me && !document.hidden && (S.tab === "news" || ((S.tab === "home" || S.tab === "s" || S.tab === "watchlist") && innerWidth >= 1280 && railPref()))) { NW.loadNews(); paint(); } }, 30000);
let rsTimer = 0, lastW = innerWidth;
window.addEventListener("resize", () => { clearTimeout(rsTimer); rsTimer = setTimeout(() => { if (S.me && (innerWidth >= 1280) !== (lastW >= 1280) || (innerWidth >= 900) !== (lastW >= 900)) paint(); lastW = innerWidth; }, 200); });
boot();
export { S, api, paint, esc, num, sgn, pc, cls, rs, nice, todayStr, field, toast, need, ordersOf, addStock, isAdmin };
