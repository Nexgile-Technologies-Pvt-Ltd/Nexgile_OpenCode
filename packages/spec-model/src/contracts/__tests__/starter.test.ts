import { describe, expect, test } from 'bun:test';
import { checkContract } from '../check.ts';
import { readContract, sniffContractFormat } from '../source.ts';
import { starterContract } from '../starter.ts';
import { contractOutline } from '../view.ts';

describe('a new contract', () => {
  for (const name of ['orders.openapi.yaml', 'orders.json'])
    for (const format of ['openapi', 'asyncapi'] as const)
      for (const title of ['Orders', '', '  Two\nlines  ', 'Quotes " \\ : # and {braces}', 'Bestellungen – 注文 🧾'])
        test(`${name}, ${format}, ${JSON.stringify(title)}`, () => {
          const text = starterContract(name, title, format);
          expect(checkContract(`spec/api/${name}`, text)).toEqual(expect.objectContaining({ problems: [], omitted: 0 }));
          expect(sniffContractFormat(text)).toBe(format);
          expect((readContract(text).root as { info: { title: string } }).info.title).toBe(title.replace(/\s+/g, ' ').trim() || 'API');
        });

  test('has one example route to change, or one message', () => {
    for (const name of ['a.yaml', 'a.json']) {
      expect(contractOutline(`s/api/${name}`, readContract(starterContract(name, 'Orders', 'openapi')))?.routes.map((r) => r.id)).toEqual(['GET /examples/{id}']);
      expect(contractOutline(`s/api/${name}`, readContract(starterContract(name, 'Orders', 'asyncapi')))?.routes).toHaveLength(1);
    }
    expect(starterContract('a.yaml', 'Orders')).toContain('  /examples/{id}:\n    get:\n      operationId: readExample\n      summary: Read one example\n      parameters:\n        - name: id\n          in: path\n          required: true\n');
  });
});
