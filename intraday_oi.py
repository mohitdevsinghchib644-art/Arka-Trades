"""Arka Trades · intraday open interest collector.

Reads five-minute open interest for the futures of every F&O stock (plus NIFTY and BANK NIFTY) from Angel One SmartAPI and
keeps it as one file a month:  oi5/YYYY-MM.csv.gz  with the columns  sym,t,exp,oi   (t is Indian time, exp the expiry of the contract
that was asked). Angel One answers with one continuous near-month series, so there is one reading per name and time.
The files live on the "intraday-data" branch, next to the five-minute candles. Angel One only has this history for contracts
that are still listed (about three months back), so the history grows from the first run onward: run it early, it cannot be
rebuilt later.

What this script may call, and nothing else:
    1. loginByPassword          to get a session
    2. getOIData                historical open interest
It never calls an order, GTT, funds, holdings or position endpoint, and never prints or stores the session.

    python intraday_oi.py --out DIR            what is missing: about 100 days on the first run, the last few days after that

Needs four environment values (GitHub Actions secrets): ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET.
"""
from __future__ import annotations
import argparse, datetime as dt, glob, gzip, json, os, sys, time, urllib.request, urllib.error
from pathlib import Path
from intraday_data import totp, fno_symbols, IST

BASE = os.environ.get("ARKA_ANGEL_BASE", "https://apiconnect.angelone.in")
MASTER = os.environ.get("ARKA_ANGEL_MASTER", "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json")
INTERVAL, WINDOW, GAP = "FIVE_MINUTE", 25, float(os.environ.get("ARKA_ANGEL_GAP", "0.5"))
WAIT = float(os.environ.get("ARKA_ANGEL_WAIT", "1"))        # 0 in tests: no real pauses
ALLOWED = ("/rest/auth/angelbroking/user/v1/loginByPassword", "/rest/secure/angelbroking/historical/v1/getOIData")
INDEX = ("NIFTY", "BANKNIFTY"); FMT = "%Y-%m-%d %H:%M"


def call(path: str, body: dict, key: str, jwt: str = "") -> dict:
    if path not in ALLOWED:                                                 # a hard stop: this script can only log in and read open interest
        raise RuntimeError("This script does not call " + path)
    head = {"content-type": "application/json", "accept": "application/json", "x-usertype": "USER", "x-sourceid": "WEB", "x-clientlocalip": "127.0.0.1",
            "x-clientpublicip": "127.0.0.1", "x-macaddress": "00:00:00:00:00:00", "x-privatekey": key,
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"}
    if jwt:
        head["authorization"] = "Bearer " + jwt
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers=head, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="replace")[:200]
        try:
            return json.loads(txt)
        except Exception:
            return {"status": False, "message": f"HTTP {e.code}", "errorcode": "HTTP" + str(e.code)}
    except Exception as e:
        return {"status": False, "message": "timeout " + str(e)[:60], "errorcode": "NET"}


def login(env: dict) -> str:
    d = call(ALLOWED[0], {"clientcode": env["ANGEL_CLIENT_CODE"], "password": env["ANGEL_PIN"], "totp": totp(env["ANGEL_TOTP_SECRET"])}, env["ANGEL_API_KEY"])
    jwt = (d.get("data") or {}).get("jwtToken") if d.get("status") else None
    if not jwt:
        raise SystemExit("Angel One login refused: " + str(d.get("message") or d.get("errorcode") or "no reason given")[:120])
    return jwt


def expiry(x: str) -> str | None:
    """Angel One writes 30DEC2026; stored as 2026-12-30."""
    try: return dt.datetime.strptime(str(x).strip().upper(), "%d%b%Y").strftime("%Y-%m-%d")
    except Exception: return None


def futures(want: set, today: str) -> list:
    """[(SYMBOL, expiry, token)]: the nearest futures contract of each wanted name that has not expired."""
    req = urllib.request.Request(MASTER, headers={"user-agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=240) as r:
        rows = json.loads(r.read().decode())
    out = []
    for x in rows:
        if x.get("exch_seg") != "NFO" or x.get("instrumenttype") not in ("FUTSTK", "FUTIDX"): continue
        name, tk, e = str(x.get("name", "")).upper(), str(x.get("token", "")), expiry(x.get("expiry", ""))
        if name in want and tk.isdigit() and e and e >= today:
            out.append((name, e, tk))
    near = {}
    for name, e, tk in sorted(out):          # the nearest expiry only: Angel One answers for that token with one continuous near-month
        near.setdefault(name, (name, e, tk))  # series (checked against NSE's end-of-day figures), and refuses the far months
    return sorted(near.values())


def parse(rows) -> list:
    """Angel One's answer as [(time 'YYYY-MM-DD HH:MM', oi)]. Each item is {"time": ..., "oi": ...}; a [time, oi] pair is read too."""
    out = []
    for r in rows or []:
        try:
            t, v = (r.get("time"), r.get("oi")) if isinstance(r, dict) else (r[0], r[-1])
            t = str(t)[:16].replace("T", " "); dt.datetime.strptime(t, FMT); v = int(float(v))
            if v >= 0: out.append((t, v))
        except Exception:
            continue
    return out


class Session:
    def __init__(self, env: dict, minutes: float):
        self.env, self.jwt, self.pace, self.waits, self.t0, self.budget = env, login(env), GAP, 0, time.time(), minutes * 60

    def out_of_time(self) -> bool:
        return time.time() - self.t0 > self.budget

    def oi(self, token: str, a: dt.datetime, b: dt.datetime) -> list | None:
        """One window. None: the call failed for good. []: nothing there."""
        body = {"exchange": "NFO", "symboltoken": str(token), "interval": INTERVAL, "fromdate": a.strftime(FMT), "todate": b.strftime(FMT)}; relogged = False
        for attempt in range(6):
            time.sleep(self.pace * WAIT)
            d = call(ALLOWED[1], body, self.env["ANGEL_API_KEY"], self.jwt)
            if d.get("status"):
                return parse(d.get("data"))
            msg, code = str(d.get("message") or ""), str(d.get("errorcode") or ""); low = msg.lower()
            if "no data" in low: return []
            if ("token" in low or "session" in low or code in ("AG8001", "AG8002", "AB8050", "AB8051")) and not relogged:
                try: self.jwt = login(self.env); relogged = True; continue
                except SystemExit: return None
            if code == "AB1004" or "something went wrong" in low:                 # Angel One has nothing for this contract: two tries, then move on
                if attempt >= 1: return None
                time.sleep(3 * WAIT); continue
            if any(w in low for w in ("too many", "rate", "exceed", "limit", "access denied", "try again", "timeout", "timed out")) or code.startswith("HTTP") or code == "NET" or not msg:
                self.pace = min(8.0, max(1.0, self.pace * 2)); self.waits += 1; time.sleep(min(60, 5 * 2 ** attempt) * WAIT); continue
            print("    refused:", msg[:100]); return None
        return None


def load_month(out: Path, m: str) -> dict:
    f = out / "oi5" / f"{m}.csv.gz"; d = {}
    if f.exists():
        with gzip.open(f, "rt", newline="") as g:
            next(g, None)
            for line in g:
                p = line.rstrip("\n").split(",")
                if len(p) == 4: d[p[0] + "," + p[1]] = p[2] + "," + p[3]          # one reading per name and time, whichever contract it came from
    return d


def save_month(out: Path, m: str, d: dict) -> None:
    (out / "oi5").mkdir(parents=True, exist_ok=True)
    with open(out / "oi5" / f"{m}.csv.gz", "wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", mtime=0) as g:
            g.write(b"sym,t,exp,oi\n")
            for k in sorted(d): g.write((k + "," + d[k] + "\n").encode())


def main() -> int:
    ap = argparse.ArgumentParser(); ap.add_argument("--out", required=True); ap.add_argument("--days", type=int, default=100); ap.add_argument("--root", default=".")
    ap.add_argument("--minutes", type=float, default=45); ap.add_argument("--only", default=""); a = ap.parse_args()
    env = {k: os.environ.get(k, "").strip() for k in ("ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET")}
    missing = [k for k, v in env.items() if not v]
    if missing: raise SystemExit("Missing in GitHub Actions secrets: " + ", ".join(missing))
    out = Path(a.out); now = dt.datetime.now(IST).replace(tzinfo=None, second=0, microsecond=0); P = lambda x: dt.datetime.strptime(x, FMT)
    names = set(x for x in (a.only.upper().split(",") if a.only else fno_symbols(Path(a.root)) + list(INDEX)) if x)
    C = futures(names, now.strftime("%Y-%m-%d")); have = {c[0] for c in C}
    idx = out / "oi5" / "index.json"; prev = {}
    try: prev = json.loads(idx.read_text())
    except Exception: pass
    req = {}                                                                 # SYMBOL: the last time already stored
    for k0, v0 in (prev.get("req") or {}).items():
        k0 = k0.split("|")[0]; req[k0] = max(v0, req.get(k0, ""))
    print(f"{len(C)} futures contracts of {len(have)} names · five-minute open interest · {len(req)} names already have some stored" + (f" · no futures found for: {', '.join(sorted(names - have)[:20])}" if names - have else ""))
    if not C: raise SystemExit("Angel One's contract list has no futures for these names.")
    ses = Session(env, a.minutes); print("Logged in.")
    M, touched, added, failed, asked, empty, stopped = {}, set(), 0, [], 0, 0, False
    for n, (sym, e, tk) in enumerate(C):
        k = sym; start = max(P(req[k]) - dt.timedelta(days=1), now - dt.timedelta(days=a.days)) if k in req else now - dt.timedelta(days=a.days); last = req.get(k); ok = True
        while start < now:
            if ses.out_of_time(): stopped = True; break
            end = min(start + dt.timedelta(days=WINDOW), now); rows = ses.oi(tk, start, end); asked += 1
            if rows is None: ok = False; break
            if not rows: empty += 1
            for t, v in rows:
                m = t[:7]
                if m not in M: M[m] = load_month(out, m)
                kk = f"{sym},{t}"
                if kk not in M[m] or M[m][kk].rsplit(",", 1)[1] != str(v): M[m][kk] = f"{e},{v}"; touched.add(m); added += 1
                last = t if last is None or t > last else last
            start = end
        if stopped: break
        if not ok: failed.append(k)
        elif last: req[k] = last
        if (n + 1) % 100 == 0:
            for m in sorted(touched): save_month(out, m, M[m])
            touched.clear(); (out / "oi5").mkdir(parents=True, exist_ok=True); idx.write_text(json.dumps({**prev, "req": req}))
            print(f"  {n + 1} of {len(C)} contracts · {added:,} readings new · {len(failed)} failed · {ses.waits} pauses · {(time.time() - ses.t0) / 60:.0f} min", flush=True)
    for m in sorted(touched): save_month(out, m, M[m])
    rows, syms, first, lastt = {}, set(), None, None
    for f in sorted(glob.glob(str(out / "oi5" / "*.csv.gz"))):
        c = 0
        with gzip.open(f, "rt", newline="") as g:
            next(g, None)
            for line in g:
                p = line.split(",")
                if len(p) == 4: c += 1; syms.add(p[0]); first = p[1] if first is None or p[1] < first else first; lastt = p[1] if lastt is None or p[1] > lastt else lastt
        rows[Path(f).name[:7]] = c
    info = {"built": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "interval": INTERVAL, "symbols": len(syms), "first": first, "last": lastt, "rows": rows, "added": added,
            "failed": failed[:50], "empty_windows": empty, "calls": asked, "complete": not failed and not stopped, "req": req}
    (out / "oi5").mkdir(parents=True, exist_ok=True); idx.write_text(json.dumps(info)); total = sum(rows.values())
    print(f"Done: {total:,} open interest readings stored, {first} to {lastt}, {len(syms)} names · {asked} calls, {empty} empty windows, {len(failed)} contracts failed" + (" · stopped at the time limit, the next run continues" if stopped else ""))
    if not total: print("Angel One returned no open interest at all. Nothing was stored; the candles are not affected.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
