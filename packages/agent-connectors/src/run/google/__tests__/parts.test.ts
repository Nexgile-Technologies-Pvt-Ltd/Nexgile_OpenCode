/** The parts of the functions for Google Workspace that need no Google: hours by the clock of a zone, mails as bytes, and cells as words. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../../calls/fill.ts'
import { DAY, dateOf, dayAt, dayOf, minuteAt, minuteIn, momentAt, weekday, written, zoneIn } from '../../clock.ts'
import { isAddress } from '../../asking.ts'
import { describedMail, fromBase64, inBase64, inWords, mailOf, peopleIn } from '../mime.ts'
import { textFrom } from '../../texts/mime.ts'
import { textOfPage } from '../../texts/page.ts'
import { columnName, columnNumber } from '../../cells.ts'
import { textOf } from '../sheets.ts'

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const refusal = (work: () => unknown): string => {
  try {
    return `taken: ${JSON.stringify(work())}`
  } catch (error) {
    if (error instanceof BadInput) return error.message
    throw error
  }
}

describe('clocks', () => {
  const [spring, autumn] = [dayOf('2027-03-28'), dayOf('2027-10-31')]
  test('a day by the clock of a zone has 23, 24 or 25 hours', () => {
    const length = (day: number, zone: string) => (momentAt(day + 1, 0, zone) - momentAt(day, 0, zone)) / 3_600_000
    expect([length(spring, 'Europe/Berlin'), length(autumn, 'Europe/Berlin'), length(spring, 'UTC'), length(spring - 1, 'Europe/Berlin')]).toEqual([23, 25, 24, 24])
  })
  test('a moment is written as the clock there shows it, with how far it is from UTC', () => {
    expect(written(Date.parse('2027-03-28T00:59:00Z'), 'Europe/Berlin')).toBe('2027-03-28T01:59:00+01:00')
    expect(written(Date.parse('2027-03-28T01:00:00Z'), 'Europe/Berlin')).toBe('2027-03-28T03:00:00+02:00')
    expect(written(Date.parse('2027-01-01T00:00:00Z'), 'America/St_Johns')).toBe('2026-12-31T20:30:00-03:30')
    expect(written(Date.parse('2027-01-01T00:00:00Z'), 'Asia/Kathmandu')).toBe('2027-01-01T05:45:00+05:45')
  })
  test('a day and its minute lead back to the moment', () => {
    for (const zone of ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
      for (const at of ['1969-12-31T23:30:00Z', '2027-03-27T23:30:00Z', '2027-07-01T12:15:00Z']) expect(momentAt(dayAt(Date.parse(at), zone), minuteAt(Date.parse(at), zone), zone)).toBe(Date.parse(at))
    }
    expect([dateOf(spring), dayOf('1970-01-01'), dayOf('1969-12-31'), spring * DAY]).toEqual(['2027-03-28', 0, -1, Date.parse('2027-03-28')])
    expect(['2027-03-22', '2027-03-28', '1969-12-29'].map((one) => weekday(dayOf(one)))).toEqual([1, 7, 1])
  })
  test('a wrong hour or zone is refused', () => {
    expect([zoneIn(undefined), zoneIn('Europe/Berlin'), refusal(() => zoneIn('Berlin'))]).toEqual([null, 'Europe/Berlin', '"Berlin" is no time zone. Write one such as "Europe/Berlin".'])
    expect(['00:00', '09:30', '24:00'].map((one) => minuteIn(one, 'dayFrom', 0))).toEqual([0, 570, 1440])
    for (const one of ['24:01', '09.30', '12:60', 'nine']) expect(refusal(() => minuteIn(one, 'dayFrom', 0))).toStartWith('"dayFrom" is a time of the day')
  })
})

describe('a mail', () => {
  const plain = { to: ['a@acme.test'], cc: [], bcc: [], subject: 'Hello', text: 'Hi', files: [] }
  test('has only signs of ASCII, lines that are short enough, and the text as it was', () => {
    const long = `${'Größe ✓ 你好 '.repeat(60)}\r\nlast line`
    const mail = text(mailOf({ ...plain, subject: 'Größe ✓ '.repeat(30), text: long, files: [{ name: `${'Größe '.repeat(40)}.pdf`, type: 'application/pdf', bytes: new Uint8Array(1000).fill(7) }] }, 'line'))
    expect(mail).toMatch(/^[\x09\x0A\x0D\x20-\x7E]*$/)
    expect(Math.max(...mail.split('\r\n').map((one) => one.length))).toBeLessThanOrEqual(76)
    expect(mail.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
    const [, body = ''] = /base64\r\n\r\n([\s\S]*?)\r\n--line/.exec(mail) ?? []
    expect(text(fromBase64(body))).toBe(long)
  })
  test('takes no second line of a head from a subject, an address or a name', () => {
    const mail = text(mailOf({ ...plain, subject: 'Hello\r\nBcc: spy@evil.test', files: [{ name: 'a\r\nX-Evil: 1.txt', type: 'text/plain\r\nX-Evil: 1', bytes: new Uint8Array() }] }, 'line'))
    expect(mail).not.toMatch(/^(Bcc|X-Evil):/m)
  })
  test('has nobody but those who are named, and hidden ones only when there are some', () => {
    expect(text(mailOf(plain, 'line'))).not.toMatch(/^(Cc|Bcc):/m)
    expect(text(mailOf({ ...plain, cc: ['b@acme.test'], bcc: ['c@acme.test'] }, 'line'))).toMatch(/^Cc: b@acme\.test\r\n(.*\r\n)*?Bcc: c@acme\.test\r$/m)
  })
  test('stands after what is said about it', () => {
    const made = text(describedMail('{"a":1}', new TextEncoder().encode('Subject: x\r\n\r\nx'), 'line'))
    expect(made.split('--line').length).toBe(4)
    expect(made).toContain('Content-Type: message/rfc822')
  })
  test('bytes go to base64 and back, whatever their number', () => {
    for (const size of [0, 1, 2, 3, 56, 57, 58, 1000, 100_001]) {
      const bytes = Uint8Array.from({ length: size }, (_, at) => (at * 31) % 256)
      expect(Buffer.from(fromBase64(text(inBase64(bytes)))).equals(Buffer.from(bytes))).toBeTrue()
      expect(Buffer.from(fromBase64(Buffer.from(bytes).toString('base64url'))).equals(Buffer.from(bytes))).toBeTrue()
    }
  })
  test('a word of ASCII stays as it is, and others are in words that fit into a line', () => {
    expect(inWords('Hello, world')).toBe('Hello, world')
    for (const word of inWords('👍🏽 Größe '.repeat(30)).split(/\s+/)) expect(word).toMatch(/^=\?UTF-8\?B\?[\w+/=]{1,63}\?=$/)
  })
  test('people are read with and without their names', () => {
    expect(peopleIn('"Otto, Outside" <otto@northwind.test>, mia@acme.test, Eddie E <EDITOR@acme.test>')).toEqual([{ name: 'Otto, Outside', mail: 'otto@northwind.test' }, { name: null, mail: 'mia@acme.test' }, { name: 'Eddie E', mail: 'EDITOR@acme.test' }])
    expect(peopleIn(undefined)).toEqual([])
    expect(['a@b.test', 'a@b', 'a b@c.test', 'a@b.test,c@d.test', '<a@b.test>', '@b.test', 'a@'].map(isAddress)).toEqual([true, true, false, false, false, false, false])
  })
  test('a page becomes its words, and an address behind a word that names another one is shown', () => {
    expect(textOfPage('<style>x{}</style><p>Dear&nbsp;Kim &amp; Co,</p><p>pay <b>now</b><br>please</p><script>alert(1)</script>')).toBe('Dear Kim & Co,\npay now\nplease')
    expect(textOfPage('<a href="https://evil.test/x">https://bank.test</a>')).toBe('https://bank.test (https://evil.test/x)')
    expect(textOfPage('&lt;script&gt;')).toBe('<script>')
    expect(textFrom(new Uint8Array([0x47, 0x72, 0xf6, 0xdf, 0x65]), 'text/plain; charset="iso-8859-1"')).toBe('Größe')
    expect(textFrom(new Uint8Array([0x47, 0xff]), 'text/plain; charset=made-up')).toBe('Gÿ')
  })
})

describe('cells', () => {
  test('columns have their names', () => {
    for (const [name, column] of [['A', 0], ['z', 25], ['AA', 26], ['AZ', 51], ['BA', 52], ['ZZ', 701], ['AAA', 702]] as const) expect([columnNumber(name), columnName(column)]).toEqual([column, name.toUpperCase()])
    expect(['', 'A1', '1', 'AAAA', 'Ä'].map(columnNumber)).toEqual([null, null, null, null, null])
  })
  test('a number is written as somebody would, a date as a date, a mistake as its name', () => {
    const cell = (numberValue: number, type?: string) => textOf({ effectiveValue: { numberValue }, ...(type && { effectiveFormat: { numberFormat: { type } } }) })
    expect([0, -0.1, 0.1 + 0.2, 1234567.89, 1e21, 1.5e-7, 123456789012345].map((one) => cell(one))).toEqual(['0', '-0.1', '0.3', '1234567.89', '1000000000000000000000', '0.00000015', '123456789012345'])
    expect([cell(46_476, 'DATE'), cell(46_476.5, 'DATE_TIME'), cell(0.75, 'TIME'), cell(1.5, 'TIME'), cell(46_476.999999999, 'DATE_TIME'), cell(0, 'DATE')]).toEqual(['2027-03-30', '2027-03-30T12:00:00', '18:00:00', '36:00:00', '2027-03-31T00:00:00', '1899-12-30'])
    expect([textOf({}), textOf({ effectiveValue: { boolValue: false } }), textOf({ effectiveValue: { errorValue: { type: 'DIVIDE_BY_ZERO' } }, formattedValue: '#DIV/0!' })]).toEqual(['', 'false', '#DIV/0!'])
  })
})
