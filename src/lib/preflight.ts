import { MAX_CAROUSEL, MIN_CAROUSEL, type Trip } from './sheet';

/**
 * What the publisher would refuse, worked out before it runs.
 *
 * Every check here mirrors a real failure this pipeline has already hit in
 * production, which is the whole reason the panel exists: the spreadsheet
 * shows the data, not its consequences.
 */
export type Check = {
  key: string;
  label: string;
  detail: string;
  ok: boolean;
  /** false when the answer needs a network call the caller has not made yet. */
  settled: boolean;
  /** Worth showing, but the publisher posts the trip anyway. */
  advisory?: boolean;
};

export type CatalogProduct = { retailerId: string; productId: string; reviewStatus: string };

/** The caption's trailing link is the CTA the publisher drops once a product tag replaces it. */
export function trailingLink(caption: string): string | null {
  const lines = caption.trimEnd().split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  const line = (lines[last] ?? '').trim();
  return /^https?:\/\/\S+$/.test(line) ? line : null;
}

export function preflight(trip: Trip, catalog?: Map<string, CatalogProduct>): Check[] {
  const n = trip.photos.length;
  const caption = trip.caption.trim();
  const link = trailingLink(trip.caption);
  const product = trip.packageCode ? catalog?.get(trip.packageCode) : undefined;

  const checks: Check[] = [
    {
      key: 'photos',
      label: 'Jumlah foto',
      detail: `${n} foto · carousel butuh ${MIN_CAROUSEL}–${MAX_CAROUSEL}`,
      ok: n >= MIN_CAROUSEL && n <= MAX_CAROUSEL,
      settled: true,
    },
    {
      key: 'caption',
      label: 'Caption',
      detail: caption ? `${trip.caption.length} karakter` : 'kosong',
      ok: caption.length > 0,
      settled: true,
    },
    {
      key: 'limit',
      label: 'Batas Instagram',
      detail: `${trip.caption.length}/2.200`,
      ok: trip.caption.length <= 2200,
      settled: true,
    },
    {
      key: 'link',
      label: 'Link paket',
      detail: link ? 'di baris terakhir' : 'tidak di baris terakhir',
      ok: link !== null,
      settled: true,
      advisory: true,
    },
  ];

  // The catalog answer needs a Meta call, so it stays unsettled rather than
  // failing when the caller has not made one. An unsettled check must never
  // read as a problem the crew caused.
  if (!trip.packageCode) {
    checks.push({
      key: 'product',
      advisory: true,
      label: 'Produk katalog',
      detail: 'trip ini tanpa kode paket — akan terbit tanpa tag produk',
      ok: false,
      settled: true,
    });
  } else if (!catalog) {
    checks.push({
      key: 'product',
      advisory: true,
      label: 'Produk katalog',
      detail: `${trip.packageCode} · belum diperiksa`,
      ok: false,
      settled: false,
    });
  } else if (!product) {
    checks.push({
      key: 'product',
      advisory: true,
      label: 'Produk katalog',
      detail: `${trip.packageCode} tidak ada di katalog Instagram Shop — akan terbit tanpa tag produk`,
      ok: false,
      settled: true,
    });
  } else {
    const approved = product.reviewStatus === 'approved';
    checks.push({
      key: 'product',
      advisory: true,
      label: 'Produk katalog',
      detail: approved
        ? `${trip.packageCode} · approved`
        : `${trip.packageCode} · ${product.reviewStatus} — tag akan ditolak sampai disetujui`,
      ok: approved,
      settled: true,
    });
  }

  return checks;
}

export const blocking = (checks: Check[]) => checks.filter((c) => c.settled && !c.ok && !c.advisory);
