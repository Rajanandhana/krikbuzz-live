import type { BallRecord, ComputedInningsScore } from '../shared/cricket.ts';

export type ActiveTab =
  | 'home'
  | 'match'
  | 'commentary'
  | 'predictions'
  | 'leaderboard'
  | 'chat'
  | 'ask'
  | 'profile'
  | 'admin';

export interface AuthUser {
  id: number;
  uid: string | null;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  avatarUrl: string | null;
  createdAt?: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  tournament: string;
  venue: string;
  teamA: string;
  teamAShort: string;
  teamAColor: string;
  teamB: string;
  teamBShort: string;
  teamBColor: string;
  status: 'live' | 'upcoming' | 'completed';
  currentInnings: number;
  oversLimit: number;
  target: number | null;
  tossSummary: string | null;
  resultSummary: string | null;
  isDemo: boolean;
  currentSeq: number;
  simPaused: boolean;
  scheduledAt: string;
  innings: Array<{
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: number;
    status: string;
    summaryHighlights: string[];
  }>;
  liveSummary: {
    battingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: number;
  } | null;
  recentBalls: BallRecord[];
  connectedClients: number;
}

export interface MatchDetailPayload {
  match: MatchSummary;
  innings: Array<ComputedInningsScore & { status: string; summaryHighlights: string[] }>;
  activeInnings: (ComputedInningsScore & { status: string; summaryHighlights: string[] }) | null;
  requiredRunRate: number | null;
  balls: BallRecord[];
  totalBallsStored: number;
  latestSeq: number;
}

export interface PredictionItem {
  id: number;
  matchId: string;
  userId: number;
  innings: number;
  over: number;
  bucket: '0-5' | '6-10' | '11+';
  actualRuns: number | null;
  pointsAwarded: number | null;
  status: 'pending' | 'scored';
  createdAt: string;
}

export interface ToastNotice {
  id: number;
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
}
