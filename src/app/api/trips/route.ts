import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { readCatalog, readInterval, readSheet } from '@/lib/meta';
import { toTrips } from '@/lib/sheet';
import { statusOf } from '@/lib/retry';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  try {
    // The catalog is a nice-to-have: a Meta outage should still let the queue
    // load, with the product check reported as unsettled rather than failing.
    const [values, catalog, interval] = await Promise.all([
      readSheet(),
      readCatalog().catch((error: Error) => ({ error: error.message })),
      // A GitHub outage should not empty the queue; fall back and carry on.
      readInterval().catch(() => 4),
    ]);

    const failed = 'error' in (catalog as object);

    return NextResponse.json(
      {
        trips: toTrips(values),
        catalog: failed ? null : catalog,
        catalogError: failed ? (catalog as { error: string }).error : null,
        intervalDays: interval,
        readAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
}
