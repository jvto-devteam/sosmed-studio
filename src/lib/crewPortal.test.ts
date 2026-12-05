import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteSubmission } from './crewPortal.ts';

const env = { baseUrl: 'https://crew.example/', token: 'rahasia' };
const answer = (status: number, body: string) => async () => new Response(body, { status });

test('asks crew-portal to delete one booking, with the shared token', async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const result = await deleteSubmission('JVTO-3816', {
    ...env,
    fetch: async (url, init) => {
      seen = { url: String(url), init: init! };
      return new Response('{"message":"JVTO-3816 dihapus"}', { status: 200 });
    },
  });

  assert.deepEqual(result, { status: 200, message: 'JVTO-3816 dihapus' });
  assert.equal(seen!.url, 'https://crew.example/api/trip-photos/delete');
  assert.equal(seen!.init.method, 'POST');
  assert.equal((seen!.init.headers as Record<string, string>)['X-Studio-Token'], 'rahasia');
  assert.equal(seen!.init.body, '{"booking_id":"JVTO-3816"}');
});

test('a refusal keeps its status and reason', async () => {
  const result = await deleteSubmission('JVTO-1', { ...env, fetch: answer(409, '{"message":"sudah terbit"}') });

  assert.deepEqual(result, { status: 409, message: 'crew-portal menolak: sudah terbit' });
});

test('an HTML error page or a bad token never reads as success or as our own logout', async () => {
  const html = await deleteSubmission('JVTO-1', { ...env, fetch: answer(500, '<html>boom</html>') });
  assert.equal(html.status, 502);

  const token = await deleteSubmission('JVTO-1', { ...env, fetch: answer(401, '{"message":"Unauthenticated."}') });
  assert.equal(token.status, 502);

  const empty = await deleteSubmission('JVTO-1', { ...env, fetch: answer(200, '<html>ok</html>') });
  assert.equal(empty.status, 502);
});

test('an unreachable crew-portal is reported, not thrown', async () => {
  const result = await deleteSubmission('JVTO-1', { ...env, fetch: async () => { throw new Error('ECONNREFUSED'); } });

  assert.equal(result.status, 502);
  assert.match(result.message, /ECONNREFUSED/);
});
