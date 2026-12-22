import { Trophy } from 'lucide-react';
import type { LeaderboardRow } from '../hooks/useMatchSocket.ts';

interface LeaderboardPanelProps {
  entries: LeaderboardRow[];
  loading: boolean;
  currentUserId?: number;
}

export function LeaderboardPanel({ entries, loading, currentUserId }: LeaderboardPanelProps) {
  return (
    <div className="kb-surface rounded-2xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-bold tracking-tight text-[#F7FAFC]">
            Live Leaderboard
          </h2>
          <p className="mt-1 text-xs text-[#A9B7C7]">
            Ranked by total points · Tie-breaker: exact hits, then fewer predictions
          </p>
        </div>
        <Trophy className="h-6 w-6 text-[#FF9F43]" aria-hidden="true" />
      </div>

      {loading ? (
        <div className="mt-5 space-y-2.5">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-14 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="mt-6 rounded-xl border border-white/10 bg-[#071426]/60 px-6 py-12 text-center">
          <p className="font-medium text-[#F7FAFC]">No predictions scored yet</p>
          <p className="mt-1 text-xs text-[#A9B7C7]">
            Submit an upcoming over prediction to take the top spot on the live rankings.
          </p>
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-[#A9B7C7]">
                <th className="py-2.5 pr-4 font-medium">Rank</th>
                <th className="py-2.5 pr-4 font-medium">Fan</th>
                <th className="py-2.5 pr-4 text-right font-medium">Picks</th>
                <th className="py-2.5 pr-4 text-right font-medium">Exact</th>
                <th className="py-2.5 pr-4 text-right font-medium">Accuracy</th>
                <th className="py-2.5 pr-4 font-medium">Recent</th>
                <th className="py-2.5 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {entries.map((row) => {
                const isMe = currentUserId === row.userId;
                return (
                  <tr
                    key={row.userId}
                    className={isMe ? 'bg-[#B7F34A]/8' : 'hover:bg-white/[0.02]'}
                  >
                    <td className="py-3.5 pr-4 font-mono-data font-bold text-[#F7FAFC]">
                      <span
                        className={
                          row.rank === 1
                            ? 'text-[#B7F34A]'
                            : row.rank === 2
                              ? 'text-[#16C7B7]'
                              : row.rank === 3
                                ? 'text-[#FF9F43]'
                                : 'text-[#A9B7C7]'
                        }
                      >
                        #{row.rank}
                      </span>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-3">
                        {row.avatarUrl ? (
                          <img
                            src={row.avatarUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-8 w-8 rounded-full object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#16C7B7]/20 text-xs font-bold text-[#16C7B7]">
                            {row.name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <span className="font-medium text-[#F7FAFC]">
                          {row.name}
                          {isMe && <span className="ml-2 text-xs text-[#B7F34A]">(You)</span>}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 pr-4 text-right font-mono-data text-[#A9B7C7]">
                      {row.predictionsMade}
                    </td>
                    <td className="py-3.5 pr-4 text-right font-mono-data text-[#F7FAFC]">
                      {row.exactCount}
                    </td>
                    <td className="py-3.5 pr-4 text-right font-mono-data text-[#A9B7C7]">
                      {row.accuracy}%
                    </td>
                    <td className="py-3.5 pr-4 font-mono-data text-xs text-[#A9B7C7]">
                      {row.recentPoints.length > 0 ? row.recentPoints.join(' · ') : '—'}
                    </td>
                    <td className="py-3.5 text-right font-mono-data text-base font-bold text-[#B7F34A]">
                      {row.totalPoints}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
