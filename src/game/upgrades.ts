import { SeededRng } from './rng';
import type { GameState, UpgradeDef, UpgradeId } from './types';

export const UPGRADE_DEFS: Readonly<Record<UpgradeId, UpgradeDef>> = {
  KINETIC_OVERDRIVE: {
    id: 'KINETIC_OVERDRIVE',
    name: 'Kinetic Overdrive',
    tagline: '+1 Collision Damage',
    description: 'Pushing or pulling units into walls, units, or Relays deals +1 bonus slam damage.',
    synergy: 'Synergizes with Ram Cannon, Arc Mortar & Mag Hook',
    rarity: 'RARE',
  },
  REINFORCED_GRID: {
    id: 'REINFORCED_GRID',
    name: 'Reinforced Grid',
    tagline: '+2 Grid Power & Repair',
    description: 'Restores +2 Grid Power (increases max by +1) and shields all intact Relays next sector.',
    synergy: 'Protects fragile objective layouts',
    rarity: 'COMMON',
  },
  THRUSTER_BOOST: {
    id: 'THRUSTER_BOOST',
    name: 'Thruster Boost',
    tagline: '+1 Move Range',
    description: 'Both mechs gain +1 movement range per turn for superior flanking and hazard setups.',
    synergy: 'Synergizes with Momentum Surge & Vanguard',
    rarity: 'COMMON',
  },
  HIGH_YIELD_SHELLS: {
    id: 'HIGH_YIELD_SHELLS',
    name: 'High-Yield Shells',
    tagline: '+1 Primary Damage',
    description: 'Ram Cannon and Arc Mortar center impacts deal +1 direct damage.',
    synergy: 'Synergizes with Apex/Boss encounters',
    rarity: 'RARE',
  },
  REACTIVE_AEGIS: {
    id: 'REACTIVE_AEGIS',
    name: 'Reactive Aegis',
    tagline: 'Explosive Shields',
    description: 'Flux Shield starts both mechs shielded each sector. Breaking a shield pushes & damages adjacent enemies for 1.',
    synergy: 'Turns defense into lethal ring-outs',
    rarity: 'RARE',
  },
  PHASE_CAPACITOR: {
    id: 'PHASE_CAPACITOR',
    name: 'Phase Capacitor',
    tagline: '2-Tile Push Force',
    description: 'Ram Cannon and Arc Mortar knock targets 2 tiles back, maximizing chasm & slam combos.',
    synergy: 'Huge synergy with Kinetic Overdrive',
    rarity: 'RARE',
  },
  CHAIN_HOOK: {
    id: 'CHAIN_HOOK',
    name: 'Chain Hook',
    tagline: '+1 Hook Damage & Splash',
    description: 'Mag Hook deals +1 shock damage and pushes units adjacent to the pulled landing tile.',
    synergy: 'Creates double-collision pulls',
    rarity: 'COMMON',
  },
  MOMENTUM_SURGE: {
    id: 'MOMENTUM_SURGE',
    name: 'Momentum Surge',
    tagline: 'Kill Refunds Move',
    description: 'Once per mech turn, defeating an enemy refunds that mech’s movement for repositioning.',
    synergy: 'Synergizes with Thruster Boost',
    rarity: 'COMMON',
  },
  GRID_REPAIR_DRONE: {
    id: 'GRID_REPAIR_DRONE',
    name: 'Grid Repair Drone',
    tagline: 'Full Hull & +1 Max HP',
    description: 'Grants both mechs +1 max HP, restores full HP, and heals +1 Grid Power between sectors.',
    synergy: 'Sustained survivability for 6 sectors',
    rarity: 'COMMON',
  },
};

export const ALL_UPGRADE_IDS: readonly UpgradeId[] = Object.keys(UPGRADE_DEFS) as UpgradeId[];

export function hasUpgrade(state: GameState, id: UpgradeId): boolean {
  return state.upgrades.includes(id);
}

/**
 * Picks 3 distinct unowned upgrades (falls back to repeatable repair if pool runs low).
 */
export function rollUpgradeChoices(rng: SeededRng, owned: readonly UpgradeId[]): UpgradeId[] {
  const unowned = ALL_UPGRADE_IDS.filter((id) => !owned.includes(id));
  const pool = unowned.length >= 3 ? unowned : [...unowned, ...ALL_UPGRADE_IDS.filter((id) => owned.includes(id))];
  const shuffled = rng.shuffle(pool);
  const picks: UpgradeId[] = [];
  for (const id of shuffled) {
    if (!picks.includes(id)) {
      picks.push(id);
    }
    if (picks.length === 3) break;
  }
  return picks;
}

/** Applies immediate one-time stat effects when an upgrade is drafted. */
export function applyUpgradeImmediate(state: GameState, id: UpgradeId): void {
  if (!state.upgrades.includes(id)) {
    state.upgrades.push(id);
  }
  switch (id) {
    case 'REINFORCED_GRID':
      state.maxGridPower = Math.min(8, state.maxGridPower + 1);
      state.gridPower = Math.min(state.maxGridPower, state.gridPower + 2);
      break;
    case 'THRUSTER_BOOST':
      for (const u of state.units) {
        if (u.team === 'PLAYER') {
          u.moveRange += 1;
        }
      }
      break;
    case 'GRID_REPAIR_DRONE':
      state.gridPower = Math.min(state.maxGridPower, state.gridPower + 1);
      for (const u of state.units) {
        if (u.team === 'PLAYER') {
          u.maxHp += 1;
          u.hp = u.maxHp;
        }
      }
      break;
    case 'REACTIVE_AEGIS':
      for (const u of state.units) {
        if (u.team === 'PLAYER' && u.alive) {
          u.shielded = true;
        }
      }
      break;
    case 'KINETIC_OVERDRIVE':
    case 'HIGH_YIELD_SHELLS':
    case 'PHASE_CAPACITOR':
    case 'CHAIN_HOOK':
    case 'MOMENTUM_SURGE':
      break;
  }
}
