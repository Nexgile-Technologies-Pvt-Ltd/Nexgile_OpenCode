/** The files of the languages: the same keys with the same values in them, in order, each used, and none missing. */
import { describe, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LANGUAGES, languageOf, LOCALES, makeTexts, ownWord, textsOf } from '../all.ts'

const SRC = join(import.meta.dir, '../..')
const places = (text: string): string[] => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!).sort()

describe('the files of the languages', () => {
  test('there is one for each language, and no other', () => {
    expect(readdirSync(join(SRC, 'i18n/locales')).sort()).toEqual(LANGUAGES.map((language) => `${language}.json`).sort())
  })

  for (const language of LANGUAGES) {
    test(`${language}: every key of the English file, with the same values in the text, in order and formatted`, () => {
      expect(Object.keys(LOCALES[language])).toEqual(Object.keys(LOCALES.en))
      for (const [key, text] of Object.entries(LOCALES[language])) {
        expect([key, places(text)]).toEqual([key, places(LOCALES.en[key]!)])
        expect([key, text.trim() === text && text !== '']).toEqual([key, true])
      }
      const raw = readFileSync(join(SRC, 'i18n/locales', `${language}.json`), 'utf8').replace(/\r\n/g, '\n')
      const sorted = Object.fromEntries(Object.entries(LOCALES[language]).sort(([a], [b]) => (a < b ? -1 : 1)))
      expect(raw).toBe(`${JSON.stringify(sorted, null, 2)}\n`)
    })
  }

  test('every key is used by the Console', () => {
    const code = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
      .map((file) => readFileSync(join(SRC, file), 'utf8'))
      .join('\n')
    // `runs.problem.${code}` uses all that begin like it
    const beginnings = [...new Set([...code.matchAll(/`([a-z][\w.]+\.)\$\{/g)].map((match) => match[1]!))]
    // an attribute has it in double quotes: `<NoAnswer text="traces.unsure" />`. One pass: a search of the whole code for each key took over 5 seconds
    const named = new Set([...code.matchAll(/(['"])([\w.-]+)(?=\1)/g)].map((match) => match[2]!))
    const unused = Object.keys(LOCALES.en).filter((key) => {
      const base = key.replace(/_(?:one|other)$/, '')
      return !named.has(base) && !beginnings.some((beginning) => key.startsWith(beginning))
    })
    expect(unused).toEqual([])
  })

  test('a button that has a longer name for a screen reader has in it the words that stand on it: people who speak to their computer say what they read', () => {
    const code = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
      .map((file) => readFileSync(join(SRC, file), 'utf8'))
    const pairs = code.flatMap((text) => [...text.matchAll(/aria-label=\{t\('([\w.]+)'[^>]*?>\s*\{t\('([\w.]+)'/g)].map(([, name, words]) => [name!, words!] as const))
    expect(pairs.length).toBeGreaterThan(15)
    const plain = (text: string): string => text.replace(/\{\{\w+\}\}|[^\p{L}\p{N} ]/gu, '').replace(/ +/g, ' ').trim().toLowerCase()
    for (const language of LANGUAGES) {
      const texts = LOCALES[language]
      const wrong = pairs.filter(([name, words]) => texts[name] !== undefined && texts[words] !== undefined && !plain(texts[name]).includes(plain(texts[words])))
      expect([language, wrong]).toEqual([language, []])
    }
  })
})

test('a key without a text is an error, and never the name of the key on a page', () => {
  const { 'runs.yes': _, ...lacking } = LOCALES.de
  expect(makeTexts('de', LOCALES.de).t('runs.yes')).toBe('ja')
  expect(() => makeTexts('de', lacking).t('runs.yes')).toThrow('There is no text runs.yes in de')
  expect(() => textsOf('de').t('runs.quoted')).toThrow('The text runs.quoted needs the value text')
})

test('on the page of a person, a word that is newer than the page stands there itself, and is told once', () => {
  const told = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { t } = makeTexts('de', { 'checks.kind.pii': 'Personen', 'runs.state.done.title': 'Fertig', 'runs.state.done.more': 'Alles fertig', 'runs.items_one': '{{count}} Element', 'runs.items_other': '{{count}} Elemente' }, ownWord)
    const say = t as unknown as (key: string, values?: Record<string, string | number>) => string
    expect(['checks.kind.azure-ai-language', 'runs.state.waits_for_budget.title', 'runs.state.waits_for_budget.more', 'runs.state.done.last'].map((key) => say(key))).toEqual(['azure-ai-language', 'waits for budget', 'waits for budget', 'last'])
    expect(say('checks.kind.pii')).toBe('Personen')
    expect(say('runs.things', { count: 2 })).toBe('things')
    expect(say('checks.kind.azure-ai-language')).toBe('azure-ai-language')
    expect(told.mock.calls.map(([words]) => words)).toEqual(['checks.kind.azure-ai-language', 'runs.state.waits_for_budget.title', 'runs.state.waits_for_budget.more', 'runs.state.done.last', 'runs.things'].map((key) => `There is no text ${key} in de`))
  } finally {
    told.mockRestore()
  }
})

test('a value that looks like a place of a text stays what it is', () => {
  expect(textsOf('en').t('runs.story.startedByPerson', { who: '{{workflow}} $& $1', workflow: 'Refund' })).toBe('{{workflow}} $& $1 started Refund.')
})

test('a name in Arabic is held in its place, so that the amount behind it stays behind it; one in a sentence that stands in another sentence is held already', () => {
  const { t } = makeTexts('en', { pays: '{{who}} pays {{what}}', says: '{{who}} says: {{what}}' } as never)
  const say = t as unknown as (key: string, values: Record<string, string>) => string
  const pays = say('pays', { who: 'مريم', what: '12.50 EUR' })
  expect(pays).toBe('\u2068مريم\u2069 pays 12.50 EUR')
  expect(say('says', { who: 'Anna', what: pays })).toBe(`Anna says: ${pays}`)
})

test('the number chooses the plural', () => {
  expect([0, 1, 2].map((count) => textsOf('en').t('runs.story.itemsDone', { count }))).toEqual(['0 items done', '1 item done', '2 items done'])
  expect([0, 1, 2].map((count) => textsOf('de').t('runs.story.itemsDone', { count }))).toEqual(['0 Elemente fertig', '1 Element fertig', '2 Elemente fertig'])
  expect(textsOf('de').t('runs.story.itemsDone', { count: 12_500 })).toBe('12.500 Elemente fertig')
})

test('the first language of the browser that the Console has', () => {
  expect(languageOf(['de-AT', 'en'])).toBe('de')
  expect(languageOf(['fr-FR', 'EN-US', 'de'])).toBe('en')
  expect(languageOf(['fr'])).toBe('en')
  expect(languageOf([])).toBe('en')
})
