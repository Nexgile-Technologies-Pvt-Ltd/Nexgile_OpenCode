import { describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES, type ContentRule, type ContentShape } from '../../contracts/index.ts'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, DEFAULT_HARM_POLICY, harmLevels, type HarmPolicy, keepsFromModels, parseContentPolicy, type Topic } from '../index.ts'

const every = (rule: ContentRule) => Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, rule])) as Record<ContentShape, ContentRule>
const toModel = (rules: Record<ContentShape, ContentRule>): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: rules } })
const OPEN = toModel(every('let_through'))
const topic: Topic = { name: 'Advice', about: 'Which shares to buy', places: ['input'], then: 'refuse' }
const own = (rule: string): ContentPolicy['own'] => parseContentPolicy({ own: [{ name: 'Code names', words: ['Project Falcon'], places: { input: 'hide', from_outside: 'hide', to_model: rule, to_system: 'hide' } }] }).own

describe('whether an area keeps something from its models', () => {
  test('without settings it does: the number of an account is hidden', () => expect(keepsFromModels(DEFAULT_CONTENT_POLICY)).toBe(true))
  test('one that lets everything through does not, also when it notes it', () => expect([OPEN, toModel(every('note'))].map(keepsFromModels)).toEqual([false, false]))
  test.each([...CONTENT_SHAPES])('one kind is enough: %s', (kind) => {
    expect(keepsFromModels(toModel({ ...every('let_through'), [kind]: 'hide' }))).toBe(true)
    expect(keepsFromModels(toModel({ ...every('note'), [kind]: 'refuse' }))).toBe(true)
  })
  test('a word of its own is enough', () => {
    expect(keepsFromModels({ ...OPEN, own: own('hide') })).toBe(true)
    expect(keepsFromModels({ ...OPEN, own: own('note') })).toBe(false)
  })
  test('a subject counts when it is looked for on the way to a model', () => {
    expect(keepsFromModels({ ...OPEN, topics: [topic] })).toBe(false)
    expect(keepsFromModels({ ...OPEN, topics: [topic, { ...topic, places: ['to_model'] }] })).toBe(true)
  })
  test('a text that can hurt people counts when a person has to look at it first, or when it is refused', () => {
    const harm = (place: 'to_model' | 'input', rule: Parameters<typeof harmLevels>[0]): HarmPolicy => ({ ...DEFAULT_HARM_POLICY, places: { ...DEFAULT_HARM_POLICY.places, [place]: { ...DEFAULT_HARM_POLICY.places[place], hate: harmLevels(rule) } } })
    expect([DEFAULT_HARM_POLICY, harm('input', 'refuse'), harm('to_model', 'note'), harm('to_model', { high: 'refuse' }), harm('to_model', 'ask')].map((one) => keepsFromModels({ ...OPEN, harm: one }))).toEqual([false, false, false, true, true])
  })
})
