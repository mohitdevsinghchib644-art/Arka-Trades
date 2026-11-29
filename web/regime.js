// Arka Trades · Market regime. Shows the file the nightly "Market data" job writes with the Streamlit regime engine
// (regime_engine.py), so the state, score, components and history are the same numbers as the classic app.
import { S, api, paint, esc, num, sgn, nice, todayStr } from "./app.js";
import { lineChart, resetCharts, bandsFrom, legend } from "./charts.js";
import { isTradingDay } from "./home.js";               // weekends and NSE holidays
const ordn = (v) => { const k = Math.round(v), t = k % 100; return k + (t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] || "th"); };      // 1st, 2nd, 3rd, 11th, 21st

const GREEN = "#36C68B", RED = "#F0626B", AMBER = "#F5A524", BLUE = "#4FA3FF", PURPLE = "#A98FF3", CYAN = "#6CB8F5", YELLOW = "#EFC94C";
const STATE_COLOR = { "Confirmed uptrend": GREEN, "Under pressure": YELLOW, "Rally attempt": BLUE, Correction: RED };
const TONE = { good: GREEN, warn: YELLOW, bad: RED, info: BLUE };
const COMP = { trend: ["Trend", "NIFTY 50 vs its 21 / 50 EMA and 200 DMA, and the 50 EMA's slope"], breadth: ["Breadth", "Share of stocks above their 50 EMA and 200 DMA"],
  highs: ["New highs vs lows", "Share of new 52-week highs among highs + lows, 10 days"], mcclellan: ["McClellan", "Momentum of advancers vs decliners"],
  distribution: ["Distribution", "Institutional selling days in the last 25 sessions"], volatility: ["Volatility", "India VIX vs its past year, and how fast it is rising"],
  appetite: ["Risk appetite", "Average stock vs NIFTY 50"] };
const UNIS = { "Nifty 500": "regime_nifty500", "Nifty 200": "regime_nifty200", "Nifty 100": "regime_nifty100" };
export const rgDefaults = () => ({ uni: "Nifty 500", span: "1 year", hz: "20", data: {}, err: {}, loading: {} });
// stage 40: the size the guide gives in each state (regime_engine.EXPOSURE), the start of the years nothing was chosen on, and the session whose data should be here by now
const EXPO = { "Confirmed uptrend": 1, "Under pressure": 0.5, "Rally attempt": 0.25, Correction: 0 }, UNSEEN = "2025-01-01";
const addD = (day, k) => new Date(Date.parse(day + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);
const dueSession = () => { const t = new Date(Date.now() + 19800000); let day = t.toISOString().slice(0, 10); if (!isTradingDay(day) || t.getUTCHours() * 60 + t.getUTCMinutes() < 22 * 60) day = addD(day, -1); for (let i = 0; i < 12 && !isTradingDay(day); i++) day = addD(day, -1); return day; };      // the "Market data" job runs at 6:15 pm and 9:15 pm

export async function loadRegime() {
  const R = S.rg, f = UNIS[R.uni];
  if (R.data[f] || R.loading[f]) return;
  R.loading[f] = true; R.err[f] = "";
  try { R.data[f] = await api("/api/market?f=" + f); } catch (e) { if (e.message !== "signed out") R.err[f] = e.message; }
  R.loading[f] = false; paint();
}
const col = (v) => (v == null || v === 0 ? "" : v > 0 ? "up" : "dn");
const pill = (s) => `<span class="pill" style="--c:${STATE_COLOR[s]}">${esc(s)}</span>`;
// stage 40.1: two readings that used to be one. The TREND is a plain description of the close against its averages: no memory, no lag, so it cannot
// contradict the chart. The RISK DIAL is regime_engine's state, unchanged, shown by the size it gives. Two attempts to make the dial follow the trend
// (29 Nov 2026) made its deepest fall worse in 2016-24, so the dial was left exactly as it is and the labels were separated instead.
const TRENDS = ["Uptrend", "Pullback", "Recovery", "Downtrend"], TREND_COLOR = { Uptrend: GREEN, Pullback: YELLOW, Recovery: BLUE, Downtrend: RED };
const TREND_TXT = { Uptrend: "NIFTY 50 is above its 50 EMA and its 200 DMA.", Pullback: "NIFTY 50 is above its 200 DMA but has dropped under its 50 EMA.", Recovery: "NIFTY 50 is back above its 50 EMA but still under its 200 DMA.", Downtrend: "NIFTY 50 is under its 50 EMA and its 200 DMA." };
const SIZE = { "Confirmed uptrend": "Full size", "Under pressure": "Half size", "Rally attempt": "Quarter size", Correction: "No new breakouts" };
const trendOf = (c, e, m) => (c == null || e == null || m == null ? null : c > m ? (c > e ? "Uptrend" : "Pullback") : c > e ? "Recovery" : "Downtrend");
const tpill = (t) => (t ? `<span class="pill" style="--c:${TREND_COLOR[t]}">${esc(t)}</span>` : "");
const dpill = (st) => `<span class="pill" style="--c:${STATE_COLOR[st]}">${esc(SIZE[st] || st)}</span>`;
const seg = (key, opts, cur, label) => `<div class="seg" role="group" aria-label="${label}">${opts.map(([v, t]) => `<button class="${String(v) === String(cur) ? "on" : ""}" data-act="rgset" data-k="${key}" data-v="${v}">${t}</button>`).join("")}</div>`;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

function evidence(d, hz) {                                 // stage 40: the same test the model's labels get, done here from the series in the file: the years to 2024 against 2025 on
  const s = d.series, n = s.d.length, H = +hz, cut = s.d.findIndex((x) => x >= UNSEEN), nm = d.states;
  if (cut < 250 || n - cut < 80 || !s.close || !s.state) return "";
  const p1 = `${s.d[0].slice(0, 4)}–${s.d[cut - 1].slice(2, 4)}`, p2 = `${s.d[cut].slice(0, 4)}–${s.d[n - 1].slice(2, 4)}`;
  const st = (k, a, b) => { let sum = 0, m = 0; for (let i = a; i < b; i++) { if (s.state[i] !== k || i + H >= n) continue; sum += s.close[i + H] / s.close[i] - 1; m++; } return m >= Math.max(15, H) ? { n: m, avg: (sum / m) * 100 } : { n: m, avg: null }; };
  const R = nm.map((name, k) => ({ name, a: st(k, 0, cut), b: st(k, cut, n) }));
  const tr = s.close.map((c, i) => trendOf(c, s.ema50[i], s.sma200[i])), stT = (k, a, b) => { let sum = 0, m = 0; for (let i = a; i < b; i++) { if (tr[i] !== k || i + H >= n) continue; sum += s.close[i + H] / s.close[i] - 1; m++; } return m >= Math.max(15, H) ? { n: m, avg: (sum / m) * 100 } : { n: m, avg: null }; };
  const RT = TRENDS.map((name) => ({ name, a: stT(name, 0, cut), b: stT(name, cut, n) }));
  const run = (a, b, f) => { let eq = 1, pk = 1, dd = 0, m = 0; for (let i = a; i < b - 1; i++) { eq *= 1 + f(i) * (s.close[i + 1] / s.close[i] - 1); pk = Math.max(pk, eq); dd = Math.min(dd, eq / pk - 1); m++; } return { y: (Math.pow(eq, 250 / m) - 1) * 100, dd: dd * 100 }; };
  const ex = (i) => EXPO[nm[s.state[i]]] ?? 1, avg = (a, b) => { let t = 0; for (let i = a; i < b; i++) t += ex(i); return t / (b - a); };
  const L = [[0, cut], [cut, n]].map(([a, b]) => { const g = avg(a, b); return { hold: run(a, b, () => 1), lad: run(a, b, ex), same: run(a, b, () => g), g }; });
  const c2 = (v, d2 = 1) => (v == null ? '<td class="r mu">—</td>' : `<td class="r ${col(v)}">${sgn(v, d2)}%</td>`), mn = (v) => `−${num(Math.abs(v), 1)}%`, dn2 = (v) => `<td class="r dn">${mn(v)}</td>`;
  const rowsT = RT.map((r) => `<tr><td>${tpill(r.name)}</td><td class="r">${num(r.a.n, 0)}</td>${c2(r.a.avg, 2)}<td class="r">${num(r.b.n, 0)}</td>${c2(r.b.avg, 2)}</tr>`).join("");
  const rows = R.map((r) => `<tr><td>${dpill(r.name)}<small>${esc(r.name)}</small></td><td class="r">${Math.round((EXPO[r.name] ?? 1) * 100)}%</td><td class="r">${num(r.a.n, 0)}</td>${c2(r.a.avg, 2)}<td class="r">${num(r.b.n, 0)}</td>${c2(r.b.avg, 2)}</tr>`).join("");
  const lrow = (name, k) => `<tr><td>${name}</td>${c2(L[0][k].y)}${dn2(L[0][k].dd)}${c2(L[1][k].y)}${dn2(L[1][k].dd)}</tr>`;
  const ok2 = R.filter((r) => r.a.avg != null && r.b.avg != null), rank = (v) => v.map((x) => v.filter((y) => y < x).length), ra = rank(ok2.map((r) => r.a.avg)), rb = rank(ok2.map((r) => r.b.avg));
  const same = ok2.length >= 3 && ra.every((x, i) => x === rb[i]), by = Object.fromEntries(R.map((r) => [r.name, r])), up = by["Confirmed uptrend"], ra2 = by["Rally attempt"], co = by.Correction;
  const odd = [up && ra2 && up.a.avg != null && ra2.a.avg != null && ra2.a.avg > up.a.avg ? `in ${p1} a Rally attempt reading, where the guide says a quarter size, was followed by ${sgn(ra2.a.avg, 2)}% and a Confirmed uptrend, at full size, by ${sgn(up.a.avg, 2)}%` : "",
    up && co && up.b.avg != null && co.b.avg != null && co.b.avg > up.b.avg ? `in ${p2} a Correction reading, where the guide says stay in cash, was followed by ${sgn(co.b.avg, 2)}% and a Confirmed uptrend by ${sgn(up.b.avg, 2)}%` : ""].filter(Boolean);
  const ladder = `The size ladder itself, run on NIFTY: in ${p1} it made ${sgn(L[0].lad.y, 1)}% a year with a deepest fall of ${mn(L[0].lad.dd)}, against ${sgn(L[0].hold.y, 1)}% and ${mn(L[0].hold.dd)} for holding all the time. In ${p2} it made ${sgn(L[1].lad.y, 1)}% with ${mn(L[1].lad.dd)}, against ${sgn(L[1].same.y, 1)}% and ${mn(L[1].same.dd)} for simply holding ${Math.round(L[1].g * 100)}% all the time.`;
  return `<h2>Is the reading worth following? <span>NIFTY 50 over the next ${H} sessions · ${p1} against ${p2}</span></h2>
    <div class="card tw"><table class="tb rg-ev"><thead><tr><th>Risk dial that day</th><th class="r">Size it gives</th><th class="r">Days in ${p1}</th><th class="r">NIFTY after, ${p1}</th><th class="r">Days in ${p2}</th><th class="r">NIFTY after, ${p2}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <h2>The trend reading, the same test <span>a description, not a size</span></h2>
    <div class="card tw"><table class="tb rg-ev"><thead><tr><th>Trend that day</th><th class="r">Days in ${p1}</th><th class="r">NIFTY after, ${p1}</th><th class="r">Days in ${p2}</th><th class="r">NIFTY after, ${p2}</th></tr></thead><tbody>${rowsT}</tbody></table></div>
    <h2>What following the size ladder did <span>on NIFTY 50 itself · next day’s size from that evening’s reading</span></h2>
    <div class="card tw"><table class="tb rg-ev"><thead><tr><th></th><th class="r">A year, ${p1}</th><th class="r">Deepest fall, ${p1}</th><th class="r">A year, ${p2}</th><th class="r">Deepest fall, ${p2}</th></tr></thead><tbody>${lrow("Hold all the time", "hold")}${lrow("Follow the size ladder", "lad")}${lrow(`Hold the ladder’s average size all the time`, "same")}</tbody></table></div>
    <div class="note"><b>${same ? "The dial's states kept their order in both periods." : "Neither reading kept its order from one period to the next, so neither is a forecast."}</b>${odd.length ? ` For example, ${odd.join("; ")}.` : ""} ${ladder} What the ladder does is carry less when the market is already falling: that cut the deepest fall, and it cost some return. Use it as a risk dial for breakout trades, not as a call on where NIFTY goes. Days overlap (each day looks ${H} sessions ahead), so small gaps between states mean nothing.</div>`;
}
function forwardCard(d, hz) {
  const ft = (d.forward[hz] || []).filter((r) => r.days > 0);
  if (!ft.length) return "";
  const rows = ft.map((r) => `<tr><td>${dpill(r.state)}</td><td class="r">${num(r.share, 0)}%</td><td class="r ${col(r.nifty_avg)}">${sgn(r.nifty_avg, 2)}%</td><td class="r">${num(r.nifty_up, 0)}%</td>
    <td class="r ${col(r.ew_avg)}">${sgn(r.ew_avg, 2)}%</td><td class="r">${num(r.ew_up, 0)}%</td><td class="r dn">${sgn(r.worst_avg, 1)}%</td></tr>`).join("");
  const by = Object.fromEntries(ft.map((r) => [r.state, r])), a = by["Confirmed uptrend"], b = by.Correction;
  const line = a && b ? `<div class="note">Over the past ${num(d.years, 0)} years, at full size (Confirmed uptrend) the average stock moved <b class="${col(a.ew_avg)}">${sgn(a.ew_avg, 1)}%</b> over the next ${hz} sessions and rose ${num(a.ew_up, 0)}% of the time.
    With no new breakouts (Correction) it moved <b class="${col(b.ew_avg)}">${sgn(b.ew_avg, 1)}%</b> and rose ${num(b.ew_up, 0)}% of the time.
    This is the whole history in one average; the table above splits it in two, which is the fairer test.</div>` : "";
  return `<div class="card tw"><table class="tb"><thead><tr><th>Risk dial</th><th class="r">Time at this size</th><th class="r">NIFTY 50 avg</th><th class="r">NIFTY up</th><th class="r">Average stock</th><th class="r">Average stock up</th><th class="r">Avg worst dip</th></tr></thead><tbody>${rows}</tbody></table></div>${line}`;
}

export function page() {
  const R = S.rg, f = UNIS[R.uni], d = R.data[f];
  resetCharts();
  const ctl = `<div class="rg-ctl">${seg("uni", Object.keys(UNIS).map((u) => [u, u]), R.uni, "Breadth universe")}${seg("span", [["1 year", "1 year"], ["3 years", "3 years"], ["All", "All"]], R.span, "Chart period")}</div>`;
  const head = `<div class="hd"><div><h1>Market regime</h1><div class="sub">How much to carry in breakout trades, read from price, breadth, distribution days and volatility. A risk dial, tested further down this page.</div></div></div>`;
  if (!d) return `<div>${head}${ctl}<div class="card"><div class="${R.err[f] ? "empty" : "note"}">${R.err[f] ? `<b>Regime is not available yet</b>${esc(R.err[f])}` : "Loading the regime…"}</div></div></div>`;
  const r = d.row, state = d.state, c = STATE_COLOR[state], s = d.series, n = s.d.length;
  const age = days(d.asof, todayStr()), warn = [];
  const due = dueSession(), M = S.md && S.md.d, mAhead = M && M.asof > d.asof;
  if (age > 4) warn.push(`The latest candle is from ${nice(d.asof)} (${age} days ago). The nightly job may have failed: check the “Market data” run in GitHub Actions, and do not act on this reading until it updates.`);
  else if (d.asof < due || mAhead) warn.push(`This page is one session behind: its last candle is ${nice(d.asof)} and the last finished session is ${nice(mAhead && M.asof > due ? M.asof : due)}${mAhead ? ` (the model’s data is already to ${nice(M.asof)})` : ""}. Yahoo’s index candle was probably late when the job ran. The “Data check” job starts it again at 7:10 am on weekdays; you can also run “Market data” in GitHub Actions.`);
  if (d.n < 80 && R.uni !== "Nifty 100") warn.push(`Only ${d.n} stocks loaded, so breadth is thin. The NSE list or Yahoo may have failed on the last run.`);
  const TR = s.close.map((v, i) => trendOf(v, s.ema50[i], s.sma200[i])), tNow = trendOf(r.close, r.ema50, r.sma200) || TR[n - 1]; let t0 = n - 1; while (t0 > 0 && TR[t0 - 1] === tNow) t0--;
  const mk = M && M.market, both = `<div class="card rg-two rg-three"><div><small>Trend · ${esc(nice(d.asof))}</small><b style="color:${TREND_COLOR[tNow] || ""}">${esc(tNow || "—")}</b><span>${esc(TREND_TXT[tNow] || "")} 50 EMA ${num(r.ema50, 0)}, 200 DMA ${num(r.sma200, 0)}, NIFTY ${num(r.close, 0)}. Since ${nice(s.d[t0])}.</span></div>
    <div><small>Risk dial · breakout trades</small><b style="color:${c}">${esc(SIZE[state] || state)}</b><span>How much to carry in Screener breakout trades. Engine state “${esc(state)}”, since ${nice(d.since)}. It moves faster than the trend on purpose: that is what cut its falls.</span></div>
    <a href="#/signals" data-act="fdtab" data-v="Market"><small>Market state · Arka Model</small><b>${mk ? esc(mk.regime) : "—"}</b><span>${mk ? "The model’s own description of NIFTY and the F&O stocks. Its three market rules are on Signals → Market." : "Open Signals once and the model’s reading shows here."}</span></a></div>`;
  const hero = both + `<div class="card rg-hero" style="--c:${c}"><div><span class="rg-st"><i></i>Risk dial · ${new Date(d.asof + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })}</span>
      <h2>${esc(SIZE[state] || state)}</h2><p>${esc(String(d.guide || "").replace(/^(Full|Half) size\.\s*/, ""))}</p><p class="mu">Engine state: ${esc(state)}. A rule of thumb for breakout trades, not a call on where NIFTY goes; what following it has and has not done is under “Is the reading worth following?”.</p>
      <p class="mu">At this size since ${nice(d.since)} (${d.days_in} session${d.days_in === 1 ? "" : "s"}). NIFTY 50 ${num(r.close, 0)} <span class="${col(r.ret)}">${sgn(r.ret * 100, 2)}%</span>.</p></div>
    <div><div class="rg-big">${num(r.score, 0)}<small> / 100 regime score</small></div><div class="rg-gauge"><i style="left:${Math.max(0, Math.min(100, r.score)).toFixed(1)}%"></i></div>
      <div class="rg-gl"><span>Correction</span><span>Under pressure</span><span>Uptrend</span></div><div class="mini">Size <b>${d.exposure}%</b> of your normal breakout size</div></div></div>`;
  const kp = (l, v, sub, cl = "") => `<div><span>${l}</span><b class="${cl}">${v}</b><small>${sub}</small></div>`;
  const kpis = `<div class="card kp kp6">${[
    kp("Above 50 EMA", num(r.pct50, 0) + "%", `200 DMA ${num(r.pct200, 0)}% · 21 EMA ${num(r.pct20, 0)}%`),
    kp("New highs / lows", `<span class="up">${num(r.nh, 0)}</span> / <span class="dn">${num(r.nl, 0)}</span>`, "52-week, today"),
    kp("Distribution days", num(r.dd_count, 0), "last 25 sessions", r.dd_count <= 2 ? "up" : r.dd_count <= 4 ? "yl" : "dn"),
    kp("India VIX", r.vix == null ? "—" : num(r.vix, 1), r.vix_pct == null ? "" : `${ordn(r.vix_pct)} percentile of 1 year`),
    kp("Advancers / decliners", `<span class="up">${num(r.adv, 0)}</span> / <span class="dn">${num(r.dec, 0)}</span>`, `McClellan ${sgn(r.mcclellan, 0)}`),
    kp("From 3-month high", sgn(r.dd_from_hi * 100, 1) + "%", "NIFTY 50")].join("")}</div>`;
  const why = d.reasons.map(([t, x]) => `<div class="rg-rs" style="--c:${TONE[t]}"><i></i><span>${esc(x)}</span></div>`).join("");
  const comps = Object.entries(d.weights).map(([k, w]) => { const v = r["c_" + k], cc = v >= 65 ? GREEN : v >= 40 ? YELLOW : RED;
    return `<div class="rg-cp"><div class="n"><span>${COMP[k][0]}</span><em>${num(v, 0)} · ${Math.round(w * 100)}%</em></div><div class="rg-bar"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(0)}%;background:${cc}"></i></div><div class="d">${COMP[k][1]}</div></div>`; }).join("");
  // charts over the chosen period
  const take = R.span === "1 year" ? 252 : R.span === "3 years" ? 756 : n, a0 = Math.max(0, n - take), sl = (k) => s[k].slice(a0), dates = s.d.slice(a0), st = s.state.slice(a0);
  const bands = bandsFrom(st, (i) => STATE_COLOR[d.states[i]]), stName = (i) => d.states[st[i]];
  const trS = TR.slice(a0), tk = trS.map((t) => TRENDS.indexOf(t)), tbands = bandsFrom(tk, (i) => TREND_COLOR[TRENDS[i]] || "#56617A");
  const extra = (i) => `<span>${dpill(stName(i))}</span>`, extraT = (i) => `<span>${tpill(trS[i])} ${dpill(stName(i))}</span>`;
  const nifty = lineChart(dates, [{ n: "NIFTY 50", c: "#F0F2F6", v: sl("close"), w: 1.6 }, { n: "50 EMA", c: AMBER, v: sl("ema50"), w: 1.1 }, { n: "200 DMA", c: PURPLE, v: sl("sma200"), w: 1.1 }],
    { h: 280, bands: tbands, log: R.span === "All", fmt: (v) => num(v, 0), extra: extraT });
  const br = lineChart(dates, [{ n: "Above 50 EMA", c: BLUE, v: sl("pct50"), w: 1.5 }, { n: "Above 200 DMA", c: GREEN, v: sl("pct200"), w: 1.3 }], { h: 190, hlines: [[70, GREEN], [30, RED]], fmt: (v) => num(v, 0) + "%" });
  const sc = lineChart(dates, [{ n: "Regime score", c: AMBER, v: sl("score"), w: 1.5 }], { h: 190, bands, hlines: [[65, GREEN], [45, RED]], fmt: (v) => num(v, 0), extra });
  const nh = sl("nh"), nl = sl("nl"), diff = nh.map((x, i) => (x == null || nl[i] == null ? null : x - nl[i]));
  const hl = lineChart(dates, [{ n: "Highs minus lows", c: GREEN, v: diff }], { h: 150, bars: true, barColor: (v) => (v > 0 ? GREEN : RED), fmt: (v) => num(v, 0) });
  const mc = lineChart(dates, [{ n: "McClellan", c: CYAN, v: sl("mcclellan"), w: 1.3 }], { h: 150, hlines: [[0, "#8C96A8"]], fmt: (v) => num(v, 0) });
  const eps = d.episodes.map(([st2, a, b, nd, mv]) => `<tr><td>${dpill(st2)}</td><td>${nice(a)}</td><td>${b === d.asof ? "today" : nice(b)}</td><td class="r">${nd}</td><td class="r ${col(mv)}">${sgn(mv, 1)}%</td></tr>`).join("");
  const card = (t, sub, body) => `<div><h2>${t}${sub ? ` <span>${sub}</span>` : ""}</h2><div class="card pad">${body}</div></div>`;
  return `<div class="rg">${head}${ctl}${warn.map((w) => `<div class="card warn"><div class="note">${esc(w)}</div></div>`).join("")}${hero}${kpis}
    <div class="pf-2">${card("Why", "today's reading in plain words", why)}${card("Components", "score · weight", `<div class="rg-comp">${comps}</div>`)}</div>
    ${card("NIFTY 50 coloured by trend", `${R.span.toLowerCase()} · point at a day for its trend and risk dial`, nifty + legend([["NIFTY 50", "#F0F2F6"], ["50 EMA", AMBER], ["200 DMA", PURPLE], ...TRENDS.map((x) => [x, TREND_COLOR[x], true])]))}
    <div class="pf-2">${card("Breadth", "share of stocks in uptrends", br)}${card("Regime score and the risk dial", "the dial's colours · 65+ strong · under 45 weak", sc)}</div>
    <div class="pf-2">${card("New 52-week highs minus lows", "daily", hl)}${card("McClellan oscillator", "above 0 = advancers gaining", mc)}</div>
    ${evidence(d, R.hz)}
    <h2>The whole history at once <span>after each reading · NIFTY 50 and the average stock</span></h2>${seg("hz", [["20", "Next 20 sessions"], ["10", "Next 10 sessions"], ["60", "Next 60 sessions"]], R.hz, "Horizon")}${forwardCard(d, R.hz)}
    <div class="pf-2"><div><h2>Recent risk-dial changes <span>NIFTY 50 move during each</span></h2><div class="card tw"><table class="tb"><thead><tr><th>Size</th><th>From</th><th>To</th><th class="r">Sessions</th><th class="r">NIFTY</th></tr></thead><tbody>${eps}</tbody></table></div></div>
      ${card("Distribution and follow-through", "", `<div class="rg-txt"><b>Distribution days in the last 25 sessions:</b> ${d.dd_days.map((x) => nice(x).replace(/ \d{4}$/, "")).join(", ") || "none"}.<br>
        A distribution day is NIFTY 50 falling 0.2% or more on higher volume than the day before: big funds selling. Five or six in 25 sessions has preceded most corrections.<br><br>
        <b>Recent follow-through days:</b> ${d.ftd.map(nice).join(", ") || "none"}.<br>A follow-through day is a strong up day (+1.2% or more) on higher volume on day 4 or later of a rally attempt. It is how a new uptrend gets confirmed; most big rallies started with one, but not every one works.</div>`)}</div>
    <div class="note" style="padding:16px 2px">Breadth from ${d.n} stocks (${esc(d.note)}${d.missing ? `, ${d.missing} returned no data` : ""}). Prices: Yahoo Finance daily, adjusted for splits and bonuses; volume for distribution days is the universe's total turnover because Yahoo's index volume is unreliable.
      Built ${esc(String(d.built).slice(0, 16).replace("T", " "))} IST by the nightly “Market data” job with the same engine as the classic app. Every reading uses only data available at that day's close. Breadth for past years is counted on today's index members, so the stocks that later fell out of the index are missing from it and past breadth reads a little stronger than it was. A reading aid, not investment advice.</div></div>`;
}
