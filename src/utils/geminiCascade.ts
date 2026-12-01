import { parseGeminiError } from './geminiErrors';

export interface CascadeModelTier {
  model: string;
  delayBeforeMs: number;
  mode: 'full' | 'lightweight';
}

/**
 * 503 & 429-proof multi-model cascade starting on `gemini-2.5-flash-lite` (highest free-tier
 * RPM/TPM allowance on the built-in default API key) with calm 6s -> 12s -> 18s exponential
 * backoff across active, non-deprecated Gemini models only:
 *   1) gemini-2.5-flash-lite (immediate)
 *   2) gemini-2.5-flash-lite (6s backoff retry on 429/503)
 *   3) gemini-2.5-flash (12s backoff fallback)
 *   4) gemini-3.1-flash-lite (18s backoff fallback)
 *   5) gemini-4-hydrogen (18s final fallback)
 */
export const DEFAULT_CASCADE_TIERS: CascadeModelTier[] = [
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 0, mode: 'full' },
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 6000, mode: 'full' },
  { model: 'gemini-2.5-flash', delayBeforeMs: 12000, mode: 'full' },
  { model: 'gemini-3.1-flash-lite', delayBeforeMs: 18000, mode: 'lightweight' },
  { model: 'gemini-4-hydrogen', delayBeforeMs: 18000, mode: 'lightweight' },
];

export const MULTIMODAL_CASCADE_TIERS: CascadeModelTier[] = [
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 0, mode: 'full' },
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 6000, mode: 'full' },
  { model: 'gemini-2.5-flash', delayBeforeMs: 12000, mode: 'full' },
  { model: 'gemini-3.1-flash-lite', delayBeforeMs: 18000, mode: 'full' },
  { model: 'gemini-4-hydrogen', delayBeforeMs: 18000, mode: 'full' },
];

export const OCR_STAGE1_CASCADE_TIERS: CascadeModelTier[] = [
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 0, mode: 'full' },
  { model: 'gemini-2.5-flash-lite', delayBeforeMs: 6000, mode: 'full' },
  { model: 'gemini-2.5-flash', delayBeforeMs: 12000, mode: 'full' },
  { model: 'gemini-3.1-flash-lite', delayBeforeMs: 18000, mode: 'full' },
  { model: 'gemini-4-hydrogen', delayBeforeMs: 18000, mode: 'full' },
];

export function resolveKeyPool(
  headerValue: unknown,
  envPrimaryKey?: string,
  envBackupKeys?: string,
): string[] {
  const rawSources: string[] = [];
  if (typeof headerValue === 'string' && headerValue.trim()) {
    rawSources.push(headerValue);
  } else if (Array.isArray(headerValue)) {
    rawSources.push(headerValue.join(','));
  }
  if (typeof envBackupKeys === 'string' && envBackupKeys.trim()) {
    rawSources.push(envBackupKeys);
  }
  if (typeof envPrimaryKey === 'string' && envPrimaryKey.trim()) {
    rawSources.push(envPrimaryKey);
  }

  const seen = new Set<string>();
  const keys: string[] = [];
  for (const src of rawSources) {
    for (const part of src.split(/[,\n]+/)) {
      const trimmed = part.trim();
      if (trimmed && trimmed !== 'MY_GEMINI_API_KEY' && !seen.has(trimmed)) {
        seen.add(trimmed);
        keys.push(trimmed);
      }
    }
  }
  return keys;
}

export class CascadeExhaustedError extends Error {
  statusCode: number;
  code: string;
  allRateLimited: boolean;

  constructor(message: string, statusCode: number, code: string, allRateLimited: boolean) {
    super(message);
    this.name = 'CascadeExhaustedError';
    this.statusCode = statusCode;
    this.code = code;
    this.allRateLimited = allRateLimited;
  }
}

export interface CascadeExecutionResult<T> {
  result: T;
  modelUsed: string;
  keyIndexUsed: number;
  modeUsed: 'full' | 'lightweight';
}

export interface CascadeRetryDelayInfo {
  delayMs: number;
  nextModel: string;
  attempt: number;
  reason: '429' | '503';
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeWithKeyRotationAndModelCascade<T>(params: {
  keys: string[];
  tiers?: CascadeModelTier[];
  runAttempt: (ctx: {
    apiKey: string;
    model: string;
    mode: 'full' | 'lightweight';
    keyIndex: number;
    tierIndex: number;
  }) => Promise<T>;
  sleep?: (ms: number) => Promise<void>;
  onRetryDelay?: (info: CascadeRetryDelayInfo) => void;
}): Promise<CascadeExecutionResult<T>> {
  const {
    keys,
    tiers = DEFAULT_CASCADE_TIERS,
    runAttempt,
    sleep = defaultSleep,
    onRetryDelay,
  } = params;

  if (keys.length === 0) {
    throw new CascadeExhaustedError(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets or Brand & Counselor Settings.',
      400,
      'MISSING_API_KEY',
      false,
    );
  }

  let lastParsed = {
    statusCode: 500,
    status: 'INTERNAL',
    userMessage: 'Gemini request failed.',
  };
  let sawRateLimit = false;
  let sawServiceBusy = false;
  let attemptsMade = 0;
  const unsupportedModels = new Set<string>();

  for (let tierIndex = 0; tierIndex < tiers.length; tierIndex++) {
    const tier = tiers[tierIndex];

    // Skip repeated retry tiers for a model that already returned 404 NOT_FOUND
    if (unsupportedModels.has(tier.model)) {
      continue;
    }

    // Apply exponential backoff delay before subsequent attempts after a 503/429
    if (tierIndex > 0 && tier.delayBeforeMs > 0 && (sawRateLimit || sawServiceBusy)) {
      onRetryDelay?.({
        delayMs: tier.delayBeforeMs,
        nextModel: tier.model,
        attempt: tierIndex,
        reason: sawRateLimit ? '429' : '503',
      });
      await sleep(tier.delayBeforeMs);
    }

    let modelUnsupported = false;

    for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
      attemptsMade += 1;
      try {
        const result = await runAttempt({
          apiKey: keys[keyIndex],
          model: tier.model,
          mode: tier.mode,
          keyIndex,
          tierIndex,
        });
        return {
          result,
          modelUsed: tier.model,
          keyIndexUsed: keyIndex,
          modeUsed: tier.mode,
        };
      } catch (err) {
        const parsed = parseGeminiError(err);
        lastParsed = parsed;

        // 429 or 503/502/504 -> rotate immediately to the next key, then backoff to next tier
        if (parsed.statusCode === 429) {
          sawRateLimit = true;
          continue;
        }
        if (
          parsed.statusCode === 503 ||
          parsed.statusCode === 502 ||
          parsed.statusCode === 504 ||
          parsed.status === 'UNAVAILABLE'
        ) {
          sawServiceBusy = true;
          continue;
        }

        // 404 -> model unavailable on this endpoint, skip remaining attempts for this model
        if (parsed.statusCode === 404) {
          modelUnsupported = true;
          unsupportedModels.add(tier.model);
          break;
        }

        // 401/403 -> this key is invalid/forbidden, try next key if available
        if (parsed.statusCode === 401 || parsed.statusCode === 403) {
          continue;
        }

        // 400 or other non-retryable payload error -> fail fast unless another key might fix invalid key
        if (
          parsed.statusCode === 400 &&
          String(err instanceof Error ? err.message : err).includes('API_KEY_INVALID')
        ) {
          continue;
        }

        throw err;
      }
    }

    if (modelUnsupported) {
      continue;
    }
  }

  const sawTransient = sawRateLimit || sawServiceBusy;
  const finalStatusCode = sawRateLimit
    ? 429
    : sawServiceBusy
      ? 503
      : lastParsed.statusCode;
  const finalCode = sawRateLimit
    ? 'RESOURCE_EXHAUSTED'
    : sawServiceBusy
      ? 'UNAVAILABLE'
      : lastParsed.status;

  throw new CascadeExhaustedError(
    lastParsed.userMessage,
    finalStatusCode,
    finalCode,
    sawTransient && attemptsMade > 0,
  );
}

export interface JinaFetchResult {
  ok: boolean;
  markdown: string;
  reason?: string;
}

/**
 * Fetches clean readable markdown for an external university URL via r.jina.ai
 * with an 8-second AbortController timeout (zero Gemini grounding quota consumed).
 */
export async function fetchCleanMarkdownViaJina(
  url: string,
  timeoutMs = 8000,
  maxChars = 14000,
  fetchImpl: typeof fetch = fetch,
): Promise<JinaFetchResult> {
  const cleanUrl = url.trim();
  if (!cleanUrl) {
    return { ok: false, markdown: '', reason: 'Empty URL' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const target = `https://r.jina.ai/${encodeURIComponent(cleanUrl)}`;
    const response = await fetchImpl(target, {
      method: 'GET',
      headers: {
        Accept: 'text/markdown, text/plain;q=0.9',
        'X-Return-Format': 'markdown',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        markdown: '',
        reason: `Jina Reader returned HTTP ${response.status}`,
      };
    }

    const raw = (await response.text()).trim();
    if (!raw || raw.length < 40) {
      return {
        ok: false,
        markdown: '',
        reason: 'Page returned empty or blocked content',
      };
    }

    // Strip excessive blank lines & cap tokens cleanly
    const compact = raw
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .slice(0, maxChars);

    return { ok: true, markdown: compact };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      markdown: '',
      reason: isAbort
        ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
        ? err.message
        : 'Unable to fetch webpage markdown',
    };
  } finally {
    clearTimeout(timer);
  }
}
