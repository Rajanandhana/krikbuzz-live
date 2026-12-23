import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronRight,
  MessageSquare,
  Radio,
  RotateCcw,
  Shield,
  Sparkles,
  Target,
  Trophy,
  User as UserIcon,
} from 'lucide-react';
import {
  subscribeToAuthState,
  firebaseLogOut,
  handleRedirectResult,
  initFirebaseAuth,
} from './lib/firebase.ts';
import { apiFetch, getMemoryToken, setSessionToken, getActiveBearerToken, ApiError } from './lib/api.ts';
import { useMatchSocket, type ChatMessageItem, type LeaderboardRow } from './hooks/useMatchSocket.ts';
import { ballBadgeLabel, type BallRecord } from './shared/cricket.ts';
import { MediaImage } from './components/MediaImage.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { OverCharts } from './components/OverCharts.tsx';
import { CommentaryFeed } from './components/CommentaryFeed.tsx';
import { PredictionsPanel } from './components/PredictionsPanel.tsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.tsx';
import { FanChatPanel } from './components/FanChatPanel.tsx';
import { AskMatchPanel } from './components/AskMatchPanel.tsx';
import { ProfilePanel } from './components/ProfilePanel.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton.tsx';
import type {
  ActiveTab,
  AuthUser,
  MatchDetailPayload,
  MatchSummary,
  PredictionItem,
  ToastNotice,
} from './components/types.ts';

function recentBallClass(ball: BallRecord): string {
  if (ball.isWicket) return 'bg-[#FF4757] text-white';
  if (ball.runsBatter === 6) return 'bg-[#B7F34A] text-[#071426]';
  if (ball.runsBatter === 4) return 'bg-[#16C7B7] text-[#071426]';
  if (ball.extraType) return 'bg-[#FF9F43] text-[#071426]';
  return 'bg-white/10 text-[#F7FAFC]';
}

function matchCardImage(match: MatchSummary): string {
  if (match.id === 'demo') return '/src/assets/images/batsman_action_shot_1797957122936.jpg';
  if (match.status === 'upcoming') return '/src/assets/images/bowler_action_night_1797957124253.jpg';
  return '/src/assets/images/cricket_bat_ball_1797957121966.jpg';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesError, setMatchesError] = useState<string | null>(null);

  const [detail, setDetail] = useState<MatchDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);

  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [chatLoading, setChatLoading] = useState(true);

  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);

  const [myPredictions, setMyPredictions] = useState<PredictionItem[]>([]);
  const [predictionsLoading, setPredictionsLoading] = useState(false);

  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const pushToast = useCallback((tone: ToastNotice['tone'], message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const syncingUidRef = useRef<string | null>(null);
  const syncedUidRef = useRef<string | null>(null);

  // Robust session restoration on mount (redirect result, stored JWT, or Firebase auth state)
  useEffect(() => {
    let active = true;

    async function syncFirebaseUserOnce(fbUser: import('firebase/auth').User, showWelcome: boolean) {
      if (syncingUidRef.current === fbUser.uid || syncedUidRef.current === fbUser.uid) {
        return;
      }
      syncingUidRef.current = fbUser.uid;
      try {
        const token = await fbUser.getIdToken();
        setSessionToken(null);
        const res = await apiFetch<{ user: AuthUser }>('/api/auth/firebase-sync', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        syncedUidRef.current = fbUser.uid;
        if (active) {
          setUser(res.user);
          if (showWelcome) {
            pushToast('success', `Welcome, ${res.user.name}.`);
          }
        }
      } catch (err) {
        if (active) {
          const msg =
            err instanceof ApiError
              ? err.message
              : 'Unable to sync Google account with the server.';
          pushToast('error', msg);
        }
      } finally {
        if (syncingUidRef.current === fbUser.uid) {
          syncingUidRef.current = null;
        }
      }
    }

    async function restoreSession() {
      // Pre-warm Firebase Auth so Google sign-in clicks keep user gesture activation.
      await initFirebaseAuth();

      const redirectOutcome = await handleRedirectResult();
      if (redirectOutcome.error) {
        if (active) {
          pushToast(
            'error',
            redirectOutcome.error.code === 'auth/unauthorized-domain'
              ? `Domain "${window.location.hostname}" is not authorized in Firebase Console.`
              : `${redirectOutcome.error.message} (${redirectOutcome.error.code})`,
          );
        }
      }
      if (redirectOutcome.user) {
        await syncFirebaseUserOnce(redirectOutcome.user, true);
        return;
      }

      const token = await getActiveBearerToken();
      if (token) {
        try {
          const res = await apiFetch<{ user: AuthUser }>('/api/auth/me', { requireAuth: true });
          if (active && res.user) {
            setUser(res.user);
          }
        } catch {
          setSessionToken(null);
        }
      }
    }
    void restoreSession();

    const unsubscribe = subscribeToAuthState(async (fbUser) => {
      if (!fbUser) {
        syncedUidRef.current = null;
        return;
      }
      if (!getMemoryToken()) {
        await syncFirebaseUserOnce(fbUser, false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [pushToast]);

  const loadMatches = useCallback(async () => {
    try {
      setMatchesError(null);
      const res = await apiFetch<{ matches: MatchSummary[] }>('/api/matches');
      setMatches(res.matches);
    } catch (err) {
      setMatchesError(err instanceof Error ? err.message : 'Unable to load matches.');
    } finally {
      setMatchesLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (matchId: string) => {
    try {
      const res = await apiFetch<MatchDetailPayload>(
        `/api/matches/${encodeURIComponent(matchId)}`,
      );
      setDetail(res);
    } catch {
      // Keep cached detail when offline
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadChat = useCallback(async (matchId: string) => {
    setChatLoading(true);
    try {
      const res = await apiFetch<{ messages: ChatMessageItem[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
      );
      setChatMessages(res.messages);
    } catch {
      // non-fatal
    } finally {
      setChatLoading(false);
    }
  }, []);

  const loadLeaderboard = useCallback(async (matchId: string) => {
    setLeaderboardLoading(true);
    try {
      const res = await apiFetch<{ leaderboard: LeaderboardRow[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
      );
      setLeaderboard(res.leaderboard);
    } catch {
      // non-fatal
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const loadPredictions = useCallback(
    async (matchId: string) => {
      if (!user) {
        setMyPredictions([]);
        return;
      }
      setPredictionsLoading(true);
      try {
        const res = await apiFetch<{ predictions: PredictionItem[] }>(
          `/api/matches/${encodeURIComponent(matchId)}/predictions`,
          { requireAuth: true },
        );
        setMyPredictions(res.predictions);
      } catch {
        // non-fatal
      } finally {
        setPredictionsLoading(false);
      }
    },
    [user],
  );

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    setDetailLoading(true);
    void loadDetail(selectedMatchId);
    void loadChat(selectedMatchId);
    void loadLeaderboard(selectedMatchId);
    void loadPredictions(selectedMatchId);
  }, [selectedMatchId, loadDetail, loadChat, loadLeaderboard, loadPredictions]);

  // Real-time WebSocket connection with zero-loss DB replay
  const socket = useMatchSocket({
    matchId: selectedMatchId,
    notificationsEnabled,
    onBall: (ball, meta) => {
      setDetail((prev) => {
        if (!prev || prev.match.id !== ball.matchId) return prev;
        const already = prev.balls.some((b) => b.seq === ball.seq);
        const nextBalls = already
          ? prev.balls
          : [...prev.balls, ball].sort((a, b) => a.seq - b.seq).slice(-140);

        const nextActive = meta.scoreboard
          ? {
              ...meta.scoreboard,
              status: prev.activeInnings?.status || 'in_progress',
              summaryHighlights: prev.activeInnings?.summaryHighlights || [],
            }
          : prev.activeInnings;

        const nextInnings = meta.scoreboard
          ? prev.innings.map((inn) =>
              inn.inningsNumber === meta.scoreboard!.inningsNumber
                ? {
                    ...meta.scoreboard!,
                    status: inn.status,
                    summaryHighlights: inn.summaryHighlights,
                  }
                : inn,
            )
          : prev.innings;

        return {
          ...prev,
          match: {
            ...prev.match,
            currentSeq: Math.max(prev.match.currentSeq, ball.seq),
            currentInnings: ball.innings,
          },
          activeInnings: nextActive,
          innings: nextInnings,
          balls: nextBalls,
          latestSeq: Math.max(prev.latestSeq, ball.seq),
        };
      });

      setMatches((prev) =>
        prev.map((m) => {
          if (m.id !== ball.matchId) return m;
          const exists = m.recentBalls.some((b) => b.seq === ball.seq);
          const recent = exists ? m.recentBalls : [...m.recentBalls, ball].slice(-6);
          const sb = meta.scoreboard;
          return {
            ...m,
            currentSeq: Math.max(m.currentSeq, ball.seq),
            recentBalls: recent,
            liveSummary: sb
              ? {
                  battingTeam: sb.battingTeam,
                  totalRuns: sb.totalRuns,
                  wickets: sb.wickets,
                  legalBalls: sb.legalBalls,
                  overs: sb.overs,
                  runRate: sb.runRate,
                  extras: sb.extras,
                }
              : m.liveSummary,
          };
        }),
      );

      if (!meta.replayed && ball.isWicket) {
        pushToast('warning', `WICKET! ${ball.playerOut || ball.batter} (${ball.wicketType || 'out'})`);
      }
      if (!meta.replayed && ball.isLegal && ball.ballInOver === 6 && user) {
        void loadPredictions(selectedMatchId);
      }
    },
    onCommentary: (seq, line) => {
      setDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          balls: prev.balls.map((b) => (b.seq === seq ? { ...b, commentary: line } : b)),
          activeInnings: prev.activeInnings
            ? {
                ...prev.activeInnings,
                recentBalls: prev.activeInnings.recentBalls.map((b) =>
                  b.seq === seq ? { ...b, commentary: line } : b,
                ),
              }
            : null,
        };
      });
    },
    onChat: (message) => {
      setChatMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    },
    onLeaderboard: (rows, over) => {
      setLeaderboard(rows);
      if (over) {
        pushToast('success', `Over ${over} complete — leaderboard updated.`);
        if (user) void loadPredictions(selectedMatchId);
      }
    },
    onInningsChange: (inn, target) => {
      pushToast('info', `Innings ${inn} underway${target ? ` · Target ${target}` : ''}.`);
      void loadDetail(selectedMatchId);
    },
    onSimState: (paused) => {
      setDetail((prev) => (prev ? { ...prev, match: { ...prev.match, simPaused: paused } } : prev));
    },
    onInningsSummary: (innNum, highlights) => {
      setDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          innings: prev.innings.map((i) =>
            i.inningsNumber === innNum ? { ...i, summaryHighlights: highlights } : i,
          ),
        };
      });
    },
  });

  const handleSignOut = async () => {
    setSessionToken(null);
    syncedUidRef.current = null;
    await firebaseLogOut().catch(() => {});
    setUser(null);
    setMyPredictions([]);
    if (activeTab === 'admin' || activeTab === 'profile') setActiveTab('home');
    pushToast('info', 'Signed out.');
  };

  const handleToggleNotifications = async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      pushToast('warning', 'Browser notifications are not supported on this device.');
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      setNotificationsEnabled(true);
      pushToast('success', 'Wicket push notifications enabled.');
    } else {
      pushToast('warning', 'Notification permission was denied.');
    }
  };

  const openMatch = (matchId: string, tab: ActiveTab = 'match') => {
    setSelectedMatchId(matchId);
    setActiveTab(tab);
  };

  const demoMatch = matches.find((m) => m.id === 'demo') || matches[0] || null;
  const activeInnings = detail?.activeInnings ?? null;
  const currentMatch = detail?.match || demoMatch;

  const liveAriaText = activeInnings
    ? `${activeInnings.battingTeam} ${activeInnings.totalRuns} for ${activeInnings.wickets} in ${activeInnings.overs} overs, run rate ${activeInnings.runRate}`
    : '';

  return (
    <div className="min-h-screen pb-20 md:pb-10">
      {/* Screen-reader live region for score updates */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAriaText}
      </div>

      {/* Top Bar Contract: strictly 1 row, 3 zones, gap-8 */}
      <header className="kb-glass sticky top-0 z-40 border-b border-white/10">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 md:h-16">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="font-display text-2xl font-bold tracking-tight text-[#F7FAFC] whitespace-nowrap shrink-0 transition-colors hover:text-[#B7F34A]"
          >
            KRIKBUZZ <span className="text-[#B7F34A]">LIVE</span>
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
            {([
              ['home', 'Matches'],
              ['commentary', 'Commentary'],
              ['predictions', 'Predictions'],
              ['leaderboard', 'Leaderboard'],
              ['ask', 'Ask Match'],
            ] as Array<[ActiveTab, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === key
                    ? 'border-[#B7F34A] text-[#F7FAFC]'
                    : 'border-transparent text-[#A9B7C7] hover:text-[#F7FAFC]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="flex min-h-[38px] items-center gap-2 rounded-lg border border-white/15 bg-[#0D1B2A] px-3 text-xs font-semibold text-[#F7FAFC] hover:border-[#B7F34A] whitespace-nowrap shrink-0"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <UserIcon className="h-4 w-4 text-[#16C7B7]" />
                )}
                <span className="max-w-[110px] truncate">{user.name}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="min-h-[38px] rounded-lg bg-[#B7F34A] px-4 text-xs font-bold text-[#071426] transition-transform hover:brightness-105 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 md:pt-7">
        {/* Contextual Workspace Toolbar (below header) */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['match', 'Match Details'],
              ['chat', 'Fan Chat'],
              ...(user?.role === 'admin' ? [['admin', 'Admin']] : []),
            ] as Array<[ActiveTab, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === key
                    ? 'bg-[#122438] text-[#B7F34A]'
                    : 'text-[#A9B7C7] hover:bg-white/5 hover:text-[#F7FAFC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[#A9B7C7]">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  socket.status === 'live'
                    ? 'bg-[#FF4757]'
                    : socket.status === 'replaying' || socket.status === 'connecting'
                      ? 'bg-[#16C7B7]'
                      : 'bg-[#FF9F43]'
                }`}
              />
              <span className="capitalize text-[#F7FAFC]">{socket.status}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-data">seq #{socket.lastSeq}</span>
            </span>

            <button
              type="button"
              onClick={() => {
                socket.forceReconnect();
                pushToast('info', 'Testing reconnect replay from last stored sequence...');
              }}
              title="Test zero-loss reconnect replay"
              className="hidden sm:inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-[11px] text-[#A9B7C7] hover:border-[#16C7B7] hover:text-[#F7FAFC]"
            >
              <RotateCcw className="h-3 w-3" />
              Test Replay
            </button>

            <PWAInstallButton />
          </div>
        </div>

        {/* ======================================================= */}
        {/* HOME / MATCH CENTRE                                     */}
        {/* ======================================================= */}
        {activeTab === 'home' && (
          <div className="space-y-8">
            {/* Hero Stadium Banner + Featured Live Match */}
            <section className="relative overflow-hidden rounded-3xl border border-white/10">
              <MediaImage
                src="/src/assets/images/hero_stadium_night_1797957121974.jpg"
                alt="Night cricket stadium under floodlights"
                className="h-[420px] w-full object-cover object-center sm:h-[400px]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#071426] via-[#071426]/75 to-[#071426]/35" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#071426]/95 via-[#071426]/55 to-transparent" />

              <div className="absolute inset-0 flex flex-col justify-end p-6 sm:p-10">
                <div className="max-w-2xl">
                  <p className="text-xs font-medium text-[#16C7B7]">
                    Every Ball. Every Moment. Every Insight.
                    {demoMatch?.status === 'live' && (
                      <>
                        <span className="mx-2 text-[#A9B7C7]" aria-hidden="true">·</span>
                        <span className="font-semibold text-[#FF4757]">LIVE NOW</span>
                      </>
                    )}
                  </p>
                  <h1 className="mt-2 font-display text-4xl font-bold leading-[0.98] tracking-tight text-[#F7FAFC] text-balance sm:text-6xl">
                    {demoMatch ? demoMatch.title : 'Krikbuzz Live Match Centre'}
                  </h1>

                  {demoMatch?.liveSummary && (
                    <div className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-2">
                      <span className="font-display text-5xl font-bold tabular-nums text-[#B7F34A] sm:text-6xl">
                        {demoMatch.liveSummary.totalRuns}/{demoMatch.liveSummary.wickets}
                      </span>
                      <span className="font-mono-data text-base text-[#F7FAFC]">
                        {demoMatch.liveSummary.overs} ov
                      </span>
                      <span className="text-sm text-[#A9B7C7]">
                        CRR <strong className="font-mono-data text-[#F7FAFC]">{demoMatch.liveSummary.runRate}</strong>
                        <span className="mx-2" aria-hidden="true">·</span>
                        {demoMatch.venue}
                      </span>
                    </div>
                  )}

                  {demoMatch && demoMatch.recentBalls.length > 0 && (
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span className="mr-1 text-xs text-[#A9B7C7]">Recent:</span>
                      {demoMatch.recentBalls.slice(-6).map((b) => (
                        <span
                          key={b.seq}
                          className={`flex h-7 w-7 items-center justify-center rounded-md font-mono-data text-[11px] font-bold ${recentBallClass(b)}`}
                        >
                          {ballBadgeLabel(b)}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openMatch('demo', 'match')}
                      className="flex min-h-[46px] items-center gap-2 rounded-xl bg-[#B7F34A] px-6 text-sm font-bold text-[#071426] transition-transform hover:brightness-105 active:scale-[0.98]"
                    >
                      Open Live Centre
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openMatch('demo', 'ask')}
                      className="flex min-h-[46px] items-center gap-2 rounded-xl border border-white/20 bg-[#0D1B2A]/80 px-5 text-sm font-semibold text-[#F7FAFC] backdrop-blur-sm hover:border-[#16C7B7]"
                    >
                      <Sparkles className="h-4 w-4 text-[#16C7B7]" />
                      Ask the Match
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Full-Width 4-Column Capability Strip */}
            <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {[
                { icon: Radio, title: 'Zero-Loss Replay', desc: 'Persisted sequence replay across reconnects', tab: 'commentary' as ActiveTab },
                { icon: Target, title: 'Over Predictions', desc: 'Exact 10 pts · Adjacent 3 pts · Live lock', tab: 'predictions' as ActiveTab },
                { icon: MessageSquare, title: 'Moderated Chat', desc: 'AI safety gate · 5 msg / 10s rate limit', tab: 'chat' as ActiveTab },
                { icon: Sparkles, title: 'Grounded AI', desc: 'Answers strictly from SQL match snapshots', tab: 'ask' as ActiveTab },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => setActiveTab(item.tab)}
                    className="kb-surface kb-surface-hover rounded-2xl p-5 text-left transition-colors"
                  >
                    <Icon className="h-5 w-5 text-[#16C7B7]" aria-hidden="true" />
                    <h2 className="mt-3 font-display text-xl font-bold text-[#F7FAFC]">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#A9B7C7]">{item.desc}</p>
                  </button>
                );
              })}
            </section>

            {/* Match Cards Grid */}
            <section>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-3xl font-bold tracking-tight text-[#F7FAFC]">
                  Live, Upcoming & Completed
                </h2>
                <span className="text-xs text-[#A9B7C7]">{matches.length} fixtures</span>
              </div>

              {matchesError && (
                <div role="alert" className="mb-4 rounded-xl border border-[#FF4757]/40 bg-[#FF4757]/10 p-4 text-sm text-[#FF9BA4]">
                  {matchesError}
                </div>
              )}

              {matchesLoading ? (
                <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                  {[1, 2, 3].map((k) => (
                    <div key={k} className="h-80 animate-pulse rounded-2xl bg-white/5" />
                  ))}
                </div>
              ) : (
                <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                  {matches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => openMatch(m.id, 'match')}
                      className="kb-surface kb-surface-hover group flex flex-col overflow-hidden rounded-2xl text-left transition-all"
                    >
                      <div className="relative h-44 w-full overflow-hidden">
                        <MediaImage
                          src={matchCardImage(m)}
                          alt={m.title}
                          fallbackLabel={m.title}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#0D1B2A] via-[#0D1B2A]/25 to-transparent" />
                      </div>

                      <div className="flex flex-1 flex-col p-5">
                        <p className="text-xs text-[#A9B7C7]">
                          <span
                            className={`font-semibold ${
                              m.status === 'live'
                                ? 'text-[#FF4757]'
                                : m.status === 'upcoming'
                                  ? 'text-[#16C7B7]'
                                  : 'text-[#A9B7C7]'
                            }`}
                          >
                            {m.status === 'live' ? 'LIVE' : m.status === 'upcoming' ? 'Upcoming' : 'Completed'}
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{m.format}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{m.tournament}</span>
                        </p>

                        <h3 className="mt-1.5 font-display text-2xl font-bold text-[#F7FAFC]">
                          {m.title}
                        </h3>

                        <div className="mt-4 space-y-2 border-t border-white/10 pt-3.5 text-sm">
                          {m.innings.length > 0 ? (
                            m.innings.slice(0, 2).map((inn) => (
                              <div key={inn.inningsNumber} className="flex items-center justify-between">
                                <span className="text-[#E4ECF3]">{inn.battingTeam}</span>
                                <span className="font-mono-data font-bold text-[#F7FAFC]">
                                  {inn.totalRuns}/{inn.wickets}{' '}
                                  <span className="text-xs font-normal text-[#A9B7C7]">
                                    ({inn.overs})
                                  </span>
                                </span>
                              </div>
                            ))
                          ) : (
                            <p className="text-xs text-[#A9B7C7]">
                              Starts {new Date(m.scheduledAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                            </p>
                          )}
                        </div>

                        <p className="mt-auto pt-4 text-xs text-[#A9B7C7]">
                          {m.resultSummary || m.venue}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ======================================================= */}
        {/* MATCH DETAILS                                           */}
        {/* ======================================================= */}
        {activeTab === 'match' && (
          <div className="space-y-6">
            {detailLoading || !currentMatch ? (
              <div className="h-64 animate-pulse rounded-2xl bg-white/5" />
            ) : (
              <>
                <section className="kb-surface rounded-3xl p-6 sm:p-8">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-[#A9B7C7]">
                        <span className={currentMatch.status === 'live' ? 'font-semibold text-[#FF4757]' : 'text-[#16C7B7]'}>
                          {currentMatch.status.toUpperCase()}
                        </span>
                        <span className="mx-2" aria-hidden="true">·</span>
                        <span>{currentMatch.format}</span>
                        <span className="mx-2" aria-hidden="true">·</span>
                        <span>{currentMatch.venue}</span>
                      </p>
                      <h1 className="mt-1 font-display text-4xl font-bold tracking-tight text-[#F7FAFC] sm:text-5xl">
                        {currentMatch.title}
                      </h1>
                      {currentMatch.tossSummary && (
                        <p className="mt-1.5 text-sm text-[#A9B7C7]">{currentMatch.tossSummary}</p>
                      )}
                    </div>

                    {activeInnings && (
                      <div className="text-left sm:text-right">
                        <p className="text-xs text-[#A9B7C7]">
                          {activeInnings.battingTeam} · Innings {activeInnings.inningsNumber}
                        </p>
                        <p className="font-display text-6xl font-bold leading-none tabular-nums text-[#B7F34A]">
                          {activeInnings.totalRuns}/{activeInnings.wickets}
                        </p>
                        <p className="mt-1 font-mono-data text-sm text-[#F7FAFC]">
                          {activeInnings.overs} / {currentMatch.oversLimit} ov · CRR {activeInnings.runRate}
                          {detail?.requiredRunRate !== null && detail?.requiredRunRate !== undefined
                            ? ` · RRR ${detail.requiredRunRate}`
                            : ''}
                        </p>
                      </div>
                    )}
                  </div>

                  {currentMatch.resultSummary && (
                    <p className="mt-4 text-sm font-semibold text-[#16C7B7]">
                      {currentMatch.resultSummary}
                    </p>
                  )}

                  {activeInnings && (
                    <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/10 pt-5 sm:grid-cols-4">
                      <div>
                        <p className="text-xs text-[#A9B7C7]">Extras</p>
                        <p className="mt-0.5 font-mono-data text-lg font-bold text-[#F7FAFC]">
                          {activeInnings.extras}{' '}
                          <span className="text-xs font-normal text-[#A9B7C7]">
                            (Wd {activeInnings.wides}, Nb {activeInnings.noBalls})
                          </span>
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#A9B7C7]">Boundaries</p>
                        <p className="mt-0.5 font-mono-data text-lg font-bold text-[#F7FAFC]">
                          {activeInnings.fours} fours · {activeInnings.sixes} sixes
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#A9B7C7]">Partnership</p>
                        <p className="mt-0.5 font-mono-data text-lg font-bold text-[#16C7B7]">
                          {activeInnings.currentPartnership.runs} ({activeInnings.currentPartnership.balls}b)
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#A9B7C7]">Previous over</p>
                        <p className="mt-0.5 font-mono-data text-lg font-bold text-[#FF9F43]">
                          {activeInnings.previousOverRuns !== null
                            ? `${activeInnings.previousOverRuns} runs (Ov ${activeInnings.previousOverNumber})`
                            : 'In progress'}
                        </p>
                      </div>
                    </div>
                  )}

                  {activeInnings && activeInnings.recentBalls.length > 0 && (
                    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
                      <span className="mr-1 text-xs text-[#A9B7C7]">Last balls:</span>
                      {activeInnings.recentBalls.map((b) => (
                        <span
                          key={b.seq}
                          className={`flex h-8 w-8 items-center justify-center rounded-lg font-mono-data text-xs font-bold ${recentBallClass(b)}`}
                          title={`${b.over}.${b.ballInOver} ${b.batter} vs ${b.bowler}`}
                        >
                          {ballBadgeLabel(b)}
                        </span>
                      ))}
                    </div>
                  )}
                </section>

                {/* AI 3-Highlight Innings Summary (when completed) */}
                {detail?.innings.some((i) => i.summaryHighlights.length > 0) && (
                  <section className="kb-surface rounded-2xl p-6">
                    <h2 className="font-display text-2xl font-bold text-[#F7FAFC]">
                      Innings Highlights Summary
                    </h2>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      {detail.innings
                        .filter((i) => i.summaryHighlights.length > 0)
                        .map((inn) => (
                          <div key={inn.inningsNumber} className="rounded-xl bg-[#071426] p-4">
                            <p className="text-xs font-semibold text-[#16C7B7]">
                              Innings {inn.inningsNumber} · {inn.battingTeam}
                            </p>
                            <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm text-[#E4ECF3]">
                              {inn.summaryHighlights.slice(0, 3).map((h, idx) => (
                                <li key={idx}>{h}</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                    </div>
                  </section>
                )}

                {/* Over-by-over Manhattan & Worm Charts */}
                {activeInnings && activeInnings.overSummaries.length > 0 && (
                  <section className="kb-surface rounded-2xl p-6">
                    <OverCharts overs={activeInnings.overSummaries} />
                  </section>
                )}

                {/* Batting & Bowling Scorecards */}
                {activeInnings && (activeInnings.batters.length > 0 || activeInnings.bowlers.length > 0) && (
                  <section className="grid gap-6 lg:grid-cols-2">
                    <div className="kb-surface rounded-2xl p-5">
                      <h2 className="font-display text-2xl font-bold text-[#F7FAFC]">Batting</h2>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead>
                            <tr className="border-b border-white/10 text-[#A9B7C7]">
                              <th className="py-2 pr-3 font-medium">Batter</th>
                              <th className="py-2 px-2 text-right font-medium">R</th>
                              <th className="py-2 px-2 text-right font-medium">B</th>
                              <th className="py-2 px-2 text-right font-medium">4s</th>
                              <th className="py-2 px-2 text-right font-medium">6s</th>
                              <th className="py-2 pl-2 text-right font-medium">SR</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {activeInnings.batters.map((b) => (
                              <tr key={b.name}>
                                <td className="py-2.5 pr-3">
                                  <span className="font-medium text-[#F7FAFC]">
                                    {b.name}
                                    {!b.isOut && <span className="text-[#B7F34A]"> *</span>}
                                  </span>
                                  {b.isOut && (
                                    <span className="block text-[11px] text-[#A9B7C7]">
                                      {b.dismissal}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono-data font-bold text-[#F7FAFC]">{b.runs}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data text-[#A9B7C7]">{b.balls}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data text-[#A9B7C7]">{b.fours}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data text-[#A9B7C7]">{b.sixes}</td>
                                <td className="py-2.5 pl-2 text-right font-mono-data text-[#16C7B7]">{b.strikeRate}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="kb-surface rounded-2xl p-5">
                      <h2 className="font-display text-2xl font-bold text-[#F7FAFC]">Bowling</h2>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead>
                            <tr className="border-b border-white/10 text-[#A9B7C7]">
                              <th className="py-2 pr-3 font-medium">Bowler</th>
                              <th className="py-2 px-2 text-right font-medium">O</th>
                              <th className="py-2 px-2 text-right font-medium">R</th>
                              <th className="py-2 px-2 text-right font-medium">W</th>
                              <th className="py-2 pl-2 text-right font-medium">ECON</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {activeInnings.bowlers.map((bw) => (
                              <tr key={bw.name}>
                                <td className="py-2.5 pr-3 font-medium text-[#F7FAFC]">{bw.name}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data text-[#A9B7C7]">{bw.overs}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data text-[#A9B7C7]">{bw.runs}</td>
                                <td className="py-2.5 px-2 text-right font-mono-data font-bold text-[#FF9F43]">{bw.wickets}</td>
                                <td className="py-2.5 pl-2 text-right font-mono-data text-[#16C7B7]">{bw.economy}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>
                )}

                <CommentaryFeed balls={detail?.balls ?? []} compact />
              </>
            )}
          </div>
        )}

        {/* ======================================================= */}
        {/* COMMENTARY                                              */}
        {/* ======================================================= */}
        {activeTab === 'commentary' && (
          <div className="space-y-6">
            <CommentaryFeed balls={detail?.balls ?? []} />
          </div>
        )}

        {/* ======================================================= */}
        {/* PREDICTIONS                                             */}
        {/* ======================================================= */}
        {activeTab === 'predictions' && (
          <PredictionsPanel
            matchId={selectedMatchId}
            currentInnings={detail?.match.currentInnings ?? 1}
            currentOver={detail?.activeInnings?.currentOver ?? 1}
            openPredictionOver={detail?.activeInnings?.openPredictionOver ?? 2}
            predictions={myPredictions}
            loading={predictionsLoading}
            user={user}
            onRequireSignIn={() => setAuthModalOpen(true)}
            onPredicted={(pred) => setMyPredictions((prev) => [pred, ...prev])}
          />
        )}

        {/* ======================================================= */}
        {/* LEADERBOARD                                             */}
        {/* ======================================================= */}
        {activeTab === 'leaderboard' && (
          <LeaderboardPanel
            entries={leaderboard}
            loading={leaderboardLoading}
            currentUserId={user?.id}
          />
        )}

        {/* ======================================================= */}
        {/* FAN CHAT                                                */}
        {/* ======================================================= */}
        {activeTab === 'chat' && (
          <FanChatPanel
            matchId={selectedMatchId}
            messages={chatMessages}
            loading={chatLoading}
            user={user}
            onRequireSignIn={() => setAuthModalOpen(true)}
            onMessageSent={(msg) =>
              setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
            }
          />
        )}

        {/* ======================================================= */}
        {/* ASK THE MATCH (AI)                                      */}
        {/* ======================================================= */}
        {activeTab === 'ask' && (
          <AskMatchPanel
            matchId={selectedMatchId}
            matchTitle={currentMatch?.title || 'Live Match'}
          />
        )}

        {/* ======================================================= */}
        {/* PROFILE                                                 */}
        {/* ======================================================= */}
        {activeTab === 'profile' &&
          (user ? (
            <ProfilePanel
              user={user}
              onUserUpdated={setUser}
              onSignOut={() => void handleSignOut()}
              notificationsEnabled={notificationsEnabled}
              onToggleNotifications={() => void handleToggleNotifications()}
            />
          ) : (
            <div className="kb-surface rounded-2xl p-10 text-center">
              <UserIcon className="mx-auto h-10 w-10 text-[#16C7B7]" />
              <h2 className="mt-3 font-display text-3xl font-bold text-[#F7FAFC]">
                Sign in to view your profile
              </h2>
              <p className="mt-2 text-sm text-[#A9B7C7]">
                Track your prediction accuracy, points, and wicket alerts across devices.
              </p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="mt-5 min-h-[44px] rounded-xl bg-[#B7F34A] px-6 text-sm font-bold text-[#071426]"
              >
                Sign In
              </button>
            </div>
          ))}

        {/* ======================================================= */}
        {/* ADMIN                                                   */}
        {/* ======================================================= */}
        {activeTab === 'admin' &&
          (user?.role === 'admin' ? (
            <AdminDashboard
              activeMatchId={selectedMatchId}
              onRefreshMatch={() => void loadDetail(selectedMatchId)}
            />
          ) : (
            <div className="kb-surface rounded-2xl p-10 text-center">
              <Shield className="mx-auto h-10 w-10 text-[#FF4757]" />
              <h2 className="mt-3 font-display text-3xl font-bold text-[#F7FAFC]">
                Administrator Access Required
              </h2>
              <p className="mt-2 text-sm text-[#A9B7C7]">
                Admin controls are strictly verified on the server.
              </p>
            </div>
          ))}
      </main>

      {/* Mobile Bottom Navigation Bar (thumb-zone ergonomic, 15% sticky cap honored) */}
      <nav
        aria-label="Mobile navigation"
        className="kb-glass pb-safe fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-5 items-center border-t border-white/10 md:hidden"
      >
        {([
          ['home', 'Home', Activity],
          ['match', 'Live', Radio],
          ['predictions', 'Predict', Target],
          ['leaderboard', 'Ranks', Trophy],
          ['ask', 'Ask', Sparkles],
        ] as Array<[ActiveTab, string, typeof Activity]>).map(([key, label, Icon]) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`flex h-full flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-[#B7F34A]' : 'text-[#A9B7C7]'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notifications */}
      <div className="fixed right-4 top-20 z-50 flex flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`max-w-xs rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
              t.tone === 'success'
                ? 'border-[#B7F34A]/40 bg-[#0D1B2A]/95 text-[#E6FFB3]'
                : t.tone === 'warning'
                  ? 'border-[#FF4757]/50 bg-[#0D1B2A]/95 text-[#FFB3BA]'
                  : t.tone === 'error'
                    ? 'border-[#FF4757]/50 bg-[#3B1018]/95 text-[#FFD2D6]'
                    : 'border-[#16C7B7]/40 bg-[#0D1B2A]/95 text-[#D8FAF7]'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>

      <OfflineBanner />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(authenticatedUser) => {
          if (authenticatedUser.uid) {
            syncedUidRef.current = authenticatedUser.uid;
          }
          setUser(authenticatedUser);
          pushToast('success', `Welcome, ${authenticatedUser.name}.`);
          void loadPredictions(selectedMatchId);
        }}
      />
    </div>
  );
}
