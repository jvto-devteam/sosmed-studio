/**
 * The trip photo queue, as stored in Google Sheets.
 *
 * This column layout is a contract shared with two other codebases and must
 * not drift from either:
 *   - crew-portal  app/Services/TripPhotoSheet.php   (writes rows)
 *   - jvto_instagram_automation  sheet_queue.py      (publishes rows)
 *
 * Columns were appended rather than inserted every time the layout grew, so
 * indexes here are stable. A new column goes on the end, in all three places.
 */
export const COL = {
  NO: 0,
  BOOKING_ID: 1,
  CUSTOMER: 2,
  PACKAGE: 3,
  /** Matches the Meta catalog's retailer_id verbatim, e.g. package-SUB-3D2N-003. */
  PACKAGE_CODE: 4,
  CREW: 5,
  INSTAGRAM_USERNAMES: 6,
  LISTED_BY: 7,
  LINKS: 8,
  CAPTION: 9,
  IS_UPLOADED_IG: 10,
  UPLOADED_AT_IG: 11,
  IS_UPLOADED_FB: 12,
  UPLOADED_AT_FB: 13,
  /**
   * Posting order, lowest first. Blank on rows the crew just submitted, which
   * sorts them after every numbered row - a new trip joins the back rather
   * than jumping ahead of an order someone arranged by hand.
   */
  PRIORITY: 14,
} as const;

export const WIDTH = 15;
export const FIRST_DATA_ROW = 2;
/** A1 range covering every data row at the current width. */
export const RANGE = `A${FIRST_DATA_ROW}:O`;

/** Instagram carousels hold 2-10 items; anything else fails at publish time. */
export const MIN_CAROUSEL = 2;
export const MAX_CAROUSEL = 10;

export type Photo = { label: string; url: string };

export type Trip = {
  rowNumber: number;
  bookingId: string;
  customer: string;
  packageLabel: string;
  /** '' when the portal could not resolve one - it writes '-' in that case. */
  packageCode: string;
  crew: string;
  instagramUsernames: string[];
  listedBy: string;
  photos: Photo[];
  caption: string;
  uploadedIg: boolean;
  uploadedAtIg: string;
  uploadedFb: boolean;
  uploadedAtFb: string;
  /**
   * null when unset, NOT Infinity. This value is serialised to the browser,
   * and JSON has no Infinity: JSON.stringify turns it into null, after which
   * `null - 2` is -2 and every unordered trip sorts to the FRONT. Keeping the
   * absence as null makes the wire format honest and forces byQueueOrder to
   * say what "unset" means.
   */
  priority: number | null;
};

/**
 * One "Label: url" per line, in carousel order.
 *
 * Split on the FIRST ': ' only, so the colon inside https:// survives.
 */
export function parsePhotos(cell: string): Photo[] {
  return cell
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf(': ');
      if (at === -1) return null;
      const label = line.slice(0, at).trim();
      const url = line.slice(at + 2).trim();
      return url ? { label, url } : null;
    })
    .filter((p): p is Photo => p !== null);
}

/**
 * Google omits trailing blank cells and returns a blank row as an empty array,
 * so every row arrives ragged and is padded before any column is read.
 */
export function toTrips(values: unknown[][]): Trip[] {
  const trips: Trip[] = [];

  values.forEach((raw, index) => {
    const cells = Array.from({ length: WIDTH }, (_, i) => String((raw ?? [])[i] ?? ''));

    // A row with no booking id carries nothing we can act on.
    if (!cells[COL.BOOKING_ID].trim()) return;

    const code = cells[COL.PACKAGE_CODE].trim();

    trips.push({
      rowNumber: FIRST_DATA_ROW + index,
      bookingId: cells[COL.BOOKING_ID].trim(),
      customer: cells[COL.CUSTOMER].trim(),
      packageLabel: cells[COL.PACKAGE].trim(),
      packageCode: code === '-' ? '' : code,
      crew: cells[COL.CREW].trim(),
      instagramUsernames: cells[COL.INSTAGRAM_USERNAMES]
        .split(',')
        .map((u) => u.trim().replace(/^@/, ''))
        .filter(Boolean),
      listedBy: cells[COL.LISTED_BY].trim(),
      photos: parsePhotos(cells[COL.LINKS]),
      caption: cells[COL.CAPTION],
      uploadedIg: cells[COL.IS_UPLOADED_IG].trim().toUpperCase() === 'TRUE',
      uploadedAtIg: cells[COL.UPLOADED_AT_IG].trim(),
      uploadedFb: cells[COL.IS_UPLOADED_FB].trim().toUpperCase() === 'TRUE',
      uploadedAtFb: cells[COL.UPLOADED_AT_FB].trim(),
      priority: (() => {
        // The sheet is hand-editable, so a typed position can be anything.
        const raw = cells[COL.PRIORITY].trim();
        const n = Number(raw);
        return raw && Number.isFinite(n) ? n : null;
      })(),
    });
  });

  return trips;
}

/** Queue order: the operator's positions first, then sheet order for the rest. */
export function byQueueOrder(a: Trip, b: Trip): number {
  // Infinity is computed here and never stored on the Trip, so it cannot
  // survive a JSON round trip and come back as null.
  const rank = (t: Trip) => (t.priority === null ? Infinity : t.priority);
  return rank(a) - rank(b) || a.rowNumber - b.rowNumber;
}

export type TripState = 'queued' | 'half' | 'published' | 'anomalous';

/**
 * Marked published on Instagram with no timestamp is a state the publisher
 * cannot produce - it writes both cells together - so it means someone edited
 * the sheet by hand, and the trip will never be posted while it stays TRUE.
 */
export function stateOf(t: Trip): TripState {
  if (t.uploadedIg && !t.uploadedAtIg) return 'anomalous';
  if (t.uploadedIg && t.uploadedFb) return 'published';
  if (t.uploadedIg || t.uploadedFb) return 'half';
  return 'queued';
}
