// Arka Trades · stage 66: every NSE share, SME share, ETF and index, searched in the browser.
// The list (about 3,600 symbols with company names) comes once from /api/symbols, is kept on this device for 12 hours, and every key press is
// matched here in a millisecond or two: no round trip to a server per letter, and nothing missing because a search service was down.
import { S, api, esc } from "./app.js";
import * as SV from "./surv.js";                            // stage 70: NSE surveillance label in the list

const KEY = "arka_syms_v1", FRESH = 12 * 3600e3;
const STOP = new Set(["OF", "THE", "AND", "&", "CO", "COMPANY", "PVT", "PRIVATE"]);
let L = null, busy = null, seen = 0, failedAt = 0;            // L: the list ready to search; seen: when it arrived; failedAt: the last attempt that failed
const subs = new Set();                                       // pickers waiting for the list

const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9&]/g, "");
const short = (n) => String(n || "").replace(/\s+(limited|ltd\.?)$/i, "").trim();
function words(n) { return String(n || "").toUpperCase().replace(/[^A-Z0-9& ]/g, " ").split(/\s+/).filter(Boolean); }
function prep(d) {
  const rows = (d.rows || []).map(([s, n, k, f]) => { const w = words(n), ac = w.filter((x) => !STOP.has(x)).map((x) => x[0]).join("");
    return { s, n: short(n), k: k || "", f: f ? 1 : 0, sa: norm(s), nu: w.join(" "), w, ac }; });
  const ix = (d.ix || []).map(([s, n]) => ({ s, n, k: "IDX", f: 1, sa: norm(s), nu: words(n).join(" "), w: words(n), ac: words(n).map((x) => x[0]).join("") }));
  const fut = (d.fut || []).map((s) => { const nm = { NIFTY: "Nifty 50", BANKNIFTY: "Nifty Bank", FINNIFTY: "Nifty Financial Services", MIDCPNIFTY: "Nifty Midcap Select", NIFTYNXT50: "Nifty Next 50" }[s] || s;
    return { s, n: nm + " futures", k: "FUT", f: 1, sa: norm(s), nu: words(nm + " futures").join(" "), w: words(nm + " futures"), ac: "" }; });
  const by = new Map(rows.map((r) => [r.s, r]));
  return { built: d.built || "", rows, ix, fut, by };
}
function save(d) { try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), d })); } catch { /* full or private: the list is simply fetched again next time */ } }
function fromDisk() { try { const x = JSON.parse(localStorage.getItem(KEY) || "null"); if (x && x.d && Array.isArray(x.d.rows) && x.d.rows.length > 500) { L = prep(x.d); seen = x.at || 0; return true; } } catch { /* broken copy */ } return false; }
export function ready() { return !!L; }
export function failed() { return !L && failedAt > 0; }       // the list could not be loaded: the boxes use the backup search below
// stage 70 fix: the backup search, used only while the full list cannot be loaded. It is the search the app used before stage 66
// (Yahoo Finance through our worker): slower, main-board shares only, but suggestions still appear.
const RC = new Map();
export async function remote(q) {
  const k = String(q || "").trim().toUpperCase().slice(0, 40); if (k.length < 2) return [];
  if (RC.has(k)) return RC.get(k);
  const d = await api("/api/search?q=" + encodeURIComponent(k));
  const own = mine(), rows = (d.results || []).filter((x) => x && x.sym).map((x) => { const w = words(x.name); return { s: String(x.sym).toUpperCase(), n: short(x.name), k: "", f: 0, v: 0, sa: norm(x.sym), nu: w.join(" "), w, ac: "", own: own.get(String(x.sym).toUpperCase()) || 0 }; });
  RC.set(k, rows); return rows;
}
export function count() { return L ? L.rows.length : 0; }
export function onReady(fn) { if (L) fn(); else subs.add(fn); }
export function load(force = false) {                        // the copy on this device first (instant), then a fresh one when it is older than 12 hours
  if (!L) fromDisk();
  if (L && !force && Date.now() - seen < FRESH) return Promise.resolve(true);
  if (busy) return busy;
  if (!L && !force && Date.now() - failedAt < 30e3) return Promise.resolve(false);     // stage 70 fix: it failed a moment ago, so no new request on every key press
  busy = api("/api/symbols").then((d) => { if (d && Array.isArray(d.rows) && d.rows.length > 500) { L = prep(d); seen = Date.now(); failedAt = 0; save(d); } else if (!L) failedAt = Date.now(); return !!L; })
    .catch(() => { if (!L) failedAt = Date.now(); return !!L; })
    .finally(() => { busy = null; const f = [...subs]; subs.clear(); f.forEach((fn) => { try { fn(); } catch { /* a closed picker */ } }); });   // told either way, so a failure shows the backup search
  return busy;
}
export function nameOf(sym) { const r = L && L.by.get(String(sym || "").toUpperCase()); return r ? r.n : ""; }
export function kindOf(sym) { const r = L && L.by.get(String(sym || "").toUpperCase()); return r ? r.k : ""; }
export function isSymbol(sym) { return !!(L && L.by.has(String(sym || "").toUpperCase())); }
export function indexName(key) { const r = L && L.ix.find((x) => x.s === key); return r ? r.n : ""; }

const recent = () => { try { return JSON.parse(localStorage.getItem("arka_recent") || "[]"); } catch { return []; } };
function mine() {                                             // the user's own shares rank first when two match equally well
  const m = new Map(); try { (S.pf.lots || []).forEach((l) => m.set(l.sym, 3)); (S.wl.rows || []).forEach((r) => m.has(r.sym) || m.set(r.sym, 2)); recent().forEach((s) => m.has(s) || m.set(s, 1)); } catch { /* signed out */ }
  return m;
}
// How well one row matches. Higher is better; 0 means no match.
function score(r, up, qa, qw) {
  let v = 0;
  if (r.sa === qa) v = 1000;
  else if (r.sa.startsWith(qa)) v = 900 - Math.min(60, r.sa.length - qa.length);
  else if (qa.length >= 2 && r.ac && r.ac.startsWith(qa) && r.ac.length <= qa.length + 2) v = 820;      // initials: SBI, HUL, BHEL, ONGC
  else if (qw.length && qw.every((q) => r.w.some((w) => w.startsWith(q)))) v = r.w[0] && r.w[0].startsWith(qw[0]) ? 760 : 700;      // words of the name: "state bank", "tata mot"
  else if (qa.length >= 3 && r.sa.includes(qa)) v = 520;
  else if (up.length >= 3 && r.nu.includes(up)) v = 480;
  return v;
}
// find("state bank") -> up to `limit` hits {s, n, k, own}. scope: stock (shares, SME, ETFs), flow (plus index futures), index (NSE indices only)
export function find(q, { scope = "stock", limit = 8, extra = [] } = {}) {
  const up = String(q || "").toUpperCase().trim().replace(/\s+/g, " "), qa = norm(up), qw = words(up);
  if (!qa) return [];
  const pool = !L ? [] : scope === "index" ? L.ix : scope === "flow" ? L.fut.concat(L.rows) : L.rows, own = mine(), etfQ = /ETF|BEES/.test(qa), out = [];
  for (const e of extra) { const r = { s: e, n: "", k: "IDX", f: 1, sa: norm(e), nu: e.toUpperCase(), w: words(e), ac: "" }, v = score(r, up, qa, qw); if (v) out.push([v + 50, r]); }
  for (const r of pool) {
    let v = score(r, up, qa, qw); if (!v) continue;
    v += (own.get(r.s) || 0) * 20 + (r.f ? 25 : 0) - (r.k === "SME" ? 25 : r.k === "T2T" ? 12 : r.k === "ETF" && !etfQ ? 10 : 0);
    out.push([v, r]);
  }
  out.sort((a, b) => b[0] - a[0] || a[1].s.length - b[1].s.length || (a[1].s < b[1].s ? -1 : 1));
  return out.slice(0, limit).map(([v, r]) => ({ s: r.s, n: r.n, k: r.k, own: own.get(r.s) || 0, v }));
}
const KIND = { SME: "SME", T2T: "Trade to trade", ETF: "ETF", IDX: "Index", FUT: "Futures" };
// one result row, the same everywhere: the ticker with the typed part marked, the company, and a small tag for anything that is not a main-board share
export function rowHtml(h, q) {
  const qa = norm(q), i = qa ? h.s.toUpperCase().indexOf(qa) : -1;
  const sym = i >= 0 ? `${esc(h.s.slice(0, i))}<mark>${esc(h.s.slice(i, i + qa.length))}</mark>${esc(h.s.slice(i + qa.length))}` : esc(h.s);
  const own = h.own === 3 ? '<i class="spo" title="In your portfolio">Holding</i>' : h.own === 2 ? '<i class="spo" title="In your watchlist">Watchlist</i>' : "";
  return `<b>${sym}</b><span class="spn">${esc(h.n || "")}</span>${own}${SV.chip(h.s)}${KIND[h.k] ? `<em class="spk">${KIND[h.k]}</em>` : ""}`;
}
