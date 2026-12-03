import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { CAPTION_COL, guardWritable } from '@/lib/guard';
import { writeCell } from '@/lib/meta';
import { statusOf } from '@/lib/retry';

export const dynamic = 'force-dynamic';

/** Instagram's hard limit; a longer caption is refused at publish time. */
const MAX = 2200;

export async function PUT(request: Request, ctx: { params: Promise<{ bookingId: string }> }) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const { bookingId } = await ctx.params;
  const { caption } = (await request.json()) as { caption?: unknown };

  if (typeof caption !== 'string' || !caption.trim()) {
    return NextResponse.json({ message: 'Caption tidak boleh kosong.' }, { status: 422 });
  }
  if (caption.length > MAX) {
    return NextResponse.json(
      { message: `Caption ${caption.length} karakter, melebihi batas Instagram ${MAX}.` },
      { status: 422 },
    );
  }

  const guard = await guardWritable(bookingId);
  if (!guard.ok) return NextResponse.json({ message: guard.message }, { status: guard.status });

  try {
    await writeCell(guard.trip.rowNumber, CAPTION_COL, caption);
    return NextResponse.json({ ok: true, rowNumber: guard.trip.rowNumber });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: statusOf(error) });
  }
}
