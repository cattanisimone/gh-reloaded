// content/gantt.js — the drawing half of the Gantt view. Takes the model that
// gantt-model.js computed (pure numbers, texts and colour *names*) and writes
// the DOM: notices, a grid of row labels with the Effort column, one SVG chart
// (axis, grid, bars, arrows, histogram) and the legend.
//
// Every coordinate is computed here in pixels from the measured width, so the
// layout never depends on CSS to line a bar up with its label. Text always goes
// through textContent (never innerHTML), and every number written into an SVG
// attribute is rounded to 0.1px and finite (the model returns finite numbers).

(function (global) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ROW_H = 26;
  const HEAD_H = 24;
  const BAR_H = 14;
  const BAR_TOP = (ROW_H - BAR_H) / 2;
  const INSET_L = 8; // from the chart column start to tick 0
  const INSET_R = 16; // from the plot end to the chart column end
  const MIN_CHART = 344; // chart column at the minimum width
  const DIMS = {
    embedded: { label: 240, effort: 56 },
    full: { label: 320, effort: 64 },
  };
  const DOT_DASH = "2 3"; // the dotted cycle arrow and its legend swatch
  const EST_TEXT_W = 46; // "estimated" at 10px italic
  const GLYPH_W = 6.4; // average width of a 11px tick label glyph

  let uid = 0;
  const observers = new WeakMap(); // body element -> ResizeObserver

  const r1 = (n) => Math.round(n * 10) / 10;

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") e.className = v;
        else if (k === "text") e.textContent = v;
        else e.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const kid of kids) if (kid) e.appendChild(kid);
    return e;
  }

  function s(tag, attrs, text) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      e.setAttribute(k, typeof v === "number" ? String(r1(v)) : String(v));
    }
    if (text != null) e.textContent = text;
    return e;
  }

  const appendIf = (parent, child) => {
    if (child) parent.appendChild(child);
  };

  const abs = (el, left, top, width, height) => {
    el.style.left = `${r1(left)}px`;
    el.style.top = `${r1(top)}px`;
    if (width != null) el.style.width = `${r1(width)}px`;
    if (height != null) el.style.height = `${r1(height)}px`;
    return el;
  };

  // The width of a label in a 11px font, estimated (no layout needed).
  const textWidth = (text, perGlyph = GLYPH_W) => String(text).length * perGlyph;

  function legendSwatch(entry, fillFor, theme, uidStr) {
    const svg = s("svg", { width: 18, height: 12, viewBox: "0 0 18 12", "aria-hidden": "true", class: "ghdg-gantt-swatch" });
    if (entry.kind === "team") {
      svg.appendChild(s("rect", { x: 0.5, y: 1.5, width: 12, height: 10, fill: fillFor(entry.key), class: "ghdg-gantt-mark-edge" }));
    } else if (entry.kind === "critical") {
      svg.appendChild(s("rect", { x: 1, y: 2, width: 14, height: 8, rx: 2, class: "ghdg-gantt-ring", "stroke-width": 2, fill: "none" }));
    } else if (entry.kind === "estimated") {
      svg.appendChild(s("rect", { x: 0.5, y: 1.5, width: 14, height: 9, rx: 1, class: "ghdg-gantt-est-edge", fill: `url(#ghdg-hatch-${uidStr})` }));
    } else {
      const line = s("path", {
        d: "M0,6 H14",
        class: "ghdg-gantt-arrow" + (entry.kind === "cycle" ? " is-cycle" : ""),
        "marker-end": `url(#ghdg-ga-${uidStr})`,
      });
      if (entry.kind === "cycle") line.setAttribute("stroke-dasharray", DOT_DASH);
      svg.appendChild(line);
    }
    return svg;
  }

  function defs(uidStr) {
    const d = s("defs");
    const pat = s("pattern", { id: `ghdg-hatch-${uidStr}`, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
    pat.appendChild(s("rect", { width: 6, height: 6, class: "ghdg-gantt-hatch-bg" }));
    pat.appendChild(s("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "ghdg-gantt-hatch-line", "stroke-width": 2 }));
    d.appendChild(pat);
    for (const [id, cls] of [["ghdg-ga", "ghdg-gantt-arrowhead"], ["ghdg-gac", "ghdg-gantt-arrowhead-critical"]]) {
      const m = s("marker", { id: `${id}-${uidStr}`, viewBox: "0 0 10 10", refX: 10, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto" });
      m.appendChild(s("path", { d: "M0 0L10 5L0 10z", class: cls }));
      d.appendChild(m);
    }
    return d;
  }

  function noticeEl(text) {
    return h("div", { class: "ghdg-gantt-notice", text });
  }

  function renderNow(body, model, theme, large, opts) {
    const MODEL = global.GHDG_GANTT_MODEL;
    const PALETTE = global.GHDG_PALETTE;
    const prev = observers.get(body);
    if (prev) {
      prev.disconnect();
      observers.delete(body);
    }
    body.innerHTML = "";

    if (model.state === "empty") {
      body.appendChild(h("div", { class: "ghdg-status", text: "No sub-issues found." }));
      return;
    }

    const root = h("div", { class: "ghdg-gantt", "data-view": "gantt" });
    body.appendChild(root);

    if (model.state === "unreadable") {
      // Data that could not be read is not "no value": no chart is drawn from it.
      root.appendChild(h("div", { class: "ghdg-gantt-notices" }, noticeEl(model.text)));
      return;
    }

    const dims = large ? DIMS.full : DIMS.embedded;
    const minW = dims.label + dims.effort + MIN_CHART;
    const noticesEl = h("div", { class: "ghdg-gantt-notices" });
    for (const n of model.notices) noticesEl.appendChild(noticeEl(n.text));
    if (!model.notices.length) noticesEl.hidden = true;
    root.appendChild(noticesEl);

    const scroll = h("div", { class: "ghdg-gantt-scroll" });
    root.appendChild(scroll);

    const W = Math.max(minW, scroll.clientWidth || 0);
    const cx = dims.label + dims.effort; // chart column start
    const x0 = cx + INSET_L;
    const plot = Math.max(1, W - cx - INSET_L - INSET_R);
    const length = model.length;
    const scale = plot / (length > 0 ? length : 1);
    const endX = x0 + length * scale;
    const X = (v) => x0 + v * scale;

    const id = String(++uid);
    const nItems = model.items.length;
    const itemsEnd = HEAD_H + nItems * ROW_H;
    const totalTop = itemsEnd;
    const hist = model.histogram;
    const showHist = hist.intervals.length > 0;
    const unitH = Math.max(4, Math.min(18, Math.floor(144 / hist.maxCount)));
    const histTop = totalTop + ROW_H + 4;
    const histH = showHist ? Math.max(48, 8 + 16 + hist.maxCount * unitH + 8) : 0;
    const H = showHist ? histTop + histH : totalTop + ROW_H;

    const inner = h("div", { class: "ghdg-gantt-inner" });
    inner.style.width = `${W}px`;
    inner.style.height = `${H}px`;
    scroll.appendChild(inner);

    // One fill per series, resolved once and shared by the legend swatch, every
    // bar and every histogram segment of that Team.
    const fills = new Map(hist.series.map((sr) => [sr.key, PALETTE.paletteFor(sr.colorName, theme).fg]));
    const fillFor = (key) => fills.get(key) || PALETTE.paletteFor("GRAY", theme).fg;

    const svg = s("svg", { class: "ghdg-gantt-chart", width: W, height: H, viewBox: `0 0 ${r1(W)} ${r1(H)}`, role: "img", "aria-label": "Gantt chart" });
    svg.appendChild(defs(id));
    inner.appendChild(svg);

    const rowTop = new Map(); // row id -> top y
    model.items.forEach((it, i) => {
      if (it.kind === "row") rowTop.set(it.row.id, HEAD_H + i * ROW_H);
    });

    // --- Group bands, axis rule ---
    svg.appendChild(s("line", { x1: 0, y1: HEAD_H, x2: W, y2: HEAD_H, class: "ghdg-gantt-rule" }));
    model.items.forEach((it, i) => {
      if (it.kind === "group") svg.appendChild(s("rect", { x: 0, y: HEAD_H + i * ROW_H, width: W, height: ROW_H, class: "ghdg-gantt-band" }));
    });

    // --- Axis: ticks, grid, end marker, end label ---
    const step = MODEL.tickStep(length, plot);
    const tickValues = MODEL.ticks(length, step);
    const endLabelW = textWidth(model.endLabel, 6.8);
    const endLabelLeft = endX + 6 - endLabelW;
    const gridBottom = totalTop + ROW_H;
    svg.appendChild(s("line", { x1: x0, y1: HEAD_H, x2: x0, y2: gridBottom, class: "ghdg-gantt-rule" }));
    for (const t of tickValues) {
      const x = X(t);
      if (t > 0) svg.appendChild(s("line", { x1: x, y1: HEAD_H, x2: x, y2: gridBottom, class: "ghdg-gantt-grid" }));
      const label = MODEL.fmt(t);
      const half = textWidth(label) / 2;
      const clash = x + half + 8 > endLabelLeft && x - half < endX + 6; // keeps its grid line, loses its label
      if (!clash) svg.appendChild(s("text", { x, y: 16, "text-anchor": "middle", class: "ghdg-gantt-tick", "data-tick": label }, label));
    }
    svg.appendChild(s("line", { x1: endX, y1: HEAD_H, x2: endX, y2: H, class: "ghdg-gantt-end-marker" }));
    svg.appendChild(s("text", { x: endX + 6, y: 16, "text-anchor": "end", class: "ghdg-gantt-end-label" }, model.endLabel));

    // --- Total row rule ---
    svg.appendChild(s("line", { x1: 0, y1: totalTop, x2: W, y2: totalTop, class: "ghdg-gantt-rule" }));

    // --- Arrows (under the bars): dotted under grey under critical ---
    const geom = new Map(); // row id -> { x, w, mid, top }
    for (const r of model.rows) {
      if (r.closed) continue;
      let w = Math.max(2, (r.end - r.start) * scale);
      let x = X(r.start);
      if (length > 0 && x + w > endX + 0.001 && r.end - r.start === 0) x = endX - w; // a 0-length tick stays inside the end marker
      const top = rowTop.get(r.id);
      geom.set(r.id, { x, w, top, mid: top + ROW_H / 2 });
    }
    const order = { cycle: 0, plain: 1, critical: 2 };
    const kindOf = (a) => (a.cycle ? "cycle" : a.critical ? "critical" : "plain");
    const arrowsSorted = model.arrows.slice().sort((a, b) => order[kindOf(a)] - order[kindOf(b)]);
    for (const a of arrowsSorted) {
      const from = geom.get(a.from);
      const to = geom.get(a.to);
      if (!from || !to) continue;
      const d = MODEL.arrowPath(from.x + from.w, from.mid, to.x, to.mid, to.top, to.top + ROW_H);
      if (!d) continue;
      const path = s("path", {
        d,
        class: "ghdg-gantt-arrow" + (a.critical ? " is-critical" : "") + (a.cycle ? " is-cycle" : ""),
        "marker-end": `url(#${a.critical ? "ghdg-gac" : "ghdg-ga"}-${id})`,
        "data-from": String(a.from),
        "data-to": String(a.to),
      });
      if (a.cycle) path.setAttribute("stroke-dasharray", DOT_DASH);
      svg.appendChild(path);
    }

    // --- Bars ---
    const edgeRect = (x, y, w, hgt, rx) => (w >= 2 ? s("rect", { x: x + 0.5, y: y + 0.5, width: Math.max(0, w - 1), height: Math.max(0, hgt - 1), rx, class: "ghdg-gantt-mark-edge", fill: "none" }) : null);
    for (const r of model.rows) {
      if (r.closed) continue;
      const g = geom.get(r.id);
      const bar = s("g", { class: "ghdg-gantt-bar" + (r.critical ? " is-critical" : "") + (r.estimated ? " is-estimated" : ""), "data-id": String(r.id), "data-series": r.seriesKey });
      bar.appendChild(s("title", {}, r.barTitle));
      const y = g.top + BAR_TOP;
      const fill = r.estimated ? `url(#ghdg-hatch-${id})` : fillFor(r.seriesKey);
      if (r.critical) {
        bar.appendChild(s("rect", { x: g.x, y, width: g.w, height: BAR_H, rx: 3, class: "ghdg-gantt-base", "data-box": "" }));
        if (g.w < 8) {
          bar.appendChild(s("rect", { x: g.x, y, width: g.w, height: BAR_H, rx: 1, class: "ghdg-gantt-ring-fill" }));
        } else {
          bar.appendChild(s("rect", { x: g.x + 1, y: y + 1, width: g.w - 2, height: BAR_H - 2, rx: 2, class: "ghdg-gantt-ring", "stroke-width": 2, fill: "none", "stroke-dasharray": r.estimated ? "4 2" : null }));
          bar.appendChild(s("rect", { x: g.x + 3, y: y + 3, width: g.w - 6, height: BAR_H - 6, rx: 1, class: "ghdg-gantt-fill", fill }));
          if (!r.estimated) appendIf(bar, edgeRect(g.x + 3, y + 3, g.w - 6, BAR_H - 6, 1));
        }
      } else {
        bar.appendChild(s("rect", { x: g.x, y, width: g.w, height: BAR_H, rx: 3, class: "ghdg-gantt-fill" + (r.estimated ? " ghdg-gantt-est-edge" : ""), fill, "data-box": "" }));
        if (!r.estimated) appendIf(bar, edgeRect(g.x, y, g.w, BAR_H, 3));
      }
      if (r.estimated && g.w >= EST_TEXT_W + 8) {
        bar.appendChild(s("text", { x: g.x + g.w / 2, y: y + 10.5, "text-anchor": "middle", class: "ghdg-gantt-est-text" }, "estimated"));
      }
      svg.appendChild(bar);
    }

    // --- Histogram ---
    if (showHist) {
      svg.appendChild(s("line", { x1: 0, y1: histTop, x2: W, y2: histTop, class: "ghdg-gantt-rule" }));
      const base = histTop + 8 + 16 + hist.maxCount * unitH;
      for (const iv of hist.intervals) {
        const x = X(iv.from);
        const w = Math.max(1, (iv.to - iv.from) * scale - 1);
        let cum = 0;
        for (const sr of hist.series) {
          const c = iv.counts[sr.key];
          if (!c) continue;
          const top = base - (cum + c) * unitH;
          const seg = s("g", { class: "ghdg-gantt-seg", "data-series": sr.key });
          seg.appendChild(s("title", {}, iv.titles[sr.key]));
          seg.appendChild(s("rect", { x, y: top, width: w, height: c * unitH - 1, class: "ghdg-gantt-fill", fill: fillFor(sr.key) }));
          const e = edgeRect(x, top, w, c * unitH - 1, 0);
          appendIf(seg, e);
          svg.appendChild(seg);
          cum += c;
        }
        if (w >= 14) svg.appendChild(s("text", { x: x + w / 2, y: base - iv.total * unitH - 4, "text-anchor": "middle", class: "ghdg-gantt-count" }, String(iv.total)));
      }
      svg.appendChild(s("line", { x1: x0, y1: base, x2: endX, y2: base, class: "ghdg-gantt-rule" }));
    }

    // --- Text layer: labels, Effort column, group headers, closed notes ---
    const col = (cls, text, top, left, width, extra) => {
      const e = h("div", { class: cls, text, ...extra });
      return abs(e, left, top, width, ROW_H);
    };
    inner.appendChild(abs(h("div", { class: "ghdg-gantt-col-title ghdg-gantt-col-issue", text: "Issue" }), 0, 0, dims.label, HEAD_H));
    inner.appendChild(abs(h("div", { class: "ghdg-gantt-col-title ghdg-gantt-col-effort", text: model.columnTitle, title: model.columnTitle }), dims.label, 0, dims.effort, HEAD_H));

    model.items.forEach((it, i) => {
      const top = HEAD_H + i * ROW_H;
      if (it.kind === "group") {
        inner.appendChild(col("ghdg-gantt-group", it.title, top, 0, dims.label, { title: it.title }));
        inner.appendChild(col("ghdg-gantt-group-sum", it.sumText, top, dims.label, dims.effort, { title: it.sumText }));
        return;
      }
      const r = it.row;
      const link = h("a", { class: "ghdg-gantt-link", href: r.url || null, target: "_blank", rel: "noopener noreferrer" });
      link.appendChild(h("span", { class: "ghdg-gantt-num", text: `#${r.number}` }));
      link.appendChild(h("span", { class: "ghdg-gantt-title", text: r.title }));
      const dot = h("span", { class: "ghdg-gantt-dot" });
      if (r.statusName) dot.style.background = PALETTE.paletteFor(r.statusColor, theme).fg;
      else dot.classList.add(r.closed ? "is-closed" : "is-open");
      const cls = "ghdg-gantt-label" + (r.critical ? " is-critical" : "") + (r.closed ? " is-closed" : "");
      const label = h("div", { class: cls, title: r.labelTitle, "data-id": String(r.id) }, dot, link);
      inner.appendChild(abs(label, 0, top, dims.label, ROW_H));
      const eff = col("ghdg-gantt-effort" + (r.critical ? " is-critical" : "") + (r.closed ? " is-closed" : ""), r.effortText, top, dims.label, dims.effort, { "data-id": String(r.id), title: r.effortText });
      inner.appendChild(eff);
      if (r.closed) inner.appendChild(abs(h("div", { class: "ghdg-gantt-note", text: r.note, title: r.noteTitle, "data-id": String(r.id) }), x0, top, plot, ROW_H));
    });

    inner.appendChild(col("ghdg-gantt-total-label", model.total.label, totalTop, 0, dims.label));
    inner.appendChild(col("ghdg-gantt-total-value", model.total.text, totalTop, dims.label, dims.effort, { title: model.total.text }));
    if (showHist) {
      const t = h("div", { class: "ghdg-gantt-hist-label" }, h("div", { class: "ghdg-gantt-hist-title", text: "Issues at once" }), h("div", { class: "ghdg-gantt-hist-sub", text: "open issues scheduled together, by Team" }));
      inner.appendChild(abs(t, 0, histTop + 8, cx - 8, histH - 8));
    }

    // --- Legend (HTML, wraps at the card's width) ---
    const legend = h("div", { class: "ghdg-gantt-legend" });
    for (const entry of model.legend) {
      const item = h("span", { class: "ghdg-gantt-legend-item", "data-legend": entry.kind });
      item.appendChild(legendSwatch(entry, fillFor, theme, id));
      item.appendChild(h("span", { text: entry.label }));
      legend.appendChild(item);
    }
    // The swatches reference the hatch and arrowhead defined once in the chart.
    root.appendChild(legend);

    if (opts && Number.isFinite(opts.scrollLeft)) scroll.scrollLeft = Math.min(opts.scrollLeft, Math.max(0, W - scroll.clientWidth));

    // A resize of the card (window, side panel) re-lays the chart out at the
    // new width; a width that did not change does nothing.
    if (typeof ResizeObserver === "function") {
      const seen = scroll.clientWidth;
      const ro = new ResizeObserver(() => {
        if (!body.isConnected || !scroll.isConnected) {
          // The body now shows something else (the node view, a status line): stop watching.
          ro.disconnect();
          if (observers.get(body) === ro) observers.delete(body);
          return;
        }
        if (scroll.clientWidth === seen) return;
        renderNow(body, model, theme, large, { scrollLeft: scroll.scrollLeft });
      });
      ro.observe(scroll);
      observers.set(body, ro);
    }
  }

  function render(body, model, theme, large, opts) {
    renderNow(body, model, theme, large, opts || {});
  }

  global.GHDG_GANTT = { render, ROW_H, HEAD_H, BAR_H };
})(typeof window !== "undefined" ? window : globalThis);
