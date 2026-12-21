// Fixed-timestep foosball physics engine

import { TABLE } from './config.js';

export function createBall() {
  return {
    x: TABLE.centerX,
    y: TABLE.centerY,
    vx: 0,
    vy: 0,
    r: TABLE.ballRadius,
    spin: 0,
    trail: [],
    lastTouchTeam: null,
    lastTouchRodId: -1,
    lastTouchTime: 0,
    stallTimer: 0,
  };
}

export function resetBallCenter(ball, serveDir = 0) {
  ball.x = TABLE.centerX;
  ball.y = TABLE.centerY + (Math.random() - 0.5) * 28;
  // Gentle angled drop-in so kickoffs feel authentic and fair
  const signY = Math.random() < 0.5 ? -1 : 1;
  const angle = signY * (0.45 + Math.random() * 0.45);
  const speed = 165 + Math.random() * 45;
  const dir = serveDir !== 0 ? serveDir : (Math.random() < 0.5 ? -1 : 1);
  ball.vx = Math.cos(angle) * speed * dir;
  ball.vy = Math.sin(angle) * speed;
  ball.spin = 0;
  ball.trail.length = 0;
  ball.stallTimer = 0;
}

export function launchKickoffBall(ball) {
  // Authentic midfield toss: briskly bounces off top and bottom walls at least 2–3 times
  // while slowly drifting toward either Blue (left) or Red (right) midfield.
  ball.x = TABLE.centerX;
  ball.y = TABLE.centerY;
  const towardSide = Math.random() < 0.5 ? -1 : 1;
  const vertDir = Math.random() < 0.5 ? -1 : 1;
  const vxMag = 26 + Math.random() * 14;    // slow drift (~45–60px over 2+ bounces)
  const vyMag = 1140 + Math.random() * 160; // fast vertical roll for multiple wall bounces
  ball.vx = towardSide * vxMag;
  ball.vy = vertDir * vyMag;
  ball.spin = 0;
  ball.trail.length = 0;
  ball.lastTouchTeam = null;
  ball.stallTimer = 0;
  return towardSide;
}

export function releaseRodShot(rod) {
  if (rod.state === 'charging') {
    const power = Math.max(0.24, Math.min(1, rod.charge));
    rod.state = 'swing';
    rod.swingPeakPower = power;
    rod.swingTimer = 0;
    rod.hitCooldowns.clear();
    // Crisp forward snap angular velocity
    rod.angVel = 16 + power * 19;
    return true;
  }
  if (rod.state === 'backCharging') {
    const power = Math.max(0.26, Math.min(1, rod.charge));
    rod.state = 'backSwing';
    rod.swingPeakPower = power;
    rod.swingTimer = 0;
    rod.hitCooldowns.clear();
    // Crisp backward snap angular velocity
    rod.angVel = -(16 + power * 19);
    return true;
  }
  return false;
}

export function cancelRodCharge(rod) {
  if (rod.state === 'charging' || rod.state === 'backCharging') {
    rod.state = 'recover';
    rod.charge = 0;
    rod.angVel = 0;
  }
}

export function shakeTableBall(ball, rods) {
  const spd = Math.hypot(ball.vx, ball.vy);
  // Bias nudge away from side walls/corners toward the center of the pitch
  const toCenterX = TABLE.centerX - ball.x;
  const toCenterY = TABLE.centerY - ball.y;
  const distC = Math.hypot(toCenterX, toCenterY) || 1;
  const dirCX = toCenterX / distC;
  const dirCY = toCenterY / distC;

  // Add lively jitter so repeated shakes feel physical and natural
  const randAngle = (Math.random() - 0.5) * 1.45;
  const cosA = Math.cos(randAngle);
  const sinA = Math.sin(randAngle);
  const jx = dirCX * cosA - dirCY * sinA;
  const jy = dirCX * sinA + dirCY * cosA;

  // Stronger pop if ball is nearly stopped/stuck in a blind spot
  const nearWall =
    ball.y < TABLE.pitchTop + 48 ||
    ball.y > TABLE.pitchBottom - 48 ||
    ball.x < TABLE.pitchLeft + 75 ||
    ball.x > TABLE.pitchRight - 75;
  const impulse = spd < 90 ? 310 + Math.random() * 110 : (nearWall ? 220 : 165);

  if (spd < 90) {
    ball.vx += jx * impulse;
    ball.vy += jy * impulse;
  } else {
    ball.vx += jx * impulse * 0.72;
    ball.vy += jy * impulse * 0.72;
  }

  // If ball happens to be pinned right behind/between a rod edge, nudge subtly away from that rod center X
  for (const rod of rods) {
    const dx = ball.x - rod.x;
    if (Math.abs(dx) < 30 && spd < 70) {
      ball.vx += (dx >= 0 ? 1 : -1) * 140;
    }
  }
  ball.stallTimer = 0;
  return { x: ball.x, y: ball.y };
}

export function stepRodAngles(rods, dt, callbacks = {}) {
  for (const rod of rods) {
    const prevAngle = rod.angle;
    rod.bumperFlashTop = Math.max(0, rod.bumperFlashTop - dt * 5);
    rod.bumperFlashBot = Math.max(0, rod.bumperFlashBot - dt * 5);
    rod.handlePulse = Math.max(0, rod.handlePulse - dt * 4);

    // Timed Stop/Ammortizza window + cooldown (prevents holding Shift permanently!)
    if (rod.stopCooldown > 0) {
      rod.stopCooldown = Math.max(0, rod.stopCooldown - dt);
    }
    const canStop = rod.stopWant &&
      !rod.raised &&
      rod.state !== 'charging' &&
      rod.state !== 'backCharging' &&
      rod.state !== 'swing' &&
      rod.state !== 'backSwing' &&
      rod.stopCooldown <= 0;

    if (canStop) {
      rod.dampening = true;
      rod.stopTimer += dt;
      if (rod.stopTimer >= TABLE.stopMaxDuration) {
        rod.dampening = false;
        rod.stopTimer = 0;
        rod.stopCooldown = TABLE.stopCooldown;
      }
    } else {
      if (rod.dampening && rod.stopTimer > 0.08) {
        // Releasing Shift after using Stop triggers proportional cooldown
        rod.stopCooldown = Math.max(rod.stopCooldown, TABLE.stopCooldown * 0.75);
      }
      rod.dampening = false;
      rod.stopTimer = 0;
    }

    for (const [figIdx, t] of rod.hitCooldowns.entries()) {
      const nt = t - dt;
      if (nt <= 0) rod.hitCooldowns.delete(figIdx);
      else rod.hitCooldowns.set(figIdx, nt);
    }

    if (rod.raised) {
      rod.state = 'raised';
      rod.charge = 0;
      rod.angVel = 0;
      const liftedAngle = -1.36;
      rod.angle += (liftedAngle - rod.angle) * Math.min(1, dt * 16);
      rod.raiseBlend += (1 - rod.raiseBlend) * Math.min(1, dt * 14);
      continue;
    }

    rod.raiseBlend += (0 - rod.raiseBlend) * Math.min(1, dt * 16);

    if (rod.state === 'raised') {
      rod.state = 'recover';
    }

    if (rod.state === 'charging') {
      rod.charge = Math.min(1, rod.charge + dt / TABLE.chargeTime);
      const targetAngle = -TABLE.kickBackMax * (0.28 + 0.72 * rod.charge);
      rod.angle += (targetAngle - rod.angle) * Math.min(1, dt * 16);
      rod.angVel = dt > 0 ? (rod.angle - prevAngle) / dt : 0;
      if (rod.team === 'blue' && callbacks.onChargeTick) {
        callbacks.onChargeTick(rod.charge);
      }
    } else if (rod.state === 'backCharging') {
      rod.charge = Math.min(1, rod.charge + dt / TABLE.chargeTime);
      const targetAngle = TABLE.kickFwdMax * 0.92 * (0.28 + 0.72 * rod.charge);
      rod.angle += (targetAngle - rod.angle) * Math.min(1, dt * 16);
      rod.angVel = dt > 0 ? (rod.angle - prevAngle) / dt : 0;
      if (rod.team === 'blue' && callbacks.onChargeTick) {
        callbacks.onChargeTick(rod.charge);
      }
    } else if (rod.state === 'swing') {
      rod.swingTimer += dt;
      rod.angle += rod.angVel * dt;
      if (rod.angle >= TABLE.kickFwdMax) {
        rod.angle = TABLE.kickFwdMax;
        rod.angVel = 0;
        if (rod.swingTimer > 0.085) {
          rod.state = 'recover';
          rod.charge = 0;
        }
      }
    } else if (rod.state === 'backSwing') {
      rod.swingTimer += dt;
      rod.angle += rod.angVel * dt;
      if (rod.angle <= -TABLE.kickBackMax) {
        rod.angle = -TABLE.kickBackMax;
        rod.angVel = 0;
        if (rod.swingTimer > 0.085) {
          rod.state = 'recover';
          rod.charge = 0;
        }
      }
    } else if (rod.state === 'recover') {
      rod.charge = Math.max(0, rod.charge - dt * 5);
      const spring = 17;
      rod.angle += (0 - rod.angle) * Math.min(1, dt * spring);
      rod.angVel = dt > 0 ? (rod.angle - prevAngle) / dt : 0;
      if (Math.abs(rod.angle) < 0.025) {
        rod.angle = 0;
        rod.angVel = 0;
        rod.state = 'idle';
      }
    } else {
      rod.angle += (0 - rod.angle) * Math.min(1, dt * 12);
      rod.angVel = dt > 0 ? (rod.angle - prevAngle) / dt : 0;
      rod.charge = 0;
    }
  }
}

function resolveCircleVsPost(ball, px, py, pr, callbacks) {
  const dx = ball.x - px;
  const dy = ball.y - py;
  const minDist = ball.r + pr;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist || distSq === 0) return;

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const ny = dy / dist;
  ball.x = px + nx * (minDist + 0.3);
  ball.y = py + ny * (minDist + 0.3);

  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) {
    const rest = 0.82;
    ball.vx -= (1 + rest) * vn * nx;
    ball.vy -= (1 + rest) * vn * ny;
    if (callbacks.onPostHit) callbacks.onPostHit(Math.min(1, Math.abs(vn) / 650), px, py);
  }
}

function resolveCornerRamp(ball, x1, y1, x2, y2, nx, ny, callbacks) {
  // Signed distance from ramp line pointing into pitch interior
  const dist = (ball.x - x1) * nx + (ball.y - y1) * ny;
  if (dist >= ball.r) return;

  // Check projection lies roughly on segment
  const sx = x2 - x1;
  const sy = y2 - y1;
  const lenSq = sx * sx + sy * sy;
  const t = ((ball.x - x1) * sx + (ball.y - y1) * sy) / lenSq;
  if (t < -0.15 || t > 1.15) return;

  const pen = ball.r - dist;
  ball.x += nx * pen;
  ball.y += ny * pen;

  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) {
    const rest = 0.78;
    ball.vx -= (1 + rest) * vn * nx;
    ball.vy -= (1 + rest) * vn * ny;
    if (callbacks.onWallHit) callbacks.onWallHit(Math.min(1, Math.abs(vn) / 650));
  }
}

function applyCornerSlopeGravity(ball, dt) {
  // Real biliardino sloped banks in all 4 corners: continuously accelerate the ball
  // downhill back into the flat pitch so it can NEVER come to rest in a corner.
  const slopeSpan = TABLE.cornerRamp + 36;
  const gxMag = 980;
  const invSqrt2 = Math.SQRT1_2;

  const dl = ball.x - TABLE.pitchLeft;
  const dr = TABLE.pitchRight - ball.x;
  const dtTop = ball.y - TABLE.pitchTop;
  const dbBot = TABLE.pitchBottom - ball.y;

  // Top-left corner ramp
  if (dl + dtTop < slopeSpan) {
    const strength = Math.max(0.35, 1 - (dl + dtTop) / slopeSpan);
    ball.vx += gxMag * invSqrt2 * strength * dt;
    ball.vy += gxMag * invSqrt2 * strength * dt;
  }
  // Top-right corner ramp
  if (dr + dtTop < slopeSpan) {
    const strength = Math.max(0.35, 1 - (dr + dtTop) / slopeSpan);
    ball.vx -= gxMag * invSqrt2 * strength * dt;
    ball.vy += gxMag * invSqrt2 * strength * dt;
  }
  // Bottom-left corner ramp
  if (dl + dbBot < slopeSpan) {
    const strength = Math.max(0.35, 1 - (dl + dbBot) / slopeSpan);
    ball.vx += gxMag * invSqrt2 * strength * dt;
    ball.vy -= gxMag * invSqrt2 * strength * dt;
  }
  // Bottom-right corner ramp
  if (dr + dbBot < slopeSpan) {
    const strength = Math.max(0.35, 1 - (dr + dbBot) / slopeSpan);
    ball.vx -= gxMag * invSqrt2 * strength * dt;
    ball.vy -= gxMag * invSqrt2 * strength * dt;
  }

  // Slight inward pitch along end walls outside the goal opening so balls don't stall flat on the rail
  const outsideGoal = ball.y < TABLE.goalTop - 6 || ball.y > TABLE.goalBottom + 6;
  if (outsideGoal) {
    if (dl < 26) ball.vx += 420 * (1 - dl / 26) * dt;
    if (dr < 26) ball.vx -= 420 * (1 - dr / 26) * dt;
  }
}

export function stepPhysics(ball, rods, dt, allowScoring, callbacks = {}) {
  // Real corner bank slope gravity rolls stalled balls downhill out of corners
  applyCornerSlopeGravity(ball, dt);

  // Air / felt rolling friction (very slight so passes glide cleanly)
  const drag = Math.exp(-0.34 * dt);
  ball.vx *= drag;
  ball.vy *= drag;

  // Clamp max speed to keep physics crisp & fair
  const maxSpeed = 1480;
  const spdSq = ball.vx * ball.vx + ball.vy * ball.vy;
  if (spdSq > maxSpeed * maxSpeed) {
    const scale = maxSpeed / Math.sqrt(spdSq);
    ball.vx *= scale;
    ball.vy *= scale;
  }

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  const r = ball.r;
  const inGoalY = ball.y > TABLE.goalTop + 2 && ball.y < TABLE.goalBottom - 2;

  // Top & bottom pitch walls
  if (ball.y - r < TABLE.pitchTop) {
    ball.y = TABLE.pitchTop + r;
    if (ball.vy < 0) {
      const impact = Math.abs(ball.vy);
      ball.vy = -ball.vy * 0.80;
      if (callbacks.onWallHit && impact > 55) callbacks.onWallHit(impact / 700);
    }
  } else if (ball.y + r > TABLE.pitchBottom) {
    ball.y = TABLE.pitchBottom - r;
    if (ball.vy > 0) {
      const impact = Math.abs(ball.vy);
      ball.vy = -ball.vy * 0.80;
      if (callbacks.onWallHit && impact > 55) callbacks.onWallHit(impact / 700);
    }
  }

  // Classic 45-degree corner wall bevels matching the raised slopes
  const c = TABLE.cornerRamp * 0.52;
  const invSqrt2 = Math.SQRT1_2;
  // Top-left
  resolveCornerRamp(ball, TABLE.pitchLeft, TABLE.pitchTop + c, TABLE.pitchLeft + c, TABLE.pitchTop, invSqrt2, invSqrt2, callbacks);
  // Top-right
  resolveCornerRamp(ball, TABLE.pitchRight - c, TABLE.pitchTop, TABLE.pitchRight, TABLE.pitchTop + c, -invSqrt2, invSqrt2, callbacks);
  // Bottom-left
  resolveCornerRamp(ball, TABLE.pitchLeft, TABLE.pitchBottom - c, TABLE.pitchLeft + c, TABLE.pitchBottom, invSqrt2, -invSqrt2, callbacks);
  // Bottom-right
  resolveCornerRamp(ball, TABLE.pitchRight - c, TABLE.pitchBottom, TABLE.pitchRight, TABLE.pitchBottom - c, -invSqrt2, -invSqrt2, callbacks);

  // Left end wall & goal pocket
  if (!inGoalY) {
    if (ball.x - r < TABLE.pitchLeft) {
      ball.x = TABLE.pitchLeft + r;
      if (ball.vx < 0) {
        const impact = Math.abs(ball.vx);
        ball.vx = -ball.vx * 0.78;
        if (callbacks.onWallHit && impact > 55) callbacks.onWallHit(impact / 700);
      }
    }
  } else {
    // Inside left goal pocket bounds
    const backX = TABLE.pitchLeft - TABLE.goalDepth + r;
    if (ball.x < TABLE.pitchLeft) {
      if (ball.y - r < TABLE.goalTop) {
        ball.y = TABLE.goalTop + r;
        ball.vy = Math.abs(ball.vy) * 0.45;
      } else if (ball.y + r > TABLE.goalBottom) {
        ball.y = TABLE.goalBottom - r;
        ball.vy = -Math.abs(ball.vy) * 0.45;
      }
    }
    if (ball.x < backX) {
      ball.x = backX;
      ball.vx = Math.abs(ball.vx) * 0.28;
      ball.vy *= 0.65;
    }
  }

  // Right end wall & goal pocket
  if (!inGoalY) {
    if (ball.x + r > TABLE.pitchRight) {
      ball.x = TABLE.pitchRight - r;
      if (ball.vx > 0) {
        const impact = Math.abs(ball.vx);
        ball.vx = -ball.vx * 0.78;
        if (callbacks.onWallHit && impact > 55) callbacks.onWallHit(impact / 700);
      }
    }
  } else {
    const backX = TABLE.pitchRight + TABLE.goalDepth - r;
    if (ball.x > TABLE.pitchRight) {
      if (ball.y - r < TABLE.goalTop) {
        ball.y = TABLE.goalTop + r;
        ball.vy = Math.abs(ball.vy) * 0.45;
      } else if (ball.y + r > TABLE.goalBottom) {
        ball.y = TABLE.goalBottom - r;
        ball.vy = -Math.abs(ball.vy) * 0.45;
      }
    }
    if (ball.x > backX) {
      ball.x = backX;
      ball.vx = -Math.abs(ball.vx) * 0.28;
      ball.vy *= 0.65;
    }
  }

  // Rounded goal posts
  const postR = 6;
  resolveCircleVsPost(ball, TABLE.pitchLeft, TABLE.goalTop, postR, callbacks);
  resolveCircleVsPost(ball, TABLE.pitchLeft, TABLE.goalBottom, postR, callbacks);
  resolveCircleVsPost(ball, TABLE.pitchRight, TABLE.goalTop, postR, callbacks);
  resolveCircleVsPost(ball, TABLE.pitchRight, TABLE.goalBottom, postR, callbacks);

  // Rod & figure collisions
  if (allowScoring) {
    resolveFigures(ball, rods, callbacks);
  }

  // Goal detection
  if (allowScoring && inGoalY) {
    if (ball.x < TABLE.pitchLeft - r * 0.42) {
      if (callbacks.onGoal) callbacks.onGoal('red');
      return;
    }
    if (ball.x > TABLE.pitchRight + r * 0.42) {
      if (callbacks.onGoal) callbacks.onGoal('blue');
      return;
    }
  }

  // Deadlock detection (ball practically motionless away from all rods)
  if (allowScoring) {
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed < 20) {
      let nearestDist = Infinity;
      for (const rod of rods) {
        const dx = Math.abs(ball.x - rod.x);
        if (dx < nearestDist) nearestDist = dx;
      }
      if (nearestDist > 42) {
        ball.stallTimer += dt;
        if (ball.stallTimer > 2.1) {
          ball.stallTimer = 0;
          if (callbacks.onDeadlock) callbacks.onDeadlock();
        }
      } else {
        ball.stallTimer = Math.max(0, ball.stallTimer - dt * 0.5);
      }
    } else {
      ball.stallTimer = 0;
    }
  }
}

function resolveFigures(ball, rods, callbacks) {
  const r = ball.r;

  for (const rod of rods) {
    // Auto-raised forward rods AND rods currently charging (forward or backward) have NO hitbox
    // until released — so you can cleanly wind up around/over the ball!
    if (
      rod.raised ||
      rod.state === 'raised' ||
      rod.state === 'charging' ||
      rod.state === 'backCharging'
    ) {
      continue;
    }

    // Quick X rejection covering full forward & backward sweep + generous dribble pocket
    if (Math.abs(ball.x - rod.x) > TABLE.figureReach + r + 36) continue;

    // Active strike spans the ENTIRE swing motion so there is ZERO dead-angle window
    // where passive body collision could shove the ball backward on release!
    const isSwingingFwd = rod.state === 'swing' && rod.angle < 1.08;
    const isSwingingBack = rod.state === 'backSwing' && rod.angle > -1.16;
    const footShift = Math.sin(rod.angle) * 48 * rod.dir;

    for (let i = 0; i < rod.offsets.length; i++) {
      const figY = rod.y + rod.offsets[i];
      const dy = ball.y - figY;
      const localX = (ball.x - rod.x) * rod.dir; // positive = in front of rod, negative = behind rod

      // 1. Active FORWARD snap kick (left-click release)
      // Generous behind-rod (-52) and ahead-of-rod (+reachFwd) tolerance so balls slightly behind/ahead are cleanly struck forward!
      if (isSwingingFwd && !rod.hitCooldowns.has(i)) {
        const reachFwd = TABLE.figureReach + r * 1.15;
        if (localX > -52 && localX < reachFwd && Math.abs(dy) < TABLE.figureHalfH + r + 7) {
          const power = Math.max(0.24, rod.swingPeakPower);
          const shotSpeed = 540 + 840 * Math.pow(power, 0.90);

          const normOffset = Math.max(-1, Math.min(1, dy / (TABLE.figureHalfH + r)));
          const spinFromRod = Math.max(-440, Math.min(440, rod.velY * 0.34));

          ball.vx = rod.dir * shotSpeed;
          ball.vy = normOffset * (165 + 215 * power) + spinFromRod;

          const maxVy = Math.abs(ball.vx) * 0.78;
          if (Math.abs(ball.vy) > maxVy) ball.vy = Math.sign(ball.vy) * maxVy;

          // Ensure ball cleanly clears forward past the kicking foot
          ball.x = rod.x + rod.dir * Math.max(localX, TABLE.figureHalfW + r + 6);
          rod.hitCooldowns.set(i, 0.16);

          const isSuper = power >= 0.76;
          const prevTeam = ball.lastTouchTeam;
          ball.lastTouchTeam = rod.team;
          ball.lastTouchRodId = rod.id;

          if (callbacks.onKick) {
            callbacks.onKick({
              rod,
              figX: rod.x + rod.dir * 16,
              figY,
              power,
              isSuper,
              isBackKick: false,
              wasSave: prevTeam !== null && prevTeam !== rod.team && rod.role === 'Portiere',
            });
          }
          continue;
        }
      }

      // 2. Active BACKWARD snap kick (right-click release)
      if (isSwingingBack && !rod.hitCooldowns.has(i)) {
        const reachBack = TABLE.figureReach + r * 1.15;
        if (localX < 52 && localX > -reachBack && Math.abs(dy) < TABLE.figureHalfH + r + 7) {
          const power = Math.max(0.26, rod.swingPeakPower);
          const backSpeed = 480 + 760 * Math.pow(power, 0.90);

          const normOffset = Math.max(-1, Math.min(1, dy / (TABLE.figureHalfH + r)));
          const spinFromRod = Math.max(-400, Math.min(400, rod.velY * 0.32));

          ball.vx = -rod.dir * backSpeed;
          ball.vy = normOffset * (150 + 200 * power) + spinFromRod;

          const maxVy = Math.abs(ball.vx) * 0.8;
          if (Math.abs(ball.vy) > maxVy) ball.vy = Math.sign(ball.vy) * maxVy;

          ball.x = rod.x - rod.dir * Math.max(-localX, TABLE.figureHalfW + r + 6);
          rod.hitCooldowns.set(i, 0.16);

          const isSuper = power >= 0.76;
          const prevTeam = ball.lastTouchTeam;
          ball.lastTouchTeam = rod.team;
          ball.lastTouchRodId = rod.id;

          if (callbacks.onKick) {
            callbacks.onKick({
              rod,
              figX: rod.x - rod.dir * 16,
              figY,
              power,
              isSuper,
              isBackKick: true,
              wasSave: prevTeam !== null && prevTeam !== rod.team && rod.role === 'Portiere',
            });
          }
          continue;
        }
      }

      // Never run passive push-back collision while actively swinging (prevents pushing ball the wrong way!)
      if (rod.state === 'swing' || rod.state === 'backSwing') {
        continue;
      }

      // 3. Tight, honest lateral dribble/control pocket — ONLY while timed Stop is active AND ball is slow!
      if (rod.dampening) {
        const inControlPocketX = localX > -22 && localX < 32;
        const inControlPocketY = Math.abs(dy) < TABLE.figureHalfH + r + 3;
        const ballSpeed = Math.hypot(ball.vx, ball.vy);
        if (inControlPocketX && inControlPocketY && ballSpeed < 340) {
          if (Math.abs(rod.velY) > 16) {
            const targetVy = rod.velY * 0.78;
            ball.vy += (targetVy - ball.vy) * 0.20;
          }
          ball.vx *= 0.94;
          ball.lastTouchTeam = rod.team;
          ball.lastTouchRodId = rod.id;
        }
      }

      // 4. Solid passive block/bounce against figure body & foot when neutral/recovering
      const footCenterX = rod.x + footShift * 0.72;
      const bodyHalfW = TABLE.figureHalfW + Math.abs(Math.sin(rod.angle)) * 10;
      const hh = TABLE.figureHalfH;

      const nearestX = Math.max(footCenterX - bodyHalfW, Math.min(ball.x, footCenterX + bodyHalfW));
      const nearestY = Math.max(figY - hh, Math.min(ball.y, figY + hh));
      const dx = ball.x - nearestX;
      const pdy = ball.y - nearestY;
      const distSq = dx * dx + pdy * pdy;

      if (distSq < r * r) {
        let nx = 0;
        let ny = 0;
        let pen = 0;
        if (distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          ny = pdy / dist;
          pen = r - dist;
        } else {
          nx = ball.x >= footCenterX ? 1 : -1;
          pen = r;
        }

        ball.x += nx * (pen + 0.5);
        ball.y += ny * (pen + 0.5);

        const relVx = ball.vx;
        const relVy = ball.vy - rod.velY * 0.45;
        const vn = relVx * nx + relVy * ny;

        if (vn < 0) {
          const impact = Math.abs(vn);
          // Power rockets (> 620 px/s) punch right through Stop instead of getting dead-trapped!
          const stopBroken = !!rod.dampening && impact > 620;
          const isTrap = !!rod.dampening && !stopBroken;
          const rest = isTrap ? 0.16 : (stopBroken ? 0.44 : 0.68);
          ball.vx -= (1 + rest) * vn * nx;
          ball.vy -= (1 + rest) * vn * ny;

          if (isTrap) {
            // Soft trap for passes & medium shots, then consume remaining Stop window
            ball.vx *= 0.38;
            ball.vy = ball.vy * 0.42 + rod.velY * 0.42;
          } else {
            ball.vy += rod.velY * 0.16;
            if (stopBroken) {
              // Rocket broke the Stop -> immediate full cooldown
              rod.dampening = false;
              rod.stopTimer = 0;
              rod.stopCooldown = TABLE.stopCooldown;
            }
          }

          const wasIncoming = ball.lastTouchTeam !== null && ball.lastTouchTeam !== rod.team;
          ball.lastTouchTeam = rod.team;
          ball.lastTouchRodId = rod.id;

          if (isTrap && callbacks.onTrap && impact > 65) {
            callbacks.onTrap({
              rod,
              figX: nearestX,
              figY: nearestY,
              wasSave: wasIncoming && rod.role === 'Portiere' && impact > 140,
            });
          } else if (callbacks.onBlock && impact > 45) {
            callbacks.onBlock({
              rod,
              figX: nearestX,
              figY: nearestY,
              intensity: Math.min(1, impact / 700),
              wasSave: wasIncoming && rod.role === 'Portiere' && impact > 140,
            });
          }
        }
      }
    }
  }
}

export function updateBallTrail(ball, dt) {
  const speed = Math.hypot(ball.vx, ball.vy);
  if (speed > 440) {
    ball.trail.push({ x: ball.x, y: ball.y, alpha: Math.min(0.65, (speed - 380) / 1100) });
    if (ball.trail.length > 14) ball.trail.shift();
  } else if (ball.trail.length > 0) {
    ball.trail.shift();
  }
  for (const pt of ball.trail) {
    pt.alpha = Math.max(0, pt.alpha - dt * 3.8);
  }
}
