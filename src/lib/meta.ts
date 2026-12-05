import 'server-only';

/**
 * Everything that talks to Google Sheets and Meta, through Composio's managed
 * auth. No Meta or Google credential is held by this app: Composio holds the
 * connections and this process only carries its own API key.
 */

import { createSheetsClient, sheetRef, type SheetsClient } from './googleSheets';
import { ttlMemo, withQuotaRetry } from './retry';

const EXECUTE = 'https://backend.composio.dev/api/v3/tools/execute/';
const PROXY = 'https://backend.composio.dev/api/v3/tools/execute/proxy';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const headers = () => ({
  'x-api-key': env('COMPOSIO_API_KEY'),
  'Content-Type': 'application/json',
});

/**
 * Sheets goes straight to Google when a service account file is configured
 * (GOOGLE_SHEETS_CREDENTIALS_FILE), so its quota is JVTO's own. Unset, it falls
 * back to Composio's managed connection exactly as before.
 */
let direct: SheetsClient | null = null;
function directSheets(): SheetsClient | null {
  const file = process.env.GOOGLE_SHEETS_CREDENTIALS_FILE;
  if (!file) return null;
  return (direct ??= createSheetsClient({ credentialsFile: file }));
}

const sheetTab = () => process.env.TRIP_PHOTO_SHEET_NAME || 'Sheet1';

/**
 * Composio answers HTTP 200 with `successful: false` for tool-level failures.
 * A Google quota answer (429) is retried briefly before it is reported.
 */
function execute(slug: string, args: Record<string, unknown>) {
  return withQuotaRetry(() => executeOnce(slug, args));
}

async function executeOnce(slug: string, args: Record<string, unknown>) {
  const res = await fetch(EXECUTE + slug, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ user_id: env('COMPOSIO_USER_ID'), arguments: args }),
    cache: 'no-store',
  });

  if (!res.ok) throw new Error(`Composio ${slug} answered HTTP ${res.status}`);

  const body = await res.json();
  if (body.successful !== true) throw new Error(`Composio ${slug} failed: ${body.error}`);

  return body.data ?? {};
}

/**
 * An arbitrary Graph API call through Composio's managed connection.
 *
 * The endpoint must be relative: an absolute URL skips the auth injection and
 * Meta answers with an OAuth error that says nothing about the cause.
 */
async function graph(endpoint: string) {
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      endpoint,
      method: 'GET',
      connected_account_id: env('META_CONNECTED_ACCOUNT_ID'),
    }),
    cache: 'no-store',
  });

  if (!res.ok) throw new Error(`Meta proxy answered HTTP ${res.status}`);

  const body = await res.json();
  // The proxy wraps the upstream answer: { data, status, headers }.
  const data = body.data ?? body;

  // Meta reports failures inside a 200 body, so this has to be checked by hand.
  if (data?.error) throw new Error(data.error.message ?? 'Meta returned an error');

  return data;
}

/**
 * The sheet is read by the queue list, by every guarded save and by a reorder.
 * A short shared cache keeps those from adding up against Google's per-minute
 * read quota; every write below drops it so the next read sees the change.
 */
const SHEET_TTL_MS = 15_000;
const sheetMemo = ttlMemo(readSheetFresh, SHEET_TTL_MS);

export function readSheet(): Promise<unknown[][]> {
  return sheetMemo.get();
}

/** For a change made to the sheet by another app, such as a deletion. */
export function forgetSheet(): void {
  sheetMemo.clear();
}

async function readSheetFresh(): Promise<unknown[][]> {
  const { RANGE } = await import('./sheet');
  const google = directSheets();

  const data = google
    ? await withQuotaRetry(() => google.batchGet(env('TRIP_PHOTO_SPREADSHEET_ID'), [`${sheetRef(sheetTab())}!${RANGE}`]))
    : await execute('GOOGLESHEETS_BATCH_GET', {
        spreadsheet_id: env('TRIP_PHOTO_SPREADSHEET_ID'),
        ranges: [`${sheetTab()}!${RANGE}`],
      });

  const ranges = (data.valueRanges ?? data.value_ranges ?? []) as { values?: unknown[][] }[];
  return ranges[0]?.values ?? [];
}

export type CatalogRow = { retailerId: string; productId: string; reviewStatus: string };

/**
 * The products Instagram will actually accept in product_tags.
 *
 * Deliberately NOT the catalog's own /products edge: that returns ids Meta
 * refuses at tagging time with "Cannot tag product". Only the merchant-scoped
 * ids from catalog_product_search work, and only that edge reports the review
 * status that decides whether a tag will stick.
 */
export async function readCatalog(): Promise<CatalogRow[]> {
  const ig = env('INSTAGRAM_BUSINESS_ACCOUNT_ID');

  const catalogs = await graph(`/${ig}/available_catalogs`);
  const shop = catalogs?.data?.[0];
  const catalogId = shop?.catalog_id;
  if (!catalogId) throw new Error('this Instagram account has no shop catalog');

  // `q` is REQUIRED, though nothing documents it and no error is raised: with
  // no search term the endpoint answers {"data": []} for a catalog holding 17
  // products. It worked without one until 2026-09-08. Every retailer id the
  // crew portal writes is prefixed 'package-' by PackageCode::forBooking, so
  // this term is our own naming rule rather than a guess at Meta's matching.
  const found = await graph(
    `/${ig}/catalog_product_search?catalog_id=${catalogId}&q=package&limit=100`,
  );

  const products = (found?.data ?? []).map((p: Record<string, string>) => ({
    retailerId: p.retailer_id,
    productId: p.product_id,
    reviewStatus: p.review_status,
  }));

  // An empty answer from a catalog that reports products is a broken read, not
  // a shop with nothing in it. Returning it would mark every package "not in
  // the catalog" - a settled, blocking verdict - and the panel would tell the
  // operator none of their trips will ever be picked up, which is false: the
  // publisher posts them untagged. Better to have no catalog answer at all,
  // which the checks already know how to show as unverified.
  const expected = Number(shop?.product_count ?? 0);
  if (products.length === 0 && expected > 0) {
    throw new Error(
      `catalog ${catalogId} reports ${expected} products but the search returned none`,
    );
  }

  return products;
}

/** Column letter for a zero-based index: 0 → A. */
const letter = (index: number) => String.fromCharCode(65 + index);

/**
 * Write ONE cell.
 *
 * Deliberately not a whole row. crew-portal rewrites every column on submit
 * because it owns the whole record; this panel only ever edits one field a
 * human just looked at, so a narrow write cannot clobber a column it never
 * showed. It also means the two apps collide only when they touch the same
 * cell, rather than on every concurrent write.
 */
export async function writeCell(rowNumber: number, column: number, value: string): Promise<void> {
  const google = directSheets();
  if (google) {
    // RAW for the same reason as below: a caption opening with '=' stays text.
    await withQuotaRetry(() =>
      google.updateValues(env('TRIP_PHOTO_SPREADSHEET_ID'), `${sheetRef(sheetTab())}!${letter(column)}${rowNumber}`, [[value]], 'RAW'),
    );
    sheetMemo.clear();
    return;
  }

  await execute('GOOGLESHEETS_BATCH_UPDATE', {
    spreadsheet_id: env('TRIP_PHOTO_SPREADSHEET_ID'),
    sheet_name: process.env.TRIP_PHOTO_SHEET_NAME || 'Sheet1',
    first_cell_location: `${letter(column)}${rowNumber}`,
    // RAW so a caption opening with '=', '+', '-' or '@' is stored as text
    // rather than parsed as a formula and read back as '#NAME?'.
    valueInputOption: 'RAW',
    values: [[value]],
  });
  sheetMemo.clear();
}

/**
 * Ask GitHub Actions to publish one trip.
 *
 * The panel never talks to Meta for publishing. Actions stays the only path,
 * so the tested Python publisher remains the single implementation and this
 * app cannot drift from it.
 */
export async function dispatchPublish(bookingId: string): Promise<void> {
  const repo = env('GITHUB_REPO');
  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/post-trip-photos.yml/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env('GITHUB_TOKEN')}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({
        ref: process.env.GITHUB_REF || 'main',
        inputs: { booking_id: bookingId, force: 'true' },
      }),
    },
  );

  // A dispatch answers 204 with an empty body; anything else carries a reason.
  if (res.status !== 204) {
    const detail = await res.text();
    throw new Error(`GitHub answered ${res.status}: ${detail.slice(0, 200)}`);
  }
}

const VARIABLE = 'TRIP_POST_INTERVAL_DAYS';

/**
 * The posting interval, kept as a GitHub Actions variable.
 *
 * It has to live somewhere both this panel and the workflow can read. The
 * spreadsheet is a column contract shared by three codebases and a settings
 * value has no row to sit in; an Actions variable is the workflow's own
 * configuration surface and needs no new column anywhere.
 */
function variableUrl(): string {
  return `https://api.github.com/repos/${env('GITHUB_REPO')}/actions/variables`;
}

function githubHeaders() {
  return {
    Authorization: `Bearer ${env('GITHUB_TOKEN')}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/** Falls back to 4 rather than 0: a missing value must not mean "post everything now". */
export async function readInterval(): Promise<number> {
  const res = await fetch(`${variableUrl()}/${VARIABLE}`, {
    headers: githubHeaders(),
    cache: 'no-store',
  });
  if (res.status === 404) return 4;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${VARIABLE}`);

  const days = Number((await res.json()).value);
  return Number.isFinite(days) && days > 0 ? days : 4;
}

export async function writeInterval(days: number): Promise<void> {
  const body = JSON.stringify({ name: VARIABLE, value: String(days) });

  // PATCH updates an existing variable; POST creates it. Try the update first
  // so a repo that already has it is not a 409 every time.
  let res = await fetch(`${variableUrl()}/${VARIABLE}`, {
    method: 'PATCH',
    headers: githubHeaders(),
    body,
  });

  if (res.status === 404) {
    res = await fetch(variableUrl(), { method: 'POST', headers: githubHeaders(), body });
  }

  if (res.status !== 204 && res.status !== 201) {
    throw new Error(`GitHub answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }
}

/**
 * Write the queue order in one call.
 *
 * A cell at a time would leave the queue half-reordered if the second write
 * failed, and a partial order is worse than the old one: two trips could share
 * a position, and which goes first would then be decided by row number rather
 * than by anything anyone chose.
 */
export async function writePriorities(entries: { rowNumber: number; position: number }[]): Promise<void> {
  if (entries.length === 0) return;

  const { COL } = await import('./sheet');
  const letter = String.fromCharCode(65 + COL.PRIORITY);
  const sheet = process.env.TRIP_PHOTO_SHEET_NAME || 'Sheet1';

  const google = directSheets();
  if (google) {
    await withQuotaRetry(() =>
      google.batchUpdateValues(
        env('TRIP_PHOTO_SPREADSHEET_ID'),
        'RAW',
        entries.map((e) => ({ range: `${sheetRef(sheet)}!${letter}${e.rowNumber}`, values: [[String(e.position)]] })),
      ),
    );
    sheetMemo.clear();
    return;
  }

  await execute('GOOGLESHEETS_BATCH_UPDATE_VALUES_BY_DATA_FILTER', {
    spreadsheet_id: env('TRIP_PHOTO_SPREADSHEET_ID'),
    valueInputOption: 'RAW',
    data: entries.map((e) => ({
      dataFilter: { a1Range: `${sheet}!${letter}${e.rowNumber}` },
      values: [[String(e.position)]],
    })),
  });
  sheetMemo.clear();
}
