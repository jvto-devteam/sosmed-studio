import 'server-only';
import { readSheet } from './meta';
import { statusOf } from './retry';
import { COL, toTrips, type Trip } from './sheet';

/**
 * Re-read the sheet and confirm the row still holds the trip we think it does,
 * immediately before writing to it.
 *
 * Two hazards this closes. Row numbers move: anyone inserting or deleting a
 * row in the spreadsheet shifts everything below, and a stale row number would
 * write a caption onto a different trip. And a trip can be published between
 * the moment the panel rendered and the moment someone clicks save, after
 * which its photos and caption are public and must not change.
 *
 * It is a check, not a lock — Sheets offers no compare-and-set. crew-portal
 * serialises its own writes with a cache lock this app cannot join, so a crew
 * submit landing inside the same second still wins. That window is small and
 * the failure is visible (the edit simply does not appear), which is the
 * trade accepted for not routing every write through crew-portal.
 */
export type GuardResult =
  | { ok: true; trip: Trip }
  | { ok: false; status: number; message: string };

export async function guardWritable(bookingId: string): Promise<GuardResult> {
  let trips: Trip[];
  try {
    trips = toTrips(await readSheet());
  } catch (error) {
    // Unhandled, a Google quota answer here surfaced as a bare 500.
    return { ok: false, status: statusOf(error), message: (error as Error).message };
  }
  const trip = trips.find((t) => t.bookingId === bookingId);

  if (!trip) {
    return { ok: false, status: 404, message: `${bookingId} tidak ada di spreadsheet.` };
  }

  if (trip.uploadedIg || trip.uploadedFb) {
    return {
      ok: false,
      status: 409,
      message: `${bookingId} sudah terbit. Caption dan foto tidak bisa diubah lagi.`,
    };
  }

  return { ok: true, trip };
}

/** Rebuild the Link Foto cell from photos, in the format the publisher parses. */
export function encodePhotos(photos: { label: string; url: string }[]): string {
  return photos.map((p) => `${p.label}: ${p.url}`).join('\n');
}

export const CAPTION_COL = COL.CAPTION;
export const LINKS_COL = COL.LINKS;
