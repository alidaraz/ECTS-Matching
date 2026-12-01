import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CascadeExhaustedError,
  DEFAULT_CASCADE_TIERS,
  MULTIMODAL_CASCADE_TIERS,
  OCR_STAGE1_CASCADE_TIERS,
  executeWithKeyRotationAndModelCascade,
  fetchCleanMarkdownViaJina,
  resolveKeyPool,
} from './geminiCascade';
import { parseApiKeyList } from './apiKeys';
import { parseGeminiError } from './geminiErrors';

test('resolveKeyPool prioritizes custom user backup keys before env default key and deduplicates', () => {
  const pool = resolveKeyPool(
    'custom-key-1, custom-key-2, custom-key-1',
    'env-default-key',
    'env-backup-key',
  );
  assert.deepEqual(pool, [
    'custom-key-1',
    'custom-key-2',
    'env-backup-key',
    'env-default-key',
  ]);
  assert.deepEqual(resolveKeyPool('', 'MY_GEMINI_API_KEY'), []);
});

test('parseApiKeyList splits comma or newline separated keys cleanly', () => {
  assert.deepEqual(parseApiKeyList(' keyA , keyB\nkeyC , keyA '), ['keyA', 'keyB', 'keyC']);
});

test('all cascade tiers prioritize gemini-2.5-flash-lite first with 6s->12s->18s backoff and zero deprecated models', () => {
  for (const tierList of [DEFAULT_CASCADE_TIERS, MULTIMODAL_CASCADE_TIERS, OCR_STAGE1_CASCADE_TIERS]) {
    assert.equal(tierList[0].model, 'gemini-2.5-flash-lite');
    assert.equal(tierList[1].delayBeforeMs, 6000);
    assert.equal(tierList[2].delayBeforeMs, 12000);
    assert.equal(tierList[3].delayBeforeMs, 18000);
    for (const tier of tierList) {
      assert.ok(
        !tier.model.includes('gemini-2.0'),
        `Deprecated model ${tier.model} must never appear in cascade tiers`,
      );
    }
  }

  const parsed429 = parseGeminiError(
    new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}'),
  );
  assert.equal(parsed429.statusCode, 429);
  assert.ok(!/billing-enabled/i.test(parsed429.userMessage));
});

test('executeWithKeyRotationAndModelCascade rotates keys on 429, invokes onRetryDelay, and applies 6s->12s backoff', async () => {
  const trace: string[] = [];
  const sleeps: number[] = [];
  const retryEvents: Array<{ delayMs: number; nextModel: string }> = [];

  const outcome = await executeWithKeyRotationAndModelCascade({
    keys: ['k1', 'k2'],
    tiers: DEFAULT_CASCADE_TIERS,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    onRetryDelay: ({ delayMs, nextModel }) => {
      retryEvents.push({ delayMs, nextModel });
    },
    runAttempt: async ({ apiKey, model }) => {
      trace.push(`${model}:${apiKey}`);
      if (model === 'gemini-2.5-flash-lite') {
        throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}');
      }
      if (model === 'gemini-2.5-flash' && apiKey === 'k1') {
        throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}');
      }
      return 'OK';
    },
  });

  assert.equal(outcome.result, 'OK');
  assert.equal(outcome.modelUsed, 'gemini-2.5-flash');
  assert.equal(outcome.keyIndexUsed, 1);
  assert.deepEqual(trace, [
    'gemini-2.5-flash-lite:k1',
    'gemini-2.5-flash-lite:k2',
    'gemini-2.5-flash-lite:k1',
    'gemini-2.5-flash-lite:k2',
    'gemini-2.5-flash:k1',
    'gemini-2.5-flash:k2',
  ]);
  assert.deepEqual(sleeps, [6000, 12000]);
  assert.deepEqual(retryEvents, [
    { delayMs: 6000, nextModel: 'gemini-2.5-flash-lite' },
    { delayMs: 12000, nextModel: 'gemini-2.5-flash' },
  ]);
});

test('executeWithKeyRotationAndModelCascade retries 503 UNAVAILABLE across all 5 tiers with 6s->12s->18s backoff', async () => {
  const trace: string[] = [];
  const sleeps: number[] = [];

  const outcome = await executeWithKeyRotationAndModelCascade({
    keys: ['k1'],
    tiers: DEFAULT_CASCADE_TIERS,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    runAttempt: async ({ model, tierIndex }) => {
      trace.push(`${tierIndex}:${model}`);
      if (tierIndex < 4) {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"The service is temporarily busy"}}');
      }
      return 'RECOVERED_ON_5TH';
    },
  });

  assert.equal(outcome.result, 'RECOVERED_ON_5TH');
  assert.equal(outcome.modelUsed, 'gemini-4-hydrogen');
  assert.equal(trace.length, 5);
  assert.deepEqual(sleeps, [6000, 12000, 18000, 18000]);
});

test('executeWithKeyRotationAndModelCascade throws CascadeExhaustedError with status 503 when all 5 attempts return 503', async () => {
  const sleeps: number[] = [];
  await assert.rejects(
    () =>
      executeWithKeyRotationAndModelCascade({
        keys: ['k1'],
        tiers: DEFAULT_CASCADE_TIERS,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        runAttempt: async () => {
          throw new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"busy"}}');
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof CascadeExhaustedError);
      assert.equal(err.statusCode, 503);
      assert.equal(err.code, 'UNAVAILABLE');
      assert.equal(err.allRateLimited, true);
      return true;
    },
  );
  assert.deepEqual(sleeps, [6000, 12000, 18000, 18000]);
});

test('executeWithKeyRotationAndModelCascade throws CascadeExhaustedError with allRateLimited=true when all 5 tiers return 429', async () => {
  const sleeps: number[] = [];
  await assert.rejects(
    () =>
      executeWithKeyRotationAndModelCascade({
        keys: ['k1'],
        tiers: DEFAULT_CASCADE_TIERS,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        runAttempt: async () => {
          throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}');
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof CascadeExhaustedError);
      assert.equal(err.statusCode, 429);
      assert.equal(err.allRateLimited, true);
      return true;
    },
  );
  assert.deepEqual(sleeps, [6000, 12000, 18000, 18000]);
});

test('fetchCleanMarkdownViaJina targets r.jina.ai and handles non-200 gracefully', async () => {
  let calledUrl = '';
  const okResult = await fetchCleanMarkdownViaJina(
    'https://www.uni-bonn.de/en/studying',
    8000,
    200,
    (async (url: string) => {
      calledUrl = url;
      return new Response('# M.Sc. Computer Science\n\nAdmission requires 60 ECTS in CS and IELTS 6.5.', {
        status: 200,
      });
    }) as typeof fetch,
  );

  assert.equal(
    calledUrl,
    `https://r.jina.ai/${encodeURIComponent('https://www.uni-bonn.de/en/studying')}`,
  );
  assert.equal(okResult.ok, true);
  assert.match(okResult.markdown, /60 ECTS/);

  const failResult = await fetchCleanMarkdownViaJina(
    'https://blocked.example.edu/admissions',
    8000,
    200,
    (async () => new Response('Forbidden', { status: 403 })) as typeof fetch,
  );
  assert.equal(failResult.ok, false);
});
