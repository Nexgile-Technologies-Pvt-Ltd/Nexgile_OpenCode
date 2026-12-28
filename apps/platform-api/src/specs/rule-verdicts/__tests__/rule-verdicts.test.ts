/** OLD-3 without a database: the lists that platform-client copies from spec-model are the same, and which rules one job reads. */
import { describe, expect, test } from 'bun:test'
import * as client from '@nexgile/platform-client'
import * as model from '@nexgile/spec-model/rule-verdicts'
import type { VerdictRow } from '../store.ts'
import { BATCH_FILES, BATCH_RULES, firstBatch } from '../work.ts'

describe('the copies in platform-client', () => {
  test('verdicts, reasons and lengths are those of the model', () => {
    expect(client.CODE_VERDICTS).toEqual(model.CODE_VERDICTS)
    expect(client.RULE_VERDICT_REASONS.slice(0, model.RULE_PERSON_REASONS.length)).toEqual([...model.RULE_PERSON_REASONS])
    expect(client.RULE_VERDICT_LIMITS.ruleChars).toBe(model.RULE_TEXT_CHARS)
    expect(client.RULE_VERDICT_LIMITS.saysChars).toBeGreaterThanOrEqual(Math.max(model.VERDICT_SAYS_CHARS, model.VERDICT_WHY_CHARS))
    // the first words, and those of each time that it was written again
    expect(client.RULE_VERDICT_LIMITS.versions).toBeGreaterThan(model.RULE_ROUNDS)
  })
})

describe('the rules of one job', () => {
  const row = (id: string, paths: string[], tries = 0) => ({ id, tries, code: paths.map((path) => ({ repositoryId: 'r', path, from: 1, to: 2 })) }) as unknown as VerdictRow
  const ids = (rows: VerdictRow[]) => firstBatch(rows).map((r) => r.id).join(' ')

  test('are the first ones that wait, as many as one reader may have', () => {
    const many = Array.from({ length: 30 }, (_, i) => row(String(i), ['a.cbl']))
    expect(firstBatch(many)).toEqual(many.slice(0, BATCH_RULES))
    expect(firstBatch([])).toEqual([])
  })
  test('stand in few files together; one whose code is elsewhere waits for the next job', () => {
    expect(BATCH_FILES).toBe(3)
    expect(ids([row('1', ['a']), row('2', ['b']), row('3', ['c']), row('4', ['d']), row('5', ['b', 'c']), row('6', ['c', 'd'])])).toBe('1 2 3 5')
  })
  test('a rule that alone rests on more files than that is read all the same, with others of the same files', () => {
    expect(ids([row('1', ['a', 'b', 'c', 'd', 'e']), row('2', ['e']), row('3', ['f']), row('4', ['a', 'b'])])).toBe('1 2 4')
  })
  test('those that got no usable answer are asked in a small job of their own', () => {
    expect(ids([row('1', ['a'], 1), row('2', ['a']), row('3', ['a'], 1), row('4', ['a'], 1)])).toBe('1 3')
    expect(ids([row('1', ['a']), row('2', ['a'], 1), row('3', ['a'])])).toBe('1 3')
  })
})
