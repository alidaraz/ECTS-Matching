export const BACKUP_GEMINI_KEYS_STORAGE_KEY = 'zynome_backup_gemini_keys_v1';
export const BACKUP_GEMINI_KEYS_HEADER = 'X-Zynome-Backup-Keys';

export interface KeyStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserStorage(): KeyStorageLike | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

/**
 * Splits a comma- or newline-separated string of Gemini API keys into a clean,
 * deduplicated list without empty entries.
 */
export function parseApiKeyList(raw: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    const trimmed = part.trim();
    if (trimmed && trimmed !== 'MY_GEMINI_API_KEY' && !seen.has(trimmed)) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  }
  return keys;
}

export function loadBackupGeminiKeysRaw(storage?: KeyStorageLike | null): string {
  const target = storage ?? getBrowserStorage();
  if (!target) return '';
  try {
    return target.getItem(BACKUP_GEMINI_KEYS_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveBackupGeminiKeysRaw(
  raw: string,
  storage?: KeyStorageLike | null,
): string[] {
  const target = storage ?? getBrowserStorage();
  const parsed = parseApiKeyList(raw);
  if (target) {
    try {
      if (parsed.length === 0) {
        target.removeItem(BACKUP_GEMINI_KEYS_STORAGE_KEY);
      } else {
        target.setItem(BACKUP_GEMINI_KEYS_STORAGE_KEY, parsed.join(', '));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return parsed;
}

export function getBackupGeminiKeysHeader(
  storage?: KeyStorageLike | null,
): Record<string, string> {
  const keys = parseApiKeyList(loadBackupGeminiKeysRaw(storage));
  if (keys.length === 0) return {};
  return {
    [BACKUP_GEMINI_KEYS_HEADER]: keys.join(','),
  };
}
