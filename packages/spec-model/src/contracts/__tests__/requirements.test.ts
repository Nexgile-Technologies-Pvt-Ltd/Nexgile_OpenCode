import { describe, expect, it } from 'bun:test';
import { withRequirements } from '../requirements.ts';
import { readContract } from '../source.ts';
import { contractOutline } from '../view.ts';

const FILE = `openapi: 3.1.0
info: { title: Orders, version: "1" }
# the routes
paths:
  /orders:
    get: # list
      summary: List orders   # keep this
      responses: { "200": { description: ok } }
    post: { summary: New, responses: { "201": { description: made } } }
  /orders/{id}:
    parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
    get:
      # the first field stands below
      x-requirements: ["9.9"]
      responses: { "200": { description: ok } }
    delete: {}
`;
const wanted = (entries: Record<string, string[]>) => new Map(Object.entries(entries));
const namesIn = (text: string, path = 'a/api/orders.yaml') => Object.fromEntries((contractOutline(path, readContract(text))?.routes ?? []).map((r) => [r.id, r.requirements]));

describe('withRequirements', () => {
  it('adds a line to each route it is given and changes nothing else', () => {
    const out = withRequirements('a/api/orders.yaml', FILE, wanted({ 'GET /orders': ['1.1', '1.2'], 'POST /orders': ['2.1'], 'DELETE /orders/{id}': ['3.10'] }));
    expect({ ...out, text: '' }).toEqual({ text: '', written: ['GET /orders', 'POST /orders', 'DELETE /orders/{id}'], kept: [], unknown: [], skipped: [] });
    expect(namesIn(out.text)).toEqual({ 'GET /orders': ['1.1', '1.2'], 'POST /orders': ['2.1'], 'GET /orders/{id}': ['9.9'], 'DELETE /orders/{id}': ['3.10'] });
    // the lines and fields added taken out again: the file as it was
    expect(
      out.text
        .replace('x-requirements: ["1.1", "1.2"]\n      ', '')
        .replace('"x-requirements": ["2.1"], ', '')
        .replace('"x-requirements": ["3.10"]', ''),
    ).toBe(FILE);
  });

  it('keeps a route that names them, and does not overwrite one that names others', () => {
    const out = withRequirements('a/api/orders.yaml', FILE, wanted({ 'GET /orders/{id}': ['9.9'], 'PUT /nowhere': ['1.1'] }));
    expect(out).toEqual({ text: FILE, written: [], kept: ['GET /orders/{id}'], unknown: ['PUT /nowhere'], skipped: [] });
    expect(withRequirements('a/api/orders.yaml', FILE, wanted({ 'GET /orders/{id}': ['1.1'] }))).toEqual({ text: FILE, written: [], kept: [], unknown: [], skipped: ['GET /orders/{id}'] });
  });

  it('writes into JSON, pretty and on one line, and keeps CRLF', () => {
    const file = { openapi: '3.1.0', info: { title: 'O', version: '1' }, paths: { '/a': { get: { responses: { '200': { description: 'ok' } } } } } };
    for (const text of [JSON.stringify(file), JSON.stringify(file, null, 2), JSON.stringify(file, null, '\t'), JSON.stringify(file, null, 2).replace(/\n/g, '\r\n')]) {
      const out = withRequirements('a/api/o.json', text, wanted({ 'GET /a': ['1.1'] }));
      expect(out.written).toEqual(['GET /a']);
      expect(JSON.parse(out.text).paths['/a'].get).toEqual({ 'x-requirements': ['1.1'], ...file.paths['/a'].get });
      expect(out.text.split('\r\n').length > 1).toBe(text.includes('\r\n'));
      expect(/[^\r]\n/.test(out.text)).toBe(/[^\r]\n/.test(text));
    }
    const crlf = FILE.replace(/\n/g, '\r\n');
    const out = withRequirements('a/api/orders.yaml', crlf, wanted({ 'GET /orders': ['1.1'] }));
    expect(namesIn(out.text)['GET /orders']).toEqual(['1.1']);
    expect(/[^\r]\n/.test(out.text)).toBe(false);
  });

  it('writes nothing where a line would not be the route’s own: an alias, a merge, another file', () => {
    const shared = `openapi: 3.1.0
info: { title: S, version: "1" }
paths:
  /a: { get: &same { summary: A, responses: {} } }
  /b: { get: *same }
  /c:
    $ref: other.yaml#/item
`;
    const others = new Map([['a/api/other.yaml', 'item:\n  get:\n    responses: {}\n']]);
    const b = withRequirements('a/api/s.yaml', shared, wanted({ 'GET /b': ['1.1'], 'GET /c': ['1.2'] }), others);
    expect(b).toEqual({ text: shared, written: [], kept: [], unknown: [], skipped: ['GET /b', 'GET /c'] });
    // the anchor's own route would give the other one its requirement too
    expect(withRequirements('a/api/s.yaml', shared, wanted({ 'GET /a': ['1.1'] }), others)).toEqual({ text: shared, written: [], kept: [], unknown: [], skipped: ['GET /a'] });
  });

  it('writes the operations of an AsyncAPI file, 2.x and 3.x', () => {
    const three = `asyncapi: 3.0.0
info: { title: E, version: "1" }
channels:
  created: { address: orders.created, messages: { made: { payload: { type: object } } } }
operations:
  tell:
    action: send
    channel: { $ref: '#/channels/created' }
`;
    const out = withRequirements('a/api/e.yaml', three, wanted({ 'sends orders.created': ['4.1'] }));
    expect(out.written).toEqual(['sends orders.created']);
    expect(out.text).toContain('  tell:\n    x-requirements: ["4.1"]\n    action: send\n');
    const two = `asyncapi: 2.6.0
info: { title: E, version: "1" }
channels:
  orders.created:
    subscribe:
      message: { payload: { type: object } }
`;
    const older = withRequirements('a/api/e.yaml', two, wanted({ 'sends orders.created': ['4.1'] }));
    expect(older.text).toContain('    subscribe:\n      x-requirements: ["4.1"]\n      message:');
  });

  it('answers for a file that cannot be read', () => {
    expect(withRequirements('a/api/x.yaml', 'a: [', wanted({ 'GET /a': ['1.1'] }))).toEqual({ text: 'a: [', written: [], kept: [], unknown: ['GET /a'], skipped: [] });
  });
});
