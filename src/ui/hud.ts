export interface HudCallbacks {
  isTouchMode?: boolean;
  onToggleAudio: () => Promise<boolean>;
  onCapture: () => void;
  onHiddenChange?: (hidden: boolean) => void;
}

export interface HudController {
  setPointerLocked: (locked: boolean) => void;
  setAudioActive: (active: boolean) => void;
  setMode: (mode: 'walk' | 'fly') => void;
  showSpeed: (speed: number) => void;
  setSprinting: (sprinting: boolean, effectiveSpeed: number) => void;
  toggleHidden: () => void;
  dispose: () => void;
}

const UNLOCKED_HINT = '点击画面进入自由视角 · WASD 漫步 · Shift 加速 · Space/Ctrl/C 飞翔/降落 · M 音乐 · H 隐匿';
const LOCKED_HINT = '自由视角中 · Shift 加速 · Space 起飞 / Ctrl 落地 · M 音乐 · H 隐匿 · ESC 释放 · R 重置';
const TOUCH_HINT = '左侧摇杆漫步/推满冲刺 · 右侧滑屏转动视角 · 右下键升降 · 单指轻触泛起涟漪';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}

export function createHud(
  root: HTMLElement,
  callbacks: HudCallbacks
): HudController {
  const isTouchMode = Boolean(callbacks.isTouchMode);
  root.classList.toggle('is-touch', isTouchMode);

  root.innerHTML = `
    <div class="hud-layer" id="hud-layer">
      <header class="hud-top">
        <div class="brand-badge">
          <span class="brand-dot"></span>
          <div class="brand-text">
            <div class="brand-title">漂泊的终点</div>
            <div class="brand-sub">END OF WANDERING · BLACK SHORES</div>
          </div>
        </div>
        <div class="hud-actions">
          <button class="icon-btn" id="btn-audio" title="音乐与声景：繁星、新生，与你 Astrum Unicum (M)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
              <path d="M11 5L6 9H3v6h3l5 4V5z"/>
              <path d="M15.5 8.5a5 5 0 0 1 0 7" stroke-linecap="round"/>
              <path d="M18.5 6a8.5 8.5 0 0 1 0 12" stroke-linecap="round"/>
            </svg>
            <span>音乐</span>
          </button>
          <button class="icon-btn" id="btn-capture" title="高清截图 (P)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
              <rect x="3" y="6" width="18" height="13" rx="2.5"/>
              <circle cx="12" cy="12.5" r="3.2"/>
              <path d="M8 6l1.5-2h5L16 6"/>
            </svg>
            <span>截图</span>
          </button>
          <button class="icon-btn" id="btn-hide" title="隐藏界面 (H / F1)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
              <path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z"/>
              <circle cx="12" cy="12" r="2.5"/>
            </svg>
            <span>隐匿 (H)</span>
          </button>
        </div>
      </header>

      <div class="hud-bottom">
        <div class="speed-pill" id="speed-pill"></div>
        <div class="hint-pill" id="hint-pill">${isTouchMode ? TOUCH_HINT : UNLOCKED_HINT}</div>
      </div>
    </div>
    <button class="restore-hud-btn ${isTouchMode ? 'is-touch' : ''}" id="btn-restore-hud" title="显示界面 (H / F1)">显示界面</button>
  `;

  const layer = root.querySelector('#hud-layer') as HTMLElement;
  const restoreBtn = root.querySelector('#btn-restore-hud') as HTMLButtonElement;
  const btnAudio = root.querySelector('#btn-audio') as HTMLButtonElement;
  const btnCapture = root.querySelector('#btn-capture') as HTMLButtonElement;
  const btnHide = root.querySelector('#btn-hide') as HTMLButtonElement;
  const hintPill = root.querySelector('#hint-pill') as HTMLElement;
  const speedPill = root.querySelector('#speed-pill') as HTMLElement;

  let hidden = false;
  let pointerLocked = false;
  let sprintingActive = false;
  let currentMode: 'walk' | 'fly' = 'walk';
  let hintTimer: number | null = null;
  let speedTimer: number | null = null;

  if (isTouchMode) {
    hintTimer = window.setTimeout(() => {
      hintPill.classList.add('is-faded');
      hintTimer = null;
    }, 4200);
  }

  const syncVisibility = () => {
    layer.classList.toggle('is-hidden', hidden);
    restoreBtn.classList.toggle('is-visible', hidden && !pointerLocked);
    callbacks.onHiddenChange?.(hidden);
  };

  const setPointerLocked = (locked: boolean) => {
    pointerLocked = locked;
    syncVisibility();
    if (isTouchMode) return;
    if (hintTimer !== null) {
      window.clearTimeout(hintTimer);
      hintTimer = null;
    }
    if (locked) {
      hintPill.textContent = LOCKED_HINT;
      hintPill.classList.remove('is-faded');
      hintTimer = window.setTimeout(() => {
        hintPill.classList.add('is-faded');
        hintTimer = null;
      }, 2800);
    } else {
      hintPill.textContent = UNLOCKED_HINT;
      hintPill.classList.remove('is-faded');
    }
  };

  const setAudioActive = (active: boolean) => {
    btnAudio.classList.toggle('is-active', active);
  };

  const showTransientPill = (text: string, durationMs = 1300) => {
    if (sprintingActive) return;
    speedPill.classList.remove('is-sprint');
    speedPill.textContent = text;
    speedPill.classList.add('is-visible');
    if (speedTimer !== null) {
      window.clearTimeout(speedTimer);
    }
    speedTimer = window.setTimeout(() => {
      speedPill.classList.remove('is-visible');
      speedTimer = null;
    }, durationMs);
  };

  const setMode = (mode: 'walk' | 'fly') => {
    if (mode === currentMode) return;
    currentMode = mode;
    showTransientPill(mode === 'fly' ? '自由飞翔模式' : '地面漫步模式', 1200);
  };

  const showSpeed = (speed: number) => {
    showTransientPill(`基础移速 ${speed.toFixed(1)} m/s`, 1500);
  };

  const setSprinting = (sprinting: boolean, effectiveSpeed: number) => {
    sprintingActive = sprinting;
    if (speedTimer !== null) {
      window.clearTimeout(speedTimer);
      speedTimer = null;
    }
    if (sprinting) {
      const label = currentMode === 'walk' ? '疾跑漫步' : '高速飞翔';
      speedPill.textContent = `${label} · ${effectiveSpeed.toFixed(1)} m/s`;
      speedPill.classList.add('is-visible', 'is-sprint');
    } else {
      speedPill.classList.remove('is-sprint');
      speedTimer = window.setTimeout(() => {
        speedPill.classList.remove('is-visible');
        speedTimer = null;
      }, 700);
    }
  };

  const toggleHidden = () => {
    hidden = !hidden;
    syncVisibility();
  };

  const triggerAudioToggle = async () => {
    btnAudio.blur();
    const playing = await callbacks.onToggleAudio();
    setAudioActive(playing);
  };

  btnAudio.addEventListener('click', () => {
    void triggerAudioToggle();
  });

  btnCapture.addEventListener('click', () => {
    btnCapture.blur();
    callbacks.onCapture();
  });

  btnHide.addEventListener('click', () => {
    btnHide.blur();
    toggleHidden();
  });

  restoreBtn.addEventListener('click', () => {
    restoreBtn.blur();
    toggleHidden();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target) || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyH' || e.code === 'F1') {
      if (e.code === 'F1') e.preventDefault();
      toggleHidden();
    } else if (e.code === 'KeyP') {
      callbacks.onCapture();
    } else if (e.code === 'KeyM') {
      void triggerAudioToggle();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  return {
    setPointerLocked,
    setAudioActive,
    setMode,
    showSpeed,
    setSprinting,
    toggleHidden,
    dispose() {
      if (hintTimer !== null) window.clearTimeout(hintTimer);
      if (speedTimer !== null) window.clearTimeout(speedTimer);
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}
