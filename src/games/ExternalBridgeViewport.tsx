import React, { useEffect, useRef, useState } from 'react';
import { MonitorPlay, Radio, ShieldCheck, Smartphone, Wifi } from 'lucide-react';
import type { ConnectedPlayer, ControllerInputState, GameDefinition, PlatformCompatibilityReport } from '../types/playlink';
import { soundEngine } from '../utils/audio';

interface ExternalBridgeViewportProps {
  game: GameDefinition;
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  compatibility: PlatformCompatibilityReport;
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

export const ExternalBridgeViewport: React.FC<ExternalBridgeViewportProps> = ({
  game,
  players,
  inputsRef,
  compatibility,
  onTriggerHaptic,
  onExitGame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const startTimeRef = useRef(Date.now());
  const [lastAction, setLastAction] = useState<string>('Aguardando comando do controle...');
  const [streamBitrate, setStreamBitrate] = useState(28.4);
  const [bridgeMode, setBridgeMode] = useState<'cloud-webrtc' | 'host-mirror'>('cloud-webrtc');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = 960;
    canvas.height = 540;

    let camYaw = 0;
    let camPitch = 0;
    let posX = 480;
    let posY = 270;
    let pulseRing = 0;
    let pulseColor = game.accentColor;
    let frameId = 0;
    let last = performance.now();
    let prevBtns = { a: false, b: false, x: false, y: false, act1: false, act2: false };

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const p1 = inputsRef.current[1];
      if (p1) {
        posX = Math.max(80, Math.min(880, posX + p1.leftStick.x * 260 * dt));
        posY = Math.max(80, Math.min(460, posY + p1.leftStick.y * 260 * dt));
        camYaw += p1.rightStick.x * 120 * dt;
        camPitch = Math.max(-40, Math.min(40, camPitch + p1.rightStick.y * 60 * dt));

        if (p1.buttons.a && !prevBtns.a) {
          setLastAction(`${game.buttonLabels.a} (A)`);
          pulseRing = 1;
          pulseColor = '#38BDF8';
          soundEngine.playConfirm();
          onTriggerHaptic(1, [18]);
        }
        if (p1.buttons.b && !prevBtns.b) {
          setLastAction(`${game.buttonLabels.b} (B)`);
          pulseRing = 1;
          pulseColor = '#F43F5E';
          soundEngine.playBack();
        }
        if (p1.buttons.x && !prevBtns.x) {
          setLastAction(`${game.buttonLabels.x} (X)`);
          pulseRing = 1;
          pulseColor = '#10B981';
          soundEngine.playScore();
          onTriggerHaptic(1, [24]);
        }
        if (p1.buttons.y && !prevBtns.y) {
          setLastAction(`${game.buttonLabels.y} (Y)`);
          pulseRing = 1;
          pulseColor = '#F59E0B';
          soundEngine.playLaunch();
          onTriggerHaptic(1, [35, 20, 35]);
        }
        if (p1.buttons.act1 && !prevBtns.act1) {
          setLastAction(`${game.buttonLabels.act1} (ACT 1)`);
          pulseRing = 1;
        }
        if (p1.buttons.act2 && !prevBtns.act2) {
          setLastAction(`${game.buttonLabels.act2} (ACT 2)`);
          pulseRing = 1;
        }
        prevBtns = {
          a: p1.buttons.a,
          b: p1.buttons.b,
          x: p1.buttons.x,
          y: p1.buttons.y,
          act1: p1.buttons.act1,
          act2: p1.buttons.act2,
        };
      }

      pulseRing = Math.max(0, pulseRing - dt * 2.2);

      // Render live WebRTC Bridge Stage Preview
      ctx.fillStyle = '#070B14';
      ctx.fillRect(0, 0, 960, 540);

      // Horizon perspective grid driven by Right Stick Camera
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      const horizonY = 240 + camPitch * 2;
      for (let i = -8; i <= 8; i++) {
        const xOffset = (i * 90 - (camYaw % 90));
        ctx.beginPath();
        ctx.moveTo(480 + xOffset * 0.35, horizonY);
        ctx.lineTo(480 + xOffset * 2.2, 540);
        ctx.stroke();
      }
      for (let r = 1; r <= 7; r++) {
        const ry = horizonY + Math.pow(r / 7, 1.6) * (540 - horizonY);
        ctx.beginPath();
        ctx.moveTo(0, ry);
        ctx.lineTo(960, ry);
        ctx.stroke();
      }

      // Active controlled entity driven by Left Stick
      if (pulseRing > 0) {
        ctx.beginPath();
        ctx.arc(posX, posY, 24 + (1 - pulseRing) * 75, 0, Math.PI * 2);
        ctx.strokeStyle = pulseColor;
        ctx.lineWidth = 3 * pulseRing;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(posX, posY, 20, 0, Math.PI * 2);
      ctx.fillStyle = game.accentColor;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Crosshair for Right Stick Camera
      const cx = 480 + (p1 ? p1.rightStick.x * 65 : 0);
      const cy = 270 + (p1 ? p1.rightStick.y * 45 : 0);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.stroke();

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [game.accentColor, game.buttonLabels, inputsRef, onTriggerHaptic]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const p1Name = players[0]?.name || 'Jogador 1';
    onExitGame([{ name: p1Name, slot: 1, score: 1000 }], durationSec);
  };

  return (
    <div className="w-full h-full bg-[#060911] flex flex-col justify-between p-6 lg:p-8 overflow-y-auto">
      <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <div className="text-xs text-sky-400 font-medium mb-1">
            Arquitetura de Execução Externa · {game.originalPlatform}
          </div>
          <h1 className="text-2xl lg:text-3xl font-bold text-white">{game.title}</h1>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-900 border border-white/10 rounded-lg">
            <button
              onClick={() => {
                setBridgeMode('cloud-webrtc');
                setStreamBitrate(28.4);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                bridgeMode === 'cloud-webrtc' ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Cloud GPU (WebRTC)
            </button>
            <button
              onClick={() => {
                setBridgeMode('host-mirror');
                setStreamBitrate(42.0);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                bridgeMode === 'host-mirror' ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Host Local / Smartphone Bridge
            </button>
          </div>
          <button
            onClick={finishAndExit}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium text-white transition-colors"
          >
            Encerrar Sessão
          </button>
        </div>
      </div>

      <div className="max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main TV Video Receiver Viewport */}
        <div className="lg:col-span-8 bg-[#0B101D] border border-white/10 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <MonitorPlay className="w-4 h-4 text-sky-400" />
              <span>
                Receptor de Vídeo na TV ({bridgeMode === 'cloud-webrtc' ? 'Nó Cloud GPU' : 'Dispositivo Host Pareado'})
              </span>
            </div>
            <div className="font-mono-tabular text-slate-400">
              {compatibility.webrtc ? 'WebRTC Ready' : 'HLS Fallback'} · {streamBitrate} Mbps
            </div>
          </div>
          <div className="relative">
            <canvas ref={canvasRef} className="w-full aspect-video block bg-[#070B14]" />
            <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between bg-black/70 border border-white/10 rounded-xl px-4 py-2.5 text-xs">
              <span className="text-slate-300">
                Último comando recebido do controle: <strong className="text-sky-400">{lastAction}</strong>
              </span>
              <span className="font-mono-tabular text-slate-400">
                P1 Latência: {players[0]?.latencyMs ?? 12} ms
              </span>
            </div>
          </div>
        </div>

        {/* Compatibility & Adaptive Control Profile */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white mb-3">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Análise de Compatibilidade</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Smart TVs ({compatibility.platformName}) não executam pacotes binários de {game.originalPlatform} diretamente no navegador. O PLAYLINK direciona a renderização para o ambiente externo compatível e exibe apenas o fluxo de vídeo na TV.
            </p>
            {game.externalArchitecture && (
              <div className="space-y-2.5 text-xs border-t border-white/10 pt-3">
                <div>
                  <div className="text-slate-500">Pipeline de Execução</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.executionPipeline}</div>
                </div>
                <div>
                  <div className="text-slate-500">Transporte de Vídeo → TV</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.videoTransport}</div>
                </div>
                <div>
                  <div className="text-slate-500">Transporte de Comandos ← Celular</div>
                  <div className="text-slate-200 font-medium">{game.externalArchitecture.inputTransport}</div>
                </div>
              </div>
            )}
          </div>

          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone className="w-4 h-4 text-sky-400" />
                <span>Perfil Adaptativo Ativo</span>
              </div>
              <span className="text-xs text-slate-400">{game.controllerPreset}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">A</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.a}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">B</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.b}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">X</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.x}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">Y</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.y}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">Esq</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.leftStick}</span>
              </div>
              <div className="bg-slate-900/80 rounded-lg px-3 py-2 flex justify-between">
                <span className="text-slate-400">Dir</span>
                <span className="text-white font-medium truncate ml-2">{game.buttonLabels.rightStick}</span>
              </div>
            </div>
          </div>

          <div className="bg-[#0B101D] border border-white/10 rounded-2xl p-4 flex items-center justify-between text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-400" />
              <span>Fluxo exclusivo: Celular envia comandos</span>
            </div>
            <Wifi className="w-4 h-4 text-sky-400" />
          </div>
        </div>
      </div>
    </div>
  );
};
