// Arka Trades · API (stage 39: loss lines, the check before the open, the fills log and data-job warnings; stage 38: the intraday book sizes by its own number of names; stage 37: exact stops and targets for every book, trade alerts on the website and Telegram, sizing and the 60-session check). Runs on Cloudflare for every request to /api/*.
// Secrets are read by NAME from the Cloudflare project settings and never sent to the browser:
//   ADMIN_USER, ADMIN_PASS, MEMBER_USER, MEMBER_PASS, AUTH_SECRET   sign-in (same names and values as in Streamlit)
//   SUPABASE_URL, SUPABASE_KEY                                      watchlist storage (same as in Streamlit)
//   GEMINI_KEY                                                      Screener and Arka AI (Google Gemini)
//   PINECONE_KEY, PINECONE_HOST (optional: found by name when missing) Arka AI playbook storage, the same Pinecone index Streamlit uses
//   GH_ACTIONS_TOKEN (optional)                                     Daily brief: "Write now / again" starts the morning job on GitHub
//   ARKA_GEMINI_MODEL (optional)                                    a Gemini model to try first for Arka AI, as in Streamlit
//   ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET   live prices from a data-only Angel One account (login, quote and candle calls only)
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (optional)                 trade alerts to your Telegram chat (stage 37); the same values the Daily brief uses
// Optional plain variable: GITHUB_REPO (default below) for the signal files written by the "Signals" workflow.
// Only public market data is fetched, and your own alerts go to your own Telegram chat. Nothing here touches a broker account or places an order.

const REPO = "mohitdevsinghchib644-art/Arka-Trades";
const COOKIE = "arka_s";
const DAYS = 30;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const enc = new TextEncoder();

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const fail = (status, message) => json({ error: message }, status);

// ── sign-in: a signed cookie, nothing stored on the server ──
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}
function same(a, b) {                                   // comparison that does not stop at the first difference
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function makeToken(env, role, user) {
  const body = b64u(enc.encode(JSON.stringify({ r: role, u: user, x: Date.now() + DAYS * 864e5 })));
  return body + "." + (await hmac(env.AUTH_SECRET, body));
}
async function readToken(env, request) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]+)"));
  if (!m || !env.AUTH_SECRET) return null;
  const [body, sig] = m[1].split(".");
  if (!body || !sig || !same(sig, await hmac(env.AUTH_SECRET, body))) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return p.x > Date.now() && (p.r === "admin" || p.r === "member") ? { role: p.r, user: p.u, exp: p.x } : null;
  } catch { return null; }
}
const cookie = (value, maxAge) => `${COOKIE}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;

async function login(env, request) {
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 16) return fail(503, "Sign-in is not set up yet: add AUTH_SECRET in the Cloudflare project settings.");
  if (!(env.ADMIN_PASS || env.MEMBER_PASS)) return fail(503, "Sign-in is not set up yet: add ADMIN_USER and ADMIN_PASS in the Cloudflare project settings.");
  let b = {};
  try { b = await request.json(); } catch { /* empty body */ }
  const u = String(b.user || "").trim(), p = String(b.pass || "").trim();
  let role = null;
  if (env.ADMIN_USER && env.ADMIN_PASS && same(u, env.ADMIN_USER) && same(p, env.ADMIN_PASS)) role = "admin";
  else if (env.MEMBER_USER && env.MEMBER_PASS && same(u.toLowerCase(), String(env.MEMBER_USER).toLowerCase()) && same(p.toLowerCase(), String(env.MEMBER_PASS).toLowerCase())) role = "member";
  if (!role) return fail(401, "That user name or password is not right.");
  return json({ role, user: u }, 200, { "set-cookie": cookie(await makeToken(env, role, u), DAYS * 86400) });
}

// ── market data (Yahoo Finance, public) ──
const SYM_OK = /^[A-Z0-9^][A-Z0-9&._=\-^]{0,24}$/;
const ySym = (s) => (/[\^=.]|-USD$/.test(s) ? s : s + ".NS");          // plain names are NSE stocks; indices and currencies pass through
function thin(arr, n) {                                                 // at most n points, always keeping the last one
  const a = arr.filter((v) => v != null);
  if (a.length <= n) return a.map((v) => +v.toFixed(2));
  const out = [];
  for (let i = 0; i < n; i++) out.push(+a[Math.round((i * (a.length - 1)) / (n - 1))].toFixed(2));
  return out;
}
async function yahoo(path, ctx, ttl) {
  const url = "https://query1.finance.yahoo.com" + path;
  const cache = typeof caches !== "undefined" && caches.default;
  const key = new Request(url);
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!r.ok) throw new Error("Yahoo answered " + r.status);
  const data = await r.json();
  if (cache) {
    const put = cache.put(key, new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": `max-age=${ttl}` } }));
    ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put;
  }
  return data;
}
export function quoteFrom(sym, data) {
  const res = data && data.chart && data.chart.result && data.chart.result[0];
  if (!res || !res.meta) return { sym, ok: false };
  const m = res.meta, q0 = ((res.indicators || {}).quote || [{}])[0], closes = q0.close || [];
  const price = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
  if (price == null) return { sym, ok: false };
  // today in 5-minute steps as [minutes since 09:15 IST, price] (the watchlist's chart column), every second bar and always the last one
  const ts = res.timestamp || [], off = m.gmtoffset ?? 19800, all = [];
  for (let i = 0; i < ts.length; i++) if (closes[i] != null) all.push([Math.floor((((ts[i] + off) % 86400) + 86400) % 86400 / 60) - 555, +closes[i].toFixed(2)]);
  const pts = all.filter((_, i) => i % 2 === 0 || i === all.length - 1), open = (q0.open || []).find((v) => v != null);
  return { sym, ok: true, name: m.longName || m.shortName || "", price, prev, chg: prev ? price - prev : null, pct: prev ? (price / prev - 1) * 100 : null,
           high: m.regularMarketDayHigh ?? null, low: m.regularMarketDayLow ?? null, vol: m.regularMarketVolume ?? null,
           hi52: m.fiftyTwoWeekHigh ?? null, lo52: m.fiftyTwoWeekLow ?? null, t: m.regularMarketTime ?? null, cur: m.currency || "", spark: thin(closes, 36), open: open != null ? +open.toFixed(2) : null, pts };
}
async function quotes(url, ctx, env) {
  const list = [...new Set((url.searchParams.get("s") || "").toUpperCase().split(",").map((s) => s.trim()).filter((s) => SYM_OK.test(s)))].slice(0, 40);
  const out = await Promise.all(list.map(async (sym) => {
    try { return quoteFrom(sym, await yahoo(`/v8/finance/chart/${encodeURIComponent(ySym(sym))}?range=1d&interval=5m&includePrePost=false`, ctx, 45)); }
    catch { return { sym, ok: false }; }
  }));
  let live = 0;
  try { live = await angelOverlay(env, ctx, out); } catch { /* Angel One is an extra: Yahoo prices stay when it fails */ }
  return json({ quotes: out, at: Date.now(), live });
}
// ── Angel One SmartAPI: live prices and intraday candles. DATA CALLS ONLY: this file never calls an order, GTT, funds or
// portfolio endpoint. Secrets (names only): ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET. The session token stays
// in the Worker's cache and is never sent to the browser. Symbol -> token comes from angel_tokens.json, written nightly by "Market data".
const ANGEL = "https://apiconnect.angelone.in";
// the site's index symbols (Yahoo's names) -> the names Angel One may use for the same index, letters and digits only
const ANGEL_IX = { "^NSEI": ["NIFTY50", "NIFTY"], "^NSEBANK": ["NIFTYBANK", "BANKNIFTY"], "^INDIAVIX": ["INDIAVIX"], "^CRSLDX": ["NIFTY500"], "^NSMIDCP": ["NIFTYNEXT50", "NIFTYJR"],
  "^CRSMID": ["NIFTYMIDCAP100", "NIFTYMID100", "MIDCAP100"], "NIFTY_MIDCAP_100.NS": ["NIFTYMIDCAP100", "NIFTYMID100", "MIDCAP100"], "^CNXSC": ["NIFTYSMLCAP100", "NIFTYSMALLCAP100", "NIFTYSMALL100", "SMALLCAP100"], "NIFTY_SMLCAP_100.NS": ["NIFTYSMLCAP100", "NIFTYSMALLCAP100", "NIFTYSMALL100", "SMALLCAP100"],
  "NIFTY_FIN_SERVICE.NS": ["NIFTYFINSERVICE", "NIFTYFINANCIALSERVICES", "FINNIFTY"], "NIFTY_PVT_BANK.NS": ["NIFTYPVTBANK", "NIFTYPRIVATEBANK"], "^CNXPSUBANK": ["NIFTYPSUBANK"], "^CNXIT": ["NIFTYIT"],
  "^CNXAUTO": ["NIFTYAUTO"], "^CNXFMCG": ["NIFTYFMCG"], "^CNXPHARMA": ["NIFTYPHARMA"], "^CNXMETAL": ["NIFTYMETAL"], "^CNXENERGY": ["NIFTYENERGY"], "^CNXREALTY": ["NIFTYREALTY"], "^CNXMEDIA": ["NIFTYMEDIA"],
  "^CNXINFRA": ["NIFTYINFRA", "NIFTYINFRASTRUCTURE"], "^CNXPSE": ["NIFTYPSE"], "^CNXCMDT": ["NIFTYCOMMODITIES"], "^CNXCONSUM": ["NIFTYCONSUMPTION", "NIFTYINDIACONSUMPTION"], "^CNXMNC": ["NIFTYMNC"], "^CNXSERVICE": ["NIFTYSERVSECTOR", "NIFTYSERVICESSECTOR"] };
const angelToken = (T, sym) => { const names = ANGEL_IX[sym]; if (!names) return (T.s || {})[sym] || (T.i || {})[String(sym).replace(/[^A-Z0-9]/g, "")] || null;      // stage 66: or any NSE index by its Angel One name
  for (const n of names) { const t = (T.i || {})[n] || (T.s || {})[n]; if (t) return t; } return ANGEL_FIX[sym] || null; };
// Angel One's own published index tokens (SmartAPI forum announcement of the AMXIDX indices), used when the nightly symbol list has no index names yet.
const ANGEL_FIX = { "^NSEI": "99926000", "^NSEBANK": "99926009", "^CRSMID": "99926011", "NIFTY_MIDCAP_100.NS": "99926011", "^NSMIDCP": "99926013", "^INDIAVIX": "99926017", "^CNXSC": "99926032", "NIFTY_SMLCAP_100.NS": "99926032" };
const angelOn = (env) => !!(env && env.ANGEL_API_KEY && env.ANGEL_CLIENT_CODE && env.ANGEL_PIN && env.ANGEL_TOTP_SECRET);
export async function totp(secret, at = Date.now()) {       // RFC 6238, 30 seconds, 6 digits, SHA-1 (what Angel One's QR code uses)
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", clean = String(secret).toUpperCase().replace(/[^A-Z2-7]/g, ""); let bits = "";
  for (const ch of clean) bits += abc.indexOf(ch).toString(2).padStart(5, "0");
  const key = new Uint8Array(Math.floor(bits.length / 8)); for (let i = 0; i < key.length; i++) key[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const msg = new Uint8Array(8); let c = Math.floor(at / 30000); for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]), h = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, "0");
}
// stage 41.1: Angel One's gateway (a web firewall) answers HTTP 403 with an HTML "Request Rejected" page to requests without a browser-like User-Agent
const angelHead = (env, jwt) => ({ "content-type": "application/json", accept: "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "x-usertype": "USER", "x-sourceid": "WEB", "x-clientlocalip": "127.0.0.1", "x-clientpublicip": "127.0.0.1",
  "x-macaddress": "00:00:00:00:00:00", "x-privatekey": env.ANGEL_API_KEY, ...(jwt ? { authorization: "Bearer " + jwt } : {}) });
async function angelLogin(env, ctx, fresh = false) {        // one login is reused for 5 hours; a failed login is not retried for 90 seconds
  const cache = typeof caches !== "undefined" && caches.default, key = new Request("https://cache.arka/angel-session");
  if (cache && !fresh) { const hit = await cache.match(key); if (hit) { const v = await hit.json(); if (v.err) throw new Error(v.err); return v.jwt; } }
  let v;
  try {
    const r = await fetch(ANGEL + "/rest/auth/angelbroking/user/v1/loginByPassword", { method: "POST", headers: angelHead(env), body: JSON.stringify({ clientcode: env.ANGEL_CLIENT_CODE, password: env.ANGEL_PIN, totp: await totp(env.ANGEL_TOTP_SECRET) }) });
    const raw = await r.text(), d = (() => { try { return JSON.parse(raw); } catch { return null; } })(), sid = (raw.match(/support ID[^0-9]*([0-9]{6,})/i) || [])[1];
    v = d && d.status && d.data && d.data.jwtToken ? { jwt: d.data.jwtToken } : { err: "Angel One login refused: " + String((d && (d.message || d.errorcode)) || "HTTP " + r.status + (sid ? ` (gateway "Request Rejected", support ID ${sid})` : "")).slice(0, 160) };
  } catch (e) { v = { err: "Angel One could not be reached: " + String(e.message || e).slice(0, 80) }; }
  if (cache) { const put = cache.put(key, new Response(JSON.stringify(v), { headers: { "cache-control": `max-age=${v.jwt ? 18000 : 90}` } })); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; }
  if (v.err) throw new Error(v.err);
  return v.jwt;
}
async function angelCall(env, ctx, path, body) {            // a data call; logs in again once if the session has expired
  for (const fresh of [false, true]) {
    const jwt = await angelLogin(env, ctx, fresh), r = await fetch(ANGEL + path, { method: "POST", headers: angelHead(env, jwt), body: JSON.stringify(body) }), d = await r.json().catch(() => null);
    if (d && d.status) return d.data;
    const why = String((d && (d.message || d.errorcode)) || "HTTP " + r.status);
    if (fresh || !/token|session|AG8001|AG8002|AB8050|AB8051|AB1010|401/i.test(why + " " + r.status)) throw new Error("Angel One: " + why.slice(0, 120));
  }
}
// stage 60: an index is a calculated number. Nobody trades it, so it has no volume and no order book; its futures contract has both.
// The order-flow views of an index read the nearest contract that has not expired. T.f = { NIFTY: [["2026-12-29", "token", lot], ...] } comes from the Market data job.
export const angelFut = (T, sym, today) => { const list = ((T && T.f) || {})[sym]; if (!Array.isArray(list)) return null;
  const live = list.filter((x) => Array.isArray(x) && /^\d{4}-\d{2}-\d{2}$/.test(String(x[0])) && String(x[0]) >= today && /^\d+$/.test(String(x[1]))).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return live.length ? { exp: String(live[0][0]), tk: String(live[0][1]), lot: +live[0][2] || null } : null; };
const FUT_MISS = (sym) => "No futures contract for " + sym + " in the ticker list. Only indices with futures have one; if this is NIFTY or BANKNIFTY, run the Market data job once.";
async function angelTokens(env, ctx) {                      // {SYMBOL: token} for NSE shares, plus the two indices
  const t = await repoFile(env, ctx, "angel_tokens.json", 900, "market-data");
  try { return t ? JSON.parse(t) : null; } catch { return null; }
}
const angelTime = (s) => { const m = /^(\d{2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(s || "")); if (!m) return null; const mo = "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(m[2]) / 3;
  return mo < 0 || mo % 1 || +m[3] < 2000 ? null : Math.floor(Date.UTC(+m[3], mo, +m[1], +m[4], +m[5], +m[6]) / 1000) - 19800; };      // an index has no trade time: Angel One sends 01-Jan-1970 for it
async function angelQuotes(env, ctx, syms) {                // -> {SYMBOL: Angel's quote row}; up to 50 tokens a call
  const T = await angelTokens(env, ctx); if (!T) throw new Error("angel_tokens.json is not on the market-data branch yet: run the Market data job once");
  const want = {}; for (const s of syms) { const tk = angelToken(T, s); if (tk && !want[String(tk)]) want[String(tk)] = s; }
  const ids = Object.keys(want).slice(0, 50), out = {}; if (!ids.length) return out;
  const d = await angelCall(env, ctx, "/rest/secure/angelbroking/market/v1/quote/", { mode: "FULL", exchangeTokens: { NSE: ids } });
  for (const q of (d && d.fetched) || []) { const s = want[String(q.symbolToken)]; if (s) out[s] = q; }
  return out;
}
export async function angelOverlay(env, ctx, out) {         // Angel One's live numbers on top of the Yahoo rows; a row Yahoo could not give is built from Angel One alone
  if (!angelOn(env)) return 0;
  const rows = out.filter((q) => q && q.sym && (ANGEL_IX[q.sym] || /^[A-Z0-9&_-]+$/.test(q.sym))); if (!rows.length) return 0;
  const A = await angelQuotes(env, ctx, rows.map((q) => q.sym)); let n = 0;
  for (const q of rows) { const a = A[q.sym]; if (!a || !(a.ltp > 0)) continue; const prev = a.close > 0 ? a.close : q.prev, t = angelTime(a.exchTradeTime) ?? angelTime(a.exchFeedTime) ?? Math.floor(Date.now() / 1000);
    if (!q.ok) Object.assign(q, { ok: true, name: "", hi52: a["52WeekHigh"] > 0 ? a["52WeekHigh"] : null, lo52: a["52WeekLow"] > 0 ? a["52WeekLow"] : null, cur: "INR", spark: [], pts: [], high: null, low: null, open: null, vol: null });
    Object.assign(q, { price: a.ltp, prev: prev ?? null, chg: prev ? a.ltp - prev : null, pct: prev ? (a.ltp / prev - 1) * 100 : null, high: a.high > 0 ? a.high : q.high, low: a.low > 0 ? a.low : q.low,
      open: a.open > 0 ? a.open : q.open, vol: a.tradeVolume ?? q.vol, t, live: true }); n++; }
  return n;
}
const ANGEL_INT = { ONE_MINUTE: 30, THREE_MINUTE: 60, FIVE_MINUTE: 100, FIFTEEN_MINUTE: 200, THIRTY_MINUTE: 200, ONE_HOUR: 400, ONE_DAY: 2000 };       // most days one call may ask for
export async function angelApi(env, ctx, url) {
  const op = url.searchParams.get("op") || "status";
  if (op === "status") {                                    // a health check that shows which step fails, never a secret
    const st = { secrets: { ANGEL_API_KEY: !!env.ANGEL_API_KEY, ANGEL_CLIENT_CODE: !!env.ANGEL_CLIENT_CODE, ANGEL_PIN: !!env.ANGEL_PIN, ANGEL_TOTP_SECRET: !!env.ANGEL_TOTP_SECRET }, tokens: null, login: null, quote: null };
    if (!angelOn(env)) return json({ ...st, ok: false, next: "Add the four ANGEL_ secrets in Cloudflare (type Secret), then deploy again." });
    const T = await angelTokens(env, ctx); st.tokens = T ? Object.keys(T.s || {}).length : 0; st.indices = T ? Object.keys(ANGEL_IX).filter((k) => angelToken(T, k)).length + " of " + Object.keys(ANGEL_IX).length + " site indices matched" : null; st.unmatched = T ? Object.keys(ANGEL_IX).filter((k) => !angelToken(T, k)) : null;
    if (url.searchParams.get("names") === "1" && T) st.angel_index_names = Object.keys(T.i || {}).filter((k) => /NIFTY|VIX/.test(k)).sort();
    try { await angelLogin(env, ctx, url.searchParams.get("fresh") === "1"); st.login = "ok"; } catch (e) { st.login = String(e.message); return json({ ...st, ok: false, next: "Check the client code, PIN and TOTP secret. The TOTP secret is the letters printed under the QR code, not the 6-digit code." }); }
    if (!st.tokens) return json({ ...st, ok: false, next: "Run the Market data job once: it writes the symbol list Angel One needs." });
    try { const q = await angelQuotes(env, ctx, ["RELIANCE", "^NSEI"]); st.quote = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, { ltp: v.ltp, close: v.close, time: angelTime(v.exchTradeTime) ? v.exchTradeTime : angelTime(v.exchFeedTime) ? v.exchFeedTime : "no trade time (index)" }])); }
    catch (e) { st.quote = String(e.message); return json({ ...st, ok: false, next: "Login works but the price call failed. Send this line to fix it." }); }
    return json({ ...st, ok: Object.keys(st.quote).length > 0, next: Object.keys(st.quote).length ? "Live prices are on." : "Angel One returned no rows for RELIANCE and NIFTY." });
  }
  if (!angelOn(env)) return fail(503, "Angel One is not set up.");
  try {
    if (op === "quote") { const syms = (url.searchParams.get("s") || "").toUpperCase().split(",").map((x) => x.trim()).filter((x) => SYM_OK.test(x)).slice(0, 50), q = await angelQuotes(env, ctx, syms);
      return json({ at: Date.now(), quotes: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, { ltp: v.ltp, open: v.open, high: v.high, low: v.low, prev: v.close, pct: v.percentChange, vol: v.tradeVolume, oi: v.opnInterest ?? null, buy: v.totBuyQuan ?? null, sell: v.totSellQuan ?? null, hi52: v["52WeekHigh"] > 0 ? v["52WeekHigh"] : null, lo52: v["52WeekLow"] > 0 ? v["52WeekLow"] : null, t: angelTime(v.exchTradeTime) ?? angelTime(v.exchFeedTime) ?? Math.floor(Date.now() / 1000) }])) }); }
    if (op === "depth") {                                   // stage 50: the five best bids and offers for one share, straight from Angel One's quote (read only)
      const sym = (url.searchParams.get("s") || "").toUpperCase().trim(), fut = url.searchParams.get("x") === "fut"; if (!SYM_OK.test(sym)) return fail(400, "Which share?");
      let v, FU = null;
      if (fut) { FU = angelFut(await angelTokens(env, ctx), sym, istNow().toISOString().slice(0, 10)); if (!FU) return fail(404, FUT_MISS(sym));      // the index's nearest futures contract: the same read-only quote call, on the futures segment
        const d = await angelCall(env, ctx, "/rest/secure/angelbroking/market/v1/quote/", { mode: "FULL", exchangeTokens: { NFO: [FU.tk] } }); v = ((d && d.fetched) || []).find((q) => String(q.symbolToken) === FU.tk) || null; }
      else v = (await angelQuotes(env, ctx, [sym]))[sym];
      if (!v) return fail(404, "No Angel One quote for " + sym + (fut ? " futures." : "."));
      const lv = (a) => (Array.isArray(a) ? a.slice(0, 5).map((x) => ({ price: +x.price || 0, quantity: +x.quantity || 0, orders: +x.orders || 0 })) : []), dp = v.depth || {};
      return json({ sym, at: Date.now(), time: angelTime(v.exchTradeTime) ? v.exchTradeTime : v.exchFeedTime || null, ltp: v.ltp, prev: v.close, open: v.open, high: v.high, low: v.low, vwap: v.avgPrice > 0 ? v.avgPrice : null, lastQty: v.lastTradeQty ?? null, vol: v.tradeVolume ?? null,
        totBuy: v.totBuyQuan ?? 0, totSell: v.totSellQuan ?? 0, lower: v.lowerCircuit > 0 ? v.lowerCircuit : null, upper: v.upperCircuit > 0 ? v.upperCircuit : null, buy: lv(dp.buy), sell: lv(dp.sell), ...(FU ? { fut: { exp: FU.exp, lot: FU.lot }, oi: v.opnInterest ?? null } : {}) });
    }
    if (op === "find") {                                    // stage 53: tickers that start with, or contain, what was typed. Reads the saved list only; no call to Angel One
      const q = (url.searchParams.get("q") || "").toUpperCase().replace(/[^A-Z0-9&_-]/g, "").slice(0, 20), T = await angelTokens(env, ctx); if (!T || !T.s) return fail(503, "The ticker list is not ready: run the Market data job once.");
      if (!q) return json({ q, hits: [] }); const F = T.f || {}, keys = [...new Set([...Object.keys(T.s), ...Object.keys(F)])], a = keys.filter((k) => k.startsWith(q)).sort((x, y) => x.length - y.length || (x < y ? -1 : 1)), b = q.length >= 3 ? keys.filter((k) => !k.startsWith(q) && k.includes(q)).sort() : [];
      return json({ q, hits: [...a, ...b].slice(0, 12).map((s) => ({ s, t: F[s] ? "FUT" : (T.t || {})[s] || "" })), n: keys.length });
    }
    if (op === "scan") {                                    // stage 55: the flow scanner. Up to 12 shares a call: one quote call and their saved delivery and options files
      const syms = [...new Set((url.searchParams.get("s") || "").toUpperCase().split(",").map((x) => x.trim()).filter((x) => SYM_OK.test(x)))].slice(0, 12); if (!syms.length) return fail(400, "Which shares?");
      const now = istNow(), today = now.toISOString().slice(0, 10), mins = Math.min(930, Math.max(556, now.getUTCHours() * 60 + now.getUTCMinutes())), Q = await angelQuotes(env, ctx, syms), files = await Promise.all(syms.map((s) => (Q[s] ? flowFiles(env, ctx, s) : null)));
      return json({ at: now.toISOString().slice(0, 16).replace("T", " "), rows: syms.map((s, i) => (Q[s] ? flowFacts(s, Q[s], files[i].D, files[i].X, mins, today) : { sym: s, miss: true })) });
    }
    if (op === "candles") {                                 // intraday or daily candles for one share: ?s=SBIN&i=FIVE_MINUTE&days=5
      const sym = (url.searchParams.get("s") || "").toUpperCase().trim(), iv = url.searchParams.get("i") || "FIVE_MINUTE"; if (!SYM_OK.test(sym) || !ANGEL_INT[iv]) return fail(400, "Which share and interval?");
      const fut = url.searchParams.get("x") === "fut", T = await angelTokens(env, ctx), FU = fut ? angelFut(T, sym, istNow().toISOString().slice(0, 10)) : null, tk = fut ? FU && FU.tk : T && angelToken(T, sym); if (!tk) return fail(404, fut ? FUT_MISS(sym) : "No Angel One token for " + sym + ".");
      const days = Math.max(1, Math.min(ANGEL_INT[iv], +url.searchParams.get("days") || 5)), ist = (ms) => new Date(ms + 19800000).toISOString().slice(0, 16).replace("T", " "), now = Date.now();
      const pull = async () => (await angelCall(env, ctx, "/rest/secure/angelbroking/historical/v1/getCandleData", { exchange: fut ? "NFO" : "NSE", symboltoken: String(tk), interval: iv, fromdate: ist(now - days * 86400000), todate: ist(now) })) || [];
      const rows = iv === "ONE_DAY" && !fut ? (await cached(`angel-day/${tk}/${days}`, 900, async () => ({ rows: await pull() }), ctx, 86400)).rows || [] : await pull();      // stage 66: daily candles kept 15 minutes
      return json({ sym, interval: iv, ...(FU ? { fut: { exp: FU.exp, lot: FU.lot } } : {}), t: rows.map((r) => r[0]), o: rows.map((r) => r[1]), h: rows.map((r) => r[2]), l: rows.map((r) => r[3]), c: rows.map((r) => r[4]), v: rows.map((r) => r[5]) });
    }
  } catch (e) { return fail(502, String(e.message || e).slice(0, 160)); }
  return fail(400, "Unknown request.");
}
const ret = (c, n) => (c.length > n && c[c.length - 1 - n] ? (c[c.length - 1] / c[c.length - 1 - n] - 1) * 100 : null);
export function stockFrom(sym, day, hist) {
  const q = quoteFrom(sym, day);
  const res = hist && hist.chart && hist.chart.result && hist.chart.result[0];
  const c = res ? (((res.indicators || {}).quote || [{}])[0].close || []).filter((v) => v != null) : [];
  const avg = (n) => (c.length >= n ? c.slice(-n).reduce((a, b) => a + b, 0) / n : null);
  const a50 = avg(50), a200 = avg(200);
  return { ...q, r1w: ret(c, 5), r1m: ret(c, 21), r3m: ret(c, 63), r6m: ret(c, 126), r1y: ret(c, 252), a50, a200,
           trend: a50 == null || !q.ok ? null : q.price > a50 && (a200 == null || q.price > a200) ? "up" : q.price < a50 && (a200 == null || q.price < a200) ? "down" : "side",
           year: thin(c, 120) };
}
async function stock(url, ctx) {
  const sym = (url.searchParams.get("s") || "").toUpperCase().trim();
  if (!SYM_OK.test(sym)) return fail(400, "Unknown symbol.");
  const y = encodeURIComponent(ySym(sym));
  try {
    const [day, hist] = await Promise.all([yahoo(`/v8/finance/chart/${y}?range=1d&interval=5m&includePrePost=false`, ctx, 45),
                                           yahoo(`/v8/finance/chart/${y}?range=1y&interval=1d`, ctx, 900)]);
    return json(stockFrom(sym, day, hist));
  } catch (e) { return fail(502, "Prices are not available right now. " + e.message); }
}
// Daily candles with split and dividend history: what the Portfolio maths needs (growth chart, XIRR, risk, trailing stops, dividends).
const dayOf = (t, off) => new Date((t + off) * 1000).toISOString().slice(0, 10);
export function historyFrom(sym, data, full = false) {
  const res = data && data.chart && data.chart.result && data.chart.result[0];
  if (!res || !res.timestamp) return { sym, ok: false };
  const off = (res.meta && res.meta.gmtoffset) || 19800, q = ((res.indicators || {}).quote || [{}])[0], r2 = (v) => (v == null ? null : +v.toFixed(2));
  const rows = new Map();                               // one row per day, the last one wins; days with no close are dropped
  const adj = (((res.indicators || {}).adjclose || [])[0] || {}).adjclose || null, raw = (v) => (v == null ? null : +v);
  res.timestamp.forEach((t, i) => { const c = q.close && q.close[i]; if (c != null) rows.set(dayOf(t, off), [r2(c), r2(q.high && q.high[i]), r2(q.low && q.low[i]), (q.volume && q.volume[i]) || 0, r2(q.open && q.open[i]),
    full ? [raw(q.open && q.open[i]), raw(q.high && q.high[i]), raw(q.low && q.low[i]), raw(c), adj ? raw(adj[i]) : null] : null]); });
  const d = [...rows.keys()].sort(), col = (k) => d.map((x) => rows.get(x)[k]);
  const ev = res.events || {}, list = (o, f) => Object.values(o || {}).map(f).filter((x) => x[1] > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (full) { const f = d.map((x) => rows.get(x)[5]);                // full precision, and Yahoo's adjusted close (the Backtest lab adjusts like yfinance auto_adjust)
    return { sym, ok: d.length > 0, d, o: f.map((x) => x[0]), h: f.map((x) => x[1]), l: f.map((x) => x[2]), c: f.map((x) => x[3]), a: f.map((x) => x[4]), v: col(3), full: true }; }
  return { sym, ok: d.length > 0, d, c: col(0), h: col(1), l: col(2), v: col(3), o: col(4),
           splits: list(ev.splits, (x) => [dayOf(x.date, off), x.denominator ? x.numerator / x.denominator : 0]),
           divs: list(ev.dividends, (x) => [dayOf(x.date, off), +Number(x.amount).toFixed(4)]) };
}
export function isDaily(d) {                              // true when the dates are trading days, not weeks or months (median gap of the last 60 rows)
  if (!d || d.length < 8) return true;
  const t = d.slice(-60).map((x) => Date.parse(x)), g = t.slice(1).map((x, i) => (x - t[i]) / 864e5).sort((a, b) => a - b);
  return g[Math.floor(g.length / 2)] <= 4;
}
export function giftFrom(j) {                              // NSE marketStatus → GIFT Nifty last price and change
  const g = j && (j.giftnifty || j.giftNifty); if (!g) return null;
  const n = (v) => { const x = Number(String(v ?? "").replace(/,/g, "")); return isFinite(x) ? x : null; }, price = n(g.LASTPRICE ?? g.lastPrice);
  if (!(price > 0)) return null;
  return { price, pts: n(g.DAYCHANGE ?? g.dayChange), chg: n(g.PERCHANGE ?? g.perChange), expiry: g.EXPIRYDATE || g.expiryDate || "", at: g.TIMESTMP || g.timestamp || "" };
}
async function gift(ctx) {                                 // GIFT Nifty futures (NSE IX), as NSE's own site shows it
  return json(await cached("gift", 60, async () => {
    const h = { "user-agent": UA, accept: "application/json,text/plain,*/*", "accept-language": "en-US,en;q=0.9", referer: "https://www.nseindia.com/" };
    let r = await fetch("https://www.nseindia.com/api/marketStatus", { headers: h });
    if (!r.ok) {                                           // NSE wants its cookies first
      const home = await fetch("https://www.nseindia.com/", { headers: { ...h, accept: "text/html" } });
      const ck = (home.headers.get("set-cookie") || "").split(/,(?=\s*[A-Za-z0-9_]+=)/).map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
      r = await fetch("https://www.nseindia.com/api/marketStatus", { headers: { ...h, cookie: ck } });
    }
    if (!r.ok) throw new Error("NSE answered " + r.status);
    const g = giftFrom(await r.json()); if (!g) throw new Error("NSE sent no GIFT Nifty price");
    return { ok: true, ...g };
  }, ctx, 86400).catch((e) => ({ ok: false, err: e.message })));
}
async function history(url, ctx) {
  const list = [...new Set((url.searchParams.get("s") || "").toUpperCase().split(",").map((s) => s.trim()).filter((s) => SYM_OK.test(s)))].slice(0, 6);     // few per call: a free Worker has little CPU time per request
  const range = ["1y", "2y", "5y", "10y", "max"].includes(url.searchParams.get("range")) ? url.searchParams.get("range") : "5y";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("from") || "") ? url.searchParams.get("from") : null, full = url.searchParams.get("full") === "1";
  const out = await Promise.all(list.map(async (sym) => {
    // Yahoo answers range=max with one candle a month, so the whole history is asked for by dates; and any answer that is not daily is asked for again by dates
    const base = `/v8/finance/chart/${encodeURIComponent(ySym(sym))}?interval=1d&events=div%2Csplits&`, yrs = { "1y": 1, "2y": 2, "5y": 5, "10y": 10 }[range];
    const byDate = (from) => base + `period1=${from}&period2=9999999999`, start = yrs ? Math.floor(Date.now() / 864e5 - yrs * 365.25) * 86400 : 0;
    try {
      if (from) { const h = historyFrom(sym, await yahoo(byDate(Math.floor(Date.parse(from + "T00:00:00+05:30") / 1000)), ctx, 1800), full); return { ...h, daily: h.ok ? isDaily(h.d) : false }; }      // from a date (midnight in India), as yfinance start=
      const ttl = full ? 300 : 1800;                    // Arka AI (range + full) reads today's candle: 5 minutes, as Streamlit's cache
      let h = historyFrom(sym, await yahoo(yrs ? base + "range=" + range + (full ? "&includeAdjustedClose=true" : "") : byDate(0), ctx, ttl), full);      // its own cache entry, kept 5 minutes
      if (h.ok && !isDaily(h.d)) { const again = historyFrom(sym, await yahoo(byDate(start), ctx, ttl), full); if (again.ok && (isDaily(again.d) || again.d.length > h.d.length)) h = again; }
      return { ...h, daily: h.ok ? isDaily(h.d) : false };
    } catch { return { sym, ok: false }; }
  }));
  return json({ history: out, at: Date.now() }, 200, { "cache-control": `private, max-age=${full && !from ? 240 : 600}` });
}
// Home page: for each index, currency or commodity, the numbers the classic Home shows (home_page._metrics): last price,
// change, open, day range, yesterday's high and low, 1-week / 1-month / year-to-date change, 52-week range, a 1-month sparkline,
// and for the symbols in full= the year of closes (NIFTY chart, 200-day average, VIX percentile). One year of daily candles each.
export function overviewFrom(sym, data, full) {
  const res = data && data.chart && data.chart.result && data.chart.result[0];
  if (!res || !res.timestamp) return { sym, ok: false };
  const off = (res.meta && res.meta.gmtoffset) || 19800, q = ((res.indicators || {}).quote || [{}])[0], byDay = new Map();
  res.timestamp.forEach((t, i) => { const c = q.close && q.close[i]; if (c != null && c > 0) byDay.set(dayOf(t, off), { c, o: q.open && q.open[i], h: q.high && q.high[i], l: q.low && q.low[i] }); });
  const d = [...byDay.keys()].sort(), r = d.map((x) => byDay.get(x)), n = d.length;
  if (n < 2) return { sym, ok: false };
  const pos = (v) => (v != null && isFinite(v) && v > 0 ? v : null), last = r[n - 1], prv = r[n - 2], price = last.c, prev = prv.c, day = d[n - 1];
  const back = (days) => { const cut = new Date(Date.parse(day) - days * 864e5).toISOString().slice(0, 10); let v = null; for (let i = 0; i < n && d[i] <= cut; i++) v = r[i].c; return v; };
  const y0 = (() => { let v = null; for (let i = 0; i < n && d[i] < day.slice(0, 4) + "-01-01"; i++) v = r[i].c; return v; })();
  const yr = new Date(Date.parse(day) - 365 * 864e5).toISOString().slice(0, 10), tail = r.filter((_, i) => d[i] > yr).map((x) => x.c);
  const chg = (ref) => (ref ? (price / ref - 1) * 100 : null), w1 = back(7), m1 = back(30);
  const out = { sym, ok: true, d: day, price, prev, pts: price - prev, chg: chg(prev), open: pos(last.o), high: pos(last.h), low: pos(last.l), pdh: pos(prv.h), pdl: pos(prv.l),
    w1: chg(w1), m1: chg(m1), ytd: chg(y0), hi52: Math.max(...tail), lo52: Math.min(...tail), spark: r.slice(-23).map((x) => +x.c.toFixed(4)) };
  if (full) out.series = { d, c: r.map((x) => +x.c.toFixed(4)) };
  return out;
}
const marketHours = () => { const t = new Date(Date.now() + 330 * 60000), m = t.getUTCHours() * 60 + t.getUTCMinutes(); return t.getUTCDay() >= 1 && t.getUTCDay() <= 5 && m >= 540 && m <= 945; };
async function overview(url, ctx, env) {
  const pick = (k) => [...new Set((url.searchParams.get(k) || "").toUpperCase().split(",").map((x) => x.trim()).filter((x) => SYM_OK.test(x)))];
  const list = pick("s").slice(0, 15), full = new Set(pick("full")), ttl = marketHours() ? 60 : 900;
  const cache = typeof caches !== "undefined" && caches.default;
  const out = await Promise.all(list.map(async (sym) => {
    const key = new Request(`https://cache.arka/ov/${encodeURIComponent(sym)}?f=${full.has(sym) ? 1 : 0}`);
    if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
    let o;
    try { o = overviewFrom(sym, await yahoo(`/v8/finance/chart/${encodeURIComponent(ySym(sym))}?range=1y&interval=1d&includePrePost=false`, ctx, ttl), full.has(sym)); }
    catch { o = { sym, ok: false }; }
    if (cache && o.ok) { const put = cache.put(key, new Response(JSON.stringify(o), { headers: { "cache-control": `max-age=${ttl}` } })); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; }
    return o;
  }));
  // An index Yahoo has no answer for (Midcap 100 and Smallcap 100, most days) is filled from Angel One, in or out of market hours.
  const miss = out.filter((o) => !o.ok && ANGEL_IX[o.sym]).map((o) => o.sym);
  if (miss.length && angelOn(env)) { try { const A = await angelQuotes(env, ctx, miss), day = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    for (let i = 0; i < out.length; i++) { const a = A[out[i].sym]; if (out[i].ok || !a || !(a.ltp > 0) || !(a.close > 0)) continue;
      out[i] = { sym: out[i].sym, ok: true, d: day, price: a.ltp, prev: a.close, pts: a.ltp - a.close, chg: (a.ltp / a.close - 1) * 100, open: a.open > 0 ? a.open : null, high: a.high > 0 ? a.high : null, low: a.low > 0 ? a.low : null, pdh: null, pdl: null, w1: null, m1: null, ytd: null,
        hi52: a["52WeekHigh"] > 0 ? a["52WeekHigh"] : null, lo52: a["52WeekLow"] > 0 ? a["52WeekLow"] : null, spark: [], angelOnly: true, live: true }; } } catch { /* the tile stays empty and the live tick tries again */ } }
  return json({ overview: out, at: Date.now() });
}
// Market mood index from Tickertape (public page), as the classic Home reads it; the last good reading is kept for a week.
const MMI_ZONES = [[0, 30, "Extreme Fear"], [30, 50, "Fear"], [50, 70, "Greed"], [70, 100.0001, "Extreme Greed"]];
export function mmiFrom(html) {
  for (const m of String(html || "").matchAll(/(\d{1,3}\.\d{1,2})\s*(?:<[^>]+>\s*)*Updated/g)) {
    const v = parseFloat(m[1]);
    if (v >= 0 && v <= 100) return { score: Math.round(v * 100) / 100, zone: MMI_ZONES.find(([lo, hi]) => v >= lo && v < hi)[2] };
  }
  return null;
}
async function mmi(ctx) {
  const cache = typeof caches !== "undefined" && caches.default, liveKey = new Request("https://cache.arka/mmi/live"), lastKey = new Request("https://cache.arka/mmi/last");
  if (cache) { const hit = await cache.match(liveKey); if (hit) return json(await hit.json()); }
  let got = null;
  try { const r = await fetch("https://www.tickertape.in/market-mood-index", { headers: { "user-agent": UA, accept: "text/html" } }); if (r.ok) got = mmiFrom(await r.text()); } catch { /* unreachable */ }
  if (got) {
    const v = { status: "live", ...got, at: Date.now() };
    if (cache) { const a = cache.put(liveKey, new Response(JSON.stringify(v), { headers: { "cache-control": "max-age=900" } })), b = cache.put(lastKey, new Response(JSON.stringify(v), { headers: { "cache-control": "max-age=604800" } }));
      ctx && ctx.waitUntil ? ctx.waitUntil(Promise.all([a, b])) : await Promise.all([a, b]); }
    return json(v);
  }
  if (cache) { const old = await cache.match(lastKey); if (old) return json({ ...(await old.json()), status: "stale" }); }
  return json({ status: "unavailable" });
}
// ── news: one source per request (the browser asks for them in parallel and does the tagging and scoring) ──
// The sources of the classic news desk (news_feed.py v12.1). Only these addresses can be fetched.
export const WIRE = [["Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"], ["Economic Times", "https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146842.cms"],
  ["Business Standard", "https://www.business-standard.com/rss/markets-106.rss"], ["Business Standard", "https://www.business-standard.com/rss/companies-101.rss"],
  ["Mint", "https://www.livemint.com/rss/markets"], ["Mint", "https://www.livemint.com/rss/companies"], ["Moneycontrol", "https://www.moneycontrol.com/rss/marketreports.xml"],
  ["Moneycontrol", "https://www.moneycontrol.com/rss/business.xml"], ["BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss"], ["NDTV Profit", "https://feeds.feedburner.com/ndtvprofit-latest"]];
export const NSE_FEEDS = [["Announcements", "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml"], ["Financial results", "https://nsearchives.nseindia.com/content/RSS/Financial_Results.xml"],
  ["Board meetings", "https://nsearchives.nseindia.com/content/RSS/Board_Meetings.xml"], ["Corporate actions", "https://nsearchives.nseindia.com/content/RSS/Corporate_action.xml"],
  ["Insider trading", "https://nsearchives.nseindia.com/content/RSS/Insider_Trading.xml"]];
const BORING = /trading window|74\s?\(5\)|loss of share|duplicate share|newspaper (publication|advertisement)|compliance certificate|closure of trading|investor (meet|presentation) intimation|book closure|change in (address|registrar)|copy of newspaper|postal ballot|esop|esos|analysts?.{0,25}meet|investors?.{0,12}meet|certificate under sebi|record of proceedings/i;
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", rupee: "₹" };
const unent = (s) => String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
export function cleanHtml(s, n = 260) {                     // news_feed._clean_html
  let t = String(s || "").replace(/<[^>]+>/g, " ");
  t = unent(t.replace(/\s+/g, " ")).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseDate(raw) {                            // RFC 822 dates, ISO dates, and NSE's "22-Nov-2026 18:30:00" (Indian time)
  if (!raw) return null;
  const s = String(raw).trim(), m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m && MON[m[2].toLowerCase()] != null) return Date.UTC(+m[3], MON[m[2].toLowerCase()], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - 330 * 60000;
  const t = Date.parse(s.replace(/\bIST\b/, "+0530"));
  return isNaN(t) ? null : t;
}
const tagText = (xml, tag) => { const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i")); return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1") : ""; };
export function parseFeed(xml, max = 40) {                  // RSS 2.0 and Atom, the fields the classic desk reads
  const out = [], items = String(xml || "").match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const it of items.slice(0, max)) {
    let link = tagText(it, "link").trim();
    if (!link) { const a = it.match(/<link[^>]*href="([^"]+)"/i); link = a ? a[1] : ""; }
    const src = tagText(it, "source");
    out.push({ title: unent(tagText(it, "title").replace(/<[^>]+>/g, "")).trim(), link: unent(link), summary: cleanHtml(unent(tagText(it, "description") || tagText(it, "summary") || tagText(it, "content"))),
      dt: parseDate(tagText(it, "pubDate") || tagText(it, "published") || tagText(it, "updated") || tagText(it, "dc:date")), src: src ? unent(src).trim() : null });
  }
  return out;
}
export function nseRows(xml, label) {                       // one NSE filing feed (news_feed._nse_cached)
  const out = [];
  for (const it of (String(xml || "").match(/<item[\s>][\s\S]*?<\/item>/gi) || []).slice(0, 150)) {
    const title = cleanHtml(unent(tagText(it, "title")), 300), desc = cleanHtml(unent(tagText(it, "description")), 300);
    let name, head;
    if (title.includes(" - ")) { const i = title.indexOf(" - "); name = title.slice(0, i).trim(); head = title.slice(i + 3).trim(); } else { name = title.trim(); head = desc; }
    if (!name || BORING.test(`${head} ${desc}`)) continue;
    const dt = parseDate(tagText(it, "pubDate") || tagText(it, "published")); if (dt == null) continue;
    out.push({ title: `${name}: ${head || label}`.slice(0, 240), link: unent(tagText(it, "link").trim()) || "https://www.nseindia.com/companies-listing/corporate-filings-announcements",
      summary: desc && desc !== head ? desc : label, dt, src: "NSE filing", company: name });
  }
  return out;
}
export function bseRows(data) {                             // BSE corporate announcements (news_feed._bse_cached)
  const out = [];
  for (const x of ((data || {}).Table || []).slice(0, 200)) {
    const name = String(x.SLONGNAME || "").trim(), head = String(x.HEADLINE || x.NEWSSUB || "").trim();
    if (!name || !head || BORING.test(head) || BORING.test(String(x.SUBCATNAME || ""))) continue;
    const raw = String(x.DT_TM || x.NEWS_DT || ""), dt = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + "+05:30"); if (isNaN(dt)) continue;
    const att = String(x.ATTACHMENTNAME || "").trim(), title = name.toLowerCase().replace(/(^|[^a-z0-9])([a-z])/g, (m, a, b) => a + b.toUpperCase());
    out.push({ title: `${title}: ${head}`.slice(0, 240), link: att ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${att}` : "https://www.bseindia.com/corporates/ann.html",
      summary: String(x.CATEGORYNAME || x.SUBCATNAME || ""), dt, src: "BSE filing", company: name });
  }
  return out;
}
const gnewsUrl = (q, days) => `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${Math.max(1, days | 0)}d`).replace(/%20/g, "+")}&hl=en-IN&gl=IN&ceid=IN:en`;
async function feed(url, ctx) {
  const id = url.searchParams.get("id") || "", days = Math.max(1, Math.min(30, +url.searchParams.get("days") || 1));
  let target, kind = "rss", label = "", headers = { "user-agent": UA, accept: "application/rss+xml,application/xml,text/xml,*/*" };
  const [k, v] = [id.split(":")[0], id.slice(id.indexOf(":") + 1)];
  if (k === "wire" && WIRE[+v]) target = WIRE[+v][1];
  else if (k === "nse" && NSE_FEEDS[+v]) { target = NSE_FEEDS[+v][1]; kind = "nse"; label = NSE_FEEDS[+v][0]; headers.referer = "https://www.nseindia.com/"; }
  else if (k === "gnews") { const q = (url.searchParams.get("q") || "").slice(0, 300); if (!q) return fail(400, "Which query?"); target = gnewsUrl(q, days); }
  else if (k === "bse") { const t = new Date(Date.now() + 330 * 60000), f = new Date(t.getTime() - Math.min(days, 7) * 864e5), ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
    target = `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate=${ymd(f)}&strScrip=&strSearch=P&strToDate=${ymd(t)}&strType=C&subcategory=-1`;
    kind = "bse"; headers = { "user-agent": UA, referer: "https://www.bseindia.com/", origin: "https://www.bseindia.com", accept: "application/json, text/plain, */*" }; }
  else return fail(400, "Unknown source.");
  const cache = typeof caches !== "undefined" && caches.default, key = new Request("https://cache.arka/feed/" + encodeURIComponent(target)), last = new Request("https://cache.arka/feedlast/" + encodeURIComponent(target));
  if (cache) { const hit = await cache.match(key); if (hit) return json(await hit.json()); }
  try {
    const r = await fetch(target, { headers, signal: AbortSignal.timeout ? AbortSignal.timeout(7000) : undefined });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const rows = kind === "bse" ? bseRows(await r.json()) : kind === "nse" ? nseRows(await r.text(), label) : parseFeed(await r.text());
    if (!rows.length) throw new Error(kind === "rss" ? "empty feed" : "no filings");
    const v2 = { ok: true, rows, at: Date.now() };
    if (cache) { const a = cache.put(key, new Response(JSON.stringify(v2), { headers: { "cache-control": "max-age=300" } })), b = cache.put(last, new Response(JSON.stringify(v2), { headers: { "cache-control": "max-age=21600" } }));
      ctx && ctx.waitUntil ? ctx.waitUntil(Promise.all([a, b])) : await Promise.all([a, b]); }
    return json(v2);
  } catch (e) {                                            // a failed source: say so, and hand back its last good copy (up to 6 hours old)
    const old = cache ? await cache.match(last) : null, prev = old ? await old.json() : null;
    return json({ ok: false, err: String(e && e.name === "TimeoutError" ? "Timeout" : (e && e.message) || "failed").slice(0, 60), rows: prev ? prev.rows : [], at: prev ? prev.at : null });
  }
}
// ── research: the sources the classic Research terminal reads (research_page.py, screener_scraper.py, research_data.py) ──
// The pages are passed to the browser almost as they come; the browser parses them (cheap here, and the Worker stays fast).
const SCREENER = "https://www.screener.in";
const HTML_HEAD = { "user-agent": UA, accept: "text/html,application/xhtml+xml" };
async function cached(key, ttl, make, ctx, lastTtl = 3 * 86400) {      // a fresh copy for ttl, the last good copy for lastTtl when the source fails
  const cache = typeof caches !== "undefined" && caches.default, k = new Request("https://cache.arka/" + key), l = new Request("https://cache.arka/last/" + key);
  if (cache) { const hit = await cache.match(k); if (hit) return { ...(await hit.json()), cached: true }; }
  try {
    const v = await make();
    if (cache) { const body = JSON.stringify(v), a = cache.put(k, new Response(body, { headers: { "cache-control": `max-age=${ttl}` } })), b = cache.put(l, new Response(body, { headers: { "cache-control": `max-age=${lastTtl}` } }));
      ctx && ctx.waitUntil ? ctx.waitUntil(Promise.all([a, b])) : await Promise.all([a, b]); }
    return v;
  } catch (e) {
    const old = cache ? await cache.match(l) : null;
    if (old) return { ...(await old.json()), stale: true, err: String(e.message || e).slice(0, 80) };
    throw e;
  }
}
const slim = (html) => String(html).replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<svg[\s\S]*?<\/svg>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
async function screener(url, ctx) {                     // screener_scraper.resolve_symbol + one page fetch
  const sym = cleanSym(url.searchParams.get("s"));
  if (!sym) return fail(400, "Which stock?");
  try {
    const v = await cached("screener/" + sym, 6 * 3600, async () => {
      const get = async (u) => { const r = await fetch(u, { headers: HTML_HEAD, redirect: "follow" }); return r.ok ? r.text() : null; };
      for (const path of [`/company/${encodeURIComponent(sym)}/consolidated/`, `/company/${encodeURIComponent(sym)}/`]) {
        const html = await get(SCREENER + path);
        if (html && html.includes("Screener")) return { ok: true, url: SCREENER + path, html: slim(html), at: Date.now() };
      }
      const r = await fetch(`${SCREENER}/api/company/search/?q=${encodeURIComponent(sym)}`, { headers: { ...HTML_HEAD, accept: "application/json" } });
      const first = r.ok ? ((await r.json()) || [])[0] : null;
      if (first && first.url) { let u = SCREENER + first.url; if (!u.endsWith("/")) u += "/"; const html = await get(u); if (html) return { ok: true, url: u, html: slim(html), at: Date.now() }; }
      throw new Error("not found on Screener");
    }, ctx);
    return json(v);
  } catch (e) { return json({ ok: false, err: "Screener unavailable right now (" + String(e.message || e).slice(0, 60) + ")" }); }
}
async function screenerPeers(url, ctx) {                // data_engine._peers_cached: Screener's peer table for one company id
  const id = String(url.searchParams.get("id") || "");
  if (!/^\d{1,9}$/.test(id)) return fail(400, "Which company?");
  try {
    return json(await cached("peers/" + id, 6 * 3600, async () => {
      const r = await fetch(`${SCREENER}/api/company/${id}/peers/`, { headers: { ...HTML_HEAD, "x-requested-with": "XMLHttpRequest", referer: SCREENER + "/" } });
      const html = r.ok ? await r.text() : "";
      if (!/<table/i.test(html)) throw new Error("no peer table");
      return { ok: true, html };
    }, ctx));
  } catch (e) { return json({ ok: false, err: String(e.message || e).slice(0, 80) }); }
}
// Named holders over 1% (Screener's "investors" breakdown of the shareholding table, from company filings): who the funds are, quarter by quarter.
const HOLDER_KINDS = new Set(["domestic_institutions", "foreign_institutions", "promoters", "public", "government"]);
async function screenerHolders(url, ctx) {
  const id = String(url.searchParams.get("id") || ""), c = String(url.searchParams.get("c") || ""), p = String(url.searchParams.get("p") || "quarterly");
  if (!/^\d{1,9}$/.test(id) || !HOLDER_KINDS.has(c) || !/^(quarterly|yearly)$/.test(p)) return fail(400, "Which holders?");
  try {
    return json(await cached(`holders/${id}/${c}/${p}`, 6 * 3600, async () => {
      const r = await fetch(`${SCREENER}/api/3/${id}/investors/${c}/${p}/`, { headers: { "user-agent": UA, accept: "application/json, text/plain, */*", "x-requested-with": "XMLHttpRequest", referer: SCREENER + "/" } });
      if (!r.ok) throw new Error("Screener answered " + r.status);
      const t = await r.text(); let d; try { d = JSON.parse(t); } catch { throw new Error("Screener did not send a holder list"); }
      if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("Screener did not send a holder list");
      return { ok: true, data: d };
    }, ctx));
  } catch (e) { return json({ ok: false, err: String(e.message || e).slice(0, 80) }); }
}
// Yahoo company details: profile, analyst targets and ratings, rating changes, next results date, and the yearly statement lines
// the classic page reads through yfinance (info, analyst_price_targets, recommendations, upgrades_downgrades, balance_sheet, cashflow).
async function yahooAuth(ctx) {
  const cache = typeof caches !== "undefined" && caches.default, key = new Request("https://cache.arka/yahoo-crumb");
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  const r = await fetch("https://fc.yahoo.com/", { headers: { "user-agent": UA }, redirect: "manual" });
  const ck = (r.headers.get("set-cookie") || "").split(/,(?=\s*[A-Za-z0-9_]+=)/).map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
  const c = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "user-agent": UA, cookie: ck } });
  const crumb = c.ok ? (await c.text()).trim() : "";
  if (!crumb || crumb.length > 40 || /</.test(crumb)) throw new Error("Yahoo sign-in token not given");
  const v = { ck, crumb };
  if (cache) { const put = cache.put(key, new Response(JSON.stringify(v), { headers: { "cache-control": "max-age=21600" } })); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; }
  return v;
}
const rawv = (x) => (x && typeof x === "object" && "raw" in x ? x.raw : x && typeof x === "object" && "fmt" in x ? x.fmt : x);
export function yinfoFrom(qs, ts) {
  const R = ((qs || {}).quoteSummary || {}).result || [], m = R[0] || {}, ap = m.assetProfile || {}, fd = m.financialData || {}, ce = m.calendarEvents || {}, sd = m.summaryDetail || {};
  const info = { longBusinessSummary: ap.longBusinessSummary || null, fullTimeEmployees: rawv(ap.fullTimeEmployees) ?? null, sector: ap.sector || null, industry: ap.industry || null,
    companyOfficers: (ap.companyOfficers || []).map((o) => ({ name: o.name, title: o.title, age: rawv(o.age) ?? null, totalPay: rawv(o.totalPay) ?? null })),
    targetMeanPrice: rawv(fd.targetMeanPrice) ?? null, targetHighPrice: rawv(fd.targetHighPrice) ?? null, targetLowPrice: rawv(fd.targetLowPrice) ?? null, targetMedianPrice: rawv(fd.targetMedianPrice) ?? null,
    currentPrice: rawv(fd.currentPrice) ?? null, numberOfAnalystOpinions: rawv(fd.numberOfAnalystOpinions) ?? null, recommendationKey: fd.recommendationKey || null,
    totalDebt: rawv(fd.totalDebt) ?? null, totalCash: rawv(fd.totalCash) ?? null, ebitda: rawv(fd.ebitda) ?? null, dividendYield: rawv(sd.dividendYield) ?? null };
  const targets = info.targetMeanPrice != null ? { current: info.currentPrice, high: info.targetHighPrice, low: info.targetLowPrice, mean: info.targetMeanPrice, median: info.targetMedianPrice } : {};
  const rec = ((m.recommendationTrend || {}).trend || []).map((t) => ({ period: t.period, strongBuy: t.strongBuy, buy: t.buy, hold: t.hold, sell: t.sell, strongSell: t.strongSell }));
  const ud = ((m.upgradeDowngradeHistory || {}).history || []).map((h) => ({ date: new Date((rawv(h.epochGradeDate) || 0) * 1000).toISOString().slice(0, 10), firm: h.firm || "", to: h.toGrade || "", from: h.fromGrade || "", action: h.action || "" }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const ed = ((ce.earnings || {}).earningsDate || []).map(rawv).filter(Boolean).map((t) => new Date(t * 1000).toISOString().slice(0, 10)).sort();
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), next = ed.find((d) => d >= today) || null;
  // yearly statement lines (fundamentals timeseries), newest year first, as yfinance's frames
  const S = {}; for (const x of ((ts || {}).timeseries || {}).result || []) { const t = (x.meta || {}).type && x.meta.type[0]; if (!t || !x[t]) continue;
    S[t] = x[t].filter(Boolean).map((p) => [p.asOfDate, rawv(p.reportedValue)]).sort((a, b) => (a[0] < b[0] ? 1 : -1)); }
  const col = (t) => (S[t] || []).map((p) => p[1]);
  const stmt = {};
  const frame = (pairs) => { const cols = [...new Set(pairs.flatMap(([, t]) => (S[t] || []).map((p) => p[0])))].sort().reverse();
    const rows = pairs.filter(([, t]) => S[t] && S[t].length).map(([lab, t]) => [lab, cols.map((c) => { const hit = S[t].find((p) => p[0] === c); return hit ? hit[1] : null; })]);
    return rows.length ? { cols, rows } : null; };
  stmt.income = frame([["Total Revenue", "annualTotalRevenue"], ["EBITDA", "annualEBITDA"], ["Net Income", "annualNetIncome"], ["Diluted EPS", "annualDilutedEPS"]]);
  stmt.qincome = frame([["Total Revenue", "quarterlyTotalRevenue"], ["EBITDA", "quarterlyEBITDA"], ["Net Income", "quarterlyNetIncome"], ["Diluted EPS", "quarterlyDilutedEPS"]]);
  stmt.balance = frame([["Total Assets", "annualTotalAssets"], ["Current Assets", "annualCurrentAssets"], ["Current Liabilities", "annualCurrentLiabilities"], ["Total Debt", "annualTotalDebt"], ["Stockholders Equity", "annualStockholdersEquity"]]);
  stmt.cashflow = frame([["Operating Cash Flow", "annualOperatingCashFlow"], ["Capital Expenditure", "annualCapitalExpenditure"], ["Free Cash Flow", "annualFreeCashFlow"]]);
  const dOf = (x) => { const v = rawv(x); return typeof v === "number" ? new Date(v * 1000).toISOString().slice(0, 10) : null; };
  const cal = { earnings: ed, exdiv: dOf(ce.exDividendDate) || dOf(sd.exDividendDate), paid: dOf(ce.dividendDate) };
  return { ok: Boolean(R.length), info, targets, rec, ud, earnings: next, cal, bs: { ca: col("annualCurrentAssets"), cl: col("annualCurrentLiabilities") }, cf: { fcf: col("annualFreeCashFlow") }, stmt };
}
const TS_TYPES = ["annualTotalRevenue", "annualEBITDA", "annualNetIncome", "annualDilutedEPS", "quarterlyTotalRevenue", "quarterlyEBITDA", "quarterlyNetIncome", "quarterlyDilutedEPS", "annualTotalAssets",
  "annualCurrentAssets", "annualCurrentLiabilities", "annualTotalDebt", "annualStockholdersEquity", "annualOperatingCashFlow", "annualCapitalExpenditure", "annualFreeCashFlow"];
async function yinfo(url, ctx) {
  const sym = cleanSym(url.searchParams.get("s"));
  if (!sym) return fail(400, "Which stock?");
  try {
    return json(await cached("yinfo/" + sym, 6 * 3600, async () => {
      const a = await yahooAuth(ctx), y = encodeURIComponent(sym + ".NS"), h = { "user-agent": UA, cookie: a.ck, accept: "application/json" };
      const mods = "assetProfile,financialData,recommendationTrend,upgradeDowngradeHistory,calendarEvents,summaryDetail";
      const now = Math.floor(Date.now() / 1000);
      const [q, t] = await Promise.all([
        fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${y}?modules=${mods}&crumb=${encodeURIComponent(a.crumb)}`, { headers: h }).then((r) => (r.ok ? r.json() : null)),
        fetch(`https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${y}?type=${TS_TYPES.join(",")}&period1=${now - 6 * 366 * 86400}&period2=${now}&crumb=${encodeURIComponent(a.crumb)}`, { headers: h }).then((r) => (r.ok ? r.json() : null)).catch(() => null)]);
      if (!q) throw new Error("Yahoo company details unavailable");
      return yinfoFrom(q, t);
    }, ctx));
  } catch (e) { return json({ ok: false, err: String(e.message || e).slice(0, 80) }); }
}
// BSE corporate filings for one company (research_data._bse_ann_cached): up to 3 pages of 40
export function bseFilings(pages) {
  const out = [];
  for (const data of pages) for (const x of (data || {}).Table || []) {
    const head = String(x.HEADLINE || x.NEWSSUB || "").trim(); if (!head) continue;
    const att = String(x.ATTACHMENTNAME || "").trim();
    out.push({ dt: String(x.DT_TM || x.NEWS_DT || "").slice(0, 16).replace("T", " "), title: head.slice(0, 300), category: String(x.CATEGORYNAME || "").trim() || "Other", sub: String(x.SUBCATNAME || "").trim(),
      url: att ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${att}` : "https://www.bseindia.com/corporates/ann.html" });
  }
  return out;
}
async function bse(url, ctx) {
  const code = String(url.searchParams.get("code") || ""), days = Math.max(1, Math.min(365, +url.searchParams.get("days") || 365));
  if (!/^\d{6}$/.test(code)) return fail(400, "Which BSE code?");
  try {
    return json(await cached(`bse/${code}/${days}`, 900, async () => {
      const t = new Date(Date.now() + 330 * 60000), f = new Date(t.getTime() - days * 864e5), ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
      const pages = [];
      for (const page of [1, 2, 3]) {
        const r = await fetch(`https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=${page}&strCat=-1&strPrevDate=${ymd(f)}&strScrip=${code}&strSearch=P&strToDate=${ymd(t)}&strType=C&subcategory=-1`,
          { headers: { "user-agent": UA, referer: "https://www.bseindia.com/", origin: "https://www.bseindia.com", accept: "application/json, text/plain, */*" } });
        if (!r.ok) throw new Error("BSE answered " + r.status);
        const d = await r.json(); pages.push(d);
        if (((d || {}).Table || []).length < 40) break;
      }
      return { ok: true, rows: bseFilings(pages) };
    }, ctx, 86400));
  } catch (e) { return json({ ok: false, err: String(e.message || e).slice(0, 80), rows: [] }); }
}
// 15-minute closes for the last 5 sessions (news_feed._intraday): how far a stock has moved since a story came out
async function intraday(url, ctx) {
  const sym = cleanSym(url.searchParams.get("s")); if (!sym) return fail(400, "Which stock?");
  try {
    const d = await yahoo(`/v8/finance/chart/${encodeURIComponent(ySym(sym))}?range=5d&interval=15m`, ctx, 300), res = d.chart.result[0], c = res.indicators.quote[0].close;
    return json({ ok: true, pts: res.timestamp.map((t, i) => [t * 1000, c[i]]).filter((p) => p[1] != null) });
  } catch { return json({ ok: false, pts: [] }); }
}
// NSDL fortnightly FPI investment by sector, one report per call (money_flow._nsdl_fetch): used by Money flow when the nightly job could not reach NSDL
const NSDL = "https://www.fpi.nsdl.co.in/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function nsdlUrls(day) {
  const [y, m, d] = day.split("-").map(Number), full = MONTHS[m - 1], ab = full.slice(0, 3), v = [full, ab, ab.toUpperCase(), full.toUpperCase()];
  if (m === 9) v.push("Sept", "SEPT");
  const dd = String(d).padStart(2, "0"), cdsl = "https://www.cdslindia.com/publications/FII/FortnightlySecWisePages/";
  const names = [...new Set(v)].map((x) => `FIIInvestSector_${x}${dd}${y}.html`);
  return [...names.map((x) => NSDL + x), ...names.slice(0, 2).map((x) => "https://pilot.fpi.nsdl.co.in/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/" + x),      // NSDL, its pilot site, then CDSL's copy
    `${cdsl}${encodeURIComponent(`${full} ${dd} ${y}`)}.html`, `${cdsl}${encodeURIComponent(`${full} ${dd}, ${y}`)}.html`];
}
async function fpiReport(url, ctx) {
  const day = String(url.searchParams.get("d") || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(400, "Which fortnight?");
  try {
    return json(await cached("nsdl/" + day, 30 * 86400, async () => {
      for (const u of nsdlUrls(day)) {
        const r = await fetch(u, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "accept-language": "en-IN,en;q=0.9", referer: "https://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx" } }).catch(() => null);
        if (r && r.ok) { const t = await r.text(); if (t.includes("Sector")) return { ok: true, html: slim(t) }; }
      }
      throw new Error("no report for " + day);
    }, ctx, 60 * 86400));
  } catch (e) { return json({ ok: false, err: String(e.message || e).slice(0, 80) }); }
}
// NSE deliveries for one stock, saved each evening by the "Market data" job (market_export.py delivery)
async function dlv(env, ctx, url) {
  const sym = cleanSym(url.searchParams.get("s"));
  if (!sym) return fail(400, "Which stock?");
  const text = await repoFile(env, ctx, `dlv/${sym.replace(/&/g, "%26")}.json`, 3600, "market-data");
  return text == null ? json({ ok: false, err: "No delivery file for this stock yet" }) : raw(text);
}
export function dlvLast(j) {                              // watchlist_page._delivery_cached: the latest delivery % and the average of the 5 sessions before it
  if (!j || !j.d) return null;
  const rows = j.d.map((d, i) => [d, j.q[i] != null && j.v[i] > 0 ? (j.q[i] / j.v[i]) * 100 : null]).filter((r) => r[1] != null).slice(-6);
  if (!rows.length) return null;
  const prior = rows.slice(0, -1).map((r) => r[1]);
  return { pct: rows[rows.length - 1][1], date: rows[rows.length - 1][0], avg: prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : null };
}
async function dlvMany(env, ctx, url) {
  const list = [...new Set((url.searchParams.get("s") || "").split(",").map(cleanSym).filter(Boolean))].slice(0, 40), out = {};
  await Promise.all(list.map(async (sym) => { try { const t = await repoFile(env, ctx, `dlv/${sym.replace(/&/g, "%26")}.json`, 3600, "market-data"); const v = t == null ? null : dlvLast(JSON.parse(t)); if (v) out[sym] = v; } catch { /* no file */ } }));
  return json({ dlv: out });
}
export function calFrom(q, today) {                        // next results date and ex-dividend date (watchlist_page._calendar_one)
  const m = (((q || {}).quoteSummary || {}).result || [])[0] || {}, ce = m.calendarEvents || {}, sd = m.summaryDetail || {};
  const day = (v) => (typeof v === "number" ? new Date(v * 1000).toISOString().slice(0, 10) : null);
  const ed = ((ce.earnings || {}).earningsDate || []).map(rawv).map(day).filter(Boolean).sort();
  return { results: ed.find((d) => d >= today) || ed[0] || null, exdiv: day(rawv(ce.exDividendDate)) || day(rawv(sd.exDividendDate)) };
}
async function calMany(url, ctx) {
  const list = [...new Set((url.searchParams.get("s") || "").split(",").map(cleanSym).filter(Boolean))].slice(0, 8), out = {};
  let a = null; try { a = await yahooAuth(ctx); } catch { return json({ cal: out, err: "Yahoo calendar unavailable" }); }
  await Promise.all(list.map(async (sym) => {
    try { out[sym] = await cached("cal/" + sym, 12 * 3600, async () => {
      const r = await fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym + ".NS")}?modules=calendarEvents,summaryDetail&crumb=${encodeURIComponent(a.crumb)}`, { headers: { "user-agent": UA, cookie: a.ck, accept: "application/json" } });
      if (!r.ok) throw new Error("Yahoo answered " + r.status);
      return calFrom(await r.json(), today());
    }, ctx); } catch { /* filled on a later refresh */ }
  }));
  return json({ cal: out });
}
// thesis notes: the research_notes table the classic page uses (user "default", so both apps share the notes)
async function notes(env, request, url) {
  try {
    if (request.method === "GET") {
      const sym = cleanSym(url.searchParams.get("s")); if (!sym) return fail(400, "Which stock?");
      const rows = await sb(env, `research_notes?select=payload,updated_at&user_id=eq.default&symbol=eq.${encodeURIComponent(sym)}&limit=1`);
      return json({ note: rows && rows[0] ? rows[0] : null });
    }
    if (request.method === "POST") {
      let b = {}; try { b = await request.json(); } catch { /* empty */ }
      const sym = cleanSym(b.sym); if (!sym) return fail(400, "Which stock?");
      const p = b.payload || {}, payload = { stance: ["—", "Bullish", "Neutral", "Bearish"].includes(p.stance) ? p.stance : "—", tp: Math.max(0, +p.tp || 0), conv: Math.max(1, Math.min(5, Math.round(+p.conv || 3))) };
      for (const k of ["bull", "bear", "cat", "risk"]) payload[k] = String(p[k] || "").slice(0, 4000);
      await sb(env, "research_notes?on_conflict=user_id,symbol", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ user_id: "default", symbol: sym, payload, updated_at: new Date().toISOString() }]) });
      return json({ ok: true, at: new Date().toISOString() });
    }
    return fail(405, "Not allowed.");
  } catch (e) { return fail(e.status === 503 ? 503 : 502, e.status === 503 ? e.message : "Notes could not be saved: check that the research_notes table exists (supabase_setup.sql)."); }
}

async function search(url, ctx) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 40);
  if (q.length < 2) return json({ results: [] });
  try {
    const d = await yahoo(`/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0&listsCount=0`, ctx, 3600);
    const results = (d.quotes || []).filter((x) => x.quoteType === "EQUITY" && /\.NS$/.test(x.symbol || ""))
      .map((x) => ({ sym: x.symbol.replace(/\.NS$/, ""), name: x.longname || x.shortname || "" })).slice(0, 8);
    return json({ results });
  } catch { return json({ results: [], error: "Search is not available right now." }); }
}

// ── stage 66: every NSE share, ETF and index for the app's search, built from the Market data job's files (no call to NSE or Angel One from here) ──
// The browser keeps the list and searches it itself, so suggestions appear as you type, with no round trip per key.
const IX_NAMES = { NIFTY50: "Nifty 50", NIFTY: "Nifty 50", NIFTYBANK: "Nifty Bank", BANKNIFTY: "Nifty Bank", NIFTYFINSERVICE: "Nifty Financial Services", FINNIFTY: "Nifty Financial Services",
  NIFTYMIDSELECT: "Nifty Midcap Select", MIDCPNIFTY: "Nifty Midcap Select", NIFTYNEXT50: "Nifty Next 50", NIFTYNXT50: "Nifty Next 50", INDIAVIX: "India VIX", NIFTY100: "Nifty 100", NIFTY200: "Nifty 200",
  NIFTY500: "Nifty 500", NIFTYMIDCAP50: "Nifty Midcap 50", NIFTYMIDCAP100: "Nifty Midcap 100", NIFTYMIDCAP150: "Nifty Midcap 150", NIFTYSMLCAP50: "Nifty Smallcap 50", NIFTYSMLCAP100: "Nifty Smallcap 100",
  NIFTYSMLCAP250: "Nifty Smallcap 250", NIFTYMIDSML400: "Nifty MidSmallcap 400", NIFTYAUTO: "Nifty Auto", NIFTYIT: "Nifty IT", NIFTYPHARMA: "Nifty Pharma", NIFTYFMCG: "Nifty FMCG", NIFTYMETAL: "Nifty Metal",
  NIFTYENERGY: "Nifty Energy", NIFTYREALTY: "Nifty Realty", NIFTYMEDIA: "Nifty Media", NIFTYPSUBANK: "Nifty PSU Bank", NIFTYPVTBANK: "Nifty Private Bank", NIFTYINFRA: "Nifty Infrastructure",
  NIFTYCOMMODITIES: "Nifty Commodities", NIFTYCONSUMPTION: "Nifty India Consumption", NIFTYCPSE: "Nifty CPSE", NIFTYPSE: "Nifty PSE", NIFTYMNC: "Nifty MNC", NIFTYSERVSECTOR: "Nifty Services Sector",
  NIFTY100EQLWGT: "Nifty 100 Equal Weight", NIFTY50EQLWGT: "Nifty 50 Equal Weight", NIFTY100LIQ15: "Nifty 100 Liquid 15", NIFTYMIDLIQ15: "Nifty Midcap Liquid 15", NIFTY100LOWVOL30: "Nifty 100 Low Volatility 30",
  NIFTY100QUALTY30: "Nifty 100 Quality 30", NIFTY200QUALTY30: "Nifty 200 Quality 30", NIFTY50VALUE20: "Nifty 50 Value 20", NIFTYALPHA50: "Nifty Alpha 50", NIFTYDIVOPPS50: "Nifty Dividend Opportunities 50",
  NIFTYGROWSECT15: "Nifty Growth Sectors 15", NIFTY50DIVPOINT: "Nifty 50 Dividend Points" };
const IX_SKIP = /^NIFTYGS|PR[12]X|TR[12]X|HANGSENG|BEESNAV/;          // bond, leveraged and inverse indices: nothing to compare a share with
export function symbolsFrom(T, N = {}, F = new Set()) {
  const rows = [], ser = T.t || {}, ix = [], seen = new Set();
  for (const s of Object.keys(T.s || {}).sort()) {
    if (s === "NIFTY" || s === "BANKNIFTY" || /NSETEST$|^DUMMY/.test(s) || !/^[A-Z0-9&_-]{1,24}$/.test(s)) continue;
    const nm = String(N[s] || "").replace(/\s+/g, " ").trim(), t = ser[s] || "";
    const etf = /\bETF\b|BeES\b|exchange traded/i.test(nm) || (!nm && /ETF|BEES/.test(s));
    rows.push([s, nm, etf ? "ETF" : /^(SM|ST|SZ)$/.test(t) ? "SME" : t === "BE" || t === "BZ" ? "T2T" : "", F.has(s) ? 1 : 0]);
  }
  const keys = Object.keys(T.i || {}).sort((a, b) => (IX_NAMES[a] ? 0 : 1) - (IX_NAMES[b] ? 0 : 1) || a.length - b.length || (a < b ? -1 : 1));
  for (const k of keys) { const tk = String(T.i[k]); if (seen.has(tk) || IX_SKIP.test(k)) continue; seen.add(tk);
    ix.push([k, IX_NAMES[k] || ("Nifty " + k.replace(/^NIFTY/, "").replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z])/g, "$1 $2")).trim()]); }
  ix.sort((a, b) => (a[1] < b[1] ? -1 : 1));
  return { v: 1, built: T.built || "", n: rows.length, rows, ix, fut: Object.keys(T.f || {}).sort() };
}
export function nifty500(csv) {                          // the Symbol column of NSE's index file
  const lines = String(csv || "").split(/\r?\n/).filter(Boolean); if (lines.length < 2) return new Set();
  const head = lines[0].split(",").map((x) => x.trim().toLowerCase()), i = head.indexOf("symbol"); if (i < 0) return new Set();
  return new Set(lines.slice(1).map((l) => (l.split(",")[i] || "").trim().toUpperCase()).filter(Boolean));
}
async function symbolsApi(env, ctx) {
  try {
    const v = await cached("symbols-v1", 6 * 3600, async () => {
      const [tk, nm, n500] = await Promise.all([repoFile(env, ctx, "angel_tokens.json", 3600, "market-data"), repoFile(env, ctx, "names.json", 3600, "market-data"), repoFile(env, ctx, "data/ind_nifty500list.csv", 86400)]);
      const T = (() => { try { return tk ? JSON.parse(tk) : null; } catch { return null; } })(); if (!T || !T.s) throw new Error("The ticker list is not ready: run the Market data job once.");
      const N = (() => { try { return nm ? JSON.parse(nm) : {}; } catch { return {}; } })(), F = nifty500(n500);     // Nifty 500 shares come first when two match equally well
      return symbolsFrom(T, N, F);
    }, ctx, 7 * 86400);
    return json(v, 200, { "cache-control": "private, max-age=21600" });
  } catch (e) { return fail(503, String(e.message || e).slice(0, 120)); }
}

// ── watchlist (Supabase, the same table the Streamlit app uses) ──
const cleanSym = (s) => String(s || "").toUpperCase().replace(/\.NS$/, "").replace(/[^A-Z0-9&._-]/g, "").slice(0, 24);
const cleanList = (s) => String(s || "Main").replace(/[^\w &.-]/g, "").trim().slice(0, 24) || "Main";
async function sb(env, path, init = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw Object.assign(new Error("Storage is not connected: add SUPABASE_URL and SUPABASE_KEY in the Cloudflare project settings."), { status: 503 });
  const r = await fetch(String(env.SUPABASE_URL).replace(/\/+$/, "") + "/rest/v1/" + path, {
    ...init, headers: { apikey: env.SUPABASE_KEY, authorization: "Bearer " + env.SUPABASE_KEY, "content-type": "application/json", prefer: "return=minimal", ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(text.slice(0, 200) || "Storage error " + r.status), { status: r.status, body: text });
  return text ? JSON.parse(text) : null;
}
// ── Journal (Supabase): the model's paper trades followed on live prices, and snapshots of the F&O list through the day.
// Written by a Cloudflare cron trigger (see "triggers" in wrangler.jsonc), read by the Journal tab. Paper only: nothing here can place an order.
// Tables: model_trades, intraday_snaps (supabase_arka_journal.sql).
const istNow = () => new Date(Date.now() + 19800000), istDayOf = (sec) => new Date(sec * 1000 + 19800000).toISOString().slice(0, 10);
async function liveModel(env, ctx) {                        // the small file arka_model.py writes for this job; the full model file when it is not there yet
  let t = await repoFile(env, ctx, "arka_data/model/live.json", 120);
  if (t) { try { const d = JSON.parse(t); if (d && d.asof && d.rules) return d; } catch { /* fall through */ } }
  t = await repoFile(env, ctx, "arka_data/model/model.json", 120); if (!t) return null;
  let d; try { d = JSON.parse(t); } catch { return null; } if (!d || !d.books || !d.rules) return null;
  const picks = []; for (const k of ["long", "short"]) { const by = Object.fromEntries((d.books[k].ranked || []).map((r) => [r.sym, r])); for (const x of d.books[k].picks || []) { const r = by[x]; if (r) picks.push({ sym: x, side: k, rank: r.rank, prob: r.prob, atr: r.atr, close: r.close, ...(r.lot ? { lot: r.lot, lot_value: r.lot_value, fut: r.fut } : {}) }); } }
  const un = (k) => ((d.books[k] && d.books[k].record && d.books[k].record.unseen) || {}).audit || null;
  return { v: d.v, asof: d.asof, regime: d.market && d.market.regime, rules: { stop_atr: d.rules.stop_atr, target_atr: d.rules.target_atr, hold: d.rules.hold, cost: d.rules.cost, long: d.rules.long, short: d.rules.short }, picks, universe: (d.universe || []).map((u) => u.sym),
    ranks: Object.fromEntries((d.universe || []).filter((u) => u.rl).map((u) => [u.sym, u.rl])),
    day: d.day ? { rules: d.day.rules, size: d.day.size ?? 1, picks: (d.day.picks || []).map((x) => ({ sym: x.sym, rank: x.rank, atr: x.atr, close: x.close })), long_rules: d.day_long && d.day_long.rules && d.day_long.rules.target_atr != null ? d.day_long.rules : undefined,
      longs: ((d.day_long && d.day_long.picks) || []).map((x) => ({ sym: x.sym, rank: x.rank, limit: x.limit, atr: x.atr })) } : null,
    nifty: d.nifty ? { call: d.nifty.call, pct: d.nifty.pct, trend: d.nifty.trend, weak: d.nifty.weak, levels: d.nifty.levels } : null, fno: d.fno || null,
    audit: { day: (d.day && d.day.audit) || null, dayl: (d.day_long && d.day_long.audit) || null, long: un("long"), short: un("short") },
    exits_open: (d.books.long.positions || []).filter((p) => p.exit_next).map((p) => p.sym),
    last_session: ["long", "short"].flatMap((k) => (d.books[k].positions || []).filter((p) => !p.pending && p.left === 1 && !p.exit_next).map((p) => ({ sym: p.sym, side: k }))) };
}
const r2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100), r3 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 1000) / 1000);
const NEW_COLS = ["pre_imb", "pre_gap", "imb15"], noCol = (e) => /PGRST204|42703|column/i.test(String((e && (e.body || e.message)) || ""));
const strip = (rows) => rows.map((r) => { const o = { ...r }; for (const k of NEW_COLS) delete o[k]; return o; });
async function sbRows(env, path, rows, prefer) {           // a bulk write; without the stage 37 columns when supabase_arka_alerts.sql has not been run yet
  const go = (b) => sb(env, path, { method: "POST", headers: { prefer }, body: JSON.stringify(b) });
  try { await go(rows); } catch (e) { if (!noCol(e)) throw e; await go(strip(rows)); }
}
// the columns the journal rewrites on every run (one bulk write instead of one request per trade: a Cloudflare run may make only 50 requests)
const UP = ["kind", "signal_date", "trade_date", "symbol", "side", "entry", "status", "days", "last_day", "hi", "lo", "last_price", "mfe_pct", "mae_pct", "updated_at", "exit_price", "exit_date", "exit_reason", "gross_pct", "net_pct", "net_live_pct", "imb15"];
export async function journalStep(env, ctx) {               // opens the day's new model trades at the opening price and moves every open one along
  const L = await liveModel(env, ctx); if (!L) return { ok: false, why: "no model file" };
  const now = istNow(), today = now.toISOString().slice(0, 10), mins = now.getUTCHours() * 60 + now.getUTCMinutes(), R = L.rules, cost2 = 2 * (R.cost ?? 0.15);
  const RL = R.long && R.long.keep_rank > 0 ? R.long : null;      // the long book's keep rule: kept while ranked in the top keep_rank, at most max_hold sessions, with a stop and (since stage 37) a target
  const DR = (L.day && L.day.rules) || {}, LR = (L.day && L.day.long_rules) || { stop_atr: DR.stop_atr ?? 1, target_atr: 0, max: 10 };      // a model file from before stage 37 has no long rules: its longs used the day book's stop and no target
  const open = (await sb(env, "model_trades?status=eq.open&select=*&order=id")) || [], used = L.asof < today && mins >= 556 ? (await sb(env, "model_trades?signal_date=eq." + encodeURIComponent(L.asof) + "&select=symbol,side,kind,trade_date")) || [] : [];
  // A signal is traded on the first session after it and never later: once any of its trades carries an earlier date, or it is more than five days old, nothing new opens from it.
  const stale = !(L.asof < today && mins >= 556) || used.some((r) => r.trade_date < today) || (Date.parse(today) - Date.parse(L.asof)) / 864e5 > 5, has = new Set(used.map((r) => r.symbol + "|" + r.side + "|" + r.kind));
  const fresh = stale ? [] : (L.picks || []).filter((x) => !has.has(x.sym + "|" + x.side + "|swing"));
  const dayNew = !stale && mins < 600 && L.day ? (L.day.picks || []).filter((x) => !has.has(x.sym + "|short|day")) : [];      // day trades open only in the first 45 minutes: later than that is another trade
  const longNew = !stale && mins < 600 && L.day ? (L.day.longs || []).filter((x) => x.limit > 0 && !has.has(x.sym + "|long|day")).sort((a, b) => a.rank - b.rank) : [];      // intraday longs: a buy limit under the close, filled only if the stock OPENED at or under it
  const imbDue = mins >= 570 && mins < 600, imbRows = imbDue ? await sb(env, "model_trades?kind=eq.day&trade_date=eq." + today + "&imb15=is.null&select=id,kind,signal_date,trade_date,symbol,side,entry,status").catch(() => []) || [] : [];      // the order book at the first check after 9:30, for idea H2
  const syms = [...new Set([...open.map((r) => r.symbol), ...fresh.map((x) => x.sym), ...dayNew.map((x) => x.sym), ...longNew.map((x) => x.sym), ...imbRows.map((r) => r.symbol)])].slice(0, 150); if (!syms.length) return { ok: true, open: 0, opened: 0, closed: 0 };
  const Q = {}; for (let i = 0; i < syms.length; i += 50) Object.assign(Q, await angelQuotes(env, ctx, syms.slice(i, i + 50)));      // 50 shares a call
  const live = (q) => { const t = q && (angelTime(q.exchTradeTime) ?? angelTime(q.exchFeedTime)); return !!t && istDayOf(t) === today && q.ltp > 0; };      // a price counts only when the share traded today
  const sane = (q) => !(q.close > 0) || Math.abs(q.open / q.close - 1) < 0.2;      // an open 20% or more from yesterday's close: a split, a bonus or a bad price. Not opened; one warning.
  const add = [], odd = [];
  for (const x of fresh) { const q = Q[x.sym], sg = x.side === "long" ? 1 : -1; if (!live(q) || !(q.open > 0) || !(x.atr > 0) || open.some((r) => r.symbol === x.sym && r.side === x.side && r.kind !== "day")) continue;
    if (!sane(q)) { odd.push(x.sym); continue; }
    const keepL = sg > 0 && RL, l_ = lv(q.open, x.atr, sg, keepL ? RL.stop_atr : R.stop_atr, keepL ? RL.target_atr || 0 : R.target_atr);
    add.push({ kind: "swing", signal_date: L.asof, trade_date: today, symbol: x.sym, side: x.side, model_v: L.v ?? null, rank: x.rank ?? null, prob: x.prob ?? null, regime: L.regime || null, atr: x.atr, entry: q.open, stop: l_.stop, target: l_.target,
      hold: keepL ? RL.max_hold : R.hold, days: 1, last_day: today, hi: q.high, lo: q.low, last_price: q.ltp, status: "open" }); }
  let PRE = {};
  if (dayNew.length) { try { PRE = Object.fromEntries(((await sb(env, "preopen_snaps?day=eq." + today + "&select=symbol,iep,prev,buy_q,sell_q")) || []).map((p) => [p.symbol, p])); } catch { /* the 9:07 capture is optional */ } }
  for (const x of dayNew) { const q = Q[x.sym]; if (!live(q) || !(q.open > 0) || !(x.atr > 0)) continue;       // the day book: sold at the open, bought back by 3:05 pm. Both prices are kept: the official open and what the market showed when this ran
    if (!sane(q)) { odd.push(x.sym); continue; }
    const l_ = lv(q.open, x.atr, -1, DR.stop_atr ?? 0.75, DR.target_atr ?? 0), p = PRE[x.sym];
    add.push({ kind: "day", signal_date: L.asof, trade_date: today, symbol: x.sym, side: "short", model_v: L.v ?? null, rank: x.rank ?? null, regime: L.regime || null, atr: x.atr, entry: q.open, entry_live: q.ltp, entry_at: new Date().toISOString(),
      stop: l_.stop, target: l_.target, hold: 1, days: 1, last_day: today, hi: q.high, lo: q.low, last_price: q.ltp, status: "open",
      pre_imb: p && p.buy_q + p.sell_q > 0 ? r3(p.buy_q / (p.buy_q + p.sell_q)) : null, pre_gap: p && p.iep > 0 && p.prev > 0 ? r3((p.iep / p.prev - 1) * 100) : null }); }
  let nLong = used.filter((r) => r.kind === "day" && r.side === "long").length;
  for (const x of longNew) { if (nLong >= (LR.max || 10)) break; const q = Q[x.sym]; if (!live(q) || !(q.open > 0) || !(x.atr > 0) || q.open > x.limit || !sane(q)) continue;      // at most 10 fills, best ranks first; the fill is the official open
    const l_ = lv(q.open, x.atr, 1, LR.stop_atr ?? 0.5, LR.target_atr ?? 0);
    add.push({ kind: "day", signal_date: L.asof, trade_date: today, symbol: x.sym, side: "long", model_v: L.v ?? null, rank: x.rank ?? null, regime: L.regime || null, atr: x.atr, entry: q.open, entry_live: q.ltp, entry_at: new Date().toISOString(),
      stop: l_.stop, target: l_.target, hold: 1, days: 1, last_day: today, hi: q.high, lo: q.low, last_price: q.ltp, status: "open" }); nLong++; }
  if (add.length) { const cols = [...new Set(add.flatMap((r) => Object.keys(r)))], uni = add.map((r) => Object.fromEntries(cols.map((k) => [k, r[k] ?? null])));      // one shape for every row of a bulk write
    await sbRows(env, "model_trades?on_conflict=signal_date,symbol,side,kind", uni, "resolution=ignore-duplicates,return=minimal"); }
  let closed = 0, moved = 0; const up = [], hits = [], gone = new Set(), cur = new Map();
  for (const r of open) { const q = Q[r.symbol]; if (!live(q)) continue;                    // a holiday or a halted share changes nothing
    const sg = r.side === "long" ? 1 : -1, first = r.trade_date === today, days = r.last_day === today ? r.days : r.days + 1, hi = Math.max(r.hi ?? q.high, q.high), lo = Math.min(r.lo ?? q.low, q.low);
    const isDay = r.kind === "day", stop = r.stop != null && (sg > 0 ? q.low <= r.stop : q.high >= r.stop), tgt = r.target != null && (sg > 0 ? q.high >= r.target : q.low <= r.target), c2 = isDay ? (DR.cost ?? 0.16) : cost2; let exit = null, why = null;      // the same order as the backtest: a gap through the level exits at the open, and the stop is assumed before the target
    const rk = L.ranks && L.ranks[r.symbol], keepT = r.kind === "swing" && sg > 0 && RL && r.hold === RL.max_hold;      // a keep-rule long (opened with the keep book's hold): sold at this session's open once a later close ranked it outside the top keep_rank
    if (isDay && !first) { exit = q.close > 0 ? q.close : q.ltp; why = "missed"; }           // a day trade the job could not close on its day: closed at that day's closing price
    else if (keepT && L.asof < today && r.trade_date <= L.asof && rk > RL.keep_rank && q.open > 0) { exit = q.open; why = "rank"; }
    else if (stop) { exit = !first && q.open > 0 && (sg > 0 ? q.open <= r.stop : q.open >= r.stop) ? q.open : r.stop; why = "stop"; }
    else if (tgt) { exit = !first && q.open > 0 && (sg > 0 ? q.open >= r.target : q.open <= r.target) ? q.open : r.target; why = "target"; }
    else if (days >= (r.hold || R.hold) && mins >= (isDay ? 905 : 925)) { exit = q.ltp; why = isDay ? "close" : "time"; }      // day trades out at 3:05 pm: since 3 Aug 2026 F&O stocks close in an auction and Dhan squares equity intraday positions off at 3:10 pm
    const patch = { days, last_day: today, hi, lo, last_price: q.ltp, mfe_pct: r3((sg > 0 ? hi / r.entry - 1 : 1 - lo / r.entry) * 100), mae_pct: r3((sg > 0 ? lo / r.entry - 1 : 1 - hi / r.entry) * 100), updated_at: new Date().toISOString() };
    if (exit) { const g = sg * (exit / r.entry - 1) * 100; Object.assign(patch, { status: "closed", exit_price: r2(exit), exit_date: today, exit_reason: why, gross_pct: r3(g), net_pct: r3(g - c2), net_live_pct: r.entry_live > 0 ? r3(sg * (exit / r.entry_live - 1) * 100 - c2) : null }); closed++; gone.add(r.id);
      if ((why === "stop" || why === "target") && !(isDay && sg > 0)) hits.push(hitAlert(r, why, exit, g - c2, today)); }      // intraday longs are paper only: no alert
    if (imbDue && isDay && first && r.imb15 == null && (q.totBuyQuan + q.totSellQuan) > 0) patch.imb15 = r3((q.totBuyQuan - q.totSellQuan) / (q.totBuyQuan + q.totSellQuan));
    const row = { ...r, ...patch }; cur.set(r.id, row); up.push(Object.fromEntries(UP.map((k) => [k, row[k] ?? null]))); moved++; }
  for (const r of imbRows) { if (open.some((o) => o.id === r.id)) continue; const q = Q[r.symbol]; if (!live(q) || !((q.totBuyQuan + q.totSellQuan) > 0)) continue;      // a day trade already closed before the check still gets its reading (otherwise the idea would only see survivors)
    up.push(Object.fromEntries(["kind", "signal_date", "trade_date", "symbol", "side", "entry", "status", "imb15"].map((k) => [k, k === "imb15" ? r3((q.totBuyQuan - q.totSellQuan) / (q.totBuyQuan + q.totSellQuan)) : r[k]]))); }
  if (up.length) { const main = up.filter((x) => "days" in x), extra = up.filter((x) => !("days" in x));
    if (main.length) await sbRows(env, "model_trades?on_conflict=signal_date,symbol,side,kind", main, "resolution=merge-duplicates,return=minimal");
    if (extra.length) { try { await sbRows(env, "model_trades?on_conflict=signal_date,symbol,side,kind", extra, "resolution=merge-duplicates,return=minimal"); } catch { /* only the H2 reading */ } } }
  if (mins >= 925) { try { await sb(env, "intraday_snaps?ts=lt." + new Date(Date.now() - 400 * 864e5).toISOString(), { method: "DELETE" }); } catch { /* cleaning up can wait */ } }
  // alerts: the exact levels of what just opened, the swing stops to re-enter, stops and targets reached, and prices that look wrong
  const A = [...hits]; let al = 0;
  if (add.length) { const shown = add.filter((r) => !(r.kind === "day" && r.side === "long")); A.push(levelsAlert(shown, L, today, shown.map((r) => r.symbol).join(",").slice(0, 150))); }
  if (mins < 600 && Object.values(Q).some(live)) A.push(reenterAlert(open.filter((r) => r.kind === "swing" && !gone.has(r.id)), today));      // once a day, on the first run with live prices
  for (const s of odd) A.push({ key: today + "|health|odd|" + s, day: today, kind: "health", level: "warn", title: `ARKA · ${s}: opening price looks wrong`, body: `${s} opened 20% or more away from yesterday's close (a split, a bonus or a bad price). The paper trade was not opened; check the stock before trading it.` });
  const S = await getSettings(env); let risk = null;
  if (S.day_loss > 0 || S.week_loss > 0) {                  // stage 39: the desk's loss lines, on the journal as it stands after this run
    try { const LS = lossState(S, L, [...(await weekRows(env, today)), ...open.filter((r) => !gone.has(r.id)).map((r) => cur.get(r.id) || r), ...add], today); risk = { day: LS.day, week: LS.week };
      if (LS.day_hit) A.push(riskAlert("day", LS, S, L, today)); if (LS.week_hit) A.push(riskAlert("week", LS, S, L, today)); } catch { /* the journal itself is saved */ }
  }
  if (A.filter(Boolean).length) { try { al = await pushAlerts(env, S, A); } catch { /* the journal itself is saved */ } }
  return { ok: true, open: open.length - closed + add.length, opened: add.length, closed, moved, alerts: al, ...(risk ? { risk } : {}) };
}
export async function snapStep(env, ctx, chunk) {           // one slice of 50 F&O stocks: price, running volume, the buy and sell queues and the best bid and offer
  const L = await liveModel(env, ctx), U = (L && L.universe) || [], syms = U.slice(chunk * 50, chunk * 50 + 50); if (!syms.length) return { ok: true, n: 0 };
  const Q = await angelQuotes(env, ctx, syms), today = istNow().toISOString().slice(0, 10), ts = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString(), rows = [];
  for (const [sym, q] of Object.entries(Q)) { const t = angelTime(q.exchTradeTime) ?? angelTime(q.exchFeedTime); if (!t || istDayOf(t) !== today || !(q.ltp > 0)) continue; const dp = q.depth || {}, b = (dp.buy || [])[0], a = (dp.sell || [])[0];
    rows.push({ ts, symbol: sym, ltp: q.ltp, pct: q.percentChange ?? null, vol: q.tradeVolume ?? null, buy_q: q.totBuyQuan ?? null, sell_q: q.totSellQuan ?? null, bid: b && b.price > 0 ? b.price : null, ask: a && a.price > 0 ? a.price : null, open: q.open ?? null, high: q.high ?? null, low: q.low ?? null }); }
  if (rows.length) await sb(env, "intraday_snaps?on_conflict=symbol,ts", { method: "POST", headers: { prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  return { ok: true, n: rows.length };
}
export async function cronTick(env, ctx, force) {           // every minute from 8:45 am to 4 pm on trading days (Cloudflare cron "* 3-10 * * 1-5", in UTC)
  if (!angelOn(env) || !env.SUPABASE_URL || !env.SUPABASE_KEY) return { ok: false, why: "Angel One or Supabase is not set up" };
  const now = istNow(), today = now.toISOString().slice(0, 10), m = now.getUTCHours() * 60 + now.getUTCMinutes(), k = m % 15, out = { ok: true, at: now.toISOString().slice(0, 16).replace("T", " ") };
  if (!force && (!isSession(today) || m < 525 || m > 960)) return { ...out, idle: true };
  const run = async (name, f) => { try { out[name] = await f(); } catch (e) { out.ok = false; out.err = String((e && e.message) || e).slice(0, 200); out[name] = { err: out.err }; } };
  if (force === "all") { await run("journal", () => journalStep(env, ctx)); await run("snap", () => snapStep(env, ctx, 0)); return out; }
  if (m >= 525 && m <= 540 && m % 5 === 0) await run("plan", () => planStep(env, ctx, today, m));          // 8:45 am; 8:50, 8:55 and 9:00 only if it did not go out
  if (m === 547 || m === 549) await run("pre", () => preopenStep(env, ctx, today));
  if (m === 552 || m === 600) await run("tape", () => tapeBackup(env, today));                          // stage 58: 9:12 and 10:00 am, start the recorder if GitHub skipped it                   // about 9:07 am, in the pre-open
  if (m >= 556 && m <= 931) {
    if (k < 6) await run("snap", () => snapStep(env, ctx, k));                                         // a slice of the F&O list in the first six minutes of each quarter hour
    if (k >= 6 || m === 556 || m === 557) await run("journal", () => journalStep(env, ctx));            // 9:16 and 9:17 am, then every other minute: stops and targets are checked about once a minute
  }
  if (m >= 560 && m <= 925 && (k === 10 || k === 14)) await run("flow", () => flowWatch(env, ctx, today, m));      // stage 55: flow events in the desk's own shares, twice a quarter hour, on minutes with little else to do
  if (m >= 557 && m <= 930 && m % 2 === 1) await run("pf", () => pfWatch(env, ctx, today));                 // stage 49: the desk's own holdings, every other minute: stops, targets and the daily loss limit
  if ((m >= 565 && m <= 568) || (m >= 900 && m <= 903) || (m >= 915 && m <= 918)) await run("remind", () => remindStep(env, ctx, today, m));
  if (m >= 945 && m <= 955 && m % 3 === 0) await run("summary", () => summaryStep(env, ctx, today));
  if (!out.ok && m >= 556 && m <= 931 && out.err) {            // a failure in market hours: one warning a day (it keeps trying every minute)
    try { await pushAlerts(env, await getSettings(env), [{ key: today + "|health|run", day: today, kind: "health", level: "warn", title: "ARKA · The live journal hit a problem", body: out.err.replace(/bot\d+:[\w-]+/g, "bot***") + "\nIt tries again every minute. This warning is sent once a day." }]); } catch { /* storage itself may be down */ }
  }
  return out;
}
// ── Stage 49: watching the desk's own portfolio. Reads holdings, stops and limits from Supabase and live prices from Angel One (quotes only). It never places
// an order: an alert tells the desk to act by hand. Alerts are kind "pf": stored with an empty public text and never listed for members. ──
export const PF_LIMITS = { daily: 2, dd: 10, risk: 6, stock: 20, sector: 35 };
const pfInr = (v) => "₹" + Math.round(Math.abs(v)).toLocaleString("en-IN");
export async function pfWatch(env, ctx, today) {
  const [lots, sells, plans, sets] = await Promise.all([optional(env, "portfolio?select=symbol,quantity,buy_price"), optional(env, "portfolio_sells?select=symbol,quantity"), optional(env, "portfolio_plan?select=symbol,stop_loss,target"), optional(env, "portfolio_settings?select=key,value")]);
  const qty = {}, cost = {};
  for (const r of lots.rows) { const s = cleanSym(r.symbol), q = Number(r.quantity); if (!s || !(q > 0)) continue; qty[s] = (qty[s] || 0) + q; cost[s] = (cost[s] || 0) + q * Number(r.buy_price || 0); }
  for (const r of sells.rows) { const s = cleanSym(r.symbol); if (s && qty[s] != null) qty[s] -= Number(r.quantity) || 0; }      // net shares; a split since the buy is not adjusted here (the page does that)
  const syms = Object.keys(qty).filter((s) => qty[s] > 1e-9); if (!syms.length) return { held: 0 };
  const set = {}; for (const r of sets.rows) set[r.key] = r.value;
  const L = { ...PF_LIMITS, ...(set.limits || {}) }, acct = set.account && set.account.size > 0 ? Number(set.account.size) : 0, stop = {}, tgt = {};
  for (const r of plans.rows) { const s = cleanSym(r.symbol); if (r.stop_loss != null && Number(r.stop_loss) > 0) stop[s] = Math.max(stop[s] || 0, Number(r.stop_loss)); if (r.target != null && Number(r.target) > 0) tgt[s] = Math.min(tgt[s] || Infinity, Number(r.target)); }
  const Q = {}; for (let i = 0; i < syms.length; i += 50) Object.assign(Q, await angelQuotes(env, ctx, syms.slice(i, i + 50)));
  const list = [], hand = "Act by hand in your broker: this site places no orders."; let day = 0, val = 0, priced = 0;
  for (const s of syms) { const a = Q[s]; if (!a || !(a.ltp > 0)) continue; const q = qty[s]; priced++; val += q * a.ltp; if (a.close > 0) day += q * (a.ltp - a.close);
    if (stop[s] && a.ltp <= stop[s]) list.push({ key: `${today}|pf|stop|${s}`, day: today, kind: "pf", level: "warn", pub: "", title: `PORTFOLIO · ${s} stop hit`, body: `Last ${a.ltp} is at or below your stop ${stop[s]}. You hold ${q} shares, about ${pfInr(q * a.ltp)}.\n${hand}` });
    else if (tgt[s] && tgt[s] !== Infinity && a.ltp >= tgt[s]) list.push({ key: `${today}|pf|target|${s}`, day: today, kind: "pf", level: "info", pub: "", title: `PORTFOLIO · ${s} reached your target`, body: `Last ${a.ltp} against your target ${tgt[s]}. You hold ${q} shares, about ${pfInr(q * a.ltp)}. Book it or raise the stop.\n${hand}` }); }
  const base = acct || val, lim = L.daily > 0 && base > 0 ? (L.daily / 100) * base : 0;
  if (lim && day <= -lim) list.push({ key: `${today}|pf|daily`, day: today, kind: "pf", level: "warn", pub: "", title: "PORTFOLIO · Daily loss limit reached", body: `Down ${pfInr(day)} today against your limit of ${pfInr(lim)} (${L.daily}% of ${acct ? "the account" : "holdings"}).\nYour rule: no new trades today. Check every stop.\n${hand}` });
  else if (lim && day <= -0.75 * lim) list.push({ key: `${today}|pf|daily75`, day: today, kind: "pf", level: "info", pub: "", title: "PORTFOLIO · Three-quarters of the daily loss limit used", body: `Down ${pfInr(day)} today; the limit is ${pfInr(lim)}.` });
  const n = list.length ? await pushAlerts(env, null, list) : 0;
  return { held: syms.length, priced, day: Math.round(day), alerts: n };
}
// ── Stage 55: flow events in the desk's own shares (holdings and watchlists). One quote call for all of them, plus the saved delivery and options files for six
// shares a pass (so every share is looked at about every half hour). Facts and flags only: none of these is a tested signal. Alerts are kind "pf": the desk's own, never shown to members. ──
const f2 = (v) => Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function flowFacts(sym, q, D, X, mins, today) {       // q: Angel One's FULL quote; D: the delivery file {d,c,v,q} or null; X: {call_wall, put_wall} or null
  const n = (v) => (Number(v) > 0 ? Number(v) : 0), ltp = n(q.ltp), pc = n(q.close), hi = n(q.high), lo = n(q.low), tb = n(q.totBuyQuan), ts = n(q.totSellQuan);
  const F = { sym, ltp, chg: pc ? (ltp / pc - 1) * 100 : null, vwap: n(q.avgPrice) || null, vol: n(q.tradeVolume), pos: hi > lo ? (ltp - lo) / (hi - lo) : null, imb: tb + ts > 0 ? ((tb - ts) / (tb + ts)) * 100 : null,
    hi52: n(q["52WeekHigh"]) || null, lo52: n(q["52WeekLow"]) || null, ucl: n(q.upperCircuit) || null, lcl: n(q.lowerCircuit) || null, volX: null, pace: null, dlv: null, dlvX: null, dlvDay: null, flags: [] };
  F.vsVwap = F.vwap ? (ltp / F.vwap - 1) * 100 : null; if (!(ltp > 0)) return F;
  const flag = (k, t, alert = true) => F.flags.push({ k, t, alert });
  if (D && Array.isArray(D.d) && D.d.length >= 6) { const end = D.d[D.d.length - 1] === today ? D.d.length - 1 : D.d.length, last = end - 1, mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const av = mean(D.v.slice(Math.max(0, end - 20), end).filter((x) => x > 0)), pct = (i) => (D.v[i] > 0 ? (D.q[i] / D.v[i]) * 100 : null), prev = []; for (let i = Math.max(0, last - 20); i < last; i++) if (pct(i) != null) prev.push(pct(i));
    if (av > 0) { F.volX = F.vol / av; F.pace = F.volX / Math.min(1, Math.max(0.04, (mins - 555) / 375)); }
    const u = mean(prev), p = pct(last); if (p != null) { F.dlv = p; F.dlvDay = D.d[last]; if (u > 0) F.dlvX = p / u; }
    if (F.volX != null && (F.volX >= 2 || (mins <= 690 && F.volX >= 1))) flag("vol", `${F.volX.toFixed(1)}× a usual full day's volume${mins <= 690 ? " before 11:30" : ""}`);
    else if (F.pace != null && F.pace >= 2 && mins >= 600) flag("pace", `volume is running at ${F.pace.toFixed(1)}× the usual pace`, false);
    if (F.dlvX != null && F.dlvX >= 1.4 && av > 0 && D.v[last] >= 0.8 * av) flag("dlv", `${Math.round(p)}% of the volume on ${F.dlvDay.slice(8)}/${F.dlvDay.slice(5, 7)} was taken for delivery, ${F.dlvX.toFixed(1)}× usual`); }
  if (F.hi52 && hi >= F.hi52 * 0.9995 && ltp >= F.hi52 * 0.995) flag("hi52", `at a 52-week high (${f2(F.hi52)})`);
  if (F.lo52 && lo > 0 && lo <= F.lo52 * 1.0005 && ltp <= F.lo52 * 1.005) flag("lo52", `at a 52-week low (${f2(F.lo52)})`);
  if (F.ucl && (F.ucl - ltp) / ltp <= 0.015) flag("ucl", `within 1.5% of the upper circuit ${f2(F.ucl)}`);
  if (F.lcl && (ltp - F.lcl) / ltp <= 0.015) flag("lcl", `within 1.5% of the lower circuit ${f2(F.lcl)}`);
  if (X) { F.cw = n(X.call_wall) || null; F.pw = n(X.put_wall) || null; if (F.cw && Math.abs(ltp / F.cw - 1) <= 0.004) flag("cw", `at the call wall ${f2(F.cw)} (most call open interest)`); if (F.pw && Math.abs(ltp / F.pw - 1) <= 0.004) flag("pw", `at the put wall ${f2(F.pw)} (most put open interest)`); }
  return F;
}
const FLOW_T = { vol: "unusual volume", dlv: "heavy delivery", hi52: "52-week high", lo52: "52-week low", ucl: "near upper circuit", lcl: "near lower circuit", cw: "at the call wall", pw: "at the put wall" };
async function flowFiles(env, ctx, sym) {                    // the two saved files a share may have: delivery (every NSE share) and the options map (F&O names)
  const s = sym.replace(/&/g, "%26"), [d, o] = await Promise.all([repoFile(env, ctx, `dlv/${s}.json`, 3600, "market-data").catch(() => null), repoFile(env, ctx, `arka_data/fno/om/${s}.json`, 3600).catch(() => null)]);
  let D = null, X = null; try { D = d ? JSON.parse(d) : null; } catch { D = null; } try { const j = o ? JSON.parse(o) : null; X = j && j.levels ? { call_wall: j.levels.call_wall, put_wall: j.levels.put_wall } : null; } catch { X = null; }
  return { D, X };
}
export async function flowWatch(env, ctx, today, m) {
  const S = await getSettings(env); if (S.tg && S.tg.flow === false) return { off: true };
  const [lots, sells, w1, w2] = await Promise.all([optional(env, "portfolio?select=symbol,quantity"), optional(env, "portfolio_sells?select=symbol,quantity"), optional(env, "admin_watchlist?select=symbol"), optional(env, "watchlist?select=symbol")]);
  const qty = {}; for (const r of lots.rows) { const s = cleanSym(r.symbol); if (s) qty[s] = (qty[s] || 0) + (Number(r.quantity) || 0); } for (const r of sells.rows) { const s = cleanSym(r.symbol); if (s && qty[s] != null) qty[s] -= Number(r.quantity) || 0; }
  const syms = [...new Set([...Object.keys(qty).filter((s) => qty[s] > 1e-9), ...w1.rows.map((r) => cleanSym(r.symbol)), ...w2.rows.map((r) => cleanSym(r.symbol))].filter(Boolean))].slice(0, 50); if (!syms.length) return { watched: 0 };
  const Q = await angelQuotes(env, ctx, syms), start = (Math.floor(m / 5) * 6) % syms.length, deep = new Set(); for (let i = 0; i < Math.min(6, syms.length); i++) deep.add(syms[(start + i) % syms.length]);
  const list = [];
  for (const s of syms) { const q = Q[s]; if (!q || !(q.ltp > 0)) continue; const f = deep.has(s) ? await flowFiles(env, ctx, s) : { D: null, X: null }, F = flowFacts(s, q, f.D, f.X, m, today);
    for (const g of F.flags) if (g.alert) list.push({ key: `${g.k === "dlv" ? F.dlvDay : today}|flow|${g.k}|${s}`, day: today, kind: "pf", level: "info", pub: "", title: `FLOW · ${s} ${FLOW_T[g.k]}`,
      body: `${g.t[0].toUpperCase() + g.t.slice(1)}.\nLast ${f2(F.ltp)}${F.chg != null ? ` (${F.chg >= 0 ? "+" : ""}${F.chg.toFixed(2)}%)` : ""}${F.vsVwap != null ? `, ${F.vsVwap >= 0 ? "above" : "below"} the day's VWAP ${f2(F.vwap)}` : ""}.\nA fact about today's trading, not a signal. Open Order flow to read it.` }); }
  const n = list.length ? await pushAlerts(env, null, list.slice(0, 8)) : 0;      // at most eight a pass; anything left is found again on the next pass
  return { watched: syms.length, priced: Object.keys(Q).length, deep: deep.size, found: list.length, alerts: n };
}
// ── Stage 58: the order-flow recordings. GitHub's "Order flow recorder" job keeps them in a PRIVATE Supabase storage folder ("tape"):
// <SYMBOL>/<day>.<a|b>.json.gz (book rows) and <SYMBOL>/<day>.<a|b>.fp.json.gz (footprint by minute). The desk only: they cover its holdings. ──
async function tapeObj(env, method, path, body) {                // the recordings folder is private: read with SUPABASE_SECRET, its own secret, so SUPABASE_KEY never changes
  const k = env.SUPABASE_SECRET; const r = await fetch(String(env.SUPABASE_URL).replace(/\/+$/, "") + "/storage/v1/" + path, { method, headers: { apikey: k, authorization: "Bearer " + k, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r;
}
const gunzipJson = async (r) => JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text());
export function tapeMerge(parts, kind) {                   // the morning (a) and afternoon (b) parts of one day as one
  const ok = parts.filter(Boolean); if (!ok.length) return null; const base = { sym: ok[0].sym, day: ok[0].day, unit: ok[0].unit || "paise", parts: ok.map((x) => x.part) };
  if (kind === "fp") { const fp = {}; let seen = 0, kept = 0; for (const x of ok) { seen += x.vol_seen || 0; kept += x.vol_footprint || 0; for (const [m, cells] of Object.entries(x.fp || {})) { const tot = (c) => c.reduce((a, r) => a + r[1] + r[2], 0); if (!fp[m] || tot(cells) > tot(fp[m])) fp[m] = cells; } }
    return { ...base, fp: Object.fromEntries(Object.entries(fp).sort((a, b) => (a[0] < b[0] ? -1 : 1))), vol_seen: seen, vol_footprint: kept }; }
  const seen = new Set(), rows = []; for (const x of ok) for (const r of x.rows || []) if (!seen.has(r[0])) { seen.add(r[0]); rows.push(r); } rows.sort((a, b) => a[0] - b[0]);
  return { ...base, cols: ok[0].cols, rows, ticks: ok.reduce((a, x) => a + (x.ticks || 0), 0) };
}
async function tapeApi(env, url, me) {
  if (me.role !== "admin") return fail(403, "The recordings cover the desk's own holdings: only the desk can open them.");
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET) return fail(503, "The recordings need the Cloudflare secret SUPABASE_SECRET (Supabase's secret key).");
  const sym = cleanSym(url.searchParams.get("s")), op = url.searchParams.get("op") || "days"; if (!sym) return fail(400, "Which share?");
  const enc = encodeURIComponent(sym);
  if (op === "days") { const r = await tapeObj(env, "POST", "object/list/tape", { prefix: sym + "/", limit: 1000, offset: 0, sortBy: { column: "name", order: "desc" } }); if (r.status === 400 || r.status === 404) return json({ sym, days: [] }); if (!r.ok) return fail(502, "The recordings could not be listed (" + r.status + ").");
    const by = {}; for (const x of (await r.json()) || []) { const n = String(x.name || ""), m = /^(\d{4}-\d{2}-\d{2})\.([ab])(\.fp)?\.json\.gz$/.exec(n); if (!m) continue; const d = (by[m[1]] = by[m[1]] || { d: m[1], rows: false, fp: false, parts: [] }); if (m[3]) d.fp = true; else d.rows = true; if (!d.parts.includes(m[2])) d.parts.push(m[2]); }
    return json({ sym, days: Object.values(by).sort((a, b) => (a.d < b.d ? 1 : -1)) }); }
  const day = String(url.searchParams.get("d") || ""), kind = url.searchParams.get("k") === "fp" ? "fp" : "rows"; if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(400, "Which day?");
  const parts = await Promise.all(["a", "b"].map(async (pt) => { const r = await tapeObj(env, "GET", `object/authenticated/tape/${enc}/${day}.${pt}${kind === "fp" ? ".fp" : ""}.json.gz`); if (!r.ok) return null; try { return await gunzipJson(r); } catch { return null; } }));
  const out = tapeMerge(parts, kind); if (!out) return fail(404, `No recording of ${sym} on ${day}.`);
  return json(out);
}
export async function tapeBackup(env, today) {               // 09:12 and 10:00 IST: if GitHub has not started today's recorder, start it (needs GH_ACTIONS_TOKEN)
  if (!env.GH_ACTIONS_TOKEN) return { ok: false, why: "GH_ACTIONS_TOKEN is not set" };
  const head = { authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`, accept: "application/vnd.github+json", "user-agent": UA, "x-github-api-version": "2022-11-28" }, base = `https://api.github.com/repos/${env.GITHUB_REPO || REPO}/actions/workflows/tape.yml`;
  const r = await fetch(`${base}/runs?created=%3E%3D${today}&per_page=5`, { headers: head }); if (!r.ok) return { ok: false, status: r.status };
  const n = ((await r.json()) || {}).total_count || 0; if (n > 0) return { ok: true, running: n };
  const d = await fetch(`${base}/dispatches`, { method: "POST", headers: { ...head, "content-type": "application/json" }, body: JSON.stringify({ ref: "main" }) });
  return { ok: d.status === 204, started: d.status === 204, status: d.status };
}
// ── Stage 37: exact stops and targets, alerts on the website and Telegram, sizing, and the 60-session check ──
// Alerts are kept in the table arka_alerts (supabase_arka_alerts.sql) and also sent to Telegram when the Cloudflare secrets TELEGRAM_BOT_TOKEN and
// TELEGRAM_CHAT_ID are set. Book sizes and margins are in arka_settings: only the admin reads or changes them. Nothing here can place an order.
const NSE_HOLIDAYS = new Set(["2026-12-25"]);              // weekday exchange holidays still ahead (NSE circular of Dec 2025); add 2027's when NSE publishes them
export const isSession = (d) => { const w = new Date(d + "T00:00:00Z").getUTCDay(); return w > 0 && w < 6 && !NSE_HOLIDAYS.has(d); };
export const prevSession = (d) => { let t = Date.parse(d + "T00:00:00Z"); for (let i = 0; i < 12; i++) { t -= 864e5; const s = new Date(t).toISOString().slice(0, 10); if (isSession(s)) return s; } return null; };
const tickOf = (p) => (p < 250 ? 0.01 : p <= 1000 ? 0.05 : p <= 5000 ? 0.1 : p <= 10000 ? 0.5 : p <= 20000 ? 1 : 5);
// A price on the exchange's grid. NSE fixes each share's tick from a month-end close, so the tick of a price 20% higher is used: a coarser tick is a whole
// multiple of the finer one, so the price stays valid. Stops are rounded away from the price, targets toward it (arka_model.py does the same).
export const toTick = (p, up) => { if (!(p > 0) || !isFinite(p)) return null; const t = tickOf(p * 1.2), q = up ? Math.ceil(p / t - 1e-9) : Math.floor(p / t + 1e-9); return Math.round(q * t * 100) / 100; };
export const lv = (e, atr, sg, sk, tk) => ({ stop: toTick(e - sg * sk * atr, sg < 0), target: tk ? toTick(e + sg * tk * atr, sg < 0) : null });      // sg +1 long, -1 short

// settings (admin only): what each book is worth, the cash in the broker account (typed by hand: nothing here reads the account), margins and Telegram switches
export const SET_DEF = { day_size: 0, long_size: 0, short_size: 0, funds: 0, mis_margin: 20, fut_margin: 20, slip: 0.1, max_loss: 0, day_loss: 0, week_loss: 0,
  books: { day: true, long: true, short: true }, tg: { plan: true, levels: true, hits: true, reminders: true, summary: true, health: true, flow: true } };
const setMerge = (d) => ({ ...SET_DEF, ...(d || {}), books: { ...SET_DEF.books, ...((d && d.books) || {}) }, tg: { ...SET_DEF.tg, ...((d && d.tg) || {}) } });
async function getSettings(env) { try { const r = await sb(env, "arka_settings?id=eq.1&select=data"); return setMerge(r && r[0] && r[0].data); } catch { return { ...setMerge(null), missing: true }; } }
export function cleanSettings(b) {
  b = b || {}; const n = (v, lo, hi, d) => { const x = +v; return v !== "" && v != null && isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; }, B = (v, d) => (typeof v === "boolean" ? v : d);
  const o = { day_size: n(b.day_size, 0, 1e9, 0), long_size: n(b.long_size, 0, 1e9, 0), short_size: n(b.short_size, 0, 1e10, 0), funds: n(b.funds, 0, 1e10, 0), mis_margin: n(b.mis_margin, 5, 100, 20),
    fut_margin: n(b.fut_margin, 5, 100, 20), slip: n(b.slip, 0, 2, 0.1), max_loss: n(b.max_loss, 0, 1e8, 0), day_loss: n(b.day_loss, 0, 1e8, 0), week_loss: n(b.week_loss, 0, 1e9, 0), books: {}, tg: {} };
  for (const k of Object.keys(SET_DEF.books)) o.books[k] = B(b.books && b.books[k], SET_DEF.books[k]);
  for (const k of Object.keys(SET_DEF.tg)) o.tg[k] = B(b.tg && b.tg[k], SET_DEF.tg[k]);
  return o;
}
// Equal slots as in the backtests: a tenth of a swing book's value per stock, and the intraday book's value divided by its number of names (o.n: five since
// stage 38; half the day after a bullish NIFTY call), sized so that an
// open `slip`% worse than the price still fits. Futures go in whole lots and are never rounded up. risk = the loss at the stop, slippage included.
export function sizeOf(S, book, price, atr, o = {}) {
  const slip = (S.slip || 0) / 100, base = book === "day" ? S.day_size : book === "long" ? S.long_size : S.short_size, sk = o.sk ?? (book === "day" ? 0.75 : 1.5);
  if (!(base > 0) || !(price > 0) || !(atr > 0)) return null;
  const slot = (base / (o.n > 0 ? o.n : 10)) * (o.half ? 0.5 : 1), per = sk * atr + price * slip;
  if (book === "short") {
    const lot = o.lot || 0; if (!lot) return { slot, lots: 0, note: "lot size not known" };
    const lv_ = lot * price, fit = Math.floor(slot / lv_); let n = fit; if (S.max_loss > 0) n = Math.min(n, Math.floor(S.max_loss / (per * lot)));
    return { slot, lot, lots: n, value: n * lv_, margin: n * lv_ * (S.fut_margin / 100), risk: n * lot * per, note: !fit ? `one lot is ${fl(lv_)}, more than a slot of ${fl(slot)}: skip` : n < fit ? "cut to your loss limit" : "" };
  }
  const fit = Math.floor(slot / (price * (1 + slip))); let q = fit; if (S.max_loss > 0) q = Math.min(q, Math.floor(S.max_loss / per));
  return { slot, qty: q, value: q * price, margin: q * price * (book === "day" ? S.mis_margin / 100 : 1), risk: q * per, note: !fit ? "one share costs more than a slot" : q < fit ? "cut to your loss limit" : "" };
}

// text helpers (Indian digit grouping without relying on the runtime's locale data)
const inr = (n) => { const s = String(Math.round(Math.abs(n))), a = s.slice(-3), b = s.slice(0, -3); return (n < 0 ? "−" : "") + (b ? b.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," : "") + a; };
const fr = (v) => "₹" + inr(v), fl = (v) => (v >= 1e5 ? "₹" + (v / 1e5).toFixed(2) + " lakh" : fr(v));
export const fp = (v) => (v == null || !isFinite(v) ? "—" : v < 1000 ? v.toFixed(2) : v < 10000 ? inr(Math.floor(v)) + "." + v.toFixed(1).slice(-1) : inr(v));      // a price at its tick
const fo = (v) => (v == null || !isFinite(v) ? "—" : v < 1000 ? v.toFixed(2) : v.toFixed(1));      // a price difference
const DN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dname = (d) => { const t = new Date(d + "T00:00:00Z"); return isNaN(t) ? String(d) : `${DN[t.getUTCDay()]} ${t.getUTCDate()} ${MN[t.getUTCMonth()]}`; };
const ord = (k) => k + (k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] || "th");
const pct = (v, d = 2) => (v == null || !isFinite(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d) + "%");

// Telegram: plain text, split under its 4,096-character limit. The token is only in the address and is never logged or returned.
const tgOn = (env) => !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
async function telegram(env, text) {
  const parts = []; let cur = "";
  for (const line of String(text).split("\n")) { if (cur.length + line.length + 1 > 3800 && cur) { parts.push(cur); cur = ""; } cur += line + "\n"; }
  if (cur.trim()) parts.push(cur);
  for (const p of parts) {
    const r = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: p, disable_web_page_preview: true }) });
    if (!r.ok) throw new Error("Telegram refused the message (HTTP " + r.status + ")");
  }
}
const TG_OF = { plan: "plan", levels: "levels", reenter: "levels", stop: "hits", target: "hits", remind: "reminders", summary: "summary", health: "health" };      // the settings switch for each kind
// Stores alerts, one per key (a repeat of a key is ignored), and sends the new ones to Telegram. tg:false keeps one on the website only.
export async function pushAlerts(env, S, list) {
  list = list.filter(Boolean); if (!list.length) return 0;
  let fresh;
  try { fresh = (await sb(env, "arka_alerts?on_conflict=key&select=key", { method: "POST", headers: { prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(list.map((a) => ({ key: String(a.key).slice(0, 200), day: a.day, kind: a.kind, level: a.level || "info", title: a.title, body: a.body || "", pub: a.pub ?? a.body ?? "", sent_tg: false }))) })) || []; }
  catch (e) { if (missingTable(e)) return 0; throw e; }
  const keys = new Set(fresh.map((r) => r.key)), sent = [];
  if (tgOn(env)) for (const a of list) {
    if (!keys.has(String(a.key).slice(0, 200)) || a.tg === false) continue; const sw = TG_OF[a.kind]; if (sw && S && S.tg && S.tg[sw] === false) continue;
    try { await telegram(env, `${a.title}\n${a.body || ""}`.trim()); sent.push(String(a.key).slice(0, 200)); }
    catch (e) { if (a.kind !== "health") { try { await pushAlerts(env, null, [{ key: a.day + "|health|telegram", day: a.day, kind: "health", level: "warn", title: "Telegram did not take an alert", body: String(e.message).slice(0, 120) + ". The website still shows every alert. Check TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Cloudflare.", tg: false }]); } catch { /* the site still has the alert */ } } }
  }
  if (sent.length) { try { await sb(env, "arka_alerts?key=in.(" + encodeURIComponent(sent.map((k) => '"' + k.replace(/"/g, "") + '"').join(",")) + ")", { method: "PATCH", body: JSON.stringify({ sent_tg: true }) }); } catch { /* only a flag */ } }
  return keys.size;
}

// ── the 60-session check (stage 37) ──
// Each book's paper sessions against its unseen-period backtest (the "audit" numbers arka_model.py writes into live.json). A session's value is the average of
// the trades that opened that day, as in the backtest. z = (paper mean - backtest mean) / (backtest sd / sqrt(n)). Pass at 60 sessions with a positive mean
// and z above -1; warn for z from -2 to -1 or a mean at or below zero; fail at z of -2 or less, or early at -2.5 or less after 20 sessions. The cone is the
// backtest's own 1st and 5th percentile of an n-session average. Win rate: binomial z against the backtest's. Entry slippage from your own fills
// ("I placed it"): up to 0.05% is fine, up to 0.10% a warning, more a fail.
export function auditBook(rows, A) {
  const by = {}; for (const r of rows) (by[r.trade_date] = by[r.trade_date] || []).push(r.net_pct);
  const sess = Object.values(by).map((v) => v.reduce((a, b) => a + b, 0) / v.length), n = sess.length, m = n ? sess.reduce((a, b) => a + b, 0) / n : null;
  const out = { n, need: 60, mean: m, trades: rows.length }, zt = (z) => `z ${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)}`;
  const f = rows.filter((r) => r.fill_price > 0 && r.entry > 0);
  if (f.length) { out.slip = f.reduce((a, r) => a + (r.side === "short" ? 1 - r.fill_price / r.entry : r.fill_price / r.entry - 1) * 100, 0) / f.length; out.fills = f.length; out.slip_v = out.slip <= 0.05 ? "ok" : out.slip <= 0.1 ? "warn" : "fail"; }
  if (!A || !A.session || !(A.session.sd > 0)) return { ...out, verdict: "no benchmark", why: "the model file has no backtest numbers for this book yet" };
  out.bt = A.session.mean; out.bt_sd = A.session.sd;
  if (!n) return { ...out, verdict: "collecting", why: "no closed trade yet" };
  const z = (m - A.session.mean) / (A.session.sd / Math.sqrt(n)); out.z = Math.round(z * 100) / 100;
  const ck = [10, 20, 30, 40, 60].filter((k) => n >= k).pop(); if (ck && A.cone && A.cone[ck]) { out.cone = A.cone[ck]; out.cone_n = ck; out.below = m < A.cone[ck][0] ? 1 : m < A.cone[ck][1] ? 5 : 0; }
  const w = rows.filter((r) => r.net_pct > 0).length, p = ((A.trade && A.trade.win) || 0) / 100; out.win = (w / rows.length) * 100; out.bt_win = A.trade && A.trade.win;
  if (rows.length >= 20 && p > 0 && p < 1) out.wz = Math.round(((w - rows.length * p) / Math.sqrt(rows.length * p * (1 - p))) * 100) / 100;
  let verdict, why;
  if (n < 20) { verdict = "collecting"; why = `${n} of 60 sessions`; }
  else if (n < 60) { verdict = z <= -2.5 ? "fail" : "collecting"; why = z <= -2.5 ? `stopped early: ${n} sessions, ${zt(z)} under the backtest` : `${n} of 60 sessions · ${zt(z)}`; }
  else if (z <= -2) { verdict = "fail"; why = `${n} sessions, ${zt(z)}: well under the backtest`; }
  else if (z <= -1 || !(m > 0)) { verdict = "warn"; why = `${n} sessions, ${zt(z)}${m > 0 ? "" : ", not positive"}: keep it on paper`; }
  else { verdict = "pass"; why = `${n} sessions, ${zt(z)}, positive after costs`; }
  if (out.below === 1 && verdict !== "fail") why += " · under the backtest's 1st-percentile cone";
  if (out.wz != null && out.wz <= -2) why += " · win rate well under the backtest's";
  if (out.slip_v === "fail") why += " · your entry slippage is above 0.10%";
  return { ...out, verdict, why };
}
const BOOKS = [["day", "Intraday shorts", (r) => r.kind === "day" && r.side !== "long"], ["dayl", "Intraday longs", (r) => r.kind === "day" && r.side === "long"], ["long", "Swing longs", (r) => r.kind !== "day" && r.side === "long"], ["short", "Swing shorts", (r) => r.kind !== "day" && r.side === "short"]];
export const auditAll = (rows, A) => Object.fromEntries(BOOKS.map(([k, , f]) => [k, auditBook(rows.filter(f), A && A[k])]));
const closedRows = async (env) => ((await sb(env, "model_trades?status=eq.closed&select=kind,side,symbol,trade_date,exit_date,net_pct,entry,fill_price,exit_reason,pre_imb,imb15&order=trade_date.desc&limit=3000").catch(async (e) => {
  if (/PGRST204|42703|column/i.test(String(e.body || e.message))) return sb(env, "model_trades?status=eq.closed&select=kind,side,symbol,trade_date,exit_date,net_pct,entry,exit_reason&order=trade_date.desc&limit=3000"); throw e; })) || []).filter((r) => r.net_pct != null);
const gateTxt = (a) => (!a ? "" : a.verdict === "pass" ? `passed the 60-session check (${a.why})` : a.verdict === "fail" ? `FAILED the paper check (${a.why})` : `paper test · ${a.why}`);

// Two ideas written down on 28 Nov 2026 before any of their data existed, judged only at 120 sessions or more with one fixed test: within each session the
// intraday shorts are split into thirds by the reading; the session's spread is the top third's average result (after costs) minus the bottom third's.
// An idea holds only if the average spread has the predicted sign with t of 2 or more AND the same sign in both halves of the sessions. Until then
// nothing changes. H1: a buy-heavy pre-open book at about 9:07 (buy share of the queued quantity) predicts a worse short. H2: a buy-heavy order book
// at the first check after 9:30 (about 9:36) predicts a worse short. Both predicted spreads are negative.
export function hypTest(rows, key, sign) {
  const v = rows.filter((r) => r.kind === "day" && r.side !== "long" && r[key] != null && isFinite(r[key]) && r.net_pct != null), days = [...new Set(v.map((r) => r.trade_date))].sort(), sp = [];
  for (const d of days) { const x = v.filter((r) => r.trade_date === d).sort((a, b) => a[key] - b[key]), k = Math.floor(x.length / 3); if (k < 1) continue; const mean = (a) => a.reduce((s, r) => s + r.net_pct, 0) / a.length; sp.push(mean(x.slice(-k)) - mean(x.slice(0, k))); }
  const out = { sessions: sp.length, need: 120, predicted: sign < 0 ? "negative" : "positive" };
  if (sp.length < 120) return { ...out, verdict: "collecting" };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, m = mean(sp), sd = Math.sqrt(sp.reduce((a, b) => a + (b - m) ** 2, 0) / (sp.length - 1)), t = sd > 0 ? m / (sd / Math.sqrt(sp.length)) : 0;
  const h = sp.length >> 1, holds = Math.sign(m) === sign && Math.abs(t) >= 2 && Math.sign(mean(sp.slice(0, h))) === sign && Math.sign(mean(sp.slice(h))) === sign;
  return { ...out, spread: Math.round(m * 1000) / 1000, t: Math.round(t * 100) / 100, verdict: holds ? "holds" : "fails" };
}

// ── what the alerts say ──
// Stage 45: every trade line starts the same way: Intraday or Swing, the stock, the price (CMP), the target, the stop-loss (SL), long or short.
export const tline = (kind, sym, cmp, target, stop, side, note = "") => ` ${kind === "day" ? "Intraday" : "Swing"} ${sym} - CMP ${fp(cmp)}${note ? ` (${note})` : ""} - target ${target != null ? fp(target) : "none"} - SL ${fp(stop)} - ${side}`;
const halfOf = (L) => ((L.day && L.day.size) ?? 1) < 1;
export function planAlert(L, S, today, gate, LS) {
  const D = L.day || {}, DR = D.rules || {}, R = L.rules || {}, RL = R.long || {}, RS = R.short || R, half = halfOf(L), pub = [], priv = [], n = L.nifty || {};
  const add = (p, q) => { pub.push(p); priv.push(q == null ? p : q); }, money = { day: 0, long: 0, short: 0 }, skipped = [];
  add(`For ${dname(today)} · from the close of ${dname(L.asof)} · market orders in the pre-open, 9:00–9:05 am`);
  if (LS && LS.week_hit) { add("", `WEEKLY LOSS LINE REACHED: this week ${sr(LS.week)} on the paper journal at your sizes, your line ${fr(S.week_loss)}. Your rule decides whether today's orders are placed. They are listed as usual.`); add("", ""); }
  if (n.call) add(`NIFTY call: ${n.call[0] + n.call.slice(1).toLowerCase()}${n.weak ? " (weak: NIFTY is above its 200-day average, where bullish calls had no edge)" : ""}${n.pct != null ? ` · score at its ${ord(Math.round(n.pct))} percentile` : ""}. No NIFTY trade.`);
  const dp = D.picks || [];
  if (dp.length && S.books.day !== false) {
    add("", ""); add(`INTRADAY SHORTS · SELL · intraday (MIS) · market order · ${half ? "half size (bullish call)" : `${DR.n === 5 ? "a fifth" : DR.n > 0 && DR.n !== 10 ? "1/" + DR.n : "a tenth"} of the intraday book each`}${gate && gate.day ? " · " + gateTxt(gate.day) : ""}`);
    add(`Stop: your fill + ${DR.stop_atr} ATR${DR.target_atr ? ` · target: fill − ${DR.target_atr} ATR` : ""} · placed after 9:15 (exact prices at 9:16) · buy back by 3:05 pm · target and SL below are counted from yesterday's close`);
    for (const x of dp) { const z = sizeOf(S, "day", x.close, x.atr, { half, sk: DR.stop_atr, n: DR.n }), v = lv(x.close, x.atr, -1, DR.stop_atr, DR.target_atr || 0), base = tline("day", x.sym, x.close, v.target, v.stop, "short", "close") + ` · rank ${x.rank} · from your fill: SL + ${fo(DR.stop_atr * x.atr)}${DR.target_atr ? `, target − ${fo(DR.target_atr * x.atr)}` : ""}`;
      if (z && z.qty > 0) money.day += z.margin; add(base, base + (z ? (z.qty > 0 ? ` · sell ${z.qty} (${fr(z.value)}, margin ${fr(z.margin)}, loss at stop ${fr(z.risk)})` : ` · ${z.note}`) : "")); }
  }
  const pk = L.picks || [], ex = L.exits_open || [], last = L.last_session || [];
  const longs = pk.filter((x) => x.side === "long"), shorts = pk.filter((x) => x.side === "short");
  if (longs.length && S.books.long !== false) {
    add("", ""); add(`SWING LONGS · BUY · delivery (CNC) · market order · a tenth of the swing-long book each${gate && gate.long ? " · " + gateTxt(gate.long) : ""}`);
    add(`Stop: fill − ${RL.stop_atr ?? R.stop_atr} ATR${RL.target_atr ? ` · target: fill + ${RL.target_atr} ATR` : ""} · sold at the next open once ranked outside the top ${RL.keep_rank} · at most ${RL.max_hold} sessions`);
    for (const x of longs) { const z = sizeOf(S, "long", x.close, x.atr, { sk: RL.stop_atr ?? R.stop_atr }), v = lv(x.close, x.atr, 1, RL.stop_atr ?? R.stop_atr, RL.target_atr || 0), base = tline("swing", x.sym, x.close, v.target, v.stop, "long", "close") + ` · from your fill: SL − ${fo((RL.stop_atr ?? R.stop_atr) * x.atr)}${RL.target_atr ? `, target + ${fo(RL.target_atr * x.atr)}` : ""}`;
      if (z && z.qty > 0) money.long += z.margin; add(base, base + (z ? (z.qty > 0 ? ` · buy ${z.qty} (${fr(z.value)}, loss at stop ${fr(z.risk)})` : ` · ${z.note}`) : "")); }
  }
  if (shorts.length && S.books.short !== false) {
    add("", ""); add(`SWING SHORTS · SELL · stock futures, whole lots · market order${gate && gate.short ? " · " + gateTxt(gate.short) : ""}`);
    add(`Stop: futures fill + ${RS.stop_atr} ATR · target: fill − ${RS.target_atr} ATR · bought back before 3:40 pm on session ${RS.hold}`);
    for (const x of shorts) { const z = sizeOf(S, "short", x.close, x.atr, { lot: x.lot, sk: RS.stop_atr }), fut = x.fut ? `${x.fut.month} future` : "future", v = lv(x.close, x.atr, -1, RS.stop_atr, RS.target_atr || 0), base = tline("swing", x.sym, x.close, v.target, v.stop, "short", "close") + ` · ${fut}${x.lot ? ` · lot ${x.lot}${x.lot_value ? ` (${fl(x.lot_value)})` : ""}` : ""} · from your futures fill: SL + ${fo(RS.stop_atr * x.atr)}, target − ${fo(RS.target_atr * x.atr)}`;
      if (z && z.lots > 0) money.short += z.margin; if (z && !z.lots) skipped.push(x.sym); add(base, base + (z ? (z.lots > 0 ? ` · sell ${z.lots} lot${z.lots > 1 ? "s" : ""} (margin ${fr(z.margin)}, loss at stop ${fr(z.risk)})` : ` · ${z.note}`) : "")); }
  }
  if (ex.length) { add("", ""); add(`SELL AT THE OPEN (swing longs ranked out of the top ${RL.keep_rank}): ${ex.join(", ")} · market order 9:00–9:05, all shares`); }
  if (last.length) { add("", ""); add(`LAST SESSION TODAY: ${last.map((x) => `${x.sym} (swing ${x.side})`).join(", ")} · longs sell in the closing auction 3:20–3:25 pm, shorts buy back futures before 3:40 pm`); }
  const fno = L.fno || {}; if (fno.ban && fno.ban.length && fno.ban_for === today) add(`F&O ban today: ${fno.ban.join(", ")} (no new futures position there; intraday cash trades are not affected)`);
  const tot = money.day + money.long + money.short;
  if (tot > 0) { add("", ""); add("", `Margin for these orders ≈ ${fr(tot)} (intraday ${fr(money.day)} at ${S.mis_margin}%, swing longs ${fr(money.long)} in full, futures ${fr(money.short)} at ${S.fut_margin}%), plus what open futures already block.${S.funds > 0 ? (S.funds >= tot ? ` Your funds ${fr(S.funds)}: enough.` : ` Your funds ${fr(S.funds)}: short by ${fr(tot - S.funds)} — leave out the lowest-ranked orders.`) : " Type your funds on the Plan tab to check them."}`); }
  if (!(S.day_size > 0 || S.long_size > 0 || S.short_size > 0)) add("", "Quantities: set the book sizes on the Plan tab (Trade settings) to see them here.");
  add("", ""); add("9:16 am: exact stops and targets from the real opening prices follow. If your app links a stop and a target (one cancels the other), use it; otherwise place both and cancel the other as soon as one fills.");
  const trim = (a) => a.filter((x, i) => x !== "" || (i > 0 && a[i - 1] !== "")).join("\n").replace(/\n+$/, "");
  return { key: today + "|plan", day: today, kind: "plan", level: "action", title: `ARKA · Orders for ${dname(today)} · place 9:00–9:05 am`, body: trim(priv), pub: trim(pub) };
}
// The 9:16 alert: the exact levels from the official opening price of each trade the journal just opened (tick-rounded), and the offsets for your own fill.
export function levelsAlert(rows, L, today, run) {
  const day = rows.filter((r) => r.kind === "day" && r.side === "short"), sw = rows.filter((r) => r.kind === "swing");
  if (!day.length && !sw.length) return null;
  const P = Object.fromEntries((L.picks || []).map((x) => [x.sym + "|" + x.side, x])), lines = [];
  const one = (r) => { const sg = r.side === "long" ? 1 : -1, ds = Math.abs(r.entry - r.stop), dt = r.target != null ? Math.abs(r.target - r.entry) : null, p = P[r.symbol + "|" + r.side];
    return tline(r.kind, r.symbol, r.entry, r.target, r.stop, r.side, "the open") + `${r.kind === "swing" && r.side === "short" && p && p.fut ? ` · ${p.fut.month} future` : ""} · from your fill: SL ${sg > 0 ? "−" : "+"} ${fo(ds)}${dt != null ? `, target ${sg > 0 ? "+" : "−"} ${fo(dt)}` : ""}`; };
  if (day.length) { lines.push("INTRADAY SHORTS · a buy stop-loss (SL-M) at the stop and a buy limit at the target:"); day.forEach((r) => lines.push(one(r))); }
  if (sw.length) { if (lines.length) lines.push(""); lines.push("SWING TRADES · the same two orders; for futures keep the same distance from your futures fill:"); sw.forEach((r) => lines.push(one(r))); }
  lines.push("", "If your fill was not the open, use the distances after the words from your fill. When one of the two orders fills, cancel the other at once.");
  return { key: today + "|levels|" + run, day: today, kind: "levels", level: "action", title: `ARKA · Stops and targets from today's open`, body: lines.join("\n") };
}
export function reenterAlert(rows, today) {      // open swing trades from earlier sessions: yesterday's stop orders expired (and the closing auction cancels them)
  const sw = rows.filter((r) => r.kind === "swing" && r.trade_date < today); if (!sw.length) return null;
  return { key: today + "|reenter", day: today, kind: "reenter", level: "action", title: `ARKA · Re-enter the stops of ${sw.length} open swing trade${sw.length > 1 ? "s" : ""}`,
    body: sw.map((r) => tline("swing", r.symbol, r.entry, r.target, r.stop, r.side, "entry") + ` · session ${r.last_day === today ? r.days : r.days + 1} of ${r.hold}`).join("\n") + "\nStop-loss orders last one day. For futures, keep the same distance from your futures price." };
}
export function hitAlert(r, why, exit, net, today) {
  const what = `${r.symbol} ${r.kind === "day" ? "intraday" : "swing"} ${r.side}`, other = why === "stop" ? "target" : "stop";
  return { key: `${today}|${why}|${r.symbol}|${r.kind}|${r.side}`, day: today, kind: why, level: why === "stop" ? "warn" : "info", title: `ARKA · ${why === "stop" ? "Stop" : "Target"} reached · ${what}`,
    body: tline(r.kind, r.symbol, exit, r.target, r.stop, r.side).trim() + `\nPaper exit at ${fp(exit)} (${pct(net)} after costs). If your ${why} order filled, cancel the ${other} order now. If it did not fill, close at market.` };
}

// ── Stage 39: loss lines, the check before the open, the fills log and data-job warnings. None of it changes a signal, a stop or a target. ──
export const STAGE = 40;
// The intraday rules this site was built for (stage 38). A model file with other rules means the Arka Model job has not run since the last upload.
export const DAY_RULES = { n: 5, stop_atr: 0.75, target_atr: 2, label: "atr" };
export const rulesGap = (L) => { const r = L && L.day && L.day.rules; if (!r) return null; const bad = Object.keys(DAY_RULES).filter((k) => (r[k] ?? null) !== DAY_RULES[k]); return bad.length ? bad : null; };
const rulesTxt = (r) => `${r.n > 0 ? r.n : 10} names, stop ${r.stop_atr} ATR, ${r.target_atr ? `target ${r.target_atr} ATR` : "no target"}`;
export const nextSession = (d) => { let t = Date.parse(d + "T00:00:00Z"); for (let i = 0; i < 12; i++) { t += 864e5; const s = new Date(t).toISOString().slice(0, 10); if (isSession(s)) return s; } return null; };
export const weekStart = (d) => { const t = new Date(d + "T00:00:00Z"); return new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };      // the Monday of d's week
const sr = (v) => (v < 0 ? "−" : v > 0 ? "+" : "") + "₹" + inr(Math.abs(v));      // signed rupees
// Loss lines (the desk types them in rupees in Trade settings; 0 = off). They are measured on the paper journal at your book sizes: every trade closed in
// the period at its result after costs, plus today's intraday trades still open at their last price. An open swing trade counts on the day it closes.
// Your own quantity is used where you typed one ("I placed it"), otherwise the quantity the plan gives. Swing shorts are futures: they count only with a
// typed quantity, because the journal does not know the lot. Intraday longs are paper only, and a book you switched off does not count.
// A line only raises an alert. Nothing here places, changes or closes an order.
const bookOf = (r) => (r.kind === "day" ? (r.side === "long" ? "dayl" : "day") : r.side === "long" ? "long" : "short");
export function tradeValue(S, L, r, today) {                // the rupees at work in one journal trade
  const b = bookOf(r); if (b === "dayl" || !S || (S.books && S.books[b] === false) || !(r.entry > 0)) return 0;
  if (r.qty > 0) return r.qty * (r.fill_price > 0 ? r.fill_price : r.entry);
  if (b === "short") return 0;
  const R = (L && L.rules) || {}, DR = (L && L.day && L.day.rules) || {}, RL = R.long || {};
  const z = b === "day" ? sizeOf(S, "day", r.entry, r.atr, { half: r.trade_date === today && !!L && halfOf(L), sk: DR.stop_atr, n: DR.n }) : sizeOf(S, "long", r.entry, r.atr, { sk: RL.stop_atr ?? R.stop_atr });
  return z && z.qty > 0 ? z.value : 0;
}
export function lossState(S, L, rows, today) {
  const mon = weekStart(today), DR = (L && L.day && L.day.rules) || {}, out = { mon, day: 0, week: 0, n_day: 0, n_week: 0, open: 0, books: {}, days: {} };
  for (const r of rows || []) {
    let pct = null, when = null, open = false;
    if (r.status === "closed" && r.net_pct != null && isFinite(r.net_pct)) { pct = +r.net_pct; when = r.exit_date || r.trade_date; }
    else if (r.status === "open" && r.kind === "day" && r.trade_date === today && r.last_price > 0 && r.entry > 0) { pct = (r.side === "long" ? 1 : -1) * (r.last_price / r.entry - 1) * 100 - (DR.cost ?? 0.16); when = today; open = true; }
    if (pct == null || !when || when < mon || when > today) continue;
    const v = tradeValue(S, L, r, today); if (!(v > 0)) continue;
    const rs = (v * pct) / 100, b = bookOf(r), B = (out.books[b] = out.books[b] || { day: 0, week: 0, n_day: 0, n_week: 0, stops: 0, open: 0 });
    out.week += rs; out.n_week++; B.week += rs; B.n_week++; out.days[when] = (out.days[when] || 0) + rs;
    if (when === today) { out.day += rs; out.n_day++; B.day += rs; B.n_day++; if (r.exit_reason === "stop") B.stops++; if (open) { B.open++; out.open++; } }
  }
  out.day = Math.round(out.day); out.week = Math.round(out.week);
  for (const b of Object.values(out.books)) { b.day = Math.round(b.day); b.week = Math.round(b.week); } for (const k of Object.keys(out.days)) out.days[k] = Math.round(out.days[k]);
  out.day_hit = S.day_loss > 0 && out.day <= -S.day_loss; out.week_hit = S.week_loss > 0 && out.week <= -S.week_loss;
  return out;
}
const weekRows = async (env, today) => { const p = "model_trades?status=eq.closed&exit_date=gte." + weekStart(today) + "&select=kind,side,symbol,trade_date,exit_date,status,entry,atr,net_pct,exit_reason";      // this week's closed trades
  return (await sb(env, p + ",qty,fill_price").catch((e) => { if (noCol(e)) return sb(env, p); throw e; })) || []; };
// How often the backtest's intraday book loses pct% of its value or more over k sessions: a normal estimate from its session mean and sd (2025–26).
// Checked against the backtest itself on 29 Nov 2026 (1,940 days, 411 weeks): the estimate puts 1 day in 100 at 2.6% and 1 week in 100 at 5.1%; counted,
// a day that bad came 1 in 150 (the stops cut the tail) and a week that bad 1 in 100. For days the estimate errs towards "more often" by 1.3 to 2.5 times.
const phi = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = 0.3989422804 * Math.exp((-z * z) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - p : p; };
export function howOften(A, pct, k = 1) { const s = A && A.session; if (!s || !(s.sd > 0) || !(pct > 0)) return null; const p = phi((-pct - k * s.mean) / (s.sd * Math.sqrt(k))); return p > 0 ? 1 / p : Infinity; }
const often = (n, unit) => (n == null ? "" : !isFinite(n) || n >= 1000 ? `less than 1 ${unit} in 1,000` : n < 4 ? `more than 1 ${unit} in 4` : `about 1 ${unit} in ${n >= 100 ? Math.round(n / 10) * 10 : Math.round(n)}`);
const BOOK_NM = { day: "Intraday shorts", long: "Swing longs", short: "Swing shorts" };
export function riskAlert(which, LS, S, L, today) {         // once a day (or once a week): the line was crossed. Rupees stay in the desk's text.
  const day = which === "day", lim = day ? S.day_loss : S.week_loss, tot = day ? LS.day : LS.week, lines = [];
  lines.push(`${day ? "Today" : `This week, from ${dname(LS.mon)},`} on the paper journal at your sizes: ${sr(tot)}. Your line: ${fr(lim)}.`);
  for (const [k, nm] of Object.entries(BOOK_NM)) { const b = LS.books[k], n = b ? (day ? b.n_day : b.n_week) : 0; if (!n) continue;
    lines.push(` ${nm}: ${sr(day ? b.day : b.week)} · ${n} trade${n === 1 ? "" : "s"}${day && b.stops ? ` · ${b.stops} stopped` : ""}${b.open ? ` · ${b.open} still open, at ${b.open === 1 ? "its" : "their"} last price` : ""}`); }
  if (!day) { const ds = Object.keys(LS.days).sort(); if (ds.length > 1) lines.push(" " + ds.map((d) => `${dname(d).slice(0, 3)} ${sr(LS.days[d])}`).join(" · ")); }
  const A = L && L.audit && L.audit.day, share = S.books.day !== false && S.day_size > 0 ? (lim / S.day_size) * 100 : null, n = share != null ? howOften(A, share, day ? 1 : 5) : null;
  if (n != null) lines.push(`Your line is ${share.toFixed(1)}% of your intraday book. The backtest's session numbers (2025–26) put a loss that large at ${often(n, day ? "day" : "week")}: an estimate, and it errs towards more often.${n < (day ? 20 : 10) ? ` A line this tight trips in ordinary bad ${day ? "days" : "weeks"}.` : ""}`);
  lines.push("", day ? "This site closes nothing. The stops already limit the day: on two years of five-minute prices, closing the rest early after a fall like this did not help. Take no new trade today, check that your open orders match the plan, and read the Journal tonight."
    : "This site closes nothing. The 8:45 plan carries this warning until Monday. In the backtest the days after a bad week were ordinary, so standing aside did not help: the line is there to catch a live book that is not behaving like the backtest. Before the next orders, check your fills against the open, the data jobs and the 60-session check on the Journal tab.");
  return { key: (day ? today : LS.mon) + "|risk|" + which, day: today, kind: "risk", level: "warn", title: `ARKA · ${day ? "Daily" : "Weekly"} loss line reached`, body: lines.join("\n"),
    pub: `The desk's ${day ? "daily" : "weekly"} loss line was reached on the paper journal. This site closes nothing.` };
}
async function idataLast(env, ctx) {                        // the last day of five-minute candles on the intraday-data branch
  const t = await repoFile(env, ctx, "m5/index.json", 1800, "intraday-data"); if (!t) return null;
  try { const d = JSON.parse(t); return d && d.last ? String(d.last).slice(0, 10) : null; } catch { return null; }
}
async function angelCheck(env, ctx) {                       // does Angel One answer? The login and one price call, remembered for a minute. Only a refusal or an error
                                                            // counts as "not answering": before the open an empty answer is normal, and the 9:25 check covers prices that never come
  if (!angelOn(env)) return { set: false, ok: false, why: "The four ANGEL_ secrets are not set in Cloudflare." };
  const cache = typeof caches !== "undefined" && caches.default, key = new Request("https://cache.arka/angel-check");
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  let v;
  try { const Q = await angelQuotes(env, ctx, ["^NSEI", "RELIANCE"]), n = Q["^NSEI"]; v = { set: true, ok: true, ltp: n && n.ltp > 0 ? n.ltp : null, rows: Object.keys(Q).length }; }
  catch (e) { v = { set: true, ok: false, why: String((e && e.message) || e).slice(0, 140) }; }
  if (cache) { const put = cache.put(key, new Response(JSON.stringify(v), { headers: { "cache-control": "max-age=60" } })); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; }
  return v;
}
// What the Plan tab's check before the open reads. Facts only: the model file's date and rules, storage, Telegram, live prices, the timer's last run,
// today's alerts and the five-minute data. The desk login also gets its book sizes and where the loss lines stand. Never a secret, never a broker account.
async function statusApi(env, ctx, me) {
  const admin = me.role === "admin", now = istNow(), today = now.toISOString().slice(0, 10), m = now.getUTCHours() * 60 + now.getUTCMinutes(), sess = isSession(today);
  const target = sess && m < 930 ? today : nextSession(today), need = prevSession(target), yday = new Date(Date.parse(today + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);      // the session the plan is for, and the close it must come from
  const soft = (p, d) => Promise.resolve(p).then((v) => v, () => d), store = !!(env.SUPABASE_URL && env.SUPABASE_KEY);
  const [L, S, al, snap, idata, angel] = await Promise.all([soft(liveModel(env, ctx), null), admin ? getSettings(env) : null,
    !store ? { ready: false, why: "Supabase is not connected.", rows: [] } : sb(env, "arka_alerts?day=eq." + today + "&select=key,kind,level,ts,title&order=id.desc&limit=40").then((r) => ({ ready: true, rows: r || [] }), (e) => ({ ready: false, why: missingTable(e) ? "Run supabase_arka_alerts.sql once in the Supabase SQL editor." : String((e && e.message) || e).slice(0, 120), rows: [] })),
    !store ? { ready: false, last: null } : sb(env, "intraday_snaps?select=ts&order=ts.desc&limit=1").then((r) => ({ ready: true, last: r && r[0] ? r[0].ts : null }), () => ({ ready: false, last: null })),
    soft(idataLast(env, ctx), null), soft(angelCheck(env, ctx), { set: angelOn(env), ok: false, why: "The check itself failed." })]);
  const DR = L && L.day && L.day.rules, ineed = today === need && m < 1020 ? prevSession(need) : need;      // a session's candles arrive by about 4:30 pm
  const plan = al.rows.find((a) => a.kind === "plan");
  const out = { stage: STAGE, at: now.toISOString().slice(0, 16).replace("T", " "), today, session: sess, target, need,
    model: L ? { asof: L.asof, fresh: L.asof >= need, pending: L.asof < need && ((today === need && m >= 930) || (yday === need && m < 60)), rules: DR ? { n: DR.n ?? null, stop_atr: DR.stop_atr ?? null, target_atr: DR.target_atr ?? null, label: DR.label ?? null } : null,
      rules_ok: !rulesGap(L), expect: DAY_RULES, half: halfOf(L), picks: ((L.day && L.day.picks) || []).length, swing: (L.picks || []).length, call: (L.nifty && L.nifty.call) || null } : null,
    storage: { journal: snap.ready, alerts: al.ready, why: al.why || "" }, telegram: tgOn(env), angel, timer: { last: snap.last },
    plan: { sent: !!plan, at: plan ? plan.ts : null, warnings: al.rows.filter((a) => a.kind === "health" || a.kind === "risk").map((a) => ({ kind: a.kind, title: String(a.title || "").replace(/^ARKA · /, ""), ts: a.ts })) },
    idata: { last: idata, need: ineed, fresh: !!idata && idata >= ineed } };
  if (admin && S) {
    out.settings = { saved: !S.missing, sizes: S.day_size > 0 || S.long_size > 0 || S.short_size > 0, day_size: S.day_size, long_size: S.long_size, short_size: S.short_size, funds: S.funds, day_loss: S.day_loss, week_loss: S.week_loss, books: S.books };
    if (store && (S.day_size > 0 || S.long_size > 0 || S.short_size > 0)) {
      try { const sel = "model_trades?status=eq.open&kind=eq.day&trade_date=eq." + today + "&select=kind,side,symbol,trade_date,status,entry,atr,last_price";
        const [wk, op] = await Promise.all([weekRows(env, today), sb(env, sel + ",qty,fill_price").catch((e) => { if (noCol(e)) return sb(env, sel); throw e; })]);
        out.loss = lossState(S, L, [...wk, ...(op || [])], today); } catch { out.loss = null; }
    }
  }
  return json(out);
}

// ── the cron steps ──
export async function planStep(env, ctx, today, m) {         // about 8:45 am: tonight's orders with quantities, once a day; and what is wrong before the open (stage 39)
  const [L, S] = await Promise.all([liveModel(env, ctx), getSettings(env)]), prev = prevSession(today), H = [];
  try { const last = await idataLast(env, ctx);             // the five-minute candles feed the Lab only: a note, not a warning
    if (last && last < prev) H.push({ key: today + "|health|idata", day: today, kind: "health", level: "info", title: "ARKA · Intraday data is behind",
      body: `The five-minute candles end on ${dname(last)}; ${dname(prev)} is missing. The Intraday data job (GitHub Actions, 4:10 pm) did not finish. Today's orders are not affected. Run the job once to fill the gap.` }); } catch { /* only a note */ }
  if (m >= 530) { try { const a = await angelCheck(env, ctx);      // 8:50 or later: live prices must answer before the 9:16 open of the paper trades
    if (!a.ok) H.push({ key: today + "|health|angel", day: today, kind: "health", level: "warn", title: "ARKA · Live prices are not answering",
      body: `${String(a.why || "Angel One did not answer").replace(/[.\s]*$/, ".")}\nThe paper journal cannot open today's trades at 9:16 unless this works by then. Your own orders are not affected. The Angel One check is on the Account page.` }); } catch { /* the 9:25 check still runs */ } }
  if (!L || L.asof !== prev) return { new: await pushAlerts(env, S, [{ key: today + "|health|model", day: today, kind: "health", level: "warn", title: "ARKA · No new orders today",
    body: L ? `The model's newest close is ${dname(L.asof)}, not ${dname(prev)}: nothing new opens today. Open trades keep their stops and targets. Check the Arka Model job in GitHub Actions: open the last run, read the error, and press Re-run all jobs.` : "The model file could not be read from the repository." }, ...H]) };
  if (rulesGap(L)) H.push({ key: today + "|health|rules", day: today, kind: "health", level: "warn", title: "ARKA · The model file is older than the site",
    body: `Today's intraday plan comes from a model file with ${rulesTxt(L.day.rules)}. This site was built for ${rulesTxt(DAY_RULES)}: the Arka Model job has not run since the last upload. Run it once (GitHub, Actions, Arka Model, Run workflow; about 40 minutes). Until then the plan and the paper journal follow the older rules.` });
  let gate = null; try { gate = auditAll(await closedRows(env), L.audit); } catch { /* the plan goes out without it */ }
  let LS = null; if (S.week_loss > 0) { try { LS = lossState(S, L, await weekRows(env, today), today); } catch { /* the plan goes out without it */ } }
  return { new: await pushAlerts(env, S, [planAlert(L, S, today, gate, LS), ...H]) };
}
export async function preopenStep(env, ctx, today) {         // about 9:07 am: the pre-open book of today's picks, for the two written-down ideas
  const L = await liveModel(env, ctx); if (!L || L.asof !== prevSession(today)) return { n: 0 };
  const syms = [...new Set([...((L.day && L.day.picks) || []).map((x) => x.sym), ...(L.picks || []).map((x) => x.sym)])].slice(0, 50); if (!syms.length) return { n: 0 };
  const Q = await angelQuotes(env, ctx, syms), ts = new Date().toISOString(), rows = [];
  for (const [s, q] of Object.entries(Q)) { const t = angelTime(q.exchFeedTime) ?? angelTime(q.exchTradeTime); if (!t || istDayOf(t) !== today) continue;      // only today's book
    rows.push({ day: today, symbol: s, ts, iep: q.ltp > 0 ? q.ltp : null, prev: q.close > 0 ? q.close : null, buy_q: q.totBuyQuan ?? null, sell_q: q.totSellQuan ?? null }); }
  if (rows.length) { try { await sb(env, "preopen_snaps?on_conflict=day,symbol", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) }); } catch (e) { if (!missingTable(e)) throw e; } }
  return { n: rows.length };
}
export async function remindStep(env, ctx, today, m) {      // 9:25 health check, 3:00 pm buy-back and 3:15 pm last-session reminders
  const S = await getSettings(env), open = (await sb(env, "model_trades?status=eq.open&select=symbol,side,kind,trade_date,days,last_day,hold,stop,target,entry")) || [], A = [];
  if (m >= 565 && m <= 568) {                               // the plan was fresh but nothing opened by 9:25: the live prices are not coming in
    const L = await liveModel(env, ctx); if (L && L.asof === prevSession(today) && ((L.day && L.day.picks && L.day.picks.length) || (L.picks && L.picks.length)) && !open.some((r) => r.trade_date === today)) {
      const done = (await sb(env, "model_trades?trade_date=eq." + today + "&select=id&limit=1")) || [];
      if (!done.length) A.push({ key: today + "|health|noopen", day: today, kind: "health", level: "warn", title: "ARKA · No live prices by 9:25", body: "Today's paper trades could not open: Angel One's prices are not coming in. Your own orders are not affected. The Angel One check is on the Account page." });
    }
  }
  if (m >= 900 && m <= 903) { const d = open.filter((r) => r.kind === "day" && r.side === "short" && r.trade_date === today);
    if (d.length) A.push({ key: today + "|remind|300", day: today, kind: "remind", level: "action", title: `ARKA · 3:00 pm · buy back ${d.length} intraday short${d.length > 1 ? "s" : ""} now`, tg: S.books.day !== false,
      body: `${d.map((r) => r.symbol).join(", ")}\nMarket orders by 3:05 pm (Dhan squares off at 3:10 and charges for it). Cancel their stop and target orders.` }); }
  if (m >= 915 && m <= 918) { const sw = open.filter((r) => r.kind === "swing"), lastS = sw.filter((r) => (r.last_day === today ? r.days : r.days + 1) >= (r.hold || 5));
    if (lastS.length) A.push({ key: today + "|remind|315", day: today, kind: "remind", level: "action", title: `ARKA · 3:15 pm · last session for ${lastS.length} swing trade${lastS.length > 1 ? "s" : ""}`,
      body: lastS.map((r) => r.side === "long" ? ` SELL ${r.symbol} (swing long) in the closing auction, market order 3:20–3:25 pm` : ` BUY BACK ${r.symbol} futures (swing short) before 3:40 pm`).join("\n")
        + "\nThe other swing trades stay open: their stop-loss orders are cancelled when the closing auction starts, so re-enter them tomorrow from the 9:16 alert." }); }
  return { new: await pushAlerts(env, S, A) };
}
export async function summaryStep(env, ctx, today) {        // about 3:45 pm: what the paper journal did today and where each book stands
  const [S, L] = await Promise.all([getSettings(env), liveModel(env, ctx)]), rows = await closedRows(env), t = rows.filter((r) => r.trade_date === today || r.exit_date === today);
  const dayT = rows.filter((r) => r.kind === "day" && r.side === "short" && r.trade_date === today); if (!dayT.length && !t.length) return { new: 0 };
  const gate = auditAll(rows, L && L.audit), avg = (a) => (a.length ? a.reduce((s, r) => s + r.net_pct, 0) / a.length : null), lines = [];
  const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (dayT.length) lines.push(`Intraday shorts: ${pl(dayT.length, "trade")} · ${pl(dayT.filter((r) => r.exit_reason === "stop").length, "stop")} · ${pl(dayT.filter((r) => r.exit_reason === "target").length, "target")} · average ${pct(avg(dayT))} after costs (paper, from the open)`);
  const sw = rows.filter((r) => r.kind === "swing" && r.trade_date !== today && (r.exit_date === today)); if (sw.length) lines.push(`Swing trades closed today: ${sw.map((r) => `${r.symbol} ${pct(r.net_pct)}`).join(", ")}`);
  for (const [k, nm] of [["day", "Intraday shorts"], ["long", "Swing longs"], ["short", "Swing shorts"]]) if (gate[k] && gate[k].n) lines.push(`${nm}: ${gateTxt(gate[k])}`);
  const priv = [...lines];                                  // stage 39: rupees and your own fills stay in the desk's text
  try { const LS = lossState(S, L, await weekRows(env, today), today);
    if (LS.n_week) priv.push(`At your sizes: today ${sr(LS.day)} · this week ${sr(LS.week)}${S.day_loss > 0 || S.week_loss > 0 ? ` · your lines: ${S.day_loss > 0 ? fr(S.day_loss) + " a day" : "no daily line"}, ${S.week_loss > 0 ? fr(S.week_loss) + " a week" : "no weekly line"}` : " · no loss line set (Plan tab, Trade settings)"}`); } catch { /* the summary goes out without it */ }
  const fl_ = t.filter((r) => r.trade_date === today && r.fill_price > 0 && r.entry > 0 && !(r.kind === "day" && r.side === "long"));
  if (fl_.length) { const sl = fl_.reduce((a, r) => a + (r.side === "short" ? 1 - r.fill_price / r.entry : r.fill_price / r.entry - 1) * 100, 0) / fl_.length;
    priv.push(`Your fills today: ${fl_.length} typed · on average ${Math.abs(sl).toFixed(2)}% ${sl > 0 ? "worse" : "better"} than the open${sl > 0.1 ? " (over the 0.10% the check allows)" : ""}`); }
  return { new: await pushAlerts(env, S, [{ key: today + "|summary", day: today, kind: "summary", level: "info", title: `ARKA · Day summary · ${dname(today)}`, body: priv.join("\n"), pub: lines.join("\n") }]) };
}

async function journalApi(env, ctx, url, me, request) {
  const op = url.searchParams.get("op") || "list", setup = "Run supabase_arka_journal.sql, then supabase_arka_alerts.sql, in the Supabase SQL editor once; the cron trigger is in wrangler.jsonc.";
  if (op === "run") { if (me.role !== "admin") return fail(403, "Only the desk can run this."); return json(await cronTick(env, ctx, "all")); }
  if (op === "fill") {                                      // "I placed it": your own fill on a paper trade (price and quantity), for the slippage check. Typed by you; nothing reads the broker.
    if (me.role !== "admin" || !request || request.method !== "POST") return fail(403, "Only the desk can record fills.");
    let b = {}; try { b = await request.json(); } catch { /* empty body */ }
    const num = (v) => (v == null || v === "" ? null : +v), id = Math.floor(+b.id), exitOnly = b.which === "exit", clear = b.clear === true;      // stage 39: the exit price too, and clear:true removes a wrong fill
    const price = exitOnly ? null : num(b.price), exit = exitOnly ? num(b.price) : num(b.exit), qty = num(b.qty) == null ? null : Math.floor(num(b.qty)), bad = (v) => !(v > 0) || !isFinite(v);
    if (!(id > 0) || (!clear && price == null && exit == null) || (price != null && bad(price)) || (exit != null && bad(exit))) return fail(400, "Which trade, and at what price?");
    if (qty != null && !(qty >= 0 && qty < 1e7)) return fail(400, "Check the quantity.");
    const r = ((await sb(env, "model_trades?id=eq." + id + "&select=id,entry,symbol")) || [])[0]; if (!r) return fail(404, "That trade is not in the journal.");
    if (!clear && price != null && Math.abs(price / r.entry - 1) > 0.2) return fail(400, `That price is more than 20% from the ${r.symbol} open (${r.entry}): check it.`);
    if (!clear && exit != null && Math.abs(exit / r.entry - 1) > 0.5) return fail(400, `That exit is more than 50% from the ${r.symbol} open (${r.entry}): check it.`);
    const patch = clear ? { fill_price: null, fill_at: null, qty: null, exit_fill: null } : { ...(price != null ? { fill_price: price, fill_at: new Date().toISOString() } : {}), ...(qty > 0 ? { qty } : {}), ...(exit != null ? { exit_fill: exit } : {}) };
    try { await sb(env, "model_trades?id=eq." + id, { method: "PATCH", body: JSON.stringify(patch) }); }
    catch (e) { if (noCol(e)) return fail(409, "Run supabase_arka_alerts.sql once in the Supabase SQL editor: it adds the columns for your fills."); throw e; }
    return json({ ok: true, id, ...patch });
  }
  try {
    const rows = (await sb(env, "model_trades?select=*&order=trade_date.desc,id.desc&limit=400")) || [];
    let snaps = null; try { const last = await sb(env, "intraday_snaps?select=ts&order=ts.desc&limit=1"); snaps = { last: last && last[0] ? last[0].ts : null }; } catch { snaps = { last: null, missing: true }; }
    let done = rows.filter((r) => r.status === "closed" && r.net_pct != null);
    try { const all = await sb(env, "model_trades?status=eq.closed&select=kind,side,symbol,trade_date,net_pct,net_live_pct,entry,entry_live,exit_reason,fill_price,pre_imb,imb15&order=trade_date.desc&limit=3000").catch((e) => {
        if (noCol(e)) return sb(env, "model_trades?status=eq.closed&select=kind,side,symbol,trade_date,net_pct,net_live_pct,entry,entry_live,exit_reason&order=trade_date.desc&limit=3000"); throw e; });
      if (Array.isArray(all) && all.length) done = all.filter((r) => r.net_pct != null); } catch { /* the 400 rows above will do */ }
    const pick = (k) => (r) => (k === "day" ? r.kind === "day" && r.side !== "long" : k === "dayl" ? r.kind === "day" && r.side === "long" : r.kind !== "day" && (!k || r.side === k));      // day: intraday shorts · dayl: intraday longs · long / short: swing trades
    const side = (k) => { const v = done.filter(pick(k)), w = v.filter((r) => r.net_pct > 0), sum = (a) => a.reduce((x, r) => x + r.net_pct, 0), m = v.length ? sum(v) / v.length : null;
      return { n: v.length, sessions: new Set(v.map((r) => r.trade_date)).size, sd: v.length > 1 ? Math.sqrt(v.reduce((x, r) => x + (r.net_pct - m) ** 2, 0) / (v.length - 1)) : null,
        won: v.length ? (w.length / v.length) * 100 : null, avg: m, total: sum(v), stop: v.filter((r) => r.exit_reason === "stop").length, target: v.filter((r) => r.exit_reason === "target").length, time: v.filter((r) => r.exit_reason === "time").length,
        pf: sum(w) > 0 && v.length > w.length ? sum(w) / -sum(v.filter((r) => r.net_pct <= 0)) : null,
        live: (() => { const z = v.filter((r) => r.net_live_pct != null); return z.length ? z.reduce((x, r) => x + r.net_live_pct, 0) / z.length : null; })(), slip: (() => { const z = v.filter((r) => r.entry_live > 0 && r.entry > 0); return z.length ? z.reduce((x, r) => x + (r.side === "short" ? 1 - r.entry_live / r.entry : r.entry_live / r.entry - 1) * 100, 0) / z.length : null; })() }; };
    const L = await liveModel(env, ctx).catch(() => null), audit = auditAll(done, L && L.audit), hyp = { h1: hypTest(done, "pre_imb", -1), h2: hypTest(done, "imb15", -1) };
    const out = { ready: true, rows, stats: { all: side(), long: side("long"), short: side("short"), day: side("day"), dayl: side("dayl") }, audit, hyp, open: rows.filter((r) => r.status === "open").length, snaps, admin: me.role === "admin" };
    if (me.role !== "admin") out.rows = rows.map(({ fill_price, fill_at, qty, exit_fill, ...r }) => r);      // your own fills and quantities stay with the desk
    return json(out);
  } catch (e) {
    if (e.status === 503) return json({ ready: false, why: "Supabase is not connected.", setup });
    return json({ ready: false, why: /does not exist|not find|PGRST205|42P01|404/.test(String(e.body || e.message)) ? "The journal tables are not in Supabase yet." : String(e.message).slice(0, 160), setup });
  }
}
async function alertsApi(env, request, url, me) {          // the alerts list for the bell and the pop-ups; members see them without your quantities and rupee amounts
  const op = url.searchParams.get("op") || "list", admin = me.role === "admin";
  if (op === "test") {
    if (!admin || request.method !== "POST") return fail(403, "Only the desk can send a test alert.");
    const day = istNow().toISOString().slice(0, 10), n = await pushAlerts(env, await getSettings(env), [{ key: day + "|test|" + Date.now(), day, kind: "test", level: "info", title: "ARKA · Test alert", body: "Alerts reach the website and, when it is set up, this Telegram chat. Nothing to do." }]);
    return json({ ok: n > 0, telegram: tgOn(env), stored: n, why: n ? "" : "The alerts table is not in Supabase yet: run supabase_arka_alerts.sql once." });
  }
  try {
    const since = Math.max(0, Math.floor(+url.searchParams.get("since") || 0)), rows = (await sb(env, `arka_alerts?select=id,ts,day,kind,level,title,body,pub&order=id.desc&limit=${since ? 60 : 40}${since ? "&id=gt." + since : ""}`)) || [];
    return json({ ready: true, telegram: tgOn(env), admin, alerts: rows.filter((r) => admin || r.kind !== "pf").map((r) => ({ id: r.id, ts: r.ts, day: r.day, kind: r.kind, level: r.level, title: r.title, body: admin ? r.body : r.pub ?? "" })) });      // stage 49: portfolio alerts are the desk's alone
  } catch (e) {
    if (e.status === 503) return json({ ready: false, why: "Supabase is not connected.", alerts: [] });
    if (missingTable(e)) return json({ ready: false, why: "Run supabase_arka_alerts.sql once in the Supabase SQL editor.", alerts: [] });
    throw e;
  }
}
async function settingsApi(env, request, me) {              // book sizes, funds, margins and Telegram switches: the desk only
  if (me.role !== "admin") return fail(403, "Only the desk sees these settings.");
  if (request.method === "POST") {
    let b = {}; try { b = await request.json(); } catch { /* empty body */ }
    const data = cleanSettings(b);
    try { await sb(env, "arka_settings?on_conflict=id", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ id: 1, data, updated_at: new Date().toISOString() }]) }); }
    catch (e) { if (missingTable(e)) return fail(503, "Run supabase_arka_alerts.sql once in the Supabase SQL editor."); if (e.status === 503) return fail(503, e.message); throw e; }
    return json({ ok: true, settings: data, telegram: tgOn(env) });
  }
  const s = await getSettings(env); return json({ settings: s, ready: !s.missing, telegram: tgOn(env) });
}
async function deskList(env, request, url, me) {            // the Arka desk list (table admin_watchlist): everyone reads, only the admin changes it
  try {
    if (request.method === "GET") {
      let rows = []; try { rows = await sb(env, "admin_watchlist?select=symbol&order=id"); } catch (e) { if (e.status === 503) throw e; rows = []; }
      return json({ syms: [...new Set((rows || []).map((r) => cleanSym(r.symbol)).filter(Boolean))], can_edit: me.role === "admin" });
    }
    if (me.role !== "admin") return fail(403, "Only the Arka desk can change this list.");
    const b = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    const syms = [...new Set((request.method === "POST" ? b.syms || [b.sym] : (url.searchParams.get("s") || "").split(",")).map(cleanSym).filter(Boolean))].slice(0, 200);
    if (!syms.length) return fail(400, "Which stock?");
    if (request.method === "POST") {
      const have = new Set(((await sb(env, "admin_watchlist?select=symbol")) || []).map((r) => cleanSym(r.symbol))), fresh = syms.filter((x) => !have.has(x));
      if (fresh.length) await sb(env, "admin_watchlist", { method: "POST", body: JSON.stringify(fresh.map((symbol) => ({ symbol }))) });
      return json({ ok: true, added: fresh });
    }
    if (request.method === "DELETE") { await sb(env, `admin_watchlist?symbol=in.(${syms.map((x) => `"${x}"`).map(encodeURIComponent).join(",")})`, { method: "DELETE" }); return json({ ok: true }); }
    return fail(405, "Not supported.");
  } catch (e) { return fail(e.status === 503 ? 503 : 502, e.message); }
}
async function watchlist(env, request, url, me) {
  if (url.searchParams.get("desk")) return deskList(env, request, url, me);
  try {
    if (request.method === "PUT") {                     // rename a list (watchlist_page.rename_list)
      const b = await request.json().catch(() => ({})), from = cleanList(b.from), to = cleanList(b.to);
      if (!b.from || !b.to || from === to) return fail(400, "Give the list a new name.");
      await sb(env, `watchlist?list_name=eq.${encodeURIComponent(from)}`, { method: "PATCH", body: JSON.stringify({ list_name: to }) });
      return json({ ok: true, to });
    }
    if (request.method === "POST" || request.method === "DELETE") {       // several stocks in one call (add box, import, remove selected)
      const body = request.method === "POST" ? await request.clone().json().catch(() => ({})) : {};
      const many = request.method === "POST" ? body.syms : url.searchParams.get("ss") ? url.searchParams.get("ss").split(",") : null;
      if (Array.isArray(many)) {
        const list = cleanList(request.method === "POST" ? body.list : url.searchParams.get("list")), syms = [...new Set(many.map(cleanSym).filter(Boolean))].slice(0, 300);
        if (!syms.length) return fail(400, "Which stocks?");
        const inq = `symbol=in.(${syms.map((x) => encodeURIComponent(`"${x}"`)).join(",")})`;
        if (request.method === "DELETE") {
          try { await sb(env, `watchlist?${inq}&list_name=eq.${encodeURIComponent(list)}`, { method: "DELETE" }); }
          catch (e) { if (e.status === 503) throw e; await sb(env, `watchlist?${inq}`, { method: "DELETE" }); }
          return json({ ok: true });
        }
        let have = []; try { have = await sb(env, `watchlist?select=symbol&list_name=eq.${encodeURIComponent(list)}`); } catch (e) { if (e.status === 503) throw e; have = await sb(env, "watchlist?select=symbol"); }
        const got = new Set((have || []).map((r) => cleanSym(r.symbol))), fresh = syms.filter((x) => !got.has(x)), meta = body.meta || {}, pos = (v) => (v == null || v === "" || !(Number(v) > 0) ? null : Number(v));
        if (fresh.length) {
          const row = (symbol) => { const m = meta[symbol] || {}; return { symbol, list_name: list, note: String(m.note || "").trim().slice(0, 200) || null, alert_above: pos(m.above), alert_below: pos(m.below) }; };
          try { await sb(env, "watchlist", { method: "POST", body: JSON.stringify(fresh.map(row)) }); }
          catch (e) { if (e.status === 503) throw e; await sb(env, "watchlist", { method: "POST", body: JSON.stringify(fresh.map((symbol) => ({ symbol }))) }); }
        }
        return json({ ok: true, added: fresh, list });
      }
    }
    if (request.method === "GET") {
      let rows, lists = true;
      try { rows = await sb(env, "watchlist?select=symbol,list_name,note,alert_above,alert_below&order=id"); }
      catch (e) {                                       // table without the list columns: one plain list
        if (e.status === 503) throw e;
        rows = await sb(env, "watchlist?select=symbol&order=id"); lists = false;
      }
      const seen = new Set(), out = [];
      for (const r of rows || []) {
        const sym = cleanSym(r.symbol), list = cleanList(r.list_name);
        if (sym && !seen.has(list + "|" + sym)) { seen.add(list + "|" + sym); out.push({ sym, list, note: r.note || "", above: r.alert_above ?? null, below: r.alert_below ?? null }); }
      }
      return json({ rows: out, lists });
    }
    const hasBody = request.method === "POST" || request.method === "PATCH";
    const b = hasBody ? await request.json().catch(() => ({})) : {};
    const sym = cleanSym(hasBody ? b.sym : url.searchParams.get("s"));
    const list = cleanList(hasBody ? b.list : url.searchParams.get("list"));
    if (!sym) return fail(400, "Which stock?");
    if (request.method === "POST") {
      try { await sb(env, "watchlist", { method: "POST", body: JSON.stringify({ symbol: sym, list_name: list }) }); }
      catch (e) { if (e.status === 503) throw e; await sb(env, "watchlist", { method: "POST", body: JSON.stringify({ symbol: sym }) }); }
      return json({ ok: true, sym, list });
    }
    if (request.method === "DELETE") {
      try { await sb(env, `watchlist?symbol=eq.${encodeURIComponent(sym)}&list_name=eq.${encodeURIComponent(list)}`, { method: "DELETE" }); }
      catch (e) { if (e.status === 503) throw e; await sb(env, `watchlist?symbol=eq.${encodeURIComponent(sym)}`, { method: "DELETE" }); }
      return json({ ok: true });
    }
    if (request.method === "PATCH") {                   // note, price alerts, or move to another list
      const pos = (v) => (v == null || v === "" || !(Number(v) > 0) ? null : Number(v));
      const fields = { note: String(b.note || "").trim().slice(0, 200) || null, alert_above: pos(b.above), alert_below: pos(b.below) };
      if (b.to && cleanList(b.to) !== list) fields.list_name = cleanList(b.to);
      await sb(env, `watchlist?symbol=eq.${encodeURIComponent(sym)}&list_name=eq.${encodeURIComponent(list)}`, { method: "PATCH", body: JSON.stringify(fields) });
      return json({ ok: true });
    }
    return fail(405, "Not supported.");
  } catch (e) { return fail(e.status === 503 ? 503 : 502, e.message); }
}

// ── portfolio (the same Supabase tables the Streamlit app uses: portfolio, portfolio_sells, portfolio_plan) ──
const missingTable = (e) => e.status === 404 || /PGRST205|does not exist|could not find the table|42P01/i.test(String(e.body || e.message || ""));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);          // the date in India
async function optional(env, path) { try { return { rows: (await sb(env, path)) || [], ok: true }; } catch (e) { if (missingTable(e)) return { rows: [], ok: false }; throw e; } }
async function portfolio(env, request, url, sub) {
  try {
    const m = request.method, b = m === "POST" ? await request.json().catch(() => ({})) : {};
    if (sub === "" && m === "GET") {
      const [lots, sells, plans, meta, snaps, sets] = await Promise.all([optional(env, "portfolio?select=id,symbol,name,quantity,buy_price,buy_date,note&order=buy_date.asc.nullsfirst,id.asc"),
        optional(env, "portfolio_sells?select=id,book,symbol,quantity,sell_price,sell_date,note&order=sell_date.asc,id.asc"), optional(env, "portfolio_plan?select=book,symbol,stop_loss,target"),
        optional(env, "portfolio_lot_meta?select=lot_id,book"), optional(env, "portfolio_snapshots?select=snap_date,book,invested,value,realised,dividends&order=snap_date.asc&limit=2000"),
        optional(env, "portfolio_settings?select=key,value")]);
      const plan = {}, bookOf = {};                      // plans are kept per book, as "Book|SYMBOL"
      for (const r of plans.rows) plan[(r.book || "Main") + "|" + cleanSym(r.symbol)] = { stop: r.stop_loss == null ? null : Number(r.stop_loss), target: r.target == null ? null : Number(r.target) };
      for (const r of meta.rows) if (r.lot_id != null) bookOf[String(r.lot_id)] = r.book || "Main";
      const settings = {}; for (const r of sets.rows) settings[r.key] = r.value;
      return json({ table: lots.ok, can_sell: sells.ok, can_plan: plans.ok, can_book: meta.ok, can_snap: snaps.ok, can_set: sets.ok, plan, settings,
        snaps: snaps.rows.map((r) => ({ d: String(r.snap_date).slice(0, 10), book: r.book, inv: Number(r.invested), val: Number(r.value), real: Number(r.realised), div: Number(r.dividends) })),
        lots: lots.rows.map((r) => ({ id: r.id, book: bookOf[String(r.id)] || "Main", sym: cleanSym(r.symbol), name: r.name || "", qty: Number(r.quantity), price: Number(r.buy_price), date: r.buy_date || null, note: r.note || "" })).filter((r) => r.sym && r.qty > 0),
        sells: sells.rows.map((r) => ({ id: r.id, book: r.book || "Main", sym: cleanSym(r.symbol), qty: Number(r.quantity), price: Number(r.sell_price), date: r.sell_date || null, note: r.note || "" })).filter((r) => r.sym && r.qty > 0) });
    }
    if (sub === "" && m === "POST") {
      const sym = cleanSym(b.sym), qty = Number(b.qty), price = Number(b.price), date = isDate(b.date) ? b.date : today();
      if (!sym || !(qty > 0) || !(price > 0)) return fail(400, "Give the stock, a quantity above zero and a buy price above zero.");
      if (date > today()) return fail(400, "The buy date cannot be in the future.");
      const book = cleanList(b.book);
      const made = await sb(env, "portfolio", { method: "POST", headers: { prefer: "return=representation" }, body: JSON.stringify({ symbol: sym, quantity: qty, buy_price: price, buy_date: date, note: String(b.note || "").slice(0, 200) || null }) });
      let booked = true;                                 // a buy outside "Main" is tagged with its book, the way the classic app does it
      if (book !== "Main") {
        const id = made && made[0] && made[0].id;
        try { if (id == null) throw new Error("no id"); await sb(env, "portfolio_lot_meta?on_conflict=lot_id", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ lot_id: String(id), book }) }); }
        catch { booked = false; }
      }
      return json({ ok: true, booked });
    }
    if (sub === "" && m === "DELETE") {
      const id = url.searchParams.get("id");
      if (!/^\d+$/.test(id || "")) return fail(400, "Which buy?");
      await sb(env, "portfolio?id=eq." + id, { method: "DELETE" });
      try { await sb(env, "portfolio_lot_meta?lot_id=eq." + id, { method: "DELETE" }); } catch { /* no book tag to remove */ }
      return json({ ok: true });
    }
    if (sub === "/sell" && m === "DELETE") {
      const id = url.searchParams.get("id");
      if (!/^\d+$/.test(id || "")) return fail(400, "Which sell?");
      await sb(env, "portfolio_sells?id=eq." + id, { method: "DELETE" });
      return json({ ok: true });
    }
    if (sub === "/sell" && m === "POST") {
      const sym = cleanSym(b.sym), qty = Number(b.qty), price = Number(b.price), date = isDate(b.date) ? b.date : today();
      if (!sym || !(qty > 0) || !(price > 0)) return fail(400, "Give the stock, a quantity above zero and a sell price above zero.");
      if (date > today()) return fail(400, "The sell date cannot be in the future.");
      // How many shares are open is checked in the browser, which knows about splits and books; here only the tables are checked.
      const book = cleanList(b.book);
      try { await sb(env, "portfolio_sells", { method: "POST", body: JSON.stringify({ book, symbol: sym, quantity: qty, sell_price: price, sell_date: date, note: String(b.note || "").slice(0, 200) }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Selling needs the extra portfolio tables. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true });
    }
    if (sub === "/move" && m === "POST") {                // move one buy to another book
      if (!/^\d+$/.test(String(b.id || ""))) return fail(400, "Which buy?");
      try { await sb(env, "portfolio_lot_meta?on_conflict=lot_id", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ lot_id: String(b.id), book: cleanList(b.book) }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Books need the extra portfolio tables. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true });
    }
    if (sub === "/snapshot" && m === "POST") {           // one row a day per book (portfolio_page._snapshot)
      const n = (v) => (isFinite(+v) ? Math.round(+v * 100) / 100 : null), book = b.book === "ALL" ? "ALL" : cleanList(b.book);
      try { await sb(env, "portfolio_snapshots?on_conflict=snap_date,book", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" },
              body: JSON.stringify({ snap_date: today(), book, invested: n(b.inv), value: n(b.val), realised: n(b.real), dividends: n(b.div) }) }); }
      catch (e) { if (missingTable(e)) return json({ ok: false, missing: true }); throw e; }
      return json({ ok: true });
    }
    if (sub === "/settings" && m === "POST" && b.limits) {         // stage 49: the desk's own risk limits, in % (daily loss, fall from peak, open risk, one stock, one sector); 0 switches one off
      const c = (v, hi) => Math.max(0, Math.min(hi, Number(v) || 0)), L = b.limits, limits = { daily: c(L.daily, 50), dd: c(L.dd, 90), risk: c(L.risk, 100), stock: c(L.stock, 100), sector: c(L.sector, 100) };
      try { await sb(env, "portfolio_settings?on_conflict=key", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ key: "limits", value: limits }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Saving needs the portfolio_settings table. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true, limits });
    }
    if (sub === "/settings" && m === "POST" && b.account) {        // stage 48: the trading account size (portfolio_settings, key "account"): exposure and cash
      const size = Math.max(0, Math.min(1e11, Number(b.account.size) || 0));
      try { await sb(env, "portfolio_settings?on_conflict=key", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ key: "account", value: { size } }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Saving needs the portfolio_settings table. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true, account: { size } });
    }
    if (sub === "/settings" && m === "POST") {           // the editable tax assumptions (portfolio_settings, key "tax")
      const r = b.tax || {}, c = (v, lo, hi) => Math.max(lo, Math.min(hi, +v || 0)), tax = { stcg: c(r.stcg, 0, 50), ltcg: c(r.ltcg, 0, 50), exempt: c(r.exempt, 0, 1e8), cess: c(r.cess, 0, 10) };
      try { await sb(env, "portfolio_settings?on_conflict=key", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ key: "tax", value: tax }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Saving needs the portfolio_settings table. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true, tax });
    }
    if (sub === "/plan" && m === "POST") {
      const sym = cleanSym(b.sym), pos = (v) => (v == null || v === "" || !(Number(v) > 0) ? null : Number(v));
      if (!sym) return fail(400, "Which stock?");
      try { await sb(env, "portfolio_plan?on_conflict=book,symbol", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" },
              body: JSON.stringify({ book: cleanList(b.book), symbol: sym, stop_loss: pos(b.stop), target: pos(b.target) }) }); }
      catch (e) { if (missingTable(e)) return fail(409, "Stops and targets need the extra portfolio tables. Open Portfolio in the classic app once and run the SQL it shows."); throw e; }
      return json({ ok: true });
    }
    return fail(405, "Not supported.");
  } catch (e) { return fail(e.status === 503 ? 503 : 502, e.message); }
}

// ── files written into the repo by the workflows (public): signals, deals, the daily brief ──
async function repoFile(env, ctx, path, ttl = 600, branch = "main", fresh = false) {      // -> text, or null when the file is not there; fresh skips both caches (stage 44)
  const url = `https://raw.githubusercontent.com/${env.GITHUB_REPO || REPO}/${branch}/${path}`;
  const cache = typeof caches !== "undefined" && caches.default, key = new Request(url);
  if (cache && !fresh) { const hit = await cache.match(key); if (hit) return hit.text(); }
  const r = await fetch(fresh ? `${url}?t=${Date.now()}` : url, { headers: { "user-agent": UA }, ...(fresh ? { cf: { cacheTtl: 0 } } : {}) });
  if (!r.ok) { if (fresh && cache) { const hit = await cache.match(key); if (hit) return hit.text(); } return null; }      // a fresh read that fails falls back to the stored copy
  const text = await r.text();
  if (cache) { const put = cache.put(key, new Response(text, { headers: { "cache-control": `max-age=${ttl}` } })); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; }
  return text;
}
const raw = (text) => new Response(text, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
async function signals(env, ctx) {
  const text = await repoFile(env, ctx, "arka_data/signals/signals.json");
  return text == null ? fail(502, "The signal file could not be read.") : raw(text);
}
// the desk's other files: candles for the chart picker, the index option chain (NIFTY and BANKNIFTY rows only) and the live order log
async function deskFile(env, ctx, url) {
  const f = url.searchParams.get("f");
  if (f === "model") { const t = await repoFile(env, ctx, "arka_data/model/model.json", 120, "main", url.searchParams.get("fresh") === "1"); return t == null ? json({}) : raw(t); }       // stage 44: 2 minutes, not 10       // the Arka Model desk (arka_model.py)
  if (f === "ilab") { const t = await repoFile(env, ctx, "lab.json", 1800, "intraday-data"); return t == null ? json({}) : raw(t); }       // intraday_lab.py results
  if (f === "mfactors") { const t = await repoFile(env, ctx, "arka_data/model/factors.json", 600); return t == null ? json({}) : raw(t); }      // stage 49: nightly factor returns for the Portfolio risk split
  if (f === "mcharts") { const t = await repoFile(env, ctx, "arka_data/model/charts.json", 120); return t == null ? json({}) : raw(t); }
  if (f === "charts") { const t = await repoFile(env, ctx, "arka_data/signals/charts.json"); return t == null ? json({}) : raw(t); }
  if (f === "chain") { const t = await repoFile(env, ctx, "arka_data/fno/chain_latest.csv", 1800); return json({ rows: t == null ? [] : chainRows(t) }); }
  if (f === "log") { const t = await repoFile(env, ctx, "arka_data/signals/log.csv"); if (t == null) return json({ rows: [] });
    const [head, ...rows] = parseCsv(t); return json({ rows: rows.map((r) => Object.fromEntries((head || []).map((h, i) => [h.trim(), r[i] ?? ""]))) }); }
  if (f === "om") { const t = await repoFile(env, ctx, "arka_data/fno/om.json", 1800); return t == null ? json({ ok: false, missing: true }) : raw(t); }       // the Options map (fno_export.py)
  if (f === "oms") { const sym = cleanSym(url.searchParams.get("s")); if (!sym) return fail(400, "Which stock?");
    if (OM_IDX.has(sym)) { const t = await repoFile(env, ctx, "arka_data/fno/om.json", 1800); return json(omIndex(t, sym) || { ok: false, missing: true }); }      // stage 62: the indexes live inside om.json, not in a file of their own
    const t = await repoFile(env, ctx, `arka_data/fno/om/${sym.replace(/&/g, "%26")}.json`, 1800); return t == null ? json({ ok: false, missing: true }) : raw(t); }
  return fail(400, "Which file?");
}
const OM_IDX = new Set(["NIFTY", "BANKNIFTY"]);
export function omIndex(text, sym) {                         // one index from om.json, in the shape of a stock's own file: { sym, levels, chain (the monthly expiry), hist }
  let d; try { d = JSON.parse(text); } catch { return null; }
  const x = d && d.indexes && d.indexes[sym]; if (!x || !x.levels) return null;
  const c = x.chain || {}; return { sym, name: x.name || sym, asof: d.asof || null, levels: x.levels, chain: c.m || (c.strike ? c : {}), hist: x.hist || {} };
}
export function chainRows(text) {                          // chain_latest.csv → [{sym, exp, strike, ce_oi, pe_oi}] for the two indexes (a line scan: the file has every F&O stock)
  const lines = String(text).split("\n"), h = (lines[0] || "").trim().split(","), ix = Object.fromEntries(h.map((k, i) => [k, i])), out = [];
  for (let i = 1; i < lines.length; i++) { const l = lines[i]; if (!(l.startsWith("NIFTY,") || l.startsWith("BANKNIFTY,"))) continue;
    const c = l.trim().split(","); out.push({ sym: c[ix.sym], exp: c[ix.exp], strike: c[ix.strike], ce_oi: c[ix.ce_oi], pe_oi: c[ix.pe_oi] }); }
  return out;
}
export function parseCsv(text) {                           // small CSV reader (handles quoted names with commas)
  const rows = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const out = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
    }
    out.push(cur); rows.push(out);
  }
  return rows;
}
async function deals(env, ctx, url) {                        // stage 52: ?s=SYMBOL returns that share's reported deals only (the Order flow page marks them as levels)
  const text = await repoFile(env, ctx, "arka_data/signals/deals.csv");
  if (text == null) return json({ deals: [] });
  const [head, ...rows] = parseCsv(text), ix = Object.fromEntries((head || []).map((h, i) => [h.trim(), i]));
  const out = rows.map((r) => ({ kind: r[ix.kind], date: r[ix.date], sym: cleanSym(r[ix.sym]), who: (r[ix.who] || "").trim(), side: (r[ix.side] || "").toUpperCase(), qty: Number(r[ix.qty]), price: Number(r[ix.price]), cr: Number(r[ix.value_cr]) }))
    .filter((d) => d.sym && d.cr > 0);
  const stamp = (d) => { const t = Date.parse(d.date); return isNaN(t) ? 0 : t; };
  out.sort((a, b) => stamp(b) - stamp(a) || b.cr - a.cr);
  const one = url ? cleanSym(url.searchParams.get("s")) : "";
  return json({ deals: one ? out.filter((d) => d.sym === one).slice(0, 80) : out.slice(0, 60) });
}
// results of the nightly "Market data" job (the Streamlit engines run in Python on GitHub); only known file names are served
// stage 70: surv = NSE's surveillance flags (market_export.py surv), public exchange data
// They live on the "market-data" branch (replaced each night, so the main branch and Cloudflare builds stay small); older runs wrote to main.
const MARKET_FILES = /^(regime_nifty(500|200|100)|meta|flow|flow_sectors|flow_fpi|flow_index|names|surv|flow(_sectors)?@[a-z0-9]+-[a-z0-9]+-\dy-\d+(\.\d+)?|flow_models@[a-z0-9]+-[a-z0-9]+-\dy-\d+(\.\d+)?@\d+(\.\d+)?)$/;      // the Money flow data choices: flow@arka-n50-5y-0.5
async function market(env, ctx, url) {
  const f = url.searchParams.get("f") || "";
  if (!MARKET_FILES.test(f)) return fail(400, "Unknown market file.");
  const text = (await repoFile(env, ctx, `${f}.json`, 900, "market-data")) ?? (await repoFile(env, ctx, `arka_data/market/${f}.json`, 900));
  return text == null ? fail(404, "Not built yet: run the “Market data” job once in GitHub Actions.") : raw(text);
}
// ── Daily brief (daily_brief.render_brief): the last 7 editions, from the Supabase table arka_briefs (what Streamlit and the morning job
// share) and the files the morning job saves in the repo (arka_data/brief/<day>.json, index.json, latest.json). Supabase wins for a day
// in both, as in daily_brief.Store. "Write now / again" starts the morning job on GitHub (write only, no Telegram): secret GH_ACTIONS_TOKEN.
const BRIEF_WF = "daily-brief.yml";
// Stage 45: GitHub's own timers are best effort and were skipped twice on 1 Dec 2026 (the 7:10 am Data check and the 4:10 pm Intraday data).
// Two Cloudflare cron triggers start GitHub's "Data check" job, which looks at the F&O data, the model file and the candles and restarts
// whatever is behind. It starts one workflow and reads nothing; without the secret GH_ACTIONS_TOKEN it does nothing.
export const BACKUP_CRONS = ["45 1 * * MON-FRI", "15 16 * * MON-FRI", "45 1 * * 1-5", "15 16 * * 1-5"];      // stage 46: Cloudflare counts 1 as Sunday, so the days are written as names      // 07:15 and 21:45 IST, Monday to Friday (UTC in wrangler.jsonc)
export async function backupCheck(env) {
  if (!env.GH_ACTIONS_TOKEN) return { ok: false, why: "GH_ACTIONS_TOKEN is not set" };
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO || REPO}/actions/workflows/data-check.yml/dispatches`, { method: "POST",
    headers: { authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`, accept: "application/vnd.github+json", "user-agent": UA, "x-github-api-version": "2022-11-28", "content-type": "application/json" }, body: JSON.stringify({ ref: "main" }) });
  return { ok: r.status === 204, status: r.status };
}
async function briefText(env, ctx, path, fresh) {             // fresh: straight from GitHub (right after the job ran), else the 5-minute copy
  if (fresh && env.GH_ACTIONS_TOKEN) {
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO || REPO}/contents/${path}?ref=main`, { headers: { authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`, accept: "application/vnd.github.raw+json", "user-agent": UA, "x-github-api-version": "2022-11-28" } });
    return r.ok ? r.text() : null;
  }
  return repoFile(env, ctx, path, fresh ? 30 : 300);
}
async function brief(env, ctx, url, request, me) {
  if (request.method === "POST") return briefWrite(env, request, me);
  if (url.searchParams.get("op") === "run") return briefRun(env, ctx);
  const fresh = url.searchParams.get("fresh") === "1", want = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("day") || "") ? url.searchParams.get("day") : "";
  let sbDays = [], table = null;                            // table: true = arka_briefs is there, false = it is not, null = no Supabase
  if (env.SUPABASE_URL && env.SUPABASE_KEY) {
    try { sbDays = ((await sb(env, "arka_briefs?select=day&kind=eq.am&order=day.desc&limit=7")) || []).map((r) => String(r.day).slice(0, 10)); table = true; }
    catch (e) { table = e.status === 503 ? null : false; }
  }
  let repoDays = [], latest = null;
  const idx = await briefText(env, ctx, "arka_data/brief/index.json", fresh); if (idx) { try { repoDays = (JSON.parse(idx).days || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)); } catch { /* no list */ } }
  const lt = await briefText(env, ctx, "arka_data/brief/latest.json", fresh); if (lt) { try { latest = JSON.parse(lt); if (latest && latest.day && !repoDays.includes(latest.day)) repoDays.push(latest.day); } catch { latest = null; } }
  const days = [...new Set([...sbDays, ...repoDays])].sort().reverse().slice(0, 7), pick = days.includes(want) ? want : days[0];
  let out = null;
  if (pick && sbDays.includes(pick)) { try { const r = await sb(env, `arka_briefs?select=payload&kind=eq.am&day=eq.${pick}&limit=1`); if (r && r[0]) out = typeof r[0].payload === "string" ? JSON.parse(r[0].payload) : r[0].payload; } catch { out = null; } }
  if (!out && pick) { if (latest && latest.day === pick) out = latest; else { const t = await briefText(env, ctx, `arka_data/brief/${pick}.json`, fresh); if (t) { try { out = JSON.parse(t); } catch { out = null; } } } }
  return json({ brief: out, days, table, can_write: Boolean(env.GH_ACTIONS_TOKEN), admin: me.role === "admin" });
}
async function briefWrite(env, request, me) {
  if (!env.GH_ACTIONS_TOKEN) return fail(503, "Writing from the website is not set up: add the secret GH_ACTIONS_TOKEN (a GitHub token that may start Actions in this repository) in Cloudflare.");
  const b = await request.json().catch(() => ({})), again = b.again === true;
  if (again && me.role !== "admin") return fail(403, "Only the desk can write the brief again.");
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO || REPO}/actions/workflows/${BRIEF_WF}/dispatches`, { method: "POST",
    headers: { authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`, accept: "application/vnd.github+json", "user-agent": UA, "x-github-api-version": "2022-11-28", "content-type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { app: again ? "again" : "now" } }) });
  if (r.status !== 204) return fail(502, `GitHub did not start the job (${r.status}). Check that GH_ACTIONS_TOKEN may run Actions in this repository.`);
  return json({ ok: true, at: Date.now() });
}
async function briefRun(env, ctx) {                         // the latest website-started run: queued, running, done or failed
  if (!env.GH_ACTIONS_TOKEN) return json({ run: null });
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO || REPO}/actions/workflows/${BRIEF_WF}/runs?event=workflow_dispatch&per_page=1`, { headers: { authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`, accept: "application/vnd.github+json", "user-agent": UA, "x-github-api-version": "2022-11-28" } });
  if (!r.ok) return json({ run: null });
  const run = ((await r.json()).workflow_runs || [])[0]; if (!run) return json({ run: null });
  let status = null; if (run.status === "completed") { const t = await briefText(env, ctx, "arka_data/brief/status.json", true); if (t) { try { status = JSON.parse(t); } catch { status = null; } } }
  return json({ run: { status: run.status, conclusion: run.conclusion, created: Date.parse(run.created_at), url: run.html_url }, status });
}

// ── Screener (smart_scan_page.py): price files from the "Screener data" job, saved setups, and the AI reader ──
// Price files are passed through without being read here (they are big; the browser unpacks them).
async function repoStream(env, ctx, path, ttl, branch) {
  const url = `https://raw.githubusercontent.com/${env.GITHUB_REPO || REPO}/${branch}/${path}`, cache = typeof caches !== "undefined" && caches.default, key = new Request(url);
  let r = cache ? await cache.match(key) : null;
  if (!r) { const got = await fetch(url, { headers: { "user-agent": UA } }); if (!got.ok) return null;
    r = new Response(got.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": `max-age=${ttl}` } });
    if (cache) { const put = cache.put(key, r.clone()); ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put; } }
  return new Response(r.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": `private, max-age=${Math.min(ttl, 300)}` } });
}
async function scanFile(env, ctx, url) {
  const f = url.searchParams.get("f") || "";
  if (f === "live") return (await repoStream(env, ctx, "live.json", 120, "scan-live")) || json({ missing: true });
  if (!/^(meta|nifty|deliv|[hx]\d{1,2})$/.test(f)) return fail(400, "Unknown file.");
  return (await repoStream(env, ctx, `${f}.json`, f === "meta" ? 300 : 900, "scan-data")) || (f === "meta" || /^[hx]/.test(f) ? fail(404, "Not built yet: run the “Screener data” job once in GitHub Actions.") : json({ missing: true }));
}
// saved setups: the same Supabase table the Streamlit Screener uses (setups), so both apps show the same setups
const SETUP_COLS = "id,name,price_min,price_max,rsi_min,rsi_max,volume_multiplier,atr_pct_min,atr_pct_max,move_pct_min,move_pct_max,rule_config,visual_rules,created_at";
const canEditSetup = (row, me, hasOwner) => me.role === "admin" || (hasOwner && (row.owner || "admin") === "member");
async function setups(env, request, url, me) {
  try {
    const hasOwner = async () => { try { await sb(env, "setups?select=owner&limit=1"); return true; } catch (e) { if (e.status === 503) throw e; return false; } };
    if (request.method === "GET") {
      const img = url.searchParams.get("img");
      if (img) { if (!/^\d{1,18}$/.test(img)) return fail(400, "Which setup?"); const rows = await sb(env, `setups?select=reference_image_b64&id=eq.${encodeURIComponent(img)}&limit=1`); return json({ b64: (rows && rows[0] && rows[0].reference_image_b64) || null }); }
      let rows = null, owner = false, err = null;
      for (const cols of [SETUP_COLS + ",owner", SETUP_COLS]) { try { rows = await sb(env, `setups?select=${cols}&order=created_at.desc`); owner = cols.endsWith(",owner"); err = null; break; } catch (e) { if (e.status === 503) throw e; err = e; } }
      if (err) return fail(502, missingTable(err) ? "The setups table is not in Supabase yet: run the SQL shown under My setups → Storage once." : "Setups could not be loaded: " + String(err.message).slice(0, 120));
      return json({ setups: (rows || []).map((r) => ({ ...r, can_edit: canEditSetup(r, me, owner) })), has_owner: owner, role: me.role, ai: Boolean(env.GEMINI_KEY && String(env.GEMINI_KEY).trim()) });
    }
    if (request.method === "POST") {
      const b = await request.json().catch(() => ({})), name = String(b.name || "").trim().slice(0, 80), pmin = Number(b.pmin), pmax = Number(b.pmax), rules = Array.isArray(b.rules) ? b.rules.slice(0, 40) : [];
      if (!name) return fail(400, "Give the setup a name.");
      if (!(pmin >= 0) || !(pmax >= 0) || pmin > pmax) return fail(400, "The price band is not right.");
      if (!rules.length) return fail(400, "Add at least one rule.");
      const tol = Number(b.tol), row = { name, price_min: pmin, price_max: pmax, rsi_min: 0, rsi_max: 100, volume_multiplier: 0, atr_pct_min: 0, atr_pct_max: 0, move_pct_min: 0, move_pct_max: 0, visual_rules: String(b.desc || "").slice(0, 6000),
        rule_config: { version: 2, min_pass: Math.max(0, Math.trunc(Number(b.min_pass) || 0)), tol: isFinite(tol) ? Math.max(0, Math.min(0.3, tol)) : 0.05, rules: rules.map((r) => { const o = { ...r }; delete o._id; return o; }) } };
      if (b.img_b64) { if (String(b.img_b64).length > 2_000_000) return fail(400, "That picture is too large (1.5 MB at most)."); row.reference_image_b64 = String(b.img_b64); }
      const owner = await hasOwner(), id = b.id == null || b.id === "" ? null : String(b.id);
      if (id && !/^\d{1,18}$/.test(id)) return fail(400, "Which setup?");
      const send = async (payload) => (id ? sb(env, `setups?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { prefer: "return=representation" }, body: JSON.stringify(payload) })
        : sb(env, "setups", { method: "POST", headers: { prefer: "return=representation" }, body: JSON.stringify([payload]) }));
      if (id) { const cur = await sb(env, `setups?select=${owner ? "id,owner" : "id"}&id=eq.${encodeURIComponent(id)}&limit=1`); if (!cur || !cur[0]) return fail(404, "That setup is no longer there.");
        if (!canEditSetup(cur[0], me, owner)) return fail(403, "This is a desk setup: duplicate it to make your own copy."); }
      try { const out = await send(!id && owner ? { ...row, owner: me.role } : row); return json({ ok: true, id: out && out[0] ? out[0].id : id }); }
      catch (e) { if (/rule_config/.test(String(e.body || e.message))) return fail(400, "Your setups table has no rule_config column: run the SQL shown under My setups → Storage once, then save again."); throw e; }
    }
    if (request.method === "DELETE") {
      const id = url.searchParams.get("id"); if (!id || !/^\d{1,18}$/.test(id)) return fail(400, "Which setup?");
      const owner = await hasOwner(), cur = await sb(env, `setups?select=${owner ? "id,owner" : "id"}&id=eq.${encodeURIComponent(id)}&limit=1`);
      if (!cur || !cur[0]) return json({ ok: true });
      if (!canEditSetup(cur[0], me, owner)) return fail(403, "This is a desk setup: only the desk can delete it.");
      await sb(env, `setups?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" }); return json({ ok: true });
    }
    return fail(405, "Not supported.");
  } catch (e) { return fail(e.status === 503 ? 503 : 502, e.status === 503 ? e.message : "Setups: " + String(e.message || e).slice(0, 160)); }
}
// Gemini (secret GEMINI_KEY, the same key Arka AI uses in Streamlit). Only what the page sends goes out: a setup description, the rules as text,
// a reference chart picture and a chart of a public stock. Never holdings or the watchlist.
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
export function pickGeminiModels(names, prefer = "gemini-2.5-flash") {     // smart_scan_page.gemini_model: the newest stable "flash" this key can use, then the others as spares
  const ok = names.filter((n) => n.startsWith("gemini-") && n.includes("flash") && !["lite", "preview", "exp", "image", "tts", "live", "audio", "embedding", "thinking"].some((x) => n.includes(x)));
  const ver = (n) => parseFloat((n.match(/\d+(?:\.\d+)?/) || ["0"])[0]), sorted = ok.slice().sort((a, b) => ver(b) - ver(a) || a.length - b.length);
  const first = ok.includes(prefer) || !sorted.length ? prefer : sorted[0];
  return [...new Set([first, ...sorted, prefer, "gemini-flash-latest"])].slice(0, 4);
}
async function geminiNames(env, ctx) {
  try { const d = await cached("gemini-models", 6 * 3600, async () => { const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { "x-goog-api-key": env.GEMINI_KEY } }); if (!r.ok) throw new Error("models " + r.status);
      const j = await r.json(); return { names: (j.models || []).filter((m) => (m.supportedGenerationMethods || ["generateContent"]).includes("generateContent")).map((m) => String(m.name || "").split("/").pop()) }; }, ctx, 7 * 86400);
    return d.names || []; } catch { return []; }
}
async function geminiModels(env, ctx) { return pickGeminiModels(await geminiNames(env, ctx)); }
async function ai(env, ctx, request) {
  if (request.method !== "POST") return fail(405, "Not supported.");
  if (!env.GEMINI_KEY || !String(env.GEMINI_KEY).trim()) return fail(503, "Arka AI is not connected: add the secret GEMINI_KEY in the Cloudflare project settings.");
  const b = await request.json().catch(() => ({})), prompt = String(b.prompt || "").slice(0, 24000), images = (Array.isArray(b.images) ? b.images : []).slice(0, 2);
  if (!prompt.trim()) return fail(400, "Nothing to read.");
  const parts = [{ text: prompt }];
  for (const im of images) { const data = String((im && im.data) || ""), mime = /^image\/(png|jpeg|webp)$/.test((im && im.mime) || "") ? im.mime : "image/png"; if (!data || data.length > 2_800_000) return fail(400, "That picture is too large (2 MB at most)."); parts.push({ inline_data: { mime_type: mime, data } }); }
  const temp = Math.max(0, Math.min(1, Number(b.temperature) || 0.1)), models = await geminiModels(env, ctx); let last = "";
  for (const model of models) for (const think of b.think === false ? [false] : [true, false]) {
    const cfg = { responseMimeType: "application/json", temperature: temp }; if (think) cfg.thinkingConfig = { thinkingBudget: 1024 };
    let r; try { r = await fetch(`${GEMINI}/models/${model}:generateContent`, { method: "POST", headers: { "x-goog-api-key": env.GEMINI_KEY, "content-type": "application/json" }, body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: cfg }) }); }
    catch (e) { last = "network"; break; }
    const text = await r.text();
    if (r.ok) { try { const j = JSON.parse(text), out = (((j.candidates || [])[0] || {}).content || {}).parts || [], txt = out.filter((x) => !x.thought).map((x) => x.text || "").join("").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim(); return json({ ok: true, model, data: JSON.parse(txt) }); }
      catch { last = "The AI reply could not be read."; break; } }
    last = `${r.status}`; if (think && /think/i.test(text)) continue;                  // this model has no thinking setting: ask again without it
    break;                                                                           // busy (429 / 503) or not available: try the next model
  }
  return fail(502, /^(429|503)$/.test(last) ? "Arka AI is busy right now. Try again in a minute, or use the built-in reader." : "Arka AI could not answer (" + last + ").");
}

// ── Arka AI (arka_ai.py) ──
// Gemini exactly as Streamlit calls it: the Arka system prompt, temperature 0, the thinking budget of the chosen speed (Fast 0, Balanced 1024,
// Deep = the model decides), a busy model is tried once more after 2.5 s and then the next one, a retired name moves on, at most 4 models.
// Only what the page sends goes out: public prices and detections, the playbook text, a chart picture, a PDF or pictures the trader uploads.
const ARKA_MODEL_RX = /^gemini-(\d+(?:\.\d+)?)-flash$/;
export function rankArkaModels(names, prefer = "") {           // arka_ai._rank_models: stable gemini-<version>-flash, newest first, then safe fallbacks
  const stable = [...new Set(names.filter((n) => ARKA_MODEL_RX.test(n)))].sort((a, b) => parseFloat(b.match(ARKA_MODEL_RX)[1]) - parseFloat(a.match(ARKA_MODEL_RX)[1]));
  return [...new Set([prefer, ...stable, "gemini-2.5-flash", "gemini-flash-latest"].filter(Boolean))];
}
const busyText = (t) => /503|unavailable|high demand|overloaded|429|resource_exhausted|resource exhausted|deadline|timed out|timeout|500 internal/i.test(t);
const goneText = (t) => /not found|404|is not supported|deprecated|no longer available|unknown model|not_found/i.test(t);
let arkaModelOk = "", arkaNoThinking = false;                   // per running copy of the worker, like Streamlit's session values
async function arkaAi(env, ctx, request) {
  if (request.method !== "POST") return fail(405, "Not supported.");
  if (!env.GEMINI_KEY || !String(env.GEMINI_KEY).trim()) return fail(503, "Gemini is not configured: add the secret GEMINI_KEY in the Cloudflare project settings.");
  const b = await request.json().catch(() => ({})), prompt = String(b.prompt || "").slice(0, 600000);
  if (!prompt.trim()) return fail(400, "Nothing to send.");
  const parts = [{ text: prompt }];
  for (const f of (Array.isArray(b.files) ? b.files : []).slice(0, 8)) { const uri = String((f && f.uri) || ""), mime = /^(application\/pdf|image\/(png|jpeg|webp))$/.test((f && f.mime) || "") ? f.mime : "";
    if (!/^https:\/\/generativelanguage\.googleapis\.com\//.test(uri) || !mime) return fail(400, "That upload is not usable."); parts.push({ file_data: { mime_type: mime, file_uri: uri } }); }
  for (const im of (Array.isArray(b.images) ? b.images : []).slice(0, 2)) { const data = String((im && im.data) || ""); if (!data || data.length > 2_800_000) return fail(400, "That picture is too large."); parts.push({ inline_data: { mime_type: "image/png", data } }); }
  const wantJson = b.json !== false, budget = b.budget === null || b.budget === undefined ? null : Math.max(0, Math.min(24576, Math.trunc(Number(b.budget) || 0)));
  const ranked = rankArkaModels(await geminiNames(env, ctx), String(env.ARKA_GEMINI_MODEL || "").trim()), models = [...new Set([arkaModelOk, ...ranked].filter(Boolean))].slice(0, 4);
  let last = "", busy = false;
  const call = async (model, think) => {
    const cfg = { temperature: 0.0 }; if (wantJson) cfg.responseMimeType = "application/json"; if (think) cfg.thinkingConfig = { thinkingBudget: budget };
    const body = { contents: [{ role: "user", parts }], generationConfig: cfg }; if (b.system !== false) body.systemInstruction = { parts: [{ text: String(b.system_text || "").slice(0, 8000) }] };
    const r = await fetch(`${GEMINI}/models/${model}:generateContent`, { method: "POST", headers: { "x-goog-api-key": env.GEMINI_KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
    return [r.ok, r.status, await r.text()];
  };
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let ok, status, text;
      try { const think = budget !== null && !arkaNoThinking; [ok, status, text] = await call(model, think);
        if (!ok && think && /think/i.test(text)) { arkaNoThinking = true; [ok, status, text] = await call(model, false); } }        // this model takes no budget: run without it
      catch (e) { ok = false; status = 0; text = "network: " + String(e.message || e); }
      if (ok) { let out = ""; try { const j = JSON.parse(text), c = (j.candidates || [])[0] || {}; out = ((c.content || {}).parts || []).filter((x) => !x.thought).map((x) => x.text || "").join("").trim(); } catch { out = ""; }
        arkaModelOk = model; return json({ ok: true, model, text: out }); }
      last = `${status} ${text.slice(0, 300)}`;
      if (busyText(last)) { busy = true; if (attempt === 0) { await new Promise((r) => setTimeout(r, 2500)); continue; } break; }
      if (goneText(last)) break;
      return fail(502, "Gemini call failed: " + last.slice(0, 240));
    }
  }
  if (busy) return fail(503, "Google's AI service is busy right now (tried " + models.join(", ") + "). Nothing is wrong with your key or the app: wait a minute and press the button again.");
  return fail(502, "Gemini call failed: " + last.slice(0, 240));
}
// A PDF or a picture for Arka AI: streamed to Gemini's file store (kept by Google for 48 hours), so this worker never holds the bytes.
async function aiUpload(env, request) {
  if (request.method !== "POST") return fail(405, "Not supported.");
  if (!env.GEMINI_KEY || !String(env.GEMINI_KEY).trim()) return fail(503, "Gemini is not configured: add the secret GEMINI_KEY in the Cloudflare project settings.");
  const mime = request.headers.get("x-file-type") || "", n = Number(request.headers.get("content-length") || 0);
  if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(mime)) return fail(400, "Only PDF, PNG and JPG files.");
  if (!(n > 0) || !request.body) return fail(400, "The file is empty.");
  if (n > 18 * 1024 * 1024) return fail(400, mime === "application/pdf" ? "This PDF is larger than 18 MB. Split it or export a smaller copy, then upload again." : "That picture is larger than 18 MB.");
  const start = await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files", { method: "POST", headers: { "x-goog-api-key": env.GEMINI_KEY, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
    "X-Goog-Upload-Header-Content-Length": String(n), "X-Goog-Upload-Header-Content-Type": mime, "content-type": "application/json" }, body: JSON.stringify({ file: { display_name: "arka-upload" } }) });
  const to = start.headers.get("x-goog-upload-url"); if (!start.ok || !to) return fail(502, "Gemini did not accept the upload (" + start.status + ").");
  let body = request.body; if (typeof FixedLengthStream !== "undefined") { const fl = new FixedLengthStream(n); request.body.pipeTo(fl.writable).catch(() => {}); body = fl.readable; }
  const up = await fetch(to, { method: "POST", headers: { "Content-Length": String(n), "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body });
  if (!up.ok) return fail(502, "The upload to Gemini failed (" + up.status + ").");
  let f = ((await up.json().catch(() => ({}))).file) || {};
  for (let i = 0; i < 20 && f.state === "PROCESSING" && f.name; i++) { await new Promise((r) => setTimeout(r, 1500));
    const g = await fetch(`${GEMINI}/${f.name}`, { headers: { "x-goog-api-key": env.GEMINI_KEY } }); if (g.ok) f = await g.json(); }
  if (!f.uri || f.state === "FAILED") return fail(502, "Gemini could not read this file.");
  return json({ ok: true, uri: f.uri, mime: f.mimeType || mime });
}
// The playbook: the Pinecone index "arka-trading-rules" that Streamlit's Arka AI uses (setups, lessons, labelled zones, zone styles, logged plans).
// Items are read back by id, the vectors are placeholders. The list goes to the page unread (no work here), the page decodes it.
const PC_INDEX = "arka-trading-rules", PC_VER = "2025-01";
const pcHead = (env) => ({ "Api-Key": String(env.PINECONE_KEY).trim(), "X-Pinecone-API-Version": PC_VER, "content-type": "application/json" });
let pcInfo = null;                                              // { host, dim }
async function pinecone(env) {
  if (pcInfo) return pcInfo;
  let host = String(env.PINECONE_HOST || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, ""), dim = 0;
  if (!host) {                                                  // find the index by name, and create it when it is not there (as Streamlit does)
    let r = await fetch(`https://api.pinecone.io/indexes/${PC_INDEX}`, { headers: pcHead(env) });
    if (r.status === 404) { const c = await fetch("https://api.pinecone.io/indexes", { method: "POST", headers: pcHead(env), body: JSON.stringify({ name: PC_INDEX, dimension: 768, metric: "cosine", spec: { serverless: { cloud: "aws", region: "us-east-1" } } }) });
      if (!c.ok && c.status !== 409) throw new Error("Pinecone could not create the index (" + c.status + ")."); r = await fetch(`https://api.pinecone.io/indexes/${PC_INDEX}`, { headers: pcHead(env) }); }
    if (!r.ok) throw new Error("Pinecone answered " + r.status + "."); const j = await r.json(); host = j.host; dim = Number(j.dimension) || 0;
    if (!host || (j.status && j.status.ready === false)) throw new Error("The Pinecone index is still being created. Try again in a minute.");
  }
  if (!dim) { try { const s = await fetch(`https://${host}/describe_index_stats`, { method: "POST", headers: pcHead(env), body: "{}" }); if (s.ok) dim = Number((await s.json()).dimension) || 0; } catch { /* default below */ } }
  pcInfo = { host, dim: dim || 768 }; return pcInfo;
}
const pcCall = async (env, info, path, body) => { const r = await fetch(`https://${info.host}${path}`, { method: "POST", headers: pcHead(env), body: JSON.stringify(body) }); if (!r.ok) throw new Error("Pinecone answered " + r.status + ": " + (await r.text()).slice(0, 160)); return r; };
async function arkaStore(env, ctx, request, url) {
  const cloud = Boolean(env.PINECONE_KEY && String(env.PINECONE_KEY).trim()), ai = Boolean(env.GEMINI_KEY && String(env.GEMINI_KEY).trim());
  if (request.method === "GET" && url.searchParams.get("op") === "status") return json({ cloud, ai, model: arkaModelOk || "" });
  if (!cloud) return fail(503, "Playbook storage is not connected: add the secrets PINECONE_KEY (and PINECONE_HOST) in the Cloudflare project settings.");
  try {
    const info = await pinecone(env), vec = () => new Array(info.dim).fill(0.001);
    if (request.method === "GET") {                             // every item: one query with the placeholder vector returns them all (up to 1,000), metadata only
      const r = await pcCall(env, info, "/query", { vector: vec(), topK: 1000, includeMetadata: true, includeValues: false, namespace: "" });
      return new Response(r.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-arka-ai": ai ? "1" : "0" } });
    }
    if (request.method !== "POST") return fail(405, "Not supported.");
    const b = await request.json().catch(() => ({}));
    if (b.op === "save") {
      const kinds = ["setup", "lesson", "feedback", "style", "call"], kind = String(b.kind || ""); if (!kinds.includes(kind)) return fail(400, "Unknown item kind.");
      const compact = JSON.stringify(b.payload ?? {}); if ([...compact].length > 34000) return fail(400, "This item is too large to store (over 34 KB). Trim it or split the document.");
      const label = { setup: "Setup", lesson: "Lesson", feedback: "Labelled Zones", style: "Zone Style", call: "Logged Plan" }[kind];
      const name = String(b.name || "").trim().slice(0, 200) || label, rand = [...crypto.getRandomValues(new Uint8Array(2))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const id = `${kind}_${Date.now()}_${rand}`, savedAt = new Date().toISOString().replace("Z", "000+00:00");
      const meta = { memory_kind: kind, item_id: id, name, active: Boolean(b.active), saved_at: savedAt, source_name: String(b.source_name || "").slice(0, 300), source_text: String(b.source_text || "").slice(0, 3000), version: "arka-v10" };
      if (kind === "setup") Object.assign(meta, { setup_id: id, setup_name: name, setup_json: compact }); else meta.item_json = compact;
      await pcCall(env, info, "/vectors/upsert", { vectors: [{ id, values: vec(), metadata: meta }], namespace: "" });
      for (const other of (Array.isArray(b.deactivate) ? b.deactivate : []).slice(0, 50)) await pcCall(env, info, "/vectors/update", { id: String(other), setMetadata: { active: false }, namespace: "" });    // one active zone style at a time
      return json({ ok: true, item: { item_id: id, kind, name, active: Boolean(b.active), saved_at: savedAt, source: meta.source_name, payload: b.payload ?? {} } });
    }
    if (b.op === "active") { await pcCall(env, info, "/vectors/update", { id: String(b.id || ""), setMetadata: { active: Boolean(b.active) }, namespace: "" }); return json({ ok: true }); }
    if (b.op === "delete") { await pcCall(env, info, "/vectors/delete", { ids: [String(b.id || "")], namespace: "" }); return json({ ok: true }); }
    return fail(400, "Unknown request.");
  } catch (e) { pcInfo = null; return fail(502, String(e.message || e).slice(0, 200)); }
}

export default {
  async scheduled(event, env, ctx) {
    if (BACKUP_CRONS.includes(event && event.cron)) { ctx.waitUntil(backupCheck(env).catch(() => null)); return; }      // stage 45: 7:15 am and 9:45 pm IST
    ctx.waitUntil(cronTick(env, ctx).catch(() => null)); },      // the cron trigger: snapshots and the paper-trade journal
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname;
    if (!p.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(request) : fail(404, "Not found.");
    try {
      if (p === "/api/health") {                        // which settings exist (true/false only, never a value)
        const has = (n) => Boolean(env[n] && String(env[n]).trim());
        return json({ sign_in: has("AUTH_SECRET") && (has("ADMIN_PASS") || has("MEMBER_PASS")), storage: has("SUPABASE_URL") && has("SUPABASE_KEY"), ai: has("GEMINI_KEY"), playbook: has("PINECONE_KEY"), telegram: has("TELEGRAM_BOT_TOKEN") && has("TELEGRAM_CHAT_ID") });
      }
      if (p === "/api/login" && request.method === "POST") return login(env, request);
      if (p === "/api/logout" && request.method === "POST") return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
      const me = await readToken(env, request);
      if (!me) return fail(401, "Please sign in.");
      if (p === "/api/me") return json(me);
      if (p === "/api/quotes") return quotes(url, ctx, env);
      if (p === "/api/angel") return angelApi(env, ctx, url);
      if (p === "/api/stock") return stock(url, ctx);
      if (p === "/api/history") return history(url, ctx);
      if (p === "/api/overview") return overview(url, ctx, env);
      if (p === "/api/mmi") return mmi(ctx);
      if (p === "/api/gift") return gift(ctx);
      if (p === "/api/feed") return feed(url, ctx);
      if (p === "/api/search") return search(url, ctx);
      if (p === "/api/symbols") return symbolsApi(env, ctx);
      if (p === "/api/screener") return screener(url, ctx);
      if (p === "/api/screener/peers") return screenerPeers(url, ctx);
      if (p === "/api/screener/holders") return screenerHolders(url, ctx);
      if (p === "/api/yinfo") return yinfo(url, ctx);
      if (p === "/api/bse") return bse(url, ctx);
      if (p === "/api/dlv") return dlv(env, ctx, url);
      if (p === "/api/intraday") return intraday(url, ctx);
      if (p === "/api/fpi") return fpiReport(url, ctx);
      if (p === "/api/note") return notes(env, request, url);
      if (p === "/api/watchlist") return watchlist(env, request, url, me);
      if (p === "/api/dlvlast") return dlvMany(env, ctx, url);
      if (p === "/api/cal") return calMany(url, ctx);
      if (p === "/api/signals") return signals(env, ctx);
      if (p === "/api/desk") return deskFile(env, ctx, url);
      if (p === "/api/journal") return journalApi(env, ctx, url, me, request);
      if (p === "/api/alerts") return alertsApi(env, request, url, me);
      if (p === "/api/settings") return settingsApi(env, request, me);
      if (p === "/api/status") return statusApi(env, ctx, me);
      if (p === "/api/deals") return deals(env, ctx, url);
      if (p === "/api/tape") return tapeApi(env, url, me);
      if (p === "/api/brief") return brief(env, ctx, url, request, me);
      if (p === "/api/market") return market(env, ctx, url);
      if (p === "/api/scan") return scanFile(env, ctx, url);
      if (p === "/api/setups") return setups(env, request, url, me);
      if (p === "/api/ai") return ai(env, ctx, request);
      if (p === "/api/ai/arka") return arkaAi(env, ctx, request);
      if (p === "/api/ai/upload") return aiUpload(env, request);
      if (p === "/api/arka") return arkaStore(env, ctx, request, url);
      if (["/api/portfolio", "/api/portfolio/sell", "/api/portfolio/plan", "/api/portfolio/move", "/api/portfolio/snapshot", "/api/portfolio/settings"].includes(p)) {
        if (me.role !== "admin") return fail(403, "Portfolio is private to the desk.");      // stage 48: the desk's real positions; members never read or change them
        return portfolio(env, request, url, p.slice("/api/portfolio".length)); }
      return fail(404, "Not found.");
    } catch (e) {
      return fail(500, "Something went wrong on the server.");
    }
  },
};
