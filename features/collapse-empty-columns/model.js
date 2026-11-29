// features/collapse-empty-columns/model.js — pure rules of "Collapse empty
// board columns": how a column's count is read, how the frames of a board
// are grouped into columns (header frame plus lane frames on a grouped
// board), and which columns are strips right now. No DOM, no chrome.*:
// unit-tested through globalThis.GHCE_MODEL.

(function () {
  // The header's count pill: "0", "12", "1,204" or, with a column limit,
  // "0 / 5". Anything else (a field sum such as "Effort: 3", an abbreviated
  // "1k", empty text, a missing pill) is not a count we can trust: null.
  function parseCount(text) {
    const m = /^(\d[\d,]*)(?:\s*\/\s*\d[\d,]*)?$/.exec(String(text ?? "").trim());
    return m ? Number(m[1].replace(/,/g, "")) : null;
  }

  // frames: [{ key, heading: boolean, countText: string|null, cards: number }]
  // in document order. A frame with a heading is the column's header frame;
  // on a grouped board the other frames of the same key are lane frames.
  // Returns the board's columns in first-seen order.
  function columnsFromFrames(frames) {
    const byKey = new Map();
    let laneFrames = 0;
    for (const f of frames || []) {
      if (!f || !f.key) continue;
      let c = byKey.get(f.key);
      if (!c) {
        c = { key: f.key, count: null, cards: 0, headers: 0, lanes: 0 };
        byKey.set(f.key, c);
      }
      c.cards += Number(f.cards) || 0;
      if (f.heading) {
        c.headers += 1;
        const n = parseCount(f.countText);
        if (c.count === null && n !== null) c.count = n;
      } else {
        c.lanes += 1;
        laneFrames += 1;
      }
    }
    const columns = [...byKey.values()];
    // Lane frames but not one readable header count: the structure is not
    // understood, so nothing on this board may collapse.
    const readable = !(laneFrames > 0 && !columns.some((c) => c.count !== null));
    return { columns, readable };
  }

  const isEmpty = (c) => c.count === 0 && c.cards === 0;

  // The columns that are strips right now.
  //   board       the result of columnsFromFrames
  //   userOpened  Set of keys the user opened (click, Enter, Space)
  //   dragOpened  Set of keys opened by a drag hover or by a keyboard move
  //   dragging    a drag or a keyboard move is active
  //   pending     Map key -> due (ms timestamp, or null while it is not
  //               known yet) of columns that were open and have just become
  //               empty: they stay open during a drag, under the pointer and
  //               until `due`
  //   now         ms timestamp
  function decide({ board, userOpened, dragOpened, dragging, pending, now }) {
    const out = new Set();
    if (!board || !board.readable) return out;
    const { columns } = board;
    // Every rendered column is empty: collapsing all of them would leave a
    // board of strips and no way in, so nothing collapses.
    if (!columns.some((c) => !isEmpty(c))) return out;
    for (const c of columns) {
      if (!isEmpty(c)) continue;
      if (userOpened?.has(c.key) || dragOpened?.has(c.key)) continue;
      const p = pending?.get(c.key);
      if (p !== undefined && (dragging || p === null || now < p)) continue;
      out.add(c.key);
    }
    return out;
  }

  // The accessible name of a strip button.
  const buttonLabel = (title) => `${String(title || "").trim()}, 0 items. Expand column`;

  globalThis.GHCE_MODEL = { parseCount, columnsFromFrames, decide, isEmpty, buttonLabel };
})();
