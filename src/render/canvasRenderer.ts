import {
  getAbilityByMode,
  getAbilityTargetTiles,
  getReachableTiles,
} from '../game/combat';
import {
  GRID_SIZE,
  type ActionPreview,
  type Direction,
  type GameState,
  type Tile,
  type Unit,
  type Vec2,
} from '../game/types';
import { JuiceSystem } from './juice';

export interface BoardMetrics {
  originX: number;
  originY: number;
  tileSize: number;
  boardPx: number;
}

const BIOME_TINTS: Readonly<
  Record<GameState['sector']['biome'], { deckA: string; deckB: string; rim: string }>
> = {
  OUTPOST: { deckA: '#182433', deckB: '#1c2a3b', rim: '#2d4158' },
  FOUNDRY: { deckA: '#221f22', deckB: '#282328', rim: '#473634' },
  CANYON: { deckA: '#1f262c', deckB: '#252e35', rim: '#3c4c55' },
  REACTOR: { deckA: '#14262e', deckB: '#182e38', rim: '#295161' },
  BRIDGE: { deckA: '#1c2430', deckB: '#222c3a', rim: '#36495f' },
  CITADEL: { deckA: '#1e1c24', deckB: '#26222d', rim: '#4b3b4a' },
};

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private metrics: BoardMetrics = { originX: 0, originY: 0, tileSize: 64, boardPx: 512 };
  private cssSize = 640;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
  }

  resize(containerWidth: number, containerHeight: number): void {
    const avail = Math.max(280, Math.min(containerWidth, containerHeight));
    const cssSize = Math.floor(avail);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.cssSize = cssSize;
    this.canvas.style.width = `${cssSize}px`;
    this.canvas.style.height = `${cssSize}px`;
    this.canvas.width = Math.round(cssSize * dpr);
    this.canvas.height = Math.round(cssSize * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = Math.floor(cssSize * 0.045);
    const boardPx = cssSize - pad * 2;
    const tileSize = boardPx / GRID_SIZE;
    this.metrics = {
      originX: pad,
      originY: pad,
      tileSize,
      boardPx,
    };
  }

  /** Converts a client mouse coordinate into a grid tile (x, y), or null if outside. */
  clientToGrid(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const gx = Math.floor((px - this.metrics.originX) / this.metrics.tileSize);
    const gy = Math.floor((py - this.metrics.originY) / this.metrics.tileSize);
    if (gx < 0 || gy < 0 || gx >= GRID_SIZE || gy >= GRID_SIZE) return null;
    return { x: gx, y: gy };
  }

  render(
    state: Readonly<GameState>,
    juice: JuiceSystem,
    preview: ActionPreview,
    selectedMech: Unit | null,
    tutorialHighlights: readonly Vec2[] = [],
  ): void {
    const ctx = this.ctx;
    const t = state.elapsedTime;
    const { originX, originY, tileSize, boardPx } = this.metrics;
    const shake = juice.getShakeOffset(t);
    const biome = BIOME_TINTS[state.sector.biome];

    // Background frame
    ctx.fillStyle = '#0c131c';
    ctx.fillRect(0, 0, this.cssSize, this.cssSize);

    ctx.save();
    ctx.translate(shake.x, shake.y);

    // Subtle platform chassis rim
    ctx.fillStyle = '#111a25';
    ctx.strokeStyle = biome.rim;
    ctx.lineWidth = 2;
    this.roundRect(originX - 8, originY - 8, boardPx + 16, boardPx + 20, 10);
    ctx.fill();
    ctx.stroke();

    // Coordinate labels along top and left edges
    ctx.fillStyle = '#5c728a';
    ctx.font = `600 ${Math.max(9, Math.floor(tileSize * 0.16))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < GRID_SIZE; i++) {
      ctx.fillText(String.fromCharCode(65 + i), originX + (i + 0.5) * tileSize, originY - 16);
      ctx.fillText(String(i + 1), originX - 16, originY + (i + 0.5) * tileSize);
    }

    // 1. Render 8x8 tiles (with subtle micro-labels on unoccupied special tiles)
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const tile = state.tiles[y]?.[x];
        if (!tile) continue;
        const occupied = state.units.some((u) => u.alive && u.x === x && u.y === y);
        this.drawTile(tile, x, y, tileSize, biome, t, !occupied);
      }
    }

    // 2. Render reachable / valid ability target highlights (when PLAYING & PLAYER_INPUT)
    if (state.phase === 'PLAYING' && state.turnSubPhase === 'PLAYER_INPUT' && selectedMech) {
      if (state.activeMode === 'MOVE' && !selectedMech.moved) {
        const reachable = getReachableTiles(state as GameState, selectedMech);
        for (const p of reachable) {
          this.drawTileOverlay(p.x, p.y, 'rgba(56, 189, 248, 0.18)', 'rgba(56, 189, 248, 0.55)');
        }
      } else if (state.activeMode !== 'MOVE' && !selectedMech.acted) {
        const ability = getAbilityByMode(selectedMech, state.activeMode);
        if (ability) {
          const targets = getAbilityTargetTiles(state as GameState, selectedMech, ability);
          for (const p of targets) {
            this.drawTileOverlay(p.x, p.y, 'rgba(245, 158, 11, 0.18)', 'rgba(245, 158, 11, 0.65)');
          }
        }
      }
    }

    // 2b. Gentle pulsing beacons on recommended guided tutorial tiles
    if (state.phase === 'PLAYING' && tutorialHighlights.length > 0) {
      const pulse = 0.55 + 0.45 * Math.sin(t * 5.2);
      const isMoveMode = state.activeMode === 'MOVE';
      const beaconColor = isMoveMode
        ? `rgba(125, 211, 252, ${pulse})`
        : `rgba(253, 224, 71, ${pulse})`;
      for (const h of tutorialHighlights) {
        const px = originX + h.x * tileSize + 4;
        const py = originY + h.y * tileSize + 4;
        const w = tileSize - 8;
        const hgt = tileSize - 8;
        const len = Math.max(7, tileSize * 0.2);
        ctx.save();
        ctx.strokeStyle = beaconColor;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(px, py + len);
        ctx.lineTo(px, py);
        ctx.lineTo(px + len, py);
        ctx.moveTo(px + w - len, py);
        ctx.lineTo(px + w, py);
        ctx.lineTo(px + w, py + len);
        ctx.moveTo(px + w, py + hgt - len);
        ctx.lineTo(px + w, py + hgt);
        ctx.lineTo(px + w - len, py + hgt);
        ctx.moveTo(px + len, py + hgt);
        ctx.lineTo(px, py + hgt);
        ctx.lineTo(px, py + hgt - len);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Render pending reinforcement drop pods
    for (const sp of state.pendingSpawns) {
      this.drawSpawnMarker(sp.x, sp.y, t);
    }

    // 4. Render enemy attack telegraphs (crimson stripes + directional chevrons)
    this.drawEnemyTelegraphs(state, t);

    // 5. Render hover/cursor preview highlights
    if (state.phase === 'PLAYING' && preview.valid) {
      const isMove = preview.mode === 'MOVE';
      const fill = isMove ? 'rgba(56, 189, 248, 0.30)' : 'rgba(245, 158, 11, 0.28)';
      const stroke = isMove ? '#38bdf8' : '#fbbf24';
      for (const tile of preview.affectedTiles) {
        this.drawTileOverlay(tile.x, tile.y, fill, stroke, 2);
      }
      if (preview.projectilePath && preview.projectilePath.length === 2) {
        const a = preview.projectilePath[0]!;
        const b = preview.projectilePath[1]!;
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
        ctx.lineWidth = Math.max(2, tileSize * 0.055);
        ctx.setLineDash([tileSize * 0.12, tileSize * 0.08]);
        ctx.beginPath();
        ctx.moveTo(originX + (a.x + 0.5) * tileSize, originY + (a.y + 0.5) * tileSize);
        ctx.lineTo(originX + (b.x + 0.5) * tileSize, originY + (b.y + 0.5) * tileSize);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 6. Render tactical cursor bracket
    if (state.phase === 'PLAYING') {
      this.drawCursor(state.cursor.x, state.cursor.y, t);
    }

    // 7. Render units sorted by visualY for crisp depth overlap
    const livingUnits = state.units
      .filter((u) => u.alive)
      .slice()
      .sort((a, b) => a.visualY - b.visualY);

    for (const unit of livingUnits) {
      const isSelected = state.phase === 'PLAYING' && selectedMech?.id === unit.id;
      this.drawUnit(unit, tileSize, t, isSelected);
    }

    // 8. Render preview push/pull arrows & badges on top of units
    if (state.phase === 'PLAYING' && preview.valid) {
      this.drawPreviewArrows(preview, tileSize);
      this.drawPreviewBadges(preview, tileSize);
    }

    // 9. Render beams, particles, and floating combat text
    this.drawBeams(juice, tileSize);
    this.drawParticles(juice, tileSize);
    this.drawFloatingTexts(juice, tileSize);

    ctx.restore();
  }

  private drawTile(
    tile: Tile,
    x: number,
    y: number,
    tileSize: number,
    biome: { deckA: string; deckB: string; rim: string },
    t: number,
    showLabel: boolean,
  ): void {
    const ctx = this.ctx;
    const px = this.metrics.originX + x * tileSize;
    const py = this.metrics.originY + y * tileSize;
    const gap = Math.max(1.5, tileSize * 0.03);
    const w = tileSize - gap * 2;
    const h = tileSize - gap * 2;
    const sx = px + gap;
    const sy = py + gap;

    if (tile.type === 'CHASM') {
      ctx.fillStyle = '#04070b';
      this.roundRect(sx, sy, w, h, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Recessed inner pit depth frame
      ctx.strokeStyle = 'rgba(71, 95, 122, 0.36)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(sx + w * 0.2, sy + h * 0.2, w * 0.6, h * 0.6);
      ctx.moveTo(sx + 4, sy + 4);
      ctx.lineTo(sx + w * 0.2, sy + h * 0.2);
      ctx.moveTo(sx + w - 4, sy + 4);
      ctx.lineTo(sx + w * 0.8, sy + h * 0.2);
      ctx.moveTo(sx + 4, sy + h - 4);
      ctx.lineTo(sx + w * 0.2, sy + h * 0.8);
      ctx.moveTo(sx + w - 4, sy + h - 4);
      ctx.lineTo(sx + w * 0.8, sy + h * 0.8);
      ctx.stroke();
      if (showLabel) {
        this.drawTileMicroLabel(px + tileSize * 0.5, py + tileSize * 0.5, 'PIT', 'rgba(251, 191, 36, 0.52)', tileSize);
      }
      return;
    }

    // Base deck plating
    const checker = (x + y) % 2 === 0;
    ctx.fillStyle = checker ? biome.deckA : biome.deckB;
    this.roundRect(sx, sy, w, h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle corner rivets on deck
    ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
    const r = Math.max(1, tileSize * 0.025);
    ctx.fillRect(sx + 4, sy + 4, r, r);
    ctx.fillRect(sx + w - 4 - r, sy + h - 4 - r, r, r);

    if (tile.type === 'WALL') {
      // Extruded bulkhead block
      const lift = tileSize * 0.14;
      ctx.fillStyle = '#202c3a';
      this.roundRect(sx, sy + lift * 0.3, w, h - lift * 0.3, 4);
      ctx.fill();

      ctx.fillStyle = '#33465c';
      this.roundRect(sx + 2, sy - lift * 0.45, w - 4, h - lift * 0.35, 4);
      ctx.fill();
      ctx.strokeStyle = '#536e8c';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Diagonal hazard rib
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx + 8, sy + h * 0.2);
      ctx.lineTo(sx + w - 8, sy + h * 0.2);
      ctx.moveTo(sx + 8, sy + h * 0.55);
      ctx.lineTo(sx + w - 8, sy + h * 0.55);
      ctx.stroke();
    } else if (tile.type === 'RELAY') {
      const pulse = 0.72 + Math.sin(t * 3 + tile.phase) * 0.28;
      // Pedestal
      ctx.fillStyle = '#182b27';
      this.roundRect(sx + 2, sy + 2, w - 4, h - 4, 5);
      ctx.fill();
      ctx.strokeStyle = tile.shielded ? '#38bdf8' : '#22c55e';
      ctx.lineWidth = tile.shielded ? 2.5 : 1.5;
      ctx.stroke();

      // Core tower
      const cx = px + tileSize * 0.5;
      const cy = py + tileSize * 0.44;
      ctx.fillStyle = tile.shielded ? 'rgba(56, 189, 248, 0.9)' : `rgba(34, 197, 94, ${pulse})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy - tileSize * 0.2);
      ctx.lineTo(cx + tileSize * 0.14, cy);
      ctx.lineTo(cx, cy + tileSize * 0.16);
      ctx.lineTo(cx - tileSize * 0.14, cy);
      ctx.closePath();
      ctx.fill();

      // Inner spark
      ctx.fillStyle = '#e7f8ee';
      ctx.beginPath();
      ctx.arc(cx, cy - 2, Math.max(2, tileSize * 0.045), 0, Math.PI * 2);
      ctx.fill();

      // Relay HP pips
      for (let i = 0; i < tile.maxHp; i++) {
        ctx.fillStyle = i < tile.hp ? '#4ade80' : '#233242';
        const pipW = tileSize * 0.18;
        ctx.fillRect(
          cx - (tile.maxHp * pipW + (tile.maxHp - 1) * 3) / 2 + i * (pipW + 3),
          py + tileSize * 0.7,
          pipW,
          Math.max(3, tileSize * 0.065),
        );
      }
      if (showLabel) {
        this.drawTileMicroLabel(cx, py + tileSize * 0.87, 'RELAY', 'rgba(134, 239, 172, 0.78)', tileSize);
      }
    } else if (tile.type === 'LAVA') {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.8 + tile.phase);
      ctx.fillStyle = '#3b150b';
      this.roundRect(sx + 1, sy + 1, w - 2, h - 2, 4);
      ctx.fill();

      ctx.strokeStyle = `rgba(249, 115, 22, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = Math.max(2, tileSize * 0.055);
      ctx.beginPath();
      ctx.moveTo(sx + w * 0.15, sy + h * 0.35);
      ctx.quadraticCurveTo(sx + w * 0.5, sy + h * (0.15 + pulse * 0.18), sx + w * 0.85, sy + h * 0.4);
      ctx.moveTo(sx + w * 0.2, sy + h * 0.72);
      ctx.quadraticCurveTo(sx + w * 0.55, sy + h * (0.58 - pulse * 0.12), sx + w * 0.82, sy + h * 0.75);
      ctx.stroke();
      if (showLabel) {
        this.drawTileMicroLabel(px + tileSize * 0.5, py + tileSize * 0.85, 'LAVA', 'rgba(253, 186, 116, 0.75)', tileSize);
      }
    } else if (tile.type === 'MINE') {
      const blink = Math.sin(t * 5.2 + tile.phase) > 0.2;
      const cx = px + tileSize * 0.5;
      const cy = py + tileSize * 0.44;
      ctx.fillStyle = '#2b1b1d';
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.23, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#991b1b';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = blink ? '#ef4444' : '#7f1d1d';
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.08, 0, Math.PI * 2);
      ctx.fill();

      // 4 mine prongs
      ctx.fillStyle = '#64748b';
      for (let i = 0; i < 4; i++) {
        const ang = (Math.PI / 2) * i + Math.PI / 4;
        ctx.beginPath();
        ctx.arc(
          cx + Math.cos(ang) * tileSize * 0.2,
          cy + Math.sin(ang) * tileSize * 0.2,
          Math.max(2, tileSize * 0.036),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      if (showLabel) {
        this.drawTileMicroLabel(cx, py + tileSize * 0.86, 'MINE', 'rgba(252, 165, 165, 0.78)', tileSize);
      }
    } else if (tile.type === 'REPAIR_PAD') {
      const cx = px + tileSize * 0.5;
      const cy = py + tileSize * 0.43;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
      this.roundRect(sx + 4, sy + 4, w - 8, h - 8, 5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#22c55e';
      const arm = tileSize * 0.22;
      const thick = tileSize * 0.075;
      ctx.fillRect(cx - arm / 2, cy - thick / 2, arm, thick);
      ctx.fillRect(cx - thick / 2, cy - arm / 2, thick, arm);
      if (showLabel) {
        this.drawTileMicroLabel(cx, py + tileSize * 0.84, '+1HP', 'rgba(134, 239, 172, 0.8)', tileSize);
      }
    }
  }

  private drawTileMicroLabel(
    cx: number,
    cy: number,
    text: string,
    color: string,
    tileSize: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `700 ${Math.max(8, Math.floor(tileSize * 0.14))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }

  private drawTileOverlay(
    x: number,
    y: number,
    fill: string,
    stroke: string,
    lineWidth = 1.5,
  ): void {
    const ctx = this.ctx;
    const s = this.metrics.tileSize;
    const px = this.metrics.originX + x * s + 3;
    const py = this.metrics.originY + y * s + 3;
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    this.roundRect(px, py, s - 6, s - 6, 4);
    ctx.fill();
    ctx.stroke();
  }

  private drawSpawnMarker(x: number, y: number, t: number): void {
    const ctx = this.ctx;
    const s = this.metrics.tileSize;
    const cx = this.metrics.originX + (x + 0.5) * s;
    const cy = this.metrics.originY + (y + 0.5) * s;
    const pulse = 0.65 + 0.35 * Math.sin(t * 6);

    ctx.save();
    ctx.strokeStyle = `rgba(248, 113, 113, ${pulse})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
    ctx.font = `700 ${Math.max(8, Math.floor(s * 0.17))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DROP', cx, cy);
    ctx.restore();
  }

  private drawEnemyTelegraphs(state: Readonly<GameState>, t: number): void {
    const ctx = this.ctx;
    const s = this.metrics.tileSize;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5.2);

    for (const enemy of state.units) {
      if (!enemy.alive || enemy.team !== 'ENEMY' || !enemy.intent) continue;
      const intent = enemy.intent;
      if (intent.tiles.length === 0) continue;

      // Hazard striped fill on threatened tiles
      for (const pos of intent.tiles) {
        const px = this.metrics.originX + pos.x * s + 3;
        const py = this.metrics.originY + pos.y * s + 3;
        const w = s - 6;
        const h = s - 6;

        ctx.save();
        ctx.beginPath();
        this.roundRect(px, py, w, h, 4);
        ctx.clip();

        ctx.fillStyle = `rgba(239, 68, 68, ${0.14 + pulse * 0.1})`;
        ctx.fillRect(px, py, w, h);

        ctx.strokeStyle = `rgba(239, 68, 68, ${0.28 + pulse * 0.18})`;
        ctx.lineWidth = 2;
        const step = Math.max(8, s * 0.22);
        const offset = (t * 22) % step;
        for (let i = -h; i < w + h; i += step) {
          ctx.beginPath();
          ctx.moveTo(px + i + offset, py);
          ctx.lineTo(px + i + offset - h, py + h);
          ctx.stroke();
        }
        ctx.restore();

        ctx.strokeStyle = `rgba(248, 113, 113, ${0.55 + pulse * 0.35})`;
        ctx.lineWidth = 1.5;
        this.roundRect(px, py, w, h, 4);
        ctx.stroke();

        // Corner damage glyph
        ctx.fillStyle = '#fca5a5';
        ctx.font = `700 ${Math.max(8, Math.floor(s * 0.16))}px monospace`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(`!${intent.damage}`, px + w - 3, py + 2);
      }

      // Draw crisp trajectory line from enemy origin
      const end = intent.tiles[intent.tiles.length - 1]!;
      const ax = this.metrics.originX + (enemy.visualX + 0.5) * s;
      const ay = this.metrics.originY + (enemy.visualY + 0.5) * s;
      const bx = this.metrics.originX + (end.x + 0.5) * s;
      const by = this.metrics.originY + (end.y + 0.5) * s;

      ctx.save();
      if (intent.kind === 'MORTAR') {
        ctx.strokeStyle = `rgba(251, 146, 60, ${0.55 + pulse * 0.3})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo((ax + bx) / 2, Math.min(ay, by) - s * 0.9, bx, by);
        ctx.stroke();
      } else {
        ctx.strokeStyle = `rgba(239, 68, 68, ${0.65 + pulse * 0.25})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawCursor(x: number, y: number, t: number): void {
    const ctx = this.ctx;
    const s = this.metrics.tileSize;
    const pad = 2 + Math.sin(t * 6) * 1.2;
    const px = this.metrics.originX + x * s + pad;
    const py = this.metrics.originY + y * s + pad;
    const w = s - pad * 2;
    const h = s - pad * 2;
    const len = s * 0.22;

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(px, py + len);
    ctx.lineTo(px, py);
    ctx.lineTo(px + len, py);
    // Top-right
    ctx.moveTo(px + w - len, py);
    ctx.lineTo(px + w, py);
    ctx.lineTo(px + w, py + len);
    // Bottom-right
    ctx.moveTo(px + w, py + h - len);
    ctx.lineTo(px + w, py + h);
    ctx.lineTo(px + w - len, py + h);
    // Bottom-left
    ctx.moveTo(px + len, py + h);
    ctx.lineTo(px, py + h);
    ctx.lineTo(px, py + h - len);
    ctx.stroke();
  }

  private drawUnit(unit: Unit, s: number, t: number, selected: boolean): void {
    const ctx = this.ctx;
    const cx = this.metrics.originX + (unit.visualX + 0.5) * s;
    const cy = this.metrics.originY + (unit.visualY + 0.5) * s;
    const bob = unit.flying ? Math.sin(t * 4.5 + unit.x) * s * 0.045 : 0;
    const dropScale = unit.spawnAnim < 1 ? 0.55 + unit.spawnAnim * 0.45 : 1;

    ctx.save();
    ctx.translate(cx, cy + bob);
    ctx.scale(dropScale, dropScale);

    // Selection halo
    if (selected) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, s * 0.06, s * 0.4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.28 - bob * 0.6, s * 0.3, s * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Facing rotation indicator offset
    const f = this.facingOffset(unit.facing, s * 0.06);

    const flash = unit.hitFlash > 0;

    if (unit.team === 'PLAYER') {
      const dim = unit.acted ? 0.72 : 1;
      ctx.globalAlpha = dim;
      if (unit.mechKind === 'VANGUARD') {
        // Heavy tracked shield-brawler
        ctx.fillStyle = flash ? '#fff' : '#0c4a6e';
        this.roundRect(-s * 0.29, -s * 0.2, s * 0.58, s * 0.44, 6);
        ctx.fill();
        ctx.fillStyle = flash ? '#fff' : '#38bdf8';
        this.roundRect(-s * 0.22, -s * 0.28, s * 0.44, s * 0.34, 5);
        ctx.fill();
        // Cockpit visor
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-s * 0.12 + f.x, -s * 0.18 + f.y, s * 0.24, s * 0.1);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillRect(-s * 0.09 + f.x, -s * 0.16 + f.y, s * 0.18, s * 0.05);
        // Heavy Ram Cannon barrel
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(f.x * 2.2 - s * 0.06, f.y * 2.2 - s * 0.08, s * 0.22, s * 0.12);
      } else {
        // Agile twin-mortar Tempest mech
        ctx.fillStyle = flash ? '#fff' : '#1e3a5f';
        ctx.fillRect(-s * 0.22, s * 0.08, s * 0.14, s * 0.2);
        ctx.fillRect(s * 0.08, s * 0.08, s * 0.14, s * 0.2);
        ctx.fillStyle = flash ? '#fff' : '#0284c7';
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.34);
        ctx.lineTo(s * 0.26, -s * 0.05);
        ctx.lineTo(s * 0.18, s * 0.18);
        ctx.lineTo(-s * 0.18, s * 0.18);
        ctx.lineTo(-s * 0.26, -s * 0.05);
        ctx.closePath();
        ctx.fill();
        // Shoulder mortar tube
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(-s * 0.2, -s * 0.16, s * 0.09, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#7dd3fc';
        ctx.fillRect(-s * 0.08 + f.x, -s * 0.14 + f.y, s * 0.16, s * 0.08);
      }
      ctx.globalAlpha = 1;
    } else {
      // Distinct enemy silhouettes
      switch (unit.enemyKind) {
        case 'STALKER':
          ctx.fillStyle = flash ? '#fff' : '#b91c1c';
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.28);
          ctx.lineTo(s * 0.26, 0);
          ctx.lineTo(s * 0.16, s * 0.24);
          ctx.lineTo(-s * 0.16, s * 0.24);
          ctx.lineTo(-s * 0.26, 0);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#fde047';
          ctx.fillRect(-s * 0.1 + f.x, -s * 0.08 + f.y, s * 0.07, s * 0.07);
          ctx.fillRect(s * 0.03 + f.x, -s * 0.08 + f.y, s * 0.07, s * 0.07);
          break;
        case 'SHOOTER':
          ctx.fillStyle = flash ? '#fff' : '#9a3412';
          this.roundRect(-s * 0.22, -s * 0.2, s * 0.44, s * 0.38, 4);
          ctx.fill();
          ctx.fillStyle = '#fb923c';
          ctx.fillRect(-s * 0.28, -s * 0.05, s * 0.56, s * 0.1);
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(f.x * 1.4, f.y * 1.4, s * 0.08, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'ARTILLERY':
          ctx.fillStyle = flash ? '#fff' : '#7f1d1d';
          ctx.beginPath();
          ctx.arc(0, s * 0.02, s * 0.27, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.arc(0, -s * 0.06, s * 0.13, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#fca5a5';
          ctx.lineWidth = 2;
          ctx.stroke();
          break;
        case 'WASP':
          ctx.fillStyle = flash ? '#fff' : 'rgba(251, 191, 36, 0.35)';
          ctx.beginPath();
          ctx.ellipse(-s * 0.22, -s * 0.12, s * 0.14, s * 0.07, -0.5, 0, Math.PI * 2);
          ctx.ellipse(s * 0.22, -s * 0.12, s * 0.14, s * 0.07, 0.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = flash ? '#fff' : '#d97706';
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.24);
          ctx.lineTo(s * 0.18, s * 0.04);
          ctx.lineTo(0, s * 0.24);
          ctx.lineTo(-s * 0.18, s * 0.04);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#18181b';
          ctx.fillRect(-s * 0.1, -s * 0.04, s * 0.2, s * 0.06);
          break;
        case 'MINI_BOSS':
        case 'BOSS': {
          const isOmega = unit.enemyKind === 'BOSS';
          ctx.fillStyle = flash ? '#fff' : isOmega ? '#450a0a' : '#7c2d12';
          this.roundRect(-s * 0.34, -s * 0.32, s * 0.68, s * 0.58, 7);
          ctx.fill();
          ctx.strokeStyle = isOmega ? '#ef4444' : '#f97316';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = isOmega ? '#ef4444' : '#fb923c';
          ctx.fillRect(-s * 0.22, -s * 0.14, s * 0.44, s * 0.12);
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(-s * 0.12 + f.x, -s * 0.12 + f.y, s * 0.24, s * 0.07);
          break;
        }
      }
    }

    // Energy Shield hex dome
    if (unit.shielded) {
      ctx.strokeStyle = '#38bdf8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 3) * i - Math.PI / 6;
        const hx = Math.cos(ang) * s * 0.39;
        const hy = Math.sin(ang) * s * 0.39;
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Compact HP bar/pips directly beneath unit
    const pipCount = unit.maxHp;
    const maxW = s * 0.72;
    if (pipCount <= 6) {
      const gap = 2;
      const pw = Math.max(4, Math.min(s * 0.12, (maxW - gap * (pipCount - 1)) / pipCount));
      const totalW = pw * pipCount + gap * (pipCount - 1);
      for (let i = 0; i < pipCount; i++) {
        ctx.fillStyle =
          i < unit.hp ? (unit.team === 'PLAYER' ? '#38bdf8' : '#ef4444') : '#1e293b';
        ctx.fillRect(-totalW / 2 + i * (pw + gap), s * 0.31, pw, Math.max(4, s * 0.075));
      }
    } else {
      // Smooth segmented bar for high-HP bosses
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-maxW / 2, s * 0.31, maxW, Math.max(6, s * 0.095));
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-maxW / 2, s * 0.31, maxW * (unit.hp / unit.maxHp), Math.max(6, s * 0.095));
    }

    ctx.restore();
  }

  private drawPreviewArrows(preview: ActionPreview, s: number): void {
    const ctx = this.ctx;
    for (const arrow of preview.arrows) {
      const fx = this.metrics.originX + (arrow.fromX + 0.5) * s;
      const fy = this.metrics.originY + (arrow.fromY + 0.5) * s;
      const tx = this.metrics.originX + (arrow.toX + 0.5) * s;
      const ty = this.metrics.originY + (arrow.toY + 0.5) * s;
      const color = arrow.kind === 'CHASM' ? '#ef4444' : arrow.kind === 'WINCH' ? '#38bdf8' : '#fbbf24';

      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(2.5, s * 0.06);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      const ang = Math.atan2(ty - fy, tx - fx);
      const head = s * 0.16;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - head * Math.cos(ang - 0.5), ty - head * Math.sin(ang - 0.5));
      ctx.lineTo(tx - head * Math.cos(ang + 0.5), ty - head * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPreviewBadges(preview: ActionPreview, s: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `800 ${Math.max(10, Math.floor(s * 0.19))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of preview.badges) {
      const cx = this.metrics.originX + (b.x + 0.5) * s;
      const cy = this.metrics.originY + (b.y + 0.12) * s;
      const tw = ctx.measureText(b.text).width + 8;
      ctx.fillStyle = 'rgba(11, 16, 22, 0.9)';
      this.roundRect(cx - tw / 2, cy - 9, tw, 18, 4);
      ctx.fill();
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, cx, cy);
    }
    ctx.restore();
  }

  private drawBeams(juice: JuiceSystem, s: number): void {
    const ctx = this.ctx;
    for (const b of juice.beams) {
      const alpha = Math.max(0, b.life / b.maxLife);
      const fx = this.metrics.originX + b.fromX * s;
      const fy = this.metrics.originY + b.fromY * s;
      const tx = this.metrics.originX + b.toX * s;
      const ty = this.metrics.originY + b.toY * s;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.kind === 'RAM' || b.kind === 'LASER' ? Math.max(4, s * 0.11) : Math.max(2.5, s * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (b.kind === 'MORTAR') {
        ctx.moveTo(fx, fy);
        ctx.quadraticCurveTo((fx + tx) / 2, Math.min(fy, ty) - s * 1.15, tx, ty);
      } else {
        ctx.moveTo(fx, fy);
        ctx.lineTo(tx, ty);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(juice: JuiceSystem, s: number): void {
    const ctx = this.ctx;
    for (const p of juice.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      const px = this.metrics.originX + p.x * s;
      const py = this.metrics.originY + p.y * s;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.shape === 'RING') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, p.size * s, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawFloatingTexts(juice: JuiceSystem, s: number): void {
    const ctx = this.ctx;
    for (const ft of juice.floatingTexts) {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      const px = this.metrics.originX + ft.x * s;
      const py = this.metrics.originY + ft.y * s;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${Math.round(Math.max(12, s * 0.24) * ft.scale)}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 14, 20, 0.92)';
      ctx.strokeText(ft.text, px, py);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, px, py);
      ctx.restore();
    }
  }

  private facingOffset(dir: Direction, mag: number): { x: number; y: number } {
    switch (dir) {
      case 'UP':
        return { x: 0, y: -mag };
      case 'DOWN':
        return { x: 0, y: mag };
      case 'LEFT':
        return { x: -mag, y: 0 };
      case 'RIGHT':
        return { x: mag, y: 0 };
    }
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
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
}
