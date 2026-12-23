// High-craft Canvas 2D renderer for Biliardino Classico

import { ROD_BLUEPRINTS, TABLE } from './config.js';

export function detectBrowserGpu() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return { accelerated: false, label: 'WebGL disattivato (rendering software)' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    const isSoftware = /swiftshader|llvmpipe|software|basic render|mesa offscreen|subzero/i.test(raw);
    return {
      accelerated: !isSoftware,
      label: raw ? raw.slice(0, 56) : (isSoftware ? 'Rendering software' : 'GPU hardware attiva'),
    };
  } catch {
    return { accelerated: false, label: 'Stato GPU non rilevabile' };
  }
}

export class BiliardinoRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
    this.quality = 'high'; // 'high' | 'performance'
    this.tableView = 'classic'; // 'classic' | 'opaco2d' | 'opaco3d'
    this.tilt3d = 0.08;
    this.bgCanvas = document.createElement('canvas');
    this.bgCanvas.width = TABLE.width;
    this.bgCanvas.height = TABLE.height;
    this._figs3d = [];
    this._initCachedAssets();
    this._prerenderTable();
  }

  _initCachedAssets() {
    const ctx = this.ctx;
    const hw = TABLE.figureHalfW;
    const hh = TABLE.figureHalfH;

    // Pre-render 2x supersampled ball sprites (eliminates radial gradient allocations per frame)
    const ballPad = 4;
    const ballLogicalSize = (TABLE.ballRadius + ballPad) * 2;
    const spriteScale = 2;
    const makeBallSprite = (isMatte) => {
      const c = document.createElement('canvas');
      c.width = ballLogicalSize * spriteScale;
      c.height = ballLogicalSize * spriteScale;
      const g = c.getContext('2d');
      g.scale(spriteScale, spriteScale);
      const cx = ballLogicalSize / 2;
      const cy = ballLogicalSize / 2;
      const r = TABLE.ballRadius;
      const grad = isMatte
        ? g.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.15, cx, cy, r)
        : g.createRadialGradient(cx - r * 0.34, cy - r * 0.34, r * 0.12, cx, cy, r);
      if (isMatte) {
        grad.addColorStop(0, '#f8fafc');
        grad.addColorStop(0.75, '#e2e8f0');
        grad.addColorStop(1, '#94a3b8');
      } else {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.58, '#f0ece1');
        grad.addColorStop(0.88, '#cfc7b4');
        grad.addColorStop(1, '#9e9583');
      }
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fillStyle = grad;
      g.fill();
      g.strokeStyle = isMatte ? 'rgba(30, 41, 59, 0.26)' : 'rgba(60, 50, 35, 0.32)';
      g.lineWidth = 1;
      g.stroke();
      if (!isMatte) {
        g.beginPath();
        g.ellipse(cx - 4.2, cy - 4.8, 3.6, 2.2, -0.6, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255, 255, 255, 0.85)';
        g.fill();
      }
      return c;
    };
    this._ballLogicalSize = ballLogicalSize;
    this._ballClassicSprite = makeBallSprite(false);
    this._ballMatteSprite = makeBallSprite(true);

    // Helper for cached origin-relative linear gradients
    const makeLin = (x0, y0, x1, y1, stops) => {
      const gr = ctx.createLinearGradient(x0, y0, x1, y1);
      for (const [t, col] of stops) gr.addColorStop(t, col);
      return gr;
    };
    const makeRad = (x0, y0, r0, x1, y1, r1, stops) => {
      const gr = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
      for (const [t, col] of stops) gr.addColorStop(t, col);
      return gr;
    };

    // Cached lane highlights (centered at x = 0)
    this._laneGrads = {
      goldBase: makeLin(-46, 0, 46, 0, [[0, 'rgba(255, 216, 72, 0)'], [0.5, 'rgba(255, 216, 72, 1)'], [1, 'rgba(255, 216, 72, 0)']]),
      orangeBase: makeLin(-46, 0, 46, 0, [[0, 'rgba(255, 165, 48, 0)'], [0.5, 'rgba(255, 165, 48, 1)'], [1, 'rgba(255, 165, 48, 0)']]),
      cyanBase: makeLin(-46, 0, 46, 0, [[0, 'rgba(72, 219, 251, 0)'], [0.5, 'rgba(72, 219, 251, 1)'], [1, 'rgba(72, 219, 251, 0)']]),
      mintBase: makeLin(-46, 0, 46, 0, [[0, 'rgba(74, 222, 128, 0)'], [0.5, 'rgba(74, 222, 128, 1)'], [1, 'rgba(74, 222, 128, 0)']]),
      secondHand: makeLin(-32, 0, 32, 0, [[0, 'rgba(45, 212, 191, 0)'], [0.5, 'rgba(45, 212, 191, 0.14)'], [1, 'rgba(45, 212, 191, 0)']]),
      aiBase: makeLin(-28, 0, 28, 0, [[0, 'rgba(232, 72, 72, 0)'], [0.5, 'rgba(255, 95, 95, 1)'], [1, 'rgba(232, 72, 72, 0)']]),
    };

    // Cached rod shaft gradients (centered at x = 0)
    this._shaftGrads = {
      neutral: makeLin(-4.5, 0, 4.5, 0, [[0, '#5d6368'], [0.35, '#f2f5f7'], [0.68, '#b5bcc2'], [1, '#4c5257']]),
      gold: makeLin(-5.5, 0, 5.5, 0, [[0, '#9c6e0c'], [0.35, '#fffdf2'], [0.65, '#ffe066'], [1, '#855808']]),
      orange: makeLin(-5.5, 0, 5.5, 0, [[0, '#9c6e0c'], [0.35, '#fffdf2'], [0.65, '#ffb454'], [1, '#855808']]),
      cyan: makeLin(-5.5, 0, 5.5, 0, [[0, '#0e7490'], [0.35, '#fffdf2'], [0.65, '#67e8f9'], [1, '#155e75']]),
      mint: makeLin(-5.5, 0, 5.5, 0, [[0, '#166534'], [0.35, '#fffdf2'], [0.65, '#86efac'], [1, '#14532d']]),
      teal: makeLin(-5, 0, 5, 0, [[0, '#115e59'], [0.38, '#f0fdfa'], [0.68, '#5eead4'], [1, '#134e4a']]),
    };

    // Cached handle gradients (keyed by width 20 or 24 so corners stay perfectly circular)
    const makeHandleSet = (hw) => ({
      matte: makeLin(-hw, 0, hw, 0, [[0, '#121519'], [0.42, '#20242b'], [1, '#0e1014']]),
      matteActive: makeLin(-hw, 0, hw, 0, [[0, '#121519'], [0.42, '#2c323b'], [1, '#0e1014']]),
      blue: makeLin(-hw, 0, hw, 0, [[0, '#10346b'], [0.38, '#2e72d8'], [1, '#0b2247']]),
      blueActive: makeLin(-hw, 0, hw, 0, [[0, '#10346b'], [0.38, '#5aa7ff'], [1, '#0b2247']]),
      blueRaised: makeLin(-hw, 0, hw, 0, [[0, '#1d2d45'], [0.38, '#4a6a96'], [1, '#121d2c']]),
      blueRaisedActive: makeLin(-hw, 0, hw, 0, [[0, '#1d2d45'], [0.38, '#5aa7ff'], [1, '#121d2c']]),
      red: makeLin(-hw, 0, hw, 0, [[0, '#5a1313'], [0.38, '#e14848'], [1, '#3b0b0b']]),
    });
    this._handleGrads = {
      10: makeHandleSet(10),
      12: makeHandleSet(12),
    };

    // Cached figure torso gradients (origin at torso center, exact (-hw, -hh) -> (hw, hh))
    this._torsoGrads = {
      blueClassic: makeLin(-hw, -hh, hw, hh, [[0, '#5ba2ff'], [0.5, '#1f70eb'], [1, '#0f3c87']]),
      redClassic: makeLin(-hw, -hh, hw, hh, [[0, '#ff6b6b'], [0.5, '#d93838'], [1, '#7f1b1b']]),
      blueMatte: makeLin(-hw, -hh, hw, hh, [[0, '#3b82f6'], [0.55, '#2264d8'], [1, '#154296']]),
      redMatte: makeLin(-hw, -hh, hw, hh, [[0, '#f25c36'], [0.55, '#d9401a'], [1, '#9c280d']]),
    };

    // Cached figure head gradients (origin at head center, radius 9.4)
    const headR = 9.4;
    this._headGrads = {
      skin: makeRad(-2.8, -2.8, 1, 0, 0, headR, [[0, '#ffd9b3'], [0.75, '#e2a878'], [1, '#a86e42']]),
      blueMatte: makeRad(-2.4, -2.4, 1.4, 0, 0, headR, [[0, '#3b82f6'], [0.7, '#2264d8'], [1, '#154296']]),
      redMatte: makeRad(-2.4, -2.4, 1.4, 0, 0, headR, [[0, '#f25c36'], [0.7, '#d9401a'], [1, '#9c280d']]),
    };

    // Cached swing motion blur gradients (centered at x = 0, positive direction)
    this._swingGrads = {
      fwdNormal: makeLin(-14, 0, TABLE.figureReach + 6, 0, [[0, 'rgba(255, 255, 255, 0)'], [1, 'rgba(255, 255, 255, 0.38)']]),
      fwdSuper: makeLin(-14, 0, TABLE.figureReach + 6, 0, [[0, 'rgba(255, 255, 255, 0)'], [1, 'rgba(255, 210, 100, 0.58)']]),
      backNormal: makeLin(14, 0, -(TABLE.figureReach + 6), 0, [[0, 'rgba(255, 255, 255, 0)'], [1, 'rgba(160, 220, 255, 0.44)']]),
      backSuper: makeLin(14, 0, -(TABLE.figureReach + 6), 0, [[0, 'rgba(255, 255, 255, 0)'], [1, 'rgba(130, 225, 255, 0.62)']]),
    };

    // Cached charge bar vertical gradients (height 66, bottom -> top)
    this._chargeGrads = {
      fwd: makeLin(0, 66, 0, 0, [[0, '#36d17f'], [0.55, '#f2be42'], [1, '#ff5252']]),
      back: makeLin(0, 66, 0, 0, [[0, '#38bdf8'], [0.55, '#60a5fa'], [1, '#c084fc']]),
    };
  }

  setQuality(mode) {
    this.quality = mode === 'performance' ? 'performance' : 'high';
  }

  setTableView(view) {
    const next = (view === 'opaco3d' || view === 'opaco2d' || view === 'classic') ? view : 'classic';
    if (this.tableView === next) return;
    this.tableView = next;
    this._prerenderTable();
  }

  _proj(x, y, z = 0) {
    const tilt = this.tilt3d;
    const ny = y / TABLE.height;
    const scale = (1 - tilt) + ny * tilt;
    const px = TABLE.centerX + (x - TABLE.centerX) * scale;
    const topM = 18 + tilt * 120;
    const botM = 30 + tilt * 165;
    const py = topM + (TABLE.height - topM - botM) * ny - z * scale * (0.7 + tilt * 2.2);
    return { x: px, y: py, s: scale };
  }

  _poly(ctx, pts, fill, stroke = null, lw = 1.5) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const pr = this._proj(pts[i][0], pts[i][1], pts[i][2] || 0);
      if (i === 0) ctx.moveTo(pr.x, pr.y);
      else ctx.lineTo(pr.x, pr.y);
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  _prerenderTable() {
    const ctx = this.bgCanvas.getContext('2d');
    ctx.clearRect(0, 0, TABLE.width, TABLE.height);
    if (this.tableView === 'opaco3d') {
      this._prerenderOpaco3DTable(ctx);
    } else if (this.tableView === 'opaco2d') {
      this._prerenderOpaco2DTable(ctx);
    } else {
      this._prerenderClassicTable(ctx);
    }
  }

  _prerenderOpaco2DTable(ctx) {
    const W = TABLE.width;
    const H = TABLE.height;

    // 1. Matte black outer cabinet deck with subtle matte crimson outer rim
    this._roundRect(ctx, 0, 0, W, H, 18);
    ctx.fillStyle = '#1c2026';
    ctx.fill();

    // Matte crimson exterior edge accents (matching the red side cabinet in the reference)
    ctx.save();
    this._roundRect(ctx, 0, 0, W, H, 18);
    ctx.clip();
    ctx.fillStyle = '#8b242b';
    ctx.fillRect(0, H - 10, W, 10);
    ctx.fillRect(0, 0, W, 8);
    ctx.restore();

    this._roundRect(ctx, 2, 2, W - 4, H - 4, 16);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 2. Crisp matte off-white inner cabinet walls surrounding the pitch
    const bezelPad = 15;
    this._roundRect(
      ctx,
      TABLE.pitchLeft - bezelPad,
      TABLE.pitchTop - bezelPad,
      TABLE.pitchWidth + bezelPad * 2,
      TABLE.pitchHeight + bezelPad * 2,
      8
    );
    ctx.fillStyle = '#e4e8ec';
    ctx.fill();
    ctx.strokeStyle = '#111418';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Matte black circular rod bushings embedded along the white inner walls
    const bushTopY = TABLE.pitchTop - bezelPad * 0.5;
    const bushBotY = TABLE.pitchBottom + bezelPad * 0.5;
    for (const bp of ROD_BLUEPRINTS) {
      const rx = TABLE.pitchLeft + bp.xNorm * TABLE.pitchWidth;
      for (const by of [bushTopY, bushBotY]) {
        ctx.fillStyle = '#1b1f25';
        ctx.beginPath();
        ctx.roundRect(rx - 11, by - 6.5, 22, 13, 4);
        ctx.fill();
      }
    }

    // 3. Uniform matte emerald green pitch (zero reflections, zero stripes)
    ctx.save();
    ctx.beginPath();
    ctx.rect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);
    ctx.clip();

    ctx.fillStyle = '#1a7a47';
    ctx.fillRect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);

    // Authentic sloped matte corner ramps
    const c = TABLE.cornerRamp;
    const cWall = TABLE.cornerRamp * 0.56;
    const drawMatteRamp = (ptsOuter, ptsBevel) => {
      ctx.beginPath();
      ctx.moveTo(ptsOuter[0][0], ptsOuter[0][1]);
      ctx.lineTo(ptsOuter[1][0], ptsOuter[1][1]);
      ctx.lineTo(ptsOuter[2][0], ptsOuter[2][1]);
      ctx.closePath();
      ctx.fillStyle = '#166e3f';
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.setLineDash([7, 6]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ptsOuter[1][0], ptsOuter[1][1]);
      ctx.lineTo(ptsOuter[2][0], ptsOuter[2][1]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.moveTo(ptsBevel[0][0], ptsBevel[0][1]);
      ctx.lineTo(ptsBevel[1][0], ptsBevel[1][1]);
      ctx.lineTo(ptsBevel[2][0], ptsBevel[2][1]);
      ctx.closePath();
      ctx.fillStyle = '#135f36';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ptsBevel[1][0], ptsBevel[1][1]);
      ctx.lineTo(ptsBevel[2][0], ptsBevel[2][1]);
      ctx.stroke();
    };
    drawMatteRamp(
      [[TABLE.pitchLeft, TABLE.pitchTop], [TABLE.pitchLeft + c + 24, TABLE.pitchTop], [TABLE.pitchLeft, TABLE.pitchTop + c + 24]],
      [[TABLE.pitchLeft, TABLE.pitchTop], [TABLE.pitchLeft + cWall, TABLE.pitchTop], [TABLE.pitchLeft, TABLE.pitchTop + cWall]]
    );
    drawMatteRamp(
      [[TABLE.pitchRight, TABLE.pitchTop], [TABLE.pitchRight - c - 24, TABLE.pitchTop], [TABLE.pitchRight, TABLE.pitchTop + c + 24]],
      [[TABLE.pitchRight, TABLE.pitchTop], [TABLE.pitchRight - cWall, TABLE.pitchTop], [TABLE.pitchRight, TABLE.pitchTop + cWall]]
    );
    drawMatteRamp(
      [[TABLE.pitchLeft, TABLE.pitchBottom], [TABLE.pitchLeft + c + 24, TABLE.pitchBottom], [TABLE.pitchLeft, TABLE.pitchBottom - c - 24]],
      [[TABLE.pitchLeft, TABLE.pitchBottom], [TABLE.pitchLeft + cWall, TABLE.pitchBottom], [TABLE.pitchLeft, TABLE.pitchBottom - cWall]]
    );
    drawMatteRamp(
      [[TABLE.pitchRight, TABLE.pitchBottom], [TABLE.pitchRight - c - 24, TABLE.pitchBottom], [TABLE.pitchRight, TABLE.pitchBottom - c - 24]],
      [[TABLE.pitchRight, TABLE.pitchBottom], [TABLE.pitchRight - cWall, TABLE.pitchBottom], [TABLE.pitchRight, TABLE.pitchBottom - cWall]]
    );

    // Clean matte white pitch markings
    ctx.strokeStyle = 'rgba(244, 247, 244, 0.86)';
    ctx.lineWidth = 3.4;
    ctx.strokeRect(TABLE.pitchLeft + 1.5, TABLE.pitchTop + 1.5, TABLE.pitchWidth - 3, TABLE.pitchHeight - 3);
    ctx.beginPath();
    ctx.moveTo(TABLE.centerX, TABLE.pitchTop);
    ctx.lineTo(TABLE.centerX, TABLE.pitchBottom);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(TABLE.centerX, TABLE.centerY, 92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(TABLE.centerX, TABLE.centerY, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 247, 244, 0.88)';
    ctx.fill();

    const penW = 190;
    const penH = 390;
    const goalBoxW = 74;
    const goalBoxH = 250;
    ctx.strokeRect(TABLE.pitchLeft, TABLE.centerY - penH / 2, penW, penH);
    ctx.strokeRect(TABLE.pitchLeft, TABLE.centerY - goalBoxH / 2, goalBoxW, goalBoxH);
    ctx.strokeRect(TABLE.pitchRight - penW, TABLE.centerY - penH / 2, penW, penH);
    ctx.strokeRect(TABLE.pitchRight - goalBoxW, TABLE.centerY - goalBoxH / 2, goalBoxW, goalBoxH);

    ctx.beginPath();
    ctx.arc(TABLE.pitchLeft + penW - 22, TABLE.centerY, 64, -0.95, 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(TABLE.pitchRight - penW + 22, TABLE.centerY, 64, Math.PI - 0.95, Math.PI + 0.95);
    ctx.stroke();

    // Subtle matte inset border shadow
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.lineWidth = 8;
    ctx.strokeRect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);
    ctx.restore();

    // 4. Recessed matte dark goal pockets
    this._drawGoalPocket(ctx, 'left');
    this._drawGoalPocket(ctx, 'right');

    // Matte steel goal post pins
    const posts = [
      [TABLE.pitchLeft, TABLE.goalTop],
      [TABLE.pitchLeft, TABLE.goalBottom],
      [TABLE.pitchRight, TABLE.goalTop],
      [TABLE.pitchRight, TABLE.goalBottom],
    ];
    for (const [px, py] of posts) {
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#cbd5e1';
      ctx.fill();
      ctx.strokeStyle = '#1e2228';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  _prerenderOpaco3DTable(ctx) {
    const W = TABLE.width;
    const H = TABLE.height;
    const wallH = 34;
    const apronD = 42;

    // 1. Matte dark room backdrop
    ctx.fillStyle = '#121519';
    ctx.fillRect(0, 0, W, H);

    // Soft ambient shadow beneath the 3D cabinet
    this._poly(ctx, [[-14, H + 12, -44], [W + 14, H + 12, -44], [W + 18, 12, -44], [-18, 12, -44]], 'rgba(0, 0, 0, 0.45)');

    // 2. Matte Crimson / Burgundy Exterior Front Apron
    const fpTop = this._proj(W / 2, H, wallH);
    const fpBot = this._proj(W / 2, H, wallH - apronD);
    const redFront = ctx.createLinearGradient(0, fpTop.y, 0, fpBot.y);
    redFront.addColorStop(0, '#96282f');
    redFront.addColorStop(1, '#68181e');
    this._poly(
      ctx,
      [[0, H, wallH], [W, H, wallH], [W, H, wallH - apronD], [0, H, wallH - apronD]],
      redFront,
      'rgba(0, 0, 0, 0.35)',
      1.4
    );

    // Matte black circular bearing flanges on front red apron
    for (const bp of ROD_BLUEPRINTS) {
      const rx = TABLE.pitchLeft + bp.xNorm * TABLE.pitchWidth;
      const fl = this._proj(rx, H, wallH - 16);
      ctx.fillStyle = '#1a1d22';
      ctx.beginPath();
      ctx.ellipse(fl.x, fl.y, 12 * fl.s, 9.5 * fl.s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const xn of [0.23, 0.5, 0.77]) {
      const b = this._proj(TABLE.pitchLeft + xn * TABLE.pitchWidth, H, wallH - 30);
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(b.x, b.y, 3.6 * b.s, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Matte-Black Top Cabinet Deck (z = wallH)
    this._poly(ctx, [[0, 0, wallH], [W, 0, wallH], [W, H, wallH], [0, H, wallH]], '#1c2026', 'rgba(255, 255, 255, 0.08)', 1.8);

    // 4. Uniform Matte Emerald Green Pitch (z = 0, zero reflections!)
    this._poly(
      ctx,
      [[TABLE.pitchLeft, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.pitchBottom, 0], [TABLE.pitchLeft, TABLE.pitchBottom, 0]],
      '#1a7a47'
    );

    ctx.save();
    ctx.beginPath();
    const pCorners = [
      [TABLE.pitchLeft, TABLE.pitchTop, 0],
      [TABLE.pitchRight, TABLE.pitchTop, 0],
      [TABLE.pitchRight, TABLE.pitchBottom, 0],
      [TABLE.pitchLeft, TABLE.pitchBottom, 0],
    ];
    for (let i = 0; i < pCorners.length; i++) {
      const pr = this._proj(pCorners[i][0], pCorners[i][1], 0);
      if (i === 0) ctx.moveTo(pr.x, pr.y);
      else ctx.lineTo(pr.x, pr.y);
    }
    ctx.closePath();
    ctx.clip();

    // Subtle matte depth shadow along far inner wall only
    const pTop = this._proj(TABLE.centerX, TABLE.pitchTop, 0);
    const pSh = this._proj(TABLE.centerX, TABLE.pitchTop + 36, 0);
    const farSh = ctx.createLinearGradient(0, pTop.y, 0, pSh.y);
    farSh.addColorStop(0, 'rgba(0, 16, 8, 0.34)');
    farSh.addColorStop(1, 'rgba(0, 16, 8, 0)');
    ctx.fillStyle = farSh;
    ctx.fillRect(0, pTop.y, W, pSh.y - pTop.y);

    // Authentic sloped matte corner ramps
    const cR = TABLE.cornerRamp * 0.62;
    const rampFill = '#15693c';
    const rampLine = 'rgba(255, 255, 255, 0.25)';
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.pitchTop, 0], [TABLE.pitchLeft + cR, TABLE.pitchTop, 0], [TABLE.pitchLeft, TABLE.pitchTop + cR, 0]], rampFill, rampLine, 1.5);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.pitchTop, 0], [TABLE.pitchRight - cR, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.pitchTop + cR, 0]], rampFill, rampLine, 1.5);
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.pitchBottom, 0], [TABLE.pitchLeft + cR, TABLE.pitchBottom, 0], [TABLE.pitchLeft, TABLE.pitchBottom - cR, 0]], rampFill, rampLine, 1.5);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.pitchBottom, 0], [TABLE.pitchRight - cR, TABLE.pitchBottom, 0], [TABLE.pitchRight, TABLE.pitchBottom - cR, 0]], rampFill, rampLine, 1.5);

    // Clean matte white pitch markings
    const lineCol = 'rgba(244, 247, 244, 0.86)';
    this._poly(
      ctx,
      [[TABLE.pitchLeft + 2, TABLE.pitchTop + 2, 0], [TABLE.pitchRight - 2, TABLE.pitchTop + 2, 0], [TABLE.pitchRight - 2, TABLE.pitchBottom - 2, 0], [TABLE.pitchLeft + 2, TABLE.pitchBottom - 2, 0]],
      null,
      lineCol,
      3.2
    );

    const m1 = this._proj(TABLE.centerX, TABLE.pitchTop, 0);
    const m2 = this._proj(TABLE.centerX, TABLE.pitchBottom, 0);
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(m1.x, m1.y);
    ctx.lineTo(m2.x, m2.y);
    ctx.stroke();

    const cP = this._proj(TABLE.centerX, TABLE.centerY, 0);
    ctx.beginPath();
    ctx.ellipse(cP.x, cP.y, 92 * cP.s, 86 * cP.s, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = lineCol;
    ctx.beginPath();
    ctx.ellipse(cP.x, cP.y, 6.5 * cP.s, 6 * cP.s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Penalty & goal boxes
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.centerY - 195, 0], [TABLE.pitchLeft + 190, TABLE.centerY - 195, 0], [TABLE.pitchLeft + 190, TABLE.centerY + 195, 0], [TABLE.pitchLeft, TABLE.centerY + 195, 0]], null, lineCol, 3);
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.centerY - 125, 0], [TABLE.pitchLeft + 74, TABLE.centerY - 125, 0], [TABLE.pitchLeft + 74, TABLE.centerY + 125, 0], [TABLE.pitchLeft, TABLE.centerY + 125, 0]], null, lineCol, 2.8);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.centerY - 195, 0], [TABLE.pitchRight - 190, TABLE.centerY - 195, 0], [TABLE.pitchRight - 190, TABLE.centerY + 195, 0], [TABLE.pitchRight, TABLE.centerY + 195, 0]], null, lineCol, 3);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.centerY - 125, 0], [TABLE.pitchRight - 74, TABLE.centerY - 125, 0], [TABLE.pitchRight - 74, TABLE.centerY + 125, 0], [TABLE.pitchRight, TABLE.centerY + 125, 0]], null, lineCol, 2.8);

    // Penalty arcs
    const paL = this._proj(TABLE.pitchLeft + 168, TABLE.centerY, 0);
    const paR = this._proj(TABLE.pitchRight - 168, TABLE.centerY, 0);
    ctx.beginPath();
    ctx.ellipse(paL.x, paL.y, 64 * paL.s, 60 * paL.s, 0, -0.95, 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(paR.x, paR.y, 64 * paR.s, 60 * paR.s, 0, Math.PI - 0.95, Math.PI + 0.95);
    ctx.stroke();
    ctx.restore();

    // 5. Matte Off-White Inner Cabinet Walls
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.pitchTop, wallH], [TABLE.pitchLeft, TABLE.pitchTop, wallH]], '#e8ecf0', '#cbd5e1', 1);
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.pitchTop, 0], [TABLE.pitchLeft, TABLE.goalTop, 0], [TABLE.pitchLeft, TABLE.goalTop, wallH], [TABLE.pitchLeft, TABLE.pitchTop, wallH]], '#dce2e8', '#cbd5e1', 1);
    this._poly(ctx, [[TABLE.pitchLeft, TABLE.goalBottom, 0], [TABLE.pitchLeft, TABLE.pitchBottom, 0], [TABLE.pitchLeft, TABLE.pitchBottom, wallH], [TABLE.pitchLeft, TABLE.goalBottom, wallH]], '#dce2e8', '#cbd5e1', 1);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.pitchTop, 0], [TABLE.pitchRight, TABLE.goalTop, 0], [TABLE.pitchRight, TABLE.goalTop, wallH], [TABLE.pitchRight, TABLE.pitchTop, wallH]], '#cfd6de', '#cbd5e1', 1);
    this._poly(ctx, [[TABLE.pitchRight, TABLE.goalBottom, 0], [TABLE.pitchRight, TABLE.pitchBottom, 0], [TABLE.pitchRight, TABLE.pitchBottom, wallH], [TABLE.pitchRight, TABLE.goalBottom, wallH]], '#cfd6de', '#cbd5e1', 1);

    // 6. Recessed Matte 3D Goal Pockets
    for (const side of ['left', 'right']) {
      const isL = side === 'left';
      const xIn = isL ? TABLE.pitchLeft : TABLE.pitchRight;
      const xOut = isL ? TABLE.pitchLeft - TABLE.goalDepth : TABLE.pitchRight + TABLE.goalDepth;
      this._poly(ctx, [[xOut, TABLE.goalTop, 0], [xIn, TABLE.goalTop, 0], [xIn, TABLE.goalBottom, 0], [xOut, TABLE.goalBottom, 0]], '#111814');
      this._poly(ctx, [[xOut, TABLE.goalTop, 0], [xOut, TABLE.goalBottom, 0], [xOut, TABLE.goalBottom, wallH], [xOut, TABLE.goalTop, wallH]], '#1d2228');
      this._poly(ctx, [[xOut, TABLE.goalTop, 0], [xIn, TABLE.goalTop, 0], [xIn, TABLE.goalTop, wallH], [xOut, TABLE.goalTop, wallH]], '#282e36');
      this._poly(ctx, [[xOut, TABLE.goalTop, wallH], [xIn, TABLE.goalTop, wallH], [xIn, TABLE.goalBottom, wallH], [xOut, TABLE.goalBottom, wallH]], null, '#111418', 2.6);
      // White goal line
      const gl1 = this._proj(xIn, TABLE.goalTop + 2, 0);
      const gl2 = this._proj(xIn, TABLE.goalBottom - 2, 0);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(gl1.x, gl1.y);
      ctx.lineTo(gl2.x, gl2.y);
      ctx.stroke();
    }

    // Matte black inner rim framing the white walls
    this._poly(
      ctx,
      [[TABLE.pitchLeft, TABLE.pitchTop, wallH], [TABLE.pitchRight, TABLE.pitchTop, wallH], [TABLE.pitchRight, TABLE.pitchBottom, wallH], [TABLE.pitchLeft, TABLE.pitchBottom, wallH]],
      null,
      '#111418',
      2.8
    );

    // Matte black bushings on far white inner wall
    const rodZ = 21;
    for (const bp of ROD_BLUEPRINTS) {
      const rx = TABLE.pitchLeft + bp.xNorm * TABLE.pitchWidth;
      const bFar = this._proj(rx, TABLE.pitchTop, rodZ);
      ctx.fillStyle = '#1e2228';
      ctx.beginPath();
      ctx.ellipse(bFar.x, bFar.y, 11 * bFar.s, 10 * bFar.s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _prerenderClassicTable(ctx) {
    const W = TABLE.width;
    const H = TABLE.height;

    // 1. Outer walnut wooden cabinet body
    const woodGrad = ctx.createLinearGradient(0, 0, 0, H);
    woodGrad.addColorStop(0, '#5a351e');
    woodGrad.addColorStop(0.18, '#744527');
    woodGrad.addColorStop(0.5, '#643a20');
    woodGrad.addColorStop(0.82, '#714225');
    woodGrad.addColorStop(1, '#472815');
    this._roundRect(ctx, 0, 0, W, H, 18);
    ctx.fillStyle = woodGrad;
    ctx.fill();

    // Subtle horizontal wood grain streaks
    ctx.save();
    this._roundRect(ctx, 0, 0, W, H, 18);
    ctx.clip();
    for (let i = 0; i < 95; i++) {
      const y = (i / 95) * H + Math.sin(i * 1.7) * 4;
      ctx.strokeStyle = i % 2 === 0
        ? 'rgba(30, 14, 6, 0.14)'
        : 'rgba(255, 200, 140, 0.045)';
      ctx.lineWidth = 1 + (i % 3);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(W * 0.3, y + Math.sin(i) * 8, W * 0.7, y - Math.cos(i) * 8, W, y + Math.sin(i * 0.5) * 4);
      ctx.stroke();
    }
    ctx.restore();

    // Cabinet beveled outer highlight & inner shadow rim
    this._roundRect(ctx, 2, 2, W - 4, H - 4, 16);
    ctx.strokeStyle = 'rgba(255, 210, 155, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Recessed inner wooden bezel surrounding the pitch
    const bezelPad = 14;
    this._roundRect(
      ctx,
      TABLE.pitchLeft - bezelPad,
      TABLE.pitchTop - bezelPad,
      TABLE.pitchWidth + bezelPad * 2,
      TABLE.pitchHeight + bezelPad * 2,
      10
    );
    ctx.fillStyle = '#361f10';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 205, 145, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Brushed aluminum/chrome corner brackets + brass screws
    const corners = [
      [18, 18], [W - 18, 18], [18, H - 18], [W - 18, H - 18],
    ];
    for (const [cx, cy] of corners) {
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      const bGrad = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, 8);
      bGrad.addColorStop(0, '#f3d492');
      bGrad.addColorStop(0.7, '#9e7634');
      bGrad.addColorStop(1, '#583f18');
      ctx.fillStyle = bGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Side rail screw holes & metallic bushing rings (where rods exit the cabinet)
    const bushTopY = TABLE.pitchTop - bezelPad * 0.5;
    const bushBotY = TABLE.pitchBottom + bezelPad * 0.5;
    for (const bp of ROD_BLUEPRINTS) {
      const rx = TABLE.pitchLeft + bp.xNorm * TABLE.pitchWidth;
      for (const by of [bushTopY, bushBotY]) {
        ctx.fillStyle = '#1d1c1a';
        ctx.beginPath();
        ctx.roundRect(rx - 10, by - 6, 20, 12, 3);
        ctx.fill();
        ctx.strokeStyle = '#9aa1a7';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // 2. Classic green pitch felt with alternating stripes
    ctx.save();
    ctx.beginPath();
    ctx.rect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);
    ctx.clip();

    const stripes = 12;
    const stripeW = TABLE.pitchWidth / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1b7a48' : '#1f8650';
      ctx.fillRect(TABLE.pitchLeft + i * stripeW, TABLE.pitchTop, stripeW + 1, TABLE.pitchHeight);
    }

    // Subtle overhead warm pool of light across pitch
    const lamp = ctx.createRadialGradient(
      TABLE.centerX, TABLE.centerY, 80,
      TABLE.centerX, TABLE.centerY, TABLE.pitchWidth * 0.62
    );
    lamp.addColorStop(0, 'rgba(180, 255, 200, 0.11)');
    lamp.addColorStop(0.65, 'rgba(0, 0, 0, 0)');
    lamp.addColorStop(1, 'rgba(0, 20, 10, 0.28)');
    ctx.fillStyle = lamp;
    ctx.fillRect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);

    // Subtle felt texture grain speckles
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    for (let i = 0; i < 2400; i++) {
      const gx = TABLE.pitchLeft + ((i * 73.13) % TABLE.pitchWidth);
      const gy = TABLE.pitchTop + ((i * 41.79) % TABLE.pitchHeight);
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }

    // White painted pitch markings
    ctx.strokeStyle = 'rgba(245, 248, 244, 0.78)';
    ctx.lineWidth = 3.5;

    // Outer pitch border
    ctx.strokeRect(TABLE.pitchLeft + 1.5, TABLE.pitchTop + 1.5, TABLE.pitchWidth - 3, TABLE.pitchHeight - 3);

    // Halfway line
    ctx.beginPath();
    ctx.moveTo(TABLE.centerX, TABLE.pitchTop);
    ctx.lineTo(TABLE.centerX, TABLE.pitchBottom);
    ctx.stroke();

    // Center circle & spot
    ctx.beginPath();
    ctx.arc(TABLE.centerX, TABLE.centerY, 92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(TABLE.centerX, TABLE.centerY, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 248, 244, 0.85)';
    ctx.fill();

    // Penalty boxes & goal boxes
    const penW = 190;
    const penH = 390;
    const goalBoxW = 74;
    const goalBoxH = 250;
    // Left
    ctx.strokeRect(TABLE.pitchLeft, TABLE.centerY - penH / 2, penW, penH);
    ctx.strokeRect(TABLE.pitchLeft, TABLE.centerY - goalBoxH / 2, goalBoxW, goalBoxH);
    // Right
    ctx.strokeRect(TABLE.pitchRight - penW, TABLE.centerY - penH / 2, penW, penH);
    ctx.strokeRect(TABLE.pitchRight - goalBoxW, TABLE.centerY - goalBoxH / 2, goalBoxW, goalBoxH);

    // Penalty arcs
    ctx.beginPath();
    ctx.arc(TABLE.pitchLeft + penW - 22, TABLE.centerY, 64, -0.95, 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(TABLE.pitchRight - penW + 22, TABLE.centerY, 64, Math.PI - 0.95, Math.PI + 0.95);
    ctx.stroke();

    // Classic elevated corner bank slopes (authentic biliardino ramps!)
    const c = TABLE.cornerRamp;
    const cWall = TABLE.cornerRamp * 0.52;
    const drawCornerRamp = (ptsOuter, ptsBevel, gx1, gy1, gx2, gy2) => {
      // Wide sloped green ramp fading smoothly into the flat pitch felt
      const slopeGrad = ctx.createLinearGradient(gx1, gy1, gx2, gy2);
      slopeGrad.addColorStop(0, 'rgba(8, 52, 28, 0.72)');
      slopeGrad.addColorStop(0.42, 'rgba(42, 166, 98, 0.45)');
      slopeGrad.addColorStop(1, 'rgba(31, 134, 80, 0)');
      ctx.beginPath();
      ctx.moveTo(ptsOuter[0][0], ptsOuter[0][1]);
      ctx.lineTo(ptsOuter[1][0], ptsOuter[1][1]);
      ctx.lineTo(ptsOuter[2][0], ptsOuter[2][1]);
      ctx.closePath();
      ctx.fillStyle = slopeGrad;
      ctx.fill();

      // Subtle slope ridge line showing where the ramp meets the flat field
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.setLineDash([7, 6]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ptsOuter[1][0], ptsOuter[1][1]);
      ctx.lineTo(ptsOuter[2][0], ptsOuter[2][1]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Solid raised corner bevel cap against the wood cabinet walls
      const capGrad = ctx.createLinearGradient(gx1, gy1, gx2 * 0.5 + gx1 * 0.5, gy2 * 0.5 + gy1 * 0.5);
      capGrad.addColorStop(0, '#0b3a21');
      capGrad.addColorStop(1, '#2ca864');
      ctx.beginPath();
      ctx.moveTo(ptsBevel[0][0], ptsBevel[0][1]);
      ctx.lineTo(ptsBevel[1][0], ptsBevel[1][1]);
      ctx.lineTo(ptsBevel[2][0], ptsBevel[2][1]);
      ctx.closePath();
      ctx.fillStyle = capGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(ptsBevel[1][0], ptsBevel[1][1]);
      ctx.lineTo(ptsBevel[2][0], ptsBevel[2][1]);
      ctx.stroke();
    };
    drawCornerRamp(
      [[TABLE.pitchLeft, TABLE.pitchTop], [TABLE.pitchLeft + c + 30, TABLE.pitchTop], [TABLE.pitchLeft, TABLE.pitchTop + c + 30]],
      [[TABLE.pitchLeft, TABLE.pitchTop], [TABLE.pitchLeft + cWall, TABLE.pitchTop], [TABLE.pitchLeft, TABLE.pitchTop + cWall]],
      TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchLeft + c * 0.72, TABLE.pitchTop + c * 0.72
    );
    drawCornerRamp(
      [[TABLE.pitchRight, TABLE.pitchTop], [TABLE.pitchRight - c - 30, TABLE.pitchTop], [TABLE.pitchRight, TABLE.pitchTop + c + 30]],
      [[TABLE.pitchRight, TABLE.pitchTop], [TABLE.pitchRight - cWall, TABLE.pitchTop], [TABLE.pitchRight, TABLE.pitchTop + cWall]],
      TABLE.pitchRight, TABLE.pitchTop, TABLE.pitchRight - c * 0.72, TABLE.pitchTop + c * 0.72
    );
    drawCornerRamp(
      [[TABLE.pitchLeft, TABLE.pitchBottom], [TABLE.pitchLeft + c + 30, TABLE.pitchBottom], [TABLE.pitchLeft, TABLE.pitchBottom - c - 30]],
      [[TABLE.pitchLeft, TABLE.pitchBottom], [TABLE.pitchLeft + cWall, TABLE.pitchBottom], [TABLE.pitchLeft, TABLE.pitchBottom - cWall]],
      TABLE.pitchLeft, TABLE.pitchBottom, TABLE.pitchLeft + c * 0.72, TABLE.pitchBottom - c * 0.72
    );
    drawCornerRamp(
      [[TABLE.pitchRight, TABLE.pitchBottom], [TABLE.pitchRight - c - 30, TABLE.pitchBottom], [TABLE.pitchRight, TABLE.pitchBottom - c - 30]],
      [[TABLE.pitchRight, TABLE.pitchBottom], [TABLE.pitchRight - cWall, TABLE.pitchBottom], [TABLE.pitchRight, TABLE.pitchBottom - cWall]],
      TABLE.pitchRight, TABLE.pitchBottom, TABLE.pitchRight - c * 0.72, TABLE.pitchBottom - c * 0.72
    );

    // Subtle inset wall shadow around pitch perimeter
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.lineWidth = 10;
    ctx.strokeRect(TABLE.pitchLeft, TABLE.pitchTop, TABLE.pitchWidth, TABLE.pitchHeight);
    ctx.restore();

    // 3. Recessed Goal Pockets with Netting
    this._drawGoalPocket(ctx, 'left');
    this._drawGoalPocket(ctx, 'right');

    // Goal post chrome pins
    const posts = [
      [TABLE.pitchLeft, TABLE.goalTop],
      [TABLE.pitchLeft, TABLE.goalBottom],
      [TABLE.pitchRight, TABLE.goalTop],
      [TABLE.pitchRight, TABLE.goalBottom],
    ];
    for (const [px, py] of posts) {
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      const pg = ctx.createRadialGradient(px - 2, py - 2, 1, px, py, 6.5);
      pg.addColorStop(0, '#fff');
      pg.addColorStop(0.55, '#c4cbd0');
      pg.addColorStop(1, '#4a5258');
      ctx.fillStyle = pg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Team side badge stripes on wooden end frames
    ctx.fillStyle = 'rgba(47, 128, 255, 0.72)';
    this._roundRect(ctx, 12, TABLE.goalTop - 36, 10, 28, 3);
    ctx.fill();
    this._roundRect(ctx, 12, TABLE.goalBottom + 8, 10, 28, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(232, 72, 72, 0.72)';
    this._roundRect(ctx, W - 22, TABLE.goalTop - 36, 10, 28, 3);
    ctx.fill();
    this._roundRect(ctx, W - 22, TABLE.goalBottom + 8, 10, 28, 3);
    ctx.fill();
  }

  _drawGoalPocket(ctx, side) {
    const isLeft = side === 'left';
    const x = isLeft ? TABLE.pitchLeft - TABLE.goalDepth : TABLE.pitchRight;
    const y = TABLE.goalTop;
    const w = TABLE.goalDepth;
    const h = TABLE.goalHeight;

    ctx.save();
    ctx.fillStyle = '#0e1712';
    ctx.fillRect(x, y, w, h);

    // Subtle colored tint inside goal
    const gGrad = ctx.createLinearGradient(
      isLeft ? x : x + w, 0,
      isLeft ? x + w : x, 0
    );
    gGrad.addColorStop(0, isLeft ? 'rgba(47, 128, 255, 0.25)' : 'rgba(232, 72, 72, 0.25)');
    gGrad.addColorStop(1, 'rgba(0, 0, 0, 0.05)');
    ctx.fillStyle = gGrad;
    ctx.fillRect(x, y, w, h);

    // Diamond mesh netting
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(235, 240, 242, 0.22)';
    ctx.lineWidth = 1.2;
    const step = 12;
    for (let dy = -w; dy < h + w; dy += step) {
      ctx.beginPath();
      ctx.moveTo(x, y + dy);
      ctx.lineTo(x + w, y + dy + w);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x + w, y + dy);
      ctx.lineTo(x, y + dy + w);
      ctx.stroke();
    }
    ctx.restore();

    // Inner pocket frame border
    ctx.strokeStyle = isLeft ? '#3e7de6' : '#d64545';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (isLeft) {
      ctx.moveTo(TABLE.pitchLeft, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + h);
      ctx.lineTo(TABLE.pitchLeft, y + h);
    } else {
      ctx.moveTo(TABLE.pitchRight, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(TABLE.pitchRight, y + h);
    }
    ctx.stroke();

    // Goal line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    const glx = isLeft ? TABLE.pitchLeft : TABLE.pitchRight;
    ctx.moveTo(glx, y + 2);
    ctx.lineTo(glx, y + h - 2);
    ctx.stroke();
  }

  render({
    rods,
    ball,
    activePlayerRodId,
    secondPlayerRodId = -1,
    activeAiRodId,
    particles,
    callouts,
    shakeX,
    shakeY,
    time,
    state,
    mirrorView = false,
  }) {
    const ctx = this.ctx;
    this.mirrorView = !!mirrorView;
    ctx.save();
    ctx.clearRect(0, 0, TABLE.width, TABLE.height);
    ctx.translate(shakeX, shakeY);
    if (this.mirrorView) {
      ctx.translate(TABLE.width, 0);
      ctx.scale(-1, 1);
    }

    // 1. Static cached wood / matte pitch layer
    ctx.drawImage(this.bgCanvas, 0, 0);

    if (this.tableView === 'opaco3d') {
      this._renderOpaco3D(ctx, {
        rods,
        ball,
        activePlayerRodId,
        secondPlayerRodId,
        activeAiRodId,
        particles,
        callouts,
        time,
        state,
      });
      ctx.restore();
      return;
    }

    // 2. Active rod lane highlight on felt (high-contrast warm gold so it pops instantly!)
    const activeRod = rods[activePlayerRodId];
    if (activeRod) {
      const isChargingFwd = activeRod.state === 'charging';
      const isChargingBack = activeRod.state === 'backCharging';
      const isDampening = !!activeRod.dampening && !isChargingFwd && !isChargingBack;
      const pulse = 0.16 + 0.05 * Math.sin(time * 5.2);
      const laneRgb = isChargingBack
        ? '72, 219, 251'
        : isChargingFwd
          ? '255, 165, 48'
          : isDampening
            ? '74, 222, 128'
            : '255, 216, 72';
      const laneAlpha = (isChargingFwd || isChargingBack || isDampening) ? 0.26 : pulse;
      const laneGrad = isChargingBack
        ? this._laneGrads.cyanBase
        : isChargingFwd
          ? this._laneGrads.orangeBase
          : isDampening
            ? this._laneGrads.mintBase
            : this._laneGrads.goldBase;

      ctx.save();
      ctx.translate(activeRod.x, 0);
      ctx.globalAlpha = laneAlpha;
      ctx.fillStyle = laneGrad;
      ctx.fillRect(-46, TABLE.pitchTop + 2, 92, TABLE.pitchHeight - 4);
      ctx.restore();

      // Subtle crisp vertical lane guide borders
      ctx.strokeStyle = `rgba(${laneRgb}, ${isChargingFwd || isChargingBack || isDampening ? 0.55 : 0.34})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(activeRod.x - 24, TABLE.pitchTop + 3);
      ctx.lineTo(activeRod.x - 24, TABLE.pitchBottom - 3);
      ctx.moveTo(activeRod.x + 24, TABLE.pitchTop + 3);
      ctx.lineTo(activeRod.x + 24, TABLE.pitchBottom - 3);
      ctx.stroke();

      // Top & bottom rail pointer triangles pointing right at the active rod
      ctx.fillStyle = `rgb(${laneRgb})`;
      ctx.beginPath();
      ctx.moveTo(activeRod.x - 9, TABLE.pitchTop - 13);
      ctx.lineTo(activeRod.x + 9, TABLE.pitchTop - 13);
      ctx.lineTo(activeRod.x, TABLE.pitchTop - 1);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(activeRod.x - 9, TABLE.pitchBottom + 13);
      ctx.lineTo(activeRod.x + 9, TABLE.pitchBottom + 13);
      ctx.lineTo(activeRod.x, TABLE.pitchBottom + 1);
      ctx.closePath();
      ctx.fill();
    }

    // 2b. Second-hand rod lane highlight (teal/mint W/S control, distinct from gold mouse rod!)
    const secondRod = secondPlayerRodId >= 0 && secondPlayerRodId !== activePlayerRodId
      ? rods[secondPlayerRodId]
      : null;
    if (secondRod) {
      ctx.save();
      ctx.translate(secondRod.x, 0);
      ctx.fillStyle = this._laneGrads.secondHand;
      ctx.fillRect(-32, TABLE.pitchTop + 2, 64, TABLE.pitchHeight - 4);
      ctx.restore();

      ctx.strokeStyle = 'rgba(45, 212, 191, 0.42)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(secondRod.x - 20, TABLE.pitchTop + 3);
      ctx.lineTo(secondRod.x - 20, TABLE.pitchBottom - 3);
      ctx.moveTo(secondRod.x + 20, TABLE.pitchTop + 3);
      ctx.lineTo(secondRod.x + 20, TABLE.pitchBottom - 3);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Subtle AI active rod highlight
    const aiRod = rods[activeAiRodId];
    if (aiRod && state === 'playing') {
      ctx.save();
      ctx.translate(aiRod.x, 0);
      ctx.globalAlpha = aiRod.state === 'charging' ? 0.16 : 0.06;
      ctx.fillStyle = this._laneGrads.aiBase;
      ctx.fillRect(-28, TABLE.pitchTop + 2, 56, TABLE.pitchHeight - 4);
      ctx.restore();
    }

    // 3. Ball trail + ball (+ gentle pulsing ring while waiting for kickoff throw)
    if (state === 'kickoff') {
      const kPulse = 0.5 + 0.5 * Math.sin(time * 6.5);
      ctx.save();
      ctx.strokeStyle = `rgba(255, 224, 102, ${0.42 + 0.45 * kPulse})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.r + 7 + kPulse * 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    this._drawBallTrail(ctx, ball);
    this._drawBall(ctx, ball);

    // 4. Rods (steel shafts, bumpers, handles)
    for (const rod of rods) {
      const isPlayerActive = rod.id === activePlayerRodId;
      const isSecondHand = rod.id === secondPlayerRodId && !isPlayerActive;
      this._drawRodShaftAndBumpers(ctx, rod, isPlayerActive, isSecondHand, time);
    }

    // 5. Foosball figures (drawn above ball so lifted wind-up shows cleanly!)
    for (const rod of rods) {
      const isPlayerActive = rod.id === activePlayerRodId;
      const isSecondHand = rod.id === secondPlayerRodId && !isPlayerActive;
      this._drawRodFigures(ctx, rod, isPlayerActive, isSecondHand, time);
    }

    // 6. Diegetic charge bar & aim indicator near active player rod
    if (
      activeRod &&
      (activeRod.state === 'charging' || activeRod.state === 'backCharging') &&
      activeRod.charge > 0.04
    ) {
      this._drawChargeIndicator(ctx, activeRod, time);
    } else if (activeRod && activeRod.dampening) {
      this._drawStopBadge(ctx, activeRod);
    }

    // 7. Particles (sparks, dust puffs, confetti)
    this._drawParticles(ctx, particles);

    // 8. Floating micro callouts
    this._drawCallouts(ctx, callouts);

    ctx.restore();
  }

  _drawBallTrail(ctx, ball) {
    for (let i = 0; i < ball.trail.length; i++) {
      const pt = ball.trail[i];
      if (pt.alpha <= 0.02) continue;
      const frac = (i + 1) / ball.trail.length;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, ball.r * (0.45 + 0.45 * frac), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 252, 232, ${pt.alpha * 0.28 * frac})`;
      ctx.fill();
    }
  }

  _drawBall(ctx, ball) {
    // Contact shadow
    ctx.beginPath();
    ctx.ellipse(ball.x + 3.5, ball.y + 5.5, ball.r * 1.02, ball.r * 0.9, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.fill();

    const sprite = this.tableView === 'opaco2d' ? this._ballMatteSprite : this._ballClassicSprite;
    const size = this._ballLogicalSize;
    ctx.drawImage(sprite, ball.x - size * 0.5, ball.y - size * 0.5, size, size);
  }

  _drawRodShaftAndBumpers(ctx, rod, isPlayerActive, isSecondHand, time) {
    const isBlue = rod.team === 'blue';
    const x = rod.x;

    // Rod shadow cast onto pitch
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillRect(x + 2, TABLE.pitchTop, 7, TABLE.pitchHeight);

    // Chrome steel rod shaft spanning inside pitch + protruding to handle side
    const topY = isBlue ? TABLE.pitchTop - 16 : 12;
    const botY = isBlue ? TABLE.height - 12 : TABLE.pitchBottom + 16;

    const useGlow = this.quality !== 'performance';
    ctx.save();
    ctx.translate(x, 0);
    if (isPlayerActive) {
      const isBack = rod.state === 'backCharging';
      const isFwd = rod.state === 'charging';
      const isStop = !!rod.dampening && !isBack && !isFwd;
      if (useGlow) {
        // Zero-blur layered soft halo matching active glow color
        const haloRgb = isBack ? '56, 232, 255' : isFwd ? '255, 157, 46' : isStop ? '74, 222, 128' : '255, 212, 59';
        ctx.fillStyle = `rgba(${haloRgb}, 0.14)`;
        ctx.fillRect(-13, topY, 26, botY - topY);
        ctx.fillStyle = `rgba(${haloRgb}, 0.28)`;
        ctx.fillRect(-8.5, topY, 17, botY - topY);
      }
      ctx.fillStyle = isBack
        ? this._shaftGrads.cyan
        : isFwd
          ? this._shaftGrads.orange
          : isStop
            ? this._shaftGrads.mint
            : this._shaftGrads.gold;
      ctx.fillRect(-5.5, topY, 11, botY - topY);
    } else if (isSecondHand) {
      if (useGlow) {
        ctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
        ctx.fillRect(-11, topY, 22, botY - topY);
        ctx.fillStyle = 'rgba(45, 212, 191, 0.26)';
        ctx.fillRect(-7.5, topY, 15, botY - topY);
      }
      ctx.fillStyle = this._shaftGrads.teal;
      ctx.fillRect(-5, topY, 10, botY - topY);
    } else {
      ctx.fillStyle = this._shaftGrads.neutral;
      ctx.fillRect(-4.5, topY, 9, botY - topY);
    }
    ctx.restore();

    // Rubber spring bumpers near top and bottom pitch walls
    if (this.tableView === 'opaco2d') {
      // Matte steel coiled springs matching the Italian table style
      ctx.strokeStyle = (rod.bumperFlashTop > 0.1) ? '#f3b755' : '#64748b';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(x, TABLE.pitchTop + 4 + i * 3.8, 8.5, 2.2, 0.1, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = (rod.bumperFlashBot > 0.1) ? '#f3b755' : '#64748b';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(x, TABLE.pitchBottom - 4 - i * 3.8, 8.5, 2.2, -0.1, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      const drawBumper = (by, flash) => {
        ctx.fillStyle = flash > 0.1 ? '#f3b755' : '#1b1d1f';
        this._roundRect(ctx, x - 9, by, 18, Math.max(8, TABLE.wallBumperPad - 2), 4);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      drawBumper(TABLE.pitchTop + 1, rod.bumperFlashTop);
      drawBumper(TABLE.pitchBottom - TABLE.wallBumperPad + 1, rod.bumperFlashBot);
    }

    // Authentic rubber stop blocks on goalkeeper rods showing goal-line travel limit
    if (rod.role === 'Portiere') {
      const stopTopY = rod.minY - TABLE.figureHalfH - 12;
      const stopBotY = rod.maxY + TABLE.figureHalfH + 2;
      const drawGkStop = (sy, flash) => {
        ctx.fillStyle = flash > 0.1 ? '#f3b755' : '#262a2e';
        this._roundRect(ctx, x - 8.5, sy, 17, 10, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      drawGkStop(stopTopY, rod.bumperFlashTop);
      drawGkStop(stopBotY, rod.bumperFlashBot);
    }

    // External rubber grip handle (Blue on bottom, Red on top!)
    const handleY = isBlue ? TABLE.pitchBottom + 16 : 10;
    const handleH = 48;
    const handleW = isPlayerActive ? 24 : 20;

    // Active glow halo behind handle (zero-blur concentric halos!)
    if (isPlayerActive) {
      const gPulse = 0.72 + 0.24 * Math.sin(time * 6.5);
      const isBack = rod.state === 'backCharging';
      const isFwd = rod.state === 'charging';
      const isStop = !!rod.dampening && !isBack && !isFwd;
      const glowRgb = isBack
        ? '56, 232, 255'
        : isFwd
          ? '255, 148, 41'
          : isStop
            ? '74, 222, 128'
            : '255, 212, 59';
      if (useGlow) {
        const extra = 4 + rod.handlePulse * 6;
        ctx.fillStyle = `rgba(${glowRgb}, ${0.14 * gPulse})`;
        this._roundRect(ctx, x - handleW / 2 - (8 + extra), handleY - (8 + extra), handleW + (16 + extra * 2), handleH + (16 + extra * 2), 14);
        ctx.fill();
        ctx.fillStyle = `rgba(${glowRgb}, ${0.30 * gPulse})`;
        this._roundRect(ctx, x - handleW / 2 - 7, handleY - 7, handleW + 14, handleH + 14, 11);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(${glowRgb}, ${gPulse})`;
      this._roundRect(ctx, x - handleW / 2 - 4, handleY - 4, handleW + 8, handleH + 8, 9);
      ctx.fill();
    } else if (isSecondHand) {
      if (useGlow) {
        ctx.fillStyle = 'rgba(45, 212, 191, 0.22)';
        this._roundRect(ctx, x - handleW / 2 - 8, handleY - 8, handleW + 16, handleH + 16, 12);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(45, 212, 191, 0.58)';
      this._roundRect(ctx, x - handleW / 2 - 3, handleY - 3, handleW + 6, handleH + 6, 8);
      ctx.fill();
    }

    const hHalfW = handleW * 0.5;
    const hSet = this._handleGrads[hHalfW] || this._handleGrads[10];
    const hGrad = this.tableView === 'opaco2d'
      ? (isPlayerActive ? hSet.matteActive : hSet.matte)
      : isBlue
        ? (rod.raiseBlend > 0.4
          ? (isPlayerActive ? hSet.blueRaisedActive : hSet.blueRaised)
          : (isPlayerActive ? hSet.blueActive : hSet.blue))
        : hSet.red;
    ctx.save();
    ctx.translate(x, handleY);
    ctx.fillStyle = hGrad;
    this._roundRect(ctx, -hHalfW, 0, handleW, handleH, 6);
    ctx.fill();
    ctx.restore();

    // Grip grooves on handle
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1.6;
    for (let gy = handleY + 9; gy < handleY + handleH - 6; gy += 8) {
      ctx.beginPath();
      ctx.moveTo(x - handleW / 2 + 2, gy);
      ctx.lineTo(x + handleW / 2 - 2, gy);
      ctx.stroke();
    }

    // Raised indicator chevron on handles of lifted rods
    if (!isPlayerActive && rod.raiseBlend > 0.4) {
      ctx.strokeStyle = 'rgba(200, 228, 255, 0.72)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 5, handleY + 26);
      ctx.lineTo(x, handleY + 19);
      ctx.lineTo(x + 5, handleY + 26);
      ctx.stroke();
    }

    // Small letter badge on active handle (or teal second-hand handle)
    if (isPlayerActive || isSecondHand) {
      this._drawUprightText(
        ctx,
        rod.short,
        x,
        handleY + handleH / 2 + 1,
        isPlayerActive ? '800 11px Outfit, sans-serif' : '800 10px Outfit, sans-serif',
        isPlayerActive ? '#fff' : '#e6fffb'
      );
    }

    // Subtle steel end cap on opposite rail
    const capY = isBlue ? TABLE.pitchTop - 16 : TABLE.pitchBottom + 10;
    ctx.fillStyle = '#8b949c';
    ctx.beginPath();
    ctx.arc(x, capY + 3, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawRodFigures(ctx, rod, isPlayerActive, isSecondHand, time) {
    const isBlue = rod.team === 'blue';
    const dir = rod.dir; // +1 Blue (faces right), -1 Red (faces left)
    const angle = rod.angle; // negative = back wind-up, positive = forward kick

    const footOffset = Math.sin(angle) * 48 * dir;
    const bodyShift = Math.sin(angle) * 8 * dir;
    const liftHeight = Math.max(0, 1 - Math.cos(angle)) * 10;

    const shortsColor = isBlue ? '#16253b' : '#f2efe9';

    const hw = TABLE.figureHalfW;
    const hh = TABLE.figureHalfH;
    const raiseAlpha = 1 - 0.56 * (rod.raiseBlend || 0);

    ctx.save();
    ctx.globalAlpha = raiseAlpha;

    for (const off of rod.offsets) {
      const fy = rod.y + off;
      const fx = rod.x;

      // Forward swing motion blur arc
      if (rod.state === 'swing' && angle > -0.45 && angle < 0.96) {
        ctx.save();
        ctx.translate(fx, fy);
        if (dir < 0) ctx.scale(-1, 1);
        ctx.fillStyle = rod.swingPeakPower >= 0.76 ? this._swingGrads.fwdSuper : this._swingGrads.fwdNormal;
        this._roundRect(ctx, -6, -hh + 1, TABLE.figureReach + 10, hh * 2 - 2, 8);
        ctx.fill();
        ctx.restore();
      }

      // Backward kick swing trail (right-click release!)
      if (rod.state === 'backSwing' && angle < 0.45 && angle > -1.06) {
        ctx.save();
        ctx.translate(fx, fy);
        if (dir < 0) ctx.scale(-1, 1);
        ctx.fillStyle = rod.swingPeakPower >= 0.76 ? this._swingGrads.backSuper : this._swingGrads.backNormal;
        this._roundRect(ctx, -(TABLE.figureReach + 4), -hh + 1, TABLE.figureReach + 10, hh * 2 - 2, 8);
        ctx.fill();
        ctx.restore();
      }

      // Dynamic figure drop shadow (stretches when winding back/forward)
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0.18, 0.34 - liftHeight * 0.008)})`;
      ctx.beginPath();
      ctx.ellipse(
        fx + footOffset * 0.45 + 4 + liftHeight * 0.35,
        fy + 5 + liftHeight * 0.25,
        hw + 7 + Math.abs(Math.sin(angle)) * 10,
        hh * 0.96,
        0, 0, Math.PI * 2
      );
      ctx.fill();

      // High-contrast active selection ring underneath player figure (zero-blur layered glow!)
      const useRingGlow = this.quality !== 'performance';
      if (isPlayerActive) {
        const rPulse = 0.72 + 0.22 * Math.sin(time * 6.5);
        const isChargingFwd = rod.state === 'charging';
        const isChargingBack = rod.state === 'backCharging';
        const isStop = !!rod.dampening && !isChargingFwd && !isChargingBack;
        const glowRgb = isChargingBack
          ? '56, 232, 255'
          : isChargingFwd
            ? '255, 148, 41'
            : isStop
              ? '74, 222, 128'
              : '255, 212, 59';
        ctx.beginPath();
        ctx.ellipse(fx, fy, hw + 10, hh + 6.5, 0, 0, Math.PI * 2);
        if (useRingGlow) {
          ctx.strokeStyle = `rgba(${glowRgb}, 0.18)`;
          ctx.lineWidth = 10;
          ctx.stroke();
          ctx.strokeStyle = `rgba(${glowRgb}, 0.34)`;
          ctx.lineWidth = 6;
          ctx.stroke();
        }
        ctx.strokeStyle = isChargingFwd
          ? `rgba(255, 152, 48, ${0.75 + rod.charge * 0.25})`
          : isChargingBack
            ? `rgba(80, 232, 255, ${0.75 + rod.charge * 0.25})`
            : isStop
              ? 'rgba(74, 222, 128, 0.92)'
              : `rgba(255, 222, 82, ${rPulse})`;
        ctx.lineWidth = (isChargingFwd || isChargingBack || isStop) ? 3.2 : 2.8;
        ctx.stroke();
      } else if (isSecondHand) {
        ctx.beginPath();
        ctx.ellipse(fx, fy, hw + 8.5, hh + 5.5, 0, 0, Math.PI * 2);
        if (useRingGlow) {
          ctx.strokeStyle = 'rgba(45, 212, 191, 0.24)';
          ctx.lineWidth = 7;
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.78)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      if (this.tableView === 'opaco2d') {
        // Matte monochrome molded Italian figures (Cobalt Blue & Red-Orange, zero glare)
        const cDark = isBlue ? '#154296' : '#9c280d';

        // Matte rectangular foosball foot
        const footX = fx + footOffset;
        const footW = 24 + Math.abs(Math.sin(angle)) * 14;
        const footH = Math.round(hh * 1.12);
        ctx.fillStyle = cDark;
        this._roundRect(ctx, footX - footW / 2, fy - footH / 2, footW, footH, 5);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Matte molded torso (exact 2*hw x 2*hh proportions)
        const tx = fx + bodyShift;
        ctx.save();
        ctx.translate(tx, fy);
        ctx.fillStyle = isBlue ? this._torsoGrads.blueMatte : this._torsoGrads.redMatte;
        this._roundRect(ctx, -hw, -hh, hw * 2, hh * 2, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.30)';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.restore();

        // Matte monochrome head
        const hx = fx - footOffset * 0.36;
        const headR = 9.4;
        ctx.save();
        ctx.translate(hx, fy);
        ctx.beginPath();
        ctx.arc(0, 0, headR, 0, Math.PI * 2);
        ctx.fillStyle = isBlue ? this._headGrads.blueMatte : this._headGrads.redMatte;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.26)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
        continue;
      }

      // Feet / extended kick blade matching extended collision reach
      const footX = fx + footOffset;
      const footW = 24 + Math.abs(Math.sin(angle)) * 14;
      const footH = Math.round(hh * 1.18);
      ctx.fillStyle = '#1d1e20';
      this._roundRect(ctx, footX - footW / 2, fy - footH / 2, footW, footH, 5);
      ctx.fill();
      // White cleat stripe
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.fillRect(footX + dir * (footW * 0.24) - 1.5, fy - footH * 0.36, 3.5, footH * 0.72);

      // Shorts peeking behind feet
      ctx.fillStyle = shortsColor;
      this._roundRect(ctx, fx + bodyShift * 0.5 + footOffset * 0.32 - 10.5, fy - hh * 0.72, 21, hh * 1.44, 5);
      ctx.fill();

      // Torso / Broad sculpted foosball shoulders
      const tx = fx + bodyShift;
      ctx.save();
      ctx.translate(tx, fy);
      ctx.fillStyle = isBlue ? this._torsoGrads.blueClassic : this._torsoGrads.redClassic;
      this._roundRect(ctx, -hw, -hh, hw * 2, hh * 2, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Classic jersey shoulder stripe
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(-2.5, -hh + 2, 5, hh * 2 - 4);
      ctx.restore();

      // Player head (tilts opposite the feet when kicking back/forward!)
      const hx = fx - footOffset * 0.36;
      const headR = 9.4;
      ctx.save();
      ctx.translate(hx, fy);
      ctx.beginPath();
      ctx.arc(0, 0, headR, 0, Math.PI * 2);
      ctx.fillStyle = this._headGrads.skin;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Hair cap facing back of head
      ctx.beginPath();
      ctx.arc(
        -dir * 1.6,
        0,
        headR - 0.8,
        dir > 0 ? Math.PI * 0.52 : -Math.PI * 0.48,
        dir > 0 ? Math.PI * 1.48 : Math.PI * 0.48
      );
      ctx.fillStyle = isBlue ? '#2a1d14' : '#3a2214';
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  _drawUprightText(ctx, text, x, y, font, fillStyle, strokeStyle = null, lineWidth = 0) {
    ctx.save();
    ctx.translate(x, y);
    if (this.mirrorView) ctx.scale(-1, 1);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (strokeStyle && lineWidth > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.strokeText(text, 0, 0);
    }
    ctx.fillStyle = fillStyle;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  _drawStopBadge(ctx, rod) {
    const dir = rod.dir || 1;
    const isGk = rod.role === 'Portiere';
    const bx = isGk ? rod.x + dir * 58 : rod.x - dir * 50;
    const by = Math.max(TABLE.pitchTop + 26, Math.min(TABLE.pitchBottom - 26, rod.y));
    ctx.save();
    ctx.fillStyle = 'rgba(10, 26, 18, 0.88)';
    this._roundRect(ctx, bx - 36, by - 11, 72, 22, 7);
    ctx.fill();
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    this._drawUprightText(ctx, 'CONTROLLO', bx, by + 0.5, '800 9.5px Outfit, sans-serif', '#bbf7d0');
    ctx.restore();
  }

  _drawChargeIndicator(ctx, rod, time) {
    const p = rod.charge;
    const isMax = p >= 0.92;
    const isBack = rod.state === 'backCharging';
    const dir = rod.dir || 1;
    const barW = 8;
    const barH = 66;
    // Flip charge bar toward pitch center for goalkeepers so it never overlaps the goal line
    const isGk = rod.role === 'Portiere';
    const bx = (isGk ? rod.x + dir * 44 : rod.x - dir * 36) - barW / 2;
    const by = Math.max(TABLE.pitchTop + 14, Math.min(TABLE.pitchBottom - barH - 14, rod.y - barH / 2));

    // Background track
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 18, 0.78)';
    this._roundRect(ctx, bx - 2, by - 2, barW + 4, barH + 4, 6);
    ctx.fill();
    ctx.strokeStyle = isMax
      ? `rgba(${isBack ? '145, 232, 255' : '255, 224, 102'}, ${0.7 + 0.3 * Math.sin(time * 18)})`
      : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Fill from bottom up using cached vertical gradient
    const fillH = Math.max(4, barH * p);
    ctx.save();
    ctx.translate(bx, by);
    ctx.fillStyle = isBack ? this._chargeGrads.back : this._chargeGrads.fwd;
    this._roundRect(ctx, 0, barH - fillH, barW, fillH, 4);
    ctx.fill();
    ctx.restore();

    // Direction chevron hint relative to rod.dir (forward -> opponent goal, backward -> own goal)
    const arrowY = rod.y;
    const sign = isBack ? -dir : dir;
    ctx.strokeStyle = isBack
      ? (isMax ? '#a5f3fc' : `rgba(145, 225, 255, ${0.5 + p * 0.45})`)
      : (isMax ? '#ffe066' : `rgba(255, 230, 160, ${0.45 + p * 0.45})`);
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const arrowX = rod.x + sign * (28 + p * 10);
    ctx.moveTo(arrowX - sign * 6, arrowY - 8);
    ctx.lineTo(arrowX + sign * 3, arrowY);
    ctx.lineTo(arrowX - sign * 6, arrowY + 8);
    ctx.stroke();
    ctx.restore();
  }

  _drawParticles(ctx, particles) {
    for (const pt of particles) {
      if (pt.life <= 0) continue;
      const alpha = Math.min(1, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (pt.shape === 'rect') {
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot);
        ctx.fillStyle = pt.color;
        ctx.fillRect(-pt.size, -pt.size * 0.5, pt.size * 2, pt.size);
      } else if (pt.shape === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 2.5 * alpha;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1.8 - alpha * 0.8), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawCallouts(ctx, callouts) {
    for (const c of callouts) {
      const alpha = Math.min(1, (c.life / c.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      this._drawUprightText(
        ctx,
        c.text,
        c.x,
        c.y,
        '900 18px Outfit, sans-serif',
        c.color || '#ffe28a',
        'rgba(0, 0, 0, 0.72)',
        4
      );
      ctx.restore();
    }
  }

  _renderOpaco3D(ctx, {
    rods,
    ball,
    activePlayerRodId,
    secondPlayerRodId,
    activeAiRodId,
    particles,
    callouts,
    time,
    state,
  }) {
    const useGlow = this.quality !== 'performance';

    // 1. Active rod lane highlight projected on pitch (z = 0)
    const activeRod = rods[activePlayerRodId];
    if (activeRod) {
      const isChargingFwd = activeRod.state === 'charging';
      const isChargingBack = activeRod.state === 'backCharging';
      const isDampening = !!activeRod.dampening && !isChargingFwd && !isChargingBack;
      const pulse = 0.14 + 0.04 * Math.sin(time * 5.2);
      const laneRgb = isChargingBack
        ? '72, 219, 251'
        : isChargingFwd
          ? '255, 165, 48'
          : isDampening
            ? '74, 222, 128'
            : '255, 216, 72';
      const laneAlpha = (isChargingFwd || isChargingBack || isDampening) ? 0.22 : pulse;

      this._poly(
        ctx,
        [
          [activeRod.x - 28, TABLE.pitchTop + 2, 0],
          [activeRod.x + 28, TABLE.pitchTop + 2, 0],
          [activeRod.x + 28, TABLE.pitchBottom - 2, 0],
          [activeRod.x - 28, TABLE.pitchBottom - 2, 0],
        ],
        `rgba(${laneRgb}, ${laneAlpha})`,
        `rgba(${laneRgb}, ${isChargingFwd || isChargingBack || isDampening ? 0.52 : 0.36})`,
        1.5
      );

      // Top & bottom rail pointer triangles on top deck (z = 34)
      const ptTopL = this._proj(activeRod.x - 9, TABLE.pitchTop - 13, 34);
      const ptTopR = this._proj(activeRod.x + 9, TABLE.pitchTop - 13, 34);
      const ptTopC = this._proj(activeRod.x, TABLE.pitchTop - 1, 34);
      ctx.fillStyle = `rgb(${laneRgb})`;
      ctx.beginPath();
      ctx.moveTo(ptTopL.x, ptTopL.y);
      ctx.lineTo(ptTopR.x, ptTopR.y);
      ctx.lineTo(ptTopC.x, ptTopC.y);
      ctx.closePath();
      ctx.fill();

      const ptBotL = this._proj(activeRod.x - 9, TABLE.pitchBottom + 13, 34);
      const ptBotR = this._proj(activeRod.x + 9, TABLE.pitchBottom + 13, 34);
      const ptBotC = this._proj(activeRod.x, TABLE.pitchBottom + 1, 34);
      ctx.beginPath();
      ctx.moveTo(ptBotL.x, ptBotL.y);
      ctx.lineTo(ptBotR.x, ptBotR.y);
      ctx.lineTo(ptBotC.x, ptBotC.y);
      ctx.closePath();
      ctx.fill();
    }

    // 1b. Second-hand rod lane highlight (teal/mint)
    const secondRod = secondPlayerRodId >= 0 && secondPlayerRodId !== activePlayerRodId
      ? rods[secondPlayerRodId]
      : null;
    if (secondRod) {
      this._poly(
        ctx,
        [
          [secondRod.x - 22, TABLE.pitchTop + 2, 0],
          [secondRod.x + 22, TABLE.pitchTop + 2, 0],
          [secondRod.x + 22, TABLE.pitchBottom - 2, 0],
          [secondRod.x - 22, TABLE.pitchBottom - 2, 0],
        ],
        'rgba(45, 212, 191, 0.13)',
        'rgba(45, 212, 191, 0.42)',
        1.4
      );
    }

    // Subtle AI active rod highlight
    const aiRod = rods[activeAiRodId];
    if (aiRod && state === 'playing') {
      this._poly(
        ctx,
        [
          [aiRod.x - 24, TABLE.pitchTop + 2, 0],
          [aiRod.x + 24, TABLE.pitchTop + 2, 0],
          [aiRod.x + 24, TABLE.pitchBottom - 2, 0],
          [aiRod.x - 24, TABLE.pitchBottom - 2, 0],
        ],
        `rgba(255, 95, 95, ${aiRod.state === 'charging' ? 0.14 : 0.06})`
      );
    }

    // 2. Kickoff ring + ball trail + matte 3D ball
    if (state === 'kickoff') {
      const kPulse = 0.5 + 0.5 * Math.sin(time * 6.5);
      const kp = this._proj(ball.x, ball.y, 1);
      ctx.save();
      ctx.strokeStyle = `rgba(255, 224, 102, ${0.42 + 0.45 * kPulse})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(kp.x, kp.y, (ball.r + 7 + kPulse * 9) * kp.s, (ball.r + 6 + kPulse * 8) * kp.s, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = 0; i < ball.trail.length; i++) {
      const pt = ball.trail[i];
      if (pt.alpha <= 0.02) continue;
      const frac = (i + 1) / ball.trail.length;
      const tp = this._proj(pt.x, pt.y, 4);
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, ball.r * tp.s * (0.4 + 0.45 * frac), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(241, 245, 249, ${pt.alpha * 0.24 * frac})`;
      ctx.fill();
    }

    const bSh = this._proj(ball.x + 4, ball.y + 5, 0);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
    ctx.beginPath();
    ctx.ellipse(bSh.x, bSh.y, ball.r * bSh.s, ball.r * bSh.s * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();

    const bp = this._proj(ball.x, ball.y, 7);
    const drawSize = this._ballLogicalSize * bp.s;
    ctx.drawImage(this._ballMatteSprite, bp.x - drawSize * 0.5, bp.y - drawSize * 0.5, drawSize, drawSize);

    // 3. Elevated satin matte steel rods (z = 21) + springs + GK stops + matte black handles
    const rodZ = 21;
    for (const rod of rods) {
      const isPlayerActive = rod.id === activePlayerRodId;
      const isSecondHand = rod.id === secondPlayerRodId && !isPlayerActive;
      const isBlue = rod.team === 'blue';
      const isBack = rod.state === 'backCharging';
      const isFwd = rod.state === 'charging';
      const isStop = !!rod.dampening && !isBack && !isFwd;

      // Soft rod shadow on pitch (z = 0)
      const sh1 = this._proj(rod.x + 6, TABLE.pitchTop + 2, 0);
      const sh2 = this._proj(rod.x + 6, TABLE.pitchBottom - 2, 0);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.20)';
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(sh1.x, sh1.y);
      ctx.lineTo(sh2.x, sh2.y);
      ctx.stroke();

      // Satin matte steel shaft
      const topY = isBlue ? TABLE.pitchTop - 12 : 10;
      const botY = isBlue ? TABLE.height - 6 : TABLE.pitchBottom + 12;
      const p1 = this._proj(rod.x, topY, rodZ);
      const p2 = this._proj(rod.x, botY, rodZ);

      const activeCol = isBack ? '#38e8ff' : isFwd ? '#fb923c' : isStop ? '#4ade80' : '#eab308';
      const activeHi = isBack ? '#cffafe' : isFwd ? '#fed7aa' : isStop ? '#bbf7d0' : '#fef08a';

      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      if (useGlow && (isPlayerActive || isSecondHand)) {
        ctx.strokeStyle = isPlayerActive ? activeCol : '#2dd4bf';
        ctx.globalAlpha = 0.22;
        ctx.lineWidth = isPlayerActive ? 16 : 13;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = isPlayerActive ? activeCol : (isSecondHand ? '#2dd4bf' : '#94a3b8');
      ctx.lineWidth = isPlayerActive ? 8.5 : (isSecondHand ? 8 : 7.5);
      ctx.stroke();

      ctx.strokeStyle = isPlayerActive ? activeHi : (isSecondHand ? '#ccfbf1' : '#cbd5e1');
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(p1.x - 1, p1.y);
      ctx.lineTo(p2.x - 1, p2.y);
      ctx.stroke();

      // Matte coiled springs near top & bottom walls
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = rod.bumperFlashTop > 0.1 ? '#f3b755' : '#64748b';
      for (let i = 0; i < 3; i++) {
        const st = this._proj(rod.x, TABLE.pitchTop + 7 + i * 5.2, rodZ);
        ctx.beginPath();
        ctx.ellipse(st.x, st.y, 8.2 * st.s, 3 * st.s, 0.12, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = rod.bumperFlashBot > 0.1 ? '#f3b755' : '#64748b';
      for (let i = 0; i < 3; i++) {
        const sb = this._proj(rod.x, TABLE.pitchBottom - 7 - i * 5.2, rodZ);
        ctx.beginPath();
        ctx.ellipse(sb.x, sb.y, 8.2 * sb.s, 3 * sb.s, -0.12, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Authentic goalkeeper rubber stop blocks
      if (rod.role === 'Portiere') {
        const stopTop = this._proj(rod.x, rod.minY - TABLE.figureHalfH - 7, rodZ);
        const stopBot = this._proj(rod.x, rod.maxY + TABLE.figureHalfH + 7, rodZ);
        for (const [sp, flash] of [[stopTop, rod.bumperFlashTop], [stopBot, rod.bumperFlashBot]]) {
          ctx.fillStyle = flash > 0.1 ? '#f3b755' : '#262a2e';
          this._roundRect(ctx, sp.x - 8 * sp.s, sp.y - 4.5 * sp.s, 16 * sp.s, 9 * sp.s, 3);
          ctx.fill();
        }
      }

      // Matte black ergonomic handles
      const hStart = isBlue ? TABLE.pitchBottom + 16 : 6;
      const hEnd = isBlue ? TABLE.height + 4 : TABLE.pitchTop - 16;
      const hp1 = this._proj(rod.x, hStart, rodZ);
      const hp2 = this._proj(rod.x, hEnd, rodZ);

      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hp1.x, hp1.y);
      ctx.lineTo(hp2.x, hp2.y);
      if (useGlow && (isPlayerActive || isSecondHand)) {
        ctx.strokeStyle = isPlayerActive ? activeCol : '#2dd4bf';
        ctx.globalAlpha = 0.22;
        ctx.lineWidth = isPlayerActive ? (30 + rod.handlePulse * 6) : 24;
        ctx.stroke();
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = isPlayerActive ? 26 : 21;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = '#181b20';
      ctx.lineWidth = isPlayerActive ? 22 : 17;
      ctx.stroke();

      if (isPlayerActive || isSecondHand) {
        ctx.strokeStyle = isPlayerActive ? activeCol : '#2dd4bf';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(hp1.x, hp1.y);
        ctx.lineTo(hp2.x, hp2.y);
        ctx.stroke();
      }

      if (isPlayerActive || isSecondHand) {
        const hMid = this._proj(rod.x, (hStart + hEnd) * 0.5, rodZ + 2);
        this._drawUprightText(
          ctx,
          rod.short,
          hMid.x,
          hMid.y,
          '800 10.5px Outfit, sans-serif',
          isPlayerActive ? '#ffffff' : '#ccfbf1'
        );
      }
    }

    // 4. Depth-sorted matte monochrome molded figures (reused array pool -> zero allocations)
    const figs = this._figs3d;
    let figCount = 0;
    for (const rod of rods) {
      const isPlayerActive = rod.id === activePlayerRodId;
      const isSecondHand = rod.id === secondPlayerRodId && !isPlayerActive;
      for (const off of rod.offsets) {
        let entry = figs[figCount];
        if (!entry) {
          entry = { rod: null, fy: 0, isPlayerActive: false, isSecondHand: false };
          figs[figCount] = entry;
        }
        entry.rod = rod;
        entry.fy = rod.y + off;
        entry.isPlayerActive = isPlayerActive;
        entry.isSecondHand = isSecondHand;
        figCount++;
      }
    }
    figs.length = figCount;
    figs.sort((a, b) => a.fy - b.fy);

    const hw = TABLE.figureHalfW;
    const hh = TABLE.figureHalfH;
    for (const item of figs) {
      const { rod, fy, isPlayerActive, isSecondHand } = item;
      const isBlue = rod.team === 'blue';
      const dir = rod.dir;
      const angle = rod.angle;
      const footOff = Math.sin(angle) * 44 * dir;
      const bodyShift = Math.sin(angle) * 6 * dir;
      const headOff = -Math.sin(angle) * 15 * dir;
      const raiseAlpha = 1 - 0.56 * (rod.raiseBlend || 0);

      ctx.save();
      ctx.globalAlpha = raiseAlpha;

      // Forward / backward swing motion trails projected on z = 6
      if (rod.state === 'swing' && angle > -0.45 && angle < 0.96) {
        const x1 = dir > 0 ? rod.x - 6 : rod.x - (TABLE.figureReach + 4);
        const x2 = x1 + TABLE.figureReach + 10;
        this._poly(
          ctx,
          [[x1, fy - hh + 2, 6], [x2, fy - hh + 2, 6], [x2, fy + hh - 2, 6], [x1, fy + hh - 2, 6]],
          rod.swingPeakPower >= 0.76 ? 'rgba(255, 210, 100, 0.36)' : 'rgba(255, 255, 255, 0.24)'
        );
      } else if (rod.state === 'backSwing' && angle < 0.45 && angle > -1.06) {
        const x1 = dir > 0 ? rod.x - (TABLE.figureReach + 4) : rod.x - 6;
        const x2 = x1 + TABLE.figureReach + 10;
        this._poly(
          ctx,
          [[x1, fy - hh + 2, 6], [x2, fy - hh + 2, 6], [x2, fy + hh - 2, 6], [x1, fy + hh - 2, 6]],
          rod.swingPeakPower >= 0.76 ? 'rgba(130, 225, 255, 0.38)' : 'rgba(160, 220, 255, 0.26)'
        );
      }

      const shadowP = this._proj(rod.x + footOff * 0.35 + 5, fy + 6, 0);
      const footP = this._proj(rod.x + footOff, fy, 4);
      const torsoP = this._proj(rod.x + bodyShift, fy, 20);
      const headP = this._proj(rod.x + headOff, fy, 31);

      // Soft matte drop shadow on pitch
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.beginPath();
      ctx.ellipse(shadowP.x, shadowP.y, (hw + 6) * shadowP.s, (hh * 0.92) * shadowP.s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Active / second-hand selection ring on pitch
      if (isPlayerActive) {
        const rg = this._proj(rod.x, fy, 1);
        const isChargingFwd = rod.state === 'charging';
        const isChargingBack = rod.state === 'backCharging';
        const isStop = !!rod.dampening && !isChargingFwd && !isChargingBack;
        const rPulse = 0.72 + 0.22 * Math.sin(time * 6.5);
        ctx.strokeStyle = isChargingFwd
          ? `rgba(255, 152, 48, ${0.75 + rod.charge * 0.25})`
          : isChargingBack
            ? `rgba(80, 232, 255, ${0.75 + rod.charge * 0.25})`
            : isStop
              ? 'rgba(74, 222, 128, 0.92)'
              : `rgba(255, 222, 82, ${rPulse})`;
        ctx.lineWidth = (isChargingFwd || isChargingBack || isStop) ? 3 : 2.6;
        ctx.beginPath();
        ctx.ellipse(rg.x, rg.y, (hw + 10) * rg.s, (hh + 5) * rg.s, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isSecondHand) {
        const rg = this._proj(rod.x, fy, 1);
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.78)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(rg.x, rg.y, (hw + 8.5) * rg.s, (hh + 4.5) * rg.s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      const cDark = isBlue ? '#154296' : '#9c280d';

      // Matte rectangular foosball foot
      const fw = (22 + Math.abs(Math.sin(angle)) * 12) * footP.s;
      const fh = (hh * 1.05) * footP.s;
      ctx.fillStyle = cDark;
      this._roundRect(ctx, footP.x - fw / 2, footP.y - fh / 2, fw, fh, 4.5 * footP.s);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Matte molded torso (cached gradient scaled by perspective!)
      ctx.save();
      ctx.translate(torsoP.x, torsoP.y);
      ctx.scale(torsoP.s, torsoP.s);
      ctx.fillStyle = isBlue ? this._torsoGrads.blueMatte : this._torsoGrads.redMatte;
      this._roundRect(ctx, -hw, -hh, hw * 2, hh * 2, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.30)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();

      // Matte monochrome head (cached radial gradient scaled by perspective!)
      ctx.save();
      ctx.translate(headP.x, headP.y);
      ctx.scale(headP.s, headP.s);
      ctx.fillStyle = isBlue ? this._headGrads.blueMatte : this._headGrads.redMatte;
      ctx.beginPath();
      ctx.arc(0, 0, 9.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.26)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    // 5. Charge indicator & Stop badge at projected rod coordinates
    if (
      activeRod &&
      (activeRod.state === 'charging' || activeRod.state === 'backCharging') &&
      activeRod.charge > 0.04
    ) {
      const rp = this._proj(activeRod.x, activeRod.y, 18);
      this._drawChargeIndicator(ctx, { ...activeRod, x: rp.x, y: rp.y }, time);
    } else if (activeRod && activeRod.dampening) {
      const rp = this._proj(activeRod.x, activeRod.y, 18);
      this._drawStopBadge(ctx, { ...activeRod, x: rp.x, y: rp.y });
    }

    // 6. Projected particles
    for (const pt of particles) {
      if (pt.life <= 0) continue;
      const alpha = Math.min(1, pt.life / pt.maxLife);
      const p = this._proj(pt.x, pt.y, 10);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (pt.shape === 'rect') {
        ctx.translate(p.x, p.y);
        ctx.rotate(pt.rot);
        ctx.fillStyle = pt.color;
        ctx.fillRect(-pt.size * p.s, -pt.size * 0.5 * p.s, pt.size * 2 * p.s, pt.size * p.s);
      } else if (pt.shape === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 2.4 * alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, pt.size * p.s * (1.8 - alpha * 0.8), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, pt.size * p.s * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 7. Projected callouts
    for (const c of callouts) {
      const alpha = Math.min(1, (c.life / c.maxLife) * 1.4);
      const p = this._proj(c.x, c.y, 24);
      ctx.save();
      ctx.globalAlpha = alpha;
      this._drawUprightText(
        ctx,
        c.text,
        p.x,
        p.y,
        '900 18px Outfit, sans-serif',
        c.color || '#ffe28a',
        'rgba(0, 0, 0, 0.72)',
        4
      );
      ctx.restore();
    }
  }
}
