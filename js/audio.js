// Procedural Web Audio sound effects for Biliardino Classico

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.kickNoiseBuffer = null;
    this.enabled = true;
    this.lastWallTime = 0;
    this.lastBumperTime = 0;
    this.lastChargeTick = 0;
  }

  setEnabled(flag) {
    this.enabled = !!flag;
  }

  _buildKickNoiseBuffer() {
    if (!this.ctx) return;
    const bufLen = Math.floor(this.ctx.sampleRate * 0.045);
    const buffer = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.28));
    }
    this.kickNoiseBuffer = buffer;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this._buildKickNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _ready() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return false;
    return true;
  }

  playKick(power = 0.5, isSuper = false) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const p = Math.min(1, Math.max(0.15, power));

    // Crisp plastic-on-cork transient
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = isSuper ? 260 : 190 + p * 90;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.085);

    gain.gain.setValueAtTime(0.18 + p * 0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    // Reuse precomputed noise buffer for the classic foosball "thwack"
    if (!this.kickNoiseBuffer) this._buildKickNoiseBuffer();
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.kickNoiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100 + p * 1200, now);
    filter.Q.setValueAtTime(1.6, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.14 + p * 0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now);

    if (isSuper) {
      const sub = this.ctx.createOscillator();
      const sGain = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(140, now);
      sub.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      sGain.gain.setValueAtTime(0.22, now);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      sub.connect(sGain);
      sGain.connect(this.ctx.destination);
      sub.start(now);
      sub.stop(now + 0.19);
    }
  }

  playBlock(intensity = 0.4) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150 + intensity * 70, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.055);
    gain.gain.setValueAtTime(0.08 + intensity * 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  playStopTrap() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.048);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playWallHit(intensity = 0.4) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastWallTime < 0.035) return;
    this.lastWallTime = now;

    const k = Math.min(1, Math.max(0.08, intensity));
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(290 + k * 140, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.045);

    gain.gain.setValueAtTime(0.05 + k * 0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playPostClang(intensity = 0.6) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const k = Math.min(1, Math.max(0.2, intensity));
    [620, 940].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.18);
      gain.gain.setValueAtTime((i === 0 ? 0.14 : 0.08) * k, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.23);
    });
  }

  playBumper(intensity = 0.35) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBumperTime < 0.07) return;
    this.lastBumperTime = now;

    const k = Math.min(1, Math.max(0.15, intensity));
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.06);
    gain.gain.setValueAtTime(0.07 * k, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playRodSwitch() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.032);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playChargeTick(charge) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastChargeTick < 0.095) return;
    this.lastChargeTick = now;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220 + charge * 320, now);
    gain.gain.setValueAtTime(0.025 + charge * 0.025, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  playGoal(isPlayerScore) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Hollow wooden goal rattle
    const rattle = this.ctx.createOscillator();
    const rGain = this.ctx.createGain();
    rattle.type = 'triangle';
    rattle.frequency.setValueAtTime(118, now);
    rattle.frequency.exponentialRampToValueAtTime(52, now + 0.25);
    rGain.gain.setValueAtTime(0.24, now);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    rattle.connect(rGain);
    rGain.connect(this.ctx.destination);
    rattle.start(now);
    rattle.stop(now + 0.3);

    // Classic brass chime chord
    const notes = isPlayerScore ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 349.23, 293.66];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = isPlayerScore ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);

      const peak = isPlayerScore ? 0.13 : 0.06;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);

      if (!isPlayerScore) {
        const lpf = this.ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(900, start);
        osc.connect(lpf);
        lpf.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  playKickoff() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.setValueAtTime(920, now + 0.06);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playTableShake() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Deep wooden cabinet thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(112, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);

    // Subtle secondary rattle of rods/cabinet
    const rattle = this.ctx.createOscillator();
    const rGain = this.ctx.createGain();
    rattle.type = 'square';
    rattle.frequency.setValueAtTime(84, now + 0.045);
    rattle.frequency.exponentialRampToValueAtTime(46, now + 0.16);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(360, now);
    rGain.gain.setValueAtTime(0.09, now + 0.045);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    rattle.connect(lpf);
    lpf.connect(rGain);
    rGain.connect(this.ctx.destination);
    rattle.start(now + 0.045);
    rattle.stop(now + 0.19);
  }
}

export const sound = new SoundEngine();
