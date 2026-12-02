import { NextResponse } from 'next/server';
import { isSignedIn } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Hand a photo to crew-portal and return the URL it saved it under.
 *
 * The file has to land on the same host and in the same directory as every
 * other trip photo - Instagram has been fetching that shape for weeks, and a
 * second storage location would be a second thing that can quietly become
 * unreachable. crew-portal already owns that disk and already knows what a
 * URL Instagram can reach looks like, so the upload goes through it rather
 * than around it.
 */
export async function POST(request: Request) {
  if (!(await isSignedIn())) {
    return NextResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const base = process.env.CREW_PORTAL_URL;
  const token = process.env.CREW_PORTAL_UPLOAD_TOKEN;
  if (!base || !token) {
    return NextResponse.json(
      { message: 'CREW_PORTAL_URL dan CREW_PORTAL_UPLOAD_TOKEN belum diisi.' },
      { status: 500 },
    );
  }

  const incoming = await request.formData();
  const photo = incoming.get('photo');
  const name = String(incoming.get('name') ?? 'foto');

  if (!(photo instanceof File) || photo.size === 0) {
    return NextResponse.json({ message: 'Tidak ada berkas yang dikirim.' }, { status: 422 });
  }

  const body = new FormData();
  body.append('photo', photo, photo.name || 'photo.jpg');
  body.append('name', name.slice(0, 120));

  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/trip-photos`, {
      method: 'POST',
      headers: { 'X-Studio-Token': token, Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(60_000),
    });

    // Read as text first. A PHP notice or an HTML error page ahead of the JSON
    // makes res.json() throw, and swallowing that leaves "HTTP 422" with the
    // actual reason - which crew-portal did send - thrown away.
    const raw = await res.text();
    let data: { url?: string; message?: string; errors?: Record<string, string[]> } = {};
    try {
      data = JSON.parse(raw);
    } catch {
      const embedded = raw.match(/\{[\s\S]*\}$/)?.[0];
      if (embedded) {
        try {
          data = JSON.parse(embedded);
        } catch {
          /* fall through to the raw excerpt below */
        }
      }
    }

    if (!res.ok) {
      // Laravel's validation errors arrive under `errors`; its own guard
      // messages under `message`. Both name the cause, so pass them through
      // rather than replacing them with something vaguer.
      const detail =
        data.message ??
        (data.errors
          ? Object.values(data.errors).flat().join(' ')
          : raw.trim().slice(0, 200) || `HTTP ${res.status}`);
      return NextResponse.json({ message: `crew-portal menolak: ${detail}` }, { status: 422 });
    }

    if (!data.url) {
      return NextResponse.json({ message: 'crew-portal tidak mengembalikan URL.' }, { status: 502 });
    }

    return NextResponse.json({ url: data.url });
  } catch (error) {
    return NextResponse.json(
      { message: `Tidak bisa menghubungi crew-portal: ${(error as Error).message}` },
      { status: 502 },
    );
  }
}
