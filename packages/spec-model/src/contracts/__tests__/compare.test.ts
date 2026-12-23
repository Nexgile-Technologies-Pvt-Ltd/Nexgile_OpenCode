import { describe, expect, it } from 'bun:test';
import { checkContract } from '../check.ts';
import { compareContracts, type ContractComparison } from '../compare.ts';
import { BREAKING_RULES } from '../rules.ts';
import { largeContract } from './large.ts';
import { ASYNCAPI_PAIRS, OPENAPI_PAIRS, type ContractPair } from './pairs.ts';

const PATH = 'checkout/api/orders.openapi.yaml';
const compare = (before: string, after: string, others?: { before?: Map<string, string>; after?: Map<string, string> }): Extract<ContractComparison, { ok: true }> => {
  const result = compareContracts({ path: PATH, text: before, ...(others?.before ? { others: others.before } : {}) }, { path: PATH, text: after, ...(others?.after ? { others: others.after } : {}) });
  if (!result.ok) throw new Error(result.failure);
  return result;
};
const said = (result: Extract<ContractComparison, { ok: true }>) => result.breaking.map((c) => `${c.rule} @ ${c.place}`).sort();

describe('the made-up pairs', () => {
  it('are 30 of OpenAPI and 10 of AsyncAPI, and every file of them follows its standard', () => {
    expect(OPENAPI_PAIRS).toHaveLength(30);
    expect(ASYNCAPI_PAIRS).toHaveLength(10);
    for (const pair of [...OPENAPI_PAIRS, ...ASYNCAPI_PAIRS]) {
      for (const text of [pair.before, pair.after]) {
        const problems = checkContract(PATH, text).problems.filter((p) => p.code !== 'CONTRACT_PATH_PARAMETER');
        expect({ pair: pair.name, problems }).toEqual({ pair: pair.name, problems: [] });
      }
    }
  });

  const run = (pair: ContractPair) => {
    const result = compare(pair.before, pair.after);
    expect(said(result)).toEqual([...pair.breaking].sort());
    expect(result.complete).toBe(true);
    // a file compared with itself never breaks anyone
    for (const text of [pair.before, pair.after]) {
      const none = compare(text, text);
      expect([none.breaking, none.notes]).toEqual([[], []]);
    }
  };
  for (const pair of OPENAPI_PAIRS) it(`${pair.breaking.length > 0 ? 'finds' : 'does not report'}: ${pair.name}`, () => run(pair));
  for (const pair of ASYNCAPI_PAIRS) it(`AsyncAPI: ${pair.breaking.length > 0 ? 'finds' : 'does not report'}: ${pair.name}`, () => run(pair));
});

describe('the table of rules', () => {
  for (const rule of BREAKING_RULES) {
    it(`${rule.id}: its example breaks this rule and no other`, () => {
      expect([...new Set(compare(rule.example.before, rule.example.after).breaking.map((c) => c.rule))]).toEqual([rule.id]);
    });
  }
});

describe('a change', () => {
  const file = (body: string, schemas = '') => `openapi: 3.1.0\ninfo: {title: a, version: "1"}\npaths:\n${body}${schemas === '' ? '' : `components:\n  schemas:\n${schemas}`}`;
  const get = (path: string, schema: string) => `  ${path}:\n    get:\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema: ${schema}\n`;

  it('says its lines in both files, its words and its values', () => {
    const before = file(get('/a', '{$ref: "#/components/schemas/A"}'), '    A:\n      type: object\n      properties:\n        id: {type: string}\n        sum: {type: number}\n');
    const after = before.replace('info:', '\ninfo:').replace('sum:', 'total:');
    const [change] = compare(before, after).breaking;
    expect(change).toMatchObject({ rule: 'answer-field-removed', breaking: true, routes: ['GET /a'], routeCount: 1, where: { part: 'schema', name: 'A' }, trail: '', place: 'A', messageKey: 'fieldRenamed', values: { name: 'sum', to: 'total' }, message: 'The field "sum" is now called "total".', beforeLine: 18, afterLine: 19 });
  });

  it('has the same id each time, whatever else changed in the file: a given reason stays with it', () => {
    const before = file(get('/a', '{type: object, properties: {id: {type: string}, sum: {type: number}}}') + get('/b', '{type: string}'));
    const once = compare(before, before.replace(', sum: {type: number}', '')).breaking;
    const twice = compare(before, before.replace(', sum: {type: number}', '').replace(/ {2}\/b:[\s\S]*$/, '')).breaking;
    expect(once).toHaveLength(1);
    expect(twice).toHaveLength(2);
    expect(twice.map((c) => c.id)).toContain(once[0]!.id);
    expect(new Set(twice.map((c) => c.id)).size).toBe(2);
  });

  it('of a schema many routes use, taken and given, is one change with its routes', () => {
    const paths = Array.from({ length: 30 }, (_, i) => `  /a${i}:\n    post:\n      requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/A"}}}}\n      responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/A"}}}}}\n`).join('');
    const before = file(paths, '    A: {type: object, properties: {id: {type: string}}}\n');
    const result = compare(before, before.replace('id: {type: string}', 'id: {type: integer}'));
    expect(result.breaking).toHaveLength(1);
    expect([result.breaking[0]!.rule, result.breaking[0]!.place, result.breaking[0]!.routeCount, result.breaking[0]!.routes.length]).toEqual(['type-changed', 'A.id', 30, 20]);
  });

  it('in another contract the file refers to is found', () => {
    const text = file(get('/a', '{$ref: "items.openapi.yaml#/components/schemas/Item"}'));
    const item = (fields: string) => new Map([['checkout/api/items.openapi.yaml', `openapi: 3.1.0\ncomponents: {schemas: {Item: {type: object, properties: {${fields}}}}}\n`]]);
    expect(said(compare(text, text, { before: item('sku: {type: string}, name: {type: string}'), after: item('sku: {type: string}') }))).toEqual(['answer-field-removed @ Item']);
  });

  it('that is not looked into is a note, and so is a new value of an answer', () => {
    const before = file(get('/a', '{type: object, properties: {state: {type: string, enum: [open]}, more: {not: {type: string}}}}'));
    const result = compare(before, before.replace('[open]', '[open, paid]').replace('not: {type: string}', 'not: {type: integer}'));
    expect(result.breaking).toEqual([]);
    expect(result.notes.map((n) => [n.rule, n.message])).toEqual([
      ['answer-widened', 'An answer can hold new values: paid.'],
      ['not-compared', 'This changed in a way that is not compared: not.'],
    ]);
  });
});

describe('a comparison', () => {
  it('says why it cannot be made', () => {
    const ok = 'openapi: 3.1.0\npaths: {}\n';
    const events = 'asyncapi: 3.0.0\nchannels: {}\n';
    const why = (before: string, after: string) => compareContracts({ path: PATH, text: before }, { path: PATH, text: after });
    expect(why('[', ok)).toEqual({ ok: false, failure: 'before_unreadable' });
    expect(why(ok, '')).toEqual({ ok: false, failure: 'after_unreadable' });
    expect(why(ok, events)).toEqual({ ok: false, failure: 'other_format' });
  });

  it('counts the routes and names the new ones', () => {
    const small = largeContract(2);
    expect(compare(small, largeContract(4)).routes).toEqual({ before: 2, after: 4, added: ['GET /orders2/{id}', 'GET /orders3/{id}'] });
    expect(compare(largeContract(4), small).breaking.map((c) => c.routes)).toEqual([['GET /orders2/{id}'], ['GET /orders3/{id}']]);
  });

  it('of trees, of schemas that refer to each other through forms, and of references that double at each step ends', () => {
    const schemas = (last: string) => Array.from({ length: 40 }, (_, i) => `    S${i}: {type: object, properties: {a: {$ref: "#/components/schemas/S${i + 1}"}, b: {oneOf: [{$ref: "#/components/schemas/S${i + 1}"}, {$ref: "#/components/schemas/T"}]}}}`).join('\n') + `\n    T: {oneOf: [{type: string}, {type: object, properties: {t: {type: array, items: {$ref: "#/components/schemas/T"}}, n: {type: object, properties: {t: {$ref: "#/components/schemas/T"}}}}}]}\n    S40: {type: ${last}}\n`;
    const text = (last: string) => `openapi: 3.1.0\npaths: {/a: {post: {requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/S0"}}}}, responses: {"200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/S0"}}}}}}}}\ncomponents:\n  schemas:\n${schemas(last)}`;
    const started = performance.now();
    expect(said(compare(text('string'), text('integer')))).toEqual(['type-changed @ S40']);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('of two files of 2 MB is made in a few seconds', () => {
    const text = largeContract(2500);
    expect(text.length).toBeGreaterThan(1_500_000);
    const started = performance.now();
    expect(compare(text, text.replaceAll('state: {type: string, enum: [open, paid]}', '')).breaking).toHaveLength(500);
    expect(performance.now() - started).toBeLessThan(15_000);
    // (its own limit above decides, not the runner's 5 s)
  }, 20_000);
});
