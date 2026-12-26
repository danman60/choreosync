import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { ApiError, type ApiConfig, type Caller, type Scope } from './types';

const CALLS_A_MINUTE = 120;
const KEYS_A_STUDIO = 10;
const hash = (key: string) => createHash('sha256').update(key).digest('hex');

/** API_STUDIOS: absent or empty = off for everybody, a list of ids = only those, * = everybody. */
export function apiOn(studioId?: string): boolean {
  const list = (process.env.API_STUDIOS ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  return studioId === undefined ? list.length > 0 : list.includes('*') || list.includes(studioId);
}

export type KeyRow = {
  id: string; name: string; key_start: string; scopes: Scope[]; made_at: string; last_used_at: string | null;
};
const SHOWN = 'id, name, key_start, scopes, made_at, last_used_at';
const failed = (what: string, message: string) => {
  console.error('[api] keys', what, message);
  return new Error('We couldn’t reach your keys. Try again.');
};

/** The three below are for the owner's Settings page. The page checks "is an owner" first, with the app's own check. */
export async function makeKey(c: ApiConfig, by: { studioId: string; userId: string }, name: string, write: boolean) {
  if (!apiOn(by.studioId)) throw new Error('This is not switched on for your studio.');
  const clean = name.trim();
  if (!clean || clean.length > 80) throw new Error('Give the key a name of up to 80 characters.');
  // shortcut: two presses in the same instant can make an eleventh key, count in the database if that ever matters.
  if ((await listKeys(c, by.studioId)).length >= KEYS_A_STUDIO) throw new Error(`This studio has ${KEYS_A_STUDIO} working keys. Take one back first.`);
  const key = `td_${c.app}_${randomBytes(32).toString('base64url')}`;
  const { data, error } = await c.db().from(`${c.prefix}_api_keys`).insert({
    studio_id: by.studioId, made_by: by.userId, name: clean, key_hash: hash(key),
    key_start: key.slice(0, c.app.length + 8), scopes: write ? ['read', 'write'] : ['read'],
  }).select(SHOWN).single();
  if (error) throw failed('make', error.message);
  return { key, row: data as KeyRow };
}

export async function listKeys(c: ApiConfig, studioId: string): Promise<KeyRow[]> {
  const { data, error } = await c.db().from(`${c.prefix}_api_keys`).select(SHOWN)
    .eq('studio_id', studioId).is('revoked_at', null).order('made_at', { ascending: false });
  if (error) throw failed('list', error.message);
  return data as KeyRow[];
}

export async function takeKeyBack(c: ApiConfig, studioId: string, keyId: string): Promise<void> {
  const { error } = await c.db().from(`${c.prefix}_api_keys`).update({ revoked_at: new Date().toISOString() })
    .eq('studio_id', studioId).eq('id', keyId).is('revoked_at', null);
  if (error) throw failed('take back', error.message);
}

export type Entry = { caller: Caller; studioName: string; timeZone: string; callId: number };

const MOST_BYTES = 1_000_000;
/** The body as text, stopped at 1 MB while it comes in. */
export async function readBody(request: Request): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (request.body) for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.byteLength) > MOST_BYTES) throw new ApiError('bad_request', 'That is too much at once: up to 1 MB.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** The key in the header, if it can be one of this app. Costs nothing, so it comes before the body is read. */
export function keyOf(c: ApiConfig, request: Request): string {
  if (!apiOn()) throw new ApiError('not_found', 'Not found.');
  const key = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!new RegExp(`^td_${c.app}_[A-Za-z0-9_-]{43}$`).test(key)) throw wrongKey(c);
  return key;
}
const wrongKey = (c: ApiConfig) => new ApiError('unauthorized', `Send a ${c.name} key in the Authorization header: Bearer td_${c.app}_...`);

/** Key → caller. Comes right before the work, after the body is there, so a key taken back meanwhile stops. Throws unless the key is known, its maker is still an owner, and the studio is switched on. */
export async function enter(c: ApiConfig, key: string, operation: string): Promise<Entry> {
  const { data, error } = await c.db().rpc(`${c.prefix}_api_enter`, { p_hash: hash(key), p_operation: operation.slice(0, 80) });
  if (error) {
    console.error('[api] enter', error.message);
    throw new ApiError('internal', 'Something went wrong on our side. Try again.');
  }
  if (!data) throw wrongKey(c);
  const found = data as { key_id: string; studio_id: string; made_by: string; scopes: Scope[]; call_id: number; recent: number };
  const refuse = async (e: ApiError) => { await leave(c, found.call_id, e.status); return e; };
  if (!apiOn(found.studio_id)) throw await refuse(new ApiError('not_found', 'Not found.'));
  if (found.recent > CALLS_A_MINUTE) {
    throw await refuse(new ApiError('too_many_calls', `Up to ${CALLS_A_MINUTE} calls a minute. Wait a minute and go on.`));
  }
  const owner = await c.owner(found.studio_id, found.made_by);
  if (!owner) throw await refuse(new ApiError('unauthorized', 'The person who made this key is no longer an owner of this studio.'));
  return {
    caller: { keyId: found.key_id, studioId: found.studio_id, userId: found.made_by, scopes: found.scopes },
    ...owner, callId: found.call_id,
  };
}

/** Writes how the call ended. A failed note never turns a finished call into an error. */
export async function leave(c: ApiConfig, callId: number, status: number): Promise<void> {
  const { error } = await c.db().from(`${c.prefix}_api_calls`).update({ status }).eq('id', callId);
  if (error) console.error('[api] leave', error.message);
}
