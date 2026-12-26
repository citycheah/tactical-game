import { SeededRng } from './rng';
import {
  GRID_SIZE,
  type EnemyKind,
  type PendingSpawn,
  type SectorInfo,
  type Tile,
  type TileType,
  type Unit,
  type Vec2,
} from './types';

export interface EnemyArchetype {
  kind: EnemyKind;
  name: string;
  hp: number;
  moveRange: number;
  flying: boolean;
  damage: number;
  scoreValue: number;
}

export const ENEMY_ARCHETYPES: Readonly<Record<EnemyKind, EnemyArchetype>> = {
  STALKER: {
    kind: 'STALKER',
    name: 'Stalker',
    hp: 2,
    moveRange: 3,
    flying: false,
    damage: 1,
    scoreValue: 100,
  },
  SHOOTER: {
    kind: 'SHOOTER',
    name: 'Railhound',
    hp: 2,
    moveRange: 2,
    flying: false,
    damage: 1,
    scoreValue: 130,
  },
  ARTILLERY: {
    kind: 'ARTILLERY',
    name: 'Bombard',
    hp: 3,
    moveRange: 2,
    flying: false,
    damage: 2,
    scoreValue: 160,
  },
  WASP: {
    kind: 'WASP',
    name: 'Wasp',
    hp: 2,
    moveRange: 4,
    flying: true,
    damage: 1,
    scoreValue: 140,
  },
  MINI_BOSS: {
    kind: 'MINI_BOSS',
    name: 'Apex Crusher',
    hp: 6,
    moveRange: 2,
    flying: false,
    damage: 2,
    scoreValue: 400,
  },
  BOSS: {
    kind: 'BOSS',
    name: 'Omega Titan',
    hp: 10,
    moveRange: 2,
    flying: false,
    damage: 2,
    scoreValue: 900,
  },
};

export const SECTOR_DEFS: readonly SectorInfo[] = [
  {
    number: 1,
    name: 'Relay Outpost',
    biome: 'OUTPOST',
    turnsToSurvive: 3,
    isBoss: false,
    isMiniBoss: false,
  },
  {
    number: 2,
    name: 'Slag Foundry',
    biome: 'FOUNDRY',
    turnsToSurvive: 3,
    isBoss: false,
    isMiniBoss: false,
  },
  {
    number: 3,
    name: 'Rift Canyon',
    biome: 'CANYON',
    turnsToSurvive: 4,
    isBoss: false,
    isMiniBoss: true,
    bossName: 'Apex Crusher',
  },
  {
    number: 4,
    name: 'Arc Reactor',
    biome: 'REACTOR',
    turnsToSurvive: 4,
    isBoss: false,
    isMiniBoss: false,
  },
  {
    number: 5,
    name: 'Fracture Bridge',
    biome: 'BRIDGE',
    turnsToSurvive: 4,
    isBoss: false,
    isMiniBoss: false,
  },
  {
    number: 6,
    name: 'Omega Citadel',
    biome: 'CITADEL',
    turnsToSurvive: 5,
    isBoss: true,
    isMiniBoss: false,
    bossName: 'Omega Titan',
  },
];

interface SectorBlueprint {
  rows: string[];
  mechSpawns: [Vec2, Vec2];
  initialEnemies: Array<{ kind: EnemyKind; x: number; y: number }>;
  wavePool: EnemyKind[];
  spawnsPerWave: number;
}

/**
 * Tile legend:
 * . FLOOR   # WALL   R RELAY   C CHASM   L LAVA   M MINE   + REPAIR_PAD
 */
const SECTOR_BLUEPRINTS: Readonly<Record<number, SectorBlueprint>> = {
  1: {
    rows: [
      '........',
      '..#..C..',
      '.....C..',
      '..R..M..',
      '........',
      '..+..R..',
      '..#.....',
      '........',
    ],
    mechSpawns: [
      { x: 1, y: 4 },
      { x: 3, y: 6 },
    ],
    initialEnemies: [
      { kind: 'STALKER', x: 5, y: 4 },
      { kind: 'SHOOTER', x: 6, y: 1 },
    ],
    wavePool: ['STALKER', 'SHOOTER'],
    spawnsPerWave: 1,
  },
  2: {
    rows: [
      '..L..L..',
      '..#..M..',
      '.....L..',
      '..R..#..',
      '........',
      '..R..+..',
      '..L..C..',
      '........',
    ],
    mechSpawns: [
      { x: 1, y: 3 },
      { x: 3, y: 6 },
    ],
    initialEnemies: [
      { kind: 'STALKER', x: 5, y: 4 },
      { kind: 'SHOOTER', x: 6, y: 2 },
      { kind: 'WASP', x: 7, y: 5 },
    ],
    wavePool: ['STALKER', 'SHOOTER', 'WASP'],
    spawnsPerWave: 2,
  },
  3: {
    rows: [
      '...CC...',
      '..#..#..',
      '....M...',
      '.R..C..+',
      '........',
      '.R..C...',
      '..#..M..',
      '...CC...',
    ],
    mechSpawns: [
      { x: 2, y: 4 },
      { x: 2, y: 5 },
    ],
    initialEnemies: [
      { kind: 'MINI_BOSS', x: 6, y: 4 },
      { kind: 'SHOOTER', x: 6, y: 1 },
      { kind: 'WASP', x: 5, y: 6 },
    ],
    wavePool: ['STALKER', 'WASP', 'ARTILLERY'],
    spawnsPerWave: 1,
  },
  4: {
    rows: [
      '........',
      '.#..M.#.',
      '..L..L..',
      '.R....R.',
      '...CC...',
      '..+..L..',
      '.#..M.#.',
      '........',
    ],
    mechSpawns: [
      { x: 1, y: 5 },
      { x: 4, y: 6 },
    ],
    initialEnemies: [
      { kind: 'ARTILLERY', x: 6, y: 2 },
      { kind: 'SHOOTER', x: 5, y: 3 },
      { kind: 'STALKER', x: 3, y: 1 },
    ],
    wavePool: ['SHOOTER', 'ARTILLERY', 'WASP', 'STALKER'],
    spawnsPerWave: 2,
  },
  5: {
    rows: [
      '.CC..CC.',
      '........',
      '..#..#..',
      '.R..M..R',
      '..L..L..',
      '....+...',
      '.C.M..C.',
      '........',
    ],
    mechSpawns: [
      { x: 2, y: 5 },
      { x: 5, y: 6 },
    ],
    initialEnemies: [
      { kind: 'WASP', x: 6, y: 1 },
      { kind: 'ARTILLERY', x: 5, y: 2 },
      { kind: 'SHOOTER', x: 3, y: 2 },
      { kind: 'STALKER', x: 6, y: 4 },
    ],
    wavePool: ['WASP', 'ARTILLERY', 'SHOOTER', 'STALKER'],
    spawnsPerWave: 2,
  },
  6: {
    rows: [
      '..C..C..',
      '.#..M.#.',
      '....L...',
      '.R..#..R',
      '..L..L..',
      '.R..+...',
      '..M..C..',
      '........',
    ],
    mechSpawns: [
      { x: 2, y: 5 },
      { x: 3, y: 7 },
    ],
    initialEnemies: [
      { kind: 'BOSS', x: 6, y: 4 },
      { kind: 'SHOOTER', x: 6, y: 1 },
      { kind: 'WASP', x: 7, y: 6 },
    ],
    wavePool: ['STALKER', 'SHOOTER', 'WASP', 'ARTILLERY'],
    spawnsPerWave: 1,
  },
};

function charToTileType(ch: string): TileType {
  switch (ch) {
    case '#':
      return 'WALL';
    case 'R':
      return 'RELAY';
    case 'C':
      return 'CHASM';
    case 'L':
      return 'LAVA';
    case 'M':
      return 'MINE';
    case '+':
      return 'REPAIR_PAD';
    default:
      return 'FLOOR';
  }
}

export function buildSectorTiles(
  sectorNumber: number,
  shieldRelays: boolean,
  rng: SeededRng,
): Tile[][] {
  const bp = SECTOR_BLUEPRINTS[sectorNumber] ?? SECTOR_BLUEPRINTS[1]!;
  const tiles: Tile[][] = [];
  for (let y = 0; y < GRID_SIZE; y++) {
    const row: Tile[] = [];
    const rowStr = bp.rows[y] ?? '........';
    for (let x = 0; x < GRID_SIZE; x++) {
      const type = charToTileType(rowStr[x] ?? '.');
      const isRelay = type === 'RELAY';
      row.push({
        x,
        y,
        type,
        hp: isRelay ? 2 : 0,
        maxHp: isRelay ? 2 : 0,
        shielded: isRelay && shieldRelays,
        phase: rng.next() * Math.PI * 2,
      });
    }
    tiles.push(row);
  }
  return tiles;
}

export function getSectorBlueprint(sectorNumber: number): SectorBlueprint {
  return SECTOR_BLUEPRINTS[sectorNumber] ?? SECTOR_BLUEPRINTS[1]!;
}

export function createPlayerMechs(spawns: [Vec2, Vec2]): Unit[] {
  return [
    {
      id: 'mech-vanguard',
      name: 'AEGIS-01',
      team: 'PLAYER',
      mechKind: 'VANGUARD',
      x: spawns[0].x,
      y: spawns[0].y,
      visualX: spawns[0].x,
      visualY: spawns[0].y,
      facing: 'RIGHT',
      hp: 5,
      maxHp: 5,
      shielded: false,
      flying: false,
      moveRange: 3,
      primaryAbility: 'RAM_CANNON',
      secondaryAbility: 'FLUX_SHIELD',
      moved: false,
      acted: false,
      momentumUsed: false,
      hitFlash: 0,
      intent: null,
      spawnAnim: 1,
      alive: true,
    },
    {
      id: 'mech-tempest',
      name: 'STRIKER-02',
      team: 'PLAYER',
      mechKind: 'TEMPEST',
      x: spawns[1].x,
      y: spawns[1].y,
      visualX: spawns[1].x,
      visualY: spawns[1].y,
      facing: 'RIGHT',
      hp: 4,
      maxHp: 4,
      shielded: false,
      flying: false,
      moveRange: 4,
      primaryAbility: 'ARC_MORTAR',
      secondaryAbility: 'MAG_HOOK',
      moved: false,
      acted: false,
      momentumUsed: false,
      hitFlash: 0,
      intent: null,
      spawnAnim: 1,
      alive: true,
    },
  ];
}

export function createEnemyUnit(
  id: string,
  kind: EnemyKind,
  x: number,
  y: number,
  facing: 'LEFT' | 'RIGHT' | 'UP' | 'DOWN' = 'LEFT',
): Unit {
  const arch = ENEMY_ARCHETYPES[kind];
  return {
    id,
    name: arch.name,
    team: 'ENEMY',
    enemyKind: kind,
    x,
    y,
    visualX: x,
    visualY: y,
    facing,
    hp: arch.hp,
    maxHp: arch.hp,
    shielded: false,
    flying: arch.flying,
    moveRange: arch.moveRange,
    moved: false,
    acted: false,
    momentumUsed: false,
    hitFlash: 0,
    intent: null,
    spawnAnim: 0,
    alive: true,
  };
}

export function pickReinforcementSpawns(
  tiles: Tile[][],
  units: readonly Unit[],
  existingSpawns: readonly PendingSpawn[],
  sectorNumber: number,
  rng: SeededRng,
): PendingSpawn[] {
  const bp = getSectorBlueprint(sectorNumber);
  const candidates: Vec2[] = [];
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 3; x < GRID_SIZE; x++) {
      const tile = tiles[y]?.[x];
      if (!tile) continue;
      if (tile.type === 'WALL' || tile.type === 'RELAY' || tile.type === 'CHASM') continue;
      if (tile.type === 'LAVA') continue;
      const occupied = units.some((u) => u.alive && u.x === x && u.y === y);
      const reserved = existingSpawns.some((s) => s.x === x && s.y === y);
      if (!occupied && !reserved) {
        candidates.push({ x, y });
      }
    }
  }
  const shuffled = rng.shuffle(candidates);
  const spawns: PendingSpawn[] = [];
  for (let i = 0; i < bp.spawnsPerWave && i < shuffled.length; i++) {
    const pos = shuffled[i]!;
    const kind = rng.pick(bp.wavePool);
    spawns.push({
      x: pos.x,
      y: pos.y,
      enemyKind: kind,
      turnsRemaining: 1,
    });
  }
  return spawns;
}
