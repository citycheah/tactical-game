import { executeSingleEnemyAttack, planEnemyTelegraphs } from './ai';
import {
  executeAbility,
  facingToward,
  getAbilityByMode,
  getAbilityTargetTiles,
  getReachableTiles,
  getTile,
  getUnitAt,
  getUnitById,
  inBounds,
  previewAction,
  triggerTileEffect,
} from './combat';
import { SeededRng } from './rng';
import {
  SECTOR_DEFS,
  buildSectorTiles,
  createEnemyUnit,
  createPlayerMechs,
  getSectorBlueprint,
  pickReinforcementSpawns,
} from './sectors';
import {
  FIXED_DT,
  GRID_SIZE,
  MAX_DT,
  TOTAL_SECTORS,
  type ActionMode,
  type ActionPreview,
  type Direction,
  type GameEvent,
  type GameState,
  type Unit,
  type UpgradeId,
  DIR_DELTA,
} from './types';
import { applyUpgradeImmediate, hasUpgrade, rollUpgradeChoices } from './upgrades';

export class GameEngine {
  private state: GameState;
  private rng: SeededRng;
  private events: GameEvent[] = [];
  private accumulator = 0;

  constructor(seed = 1337) {
    this.rng = new SeededRng(seed);
    this.state = this.createInitialState(seed, 'TITLE');
  }

  private createInitialState(seed: number, phase: GameState['phase']): GameState {
    this.rng = new SeededRng(seed);
    const sector = SECTOR_DEFS[0]!;
    const bp = getSectorBlueprint(1);
    const tiles = buildSectorTiles(1, false, this.rng);
    const mechs = createPlayerMechs(bp.mechSpawns);
    const units: Unit[] = [...mechs];
    let nextUnitNum = 1;

    for (const def of bp.initialEnemies) {
      units.push(createEnemyUnit(`enemy-${nextUnitNum++}`, def.kind, def.x, def.y, 'LEFT'));
    }

    const state: GameState = {
      phase,
      previousPhase: phase,
      turnSubPhase: 'PLAYER_INPUT',
      seed,
      rngState: this.rng.getState(),
      sector: { ...sector },
      turn: 1,
      turnsRemaining: sector.turnsToSurvive,
      gridPower: 5,
      maxGridPower: 5,
      tiles,
      units,
      pendingSpawns: [],
      selectedMechId: mechs[0]?.id ?? null,
      activeMode: 'MOVE',
      cursor: { x: mechs[0]?.x ?? 1, y: mechs[0]?.y ?? 4 },
      undoSnapshot: null,
      upgrades: [],
      upgradeChoices: [],
      sectorDamagedGrid: false,
      stats: {
        score: 0,
        enemiesDefeated: 0,
        collisionKills: 0,
        ringOutKills: 0,
        crossfireKills: 0,
        damagePrevented: 0,
        turnsTaken: 0,
        relaysLost: 0,
        perfectSectors: 0,
      },
      elapsedTime: 0,
      tickCount: 0,
      activeAnim: null,
      bannerText: `SECTOR 1 — ${sector.name.toUpperCase()}`,
      bannerTimer: 2.0,
      nextUnitNum,
      enemyAttackIndex: 0,
      enemyActionDelay: 0,
      enemyQueue: [],
      hasClearedSectorThisTick: false,
    };

    // Plan Turn 1 enemy telegraphs immediately so the title screen & Turn 1 show live threat lines
    const initEvents: GameEvent[] = [];
    planEnemyTelegraphs(state, this.rng, initEvents);
    state.rngState = this.rng.getState();
    return state;
  }

  getState(): Readonly<GameState> {
    return this.state;
  }

  /** Returns and clears accumulated simulation events for renderer & audio. */
  drainEvents(): GameEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  private emit(event: GameEvent): void {
    this.events.push(event);
  }

  private setBanner(text: string, duration = 1.6): void {
    this.state.bannerText = text;
    this.state.bannerTimer = duration;
  }

  /** Starts a fresh run from Sector 1. */
  startNewGame(seed?: number): void {
    const nextSeed = seed ?? ((this.state.seed + 7919) >>> 0);
    this.events = [];
    this.accumulator = 0;
    this.state = this.createInitialState(nextSeed, 'PLAYING');
    this.emit({ type: 'TURN_START', text: 'SECTOR 1' });
  }

  /** Clean restart resetting all state, score, HP, upgrades, timers, and events. */
  restart(seed?: number): void {
    this.startNewGame(seed);
  }

  returnToTitle(): void {
    this.events = [];
    this.accumulator = 0;
    this.state = this.createInitialState(this.state.seed, 'TITLE');
  }

  togglePause(): void {
    if (this.state.phase === 'PLAYING') {
      this.state.previousPhase = 'PLAYING';
      this.state.phase = 'PAUSED';
    } else if (this.state.phase === 'PAUSED') {
      this.state.phase = this.state.previousPhase === 'UPGRADE' ? 'UPGRADE' : 'PLAYING';
    }
  }

  /**
   * Fixed-timestep update loop with clamped dt (MAX_DT = 0.1s) so tab-switches never break timing.
   */
  step(rawDt: number): void {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const clampedDt = Math.min(rawDt, MAX_DT);

    if (this.state.phase === 'PAUSED') return;

    this.accumulator += clampedDt;
    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      this.fixedTick(FIXED_DT);
    }
  }

  private fixedTick(dt: number): void {
    const s = this.state;
    s.tickCount += 1;
    s.elapsedTime += dt;

    if (s.bannerTimer > 0) {
      s.bannerTimer = Math.max(0, s.bannerTimer - dt);
    }

    // Smooth visual interpolation toward logical grid coordinates
    const lerpRate = Math.min(1, dt * 16);
    for (const u of s.units) {
      u.visualX += (u.x - u.visualX) * lerpRate;
      u.visualY += (u.y - u.visualY) * lerpRate;
      if (Math.abs(u.x - u.visualX) < 0.005) u.visualX = u.x;
      if (Math.abs(u.y - u.visualY) < 0.005) u.visualY = u.y;
      if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
      if (u.spawnAnim < 1) u.spawnAnim = Math.min(1, u.spawnAnim + dt * 3.5);
    }

    if (s.phase !== 'PLAYING') return;

    if (s.turnSubPhase === 'ANIMATING_ACTION') {
      if (!s.activeAnim) {
        s.turnSubPhase = 'PLAYER_INPUT';
        return;
      }
      s.activeAnim.timer += dt;
      if (s.activeAnim.timer >= s.activeAnim.duration) {
        s.activeAnim = null;
        s.turnSubPhase = 'PLAYER_INPUT';
        this.checkEndConditions();
      }
    } else if (s.turnSubPhase === 'ENEMY_TURN') {
      s.enemyActionDelay -= dt;
      if (s.enemyActionDelay <= 0) {
        this.advanceEnemyTurnStep();
      }
    } else if (s.turnSubPhase === 'SECTOR_TRANSITION') {
      if (!s.activeAnim) {
        this.finishSectorTransition();
        return;
      }
      s.activeAnim.timer += dt;
      if (s.activeAnim.timer >= s.activeAnim.duration) {
        s.activeAnim = null;
        this.finishSectorTransition();
      }
    }
  }

  private getLivingMechs(): Unit[] {
    return this.state.units.filter((u) => u.alive && u.team === 'PLAYER');
  }

  private getLivingEnemies(): Unit[] {
    return this.state.units.filter((u) => u.alive && u.team === 'ENEMY');
  }

  getSelectedMech(): Unit | null {
    const m = getUnitById(this.state, this.state.selectedMechId);
    if (m && m.alive && m.team === 'PLAYER') return m;
    return this.getLivingMechs()[0] ?? null;
  }

  /** Moves keyboard/mouse tactical cursor to (x, y). */
  setCursor(x: number, y: number, emitAudio = false): void {
    if (!inBounds(x, y)) return;
    if (this.state.cursor.x === x && this.state.cursor.y === y) return;
    this.state.cursor.x = x;
    this.state.cursor.y = y;
    if (emitAudio && this.state.phase === 'PLAYING') {
      this.emit({ type: 'CURSOR', x, y });
    }
  }

  moveCursor(dir: Direction): void {
    if (this.state.phase !== 'PLAYING') return;
    const d = DIR_DELTA[dir];
    const nx = Math.max(0, Math.min(GRID_SIZE - 1, this.state.cursor.x + d.x));
    const ny = Math.max(0, Math.min(GRID_SIZE - 1, this.state.cursor.y + d.y));
    this.setCursor(nx, ny, true);
  }

  selectMech(mechId: string, snapCursor = false): void {
    if (this.state.phase !== 'PLAYING') return;
    const mech = getUnitById(this.state, mechId);
    if (!mech || !mech.alive || mech.team !== 'PLAYER') return;
    this.state.selectedMechId = mech.id;
    this.state.activeMode = !mech.moved ? 'MOVE' : !mech.acted ? 'PRIMARY' : 'MOVE';
    if (snapCursor) {
      this.state.cursor = { x: mech.x, y: mech.y };
    }
    this.emit({ type: 'SELECT', x: mech.x, y: mech.y, unitId: mech.id });
  }

  cycleMech(snapCursor = true): void {
    const mechs = this.getLivingMechs();
    if (mechs.length === 0) return;
    const idx = mechs.findIndex((m) => m.id === this.state.selectedMechId);
    const next = mechs[(idx + 1) % mechs.length]!;
    this.selectMech(next.id, snapCursor);
  }

  setActionMode(mode: ActionMode): void {
    if (this.state.phase !== 'PLAYING') return;
    const mech = this.getSelectedMech();
    if (!mech) return;
    if (mode === 'MOVE' && mech.moved) return;
    if ((mode === 'PRIMARY' || mode === 'SECONDARY') && mech.acted) return;
    this.state.activeMode = mode;
    this.emit({ type: 'CURSOR', x: mech.x, y: mech.y });
  }

  allMechsActed(): boolean {
    const mechs = this.getLivingMechs();
    return mechs.length > 0 && mechs.every((m) => m.acted);
  }

  getPreviewAtCursor(): ActionPreview {
    return previewAction(
      this.state,
      this.getSelectedMech(),
      this.state.activeMode,
      this.state.cursor.x,
      this.state.cursor.y,
    );
  }

  /**
   * Smart contextual action for both Mouse Click and Space key:
   * - Clicking another mech selects it (unless arming Flux Shield onto it).
   * - In MOVE mode: valid reachable tile moves & auto-arms PRIMARY.
   *   Clicking an enemy or valid PRIMARY target while !acted auto-fires PRIMARY!
   * - In PRIMARY/SECONDARY mode: fires ability if valid.
   * - When all mechs have acted, pressing Space/confirm ends the turn.
   */
  handleTileAction(tx: number, ty: number, fromKeyboard = false): boolean {
    const s = this.state;
    if (s.phase !== 'PLAYING') return false;

    // Snap-finish quick player animation so rapid clicks never drop
    if (s.turnSubPhase === 'ANIMATING_ACTION' && s.activeAnim?.kind === 'PLAYER') {
      s.activeAnim = null;
      s.turnSubPhase = 'PLAYER_INPUT';
    }
    if (s.turnSubPhase !== 'PLAYER_INPUT') return false;
    if (!inBounds(tx, ty)) return false;

    s.cursor = { x: tx, y: ty };

    if (fromKeyboard && this.allMechsActed()) {
      this.endPlayerTurn();
      return true;
    }

    const mech = this.getSelectedMech();
    if (!mech) return false;

    const clickedUnit = getUnitAt(s, tx, ty);

    // If Flux Shield is explicitly armed and targeting a player mech, cast it!
    if (
      s.activeMode === 'SECONDARY' &&
      mech.secondaryAbility === 'FLUX_SHIELD' &&
      !mech.acted &&
      clickedUnit?.team === 'PLAYER'
    ) {
      return this.tryFireAbility(mech, 'SECONDARY', tx, ty, fromKeyboard);
    }

    // Clicking another living mech selects it
    if (clickedUnit && clickedUnit.team === 'PLAYER' && clickedUnit.id !== mech.id) {
      this.selectMech(clickedUnit.id, false);
      return true;
    }

    // Explicit ability mode
    if (s.activeMode === 'PRIMARY' || s.activeMode === 'SECONDARY') {
      return this.tryFireAbility(mech, s.activeMode, tx, ty, fromKeyboard);
    }

    // MOVE mode: check direct reachable move first
    if (!mech.moved) {
      const reachable = getReachableTiles(s, mech);
      if (reachable.some((p) => p.x === tx && p.y === ty)) {
        return this.moveMechTo(mech, tx, ty);
      }
    }

    // Smart auto-attack: in MOVE mode, clicking/Space on an enemy or valid primary target fires PRIMARY
    if (!mech.acted && mech.primaryAbility) {
      const primaryTargets = getAbilityTargetTiles(s, mech, mech.primaryAbility);
      if (
        (clickedUnit?.team === 'ENEMY' || mech.moved) &&
        primaryTargets.some((p) => p.x === tx && p.y === ty)
      ) {
        return this.tryFireAbility(mech, 'PRIMARY', tx, ty, fromKeyboard);
      }
    }

    // If pressing Space on current mech's own tile after moving, toggle PRIMARY
    if (clickedUnit?.id === mech.id && !mech.acted) {
      this.setActionMode('PRIMARY');
      return true;
    }

    return false;
  }

  private moveMechTo(mech: Unit, tx: number, ty: number): boolean {
    const tile = getTile(this.state, tx, ty);
    const hadHazardOrHeal =
      tile !== null &&
      (tile.type === 'LAVA' || tile.type === 'MINE' || (tile.type === 'REPAIR_PAD' && mech.hp < mech.maxHp));

    this.state.undoSnapshot = hadHazardOrHeal
      ? null
      : {
          mechId: mech.id,
          fromX: mech.x,
          fromY: mech.y,
          fromFacing: mech.facing,
          wasMomentumRefunded: mech.momentumUsed,
        };

    mech.facing = facingToward(mech, { x: tx, y: ty });
    mech.x = tx;
    mech.y = ty;
    mech.moved = true;
    this.emit({ type: 'MOVE', x: tx, y: ty, unitId: mech.id });

    triggerTileEffect(this.state, mech, this.events, { sourceTeam: 'HAZARD' });

    if (mech.alive && !mech.acted) {
      this.state.activeMode = 'PRIMARY';
    }
    this.checkEndConditions();
    return true;
  }

  private tryFireAbility(
    mech: Unit,
    mode: 'PRIMARY' | 'SECONDARY',
    tx: number,
    ty: number,
    fromKeyboard: boolean,
  ): boolean {
    const ability = getAbilityByMode(mech, mode);
    if (!ability || mech.acted) return false;
    const ok = executeAbility(this.state, mech, ability, tx, ty, this.events);
    if (!ok) return false;

    this.state.undoSnapshot = null;
    this.state.activeAnim = {
      kind: 'PLAYER',
      timer: 0,
      duration: 0.16,
    };
    this.state.turnSubPhase = 'ANIMATING_ACTION';

    // Check immediate sector clear or defeat before advancing selection
    if (this.checkEndConditions()) {
      return true;
    }

    // Auto-select next ready mech for effortless flow
    const ready = this.getLivingMechs().find((m) => !m.acted);
    if (ready) {
      this.state.selectedMechId = ready.id;
      this.state.activeMode = !ready.moved ? 'MOVE' : 'PRIMARY';
      if (fromKeyboard) {
        this.state.cursor = { x: ready.x, y: ready.y };
      }
    } else {
      this.setBanner('ALL MECHS ACTED — [E / SPACE] END TURN', 3.0);
    }

    return true;
  }

  undoMove(): boolean {
    const s = this.state;
    if (s.phase !== 'PLAYING' || s.turnSubPhase !== 'PLAYER_INPUT') return false;
    const snap = s.undoSnapshot;
    if (!snap) return false;
    const mech = getUnitById(s, snap.mechId);
    if (!mech || !mech.alive || mech.acted) return false;

    mech.x = snap.fromX;
    mech.y = snap.fromY;
    mech.facing = snap.fromFacing;
    mech.moved = false;
    s.undoSnapshot = null;
    s.selectedMechId = mech.id;
    s.activeMode = 'MOVE';
    s.cursor = { x: mech.x, y: mech.y };
    this.emit({ type: 'SELECT', x: mech.x, y: mech.y, text: 'UNDO', unitId: mech.id });
    return true;
  }

  /** Ends the player phase and begins sequential resolution of telegraphed enemy attacks. */
  endPlayerTurn(): boolean {
    const s = this.state;
    if (s.phase !== 'PLAYING') return false;
    if (s.turnSubPhase === 'ANIMATING_ACTION' && s.activeAnim?.kind === 'PLAYER') {
      s.activeAnim = null;
      s.turnSubPhase = 'PLAYER_INPUT';
    }
    if (s.turnSubPhase !== 'PLAYER_INPUT') return false;

    s.undoSnapshot = null;
    s.stats.turnsTaken += 1;
    s.enemyQueue = this.getLivingEnemies()
      .filter((e) => e.intent !== null)
      .map((e) => e.id);
    s.enemyAttackIndex = 0;
    s.enemyActionDelay = 0.22;
    s.turnSubPhase = 'ENEMY_TURN';
    this.setBanner('ENEMY PHASE', 1.2);
    return true;
  }

  private advanceEnemyTurnStep(): void {
    const s = this.state;

    while (s.enemyAttackIndex < s.enemyQueue.length) {
      const id = s.enemyQueue[s.enemyAttackIndex++]!;
      const enemy = getUnitById(s, id);
      if (enemy && enemy.alive && enemy.intent) {
        executeSingleEnemyAttack(s, enemy, this.events);
        if (this.checkEndConditions()) return;
        s.enemyActionDelay = 0.26;
        return;
      }
    }

    // All enemy attacks resolved — process spawns, countdown, and next turn
    this.resolveSpawnsAndNextTurn();
  }

  private resolveSpawnsAndNextTurn(): void {
    const s = this.state;

    // Resolve pending spawn drop-pods (damage/push anything standing on a spawn tile!)
    const remainingSpawns = [];
    for (const sp of s.pendingSpawns) {
      sp.turnsRemaining -= 1;
      if (sp.turnsRemaining <= 0) {
        const blocker = getUnitAt(s, sp.x, sp.y);
        if (blocker) {
          blocker.hp = Math.max(0, blocker.hp - 1);
          blocker.hitFlash = 0.2;
          this.emit({
            type: 'SPAWN',
            x: sp.x,
            y: sp.y,
            text: 'DROP BLOCKED -1',
            color: '#f59e0b',
          });
          if (blocker.hp <= 0) {
            blocker.alive = false;
            blocker.intent = null;
          } else {
            // Delay spawn by 1 turn if tile remained occupied
            sp.turnsRemaining = 1;
            remainingSpawns.push(sp);
            continue;
          }
        }
        const enemy = createEnemyUnit(
          `enemy-${s.nextUnitNum++}`,
          sp.enemyKind,
          sp.x,
          sp.y,
          'LEFT',
        );
        s.units.push(enemy);
        this.emit({ type: 'SPAWN', x: sp.x, y: sp.y, unitId: enemy.id });
      } else {
        remainingSpawns.push(sp);
      }
    }
    s.pendingSpawns = remainingSpawns;

    if (this.checkEndConditions()) return;

    s.turnsRemaining -= 1;
    if (s.turnsRemaining <= 0) {
      this.triggerSectorClear();
      return;
    }

    // Queue reinforcement telegraphs when more than 1 turn remains
    if (s.turnsRemaining >= 2 && this.getLivingEnemies().length < 5) {
      const nextSpawns = pickReinforcementSpawns(
        s.tiles,
        s.units,
        s.pendingSpawns,
        s.sector.number,
        this.rng,
      );
      s.pendingSpawns.push(...nextSpawns);
    }

    s.turn += 1;
    for (const m of this.getLivingMechs()) {
      m.moved = false;
      m.acted = false;
      m.momentumUsed = false;
    }

    planEnemyTelegraphs(s, this.rng, this.events);
    s.rngState = this.rng.getState();

    const firstMech = this.getLivingMechs()[0] ?? null;
    s.selectedMechId = firstMech?.id ?? null;
    s.activeMode = 'MOVE';
    if (firstMech) {
      s.cursor = { x: firstMech.x, y: firstMech.y };
    }
    s.turnSubPhase = 'PLAYER_INPUT';
    this.setBanner(`TURN ${s.turn} — ${s.turnsRemaining} LEFT`, 1.5);
    this.emit({ type: 'TURN_START', text: `TURN ${s.turn}` });
  }

  /** Checks defeat or early sector clear (eliminating all enemies on boss/normal sectors). */
  private checkEndConditions(): boolean {
    const s = this.state;
    if (s.gridPower <= 0 || this.getLivingMechs().length === 0) {
      s.phase = 'GAME_OVER';
      s.activeAnim = null;
      s.turnSubPhase = 'PLAYER_INPUT';
      this.emit({
        type: 'GAME_OVER',
        text: s.gridPower <= 0 ? 'GRID OFFLINE' : 'SQUAD LOST',
      });
      return true;
    }

    // Eliminating all enemies clears the sector early (as long as no boss spawn pending)
    const enemies = this.getLivingEnemies();
    if (enemies.length === 0 && s.pendingSpawns.length === 0) {
      this.triggerSectorClear();
      return true;
    }
    return false;
  }

  private triggerSectorClear(): void {
    const s = this.state;
    // Award sector bonus
    const sectorBonus = 200 * s.sector.number;
    s.stats.score += sectorBonus;
    if (!s.sectorDamagedGrid) {
      s.stats.perfectSectors += 1;
      s.stats.score += 150;
    }

    this.emit({
      type: 'SECTOR_CLEAR',
      value: sectorBonus,
      text: `SECTOR ${s.sector.number} CLEAR!`,
      color: '#22c55e',
      heavy: true,
    });

    if (s.sector.number >= TOTAL_SECTORS) {
      s.phase = 'VICTORY';
      s.activeAnim = null;
      s.stats.score += s.gridPower * 100;
      this.emit({ type: 'VICTORY', text: 'CITADEL SECURED!' });
      return;
    }

    s.upgradeChoices = rollUpgradeChoices(this.rng, s.upgrades);
    s.rngState = this.rng.getState();
    s.activeAnim = {
      kind: 'TRANSITION',
      timer: 0,
      duration: 0.45,
    };
    s.turnSubPhase = 'SECTOR_TRANSITION';
    this.setBanner(`SECTOR ${s.sector.number} CLEARED!`, 1.4);
  }

  private finishSectorTransition(): void {
    this.state.phase = 'UPGRADE';
    this.state.turnSubPhase = 'PLAYER_INPUT';
  }

  /** Picks one of the 3 drafted upgrades and deploys into the next sector. */
  chooseUpgrade(id: UpgradeId): boolean {
    const s = this.state;
    if (s.phase !== 'UPGRADE') return false;
    if (!s.upgradeChoices.includes(id)) return false;

    applyUpgradeImmediate(s, id);
    this.emit({ type: 'UPGRADE_PICK', text: id });
    this.advanceToNextSector();
    return true;
  }

  /** Public helper to deploy immediately to a specific sector (also useful in tests). */
  advanceToNextSector(): void {
    const s = this.state;
    const nextNum = s.sector.number + 1;
    const nextInfo = SECTOR_DEFS[nextNum - 1];
    if (!nextInfo) {
      s.phase = 'VICTORY';
      this.emit({ type: 'VICTORY', text: 'VICTORY!' });
      return;
    }

    const bp = getSectorBlueprint(nextNum);
    const shieldRelays = hasUpgrade(s, 'REINFORCED_GRID');
    s.sector = { ...nextInfo };
    s.turn = 1;
    s.turnsRemaining = nextInfo.turnsToSurvive;
    s.sectorDamagedGrid = false;
    s.tiles = buildSectorTiles(nextNum, shieldRelays, this.rng);
    s.pendingSpawns = [];
    s.upgradeChoices = [];
    s.undoSnapshot = null;

    // Repair fallen mechs to 2 HP and restore 1 HP to surviving mechs between sectors
    const players = s.units.filter((u) => u.team === 'PLAYER');
    players.forEach((m, i) => {
      const sp = bp.mechSpawns[i] ?? bp.mechSpawns[0];
      m.x = sp.x;
      m.y = sp.y;
      m.visualX = sp.x;
      m.visualY = sp.y;
      m.facing = 'RIGHT';
      if (!m.alive) {
        m.alive = true;
        m.hp = Math.min(m.maxHp, 2);
      } else {
        m.hp = Math.min(m.maxHp, m.hp + 1);
      }
      m.shielded = hasUpgrade(s, 'REACTIVE_AEGIS');
      m.moved = false;
      m.acted = false;
      m.momentumUsed = false;
      m.hitFlash = 0;
    });

    // Replace enemies with new sector wave
    const nextUnits: Unit[] = [...players];
    for (const def of bp.initialEnemies) {
      nextUnits.push(
        createEnemyUnit(`enemy-${s.nextUnitNum++}`, def.kind, def.x, def.y, 'LEFT'),
      );
    }
    s.units = nextUnits;

    planEnemyTelegraphs(s, this.rng, this.events);
    s.rngState = this.rng.getState();

    s.selectedMechId = players[0]?.id ?? null;
    s.activeMode = 'MOVE';
    s.cursor = { x: players[0]?.x ?? 1, y: players[0]?.y ?? 4 };
    s.phase = 'PLAYING';
    s.turnSubPhase = 'PLAYER_INPUT';
    this.setBanner(`SECTOR ${nextInfo.number} — ${nextInfo.name.toUpperCase()}`, 2.0);
    this.emit({ type: 'TURN_START', text: `SECTOR ${nextInfo.number}` });
  }
}
