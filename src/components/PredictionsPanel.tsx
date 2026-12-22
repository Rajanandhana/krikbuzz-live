import { useState } from 'react';
import { Lock, CheckCircle2, Loader2, Target } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { PREDICTION_BUCKETS, type PredictionBucket } from '../shared/cricket.ts';
import type { AuthUser, PredictionItem } from './types.ts';

interface PredictionsPanelProps {
  matchId: string;
  currentInnings: number;
  currentOver: number;
  openPredictionOver: number;
  predictions: PredictionItem[];
  loading: boolean;
  user: AuthUser | null;
  onRequireSignIn: () => void;
  onPredicted: (pred: PredictionItem) => void;
}

const BUCKET_META: Record<PredictionBucket, { label: string; hint: string }> = {
  '0-5': { label: '0–5 runs', hint: 'Tight bowling over' },
  '6-10': { label: '6–10 runs', hint: 'Balanced scoring over' },
  '11+': { label: '11+ runs', hint: 'Big hitting over' },
};

export function PredictionsPanel({
  matchId,
  currentInnings,
  currentOver,
  openPredictionOver,
  predictions,
  loading,
  user,
  onRequireSignIn,
  onPredicted,
}: PredictionsPanelProps) {
  const [targetOver, setTargetOver] = useState<number>(openPredictionOver);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const effectiveTargetOver = Math.max(openPredictionOver, targetOver);
  const alreadyPicked = predictions.find(
    (p) => p.innings === currentInnings && p.over === effectiveTargetOver,
  );

  const submitPrediction = async () => {
    if (!user) {
      onRequireSignIn();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ prediction: PredictionItem }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions`,
        {
          method: 'POST',
          requireAuth: true,
          body: JSON.stringify({
            innings: currentInnings,
            over: effectiveTargetOver,
            bucket: selectedBucket,
          }),
        },
      );
      onPredicted(res.prediction);
      setFeedback({
        tone: 'ok',
        text: `Locked in "${selectedBucket}" for innings ${currentInnings}, over ${effectiveTargetOver}.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="kb-surface rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-[#F7FAFC]">
              Next-Over Prediction
            </h2>
            <p className="mt-1 text-sm text-[#A9B7C7]">
              Current over: <span className="font-mono-data text-[#F7FAFC]">{currentOver}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              Exact bucket: <span className="font-mono-data text-[#B7F34A]">10 pts</span>
              <span className="mx-2" aria-hidden="true">·</span>
              Adjacent: <span className="font-mono-data text-[#16C7B7]">3 pts</span>
              <span className="mx-2" aria-hidden="true">·</span>
              Miss: <span className="font-mono-data">0 pts</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            {[openPredictionOver, openPredictionOver + 1, openPredictionOver + 2].map((ov) => (
              <button
                key={ov}
                type="button"
                onClick={() => {
                  setTargetOver(ov);
                  setFeedback(null);
                }}
                className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap font-mono-data ${
                  effectiveTargetOver === ov
                    ? 'bg-[#16C7B7] text-[#071426]'
                    : 'border border-white/10 bg-[#071426] text-[#A9B7C7] hover:text-[#F7FAFC]'
                }`}
              >
                Over {ov}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {PREDICTION_BUCKETS.map((bucket) => {
            const active = selectedBucket === bucket;
            const meta = BUCKET_META[bucket];
            return (
              <button
                key={bucket}
                type="button"
                disabled={Boolean(alreadyPicked)}
                onClick={() => setSelectedBucket(bucket)}
                className={`min-h-[82px] rounded-xl border p-4 text-left transition-all ${
                  active
                    ? 'border-[#B7F34A] bg-[#B7F34A]/12 text-[#F7FAFC]'
                    : 'border-white/10 bg-[#071426]/80 text-[#A9B7C7] hover:border-white/25'
                } disabled:cursor-not-allowed disabled:opacity-55`}
              >
                <span className="font-display text-2xl font-bold tracking-tight text-[#F7FAFC]">
                  {meta.label}
                </span>
                <span className="mt-0.5 block text-xs text-[#A9B7C7]">{meta.hint}</span>
              </button>
            );
          })}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border px-4 py-2.5 text-xs ${
              feedback.tone === 'ok'
                ? 'border-[#B7F34A]/40 bg-[#B7F34A]/10 text-[#E6FFB3]'
                : 'border-[#FF4757]/40 bg-[#FF4757]/10 text-[#FF9BA4]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          {alreadyPicked ? (
            <p className="flex items-center gap-2 text-sm text-[#B7F34A]">
              <CheckCircle2 className="h-4 w-4" />
              Predicted <span className="font-mono-data font-semibold">{alreadyPicked.bucket}</span> for Over {effectiveTargetOver}
            </p>
          ) : (
            <p className="flex items-center gap-2 text-xs text-[#A9B7C7]">
              <Lock className="h-3.5 w-3.5 text-[#FF9F43]" />
              Predictions lock immediately when the first ball of Over {effectiveTargetOver} is bowled.
            </p>
          )}

          <button
            type="button"
            disabled={submitting || Boolean(alreadyPicked)}
            onClick={() => void submitPrediction()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#B7F34A] px-6 text-sm font-bold text-[#071426] transition-transform hover:brightness-105 active:scale-[0.99] disabled:opacity-50 whitespace-nowrap"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {!user
              ? 'Sign in to predict'
              : alreadyPicked
                ? `Locked for Over ${effectiveTargetOver}`
                : `Submit for Over ${effectiveTargetOver}`}
          </button>
        </div>
      </div>

      <div className="kb-surface rounded-2xl p-6">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-[#16C7B7]" />
          <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Your Predictions</h3>
        </div>

        {!user ? (
          <p className="mt-4 text-sm text-[#A9B7C7]">
            Sign in to track your submitted overs, actual runs, and earned leaderboard points.
          </p>
        ) : loading ? (
          <div className="mt-4 space-y-2">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-12 animate-pulse rounded-xl bg-white/5" />
            ))}
          </div>
        ) : predictions.length === 0 ? (
          <p className="mt-4 text-sm text-[#A9B7C7]">
            No predictions submitted for this match yet. Pick a bucket for Over {openPredictionOver} above.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs text-[#A9B7C7]">
                  <th className="py-2.5 pr-4 font-medium">Innings / Over</th>
                  <th className="py-2.5 pr-4 font-medium">Pick</th>
                  <th className="py-2.5 pr-4 font-medium">Actual Runs</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 text-right font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {predictions.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4 font-mono-data text-[#F7FAFC]">
                      Inn {p.innings} · Ov {p.over}
                    </td>
                    <td className="py-3 pr-4 font-mono-data font-semibold text-[#16C7B7]">
                      {p.bucket}
                    </td>
                    <td className="py-3 pr-4 font-mono-data text-[#F7FAFC]">
                      {p.actualRuns !== null ? p.actualRuns : '—'}
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#A9B7C7]">
                      {p.status === 'scored' ? 'Scored' : 'Awaiting over'}
                    </td>
                    <td className="py-3 text-right font-mono-data font-bold">
                      {p.pointsAwarded !== null ? (
                        <span
                          className={
                            p.pointsAwarded === 10
                              ? 'text-[#B7F34A]'
                              : p.pointsAwarded === 3
                                ? 'text-[#FF9F43]'
                                : 'text-[#A9B7C7]'
                          }
                        >
                          +{p.pointsAwarded}
                        </span>
                      ) : (
                        <span className="text-[#A9B7C7]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
