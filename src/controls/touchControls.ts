import type { FreeCameraController } from './freeCamera';

export interface TouchControlsOptions {
  hudRoot: HTMLElement;
  canvas: HTMLCanvasElement;
  freeCam: FreeCameraController;
  onTapRipple: (clientX: number, clientY: number) => void;
  onFirstInteraction: () => void;
}

export interface TouchControlsHandle {
  isTouchMode: boolean;
  setHidden: (hidden: boolean) => void;
  dispose: () => void;
}

export function detectTouchEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get('touch') === '1') return true;
  if (params.get('touch') === '0') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

export function createTouchControls(options: TouchControlsOptions): TouchControlsHandle {
  const isTouchMode = detectTouchEnvironment();
  if (!isTouchMode) {
    return {
      isTouchMode: false,
      setHidden: () => {},
      dispose: () => {},
    };
  }

  const { hudRoot, canvas, freeCam, onTapRipple, onFirstInteraction } = options;

  const container = document.createElement('div');
  container.className = 'touch-controls';
  container.id = 'touch-controls';
  container.innerHTML = `
    <div class="joy-base" id="joy-base" aria-label="移动摇杆">
      <span class="joy-tick joy-tick-n"></span>
      <span class="joy-tick joy-tick-s"></span>
      <span class="joy-tick joy-tick-w"></span>
      <span class="joy-tick joy-tick-e"></span>
      <div class="joy-knob" id="joy-knob"></div>
    </div>
    <div class="touch-actions">
      <button class="touch-btn touch-sprint-btn" id="touch-sprint" type="button" aria-label="冲刺切换">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <path d="M13 3L4 14h7l-1 7 9-11h-7l1-7z" stroke-linejoin="round"/>
        </svg>
        <span>冲刺</span>
      </button>
      <div class="touch-vert-col">
        <button class="touch-btn" id="touch-ascend" type="button" aria-label="上升">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 19V5M6 11l6-6 6 6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>上升</span>
        </button>
        <button class="touch-btn" id="touch-descend" type="button" aria-label="下降">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 5v14M6 13l6 6 6-6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>下降</span>
        </button>
      </div>
    </div>
  `;
  hudRoot.appendChild(container);

  const joyBase = container.querySelector('#joy-base') as HTMLElement;
  const joyKnob = container.querySelector('#joy-knob') as HTMLElement;
  const btnSprint = container.querySelector('#touch-sprint') as HTMLButtonElement;
  const btnAscend = container.querySelector('#touch-ascend') as HTMLButtonElement;
  const btnDescend = container.querySelector('#touch-descend') as HTMLButtonElement;

  let joyPointerId: number | null = null;
  let joyCenterX = 0;
  let joyCenterY = 0;
  let joyMaxR = 44;
  let joyFwd = 0;
  let joyRight = 0;
  let joyEdgeSprint = false;
  let sprintToggled = false;

  let lookPointerId: number | null = null;
  let lookLastX = 0;
  let lookLastY = 0;
  let lookStartX = 0;
  let lookStartY = 0;
  let lookDownAt = 0;

  let ascendHeld = false;
  let descendHeld = false;

  const syncVirtualMove = () => {
    const activeSprint = sprintToggled || joyEdgeSprint;
    freeCam.setVirtualMove(joyFwd, joyRight, activeSprint);
    joyBase.classList.toggle('is-sprint', activeSprint && (Math.abs(joyFwd) > 0.05 || Math.abs(joyRight) > 0.05));
    btnSprint.classList.toggle('is-active', sprintToggled);
  };

  const syncVertical = () => {
    const v = (ascendHeld ? 1 : 0) - (descendHeld ? 1 : 0);
    freeCam.setVirtualVertical(v);
    btnAscend.classList.toggle('is-active', ascendHeld);
    btnDescend.classList.toggle('is-active', descendHeld);
  };

  const updateJoystickFromPoint = (clientX: number, clientY: number) => {
    const dx = clientX - joyCenterX;
    const dy = clientY - joyCenterY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, joyMaxR);
    const ratio = clamped / Math.max(joyMaxR, 1);

    const nx = dist > 1e-3 ? dx / dist : 0;
    const ny = dist > 1e-3 ? dy / dist : 0;

    joyKnob.style.transform = `translate3d(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px, 0)`;

    if (ratio < 0.08) {
      joyFwd = 0;
      joyRight = 0;
      joyEdgeSprint = false;
    } else {
      const scaled = (ratio - 0.08) / 0.92;
      joyRight = nx * scaled;
      joyFwd = -ny * scaled;
      joyEdgeSprint = ratio > 0.84;
    }
    syncVirtualMove();
  };

  const resetJoystick = () => {
    joyPointerId = null;
    joyFwd = 0;
    joyRight = 0;
    joyEdgeSprint = false;
    joyBase.classList.remove('is-active', 'is-sprint');
    joyKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    syncVirtualMove();
  };

  const onJoyDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onFirstInteraction();
    if (joyPointerId !== null) return;
    joyPointerId = e.pointerId;
    const rect = joyBase.getBoundingClientRect();
    joyCenterX = rect.left + rect.width * 0.5;
    joyCenterY = rect.top + rect.height * 0.5;
    joyMaxR = Math.max(30, rect.width * 0.36);
    joyBase.classList.add('is-active');
    try {
      joyBase.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    updateJoystickFromPoint(e.clientX, e.clientY);
  };

  const onJoyMove = (e: PointerEvent) => {
    if (e.pointerId !== joyPointerId) return;
    e.preventDefault();
    updateJoystickFromPoint(e.clientX, e.clientY);
  };

  const onJoyUp = (e: PointerEvent) => {
    if (e.pointerId !== joyPointerId) return;
    resetJoystick();
  };

  joyBase.addEventListener('pointerdown', onJoyDown);
  joyBase.addEventListener('pointermove', onJoyMove);
  joyBase.addEventListener('pointerup', onJoyUp);
  joyBase.addEventListener('pointercancel', onJoyUp);

  const onSprintClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    onFirstInteraction();
    sprintToggled = !sprintToggled;
    syncVirtualMove();
  };
  btnSprint.addEventListener('click', onSprintClick);

  const bindHoldBtn = (btn: HTMLButtonElement, onHold: (held: boolean) => void) => {
    let heldPid: number | null = null;
    const down = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onFirstInteraction();
      heldPid = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors
      }
      onHold(true);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== heldPid) return;
      heldPid = null;
      onHold(false);
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    return () => {
      btn.removeEventListener('pointerdown', down);
      btn.removeEventListener('pointerup', up);
      btn.removeEventListener('pointercancel', up);
    };
  };

  const unbindAscend = bindHoldBtn(btnAscend, (held) => {
    ascendHeld = held;
    syncVertical();
  });
  const unbindDescend = bindHoldBtn(btnDescend, (held) => {
    descendHeld = held;
    syncVertical();
  });

  // Multi-touch camera look on canvas (accepts touch even alongside active left joystick)
  const onCanvasDown = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    onFirstInteraction();
    if (lookPointerId !== null) return;
    lookPointerId = e.pointerId;
    lookLastX = e.clientX;
    lookLastY = e.clientY;
    lookStartX = e.clientX;
    lookStartY = e.clientY;
    lookDownAt = performance.now();
  };

  const onCanvasMove = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || e.pointerId !== lookPointerId) return;
    const dx = e.clientX - lookLastX;
    const dy = e.clientY - lookLastY;
    lookLastX = e.clientX;
    lookLastY = e.clientY;
    freeCam.applyLookDelta(dx, dy);
  };

  const onCanvasUp = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || e.pointerId !== lookPointerId) return;
    const moved = Math.hypot(e.clientX - lookStartX, e.clientY - lookStartY);
    const dtMs = performance.now() - lookDownAt;
    lookPointerId = null;
    if (moved <= 8 && dtMs < 280) {
      onTapRipple(e.clientX, e.clientY);
    }
  };

  canvas.addEventListener('pointerdown', onCanvasDown);
  window.addEventListener('pointermove', onCanvasMove);
  window.addEventListener('pointerup', onCanvasUp);
  window.addEventListener('pointercancel', onCanvasUp);

  return {
    isTouchMode: true,
    setHidden(hidden: boolean) {
      container.classList.toggle('is-hidden', hidden);
    },
    dispose() {
      joyBase.removeEventListener('pointerdown', onJoyDown);
      joyBase.removeEventListener('pointermove', onJoyMove);
      joyBase.removeEventListener('pointerup', onJoyUp);
      joyBase.removeEventListener('pointercancel', onJoyUp);
      btnSprint.removeEventListener('click', onSprintClick);
      unbindAscend();
      unbindDescend();
      canvas.removeEventListener('pointerdown', onCanvasDown);
      window.removeEventListener('pointermove', onCanvasMove);
      window.removeEventListener('pointerup', onCanvasUp);
      window.removeEventListener('pointercancel', onCanvasUp);
      container.remove();
    },
  };
}
