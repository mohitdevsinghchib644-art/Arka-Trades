# Gamma exposure test · results (2026-12-04)

Rules: GEX_RULES.md (written before the first run).

Coverage: {'from': '2019-03-01', 'to': '2026-12-03', 'days_measured': 1911, 'holidays_or_unreadable': 114, 'weekdays_left': 0, 'complete': True}
IV check against fno_data.py: 3822 of 3822 days identical.

**Decision: Not confirmed for NIFTY: no gamma regime on the site.**

## NIFTY
Design-period median of Q: 1.0603 · the two conventions agree on the sign on 79.6% of days

### US convention · H1 NOT CONFIRMED · H2 adds nothing · H3 fails

| | days | negative days | positive days | mean Q negative | mean Q positive | K | K 95% | H2 coef (t) | H3 hit / base |
|---|---|---|---|---|---|---|---|---|---|
| design | 946 | 229 | 717 | 1.241 | 1.162 | 1.068 | [0.972, 1.172] | 0.0085 (0.29) | 51.8 / 50.0 |
| unseen | 964 | 91 | 873 | 1.236 | 1.18 | 1.047 | [0.953, 1.156] | 0.0303 (0.65) | 48.3 / 52.2 |

### IN convention · H1 NOT CONFIRMED · H2 adds nothing · H3 fails

| | days | negative days | positive days | mean Q negative | mean Q positive | K | K 95% | H2 coef (t) | H3 hit / base |
|---|---|---|---|---|---|---|---|---|---|
| design | 946 | 74 | 638 | 1.097 | 1.167 | 0.94 | [0.85, 1.029] | -0.0142 (-0.3) | 48.0 / 50.3 |
| unseen | 964 | 39 | 913 | 1.221 | 1.186 | 1.03 | [0.805, 1.328] | -0.0337 (-0.4) | 46.8 / 52.4 |

## BANKNIFTY
Design-period median of Q: 1.1495 · the two conventions agree on the sign on 86.6% of days

### US convention · H1 NOT CONFIRMED · H2 adds nothing · H3 fails

| | days | negative days | positive days | mean Q negative | mean Q positive | K | K 95% | H2 coef (t) | H3 hit / base |
|---|---|---|---|---|---|---|---|---|---|
| design | 946 | 44 | 902 | 1.146 | 1.28 | 0.895 | [0.827, 0.969] | -0.1163 (-2.24) | 49.6 / 50.0 |
| unseen | 964 | 77 | 887 | 1.234 | 1.26 | 0.979 | [0.882, 1.082] | -0.0068 (-0.18) | 51.5 / 50.3 |

### IN convention · H1 NOT CONFIRMED · H2 adds nothing · H3 fails

| | days | negative days | positive days | mean Q negative | mean Q positive | K | K 95% | H2 coef (t) | H3 hit / base |
|---|---|---|---|---|---|---|---|---|---|
| design | 946 | 89 | 623 | 1.172 | 1.268 | 0.924 | [0.849, 0.995] | -0.0414 (-0.98) | 50.3 / 50.7 |
| unseen | 964 | 40 | 912 | 1.36 | 1.258 | 1.081 | [0.827, 1.364] | -0.0206 (-0.26) | 49.9 / 50.1 |

