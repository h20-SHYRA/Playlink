import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  Cpu,
  Gamepad2,
  History,
  Info,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  QrCode,
  ShieldCheck,
  Sliders,
  Smartphone,
  Trash2,
  Trophy,
  Tv,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { CATEGORIES, GAMES_CATALOG } from '../../data/games';
import { ApexVelocity3D } from '../../games/ApexVelocity3D';
import { ArcadeCanvasGames } from '../../games/ArcadeCanvasGames';
import { CyberArenaStrikers } from '../../games/CyberArenaStrikers';
import { ExternalBridgeViewport } from '../../games/ExternalBridgeViewport';
import { StellarVanguard3D } from '../../games/StellarVanguard3D';
import type {
  ConnectedPlayer,
  ConsoleSettings,
  ControllerInputState,
  GameDefinition,
  MatchHistoryEntry,
  PlatformCompatibilityReport,
  PlayerProfile,
  QRGenerationState,
  TVNavCommand,
  TVSection,
} from '../../types/playlink';
import { soundEngine } from '../../utils/audio';
import { detectPlatformCompatibility } from '../../utils/compatibility';
import { useFullscreen } from '../../utils/useFullscreen';
import { GameCoverArt } from './GameCoverArt';
import { PairingModal } from './PairingModal';

interface TVConsoleViewProps {
  profiles: PlayerProfile[];
  history: MatchHistoryEntry[];
  settings: ConsoleSettings;
  onCreateProfile: (name: string, color: string) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onUpdateSettings: (partial: Partial<ConsoleSettings>) => Promise<void>;
  onRecordMatch: (entry: Omit<MatchHistoryEntry, 'id' | 'playedAt'>) => Promise<void>;
  onSwitchToControllerMode: (pairingCode: string) => void;
  onSwitchToHostMode: (pairingCode: string) => void;
}

const SECTION_ORDER: TVSection[] = ['home', 'library', 'external', 'profiles', 'settings'];

export const TVConsoleView: React.FC<TVConsoleViewProps> = ({
  profiles,
  history,
  settings,
  onCreateProfile,
  onDeleteProfile,
  onUpdateSettings,
  onRecordMatch,
  onSwitchToControllerMode,
  onSwitchToHostMode,
}) => {
  const [section, setSection] = useState<TVSection>('home');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [detailGame, setDetailGame] = useState<GameDefinition | null>(null);
  const [showPairing, setShowPairing] = useState(false);

  const [sessionId, setSessionId] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [hostSecret, setHostSecret] = useState('');
  const [expiresAt, setExpiresAt] = useState(Date.now() + 7200000);
  const [tvName, setTvName] = useState('Smart TV PLAYLINK');
  const [sessionState, setSessionState] = useState<QRGenerationState>('creating-session');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');
  const [isPrivateOrigin, setIsPrivateOrigin] = useState(false);
  const [players, setPlayers] = useState<ConnectedPlayer[]>([]);

  // Profile & Public URL settings state
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileColor, setNewProfileColor] = useState('#00D4FF');
  const [publicUrlDraft, setPublicUrlDraft] = useState(settings.publicBaseUrl || '');
  const [publicUrlSaved, setPublicUrlSaved] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputsRef = useRef<Record<number, ControllerInputState>>({});
  const compatibility: PlatformCompatibilityReport = useMemo(() => detectPlatformCompatibility(), []);
  const { isFullscreen, toggleFullscreen } = useFullscreen();

  useEffect(() => {
    setTvName(compatibility.platformName);
  }, [compatibility.platformName]);

  useEffect(() => {
    if (settings.publicBaseUrl !== undefined) {
      setPublicUrlDraft(settings.publicBaseUrl || '');
    }
  }, [settings.publicBaseUrl]);

  useEffect(() => {
    soundEngine.setConfig(settings.sfxEnabled, settings.audioVolume);
  }, [settings.sfxEnabled, settings.audioVolume]);

  const activePlayersCount = useMemo(() => players.filter((p) => p.connected).length, [players]);

  const filteredGames = useMemo(() => {
    const base = section === 'external' ? GAMES_CATALOG.filter((g) => g.isExternal) : GAMES_CATALOG;
    if (selectedCategory === 'Todos' || section === 'external') return base;
    return base.filter((g) => g.category === selectedCategory || g.tags.includes(selectedCategory as GameDefinition['category']));
  }, [section, selectedCategory]);

  const focusedGame = filteredGames[focusedIndex] || filteredGames[0] || GAMES_CATALOG[0];
  const activeGame = useMemo(() => GAMES_CATALOG.find((g) => g.id === activeGameId) || null, [activeGameId]);

  useEffect(() => {
    if (focusedIndex >= filteredGames.length) {
      setFocusedIndex(0);
    }
  }, [filteredGames.length, focusedIndex]);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/public-config');
      if (!res.ok) return;
      const cfg = await res.json();
      if (cfg.publicOrigin) setPublicOrigin(cfg.publicOrigin);
      setIsPrivateOrigin(Boolean(cfg.isPrivateOrigin));
    } catch {
      // ignore
    }
  }, []);

  const connectTVSocket = useCallback(
    (sid: string, secret: string, platformTitle: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.close();
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'tv:register',
            sessionId: sid,
            hostSecret: secret,
            tvName: platformTitle,
          }),
        );
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string);
          if (msg.type === 'session:state') {
            setPlayers(Array.isArray(msg.players) ? msg.players : []);
            if (msg.pairingCode) setPairingCode(msg.pairingCode);
            if (msg.expiresAt) setExpiresAt(msg.expiresAt);
            if (msg.tvName) setTvName(msg.tvName);
            setSessionState('session-created');
            setSessionError(null);
            return;
          }
          if (msg.type === 'tv:player_input') {
            inputsRef.current[msg.slot] = msg.input;
            return;
          }
          if (msg.type === 'tv:launch_game') {
            if (msg.gameId === null) {
              setActiveGameId(null);
            } else if (GAMES_CATALOG.some((g) => g.id === msg.gameId)) {
              soundEngine.playLaunch();
              setDetailGame(null);
              setShowPairing(false);
              setActiveGameId(msg.gameId);
            }
            return;
          }
          if (msg.type === 'tv:nav') {
            handleTVNavCommand(msg.command as TVNavCommand);
            return;
          }
          if (msg.type === 'error' && msg.code === 'INVALID_SESSION') {
            try {
              sessionStorage.removeItem('playlink_tv_session');
            } catch {
              // ignore
            }
            setSessionState('expired');
            setSessionError(msg.message || 'Sessão inválida ou expirada.');
          }
        } catch {
          // ignore
        }
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const ensureSession = useCallback(async () => {
    setSessionState('creating-session');
    setSessionError(null);

    let savedSession: { sessionId?: string; hostSecret?: string } = {};
    try {
      const raw = sessionStorage.getItem('playlink_tv_session');
      if (raw) savedSession = JSON.parse(raw);
    } catch {
      // ignore
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tvName: compatibility.platformName,
            existingSessionId: savedSession.sessionId,
            existingHostSecret: savedSession.hostSecret,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setSessionId(data.sessionId);
        setPairingCode(data.pairingCode);
        setHostSecret(data.hostSecret);
        setExpiresAt(data.expiresAt);
        setTvName(data.tvName || compatibility.platformName);
        if (data.publicOrigin) setPublicOrigin(data.publicOrigin);
        setIsPrivateOrigin(Boolean(data.isPrivateOrigin));
        setSessionState('session-created');
        setSessionError(null);

        try {
          sessionStorage.setItem(
            'playlink_tv_session',
            JSON.stringify({ sessionId: data.sessionId, hostSecret: data.hostSecret }),
          );
        } catch {
          // ignore
        }

        connectTVSocket(data.sessionId, data.hostSecret, data.tvName || compatibility.platformName);
        return;
      } catch (err) {
        if (attempt === 2) {
          setSessionState('error');
          setSessionError(
            err instanceof Error
              ? `Falha ao criar sessão no servidor (${err.message}).`
              : 'Falha ao conectar com o servidor PLAYLINK.',
          );
        } else {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        }
      }
    }
  }, [compatibility.platformName, connectTVSocket]);

  // Create TV Session and connect WebSocket
  useEffect(() => {
    ensureSession();
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, [ensureSession]);

  // Monitor session expiration on TV
  useEffect(() => {
    if (!pairingCode) return;
    const timer = window.setInterval(() => {
      if (expiresAt <= Date.now()) {
        setSessionState('expired');
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [expiresAt, pairingCode]);

  // Push TV UI state changes to connected controllers
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'tv:state',
        activeSection: section,
        activeGameId,
      }),
    );
  }, [section, activeGameId]);

  const handleTVNavCommand = useCallback(
    (cmd: TVNavCommand) => {
      if (activeGameId) return; // Game engine handles inputs during gameplay
      soundEngine.playNav();

      if (cmd === 'home') {
        setDetailGame(null);
        setShowPairing(false);
        setSection('home');
        return;
      }
      if (cmd === 'tab_prev') {
        setSection((prev) => {
          const idx = SECTION_ORDER.indexOf(prev);
          return SECTION_ORDER[(idx - 1 + SECTION_ORDER.length) % SECTION_ORDER.length];
        });
        return;
      }
      if (cmd === 'tab_next') {
        setSection((prev) => {
          const idx = SECTION_ORDER.indexOf(prev);
          return SECTION_ORDER[(idx + 1) % SECTION_ORDER.length];
        });
        return;
      }
      if (cmd === 'left') {
        setFocusedIndex((i) => Math.max(0, i - 1));
      } else if (cmd === 'right') {
        setFocusedIndex((i) => Math.min(filteredGames.length - 1, i + 1));
      } else if (cmd === 'up') {
        setFocusedIndex((i) => Math.max(0, i - 3));
      } else if (cmd === 'down') {
        setFocusedIndex((i) => Math.min(filteredGames.length - 1, i + 3));
      } else if (cmd === 'confirm' || cmd === 'start') {
        if (detailGame) {
          soundEngine.playLaunch();
          setActiveGameId(detailGame.id);
          setDetailGame(null);
        } else if (focusedGame) {
          soundEngine.playLaunch();
          setActiveGameId(focusedGame.id);
        }
      } else if (cmd === 'back') {
        if (detailGame) setDetailGame(null);
        else if (showPairing) setShowPairing(false);
      }
    },
    [activeGameId, detailGame, filteredGames.length, focusedGame, showPairing],
  );

  // Keyboard / Smart TV Remote Arrow & Back navigation (Tizen 10009, webOS 461, Android TV)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeGameId) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleTVNavCommand('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleTVNavCommand('right');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleTVNavCommand('up');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleTVNavCommand('down');
      } else if (e.key === 'Enter' || e.key === 'Select') {
        e.preventDefault();
        handleTVNavCommand('confirm');
      } else if (
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'BrowserBack' ||
        e.keyCode === 10009 ||
        e.keyCode === 461
      ) {
        e.preventDefault();
        handleTVNavCommand('back');
      } else if (e.key === '[') {
        handleTVNavCommand('tab_prev');
      } else if (e.key === ']') {
        handleTVNavCommand('tab_next');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGameId, handleTVNavCommand]);

  const triggerHaptic = useCallback(
    (slot: number | null, pattern: number[]) => {
      if (!settings.vibrationEnabled) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'tv:haptic', slot, pattern }));
    },
    [settings.vibrationEnabled],
  );

  const handleRenewCode = async () => {
    if (!sessionId || !hostSecret) {
      await ensureSession();
      return;
    }
    setSessionState('creating-session');
    try {
      const res = await fetch('/api/sessions/renew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, hostSecret }),
      });
      if (res.ok) {
        const d = await res.json();
        setPairingCode(d.pairingCode);
        setExpiresAt(d.expiresAt);
        if (d.publicOrigin) setPublicOrigin(d.publicOrigin);
        setIsPrivateOrigin(Boolean(d.isPrivateOrigin));
        setSessionState('session-created');
        setSessionError(null);
      } else {
        await ensureSession();
      }
    } catch {
      setSessionState('error');
      setSessionError('Falha ao renovar código da sessão.');
    }
  };

  const handleSavePublicBaseUrl = async (url: string) => {
    await onUpdateSettings({ publicBaseUrl: url.trim() });
    await refreshPublicConfig();
  };

  const handleKickPlayer = (playerId: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'tv:kick_player', playerId }));
    }
  };

  const handleLaunchGame = (game: GameDefinition) => {
    soundEngine.playLaunch();
    setDetailGame(null);
    setShowPairing(false);
    setActiveGameId(game.id);
  };

  const handleExitGame = async (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => {
    if (activeGame) {
      await onRecordMatch({
        gameId: activeGame.id,
        gameTitle: activeGame.title,
        executionMode: activeGame.executionMode,
        players: finalScores,
        durationSec,
      });
    }
    setActiveGameId(null);
  };

  // ACTIVE GAME EXECUTION VIEWPORT (FULL SCREEN TV)
  if (activeGame) {
    return (
      <div className="fixed inset-0 z-40 bg-[#060912]">
        {activeGame.id === 'apex-velocity' ? (
          <ApexVelocity3D
            players={players}
            inputsRef={inputsRef}
            graphicsQuality={settings.graphicsQuality}
            onTriggerHaptic={triggerHaptic}
            onExitGame={handleExitGame}
          />
        ) : activeGame.id === 'stellar-vanguard' ? (
          <StellarVanguard3D
            players={players}
            inputsRef={inputsRef}
            graphicsQuality={settings.graphicsQuality}
            onTriggerHaptic={triggerHaptic}
            onExitGame={handleExitGame}
          />
        ) : activeGame.id === 'cyber-arena' ? (
          <CyberArenaStrikers
            players={players}
            inputsRef={inputsRef}
            onTriggerHaptic={triggerHaptic}
            onExitGame={handleExitGame}
          />
        ) : activeGame.id === 'neon-drift' ||
          activeGame.id === 'aether-chronicles' ||
          activeGame.id === 'arcane-tactics' ? (
          <ArcadeCanvasGames
            gameId={activeGame.id}
            players={players}
            inputsRef={inputsRef}
            onTriggerHaptic={triggerHaptic}
            onExitGame={handleExitGame}
          />
        ) : (
          <ExternalBridgeViewport
            game={activeGame}
            pairingCode={pairingCode}
            wsRef={wsRef}
            players={players}
            inputsRef={inputsRef}
            compatibility={compatibility}
            publicOrigin={publicOrigin}
            isPrivateOrigin={isPrivateOrigin}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => toggleFullscreen()}
            onSwitchToHostMode={onSwitchToHostMode}
            onTriggerHaptic={triggerHaptic}
            onExitGame={handleExitGame}
          />
        )}

        {!activeGame.isExternal && (
          <button
            onClick={() => toggleFullscreen()}
            className="fixed bottom-5 right-6 z-50 px-3.5 py-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 shadow-lg transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4 text-sky-400" /> : <Maximize2 className="w-4 h-4 text-sky-400" />}
            {isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen bg-[#070A10] text-slate-100 flex flex-col ${
        settings.accessibilityHighContrast ? 'contrast-125' : ''
      } ${settings.accessibilityLargeText ? 'text-lg' : ''}`}
    >
      {/* 3-ZONE TOP BAR CONTRACT */}
      <header className="sticky top-0 z-30 bg-[#070A10]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-18 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            onClick={() => {
              soundEngine.playNav();
              setSection('home');
            }}
            className="text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            PLAYLINK
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                ['home', 'Início'],
                ['library', 'Biblioteca'],
                ['external', 'Jogos Externos'],
                ['profiles', 'Perfis'],
                ['settings', 'Configurações'],
              ] as [TVSection, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => {
                  soundEngine.playNav();
                  setSection(id);
                }}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  section === id
                    ? 'text-white border-sky-400'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action CTA */}
          <div className="shrink-0">
            <button
              onClick={() => {
                soundEngine.playConfirm();
                setShowPairing(true);
              }}
              className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4" />
              Conectar Controle ({activePlayersCount}/4)
            </button>
          </div>
        </div>
      </header>

      {/* MAIN TV WORKSPACE */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 lg:px-10 py-8 space-y-10">
        {/* HOME & LIBRARY HERO SPOTLIGHT */}
        {(section === 'home' || section === 'library') && focusedGame && (
          <section className="relative rounded-3xl overflow-hidden border border-white/10 min-h-[420px] lg:min-h-[460px] flex items-end">
            <div className="absolute inset-0">
              <GameCoverArt game={focusedGame} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#070A10] via-[#070A10]/65 to-transparent" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#070A10]/95 via-[#070A10]/55 to-transparent" />
            </div>

            <div className="relative z-10 p-8 lg:p-12 max-w-2xl space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-sky-300 font-medium">
                <span>{focusedGame.category}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedGame.originalPlatform}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {focusedGame.minPlayers}–{focusedGame.maxPlayers} Jogadores
                </span>
                <span aria-hidden="true">·</span>
                <span>Classificação {focusedGame.rating}</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
                {focusedGame.title}
              </h1>

              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                {focusedGame.description}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  onClick={() => handleLaunchGame(focusedGame)}
                  className="px-6 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Iniciar na TV
                </button>
                <button
                  onClick={() => {
                    soundEngine.playConfirm();
                    setDetailGame(focusedGame);
                  }}
                  className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Info className="w-4 h-4" />
                  Detalhes e Controles
                </button>
                <button
                  onClick={() => setShowPairing(true)}
                  className="px-5 py-3 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Smartphone className="w-4 h-4 text-sky-400" />
                  {activePlayersCount > 0 ? `${activePlayersCount} Controle(s) Ativo(s)` : `Código ${pairingCode || '------'}`}
                </button>
                <button
                  onClick={() => toggleFullscreen()}
                  className="px-4 py-3 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4 text-sky-400" /> : <Maximize2 className="w-4 h-4 text-sky-400" />}
                  {isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
                </button>
              </div>
            </div>

            {/* Connected Players Strip in Hero Bottom-Right */}
            <div className="hidden xl:flex relative z-10 ml-auto p-8 items-center gap-3">
              {([1, 2, 3, 4] as const).map((slot) => {
                const p = players.find((pl) => pl.slot === slot);
                return (
                  <div
                    key={slot}
                    className={`px-3.5 py-2 rounded-xl border text-xs ${
                      p
                        ? p.connected
                          ? 'bg-black/65 border-white/20 text-white'
                          : 'bg-black/50 border-amber-400/30 text-amber-200'
                        : 'bg-black/35 border-white/5 text-slate-500'
                    }`}
                  >
                    <div className="font-mono-tabular font-bold" style={{ color: p ? p.color : undefined }}>
                      P{slot}
                    </div>
                    <div className="truncate max-w-[82px]">
                      {p ? (p.connected ? p.name : `${p.name} (Offline)`) : 'Livre'}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* HOME & LIBRARY SHELVES */}
        {(section === 'home' || section === 'library') && (
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-white">Biblioteca de Jogos</h2>
              <div className="flex items-center gap-1 p-1 bg-slate-900/90 border border-white/10 rounded-xl overflow-x-auto max-w-full no-scrollbar">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => {
                      soundEngine.playNav();
                      setSelectedCategory(cat.id);
                      setFocusedIndex(0);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      selectedCategory === cat.id
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredGames.map((game, idx) => {
                const isFocused = idx === focusedIndex;
                return (
                  <div
                    key={game.id}
                    onMouseEnter={() => setFocusedIndex(idx)}
                    onClick={() => {
                      setFocusedIndex(idx);
                      setDetailGame(game);
                    }}
                    className={`group cursor-pointer rounded-2xl overflow-hidden bg-[#0D1322] border transition-transform duration-150 ${
                      isFocused
                        ? 'border-sky-400 ring-2 ring-sky-400/30 -translate-y-1'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="aspect-video relative overflow-hidden">
                      <GameCoverArt game={game} className="group-hover:scale-105 transition-transform duration-300" />
                    </div>
                    <div className="p-5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-white truncate">{game.title}</h3>
                        <span className="text-xs font-mono-tabular text-sky-400 shrink-0">
                          {game.minPlayers}–{game.maxPlayers}P
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 flex items-center gap-1.5 truncate">
                        <span>{game.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{game.isExternal ? 'Bridge Externo / Cloud' : game.executionMode.toUpperCase()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{game.rating}</span>
                      </div>
                      <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">{game.subtitle}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* EXTERNAL & CLOUD ARCHITECTURE SECTION */}
        {section === 'external' && (
          <section className="space-y-8">
            <div className="rounded-3xl bg-[#0B101D] border border-white/10 p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-4">
                <div className="text-xs font-medium text-sky-400">
                  Arquitetura Multiplataforma · Modo 3 e Jogos Externos
                </div>
                <h1 className="text-3xl font-bold text-white text-balance">
                  Execução Externa para Jogos Mobile e Cloud Gaming
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Smart TVs (Tizen, webOS, Android TV) possuem limitações para rodar binários pesados de Android/iOS diretamente no navegador. O PLAYLINK resolve isso separando a execução do controle: o jogo executa em um nó Cloud GPU ou dispositivo host compatível, envia o vídeo para a TV via WebRTC e recebe os comandos adaptativos do smartphone com baixa latência.
                </p>
              </div>
              <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <div className="bg-[#070B14] border border-white/10 rounded-xl p-4">
                  <Tv className="w-5 h-5 text-sky-400 mb-2" />
                  <div className="font-semibold text-white">TV Recebe Vídeo</div>
                  <div className="text-slate-400 mt-1">Stream WebRTC 1080p/4K direto na tela grande.</div>
                </div>
                <div className="bg-[#070B14] border border-white/10 rounded-xl p-4">
                  <Smartphone className="w-5 h-5 text-emerald-400 mb-2" />
                  <div className="font-semibold text-white">Celular Controla</div>
                  <div className="text-slate-400 mt-1">Layout tátil exclusivo por título sem espelhar imagem.</div>
                </div>
                <div className="bg-[#070B14] border border-white/10 rounded-xl p-4">
                  <Cloud className="w-5 h-5 text-indigo-400 mb-2" />
                  <div className="font-semibold text-white">Nó Remoto / Cloud</div>
                  <div className="text-slate-400 mt-1">Processamento externo fora do hardware da TV.</div>
                </div>
                <div className="bg-[#070B14] border border-white/10 rounded-xl p-4">
                  <ShieldCheck className="w-5 h-5 text-amber-400 mb-2" />
                  <div className="font-semibold text-white">Perfis Adaptáveis</div>
                  <div className="text-slate-400 mt-1">Botões dedicados para RPG, Corrida ou Aventura.</div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {GAMES_CATALOG.filter((g) => g.isExternal).map((game) => (
                <div
                  key={game.id}
                  className="rounded-2xl bg-[#0D1322] border border-white/10 overflow-hidden flex flex-col sm:flex-row"
                >
                  <div className="sm:w-52 aspect-video sm:aspect-auto shrink-0">
                    <GameCoverArt game={game} />
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <div className="text-xs text-sky-400 mb-1">
                        {game.originalPlatform} · {game.category}
                      </div>
                      <h3 className="text-lg font-bold text-white">{game.title}</h3>
                      <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{game.compatibilityNote}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleLaunchGame(game)}
                        className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition-colors"
                      >
                        Abrir Receptor Bridge
                      </button>
                      <button
                        onClick={() => setDetailGame(game)}
                        className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs transition-colors"
                      >
                        Perfil de Botões
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* PROFILES & MATCH HISTORY */}
        {section === 'profiles' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-sky-400" />
                  Perfis de Jogadores
                </h2>
              </div>

              <div className="space-y-3">
                {profiles.map((prof) => (
                  <div
                    key={prof.id}
                    className="rounded-2xl bg-[#0D1322] border border-white/10 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        style={{ backgroundColor: prof.avatarColor }}
                        className="w-11 h-11 rounded-xl flex items-center justify-center font-bold text-slate-950 text-sm shrink-0"
                      >
                        {prof.avatarInitials}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">{prof.name}</div>
                        <div className="text-xs text-slate-400 font-mono-tabular">
                          {prof.gamesPlayed} partidas · {prof.totalMinutes} min jogados
                        </div>
                      </div>
                    </div>
                    {profiles.length > 1 && (
                      <button
                        onClick={() => onDeleteProfile(prof.id)}
                        aria-label={`Remover ${prof.name}`}
                        className="p-2 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newProfileName.trim()) return;
                  await onCreateProfile(newProfileName, newProfileColor);
                  setNewProfileName('');
                }}
                className="rounded-2xl bg-[#0B101D] border border-white/10 p-5 space-y-3"
              >
                <div className="text-sm font-semibold text-white">Novo Perfil</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Nome do jogador"
                    maxLength={24}
                    className="flex-1 px-3.5 py-2.5 rounded-lg bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-sky-400"
                  />
                  <input
                    type="color"
                    value={newProfileColor}
                    onChange={(e) => setNewProfileColor(e.target.value)}
                    aria-label="Cor do perfil"
                    className="w-11 h-10 rounded-lg bg-slate-950 border border-white/10 cursor-pointer"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar Perfil
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <History className="w-5 h-5 text-sky-400" />
                Histórico de Partidas
              </h2>

              <div className="rounded-2xl bg-[#0D1322] border border-white/10 overflow-hidden">
                {history.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    Nenhuma partida registrada ainda. Inicie um jogo para salvar pontuações aqui.
                  </div>
                ) : (
                  <div className="divide-y divide-white/10">
                    {history.map((item) => (
                      <div key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <div className="text-sm font-bold text-white">{item.gameTitle}</div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {new Date(item.playedAt).toLocaleString('pt-BR')} ·{' '}
                            <span className="font-mono-tabular">{item.durationSec}s</span> ·{' '}
                            {item.executionMode.toUpperCase()}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          {item.players.map((p, idx) => (
                            <div key={idx} className="text-right">
                              <div className="text-xs text-slate-400">{p.name}</div>
                              <div className="text-sm font-bold font-mono-tabular text-sky-400 flex items-center gap-1 justify-end">
                                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                                {p.score.toLocaleString()}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* SETTINGS & COMPATIBILITY DIAGNOSTICS */}
        {section === 'settings' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 space-y-6">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Sliders className="w-5 h-5 text-sky-400" />
                Configurações do Console PLAYLINK
              </h2>

              <div className="rounded-2xl bg-[#0D1322] border border-white/10 p-6 space-y-6">
                {/* Audio */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-white flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-sky-400" />
                      Volume de Áudio e Efeitos
                    </span>
                    <span className="text-sm font-mono-tabular text-sky-400">{settings.audioVolume}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={settings.audioVolume}
                    onChange={(e) => onUpdateSettings({ audioVolume: Number(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-slate-400">Efeitos sonoros de interface e jogos</span>
                    <button
                      onClick={() => onUpdateSettings({ sfxEnabled: !settings.sfxEnabled })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        settings.sfxEnabled ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {settings.sfxEnabled ? 'Ativado' : 'Silenciado'}
                    </button>
                  </div>
                </div>

                <div className="h-px bg-white/10" />

                {/* Graphics Quality */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">Qualidade Gráfica na TV</div>
                    <div className="text-xs text-slate-400">
                      Recomendado para este aparelho: {compatibility.recommendedQuality}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-950 border border-white/10 rounded-lg">
                    {(['720p', '1080p', '4K'] as const).map((q) => (
                      <button
                        key={q}
                        onClick={() => onUpdateSettings({ graphicsQuality: q })}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                          settings.graphicsQuality === q
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Stick Sensitivity */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-white">Sensibilidade Padrão dos Analógicos</span>
                    <span className="text-sm font-mono-tabular text-sky-400">
                      {settings.stickSensitivity.toFixed(1)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.1}
                    value={settings.stickSensitivity}
                    onChange={(e) => onUpdateSettings({ stickSensitivity: Number(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                </div>

                {/* Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
                  <button
                    onClick={() => onUpdateSettings({ vibrationEnabled: !settings.vibrationEnabled })}
                    className="p-3.5 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-between text-left"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">Vibração nos Controles</div>
                      <div className="text-[11px] text-slate-400">Pulso tátil ao colidir ou disparar</div>
                    </div>
                    <span className={`text-xs font-bold ${settings.vibrationEnabled ? 'text-sky-400' : 'text-slate-500'}`}>
                      {settings.vibrationEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <button
                    onClick={() => onUpdateSettings({ autoReconnect: !settings.autoReconnect })}
                    className="p-3.5 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-between text-left"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">Reconexão Automática</div>
                      <div className="text-[11px] text-slate-400">Restaura slot se a rede oscilar</div>
                    </div>
                    <span className={`text-xs font-bold ${settings.autoReconnect ? 'text-sky-400' : 'text-slate-500'}`}>
                      {settings.autoReconnect ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <button
                    onClick={() => onUpdateSettings({ accessibilityHighContrast: !settings.accessibilityHighContrast })}
                    className="p-3.5 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-between text-left"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">Acessibilidade: Alto Contraste</div>
                      <div className="text-[11px] text-slate-400">Reforça leitura em telas grandes</div>
                    </div>
                    <span
                      className={`text-xs font-bold ${
                        settings.accessibilityHighContrast ? 'text-sky-400' : 'text-slate-500'
                      }`}
                    >
                      {settings.accessibilityHighContrast ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <div className="p-3.5 rounded-xl bg-slate-950 border border-white/10 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-white">Idioma da Interface</div>
                      <div className="text-[11px] text-slate-400">Menus da TV e Controles</div>
                    </div>
                    <select
                      value={settings.language}
                      onChange={(e) => onUpdateSettings({ language: e.target.value as ConsoleSettings['language'] })}
                      className="bg-slate-900 border border-white/10 rounded-md px-2 py-1 text-xs text-white"
                    >
                      <option value="pt-BR">Português (BR)</option>
                      <option value="en-US">English (US)</option>
                      <option value="es-ES">Español</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Hardware & Browser Compatibility + Device Manager */}
            <div className="lg:col-span-5 space-y-6">
              <div className="rounded-2xl bg-[#0D1322] border border-white/10 p-6 space-y-4">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-sky-400" />
                  Diagnóstico de Smart TV e Navegador
                </h3>
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">Plataforma Detectada</span>
                    <span className="text-white font-medium">{compatibility.platformName}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">Motor do Navegador</span>
                    <span className="text-white font-medium">{compatibility.browserEngine}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">WebGL 2.0 (Jogos 3D)</span>
                    <span className={compatibility.webgl2 ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                      {compatibility.webgl2 ? 'Suportado' : 'Fallback HTML5'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">WebSocket Tempo Real</span>
                    <span className={compatibility.websocket ? 'text-emerald-400 font-semibold' : 'text-rose-400'}>
                      {compatibility.websocket ? 'Ativo' : 'Indisponível'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">WebRTC (Cloud / Streaming)</span>
                    <span className={compatibility.webrtc ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                      {compatibility.webrtc ? 'Compatível' : 'Limitado'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/5">
                    <span className="text-slate-400">Compatibilidade TV Priorizada</span>
                    <span className="text-slate-200">Tizen · webOS · Android TV · Fire TV</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-400">WebRTC / Streaming</span>
                    <span className={compatibility.fallbackModeRecommended ? 'text-amber-400' : 'text-emerald-400'}>
                      {compatibility.fallbackModeRecommended ? 'Modo Fallback Recomendado' : 'Streaming Completo'}
                    </span>
                  </div>
                </div>

                {compatibility.platformCaveats.length > 0 && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-3 space-y-1.5 text-[11px] text-amber-200">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      Observações de Plataforma ({compatibility.platformName})
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-amber-100/85">
                      {compatibility.platformCaveats.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-2 border-t border-white/10 space-y-2">
                  <label className="block text-[11px] text-slate-400">
                    Domínio Público do QR Code (persistido no servidor)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={publicUrlDraft}
                      onChange={(e) => setPublicUrlDraft(e.target.value)}
                      placeholder={publicOrigin || 'https://playlink.seudominio.com'}
                      className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-white/10 text-xs font-mono-tabular text-slate-200"
                    />
                    <button
                      onClick={async () => {
                        await handleSavePublicBaseUrl(publicUrlDraft);
                        setPublicUrlSaved(true);
                        setTimeout(() => setPublicUrlSaved(false), 1800);
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white shrink-0"
                    >
                      {publicUrlSaved ? 'Salvo' : 'Salvar URL'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-[#0D1322] border border-white/10 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-sky-400" />
                    Dispositivos Pareados
                  </h3>
                  <button
                    onClick={() => setShowPairing(true)}
                    className="text-xs text-sky-400 hover:underline font-medium"
                  >
                    Abrir QR Code
                  </button>
                </div>
                {players.length === 0 ? (
                  <div className="text-xs text-slate-400">
                    Nenhum smartphone conectado no momento. Use o código{' '}
                    <span className="font-mono-tabular text-sky-400 font-bold">{pairingCode || '------'}</span> ou escaneie o QR Code.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {players.map((p) => (
                      <div
                        key={p.playerId}
                        className="flex items-center justify-between bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-bold font-mono-tabular" style={{ color: p.color }}>
                            P{p.slot}
                          </span>
                          <span className="text-white font-medium truncate">{p.name}</span>
                          <span className="text-slate-500 truncate">{p.deviceLabel}</span>
                          <span className={p.connected ? 'text-emerald-400' : 'text-amber-400'}>
                            {p.connected ? 'Ativo' : 'Desconectado'}
                          </span>
                        </div>
                        <button
                          onClick={() => handleKickPlayer(p.playerId)}
                          className="text-rose-400 hover:text-rose-300 font-medium shrink-0 ml-2"
                        >
                          Remover
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* GAME DETAILS & CONTROLLER PROFILE MODAL */}
      {detailGame && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
          <div className="w-full max-w-3xl bg-[#0B101D] border border-white/15 rounded-2xl overflow-hidden shadow-2xl">
            <div className="relative h-56">
              <GameCoverArt game={detailGame} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B101D] via-[#0B101D]/45 to-transparent" />
              <button
                onClick={() => setDetailGame(null)}
                aria-label="Fechar detalhes"
                className="absolute top-4 right-4 p-2 rounded-lg bg-black/60 hover:bg-black/80 text-white"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="absolute bottom-5 left-6 right-6">
                <div className="text-xs text-sky-300 mb-1">
                  {detailGame.category} · {detailGame.originalPlatform} · {detailGame.minPlayers}–{detailGame.maxPlayers}{' '}
                  Jogadores · {detailGame.rating}
                </div>
                <h2 className="text-2xl font-bold text-white">{detailGame.title}</h2>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <p className="text-sm text-slate-300 leading-relaxed">{detailGame.description}</p>

              <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">Mapeamento Automático do Controle</span>
                  <span className="text-sky-400">{detailGame.controllerPreset}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="bg-slate-900 rounded-lg px-3 py-2">
                    <span className="text-emerald-400 font-bold mr-1.5">A</span>
                    <span className="text-slate-200">{detailGame.buttonLabels.a}</span>
                  </div>
                  <div className="bg-slate-900 rounded-lg px-3 py-2">
                    <span className="text-rose-400 font-bold mr-1.5">B</span>
                    <span className="text-slate-200">{detailGame.buttonLabels.b}</span>
                  </div>
                  <div className="bg-slate-900 rounded-lg px-3 py-2">
                    <span className="text-sky-400 font-bold mr-1.5">X</span>
                    <span className="text-slate-200">{detailGame.buttonLabels.x}</span>
                  </div>
                  <div className="bg-slate-900 rounded-lg px-3 py-2">
                    <span className="text-amber-400 font-bold mr-1.5">Y</span>
                    <span className="text-slate-200">{detailGame.buttonLabels.y}</span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{detailGame.compatibilityNote}</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3">
                <button
                  onClick={() => setDetailGame(null)}
                  className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white"
                >
                  Voltar
                </button>
                <button
                  onClick={() => handleLaunchGame(detailGame)}
                  className="px-6 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center gap-2"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Iniciar Jogo na TV
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QR CODE PAIRING MODAL */}
      <PairingModal
        open={showPairing}
        pairingCode={pairingCode}
        expiresAt={expiresAt}
        tvName={tvName}
        sessionState={sessionState}
        sessionError={sessionError}
        publicOrigin={publicOrigin}
        isPrivateOrigin={isPrivateOrigin}
        players={players}
        onClose={() => setShowPairing(false)}
        onRenewCode={handleRenewCode}
        onEnsureSession={ensureSession}
        onSavePublicBaseUrl={handleSavePublicBaseUrl}
        onKickPlayer={handleKickPlayer}
        onOpenLocalController={() => onSwitchToControllerMode(pairingCode)}
      />
    </div>
  );
};
