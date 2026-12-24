/** Where the parts of a contract begin, for a reader that takes it in pages (DSI-1). */
import { describe, expect, test } from 'bun:test';
import { contractPlaces } from '../places.ts';
import { largeContract } from './large.ts';

const lineFrom = (text: string, offset: number) => text.slice(offset, text.indexOf('\n', offset) < 0 ? undefined : text.indexOf('\n', offset));

describe('the places of a contract', () => {
  test('each route and component of a YAML file, at the start of its line', () => {
    const text = largeContract(300);
    const { routes, components } = contractPlaces(text);
    expect(routes).toHaveLength(300);
    expect(routes[217]!.name).toBe('GET /orders217/{id}');
    const at = routes[217]!.offset;
    expect(text.slice(at, at + 60)).toStartWith('    get:\n      operationId: readOrder217\n');
    expect(components.map((c) => [c.kind, c.places.length])).toEqual([['schemas', 300]]);
    expect(lineFrom(text, components[0]!.places[299]!.offset)).toBe('    Order299:');
  });

  test('a JSON file in lines, one without lines, and names with odd characters', () => {
    const api = {
      openapi: '3.0.3',
      paths: { '/refunds': { summary: 'x', post: { responses: {} }, get: { responses: {} } }, '/größe 💳/{id}': { $ref: './other.json#/a' } },
      components: { schemas: { Refund: { type: 'object' } }, responses: { Gone: { description: 'gone' } }, examples: {} },
    };
    const pretty = JSON.stringify(api, null, 2);
    const inLines = contractPlaces(pretty);
    expect(inLines.routes.map((r) => [r.name, lineFrom(pretty, r.offset)])).toEqual([
      ['POST /refunds', '      "post": {'],
      ['GET /refunds', '      "get": {'],
      ['/größe 💳/{id}', '    "/größe 💳/{id}": {'],
    ]);
    expect(inLines.components.map((c) => [c.kind, c.places.map((p) => [p.name, lineFrom(pretty, p.offset)])])).toEqual([
      ['schemas', [['Refund', '      "Refund": {']]],
      ['responses', [['Gone', '      "Gone": {']]],
    ]);
    const packed = JSON.stringify(api);
    expect(contractPlaces(packed).routes.map((r) => packed.slice(r.offset, r.offset + 6))).toEqual(['"post"', '"get":', '"/größ']);
  });

  test('the channels of an AsyncAPI file; nothing of a file that is empty, broken or something else', () => {
    const events = 'asyncapi: 3.0.0\nchannels:\n  orders:\n    address: orders\ncomponents:\n  messages:\n    Paid: {payload: {type: object}}\n';
    expect(contractPlaces(events)).toEqual({ routes: [{ name: 'orders', offset: events.indexOf('  orders:') }], components: [{ kind: 'messages', places: [{ name: 'Paid', offset: events.indexOf('    Paid') }] }] });
    for (const text of ['', 'paths: [', '- a\n- b\n', 'paths: 3\ncomponents: {schemas: []}\n']) expect(contractPlaces(text)).toEqual({ routes: [], components: [] });
  });
});
