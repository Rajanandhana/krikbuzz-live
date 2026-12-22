import { useEffect, useRef, useState } from 'react';
import type { BallRecord, ComputedInningsScore } from '../shared/cricket.ts';

export type WsStatus = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';

export interface ChatMessageItem {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  userAvatar: string | null;
  text: string;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  avatarUrl: string | null;
  totalPoints: number;
  predictionsMade: number;
  exactCount: number;
  adjacentCount: number;
  accuracy: number;
  recentPoints: number[];
}

interface UseMatchSocketOptions {
  matchId: string;
  onBall: (ball: BallRecord, meta: { replayed: boolean; scoreboard?: ComputedInningsScore }) => void;
  onCommentary: (seq: number, line: string, source: string) => void;
  onChat: (message: ChatMessageItem) => void;
  onLeaderboard: (leaderboard: LeaderboardRow[], over?: number) => void;
  onInningsChange?: (innings: number, target?: number) => void;
  onSimState?: (simPaused: boolean) => void;
  onInningsSummary?: (innings: number, highlights: string[]) => void;
  notificationsEnabled?: boolean;
}

function getStoredLastSeq(matchId: string): number {
  try {
    const raw = localStorage.getItem(`krikbuzz_last_seq_${matchId}`);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

function setStoredLastSeq(matchId: string, seq: number): void {
  try {
    localStorage.setItem(`krikbuzz_last_seq_${matchId}`, String(seq));
  } catch {
    // Ignore storage quota errors
  }
}

export function useMatchSocket(opts: UseMatchSocketOptions) {
  const { matchId, notificationsEnabled = false } = opts;
  const [status, setStatus] = useState<WsStatus>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(() => getStoredLastSeq(matchId));
  const [replayedCount, setReplayedCount] = useState<number>(0);

  const callbacksRef = useRef(opts);
  callbacksRef.current = opts;
  const lastSeqRef = useRef<number>(getStoredLastSeq(matchId));
  const seenSeqsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const stored = getStoredLastSeq(matchId);
    lastSeqRef.current = stored;
    setLastSeq(stored);
    seenSeqsRef.current = new Set();
    setReplayedCount(0);

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        reconnectTimer = setTimeout(connect, 4000);
        return;
      }

      setStatus(attempts === 0 ? 'replaying' : 'reconnecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const wsUrl = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 2500);
        return;
      }

      ws.onopen = () => {
        attempts = 0;
        setStatus('replaying');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          const type = msg['type'];

          if (type === 'ball' && msg['ball']) {
            const ball = msg['ball'] as BallRecord;
            if (seenSeqsRef.current.has(ball.seq)) return;
            seenSeqsRef.current.add(ball.seq);

            if (ball.seq > lastSeqRef.current) {
              lastSeqRef.current = ball.seq;
              setLastSeq(ball.seq);
              setStoredLastSeq(matchId, ball.seq);
            }

            const replayed = Boolean(msg['replayed']);
            callbacksRef.current.onBall(ball, {
              replayed,
              scoreboard: msg['scoreboard'] as ComputedInningsScore | undefined,
            });

            if (
              !replayed &&
              ball.isWicket &&
              callbacksRef.current.notificationsEnabled &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              try {
                new Notification(`WICKET — ${matchId.toUpperCase()}`, {
                  body: `${ball.playerOut || ball.batter} (${ball.wicketType || 'out'}) off ${ball.bowler} at ${ball.over}.${ball.ballInOver}`,
                  icon: '/pwa-192x192.png',
                });
              } catch {
                // ignore browser notification errors
              }
            }
          } else if (type === 'replay_complete') {
            setStatus('live');
            setReplayedCount(Number(msg['replayedCount'] ?? 0));
          } else if (type === 'commentary') {
            callbacksRef.current.onCommentary(
              Number(msg['seq']),
              String(msg['commentary'] || ''),
              String(msg['source'] || 'gemini'),
            );
          } else if (type === 'chat' && msg['message']) {
            callbacksRef.current.onChat(msg['message'] as ChatMessageItem);
          } else if (type === 'leaderboard' && Array.isArray(msg['leaderboard'])) {
            callbacksRef.current.onLeaderboard(
              msg['leaderboard'] as LeaderboardRow[],
              msg['over'] ? Number(msg['over']) : undefined,
            );
          } else if (type === 'innings_change') {
            callbacksRef.current.onInningsChange?.(
              Number(msg['innings']),
              msg['target'] ? Number(msg['target']) : undefined,
            );
          } else if (type === 'sim_state') {
            callbacksRef.current.onSimState?.(Boolean(msg['simPaused']));
          } else if (type === 'innings_summary' && Array.isArray(msg['highlights'])) {
            callbacksRef.current.onInningsSummary?.(
              Number(msg['innings']),
              msg['highlights'].map(String),
            );
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        attempts += 1;
        const delay = Math.min(12000, 1000 * Math.pow(1.6, Math.min(attempts, 6)));
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const handleOnline = () => {
      if (ws?.readyState !== WebSocket.OPEN) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        attempts = 0;
        connect();
      }
    };

    window.addEventListener('online', handleOnline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', handleOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId]);

  const forceReconnect = () => {
    // Utility for testing/demonstrating zero-loss reconnect replay
    setStoredLastSeq(matchId, Math.max(0, lastSeqRef.current - 5));
    window.dispatchEvent(new Event('online'));
  };

  return { status, lastSeq, replayedCount, notificationsEnabled, forceReconnect };
}
