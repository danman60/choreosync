import 'server-only';
import { z } from 'zod';
import { runAs } from './acting';
import { ApiError, scopeOf, type AnyOperation, type Caller, type ErrorCode } from './types';

const TRPC: Record<string, ErrorCode> = {
  BAD_REQUEST: 'bad_request', PARSE_ERROR: 'bad_request', UNPROCESSABLE_CONTENT: 'bad_request', NOT_FOUND: 'not_found',
  UNAUTHORIZED: 'not_allowed', FORBIDDEN: 'not_allowed', CONFLICT: 'conflict', PRECONDITION_FAILED: 'conflict',
  TOO_MANY_REQUESTS: 'too_many_calls',
};

const PLAIN: Record<ErrorCode, string> = {
  bad_request: 'Something in this call is not right.', unauthorized: 'This key does not work.', read_only_key: 'This key may only read.',
  not_allowed: 'This is not possible with this key.', not_found: 'Not found.', conflict: 'This is not possible right now. Read it again and retry.',
  too_many_calls: 'Too many calls. Wait a minute and go on.', internal: 'Something went wrong on our side. Try again.',
};

const fromZod = (e: z.ZodError) => {
  const fields = Object.fromEntries(e.issues.map((i) => [
    i.path.join('.') || (i.code === 'unrecognized_keys' ? i.keys.join(', ') : 'input'), i.message,
  ]));
  return new ApiError('bad_request', `Check ${Object.keys(fields).join(', ')}.`, fields);
};

/** Everything that is not meant for the caller becomes one plain sentence; the real reason goes to the log. */
export function toApiError(e: unknown, where: string): ApiError {
  if (e instanceof ApiError) return e;
  const t = e as { name?: string; code?: string; message?: string; cause?: unknown };
  // The app's own refusals, in the words its pages show.
  const code = t?.name === 'TRPCError' && t.code ? TRPC[t.code] : undefined;
  if (code) {
    if (t.cause instanceof z.ZodError) return fromZod(t.cause);
    // tRPC takes the message of an inner error when the app gave none: that one is for the log.
    const inner = !t.message || t.message === t.code || t.message === (t.cause as Error | undefined)?.message;
    if (inner) console.error('[api]', where, t.code, t.message);
    return new ApiError(code, inner ? PLAIN[code] : t.message!);
  }
  console.error('[api]', where, t?.message ?? e);
  return new ApiError('internal', 'Something went wrong on our side. Try again.');
}

/** `redirect('/x')` in a page action is how it says "saved" or "sign in": the address, or null if `e` is something else. */
export function redirectOf(e: unknown): string | null {
  const digest = (e as { digest?: unknown })?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT;') ? digest.split(';').slice(2, -2).join(';') : null;
}

/** strict: a misspelled field is an error, never a silent "saved". */
export function checkInput(op: AnyOperation, raw: unknown): Record<string, unknown> {
  const input = op.input.strict().safeParse(raw);
  if (!input.success) throw fromZod(input.error);
  return input.data as Record<string, unknown>;
}

/** `input` is checked already: by checkInput for REST, by the MCP library with the same schema for a tool. */
export async function runOperation(op: AnyOperation, caller: Caller, input: unknown): Promise<Record<string, unknown>> {
  if (!caller.scopes.includes(scopeOf(op))) throw new ApiError('read_only_key', 'This key may only read. Make one that may also change things.');
  const result = await runAs(caller, () => op.run(caller, input as never));
  const output = op.output.safeParse(result);
  if (!output.success) throw new Error(`${op.name} gave a wrong answer: ${output.error.issues.map((i: z.core.$ZodIssue) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return output.data as Record<string, unknown>;
}

/** Spread into the input of every list. */
export const listInput = {
  limit: z.number().int().min(1).max(200).default(50).describe('How many to give at once, up to 200.'),
  cursor: z.string().max(200).optional().describe('next_cursor of the answer before, for the ones after it.'),
};
export const listOutput = <T extends z.ZodType>(item: T) => z.object({
  items: z.array(item),
  next_cursor: z.string().nullable().describe('Ask again with this as cursor. null = that was all.'),
});
/** Pages through a list the app already gives whole. The cursor is the last id, so a new row in front shifts nothing. */
export function pageOf<T>(rows: T[], ask: { limit: number; cursor?: string }, idOf: (row: T) => string) {
  const before = ask.cursor === undefined ? -1 : rows.findIndex((row) => idOf(row) === ask.cursor);
  if (ask.cursor !== undefined && before < 0) throw new ApiError('conflict', 'The list changed meanwhile. Start again without cursor.');
  const items = rows.slice(before + 1, before + 1 + ask.limit);
  return { items, next_cursor: before + 1 + items.length < rows.length ? idOf(items[items.length - 1]!) : null };
}
