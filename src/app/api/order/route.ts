import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { readSheet, writePriorities } from '@/lib/meta';
import { statusOf } from '@/lib/retry';
import { stateOf, toTrips } from '@/lib/sheet';

export const dynamic = 'force-dynamic';

export async function PUT(request: Request) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const { order } = (await request.json()) as { order?: unknown };

  if (!Array.isArray(order) || order.some((id) => typeof id !== 'string')) {
    return NextResponse.json({ message: 'Urutan tidak valid.' }, { status: 422 });
  }

  const wanted = order as string[];
  if (new Set(wanted).size !== wanted.length) {
    return NextResponse.json({ message: 'Ada booking id yang muncul dua kali.' }, { status: 422 });
  }

  // Re-read rather than trusting the browser's copy: row numbers move when
  // anyone inserts a row, and a trip may have been published or newly
  // submitted since the panel loaded.
  let trips: ReturnType<typeof toTrips>;
  try {
    trips = toTrips(await readSheet());
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
  const queued = trips.filter((t) => stateOf(t) !== 'published');
  const byId = new Map(queued.map((t) => [t.bookingId, t]));

  // The order has to cover exactly the queue as it stands. A stale tab would
  // otherwise leave a trip it never saw with no position, silently sending it
  // to the back of a queue someone had arranged deliberately.
  const missing = queued.filter((t) => !wanted.includes(t.bookingId)).map((t) => t.bookingId);
  const unknown = wanted.filter((id) => !byId.has(id));

  if (missing.length || unknown.length) {
    return NextResponse.json(
      {
        message:
          'Antrean sudah berubah di spreadsheet. Muat ulang dulu' +
          (missing.length ? ` — belum tercakup: ${missing.join(', ')}` : '') +
          (unknown.length ? ` — sudah tidak antre: ${unknown.join(', ')}` : '') +
          '.',
      },
      { status: 409 },
    );
  }

  try {
    await writePriorities(
      wanted.map((id, index) => ({ rowNumber: byId.get(id)!.rowNumber, position: index + 1 })),
    );
    return NextResponse.json({ ok: true, message: 'Urutan antrean disimpan.' });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
}
