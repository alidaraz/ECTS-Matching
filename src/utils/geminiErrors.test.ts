import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGeminiError, withGeminiRetry } from './geminiErrors';

test('parseGeminiError extracts 429 RESOURCE_EXHAUSTED into a clean user message', () => {
  const err = new Error(
    'ApiError: {"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}',
  );
  const parsed = parseGeminiError(err);
  assert.equal(parsed.statusCode, 429);
  assert.equal(parsed.status, 'RESOURCE_EXHAUSTED');
  assert.match(parsed.userMessage, /429 RESOURCE_EXHAUSTED/);
  assert.ok(!/billing-enabled/i.test(parsed.userMessage));
  assert.equal(parsed.retryable, true);
});

test('parseGeminiError marks hard limit: 0 quota errors non-retryable', () => {
  const err = new Error(
    'ApiError: {"error":{"code":429,"message":"Quota exceeded for metric: limit: 0","status":"RESOURCE_EXHAUSTED"}}',
  );
  const parsed = parseGeminiError(err);
  assert.equal(parsed.statusCode, 429);
  assert.equal(parsed.retryable, false);
});

test('parseGeminiError handles 403 and missing API key cleanly', () => {
  const err = new Error('GEMINI_API_KEY is not configured');
  const parsed = parseGeminiError(err);
  assert.equal(parsed.statusCode, 400);
  assert.match(parsed.userMessage, /Settings > Secrets/);
});

test('withGeminiRetry retries transient 503 errors and succeeds', async () => {
  let calls = 0;
  const result = await withGeminiRetry(
    async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('{"error":{"code":503,"message":"Busy","status":"UNAVAILABLE"}}');
      }
      return 'ok';
    },
    2,
    10,
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
});
