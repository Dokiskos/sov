import { useId } from "react";
import type { ServerKind } from "../../api";

/** Original pixel-art night landscape; colors come from the theme through CSS (servers.css). */
const RIDGES: [string, number[]][] = [
  ["sa-far", [34, 30, 24, 20, 26, 22, 14, 18, 26, 30, 24, 16, 10, 16, 24, 30, 26, 20, 24, 32]],
  ["sa-mid", [48, 44, 48, 40, 34, 40, 46, 38, 30, 36, 44, 48, 42, 36, 40, 46, 42, 36, 40, 46]],
  ["sa-near", [60, 58, 54, 58, 62, 56, 50, 54, 60, 62, 56, 52, 56, 60, 58, 54, 58, 62, 60, 58]],
];
const STARS = [[12, 8], [30, 20], [52, 6], [74, 24], [96, 12], [118, 30], [140, 8], [160, 22], [182, 10], [206, 26], [226, 6], [244, 18], [262, 32], [284, 12], [304, 26]];

/** Stepped (pixel) ridge: every column is 16 units wide, heights are snapped to a 4-unit grid. */
const ridge = (h: number[]) => `M0 80${h.map((y, i) => `V${y}H${(i + 1) * 16}`).join("")}V80Z`;

export function ServerScape({ className = "" }: { className?: string }) {
  const id = useId();
  return (
    <svg className={`sa ${className}`} viewBox="0 0 320 80" preserveAspectRatio="xMaxYMax slice" shapeRendering="crispEdges" aria-hidden focusable="false">
      <defs>
        <linearGradient id={id + "g"} x2="0" y2="1">
          <stop className="sa-g0" />
          <stop className="sa-g1" offset="1" />
        </linearGradient>
        <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse">
          <path className="sa-dither" d="M0 0h4v4H0zM4 4h4v4H4z" />
        </pattern>
      </defs>
      <rect width="320" height="80" fill={`url(#${id}g)`} />
      <rect width="320" height="80" fill={`url(#${id})`} opacity=".5" />
      {STARS.map(([x, y], i) => <rect key={i} className="sa-star" x={x} y={y} width={i % 3 ? 2 : 4} height={i % 3 ? 2 : 4} opacity={0.4 + (i % 4) * 0.15} />)}
      <g className="sa-moon">
        <rect x="236" y="10" width="24" height="24" />
        <path className="sa-bite" d="M248 10h12v8h-4v8h-8z" />
        <rect className="sa-glow" x="228" y="2" width="40" height="40" />
      </g>
      <path className="sa-peak" d="M150 80V50h6v-8h6v-8h8v-8h8v8h8v8h6v8h6v30Z" />
      <path className="sa-snow" d="M170 26h8v8h-8zM164 34h6v4h-6zM178 34h6v4h-6z" />
      {RIDGES.map(([c, h]) => <path key={c} className={c} d={ridge(h)} />)}
      {/* pines on the near ridge */}
      {[18, 44, 70, 104, 200, 226, 262, 292].map((x, i) => (
        <path key={x} className="sa-pine" transform={`translate(${x} ${64 - (i % 3) * 2})`} d="M0 16V12h-6V8h4V4h4V0h2v4h4v4h4v4H2v4Z" />
      ))}
    </svg>
  );
}

/** Per-kind mark for a server: a small hand-drawn pixel glyph on a tinted tile. */
const GLYPHS: Record<ServerKind, string> = {
  // grass block
  vanilla: "M2 6h12v8H2zM2 6V4h12v2z",
  // weave
  fabric: "M3 3h4v4H3zM9 3h4v4H9zM6 6h4v4H6zM3 9h4v4H3zM9 9h4v4H9z",
  // anvil
  forge: "M2 4h12v4h-3v2h2v3H3v-3h2V8H2z",
  // neoforge: chevron stack
  neo_forge: "M2 3h4l2 3 2-3h4l-4 5 4 5h-4l-2-3-2 3H2l4-5z",
  // paper: sheet with a folded corner
  paper: "M3 2h7l3 3v9H3zM10 2v3h3",
};

export function ServerIcon({ kind, size = 40 }: { kind: ServerKind; size?: number }) {
  return (
    <span className={`srv-icon srv-kind-${kind}`} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false">
        <path d={GLYPHS[kind]} />
      </svg>
    </span>
  );
}

/** Game switcher marks: a block for Minecraft, a tree-and-sun for Terraria. */
export function GameIcon({ game }: { game: "minecraft" | "terraria" }) {
  return (
    <svg className="srv-game-ic" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden focusable="false">
      {game === "minecraft" ? (
        <path d="M2 5l6-3 6 3v7l-6 3-6-3zM8 8v6M2 5l6 3 6-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="miter" />
      ) : (
        <path d="M7 1h2v3h3v2h-2v2h3v2h-3v2H9v3H7v-3H5v-2H2V8h3V6H3V4h4z" fill="currentColor" />
      )}
    </svg>
  );
}
