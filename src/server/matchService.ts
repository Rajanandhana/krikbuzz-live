import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiCommentary,
  balls,
  chatMessages,
  innings,
  matches,
  predictions,
  predictionScores,
  users,
} from '../db/schema.ts';
import {
  calculatePredictionPoints,
  calculateRequiredRunRate,
  computeInningsStats,
  isLegalDelivery,
  type BallRecord,
  type ComputedInningsScore,
} from '../shared/cricket.ts';
import {
  generateBallCommentary,
  generateInningsSummary,
  type GroundedMatchSnapshot,
} from './ai.ts';
import { wsHub } from './wsHub.ts';

export const TEAM_ROSTERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  'India XI': {
    batters: ['R. Sharma', 'S. Gill', 'V. Kohli', 'S. Yadav', 'H. Pandya', 'R. Jadeja', 'K. Rahul', 'A. Patel', 'J. Bumrah', 'M. Siraj', 'A. Singh'],
    bowlers: ['J. Bumrah', 'M. Siraj', 'A. Singh', 'H. Pandya', 'A. Patel', 'R. Jadeja'],
  },
  'Australia XI': {
    batters: ['T. Head', 'D. Warner', 'M. Marsh', 'G. Maxwell', 'M. Stoinis', 'T. David', 'J. Inglis', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood'],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  },
  'England XI': {
    batters: ['J. Buttler', 'P. Salt', 'H. Brook', 'L. Livingstone', 'J. Root', 'M. Ali', 'S. Curran', 'J. Archer', 'M. Wood', 'A. Rashid', 'C. Woakes'],
    bowlers: ['J. Archer', 'M. Wood', 'C. Woakes', 'S. Curran', 'A. Rashid', 'M. Ali'],
  },
  'South Africa XI': {
    batters: ['Q. de Kock', 'A. Markram', 'H. Klaasen', 'D. Miller', 'T. Stubbs', 'M. Jansen', 'K. Rabada', 'A. Nortje', 'K. Maharaj', 'L. Ngidi', 'T. Shamsi'],
    bowlers: ['K. Rabada', 'A. Nortje', 'M. Jansen', 'K. Maharaj', 'T. Shamsi', 'L. Ngidi'],
  },
  'Mumbai Strikers': {
    batters: ['A. Verma', 'R. Kapoor', 'N. Joshi', 'T. Nair', 'K. Menon', 'S. Deshmukh', 'D. Kulkarni', 'P. Rao', 'V. Iyer', 'M. Khan', 'R. Patel'],
    bowlers: ['P. Rao', 'M. Khan', 'R. Patel', 'D. Kulkarni', 'S. Deshmukh', 'V. Iyer'],
  },
  'Chennai Kings': {
    batters: ['R. Gaikwad', 'K. Subramanian', 'S. Dube', 'A. Rahane', 'D. Mitchell', 'M. Dhoni', 'R. Ashwin', 'D. Chahar', 'M. Pathirana', 'T. Deshpande', 'S. Thakur'],
    bowlers: ['D. Chahar', 'M. Pathirana', 'S. Thakur', 'R. Ashwin', 'T. Deshpande', 'S. Dube'],
  },
};

let seedPromise: Promise<void> | null = null;
let seededOnce = false;

export async function ensureSeeded(): Promise<void> {
  if (seededOnce) return;
  if (!seedPromise) {
    seedPromise = runSeed().finally(() => {
      seedPromise = null;
    });
  }
  await seedPromise;
}

async function runSeed(): Promise<void> {
  try {
    const existingDemo = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, 'demo'))
      .limit(1);

    const seedMatches = [
      {
        id: 'demo',
        title: 'India XI vs Australia XI',
        format: 'T20',
        tournament: 'Krikbuzz Live Always-On Demo',
        venue: 'M. Chinnaswamy Stadium, Bengaluru',
        teamA: 'India XI',
        teamAShort: 'IND',
        teamAColor: '#16C7B7',
        teamB: 'Australia XI',
        teamBShort: 'AUS',
        teamBColor: '#FF9F43',
        status: 'live',
        currentInnings: 1,
        oversLimit: 20,
        target: null,
        tossSummary: 'India XI won the toss and elected to bat first',
        resultSummary: null,
        isDemo: true,
        currentSeq: 0,
        simPaused: false,
      },
      {
        id: 'ind-aus-t20',
        title: 'England XI vs South Africa XI',
        format: 'ODI',
        tournament: 'Champions Bilateral Series',
        venue: 'Lord’s Cricket Ground, London',
        teamA: 'England XI',
        teamAShort: 'ENG',
        teamAColor: '#3B82F6',
        teamB: 'South Africa XI',
        teamBShort: 'SA',
        teamBColor: '#B7F34A',
        status: 'upcoming',
        currentInnings: 1,
        oversLimit: 50,
        target: null,
        tossSummary: 'Toss scheduled 30 minutes before start',
        resultSummary: null,
        isDemo: false,
        currentSeq: 0,
        simPaused: true,
        scheduledAt: new Date(Date.now() + 1000 * 60 * 60 * 5),
      },
      {
        id: 'mum-che-final',
        title: 'Mumbai Strikers vs Chennai Kings',
        format: 'T20',
        tournament: 'Premier League Final',
        venue: 'Wankhede Stadium, Mumbai',
        teamA: 'Mumbai Strikers',
        teamAShort: 'MUM',
        teamAColor: '#16C7B7',
        teamB: 'Chennai Kings',
        teamBShort: 'CHE',
        teamBColor: '#FF9F43',
        status: 'completed',
        currentInnings: 2,
        oversLimit: 20,
        target: 186,
        tossSummary: 'Mumbai Strikers won the toss and batted first',
        resultSummary: 'Chennai Kings won by 4 wickets (5 balls remaining)',
        isDemo: false,
        currentSeq: 0,
        simPaused: true,
        scheduledAt: new Date(Date.now() - 1000 * 60 * 60 * 18),
      },
    ];

    for (const m of seedMatches) {
      await db.insert(matches).values(m).onConflictDoNothing({ target: matches.id });
    }

    // Ensure innings rows exist for seeded matches
    const inningsSeed = [
      { matchId: 'demo', inningsNumber: 1, battingTeam: 'India XI', bowlingTeam: 'Australia XI', status: 'in_progress' },
      { matchId: 'demo', inningsNumber: 2, battingTeam: 'Australia XI', bowlingTeam: 'India XI', status: 'pending' },
      { matchId: 'ind-aus-t20', inningsNumber: 1, battingTeam: 'England XI', bowlingTeam: 'South Africa XI', status: 'pending' },
      {
        matchId: 'mum-che-final',
        inningsNumber: 1,
        battingTeam: 'Mumbai Strikers',
        bowlingTeam: 'Chennai Kings',
        totalRuns: 185,
        wickets: 6,
        legalBalls: 120,
        extras: 9,
        status: 'completed',
        summary: JSON.stringify([
          'Mumbai Strikers posted 185/6 in 20.0 overs led by a crisp top-order assault.',
          'Middle overs yielded 68 runs across overs 7–14 before death bowling tightened.',
          'Chennai Kings kept extras to just 9 while picking up 6 wickets.',
        ]),
      },
      {
        matchId: 'mum-che-final',
        inningsNumber: 2,
        battingTeam: 'Chennai Kings',
        bowlingTeam: 'Mumbai Strikers',
        totalRuns: 188,
        wickets: 6,
        legalBalls: 115,
        extras: 7,
        status: 'completed',
        summary: JSON.stringify([
          'Chennai Kings chased down 186 in 19.1 overs to seal the title by 4 wickets.',
          'A calm finishing stand swung the required rate from 10.4 to under 6.',
          'Mumbai Strikers fought hard with late wickets before a boundary finished the match.',
        ]),
      },
    ];

    for (const inn of inningsSeed) {
      await db
        .insert(innings)
        .values(inn)
        .onConflictDoNothing({ target: [innings.matchId, innings.inningsNumber] });
    }

    // Seed initial completed balls for demo match if empty so first visit is instantly alive & rich.
    if (existingDemo.length === 0) {
      const openingBalls: Array<Omit<NewBallInput, 'matchId'>> = [
        { innings: 1, batter: 'R. Sharma', nonStriker: 'S. Gill', bowler: 'M. Starc', runsBatter: 0, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'Good length shaping away from R. Sharma, left safely on the opening delivery.' },
        { innings: 1, batter: 'R. Sharma', nonStriker: 'S. Gill', bowler: 'M. Starc', runsBatter: 4, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'FOUR! Crisp drive through extra cover by R. Sharma off M. Starc.' },
        { innings: 1, batter: 'R. Sharma', nonStriker: 'S. Gill', bowler: 'M. Starc', runsBatter: 1, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'Quick single tucked behind square leg to rotate the strike.' },
        { innings: 1, batter: 'S. Gill', nonStriker: 'R. Sharma', bowler: 'M. Starc', runsBatter: 0, runsExtras: 1, extraType: 'wide', isWicket: false, wicketType: null, playerOut: null, commentary: 'Wide down leg from M. Starc — bonus run added without advancing the over.' },
        { innings: 1, batter: 'S. Gill', nonStriker: 'R. Sharma', bowler: 'M. Starc', runsBatter: 6, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'SIX! S. Gill leans into a thunderous pull high over deep mid-wicket.' },
        { innings: 1, batter: 'S. Gill', nonStriker: 'R. Sharma', bowler: 'M. Starc', runsBatter: 2, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'Driven smoothly into the gap at long-off for a comfortable brace.' },
        { innings: 1, batter: 'S. Gill', nonStriker: 'R. Sharma', bowler: 'M. Starc', runsBatter: 1, runsExtras: 0, extraType: null, isWicket: false, wicketType: null, playerOut: null, commentary: 'Tapped to mid-on for one to close out an eventful first over (14 runs).' },
      ];

      for (const b of openingBalls) {
        await recordBall({ ...b, matchId: 'demo' }, { skipAiCommentary: true, skipBroadcast: true });
      }
    }

    seededOnce = true;
  } catch (error) {
    console.error('Database seed error:', error);
    throw error;
  }
}

export interface NewBallInput {
  matchId: string;
  innings: number;
  batter: string;
  nonStriker?: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
  commentary?: string | null;
}

export async function recordBall(
  input: NewBallInput,
  options?: { skipAiCommentary?: boolean; skipBroadcast?: boolean },
): Promise<{
  ball: BallRecord;
  scoreboard: ComputedInningsScore;
  overCompleted: number | null;
  inningsCompleted: boolean;
}> {
  const isLegal = isLegalDelivery(input.extraType);
  const totalRuns = input.runsBatter + input.runsExtras;

  const txResult = await db.transaction(async (tx) => {
    // Lock match row to allocate monotonically increasing seq safely with zero collisions.
    const matchRows = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, input.matchId))
      .for('update');

    if (matchRows.length === 0) {
      throw new Error(`Match ${input.matchId} not found.`);
    }
    const match = matchRows[0];
    const nextSeq = match.currentSeq + 1;

    // Determine exact over & ball-in-over from stored legal deliveries (never commentary text).
    const existingBalls = await tx
      .select({
        isLegal: balls.isLegal,
        totalRuns: balls.totalRuns,
        over: balls.over,
        runsExtras: balls.runsExtras,
        isWicket: balls.isWicket,
      })
      .from(balls)
      .where(and(eq(balls.matchId, input.matchId), eq(balls.innings, input.innings)));

    const prevLegalCount = existingBalls.filter((b) => b.isLegal).length;
    const overNumber = Math.floor(prevLegalCount / 6) + 1;
    const ballInOver = isLegal ? (prevLegalCount % 6) + 1 : prevLegalCount % 6;

    const insertedRows = await tx
      .insert(balls)
      .values({
        matchId: input.matchId,
        seq: nextSeq,
        innings: input.innings,
        over: overNumber,
        ballInOver: Math.max(0, ballInOver),
        batter: input.batter,
        nonStriker: input.nonStriker || '',
        bowler: input.bowler,
        runsBatter: input.runsBatter,
        runsExtras: input.runsExtras,
        totalRuns,
        extraType: input.extraType,
        isLegal,
        isWicket: input.isWicket,
        wicketType: input.wicketType,
        playerOut: input.isWicket ? input.playerOut || input.batter : null,
        commentary: input.commentary ?? null,
      })
      .returning();

    const savedBall = insertedRows[0];

    // Recompute exact innings aggregates from DB inside transaction
    const newTotalRuns = existingBalls.reduce((sum, b) => sum + b.totalRuns, 0) + totalRuns;
    const newExtras = existingBalls.reduce((sum, b) => sum + b.runsExtras, 0) + input.runsExtras;
    const newWickets = existingBalls.filter((b) => b.isWicket).length + (input.isWicket ? 1 : 0);
    const newLegalBalls = prevLegalCount + (isLegal ? 1 : 0);

    const overCompleted = isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0 ? overNumber : null;
    const inningsCompleted = newWickets >= 10 || newLegalBalls >= match.oversLimit * 6;

    const battingTeam = input.innings === 1 ? match.teamA : match.teamB;
    const bowlingTeam = input.innings === 1 ? match.teamB : match.teamA;

    await tx
      .insert(innings)
      .values({
        matchId: input.matchId,
        inningsNumber: input.innings,
        battingTeam,
        bowlingTeam,
        totalRuns: newTotalRuns,
        wickets: newWickets,
        legalBalls: newLegalBalls,
        extras: newExtras,
        status: inningsCompleted ? 'completed' : 'in_progress',
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [innings.matchId, innings.inningsNumber],
        set: {
          totalRuns: newTotalRuns,
          wickets: newWickets,
          legalBalls: newLegalBalls,
          extras: newExtras,
          status: inningsCompleted ? 'completed' : 'in_progress',
          updatedAt: new Date(),
        },
      });

    await tx
      .update(matches)
      .set({
        currentSeq: nextSeq,
        currentInnings: input.innings,
        status: 'live',
      })
      .where(eq(matches.id, input.matchId));

    // Score predictions automatically when an over finishes (idempotent via unique prediction_id).
    let scoredCount = 0;
    if (overCompleted !== null) {
      const overRuns =
        existingBalls
          .filter((b) => b.over === overCompleted)
          .reduce((sum, b) => sum + b.totalRuns, 0) + totalRuns;

      const pendingPredictions = await tx
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, input.matchId),
            eq(predictions.innings, input.innings),
            eq(predictions.over, overCompleted),
            eq(predictions.status, 'pending'),
          ),
        );

      for (const pred of pendingPredictions) {
        const result = calculatePredictionPoints(
          pred.bucket as '0-5' | '6-10' | '11+',
          overRuns,
        );

        const insertedScore = await tx
          .insert(predictionScores)
          .values({
            predictionId: pred.id,
            matchId: input.matchId,
            userId: pred.userId,
            innings: input.innings,
            over: overCompleted,
            predictedBucket: pred.bucket,
            actualRuns: overRuns,
            actualBucket: result.actualBucket,
            points: result.points,
          })
          .onConflictDoNothing({ target: predictionScores.predictionId })
          .returning();

        if (insertedScore.length > 0) {
          scoredCount += 1;
          await tx
            .update(predictions)
            .set({
              actualRuns: overRuns,
              pointsAwarded: result.points,
              status: 'scored',
            })
            .where(eq(predictions.id, pred.id));
        }
      }
    }

    return {
      savedBall,
      battingTeam,
      bowlingTeam,
      overCompleted,
      inningsCompleted,
      scoredCount,
    };
  });

  // Compute full scoreboard snapshot for broadcast
  const allInningsBalls = await db
    .select()
    .from(balls)
    .where(and(eq(balls.matchId, input.matchId), eq(balls.innings, input.innings)))
    .orderBy(asc(balls.seq));

  const scoreboard = computeInningsStats(
    allInningsBalls,
    input.innings,
    txResult.battingTeam,
    txResult.bowlingTeam,
  );

  // Immediately broadcast delivery over WebSocket BEFORE awaiting any AI call!
  if (!options?.skipBroadcast) {
    wsHub.broadcastBall(input.matchId, txResult.savedBall, { scoreboard });

    if (txResult.overCompleted !== null && txResult.scoredCount > 0) {
      const updatedLeaderboard = await getLeaderboard(input.matchId);
      wsHub.broadcastEvent(input.matchId, {
        type: 'leaderboard',
        over: txResult.overCompleted,
        innings: input.innings,
        leaderboard: updatedLeaderboard,
      });
    }
  }

  // Asynchronous AI commentary (never blocks live scoreboard or WS delivery)
  if (!options?.skipAiCommentary && !txResult.savedBall.commentary) {
    void (async () => {
      try {
        const scoreLabel = `${scoreboard.totalRuns}/${scoreboard.wickets} (${scoreboard.overs})`;
        const generated = await generateBallCommentary({
          ball: txResult.savedBall,
          battingTeam: txResult.battingTeam,
          bowlingTeam: txResult.bowlingTeam,
          score: scoreLabel,
        });

        await db
          .insert(aiCommentary)
          .values({
            matchId: input.matchId,
            ballSeq: txResult.savedBall.seq,
            line: generated.line,
            source: generated.source,
          })
          .onConflictDoNothing({ target: [aiCommentary.matchId, aiCommentary.ballSeq] });

        await db
          .update(balls)
          .set({ commentary: generated.line })
          .where(
            and(eq(balls.matchId, input.matchId), eq(balls.seq, txResult.savedBall.seq)),
          );

        if (!options?.skipBroadcast) {
          wsHub.broadcastEvent(input.matchId, {
            type: 'commentary',
            seq: txResult.savedBall.seq,
            commentary: generated.line,
            source: generated.source,
          });
        }
      } catch (err) {
        console.warn('Async commentary persistence skipped:', err instanceof Error ? err.message : 'err');
      }
    })();
  }

  // Generate 3-highlight AI summary when innings ends (async)
  if (txResult.inningsCompleted && !options?.skipAiCommentary) {
    void (async () => {
      try {
        const highlights = await generateInningsSummary(scoreboard);
        await db
          .update(innings)
          .set({ summary: JSON.stringify(highlights), updatedAt: new Date() })
          .where(
            and(
              eq(innings.matchId, input.matchId),
              eq(innings.inningsNumber, input.innings),
            ),
          );
        wsHub.broadcastEvent(input.matchId, {
          type: 'innings_summary',
          innings: input.innings,
          highlights,
        });
      } catch {
        // non-fatal
      }
    })();
  }

  return {
    ball: txResult.savedBall,
    scoreboard,
    overCompleted: txResult.overCompleted,
    inningsCompleted: txResult.inningsCompleted,
  };
}

export async function getMatchesWithSummaries() {
  await ensureSeeded();
  const matchRows = await db.select().from(matches).orderBy(desc(matches.isDemo), asc(matches.id));
  const inningsRows = await db.select().from(innings).orderBy(asc(innings.inningsNumber));

  const recentBallRows = await db
    .select()
    .from(balls)
    .orderBy(desc(balls.seq))
    .limit(60);

  return matchRows.map((m) => {
    const mInnings = inningsRows.filter((i) => i.matchId === m.id);
    const activeInn =
      mInnings.find((i) => i.inningsNumber === m.currentInnings) || mInnings[0] || null;
    const mBalls = recentBallRows
      .filter((b) => b.matchId === m.id)
      .slice(0, 6)
      .reverse();

    const legalBalls = activeInn?.legalBalls ?? 0;
    const totalRuns = activeInn?.totalRuns ?? 0;
    const runRate = legalBalls > 0 ? Number(((totalRuns * 6) / legalBalls).toFixed(2)) : 0;

    return {
      ...m,
      innings: mInnings.map((inn) => ({
        ...inn,
        overs: `${Math.floor(inn.legalBalls / 6)}.${inn.legalBalls % 6}`,
        runRate: inn.legalBalls > 0 ? Number(((inn.totalRuns * 6) / inn.legalBalls).toFixed(2)) : 0,
        summaryHighlights: safeParseHighlights(inn.summary),
      })),
      liveSummary: activeInn
        ? {
            battingTeam: activeInn.battingTeam,
            totalRuns: activeInn.totalRuns,
            wickets: activeInn.wickets,
            legalBalls: activeInn.legalBalls,
            overs: `${Math.floor(activeInn.legalBalls / 6)}.${activeInn.legalBalls % 6}`,
            runRate,
            extras: activeInn.extras,
          }
        : null,
      recentBalls: mBalls,
      connectedClients: wsHub.getConnectedCount(m.id),
    };
  });
}

function safeParseHighlights(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export async function getMatchDetail(matchId: string) {
  await ensureSeeded();
  const matchRows = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (matchRows.length === 0) return null;
  const match = matchRows[0];

  const inningsRows = await db
    .select()
    .from(innings)
    .where(eq(innings.matchId, matchId))
    .orderBy(asc(innings.inningsNumber));

  const ballRows = await db
    .select()
    .from(balls)
    .where(eq(balls.matchId, matchId))
    .orderBy(asc(balls.seq));

  const computedInnings = inningsRows.map((inn) => {
    const innBalls = ballRows.filter((b) => b.innings === inn.inningsNumber);
    const stats = computeInningsStats(innBalls, inn.inningsNumber, inn.battingTeam, inn.bowlingTeam);
    // For completed historical matches without ball-by-ball rows, preserve stored totals.
    if (innBalls.length === 0 && inn.totalRuns > 0) {
      stats.totalRuns = inn.totalRuns;
      stats.wickets = inn.wickets;
      stats.legalBalls = inn.legalBalls;
      stats.overs = `${Math.floor(inn.legalBalls / 6)}.${inn.legalBalls % 6}`;
      stats.extras = inn.extras;
      stats.runRate = inn.legalBalls > 0 ? Number(((inn.totalRuns * 6) / inn.legalBalls).toFixed(2)) : 0;
    }
    return {
      ...stats,
      status: inn.status,
      summaryHighlights: safeParseHighlights(inn.summary),
    };
  });

  const activeInnings =
    computedInnings.find((i) => i.inningsNumber === match.currentInnings) ||
    computedInnings[0] ||
    null;

  const requiredRunRate =
    activeInnings && match.currentInnings === 2 && match.target
      ? calculateRequiredRunRate(
          match.target,
          activeInnings.totalRuns,
          match.oversLimit,
          activeInnings.legalBalls,
        )
      : null;

  return {
    match: {
      ...match,
      connectedClients: wsHub.getConnectedCount(matchId),
    },
    innings: computedInnings,
    activeInnings,
    requiredRunRate,
    balls: ballRows.slice(-120),
    totalBallsStored: ballRows.length,
    latestSeq: match.currentSeq,
  };
}

export async function getBallsSince(matchId: string, since: number) {
  await ensureSeeded();
  const safeSince = Number.isFinite(since) ? Math.max(0, Math.floor(since)) : 0;
  return db
    .select()
    .from(balls)
    .where(and(eq(balls.matchId, matchId), gt(balls.seq, safeSince)))
    .orderBy(asc(balls.seq));
}

export interface LeaderboardEntry {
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

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      avatarUrl: users.avatarUrl,
      totalPoints: sql<number>`COALESCE(SUM(${predictionScores.points}), 0)::int`,
      exactCount: sql<number>`COALESCE(SUM(CASE WHEN ${predictionScores.points} = 10 THEN 1 ELSE 0 END), 0)::int`,
      adjacentCount: sql<number>`COALESCE(SUM(CASE WHEN ${predictionScores.points} = 3 THEN 1 ELSE 0 END), 0)::int`,
    })
    .from(predictions)
    .innerJoin(users, eq(predictions.userId, users.id))
    .leftJoin(predictionScores, eq(predictionScores.predictionId, predictions.id))
    .where(eq(predictions.matchId, matchId))
    .groupBy(users.id, users.name, users.avatarUrl);

  const countRows = await db
    .select({
      userId: predictions.userId,
      predictionsMade: sql<number>`COUNT(*)::int`,
    })
    .from(predictions)
    .where(eq(predictions.matchId, matchId))
    .groupBy(predictions.userId);

  const countMap = new Map<number, number>(countRows.map((r) => [r.userId, r.predictionsMade]));

  const recentRows = await db
    .select({
      userId: predictionScores.userId,
      points: predictionScores.points,
    })
    .from(predictionScores)
    .where(eq(predictionScores.matchId, matchId))
    .orderBy(desc(predictionScores.scoredAt));

  const recentMap = new Map<number, number[]>();
  for (const r of recentRows) {
    const arr = recentMap.get(r.userId) ?? [];
    if (arr.length < 5) arr.push(r.points);
    recentMap.set(r.userId, arr);
  }

  // Deterministic ranking and tie-breaking:
  // 1. totalPoints DESC
  // 2. exactCount DESC
  // 3. predictionsMade ASC (higher efficiency wins ties)
  // 4. userId ASC
  const sorted = rows
    .map((row) => {
      const made = countMap.get(row.userId) ?? 0;
      const scored = row.exactCount + row.adjacentCount;
      return {
        userId: row.userId,
        name: row.name,
        avatarUrl: row.avatarUrl,
        totalPoints: row.totalPoints,
        predictionsMade: made,
        exactCount: row.exactCount,
        adjacentCount: row.adjacentCount,
        accuracy: scored > 0 ? Math.round((row.exactCount / scored) * 100) : 0,
        recentPoints: recentMap.get(row.userId) ?? [],
      };
    })
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.exactCount !== a.exactCount) return b.exactCount - a.exactCount;
      if (a.predictionsMade !== b.predictionsMade) return a.predictionsMade - b.predictionsMade;
      return a.userId - b.userId;
    });

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}

export async function buildGroundedSnapshot(matchId: string): Promise<GroundedMatchSnapshot | null> {
  const detail = await getMatchDetail(matchId);
  if (!detail) return null;

  const { match, innings: inningsStats, requiredRunRate } = detail;

  let leadingTeam = 'Match has not started yet.';
  if (match.resultSummary) {
    leadingTeam = match.resultSummary;
  } else if (inningsStats.length >= 2 && match.currentInnings === 2 && match.target) {
    const chasing = inningsStats[1];
    const need = match.target - chasing.totalRuns;
    const remBalls = Math.max(0, match.oversLimit * 6 - chasing.legalBalls);
    if (need <= 0) {
      leadingTeam = `${chasing.battingTeam} have reached the target of ${match.target}.`;
    } else {
      leadingTeam = `${chasing.battingTeam} need ${need} runs from ${remBalls} balls to beat ${chasing.bowlingTeam}.`;
    }
  } else if (inningsStats.length >= 1) {
    const first = inningsStats[0];
    leadingTeam = `${first.battingTeam} are batting first on ${first.totalRuns}/${first.wickets} in ${first.overs} overs (run rate ${first.runRate}).`;
  }

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    venue: match.venue,
    format: match.format,
    oversLimit: match.oversLimit,
    teamA: match.teamA,
    teamB: match.teamB,
    currentInnings: match.currentInnings,
    target: match.target,
    requiredRunRate,
    leadingTeam,
    innings: inningsStats.map((i) => ({
      inningsNumber: i.inningsNumber,
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      totalRuns: i.totalRuns,
      wickets: i.wickets,
      overs: i.overs,
      legalBalls: i.legalBalls,
      runRate: i.runRate,
      extras: i.extras,
      wides: i.wides,
      noBalls: i.noBalls,
      byes: i.byes,
      legByes: i.legByes,
      fours: i.fours,
      sixes: i.sixes,
      topScorer: i.topScorer
        ? {
            name: i.topScorer.name,
            runs: i.topScorer.runs,
            balls: i.topScorer.balls,
            strikeRate: i.topScorer.strikeRate,
          }
        : null,
      previousOverNumber: i.previousOverNumber,
      previousOverRuns: i.previousOverRuns,
      currentPartnership: i.currentPartnership,
      batters: i.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
        isOut: b.isOut,
      })),
      bowlers: i.bowlers.map((bw) => ({
        name: bw.name,
        overs: bw.overs,
        runs: bw.runs,
        wickets: bw.wickets,
        economy: bw.economy,
        wides: bw.wides,
        noBalls: bw.noBalls,
      })),
      overTotals: i.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        isComplete: o.isComplete,
      })),
    })),
  };
}

export async function getRecentChat(matchId: string, limit = 80) {
  return db
    .select({
      id: chatMessages.id,
      matchId: chatMessages.matchId,
      userId: chatMessages.userId,
      userName: chatMessages.userName,
      userAvatar: chatMessages.userAvatar,
      text: chatMessages.text,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .where(and(eq(chatMessages.matchId, matchId), eq(chatMessages.isBlocked, false)))
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit)
    .then((rows) => rows.reverse());
}
