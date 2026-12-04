/**
 * Design audit for Dice FX. Runs inside the page (page.evaluate). Measures the design
 * rules on the rendered DOM, never on class names: Stepista's amber budget is "visible amber nodes
 * by computed style", the canvases must map 1:1 to device pixels, controls sit on the 4 px grid,
 * text keeps its contrast, nothing in the header, the main area or the footer is clipped, and no
 * scroller asks for a native scrollbar.
 */
export function auditPage() {
  const dpr = window.devicePixelRatio;

  const parseColors = (css) => {
    const out = [];
    for (const m of css.matchAll(/rgba?\(([^)]+)\)/g)) {
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      out.push({ r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 });
    }
    return out;
  };
  const hsl = ({ r, g, b }) => {
    const [rn, gn, bn] = [r / 255, g / 255, b / 255];
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = max === rn ? ((gn - bn) / d) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
    h = (h * 60 + 360) % 360;
    return { h, s, l };
  };
  // Amber family: #F59E0B is hue 38; the hover, gradient stops and --border-accent sit at 32-40.
  const isAmber = (css) =>
    parseColors(css).some((c) => {
      if (c.a <= 0.05) return false;
      const { h, s, l } = hsl(c);
      return h >= 28 && h <= 52 && s >= 0.5 && l >= 0.3 && l <= 0.8;
    });

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0;
  };
  // Covered by an overlay (the drawer backdrop)? Then it is not what the eye sees.
  const onTop = (el) => {
    const r = el.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2));
    const y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const hit = document.elementFromPoint(x, y);
    return !!hit && (el.contains(hit) || hit.contains(el) || el.closest("svg")?.contains(hit));
  };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const describe = (el) => {
    const label = el.getAttribute("aria-label") || el.closest("[aria-label]")?.getAttribute("aria-label") || "";
    const text = (el.textContent || "").trim().slice(0, 24);
    return `${el.tagName.toLowerCase()}${label ? `[${label}]` : ""}${text ? ` "${text}"` : ""}`;
  };

  // --- amber budget -------------------------------------------------------
  const amber = new Map();
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el) || !onTop(el)) continue;
    const cs = getComputedStyle(el);
    const hits = [];
    if (isAmber(cs.backgroundColor)) hits.push("background");
    if (cs.backgroundImage !== "none" && isAmber(cs.backgroundImage)) hits.push("gradient");
    if (cs.boxShadow !== "none" && isAmber(cs.boxShadow)) hits.push("box-shadow");
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(cs[`border${side}Width`]) > 0 && isAmber(cs[`border${side}Color`])) hits.push("border");
    }
    if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 && isAmber(cs.outlineColor)) hits.push("outline");
    if (ownText(el) && isAmber(cs.color)) hits.push("text");
    if (el instanceof SVGGeometryElement) {
      if (cs.fill !== "none" && isAmber(cs.fill)) hits.push("fill");
      if (cs.stroke !== "none" && isAmber(cs.stroke)) hits.push("stroke");
    }
    if (!hits.length) continue;
    // One drawn thing, one node: shapes count as their <svg>.
    const node = el instanceof SVGElement && el.ownerSVGElement ? el.ownerSVGElement : el;
    const prev = amber.get(node) ?? new Set();
    hits.forEach((h) => prev.add(h));
    amber.set(node, prev);
  }
  const amberNodes = [...amber].map(([el, hits]) => ({ node: describe(el), via: [...hits] }));

  // --- canvases: 1 canvas pixel = 1 device pixel --------------------------
  const canvases = [...document.querySelectorAll("canvas")].filter(visible).map((c) => {
    const r = c.getBoundingClientRect();
    const exact =
      c.width === Math.round(r.width * dpr) &&
      c.height === Math.round(r.height * dpr) &&
      Math.abs(r.width * dpr - Math.round(r.width * dpr)) < 0.01 &&
      Math.abs(r.left * dpr - Math.round(r.left * dpr)) < 0.01 &&
      Math.abs(r.top * dpr - Math.round(r.top * dpr)) < 0.01;
    return { exact, backing: `${c.width}x${c.height}`, css: `${r.width}x${r.height}@${r.left},${r.top}` };
  });

  // --- 4 px grid: control heights ------------------------------------------
  const offGrid = [];
  // The main area is left out: it takes whatever height the host window leaves.
  for (const el of document.querySelectorAll("button, [role=slider], input, select, header, footer")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (el.matches("[role=slider]")) {
      if (r.height % 4 !== 0) offGrid.push(`${describe(el)} h=${r.height}`);
      continue;
    }
    if (r.height % 4 !== 0) offGrid.push(`${describe(el)} h=${r.height}`);
  }

  // --- text contrast against the painted background -----------------------
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const backgroundOf = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== "none") {
        const stops = parseColors(cs.backgroundImage);
        if (stops.length) {
          const avg = stops.reduce((a, c) => ({ r: a.r + c.r / stops.length, g: a.g + c.g / stops.length, b: a.b + c.b / stops.length, a: Math.max(a.a, c.a) }), { r: 0, g: 0, b: 0, a: 0 });
          layers.push(avg);
          if (avg.a >= 1) break;
        }
      }
      const [bg] = parseColors(cs.backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 1) break;
      }
    }
    return layers.reduceRight((acc, layer) => over(layer, acc), { r: 14, g: 14, b: 16, a: 1 });
  };
  const texts = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!ownText(el) || !visible(el) || !onTop(el)) continue;
    const cs = getComputedStyle(el);
    const [fg] = parseColors(cs.color);
    if (!fg) continue;
    const bg = backgroundOf(el);
    const color = over(fg, bg);
    const l1 = lum(color);
    const l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    texts.push({ node: describe(el), ratio: Math.round(ratio * 100) / 100, size: parseFloat(cs.fontSize) });
  }
  texts.sort((a, b) => a.ratio - b.ratio);
  const tooSmall = texts.filter((t) => t.size < 10).map((t) => `${t.node} ${t.size}px`);

  // --- fit: nothing is clipped -------------------------------------------
  const clipped = [];
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) clipped.push(`page ${root.scrollWidth}x${root.scrollHeight}`);
  for (const region of document.querySelectorAll("header, main, footer, [role=dialog]")) {
    if (!visible(region)) continue;
    const r = region.getBoundingClientRect();
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) clipped.push(`${describe(region)} outside the viewport`);
    if (region.matches("header, main, footer") && (region.scrollWidth > region.clientWidth || region.scrollHeight > region.clientHeight)) {
      clipped.push(`${describe(region)} overflows ${region.scrollWidth}x${region.scrollHeight} in ${region.clientWidth}x${region.clientHeight}`);
    }
  }
  // A list that scrolls must still show a few rows, or it reads as empty.
  for (const list of document.querySelectorAll("[role=listbox]")) {
    const option = list.querySelector("[role=option]");
    if (!visible(list) || !option || list.scrollHeight <= list.clientHeight) continue;
    const rows = list.clientHeight / option.getBoundingClientRect().height;
    if (rows < 3) clipped.push(`${describe(list)} shows ${rows.toFixed(1)} rows`);
  }
  for (const el of document.querySelectorAll("header *, main *, footer *")) {
    if (!ownText(el) || !visible(el) || el.closest(".sr-only")) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") clipped.push(`${describe(el)} text cut`);
  }

  // --- scrollbars: no native bar anywhere, nothing sideways in the dialog --
  // Every scroller asks for the thin bar in its own colors (computed style), never the platform's,
  // whose 15 px light bar is what Live's WebView drew. A bar takes its thickness out of the box, so
  // a horizontal bar shows as offsetHeight > clientHeight. In the dialog nothing scrolls sideways.
  const scrollbars = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const scrolls = (v) => v === "auto" || v === "scroll";
    if (!scrolls(cs.overflowX) && !scrolls(cs.overflowY)) continue;
    if (cs.scrollbarWidth !== "thin" && cs.scrollbarWidth !== "none") scrollbars.push(`${describe(el)} scrollbar-width ${cs.scrollbarWidth}`);
    if (cs.scrollbarColor === "auto") scrollbars.push(`${describe(el)} scrollbar-color auto`);
    if (!el.closest("[role=dialog]")) continue;
    const borders = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    if (el.offsetHeight - el.clientHeight - borders > 0.5) scrollbars.push(`${describe(el)} draws a horizontal scrollbar`);
    if (el.scrollWidth > el.clientWidth + 0.5) scrollbars.push(`${describe(el)} overflows sideways ${el.scrollWidth} in ${el.clientWidth}`);
  }
  const dialog = document.querySelector("[role=dialog][aria-modal=true]");
  if (dialog && dialog.scrollWidth > dialog.clientWidth + 0.5) scrollbars.push(`dialog overflows sideways ${dialog.scrollWidth} in ${dialog.clientWidth}`);

  return {
    clipped,
    scrollbars,
    amberNodes,
    canvases: { total: canvases.length, exact: canvases.filter((c) => c.exact).length, misses: canvases.filter((c) => !c.exact).slice(0, 5) },
    offGrid: offGrid.slice(0, 20),
    offGridCount: offGrid.length,
    contrast: { min: texts[0]?.ratio ?? null, below3: texts.filter((t) => t.ratio < 3), below45: texts.filter((t) => t.ratio < 4.5).length, total: texts.length },
    tooSmall,
  };
}
