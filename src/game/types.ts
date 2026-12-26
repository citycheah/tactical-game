export const GRID_SIZE = 8;
export const TOTAL_SECTORS = 6;
export const FIXED_DT = 1 / 60;
export const MAX_DT = 0.1;

export type GamePhase =
  | 'TITLE'
  | 'PLAYING'
  | 'PAUSED'
  | 'UPGRADE'
  | 'GAME_OVER'
  | 'VICTORY';

export type TurnSubPhase =
  | 'PLAYER_INPUT'
  | 'ANIMATING_ACTION'
  | 'ENEMY_TURN'
  | 'SPAWN_PHASE'
  | 'SECTOR_TRANSITION';

export type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export interface Vec2 {
  x: number;
  y: number;
}

export const DIRECTIONS: readonly Direction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];

export const DIR_DELTA: Readonly<Record<Direction, Vec2>> = {
  UP: { x: 0, y: -1 },
  DOWN: { x: 0, y: 1 },
  LEFT: { x: -1, y: 0 },
  RIGHT: { x: 1, y: 0 },
};

export type TileType =
  | 'FLOOR'
  | 'WALL'
  | 'RELAY'
  | 'CHASM'
  | 'LAVA'
  | 'MINE'
  | 'REPAIR_PAD';

export interface Tile {
  x: number;
  y: number;
  type: TileType;
  /** Remaining HP for destructible RELAY tiles (0..2). */
  hp: number;
  maxHp: number;
  shielded: boolean;
  /** Visual glow pulse offset in radians. */
  phase: number;
}

export type UnitTeam = 'PLAYER' | 'ENEMY';

export type MechKind = 'VANGUARD' | 'TEMPEST';

export type EnemyKind =
  | 'STALKER'
  | 'SHOOTER'
  | 'ARTILLERY'
  | 'WASP'
  | 'MINI_BOSS'
  | 'BOSS';

export type AbilityId = 'RAM_CANNON' | 'FLUX_SHIELD' | 'ARC_MORTAR' | 'MAG_HOOK';

export type ActionMode = 'MOVE' | 'PRIMARY' | 'SECONDARY';

export interface AbilityDef {
  id: AbilityId;
  name: string;
  shortName: string;
  description: string;
  rangeLabel: string;
}

export const ABILITY_DEFS: Readonly<Record<AbilityId, AbilityDef>> = {
  RAM_CANNON: {
    id: 'RAM_CANNON',
    name: 'Ram Cannon',
    shortName: 'RAM',
    description: 'Fires a kinetic slug along a line (4 tiles). Damages & pushes hit unit 1 tile away.',
    rangeLabel: 'Line 1-4',
  },
  FLUX_SHIELD: {
    id: 'FLUX_SHIELD',
    name: 'Flux Shield',
    shortName: 'SHIELD',
    description: 'Shields self, ally, or Relay (range 2). On a Mech, blasts adjacent enemies back.',
    rangeLabel: 'Dist 0-2',
  },
  ARC_MORTAR: {
    id: 'ARC_MORTAR',
    name: 'Arc Mortar',
    shortName: 'MORTAR',
    description: 'Lobs a shell over walls (dist 2-5). Damages center & pushes all 4 adjacent tiles out.',
    rangeLabel: 'Lob 2-5',
  },
  MAG_HOOK: {
    id: 'MAG_HOOK',
    name: 'Mag Hook',
    shortName: 'HOOK',
    description: 'Pulls first unit in line (5 tiles) adjacent & shocks enemies. Winches to walls/relays.',
    rangeLabel: 'Line 1-5',
  },
};

export interface TelegraphIntent {
  kind: 'MELEE' | 'LASER' | 'MORTAR' | 'RAM' | 'CLEAVE' | 'DUAL_BEAM';
  direction: Direction;
  damage: number;
  push: boolean;
  /** Tiles threatened when the attack executes. */
  tiles: Vec2[];
  /** Optional origin tile for beam/projectile visuals. */
  origin: Vec2;
  /** Optional target center (used for MORTAR / locked attacks). */
  target?: Vec2;
  label: string;
}

export interface Unit {
  id: string;
  name: string;
  team: UnitTeam;
  mechKind?: MechKind;
  enemyKind?: EnemyKind;
  x: number;
  y: number;
  /** Smoothly interpolated visual position in grid coordinates. */
  visualX: number;
  visualY: number;
  facing: Direction;
  hp: number;
  maxHp: number;
  shielded: boolean;
  flying: boolean;
  moveRange: number;
  /** Player-only ability slots. */
  primaryAbility?: AbilityId;
  secondaryAbility?: AbilityId;
  /** Per-turn flags. */
  moved: boolean;
  acted: boolean;
  /** Set when Momentum Surge already refunded a move this turn. */
  momentumUsed: boolean;
  /** Visual feedback flash timer (seconds). */
  hitFlash: number;
  /** Enemy-only telegraphed intent. */
  intent: TelegraphIntent | null;
  /** Enemy spawn drop-in indicator (0..1). */
  spawnAnim: number;
  alive: boolean;
}

export interface PendingSpawn {
  x: number;
  y: number;
  enemyKind: EnemyKind;
  turnsRemaining: number;
}

export type UpgradeId =
  | 'KINETIC_OVERDRIVE'
  | 'REINFORCED_GRID'
  | 'THRUSTER_BOOST'
  | 'HIGH_YIELD_SHELLS'
  | 'REACTIVE_AEGIS'
  | 'PHASE_CAPACITOR'
  | 'CHAIN_HOOK'
  | 'MOMENTUM_SURGE'
  | 'GRID_REPAIR_DRONE';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  tagline: string;
  description: string;
  synergy: string;
  rarity: 'COMMON' | 'RARE';
}

export interface MoveUndoSnapshot {
  mechId: string;
  fromX: number;
  fromY: number;
  fromFacing: Direction;
  wasMomentumRefunded: boolean;
}

export interface RunStats {
  score: number;
  enemiesDefeated: number;
  collisionKills: number;
  ringOutKills: number;
  crossfireKills: number;
  damagePrevented: number;
  turnsTaken: number;
  relaysLost: number;
  perfectSectors: number;
}

export type GameEventType =
  | 'CURSOR'
  | 'SELECT'
  | 'MOVE'
  | 'ABILITY_RAM'
  | 'ABILITY_SHIELD'
  | 'ABILITY_MORTAR'
  | 'ABILITY_HOOK'
  | 'HIT'
  | 'COLLISION'
  | 'RING_OUT'
  | 'HAZARD'
  | 'CROSSFIRE'
  | 'SHIELD_BLOCK'
  | 'HEAL'
  | 'KILL'
  | 'ENEMY_ATTACK'
  | 'RELAY_HIT'
  | 'SPAWN'
  | 'TURN_START'
  | 'SECTOR_CLEAR'
  | 'UPGRADE_PICK'
  | 'VICTORY'
  | 'GAME_OVER'
  | 'CALLOUT';

export interface GameEvent {
  type: GameEventType;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  value?: number;
  text?: string;
  color?: string;
  heavy?: boolean;
  unitId?: string;
}

export interface PreviewArrow {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  kind: 'PUSH' | 'PULL' | 'COLLIDE' | 'CHASM' | 'WINCH';
}

export interface PreviewBadge {
  x: number;
  y: number;
  text: string;
  color: string;
}

export interface ActionPreview {
  valid: boolean;
  mode: ActionMode;
  targetX: number;
  targetY: number;
  affectedTiles: Vec2[];
  arrows: PreviewArrow[];
  badges: PreviewBadge[];
  projectilePath?: Vec2[];
  /** Non-zero estimated damage summary for UI. */
  totalEnemyDamage: number;
  kills: number;
  label: string;
}

export interface SectorInfo {
  number: number;
  name: string;
  biome: 'OUTPOST' | 'FOUNDRY' | 'CANYON' | 'REACTOR' | 'BRIDGE' | 'CITADEL';
  turnsToSurvive: number;
  isBoss: boolean;
  isMiniBoss: boolean;
  bossName?: string;
}

export interface ActiveAnimation {
  kind: 'PLAYER' | 'ENEMY' | 'SPAWN' | 'TRANSITION';
  timer: number;
  duration: number;
  enemyQueue?: string[];
  enemyStepTimer?: number;
}

export interface GameState {
  phase: GamePhase;
  previousPhase: GamePhase;
  turnSubPhase: TurnSubPhase;
  seed: number;
  rngState: number;
  sector: SectorInfo;
  turn: number;
  turnsRemaining: number;
  gridPower: number;
  maxGridPower: number;
  tiles: Tile[][];
  units: Unit[];
  pendingSpawns: PendingSpawn[];
  selectedMechId: string | null;
  activeMode: ActionMode;
  cursor: Vec2;
  undoSnapshot: MoveUndoSnapshot | null;
  upgrades: UpgradeId[];
  upgradeChoices: UpgradeId[];
  /** Tracks whether grid or mechs took hull damage this sector for bonuses. */
  sectorDamagedGrid: boolean;
  stats: RunStats;
  /** Monotonic elapsed simulation time in seconds. */
  elapsedTime: number;
  /** Count of fixed ticks processed. */
  tickCount: number;
  activeAnim: ActiveAnimation | null;
  /** Brief status banner string for HUD clarity. */
  bannerText: string;
  bannerTimer: number;
  /** Next unique unit id counter. */
  nextUnitNum: number;
  /** Enemy turn queue tracking. */
  enemyAttackIndex: number;
  enemyActionDelay: number;
  enemyQueue: string[];
  /** True when the player hit Undo eligibility check. */
  hasClearedSectorThisTick: boolean;
}
