import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';
import { readInterval, writeInterval } from '@/lib/meta';

export const dynamic = 'force-dynamic';

/** A day is the smallest useful step; a month is already an odd cadence. */
const MIN = 1;
const MAX = 30;

export async function PUT(request: Request) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const { days } = (await request.json()) as { days?: unknown };
  const value = Number(days);

  if (!Number.isInteger(value) || value < MIN || value > MAX) {
    return NextResponse.json(
      { message: `Jarak posting harus bilangan bulat ${MIN}–${MAX} hari.` },
      { status: 422 },
    );
  }

  try {
    await writeInterval(value);
    return NextResponse.json({
      ok: true,
      days: value,
      message: `Jarak posting jadi ${value} hari. Berlaku mulai run berikutnya.`,
    });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: 502 });
  }
}

export async function GET() {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }
  try {
    return NextResponse.json({ days: await readInterval() });
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: 502 });
  }
}
