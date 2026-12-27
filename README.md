# GRIDLOCK

A crisp 8×8 tactical turn-based mech-defense micro-roguelike built with **Vite**, **TypeScript (strict mode)**, **HTML5 Canvas 2D**, **WebAudio API**, and **Vitest** — with **zero external assets**.

Enemies telegraph their next-turn strikes across the grid. Command two mechs to push, pull, shield, and bombard threats into walls, chasms, mines, or each other's line of fire across **6 escalating sectors**.

## Quick Start

```bash
npm install
npm run dev        # Start local Vite dev server
npm test           # Run Vitest unit test suite
npx tsc --noEmit   # Strict TypeScript typecheck
npm run build      # Build static bundle into ./dist (base: "./")
```

## Controls

| Input | Action |
| --- | --- |
| `WASD` / `Arrow Keys` or Mouse hover | Move tactical cursor & inspect live previews |
| `Space` or Left Click | Contextual Move / Fire ability (or select ally mech) |
| `1` / `2` / `3` | Switch active mode (`Move` / `Primary` / `Secondary`) |
| `Tab` | Cycle active mech |
| `Z` | Undo last move (before firing, if no hazard/heal triggered) |
| `E` / `Enter` | End player turn (or confirm on overlays) |
| `H` / `?` | Open / close Tactical Field Manual & Tile Legend |
| `X` | Skip Turn-1 guided tutorial prompt |
| `P` / `Esc` | Pause / Resume (or close Field Manual) |
| `M` | Toggle WebAudio SFX & ambient pulse mute |
| `R` | Restart run (Pause, Game Over, Victory, or `Shift+R` in play) |

## In-Game Onboarding

- **3-Rule Title Card:** Summarizes telegraphs, displacement combos, and defending Relays before you deploy.
- **Guided Turn-1 Coach (`#tutorial-bar`):** Walks new players step-by-step (`1/4` → `4/4`) through reading red threat lines, moving, pushing/shielding, commanding both mechs, and ending the turn — complete with pulsing corner beacons on recommended tiles and a `Skip [X]` button.
- **Tactical Field Manual (`[H]` / `?`):** Accessible anytime from the Title screen, HUD, or tutorial bar with Turn Order, Tactical Combos, a color-coded Tile & Icon Legend, and a button to replay the guided tutorial.
- **Self-Explanatory Board:** Subtle micro-labels (`RELAY`, `PIT`, `MINE`, `LAVA`, `+1HP`) on unoccupied special tiles plus a live plain-English hover/cursor inspector and upgrade-aware ability descriptions in the right panel.

## Mechanics

- **Two Player Mechs:**
  - **AEGIS-01 (Vanguard, 5 HP, Move 3):**
    - `Ram Cannon` — Line 1–4 kinetic slug that damages and pushes targets back.
    - `Flux Shield` — Range 0–2 shield on self, ally mech, or Relay; casting on a mech blasts adjacent enemies outward.
  - **STRIKER-02 (Tempest, 4 HP, Move 4):**
    - `Arc Mortar` — Range 2–5 lob over walls; damages center tile and pushes all 4 cardinally adjacent units outward.
    - `Mag Hook` — Line 1–5 grapple that pulls and shocks enemies (dropping ground enemies into intervening chasms) or winches Tempest to walls/relays.
- **Hazards & Tactical Combos:**
  - **Slam Collisions:** Knocking units into walls, board edges, relays, or other units deals bonus slam damage to both.
  - **Chasm Ring-Outs:** Ground enemies pushed or pulled into chasms are destroyed instantly. Flying enemies (`Wasp`) hover safely; player mechs trigger emergency thrusters (1 dmg, bounced back safely).
  - **Crossfire:** Redirect an enemy's telegraphed laser or strike into another enemy for bonus score (`CROSSFIRE!`).
  - **Lava, Mines & Repair Pads:** Lava burns for 1 dmg, mines detonate for 2 dmg, and repair pads heal damaged mechs for +1 HP.
- **6 Escalating Sectors & Bosses:**
  - *Relay Outpost*, *Slag Foundry*, *Rift Canyon* (**Apex Crusher** mini-boss), *Arc Reactor*, *Fracture Bridge*, and *Omega Citadel* (**Omega Titan** final boss).
  - Between sectors, draft 1 of 3 synergistic upgrades from a pool of 9 modules (*Kinetic Overdrive*, *Reinforced Grid*, *Thruster Boost*, *High-Yield Shells*, *Reactive Aegis*, *Phase Capacitor*, *Chain Hook*, *Momentum Surge*, *Grid Repair Drone*).
- **Persistence:** High score, mute preference, and tutorial completion are stored locally via `localStorage`.

## Architecture

```text
src/
├── game/      # Pure deterministic simulation (no DOM/window/Audio imports)
│   ├── rng.ts        # Mulberry32 seeded PRNG
│   ├── types.ts      # Grid, unit, intent, ability, upgrade, and event types
│   ├── upgrades.ts   # 9 tactical upgrades and draft roller
│   ├── sectors.ts    # 6 sector layouts, enemy archetypes, wave spawning
│   ├── combat.ts     # BFS movement, abilities, push/pull, hazards, previewAction()
│   ├── ai.ts         # Enemy positioning, telegraphs, crossfire resolution
│   ├── onboarding.ts # Guided Turn-1 prompts, tile inspector, upgrade-aware ability text
│   └── engine.ts     # Fixed-timestep step(dt) loop, turn flow, undo, restart
├── render/    # Procedural Canvas 2D renderer, particles, shake, hitstop
├── audio/     # WebAudio API SFX synthesizer & subtle 96 BPM tactical pulse
└── ui/        # AppController (rAF loop, keyboard/pointer bindings, HUD & overlays)
tests/
└── game.test.ts     # Vitest unit tests covering core simulation invariants
```

## Deployment

Includes [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) to build and deploy `./dist` to GitHub Pages on pushes to `main` (or manual `workflow_dispatch`). Vite is configured with `base: './'` for clean relative asset paths.
