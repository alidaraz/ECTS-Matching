/**
 * Attempts to recover a valid JSON object or array when an LLM response is truncated
 * mid-way through a large array (e.g., final university/program object cut off).
 * Walks the text tracking string state and open brace/bracket stacks, then retries
 * parsing from the latest completed object/array boundaries backwards while closing
 * any still-open containers cleanly.
 */
function tryRecoverTruncatedJson<T>(input: string): T | null {
  const firstObj = input.indexOf('{');
  const firstArr = input.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
  } else if (firstArr !== -1) {
    start = firstArr;
  }
  if (start === -1) return null;

  const text = input.slice(start);
  const stack: Array<'{' | '['> = [];
  const safeCheckpoints: Array<{ endIndex: number; closing: string }> = [];

  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{' || ch === '[') {
      stack.push(ch);
      continue;
    }

    if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.length > 0 && stack[stack.length - 1] === expected) {
        stack.pop();
        const closing = stack
          .slice()
          .reverse()
          .map((open) => (open === '{' ? '}' : ']'))
          .join('');
        safeCheckpoints.push({ endIndex: i + 1, closing });
      }
    }
  }

  // Try recovering from the furthest valid closing boundary backwards
  const maxAttempts = 80;
  let attempts = 0;
  for (let idx = safeCheckpoints.length - 1; idx >= 0 && attempts < maxAttempts; idx -= 1) {
    attempts += 1;
    const cp = safeCheckpoints[idx];
    const candidate = text.slice(0, cp.endIndex).replace(/,\s*$/, '') + cp.closing;
    try {
      const parsed = JSON.parse(candidate) as T;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Keep walking back to the previous completed object/array boundary
    }
  }

  return null;
}

/**
 * Safely parses JSON returned by LLMs, stripping markdown code fences
 * (e.g., ```json ... ```), surrounding commentary, and gracefully recovering
 * when a large JSON array is truncated mid-item at the end of output.
 */
export function safeParseLlmJson<T = Record<string, unknown>>(rawText: string): T {
  let cleaned = (rawText ?? '').trim();
  if (!cleaned) {
    throw new Error('Model returned an empty response instead of JSON.');
  }

  // Strip leading/trailing markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  } else {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  const stripTrailingCommas = (jsonCandidate: string): string =>
    jsonCandidate.replace(/,\s*([}\]])/g, '$1');

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    try {
      return JSON.parse(stripTrailingCommas(cleaned)) as T;
    } catch {
      // Proceed to outermost object/array extraction
    }

    // Fallback 1: extract outermost JSON object or array (first { to last }) if prose wraps it
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(slice) as T;
      } catch {
        try {
          return JSON.parse(stripTrailingCommas(slice)) as T;
        } catch {
          // Proceed to array or truncation recovery below
        }
      }
    }

    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      const slice = cleaned.slice(firstBracket, lastBracket + 1);
      try {
        return JSON.parse(slice) as T;
      } catch {
        try {
          return JSON.parse(stripTrailingCommas(slice)) as T;
        } catch {
          // Proceed to truncation recovery below
        }
      }
    }

    // Fallback 2: graceful recovery if final array item was truncated mid-stream
    const recovered = tryRecoverTruncatedJson<T>(cleaned);
    if (recovered !== null) {
      return recovered;
    }

    throw new Error('Unable to parse structured JSON from model output.');
  }
}
