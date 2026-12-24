/** What callers of an API are looked for by, and what a change means for one of them (IMP-4). */
import { describe, expect, test } from 'bun:test';
import { compareContracts, MAX_CHANGE_ROUTES } from '../compare.ts';
import { apiSurface, isTouched, reachOf, routeKeyOf, SURFACE_LIMITS } from '../surface.ts';

const ORDERS = `openapi: 3.1.0
info: {title: Orders, version: "1"}
servers: [{url: https://orders.example.test/v1}, {url: "/v1"}]
paths:
  /orders:
    get:
      operationId: listOrders
      parameters: [{name: state, in: query, schema: {type: string}}]
      responses: {"200": {description: ok, headers: {X-Total: {schema: {type: integer}}}, content: {application/json: {schema: {type: array, items: {$ref: "#/components/schemas/Order"}}}}}}
    post:
      deprecated: true
      callbacks: {paid: {"{$request.body#/hook}": {post: {responses: {"200": {description: ok}}}}}}
      requestBody: {content: {application/json: {schema: {$ref: "../../items/api/items.yaml#/components/schemas/Item"}}}}
      responses: {"201": {description: made}}
  /orders/{id}: {get: {operationId: getOrder, responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/Order"}}}}}}}
  /orders/{orderId}: {get: {responses: {"200": {description: the same route again}}}}
webhooks: {paid: {post: {responses: {"200": {description: ok}}}}}
components:
  schemas:
    Order: {type: object, required: [id], properties: {id: {type: string}, total: {type: number}, lines: {type: array, items: {type: object, properties: {price: {type: number}}}}}}
`;
const ITEMS = 'openapi: 3.1.0\ninfo: {title: Items, version: "1"}\npaths: {}\ncomponents: {schemas: {Item: {type: object, properties: {sku: {type: string}}}}}\n';
const PATH = 'checkout/api/orders.openapi.yaml';
const surface = (text: string, others = new Map<string, string>()) => apiSurface(PATH, text, others)!;

describe('the surface of an API', () => {
  test('its routes once each, its addresses, and the names of fields, parameters and headers of every file it refers to', () => {
    const got = surface(ORDERS, new Map([['items/api/items.yaml', ITEMS]]));
    expect(got).toMatchObject({ title: 'Orders', servers: ['https://orders.example.test/v1', '/v1'], omitted: 0 });
    expect(got.routes.map(({ fields: _, ...route }) => route)).toEqual([
      { id: 'GET /orders', key: 'GET /orders', method: 'get', path: '/orders', operationId: 'listOrders', deprecated: false },
      { id: 'POST /orders', key: 'POST /orders', method: 'post', path: '/orders', operationId: null, deprecated: true },
      { id: 'GET /orders/{id}', key: 'GET /orders/{}', method: 'get', path: '/orders/{id}', operationId: 'getOrder', deprecated: false },
    ]);
    expect([...got.fields].sort()).toEqual(['X-Total', 'id', 'lines', 'price', 'sku', 'state', 'total']);
  });

  test('a route has the fields of its own parameters, bodies and answers, also where these are referred to', () => {
    const got = surface(ORDERS, new Map([['items/api/items.yaml', ITEMS]]));
    const own = Object.fromEntries(got.routes.map((r) => [r.id, r.fields!.map((i) => got.fields[i]).sort()]));
    expect(own).toEqual({ 'GET /orders': ['X-Total', 'id', 'lines', 'price', 'state', 'total'], 'POST /orders': ['sku'], 'GET /orders/{id}': ['id', 'lines', 'price', 'total'] });
    // a parameter of the path is one of each of its routes, and a schema that leads back to itself ends
    const tree = surface('openapi: 3.1.0\npaths: {"/nodes/{node}": {parameters: [{$ref: "#/components/parameters/Node"}], get: {responses: {"200": {content: {application/json: {schema: {$ref: "#/components/schemas/Node"}}}}}}}}\ncomponents: {parameters: {Node: {name: node, in: path}}, schemas: {Node: {properties: {name: {}, children: {items: {$ref: "#/components/schemas/Node"}}}}, Other: {properties: {else: {}}}}}\n');
    expect(tree.routes[0]!.fields!.map((i) => tree.fields[i]).sort()).toEqual(['children', 'name', 'node']);
  });

  test('the parameters of a path that take only numbers are named (#1313)', () => {
    const got = surface(`openapi: 3.1.0
paths:
  /items/{id}:
    parameters: [{$ref: "#/components/parameters/Id"}, {name: page, in: query, schema: {type: integer}}]
    get: {}
    delete: {parameters: [{name: id, in: path, schema: {type: string}}]}
  /items/{id}/lines/{line}: {get: {parameters: [{name: id, in: path, schema: {$ref: "#/components/schemas/Key"}}, {name: line, in: path, schema: {type: string}}]}}
  /items/by/{name}: {get: {parameters: [{name: name, in: path, schema: {type: [integer, string]}}]}}
  /items: {get: {parameters: [{name: id, in: query, schema: {type: integer}}]}}
components:
  parameters: {Id: {name: id, in: path, schema: {$ref: "#/components/schemas/Key"}}}
  schemas: {Key: {type: [integer, string], pattern: "^-?(?:0|[1-9]\\\\d*)$"}}
`);
    expect(got.routes.map((r) => [r.id, r.numbers])).toEqual([
      ['GET /items/{id}', ['id']],
      ['DELETE /items/{id}', undefined],
      ['GET /items/{id}/lines/{line}', ['id']],
      ['GET /items/by/{name}', undefined],
      ['GET /items', undefined],
    ]);
  });

  test('the fields of a route are not known where too much stands below it', () => {
    const many = Array.from({ length: 25_000 }, (_, i) => `f${i}: {type: string}`).join(', ');
    const got = surface(`openapi: 3.1.0\npaths: {/big: {get: {responses: {"200": {content: {application/json: {schema: {properties: {${many}}}}}}}}}, /small: {get: {parameters: [{name: q, in: query}]}}}\n`);
    expect(got.routes.map((r) => r.fields?.length ?? null)).toEqual([null, 1]);
  });

  test('the channels of an AsyncAPI file are routes without a method', () => {
    const got = surface('asyncapi: 3.0.0\ninfo: {title: Orders, version: "1"}\nservers: {main: {host: broker, protocol: kafka}}\nchannels: {created: {address: "orders.{shop}.created", messages: {Created: {payload: {type: object, properties: {orderId: {type: string}}}}}}}\noperations: {send: {action: send, channel: {$ref: "#/channels/created"}}}\n');
    expect(got.routes).toEqual([{ id: 'sends orders.{shop}.created', key: 'sends orders.{}.created', method: null, path: 'orders.{shop}.created', operationId: null, deprecated: false, fields: null }]);
    expect(got).toMatchObject({ servers: [], fields: ['orderId'] });
  });

  test('a file that is no description has none; odd parts are left out', () => {
    expect(apiSurface(PATH, 'a: [')).toBeNull();
    expect(apiSurface(PATH, 'just text')).toBeNull();
    const odd = surface(`openapi: 3.1.0\npaths: {/a: null, /b: {get: 7, put: {}}, c: {get: {}}, /${'x'.repeat(1_100)}: {get: {}}}\ncomponents: {schemas: {A: {properties: {"": {}, "a\\nb": {}, "${'n'.repeat(300)}": {}, ok: {}}}}}\n`);
    expect(odd).toMatchObject({ title: '', routes: [{ id: 'PUT /b' }], fields: ['ok'] });
  });

  test('a description of more routes than are looked for says how many are left out', () => {
    const paths = Array.from({ length: SURFACE_LIMITS.routes + 3 }, (_, i) => `  /r${i}: {get: {}}`).join('\n');
    const got = surface(`openapi: 3.1.0\ninfo: {title: Many}\npaths:\n${paths}\n`);
    expect([got.routes.length, got.omitted]).toEqual([SURFACE_LIMITS.routes, 3]);
  });
});

/** The breaking changes of a change of `ORDERS`, each with what it means. */
function reaches(edit: (text: string) => string) {
  const others = new Map([['items/api/items.yaml', ITEMS]]);
  const got = compareContracts({ path: PATH, text: ORDERS, others }, { path: PATH, text: edit(ORDERS), others });
  if (!got.ok) throw new Error(got.failure);
  return got.breaking.map((c) => ({ place: c.place, routes: c.routes.map(routeKeyOf), reach: reachOf(c) }));
}

describe('what a change means for a caller', () => {
  test('a field that is gone or changed: those who read it', () => {
    expect(reaches((t) => t.replace(' total: {type: number},', ''))).toEqual([{ place: 'Order', routes: ['GET /orders', 'GET /orders/{}'], reach: { kind: 'field', name: 'total' } }]);
    expect(reaches((t) => t.replace('price: {type: number}', 'price: {type: string}'))).toMatchObject([{ reach: { kind: 'field', name: 'price' } }]);
    expect(reaches((t) => t.replace('headers: {X-Total: {schema: {type: integer}}}, ', ''))).toMatchObject([{ reach: { kind: 'field', name: 'X-Total' } }]);
    expect(reaches((t) => t.replace('in: query, schema: {type: string}', 'in: query, schema: {type: string, enum: [open]}'))).toMatchObject([{ routes: ['GET /orders'], reach: { kind: 'field', name: 'state' } }]);
  });

  test('something that must be sent: those who do not send it yet', () => {
    expect(reaches((t) => t.replace('in: query,', 'in: query, required: true,'))).toMatchObject([{ routes: ['GET /orders'], reach: { kind: 'send', name: 'state' } }]);
  });

  test('a route, a status or the access: every caller, for a callback those of its route', () => {
    expect(reaches((t) => t.replace(/ {2}\/orders\/\{id\}.*\n.*\n/, ''))).toMatchObject([{ routes: ['GET /orders/{}'], reach: { kind: 'route' } }]);
    expect(reaches((t) => t.replace('"201"', '"202"'))).toMatchObject([{ routes: ['POST /orders'], reach: { kind: 'route' } }]);
    expect(reaches((t) => t.replace('/hook}": {post: {responses: {"200": {description: ok}}}}', '/hook}": {}'))).toMatchObject([{ routes: ['POST /orders'], reach: { kind: 'route' } }]);
  });

  test('who has to change, by whether the code names the field', () => {
    const cases = [{ kind: 'route' }, { kind: 'field', name: 'total' }, { kind: 'send', name: 'state' }] as const;
    expect(cases.map((reach) => [isTouched(reach, true), isTouched(reach, false)])).toEqual([['yes', 'yes'], ['yes', 'maybe'], ['maybe', 'yes']]);
  });

  test('a change felt in more routes than it names gives them all', () => {
    const many = (type: string) => `openapi: 3.1.0\ninfo: {title: Many, version: "1"}\npaths:\n${Array.from({ length: 30 }, (_, i) => `  /r${i}: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/A"}}}}}}}`).join('\n')}\ncomponents: {schemas: {A: {type: object, properties: {a: {type: ${type}}}}}}\n`;
    const got = compareContracts({ path: PATH, text: many('string') }, { path: PATH, text: many('integer') });
    if (!got.ok) throw new Error(got.failure);
    expect(got.breaking).toHaveLength(1);
    expect([got.breaking[0]!.routes.length, got.breaking[0]!.routeCount, got.moreRoutes[got.breaking[0]!.id]!.length]).toEqual([MAX_CHANGE_ROUTES, 30, 30]);
  });
});
