import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSheetsClient, sheetRef } from './googleSheets.ts';

function credentialsFile(): string {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const file = join(mkdtempSync(join(tmpdir(), 'gsa-')), 'key.json');
  writeFileSync(file, JSON.stringify({ client_email: 'sa@example.iam.gserviceaccount.com', private_key: privateKey }));
  return file;
}

type Call = { url: string; method: string; body?: string; auth?: string };

function fakeFetch(sheets: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  let next = 0;
  const impl = (async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? String(init.body) : undefined, auth: headers.Authorization });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3599, token_type: 'Bearer' }), { status: 200 });
    }
    const reply = sheets[Math.min(next++, sheets.length - 1)];
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('sheetRef', () => {
  it('quotes tab names that need it', () => {
    assert.equal(sheetRef('Sheet1'), 'Sheet1');
    assert.equal(sheetRef('Trip Photos'), "'Trip Photos'");
    assert.equal(sheetRef("Bob's tab"), "'Bob''s tab'");
  });
});

describe('createSheetsClient', () => {
  it('exchanges a signed JWT once and reuses the token', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: { valueRanges: [{ values: [['a']] }] } }]);
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl });

    const first = (await client.batchGet('sheet-abc', ['Sheet1!A2:O'])) as { valueRanges: { values: string[][] }[] };
    await client.batchGet('sheet-abc', ['Sheet1!A2:O']);

    assert.deepEqual(first.valueRanges[0].values, [['a']]);
    const tokenCalls = calls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token'));
    assert.equal(tokenCalls.length, 1);
    assert.equal(calls.length, 3);

    const form = new URLSearchParams(tokenCalls[0].body);
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    assert.equal(form.get('assertion')!.split('.').length, 3);
    assert.equal(calls[1].auth, 'Bearer tok-1');
    assert.match(calls[1].url, /spreadsheets\/sheet-abc\/values:batchGet\?ranges=Sheet1!A2%3AO$/);
  });

  it('renews the token once it is about to expire', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: {} }]);
    let clock = 1_000_000;
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl, now: () => clock });

    await client.batchGet('s', ['A1']);
    clock += 3_301_000;
    await client.batchGet('s', ['A1']);

    assert.equal(calls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token')).length, 2);
  });

  it('writes with PUT and the input option', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: { updatedCells: 1 } }]);
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl });

    await client.updateValues('sheet-abc', 'Sheet1!B5', [['hello']], 'RAW');

    const put = calls.find((c) => c.method === 'PUT')!;
    assert.match(put.url, /\/values\/Sheet1!B5\?valueInputOption=RAW$/);
    assert.deepEqual(JSON.parse(put.body!).values, [['hello']]);
  });

  it('sends several ranges in one batchUpdate', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: {} }]);
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl });

    await client.batchUpdateValues('sheet-abc', 'RAW', [
      { range: 'Sheet1!O2', values: [['1']] },
      { range: 'Sheet1!O3', values: [['2']] },
    ]);

    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/values:batchUpdate'))!;
    assert.equal(JSON.parse(post.body!).data.length, 2);
  });

  it('names the HTTP status and Google message so the quota retry can recognise a 429', async () => {
    const { impl } = fakeFetch([{ status: 429, body: { error: { message: 'Quota exceeded for quota metric Read requests' } } }]);
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl });

    await assert.rejects(client.batchGet('s', ['A1']), /HTTP 429: Quota exceeded/);
  });

  it('reports a permission failure with its cause', async () => {
    const { impl } = fakeFetch([{ status: 403, body: { error: { message: 'The caller does not have permission' } } }]);
    const client = createSheetsClient({ credentialsFile: credentialsFile(), fetchImpl: impl });

    await assert.rejects(client.updateValues('s', 'A1', [['x']], 'RAW'), /HTTP 403: The caller does not have permission/);
  });
});
