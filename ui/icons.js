"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";

const PATHS = Object.freeze({
  overview: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"],
  identity: ["M4 5h16v14H4z", "M8 9h4v4H8z", "M14 10h4", "M14 14h4", "M8 16h10"],
  diagnostics: ["M3 12h4l2-6 4 12 2-6h6"],
  privacy: ["M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z", "M9 12l2 2 4-4"],
  history: ["M12 7v5l3 2", "M4 12a8 8 0 1 0 2.3-5.7", "M4 4v5h5"],
  tools: ["M5 7h14", "M5 12h14", "M5 17h14", "M9 5v4", "M15 10v4", "M9 15v4"],
  settings: [
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    "M19 13.5v-3l-2-.6-.7-1.7 1-1.9-2.1-2.1-1.9 1-1.7-.7L11 2.5H8l-.6 2-1.7.7-1.9-1-2.1 2.1 1 1.9-.7 1.7-2 .6v3l2 .6.7 1.7-1 1.9 2.1 2.1 1.9-1 1.7.7.6 2h3l.6-2 1.7-.7 1.9 1 2.1-2.1-1-1.9.7-1.7z"
  ],
  copy: ["M9 9h10v11H9z", "M5 15H4V4h10v1"],
  check: ["M4 12l5 5L20 6"],
  alert: ["M12 4l9 16H3z", "M12 9v5", "M12 17h.01"],
  refresh: ["M20 11a8 8 0 0 0-14-4L4 9", "M4 4v5h5", "M4 13a8 8 0 0 0 14 4l2-2", "M20 20v-5h-5"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5H5V6h5"]
});

export function createIcon(name, { size = 18, label = null, className = "" } = {}) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", label ? "false" : "true");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  }
  if (className) svg.setAttribute("class", className);

  for (const d of PATHS[name] ?? PATHS.overview) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

export const NAV_ICONS = Object.freeze({
  overview: "overview",
  identity: "identity",
  diagnostics: "diagnostics",
  privacy: "privacy",
  history: "history",
  tools: "tools",
  settings: "settings"
});
