import { afterEach, describe, expect, it } from 'bun:test';
import { checkContract } from '../check.ts';
import { contractFindings } from '../findings.ts';
import { contractFilesIn, refsOf } from '../refs.ts';
import { contractNameFor, contractPath, isContractName, readContractRef } from '../files.ts';
import { largeContract } from './large.ts';
import { MAX_CONTRACT_NODES, readContract, sniffContractFormat } from '../source.ts';

const PATH = 'checkout/api/orders.openapi.yaml';
const check = (text: string, others?: Record<string, string>) => checkContract(PATH, text, new Map(Object.entries(others ?? {})));
const said = (text: string, others?: Record<string, string>) => check(text, others).problems.map((p) => `${p.line} ${p.code}`);
const HEAD = 'openapi: 3.1.0\ninfo: {title: Orders, version: "1"}\n';

describe('a contract that follows its standard', () => {
  it('has no problem: 3.0, 3.1, 3.2, AsyncAPI 2 and 3, JSON with tabs, a merge key and CRLF', () => {
    expect(said('openapi: 3.0.3\ninfo: {title: a, version: "1"}\npaths: {}\n')).toEqual([]);
    expect(said(`${HEAD}paths: {/a: {get: {responses: {"200": {description: ok}}}}}\n`)).toEqual([]);
    expect(said('openapi: 3.2.0\ninfo: {title: a, version: "1"}\npaths: {/a: {query: {responses: {"200": {description: ok}}}}}\n')).toEqual([]);
    expect(said('asyncapi: 2.4.0\ninfo: {title: a, version: "1"}\nchannels: {a: {subscribe: {message: {payload: {type: string}}}}}\n')).toEqual([]);
    expect(said('asyncapi: 3.0.0\ninfo: {title: a, version: "1"}\nchannels: {a: {address: a, messages: {m: {payload: {type: string}}}}}\n')).toEqual([]);
    expect(said('{\n\t"openapi": "3.1.0",\n\t"info": {"title": "a", "version": "1"},\n\t"paths": {}\n}\n')).toEqual([]);
    expect(said(`${HEAD}x-base: &base {description: ok}\npaths: {/a: {get: {responses: {"200": {<<: *base}}}}}\n`)).toEqual([]);
    expect(said(`${HEAD}paths: {/a: {get: {responses: {"200": {description: ok}}}}}\n`.replaceAll('\n', '\r\n'))).toEqual([]);
  });

  it('is read with 100 routes in well under 2 seconds, and an error in it stands at its line', () => {
    const text = largeContract(100);
    const started = performance.now();
    expect(said(text)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
    const lines = text.split('\n');
    const at = lines.findIndex((line) => line.includes('operationId: readOrder57'));
    lines[at + 3] = '        - nam: id';
    expect(said(lines.join('\n'))).toEqual([`${at} CONTRACT_PATH_PARAMETER`, `${at + 4} CONTRACT_REQUIRED`, `${at + 4} CONTRACT_UNKNOWN`]);
  });
});

describe('a problem and its line', () => {
  it('of the text: a wrong indent, a key twice, an alias of nothing', () => {
    expect(said('openapi: 3.1.0\ninfo:\n  title: a\n version: 1\n')).toEqual(['4 CONTRACT_SYNTAX']);
    expect(said(`openapi: 3.1.0\ninfo:\n  title: a\n  title: b\n  version: "1"\npaths: {}\n`)).toEqual(['4 CONTRACT_DUPLICATE_KEY']);
    expect(said(`${HEAD}paths: {}\nx-a: *none\n`)).toEqual(['4 CONTRACT_ALIAS_UNKNOWN']);
  });

  it('of the kind of file: empty, no API, Swagger 2, a version nobody knows', () => {
    expect(said('')).toEqual(['1 CONTRACT_EMPTY']);
    expect(said('   \n# only a remark\n')).toEqual(['1 CONTRACT_EMPTY']);
    expect(said('just words')).toEqual(['1 CONTRACT_FORMAT']);
    expect(said('name: x\n')).toEqual(['1 CONTRACT_FORMAT']);
    expect(said('info: {}\nswagger: "2.0"\n')).toEqual(['2 CONTRACT_VERSION']);
    expect(said('openapi: 4.0.0\ninfo: {}\n')).toEqual(['1 CONTRACT_VERSION']);
    expect(said('asyncapi: 1.2.0\n')).toEqual(['1 CONTRACT_VERSION']);
  });

  it('of the standard: missing, unknown, wrong type, wrong value, each said once and at its line', () => {
    const problems = check(`openapi: 3.0.3
info:
  title: Orders
paths:
  orders: {}
  /orders:
    get:
      parameters:
        - {name: id, in: qery, schema: {type: string}}
        - {name: shop, in: query, schema: {type: strin}}
      respnses: {}
      responses:
        "200": {description: 5}
`).problems;
    expect(problems.map((p) => [p.line, p.code, p.message])).toEqual([
      [2, 'CONTRACT_REQUIRED', '"version" is missing here.'],
      [5, 'CONTRACT_PATTERN', 'A path starts with "/": "orders".'],
      [9, 'CONTRACT_VALUE', '"qery" is not one of: path, query, header, cookie.'],
      [10, 'CONTRACT_VALUE', '"strin" is not one of: array, boolean, integer, number, object, string.'],
      [11, 'CONTRACT_UNKNOWN', '"respnses" is not known here.'],
      [13, 'CONTRACT_TYPE', 'This must be: string.'],
    ]);
  });

  it('of a pattern that JavaScript cannot read, and not of a backslash that is not needed', () => {
    const of = (patterns: string[]) =>
      check(`openapi: 3.0.3\ninfo: {title: a, version: "1"}\npaths: {}\ncomponents:\n  schemas:\n${patterns.map((pattern, i) => `    P${i}: {type: string, pattern: '${pattern}'}\n`).join('')}`).problems.map((p) => `${p.line} ${p.code}`);
    expect(of([String.raw`^\d{4}\-\d{2}\-\d{2}(\s|T)\d{2}:\d{2}(Z|\+00)$`, String.raw`^[\w\.\-]+\@\w+\.\w+$`, String.raw`^\p{L}+$`, String.raw`a\\-b`])).toEqual([]);
    expect(of(['^[a-z$', String.raw`^\d+\Z`, String.raw`^\h+$`, '(?P<year>x)'])).toEqual(['6 CONTRACT_PATTERN', '7 CONTRACT_PATTERN', '8 CONTRACT_PATTERN', '9 CONTRACT_PATTERN']);
  });

  it('of OpenAPI 3.1 schemas, which its published schema leaves unread', () => {
    expect(said(`${HEAD}paths: {}\ncomponents:\n  schemas:\n    A:\n      type: strng\n    B:\n      required: id\n    C:\n      properties: [id]\n    D: text\n`)).toEqual(['7 CONTRACT_VALUE', '9 CONTRACT_TYPE', '11 CONTRACT_TYPE', '12 CONTRACT_TYPE']);
  });

  it('of AsyncAPI, at the message', () => {
    expect(said('asyncapi: 3.0.0\ninfo: {title: a, version: "1"}\nchannels:\n  a:\n    address: a\n    messages:\n      m:\n        payload: {type: objct}\noperations:\n  o:\n    action: sned\n    channel: {$ref: "#/channels/a"}\n')).toEqual(['8 CONTRACT_VALUE', '11 CONTRACT_VALUE']);
  });

  it('of what only the words of the standard say: path parameters, and routes, names and parameters twice', () => {
    expect(
      said(`${HEAD}paths:
  /a/{id}:
    get:
      operationId: read
      responses: {"200": {description: ok}}
  /a/{key}:
    parameters:
      - {name: key, in: path, required: true, schema: {type: string}}
    get:
      operationId: read
      parameters:
        - {name: page, in: query, schema: {type: integer}}
        - {name: page, in: query, schema: {type: integer}}
        - {name: other, in: path, required: true, schema: {type: string}}
      responses: {"200": {description: ok}}
`),
    ).toEqual(['5 CONTRACT_PATH_PARAMETER', '8 CONTRACT_DUPLICATE_ROUTE', '12 CONTRACT_DUPLICATE_OPERATION', '15 CONTRACT_DUPLICATE_PARAMETER', '16 CONTRACT_PATH_PARAMETER']);
  });
});

describe('references', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('to an address on the network are refused at their line, and nothing is fetched', () => {
    let calls = 0;
    globalThis.fetch = (() => {
      calls++;
      throw new Error('fetched');
    }) as unknown as typeof fetch;
    const refs = ['https://example.test/x.yaml#/A', 'http://127.0.0.1/x', '//example.test/x', 'file:///etc/passwd', 'FTP://example.test/x', 'C:\\x.yaml', '\\\\host\\x', 'data:text/plain,x'];
    const text = `${HEAD}paths: {}\ncomponents:\n  schemas:\n${refs.map((ref, i) => `    A${i}: {$ref: '${ref}'}`).join('\n')}\n`;
    expect(said(text)).toEqual(refs.map((_, i) => `${6 + i} CONTRACT_REF_NETWORK`));
    expect(calls).toBe(0);
  });

  it('to another contract of the project are followed; to one it does not have, or to nothing, are said', () => {
    const text = `${HEAD}paths:
  /a:
    get:
      responses:
        "200": {$ref: "./items.openapi.yaml#/components/responses/Ok"}
        "201": {$ref: "../../shop/api/all.openapi.yaml#/components/responses/Ok"}
        "400": {$ref: "none.yaml#/components/responses/Ok"}
        "401": {$ref: "#/components/responses/None"}
        "402": {$ref: "../../../outside.yaml"}
        "403": {$ref: "items.openapi.yaml#/components/responses/None"}
`;
    const other = 'openapi: 3.1.0\ncomponents:\n  responses:\n    Ok: {description: ok}\n';
    expect(said(text, { 'checkout/api/items.openapi.yaml': other, 'shop/api/all.openapi.yaml': other })).toEqual(['9 CONTRACT_REF_FILE', '10 CONTRACT_REF_MISSING', '11 CONTRACT_REF_INVALID', '12 CONTRACT_REF_MISSING']);
    expect(contractFilesIn(PATH, readContract(text))).toEqual(['checkout/api/items.openapi.yaml', 'checkout/api/none.yaml', 'shop/api/all.openapi.yaml']);
  });

  it('in a circle end: a tree is fine, a reference that is nothing but itself is said', () => {
    expect(said(`${HEAD}paths: {}\ncomponents:\n  schemas:\n    Node: {type: object, properties: {children: {type: array, items: {$ref: "#/components/schemas/Node"}}}}\n`)).toEqual([]);
    expect(said(`${HEAD}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: "#/components/schemas/B"}\n    B: {$ref: "#/components/schemas/A"}\n    C: {$ref: "#/components/schemas/C"}\n`)).toEqual(['6 CONTRACT_REF_LOOP', '7 CONTRACT_REF_LOOP', '8 CONTRACT_REF_LOOP']);
  });

  it('in an example are data, and a field called $ref is a field', () => {
    const text = `${HEAD}paths: {}\ncomponents:\n  schemas:\n    A: {type: object, properties: {$ref: {type: string}}, example: {$ref: "https://example.test"}}\n`;
    expect(refsOf(readContract(text).root)).toEqual([]);
    expect(said(text)).toEqual([]);
  });

  it('by an $anchor are followed', () => {
    expect(said(`${HEAD}paths: {}\ncomponents:\n  schemas:\n    A: {$anchor: order, type: object}\n    B: {$ref: "#order"}\n    C: {$ref: "#nothing"}\n`)).toEqual(['8 CONTRACT_REF_MISSING']);
  });
});

describe('a hostile file', () => {
  const memory = () => {
    Bun.gc(true);
    return process.memoryUsage().rss;
  };

  it('of nested aliases (a "billion laughs") is refused before anything writes it out', () => {
    let text = `${HEAD}x-a: &a [l,l,l,l,l,l,l,l,l,l]\n`;
    let before = 'a';
    for (const name of 'bcdefghijklmnopqrst') {
      text += `x-${name}: &${name} [${Array(10).fill(`*${before}`).join(', ')}]\n`;
      before = name;
    }
    const at = memory();
    const started = performance.now();
    expect(said(text)).toEqual(['8 CONTRACT_TOO_COMPLEX']);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(memory() - at).toBeLessThan(100 * 1024 * 1024);
  });

  it('of 200,000 aliases of one value is read once', () => {
    const at = memory();
    expect(said(`${HEAD}paths: {}\nx-one: &one {a: 1}\nx-all:\n${'  - *one\n'.repeat(200_000)}`)).toEqual([]);
    expect(memory() - at).toBeLessThan(500 * 1024 * 1024);
    // (6 s on GitHub's macOS runner)
  }, 20_000);

  it('with more values than the limit is refused', () => {
    expect(said(`${HEAD}x-all: [${'1,'.repeat(MAX_CONTRACT_NODES + 1)}1]\n`)).toEqual(['3 CONTRACT_TOO_COMPLEX']);
  }, 20_000);

  it('with an alias inside itself, or nested without end, is refused', () => {
    expect(said(`${HEAD}x-a: &a\n  b: *a\n`)).toEqual(['4 CONTRACT_ALIAS_LOOP']);
    expect(said(`${HEAD}x-a: ${'['.repeat(400)}${']'.repeat(400)}\n`)).toEqual(['3 CONTRACT_TOO_DEEP']);
    expect(said('['.repeat(200_000))).toEqual(['1 CONTRACT_TOO_DEEP']);
  });

  it('with references that double at each step does not grow', () => {
    // each schema refers twice to the next one: written out it would be 2^40 values
    const schemas = Array.from({ length: 40 }, (_, i) => `    S${i}: {type: object, properties: {a: {$ref: "#/components/schemas/S${i + 1}"}, b: {$ref: "#/components/schemas/S${i + 1}"}}}`).join('\n');
    const started = performance.now();
    expect(said(`${HEAD}paths: {}\ncomponents:\n  schemas:\n${schemas}\n    S40: {type: string}\n`)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('cannot reach a prototype through a field name', () => {
    const { root } = readContract('openapi: 3.1.0\n__proto__: {polluted: true}\nconstructor: {a: 1}\n');
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.keys(root!)).toEqual(['openapi', '__proto__', 'constructor']);
    expect(Object.getPrototypeOf(root)).toBe(Object.prototype);
  });
});

describe('the sentence of a rule of the standard', () => {
  const words = (text: string) => contractFindings('a.openapi.yaml', check(text).problems).map((f) => [f.messageKey, f.values?.name, f.line]);

  const OLD = HEAD.replace('3.1.0', '3.0.3');

  it('names what is empty, twice or not an allowed number, not the keyword of the schema', () => {
    expect(words(`${HEAD}paths:\n  /c:\n    get:\n      responses: {}\n`)).toEqual([['specs.contracts.problems.CONTRACT_STANDARD_EMPTY', 'responses', 6]]);
    expect(words(`${OLD}paths:\n  /c:\n    get:\n      responses: {}\n`)).toEqual([['specs.contracts.problems.CONTRACT_STANDARD_EMPTY', 'responses', 6]]);
    expect(words(`${OLD}paths: {}\ncomponents:\n  schemas:\n    A: {type: string, maxLength: -1}\n`)).toEqual([['specs.contracts.problems.CONTRACT_STANDARD_NUMBER', 'maxLength', 6]]);
    expect(words(`${OLD}paths: {}\ncomponents:\n  schemas:\n    A: {type: object, required: [a, a]}\n`)).toEqual([['specs.contracts.problems.CONTRACT_STANDARD_TWICE', 'required', 6]]);
  });
});

describe('names and paths', () => {
  it('are file names of one folder', () => {
    for (const name of ['orders.openapi.yaml', 'a.yml', 'Orders_v2.json', '1.yaml']) expect(isContractName(name)).toBe(true);
    for (const name of ['', '.yaml', '-a.yaml', 'a', 'a.txt', 'a/b.yaml', '..yaml', 'a..yaml', 'a b.yaml', 'é.yaml', `${'a'.repeat(96)}.yaml`, 'a.yaml\n']) expect(isContractName(name)).toBe(false);
    expect(contractNameFor('Größen', 'openapi')).toBe('grossen.openapi.yaml');
    expect(contractNameFor('Orders API (Füllung)', 'openapi')).toBe('orders-api-fullung.openapi.yaml');
    expect(contractNameFor('Events', 'asyncapi', 'json')).toBe('events.asyncapi.json');
    expect(contractNameFor('注文', 'openapi')).toBe('');
    // Windows keeps the name for a device, whatever its ending
    expect(contractNameFor('Aux', 'openapi')).toBe('aux-1.openapi.yaml');
    expect(contractPath('checkout', 'a.yaml')).toBe('checkout/api/a.yaml');
  });

  it('of a reference stay inside the project', () => {
    expect(readContractRef('#/a~1b', PATH)).toEqual({ kind: 'local', pointer: '/a~1b' });
    expect(readContractRef('./orders.openapi.yaml#/a', PATH)).toEqual({ kind: 'local', pointer: '/a' });
    expect(readContractRef('../design.md', PATH)).toEqual({ kind: 'file', path: 'checkout/design.md', pointer: '' });
    expect(readContractRef('../../../x', PATH)).toEqual({ kind: 'invalid' });
    expect(readContractRef('/x', PATH)).toEqual({ kind: 'invalid' });
    expect(readContractRef('%2e%2e/%zz', PATH)).toEqual({ kind: 'invalid' });
  });

  it('and the format is seen without a parse', () => {
    expect(sniffContractFormat('# x\nopenapi: 3.1.0\n')).toBe('openapi');
    expect(sniffContractFormat('\uFEFFasyncapi: 3.0.0\n')).toBe('asyncapi');
    expect(sniffContractFormat('{"info":{},"openapi":"3.1.0"}')).toBe('openapi');
    expect(sniffContractFormat('name: openapi\n')).toBeNull();
  });
});

describe('a contract in a .json file', () => {
  const json = (text: string, path = 'checkout/api/orders.json') => checkContract(path, text).problems.map((p) => `${p.line}:${p.column} ${p.code}`);
  const HEAD_JSON = '{\n  "openapi": "3.1.0",\n  "info": {"title": "a \\"b\\" \\u00e9", "version": "1"},\n';

  it('has to be JSON: what only YAML takes is an error where it stands', () => {
    expect(json(`${HEAD_JSON}  "paths": {}\n}\n`)).toEqual([]);
    expect(json(`${HEAD_JSON}  "paths": {},\n}\n`)).toEqual(['5:1 CONTRACT_JSON']);
    expect(json(`${HEAD_JSON}  "paths": {}, # none yet\n  "x-a": [1, -2.5e3, true, null]\n}\n`)).toEqual(['4:16 CONTRACT_JSON']);
    expect(json(`${HEAD_JSON}  "paths": {},\n  'x-a': 1\n}\n`)).toEqual(['5:3 CONTRACT_JSON']);
    expect(json(`${HEAD_JSON}  "paths": {},\n  "x-a": 01\n}\n`)).toEqual(['5:10 CONTRACT_JSON']);
    expect(json(`${HEAD_JSON}  "paths": {},\n  "x-a": plain\n}\n`)).toEqual(['5:10 CONTRACT_JSON']);
    expect(json(`${HEAD_JSON}  "paths": {},\n  "x-a": "two\n   lines"\n}\n`)).toEqual(['5:14 CONTRACT_JSON']);
    expect(json(HEAD.concat('paths: {}\n'))).toEqual(['1:1 CONTRACT_JSON']);
  });

  it('is not looked at so when the file is YAML, starts with a byte order mark, or cannot be read at all', () => {
    expect(json(`${HEAD_JSON}  "paths": {},\n}\n`, PATH)).toEqual([]);
    expect(json(`\ufeff${HEAD_JSON}  "paths": {}\n}\n`)).toEqual([]);
    expect(json('{"openapi": "3.1.0", "info": {')).toEqual([expect.stringContaining('CONTRACT_SYNTAX')]);
  });

  it('finds a mistake at the end of a text of 1 MB in well under a second', () => {
    const started = performance.now();
    expect(json(`${HEAD_JSON}  "paths": {},\n  "x-a": "${'a\\n'.repeat(350_000)}",\n}\n`)).toEqual(['6:1 CONTRACT_JSON']);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
