import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { and, asc, eq, gt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { balls } from '../db/schema.ts';
import type { BallRecord } from '../shared/cricket.ts';

interface ClientEntry {
  ws: WebSocket;
  matchId: string;
  phase: 'replaying' | 'live';
  sentSeqs: Set<number>;
  liveBuffer: Array<{ seq: number; payload: string }>;
  isAlive: boolean;
}

class MatchWebSocketHub {
  private wss: WebSocketServer | null = null;
  private rooms = new Map<string, Set<ClientEntry>>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  public attach(server: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      try {
        const reqUrl = new URL(request.url || '/', 'http://localhost');
        if (reqUrl.pathname !== '/ws') {
          return;
        }
        this.wss!.handleUpgrade(request, socket, head, (ws) => {
          this.handleConnection(ws, reqUrl);
        });
      } catch {
        socket.destroy();
      }
    });

    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            client.ws.terminate();
            clients.delete(client);
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {
            clients.delete(client);
          }
        }
      }
    }, 25000);
  }

  public getConnectedCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.rooms.values()) {
      total += set.size;
    }
    return total;
  }

  private getOrCreateRoom(matchId: string): Set<ClientEntry> {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set<ClientEntry>();
      this.rooms.set(matchId, room);
    }
    return room;
  }

  private safeSend(ws: WebSocket, raw: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(raw);
      } catch {
        // Socket closing; cleaned up on close event
      }
    }
  }

  private async handleConnection(ws: WebSocket, reqUrl: URL): Promise<void> {
    const matchId = (reqUrl.searchParams.get('matchId') || 'demo').trim() || 'demo';
    const sinceRaw = reqUrl.searchParams.get('since');
    const parsedSince =
      sinceRaw !== null && sinceRaw !== '' && Number.isFinite(Number(sinceRaw))
        ? Math.max(0, Math.floor(Number(sinceRaw)))
        : 0;

    // Step 1: Register client in 'replaying' phase BEFORE querying DB so zero live balls are missed.
    const entry: ClientEntry = {
      ws,
      matchId,
      phase: 'replaying',
      sentSeqs: new Set<number>(),
      liveBuffer: [],
      isAlive: true,
    };

    const room = this.getOrCreateRoom(matchId);
    room.add(entry);

    ws.on('pong', () => {
      entry.isAlive = true;
    });

    ws.on('close', () => {
      room.delete(entry);
      if (room.size === 0) {
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      room.delete(entry);
    });

    try {
      // Step 2: Query PostgreSQL for every missed ball strictly after `since` in ascending seq order.
      const missedRows = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, parsedSince)))
        .orderBy(asc(balls.seq));

      // Step 3: Replay missed deliveries sequentially, recording sentSeqs for deduplication.
      for (const row of missedRows) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (entry.sentSeqs.has(row.seq)) continue;
        entry.sentSeqs.add(row.seq);
        const msg = JSON.stringify({
          type: 'ball',
          seq: row.seq,
          matchId,
          replayed: true,
          ball: {
            id: row.id,
            matchId: row.matchId,
            seq: row.seq,
            innings: row.innings,
            over: row.over,
            ballInOver: row.ballInOver,
            batter: row.batter,
            nonStriker: row.nonStriker,
            bowler: row.bowler,
            runsBatter: row.runsBatter,
            runsExtras: row.runsExtras,
            totalRuns: row.totalRuns,
            extraType: row.extraType,
            isLegal: row.isLegal,
            isWicket: row.isWicket,
            wicketType: row.wicketType,
            playerOut: row.playerOut,
            commentary: row.commentary,
            createdAt: row.createdAt,
          },
        });
        this.safeSend(ws, msg);
      }

      // Step 4: Drain any live deliveries that arrived during replay in ascending seq order without duplicates.
      if (entry.liveBuffer.length > 0) {
        entry.liveBuffer.sort((a, b) => a.seq - b.seq);
        for (const buffered of entry.liveBuffer) {
          if (entry.sentSeqs.has(buffered.seq)) continue;
          entry.sentSeqs.add(buffered.seq);
          this.safeSend(ws, buffered.payload);
        }
        entry.liveBuffer = [];
      }

      // Step 5: Transition atomically to live streaming and confirm sync complete.
      entry.phase = 'live';
      this.safeSend(
        ws,
        JSON.stringify({
          type: 'replay_complete',
          matchId,
          since: parsedSince,
          replayedCount: missedRows.length,
        }),
      );
    } catch (error) {
      console.error(`WebSocket replay error for match ${matchId}:`, error);
      // Still allow live events to flow after error so client isn't permanently stuck.
      entry.phase = 'live';
      this.safeSend(
        ws,
        JSON.stringify({
          type: 'error',
          message: 'Replay temporarily unavailable; switched to live updates.',
        }),
      );
    }
  }

  public broadcastBall(matchId: string, ball: BallRecord, extra?: { scoreboard?: unknown }): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    const payload = JSON.stringify({
      type: 'ball',
      seq: ball.seq,
      matchId,
      replayed: false,
      ball,
      ...(extra?.scoreboard ? { scoreboard: extra.scoreboard } : {}),
    });

    for (const client of room) {
      if (client.phase === 'replaying') {
        // Buffer until DB replay completes to prevent gaps or out-of-order frames.
        client.liveBuffer.push({ seq: ball.seq, payload });
      } else {
        if (!client.sentSeqs.has(ball.seq)) {
          client.sentSeqs.add(ball.seq);
          this.safeSend(client.ws, payload);
        }
      }
    }
  }

  public broadcastEvent(matchId: string, event: Record<string, unknown>): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;
    const raw = JSON.stringify({ ...event, matchId });
    for (const client of room) {
      this.safeSend(client.ws, raw);
    }
  }

  public close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.wss?.close();
    this.wss = null;
  }
}

export const wsHub = new MatchWebSocketHub();
