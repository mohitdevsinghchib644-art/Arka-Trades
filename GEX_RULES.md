# Gamma exposure test · rules written BEFORE the first run (4 Dec 2026)

The claim under test (an Instagram reel by @trade.nidarr, checked on US NQ/SPY data by its author):
on days when option dealers are "long gamma" (positive GEX) the market's actual daily range is about 0.99 times the range
that implied volatility predicts; on "short gamma" days (negative GEX) it is about 1.28 times, roughly 30% more at the same
implied volatility; it held in two test periods; a GEX-based prediction was right about 85% of the time.
The reel gives no years, sample size or definition of range, so this test sets its own definitions here, before any data is seen.

## Data
NSE's end-of-day F&O bhavcopy for every trading day (the same files and reader as fno_data.py), and the participant-wise
open interest file already stored in arka_data/fno/participants.csv. Underlying: NIFTY (primary), BANKNIFTY (reported, not used
for the verdict). Nothing else is used. No intraday data: GEX is measured at day t's close and tested on day t+1.

## Definitions (day t = the day whose closing file is read; day t+1 = the next trading day in the data)
- F(t): close of the NIFTY futures contract nearest to expiry on day t.
- IV(t): at-the-money implied volatility of the monthly contract (the next month when the monthly has under 5 days left),
  computed exactly as fno_data.py computes its `iv` column (same code). Expected one-day move M(t) = F(t) × IV(t) / √252.
- Range R(t+1): high minus low of the futures contract nearest to expiry on day t+1.
- Ratio Q(t+1) = R(t+1) / M(t). (The reel's "actual range against the range from implied volatility".)
- Options used for GEX(t): every NIFTY option in day t's file that expires AFTER day t, strike within ±15% of F(t), open interest > 0.
  Price: traded close if it traded, else settlement price. Each strike's volatility: Black-76 implied volatility of its
  out-of-the-money option (call at or above the forward, put below), rate 6.5%; a strike with no solvable price takes the
  straight-line value between the nearest solved strikes of the same expiry (the end value beyond the ends); an expiry with
  under 3 solved strikes is left out. Forward of an expiry: the futures price of that expiry if listed, else F(t).
  Γ = Black-76 gamma per unit of the underlying; time = calendar days to expiry / 365.
- GEX_US(t) = Σ Γ × (call OI − put OI) × F² × 0.01. The usual US convention: dealers long the calls, short the puts.
- GEX_IN(t) = Σ Γ × (w_c × call OI + w_p × put OI) × F² × 0.01, with the signs taken from NSE's participant file for day t:
  w_c = −(Client long index calls − Client short index calls) / (all long index call contracts), w_p the same for puts.
  Assumption, stated plainly: everyone who is not a Client holds the net opposite of Clients, in the same proportion at every
  strike and every index. This is the India variant; it is a model too.
- Positive-gamma day: GEX(t) > 0. Negative-gamma day: GEX(t) < 0. Also stored: the flip level (where GEX of the same open
  interest, re-priced at other prices with each strike's volatility fixed, crosses zero), for later use only.

## Periods
Design: 1 Mar 2019 to 31 Dec 2022 (NIFTY weekly options began Feb 2019). Unseen: 1 Jan 2023 to the last day in the data.
A day pair (t, t+1) is used only if t+1 is the next stored trading day and at most 5 calendar days later.
No rule, threshold or definition is changed after any result is seen.

## Tests (each run separately for GEX_US and GEX_IN, on NIFTY)
H1 · the reel's main claim. K = mean Q on negative days ÷ mean Q on positive days, per period.
     95% interval for K: bootstrap that resamples whole calendar months, 2,000 draws, seed 54.
     CONFIRMED if K ≥ 1.20 in both periods and the lower end of both intervals > 1.00.
     REAL BUT SMALLER if K ≥ 1.10 in both periods and the lower end of both intervals > 1.00.
     NOT CONFIRMED otherwise.
H2 · does it add anything to what recent volatility already shows? Least squares of log Q(t+1) on: a constant, negative(t),
     log Q(t), log of the average Q over days t−4..t, and expiry(t+1) (1 if any NIFTY option expires on day t+1).
     Newey-West standard errors, 5 lags. ADDS INFORMATION if the coefficient on negative(t) is > 0 with t ≥ 2 in both periods.
     (A control that never changes within a period is left out, because it cannot be estimated; if every day of a period is on
     the same side, H2 cannot be measured there and does not pass.)
H3 · the reel's "85%". Prediction: negative day → "wide" (Q(t+1) above the design-period median of Q), positive → "narrow".
     Hit rate per period, reported next to the base rate (the share of days in the larger group). PASSES if ≥ 60% in both periods.

## What the result decides on the site
- H1 confirmed or real-but-smaller AND H2 adds information (same convention, both periods): the Order flow page shows NIFTY's
  gamma regime with the unseen-period numbers, as a range expectation, not a direction.
- H1 passes, H2 does not: gamma mostly repeats what recent volatility already shows; GEX levels may be shown as information,
  labelled "no added edge found".
- H1 fails: "not confirmed for NIFTY"; no gamma regime on the site.
GEX says nothing about direction in this test. Nothing here is a trade signal on its own.

## Reported, not used for the verdict
BANKNIFTY; NIFTY without expiry days (t+1 an expiry day); true range including the overnight gap (max(H, close(t)) − min(L, close(t)));
three equal groups by the size of |GEX|; how often the two conventions agree on the sign; a check that IV(t) equals the `iv`
column stored by fno_data.py for the same day.

## What this test cannot check
The reel's US result itself (no US option data here); intraday GEX (this uses the previous close); anything about direction.
