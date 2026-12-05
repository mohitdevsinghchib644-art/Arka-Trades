// Arka Trades · stage 70: NSE surveillance flags (ASM, GSM, ESM, insolvency and the exchange's other flags) for any share.
// The nightly "Market data" job reads NSE's REG1_IND file (one row per security) into surv.json; the worker serves it as
// /api/market?f=surv. What each flag means is taken from NSE's own FAQs (ASM: Sep 2023, GSM: Jun 2026, ESM: Jul 2025).
// Shown only: no signal, scan or model uses these flags (that would need its own back-test first).
import { api, esc, paint } from "./app.js";

const D = { asof: null, file: "", flags: {}, series: {}, at: 0, busy: false, failed: false };
export const NSE_URL = "https://www.nseindia.com/static/regulations/exchange-market-surveillance-actions";

export function load(force = false) {                    // once at start, then at most every 30 minutes
  if (D.busy || (!force && Date.now() - D.at < 30 * 60e3)) return;
  D.busy = true; D.at = Date.now();
  api("/api/market?f=surv").then((d) => {
    if (d && d.flags) { D.asof = d.asof || null; D.file = d.file || ""; D.flags = d.flags; D.series = d.series || {}; D.failed = false; paint(); }
  }).catch(() => { D.failed = true; }).finally(() => { D.busy = false; });
}
export const ready = () => D.asof != null;
const day = () => (D.asof ? new Date(D.asof + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const asof = () => D.asof;

// severity: 0 = trading is restricted, 1 = under watch, 2 = a caution note (shown on the stock page only)
const STAGE = ["0", "I", "II", "III", "IV", "V", "VI"];
function explain(code) {
  const m = /^([A-Z]+?)(\d*)$/.exec(code) || [], k = m[1], n = m[2] === "" ? null : +m[2];
  switch (k) {
    case "G": return n === 0 ? [1, "GSM 0", "Graded surveillance: shortlisted (stage 0)", "NSE has shortlisted it under its graded surveillance measure. Stage 0 has no trading restriction yet; the stock is reviewed for the next stage."]
      : n === 1 ? [0, "GSM I", "Graded surveillance, stage I", "Price band 5% or lower and 100% margin."]
      : n === 2 ? [0, "GSM II", "Graded surveillance, stage II", "Trade for trade (no intraday netting), price band 5% or lower, and buyers deposit 50% of the trade value with the exchange."]
      : n === 3 ? [0, "GSM III", "Graded surveillance, stage III", "Trade for trade, price band 5% or lower, trading only once a week (the first trading day), and buyers deposit 100% of the trade value."]
      : n === 4 ? [0, "GSM IV", "Graded surveillance, stage IV", "As stage III, and the price may not move up."]
      : [0, "GSM " + (STAGE[n] || n), "Graded surveillance, stage " + (STAGE[n] || n), "A later graded surveillance stage, beyond stage IV's weekly trading. Check NSE's GSM list for its exact conditions."];
    case "L": return n === 1 ? [1, "ASM I", "Long-term ASM, stage I", "100% margin."]
      : n === 4 ? [0, "ASM IV", "Long-term ASM, stage IV", "Gross settlement, 100% margin for all clients and a 5% price band. Stays at least 90 days."]
      : [0, "ASM " + STAGE[n], "Long-term ASM, stage " + STAGE[n], `Price band cut ${n === 2 ? "to the next lower level" : "by a further level"}, and 100% margin.`];
    case "S": return [1, "ST-ASM " + STAGE[n], "Short-term ASM, stage " + STAGE[n], n === 1 ? "Margin of at least 50%." : "100% margin."];
    case "E": return n === 1 ? [0, "ESM I", "Enhanced surveillance, stage I", "Trade for trade, price band 5% (2% if already there) and 100% margin. Stays at least 90 days."]
      : [0, "ESM II", "Enhanced surveillance, stage II", "Trade for trade, 2% price band, periodic call auctions only, and 100% margin."];
    case "IRP": return n === 0 ? [1, "Insolvency", "Insolvency disclosed", "The company has disclosed insolvency proceedings under the IBC."]
      : [0, "IBC " + STAGE[n], "Insolvency surveillance, stage " + STAGE[n], "Under NSE's surveillance measure for companies in the insolvency resolution process (IBC)."];
    case "DEF": return n === 0 ? [1, "Default", "Loan default disclosed", "The company has disclosed a default on its debt."]
      : [0, "ASM default", "ASM for a default", "Under additional surveillance after disclosing a default on its debt."];
    case "ICA": return n === 0 ? [1, "ICA", "Inter-creditor agreement", "Its lenders have signed an inter-creditor agreement to resolve its debt."]
      : [0, "ASM ICA", "ASM for an inter-creditor agreement", "Under additional surveillance because its lenders signed an inter-creditor agreement."];
    case "SMS": return n === 1 ? [1, "SMS tips", "Unsolicited SMS: current watch list", "Unsolicited buy tips for this share are being sent by SMS. NSE keeps it on its current watch list."]
      : [2, "SMS tips", "Unsolicited SMS: for information", "This share has appeared in unsolicited SMS tips (NSE's for-information list)."];
    case "PLG": return [1, "Pledge", "High promoter pledge", "Under NSE's surveillance measure for companies with a high promoter pledge."];
    case "TPLG": return [1, "Pledge", "High total pledge", "Pledged shares of promoters and others together meet NSE's surveillance threshold."];
    case "ENC": return [1, "Encumbered", "Promoter encumbrance 50% or more", "Promoters have pledged or otherwise encumbered at least half of the company's capital."];
    case "APB": return [1, "Add-on band", "Add-on price band", "Extra price-band limits apply on top of the normal band (NSE's add-on price band framework)."];
    case "SOC": return [1, "Social media", "Promoted on social media", "NSE has placed it under its surveillance measure for shares promoted on social media platforms."];
    case "BZ": return [0, "BZ/SZ", "Non-compliant series (BZ/SZ)", "Moved to the BZ/SZ series for not complying with listing rules: trade for trade."];
    case "FEE": return [1, "Fee unpaid", "Listing fee unpaid", "The company has not paid NSE's annual listing fee."];
    case "FOX": return [2, "Leaving F&O", "Leaving F&O", "No new far-month contracts: its futures and options are being wound down."];
    case "LOSS": return [2, "Loss-making", "Loss-making", "Losses for at least the last 8 quarters (2 years for SME), on NSE's reading of its results."];
    case "C": return caution(n);
    default: return [2, code, "NSE flag " + code, "Flagged in NSE's surveillance file."];
  }
}
const MOVE = { 31: ["25%", "5 trading days"], 32: ["40%", "15 trading days"], 33: ["100%", "60 trading days"], 34: ["25%", "15 days"], 35: ["50%", "1 month"], 36: ["90%", "3 months"],
  37: ["25%", "1 month"], 38: ["50%", "3 months"], 39: ["200%", "365 days"], 40: ["75%", "6 months"], 41: ["100%", "365 days"] };
const RANGE = { 42: ["75%", "1 month"], 43: ["150%", "3 months"], 44: ["75%", "3 months"], 45: ["300%", "365 days"], 46: ["100%", "6 months"], 47: ["200%", "365 days"], 48: ["150%", "12 months"] };
function caution(n) {
  if (n === 26) return [2, "PE > 50", "PE above 50", "Price to earnings above 50 on the last four quarters."];
  if (n === 27) return [2, "No earnings", "No earnings", "Earnings per share zero or negative over the last four quarters."];
  if (n === 28) return [2, "Few traders", "Few traders", "Fewer than 100 different traders a day on average over the last 30 days."];
  if (n === 29) return [2, "SME", "SME market-making period over", "The compulsory market-making period after its SME listing has ended."];
  if (n === 30) return [2, "SME", "SME share not regularly traded", "NSE does not count it as regularly traded."];
  if (MOVE[n]) return [2, "Big move", `Moved over ${MOVE[n][0]} in ${MOVE[n][1]}`, `Close-to-close price change above ${MOVE[n][0]} over the previous ${MOVE[n][1]}.`];
  if (RANGE[n]) return [2, "Wide range", `Range over ${RANGE[n][0]} in ${RANGE[n][1]}`, `High-to-low price range above ${RANGE[n][0]} over the previous ${RANGE[n][1]}.`];
  return [2, "Caution", "NSE caution " + n, "Flagged under one of NSE's cautionary criteria."];
}

// every flag for a share, most serious first: [{ code, sev, short, title, what }]
export function of(sym) {
  const f = D.flags[String(sym || "").toUpperCase()]; if (!f) return [];
  return f.split(" ").filter(Boolean).map((code) => { const [sev, short, title, what] = explain(code); return { code, sev, short, title, what }; }).sort((a, b) => a.sev - b.sev);
}
export const series = (sym) => D.series[String(sym || "").toUpperCase()] || "";
export function worst(sym) { const x = of(sym); return x.length && x[0].sev <= 1 ? x[0] : null; }   // a restriction or a watch flag; caution notes alone are not shown in lists

// the small label for lists (search, watchlist, portfolio, stock header): the most serious flag, and how many more
export function chip(sym) {
  const x = of(sym).filter((a) => a.sev <= 1); if (!x.length) return "";
  const tip = x.map((a) => `${a.title}: ${a.what}`).join("\n") + `\nNSE surveillance file of ${day()}`;
  return `<i class="sv sv${x[0].sev}" title="${esc(tip)}">${esc(x[0].short)}${x.length > 1 ? ` +${x.length - 1}` : ""}</i>`;
}

// the stock page card
export function card(sym) {
  if (!ready()) return "";
  const x = of(sym), when = day();
  const src = `<a href="${NSE_URL}" target="_blank" rel="noopener">NSE file of ${esc(when)}</a>`;
  if (!x.length) return `<div class="sw-card sv-card"><div class="sw-h">Exchange surveillance<span>${src}</span></div><div class="sv-none">Not under any NSE surveillance measure or caution.</div></div>`;
  const group = (sev, head) => { const g = x.filter((a) => a.sev === sev); return g.length ? `<div class="sv-g"><div class="sv-gh sv${sev}">${head}</div>${g.map((a) => `<div class="sv-r"><b>${esc(a.title)}</b><span>${esc(a.what)}</span></div>`).join("")}</div>` : ""; };
  return `<div class="sw-card sv-card"><div class="sw-h">Exchange surveillance<span>${src}</span></div>
    ${group(0, "Trading restricted")}${group(1, "Under watch")}${group(2, "Caution notes")}
    <div class="sv-ft">Your broker may add its own limits, for example no intraday trades in these shares. Arka's signals do not use these flags.</div></div>`;
}

// for the portfolio's "What needs you today": one line per holding under a restriction or watch flag
export function holdingChecks(syms) {
  const out = [];
  for (const s of syms) { const x = of(s).filter((a) => a.sev <= 1); if (!x.length) continue;
    out.push({ sym: s, sev: x[0].sev, t: `NSE surveillance: ${x[0].title}`, d: x[0].what + (x.length > 1 ? ` Also: ${x.slice(1).map((a) => a.title.toLowerCase()).join(", ")}.` : "") }); }
  return out;
}
