import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { balls, innings, matches } from '../db/schema.ts';
import { ensureSeeded, recordBall, TEAM_ROSTERS } from './matchService.ts';
import { wsHub } from './wsHub.ts';

const SIM_INTERVAL_MS = 3000;
const MAX_BACKOFF_MS = 30000;

interface SimState {
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
  isTicking: boolean;
  consecutiveErrors: number;
}

const simState: SimState = {
  timer: null,
  stopped: false,
  isTicking: false,
  consecutiveErrors: 0,
};

function pickOutcome(): {
  runsBatter: number;
  runsExtras: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
} {
  const r = Math.random();
  if (r < 0.22) return { runsBatter: 0, runsExtras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.48) return { runsBatter: 1, runsExtras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.62) return { runsBatter: 2, runsExtras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.77) return { runsBatter: 4, runsExtras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.85) return { runsBatter: 6, runsExtras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.89) return { runsBatter: 0, runsExtras: 1, extraType: 'wide', isWicket: false, wicketType: null };
  if (r < 0.92) return { runsBatter: Math.random() < 0.4 ? 1 : 0, runsExtras: 1, extraType: 'no-ball', isWicket: false, wicketType: null };
  if (r < 0.94) return { runsBatter: 0, runsExtras: 1, extraType: 'leg-bye', isWicket: false, wicketType: null };
  const wicketTypes = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];
  return {
    runsBatter: 0,
    runsExtras: 0,
    extraType: null,
    isWicket: true,
    wicketType: wicketTypes[Math.floor(Math.random() * wicketTypes.length)],
  };
}

export async function generateNextDeliveryForMatch(
  matchId: string,
  override?: {
    runsBatter?: number;
    runsExtras?: number;
    extraType?: string | null;
    isWicket?: boolean;
    wicketType?: string | null;
  },
) {
  const matchRows = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (matchRows.length === 0) throw new Error(`Match ${matchId} not found.`);
  const match = matchRows[0];

  const currentInnings = match.currentInnings || 1;
  const battingTeam = currentInnings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = currentInnings === 1 ? match.teamB : match.teamA;

  const battingRoster = TEAM_ROSTERS[battingTeam]?.batters ?? [
    'Batter 1', 'Batter 2', 'Batter 3', 'Batter 4', 'Batter 5', 'Batter 6',
    'Batter 7', 'Batter 8', 'Batter 9', 'Batter 10', 'Batter 11',
  ];
  const bowlingRoster = TEAM_ROSTERS[bowlingTeam]?.bowlers ?? [
    'Bowler 1', 'Bowler 2', 'Bowler 3', 'Bowler 4', 'Bowler 5',
  ];

  const existingBalls = await db
    .select()
    .from(balls)
    .where(and(eq(balls.matchId, matchId), eq(balls.innings, currentInnings)))
    .orderBy(asc(balls.seq));

  const legalCount = existingBalls.filter((b) => b.isLegal).length;
  const wicketsFallen = existingBalls.filter((b) => b.isWicket).length;

  // For the permanent demo match, smoothly cycle innings -> new chase -> fresh loop (keeping monotonic seq!)
  if (match.isDemo && (wicketsFallen >= 10 || legalCount >= match.oversLimit * 6)) {
    if (currentInnings === 1) {
      const inn1Runs = existingBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      await db
        .update(matches)
        .set({ currentInnings: 2, target: inn1Runs + 1 })
        .where(eq(matches.id, matchId));
      await db
        .update(innings)
        .set({ status: 'in_progress', updatedAt: new Date() })
        .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 2)));
      wsHub.broadcastEvent(matchId, {
        type: 'innings_change',
        innings: 2,
        target: inn1Runs + 1,
      });
      return generateNextDeliveryForMatch(matchId, override);
    } else {
      // Loop demo match cleanly by archiving old demo cycle? Better: delete ONLY innings balls? No—prompt says keep monotonic seq!
      // Instead reset match back to innings 1 in a fresh loop? Keep stored balls intact; just mark demo live & extend oversLimit slightly or stay looping cleanly!
      await db
        .update(matches)
        .set({ oversLimit: match.oversLimit + 20, target: null, status: 'live' })
        .where(eq(matches.id, matchId));
    }
  }

  // Derive striker, non-striker, and bowler deterministically from innings ball history.
  const outSet = new Set(existingBalls.filter((b) => b.isWicket).map((b) => b.playerOut || b.batter));
  let striker = battingRoster[0];
  let nonStriker = battingRoster[1];
  let nextIdx = 2;

  for (const b of existingBalls) {
    if (b.isWicket) {
      const incoming = battingRoster[Math.min(nextIdx, battingRoster.length - 1)];
      nextIdx += 1;
      if ((b.playerOut || b.batter) === striker) {
        striker = incoming;
      } else {
        nonStriker = incoming;
      }
    }
    if (b.runsBatter % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }
    if (b.isLegal && b.ballInOver === 6) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  // Keep valid fallback names even if roster exhausted
  if (outSet.size >= 10) {
    striker = battingRoster[0];
    nonStriker = battingRoster[1];
  }

  const overIndex = Math.floor(legalCount / 6);
  const bowler = bowlingRoster[overIndex % bowlingRoster.length];

  const outcome = override
    ? {
        runsBatter: Math.max(0, Math.min(6, Number(override.runsBatter ?? 0))),
        runsExtras: Math.max(
          0,
          Math.min(
            5,
            Number(
              override.runsExtras ??
                (override.extraType === 'wide' || override.extraType === 'no-ball' ? 1 : 0),
            ),
          ),
        ),
        extraType: override.extraType ?? null,
        isWicket: Boolean(override.isWicket),
        wicketType: override.isWicket ? override.wicketType || 'caught' : null,
      }
    : pickOutcome();

  return recordBall({
    matchId,
    innings: currentInnings,
    batter: striker,
    nonStriker,
    bowler,
    runsBatter: outcome.runsBatter,
    runsExtras: outcome.runsExtras,
    extraType: outcome.extraType,
    isWicket: outcome.isWicket,
    wicketType: outcome.wicketType,
    playerOut: outcome.isWicket ? striker : null,
  });
}

async function tick(): Promise<void> {
  if (simState.stopped || simState.isTicking) return;
  simState.isTicking = true;

  let nextDelay = SIM_INTERVAL_MS;
  try {
    await ensureSeeded();
    const demoRows = await db
      .select({ simPaused: matches.simPaused })
      .from(matches)
      .where(eq(matches.id, 'demo'))
      .limit(1);

    if (demoRows.length > 0 && !demoRows[0].simPaused) {
      await generateNextDeliveryForMatch('demo');
    }
    simState.consecutiveErrors = 0;
  } catch (error) {
    simState.consecutiveErrors += 1;
    // Bounded exponential backoff prevents hammering Cloud SQL during transient errors.
    nextDelay = Math.min(
      MAX_BACKOFF_MS,
      SIM_INTERVAL_MS * Math.pow(2, Math.min(simState.consecutiveErrors, 4)),
    );
    console.warn('Demo simulator tick deferred:', error instanceof Error ? error.message : 'err');
  } finally {
    simState.isTicking = false;
    if (!simState.stopped) {
      simState.timer = setTimeout(() => {
        void tick();
      }, nextDelay);
    }
  }
}

export function startDemoSimulator(): void {
  if (simState.timer || simState.stopped) return;
  // Defer first tick slightly so HTTP server binds port 3000 cleanly without eager startup probe.
  simState.timer = setTimeout(() => {
    void tick();
  }, 2500);
}

export function stopDemoSimulator(): void {
  simState.stopped = true;
  if (simState.timer) {
    clearTimeout(simState.timer);
    simState.timer = null;
  }
}
