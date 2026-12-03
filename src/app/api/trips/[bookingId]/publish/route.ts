import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { guardWritable } from '@/lib/guard';
import { dispatchPublish, readCatalog } from '@/lib/meta';
import { blocking, preflight } from '@/lib/preflight';
import { statusOf } from '@/lib/retry';

export const dynamic = 'force-dynamic';

export async function POST(_request: Request, ctx: { params: Promise<{ bookingId: string }> }) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const { bookingId } = await ctx.params;

  const guard = await guardWritable(bookingId);
  if (!guard.ok) return NextResponse.json({ message: guard.message }, { status: guard.status });

  // The browser already ran these, but the button is not the authority: a stale
  // tab or a direct call must not queue a post Instagram will refuse.
  const catalog = await readCatalog()
    .then((rows) => new Map(rows.map((p) => [p.retailerId, p])))
    .catch(() => undefined);

  const failed = blocking(preflight(guard.trip, catalog));
  if (failed.length) {
    return NextResponse.json(
      { message: `Belum lolos pemeriksaan: ${failed.map((c) => c.label).join(', ')}.` },
      { status: 422 },
    );
  }

  try {
    await dispatchPublish(bookingId);
    return NextResponse.json({ ok: true, message: `${bookingId} dikirim ke GitHub Actions.` });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
}
