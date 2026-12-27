/** The list of hints as the editor shows it: what stands beside a hint, in which order, and what is written when somebody takes one. */
import { describe, expect, test } from 'bun:test'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { About, Hint, HintType } from '@nexgile/agent-spec/hints'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { detailOf, explainAtCursor, resultOf, TYPE_WORDS } from '../editor-hints'
import { wordsOfEditor } from '../editor-words'

const words = wordsOfEditor(((key: string) => (en as Record<string, string>)[key]) as never)
const stateOf = (doc: string, extensions = EditorState.phrases.of(words)) => EditorState.create({ doc, selection: { anchor: doc.length }, extensions })
const field = (label: string, more: Partial<Hint> = {}): Hint => ({ label, kind: 'field', insert: `${label}: `, ...more })
const shown = (hints: Hint[], doc = 'k', isAsked = false) => resultOf(stateOf(doc), { from: 0, to: doc.length, hints }, isAsked)

describe('beside a hint', () => {
  test('what is needed, what it is, and what may be missing, in the words of the page', () => {
    const state = stateOf('')
    expect(detailOf(state, field('kind', { type: 'text', isRequired: true }))).toBe(`${en['studio.code.hints.needed']} · ${en['studio.code.hints.type.text']}`)
    expect(detailOf(state, { label: 'steps.a.output.b', kind: 'reference', type: 'money', isOptional: true })).toBe(`${en['studio.code.hints.type.money']} · ${en['studio.code.hints.mayBeMissing']}`)
    // The title says more than the type, and something of any type says nothing
    expect(detailOf(state, { label: 'round', kind: 'function', title: 'round(number, places)', type: 'decimal' })).toBe('round(number, places)')
    expect(detailOf(state, { label: 'x', kind: 'reference', type: 'any' })).toBe('')
  })
  test('each type has its word', () => {
    for (const word of Object.values(TYPE_WORDS)) expect(words[word]).toBeString()
    const types: Exclude<HintType, 'any'>[] = ['text', 'whole', 'decimal', 'money', 'date', 'time', 'boolean', 'list', 'group']
    expect(Object.keys(TYPE_WORDS).sort()).toEqual([...types].sort())
  })
})

describe('the list', () => {
  test('keeps its order, with what fits best and what is needed before the others', () => {
    const { options } = shown([field('z', { isRequired: true }), field('a'), { label: 'b', kind: 'reference', isBest: true }])!
    expect(options.map(({ label, sortText, boost }) => [label, sortText, boost])).toEqual([['z', '000000', 10], ['a', '000001', 0], ['b', '000002', 20]])
  })
  test('that nobody asked for does not offer what begins in the next line, until there is a letter', () => {
    const nested = field('steps', { insert: '\n  steps:\n    - ' })
    expect(shown([nested], '')).toBeNull()
    expect(shown([nested, { label: 'stop', kind: 'value' }], '')!.options.map(({ label }) => label)).toEqual(['stop'])
    expect(shown([nested], '', true)!.options).toHaveLength(1)
    expect(shown([nested], 's')!.options).toHaveLength(1)
  })
  test('is asked for again behind a colon of a field, and stays for the characters of a name', () => {
    const fits = (hints: Hint[], text: string) => (shown(hints)!.validFor as RegExp).test(text)
    expect([fits([field('kind')], 'ki'), fits([field('kind')], 'kind:'), fits([field('kind')], '')]).toEqual([true, false, true])
    const name: Hint = { label: 'read:get-invoice', kind: 'name' }
    expect([fits([name], 'read:get-in'), fits([name], 'Europe/Ber'), fits([name], 'a b')]).toEqual([true, true, false])
  })
})

describe('what a word means, for whoever pressed for it', () => {
  const said = async (about: About | null | undefined) => {
    const asked: boolean[] = []
    const heard: string[] = []
    const view = { state: stateOf('kind'), dispatch: ({ effects }: TransactionSpec) => { for (const effect of [effects].flat()) if (effect!.is(EditorView.announce)) heard.push(effect.value) } }
    explainAtCursor(() => ({ hintsAt: () => Promise.resolve(null), aboutAt: (_, __, isAsked) => { asked.push(isAsked); return Promise.resolve(about) } }))(view as never)
    await Promise.resolve()
    expect(asked).toEqual([true])
    return heard
  }
  test('is said, and that nothing is known is said too', async () => {
    expect(await said({ from: 0, to: 4, title: 'kind', about: 'What it does.' })).toEqual(['kind. What it does.'])
    expect(await said(null)).toEqual([en['studio.code.hints.unknown']])
  })
  test('is not called unknown when another question took its place', async () => {
    expect(await said(undefined)).toEqual([])
  })
})
