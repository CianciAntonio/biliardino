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
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d');
    this.quality = 'high'; // 'high' | 'performance'
    this.bgCanvas = document.createElement('canvas');
    this.bgCanvas.width = TABLE.width;
    this.bgCanvas.height = TABLE.height;
    this._prerenderTable();
  }

  setQuality(mode) {
    this.quality = mode === 'performance' ? 'performance' : 'high';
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

    // 1. Static cached wood & pitch layer
    ctx.drawImage(this.bgCanvas, 0, 0);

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

      const laneGrad = ctx.createLinearGradient(activeRod.x - 46, 0, activeRod.x + 46, 0);
      laneGrad.addColorStop(0, `rgba(${laneRgb}, 0)`);
      laneGrad.addColorStop(0.5, `rgba(${laneRgb}, ${laneAlpha})`);
      laneGrad.addColorStop(1, `rgba(${laneRgb}, 0)`);
      ctx.fillStyle = laneGrad;
      ctx.fillRect(activeRod.x - 46, TABLE.pitchTop + 2, 92, TABLE.pitchHeight - 4);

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
      const sGrad = ctx.createLinearGradient(secondRod.x - 32, 0, secondRod.x + 32, 0);
      sGrad.addColorStop(0, 'rgba(45, 212, 191, 0)');
      sGrad.addColorStop(0.5, 'rgba(45, 212, 191, 0.14)');
      sGrad.addColorStop(1, 'rgba(45, 212, 191, 0)');
      ctx.fillStyle = sGrad;
      ctx.fillRect(secondRod.x - 32, TABLE.pitchTop + 2, 64, TABLE.pitchHeight - 4);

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
      const aiGrad = ctx.createLinearGradient(aiRod.x - 28, 0, aiRod.x + 28, 0);
      aiGrad.addColorStop(0, 'rgba(232, 72, 72, 0)');
      aiGrad.addColorStop(0.5, `rgba(255, 95, 95, ${aiRod.state === 'charging' ? 0.16 : 0.06})`);
      aiGrad.addColorStop(1, 'rgba(232, 72, 72, 0)');
      ctx.fillStyle = aiGrad;
      ctx.fillRect(aiRod.x - 28, TABLE.pitchTop + 2, 56, TABLE.pitchHeight - 4);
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
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.fill();

    // Classic glossy white/ivory cork ball
    const grad = ctx.createRadialGradient(
      ball.x - ball.r * 0.34,
      ball.y - ball.r * 0.34,
      ball.r * 0.12,
      ball.x,
      ball.y,
      ball.r
    );
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.58, '#f0ece1');
    grad.addColorStop(0.88, '#cfc7b4');
    grad.addColorStop(1, '#9e9583');

    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(60, 50, 35, 0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle specular gleam
    ctx.beginPath();
    ctx.ellipse(ball.x - 4.2, ball.y - 4.8, 3.6, 2.2, -0.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fill();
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

    const steelGrad = ctx.createLinearGradient(x - 4.5, 0, x + 4.5, 0);
    const useGlow = this.quality !== 'performance';
    if (isPlayerActive) {
      const isBack = rod.state === 'backCharging';
      const isFwd = rod.state === 'charging';
      const isStop = !!rod.dampening && !isBack && !isFwd;
      ctx.save();
      if (useGlow) {
        ctx.shadowColor = isBack ? '#38e8ff' : isFwd ? '#ff9d2e' : isStop ? '#4ade80' : '#ffd43b';
        ctx.shadowBlur = 16;
      }
      steelGrad.addColorStop(0, isBack ? '#0e7490' : isStop ? '#166534' : '#9c6e0c');
      steelGrad.addColorStop(0.35, '#fffdf2');
      steelGrad.addColorStop(0.65, isBack ? '#67e8f9' : isFwd ? '#ffb454' : isStop ? '#86efac' : '#ffe066');
      steelGrad.addColorStop(1, isBack ? '#155e75' : isStop ? '#14532d' : '#855808');
      ctx.fillStyle = steelGrad;
      ctx.fillRect(x - 5.5, topY, 11, botY - topY);
      ctx.restore();
    } else if (isSecondHand) {
      ctx.save();
      if (useGlow) {
        ctx.shadowColor = '#2dd4bf';
        ctx.shadowBlur = 12;
      }
      steelGrad.addColorStop(0, '#115e59');
      steelGrad.addColorStop(0.38, '#f0fdfa');
      steelGrad.addColorStop(0.68, '#5eead4');
      steelGrad.addColorStop(1, '#134e4a');
      ctx.fillStyle = steelGrad;
      ctx.fillRect(x - 5, topY, 10, botY - topY);
      ctx.restore();
    } else {
      steelGrad.addColorStop(0, '#5d6368');
      steelGrad.addColorStop(0.35, '#f2f5f7');
      steelGrad.addColorStop(0.68, '#b5bcc2');
      steelGrad.addColorStop(1, '#4c5257');
      ctx.fillStyle = steelGrad;
      ctx.fillRect(x - 4.5, topY, 9, botY - topY);
    }

    // Rubber spring bumpers near top and bottom pitch walls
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

    // Active glow halo behind handle (distinct high-contrast gold / cyan / orange / mint!)
    if (isPlayerActive) {
      const gPulse = 0.72 + 0.24 * Math.sin(time * 6.5);
      const isBack = rod.state === 'backCharging';
      const isFwd = rod.state === 'charging';
      const isStop = !!rod.dampening && !isBack && !isFwd;
      const glowHex = isBack ? '#38e8ff' : isFwd ? '#ff9429' : isStop ? '#4ade80' : '#ffd43b';
      const glowRgba = isBack
        ? `rgba(56, 232, 255, ${gPulse})`
        : isFwd
          ? `rgba(255, 148, 41, ${gPulse})`
          : isStop
            ? `rgba(74, 222, 128, ${gPulse})`
            : `rgba(255, 212, 59, ${gPulse})`;
      ctx.save();
      if (useGlow) {
        ctx.shadowColor = glowHex;
        ctx.shadowBlur = 22 + rod.handlePulse * 14;
      }
      ctx.fillStyle = glowRgba;
      this._roundRect(ctx, x - handleW / 2 - 4, handleY - 4, handleW + 8, handleH + 8, 9);
      ctx.fill();
      ctx.restore();
    } else if (isSecondHand) {
      ctx.save();
      if (useGlow) {
        ctx.shadowColor = '#2dd4bf';
        ctx.shadowBlur = 14;
      }
      ctx.fillStyle = 'rgba(45, 212, 191, 0.58)';
      this._roundRect(ctx, x - handleW / 2 - 3, handleY - 3, handleW + 6, handleH + 6, 8);
      ctx.fill();
      ctx.restore();
    }

    const hGrad = ctx.createLinearGradient(x - handleW / 2, 0, x + handleW / 2, 0);
    if (isBlue) {
      hGrad.addColorStop(0, rod.raiseBlend > 0.4 ? '#1d2d45' : '#10346b');
      hGrad.addColorStop(0.38, isPlayerActive ? '#5aa7ff' : (rod.raiseBlend > 0.4 ? '#4a6a96' : '#2e72d8'));
      hGrad.addColorStop(1, rod.raiseBlend > 0.4 ? '#121d2c' : '#0b2247');
    } else {
      hGrad.addColorStop(0, '#5a1313');
      hGrad.addColorStop(0.38, '#e14848');
      hGrad.addColorStop(1, '#3b0b0b');
    }
    ctx.fillStyle = hGrad;
    this._roundRect(ctx, x - handleW / 2, handleY, handleW, handleH, 6);
    ctx.fill();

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

    const jerseyMain = isBlue ? '#1f70eb' : '#d93838';
    const jerseyLight = isBlue ? '#5ba2ff' : '#ff6b6b';
    const jerseyDark = isBlue ? '#0f3c87' : '#7f1b1b';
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
        const arcGrad = ctx.createLinearGradient(fx - 14 * dir, fy, fx + (TABLE.figureReach + 6) * dir, fy);
        arcGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        arcGrad.addColorStop(1, rod.swingPeakPower >= 0.76
          ? 'rgba(255, 210, 100, 0.58)'
          : 'rgba(255, 255, 255, 0.38)');
        ctx.fillStyle = arcGrad;
        this._roundRect(
          ctx,
          dir > 0 ? fx - 6 : fx - (TABLE.figureReach + 4),
          fy - hh + 1,
          TABLE.figureReach + 10,
          hh * 2 - 2,
          8
        );
        ctx.fill();
      }

      // Backward kick swing trail (right-click release!)
      if (rod.state === 'backSwing' && angle < 0.45 && angle > -1.06) {
        const arcGrad = ctx.createLinearGradient(fx + 14 * dir, fy, fx - (TABLE.figureReach + 6) * dir, fy);
        arcGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        arcGrad.addColorStop(1, rod.swingPeakPower >= 0.76
          ? 'rgba(130, 225, 255, 0.62)'
          : 'rgba(160, 220, 255, 0.44)');
        ctx.fillStyle = arcGrad;
        this._roundRect(
          ctx,
          dir > 0 ? fx - (TABLE.figureReach + 4) : fx - 6,
          fy - hh + 1,
          TABLE.figureReach + 10,
          hh * 2 - 2,
          8
        );
        ctx.fill();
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

      // High-contrast active selection ring underneath player figure
      const useRingGlow = this.quality !== 'performance';
      if (isPlayerActive) {
        const rPulse = 0.72 + 0.22 * Math.sin(time * 6.5);
        const isChargingFwd = rod.state === 'charging';
        const isChargingBack = rod.state === 'backCharging';
        const isStop = !!rod.dampening && !isChargingFwd && !isChargingBack;
        ctx.save();
        if (useRingGlow) {
          ctx.shadowColor = isChargingBack
            ? '#38e8ff'
            : isChargingFwd
              ? '#ff9429'
              : isStop
                ? '#4ade80'
                : '#ffd43b';
          ctx.shadowBlur = 12;
        }
        ctx.strokeStyle = isChargingFwd
          ? `rgba(255, 152, 48, ${0.75 + rod.charge * 0.25})`
          : isChargingBack
            ? `rgba(80, 232, 255, ${0.75 + rod.charge * 0.25})`
            : isStop
              ? 'rgba(74, 222, 128, 0.92)'
              : `rgba(255, 222, 82, ${rPulse})`;
        ctx.lineWidth = (isChargingFwd || isChargingBack || isStop) ? 3.2 : 2.8;
        ctx.beginPath();
        ctx.ellipse(fx, fy, hw + 10, hh + 6.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (isSecondHand) {
        ctx.save();
        if (useRingGlow) {
          ctx.shadowColor = '#2dd4bf';
          ctx.shadowBlur = 8;
        }
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.78)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(fx, fy, hw + 8.5, hh + 5.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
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
      const tGrad = ctx.createLinearGradient(tx - hw, fy - hh, tx + hw, fy + hh);
      tGrad.addColorStop(0, jerseyLight);
      tGrad.addColorStop(0.5, jerseyMain);
      tGrad.addColorStop(1, jerseyDark);
      ctx.fillStyle = tGrad;
      this._roundRect(ctx, tx - hw, fy - hh, hw * 2, hh * 2, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Classic jersey shoulder stripe
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(tx - 2.5, fy - hh + 2, 5, hh * 2 - 4);

      // Player head (tilts opposite the feet when kicking back/forward!)
      const hx = fx - footOffset * 0.36;
      const headR = 9.4;
      ctx.beginPath();
      ctx.arc(hx, fy, headR, 0, Math.PI * 2);
      const hGrad = ctx.createRadialGradient(hx - 2.8, fy - 2.8, 1, hx, fy, headR);
      hGrad.addColorStop(0, '#ffd9b3');
      hGrad.addColorStop(0.75, '#e2a878');
      hGrad.addColorStop(1, '#a86e42');
      ctx.fillStyle = hGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Hair cap facing back of head
      ctx.beginPath();
      ctx.arc(
        hx - dir * 1.6,
        fy,
        headR - 0.8,
        dir > 0 ? Math.PI * 0.52 : -Math.PI * 0.48,
        dir > 0 ? Math.PI * 1.48 : Math.PI * 0.48
      );
      ctx.fillStyle = isBlue ? '#2a1d14' : '#3a2214';
      ctx.fill();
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
    const bx = isGk ? rod.x + dir * 52 : rod.x - dir * 42;
    const by = Math.max(TABLE.pitchTop + 26, Math.min(TABLE.pitchBottom - 26, rod.y));
    const remFrac = Math.max(0, Math.min(1, 1 - (rod.stopTimer || 0) / TABLE.stopMaxDuration));
    ctx.save();
    ctx.fillStyle = 'rgba(10, 26, 18, 0.88)';
    this._roundRect(ctx, bx - 24, by - 13, 48, 26, 7);
    ctx.fill();
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    this._drawUprightText(ctx, 'STOP', bx, by - 2.5, '800 10px Outfit, sans-serif', '#bbf7d0');
    // Remaining Stop stamina bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(bx - 18, by + 6, 36, 3.5);
    ctx.fillStyle = remFrac > 0.3 ? '#4ade80' : '#facc15';
    ctx.fillRect(bx - 18, by + 6, 36 * remFrac, 3.5);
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

    // Fill from bottom up
    const fillH = Math.max(4, barH * p);
    const fillGrad = ctx.createLinearGradient(0, by + barH, 0, by);
    if (isBack) {
      fillGrad.addColorStop(0, '#38bdf8');
      fillGrad.addColorStop(0.55, '#60a5fa');
      fillGrad.addColorStop(1, '#c084fc');
    } else {
      fillGrad.addColorStop(0, '#36d17f');
      fillGrad.addColorStop(0.55, '#f2be42');
      fillGrad.addColorStop(1, '#ff5252');
    }
    ctx.fillStyle = fillGrad;
    this._roundRect(ctx, bx, by + (barH - fillH), barW, fillH, 4);
    ctx.fill();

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
}
