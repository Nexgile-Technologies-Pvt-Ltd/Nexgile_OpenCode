import { describe, expect, it } from 'bun:test';
import { MAX_SCHEMA_ROWS, contractOutline, contractRoute, requirementsOf } from '../view.ts';
import { readContract } from '../source.ts';
import { largeContract } from './large.ts';

const PATH = 'checkout/api/orders.openapi.yaml';
const outline = (text: string) => contractOutline(PATH, readContract(text));
const route = (text: string, id: string, others?: Map<string, string>) => contractRoute(PATH, readContract(text), id, others);

const ORDERS = `openapi: 3.1.0
info: {title: Orders, version: "1.2", description: What a shop sold}
servers: [{url: https://api.example.test/v1}]
security: [{token: []}]
paths:
  /orders/{id}:
    parameters:
      - {name: id, in: path, required: true, schema: {type: string, maxLength: 40}, description: Its number}
    get:
      summary: Read one order
      tags: [orders]
      x-requirements: [1.2, "3.1", 1.2]
      parameters:
        - {name: with, in: query, schema: {type: array, items: {type: string, enum: [lines, notes]}}}
      responses:
        "200":
          description: The order
          headers: {ETag: {schema: {type: string}, required: true}}
          content:
            application/json: {schema: {$ref: "#/components/schemas/Order"}}
        "404": {description: No such order}
    put:
      deprecated: true
      requestBody:
        required: true
        content:
          application/json:
            schema: {$ref: "#/components/schemas/Order"}
            examples: {small: {value: {id: "7"}}}
      responses: {"204": {description: Kept}}
components:
  schemas:
    Order:
      type: object
      required: [id]
      properties:
        id: {type: string, description: Its number}
        state: {type: string, enum: [open, paid]}
        count: {type: integer, minimum: 1, maximum: 9}
        lines: {type: array, maxItems: 5, items: {type: object, properties: {sku: {type: string}, part: {$ref: "#/components/schemas/Order"}}}}
        placed: {type: [string, "null"], format: date}
`;

describe('the list of a contract', () => {
  it('has the title, the servers and every route with its line, tag and requirements', () => {
    const made = outline(ORDERS)!;
    expect({ ...made, routes: undefined }).toEqual({ format: 'openapi', formatVersion: '3.1.0', title: 'Orders', version: '1.2', description: 'What a shop sold', servers: ['https://api.example.test/v1'], omitted: 0, routes: undefined });
    expect(made.routes).toEqual([
      { id: 'GET /orders/{id}', method: 'GET', path: '/orders/{id}', summary: 'Read one order', tag: 'orders', deprecated: false, requirements: ['1.2', '3.1'], line: 9 },
      { id: 'PUT /orders/{id}', method: 'PUT', path: '/orders/{id}', summary: null, tag: null, deprecated: true, requirements: [], line: 22 },
    ]);
  });

  it('is null for a file that cannot be read, and is made of 100 routes in well under 2 seconds', () => {
    expect(outline('openapi: [')).toBeNull();
    expect(outline('name: x')).toBeNull();
    const started = performance.now();
    expect(outline(largeContract(100))!.routes).toHaveLength(100);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('reads the requirements of a route in either form', () => {
    expect(requirementsOf({ 'x-requirements': '1.2, 3' })).toEqual(['1.2', '3']);
    expect(requirementsOf({ 'x-requirements': 4 })).toEqual(['4']);
    expect(requirementsOf({ 'x-requirements': { a: 1 } })).toEqual([]);
    expect(requirementsOf({})).toEqual([]);
  });
});

describe('one route', () => {
  it('has its inputs, answers and headers, each value with its type and limits', () => {
    const made = route(ORDERS, 'GET /orders/{id}')!;
    expect(made.inputs).toEqual([
      { in: 'path', name: 'id', required: true, type: 'string', limits: 'length 0 – 40', description: 'Its number' },
      { in: 'query', name: 'with', required: false, type: 'string[]', limits: null, description: null },
    ]);
    expect(made.access).toEqual(['token']);
    expect(made.body).toBeNull();
    expect(made.outputs.map((o) => [o.name, o.description, o.headers.map((h) => h.name), o.content.map((c) => c.type)])).toEqual([
      ['200', 'The order', ['ETag'], ['application/json']],
      ['404', 'No such order', [], []],
    ]);
    const rows = made.outputs[0]!.content[0]!.rows.map((r) => `${'  '.repeat(r.depth)}${r.name}${r.required ? '*' : ''} ${r.type}${r.limits ? ` {${r.limits}}` : ''}${r.schema ? ` <${r.schema}>` : ''}${r.again ? ' again' : ''}`);
    expect(rows).toEqual([
      ' object <Order>',
      '  id* string',
      '  state string {open, paid}',
      '  count integer {≥ 1, ≤ 9}',
      '  lines object[] {items 0 – 5}',
      '    [] object',
      '      sku string',
      '      part object <Order> again',
      '  placed string (date) | null',
    ]);
  });

  it('shows the example of the file, or one made from the schema, and says which', () => {
    const made = route(ORDERS, 'GET /orders/{id}')!.outputs[0]!.content[0]!;
    expect(made.exampleMade).toBe(true);
    expect(JSON.parse(made.example!)).toEqual({ id: 'text', state: 'open', count: 1, lines: [{ sku: 'text' }], placed: '2026-01-31' });
    const given = route(ORDERS, 'PUT /orders/{id}')!.body!;
    expect([given.required, given.content[0]!.exampleMade, JSON.parse(given.content[0]!.example!)]).toEqual([true, false, { id: '7' }]);
  });

  it('of AsyncAPI has its messages', () => {
    const text = 'asyncapi: 3.0.0\ninfo: {title: a, version: "1"}\nchannels:\n  o:\n    address: "orders.{shop}"\n    parameters: {shop: {enum: [a, b]}}\n    messages:\n      made: {summary: An order was made, headers: {type: object, properties: {trace: {type: string}}}, payload: {type: object, required: [id], properties: {id: {type: string}}}}\noperations:\n  tell: {action: send, summary: Tells of orders, channel: {$ref: "#/channels/o"}}\n';
    expect(outline(text)!.routes).toEqual([{ id: 'sends orders.{shop}', method: 'SEND', path: 'orders.{shop}', summary: 'Tells of orders', tag: null, deprecated: false, requirements: [], line: 10 }]);
    const made = route(text, 'sends orders.{shop}')!;
    expect(made.inputs).toEqual([{ in: 'path', name: 'shop', required: true, type: 'string', limits: 'a, b', description: null }]);
    expect(made.outputs).toHaveLength(1);
    expect(made.outputs[0]).toMatchObject({ name: 'made', description: 'An order was made', headers: [{ name: 'trace', type: 'string' }], content: [{ exampleMade: true }] });
  });

  it('is null for a route the file does not have, and follows a reference into another contract', () => {
    expect(route(ORDERS, 'DELETE /orders')).toBeNull();
    const text = 'openapi: 3.1.0\ninfo: {title: a, version: "1"}\npaths: {/a: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "items.openapi.yaml#/components/schemas/Item"}}}}}}}}\n';
    const others = new Map([['checkout/api/items.openapi.yaml', 'openapi: 3.1.0\ncomponents: {schemas: {Item: {type: object, properties: {next: {$ref: "#/components/schemas/Item"}, sku: {type: string}}}}}\n']]);
    expect(route(text, 'GET /a', others)!.outputs[0]!.content[0]!.rows.map((r) => [r.name, r.type, r.schema])).toEqual([
      ['', 'object', 'Item'],
      ['next', 'object', 'Item'],
      ['sku', 'string', null],
    ]);
    expect(route(text, 'GET /a')!.outputs[0]!.content[0]!.rows.map((r) => r.type)).toEqual(['?']);
  });

  it('ends at its limits where references double at each step', () => {
    const schemas = Array.from({ length: 40 }, (_, i) => `    S${i}: {type: object, properties: {a: {$ref: "#/components/schemas/S${i + 1}"}, b: {$ref: "#/components/schemas/S${i + 1}"}}}`).join('\n');
    const text = `openapi: 3.1.0\ninfo: {title: a, version: "1"}\npaths: {/a: {get: {responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/S0"}}}}}}}}\ncomponents:\n  schemas:\n${schemas}\n    S40: {type: string}\n`;
    const started = performance.now();
    const body = route(text, 'GET /a')!.outputs[0]!.content[0]!;
    expect(performance.now() - started).toBeLessThan(1000);
    expect([body.rows.length, body.cut]).toEqual([MAX_SCHEMA_ROWS, true]);
  });
});
