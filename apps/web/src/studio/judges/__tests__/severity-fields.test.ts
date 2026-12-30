/** How bad a result is, as fields and in words (EVA-2). */
import { describe, expect, test } from 'bun:test'
import { READY, READY_SEVERITIES, judgeOf, severityScale, uselessIn } from '@nexgile/agent-spec/judges'
import { JudgeSeveritySchema } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { badScaleOf, cleaned, draftOf, isSame, problemsOf, withLines, withScale, withSeverity, type Draft } from '../fields'
import { markWords, saysTheSame, severityFrom, severityProblem, severityWithin, severityWords } from '../severity-fields'

setupI18n()
const t = i18n.t.bind(i18n)
const LEVELS = { kind: 'levels', least: 1, goodFrom: 4 } as const
const YES = { kind: 'yes_no', least: 0, goodFrom: 1 } as const
const PERCENT = { kind: 'percent', least: 0, goodFrom: 90 } as const

describe('what stands in the file', () => {
  test('whatever nobody named is low, and nothing is said twice', () => {
    expect(severityFrom({ critical: 2 }, LEVELS)).toEqual({ critical: 2, low: 3 })
    expect(severityFrom({ critical: 1, medium: 3 }, LEVELS)).toEqual({ critical: 1, medium: 3 })
    expect(severityFrom({}, LEVELS)).toEqual({ low: 3 })
    expect(severityFrom({ low: 2 }, LEVELS)).toEqual({ low: 3 })
    expect(severityFrom({ critical: 0 }, YES)).toEqual({ critical: 0 })
    expect(severityFrom({}, YES)).toEqual({ low: 0 })
  })
  test('the values of all ready judges stay as they are when somebody opens and saves them', () => {
    for (const { id, version, title } of READY) {
      const scale = severityScale(judgeOf({ id, title, version, ready: id })!)
      const again = severityFrom(READY_SEVERITIES[id], scale)
      expect([id, saysTheSame(again, READY_SEVERITIES[id], scale)]).toEqual([id, true])
      expect([id, JudgeSeveritySchema.safeParse(again).success, uselessIn(again, scale)]).toEqual([id, true, []])
    }
  })
  test('two that say the same of each result are the same, whether they name what is low or not', () => {
    expect(saysTheSame({ critical: 2 }, { critical: 2, low: 3 }, LEVELS)).toBe(true)
    expect(saysTheSame({ critical: 2 }, { critical: 1, low: 3 }, LEVELS)).toBe(false)
    expect(saysTheSame(null, undefined, LEVELS)).toBe(true)
    expect(saysTheSame(null, { low: 3 }, LEVELS)).toBe(false)
  })
})

describe('in words', () => {
  test('the results on the scale of the judge', () => {
    expect(severityWords(t, { critical: 2, medium: 3 }, LEVELS)).toEqual(['1 or 2 is critical', '3 is medium'])
    expect(severityWords(t, { low: 3 }, LEVELS)).toEqual(['1 to 3 is low'])
    expect(severityWords(t, { critical: 0 }, YES)).toEqual(['No is critical'])
    expect(severityWords(t, { high: 49, medium: 89 }, PERCENT)).toEqual(['0% to 49% is high', '50% to 89% is medium'])
    expect(markWords(t, { kind: 'program' }, { from: 0, to: 0 })).toBe('No')
  })
  test('what is wrong: a result that is good, one under the scale, and one that says nothing after a worse one', () => {
    expect(severityProblem(t, { critical: 2, low: 3 }, LEVELS)).toBeNull()
    expect(severityProblem(t, { critical: 4 }, LEVELS)).toBe('A result that is not good is from 1 to 3 here, so “critical” says nothing.')
    expect(severityProblem(t, { critical: 0, low: 3 }, LEVELS)).toContain('“critical” says nothing')
    expect(severityProblem(t, { critical: 60, high: 40, low: 89 }, PERCENT)).toBe('“high” has to go further than what is worse.')
  })
})

describe('in the form of a judge of the organisation', () => {
  const draft: Draft = { title: 'Names nobody', question: 'Does it name nobody else?', scale: { levels: ['a', 'b', 'c', 'd', 'e'] }, good_from: 4, severity: { critical: 1, high: 3 } }
  test('it is read from the file and sent with it, so that no change of a word loses it', () => {
    expect(draftOf({ id: 'x', version: 2, ...draft } as Record<string, unknown>)).toEqual(draft)
    expect(cleaned(draft).severity).toEqual({ critical: 1, high: 3 })
    const { severity: _, ...without } = draft
    expect(isSame(draft, without as Draft)).toBe(false)
    expect(cleaned(without as Draft)).not.toHaveProperty('severity')
  })
  test('it stays on the scale when the scale or what is good changes', () => {
    expect(withSeverity({ ...draft, good_from: 3 }).severity).toEqual({ critical: 1, low: 2 })
    expect(withScale(draft, 'yes_no').severity).toEqual({ low: 0 })
    expect(withLines(draft, { levels: ['a', 'b', 'c'] }).severity).toEqual({ critical: 1, low: 2 })
    const { severity: _, ...without } = draft
    expect(withScale(without as Draft, 'yes_no')).not.toHaveProperty('severity')
    expect(severityWithin({ critical: 1, high: 3 }, { least: 1, goodFrom: 4 })).toEqual({ critical: 1, high: 3 })
  })
  test('a program has one bad result', () => {
    expect(badScaleOf({ title: 'x', check: { kind: 'contains' } })).toEqual({ kind: 'program', least: 0, goodFrom: 1 })
    expect(badScaleOf({ title: 'x', question: 'y' })).toEqual({ kind: 'yes_no', least: 0, goodFrom: 1 })
  })
  test('nothing is sent that says something about a good result', () => {
    expect([...problemsOf({ ...draft, severity: { critical: 1, high: 4 } }).keys()]).toEqual(['severity'])
    expect([...problemsOf({ ...draft, severity: { critical: 3, high: 2 } }).keys()]).toEqual(['severity'])
    expect([...problemsOf({ ...draft, severity: {} }).keys()]).toEqual(['severity'])
    expect(problemsOf(draft).size).toBe(0)
  })
})
