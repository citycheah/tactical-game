import { describe, expect, it } from 'vitest';
import { executeSingleEnemyAttack } from '../src/game/ai';
import {
  damageUnit,
  executeAbility,
  getReachableTiles,
  getTile,
  previewAction,
  pullUnitToward,
  pushUnit,
} from '../src/game/combat';
import { GameEngine } from '../src/game/engine';
import {
  describeMechAbility,
  getTutorialPrompt,
  inspectBoardTile,
} from '../src/game/onboarding';
import { createEnemyUnit } from '../src/game/sectors';
import { FIXED_DT, MAX_DT, TOTAL_SECTORS, type GameEvent, type GameState } from '../src/game/types';
import { applyUpgradeImmediate } from '../src/game/upgrades';

function makePlayingEngine(seed = 42): GameEngine {
  const engine = new GameEngine(seed);
  engine.startNewGame(seed);
  return engine;
}

function getMutableState(engine: GameEngine): GameState {
  return engine.getState() as GameState;
}

function clearEnemies(state: GameState): void {
  state.units = state.units.filter((u) => u.team === 'PLAYER');
  state.pendingSpawns = [];
}

function setFloorArena(state: GameState): void {
  for (let y = 0; y < state.tiles.length; y++) {
    for (let x = 0; x < state.tiles[y]!.length; x++) {
      const t = state.tiles[y]![x]!;
      t.type = 'FLOOR';
      t.hp = 0;
      t.maxHp = 0;
      t.shielded = false;
    }
  }
}

describe('GameEngine fixed-timestep & lifecycle', () => {
  it('clamps huge dt values (tab switch) to MAX_DT', () => {
    const engine = makePlayingEngine(101);
    const beforeTicks = engine.getState().tickCount;
    engine.step(5.0);
    const afterTicks = engine.getState().tickCount;
    const expectedMaxTicks = Math.floor(MAX_DT / FIXED_DT) + 1;
    expect(afterTicks - beforeTicks).toBeGreaterThan(0);
    expect(afterTicks - beforeTicks).toBeLessThanOrEqual(expectedMaxTicks);
    expect(engine.getState().elapsedTime).toBeLessThanOrEqual(MAX_DT + 0.001);
  });

  it('freezes ticks while paused and resumes cleanly', () => {
    const engine = makePlayingEngine(101);
    engine.step(0.05);
    const t1 = engine.getState().tickCount;
    engine.togglePause();
    expect(engine.getState().phase).toBe('PAUSED');
    engine.step(0.5);
    expect(engine.getState().tickCount).toBe(t1);
    engine.togglePause();
    expect(engine.getState().phase).toBe('PLAYING');
    engine.step(0.05);
    expect(engine.getState().tickCount).toBeGreaterThan(t1);
  });

  it('restart cleanly resets HP, score, sector, turn, upgrades, and events', () => {
    const engine = makePlayingEngine(202);
    const s = getMutableState(engine);
    s.stats.score = 1234;
    s.gridPower = 1;
    s.upgrades.push('KINETIC_OVERDRIVE', 'THRUSTER_BOOST');
    s.turn = 4;
    s.sector.number = 4;
    s.phase = 'GAME_OVER';
    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.hp = 1;
    vanguard.moved = true;
    vanguard.acted = true;

    engine.restart(999);
    const fresh = engine.getState();
    expect(fresh.phase).toBe('PLAYING');
    expect(fresh.sector.number).toBe(1);
    expect(fresh.turn).toBe(1);
    expect(fresh.gridPower).toBe(5);
    expect(fresh.stats.score).toBe(0);
    expect(fresh.upgrades).toHaveLength(0);
    expect(fresh.seed).toBe(999);
    const freshVan = fresh.units.find((u) => u.id === 'mech-vanguard')!;
    expect(freshVan.hp).toBe(5);
    expect(freshVan.moved).toBe(false);
    expect(freshVan.acted).toBe(false);
    expect(engine.drainEvents()).toHaveLength(1); // TURN_START
  });
});

describe('Movement BFS & Undo', () => {
  it('respects walls, chasms, and undoMove restores position', () => {
    const engine = makePlayingEngine(12);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);
    s.units.push(createEnemyUnit('dummy', 'STALKER', 7, 7));

    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 2;
    vanguard.y = 2;
    vanguard.visualX = 2;
    vanguard.visualY = 2;
    vanguard.moveRange = 2;
    s.selectedMechId = vanguard.id;
    s.activeMode = 'MOVE';

    // Surround right with wall and down with chasm
    getTile(s, 3, 2)!.type = 'WALL';
    getTile(s, 2, 3)!.type = 'CHASM';

    const reachable = getReachableTiles(s, vanguard);
    expect(reachable.some((p) => p.x === 3 && p.y === 2)).toBe(false);
    expect(reachable.some((p) => p.x === 2 && p.y === 3)).toBe(false);
    expect(reachable.some((p) => p.x === 1 && p.y === 2)).toBe(true);

    // Move left 1 tile and auto-arm PRIMARY
    expect(engine.handleTileAction(1, 2)).toBe(true);
    expect(vanguard.x).toBe(1);
    expect(vanguard.y).toBe(2);
    expect(vanguard.moved).toBe(true);
    expect(s.activeMode).toBe('PRIMARY');

    // Undo move restores original tile
    expect(engine.undoMove()).toBe(true);
    expect(vanguard.x).toBe(2);
    expect(vanguard.y).toBe(2);
    expect(vanguard.moved).toBe(false);
    expect(s.activeMode).toBe('MOVE');
  });
});

describe('Abilities, Collisions, Hazards & Chasm Ring-Outs', () => {
  it('RAM_CANNON damages enemy and deals wall collision slam damage', () => {
    const engine = makePlayingEngine(55);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 1;
    vanguard.y = 3;
    const stalker = createEnemyUnit('e1', 'STALKER', 3, 3);
    stalker.hp = 3;
    stalker.maxHp = 3;
    s.units.push(stalker);
    getTile(s, 4, 3)!.type = 'WALL';

    const events: GameEvent[] = [];
    // Preview should not mutate state
    const preview = previewAction(s, vanguard, 'PRIMARY', 3, 3);
    expect(preview.valid).toBe(true);
    expect(preview.totalEnemyDamage).toBe(2); // 1 cannon + 1 wall slam
    expect(stalker.hp).toBe(3);

    expect(executeAbility(s, vanguard, 'RAM_CANNON', 3, 3, events)).toBe(true);
    expect(stalker.hp).toBe(1);
    expect(stalker.x).toBe(3);
    expect(events.some((e) => e.type === 'COLLISION')).toBe(true);
  });

  it('pushing ground enemy into chasm kills instantly, while flying Wasp survives and mech uses emergency thrusters', () => {
    const engine = makePlayingEngine(77);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    getTile(s, 4, 4)!.type = 'CHASM';
    const stalker = createEnemyUnit('e-ground', 'STALKER', 3, 4);
    s.units.push(stalker);
    const ev1: GameEvent[] = [];
    const res1 = pushUnit(s, stalker, 'RIGHT', 1, ev1);
    expect(res1.ringOut).toBe(true);
    expect(stalker.alive).toBe(false);
    expect(s.stats.ringOutKills).toBe(1);

    // Flying Wasp survives chasm
    const wasp = createEnemyUnit('e-wasp', 'WASP', 3, 4);
    s.units.push(wasp);
    const ev2: GameEvent[] = [];
    const res2 = pushUnit(s, wasp, 'RIGHT', 1, ev2);
    expect(res2.ringOut).toBe(false);
    expect(wasp.alive).toBe(true);
    expect(wasp.x).toBe(4);
    expect(wasp.y).toBe(4);

    // Player Mech uses emergency thrusters and takes 1 dmg without instant death
    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 4;
    vanguard.y = 3;
    vanguard.hp = 5;
    const ev3: GameEvent[] = [];
    pushUnit(s, vanguard, 'DOWN', 1, ev3);
    expect(vanguard.alive).toBe(true);
    expect(vanguard.hp).toBe(4);
    expect(vanguard.x).toBe(4);
    expect(vanguard.y).toBe(3);
  });

  it('MAG_HOOK pulls enemy into chasm for ring-out and winches mech to wall', () => {
    const engine = makePlayingEngine(88);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const tempest = s.units.find((u) => u.id === 'mech-tempest')!;
    tempest.x = 1;
    tempest.y = 4;
    getTile(s, 3, 4)!.type = 'CHASM';
    const shooter = createEnemyUnit('e-shoot', 'SHOOTER', 5, 4);
    s.units.push(shooter);

    const ev1: GameEvent[] = [];
    expect(executeAbility(s, tempest, 'MAG_HOOK', 5, 4, ev1)).toBe(true);
    expect(shooter.alive).toBe(false);
    expect(ev1.some((e) => e.type === 'RING_OUT')).toBe(true);

    // Winch toward a wall
    tempest.acted = false;
    tempest.moved = false;
    getTile(s, 1, 0)!.type = 'WALL';
    const ev2: GameEvent[] = [];
    expect(executeAbility(s, tempest, 'MAG_HOOK', 1, 0, ev2)).toBe(true);
    expect(tempest.x).toBe(1);
    expect(tempest.y).toBe(1);
  });

  it('FLUX_SHIELD shields target, blocks damage, and blasts adjacent enemies', () => {
    const engine = makePlayingEngine(99);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 3;
    vanguard.y = 3;
    const stalker = createEnemyUnit('e-adj', 'STALKER', 4, 3);
    s.units.push(stalker);

    const ev: GameEvent[] = [];
    expect(executeAbility(s, vanguard, 'FLUX_SHIELD', 3, 3, ev)).toBe(true);
    expect(vanguard.shielded).toBe(true);
    expect(stalker.x).toBe(5);

    // Shield absorbs next hit
    const beforeHp = vanguard.hp;
    damageUnit(s, vanguard, 2, ev);
    expect(vanguard.hp).toBe(beforeHp);
    expect(vanguard.shielded).toBe(false);
    expect(s.stats.damagePrevented).toBe(2);
  });

  it('ARC_MORTAR damages center tile and pushes all 4 adjacent units outward', () => {
    const engine = makePlayingEngine(123);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const tempest = s.units.find((u) => u.id === 'mech-tempest')!;
    tempest.x = 1;
    tempest.y = 4;

    const center = createEnemyUnit('c', 'STALKER', 4, 4);
    center.hp = 3;
    const north = createEnemyUnit('n', 'STALKER', 4, 3);
    const south = createEnemyUnit('s', 'STALKER', 4, 5);
    const east = createEnemyUnit('e', 'STALKER', 5, 4);
    const west = createEnemyUnit('w', 'STALKER', 3, 4);
    s.units.push(center, north, south, east, west);

    const ev: GameEvent[] = [];
    expect(executeAbility(s, tempest, 'ARC_MORTAR', 4, 4, ev)).toBe(true);
    expect(center.hp).toBe(2);
    expect(north.y).toBe(2);
    expect(south.y).toBe(6);
    expect(east.x).toBe(6);
    expect(west.x).toBe(2);
  });

  it('pullUnitToward stops cleanly before solid walls', () => {
    const engine = makePlayingEngine(124);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const tempest = s.units.find((u) => u.id === 'mech-tempest')!;
    tempest.x = 1;
    tempest.y = 2;
    const enemy = createEnemyUnit('e', 'STALKER', 5, 2);
    s.units.push(enemy);
    getTile(s, 3, 2)!.type = 'WALL';
    const ev: GameEvent[] = [];
    pullUnitToward(s, enemy, tempest, ev);
    expect(enemy.x).toBe(4);
  });
});

describe('Enemy Crossfire & Turn Resolution', () => {
  it('redirected enemy laser kills another enemy for CROSSFIRE and dead enemy skips attack', () => {
    const engine = makePlayingEngine(303);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    const shooter = createEnemyUnit('e-shoot', 'SHOOTER', 6, 3, 'LEFT');
    shooter.intent = {
      kind: 'LASER',
      direction: 'LEFT',
      damage: 2,
      push: false,
      tiles: [{ x: 5, y: 3 }, { x: 4, y: 3 }, { x: 3, y: 3 }],
      origin: { x: 6, y: 3 },
      label: 'RAIL 2',
    };
    const victim = createEnemyUnit('e-victim', 'STALKER', 4, 3, 'LEFT');
    victim.hp = 2;
    victim.intent = {
      kind: 'MELEE',
      direction: 'LEFT',
      damage: 1,
      push: true,
      tiles: [{ x: 3, y: 3 }],
      origin: { x: 4, y: 3 },
      label: 'CLAW 1',
    };
    s.units.push(shooter, victim);

    const ev: GameEvent[] = [];
    executeSingleEnemyAttack(s, shooter, ev);
    expect(victim.alive).toBe(false);
    expect(s.stats.crossfireKills).toBe(1);
    expect(ev.some((e) => e.type === 'CROSSFIRE')).toBe(true);

    // Dead victim must skip its attack
    const ran = executeSingleEnemyAttack(s, victim, ev);
    expect(ran).toBe(false);
  });
});

describe('Progression, Upgrades, Game Over & Victory', () => {
  it('transitions to UPGRADE after clearing Sector 1 and applies upgrades properly', () => {
    const engine = makePlayingEngine(404);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    // Place 1 HP enemy in front of Vanguard
    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 1;
    vanguard.y = 4;
    const lastEnemy = createEnemyUnit('last', 'STALKER', 3, 4);
    lastEnemy.hp = 1;
    s.units.push(lastEnemy);

    // Fire RAM_CANNON to clear sector early
    expect(engine.handleTileAction(3, 4)).toBe(true);
    expect(s.turnSubPhase).toBe('SECTOR_TRANSITION');
    for (let i = 0; i < 12; i++) {
      engine.step(0.05);
    }
    expect(engine.getState().phase).toBe('UPGRADE');
    expect(engine.getState().upgradeChoices).toHaveLength(3);

    // Test immediate upgrades
    const beforeGrid = s.maxGridPower;
    applyUpgradeImmediate(s, 'REINFORCED_GRID');
    expect(s.maxGridPower).toBe(beforeGrid + 1);

    const beforeMove = vanguard.moveRange;
    applyUpgradeImmediate(s, 'THRUSTER_BOOST');
    expect(vanguard.moveRange).toBe(beforeMove + 1);

    applyUpgradeImmediate(s, 'KINETIC_OVERDRIVE');
    applyUpgradeImmediate(s, 'PHASE_CAPACITOR');

    // Verify drafted upgrade deploys into Sector 2
    const pick = engine.getState().upgradeChoices[0]!;
    expect(engine.chooseUpgrade(pick)).toBe(true);
    expect(engine.getState().phase).toBe('PLAYING');
    expect(engine.getState().sector.number).toBe(2);
    expect(engine.getState().upgrades).toContain(pick);
  });

  it('triggers VICTORY when clearing final Sector 6', () => {
    const engine = makePlayingEngine(505);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    s.sector.number = TOTAL_SECTORS;
    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    vanguard.x = 1;
    vanguard.y = 4;
    const boss = createEnemyUnit('boss', 'BOSS', 3, 4);
    boss.hp = 1;
    s.units.push(boss);

    expect(engine.handleTileAction(3, 4)).toBe(true);
    expect(engine.getState().phase).toBe('VICTORY');
    expect(engine.getState().stats.score).toBeGreaterThan(1000);
  });

  it('triggers GAME_OVER when gridPower hits 0 or both mechs fall', () => {
    const engine1 = makePlayingEngine(606);
    const s1 = getMutableState(engine1);
    s1.gridPower = 1;
    getTile(s1, 2, 3)!.type = 'RELAY';
    getTile(s1, 2, 3)!.hp = 1;
    getTile(s1, 2, 3)!.shielded = false;
    const shooter = createEnemyUnit('sh', 'SHOOTER', 4, 3, 'LEFT');
    shooter.intent = {
      kind: 'LASER',
      direction: 'LEFT',
      damage: 1,
      push: false,
      tiles: [{ x: 3, y: 3 }, { x: 2, y: 3 }],
      origin: { x: 4, y: 3 },
      label: 'RAIL 1',
    };
    s1.units.push(shooter);
    s1.enemyQueue = [shooter.id];
    s1.enemyAttackIndex = 0;
    s1.enemyActionDelay = 0;
    s1.turnSubPhase = 'ENEMY_TURN';
    engine1.step(0.05);
    expect(engine1.getState().gridPower).toBe(0);
    expect(engine1.getState().phase).toBe('GAME_OVER');

    // Both mechs down -> GAME_OVER
    const engine2 = makePlayingEngine(607);
    const s2 = getMutableState(engine2);
    const ev: GameEvent[] = [];
    for (const m of s2.units.filter((u) => u.team === 'PLAYER')) {
      damageUnit(s2, m, 99, ev);
    }
    engine2.endPlayerTurn();
    for (let i = 0; i < 10; i++) {
      engine2.step(0.05);
    }
    expect(engine2.getState().phase).toBe('GAME_OVER');
  });
});

describe('Onboarding Helpers', () => {
  it('walks getTutorialPrompt cleanly across Steps 1 -> 2 -> 3 -> 4 in Sector 1 Turn 1', () => {
    const engine = makePlayingEngine(808);
    const s = getMutableState(engine);

    const step1 = getTutorialPrompt(s);
    expect(step1?.step).toBe(1);
    expect(step1?.highlightTiles.length).toBeGreaterThan(0);

    const vanguard = s.units.find((u) => u.id === 'mech-vanguard')!;
    const tempest = s.units.find((u) => u.id === 'mech-tempest')!;

    vanguard.moved = true;
    const step2 = getTutorialPrompt(s);
    expect(step2?.step).toBe(2);

    vanguard.acted = true;
    const step3 = getTutorialPrompt(s);
    expect(step3?.step).toBe(3);

    tempest.moved = true;
    tempest.acted = true;
    const step4 = getTutorialPrompt(s);
    expect(step4?.step).toBe(4);
    expect(step4?.highlightEndTurn).toBe(true);

    // Tutorial prompts turn off after Turn 1
    s.turn = 2;
    expect(getTutorialPrompt(s)).toBeNull();
  });

  it('inspectBoardTile describes relays, pits, mines, enemies, and threatened floor tiles', () => {
    const engine = makePlayingEngine(809);
    const s = getMutableState(engine);
    setFloorArena(s);
    clearEnemies(s);

    getTile(s, 2, 2)!.type = 'RELAY';
    getTile(s, 2, 2)!.hp = 2;
    getTile(s, 2, 2)!.maxHp = 2;
    getTile(s, 3, 3)!.type = 'CHASM';
    getTile(s, 4, 4)!.type = 'MINE';

    const shooter = createEnemyUnit('sh-insp', 'SHOOTER', 6, 5, 'LEFT');
    shooter.intent = {
      kind: 'LASER',
      direction: 'LEFT',
      damage: 1,
      push: false,
      tiles: [{ x: 5, y: 5 }, { x: 4, y: 5 }],
      origin: { x: 6, y: 5 },
      label: 'RAIL 1',
    };
    s.units.push(shooter);

    expect(inspectBoardTile(s, 2, 2).title).toContain('POWER RELAY');
    expect(inspectBoardTile(s, 3, 3).title).toBe('ABYSSAL PIT');
    expect(inspectBoardTile(s, 4, 4).title).toBe('PROXIMITY MINE');
    expect(inspectBoardTile(s, 6, 5).title).toContain('Railhound');
    expect(inspectBoardTile(s, 5, 5).title).toContain('DANGER TILE');
    expect(inspectBoardTile(s, 0, 0).title).toBe('OPEN DECK');
  });

  it('describeMechAbility reflects active upgrades', () => {
    const engine = makePlayingEngine(810);
    const s = getMutableState(engine);

    expect(describeMechAbility(s, 'RAM_CANNON')).toContain('1 DMG + Push 1');
    expect(describeMechAbility(s, 'MAG_HOOK')).toContain('1 DMG');

    applyUpgradeImmediate(s, 'HIGH_YIELD_SHELLS');
    applyUpgradeImmediate(s, 'PHASE_CAPACITOR');
    applyUpgradeImmediate(s, 'CHAIN_HOOK');

    expect(describeMechAbility(s, 'RAM_CANNON')).toContain('2 DMG + Push 2');
    expect(describeMechAbility(s, 'ARC_MORTAR')).toContain('2 DMG');
    expect(describeMechAbility(s, 'MAG_HOOK')).toContain('2 DMG + Splash');
  });
});

