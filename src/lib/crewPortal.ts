/**
 * Delete a trip's submission through crew-portal: its sheet row and its photos.
 *
 * crew-portal does both because it owns the disk and the locks that stop a crew
 * submit from writing the row back halfway through.
 */
export async function deleteSubmission(
  bookingId: string,
  options: { baseUrl: string; token: string; fetch?: typeof fetch },
): Promise<{ status: number; message: string }> {
  try {
    const res = await (options.fetch ?? fetch)(`${options.baseUrl.replace(/\/$/, '')}/api/trip-photos/delete`, {
      method: 'POST',
      headers: { 'X-Studio-Token': options.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ booking_id: bookingId }),
      // crew-portal may wait up to 60s for its sheet lock.
      signal: AbortSignal.timeout(90_000),
    });

    const raw = await res.text();
    let message: string | undefined;
    try {
      message = JSON.parse(raw).message;
    } catch {
      /* not JSON: reported with the raw excerpt below */
    }

    if (res.ok && message) return { status: 200, message };

    return {
      // 401 here is a wrong shared token, not an expired studio session.
      status: [404, 409, 422].includes(res.status) ? res.status : 502,
      message: `crew-portal menolak: ${message ?? (raw.trim().slice(0, 200) || `HTTP ${res.status}`)}`,
    };
  } catch (error) {
    return { status: 502, message: `Tidak bisa menghubungi crew-portal: ${(error as Error).message}` };
  }
}
