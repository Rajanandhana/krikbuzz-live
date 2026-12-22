import React, { useEffect, useState } from 'react';
import { Bell, BellOff, LogOut, Loader2, Save } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import type { AuthUser, PredictionItem } from './types.ts';

interface ProfileStats {
  totalPoints: number;
  exactCount: number;
  scoredCount: number;
  totalPredictions: number;
  matchesParticipated: number;
  accuracy: number;
}

interface ProfilePanelProps {
  user: AuthUser;
  onUserUpdated: (u: AuthUser) => void;
  onSignOut: () => void;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
}

export function ProfilePanel({
  user,
  onUserUpdated,
  onSignOut,
  notificationsEnabled,
  onToggleNotifications,
}: ProfilePanelProps) {
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [activity, setActivity] = useState<PredictionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState(user.name);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setName(user.name);
    setAvatarUrl(user.avatarUrl || '');
    let active = true;
    setLoading(true);
    apiFetch<{ user: AuthUser; stats: ProfileStats; recentActivity: PredictionItem[] }>(
      '/api/auth/me',
      { requireAuth: true },
    )
      .then((res) => {
        if (!active) return;
        setStats(res.stats);
        setActivity(res.recentActivity);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/me', {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ name: name.trim(), avatarUrl: avatarUrl.trim() }),
      });
      onUserUpdated(res.user);
      setNotice({ tone: 'ok', text: 'Profile updated.' });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="kb-surface rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="h-16 w-16 rounded-2xl object-cover"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#16C7B7]/20 font-display text-3xl font-bold text-[#16C7B7]">
                {user.name.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <h2 className="font-display text-3xl font-bold text-[#F7FAFC]">{user.name}</h2>
              <p className="text-sm text-[#A9B7C7]">
                {user.email}
                <span className="mx-2" aria-hidden="true">·</span>
                <span className={user.role === 'admin' ? 'text-[#B7F34A]' : 'text-[#16C7B7]'}>
                  {user.role === 'admin' ? 'Administrator' : 'Fan'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleNotifications}
              className="flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-[#071426] px-4 text-xs font-medium text-[#F7FAFC] hover:border-[#16C7B7] whitespace-nowrap"
            >
              {notificationsEnabled ? (
                <Bell className="h-4 w-4 text-[#B7F34A]" />
              ) : (
                <BellOff className="h-4 w-4 text-[#A9B7C7]" />
              )}
              {notificationsEnabled ? 'Wicket alerts on' : 'Enable wicket alerts'}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="flex min-h-[42px] items-center gap-2 rounded-xl border border-[#FF4757]/40 bg-[#FF4757]/10 px-4 text-xs font-medium text-[#FF9BA4] hover:bg-[#FF4757]/20 whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            { label: 'Total points', value: loading ? '—' : String(stats?.totalPoints ?? 0), accent: 'text-[#B7F34A]' },
            { label: 'Accuracy', value: loading ? '—' : `${stats?.accuracy ?? 0}%`, accent: 'text-[#16C7B7]' },
            { label: 'Predictions', value: loading ? '—' : String(stats?.totalPredictions ?? 0), accent: 'text-[#F7FAFC]' },
            { label: 'Matches played', value: loading ? '—' : String(stats?.matchesParticipated ?? 0), accent: 'text-[#FF9F43]' },
          ].map((kpi) => (
            <div key={kpi.label} className="rounded-xl bg-[#071426] p-4">
              <p className="text-xs text-[#A9B7C7]">{kpi.label}</p>
              <p className={`mt-1 font-display text-3xl font-bold tabular-nums ${kpi.accent}`}>
                {kpi.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleSave} className="kb-surface rounded-2xl p-6 space-y-4">
          <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Manage Profile</h3>
          <div>
            <label htmlFor="profile-name" className="block text-xs text-[#A9B7C7]">
              Display name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-xl border border-white/15 bg-[#071426] px-3.5 text-sm text-[#F7FAFC] focus:border-[#B7F34A] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="profile-avatar" className="block text-xs text-[#A9B7C7]">
              Avatar image URL (optional)
            </label>
            <input
              id="profile-avatar"
              type="url"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
              className="mt-1.5 h-11 w-full rounded-xl border border-white/15 bg-[#071426] px-3.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/50 focus:border-[#B7F34A] focus:outline-none"
            />
          </div>
          {notice && (
            <p className={`text-xs ${notice.tone === 'ok' ? 'text-[#B7F34A]' : 'text-[#FF8590]'}`}>
              {notice.text}
            </p>
          )}
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#B7F34A] px-5 text-sm font-bold text-[#071426] hover:brightness-105 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Changes
          </button>
        </form>

        <div className="kb-surface rounded-2xl p-6">
          <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Recent Activity</h3>
          {activity.length === 0 ? (
            <p className="mt-4 text-sm text-[#A9B7C7]">
              Your scored and pending predictions will appear here.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-white/5 text-sm">
              {activity.slice(0, 6).map((a) => (
                <li key={a.id} className="flex items-center justify-between py-2.5">
                  <span className="text-[#E4ECF3]">
                    {a.matchId} · Inn {a.innings} Ov {a.over} ({a.bucket})
                  </span>
                  <span className="font-mono-data text-xs text-[#B7F34A]">
                    {a.pointsAwarded !== null ? `+${a.pointsAwarded} pts` : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
