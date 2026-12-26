import type { GameEvent } from '../game/types';

/**
 * Procedural WebAudio API SFX synthesizer & subtle tactical pulse bed.
 * Unlocks cleanly on first user interaction; gracefully no-ops if unavailable.
 */
export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted: boolean;
  private beatTimer: number | null = null;
  private beatStep = 0;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => undefined);
      }
      return;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.42;
      this.masterGain.connect(this.ctx.destination);
      this.startAmbientPulse();
    } catch {
      this.ctx = null;
      this.masterGain = null;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  destroy(): void {
    if (this.beatTimer !== null) {
      window.clearInterval(this.beatTimer);
      this.beatTimer = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.masterGain = null;
    }
  }

  private startAmbientPulse(): void {
    if (this.beatTimer !== null) return;
    // Subtle 96 BPM tactical bass heartbeat
    this.beatTimer = window.setInterval(() => {
      if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') {
        return;
      }
      const now = this.ctx.currentTime;
      const notes = [55, 55, 65.41, 49];
      const freq = notes[this.beatStep % notes.length] ?? 55;
      this.beatStep += 1;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.22);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.035, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.28);
    }, 625);
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), now + duration);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoise(duration: number, volume: number, cutoff = 1200, delay = 0): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + duration + 0.01);
  }

  playEvent(ev: GameEvent): void {
    if (!this.ctx || this.muted) return;
    switch (ev.type) {
      case 'CURSOR':
        this.playTone(540, 420, 0.04, 'sine', 0.04);
        break;
      case 'SELECT':
        this.playTone(440, 660, 0.07, 'triangle', 0.08);
        break;
      case 'MOVE':
        this.playTone(160, 110, 0.09, 'sawtooth', 0.06);
        this.playTone(240, 180, 0.07, 'square', 0.03, 0.03);
        break;
      case 'ABILITY_RAM':
        this.playTone(180, 58, 0.16, 'sawtooth', 0.16);
        this.playNoise(0.14, 0.16, 900);
        break;
      case 'ABILITY_MORTAR':
        this.playTone(280, 90, 0.16, 'triangle', 0.12);
        this.playNoise(0.28, 0.22, 650, 0.05);
        this.playTone(110, 42, 0.26, 'sine', 0.2, 0.05);
        break;
      case 'ABILITY_HOOK':
        this.playTone(720, 260, 0.14, 'square', 0.08);
        this.playTone(320, 880, 0.1, 'sine', 0.06, 0.07);
        break;
      case 'ABILITY_SHIELD':
        this.playTone(440, 660, 0.18, 'sine', 0.09);
        this.playTone(660, 990, 0.2, 'triangle', 0.07, 0.04);
        break;
      case 'COLLISION':
        this.playTone(130, 48, 0.15, 'square', 0.16);
        this.playNoise(0.12, 0.18, 700);
        break;
      case 'RING_OUT':
        this.playTone(420, 90, 0.3, 'sawtooth', 0.14);
        this.playTone(620, 820, 0.15, 'triangle', 0.08, 0.12);
        break;
      case 'CROSSFIRE':
        this.playTone(523.25, 783.99, 0.12, 'triangle', 0.1);
        this.playTone(783.99, 1046.5, 0.16, 'sine', 0.09, 0.08);
        break;
      case 'SHIELD_BLOCK':
        this.playTone(660, 494, 0.14, 'sine', 0.1);
        break;
      case 'HEAL':
        this.playTone(440, 659, 0.12, 'sine', 0.08);
        this.playTone(659, 880, 0.16, 'sine', 0.08, 0.08);
        break;
      case 'HIT':
        this.playNoise(0.08, ev.heavy ? 0.14 : 0.08, 1400);
        this.playTone(ev.heavy ? 180 : 240, 90, 0.09, 'sawtooth', 0.1);
        break;
      case 'HAZARD':
        this.playNoise(0.18, 0.16, 800);
        this.playTone(160, 60, 0.18, 'sawtooth', 0.11);
        break;
      case 'KILL':
        this.playNoise(0.22, 0.18, 950);
        this.playTone(220, 60, 0.22, 'sawtooth', 0.12);
        break;
      case 'ENEMY_ATTACK':
        this.playTone(340, 120, 0.15, 'sawtooth', 0.09);
        break;
      case 'RELAY_HIT':
        this.playTone(220, 160, 0.16, 'square', 0.12);
        this.playTone(165, 110, 0.24, 'square', 0.12, 0.12);
        break;
      case 'SPAWN':
        this.playTone(190, 95, 0.14, 'triangle', 0.08);
        break;
      case 'SECTOR_CLEAR':
        this.playTone(392, 392, 0.12, 'triangle', 0.11, 0);
        this.playTone(523.25, 523.25, 0.12, 'triangle', 0.11, 0.1);
        this.playTone(659.25, 659.25, 0.18, 'triangle', 0.11, 0.2);
        this.playTone(783.99, 783.99, 0.3, 'sine', 0.12, 0.3);
        break;
      case 'UPGRADE_PICK':
        this.playTone(523.25, 783.99, 0.16, 'sine', 0.1);
        this.playTone(783.99, 1046.5, 0.2, 'triangle', 0.1, 0.09);
        break;
      case 'VICTORY':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
          this.playTone(f, f * 1.01, 0.28, 'triangle', 0.13, idx * 0.11);
        });
        break;
      case 'GAME_OVER':
        [293.66, 261.63, 220, 164.81].forEach((f, idx) => {
          this.playTone(f, f * 0.94, 0.26, 'sawtooth', 0.09, idx * 0.13);
        });
        break;
      default:
        break;
    }
  }
}
