import { redirect } from 'next/navigation';
import { isSignedIn, signIn, verifyPassword } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ salah?: string }>;
}) {
  if (await isSignedIn()) redirect('/');
  const failed = (await searchParams).salah === '1';

  async function submit(form: FormData) {
    'use server';
    if (!verifyPassword(String(form.get('password') ?? ''))) redirect('/login?salah=1');
    await signIn();
    redirect('/');
  }

  return (
    <div className="login">
      <h1>Sosmed Studio</h1>
      <p>Panel internal JVTO. Masukkan kata sandi untuk melanjutkan.</p>
      <form action={submit}>
        <input type="password" name="password" placeholder="Kata sandi" autoFocus required />
        <button className="btn btn-p" type="submit">Masuk</button>
      </form>
      {failed && <p className="err">Kata sandi salah.</p>}
    </div>
  );
}
