import {
  damageRelay,
  damageUnit,
  dirBetween,
  facingToward,
  getReachableTiles,
  getTile,
  getUnitAt,
  inBounds,
  isSolidTile,
  manhattan,
  oppositeDir,
  perpendicularDirs,
  pushUnit,
  recomputeLineIntent,
} from './combat';
import { SeededRng } from './rng';
import { ENEMY_ARCHETYPES } from './sectors';
import {
  DIR_DELTA,
  DIRECTIONS,
  GRID_SIZE,
  type Direction,
  type GameEvent,
  type GameState,
  type TelegraphIntent,
  type Unit,
  type Vec2,
} from './types';

function listPlayerTargets(state: GameState): Array<{ x: number; y: number; weight: number }> {
  const targets: Array<{ x: number; y: number; weight: number }> = [];
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const tile = state.tiles[y]?.[x];
      if (tile && tile.type === 'RELAY' && tile.hp > 0) {
        targets.push({ x, y, weight: 1.25 });
      }
    }
  }
  for (const u of state.units) {
    if (u.alive && u.team === 'PLAYER') {
      targets.push({ x: u.x, y: u.y, weight: 1.0 });
    }
  }
  return targets;
}

function scoreTileForEnemy(state: GameState, enemy: Unit, pos: Vec2): number {
  const tile = getTile(state, pos.x, pos.y);
  let hazardPenalty = 0;
  if (tile && !enemy.flying) {
    if (tile.type === 'LAVA') hazardPenalty = 12;
    if (tile.type === 'MINE') hazardPenalty = 9;
  }

  const targets = listPlayerTargets(state);
  if (targets.length === 0) return -hazardPenalty;

  let bestScore = -999;
  const kind = enemy.enemyKind;

  for (const tgt of targets) {
    const dist = manhattan(pos, tgt);
    let score = -dist * 2 + tgt.weight * 2;

    if (kind === 'STALKER' || kind === 'MINI_BOSS') {
      if (dist === 1) score += 22;
      else if (dist === 2) score += 8;
    } else if (kind === 'SHOOTER' || kind === 'BOSS') {
      const aligned = pos.x === tgt.x || pos.y === tgt.y;
      if (aligned && dist >= 1 && hasClearLine(state, pos, tgt)) {
        score += 20;
        if (dist >= 2 && dist <= 5) score += 4;
      }
    } else if (kind === 'WASP') {
      const aligned = pos.x === tgt.x || pos.y === tgt.y;
      if (aligned && dist >= 1 && dist <= 3) score += 20;
    } else if (kind === 'ARTILLERY') {
      if (dist >= 3 && dist <= 6) score += 16;
      else if (dist <= 1) score -= 8;
    }

    if (score > bestScore) bestScore = score;
  }

  return bestScore - hazardPenalty;
}

function hasClearLine(state: GameState, from: Vec2, to: Vec2): boolean {
  const dir = dirBetween(from, to);
  if (!dir) return false;
  const delta = DIR_DELTA[dir];
  let cx = from.x + delta.x;
  let cy = from.y + delta.y;
  while (inBounds(cx, cy)) {
    if (cx === to.x && cy === to.y) return true;
    const tile = getTile(state, cx, cy);
    if (isSolidTile(tile) || getUnitAt(state, cx, cy)) return false;
    cx += delta.x;
    cy += delta.y;
  }
  return false;
}

function buildEnemyIntent(state: GameState, enemy: Unit, rng: SeededRng): TelegraphIntent {
  const kind = enemy.enemyKind ?? 'STALKER';
  const arch = ENEMY_ARCHETYPES[kind];
  const targets = listPlayerTargets(state);

  // Pick closest priority target
  let chosenTarget: Vec2 = { x: 2, y: 4 };
  let bestVal = -9999;
  for (const t of targets) {
    const dist = manhattan(enemy, t);
    let val = -dist + (t.weight > 1 ? 0.5 : 0);
    if ((kind === 'SHOOTER' || kind === 'BOSS' || kind === 'WASP') && (enemy.x === t.x || enemy.y === t.y)) {
      if (hasClearLine(state, enemy, t)) val += 10;
    }
    if (val > bestVal) {
      bestVal = val;
      chosenTarget = { x: t.x, y: t.y };
    }
  }

  const dir: Direction = dirBetween(enemy, chosenTarget) ?? facingToward(enemy, chosenTarget);
  enemy.facing = dir;

  switch (kind) {
    case 'STALKER': {
      const delta = DIR_DELTA[dir];
      const tx = enemy.x + delta.x;
      const ty = enemy.y + delta.y;
      return {
        kind: 'MELEE',
        direction: dir,
        damage: arch.damage,
        push: true,
        tiles: inBounds(tx, ty) ? [{ x: tx, y: ty }] : [],
        origin: { x: enemy.x, y: enemy.y },
        label: `CLAW ${arch.damage} + PUSH`,
      };
    }

    case 'SHOOTER': {
      const intent: TelegraphIntent = {
        kind: 'LASER',
        direction: dir,
        damage: arch.damage,
        push: false,
        tiles: [],
        origin: { x: enemy.x, y: enemy.y },
        label: `RAIL ${arch.damage}`,
      };
      recomputeLineIntent(state, enemy, intent);
      return intent;
    }

    case 'WASP': {
      const delta = DIR_DELTA[dir];
      const tiles: Vec2[] = [];
      for (let i = 1; i <= 3; i++) {
        const tx = enemy.x + delta.x * i;
        const ty = enemy.y + delta.y * i;
        if (!inBounds(tx, ty)) break;
        tiles.push({ x: tx, y: ty });
      }
      return {
        kind: 'RAM',
        direction: dir,
        damage: arch.damage,
        push: true,
        tiles,
        origin: { x: enemy.x, y: enemy.y },
        label: `STING ${arch.damage} + PUSH`,
      };
    }

    case 'ARTILLERY': {
      const pick =
        targets.length > 0
          ? rng.pick(
              targets
                .slice()
                .sort((a, b) => manhattan(enemy, a) - manhattan(enemy, b))
                .slice(0, Math.min(3, targets.length)),
            )
          : chosenTarget;
      return {
        kind: 'MORTAR',
        direction: facingToward(enemy, pick),
        damage: arch.damage,
        push: false,
        tiles: [{ x: pick.x, y: pick.y }],
        origin: { x: enemy.x, y: enemy.y },
        target: { x: pick.x, y: pick.y },
        label: `SHELL ${arch.damage}`,
      };
    }

    case 'MINI_BOSS': {
      const delta = DIR_DELTA[dir];
      const cx = enemy.x + delta.x;
      const cy = enemy.y + delta.y;
      const [p1, p2] = perpendicularDirs(dir);
      const raw: Vec2[] = [
        { x: cx, y: cy },
        { x: cx + DIR_DELTA[p1].x, y: cy + DIR_DELTA[p1].y },
        { x: cx + DIR_DELTA[p2].x, y: cy + DIR_DELTA[p2].y },
      ];
      return {
        kind: 'CLEAVE',
        direction: dir,
        damage: arch.damage,
        push: true,
        tiles: raw.filter((p) => inBounds(p.x, p.y)),
        origin: { x: enemy.x, y: enemy.y },
        label: `CLEAVE ${arch.damage} + PUSH`,
      };
    }

    case 'BOSS': {
      // Alternate between sweeping dual beam and locked artillery + cleave pressure
      const useDual = state.turn % 2 === 1;
      if (useDual) {
        const intent: TelegraphIntent = {
          kind: 'DUAL_BEAM',
          direction: dir,
          damage: arch.damage,
          push: false,
          tiles: [],
          origin: { x: enemy.x, y: enemy.y },
          label: `TWIN BEAM ${arch.damage}`,
        };
        recomputeLineIntent(state, enemy, intent);
        return intent;
      } else {
        const delta = DIR_DELTA[dir];
        const cx = enemy.x + delta.x;
        const cy = enemy.y + delta.y;
        const [p1, p2] = perpendicularDirs(dir);
        const tiles: Vec2[] = [
          { x: cx, y: cy },
          { x: cx + DIR_DELTA[p1].x, y: cy + DIR_DELTA[p1].y },
          { x: cx + DIR_DELTA[p2].x, y: cy + DIR_DELTA[p2].y },
        ].filter((p) => inBounds(p.x, p.y));
        if (targets.length > 0) {
          const far = targets[0]!;
          if (!tiles.some((p) => p.x === far.x && p.y === far.y)) {
            tiles.push({ x: far.x, y: far.y });
          }
        }
        return {
          kind: 'CLEAVE',
          direction: dir,
          damage: arch.damage,
          push: true,
          tiles,
          origin: { x: enemy.x, y: enemy.y },
          label: `TITAN SWEEP ${arch.damage}`,
        };
      }
    }
  }
}

/** Moves every living enemy without an intent and assigns fresh telegraphed attacks. */
export function planEnemyTelegraphs(
  state: GameState,
  rng: SeededRng,
  events: GameEvent[],
): void {
  const enemies = state.units.filter((u) => u.alive && u.team === 'ENEMY');
  for (const enemy of enemies) {
    if (enemy.intent) continue;

    // Evaluate staying put vs reachable tiles
    const options: Vec2[] = [{ x: enemy.x, y: enemy.y }, ...getReachableTiles(state, enemy)];
    let bestPos = options[0]!;
    let bestScore = -9999;
    for (const pos of options) {
      const s = scoreTileForEnemy(state, enemy, pos) + rng.next() * 0.6;
      if (s > bestScore) {
        bestScore = s;
        bestPos = pos;
      }
    }

    if (bestPos.x !== enemy.x || bestPos.y !== enemy.y) {
      enemy.x = bestPos.x;
      enemy.y = bestPos.y;
      const tile = getTile(state, enemy.x, enemy.y);
      if (tile && tile.type === 'MINE' && !enemy.flying) {
        tile.type = 'FLOOR';
        damageUnit(state, enemy, 2, events, {
          sourceTeam: 'HAZARD',
          label: 'MINE -2',
        });
      }
    }

    if (enemy.alive) {
      enemy.intent = buildEnemyIntent(state, enemy, rng);
    }
  }
}

/**
 * Executes one enemy's queued telegraph attack.
 * Friendly fire against other enemies counts as CROSSFIRE!
 */
export function executeSingleEnemyAttack(
  state: GameState,
  enemy: Unit,
  events: GameEvent[],
): boolean {
  if (!enemy.alive || !enemy.intent) return false;
  const intent = enemy.intent;
  enemy.intent = null;

  if (intent.tiles.length === 0) return false;

  events.push({
    type: 'ENEMY_ATTACK',
    x: enemy.x,
    y: enemy.y,
    toX: intent.tiles[intent.tiles.length - 1]?.x ?? enemy.x,
    toY: intent.tiles[intent.tiles.length - 1]?.y ?? enemy.y,
    text: intent.kind,
    unitId: enemy.id,
    heavy: intent.damage >= 2,
  });

  if (intent.kind === 'LASER' || intent.kind === 'DUAL_BEAM') {
    const dirs: Direction[] =
      intent.kind === 'DUAL_BEAM'
        ? [intent.direction, oppositeDir(intent.direction)]
        : [intent.direction];
    for (const d of dirs) {
      const delta = DIR_DELTA[d];
      let cx = enemy.x + delta.x;
      let cy = enemy.y + delta.y;
      while (inBounds(cx, cy)) {
        const tile = getTile(state, cx, cy);
        const unit = getUnitAt(state, cx, cy);
        if (unit) {
          damageUnit(state, unit, intent.damage, events, {
            sourceTeam: 'ENEMY',
            isCrossfire: unit.team === 'ENEMY',
          });
          break;
        }
        if (tile && tile.type === 'RELAY' && tile.hp > 0) {
          damageRelay(state, tile, intent.damage, events);
          break;
        }
        if (tile && tile.type === 'WALL') break;
        cx += delta.x;
        cy += delta.y;
      }
    }
    return true;
  }

  for (const pos of intent.tiles) {
    if (!inBounds(pos.x, pos.y)) continue;
    const tile = getTile(state, pos.x, pos.y);
    const unit = getUnitAt(state, pos.x, pos.y);
    if (unit && unit.id !== enemy.id) {
      damageUnit(state, unit, intent.damage, events, {
        sourceTeam: 'ENEMY',
        isCrossfire: unit.team === 'ENEMY',
      });
      if (intent.push && unit.alive) {
        pushUnit(state, unit, intent.direction, 1, events, {
          sourceTeam: 'ENEMY',
        });
      }
    } else if (tile && tile.type === 'RELAY' && tile.hp > 0) {
      damageRelay(state, tile, intent.damage, events);
    }
  }

  // Keep WASP direction neat if its path is clear
  if (intent.kind === 'RAM') {
    const dir = DIRECTIONS.find((d) => d === intent.direction);
    if (dir) enemy.facing = dir;
  }

  return true;
}
