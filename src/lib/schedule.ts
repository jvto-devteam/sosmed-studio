import { byQueueOrder, stateOf, type Trip } from './sheet';
import { blocking, preflight, type CatalogProduct } from './preflight';

/**
 * When each queued trip is expected to publish.
 *
 * Worked out from the publisher's own selection rules rather than guessed, so
 * the answer changes when they do:
 *
 *   1. a trip stranded on one platform is finished first, ignoring the gate
 *   2. otherwise the oldest queued trip goes, once the interval has elapsed
 *   3. rows that fail their checks are skipped, so they consume no slot
 *
 * GitHub Actions runs the cron daily and is routinely a few minutes late, so
 * every time here means "at the earliest", never "at".
 */

/** `0 12 * * *` in jvto_instagram_automation/.github/workflows/post-trip-photos.yml. */
const CRON_UTC_HOUR = 12;
/** Only a fallback: the live value is the TRIP_POST_INTERVAL_DAYS repo variable. */
export const DEFAULT_INTERVAL_DAYS = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Jakarta is a fixed +07:00; no DST to track. */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * The posting slot on the WIB day a given moment falls on.
 *
 * The interval is anchored here rather than on the timestamp itself, because
 * a row's Uploaded At is stamped after the sheet has been read - always a
 * little past the slot the cron fired on. Adding 24h to that lands just after
 * the next slot, so the run misses it and the post slips a whole day. On
 * 2026-09-06 the cron fired at 12:00:03Z and the row was stamped 12:00:24Z,
 * and those 21 seconds cost a real posting day. sheet_queue.py counts the
 * same way; the two must agree or the panel predicts a post that is skipped.
 */
function slotOf(at: Date): Date {
  const wib = new Date(at.getTime() + WIB_OFFSET_MS);
  const midnight = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate());
  return new Date(midnight + CRON_UTC_HOUR * 60 * 60 * 1000);
}

/** The first daily run at or after `from`. */
function nextRun(from: Date): Date {
  const run = new Date(from);
  run.setUTCHours(CRON_UTC_HOUR, 0, 0, 0);
  if (run < from) run.setUTCDate(run.getUTCDate() + 1);
  return run;
}

export type Forecast = {
  /** null when the trip is published, or blocked and therefore never selected. */
  at: Date | null;
  reason: 'published' | 'blocked' | 'repair' | 'queued';
  /** Position among the trips that will actually be picked, 1-based. */
  position?: number;
};

export function forecast(
  trips: Trip[],
  catalog?: Map<string, CatalogProduct>,
  intervalDays: number = DEFAULT_INTERVAL_DAYS,
  /** Injectable so a test can state an instant instead of inheriting today's
   *  date - the first version of these tests passed on the day they were
   *  written and failed the next morning. */
  now: Date = new Date(),
): Map<string, Forecast> {
  const out = new Map<string, Forecast>();

  // The interval is measured from the newest Instagram timestamp in the sheet,
  // which is exactly what days_since_last_upload does.
  const stamps = trips
    .map((t) => Date.parse(t.uploadedAtIg))
    .filter((n) => Number.isFinite(n));
  const lastPost = stamps.length ? new Date(Math.max(...stamps)) : null;

  const eligible: Trip[] = [];

  for (const trip of [...trips].sort(byQueueOrder)) {
    const state = stateOf(trip);

    if (state === 'published') {
      out.set(trip.bookingId, { at: null, reason: 'published' });
      continue;
    }
    if (blocking(preflight(trip, catalog)).length) {
      out.set(trip.bookingId, { at: null, reason: 'blocked' });
      continue;
    }
    eligible.push(trip);
  }

  // Half-published trips are repairs: they run at the next opportunity and do
  // not wait for, or consume, an interval slot.
  const repairs = eligible.filter((t) => stateOf(t) === 'half');
  const queued = eligible.filter((t) => stateOf(t) !== 'half');

  for (const trip of repairs) {
    out.set(trip.bookingId, { at: nextRun(now), reason: 'repair' });
  }

  let cursor = lastPost ? new Date(slotOf(lastPost).getTime() + intervalDays * DAY_MS) : now;
  if (cursor < now) cursor = now;

  queued.forEach((trip, index) => {
    const at = nextRun(cursor);
    out.set(trip.bookingId, { at, reason: 'queued', position: index + 1 });
    cursor = new Date(at.getTime() + intervalDays * DAY_MS);
  });

  return out;
}

const WIB = 'Asia/Jakarta';

export function formatSlot(at: Date): string {
  const date = at.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: WIB,
  });
  const time = at.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: WIB,
  });
  return `${date}, ${time} WIB`;
}

export function relative(at: Date): string {
  const days = Math.round((at.getTime() - Date.now()) / DAY_MS);
  if (days <= 0) return 'hari ini';
  if (days === 1) return 'besok';
  return `${days} hari lagi`;
}
