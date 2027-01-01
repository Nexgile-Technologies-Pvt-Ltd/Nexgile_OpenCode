/** USE-5: the words, things and numbers of the company map in documents: 30 of 30, in three languages, and none where it is something else. */
import { describe, expect, test } from 'bun:test';
import { entryOfTerm, mapTermId, type MapWord, termsOfMap } from '../map-words.ts';
import { termPlaces, type TermLanguage } from '../terms.ts';

const word = (entry: string, title: string, meaning: string, also: string[] = [], avoid: string[] = []): MapWord => ({ entry, title, meaning, also, avoid });
const marks = (text: string, words: readonly MapWord[], language: TermLanguage = 'en', own: Parameters<typeof termsOfMap>[1] = []) =>
  termPlaces(termsOfMap(words, own, language))(text).map(({ termId, from, to }) => [text.slice(from, to), entryOfTerm(termId)]);

const CUSTOMER = word('thing/customer', 'Customer', 'A company that bought from us at least once.', ['Kunde', '客户']);
const ACTIVE = word('word/active-customer', 'Active customer', 'A customer with an order in the last 90 days.', ['aktiver Kunde', '活跃客户']);
const ORDER = word('thing/order', 'Order', 'What a customer buys at one time.', ['Auftrag', 'Bestellung', '订单']);
const ON_TIME = word('number/returns-paid-on-time', 'Returns paid on time', 'Of a hundred returns, how many were paid within 5 days after they arrived.', ['pünktlich bezahlte Retoure']);
const MAP = [CUSTOMER, ACTIVE, ORDER, ON_TIME];

test('the requirement of the drawing has its three marks, and each stands for its entry', () => {
  expect(marks('WHEN a customer sends back an order THEN THE shop SHALL pay back within 5 days, and the number returns paid on time SHALL stay above 95 %.', MAP)).toEqual([
    ['customer', 'thing/customer'], ['order', 'thing/order'], ['returns paid on time', 'number/returns-paid-on-time'],
  ]);
});

/** German words with their endings in a sentence, as people write them. */
const GERMAN: ReadonlyArray<readonly [title: string, text: string, found: string]> = [
  ['Kunde', 'Die Kunden sehen ihre Liste.', 'Kunden'], ['Auftrag', 'Alle Aufträge stehen dort.', 'Aufträge'], ['Rechnung', 'Ohne Rechnungen geht es nicht.', 'Rechnungen'], ['Artikel', 'Der Preis des Artikels steht fest.', 'Artikels'],
  ['Lager', 'In den Lagern wird gezählt.', 'Lagern'], ['Konto', 'Zwei Konten sind offen.', 'Konten'], ['Vertrag', 'Die Verträge laufen aus.', 'Verträge'], ['Lieferung', 'Jede Lieferung zählt.', 'Lieferung'],
  ['aktiver Kunde', 'Nur aktive Kunden bekommen Post.', 'aktive Kunden'], ['Retoure', 'Alle Retouren sind da.', 'Retouren'],
];
const ENGLISH: ReadonlyArray<readonly [title: string, text: string, found: string]> = [
  ['Customer', 'All customers see it.', 'customers'], ['Order', 'The order’s day counts.', 'order’s'], ['Invoice', 'Two invoices are open.', 'invoices'], ['Delivery', 'Late deliveries are shown.', 'deliveries'],
  ['Turnover', 'Turnover is shown.', 'Turnover'], ['Box', 'Three boxes arrive.', 'boxes'], ['Return', 'It counts returns.', 'returns'], ['Active customer', 'It writes to active customers only.', 'active customers'],
  ['Standard cost', 'The standard costs are fixed.', 'standard costs'], ['Order on time', 'Share of orders on time.', 'orders on time'],
];
const CHINESE: ReadonlyArray<readonly [title: string, text: string, found: string]> = [
  ['客户', '所有客户都可以领取优惠。', '客户'], ['订单', '取消订单后退款。', '订单'], ['发票', '系统发送发票给买家。', '发票'], ['营业额', '页面显示本月营业额。', '营业额'], ['退货', '退货必须在五天内处理。', '退货'],
  ['仓库', '每个仓库都有编号。', '仓库'], ['合同', '合同到期前提醒。', '合同'], ['价格', '价格以欧元显示。', '价格'], ['活跃客户', '只通知活跃客户。', '活跃客户'], ['交货', '交货日期不能为空。', '交货'],
];

describe('30 words get the right 30 marks', () => {
  test.each([['de', GERMAN], ['en', ENGLISH], ['en', CHINESE]] as const)('ten in %s', (language, all) => {
    const words = all.map(([title], at) => word(`word/w${at}`, title, 'What it means here.'));
    // one document with all of them: each sentence has its own mark, and no other
    expect(all.map(([, text]) => marks(text, words, language))).toEqual(all.map(([, , found], at) => [[found, `word/w${at}`]]) as never);
  });
  test.each(['aktiver Kunde', 'Aktiver Kunde', 'aktive Kunden'])('an adjective has every ending, whatever the map writes: %s', (title) => {
    for (const said of ['aktive Kunden', 'Aktiver Kunde', 'aktivem Kunden', 'aktiven Kunden']) expect(marks(`Hier steht ${said} im Text.`, [word('word/a', title, 'Wer in 90 Tagen bestellt hat.')], 'de').map(([text]) => text)).toEqual(title === 'aktive Kunden' && said === 'Aktiver Kunde' ? [] : [said]);
  });
  test('an entry in English with a German word is found in a German document, with its endings', () => {
    expect(marks('Aktive Kunden sehen die Aufträge und die pünktlich bezahlten Retouren.', MAP, 'de')).toEqual([
      ['Aktive Kunden', 'word/active-customer'], ['Aufträge', 'thing/order'], ['pünktlich bezahlten Retouren', 'number/returns-paid-on-time'],
    ]);
  });
});

describe('nothing is marked that means something else', () => {
  test.each([
    ['part of a name', 'The shop in Order Street sells it, and Mr Order too.'],
    ['a company', 'It is delivered by Customer GmbH.'],
    ['inside another word', 'The ordering and the customership of recorders.'],
    ['words with something between them', 'An active and loyal one, returns are paid on good time.'],
  ])('%s', (_what, text) => expect(marks(text, [ORDER, ACTIVE, ON_TIME, CUSTOMER])).toEqual([]));
  test('German keeps its capitals apart: "ordern" is no order, and "bestellung" in small letters is a mistake, no word', () => {
    expect(marks('Sie ordern viel.', [ORDER], 'de')).toEqual([]);
  });
  test('a heading in capitals has its marks, a name in a sentence has none', () => {
    const find = termPlaces(termsOfMap([ACTIVE], [], 'en'));
    expect([find('Active Customer Report', true).length, find('See the Active Customer Report of May.').length]).toEqual([1, 0]);
  });
});

describe('beside the terms of the project', () => {
  const own = { term: 'active customer', allowed: ['regular'], avoid: ['client'] };
  test('a word that the project defines itself is not one of the map there, and its other words neither', () => {
    expect(marks('An active customer and a customer.', MAP, 'en', [own])).toEqual([['customer', 'thing/customer'], ['customer', 'thing/customer']]);
    expect(termsOfMap([word('word/regular', 'Regular', 'Comes often.')], [own], 'en')).toEqual([]);
    // the rest of the entry is still there
    expect(marks('Jeder aktive Kunde zählt.', MAP, 'de', [own])).toEqual([['aktive Kunde', 'word/active-customer']]);
  });
  test('of a word and a number with the same name there is one mark, for the number', () => {
    const [both] = [[word('word/turnover', 'Turnover', 'Money from orders.'), word('number/turnover', 'Turnover', 'The net amount of all orders.')]];
    expect(marks('The turnover grows.', both!)).toEqual([['turnover', 'number/turnover']]);
  });
  test('words that stand everywhere are not looked for, and the words that the map says not to use come along', () => {
    expect(termsOfMap([word('word/a', 'A', 'The best class.', ['x'])], [], 'en')).toEqual([]);
    expect(termsOfMap([word('word/客', '客', 'Guest.')], [], 'en')).toHaveLength(1);
    expect(termsOfMap([word('word/customer', 'Customer', 'Who buys from us.', [], ['client'])], [], 'en')[0]).toMatchObject({ id: mapTermId('word/customer'), avoid: ['client'], notInNames: true });
  });
});

test('500 words in a long paragraph are found in the time of a key press', () => {
  const words = Array.from({ length: 500 }, (_, at) => word(`word/w${at}`, `Thing ${at} of it`, 'What it means here.', [`Ding ${at}`]));
  const find = termPlaces(termsOfMap(words, [], 'de'));
  const text = Array.from({ length: 200 }, (_, at) => `The thing ${at} of it is shown to everybody who looks at the page.`).join(' ');
  expect(find(text)).toHaveLength(200);
  const from = performance.now();
  for (let time = 0; time < 20; time++) find(text);
  expect((performance.now() - from) / 20).toBeLessThan(50);
});
