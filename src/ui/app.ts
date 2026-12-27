import { SynthAudio } from '../audio/synth';
import { GameEngine } from '../game/engine';
import {
  describeMechAbility,
  getTutorialPrompt,
  inspectBoardTile,
} from '../game/onboarding';
import { ABILITY_DEFS, TOTAL_SECTORS, type ActionPreview, type GameState } from '../game/types';
import { UPGRADE_DEFS } from '../game/upgrades';
import { CanvasRenderer } from '../render/canvasRenderer';
import { JuiceSystem } from '../render/juice';
import {
  loadHighScore,
  loadMuted,
  loadTutorialDismissed,
  saveHighScore,
  saveMuted,
  saveTutorialDismissed,
} from './storage';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

export class AppController {
  private engine: GameEngine;
  private renderer: CanvasRenderer;
  private juice: JuiceSystem;
  private audio: SynthAudio;
  private abort = new AbortController();
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private highScore = 0;
  private lastHudKey = '';
  private lastUpgradeKey = '';
  private resizeObserver: ResizeObserver | null = null;
  private guideOpen = false;
  private tutorialDismissed = false;

  // DOM references
  private canvas: HTMLCanvasElement;
  private canvasWrap: HTMLElement;
  private hudSector: HTMLElement;
  private hudTurns: HTMLElement;
  private hudGridPips: HTMLElement;
  private hudScore: HTMLElement;
  private hudBest: HTMLElement;
  private btnGuide: HTMLButtonElement;
  private btnMute: HTMLButtonElement;
  private btnPause: HTMLButtonElement;
  private btnRestartTop: HTMLButtonElement;
  private tutorialBar: HTMLElement;
  private tutorialStepTitle: HTMLElement;
  private tutorialStepText: HTMLElement;
  private turnBanner: HTMLElement;
  private panelSectorName: HTMLElement;
  private previewTitle: HTMLElement;
  private previewReadout: HTMLElement;
  private mechCards: [HTMLButtonElement, HTMLButtonElement];
  private btnModeMove: HTMLButtonElement;
  private btnModePrimary: HTMLButtonElement;
  private btnModeSecondary: HTMLButtonElement;
  private btnUndo: HTMLButtonElement;
  private btnEndTurn: HTMLButtonElement;
  private activeUpgradesEl: HTMLElement;
  private upgradeCountEl: HTMLElement;

  private overlayTitle: HTMLElement;
  private overlayPause: HTMLElement;
  private overlayUpgrade: HTMLElement;
  private overlayGameOver: HTMLElement;
  private overlayGuide: HTMLElement;
  private upgradeGrid: HTMLElement;
  private titleHighScore: HTMLElement;

  constructor() {
    this.highScore = loadHighScore();
    this.tutorialDismissed = loadTutorialDismissed();
    this.engine = new GameEngine(Date.now() & 0x7fffffff);
    this.canvas = byId<HTMLCanvasElement>('game-canvas');
    this.canvasWrap = byId<HTMLElement>('canvas-wrap');
    this.renderer = new CanvasRenderer(this.canvas);
    this.juice = new JuiceSystem();
    this.audio = new SynthAudio(loadMuted());

    this.hudSector = byId('hud-sector');
    this.hudTurns = byId('hud-turns');
    this.hudGridPips = byId('hud-grid-pips');
    this.hudScore = byId('hud-score');
    this.hudBest = byId('hud-best');
    this.btnGuide = byId<HTMLButtonElement>('btn-guide');
    this.btnMute = byId<HTMLButtonElement>('btn-mute');
    this.btnPause = byId<HTMLButtonElement>('btn-pause');
    this.btnRestartTop = byId<HTMLButtonElement>('btn-restart-top');
    this.tutorialBar = byId('tutorial-bar');
    this.tutorialStepTitle = byId('tutorial-step-title');
    this.tutorialStepText = byId('tutorial-step-text');
    this.turnBanner = byId('turn-banner');
    this.panelSectorName = byId('panel-sector-name');
    this.previewTitle = byId('preview-title');
    this.previewReadout = byId('preview-readout');
    this.mechCards = [
      byId<HTMLButtonElement>('mech-card-0'),
      byId<HTMLButtonElement>('mech-card-1'),
    ];
    this.btnModeMove = byId<HTMLButtonElement>('btn-mode-move');
    this.btnModePrimary = byId<HTMLButtonElement>('btn-mode-primary');
    this.btnModeSecondary = byId<HTMLButtonElement>('btn-mode-secondary');
    this.btnUndo = byId<HTMLButtonElement>('btn-undo');
    this.btnEndTurn = byId<HTMLButtonElement>('btn-end-turn');
    this.activeUpgradesEl = byId('active-upgrades');
    this.upgradeCountEl = byId('upgrade-count');

    this.overlayTitle = byId('overlay-title');
    this.overlayPause = byId('overlay-pause');
    this.overlayUpgrade = byId('overlay-upgrade');
    this.overlayGameOver = byId('overlay-gameover');
    this.overlayGuide = byId('overlay-guide');
    this.upgradeGrid = byId('upgrade-grid');
    this.titleHighScore = byId('title-high-score');

    this.bindEvents();
    this.setupResize();
    this.syncMuteButton();
    this.syncDom(this.engine.getState(), this.engine.getPreviewAtCursor());
    this.startLoop();
  }

  private setupResize(): void {
    const updateSize = () => {
      const rect = this.canvasWrap.getBoundingClientRect();
      this.renderer.resize(rect.width, rect.height);
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(updateSize);
      this.resizeObserver.observe(this.canvasWrap);
    } else {
      window.addEventListener('resize', updateSize, { signal: this.abort.signal });
    }
  }

  private bindEvents(): void {
    const sig = { signal: this.abort.signal };

    // Unlock WebAudio on first gesture
    window.addEventListener('pointerdown', () => this.audio.unlock(), { ...sig, once: true });
    window.addEventListener('keydown', () => this.audio.unlock(), { ...sig, once: true });

    // Top bar controls
    this.btnGuide.addEventListener('click', () => this.toggleGuide(), sig);
    this.btnMute.addEventListener('click', () => this.toggleMute(), sig);
    this.btnPause.addEventListener('click', () => this.engine.togglePause(), sig);
    this.btnRestartTop.addEventListener('click', () => this.restartGame(), sig);

    // Tutorial coach bar controls
    byId('btn-tutorial-guide').addEventListener('click', () => this.toggleGuide(true), sig);
    byId('btn-tutorial-skip').addEventListener('click', () => this.dismissTutorial(), sig);

    // Overlays
    byId('btn-start-game').addEventListener('click', () => this.startGame(), sig);
    byId('btn-title-guide').addEventListener('click', () => this.toggleGuide(true), sig);
    byId('btn-close-guide').addEventListener('click', () => this.toggleGuide(false), sig);
    byId('btn-replay-tutorial').addEventListener('click', () => this.replayTutorial(), sig);
    byId('btn-resume').addEventListener('click', () => this.engine.togglePause(), sig);
    byId('btn-pause-restart').addEventListener('click', () => this.restartGame(), sig);
    byId('btn-quit-title').addEventListener('click', () => this.returnTitle(), sig);
    byId('btn-restart-game').addEventListener('click', () => this.restartGame(), sig);
    byId('btn-gameover-title').addEventListener('click', () => this.returnTitle(), sig);

    // Command panel buttons
    this.mechCards[0].addEventListener('click', () => this.selectMechByIndex(0), sig);
    this.mechCards[1].addEventListener('click', () => this.selectMechByIndex(1), sig);
    this.btnModeMove.addEventListener('click', () => this.engine.setActionMode('MOVE'), sig);
    this.btnModePrimary.addEventListener('click', () => this.engine.setActionMode('PRIMARY'), sig);
    this.btnModeSecondary.addEventListener('click', () => this.engine.setActionMode('SECONDARY'), sig);
    this.btnUndo.addEventListener('click', () => this.engine.undoMove(), sig);
    this.btnEndTurn.addEventListener('click', () => this.engine.endPlayerTurn(), sig);

    // Canvas pointer controls
    this.canvas.addEventListener(
      'pointermove',
      (e) => {
        if (this.guideOpen || this.engine.getState().phase !== 'PLAYING') return;
        const gridPos = this.renderer.clientToGrid(e.clientX, e.clientY);
        if (gridPos) {
          this.engine.setCursor(gridPos.x, gridPos.y, false);
        }
      },
      sig,
    );

    this.canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || this.guideOpen) return;
        this.audio.unlock();
        if (this.engine.getState().phase !== 'PLAYING') return;
        const gridPos = this.renderer.clientToGrid(e.clientX, e.clientY);
        if (gridPos) {
          this.engine.handleTileAction(gridPos.x, gridPos.y, false);
        }
      },
      sig,
    );

    // Keyboard controls
    window.addEventListener('keydown', (e) => this.handleKeyDown(e), sig);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const key = e.key.toLowerCase();
    const state = this.engine.getState();

    // Prevent browser scrolling on game keys
    if (
      key === 'arrowup' ||
      key === 'arrowdown' ||
      key === 'arrowleft' ||
      key === 'arrowright' ||
      key === ' '
    ) {
      e.preventDefault();
    }

    if (key === 'm') {
      this.toggleMute();
      return;
    }

    if (key === 'h' || key === '?') {
      this.toggleGuide();
      return;
    }

    if (this.guideOpen) {
      if (key === 'escape') {
        this.toggleGuide(false);
      }
      return;
    }

    if (state.phase === 'TITLE') {
      if (key === 'enter' || key === ' ') {
        e.preventDefault();
        this.startGame();
      }
      return;
    }

    if (state.phase === 'GAME_OVER' || state.phase === 'VICTORY') {
      if (key === 'r' || key === 'enter') {
        this.restartGame();
      }
      return;
    }

    if (state.phase === 'UPGRADE') {
      if (key === '1' || key === '2' || key === '3') {
        const idx = Number.parseInt(key, 10) - 1;
        const pick = state.upgradeChoices[idx];
        if (pick) this.engine.chooseUpgrade(pick);
      }
      return;
    }

    if (key === 'p' || key === 'escape') {
      this.engine.togglePause();
      return;
    }

    if (key === 'r' && (state.phase === 'PAUSED' || e.shiftKey)) {
      this.restartGame();
      return;
    }

    if (state.phase !== 'PLAYING') return;

    switch (key) {
      case 'x':
        if (state.sector.number === 1 && state.turn === 1 && !this.tutorialDismissed) {
          this.dismissTutorial();
        }
        break;
      case 'w':
      case 'arrowup':
        this.engine.moveCursor('UP');
        break;
      case 's':
      case 'arrowdown':
        this.engine.moveCursor('DOWN');
        break;
      case 'a':
      case 'arrowleft':
        this.engine.moveCursor('LEFT');
        break;
      case 'd':
      case 'arrowright':
        this.engine.moveCursor('RIGHT');
        break;
      case ' ':
        this.engine.handleTileAction(state.cursor.x, state.cursor.y, true);
        break;
      case '1':
        this.engine.setActionMode('MOVE');
        break;
      case '2':
        this.engine.setActionMode('PRIMARY');
        break;
      case '3':
        this.engine.setActionMode('SECONDARY');
        break;
      case 'tab':
        e.preventDefault();
        this.engine.cycleMech(true);
        break;
      case 'z':
        this.engine.undoMove();
        break;
      case 'e':
      case 'enter':
        this.engine.endPlayerTurn();
        break;
      case 'r':
        this.restartGame();
        break;
      default:
        break;
    }
  }

  private selectMechByIndex(index: number): void {
    const players = this.engine.getState().units.filter((u) => u.team === 'PLAYER');
    const target = players[index];
    if (target && target.alive) {
      this.engine.selectMech(target.id, true);
    }
  }

  private toggleMute(): void {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    saveMuted(muted);
    this.syncMuteButton();
  }

  private syncMuteButton(): void {
    const muted = this.audio.isMuted();
    this.btnMute.textContent = muted ? 'SFX OFF' : 'SFX ON';
    this.btnMute.classList.toggle('muted', muted);
  }

  private startGame(): void {
    this.audio.unlock();
    this.juice.reset();
    this.engine.startNewGame();
    this.lastHudKey = '';
  }

  private restartGame(): void {
    this.audio.unlock();
    this.juice.reset();
    this.engine.restart();
    this.lastHudKey = '';
  }

  private returnTitle(): void {
    this.guideOpen = false;
    this.juice.reset();
    this.engine.returnToTitle();
    this.lastHudKey = '';
  }

  private toggleGuide(force?: boolean): void {
    this.guideOpen = force ?? !this.guideOpen;
    this.lastHudKey = '';
  }

  private dismissTutorial(): void {
    this.tutorialDismissed = true;
    saveTutorialDismissed(true);
    this.lastHudKey = '';
  }

  private replayTutorial(): void {
    this.guideOpen = false;
    this.tutorialDismissed = false;
    saveTutorialDismissed(false);
    this.restartGame();
  }

  private startLoop(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.max(0, (now - this.lastTimestamp) / 1000);
      this.lastTimestamp = now;

      const simDt = this.juice.update(rawDt);
      if (simDt > 0) {
        this.engine.step(simDt);
      }

      const events = this.engine.drainEvents();
      for (const ev of events) {
        this.juice.handleEvent(ev);
        this.audio.playEvent(ev);
      }

      const state = this.engine.getState();
      if (state.stats.score > this.highScore) {
        this.highScore = saveHighScore(state.stats.score);
      }

      // Automatically mark tutorial done once player progresses beyond Turn 1 of Sector 1
      if (!this.tutorialDismissed && (state.sector.number > 1 || state.turn > 1)) {
        this.tutorialDismissed = true;
        saveTutorialDismissed(true);
      }

      const tutorialPrompt = this.tutorialDismissed ? null : getTutorialPrompt(state);
      const preview = this.engine.getPreviewAtCursor();
      this.renderer.render(
        state,
        this.juice,
        preview,
        this.engine.getSelectedMech(),
        tutorialPrompt?.highlightTiles ?? [],
      );
      this.syncDom(state, preview);

      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private syncDom(state: Readonly<GameState>, preview: ActionPreview): void {
    // Overlay visibility
    this.overlayTitle.classList.toggle('hidden', state.phase !== 'TITLE');
    this.overlayPause.classList.toggle('hidden', state.phase !== 'PAUSED');
    this.overlayUpgrade.classList.toggle('hidden', state.phase !== 'UPGRADE');
    this.overlayGameOver.classList.toggle(
      'hidden',
      state.phase !== 'GAME_OVER' && state.phase !== 'VICTORY',
    );
    this.overlayGuide.classList.toggle('hidden', !this.guideOpen);

    const tutorialPrompt = this.tutorialDismissed ? null : getTutorialPrompt(state);
    const showTutorial = Boolean(tutorialPrompt && !this.guideOpen);
    this.tutorialBar.classList.toggle('hidden', !showTutorial);

    const hudKey = [
      state.phase,
      state.turnSubPhase,
      state.sector.number,
      state.turn,
      state.turnsRemaining,
      state.gridPower,
      state.maxGridPower,
      state.stats.score,
      this.highScore,
      state.selectedMechId,
      state.activeMode,
      state.cursor.x,
      state.cursor.y,
      state.undoSnapshot ? '1' : '0',
      state.upgrades.join(','),
      state.bannerTimer > 0 ? state.bannerText : '',
      preview.label,
      preview.totalEnemyDamage,
      preview.kills,
      this.guideOpen ? 'G1' : 'G0',
      showTutorial ? `T${tutorialPrompt!.step}` : 'T0',
      ...state.units
        .filter((u) => u.team === 'PLAYER')
        .map((m) => `${m.hp}/${m.maxHp}/${m.shielded}/${m.moved}/${m.acted}/${m.alive}`),
    ].join('|');

    if (hudKey === this.lastHudKey) return;
    this.lastHudKey = hudKey;

    if (tutorialPrompt) {
      this.tutorialStepTitle.textContent = tutorialPrompt.title;
      this.tutorialStepText.textContent = tutorialPrompt.instruction;
    }

    // Top bar
    this.hudSector.textContent = `${state.sector.number} / ${TOTAL_SECTORS}`;
    this.hudTurns.textContent = `${state.turnsRemaining}`;
    this.hudScore.textContent = `${state.stats.score}`;
    this.hudBest.textContent = `${this.highScore}`;
    this.titleHighScore.textContent = `${this.highScore}`;

    // Grid Power Pips
    this.hudGridPips.innerHTML = '';
    for (let i = 0; i < state.maxGridPower; i++) {
      const pip = document.createElement('span');
      pip.className = 'grid-pip';
      if (i < state.gridPower) {
        pip.classList.add(state.gridPower <= 2 ? 'critical' : 'filled');
      }
      this.hudGridPips.appendChild(pip);
    }

    // Banner
    if (state.phase === 'PLAYING' && state.bannerTimer > 0 && state.bannerText) {
      this.turnBanner.textContent = state.bannerText;
      this.turnBanner.classList.remove('hidden');
    } else {
      this.turnBanner.classList.add('hidden');
    }

    // Sector brief & plain-English live hover inspector
    this.panelSectorName.textContent = state.sector.name;
    this.previewReadout.className = 'preview-readout';
    if (preview.valid) {
      this.previewTitle.textContent = 'ACTION PREVIEW';
      const parts = [preview.label];
      if (preview.totalEnemyDamage > 0) parts.push(`${preview.totalEnemyDamage} DMG`);
      if (preview.kills > 0) parts.push(`${preview.kills} KILL`);
      if (preview.badges.some((b) => b.text === 'SLAM')) parts.push('SLAM +1');
      if (preview.arrows.some((a) => a.kind === 'CHASM')) parts.push('RING OUT!');
      this.previewReadout.textContent = `${parts.join(' • ')} — Click or [Space] to execute.`;
      this.previewReadout.classList.add(preview.mode === 'MOVE' ? 'tone-info' : 'tone-warn');
    } else if (state.turnSubPhase === 'ENEMY_TURN') {
      this.previewTitle.textContent = 'ENEMY PHASE';
      this.previewReadout.textContent = 'Resolving telegraphed enemy strikes along red lines...';
      this.previewReadout.classList.add('tone-danger');
    } else if (this.engine.allMechsActed()) {
      this.previewTitle.textContent = 'TURN COMPLETE';
      this.previewReadout.textContent = 'Both mechs acted! Press [E] or [Space] to end turn.';
      this.previewReadout.classList.add('tone-good');
    } else {
      const info = inspectBoardTile(state, state.cursor.x, state.cursor.y);
      this.previewTitle.textContent = info.title;
      this.previewReadout.textContent = info.detail;
      if (info.tone !== 'neutral') {
        this.previewReadout.classList.add(`tone-${info.tone}`);
      }
    }

    // Squad Cards
    const players = state.units.filter((u) => u.team === 'PLAYER');
    players.forEach((m, idx) => {
      const card = this.mechCards[idx];
      if (!card) return;
      card.classList.toggle('selected', state.selectedMechId === m.id);
      card.classList.toggle('done', m.alive && m.acted);
      card.classList.toggle('dead', !m.alive);
      card.disabled = !m.alive;

      byId(`mech-${idx}-name`).textContent = m.name;
      const statusEl = byId(`mech-${idx}-status`);
      statusEl.className = 'mech-status';
      if (!m.alive) {
        statusEl.textContent = 'OFFLINE';
        statusEl.classList.add('down');
      } else if (m.acted) {
        statusEl.textContent = 'DONE';
        statusEl.classList.add('acted');
      } else if (m.moved) {
        statusEl.textContent = 'FIRE';
      } else {
        statusEl.textContent = 'READY';
      }

      const hpRow = byId(`mech-${idx}-hp`);
      hpRow.innerHTML = '';
      for (let i = 0; i < m.maxHp; i++) {
        const pip = document.createElement('span');
        pip.className = 'hp-pip';
        if (i < m.hp) {
          pip.classList.add(m.hp <= 2 ? 'low' : 'full');
        }
        hpRow.appendChild(pip);
      }
      if (m.shielded) {
        const tag = document.createElement('span');
        tag.className = 'shield-tag';
        tag.textContent = 'SHIELDED';
        hpRow.appendChild(tag);
      }

      const roleLabel = m.mechKind === 'VANGUARD' ? 'Vanguard' : 'Tempest';
      byId(`mech-${idx}-sub`).textContent = `${roleLabel} • Move ${m.moveRange}`;
    });

    // Active Mech Action Buttons
    const selected = this.engine.getSelectedMech();
    const isInput = state.phase === 'PLAYING' && state.turnSubPhase === 'PLAYER_INPUT';
    this.btnModeMove.classList.toggle('active', state.activeMode === 'MOVE');
    this.btnModePrimary.classList.toggle('active', state.activeMode === 'PRIMARY');
    this.btnModeSecondary.classList.toggle('active', state.activeMode === 'SECONDARY');
    this.btnModeMove.disabled = !isInput || !selected || selected.moved;
    this.btnModePrimary.disabled = !isInput || !selected || selected.acted;
    this.btnModeSecondary.disabled = !isInput || !selected || selected.acted;

    if (selected) {
      byId('label-move-desc').textContent = selected.moved
        ? 'Already moved'
        : `Range ${selected.moveRange} tiles`;
      if (selected.primaryAbility) {
        const def = ABILITY_DEFS[selected.primaryAbility];
        byId('label-primary-title').textContent = def.name;
        byId('label-primary-desc').textContent = describeMechAbility(state, selected.primaryAbility);
      }
      if (selected.secondaryAbility) {
        const def = ABILITY_DEFS[selected.secondaryAbility];
        byId('label-secondary-title').textContent = def.name;
        byId('label-secondary-desc').textContent = describeMechAbility(state, selected.secondaryAbility);
      }
    }

    this.btnUndo.disabled = !isInput || !state.undoSnapshot;
    this.btnEndTurn.disabled = !isInput;
    this.btnEndTurn.classList.toggle(
      'pulse-ready',
      isInput && (this.engine.allMechsActed() || Boolean(tutorialPrompt?.highlightEndTurn)),
    );

    // Active Upgrades List
    this.upgradeCountEl.textContent = `${state.upgrades.length} Active`;
    this.activeUpgradesEl.innerHTML = '';
    if (state.upgrades.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'chip-empty';
      empty.textContent = 'Clear sectors to draft modules';
      this.activeUpgradesEl.appendChild(empty);
    } else {
      for (const upgId of state.upgrades) {
        const chip = document.createElement('span');
        chip.className = 'upgrade-chip';
        chip.textContent = UPGRADE_DEFS[upgId].name;
        this.activeUpgradesEl.appendChild(chip);
      }
    }

    // Upgrade Draft Modal
    if (state.phase === 'UPGRADE') {
      const upKey = `${state.sector.number}:${state.upgradeChoices.join(',')}`;
      if (upKey !== this.lastUpgradeKey) {
        this.lastUpgradeKey = upKey;
        byId('upgrade-subtitle').textContent = `Sector ${state.sector.number} cleared! Choose 1 module before deploying to Sector ${state.sector.number + 1}.`;
        this.upgradeGrid.innerHTML = '';
        state.upgradeChoices.forEach((id, i) => {
          const def = UPGRADE_DEFS[id];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.id = `upgrade-card-${i}`;
          btn.className = 'upgrade-option';
          btn.innerHTML = `
            <span class="upgrade-rarity ${def.rarity === 'RARE' ? 'rare' : ''}">${def.rarity} • [${i + 1}]</span>
            <strong class="upgrade-name">${def.name}</strong>
            <span class="upgrade-tagline">${def.tagline}</span>
            <p class="upgrade-desc">${def.description}</p>
            <span class="upgrade-synergy">${def.synergy}</span>
          `;
          btn.addEventListener('click', () => {
            this.audio.unlock();
            this.engine.chooseUpgrade(id);
          });
          this.upgradeGrid.appendChild(btn);
        });
      }
    } else {
      this.lastUpgradeKey = '';
    }

    // Game Over / Victory Report
    if (state.phase === 'GAME_OVER' || state.phase === 'VICTORY') {
      const isWin = state.phase === 'VICTORY';
      byId('gameover-eyebrow').textContent = isWin ? 'CITADEL SECURED' : 'SIGNAL LOST';
      const head = byId('gameover-heading');
      head.textContent = isWin ? 'VICTORY' : 'GRID OFFLINE';
      head.className = `overlay-title ${isWin ? 'victory-accent' : 'defeat-accent'}`;
      byId('gameover-subtitle').textContent = isWin
        ? 'Omega Titan neutralized. All defense relays remain under squad command.'
        : state.gridPower <= 0
          ? 'The defense grid collapsed under enemy barrage.'
          : 'Both mechs went offline before the sector stabilized.';
      byId('end-score').textContent = `${state.stats.score}`;
      byId('end-best').textContent = `${this.highScore}`;
      byId('end-sector').textContent = `${state.sector.number} / ${TOTAL_SECTORS}`;
      byId('end-kills').textContent = `${state.stats.enemiesDefeated}`;
      byId('end-ringouts').textContent = `${state.stats.ringOutKills}`;
      byId('end-crossfire').textContent = `${state.stats.crossfireKills}`;
    }
  }

  destroy(): void {
    this.abort.abort();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.audio.destroy();
  }
}
