import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * For the apps whose rules live in the database (StudioShift, ChoreoSync): a client that is signed in as this person,
 * so the same row rules decide as on the pages. No mail is sent.
 * shortcut: makes a sign-in link and uses it at once, which replaces a password-reset link that person has open;
 * sign a short token instead when the app has its own signing key.
 */
const open = new Map<string, { client: Promise<SupabaseClient>; until: number; seen: number }>();

/** Pass the app's own fetch (one that reads long lists to the end, for example) if its pages use one. */
export async function clientAs(url: string, anonKey: string, serviceKey: string, userId: string, fetch?: typeof globalThis.fetch): Promise<SupabaseClient> {
  const have = open.get(userId);
  if (have && have.until > Date.now()) {
    if (have.seen > Date.now() - 10_000) return have.client;
    have.seen = Date.now();
    // Signing out or a new password in the browser ends this sign-in too. Then make a new one.
    const client = await have.client;
    if (!(await client.auth.getUser()).error) return client;
    if (open.get(userId) === have) open.delete(userId);
    return clientAs(url, anonKey, serviceKey, userId, fetch);
  }
  // Calls at the same moment share one sign-in. The second try is for another server that used its link in between.
  const signedIn = signIn(url, anonKey, serviceKey, userId, fetch).catch(() => signIn(url, anonKey, serviceKey, userId, fetch));
  const mine = { client: signedIn.then((s) => { mine.until = s.until; return s.client; }), until: Date.now() + 60_000, seen: Date.now() };
  open.set(userId, mine);
  mine.client.catch(() => { if (open.get(userId) === mine) open.delete(userId); });
  return mine.client;
}

async function signIn(url: string, anonKey: string, serviceKey: string, userId: string, fetch?: typeof globalThis.fetch) {
  const off = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, serviceKey, off).auth.admin;
  const { data: person, error: noPerson } = await admin.getUserById(userId);
  if (noPerson || !person.user?.email) throw new Error(`no sign-in for the key's maker: ${noPerson?.message ?? 'no address'}`);
  const { data: link, error: noLink } = await admin.generateLink({ type: 'magiclink', email: person.user.email });
  if (noLink) throw new Error(`no link: ${noLink.message}`);
  const client = createClient(url, anonKey, fetch ? { ...off, global: { fetch } } : off);
  const { data, error } = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
  if (error || data.user?.id !== userId || !data.session) throw new Error(`no session: ${error?.message ?? 'another person'}`);
  return { client, until: Date.now() + (data.session.expires_in - 300) * 1000 };
}
