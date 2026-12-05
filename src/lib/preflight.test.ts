import assert from 'node:assert/strict';
import test from 'node:test';
import { blocking, preflight, type CatalogProduct } from './preflight.ts';
import { COL, WIDTH, toTrips } from './sheet.ts';

function trip(opts: { code?: string; caption?: string; photos?: string } = {}) {
  const cells = Array.from({ length: WIDTH }, () => '');
  cells[COL.BOOKING_ID] = 'JVTO-3816';
  cells[COL.PACKAGE_CODE] = opts.code ?? 'package-SUB-3D2N-005';
  cells[COL.LINKS] = opts.photos ?? 'A: https://x/1.jpg\nB: https://x/2.jpg';
  cells[COL.CAPTION] = opts.caption ?? 'Bromo sunrise.\n\n#MountBromo';
  return toTrips([cells])[0];
}

const EMPTY_SHOP = new Map<string, CatalogProduct>();

test('a package missing from the shop and a caption without a link still publish', () => {
  // The publisher posts such a trip untagged, so the panel must not hold it back.
  const checks = preflight(trip(), EMPTY_SHOP);

  assert.deepEqual(blocking(checks), []);
  assert.deepEqual(checks.filter((c) => !c.ok).map((c) => c.key), ['link', 'product']);
});

test('a trip without a package code still publishes', () => {
  assert.deepEqual(blocking(preflight(trip({ code: '' }), EMPTY_SHOP)), []);
});

test('what the publisher really refuses still blocks', () => {
  const checks = preflight(trip({ caption: ' ', photos: 'A: https://x/1.jpg' }), EMPTY_SHOP);

  assert.deepEqual(blocking(checks).map((c) => c.key), ['photos', 'caption']);
});
