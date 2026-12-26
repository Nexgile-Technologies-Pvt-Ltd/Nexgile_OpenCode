/** DSI-6: columns of personal data in CSV files and in the tables of Markdown. All of it is made up. */
import { describe, expect, it } from 'bun:test';
import { findPersonalData, scanPersonalData } from '../find.ts';
import { columnLetters } from '../kinds.ts';
import { maskPersonalData, PERSONAL_DATA_MARKERS } from '../mask.ts';
import { csvDelimiter, csvTable, headingKind, personalColumn } from '../tables.ts';

const csv = (text: string) => findPersonalData(text, { format: 'csv' });
const columns = (text: string, format: 'csv' | 'text' = 'csv') =>
  findPersonalData(text, { format }).flatMap(f => f.columns.map(c => `${columnLetters(c.column)} ${f.kind} ${c.matching}/${c.filled}`)).sort();
const rows = (n: number, row: (i: number) => string) => Array.from({ length: n }, (_, i) => row(i)).join('\n');
const NAMES = ['Anna Brandtner', 'Jürgen Özkan', 'Maja van der Meulen', "Sinéad O'Malley", 'Marc-André Dubreuil'];

describe('headings', () => {
  it('knows them in the languages of our customers, in any writing', () => {
    const kinds: Record<string, string[]> = {
      email: ['E-Mail', 'email', 'Customer Email:', 'customerEmail', 'EMAIL_ADDRESS', 'Mailadresse', 'Courriel'],
      birth_date: ['Date of birth', 'birthDate', 'DOB', 'Geburtsdatum', 'geb.', 'Date de naissance'],
      iban: ['IBAN', 'Bankverbindung', 'Kontonummer', 'bank_account'],
      card: ['Card number', 'Kreditkarte', 'credit_card'],
      national_id: ['SSN', 'Steuer-ID', 'Tax ID', 'NIR', 'BSN', 'AHV-Nr.', 'Sozialversicherungsnummer'],
      phone: ['Phone', 'Telefon', 'Mobile', 'Handynummer', 'home_phone', 'Téléphone'],
      ip_address: ['IP', 'Client IP', 'remote_addr'],
      address: ['Address', 'Straße', 'Lieferanschrift', 'Street', 'billing address'],
      person_name: ['First name', 'lastName', 'Vorname', 'Nachname', 'Ansprechpartner', 'Prénom', 'Kundenname', "Child's name", 'mother_name', "Father's full name", 'Name of the child', 'Name of deceased', 'Name des Kindes', 'Name der Mutter', "Nom de l'enfant"],
    };
    for (const [kind, headings] of Object.entries(kinds)) expect(headings.map(h => `${h}: ${headingKind(h)?.kind}`)).toEqual(headings.map(h => `${h}: ${kind}`));
    expect(['Name', 'Customer', 'Owner', 'Kunde', 'Parent name', 'Name of the office'].map(h => headingKind(h))).toEqual(Array(6).fill({ kind: null, maybePerson: true }));
    expect(['Status', 'Order number', 'Filename', 'Hostname', 'Cardinality', 'Description', 'Emailing is not a column of this table but a sentence that says something', ''].map(h => headingKind(h))).toEqual(Array(8).fill(null));
  });
});

describe('a CSV file', () => {
  it('says "Column C: 2,998 of 3,000" and not 2,998 findings', () => {
    const text = `No;Name;E-Mail;IBAN;City\n${rows(3000, i => `${i};${NAMES[i % 5]};${i % 1500 === 7 ? 'n/a' : `k${i}.nyberg@web-post.net`};DE59 6474 3673 4820 9907 88;Köln`)}`;
    expect(csv(text)).toEqual([
      { kind: 'person_name', count: 3000, columns: [{ table: 0, sheet: null, column: 1, heading: 'Name', matching: 3000, filled: 3000 }], lines: [] },
      { kind: 'email', count: 2998, columns: [{ table: 0, sheet: null, column: 2, heading: 'E-Mail', matching: 2998, filled: 3000 }], lines: [] },
      { kind: 'iban', count: 3000, columns: [{ table: 0, sheet: null, column: 3, heading: 'IBAN', matching: 3000, filled: 3000 }], lines: [] },
    ]);
    expect(JSON.stringify(csv(text))).not.toMatch(/nyberg|Anna|DE59/);
  });

  it('judges a column without a heading by its values', () => {
    expect(columns(rows(20, i => `${i},k${i}.nyberg@web-post.net,+49 30 123456${10 + i},x`))).toEqual(['B email 20/20', 'C phone 20/20']);
  });

  it('finds the heading below a title, one of two cells too', () => {
    const data = rows(5, i => `${NAMES[i]};030 12345${i}7`);
    expect(columns(`Export of the shop\n\nVorname und Nachname;Telefon\n${data}`)).toEqual(['A person_name 5/5', 'B phone 5/5']);
    expect(columns(`Export;December\nKunde;Telefon\n${data}`)).toEqual(['A person_name 5/5', 'B phone 5/5']);
  });

  it('takes addresses, dates of birth, cards and national numbers by their heading', () => {
    const text = `Straße,Geburtsdatum,Kreditkarte,Steuer-ID,Client IP\n${rows(4, i => `Ahornweg ${i + 1},${10 + i}.03.1984,4006 7346 9252 3202,70 871 265 935,84.31.206.14${i}`)}`;
    expect(columns(text)).toEqual(['A address 4/4', 'B birth_date 4/4', 'C card 4/4', 'D national_id 4/4', 'E ip_address 4/4']);
  });

  it('does not take a heading alone, a name alone or a machine address for personal data', () => {
    expect(columns(`Email,Phone,Card\n${rows(5, () => 'yes,optional,ACME-1')}`)).toEqual([]);
    expect(columns(`Name,Type\n${rows(5, i => `${NAMES[i]},person`)}`)).toEqual([]);
    expect(columns('Customer,Phone\nNorthwind,030 1234567\nKestrel,030 1234568\nHarbour,030 1234569')).toEqual(['B phone 3/3']);
    expect(columns('Service,IP Address\nweb,10.0.0.4\napi,10.0.0.5\ndb,10.0.0.6')).toEqual([]);
    expect(columns(`Order,Address\n${rows(5, i => `${i},0x400${i}`)}`)).toEqual([]);
  });

  it('does not take one in ten order numbers for a card number', () => {
    // every sixteen-digit number from 4006734692523200 on: each tenth passes the check digit
    const orders = `Order,Note\n${rows(60, i => `${4006734692523200 + i},${i === 7 ? 'paid with 4006 7346 9252 3202' : 'sent'}`)}`;
    expect(csv(orders)).toEqual([{ kind: 'card', count: 1, columns: [], lines: [9] }]);
    expect(columns(`Order,Card\n${rows(20, i => `${i},4006734692523202`)}`)).toEqual(['B card 20/20']);
  });

  it('finds a value in a cell of another column and names its line', () => {
    const text = `Order,Note\n${rows(9, i => `${i},${i === 4 ? '"call Maja, +49 30 1234 5678"' : 'sent'}`)}`;
    expect(csv(text)).toEqual([{ kind: 'phone', count: 1, columns: [], lines: [6] }]);
  });

  it('finds a value that fills a cell of another column, whatever stands between the cells', () => {
    const values = { card: '4006 7346 9252 3202', phone: '+49 30 1234 5678', national_id: '078-05-1121' };
    for (const between of [',', ';', '\t', '|', ' , ']) {
      for (const [kind, value] of Object.entries(values)) {
        const text = ['Order,Note,Amount', ...Array.from({ length: 9 }, (_, i) => `${i},${i === 4 ? value : 'sent'},12`)].join('\n').replaceAll(',', between);
        expect({ between, found: csv(text) }).toEqual({ between, found: [{ kind: kind as 'card', count: 1, columns: [], lines: [6] }] });
        expect(maskPersonalData(text, { format: 'csv' }).text).toBe(text.replace(value, PERSONAL_DATA_MARKERS[kind as 'card']));
      }
    }
    // a comma inside a cell is still one of its text
    expect(csv(`Order,Rate\n${rows(9, i => `${i},"${i === 4 ? '0,4006734692523202' : 'none'}"`)}`)).toEqual([]);
  });

  it('reads quoted cells, line ends in them, empty rows and every delimiter', () => {
    const text = '"Name";"E-Mail"\r\n"Özkan; Jürgen";"j.oezkan@web-post.net"\r\n"Maja ""M"" Nyberg";"m.nyberg@web-post.net"\r\n\r\n"two\nlines";"x"\r\n';
    const table = csvTable(text);
    expect([table.rows, table.columns, table.cell(1, 0), table.cell(2, 0), table.cell(3, 0), table.cell(4, 0), table.cell(4, 1), table.cell(3, 1)]).toEqual([5, 2, 'Özkan; Jürgen', 'Maja ""M"" Nyberg', '', 'two\nlines', 'x', '']);
    expect(['a,b\n1,2', 'a;b\n1,5;2', 'a\tb\n1\t2', 'a|b\n1|2', 'one column\nof words', ''].map(csvDelimiter)).toEqual([',', ';', '\t', '|', ',', ',']);
    expect(csvTable('"never closed,1\n2,3').rows).toBe(1);
  });
});

describe('the tables of a Markdown text', () => {
  const customers = ['| Name | E-Mail | City |', '| --- | :-: | --- |', '| Anna Brandtner | anna.brandtner@web-post.net | Köln |', '| Jürgen Özkan | - | Bonn |', '| Maja \\| Nyberg | m.nyberg@web-post.net | Ulm |'].join('\n');

  it('names the sheet, the table and the column, and counts nothing twice', () => {
    const text = `# Orders\n\n| No | Total |\n|---|---|\n| 1 | 20 |\n\n## Customers\n\n${customers}\n\nAsk anna.brandtner@web-post.net.`;
    expect(findPersonalData(text).find(f => f.kind === 'email')).toEqual({
      kind: 'email',
      count: 3,
      columns: [{ table: 1, sheet: 'Customers', column: 1, heading: 'E-Mail', matching: 2, filled: 3 }],
      lines: [15],
    });
  });

  it('does not take the fields of a data model for people', () => {
    const model = ['| Field | Type | Example |', '| --- | --- | --- |', '| First name | text | 1 to 80 letters |', '| Email | text | user@example.com |', '| Phone | text | optional |'].join('\n');
    expect(findPersonalData(model)).toEqual([]);
  });

  it('gives the places of the values, in order and without overlaps', () => {
    const { places } = scanPersonalData(customers);
    expect(places.map(p => [p.kind, p.column, customers.slice(p.start, p.end)])).toEqual([
      ['person_name', '0:0', 'Anna Brandtner'],
      ['email', '0:1', 'anna.brandtner@web-post.net'],
      ['person_name', '0:0', 'Jürgen Özkan'],
      ['email', '0:1', '-'],
      ['person_name', '0:0', 'Maja \\| Nyberg'],
      ['email', '0:1', 'm.nyberg@web-post.net'],
    ]);
  });
});

describe('one column of a file that may have no personal data', () => {
  const people = Array.from({ length: 25 }, (_, n) => `${['Anna', 'Jürgen', 'Maja', 'Peter', 'Zoë'][n % 5]} ${['Brandtner', 'Özkan', 'Nyberg', 'de Vries', "O'Neill"][Math.floor(n / 5)]}`);
  it('finds people under a heading, and many of them without one', () => {
    expect(personalColumn('Customer name', people.slice(0, 2))).toBe('person_name');
    expect(personalColumn('Name', people.slice(0, 2))).toBe('person_name');
    expect(personalColumn('Approved by', people)).toBe('person_name');
    expect(personalColumn('Approved by', people.slice(0, 5))).toBeNull();
    // the same few words again and again are no people
    expect(personalColumn('Shipping', Array.from({ length: 1000 }, (_, n) => ['Standard Parcel', 'Express Parcel', 'Bulky Goods'][n % 3]!))).toBeNull();
    expect(personalColumn('Name', ['Basic', 'Premium', 'Basic'])).toBeNull();
    // one word is enough under a heading that says whose name it is
    expect(personalColumn('Name of the child', ['Banda', 'BANDA'])).toBe('person_name');
  });
  it('finds what has a shape of its own, and leaves amounts and codes alone', () => {
    expect(personalColumn('old', ['a@web-post.net', 'b@web-post.net', 'c@web-post.net'])).toBe('email');
    expect(personalColumn('E-Mail', ['', ''])).toBeNull();
    expect(personalColumn('Total', ['4.90', '1200.00', '0', '-3.5'])).toBeNull();
    expect(personalColumn('case', Array.from({ length: 1000 }, (_, n) => `INV-${100000 + n}`))).toBeNull();
    expect(personalColumn('case', Array.from({ length: 1000 }, (_, n) => String(4000000000000 + n)))).toBeNull();
  });
});
