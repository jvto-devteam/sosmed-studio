import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isQuotaMessage, QuotaError, statusOf, ttlMemo, withQuotaRetry } from './retry.ts';

const QUOTA = "Composio GOOGLESHEETS_BATCH_GET failed: APIError: [429]: Quota exceeded for quota metric 'Read requests'";
const instant = async () => {};

describe('isQuotaMessage', () => {
  it('recognises the Google quota answer and Composio HTTP 429', () => {
    assert.equal(isQuotaMessage(QUOTA), true);
    assert.equal(isQuotaMessage('Composio GOOGLESHEETS_BATCH_GET answered HTTP 429'), true);
  });

  it('ignores unrelated failures', () => {
    assert.equal(isQuotaMessage('Composio X failed: invalid spreadsheet id'), false);
    assert.equal(isQuotaMessage('row 4290 not found'), false);
  });
});

describe('withQuotaRetry', () => {
  it('retries a quota failure and returns the later success', async () => {
    let calls = 0;
    const result = await withQuotaRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error(QUOTA);
        return 'ok';
      },
      [1, 1, 1],
      instant,
    );
    assert.equal(result, 'ok');
    assert.equal(calls, 3);
  });

  it('gives up with a QuotaError that carries status 429', async () => {
    let calls = 0;
    await assert.rejects(
      withQuotaRetry(
        async () => {
          calls += 1;
          throw new Error(QUOTA);
        },
        [1, 1],
        instant,
      ),
      (error: unknown) => error instanceof QuotaError && statusOf(error) === 429,
    );
    assert.equal(calls, 3);
  });

  it('does not retry other errors', async () => {
    let calls = 0;
    await assert.rejects(
      withQuotaRetry(
        async () => {
          calls += 1;
          throw new Error('Composio X failed: invalid spreadsheet id');
        },
        [1, 1],
        instant,
      ),
      /invalid spreadsheet id/,
    );
    assert.equal(calls, 1);
    assert.equal(statusOf(new Error('x')), 502);
  });
});

describe('ttlMemo', () => {
  it('serves the cached value until the ttl passes', async () => {
    let calls = 0;
    let clock = 0;
    const memo = ttlMemo(async () => ++calls, 1000, () => clock);

    assert.equal(await memo.get(), 1);
    clock = 999;
    assert.equal(await memo.get(), 1);
    clock = 1000;
    assert.equal(await memo.get(), 2);
    assert.equal(calls, 2);
  });

  it('shares one in-flight request between concurrent callers', async () => {
    let calls = 0;
    const memo = ttlMemo(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return calls;
    }, 1000);

    const [a, b, c] = await Promise.all([memo.get(), memo.get(), memo.get()]);
    assert.deepEqual([a, b, c], [1, 1, 1]);
    assert.equal(calls, 1);
  });

  it('does not cache a failure', async () => {
    let calls = 0;
    const memo = ttlMemo(async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return 'fine';
    }, 1000);

    await assert.rejects(memo.get(), /boom/);
    assert.equal(await memo.get(), 'fine');
  });

  it('clear() forces a fresh read and drops an answer that predates it', async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const memo = ttlMemo(async () => {
      const mine = ++calls;
      if (mine === 1) await new Promise<void>((resolve) => (release = resolve));
      return mine;
    }, 1000);

    const first = memo.get();
    memo.clear();
    release?.();
    assert.equal(await first, 1);
    assert.equal(await memo.get(), 2);
  });
});
