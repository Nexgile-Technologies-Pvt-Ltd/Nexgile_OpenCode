/**
 * Made-up pairs of API files (DSI-1): 30 of OpenAPI and 10 of AsyncAPI, each with the breaking changes a careful
 * reader finds (`rule @ place`), or none. `compare.test.ts` runs them, `scripts/contract-packages.ts` ran the published
 * packages on them.
 */

export interface ContractPair {
  name: string;
  /** `rule @ place`, sorted; empty for a harmless change. */
  breaking: string[];
  before: string;
  after: string;
}

const head = (version: string, title = 'Orders') => `openapi: ${version}\ninfo:\n  title: ${title}\n  version: "1"\n`;
const indent = (text: string, by: number) =>
  text
    .replace(/^\n|\s+$/g, '')
    .split('\n')
    .map((line) => (line === '' ? line : ' '.repeat(by) + line))
    .join('\n');

const api = (paths: string, schemas = '', version = '3.1.0') => `${head(version)}paths:\n${indent(paths, 2)}\n${schemas === '' ? '' : `components:\n  schemas:\n${indent(schemas, 4)}\n`}`;

/** `GET /orders/{id}` that answers an order; the schema is what a pair changes. */
const reads = (order: string, version = '3.1.0') =>
  api(
    `
/orders/{id}:
  get:
    parameters:
      - {name: id, in: path, required: true, schema: {type: string}}
    responses:
      "200":
        description: The order
        content:
          application/json:
            schema: {$ref: "#/components/schemas/Order"}`,
    `
Order:
${indent(order, 2)}`,
    version,
  );

/** `POST /orders` that takes an order. */
const takes = (order: string, version = '3.1.0') =>
  api(
    `
/orders:
  post:
    requestBody:
      required: true
      content:
        application/json:
          schema: {$ref: "#/components/schemas/NewOrder"}
    responses:
      "201": {description: Taken}`,
    `
NewOrder:
${indent(order, 2)}`,
    version,
  );

/** `GET /orders` with these parameters. */
const lists = (parameters: string) =>
  api(`
/orders:
  get:
    parameters:
${indent(parameters, 6)}
    responses:
      "200": {description: The orders}`);

const ORDER = `
type: object
required: [id, state]
properties:
  id: {type: string}
  state: {type: string, enum: [open, paid, sent]}
  total: {type: number}
  note: {type: string}`;

const ERROR = '{description: Error, content: {application/problem+json: {schema: {type: object, properties: {title: {type: string}}}}}}';

export const OPENAPI_PAIRS: readonly ContractPair[] = [
  // ---- breaking ----
  {
    name: 'a method of a path is gone',
    breaking: ['route-removed @ route'],
    before: api('/orders/{id}:\n  get: {responses: {"200": {description: ok}}}\n  delete: {responses: {"204": {description: gone}}}'),
    after: api('/orders/{id}:\n  get: {responses: {"200": {description: ok}}}'),
  },
  {
    name: 'a path has another address',
    breaking: ['route-removed @ route'],
    before: api('/orders: {get: {responses: {"200": {description: ok}}}}'),
    after: api('/order-list: {get: {responses: {"200": {description: ok}}}}'),
  },
  {
    name: 'a field of an answer is gone',
    breaking: ['answer-field-removed @ Order'],
    before: reads(ORDER),
    after: reads(ORDER.replace('  total: {type: number}\n', '')),
  },
  {
    name: 'a field deep in a list of an answer has another name',
    breaking: ['answer-field-removed @ Order.lines[]'],
    before: reads('type: object\nproperties:\n  lines: {type: array, items: {type: object, properties: {sku: {type: string}, amount: {type: integer}}}}'),
    after: reads('type: object\nproperties:\n  lines: {type: array, items: {type: object, properties: {sku: {type: string}, quantity: {type: integer}}}}'),
  },
  {
    name: 'a field every answer had can be missing',
    breaking: ['answer-field-optional @ Order'],
    before: reads(ORDER),
    after: reads(ORDER.replace('[id, state]', '[id]')),
  },
  {
    name: 'a number of an answer is a text now',
    breaking: ['type-changed @ Order.total'],
    before: reads(ORDER),
    after: reads(ORDER.replace('total: {type: number}', 'total: {type: string}')),
  },
  {
    name: 'a value of an answer can be null (3.0)',
    breaking: ['type-changed @ Order.note'],
    before: reads(ORDER, '3.0.3'),
    after: reads(ORDER.replace('note: {type: string}', 'note: {type: string, nullable: true}'), '3.0.3'),
  },
  {
    name: 'a whole number of an answer can have decimals',
    breaking: ['type-changed @ Order.count'],
    before: reads('type: object\nproperties: {count: {type: integer}}'),
    after: reads('type: object\nproperties: {count: {type: number}}'),
  },
  {
    name: 'a date of an answer has a time now',
    breaking: ['type-changed @ Order.due'],
    before: reads('type: object\nproperties: {due: {type: string, format: date}}'),
    after: reads('type: object\nproperties: {due: {type: string, format: date-time}}'),
  },
  {
    name: 'a new parameter must be sent',
    breaking: ['input-required @ query shop'],
    before: lists('- {name: page, in: query, schema: {type: integer}}'),
    after: lists('- {name: page, in: query, schema: {type: integer}}\n- {name: shop, in: query, required: true, schema: {type: string}}'),
  },
  {
    name: 'a parameter that could be left out must be sent',
    breaking: ['input-required @ header X-Shop'],
    before: lists('- {name: X-Shop, in: header, schema: {type: string}}'),
    after: lists('- {name: x-shop, in: header, required: true, schema: {type: string}}'),
  },
  {
    name: 'a new field of a body must be sent, and an old one too',
    breaking: ['input-required @ NewOrder', 'input-required @ NewOrder'],
    before: takes('type: object\nrequired: [sku]\nproperties: {sku: {type: string}, count: {type: integer}}'),
    after: takes('type: object\nrequired: [sku, count, address]\nproperties: {sku: {type: string}, count: {type: integer}, address: {type: string}}'),
  },
  {
    name: 'a value of an input is no longer taken',
    breaking: ['input-narrowed @ query state'],
    before: lists('- {name: state, in: query, schema: {type: string, enum: [open, paid, sent]}}'),
    after: lists('- {name: state, in: query, schema: {type: string, enum: [open, paid]}}'),
  },
  {
    name: 'an input has tighter limits',
    breaking: ['input-narrowed @ NewOrder.count', 'input-narrowed @ NewOrder.sku'],
    before: takes('type: object\nproperties: {sku: {type: string, maxLength: 40}, count: {type: integer, minimum: 0}}'),
    after: takes('type: object\nproperties: {sku: {type: string, maxLength: 20}, count: {type: integer, exclusiveMinimum: 0}}'),
  },
  {
    name: 'a status is no longer answered',
    breaking: ['status-removed @ answer 404'],
    before: api('/orders/{id}: {get: {responses: {"200": {description: ok}, "404": {description: none}}}}'),
    after: api('/orders/{id}: {get: {responses: {"200": {description: ok}}}}'),
  },
  {
    name: 'an answer is no longer given as CSV, and a list is an object now',
    breaking: ['content-type-removed @ answer 200', 'type-changed @ answer 200'],
    before: api('/orders: {get: {responses: {"200": {description: ok, content: {text/csv: {schema: {type: string}}, application/json: {schema: {type: array, items: {type: string}}}}}}}}'),
    after: api('/orders: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {type: object, properties: {items: {type: array, items: {type: string}}}}}}}}}}'),
  },
  {
    name: 'a route asks for a sign-in',
    breaking: ['access-required @ access'],
    before: `${api('/orders: {get: {responses: {"200": {description: ok}}}}')}components: {securitySchemes: {token: {type: http, scheme: bearer}}}\n`,
    after: `${api('/orders: {get: {responses: {"200": {description: ok}}}}')}security: [{token: []}]\ncomponents: {securitySchemes: {token: {type: http, scheme: bearer}}}\n`,
  },
  {
    name: 'a schema of two routes loses a field in the answer: one change for both, found through allOf and a circle',
    breaking: ['answer-field-removed @ Node'],
    before: api(
      '/nodes: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {type: array, items: {$ref: "#/components/schemas/Node"}}}}}}}}\n/nodes/{id}: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/Node"}}}}}}}',
      'Base: {type: object, properties: {id: {type: string}, rank: {type: integer}}}\nNode: {allOf: [{$ref: "#/components/schemas/Base"}, {type: object, properties: {children: {type: array, items: {$ref: "#/components/schemas/Node"}}, parent: {$ref: "#/components/schemas/Node"}}}]}',
    ),
    after: api(
      '/nodes: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {type: array, items: {$ref: "#/components/schemas/Node"}}}}}}}}\n/nodes/{id}: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/Node"}}}}}}}',
      'Base: {type: object, properties: {id: {type: string}}}\nNode: {allOf: [{$ref: "#/components/schemas/Base"}, {type: object, properties: {children: {type: array, items: {$ref: "#/components/schemas/Node"}}, parent: {$ref: "#/components/schemas/Node"}}}]}',
    ),
  },
  // ---- harmless ----
  {
    name: 'a route, an optional parameter and an optional field are new',
    breaking: [],
    before: api('/orders:\n  get: {parameters: [{name: page, in: query, schema: {type: integer}}], responses: {"200": {description: ok}}}'),
    after: api('/orders:\n  get: {parameters: [{name: page, in: query, schema: {type: integer}}, {name: size, in: query, schema: {type: integer}}], responses: {"200": {description: ok}}}\n  post: {requestBody: {required: true, content: {application/json: {schema: {type: object}}}}, responses: {"201": {description: made}}}'),
  },
  {
    name: 'an answer has a new field',
    breaking: [],
    before: reads(ORDER),
    after: reads(`${ORDER}\n  placed: {type: string, format: date-time}`),
  },
  {
    name: 'a path parameter has another name',
    breaking: [],
    before: api('/orders/{id}: {get: {parameters: [{name: id, in: path, required: true, schema: {type: string}}], responses: {"200": {description: ok}}}}'),
    after: api('/orders/{orderId}: {get: {parameters: [{name: orderId, in: path, required: true, schema: {type: string}}], responses: {"200": {description: ok}}}}'),
  },
  {
    name: 'a schema moves into the components',
    breaking: [],
    before: api('/orders: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {type: object, required: [id], properties: {id: {type: string}, total: {type: number}}}}}}}}}'),
    after: api('/orders: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/Order"}}}}}}}', 'Order: {type: object, required: [id], properties: {id: {type: string}, total: {type: number}}}'),
  },
  {
    name: 'the same file in 3.1 instead of 3.0: nullable, exclusiveMinimum and example are written in another way',
    breaking: [],
    before: takes('type: object\nproperties: {note: {type: string, nullable: true}, count: {type: integer, minimum: 0, exclusiveMinimum: true, example: 2}}', '3.0.3'),
    after: takes('type: object\nproperties: {note: {type: [string, "null"]}, count: {type: integer, exclusiveMinimum: 0, examples: [2]}}'),
  },
  {
    name: 'a field that had to be sent can be left out, and an input takes more values',
    breaking: [],
    before: takes('type: object\nrequired: [sku, count]\nproperties: {sku: {type: string, maxLength: 20}, count: {type: integer, minimum: 1}, kind: {type: string, enum: [a, b]}}'),
    after: takes('type: object\nrequired: [sku]\nproperties: {sku: {type: string, maxLength: 40}, count: {type: number, minimum: 0}, kind: {type: string, enum: [a, b, c]}}'),
  },
  {
    name: 'an answer promises more: a field is always there, never null, and has fewer values',
    breaking: [],
    before: reads('type: object\nproperties: {id: {type: [string, "null"]}, state: {type: string, enum: [open, paid, sent]}, count: {type: number}}'),
    after: reads('type: object\nrequired: [id]\nproperties: {id: {type: string}, state: {type: string, enum: [open, paid]}, count: {type: integer}}'),
  },
  {
    name: 'words, examples, tags and the order of everything change',
    breaking: [],
    before: api('/a: {get: {summary: First, tags: [x], responses: {"200": {description: ok}, "404": {description: none}}}}\n/b: {get: {responses: {"200": {description: ok}}}}'),
    after: api('/b: {get: {deprecated: true, responses: {"200": {description: Good}}}}\n/a: {get: {responses: {"404": {description: Not there}, "200": {description: Good}}, tags: [y], summary: Second}}'),
  },
  {
    name: 'statuses are listed one by one instead of 4XX, and an error is listed beside default',
    breaking: [],
    before: api(`/a: {get: {responses: {"200": {description: ok}, "404": ${ERROR}, default: ${ERROR}}}}`),
    after: api(`/a: {get: {responses: {"200": {description: ok}, "4XX": ${ERROR}, "500": ${ERROR}, default: ${ERROR}}}}`),
  },
  {
    name: 'a field only the server sets must be there, and one only a client sets leaves the answer',
    breaking: [],
    before: api(
      '/users: {post: {requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/User"}}}}, responses: {"201": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/User"}}}}}}}',
      'User: {type: object, required: [name], properties: {name: {type: string}, id: {type: string, readOnly: true}, secret: {type: string, writeOnly: true}}}',
    ),
    after: api(
      '/users: {post: {requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/User"}}}}, responses: {"201": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/User"}}}}}}}',
      'User: {type: object, required: [name, id], properties: {name: {type: string}, id: {type: string, readOnly: true}}}',
    ),
  },
  {
    name: 'a second way to sign in, a renamed security scheme, and an input with one more form',
    breaking: [],
    before: `${api('/pay: {post: {security: [{old: []}], requestBody: {content: {application/json: {schema: {oneOf: [{$ref: "#/components/schemas/Card"}, {$ref: "#/components/schemas/Bank"}]}}}}, responses: {"200": {description: ok}}}}', 'Card: {type: object, required: [number], properties: {number: {type: string}}}\nBank: {type: object, required: [iban], properties: {iban: {type: string}}}')}  securitySchemes: {old: {type: http, scheme: bearer}}\n`,
    after: `${api('/pay: {post: {security: [{token: []}, {key: []}], requestBody: {content: {application/json: {schema: {oneOf: [{$ref: "#/components/schemas/Bank"}, {$ref: "#/components/schemas/Card"}, {$ref: "#/components/schemas/Cash"}]}}}}, responses: {"200": {description: ok}}}}', 'Cash: {type: object, properties: {till: {type: integer}}}\nCard: {type: object, required: [number], properties: {number: {type: string}}}\nBank: {type: object, required: [iban], properties: {iban: {type: string}}}')}  securitySchemes: {token: {type: http, scheme: Bearer}, key: {type: apiKey, in: header, name: X-Key}}\n`,
  },
  {
    name: 'allOf is written out, and a reference to a tree is written in another way',
    breaking: [],
    before: reads('allOf:\n  - {type: object, required: [id], properties: {id: {type: string}}}\n  - {type: object, properties: {parts: {type: array, items: {$ref: "#/components/schemas/Order"}}}}'),
    after: reads('type: object\nrequired: [id]\nproperties:\n  id: {type: string}\n  parts: {type: array, items: {$ref: "#/components/schemas/Order"}}'),
  },
];

const events = (channels: string, version = '3.0.0', operations = '') => `asyncapi: ${version}\ninfo:\n  title: Orders\n  version: "1"\nchannels:\n${indent(channels, 2)}\n${operations === '' ? '' : `operations:\n${indent(operations, 2)}\n`}`;
const created = (payload: string, action: 'send' | 'receive' = 'send') => events(`orders:\n  address: orders.created\n  messages:\n    created:\n      payload: ${payload}`, '3.0.0', `go: {action: ${action}, channel: {$ref: "#/channels/orders"}}`);

export const ASYNCAPI_PAIRS: readonly ContractPair[] = [
  {
    name: 'a channel is gone',
    breaking: ['route-removed @ route'],
    before: events('a: {address: a, messages: {m: {payload: {type: string}}}}\nb: {address: b, messages: {m: {payload: {type: string}}}}'),
    after: events('a: {address: a, messages: {m: {payload: {type: string}}}}'),
  },
  {
    name: 'a message of a channel is gone',
    breaking: ['route-removed @ message sent'],
    before: events('a: {address: a, messages: {made: {payload: {type: string}}, sent: {payload: {type: integer}}}}'),
    after: events('a: {address: a, messages: {made: {payload: {type: string}}}}'),
  },
  {
    name: 'a field of a message that is sent is gone',
    breaking: ['answer-field-removed @ message created'],
    before: created('{type: object, properties: {id: {type: string}, total: {type: number}}}'),
    after: created('{type: object, properties: {id: {type: string}}}'),
  },
  {
    name: 'a message that is received needs one more field',
    breaking: ['input-required @ message created'],
    before: created('{type: object, required: [id], properties: {id: {type: string}}}', 'receive'),
    after: created('{type: object, required: [id, shop], properties: {id: {type: string}, shop: {type: string}}}', 'receive'),
  },
  {
    name: 'what a client sends in 2.x takes fewer values (publish is an input)',
    breaking: ['input-narrowed @ message Pay · kind'],
    before: events('pay: {publish: {message: {name: Pay, payload: {type: object, properties: {kind: {type: string, enum: [card, bank]}}}}}}', '2.6.0'),
    after: events('pay: {publish: {message: {name: Pay, payload: {type: object, properties: {kind: {type: string, enum: [card]}}}}}}', '2.6.0'),
  },
  {
    name: 'a message has another format',
    breaking: ['content-type-removed @ message created'],
    before: events('a: {address: a, messages: {created: {contentType: application/json, payload: {type: string}}}}'),
    after: events('a: {address: a, messages: {created: {contentType: text/plain, payload: {type: string}}}}'),
  },
  {
    name: 'a message that is sent has a new field and one more message',
    breaking: [],
    before: events('a: {address: a, messages: {created: {payload: {type: object, required: [id], properties: {id: {type: string}}}}}}'),
    after: events('a: {address: a, messages: {created: {payload: {type: object, required: [id], properties: {id: {type: string}, at: {type: string}}}}, gone: {payload: {type: string}}}}'),
  },
  {
    name: 'a message that is received has one more field that can be left out',
    breaking: [],
    before: created('{type: object, required: [id], properties: {id: {type: string}}}', 'receive'),
    after: created('{type: object, properties: {id: {type: string}, shop: {type: string}}}', 'receive'),
  },
  {
    name: 'the same channels in 3.0 instead of 2.6',
    breaking: [],
    before: events('orders.created: {subscribe: {message: {name: created, payload: {type: object, required: [id], properties: {id: {type: string}}}}}}', '2.6.0'),
    after: events('created: {address: orders.created, messages: {created: {payload: {type: object, required: [id], properties: {id: {type: string}}}}}}', '3.0.0', 'tell: {action: send, channel: {$ref: "#/channels/created"}}'),
  },
  {
    name: 'a parameter of an address and a message key have other names',
    breaking: [],
    before: events('o: {address: "orders.{id}", messages: {m: {payload: {type: string}}}}'),
    after: events('orders: {address: "orders.{orderId}", messages: {OrderText: {payload: {type: string}}}}'),
  },
];
