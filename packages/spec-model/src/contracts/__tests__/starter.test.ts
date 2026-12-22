import { describe, expect, test } from 'bun:test';
import { checkContract } from '../check.ts';
import { readContract, sniffContractFormat } from '../source.ts';
import { starterContract } from '../starter.ts';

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
});
