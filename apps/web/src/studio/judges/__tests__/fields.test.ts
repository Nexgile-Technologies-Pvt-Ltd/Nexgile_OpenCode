/** What the form of a judge makes of what a person writes (QUA-1). */
import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { ableWork, cleaned, draftOf, isSame, NEW_DRAFTS, problemsOf, realWorkOf, withLines, withRealWork, withScale, type Draft } from '../fields'

const COMPLETE: Draft = { title: 'Complete', question: 'Is it complete?', scale: { points: ['The amount.', 'The day.', 'The next step.'] }, good_from: 2 }
const said = (draft: Draft) => Object.fromEntries([...problemsOf(draft)].map(([path, one]) => [path, 'key' in one ? one.key.split('.').at(-1) : 'format']))

describe('the draft of a judge', () => {
  test('is what its file says, without what the project decides and without its name and version', () => {
    expect(draftOf({ id: 'complete', version: 3, ready: 'complete', for: 'every_test', ...COMPLETE })).toEqual(COMPLETE)
    expect(draftOf({ id: 'x', title: 'Short', check: { kind: 'words', most: 100 } })).toEqual({ title: 'Short', check: { kind: 'words', most: 100 } })
  })

  test('is sent without empty lines, without signs that nobody sees, and without what the format takes anyway', () => {
    expect(cleaned({ title: ' Two\n lines ', description: '  ', question: 'Is it\u200b so?\n', scale: { points: ['One.', ' ', 'Two.'] }, sees: ['input'], judges: 1, model: ' ', examples: [{ answer: ' Yes. ', result: 1, because: ' ' }] }))
      .toEqual({ title: 'Two lines', question: 'Is it so?', scale: { points: ['One.', 'Two.'] }, examples: [{ answer: 'Yes.', result: 1 }] })
    expect(cleaned({ title: 'A', sees: [], judges: 2, own_model: 'allowed' })).toEqual({ title: 'A', sees: [], judges: 2, own_model: 'allowed' })
    expect([isSame(COMPLETE, { ...COMPLETE, title: 'Complete ' }), isSame(COMPLETE, { ...COMPLETE, good_from: 3 })]).toEqual([true, false])
  })

  test('says at which field something is missing, in our words, and what the format does not take in its words', () => {
    expect(said(NEW_DRAFTS.model)).toEqual({ title: 'title', question: 'question', scale: 'points' })
    expect(said(COMPLETE)).toEqual({})
    expect(said({ ...COMPLETE, scale: { levels: ['Bad', ''] } })).toEqual({ scale: 'levels' })
    expect(said({ ...COMPLETE, examples: [{ answer: 'Fine.', result: 3 }, { answer: ' ', result: 0 }] })).toEqual({ 'examples.1.answer': 'answer' })
    expect(said({ ...COMPLETE, examples: [{ answer: 'Fine.', result: 4 }] })).toEqual({ 'examples.0.result': 'format' })
    expect(said({ ...COMPLETE, title: 'x'.repeat(5_000) })).toEqual({ title: 'format' })
  })

  test('of a program: the fields of the check, and a pattern that takes for ever or is none', () => {
    expect(said(NEW_DRAFTS.program)).toEqual({ title: 'title', 'check.words': 'format' })
    expect(said({ title: 'Has a number', check: { kind: 'pattern', pattern: 'INV-[0-9]+' } })).toEqual({})
    expect(said({ title: 'Broken', check: { kind: 'pattern', pattern: '(' } })).toEqual({ 'check.pattern': 'format' })
  })
})

describe('another scale', () => {
  test('keeps the lines where the new one has lines, and says from which result on an answer is good', () => {
    expect(withScale(COMPLETE, 'levels')).toMatchObject({ scale: { levels: ['The amount.', 'The day.', 'The next step.'] }, good_from: 2 })
    expect(withScale(COMPLETE, 'yes_no')).toEqual({ title: 'Complete', question: 'Is it complete?', scale: 'yes_no' })
    expect(withScale(COMPLETE, 'percent')).toMatchObject({ scale: 'percent', good_from: 90 })
    expect(withScale({ title: 'New', scale: 'yes_no' }, 'levels').scale).toEqual({ levels: ['', '', '', '', ''] })
    expect((withScale({ title: 'Long', scale: { points: Array.from({ length: PACKAGE_LIMITS.judgePoints }, (_, n) => `Line ${n}`) } }, 'levels').scale as { levels: string[] }).levels.length).toBeLessThanOrEqual(PACKAGE_LIMITS.judgeLevels)
  })

  test('leaves no result outside of it: what is good and the examples stay on the scale', () => {
    const draft: Draft = { ...COMPLETE, good_from: 3, examples: [{ answer: 'All.', result: 3 }, { answer: 'None.', result: 0 }] }
    const fewer = withLines(draft, { points: ['The amount.', 'The day.'] })
    expect([fewer.good_from, fewer.examples!.map(({ result }) => result)]).toEqual([2, [2, 0]])
    const levels = withScale(draft, 'levels')
    expect(levels.examples!.map(({ result }) => result)).toEqual([3, 1])
    expect(problemsOf(levels).size).toBe(0)
  })
})

describe('the real work that a judge looks at (EVA-3)', () => {
  test('follows from what it sees until somebody chooses, and is written only then', () => {
    expect(realWorkOf(COMPLETE)).toEqual(['run', 'answer'])
    expect(realWorkOf({ ...COMPLETE, sees: ['input', 'talk', 'calls'] })).toEqual(['run', 'answer', 'talk', 'call'])
    const chosen = withRealWork({ ...COMPLETE, sees: ['talk'] }, ['talk'])
    expect(cleaned(chosen)).toMatchObject({ sees: ['talk'], real_work: ['talk'] })
    expect(isSame(chosen, { ...COMPLETE, sees: ['talk'] })).toBe(false)
    expect(cleaned(withRealWork(chosen, ['run', 'answer', 'talk']))).not.toHaveProperty('real_work')
    // it goes along with what the judge sees, until somebody chooses
    expect(realWorkOf({ ...withRealWork(chosen, ['run', 'answer', 'talk']), sees: ['input'] })).toEqual(['run', 'answer'])
  })
  test('is kept when something else in the file changes, also where it says what follows anyway', () => {
    const file = { id: 'complete', version: 3, ...COMPLETE, real_work: ['run', 'answer'] }
    expect(cleaned({ ...draftOf(file), title: 'New title' })).toMatchObject({ title: 'New title', real_work: ['run', 'answer'] })
    expect(cleaned(draftOf({ ...file, real_work: ['call', 'talk'] }))).toMatchObject({ real_work: ['talk', 'call'] })
  })
  test('has at least one kind, and none that the check has nothing to say about', () => {
    expect(said(withRealWork(COMPLETE, []))).toEqual({ real_work: 'realWork' })
    const steps: Draft = { title: 'Few steps', check: { kind: 'steps', max: 5 } }
    expect(ableWork(steps)).toEqual(['run', 'answer', 'talk'])
    expect(cleaned(withRealWork(steps, ['talk', 'call']))).toMatchObject({ real_work: ['talk'] })
    // another check in the same form: what it cannot look at goes
    expect(cleaned({ ...withRealWork({ title: 'No failures', check: { kind: 'failures' } }, ['talk', 'call']), check: { kind: 'steps', max: 5 } })).toMatchObject({ real_work: ['talk'] })
    expect(said(withRealWork(steps, ['talk']))).toEqual({})
  })
})
