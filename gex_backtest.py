"""
gex_backtest.py — Arka Trades · test of the gamma exposure (GEX) claim on NIFTY. The rules are in GEX_RULES.md,
written before the first run; this file only carries them out.

Runs on GitHub (.github/workflows/gex-backtest.yml). For every trading day it downloads NSE's end-of-day F&O file with the
same reader as fno_data.py, measures NIFTY's and BANKNIFTY's gamma exposure and implied volatility at the close, and stores
one row per index per day in bt/gex/days.csv. When it stops (finished, or out of time) it writes bt/gex/results.json and
bt/gex/results.md from whatever is stored. Safe to run again: it continues where it stopped.

  python gex_backtest.py --from 2019-03-01 --minutes 320     download and measure the missing days, then write the results
  python gex_backtest.py --analyse                           only write the results again from days.csv

No secrets are used. Needs requests, pandas, numpy (and fno_data.py next to it).
"""
from __future__ import annotations

import io
import json
import math
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

import fno_data as FD

OUT = Path("bt") / "gex"
PART = FD.ROOT / "participants.csv"
SYMS = ("NIFTY", "BANKNIFTY")
BAND = 0.15                                     # strikes within ±15% of the futures price
DESIGN = ("2019-03-01", "2022-12-31")
UNSEEN_FROM = "2023-01-01"
SEED, DRAWS, LAGS = 54, 2000, 5
D_COLS = ["date", "sym", "fut", "near_exp", "o", "h", "l", "c", "iv", "iv_dte", "gex_us", "gex_in", "flip_us", "flip_in",
          "n_exp", "n_strikes", "exp_today", "w_c", "w_p"]
SQ252 = math.sqrt(252.0)


# ═════════════════════════ one day's file -> one row per index ═════════════════════════
def fut_ohlc(raw: bytes, day: date) -> dict:
    """Open, high, low, close of the index futures contract nearest to expiry -> {sym: (exp, o, h, l, c)}."""
    head = raw[:400].decode("utf-8", "replace")
    d = pd.read_csv(io.BytesIO(raw), dtype=str)
    d.columns = [c.strip() for c in d.columns]
    if "FinInstrmTp" in head:
        typ, sym = d["FinInstrmTp"].str.strip(), d["TckrSymb"].str.strip()
        exp = pd.to_datetime(d["XpryDt"].str.strip(), errors="coerce").dt.date
        cols, want = ("OpnPric", "HghPric", "LwPric", "ClsPric", "SttlmPric"), "IDF"
    else:
        typ, sym = d["INSTRUMENT"].str.strip(), d["SYMBOL"].str.strip()
        exp = pd.to_datetime(d["EXPIRY_DT"].str.strip(), format="%d-%b-%Y", errors="coerce").dt.date
        cols, want = ("OPEN", "HIGH", "LOW", "CLOSE", "SETTLE_PR"), "FUTIDX"
    o, h, l, c, st = (pd.to_numeric(d[k], errors="coerce") for k in cols)
    f = pd.DataFrame({"typ": typ, "sym": sym, "exp": exp, "o": o, "h": h, "l": l, "c": c, "st": st})
    f = f[(f["typ"] == want) & f["exp"].notna()]
    f = f[f["exp"] >= day]
    out = {}
    for s in SYMS:
        g = f[f["sym"] == s].sort_values("exp")
        if g.empty:
            continue
        r = g.iloc[0]
        c_ = r["c"] if r["c"] > 0 else r["st"]
        if r["h"] > 0 and r["l"] > 0 and r["h"] >= r["l"] and c_ > 0:
            out[s] = (r["exp"], float(r["o"]) if r["o"] > 0 else float(c_), float(r["h"]), float(r["l"]), float(c_))
    return out


def _phi(x):
    return np.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def gamma(F, K, T, s, r=FD.RATE):
    """Black-76 gamma per unit of the underlying (arrays)."""
    v = s * np.sqrt(T)
    d1 = (np.log(F / K) + 0.5 * s * s * T) / v
    return np.exp(-r * T) * _phi(d1) / (F * v)


def strike_vols(ch: pd.DataFrame, Fx: float, T: float) -> tuple:
    """Each strike's volatility from its out-of-the-money option; unsolved strikes take the straight line between solved ones."""
    k = ch["strike"].to_numpy(float)
    solved_k, solved_v = [], []
    for kk, cp, pp in zip(k, ch["ce_px"].to_numpy(float), ch["pe_px"].to_numpy(float)):
        v = FD.implied_vol(cp, Fx, kk, T, True) if kk >= Fx else FD.implied_vol(pp, Fx, kk, T, False)
        if v:
            solved_k.append(kk)
            solved_v.append(v)
    if len(solved_k) < 3:
        return None, len(solved_k)
    return np.interp(k, np.array(solved_k), np.array(solved_v)), len(solved_k)


def measure(df: pd.DataFrame, ohlc: dict, day: date, parts: dict) -> list:
    """-> rows for D_COLS, one per index in SYMS that has a futures price and a usable option chain."""
    rows = []
    df = df[df["exp"] >= day]
    w = parts.get(day.isoformat())
    for s in SYMS:
        sub = df[df["sym"] == s]
        futs = sub[sub["typ"] == "IDF"].sort_values("exp")
        if futs.empty or s not in ohlc:
            continue
        near = futs.iloc[0]
        fut = float(near["close"]) if near["close"] and near["close"] > 0 else float(near["settle"] or 0)
        if not fut > 0:
            continue
        nxt = futs.iloc[1] if len(futs) > 1 else None
        fut_next = None
        if nxt is not None:
            fut_next = float(nxt["close"]) if nxt["close"] and nxt["close"] > 0 else (float(nxt["settle"]) if nxt["settle"] and nxt["settle"] > 0 else None)
        chains = FD._chains(sub[sub["typ"] == "IDO"])
        # implied volatility exactly as fno_data.reduce_day computes its `iv` column
        m_exp = near["exp"]
        iv_exp, iv_F = m_exp, fut
        if (m_exp - day).days < 5 and nxt is not None and fut_next:
            iv_exp, iv_F = nxt["exp"], fut_next
        ivb = FD._iv_block(chains.get((s, iv_exp), FD._EMPTY_CH), iv_F, (iv_exp - day).days, 0.03)
        # gamma exposure from every expiry after today
        fwd = {r["exp"]: (float(r["close"]) if r["close"] and r["close"] > 0 else float(r["settle"] or 0)) for _, r in futs.iterrows()}
        K, S, T, Fx, CE, PE = [], [], [], [], [], []
        n_exp = 0
        exp_today = int(any(e == day for (sy, e) in chains if sy == s))
        for (sy, e), ch in chains.items():
            if sy != s or e <= day:
                continue
            f_e = fwd.get(e) or fut
            t_e = (e - day).days / 365.0
            ch = ch[(ch["strike"] >= fut * (1 - BAND)) & (ch["strike"] <= fut * (1 + BAND))]
            if ch.empty:
                continue
            vols, _ = strike_vols(ch, f_e, t_e)
            if vols is None:
                continue
            keep = (ch["ce_oi"].to_numpy(float) + ch["pe_oi"].to_numpy(float)) > 0
            if not keep.any():
                continue
            n_exp += 1
            K.append(ch["strike"].to_numpy(float)[keep])
            S.append(vols[keep])
            T.append(np.full(keep.sum(), t_e))
            Fx.append(np.full(keep.sum(), f_e))
            CE.append(ch["ce_oi"].to_numpy(float)[keep])
            PE.append(ch["pe_oi"].to_numpy(float)[keep])
        if not n_exp:
            continue
        K, S, T, Fx, CE, PE = (np.concatenate(a) for a in (K, S, T, Fx, CE, PE))
        wc, wp = (w if w else (None, None))

        def gex_at(price: float, conv: str) -> float:
            g = gamma(Fx * price / fut, K, T, S)
            if conv == "us":
                pos = CE - PE
            else:
                if wc is None:
                    return float("nan")
                pos = wc * CE + wp * PE
            return float(np.sum(g * pos) * price * price * 0.01)

        def flip(conv: str):
            grid = fut * (1 + np.arange(-0.08, 0.0801, 0.0025))
            vals = np.array([gex_at(p, conv) for p in grid])
            if not np.isfinite(vals).all():
                return None
            best = None
            for i in range(len(grid) - 1):
                a, b = vals[i], vals[i + 1]
                if a == 0 or (a < 0) != (b < 0):
                    x = grid[i] + (grid[i + 1] - grid[i]) * (0 if a == b else a / (a - b))
                    if best is None or abs(x - fut) < abs(best - fut):
                        best = float(x)
            return best

        e, o, h, l, c = ohlc[s]
        g_us, g_in = gex_at(fut, "us"), gex_at(fut, "in")
        rows.append([day.isoformat(), s, fut, e.isoformat(), o, h, l, c, FD._r(ivb["iv"], 5), (iv_exp - day).days,
                     g_us, g_in if np.isfinite(g_in) else None, flip("us"), flip("in"), n_exp, int(len(K)), exp_today,
                     wc, wp])
    return rows


# ═════════════════════════ participants: the sign of the non-client side ═════════════════════════
def load_parts(path: Path = PART) -> dict:
    """-> {date: (w_c, w_p)}: the net share of index calls and puts held by everyone who is not a Client."""
    if not path.exists():
        return {}
    p = pd.read_csv(path)
    out = {}
    for d, g in p.groupby("date"):
        cl = g[g["who"] == "Client"]
        tc, tp = float(g["oi_call_long"].sum()), float(g["oi_put_long"].sum())
        if cl.empty or tc <= 0 or tp <= 0:
            continue
        cl = cl.iloc[0]
        out[str(d)] = (round(-(float(cl["oi_call_long"]) - float(cl["oi_call_short"])) / tc, 6),
                       round(-(float(cl["oi_put_long"]) - float(cl["oi_put_short"])) / tp, 6))
    return out


# ═════════════════════════ storage ═════════════════════════
class Store:
    def __init__(self, root: Path = OUT):
        self.root = root
        f, k = root / "days.csv", root / "skipped.csv"
        self.d = pd.read_csv(f, dtype={"date": str, "sym": str}) if f.exists() else pd.DataFrame(columns=D_COLS)
        self.skipped = dict(pd.read_csv(k, dtype=str).values.tolist()) if k.exists() else {}
        self.new = []

    def days(self) -> set:
        return set(self.d["date"].astype(str)) | {r[0] for r in self.new}

    def add(self, rows: list):
        self.new.extend(rows)

    def save(self):
        self.root.mkdir(parents=True, exist_ok=True)
        if self.new:
            add = pd.DataFrame(self.new, columns=D_COLS)
            self.d = add if self.d.empty else pd.concat([self.d, add], ignore_index=True)
            self.new = []
        self.d = self.d.drop_duplicates(["date", "sym"], keep="last").sort_values(["date", "sym"]).reset_index(drop=True)
        self.d.to_csv(self.root / "days.csv", index=False, float_format="%.10g")
        pd.DataFrame(sorted(self.skipped.items()), columns=["date", "why"]).to_csv(self.root / "skipped.csv", index=False)


def weekdays(a: date, b: date) -> list:
    out, d = [], b
    while d >= a:
        if d.weekday() < 5:
            out.append(d)
        d -= timedelta(days=1)
    return out                                                  # newest first, like fno_data.py


def run(store: Store, net, start: date, end: date, minutes: float, parts: dict, say=print) -> dict:
    t0, have = time.time(), store.days()
    st = {"added": 0, "holidays": 0, "unreadable": 0, "refused": 0, "stopped": ""}
    for day in weekdays(start, end):
        iso = day.isoformat()
        if iso in have or iso in store.skipped:
            continue
        if minutes and time.time() - t0 > minutes * 60:
            st["stopped"] = "time budget reached"
            break
        if net.refused >= 8:
            st["stopped"] = "NSE stopped answering; run again later"
            break
        content, why = None, "missing"
        for u in FD.bhav_urls(day):
            content, why = net.get(u)
            if content is not None or why == "refused":
                break
        if content is None:
            if why == "refused":
                st["refused"] += 1                              # not remembered: the next run asks again
            if why == "missing":
                store.skipped[iso] = "no file"
                st["holidays"] += 1
            continue
        try:
            raw = FD._unzip(content) if content[:2] == b"PK" else content
            rows = measure(FD.parse_bhav(raw), fut_ohlc(raw, day), day, parts)
        except Exception as e:                                  # one bad file must not stop the run
            rows = []
            say(f"{iso}: file could not be read ({type(e).__name__})")
        if rows:
            store.add(rows)
            have.add(iso)
            st["added"] += 1
            if st["added"] % 25 == 0:
                store.save()
                say(f"{st['added']} days measured, now at {iso}")
        else:
            store.skipped[iso] = "unreadable"
            st["unreadable"] += 1
    store.save()
    return st


# ═════════════════════════ the tests in GEX_RULES.md ═════════════════════════
def pairs(D: pd.DataFrame, sym: str) -> pd.DataFrame:
    """One row per day t with the next day's ratio Q(t+1), today's Q(t), the 5-day average and the next day's expiry flag."""
    d = D[D["sym"] == sym].copy()
    for c in ("fut", "h", "l", "c", "iv", "gex_us", "gex_in", "exp_today"):
        d[c] = pd.to_numeric(d[c], errors="coerce")
    d = d.sort_values("date").reset_index(drop=True)
    t = pd.to_datetime(d["date"])
    gap = (t.shift(-1) - t).dt.days
    M = d["fut"] * d["iv"] / SQ252
    nh, nl, nexp = d["h"].shift(-1), d["l"].shift(-1), d["exp_today"].shift(-1)
    q = (nh - nl) / M
    tr = (np.maximum(nh, d["c"]) - np.minimum(nl, d["c"])) / M
    ok = (gap <= 5) & (M > 0) & (q > 0)
    q = q.where(ok)
    out = pd.DataFrame({"date": d["date"], "q": q, "tr": tr.where(ok), "gex_us": d["gex_us"], "gex_in": d["gex_in"], "exp_next": nexp})
    out["q_now"] = out["q"].shift(1)
    out["q5"] = out["q_now"].rolling(5, min_periods=5).mean()
    out["month"] = out["date"].str.slice(0, 7)
    return out


def period(P: pd.DataFrame, name: str) -> pd.DataFrame:
    return P[(P["date"] >= DESIGN[0]) & (P["date"] <= DESIGN[1])] if name == "design" else P[P["date"] >= UNSEEN_FROM]


def ratio_k(df: pd.DataFrame, conv: str, col: str = "q") -> float:
    g = df["gex_" + conv]
    neg, pos = df.loc[g < 0, col].dropna(), df.loc[g > 0, col].dropna()
    return float(neg.mean() / pos.mean()) if len(neg) and len(pos) and pos.mean() > 0 else float("nan")


def boot_k(df: pd.DataFrame, conv: str, seed: int = SEED, draws: int = DRAWS) -> tuple:
    """95% interval for K, resampling whole calendar months (each month's sums are added up, so a draw is cheap)."""
    df = df.dropna(subset=["q", "gex_" + conv])
    g = df["gex_" + conv]
    m = pd.DataFrame({"month": df["month"], "sn": df["q"].where(g < 0, 0.0), "nn": (g < 0).astype(float),
                      "sp": df["q"].where(g > 0, 0.0), "np": (g > 0).astype(float)}).groupby("month").sum()
    if len(m) < 6:
        return (float("nan"), float("nan"))
    A = m[["sn", "nn", "sp", "np"]].to_numpy(float)
    rng = np.random.default_rng(seed)
    pick = rng.integers(0, len(A), size=(draws, len(A)))
    T = A[pick].sum(axis=1)                                     # draws x 4
    ok = (T[:, 1] > 0) & (T[:, 3] > 0) & (T[:, 2] > 0)
    if ok.sum() < draws * 0.9:
        return (float("nan"), float("nan"))
    k = (T[ok, 0] / T[ok, 1]) / (T[ok, 2] / T[ok, 3])
    return (float(np.percentile(k, 2.5)), float(np.percentile(k, 97.5)))


def ols_nw(y: np.ndarray, X: np.ndarray, lags: int = LAGS) -> tuple:
    """Least squares with Newey-West standard errors -> (coefficients, t values)."""
    XtX = np.linalg.inv(X.T @ X)
    b = XtX @ X.T @ y
    e = y - X @ b
    Xe = X * e[:, None]
    S = Xe.T @ Xe
    for L in range(1, lags + 1):
        G = Xe[L:].T @ Xe[:-L]
        S += (1 - L / (lags + 1)) * (G + G.T)
    V = XtX @ S @ XtX
    return b, b / np.sqrt(np.diag(V))


def h2(df: pd.DataFrame, conv: str) -> dict:
    d = df.dropna(subset=["q", "q_now", "q5", "gex_" + conv, "exp_next"])
    d = d[(d["q"] > 0) & (d["q_now"] > 0) & (d["q5"] > 0) & (d["gex_" + conv] != 0)]
    if len(d) < 60:
        return {"n": int(len(d)), "coef": None, "t": None}
    cols = [np.ones(len(d)), (d["gex_" + conv] < 0).astype(float).to_numpy(), np.log(d["q_now"]).to_numpy(), np.log(d["q5"]).to_numpy(), d["exp_next"].astype(float).to_numpy()]
    if cols[1].std() == 0:                                      # every day on one side: nothing to estimate
        return {"n": int(len(d)), "coef": None, "t": None}
    X = np.column_stack([cols[0], cols[1]] + [c for c in cols[2:] if c.std() > 0])      # a control that never varies is left out
    b, t = ols_nw(np.log(d["q"].to_numpy(float)), X)
    return {"n": int(len(d)), "coef": round(float(b[1]), 4), "t": round(float(t[1]), 2), "pct": round(float(math.exp(b[1]) - 1) * 100, 1)}


def h3(df: pd.DataFrame, conv: str, med: float) -> dict:
    d = df.dropna(subset=["q", "gex_" + conv])
    d = d[d["gex_" + conv] != 0]
    if not len(d) or not np.isfinite(med):
        return {"n": 0, "hit": None, "base": None}
    wide = d["q"] > med
    hit = ((d["gex_" + conv] < 0) & wide) | ((d["gex_" + conv] > 0) & ~wide)
    return {"n": int(len(d)), "hit": round(float(hit.mean()) * 100, 1), "base": round(float(max(wide.mean(), 1 - wide.mean())) * 100, 1)}


def side(df: pd.DataFrame, conv: str, col: str = "q") -> dict:
    g = df["gex_" + conv]
    neg, pos = df.loc[g < 0, col].dropna(), df.loc[g > 0, col].dropna()
    r = lambda x: round(float(x), 3) if np.isfinite(x) else None
    return {"neg_days": int(len(neg)), "pos_days": int(len(pos)), "q_neg": r(neg.mean()) if len(neg) else None, "q_pos": r(pos.mean()) if len(pos) else None,
            "q_neg_median": r(neg.median()) if len(neg) else None, "q_pos_median": r(pos.median()) if len(pos) else None}


def iv_check(D: pd.DataFrame) -> dict:
    """IV(t) here against the `iv` column fno_data.py stored for the same day: the two must be the same number."""
    files = sorted((FD.ROOT / "u").glob("*.csv"))
    if not files:
        return {"compared": 0, "same": 0}
    U = pd.concat([pd.read_csv(f, usecols=["date", "sym", "iv"], dtype={"date": str}) for f in files], ignore_index=True)
    m = D.merge(U, on=["date", "sym"], suffixes=("", "_u")).dropna(subset=["iv", "iv_u"])
    return {"compared": int(len(m)), "same": int((np.abs(pd.to_numeric(m["iv"]) - pd.to_numeric(m["iv_u"])) <= 0.0005).sum())}


def verdict_h1(k_d, k_u, ci_d, ci_u) -> str:
    if not all(np.isfinite(x) for x in (k_d, k_u, ci_d[0], ci_u[0])):
        return "NOT ENOUGH DATA"
    if k_d >= 1.20 and k_u >= 1.20 and ci_d[0] > 1.0 and ci_u[0] > 1.0:
        return "CONFIRMED"
    if k_d >= 1.10 and k_u >= 1.10 and ci_d[0] > 1.0 and ci_u[0] > 1.0:
        return "REAL BUT SMALLER"
    return "NOT CONFIRMED"


def analyse(D: pd.DataFrame, complete: dict) -> dict:
    res = {"built": datetime.now(FD.IST).isoformat(timespec="seconds"), "rules": "GEX_RULES.md", "coverage": complete,
           "iv_check": iv_check(D), "symbols": {}}
    for sym in SYMS:
        P = pairs(D, sym)
        if P["q"].notna().sum() < 30:
            continue
        med = float(period(P, "design")["q"].median())
        S = {"design_median_q": round(med, 4) if np.isfinite(med) else None, "conventions": {}}
        both = P.dropna(subset=["gex_us", "gex_in"])
        S["sign_agreement_pct"] = round(float(((both["gex_us"] < 0) == (both["gex_in"] < 0)).mean()) * 100, 1) if len(both) else None
        for conv in ("us", "in"):
            C = {}
            for name in ("design", "unseen"):
                X = period(P, name)
                k = ratio_k(X, conv)
                ci = boot_k(X, conv)
                noexp = X[X["exp_next"] == 0]
                g = X["gex_" + conv].abs()
                terc = {}
                if g.notna().sum() >= 30:
                    cuts = g.quantile([1 / 3, 2 / 3]).to_numpy()
                    for lab, m in (("small", g <= cuts[0]), ("middle", (g > cuts[0]) & (g <= cuts[1])), ("large", g > cuts[1])):
                        terc[lab] = side(X[m], conv)
                C[name] = {"days": int(X["q"].notna().sum()), **side(X, conv), "K": round(k, 3) if np.isfinite(k) else None,
                           "K_95": [round(ci[0], 3), round(ci[1], 3)] if np.isfinite(ci[0]) else None,
                           "H2": h2(X, conv), "H3": h3(X, conv, med),
                           "K_without_expiry_days": round(ratio_k(noexp, conv), 3) if np.isfinite(ratio_k(noexp, conv)) else None,
                           "K_true_range": round(ratio_k(X, conv, "tr"), 3) if np.isfinite(ratio_k(X, conv, "tr")) else None,
                           "by_size_of_gex": terc}
            d, u = C["design"], C["unseen"]
            C["H1"] = verdict_h1(d["K"] or float("nan"), u["K"] or float("nan"), d["K_95"] or (float("nan"),) * 2, u["K_95"] or (float("nan"),) * 2)
            C["H2_adds"] = bool(d["H2"]["t"] is not None and u["H2"]["t"] is not None and d["H2"]["coef"] > 0 and u["H2"]["coef"] > 0 and d["H2"]["t"] >= 2 and u["H2"]["t"] >= 2)
            C["H3_passes"] = bool(d["H3"]["hit"] is not None and u["H3"]["hit"] is not None and d["H3"]["hit"] >= 60 and u["H3"]["hit"] >= 60)
            S["conventions"][conv] = C
        res["symbols"][sym] = S
    res["decision"] = decide(res)
    return res


def decide(res: dict) -> str:
    n = res["symbols"].get("NIFTY")
    if not n or not res["coverage"].get("complete"):
        return "Not decided: the data is not complete yet. Run the workflow again."
    best = None
    for conv in ("us", "in"):
        C = n["conventions"][conv]
        if C["H1"] in ("CONFIRMED", "REAL BUT SMALLER"):
            best = best or (conv, C)
            if C["H2_adds"]:
                return f"Show NIFTY's gamma regime ({conv.upper()} convention): H1 {C['H1'].lower()}, and it adds to recent volatility (H2)."
    if best:
        return f"Gamma levels only, labelled 'no added edge found': H1 {best[1]['H1'].lower()} ({best[0].upper()} convention) but it adds nothing to recent volatility (H2)."
    return "Not confirmed for NIFTY: no gamma regime on the site."


def write_results(res: dict, root: Path = OUT):
    root.mkdir(parents=True, exist_ok=True)
    (root / "results.json").write_text(json.dumps(res, indent=1) + "\n")
    L = [f"# Gamma exposure test · results ({res['built'][:10]})", "", f"Rules: {res['rules']} (written before the first run).", "",
         f"Coverage: {res['coverage']}", f"IV check against fno_data.py: {res['iv_check']['same']} of {res['iv_check']['compared']} days identical.", "",
         f"**Decision: {res['decision']}**", ""]
    for sym, S in res["symbols"].items():
        L += [f"## {sym}", f"Design-period median of Q: {S['design_median_q']} · the two conventions agree on the sign on {S['sign_agreement_pct']}% of days", ""]
        for conv, C in S["conventions"].items():
            L += [f"### {conv.upper()} convention · H1 {C['H1']} · H2 {'adds information' if C['H2_adds'] else 'adds nothing'} · H3 {'passes' if C['H3_passes'] else 'fails'}", "",
                  "| | days | negative days | positive days | mean Q negative | mean Q positive | K | K 95% | H2 coef (t) | H3 hit / base |", "|---|---|---|---|---|---|---|---|---|---|"]
            for name in ("design", "unseen"):
                x = C[name]
                L.append(f"| {name} | {x['days']} | {x['neg_days']} | {x['pos_days']} | {x['q_neg']} | {x['q_pos']} | {x['K']} | {x['K_95']} | "
                         f"{x['H2'].get('coef')} ({x['H2'].get('t')}) | {x['H3'].get('hit')} / {x['H3'].get('base')} |")
            L.append("")
    (root / "results.md").write_text("\n".join(L) + "\n")


def coverage(store: Store, start: date, end: date) -> dict:
    want = {d.isoformat() for d in weekdays(start, end)}
    have, skip = store.days() & want, {k for k in store.skipped if k in want}
    left = len(want - have - skip)
    return {"from": start.isoformat(), "to": end.isoformat(), "days_measured": len(have), "holidays_or_unreadable": len(skip),
            "weekdays_left": left, "complete": left == 0}


def main(argv=None) -> int:
    a = list(argv if argv is not None else sys.argv[1:])

    def opt(name, default):
        return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default
    now = datetime.now(FD.IST)
    start = date.fromisoformat(opt("--from", DESIGN[0]))
    end = now.date() if now.hour >= 18 else now.date() - timedelta(days=1)
    store = Store()
    if "--analyse" not in a:
        st = run(store, FD.Net(), start, end, float(opt("--minutes", 0)), load_parts())
        print(f"Measured {st['added']} new days; {st['holidays']} weekdays had no file; {st['unreadable']} could not be read.")
        if st["refused"]:
            print(f"NSE refused {st['refused']} downloads; those days are asked for again next run.")
        if st["stopped"]:
            print("Stopped early:", st["stopped"], "- run the workflow again to continue.")
    cov = coverage(store, start, end)
    res = analyse(store.d, cov)
    write_results(res)
    print(f"Days stored: {cov['days_measured']} · weekdays still to fetch: {cov['weekdays_left']}")
    print("Decision:", res["decision"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
