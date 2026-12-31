import { describe, expect, it } from 'bun:test';
import { codePrint, codeTokens, likeness, maskSecretLines, maskSecrets, type CodePrint } from '../fingerprint.ts';
import { cweNumbers, kindOfCwe, WEAKNESS_KINDS, weaknessKind } from '../weakness-kinds.ts';

const FILE = `import { orders } from './store'

export function routes(app) {
  app.get('/orders/:id', signedIn, async (c) => {
    const id = c.req.param('id')
    const order = await orders.find(id)
    return c.json(order)
  })

  app.get('/customers/:id', signedIn, async (c) => {
    const customer = await customers.find(c.req.param('id'))
    if (customer.owner !== c.user.id) return c.notFound()
    return c.json(customer)
  })
}
`.split('\n');

const print = (lines: readonly string[], line: number, end?: number): CodePrint => {
  const made = codePrint({ startLine: 1, lines }, line, end);
  if (!made) throw new Error('no print');
  return made;
};

describe('the print of a finding', () => {
  const before = print(FILE, 6);

  it('is the same when lines come before it', () => {
    const moved = print(['// a header', '// of two lines', '', ...FILE], 9);
    expect(moved.exact).toBe(before.exact);
    expect(likeness(moved.context, before.context)).toBeGreaterThan(0.9);
  });

  it('is the same after a formatter was there: other quotes, semicolons, spaces and brackets', () => {
    const formatted = FILE.map(line => line.replace(/'/g, '"').replace(/^( *)/, '$1$1').replace(/([^{,\s])$/, '$1;').replace('(c) =>', 'c =>'));
    const after = print(formatted, 6);
    expect(after.exact).toBe(before.exact);
    expect(likeness(after.context, before.context)).toBeGreaterThan(0.95);
  });

  it('stays alike when a formatter breaks the line in two', () => {
    const broken = [...FILE.slice(0, 5), '    const order =', '      await orders.find(', '        id,', '      )', ...FILE.slice(6)];
    const after = print(broken, 7);
    expect(after.exact).not.toBe(before.exact);
    expect(likeness(after.context, before.context)).toBeGreaterThan(0.95);
  });

  it('knows a block again that moved to another file', () => {
    const elsewhere = [`import { db } from '../db'`, `export const page = 1`, ...FILE.slice(3, 8), `export default page`];
    const after = print(elsewhere, 5);
    expect(after.exact).toBe(before.exact);
    expect(likeness(after.context, before.context)).toBeGreaterThan(0.4);
  });

  it('is another one for another line, and for the same line elsewhere the surroundings tell', () => {
    const other = print(FILE, 11);
    expect(other.exact).not.toBe(before.exact);
    const twice = ['return c.json(order)', ...Array.from({ length: 30 }, (_, i) => `const a${i} = b${i} + ${i}`), 'return c.json(order)', 'export { x, y, z } from "./other"'];
    const [first, second] = [print(twice, 1), print(twice, 32)];
    expect(first.exact).toBe(second.exact);
    expect(likeness(first.context, second.context)).toBeLessThan(0.3);
  });

  it('is nothing for a line outside of the window, and for an empty one', () => {
    expect(codePrint({ startLine: 10, lines: ['a', 'b'] }, 9)).toBeNull();
    expect(codePrint({ startLine: 10, lines: ['a', 'b'] }, 12)).toBeNull();
    expect(codePrint({ startLine: 1, lines: ['  ', 'b'] }, 1)).toBeNull();
    expect(codePrint({ startLine: 1, lines: ['});'] }, 1)).toBeNull();
  });

  it('reads code in every script, and a very long line only at its beginning', () => {
    expect(codeTokens('größe = Länge * 2 // 数量')).toEqual(['größe', '=', 'Länge', '*', '2', '/', '/', '数量']);
    const minified = `var a=1;${'x(1);'.repeat(400_000)}`;
    const started = performance.now();
    expect(print([minified], 1).anchor.length).toBeLessThan(250);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('says nothing about a secret: two keys on the same line make the same print', () => {
    const line = (key: string) => [`const client = connect({ key: "${key}" })`];
    const [a, b] = [['AKIA', 'ABCDEFGHIJKLMNOP'].join(''), ['AKIA', 'QRSTUVWXYZ234567'].join('')];
    expect(print(line(a), 1)).toEqual(print(line(b), 1));
  });
});

describe('a secret in a finding', () => {
  it('keeps its first signs only', () => {
    const key = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    expect(maskSecrets(`const key = '${key}'`)).toBe(`const key = 'AKIA…'`);
    // of a value whose name says that it is secret, the redaction of logs keeps nothing at all
    expect(maskSecrets(`password = "hunter22"`)).toBe('password = "[REDACTED]"');
    const token = ['ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
    expect(maskSecrets(`git clone https://x:${token}@github.com/a/b`)).not.toContain('a1B2c3');
  });

  it('is masked once and stays so', () => {
    for (const text of [`api_key: "abcdefghijklmnop"`, `const key = '${['AKIA', 'ABCDEFGHIJKLMNOP'].join('')}'`, `aws_secret_access_key = ${'abcd1234'.repeat(5)}`]) {
      const once = maskSecrets(text);
      expect(once).not.toBe(text);
      expect(maskSecrets(once)).toBe(once);
    }
  });

  it('is gone with every line of a private key, also when its beginning is outside of the window', () => {
    const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKB';
    const lines = ['before', ['-----BEGIN ', 'PRIVATE KEY-----'].join(''), body, body.slice(0, 30), ['-----END ', 'PRIVATE KEY-----'].join(''), 'after'];
    const masked = maskSecretLines(lines);
    expect(masked).toHaveLength(lines.length);
    expect(masked.join('\n')).not.toContain(body.slice(0, 12));
    expect([masked[0], masked[5]]).toEqual(['before', 'after']);
    expect(maskSecretLines([body, 'const a = 1'])).toEqual(['…', 'const a = 1']);
  });

  it('leaves code without one as it is', () => {
    const code = ['const total = price * 2', 'if (a === b) return await orders.find(id)', "import x from './y'"];
    expect(maskSecretLines(code)).toEqual(code);
  });
});

describe('the kind of a weakness', () => {
  it('is the same for the numbers that scanners use for one thing', () => {
    expect([kindOfCwe([89]), kindOfCwe([943]), kindOfCwe([564])]).toEqual(['sql_injection', 'sql_injection', 'sql_injection']);
    expect([kindOfCwe([639]), kindOfCwe([862])]).toEqual(['missing_access_check', 'missing_access_check']);
    expect(kindOfCwe([99_999])).toBeNull();
    expect(kindOfCwe([99_999, 79])).toBe('cross_site_scripting');
  });

  it('has each number once', () => {
    const all = Object.values(WEAKNESS_KINDS).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('is read out of the words of a rule when there is no number', () => {
    const cases: Array<[string, string]> = [
      ['javascript.lang.security.audit.sqli.node-postgres-sqli', 'sql_injection'], ['code.sql-concatenation', 'sql_injection'], ['noSqlInjection', 'sql_injection'],
      ['react-dangerouslysetinnerhtml', 'cross_site_scripting'], ['js/path-traversal', 'path_traversal'], ['secret.hardcoded-password', 'secret_in_code'],
      ['generic-api-key-detected', 'secret_in_code'], ['code.tls-disabled', 'insecure_connection'], ['code.weak-hash', 'weak_cryptography'], ['py/unsafe-deserialization', 'unsafe_deserialization'],
      ['no-unused-vars', 'other'], ['', 'other'],
    ];
    for (const [rule, kind] of cases) expect([rule, weaknessKind({ rule })]).toEqual([rule, kind as never]);
    expect(weaknessKind({ rule: 'S1234', title: 'Possible SSRF in the picture import' })).toBe('request_forgery');
  });

  it('reads the numbers in every way they are written', () => {
    expect(cweNumbers(['external/cwe/cwe-089', 'CWE-79: Improper Neutralization', 'CWE89', 'security', 'cwe_22'])).toEqual([89, 79, 22]);
    expect(cweNumbers(['CWE-0', 'CWE-1234567'])).toEqual([]);
  });
});
