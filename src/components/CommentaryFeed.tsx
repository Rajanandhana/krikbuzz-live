import { useState } from 'react';
import { ballBadgeLabel, type BallRecord } from '../shared/cricket.ts';

interface CommentaryFeedProps {
  balls: BallRecord[];
  compact?: boolean;
}

type FilterKey = 'all' | 'boundaries' | 'wickets' | 'extras';

function badgeStyle(ball: BallRecord): string {
  if (ball.isWicket) return 'bg-[#FF4757] text-white';
  if (ball.runsBatter === 6) return 'bg-[#B7F34A] text-[#071426]';
  if (ball.runsBatter === 4) return 'bg-[#16C7B7] text-[#071426]';
  if (ball.extraType) return 'bg-[#FF9F43] text-[#071426]';
  if (ball.totalRuns === 0) return 'bg-white/10 text-[#A9B7C7]';
  return 'bg-[#1A334D] text-[#F7FAFC]';
}

export function CommentaryFeed({ balls, compact = false }: CommentaryFeedProps) {
  const [filter, setFilter] = useState<FilterKey>('all');

  const ordered = [...balls]
    .sort((a, b) => b.seq - a.seq)
    .filter((b) => {
      if (filter === 'boundaries') return b.runsBatter === 4 || b.runsBatter === 6;
      if (filter === 'wickets') return b.isWicket;
      if (filter === 'extras') return Boolean(b.extraType);
      return true;
    });

  const shown = compact ? ordered.slice(0, 14) : ordered;

  return (
    <div className="kb-surface rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <h2 className="font-display text-2xl font-bold tracking-tight text-[#F7FAFC]">
          Ball-by-Ball Commentary
        </h2>

        <div className="flex items-center gap-1 rounded-lg bg-[#071426] p-1">
          {([
            ['all', 'All'],
            ['boundaries', '4s & 6s'],
            ['wickets', 'Wickets'],
            ['extras', 'Extras'],
          ] as Array<[FilterKey, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-[#122438] text-[#B7F34A]'
                  : 'text-[#A9B7C7] hover:text-[#F7FAFC]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="py-12 text-center text-sm text-[#A9B7C7]">
          No deliveries match this filter yet.
        </div>
      ) : (
        <ol className="divide-y divide-white/5" aria-live="polite">
          {shown.map((ball) => (
            <li
              key={ball.seq}
              className="animate-ball-in flex items-start gap-4 py-3.5"
            >
              <div className="flex shrink-0 flex-col items-center">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-lg font-mono-data text-xs font-bold ${badgeStyle(ball)}`}
                >
                  {ballBadgeLabel(ball)}
                </span>
                <span className="mt-1 font-mono-data text-[11px] text-[#A9B7C7]">
                  {ball.over}.{ball.ballInOver}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#A9B7C7]">
                  <span className="font-semibold text-[#F7FAFC]">
                    {ball.bowler} to {ball.batter}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {ball.isWicket
                      ? `OUT (${ball.wicketType || 'wicket'})`
                      : ball.extraType
                        ? `${ball.extraType} (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'})`
                        : `${ball.runsBatter} run${ball.runsBatter === 1 ? '' : 's'}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-data text-[11px]">seq #{ball.seq}</span>
                </div>
                <p className="mt-1 text-sm leading-relaxed text-[#E4ECF3]">
                  {ball.commentary || 'Live commentary incoming...'}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
