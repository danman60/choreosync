import type { z } from 'zod';

export type Scope = 'read' | 'write';

/** Who is calling. `studioId` is whose data it is: the studio, in ChoreoSync the account, in StudioShift the profile. */
export type Caller = { keyId: string; studioId: string; userId: string; scopes: Scope[] };

export type Operation<I extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> = {
  /** verb_noun: list_routines, get_routine, create_routine, update_routine. Also the MCP tool name. */
  name: string;
  method: 'GET' | 'POST' | 'PATCH';
  /** /routines/{routine_id}: each name in braces is a text field of `input`. */
  path: `/${string}`;
  title: string;
  /** In a studio owner's words: what it gives, when to use it, what it does not do. */
  description: string;
  /** Path, query and body fields in one flat object, each with .describe(). */
  input: I;
  /** Only the fields named here leave the server. */
  output: O;
  /** Changes or cancels something that is already there. Always true for PATCH; say it yourself on such a POST. */
  overwrites?: boolean;
  run(caller: Caller, input: z.output<I>): Promise<z.input<O>>;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyOperation = Operation<any, any>;
export const defineOperation = <I extends z.ZodObject, O extends z.ZodObject>(op: Operation<I, O>) => op;

/** GET reads, everything else changes something. Not a field, so nobody can get it wrong. */
export const scopeOf = (op: AnyOperation): Scope => (op.method === 'GET' ? 'read' : 'write');

export type ApiConfig = {
  /** Lower case, in the key: td_<app>_... */
  app: string;
  /** As written on the pages. */
  name: string;
  /** The server-only database client, already on the right schema. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: () => { from(table: string): any; rpc(fn: string, args: Record<string, unknown>): any };
  /** The tables and the function are <prefix>_api_keys, <prefix>_api_calls, <prefix>_api_enter. */
  prefix: string;
  /** Asked on every call: is this person still an owner here? null = no, and the key stops working. */
  owner: (studioId: string, userId: string) => Promise<{ studioName: string; timeZone: string } | null>;
  /** One or two sentences for an AI about what this app is for. */
  about: string;
  operations: AnyOperation[];
};

const STATUS = {
  bad_request: 400, unauthorized: 401, read_only_key: 403, not_allowed: 403, not_found: 404,
  conflict: 409, too_many_calls: 429, internal: 500,
} as const;
export type ErrorCode = keyof typeof STATUS;

/** The only kind of error whose words reach the caller. */
export class ApiError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string, readonly fields?: Record<string, string>) {
    super(message);
    this.status = STATUS[code];
  }
  body() {
    return { error: { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) } };
  }
}
export const notFound = (what: string) => new ApiError('not_found', `${what} was not found.`);
