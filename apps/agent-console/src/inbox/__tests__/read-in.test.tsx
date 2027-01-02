/** What waits for a person, in their language: which languages they choose from, and what stands below which text (`e2e/in-language.e2e.ts` has the page). */
import type { FormField } from '@nexgile/agent-spec/answers'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Answer } from '../../api/client.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { fieldsInBoth, InLanguageContext, Translated } from '../in-language.tsx'
import { inLanguage, languagesFor } from '../pages/ReadIn.tsx'

type Reading = NonNullable<Answer<'approvals.translate'>['reading']>
const SAME = { missing: [], added: [], isShort: false }
const reading = (texts: Reading['texts']): Reading => ({ language: 'en', at: '2027-01-02T09:00:00.000Z', model: 'small', leftOut: 0, texts })
/** The lines of text that stand below this one on the page. */
function below(texts: Reading['texts'], text: string): string[] {
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const markup = renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory: createMemory(), window })}>
      <InLanguageContext.Provider value={inLanguage(reading(texts))}>
        <Translated text={text} />
      </InLanguageContext.Provider>
    </ConsoleProvider>,
  )
  return [...markup.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map(([, one]) => one!.replace(/<[^>]*>/g, ''))
}

describe('the languages to choose from', () => {
  test('first that of the page, then those of the browser, and the others by their names', () => {
    const all = languagesFor('en', ['tr-TR', 'de-AT', 'en-GB'])
    expect(all.slice(0, 3)).toEqual(['en', 'tr', 'de'])
    expect(all.slice(3, 6)).toEqual(['ar', 'bn', 'bg'])
    expect(new Set(all).size).toBe(all.length)
    // the same ones by their German names
    expect(languagesFor('de', []).slice(0, 4)).toEqual(['de', 'ar', 'bn', 'bg'])
  })

  test('Chinese is written in two ways, a language that few people read comes from the browser, and nonsense is left out', () => {
    expect(languagesFor('en', ['zh-TW', 'zh-CN', 'zh', 'cy', 'x-nothing', '*', '']).slice(0, 5)).toEqual(['en', 'zh-Hant', 'zh-Hans', 'cy', 'ar'])
  })
})

describe('below a text stands what it says', () => {
  const letter: Reading['texts'][number] = {
    text: 'Dzień dobry,\n\nproszę o zwrot.\n\nOK', from: 'pl', differs: SAME,
    pieces: [{ text: 'Dzień dobry,', said: 'Hello,' }, { text: 'proszę o zwrot.', said: 'please pay it back.' }, { text: 'OK', said: null }],
  }

  test('each paragraph beside its own, and one that is no language stands there as it is', () => {
    expect(below([letter], letter.text)).toEqual(['In English, translated from Polish by a model', 'Dzień dobry,', 'Hello,', 'proszę o zwrot.', 'please pay it back.', 'OK', 'OK'])
  })

  test('a page that shows a part of the text shows the translation of this part, and below any other text stands nothing', () => {
    expect(below([letter], 'proszę o zwrot.')).toEqual(['In English, translated from Polish by a model', 'please pay it back.'])
    for (const text of ['OK', 'proszę o', 'Nobody has asked for it', '', ' ', '\n\n']) expect([text, below([letter], text)]).toEqual([text, []])
  })

  test('what is only in one of the two is named, and so is a translation that is much too short', () => {
    const one = { text: 'Kwota 45,00', from: 'und', pieces: [{ text: 'Kwota 45,00', said: 'The amount 54,00' }], differs: { missing: ['45,00', '4711'], added: ['54,00'], isShort: true } }
    expect(below([one], one.text)).toEqual(['In English, translated by a model', 'The amount 54,00', 'Only in the text: 45,00 and 4711', 'Only in the translation: 54,00', 'The translation is much shorter than the text, so something is missing in it.'])
  })

  test('the signs of a model that nobody sees are shown, and its tags are text', () => {
    const one = { text: 'Kwota', from: 'pl', pieces: [{ text: 'Kwota', said: 'The <b>amount</b>\u202e' }], differs: SAME }
    const [, said] = below([one], one.text)
    expect(said).toStartWith('The &lt;b&gt;amount&lt;/b&gt;')
    expect(said).not.toContain('\u202e')
  })
})

test('the title of a field and the words of a choice have the translation behind them, and what has none stays', () => {
  const field = { title: 'Zwrot?', description: 'Proszę wybrać.', words: new Map<unknown, string>([['yes', 'Tak'], ['no', 'No']]) } as unknown as FormField
  const said: Record<string, string> = { 'Zwrot?': 'A return?', 'Proszę wybrać.': 'Please choose.', Tak: 'Yes' }
  const all = inLanguage(reading(Object.entries(said).map(([text, one]) => ({ text, from: 'pl', pieces: [{ text, said: one }], differs: SAME }))))
  expect(fieldsInBoth([field], all)).toEqual([{ ...field, title: 'Zwrot? · A return?', description: 'Proszę wybrać. · Please choose.', words: new Map([['yes', 'Tak · Yes'], ['no', 'No']]) }] as never)
  expect(fieldsInBoth([field], null)).toEqual([field])
})
