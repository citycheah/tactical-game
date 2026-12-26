import type { GameEvent } from '../game/types';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  shape: 'CIRCLE' | 'SPARK' | 'RING';
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  text: string;
  color: string;
  scale: number;
}

export interface ProjectileBeam {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  life: number;
  maxLife: number;
  color: string;
  kind: 'RAM' | 'LASER' | 'HOOK' | 'MORTAR' | 'SHIELD';
}

/**
 * Manages visual "juice": trauma-based screen shake, brief hitstop freeze frames,
 * particle bursts, laser/mortar beams, and floating combat numbers/callouts.
 */
export class JuiceSystem {
  trauma = 0;
  hitstop = 0;
  particles: Particle[] = [];
  floatingTexts: FloatingText[] = [];
  beams: ProjectileBeam[] = [];

  reset(): void {
    this.trauma = 0;
    this.hitstop = 0;
    this.particles = [];
    this.floatingTexts = [];
    this.beams = [];
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  addHitstop(duration: number): void {
    this.hitstop = Math.max(this.hitstop, duration);
  }

  /** Updates FX timers. Returns scaled dt (0 during hitstop freeze). */
  update(rawDt: number): number {
    const dt = Math.min(rawDt, 0.05);
    this.trauma = Math.max(0, this.trauma - dt * 2.4);

    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      return 0;
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.shape === 'CIRCLE' || p.shape === 'SPARK') {
        p.vx *= Math.max(0, 1 - dt * 3.8);
        p.vy *= Math.max(0, 1 - dt * 3.8);
      } else {
        p.size += dt * 4.2;
      }
    }

    // Update floating text
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i]!;
      ft.life -= dt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      ft.y += ft.vy * dt;
      ft.vy *= Math.max(0, 1 - dt * 2.2);
    }

    // Update beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i]!;
      b.life -= dt;
      if (b.life <= 0) {
        this.beams.splice(i, 1);
      }
    }

    return dt;
  }

  getShakeOffset(time: number): { x: number; y: number } {
    const mag = this.trauma * this.trauma * 10;
    if (mag < 0.1) return { x: 0, y: 0 };
    return {
      x: Math.sin(time * 53.7) * mag + Math.cos(time * 89.3) * mag * 0.4,
      y: Math.cos(time * 61.1) * mag + Math.sin(time * 73.9) * mag * 0.4,
    };
  }

  spawnBurst(
    gx: number,
    gy: number,
    count: number,
    color: string,
    speed = 2.6,
    ring = false,
  ): void {
    if (ring) {
      this.particles.push({
        x: gx + 0.5,
        y: gy + 0.5,
        vx: 0,
        vy: 0,
        life: 0.34,
        maxLife: 0.34,
        size: 0.18,
        color,
        shape: 'RING',
      });
    }
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.6;
      const spd = speed * (0.45 + Math.random() * 0.75);
      this.particles.push({
        x: gx + 0.5,
        y: gy + 0.5,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        life: 0.25 + Math.random() * 0.25,
        maxLife: 0.5,
        size: 0.04 + Math.random() * 0.055,
        color,
        shape: i % 2 === 0 ? 'SPARK' : 'CIRCLE',
      });
    }
  }

  spawnText(
    gx: number,
    gy: number,
    text: string,
    color: string,
    scale = 1,
  ): void {
    this.floatingTexts.push({
      x: gx + 0.5 + (Math.random() - 0.5) * 0.18,
      y: gy + 0.28,
      vy: -1.15,
      life: 0.95,
      maxLife: 0.95,
      text,
      color,
      scale,
    });
  }

  handleEvent(ev: GameEvent): void {
    const x = ev.x ?? 3.5;
    const y = ev.y ?? 3.5;

    switch (ev.type) {
      case 'ABILITY_RAM':
        this.beams.push({
          fromX: x + 0.5,
          fromY: y + 0.5,
          toX: (ev.toX ?? x) + 0.5,
          toY: (ev.toY ?? y) + 0.5,
          life: 0.22,
          maxLife: 0.22,
          color: '#f59e0b',
          kind: 'RAM',
        });
        this.addTrauma(0.32);
        this.spawnBurst(ev.toX ?? x, ev.toY ?? y, 10, '#fbbf24', 2.4, true);
        break;

      case 'ABILITY_MORTAR':
        this.beams.push({
          fromX: x + 0.5,
          fromY: y + 0.5,
          toX: (ev.toX ?? x) + 0.5,
          toY: (ev.toY ?? y) + 0.5,
          life: 0.32,
          maxLife: 0.32,
          color: '#f97316',
          kind: 'MORTAR',
        });
        this.addTrauma(0.42);
        this.addHitstop(0.04);
        this.spawnBurst(ev.toX ?? x, ev.toY ?? y, 16, '#fb923c', 3.4, true);
        break;

      case 'ABILITY_HOOK':
        this.beams.push({
          fromX: x + 0.5,
          fromY: y + 0.5,
          toX: (ev.toX ?? x) + 0.5,
          toY: (ev.toY ?? y) + 0.5,
          life: 0.26,
          maxLife: 0.26,
          color: '#38bdf8',
          kind: 'HOOK',
        });
        this.addTrauma(0.2);
        this.spawnBurst(ev.toX ?? x, ev.toY ?? y, 8, '#7dd3fc', 2.0, false);
        break;

      case 'ABILITY_SHIELD':
        this.beams.push({
          fromX: x + 0.5,
          fromY: y + 0.5,
          toX: (ev.toX ?? x) + 0.5,
          toY: (ev.toY ?? y) + 0.5,
          life: 0.25,
          maxLife: 0.25,
          color: '#38bdf8',
          kind: 'SHIELD',
        });
        this.spawnBurst(ev.toX ?? x, ev.toY ?? y, 12, '#38bdf8', 2.0, true);
        break;

      case 'ENEMY_ATTACK':
        this.beams.push({
          fromX: x + 0.5,
          fromY: y + 0.5,
          toX: (ev.toX ?? x) + 0.5,
          toY: (ev.toY ?? y) + 0.5,
          life: 0.24,
          maxLife: 0.24,
          color: '#ef4444',
          kind: 'LASER',
        });
        this.addTrauma(ev.heavy ? 0.35 : 0.2);
        break;

      case 'HIT':
        this.spawnBurst(x, y, ev.heavy ? 12 : 7, ev.color ?? '#fbbf24', 2.6, Boolean(ev.heavy));
        if (ev.text) this.spawnText(x, y, ev.text, ev.color ?? '#fbbf24', ev.heavy ? 1.15 : 0.95);
        if (ev.heavy) {
          this.addHitstop(0.045);
          this.addTrauma(0.32);
        }
        break;

      case 'COLLISION':
        this.spawnBurst(x, y, 14, '#f59e0b', 3.2, true);
        this.addHitstop(0.055);
        this.addTrauma(0.45);
        if (ev.text) this.spawnText(x, y, ev.text, '#f59e0b', 1.15);
        break;

      case 'RING_OUT':
        this.spawnBurst(x, y, 18, '#fb923c', 3.8, true);
        this.addHitstop(0.06);
        this.addTrauma(0.5);
        this.spawnText(x, y, 'RING OUT!', '#f59e0b', 1.25);
        break;

      case 'CROSSFIRE':
        this.spawnBurst(x, y, 16, '#22c55e', 3.2, true);
        this.addHitstop(0.055);
        this.addTrauma(0.38);
        this.spawnText(x, y - 0.3, 'CROSSFIRE!', '#22c55e', 1.2);
        break;

      case 'HAZARD':
        this.spawnBurst(x, y, ev.heavy ? 16 : 9, '#f97316', 3.0, Boolean(ev.heavy));
        if (ev.heavy) {
          this.addTrauma(0.42);
          this.addHitstop(0.05);
        }
        if (ev.text) this.spawnText(x, y, ev.text, ev.color ?? '#f97316', 1.05);
        break;

      case 'SHIELD_BLOCK':
        this.spawnBurst(x, y, 10, '#38bdf8', 2.2, true);
        this.spawnText(x, y, ev.text ?? 'SHIELD!', '#38bdf8', 1.0);
        break;

      case 'HEAL':
        this.spawnBurst(x, y, 10, '#22c55e', 1.8, true);
        this.spawnText(x, y, ev.text ?? '+1 HP', '#22c55e', 1.05);
        break;

      case 'KILL':
        this.spawnBurst(x, y, 18, ev.color ?? '#fbbf24', 3.8, true);
        this.addHitstop(0.06);
        this.addTrauma(0.48);
        if (ev.text) this.spawnText(x, y - 0.15, ev.text, ev.color ?? '#22c55e', 1.2);
        break;

      case 'RELAY_HIT':
        this.spawnBurst(x, y, 16, '#ef4444', 3.4, true);
        this.addTrauma(0.55);
        this.addHitstop(0.065);
        this.spawnText(x, y, ev.text ?? 'GRID -1', '#ef4444', 1.2);
        break;

      case 'SPAWN':
        this.spawnBurst(x, y, 8, '#f87171', 1.8, true);
        if (ev.text) this.spawnText(x, y, ev.text, ev.color ?? '#f59e0b', 0.9);
        break;

      case 'CALLOUT':
        if (ev.text) this.spawnText(x, y, ev.text, ev.color ?? '#e2e8f0', 1.08);
        break;

      case 'SECTOR_CLEAR':
        this.addTrauma(0.2);
        this.spawnBurst(3.5, 3.5, 24, '#22c55e', 4.5, true);
        break;

      default:
        break;
    }
  }
}
