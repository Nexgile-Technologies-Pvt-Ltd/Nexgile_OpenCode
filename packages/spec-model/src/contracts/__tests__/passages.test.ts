/** What a search looks for in a contract (SPC-14, DSI-1). */
import { describe, expect, test } from 'bun:test';
import { contractPassages, PASSAGE_LIMITS } from '../passages.ts';
import { largeContract } from './large.ts';

const PATH = 'shop/api/orders.yaml';
const passages = (text: string) => contractPassages(PATH, 'orders.yaml', text);

describe('the passages of a contract', () => {
  test('the file, each route with what its path says, and each component; what a reference leads to by its name only', () => {
    const api = {
      openapi: '3.1.0',
      info: { title: 'Orders', version: '1.0.0', description: 'All orders of the shop.' },
      servers: [{ url: 'https://api.example.test/v1', description: 'Live' }],
      tags: [{ name: 'Returns', description: 'What comes back' }],
      paths: {
        '/orders/{id}': {
          summary: 'One order',
          parameters: [{ name: 'id', in: 'path', required: true, description: 'Its number', schema: { type: 'string' } }],
          get: {
            operationId: 'readOrder',
            tags: ['Returns'],
            parameters: [{ $ref: '#/components/parameters/PageSize' }],
            responses: { 200: { description: 'The order', headers: { 'X-Rate': { schema: { type: 'integer' } } }, content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' }, example: { description: 'only an example' } } } } },
          },
        },
      },
      components: {
        parameters: { PageSize: { name: 'pageSize', in: 'query', schema: { type: 'integer' } } },
        schemas: { Order: { type: 'object', description: 'What was bought', properties: { name: { type: 'string' }, title: { description: 'Shown on the parcel' }, state: { enum: ['open', 'paid', 3, null] } } }, Empty: {} },
        securitySchemes: { key: { type: 'apiKey', name: 'X-Key', in: 'header' } },
      },
    };
    expect(passages(JSON.stringify(api))).toEqual([
      { heading: '', text: 'orders.yaml\nOrders\n1.0.0\nAll orders of the shop.\nhttps://api.example.test/v1\nLive\nReturns: What comes back' },
      { heading: 'GET /orders/{id}', route: 'GET /orders/{id}', text: 'GET /orders/{id}\nreadOrder\nThe order\nOne order\nIts number\nReturns, PageSize, X-Rate, Order, id' },
      { heading: 'PageSize', component: 'parameters/PageSize', text: 'PageSize\npageSize' },
      { heading: 'Order', component: 'schemas/Order', text: 'Order\nWhat was bought\nShown on the parcel\nname, title, state, open, paid' },
      { heading: 'Empty', component: 'schemas/Empty', text: 'Empty' },
    ]);
  });

  test('the channels and messages of an AsyncAPI file', () => {
    const text = 'asyncapi: 3.0.0\ninfo: {title: Events, version: "1"}\nchannels:\n  o:\n    address: "orders.{shop}"\n    parameters: {shop: {description: Which shop}}\n    messages:\n      made: {summary: An order was made, headers: {type: object, properties: {trace: {type: string}}}, payload: {$ref: "#/components/schemas/Order"}}\noperations:\n  tell: {action: send, summary: Tells of orders, channel: {$ref: "#/channels/o"}}\ncomponents: {schemas: {Order: {type: object, properties: {sku: {type: string}}}}}\n';
    expect(passages(text)).toEqual([
      { heading: '', text: 'orders.yaml\nEvents\n1' },
      { heading: 'sends orders.{shop}', route: 'sends orders.{shop}', text: 'sends orders.{shop}\nTells of orders\nWhich shop\nAn order was made\no, shop, made, trace, Order' },
      { heading: 'Order', component: 'schemas/Order', text: 'Order\nsku' },
    ]);
  });

  test('null for a text that is no contract; a large file, one that names itself and one that doubles at each step end soon', () => {
    for (const text of ['', 'paths: [', 'just words', '- a\n- b\n']) expect(passages(text)).toBeNull();
    const started = performance.now();
    const large = passages(largeContract(2400))!;
    expect(large).toHaveLength(Math.min(1 + 2 * 2400, PASSAGE_LIMITS.passages));
    // each level holds the one below twice, written once and pointed to
    const aliases = Array.from({ length: 60 }, (_, i) => `  a${i + 1}: &a${i + 1} {properties: {left${i}: *a${i}, right${i}: *a${i}}}`).join('\n');
    const doubled = passages(`openapi: 3.1.0\ninfo: {title: a, version: "1"}\nx-parts:\n  a0: &a0 {type: string}\n${aliases}\npaths: {}\ncomponents: {schemas: {Deep: *a60}}\n`);
    expect(doubled === null || doubled.at(-1)!.text.includes('right0')).toBe(true);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
