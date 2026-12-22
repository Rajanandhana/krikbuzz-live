import { GoogleGenAI } from '@google/genai';
import type { BallRecord, ComputedInningsScore } from '../shared/cricket.ts';

const GEMINI_MODEL = 'gemini-helium';

let cachedAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env['GEMINI_API_KEY'];
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export function deterministicFallbackCommentary(ball: BallRecord): string {
  if (ball.isWicket) {
    return `WICKET! ${ball.playerOut || ball.batter} departs (${ball.wicketType || 'out'}) as ${ball.bowler} strikes in over ${ball.over}.`;
  }
  const ex = ball.extraType?.toLowerCase();
  if (ex === 'wide') {
    return `Wide ball from ${ball.bowler}; ${ball.runsExtras} extra${ball.runsExtras === 1 ? '' : 's'} added to the total.`;
  }
  if (ex === 'no-ball' || ex === 'noball') {
    return `No-ball called against ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} off the delivery and a free hit follows.`;
  }
  if (ex === 'bye' || ex === 'leg-bye') {
    return `${ball.runsExtras} ${ex === 'bye' ? 'bye' : 'leg-bye'}${ball.runsExtras === 1 ? '' : 's'} conceded on delivery ${ball.over}.${ball.ballInOver}.`;
  }
  if (ball.runsBatter === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} cleanly over the boundary rope.`;
  }
  if (ball.runsBatter === 4) {
    return `FOUR! ${ball.batter} threads the gap off ${ball.bowler} to the fence.`;
  }
  if (ball.runsBatter === 0) {
    return `Dot ball — tight line from ${ball.bowler}, defended solidly by ${ball.batter}.`;
  }
  return `${ball.batter} picks up ${ball.runsBatter} run${ball.runsBatter === 1 ? '' : 's'} off ${ball.bowler} on ${ball.over}.${ball.ballInOver}.`;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI request timed out')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateBallCommentary(params: {
  ball: BallRecord;
  battingTeam: string;
  bowlingTeam: string;
  score: string;
}): Promise<{ line: string; source: 'gemini' | 'fallback' }> {
  const ai = getAiClient();
  if (!ai) {
    return { line: deterministicFallbackCommentary(params.ball), source: 'fallback' };
  }

  try {
    const prompt = JSON.stringify({
      battingTeam: params.battingTeam,
      bowlingTeam: params.bowlingTeam,
      score: params.score,
      overBall: `${params.ball.over}.${params.ball.ballInOver}`,
      batter: params.ball.batter,
      bowler: params.ball.bowler,
      runsBatter: params.ball.runsBatter,
      runsExtras: params.ball.runsExtras,
      totalRuns: params.ball.totalRuns,
      extraType: params.ball.extraType,
      isWicket: params.ball.isWicket,
      wicketType: params.ball.wicketType,
      playerOut: params.ball.playerOut,
    });

    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        input: prompt,
        system_instruction:
          'You are a crisp TV cricket commentator. Write EXACTLY one energetic, concise sentence (under 22 words) describing this exact delivery using only the supplied JSON fields. Do not invent fielders, speeds, stadium weather, or past records.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      6000,
    );

    const text = interaction.output_text?.trim().replace(/\s+/g, ' ');
    if (!text) {
      return { line: deterministicFallbackCommentary(params.ball), source: 'fallback' };
    }
    return { line: text.slice(0, 220), source: 'gemini' };
  } catch (error) {
    console.warn('Gemini commentary unavailable, using structured fallback:', error instanceof Error ? error.message : 'error');
    return { line: deterministicFallbackCommentary(params.ball), source: 'fallback' };
  }
}

const SEVERE_ABUSE_PATTERNS = [
  /\b(fuck|fucking|fucker|shithead|bitch|asshole|bastard|dickhead|motherfucker|cunt|slut|whore)\b/i,
  /\b(kill yourself|kys|die idiot|go die|i will kill you|murder you)\b/i,
  /\b(nigger|faggot|retard|spic|chink|kike)\b/i,
];

function quickLocalModeration(text: string): { blocked: boolean; reason: string | null } {
  for (const regex of SEVERE_ABUSE_PATTERNS) {
    if (regex.test(text)) {
      return {
        blocked: true,
        reason: 'Message contains abusive or harassing language not allowed in fan chat.',
      };
    }
  }
  return { blocked: false, reason: null };
}

export async function moderateChatMessage(
  text: string,
): Promise<{ blocked: boolean; reason: string | null; engine: 'gemini' | 'policy' }> {
  const localCheck = quickLocalModeration(text);
  if (localCheck.blocked) {
    return { blocked: true, reason: localCheck.reason, engine: 'policy' };
  }

  const ai = getAiClient();
  if (!ai) {
    // Secondary safe heuristic check when Gemini key is absent: never silently allow obvious abuse.
    const abuseHeuristic = /\b(hate you|stupid idiot|trash player|scam|spam link|http:\/\/|https:\/\/bit\.ly)\b/i;
    if (abuseHeuristic.test(text)) {
      return {
        blocked: true,
        reason: 'Message flagged by community safety filter.',
        engine: 'policy',
      };
    }
    return { blocked: false, reason: null, engine: 'policy' };
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        input: `Classify this live cricket fan chat message for harassment, hate speech, profanity, violent threats, sexual content, or severe toxicity. Passionate sports banter (e.g. "What a shot!", "Come on bowlers!", "Unlucky out!") MUST be allowed.\n\nMessage: ${JSON.stringify(text)}`,
        system_instruction:
          'Return strictly JSON matching the requested schema. Set blocked=true only for abusive, hateful, threatening, profane, or harassing content.',
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              blocked: { type: 'boolean' },
              reason: { type: 'string' },
            },
            required: ['blocked', 'reason'],
          },
        },
        store: false,
      }),
      5000,
    );

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new Error('Empty moderation response');
    }
    const parsed = JSON.parse(raw) as { blocked?: boolean; reason?: string };
    return {
      blocked: Boolean(parsed.blocked),
      reason: parsed.blocked
        ? parsed.reason || 'Message blocked by AI safety moderation.'
        : null,
      engine: 'gemini',
    };
  } catch (error) {
    console.warn('AI moderation fallback triggered:', error instanceof Error ? error.message : 'error');
    // Fail-safe: block suspiciously aggressive text when AI moderation cannot complete.
    const fallbackFlag = /\b(idiot|moron|loser|dumb|shut up|stfu|suck|trash|cheat|fix match|kill|attack|abuse)\b/i;
    if (fallbackFlag.test(text)) {
      return {
        blocked: true,
        reason: 'Message blocked by safety policy while AI moderation is temporarily unavailable.',
        engine: 'policy',
      };
    }
    return { blocked: false, reason: null, engine: 'policy' };
  }
}

export interface GroundedMatchSnapshot {
  matchId: string;
  title: string;
  status: string;
  venue: string;
  format: string;
  oversLimit: number;
  teamA: string;
  teamB: string;
  currentInnings: number;
  target: number | null;
  requiredRunRate: number | null;
  leadingTeam: string;
  innings: Array<{
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    overs: string;
    legalBalls: number;
    runRate: number;
    extras: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    fours: number;
    sixes: number;
    topScorer: { name: string; runs: number; balls: number; strikeRate: number } | null;
    previousOverNumber: number | null;
    previousOverRuns: number | null;
    currentPartnership: { runs: number; balls: number; batters: string[] };
    batters: Array<{ name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; isOut: boolean }>;
    bowlers: Array<{ name: string; overs: string; runs: number; wickets: number; economy: number; wides: number; noBalls: number }>;
    overTotals: Array<{ over: number; runs: number; wickets: number; isComplete: boolean }>;
  }>;
}

function deterministicGroundedAnswer(question: string, snapshot: GroundedMatchSnapshot): { answer: string; refused: boolean } {
  const q = question.toLowerCase();
  const active =
    snapshot.innings.find((i) => i.inningsNumber === snapshot.currentInnings) ||
    snapshot.innings[snapshot.innings.length - 1];

  if (!active || (active.legalBalls === 0 && active.totalRuns === 0 && active.extras === 0)) {
    return {
      answer: 'The available match data does not yet contain any bowled deliveries to answer that question.',
      refused: true,
    };
  }

  if (q.includes('top scorer') || q.includes('highest scorer') || q.includes('most runs')) {
    if (!active.topScorer) {
      return { answer: 'The available match data does not yet have a recorded top scorer.', refused: true };
    }
    return {
      answer: `${active.topScorer.name} is the top scorer in innings ${active.inningsNumber} with ${active.topScorer.runs} runs off ${active.topScorer.balls} balls (SR ${active.topScorer.strikeRate}).`,
      refused: false,
    };
  }

  if (q.includes('wicket')) {
    return {
      answer: `${active.wickets} wicket${active.wickets === 1 ? '' : 's'} have fallen in innings ${active.inningsNumber} (${active.battingTeam} are ${active.totalRuns}/${active.wickets} in ${active.overs} overs).`,
      refused: false,
    };
  }

  if (q.includes('run rate')) {
    const rrrText =
      snapshot.requiredRunRate !== null ? ` Required run rate is ${snapshot.requiredRunRate}.` : '';
    return {
      answer: `The current run rate for ${active.battingTeam} is ${active.runRate} runs per over (${active.totalRuns}/${active.wickets} in ${active.overs} overs).${rrrText}`,
      refused: false,
    };
  }

  if (q.includes('previous over') || q.includes('last over')) {
    if (active.previousOverNumber === null || active.previousOverRuns === null) {
      return {
        answer: 'No completed over is recorded yet in the available match data.',
        refused: true,
      };
    }
    return {
      answer: `Over ${active.previousOverNumber} produced ${active.previousOverRuns} run${active.previousOverRuns === 1 ? '' : 's'}.`,
      refused: false,
    };
  }

  if (q.includes('partnership')) {
    const pair = active.currentPartnership.batters.length
      ? active.currentPartnership.batters.join(' and ')
      : 'the current batters';
    return {
      answer: `The current partnership between ${pair} is ${active.currentPartnership.runs} runs off ${active.currentPartnership.balls} legal balls.`,
      refused: false,
    };
  }

  if (q.includes('leading') || q.includes('winning') || q.includes('ahead')) {
    return {
      answer: snapshot.leadingTeam,
      refused: false,
    };
  }

  if (q.includes('extra') || q.includes('wide') || q.includes('no-ball') || q.includes('no ball')) {
    return {
      answer: `${active.battingTeam} have ${active.extras} extras (${active.wides} wides, ${active.noBalls} no-balls, ${active.byes} byes, ${active.legByes} leg-byes).`,
      refused: false,
    };
  }

  if (q.includes('how many runs') || q.includes('score') || q.includes('total')) {
    return {
      answer: `${active.battingTeam} have scored ${active.totalRuns}/${active.wickets} in ${active.overs} overs (run rate ${active.runRate}).`,
      refused: false,
    };
  }

  return {
    answer:
      'I can only answer using the stored match statistics (scores, wickets, run rate, top scorer, bowling figures, extras, partnerships, and over totals). The available match data cannot answer that question directly.',
    refused: true,
  };
}

export async function askMatchGrounded(
  question: string,
  snapshot: GroundedMatchSnapshot,
): Promise<{ answer: string; engine: 'gemini' | 'deterministic'; refused: boolean }> {
  const ai = getAiClient();
  if (!ai) {
    const res = deterministicGroundedAnswer(question, snapshot);
    return { answer: res.answer, engine: 'deterministic', refused: res.refused };
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        input: JSON.stringify({ question, matchSnapshot: snapshot }),
        system_instruction:
          'You are Krikbuzz Live\'s strictly grounded cricket statistician. Answer the user\'s question EXCLUSIVELY using exact values inside matchSnapshot. NEVER invent, estimate, extrapolate, or recall outside cricket stats, players, weather, pitch reports, historical records, win probabilities, or head-to-head stats. If matchSnapshot does not contain the exact data needed to answer, set refused=true and say clearly: "The available match data cannot answer this question." Keep answers crisp (1-3 sentences) and cite exact figures.',
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              answer: { type: 'string' },
              refused: { type: 'boolean' },
            },
            required: ['answer', 'refused'],
          },
        },
        store: false,
      }),
      8000,
    );

    const raw = interaction.output_text?.trim();
    if (!raw) throw new Error('Empty AI answer');
    const parsed = JSON.parse(raw) as { answer?: string; refused?: boolean };
    if (!parsed.answer) throw new Error('Malformed AI answer');
    return {
      answer: parsed.answer.trim(),
      engine: 'gemini',
      refused: Boolean(parsed.refused),
    };
  } catch (error) {
    console.warn('Gemini Ask the Match fallback triggered:', error instanceof Error ? error.message : 'error');
    const res = deterministicGroundedAnswer(question, snapshot);
    return { answer: res.answer, engine: 'deterministic', refused: res.refused };
  }
}

export async function generateInningsSummary(
  stats: ComputedInningsScore,
): Promise<string[]> {
  const fallbackHighlights = [
    `${stats.battingTeam} posted ${stats.totalRuns}/${stats.wickets} in ${stats.overs} overs at ${stats.runRate} RPO.`,
    stats.topScorer
      ? `${stats.topScorer.name} led the batting with ${stats.topScorer.runs} off ${stats.topScorer.balls} balls (SR ${stats.topScorer.strikeRate}).`
      : `Boundary tally reached ${stats.fours} fours and ${stats.sixes} sixes.`,
    stats.bowlers.length > 0
      ? (() => {
          const best = [...stats.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
          return `${best.name} topped the bowling attack with ${best.wickets}/${best.runs} in ${best.overs} overs.`;
        })()
      : `${stats.extras} extras were conceded across the innings.`,
  ];

  const ai = getAiClient();
  if (!ai) return fallbackHighlights;

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        input: JSON.stringify({
          battingTeam: stats.battingTeam,
          totalRuns: stats.totalRuns,
          wickets: stats.wickets,
          overs: stats.overs,
          runRate: stats.runRate,
          fours: stats.fours,
          sixes: stats.sixes,
          extras: stats.extras,
          topScorer: stats.topScorer,
          topBowler: stats.bowlers.length
            ? [...stats.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0]
            : null,
        }),
        system_instruction:
          'Generate EXACTLY 3 concise single-sentence highlights summarizing this completed cricket innings using only the provided JSON figures. Never invent stats.',
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              highlights: {
                type: 'array',
                items: { type: 'string' },
                minItems: 3,
                maxItems: 3,
              },
            },
            required: ['highlights'],
          },
        },
        store: false,
      }),
      7000,
    );

    const parsed = JSON.parse(interaction.output_text || '{}') as { highlights?: string[] };
    if (Array.isArray(parsed.highlights) && parsed.highlights.length === 3) {
      return parsed.highlights.map((h) => String(h).trim());
    }
    return fallbackHighlights;
  } catch {
    return fallbackHighlights;
  }
}
