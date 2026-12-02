import assert from 'node:assert/strict';
import test from 'node:test';
import { forecast } from './schedule.ts';
import { COL, WIDTH, toTrips, type Trip } from './sheet.ts';
import type { CatalogProduct } from './preflight.ts';

const CODE = 'package-SUB-3D2N-002';
/** Every preflight check has to pass, or forecast calls the trip blocked and
 *  gives it no slot at all. */
const CATALOG = new Map<string, CatalogProduct>([
  [CODE, { retailerId: CODE, productId: '1', reviewStatus: 'approved' } as CatalogProduct],
]);

function row(bookingId: string, opts: { uploadedAt?: string; photos?: string } = {}): string[] {
  const cells = Array.from({ length: WIDTH }, () => '');
  cells[COL.BOOKING_ID] = bookingId;
  cells[COL.PACKAGE_CODE] = CODE;
  cells[COL.LINKS] = opts.photos ?? 'A: https://x/1.jpg\nB: https://x/2.jpg';
  // The trailing package link is one of the preflight checks; without it the
  // trip is 'blocked' and never gets a slot at all.
  cells[COL.CAPTION] = 'Bromo sunrise.\n\nhttps://javavolcano-touroperator.com/paket/bromo';
  if (opts.uploadedAt) {
    cells[COL.IS_UPLOADED_IG] = 'TRUE';
    cells[COL.UPLOADED_AT_IG] = opts.uploadedAt;
    cells[COL.IS_UPLOADED_FB] = 'TRUE';
    cells[COL.UPLOADED_AT_FB] = opts.uploadedAt;
  }
  return cells;
}

/** The WIB calendar date of a forecast slot, as YYYY-MM-DD. */
function wibDay(at: Date): string {
  return new Date(at.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Fixed, so these assertions mean the same thing on any day they are run. */
const NOW = new Date('2026-09-07T04:00:00Z');

function days(trips: Trip[], intervalDays: number): string[] {
  const out = forecast(trips, CATALOG, intervalDays, NOW);
  return trips
    .filter((t) => out.get(t.bookingId)?.reason === 'queued')
    .map((t) => wibDay(out.get(t.bookingId)!.at!));
}

test('the minutes a publish took do not push the next post to the following day', () => {
  // The cron fired 2026-09-06 at 12:00:03Z and the row was stamped 12:00:24Z.
  // Anchoring the interval on that stamp put the next post a day late, and the
  // panel showed "besok" for a post due tonight.
  const trips = toTrips([
    row('DONE', { uploadedAt: '2026-09-06T12:00:24.110876Z' }),
    row('NEXT'),
  ]);

  assert.deepEqual(days(trips, 1), ['2026-09-07']);
});

test('every later post keeps the same spacing as the first', () => {
  // The old anchor made only the FIRST hop late: it started from a real
  // timestamp with seconds, while the ones after it started from an exact
  // slot. The queue read Tue, then Wed, Thu, Fri - one gap of two days
  // followed by gaps of one.
  const trips = toTrips([
    row('DONE', { uploadedAt: '2026-09-06T12:00:24.110876Z' }),
    row('A'), row('B'), row('C'),
  ]);

  assert.deepEqual(days(trips, 2), ['2026-09-08', '2026-09-10', '2026-09-12']);
});
