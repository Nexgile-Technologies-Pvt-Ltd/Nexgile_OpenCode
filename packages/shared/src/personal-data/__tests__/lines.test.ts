/** A value that is broken over a line end, as a PDF, an email or a text with short lines has it (OSS test, #1112). All of it is made up. */
import { describe, expect, it } from 'bun:test';
import { findPersonalData, scanPersonalData, type PersonalDataScanOptions } from '../find.ts';
import { maskPersonalData } from '../mask.ts';

const found = (text: string, options?: PersonalDataScanOptions) => scanPersonalData(text, options).places.map(p => `${p.kind}: ${text.slice(p.start, p.end)}`);

const BROKEN: ReadonlyArray<[text: string, value: string]> = [
  ['Mrs Berg called from +43\n660 1234567 twice.', 'phone: +43\n660 1234567'],
  ['Mrs Berg called from +43 660\n1234567 twice.', 'phone: +43 660\n1234567'],
  ['We called +43-660-\n1234567 twice.', 'phone: +43-660-\n1234567'],
  ['Our number is (415)\n555-0142, ask for Mia.', 'phone: (415)\n555-0142'],
  ['Our number is 415-555-\n0142, ask for Mia.', 'phone: 415-555-\n0142'],
  ['Please call Mia, Tel. 0660\n1234567', 'phone: 0660\n1234567'],
  ['Mia Berg, Telefon:\n0660 1234567', 'phone: 0660 1234567'],
  ['Pay to DE59 6474 3673\n4820 9907 88 now', 'iban: DE59 6474 3673\n4820 9907 88'],
  ['DE59 6474\n3673 4820 9907 88', 'iban: DE59 6474\n3673 4820 9907 88'],
  ['She paid with the card 4006 7346\n9252 3202 today.', 'card: 4006 7346\n9252 3202'],
  ['She paid with the card 3714 496353\n98431 today.', 'card: 3714 496353\n98431'],
  ['Mia Berg, born on\n3 May 1980, moved.', 'birth_date: 3 May 1980'],
  ['Mia Berg, born on 3\nMay 1980, moved.', 'birth_date: 3\nMay 1980'],
  ['Mia Berg, geboren am 3. Mai\n1980 in Graz', 'birth_date: 3. Mai\n1980'],
  ['The SSN is 125-17-\n7153 there.', 'national_id: 125-17-\n7153'],
  ['Ihre Steuer-ID: 70 871\n265 935', 'national_id: 70 871\n265 935'],
  ['Write to mia.berg@posteo-\nmail.de please', 'email: mia.berg@posteo-\nmail.de'],
  // blanks at the end of a line, an indented paragraph, line ends of Windows
  ['She called from +43 \n    660 1234567 twice.', 'phone: +43 \n    660 1234567'],
  ['She called from +43\r\n660 1234567 twice.', 'phone: +43\r\n660 1234567'],
];

const NOTHING: ReadonlyArray<[why: string, text: string]> = [
  ['an empty line ends the sentence', 'She called from +43\n\n660 1234567 pieces were sold.'],
  ['a list begins', 'The code of Austria is +43\n- 660 1234567 pieces'],
  ['two rows of a table', '| Tel | +43 |\n| 660 1234567 | 1 |'],
  ['a heading ends', '# Growth of +43\n660 1234567 pieces were sold.'],
  ['lines of numbers', '4006 7346\n9252 3202\n4006 7346\n9252 3202'],
  ['a measured value and more numbers', 'width 4006 7346\n9252 3202 1234 5678'],
  ['a card number in other groups', 'values 400673 46\n925 23202 were read'],
  ['a vote and a day', 'Mia: +1\n2026-12-26 10:14 Jon: fine'],
  ['a vote and a German day', 'Mia: +1\n26.12.2026 Jon: fine'],
  ['a sum', 'const a = b + 1\n4886718346'],
  ['bytes', 'dump 00 63 72\n65 61 6d 20 63 6f'],
  ['a room and a short number', 'in room 212\n555-0142 pieces'],
  ['two line ends inside', 'the card 4006\n7346 9252\n3202'],
];

describe('a value that is broken over a line end', () => {
  for (const [text, value] of BROKEN) it(`is found: ${JSON.stringify(value)}`, () => expect(found(text)).toEqual([value]));

  for (const [why, text] of NOTHING) it(`is none: ${why}`, () => expect(found(text)).toEqual([]));

  it('is hidden whole, and everything else keeps its characters', () => {
    const text = 'Mrs Berg called from +43\n660 1234567. Her IBAN is DE59 6474\n  3673 4820 9907 88 and the card 4006 7346\n9252 3202.\nBorn on\n3 May 1980.\n';
    expect(maskPersonalData(text)).toEqual({
      text: 'Mrs Berg called from [phone number hidden]. Her IBAN is [IBAN hidden] and the card [card number hidden].\nBorn on\n[date of birth hidden].\n',
      hidden: { phone: 1, iban: 1, card: 1, birth_date: 1 },
    });
    expect(findPersonalData(maskPersonalData(text).text)).toEqual([]);
  });

  it('is listed with the line it begins in, among the others, each once', () => {
    const text = 'One: +43 660 1234567\n\nTwo: +43\n660 7654321 and\nthree: anna@posteo-mail.de\nFour +43 660\n1112223 and +43 660 3332221\n';
    expect(findPersonalData(text)).toEqual([
      { kind: 'email', count: 1, columns: [], lines: [5] },
      { kind: 'phone', count: 4, columns: [], lines: [1, 3, 6, 7] },
    ]);
  });

  it('takes nothing from a value that stands on one line', () => {
    expect(found('Call +49 30 1234 5678\n12 times')).toEqual(['phone: +49 30 1234 5678']);
    expect(found('mia-\nberg@posteo-mail.de')).toEqual(['email: berg@posteo-mail.de']);
  });

  it('is found behind the backslashes of Markdown', () => {
    expect(found('She\\_called from \\+43\n660 1234567 twice.')).toEqual(['phone: \\+43\n660 1234567']);
  });

  it('is none in a CSV file, nor where each line is a text of its own', () => {
    const text = 'called from +43\n660 1234567';
    expect(found(text, { wrapped: false })).toEqual([]);
    expect(found(text, { format: 'csv' })).toEqual([]);
    expect(maskPersonalData(text, { wrapped: false }).text).toBe(text);
  });
});
