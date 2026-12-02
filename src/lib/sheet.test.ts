import assert from 'node:assert/strict';
import test from 'node:test';
import { byQueueOrder, toTrips, WIDTH, COL } from './sheet.ts';

/** A sheet row: booking id, and optionally a queue position in column O. */
function row(bookingId: string, priority = ''): string[] {
  const cells = Array.from({ length: WIDTH }, () => '');
  cells[COL.BOOKING_ID] = bookingId;
  cells[COL.PRIORITY] = priority;
  return cells;
}

test('a trip with no queue position sorts behind every numbered one', () => {
  const trips = toTrips([row('OLD-1', '2'), row('OLD-2', '3'), row('NEW-1'), row('NEW-2')]);
  assert.deepEqual(
    [...trips].sort(byQueueOrder).map((t) => t.bookingId),
    ['OLD-1', 'OLD-2', 'NEW-1', 'NEW-2'],
  );
});

test('it still sorts last after the trip has been through JSON', () => {
  // The sidebar sorts in the browser, on trips that crossed the wire from
  // /api/trips. Marking "unset" with Infinity passed the test above and still
  // put every new trip FIRST in production, because JSON has no Infinity:
  // stringify turns it into null and `null - 2` is -2. This test is the one
  // that would have caught it.
  const trips = toTrips([row('OLD-1', '2'), row('OLD-2', '3'), row('NEW-1'), row('NEW-2')]);
  const overTheWire = JSON.parse(JSON.stringify(trips)) as typeof trips;

  assert.deepEqual(
    overTheWire.sort(byQueueOrder).map((t) => t.bookingId),
    ['OLD-1', 'OLD-2', 'NEW-1', 'NEW-2'],
  );
});

test('a hand-typed position that is not a number is treated as unset', () => {
  const trips = toTrips([row('TYPO', 'satu'), row('NUMBERED', '9')]);
  assert.equal(trips.find((t) => t.bookingId === 'TYPO')?.priority, null);
  assert.deepEqual(
    [...trips].sort(byQueueOrder).map((t) => t.bookingId),
    ['NUMBERED', 'TYPO'],
  );
});
