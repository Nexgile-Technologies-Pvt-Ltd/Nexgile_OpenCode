import { describe, expect, test } from 'bun:test'
import type { HeldSentence, HeldSource } from '../../contracts/index.ts'
import { signedAgain, type Source, Sources, withSigns } from '../sources.ts'

const page = (n: number, version = '1'): Source => ({ title: `Page ${n}`, tool: 'read:find-rules', receipt: `seen-${n}-${version}`, document: { page: `rules/${n}`, version, address: `https://docs.acme.test/${n}`, changedAt: null } })
const invoice = (n: number): Source => ({ title: `Invoice ${n}`, tool: 'read:get-invoice', receipt: `seen-${n}` })
const withAll = () => new Sources([invoice(1), invoice(2), page(3), page(4)])

describe('the signs of sources in an answer', () => {
  test('get numbers of their own, in the order in which the answer names them', () => {
    const { text, sources } = withAll().read('Refunds take 14 days [source 3]. A-2 is paid [source 2], as the rules say [source 3].')
    expect(text).toBe('Refunds take 14 days [source 1]. A-2 is paid [source 2], as the rules say [source 1].')
    expect(sources).toEqual([{ number: 1, ...page(3) }, { number: 2, ...invoice(2) }])
  })

  test('that stand for nothing go out of the answer, and so do those that the model made up', () => {
    expect(withAll().read('It is so [source 5]. And so [source 0], [source 999999] and [source 1].')).toEqual({ text: 'It is so. And so, and [source 1].', sources: [{ number: 1, ...invoice(1) }] })
    expect(new Sources().read('Paid [source 1].')).toEqual({ text: 'Paid.', sources: [] })
  })

  for (const [written, expected] of [
    ['[Source 1]', '[source 1]'],
    ['[sources 1, 2]', '[source 1][source 2]'],
    ['[sources 1 and 2]', '[source 1][source 2]'],
    ['[source 1; source 2]', '[source 1][source 2]'],
    ['[source 1, source 2 and source 3]', '[source 1][source 2][source 3]'],
    ['[Sources 1 und 2]', '[source 1][source 2]'],
    ['[source 1, 1, 77]', '[source 1]'],
    // no signs, so they stay as they are
    ['[1]', '[1]'],
    ['[source code]', '[source code]'],
    ['[source 1a]', '[source 1a]'],
    ['source 1', 'source 1'],
    ['[source 1](https://acme.test)', '[source 1](https://acme.test)'],
  ] as const) {
    test(`${written} is read as ${expected}`, () => expect(withAll().read(`So it is ${written}.`).text).toBe(`So it is ${expected}.`))
  }

  test('are read in the time that the length allows, whatever stands there', () => {
    const begun = performance.now()
    for (const bad of ['[source 1, ', '[source ', '[source 1 and ', '[sources 1,,,,', ' \t[source']) withAll().read(bad.repeat(20_000))
    expect(performance.now() - begun).toBeLessThan(1_000)
  })
})

describe('the same source', () => {
  test('has one sign: the same version of a document from two searches, and the same reading', () => {
    const all = new Sources()
    expect([all.add(page(1)), all.add({ ...page(1), receipt: 'seen-later' }), all.add(page(1, '2')), all.add(invoice(1)), all.add(invoice(1)), all.add(invoice(2))]).toEqual([1, 1, 2, 3, 3, 4])
  })

  test('knows every place that was read in it, the first ones first, each once, and no more than whoever opens it needs', () => {
    const at = (receipt: string, places?: string[]): Source => ({ ...page(1), receipt, document: { ...page(1).document!, ...(places && { places }) } })
    const all = new Sources([at('a', ['Returns', 'Page 2'])])
    const long = 'x'.repeat(301)
    expect([all.add(at('b', ['Page 2', 'Costs', '', long])), all.add(at('c')), all.add(at('d', []))]).toEqual([1, 1, 1])
    expect(all.all()).toEqual([at('a', ['Returns', 'Page 2', 'Costs'])])
    all.add(at('e', Array.from({ length: 50 }, (_, i) => `Page ${i}`)))
    expect(all.all()[0]!.document!.places).toEqual(['Returns', 'Page 2', 'Costs', 'Page 0', 'Page 1', 'Page 3', 'Page 4', 'Page 5', 'Page 6', 'Page 7'])

    // the first reading had only the title of it
    const later = new Sources([at('a')])
    later.add(at('b', ['Returns']))
    expect(later.all()).toEqual([at('a', ['Returns'])])
  })

  test('has the sign in the history that it has in the next answer', () => {
    const all = new Sources([invoice(1), page(3)])
    const [first, second] = [all.read('One [source 2].'), all.read('Two [source 1] and three [source 2].')]
    const later = new Sources()
    expect(withSigns(first, later)).toBe('One [source 1].')
    expect(withSigns(second, later)).toBe('Two [source 2] and three [source 1].')
    expect(later.all()).toEqual([page(3), invoice(1)])
    // somebody changed the bytes, or an older program wrote them: no sign stands for something else
    expect(withSigns({ text: 'One [source 7].', sources: [] }, later)).toBe('One.')
  })
})

describe('the signs that a check of the sentences has found', () => {
  const of = ({ title, tool, receipt, document }: Source): HeldSource => ({ kind: 'read', title, tool, receipt, ...(document && { document: { page: document.page, version: document.version, address: document.address } }) })
  const person: HeldSource = { kind: 'person', title: 'What the person wrote', tool: null, receipt: null }
  const read = [of(invoice(1)), of(page(3)), person]
  const passages = read.map((_, source) => ({ source, place: '', quote: 'q', mark: `m-${source}` }))
  /** `is` and `by` for each stretch of the text that is named. */
  const again = (text: string, stretches: Array<[string, HeldSentence['is'], number[]?]>, sources: Array<Source & { number: number }> = []) =>
    signedAgain({ text, sources }, { sentences: stretches.map(([words, is, by = []]) => ({ field: '', start: text.indexOf(words), end: text.indexOf(words) + words.length, is, by, missing: [] })), passages, sources: read }, withAll().all())

  test('stand behind each sentence, numbered in the order of the text', () => {
    const { text, sources, held } = again('The rules say so. It is paid. You wrote it.', [['The rules say so.', 'held', [1]], ['It is paid.', 'held', [0, 1]], ['You wrote it.', 'held', [2]]])
    expect(text).toBe('The rules say so. [source 1] It is paid. [source 2][source 1] You wrote it.')
    expect(sources).toEqual([{ ...page(3), number: 1 }, { ...invoice(1), number: 2 }])
    expect(held.sources.map(({ number }) => number)).toEqual([2, 1, undefined])
    expect(held.sentences.map(({ start, end }) => text.slice(start, end))).toEqual(['The rules say so. [source 1]', 'It is paid. [source 2][source 1]', 'You wrote it.'])
  })

  test('the signs that the model wrote go where no source says the sentence, and stay where nobody has looked', () => {
    const own = [{ ...invoice(2), number: 1 }, { ...page(4), number: 2 }]
    expect(again('It is paid [source 1]. It comes soon [source 2].', [['It is paid [source 1].', 'none'], ['It comes soon [source 2].', 'unknown']], own)).toMatchObject({ text: 'It is paid. It comes soon [source 1].', sources: [{ ...page(4), number: 1 }] })
  })

  test('between the sentences, in a list and in a table', () => {
    expect(again('- It is paid.\n- The rules say so.', [['It is paid.', 'held', [0]], ['The rules say so.', 'held', [1]]]).text).toBe('- It is paid. [source 1]\n- The rules say so. [source 2]')
    expect(again('| a | b |\n| --- | --- |\n| Lamp | paid |', [['Lamp | paid |', 'held', [0]]]).text).toBe('| a | b |\n| --- | --- |\n| Lamp | paid [source 1] |')
  })

  test('nothing was found, and nothing was written: the text stays as it is', () => {
    expect(again('Hello!', [['Hello!', 'nothing']])).toMatchObject({ text: 'Hello!', sources: [] })
  })
})
