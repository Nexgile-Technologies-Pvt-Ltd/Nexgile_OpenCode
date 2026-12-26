/** SCP-10: Variants and values of one rule: the form that a document makes, and the document that a form makes. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { decideSuggestion, suggestionsIn } from '@nexgile/spec-editor/suggestions'
import { hasVariantMarks, variantView } from '@nexgile/spec-model/variant-view'
import { faultsOf, freePlaces, newTypedValue, newValue, newValueRow, ruleAt, saysItsNumber, withTypedPlaces, writeRule, type RuleForm } from '../rule-model'
import { COUNTRIES, EDITIONS, markdownOf, RETURNS, stateAt } from './fixtures'

const readyAt = (state: EditorState, variants = COUNTRIES) => {
  const at = ruleAt(state, 'requirements', variants)
  if (at.status !== 'ready') throw new Error(at.status)
  return at
}
/** The document after the form of the rule at the caret was changed and saved. */
function written(state: EditorState, change: (form: RuleForm, at: ReturnType<typeof readyAt>) => RuleForm, { variants = COUNTRIES, suggestion }: { variants?: typeof COUNTRIES; suggestion?: string } = {}): EditorState | null {
  const at = readyAt(state, variants)
  const form = change(at.form, at)
  expect(faultsOf(form, at.rules, at.rule, variants)).toEqual([])
  const tr = writeRule(state, 'requirements', at.rules, at.rule, form, variants, { language: 'en', ...(suggestion ? { suggestion } : {}) })
  return tr && state.apply(tr)
}
const viewOf = (markdown: string, codes: string[], variants = COUNTRIES) => variantView(markdown, 'requirements', variants, codes, { language: 'en' })!

describe('the form of a rule', () => {
  test('says what its lines say; codes of one line are a row each', () => {
    const { form, rule } = readyAt(stateAt(RETURNS, 'answer'))
    expect(rule.unit.id).toBe('1.2')
    expect(form.mark).toEqual({ kind: 'not', codes: ['CH'] })
    expect(form.values.map((v) => [v.name, v.base, v.rows.map((r) => [...r.codes, r.text])])).toEqual([['Hours to answer', '24', [['DE', '12'], ['AT', '12']]]])
  })
  test('offers the numbers of the rule, and first the words that are selected', () => {
    expect(readyAt(stateAt(RETURNS, 'customer asks')).places.map((p) => p.text)).toEqual(['14', '5'])
    expect(readyAt(stateAt(RETURNS, '14 days', { selected: true })).places.map((p) => p.text)).toEqual(['14 days', '5'])
    // the number of a requirement is its name, and the others in its heading are its words
    const titled = RETURNS.replace('Requirement 1: Send back', 'Requirement 1: Send 1 thing back in 14 days')
    const heading = readyAt(stateAt(titled, 'thing back'))
    expect([heading.places.map((p) => p.text), saysItsNumber(heading.rule)]).toEqual([['1', '14'], true])
    expect(saysItsNumber(readyAt(stateAt(RETURNS, 'customer asks')).rule)).toBe(false)
    // the numbers of its lines are values already
    expect(readyAt(stateAt(RETURNS, 'answer')).places).toEqual([])
  })
  test('in Chinese, where nothing stands between a number and the words beside it', () => {
    const chinese = RETURNS.replace('take goods back within 14 days for 5 EUR', '在收货后14天内接受退货，运费不超过12.50元；单号SF100和A2不变')
    expect(readyAt(stateAt(chinese, 'customer asks')).places.map((p) => p.text)).toEqual(['14', '12.50'])
  })
  test('a name in the text that nobody gave a value for asks for one', () => {
    const { form } = readyAt(stateAt(RETURNS.replace('   _Value: Hours to answer: 24; DE, AT: 12_\n', ''), 'answer'))
    expect(form.values.map((v) => [v.name, v.base, v.old])).toEqual([['Hours to answer', '', null]])
  })
  test('a heading, and the words of a user story, are the whole requirement; an empty document has no rule', () => {
    expect(['Send back', 'I want to send'].map((words) => readyAt(stateAt(RETURNS, words)).rule.unit.id)).toEqual(['1', '1'])
    const state = written(stateAt(RETURNS, 'I want to send'), (form) => ({ ...form, mark: { kind: 'only', codes: ['DE'] } }))!
    expect(viewOf(markdownOf(state), ['FR']).markdown).not.toContain('receipt')
    expect(viewOf(markdownOf(state), ['DE']).markdown).toContain('receipt')
    const schema = specSchema('requirements')
    expect(ruleAt(EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown('', 'requirements').doc) }), 'requirements', COUNTRIES).status).toBe('none')
  })
})

describe('the document that a form makes', () => {
  const makeDays = (form: RuleForm, at: ReturnType<typeof readyAt>): RuleForm => ({ ...form, values: [{ ...newValue(at.places[0]!), name: 'Days to return', rows: [newValueRow(['DE'], '30'), newValueRow(['AT'], '30')] }] })

  test('a number becomes a value: its name in the text, and the values under the rule', () => {
    const markdown = markdownOf(written(stateAt(RETURNS, 'customer asks'), makeDays)!)
    expect(markdown).toContain('take goods back within {Days to return} days for 5 EUR\n')
    expect(markdown).toMatch(/_Value: Days to return: 14; DE, AT: 30_/)
    expect(['DE', 'AT', 'FR', 'CH'].map((code) => /within (\d+) days/.exec(viewOf(markdown, [code]).markdown)?.[1])).toEqual(['30', '30', '14', '14'])
    // everything else is as it was
    expect(markdown.split('\n').filter((line) => !line.includes('Days to return')).join('\n').trimEnd()).toBe(RETURNS.split('\n').filter((line) => !line.includes('14 days')).join('\n').trimEnd())
  })
  test('words that were typed take their place in the rule, as whole words and wherever it says them', () => {
    const twice = RETURNS.replace('take goods back within 14 days for 5 EUR', 'refuse goods after two weeks (14+ days) and say "two weeks"')
    const state = stateAt(twice, 'customer asks')
    const { form, rule } = readyAt(state)
    const typed = (base: string) => withTypedPlaces({ ...form, values: [{ ...newTypedValue(), name: 'Time', base, rows: [newValueRow(['DE'], 'a month')] }] }, rule).values[0]!
    expect([typed('two weeks').place?.around, typed('two weeks').also.map((p) => p.around)]).toEqual(['goods after two weeks (14+ days)', ['say "two weeks"']])
    // not in the middle of a word, not in the mark of a rule, and signs are signs
    expect(['two week', 'refund', '', 'Two weeks', '14.'].map((base) => typed(base).place)).toEqual([null, null, null, null, null])
    expect(typed('(14+ days)').place?.text).toBe('(14+ days)')
    const markdown = markdownOf(written(state, (f) => withTypedPlaces({ ...f, values: [{ ...newTypedValue(), name: 'Time', base: 'two weeks', rows: [newValueRow(['DE'], 'a month')] }] }, rule))!)
    expect(markdown).toContain('refuse goods after {Time} (14+ days) and say "{Time}"')
    expect(viewOf(markdown, ['DE']).markdown).toContain('refuse goods after a month (14+ days) and say "a month"')
    // a place that somebody unticked stays unticked while the words are the same, and other words are looked for again
    const one = { ...typed('two weeks'), also: [] }
    expect(withTypedPlaces({ ...form, values: [one] }, rule).values[0]!.also).toEqual([])
    expect(withTypedPlaces({ ...form, values: [{ ...one, base: '14' }] }, rule).values[0]!.place?.text).toBe('14')
    // a number that another value has is taken
    const both = withTypedPlaces({ ...form, values: [{ ...typed('14'), name: 'A' }, { ...newTypedValue(), name: 'B', base: '14' }] }, rule)
    expect(both.values.map((v) => v.place?.text ?? null)).toEqual(['14', null])
  })
  test('words of a Chinese sentence are found without spaces around them', () => {
    const { form, rule } = readyAt(stateAt(RETURNS.replace('take goods back within 14 days for 5 EUR', '提示“该用户已经存在”，VIP用户可以调用API接口'), 'customer asks'))
    const typed = (base: string) => withTypedPlaces({ ...form, values: [{ ...newTypedValue(), name: '称呼', base, rows: [newValueRow(['DE'], '会员')] }] }, rule).values[0]!
    expect([typed('用户').place?.text, typed('用户').also.length]).toEqual(['用户', 1])
    expect(['API', 'AP', 'VIP', '用戶'].map((base) => typed(base).place?.text ?? null)).toEqual(['API', null, 'VIP', null])
  })
  test('a number that the rule says twice is one value in both places, or in one of them', () => {
    const twice = RETURNS.replace('take goods back within 14 days for 5 EUR', 'refuse more than 14 days with "at most 14 days", for 5 EUR')
    const state = stateAt(twice, 'customer asks')
    const { places } = readyAt(state)
    expect(places.map((p) => p.around)).toEqual(['more than 14 days with', '"at most 14 days", for', 'days", for 5 EUR'])
    const days = (also: typeof places) => (form: RuleForm): RuleForm => ({ ...form, values: [{ ...newValue(places[0]!, 'Days', also), rows: [newValueRow(['DE'], '30')] }] })
    expect(freePlaces(places, [newValue(places[0]!, '', [places[1]!])])).toEqual([places[2]!])
    const both = markdownOf(written(state, days([places[1]!]))!)
    expect(both).toContain('refuse more than {Days} days with "at most {Days} days"')
    expect(viewOf(both, ['DE']).markdown).toContain('refuse more than 30 days with "at most 30 days"')
    expect(markdownOf(written(state, days([]))!)).toContain('refuse more than {Days} days with "at most 14 days"')
    // rejected, a suggestion for both leaves the text as it was
    const id = '01a2273d-97a2-7000-9e62-918f72541c92'
    const suggested = written(state, days([places[1]!]), { suggestion: id })!
    const decided = (decision: 'accept' | 'reject') => {
      const tr = suggested.tr
      expect(decideSuggestion(tr, id, decision)).toBe(true)
      return markdownOf(suggested.apply(tr))
    }
    expect(decided('reject')).toBe(markdownOf(state))
    expect(decided('accept')).toBe(both)
  })
  test('for some only, for all but some, and for all again', () => {
    const only = written(stateAt(RETURNS, 'receipt'), (form) => ({ ...form, mark: { kind: 'only', codes: ['DE', 'AT'] } }))!
    expect(markdownOf(only)).toContain('send a receipt\n   _Variants: DE, AT_')
    expect(viewOf(markdownOf(only), ['FR']).markdown).not.toContain('receipt')
    const all = written(stateAt(markdownOf(only), 'receipt'), (form) => ({ ...form, mark: { kind: 'all', codes: ['DE', 'AT'] } }))!
    expect(markdownOf(all)).toBe(markdownOf(stateAt(RETURNS, 'receipt')))
  })
  test('a form nobody changed changes nothing, however the line was written', () => {
    expect(written(stateAt(RETURNS, 'answer'), (form) => form)).toBeNull()
    expect(written(stateAt(RETURNS.replace('24; DE, AT: 12', '24;AT :12;  DE: 12'), 'answer'), (form) => form)).toBeNull()
  })
  test('a value that goes leaves what holds for all in the text', () => {
    const state = written(stateAt(RETURNS, 'answer'), (form) => ({ mark: { kind: 'all', codes: [] }, values: [], removed: [form.values[0]!.old!] }))!
    expect(markdownOf(state)).toContain('2. THE shop SHALL answer within 24 hours\n3.')
    expect(hasVariantMarks(markdownOf(state))).toBe(false)
  })
  test('a rule that is only suggested waits, and no rule above it is taken in its place', () => {
    const state = stateAt(RETURNS, 'answer')
    const { $from } = state.selection
    const block = $from.node(1)
    const suggested = state.apply(state.tr.setNodeMarkup($from.before(1), undefined, { ...block.attrs, suggestion: 'insert:01a2273d-97a2-7000-9e62-918f72541c91' }))
    expect(ruleAt(suggested, 'requirements', COUNTRIES)).toEqual({ status: 'waiting', rule: null })
  })
  test('in Suggesting it is one suggestion: rejected, the document is as before; accepted, as if it was written', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c90'
    const before = stateAt(RETURNS, 'customer asks')
    const suggested = written(before, makeDays, { suggestion: id })!
    expect([...suggestionsIn(suggested.doc).keys()]).toEqual([id])
    // while it waits, nobody writes over it
    expect(ruleAt(suggested, 'requirements', COUNTRIES).status).toBe('waiting')
    const decided = (how: 'accept' | 'reject') => {
      const tr = suggested.tr
      decideSuggestion(tr, id, how)
      return markdownOf(suggested.apply(tr))
    }
    expect(decided('reject')).toBe(markdownOf(before))
    expect(decided('accept')).toBe(markdownOf(written(before, makeDays)!))
  })
  test('two dimensions: the same number for two countries in one edition is one entry', () => {
    const state = written(stateAt(RETURNS, 'customer asks'), (form, at) => ({ ...form, values: [{ ...newValue(at.places[0]!), name: 'Days', rows: [newValueRow(['DE', 'PRO'], '60'), newValueRow(['AT', 'PRO'], '60'), newValueRow(['DE'], '30')] }] }), { variants: EDITIONS })!
    expect(markdownOf(state)).toContain('_Value: Days: 14; DE, AT, PRO: 60; DE: 30_')
    expect([['DE', 'PRO'], ['DE', 'STD'], ['AT', 'STD']].map((codes) => /within (\d+) days/.exec(viewOf(markdownOf(state), codes, EDITIONS).markdown)?.[1])).toEqual(['60', '30', '14'])
  })
  test('two dimensions: a code that the project lost stays with the one beside it', () => {
    const rowsOf = (line: string) => readyAt(stateAt(RETURNS.replace('24; DE, AT: 12', `24; ${line}`), 'answer'), EDITIONS).form.values[0]!.rows.map((r) => [...r.codes, r.text])
    expect(rowsOf('IT, PRO: 0')).toEqual([['IT', 'PRO', '0']])
    expect(rowsOf('DE, IT: 6')).toEqual([['DE', 'IT', '6']])
    expect(rowsOf('DE, IT, PRO: 0')).toEqual([['DE', 'PRO', '0'], ['IT', 'PRO', '0']])
    expect(rowsOf('IT: 6')).toEqual([['IT', '6']])
    // another value of the rule is changed: this one is still not for everybody with PRO
    const state = written(stateAt(RETURNS.replace('24; DE, AT: 12', '24; AT: 12; IT, PRO: 0'), 'answer'), (form) => ({ ...form, values: form.values.map((v) => ({ ...v, base: '48' })) }), { variants: EDITIONS })!
    expect(/within (\d+) hours/.exec(viewOf(markdownOf(state), ['DE', 'PRO'], EDITIONS).markdown)?.[1]).toBe('48')
    expect(viewOf(markdownOf(state), ['DE', 'PRO'], EDITIONS).unknown).toEqual(['IT'])
  })
})

describe('what keeps a form from being written', () => {
  const faults = (change: (form: RuleForm, at: ReturnType<typeof readyAt>) => RuleForm, words = 'customer asks') => {
    const at = readyAt(stateAt(RETURNS, words))
    const form = change(at.form, at)
    return faultsOf(form, at.rules, at.rule, COUNTRIES).map((f) => [f.field.replace(/\d+$/, ''), f.key.split('.').at(-1)])
  }
  const withValue = (patch: Partial<ReturnType<typeof newValue>>) => faults((form, at) => ({ ...form, values: [{ ...newValue(at.places[0]!), name: 'Days', rows: [], ...patch }] }))
  test('each field has its sentence', () => {
    expect(faults((form) => ({ ...form, mark: { kind: 'only', codes: [] } }))).toEqual([['mark', 'empty']])
    expect(withValue({})).toEqual([])
    expect(withValue({ name: ' ' })).toEqual([['name', 'nameMissing']])
    expect(withValue({ name: 'Days: all' })).toEqual([['name', 'nameSigns']])
    expect(withValue({ name: 'hours to ANSWER' })).toEqual([['name', 'nameTaken']])
    expect(withValue({ base: '' })).toEqual([['base', 'valueMissing']])
    expect(withValue({ base: 'x'.repeat(5000) })).toEqual([['base', 'tooLong']])
    expect(withValue({ base: '14; DE: 3' })).toEqual([['base', 'valueSigns']])
    expect(withValue({ rows: [newValueRow([], '30')] })).toEqual([['codes', 'whom']])
    expect(withValue({ rows: [newValueRow(['DE'], '')] })).toEqual([['text', 'valueMissing']])
    expect(withValue({ rows: [newValueRow(['DE'], '30'), newValueRow(['de'], '31')] })).toEqual([['codes', 'twice']])
    expect(withValue({ rows: [newValueRow(['DE'], '30; AT: 3')] })).toEqual([['text', 'valueSigns']])
  })
})
