export type AppViewMode = 'tv' | 'controller' | 'host';

export type TVSection = 'home' | 'library' | 'external' | 'profiles' | 'settings';

export type GameCategory =
  | 'Todos'
  | 'Ação'
  | 'Aventura'
  | 'Corrida'
  | 'RPG'
  | 'Estratégia'
  | 'Esportes'
  | 'Plataforma'
  | 'Cooperativo'
  | 'Multiplayer';

export type ExecutionMode = 'html5' | 'webgl' | 'cloud' | 'external-bridge';

export type ControllerLayoutPreset = 'console-standard' | 'racing' | 'adventure-rpg' | 'arena-action' | 'strategy';

export interface ControllerButtonLabels {
  a: string;
  b: string;
  x: string;
  y: string;
  l1: string;
  r1: string;
  l2: string;
  r2: string;
  move: string;
  act1: string;
  act2: string;
  leftStick: string;
  rightStick: string;
}

export interface GameDefinition {
  id: string;
  title: string;
  subtitle: string;
  category: Exclude<GameCategory, 'Todos'>;
  tags: Exclude<GameCategory, 'Todos'>[];
  description: string;
  rating: string; // e.g., "Livre", "10+", "12+", "14+"
  minPlayers: number;
  maxPlayers: number;
  executionMode: ExecutionMode;
  originalPlatform: string;
  compatibilityNote: string;
  coverImage: string;
  accentColor: string;
  controllerPreset: ControllerLayoutPreset;
  buttonLabels: ControllerButtonLabels;
  playable: boolean;
  isExternal?: boolean;
  externalArchitecture?: {
    sourcePlatform: 'Android / iOS' | 'PC / Console Cloud' | 'Multiplataforma';
    executionPipeline: string;
    videoTransport: string;
    inputTransport: string;
    supportedTVs: string[];
  };
}

export interface AnalogVector {
  x: number; // -1 to 1
  y: number; // -1 to 1
}

export interface ControllerInputState {
  leftStick: AnalogVector;
  rightStick: AnalogVector;
  dpad: {
    up: boolean;
    down: boolean;
    left: boolean;
    right: boolean;
  };
  buttons: {
    a: boolean;
    b: boolean;
    x: boolean;
    y: boolean;
    l1: boolean;
    r1: boolean;
    l2: boolean;
    r2: boolean;
    start: boolean;
    select: boolean;
    move: boolean;
    act1: boolean;
    act2: boolean;
  };
  timestamp: number;
}

export interface ConnectedPlayer {
  playerId: string;
  slot: 1 | 2 | 3 | 4;
  name: string;
  color: string;
  deviceLabel: string;
  connected: boolean;
  latencyMs: number;
  joinedAt: number;
  profileId?: string;
}

export interface PlayerProfile {
  id: string;
  name: string;
  avatarColor: string;
  avatarInitials: string;
  gamesPlayed: number;
  totalMinutes: number;
  favoriteCategory: string;
  highScores: Record<string, number>;
}

export interface MatchHistoryEntry {
  id: string;
  gameId: string;
  gameTitle: string;
  executionMode: ExecutionMode;
  players: { name: string; slot: number; score: number }[];
  durationSec: number;
  playedAt: string;
}

export interface ControllerCustomization {
  preset: ControllerLayoutPreset;
  scale: number; // 0.85 to 1.25
  sensitivity: number; // 0.5 to 2.0
  hapticsEnabled: boolean;
  showRightStick: boolean;
  leftClusterOffset: { x: number; y: number };
  rightClusterOffset: { x: number; y: number };
}

export interface ConsoleSettings {
  audioVolume: number; // 0 to 100
  sfxEnabled: boolean;
  graphicsQuality: '4K' | '1080p' | '720p';
  stickSensitivity: number; // 0.5 to 2.0
  vibrationEnabled: boolean;
  language: 'pt-BR' | 'en-US' | 'es-ES';
  accessibilityHighContrast: boolean;
  accessibilityLargeText: boolean;
  autoReconnect: boolean;
  publicBaseUrl?: string;
}

export type QRGenerationState =
  | 'creating-session'
  | 'session-created'
  | 'generating-qr'
  | 'qr-ready'
  | 'error'
  | 'expired';

export interface TVSessionState {
  sessionId: string;
  pairingCode: string;
  expiresAt: number;
  tvName?: string;
  tvOnline?: boolean;
  activeSection: TVSection;
  activeGameId: string | null;
  players: ConnectedPlayer[];
}

export interface PersistedControllerRecord {
  playerId: string;
  playerToken: string;
  slot: 1 | 2 | 3 | 4;
  name: string;
  color: string;
  deviceLabel: string;
  latencyMs: number;
  joinedAt: number;
  profileId?: string;
}

export interface PersistedSessionRecord {
  sessionId: string;
  pairingCode: string;
  hostSecret: string;
  tvName: string;
  createdAt: number;
  expiresAt: number;
  activeSection: TVSection;
  activeGameId: string | null;
  controllers: PersistedControllerRecord[];
}

export type TVNavCommand =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'confirm'
  | 'back'
  | 'tab_prev'
  | 'tab_next'
  | 'home'
  | 'start';

export type TVPlatformId =
  | 'tizen'
  | 'webos'
  | 'android-tv'
  | 'google-tv'
  | 'fire-tv'
  | 'mobile'
  | 'desktop';

export interface PlatformCompatibilityReport {
  tvPlatform: TVPlatformId;
  platformName: string;
  browserEngine: string;
  isSmartTV: boolean;
  isMobile: boolean;
  webgl2: boolean;
  websocket: boolean;
  webrtc: boolean;
  vibration: boolean;
  gamepadApi: boolean;
  supportsDisplayCapture: boolean;
  recommendedQuality: '4K' | '1080p' | '720p';
  platformCaveats: string[];
  fallbackModeRecommended: boolean;
}

export interface WebRTCStreamStats {
  fps: number | null;
  width: number | null;
  height: number | null;
  bitrateKbps: number | null;
  rttMs: number | null;
  packetLossPct: number | null;
}

export type BridgeRuntimeStatus =
  | 'waiting-executor'
  | 'executor-connected'
  | 'game-running'
  | 'streaming-active'
  | 'controller-connected'
  | 'compatibility-error';

