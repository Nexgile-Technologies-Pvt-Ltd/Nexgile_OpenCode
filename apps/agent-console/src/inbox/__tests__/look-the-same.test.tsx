/**
 * A person says yes to what they read. So two different values never give the same page, and what the page says is what the value is: for
 * thousands of made-up values, in both languages, read as somebody reads who sees no sign without a picture.
 */
import { type Fields, rowsOf } from '@nexgile/agent-spec/values'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { One, Values } from '../pages/Values.tsx'

const FIELDS: Fields = {
  titles: { invoice: 'Invoice', lines: 'Lines', 'lines.price': 'Price', from: 'Account (from)', to: 'Account (to)' },
  forms: {
    total: { format: 'decimal', currency: 'EUR', currencyField: null }, weight: { format: 'decimal', currency: null, currencyField: null }, 'lines.price': { format: 'decimal', currency: null, currencyField: 'in' },
    at: { format: 'date-time', currency: null, currencyField: null },
  },
}
const ENTITIES: Record<string, string> = { quot: '"', amp: '&', '#x27': "'", lt: '<', gt: '>' }
const consoles = Object.fromEntries((['en', 'de'] as const).map((language) => {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return [language, createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })]
}))

/** The page as somebody sees it: without the signs that have no picture, and without spaces at the end of a line. */
function read(value: unknown, language: Language, isWhole = false): string {
  const times = timesIn(language, 'Asia/Tokyo', '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')
  const html = renderToStaticMarkup(
    <ConsoleProvider console={consoles[language]!}>
      {isWhole ? <One row={{ name: '', value: value as string }} times={times} most={Infinity} /> : <Values value={value} fields={FIELDS} times={times} />}
    </ConsoleProvider>,
  )
  // a mark stands in a box of its own, which a text cannot have
  const text = html.replace(/<span role="img"[^>]*>([^<]*)<\/span>/g, '⟦$1⟧').replace(/<\/(?:dt|dd|p|div)>/g, '\n').replace(/<[^>]*>/g, '').replace(/&(quot|amp|#x27|lt|gt);/g, (_, name: string) => ENTITIES[name]!)
  return text.replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}\u2800\ufffc]/gu, (sign) => (sign === '\n' ? sign : '')).replace(/[\p{Zs}\u2028\u2029]/gu, ' ').split('\n').map((line) => line.trimEnd()).filter(Boolean).join('\n')
}

/** Always the same numbers, so that a failure comes again. */
function numbers(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return (state >>> 8) % below
  }
}
type Value = Record<string, unknown>
const WORDS = ['INV-1', 'a, b', 'ACME GmbH', '', ' ', 'nothing', 'yes', '1.250', '…', 'Zeile 1\nZeile 2', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '👨\u200d👩\u200d👧', '[U+200B]', '␣', 'an empty text', '“nothing”', 'nichts', 'ein leerer Text', 'paypal.com', 'null', '<b>x</b>']
const UNSEEN = ['\u200b', '\u202e', '\u00ad', '\u3164', '\u115f', '\ufe00', '\u2800', '\u{e0041}', '\u{e0100}', '\u034f', '\u0000', '\u0085', '\u200d', '\u2028']
/** No two of the same worth: `1250` and `1250.00` are one amount, and look like one. */
const DECIMALS = ['0', '1.250', '1250', '-3.1', '0.005', '999999999999999999.999999', '800.00']
const MOMENTS = ['2026-12-25T23:30:00Z', '2026-12-25T23:30:00+09:00', '2026-12-25T23:30:59Z', '2026-12-26T08:30:00Z']

function made(any: (below: number) => number): Value {
  const one = <Of,>(all: readonly Of[]): Of => all[any(all.length)]!
  const list = <Of,>(most: number, make: () => Of): Of[] => Array.from({ length: any(most + 1) }, make)
  const whole: Value = {
    invoice: one(WORDS), from: one(WORDS), to: one(WORDS), note: any(3) === 0 ? null : one(WORDS), total: one(DECIMALS), weight: one(DECIMALS), at: one(MOMENTS), isUrgent: any(2) === 0, count: any(5),
    tags: list(3, () => one(WORDS)), sizes: list(3, () => any(3)), lines: list(3, () => ({ price: one(DECIMALS), in: one(['EUR', 'KWD', 'JPY']), text: one(WORDS) })), group: any(2) === 0 ? {} : { invoice: one(WORDS) },
  }
  // no more than the page shows before somebody clicks
  return Object.fromEntries(Object.entries(whole).filter(([name]) => any(name === 'lines' ? 4 : 2) === 0))
}

/** Another value of the same schema: as an attacker or a mistake would change it. */
function changed(any: (below: number) => number, value: Value): Value {
  const next = structuredClone(value)
  const one = <Of,>(all: readonly Of[]): Of => all[any(all.length)]!
  const another = (text: string): string => {
    const at = any(text.length + 1)
    return one([
      () => `${text} `, () => ` ${text}`, () => `${text}\n`, () => `${text}\t`, () => text.trim(), () => text.slice(0, at) + one(UNSEEN) + text.slice(at), () => text.replace('a', 'а'), () => text.replace('A', 'Α'), () => one(WORDS), () => '',
    ])()
  }
  const text = one(['invoice', 'from', 'to', 'note'])
  const lines = (next.lines ??= []) as Array<Record<string, string>>
  const tags = (next.tags ??= []) as string[]
  one([
    () => (next[text] = another((next[text] as string | null) ?? '')), () => (next.note = next.note === null ? '' : null), () => ([next.from, next.to] = [next.to, next.from]),
    () => (next.total = one(DECIMALS)), () => (next.weight = one(DECIMALS)), () => (next.at = one(MOMENTS)), () => (next.isUrgent = !next.isUrgent), () => delete next.note,
    () => tags.push(one(WORDS)), () => tags.pop(), () => tags.length > 0 && (tags[any(tags.length)] = another(tags[0]!)), () => (next.tags = null), () => (next.group = null), () => ((next.group as Value | null) && (next.group = { invoice: one(WORDS) })),
    () => (next.sizes = [...((next.sizes as number[] | undefined) ?? []), any(3)]), () => lines.length > 0 && (lines[any(lines.length)]!.price = one(DECIMALS)), () => lines.length > 0 && (lines[any(lines.length)]!.in = one(['EUR', 'KWD', 'JPY'])), () => lines.reverse(), () => lines.pop(),
  ])()
  return next
}

test('two different values never look the same, in both languages', () => {
  const same: string[] = []
  let pairs = 0
  for (let seed = 1; seed <= 3000; seed++) {
    const any = numbers(seed * 7919)
    const value = made(any)
    const other = changed(any, value)
    if (rowsOf(value, FIELDS).rows.length > 14 || rowsOf(other, FIELDS).rows.length > 14 || Bun.deepEquals(value, other, true)) continue
    pairs++
    for (const language of ['en', 'de'] as const) if (read(value, language) === read(other, language)) same.push(`${seed} ${language}: ${JSON.stringify(value)}\n  ${JSON.stringify(other)}`)
  }
  expect(same.slice(0, 5).join('\n')).toBe('')
  expect(pairs).toBeGreaterThan(2000)
}, 60_000)

test('a decimal is written as the reader writes it, and a moment stands in the time of the page beside the original', () => {
  const value = { weight: '1.250', total: '1250.5', lines: [{ price: '1.250', in: 'KWD' }], at: '2026-12-25T23:30:00Z' }
  expect(read(value, 'de').split('\n')).toEqual(['weight', '1,250', 'total', '1.250,50 EUR', 'Lines › 1 › Price', '1,250 KWD', 'Lines › 1 › in', 'KWD', 'at', '26. Dez. 2026, 08:30 (2026-12-25T23:30:00Z)'])
  expect(read(value, 'en').split('\n')).toEqual(['weight', '1.250', 'total', 'EUR 1,250.50', 'Lines › 1 › Price', 'KWD 1.250', 'Lines › 1 › in', 'KWD', 'at', '26 Dec 2026, 08:30 (2026-12-25T23:30:00Z)'])
})

test('what nobody sees is marked, and what belongs to a name or a picture is not', () => {
  const one = (text: string): string => read({ x: text }, 'en').split('\n').slice(1).join('\n')
  expect(one('INV-1 ')).toBe('INV-1⟦␣⟧')
  expect(one('INV-1\n')).toBe('INV-1⟦↵⟧')
  expect(one('IN\u3164V-1\u202e')).toBe('IN⟦[U+3164]⟧V-1⟦[U+202E]⟧')
  expect(one('p\u0430ypal.com')).toBe('p\u0430ypal.com\nLetters of another alphabet that look like Latin ones: \u0430 (U+0430)')
  // the joiner is there, only `read` does not see it
  for (const right of ['\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '👨\u200d👩\u200d👧 ❤\ufe0f', '\u041c\u043e\u0441\u043a\u0432\u0430']) expect(one(right)).toBe(right.replace(/[\u200c\u200d\ufe0f]/g, ''))
})

test('a text of nothing but signs that nobody sees is drawn at once', () => {
  const began = performance.now()
  const text = read('\u200bx'.repeat(200) + '\u200b'.repeat(100_000), 'en', true)
  expect(text).toContain('U+200B')
  expect(performance.now() - began).toBeLessThan(2000)
})

test('a field that the Runtime has written in shows the name of the person and where it comes from (FIN-7)', () => {
  const times = timesIn('en', 'Asia/Tokyo', '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')
  const shown = (value: unknown, people?: Fields['people']) => renderToStaticMarkup(
    <ConsoleProvider console={consoles.en!}>
      <Values value={value} fields={{ titles: { askedBy: 'For' }, forms: {}, people }} times={times} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, '')
  const from = 'From the list of people. Neither the agent nor a text has written it.'
  expect(shown({ askedBy: 'mia@acme.test' }, { askedBy: 'Mia Member' })).toBe(`ForMia Member (mia@acme.test)${from}`)
  expect(shown({ askedBy: 'Mia Member' }, { askedBy: 'Mia Member' })).toBe(`ForMia Member${from}`)
  expect(shown({ askedBy: 'mia@acme.test' })).toBe('Formia@acme.test')
})
