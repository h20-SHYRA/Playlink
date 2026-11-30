import React, { useEffect, useRef, useState } from 'react';
import type { ConnectedPlayer, ControllerInputState } from '../types/playlink';
import { soundEngine } from '../utils/audio';

interface ArcadeCanvasGameProps {
  gameId: 'neon-drift' | 'aether-chronicles' | 'arcane-tactics';
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

export const ArcadeCanvasGames: React.FC<ArcadeCanvasGameProps> = ({
  gameId,
  players,
  inputsRef,
  onTriggerHaptic,
  onExitGame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const startTimeRef = useRef(Date.now());
  const keysRef = useRef<Record<string, boolean>>({});
  const scoreRef = useRef(0);
  const [hud, setHud] = useState({ score: 0, hp: 100, waveOrLevel: 1, gameOver: false });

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

    let frameId = 0;
    let last = performance.now();
    let hudTick = 0;
    let gameOver = false;

    // State per game mode
    // 1. NEON DRIFT (Platformer)
    const runner = { x: 180, y: 420, vy: 0, jumps: 0, dashTimer: 0, hp: 100 };
    const platforms = [
      { x: 0, y: 500, w: 520 },
      { x: 610, y: 460, w: 380 },
      { x: 1070, y: 420, w: 420 },
    ];
    const orbs: { x: number; y: number; taken: boolean }[] = [
      { x: 350, y: 440, taken: false },
      { x: 780, y: 390, taken: false },
      { x: 1200, y: 360, taken: false },
    ];
    let prevJump = false;

    // 2. AETHER CHRONICLES (Action RPG Twin-Stick)
    const hero = { x: W / 2, y: H / 2, hp: 100, attackCd: 0, spellCd: 0, aimX: 1, aimY: 0 };
    const rpgShots: { x: number; y: number; vx: number; vy: number; life: number; color: string }[] = [];
    const rpgEnemies: { x: number; y: number; hp: number; speed: number }[] = [
      { x: 120, y: 120, hp: 2, speed: 95 },
      { x: W - 120, y: 140, hp: 2, speed: 105 },
      { x: 150, y: H - 120, hp: 2, speed: 90 },
    ];
    let rpgSpawnCd = 0;

    // 3. ARCANE TACTICS (Citadel Strategy Cursor + Tower Defense)
    const cursor = { gx: 4, gy: 3, moveCd: 0, buildCd: 0 };
    const cols = 12;
    const rows = 7;
    const cellW = 84;
    const cellH = 74;
    const offsetX = (W - cols * cellW) / 2;
    const offsetY = 95;
    const towers: { gx: number; gy: number; level: number; cd: number }[] = [{ gx: 5, gy: 3, level: 1, cd: 0 }];
    const invaders: { x: number; y: number; hp: number; speed: number }[] = [];
    const bolts: { x: number; y: number; vx: number; vy: number }[] = [];
    let mana = 120;
    let citadelHp = 100;
    let invSpawn = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.04);
      last = now;
      const p1 = inputsRef.current[1];
      const k = keysRef.current;

      if (gameId === 'neon-drift') {
        // Controls
        let moveX = p1 ? p1.leftStick.x : 0;
        if (Math.abs(moveX) < 0.1 && p1) {
          if (p1.dpad.left) moveX = -1;
          if (p1.dpad.right) moveX = 1;
        }
        if (k['ArrowLeft'] || k['KeyA']) moveX = -1;
        if (k['ArrowRight'] || k['KeyD']) moveX = 1;

        const jumpPressed = Boolean(p1?.buttons.a || p1?.dpad.up || k['Space'] || k['ArrowUp'] || k['KeyW']);
        const dashPressed = Boolean(p1?.buttons.b || p1?.buttons.move || k['ShiftLeft']);

        if (!gameOver) {
          if (jumpPressed && !prevJump && runner.jumps < 2) {
            runner.vy = -590;
            runner.jumps += 1;
            soundEngine.playNav();
          }
          prevJump = jumpPressed;

          if (dashPressed && runner.dashTimer <= 0) {
            runner.dashTimer = 0.25;
            soundEngine.playConfirm();
          }
          runner.dashTimer = Math.max(0, runner.dashTimer - dt);

          const scrollSpeed = 270 + Math.min(200, scoreRef.current * 0.02) + (runner.dashTimer > 0 ? 220 : 0);
          runner.x = Math.max(80, Math.min(W - 140, runner.x + moveX * 260 * dt));
          runner.vy += 1380 * dt;
          const prevY = runner.y;
          runner.y += runner.vy * dt;

          // Scroll platforms & orbs
          for (const plat of platforms) {
            plat.x -= scrollSpeed * dt;
            if (plat.x + plat.w < -40) {
              const rightmost = Math.max(...platforms.map((p) => p.x + p.w));
              plat.x = rightmost + 95 + Math.random() * 90;
              plat.y = 320 + Math.random() * 210;
              plat.w = 240 + Math.random() * 220;
            }
            if (
              runner.vy >= 0 &&
              prevY <= plat.y &&
              runner.y >= plat.y &&
              runner.x + 18 >= plat.x &&
              runner.x - 18 <= plat.x + plat.w
            ) {
              runner.y = plat.y;
              runner.vy = 0;
              runner.jumps = 0;
            }
          }

          for (const orb of orbs) {
            orb.x -= scrollSpeed * dt;
            if (orb.x < -30) {
              orb.x = W + 140 + Math.random() * 220;
              orb.y = 240 + Math.random() * 240;
              orb.taken = false;
            }
            if (!orb.taken && Math.hypot(orb.x - runner.x, orb.y - (runner.y - 24)) < 36) {
              orb.taken = true;
              scoreRef.current += 250;
              soundEngine.playScore();
              onTriggerHaptic(1, [16]);
            }
          }

          scoreRef.current += Math.round(dt * 60);
          if (runner.y > H + 60) {
            runner.hp = 0;
            gameOver = true;
            soundEngine.playImpact();
            onTriggerHaptic(1, [90, 40, 90]);
          }
        }

        // Render Neon Drift
        ctx.fillStyle = '#080C18';
        ctx.fillRect(0, 0, W, H);
        // Parallax buildings
        ctx.fillStyle = '#0E1528';
        for (let b = 0; b < 14; b++) {
          const bx = ((b * 115 - (scoreRef.current * 0.4) % 115) + W) % (W + 120) - 60;
          const bh = 160 + (b % 4) * 65;
          ctx.fillRect(bx, H - bh, 82, bh);
        }
        // Platforms
        for (const plat of platforms) {
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(plat.x, plat.y, plat.w, 22);
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(plat.x, plat.y, plat.w, 4);
        }
        // Orbs
        for (const orb of orbs) {
          if (orb.taken) continue;
          ctx.beginPath();
          ctx.arc(orb.x, orb.y, 12, 0, Math.PI * 2);
          ctx.fillStyle = '#38BDF8';
          ctx.fill();
        }
        // Runner
        ctx.fillStyle = runner.dashTimer > 0 ? '#38BDF8' : '#F8FAFC';
        ctx.fillRect(runner.x - 16, runner.y - 48, 32, 48);
      } else if (gameId === 'aether-chronicles') {
        let mx = p1 ? p1.leftStick.x : 0;
        let my = p1 ? p1.leftStick.y : 0;
        if (Math.abs(mx) < 0.1 && Math.abs(my) < 0.1 && p1) {
          if (p1.dpad.left) mx = -1;
          if (p1.dpad.right) mx = 1;
          if (p1.dpad.up) my = -1;
          if (p1.dpad.down) my = 1;
        }
        if (k['KeyA'] || k['ArrowLeft']) mx = -1;
        if (k['KeyD'] || k['ArrowRight']) mx = 1;
        if (k['KeyW'] || k['ArrowUp']) my = -1;
        if (k['KeyS'] || k['ArrowDown']) my = 1;

        if (p1 && (Math.abs(p1.rightStick.x) > 0.2 || Math.abs(p1.rightStick.y) > 0.2)) {
          const len = Math.hypot(p1.rightStick.x, p1.rightStick.y) || 1;
          hero.aimX = p1.rightStick.x / len;
          hero.aimY = p1.rightStick.y / len;
        } else if (Math.abs(mx) > 0.2 || Math.abs(my) > 0.2) {
          const len = Math.hypot(mx, my) || 1;
          hero.aimX = mx / len;
          hero.aimY = my / len;
        }

        if (!gameOver) {
          const speed = p1?.buttons.move || p1?.buttons.r2 || k['ShiftLeft'] ? 390 : 265;
          hero.x = Math.max(40, Math.min(W - 40, hero.x + mx * speed * dt));
          hero.y = Math.max(40, Math.min(H - 40, hero.y + my * speed * dt));

          hero.attackCd = Math.max(0, hero.attackCd - dt);
          hero.spellCd = Math.max(0, hero.spellCd - dt);

          if ((p1?.buttons.a || k['Space']) && hero.attackCd <= 0) {
            hero.attackCd = 0.22;
            rpgShots.push({
              x: hero.x,
              y: hero.y,
              vx: hero.aimX * 620,
              vy: hero.aimY * 620,
              life: 1.1,
              color: '#10B981',
            });
            soundEngine.playLaser();
          }

          if ((p1?.buttons.x || k['KeyE']) && hero.spellCd <= 0) {
            hero.spellCd = 1.4;
            for (let a = 0; a < 8; a++) {
              const ang = (a / 8) * Math.PI * 2;
              rpgShots.push({
                x: hero.x,
                y: hero.y,
                vx: Math.cos(ang) * 440,
                vy: Math.sin(ang) * 440,
                life: 0.7,
                color: '#38BDF8',
              });
            }
            soundEngine.playScore();
            onTriggerHaptic(1, [25]);
          }

          for (let i = rpgShots.length - 1; i >= 0; i--) {
            const s = rpgShots[i];
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.life -= dt;
            if (s.life <= 0) rpgShots.splice(i, 1);
          }

          rpgSpawnCd += dt;
          if (rpgSpawnCd > 1.25) {
            rpgSpawnCd = 0;
            const side = Math.floor(Math.random() * 4);
            const ex = side === 0 ? 20 : side === 1 ? W - 20 : Math.random() * W;
            const ey = side === 2 ? 20 : side === 3 ? H - 20 : Math.random() * H;
            rpgEnemies.push({ x: ex, y: ey, hp: 2, speed: 95 + Math.min(90, scoreRef.current * 0.01) });
          }

          for (let i = rpgEnemies.length - 1; i >= 0; i--) {
            const e = rpgEnemies[i];
            const dx = hero.x - e.x;
            const dy = hero.y - e.y;
            const d = Math.hypot(dx, dy) || 1;
            e.x += (dx / d) * e.speed * dt;
            e.y += (dy / d) * e.speed * dt;

            for (let j = rpgShots.length - 1; j >= 0; j--) {
              if (Math.hypot(rpgShots[j].x - e.x, rpgShots[j].y - e.y) < 26) {
                e.hp -= 1;
                rpgShots.splice(j, 1);
                if (e.hp <= 0) {
                  scoreRef.current += 180;
                  soundEngine.playScore();
                  rpgEnemies.splice(i, 1);
                  break;
                }
              }
            }

            if (e && Math.hypot(hero.x - e.x, hero.y - e.y) < 30) {
              hero.hp = Math.max(0, hero.hp - 15);
              rpgEnemies.splice(i, 1);
              soundEngine.playImpact();
              onTriggerHaptic(1, [60]);
              if (hero.hp <= 0) gameOver = true;
            }
          }
        }

        // Render RPG Sanctum
        ctx.fillStyle = '#091118';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.09)';
        for (let gx = 0; gx < W; gx += 64) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, H);
          ctx.stroke();
        }
        for (let gy = 0; gy < H; gy += 64) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(W, gy);
          ctx.stroke();
        }

        for (const s of rpgShots) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 7, 0, Math.PI * 2);
          ctx.fillStyle = s.color;
          ctx.fill();
        }
        for (const e of rpgEnemies) {
          ctx.beginPath();
          ctx.arc(e.x, e.y, 18, 0, Math.PI * 2);
          ctx.fillStyle = '#F43F5E';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(hero.x, hero.y, 20, 0, Math.PI * 2);
        ctx.fillStyle = '#10B981';
        ctx.fill();
        ctx.strokeStyle = '#ECFDF5';
        ctx.lineWidth = 3;
        ctx.stroke();
      } else {
        // ARCANE TACTICS: CITADEL
        cursor.moveCd = Math.max(0, cursor.moveCd - dt);
        cursor.buildCd = Math.max(0, cursor.buildCd - dt);

        if (!gameOver) {
          if (cursor.moveCd <= 0) {
            let cx = 0;
            let cy = 0;
            if (p1?.dpad.left || (p1 && p1.leftStick.x < -0.45) || k['ArrowLeft'] || k['KeyA']) cx = -1;
            else if (p1?.dpad.right || (p1 && p1.leftStick.x > 0.45) || k['ArrowRight'] || k['KeyD']) cx = 1;
            if (p1?.dpad.up || (p1 && p1.leftStick.y < -0.45) || k['ArrowUp'] || k['KeyW']) cy = -1;
            else if (p1?.dpad.down || (p1 && p1.leftStick.y > 0.45) || k['ArrowDown'] || k['KeyS']) cy = 1;
            if (cx !== 0 || cy !== 0) {
              cursor.gx = Math.max(0, Math.min(cols - 1, cursor.gx + cx));
              cursor.gy = Math.max(0, Math.min(rows - 1, cursor.gy + cy));
              cursor.moveCd = 0.16;
              soundEngine.playNav();
            }
          }

          if ((p1?.buttons.a || k['Space'] || k['Enter']) && cursor.buildCd <= 0 && mana >= 40) {
            const exists = towers.find((t) => t.gx === cursor.gx && t.gy === cursor.gy);
            if (!exists && cursor.gx < cols - 1) {
              towers.push({ gx: cursor.gx, gy: cursor.gy, level: 1, cd: 0 });
              mana -= 40;
              cursor.buildCd = 0.3;
              soundEngine.playConfirm();
              onTriggerHaptic(1, [20]);
            }
          }
          if ((p1?.buttons.x || k['KeyE']) && cursor.buildCd <= 0 && mana >= 50) {
            const exists = towers.find((t) => t.gx === cursor.gx && t.gy === cursor.gy);
            if (exists && exists.level < 3) {
              exists.level += 1;
              mana -= 50;
              cursor.buildCd = 0.3;
              soundEngine.playScore();
            }
          }

          mana = Math.min(200, mana + dt * 11);
          invSpawn += dt;
          if (invSpawn > 1.4) {
            invSpawn = 0;
            invaders.push({
              x: offsetX + 10,
              y: offsetY + Math.floor(Math.random() * rows) * cellH + cellH / 2,
              hp: 2 + Math.floor(scoreRef.current / 1200),
              speed: 58 + Math.random() * 25,
            });
          }

          for (const t of towers) {
            t.cd = Math.max(0, t.cd - dt);
            if (t.cd <= 0 && invaders.length > 0) {
              const tx = offsetX + t.gx * cellW + cellW / 2;
              const ty = offsetY + t.gy * cellH + cellH / 2;
              let nearest = invaders[0];
              let bestD = Infinity;
              for (const inv of invaders) {
                const d = Math.hypot(inv.x - tx, inv.y - ty);
                if (d < bestD) {
                  bestD = d;
                  nearest = inv;
                }
              }
              if (bestD < 360) {
                t.cd = Math.max(0.25, 0.75 - t.level * 0.15);
                bolts.push({
                  x: tx,
                  y: ty,
                  vx: ((nearest.x - tx) / bestD) * 420,
                  vy: ((nearest.y - ty) / bestD) * 420,
                });
              }
            }
          }

          for (let i = bolts.length - 1; i >= 0; i--) {
            const b = bolts[i];
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            if (b.x < 0 || b.x > W || b.y < 0 || b.y > H) {
              bolts.splice(i, 1);
            }
          }

          for (let i = invaders.length - 1; i >= 0; i--) {
            const inv = invaders[i];
            inv.x += inv.speed * dt;
            for (let j = bolts.length - 1; j >= 0; j--) {
              if (Math.hypot(bolts[j].x - inv.x, bolts[j].y - inv.y) < 22) {
                inv.hp -= 1;
                bolts.splice(j, 1);
                if (inv.hp <= 0) {
                  scoreRef.current += 150;
                  mana = Math.min(200, mana + 15);
                  invaders.splice(i, 1);
                  break;
                }
              }
            }
            if (inv && inv.x > offsetX + cols * cellW) {
              citadelHp = Math.max(0, citadelHp - 20);
              invaders.splice(i, 1);
              soundEngine.playImpact();
              if (citadelHp <= 0) gameOver = true;
            }
          }
        }

        // Render Tactics Board
        ctx.fillStyle = '#0A0E1B';
        ctx.fillRect(0, 0, W, H);
        for (let gx = 0; gx < cols; gx++) {
          for (let gy = 0; gy < rows; gy++) {
            const px = offsetX + gx * cellW;
            const py = offsetY + gy * cellH;
            ctx.fillStyle = (gx + gy) % 2 === 0 ? '#11182B' : '#0E1424';
            ctx.fillRect(px + 2, py + 2, cellW - 4, cellH - 4);
            if (gx === cursor.gx && gy === cursor.gy) {
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 3;
              ctx.strokeRect(px + 2, py + 2, cellW - 4, cellH - 4);
            }
          }
        }

        // Citadel crystal line
        ctx.fillStyle = 'rgba(129, 140, 248, 0.25)';
        ctx.fillRect(offsetX + (cols - 1) * cellW + 4, offsetY, cellW - 8, rows * cellH);

        for (const t of towers) {
          const tx = offsetX + t.gx * cellW + cellW / 2;
          const ty = offsetY + t.gy * cellH + cellH / 2;
          ctx.beginPath();
          ctx.arc(tx, ty, 18 + t.level * 3, 0, Math.PI * 2);
          ctx.fillStyle = '#818CF8';
          ctx.fill();
          ctx.fillStyle = '#FFF';
          ctx.font = '700 12px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`N${t.level}`, tx, ty);
        }

        for (const inv of invaders) {
          ctx.beginPath();
          ctx.arc(inv.x, inv.y, 14, 0, Math.PI * 2);
          ctx.fillStyle = '#F43F5E';
          ctx.fill();
        }
        for (const b of bolts) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#38BDF8';
          ctx.fill();
        }
      }

      hudTick += dt;
      if (hudTick >= 0.1) {
        hudTick = 0;
        const hpVal =
          gameId === 'neon-drift'
            ? runner.hp
            : gameId === 'aether-chronicles'
              ? hero.hp
              : citadelHp;
        const extra = gameId === 'arcane-tactics' ? Math.round(mana) : 1 + Math.floor(scoreRef.current / 1200);
        setHud({ score: scoreRef.current, hp: hpVal, waveOrLevel: extra, gameOver });
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [gameId, inputsRef, onTriggerHaptic]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const p1Name = players[0]?.name || 'Jogador 1';
    onExitGame([{ name: p1Name, slot: 1, score: scoreRef.current }], durationSec);
  };

  const labels =
    gameId === 'neon-drift'
      ? { title: 'Neon Drift: Rooftop', statLabel: 'Nível', hint: 'Analógico / D-pad (Mover) · A (Pulo Duplo) · B (Dash) | Teclado: Setas + Espaço' }
      : gameId === 'aether-chronicles'
        ? { title: 'Aether Chronicles', statLabel: 'Nível', hint: 'Analógico Esq (Mover) · Dir (Mirar) · A (Atacar) · X (Magia) | Teclado: WASD + Espaço + E' }
        : { title: 'Arcane Tactics: Citadel', statLabel: 'Mana', hint: 'D-Pad / Analógico (Cursor) · A (Construir Torre -40 Mana) · X (Melhorar -50 Mana)' };

  return (
    <div className="relative w-full h-full bg-[#070B14] flex flex-col items-center justify-center p-6 select-none">
      <div className="w-full max-w-5xl flex items-center justify-between mb-4">
        <div className="flex items-center gap-6 bg-slate-900/90 border border-white/10 rounded-xl px-6 py-3">
          <div className="text-base font-semibold text-white">{labels.title}</div>
          <div className="h-6 w-px bg-white/10" />
          <div>
            <span className="text-xs text-slate-400 mr-2">Pontuação</span>
            <span className="text-xl font-bold font-mono-tabular text-sky-400">{hud.score.toLocaleString()}</span>
          </div>
          <div className="h-6 w-px bg-white/10" />
          <div>
            <span className="text-xs text-slate-400 mr-2">Integridade</span>
            <span className="text-xl font-bold font-mono-tabular text-emerald-400">{hud.hp}%</span>
          </div>
          <div className="h-6 w-px bg-white/10" />
          <div>
            <span className="text-xs text-slate-400 mr-2">{labels.statLabel}</span>
            <span className="text-xl font-bold font-mono-tabular text-amber-300">{hud.waveOrLevel}</span>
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
        className="w-full max-w-5xl aspect-[1200/680] rounded-2xl border border-white/10 shadow-2xl"
      />

      <div className="mt-3 text-xs text-slate-400">{labels.hint}</div>

      {hud.gameOver && (
        <div className="absolute inset-0 bg-black/75 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0D1322] border border-white/15 rounded-2xl p-7 text-center">
            <h2 className="text-2xl font-bold text-white mb-2">Partida Concluída</h2>
            <div className="text-3xl font-bold font-mono-tabular text-sky-400 my-4">{hud.score.toLocaleString()} pts</div>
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
