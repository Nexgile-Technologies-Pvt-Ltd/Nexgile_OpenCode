import { describe, expect, test } from 'bun:test'
import { readExamples } from '../../../scripts/read.ts'
import { APPS } from '../../all/index.ts'
import type { Json } from '../../json.ts'
import { asAsked, filled, inAnswer, textOrNull, withId } from '../common.ts'
import { type RecordKind, wholeKind, writtenFields } from '../fields.ts'
import { NotInAnswer } from '../index.ts'
import { type Way, waysIn, without, type Work, worksOf, wrongIn, wrongWords } from './left-out.ts'

/** Minutes of one core for all systems together, so the largest ones need more than the usual five seconds. */
const LONG = 180_000

describe('No field that an answer leaves out stands as a word in what comes of it', () => {
  for (const app of Object.values(APPS)) test(app.id, async () => {
    const works = worksOf(app, readExamples(app.id))
    expect(works.length).toBeGreaterThan(0)
    const wrong: string[] = []
    for (const work of works) for (const { gone, where, text } of await wrongWords(work)) wrong.push(`${work.name}, without ${gone}: ${where}: ${text.slice(0, 200)}`)
    expect(wrong).toEqual([])
  }, LONG)
})

test('A start that does not hear whose account it is begins nothing: what the account has done itself would begin work that does the same again', async () => {
  const [begun, looked]: [string[], Set<string>] = [[], new Set()]
  for (const app of Object.values(APPS)) {
    const examples = readExamples(app.id)
    const { method, path } = examples.account.request
    for (const { name, steps, does } of worksOf(app, examples).filter(({ name }) => Object.hasOwn(app.starts ?? {}, name.split(',')[0]!))) {
      const all = [...steps, ...(await does(steps)).more]
      const at = all.findIndex(({ request }) => request.method === method && request.path === path)
      if (at < 0) continue
      looked.add(app.id)
      const { error } = await does(all.with(at, { ...all[at]!, answer: Array.isArray(all[at]!.answer) ? [{}] : {} } as (typeof all)[number]))
      if (!(error instanceof TypeError)) begun.push(`${app.id}: ${name}`)
    }
  }
  expect(begun).toEqual([])
  expect(looked.size).toBeGreaterThan(10)
}, LONG)

describe('The looking itself', () => {
  const steps = [{ request: { method: 'GET', path: '/things' }, answer: { things: [{ id: 'a', size: 2 }, { id: 'b' }], about: { at: '2027-03-30T10:00:00Z' } } }] as unknown as Work['steps']
  const doing = (made: (answer: { things: Array<{ id: string; size?: number }>; about: { at: string } }) => unknown): Work => ({
    app: APPS.github!, name: 'made up', steps, does: async ([step]) => ({ said: [['the answer', made(step!.answer as never)]], more: [], error: null }),
  })

  test('it takes away each field, in lists and things as deep as they are', () => {
    const answer = steps[0]!.answer as Json
    expect([...waysIn(answer)].map((way: Way) => way.join('.'))).toEqual(['things', 'things.0.id', 'things.0.size', 'things.1.id', 'about', 'about.at'])
    expect(without(answer, ['things', 0, 'size'])).toEqual({ things: [{ id: 'a' }, { id: 'b' }], about: { at: '2027-03-30T10:00:00Z' } })
    expect(without(answer, ['about', 'at'])).toEqual({ things: [{ id: 'a', size: 2 }, { id: 'b' }], about: {} })
    expect([...waysIn({ rows: [1, 2, 3, 4, 5].map((one) => ({ one })) })].length).toBe(4)
  })
  test('it finds a word in a link, a number that is none, a time that is none and a thing that is written as a text', async () => {
    const found = async (made: Parameters<typeof doing>[0]) => (await wrongWords(doing(made))).map(({ gone, text }) => [gone, text])
    expect(await found(({ things }) => things?.map(({ id }) => `https://box.example/${id}`))).toEqual([['answer 1: things.0.id', 'https://box.example/undefined'], ['answer 1: things.1.id', 'https://box.example/undefined']])
    expect(await found(({ things }) => ({ half: things === undefined ? 0 : things[0]!.size! / 2 }))).toEqual([['answer 1: things.0.size', 'NaN']])
    expect(await found(({ about }) => String(new Date(about?.at ?? 'never')))).toEqual([['answer 1: about', 'Invalid Date'], ['answer 1: about.at', 'Invalid Date']])
    expect(await found(({ things, about }) => ({ text: things === undefined ? `${about as unknown as string}` : '' }))).toEqual([['answer 1: things', '[object Object]']])
    expect(await found(({ things }) => things?.map(({ id }) => ({ id: id ?? null, isLarge: false })))).toEqual([])
  })
  test('"undefined" as the name of a field counts, and a text of the example itself does not', () => {
    expect(wrongIn({ said: [['the answer', { undefined: 1, about: 'This is undefined.', none: null }]], more: [], error: null }).map(({ text }) => text)).toEqual(['undefined', 'This is undefined.'])
    expect(wrongIn({ said: [['a request', '$filter=owner eq null and size ne null'], ['a request', '{"bullet":null}'], ['the answer', 'Nullable, the nullification']], more: [], error: null })).toEqual([])
  })
})

describe('What a function does with a value that is not there', () => {
  test('a text with a hole is no text', () => {
    expect(filled`https://box.example/${'file'}/${17}`).toBe('https://box.example/file/17')
    expect(filled`row ${0} of ${false}`).toBe('row 0 of false')
    for (const none of [undefined, null, '', Number.NaN]) expect(filled`https://box.example/${none}`).toBeNull()
    expect([undefined, null, 0, 17, ''].map(textOrNull)).toEqual([null, null, '0', '17', ''])
  })
  test('what has to be there is named in one sentence', () => {
    expect([inAnswer(0, 'the row'), inAnswer(false, 'the state'), inAnswer('a', 'the number')]).toEqual([0, false, 'a'])
    for (const none of [undefined, null, '', Number.NaN]) expect(() => inAnswer(none, 'the number of the page')).toThrow(new NotInAnswer('the number of the page'))
    expect(() => withId({ name: 'Desk' } as { id?: string; name: string }, 'the number of the desk')).toThrow('The answer comes without the number of the desk.')
    expect(withId({ id: 'a', name: 'Desk' }, 'the number of the desk')).toEqual({ id: 'a', name: 'Desk' })
  })
  test('what was asked by its number has this number', () => {
    expect(asAsked({ name: 'Desk' } as { id?: string; name: string }, 'a')).toEqual({ id: 'a', name: 'Desk' })
    expect(asAsked({ id: 'b' }, 'a')).toEqual({ id: 'b' })
  })
  test('a field without a name and a choice without a value are left out, and what has no title is called by its name', () => {
    const half = { kind: 'ticket', fields: [{ title: 'Nameless', type: 'text' }, { name: 'Reason', type: 'choice', choices: [{ title: 'Nothing' }, { value: 'Broken' }] }] } as unknown as RecordKind
    expect(wholeKind('ticket', half)).toEqual({ kind: 'ticket', title: 'ticket', fields: [{ name: 'Reason', title: 'Reason', type: 'choice', choices: [{ value: 'Broken', title: 'Broken' }] }] })
    expect(wholeKind('ticket', null)).toBeNull()
    expect(() => writtenFields(half, { Colour: 'red' }, { isNew: false })).toThrow('"ticket" has no field "Colour", or the account may not see it.')
    expect(() => writtenFields(half, { Reason: 'Late' }, { isNew: false })).toThrow('"Reason" has to be one of "Broken".')
    expect(writtenFields(half, { Reason: 'Broken' }, { isNew: true })).toEqual({ Reason: 'Broken' })
  })
})
