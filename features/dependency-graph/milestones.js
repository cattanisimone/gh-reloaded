// features/dependency-graph/milestones.js — the pure side of "Milestone boxes":
// whether the control is offered and active, which band each card belongs to,
// the text of a box label and the rectangle of each box.
//
// No DOM here, so the unit tests load it on their own. The bands follow the
// order of the Gantt's milestone groups (due date, then title), and the label
// text and its date format live only in this file.

(function (global) {
  const EN = "en";
  const cmpText = (a, b) => String(a).localeCompare(String(b), EN);

  // A card the boxes can draw: a sub-issue (never an external card) that has a
  // milestone with a title.
  const hasMilestone = (n) => !n.external && !!n.milestone && n.milestone.title != null;

  // The control is offered when at least one sub-issue of the graph has a milestone.
  function isOffered(graph) {
    return !!graph && Array.isArray(graph.nodes) && graph.nodes.some(hasMilestone);
  }

  // The boxes are drawn only when the saved value is true AND the control is
  // offered: a saved `true` with no milestone anywhere renders today's graph.
  function isActive(saved, graph) {
    return saved === true && isOffered(graph);
  }

  // Milestones of `nodes` in the Gantt's group order, and the band index of
  // every card id (as a string); a band's `ids` keep the ids as given. Cards without a milestone and external cards
  // share the last band, `last`, which has no box.
  function bandsOf(nodes) {
    const map = new Map();
    for (const n of nodes) {
      if (!hasMilestone(n)) continue;
      const m = n.milestone;
      const key = `m:${m.id}`;
      if (!map.has(key)) map.set(key, { key, title: m.title, dueOn: m.dueOn || null, ids: [] });
      map.get(key).ids.push(n.id);
    }
    const bands = [...map.values()].sort((a, b) => {
      if (!!a.dueOn !== !!b.dueOn) return a.dueOn ? -1 : 1;
      if (a.dueOn && b.dueOn && a.dueOn !== b.dueOn) return a.dueOn < b.dueOn ? -1 : 1;
      return cmpText(a.title, b.title);
    });
    const last = bands.length;
    const bandOf = new Map();
    for (const n of nodes) bandOf.set(String(n.id), last);
    bands.forEach((b, i) => b.ids.forEach((id) => bandOf.set(String(id), i)));
    return { bands, bandOf, last };
  }

  // "Jan 20, 2027", read in UTC: GitHub sends the due date as a UTC timestamp
  // of the day, and a local time zone could shift it by one.
  const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  function dueText(dueOn) {
    if (!dueOn) return null;
    const d = new Date(dueOn);
    return isNaN(d.getTime()) ? null : DATE.format(d);
  }

  // { title, due } of a label; `text` is the whole of it ("Title · due Jan 20, 2027").
  function labelOf(m) {
    const due = dueText(m.dueOn);
    return { title: m.title, due: due ? `due ${due}` : null, text: due ? `${m.title} · due ${due}` : m.title };
  }

  // The box of every milestone band that has at least one card, from the
  // result of layout() called with the bands: x and width from the cards'
  // columns, y and height from their rows.
  function boxesOf(result, info, dims) {
    const out = [];
    for (const stripe of result.stripes || []) {
      const band = info.bands[stripe.band];
      if (!band) continue; // the last band has no box
      const xs = band.ids.map((id) => result.positions.get(id)).filter(Boolean);
      if (!xs.length) continue;
      const left = Math.min(...xs.map((p) => p.x)) - dims.BOX_PAD;
      const right = Math.max(...xs.map((p) => p.x)) + dims.NODE_W + dims.BOX_PAD;
      // The box hugs its cards (a header strip above the first row, a padding below the last), inside the
      // stripe the layout reserved: a lane that shares the stripe with them can sit above or below the box.
      const top = Math.round((Math.min(...xs.map((p) => p.y)) - dims.BOX_HEAD) * 100) / 100;
      const bottom = Math.round((Math.max(...xs.map((p) => p.y)) + dims.NODE_H + dims.BOX_PAD) * 100) / 100;
      out.push({ key: band.key, ids: band.ids, label: labelOf(band), x: left, y: top, w: right - left, h: Math.round((bottom - top) * 100) / 100, stripe });
    }
    return out;
  }

  // The order the arrows are drawn in. Off: the order they came in, untouched.
  // On: the critical ones last (drawn on top), each group in its incoming order.
  function drawOrder(edges, boxesOn) {
    if (!boxesOn) return edges;
    return [...edges.filter((e) => !e.critical), ...edges.filter((e) => e.critical)];
  }

  global.GHDG_MILESTONES = { isOffered, isActive, bandsOf, labelOf, boxesOf, drawOrder };
})(typeof window !== "undefined" ? window : globalThis);
