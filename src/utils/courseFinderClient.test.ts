import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_RESUME_BACKOFF_MS,
  CONTAINER_WAKEUP_DELAY_MS,
  CONTAINER_WAKEUP_MAX_RETRIES,
  fetchJsonWithWakeupRetry,
  isHtmlContainerWakeupResponse,
  resolveClientSideGeminiKeys,
} from './courseFinderClient.ts';

test('isHtmlContainerWakeupResponse detects Starting Server HTML splash pages before JSON.parse', () => {
  assert.equal(CONTAINER_WAKEUP_DELAY_MS, 3500);
  assert.equal(CONTAINER_WAKEUP_MAX_RETRIES, 3);

  assert.equal(
    isHtmlContainerWakeupResponse('<!DOCTYPE html><html><body>Starting Server...</body></html>'),
    true,
  );
  assert.equal(isHtmlContainerWakeupResponse('  <style>body{}</style><div>Loading</div>'), true);
  assert.equal(isHtmlContainerWakeupResponse('Starting Server... please wait'), true);
  assert.equal(isHtmlContainerWakeupResponse('{"ok": true}', 'application/json'), false);
});

test('fetchJsonWithWakeupRetry waits 3.5s and retries up to 3 times on Starting Server HTML before succeeding', async () => {
  let calls = 0;
  const delays: number[] = [];
  const retryNotices: number[] = [];

  const mockFetch = (async () => {
    calls += 1;
    if (calls <= 2) {
      return new Response('<!DOCTYPE html><html><body>Starting Server...</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response(JSON.stringify({ compactProfile: { studentName: 'Ali Daraz' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const res = await fetchJsonWithWakeupRetry<{ compactProfile: { studentName: string } }>(
    '/api/course-finder/extract-profile',
    { method: 'POST', body: '{}' },
    {
      fetchImpl: mockFetch,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
      onWakeupRetry: (attempt) => {
        retryNotices.push(attempt);
      },
    },
  );

  assert.equal(calls, 3);
  assert.deepEqual(delays, [3500, 3500]);
  assert.deepEqual(retryNotices, [1, 2]);
  assert.equal(res.data.compactProfile.studentName, 'Ali Daraz');
});

test('fetchJsonWithWakeupRetry throws clean message without raw HTML/CSS if all 3 retries still return HTML', async () => {
  let calls = 0;
  const delays: number[] = [];

  const mockFetch = (async () => {
    calls += 1;
    return new Response(
      '<!DOCTYPE html><html><style>.spinner{color:red}</style><body>Starting Server...</body></html>',
      { status: 503, headers: { 'content-type': 'text/html' } },
    );
  }) as unknown as typeof fetch;

  await assert.rejects(
    () =>
      fetchJsonWithWakeupRetry(
        '/api/course-finder/recommend',
        { method: 'POST', body: '{}' },
        {
          fetchImpl: mockFetch,
          sleepImpl: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    (err: Error) => {
      assert.ok(err.message.includes('3 automatic retries'));
      assert.ok(!err.message.includes('<style>'));
      assert.ok(!err.message.includes('<!DOCTYPE'));
      return true;
    },
  );

  assert.equal(calls, 4); // initial + 3 retries
  assert.deepEqual(delays, [3500, 3500, 3500]);
});

test('resolveClientSideGeminiKeys combines configured localStorage key rotation and VITE_GEMINI_API_KEY without duplicates', () => {
  const keys = resolveClientSideGeminiKeys(
    'AIza-vite-key',
    'AIza-backup-1, AIza-vite-key\nAIza-backup-2',
  );
  assert.deepEqual(keys, ['AIza-backup-1', 'AIza-vite-key', 'AIza-backup-2']);

  assert.deepEqual(resolveClientSideGeminiKeys('', ''), []);
});

test('fetchJsonWithWakeupRetry auto-resumes on HTTP 429 and 503 with 6s->12s->18s backoff and live status messages', async () => {
  assert.deepEqual(AUTO_RESUME_BACKOFF_MS, [6000, 12000, 18000]);

  let calls = 0;
  const sleptMs: number[] = [];
  const statusMessages: string[] = [];

  const mockFetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(
        JSON.stringify({ error: 'High demand', code: 'RESOURCE_EXHAUSTED', rateLimited: true }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      );
    }
    if (calls === 2) {
      return new Response(
        JSON.stringify({ error: 'Temporarily busy', code: 'UNAVAILABLE', rateLimited: true }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ report: { studentName: 'Ali Daraz' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const res = await fetchJsonWithWakeupRetry<{ report: { studentName: string } }>(
    '/api/evaluate',
    { method: 'POST', body: '{}' },
    {
      fetchImpl: mockFetch,
      countdownStepMs: 0,
      sleepImpl: async (ms) => {
        sleptMs.push(ms);
      },
      onAutoResume: ({ message }) => {
        statusMessages.push(message);
      },
    },
  );

  assert.equal(calls, 3);
  assert.deepEqual(sleptMs, [6000, 12000]);
  assert.deepEqual(statusMessages, [
    'High demand — auto-resuming in 6s...',
    'High demand — auto-resuming in 12s...',
  ]);
  assert.equal(res.data.report.studentName, 'Ali Daraz');
});
