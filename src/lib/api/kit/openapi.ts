import 'server-only';
import { z } from 'zod';
import { apiOn } from './keys';
import type { AnyOperation, ApiConfig } from './types';

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; [k: string]: unknown };
const known = new WeakMap<AnyOperation, Schema>();
export function inputSchema(op: AnyOperation): Schema {
  let s = known.get(op);
  if (!s) known.set(op, (s = z.toJSONSchema(op.input.strict(), { io: 'input' }) as Schema));
  return s;
}
export const pathFields = (op: AnyOperation) => [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

const bare = ({ $schema, ...rest }: Schema) => { void $schema; return rest; };

export function openApi(c: ApiConfig, origin: string) {
  const error = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of c.operations) {
    const { properties = {}, required = [] } = inputSchema(op);
    const inPath = pathFields(op);
    const rest = Object.keys(properties).filter((f) => !inPath.includes(f));
    const param = (where: 'path' | 'query') => (name: string) => {
      if (!properties[name]) throw new Error(`${op.name}: ${name} stands in the path but not in input`);
      const { description, ...schema } = properties[name];
      return { name, in: where, required: where === 'path' || required.includes(name), description, schema };
    };
    (paths[op.path] ??= {})[op.method.toLowerCase()] = {
      operationId: op.name, summary: op.title, description: op.description,
      parameters: [...inPath.map(param('path')), ...(op.method === 'GET' ? rest.map(param('query')) : [])],
      ...(op.method === 'GET' || !rest.length ? {} : {
        requestBody: {
          required: required.some((f) => rest.includes(f)),
          content: { 'application/json': { schema: {
            type: 'object', properties: Object.fromEntries(rest.map((f) => [f, properties[f]])),
            required: required.filter((f) => rest.includes(f)), additionalProperties: false,
          } } },
        },
      }),
      responses: {
        200: { description: 'Done.', content: { 'application/json': { schema: bare(z.toJSONSchema(op.output) as Schema) } } },
        400: error('A field is missing or wrong.'), 401: error('No key, or not a working one.'),
        403: error('This key may not do that.'), 404: error('Not there, or not yours.'),
        409: error('Not possible right now, for example because it changed meanwhile.'), 429: error('Too many calls. See Retry-After.'),
        500: error('Something went wrong on our side.'),
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: `${c.name} API`, version: '1', description: c.about },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ key: [] }],
    paths,
    components: {
      securitySchemes: { key: { type: 'http', scheme: 'bearer', description: `A key from Settings, API and AI access: td_${c.app}_...` } },
      schemas: { Error: {
        type: 'object', required: ['error'],
        properties: { error: { type: 'object', required: ['code', 'message'], properties: {
          code: { type: 'string' }, message: { type: 'string' }, fields: { type: 'object', additionalProperties: { type: 'string' } },
        } } },
      } },
    },
  };
}

export const openApiRoute = (c: ApiConfig) => async (request: Request) =>
  apiOn() ? Response.json(openApi(c, new URL(request.url).origin)) : Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 });
