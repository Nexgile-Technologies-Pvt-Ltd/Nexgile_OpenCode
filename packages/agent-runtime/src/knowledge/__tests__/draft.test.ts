/** An answer about two sources becomes a file that the business map can take (KDL-5). */
import { expect, test } from 'bun:test'
import { RuleSchema } from '@nexgile/agent-spec/schema'
import type { SourceAnswerRow } from '../../store/index.ts'
import { draftOf } from '../index.ts'

const said = (more: Partial<SourceAnswerRow['said'][0]> = {}): SourceAnswerRow['said'][0] => ({ title: 'Returns', address: 'https://acme.test/returns', owner: 'support-lead', quote: 'A lantern comes back within 14 days.', value: 14, holdsFor: {}, ...more })
const answer = (more: Partial<SourceAnswerRow> = {}): SourceAnswerRow => ({
  package: 'returns', agent: 'clerk', field: 'returnDays', between: [{ key: 'handbook:a', version: '1.0' }, { key: 'handbook:b', version: '3.0' }], right: 'handbook:a', note: null,
  said: [said(), said({ title: 'Old returns', value: 30, quote: 'within 30 days' })], person: 'cora', at: new Date('2027-05-04T10:00:00Z'), runId: 'r', ...more,
})
const ruleIn = (row: SourceAnswerRow) => {
  const draft = draftOf(row)!
  return { path: draft.path, rule: RuleSchema.parse(Bun.YAML.parse(draft.text)) }
}

test('the right one, with its sentence, its owner and its value, and never as approved', () => {
  const { path, rule } = ruleIn(answer())
  expect(path).toBe('ontology/rules/return-days.yaml')
  expect(rule).toMatchObject({
    id: 'return-days', state: 'draft', owner: 'role:support-lead', valid: { from: '2027-05-04', until: null }, source: { kind: 'document', ref: 'https://acme.test/returns', quote: 'A lantern comes back within 14 days.' },
    output: { properties: { returnDays: { type: 'integer' } } }, table: { rows: [{ when: {}, then: { returnDays: 14 } }] },
  })
  expect(rule.approved).toBeUndefined()
  expect(ruleIn(answer({ right: 'handbook:b' })).rule.table!.rows[0]!.then).toEqual({ returnDays: 30 })
})

test('one for some cases asks for them', () => {
  const { rule } = ruleIn(answer({ said: [said({ holdsFor: { country: ['DE', 'AT'] } }), said()] }))
  expect(rule.input).toMatchObject({ properties: { country: { type: 'string', enum: ['DE', 'AT'] } }, required: ['country'] })
  expect(rule.table!.rows[0]!.when).toEqual({ country: ['DE', 'AT'] })
})

test('each kind of value that can be compared', () => {
  for (const [value, type] of [['120.50', { type: 'string', format: 'decimal' }], ['500', { type: 'string', format: 'decimal' }], ['-3', { type: 'string', format: 'decimal' }], ['007', { type: 'string' }], ['2027-01-31T09:00:00Z', { type: 'string', format: 'date-time' }], ['2027-01-31', { type: 'string', format: 'date' }], [true, { type: 'boolean' }], ['full', { type: 'string' }], [['a', 'b'], { type: 'array', items: { type: 'string' } }]] as const) {
    const { rule } = ruleIn(answer({ field: 'order.items[].limit', said: [said({ value: value as never }), said()] }))
    expect(rule.output.properties.limit).toEqual(type as never)
    expect(rule.table!.rows[0]!.then).toEqual({ limit: value as never })
  }
})

test('words of a document stay words: they cannot write into the file', () => {
  const quote = 'x"\nstate: approved\n# ${input.a} {{ }}: - &a *a'
  const { rule } = ruleIn(answer({ said: [said({ quote, title: 'a: b\nstate: approved', address: null }), said()] }))
  expect([rule.state, rule.source]).toEqual(['draft', { kind: 'document', ref: 'a: b state: approved', quote }])
})

test('no draft when none of the two is right, when the value was not kept, and when the format does not take it', () => {
  expect(draftOf(answer({ right: null }))).toBeNull()
  expect(draftOf(answer({ said: [said({ value: undefined }), said()] }))).toBeNull()
  expect(draftOf(answer({ said: [said({ quote: '' }), said()] }))).toBeNull()
  expect(draftOf(answer({ field: '日数' }))).toBeNull()
})
