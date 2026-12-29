/** OLD-3 without a database: what a rule is after an answer and after a person's word, and what has to be placed then. */
import { describe, expect, test } from 'bun:test'
import type { RuleReading } from '@nexgile/spec-model/rule-verdicts'
import { wordingKey } from '../../rule-certainty.ts'
import { withDecision, withReading, withRewriting } from '../course.ts'
import type { StoredVersion, VerdictRow } from '../store.ts'

const AT = new Date('2026-12-28T10:00:00Z')
const [FIRST, SECOND] = ['Over 60 is refused.', 'Over 65 is refused.']
const version = (text: string): StoredVersion => ({ text, verdict: null, says: '', why: '', needs: null, at: null })
const row = (more: Partial<VerdictRow> = {}): VerdictRow => ({
  id: 'v', projectId: 'p', runId: 'r', recoveryDocumentId: null, documentId: 'd', ruleId: 'f', position: 0, anchor: 'REQ-A-001', under: 'Age', text: FIRST, beforeKey: wordingKey(FIRST), wordingKey: wordingKey(FIRST), code: [], codeKey: 'c',
  state: 'check', reason: null, rounds: 0, tries: 0, askedMore: false, needs: null, versions: [version(FIRST)], verdict: null, commitSha: null, checkedAt: null, toPlace: null, placeError: null, suggestionId: null, pointId: null, decidedBy: null, decidedAt: null, createdAt: new Date(0), ...more,
})
const reading = (verdict: RuleReading['verdict'], more: Partial<RuleReading> = {}): RuleReading => ({ verdict, says: 'It refuses above 65.', why: verdict === 'agrees' ? '' : 'The rule says 60.', needs: null, ...more })
const o = { at: AT, commit: 'a'.repeat(40), isConfirmed: false, found: false }

describe('after a reader', () => {
  test('a rule that agrees at once has nothing to place', () => {
    expect(withReading(row(), reading('agrees'), o)).toMatchObject({ state: 'agrees', verdict: 'agrees', toPlace: null, checkedAt: AT, commitSha: o.commit })
  })
  test('words that an agent wrote go into the document once they agree, and not before', () => {
    const wrong = withReading(row(), reading('wrong'), o)
    expect(wrong).toMatchObject({ state: 'rewrite', toPlace: null, versions: [{ text: FIRST, verdict: 'wrong', why: 'The rule says 60.', at: AT.toISOString() }] })
    const again = withRewriting(wrong, SECOND)
    expect(again).toMatchObject({ state: 'check', rounds: 1, text: SECOND, wordingKey: wordingKey(SECOND), beforeKey: wordingKey(FIRST), verdict: null, toPlace: null })
    const read = withReading(again, reading('agrees'), o)
    expect(read).toMatchObject({ state: 'agrees', toPlace: 'suggestion' })
    // what was read of the first words stays with the first words
    expect(read.versions.map((v) => [v.text, v.verdict])).toEqual([[FIRST, 'wrong'], [SECOND, 'agrees']])
  })
  test('a confirmed rule becomes an open point, any other question goes to a person', () => {
    expect(withReading(row(), reading('wrong'), { ...o, isConfirmed: true })).toMatchObject({ state: 'person', reason: 'confirmed', toPlace: 'point' })
    expect(withReading(row(), reading('cannot_tell', { needs: 'DATEDAYS' }), o)).toMatchObject({ state: 'person', reason: 'cannot_tell', needs: 'DATEDAYS', toPlace: null })
    expect(withReading(row({ rounds: 3 }), reading('wrong'), o)).toMatchObject({ state: 'person', reason: 'rounds', toPlace: null })
  })
  test('no answer changes nothing of what is known; credentials in an answer are masked, long ones cut', () => {
    const known = row({ verdict: 'wrong', checkedAt: AT })
    expect(withReading(known, null, { ...o, at: new Date(0) })).toMatchObject({ state: 'check', tries: 1, verdict: 'wrong', checkedAt: AT, versions: known.versions })
    const [read] = withReading(row(), reading('wrong', { says: `password=hunter2hunter2 AKIA${'A'.repeat(16)} ${'x'.repeat(900)}` }), o).versions
    expect(read!.says).not.toContain(`AKIA${'A'.repeat(16)}`)
    expect(read!.says).toHaveLength(600)
  })
})

describe('after a writer', () => {
  const wrong = row({ state: 'rewrite' })
  test('the same words are an answer without a new version: another reader looks at them', () => {
    const same = withRewriting(wrong, `${FIRST} `)
    expect(same).toMatchObject({ state: 'check', rounds: 1 })
    expect(same.versions).toHaveLength(1)
  })
  test('words that are no single rule are no answer', () => {
    for (const text of [null, '', '- One\n- Two', '## Heading']) expect(withRewriting(wrong, text)).toMatchObject({ state: 'rewrite', tries: 1, rounds: 0, text: FIRST })
  })
})

describe('after a person', () => {
  const asked = row({ state: 'person', reason: 'rounds', placeError: 'forbidden', text: SECOND, wordingKey: wordingKey(SECOND), versions: [{ ...version(FIRST), verdict: 'wrong' }, { ...version(SECOND), verdict: 'not_whole' }] })
  test('a word of the rule was exchanged since: the first words are still the rule as it stands, and nothing goes back', () => {
    const now = wordingKey(FIRST.toUpperCase().concat(' now'))
    expect(withDecision({ ...asked, beforeKey: now }, 0, 'u', AT)).toMatchObject({ state: 'decided', wordingKey: now, toPlace: null })
    expect(withDecision({ ...asked, beforeKey: now }, 1, 'u', AT)).toMatchObject({ wordingKey: wordingKey(SECOND), toPlace: 'suggestion' })
  })
  test('the first words stay where they are, any other go into the document', () => {
    expect(withDecision(asked, 0, 'u', AT)).toMatchObject({ state: 'decided', text: FIRST, wordingKey: wordingKey(FIRST), verdict: 'wrong', toPlace: null, decidedBy: 'u', decidedAt: AT })
    expect(withDecision(asked, 1, 'u', AT)).toMatchObject({ state: 'decided', text: SECOND, verdict: 'not_whole', toPlace: 'suggestion', placeError: null })
  })
})
