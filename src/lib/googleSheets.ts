/**
 * Google Sheets v4 straight from a service account, with no Composio hop.
 *
 * Composio's managed Google connection shares one Google project - and so one
 * "read requests per minute" quota - with its other customers, which is why a
 * quiet sheet could still answer 429. A service account in JVTO's own project
 * has its own quota.
 *
 * Kept free of Next/React imports so it can be unit-tested with a fake fetch.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://sheets.googleapis.com/v4/spreadsheets/';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

type Credentials = { client_email: string; private_key: string };
type Fetch = typeof fetch;

/** A1 reference for a sheet tab: names with spaces or symbols must be quoted. */
export function sheetRef(sheetName: string): string {
  return /^[A-Za-z0-9_]+$/.test(sheetName) ? sheetName : `'${sheetName.replace(/'/g, "''")}'`;
}

const b64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');

export function createSheetsClient(options: { credentialsFile: string; fetchImpl?: Fetch; now?: () => number }) {
  const doFetch: Fetch = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  let credentials: Credentials | null = null;
  let token: { value: string; expiresAt: number } | null = null;
  let tokenInflight: Promise<string> | null = null;

  function load(): Credentials {
    if (credentials) return credentials;
    const data = JSON.parse(readFileSync(options.credentialsFile, 'utf8')) as Partial<Credentials>;
    if (!data.client_email || !data.private_key) throw new Error('Google service account credentials file is invalid');
    return (credentials = { client_email: data.client_email, private_key: data.private_key });
  }

  async function exchange(): Promise<string> {
    const { client_email, private_key } = load();
    const issued = Math.floor(now() / 1000);
    const unsigned =
      b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) +
      '.' +
      b64url(JSON.stringify({ iss: client_email, scope: SCOPE, aud: TOKEN_URL, iat: issued, exp: issued + 3600 }));
    const signature = createSign('RSA-SHA256').update(unsigned).sign(private_key);

    const res = await doFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${b64url(signature)}`,
      }),
      cache: 'no-store',
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
    if (!res.ok || !body.access_token) {
      throw new Error(`Google token request failed with HTTP ${res.status}: ${(body.error_description ?? body.error ?? '').slice(0, 200)}`);
    }
    token = { value: body.access_token, expiresAt: now() + 3300_000 };
    return body.access_token;
  }

  async function accessToken(): Promise<string> {
    if (token && now() < token.expiresAt) return token.value;
    tokenInflight ??= exchange().finally(() => {
      tokenInflight = null;
    });
    return tokenInflight;
  }

  async function call(operation: string, method: string, url: string, json?: unknown) {
    const res = await doFetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        Accept: 'application/json',
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
      cache: 'no-store',
    });
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & Record<string, unknown>;
    if (!res.ok) {
      // "HTTP 429" is what the shared quota-retry in ./retry recognises.
      throw new Error(`Google Sheets ${operation} failed with HTTP ${res.status}: ${(body.error?.message ?? '').slice(0, 300)}`);
    }
    return body;
  }

  const spreadsheet = (id: string) => `${API}${encodeURIComponent(id)}`;

  return {
    /** Google's own body: `valueRanges[].values`. */
    batchGet(spreadsheetId: string, ranges: string[]) {
      const query = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
      return call('batchGet', 'GET', `${spreadsheet(spreadsheetId)}/values:batchGet?${query}`);
    },

    /** Write `values` from the top-left cell of `range`. */
    updateValues(spreadsheetId: string, range: string, values: string[][], valueInputOption: 'RAW' | 'USER_ENTERED') {
      return call(
        'update',
        'PUT',
        `${spreadsheet(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=${valueInputOption}`,
        { range, majorDimension: 'ROWS', values },
      );
    },

    /** Several ranges in one request, applied together. */
    batchUpdateValues(spreadsheetId: string, valueInputOption: 'RAW' | 'USER_ENTERED', data: { range: string; values: string[][] }[]) {
      return call('batchUpdate', 'POST', `${spreadsheet(spreadsheetId)}/values:batchUpdate`, { valueInputOption, data });
    },
  };
}

export type SheetsClient = ReturnType<typeof createSheetsClient>;
