// Arka Trades · stage 65. In-place updates: morph(el, html) changes only what is different between the page on screen and the new HTML.
// Nodes that did not change are left alone, so hover, focus, the caret in a box you are typing in, scroll positions inside panels,
// open <details>, mounted charts and frames all survive a data refresh. Events are delegated on document, so no listener is lost.
const tpl = document.createElement("template");

export function morph(el, html) {
  if (!el) return;
  tpl.innerHTML = html;
  kids(el, tpl.content);
  tpl.innerHTML = "";
}

function kids(a, b) {
  const an = a.childNodes, bn = [...b.childNodes];
  let i = 0;
  for (; i < bn.length; i++) {
    const x = an[i], y = bn[i];
    if (!x) { a.appendChild(y); continue; }
    node(x, y);
  }
  while (a.childNodes.length > bn.length) a.removeChild(a.lastChild);
}

const keepWhole = (x, y) =>                                  // a mounted chart slot or a frame: only replaced when its key changes
  (x.classList && x.classList.contains("hdc-slot") && x.getAttribute("data-hd") === y.getAttribute("data-hd")) ||
  (x.tagName === "IFRAME" && x.getAttribute("srcdoc") === y.getAttribute("srcdoc") && x.getAttribute("src") === y.getAttribute("src"));

function node(x, y) {
  if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName || (x.nodeType === 1 && (x.getAttribute("data-k") || "") !== (y.getAttribute("data-k") || ""))) {
    x.replaceWith(y); return;
  }
  if (x.nodeType !== 1) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; return; }
  if (keepWhole(x, y)) return;
  if (x.classList.contains("hdc-slot") || (y.classList && y.classList.contains("hdc-slot"))) { x.replaceWith(y); return; }      // stage 67: another chart in this place: a fresh slot, so it mounts
  if (x.tagName === "CANVAS") { if (x.width !== y.width || x.height !== y.height) x.replaceWith(y); return; }
  attrs(x, y);
  const tag = x.tagName;
  if (tag === "TEXTAREA") { if (document.activeElement !== x && x.value !== y.textContent) x.value = y.textContent; return; }
  kids(x, y);
  if (tag === "INPUT") field(x, y);
  else if (tag === "SELECT" && document.activeElement !== x) { const want = [...y.options].findIndex((o) => o.hasAttribute("selected")); if (want >= 0 && x.selectedIndex !== want) x.selectedIndex = want; }
}

function attrs(x, y) {
  const live = x.hasAttribute("data-px") ? x.getAttribute("data-px") : null;
  for (const { name } of [...x.attributes]) {
    if (y.hasAttribute(name)) continue;
    if (name === "open" && x.tagName === "DETAILS") continue;           // the reader opened it: keep it open
    if (name === "class" && x.classList.contains("tk")) continue;
    x.removeAttribute(name);
  }
  for (const { name, value } of [...y.attributes]) {
    if (name === "open" && x.tagName === "DETAILS") continue;
    if (name === "value" && x.tagName === "INPUT") continue;              // handled in field(): never under the caret
    if (name === "class") { const flash = x.classList.contains("tk") ? [...x.classList].filter((c) => c === "tk" || c === "tk-up" || c === "tk-dn") : []; const want = value + (flash.length ? " " + flash.join(" ") : ""); if (x.getAttribute("class") !== want) x.setAttribute("class", want); continue; }
    if (x.getAttribute(name) !== value) x.setAttribute(name, value);
  }
  if (live != null) { const now = x.getAttribute("data-px"); if (now !== live) tick(x, +now > +live); }
}

function field(x, y) {
  if (x.type === "checkbox" || x.type === "radio") { const c = y.hasAttribute("checked"); if (x.checked !== c && document.activeElement !== x) x.checked = c; return; }
  if (document.activeElement === x) return;
  const v = y.getAttribute("value") ?? ""; if (x.value !== v) x.value = v;
}

function tick(el, up) {                                       // a price that changed: a short green or red glow, then back
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.classList.remove("tk", "tk-up", "tk-dn"); void el.offsetWidth; el.classList.add("tk", up ? "tk-up" : "tk-dn");
  clearTimeout(el._tk); el._tk = setTimeout(() => el.classList.remove("tk", "tk-up", "tk-dn"), 900);
}
