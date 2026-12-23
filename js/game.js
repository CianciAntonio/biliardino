// Main game controller: loop, input, configurable keybinds, HUD, and state machine

import {
  BIND_ACTIONS,
  DIFFICULTY_META,
  PLAYER_ROD_IDS,
  RED_PLAYER_ROD_IDS,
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
import { BiliardinoRenderer, detectBrowserGpu } from './renderer.js';
import {
  BiliardinoNetwork,
  buildInviteUrl,
  getRoomCodeFromUrl,
  normalizeRoomCode,
} from './network.js';

class BiliardinoGame {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.renderer = new BiliardinoRenderer(this.canvas);
    this.ai = new FoosballAI();

    this.settings = loadSettings();
    sound.setEnabled(this.settings.sound);
    this.renderer.setQuality(this.settings.graphicsQuality);
    this.renderer.setTableView(this.settings.tableView);
    this.gpuInfo = detectBrowserGpu();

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
    this.secondRodTargetY = null;
    this.lastSecondRodId = -1;
    this.manualOverrideTimer = 0; // brief grace window when manually overriding Auto-Focus
    this.syncTargetsY = [TABLE.centerY, TABLE.centerY, TABLE.centerY, TABLE.centerY];
    this.ownShotActive = false;   // true while local player's forward shot is flying past own forward rods
    this.ownShotFromSlot = -1;

    // Mouse tracking (Pointer Lock keeps cursor trapped inside table; anchored fallback otherwise)
    this.mouseActive = false;
    this.isPointerLocked = false;
    this.manualUnlockPending = false;
    this.hasLastClientY = false;
    this.lastClientY = 0;
    this.activeRodTargetY = this.rods[PLAYER_ROD_IDS[this.activePlayerSlot]].y;

    // Network / PvP WebRTC state
    this.mode = 'cpu'; // 'cpu' | 'pvp-host' | 'pvp-guest'
    this.network = new BiliardinoNetwork({
      onStatus: (status, msg) => this._onNetStatus(status, msg),
      onRoomReady: (code) => this._onNetRoomReady(code),
      onConnected: (role) => this._onNetConnected(role),
      onDisconnected: () => this._onNetDisconnected(),
      onPing: (ms) => this._onNetPing(ms),
      onMessage: (data) => this._onNetMessage(data),
    });
    this.remoteInput = {
      activeSlot: 2,
      activeY: TABLE.centerY,
      secondRodId: 7,
      secondY: TABLE.centerY,
      syncYs: null,
      dampening: false,
    };
    this.netSnapshot = null; // latest host snapshot received by guest
    this.lastSnapSent = 0;
    this.lastInputSent = 0;
    this.remoteChargingRodId = -1;

    // Match state
    this.state = 'menu'; // 'menu' | 'kickoff' | 'playing' | 'goal' | 'paused' | 'gameover'
    this.prevStateBeforeSettings = null;
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.setsBlue = 0;
    this.setsRed = 0;
    this.currentSet = 1;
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

    // Auto-open streamlined 1-click Invite screen if user arrived via ?room=XXXXX link
    const invitedRoom = getRoomCodeFromUrl();
    if (invitedRoom) {
      this._openInviteScreen(invitedRoom);
    }

    // Start fixed-timestep loop with render interpolation
    this.lastFrameTime = performance.now();
    this.accumulator = 0;
    this._prevBallX = this.ball.x;
    this._prevBallY = this.ball.y;
    this._prevRodY = this.rods.map((r) => r.y);
    this._prevRodAngle = this.rods.map((r) => r.angle);
    this._hasPrevState = false;
    this._lastDisplayedSecond = -1;
    this._dirtyWhilePaused = true;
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
      overlayPvp: document.getElementById('overlayPvp'),
      overlayInvite: document.getElementById('overlayInvite'),
      inviteRoomCode: document.getElementById('inviteRoomCode'),
      inviteStatusDot: document.getElementById('inviteStatusDot'),
      inviteStatusText: document.getElementById('inviteStatusText'),
      btnConfirmJoin: document.getElementById('btnConfirmJoin'),
      btnCancelInvite: document.getElementById('btnCancelInvite'),
      hostRoomPanel: document.getElementById('hostRoomPanel'),
      hostRoomCode: document.getElementById('hostRoomCode'),
      hostInvitePreview: document.getElementById('hostInvitePreview'),
      inputRoomCode: document.getElementById('inputRoomCode'),
      pvpStatusDot: document.getElementById('pvpStatusDot'),
      pvpStatusText: document.getElementById('pvpStatusText'),
      btnStartPvpMatch: document.getElementById('btnStartPvpMatch'),
      btnCopyCode: document.getElementById('btnCopyCode'),
      btnCopyLink: document.getElementById('btnCopyLink'),
      labelLeft: document.getElementById('labelLeft'),
      labelRight: document.getElementById('labelRight'),
      badgeLeft: document.getElementById('badgeLeft'),
      badgeRight: document.getElementById('badgeRight'),
      seriesBadge: document.getElementById('seriesBadge'),
      pingBadge: document.getElementById('pingBadge'),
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
      finalSeriesNote: document.getElementById('finalSeriesNote'),
      statShots: document.getElementById('statShots'),
      statSaves: document.getElementById('statSaves'),
      statPower: document.getElementById('statPower'),
      statTime: document.getElementById('statTime'),
      bindList: document.getElementById('bindList'),
      bindHint: document.getElementById('bindHint'),
      selectMouseMode: document.getElementById('selectMouseMode'),
      selectRodMode: document.getElementById('selectRodMode'),
      selectSecondHand: document.getElementById('selectSecondHand'),
      startTargetSelect: document.getElementById('startTargetSelect'),
      pvpTargetSelect: document.getElementById('pvpTargetSelect'),
      settingsTargetSelect: document.getElementById('settingsTargetSelect'),
      rowSecondHandTarget: document.getElementById('rowSecondHandTarget'),
      rowSecondHandSens: document.getElementById('rowSecondHandSens'),
      rangeSecondSens: document.getElementById('rangeSecondSens'),
      secondSensVal: document.getElementById('secondSensVal'),
      selectWheelMode: document.getElementById('selectWheelMode'),
      rangeSensitivity: document.getElementById('rangeSensitivity'),
      sensitivityVal: document.getElementById('sensitivityVal'),
      checkLockMouse: document.getElementById('checkLockMouse'),
      checkInvertY: document.getElementById('checkInvertY'),
      checkWrapRods: document.getElementById('checkWrapRods'),
      checkSound: document.getElementById('checkSound'),
      gpuStatusDot: document.getElementById('gpuStatusDot'),
      gpuStatusText: document.getElementById('gpuStatusText'),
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
    blurClick('btnPlay', () => {
      this._leavePvpToCpu(false);
      this.startNewMatch();
    });
    blurClick('btnRematch', () => this._handleRematch());
    blurClick('btnRestart', () => this._handleRestart());
    blurClick('btnPauseRestart', () => this._handleRestart());
    blurClick('btnPauseHome', () => this._returnToMainMenu());
    blurClick('btnOverHome', () => this._returnToMainMenu());
    blurClick('btnResume', () => this.resumeGame());
    blurClick('btnPause', () => this.togglePause());
    blurClick('btnSound', () => this.toggleSound());
    blurClick('btnFullscreen', () => this.toggleFullscreen());
    blurClick('kickoffPrompt', () => this._triggerKickoffLaunch(this._getLocalTeam()));

    // PvP Lobby controls
    blurClick('btnOpenPvp', () => this.openPvpLobby());
    blurClick('btnClosePvp', () => this.closePvpLobby());
    blurClick('btnLeavePvp', () => this._leavePvpToCpu(true));
    blurClick('btnCreateRoom', () => this._hostCreateRoom());
    blurClick('btnJoinRoom', () => this._guestJoinRoom());
    blurClick('btnStartPvpMatch', () => this._hostStartPvpMatch());
    blurClick('btnCopyCode', () => this._copyText(this.network.roomCode, 'Codice copiato!'));
    blurClick('btnCopyLink', () => {
      if (this.network.roomCode) {
        this._copyInviteLinkWithFeedback(this.network.roomCode);
      }
    });
    blurClick('btnConfirmJoin', () => this._confirmInviteJoin());
    blurClick('btnCancelInvite', () => this._cancelInviteScreen());
    this.el.inputRoomCode.addEventListener('input', (e) => {
      e.target.value = normalizeRoomCode(e.target.value);
    });
    this.el.inputRoomCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._guestJoinRoom();
      }
    });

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
    const wireTargetSelect = (el) => {
      if (!el) return;
      el.addEventListener('change', (e) => {
        this.settings.targetScore = Math.min(12, Math.max(5, Number(e.target.value) || 5));
        this._persistAndRefreshSettings();
      });
    };
    wireTargetSelect(this.el.startTargetSelect);
    wireTargetSelect(this.el.pvpTargetSelect);
    wireTargetSelect(this.el.settingsTargetSelect);

    const onSeriesChange = (val) => {
      this.settings.seriesFormat = [1, 3, 5].includes(Number(val)) ? Number(val) : 1;
      this._persistAndRefreshSettings();
    };
    wireSegmented('startSeries', onSeriesChange);
    wireSegmented('pvpSeries', onSeriesChange);
    wireSegmented('settingsSeries', onSeriesChange);
    wireSegmented('settingsProfile', (val) => {
      this.settings.controlProfile = val;
      if (val !== 'pro2hand') {
        this.secondUpHeld = false;
        this.secondDownHeld = false;
        this.stopHeld = false;
      }
      this._persistAndRefreshSettings();
    });
    wireSegmented('settingsGraphics', (val) => {
      this.settings.graphicsQuality = val;
      this.renderer.setQuality(val);
      this._dirtyWhilePaused = true;
      this._persistAndRefreshSettings();
    });
    const onTableViewChange = (val) => {
      if (val !== 'opaco3d' && val !== 'opaco2d' && val !== 'classic') return;
      this.settings.tableView = val;
      this.renderer.setTableView(val);
      this._dirtyWhilePaused = true;
      this._persistAndRefreshSettings();
    };
    wireSegmented('hudTableView', onTableViewChange);
    wireSegmented('startTableView', onTableViewChange);
    wireSegmented('settingsTableView', onTableViewChange);

    // Settings inputs
    this.el.selectRodMode.addEventListener('change', (e) => {
      this.settings.rodSelectMode = e.target.value;
      this.manualOverrideTimer = 0;
      this._syncTargetsFromRods();
      this._persistAndRefreshSettings();
    });
    this.el.selectSecondHand.addEventListener('change', (e) => {
      this.settings.secondHandTarget = e.target.value;
      this._persistAndRefreshSettings();
    });
    this.el.rangeSecondSens.addEventListener('input', (e) => {
      this.settings.secondHandSens = Number(e.target.value);
      this.el.secondSensVal.textContent = `${this.settings.secondHandSens.toFixed(1)}×`;
      saveSettings(this.settings);
    });
    this.el.selectWheelMode.addEventListener('change', (e) => {
      this.settings.wheelMode = e.target.value;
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
    window.addEventListener('resize', () => { this._dirtyWhilePaused = true; });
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
    this.el.selectRodMode.value = this.settings.rodSelectMode;
    this.el.selectSecondHand.value = this.settings.secondHandTarget;
    this.el.rangeSecondSens.value = String(this.settings.secondHandSens);
    this.el.secondSensVal.textContent = `${this.settings.secondHandSens.toFixed(1)}×`;
    this.el.selectWheelMode.value = this.settings.wheelMode;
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
    setSeg('startSeries', this.settings.seriesFormat);
    setSeg('pvpSeries', this.settings.seriesFormat);
    setSeg('settingsSeries', this.settings.seriesFormat);
    const tsStr = String(this.settings.targetScore);
    if (this.el.startTargetSelect) this.el.startTargetSelect.value = tsStr;
    if (this.el.pvpTargetSelect) this.el.pvpTargetSelect.value = tsStr;
    if (this.el.settingsTargetSelect) this.el.settingsTargetSelect.value = tsStr;
    setSeg('settingsProfile', this.settings.controlProfile);
    setSeg('settingsGraphics', this.settings.graphicsQuality);
    setSeg('hudTableView', this.settings.tableView);
    setSeg('startTableView', this.settings.tableView);
    setSeg('settingsTableView', this.settings.tableView);

    if (this.el.gpuStatusDot && this.el.gpuStatusText && this.gpuInfo) {
      this.el.gpuStatusDot.className = `pvp-status-dot ${this.gpuInfo.accelerated ? 'connected' : 'error'}`;
      this.el.gpuStatusText.textContent = this.gpuInfo.accelerated
        ? `Accelerazione GPU browser attiva (${this.gpuInfo.label})`
        : `Accelerazione GPU disattivata nel browser (${this.gpuInfo.label}). Per attivarla: Impostazioni browser → Sistema → "Usa accelerazione grafica", oppure usa "Prestazioni (FPS)".`;
    }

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
    const wMode = this.settings.wheelMode;
    const secLabel = this.settings.secondHandTarget === 'gk' ? 'Portiere' : '2ª asta';
    const secKey = wMode === 'secondHand'
      ? `Rotella / ${formatBinding(b.secondUp)}·${formatBinding(b.secondDown)}`
      : `${formatBinding(b.secondUp)}/${formatBinding(b.secondDown)}`;
    this.el.legendSecondWrap.classList.toggle('hidden', !isPro && wMode !== 'secondHand');
    this.el.legendStopWrap.classList.toggle('hidden', !isPro);
    this.el.legendSecond.textContent = isPro ? secKey : 'Rotella';
    this.el.legendSecondLabel.textContent = secLabel;
    this.el.legendStop.textContent = formatBinding(b.stopBall);

    const preview = [
      `<span><kbd>${formatBinding(b.prevRod)}</kbd><kbd>${formatBinding(b.nextRod)}</kbd> Cambia asta</span>`,
      `<span><kbd>${formatBinding(b.shoot)}</kbd> Avanti</span>`,
      `<span><kbd>${formatBinding(b.backShoot)}</kbd> Indietro</span>`,
    ];
    if (isPro || wMode === 'secondHand') {
      preview.push(`<span><kbd>${isPro ? secKey : 'Rotella'}</kbd> ${secLabel}</span>`);
    }
    if (isPro) {
      preview.push(`<span><kbd>${formatBinding(b.stopBall)}</kbd> Controllo</span>`);
    }
    preview.push(`<span><kbd>${formatBinding(b.shake)}</kbd> Scuoti</span>`);
    preview.push(`<span><kbd>${formatBinding(b.kickoff)}</kbd> Lancio</span>`);
    this.el.startKeysPreview.innerHTML = preview.join('');

    this._syncKickoffPrompt();
  }

  _syncHudUI() {
    // Only show CPU difficulty when not in PvP
    const isPvp = this.mode === 'pvp-host' || this.mode === 'pvp-guest';
    const isGuest = this.mode === 'pvp-guest';
    this.el.scoreBlue.textContent = String(isGuest ? this.scoreRed : this.scoreBlue);
    this.el.scoreRed.textContent = String(isGuest ? this.scoreBlue : this.scoreRed);
    this.el.labelLeft.textContent = isPvp ? (isGuest ? 'TU' : 'TU') : 'TU';
    this.el.labelRight.textContent = isPvp ? 'AVV.' : 'CPU';
    this.el.badgeLeft.className = 'team-badge ' + (isGuest ? 'team-red' : 'team-blue');
    this.el.badgeRight.className = 'team-badge ' + (isGuest ? 'team-blue' : 'team-red');
    this.el.targetLabel.textContent = `PRIMO A ${this.settings.targetScore}`;
    this.el.difficultyLabel.textContent = isPvp ? 'PVP ONLINE' : DIFFICULTY_META[this.settings.difficulty].label;
    const isSeries = this.settings.seriesFormat > 1;
    this.el.seriesBadge.classList.toggle('hidden', !isSeries);
    if (isSeries) {
      const leftSets = isGuest ? this.setsRed : this.setsBlue;
      const rightSets = isGuest ? this.setsBlue : this.setsRed;
      this.el.seriesBadge.textContent = `BO${this.settings.seriesFormat} · SET ${leftSets}–${rightSets}`;
    }
    this.el.pingBadge.classList.toggle('hidden', !isPvp);
    this.el.matchTimer.textContent = this._formatTime(this.matchTime);

    const rodIds = this._getLocalRodIds();
    const activeRod = this.rods[rodIds[this.activePlayerSlot]];
    this.el.activeRodName.textContent = activeRod ? activeRod.role.toUpperCase() : '';
    this.el.rodPips.forEach((pip, idx) => {
      pip.classList.toggle('active', idx === this.activePlayerSlot);
    });

    // Rebuild abacus beads to match targetScore (zero allocations & skip unchanged DOM writes)
    const renderBeads = (container, score, cls) => {
      const target = this.settings.targetScore;
      container.classList.toggle('compact', target >= 9);
      if (container.childElementCount !== target) {
        container.innerHTML = '';
        for (let i = 0; i < target; i++) {
          const d = document.createElement('span');
          d.className = 'bead';
          container.appendChild(d);
        }
      }
      const children = container.children;
      for (let i = 0; i < children.length; i++) {
        const desired = i < score ? `bead ${cls}` : 'bead';
        if (children[i].className !== desired) {
          children[i].className = desired;
        }
      }
    };
    const leftScore = isGuest ? this.scoreRed : this.scoreBlue;
    const rightScore = isGuest ? this.scoreBlue : this.scoreRed;
    renderBeads(this.el.beadsBlue, leftScore, isGuest ? 'filled-red' : 'filled-blue');
    renderBeads(this.el.beadsRed, rightScore, isGuest ? 'filled-blue' : 'filled-red');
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

  // --- Helpers for local vs mirrored Guest perspective ---

  _getLocalTeam() {
    return this.mode === 'pvp-guest' ? 'red' : 'blue';
  }

  _getLocalRodIds() {
    return this.mode === 'pvp-guest' ? RED_PLAYER_ROD_IDS : PLAYER_ROD_IDS;
  }

  // --- PvP Lobby & WebRTC Handlers ---

  _setPvpStatus(status, text) {
    this.el.pvpStatusDot.className = `pvp-status-dot ${status}`;
    this.el.pvpStatusText.textContent = text;
    if (this.el.inviteStatusDot && this.el.inviteStatusText) {
      this.el.inviteStatusDot.className = `pvp-status-dot ${status}`;
      this.el.inviteStatusText.textContent = text;
    }
    if (this.el.btnConfirmJoin && !this.el.overlayInvite.classList.contains('hidden')) {
      if (status === 'connecting') {
        this.el.btnConfirmJoin.disabled = true;
        this.el.btnConfirmJoin.textContent = 'CONNESSIONE…';
      } else if (status === 'connected') {
        this.el.btnConfirmJoin.disabled = true;
        this.el.btnConfirmJoin.textContent = 'PRONTO · ATTESA HOST';
      } else if (status === 'error' || status === 'disconnected') {
        this.el.btnConfirmJoin.disabled = false;
        this.el.btnConfirmJoin.textContent = 'RIPROVA';
      } else {
        this.el.btnConfirmJoin.disabled = false;
        this.el.btnConfirmJoin.textContent = 'ENTRA IN PARTITA';
      }
    }
  }

  _openInviteScreen(code) {
    const clean = normalizeRoomCode(code);
    this.invitedRoomCode = clean;
    this.el.inputRoomCode.value = clean;
    this.el.inviteRoomCode.textContent = clean;
    this.el.overlayStart.classList.add('hidden');
    this.el.overlayPvp.classList.add('hidden');
    this.el.overlayInvite.classList.remove('hidden');
    this._setPvpStatus('idle', 'Premi il pulsante per entrare subito in partita.');
  }

  _confirmInviteJoin() {
    sound.unlock();
    const code = this.invitedRoomCode || normalizeRoomCode(this.el.inputRoomCode.value);
    if (!code) return;
    this.mode = 'pvp-guest';
    this.network.joinRoom(code);
  }

  _cancelInviteScreen() {
    this.invitedRoomCode = '';
    this.el.inputRoomCode.value = '';
    this.network.disconnect();
    this.mode = 'cpu';
    this.el.overlayInvite.classList.add('hidden');
    this.el.overlayStart.classList.remove('hidden');
    try {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    } catch {}
    this._syncHudUI();
  }

  _copyInviteLinkWithFeedback(code) {
    const url = buildInviteUrl(code);
    this._copyText(url, 'Link di invito copiato!');
    if (this.el.btnCopyLink) {
      this.el.btnCopyLink.textContent = 'Link copiato! ✓';
      clearTimeout(this._copyLinkTimer);
      this._copyLinkTimer = setTimeout(() => {
        if (this.el.btnCopyLink) this.el.btnCopyLink.textContent = 'Copia link di invito';
      }, 1800);
    }
  }

  openPvpLobby() {
    sound.unlock();
    this._releasePointerLock();
    if (this.state === 'playing' || this.state === 'kickoff') {
      this.state = 'paused';
    }
    this.el.overlayPvp.classList.remove('hidden');
  }

  closePvpLobby() {
    this.el.overlayPvp.classList.add('hidden');
    if (this.mode === 'cpu' && this.state === 'paused') {
      this.el.overlayPause.classList.remove('hidden');
    }
  }

  _returnToMainMenu() {
    this._releasePointerLock();
    this.shootInputHeld = false;
    this.backShootInputHeld = false;
    this.secondUpHeld = false;
    this.secondDownHeld = false;
    this.stopHeld = false;
    this.chargingRodId = -1;
    this.ownShotActive = false;
    this.ownShotFromSlot = -1;
    this.invitedRoomCode = '';
    this.el.inputRoomCode.value = '';
    this.el.overlayInvite.classList.add('hidden');
    this._leavePvpToCpu(true);
    try {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    } catch {}
  }

  _leavePvpToCpu(showStart = true) {
    this.network.disconnect();
    this.mode = 'cpu';
    this.netSnapshot = null;
    this.remoteChargingRodId = -1;
    this.el.overlayPvp.classList.add('hidden');
    this.el.hostRoomPanel.classList.add('hidden');
    this.el.btnStartPvpMatch.classList.add('hidden');
    if (showStart) {
      this.state = 'menu';
      this.el.overlayPause.classList.add('hidden');
      this.el.overlayGameOver.classList.add('hidden');
      this.el.goalBanner.classList.add('hidden');
      this.el.kickoffPrompt.classList.add('hidden');
      this.el.overlayStart.classList.remove('hidden');
      this._syncHudUI();
    }
  }

  _hostCreateRoom() {
    sound.unlock();
    this.mode = 'pvp-host';
    this.el.btnStartPvpMatch.classList.add('hidden');
    this.el.hostRoomPanel.classList.remove('hidden');
    const code = this.network.createRoom();
    this.el.hostRoomCode.textContent = code || '-----';
  }

  _guestJoinRoom() {
    sound.unlock();
    const code = normalizeRoomCode(this.el.inputRoomCode.value);
    this.el.inputRoomCode.value = code;
    this.mode = 'pvp-guest';
    this.el.hostRoomPanel.classList.add('hidden');
    this.el.btnStartPvpMatch.classList.add('hidden');
    this.network.joinRoom(code);
  }

  _copyText(text, successMsg) {
    if (!text) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => this._showToast(successMsg, 1.3))
        .catch(() => this._showToast(text, 2.2));
    } else {
      this._showToast(text, 2.2);
    }
  }

  _onNetStatus(status, message) {
    this._setPvpStatus(status, message || 'Pronto.');
  }

  _onNetRoomReady(code) {
    this.el.hostRoomCode.textContent = code;
    if (this.el.hostInvitePreview) {
      this.el.hostInvitePreview.textContent = buildInviteUrl(code);
    }
    this.el.hostRoomPanel.classList.remove('hidden');
  }

  _onNetConnected(role) {
    if (role === 'host') {
      this.mode = 'pvp-host';
      this.el.btnStartPvpMatch.classList.remove('hidden');
      this._setPvpStatus('connected', 'Avversario connesso! Premi "Avvia partita PvP".');
    } else {
      this.mode = 'pvp-guest';
      this._setPvpStatus('connected', 'Connesso! In attesa che l’Host avvii la partita…');
    }
  }

  _onNetDisconnected() {
    this._releasePointerLock();
    this._showToast('Avversario disconnesso!', 2.4);
    this.el.btnStartPvpMatch.classList.add('hidden');
    if (this.mode !== 'cpu') {
      this.state = 'paused';
      this.el.overlayInvite.classList.add('hidden');
      this.el.overlayPvp.classList.remove('hidden');
      this._setPvpStatus('disconnected', 'Avversario disconnesso. Puoi creare o raggiungere un’altra stanza.');
    }
  }

  _onNetPing(ms) {
    this.el.pingBadge.textContent = `${ms} ms`;
  }

  _hostStartPvpMatch() {
    if (this.mode !== 'pvp-host' || !this.network.connected) return;
    this.el.overlayPvp.classList.add('hidden');
    this.network.send({
      type: 'start',
      targetScore: this.settings.targetScore,
      seriesFormat: this.settings.seriesFormat,
    });
    this.startNewMatch();
  }

  _handleRestart() {
    if (this.mode === 'pvp-host') {
      this._hostStartPvpMatch();
    } else if (this.mode === 'pvp-guest') {
      this.network.send({ type: 'action', action: 'restart' });
    } else {
      this.startNewMatch();
    }
  }

  _handleRematch() {
    if (this.mode === 'pvp-host') {
      this._hostStartPvpMatch();
    } else if (this.mode === 'pvp-guest') {
      this.network.send({ type: 'action', action: 'restart' });
      this._showToast('Richiesta rivincita inviata…', 1.4);
    } else {
      this.startNewMatch();
    }
  }

  _onNetMessage(msg) {
    if (msg.type === 'full') {
      this._setPvpStatus('error', 'La stanza è già piena (1 vs 1).');
      this.network.disconnect(true);
      return;
    }

    if (this.mode === 'pvp-host') {
      if (msg.type === 'input') {
        this.remoteInput.activeSlot = Math.max(0, Math.min(3, Number(msg.slot) || 0));
        this.remoteInput.activeY = Number(msg.y) || TABLE.centerY;
        this.remoteInput.secondRodId = Number(msg.secondRodId);
        this.remoteInput.secondY = Number(msg.secondY) || TABLE.centerY;
        this.remoteInput.syncYs = Array.isArray(msg.syncYs) ? msg.syncYs : null;
        this.remoteInput.dampening = !!msg.damp;
      } else if (msg.type === 'action') {
        this._handleRemoteGuestAction(msg.action);
      }
      return;
    }

    if (this.mode === 'pvp-guest') {
      if (msg.type === 'start') {
        this.settings.targetScore = msg.targetScore || this.settings.targetScore;
        this.settings.seriesFormat = msg.seriesFormat || 1;
        this.el.overlayPvp.classList.add('hidden');
        this.el.overlayInvite.classList.add('hidden');
        this.startNewMatch(true);
      } else if (msg.type === 'snap') {
        this._receiveHostSnapshot(msg);
      } else if (msg.type === 'evt') {
        this._handleHostEvent(msg);
      }
    }
  }

  _handleRemoteGuestAction(action) {
    const redSlot = this.remoteInput.activeSlot;
    const redRodId = RED_PLAYER_ROD_IDS[redSlot];
    const rod = this.rods[redRodId];
    if (!rod) return;

    if (action === 'chargeFwd' && (this.state === 'playing' || this.state === 'kickoff')) {
      if (rod.state !== 'swing' && rod.state !== 'backSwing') {
        rod.state = 'charging';
        rod.charge = 0.06;
        this.remoteChargingRodId = redRodId;
      }
    } else if (action === 'chargeBack' && (this.state === 'playing' || this.state === 'kickoff')) {
      if (rod.state !== 'swing' && rod.state !== 'backSwing') {
        rod.state = 'backCharging';
        rod.charge = 0.06;
        this.remoteChargingRodId = redRodId;
      }
    } else if (action === 'release') {
      if (this.remoteChargingRodId >= 0) {
        releaseRodShot(this.rods[this.remoteChargingRodId]);
        this.remoteChargingRodId = -1;
      }
    } else if (action === 'cancel') {
      if (this.remoteChargingRodId >= 0) {
        cancelRodCharge(this.rods[this.remoteChargingRodId]);
        this.remoteChargingRodId = -1;
      }
    } else if (action === 'shake') {
      if (this.state === 'playing' && this.shakeCooldown <= 0) {
        this._triggerTableShake();
      }
    } else if (action === 'kickoff') {
      if (this.state === 'kickoff' && this.kickoffOwner === 'red') {
        this._triggerKickoffLaunch('red');
      }
    } else if (action === 'restart') {
      this._hostStartPvpMatch();
    }
  }

  _receiveHostSnapshot(snap) {
    this.netSnapshot = snap;
    if (snap.m) {
      const m = snap.m;
      const prevState = this.state;
      const prevKickoff = this.kickoffOwner;
      const prevSb = this.scoreBlue;
      const prevSr = this.scoreRed;
      const prevSetB = this.setsBlue;
      const prevSetR = this.setsRed;
      const prevCs = this.currentSet;
      const prevSf = this.settings.seriesFormat;
      const prevTs = this.settings.targetScore;

      this.scoreBlue = m.sb;
      this.scoreRed = m.sr;
      if (typeof m.setB === 'number') this.setsBlue = m.setB;
      if (typeof m.setR === 'number') this.setsRed = m.setR;
      if (typeof m.cs === 'number') this.currentSet = m.cs;
      if (typeof m.sf === 'number') this.settings.seriesFormat = m.sf;
      this.matchTime = m.t;
      this.kickoffOwner = m.ko;
      if (m.ts) this.settings.targetScore = m.ts;
      if (m.s !== 'paused' && prevState !== 'paused') {
        this.state = m.s;
      }

      if (this.state !== prevState || this.kickoffOwner !== prevKickoff) {
        this._syncKickoffPrompt();
      }
      const hudChanged =
        this.scoreBlue !== prevSb ||
        this.scoreRed !== prevSr ||
        this.setsBlue !== prevSetB ||
        this.setsRed !== prevSetR ||
        this.currentSet !== prevCs ||
        this.settings.seriesFormat !== prevSf ||
        this.settings.targetScore !== prevTs ||
        this.state !== prevState;
      if (hudChanged) {
        this._syncHudUI();
      } else {
        const curSec = Math.floor(this.matchTime);
        if (curSec !== this._lastDisplayedSecond) {
          this._lastDisplayedSecond = curSec;
          this.el.matchTimer.textContent = this._formatTime(curSec);
        }
      }
    }
  }

  _handleHostEvent(evt) {
    switch (evt.name) {
      case 'kick': {
        sound.playKick(evt.power, evt.isSuper);
        this._spawnRing(
          evt.x, evt.y,
          evt.isSuper ? '#ffdc6e' : (evt.isBackKick ? '#9fd3ff' : '#ffffff'),
          evt.isSuper ? 26 : 18
        );
        this._spawnSparks(evt.x, evt.y, evt.isSuper ? 14 : 6, evt.isSuper ? '#ffe285' : '#e6f2ff', 90, evt.isSuper ? 360 : 220);
        if (!evt.isBackKick && evt.team === 'red' && typeof evt.rodId === 'number') {
          const kickedSlot = RED_PLAYER_ROD_IDS.indexOf(evt.rodId);
          if (kickedSlot >= 0) {
            this.ownShotActive = true;
            this.ownShotFromSlot = kickedSlot;
            this._syncRaisedRods();
          }
        }
        if (evt.isBackKick && evt.team === 'red') {
          this._addCallout('TACCO!', evt.x + 24, evt.y - 26, '#a9d6ff');
        }
        if (evt.isSuper) {
          this.shakeMag = Math.max(this.shakeMag, 6.5);
          if (evt.team === 'red') {
            this.stats.powerShots++;
            this._addCallout('SUPER TIRO!', evt.x - 34, evt.y - 26, '#ffe066');
          }
        }
        if (evt.wasSave && evt.team === 'red') {
          this.stats.saves++;
          this._addCallout('PARATA!', evt.x - 24, evt.y - 24, '#79c2ff');
        }
        break;
      }
      case 'block': {
        sound.playBlock(evt.intensity);
        if (evt.intensity > 0.35) this._spawnSparks(evt.x, evt.y, 4, '#dfe8ee', 40, 140);
        if (evt.wasSave && evt.team === 'red') {
          this.stats.saves++;
          this._addCallout('PARATA!', evt.x - 22, evt.y - 22, '#79c2ff');
        }
        break;
      }
      case 'trap': {
        sound.playStopTrap();
        this._spawnRing(evt.x, evt.y, '#4ade80', 16);
        if (evt.team === 'red') {
          this._addCallout('CONTROLLO!', evt.x - 22, evt.y - 22, '#86efac');
          if (evt.wasSave) this.stats.saves++;
        }
        break;
      }
      case 'wall':
        sound.playWallHit(evt.intensity);
        break;
      case 'post':
        sound.playPostClang(evt.intensity);
        this._spawnSparks(evt.x, evt.y, 6, '#e6eef5', 60, 190);
        if (evt.intensity > 0.5) this.shakeMag = Math.max(this.shakeMag, 4.5);
        break;
      case 'shake':
        sound.playTableShake();
        this.shakeMag = Math.max(this.shakeMag, 14);
        this._spawnRing(evt.x, evt.y, '#e8d8b0', 22);
        this._spawnSparks(evt.x, evt.y, 8, '#f0e4c8', 60, 180);
        this._showToast('Colpo al tavolo!', 0.7);
        break;
      case 'kickoff':
        sound.playKickoff();
        this.el.kickoffPrompt.classList.add('hidden');
        this._spawnRing(TABLE.centerX, TABLE.centerY, '#ffe066', 28);
        this._spawnSparks(TABLE.centerX, TABLE.centerY, 10, '#fff2b2', 70, 210);
        this._showToast(evt.msg || 'Lancio a centrocampo!', 1.0);
        break;
      case 'goal': {
        this.scoreBlue = evt.sb;
        this.scoreRed = evt.sr;
        this.kickoffOwner = evt.ko;
        const guestScored = evt.team === 'red';
        this.el.goalBanner.className = 'goal-banner ' + (guestScored ? 'red' : 'blue');
        this.el.goalText.textContent = guestScored ? 'GOL!' : 'GOL AVVERSARIO';
        this.el.goalSub.textContent = guestScored ? 'Grande punto per te!' : 'L’avversario segna!';
        this.el.goalBanner.classList.remove('hidden');
        this._spawnConfetti(evt.team);
        this.shakeMag = 10;
        sound.playGoal(guestScored);
        this._syncHudUI();
        break;
      }
      case 'setWon': {
        this.setsBlue = evt.setB;
        this.setsRed = evt.setR;
        this.currentSet = evt.cs;
        const guestWonSet = evt.team === 'red';
        this.el.goalBanner.className = 'goal-banner ' + (guestWonSet ? 'red' : 'blue');
        this.el.goalText.textContent = guestWonSet ? `SET ${evt.cs} VINTO!` : `SET ${evt.cs} AVVERSARIO`;
        this.el.goalSub.textContent = `Serie ${this.setsRed}–${this.setsBlue} · Prossimo set…`;
        this.el.goalBanner.classList.remove('hidden');
        this._spawnConfetti(evt.team);
        sound.playGoal(guestWonSet);
        this._syncHudUI();
        break;
      }
      case 'kickoffWait':
        this.el.goalBanner.classList.add('hidden');
        this.state = 'kickoff';
        this.kickoffOwner = evt.ko;
        this._syncKickoffPrompt();
        break;
      case 'gameover':
        this.scoreBlue = evt.sb;
        this.scoreRed = evt.sr;
        if (typeof evt.setB === 'number') this.setsBlue = evt.setB;
        if (typeof evt.setR === 'number') this.setsRed = evt.setR;
        this.matchTime = evt.t;
        this._finishMatch();
        break;
      default:
        break;
    }
  }

  _sendHostEvent(name, payload = {}) {
    if (this.mode === 'pvp-host' && this.network.connected) {
      this.network.send({ type: 'evt', name, ...payload });
    }
  }

  _sendHostSnapshot() {
    if (this.mode !== 'pvp-host' || !this.network.connected) return;
    const snap = {
      type: 'snap',
      b: [
        Math.round(this.ball.x * 10) / 10,
        Math.round(this.ball.y * 10) / 10,
        Math.round(this.ball.vx),
        Math.round(this.ball.vy),
      ],
      r: this.rods.map((rod) => [
        Math.round(rod.y * 10) / 10,
        Math.round(rod.angle * 1000) / 1000,
        rod.state,
        Math.round(rod.charge * 100) / 100,
        rod.raised ? 1 : 0,
        rod.dampening ? 1 : 0,
      ]),
      m: {
        s: this.state,
        sb: this.scoreBlue,
        sr: this.scoreRed,
        setB: this.setsBlue,
        setR: this.setsRed,
        cs: this.currentSet,
        sf: this.settings.seriesFormat,
        t: this.matchTime,
        ko: this.kickoffOwner,
        ts: this.settings.targetScore,
      },
    };
    this.network.sendFast(snap);
  }

  _sendGuestInput() {
    if (this.mode !== 'pvp-guest' || !this.network.connected) return;
    const localIds = RED_PLAYER_ROD_IDS;
    const activeRod = this.rods[localIds[this.activePlayerSlot]];
    const secondId = this._getSecondHandRodId();
    const secondRod = secondId >= 0 ? this.rods[secondId] : null;
    const payload = {
      type: 'input',
      slot: this.activePlayerSlot,
      y: activeRod ? Math.round(activeRod.y * 10) / 10 : TABLE.centerY,
      secondRodId: secondId,
      secondY: secondRod ? Math.round(secondRod.y * 10) / 10 : TABLE.centerY,
      damp: !!(this.settings.controlProfile === 'pro2hand' && this.stopHeld),
    };
    if (this.settings.rodSelectMode === 'sync') {
      payload.syncYs = [1, 2, 3].map((s) => Math.round(this.rods[localIds[s]].y * 10) / 10);
    }
    this.network.sendFast(payload);
  }

  _updateRemoteGuestRods(dt) {
    const activeSlot = this.remoteInput.activeSlot;
    const activeRodId = RED_PLAYER_ROD_IDS[activeSlot];
    const secondRodId = this.remoteInput.secondRodId;
    const syncYs = this.remoteInput.syncYs;

    for (let slot = 0; slot < RED_PLAYER_ROD_IDS.length; slot++) {
      const id = RED_PLAYER_ROD_IDS[slot];
      const rod = this.rods[id];
      const prevY = rod.y;
      rod.raised = slot > activeSlot;
      rod.stopWant = this.remoteInput.dampening && id === activeRodId;

      if (syncYs && slot >= 1 && slot <= 3 && typeof syncYs[slot - 1] === 'number') {
        const target = Math.max(rod.minY, Math.min(rod.maxY, syncYs[slot - 1]));
        rod.y += (target - rod.y) * (1 - Math.exp(-38 * dt));
      } else if (id === activeRodId) {
        const target = Math.max(rod.minY, Math.min(rod.maxY, this.remoteInput.activeY));
        rod.y += (target - rod.y) * (1 - Math.exp(-38 * dt));
      } else if (id === secondRodId && !rod.raised) {
        const target = Math.max(rod.minY, Math.min(rod.maxY, this.remoteInput.secondY));
        rod.y += (target - rod.y) * (1 - Math.exp(-32 * dt));
      }
      rod.velY = dt > 0 ? (rod.y - prevY) / dt : 0;
    }
  }

  _interpolateGuestFromSnapshot(dt) {
    const snap = this.netSnapshot;
    if (!snap) return;

    const alphaBall = 1 - Math.exp(-26 * dt);
    const alphaRod = 1 - Math.exp(-28 * dt);

    if (snap.b) {
      const [bx, by, bvx, bvy] = snap.b;
      // Gentle dead-reckoning interpolation so fast shots look silky
      this.ball.vx = bvx;
      this.ball.vy = bvy;
      const dist = Math.hypot(bx - this.ball.x, by - this.ball.y);
      if (dist > 140) {
        this.ball.x = bx;
        this.ball.y = by;
      } else {
        this.ball.x += (bx - this.ball.x) * alphaBall;
        this.ball.y += (by - this.ball.y) * alphaBall;
      }
      updateBallTrail(this.ball, dt);
    }

    const localIds = new Set(RED_PLAYER_ROD_IDS);
    const activeLocalId = RED_PLAYER_ROD_IDS[this.activePlayerSlot];
    const secondLocalId = this._getSecondHandRodId();
    const isLocalSync = this.settings.rodSelectMode === 'sync';

    if (snap.r) {
      for (let i = 0; i < this.rods.length; i++) {
        const sr = snap.r[i];
        if (!sr) continue;
        const rod = this.rods[i];
        const [ry, rangle, rstate, rcharge, rraised, rdamp] = sr;
        const isSyncedField = isLocalSync && (i === RED_PLAYER_ROD_IDS[1] || i === RED_PLAYER_ROD_IDS[2] || i === RED_PLAYER_ROD_IDS[3]);
        const isLocallyDriven = localIds.has(i) && (i === activeLocalId || i === secondLocalId || isSyncedField);
        if (!isLocallyDriven) {
          rod.y += (ry - rod.y) * alphaRod;
        }
        rod.angle += (rangle - rod.angle) * alphaRod;
        rod.state = rstate;
        rod.charge = rcharge;
        rod.raised = !!rraised;
        const targetRaise = rod.raised ? 1 : 0;
        rod.raiseBlend += (targetRaise - rod.raiseBlend) * Math.min(1, dt * 16);
        rod.dampening = !!rdamp;
      }
    }
  }

  // --- State transitions ---

  _syncKickoffPrompt() {
    if (!this.el?.kickoffPrompt) return;
    if (this.state !== 'kickoff') {
      this.el.kickoffPrompt.classList.add('hidden');
      return;
    }
    this.el.kickoffPrompt.classList.remove('hidden');
    const localTeam = this._getLocalTeam();
    if (this.kickoffOwner === localTeam) {
      this.el.kickoffPrompt.classList.remove('cpu');
      const key = formatBinding(this.settings.bindings.kickoff);
      this.el.kickoffPromptText.innerHTML = `Premi <kbd>${key}</kbd> per lanciare la palla`;
    } else {
      this.el.kickoffPrompt.classList.add('cpu');
      this.el.kickoffPromptText.textContent =
        this.mode === 'cpu' ? 'Lancio della CPU…' : 'Lancio dell’avversario…';
    }
  }

  _triggerKickoffLaunch(actor) {
    if (this.state !== 'kickoff') return;
    if (this.mode === 'pvp-guest') {
      if (actor === 'red' && this.kickoffOwner === 'red') {
        this.network.send({ type: 'action', action: 'kickoff' });
        this._requestPointerLock();
      }
      return;
    }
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
    this._sendHostEvent('kickoff', { msg: 'Lancio a centrocampo!' });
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
      const activeRod = this.rods[this._getLocalRodIds()[this.activePlayerSlot]];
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

  startNewMatch(fromNetwork = false) {
    sound.unlock();
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.setsBlue = 0;
    this.setsRed = 0;
    this.currentSet = 1;
    this.matchTime = 0;
    this.stats = { shots: 0, saves: 0, powerShots: 0 };
    this.particles = [];
    this.callouts = [];
    this.kickoffOwner = 'blue'; // Host (Blue) throws the opening kickoff

    this.rods = createRods();
    this.activePlayerSlot = 2; // Centrocampo
    this.ownShotActive = false;
    this.ownShotFromSlot = -1;
    this._syncRaisedRods();
    this._syncTargetsFromRods();
    this.manualOverrideTimer = 0;
    this.hasLastClientY = false;
    this.chargingRodId = -1;
    this.remoteChargingRodId = -1;
    this.shootInputHeld = false;
    this.backShootInputHeld = false;
    this.secondUpHeld = false;
    this.secondDownHeld = false;
    this.stopHeld = false;
    this.lastWheelSwitchTime = 0;
    this.secondRodTargetY = null;
    this.lastSecondRodId = -1;
    this.manualOverrideTimer = 0; // brief grace window when manually overriding Auto-Focus
    this.syncTargetsY = [TABLE.centerY, TABLE.centerY, TABLE.centerY, TABLE.centerY];
    this.ownShotActive = false;   // true while local player's forward shot is flying past own forward rods
    this.ownShotFromSlot = -1;
    this.hitStopTimer = 0;
    this.shakeMag = 0;
    this.shakeCooldown = 0;
    this.accumulator = 0;
    this.lastFrameTime = performance.now();
    this._lastDisplayedSecond = -1;
    this._dirtyWhilePaused = true;
    this._snapInterpolationState();
    this.ai.reset();

    this.remoteInput = {
      activeSlot: 2,
      activeY: TABLE.centerY,
      secondRodId: 7,
      secondY: TABLE.centerY,
      syncYs: null,
      dampening: false,
    };

    this.el.overlayStart.classList.add('hidden');
    this.el.overlayPause.classList.add('hidden');
    this.el.overlayGameOver.classList.add('hidden');
    this.el.goalBanner.classList.add('hidden');

    this._startKickoff('blue');
    if (this.mode !== 'pvp-guest' || fromNetwork) {
      this._requestPointerLock();
    }
    this._syncHudUI();
  }

  _startKickoff(owner) {
    this.state = 'kickoff';
    this.kickoffOwner = owner;
    this.stateTimer = (this.mode === 'cpu' && owner === 'red') ? 1.15 : 0; // CPU auto-launches only in vs CPU
    this.ball.x = TABLE.centerX;
    this.ball.y = TABLE.centerY;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.ball.trail.length = 0;
    this.ball.lastTouchTeam = null;
    this.ball.stallTimer = 0;
    this._snapInterpolationState();
    this.el.goalBanner.classList.add('hidden');
    this._syncKickoffPrompt();
    if (this.mode === 'pvp-host') {
      this._sendHostEvent('kickoffWait', { ko: owner });
    }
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

  _isSlotClearedByOwnShot(slot) {
    if (!this.ownShotActive || slot <= this.ownShotFromSlot) return true;
    const ids = this._getLocalRodIds();
    const rod = this.rods[ids[slot]];
    if (!rod) return true;
    // Ball must physically pass beyond this rod before it can drop back down or take Auto-Focus
    const clearance = TABLE.figureHalfW + TABLE.ballRadius + 16;
    const passed = (this.ball.x - rod.x) * rod.dir >= clearance;
    return passed;
  }

  _updateOwnShotClearance() {
    if (!this.ownShotActive) return;
    const localTeam = this._getLocalTeam();
    const dir = localTeam === 'blue' ? 1 : -1;
    // Stop protecting the shot once it slows down, reverses, or an opponent touches it
    if (
      this.state !== 'playing' ||
      (this.ball.lastTouchTeam && this.ball.lastTouchTeam !== localTeam) ||
      this.ball.vx * dir < 240
    ) {
      this.ownShotActive = false;
      this.ownShotFromSlot = -1;
      this._syncRaisedRods();
      return;
    }
    // Also clear once the ball has passed the most forward rod (Attacco, slot 3)
    if (this._isSlotClearedByOwnShot(3)) {
      this.ownShotActive = false;
      this.ownShotFromSlot = -1;
    }
    this._syncRaisedRods();
  }

  _syncRaisedRods() {
    // Player rods strictly ahead of the active rod stay automatically raised.
    // While our own forward shot is still flying, also keep any forward rod the ball
    // hasn't passed yet raised so Auto-Focus NEVER drops a rod in front of our own shot!
    const ids = this._getLocalRodIds();
    for (let slot = 0; slot < ids.length; slot++) {
      const rod = this.rods[ids[slot]];
      if (!rod) continue;
      const aheadOfActive = slot > this.activePlayerSlot;
      const blockingOwnShot = !this._isSlotClearedByOwnShot(slot);
      rod.raised = aheadOfActive || blockingOwnShot;
    }
  }

  _syncTargetsFromRods() {
    const ids = this._getLocalRodIds();
    for (let s = 0; s < ids.length; s++) {
      const r = this.rods[ids[s]];
      if (r) this.syncTargetsY[s] = r.y;
    }
    const activeRod = this.rods[ids[this.activePlayerSlot]];
    if (activeRod) this.activeRodTargetY = activeRod.y;
  }

  _computeAutoFocusSlot() {
    const ids = this._getLocalRodIds();
    // Keep Portiere (slot 0) dedicated to Wheel / W·S; auto-select among Difesa (1), Centrocampo (2), Attacco (3)
    const leadX = this.ball.x + Math.max(-85, Math.min(85, this.ball.vx * 0.11));
    let bestSlot = this.activePlayerSlot >= 1 ? this.activePlayerSlot : 2;
    let bestScore = Infinity;

    for (const slot of [1, 2, 3]) {
      // Never auto-switch onto a forward rod that our own shot hasn't passed yet!
      if (!this._isSlotClearedByOwnShot(slot)) continue;
      const rod = this.rods[ids[slot]];
      if (!rod) continue;
      const localDx = (leadX - rod.x) * rod.dir; // >0 = ball in front of rod, <0 = behind
      let score = Math.abs(leadX - rod.x);
      if (localDx < -24) {
        // Ball has passed behind this rod -> prefer the rod behind the ball!
        score += 98;
      }
      if (slot === this.activePlayerSlot) {
        // Hysteresis prevents rapid back-and-forth flicker near a midpoint
        score -= 38;
      }
      if (score < bestScore) {
        bestScore = score;
        bestSlot = slot;
      }
    }
    return bestSlot;
  }

  _updateAutoRodSelection(dt) {
    this._updateOwnShotClearance();
    const mode = this.settings.rodSelectMode;
    if (mode !== 'auto' && mode !== 'sync') return;
    if (this.state !== 'playing') return;

    if (this.manualOverrideTimer > 0) {
      this.manualOverrideTimer = Math.max(0, this.manualOverrideTimer - dt);
      return;
    }

    // Never switch rods while charging, swinging, or holding Stop!
    const ids = this._getLocalRodIds();
    const curRod = this.rods[ids[this.activePlayerSlot]];
    if (
      this.shootInputHeld ||
      this.backShootInputHeld ||
      this.stopHeld ||
      (curRod && (curRod.state === 'charging' || curRod.state === 'backCharging' || curRod.state === 'swing' || curRod.state === 'backSwing'))
    ) {
      return;
    }

    const bestSlot = this._computeAutoFocusSlot();
    if (bestSlot !== this.activePlayerSlot) {
      this.selectPlayerRodSlot(bestSlot, false, true);
    }
  }

  selectPlayerRodSlot(slot, playAudio = false, isAuto = false) {
    const ids = this._getLocalRodIds();
    const max = ids.length - 1;
    let next = slot;
    if (this.settings.wrapRods) {
      next = ((slot % ids.length) + ids.length) % ids.length;
    } else {
      next = Math.max(0, Math.min(max, slot));
    }

    // Manual selection sets a brief override grace period in Auto-Focus mode
    // and intentionally cancels shot-clearance protection so you can catch your own pass if desired
    if (!isAuto) {
      this.ownShotActive = false;
      this.ownShotFromSlot = -1;
      if (this.settings.rodSelectMode === 'auto' || this.settings.rodSelectMode === 'sync') {
        this.manualOverrideTimer = 1.15;
      }
    }

    const activeRod = this.rods[ids[next]];
    if (next === this.activePlayerSlot) {
      activeRod.handlePulse = 0.7;
      return;
    }

    // Cancel any charge on previous rod cleanly so controls stay predictable
    const prevRod = this.rods[ids[this.activePlayerSlot]];
    if (this.mode === 'pvp-guest') {
      if (this.shootInputHeld || this.backShootInputHeld) {
        this.network.send({ type: 'action', action: 'cancel' });
        this.shootInputHeld = false;
        this.backShootInputHeld = false;
      }
    } else if (prevRod && (prevRod.state === 'charging' || prevRod.state === 'backCharging')) {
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

    if (this.mode === 'pvp-guest') this._sendGuestInput();
    if (playAudio) sound.playRodSwitch();
    this._syncHudUI();
  }

  _beginCharge(isBackward = false) {
    if (this.state !== 'playing' && this.state !== 'kickoff') return;
    sound.unlock();
    const rodId = this._getLocalRodIds()[this.activePlayerSlot];
    const rod = this.rods[rodId];
    if (!rod) return;
    if (rod.state === 'swing' || rod.state === 'backSwing') return;

    if (this.mode === 'pvp-guest') {
      this.network.send({ type: 'action', action: isBackward ? 'chargeBack' : 'chargeFwd' });
      this.chargingRodId = rodId;
      this.shootInputHeld = !isBackward;
      this.backShootInputHeld = isBackward;
      return;
    }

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
    if (this.mode === 'pvp-guest') {
      if (this.chargingRodId >= 0) {
        this.network.send({ type: 'action', action: 'release' });
        this.chargingRodId = -1;
        this.stats.shots++;
      }
      return;
    }
    if (this.chargingRodId < 0) return;
    const rod = this.rods[this.chargingRodId];
    this.chargingRodId = -1;
    if (rod && releaseRodShot(rod)) {
      this.stats.shots++;
    }
  }

  _getSecondHandRodId() {
    if (this.settings.controlProfile !== 'pro2hand' && this.settings.wheelMode !== 'secondHand') return -1;
    const ids = this._getLocalRodIds();
    if (this.settings.secondHandTarget === 'gk') {
      return this.activePlayerSlot === 0 ? -1 : ids[0];
    }
    return this.activePlayerSlot > 0 ? ids[this.activePlayerSlot - 1] : -1;
  }

  _onWheel(e) {
    if (this.listeningAction) return;
    if (this.settings.wheelMode === 'none') return;
    if (this.state !== 'playing' && this.state !== 'kickoff') return;
    e.preventDefault();
    sound.unlock();

    if (this.settings.wheelMode === 'switchRod') {
      const now = performance.now();
      if (now - this.lastWheelSwitchTime < 75) return;
      if (Math.abs(e.deltaY) < 4) return;
      this.lastWheelSwitchTime = now;
      // Scroll up -> right toward attack (+1), scroll down -> left toward GK (-1)
      const dir = e.deltaY < 0 ? 1 : -1;
      this.selectPlayerRodSlot(this.activePlayerSlot + dir, true);
      return;
    }

    // Default: wheel smoothly moves the second-hand rod (Goalkeeper by default!)
    const secondRodId = this._getSecondHandRodId();
    if (secondRodId < 0) return;
    const rod = this.rods[secondRodId];
    if (!rod || rod.raised) return;

    // Normalize line/page wheel units to consistent pixel steps (works for mice & trackpads)
    let rawDy = e.deltaY;
    if (e.deltaMode === 1) rawDy *= 32;
    else if (e.deltaMode === 2) rawDy *= 240;
    rawDy = Math.max(-140, Math.min(140, rawDy));
    if (rawDy === 0) return;

    const inv = this.settings.invertY ? -1 : 1;
    const sens = this.settings.secondHandSens || 1.0;
    // ~28px per classic 100-unit wheel notch -> smooth, ultra-precise goalkeeper control
    const step = (rawDy / 100) * 28 * sens * inv;

    if (this.lastSecondRodId !== secondRodId || this.secondRodTargetY === null) {
      this.lastSecondRodId = secondRodId;
      this.secondRodTargetY = rod.y;
    }

    const nextTarget = this.secondRodTargetY + step;
    this.secondRodTargetY = Math.max(rod.minY, Math.min(rod.maxY, nextTarget));
    if (nextTarget < rod.minY) {
      rod.bumperFlashTop = 0.85;
      sound.playBumper(0.45);
    } else if (nextTarget > rod.maxY) {
      rod.bumperFlashBot = 0.85;
      sound.playBumper(0.45);
    }
  }

  _triggerTableShake() {
    if (this.state !== 'playing') return;
    if (this.mode === 'pvp-guest') {
      this.network.send({ type: 'action', action: 'shake' });
      return;
    }
    if (this.shakeCooldown > 0) return;
    this.shakeCooldown = TABLE.shakeCooldown;
    const pos = shakeTableBall(this.ball, this.rods);
    this.shakeMag = Math.max(this.shakeMag, 14);
    sound.playTableShake();
    this._spawnRing(pos.x, pos.y, '#e8d8b0', 22);
    this._spawnSparks(pos.x, pos.y, 8, '#f0e4c8', 60, 180);
    this._showToast('Colpo al tavolo!', 0.7);
    this._sendHostEvent('shake', { x: pos.x, y: pos.y });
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
      if (e.code === 'Enter') {
        if (!this.el.overlayInvite.classList.contains('hidden') && !this.el.btnConfirmJoin.disabled) {
          e.preventDefault();
          this._confirmInviteJoin();
        } else if (this.state === 'menu' && this.el.overlayPvp.classList.contains('hidden')) {
          this.startNewMatch();
        }
      }
      return;
    }

    sound.unlock();

    if (e.code === b.kickoff && this.state === 'kickoff' && this.kickoffOwner === this._getLocalTeam()) {
      e.preventDefault();
      this._triggerKickoffLaunch(this._getLocalTeam());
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

    const activeRod = this.rods[this._getLocalRodIds()[this.activePlayerSlot]];
    if (!activeRod) return;

    // Only move active rod while actually in active play / kickoff
    if (this.state !== 'playing' && this.state !== 'kickoff') {
      this.lastClientY = e.clientY;
      this.hasLastClientY = true;
      return;
    }

    const dir = this.settings.invertY ? -1 : 1;
    const applyMouseDelta = (deltaPx, scaleFactor) => {
      const deltaY = deltaPx * scaleFactor * dir;
      if (this.settings.rodSelectMode === 'sync' && this.activePlayerSlot !== 0) {
        const ids = this._getLocalRodIds();
        for (const s of [1, 2, 3]) {
          const r = this.rods[ids[s]];
          if (!r) continue;
          const base = typeof this.syncTargetsY[s] === 'number' ? this.syncTargetsY[s] : r.y;
          this.syncTargetsY[s] = Math.max(r.minY, Math.min(r.maxY, base + deltaY));
        }
        this.activeRodTargetY = this.syncTargetsY[this.activePlayerSlot] ?? activeRod.y;
      } else {
        this.activeRodTargetY = Math.max(
          activeRod.minY,
          Math.min(activeRod.maxY, this.activeRodTargetY + deltaY)
        );
        if (this.activePlayerSlot === 0) {
          this.syncTargetsY[0] = this.activeRodTargetY;
          this.secondRodTargetY = this.activeRodTargetY;
        }
      }
    };

    // When Pointer Lock is active (or in relative mode), ALWAYS use raw hardware movementY
    // so the cursor never leaves the edges and rod travel is infinitely smooth!
    if (this.isPointerLocked || this.settings.mouseMode === 'relative') {
      const rawDy = Math.max(-180, Math.min(180, e.movementY || 0));
      if (rawDy === 0) return;
      const pitchHeightPx = Math.max(1, (TABLE.pitchHeight / TABLE.height) * rect.height);
      const scale = (TABLE.pitchHeight / pitchHeightPx) * this.settings.sensitivity;
      applyMouseDelta(rawDy, scale);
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
    applyMouseDelta(deltaClientY, scale);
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
      this.kickoffOwner = 'red'; // Red conceded -> Red launches next kickoff
      this.el.goalBanner.className = 'goal-banner blue';
      this.el.goalText.textContent = 'GOL!';
      this.el.goalSub.textContent = this.mode === 'cpu' ? 'Punto per gli Azzurri!' : 'Punto per te!';
    } else {
      this.scoreRed++;
      this.kickoffOwner = 'blue'; // Blue conceded -> Blue launches next kickoff
      this.el.goalBanner.className = 'goal-banner red';
      this.el.goalText.textContent = this.mode === 'cpu' ? 'GOL CPU' : 'GOL AVVERSARIO';
      this.el.goalSub.textContent = this.mode === 'cpu' ? 'I Rossi segnano!' : 'L’avversario segna!';
    }

    this.el.goalBanner.classList.remove('hidden');
    this._spawnConfetti(scoringTeam);
    this.shakeMag = 10;
    sound.playGoal(scoringTeam === 'blue');
    this._syncHudUI();
    this._sendHostEvent('goal', {
      team: scoringTeam,
      sb: this.scoreBlue,
      sr: this.scoreRed,
      ko: this.kickoffOwner,
    });
  }

  _setsToWin() {
    return Math.ceil((this.settings.seriesFormat || 1) / 2);
  }

  _handleSetWin(winningTeam) {
    const finishedSet = this.currentSet;
    if (winningTeam === 'blue') {
      this.setsBlue++;
      this.kickoffOwner = 'red';
    } else {
      this.setsRed++;
      this.kickoffOwner = 'blue';
    }

    const needed = this._setsToWin();
    if (this.setsBlue >= needed || this.setsRed >= needed) {
      this._finishMatch();
      return;
    }

    // Series continues -> short celebration then next set
    this.state = 'setbreak';
    this.stateTimer = 2.4;
    this.el.goalBanner.className = 'goal-banner ' + (winningTeam === 'blue' ? 'blue' : 'red');
    this.el.goalText.textContent = winningTeam === 'blue'
      ? `SET ${finishedSet} VINTO!`
      : (this.mode === 'cpu' ? `SET ${finishedSet} CPU` : `SET ${finishedSet} AVVERSARIO`);
    this.el.goalSub.textContent = `Serie ${this.setsBlue}–${this.setsRed} · Prossimo set…`;
    this.el.goalBanner.classList.remove('hidden');
    this._spawnConfetti(winningTeam);
    sound.playGoal(winningTeam === 'blue');
    this._syncHudUI();
    if (this.mode === 'pvp-host') {
      this._sendHostEvent('setWon', {
        team: winningTeam,
        setB: this.setsBlue,
        setR: this.setsRed,
        cs: finishedSet,
      });
    }
  }

  _finishMatch() {
    this.state = 'gameover';
    this._releasePointerLock();
    this.el.goalBanner.classList.add('hidden');
    const localTeam = this._getLocalTeam();
    const isSeries = this.settings.seriesFormat > 1;
    const myGoals = localTeam === 'blue' ? this.scoreBlue : this.scoreRed;
    const oppGoals = localTeam === 'blue' ? this.scoreRed : this.scoreBlue;
    const mySets = localTeam === 'blue' ? this.setsBlue : this.setsRed;
    const oppSets = localTeam === 'blue' ? this.setsRed : this.setsBlue;
    const won = isSeries ? mySets > oppSets : myGoals > oppGoals;

    this.el.winnerBadge.textContent = isSeries
      ? (won ? `SERIE VINTA (BO${this.settings.seriesFormat})` : `SERIE PERSA (BO${this.settings.seriesFormat})`)
      : (won ? 'VITTORIA!' : 'SCONFITTA');
    this.el.winnerTitle.textContent = won
      ? (isSeries ? 'HAI VINTO LA SERIE!' : 'HAI VINTO LA PARTITA!')
      : (this.mode === 'cpu' ? 'VINCE LA CPU' : 'VINCE L’AVVERSARIO');
    this.el.finalBlue.textContent = String(isSeries ? mySets : myGoals);
    this.el.finalRed.textContent = String(isSeries ? oppSets : oppGoals);
    if (this.el.finalSeriesNote) {
      if (isSeries) {
        this.el.finalSeriesNote.textContent = `Meglio di ${this.settings.seriesFormat} · Ultimo set: ${myGoals}–${oppGoals}`;
        this.el.finalSeriesNote.classList.remove('hidden');
      } else {
        this.el.finalSeriesNote.classList.add('hidden');
      }
    }
    this.el.statShots.textContent = String(this.stats.shots);
    this.el.statSaves.textContent = String(this.stats.saves);
    this.el.statPower.textContent = String(this.stats.powerShots);
    this.el.statTime.textContent = this._formatTime(this.matchTime);
    this.el.overlayGameOver.classList.remove('hidden');
    if (this.mode === 'pvp-host') {
      this._sendHostEvent('gameover', {
        sb: this.scoreBlue,
        sr: this.scoreRed,
        setB: this.setsBlue,
        setR: this.setsRed,
        t: this.matchTime,
      });
    }
  }

  _snapInterpolationState() {
    this._prevBallX = this.ball.x;
    this._prevBallY = this.ball.y;
    for (let i = 0; i < this.rods.length; i++) {
      this._prevRodY[i] = this.rods[i].y;
      this._prevRodAngle[i] = this.rods[i].angle;
    }
    this._hasPrevState = false;
  }

  _capturePrevState() {
    this._prevBallX = this.ball.x;
    this._prevBallY = this.ball.y;
    for (let i = 0; i < this.rods.length; i++) {
      this._prevRodY[i] = this.rods[i].y;
      this._prevRodAngle[i] = this.rods[i].angle;
    }
    this._hasPrevState = true;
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

    const fixedDt = 1 / 120;
    let canInterpolate = false;

    if (this.state !== 'paused') {
      if (this.mode === 'pvp-guest') {
        if (this.state === 'playing' || this.state === 'kickoff') {
          this._updatePlayerRods(rawDt);
          if (now - this.lastInputSent >= 18) {
            this.lastInputSent = now;
            this._sendGuestInput();
          }
        }
        this._interpolateGuestFromSnapshot(rawDt);
      } else if (this.hitStopTimer > 0) {
        this.hitStopTimer -= rawDt;
      } else {
        this.accumulator += rawDt;
        let substeps = 0;
        while (this.accumulator >= fixedDt && substeps < 8) {
          this._capturePrevState();
          this._fixedUpdate(fixedDt);
          this.accumulator -= fixedDt;
          substeps++;
        }
        if (substeps >= 8 && this.accumulator > fixedDt) {
          this.accumulator = 0;
        }
        canInterpolate = this._hasPrevState;
      }
      if (this.mode === 'pvp-host' && now - this.lastSnapSent >= 28) {
        this.lastSnapSent = now;
        this._sendHostSnapshot();
      }
      this._updateEffects(rawDt);
      this._dirtyWhilePaused = true;
    } else if (!this._dirtyWhilePaused) {
      requestAnimationFrame(this._loop);
      return;
    }

    // Screen shake & shake cooldown decay
    this.shakeMag = Math.max(0, this.shakeMag - rawDt * 28);
    this.shakeCooldown = Math.max(0, this.shakeCooldown - rawDt);
    const shakeX = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;
    const shakeY = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;

    // Smooth fixed-timestep render interpolation (eliminates 120Hz vs 60/75/144/165Hz beat judder!)
    const alpha = canInterpolate ? Math.max(0, Math.min(1, this.accumulator / fixedDt)) : 1;
    let savedBallX = 0;
    let savedBallY = 0;
    let restoredBall = false;
    let restoredRods = false;

    if (canInterpolate && alpha < 0.999) {
      const dx = this.ball.x - this._prevBallX;
      const dy = this.ball.y - this._prevBallY;
      // Only interpolate continuous movement (snap on kickoffs/resets/teleports)
      if (dx * dx + dy * dy < 14400) {
        savedBallX = this.ball.x;
        savedBallY = this.ball.y;
        this.ball.x = this._prevBallX + dx * alpha;
        this.ball.y = this._prevBallY + dy * alpha;
        restoredBall = true;
      }
      if (!this._savedRodY) {
        this._savedRodY = new Array(this.rods.length);
        this._savedRodAngle = new Array(this.rods.length);
      }
      for (let i = 0; i < this.rods.length; i++) {
        const r = this.rods[i];
        this._savedRodY[i] = r.y;
        this._savedRodAngle[i] = r.angle;
        r.y = this._prevRodY[i] + (r.y - this._prevRodY[i]) * alpha;
        r.angle = this._prevRodAngle[i] + (r.angle - this._prevRodAngle[i]) * alpha;
      }
      restoredRods = true;
    }

    const localIds = this._getLocalRodIds();
    this.renderer.render({
      rods: this.rods,
      ball: this.ball,
      activePlayerRodId: localIds[this.activePlayerSlot],
      secondPlayerRodId: this._getSecondHandRodId(),
      activeAiRodId: this.mode === 'cpu' ? this.ai.activeRodId : -1,
      particles: this.particles,
      callouts: this.callouts,
      shakeX,
      shakeY,
      time: this.elapsedTime,
      state: this.state,
      mirrorView: this.mode === 'pvp-guest',
    });

    if (restoredBall) {
      this.ball.x = savedBallX;
      this.ball.y = savedBallY;
    }
    if (restoredRods) {
      for (let i = 0; i < this.rods.length; i++) {
        this.rods[i].y = this._savedRodY[i];
        this.rods[i].angle = this._savedRodAngle[i];
      }
    }
    if (this.state === 'paused') {
      this._dirtyWhilePaused = false;
    }

    requestAnimationFrame(this._loop);
  }

  _updatePlayerRods(dt) {
    this._updateAutoRodSelection(dt);

    const localIds = this._getLocalRodIds();
    const activeRodId = localIds[this.activePlayerSlot];
    const secondRodId = this._getSecondHandRodId();
    const isPro = this.settings.controlProfile === 'pro2hand';
    const isSync = this.settings.rodSelectMode === 'sync';
    const secondMoveDir = (this.secondDownHeld ? 1 : 0) - (this.secondUpHeld ? 1 : 0);
    // Calmer, much more controllable W/S speed for precise goalkeeper positioning
    const secondSpeed = 340 * (this.settings.secondHandSens || 1.0);

    for (let slot = 0; slot < localIds.length; slot++) {
      const id = localIds[slot];
      const rod = this.rods[id];
      const prevY = rod.y;

      // Pass Shift intent into timed Stop window (enforced identically for Host & Guest in physics!)
      rod.stopWant = isPro && this.stopHeld && id === activeRodId;

      const drivenBySync = isSync && slot >= 1 && slot <= 3 && this.mouseActive;

      if ((id === activeRodId && this.mouseActive) || drivenBySync) {
        const rawTarget = drivenBySync ? this.syncTargetsY[slot] : this.activeRodTargetY;
        const targetY = Math.max(rod.minY, Math.min(rod.maxY, rawTarget));

        // Ultra-responsive smooth follow
        const alpha = 1 - Math.exp(-32 * dt);
        rod.y += (targetY - rod.y) * alpha;

        // Bumper feedback when sliding hard into top/bottom springs
        const speed = Math.abs(rod.y - prevY) / Math.max(dt, 0.001);
        if (rod.y <= rod.minY + 1.2 && targetY <= rod.minY + 1 && speed > 220) {
          rod.bumperFlashTop = 1;
          if (id === activeRodId) sound.playBumper(Math.min(1, speed / 900));
        } else if (rod.y >= rod.maxY - 1.2 && targetY >= rod.maxY - 1 && speed > 220) {
          rod.bumperFlashBot = 1;
          if (id === activeRodId) sound.playBumper(Math.min(1, speed / 900));
        }
      } else if (id === secondRodId && !rod.raised) {
        if (this.lastSecondRodId !== id || this.secondRodTargetY === null) {
          this.lastSecondRodId = id;
          this.secondRodTargetY = rod.y;
        }
        if (secondMoveDir !== 0) {
          const inv = this.settings.invertY ? -1 : 1;
          const nextY = this.secondRodTargetY + secondMoveDir * inv * secondSpeed * dt;
          this.secondRodTargetY = Math.max(rod.minY, Math.min(rod.maxY, nextY));
          if (nextY < rod.minY) {
            rod.bumperFlashTop = 0.85;
            sound.playBumper(0.5);
          } else if (nextY > rod.maxY) {
            rod.bumperFlashBot = 0.85;
            sound.playBumper(0.5);
          }
        }
        const alphaSecond = 1 - Math.exp(-26 * dt);
        rod.y += (this.secondRodTargetY - rod.y) * alphaSecond;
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
      onWallHit: (intensity) => {
        sound.playWallHit(intensity);
        if (intensity > 0.16) this._sendHostEvent('wall', { intensity });
      },
      onPostHit: (intensity, px, py) => {
        sound.playPostClang(intensity);
        this._spawnSparks(px, py, 6, '#e6eef5', 60, 190);
        if (intensity > 0.5) this.shakeMag = Math.max(this.shakeMag, 4.5);
        this._sendHostEvent('post', { intensity, x: px, y: py });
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
        if (!isBackKick && rod.team === this._getLocalTeam()) {
          const ids = this._getLocalRodIds();
          const kickedSlot = ids.indexOf(rod.id);
          if (kickedSlot >= 0) {
            this.ownShotActive = true;
            this.ownShotFromSlot = kickedSlot;
            this._syncRaisedRods();
          }
        }
        this._sendHostEvent('kick', {
          rodId: rod.id, x: figX, y: figY, power, isSuper, isBackKick, team: rod.team, wasSave,
        });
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
        this._sendHostEvent('block', { x: figX, y: figY, intensity, team: rod.team, wasSave });
      },
      onTrap: ({ rod, figX, figY, wasSave }) => {
        sound.playStopTrap();
        this._spawnRing(figX, figY, '#4ade80', 16);
        if (rod.team === 'blue') {
          this._addCallout('CONTROLLO!', figX + 22, figY - 22, '#86efac');
          if (wasSave) this.stats.saves++;
        }
        this._sendHostEvent('trap', { x: figX, y: figY, team: rod.team, wasSave });
      },
      onGoal: (team) => this._handleGoal(team),
      onDeadlock: () => {
        launchKickoffBall(this.ball);
        this._spawnRing(TABLE.centerX, TABLE.centerY, '#ffe066', 24);
        this._showToast('Palla bloccata — rimessa a centrocampo!', 1.4);
        sound.playKickoff();
        this._sendHostEvent('kickoff', { msg: 'Palla bloccata — rimessa a centrocampo!' });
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
      if (this.mode === 'pvp-host') {
        this._updateRemoteGuestRods(dt);
      } else {
        this.ai.update(dt, this.ball, this.rods, this.settings.difficulty);
      }
      stepRodAngles(this.rods, dt, callbacks);
      if (this.mode === 'cpu' && this.kickoffOwner === 'red') {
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
      if (this.mode === 'pvp-host') {
        this._updateRemoteGuestRods(dt);
      } else {
        this.ai.update(dt, this.ball, this.rods, this.settings.difficulty);
      }
      stepRodAngles(this.rods, dt, callbacks);
      stepPhysics(this.ball, this.rods, dt, true, callbacks);
      updateBallTrail(this.ball, dt);

      // Update timer text strictly once per second (avoids repeated DOM writes inside fixed substeps)
      const curSec = Math.floor(this.matchTime);
      if (curSec !== this._lastDisplayedSecond) {
        this._lastDisplayedSecond = curSec;
        this.el.matchTimer.textContent = this._formatTime(curSec);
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
        if (this.scoreBlue >= this.settings.targetScore) {
          this._handleSetWin('blue');
        } else if (this.scoreRed >= this.settings.targetScore) {
          this._handleSetWin('red');
        } else {
          this._startKickoff(this.kickoffOwner);
        }
      }
      return;
    }

    if (this.state === 'setbreak') {
      stepRodAngles(this.rods, dt);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.scoreBlue = 0;
        this.scoreRed = 0;
        this.currentSet++;
        this.ownShotActive = false;
        this.ownShotFromSlot = -1;
        this._syncHudUI();
        this._startKickoff(this.kickoffOwner);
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
