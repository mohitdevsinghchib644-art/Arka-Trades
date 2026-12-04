"""Arka Trades · order-flow recorder (stage 58)

Records the desk's own shares (holdings, then the watchlists; at most 50) from Angel One's live stream all day, and keeps
the recordings in a PRIVATE Supabase storage folder (bucket "tape"). Nothing is written to GitHub, and this script never
prints a share's name, price or token, because the logs of a public repository can be read by anyone. It prints counts.

What it keeps, per share and day:
  rows  a snapshot of the best five bids and offers, last price, volume and total pending quantities, at most every 2 seconds
        while something changes. File: tape/<SYMBOL>/<YYYY-MM-DD>.<part>.json.gz          (kept KEEP_ROWS days)
  fp    a footprint: for every minute, the volume traded at each price, split into buying and selling. Every update of the
        stream is used (Angel One sends about one a second): the volume added since the last update is put at the last price,
        and its side comes from where that price sat against the previous best bid and offer.
        File: tape/<SYMBOL>/<YYYY-MM-DD>.<part>.fp.json.gz                                  (kept KEEP_FP days)
It is not every single trade (Angel One does not sell that to retail accounts), but it is the real traded volume at the real
price, not an estimate spread over a candle.

The day runs as two back-to-back GitHub jobs, because a free job stops after six hours:
  part a  from 09:10 to 12:20 IST        part b  from 12:20 (or whenever part a stopped) to 15:35 IST

Only data addresses are called: the Angel One login, one quote call to cross-check the stream, and the live stream.
It cannot place, change or cancel an order. Paper and data only.

Needs, as GitHub repository secrets (the same names as in Cloudflare):
  ANGEL_API_KEY  ANGEL_CLIENT_CODE  ANGEL_PIN  ANGEL_TOTP_SECRET  SUPABASE_URL  SUPABASE_SECRET (Supabase's secret key, sb_secret_...)
SUPABASE_SECRET is its own secret, so the SUPABASE_KEY the other jobs use is never changed.
"""
from __future__ import annotations
import argparse, base64, datetime as dt, gzip, hashlib, hmac, json, os, random, socket, ssl, struct, sys, time, urllib.error, urllib.parse, urllib.request

BASE = os.environ.get("ARKA_ANGEL_BASE", "https://apiconnect.angelone.in")
WSS = os.environ.get("ARKA_ANGEL_WSS", "wss://smartapisocket.angelone.in/smart-stream")
TOKENS_URL = os.environ.get("ARKA_TOKENS_URL", "")
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
ALLOWED = ("/rest/auth/angelbroking/user/v1/loginByPassword", "/rest/secure/angelbroking/market/v1/quote/")
BUCKET, MAX_SHARES = "tape", 50
KEEP_ROWS, KEEP_FP = int(os.environ.get("ARKA_TAPE_KEEP_ROWS", "21")), int(os.environ.get("ARKA_TAPE_KEEP_FP", "180"))      # calendar days
ROW_GAP, FLUSH_EVERY, PING_EVERY = 2, int(os.environ.get("ARKA_TAPE_FLUSH", "240")), 10                                     # seconds
PARTS = {"a": ((9, 10), (12, 20)), "b": ((12, 18), (15, 35))}
OPEN, CLOSE = (9, 15), (15, 30)
SNAP_LEN = 379                                                                                                              # a SnapQuote packet (mode 3)


def say(*a) -> None:
    print(dt.datetime.now(IST).strftime("%H:%M:%S"), *a, flush=True)


def at(day: dt.date, hm: tuple[int, int]) -> dt.datetime:
    return dt.datetime(day.year, day.month, day.day, hm[0], hm[1], tzinfo=IST)


# ── Angel One: login and one quote call (the same rules as intraday_data.py) ──
def totp(secret: str, now: float | None = None) -> str:
    s = "".join(secret.split()).upper(); key = base64.b32decode(s + "=" * (-len(s) % 8))
    mac = hmac.new(key, struct.pack(">Q", int((time.time() if now is None else now) // 30)), hashlib.sha1).digest(); o = mac[-1] & 15
    return f"{(struct.unpack('>I', mac[o:o + 4])[0] & 0x7FFFFFFF) % 1000000:06d}"


def angel(path: str, body: dict, key: str, jwt: str = "") -> dict:
    if path not in ALLOWED:                                                                        # a hard stop: only log in and read prices
        raise RuntimeError("This script does not call that address")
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
        try:
            return json.loads(e.read().decode(errors="replace")[:300])
        except Exception:
            return {"status": False, "message": f"HTTP {e.code}"}


def login(env: dict) -> tuple[str, str]:
    d = angel(ALLOWED[0], {"clientcode": env["ANGEL_CLIENT_CODE"], "password": env["ANGEL_PIN"], "totp": totp(env["ANGEL_TOTP_SECRET"])}, env["ANGEL_API_KEY"])
    data = (d.get("data") or {}) if d.get("status") else {}
    jwt, feed = str(data.get("jwtToken") or ""), str(data.get("feedToken") or "")
    if jwt.lower().startswith("bearer "):
        jwt = jwt[7:]
    if not jwt or not feed:
        raise SystemExit("Angel One login refused: " + str(d.get("message") or d.get("errorcode") or "no reason given")[:120])
    return jwt, feed


# ── Supabase: the share list (tables) and the private storage folder ──
class Store:
    def __init__(self, url: str, key: str):
        self.url, self.key = url.rstrip("/"), key

    def _req(self, method: str, path: str, body: bytes | None = None, head: dict | None = None, timeout: int = 60):
        h = {"apikey": self.key, "authorization": "Bearer " + self.key, **(head or {})}
        req = urllib.request.Request(self.url + path, data=body, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()
        except Exception as e:                                                                  # a network hiccup: the caller decides
            return 0, str(e)[:200].encode()

    def rows(self, table_query: str) -> list:
        st, b = self._req("GET", "/rest/v1/" + table_query, head={"accept": "application/json"})
        if st == 200:
            try:
                return json.loads(b.decode() or "[]")
            except Exception:
                return []
        return []                                                                               # a missing table counts as empty

    def bucket(self) -> str:
        st, _ = self._req("GET", f"/storage/v1/bucket/{BUCKET}")
        if st == 200:
            return "ok"
        if st in (400, 404):
            st2, b2 = self._req("POST", "/storage/v1/bucket", json.dumps({"id": BUCKET, "name": BUCKET, "public": False}).encode(), {"content-type": "application/json"})
            if st2 in (200, 201):
                return "created"
            if st2 == 409 or b"already exists" in b2:
                return "ok"
            return f"could not create it (HTTP {st2})"
        return f"cannot be reached (HTTP {st})"

    def put(self, path: str, data: bytes) -> bool:
        st, _ = self._req("POST", f"/storage/v1/object/{BUCKET}/{urllib.parse.quote(path)}", data, {"content-type": "application/gzip", "x-upsert": "true", "cache-control": "no-cache"}, timeout=90)
        return st in (200, 201)

    def get(self, path: str) -> bytes | None:
        st, b = self._req("GET", f"/storage/v1/object/authenticated/{BUCKET}/{urllib.parse.quote(path)}")
        return b if st == 200 else None

    def names(self, prefix: str) -> list[str]:
        out, off = [], 0
        while True:
            st, b = self._req("POST", f"/storage/v1/object/list/{BUCKET}", json.dumps({"prefix": prefix, "limit": 1000, "offset": off, "sortBy": {"column": "name", "order": "asc"}}).encode(), {"content-type": "application/json"})
            if st != 200:
                return out
            items = json.loads(b.decode() or "[]")
            out += [x.get("name", "") for x in items if x.get("name")]
            if len(items) < 1000:
                return out
            off += 1000

    def drop(self, paths: list[str]) -> int:
        n = 0
        for i in range(0, len(paths), 100):
            st, _ = self._req("DELETE", f"/storage/v1/object/{BUCKET}", json.dumps({"prefixes": paths[i:i + 100]}).encode(), {"content-type": "application/json"})
            n += len(paths[i:i + 100]) if st == 200 else 0
        return n


def clean(sym: str) -> str:
    s = "".join(ch for ch in str(sym or "").upper().strip() if ch.isalnum() or ch in "&-_")
    return s[:-3] if s.endswith(".NS") else s


def desk_shares(store: Store) -> list[str]:
    """Holdings first (what is still held after sells), then the desk list, then the watchlist. The same list the site's flow alerts use."""
    qty: dict[str, float] = {}
    for r in store.rows("portfolio?select=symbol,quantity"):
        s = clean(r.get("symbol"))
        if s:
            qty[s] = qty.get(s, 0) + float(r.get("quantity") or 0)
    for r in store.rows("portfolio_sells?select=symbol,quantity"):
        s = clean(r.get("symbol"))
        if s in qty:
            qty[s] -= float(r.get("quantity") or 0)
    out: list[str] = []
    for s in [k for k, v in qty.items() if v > 1e-9] + [clean(r.get("symbol")) for r in store.rows("admin_watchlist?select=symbol&order=id")] + [clean(r.get("symbol")) for r in store.rows("watchlist?select=symbol")]:
        if s and s not in out:
            out.append(s)
    return out[:MAX_SHARES]


def token_map() -> dict:
    url = TOKENS_URL or f"https://raw.githubusercontent.com/{os.environ.get('GITHUB_REPOSITORY', 'mohitdevsinghchib644-art/Arka-Trades')}/market-data/angel_tokens.json"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"user-agent": "arka-tape"}), timeout=60) as r:
        return json.loads(r.read().decode()).get("s") or {}


# ── a small WebSocket client (RFC 6455), standard library only ──
class WS:
    def __init__(self, url: str, headers: dict, timeout: float = 15):
        u = urllib.parse.urlsplit(url); self.host = u.hostname or ""; port = u.port or (443 if u.scheme == "wss" else 80)
        raw = socket.create_connection((self.host, port), timeout=timeout)
        self.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=self.host) if u.scheme == "wss" else raw
        key = base64.b64encode(os.urandom(16)).decode()
        lines = [f"GET {u.path or '/'}{'?' + u.query if u.query else ''} HTTP/1.1", f"Host: {self.host}", "Upgrade: websocket", "Connection: Upgrade", f"Sec-WebSocket-Key: {key}", "Sec-WebSocket-Version: 13"]
        lines += [f"{k}: {v}" for k, v in headers.items()]
        self.sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("the stream closed during the handshake")
            buf += chunk
        head, self.buf = buf.split(b"\r\n\r\n", 1)
        first = head.split(b"\r\n", 1)[0].decode(errors="replace")
        if " 101" not in first:
            raise ConnectionError("the stream refused the connection: " + first[:60])
        want = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode().lower()
        if want not in head.decode(errors="replace").lower():
            raise ConnectionError("the stream's handshake reply did not match")
        self.sock.settimeout(1.0); self.frag: list = []; self.frag_op = 0; self.closed = False

    def send(self, data: bytes | str, op: int | None = None) -> None:
        if isinstance(data, str):
            data, op = data.encode(), 1 if op is None else op
        op = 2 if op is None else op; n = len(data); mask = os.urandom(4)
        head = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n))
        self.sock.sendall(head + mask + bytes(b ^ mask[i & 3] for i, b in enumerate(data)))

    def poll(self) -> list[tuple[int, bytes]]:
        """Whatever whole messages have arrived (waits up to a second for the first bytes). [(opcode, payload)]"""
        try:
            chunk = self.sock.recv(65536)
            if not chunk:
                self.closed = True
            self.buf += chunk
        except socket.timeout:
            pass
        except (ssl.SSLWantReadError, BlockingIOError):
            pass
        out = []
        while len(self.buf) >= 2:
            b0, b1 = self.buf[0], self.buf[1]; n, p = b1 & 0x7F, 2
            if n == 126:
                if len(self.buf) < 4:
                    break
                n, p = struct.unpack(">H", self.buf[2:4])[0], 4
            elif n == 127:
                if len(self.buf) < 10:
                    break
                n, p = struct.unpack(">Q", self.buf[2:10])[0], 10
            mk = b""
            if b1 & 0x80:
                mk, p = self.buf[p:p + 4], p + 4
            if len(self.buf) < p + n:
                break
            data = self.buf[p:p + n]; self.buf = self.buf[p + n:]
            if mk:
                data = bytes(b ^ mk[i & 3] for i, b in enumerate(data))
            op, fin = b0 & 0x0F, b0 & 0x80
            if op == 9:
                self.send(data, 10); continue
            if op == 10:
                continue
            if op == 8:
                self.closed = True; continue
            if op == 0:
                self.frag.append(data)
                if fin:
                    out.append((self.frag_op, b"".join(self.frag))); self.frag = []
                continue
            if not fin:
                self.frag_op, self.frag = op, [data]; continue
            out.append((op, data))
        return out

    def close(self) -> None:
        try:
            self.send(b"", 8); self.sock.close()
        except Exception:
            pass


# ── the SnapQuote packet (Angel One WebSocket 2.0, mode 3): little-endian, prices in paise ──
def parse(p: bytes) -> dict | None:
    if len(p) < SNAP_LEN or p[0] != 3:
        return None
    q = lambda a: struct.unpack_from("<q", p, a)[0]
    d = lambda a: struct.unpack_from("<d", p, a)[0]
    tok = p[2:27].split(b"\x00", 1)[0].decode(errors="replace")
    bids, asks = [], []
    for k in range(10):
        a = 147 + 20 * k; flag, qn, pr = struct.unpack_from("<H", p, a)[0], q(a + 2), q(a + 10)
        if pr > 0:
            (bids if flag == 1 else asks).append((pr, qn))
    bids.sort(key=lambda x: -x[0]); asks.sort(key=lambda x: x[0])
    return {"tok": tok, "ts": q(35), "ltp": q(43), "ltq": q(51), "atp": q(59), "vol": q(67), "tbq": d(75), "tsq": d(83), "bids": bids[:5], "asks": asks[:5]}


class Book:
    """Everything kept for one share during one part of the day."""
    def __init__(self):
        self.rows: list = []; self.fp: dict = {}; self.prev = None; self.last_row = 0; self.ticks = 0; self.vol0 = None; self.vol = 0; self.fp_vol = 0; self.gap = False

    def add(self, k: dict) -> None:
        self.ticks += 1; t = k["ts"] // 1000 if k["ts"] > 1e11 else int(time.time())
        pv = self.prev
        if self.gap:                                                                            # after a reconnect: what traded in the gap has no known price or side, so it is left out
            self.gap = False; k["side"] = pv.get("side", 0) if pv else 0
        elif pv is not None and k["vol"] > pv["vol"] > 0:
            dv, px = k["vol"] - pv["vol"], k["ltp"]
            bid, ask = (pv["bids"][0][0] if pv["bids"] else None), (pv["asks"][0][0] if pv["asks"] else None)
            if ask is not None and px >= ask: side = 1
            elif bid is not None and px <= bid: side = -1
            elif bid is not None and ask is not None and px * 2 > bid + ask: side = 1
            elif bid is not None and ask is not None and px * 2 < bid + ask: side = -1
            elif px > pv["ltp"]: side = 1
            elif px < pv["ltp"]: side = -1
            else: side = pv.get("side", 0)
            k["side"] = side
            if side:
                m = dt.datetime.fromtimestamp(t, IST).strftime("%H:%M"); cell = self.fp.setdefault(m, {}).setdefault(px, [0, 0])
                cell[0 if side > 0 else 1] += dv; self.fp_vol += dv
        elif pv is not None:
            k["side"] = pv.get("side", 0)
        if self.vol0 is None and k["vol"] > 0:
            self.vol0 = k["vol"]
        self.vol = max(self.vol, k["vol"])
        changed = pv is None or k["vol"] != pv["vol"] or k["ltp"] != pv["ltp"] or k["bids"][:1] != pv["bids"][:1] or k["asks"][:1] != pv["asks"][:1]
        if changed and t - self.last_row >= ROW_GAP:
            flat = lambda L: [v for x in (L + [(0, 0)] * 5)[:5] for v in x]
            self.rows.append([t, k["ltp"], k["vol"], int(k["tbq"]), int(k["tsq"]), *flat(k["bids"]), *flat(k["asks"])]); self.last_row = t
        self.prev = k

    def files(self, sym: str, day: str, part: str) -> tuple[bytes, bytes]:
        cols = ["t", "ltp", "vol", "tbq", "tsq"] + [f"{s}{i}{c}" for s in ("b", "a") for i in range(1, 6) for c in ("p", "q")]
        rows = {"v": 1, "sym": sym, "day": day, "part": part, "unit": "paise", "cols": cols, "rows": self.rows, "ticks": self.ticks}
        fp = {"v": 1, "sym": sym, "day": day, "part": part, "unit": "paise", "fp": {m: sorted([[p, c[0], c[1]] for p, c in cells.items()]) for m, cells in sorted(self.fp.items())},
              "vol_seen": (self.vol - self.vol0) if self.vol0 is not None else 0, "vol_footprint": self.fp_vol}
        z = lambda o: gzip.compress(json.dumps(o, separators=(",", ":")).encode(), 6)
        return z(rows), z(fp)


def main() -> int:
    ap = argparse.ArgumentParser(); ap.add_argument("--part", choices=["a", "b"], required=True)
    ap.add_argument("--max-seconds", type=float, default=0, help="tests only: stop after this long")
    ap.add_argument("--any-time", action="store_true", help="tests only: ignore market hours")
    a = ap.parse_args(); env = os.environ
    miss = [k for k in ("ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET", "SUPABASE_URL", "SUPABASE_SECRET") if not env.get(k)]
    if miss:
        say("Missing repository secrets:", ", ".join(miss)); return 1
    now = dt.datetime.now(IST); today = now.date(); day = today.isoformat(); start, end = (at(today, x) for x in PARTS[a.part])
    if not a.any_time:
        if today.weekday() >= 5:
            say("Weekend: nothing to record."); return 0
        if now >= end:
            say(f"Part {a.part}: it is past {end:%H:%M}, nothing to do."); return 0
        if now < start:
            say(f"Waiting until {start:%H:%M}."); time.sleep(max(0, (start - now).total_seconds()))
    stop = end if not a.any_time else dt.datetime.now(IST) + dt.timedelta(seconds=a.max_seconds or 60)
    if a.max_seconds:
        stop = min(stop, dt.datetime.now(IST) + dt.timedelta(seconds=a.max_seconds))

    store = Store(env["SUPABASE_URL"], env["SUPABASE_SECRET"]); b = store.bucket()
    if b not in ("ok", "created"):
        say("The private storage folder", b + ". SUPABASE_SECRET must be Supabase's secret key (Project settings > API Keys > Secret keys)."); return 1
    say("Private storage folder:", b)
    syms = desk_shares(store)
    if not syms:
        say("No holdings or watchlist shares: nothing to record."); return 0
    tmap = token_map(); tok = {str(tmap[s]): s for s in syms if s in tmap}
    say(f"Recording {len(tok)} shares" + (f" ({len(syms) - len(tok)} not in the ticker list)" if len(tok) < len(syms) else "") + f", part {a.part}, until {stop:%H:%M}.")
    if not tok:
        return 0
    if a.part == "a" and not a.any_time:                                                       # once a day: old recordings out
        cut_rows, cut_fp, old = (today - dt.timedelta(days=KEEP_ROWS)).isoformat(), (today - dt.timedelta(days=KEEP_FP)).isoformat(), []
        for s in store.names(""):
            for n in store.names(s + "/"):
                d0 = n[:10]
                if (n.endswith(".fp.json.gz") and d0 < cut_fp) or (not n.endswith(".fp.json.gz") and d0 < cut_rows):
                    old.append(f"{s}/{n}")
        if old:
            say(f"Removed {store.drop(old)} old recording files.")

    jwt, feed = login(env)
    q = angel(ALLOWED[1], {"mode": "LTP", "exchangeTokens": {"NSE": list(tok)}}, env["ANGEL_API_KEY"], jwt)
    ref = {str(x.get("symbolToken")): float(x.get("ltp") or 0) for x in ((q.get("data") or {}).get("fetched") or [])} if q.get("status") else {}
    books = {t: Book() for t in tok}; checked = set(); agree = 0
    head = {"Authorization": "Bearer " + jwt, "x-api-key": env["ANGEL_API_KEY"], "x-client-code": env["ANGEL_CLIENT_CODE"], "x-feed-token": feed}
    sub = json.dumps({"correlationID": "arkatape" + a.part + "0", "action": 1, "params": {"mode": 3, "tokenList": [{"exchangeType": 1, "tokens": list(tok)}]}})
    last_flush = last_ping = time.time(); first_tick = None; fails = 0; ws = None; packets = bad = 0; t_open = at(today, OPEN)

    def flush(final: bool = False) -> None:
        ok = n = 0
        for t, bk in books.items():
            if not bk.ticks:
                continue
            n += 1; r, f = bk.files(tok[t], day, a.part)
            ok += store.put(f"{tok[t]}/{day}.{a.part}.json.gz", r) and store.put(f"{tok[t]}/{day}.{a.part}.fp.json.gz", f)
        if final or n:
            say(f"Saved {ok} of {n} shares" + (" (final)" if final else "") + ".")

    try:
        while dt.datetime.now(IST) < stop:
            if ws is None or ws.closed:
                if ws is not None:
                    say("The stream closed; reconnecting.")
                try:
                    if fails and fails % 3 == 0:
                        jwt, feed = login(env); head.update({"Authorization": "Bearer " + jwt, "x-feed-token": feed})
                    ws = WS(WSS, head); ws.send(sub); fails = 0; say("Connected to the live stream.")
                    for bk in books.values():
                        bk.gap = bk.prev is not None
                except Exception as e:
                    fails += 1; ws = None; wait = min(60, 2 ** fails); say(f"Could not connect ({type(e).__name__}); trying again in {wait} s."); time.sleep(wait)
                    if fails > 12:
                        say("Giving up for this part."); break
                    continue
            for op, data in ws.poll():
                if op == 1:
                    txt = data.decode(errors="replace")
                    if txt.strip().lower() != "pong":
                        say("Message from the stream:", txt[:160].replace(env["ANGEL_CLIENT_CODE"], "…"))
                    continue
                k = parse(data); packets += 1
                if not k:
                    bad += 1; continue
                if k["tok"] not in books:
                    continue
                if first_tick is None:
                    first_tick = time.time()
                if k["tok"] not in checked and ref.get(k["tok"], 0) > 0:          # does our reading of the packet agree with the quote call?
                    checked.add(k["tok"]); agree += abs(k["ltp"] / 100 / ref[k["tok"]] - 1) < 0.02
                    if len(checked) == len(ref):
                        say(f"Check: stream and quote prices agree for {agree} of {len(checked)} shares." + ("" if agree == len(checked) else " THE PACKET LAYOUT MAY HAVE CHANGED: tell the desk."))
                books[k["tok"]].add(k)
            nw = time.time()
            if nw - last_ping >= PING_EVERY and ws is not None and not ws.closed:
                try:
                    ws.send("ping")
                except Exception:
                    ws.closed = True
                last_ping = nw
            if nw - last_flush >= FLUSH_EVERY:
                flush(); last_flush = nw
            if first_tick is None and not a.any_time and dt.datetime.now(IST) > max(t_open, now) + dt.timedelta(minutes=25):
                say("No trading seen in 25 minutes of market time: a holiday, or the stream sends nothing. Stopping."); break
    finally:
        if ws is not None:
            ws.close()
        flush(final=True)
        say(f"Packets {packets} (unreadable {bad}), shares with data {sum(1 for x in books.values() if x.ticks)} of {len(books)}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
