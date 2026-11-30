import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ConnectedPlayer, ControllerInputState } from '../types/playlink';
import { soundEngine } from '../utils/audio';

interface ApexVelocity3DProps {
  players: ConnectedPlayer[];
  inputsRef: React.MutableRefObject<Record<number, ControllerInputState>>;
  graphicsQuality: '4K' | '1080p' | '720p';
  onTriggerHaptic: (slot: number | null, pattern: number[]) => void;
  onExitGame: (finalScores: { name: string; slot: number; score: number }[], durationSec: number) => void;
}

const _vec3 = new THREE.Vector3();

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

function buildHypercarGroup(bodyColorHex: number): THREE.Group {
  const car = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: bodyColorHex,
    metalness: 0.78,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    metalness: 0.35,
    roughness: 0.65,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220,
    metalness: 0.9,
    roughness: 0.1,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.2,
    roughness: 0.85,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.8,
    metalness: 0.8,
    roughness: 0.2,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfbbf24,
    emissiveIntensity: 2.2,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 2.4,
  });

  // Main sculpted chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.44, 4.3), bodyMat);
  chassis.position.set(0, 0.42, 0);
  chassis.castShadow = true;
  car.add(chassis);

  // Front aerodynamic splitter
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.1, 0.7), carbonMat);
  splitter.position.set(0, 0.22, -1.95);
  car.add(splitter);

  // Canopy cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.38, 1.9), glassMat);
  cabin.position.set(0, 0.78, 0.15);
  car.add(cabin);

  // Side intakes
  const intakeGeo = new THREE.BoxGeometry(0.18, 0.26, 1.8);
  const leftIntake = new THREE.Mesh(intakeGeo, carbonMat);
  leftIntake.position.set(-0.96, 0.44, 0.3);
  const rightIntake = new THREE.Mesh(intakeGeo, carbonMat);
  rightIntake.position.set(0.96, 0.44, 0.3);
  car.add(leftIntake, rightIntake);

  // Rear wing + pylons
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.08, 0.42), carbonMat);
  wing.position.set(0, 0.92, 1.92);
  const pylonGeo = new THREE.BoxGeometry(0.08, 0.34, 0.22);
  const pL = new THREE.Mesh(pylonGeo, carbonMat);
  pL.position.set(-0.55, 0.74, 1.92);
  const pR = new THREE.Mesh(pylonGeo, carbonMat);
  pR.position.set(0.55, 0.74, 1.92);
  car.add(wing, pL, pR);

  // 4 Wheels + glowing rims
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 18);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 12);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelCoords: [number, number, number][] = [
    [-0.95, 0.36, -1.35],
    [0.95, 0.36, -1.35],
    [-0.95, 0.36, 1.35],
    [0.95, 0.36, 1.35],
  ];
  for (const [wx, wy, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, wy, wz);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(wx, wy, wz);
    car.add(w, r);
  }

  // Headlights & Taillights
  const lampGeo = new THREE.BoxGeometry(0.42, 0.1, 0.08);
  const hlL = new THREE.Mesh(lampGeo, headMat);
  hlL.position.set(-0.65, 0.44, -2.14);
  const hlR = new THREE.Mesh(lampGeo, headMat);
  hlR.position.set(0.65, 0.44, -2.14);
  const tlL = new THREE.Mesh(lampGeo, tailMat);
  tlL.position.set(-0.65, 0.48, 2.15);
  const tlR = new THREE.Mesh(lampGeo, tailMat);
  tlR.position.set(0.65, 0.48, 2.15);
  car.add(hlL, hlR, tlL, tlR);

  return car;
}

export const ApexVelocity3D: React.FC<ApexVelocity3DProps> = ({
  players,
  inputsRef,
  graphicsQuality,
  onTriggerHaptic,
  onExitGame,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [hud, setHud] = useState({ speedKmh: 0, score: 0, nitro: 100, integrity: 100, gameOver: false });
  const startTimeRef = useRef<number>(Date.now());
  const keysRef = useRef<Record<string, boolean>>({});
  const scoreRef = useRef(0);
  const restartTriggerRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = container.clientWidth || 1280;
    const height = container.clientHeight || 720;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060a14);
    scene.fog = new THREE.FogExp2(0x060a14, 0.011);

    const camera = new THREE.PerspectiveCamera(62, width / height, 0.2, 260);
    camera.position.set(0, 3.6, 8.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && graphicsQuality !== '720p',
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    const maxDpr = graphicsQuality === '4K' ? 2 : graphicsQuality === '1080p' ? 1.5 : 1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Lighting rig: warm coastal sunset key + cool sky hemisphere + rim
    const hemi = new THREE.HemisphereLight(0x60a5fa, 0x0f172a, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfde68a, 1.7);
    keyLight.position.set(16, 28, -20);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.1);
    rimLight.position.set(-14, 8, 16);
    scene.add(rimLight);

    // Highway ground + procedural lanes
    const roadGroup = new THREE.Group();
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.42,
      metalness: 0.18,
    });
    const roadPlane = new THREE.Mesh(new THREE.PlaneGeometry(18, 360), roadMat);
    roadPlane.rotation.x = -Math.PI / 2;
    roadPlane.position.z = -120;
    roadPlane.receiveShadow = true;
    roadGroup.add(roadPlane);

    // Coastal dark terrain outside road
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0x071224,
      roughness: 0.25,
      metalness: 0.7,
    });
    const oceanPlane = new THREE.Mesh(new THREE.PlaneGeometry(240, 360), oceanMat);
    oceanPlane.rotation.x = -Math.PI / 2;
    oceanPlane.position.set(0, -0.08, -120);
    roadGroup.add(oceanPlane);

    // Neon guardrails
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: 0x0284c7,
      emissiveIntensity: 0.7,
      roughness: 0.35,
    });
    const leftRail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.65, 360), railMat);
    leftRail.position.set(-9.1, 0.32, -120);
    const rightRail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.65, 360), railMat);
    rightRail.position.set(9.1, 0.32, -120);
    roadGroup.add(leftRail, rightRail);

    // Dashed lane markers (InstancedMesh)
    const dashGeo = new THREE.BoxGeometry(0.22, 0.03, 3.6);
    const dashMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.35,
    });
    const dashCount = 48;
    const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashCount);
    dashes.frustumCulled = false;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < dashCount; i++) {
      const laneX = i % 2 === 0 ? -3 : 3;
      const z = -Math.floor(i / 2) * 14;
      dummy.position.set(laneX, 0.02, z);
      dummy.updateMatrix();
      dashes.setMatrixAt(i, dummy.matrix);
    }
    dashes.instanceMatrix.needsUpdate = true;
    roadGroup.add(dashes);
    scene.add(roadGroup);

    // Roadside light poles (InstancedMesh)
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 5.5, 8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.3 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, 28);
    poles.frustumCulled = false;
    for (let i = 0; i < 28; i++) {
      const side = i % 2 === 0 ? -9.6 : 9.6;
      const z = -Math.floor(i / 2) * 24;
      dummy.position.set(side, 2.75, z);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    scene.add(poles);

    // Player Hypercar
    const playerCar = buildHypercarGroup(0x0ea5e9);
    playerCar.position.set(0, 0, 0);
    scene.add(playerCar);

    // Traffic & Boost pads pool
    const trafficColors = [0xe11d48, 0xf59e0b, 0x10b981, 0x6366f1];
    const trafficCars: { mesh: THREE.Group; laneX: number; speed: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const tCar = buildHypercarGroup(trafficColors[i % trafficColors.length]);
      const laneChoices = [-6, -2, 2, 6];
      const laneX = laneChoices[(i * 3) % laneChoices.length];
      tCar.position.set(laneX, 0, -45 - i * 34);
      scene.add(tCar);
      trafficCars.push({ mesh: tCar, laneX, speed: 24 + (i % 3) * 6 });
    }

    const boostGeo = new THREE.BoxGeometry(2.6, 0.05, 4.5);
    const boostMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.8,
    });
    const boostPads: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const pad = new THREE.Mesh(boostGeo, boostMat);
      pad.position.set((i - 1) * 4, 0.03, -55 - i * 65);
      scene.add(pad);
      boostPads.push(pad);
    }

    let playerX = 0;
    let speed = 36;
    let nitro = 100;
    let integrity = 100;
    let roadOffset = 0;
    let cameraMode = 0;
    let prevXBtn = false;
    let gameOver = false;
    let hudTimer = 0;

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const resetMatch = () => {
      playerX = 0;
      speed = 36;
      nitro = 100;
      integrity = 100;
      scoreRef.current = 0;
      gameOver = false;
      trafficCars.forEach((t, idx) => {
        const laneChoices = [-6, -2, 2, 6];
        t.laneX = laneChoices[idx % laneChoices.length];
        t.mesh.position.set(t.laneX, 0, -50 - idx * 34);
      });
    };

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);

      const p1 = inputsRef.current[1];
      const k = keysRef.current;

      // Steering from Smartphone LeftStick / D-pad or Keyboard
      let steer = 0;
      if (p1) {
        steer = p1.leftStick.x;
        if (Math.abs(steer) < 0.08) {
          if (p1.dpad.left) steer = -1;
          else if (p1.dpad.right) steer = 1;
        }
      }
      if (k['ArrowLeft'] || k['KeyA']) steer = -1;
      if (k['ArrowRight'] || k['KeyD']) steer = 1;

      const throttle = Boolean(p1?.buttons.r2 || p1?.dpad.up || k['ArrowUp'] || k['KeyW']);
      const brake = Boolean(p1?.buttons.l2 || p1?.buttons.b || p1?.dpad.down || k['ArrowDown'] || k['KeyS']);
      const useNitro = Boolean(p1?.buttons.a || p1?.buttons.move || k['Space'] || k['ShiftLeft']);
      const camBtn = Boolean(p1?.buttons.x || k['KeyC']);
      const restartBtn = Boolean(p1?.buttons.y || restartTriggerRef.current || k['KeyR']);

      if (camBtn && !prevXBtn) {
        cameraMode = (cameraMode + 1) % 2;
      }
      prevXBtn = camBtn;

      if (gameOver && restartBtn) {
        restartTriggerRef.current = false;
        resetMatch();
      }

      if (!gameOver) {
        let targetSpeed = 48;
        if (throttle) targetSpeed = 74;
        if (brake) targetSpeed = 24;

        let boosting = false;
        if (useNitro && nitro > 2) {
          targetSpeed = 104;
          nitro = Math.max(0, nitro - dt * 32);
          boosting = true;
        } else {
          nitro = Math.min(100, nitro + dt * 10);
        }

        speed = THREE.MathUtils.damp(speed, targetSpeed, 3.2, dt);
        playerX = THREE.MathUtils.clamp(playerX + steer * dt * 13.5, -7.4, 7.4);

        playerCar.position.x = playerX;
        playerCar.rotation.z = THREE.MathUtils.damp(playerCar.rotation.z, -steer * 0.14, 10, dt);
        playerCar.rotation.y = THREE.MathUtils.damp(playerCar.rotation.y, -steer * 0.1, 10, dt);

        // Scroll dashed markers & poles
        roadOffset = (roadOffset + speed * dt) % 28;
        for (let i = 0; i < dashCount; i++) {
          const laneX = i % 2 === 0 ? -3 : 3;
          const baseZ = -Math.floor(i / 2) * 14 + (roadOffset % 14);
          dummy.position.set(laneX, 0.02, baseZ + 12);
          dummy.updateMatrix();
          dashes.setMatrixAt(i, dummy.matrix);
        }
        dashes.instanceMatrix.needsUpdate = true;

        for (let i = 0; i < 28; i++) {
          const side = i % 2 === 0 ? -9.6 : 9.6;
          const z = -Math.floor(i / 2) * 24 + (roadOffset % 24);
          dummy.position.set(side, 2.75, z + 12);
          dummy.updateMatrix();
          poles.setMatrixAt(i, dummy.matrix);
        }
        poles.instanceMatrix.needsUpdate = true;

        // Move boost pads
        for (const pad of boostPads) {
          pad.position.z += speed * dt;
          if (pad.position.z > 14) {
            pad.position.z = -200 - Math.random() * 40;
            pad.position.x = (Math.floor(Math.random() * 3) - 1) * 4.2;
          }
          if (Math.abs(pad.position.z - playerCar.position.z) < 2.8 && Math.abs(pad.position.x - playerX) < 1.9) {
            nitro = Math.min(100, nitro + 28);
            speed = Math.min(115, speed + 18);
            scoreRef.current += 250;
            pad.position.z = -220;
            soundEngine.playScore();
            onTriggerHaptic(1, [20, 30, 20]);
          }
        }

        // Move traffic cars & check collisions
        for (const t of trafficCars) {
          t.mesh.position.z += (speed - t.speed) * dt;
          if (t.mesh.position.z > 18) {
            t.mesh.position.z = -210 - Math.random() * 60;
            const lanes = [-6, -2, 2, 6];
            t.laneX = lanes[Math.floor(Math.random() * lanes.length)];
            t.mesh.position.x = t.laneX;
            scoreRef.current += 100;
          }

          if (Math.abs(t.mesh.position.z - playerCar.position.z) < 3.7 && Math.abs(t.mesh.position.x - playerX) < 1.75) {
            t.mesh.position.z = -230;
            integrity = Math.max(0, integrity - 25);
            speed = Math.max(20, speed * 0.55);
            soundEngine.playImpact();
            onTriggerHaptic(1, [70, 40, 90]);
            if (integrity <= 0) {
              gameOver = true;
            }
          }
        }

        scoreRef.current += Math.round(speed * dt * (boosting ? 2.4 : 1.2));
      }

      // Dynamic camera chase + speed FOV widening
      const targetFov = 60 + (speed / 105) * 18;
      camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 4, dt);
      camera.updateProjectionMatrix();

      if (cameraMode === 0) {
        _vec3.set(playerX * 0.72, 3.25, 7.6);
        camera.position.lerp(_vec3, 1 - Math.exp(-8 * dt));
        camera.lookAt(playerX * 0.85, 0.9, -16);
      } else {
        _vec3.set(playerX, 1.35, -0.4);
        camera.position.lerp(_vec3, 1 - Math.exp(-14 * dt));
        camera.lookAt(playerX, 1.0, -30);
      }

      hudTimer += dt;
      if (hudTimer >= 0.08) {
        hudTimer = 0;
        setHud({
          speedKmh: Math.round(speed * 2.85),
          score: scoreRef.current,
          nitro: Math.round(nitro),
          integrity,
          gameOver,
        });
      }

      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    tick();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 1280;
      const h = container.clientHeight || 720;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, [graphicsQuality, inputsRef, onTriggerHaptic]);

  const finishAndExit = () => {
    const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    const p1Name = players[0]?.name || 'Jogador 1';
    onExitGame([{ name: p1Name, slot: 1, score: scoreRef.current }], durationSec);
  };

  return (
    <div className="relative w-full h-full bg-[#060A14] overflow-hidden select-none">
      <div ref={mountRef} className="w-full h-full" />

      {/* Top HUD */}
      <div className="absolute top-5 left-6 right-6 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-6 bg-black/55 border border-white/10 rounded-xl px-5 py-3">
          <div>
            <div className="text-xs text-slate-400">Velocidade</div>
            <div className="text-2xl font-bold font-mono-tabular text-sky-400">{hud.speedKmh} km/h</div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <div className="text-xs text-slate-400">Pontuação</div>
            <div className="text-2xl font-bold font-mono-tabular text-white">{hud.score.toLocaleString()}</div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div className="w-36">
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>Nitro</span>
              <span className="font-mono-tabular text-sky-300">{hud.nitro}%</span>
            </div>
            <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-sky-400 transition-all duration-75" style={{ width: `${hud.nitro}%` }} />
            </div>
          </div>
          <div className="w-36">
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>Integridade</span>
              <span className="font-mono-tabular text-emerald-300">{hud.integrity}%</span>
            </div>
            <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-75 ${hud.integrity > 40 ? 'bg-emerald-400' : 'bg-rose-500'}`}
                style={{ width: `${hud.integrity}%` }}
              />
            </div>
          </div>
        </div>

        <button
          onClick={finishAndExit}
          className="pointer-events-auto px-4 py-2.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-sm font-medium text-white transition-colors"
        >
          Encerrar Partida
        </button>
      </div>

      {/* Subtle Controls Hint */}
      <div className="absolute bottom-5 left-6 bg-black/55 border border-white/10 rounded-lg px-4 py-2 text-xs text-slate-300 pointer-events-none">
        Smartphone: Analógico Esq (Direção) · R2 (Acelerar) · A (Nitro) · X (Câmera) | Teclado: Setas / WASD · Espaço (Nitro)
      </div>

      {/* Game Over Modal */}
      {hud.gameOver && (
        <div className="absolute inset-0 bg-black/75 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0D1322] border border-white/15 rounded-2xl p-7 text-center">
            <h2 className="text-2xl font-bold text-white mb-2">Corrida Encerrada</h2>
            <p className="text-slate-400 text-sm mb-5">Pontuação final registrada no histórico PLAYLINK.</p>
            <div className="text-4xl font-bold font-mono-tabular text-sky-400 mb-6">{hud.score.toLocaleString()} pts</div>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => {
                  restartTriggerRef.current = true;
                }}
                className="px-5 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
              >
                Jogar Novamente (Y)
              </button>
              <button
                onClick={finishAndExit}
                className="px-5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-medium text-sm transition-colors"
              >
                Voltar à Biblioteca
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
