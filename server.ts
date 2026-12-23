import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as dotenv from 'dotenv';
import { db } from './src/db/index.ts';
import { describeDbError, ensureSchema } from './src/db/bootstrap.ts';
import {
  balls,
  chatMessages,
  matches,
  predictions,
  predictionScores,
  users,
} from './src/db/schema.ts';
import {
  authenticateToken,
  hashPassword,
  requireAdmin,
  requireAuth,
  resolveInitialRole,
  signAppToken,
  toPublicUser,
  verifyPassword,
  type AuthRequest,
} from './src/server/auth.ts';
import { resolvedFirebaseConfig } from './src/lib/firebase-admin.ts';
import {
  buildGroundedSnapshot,
  ensureSeeded,
  getBallsSince,
  getLeaderboard,
  getMatchDetail,
  getMatchesWithSummaries,
  getRecentChat,
} from './src/server/matchService.ts';
import { askMatchGrounded, isGeminiConfigured, moderateChatMessage } from './src/server/ai.ts';
import { generateNextDeliveryForMatch, startDemoSimulator, stopDemoSimulator } from './src/server/simulator.ts';
import { wsHub } from './src/server/wsHub.ts';
import { isValidBucket } from './src/shared/cricket.ts';

dotenv.config();

const PORT = Number(process.env['PORT'] || 3000);
const isProd = process.env['NODE_ENV'] === 'production';

// Sliding-window server-side rate limiter for fan chat: max 5 messages per user in 10 seconds.
const chatTimestamps = new Map<number, number[]>();
const CHAT_WINDOW_MS = 10_000;
const CHAT_MAX_MESSAGES = 5;

function checkChatRateLimit(userId: number): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now();
  const prev = (chatTimestamps.get(userId) ?? []).filter((ts) => now - ts < CHAT_WINDOW_MS);
  if (prev.length >= CHAT_MAX_MESSAGES) {
    const oldest = prev[0];
    chatTimestamps.set(userId, prev);
    return { allowed: false, retryAfterMs: Math.max(200, CHAT_WINDOW_MS - (now - oldest)) };
  }
  prev.push(now);
  chatTimestamps.set(userId, prev);
  return { allowed: true, retryAfterMs: 0 };
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline browser security headers (omit X-Frame-Options so preview iframe continues to render).
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    next();
  });

  const allowedOrigins = new Set(
    (process.env['CORS_ORIGINS'] || '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean),
  );
  const appUrlRaw = process.env['APP_URL']?.trim();
  if (appUrlRaw) {
    try {
      allowedOrigins.add(new URL(appUrlRaw).origin.toLowerCase());
    } catch {
      // Ignore placeholder or malformed APP_URL values such as MY_APP_URL.
    }
  }

  const isAllowedOrigin = (req: Request, origin: string | undefined): boolean => {
    if (!origin) return true;
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      return false;
    }
    const normalizedOrigin = parsedOrigin.origin.toLowerCase();
    if (allowedOrigins.has(normalizedOrigin)) return true;

    // Allow strictly same-origin requests behind reverse proxies (Cloud Run / Render / Vite dev).
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const requestHost = (forwardedHost || String(req.headers.host || '')).trim().toLowerCase();
    return Boolean(requestHost) && parsedOrigin.host.toLowerCase() === requestHost;
  };

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && req.path.startsWith('/api/') && !isAllowedOrigin(req, origin)) {
      res.status(403).json({ error: 'Cross-origin request denied.' });
      return;
    }
    next();
  });

  app.use(
    cors((req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      if (isAllowedOrigin(req as Request, origin)) {
        callback(null, { origin: origin || false, credentials: false });
      } else {
        callback(null, { origin: false, credentials: false });
      }
    }),
  );

  app.use(express.json({ limit: '1mb' }));

  // =========================================================
  // HEALTH & FIREBASE PUBLIC CONFIG (Never hostname-overridden)
  // =========================================================

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'krikbuzz-live',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/firebase-config', (_req: Request, res: Response) => {
    const configured = Boolean(
      resolvedFirebaseConfig.projectId &&
        resolvedFirebaseConfig.authDomain &&
        resolvedFirebaseConfig.apiKey,
    );
    res.json({
      configured,
      config: {
        projectId: resolvedFirebaseConfig.projectId,
        authDomain: resolvedFirebaseConfig.authDomain,
        apiKey: resolvedFirebaseConfig.apiKey,
        appId: resolvedFirebaseConfig.appId,
        storageBucket: resolvedFirebaseConfig.storageBucket,
        messagingSenderId: resolvedFirebaseConfig.messagingSenderId,
      },
    });
  });

  // =========================================================
  // AUTHENTICATION (Competition Contract + Firebase Sync)
  // =========================================================

  const signupSchema = z.object({
    email: z.string().email().max(180),
    password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
    name: z.string().trim().min(1, 'Name is required.').max(80),
  });

  app.post('/api/auth/signup', async (req: Request, res: Response) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup data.' });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const { password, name } = parsed.data;

    try {
      await ensureSchema();
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      // Never trust role from request body; resolve strictly server-side.
      const role = resolveInitialRole(email);
      const inserted = await db
        .insert(users)
        .values({
          email,
          name,
          passwordHash: hashPassword(password),
          role,
        })
        .returning();

      const publicUser = toPublicUser(inserted[0]);
      const token = signAppToken({ id: publicUser.id, email: publicUser.email });
      res.status(201).json({ token, user: publicUser });
    } catch (error: unknown) {
      const safe = describeDbError(error, 'Unable to create account. Please try again.');
      console.error('Signup error:', { code: safe.code, message: safe.logMessage });
      res.status(safe.status).json({ error: safe.userMessage });
    }
  });

  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    try {
      await ensureSchema();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0 || !verifyPassword(parsed.data.password, rows[0].passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const publicUser = toPublicUser(rows[0]);
      const token = signAppToken({ id: publicUser.id, email: publicUser.email });
      res.json({ token, user: publicUser });
    } catch (error: unknown) {
      const safe = describeDbError(error, 'Unable to sign in right now.');
      console.error('Login error:', { code: safe.code, message: safe.logMessage });
      res.status(safe.status).json({ error: safe.userMessage });
    }
  });

  app.post('/api/auth/firebase-sync', async (req: Request, res: Response) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Firebase ID token.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    try {
      const user = await authenticateToken(token);
      if (!user) {
        res.status(401).json({ error: 'Invalid Firebase ID token.' });
        return;
      }
      res.json({ user });
    } catch (error: unknown) {
      const safe = describeDbError(error, 'Unable to sync Google account.');
      console.error('Firebase sync error:', { code: safe.code, message: safe.logMessage });
      res.status(safe.status).json({ error: safe.userMessage });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const statsRows = await db
        .select({
          totalPoints: sql<number>`COALESCE(SUM(${predictionScores.points}), 0)::int`,
          exactCount: sql<number>`COALESCE(SUM(CASE WHEN ${predictionScores.points} = 10 THEN 1 ELSE 0 END), 0)::int`,
          scoredCount: sql<number>`COUNT(${predictionScores.id})::int`,
        })
        .from(predictionScores)
        .where(eq(predictionScores.userId, user.id));

      const predCountRows = await db
        .select({
          totalPredictions: sql<number>`COUNT(*)::int`,
          matchesParticipated: sql<number>`COUNT(DISTINCT ${predictions.matchId})::int`,
        })
        .from(predictions)
        .where(eq(predictions.userId, user.id));

      const recentActivity = await db
        .select()
        .from(predictions)
        .where(eq(predictions.userId, user.id))
        .orderBy(desc(predictions.createdAt))
        .limit(12);

      const s = statsRows[0];
      const p = predCountRows[0];
      res.json({
        user,
        stats: {
          totalPoints: s?.totalPoints ?? 0,
          exactCount: s?.exactCount ?? 0,
          scoredCount: s?.scoredCount ?? 0,
          totalPredictions: p?.totalPredictions ?? 0,
          matchesParticipated: p?.matchesParticipated ?? 0,
          accuracy:
            s && s.scoredCount > 0 ? Math.round((s.exactCount / s.scoredCount) * 100) : 0,
        },
        recentActivity,
      });
    } catch (error) {
      console.error('Profile stats error:', error);
      res.status(500).json({ error: 'Failed to load profile stats.' });
    }
  });

  const updateProfileSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || /^https?:\/\//i.test(v), 'Avatar URL must use http or https.')
      .optional(),
  });

  app.patch('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }

    const user = req.authUser!;
    try {
      const updated = await db
        .update(users)
        .set({
          name: parsed.data.name ?? user.name,
          avatarUrl: parsed.data.avatarUrl !== undefined ? parsed.data.avatarUrl || null : user.avatarUrl,
        })
        .where(eq(users.id, user.id))
        .returning();

      res.json({ user: toPublicUser(updated[0]) });
    } catch (error) {
      console.error('Profile update error:', error);
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  });

  // =========================================================
  // MATCHES & BALL HISTORY (Exact Competition Contract)
  // =========================================================

  app.get('/api/matches', async (_req: Request, res: Response) => {
    try {
      const list = await getMatchesWithSummaries();
      res.json({ matches: list });
    } catch (error) {
      console.error('GET /api/matches error:', error);
      res.status(500).json({ error: 'Failed to load matches.' });
    }
  });

  app.get('/api/matches/:id', async (req: Request, res: Response) => {
    try {
      const detail = await getMatchDetail(req.params.id);
      if (!detail) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      res.json(detail);
    } catch (error) {
      console.error('GET /api/matches/:id error:', error);
      res.status(500).json({ error: 'Failed to load match details.' });
    }
  });

  app.get('/api/matches/:id/balls', async (req: Request, res: Response) => {
    const matchId = req.params.id;
    const sinceParam = Number(req.query['since'] ?? 0);
    const since = Number.isFinite(sinceParam) ? Math.max(0, Math.floor(sinceParam)) : 0;

    try {
      const ballList = await getBallsSince(matchId, since);
      res.json({ balls: ballList });
    } catch (error) {
      console.error('GET /api/matches/:id/balls error:', error);
      res.status(500).json({ error: 'Failed to load ball history.' });
    }
  });

  // =========================================================
  // PREDICTIONS & LIVE LEADERBOARD
  // =========================================================

  app.get('/api/matches/:id/predictions', requireAuth, async (req: AuthRequest, res: Response) => {
    const matchId = req.params.id;
    const userId = req.authUser!.id;
    try {
      const rows = await db
        .select()
        .from(predictions)
        .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, userId)))
        .orderBy(desc(predictions.innings), desc(predictions.over));
      res.json({ predictions: rows });
    } catch (error) {
      console.error('GET predictions error:', error);
      res.status(500).json({ error: 'Failed to load predictions.' });
    }
  });

  app.post('/api/matches/:id/predictions', requireAuth, async (req: AuthRequest, res: Response) => {
    const matchId = req.params.id;
    const userId = req.authUser!.id;
    const inningsNum = Number(req.body?.innings);
    const overNum = Number(req.body?.over);
    const bucket = req.body?.bucket;

    if (!Number.isInteger(inningsNum) || inningsNum < 1 || inningsNum > 2) {
      res.status(400).json({ error: 'innings must be 1 or 2.' });
      return;
    }
    if (!Number.isInteger(overNum) || overNum < 1) {
      res.status(400).json({ error: 'over must be a positive integer.' });
      return;
    }
    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", or "11+".' });
      return;
    }

    try {
      await ensureSeeded();
      const matchRows = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
      if (matchRows.length === 0) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const match = matchRows[0];
      if (inningsNum < match.currentInnings) {
        res.status(409).json({ error: 'This innings is already locked.' });
        return;
      }

      // Lock immediately once ANY ball of that over (or a later over) has started.
      const startedRows = await db
        .select({ over: balls.over })
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            eq(balls.innings, inningsNum),
            sql`${balls.over} >= ${overNum}`,
          ),
        )
        .limit(1);

      if (startedRows.length > 0) {
        res.status(409).json({
          error: `Predictions for innings ${inningsNum}, over ${overNum} are locked because the over has already started.`,
        });
        return;
      }

      // Check duplicate explicitly for a clean 409 message; DB unique index backs this atomically.
      const inserted = await db
        .insert(predictions)
        .values({
          matchId,
          userId,
          innings: inningsNum,
          over: overNum,
          bucket,
          status: 'pending',
        })
        .onConflictDoNothing({
          target: [predictions.matchId, predictions.userId, predictions.innings, predictions.over],
        })
        .returning();

      if (inserted.length === 0) {
        res.status(409).json({
          error: `You have already submitted a prediction for innings ${inningsNum}, over ${overNum}.`,
        });
        return;
      }

      res.status(201).json({ prediction: inserted[0] });
    } catch (error) {
      console.error('POST prediction error:', error);
      res.status(500).json({ error: 'Failed to submit prediction.' });
    }
  });

  app.get('/api/matches/:id/leaderboard', async (req: Request, res: Response) => {
    try {
      const entries = await getLeaderboard(req.params.id);
      res.json({ matchId: req.params.id, leaderboard: entries });
    } catch (error) {
      console.error('GET leaderboard error:', error);
      res.status(500).json({ error: 'Failed to load leaderboard.' });
    }
  });

  // =========================================================
  // FAN CHAT (Rate Limit 5/10s -> 429 + AI Moderation -> 422)
  // =========================================================

  app.get('/api/matches/:id/chat', async (req: Request, res: Response) => {
    try {
      const messages = await getRecentChat(req.params.id);
      res.json({ messages });
    } catch (error) {
      console.error('GET chat error:', error);
      res.status(500).json({ error: 'Failed to load chat history.' });
    }
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthRequest, res: Response) => {
    const matchId = req.params.id;
    const user = req.authUser!;
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!rawText) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }
    if (rawText.length > 400) {
      res.status(400).json({ error: 'Message must be 400 characters or fewer.' });
      return;
    }

    // 1) Enforce rate limit (max 5 messages per user in 10 seconds -> HTTP 429)
    const rate = checkChatRateLimit(user.id);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 messages per 10 seconds.',
        retryAfterMs: rate.retryAfterMs,
      });
      return;
    }

    try {
      // 2) Server-side AI moderation (HTTP 422 when blocked)
      const mod = await moderateChatMessage(rawText);
      if (mod.blocked) {
        await db.insert(chatMessages).values({
          matchId,
          userId: user.id,
          userName: user.name,
          userAvatar: user.avatarUrl,
          text: rawText,
          isBlocked: true,
          moderationReason: mod.reason || 'Blocked by moderation policy.',
        });
        res.status(422).json({
          error: mod.reason || 'Message blocked by moderation.',
          reason: mod.reason || 'Abusive or disallowed language detected.',
          engine: mod.engine,
        });
        return;
      }

      const inserted = await db
        .insert(chatMessages)
        .values({
          matchId,
          userId: user.id,
          userName: user.name,
          userAvatar: user.avatarUrl,
          text: rawText,
          isBlocked: false,
        })
        .returning({
          id: chatMessages.id,
          matchId: chatMessages.matchId,
          userId: chatMessages.userId,
          userName: chatMessages.userName,
          userAvatar: chatMessages.userAvatar,
          text: chatMessages.text,
          createdAt: chatMessages.createdAt,
        });

      const saved = inserted[0];
      wsHub.broadcastEvent(matchId, { type: 'chat', message: saved });
      res.status(201).json({ message: saved });
    } catch (error) {
      console.error('POST chat error:', error);
      res.status(500).json({ error: 'Unable to deliver chat message.' });
    }
  });

  // =========================================================
  // ASK THE MATCH (Strictly Grounded in Stored Match Data)
  // =========================================================

  app.post('/api/matches/:id/ask', async (req: Request, res: Response) => {
    const matchId = req.params.id;
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';

    if (!question) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    if (question.length > 350) {
      res.status(400).json({ error: 'Question must be 350 characters or fewer.' });
      return;
    }

    try {
      const snapshot = await buildGroundedSnapshot(matchId);
      if (!snapshot) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }
      const result = await askMatchGrounded(question, snapshot);
      res.json({
        answer: result.answer,
        refused: result.refused,
        engine: result.engine,
        matchId,
        groundedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('POST ask error:', error);
      res.status(500).json({ error: 'Unable to answer question right now.' });
    }
  });

  // =========================================================
  // ADMIN SIMULATION & DASHBOARD (Server Role Enforced: 403)
  // =========================================================

  app.post(
    '/api/matches/:id/simulate',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const matchId = req.params.id;
      const action = req.body?.action || 'ball';

      try {
        await ensureSeeded();

        if (action === 'pause' || action === 'resume') {
          const paused = action === 'pause';
          const updated = await db
            .update(matches)
            .set({ simPaused: paused })
            .where(eq(matches.id, matchId))
            .returning();
          if (updated.length === 0) {
            res.status(404).json({ error: 'Match not found.' });
            return;
          }
          wsHub.broadcastEvent(matchId, { type: 'sim_state', simPaused: paused });
          res.json({ ok: true, matchId, simPaused: paused });
          return;
        }

        const override =
          req.body?.runsBatter !== undefined ||
          req.body?.extraType !== undefined ||
          req.body?.isWicket !== undefined
            ? {
                runsBatter: req.body.runsBatter,
                runsExtras: req.body.runsExtras,
                extraType: req.body.extraType ?? null,
                isWicket: Boolean(req.body.isWicket),
                wicketType: req.body.wicketType ?? null,
              }
            : undefined;

        const emitted = await generateNextDeliveryForMatch(matchId, override);
        res.status(201).json({
          ok: true,
          ball: emitted.ball,
          scoreboard: emitted.scoreboard,
          overCompleted: emitted.overCompleted,
        });
      } catch (error) {
        console.error('POST simulate error:', error);
        res.status(500).json({ error: 'Failed to simulate delivery.' });
      }
    },
  );

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        await ensureSeeded();
        const matchList = await getMatchesWithSummaries();
        const userRows = await db
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            avatarUrl: users.avatarUrl,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(desc(users.createdAt))
          .limit(50);

        const blockedChats = await db
          .select()
          .from(chatMessages)
          .where(eq(chatMessages.isBlocked, true))
          .orderBy(desc(chatMessages.createdAt))
          .limit(30);

        const [{ totalBalls }] = await db
          .select({ totalBalls: sql<number>`COUNT(*)::int` })
          .from(balls);
        const [{ totalPredictions }] = await db
          .select({ totalPredictions: sql<number>`COUNT(*)::int` })
          .from(predictions);
        const [{ totalMessages }] = await db
          .select({ totalMessages: sql<number>`COUNT(*)::int` })
          .from(chatMessages);

        res.json({
          system: {
            status: 'ok',
            connectedWsClients: wsHub.getConnectedCount(),
            aiConfigured: isGeminiConfigured(),
            firebaseProjectId: resolvedFirebaseConfig.projectId,
            firebaseAuthDomain: resolvedFirebaseConfig.authDomain,
            totalBalls,
            totalPredictions,
            totalMessages,
            blockedCount: blockedChats.length,
          },
          matches: matchList,
          users: userRows,
          blockedChats,
        });
      } catch (error) {
        console.error('GET admin overview error:', error);
        res.status(500).json({ error: 'Failed to load admin overview.' });
      }
    },
  );

  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const targetId = Number(req.params.id);
      const nextRole = req.body?.role;
      if (!Number.isInteger(targetId) || targetId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      if (nextRole !== 'fan' && nextRole !== 'admin') {
        res.status(400).json({ error: 'role must be "fan" or "admin".' });
        return;
      }
      if (targetId === req.authUser!.id && nextRole !== 'admin') {
        res.status(400).json({ error: 'You cannot revoke your own admin role.' });
        return;
      }

      try {
        const updated = await db
          .update(users)
          .set({ role: nextRole })
          .where(eq(users.id, targetId))
          .returning();
        if (updated.length === 0) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }
        res.json({ user: toPublicUser(updated[0]) });
      } catch (error) {
        console.error('PATCH role error:', error);
        res.status(500).json({ error: 'Failed to update role.' });
      }
    },
  );

  // Safe JSON error handler for malformed request bodies and unexpected API failures.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    console.error('Unhandled request error:', req.method, req.path, err);
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    next(err);
  });

  // =========================================================
  // VITE MIDDLEWARE (Dev) / STATIC ASSETS (Prod)
  // =========================================================

  const server = http.createServer(app);
  wsHub.attach(server);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Krikbuzz Live server running on http://0.0.0.0:${PORT}`);
    // Ensure required PostgreSQL tables exist (non-destructive CREATE TABLE IF NOT EXISTS)
    // before starting the always-live demo simulator.
    ensureSchema()
      .then(() => {
        console.log('[db] Schema verified and ready.');
        startDemoSimulator();
      })
      .catch((err) => {
        const safe = describeDbError(err, 'Database initialization failed.');
        console.error('[db] Startup schema error:', { code: safe.code, message: safe.logMessage });
        startDemoSimulator();
      });
  });

  const shutdown = () => {
    stopDemoSimulator();
    wsHub.close();
    server.close(() => process.exit(0));
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

createServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
