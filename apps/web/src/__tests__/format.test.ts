/**
 * WEB-12 step 8: the web app's dates, numbers, money and sizes, in a fixed language and time zone. The default
 * language is the active one (`i18n.resolvedLanguage`), checked by switching it.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { formatBytes as desktopFormatBytes } from '../../../../packages/shared/src/utils/binary-detection'
import {
  activeLanguage,
  browserTimeZone,
  currentZoneName,
  currencyDigits,
  dateTimeFormat,
  formatBytes,
  formatDate,
  formatDateTime,
  formatDateTimeRange,
  formatDay,
  formatList,
  formatDollars,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRelative,
  listFormat,
  lettersOf,
  lowerCase,
  numberFormat,
  relativeTimeFormat,
  startSentence,
  typedNumber,
  zoneName,
} from '../format'

setupI18n()
const startLanguage = i18n.language
afterAll(async () => {
  await i18n.changeLanguage(startLanguage)
})

// 2026-12-01 23:30 UTC: 2 December in Kolkata (UTC+5:30), 1 December in New York
const AT = Date.UTC(2026, 11, 1, 23, 30)
const ISO = new Date(AT).toISOString()

it('formatDateTimeRange says once what both times have in common', () => {
  const options = { locale: 'en-GB', timeZone: 'UTC' }
  const from = '2026-12-01T14:05:10.000Z'
  // Browsers do not agree on the spaces around the line
  const range = (to: string | number) => formatDateTimeRange(from, to, options).replaceAll(/\s*–\s*/g, ' – ')
  expect(range('2026-12-01T14:31:00.000Z')).toBe('1 Dec 2026, 14:05 – 14:31')
  expect(range('2026-12-01T14:05:50.000Z')).toBe('1 Dec 2026, 14:05')
  expect(range('2026-12-02T00:10:00.000Z')).toMatch(/^1 Dec 2026, 14:05 – 2 Dec 2026, 00:10$/)
  expect([range(Number.NaN), formatDateTimeRange('?', from)]).toEqual(['', ''])
})

describe('formatDate and formatDateTime', () => {
  it('formats in the language and time zone given', () => {
    expect(formatDate(AT, { locale: 'en-GB', timeZone: 'Asia/Kolkata' })).toBe('2 Dec 2026')
    expect(formatDate(AT, { locale: 'en-US', timeZone: 'America/New_York' })).toBe('Dec 1, 2026')
    // The words between date and time come from the ICU data: "2 Dec 2026, 05:00" on Linux, "… at 05:00" on macOS
    expect(formatDateTime(AT, { locale: 'en-GB', timeZone: 'Asia/Kolkata' })).toMatch(/^2 Dec 2026\b.*\b05:00$/)
    expect(formatDateTime(AT, { locale: 'de', timeZone: 'UTC' })).toMatch(/^01\.12\.2026\b.*\b23:30$/)
  })

  it('takes a Date, epoch milliseconds or an ISO string alike', () => {
    const options = { locale: 'en-GB', timeZone: 'UTC' }
    expect(formatDate(new Date(AT), options)).toBe('1 Dec 2026')
    expect(formatDate(ISO, options)).toBe('1 Dec 2026')
    expect(formatDateTime(ISO, options)).toBe(formatDateTime(AT, options))
  })

  it('is empty for a time that does not parse', () => {
    expect(formatDate('not a date')).toBe('')
    expect(formatDateTime(Number.NaN)).toBe('')
    expect(formatDate(new Date(Number.NaN))).toBe('')
  })

  it('without a time zone uses the browser’s', () => {
    expect(browserTimeZone()).toBeTruthy()
    expect(formatDateTime(AT, { locale: 'en-GB' })).toBe(formatDateTime(AT, { locale: 'en-GB', timeZone: browserTimeZone()! }))
  })
})

describe('formatDay', () => {
  it('is the day itself in every time zone, from Honolulu to Kiritimati', () => {
    // Each zone in a process of its own: the zone of the person is the zone of the browser
    for (const TZ of ['Pacific/Honolulu', 'America/New_York', 'UTC', 'Pacific/Auckland', 'Pacific/Kiritimati']) {
      const run = Bun.spawnSync([process.execPath, '-e', `import { formatDay } from ${JSON.stringify(join(import.meta.dir, '..', 'format.ts'))}; console.log(formatDay('2027-06-15', { locale: 'en' }))`], { env: { ...process.env, TZ } })
      expect(`${TZ}: ${run.stdout.toString().trim()}`).toBe(`${TZ}: Jun 15, 2027`)
    }
  })

  it('is empty for what is no day', () => {
    expect(formatDay('', { locale: 'en' })).toBe('')
    expect(formatDay('2027-13-40', { locale: 'en' })).toBe('')
  })

  it('no page writes a day without a time as a moment, which is another day for some people', () => {
    const src = join(import.meta.dir, '..')
    const wrong = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      .filter(file => !file.split(/[\\/]/).includes('__tests__'))
      .filter(file => readFileSync(join(src, file), 'utf8').split('\n').some(line => /formatDate\(`[^`]*T\d\d:\d\d:\d\d(\.\d+)?Z`/.test(line) && !line.includes("'UTC'")))
    expect(wrong).toEqual([])
  })

  /** Where the day in UTC is meant, and why. */
  const IN_UTC: Record<string, string> = {
    'specs/feedback/desk/live-model.ts': 'the day that the message to the people who wrote says',
    'specs/feedback/desk/LiveBox.tsx': 'the same day in the preview of that message',
    'specs/automations/OverviewParts.tsx': 'the limits of a month begin anew at midnight UTC',
    'notifications/catalogue.ts': 'a token and a step that was handed over end on the day that their email says',
  }
  it('no page writes the day in UTC of a moment, which was yesterday for somebody in India at two in the night', () => {
    const src = join(import.meta.dir, '..')
    const said = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      .map(file => file.replaceAll('\\', '/'))
      .filter(file => !file.split('/').includes('__tests__'))
      .filter(file => /\b(formatDay|formatLongDay|dayWords|plainDate|day)\([^()]*?(\bat|At)\.slice\(0, ?10\)/.test(readFileSync(join(src, file), 'utf8')))
    expect(said.sort()).toEqual(Object.keys(IN_UTC).sort())
  })
})

describe('formatLongDay', () => {
  it('has its year when that is not the year where the person is: on New Year’s Eve in the west it is next year in UTC already', () => {
    const now = Date.parse('2027-01-01T05:00:00Z')
    const said = (TZ: string) => {
      const run = Bun.spawnSync([process.execPath, '-e', `import { dayHere, formatLongDay } from ${JSON.stringify(join(import.meta.dir, '..', 'format.ts'))}; const today = dayHere(${now}); console.log([today, ...['2026-03-03T12:00:00Z', '2027-03-03T12:00:00Z'].map((at) => formatLongDay(at, today, { locale: 'en' }))].join(' | '))`], { env: { ...process.env, TZ } })
      return run.stdout.toString().trim()
    }
    expect(said('America/Los_Angeles')).toBe('2026-12-31 | March 3 | March 3, 2027')
    expect(said('Asia/Kolkata')).toBe('2027-01-01 | March 3, 2026 | March 3')
  })

  it('no page asks for it with the day in UTC, except where the day itself is one of UTC', () => {
    const src = join(import.meta.dir, '..')
    const said = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      .map(file => file.replaceAll('\\', '/'))
      .filter(file => !file.split('/').includes('__tests__'))
      .filter(file => /\bformatLongDay\(.*toISOString\(\)/.test(readFileSync(join(src, file), 'utf8')))
    expect(said).toEqual(['specs/feedback/desk/live-model.ts'])
  })
})

describe('the browser’s time zone', () => {
  it('is named by its current IANA name', () => {
    expect(currentZoneName('Asia/Calcutta')).toBe('Asia/Kolkata')
    expect(currentZoneName('Europe/Kiev')).toBe('Europe/Kyiv')
    expect(currentZoneName('Asia/Kolkata')).toBe('Asia/Kolkata')
    expect(currentZoneName('UTC')).toBe('UTC')
  })

  it('every renamed zone and its new name are zones Intl knows, at the same offset', () => {
    for (const old of ['Africa/Asmera', 'America/Buenos_Aires', 'America/Godthab', 'America/Indianapolis', 'Asia/Calcutta', 'Asia/Katmandu', 'Asia/Rangoon', 'Asia/Saigon', 'Europe/Kiev', 'Pacific/Truk']) {
      const offset = (zone: string) => formatDateTime(AT, { locale: 'en-GB', timeZone: zone })
      expect(offset(currentZoneName(old)), old).toBe(offset(old))
    }
  })
})

describe('formatRelative', () => {
  const now = AT
  it('picks the largest unit reached, with "now" under a minute', () => {
    expect(formatRelative(now - 30_000, now, { locale: 'en' })).toBe('now')
    expect(formatRelative(now - 5 * 60_000, now, { locale: 'en' })).toBe('5 minutes ago')
    expect(formatRelative(now - 3 * 3_600_000, now, { locale: 'en' })).toBe('3 hours ago')
    expect(formatRelative(now - 86_400_000, now, { locale: 'en' })).toBe('yesterday')
    expect(formatRelative(now - 14 * 86_400_000, now, { locale: 'en' })).toBe('2 weeks ago')
    expect(formatRelative(now - 400 * 86_400_000, now, { locale: 'en' })).toBe('1 year ago')
    expect(formatRelative(now + 2 * 3_600_000, now, { locale: 'en' })).toBe('in 2 hours')
    expect(formatRelative(new Date(now - 86_400_000).toISOString(), now, { locale: 'de' })).toBe('gestern')
  })

  it('a day is one of the calendar where the person is, and "yesterday" is the day before today', () => {
    const say = (TZ: string, at: string, seen: string) =>
      Bun.spawnSync([process.execPath, '-e', `import { formatRelative } from ${JSON.stringify(join(import.meta.dir, '..', 'format.ts'))}; console.log(formatRelative('${at}', Date.parse('${seen}'), { locale: 'en' }))`], { env: { ...process.env, TZ } }).stdout.toString().trim()
    // Monday at nine in the evening, read on Wednesday morning: 35 hours
    expect(say('Europe/Berlin', '2026-12-07T21:00:00+01:00', '2026-12-09T08:00:00+01:00')).toBe('2 days ago')
    // Tuesday morning, read late on Wednesday: 38 hours
    expect(say('Europe/Berlin', '2026-12-08T09:30:00+01:00', '2026-12-09T23:30:00+01:00')).toBe('yesterday')
    // the same two moments: two midnights lie between them in Auckland, and one in Los Angeles
    expect(say('Pacific/Auckland', '2026-12-08T09:30:00Z', '2026-12-09T23:30:00Z')).toBe('2 days ago')
    expect(say('America/Los_Angeles', '2026-12-08T09:30:00Z', '2026-12-09T23:30:00Z')).toBe('yesterday')
  })

  it('weeks, months and years are counted: "last month" would be the name of one that it need not be', () => {
    const on31March = Date.UTC(2027, 2, 31, 12)
    expect(formatRelative(Date.UTC(2027, 2, 1, 9), on31March, { locale: 'en' })).toBe('1 month ago')
    expect(formatRelative(now - 8 * 86_400_000, now, { locale: 'en' })).toBe('1 week ago')
    expect(formatRelative(now + 8 * 86_400_000, now, { locale: 'en' })).toBe('in 1 week')
    expect(formatRelative(now - 31 * 86_400_000, now, { locale: 'de' })).toBe('vor 1 Monat')
  })

  it('counts elapsed time, so a day across a clock change is still a day', () => {
    // Europe/Berlin moves its clocks on 2026-03-29 and 2026-10-25: elapsed time does not depend on the zone
    const afterSpringChange = Date.UTC(2026, 2, 29, 12)
    expect(formatRelative(afterSpringChange - 86_400_000, afterSpringChange, { locale: 'en' })).toBe('yesterday')
    const afterAutumnChange = Date.UTC(2026, 9, 25, 12)
    expect(formatRelative(afterAutumnChange - 86_400_000, afterAutumnChange, { locale: 'en' })).toBe('yesterday')
  })

  it('is empty for a time that does not parse', () => {
    expect(formatRelative('soon', now)).toBe('')
  })
})

describe('typedNumber', () => {
  it('digits, points and commas of a Chinese or Japanese keyboard are the ones a number is read with', () => {
    expect(['１５', ' ２．５ ', '２，５', '－３', '15', '1\u00a0000'].map(typedNumber)).toEqual(['15', '2.5', '2,5', '-3', '15', '1 000'])
    expect(typedNumber(' 七天 ')).toBe('七天')
  })
})

describe('formatNumber and formatMoney', () => {
  it('groups and marks decimals as the language does', () => {
    expect(formatNumber(1234567.5, { locale: 'en' })).toBe('1,234,567.5')
    expect(formatNumber(1234567.5, { locale: 'de' })).toBe('1.234.567,5')
    expect(formatNumber(1234567, { locale: 'en-IN' })).toBe('12,34,567')
  })

  it('writes a whole percentage as the language does (BRN-2)', () => {
    expect(formatPercent(35, { locale: 'en' })).toBe('35%')
    expect(formatPercent(0, { locale: 'en' })).toBe('0%')
    expect(formatPercent(100, { locale: 'en' })).toBe('100%')
    expect(formatPercent(35, { locale: 'fr' }).replace(/[\u00a0\u202f]/g, ' ')).toBe('35 %')
  })

  it('reads the amount in the currency’s minor unit', () => {
    expect(formatMoney(2000, 'USD', { locale: 'en' })).toBe('$20.00')
    expect(formatMoney(2000, 'JPY', { locale: 'en' })).toBe('¥2,000')
    expect(formatMoney(1500, 'KWD', { locale: 'en' }).replace(/\u00a0/g, ' ')).toBe('KWD 1.500')
    expect(formatMoney(2000, 'EUR', { locale: 'de' }).replace(/\u00a0/g, ' ')).toBe('20,00 €')
    expect([currencyDigits('USD'), currencyDigits('JPY'), currencyDigits('KWD')]).toEqual([2, 0, 3])
  })

  it('shows nothing owed and a refund', () => {
    expect(formatMoney(0, 'USD', { locale: 'en' })).toBe('$0.00')
    expect(formatMoney(-1234, 'USD', { locale: 'en' })).toBe('-$12.34')
    expect(formatMoney(0, 'JPY', { locale: 'en' })).toBe('¥0')
  })

  it('shows a currency Intl refuses as the amount and its code', () => {
    expect(formatMoney(2000, 'not-a-currency', { locale: 'en' })).toBe('20.00 not-a-currency')
    expect(currencyDigits('not-a-currency')).toBe(2)
  })
})

describe('formatDollars', () => {
  const dollars = (amount: number, options = {}) => formatDollars(amount, { locale: 'en', ...options }).replace(/\u00a0/g, ' ')
  it('cents from a cent on, and below it as many digits as say something: work that cost something never reads as nothing', () => {
    expect([0, 0.00001, 0.0042, 0.0099, 0.01, 0.0123, 0.995, 1.2, 1234.5].map((n) => dollars(n))).toEqual(['$0.00', '$0.0001', '$0.0042', '$0.0099', '$0.01', '$0.01', '$1.00', '$1.20', '$1,234.50'])
  })
  it('a whole amount without its cents where the place is small', () => {
    expect([0, 5, 20, 1.4, 0.0042].map((n) => dollars(n, { short: true }))).toEqual(['$0', '$5', '$20', '$1.40', '$0.0042'])
  })
  it('in the way of the language', () => {
    expect(dollars(1234.5, { locale: 'de' })).toBe('1.234,50 $')
    expect(dollars(0.0042, { locale: 'de' })).toBe('0,0042 $')
  })
})

describe('formatBytes', () => {
  it('reads as the desktop’s formatBytes: the same 1,024 steps and digits', () => {
    const sizes = [0, 1, 512, 1023, 1024, 1536, 10 * 1024, 1024 ** 2 - 1, 1024 ** 2, 3.4 * 1024 ** 2, 1024 ** 3, 1.25 * 1024 ** 3, 512 * 1024 ** 3]
    const unitOf: Record<string, string> = { B: 'byte', KB: 'kB', MB: 'MB', GB: 'GB' }
    for (const size of sizes) {
      const [number, unit] = desktopFormatBytes(size).split(' ')
      // The same number, grouped as the language groups it ("1,023")
      expect(formatBytes(size, { locale: 'en' }).replaceAll(',', ''), `${size} bytes`).toBe(`${number} ${unit === 'B' && size !== 1 ? 'bytes' : unitOf[unit!]}`)
    }
  })

  it('names the unit in the person’s language', () => {
    expect(formatBytes(1.5 * 1024 ** 2, { locale: 'de' }).replace(/\u00a0/g, ' ')).toBe('1,5 MB')
    expect(formatBytes(512, { locale: 'de' }).replace(/\u00a0/g, ' ')).toBe('512 Byte')
  })

  it('stops at gigabytes', () => {
    expect(formatBytes(2 * 1024 ** 4, { locale: 'en' })).toBe('2,048.0 GB')
  })
})

describe('formatList', () => {
  it('joins names as the language does', () => {
    expect(formatList(['Acme', 'Globex', 'Initech'], { locale: 'en' })).toBe('Acme, Globex, and Initech')
    expect(formatList(['Acme', 'Globex'], { locale: 'de' })).toBe('Acme und Globex')
    expect(formatList(['a', 'b', 'c'], { locale: 'en', style: 'short' })).toBe('a, b, & c')
  })
})

describe('the formatters', () => {
  it('are made once per language and options', () => {
    expect(dateTimeFormat('en', { dateStyle: 'medium' })).toBe(dateTimeFormat('en', { dateStyle: 'medium' }))
    expect(dateTimeFormat('en', { dateStyle: 'medium' })).not.toBe(dateTimeFormat('en', { dateStyle: 'long' }))
    expect(numberFormat('de')).toBe(numberFormat('de'))
    expect(relativeTimeFormat('en')).toBe(relativeTimeFormat('en'))
    expect(listFormat('en')).toBe(listFormat('en'))
  })

  it('read a language Intl refuses as English', () => {
    expect(numberFormat('not a language!').resolvedOptions().locale).toBe('en')
    expect(formatDate(AT, { locale: '!!', timeZone: 'UTC' })).toBe('Dec 1, 2026')
  })

  it('throw on a time zone Intl refuses, as Intl does', () => {
    expect(() => formatDate(AT, { locale: 'en', timeZone: 'Mars/Olympus_Mons' })).toThrow(RangeError)
  })

  it('lower text as the language writes it, and a language the browser refuses as its default', () => {
    expect(lowerCase('İSTANBUL', 'tr')).toBe('istanbul')
    expect(lowerCase('ÉCOLE Ünïcode')).toBe('école ünïcode')
    expect(lowerCase('ABC', 'not a language!')).toBe('abc')
  })

  it('counts the letters of a text as a person does', () => {
    expect(lettersOf('e\u0301te\u0301')).toEqual(['e\u0301', 't', 'e\u0301'])
    expect(lettersOf('👩‍💻🇫🇷')).toEqual(['👩‍💻', '🇫🇷'])
    expect(lettersOf('')).toEqual([])
  })

  it('starts a sentence with a capital letter by the language', () => {
    expect(startSentence('read 6 documents')).toBe('Read 6 documents')
    expect(startSentence('iki belge', 'tr')).toBe('İki belge')
    expect(startSentence('élan', 'fr')).toBe('Élan')
    expect(startSentence('𐐨x and y')).toBe('𐐀x and y')
    expect(startSentence('abc', 'not a language!')).toBe('Abc')
    expect(startSentence('')).toBe('')
  })

  it('are the only ones under apps/web/src: no other file makes an Intl formatter or calls toLocale…', () => {
    const src = join(import.meta.dir, '..')
    const own = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      // Bun.Glob gives Windows paths with \, so split on either separator
      .filter(file => file !== 'format.ts' && !file.split(/[\\/]/).includes('__tests__'))
      .filter(file => /\bnew Intl\.|\.toLocale\w*\(/.test(readFileSync(join(src, file), 'utf8')))
    expect(own).toEqual([])
  })
})

describe('the default language', () => {
  it('is the active language', async () => {
    await i18n.changeLanguage('en')
    expect(activeLanguage()).toBe('en')
    expect(formatNumber(1234.5)).toBe('1,234.5')
    expect(formatDate(AT, { timeZone: 'UTC' })).toBe('Dec 1, 2026')
  })
})

it("a time zone's name is read without its underscores", () => {
  expect(zoneName('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos Aires')
  expect(zoneName('America/Port_of_Spain')).toBe('America/Port of Spain')
  expect(zoneName('UTC')).toBe('UTC')
})

it('a moment in the hour that comes twice when summer time ends says which of the two it is, and no other does (#2215)', () => {
  const at = (d: string, timeZone = 'Europe/Berlin', locale = 'en-GB') => formatDateTime(d, { locale, timeZone })
  expect(['2026-10-24T23:59:59Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T02:30:00Z'].map(d => at(d))).toEqual(['25 Oct 2026, 01:59', '25 Oct 2026, 02:30 (GMT+2)', '25 Oct 2026, 02:30 (GMT+1)', '25 Oct 2026, 03:30'])
  // when the clocks go forward an hour is missing, and none is there twice
  expect(['2027-03-28T00:59:00Z', '2027-03-28T01:00:00Z'].map(d => at(d))).toEqual(['28 Mar 2027, 01:59', '28 Mar 2027, 03:00'])
  expect(at('2026-11-01T06:30:00Z', 'America/New_York')).toBe('1 Nov 2026, 01:30 (GMT-5)')
  expect(at('2026-10-25T01:30:00Z', 'Europe/Berlin', 'de')).toBe('25.10.2026, 02:30 (GMT+1)')
  expect(at('2026-10-25T01:30:00Z', 'UTC')).toBe('25 Oct 2026, 01:30')
  const range = (from: string, to: string) => formatDateTimeRange(from, to, { locale: 'en-GB', timeZone: 'Europe/Berlin' })
  expect(range('2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z')).toBe('25 Oct 2026, 02:30 (GMT+2) – 25 Oct 2026, 02:30 (GMT+1)')
  expect([range('no day', '2026-10-25T01:30:00Z'), range('2026-10-25T01:30:00Z', '')]).toEqual(['', ''])
})
