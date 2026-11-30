import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  ConnectedPlayer,
  ControllerInputState,
  TVNavCommand,
  TVSection,
} from './src/types/playlink.ts';
import { playlinkStore } from './server/store.ts';

const PLAYER_COLORS: Record<1 | 2 | 3 | 4, string> = {
  1: '#00D4FF',
  2: '#FF4D6D',
  3: '#10B981',
  4: '#F59E0B',
};

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

interface SessionController {
  playerId: string;
  playerToken: string;
  slot: 1 | 2 | 3 | 4;
  name: string;
  color: string;
  deviceLabel: string;
  latencyMs: number;
  joinedAt: number;
  profileId?: string;
  ws: WebSocket | null;
  connected: boolean;
}

interface PlaylinkSession {
  sessionId: string;
  pairingCode: string;
  hostSecret: string;
  createdAt: number;
  expiresAt: number;
  activeSection: TVSection;
  activeGameId: string | null;
  tvWs: WebSocket | null;
  hostWs: WebSocket | null;
  controllers: Map<string, SessionController>;
}

const sessionsById = new Map<string, PlaylinkSession>();
const sessionIdByCode = new Map<string, string>();
const pairingAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function generatePairingCode(): string {
  for (let i = 0; i < 20; i++) {
    const code = String(crypto.randomInt(100000, 999999));
    if (!sessionIdByCode.has(code)) {
      return code;
    }
  }
  return String(Date.now()).slice(-6);
}

function clampAxis(val: unknown): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : 0;
  return Math.max(-1, Math.min(1, num));
}

function sanitizeInput(raw: unknown): ControllerInputState {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const ls = (typeof obj.leftStick === 'object' && obj.leftStick !== null ? obj.leftStick : {}) as Record<string, unknown>;
  const rs = (typeof obj.rightStick === 'object' && obj.rightStick !== null ? obj.rightStick : {}) as Record<string, unknown>;
  const dp = (typeof obj.dpad === 'object' && obj.dpad !== null ? obj.dpad : {}) as Record<string, unknown>;
  const bt = (typeof obj.buttons === 'object' && obj.buttons !== null ? obj.buttons : {}) as Record<string, unknown>;

  return {
    leftStick: { x: clampAxis(ls.x), y: clampAxis(ls.y) },
    rightStick: { x: clampAxis(rs.x), y: clampAxis(rs.y) },
    dpad: {
      up: Boolean(dp.up),
      down: Boolean(dp.down),
      left: Boolean(dp.left),
      right: Boolean(dp.right),
    },
    buttons: {
      a: Boolean(bt.a),
      b: Boolean(bt.b),
      x: Boolean(bt.x),
      y: Boolean(bt.y),
      l1: Boolean(bt.l1),
      r1: Boolean(bt.r1),
      l2: Boolean(bt.l2),
      r2: Boolean(bt.r2),
      start: Boolean(bt.start),
      select: Boolean(bt.select),
      move: Boolean(bt.move),
      act1: Boolean(bt.act1),
      act2: Boolean(bt.act2),
    },
    timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : Date.now(),
  };
}

function sanitizeText(val: unknown, fallback: string, maxLen = 24): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function getPublicPlayers(session: PlaylinkSession): ConnectedPlayer[] {
  return Array.from(session.controllers.values())
    .sort((a, b) => a.slot - b.slot)
    .map((c) => ({
      playerId: c.playerId,
      slot: c.slot,
      name: c.name,
      color: c.color,
      deviceLabel: c.deviceLabel,
      connected: c.connected,
      latencyMs: c.latencyMs,
      joinedAt: c.joinedAt,
      profileId: c.profileId,
    }));
}

function broadcastSessionState(session: PlaylinkSession) {
  const payload = JSON.stringify({
    type: 'session:state',
    sessionId: session.sessionId,
    pairingCode: session.pairingCode,
    expiresAt: session.expiresAt,
    activeSection: session.activeSection,
    activeGameId: session.activeGameId,
    players: getPublicPlayers(session),
  });

  if (session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
    session.tvWs.send(payload);
  }
  if (session.hostWs && session.hostWs.readyState === WebSocket.OPEN) {
    session.hostWs.send(payload);
  }
  for (const ctrl of session.controllers.values()) {
    if (ctrl.ws && ctrl.ws.readyState === WebSocket.OPEN) {
      ctrl.ws.send(payload);
    }
  }
}

function createSession(): PlaylinkSession {
  const sessionId = crypto.randomUUID();
  const pairingCode = generatePairingCode();
  const hostSecret = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const session: PlaylinkSession = {
    sessionId,
    pairingCode,
    hostSecret,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    activeSection: 'home',
    activeGameId: null,
    tvWs: null,
    hostWs: null,
    controllers: new Map(),
  };
  sessionsById.set(sessionId, session);
  sessionIdByCode.set(pairingCode, sessionId);
  return session;
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = pairingAttemptsByIp.get(ip);
  if (!entry || entry.resetAt < now) {
    pairingAttemptsByIp.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 40;
}

// Cleanup expired sessions periodically
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessionsById.entries()) {
    if (session.expiresAt < now) {
      sessionIdByCode.delete(session.pairingCode);
      sessionsById.delete(id);
    }
  }
}, 60_000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // REST API Routes
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', activeSessions: sessionsById.size });
  });

  app.get('/api/state', (_req, res) => {
    res.json(playlinkStore.getAll());
  });

  app.get('/api/qr', async (req, res) => {
    const rawCode = typeof req.query.code === 'string' ? req.query.code.replace(/\D/g, '').slice(0, 6) : '';
    const rawMode = req.query.mode === 'host' ? 'host' : 'controller';
    const rawOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';

    let targetOrigin = `${req.protocol}://${req.get('host')}`;
    if (rawOrigin) {
      try {
        const parsed = new URL(rawOrigin);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          targetOrigin = parsed.origin;
        }
      } catch {
        // Keep server origin fallback
      }
    }

    if (rawCode.length !== 6) {
      return res.status(400).send('Invalid pairing code');
    }

    const targetUrl = `${targetOrigin}/?mode=${rawMode}&session=${rawCode}`;
    try {
      const svg = await QRCode.toString(targetUrl, {
        type: 'svg',
        width: 240,
        margin: 2,
        color: { dark: '#070A10', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(svg);
    } catch {
      return res.status(500).send('QR generation failed');
    }
  });

  app.post('/api/sessions', (_req, res) => {
    const session = createSession();
    res.json({
      sessionId: session.sessionId,
      pairingCode: session.pairingCode,
      hostSecret: session.hostSecret,
      expiresAt: session.expiresAt,
    });
  });

  app.get('/api/sessions/validate/:code', (req, res) => {
    const rawCode = String(req.params.code || '').replace(/\D/g, '').slice(0, 6);
    const sid = sessionIdByCode.get(rawCode);
    const session = sid ? sessionsById.get(sid) : undefined;
    if (!session || session.expiresAt < Date.now()) {
      return res.status(404).json({ valid: false });
    }
    return res.json({
      valid: true,
      activeGameId: session.activeGameId,
      playersCount: session.controllers.size,
      tvOnline: Boolean(session.tvWs && session.tvWs.readyState === WebSocket.OPEN),
    });
  });

  app.post('/api/sessions/renew', (req, res) => {
    const { sessionId, hostSecret } = req.body || {};
    const existing = typeof sessionId === 'string' ? sessionsById.get(sessionId) : undefined;
    if (!existing || existing.hostSecret !== hostSecret) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
    sessionIdByCode.delete(existing.pairingCode);
    const newCode = generatePairingCode();
    existing.pairingCode = newCode;
    existing.expiresAt = Date.now() + SESSION_TTL_MS;
    sessionIdByCode.set(newCode, existing.sessionId);
    broadcastSessionState(existing);
    return res.json({
      sessionId: existing.sessionId,
      pairingCode: existing.pairingCode,
      expiresAt: existing.expiresAt,
    });
  });

  app.post('/api/profiles', (req, res) => {
    const { name, avatarColor } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Nome de perfil obrigatório.' });
    }
    const created = playlinkStore.addProfile(name, String(avatarColor || '#00D4FF'));
    return res.status(201).json(created);
  });

  app.delete('/api/profiles/:id', (req, res) => {
    const removed = playlinkStore.deleteProfile(req.params.id);
    if (!removed) {
      return res.status(400).json({ error: 'Não foi possível remover este perfil.' });
    }
    return res.json({ ok: true });
  });

  app.post('/api/history', (req, res) => {
    const { gameId, gameTitle, executionMode, players, durationSec } = req.body || {};
    if (typeof gameId !== 'string' || typeof gameTitle !== 'string') {
      return res.status(400).json({ error: 'Dados da partida inválidos.' });
    }
    const cleanPlayers = Array.isArray(players)
      ? players.slice(0, 4).map((p: Record<string, unknown>) => ({
          name: sanitizeText(p.name, 'Jogador'),
          slot: Math.max(1, Math.min(4, Number(p.slot) || 1)),
          score: Math.max(0, Math.round(Number(p.score) || 0)),
        }))
      : [];
    const entry = playlinkStore.recordMatch({
      gameId: sanitizeText(gameId, 'unknown', 64),
      gameTitle: sanitizeText(gameTitle, 'Jogo PLAYLINK', 64),
      executionMode: executionMode === 'webgl' || executionMode === 'cloud' || executionMode === 'external-bridge' ? executionMode : 'html5',
      players: cleanPlayers,
      durationSec: Math.max(1, Math.round(Number(durationSec) || 10)),
    });
    return res.status(201).json(entry);
  });

  app.put('/api/settings', (req, res) => {
    const updated = playlinkStore.updateSettings(req.body || {});
    return res.json(updated);
  });

  app.put('/api/controller-layout/:gameId', (req, res) => {
    const layouts = playlinkStore.saveControllerLayout(req.params.gameId, req.body);
    return res.json(layouts);
  });

  const server = http.createServer(app);

  // Real-time WebSocket server attached on /ws
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const clientIp = req.socket.remoteAddress || 'unknown';
    let boundRole: 'tv' | 'controller' | 'host' | null = null;
    let boundSessionId: string | null = null;
    let boundPlayerId: string | null = null;

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString('utf-8')) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;

      // 1. TV registers its session
      if (type === 'tv:register') {
        const sid = typeof msg.sessionId === 'string' ? msg.sessionId : '';
        const secret = typeof msg.hostSecret === 'string' ? msg.hostSecret : '';
        const session = sessionsById.get(sid);
        if (!session || session.hostSecret !== secret) {
          ws.send(JSON.stringify({ type: 'error', message: 'Sessão de TV não autorizada.' }));
          return;
        }
        boundRole = 'tv';
        boundSessionId = session.sessionId;
        session.tvWs = ws;
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        broadcastSessionState(session);
        return;
      }

      // 2. TV updates active section or active game
      if (type === 'tv:state' && boundRole === 'tv' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (!session) return;
        if (typeof msg.activeSection === 'string') {
          session.activeSection = msg.activeSection as TVSection;
        }
        if (msg.activeGameId === null || typeof msg.activeGameId === 'string') {
          session.activeGameId = msg.activeGameId;
        }
        broadcastSessionState(session);
        return;
      }

      // 3. TV sends haptic rumble feedback to smartphone(s)
      if (type === 'tv:haptic' && boundRole === 'tv' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (!session) return;
        const targetSlot = typeof msg.slot === 'number' ? msg.slot : null;
        const pattern = Array.isArray(msg.pattern)
          ? msg.pattern.slice(0, 6).map((n) => Math.max(5, Math.min(200, Number(n) || 20)))
          : [30];
        const payload = JSON.stringify({ type: 'controller:haptic', pattern });
        for (const ctrl of session.controllers.values()) {
          if (ctrl.ws && ctrl.ws.readyState === WebSocket.OPEN) {
            if (targetSlot === null || ctrl.slot === targetSlot) {
              ctrl.ws.send(payload);
            }
          }
        }
        return;
      }

      // 4. TV disconnects a player manually
      if (type === 'tv:kick_player' && boundRole === 'tv' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        const pid = typeof msg.playerId === 'string' ? msg.playerId : '';
        const ctrl = session?.controllers.get(pid);
        if (session && ctrl) {
          if (ctrl.ws && ctrl.ws.readyState === WebSocket.OPEN) {
            ctrl.ws.send(JSON.stringify({ type: 'controller:kicked', reason: 'Desconectado pela TV.' }));
            ctrl.ws.close();
          }
          session.controllers.delete(pid);
          broadcastSessionState(session);
        }
        return;
      }

      // 5. Smartphone Controller joins via 6-digit pairingCode
      if (type === 'controller:join') {
        if (!checkRateLimit(clientIp)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Muitas tentativas de pareamento. Aguarde alguns segundos.' }));
          return;
        }
        const rawCode = typeof msg.pairingCode === 'string' ? msg.pairingCode.replace(/\D/g, '') : '';
        const sid = sessionIdByCode.get(rawCode);
        const session = sid ? sessionsById.get(sid) : undefined;
        if (!session || session.expiresAt < Date.now()) {
          ws.send(JSON.stringify({ type: 'error', message: 'Código de sessão não encontrado ou expirado.' }));
          return;
        }

        const reconnectToken = typeof msg.playerToken === 'string' ? msg.playerToken : '';
        let existingCtrl: SessionController | undefined;
        if (reconnectToken) {
          for (const c of session.controllers.values()) {
            if (c.playerToken === reconnectToken) {
              existingCtrl = c;
              break;
            }
          }
        }

        if (existingCtrl) {
          existingCtrl.ws = ws;
          existingCtrl.connected = true;
          existingCtrl.name = sanitizeText(msg.name, existingCtrl.name);
          existingCtrl.deviceLabel = sanitizeText(msg.deviceLabel, existingCtrl.deviceLabel, 32);
          boundRole = 'controller';
          boundSessionId = session.sessionId;
          boundPlayerId = existingCtrl.playerId;

          ws.send(
            JSON.stringify({
              type: 'controller:joined',
              playerId: existingCtrl.playerId,
              playerToken: existingCtrl.playerToken,
              slot: existingCtrl.slot,
              color: existingCtrl.color,
              name: existingCtrl.name,
            }),
          );
          broadcastSessionState(session);
          return;
        }

        // Find available slot 1..4
        const usedSlots = new Set(Array.from(session.controllers.values()).map((c) => c.slot));
        let freeSlot: 1 | 2 | 3 | 4 | null = null;
        for (const s of [1, 2, 3, 4] as const) {
          if (!usedSlots.has(s)) {
            freeSlot = s;
            break;
          }
        }

        if (!freeSlot) {
          ws.send(JSON.stringify({ type: 'error', message: 'Sessão cheia (máximo de 4 controles simultâneos).' }));
          return;
        }

        const playerId = crypto.randomUUID();
        const playerToken = crypto.randomBytes(16).toString('hex');
        const ctrl: SessionController = {
          playerId,
          playerToken,
          slot: freeSlot,
          name: sanitizeText(msg.name, `Jogador ${freeSlot}`),
          color: PLAYER_COLORS[freeSlot],
          deviceLabel: sanitizeText(msg.deviceLabel, 'Smartphone', 32),
          latencyMs: 12,
          joinedAt: Date.now(),
          profileId: typeof msg.profileId === 'string' ? msg.profileId : undefined,
          ws,
          connected: true,
        };

        session.controllers.set(playerId, ctrl);
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        boundRole = 'controller';
        boundSessionId = session.sessionId;
        boundPlayerId = playerId;

        ws.send(
          JSON.stringify({
            type: 'controller:joined',
            playerId,
            playerToken,
            slot: ctrl.slot,
            color: ctrl.color,
            name: ctrl.name,
          }),
        );
        broadcastSessionState(session);
        return;
      }

      // 6. Real-time controller input stream -> relay immediately to TV
      if (type === 'controller:input' && boundRole === 'controller' && boundSessionId && boundPlayerId) {
        const session = sessionsById.get(boundSessionId);
        const ctrl = session?.controllers.get(boundPlayerId);
        if (!session || !ctrl) return;

        const cleanInput = sanitizeInput(msg.input);
        const inputMsg = JSON.stringify({
          type: 'tv:player_input',
          playerId: ctrl.playerId,
          slot: ctrl.slot,
          input: cleanInput,
        });
        if (session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
          session.tvWs.send(inputMsg);
        }
        if (session.hostWs && session.hostWs.readyState === WebSocket.OPEN) {
          session.hostWs.send(inputMsg);
        }
        return;
      }

      // 7. Controller menu navigation / remote commands -> relay to TV
      if (type === 'controller:nav' && boundRole === 'controller' && boundSessionId && boundPlayerId) {
        const session = sessionsById.get(boundSessionId);
        const ctrl = session?.controllers.get(boundPlayerId);
        if (!session || !ctrl) return;

        const allowedNav: TVNavCommand[] = [
          'up',
          'down',
          'left',
          'right',
          'confirm',
          'back',
          'tab_prev',
          'tab_next',
          'home',
          'start',
        ];
        const command = msg.command as TVNavCommand;
        if (allowedNav.includes(command) && session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
          session.tvWs.send(
            JSON.stringify({
              type: 'tv:nav',
              slot: ctrl.slot,
              command,
            }),
          );
        }
        return;
      }

      // 8. Controller launches or exits a game directly
      if (type === 'controller:launch_game' && boundRole === 'controller' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (!session) return;
        const gameId = msg.gameId === null ? null : sanitizeText(msg.gameId, '', 64);
        if (session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
          session.tvWs.send(JSON.stringify({ type: 'tv:launch_game', gameId }));
        }
        return;
      }

      // 9. Ping for real RTT latency measurement
      if (type === 'controller:ping' && boundRole === 'controller' && boundSessionId && boundPlayerId) {
        const session = sessionsById.get(boundSessionId);
        const ctrl = session?.controllers.get(boundPlayerId);
        if (ctrl && typeof msg.lastLatencyMs === 'number') {
          ctrl.latencyMs = Math.max(1, Math.min(999, Math.round(msg.lastLatencyMs)));
        }
        ws.send(JSON.stringify({ type: 'controller:pong', clientSentAt: msg.clientSentAt, serverTime: Date.now() }));
        return;
      }

      // 10. External Game Host Streamer joins via 6-digit pairingCode
      if (type === 'host:join') {
        const rawCode = typeof msg.pairingCode === 'string' ? msg.pairingCode.replace(/\D/g, '') : '';
        const sid = sessionIdByCode.get(rawCode);
        const session = sid ? sessionsById.get(sid) : undefined;
        if (!session || session.expiresAt < Date.now()) {
          ws.send(JSON.stringify({ type: 'error', message: 'Código de sessão não encontrado ou expirado.' }));
          return;
        }
        boundRole = 'host';
        boundSessionId = session.sessionId;
        session.hostWs = ws;
        ws.send(
          JSON.stringify({
            type: 'host:joined',
            sessionId: session.sessionId,
            pairingCode: session.pairingCode,
            activeGameId: session.activeGameId,
            players: getPublicPlayers(session),
          }),
        );
        if (session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
          session.tvWs.send(JSON.stringify({ type: 'tv:host_status', connected: true }));
        }
        return;
      }

      // 10b. TV requests a fresh WebRTC offer from connected Host (e.g. viewport mounted late)
      if (type === 'tv:request_offer' && boundRole === 'tv' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (session?.hostWs && session.hostWs.readyState === WebSocket.OPEN) {
          session.hostWs.send(JSON.stringify({ type: 'tv:request_offer' }));
          ws.send(JSON.stringify({ type: 'tv:host_status', connected: true }));
        } else {
          ws.send(JSON.stringify({ type: 'tv:host_status', connected: false }));
        }
        return;
      }

      // 10c. Host notifies TV when local stream starts or stops
      if (type === 'host:stream_status' && boundRole === 'host' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (session?.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
          session.tvWs.send(
            JSON.stringify({
              type: 'tv:host_status',
              connected: true,
              streaming: Boolean(msg.streaming),
              sourceLabel: sanitizeText(msg.sourceLabel, '', 32),
            }),
          );
        }
        return;
      }

      // 11. WebRTC Signaling relay between External Host Streamer and TV
      if (
        (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') &&
        boundSessionId &&
        (boundRole === 'host' || boundRole === 'tv')
      ) {
        const session = sessionsById.get(boundSessionId);
        if (!session) return;
        const target = boundRole === 'host' ? session.tvWs : session.hostWs;
        if (target && target.readyState === WebSocket.OPEN) {
          target.send(JSON.stringify({ type, payload: msg.payload }));
        }
        return;
      }

      // 12. Controller explicit leave
      if (type === 'controller:leave' && boundRole === 'controller' && boundSessionId && boundPlayerId) {
        const session = sessionsById.get(boundSessionId);
        if (session) {
          session.controllers.delete(boundPlayerId);
          broadcastSessionState(session);
        }
        boundSessionId = null;
        boundPlayerId = null;
      }
    });

    ws.on('close', () => {
      if (boundRole === 'tv' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (session && session.tvWs === ws) {
          session.tvWs = null;
        }
      } else if (boundRole === 'host' && boundSessionId) {
        const session = sessionsById.get(boundSessionId);
        if (session && session.hostWs === ws) {
          session.hostWs = null;
          if (session.tvWs && session.tvWs.readyState === WebSocket.OPEN) {
            session.tvWs.send(JSON.stringify({ type: 'tv:host_status', connected: false }));
          }
        }
      } else if (boundRole === 'controller' && boundSessionId && boundPlayerId) {
        const session = sessionsById.get(boundSessionId);
        const ctrl = session?.controllers.get(boundPlayerId);
        if (session && ctrl && ctrl.ws === ws) {
          ctrl.connected = false;
          ctrl.ws = null;
          broadcastSessionState(session);
        }
      }
    });
  });

  // Mount Vite middleware in dev or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PLAYLINK Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
