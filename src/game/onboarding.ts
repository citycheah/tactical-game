import {
  getAbilityTargetTiles,
  getReachableTiles,
  getTile,
  getUnitAt,
  inBounds,
  manhattan,
  previewAction,
} from './combat';
import type { AbilityId, Direction, GameState, Unit, Vec2 } from './types';
import { hasUpgrade } from './upgrades';

export interface TutorialPrompt {
  step: 1 | 2 | 3 | 4;
  total: 4;
  title: string;
  instruction: string;
  highlightTiles: Vec2[];
  highlightEndTurn: boolean;
}

export interface TileInspection {
  title: string;
  detail: string;
  tone: 'neutral' | 'info' | 'warn' | 'danger' | 'good';
}

function directionWord(dir: Direction): string {
  switch (dir) {
    case 'UP':
      return 'North';
    case 'DOWN':
      return 'South';
    case 'LEFT':
      return 'West';
    case 'RIGHT':
      return 'East';
  }
}

function describeEnemyIntent(enemy: Unit): string {
  const intent = enemy.intent;
  if (!intent) return 'Planning next move.';
  const dir = directionWord(intent.direction);
  switch (intent.kind) {
    case 'MELEE':
      return `Strikes 1 tile ${dir} for ${intent.damage} DMG + pushes next turn.`;
    case 'LASER':
      return `Fires ${intent.damage} DMG laser ${dir} next turn (hits first unit/relay).`;
    case 'MORTAR':
      return `Artillery shell locked on ground for ${intent.damage} DMG (doesn't shift if pushed).`;
    case 'RAM':
      return `Flies over pits & rams 3 tiles ${dir} for ${intent.damage} DMG + pushes.`;
    case 'CLEAVE':
      return `Cleaves a wide arc ${dir} for ${intent.damage} DMG + pushes.`;
    case 'DUAL_BEAM':
      return `Fires twin ${intent.damage} DMG beams along this row/column.`;
  }
}

/**
 * Returns guided Turn-1 onboarding coaching during Sector 1, Turn 1.
 * Pure simulation helper — no DOM or storage access.
 */
export function getTutorialPrompt(state: Readonly<GameState>): TutorialPrompt | null {
  if (state.phase !== 'PLAYING' || state.sector.number !== 1 || state.turn !== 1) {
    return null;
  }
  if (state.turnSubPhase !== 'PLAYER_INPUT') return null;

  const players = state.units.filter((u) => u.alive && u.team === 'PLAYER');
  if (players.length === 0) return null;

  const actedCount = players.filter((m) => m.acted).length;
  const movedCount = players.filter((m) => m.moved).length;
  const selected =
    players.find((m) => m.id === state.selectedMechId) ??
    players.find((m) => !m.acted) ??
    players[0]!;

  // Step 4: All living mechs have acted -> End Turn
  if (players.every((m) => m.acted)) {
    return {
      step: 4,
      total: 4,
      title: 'STEP 4/4 — END TURN & WATCH CROSSFIRE',
      instruction:
        "Both mechs acted! Press [E] or click 'End Turn' — enemies now fire along their red lines (even hitting other enemies for CROSSFIRE!).",
      highlightTiles: [],
      highlightEndTurn: true,
    };
  }

  // Step 1: Neither mech has moved or acted yet
  if (movedCount === 0 && actedCount === 0) {
    const reachable = getReachableTiles(state as GameState, selected);
    const interestPoints: Vec2[] = [];
    for (const u of state.units) {
      if (u.alive && u.team === 'ENEMY') interestPoints.push({ x: u.x, y: u.y });
    }
    for (const row of state.tiles) {
      for (const tile of row) {
        if (tile.type === 'RELAY' && tile.hp > 0) {
          interestPoints.push({ x: tile.x, y: tile.y });
        }
      }
    }
    const smartMoves = reachable.filter((p) =>
      interestPoints.some((tgt) => manhattan(p, tgt) >= 1 && manhattan(p, tgt) <= 3),
    );
    return {
      step: 1,
      total: 4,
      title: 'STEP 1/4 — READ THREATS & REPOSITION',
      instruction: `Defend green RELAYS (GRID) until TURNS = 0 or clear all enemies! Red lines show where enemies fire next. Click a BLUE tile (or move cursor + [Space]) to move ${selected.name}.`,
      highlightTiles: (smartMoves.length > 0 ? smartMoves : reachable).slice(0, 6),
      highlightEndTurn: false,
    };
  }

  // Step 2: A mech has moved, but 0 mechs have acted yet
  if (actedCount === 0) {
    const readyMech = players.find((m) => !m.acted) ?? selected;
    const targets: Vec2[] = [];
    if (readyMech.primaryAbility) {
      for (const t of getAbilityTargetTiles(state as GameState, readyMech, readyMech.primaryAbility)) {
        const prev = previewAction(state as GameState, readyMech, 'PRIMARY', t.x, t.y);
        if (prev.totalEnemyDamage > 0 || prev.arrows.length > 0) {
          targets.push(t);
        }
      }
    }
    if (readyMech.secondaryAbility === 'FLUX_SHIELD') {
      for (const t of getAbilityTargetTiles(state as GameState, readyMech, 'FLUX_SHIELD')) {
        const tile = getTile(state as GameState, t.x, t.y);
        if (tile?.type === 'RELAY') {
          targets.push(t);
        }
      }
    }
    return {
      step: 2,
      total: 4,
      title: 'STEP 2/4 — PUSH, SLAM, OR SHIELD',
      instruction:
        'Click an AMBER tile to fire! Pushing enemies off-line saves Relays; slamming into Walls/Units deals +1 DMG, and Chasm Pits instant-kill! (Or press [3] Flux Shield to protect a Relay.)',
      highlightTiles: targets.slice(0, 6),
      highlightEndTurn: false,
    };
  }

  // Step 3: 1 mech acted, at least 1 other living mech still ready
  const nextMech = players.find((m) => !m.acted) ?? selected;
  const highlights: Vec2[] = [];
  if (!nextMech.moved) {
    highlights.push(...getReachableTiles(state as GameState, nextMech).slice(0, 5));
  } else if (nextMech.primaryAbility) {
    for (const t of getAbilityTargetTiles(state as GameState, nextMech, nextMech.primaryAbility)) {
      const prev = previewAction(state as GameState, nextMech, 'PRIMARY', t.x, t.y);
      if (prev.totalEnemyDamage > 0 || prev.arrows.length > 0) {
        highlights.push(t);
      }
    }
  }
  return {
    step: 3,
    total: 4,
    title: 'STEP 3/4 — COMMAND BOTH MECHS',
    instruction: `Both mechs get 1 Move + 1 Action every turn! Move ${nextMech.name} (BLUE), then lob [2] Arc Mortar over walls or pull enemies with [3] Mag Hook (AMBER).`,
    highlightTiles: highlights.slice(0, 6),
    highlightEndTurn: false,
  };
}

/**
 * Plain-English board inspector describing hovered/focused units, spawns, and terrain tiles.
 */
export function inspectBoardTile(state: Readonly<GameState>, x: number, y: number): TileInspection {
  if (!inBounds(x, y)) {
    return {
      title: 'OUT OF BOUNDS',
      detail: 'Hover any tile on the 8×8 grid to inspect hazards, objectives, or enemy intents.',
      tone: 'neutral',
    };
  }

  const s = state as GameState;
  const unit = getUnitAt(s, x, y);
  if (unit?.team === 'ENEMY') {
    const trait = unit.flying ? ' • Flying (ignores pits/mines)' : '';
    return {
      title: `${unit.name} (${unit.hp}/${unit.maxHp} HP)${trait}`,
      detail: `${describeEnemyIntent(unit)} Push it off-line, into walls (+1 DMG), or into a Chasm!`,
      tone: 'danger',
    };
  }

  if (unit?.team === 'PLAYER') {
    const role = unit.mechKind === 'VANGUARD' ? 'Vanguard Brawler' : 'Tempest Artillery';
    const shieldTxt = unit.shielded ? ' • Shielded' : '';
    const moveTxt = unit.moved ? 'Moved' : `Move ${unit.moveRange} ready`;
    const actTxt = unit.acted ? 'Acted' : 'Action ready';
    return {
      title: `${unit.name} (${unit.hp}/${unit.maxHp} HP)${shieldTxt}`,
      detail: `${role} — ${moveTxt}, ${actTxt}. Click another mech or press [Tab] to switch.`,
      tone: 'info',
    };
  }

  const pending = state.pendingSpawns.find((sp) => sp.x === x && sp.y === y);
  if (pending) {
    return {
      title: 'REINFORCEMENT DROP',
      detail:
        'Enemy lands here next turn. Stand a unit here to block the drop (blocker takes 1 DMG).',
      tone: 'warn',
    };
  }

  const tile = getTile(s, x, y);
  if (tile) {
    switch (tile.type) {
      case 'RELAY':
        return {
          title: `POWER RELAY (${tile.hp}/${tile.maxHp} HP)${tile.shielded ? ' • SHIELDED' : ''}`,
          detail:
            'Objective — Defend! Each hit drains -1 GRID Power. If GRID hits 0, Game Over.',
          tone: 'good',
        };
      case 'CHASM':
        return {
          title: 'ABYSSAL PIT',
          detail:
            'Ground enemies pushed or pulled here die instantly (RING OUT!). Flying Wasps hover safely.',
          tone: 'warn',
        };
      case 'WALL':
        return {
          title: 'STEEL WALL',
          detail:
            'Blocks movement & shots. Knocking any unit into a wall deals +1 Collision SLAM damage!',
          tone: 'neutral',
        };
      case 'MINE':
        return {
          title: 'PROXIMITY MINE',
          detail: 'Detonates for 2 DMG when any ground unit enters or is knocked onto it.',
          tone: 'danger',
        };
      case 'LAVA':
        return {
          title: 'MOLTEN LAVA',
          detail: 'Burns ground units for 1 DMG on entry or knockback.',
          tone: 'warn',
        };
      case 'REPAIR_PAD':
        return {
          title: 'REPAIR PAD',
          detail: 'Move a damaged Mech onto this tile to heal +1 HP (consumed on use).',
          tone: 'good',
        };
      case 'FLOOR':
        break;
    }
  }

  // Check if any enemy telegraph targets this open floor tile
  let incoming = 0;
  for (const enemy of state.units) {
    if (enemy.alive && enemy.team === 'ENEMY' && enemy.intent) {
      if (enemy.intent.tiles.some((p) => p.x === x && p.y === y)) {
        incoming += enemy.intent.damage;
      }
    }
  }
  if (incoming > 0) {
    return {
      title: `DANGER TILE (${incoming} DMG)`,
      detail: `Targeted by enemy telegraph (${incoming} DMG at End of Turn). Push the attacker or move clear!`,
      tone: 'danger',
    };
  }

  return {
    title: 'OPEN DECK',
    detail:
      'Each turn, move both Mechs (Blue tiles) and fire abilities (Amber tiles), then End Turn [E].',
    tone: 'neutral',
  };
}

/** Returns concise upgrade-aware ability descriptions for the command panel. */
export function describeMechAbility(state: Readonly<GameState>, ability: AbilityId): string {
  const s = state as GameState;
  const dmg = 1 + (hasUpgrade(s, 'HIGH_YIELD_SHELLS') ? 1 : 0);
  const push = hasUpgrade(s, 'PHASE_CAPACITOR') ? 2 : 1;
  const hookDmg = 1 + (hasUpgrade(s, 'CHAIN_HOOK') ? 1 : 0);

  switch (ability) {
    case 'RAM_CANNON':
      return `Line 1-4 • ${dmg} DMG + Push ${push}`;
    case 'FLUX_SHIELD':
      return 'Dist 0-2 • Block 1 hit + Push adj';
    case 'ARC_MORTAR':
      return `Lob 2-5 (over walls) • ${dmg} DMG + Push 4 adj`;
    case 'MAG_HOOK':
      return hasUpgrade(s, 'CHAIN_HOOK')
        ? `Line 1-5 • Pull + ${hookDmg} DMG + Splash`
        : `Line 1-5 • Pull + ${hookDmg} DMG (or winch)`;
  }
}
