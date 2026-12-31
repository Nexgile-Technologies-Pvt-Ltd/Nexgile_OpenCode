import { expect, test } from 'bun:test'
import { asText, draftOf, FIRST_DRAFT, NEW_ALLOWED, NEW_OWN, NEW_TOOL, NEW_TOPIC, openDraft, type PolicyDraft, valueOf } from '../form.ts'
import { FULL } from './drafts.ts'

const valueIn = (draft: PolicyDraft): Record<string, unknown> => {
  const read = valueOf(draft)
  if (!('value' in read)) throw new Error(JSON.stringify(read))
  return read.value
}
const problemsIn = (draft: Partial<PolicyDraft>, isNew = false, taken: string[] = []): string[] => {
  const read = valueOf({ ...FIRST_DRAFT, ...draft }, { isNew, taken: new Set(taken) })
  return 'problems' in read ? Object.keys(read.problems) : []
}

// that the Runtime takes it is a test in the browser (`e2e/guard.e2e.ts`)
test('what is written becomes a policy, and comes back the same', () => {
  const value = valueIn(FULL)
  expect(value).toMatchObject({
    title: 'Shop chat', map: { kept: 'program', minutes: 180 }, perMinute: 600, usdPerDay: '2.50',
    tools: [{ tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask', reason: 'More than 1,000 EUR.' }, { tool: 'send-*', notTo: ['acme.example', '*.acme.example'], then: 'refuse' }, { tool: 'delete', then: 'refuse' }],
  })
  expect((value.tools as object[])[2]).toEqual({ tool: 'delete', then: 'refuse' })
  expect((value.rules as { own: object[] }).own).toEqual([{ name: 'Price list', words: ['secret price', 'rebate 40', 'list B'], pattern: 'P-[0-9]{4}', then: 'refuse' }])
  expect(valueIn(draftOf(value)!)).toEqual(value)
})
test('the first draft is a policy already', () => {
  expect(problemsIn(FIRST_DRAFT)).toEqual([])
})
test('a list that somebody has added and left empty is told, each at its own field', () => {
  expect(problemsIn({ own: [NEW_OWN], topics: [NEW_TOPIC], only: [NEW_ALLOWED], tools: [NEW_TOOL] })).toEqual(
    expect.arrayContaining(['own.0.name', 'own.0.words', 'topics.0.name', 'topics.0.about', 'only.0.name', 'only.0.about', 'tools.0.tool', 'tools.0.value', 'tools.0.than']),
  )
})
test.each([
  [{ tools: [{ ...NEW_TOOL, tool: 'p*y', value: 'a', than: '1' }] }, 'tools.0.tool'], [{ tools: [{ ...NEW_TOOL, tool: 'pay', value: 'a', than: '1,000' }] }, 'tools.0.than'], [{ tools: [{ ...NEW_TOOL, tool: 'pay', when: 'to' as const, than: ' , ' }] }, 'tools.0.than'],
  [{ time: '0' }, 'time'], [{ time: '31', unit: 'days' as const }, 'time'], [{ time: 'x' }, 'time'], [{ perMinute: '1.5' }, 'perMinute'], [{ usdPerDay: 'ten' }, 'usdPerDay'], [{ own: [{ ...NEW_OWN, name: 'A', words: 'x' }] }, 'own.0.words'],
  [{ text: '' }, 'text'], [{ text: '[1]' }, 'text'], [{ text: '{' }, 'text'],
])('%j is not sent: %s', (draft, field) => {
  expect(problemsIn(draft)).toEqual([field])
})
test('a new one has a name that no other has, and a changed one none to give', () => {
  expect(problemsIn({ name: '' }, true)).toEqual(['name'])
  expect(problemsIn({ name: 'Shop Chat' }, true)).toEqual(['name'])
  expect(problemsIn({ name: 'shop' }, true, ['shop'])).toEqual(['name'])
  expect(problemsIn({ name: ' shop ' }, true)).toEqual([])
  expect(problemsIn({ name: '' })).toEqual([])
})
test('one that asks for nothing is not sent', () => {
  const none = draftOf({ tools: [{ tool: 'pay', then: 'note' }] })!
  expect(problemsIn(none)).toEqual([])
  expect(problemsIn({ ...none, tools: [] })).toEqual(['data'])
})
test.each([
  { rules: { data: [{ kinds: ['iban'], places: ['to_model'], then: 'hide' }] } }, { rules: { data: [{ kinds: ['iban'], then: 'hide' }, { kinds: ['iban'], then: 'note' }] } }, { rules: { data: [{ kinds: ['new_kind'], then: 'hide' }] } },
  { rules: { only_topics: { topics: [{ name: 'A', about: 'Chairs', examples: ['One'] }] } } }, { rules: { only_topics: { topics: [{ name: 'A', about: 'Chairs' }], says: 'No.' } } }, { rules: { sense: { least: '0.9' } } },
  { rules: { own: [{ name: 'A', words: ['a, b'], then: 'hide' }] } }, { rules: { harm: [{ kinds: ['hate'], places: ['input'], then: 'ask' }] } }, { rules: { orders_wait: true }, newer: true }, { tools: [{ tool: 'a', value: 'b', is: ['x, y'], then: 'ask' }] },
])('%j has no fields for all that it says, so it opens as text and nothing of it is lost', (value) => {
  expect(draftOf(value)).toBeNull()
  expect(valueIn(openDraft(value))).toEqual(value)
})
test('from the fields to the text and back', () => {
  const text = asText({ ...FULL, name: 'shop' })!
  expect(JSON.parse(text.text!)).toEqual(valueIn(FULL))
  const back = asText(text)!
  expect(back).toMatchObject({ name: 'shop', text: null, title: 'Shop chat' })
  expect(valueIn(back)).toEqual(valueIn(FULL))
  expect(asText({ ...FULL, text: '{"rules":' })).toBeNull()
})
