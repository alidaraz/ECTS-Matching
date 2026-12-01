export interface ParsedGeminiError {
  statusCode: number;
  status: string;
  userMessage: string;
  retryable: boolean;
  retryDelayMs?: number;
}

function parseRetryDelayMs(details: unknown): number | undefined {
  if (!Array.isArray(details)) return undefined;
  for (const item of details) {
    if (item && typeof item === 'object' && 'retryDelay' in item) {
      const raw = String((item as { retryDelay?: string }).retryDelay || '');
      const match = raw.match(/^(\d+(?:\.\d+)?)s$/);
      if (match) {
        return Math.round(Number(match[1]) * 1000);
      }
    }
  }
  return undefined;
}

export function parseGeminiError(err: unknown): ParsedGeminiError {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const errObj = err as { status?: number; code?: number } | null;

  let statusCode = Number(errObj?.status || errObj?.code || 0);
  let apiStatus = '';
  let innerMessage = rawMessage;
  let retryDelayMs: number | undefined;

  // Attempt to extract embedded JSON payload from SDK ApiError messages
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart));
      const inner = parsed?.error ?? parsed;
      if (typeof inner?.code === 'number') statusCode = inner.code;
      if (typeof inner?.status === 'string') apiStatus = inner.status;
      if (typeof inner?.message === 'string') innerMessage = inner.message;
      retryDelayMs = parseRetryDelayMs(inner?.details);
    } catch {
      // Fall through to string matching
    }
  }

  if (!statusCode) {
    if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
      statusCode = 429;
      apiStatus = apiStatus || 'RESOURCE_EXHAUSTED';
    } else if (rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED')) {
      statusCode = 403;
      apiStatus = apiStatus || 'PERMISSION_DENIED';
    } else if (rawMessage.includes('400') || rawMessage.includes('API_KEY_INVALID')) {
      statusCode = 400;
      apiStatus = apiStatus || 'INVALID_ARGUMENT';
    } else if (rawMessage.includes('404') || rawMessage.includes('NOT_FOUND')) {
      statusCode = 404;
      apiStatus = apiStatus || 'NOT_FOUND';
    } else if (
      rawMessage.includes('503') ||
      rawMessage.includes('502') ||
      rawMessage.includes('504') ||
      rawMessage.includes('UNAVAILABLE') ||
      /temporarily\s+busy|overloaded|service\s+unavailable/i.test(rawMessage)
    ) {
      statusCode = 503;
      apiStatus = apiStatus || 'UNAVAILABLE';
    } else {
      statusCode = 500;
      apiStatus = apiStatus || 'INTERNAL';
    }
  }

  if (rawMessage.includes('GEMINI_API_KEY')) {
    return {
      statusCode: 400,
      status: 'MISSING_API_KEY',
      userMessage:
        'Gemini API key is not configured. Please add your key in the Settings > Secrets panel.',
      retryable: false,
    };
  }

  if (statusCode === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    const isHardZeroQuota = innerMessage.includes('limit: 0');
    return {
      statusCode: 429,
      status: 'RESOURCE_EXHAUSTED',
      userMessage:
        'High demand on Gemini right now (429 RESOURCE_EXHAUSTED). Automatic retry backoff was exhausted — please wait a few seconds and try again.',
      retryable: !isHardZeroQuota && (!retryDelayMs || retryDelayMs <= 5000),
      retryDelayMs,
    };
  }

  if (statusCode === 403 || statusCode === 401 || rawMessage.includes('API_KEY_INVALID')) {
    return {
      statusCode,
      status: apiStatus || 'PERMISSION_DENIED',
      userMessage:
        'Gemini API authentication failed. Please verify your API key in the Settings > Secrets panel.',
      retryable: false,
    };
  }

  if (statusCode === 404) {
    return {
      statusCode: 404,
      status: 'NOT_FOUND',
      userMessage: 'The requested Gemini model endpoint was not found.',
      retryable: false,
    };
  }

  if (
    statusCode === 503 ||
    statusCode === 502 ||
    statusCode === 504 ||
    apiStatus === 'UNAVAILABLE' ||
    /temporarily\s+busy|overloaded|service\s+unavailable/i.test(innerMessage)
  ) {
    return {
      statusCode: 503,
      status: apiStatus || 'UNAVAILABLE',
      userMessage:
        'The Gemini service is temporarily busy. Please try again in a few seconds.',
      retryable: true,
      retryDelayMs: 2000,
    };
  }

  return {
    statusCode,
    status: apiStatus || 'ERROR',
    userMessage: innerMessage.length > 260 ? `${innerMessage.slice(0, 260)}...` : innerMessage,
    retryable: false,
  };
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2,
  baseDelayMs = 1200,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      const parsed = parseGeminiError(err);
      if (!parsed.retryable || attempt >= maxRetries) {
        throw err;
      }
      const waitMs = Math.min(
        5000,
        parsed.retryDelayMs ?? baseDelayMs * Math.pow(2, attempt),
      );
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
