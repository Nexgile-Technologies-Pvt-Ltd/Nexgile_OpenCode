/** What a draft of the map asks and why, for whoever reads it in another language than English. That each sentence is still written like this somewhere: `scripts/__tests__/map-point-words.test.ts`. */
import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { pointInWords, pointSaid, SAYS } from '../point-words.ts';

const texts = (await Bun.file(resolve(import.meta.dir, '../../i18n/locales/en.json')).json()) as Record<string, string>;
const t = (key: string, values: Record<string, string | number> = {}): string => {
  const text = texts[key];
  if (text === undefined) throw new Error(`no text for ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => { if (values[name] === undefined) throw new Error(`${key} has no ${name}`); return String(values[name]); });
};
const english = (text: string): string | null => pointSaid(text, 'en', t);

/** Each as its program writes it, and as somebody reads it. */
const POINTS: ReadonlyArray<[point: string, says: string]> = [
  ['"受注" declares no key. Is it "受注番号" and "行"?', '“受注” declares no key. Is it “受注番号” and “行”?'],
  ['It is different in each of the 1200 rows that were counted, and never empty.', 'It is different in each of the 1,200 rows that were counted, and never empty.'],
  ['"shop.orders" has 80 columns, and an object has at most 60 fields. 20 were left out, such as "a", "b", "c". Is one of them needed?', '“shop.orders” has 80 columns, and an object has at most 60 fields. 20 were left out, such as “a”, “b”, and “c”. Is one of them needed?'],
  ['A comment in the database speaks to a program and not to people, so it was left out: the table, "x", and "y". Say yourself what is meant, and ask who wrote it.', 'A comment in the database speaks to a program and not to people, so it was left out: the table, “x”, and “y”. Say yourself what is meant, and ask who wrote it.'],
  ['1,300 documents were looked at: "size" is a text in 3 and a list in 4, "b" is a number in 1, "city" is missing in 1,200, and 2 more like that. A value that cannot be read as the others counts as nothing.', '1,300 documents were looked at: “size” is a text in 3 and a list in 4, “b” is a number in 1, “city” is missing in 1,200, and 2 more like that. A value that cannot be read as the others counts as nothing.'],
  ['Is the tax left out of "NETWR" and "net"? Is the tax in "brutto"?', 'Is the tax left out of “NETWR” and “net”? Is the tax in “brutto”?'],
  ['Does each "Product group" lie in the one that "parent_id" names, as a product group in a larger one? 1,038 rows name 13 others, and 32 of them lie still deeper. A question can then take one of them with everything below it.',
    'Does each “Product group” lie in the one that “parent_id” names, as a product group in a larger one? Rows that name another one: 1,038. Rows that are named: 13. Rows that lie still deeper: 32. A question can then take one of them with everything below it.'],
  ['Does each "Cost centre" lie in the one that "KHINR" names, as a product group in a larger one? The name "KHINR" says it. A question can then take one of them with everything below it.',
    'Does each “Cost centre” lie in the one that “KHINR” names, as a product group in a larger one? The name “KHINR” says it. A question can then take one of them with everything below it.'],
  ['The tax stands beside it by itself, in "MWSBK".', 'The tax stands beside it by itself, in “MWSBK”.'],
  ['Does 4,711 in "net_ct" and "fee" mean 47.11? Does 12 in "plan" mean 12,000?', 'Does 4,711 in “net_ct” and “fee” mean 47.11? Does 12 in “plan” mean 12,000?'],
  ['Does 4,711 in "paid" mean 47.11 euros, and 4,711 yen?', 'Does 4,711 in “paid” mean 47.11 euros, and 4,711 yen?'],
  ['Are 1,000 USD with the rate 0.855 in "KURSF" worth 855 EUR? Are 1,000,000 JPY with the rate 163.93 in "fx" worth 6,100.16 EUR?', 'Are 1,000 USD with the rate 0.855 in “KURSF” worth 855 EUR? Are 1,000,000 JPY with the rate 163.93 in “fx” worth 6,100.16 EUR?'],
  ['In 1,180 of 1,200 rows that were looked at, "DMBTR" is what comes out. The rates in the rows say so. Every question can then add up amounts in several currencies, each with the rate of its row.', 'In 1,180 of 1,200 rows that were looked at, “DMBTR” is what comes out. The rates in the rows say so. Every question can then add up amounts in several currencies, each with the rate of its row.'],
  ['"rate" looks like the exchange rate of each row, and nothing says which way round. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.', '“rate”: this looks like the exchange rate of each row, and nothing says which way round it is. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.'],
  ['"a" and "b" look like exchange rates of each row, and nothing says which way round. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.', '“a” and “b”: this looks like the exchange rate of each row, and nothing says which way round it is. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.'],
  ['Is everything in "MENGE" and "LABST" counted in ST? Is everything in "BRGEW" counted in KG?', 'Is everything in “MENGE” and “LABST” counted in ST? Is everything in “BRGEW” counted in KG?'],
  ['Nothing else is in "MEINS" today. If that can change, name the field with the unit of each row instead: then nobody adds up several units.', 'Nothing else is in “MEINS” today. If that can change, name the field with the unit of each row instead: then nobody adds up several units.'],
  ['"d" and "e" keep each day as a number such as 20261231. In 3 of 1,000 rows "d" holds something that is no day, and it counts as nothing.', '“d” and “e” keeps each day as a number such as 20261231. In 3 of 1,000 rows “d” holds something that is no day, and it counts as nothing.'],
  ['What may agents do with "a", "b", "c", "d", "e" and 3 more? People may write anything there, also about others, so no question touches them until you say so.', 'What may agents do with “a”, “b”, “c”, “d”, “e”, and 3 more? People may write anything there, also about others, so no question touches it until you say so.'],
  ['"customer" could belong to "crm.customers" or "crm.firms". The names and the values fit all of them. Which one is it?', '“customer” could belong to “crm.customers” or “crm.firms”. The names and the values fit all of them. Which one is it?'],
  ['The database does not declare this link. Does "customer_no" hold the number of "顧客" when "kind" is K?', 'The database does not declare this link. Does “customer_no” hold the ID number of a “顧客” when “kind” is K?'],
  ['"customer_no" looks like a short form of the name of the other table. 48 of 50 different values are there, and 2 are not.', '“customer_no” looks like a short form of the name of the other table. 48 of 50 different values are there, and 2 are not.'],
  ['Is this what your company means by "Turnover"? It is counted like this in shop.v_turnover.total, a document and a kept answer (ab12): sum.', 'Is this what your company means by “Turnover”? It is counted like this in shop.v_turnover.total, a document, and a kept answer (ab12): sum.'],
  ['From 2026-11-01 to 2026-11-30 it gives the same as there.', 'From Nov 1, 2026 to Nov 30, 2026 it gives the same as there.'],
  ['It was worked out, and not compared: nobody counts it anywhere yet.', 'It was worked out, and not compared: nobody counts it anywhere yet.'],
  ['The map says of "State" of "Jobs": "void: "a mistake". It does not count." This number does not look at that, and counts every row. When some of them do not count, leave them out in its condition. When all of them are meant, say so in its description, and name "State" there.', 'The map says of “State” of “Jobs”: “void: "a mistake". It does not count.” This number does not look at that, and counts every row. When some of them do not count, leave them out in its condition. When all of them are meant, say so in its description, and name “State” there.'],
  ['Every row counts in "Open jobs", whatever stands in "State", and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name "State" there.', 'Every row counts in “Open jobs”, whatever stands in “State”, and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name “State” there.'],
  ['Every row counts in "Jobs", "Hours", "Costs" and 2 more, whatever stands in "State", and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name "State" there.', 'Every row counts in “Jobs”, “Hours”, “Costs”, and 2 more, whatever stands in “State”, and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name “State” there.'],
  ['"status != "cancelled"" is left out, because its table leads to nothing that says it. So rows of it are counted here.', '“status != "cancelled"” is left out, because its table does not say it and leads to no table that does. So rows of it are counted here.'],
  ['"Since when is somebody asleep?" A person answered: "After "90 days". Not before.".', '“Since when is somebody asleep?” A person answered: “After "90 days". Not before.”.'],
  ['"Accounts" leaves out what is marked as "is_test" in "Account". Does it count in "Orders"?', '“Accounts” leaves out what is marked as “is_test” in “Account”. Does it count in “Orders”?'],
  ['"Open orders" leaves out what has "cancelled" or "void" as "Status" in "Order". Does it count in "Orders" and "Turnover"?', '“Open orders” leaves out every row of “Order” that has “cancelled” or “void” as “Status”. Do these rows count in “Orders” and “Turnover”?'],
  ['""Accounts" leaves out what is marked as "is_test" in "Account". Does it count in "Orders"?" A person answered: "No, leave it out".', '““Accounts” leaves out what is marked as “is_test” in “Account”. Does it count in “Orders”?” A person answered: “No, leave it out”.'],
  ['"ERP" counts for "city", "street", and "Shop" counts for "email". Is that so?', '“ERP” counts for “city” and “street” and “Shop” counts for “email”. Is that so?'],
  ['Are the rows of KNA1 of ERP the same things as those of customers of Shop?', 'Are the rows of KNA1 of ERP the same things as those of customers of Shop?'],
  ['More than 99% of the keys have a partner on the other side. Rows with the same key say the same in 1 column. How sure: 0.97. The model deepseek-flash writes: 両方とも顧客です。 Zwei Sätze.', 'more than 99% of the keys have a partner on the other side. Rows with the same key say the same in 1 columns. How sure: 0.97. The model deepseek-flash writes: 両方とも顧客です。 Zwei Sätze.'],
  ['customers of Shop leads: 2 tables of its system name it, it is looked after, and the other one is not any more and nothing else speaks for one of them, so it is the first one.', 'customers of Shop leads: tables of its own system that point to it: 2, it is looked after, and the other one is not any more, and nothing else speaks for one of them, so it is the first one.'],
  ['Agents may show "name_1 (partner of Billing)" and "town (clients of Support)", and the same is kept back from them as personal in another system: "display_name (customer of CRM)". Close it in both, or open it in both when it is not about people.', 'Agents may show “name_1 (partner of Billing)” and “town (clients of Support)”. In another system the same is kept back from them as personal: “display_name (customer of CRM)”. Close it in both, or open it in both when it is not about people.'],
  ['Which system is right when they say different things about "name" and "city"? Until you say it, an answer shows both. name: name in CRM, NAME1 in ERP (1,196 of 1,200 rows say the same); city: ort in ERP, city in Shop.', 'Which system is right when they say different things about “name” and “city”? Until you say it, an answer shows both. name: name in CRM, NAME1 in ERP (1,196 of 1,200 rows say the same); city: ort in ERP, city in Shop.'],
  ['The number "Umsatz" is called "Turnover" too. It says: "All that is paid. Not more." When both mean the same, take one of them out. When they do not, give one of them another name: whoever asks for "Turnover" now gets two meanings.', '“Umsatz” (number) is called “Turnover” too. It says: “All that is paid. Not more.” When both mean the same, take one of them out. When they do not mean the same, give one of them another name: whoever asks for “Turnover” now gets two meanings.'],
  ['"ERP" gave no answer, so there is none to the whole question. Each person sees only their own rows of "sales.orders", by a value for "Region", and you have none. So there is no answer, and not a 0. Ask whoever looks after the connection.', '“ERP” gave no answer, so there is none to the whole question. Each person sees only their own rows of “sales.orders”. Whose a row is goes by a value for “Region”, and you have none. So there is no answer, and not a 0. Ask whoever looks after the connection.'],
  ['"ERP" gave no answer, so there is none to the whole question. canceling statement due to lock', '“ERP” gave no answer, so there is none to the whole question. canceling statement due to lock'],
  ['This question would read 12.5 GB, and the limit of the connection for one question is 1 GB. It was not asked. Ask for fewer days or fewer columns.', 'This question would read 12.5 GB, and the limit of the connection for one question is 1 GB. Ask for fewer days or fewer columns.'],
  ['This question would read 900 bytes. It does not fit into what one person may read here in a day: 1 KB, of which 999.9 bytes are used. It was not asked. The next day begins at midnight UTC.', 'This question would read 900 bytes. One person may read 1 KB here in a day, and 999.9 bytes are used. The next day begins at midnight UTC.'],
  ['This question needs 1 call. It does not fit into what this connection may call in a day: 1,200 calls, of which 1,200 are used by all who ask it. It was not asked. The next day begins at midnight (UTC). Whoever looks after the connection can raise the limit under Settings, Databases.', 'This question needs to call the connection 1 times. In a day it may be called 1,200 times, and 1,200 are used by all who ask it. The next day begins at midnight UTC. Whoever looks after the connection can raise the limit under Settings, Databases.'],
  ['“Turnover”: The column "NETWR" of the table "dbo.VBAK" is gone.', '“Turnover”: Column “NETWR” of “dbo.VBAK” is gone.'],
  ['“Turnover”: Nobody is sure any more.', '“Turnover”: Nobody is sure any more.'],
  ['The column "LAND1" of the table "dbo.KNA1" is gone. And 12 more like that.', 'Column “LAND1” of “dbo.KNA1” is gone. And 12 more like that.'],
  ['The column "<b>Länd</b> "a.b" אב" of the view "dbo.KNA1" is gone. The table "x" is gone, or the account of the connection may not see it any more.', 'Column “<b>Länd</b> "a.b" אב” of “dbo.KNA1” is gone. “x” is gone, or the account of the connection may not see it any more.'],
  ['The column "AMOUNT" of the table "dbo.INVOICE_OLD" was "decimal" and is "text" now.', 'Column “AMOUNT” of “dbo.INVOICE_OLD” was “decimal number” and is “text” now.'],
  ['The field "lines" of the table "shop.orders" was a list of whole number and is "geometry" now.', 'Column “lines” of “shop.orders” was “list of whole number” and is “geometry” now.'],
  ['The column "a" of the table "t" was timestamp with time zone and is timestamp now, so each day begins at another hour.', 'Column “a” of “t” was timestamp with time zone and is timestamp now, so each day begins at another hour.'],
  ['The column "state" of the table "t" cannot hold "open", "new", and "void" any more.', 'Column “state” of “t” cannot hold “open”, “new”, and “void” any more.'],
  ['The query there shows 0 where there are no rows. Here it shows that there is nothing.', 'There, 0 is shown where there are no rows. Here it shows that there is nothing.'],
];

describe('a point of a draft', () => {
  it('is said sentence by sentence, with its names and numbers', () => {
    for (const [point, says] of POINTS) expect(english(point)).toBe(says);
  });
  it('has the numbers, days and names as the language writes them, and no blank between two sentences where the language has none', () => {
    const words = (key: string, values?: Record<string, string | number>) => `<${key.slice(key.lastIndexOf('.') + 1)}${values ? ` ${Object.values(values).join('|')}` : ''}>`;
    expect(pointSaid('"a" and "b" keep each day as a text such as 20261231. In 3 of 1,000 rows "a" holds something that is no day, and it counts as nothing.', 'de', words)).toBe('<dayAsText „a“ und „b“|20261231> <noDay 3|1.000|a>');
    expect(pointSaid('This question would read more than 12.5 GB, which is the limit of the connection for one question. It was not asked.', 'de', words)).toBe('<questionTooBig 12,5 GB>');
    expect(pointSaid('From 2026-11-01 to 2026-11-30 it gives the same as there. How sure: 0.90.', 'ja', words)).toBe('<sameInTime 2026/11/01|2026/11/30><sure 0.90>');
    expect(pointSaid('What may agents do with "a" and "b"? People may write anything there, also about others, so no question touches them until you say so.', 'ja', words)).toBe('<agentsMay 「a」、「b」>');
  });
  it('stays whole as it is when one of its sentences is not known, and in English', () => {
    const t = () => { throw new Error('nothing is said'); };
    for (const text of ['Was "Umsatz" ist, weiß nur Ute.', '', ' ', 'A model proposed it. And nobody else.', 'A model proposed it', 'It was worked out, and not compared: the moon was full.', '"ERP" counts for "city" and the moon. Is that not so?']) expect(pointInWords(text, 'de', () => 'x')).toBe(text);
    expect(pointInWords('A model proposed it.', 'en', t)).toBe('A model proposed it.');
    expect(pointInWords('A model proposed it.', 'en-GB', t)).toBe('A model proposed it.');
    expect(pointInWords('A model proposed it.', 'de', () => 'Ein Modell hat es vorgeschlagen.')).toBe('Ein Modell hat es vorgeschlagen.');
  });
  it('takes no time over a text that was made to take long', () => {
    const began = performance.now();
    for (const text of ['"a" and '.repeat(700), 'a, '.repeat(1_900), 'The model '.repeat(590), `"${'x '.repeat(2_900)}`, 'A model proposed it. '.repeat(280), `What may agents do with ${'"a", '.repeat(1_000)}`, 'x'.repeat(1_000_000)]) pointSaid(text, 'ja', () => '');
    expect(performance.now() - began).toBeLessThan(2_000);
  });
  it('has a text for each sentence, with the same parts', () => {
    for (const [key, says] of Object.entries(SAYS)) expect([key, [...(texts[`studio.map.says.${key}`] ?? '').matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name).sort()]).toEqual([key, [...says.matchAll(/\{([a-z]+)(?::[a-z]+)?\}/gi)].map(([, name]) => name!).sort()]);
  });
});
