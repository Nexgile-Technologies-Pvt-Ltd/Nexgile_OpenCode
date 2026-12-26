/** DSI-6: every kind in running text with right values, wrong ones and near misses. All of it is made up. */
import { describe, expect, it } from 'bun:test';
import { findPersonalData, scanPersonalData } from '../find.ts';
import type { PersonalDataKind } from '../kinds.ts';
import { maskPersonalData } from '../mask.ts';

/** What the finder takes out of `text`, as `kind: value`. */
const found = (text: string) => scanPersonalData(text).places.map(p => `${p.kind}: ${text.slice(p.start, p.end)}`);

const RIGHT: Partial<Record<PersonalDataKind, Array<[text: string, value: string]>>> = {
  email: [
    ['Write to anna.brandtner@posteo-mail.de.', 'anna.brandtner@posteo-mail.de'],
    ['<anna+shop@mail.kestrel.co.uk>', 'anna+shop@mail.kestrel.co.uk'],
    ['[Anna](mailto:a_brandtner@web-post.net)', 'a_brandtner@web-post.net'],
    ['jürgen@müller-bau.de, Köln', 'jürgen@müller-bau.de'],
  ],
  phone: [
    ['Call +49 30 1234 5678 today', '+49 30 1234 5678'],
    ['+49 (0)89 123456-78', '+49 (0)89 123456-78'],
    ['0049 171 2345678', '0049 171 2345678'],
    ['Tel. 00 49 30 12 34 56 78', '00 49 30 12 34 56 78'],
    ['(415) 555-0142', '(415) 555-0142'],
    ['415-555-0142', '415-555-0142'],
    ['Tel.: 030/1234567', '030/1234567'],
    ['+33 6 12 34 56 78', '+33 6 12 34 56 78'],
    ['+4915112345678', '+4915112345678'],
    ['1001,+49 30 1234567,12.50', '+49 30 1234567'],
    ['1001,(415) 555-0142,7', '(415) 555-0142'],
  ],
  birth_date: [
    ['Date of birth: 1984-03-17', '1984-03-17'],
    ['geboren am 17.03.1984 in Köln', '17.03.1984'],
    ['geb. 17.3.84', '17.3.84'],
    ['DOB 03/17/1984', '03/17/1984'],
    ['born on 17 March 1984', '17 March 1984'],
    ['née le 1er mars 1984', '1er mars 1984'],
  ],
  iban: [
    ['Pay to DE59 6474 3673 4820 9907 88 now', 'DE59 6474 3673 4820 9907 88'],
    ['iban:de59647436734820990788', 'de59647436734820990788'],
    ['Virement: FR09-3004-1320-5176-5879-1844-315', 'FR09-3004-1320-5176-5879-1844-315'],
    ['GB78NEXG58087213663790.', 'GB78NEXG58087213663790'],
  ],
  card: [
    ['Card 4006 7346 9252 3202 was charged', '4006 7346 9252 3202'],
    ['why was DE,4006734692523202,12.50 refused', '4006734692523202'],
    ['1001,4006734692523202,12.50', '4006734692523202'],
    ['insert into p values (0,4006 7346 9252 3202)', '4006 7346 9252 3202'],
    ['4006-7346-9252-3202', '4006-7346-9252-3202'],
    ['"4006734692523202"', '4006734692523202'],
    ['Amex 3714 496353 98431', '3714 496353 98431'],
  ],
  national_id: [
    ['SSN 125-17-7153', '125-17-7153'],
    ['1001,125-17-7153,42', '125-17-7153'],
    ['1001,12345678Z,42', '12345678Z'],
    ['Steuer-ID: 70 871 265 935', '70 871 265 935'],
    ['Steueridentifikationsnummer 70871265935', '70871265935'],
    ['NI number AB 12 34 56 C', 'AB 12 34 56 C'],
    ['DNI 12345678Z', '12345678Z'],
    ['codice fiscale RSSMRA85T10A562S', 'RSSMRA85T10A562S'],
    ['AHV 756.9217.0769.85', '756.9217.0769.85'],
    ['PESEL 44051401359', '44051401359'],
    ['CPF 529.982.247-25', '529.982.247-25'],
  ],
  ip_address: [
    ['Request from 84.31.206.148 at noon', '84.31.206.148'],
    ['from [2a02:8071:41:9:1c2d:33aa:5b1:77]', '2a02:8071:41:9:1c2d:33aa:5b1:77'],
  ],
};

const NOTHING: ReadonlyArray<[why: string, text: string]> = [
  // email
  ['the domains of examples', 'user@example.com, b@shop.example, c@d.test, d@localhost.localdomain.invalid'],
  ['shared mailboxes', 'support@northwindmail.com, info@posteo-mail.de, no-reply@kestrel.co.uk, datenschutz@northwindmail.com'],
  ['a picture, a package and a unit', 'logo@2x.png left-pad@1.12.3 pkg@3.3.3.patch getty@tty1.service @scope/name'],
  ['a login in an address', 'git@github.com:acme/shop.git https://deploy:word@host.northwindmail.com/x ssh://anna@host.kestrel.co.uk'],
  ['a cut address', 'anna@ kestrel.co.uk, @kestrel.co.uk, anna@kestrel'],
  // telephone
  ['a time, a date and a zone', '2026-12-22 10:15:00 UTC+01:00, +2026-11-01'],
  ['an amount and a change', '+12 000 000 records, +132/-16760 lines, +1234567,50'],
  ['a number without its country and without a word', 'Order 030 1234567 was sent'],
  ['a serial number', 'serial 0012345678901'],
  ['bytes', '00 63 72 65 61 74 65 64'],
  // dates
  ['a date that is no birth', 'released on 1984-03-17, valid from 17.03.1984'],
  ['a birth that is no date', 'date of birth: YYYY-MM-DD, born out of 17 reports, date of birth: 45.13.1984'],
  // accounts and cards
  ['an IBAN with one wrong digit', 'DE59 6474 3673 4820 9907 89'],
  ['an IBAN of another length', 'DE5964743673482099078, DE596474367348209907881'],
  // each has the check digits of an account in one of its parts; DRD-14's transcripts of Teams have a UUID for each line
  ['a UUID', 'be82fed7-5437-4bae-a936-f815e8eb1422/6-0 ea431b85-ad73-41df-ac87-e115b376906f 5A41E9CD-53B8-4F2E-BE58-4369E0DFD5B0'],
  ['a card with a wrong check digit', '4006 7346 9252 3203'],
  ['the places behind a decimal comma', 'a rate of 0,4006734692523202, and -0,4006734692523202'],
  ['a long number that holds a card', '94006734692523202 40067346925232021 1.4006734692523202'],
  ['a number of a network that is none', '9006734692523201'],
  // national numbers
  ['a weak number without its word', 'Article 70871265935, order 44051401359, part AB123456C'],
  ['a tax number with a wrong check digit', 'Steuer-ID 70871265936'],
  ['numbers nobody was given', '000-12-3456, 666-12-3456, 987-65-4321'],
  ['a word on another line', 'Steuer-ID\n70871265935'],
  // addresses of machines
  ['addresses of networks and guides', '127.0.0.1 10.1.2.7 192.168.0.12 172.20.0.3 203.0.113.7 169.254.169.254 8.8.8.8 ::1 fe80::1 2001:db8::1'],
  ['a network', '84.31.206.0/24 84.31.206.148/32'],
  ['a version and a section', 'version 17.8.95.1, v99.12.4.100, see 4.2.1.3 Payment'],
  ['a clock and a hash', '12:30:45:10 sha 1c2d:33aa'],
  // names in running text are not looked for (ADR 0020)
  ['a name in a sentence', 'Anna Brandtner of Lindenstraße 12 called.'],
  ['nothing at all', ''],
];

describe('personal data in running text', () => {
  for (const [kind, rows] of Object.entries(RIGHT)) {
    it(`finds ${kind}`, () => {
      expect(rows.map(([text]) => found(text))).toEqual(rows.map(([, value]) => [`${kind}: ${value}`]));
    });
  }

  for (const [why, text] of NOTHING) {
    it(`leaves out: ${why}`, () => {
      expect(found(text)).toEqual([]);
    });
  }

  it('takes one kind where two overlap, and says the lines and the count', () => {
    const text = ['# Notes', '', 'Steuer-ID 70871265935, Tel. 030 1234567', 'nothing', 'maja.nyberg@web-post.net and a.nyberg@web-post.net'].join('\n');
    expect(findPersonalData(text)).toEqual([
      { kind: 'email', count: 2, columns: [], lines: [5] },
      { kind: 'phone', count: 1, columns: [], lines: [3] },
      { kind: 'national_id', count: 1, columns: [], lines: [3] },
    ]);
  });

  it('names at most 20 lines and still counts all', () => {
    const [finding] = findPersonalData(Array.from({ length: 50 }, (_, i) => `a.nyberg${i}@web-post.net`).join('\n'));
    expect(finding!.count).toBe(50);
    expect(finding!.lines).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

// Found in #1122: of an address in a ticket that became Markdown only the part after the last backslash was found, and hidden
describe('in Markdown, where a backslash stands before a sign', () => {
  it('a value is found whole, with its backslashes, and nothing beside it', () => {
    expect(found('Ask anna\\_maria\\_lee@posteo-mail.de, not Bob\\!')).toEqual(['email: anna\\_maria\\_lee@posteo-mail.de']);
    expect(found('1\\. Call \\+49 30 1234 5678\\, today\n2\\. Pay to DE59\\-6474\\-3673\\-4820\\-9907\\-88')).toEqual(['phone: \\+49 30 1234 5678', 'iban: DE59\\-6474\\-3673\\-4820\\-9907\\-88']);
  });

  it('what is hidden leaves no part of it behind, in a table too', () => {
    expect(maskPersonalData('Ask anna\\_lee@posteo-mail.de today').text).toBe('Ask [email address hidden] today');
    const table = '| Team | Email |\n| --- | --- |\n| A\\_1 | anna\\_lee@posteo-mail.de |\n| B | b\\_x@posteo-mail.de |\n';
    expect(maskPersonalData(table).text).not.toMatch(/anna|posteo|b\\_x/);
  });

  it('signs without a value stay nothing', () => {
    for (const text of ['a \\* b \\_ c', 'C:\\_temp\\@home', '\\\\server\\share', 'user\\@example.com']) expect(found(text)).toEqual([]);
  });
});

// Word writes a number that must not be broken so, a web page and a telephone's list of contacts too: an account of a contract was not found
describe('with other spaces, hyphens and digits than a keyboard has', () => {
  const written: Array<[string, (value: string) => string]> = [
    ['spaces that do not break', value => value.replaceAll(' ', '\u00A0')],
    ['narrow spaces', value => value.replaceAll(' ', '\u202F')],
    ['hyphens that do not break', value => value.replaceAll('-', '\u2011')],
    ['a soft hyphen inside', value => `${value.slice(0, 5)}\u00AD${value.slice(5)}`],
    ['the marks of a telephone around it', value => `\u202A${value}\u202C`],
    ['full-width digits', value => value.replace(/[0-9]/g, digit => String.fromCharCode(digit.charCodeAt(0) + 0xfee0))],
  ];
  for (const [how, write] of written) {
    it(`finds the same: ${how}`, () => {
      for (const [kind, rows] of Object.entries(RIGHT)) {
        for (const [text, value] of rows) {
          const other = write(value);
          const seen = found(text.replace(value, () => other));
          expect([text, seen.map(hit => hit.replace(/[\u202A\u202C]/g, ''))]).toEqual([text, [`${kind}: ${other.replace(/[\u202A\u202C]/g, '')}`]]);
        }
      }
    });
  }

  it('leaves out the same', () => {
    for (const [why, text] of NOTHING) for (const [, write] of written.slice(0, 3)) expect([why, found(write(text))]).toEqual([why, []]);
  });

  it('a telephone number with the dash that Word makes of " - "', () => {
    expect(found('Call +49 171 \u2013 5550199, Tel. 030 \u2013 1234567')).toEqual(['phone: +49 171 \u2013 5550199', 'phone: 030 \u2013 1234567']);
    expect(found('between +10 \u2013 20 % and 2019 \u2013 2026')).toEqual([]);
  });

  it('is hidden whole, in a column too, and the rest keeps its signs', () => {
    expect(maskPersonalData('Zahlung\u00A0an DE59\u00A06474\u00A03673\u00A04820\u00A09907\u00A088, Konto\u2011Nr.\u00A07').text).toBe('Zahlung\u00A0an [IBAN hidden], Konto\u2011Nr.\u00A07');
    const table = '| Kunde | IBAN |\n| --- | --- |\n| 1 | DE59\u00A06474\u00A03673\u00A04820\u00A09907\u00A088 |\n| 2 | FR09\u20113004\u20111320\u20115176\u20115879\u20111844\u2011315 |\n';
    expect(findPersonalData(table)).toMatchObject([{ kind: 'iban', count: 2, columns: [{ column: 1, matching: 2, filled: 2 }] }]);
    expect(maskPersonalData(table).text).not.toMatch(/6474|3004/);
  });
});
