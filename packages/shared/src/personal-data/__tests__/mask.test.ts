/** DSI-6: hiding personal data leaves everything else as it was. All values are made up. */
import { describe, expect, it } from 'bun:test';
import { findPersonalData, scanPersonalData } from '../find.ts';
import { PERSONAL_DATA_KINDS } from '../kinds.ts';
import { coverExample, coveredExamples, maskPersonalData, PERSONAL_DATA_MARKERS } from '../mask.ts';

const FILE = [
  'Order;Name;E-Mail;Amount;Note',
  '1001;Anna Brandtner;anna.brandtner@web-post.net;12,50;"pays by DE59 6474 3673 4820 9907 88; soon"',
  '1002;Jürgen Özkan;j.oezkan@web-post.net;3,00;',
  '1003;Maja Nyberg;n/a;7,10;  spaces stay  ',
  '',
].join('\r\n');

describe('hiding', () => {
  it('leaves the other columns, the quotes and the line ends as they were', () => {
    const { text, hidden } = maskPersonalData(FILE, { format: 'csv' });
    expect(text).toBe(
      [
        'Order;Name;E-Mail;Amount;Note',
        '1001;[name hidden];[email address hidden];12,50;"pays by [IBAN hidden]; soon"',
        '1002;[name hidden];[email address hidden];3,00;',
        '1003;[name hidden];[email address hidden];7,10;  spaces stay  ',
        '',
      ].join('\r\n'),
    );
    expect(hidden).toEqual({ person_name: 3, email: 3, iban: 1 });
  });

  it('hides the chosen kinds only, and empties a column that is left out', () => {
    expect(maskPersonalData(FILE, { format: 'csv', kinds: ['iban'] }).text).toBe(FILE.replace('DE59 6474 3673 4820 9907 88', '[IBAN hidden]'));
    const { text } = maskPersonalData(FILE, { format: 'csv', kinds: ['iban'], leaveOut: ['0:1', '0:2'] });
    expect(text.split('\r\n').map(l => l.split(';').slice(0, 4).join(';'))).toEqual(['Order;Name;E-Mail;Amount', '1001;;;12,50', '1002;;;3,00', '1003;;;7,10', '']);
  });

  it('finds nothing in what it has hidden, and changes nothing where nothing was found', () => {
    expect(findPersonalData(maskPersonalData(FILE, { format: 'csv' }).text, { format: 'csv' })).toEqual([]);
    const plain = '# Plan\n\n| A | B |\n|---|---|\n| 1 | 2 |\n';
    expect(maskPersonalData(plain)).toEqual({ text: plain, hidden: {} });
    for (const kind of PERSONAL_DATA_KINDS) expect(findPersonalData(`Tel. ${PERSONAL_DATA_MARKERS[kind]} born on ${PERSONAL_DATA_MARKERS[kind]}`)).toEqual([]);
  });
});

describe('covered examples', () => {
  it('show what was meant and not the value', () => {
    expect(coverExample('email', 'maja.nyberg@web-post.net')).toBe('m•••@w•••.net');
    expect(coverExample('person_name', 'Anna van der Özkan')).toBe('A••• v•• d•• Ö••••');
    expect(coverExample('address', 'Lindenstraße 12')).toBe('L••••• 1•');
    expect(coverExample('phone', '+49 30 1234 5678')).toBe('+49•••• 78');
    expect(coverExample('iban', 'DE59 6474 3673 4820 9907 88')).toBe('DE•••• 88');
    expect(coverExample('card', '4006 7346 9252 3202')).toBe('•••• 02');
    expect(coverExample('national_id', '125-17-7153')).toBe('•••• 53');
    expect(coverExample('birth_date', '17.03.1984')).toBe('••.••.1984');
    expect(coverExample('ip_address', '84.31.206.148')).toBe('84.•.•.•');
    expect(coverExample('email', 'not an address')).toBe('n•• a• a•••••');
  });

  it('are at most three of each kind, all different', () => {
    const text = Array.from({ length: 9 }, (_, i) => `${'abcde'[i % 5]}.nyberg@web-post.net`).join('\n');
    expect(coveredExamples(text, scanPersonalData(text))).toEqual({ email: ['a•••@w•••.net', 'b•••@w•••.net', 'c•••@w•••.net'] });
  });
});
