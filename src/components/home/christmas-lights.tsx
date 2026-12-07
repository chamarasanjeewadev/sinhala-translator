// A string of lights across the top of the home hero in the Christmas season (page.tsx gates it).
const SWAG = 100; // one dip of the wire, three bulbs on it
const SWAGS = 32; // 3200 units wide at 1 unit per px: narrower screens crop the sides, none scale it up
const COLORS = ["#c82846", "#168250", "#f59e0b", "#7c3aed"]; // pricing's Christmas red and green, brand amber and violet

// The wire dips from y 4 to 18 in each swag (a quadratic with its control point at y 32).
const wire = "M0 4" + Array.from({ length: SWAGS }, (_, k) => ` Q${k * SWAG + 50} 32 ${(k + 1) * SWAG} 4`).join("");
const bulbs = Array.from({ length: SWAGS * 3 }, (_, i) => {
  const t = [0.25, 0.5, 0.75][i % 3];
  return { x: Math.floor(i / 3) * SWAG + t * SWAG, y: 4 + 56 * t * (1 - t), fill: COLORS[i % COLORS.length], delay: -((i * 0.7) % 2.4) };
});

export function ChristmasLights() {
  return (
    <svg className="hv-xmas-lights" viewBox={`0 0 ${SWAG * SWAGS} 40`} preserveAspectRatio="xMidYMin slice" aria-hidden focusable="false">
      <path d={wire} fill="none" stroke="#3b3752" strokeWidth={1.5} />
      {bulbs.map((b, i) => (
        <g key={i} transform={`translate(${b.x} ${b.y})`}>
          <rect x={-2.5} y={-1} width={5} height={5} rx={1} fill="#3b3752" />
          <ellipse className="hv-xmas-bulb" cy={10} rx={4.5} ry={7} fill={b.fill} style={{ animationDelay: `${b.delay}s` }} />
          <ellipse cx={-1.5} cy={7.5} rx={1.1} ry={2.2} fill="#fff" opacity={0.55} />
        </g>
      ))}
    </svg>
  );
}
