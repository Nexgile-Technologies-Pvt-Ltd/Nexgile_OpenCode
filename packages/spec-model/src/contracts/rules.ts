/**
 * What breaks a client of an API (DSI-1), as a table with an example each. `compare.ts` finds them; the web app words
 * a change in the person's language (`specs.contracts.changes.<messageKey>`); `compare.test.ts` runs every example.
 *
 * "Answer" is what the API sends (a response, a message of an operation that sends), "input" is what it takes
 * (parameters, a request's body, a message of an operation that receives). An answer breaks a client when it can hold
 * something new or no longer holds something; an input when it takes less or asks for more.
 */

export type BreakingRule =
  | 'route-removed'
  | 'status-removed'
  | 'content-type-removed'
  | 'answer-field-removed'
  | 'answer-field-optional'
  | 'type-changed'
  | 'input-required'
  | 'input-narrowed'
  | 'access-required';

/** Changes worth a look that break no client that reads with care. */
export type NoteRule = 'answer-widened' | 'input-ignored' | 'not-compared';

export interface RuleRow {
  id: BreakingRule;
  /** In English, for the agent and the documentation. */
  title: string;
  /** Before and after, as they would stand in a file. */
  example: { before: string; after: string };
}

const file = (route: string) => `openapi: 3.1.0\ninfo: {title: Orders, version: "1"}\npaths:\n${route}`;
const answer = (schema: string) => file(`  /orders:\n    get:\n      responses:\n        "200": {description: ok, content: {application/json: {schema: ${schema}}}}\n`);
const query = (parameters: string) => file(`  /orders:\n    get:\n      parameters: [${parameters}]\n      responses: {"200": {description: ok}}\n`);

export const BREAKING_RULES: readonly RuleRow[] = [
  {
    id: 'route-removed',
    title: 'A route, a channel or a message is gone',
    example: { before: file('  /orders:\n    get: {responses: {"200": {description: ok}}}\n    delete: {responses: {"204": {description: gone}}}\n'), after: file('  /orders:\n    get: {responses: {"200": {description: ok}}}\n') },
  },
  {
    id: 'status-removed',
    title: 'An answer with this status is no longer given',
    example: { before: file('  /orders:\n    get: {responses: {"200": {description: ok}, "404": {description: none}}}\n'), after: file('  /orders:\n    get: {responses: {"200": {description: ok}}}\n') },
  },
  {
    id: 'content-type-removed',
    title: 'A body in this format is no longer taken or given',
    example: {
      before: file('  /orders:\n    get: {responses: {"200": {description: ok, content: {application/json: {}, text/csv: {}}}}}\n'),
      after: file('  /orders:\n    get: {responses: {"200": {description: ok, content: {application/json: {}}}}}\n'),
    },
  },
  {
    id: 'answer-field-removed',
    title: 'A field of an answer is gone or has another name',
    example: { before: answer('{type: object, properties: {id: {type: string}, total: {type: number}}}'), after: answer('{type: object, properties: {id: {type: string}}}') },
  },
  {
    id: 'answer-field-optional',
    title: 'A field that every answer had can be missing',
    example: { before: answer('{type: object, required: [id], properties: {id: {type: string}}}'), after: answer('{type: object, properties: {id: {type: string}}}') },
  },
  {
    id: 'type-changed',
    title: 'A value has another type',
    example: { before: answer('{type: object, properties: {id: {type: integer}}}'), after: answer('{type: object, properties: {id: {type: string}}}') },
  },
  {
    id: 'input-required',
    title: 'Something must be sent that did not have to be',
    example: { before: query(''), after: query('{name: shop, in: query, required: true, schema: {type: string}}') },
  },
  {
    id: 'input-narrowed',
    title: 'Fewer values are taken',
    example: { before: query('{name: state, in: query, schema: {type: string, enum: [open, paid]}}'), after: query('{name: state, in: query, schema: {type: string, enum: [open]}}') },
  },
  {
    id: 'access-required',
    title: 'A client must sign in, or needs more rights',
    example: {
      before: file('  /orders:\n    get: {responses: {"200": {description: ok}}}\ncomponents: {securitySchemes: {key: {type: http, scheme: bearer}}}\n'),
      after: file('  /orders:\n    get: {security: [{key: []}], responses: {"200": {description: ok}}}\ncomponents: {securitySchemes: {key: {type: http, scheme: bearer}}}\n'),
    },
  },
];
