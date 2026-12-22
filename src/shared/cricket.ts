export type PredictionBucket = '0-5' | '6-10' | '11+';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function isValidBucket(value: unknown): value is PredictionBucket {
  return value === '0-5' || value === '6-10' || value === '11+';
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actualRuns: number,
): { points: number; actualBucket: PredictionBucket; outcome: 'exact' | 'adjacent' | 'miss' } {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predIdx - actualIdx);
  if (distance === 0) {
    return { points: 10, actualBucket, outcome: 'exact' };
  }
  if (distance === 1) {
    return { points: 3, actualBucket, outcome: 'adjacent' };
  }
  return { points: 0, actualBucket, outcome: 'miss' };
}

export function isLegalDelivery(extraType: string | null | undefined): boolean {
  if (!extraType) return true;
  const normalized = extraType.toLowerCase();
  return normalized !== 'wide' && normalized !== 'no-ball' && normalized !== 'noball';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const rem = safeBalls % 6;
  return `${completedOvers}.${rem}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calculateRequiredRunRate(
  target: number | null | undefined,
  currentRuns: number,
  oversLimit: number,
  legalBalls: number,
): number | null {
  if (!target || target <= 0) return null;
  const remainingRuns = Math.max(0, target - currentRuns);
  const remainingBalls = Math.max(0, oversLimit * 6 - legalBalls);
  if (remainingRuns === 0) return 0;
  if (remainingBalls === 0) return null;
  return Number(((remainingRuns * 6) / remainingBalls).toFixed(2));
}

export interface BallRecord {
  id?: number;
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker?: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
  commentary: string | null;
  createdAt?: string | Date;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface OverSummary {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: BallRecord[];
  isComplete: boolean;
}

export interface ComputedInningsScore {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  extras: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  runRate: number;
  fours: number;
  sixes: number;
  currentOver: number;
  openPredictionOver: number;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  topScorer: BatterStat | null;
  overSummaries: OverSummary[];
  currentPartnership: { runs: number; balls: number; batters: string[] };
  recentBalls: BallRecord[];
  previousOverRuns: number | null;
  previousOverNumber: number | null;
  currentBowler: BowlerStat | null;
  activeBatters: BatterStat[];
}

export function computeInningsStats(
  inningsBalls: BallRecord[],
  inningsNumber: number,
  battingTeam: string,
  bowlingTeam: string,
): ComputedInningsScore {
  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;
  let fours = 0;
  let sixes = 0;

  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let partnershipSet = new Set<string>();

  const batterMap = new Map<string, BatterStat>();
  const bowlerMap = new Map<string, BowlerStat>();
  const overMap = new Map<number, OverSummary>();

  const getBatter = (name: string): BatterStat => {
    let b = batterMap.get(name);
    if (!b) {
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null };
      batterMap.set(name, b);
    }
    return b;
  };

  const getBowler = (name: string): BowlerStat => {
    let b = bowlerMap.get(name);
    if (!b) {
      b = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, wides: 0, noBalls: 0, economy: 0 };
      bowlerMap.set(name, b);
    }
    return b;
  };

  for (const ball of sorted) {
    totalRuns += ball.totalRuns;
    extras += ball.runsExtras;

    const ex = ball.extraType?.toLowerCase() ?? null;
    if (ex === 'wide') wides += ball.runsExtras;
    else if (ex === 'no-ball' || ex === 'noball') noBalls += ball.runsExtras;
    else if (ex === 'bye') byes += ball.runsExtras;
    else if (ex === 'leg-bye' || ex === 'legbye') legByes += ball.runsExtras;

    const legal = ball.isLegal;
    if (legal) legalBalls += 1;

    const batter = getBatter(ball.batter);
    if (ex !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.runsBatter;
    if (ball.runsBatter === 4) {
      batter.fours += 1;
      fours += 1;
    } else if (ball.runsBatter === 6) {
      batter.sixes += 1;
      sixes += 1;
    }

    if (ball.nonStriker) {
      getBatter(ball.nonStriker);
    }

    const bowler = getBowler(ball.bowler);
    if (legal) bowler.legalBalls += 1;
    if (ex === 'wide') bowler.wides += 1;
    if (ex === 'no-ball' || ex === 'noball') bowler.noBalls += 1;
    if (ex !== 'bye' && ex !== 'leg-bye' && ex !== 'legbye') {
      bowler.runs += ball.runsBatter + ball.runsExtras;
    }

    partnershipRuns += ball.totalRuns;
    if (legal) partnershipBalls += 1;
    partnershipSet.add(ball.batter);
    if (ball.nonStriker) partnershipSet.add(ball.nonStriker);

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.playerOut || ball.batter;
      const outBatter = getBatter(outName);
      outBatter.isOut = true;
      outBatter.dismissal = ball.wicketType || 'out';
      if (ball.wicketType !== 'run out') {
        bowler.wickets += 1;
      }
      partnershipRuns = 0;
      partnershipBalls = 0;
      partnershipSet = new Set<string>();
    }

    let overRow = overMap.get(ball.over);
    if (!overRow) {
      overRow = {
        innings: inningsNumber,
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
        isComplete: false,
      };
      overMap.set(ball.over, overRow);
    }
    overRow.runs += ball.totalRuns;
    if (ball.isWicket) overRow.wickets += 1;
    if (legal) overRow.legalBalls += 1;
    overRow.balls.push(ball);
    if (overRow.legalBalls >= 6) overRow.isComplete = true;
  }

  const batters = Array.from(batterMap.values()).map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
  }));

  const bowlers = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
  }));

  const topScorer =
    batters.length > 0
      ? [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const overSummaries = Array.from(overMap.values()).sort((a, b) => a.over - b.over);
  const completedOvers = overSummaries.filter((o) => o.isComplete);
  const previousOver = completedOvers.length > 0 ? completedOvers[completedOvers.length - 1] : null;

  const highestOverStarted =
    sorted.length > 0 ? Math.max(...sorted.map((b) => b.over)) : 0;
  const currentOver =
    sorted.length === 0 ? 1 : Math.floor(legalBalls / 6) + 1;
  const openPredictionOver = Math.max(highestOverStarted, currentOver) + (sorted.length === 0 ? 0 : 1);

  const lastBall = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const currentBowler = lastBall ? bowlers.find((bw) => bw.name === lastBall.bowler) ?? null : null;
  const activeBatters = batters.filter((b) => !b.isOut).slice(-2);

  return {
    inningsNumber,
    battingTeam,
    bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    extras,
    wides,
    noBalls,
    byes,
    legByes,
    runRate: calculateRunRate(totalRuns, legalBalls),
    fours,
    sixes,
    currentOver,
    openPredictionOver: sorted.length === 0 ? 1 : Math.max(highestOverStarted + 1, currentOver + (legalBalls % 6 === 0 && sorted.length > 0 ? 0 : 1)),
    batters,
    bowlers,
    topScorer,
    overSummaries,
    currentPartnership: {
      runs: partnershipRuns,
      balls: partnershipBalls,
      batters: Array.from(partnershipSet).slice(-2),
    },
    recentBalls: sorted.slice(-12),
    previousOverRuns: previousOver ? previousOver.runs : null,
    previousOverNumber: previousOver ? previousOver.over : null,
    currentBowler,
    activeBatters,
  };
}

export function ballBadgeLabel(ball: BallRecord): string {
  const ex = ball.extraType?.toLowerCase();
  if (ball.isWicket) return 'W';
  if (ex === 'wide') return ball.runsExtras > 1 ? `${ball.runsExtras}Wd` : 'Wd';
  if (ex === 'no-ball' || ex === 'noball') return ball.runsBatter > 0 ? `${ball.runsBatter}Nb` : 'Nb';
  if (ex === 'bye') return `${ball.runsExtras}B`;
  if (ex === 'leg-bye' || ex === 'legbye') return `${ball.runsExtras}Lb`;
  return String(ball.runsBatter);
}
