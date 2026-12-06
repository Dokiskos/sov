// Our own chess piece drawings (45×45). Colors come from CSS (.pc.w / .pc.b) so themes can tint them.
import type { ReactElement } from "react";
import type { Color, Kind } from "./rules";

const BASE = <rect x="10" y="35" width="25" height="5" rx="2.5" />;

const SHAPES: Record<Kind, ReactElement> = {
  p: (
    <>
      {BASE}
      <path d="M17 34c0-5 1.6-8.4 3.6-10.6h3.8C26.4 25.6 28 29 28 34z" />
      <rect x="16.5" y="21" width="12" height="3" rx="1.5" />
      <circle cx="22.5" cy="15" r="5.6" />
    </>
  ),
  r: (
    <>
      {BASE}
      <rect x="12.5" y="31" width="20" height="4" rx="1.2" />
      <path d="M15.5 31l1.2-12h11.6l1.2 12z" />
      <rect x="13.5" y="16.5" width="18" height="3" rx="1" />
      <path d="M13.5 17V9.5h3.6v3h3.4v-3h4v3h3.4v-3h3.6V17z" />
    </>
  ),
  n: (
    <>
      {BASE}
      <path d="M13.5 35c-.4-4.6 1.8-8.2 5.4-11.4 1.3-1.2 1.2-2.7-.4-2.4l-5.2 2.6c-1.9.9-3.8-.4-3.6-2.4.3-4.5 2.2-8.4 5.3-10.6l-.5-4.3 2.6 2 1.6-3.3 1.6 3.4C27 9.3 31.7 14 31.9 21.3c.2 5-1.1 9.4-1 13.7z" />
      <circle className="eye" cx="17.6" cy="14.6" r="1.3" />
      <path className="line" d="M22.5 11.5c3.5 1.8 5.6 5 6.3 9.3" />
    </>
  ),
  b: (
    <>
      {BASE}
      <path d="M14 35c.4-2.6 1.6-4.3 2.9-5h11.2c1.3.7 2.5 2.4 2.9 5z" />
      <path d="M16.2 30.2c-1.9-6.6.6-13 6.3-18.2 5.7 5.2 8.2 11.6 6.3 18.2z" />
      <path className="line" d="M25.6 16.8l-5 6" />
      <circle cx="22.5" cy="10.2" r="2.6" />
    </>
  ),
  q: (
    <>
      {BASE}
      <path d="M14 35c.3-4.5 1.8-8.6 4-11.5h9c2.2 2.9 3.7 7 4 11.5z" />
      <path d="M12.5 23.5L14.6 13l4.4 7 3.5-9.4L26 20l4.4-7 2.1 10.5z" />
      <circle cx="14.4" cy="11.6" r="2" />
      <circle cx="22.5" cy="9" r="2" />
      <circle cx="30.6" cy="11.6" r="2" />
    </>
  ),
  k: (
    <>
      {BASE}
      <path d="M14 35c.3-4.6 1.9-8.8 4.2-11.6h8.6c2.3 2.8 3.9 7 4.2 11.6z" />
      <path d="M15.5 23.5c-2.6-3.4-1.4-7.6 2.2-8.3 2.3-.4 3.9.8 4.8 2.6.9-1.8 2.5-3 4.8-2.6 3.6.7 4.8 4.9 2.2 8.3z" />
      <path d="M21.2 13.5V10h-2.6V7.6h2.6V5h2.6v2.6h2.6V10h-2.6v3.5z" />
    </>
  ),
};

export function PieceSvg({ c, k, className = "" }: { c: Color; k: Kind; className?: string }) {
  return (
    <svg className={`pc ${c} ${className}`} viewBox="6 3 33 39" aria-hidden>
      {SHAPES[k]}
    </svg>
  );
}
