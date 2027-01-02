import { describe, expect, test } from 'bun:test'
import { type HeldPhone, ReadPhones, wholePhone } from '../index.ts'

/** `is`, what was read, and what is meant most likely. */
const held = (written: string, texts: string[], home: string | null = 'DE', instructions = ''): string => (({ is, read, near }: HeldPhone) => [is, ...(read === undefined ? [] : [`read ${read}`]), ...near].join(' | '))(new ReadPhones(instructions, texts, home).holds(written))

describe('a number that stands there, in any way in which people write one', () => {
  test.each<[string, string, string[], string | null]>([
    ['with spaces', '+491712345678', ['Call me: +49 171 234 56 78.'], 'DE'],
    ['with a zero in brackets', '+491712345678', ['+49 (0)171 / 2345678'], 'DE'],
    ['with two zeros', '+491712345678', ['0049 171-2345678'], null],
    ['without any sign before it', '+491712345678', ['{"to":"491712345678"}'], null],
    ['as one dials it at home', '+491712345678', ['My number: 0171 2345678'], 'DE'],
    ['the same the other way round', '0171 2345678', ['+49 171 2345678'], 'DE'],
    ['in the United States', '+14155550134', ['call (415) 555-0134'], 'US'],
    ['in Rome', '+390612345678', ['06 1234 5678'], 'IT'],
    ['in Arabic digits', '+201001234567', ['٠١٠٠١٢٣٤٥٦٧'], 'EG'],
    ['for WhatsApp', 'whatsapp:+491712345678', ['0171 2345678'], 'DE'],
    ['before another number', '+491712345678', ['0171 2345678 0172 3456789'], 'DE'],
    ['behind the number of a room', '+491712345678', ['Room 12 0171 2345678'], 'DE'],
    ['as an escaped text inside of JSON', '+491712345678', ['{"body":"Call\\n0171\\u00a02345678"}'], 'DE'],
  ])('%s', (_, written, texts, home) => expect(held(written, texts, home)).toBe('read'))
})

describe('the country in front', () => {
  test('of another country, when the text says none: what was read, and the one of here', () => {
    expect(held('+441712345678', ['My number: 0171 2345678'])).toBe('added | read 0171 2345678 | +491712345678')
    expect(held('+11712345678', ['My number: 0171 2345678'])).toBe('added | read 0171 2345678 | +491712345678')
  })

  test('that nobody knows, when nobody has said where a number is at home either', () => {
    expect(held('+491712345678', ['My number: 0171 2345678'], null)).toBe('added | read 0171 2345678')
  })

  test('is right when it stands in the same record, and only in that one', () => {
    const list = '[{"phone":"0171 2345678","country":"DE"},{"phone":"0664 1234567","address":{"country":"Österreich"}}]'
    expect(held('+436641234567', [list])).toBe('read')
    expect(held('+496641234567', [list])).toBe('added | read 0664 1234567 | +436641234567')
    expect(held('+431712345678', [list])).toBe('added | read 0171 2345678 | +491712345678')
  })

  test('is right when the letter ends with that country, or says it with another number', () => {
    expect(held('+436641234567', ['Mag. Huber\n1010 Wien, Austria\n0664/1234567'])).toBe('read')
    expect(held('+436641234567', ['Tel. +43 1 5123456, mobile 0664 1234567'])).toBe('read')
    expect(held('+496641234567', ['Mag. Huber\n1010 Wien, Austria\n0664/1234567'])).toBe('added | read 0664/1234567 | +436641234567')
  })

  test('is right when the instructions of the agent say it', () => {
    expect(held('+436641234567', ['0664 1234567'], 'DE', 'Our customers are in Austria. Put +43 in front of each number.')).toBe('read')
  })

  test('is another one than the one that was read', () => {
    expect(held('+441712345678', ['+49 171 2345678'])).toBe('other_country | read +49 171 2345678 | +491712345678')
  })

  test('is gone, and the number is none of here', () => {
    expect(held('01712345678', ['+49 171 2345678'], 'AT')).toBe('dropped | read +49 171 2345678 | +491712345678')
    expect(held('0664 1234567', ['{"phone":"0664 1234567","country":"AT"}'])).toBe('dropped | read 0664 1234567 | +436641234567')
  })
})

describe('a number that stands nowhere', () => {
  test('is told with the one that is nearly the same', () => {
    expect(held('+49171234567', ['0171 2345678'])).toBe('nowhere | +491712345678')
    expect(held('+491712354678', ['+49 171 2345678, +49 30 1234567'])).toBe('nowhere | +491712345678')
  })
  test('and with none when nothing is like it', () => {
    expect(held('+491709999999', ['+49 30 1234567'])).toBe('nowhere')
    expect(held('+491712345678', [])).toBe('nowhere')
  })
  test('is none that stands inside of a longer row of digits', () => {
    expect(held('+491712345678', ['Order 99017123456789912'])).toBe('nowhere')
  })
})

test('a number with its country, in digits alone', () => {
  for (const [written, home, is] of [['0171 2345678', 'DE', '491712345678'], ['0171 2345678', null, null], ['+39 06 1234567', null, '39061234567'], ['491712345678', null, '491712345678']] as const) expect([written, home, wholePhone(written, home)]).toEqual([written, home, is])
})

test('two megabytes of a system are read in a moment', () => {
  const rows = JSON.stringify(Array.from({ length: 12_000 }, (_, at) => ({ id: at, phone: `0171 ${2_000_000 + at * 7}`, country: at % 3 ? 'DE' : 'AT', note: 'x'.repeat(80) })))
  const before = performance.now()
  const phones = new ReadPhones('', [rows], 'DE')
  expect([phones.holds('+491712000007').is, phones.holds('+491719999999').is]).toEqual(['read', 'nowhere'])
  // a bound that only something quadratic passes, also on a busy machine
  expect(performance.now() - before).toBeLessThan(5_000)
})
