/** EVR-5: the tool that translates (scripts/i18n), with a model that is made up. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { hashOf, itemsOf, MadeFrom, type Messages } from '../../packages/shared/src/i18n/translation-items'
import { checkLanguage } from '../check-translations'
import { askJson, Usage } from '../i18n/model'
import { rulesFor, translate, type Around, type Options } from '../i18n/translate'

const ENGLISH: Messages = { 'a.save': 'Save', 'a.hint': 'Press Save to keep {{name}}.', 'a.files_one': 'One file', 'a.files_other': '{{count}} files' }
const GERMAN: Record<string, unknown> = { 'a.save': 'Sichern', 'a.hint': 'Drücke Sichern, um {{name}} zu behalten.', 'a.files': { one: 'Eine Datei', other: '{{count}} Dateien' } }
const OPTIONS: Options = { model: 'deepseek-flash', lookWith: 'deepseek-flash', limit: Infinity, keys: /(?:)/, again: false, dryRun: false, secondLook: false }

interface Question { labels?: Messages; texts: Record<string, { key: string; en: unknown; is?: unknown; before?: unknown; wrong?: string; forms?: string[] }> }
/** `answers` gives the answer for a key; `look` for the second look. */
function made(start: Messages, answers: (key: string, one: Question['texts'][string]) => unknown, look: (key: string) => unknown = () => undefined) {
  const files = { messages: { ...start }, asked: [] as Question[], looked: [] as Question[], lines: [] as string[] }
  const around: Around = {
    readLocale: () => ({ ...files.messages }),
    writeLocale: (_language, messages) => { files.messages = { ...messages } },
    writeMadeFrom: () => {},
    say: (line) => { files.lines.push(line) },
    askJson: async (_model, system, user) => {
      const question = JSON.parse(user) as Question
      const isLook = system.includes('Another translator')
      ;(isLook ? files.looked : files.asked).push(question)
      return Object.fromEntries(Object.entries(question.texts).map(([at, one]) => [at, isLook ? look(one.key) : answers(one.key, one)]).filter(([, text]) => text !== undefined))
    },
  }
  return { files, around }
}
const items = (english: Messages) => itemsOf(english, Object.keys(english))

describe('translating', () => {
  it('gives every text its translation, names the labels to the sentences, and reads all of it once more', async () => {
    const { files, around } = made({}, (key) => GERMAN[key])
    const madeFrom = new MadeFrom({})
    expect(await translate('de', items(ENGLISH), madeFrom, OPTIONS, around)).toBe(0)
    expect(files.messages).toEqual({ 'a.save': 'Sichern', 'a.hint': 'Drücke Sichern, um {{name}} zu behalten.', 'a.files_one': 'Eine Datei', 'a.files_other': '{{count}} Dateien' })
    expect(files.asked.map((question) => Object.values(question.texts).map((one) => one.key))).toEqual([['a.save'], ['a.files', 'a.hint']])
    expect(files.asked[1]!.labels).toEqual({ Save: 'Sichern' })
    expect(Object.values(files.asked[1]!.texts)[0]).toMatchObject({ forms: ['one', 'other'], en: { one: 'One file' } })
    expect(Object.values(files.looked[0]!.texts).map((one) => one.key)).toEqual(['a.files', 'a.hint', 'a.save'])
    expect(checkLanguage('de', ENGLISH, files.messages, madeFrom, Object.keys(ENGLISH))).toEqual({ mistakes: [], missing: 0, changed: 0, texts: 3 })
    // nothing is left to do, and nobody is asked again
    const before = files.asked.length
    await translate('de', items(ENGLISH), madeFrom, OPTIONS, around)
    expect(files.asked.length).toBe(before)
  })

  it('asks again for a name that leaves out the words on its button, also when nothing else is to do, and says which ones somebody has to write', async () => {
    const english: Messages = { 'b.end': 'End', 'b.endOf': 'End: {{name}}', 'b.stop': 'Stop', 'b.stopOf': 'Stop: {{name}}' }
    const names = new Map([['b.endOf', new Set(['b.end'])], ['b.stopOf', new Set(['b.stop'])]])
    const start = { 'b.end': 'Beenden', 'b.endOf': 'Ende: {{name}}', 'b.stop': 'Stoppen', 'b.stopOf': 'Halt: {{name}}' }
    const { files, around } = made(start, (key) => (key === 'b.endOf' ? 'Beenden: {{name}}' : 'Anhalten: {{name}}'))
    const madeFrom = new MadeFrom({})
    for (const item of items(english)) madeFrom.set('de', item.key, hashOf(item))
    await translate('de', items(english), madeFrom, OPTIONS, { ...around, names })
    expect(files.messages['b.endOf']).toBe('Beenden: {{name}}')
    const asked = files.asked.map((question) => Object.values(question.texts).map(({ key, before, wrong }) => [key, before, wrong]))
    expect(asked[0]).toEqual([['b.endOf', 'Ende: {{name}}', expect.stringContaining('"Beenden"')], ['b.stopOf', 'Halt: {{name}}', expect.stringContaining('"Stoppen"')]])
    expect(asked.length).toBe(3)
    expect(files.lines.filter((line) => line.includes('write by hand'))).toEqual([expect.stringContaining('b.stopOf')])
  })

  it('sends a wrong text back with the reason, and leaves it in English after three tries', async () => {
    const { files, around } = made({}, (key) => (key === 'a.hint' ? 'Drücke Sichern.' : GERMAN[key]))
    const madeFrom = new MadeFrom({})
    expect(await translate('de', items(ENGLISH), madeFrom, OPTIONS, around)).toBe(1)
    const hints = files.asked.flatMap((question) => Object.values(question.texts)).filter((one) => one.key === 'a.hint')
    expect(hints.length).toBe(3)
    expect(hints[1]!.wrong).toContain('{{name}}')
    expect(files.messages['a.hint']).toBeUndefined()
    expect(madeFrom.get('de', 'a.hint')).toBeNull()
    expect(checkLanguage('de', ENGLISH, files.messages, madeFrom, Object.keys(ENGLISH))).toMatchObject({ mistakes: [], missing: 1 })

    // a person writes it, and it stays as they wrote it
    files.messages['a.hint'] = 'Sichern behält {{name}}.'
    files.asked.length = 0
    expect(checkLanguage('de', ENGLISH, files.messages, madeFrom, Object.keys(ENGLISH))).toEqual({ mistakes: [], missing: 0, changed: 0, texts: 3 })
    expect(checkLanguage('de', ENGLISH, { ...files.messages, 'a.hint': 'Sichern behält alles.' }, madeFrom, Object.keys(ENGLISH)).mistakes.length).toBe(1)
    expect(await translate('de', items(ENGLISH), madeFrom, OPTIONS, around)).toBe(0)
    expect([files.asked, files.messages['a.hint']]).toEqual([[], 'Sichern behält {{name}}.'])
  })

  it('translates a changed text again with the old one as a help, keeps what somebody wrote by hand, and removes what English no longer has', async () => {
    const { files, around } = made({}, (key) => GERMAN[key])
    const madeFrom = new MadeFrom({})
    await translate('de', items(ENGLISH), madeFrom, OPTIONS, around)
    files.messages['a.files_one'] = 'Genau eine Datei'
    files.asked.length = 0
    const { 'a.save': _, ...rest } = ENGLISH
    await translate('de', items({ ...rest, 'a.hint': 'Press Save to keep {{name}} now.' }), madeFrom, OPTIONS, around)
    expect(files.asked.flatMap((question) => Object.values(question.texts))).toMatchObject([{ key: 'a.hint', before: GERMAN['a.hint'] }])
    expect(files.messages['a.files_one']).toBe('Genau eine Datei')
    expect('a.save' in files.messages).toBe(false)
  })

  it('takes a repair of the second look only when it passes the check', async () => {
    const { files, around } = made({}, (key) => GERMAN[key], (key) => (key === 'a.save' ? 'Speichern' : key === 'a.hint' ? 'Ohne die Variable.' : undefined))
    await translate('de', items(ENGLISH), new MadeFrom({}), OPTIONS, around)
    expect(files.messages['a.save']).toBe('Speichern')
    expect(files.messages['a.hint']).toBe(GERMAN['a.hint'] as string)
  })

  it('only counts in a dry run, and stops at the limit', async () => {
    const { files, around } = made({}, (key) => GERMAN[key])
    expect(await translate('de', items(ENGLISH), new MadeFrom({}), { ...OPTIONS, dryRun: true }, around)).toBe(3)
    expect([files.asked.length, files.messages]).toEqual([0, {}])
    await translate('de', items(ENGLISH), new MadeFrom({}), { ...OPTIONS, limit: 1 }, around)
    expect(Object.keys(files.messages)).toEqual(['a.files_one', 'a.files_other'])
  })

  it('tells the model the language, its terms and what stays', () => {
    const rules = rulesFor('ja')
    for (const word of ['Japanese', 'pull request', 'Cowork', 'variables']) expect(rules).toContain(word)
  })
})

describe('the check', () => {
  it('finds a text that was changed to a wrong one, and says nothing about a text whose English changed', () => {
    const madeFrom = new MadeFrom({})
    const one = items({ a: 'Hello {{name}}' })
    const { around } = made({}, () => 'Hallo {{name}}')
    return translate('de', one, madeFrom, OPTIONS, around).then(() => {
      expect(checkLanguage('de', { a: 'Hello {{name}}' }, { a: 'Hallo' }, madeFrom, ['a']).mistakes[0]).toContain('variables')
      expect(checkLanguage('de', { a: 'Hello {{who}}' }, { a: 'Hallo {{name}}' }, madeFrom, ['a'])).toMatchObject({ mistakes: [], changed: 1 })
      expect(checkLanguage('de', { a: 'Hello {{name}}' }, {}, madeFrom, ['a']).mistakes[0]).toContain('no text')
    })
  })
})

describe('asking the model', () => {
  let before: string | undefined
  beforeEach(() => { before = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = 'made-up' })
  afterEach(() => { if (before === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = before })
  const says = (content: string, status = 200) => new Response(JSON.stringify({ usage: { prompt_tokens: 1000, prompt_cache_hit_tokens: 400, completion_tokens: 100 }, choices: [{ message: { content } }] }), { status })
  const fetches = (answers: Response[]) => { const sent: RequestInit[] = []; return { sent, ask: (async (_url: string, init: RequestInit) => { sent.push(init); return answers.shift()! }) as unknown as typeof fetch } }

  it('counts what it costs', async () => {
    const usage = new Usage()
    expect(await askJson('deepseek-flash', 'rules', 'texts', usage, fetches([says('{"1":"Sichern"}')]).ask)).toEqual({ 1: 'Sichern' })
    expect(usage.dollars).toBeCloseTo((600 * 0.15 + 400 * 0.003 + 100 * 0.6) / 1e6, 10)
  })
  it('asks once more after an answer that is no object', async () => {
    const { ask, sent } = fetches([says('[1'), says('{"1":"Sichern"}')])
    expect(await askJson('deepseek-flash', 'rules', 'texts', new Usage(), ask)).toEqual({ 1: 'Sichern' })
    expect(sent.length).toBe(2)
  })
  it('stops at once when the key or its money is not good, and without a key', async () => {
    const { ask, sent } = fetches([says('', 402), says('{}')])
    await expect(askJson('deepseek-flash', 'rules', 'texts', new Usage(), ask)).rejects.toThrow('402')
    expect(sent.length).toBe(1)
    delete process.env.DEEPSEEK_API_KEY
    await expect(askJson('deepseek-flash', 'rules', 'texts', new Usage(), ask)).rejects.toThrow('DEEPSEEK_API_KEY')
  })
})
