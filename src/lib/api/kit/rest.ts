import 'server-only';
import { checkInput, runOperation, toApiError } from './core';
import { enter, keyOf, leave, readBody, type Entry } from './keys';
import { inputSchema, pathFields } from './openapi';
import { ApiError, type AnyOperation, type ApiConfig } from './types';

function find(c: ApiConfig, method: string, segments: string[]) {
  const here = c.operations.flatMap((op) => {
    const parts = op.path.slice(1).split('/');
    if (parts.length !== segments.length) return [];
    const values: Record<string, string> = {};
    const fits = parts.every((part, i) => {
      const field = /^\{(\w+)\}$/.exec(part)?.[1];
      if (field) values[field] = segments[i]!;
      return field ? true : part === segments[i];
    });
    return fits ? [{ op, values }] : [];
  });
  // /routines/next wins from /routines/{routine_id}
  here.sort((a, b) => pathFields(a.op).length - pathFields(b.op).length);
  return here.find(({ op }) => op.method === method) ?? null;
}

/** Everything in an address is text; the operation's own schema says which fields are numbers, yes/no or lists. */
function fromQuery(op: AnyOperation, query: URLSearchParams): Record<string, unknown> {
  const { properties = {} } = inputSchema(op);
  const one = (type: string | undefined, text: string) =>
    (type === 'integer' || type === 'number') && text.trim() !== '' ? Number(text)
      : type === 'boolean' && /^(true|false)$/.test(text) ? text === 'true' : text;
  return Object.fromEntries([...new Set(query.keys())].map((name) => {
    const all = query.getAll(name), field = properties[name];
    if (field?.type === 'array') {
      const items = all.length === 1 ? all[0]!.split(',') : all;
      return [name, items.map((text) => one((field.items as { type?: string } | undefined)?.type, text))];
    }
    if (all.length > 1) throw new ApiError('bad_request', `Send ${name} once.`, { [name]: 'Sent more than once.' });
    return [name, one(field?.type, all[0]!)];
  }));
}

async function fromBody(request: Request): Promise<Record<string, unknown>> {
  const text = await readBody(request);
  if (!text) return {};
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new ApiError('bad_request', 'The body is not JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('bad_request', 'The body must be one JSON object.');
  return body as Record<string, unknown>;
}

export const restRoute = (c: ApiConfig) => async (request: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  let entry: Entry | null = null;
  let status = 200;
  let where = 'rest';
  let answer: Response;
  try {
    const key = keyOf(c, request);
    const hit = find(c, request.method, (await params).path);
    where = hit?.op.name ?? 'unknown';
    // A wrong body is only told to somebody with a working key.
    const body = hit && request.method !== 'GET' ? await fromBody(request).catch((e: unknown) => e as ApiError) : null;
    entry = await enter(c, key, where);
    if (!hit) throw new ApiError('not_found', 'There is nothing at this address. See /api/v1/openapi.json for all of them.');
    if (body instanceof Error) throw body;
    const sent = body ?? fromQuery(hit.op, new URL(request.url).searchParams);
    const twice = Object.keys(hit.values).find((f) => f in sent && sent[f] !== hit.values[f]);
    if (twice) throw new ApiError('bad_request', `${twice} is already in the address.`, { [twice]: 'Differs from the address.' });
    answer = Response.json(await runOperation(hit.op, entry.caller, checkInput(hit.op, { ...sent, ...hit.values })));
  } catch (e) {
    const error = toApiError(e, where);
    status = error.status;
    answer = Response.json(error.body(), { status, headers: {
      ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), ...(status === 429 ? { 'Retry-After': '60' } : {}),
    } });
  }
  if (entry) await leave(c, entry.callId, status);
  answer.headers.set('Cache-Control', 'no-store');
  return answer;
};
