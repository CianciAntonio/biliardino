// Smart, readable, difficulty-tuned CPU opponent for the Red team

import { DIFFICULTY_META, RED_ROD_IDS, TABLE } from './config.js';
import { cancelRodCharge, releaseRodShot } from './physics.js';

export class FoosballAI {
  constructor() {
    this.activeRodId = 4; // starts on Red Midfield
    this.shootCooldown = 0;
    this.chargeTarget = 0.65;
    this.aimJitter = 0;
    this.jitterTimer = 0;
    this.reactionTimer = 0;
    this.cachedPredictY = TABLE.centerY;
  }

  reset() {
    this.activeRodId = 4;
    this.shootCooldown = 0.65;
    this.aimJitter = 0;
    this.jitterTimer = 0;
    this.reactionTimer = 0;
    this.cachedPredictY = TABLE.centerY;
  }

  _predictBallYAtX(ball, targetX, predictBounces) {
    if (ball.vx <= 25) return ball.y;
    const t = (targetX - ball.x) / ball.vx;
    if (t <= 0 || t > 1.6) return ball.y;

    let py = ball.y + ball.vy * t;
    if (!predictBounces) {
      return Math.max(TABLE.pitchTop + 20, Math.min(TABLE.pitchBottom - 20, py));
    }

    const minY = TABLE.pitchTop + ball.r;
    const maxY = TABLE.pitchBottom - ball.r;
    const span = maxY - minY;
    let rel = py - minY;
    if (span <= 0) return TABLE.centerY;
    const period = span * 2;
    rel = ((rel % period) + period) % period;
    if (rel > span) rel = period - rel;
    return minY + rel;
  }

  _pickBestOffsetIndex(rod, targetY) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rod.offsets.length; i++) {
      const figY = rod.y + rod.offsets[i];
      const dist = Math.abs(figY - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _pickActiveRod(ball, rods) {
    // Select the Red rod best positioned to intercept or strike
    let bestId = this.activeRodId;
    let bestScore = Infinity;

    for (const id of RED_ROD_IDS) {
      const rod = rods[id];
      const dx = ball.x - rod.x;
      // Red shoots left (-X), so being slightly to the RIGHT of the ball (dx < 0) is ideal!
      let score = Math.abs(dx);
      if (dx > 18) {
        // Ball is behind this rod (between rod and Red's goal) -> penalize
        score += 185;
      }
      if (ball.vx > 90 && dx < 0) {
        // Ball approaching this rod from the left -> slight priority bonus
        score -= 48;
      }
      if (id === 7 && ball.x > TABLE.pitchRight - 220) {
        // Protect goal aggressively when ball is near Red's penalty box
        score -= 110;
      }
      if (score < bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    return bestId;
  }

  update(dt, ball, rods, difficultyKey) {
    const cfg = DIFFICULTY_META[difficultyKey] || DIFFICULTY_META.medium;
    this.shootCooldown = Math.max(0, this.shootCooldown - dt);
    this.jitterTimer -= dt;
    this.reactionTimer -= dt;

    if (this.jitterTimer <= 0) {
      this.jitterTimer = 0.28 + Math.random() * 0.32;
      this.aimJitter = (Math.random() - 0.5) * 2 * cfg.aimError;
    }

    const desiredRodId = this._pickActiveRod(ball, rods);
    if (desiredRodId !== this.activeRodId) {
      const prevRod = rods[this.activeRodId];
      if (prevRod && prevRod.state === 'charging') cancelRodCharge(prevRod);
      this.activeRodId = desiredRodId;
    }

    // Move all Red rods gently, active one at full AI speed
    for (const id of RED_ROD_IDS) {
      const rod = rods[id];
      const isActive = id === this.activeRodId;

      let goalY = TABLE.centerY;
      if (isActive) {
        if (this.reactionTimer <= 0) {
          this.reactionTimer = cfg.reactionDelay;
          this.cachedPredictY = this._predictBallYAtX(ball, rod.x, cfg.predictBounces);
        }
        const trackY = ball.x > rod.x - 120 && ball.x < rod.x + 25
          ? ball.y
          : this.cachedPredictY;
        const figIdx = this._pickBestOffsetIndex(rod, trackY);

        // If ball is close and behind red goal side, slightly dodge to avoid own goal
        const ballDistX = rod.x - ball.x;
        let offsetAim = 0;
        if (ballDistX < -10 && ballDistX > -42 && ball.vx < -40) {
          offsetAim = ball.y > TABLE.centerY ? -44 : 44;
        } else {
          offsetAim = this.aimJitter * (id === 7 ? 0.35 : 0.65);
        }
        goalY = trackY + offsetAim - rod.offsets[figIdx];
      } else {
        // Supporting rods shadow ball Y mildly so defense looks alive & realistic
        const factor = id === 7 ? 0.85 : 0.45;
        const shadowY = TABLE.centerY + (ball.y - TABLE.centerY) * factor;
        const figIdx = this._pickBestOffsetIndex(rod, shadowY);
        goalY = shadowY - rod.offsets[figIdx];
      }

      goalY = Math.max(rod.minY, Math.min(rod.maxY, goalY));
      const diff = goalY - rod.y;
      const speedMult = isActive ? 1.0 : (id === 7 ? 0.68 : 0.38);
      const maxStep = cfg.rodSpeed * speedMult * dt;
      const prevY = rod.y;
      if (Math.abs(diff) <= maxStep) rod.y = goalY;
      else rod.y += Math.sign(diff) * maxStep;
      rod.velY = dt > 0 ? (rod.y - prevY) / dt : 0;

      // Decide when to wind up and release a shot (only active rod + nearby ball)
      if (!isActive) continue;

      let closestFigDistY = Infinity;
      for (const off of rod.offsets) {
        const d = Math.abs((rod.y + off) - ball.y);
        if (d < closestFigDistY) closestFigDistY = d;
      }

      // Red shoots left (-1): ball should be slightly left of rod.x
      const dxInFront = rod.x - ball.x; // positive = ball is in front of Red figure
      const ballInRange = dxInFront > -10 && dxInFront < 82 && closestFigDistY < 50;
      const ballApproaching = ball.vx > 80 && dxInFront > 0 && dxInFront < 130 && closestFigDistY < 58;

      if (rod.state === 'idle') {
        if ((ballInRange || ballApproaching) && this.shootCooldown <= 0) {
          rod.state = 'charging';
          rod.charge = 0.08;
          const [cMin, cMax] = cfg.chargeRange;
          this.chargeTarget = cMin + Math.random() * (cMax - cMin);
        }
      } else if (rod.state === 'charging') {
        const ballEscaped = dxInFront > 92 || dxInFront < -35 || closestFigDistY > 68;
        const ballReadyToHit = dxInFront > 0 && dxInFront < 44 && closestFigDistY < 28;

        if (ballReadyToHit && rod.charge >= Math.min(0.45, this.chargeTarget)) {
          releaseRodShot(rod);
          this.shootCooldown = cfg.shootCooldown + Math.random() * 0.14;
        } else if (rod.charge >= this.chargeTarget && ballInRange) {
          releaseRodShot(rod);
          this.shootCooldown = cfg.shootCooldown + Math.random() * 0.14;
        } else if (ballEscaped) {
          cancelRodCharge(rod);
          this.shootCooldown = 0.12;
        }
      }
    }
  }
}
