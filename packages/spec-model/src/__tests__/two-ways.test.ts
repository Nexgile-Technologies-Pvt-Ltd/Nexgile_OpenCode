/** #2547: days and amounts that two people read as two, and what in a document settles them. */
import { describe, expect, test } from 'bun:test';
import { runSpecChecks, type SpecCheckDocumentKind, type SpecCheckFinding } from '../checks.ts';
import { TEXT_LANGUAGES } from '../text-language.ts';
import { MAX_TWO_WAYS, twoWaysIn, type TwoWaysOptions } from '../two-ways.ts';

const found = (text: string, options?: TwoWaysOptions) => twoWaysIn(text, options).map(({ written, readings }) => `${written}: ${readings.join(' or ')}`);
const DAY = '03/04/2027: 3 April 2027 or 4 March 2027';

describe('days', () => {
  test('a day with slashes that can be two, each written out', () => {
    expect(twoWaysIn('WHEN an order is placed after 03/04/2027, THE Shop SHALL take the new price list.')).toMatchObject([
      { kind: 'day', line: 1, column: 31, written: '03/04/2027', readings: ['3 April 2027', '4 March 2027'] },
    ]);
    expect(found('The price holds from 1/2/2027 and, for the company, until 12/11/27.')).toEqual(['1/2/2027: 1 February 2027 or 2 January 2027', '12/11/27: 12 November 2027 or 11 December 2027'].slice(0, 1));
    expect(found('The price holds until 02/11/27 for the company.')).toEqual(['02/11/27: 2 November 2027 or 11 February 2027']);
  });

  test('a day without its year, only where a word says that it is one', () => {
    expect(found('From 01/04 on the tax is another one for the company.')).toEqual(['01/04: 1 April or 4 January']);
    expect(found('The office is closed on 24/12 and since 06/07.')).toEqual(['06/07: 6 July or 7 June']);
    expect(found('The fee falls from 3/4 of the price to 1/2, 24/7, and on 5/6 of the days.')).toEqual([]);
  });

  test.each([
    ['one number that is no month', 'The price holds from 28/03/2027 for the company.'],
    ['the same number twice', 'The price holds from 04/04/2027 for the company.'],
    ['the year first', 'The price holds from 2027/03/04 for the company.'],
    ['hyphens and points', 'The price holds from 2027-03-04, 03-04-2027 or 03.04.2027 for the company.'],
    ['no day of the calendar', 'The price holds from 00/04/2027 and 31/02/2027 for the company.'],
    ['a path and a part number', 'See page /03/04/2027/ and part 12/03/04/2027 of the company.'],
    ['three sizes', 'The plates are 10/12/16 for the company.'],
  ])('%s is no riddle', (_name, text) => {
    expect(found(text)).toEqual([]);
  });

  test.each([
    ['another day that can be one only', 'Prices hold from 03/04/2027 and until 28/03/2028 for the company.'],
    ['the other way round', 'Prices hold from 03/04/2027 and until 03/28/2028 for the company.'],
    ['a day without a year that can be one only', 'The tax year of the company begins on 03/04/2027 and ends before 31/03.'],
    ['the day of the week before it', 'On Saturday, 03/04/2027 the company opens.'],
    ['the day of the week behind it', 'On 03/04/2027 (Thu) the company opens.'],
    ['the day in words on its line', '3 April 2027 (03/04/2027) is the day of the company.'],
    ['how days are written', 'THE Shop SHALL show each day as DD/MM/YYYY.\n\nThe price holds from 03/04/2027.'],
    ['how days are written in America', 'THE Shop SHALL show each day as mm/dd/yyyy.\n\nThe price holds from 03/04/2027.'],
    ['the English of the document', '---\nlanguage: en-GB\n---\n\nThe price holds from 03/04/2027.'],
    ['the English of the other document', '---\nlanguage: en-US\n---\n\nThe price holds from 03/04/2027.'],
    ['a language with the day first', 'Der Preis gilt ab dem 03/04/2027 für die Firma.'],
  ])('settled by %s', (_name, text) => {
    expect(found(text)).toEqual([]);
  });

  test('not settled by both ways in one document, by a weekday of neither, nor by the English of nobody', () => {
    expect(found('From 28/03/2027 to 03/28/2028, and again from 03/04/2027 for the company.')).toEqual([DAY]);
    expect(found('On Monday, 03/04/2027 the company opens.')).toEqual([DAY]);
    expect(found('---\nlanguage: en\n---\n\nThe price holds from 03/04/2027.')).toEqual([DAY]);
    expect(found('---\nlanguage: en-CA\n---\n\nThe price holds from 03/04/2027.')).toEqual([DAY]);
  });

  test('a day that its weekday settles says how the others are written', () => {
    expect(found('The company opens on Saturday, 03/04/2027.\n\nThe price of the company holds from 05/06/2027 on.')).toEqual([]);
    expect(found('新しい価格は03/04/2027(土)から有効です。\n\n古い価格は05/06/2027まで有効です。')).toEqual([]);
  });
});

describe('amounts', () => {
  test('money with three digits behind the sign of the parts', () => {
    expect(twoWaysIn('IF an order is above 1.500 EUR, THEN THE Shop SHALL ask the head of purchasing.')).toEqual([{ kind: 'amount', line: 1, column: 22, written: '1.500', readings: ['1,500', '1.50'], values: ['1500 EUR', '1.5 EUR'] }]);
    expect(found('The order costs $1.250, or € 12.340 for the company.')).toEqual(['1.250: 1,250 or 1.25', '12.340: 12,340 or 12.34']);
    expect(found('The Shop SHALL refuse a parcel above 2.000 kg.')).toEqual(['2.000: 2,000 or 2']);
  });

  test('the sign between the thousands, where most of the page writes its parts with it', () => {
    expect(found('WHEN a parcel is above 1,500 kg, THE Shop SHALL refuse it.')).toEqual([]);
    expect(found('WHEN a parcel is above 1,500 kg and costs 12,50 EUR, THE Shop SHALL refuse it.')).toEqual(['1,500: 1500 or 1.5']);
    expect(found('A parcel of 1,500 kg costs 12,50 EUR, one of 3 kg 9.50 EUR, and one of 5 kg 11.20 EUR for the company.')).toEqual([]);
  });

  test.each([
    ['what is counted', 'The Shop SHALL take 1.500 orders and 2.000 people.'],
    ['a percentage', 'The Shop SHALL answer 99.990 % of the requests.'],
    ['a number alone, a version and a chapter', 'The Shop SHALL follow version 1.500, chapter 2.100 and standard 9.100.'],
    ['an address', 'The Shop SHALL answer 192.168.100.200 in the network.'],
    ['another last digit', 'The litre costs 1.549 EUR for the company.'],
    ['a first digit of zero', 'The unit costs 0.150 EUR for the company.'],
    ['measures beside other clear measures', 'A bag of 1.250 kg and one of 0.5 kg cost the same for the company.'],
    ['a day', 'The price holds from 1.500 on, says the company, 2027.'],
  ])('%s is no riddle', (_name, text) => {
    expect(found(text)).toEqual([]);
  });

  test('money is one also beside clear amounts: a page has several writers', () => {
    expect(found('A parcel costs 12.50 EUR, and an order above 1.500 EUR waits for the head of purchasing.')).toEqual(['1.500: 1,500 or 1.50']);
  });
});

describe('languages', () => {
  const SAMPLES: Record<(typeof TEXT_LANGUAGES)[number], { text: string; expected: string[] }> = {
    en: { text: 'The new price holds from 03/04/2027, and an order above 1.500 EUR waits for the company.', expected: [DAY, '1.500: 1,500 or 1.50'] },
    de: { text: 'Der neue Preis gilt ab 03/04/2027, eine Bestellung über 1.500 EUR wartet auf den Einkauf, und die über 1,500 EUR nicht.', expected: ['1,500: 1.500 or 1,50'] },
    fr: { text: 'Le nouveau prix est valable à partir du 03/04/2027, et une commande de plus de 1,500 EUR attend le service des achats.', expected: ['1,500: 1\u202f500 or 1,50'] },
    es: { text: 'El nuevo precio vale desde el 03/04/2027, y un pedido de más de 1,500 EUR espera a la empresa.', expected: ['1,500: 1.500 or 1,50'] },
    it: { text: 'Il nuovo prezzo vale dal 03/04/2027, e un ordine di più di 1,500 EUR aspetta la decisione della società.', expected: ['1,500: 1.500 or 1,50'] },
    nl: { text: 'De nieuwe prijs geldt vanaf 03/04/2027, en een bestelling van meer dan 1,500 EUR wacht op het bedrijf.', expected: ['1,500: 1.500 or 1,50'] },
    pt: { text: 'O novo preço vale a partir de 03/04/2027, e uma encomenda de mais de 1,500 EUR não avança sem a empresa.', expected: ['1,500: 1.500 or 1,50'] },
    ja: { text: '新しい価格は03/04/2027から有効です。1.500 kg を超える荷物は拒否します。', expected: ['03/04/2027: 2027年4月3日 or 2027年3月4日', '1.500: 1,500 or 1.5'] },
    zh: { text: '新价格从03/04/2027开始生效。超过 1.500 kg 的包裹将被拒绝。', expected: ['03/04/2027: 2027年4月3日 or 2027年3月4日', '1.500: 1,500 or 1.5'] },
    ko: { text: '새 가격은 03/04/2027 부터 적용됩니다. 1.500 kg 을 초과하는 소포는 거부합니다.', expected: ['03/04/2027: 2027년 4월 3일 or 2027년 3월 4일', '1.500: 1,500 or 1.5'] },
    th: { text: 'ราคาใหม่มีผลตั้งแต่ 03/04/2027 และพัสดุที่หนักกว่า 1.500 kg จะถูกปฏิเสธ', expected: ['03/04/2027: 3 เมษายน 2027 or 4 มีนาคม 2027', '1.500: 1,500 or 1.5'] },
  };
  test.each([...TEXT_LANGUAGES])('%s', (language) => {
    expect(found(SAMPLES[language].text)).toEqual(SAMPLES[language].expected);
  });

  test.each([
    ['Russian', 'Новая цена действует с 03/04/2027, заказ больше 1.500 EUR ждёт отдел закупок.'],
    ['Arabic', 'السعر الجديد ساري من 03/04/2027 والطلب فوق 1.500 EUR ينتظر قسم المشتريات.'],
    ['Polish', 'Nowa cena obowiązuje od 03/04/2027, zamówienie powyżej 1.500 EUR czeka na dział zakupów.'],
    ['Greek', 'Η νέα τιμή ισχύει από 03/04/2027 και η παραγγελία πάνω από 1.500 EUR περιμένει.'],
  ])('nothing is said of a text in %s, whose language is not read here', (_name, text) => {
    expect(found(text)).toEqual([]);
    expect(found('03/04/2027, 1.500 EUR', { within: text })).toEqual([]);
  });

  test('a text that does not show its language has the one of the project', () => {
    expect(found('03/04/2027')).toEqual([DAY]);
    expect(found('03/04/2027', { project: 'de' })).toEqual([]);
  });
});

describe('a part of a text', () => {
  const part = 'after 03/04/2027, above 1.500 EUR';
  test.each([
    ['nothing else', '', [DAY, '1.500: 1,500 or 1.50']],
    ['a text that says nothing of it', 'The order of the company waits for the head of purchasing.', [DAY, '1.500: 1,500 or 1.50']],
    ['another day in it', 'The order of the company waits until 28/03/2027.', ['1.500: 1,500 or 1.50']],
    // whoever writes 12,50 and 1.234,50 writes a thousand and a half as 1.500
    ['amounts that are otherwise', 'The parcels of the company cost 12,50 EUR and 1.234,50 EUR.', [DAY]],
    ['amounts in both ways', 'The parcels of the company cost 12,50 EUR and 1.234,50 EUR, and weigh 2.5 kg.', [DAY, '1.500: 1500 or 1.50']],
    ['its language', 'Die Bestellung der Firma wartet auf den Einkauf, und das Paket wird nicht verschickt.', []],
    ['the language that it names', '---\nlanguage: de\n---\n\nx', []],
  ] as const)('within %s', (_name, within, expected) => {
    expect(found(part, { within })).toEqual([...expected]);
    // what the text has itself is not found in its part
    expect(found('The order waits.', { within: part })).toEqual([]);
  });
});

describe('where', () => {
  test('not in code, addresses, quotations, comments nor front matter', () => {
    expect(found('---\nfrom: 03/04/2027\n---\n\n`03/04/2027`, https://shop.test/03/04/2027, [page](https://shop.test/03/04/2027) and "03/04/2027" of the company.\n\n```\n03/04/2027\n```\n\n<!-- 03/04/2027 -->')).toEqual([]);
  });

  test('in tables, lists and headings, at its place in the line, with the line ends of Windows', () => {
    const text = '# From 03/04/2027\r\n\r\n- until **05/06/2027**\r\n\r\n| Price | From |\r\n| --- | --- |\r\n| 1.500 EUR | 07/08/2027 |\r\n';
    const lines = text.split('\n');
    const all = twoWaysIn(text);
    expect(all.map(({ line, written }) => [line, written])).toEqual([[1, '03/04/2027'], [3, '05/06/2027'], [7, '1.500'], [7, '07/08/2027']]);
    for (const { line, column, written } of all) expect(lines[line - 1]!.slice(column - 1, column - 1 + written.length)).toBe(written);
  });

  test('whoever takes a reading has nothing left to settle', () => {
    for (const text of ['The price holds from 03/04/2027 and until 02/11/27, and from 01/04 on, for 1.500 EUR and 2.000 kg.', 'The parcel of 1,500 kg costs 12,50 EUR, and 2.250 EUR for the company.']) {
      for (const which of [0, 1] as const) {
        let now = text;
        for (let round = 0; round < 10; round++) {
          const [next] = twoWaysIn(now);
          if (!next) break;
          now = now.slice(0, next.column - 1) + next.readings[which] + now.slice(next.column - 1 + next.written.length);
        }
        expect(twoWaysIn(now)).toEqual([]);
      }
    }
  });
});

describe('as people write them', () => {
  const written = (text: string) => twoWaysIn(text).map(({ written, column }) => [written, text.slice(column - 1, column - 1 + written.length) === written]);

  test('a range with the hyphen of the keyboard has both of its days, and a part number has none', () => {
    for (const text of ['It holds from 03/04/2027-05/06/2027.', 'It holds from 03/04/2027 - 05/06/2027.', 'It holds from 03/04/2027–05/06/2027.', 'It holds from 03/04/2027 to 05/06/2027.'])
      expect(written(text)).toEqual([['03/04/2027', true], ['05/06/2027', true]]);
    expect(written('From 03/04/27-05/06/27 on.')).toEqual([['03/04/27', true], ['05/06/27', true]]);
    for (const text of ['It holds from 01/04-03/04 on.', 'It holds between 01/04 and 03/04.', 'It holds from 01/04 to 03/04.']) expect(written(text)).toEqual([['01/04', true], ['03/04', true]]);
    // one end that can only be one settles the other
    expect(written('It holds from 03/04/2027-31/05/2027.')).toEqual([]);
    for (const text of ['The part 03/04/2027-5.', 'The part A-03/04/2027.', 'The part 12-03/04/2027.', 'From 01/04-5 on.', 'From 3/4 of the orders to 1/2 of them.']) expect(written(text)).toEqual([]);
  });

  test('a number that stands out, with its unit outside', () => {
    for (const mark of ['**', '__', '*', '_', '***']) {
      expect(written(`An order above ${mark}1.500${mark} EUR.`)).toEqual([['1.500', true]]);
      expect(written(`An order above EUR ${mark}1.500${mark} or ${mark}2.500 kg${mark}.`)).toEqual([['1.500', true], ['2.500', true]]);
    }
    for (const text of ['An order above _EUR 1.500_.', 'An order above __€1.500__ in all.', 'An order **above 1.500** EUR.']) expect(written(text)).toEqual([['1.500', true]]);
    expect(written('An order **above 1.500** EUR and one of **12,50** EUR.')).toEqual([]);
    for (const text of ['It takes 1.500*2 EUR.', 'The field a_1.500_b EUR.', 'The sum 2*1.500*3 kg.']) expect(written(text)).toEqual([]);
  });

  test('a page from Berlin that writes all its amounts in one way has none, and a mixed one has', () => {
    expect(written('IF an order is above 1.500 EUR, THEN THE Shop SHALL ask for 1.234,50 EUR.')).toEqual([]);
    expect(written('Above 1.500 EUR, then 1,234.50 EUR and 2.345,60 EUR.')).toEqual([['1.500', true]]);
  });
});

describe('the checks', () => {
  const KINDS: SpecCheckDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'feature'];
  const markdown = '# Prices\n\nThe price of the company holds from 03/04/2027 on.\n';
  const values = (kind: SpecCheckDocumentKind, options = {}): SpecCheckFinding[] => runSpecChecks([{ kind, markdown }], options).findings.filter((f) => f.source === 'values');

  test.each(KINDS)('%s: a warning with its place and both readings', (file) => {
    expect(values(file, { twoWays: true })).toEqual([
      {
        code: 'SPEC_TWO_WAYS', source: 'values', severity: 'warning', file, line: 3, column: 37, length: 10,
        message: '03/04/2027 can be read in two ways: 3 April 2027, or 4 March 2027.',
        messageKey: 'specs.productDocs.checks.twoWays.day',
        values: { found: '03/04/2027', first: '3 April 2027', second: '4 March 2027' },
        readings: ['3 April 2027', '4 March 2027'],
      },
    ]);
  });

  test('nothing in a skill, in an API contract, and while nobody turned it on', () => {
    expect(values('skill', { twoWays: true })).toEqual([]);
    expect(values('contract', { twoWays: true })).toEqual([]);
    for (const kind of KINDS) expect(values(kind)).toEqual([]);
  });

  test('a large document: no more than so many, in a moment', () => {
    const line = 'WHEN an order is placed after 03/04/2027 for 1.500 EUR, THE Shop SHALL take the price of 2.000 kg.\n\n';
    const large = line.repeat(Math.ceil(1_000_000 / line.length));
    const at = performance.now();
    expect(twoWaysIn(large)).toHaveLength(MAX_TWO_WAYS);
    expect(performance.now() - at).toBeLessThan(1500);
    // one settled day at its end settles the days above
    const settled = `${large}\nThe company opens on 28/03/2027, and a parcel costs 12.50 EUR.`;
    expect(new Set(twoWaysIn(settled).map(({ kind }) => kind))).toEqual(new Set(['amount']));
  });

  // the service asks here itself, in its own thread: a line that is read again for each of its values stopped it for half an hour
  test.each([
    ['days that the line names in words', (i: number) => `${1 + (i % 9)} April 2027 (0${1 + (i % 9)}/04/2027), `, 0],
    ['days that can be two', (i: number) => `0${1 + (i % 3)}/04/2027, `, MAX_TWO_WAYS],
    ['amounts', (i: number) => `order ${i} for ${1 + (i % 9)}.500 EUR, `, MAX_TWO_WAYS],
    ['numbers in words', () => 'twenty and thirty orders, ', 0],
    ['addresses', () => 'https://shop.test/1,', 0],
    ['amounts in bold', (i: number) => `**${1 + (i % 9)}.500** EUR, `, MAX_TWO_WAYS],
    ['days with a hyphen', (i: number) => `0${1 + (i % 9)}/04/2027-`, MAX_TWO_WAYS],
  ])('one line as large as a document may be: %s', (_, one, count) => {
    const line = Array.from({ length: 50_000 }, (_, i) => one(i)).join('').slice(0, 524_288);
    const at = performance.now();
    expect(twoWaysIn(`${line} 01/05/2027 and 1.50 EUR`)).toHaveLength(count === 0 ? 1 : count);
    expect(performance.now() - at).toBeLessThan(6000);
  });
});
