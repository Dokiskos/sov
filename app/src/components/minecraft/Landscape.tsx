import { useId } from "react";

const palettes = [
  ["#253969", "#fe9072", "#ffe497", "#bb5c5e", "#70394d", "#321f38", "#150f23"],
  ["#233365", "#7ae8d2", "#ecffe1", "#388f9d", "#23627d", "#17354e", "#0a1a2c"],
  ["#241e60", "#d49bf7", "#ffefd1", "#ab72c7", "#634592", "#322866", "#161339"],
  ["#052f59", "#7ab3ee", "#fff4dc", "#558ad4", "#335699", "#222d65", "#0c1033"],
];

/** A stable, local cover for profiles without a custom picture. */
export function Landscape({ seed }: { seed: string }) {
  const id = useId();
  const hash = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
  const [sky, light, sun, far, middle, near, front] = palettes[hash % palettes.length];
  const x = 168 + hash % 82;
  const random = (n: number) => Math.abs(Math.sin(n * 47 + hash) * 976.52) % 1;
  return <svg className="mc-landscape" viewBox="0 0 320 156" preserveAspectRatio="xMidYMid slice" shapeRendering="crispEdges">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor={sky} /><stop offset=".57" stopColor={light} /><stop offset="1" stopColor={middle} />
      </linearGradient>
      <path id={id + "pine"} d="M-1 0v-6h-6v-3h2v-3h2v-2h-2v-3h2v-4h2v-5h2v5h2v4h2v3h-2v2h2v3h2v3H1v6Z" />
    </defs>
    <rect width="320" height="156" fill={`url(#${id})`} />
    <rect x={x-12} y="45" width="24" height="24" fill={sun} />
    <rect x={x-19} y="38" width="38" height="38" fill={sun} opacity=".13" />
    {Array.from({length: 36}, (_, i) => <rect key={i} x={Math.floor(random(i)*320)} y={Math.floor(random(i+37)*64)}
      width={i%4 ? 1 : 35} height={i%4 ? 1 : 3} fill={sun} opacity={i%4 ? .75 : .23} />)}
    {[far, middle, near, front].map((fill, layer) => {
      const points = Array.from({length: 81}, (_, i) => {
        const edge = Math.abs(i-43)/43;
        return Math.floor((85 + layer*16 - edge*(30+layer*5) + Math.sin(i/6+layer+hash)*8 + random(i+layer)*6)/3)*3;
      });
      return <g key={fill} fill={fill}>
        <path d={"M0 156" + points.map((y,i) => "V"+y+"H"+(i*4+4)).join("")+"V156Z"} />
        {layer >= 2 && points.map((y, i) => (i < 29 || i > 57) && i%3 === 0 &&
          <use key={i} href={"#"+id+"pine"} transform={`translate(${i*4} ${y+4}) scale(${(.4+random(i+layer))*(layer-1)})`} />)}
      </g>;
    })}
  </svg>;
}
