// Table geometry, formation setup, configurable bindings, and persisted settings

export const TABLE = {
  width: 1360,
  height: 820,
  // Pitch interior bounds (space around pitch holds wood cabinet, goal pockets, handles)
  pitchLeft: 78,
  pitchRight: 1282,
  pitchTop: 72,
  pitchBottom: 748,
  goalHeight: 216,
  goalDepth: 48,
  cornerRamp: 122, // generous authentic sloped corner banks (zero corner traps)
  ballRadius: 15,
  figureHalfW: 14,   // slightly beefier body thickness along X
  figureHalfH: 22,   // taller figures along Y to eliminate vertical blind spots
  figureReach: 68,   // extended foot kick reach (zero X blind spots between rods!)
  wallBumperPad: 10, // slim rubber spring pad so outer players hug the walls
  kickBackMax: 1.24, // rad wind-up backward
  kickFwdMax: 1.08,  // rad follow-through forward
  chargeTime: 0.58,  // seconds to reach 100% power
  shakeCooldown: 1.1, // seconds between table shakes
  stopBreakSpeed: 340, // only slow opponent balls (<=340 px/s) can be controlled; faster opponent shots punch through
  stopBreakCooldown: 1.0, // cooldown when an opponent shot breaks Controllo
};

TABLE.pitchWidth = TABLE.pitchRight - TABLE.pitchLeft;
TABLE.pitchHeight = TABLE.pitchBottom - TABLE.pitchTop;
TABLE.centerX = (TABLE.pitchLeft + TABLE.pitchRight) / 2;
TABLE.centerY = (TABLE.pitchTop + TABLE.pitchBottom) / 2;
TABLE.goalTop = TABLE.centerY - TABLE.goalHeight / 2;
TABLE.goalBottom = TABLE.centerY + TABLE.goalHeight / 2;

// Uniformly spaced 11v11 rod layout (~164px gap) with GKs tucked tight against the goal line (26.5px)
// paired with extended figureReach so there are zero X blind spots anywhere on pitch.
export const ROD_BLUEPRINTS = [
  { id: 0, team: 'blue', role: 'Portiere',     short: 'P', xNorm: 0.022, offsets: [0],                      playerSlot: 0 },
  { id: 1, team: 'blue', role: 'Difesa',       short: 'D', xNorm: 0.159, offsets: [-120, 120],              playerSlot: 1 },
  { id: 2, team: 'red',  role: 'Attacco',      short: 'A', xNorm: 0.295, offsets: [-170, 0, 170],           playerSlot: -1 },
  { id: 3, team: 'blue', role: 'Centrocampo',  short: 'C', xNorm: 0.432, offsets: [-212, -106, 0, 106, 212], playerSlot: 2 },
  { id: 4, team: 'red',  role: 'Centrocampo',  short: 'C', xNorm: 0.568, offsets: [-212, -106, 0, 106, 212], playerSlot: -1 },
  { id: 5, team: 'blue', role: 'Attacco',      short: 'A', xNorm: 0.705, offsets: [-170, 0, 170],           playerSlot: 3 },
  { id: 6, team: 'red',  role: 'Difesa',       short: 'D', xNorm: 0.841, offsets: [-120, 120],              playerSlot: -1 },
  { id: 7, team: 'red',  role: 'Portiere',     short: 'P', xNorm: 0.978, offsets: [0],                      playerSlot: -1 },
];

export const PLAYER_ROD_IDS = ROD_BLUEPRINTS
  .filter((r) => r.team === 'blue')
  .map((r) => r.id);

export const RED_ROD_IDS = ROD_BLUEPRINTS
  .filter((r) => r.team === 'red')
  .map((r) => r.id);

// Red rods ordered from Red's own perspective: Portiere (7) -> Difesa (6) -> Centrocampo (4) -> Attacco (2)
export const RED_PLAYER_ROD_IDS = [7, 6, 4, 2];

export const DIFFICULTY_META = {
  easy: {
    label: 'FACILE',
    rodSpeed: 390,
    reactionDelay: 0.24,
    aimError: 72,
    chargeRange: [0.32, 0.72],
    predictBounces: false,
    shootCooldown: 0.45,
  },
  medium: {
    label: 'MEDIO',
    rodSpeed: 610,
    reactionDelay: 0.12,
    aimError: 34,
    chargeRange: [0.48, 0.92],
    predictBounces: true,
    shootCooldown: 0.26,
  },
  hard: {
    label: 'DIFFICILE',
    rodSpeed: 880,
    reactionDelay: 0.05,
    aimError: 14,
    chargeRange: [0.65, 1.0],
    predictBounces: true,
    shootCooldown: 0.14,
  },
};

export const BIND_ACTIONS = [
  { key: 'prevRod',    label: 'Asta precedente (sx)', sub: 'Sposta selezione verso il portiere', allowMouse: false },
  { key: 'nextRod',    label: 'Asta successiva (dx)', sub: 'Sposta selezione verso l’attacco', allowMouse: false },
  { key: 'shoot',      label: 'Carica e tira avanti', sub: 'Tieni premuto e rilascia (nessuna hitbox in carica)', allowMouse: true },
  { key: 'backShoot',  label: 'Tiro all’indietro',    sub: 'Tieni premuto e rilascia per colpire indietro', allowMouse: true },
  { key: 'secondUp',   label: 'Seconda mano: Su',     sub: 'Sposta in alto l’asta secondaria (Pro 2 Mani)', allowMouse: false },
  { key: 'secondDown', label: 'Seconda mano: Giù',    sub: 'Sposta in basso l’asta secondaria (Pro 2 Mani)', allowMouse: false },
  { key: 'stopBall',   label: 'Controllo palla',      sub: 'Tieni premuto per controllare/ammortizzare (palle tue o tiri lenti)', allowMouse: false },
  { key: 'shake',      label: 'Scuoti biliardino',    sub: 'Dai un colpo al tavolo per muovere la palla', allowMouse: false },
  { key: 'kickoff',    label: 'Lancio / Calcio d’inizio', sub: 'Lancia la palla a centrocampo quando ti tocca', allowMouse: false },
  { key: 'rod0',       label: 'Selezione rapida: Portiere', sub: 'Salta subito al portiere', allowMouse: false },
  { key: 'rod1',       label: 'Selezione rapida: Difesa',   sub: 'Salta subito alla difesa', allowMouse: false },
  { key: 'rod2',       label: 'Selezione rapida: Centrocampo', sub: 'Salta subito al centrocampo', allowMouse: false },
  { key: 'rod3',       label: 'Selezione rapida: Attacco',  sub: 'Salta subito all’attacco', allowMouse: false },
  { key: 'pause',      label: 'Pausa / Menu',         sub: 'Metti in pausa la partita', allowMouse: false },
  { key: 'fullscreen', label: 'Schermo intero',       sub: 'Attiva o esci dalla modalità fullscreen', allowMouse: false },
];

export const DEFAULT_SETTINGS = {
  bindings: {
    prevRod: 'KeyA',
    nextRod: 'KeyD',
    shoot: 'Mouse0',
    backShoot: 'Mouse2',
    secondUp: 'KeyW',
    secondDown: 'KeyS',
    stopBall: 'ShiftLeft',
    shake: 'Space',
    kickoff: 'KeyE',
    rod0: 'Digit1',
    rod1: 'Digit2',
    rod2: 'Digit3',
    rod3: 'Digit4',
    pause: 'Escape',
    fullscreen: 'KeyF',
  },
  controlProfile: 'pro2hand', // 'pro2hand' | 'classic'
  rodSelectMode: 'sync',      // 'sync' (Arcade default) | 'auto' (Auto-Focus) | 'manual' (A/D)
  secondHandTarget: 'gk',     // 'gk' | 'leftOfActive'
  secondHandSens: 1.0,        // W/S & wheel speed multiplier
  wheelMode: 'secondHand',    // 'secondHand' (default: moves GK/2nd hand) | 'switchRod' | 'none'
  mouseMode: 'direct',        // 'direct' | 'relative'
  lockMouse: true,            // Pointer Lock during active match so cursor never leaves table
  sensitivity: 1.0,
  invertY: false,
  wrapRods: false,
  sound: true,
  graphicsQuality: 'high',    // 'high' | 'performance' (disables heavy shadowBlur for max FPS)
  tableView: 'classic',       // 'classic' | 'opaco2d' | 'opaco3d'
  difficulty: 'medium',
  targetScore: 5,             // 5..12 goals to win a single game/set
  seriesFormat: 1,            // 1 (Secca) | 3 (Meglio di 3) | 5 (Meglio di 5)
};

const STORAGE_KEY = 'biliardino_classico_settings_v1';

export function cloneDefaults() {
  return {
    ...DEFAULT_SETTINGS,
    bindings: { ...DEFAULT_SETTINGS.bindings },
  };
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaults();
    const parsed = JSON.parse(raw);
    const merged = cloneDefaults();
    if (parsed && typeof parsed === 'object') {
      if (parsed.bindings && typeof parsed.bindings === 'object') {
        for (const k of Object.keys(merged.bindings)) {
          if (typeof parsed.bindings[k] === 'string' && parsed.bindings[k].length > 0) {
            merged.bindings[k] = parsed.bindings[k];
          }
        }
      }
      if (parsed.controlProfile === 'pro2hand' || parsed.controlProfile === 'classic') {
        merged.controlProfile = parsed.controlProfile;
      }
      if (parsed.rodSelectMode === 'auto' || parsed.rodSelectMode === 'sync' || parsed.rodSelectMode === 'manual') {
        merged.rodSelectMode = parsed.rodSelectMode;
      }
      if (parsed.secondHandTarget === 'gk' || parsed.secondHandTarget === 'leftOfActive') {
        merged.secondHandTarget = parsed.secondHandTarget;
      }
      if (typeof parsed.secondHandSens === 'number') {
        merged.secondHandSens = Math.min(2.0, Math.max(0.4, parsed.secondHandSens));
      }
      if (parsed.wheelMode === 'secondHand' || parsed.wheelMode === 'switchRod' || parsed.wheelMode === 'none') {
        merged.wheelMode = parsed.wheelMode;
      } else if (typeof parsed.wheelSwitch === 'boolean') {
        merged.wheelMode = parsed.wheelSwitch ? 'secondHand' : 'none';
      }
      if (parsed.mouseMode === 'direct' || parsed.mouseMode === 'relative') {
        merged.mouseMode = parsed.mouseMode;
      }
      if (typeof parsed.sensitivity === 'number') {
        merged.sensitivity = Math.min(2.0, Math.max(0.6, parsed.sensitivity));
      }
      if (typeof parsed.invertY === 'boolean') merged.invertY = parsed.invertY;
      if (typeof parsed.lockMouse === 'boolean') merged.lockMouse = parsed.lockMouse;
      if (typeof parsed.wrapRods === 'boolean') merged.wrapRods = parsed.wrapRods;
      if (typeof parsed.sound === 'boolean') merged.sound = parsed.sound;
      if (parsed.graphicsQuality === 'high' || parsed.graphicsQuality === 'performance') {
        merged.graphicsQuality = parsed.graphicsQuality;
      }
      if (parsed.tableView === 'opaco3d' || parsed.tableView === 'opaco2d' || parsed.tableView === 'classic') {
        merged.tableView = parsed.tableView;
      }
      if (parsed.difficulty in DIFFICULTY_META) merged.difficulty = parsed.difficulty;
      if (typeof parsed.targetScore === 'number' && Number.isInteger(parsed.targetScore)) {
        merged.targetScore = Math.min(12, Math.max(5, parsed.targetScore));
      }
      if ([1, 3, 5].includes(parsed.seriesFormat)) {
        merged.seriesFormat = parsed.seriesFormat;
      }
    }
    return merged;
  } catch {
    return cloneDefaults();
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function formatBinding(code) {
  if (!code) return '—';
  const mouseMap = {
    Mouse0: 'Click SX',
    Mouse1: 'Rotella',
    Mouse2: 'Click DX',
    Mouse3: 'Mouse 4',
    Mouse4: 'Mouse 5',
  };
  if (mouseMap[code]) return mouseMap[code];
  if (code.startsWith('Key')) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  const special = {
    Space: 'Spazio',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ShiftLeft: 'Shift SX',
    ShiftRight: 'Shift DX',
    ControlLeft: 'Ctrl SX',
    ControlRight: 'Ctrl DX',
    AltLeft: 'Alt SX',
    AltRight: 'Alt DX',
    Enter: 'Invio',
    Escape: 'ESC',
    Tab: 'Tab',
    Backspace: 'Canc ←',
  };
  return special[code] || code;
}

export function createRods() {
  return ROD_BLUEPRINTS.map((bp) => {
    const x = TABLE.pitchLeft + bp.xNorm * TABLE.pitchWidth;
    const minOff = Math.min(...bp.offsets);
    const maxOff = Math.max(...bp.offsets);
    let minY = TABLE.pitchTop + TABLE.wallBumperPad + TABLE.figureHalfH - minOff;
    let maxY = TABLE.pitchBottom - TABLE.wallBumperPad - TABLE.figureHalfH - maxOff;

    // Classic real-world goalkeeper constraint: GK slides strictly along the goal mouth
    // (stops right at the goalposts, never wandering into the corners!)
    if (bp.role === 'Portiere') {
      minY = TABLE.goalTop + 12;
      maxY = TABLE.goalBottom - 12;
    }

    return {
      ...bp,
      x,
      y: TABLE.centerY,
      targetY: TABLE.centerY,
      velY: 0,
      minY,
      maxY,
      dir: bp.team === 'blue' ? 1 : -1, // Blue shoots right (+1), Red shoots left (-1)
      angle: 0,          // negative = pulled back (wind-up), positive = swung forward (kick)
      angVel: 0,
      charge: 0,         // 0..1 while holding
      state: 'idle',     // 'idle' | 'charging' | 'swing' | 'backCharging' | 'backSwing' | 'recover' | 'raised'
      raised: false,     // auto-lifted out of the ball's path when ahead of active rod
      raiseBlend: 0,     // 0 (down) .. 1 (fully lifted) for smooth visuals
      dampening: false,     // true while Stop/Ammortizza is actively engaged
      stopWant: false,      // player is holding Shift
      stopTimer: 0,         // elapsed active stop time (max TABLE.stopMaxDuration)
      stopCooldown: 0,      // cooldown remaining before next Stop
      swingPeakPower: 0,
      swingTimer: 0,
      hitCooldowns: new Map(), // prevent double-hit in same swing
      bumperFlashTop: 0,
      bumperFlashBot: 0,
      handlePulse: 0,
    };
  });
}
