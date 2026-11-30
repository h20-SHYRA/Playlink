import React, { useEffect, useRef, useState } from 'react';
import type { ConnectedPlayer, ControllerInputState } from '../types/playlink';
import { soundEngine } from '../utils/audio';

interface CyberArenaStrikersProps {
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

const SLOT_COLORS: Record<number, string> = {
  1: '#00D4FF',
  2: '#FF4D6D',
  3: '#10B981',
  4: '#F59E0B',
};

export const CyberArenaStrikers: React.FC<CyberArenaStrikersProps> = ({
  players,
  inputsRef,
  onTriggerHaptic,
  onExitGame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const startTimeRef = useRef(Date.now());
  const keysRef = useRef<Record<string, boolean>>({});
  const scoreRef = useRef({ blue: 0, crimson: 0 });
  const [hud, setHud] = useState({ blue: 0, crimson: 0, timeLeft: 90, ended: false });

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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 1200;
    const H = 680;
    canvas.width = W;
    canvas.height = H;

    const connectedSlots = new Set(players.map((p) => p.slot));
    if (connectedSlots.size === 0) connectedSlots.add(1);

    const strikers = [
      { slot: 1, team: 'blue', x: 260, y: H * 0.35, vx: 0, vy: 0, r: 24, dashCd: 0 },
      { slot: 2, team: 'crimson', x: W - 260, y: H * 0.35, vx: 0, vy: 0, r: 24, dashCd: 0 },
      { slot: 3, team: 'blue', x: 260, y: H * 0.65, vx: 0, vy: 0, r: 24, dashCd: 0 },
      { slot: 4, team: 'crimson', x: W - 260, y: H * 0.65, vx: 0, vy: 0, r: 24, dashCd: 0 },
    ];

    const puck = { x: W / 2, y: H / 2, vx: 0, vy: 0, r: 16 };
    let timeLeft = 90;
    let ended = false;
    let lastTime = performance.now();
    let hudAccum = 0;
    let frameId = 0;

    const resetPositions = () => {
      puck.x = W / 2;
      puck.y = H / 2;
      puck.vx = 0;
      puck.vy = 0;
      strikers[0].x = 260;
      strikers[0].y = H * 0.35;
      strikers[1].x = W - 260;
      strikers[1].y = H * 0.35;
      strikers[2].x = 260;
      strikers[2].y = H * 0.65;
      strikers[3].x = W - 260;
      strikers[3].y = H * 0.65;
    };

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.04);
      lastTime = now;

      if (!ended) {
        timeLeft = Math.max(0, timeLeft - dt);
        if (timeLeft <= 0) ended = true;

        for (const s of strikers) {
          s.dashCd = Math.max(0, s.dashCd - dt);
          const isHuman = connectedSlots.has(s.slot as 1 | 2 | 3 | 4);
          let ax = 0;
          let ay = 0;
          let wantDash = false;
          let wantKick = false;

          if (isHuman) {
            const inp = inputsRef.current[s.slot];
            if (inp) {
              ax = inp.leftStick.x;
              ay = inp.leftStick.y;
              if (Math.abs(ax) < 0.08 && Math.abs(ay) < 0.08) {
                if (inp.dpad.left) ax = -1;
                if (inp.dpad.right) ax = 1;
                if (inp.dpad.up) ay = -1;
                if (inp.dpad.down) ay = 1;
              }
              wantDash = Boolean(inp.buttons.y || inp.buttons.move || inp.buttons.r2);
              wantKick = Boolean(inp.buttons.a);
            }
            if (s.slot === 1) {
              const k = keysRef.current;
              if (k['KeyA'] || k['ArrowLeft']) ax = -1;
              if (k['KeyD'] || k['ArrowRight']) ax = 1;
              if (k['KeyW'] || k['ArrowUp']) ay = -1;
              if (k['KeyS'] || k['ArrowDown']) ay = 1;
              if (k['Space']) wantKick = true;
              if (k['ShiftLeft']) wantDash = true;
            }
          } else {
            // Smart AI teammate/opponent
            const targetX = s.team === 'blue' ? Math.min(W * 0.62, puck.x - 18) : Math.max(W * 0.38, puck.x + 18);
            const targetY = puck.y + (s.slot > 2 ? 28 : -28);
            const dx = targetX - s.x;
            const dy = targetY - s.y;
            const len = Math.hypot(dx, dy) || 1;
            ax = (dx / len) * 0.72;
            ay = (dy / len) * 0.72;
          }

          const speed = wantDash && s.dashCd <= 0 ? 640 : 340;
          if (wantDash && s.dashCd <= 0) {
            s.dashCd = 1.1;
          }

          s.vx = s.vx * 0.84 + ax * speed * 0.16;
          s.vy = s.vy * 0.84 + ay * speed * 0.16;
          s.x = Math.max(54, Math.min(W - 54, s.x + s.vx * dt));
          s.y = Math.max(54, Math.min(H - 54, s.y + s.vy * dt));

          // Puck collision
          const pdx = puck.x - s.x;
          const pdy = puck.y - s.y;
          const dist = Math.hypot(pdx, pdy);
          const minDist = puck.r + s.r;
          if (dist < minDist && dist > 0.01) {
            const nx = pdx / dist;
            const ny = pdy / dist;
            puck.x = s.x + nx * (minDist + 2);
            puck.y = s.y + ny * (minDist + 2);
            const impulse = wantKick ? 780 : 520;
            puck.vx = nx * impulse + s.vx * 0.45;
            puck.vy = ny * impulse + s.vy * 0.45;
            soundEngine.playImpact();
            if (isHuman) onTriggerHaptic(s.slot, [22]);
          }
        }

        // Puck physics
        puck.x += puck.vx * dt;
        puck.y += puck.vy * dt;
        puck.vx *= 0.988;
        puck.vy *= 0.988;

        const goalTop = H * 0.32;
        const goalBottom = H * 0.68;

        if (puck.y - puck.r < 32) {
          puck.y = 32 + puck.r;
          puck.vy = Math.abs(puck.vy);
        }
        if (puck.y + puck.r > H - 32) {
          puck.y = H - 32 - puck.r;
          puck.vy = -Math.abs(puck.vy);
        }

        // Left / Right walls & Goals
        if (puck.x - puck.r < 32) {
          if (puck.y > goalTop && puck.y < goalBottom) {
            scoreRef.current.crimson += 1;
            soundEngine.playScore();
            onTriggerHaptic(null, [60, 40, 60]);
            resetPositions();
          } else {
            puck.x = 32 + puck.r;
            puck.vx = Math.abs(puck.vx);
          }
        }
        if (puck.x + puck.r > W - 32) {
          if (puck.y > goalTop && puck.y < goalBottom) {
            scoreRef.current.blue += 1;
            soundEngine.playScore();
            onTriggerHaptic(null, [60, 40, 60]);
            resetPositions();
          } else {
            puck.x = W - 32 - puck.r;
            puck.vx = -Math.abs(puck.vx);
          }
        }
      }

      // Draw Arena
      ctx.fillStyle = '#070B14';
      ctx.fillRect(0, 0, W, H);

      // Pitch grid
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 1;
      for (let gx = 40; gx < W; gx += 60) {
        ctx.beginPath();
        ctx.moveTo(gx, 32);
        ctx.lineTo(gx, H - 32);
        ctx.stroke();
      }
      for (let gy = 40; gy < H; gy += 60) {
        ctx.beginPath();
        ctx.moveTo(32, gy);
        ctx.lineTo(W - 32, gy);
        ctx.stroke();
      }

      // Center line & circle
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(W / 2, 32);
      ctx.lineTo(W / 2, H - 32);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 85, 0, Math.PI * 2);
      ctx.stroke();

      // Arena border
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 6;
      ctx.strokeRect(32, 32, W - 64, H - 64);

      // Goals
      ctx.fillStyle = 'rgba(0, 212, 255, 0.25)';
      ctx.fillRect(16, H * 0.32, 18, H * 0.36);
      ctx.fillStyle = 'rgba(255, 77, 109, 0.25)';
      ctx.fillRect(W - 34, H * 0.32, 18, H * 0.36);

      // Draw Strikers
      for (const s of strikers) {
        const col = SLOT_COLORS[s.slot];
        ctx.save();
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = '#0F172A';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = col;
        ctx.stroke();

        ctx.fillStyle = col;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const isHuman = connectedSlots.has(s.slot as 1 | 2 | 3 | 4);
        ctx.fillText(isHuman ? `P${s.slot}` : 'BOT', s.x, s.y);
        ctx.restore();
      }

      // Draw Puck
      ctx.save();
      ctx.beginPath();
      ctx.arc(puck.x, puck.y, puck.r, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#38BDF8';
      ctx.stroke();
      ctx.restore();

      hudAccum += dt;
      if (hudAccum >= 0.12) {
        hudAccum = 0;
        setHud({
          blue: scoreRef.current.blue,
          crimson: scoreRef.current.crimson,
          timeLeft: Math.ceil(timeLeft),
          ended,
        });
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [inputsRef, onTriggerHaptic, players]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const list = (players.length > 0 ? players : [{ slot: 1, name: 'Jogador 1' }]).map((p) => ({
      name: p.name,
      slot: p.slot,
      score: p.slot === 1 || p.slot === 3 ? scoreRef.current.blue : scoreRef.current.crimson,
    }));
    onExitGame(list, durationSec);
  };

  return (
    <div className="relative w-full h-full bg-[#070B14] flex flex-col items-center justify-center p-6 select-none">
      {/* Top Scoreboard */}
      <div className="w-full max-w-5xl flex items-center justify-between mb-4">
        <div className="flex items-center gap-6 bg-slate-900/90 border border-white/10 rounded-xl px-6 py-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-sky-400">Equipe Azul (P1 / P3)</span>
            <span className="text-3xl font-bold font-mono-tabular text-white">{hud.blue}</span>
          </div>
          <div className="h-7 w-px bg-white/10" />
          <div className="text-xl font-bold font-mono-tabular text-slate-300">{hud.timeLeft}s</div>
          <div className="h-7 w-px bg-white/10" />
          <div className="flex items-center gap-3">
            <span className="text-3xl font-bold font-mono-tabular text-white">{hud.crimson}</span>
            <span className="text-sm font-medium text-rose-400">Equipe Carmesim (P2 / P4)</span>
          </div>
        </div>

        <button
          onClick={finishAndExit}
          className="px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/15 text-sm font-medium text-white transition-colors"
        >
          Encerrar Partida
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="w-full max-w-5xl aspect-[1200/680] rounded-2xl border border-white/10 shadow-2xl bg-[#070B14]"
      />

      <div className="mt-3 text-xs text-slate-400">
        1–4 Smartphones simultâneos: Analógico Esq (Mover) · A (Chute Forte) · Y/Move (Arrancada) | Teclado P1: WASD + Espaço
      </div>

      {hud.ended && (
        <div className="absolute inset-0 bg-black/75 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0D1322] border border-white/15 rounded-2xl p-7 text-center">
            <h2 className="text-2xl font-bold text-white mb-2">Fim de Partida</h2>
            <p className="text-slate-300 text-lg font-mono-tabular mb-6">
              Azul {hud.blue} × {hud.crimson} Carmesim
            </p>
            <button
              onClick={finishAndExit}
              className="px-5 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
            >
              Registrar e Voltar à Biblioteca
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
