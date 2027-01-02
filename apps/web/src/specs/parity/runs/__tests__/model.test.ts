/** RPL-6: the words of a kind of difference and of a rule, what the form of a rule sends, and the sentence for each refusal. */
import { describe, expect, test } from 'bun:test'
import { AddRunRuleBody, ChangeRunRuleBody, PARITY_RUN_FAULTS, PARITY_RUN_LIMITS, RUN_DIFFERENCE_KINDS, TEST_BUG_LIMITS, type RunRuleWhen } from '@nexgile/platform-client'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { en as say } from '../../../__tests__/fixtures'
import { bugDraft, dayOf, decimalMark, groupWords, isOver, kindName, knownFromNow, patternWords, readRule, ruleForm, ruleOver, runsProblem, shortList, whenWords, type RuleForm } from '../model'
import { group } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => say(key, values)

describe('in words', () => {
  test('a kind of difference: its field and what its rows have in common', () => {
    expect(kindName(group(), t)).toBe('Shipping cost, old 4.90, new 0.00')
    expect(patternWords({ kind: 'pair', old: null, new: '' }, t)).toBe('old no value, new no value')
    expect(patternWords({ kind: 'by', by: '0.01' }, t)).toBe('new is always 0.01 more')
    expect(patternWords({ kind: 'by', by: '-4.9' }, t)).toBe('new is always 4.9 less')
    const said = RUN_DIFFERENCE_KINDS.map((kind) => patternWords({ kind }, t))
    expect(new Set(said).size).toBe(RUN_DIFFERENCE_KINDS.length)
    expect(said.join()).not.toContain('specs.')
  })
  test('who settles a kind without values of its own hears that every later one of it is known too', () => {
    const wide = group({ pattern: { kind: 'larger' } })
    expect(knownFromNow([group(), wide], 'old_wrong', t)).toContain('any number of cases')
    expect(knownFromNow([wide], 'new_wrong', t)).toContain('any number of cases')
    for (const state of [null, 'expected', 'unknown'] as const) expect(knownFromNow([wide], state, t)).toBeNull()
    for (const pattern of [{ kind: 'by', by: '0.01' }, { kind: 'date' }] as const) expect(knownFromNow([group(), group({ pattern })], 'old_wrong', t)).toBeNull()
  })
  test('the groups of cases: all in one, the largest with their numbers, or nothing to say', () => {
    const facts = group().facts!
    expect(groupWords(group(), t)).toBe('all in group AT')
    expect(groupWords(group({ facts: { ...facts, groups: [{ name: 'AT', rows: 1_200 }, { name: null, rows: 8 }], groupsInAll: 4 } }), t)).toBe('AT (1,200), no group (8), and 2 more groups')
    expect(groupWords(group({ facts: { ...facts, groups: [{ name: null, rows: 48 }], groupsInAll: 1 } }), t)).toBeNull()
    expect(groupWords(group({ facts: null }), t)).toBeNull()
  })
  test('when a rule holds', () => {
    const cases: Array<[RunRuleWhen, string]> = [
      [{ kind: 'rounded', places: 1 }, 'equal when rounded to 1 place'],
      [{ kind: 'rounded', places: 2 }, 'equal when rounded to 2 places'],
      [{ kind: 'rounded', places: 0 }, 'equal when rounded to whole numbers'],
      [{ kind: 'below', amount: '0.05' }, 'the difference is below 0.05'],
      [{ kind: 'to_zero', amount: '2.50' }, 'new is 0 and old is below 2.50'],
      [{ kind: 'from_zero', amount: '2.50' }, 'old is 0 and new is below 2.50'],
      [{ kind: 'date' }, 'the same date, written in another way'],
      [{ kind: 'any' }, 'every value'],
      [{ kind: 'values', old: ['4.90', '5.90'], new: ['0'] }, 'old is 4.90 or 5.90, and new is 0'],
      [{ kind: 'values', old: [''], new: null }, 'old is no value'],
      [{ kind: 'values', old: null, new: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }, 'new is A, B, C, D, E, or 2 more'],
      [{ kind: 'values', old: null, new: null }, 'every value'],
    ]
    for (const [when, words] of cases) expect(whenWords(when, t)).toBe(words)
    expect(shortList(['AT'], t)).toBe('AT')
  })
  test('a rule is over on the day after its last one', () => {
    expect(isOver({ until: '2026-12-20' }, '2026-12-20')).toBe(false)
    expect(isOver({ until: '2026-12-20' }, '2026-12-21')).toBe(true)
    expect(isOver({ until: null }, '2099-01-01')).toBe(false)
  })
  test('today is the day where the person is, over the ends of months and years', () => {
    expect(dayOf(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01')
    expect(dayOf(new Date(2027, 0, 1, 0, 5), 1)).toBe('2026-12-31')
    expect(dayOf(new Date(2028, 2, 1, 23, 59), 1)).toBe('2028-02-29')
  })
  test('the draft of a bug names each kind with its numbers, never the key of a case', () => {
    const one = bugDraft([group()], t)
    expect(one.title).toBe('Shipping cost, old 4.90, new 0.00')
    expect(one.description).toContain('- Shipping cost, old 4.90, new 0.00: 48 differences in 48 cases, all in group AT')
    expect(bugDraft([group(), group()], t).title).toBe('Shipping cost: 2 kinds of differences from the old system')
    // what the agent found goes with the decision, so the bug keeps it; a suggestion of another decision is no part of it
    const why = { state: 'new_wrong' as const, reason: 'The new system rounds each line,\nREQ-BIL-003.', itemId: null, at: '2026-12-18T09:00:00.000Z' }
    expect(bugDraft([group({ suggestion: why })], t).description).toEndWith('all in group AT\n  The agent found: The new system rounds each line, REQ-BIL-003.')
    expect(bugDraft([group({ suggestion: { ...why, state: 'old_wrong' } })], t).description).toBe(one.description)
    const long = group({ field: 'F'.repeat(120), pattern: { kind: 'pair', old: 'o'.repeat(200), new: 'n'.repeat(200) } })
    expect(bugDraft([long], t).title.length).toBeLessThanOrEqual(TEST_BUG_LIMITS.titleChars)
  })
})

describe('the form of a rule', () => {
  const form = (over: Partial<RuleForm> = {}) => ({ ...ruleForm({ field: 'Total', reason: 'Because.' }), kind: 'below' as const, ...over })
  test('what it is filled with comes back out of it, and the API takes it', () => {
    const whens: RunRuleWhen[] = [{ kind: 'rounded', places: 0 }, { kind: 'below', amount: '0.05' }, { kind: 'to_zero', amount: '2.50' }, { kind: 'from_zero', amount: '1' }, { kind: 'values', old: ['4.90', ''], new: null }, { kind: 'values', old: null, new: ['', 'a, b'].reverse() }, { kind: 'date' }, { kind: 'any' }]
    for (const when of whens) {
      const given = { field: 'Shipping cost', when, groups: ['AT', 'DE, south'], reason: 'Two\nlines', item: { id: crypto.randomUUID(), name: 'x' }, until: '2027-01-31' }
      const { rule, faults } = readRule(ruleForm(given))
      expect(faults).toEqual({})
      expect(rule).toEqual({ field: 'Shipping cost', when, groups: ['AT', 'DE, south'], reason: 'Two\nlines', itemId: given.item.id, until: '2027-01-31' })
      expect(AddRunRuleBody.parse(rule)).toEqual(rule)
      const { field: _field, ...rest } = rule
      expect(ChangeRunRuleBody.safeParse({ version: 1, ...rest }).success).toBe(true)
    }
  })
  test('spaces, empty lines, a value named twice and a decimal comma are put right', () => {
    const { rule, faults } = readRule(form({ kind: 'values', field: ' Total ', old: ' 4.90 \n\n4.90\n', groups: 'AT\n AT \n', reason: ' x ' }))
    expect(faults).toEqual({})
    expect(rule).toMatchObject({ field: 'Total', when: { kind: 'values', old: ['4.90'], new: null }, groups: ['AT'], reason: 'x', itemId: null, until: null })
    expect(readRule(form({ amount: ' 0,05 ' })).rule.when).toEqual({ kind: 'below', amount: '0.05' })
    expect(readRule(form({ kind: 'rounded', places: ' ２ ' })).rule.when).toEqual({ kind: 'rounded', places: 2 })
  })
  test('an amount that can be read in two ways is asked about, and one that is kept with three decimals opens without that question', () => {
    for (const [amount, small] of [['1,500', '1,5'], [' 1.500 ', '1.5']] as const) expect(readRule(form({ amount })).faults).toEqual({ amount: { key: 'common.number.twoWays', values: { typed: amount.trim(), large: '1500', small } } })
    for (const amount of ['1.125', '12.500', '999.999', '0.125', '123456789012.123456']) {
      const { rule, faults } = readRule(ruleForm({ field: 'Total', reason: 'x', when: { kind: 'below', amount } }))
      expect([amount, faults, Number((rule.when as { amount: string }).amount)]).toEqual([amount, {}, Number(amount)])
    }
  })
  test('each fault stands at its field, and what the form lets through the API takes', () => {
    const faultsOf = (over: Partial<RuleForm>) => Object.keys(readRule(form(over)).faults)
    const L = PARITY_RUN_LIMITS
    expect(faultsOf({ field: ' ' })).toEqual(['field'])
    expect(faultsOf({ field: 'x'.repeat(L.fieldChars + 1) })).toEqual(['field'])
    for (const amount of ['', '0', '0.00', '-1', '1e3', '1,000.50', 'abc', '0.1234567']) for (const kind of ['below', 'to_zero', 'from_zero'] as const) expect(faultsOf({ kind, amount }), `${kind} ${amount}`).toEqual(['amount'])
    for (const places of ['', '7', '-1', '1.5', '1,5', '1e', 'x']) expect(faultsOf({ kind: 'rounded', places }), places).toEqual(['places'])
    // a rule for every value needs its groups
    expect(faultsOf({ kind: 'any' })).toEqual(['groups'])
    expect(faultsOf({ kind: 'any', groups: 'AT' })).toEqual([])
    expect(faultsOf({ kind: 'values' })).toEqual(['old'])
    expect(faultsOf({ kind: 'values', newNone: true })).toEqual([])
    expect(faultsOf({ kind: 'values', groups: 'AT' })).toEqual([])
    const many = Array.from({ length: L.ruleValues + 1 }, (_, n) => n).join('\n')
    expect(faultsOf({ kind: 'values', old: many, new: 'x'.repeat(L.valueChars + 1), groups: many })).toEqual(['old', 'new', 'groups'])
    expect(faultsOf({ groups: 'x'.repeat(L.groupChars + 1) })).toEqual(['groups'])
    expect(faultsOf({ reason: '' })).toEqual(['reason'])
    expect(faultsOf({ reason: 'x'.repeat(L.reasonChars + 1) })).toEqual(['reason'])
    // the values of the choice that is not open are not looked at
    expect(faultsOf({ kind: 'rounded', amount: 'x', old: many })).toEqual([])
  })
  test('several kinds get the rule that covers all of them, when there is one', () => {
    const fits = (when: RunRuleWhen, groups: string[] | null = null) => group({ facts: { ...group().facts!, fits: { when, groups } } })
    const same = fits({ kind: 'below', amount: '0.05' })
    expect(ruleOver([same])).toEqual({ when: { kind: 'below', amount: '0.05' }, groups: null })
    expect(ruleOver([same, same])).toEqual({ when: { kind: 'below', amount: '0.05' }, groups: null })
    const [a, b] = [fits({ kind: 'values', old: ['1'], new: ['0'] }, ['AT']), fits({ kind: 'values', old: ['2', '1'], new: ['0'] }, ['DE'])]
    expect(ruleOver([a, b])).toEqual({ when: { kind: 'values', old: ['1', '2'], new: ['0'] }, groups: ['AT', 'DE'] })
    // one for all cases makes it one for all cases
    expect(ruleOver([a, fits({ kind: 'values', old: null, new: ['0'] })])).toEqual({ when: { kind: 'values', old: null, new: ['0'] }, groups: null })
    expect(ruleOver([a, same])).toBeUndefined()
    expect(ruleOver([a, group({ facts: null })])).toBeUndefined()
  })
})

describe('refusals', () => {
  const error = (code: string, details?: object) => Object.assign(new Error('x'), { code, details })
  test('each fault of a file has its sentence, with the name of the column and the line', () => {
    for (const reason of PARITY_RUN_FAULTS) {
      const problem = runsProblem(error('validation_failed', { reason, column: 'mail', row: 1_204, most: 200 }))
      expect(problem.key, reason).toMatch(/^specs\.(parityRuns\.fault|tableFile)\./)
      expect((en as Record<string, string>)[problem.key], reason).toBeString()
      expect(say(problem.key, problem.values), reason).not.toContain('{{')
    }
    const said = (details: object) => {
      const p = runsProblem(error('validation_failed', details))
      return say(p.key, p.values)
    }
    expect(said({ reason: 'personal_data', column: 'mail' })).toStartWith('The column “mail” looks like names or email addresses.')
    expect(said({ reason: 'personal_data', field: 'Contact' })).toStartWith('The values of the field “Contact” look like names')
    expect(said({ reason: 'case_key', column: 'case', row: 1_204 })).toStartWith('The case in line 1,204 is not a number or code.')
    expect(said({ reason: 'rounded', column: 'case', row: 1_204 })).toStartWith('Line 1,204 has a number of more than 15 digits in “case”, and a spreadsheet has rounded it.')
  })
  test('what the API finds wrong with a day, a bug, an end or an item, and what is out of date', () => {
    const at = (path: string) => runsProblem(error('validation_failed', [{ path, message: 'x' }])).key
    expect(at('query.day')).toBe('specs.parityRuns.errors.day')
    expect(at('body.bug.number')).toBe('specs.parityRuns.errors.bug')
    expect(at('body.point')).toBe('specs.parityRuns.errors.point')
    expect(at('body.rule.until')).toBe('specs.parityRuns.errors.until')
    expect(at('body.until')).toBe('specs.parityRuns.errors.until')
    expect(at('body.rule.itemId')).toBe('specs.parityRuns.errors.item')
    expect(runsProblem(error('version_conflict'))).toEqual({ key: 'specs.parityRuns.errors.changed', stale: true })
    expect(runsProblem(error('not_found'))).toEqual({ key: 'specs.parityRuns.errors.gone', stale: true })
    expect(runsProblem(error('limit_reached')).key).toBe('specs.parityRuns.errors.tooManyRules')
    expect(runsProblem(error('payload_too_large')).key).toBe('specs.parityRuns.errors.tooLarge')
    expect(runsProblem(error('feature_disabled'))).toEqual({ key: 'specs.parityRuns.errors.off', stale: true })
    expect(runsProblem(error('validation_failed', { reason: 'toString' })).key).not.toStartWith('specs.parityRuns.')
  })
})

describe('how a file writes its amounts', () => {
  const head = (separator: string) => ['case', 'field', 'old', 'new', 'group'].join(separator)
  const marks = (separator: string, lines: string[]) => lines.map((line) => decimalMark(`${head(separator)}\r\n${line}\r\n`))
  test('with a point or with a comma, whatever separates the values', () => {
    expect(marks(',', ['1001,Shipping cost,4.90,0.00,AT', '1001,Tax,,"-1.3",'])).toEqual(['point', 'point'])
    expect(marks(';', ['1001;Shipping cost;4.90;0.00;AT', '1001;Tax;;4.9'])).toEqual(['point', 'point'])
    expect(marks('\t', ['1001\tTax\t-1.3\t1.31\t', '1001\tTax\t-4,90\t\tAT'])).toEqual(['point', 'comma'])
    expect(marks(';', ['1001;Shipping cost;4,90;0,00;AT', '1001;Total;1.204,90;1.204,91;AT', '1001;Tax;;4,9'])).toEqual(['comma', 'comma', 'comma'])
    expect(marks(',', ['1001,Shipping cost,"4,90","0,00",AT'])).toEqual(['comma'])
    expect(['4,90', '4.90'].map((old) => decimalMark(JSON.stringify([{ case: '1', field: 'Tax', old, new: null }])))).toEqual(['comma', 'point'])
  })
  test('nothing is guessed: no amount, both ways of writing, and a comma that only separates', () => {
    for (const text of ['', head(','), `${head(',')}\n1001,Status,OPEN,open,AT`, `${head(',')}\n1001,Pieces,5,6,12`, `${head(';')}\n1;Tax;4,90;5.00;`, `${head(';')}\n1;Note;about 4,90;5;`]) expect([text, decimalMark(text)]).toEqual([text, null])
  })
})
