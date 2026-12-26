import { ENEMY_ARCHETYPES } from './sectors';
import {
  DIR_DELTA,
  DIRECTIONS,
  GRID_SIZE,
  type AbilityId,
  type ActionMode,
  type ActionPreview,
  type Direction,
  type GameEvent,
  type GameState,
  type PreviewArrow,
  type PreviewBadge,
  type TelegraphIntent,
  type Tile,
  type Unit,
  type Vec2,
} from './types';
import { hasUpgrade } from './upgrades';

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < GRID_SIZE && y < GRID_SIZE;
}

export function manhattan(a: Vec2, b: Vec2): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function getTile(state: GameState, x: number, y: number): Tile | null {
  if (!inBounds(x, y)) return null;
  return state.tiles[y]?.[x] ?? null;
}

export function getUnitAt(state: GameState, x: number, y: number): Unit | null {
  for (const u of state.units) {
    if (u.alive && u.x === x && u.y === y) return u;
  }
  return null;
}

export function getUnitById(state: GameState, id: string | null): Unit | null {
  if (!id) return null;
  return state.units.find((u) => u.id === id) ?? null;
}

export function isSolidTile(tile: Tile | null): boolean {
  if (!tile) return true;
  return tile.type === 'WALL' || tile.type === 'RELAY';
}

export function dirBetween(from: Vec2, to: Vec2): Direction | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  if (dx === 0) return dy < 0 ? 'UP' : 'DOWN';
  if (dy === 0) return dx < 0 ? 'LEFT' : 'RIGHT';
  return null;
}

export function facingToward(from: Vec2, to: Vec2): Direction {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'RIGHT' : 'LEFT';
  }
  return dy >= 0 ? 'DOWN' : 'UP';
}

export function oppositeDir(dir: Direction): Direction {
  switch (dir) {
    case 'UP':
      return 'DOWN';
    case 'DOWN':
      return 'UP';
    case 'LEFT':
      return 'RIGHT';
    case 'RIGHT':
      return 'LEFT';
  }
}

export function perpendicularDirs(dir: Direction): [Direction, Direction] {
  if (dir === 'UP' || dir === 'DOWN') return ['LEFT', 'RIGHT'];
  return ['UP', 'DOWN'];
}

/** Shifts non-locked directional enemy telegraph tiles when the enemy moves or is displaced. */
export function shiftIntentTiles(
  state: GameState,
  unit: Unit,
  oldX: number,
  oldY: number,
): void {
  const intent = unit.intent;
  if (!intent) return;
  if (intent.kind === 'MORTAR') {
    // Artillery shells stay locked onto the ground coordinates!
    return;
  }
  const dx = unit.x - oldX;
  const dy = unit.y - oldY;
  intent.origin = { x: unit.x, y: unit.y };

  if (intent.kind === 'LASER' || intent.kind === 'DUAL_BEAM') {
    recomputeLineIntent(state, unit, intent);
    return;
  }

  const shifted: Vec2[] = [];
  for (const t of intent.tiles) {
    const nx = t.x + dx;
    const ny = t.y + dy;
    if (inBounds(nx, ny)) {
      shifted.push({ x: nx, y: ny });
    }
  }
  intent.tiles = shifted;
}

export function recomputeLineIntent(
  state: GameState,
  unit: Unit,
  intent: TelegraphIntent,
): void {
  const dirs: Direction[] =
    intent.kind === 'DUAL_BEAM'
      ? [intent.direction, oppositeDir(intent.direction)]
      : [intent.direction];
  const tiles: Vec2[] = [];
  for (const d of dirs) {
    const delta = DIR_DELTA[d];
    let cx = unit.x + delta.x;
    let cy = unit.y + delta.y;
    while (inBounds(cx, cy)) {
      tiles.push({ x: cx, y: cy });
      const tile = getTile(state, cx, cy);
      if (isSolidTile(tile) || getUnitAt(state, cx, cy)) {
        break;
      }
      cx += delta.x;
      cy += delta.y;
    }
  }
  intent.origin = { x: unit.x, y: unit.y };
  intent.tiles = tiles;
}

/**
 * Computes all reachable movement tiles for a unit using BFS.
 * Respects walls, relays, chasms (for non-flying units), and opposing units.
 * Units may pass through allies but cannot stop on occupied tiles.
 */
export function getReachableTiles(state: GameState, unit: Unit): Vec2[] {
  if (!unit.alive || unit.moveRange <= 0) return [];
  const startKey = `${unit.x},${unit.y}`;
  const visited = new Map<string, number>();
  visited.set(startKey, 0);
  const queue: Array<{ x: number; y: number; dist: number }> = [
    { x: unit.x, y: unit.y, dist: 0 },
  ];
  const result: Vec2[] = [];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.dist >= unit.moveRange) continue;

    for (const dir of DIRECTIONS) {
      const delta = DIR_DELTA[dir];
      const nx = curr.x + delta.x;
      const ny = curr.y + delta.y;
      if (!inBounds(nx, ny)) continue;
      const tile = getTile(state, nx, ny);
      if (!tile) continue;
      if (!unit.flying) {
        if (tile.type === 'WALL' || tile.type === 'RELAY' || tile.type === 'CHASM') {
          continue;
        }
      } else if (tile.type === 'WALL' || tile.type === 'RELAY') {
        continue;
      }
      const occupant = getUnitAt(state, nx, ny);
      if (occupant && occupant.team !== unit.team) continue;

      const nextDist = curr.dist + 1;
      const key = `${nx},${ny}`;
      const prev = visited.get(key);
      if (prev !== undefined && prev <= nextDist) continue;
      visited.set(key, nextDist);
      queue.push({ x: nx, y: ny, dist: nextDist });

      if (!occupant) {
        result.push({ x: nx, y: ny });
      }
    }
  }

  return result;
}

/** Returns valid target tiles for a mech ability. */
export function getAbilityTargetTiles(
  state: GameState,
  mech: Unit,
  ability: AbilityId,
): Vec2[] {
  const targets: Vec2[] = [];
  if (!mech.alive) return targets;

  switch (ability) {
    case 'RAM_CANNON': {
      for (const dir of DIRECTIONS) {
        const delta = DIR_DELTA[dir];
        for (let step = 1; step <= 4; step++) {
          const tx = mech.x + delta.x * step;
          const ty = mech.y + delta.y * step;
          if (!inBounds(tx, ty)) break;
          targets.push({ x: tx, y: ty });
          const tile = getTile(state, tx, ty);
          if (isSolidTile(tile) || getUnitAt(state, tx, ty)) break;
        }
      }
      break;
    }
    case 'FLUX_SHIELD': {
      for (let y = 0; y < GRID_SIZE; y++) {
        for (let x = 0; x < GRID_SIZE; x++) {
          if (manhattan(mech, { x, y }) > 2) continue;
          const unit = getUnitAt(state, x, y);
          const tile = getTile(state, x, y);
          if ((unit && unit.team === 'PLAYER') || (tile && tile.type === 'RELAY' && tile.hp > 0)) {
            targets.push({ x, y });
          }
        }
      }
      break;
    }
    case 'ARC_MORTAR': {
      for (let y = 0; y < GRID_SIZE; y++) {
        for (let x = 0; x < GRID_SIZE; x++) {
          const d = manhattan(mech, { x, y });
          if (d >= 2 && d <= 5) {
            targets.push({ x, y });
          }
        }
      }
      break;
    }
    case 'MAG_HOOK': {
      for (const dir of DIRECTIONS) {
        const delta = DIR_DELTA[dir];
        for (let step = 1; step <= 5; step++) {
          const tx = mech.x + delta.x * step;
          const ty = mech.y + delta.y * step;
          if (!inBounds(tx, ty)) break;
          targets.push({ x: tx, y: ty });
          const tile = getTile(state, tx, ty);
          if (isSolidTile(tile) || getUnitAt(state, tx, ty)) break;
        }
      }
      break;
    }
  }
  return targets;
}

export function getAbilityByMode(mech: Unit, mode: ActionMode): AbilityId | null {
  if (mode === 'PRIMARY') return mech.primaryAbility ?? null;
  if (mode === 'SECONDARY') return mech.secondaryAbility ?? null;
  return null;
}

/** Damages a RELAY tile, updating Grid Power and stats. */
export function damageRelay(
  state: GameState,
  tile: Tile,
  amount: number,
  events: GameEvent[],
  sourceLabel?: string,
): void {
  if (tile.type !== 'RELAY' || tile.hp <= 0 || amount <= 0) return;

  if (tile.shielded) {
    tile.shielded = false;
    state.stats.damagePrevented += amount;
    events.push({
      type: 'SHIELD_BLOCK',
      x: tile.x,
      y: tile.y,
      text: 'RELAY SHIELD',
      color: '#38bdf8',
    });
    return;
  }

  const dmg = Math.min(tile.hp, amount);
  tile.hp -= dmg;
  state.gridPower = Math.max(0, state.gridPower - 1);
  state.sectorDamagedGrid = true;
  events.push({
    type: 'RELAY_HIT',
    x: tile.x,
    y: tile.y,
    value: dmg,
    text: sourceLabel ?? 'GRID -1',
    color: '#ef4444',
    heavy: true,
  });

  if (tile.hp <= 0) {
    tile.type = 'FLOOR';
    state.stats.relaysLost += 1;
    events.push({
      type: 'CALLOUT',
      x: tile.x,
      y: tile.y,
      text: 'RELAY LOST',
      color: '#f97316',
      heavy: true,
    });
  }
}

export interface DamageContext {
  sourceTeam?: 'PLAYER' | 'ENEMY' | 'HAZARD';
  actorMech?: Unit | null;
  isCollision?: boolean;
  isCrossfire?: boolean;
  isRingOut?: boolean;
  suppressReactive?: boolean;
  label?: string;
}

/** Applies damage to a unit, handling shields, Reactive Aegis, scoring, and Momentum Surge. */
export function damageUnit(
  state: GameState,
  target: Unit,
  amount: number,
  events: GameEvent[],
  ctx: DamageContext = {},
): boolean {
  if (!target.alive || amount <= 0) return false;

  if (target.shielded && !ctx.isRingOut) {
    target.shielded = false;
    state.stats.damagePrevented += amount;
    events.push({
      type: 'SHIELD_BLOCK',
      x: target.x,
      y: target.y,
      text: 'SHIELDED!',
      color: '#38bdf8',
      unitId: target.id,
    });

    // Reactive Aegis explodes outward when a player mech's shield breaks
    if (
      target.team === 'PLAYER' &&
      hasUpgrade(state, 'REACTIVE_AEGIS') &&
      !ctx.suppressReactive
    ) {
      events.push({
        type: 'CALLOUT',
        x: target.x,
        y: target.y,
        text: 'AEGIS BLAST',
        color: '#f59e0b',
        heavy: true,
      });
      for (const dir of DIRECTIONS) {
        const delta = DIR_DELTA[dir];
        const adj = getUnitAt(state, target.x + delta.x, target.y + delta.y);
        if (adj && adj.team === 'ENEMY') {
          damageUnit(state, adj, 1, events, {
            sourceTeam: 'PLAYER',
            actorMech: target,
            suppressReactive: true,
          });
          if (adj.alive) {
            pushUnit(state, adj, dir, 1, events, {
              sourceTeam: 'PLAYER',
              actorMech: target,
            });
          }
        }
      }
    }
    return false;
  }

  target.hp = Math.max(0, target.hp - amount);
  target.hitFlash = 0.22;

  const isFatal = target.hp <= 0;
  if (ctx.isRingOut) {
    events.push({
      type: 'RING_OUT',
      x: target.x,
      y: target.y,
      value: amount,
      text: 'RING OUT!',
      color: '#f59e0b',
      heavy: true,
      unitId: target.id,
    });
  } else {
    events.push({
      type: 'HIT',
      x: target.x,
      y: target.y,
      value: amount,
      text: ctx.label ?? `-${amount}`,
      color: target.team === 'PLAYER' ? '#ef4444' : '#fbbf24',
      heavy: isFatal || amount >= 2 || Boolean(ctx.isCollision) || Boolean(ctx.isCrossfire),
      unitId: target.id,
    });
  }

  if (ctx.isCrossfire && target.team === 'ENEMY') {
    events.push({
      type: 'CROSSFIRE',
      x: target.x,
      y: target.y,
      text: 'CROSSFIRE!',
      color: '#22c55e',
      heavy: true,
    });
  }

  if (isFatal) {
    target.alive = false;
    target.intent = null;

    if (target.team === 'ENEMY' && target.enemyKind) {
      const arch = ENEMY_ARCHETYPES[target.enemyKind];
      state.stats.enemiesDefeated += 1;
      let bonus = 0;
      if (ctx.isCollision) {
        state.stats.collisionKills += 1;
        bonus += 40;
      }
      if (ctx.isRingOut) {
        state.stats.ringOutKills += 1;
        bonus += 60;
      }
      if (ctx.isCrossfire) {
        state.stats.crossfireKills += 1;
        bonus += 80;
      }
      const gained = arch.scoreValue + bonus;
      state.stats.score += gained;
      events.push({
        type: 'KILL',
        x: target.x,
        y: target.y,
        value: gained,
        text: `+${gained}`,
        color: '#22c55e',
        heavy: true,
        unitId: target.id,
      });

      // Momentum Surge refunds movement once per mech turn on kill
      if (
        ctx.actorMech &&
        ctx.actorMech.alive &&
        !ctx.actorMech.momentumUsed &&
        hasUpgrade(state, 'MOMENTUM_SURGE')
      ) {
        ctx.actorMech.moved = false;
        ctx.actorMech.momentumUsed = true;
        events.push({
          type: 'CALLOUT',
          x: ctx.actorMech.x,
          y: ctx.actorMech.y,
          text: 'MOMENTUM!',
          color: '#38bdf8',
        });
      }
    } else if (target.team === 'PLAYER') {
      events.push({
        type: 'KILL',
        x: target.x,
        y: target.y,
        text: 'MECH DOWN',
        color: '#ef4444',
        heavy: true,
        unitId: target.id,
      });
    }
    return true;
  }

  return false;
}

/** Handles entering hazard/repair tiles during movement or knockback. */
export function triggerTileEffect(
  state: GameState,
  unit: Unit,
  events: GameEvent[],
  ctx: DamageContext = {},
): void {
  if (!unit.alive) return;
  const tile = getTile(state, unit.x, unit.y);
  if (!tile) return;

  if (tile.type === 'LAVA' && !unit.flying) {
    events.push({
      type: 'HAZARD',
      x: unit.x,
      y: unit.y,
      text: 'BURN -1',
      color: '#f97316',
    });
    damageUnit(state, unit, 1, events, { ...ctx, label: 'BURN -1' });
  } else if (tile.type === 'MINE' && !unit.flying) {
    tile.type = 'FLOOR';
    events.push({
      type: 'HAZARD',
      x: unit.x,
      y: unit.y,
      text: 'MINE BOOM!',
      color: '#ef4444',
      heavy: true,
    });
    damageUnit(state, unit, 2, events, {
      ...ctx,
      isCollision: false,
      label: 'MINE -2',
    });
  } else if (tile.type === 'REPAIR_PAD' && unit.team === 'PLAYER' && unit.hp < unit.maxHp) {
    tile.type = 'FLOOR';
    unit.hp = Math.min(unit.maxHp, unit.hp + 1);
    events.push({
      type: 'HEAL',
      x: unit.x,
      y: unit.y,
      value: 1,
      text: 'REPAIR +1',
      color: '#22c55e',
    });
  }
}

/**
 * Pushes a unit `distance` tiles in `dir`.
 * Handles wall/unit/relay slam damage, chasm ring-outs, lava/mines, and telegraph shifts.
 */
export function pushUnit(
  state: GameState,
  unit: Unit,
  dir: Direction,
  distance: number,
  events: GameEvent[],
  ctx: DamageContext = {},
): { movedTiles: number; collided: boolean; ringOut: boolean } {
  if (!unit.alive || distance <= 0) {
    return { movedTiles: 0, collided: false, ringOut: false };
  }

  const delta = DIR_DELTA[dir];
  const collisionBonus = hasUpgrade(state, 'KINETIC_OVERDRIVE') ? 1 : 0;
  const slamDmg = 1 + collisionBonus;
  let movedTiles = 0;

  for (let step = 0; step < distance; step++) {
    if (!unit.alive) break;
    const nx = unit.x + delta.x;
    const ny = unit.y + delta.y;

    if (!inBounds(nx, ny)) {
      // Grid edge acts as steel bulkhead — deals slam damage!
      events.push({
        type: 'COLLISION',
        x: unit.x,
        y: unit.y,
        text: `SLAM -${slamDmg}`,
        color: '#f59e0b',
        heavy: true,
      });
      damageUnit(state, unit, slamDmg, events, {
        ...ctx,
        isCollision: true,
        label: `SLAM -${slamDmg}`,
      });
      return { movedTiles, collided: true, ringOut: false };
    }

    const nextTile = getTile(state, nx, ny)!;
    const blocker = getUnitAt(state, nx, ny);

    if (blocker) {
      events.push({
        type: 'COLLISION',
        x: nx,
        y: ny,
        text: `SLAM -${slamDmg}`,
        color: '#f59e0b',
        heavy: true,
      });
      damageUnit(state, unit, slamDmg, events, {
        ...ctx,
        isCollision: true,
        label: `SLAM -${slamDmg}`,
      });
      damageUnit(state, blocker, slamDmg, events, {
        ...ctx,
        isCollision: true,
        label: `SLAM -${slamDmg}`,
      });
      return { movedTiles, collided: true, ringOut: false };
    }

    if (nextTile.type === 'WALL') {
      events.push({
        type: 'COLLISION',
        x: unit.x,
        y: unit.y,
        text: `SLAM -${slamDmg}`,
        color: '#f59e0b',
        heavy: true,
      });
      damageUnit(state, unit, slamDmg, events, {
        ...ctx,
        isCollision: true,
        label: `SLAM -${slamDmg}`,
      });
      return { movedTiles, collided: true, ringOut: false };
    }

    if (nextTile.type === 'RELAY') {
      events.push({
        type: 'COLLISION',
        x: nx,
        y: ny,
        text: `SLAM -${slamDmg}`,
        color: '#f59e0b',
        heavy: true,
      });
      damageUnit(state, unit, slamDmg, events, {
        ...ctx,
        isCollision: true,
        label: `SLAM -${slamDmg}`,
      });
      damageRelay(state, nextTile, 1, events, 'SLAM -1');
      return { movedTiles, collided: true, ringOut: false };
    }

    // Move one tile
    const oldX = unit.x;
    const oldY = unit.y;
    unit.x = nx;
    unit.y = ny;
    movedTiles += 1;

    if (nextTile.type === 'CHASM' && !unit.flying) {
      if (unit.team === 'ENEMY') {
        damageUnit(state, unit, unit.hp, events, {
          ...ctx,
          isRingOut: true,
          label: 'RING OUT!',
        });
        return { movedTiles, collided: false, ringOut: true };
      } else {
        // Player Mech emergency thrusters: take 1 dmg and bounce back to safe tile
        unit.x = oldX;
        unit.y = oldY;
        events.push({
          type: 'CALLOUT',
          x: oldX,
          y: oldY,
          text: 'THRUSTERS!',
          color: '#38bdf8',
        });
        damageUnit(state, unit, 1, events, {
          ...ctx,
          label: 'FALL -1',
        });
        return { movedTiles: movedTiles - 1, collided: true, ringOut: false };
      }
    }

    shiftIntentTiles(state, unit, oldX, oldY);
    triggerTileEffect(state, unit, events, ctx);
  }

  return { movedTiles, collided: false, ringOut: false };
}

/** Pulls a target unit along the line back toward the caster. */
export function pullUnitToward(
  state: GameState,
  target: Unit,
  caster: Unit,
  events: GameEvent[],
  ctx: DamageContext = {},
): { movedTiles: number; ringOut: boolean } {
  const dirToCaster = dirBetween(target, caster);
  if (!dirToCaster) return { movedTiles: 0, ringOut: false };
  const dist = Math.max(0, manhattan(target, caster) - 1);
  if (dist === 0) return { movedTiles: 0, ringOut: false };

  const delta = DIR_DELTA[dirToCaster];
  let movedTiles = 0;

  for (let i = 0; i < dist; i++) {
    if (!target.alive) break;
    const nx = target.x + delta.x;
    const ny = target.y + delta.y;
    const tile = getTile(state, nx, ny);
    if (!tile || isSolidTile(tile) || getUnitAt(state, nx, ny)) {
      break;
    }
    const oldX = target.x;
    const oldY = target.y;
    target.x = nx;
    target.y = ny;
    movedTiles += 1;

    if (tile.type === 'CHASM' && !target.flying) {
      if (target.team === 'ENEMY') {
        damageUnit(state, target, target.hp, events, {
          ...ctx,
          isRingOut: true,
        });
        return { movedTiles, ringOut: true };
      } else {
        target.x = oldX;
        target.y = oldY;
        damageUnit(state, target, 1, events, { ...ctx, label: 'FALL -1' });
        return { movedTiles: movedTiles - 1, ringOut: false };
      }
    }

    shiftIntentTiles(state, target, oldX, oldY);
    triggerTileEffect(state, target, events, ctx);
  }

  return { movedTiles, ringOut: false };
}

export function executeAbility(
  state: GameState,
  mech: Unit,
  ability: AbilityId,
  tx: number,
  ty: number,
  events: GameEvent[],
): boolean {
  const validTargets = getAbilityTargetTiles(state, mech, ability);
  if (!validTargets.some((t) => t.x === tx && t.y === ty)) return false;

  const pushDist = hasUpgrade(state, 'PHASE_CAPACITOR') ? 2 : 1;
  const primaryBonus = hasUpgrade(state, 'HIGH_YIELD_SHELLS') ? 1 : 0;
  const ctx: DamageContext = { sourceTeam: 'PLAYER', actorMech: mech };

  mech.facing = facingToward(mech, { x: tx, y: ty });

  switch (ability) {
    case 'RAM_CANNON': {
      const dir = dirBetween(mech, { x: tx, y: ty });
      if (!dir) return false;
      const delta = DIR_DELTA[dir];
      let hitX = mech.x;
      let hitY = mech.y;
      let hitUnit: Unit | null = null;
      for (let step = 1; step <= 4; step++) {
        const cx = mech.x + delta.x * step;
        const cy = mech.y + delta.y * step;
        if (!inBounds(cx, cy)) break;
        hitX = cx;
        hitY = cy;
        const u = getUnitAt(state, cx, cy);
        const tile = getTile(state, cx, cy);
        if (u) {
          hitUnit = u;
          break;
        }
        if (isSolidTile(tile)) break;
      }
      events.push({
        type: 'ABILITY_RAM',
        x: mech.x,
        y: mech.y,
        toX: hitX,
        toY: hitY,
        unitId: mech.id,
        heavy: true,
      });
      if (hitUnit) {
        const dmg = 1 + primaryBonus;
        damageUnit(state, hitUnit, dmg, events, ctx);
        if (hitUnit.alive) {
          pushUnit(state, hitUnit, dir, pushDist, events, ctx);
        }
      }
      break;
    }

    case 'FLUX_SHIELD': {
      const targetUnit = getUnitAt(state, tx, ty);
      const targetTile = getTile(state, tx, ty);
      events.push({
        type: 'ABILITY_SHIELD',
        x: mech.x,
        y: mech.y,
        toX: tx,
        toY: ty,
        unitId: mech.id,
      });
      if (targetUnit && targetUnit.team === 'PLAYER') {
        targetUnit.shielded = true;
        events.push({
          type: 'CALLOUT',
          x: tx,
          y: ty,
          text: 'SHIELD UP',
          color: '#38bdf8',
        });
        for (const dir of DIRECTIONS) {
          const delta = DIR_DELTA[dir];
          const adj = getUnitAt(state, tx + delta.x, ty + delta.y);
          if (adj && adj.team === 'ENEMY') {
            pushUnit(state, adj, dir, 1, events, ctx);
          }
        }
      } else if (targetTile && targetTile.type === 'RELAY') {
        targetTile.shielded = true;
        events.push({
          type: 'CALLOUT',
          x: tx,
          y: ty,
          text: 'RELAY SHIELD',
          color: '#38bdf8',
        });
      }
      break;
    }

    case 'ARC_MORTAR': {
      events.push({
        type: 'ABILITY_MORTAR',
        x: mech.x,
        y: mech.y,
        toX: tx,
        toY: ty,
        unitId: mech.id,
        heavy: true,
      });
      const centerUnit = getUnitAt(state, tx, ty);
      if (centerUnit) {
        damageUnit(state, centerUnit, 1 + primaryBonus, events, ctx);
      }
      for (const dir of DIRECTIONS) {
        const delta = DIR_DELTA[dir];
        const adj = getUnitAt(state, tx + delta.x, ty + delta.y);
        if (adj) {
          pushUnit(state, adj, dir, pushDist, events, ctx);
        }
      }
      break;
    }

    case 'MAG_HOOK': {
      const dir = dirBetween(mech, { x: tx, y: ty });
      if (!dir) return false;
      const delta = DIR_DELTA[dir];
      let hitX = mech.x;
      let hitY = mech.y;
      let hitUnit: Unit | null = null;
      let hitSolid = false;
      for (let step = 1; step <= 5; step++) {
        const cx = mech.x + delta.x * step;
        const cy = mech.y + delta.y * step;
        if (!inBounds(cx, cy)) break;
        hitX = cx;
        hitY = cy;
        const u = getUnitAt(state, cx, cy);
        const tile = getTile(state, cx, cy);
        if (u) {
          hitUnit = u;
          break;
        }
        if (isSolidTile(tile)) {
          hitSolid = true;
          break;
        }
      }
      events.push({
        type: 'ABILITY_HOOK',
        x: mech.x,
        y: mech.y,
        toX: hitX,
        toY: hitY,
        unitId: mech.id,
      });
      if (hitUnit) {
        const pulled = pullUnitToward(state, hitUnit, mech, events, ctx);
        if (hitUnit.alive && hitUnit.team === 'ENEMY') {
          const shockDmg = 1 + (hasUpgrade(state, 'CHAIN_HOOK') ? 1 : 0);
          damageUnit(state, hitUnit, shockDmg, events, {
            ...ctx,
            label: `SHOCK -${shockDmg}`,
          });
        }
        if (hasUpgrade(state, 'CHAIN_HOOK') && pulled.movedTiles > 0 && hitUnit.alive) {
          for (const d of DIRECTIONS) {
            const ad = DIR_DELTA[d];
            const neighbor = getUnitAt(state, hitUnit.x + ad.x, hitUnit.y + ad.y);
            if (neighbor && neighbor.id !== mech.id && neighbor.team === 'ENEMY') {
              pushUnit(state, neighbor, d, 1, events, ctx);
            }
          }
        }
      } else if (hitSolid) {
        // Winch mech adjacent to solid wall/relay
        let destX = mech.x;
        let destY = mech.y;
        const stepDist = manhattan(mech, { x: hitX, y: hitY }) - 1;
        for (let i = 1; i <= stepDist; i++) {
          const cx = mech.x + delta.x * i;
          const cy = mech.y + delta.y * i;
          const tile = getTile(state, cx, cy);
          if (!tile || isSolidTile(tile) || getUnitAt(state, cx, cy)) break;
          if (tile.type === 'CHASM' && !mech.flying) break;
          destX = cx;
          destY = cy;
        }
        if (destX !== mech.x || destY !== mech.y) {
          mech.x = destX;
          mech.y = destY;
          events.push({
            type: 'MOVE',
            x: mech.x,
            y: mech.y,
            unitId: mech.id,
          });
          triggerTileEffect(state, mech, events, ctx);
        }
      }
      break;
    }
  }

  mech.acted = true;
  mech.moved = true;
  return true;
}

/** Deep-clones GameState purely for non-mutating combat previews. */
export function cloneGameState(state: GameState): GameState {
  return {
    ...state,
    sector: { ...state.sector },
    cursor: { ...state.cursor },
    tiles: state.tiles.map((row) => row.map((t) => ({ ...t }))),
    units: state.units.map((u) => ({
      ...u,
      intent: u.intent
        ? {
            ...u.intent,
            origin: { ...u.intent.origin },
            target: u.intent.target ? { ...u.intent.target } : undefined,
            tiles: u.intent.tiles.map((p) => ({ ...p })),
          }
        : null,
    })),
    pendingSpawns: state.pendingSpawns.map((s) => ({ ...s })),
    upgrades: state.upgrades.slice(),
    upgradeChoices: state.upgradeChoices.slice(),
    stats: { ...state.stats },
    undoSnapshot: state.undoSnapshot ? { ...state.undoSnapshot } : null,
    activeAnim: state.activeAnim ? { ...state.activeAnim } : null,
    enemyQueue: state.enemyQueue.slice(),
  };
}

/**
 * Purely simulates hovering or focusing (tx, ty) with the active mech & mode
 * and produces rich visual preview arrows, affected tiles, and damage badges.
 */
export function previewAction(
  state: GameState,
  mech: Unit | null,
  mode: ActionMode,
  tx: number,
  ty: number,
): ActionPreview {
  const empty: ActionPreview = {
    valid: false,
    mode,
    targetX: tx,
    targetY: ty,
    affectedTiles: [],
    arrows: [],
    badges: [],
    totalEnemyDamage: 0,
    kills: 0,
    label: '',
  };

  if (!mech || !mech.alive || !inBounds(tx, ty)) return empty;

  if (mode === 'MOVE') {
    if (mech.moved) return empty;
    const reachable = getReachableTiles(state, mech);
    if (!reachable.some((p) => p.x === tx && p.y === ty)) {
      return empty;
    }
    const tile = getTile(state, tx, ty);
    const badges: PreviewBadge[] = [];
    if (tile?.type === 'LAVA') badges.push({ x: tx, y: ty, text: 'BURN -1', color: '#f97316' });
    if (tile?.type === 'MINE') badges.push({ x: tx, y: ty, text: 'MINE -2', color: '#ef4444' });
    if (tile?.type === 'REPAIR_PAD' && mech.hp < mech.maxHp) {
      badges.push({ x: tx, y: ty, text: '+1 HP', color: '#22c55e' });
    }
    return {
      valid: true,
      mode: 'MOVE',
      targetX: tx,
      targetY: ty,
      affectedTiles: [{ x: tx, y: ty }],
      arrows: [],
      badges,
      totalEnemyDamage: 0,
      kills: 0,
      label: 'MOVE',
    };
  }

  const ability = getAbilityByMode(mech, mode);
  if (!ability || mech.acted) return empty;

  const validTargets = getAbilityTargetTiles(state, mech, ability);
  if (!validTargets.some((p) => p.x === tx && p.y === ty)) return empty;

  const sim = cloneGameState(state);
  const simMech = getUnitById(sim, mech.id);
  if (!simMech) return empty;

  const events: GameEvent[] = [];
  const beforePos = new Map<string, Vec2>();
  const beforeHp = new Map<string, number>();
  for (const u of sim.units) {
    if (u.alive) {
      beforePos.set(u.id, { x: u.x, y: u.y });
      beforeHp.set(u.id, u.hp);
    }
  }

  executeAbility(sim, simMech, ability, tx, ty, events);

  const affectedTiles: Vec2[] = [{ x: tx, y: ty }];
  if (ability === 'ARC_MORTAR') {
    for (const d of DIRECTIONS) {
      const p = { x: tx + DIR_DELTA[d].x, y: ty + DIR_DELTA[d].y };
      if (inBounds(p.x, p.y)) affectedTiles.push(p);
    }
  } else if (ability === 'FLUX_SHIELD') {
    const tu = getUnitAt(state, tx, ty);
    if (tu && tu.team === 'PLAYER') {
      for (const d of DIRECTIONS) {
        const p = { x: tx + DIR_DELTA[d].x, y: ty + DIR_DELTA[d].y };
        if (inBounds(p.x, p.y)) affectedTiles.push(p);
      }
    }
  }

  // Compute projectile path for line attacks
  let projectilePath: Vec2[] | undefined;
  if (ability === 'RAM_CANNON' || ability === 'MAG_HOOK') {
    const hitEvent = events.find(
      (e) => e.type === 'ABILITY_RAM' || e.type === 'ABILITY_HOOK',
    );
    if (hitEvent && hitEvent.toX !== undefined && hitEvent.toY !== undefined) {
      projectilePath = [
        { x: mech.x, y: mech.y },
        { x: hitEvent.toX, y: hitEvent.toY },
      ];
    }
  }

  const arrows: PreviewArrow[] = [];
  const badges: PreviewBadge[] = [];
  let totalEnemyDamage = 0;
  let kills = 0;

  for (const u of sim.units) {
    const orig = beforePos.get(u.id);
    const prevHp = beforeHp.get(u.id);
    if (!orig || prevHp === undefined) continue;

    if (u.x !== orig.x || u.y !== orig.y) {
      const kind =
        ability === 'MAG_HOOK' && u.id === mech.id
          ? 'WINCH'
          : ability === 'MAG_HOOK'
            ? 'PULL'
            : !u.alive
              ? 'CHASM'
              : 'PUSH';
      arrows.push({
        fromX: orig.x,
        fromY: orig.y,
        toX: u.x,
        toY: u.y,
        kind,
      });
    }

    const lost = prevHp - u.hp;
    if (lost > 0) {
      if (u.team === 'ENEMY') {
        totalEnemyDamage += lost;
        if (!u.alive) kills += 1;
      }
      const isRingOut = events.some((e) => e.type === 'RING_OUT' && e.unitId === u.id);
      badges.push({
        x: orig.x,
        y: orig.y,
        text: isRingOut ? 'DROP!' : !u.alive ? 'KILL!' : `-${lost}`,
        color: isRingOut ? '#f59e0b' : !u.alive ? '#22c55e' : '#fbbf24',
      });
    }
  }

  for (const e of events) {
    if (e.type === 'SHIELD_BLOCK' && e.x !== undefined && e.y !== undefined) {
      badges.push({ x: e.x, y: e.y, text: 'BLK', color: '#38bdf8' });
    }
    if (e.type === 'CALLOUT' && e.text === 'SHIELD UP' && e.x !== undefined && e.y !== undefined) {
      badges.push({ x: e.x, y: e.y, text: '+SHD', color: '#38bdf8' });
    }
    if (e.type === 'COLLISION' && e.x !== undefined && e.y !== undefined && !badges.some((b) => b.x === e.x && b.y === e.y)) {
      badges.push({ x: e.x, y: e.y, text: 'SLAM', color: '#f59e0b' });
    }
  }

  const label =
    ability === 'RAM_CANNON'
      ? 'FIRE RAM'
      : ability === 'FLUX_SHIELD'
        ? 'SHIELD'
        : ability === 'ARC_MORTAR'
          ? 'LOB MORTAR'
          : 'FIRE HOOK';

  return {
    valid: true,
    mode,
    targetX: tx,
    targetY: ty,
    affectedTiles,
    arrows,
    badges,
    projectilePath,
    totalEnemyDamage,
    kills,
    label,
  };
}
