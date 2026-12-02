import 'server-only';
import { cookies } from 'next/headers';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * A single shared password for an internal tool used by a handful of office
 * staff. No user accounts, because there is nothing to attribute per person
 * yet - the sheet already records who listed each trip.
 *
 * The cookie holds an HMAC of the password rather than the password itself,
 * so a leaked cookie cannot be replayed anywhere else.
 */
const COOKIE = 'sosmed_studio';

const secret = () => process.env.SESSION_SECRET || process.env.STUDIO_PASSWORD || '';

const token = () => createHmac('sha256', secret()).update('studio-session-v1').digest('hex');

/** Constant time, so a wrong password cannot be narrowed down by timing. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyPassword(input: string): boolean {
  const expected = process.env.STUDIO_PASSWORD;
  if (!expected) return false;
  return same(input, expected);
}

export async function signIn(): Promise<void> {
  (await cookies()).set(COOKIE, token(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 12,
  });
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function isSignedIn(): Promise<boolean> {
  if (!process.env.STUDIO_PASSWORD) return false;
  const value = (await cookies()).get(COOKIE)?.value;
  return !!value && same(value, token());
}
