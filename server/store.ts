import fs from 'fs';
import path from 'path';
import type {
  ConsoleSettings,
  ControllerCustomization,
  MatchHistoryEntry,
  PersistedSessionRecord,
  PlayerProfile,
} from '../src/types/playlink.ts';

export interface PlaylinkDatabase {
  profiles: PlayerProfile[];
  history: MatchHistoryEntry[];
  settings: ConsoleSettings;
  controllerLayouts: Record<string, ControllerCustomization>;
  sessions: Record<string, PersistedSessionRecord>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'playlink-db.json');

const DEFAULT_DB: PlaylinkDatabase = {
  profiles: [
    {
      id: 'prof-1',
      name: 'Jogador 1',
      avatarColor: '#00D4FF',
      avatarInitials: 'J1',
      gamesPlayed: 14,
      totalMinutes: 185,
      favoriteCategory: 'Corrida',
      highScores: {
        'apex-velocity': 14200,
        'stellar-vanguard': 8650,
        'cyber-arena': 7,
      },
    },
    {
      id: 'prof-2',
      name: 'Convidado Pro',
      avatarColor: '#FF4D6D',
      avatarInitials: 'CP',
      gamesPlayed: 9,
      totalMinutes: 112,
      favoriteCategory: 'Esportes',
      highScores: {
        'cyber-arena': 5,
        'neon-drift': 4800,
      },
    },
  ],
  history: [
    {
      id: 'hist-1',
      gameId: 'apex-velocity',
      gameTitle: 'Apex Velocity 3D',
      executionMode: 'webgl',
      players: [{ name: 'Jogador 1', slot: 1, score: 14200 }],
      durationSec: 245,
      playedAt: new Date(Date.now() - 86400000).toISOString(),
    },
    {
      id: 'hist-2',
      gameId: 'cyber-arena',
      gameTitle: 'Cyber Arena Strikers',
      executionMode: 'html5',
      players: [
        { name: 'Jogador 1', slot: 1, score: 7 },
        { name: 'Convidado Pro', slot: 2, score: 5 },
      ],
      durationSec: 180,
      playedAt: new Date(Date.now() - 43200000).toISOString(),
    },
  ],
  settings: {
    audioVolume: 70,
    sfxEnabled: true,
    graphicsQuality: '1080p',
    stickSensitivity: 1.0,
    vibrationEnabled: true,
    language: 'pt-BR',
    accessibilityHighContrast: false,
    accessibilityLargeText: false,
    autoReconnect: true,
    publicBaseUrl: '',
  },
  controllerLayouts: {},
  sessions: {},
};

class PlaylinkStore {
  private data: PlaylinkDatabase;
  private sessionFlushTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.data = this.load();
  }

  private load(): PlaylinkDatabase {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DB_PATH)) {
        const raw = fs.readFileSync(DB_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PlaylinkDatabase>;
        const now = Date.now();
        const rawSessions = parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {};
        const validSessions: Record<string, PersistedSessionRecord> = {};
        for (const [id, rec] of Object.entries(rawSessions)) {
          if (rec && typeof rec.expiresAt === 'number' && rec.expiresAt > now) {
            validSessions[id] = rec;
          }
        }
        return {
          profiles: Array.isArray(parsed.profiles) ? parsed.profiles : DEFAULT_DB.profiles,
          history: Array.isArray(parsed.history) ? parsed.history : DEFAULT_DB.history,
          settings: { ...DEFAULT_DB.settings, ...(parsed.settings || {}) },
          controllerLayouts: parsed.controllerLayouts || {},
          sessions: validSessions,
        };
      }
    } catch {
      // Fallback to default state if corrupted
    }
    this.saveData(DEFAULT_DB);
    return structuredClone(DEFAULT_DB);
  }

  private saveData(db: PlaylinkDatabase) {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmpPath = `${DB_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
      fs.renameSync(tmpPath, DB_PATH);
    } catch {
      // Ignore write errors in read-only edge cases
    }
  }

  getAll(): PlaylinkDatabase {
    return this.data;
  }

  addProfile(name: string, avatarColor: string): PlayerProfile {
    const cleanName = name.trim().slice(0, 24) || 'Novo Jogador';
    const parts = cleanName.split(/\s+/).filter(Boolean);
    const initials =
      parts.length >= 2
        ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
        : cleanName.slice(0, 2).toUpperCase();

    const profile: PlayerProfile = {
      id: `prof-${Date.now()}`,
      name: cleanName,
      avatarColor: /^#[0-9A-Fa-f]{6}$/.test(avatarColor) ? avatarColor : '#00D4FF',
      avatarInitials: initials || 'PL',
      gamesPlayed: 0,
      totalMinutes: 0,
      favoriteCategory: 'Ação',
      highScores: {},
    };
    this.data.profiles.push(profile);
    this.saveData(this.data);
    return profile;
  }

  deleteProfile(id: string): boolean {
    if (this.data.profiles.length <= 1) return false;
    const before = this.data.profiles.length;
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    if (this.data.profiles.length !== before) {
      this.saveData(this.data);
      return true;
    }
    return false;
  }

  recordMatch(entry: Omit<MatchHistoryEntry, 'id' | 'playedAt'>): MatchHistoryEntry {
    const record: MatchHistoryEntry = {
      ...entry,
      id: `hist-${Date.now()}`,
      playedAt: new Date().toISOString(),
    };
    this.data.history.unshift(record);
    this.data.history = this.data.history.slice(0, 50);

    // Update matching profiles stats
    const mins = Math.max(1, Math.round(entry.durationSec / 60));
    for (const p of entry.players) {
      const prof = this.data.profiles.find((pr) => pr.name.toLowerCase() === p.name.toLowerCase());
      if (prof) {
        prof.gamesPlayed += 1;
        prof.totalMinutes += mins;
        const prevBest = prof.highScores[entry.gameId] || 0;
        if (p.score > prevBest) {
          prof.highScores[entry.gameId] = p.score;
        }
      }
    }

    this.saveData(this.data);
    return record;
  }

  updateSettings(partial: Partial<ConsoleSettings>): ConsoleSettings {
    let cleanPublicUrl = this.data.settings.publicBaseUrl || '';
    if (typeof partial.publicBaseUrl === 'string') {
      const trimmed = partial.publicBaseUrl.trim();
      if (!trimmed) {
        cleanPublicUrl = '';
      } else {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            cleanPublicUrl = parsed.origin;
          }
        } catch {
          // ignore invalid URL
        }
      }
    }

    this.data.settings = {
      ...this.data.settings,
      ...partial,
      publicBaseUrl: cleanPublicUrl,
      audioVolume: Math.max(0, Math.min(100, Number(partial.audioVolume ?? this.data.settings.audioVolume))),
      stickSensitivity: Math.max(0.5, Math.min(2, Number(partial.stickSensitivity ?? this.data.settings.stickSensitivity))),
    };
    this.saveData(this.data);
    return this.data.settings;
  }

  saveControllerLayout(gameId: string, layout: ControllerCustomization): Record<string, ControllerCustomization> {
    const cleanId = gameId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!cleanId) return this.data.controllerLayouts;
    this.data.controllerLayouts[cleanId] = {
      ...layout,
      scale: Math.max(0.75, Math.min(1.35, Number(layout.scale) || 1)),
      sensitivity: Math.max(0.5, Math.min(2, Number(layout.sensitivity) || 1)),
    };
    this.saveData(this.data);
    return this.data.controllerLayouts;
  }

  getActiveSessions(): PersistedSessionRecord[] {
    const now = Date.now();
    return Object.values(this.data.sessions).filter((s) => s.expiresAt > now);
  }

  upsertSession(record: PersistedSessionRecord, immediate = false): void {
    this.data.sessions[record.sessionId] = record;
    if (immediate) {
      if (this.sessionFlushTimer) {
        clearTimeout(this.sessionFlushTimer);
        this.sessionFlushTimer = null;
      }
      this.saveData(this.data);
      return;
    }
    if (!this.sessionFlushTimer) {
      this.sessionFlushTimer = setTimeout(() => {
        this.sessionFlushTimer = null;
        this.saveData(this.data);
      }, 400);
    }
  }

  deleteSession(sessionId: string): void {
    if (this.data.sessions[sessionId]) {
      delete this.data.sessions[sessionId];
      this.saveData(this.data);
    }
  }
}

export const playlinkStore = new PlaylinkStore();
