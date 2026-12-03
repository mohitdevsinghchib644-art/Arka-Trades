// Arka Trades · the line and bar charts every page shares. Since stage 51 they are drawn by the HD chart engine (hdchart.js): a canvas at the
// screen's own pixel density with a proper price scale, round-number ticks, a time axis, a crosshair that reads every series, value tags on the
// scale, and zoom (pinch, or Ctrl + scroll) with drag to move once zoomed. Pages call lineChart() exactly as before.
import { hd } from "./hdchart.js";

const seen = new Map(); let clearing = false;               // two charts with the same data on one page get different keys
export function resetCharts() { seen.clear(); }

// dates: ["YYYY-MM-DD"] or times; series: [{n, c, v, w, dash, fill}]; o: {h, fmt, bands: [[i0, i1, colour]], hlines: [[y, colour]], log, bars, barColor, marks: [[i, price, "up"|"dn"]], extra}
export function lineChart(dates, series, o = {}) {
  const n = dates.length, any = series.some((s) => s.v.some((x) => x != null && isFinite(x) && (!o.log || x > 0)));
  if (n < 2 || !any) return '<div class="note">Not enough history for a chart yet.</div>';
  const H = o.h || 220, sig = `lc|${dates[0]}|${dates[n - 1]}|${n}|${series.map((s) => s.n).join("~")}|${H}${o.log ? "|log" : ""}`, k = (seen.get(sig) || 0) + 1; seen.set(sig, k);
  if (!clearing) { clearing = true; queueMicrotask(() => { seen.clear(); clearing = false; }); }
  return hd(sig + "#" + k, { t: dates, log: !!o.log, fmt: o.fmt || ((v) => String(v)), extra: o.extra, h: H + 24, hm: H + 24, xbands: o.bands || [],
    lines: o.bars ? [] : series.map((s, i) => ({ id: "s" + i, n: s.n, c: s.c, v: s.v, w: s.w || 1.8, dash: !!s.dash, fill: !!s.fill })),
    bars: o.bars ? { v: series[0].v, c: series[0].c, color: o.barColor, n: series[0].n } : null,
    levels: (o.hlines || []).map(([p, c]) => ({ p, c, dash: true, a: 0.75, fit: true, tag: false })),
    marks: (o.marks || []).filter(([i, v]) => i >= 0 && i < n && v != null && isFinite(v)).map(([i, p, cl]) => ({ i, p, shape: cl === "up" ? "up" : "dn", pos: cl === "up" ? "below" : "above", c: cl === "up" ? "var(--up)" : "var(--dn)" })) });
}
export function chartMove() { /* the engine reads the pointer itself; kept so an older cached app.js still loads */ }
export function bandsFrom(states, colourOf) {             // runs of the same state -> [[from, to, colour]]
  const out = []; let s0 = 0;
  for (let i = 1; i <= states.length; i++) if (i === states.length || states[i] !== states[s0]) { out.push([s0, i - 1, colourOf(states[s0])]); s0 = i; }
  return out;
}
export const legend = (items) => `<div class="lgd">${items.map(([n, c, box]) => `<span><i class="${box ? "bx" : ""}" style="background:${c}"></i>${n}</span>`).join("")}</div>`;
