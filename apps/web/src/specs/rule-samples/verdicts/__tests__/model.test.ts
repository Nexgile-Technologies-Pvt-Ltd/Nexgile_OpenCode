/** EAS-6: the words and numbers of a table of verdicts, and what the API refuses. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, VERDICT_FILE_FAULTS, VERDICT_ROW_DOES, VERDICT_ROW_PROBLEMS, type VerdictFileRow } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import type { Words } from '../../model'
import { doesOf, namesOf, needsAnswer, notesOf, notNowKey, peopleOf, placeWords, problemWords, rightWords, ruleName, tilesOf, verdictProblem, verdictsOf, type Say } from '../model'
import { counts, file, row } from './world'

const say = en as Say
const said = (words: Words | null) => words && say(words.key, words.values)
const refused = (reason: string, details: Record<string, unknown> = {}, code: PlatformErrorCode = 'conflict', status = 409) => new PlatformApiError({ status, code, message: 'x', details: { reason, ...details } })

describe('the numbers of the file', () => {
  test('the five of every file, in the order of the page', () => {
    expect(tilesOf(file()).map((t) => [t.show, say(t.key, { count: 2 }), t.tone])).toEqual([
      ['take', 'can be taken over', 'good'],
      ['differ', 'two people disagree', 'care'],
      ['changed', 'the rule has changed since', 'care'],
      ['problem', 'not understood', 'bad'],
      ['empty', 'still empty', 'none'],
    ])
  })
  test('what few files have comes when this one has it, and stays while it is looked at', () => {
    const more = (over: Parameters<typeof counts>[0], shown?: 'left_out') => tilesOf(file({ counts: counts(over) }), shown).slice(5).map((t) => t.show)
    expect(more({ changes: 2, same: 1, left_out: 3 })).toEqual(['changes', 'same', 'left_out'])
    expect(more({})).toEqual([])
    expect(more({}, 'left_out')).toEqual(['left_out'])
  })
  test('taken over they count; taken back there is nothing to choose', () => {
    const [first] = tilesOf(file({ state: 'taken' }))
    expect([say(first!.key, { count: 1 }), say(first!.key, { count: 54 })]).toEqual(['verdict counts', 'verdicts count'])
    expect(tilesOf(file({ state: 'taken_back' }))).toEqual([])
  })
  test('why it cannot be taken over now', () => {
    expect(notNowKey(file())).toBeNull()
    expect(say(notNowKey(file({ needsExpert: true }))!)).toBe('Say first who filled this file in.')
    expect(say(notNowKey(file({ needsExpert: true, counts: counts({ take: 0 }) }))!)).toBe('There is no verdict to take over.')
  })
})

test('who filled it in: up to three by name, then one and how many others', () => {
  expect(namesOf([], say)).toBeNull()
  expect(namesOf(['Kim'], say)).toBe('Kim')
  expect(namesOf(['Kim', 'Aisha', 'Jonas'], say)).toBe('Kim, Aisha, and Jonas')
  expect(namesOf(['Kim', 'Aisha', 'Jonas', 'Mo'], say)).toBe('Kim and 3 others')
})

describe('one row', () => {
  test('where it stands: a csv has no sheet', () => {
    expect(said(placeWords(row()))).toBe('Sheet “Rules”, row 14')
    expect(said(placeWords(row({ sheet: null, row: 3 })))).toBe('Row 3')
  })
  test('a rule without a number of its own has its place in the draw', () => {
    expect([ruleName(row().rule, say), ruleName({ ...row().rule!, ref: null }, say), ruleName(null, say)]).toEqual(['POL-117', 'No. 12', 'No rule of this sample'])
  })
  test('two who disagree stand beside each other, each verdict and each name once', () => {
    const other = (name: string | null, answer: 'right' | 'wrong') => ({ name, answer, right: null })
    const both = row({ others: [other('Jonas', 'wrong'), other('Aisha', 'wrong')] })
    expect(verdictsOf(both).map((k) => say(k))).toEqual(['Right', 'Wrong'])
    expect(peopleOf(both)).toEqual(['Kim', 'Jonas', 'Aisha'])
    expect(verdictsOf(row({ answer: null }))).toEqual([])
    expect(peopleOf(row({ others: [other(null, 'wrong')] }))).toEqual(['Kim', null])
  })
  test('what is right is said only where the verdict is not that it is right already', () => {
    const words = (answer: VerdictFileRow['answer']) => rightWords({ answer, right: 'After 60 days.' })
    expect((['nearly', 'wrong', 'handbook', null, 'right', 'unknown'] as const).map(words)).toEqual(['After 60 days.', 'After 60 days.', 'After 60 days.', 'After 60 days.', null, null])
  })
  test('each thing that can happen has words', () => {
    expect(VERDICT_ROW_DOES.map((does) => say(doesOf(row({ does }), 'read')!.key))).toEqual([
      'confirmed', 'a suggestion waits at the rule', 'an open question for both', 'an open point: the code does it wrong', 'noted at the rule', 'stays open', 'counts for the sample only',
    ])
    expect(doesOf(row({ state: 'empty', does: null }), 'read')).toBeNull()
    expect(say(doesOf(row({ state: 'same', does: null }), 'read')!.key)).toBe('nothing changes')
    expect(say(doesOf(row({ state: 'left_out', does: null }), 'read')!.key)).toBe('left out')
  })
  test('a row that is not understood waits; one of no rule of the sample does not', () => {
    const words = (problem: VerdictFileRow['problem'], state: 'read' | 'taken') => say(doesOf(row({ state: 'problem', does: null, answer: null, problem }), state)!.key)
    expect([words('unknown_word', 'read'), words('no_rule', 'read'), words('other_sample', 'read'), words('unknown_word', 'taken')]).toEqual(['waits for you', 'left out', 'left out', 'left out'])
    expect(VERDICT_ROW_PROBLEMS.filter((problem) => !needsAnswer({ problem }))).toEqual(['no_rule', 'other_sample'])
  })
  test('once it is taken over: what became of it, and not what was to come', () => {
    const now = (over: Partial<VerdictFileRow>) => say(doesOf(row({ state: 'taken', ...over }), 'taken')!.key)
    expect(now({ effect: null })).toBe('is being written')
    expect(now({ effect: 'confirmed', does: 'mark' })).toBe('confirmed')
    expect(now({ effect: 'suggested', does: 'mark' })).toBe('a suggestion waits at the rule')
    expect(now({ effect: 'point' })).toBe('an open point: the code does it wrong')
    expect(now({ effect: 'marked', does: 'question' })).toBe('an open question for both')
    expect(now({ effect: 'none', answer: 'unknown', does: 'stays_open' })).toBe('stays open')
    expect(now({ effect: 'none' })).toBe('counts for the sample only')
    expect(say(doesOf(row({ state: 'empty', effect: 'taken_back' }), 'taken_back')!.key)).toBe('taken back')
  })
  test('each thing that is not understood has a sentence', () => {
    const words = VERDICT_ROW_PROBLEMS.map((problem) => said(problemWords({ problem, said: 'hmm', expert: 'Kim' }))!)
    expect(words[0]).toBe('“hmm” is not on the list of verdicts.')
    expect(new Set(words).size).toBe(VERDICT_ROW_PROBLEMS.length)
    for (const w of words) expect(w).not.toMatch(/\{\{|specs\./)
    expect(said(problemWords({ problem: 'two_verdicts', said: 'Right', expert: null }))).toBe('The file gives this rule more than one verdict.')
    expect(problemWords({ problem: null, said: '', expert: null })).toBeNull()
  })
})

describe('what is said of the file', () => {
  const at = (iso: string) => iso.slice(0, 10)
  const words = (over: Parameters<typeof file>[0]) => notesOf(file(over), at).map((n) => `${n.is}: ${said(n)}`)
  test('nothing of a file like any other', () => expect(words({})).toEqual([]))
  test('a sample that is over, and rows that stood there twice', () => {
    expect(words({ isLate: true, doubled: 1 })).toEqual(['late: This sample is over. The verdicts still go to the rules, but the figure of the sample stays as it is.', 'doubled: 1 row stood in the file twice, and counts once.'])
  })
  test('who took it over and when, and how far it is', () => {
    const taken = { state: 'taken', takenBy: { id: 'x', name: 'Anna Actuary' }, takenAt: '2026-12-30T10:00:00.000Z' } as const
    expect(words({ ...taken, waiting: 12 })).toEqual(['taken: Anna Actuary took the verdicts over on 2026-12-30.', 'writing: All verdicts count. 12 of them are still being written at their rules.'])
    expect(words({ ...taken, takenBy: null })).toEqual(['taken: The verdicts were taken over on 2026-12-30.'])
  })
  test('what stays after it was taken back is said once the rest is gone', () => {
    const back = { state: 'taken_back', takenBackBy: null, takenBackAt: '2026-12-30T10:00:00.000Z', kept: 2 } as const
    expect(words({ ...back, waiting: 1 })[1]).toBe('removing: No verdict counts any more. 1 is still being taken from its rule.')
    expect(words(back)[1]).toBe('kept: 2 things stay at their rules, because somebody decided them since.')
  })
})

describe('what the API refuses', () => {
  test('each file that cannot be read says what to do, at the field of the file', () => {
    const problems = VERDICT_FILE_FAULTS.map((reason) => verdictProblem(refused(reason, reason === 'other_sample' ? { sample: 3 } : {}, 'validation_failed', 400)))
    for (const p of problems) {
      expect(p.at).toBe('file')
      expect(say(p.key, p.values)).not.toMatch(/\{\{|specs\./)
    }
    expect(new Set(problems.map((p) => p.key)).size).toBe(VERDICT_FILE_FAULTS.length)
  })
  test('the file of another sample leads there', () => {
    const p = verdictProblem(refused('other_sample', { sampleId: 's3', systemId: 'y', sample: 3 }, 'validation_failed', 400))
    expect(say(p.key, p.values)).toBe('These are the rules of sample 3, not of this one.')
    expect(p.other).toEqual({ sampleId: 's3', systemId: 'y', number: 3 })
    expect(verdictProblem(refused('other_sample', { sample: 3 }, 'validation_failed', 400)).other).toBeUndefined()
  })
  test('what changed since is read again', () => {
    for (const reason of ['file_state', 'file_changed', 'file_nothing', 'file_expert', 'file_busy']) expect([reason, verdictProblem(refused(reason)).stale]).toEqual([reason, true])
    expect(verdictProblem(refused('file_many')).stale).toBeUndefined()
    expect(verdictProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x' }))).toMatchObject({ key: 'specs.verdictFiles.error.gone', gone: true })
    expect(verdictProblem(new PlatformApiError({ status: 413, code: 'payload_too_large', message: 'x' }))).toMatchObject({ key: 'specs.verdictFiles.fault.too_large', at: 'file' })
    expect(verdictProblem(new PlatformApiError({ status: 500, code: 'internal', message: 'x' })).key).toMatch(/^specs\.project\.errors\./)
  })
})
