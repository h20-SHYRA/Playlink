import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Gamepad2,
  Grid,
  Home,
  Maximize2,
  Minimize2,
  Sliders,
  Vibrate,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { GAMES_CATALOG } from '../../data/games';
import { useFullscreen } from '../../utils/useFullscreen';
import type {
  AnalogVector,
  ControllerCustomization,
  ControllerInputState,
  ControllerLayoutPreset,
  GameDefinition,
  TVNavCommand,
  TVSection,
} from '../../types/playlink';
import { VirtualStick } from './VirtualStick';

interface ControllerViewProps {
  initialCode?: string;
  savedLayouts: Record<string, ControllerCustomization>;
  onSaveLayout: (gameId: string, layout: ControllerCustomization) => void;
  onSwitchToTV?: () => void;
  embedded?: boolean;
}

const DEFAULT_CUSTOMIZATION: ControllerCustomization = {
  preset: 'console-standard',
  scale: 1,
  sensitivity: 1,
  hapticsEnabled: true,
  showRightStick: true,
  leftClusterOffset: { x: 0, y: 0 },
  rightClusterOffset: { x: 0, y: 0 },
};

const EMPTY_INPUT: ControllerInputState = {
  leftStick: { x: 0, y: 0 },
  rightStick: { x: 0, y: 0 },
  dpad: { up: false, down: false, left: false, right: false },
  buttons: {
    a: false,
    b: false,
    x: false,
    y: false,
    l1: false,
    r1: false,
    l2: false,
    r2: false,
    start: false,
    select: false,
    move: false,
    act1: false,
    act2: false,
  },
  timestamp: 0,
};

export const ControllerView: React.FC<ControllerViewProps> = ({
  initialCode = '',
  savedLayouts,
  onSaveLayout,
  onSwitchToTV,
  embedded = false,
}) => {
  const [pairingCode, setPairingCode] = useState(initialCode.replace(/\D/g, '').slice(0, 6));
  const [playerName, setPlayerName] = useState('Jogador');
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playerInfo, setPlayerInfo] = useState<{ slot: number; color: string; name: string } | null>(null);
  const [latencyMs, setLatencyMs] = useState<number>(12);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [tvSection, setTvSection] = useState<TVSection>('home');
  const [showCustomize, setShowCustomize] = useState(false);
  const [showGamePicker, setShowGamePicker] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);
  const { isFullscreen, toggleFullscreen } = useFullscreen();

  const wsRef = useRef<WebSocket | null>(null);
  const playerTokenRef = useRef<string>('');
  const manualLeaveRef = useRef(false);
  const inputStateRef = useRef<ControllerInputState>(structuredClone(EMPTY_INPUT));
  const [pressedUI, setPressedUI] = useState<Record<string, boolean>>({});
  const reconnectTimerRef = useRef<number | null>(null);

  const activeGame: GameDefinition | null = useMemo(
    () => GAMES_CATALOG.find((g) => g.id === activeGameId) || null,
    [activeGameId],
  );

  const layoutKey = activeGameId || 'tv-menu';
  const [custom, setCustom] = useState<ControllerCustomization>(DEFAULT_CUSTOMIZATION);

  useEffect(() => {
    const existing = savedLayouts[layoutKey];
    if (existing) {
      setCustom(existing);
    } else if (activeGame) {
      setCustom({ ...DEFAULT_CUSTOMIZATION, preset: activeGame.controllerPreset });
    } else {
      setCustom(DEFAULT_CUSTOMIZATION);
    }
  }, [layoutKey, savedLayouts, activeGame]);

  useEffect(() => {
    const checkOrientation = () => {
      setIsPortrait(window.innerHeight > window.innerWidth && window.innerWidth < 768);
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    return () => window.removeEventListener('resize', checkOrientation);
  }, []);

  const triggerVibrate = useCallback(
    (pattern: number | number[]) => {
      if (!custom.hapticsEnabled) return;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(pattern);
        } catch {
          // Ignore unsupported browser vibration blocks
        }
      }
    },
    [custom.hapticsEnabled],
  );

  const sendInputFrame = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    inputStateRef.current.timestamp = Date.now();
    ws.send(
      JSON.stringify({
        type: 'controller:input',
        input: inputStateRef.current,
      }),
    );
  }, []);

  const sendNavCommand = useCallback((command: TVNavCommand) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'controller:nav', command }));
  }, []);

  const connectToSession = useCallback(
    (codeToJoin: string) => {
      const cleanCode = codeToJoin.replace(/\D/g, '').slice(0, 6);
      if (cleanCode.length !== 6) {
        setErrorMsg('Digite o código numérico de 6 dígitos exibido na TV.');
        return;
      }

      manualLeaveRef.current = false;
      setErrorMsg(null);
      setStatus('connecting');

      if (wsRef.current) {
        wsRef.current.close();
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        const ua = navigator.userAgent;
        const deviceLabel = /iphone/i.test(ua)
          ? 'iPhone'
          : /ipad/i.test(ua)
            ? 'iPad'
            : /android/i.test(ua)
              ? 'Android'
              : 'Navegador Web';

        ws.send(
          JSON.stringify({
            type: 'controller:join',
            pairingCode: cleanCode,
            name: playerName.trim() || 'Jogador',
            deviceLabel,
            playerToken: playerTokenRef.current || undefined,
          }),
        );
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string);
          if (msg.type === 'error') {
            setErrorMsg(msg.message || 'Falha ao conectar na sessão.');
            setStatus('disconnected');
            return;
          }
          if (msg.type === 'controller:joined') {
            playerTokenRef.current = msg.playerToken;
            setPlayerInfo({ slot: msg.slot, color: msg.color, name: msg.name });
            setStatus('connected');
            setErrorMsg(null);
            triggerVibrate([20, 30, 20]);
            return;
          }
          if (msg.type === 'session:state') {
            setActiveGameId(msg.activeGameId || null);
            if (msg.activeSection) setTvSection(msg.activeSection);
            return;
          }
          if (msg.type === 'controller:haptic') {
            triggerVibrate(msg.pattern || [30]);
            return;
          }
          if (msg.type === 'controller:pong' && typeof msg.clientSentAt === 'number') {
            const rtt = Math.max(1, Math.round((Date.now() - msg.clientSentAt) / 2));
            setLatencyMs(rtt);
            return;
          }
          if (msg.type === 'controller:kicked') {
            manualLeaveRef.current = true;
            setStatus('disconnected');
            setPlayerInfo(null);
            setErrorMsg(msg.reason || 'Controle desconectado.');
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!manualLeaveRef.current && cleanCode.length === 6) {
          setStatus('disconnected');
          reconnectTimerRef.current = window.setTimeout(() => {
            connectToSession(cleanCode);
          }, 2000);
        } else {
          setStatus('disconnected');
        }
      };
    },
    [playerName, triggerVibrate],
  );

  // Auto-join if URL or parent Host updates initialCode to 6 digits
  useEffect(() => {
    const clean = initialCode.replace(/\D/g, '').slice(0, 6);
    if (clean.length === 6) {
      setPairingCode(clean);
      if (status === 'disconnected' && !manualLeaveRef.current) {
        connectToSession(clean);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        manualLeaveRef.current = true;
        wsRef.current.close();
      }
    };
  }, []);

  // Periodic RTT latency ping + continuous stick stream when tilted
  useEffect(() => {
    if (status !== 'connected') return;
    const pingTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'controller:ping', clientSentAt: Date.now(), lastLatencyMs: latencyMs }));
      }
    }, 2500);

    const streamTimer = window.setInterval(() => {
      const s = inputStateRef.current;
      const stickActive =
        Math.abs(s.leftStick.x) > 0.02 ||
        Math.abs(s.leftStick.y) > 0.02 ||
        Math.abs(s.rightStick.x) > 0.02 ||
        Math.abs(s.rightStick.y) > 0.02;
      if (stickActive) {
        sendInputFrame();
      }
    }, 33); // ~30Hz continuous stick updates when active

    return () => {
      clearInterval(pingTimer);
      clearInterval(streamTimer);
    };
  }, [status, latencyMs, sendInputFrame]);

  const handleDisconnect = () => {
    manualLeaveRef.current = true;
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'controller:leave' }));
      wsRef.current.close();
    }
    playerTokenRef.current = '';
    setStatus('disconnected');
    setPlayerInfo(null);
  };

  const setButtonState = (
    key: keyof ControllerInputState['buttons'],
    pressed: boolean,
    navWhenInMenu?: TVNavCommand,
  ) => {
    if (inputStateRef.current.buttons[key] === pressed) return;
    inputStateRef.current.buttons[key] = pressed;
    setPressedUI((prev) => ({ ...prev, [key]: pressed }));
    if (pressed) {
      triggerVibrate(12);
      if (!activeGameId && navWhenInMenu) {
        sendNavCommand(navWhenInMenu);
      }
    }
    sendInputFrame();
  };

  const setDpadState = (dir: keyof ControllerInputState['dpad'], pressed: boolean) => {
    if (inputStateRef.current.dpad[dir] === pressed) return;
    inputStateRef.current.dpad[dir] = pressed;
    setPressedUI((prev) => ({ ...prev, [`dpad_${dir}`]: pressed }));
    if (pressed) {
      triggerVibrate(10);
      if (!activeGameId) {
        sendNavCommand(dir);
      }
    }
    sendInputFrame();
  };

  const handleLeftStick = (vec: AnalogVector) => {
    inputStateRef.current.leftStick = vec;
    sendInputFrame();
  };

  const handleRightStick = (vec: AnalogVector) => {
    inputStateRef.current.rightStick = vec;
    sendInputFrame();
  };

  const launchGameFromPhone = (gameId: string | null) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'controller:launch_game', gameId }));
    triggerVibrate([15, 25, 15]);
    setShowGamePicker(false);
  };

  const accent = playerInfo?.color || '#00D4FF';

  // PAIRING VIEW
  if (status !== 'connected') {
    return (
      <div
        className={`${
          embedded ? 'w-full py-6 px-4 rounded-2xl border border-white/10 bg-[#070A10]' : 'min-h-screen bg-[#070A10] p-6'
        } text-slate-100 flex flex-col items-center justify-center`}
      >
        <div className="w-full max-w-md bg-[#0D1322] border border-white/10 rounded-2xl p-7 shadow-2xl">
          <div className="flex items-center justify-between mb-6">
            <div>
              <div className="text-xl font-bold tracking-tight text-white">PLAYLINK</div>
              <div className="text-xs text-slate-400">Controle Sem Fio no Navegador</div>
            </div>
            {onSwitchToTV && (
              <button
                onClick={onSwitchToTV}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors"
              >
                Ir para TV
              </button>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Seu Nome / Apelido</label>
              <input
                type="text"
                value={playerName}
                maxLength={20}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Ex: Jogador 1"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-white/10 text-white text-sm focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Código da Sessão na TV (6 dígitos)</label>
              <input
                type="text"
                inputMode="numeric"
                value={pairingCode}
                maxLength={6}
                onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full px-4 py-3.5 rounded-xl bg-slate-950 border border-white/10 text-center text-2xl font-bold font-mono-tabular tracking-[0.35em] text-sky-400 focus:outline-none focus:border-sky-400"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-3 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <button
              onClick={() => connectToSession(pairingCode)}
              disabled={status === 'connecting'}
              className="w-full py-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition-colors flex items-center justify-center gap-2"
            >
              <Gamepad2 className="w-4 h-4" />
              {status === 'connecting' ? 'Pareando com a TV...' : 'Conectar Controle à TV'}
            </button>
          </div>

          <p className="mt-5 text-xs text-slate-500 text-center leading-relaxed">
            O jogo é executado e exibido exclusivamente na Smart TV. Este smartphone opera como controle sem fio dedicado.
          </p>
        </div>
      </div>
    );
  }

  const labels = activeGame?.buttonLabels || {
    a: 'Confirmar',
    b: 'Voltar',
    x: 'Detalhes',
    y: 'Opções',
    l1: 'Aba Ant.',
    r1: 'Próx. Aba',
    l2: 'Zoom -',
    r2: 'Zoom +',
    move: 'Mover',
    act1: 'Atalho 1',
    act2: 'Atalho 2',
    leftStick: 'Navegar',
    rightStick: 'Rolar',
  };

  const faceBtnBase =
    'controller-surface rounded-full font-bold flex flex-col items-center justify-center border transition-transform duration-75 active:scale-90 select-none';

  return (
    <div
      className={`controller-surface ${
        embedded
          ? 'w-full min-h-[380px] rounded-2xl border border-white/15 shadow-2xl'
          : 'fixed inset-0'
      } bg-[#060912] text-slate-100 flex flex-col justify-between overflow-hidden select-none`}
    >
      {/* Subtle Portrait Hint Banner (does not block play) */}
      {isPortrait && !embedded && (
        <div className="bg-sky-500/15 border-b border-sky-400/25 px-3 py-1.5 text-[11px] text-sky-200 text-center">
          Gire o smartphone para a posição horizontal para melhor ergonomia de controle.
        </div>
      )}

      {/* TOP SHOULDER & STATUS BAR */}
      <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0A0F1D]">
        {/* L2 & L1 */}
        <div className="flex items-center gap-2">
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('l2', true);
            }}
            onPointerUp={() => setButtonState('l2', false)}
            onPointerCancel={() => setButtonState('l2', false)}
            className={`controller-surface min-w-[54px] h-10 px-3 rounded-lg text-xs font-bold border transition-colors ${
              pressedUI.l2 ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
            }`}
          >
            L2 <span className="hidden sm:inline font-normal opacity-75">· {labels.l2}</span>
          </button>
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('l1', true, 'tab_prev');
            }}
            onPointerUp={() => setButtonState('l1', false)}
            onPointerCancel={() => setButtonState('l1', false)}
            className={`controller-surface min-w-[54px] h-10 px-3 rounded-lg text-xs font-bold border transition-colors ${
              pressedUI.l1 ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
            }`}
          >
            L1 <span className="hidden sm:inline font-normal opacity-75">· {labels.l1}</span>
          </button>
        </div>

        {/* Center Player Slot, Select/Start & Menu Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('select', true, 'back');
            }}
            onPointerUp={() => setButtonState('select', false)}
            onPointerCancel={() => setButtonState('select', false)}
            className={`controller-surface h-8 px-2.5 rounded-md text-[11px] font-semibold border ${
              pressedUI.select ? 'bg-white text-slate-950 border-white' : 'bg-slate-900 text-slate-300 border-white/15'
            }`}
          >
            SELECT
          </button>

          <div
            style={{ borderColor: accent }}
            className="h-9 px-3 rounded-lg bg-slate-950 border flex items-center gap-2 text-xs"
          >
            <span className="font-bold font-mono-tabular" style={{ color: accent }}>
              P{playerInfo?.slot || 1}
            </span>
            <span className="hidden md:inline text-slate-300 truncate max-w-[120px]">
              {activeGame ? activeGame.title : `TV · ${tvSection}`}
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-400 flex items-center gap-1">
              <Wifi className="w-3 h-3 text-emerald-400" />
              {latencyMs}ms
            </span>
          </div>

          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('start', true, 'start');
            }}
            onPointerUp={() => setButtonState('start', false)}
            onPointerCancel={() => setButtonState('start', false)}
            className={`controller-surface h-8 px-2.5 rounded-md text-[11px] font-semibold border ${
              pressedUI.start ? 'bg-white text-slate-950 border-white' : 'bg-slate-900 text-slate-300 border-white/15'
            }`}
          >
            START
          </button>
        </div>

        {/* R1 & R2 */}
        <div className="flex items-center gap-2">
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('r1', true, 'tab_next');
            }}
            onPointerUp={() => setButtonState('r1', false)}
            onPointerCancel={() => setButtonState('r1', false)}
            className={`controller-surface min-w-[54px] h-10 px-3 rounded-lg text-xs font-bold border transition-colors ${
              pressedUI.r1 ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
            }`}
          >
            R1 <span className="hidden sm:inline font-normal opacity-75">· {labels.r1}</span>
          </button>
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              setButtonState('r2', true);
            }}
            onPointerUp={() => setButtonState('r2', false)}
            onPointerCancel={() => setButtonState('r2', false)}
            className={`controller-surface min-w-[54px] h-10 px-3 rounded-lg text-xs font-bold border transition-colors ${
              pressedUI.r2 ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
            }`}
          >
            R2 <span className="hidden sm:inline font-normal opacity-75">· {labels.r2}</span>
          </button>
        </div>
      </div>

      {/* MAIN GAMEPAD SURFACE */}
      <div className="flex-1 flex flex-wrap md:flex-nowrap items-center justify-between px-3 sm:px-8 py-3 gap-3 relative overflow-x-auto">
        {/* LEFT SIDE: Left Analog + D-Pad + Move Button */}
        <div
          style={{
            transform: `translate(${custom.leftClusterOffset.x}px, ${custom.leftClusterOffset.y}px) scale(${custom.scale})`,
          }}
          className="flex items-center gap-3 sm:gap-6 origin-left"
        >
          <div className="flex flex-col items-center gap-3">
            <VirtualStick
              label={labels.leftStick}
              accentColor={accent}
              sensitivity={custom.sensitivity}
              size={114}
              onChange={handleLeftStick}
            />
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setButtonState('move', true);
              }}
              onPointerUp={() => setButtonState('move', false)}
              onPointerCancel={() => setButtonState('move', false)}
              className={`controller-surface h-10 px-4 rounded-xl text-xs font-semibold border transition-colors ${
                pressedUI.move
                  ? 'bg-sky-400 text-slate-950 border-sky-200'
                  : 'bg-slate-900/90 text-slate-200 border-white/15'
              }`}
            >
              {labels.move}
            </button>
          </div>

          {/* Digital D-Pad */}
          <div className="grid grid-cols-3 grid-rows-3 gap-1 w-[114px] h-[114px]">
            <div />
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setDpadState('up', true);
              }}
              onPointerUp={() => setDpadState('up', false)}
              onPointerCancel={() => setDpadState('up', false)}
              aria-label="Cima"
              className={`controller-surface rounded-t-lg border flex items-center justify-center ${
                pressedUI.dpad_up ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
              }`}
            >
              <ChevronUp className="w-5 h-5" />
            </button>
            <div />

            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setDpadState('left', true);
              }}
              onPointerUp={() => setDpadState('left', false)}
              onPointerCancel={() => setDpadState('left', false)}
              aria-label="Esquerda"
              className={`controller-surface rounded-l-lg border flex items-center justify-center ${
                pressedUI.dpad_left ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
              }`}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="bg-slate-950 border border-white/10 rounded-sm" />
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setDpadState('right', true);
              }}
              onPointerUp={() => setDpadState('right', false)}
              onPointerCancel={() => setDpadState('right', false)}
              aria-label="Direita"
              className={`controller-surface rounded-r-lg border flex items-center justify-center ${
                pressedUI.dpad_right ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
              }`}
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div />
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setDpadState('down', true);
              }}
              onPointerUp={() => setDpadState('down', false)}
              onPointerCancel={() => setDpadState('down', false)}
              aria-label="Baixo"
              className={`controller-surface rounded-b-lg border flex items-center justify-center ${
                pressedUI.dpad_down ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-slate-900 text-slate-200 border-white/15'
              }`}
            >
              <ChevronDown className="w-5 h-5" />
            </button>
            <div />
          </div>
        </div>

        {/* CENTER UTILITY CONSOLE DOCK */}
        <div className="flex flex-col items-center gap-2 z-10">
          <button
            onClick={() => setShowGamePicker(true)}
            className="h-10 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Grid className="w-3.5 h-3.5 text-sky-400" />
            Jogos
          </button>

          {activeGameId ? (
            <button
              onClick={() => launchGameFromPhone(null)}
              className="h-10 px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-medium text-rose-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Sair p/ TV
            </button>
          ) : (
            <button
              onClick={() => sendNavCommand('home')}
              className="h-10 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/15 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Home className="w-3.5 h-3.5 text-sky-400" />
              Início TV
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => toggleFullscreen()}
              aria-label="Tela Cheia"
              className="h-9 w-9 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/15 flex items-center justify-center text-sky-400"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              onClick={() => setShowCustomize(true)}
              aria-label="Personalizar Controle"
              className="h-9 w-9 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/15 flex items-center justify-center text-slate-300"
            >
              <Sliders className="w-4 h-4" />
            </button>
            <button
              onClick={handleDisconnect}
              aria-label="Desconectar"
              className="h-9 w-9 rounded-lg bg-slate-900 hover:bg-rose-950 border border-white/15 flex items-center justify-center text-slate-400 hover:text-rose-300"
            >
              <WifiOff className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* RIGHT SIDE: Right Analog + Face Buttons A/B/X/Y + Extra Action Buttons */}
        <div
          style={{
            transform: `translate(${custom.rightClusterOffset.x}px, ${custom.rightClusterOffset.y}px) scale(${custom.scale})`,
          }}
          className="flex items-center gap-4 sm:gap-6 origin-right"
        >
          {custom.showRightStick && (
            <div className="flex flex-col items-center gap-3">
              <VirtualStick
                label={labels.rightStick}
                accentColor={accent}
                sensitivity={custom.sensitivity}
                size={104}
                onChange={handleRightStick}
              />
              <div className="flex items-center gap-1.5">
                <button
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setButtonState('act1', true);
                  }}
                  onPointerUp={() => setButtonState('act1', false)}
                  onPointerCancel={() => setButtonState('act1', false)}
                  className={`controller-surface h-9 px-2.5 rounded-lg text-[11px] font-semibold border ${
                    pressedUI.act1 ? 'bg-emerald-400 text-slate-950 border-emerald-200' : 'bg-slate-900 text-slate-200 border-white/15'
                  }`}
                >
                  {labels.act1}
                </button>
                <button
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setButtonState('act2', true);
                  }}
                  onPointerUp={() => setButtonState('act2', false)}
                  onPointerCancel={() => setButtonState('act2', false)}
                  className={`controller-surface h-9 px-2.5 rounded-lg text-[11px] font-semibold border ${
                    pressedUI.act2 ? 'bg-amber-400 text-slate-950 border-amber-200' : 'bg-slate-900 text-slate-200 border-white/15'
                  }`}
                >
                  {labels.act2}
                </button>
              </div>
            </div>
          )}

          {/* Diamond A/B/X/Y */}
          <div className="relative w-[144px] h-[144px]">
            {/* Y (Top) */}
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setButtonState('y', true);
              }}
              onPointerUp={() => setButtonState('y', false)}
              onPointerCancel={() => setButtonState('y', false)}
              className={`${faceBtnBase} absolute top-0 left-1/2 -translate-x-1/2 w-13 h-13 ${
                pressedUI.y
                  ? 'bg-amber-400 text-slate-950 border-amber-200'
                  : 'bg-slate-900 text-amber-300 border-amber-400/35'
              }`}
            >
              <span className="text-sm leading-none">Y</span>
              <span className="text-[9px] font-normal opacity-80 truncate max-w-[44px]">{labels.y}</span>
            </button>

            {/* X (Left) */}
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setButtonState('x', true);
              }}
              onPointerUp={() => setButtonState('x', false)}
              onPointerCancel={() => setButtonState('x', false)}
              className={`${faceBtnBase} absolute left-0 top-1/2 -translate-y-1/2 w-13 h-13 ${
                pressedUI.x
                  ? 'bg-sky-400 text-slate-950 border-sky-200'
                  : 'bg-slate-900 text-sky-300 border-sky-400/35'
              }`}
            >
              <span className="text-sm leading-none">X</span>
              <span className="text-[9px] font-normal opacity-80 truncate max-w-[44px]">{labels.x}</span>
            </button>

            {/* B (Right) */}
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setButtonState('b', true, 'back');
              }}
              onPointerUp={() => setButtonState('b', false)}
              onPointerCancel={() => setButtonState('b', false)}
              className={`${faceBtnBase} absolute right-0 top-1/2 -translate-y-1/2 w-13 h-13 ${
                pressedUI.b
                  ? 'bg-rose-500 text-white border-rose-300'
                  : 'bg-slate-900 text-rose-400 border-rose-400/35'
              }`}
            >
              <span className="text-sm leading-none">B</span>
              <span className="text-[9px] font-normal opacity-80 truncate max-w-[44px]">{labels.b}</span>
            </button>

            {/* A (Bottom) */}
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                setButtonState('a', true, 'confirm');
              }}
              onPointerUp={() => setButtonState('a', false)}
              onPointerCancel={() => setButtonState('a', false)}
              className={`${faceBtnBase} absolute bottom-0 left-1/2 -translate-x-1/2 w-13 h-13 ${
                pressedUI.a
                  ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                  : 'bg-slate-900 text-emerald-300 border-emerald-400/35'
              }`}
            >
              <span className="text-sm leading-none">A</span>
              <span className="text-[9px] font-normal opacity-80 truncate max-w-[44px]">{labels.a}</span>
            </button>
          </div>
        </div>
      </div>

      {/* GAME PICKER MODAL FROM PHONE */}
      {showGamePicker && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[88vh] bg-[#0D1322] border border-white/15 rounded-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <div className="font-semibold text-white text-sm">Selecionar e Iniciar Jogo na TV</div>
              <button
                onClick={() => setShowGamePicker(false)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
              {GAMES_CATALOG.map((g) => (
                <button
                  key={g.id}
                  onClick={() => launchGameFromPhone(g.id)}
                  className="text-left p-3.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-white/10 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{g.title}</div>
                    <div className="text-xs text-slate-400 truncate">
                      {g.category} · {g.minPlayers}-{g.maxPlayers} Jog. · {g.isExternal ? 'Externo/Cloud' : g.executionMode.toUpperCase()}
                    </div>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-md bg-sky-500 text-slate-950 text-xs font-bold">
                    Iniciar
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMIZATION MODAL */}
      {showCustomize && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[90vh] bg-[#0D1322] border border-white/15 rounded-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <div className="font-semibold text-white text-sm">
                Personalizar Controle ({activeGame ? activeGame.title : 'Menu da TV'})
              </div>
              <button
                onClick={() => setShowCustomize(false)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1.5">Perfil de Controle</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['console-standard', 'Padrão Console'],
                      ['racing', 'Corrida'],
                      ['adventure-rpg', 'Aventura / RPG'],
                      ['arena-action', 'Ação / Arena'],
                      ['strategy', 'Estratégia'],
                    ] as [ControllerLayoutPreset, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setCustom((c) => ({ ...c, preset: id }))}
                      className={`py-2 px-2.5 rounded-lg border font-medium ${
                        custom.preset === id
                          ? 'bg-sky-500 text-slate-950 border-sky-400'
                          : 'bg-slate-900 text-slate-300 border-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>Tamanho dos Botões</span>
                  <span className="font-mono-tabular">{Math.round(custom.scale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={1.25}
                  step={0.05}
                  value={custom.scale}
                  onChange={(e) => setCustom((c) => ({ ...c, scale: Number(e.target.value) }))}
                  className="w-full accent-sky-400"
                />
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>Sensibilidade dos Analógicos</span>
                  <span className="font-mono-tabular">{custom.sensitivity.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={1.8}
                  step={0.1}
                  value={custom.sensitivity}
                  onChange={(e) => setCustom((c) => ({ ...c, sensitivity: Number(e.target.value) }))}
                  className="w-full accent-sky-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-slate-300 mb-1">
                    <span>Posição Esq. (X)</span>
                    <span className="font-mono-tabular">{custom.leftClusterOffset.x}px</span>
                  </div>
                  <input
                    type="range"
                    min={-24}
                    max={24}
                    step={4}
                    value={custom.leftClusterOffset.x}
                    onChange={(e) =>
                      setCustom((c) => ({
                        ...c,
                        leftClusterOffset: { ...c.leftClusterOffset, x: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-300 mb-1">
                    <span>Posição Dir. (X)</span>
                    <span className="font-mono-tabular">{custom.rightClusterOffset.x}px</span>
                  </div>
                  <input
                    type="range"
                    min={-24}
                    max={24}
                    step={4}
                    value={custom.rightClusterOffset.x}
                    onChange={(e) =>
                      setCustom((c) => ({
                        ...c,
                        rightClusterOffset: { ...c.rightClusterOffset, x: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                <span className="flex items-center gap-2 text-slate-200">
                  <Vibrate className="w-4 h-4 text-sky-400" />
                  Vibração Tátil (Haptics)
                </span>
                <button
                  onClick={() => setCustom((c) => ({ ...c, hapticsEnabled: !c.hapticsEnabled }))}
                  className={`px-3 py-1.5 rounded-lg font-medium ${
                    custom.hapticsEnabled ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {custom.hapticsEnabled ? 'Ativada' : 'Desativada'}
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-slate-200">Exibir Analógico Direito</span>
                <button
                  onClick={() => setCustom((c) => ({ ...c, showRightStick: !c.showRightStick }))}
                  className={`px-3 py-1.5 rounded-lg font-medium ${
                    custom.showRightStick ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {custom.showRightStick ? 'Visível' : 'Oculto'}
                </button>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/10 flex justify-end gap-2">
              <button
                onClick={() => setCustom(DEFAULT_CUSTOMIZATION)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 text-xs font-medium"
              >
                Restaurar Padrão
              </button>
              <button
                onClick={() => {
                  onSaveLayout(layoutKey, custom);
                  setShowCustomize(false);
                }}
                className="px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-bold flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                Salvar Layout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
