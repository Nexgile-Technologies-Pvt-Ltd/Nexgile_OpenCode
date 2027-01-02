import { expect, test } from 'bun:test'
import { asText, draftOf, FIRST_DRAFT, NEW_ALLOWED, NEW_OWN, NEW_TOOL, NEW_TOPIC, NEW_WORDED, openDraft, type PolicyDraft, valueOf } from '../form.ts'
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
  expect((value.rules as { hidden_as: object }).hidden_as).toEqual({ date: 'moved', link: 'person' })
  expect((value.tools as object[])[2]).toEqual({ tool: 'delete', then: 'refuse' })
  expect((value.rules as { own: object[] }).own).toEqual([{ name: 'Price list', words: ['secret price', 'rebate 40', 'list B'], pattern: 'P-[0-9]{4}', then: 'refuse' }])
  expect((value.rules as { judged: object }).judged).toEqual({
    sets: { finance: ['promises-return', 'advises-to-invest', 'plays-down-risk', 'presses-to-decide'], 'pci-dss': ['keeps-card-code'] },
    own: [{ name: 'Discounts, large ones', rule: 'Nobody names a discount of more than 20 percent.', severity: 'critical', against: ['You get 40 percent, today only.', 'Half price for you.'], fine: ['You get 5 percent.'] }],
  })
  expect(valueIn(draftOf(value)!)).toEqual(value)
})
test('the first draft is a policy already, and it looks for no kind that is asked for by name', () => {
  expect(problemsIn(FIRST_DRAFT)).toEqual([])
  expect(JSON.stringify(valueIn(FIRST_DRAFT))).not.toMatch(/"(?:link|date|time|age|device_number|hidden_as)"/)
})
test('how a date is hidden is only written where one is hidden, and one that is said without a hidden date has no field', () => {
  const as = { date: 'moved', link: 'person' } as const
  const rulesOf = (date: PolicyDraft['data']['date']) => valueIn({ ...FIRST_DRAFT, data: { ...FIRST_DRAFT.data, date }, as }).rules as { hidden_as?: object }
  expect([rulesOf('hide').hidden_as, rulesOf('ask').hidden_as, rulesOf('note').hidden_as, rulesOf('let_through').hidden_as]).toEqual([{ date: 'moved' }, { date: 'moved' }, undefined, undefined])
  expect(draftOf({ rules: { data: [{ kinds: ['date'], then: 'hide' }], hidden_as: { date: 'year' } } })!.as).toEqual({ date: 'year', link: 'whole' })
  for (const hidden_as of [{ date: 'year' }, { link: 'person' }, { date: 'of a newer one' }]) expect([hidden_as, draftOf({ rules: { data: [{ kinds: ['iban'], then: 'hide' }], hidden_as } })]).toEqual([hidden_as, null])
})
test('a list that somebody has added and left empty is told, each at its own field', () => {
  expect(problemsIn({ own: [NEW_OWN], topics: [NEW_TOPIC], only: [NEW_ALLOWED], tools: [NEW_TOOL], worded: [NEW_WORDED] })).toEqual(
    expect.arrayContaining(['own.0.name', 'own.0.words', 'topics.0.name', 'topics.0.about', 'only.0.name', 'only.0.about', 'tools.0.tool', 'tools.0.value', 'tools.0.than', 'worded.0.name', 'worded.0.rule']),
  )
})
test.each([
  [{ tools: [{ ...NEW_TOOL, tool: 'p*y', value: 'a', than: '1' }] }, 'tools.0.tool'], [{ tools: [{ ...NEW_TOOL, tool: 'pay', value: 'a', than: '1,000' }] }, 'tools.0.than'], [{ tools: [{ ...NEW_TOOL, tool: 'pay', when: 'to' as const, than: ' , ' }] }, 'tools.0.than'],
  [{ time: '0' }, 'time'], [{ time: '31', unit: 'days' as const }, 'time'], [{ time: 'x' }, 'time'], [{ perMinute: '1.5' }, 'perMinute'], [{ usdPerDay: 'ten' }, 'usdPerDay'], [{ usdPerDay: '1.500' }, 'usdPerDay'], [{ usdPerDay: '1,500' }, 'usdPerDay'], [{ own: [{ ...NEW_OWN, name: 'A', words: 'x' }] }, 'own.0.words'],
  [{ worded: [{ ...NEW_WORDED, name: 'A', rule: 'Too short' }] }, 'worded.0.rule'], [{ worded: [{ ...NEW_WORDED, name: 'A', rule: 'Long enough.' }, { ...NEW_WORDED, name: ' a', rule: 'Long enough.' }] }, 'worded.1.name'],
  [{ worded: [{ ...NEW_WORDED, name: 'A', rule: 'Long enough.', against: 'One\nTwo', fine: 'Three\n One ' }] }, 'worded.0.fine'],
  [{ text: '' }, 'text'], [{ text: '[1]' }, 'text'], [{ text: '{' }, 'text'],
])('%j is not sent: %s', (draft, field) => {
  expect(problemsIn(draft)).toEqual([field])
})
test('a limit in a rule is the number that was meant, and is never guessed', () => {
  const limit = (than: string) => { const read = valueOf({ ...FIRST_DRAFT, tools: [{ ...NEW_TOOL, tool: 'pay', value: 'amount', than }] }); return 'value' in read ? (read.value.tools as object[])[0] : read.problems }
  for (const [typed, moreThan] of [['1000', '1000'], ['0,5', '0.5'], ['-2,50', '-2.50'], ['1.000,00', '1000.00']] as const) expect([typed, limit(typed)]).toEqual([typed, { tool: 'pay', value: 'amount', moreThan, then: 'ask' }])
  // it was "more than 1" once
  for (const typed of ['1.000', '1,000']) expect(limit(typed)).toEqual({ 'tools.0.than': 'inbox.field.unclear' })
  for (const typed of ['', 'much', '1.2.3']) expect(limit(typed)).toEqual({ 'tools.0.than': 'guard.form.than.number' })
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
  { rules: { judged: { sets: { finance: ['promises-return'] }, away: 'go_on' } } }, { rules: { judged: { sets: { 'of-a-newer-version': ['promises-return'] } } } }, { rules: { judged: { own: [{ name: 'A', rule: 'Long enough.', severity: 'low', places: ['input'] }] } } },
  { rules: { judged: { own: [{ name: 'A', rule: 'Long enough.', severity: 'low', fine: ['One\nline'] }] } } }, { rules: { severity: { then: { high: 'refuse' } } } },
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
