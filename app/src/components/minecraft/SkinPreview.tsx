import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { t } from "../../i18n";
import "./skin-preview.css";

const S = 9; // screen px per skin texel
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

type Part = { c: [number, number, number]; w: number; h: number; d: number; u: number; v: number; inf: number };

// c = centre in texels (y down, 32 texels tall figure), u/v = box origin in the 64x64 skin.
function parts(slim: boolean): Part[] {
  const aw = slim ? 3 : 4;
  const ax = 4 + aw / 2;
  const pair = (c: Part["c"], w: number, h: number, d: number, b: [number, number], o: [number, number], inf = 0.25): Part[] => [
    { c, w, h, d, u: b[0], v: b[1], inf: 0 },
    { c, w, h, d, u: o[0], v: o[1], inf },
  ];
  return [
    ...pair([0, -12, 0], 8, 8, 8, [0, 0], [32, 0], 0.5),
    ...pair([0, -2, 0], 8, 12, 4, [16, 16], [16, 32]),
    ...pair([-ax, -2, 0], aw, 12, 4, [40, 16], [40, 32]),
    ...pair([ax, -2, 0], aw, 12, 4, [32, 48], [48, 48]),
    ...pair([-2, 10, 0], 4, 12, 4, [0, 16], [0, 32]),
    ...pair([2, 10, 0], 4, 12, 4, [16, 48], [0, 48]),
  ];
}

function Box({ p }: { p: Part }) {
  const { w, h, d, u, v, inf, c } = p;
  const face = (key: string, fw: number, fh: number, tx: number, ty: number, tf: string) => {
    const sx = ((fw + 2 * inf) / fw) * S;
    const sy = ((fh + 2 * inf) / fh) * S;
    return (
      <i
        key={key}
        className="skin-preview__face"
        style={{
          width: fw * sx,
          height: fh * sy,
          left: (-fw * sx) / 2,
          top: (-fh * sy) / 2,
          backgroundSize: `${64 * sx}px ${64 * sy}px`,
          backgroundPosition: `${-tx * sx}px ${-ty * sy}px`,
          transform: tf,
        }}
      />
    );
  };
  const z = (n: number) => `${(n / 2 + inf) * S}px`;
  // "right"/"left" are the character's own sides: right = -x (viewer's left), left = +x.
  return (
    <div className="skin-preview__part" style={{ transform: `translate3d(${c[0] * S}px,${c[1] * S}px,${c[2] * S}px)` }}>
      {face("f", w, h, u + d, v + d, `translateZ(${z(d)})`)}
      {face("k", w, h, u + 2 * d + w, v + d, `rotateY(180deg) translateZ(${z(d)})`)}
      {face("r", d, h, u, v + d, `rotateY(-90deg) translateZ(${z(w)})`)}
      {face("l", d, h, u + d + w, v + d, `rotateY(90deg) translateZ(${z(w)})`)}
      {face("t", w, d, u + d, v, `rotateX(90deg) translateZ(${z(h)})`)}
      {face("b", w, d, u + d + w, v, `rotateX(-90deg) translateZ(${z(h)}) rotateZ(180deg)`)}
    </div>
  );
}

export function SkinPreview({ src, slim }: { src: string; slim: boolean }) {
  const [ok, setOk] = useState<boolean | null>(null);
  const [angle, setAngle] = useState(25);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; a: number } | null>(null);

  useEffect(() => {
    setOk(null);
    if (!PNG.test(src)) {
      setOk(false);
      return;
    }
    const img = new Image();
    img.onload = () => setOk(img.naturalWidth === 64 && img.naturalHeight === 64);
    img.onerror = () => setOk(false);
    img.src = src;
    return () => {
      img.onload = img.onerror = null;
    };
  }, [src]);

  if (ok === false) {
    return (
      <div className="skin-preview skin-preview--bad" role="alert">
        {t("This skin must be a 64x64 PNG.")}
      </div>
    );
  }

  const end = () => {
    drag.current = null;
    setDragging(false);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, a: angle };
    setDragging(true);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setAngle(drag.current.a + (e.clientX - drag.current.x) * 0.8);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? -15 : e.key === "ArrowRight" ? 15 : 0;
    if (!step) return;
    e.preventDefault();
    setAngle((a) => a + step);
  };
  const deg = ((Math.round(angle) % 360) + 360) % 360;

  return (
    <div
      className={"skin-preview" + (dragging ? " skin-preview--drag" : "")}
      style={ok ? ({ "--skin": `url(${JSON.stringify(src)})` } as CSSProperties) : undefined}
      role="slider"
      tabIndex={0}
      aria-label={t("Skin preview rotation. Drag or use the left and right arrow keys.")}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={deg}
      aria-valuetext={`${deg}°`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={key}
    >
      {ok && (
        <div className="skin-preview__figure" aria-hidden="true" style={{ transform: `rotateX(-10deg) rotateY(${angle}deg)` }}>
          {parts(slim).map((p, i) => (
            <Box key={i} p={p} />
          ))}
        </div>
      )}
    </div>
  );
}
