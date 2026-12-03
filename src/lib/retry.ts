/**
 * Quota handling for the Google Sheets calls that go through Composio.
 *
 * Google answers 429 ("Read requests per minute") when the sheet is read too
 * often. Every save re-reads the whole sheet to confirm the row, and a reorder
 * does so as well, so a few quick clicks are enough to hit the limit. Left
 * alone that error escaped as a bare 500. Here it is retried briefly, and the
 * panel gets a message it can show when the quota really is exhausted.
 */

export const QUOTA_MESSAGE = 'Kuota Google Sheets sedang penuh. Tunggu sekitar satu menit lalu coba lagi.';

export class QuotaError extends Error {
  readonly status = 429;

  constructor() {
    super(QUOTA_MESSAGE);
    this.name = 'QuotaError';
  }
}

const QUOTA_PATTERN = /\[429\]|HTTP 429|quota exceeded|rate limit exceeded/i;

export function isQuotaMessage(message: string): boolean {
  return QUOTA_PATTERN.test(message);
}

/** A quota failure is the one case where the call did not happen, so a retry cannot double a write. */
export const QUOTA_RETRY_DELAYS_MS: readonly number[] = [1500, 3000, 6000];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withQuotaRetry<T>(
  run: () => Promise<T>,
  delaysMs: readonly number[] = QUOTA_RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isQuotaMessage((error as Error).message ?? '')) throw error;
      if (attempt >= delaysMs.length) throw new QuotaError();
      await sleep(delaysMs[attempt]);
    }
  }
}

/** HTTP status a route should answer with for a failed Sheets/Composio call. */
export function statusOf(error: unknown): number {
  return error instanceof QuotaError ? 429 : 502;
}

/**
 * Remember the last successful answer for `ttlMs`, and let concurrent callers
 * share one in-flight request. Failures are never cached.
 */
export function ttlMemo<T>(load: () => Promise<T>, ttlMs: number, now: () => number = Date.now) {
  let cached: { at: number; value: T } | null = null;
  let inflight: Promise<T> | null = null;
  let generation = 0;

  return {
    get(): Promise<T> {
      if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
      if (inflight) return inflight;

      const started = generation;
      const request = load()
        .then((value) => {
          // A clear() that landed while this was in flight means the answer
          // may predate a write; serve it to the waiters but do not keep it.
          if (started === generation) cached = { at: now(), value };
          return value;
        })
        .finally(() => {
          if (inflight === request) inflight = null;
        });
      inflight = request;
      return request;
    },
    clear(): void {
      generation += 1;
      cached = null;
    },
  };
}
