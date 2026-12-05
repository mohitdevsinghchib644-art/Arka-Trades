// Arka Trades · stage 66: one suggestion list for every box where a stock is typed (Order flow, Research, Arka AI, Watchlist, Backtest lab, RS index).
// A box opts in with data-pick="stock" | "flow" | "index" | "multi" (several symbols separated by commas). Optional:
//   data-pick-go="submit" (submit the box's form), "enter" (press Enter for the page), "open" (open the stock page), "change" (default: fire change)
//   data-pick-extra="NIFTY 50|BANK NIFTY" (names the page understands that are not in the NSE list)
// Arrow keys walk the list, Enter or a click picks, Esc closes. The list floats above the page, so page repaints do not close it.
import * as SY from "./symbols.js";

let box = null, cur = null, hits = [], act = -1, open = false;
function ensure() {
  if (box) return box;
  box = document.createElement("div"); box.id = "sp"; box.className = "sp"; box.setAttribute("role", "listbox"); box.hidden = true;
  box.addEventListener("mousedown", (e) => e.preventDefault());              // keep the focus in the box being typed in
  box.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) choose(hits[+b.dataset.i]); });
  box.addEventListener("mousemove", (e) => { const b = e.target.closest("[data-i]"); if (b && +b.dataset.i !== act) { act = +b.dataset.i; mark(); } });
  document.body.appendChild(box); return box;
}
const mode = (el) => el.dataset.pick;
function token(el) {                                          // the symbol being typed: the whole box, or the part after the last comma
  if (mode(el) !== "multi") return { q: el.value, a: 0, b: el.value.length };
  const pos = el.selectionStart == null ? el.value.length : el.selectionStart, v = el.value, a = Math.max(v.lastIndexOf(",", pos - 1), v.lastIndexOf(";", pos - 1)) + 1;
  let b = v.slice(pos).search(/[,;]/); b = b < 0 ? v.length : pos + b;
  return { q: v.slice(a, b), a, b };
}
function place() {
  if (!open || !cur || !cur.isConnected) return close();
  const r = cur.getBoundingClientRect(); if (!r.width) return close();
  const w = Math.min(Math.max(r.width, 340), innerWidth - 16), left = Math.min(Math.max(8, r.left), innerWidth - w - 8), below = innerHeight - r.bottom, h = box.offsetHeight;
  box.style.width = w + "px"; box.style.left = left + "px";
  box.style.top = (below < h + 12 && r.top > h + 12 ? r.top - h - 6 : r.bottom + 6) + "px";
}
function mark() { box.querySelectorAll("[data-i]").forEach((b) => b.classList.toggle("on", +b.dataset.i === act)); const a = box.querySelector(".on"); if (a) a.scrollIntoView({ block: "nearest" }); }
function close() { open = false; act = -1; hits = []; if (box) { box.hidden = true; box.innerHTML = ""; } if (cur) cur.setAttribute("aria-expanded", "false"); }
function update() {
  if (!cur) return; ensure();
  const t = token(cur), q = t.q.trim(), scope = mode(cur) === "multi" ? "stock" : mode(cur), extra = (cur.dataset.pickExtra || "").split("|").map((x) => x.trim()).filter(Boolean);
  if (!q) return close();
  if (!SY.ready()) { SY.onReady(() => { if (cur && document.activeElement === cur) update(); }); SY.load(); box.innerHTML = '<div class="sph">Loading the NSE list…</div>'; open = true; box.hidden = false; return place(); }
  hits = SY.find(q, { scope, limit: 8, extra }); act = hits.length ? 0 : -1;
  box.innerHTML = hits.length ? hits.map((h, i) => `<button type="button" role="option" data-i="${i}"${i === act ? ' class="on"' : ""}>${SY.rowHtml(h, q)}</button>`).join("")
    : `<div class="sph">Nothing on NSE matches “${q.replace(/[<>&"]/g, "")}”. Try the ticker or the first word of the company name.</div>`;
  open = true; box.hidden = false; cur.setAttribute("aria-expanded", "true"); place();
}
function fire(el, type) { el.dispatchEvent(new Event(type, { bubbles: true })); }
function choose(h) {
  const el = cur; if (!h || !el) return; const go = el.dataset.pickGo || "change";
  if (mode(el) === "multi") { const t = token(el), v = el.value, tail = v.slice(t.b).replace(/^\s*[,;]?\s*/, ""); el.value = v.slice(0, t.a) + (t.a ? " " : "") + h.s + ", " + tail; const p = el.value.length - tail.length; try { el.setSelectionRange(p, p); } catch { /* not a text box */ } close(); fire(el, "input"); return; }
  el.value = h.s; close(); fire(el, "input");
  if (go === "submit" && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else fire(el.form, "submit"); }
  else if (go === "enter") el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  else if (go === "open") { el.blur(); location.hash = "#/s/" + encodeURIComponent(h.s); }
  else fire(el, "change");
}
document.addEventListener("focusin", (e) => { const el = e.target; if (el && el.matches && el.matches("input[data-pick]")) { cur = el; el.setAttribute("autocomplete", "off"); el.setAttribute("aria-autocomplete", "list"); SY.load(); if (el.value.trim() && mode(el) !== "multi") update(); } });
document.addEventListener("focusout", (e) => { if (e.target === cur) setTimeout(() => { if (document.activeElement !== cur) close(); }, 150); });
document.addEventListener("input", (e) => { if (e.target === cur) update(); }, true);
document.addEventListener("keydown", (e) => {                 // runs before the pages' own Enter handlers
  if (e.target !== cur || !e.isTrusted) return;
  if (!open) { if (e.key === "ArrowDown" && cur.value.trim()) { e.preventDefault(); update(); } return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (!hits.length) return; e.preventDefault(); e.stopImmediatePropagation(); act = (act + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; mark(); return; }
  if (e.key === "Enter" && hits.length && act >= 0) {
    const typed = SY.isSymbol(token(cur).q.trim()) && token(cur).q.trim().toUpperCase() === cur.value.trim().toUpperCase();      // a full ticker typed: keep it, even when the list highlights another
    if (mode(cur) === "multi" || !typed) { e.preventDefault(); e.stopImmediatePropagation(); choose(hits[typed ? hits.findIndex((h) => h.s === token(cur).q.trim().toUpperCase()) : act] || hits[act]); return; }
    close(); return;
  }
  if (e.key === "Escape") { close(); e.stopImmediatePropagation(); return; }
  if (e.key === "Tab") close();
}, true);
addEventListener("resize", () => open && place());
document.addEventListener("scroll", () => open && place(), true);
