import type { OverSummary } from '../shared/cricket.ts';

interface OverChartsProps {
  overs: OverSummary[];
}

export function OverCharts({ overs }: OverChartsProps) {
  if (!overs || overs.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-sm text-[#A9B7C7]">
        Over-by-over chart appears as deliveries are bowled.
      </div>
    );
  }

  const maxRuns = Math.max(12, ...overs.map((o) => o.runs));
  const cumulative = overs.reduce<Array<{ over: number; total: number; wickets: number }>>(
    (acc, o) => {
      const prev = acc.length > 0 ? acc[acc.length - 1].total : 0;
      acc.push({ over: o.over, total: prev + o.runs, wickets: o.wickets });
      return acc;
    },
    [],
  );
  const maxCum = Math.max(20, cumulative[cumulative.length - 1]?.total ?? 20);

  const w = 520;
  const h = 156;
  const padL = 30;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const slot = innerW / Math.max(overs.length, 6);
  const barW = Math.min(28, Math.max(8, slot * 0.62));

  const wormPoints = cumulative
    .map((pt, i) => {
      const x = padL + (cumulative.length === 1 ? innerW / 2 : (i / (cumulative.length - 1)) * innerW);
      const y = padT + innerH - (pt.total / maxCum) * innerH;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <div className="mb-2 flex items-center justify-between text-xs text-[#A9B7C7]">
          <span className="font-medium text-[#F7FAFC]">Manhattan — Runs per over</span>
          <span>Red dot = wicket</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full" role="img" aria-label="Manhattan chart of runs per over">
          {[0, 0.5, 1].map((f) => {
            const y = padT + innerH * (1 - f);
            const val = Math.round(maxRuns * f);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(169,183,199,0.12)" strokeDasharray="3 4" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#A9B7C7" className="font-mono-data">
                  {val}
                </text>
              </g>
            );
          })}
          {overs.map((o, i) => {
            const barH = Math.max(3, (o.runs / maxRuns) * innerH);
            const x = padL + i * slot + (slot - barW) / 2;
            const y = padT + innerH - barH;
            const fill = o.runs >= 11 ? '#B7F34A' : o.runs >= 6 ? '#16C7B7' : '#3B556F';
            return (
              <g key={o.over}>
                <rect x={x} y={y} width={barW} height={barH} rx="3" fill={fill} />
                {o.wickets > 0 && (
                  <circle cx={x + barW / 2} cy={Math.max(8, y - 6)} r="4" fill="#FF4757" />
                )}
                <text x={x + barW / 2} y={h - 8} textAnchor="middle" fontSize="10" fill="#A9B7C7" className="font-mono-data">
                  {o.over}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-xs text-[#A9B7C7]">
          <span className="font-medium text-[#F7FAFC]">Worm — Cumulative score</span>
          <span className="font-mono-data text-[#B7F34A]">{cumulative[cumulative.length - 1]?.total ?? 0} runs</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full" role="img" aria-label="Worm chart of cumulative runs">
          {[0, 0.5, 1].map((f) => {
            const y = padT + innerH * (1 - f);
            const val = Math.round(maxCum * f);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(169,183,199,0.12)" strokeDasharray="3 4" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#A9B7C7" className="font-mono-data">
                  {val}
                </text>
              </g>
            );
          })}
          {cumulative.length > 1 && (
            <polyline
              fill="none"
              stroke="#16C7B7"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={wormPoints}
            />
          )}
          {cumulative.map((pt, i) => {
            const x = padL + (cumulative.length === 1 ? innerW / 2 : (i / (cumulative.length - 1)) * innerW);
            const y = padT + innerH - (pt.total / maxCum) * innerH;
            return (
              <g key={pt.over}>
                <circle
                  cx={x}
                  cy={y}
                  r={pt.wickets > 0 ? 5 : 3}
                  fill={pt.wickets > 0 ? '#FF4757' : '#B7F34A'}
                />
                <text x={x} y={h - 8} textAnchor="middle" fontSize="10" fill="#A9B7C7" className="font-mono-data">
                  {pt.over}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
