import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { encodePhotos, guardWritable, LINKS_COL } from '@/lib/guard';
import { writeCell } from '@/lib/meta';
import { MAX_CAROUSEL, MIN_CAROUSEL, type Photo } from '@/lib/sheet';
import { statusOf } from '@/lib/retry';

export const dynamic = 'force-dynamic';

/**
 * Confirm a photo URL is something Meta can actually fetch.
 *
 * Worth the round trip: a URL that answers HTML or 404s is accepted by the
 * sheet and only fails hours later inside the publisher, where Meta reports it
 * as "Only photo or video can be accepted as media type" and says nothing
 * about the real cause.
 *
 * The two outcomes are kept apart on purpose. A definite verdict - not https,
 * malformed, 404, not an image - blocks the save. Being unable to reach the
 * host does NOT: this server is not Meta, and its network is not evidence
 * about the photo. Blocking on that turned a TLS failure on one developer
 * machine into "photo unusable" for a photo Meta had already published.
 */
type Verdict =
  | { kind: 'ok' }
  | { kind: 'bad'; why: string }
  | { kind: 'unknown'; why: string };

async function inspect(url: string): Promise<Verdict> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: 'bad', why: 'bukan URL yang sah' };
  }
  if (parsed.protocol !== 'https:') {
    return { kind: 'bad', why: 'harus https, karena Meta menolak http' };
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0', 'User-Agent': 'facebookexternalhit/1.1' },
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
    });

    // The crew portal's host answers 429 under burst load, which is why these
    // probes run one at a time. It says nothing about the photo either.
    if (res.status === 429) {
      return { kind: 'unknown', why: 'host sedang membatasi permintaan (429)' };
    }
    if (res.status >= 500) {
      return { kind: 'unknown', why: `host menjawab ${res.status}` };
    }
    if (!res.ok && res.status !== 206) {
      return { kind: 'bad', why: `menjawab HTTP ${res.status}` };
    }

    const type = res.headers.get('content-type') ?? '';
    if (type && !type.startsWith('image/')) {
      return { kind: 'bad', why: `bukan gambar (${type})` };
    }
    if (!type) return { kind: 'unknown', why: 'tanpa content-type' };

    return { kind: 'ok' };
  } catch (error) {
    return { kind: 'unknown', why: `tidak terjangkau dari server ini (${(error as Error).message.slice(0, 60)})` };
  }
}

export async function PUT(request: Request, ctx: { params: Promise<{ bookingId: string }> }) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const { bookingId } = await ctx.params;
  const { photos } = (await request.json()) as { photos?: unknown };

  if (
    !Array.isArray(photos) ||
    photos.some(
      (p) =>
        typeof p !== 'object' ||
        p === null ||
        typeof (p as Photo).url !== 'string' ||
        typeof (p as Photo).label !== 'string',
    )
  ) {
    return NextResponse.json({ message: 'Daftar foto tidak valid.' }, { status: 422 });
  }

  const next = photos as Photo[];

  if (next.length < MIN_CAROUSEL || next.length > MAX_CAROUSEL) {
    return NextResponse.json(
      {
        message:
          next.length < MIN_CAROUSEL
            ? `Carousel Instagram butuh minimal ${MIN_CAROUSEL} foto — tersisa ${next.length}.`
            : `Carousel Instagram menerima maksimal ${MAX_CAROUSEL} foto — ada ${next.length}.`,
      },
      { status: 422 },
    );
  }

  // A label carries the destination into the caption generator and the
  // publisher's log, and an empty one makes the row unreadable to a human
  // repairing it later.
  if (next.some((p) => !p.label.trim() || !p.url.trim())) {
    return NextResponse.json({ message: 'Label dan URL foto tidak boleh kosong.' }, { status: 422 });
  }

  // The sheet stores one "Label: url" per line and splits on the first ': ',
  // so a label containing that sequence would silently truncate the URL.
  const malformed = next.find((p) => p.label.includes(': ') || p.label.includes('\n') || p.url.includes('\n'));
  if (malformed) {
    return NextResponse.json(
      { message: `Label "${malformed.label}" memuat ": " atau baris baru, yang merusak format sel.` },
      { status: 422 },
    );
  }

  const guard = await guardWritable(bookingId);
  if (!guard.ok) return NextResponse.json({ message: guard.message }, { status: guard.status });

  // Only URLs that are new to this row are probed: the ones already there were
  // fetched by Meta when they were first published or checked, and re-probing
  // every photo on every save would add seconds to a routine reorder.
  const known = new Set(guard.trip.photos.map((p) => p.url));
  const fresh = next.filter((p) => !known.has(p.url));

  // Sequential, not Promise.all: the crew portal's host rate-limits bursts, so
  // probing ten photos at once manufactures failures for photos that are fine.
  const unusable: string[] = [];
  const unknown: string[] = [];
  for (const p of fresh) {
    const verdict = await inspect(p.url);
    if (verdict.kind === 'bad') unusable.push(`${p.label}: ${verdict.why}`);
    if (verdict.kind === 'unknown') unknown.push(`${p.label}: ${verdict.why}`);
  }

  if (unusable.length) {
    return NextResponse.json(
      { message: `Foto tidak bisa dipakai — ${unusable.join('; ')}` },
      { status: 422 },
    );
  }

  try {
    await writeCell(guard.trip.rowNumber, LINKS_COL, encodePhotos(next));
    return NextResponse.json({
      ok: true,
      count: next.length,
      message: unknown.length
        ? `Tersimpan, tapi ${unknown.length} foto tidak bisa diperiksa dari server ini — ${unknown.join('; ')}`
        : 'Tersimpan.',
    });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
}
