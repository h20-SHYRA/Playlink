import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Radio,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Volume2,
  Wifi,
} from 'lucide-react';
import type {
  BridgeRuntimeStatus,
  ConnectedPlayer,
  ControllerInputState,
  GameDefinition,
  PlatformCompatibilityReport,
  WebRTCStreamStats,
} from '../types/playlink';
import { soundEngine } from '../utils/audio';
import { isValidPlaylinkQRUrl, QRCodeSVG } from '../components/common/QRCodeSVG';

interface ExternalBridgeViewportProps {
  game: GameDefinition;
  pairingCode: string;
  wsRef: React.MutableRefObject<WebSocket | null>;
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  compatibility: PlatformCompatibilityReport;
  publicOrigin?: string;
  isPrivateOrigin?: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onSwitchToHostMode?: (pairingCode: string) => void;
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

const BRIDGE_STATUS_LABELS: Record<BridgeRuntimeStatus, string> = {
  'waiting-executor': 'Aguardando dispositivo executor',
  'executor-connected': 'Dispositivo conectado',
  'game-running': 'Jogo em execução',
  'streaming-active': 'Transmissão ativa',
  'controller-connected': 'Controle conectado',
  'compatibility-error': 'Erro de compatibilidade',
};

const EMPTY_STATS: WebRTCStreamStats = {
  fps: null,
  width: null,
  height: null,
  bitrateKbps: null,
  rttMs: null,
  packetLossPct: null,
};

export const ExternalBridgeViewport: React.FC<ExternalBridgeViewportProps> = ({
  game,
  pairingCode,
  wsRef,
  players,
  inputsRef,
  compatibility,
  publicOrigin = '',
  isPrivateOrigin = false,
  isFullscreen,
  onToggleFullscreen,
  onSwitchToHostMode,
  onTriggerHaptic,
  onExitGame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rtcConfigRef = useRef<RTCConfiguration>(DEFAULT_RTC_CONFIG);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const lastBytesRef = useRef<{ bytes: number; ts: number } | null>(null);
  const startTimeRef = useRef(Date.now());
  const keysRef = useRef<Record<string, boolean>>({});

  const [lastAction, setLastAction] = useState<string>('Aguardando comando do smartphone...');
  const [executionView, setExecutionView] = useState<'demo-simulation' | 'webrtc-stream' | 'native-architecture'>(
    'demo-simulation',
  );
  const [hostConnected, setHostConnected] = useState(false);
  const [hostStreamActive, setHostStreamActive] = useState(false);
  const [rtcIceState, setRtcIceState] = useState<string>('idle');
  const [streamStats, setStreamStats] = useState<WebRTCStreamStats>(EMPTY_STATS);
  const [streamMutedFallback, setStreamMutedFallback] = useState(false);
  const [copiedHostLink, setCopiedHostLink] = useState(false);
  const [serverPublicOrigin, setServerPublicOrigin] = useState(publicOrigin);
  const [serverPrivateOrigin, setServerPrivateOrigin] = useState(isPrivateOrigin);
  const [customOrigin, setCustomOrigin] = useState(
    () => publicOrigin || (typeof window !== 'undefined' ? window.location.origin : ''),
  );

  useEffect(() => {
    if (publicOrigin) {
      setServerPublicOrigin(publicOrigin);
      setCustomOrigin((prev) => prev || publicOrigin);
    }
    setServerPrivateOrigin(isPrivateOrigin);
  }, [publicOrigin, isPrivateOrigin]);

  useEffect(() => {
    fetch('/api/rtc-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg && Array.isArray(cfg.iceServers)) {
          rtcConfigRef.current = { iceServers: cfg.iceServers };
        }
      })
      .catch(() => {});

    if (!publicOrigin) {
      fetch('/api/public-config')
        .then((r) => (r.ok ? r.json() : null))
        .then((cfg) => {
          if (cfg?.publicOrigin) {
            setServerPublicOrigin(cfg.publicOrigin);
            setServerPrivateOrigin(Boolean(cfg.isPrivateOrigin));
            setCustomOrigin(cfg.publicOrigin);
          }
        })
        .catch(() => {});
    }
  }, [publicOrigin]);

  const normalizedOrigin = (() => {
    const raw = (customOrigin || serverPublicOrigin || (typeof window !== 'undefined' ? window.location.origin : '')).trim();
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      return '';
    }
    return '';
  })();

  const hostUrl =
    /^\d{6}$/.test(pairingCode) && normalizedOrigin
      ? `${normalizedOrigin}/?mode=host&session=${pairingCode}`
      : '';
  const hostQrValid = Boolean(
    hostUrl &&
      isValidPlaylinkQRUrl(hostUrl.replace('mode=host', 'mode=controller')),
  );

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
    };
    const up = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const attachRemoteStream = (stream: MediaStream) => {
    remoteStreamRef.current = stream;
    const vid = remoteVideoRef.current;
    if (!vid) return;
    vid.srcObject = stream;
    vid.play().catch(() => {
      vid.muted = true;
      setStreamMutedFallback(true);
      vid.play().catch(() => {});
    });
  };

  // Re-attach stream if view toggles back to webrtc-stream
  useEffect(() => {
    if (executionView === 'webrtc-stream' && remoteStreamRef.current && remoteVideoRef.current) {
      attachRemoteStream(remoteStreamRef.current);
    }
  }, [executionView, hostStreamActive]);

  // Poll real inbound WebRTC stats every 1s while streaming
  useEffect(() => {
    if (!hostStreamActive) {
      setStreamStats(EMPTY_STATS);
      lastBytesRef.current = null;
      return;
    }
    const timer = window.setInterval(async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const report = await pc.getStats();
        let fps: number | null = null;
        let width: number | null = null;
        let height: number | null = null;
        let bitrateKbps: number | null = null;
        let rttMs: number | null = null;
        let packetLossPct: number | null = null;

        report.forEach((stat) => {
          if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
            if (typeof stat.framesPerSecond === 'number') {
              fps = Math.round(stat.framesPerSecond);
            }
            if (typeof stat.frameWidth === 'number' && typeof stat.frameHeight === 'number') {
              width = stat.frameWidth;
              height = stat.frameHeight;
            }
            const bytes = typeof stat.bytesReceived === 'number' ? stat.bytesReceived : 0;
            const ts = stat.timestamp || Date.now();
            if (lastBytesRef.current && ts > lastBytesRef.current.ts && bytes >= lastBytesRef.current.bytes) {
              const dtSec = (ts - lastBytesRef.current.ts) / 1000;
              bitrateKbps = Math.round(((bytes - lastBytesRef.current.bytes) * 8) / dtSec / 1000);
            }
            lastBytesRef.current = { bytes, ts };

            const received = typeof stat.packetsReceived === 'number' ? stat.packetsReceived : 0;
            const lost = typeof stat.packetsLost === 'number' ? Math.max(0, stat.packetsLost) : 0;
            if (received + lost > 0) {
              packetLossPct = Number(((lost / (received + lost)) * 100).toFixed(1));
            }
          }
          if (stat.type === 'candidate-pair' && stat.nominated && typeof stat.currentRoundTripTime === 'number') {
            rttMs = Math.round(stat.currentRoundTripTime * 1000);
          }
        });

        setStreamStats({ fps, width, height, bitrateKbps, rttMs, packetLossPct });
      } catch {
        // ignore getStats failure
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hostStreamActive]);

  // Listen to WebRTC Signaling from External Host Streamer over existing TV WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;

    const requestOffer = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'tv:request_offer' }));
      }
    };

    const handleWsMsg = async (evt: MessageEvent) => {
      try {
        const msg = JSON.parse(evt.data as string);
        if (msg.type === 'tv:host_status') {
          setHostConnected(Boolean(msg.connected));
          if (!msg.connected || msg.streaming === false) {
            setHostStreamActive(false);
            setRtcIceState(msg.connected ? 'connected-idle' : 'idle');
            remoteStreamRef.current = null;
            if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
          } else if (msg.connected && !hostStreamActive) {
            requestOffer();
          }
          return;
        }
        if (msg.type === 'rtc:offer' && msg.payload) {
          if (pcRef.current) pcRef.current.close();
          pendingIceRef.current = [];
          const pc = new RTCPeerConnection(rtcConfigRef.current);
          pcRef.current = pc;

          pc.ontrack = (trackEvt) => {
            const incomingStream = trackEvt.streams[0] || new MediaStream([trackEvt.track]);
            attachRemoteStream(incomingStream);
            setHostConnected(true);
            setHostStreamActive(true);
            setExecutionView('webrtc-stream');
          };

          pc.onicecandidate = (iceEvt) => {
            if (iceEvt.candidate && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'rtc:ice', payload: iceEvt.candidate }));
            }
          };

          pc.oniceconnectionstatechange = () => {
            setRtcIceState(pc.iceConnectionState);
            if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
              try {
                pc.restartIce();
              } catch {
                // ignore
              }
            }
          };

          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          for (const candidate of pendingIceRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
          pendingIceRef.current = [];

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'rtc:answer', payload: answer }));
          return;
        }
        if (msg.type === 'rtc:ice' && msg.payload) {
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
          } else {
            pendingIceRef.current.push(msg.payload);
          }
        }
      } catch {
        // ignore signaling error
      }
    };

    ws.addEventListener('message', handleWsMsg);
    requestOffer();
    return () => {
      ws.removeEventListener('message', handleWsMsg);
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsRef]);

  // Rich Game-Specific Demonstrative Simulation Viewport
  useEffect(() => {
    if (executionView !== 'demo-simulation') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 960;
    const H = 540;
    canvas.width = W;
    canvas.height = H;

    // Shared state
    let px = W / 2;
    let py = H * 0.58;
    let camYaw = 0;
    let camPitch = 0;
    let stamina = 100;
    let skillCd = 0;
    let burstCharge = 65;
    let comboStep = 0;
    const fxRings: { x: number; y: number; r: number; maxR: number; color: string; alpha: number }[] = [];

    // Genshin-like targets
    const nodes = [
      { x: 220, y: 210, hp: 100, color: '#38BDF8', label: 'Sentinela Anemo' },
      { x: 740, y: 220, hp: 100, color: '#A78BFA', label: 'Cristal Electro' },
      { x: 480, y: 150, hp: 100, color: '#34D399', label: 'Núcleo Dendro' },
    ];

    // Honkai turn-based state
    let skillPoints = 3;
    let enemyToughness = 100;
    let enemyHp = 100;
    let speed2x = false;

    // Minecraft voxel grid (16x9)
    const cols = 16;
    const rows = 9;
    const tile = 52;
    const gridOx = (W - cols * tile) / 2;
    const gridOy = 40;
    const world: number[][] = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (__, c) => {
        if (r === 0 || r === rows - 1 || c === 0 || c === cols - 1) return 1; // stone border
        if ((r === 3 && c >= 4 && c <= 6) || (r === 5 && c >= 10 && c <= 12)) return 2; // wood
        if (r === 2 && c === 11) return 3; // emerald ore
        return 0;
      }),
    );
    let selectedSlot = 0;
    const blockNames = ['Pedra', 'Madeira', 'Esmeralda', 'Ouro'];
    const blockColors = ['#64748B', '#92400E', '#10B981', '#F59E0B'];
    let mineCd = 0;

    let frameId = 0;
    let last = performance.now();
    let prev = { a: false, b: false, x: false, y: false, l1: false, r1: false, l2: false, r2: false, act1: false };

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const p1 = inputsRef.current[1];
      const k = keysRef.current;

      let mx = p1 ? p1.leftStick.x : 0;
      let my = p1 ? p1.leftStick.y : 0;
      if (p1 && Math.abs(mx) < 0.1 && Math.abs(my) < 0.1) {
        if (p1.dpad.left) mx = -1;
        if (p1.dpad.right) mx = 1;
        if (p1.dpad.up) my = -1;
        if (p1.dpad.down) my = 1;
      }
      if (k['KeyA'] || k['ArrowLeft']) mx = -1;
      if (k['KeyD'] || k['ArrowRight']) mx = 1;
      if (k['KeyW'] || k['ArrowUp']) my = -1;
      if (k['KeyS'] || k['ArrowDown']) my = 1;

      const rx = p1 ? p1.rightStick.x : 0;
      const ry = p1 ? p1.rightStick.y : 0;

      const btnA = Boolean(p1?.buttons.a || k['Space']);
      const btnB = Boolean(p1?.buttons.b || k['ShiftLeft']);
      const btnX = Boolean(p1?.buttons.x || k['KeyE']);
      const btnY = Boolean(p1?.buttons.y || k['KeyQ']);
      const btnL1 = Boolean(p1?.buttons.l1 || k['BracketLeft']);
      const btnR1 = Boolean(p1?.buttons.r1 || k['BracketRight']);
      const btnL2 = Boolean(p1?.buttons.l2 || k['KeyF']);
      const btnR2 = Boolean(p1?.buttons.r2 || k['KeyR']);
      const btnAct1 = Boolean(p1?.buttons.act1);

      const justA = btnA && !prev.a;
      const justB = btnB && !prev.b;
      const justX = btnX && !prev.x;
      const justY = btnY && !prev.y;
      const justL1 = btnL1 && !prev.l1;
      const justR1 = btnR1 && !prev.r1;
      const justR2 = btnR2 && !prev.r2;
      const justAct1 = btnAct1 && !prev.act1;

      prev = { a: btnA, b: btnB, x: btnX, y: btnY, l1: btnL1, r1: btnR1, l2: btnL2, r2: btnR2, act1: btnAct1 };

      camYaw += rx * 130 * dt;
      camPitch = Math.max(-35, Math.min(35, camPitch + ry * 70 * dt));
      skillCd = Math.max(0, skillCd - dt);
      mineCd = Math.max(0, mineCd - dt);

      if (game.id === 'ext-minecraft') {
        px = Math.max(gridOx + 24, Math.min(gridOx + cols * tile - 24, px + mx * 220 * dt));
        py = Math.max(gridOy + 24, Math.min(gridOy + rows * tile - 24, py + my * 220 * dt));
        if (justL1) {
          selectedSlot = (selectedSlot + 3) % 4;
          setLastAction(`Slot: ${blockNames[selectedSlot]} (L1)`);
          soundEngine.playNav();
        }
        if (justR1) {
          selectedSlot = (selectedSlot + 1) % 4;
          setLastAction(`Slot: ${blockNames[selectedSlot]} (R1)`);
          soundEngine.playNav();
        }
        const aimX = Math.max(0, Math.min(cols - 1, Math.floor((px + rx * 62 - gridOx) / tile)));
        const aimY = Math.max(0, Math.min(rows - 1, Math.floor((py + ry * 62 - gridOy) / tile)));

        if ((btnR2 || justA) && mineCd <= 0 && world[aimY][aimX] !== 0) {
          world[aimY][aimX] = 0;
          mineCd = 0.2;
          setLastAction(`${game.buttonLabels.r2} bloco (${aimX}, ${aimY})`);
          soundEngine.playImpact();
          onTriggerHaptic(1, [20]);
        }
        if (btnL2 && mineCd <= 0 && world[aimY][aimX] === 0) {
          world[aimY][aimX] = selectedSlot + 1;
          mineCd = 0.2;
          setLastAction(`${game.buttonLabels.l2}: ${blockNames[selectedSlot]}`);
          soundEngine.playConfirm();
          onTriggerHaptic(1, [14]);
        }

        // Render Minecraft Bridge Grid
        ctx.fillStyle = '#081116';
        ctx.fillRect(0, 0, W, H);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = gridOx + c * tile;
            const y = gridOy + r * tile;
            const val = world[r][c];
            ctx.fillStyle = val === 0 ? '#0E1B24' : blockColors[val - 1];
            ctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
            if (r === aimY && c === aimX) {
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 3;
              ctx.strokeRect(x + 2, y + 2, tile - 4, tile - 4);
            }
          }
        }
        // Builder character
        ctx.fillStyle = '#34D399';
        ctx.fillRect(px - 14, py - 14, 28, 28);
        ctx.strokeStyle = '#ECFDF5';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(px - 14, py - 14, 28, 28);

        // Hotbar
        for (let i = 0; i < 4; i++) {
          const hx = W / 2 - 110 + i * 56;
          const hy = H - 56;
          ctx.fillStyle = i === selectedSlot ? '#1E293B' : '#090D16';
          ctx.fillRect(hx, hy, 48, 40);
          ctx.strokeStyle = i === selectedSlot ? '#38BDF8' : 'rgba(255,255,255,0.18)';
          ctx.lineWidth = 2;
          ctx.strokeRect(hx, hy, 48, 40);
          ctx.fillStyle = blockColors[i];
          ctx.fillRect(hx + 14, hy + 10, 20, 20);
        }
      } else if (game.id === 'ext-honkai-star-rail') {
        if (justR2) {
          speed2x = !speed2x;
          setLastAction(`Velocidade ${speed2x ? '2x' : '1x'} (R2)`);
        }
        if (justA) {
          skillPoints = Math.min(5, skillPoints + 1);
          enemyToughness = Math.max(0, enemyToughness - 20);
          enemyHp = Math.max(0, enemyHp - 12);
          burstCharge = Math.min(100, burstCharge + 20);
          fxRings.push({ x: W * 0.68, y: H * 0.42, r: 16, maxR: 90, color: '#38BDF8', alpha: 1 });
          setLastAction('Ataque Básico (+1 SP)');
          soundEngine.playConfirm();
          onTriggerHaptic(1, [16]);
        }
        if (justX && skillPoints > 0) {
          skillPoints -= 1;
          enemyToughness = Math.max(0, enemyToughness - 35);
          enemyHp = Math.max(0, enemyHp - 26);
          burstCharge = Math.min(100, burstCharge + 30);
          fxRings.push({ x: W * 0.68, y: H * 0.42, r: 22, maxR: 135, color: '#A78BFA', alpha: 1 });
          setLastAction('Perícia Executada (-1 SP)');
          soundEngine.playScore();
          onTriggerHaptic(1, [26]);
        }
        if (justY && burstCharge >= 100) {
          burstCharge = 0;
          enemyToughness = 0;
          enemyHp = Math.max(0, enemyHp - 45);
          fxRings.push({ x: W * 0.68, y: H * 0.42, r: 30, maxR: 190, color: '#F59E0B', alpha: 1 });
          setLastAction('Perícia Suprema Ativada!');
          soundEngine.playLaunch();
          onTriggerHaptic(1, [50, 30, 60]);
        }
        if (enemyHp <= 0) {
          enemyHp = 100;
          enemyToughness = 100;
        }

        // Render Star Rail Tactical Combat
        ctx.fillStyle = '#070A16';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.14)';
        for (let r = 1; r <= 6; r++) {
          ctx.beginPath();
          ctx.arc(W * 0.5, H * 0.55, r * 65, 0, Math.PI * 2);
          ctx.stroke();
        }
        // Party Squad
        ['Trailblazer', 'March 7th', 'Dan Heng'].forEach((name, idx) => {
          const sx = 170 + idx * 72;
          const sy = 310 + idx * 42;
          ctx.beginPath();
          ctx.arc(sx, sy, 22, 0, Math.PI * 2);
          ctx.fillStyle = idx === 0 ? '#38BDF8' : idx === 1 ? '#F472B6' : '#34D399';
          ctx.fill();
          ctx.fillStyle = '#E2E8F0';
          ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(name, sx, sy + 36);
        });
        // Boss Target
        ctx.beginPath();
        ctx.arc(W * 0.68, H * 0.42, 46, 0, Math.PI * 2);
        ctx.fillStyle = '#1E1B4B';
        ctx.fill();
        ctx.strokeStyle = '#A78BFA';
        ctx.lineWidth = 4;
        ctx.stroke();
        // Boss Bars
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(W * 0.68 - 70, H * 0.42 - 74, 140, 8);
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(W * 0.68 - 70, H * 0.42 - 74, (enemyToughness / 100) * 140, 8);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(W * 0.68 - 70, H * 0.42 - 62, 140, 10);
        ctx.fillStyle = '#F43F5E';
        ctx.fillRect(W * 0.68 - 70, H * 0.42 - 62, (enemyHp / 100) * 140, 10);

        // SP Diamonds & Burst Gauge
        ctx.fillStyle = '#CBD5E1';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`SP: ${skillPoints}/5   ULT: ${burstCharge}%   ${speed2x ? '2x' : '1x'}`, 32, 42);
      } else {
        // GENSHIN IMPACT / ASPHALT BRIDGE PLAYABLE STAGE
        const sprinting = btnB || Boolean(p1?.buttons.move) || btnR2;
        const speed = sprinting && stamina > 5 ? 360 : 220;
        if (sprinting && (Math.abs(mx) > 0.1 || Math.abs(my) > 0.1)) {
          stamina = Math.max(0, stamina - dt * 35);
        } else {
          stamina = Math.min(100, stamina + dt * 24);
        }
        px = Math.max(70, Math.min(W - 70, px + mx * speed * dt));
        py = Math.max(70, Math.min(H - 70, py + my * speed * dt));

        if (justA) {
          comboStep = (comboStep % 4) + 1;
          burstCharge = Math.min(100, burstCharge + 14);
          fxRings.push({ x: px, y: py, r: 24, maxR: 72, color: '#38BDF8', alpha: 1 });
          setLastAction(`${game.buttonLabels.a} · Combo ${comboStep}/4`);
          soundEngine.playNav();
          onTriggerHaptic(1, [14]);
          nodes.forEach((n) => {
            if (Math.hypot(n.x - px, n.y - py) < 110) n.hp = Math.max(0, n.hp - 25);
          });
        }
        if (justX && skillCd <= 0) {
          skillCd = 2.5;
          burstCharge = Math.min(100, burstCharge + 28);
          fxRings.push({ x: px, y: py, r: 28, maxR: 150, color: '#10B981', alpha: 1 });
          setLastAction(`${game.buttonLabels.x} (X)`);
          soundEngine.playScore();
          onTriggerHaptic(1, [26]);
          nodes.forEach((n) => {
            if (Math.hypot(n.x - px, n.y - py) < 165) n.hp = Math.max(0, n.hp - 45);
          });
        }
        if (justY && burstCharge >= 100) {
          burstCharge = 0;
          fxRings.push({ x: px, y: py, r: 30, maxR: 260, color: '#F59E0B', alpha: 1 });
          setLastAction(`${game.buttonLabels.y} (Y)`);
          soundEngine.playLaunch();
          onTriggerHaptic(1, [60, 30, 60]);
          nodes.forEach((n) => {
            n.hp = Math.max(0, n.hp - 70);
          });
        }
        if (justAct1) {
          setLastAction(`${game.buttonLabels.act1} (ACT 1)`);
          fxRings.push({ x: px, y: py, r: 18, maxR: 55, color: '#E2E8F0', alpha: 1 });
        }

        nodes.forEach((n) => {
          if (n.hp <= 0) n.hp = 100;
        });

        ctx.fillStyle = '#070C17';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.13)';
        const horizonY = 195 + camPitch * 2;
        for (let i = -8; i <= 8; i++) {
          const xOffset = i * 90 - (camYaw % 90);
          ctx.beginPath();
          ctx.moveTo(480 + xOffset * 0.35, horizonY);
          ctx.lineTo(480 + xOffset * 2.2, H);
          ctx.stroke();
        }
        for (let r = 1; r <= 7; r++) {
          const ry = horizonY + Math.pow(r / 7, 1.6) * (H - horizonY);
          ctx.beginPath();
          ctx.moveTo(0, ry);
          ctx.lineTo(W, ry);
          ctx.stroke();
        }

        // Elemental Nodes
        for (const n of nodes) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, 20, 0, Math.PI * 2);
          ctx.fillStyle = n.color + '33';
          ctx.fill();
          ctx.strokeStyle = n.color;
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(n.x - 24, n.y - 34, 48, 5);
          ctx.fillStyle = n.color;
          ctx.fillRect(n.x - 24, n.y - 34, (n.hp / 100) * 48, 5);
        }

        // Character
        ctx.beginPath();
        ctx.arc(px, py, 18, 0, Math.PI * 2);
        ctx.fillStyle = game.accentColor;
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 3;
        ctx.stroke();

        // Stamina & Skill HUD
        ctx.fillStyle = '#CBD5E1';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `Vigor: ${Math.round(stamina)}%   Skill CD: ${skillCd.toFixed(1)}s   Supremo: ${burstCharge}%`,
          28,
          36,
        );
      }

      // Render expanding skill rings
      for (let i = fxRings.length - 1; i >= 0; i--) {
        const ring = fxRings[i];
        ring.r += (ring.maxR - ring.r) * 8 * dt;
        ring.alpha -= dt * 2.1;
        if (ring.alpha <= 0) {
          fxRings.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, ring.alpha);
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        ctx.strokeStyle = ring.color;
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.restore();
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [executionView, game.accentColor, game.buttonLabels, game.id, inputsRef, onTriggerHaptic]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const p1Name = players[0]?.name || 'Jogador 1';
    onExitGame([{ name: p1Name, slot: 1, score: 1000 }], durationSec);
  };

  const activePlayers = players.filter((p) => p.connected);
  const bridgeStatus: BridgeRuntimeStatus = !compatibility.webrtc
    ? 'compatibility-error'
    : hostStreamActive
      ? 'streaming-active'
      : hostConnected
        ? 'executor-connected'
        : activePlayers.length > 0 && executionView === 'demo-simulation'
          ? 'controller-connected'
          : executionView === 'demo-simulation'
            ? 'game-running'
            : 'waiting-executor';

  const statusSteps: { id: BridgeRuntimeStatus; active: boolean }[] = [
    { id: 'waiting-executor', active: !hostConnected && !hostStreamActive },
    { id: 'executor-connected', active: hostConnected },
    { id: 'game-running', active: hostStreamActive || executionView === 'demo-simulation' },
    { id: 'streaming-active', active: hostStreamActive },
    { id: 'controller-connected', active: activePlayers.length > 0 },
    { id: 'compatibility-error', active: !compatibility.webrtc || rtcIceState === 'failed' },
  ];

  return (
    <div className="w-full h-full bg-[#060911] flex flex-col justify-between p-5 lg:p-7 overflow-y-auto">
      <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 mb-4">
        <div>
          <div className="text-xs text-sky-400 font-medium mb-1">
            PLAYLINK Bridge · {game.originalPlatform} · {BRIDGE_STATUS_LABELS[bridgeStatus]}
          </div>
          <h1 className="text-2xl lg:text-3xl font-bold text-white">{game.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-900 border border-white/10 rounded-lg">
            <button
              onClick={() => setExecutionView('demo-simulation')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                executionView === 'demo-simulation'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Simulação Demonstrativa
            </button>
            <button
              onClick={() => {
                setExecutionView('webrtc-stream');
                if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && !hostStreamActive) {
                  wsRef.current.send(JSON.stringify({ type: 'tv:request_offer' }));
                }
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                executionView === 'webrtc-stream'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Stream WebRTC Ao Vivo
            </button>
            <button
              onClick={() => setExecutionView('native-architecture')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                executionView === 'native-architecture'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Integração Nativa
            </button>
          </div>
          <button
            onClick={onToggleFullscreen}
            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            {isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
          </button>
          <button
            onClick={finishAndExit}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition-colors"
          >
            Encerrar Sessão
          </button>
        </div>
      </div>

      {/* Explicit 6-state Bridge status bar */}
      <div className="max-w-6xl w-full mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-4">
        {statusSteps.map((step) => {
          const isErr = step.id === 'compatibility-error';
          return (
            <div
              key={step.id}
              className={`rounded-xl border px-3 py-2 text-[11px] flex items-center gap-2 ${
                step.active
                  ? isErr
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    : 'bg-sky-500/10 border-sky-400/35 text-sky-200'
                  : 'bg-[#0B101D] border-white/5 text-slate-500'
              }`}
            >
              {isErr ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{BRIDGE_STATUS_LABELS[step.id]}</span>
            </div>
          );
        })}
      </div>

      <div className="max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main TV Video Receiver / Demonstrative Simulation / Native Integration Stage */}
        <div className="lg:col-span-8 bg-[#0B101D] border border-white/10 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <MonitorPlay className="w-4 h-4 text-sky-400" />
              <span>
                {executionView === 'webrtc-stream'
                  ? hostStreamActive
                    ? 'Recebendo Vídeo ao Vivo via WebRTC (getStats ativo)'
                    : hostConnected
                      ? 'Dispositivo executor conectado · Aguardando captura de vídeo'
                      : 'Aguardando dispositivo executor (PC ou Smartphone)'
                  : executionView === 'native-architecture'
                    ? `Arquitetura Nativa Legítima (${game.originalPlatform})`
                    : `Modo Demonstrativo Local · Sem jogo comercial conectado (${game.controllerPreset})`}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono-tabular text-slate-400">
              {streamMutedFallback && hostStreamActive && (
                <button
                  onClick={() => {
                    if (remoteVideoRef.current) {
                      remoteVideoRef.current.muted = false;
                      remoteVideoRef.current.play().catch(() => {});
                    }
                    setStreamMutedFallback(false);
                  }}
                  className="px-2.5 py-1 rounded-md bg-amber-400 text-slate-950 font-sans font-bold text-[11px] flex items-center gap-1"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Ativar Áudio
                </button>
              )}
              {executionView === 'webrtc-stream' && hostConnected && (
                <button
                  onClick={() => {
                    if (wsRef.current?.readyState === WebSocket.OPEN) {
                      wsRef.current.send(JSON.stringify({ type: 'tv:request_offer' }));
                    }
                  }}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-sans text-[11px] flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reconectar Stream
                </button>
              )}
              <span>
                {compatibility.webrtc ? 'WebRTC' : 'Fallback'} · Sessão {pairingCode || '------'}
              </span>
            </div>
          </div>

          {executionView === 'demo-simulation' && (
            <div className="px-5 py-2 bg-amber-500/10 border-b border-amber-400/20 text-[11px] text-amber-200 flex items-center justify-between gap-2">
              <span>
                Simulação Demonstrativa: este canvas valida apenas comandos e layout do controle na TV. Para jogar o título real, use <strong>Stream WebRTC Ao Vivo</strong> ou um Companion Nativo.
              </span>
            </div>
          )}

          {executionView === 'webrtc-stream' && (
            <div className="px-5 py-2 bg-[#070B14] border-b border-white/10 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono-tabular">
              <div>
                <span className="text-slate-500">Resolução: </span>
                <span className="text-slate-200">
                  {streamStats.width && streamStats.height ? `${streamStats.width}x${streamStats.height}` : '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">FPS: </span>
                <span className="text-slate-200">{streamStats.fps !== null ? `${streamStats.fps}` : '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Bitrate: </span>
                <span className="text-slate-200">
                  {streamStats.bitrateKbps !== null ? `${streamStats.bitrateKbps} kbps` : '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">RTT WebRTC: </span>
                <span className="text-slate-200">{streamStats.rttMs !== null ? `${streamStats.rttMs} ms` : '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Perda: </span>
                <span className="text-slate-200">
                  {streamStats.packetLossPct !== null ? `${streamStats.packetLossPct}%` : '—'}
                </span>
              </div>
            </div>
          )}

          <div className="relative bg-[#070B14] min-h-[340px] sm:aspect-video">
            <canvas
              ref={canvasRef}
              className={`w-full h-full ${executionView === 'demo-simulation' ? 'block' : 'hidden'}`}
            />

            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`w-full h-full object-contain bg-black ${
                executionView === 'webrtc-stream' && hostStreamActive ? 'block' : 'hidden'
              }`}
            />

            {executionView === 'native-architecture' && (
              <div className="p-6 space-y-4 text-xs text-slate-300 leading-relaxed">
                <div className="rounded-xl bg-slate-950 border border-white/10 p-4 space-y-2">
                  <div className="font-semibold text-white flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-sky-400" />
                    1. Executor PC Windows/Linux (Jogos AAA, Emuladores, Steam)
                  </div>
                  <p className="text-slate-400">
                    Para jogos como Genshin Impact ou títulos de PC receberem controle real fora do navegador: execute um agente nativo no PC que capture a janela (DXGI/Desktop Duplication ou OBS/WebRTC), encaminhe os eventos <code className="text-sky-300">tv:player_input</code> recebidos via WebSocket para um driver HID virtual (<strong>ViGEmBus / XInput</strong> no Windows ou <strong>uinput</strong> no Linux) e envie o vídeo à TV pelo servidor STUN/TURN configurado.
                  </p>
                </div>

                <div className="rounded-xl bg-slate-950 border border-white/10 p-4 space-y-2">
                  <div className="font-semibold text-white flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-emerald-400" />
                    2. Executor Android / iOS Companion
                  </div>
                  <p className="text-slate-400">
                    Navegadores móveis não possuem permissão para injetar toques em outros apps nem capturar a tela de jogos nativos em segundo plano (<code className="text-amber-300">getDisplayMedia</code> é bloqueado no mobile). A captura real no Android requer um app nativo usando <strong>MediaProjection API</strong> para transmitir o jogo via WebRTC enquanto o navegador exibe o controle conectado ao mesmo código de sessão.
                  </p>
                </div>

                <div className="rounded-xl bg-slate-950 border border-white/10 p-4 space-y-2">
                  <div className="font-semibold text-white flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-indigo-400" />
                    3. Infraestrutura de Rede (STUN / TURN & Domínio Público)
                  </div>
                  <p className="text-slate-400">
                    Em redes locais distintas ou 4G/5G atrás de CGNAT, configure as variáveis <code className="text-sky-300">STUN_URL</code>, <code className="text-sky-300">TURN_URL</code>, <code className="text-sky-300">TURN_USERNAME</code> e <code className="text-sky-300">TURN_CREDENTIAL</code> no servidor para que <code className="text-sky-300">/api/rtc-config</code> forneça retransmissão ICE confiável.
                  </p>
                </div>
              </div>
            )}

            {executionView === 'webrtc-stream' && !hostStreamActive && (
              <div className="p-5 sm:p-6 flex flex-col items-center justify-center text-center space-y-4">
                {!compatibility.webrtc && (
                  <div className="w-full max-w-xl rounded-xl bg-rose-500/10 border border-rose-400/30 p-3.5 text-left text-xs text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      Este navegador de Smart TV ({compatibility.platformName}) não expõe suporte completo a WebRTC (<code className="text-rose-300">RTCPeerConnection</code>). Use a <strong>Simulação Demonstrativa</strong> ou atualize o WebView da TV.
                    </div>
                  </div>
                )}

                {serverPrivateOrigin && (
                  <div className="w-full max-w-xl rounded-xl bg-amber-500/10 border border-amber-400/30 p-3.5 text-left text-xs text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      Origem atual privada/local (<code className="text-amber-300">{normalizedOrigin || 'indefinida'}</code>). Para conectar um dispositivo executor externo fora desta máquina, defina abaixo o domínio público HTTPS configurado para o PLAYLINK.
                    </div>
                  </div>
                )}

                {hostQrValid && hostUrl ? (
                  <QRCodeSVG value={hostUrl} size={144} className="mx-auto" />
                ) : (
                  <div className="w-[144px] h-[144px] rounded-xl bg-slate-900 border border-white/10 flex items-center justify-center p-3 text-[11px] text-slate-400">
                    Aguardando sessão válida e URL pública para gerar QR do Host.
                  </div>
                )}

                <div className="space-y-1 max-w-lg">
                  <div className="text-sm font-semibold text-white">
                    Transmita para a TV e use o próprio dispositivo como Controle
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    No modo Host + Controle, o dispositivo executor transmite vídeo real via WebRTC (janela do jogo no PC via <code className="text-slate-300">getDisplayMedia</code>, câmera ou vídeo local no celular) e encaminha comandos ao servidor.
                  </p>
                </div>

                {hostUrl && (
                  <div className="w-full max-w-lg rounded-lg bg-slate-950 border border-white/10 px-3 py-1.5 text-[11px] font-mono-tabular text-slate-400 break-all">
                    {hostUrl}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => {
                      if (!hostUrl) return;
                      navigator.clipboard?.writeText(hostUrl).catch(() => {});
                      setCopiedHostLink(true);
                      setTimeout(() => setCopiedHostLink(false), 1800);
                    }}
                    disabled={!hostUrl}
                    className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedHostLink ? 'Link Host Copiado' : 'Copiar Link Host'}
                  </button>
                  {hostUrl && (
                    <a
                      href={hostUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Abrir Host em Nova Aba
                    </a>
                  )}
                  {onSwitchToHostMode && /^\d{6}$/.test(pairingCode) && (
                    <button
                      onClick={() => onSwitchToHostMode(pairingCode)}
                      className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/15 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                      Abrir Host Nesta Tela
                    </button>
                  )}
                </div>

                <div className="w-full max-w-lg text-left space-y-1 pt-1">
                  <label className="block text-[11px] text-slate-500">
                    Domínio Público do Link Host:
                  </label>
                  <input
                    type="url"
                    value={customOrigin}
                    onChange={(e) => setCustomOrigin(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-white/10 text-[11px] font-mono-tabular text-slate-300"
                  />
                </div>
              </div>
            )}

            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between bg-black/75 border border-white/10 rounded-xl px-4 py-2 text-xs">
              <span className="text-slate-300 truncate">
                Comando: <strong className="text-sky-400">{lastAction}</strong>
              </span>
              <span className="font-mono-tabular text-slate-400 shrink-0 ml-3">
                {activePlayers[0]
                  ? `P1 Latência: ${activePlayers[0].latencyMs} ms`
                  : 'Nenhum controle ativo'}
              </span>
            </div>
          </div>
        </div>

        {/* Compatibility & Adaptive Control Profile */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white mb-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Arquitetura de Compatibilidade</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed mb-3">
              Smart TVs ({compatibility.platformName}) não executam binários de {game.originalPlatform} diretamente no navegador. O PLAYLINK recebe o fluxo de vídeo WebRTC na TV enquanto o smartphone envia comandos em tempo real.
            </p>
            {game.externalArchitecture && (
              <div className="space-y-2 text-xs border-t border-white/10 pt-3">
                <div>
                  <div className="text-slate-500">Execução</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.executionPipeline}</div>
                </div>
                <div>
                  <div className="text-slate-500">Vídeo → Smart TV</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.videoTransport}</div>
                </div>
                <div>
                  <div className="text-slate-500">Comandos ← Smartphone</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.inputTransport}</div>
                </div>
              </div>
            )}
          </div>

          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone className="w-4 h-4 text-sky-400" />
                <span>Perfil Adaptativo</span>
              </div>
              <span className="text-xs text-slate-400">{game.controllerPreset}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-emerald-400 font-bold">A</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.a}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-rose-400 font-bold">B</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.b}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-sky-400 font-bold">X</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.x}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-amber-400 font-bold">Y</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.y}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">L2</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.l2}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">R2</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.r2}</span>
              </div>
            </div>
          </div>

          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-4 flex items-center justify-between text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-400" />
              <span>Celular controla · TV exibe</span>
            </div>
            <Wifi className="w-4 h-4 text-sky-400" />
          </div>
        </div>
      </div>
    </div>
  );
};
