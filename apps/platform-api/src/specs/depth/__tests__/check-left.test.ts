/** DPH-5: which flags a page gets of what its check left open. */
import { describe, expect, test } from 'bun:test'
import { newCourse, type AskedQuestion, type CaseCourse, type FindingCourse, type RequirementCourse } from '@nexgile/spec-model/depth-course'
import { besideOwn, flagsLeft, type LeftFlag } from '../check-left.ts'

const NAMES = new Map([['limits', 'Limits'], ['done_twice', 'Done twice'], ['no_right', 'No right']])
const question = (text: string, key = text): AskedQuestion => ({ question: text, why: 'No source says it.', answers: [], who: null, key, reasons: null })
const finding = (over: Partial<FindingCourse>): FindingCourse => ({ kind: 'contradicts', where: '1.1', words: 'a', other: null, why: 'It says something else.', is: 'told', said: '', offer: null, question: null, ...over })
function row(title: string, cases: Record<string, Partial<CaseCourse>>, findings: FindingCourse[] = []) {
  const course: RequirementCourse = newCourse(Object.keys(cases))
  for (const [id, over] of Object.entries(cases)) course.cases[id] = { ...course.cases[id]!, ...over }
  return { anchor: title.split(':')[0]!, title, course: { ...course, findings } }
}

describe('the flags of what a check left', () => {
  test('nothing is left of a requirement whose cases are answered or not needed, and whose findings were settled', () => {
    expect(flagsLeft([], NAMES)).toEqual([])
    expect(flagsLeft([row('R1', { limits: { is: 'answered' }, no_right: { is: 'not_needed' } }, [finding({ is: 'none' }), finding({ is: 'changed' })])], NAMES)).toEqual([])
  })
  test('one question of several cases, requirements and findings is one flag, at the requirement that asked first; the page’s own question is one too', () => {
    const q = question('How long?')
    const flags = flagsLeft([row('R1', { limits: { is: 'question', question: q }, done_twice: { is: 'question', question: q } }), row('R2', { limits: { is: 'question', question: q }, no_right: { is: 'question', at: { where: 'Q1', words: 'Who may?' } } }, [finding({ is: 'question', question: q })])], NAMES)
    expect(flags).toEqual([{ kind: 'missing', reason: 'asked', anchor: 'R1', text: 'How long?' }, { kind: 'missing', reason: 'asked', anchor: 'R2', text: 'Who may?' }])
  })
  test('cases without an answer are one flag for each requirement, by the names of the project; what nobody got to is one for the page', () => {
    const flags = flagsLeft([row('R1: Pay', { limits: { is: 'gap' }, done_twice: { is: 'gap' }, no_right: { is: 'answered' } }), row('R2: Send', { limits: { is: 'not_looked' } }), row('R3: Track', { limits: { is: 'not_looked' }, no_right: { is: 'gap' } })], NAMES)
    expect(flags).toEqual([
      { kind: 'missing', reason: 'cases', anchor: 'R1', text: 'R1: Pay: Limits, Done twice' },
      { kind: 'missing', reason: 'cases', anchor: 'R3', text: 'R3: Track: No right' },
      { kind: 'unclear', reason: 'unlooked', anchor: null, text: 'R2: Send, R3: Track' },
    ])
  })
  test('a case that the project switched off since is asked of nobody', () => {
    const q = question('How long?')
    const rows = [row('R1', { gone: { is: 'gap' }, limits: { is: 'answered' } }), row('R2', { gone: { is: 'question', question: q } }), row('R3', { gone: { is: 'not_looked' } })]
    expect(flagsLeft(rows, NAMES)).toEqual([])
  })
  test('a mistake stands at its line; one that is only in the sources stands at the requirement', () => {
    const flags = flagsLeft([row('R1', {}, [finding({}), finding({ kind: 'twice', where: 'source:handbook.md', why: 'Two rules.' }), finding({ kind: 'left_out', where: '1.2', why: 'Lost.' }), finding({ kind: 'not_asked', where: '1.3', why: 'Nobody asked.' })])], NAMES)
    expect(flags.map((f) => [f.kind, f.reason, f.anchor])).toEqual([['contradicts', 'told', '1.1'], ['twice', 'told', 'R1'], ['missing', 'told', '1.2'], ['unclear', 'told', '1.3']])
  })
  test('what the page asks itself is not flagged a second time, in other marks and capitals or within a longer question; a mistake always is', () => {
    const asks = (text: string, reason: LeftFlag['reason'] = 'asked'): LeftFlag => ({ kind: 'missing', reason, anchor: '1.1', text })
    const left = [asks('How long is a voucher good'), asks('Who may lend a key?'), asks('When?'), asks('Who may lend a key?', 'told')]
    expect(besideOwn(left, ['HOW LONG is a voucher good, in days?', 'When does it end?', ''])).toEqual([left[1]!, left[2]!, left[3]!])
    expect(besideOwn(left, ['Who may lend a key', 'when'])).toEqual([left[0]!, left[3]!])
    expect(besideOwn(left, [])).toEqual(left)
  })
})
