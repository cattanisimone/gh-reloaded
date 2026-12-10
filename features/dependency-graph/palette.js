// content/palette.js — the one table that turns a GitHub single-select option
// colour into the colours the dependency graph draws: the node view's Status
// and Business Value and the Gantt's Team colours all read it, so nothing is
// copied. Pure data and one lookup, kept out of content.js so the unit tests
// (and the Gantt model, which is theme-free) can load it on its own.

(function (global) {
  // Approximating the actual pastel pill colors GitHub's own Projects board
  // renders for each single-select option color, not the punchier Primer
  // "text" scale (which reads fine as text but is too loud as a fill).
  // Colors come back as e.g. "BLUE"/"blue" depending on the API (GraphQL vs
  // REST) — always upper-cased before lookup.
  const STATUS_PALETTE = {
    light: {
      GRAY: { fg: "#6e7781", bg: "#eef0f2" },
      BLUE: { fg: "#1f6feb", bg: "#ddf4ff" },
      GREEN: { fg: "#2da44e", bg: "#dafbe1" },
      YELLOW: { fg: "#d4a72c", bg: "#fff8c5" },
      ORANGE: { fg: "#e16f24", bg: "#fff1e5" },
      RED: { fg: "#d1242f", bg: "#ffebe9" },
      PINK: { fg: "#c66eaf", bg: "#ffeff7" },
      PURPLE: { fg: "#8250df", bg: "#fbefff" },
    },
    dark: {
      GRAY: { fg: "#9198a1", bg: "rgba(145,152,161,.16)" },
      BLUE: { fg: "#4493f8", bg: "rgba(68,147,248,.16)" },
      GREEN: { fg: "#57ab5a", bg: "rgba(87,171,90,.16)" },
      YELLOW: { fg: "#daaa3f", bg: "rgba(218,170,63,.18)" },
      ORANGE: { fg: "#e0823d", bg: "rgba(224,130,61,.16)" },
      RED: { fg: "#e5534b", bg: "rgba(229,83,75,.16)" },
      PINK: { fg: "#e078b3", bg: "rgba(224,120,179,.16)" },
      PURPLE: { fg: "#a371f7", bg: "rgba(163,113,247,.16)" },
    },
  };

  function paletteFor(colorName, theme) {
    const t = STATUS_PALETTE[theme] || STATUS_PALETTE.light;
    return t[String(colorName || "GRAY").toUpperCase()] || t.GRAY;
  }

  // GitHub's eight single-select option colours.
  const COLOR_NAMES = Object.keys(STATUS_PALETTE.light);

  // What a Team gets in the Gantt when its option colour is missing, unknown
  // or already taken by an earlier Team: the hues farthest from the critical
  // path's orange first, ORANGE and RED last among the colours, the neutral
  // GRAY last of all (it belongs to "No team").
  const FALLBACK_ORDER = ["BLUE", "PURPLE", "GREEN", "PINK", "YELLOW", "RED", "ORANGE", "GRAY"];

  global.GHDG_PALETTE = { STATUS_PALETTE, paletteFor, COLOR_NAMES, FALLBACK_ORDER };
})(typeof window !== "undefined" ? window : globalThis);
