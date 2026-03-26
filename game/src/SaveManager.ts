const SAVE_KEY = 'slingshot_siege_save';

export interface SaveData {
  currentLevel: number;
  score: number;
  maxLevel: number;           // highest level reached
  levelStars: Record<number, number>;  // level → stars (1-3)
}

function defaultSave(): SaveData {
  return { currentLevel: 1, score: 0, maxLevel: 1, levelStars: {} };
}

export function loadGame(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const data = JSON.parse(raw) as Partial<SaveData>;
    return {
      currentLevel: data.currentLevel ?? 1,
      score: data.score ?? 0,
      maxLevel: data.maxLevel ?? data.currentLevel ?? 1,
      levelStars: data.levelStars ?? {},
    };
  } catch {
    return defaultSave();
  }
}

export function saveGame(data: SaveData): void {
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
}

export function resetSave(): void {
  localStorage.removeItem(SAVE_KEY);
}
