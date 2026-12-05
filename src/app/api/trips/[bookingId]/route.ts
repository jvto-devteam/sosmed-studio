import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { deleteSubmission } from '@/lib/crewPortal';
import { guardWritable } from '@/lib/guard';
import { forgetSheet } from '@/lib/meta';

export const dynamic = 'force-dynamic';

/** Drop a trip from the queue together with its uploaded photos. */
export async function DELETE(_request: Request, ctx: { params: Promise<{ bookingId: string }> }) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const baseUrl = process.env.CREW_PORTAL_URL;
  const token = process.env.CREW_PORTAL_UPLOAD_TOKEN;
  if (!baseUrl || !token) {
    return NextResponse.json(
      { message: 'CREW_PORTAL_URL dan CREW_PORTAL_UPLOAD_TOKEN belum diisi.' },
      { status: 500 },
    );
  }

  const { bookingId } = await ctx.params;

  const guard = await guardWritable(bookingId);
  if (!guard.ok) return NextResponse.json({ message: guard.message }, { status: guard.status });

  const result = await deleteSubmission(bookingId, { baseUrl, token });
  // Dropped whatever the answer: a timeout can still have deleted the row.
  forgetSheet();

  return NextResponse.json({ message: result.message }, { status: result.status });
}
