import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('fan'),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  format: text('format').notNull().default('T20'),
  tournament: text('tournament').notNull().default('Krikbuzz Premier Series'),
  venue: text('venue').notNull(),
  teamA: text('team_a').notNull(),
  teamAShort: text('team_a_short').notNull(),
  teamAColor: text('team_a_color').notNull().default('#16C7B7'),
  teamB: text('team_b').notNull(),
  teamBShort: text('team_b_short').notNull(),
  teamBColor: text('team_b_color').notNull().default('#FF9F43'),
  status: text('status').notNull().default('live'),
  currentInnings: integer('current_innings').notNull().default(1),
  oversLimit: integer('overs_limit').notNull().default(20),
  target: integer('target'),
  tossSummary: text('toss_summary'),
  resultSummary: text('result_summary'),
  isDemo: boolean('is_demo').notNull().default(false),
  currentSeq: integer('current_seq').notNull().default(0),
  simPaused: boolean('sim_paused').notNull().default(false),
  scheduledAt: timestamp('scheduled_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const innings = pgTable(
  'innings',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsNumber: integer('innings_number').notNull(),
    battingTeam: text('batting_team').notNull(),
    bowlingTeam: text('bowling_team').notNull(),
    totalRuns: integer('total_runs').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    status: text('status').notNull().default('in_progress'),
    summary: text('summary'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('innings_match_num_idx').on(table.matchId, table.inningsNumber)],
);

export const balls = pgTable(
  'balls',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    batter: text('batter').notNull(),
    nonStriker: text('non_striker').notNull().default(''),
    bowler: text('bowler').notNull(),
    runsBatter: integer('runs_batter').notNull().default(0),
    runsExtras: integer('runs_extras').notNull().default(0),
    totalRuns: integer('total_runs').notNull(),
    extraType: text('extra_type'),
    isLegal: boolean('is_legal').notNull().default(true),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    playerOut: text('player_out'),
    commentary: text('commentary'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('balls_match_seq_idx').on(table.matchId, table.seq),
    index('balls_match_innings_over_idx').on(table.matchId, table.innings, table.over),
  ],
);

export const predictions = pgTable(
  'predictions',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(),
    actualRuns: integer('actual_runs'),
    pointsAwarded: integer('points_awarded'),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('predictions_unique_user_over_idx').on(
      table.matchId,
      table.userId,
      table.innings,
      table.over,
    ),
  ],
);

export const predictionScores = pgTable(
  'prediction_scores',
  {
    id: serial('id').primaryKey(),
    predictionId: integer('prediction_id')
      .references(() => predictions.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    predictedBucket: text('predicted_bucket').notNull(),
    actualRuns: integer('actual_runs').notNull(),
    actualBucket: text('actual_bucket').notNull(),
    points: integer('points').notNull(),
    scoredAt: timestamp('scored_at').defaultNow().notNull(),
  },
  (table) => [index('prediction_scores_match_user_idx').on(table.matchId, table.userId)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userName: text('user_name').notNull(),
    userAvatar: text('user_avatar'),
    text: text('text').notNull(),
    isBlocked: boolean('is_blocked').notNull().default(false),
    moderationReason: text('moderation_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('chat_messages_match_created_idx').on(table.matchId, table.createdAt)],
);

export const aiCommentary = pgTable(
  'ai_commentary',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    ballSeq: integer('ball_seq').notNull(),
    line: text('line').notNull(),
    source: text('source').notNull().default('gemini'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ai_commentary_match_seq_idx').on(table.matchId, table.ballSeq)],
);
