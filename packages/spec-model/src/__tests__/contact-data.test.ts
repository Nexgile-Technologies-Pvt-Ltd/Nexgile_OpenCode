/** FDB-1: contact data in a report is written as a word, so no model can repeat it; what is no contact data stays. */
import { describe, expect, test } from 'bun:test';
import { withoutContactData } from '../contact-data.ts';

describe('withoutContactData', () => {
  test.each([
    ['Mail me at jane.doe+x@example.test please', 'Mail me at [email] please'],
    ['müller@straße.example', '[email]'],
    ['Call +49 170 1234567 or (030) 123 45 67', 'Call [number] or [number]'],
    ['Call 555-123-4567.', 'Call [number].'],
    ['0170/1234567', '[number]'],
    ['card 4111 1111 1111 1111, thanks', 'card [number], thanks'],
    ['IBAN DE89 3704 0044 0532 0130 00', 'IBAN [number]'],
    ['I live at 12 Main Street, Springfield', 'I live at [address], Springfield'],
    ['221B Baker St. is empty', '[address] is empty'],
    ['Ich wohne in der Hauptstraße 12a, Berlin', 'Ich wohne in der [address], Berlin'],
    ['Alexanderplatz 1', '[address]'],
    ['Vivo en Calle Mayor 5, Madrid', 'Vivo en [address], Madrid'],
    ['C/ Alcalá, 42', '[address]'],
    ['14 rue de Rivoli à Paris', '[address] à Paris'],
    ['Via Roma 7', '[address]'],
    ['Am Karl-Marx-Platz 3', '[address]'],
    ['Familie Meyer - Hauptstraße 12', '[address]'],
    ['Avenida De La Constitución 14', '[address]'],
    ['12, rue des Petits Champs et', '[address] et'],
  ])('%s', (text, want) => expect(withoutContactData(text)).toBe(want));

  test.each([
    'Payment service: 38 timeouts in 10 minutes',
    'since 2026-12-20 14:30 on version 4.12.0',
    '20.12.2026 and 2026-12-20',
    '1.250.000 rows, order 4821',
    'I waited 5 minutes on the Payment Page 3',
    'ich ging weg 5 minuten',
    'error 0x80070057 at 192.168.100.200',
    'SHOP-2 asks for it, and FB-31 reports it',
    '',
  ])('stays: %s', (text) => expect(withoutContactData(text)).toBe(text));

  test('is applied to its own answer without a change, and is quick on a long line of digits and letters', () => {
    const once = withoutContactData('Call +49 170 1234567, 12 Main Street, a@b.test');
    expect(withoutContactData(once)).toBe(once);
    const start = performance.now();
    for (const s of ['1 '.repeat(5000), 'Aa '.repeat(5000), 'a.'.repeat(5000), 'DE12 '.repeat(4000), `${'A'.repeat(20_000)}@`, 'Rue de '.repeat(3000)]) withoutContactData(s);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test('a long line of capitals and hyphens is read at once: anybody may send one with the feedback button', () => {
    const start = performance.now();
    // three hundred signs of the first one took six seconds, and four hundred half a minute
    for (const s of ['A-', 'Aa-', 'A.-', "A'", 'A - ', 'A ']) for (const before of ['', 'Calle ', '12 rue ', '12 ']) withoutContactData(`${before}${s.repeat(3000)}x`);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
