// Tiny synthesized sound for Lantern Harbor GP: engine hum, pickups, boost,
// countdown beeps and a finish jingle. No audio files, everything is WebAudio.
export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Two detuned saws through a lowpass make a puttering kart engine.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc2.type = 'square';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 900;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(filter); this.engineOsc2.connect(filter);
    filter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); this.engineOsc2.start();
  }

  setEngine(speedRatio, racing) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const freq = 55 + speedRatio * 165;
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(freq * 0.5 + 2, t, 0.05);
    const vol = this.muted || !racing ? 0 : 0.035 + speedRatio * 0.05;
    this.engineGain.gain.setTargetAtTime(vol, t, 0.08);
  }

  tone(freq, dur, type = 'sine', vol = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  beep(final) { this.tone(final ? 880 : 440, final ? 0.45 : 0.18, 'square', 0.12); }
  pickup() { this.tone(660, 0.09, 'triangle', 0.18); this.tone(990, 0.14, 'triangle', 0.18, null, 0.07); }
  boost() { this.tone(220, 0.5, 'sawtooth', 0.10, 880); }
  shield() { this.tone(520, 0.3, 'sine', 0.16, 780); }
  spin() { this.tone(700, 0.45, 'square', 0.10, 140); }
  bump() { this.tone(110, 0.12, 'square', 0.14, 60); }
  lap() { this.tone(784, 0.12, 'triangle', 0.16); this.tone(1046, 0.2, 'triangle', 0.16, null, 0.1); }
  finish() {
    [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
      this.tone(f, 0.22, 'triangle', 0.18, null, i * 0.13));
  }
  toggleMute() { this.muted = !this.muted; return this.muted; }
}
