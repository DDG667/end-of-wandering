import * as THREE from 'three';
import type { RockCollider } from '../scene/terrain';

export type WalkSurface = 'water' | 'stone' | 'grass';

export interface FreeCameraOptions {
  initialPosition: [number, number, number];
  initialTarget: [number, number, number];
  minY?: number;
  maxY?: number;
  maxRadius?: number;
  baseSpeed?: number;
  sprintMultiplier?: number;
  sprintFovBoost?: number;
  waterY?: number;
  eyeHeight?: number;
  colliders?: RockCollider[];
  getTerrainY?: (x: number, z: number) => number;
  getMinY?: (x: number, z: number) => number;
  onLockChange?: (locked: boolean) => void;
  onSpeedChange?: (speed: number) => void;
  onSprintChange?: (sprinting: boolean, effectiveSpeed: number) => void;
  onModeChange?: (mode: 'walk' | 'fly') => void;
  onFootstep?: (surface: WalkSurface, sprinting: boolean, x: number, z: number) => void;
}

export interface FreeCameraController {
  update: (dt: number) => void;
  reset: () => void;
  isLocked: () => boolean;
  isGrounded: () => boolean;
  isSprinting: () => boolean;
  getSprintBlend: () => number;
  getSpeed: () => number;
  getCurrentSpeed: () => number;
  setVirtualMove: (forward: number, right: number, sprint: boolean) => void;
  setVirtualVertical: (upDown: number) => void;
  applyLookDelta: (dx: number, dy: number) => void;
  dispose: () => void;
}

const MAX_PITCH = Math.PI * 0.485;
const MIN_SPEED = 2.0;
const MAX_SPEED = 36.0;
const PLAYER_RADIUS = 0.55;
const STEP_UP_MAX = 0.72;
const MIN_AIR_CLEARANCE = 0.48;

const PREVENT_CODES = new Set([
  'Space',
  'ControlLeft',
  'ControlRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function clampPitch(value: number): number {
  return THREE.MathUtils.clamp(value, -MAX_PITCH, MAX_PITCH);
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}

export function createFreeCameraController(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  options: FreeCameraOptions
): FreeCameraController {
  const minY = options.minY ?? 0.35;
  const maxY = options.maxY ?? 140.0;
  const maxRadius = options.maxRadius ?? Infinity;
  const waterY = options.waterY ?? 0.0;
  const eyeHeight = options.eyeHeight ?? 1.62;
  const colliders = options.colliders ?? [];
  let baseSpeed = options.baseSpeed ?? 7.5;
  const sprintMultiplier = options.sprintMultiplier ?? 2.8;
  const sprintFovBoost = options.sprintFovBoost ?? 6.5;
  const baseFov = camera.fov;

  camera.rotation.order = 'YXZ';
  camera.position.set(...options.initialPosition);
  camera.lookAt(...options.initialTarget);

  const initialEuler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  const initialYaw = initialEuler.y;
  const initialPitch = clampPitch(initialEuler.x);

  let yaw = initialYaw;
  let pitch = initialPitch;
  let roll = 0;

  const basePos = new THREE.Vector3(...options.initialPosition);
  const velocity = new THREE.Vector3();
  const targetVelocity = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const horizMove = new THREE.Vector3();

  const evaluateSupport = (
    x: number,
    z: number,
    feetY: number
  ): { supportY: number; surface: WalkSurface } => {
    const terrainY = options.getTerrainY
      ? options.getTerrainY(x, z)
      : options.getMinY
        ? options.getMinY(x, z) - MIN_AIR_CLEARANCE
        : minY - MIN_AIR_CLEARANCE;

    let supportY = Math.max(waterY, terrainY);
    let surface: WalkSurface = terrainY < waterY + 0.03 ? 'water' : 'grass';

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const maxR = c.radius + 0.22;
      const dx = x - c.x;
      const dz = z - c.z;
      if (dx * dx + dz * dz >= maxR * maxR || c.topY > feetY + STEP_UP_MAX) continue;
      if (
        c.halfW !== undefined &&
        c.halfD !== undefined &&
        c.axX !== undefined &&
        c.axZ !== undefined &&
        c.azX !== undefined &&
        c.azZ !== undefined
      ) {
        const lx = dx * c.axX + dz * c.axZ;
        const lz = dx * c.azX + dz * c.azZ;
        if (Math.abs(lx) > c.halfW + 0.25 || Math.abs(lz) > c.halfD + 0.25) continue;
      }
      if (c.topY > supportY - 0.03) {
        supportY = Math.max(supportY, c.topY);
        surface = 'stone';
      }
    }
    return { supportY, surface };
  };

  const resolveSolidCollisions = (feetY: number, eyeY: number) => {
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const baseWallY = c.baseY ?? -1.5;

        if (
          c.halfW !== undefined &&
          c.halfD !== undefined &&
          c.axX !== undefined &&
          c.axZ !== undefined &&
          c.azX !== undefined &&
          c.azZ !== undefined
        ) {
          const dx = basePos.x - c.x;
          const dz = basePos.z - c.z;
          const broadR = c.radius + PLAYER_RADIUS + 0.35;
          if (dx * dx + dz * dz >= broadR * broadR) continue;

          const lx = dx * c.axX + dz * c.axZ;
          const lz = dx * c.azX + dz * c.azZ;

          if (
            !grounded &&
            baseWallY > eyeY - 0.15 &&
            baseWallY <= eyeY + 0.48 &&
            Math.abs(lx) <= c.halfW + 0.35 &&
            Math.abs(lz) <= c.halfD + 0.35
          ) {
            basePos.y = Math.min(basePos.y, baseWallY - 0.48);
            if (velocity.y > 0) velocity.y = 0;
          }

          if (c.topY <= feetY + STEP_UP_MAX || baseWallY > eyeY + 0.35) continue;

          const margin = PLAYER_RADIUS + 0.20;
          const clx = Math.max(-c.halfW, Math.min(c.halfW, lx));
          const clz = Math.max(-c.halfD, Math.min(c.halfD, lz));
          const offX = lx - clx;
          const offZ = lz - clz;
          const dSq = offX * offX + offZ * offZ;
          if (dSq >= margin * margin) continue;

          let lnx = 0;
          let lnz = 0;
          let pushDist = 0;
          if (dSq > 1e-8) {
            const d = Math.sqrt(dSq);
            lnx = offX / d;
            lnz = offZ / d;
            pushDist = margin - d;
          } else {
            const penX = c.halfW - Math.abs(lx);
            const penZ = c.halfD - Math.abs(lz);
            if (penX < penZ) {
              lnx = lx >= 0 ? 1 : -1;
              pushDist = penX + margin;
            } else {
              lnz = lz >= 0 ? 1 : -1;
              pushDist = penZ + margin;
            }
          }

          const nx = lnx * c.axX + lnz * c.azX;
          const nz = lnx * c.axZ + lnz * c.azZ;
          basePos.x += nx * pushDist;
          basePos.z += nz * pushDist;

          const vn = velocity.x * nx + velocity.z * nz;
          if (vn < 0) {
            velocity.x -= nx * vn;
            velocity.z -= nz * vn;
          }
          continue;
        }

        if (c.topY <= feetY + STEP_UP_MAX) continue;
        if (baseWallY > eyeY + 0.35) continue;

        const dx = basePos.x - c.x;
        const dz = basePos.z - c.z;
        const minDist = c.radius + PLAYER_RADIUS;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const nx = dist > 1e-4 ? dx / dist : 1.0;
          const nz = dist > 1e-4 ? dz / dist : 0.0;
          basePos.x = c.x + nx * minDist;
          basePos.z = c.z + nz * minDist;

          const vn = velocity.x * nx + velocity.z * nz;
          if (vn < 0) {
            velocity.x -= nx * vn;
            velocity.z -= nz * vn;
          }
        }
      }
    }
  };

  const initSupport = evaluateSupport(basePos.x, basePos.z, basePos.y - eyeHeight);
  let grounded = basePos.y <= initSupport.supportY + eyeHeight + 0.45;
  if (grounded) {
    basePos.y = Math.max(basePos.y, initSupport.supportY + eyeHeight);
  }
  camera.position.copy(basePos);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');

  const pressed = new Set<string>();
  let shiftHeld = false;
  let sprintingNow = false;
  let sprintBlend = 0;
  let walkPhase = 0;
  let bobBlend = 0;
  let landingDip = 0;

  let virtualFwd = 0;
  let virtualRight = 0;
  let virtualUp = 0;
  let virtualSprint = false;

  let dragging = false;
  let downButton = -1;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastX = 0;
  let lastY = 0;

  const isLocked = () => document.pointerLockElement === domElement;

  const requestLock = () => {
    if (isLocked() || typeof domElement.requestPointerLock !== 'function') return;
    try {
      const maybePromise = domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {
      // Ignore pointer lock rejection when blocked by browser policy
    }
  };

  const reset = () => {
    basePos.set(...options.initialPosition);
    const s = evaluateSupport(basePos.x, basePos.z, basePos.y - eyeHeight);
    grounded = basePos.y <= s.supportY + eyeHeight + 0.45;
    if (grounded) {
      basePos.y = Math.max(basePos.y, s.supportY + eyeHeight);
    }
    camera.position.copy(basePos);
    yaw = initialYaw;
    pitch = initialPitch;
    roll = 0;
    velocity.set(0, 0, 0);
    sprintBlend = 0;
    walkPhase = 0;
    bobBlend = 0;
    landingDip = 0;
    if (sprintingNow) {
      sprintingNow = false;
      options.onSprintChange?.(false, baseSpeed);
    }
    options.onModeChange?.(grounded ? 'walk' : 'fly');
    if (Math.abs(camera.fov - baseFov) > 0.005) {
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
    }
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (isLocked()) return;
    if (e.button !== 0 && e.button !== 2) return;
    dragging = true;
    downButton = e.button;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    shiftHeld = e.shiftKey;
    if (isLocked()) {
      const mx = THREE.MathUtils.clamp(e.movementX, -120, 120);
      const my = THREE.MathUtils.clamp(e.movementY, -120, 120);
      yaw -= mx * 0.0022;
      pitch = clampPitch(pitch - my * 0.0022);
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.0032;
    pitch = clampPitch(pitch - dy * 0.0032);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (!dragging) return;
    const moved = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
    const shouldLock = downButton === 0 && moved <= 5 && e.target === domElement;
    dragging = false;
    downButton = -1;
    if (shouldLock) {
      requestLock();
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  const onPointerLockChange = () => {
    const locked = isLocked();
    domElement.classList.toggle('is-locked', locked);
    dragging = false;
    downButton = -1;
    options.onLockChange?.(locked);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    shiftHeld = e.shiftKey || e.code === 'ShiftLeft' || e.code === 'ShiftRight';

    if (
      PREVENT_CODES.has(e.code) ||
      (e.ctrlKey && (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD'))
    ) {
      e.preventDefault();
    }

    if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
      reset();
      return;
    }

    pressed.add(e.code);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    shiftHeld = e.shiftKey && e.code !== 'ShiftLeft' && e.code !== 'ShiftRight';
    pressed.delete(e.code);
  };

  const clearInputs = () => {
    pressed.clear();
    shiftHeld = false;
    dragging = false;
    downButton = -1;
    virtualFwd = 0;
    virtualRight = 0;
    virtualUp = 0;
  };

  const onVisibilityChange = () => {
    if (document.hidden) clearInputs();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.deltaY === 0) return;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    baseSpeed = THREE.MathUtils.clamp(baseSpeed * factor, MIN_SPEED, MAX_SPEED);
    options.onSpeedChange?.(baseSpeed);
    if (sprintingNow) {
      const mult = grounded ? 1.65 : sprintMultiplier;
      options.onSprintChange?.(true, baseSpeed * mult);
    }
  };

  domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('contextmenu', onContextMenu);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('pointerlockchange', onPointerLockChange);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInputs);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    update(dt: number) {
      const keyFwd =
        (pressed.has('KeyW') || pressed.has('ArrowUp') ? 1 : 0) -
        (pressed.has('KeyS') || pressed.has('ArrowDown') ? 1 : 0);
      const keyRight =
        (pressed.has('KeyD') || pressed.has('ArrowRight') ? 1 : 0) -
        (pressed.has('KeyA') || pressed.has('ArrowLeft') ? 1 : 0);
      const keyUp =
        (pressed.has('Space') ? 1 : 0) -
        (pressed.has('ControlLeft') || pressed.has('ControlRight') || pressed.has('KeyC') ? 1 : 0);

      const fwdInput = THREE.MathUtils.clamp(keyFwd + virtualFwd, -1, 1);
      const rightInput = THREE.MathUtils.clamp(keyRight + virtualRight, -1, 1);
      const upInput = THREE.MathUtils.clamp(keyUp + virtualUp, -1, 1);

      forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      right.set(Math.cos(yaw), 0, -Math.sin(yaw));

      horizMove.set(0, 0, 0);
      horizMove.addScaledVector(forward, fwdInput);
      horizMove.addScaledVector(right, rightInput);
      if (horizMove.lengthSq() > 1) {
        horizMove.normalize();
      }

      const shiftActive =
        pressed.has('ShiftLeft') || pressed.has('ShiftRight') || shiftHeld || virtualSprint;
      const hasMoveInput = Math.abs(fwdInput) > 0.04 || Math.abs(rightInput) > 0.04 || Math.abs(upInput) > 0.04;
      const nextSprinting = shiftActive && hasMoveInput;

      // Takeoff cleanly when Space / Ascend is held while grounded
      if (grounded && upInput > 0.1) {
        grounded = false;
        velocity.y = Math.max(velocity.y, baseSpeed * 0.72);
        options.onModeChange?.('fly');
      }

      const activeSpeed = grounded
        ? baseSpeed * (shiftActive ? 1.65 : 0.72)
        : baseSpeed * (shiftActive ? sprintMultiplier : 1.0);

      if (nextSprinting !== sprintingNow) {
        sprintingNow = nextSprinting;
        options.onSprintChange?.(sprintingNow, sprintingNow ? activeSpeed : baseSpeed);
      }

      targetVelocity.copy(horizMove).multiplyScalar(activeSpeed);
      targetVelocity.y = grounded ? 0 : upInput * activeSpeed * 0.85;

      const dampingRate = grounded ? (shiftActive ? 15.5 : 12.5) : shiftActive ? 13.5 : 10.5;
      const damping = 1 - Math.exp(-dampingRate * dt);
      velocity.lerp(targetVelocity, damping);

      basePos.x += velocity.x * dt;
      basePos.z += velocity.z * dt;
      if (!grounded) {
        basePos.y += velocity.y * dt;
      }

      const feetY = basePos.y - (grounded ? eyeHeight : MIN_AIR_CLEARANCE);
      resolveSolidCollisions(feetY, basePos.y);

      if (Number.isFinite(maxRadius) && maxRadius > 0) {
        const radius = Math.hypot(basePos.x, basePos.z);
        if (radius > maxRadius) {
          const scale = maxRadius / radius;
          basePos.x *= scale;
          basePos.z *= scale;
        }
      }

      const postSupport = evaluateSupport(basePos.x, basePos.z, feetY);
      if (grounded) {
        const targetEyeY = Math.max(minY, postSupport.supportY + eyeHeight);
        const yRate = targetEyeY > basePos.y ? 16.0 : 11.0;
        basePos.y += (targetEyeY - basePos.y) * (1 - Math.exp(-yRate * dt));
      } else {
        const minEyeY = Math.max(minY, postSupport.supportY + MIN_AIR_CLEARANCE);
        basePos.y = THREE.MathUtils.clamp(basePos.y, minEyeY, maxY);

        if (upInput < -0.1 && basePos.y <= postSupport.supportY + eyeHeight + 0.14) {
          grounded = true;
          basePos.y = Math.max(minY, postSupport.supportY + eyeHeight);
          velocity.y = 0;
          landingDip = -0.11;
          options.onFootstep?.(postSupport.surface, sprintingNow, basePos.x, basePos.z);
          options.onModeChange?.('walk');
        }
      }

      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      const prevPhase = walkPhase;
      const bobTarget = grounded && horizSpeed > 0.28 ? Math.min(1, horizSpeed / 2.8) : 0;
      bobBlend += (bobTarget - bobBlend) * (1 - Math.exp(-10.5 * dt));

      if (grounded && horizSpeed > 0.25) {
        walkPhase += horizSpeed * dt * (sprintingNow ? 1.55 : 2.05);
        if (Math.floor(walkPhase / Math.PI) !== Math.floor(prevPhase / Math.PI)) {
          options.onFootstep?.(postSupport.surface, sprintingNow, basePos.x, basePos.z);
        }
      }

      landingDip *= Math.exp(-10.5 * dt);
      if (Math.abs(landingDip) < 0.0005) landingDip = 0;

      const ampY = (sprintingNow ? 0.072 : 0.040) * bobBlend;
      const ampX = (sprintingNow ? 0.036 : 0.020) * bobBlend;
      const bobY = Math.abs(Math.sin(walkPhase)) * ampY + landingDip;
      const bobSide = Math.cos(walkPhase) * ampX;

      camera.position.set(
        basePos.x + right.x * bobSide,
        basePos.y + bobY,
        basePos.z + right.z * bobSide
      );

      sprintBlend += ((sprintingNow ? 1 : 0) - sprintBlend) * (1 - Math.exp(-8.5 * dt));
      if (sprintBlend < 0.001 && !sprintingNow) sprintBlend = 0;
      const targetFov = baseFov + sprintFovBoost * sprintBlend;
      if (Math.abs(camera.fov - targetFov) > 0.005) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }

      const targetRoll = grounded
        ? -rightInput * 0.014 + Math.cos(walkPhase) * 0.0055 * bobBlend
        : -rightInput * 0.010;
      roll += (targetRoll - roll) * (1 - Math.exp(-10.0 * dt));
      camera.rotation.set(pitch, yaw, roll, 'YXZ');
    },
    reset,
    isLocked,
    isGrounded: () => grounded,
    isSprinting: () => sprintingNow,
    getSprintBlend: () => sprintBlend,
    getSpeed: () => baseSpeed,
    getCurrentSpeed: () => velocity.length(),
    setVirtualMove(fwd: number, rt: number, sprint: boolean) {
      virtualFwd = THREE.MathUtils.clamp(fwd, -1, 1);
      virtualRight = THREE.MathUtils.clamp(rt, -1, 1);
      virtualSprint = sprint;
    },
    setVirtualVertical(upDown: number) {
      virtualUp = THREE.MathUtils.clamp(upDown, -1, 1);
    },
    applyLookDelta(dx: number, dy: number) {
      yaw -= dx * 0.0044;
      pitch = clampPitch(pitch - dy * 0.0044);
    },
    dispose() {
      domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      domElement.removeEventListener('contextmenu', onContextMenu);
      domElement.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearInputs);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
