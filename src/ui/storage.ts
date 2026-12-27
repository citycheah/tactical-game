const HIGH_SCORE_KEY = 'gridlock_high_score_v1';
const MUTE_KEY = 'gridlock_muted_v1';
const TUTORIAL_KEY = 'gridlock_tutorial_done_v1';

export function loadHighScore(): number {
  try {
    const raw = window.localStorage.getItem(HIGH_SCORE_KEY);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveHighScore(score: number): number {
  const best = Math.max(loadHighScore(), Math.max(0, Math.floor(score)));
  try {
    window.localStorage.setItem(HIGH_SCORE_KEY, String(best));
  } catch {
    // Ignore storage quota/sandbox errors
  }
  return best;
}

export function loadMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function loadTutorialDismissed(): boolean {
  try {
    return window.localStorage.getItem(TUTORIAL_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveTutorialDismissed(dismissed: boolean): void {
  try {
    window.localStorage.setItem(TUTORIAL_KEY, dismissed ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}
