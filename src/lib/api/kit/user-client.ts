import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * For the apps whose rules live in the database (StudioShift, ChoreoSync): a client that is signed in as this person,
 * so the same row rules decide as on the pages. No mail is sent.
 * shortcut: makes a sign-in link and uses it at once, which replaces a password-reset link that person has open;
 * sign a short token instead when the app has its own signing key.
 */
const open = new Map<string, { client: Promise<SupabaseClient>; until: number }>();

export function clientAs(url: string, anonKey: string, serviceKey: string, userId: string): Promise<SupabaseClient> {
  const have = open.get(userId);
  if (have && have.until > Date.now()) return have.client;
  // Calls at the same moment share one sign-in. The second try is for another server that used its link in between.
  const signedIn = signIn(url, anonKey, serviceKey, userId).catch(() => signIn(url, anonKey, serviceKey, userId));
  const mine = { client: signedIn.then((s) => { mine.until = s.until; return s.client; }), until: Date.now() + 60_000 };
  open.set(userId, mine);
  mine.client.catch(() => { if (open.get(userId) === mine) open.delete(userId); });
  return mine.client;
}

async function signIn(url: string, anonKey: string, serviceKey: string, userId: string) {
  const off = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, serviceKey, off).auth.admin;
  const { data: person, error: noPerson } = await admin.getUserById(userId);
  if (noPerson || !person.user?.email) throw new Error(`no sign-in for the key's maker: ${noPerson?.message ?? 'no address'}`);
  const { data: link, error: noLink } = await admin.generateLink({ type: 'magiclink', email: person.user.email });
  if (noLink) throw new Error(`no link: ${noLink.message}`);
  const client = createClient(url, anonKey, off);
  const { data, error } = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
  if (error || data.user?.id !== userId || !data.session) throw new Error(`no session: ${error?.message ?? 'another person'}`);
  return { client, until: Date.now() + (data.session.expires_in - 300) * 1000 };
}
