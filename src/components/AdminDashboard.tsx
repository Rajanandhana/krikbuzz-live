import { useEffect, useState } from 'react';
import { Play, Pause, Zap, Shield, Loader2, RefreshCw } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import type { AuthUser, MatchSummary } from './types.ts';

interface AdminOverview {
  system: {
    status: string;
    connectedWsClients: number;
    aiConfigured: boolean;
    firebaseProjectId: string;
    firebaseAuthDomain: string;
    totalBalls: number;
    totalPredictions: number;
    totalMessages: number;
    blockedCount: number;
  };
  matches: MatchSummary[];
  users: AuthUser[];
  blockedChats: Array<{
    id: number;
    matchId: string;
    userName: string;
    text: string;
    moderationReason: string | null;
    createdAt: string;
  }>;
}

interface AdminDashboardProps {
  activeMatchId: string;
  onRefreshMatch: () => void;
}

export function AdminDashboard({ activeMatchId, onRefreshMatch }: AdminDashboardProps) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [simBusy, setSimBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview', { requireAuth: true });
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const triggerSim = async (payload: Record<string, unknown>, label: string) => {
    setSimBusy(true);
    setToast(null);
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(activeMatchId)}/simulate`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify(payload),
      });
      setToast(`${label} applied to ${activeMatchId}.`);
      onRefreshMatch();
      void load();
    } catch (err) {
      setToast(err instanceof ApiError ? err.message : 'Action failed.');
    } finally {
      setSimBusy(false);
    }
  };

  const toggleRole = async (u: AuthUser) => {
    const nextRole = u.role === 'admin' ? 'fan' : 'admin';
    try {
      await apiFetch(`/api/admin/users/${u.id}/role`, {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ role: nextRole }),
      });
      setToast(`Updated ${u.name} to ${nextRole}.`);
      void load();
    } catch (err) {
      setToast(err instanceof ApiError ? err.message : 'Could not update role.');
    }
  };

  if (loading) {
    return (
      <div className="kb-surface flex h-64 items-center justify-center rounded-2xl">
        <Loader2 className="h-6 w-6 animate-spin text-[#B7F34A]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="kb-surface rounded-2xl p-6 text-center">
        <Shield className="mx-auto h-8 w-8 text-[#FF4757]" />
        <p className="mt-3 text-sm text-[#FF9BA4]">{error || 'Admin access required.'}</p>
      </div>
    );
  }

  const demoMatch = data.matches.find((m) => m.id === activeMatchId) || data.matches[0];

  return (
    <div className="space-y-6">
      <div className="kb-surface rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-3xl font-bold text-[#F7FAFC]">Admin Control Centre</h2>
            <p className="mt-1 text-xs text-[#A9B7C7]">
              Match simulation, moderation review, roles, and Firebase auth domain verification
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="flex min-h-[40px] items-center gap-2 rounded-lg border border-white/15 bg-[#071426] px-3.5 text-xs font-medium text-[#F7FAFC] hover:border-[#B7F34A]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-xl bg-[#071426] p-4">
            <p className="text-xs text-[#A9B7C7]">Connected sockets</p>
            <p className="mt-1 font-display text-3xl font-bold tabular-nums text-[#16C7B7]">
              {data.system.connectedWsClients}
            </p>
          </div>
          <div className="rounded-xl bg-[#071426] p-4">
            <p className="text-xs text-[#A9B7C7]">Balls stored</p>
            <p className="mt-1 font-display text-3xl font-bold tabular-nums text-[#F7FAFC]">
              {data.system.totalBalls}
            </p>
          </div>
          <div className="rounded-xl bg-[#071426] p-4">
            <p className="text-xs text-[#A9B7C7]">Predictions</p>
            <p className="mt-1 font-display text-3xl font-bold tabular-nums text-[#B7F34A]">
              {data.system.totalPredictions}
            </p>
          </div>
          <div className="rounded-xl bg-[#071426] p-4">
            <p className="text-xs text-[#A9B7C7]">Blocked messages</p>
            <p className="mt-1 font-display text-3xl font-bold tabular-nums text-[#FF9F43]">
              {data.system.blockedCount}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#A9B7C7]">
          <span>
            AI Service:{' '}
            <strong className={data.system.aiConfigured ? 'text-[#B7F34A]' : 'text-[#FF9F43]'}>
              {data.system.aiConfigured ? 'Connected' : 'Structured fallback active'}
            </strong>
          </span>
          <span>
            Firebase project:{' '}
            <strong className="font-mono-data text-[#F7FAFC]">{data.system.firebaseProjectId}</strong>
          </span>
          <span>
            Auth domain:{' '}
            <strong className="font-mono-data text-[#16C7B7]">{data.system.firebaseAuthDomain}</strong>
          </span>
        </div>
      </div>

      <div className="kb-surface rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">
              Ball Simulator ({activeMatchId})
            </h3>
            <p className="text-xs text-[#A9B7C7]">
              Trigger deterministic deliveries or pause/resume the automatic 3-second feed.
            </p>
          </div>
          <button
            type="button"
            disabled={simBusy}
            onClick={() =>
              void triggerSim(
                { action: demoMatch?.simPaused ? 'resume' : 'pause' },
                demoMatch?.simPaused ? 'Resume feed' : 'Pause feed',
              )
            }
            className="flex min-h-[40px] items-center gap-2 rounded-lg bg-[#122438] px-4 text-xs font-semibold text-[#F7FAFC] hover:bg-[#1A334D]"
          >
            {demoMatch?.simPaused ? <Play className="h-3.5 w-3.5 text-[#B7F34A]" /> : <Pause className="h-3.5 w-3.5 text-[#FF9F43]" />}
            {demoMatch?.simPaused ? 'Resume Auto Feed' : 'Pause Auto Feed'}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { label: 'Random Ball', payload: { action: 'ball' }, style: 'bg-[#B7F34A] text-[#071426]' },
            { label: 'Dot (0)', payload: { runsBatter: 0 }, style: 'bg-[#122438] text-[#F7FAFC]' },
            { label: 'Single (1)', payload: { runsBatter: 1 }, style: 'bg-[#122438] text-[#F7FAFC]' },
            { label: 'FOUR (4)', payload: { runsBatter: 4 }, style: 'bg-[#16C7B7] text-[#071426]' },
            { label: 'SIX (6)', payload: { runsBatter: 6 }, style: 'bg-[#B7F34A] text-[#071426]' },
            { label: 'Wide', payload: { extraType: 'wide', runsExtras: 1 }, style: 'bg-[#FF9F43] text-[#071426]' },
            { label: 'No-Ball', payload: { extraType: 'no-ball', runsExtras: 1 }, style: 'bg-[#FF9F43] text-[#071426]' },
            { label: 'WICKET', payload: { isWicket: true, wicketType: 'bowled' }, style: 'bg-[#FF4757] text-white' },
          ].map((btn) => (
            <button
              key={btn.label}
              type="button"
              disabled={simBusy}
              onClick={() => void triggerSim(btn.payload, btn.label)}
              className={`flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 text-xs font-bold transition-transform active:scale-95 disabled:opacity-50 ${btn.style}`}
            >
              <Zap className="h-3.5 w-3.5" />
              {btn.label}
            </button>
          ))}
        </div>

        {toast && (
          <p role="status" className="mt-3 text-xs text-[#B7F34A]">
            {toast}
          </p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="kb-surface rounded-2xl p-6">
          <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Moderation Review</h3>
          {data.blockedChats.length === 0 ? (
            <p className="mt-4 text-sm text-[#A9B7C7]">No blocked chat messages recorded.</p>
          ) : (
            <ul className="mt-4 divide-y divide-white/5 text-sm">
              {data.blockedChats.map((c) => (
                <li key={c.id} className="py-3">
                  <div className="flex items-center justify-between text-xs text-[#A9B7C7]">
                    <span className="font-medium text-[#F7FAFC]">{c.userName}</span>
                    <span>{c.matchId}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#FF9BA4]">{c.text}</p>
                  <p className="mt-0.5 text-[11px] text-[#A9B7C7]">
                    Reason: {c.moderationReason || 'Policy violation'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="kb-surface rounded-2xl p-6">
          <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Users & Roles</h3>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[#A9B7C7]">
                  <th className="py-2 pr-3 font-medium">Name</th>
                  <th className="py-2 pr-3 font-medium">Email</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3 text-[#F7FAFC]">{u.name}</td>
                    <td className="py-2.5 pr-3 text-[#A9B7C7]">{u.email}</td>
                    <td className={`py-2.5 pr-3 font-semibold ${u.role === 'admin' ? 'text-[#B7F34A]' : 'text-[#16C7B7]'}`}>
                      {u.role}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleRole(u)}
                        className="rounded-md border border-white/15 px-2.5 py-1 text-[11px] text-[#F7FAFC] hover:border-[#B7F34A]"
                      >
                        Make {u.role === 'admin' ? 'fan' : 'admin'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
