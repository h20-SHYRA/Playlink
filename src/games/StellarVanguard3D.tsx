import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ConnectedPlayer, ControllerInputState } from '../types/playlink';
import { soundEngine } from '../utils/audio';

interface StellarVanguard3DProps {
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  graphicsQuality: '4K' | '1080p' | '720p';
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

const SLOT_HEX: Record<number, number> = {
  1: 0x00d4ff,
  2: 0xff4d6d,
  3: 0x10b981,
  4: 0xf59e0b,
};

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildStarfighterGroup(accentHex: number): THREE.Group {
  const ship = new THREE.Group();
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e293b,
    metalness: 0.72,
    roughness: 0.25,
    clearcoat: 0.6,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.55,
    metalness: 0.5,
    roughness: 0.3,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.9,
    roughness: 0.1,
  });

  // Main fuselage
  const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.3, 6), hullMat);
  fuselage.rotation.x = -Math.PI / 2;
  ship.add(fuselage);

  // Swept wings
  const wingGeo = new THREE.BoxGeometry(2.6, 0.08, 0.72);
  const wings = new THREE.Mesh(wingGeo, hullMat);
  wings.position.set(0, 0, 0.25);
  ship.add(wings);

  // Wingtip accent rails
  const tipGeo = new THREE.BoxGeometry(0.14, 0.16, 0.9);
  const tipL = new THREE.Mesh(tipGeo, trimMat);
  tipL.position.set(-1.3, 0, 0.25);
  const tipR = new THREE.Mesh(tipGeo, trimMat);
  tipR.position.set(1.3, 0, 0.25);
  ship.add(tipL, tipR);

  // Cockpit canopy
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.8), canopyMat);
  canopy.position.set(0, 0.22, -0.1);
  ship.add(canopy);

  // Twin ion thrusters
  const thrusterGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.45, 10);
  thrusterGeo.rotateX(Math.PI / 2);
  const tL = new THREE.Mesh(thrusterGeo, trimMat);
  tL.position.set(-0.42, 0, 0.85);
  const tR = new THREE.Mesh(thrusterGeo, trimMat);
  tR.position.set(0.42, 0, 0.85);
  ship.add(tL, tR);

  return ship;
}

export const StellarVanguard3D: React.FC<StellarVanguard3DProps> = ({
  players,
  inputsRef,
  graphicsQuality,
  onTriggerHaptic,
  onExitGame,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const startTimeRef = useRef(Date.now());
  const keysRef = useRef<Record<string, boolean>>({});
  const scoresRef = useRef<Record<number, number>>({ 1: 0, 2: 0, 3: 0, 4: 0 });
  const [hud, setHud] = useState<{ wave: number; scores: Record<number, number>; shield: number; gameOver: boolean }>({
    wave: 1,
    scores: { 1: 0, 2: 0, 3: 0, 4: 0 },
    shield: 100,
    gameOver: false,
  });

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
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const w = container.clientWidth || 1280;
    const h = container.clientHeight || 720;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x040711);
    scene.fog = new THREE.FogExp2(0x040711, 0.008);

    const camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 240);
    camera.position.set(0, 7.5, 13.5);
    camera.lookAt(0, 0, -10);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && graphicsQuality !== '720p',
      powerPreference: 'high-performance',
    });
    renderer.setSize(w, h);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.9));
    const key = new THREE.DirectionalLight(0xfef08a, 1.4);
    key.position.set(12, 18, 8);
    scene.add(key);

    // Distant orbital ring
    const ringGeo = new THREE.TorusGeometry(42, 0.8, 12, 64);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      metalness: 0.8,
      roughness: 0.25,
    });
    const orbitalRing = new THREE.Mesh(ringGeo, ringMat);
    orbitalRing.position.set(0, -12, -55);
    orbitalRing.rotation.x = Math.PI / 2.4;
    scene.add(orbitalRing);

    // Starfield InstancedMesh
    const starGeo = new THREE.SphereGeometry(0.12, 6, 6);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
    const stars = new THREE.InstancedMesh(starGeo, starMat, 140);
    stars.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const starCoords: [number, number, number][] = [];
    for (let i = 0; i < 140; i++) {
      const sx = (Math.random() - 0.5) * 80;
      const sy = (Math.random() - 0.5) * 40;
      const sz = -Math.random() * 110;
      starCoords.push([sx, sy, sz]);
      dummy.position.set(sx, sy, sz);
      dummy.updateMatrix();
      stars.setMatrixAt(i, dummy.matrix);
    }
    stars.instanceMatrix.needsUpdate = true;
    scene.add(stars);

    // Active player ships (1..4)
    const activeSlots = players.length > 0 ? players.map((p) => p.slot) : [1];
    const shipMap = new Map<number, { mesh: THREE.Group; cooldown: number; x: number; y: number }>();
    activeSlots.forEach((slot, idx) => {
      const ship = buildStarfighterGroup(SLOT_HEX[slot] || 0x38bdf8);
      const startX = (idx - (activeSlots.length - 1) / 2) * 3.8;
      ship.position.set(startX, 0, 2);
      scene.add(ship);
      shipMap.set(slot, { mesh: ship, cooldown: 0, x: startX, y: 0 });
    });

    // Projectiles & Enemy Drones
    const bolts: { mesh: THREE.Mesh; slot: number }[] = [];
    const boltGeo = new THREE.BoxGeometry(0.16, 0.16, 1.1);

    const enemies: { mesh: THREE.Group; speed: number; hp: number }[] = [];
    const enemyGeo = new THREE.OctahedronGeometry(0.95, 0);
    const enemyMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0x9f1239,
      emissiveIntensity: 0.7,
      metalness: 0.6,
      roughness: 0.3,
    });

    const spawnEnemy = (waveNum: number) => {
      const grp = new THREE.Group();
      const core = new THREE.Mesh(enemyGeo, enemyMat);
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(1.15, 0.06, 6, 18),
        new THREE.MeshBasicMaterial({ color: 0xfb7185 }),
      );
      grp.add(core, halo);
      grp.position.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 6, -65 - Math.random() * 25);
      scene.add(grp);
      enemies.push({ mesh: grp, speed: 12 + waveNum * 1.8 + Math.random() * 5, hp: 1 });
    };

    for (let i = 0; i < 8; i++) spawnEnemy(1);

    let wave = 1;
    let shield = 100;
    let gameOver = false;
    let spawnTimer = 0;
    let hudTimer = 0;

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) frameId = window.setTimeout(poll, 5);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);

      orbitalRing.rotation.z += dt * 0.08;

      // Scroll starfield
      for (let i = 0; i < starCoords.length; i++) {
        starCoords[i][2] += 26 * dt;
        if (starCoords[i][2] > 14) starCoords[i][2] = -100;
        dummy.position.set(starCoords[i][0], starCoords[i][1], starCoords[i][2]);
        dummy.updateMatrix();
        stars.setMatrixAt(i, dummy.matrix);
      }
      stars.instanceMatrix.needsUpdate = true;

      if (!gameOver) {
        // Update each player starfighter
        shipMap.forEach((s, slot) => {
          const inp = inputsRef.current[slot];
          const k = keysRef.current;

          let dx = inp ? inp.leftStick.x : 0;
          let dy = inp ? -inp.leftStick.y : 0;
          if (inp && Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
            if (inp.dpad.left) dx = -1;
            if (inp.dpad.right) dx = 1;
            if (inp.dpad.up) dy = 1;
            if (inp.dpad.down) dy = -1;
          }
          if (slot === 1) {
            if (k['ArrowLeft'] || k['KeyA']) dx = -1;
            if (k['ArrowRight'] || k['KeyD']) dx = 1;
            if (k['ArrowUp'] || k['KeyW']) dy = 1;
            if (k['ArrowDown'] || k['KeyS']) dy = -1;
          }

          s.x = THREE.MathUtils.clamp(s.x + dx * dt * 13, -10.5, 10.5);
          s.y = THREE.MathUtils.clamp(s.y + dy * dt * 9, -4.5, 5.5);
          s.mesh.position.set(s.x, s.y, 2);
          s.mesh.rotation.z = THREE.MathUtils.damp(s.mesh.rotation.z, -dx * 0.55, 8, dt);
          s.mesh.rotation.x = THREE.MathUtils.damp(s.mesh.rotation.x, dy * 0.3, 8, dt);

          s.cooldown = Math.max(0, s.cooldown - dt);
          const fire = Boolean(inp?.buttons.a || inp?.buttons.r2 || (slot === 1 && k['Space']));
          if (fire && s.cooldown <= 0) {
            s.cooldown = 0.18;
            const bMat = new THREE.MeshBasicMaterial({ color: SLOT_HEX[slot] || 0x38bdf8 });
            const bolt = new THREE.Mesh(boltGeo, bMat);
            bolt.position.set(s.x, s.y, 0.5);
            scene.add(bolt);
            bolts.push({ mesh: bolt, slot });
            soundEngine.playLaser();
          }
        });

        // Update bolts
        for (let i = bolts.length - 1; i >= 0; i--) {
          const b = bolts[i];
          b.mesh.position.z -= 62 * dt;
          if (b.mesh.position.z < -90) {
            scene.remove(b.mesh);
            (b.mesh.material as THREE.Material).dispose();
            bolts.splice(i, 1);
          }
        }

        // Spawn & update enemies
        spawnTimer += dt;
        if (spawnTimer > Math.max(0.45, 1.3 - wave * 0.1)) {
          spawnTimer = 0;
          spawnEnemy(wave);
        }

        for (let i = enemies.length - 1; i >= 0; i--) {
          const e = enemies[i];
          e.mesh.position.z += e.speed * dt;
          e.mesh.rotation.y += dt * 2.2;
          e.mesh.rotation.x += dt * 1.4;

          let destroyed = false;
          for (let j = bolts.length - 1; j >= 0; j--) {
            const b = bolts[j];
            if (b.mesh.position.distanceTo(e.mesh.position) < 1.55) {
              scoresRef.current[b.slot] = (scoresRef.current[b.slot] || 0) + 150;
              soundEngine.playScore();
              onTriggerHaptic(b.slot, [18]);
              scene.remove(b.mesh);
              (b.mesh.material as THREE.Material).dispose();
              bolts.splice(j, 1);
              destroyed = true;
              break;
            }
          }

          if (!destroyed) {
            shipMap.forEach((s, slot) => {
              if (s.mesh.position.distanceTo(e.mesh.position) < 1.75) {
                shield = Math.max(0, shield - 20);
                soundEngine.playImpact();
                onTriggerHaptic(slot, [80, 30, 80]);
                destroyed = true;
                if (shield <= 0) gameOver = true;
              }
            });
          }

          if (destroyed || e.mesh.position.z > 10) {
            scene.remove(e.mesh);
            enemies.splice(i, 1);
          }
        }

        const totalScore = Object.values(scoresRef.current).reduce((a, b) => a + b, 0);
        wave = 1 + Math.floor(totalScore / 1800);
      }

      hudTimer += dt;
      if (hudTimer >= 0.1) {
        hudTimer = 0;
        setHud({ wave, scores: { ...scoresRef.current }, shield, gameOver });
      }

      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (!isSoftwareGl) renderer.compile(scene, camera);
    tick();

    const onResize = () => {
      if (!container) return;
      const nw = container.clientWidth || 1280;
      const nh = container.clientHeight || 720;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
    };
  }, [graphicsQuality, inputsRef, onTriggerHaptic, players]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const list =
      players.length > 0
        ? players.map((p) => ({ name: p.name, slot: p.slot, score: scoresRef.current[p.slot] || 0 }))
        : [{ name: 'Jogador 1', slot: 1, score: scoresRef.current[1] || 0 }];
    onExitGame(list, durationSec);
  };

  return (
    <div className="relative w-full h-full bg-[#040711] overflow-hidden select-none">
      <div ref={mountRef} className="w-full h-full" />

      <div className="absolute top-5 left-6 right-6 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-6 bg-black/60 border border-white/10 rounded-xl px-5 py-3">
          <div>
            <div className="text-xs text-slate-400">Onda Orbital</div>
            <div className="text-2xl font-bold font-mono-tabular text-sky-400">#{hud.wave}</div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div className="w-36">
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>Escudo Frota</span>
              <span className="font-mono-tabular text-emerald-300">{hud.shield}%</span>
            </div>
            <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-400 transition-all" style={{ width: `${hud.shield}%` }} />
            </div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div className="flex items-center gap-4">
            {(players.length > 0 ? players : [{ slot: 1, name: 'Jogador 1', color: '#00D4FF' }]).map((p) => (
              <div key={p.slot}>
                <div className="text-xs" style={{ color: p.color }}>
                  P{p.slot} · {p.name}
                </div>
                <div className="text-lg font-bold font-mono-tabular text-white">
                  {(hud.scores[p.slot] || 0).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </div>

        <button
          onClick={finishAndExit}
          className="pointer-events-auto px-4 py-2.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-sm font-medium text-white transition-colors"
        >
          Encerrar Partida
        </button>
      </div>

      <div className="absolute bottom-5 left-6 bg-black/55 border border-white/10 rounded-lg px-4 py-2 text-xs text-slate-300 pointer-events-none">
        Cooperativo 1–4 Smartphones: Analógico Esq (Voo) · A ou R2 (Disparar) | Teclado: Setas / WASD + Espaço
      </div>

      {hud.gameOver && (
        <div className="absolute inset-0 bg-black/75 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0D1322] border border-white/15 rounded-2xl p-7 text-center">
            <h2 className="text-2xl font-bold text-white mb-2">Escudos Esgotados</h2>
            <p className="text-slate-400 text-sm mb-6">A estação orbital resistiu até a onda #{hud.wave}.</p>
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
