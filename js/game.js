// Main game controller: loop, input, configurable keybinds, HUD, and state machine

import {
  BIND_ACTIONS,
  DIFFICULTY_META,
  PLAYER_ROD_IDS,
  TABLE,
  cloneDefaults,
  createRods,
  formatBinding,
  loadSettings,
  saveSettings,
} from './config.js';
import { sound } from './audio.js';
import {
  cancelRodCharge,
  createBall,
  launchKickoffBall,
  releaseRodShot,
  resetBallCenter,
  shakeTableBall,
  stepPhysics,
  stepRodAngles,
  updateBallTrail,
} from './physics.js';
import { FoosballAI } from './ai.js';
import { BiliardinoRenderer } from './renderer.js';

class BiliardinoGame {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.renderer = new BiliardinoRenderer(this.canvas);
    this.ai = new FoosballAI();

    this.settings = loadSettings();
    sound.setEnabled(this.settings.sound);

    this.rods = createRods();
    this.ball = createBall();
    resetBallCenter(this.ball, 1);

    // Player controls 4 Blue rods (index 0..3 into PLAYER_ROD_IDS)
    this.activePlayerSlot = 2; // starts on Centrocampo
    this._syncRaisedRods();
    this.chargingRodId = -1;
    this.shootInputHeld = false;
    this.backShootInputHeld = false;
    this.secondUpHeld = false;
    this.secondDownHeld = false;
    this.stopHeld = false;
    this.lastWheelSwitchTime = 0;

    // Mouse tracking (Pointer Lock keeps cursor trapped inside table; anchored fallback otherwise)
    this.mouseActive = false;
    this.isPointerLocked = false;
    this.manualUnlockPending = false;
    this.hasLastClientY = false;
    this.lastClientY = 0;
    this.activeRodTargetY = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]].y;

    // Match state
    this.state = 'menu'; // 'menu' | 'kickoff' | 'playing' | 'goal' | 'paused' | 'gameover'
    this.prevStateBeforeSettings = null;
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.matchTime = 0;
    this.stateTimer = 0;
    this.kickoffOwner = 'blue'; // 'blue' (player launches) | 'red' (CPU launches)
    this.stats = { shots: 0, saves: 0, powerShots: 0 };

    // Juice effects
    this.particles = [];
    this.callouts = [];
    this.shakeMag = 0;
    this.shakeCooldown = 0;
    this.hitStopTimer = 0;
    this.toastTimer = 0;
    this.elapsedTime = 0;

    // Keybind rebinding state
    this.listeningAction = null;

    this._cacheDOM();
    this._bindEvents();
    this._syncSettingsUI();
    this._syncLegendUI();
    this._syncHudUI();

    // Start fixed-timestep loop
    this.lastFrameTime = performance.now();
    this.accumulator = 0;
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _cacheDOM() {
    this.el = {
      scoreBlue: document.getElementById('scoreBlue'),
      scoreRed: document.getElementById('scoreRed'),
      beadsBlue: document.getElementById('beadsBlue'),
      beadsRed: document.getElementById('beadsRed'),
      targetLabel: document.getElementById('targetLabel'),
      difficultyLabel: document.getElementById('difficultyLabel'),
      matchTimer: document.getElementById('matchTimer'),
      activeRodName: document.getElementById('activeRodName'),
      rodPips: Array.from(document.querySelectorAll('.rod-pip')),
      iconSoundOn: document.getElementById('iconSoundOn'),
      iconSoundOff: document.getElementById('iconSoundOff'),
      btnFullscreen: document.getElementById('btnFullscreen'),
      iconFullscreenEnter: document.getElementById('iconFullscreenEnter'),
      iconFullscreenExit: document.getElementById('iconFullscreenExit'),
      overlayStart: document.getElementById('overlayStart'),
      overlayPause: document.getElementById('overlayPause'),
      overlayGameOver: document.getElementById('overlayGameOver'),
      overlaySettings: document.getElementById('overlaySettings'),
      goalBanner: document.getElementById('goalBanner'),
      goalText: document.getElementById('goalText'),
      goalSub: document.getElementById('goalSub'),
      stageToast: document.getElementById('stageToast'),
      kickoffPrompt: document.getElementById('kickoffPrompt'),
      kickoffPromptText: document.getElementById('kickoffPromptText'),
      startKeysPreview: document.getElementById('startKeysPreview'),
      legendPrev: document.getElementById('legendPrev'),
      legendNext: document.getElementById('legendNext'),
      legendShoot: document.getElementById('legendShoot'),
      legendBackShoot: document.getElementById('legendBackShoot'),
      legendShake: document.getElementById('legendShake'),
      legendKickoff: document.getElementById('legendKickoff'),
      legendQuick: document.getElementById('legendQuick'),
      legendSecondWrap: document.getElementById('legendSecondWrap'),
      legendSecond: document.getElementById('legendSecond'),
      legendSecondLabel: document.getElementById('legendSecondLabel'),
      legendStopWrap: document.getElementById('legendStopWrap'),
      legendStop: document.getElementById('legendStop'),
      winnerTitle: document.getElementById('winnerTitle'),
      winnerBadge: document.getElementById('winnerBadge'),
      finalBlue: document.getElementById('finalBlue'),
      finalRed: document.getElementById('finalRed'),
      statShots: document.getElementById('statShots'),
      statSaves: document.getElementById('statSaves'),
      statPower: document.getElementById('statPower'),
      statTime: document.getElementById('statTime'),
      bindList: document.getElementById('bindList'),
      bindHint: document.getElementById('bindHint'),
      selectMouseMode: document.getElementById('selectMouseMode'),
      selectSecondHand: document.getElementById('selectSecondHand'),
      rowSecondHandTarget: document.getElementById('rowSecondHandTarget'),
      rowSecondHandSens: document.getElementById('rowSecondHandSens'),
      rangeSecondSens: document.getElementById('rangeSecondSens'),
      secondSensVal: document.getElementById('secondSensVal'),
      checkWheelSwitch: document.getElementById('checkWheelSwitch'),
      rangeSensitivity: document.getElementById('rangeSensitivity'),
      sensitivityVal: document.getElementById('sensitivityVal'),
      checkLockMouse: document.getElementById('checkLockMouse'),
      checkInvertY: document.getElementById('checkInvertY'),
      checkWrapRods: document.getElementById('checkWrapRods'),
      checkSound: document.getElementById('checkSound'),
    };
  }

  _bindEvents() {
    // Primary action buttons (blur after click so Space/Enter bindings never re-trigger buttons)
    const blurClick = (id, fn) => {
      document.getElementById(id).addEventListener('click', (e) => {
        e.currentTarget.blur();
        fn();
      });
    };
    blurClick('btnPlay', () => this.startNewMatch());
    blurClick('btnRematch', () => this.startNewMatch());
    blurClick('btnRestart', () => this.startNewMatch());
    blurClick('btnPauseRestart', () => this.startNewMatch());
    blurClick('btnResume', () => this.resumeGame());
    blurClick('btnPause', () => this.togglePause());
    blurClick('btnSound', () => this.toggleSound());
    blurClick('btnFullscreen', () => this.toggleFullscreen());
    blurClick('kickoffPrompt', () => this._triggerKickoffLaunch('blue'));

    document.addEventListener('fullscreenchange', () => this._syncFullscreenUI());
    document.addEventListener('webkitfullscreenchange', () => this._syncFullscreenUI());
    document.addEventListener('pointerlockchange', () => this._onPointerLockChange());
    document.addEventListener('pointerlockerror', () => {
      this.isPointerLocked = false;
      this.manualUnlockPending = false;
    });

    // Settings open/close
    document.getElementById('btnSettings').addEventListener('click', () => this.openSettings());
    document.getElementById('btnStartSettings').addEventListener('click', () => this.openSettings());
    document.getElementById('btnPauseSettings').addEventListener('click', () => this.openSettings());
    document.getElementById('btnOverSettings').addEventListener('click', () => this.openSettings());
    document.getElementById('btnFooterSettings').addEventListener('click', () => this.openSettings());
    document.getElementById('btnCloseSettings').addEventListener('click', () => this.closeSettings());
    document.getElementById('btnSaveSettings').addEventListener('click', () => this.closeSettings());
    document.getElementById('btnResetDefaults').addEventListener('click', () => this.resetDefaults());

    // HUD rod pips click selector
    for (const pip of this.el.rodPips) {
      pip.addEventListener('click', () => {
        const slot = Number(pip.dataset.rodSlot);
        if (!Number.isNaN(slot)) this.selectPlayerRodSlot(slot, true);
      });
    }

    // Segmented controls (start + settings synced)
    const wireSegmented = (containerId, onSelect) => {
      const container = document.getElementById(containerId);
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-value]');
        if (!btn) return;
        onSelect(btn.dataset.value);
      });
    };

    wireSegmented('startDifficulty', (val) => {
      this.settings.difficulty = val;
      this._persistAndRefreshSettings();
    });
    wireSegmented('settingsDifficulty', (val) => {
      this.settings.difficulty = val;
      this._persistAndRefreshSettings();
    });
    wireSegmented('startTarget', (val) => {
      this.settings.targetScore = Number(val);
      this._persistAndRefreshSettings();
    });
    wireSegmented('settingsTarget', (val) => {
      this.settings.targetScore = Number(val);
      this._persistAndRefreshSettings();
    });
    wireSegmented('settingsProfile', (val) => {
      this.settings.controlProfile = val;
      if (val !== 'pro2hand') {
        this.secondUpHeld = false;
        this.secondDownHeld = false;
        this.stopHeld = false;
      }
      this._persistAndRefreshSettings();
    });

    // Settings inputs
    this.el.selectSecondHand.addEventListener('change', (e) => {
      this.settings.secondHandTarget = e.target.value;
      this._persistAndRefreshSettings();
    });
    this.el.rangeSecondSens.addEventListener('input', (e) => {
      this.settings.secondHandSens = Number(e.target.value);
      this.el.secondSensVal.textContent = `${this.settings.secondHandSens.toFixed(1)}×`;
      saveSettings(this.settings);
    });
    this.el.checkWheelSwitch.addEventListener('change', (e) => {
      this.settings.wheelSwitch = e.target.checked;
      this._persistAndRefreshSettings();
    });
    this.el.selectMouseMode.addEventListener('change', (e) => {
      this.settings.mouseMode = e.target.value;
      this._persistAndRefreshSettings();
    });
    this.el.rangeSensitivity.addEventListener('input', (e) => {
      this.settings.sensitivity = Number(e.target.value);
      this.el.sensitivityVal.textContent = `${this.settings.sensitivity.toFixed(1)}×`;
      saveSettings(this.settings);
    });
    this.el.checkLockMouse.addEventListener('change', (e) => {
      this.settings.lockMouse = e.target.checked;
      if (!this.settings.lockMouse) this._releasePointerLock();
      this._persistAndRefreshSettings();
    });
    this.el.checkInvertY.addEventListener('change', (e) => {
      this.settings.invertY = e.target.checked;
      this._persistAndRefreshSettings();
    });
    this.el.checkWrapRods.addEventListener('change', (e) => {
      this.settings.wrapRods = e.target.checked;
      this._persistAndRefreshSettings();
    });
    this.el.checkSound.addEventListener('change', (e) => {
      this.settings.sound = e.target.checked;
      sound.setEnabled(this.settings.sound);
      this._persistAndRefreshSettings();
    });

    // Global keyboard listeners (gameplay + rebinding)
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => this._onKeyUp(e));

    // Mouse controls
    window.addEventListener('mousemove', (e) => this._onMouseMove(e));
    window.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
    this.canvas.addEventListener('mousedown', (e) => this._onMouseDown(e));
    window.addEventListener('mouseup', (e) => this._onMouseUp(e));
    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.state === 'playing' || this.state === 'kickoff' || this.listeningAction) {
        e.preventDefault();
      }
    });

    // Cancel held inputs gracefully if window loses focus
    window.addEventListener('blur', () => {
      this.secondUpHeld = false;
      this.secondDownHeld = false;
      this.stopHeld = false;
      if (this.shootInputHeld || this.backShootInputHeld) {
        this.shootInputHeld = false;
        this.backShootInputHeld = false;
        this._releaseActiveShot();
      }
    });

    // Prevent middle-click autoscroll over table
    this.canvas.addEventListener('auxclick', (e) => e.preventDefault());
  }

  _persistAndRefreshSettings() {
    saveSettings(this.settings);
    sound.setEnabled(this.settings.sound);
    this._syncSettingsUI();
    this._syncLegendUI();
    this._syncHudUI();
  }

  _syncSettingsUI() {
    this.el.selectMouseMode.value = this.settings.mouseMode;
    this.el.selectSecondHand.value = this.settings.secondHandTarget;
    this.el.rangeSecondSens.value = String(this.settings.secondHandSens);
    this.el.secondSensVal.textContent = `${this.settings.secondHandSens.toFixed(1)}×`;
    this.el.checkWheelSwitch.checked = this.settings.wheelSwitch;
    const isPro = this.settings.controlProfile === 'pro2hand';
    this.el.rowSecondHandTarget.classList.toggle('hidden', !isPro);
    this.el.rowSecondHandSens.classList.toggle('hidden', !isPro);
    this.el.rangeSensitivity.value = String(this.settings.sensitivity);
    this.el.sensitivityVal.textContent = `${this.settings.sensitivity.toFixed(1)}×`;
    this.el.checkLockMouse.checked = this.settings.lockMouse;
    this.el.checkInvertY.checked = this.settings.invertY;
    this.el.checkWrapRods.checked = this.settings.wrapRods;
    this.el.checkSound.checked = this.settings.sound;

    this.el.iconSoundOn.classList.toggle('hidden', !this.settings.sound);
    this.el.iconSoundOff.classList.toggle('hidden', this.settings.sound);
    this._syncFullscreenUI();

    const setSeg = (id, val) => {
      document.querySelectorAll(`#${id} button`).forEach((b) => {
        b.classList.toggle('active', b.dataset.value === String(val));
      });
    };
    setSeg('startDifficulty', this.settings.difficulty);
    setSeg('settingsDifficulty', this.settings.difficulty);
    setSeg('startTarget', this.settings.targetScore);
    setSeg('settingsTarget', this.settings.targetScore);
    setSeg('settingsProfile', this.settings.controlProfile);

    this._renderBindList();
  }

  _renderBindList() {
    const list = this.el.bindList;
    list.innerHTML = '';
    for (const action of BIND_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'bind-row';

      const info = document.createElement('div');
      info.innerHTML = `<span class="bind-label">${action.label}</span><span class="bind-sub">${action.sub}</span>`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bind-btn' + (this.listeningAction === action.key ? ' listening' : '');
      btn.textContent = this.listeningAction === action.key
        ? 'Premi un tasto…'
        : formatBinding(this.settings.bindings[action.key]);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._startListening(action.key);
      });

      row.appendChild(info);
      row.appendChild(btn);
      list.appendChild(row);
    }
  }

  _startListening(actionKey) {
    this.listeningAction = actionKey;
    const def = BIND_ACTIONS.find((a) => a.key === actionKey);
    this.el.bindHint.textContent = def?.allowMouse
      ? 'Premi un tasto o un pulsante del mouse (ESC per annullare).'
      : 'Premi un tasto da assegnare (ESC per annullare).';
    this._renderBindList();

    // Capture mouse button if shoot action
    if (def?.allowMouse) {
      const onMouseBind = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const code = `Mouse${ev.button}`;
        this._applyBinding(actionKey, code);
        window.removeEventListener('mousedown', onMouseBind, true);
      };
      // Wait next tick so current click doesn't bind immediately
      setTimeout(() => {
        if (this.listeningAction === actionKey) {
          window.addEventListener('mousedown', onMouseBind, true);
          this._cleanupMouseBind = () => window.removeEventListener('mousedown', onMouseBind, true);
        }
      }, 40);
    }
  }

  _stopListening() {
    this.listeningAction = null;
    if (this._cleanupMouseBind) {
      this._cleanupMouseBind();
      this._cleanupMouseBind = null;
    }
    this._renderBindList();
  }

  _applyBinding(actionKey, code) {
    const oldCode = this.settings.bindings[actionKey];
    let swappedWith = null;
    for (const [k, v] of Object.entries(this.settings.bindings)) {
      if (k !== actionKey && v === code) {
        this.settings.bindings[k] = oldCode;
        swappedWith = BIND_ACTIONS.find((a) => a.key === k)?.label || k;
        break;
      }
    }
    this.settings.bindings[actionKey] = code;
    this.el.bindHint.textContent = swappedWith
      ? `Assegnato ${formatBinding(code)} (scambiato con "${swappedWith}").`
      : `Assegnato ${formatBinding(code)}.`;
    this._stopListening();
    this._persistAndRefreshSettings();
  }

  _syncLegendUI() {
    const b = this.settings.bindings;
    this.el.legendPrev.textContent = formatBinding(b.prevRod);
    this.el.legendNext.textContent = formatBinding(b.nextRod);
    this.el.legendShoot.textContent = formatBinding(b.shoot);
    this.el.legendBackShoot.textContent = formatBinding(b.backShoot);
    this.el.legendShake.textContent = formatBinding(b.shake);
    this.el.legendKickoff.textContent = formatBinding(b.kickoff);
    this.el.legendQuick.textContent = `${formatBinding(b.rod0)}–${formatBinding(b.rod3)}`;

    const isPro = this.settings.controlProfile === 'pro2hand';
    this.el.legendSecondWrap.classList.toggle('hidden', !isPro);
    this.el.legendStopWrap.classList.toggle('hidden', !isPro);
    this.el.legendSecond.textContent = `${formatBinding(b.secondUp)}/${formatBinding(b.secondDown)}`;
    this.el.legendSecondLabel.textContent = this.settings.secondHandTarget === 'gk' ? 'Portiere' : '2ª asta';
    this.el.legendStop.textContent = formatBinding(b.stopBall);

    const preview = [
      `<span><kbd>${formatBinding(b.prevRod)}</kbd><kbd>${formatBinding(b.nextRod)}</kbd> Cambia asta</span>`,
      `<span><kbd>${formatBinding(b.shoot)}</kbd> Avanti</span>`,
      `<span><kbd>${formatBinding(b.backShoot)}</kbd> Indietro</span>`,
    ];
    if (isPro) {
      preview.push(`<span><kbd>${formatBinding(b.secondUp)}/${formatBinding(b.secondDown)}</kbd> ${this.settings.secondHandTarget === 'gk' ? 'Portiere' : '2ª asta'}</span>`);
      preview.push(`<span><kbd>${formatBinding(b.stopBall)}</kbd> Stop</span>`);
    }
    preview.push(`<span><kbd>${formatBinding(b.shake)}</kbd> Scuoti</span>`);
    preview.push(`<span><kbd>${formatBinding(b.kickoff)}</kbd> Lancio</span>`);
    this.el.startKeysPreview.innerHTML = preview.join('');

    this._syncKickoffPrompt();
  }

  _syncHudUI() {
    this.el.scoreBlue.textContent = String(this.scoreBlue);
    this.el.scoreRed.textContent = String(this.scoreRed);
    this.el.targetLabel.textContent = `PRIMO A ${this.settings.targetScore}`;
    this.el.difficultyLabel.textContent = DIFFICULTY_META[this.settings.difficulty].label;
    this.el.matchTimer.textContent = this._formatTime(this.matchTime);

    const activeRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
    this.el.activeRodName.textContent = activeRod ? activeRod.role.toUpperCase() : '';
    this.el.rodPips.forEach((pip, idx) => {
      pip.classList.toggle('active', idx === this.activePlayerSlot);
    });

    // Rebuild abacus beads to match targetScore
    const renderBeads = (container, score, cls) => {
      const target = this.settings.targetScore;
      if (container.childElementCount !== target) {
        container.innerHTML = '';
        for (let i = 0; i < target; i++) {
          const d = document.createElement('span');
          d.className = 'bead';
          container.appendChild(d);
        }
      }
      Array.from(container.children).forEach((el, i) => {
        el.className = 'bead' + (i < score ? ` ${cls}` : '');
      });
    };
    renderBeads(this.el.beadsBlue, this.scoreBlue, 'filled-blue');
    renderBeads(this.el.beadsRed, this.scoreRed, 'filled-red');
  }

  _formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  _showToast(msg, duration = 1.6) {
    this.el.stageToast.textContent = msg;
    this.el.stageToast.classList.remove('hidden');
    this.toastTimer = duration;
  }

  // --- State transitions ---

  _syncKickoffPrompt() {
    if (!this.el?.kickoffPrompt) return;
    if (this.state !== 'kickoff') {
      this.el.kickoffPrompt.classList.add('hidden');
      return;
    }
    this.el.kickoffPrompt.classList.remove('hidden');
    if (this.kickoffOwner === 'blue') {
      this.el.kickoffPrompt.classList.remove('cpu');
      const key = formatBinding(this.settings.bindings.kickoff);
      this.el.kickoffPromptText.innerHTML = `Premi <kbd>${key}</kbd> per lanciare la palla`;
    } else {
      this.el.kickoffPrompt.classList.add('cpu');
      this.el.kickoffPromptText.textContent = 'Lancio della CPU…';
    }
  }

  _triggerKickoffLaunch(actor) {
    if (this.state !== 'kickoff') return;
    if (actor && actor !== this.kickoffOwner) return;

    sound.unlock();
    launchKickoffBall(this.ball);
    this.state = 'playing';
    if (actor === 'blue') this._requestPointerLock();
    this.el.kickoffPrompt.classList.add('hidden');
    this._spawnRing(TABLE.centerX, TABLE.centerY, '#ffe066', 28);
    this._spawnSparks(TABLE.centerX, TABLE.centerY, 10, '#fff2b2', 70, 210);
    sound.playKickoff();
    this._showToast('Lancio a centrocampo!', 1.0);
  }

  _requestPointerLock() {
    if (!this.settings.lockMouse) return;
    if (document.pointerLockElement === this.canvas) return;
    if (typeof this.canvas.requestPointerLock !== 'function') return;
    try {
      const res = this.canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // ignore environments blocking pointer lock
    }
  }

  _releasePointerLock() {
    if (document.pointerLockElement) {
      this.manualUnlockPending = true;
      try {
        document.exitPointerLock();
      } catch {
        this.manualUnlockPending = false;
      }
    }
  }

  _onPointerLockChange() {
    const lockedNow = document.pointerLockElement === this.canvas;
    const wasLocked = this.isPointerLocked;
    this.isPointerLocked = lockedNow;
    this.hasLastClientY = false;

    if (lockedNow) {
      this.manualUnlockPending = false;
      const activeRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
      if (activeRod) this.activeRodTargetY = activeRod.y;
      return;
    }

    // If the user pressed ESC (browser exited pointer lock automatically) during play,
    // cleanly open Pause so cursor is free to interact with UI.
    if (wasLocked && !this.manualUnlockPending) {
      if (this.state === 'playing' || this.state === 'kickoff') {
        this.togglePause();
      }
    }
    this.manualUnlockPending = false;
  }

  startNewMatch() {
    sound.unlock();
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.matchTime = 0;
    this.stats = { shots: 0, saves: 0, powerShots: 0 };
    this.particles = [];
    this.callouts = [];
    this.kickoffOwner = 'blue'; // player throws the opening kickoff

    this.rods = createRods();
    this.activePlayerSlot = 2; // Centrocampo
    this._syncRaisedRods();
    this.activeRodTargetY = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]].y;
    this.hasLastClientY = false;
    this.chargingRodId = -1;
    this.shootInputHeld = false;
    this.backShootInputHeld = false;
    this.secondUpHeld = false;
    this.secondDownHeld = false;
    this.stopHeld = false;
    this.lastWheelSwitchTime = 0;
    this.hitStopTimer = 0;
    this.shakeMag = 0;
    this.shakeCooldown = 0;
    this.accumulator = 0;
    this.lastFrameTime = performance.now();
    this.ai.reset();

    this.el.overlayStart.classList.add('hidden');
    this.el.overlayPause.classList.add('hidden');
    this.el.overlayGameOver.classList.add('hidden');
    this.el.goalBanner.classList.add('hidden');

    this._startKickoff('blue');
    this._requestPointerLock();
    this._syncHudUI();
  }

  _startKickoff(owner) {
    this.state = 'kickoff';
    this.kickoffOwner = owner;
    this.stateTimer = owner === 'red' ? 1.15 : 0; // CPU auto-launches after brief readable pause
    this.ball.x = TABLE.centerX;
    this.ball.y = TABLE.centerY;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.ball.trail.length = 0;
    this.ball.lastTouchTeam = null;
    this.ball.stallTimer = 0;
    this.el.goalBanner.classList.add('hidden');
    this._syncKickoffPrompt();
  }

  togglePause() {
    if (!this.el.overlaySettings.classList.contains('hidden')) {
      this.closeSettings();
      return;
    }
    if (this.state === 'playing' || this.state === 'kickoff') {
      this.prevStateBeforePause = this.state;
      this.state = 'paused';
      this.shootInputHeld = false;
      this.backShootInputHeld = false;
      this.secondUpHeld = false;
      this.secondDownHeld = false;
      this.stopHeld = false;
      if (this.chargingRodId >= 0) {
        cancelRodCharge(this.rods[this.chargingRodId]);
        this.chargingRodId = -1;
      }
      this._releasePointerLock();
      this.el.overlayPause.classList.remove('hidden');
    } else if (this.state === 'paused') {
      this.resumeGame();
    }
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.state = this.prevStateBeforePause || 'playing';
    this.hasLastClientY = false;
    const activeRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
    if (activeRod) this.activeRodTargetY = activeRod.y;
    this.el.overlayPause.classList.add('hidden');
    this._requestPointerLock();
    this.lastFrameTime = performance.now();
  }

  openSettings() {
    sound.unlock();
    if (!this.el.overlaySettings.classList.contains('hidden')) return;
    this.prevStateBeforeSettings = this.state;
    if (this.state === 'playing' || this.state === 'kickoff') {
      this.state = 'paused';
    }
    this._releasePointerLock();
    this.el.bindHint.textContent = '';
    this._syncSettingsUI();
    this.el.overlaySettings.classList.remove('hidden');
  }

  closeSettings() {
    this._stopListening();
    this.el.overlaySettings.classList.add('hidden');
    if (this.prevStateBeforeSettings === 'playing' || this.prevStateBeforeSettings === 'kickoff') {
      this.state = this.prevStateBeforeSettings;
      this.el.overlayPause.classList.add('hidden');
      this._requestPointerLock();
    }
    this.prevStateBeforeSettings = null;
    this.hasLastClientY = false;
    const activeRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
    if (activeRod) this.activeRodTargetY = activeRod.y;
    this.lastFrameTime = performance.now();
  }

  resetDefaults() {
    this._stopListening();
    this.settings = cloneDefaults();
    this.el.bindHint.textContent = 'Impostazioni predefinite ripristinate (A / D / Click SX).';
    this._persistAndRefreshSettings();
  }

  toggleSound() {
    this.settings.sound = !this.settings.sound;
    sound.setEnabled(this.settings.sound);
    if (this.settings.sound) sound.unlock();
    this._persistAndRefreshSettings();
  }

  _syncFullscreenUI() {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    this.el.iconFullscreenEnter.classList.toggle('hidden', isFs);
    this.el.iconFullscreenExit.classList.toggle('hidden', !isFs);
    const keyLabel = formatBinding(this.settings.bindings.fullscreen);
    this.el.btnFullscreen.title = isFs
      ? `Esci da schermo intero (${keyLabel})`
      : `Schermo intero (${keyLabel})`;
  }

  toggleFullscreen() {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFs) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        Promise.resolve(req.call(el)).catch(() => {
          this._showToast('Schermo intero non disponibile in questa finestra.', 1.8);
        });
      } else {
        this._showToast('Schermo intero non supportato da questo browser.', 1.8);
      }
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        Promise.resolve(exit.call(document)).catch(() => {});
      }
    }
    this.hasLastClientY = false;
  }

  // --- Controls ---

  _syncRaisedRods() {
    // Player rods strictly to the RIGHT of the active rod stay automatically raised
    // so shots from behind (GK, Defense, Midfield) are never blocked by your own forward lines.
    for (const id of PLAYER_ROD_IDS) {
      const rod = this.rods[id];
      rod.raised = rod.playerSlot > this.activePlayerSlot;
    }
  }

  selectPlayerRodSlot(slot, playAudio = false) {
    const max = PLAYER_ROD_IDS.length - 1;
    let next = slot;
    if (this.settings.wrapRods) {
      next = ((slot % PLAYER_ROD_IDS.length) + PLAYER_ROD_IDS.length) % PLAYER_ROD_IDS.length;
    } else {
      next = Math.max(0, Math.min(max, slot));
    }

    const activeRod = this.rods[PLAYER_ROD_IDS[next]];
    if (next === this.activePlayerSlot) {
      // Gentle visual bump even at the boundary
      activeRod.handlePulse = 0.7;
      return;
    }

    // Cancel any charge on previous rod cleanly so controls stay predictable
    const prevRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
    if (prevRod && (prevRod.state === 'charging' || prevRod.state === 'backCharging')) {
      cancelRodCharge(prevRod);
      this.chargingRodId = -1;
      this.shootInputHeld = false;
      this.backShootInputHeld = false;
    }

    this.activePlayerSlot = next;
    activeRod.handlePulse = 1.0;
    this._syncRaisedRods();

    // Anchor mouse tracking to the newly selected rod's CURRENT position
    // so switching rods NEVER snaps players toward the cursor!
    this.activeRodTargetY = activeRod.y;
    this.hasLastClientY = false;

    if (playAudio) sound.playRodSwitch();
    this._syncHudUI();
  }

  _beginCharge(isBackward = false) {
    if (this.state !== 'playing' && this.state !== 'kickoff') return;
    sound.unlock();
    const rodId = PLAYER_ROD_IDS[this.activePlayerSlot];
    const rod = this.rods[rodId];
    if (!rod) return;
    if (rod.state === 'swing' || rod.state === 'backSwing') return;

    rod.state = isBackward ? 'backCharging' : 'charging';
    rod.charge = 0.06;
    this.chargingRodId = rodId;
    if (isBackward) {
      this.backShootInputHeld = true;
      this.shootInputHeld = false;
    } else {
      this.shootInputHeld = true;
      this.backShootInputHeld = false;
    }
  }

  _releaseActiveShot() {
    if (this.chargingRodId < 0) return;
    const rod = this.rods[this.chargingRodId];
    this.chargingRodId = -1;
    if (rod && releaseRodShot(rod)) {
      this.stats.shots++;
    }
  }

  _getSecondHandRodId() {
    if (this.settings.controlProfile !== 'pro2hand') return -1;
    if (this.settings.secondHandTarget === 'gk') {
      return this.activePlayerSlot === 0 ? -1 : PLAYER_ROD_IDS[0];
    }
    return this.activePlayerSlot > 0 ? PLAYER_ROD_IDS[this.activePlayerSlot - 1] : -1;
  }

  _onWheel(e) {
    if (this.listeningAction) return;
    if (!this.settings.wheelSwitch) return;
    if (this.state !== 'playing' && this.state !== 'kickoff') return;
    e.preventDefault();
    const now = performance.now();
    if (now - this.lastWheelSwitchTime < 75) return;
    if (Math.abs(e.deltaY) < 4) return;
    this.lastWheelSwitchTime = now;
    sound.unlock();
    // Scroll up -> right toward attack (+1), scroll down -> left toward GK (-1)
    const dir = e.deltaY < 0 ? 1 : -1;
    this.selectPlayerRodSlot(this.activePlayerSlot + dir, true);
  }

  _triggerTableShake() {
    if (this.state !== 'playing') return;
    if (this.shakeCooldown > 0) return;
    this.shakeCooldown = TABLE.shakeCooldown;
    const pos = shakeTableBall(this.ball, this.rods);
    this.shakeMag = Math.max(this.shakeMag, 14);
    sound.playTableShake();
    this._spawnRing(pos.x, pos.y, '#e8d8b0', 22);
    this._spawnSparks(pos.x, pos.y, 8, '#f0e4c8', 60, 180);
    this._showToast('Colpo al tavolo!', 0.7);
  }

  _onKeyDown(e) {
    // Rebinding mode takes priority
    if (this.listeningAction) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.el.bindHint.textContent = 'Modifica annullata.';
        this._stopListening();
        return;
      }
      this._applyBinding(this.listeningAction, e.code);
      return;
    }

    if (e.repeat) return;
    const b = this.settings.bindings;

    if (e.code === b.pause) {
      e.preventDefault();
      this.togglePause();
      return;
    }

    if (e.code === b.fullscreen) {
      e.preventDefault();
      this.toggleFullscreen();
      return;
    }

    if (this.state !== 'playing' && this.state !== 'kickoff') {
      if (e.code === 'Enter' && this.state === 'menu') {
        this.startNewMatch();
      }
      return;
    }

    sound.unlock();

    if (e.code === b.kickoff && this.state === 'kickoff' && this.kickoffOwner === 'blue') {
      e.preventDefault();
      this._triggerKickoffLaunch('blue');
      return;
    }

    if (e.code === b.secondUp && this.settings.controlProfile === 'pro2hand') {
      e.preventDefault();
      this.secondUpHeld = true;
    } else if (e.code === b.secondDown && this.settings.controlProfile === 'pro2hand') {
      e.preventDefault();
      this.secondDownHeld = true;
    } else if (e.code === b.stopBall && this.settings.controlProfile === 'pro2hand') {
      e.preventDefault();
      this.stopHeld = true;
    } else if (e.code === b.prevRod) {
      e.preventDefault();
      this.selectPlayerRodSlot(this.activePlayerSlot - 1, true);
    } else if (e.code === b.nextRod) {
      e.preventDefault();
      this.selectPlayerRodSlot(this.activePlayerSlot + 1, true);
    } else if (e.code === b.rod0) {
      this.selectPlayerRodSlot(0, true);
    } else if (e.code === b.rod1) {
      this.selectPlayerRodSlot(1, true);
    } else if (e.code === b.rod2) {
      this.selectPlayerRodSlot(2, true);
    } else if (e.code === b.rod3) {
      this.selectPlayerRodSlot(3, true);
    } else if (e.code === b.shake) {
      e.preventDefault();
      this._triggerTableShake();
    } else if (e.code === b.shoot) {
      e.preventDefault();
      this._beginCharge(false);
    } else if (e.code === b.backShoot) {
      e.preventDefault();
      this._beginCharge(true);
    }
  }

  _onKeyUp(e) {
    if (this.listeningAction) return;
    const b = this.settings.bindings;
    if (e.code === b.secondUp) {
      this.secondUpHeld = false;
    } else if (e.code === b.secondDown) {
      this.secondDownHeld = false;
    } else if (e.code === b.stopBall) {
      this.stopHeld = false;
    } else if (e.code === b.shoot && this.shootInputHeld) {
      this.shootInputHeld = false;
      this._releaseActiveShot();
    } else if (e.code === b.backShoot && this.backShootInputHeld) {
      this.backShootInputHeld = false;
      this._releaseActiveShot();
    }
  }

  _onMouseMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const activeRod = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]];
    if (!activeRod) return;

    // Only move active rod while actually in active play / kickoff
    if (this.state !== 'playing' && this.state !== 'kickoff') {
      this.lastClientY = e.clientY;
      this.hasLastClientY = true;
      return;
    }

    const dir = this.settings.invertY ? -1 : 1;

    // When Pointer Lock is active (or in relative mode), ALWAYS use raw hardware movementY
    // so the cursor never leaves the edges and rod travel is infinitely smooth!
    if (this.isPointerLocked || this.settings.mouseMode === 'relative') {
      const rawDy = Math.max(-180, Math.min(180, e.movementY || 0));
      if (rawDy === 0) return;
      const pitchHeightPx = Math.max(1, (TABLE.pitchHeight / TABLE.height) * rect.height);
      const scale = (TABLE.pitchHeight / pitchHeightPx) * this.settings.sensitivity;
      this.activeRodTargetY = Math.max(
        activeRod.minY,
        Math.min(activeRod.maxY, this.activeRodTargetY + rawDy * scale * dir)
      );
      this.lastClientY = e.clientY;
      this.hasLastClientY = true;
      this.mouseActive = true;
      return;
    }

    // Anchored direct mode: mouse delta moves the rod from its current position
    // without snapping on rod switch, and clamps immediately with zero wall dead-zone.
    if (!this.hasLastClientY) {
      this.lastClientY = e.clientY;
      this.hasLastClientY = true;
      this.mouseActive = true;
      return;
    }

    const deltaClientY = e.clientY - this.lastClientY;
    this.lastClientY = e.clientY;
    if (deltaClientY === 0) return;

    const pitchHeightPx = Math.max(1, (TABLE.pitchHeight / TABLE.height) * rect.height);
    const scale = (TABLE.pitchHeight / pitchHeightPx) * this.settings.sensitivity;
    this.activeRodTargetY = Math.max(
      activeRod.minY,
      Math.min(activeRod.maxY, this.activeRodTargetY + deltaClientY * scale * dir)
    );
    this.mouseActive = true;
  }

  _onMouseDown(e) {
    if (this.listeningAction) return;
    if (this.state !== 'playing' && this.state !== 'kickoff') return;
    // Re-lock mouse cleanly if user clicked the table after exiting pointer lock
    if (this.settings.lockMouse && !this.isPointerLocked) {
      this._requestPointerLock();
    }
    const code = `Mouse${e.button}`;
    if (code === this.settings.bindings.shoot) {
      e.preventDefault();
      this._beginCharge(false);
    } else if (code === this.settings.bindings.backShoot) {
      e.preventDefault();
      this._beginCharge(true);
    }
  }

  _onMouseUp(e) {
    if (this.listeningAction) return;
    const code = `Mouse${e.button}`;
    if (code === this.settings.bindings.shoot && this.shootInputHeld) {
      this.shootInputHeld = false;
      this._releaseActiveShot();
    } else if (code === this.settings.bindings.backShoot && this.backShootInputHeld) {
      this.backShootInputHeld = false;
      this._releaseActiveShot();
    }
  }

  // --- Effects helpers ---

  _spawnSparks(x, y, count, color, speedMin = 80, speedMax = 280) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 2.5 + Math.random() * 3.5,
        color,
        life: 0.25 + Math.random() * 0.25,
        maxLife: 0.5,
        shape: 'dot',
      });
    }
  }

  _spawnRing(x, y, color, size = 18) {
    this.particles.push({
      x, y, vx: 0, vy: 0, size, color,
      life: 0.28, maxLife: 0.28, shape: 'ring',
    });
  }

  _spawnConfetti(team) {
    const palette = team === 'blue'
      ? ['#4b9aff', '#a9d0ff', '#ffe07d', '#ffffff']
      : ['#ff6b6b', '#ffc0c0', '#ffe07d', '#ffffff'];
    const cx = team === 'blue' ? TABLE.pitchRight - 30 : TABLE.pitchLeft + 30;
    for (let i = 0; i < 64; i++) {
      const ang = (team === 'blue' ? Math.PI : 0) + (Math.random() - 0.5) * 1.9;
      const sp = 140 + Math.random() * 520;
      this.particles.push({
        x: cx,
        y: TABLE.centerY + (Math.random() - 0.5) * 120,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 40,
        size: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 12,
        color: palette[i % palette.length],
        life: 1.1 + Math.random() * 0.8,
        maxLife: 1.9,
        shape: 'rect',
      });
    }
  }

  _addCallout(text, x, y, color = '#ffe28a') {
    this.callouts.push({
      text,
      x: Math.max(TABLE.pitchLeft + 70, Math.min(TABLE.pitchRight - 70, x)),
      y: Math.max(TABLE.pitchTop + 34, y),
      vy: -42,
      color,
      life: 0.72,
      maxLife: 0.72,
    });
  }

  _handleGoal(scoringTeam) {
    if (this.state !== 'playing') return;
    this.state = 'goal';
    this.stateTimer = 1.95;
    this.shootInputHeld = false;
    this.backShootInputHeld = false;
    if (this.chargingRodId >= 0) {
      cancelRodCharge(this.rods[this.chargingRodId]);
      this.chargingRodId = -1;
    }

    if (scoringTeam === 'blue') {
      this.scoreBlue++;
      this.kickoffOwner = 'red'; // CPU conceded -> CPU launches next kickoff
      this.el.goalBanner.className = 'goal-banner blue';
      this.el.goalText.textContent = 'GOL!';
      this.el.goalSub.textContent = 'Punto per gli Azzurri!';
    } else {
      this.scoreRed++;
      this.kickoffOwner = 'blue'; // Player conceded -> Player launches next kickoff
      this.el.goalBanner.className = 'goal-banner red';
      this.el.goalText.textContent = 'GOL CPU';
      this.el.goalSub.textContent = 'I Rossi segnano!';
    }

    this.el.goalBanner.classList.remove('hidden');
    this._spawnConfetti(scoringTeam);
    this.shakeMag = 10;
    sound.playGoal(scoringTeam === 'blue');
    this._syncHudUI();
  }

  _finishMatch() {
    this.state = 'gameover';
    this._releasePointerLock();
    this.el.goalBanner.classList.add('hidden');
    const won = this.scoreBlue > this.scoreRed;
    this.el.winnerBadge.textContent = won ? 'VITTORIA!' : 'SCONFITTA';
    this.el.winnerTitle.textContent = won ? 'HAI VINTO LA PARTITA!' : 'VINCE LA CPU';
    this.el.finalBlue.textContent = String(this.scoreBlue);
    this.el.finalRed.textContent = String(this.scoreRed);
    this.el.statShots.textContent = String(this.stats.shots);
    this.el.statSaves.textContent = String(this.stats.saves);
    this.el.statPower.textContent = String(this.stats.powerShots);
    this.el.statTime.textContent = this._formatTime(this.matchTime);
    this.el.overlayGameOver.classList.remove('hidden');
  }

  // --- Main loop ---

  _loop(now) {
    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.elapsedTime += rawDt;

    if (this.toastTimer > 0) {
      this.toastTimer -= rawDt;
      if (this.toastTimer <= 0) this.el.stageToast.classList.add('hidden');
    }

    if (this.state !== 'paused') {
      if (this.hitStopTimer > 0) {
        this.hitStopTimer -= rawDt;
      } else {
        const fixedDt = 1 / 120;
        this.accumulator += rawDt;
        let substeps = 0;
        while (this.accumulator >= fixedDt && substeps < 8) {
          this._fixedUpdate(fixedDt);
          this.accumulator -= fixedDt;
          substeps++;
        }
      }
      this._updateEffects(rawDt);
    }

    // Screen shake & shake cooldown decay
    this.shakeMag = Math.max(0, this.shakeMag - rawDt * 28);
    this.shakeCooldown = Math.max(0, this.shakeCooldown - rawDt);
    const shakeX = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;
    const shakeY = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;

    this.renderer.render({
      rods: this.rods,
      ball: this.ball,
      activePlayerRodId: PLAYER_ROD_IDS[this.activePlayerSlot],
      secondPlayerRodId: this._getSecondHandRodId(),
      activeAiRodId: this.ai.activeRodId,
      particles: this.particles,
      callouts: this.callouts,
      shakeX,
      shakeY,
      time: this.elapsedTime,
      state: this.state,
    });

    requestAnimationFrame(this._loop);
  }

  _updatePlayerRods(dt) {
    const activeRodId = PLAYER_ROD_IDS[this.activePlayerSlot];
    const secondRodId = this._getSecondHandRodId();
    const isPro = this.settings.controlProfile === 'pro2hand';
    const secondMoveDir = (this.secondDownHeld ? 1 : 0) - (this.secondUpHeld ? 1 : 0);
    // Calmer, much more controllable W/S speed for precise goalkeeper positioning
    const secondSpeed = 340 * (this.settings.secondHandSens || 1.0);

    for (const id of PLAYER_ROD_IDS) {
      const rod = this.rods[id];
      const prevY = rod.y;

      // Update Stop/Ammortizza flag cleanly
      rod.dampening = isPro && this.stopHeld && id === activeRodId &&
        rod.state !== 'charging' && rod.state !== 'backCharging';

      if (id === activeRodId && this.mouseActive) {
        const targetY = Math.max(rod.minY, Math.min(rod.maxY, this.activeRodTargetY));

        // Ultra-responsive smooth follow
        const alpha = 1 - Math.exp(-32 * dt);
        rod.y += (targetY - rod.y) * alpha;

        // Bumper feedback when sliding hard into top/bottom springs
        const speed = Math.abs(rod.y - prevY) / Math.max(dt, 0.001);
        if (rod.y <= rod.minY + 1.2 && targetY <= rod.minY + 1 && speed > 220) {
          rod.bumperFlashTop = 1;
          sound.playBumper(Math.min(1, speed / 900));
        } else if (rod.y >= rod.maxY - 1.2 && targetY >= rod.maxY - 1 && speed > 220) {
          rod.bumperFlashBot = 1;
          sound.playBumper(Math.min(1, speed / 900));
        }
      } else if (id === secondRodId && secondMoveDir !== 0 && !rod.raised) {
        const inv = this.settings.invertY ? -1 : 1;
        const nextY = rod.y + secondMoveDir * inv * secondSpeed * dt;
        rod.y = Math.max(rod.minY, Math.min(rod.maxY, nextY));
        if (rod.y <= rod.minY + 1 && nextY < rod.minY) {
          rod.bumperFlashTop = 0.85;
          sound.playBumper(0.5);
        } else if (rod.y >= rod.maxY - 1 && nextY > rod.maxY) {
          rod.bumperFlashBot = 0.85;
          sound.playBumper(0.5);
        }
      } else {
        // Gentle idle clamp for untouched player rods
        rod.y = Math.max(rod.minY, Math.min(rod.maxY, rod.y));
      }
      rod.velY = dt > 0 ? (rod.y - prevY) / dt : 0;
    }
  }

  _fixedUpdate(dt) {
    const callbacks = {
      onChargeTick: (c) => sound.playChargeTick(c),
      onWallHit: (intensity) => sound.playWallHit(intensity),
      onPostHit: (intensity, px, py) => {
        sound.playPostClang(intensity);
        this._spawnSparks(px, py, 6, '#e6eef5', 60, 190);
        if (intensity > 0.5) this.shakeMag = Math.max(this.shakeMag, 4.5);
      },
      onKick: ({ rod, figX, figY, power, isSuper, isBackKick, wasSave }) => {
        sound.playKick(power, isSuper);
        this._spawnRing(
          figX, figY,
          isSuper ? '#ffdc6e' : (isBackKick ? '#9fd3ff' : '#ffffff'),
          isSuper ? 26 : 18
        );
        this._spawnSparks(
          figX, figY,
          isSuper ? 14 : (isBackKick ? 7 : 6),
          isSuper ? '#ffe285' : (isBackKick ? '#bfe0ff' : '#e6f2ff'),
          90, isSuper ? 360 : 220
        );
        if (isBackKick && rod.team === 'blue') {
          this._addCallout('TACCO!', figX - 24, figY - 26, '#a9d6ff');
        }
        if (isSuper) {
          this.shakeMag = Math.max(this.shakeMag, 6.5);
          this.hitStopTimer = 0.022;
          if (rod.team === 'blue') {
            this.stats.powerShots++;
            this._addCallout('SUPER TIRO!', figX + 34, figY - 26, '#ffe066');
          }
        }
        if (wasSave && rod.team === 'blue') {
          this.stats.saves++;
          this._addCallout('PARATA!', figX + 24, figY - 24, '#79c2ff');
        }
      },
      onBlock: ({ rod, figX, figY, intensity, wasSave }) => {
        sound.playBlock(intensity);
        if (intensity > 0.35) {
          this._spawnSparks(figX, figY, 4, '#dfe8ee', 40, 140);
        }
        if (wasSave && rod.team === 'blue') {
          this.stats.saves++;
          this._addCallout('PARATA!', figX + 22, figY - 22, '#79c2ff');
        }
      },
      onTrap: ({ rod, figX, figY, wasSave }) => {
        sound.playStopTrap();
        this._spawnRing(figX, figY, '#4ade80', 16);
        if (rod.team === 'blue') {
          this._addCallout('STOP!', figX + 22, figY - 22, '#86efac');
          if (wasSave) this.stats.saves++;
        }
      },
      onGoal: (team) => this._handleGoal(team),
      onDeadlock: () => {
        launchKickoffBall(this.ball);
        this._spawnRing(TABLE.centerX, TABLE.centerY, '#ffe066', 24);
        this._showToast('Palla bloccata — rimessa a centrocampo!', 1.4);
        sound.playKickoff();
      },
    };

    if (this.state === 'menu') {
      // Subtle animated attract motion behind the start card
      this.ai.update(dt, this.ball, this.rods, 'medium');
      for (const id of PLAYER_ROD_IDS) {
        const rod = this.rods[id];
        const wave = Math.sin(this.elapsedTime * 1.15 + id * 0.9) * 58;
        const targetY = Math.max(rod.minY, Math.min(rod.maxY, TABLE.centerY + wave));
        const prevY = rod.y;
        rod.y += (targetY - rod.y) * Math.min(1, dt * 6);
        rod.velY = (rod.y - prevY) / dt;
      }
      stepRodAngles(this.rods, dt);
      stepPhysics(this.ball, this.rods, dt, false, {});
      if (Math.hypot(this.ball.vx, this.ball.vy) < 190) {
        const ang = (Math.random() - 0.5) * 0.9;
        const dir = this.ball.x > TABLE.centerX ? -1 : 1;
        this.ball.vx = Math.cos(ang) * 320 * dir;
        this.ball.vy = Math.sin(ang) * 280;
      }
      updateBallTrail(this.ball, dt);
      return;
    }

    if (this.state === 'kickoff') {
      this._updatePlayerRods(dt);
      this.ai.update(dt, this.ball, this.rods, this.settings.difficulty);
      stepRodAngles(this.rods, dt, callbacks);
      if (this.kickoffOwner === 'red') {
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this._triggerKickoffLaunch('red');
        }
      }
      return;
    }

    if (this.state === 'playing') {
      this.matchTime += dt;
      this._updatePlayerRods(dt);
      this.ai.update(dt, this.ball, this.rods, this.settings.difficulty);
      stepRodAngles(this.rods, dt, callbacks);
      stepPhysics(this.ball, this.rods, dt, true, callbacks);
      updateBallTrail(this.ball, dt);

      // Update timer text lightly (~every second)
      if (Math.floor(this.matchTime * 10) % 5 === 0) {
        this.el.matchTimer.textContent = this._formatTime(this.matchTime);
      }
      return;
    }

    if (this.state === 'goal') {
      stepRodAngles(this.rods, dt);
      // Let the ball softly rattle inside the goal pocket net
      stepPhysics(this.ball, this.rods, dt, false, { onWallHit: (k) => sound.playWallHit(k * 0.6) });
      updateBallTrail(this.ball, dt);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        if (this.scoreBlue >= this.settings.targetScore || this.scoreRed >= this.settings.targetScore) {
          this._finishMatch();
        } else {
          this._startKickoff(this.kickoffOwner);
        }
      }
    }
  }

  _updateEffects(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.shape === 'rect') {
        p.vx *= Math.exp(-1.2 * dt);
        p.vy += 120 * dt;
        p.rot += p.vRot * dt;
      } else if (p.shape === 'dot') {
        p.vx *= Math.exp(-3.5 * dt);
        p.vy *= Math.exp(-3.5 * dt);
      }
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= dt;
      c.y += c.vy * dt;
      c.vy *= Math.exp(-2.2 * dt);
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__biliardino = new BiliardinoGame();
});
