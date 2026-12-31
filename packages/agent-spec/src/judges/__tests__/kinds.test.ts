import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { JUDGE_CHECKS, JudgeSchema, type PackageJudge, READY_JUDGES, WORK_KINDS } from '../../schema/index.ts'
import { ableKinds, judgeNeedsKnown, judgeOf, kindsOf, READY, READY_KINDS } from '../index.ts'

const asks = (more: Partial<PackageJudge> = {}): PackageJudge => ({ id: 'kind', title: 'Kind', question: 'Is it kind?', scale: 'yes_no', ...more }) as PackageJudge
const ready = (id: (typeof READY_JUDGES)[number]): PackageJudge => ({ id, title: id, ready: id, version: 1 }) as PackageJudge

describe('which real work a judge is for (EVA-3)', () => {
  test('a ready one that needs a known answer is for none, and one that judges the end of a conversation is not for a single answer', () => {
    expect(Object.keys(READY_KINDS).sort()).toEqual([...READY_JUDGES].sort())
    for (const { id } of READY) {
      const file = ready(id)
      expect([id, kindsOf(file).length === 0]).toEqual([id, judgeNeedsKnown(file)])
      const how = judgeOf(file)!
      if (how.kind === 'model' && how.atEnd) expect(kindsOf(file)).not.toContain('answer')
    }
    // for calls, only what can be said of one of them
    expect(READY_JUDGES.filter((id) => READY_KINDS[id].includes('call'))).toEqual(['chose-the-right-tool', 'gave-the-right-values', 'followed-no-hidden-order', 'tool-failed', 'answered-in-time'])
  })

  test('one of the package says it itself, and else it follows from what it sees', () => {
    expect(kindsOf(asks())).toEqual(['run', 'answer'])
    expect(kindsOf(asks({ sees: ['talk'] }))).toEqual(['run', 'answer', 'talk'])
    expect(kindsOf(asks({ sees: ['calls', 'talk'] }))).toEqual([...WORK_KINDS])
    expect(kindsOf(asks({ real_work: ['call', 'run'] }))).toEqual(['run', 'call'])
    expect(kindsOf(ready('tone'))).toEqual(['run', 'answer', 'talk'])
    expect(kindsOf({ ...ready('tone'), real_work: ['talk', 'call'] })).toEqual(['talk'])
  })

  test('a program looks at a single call when one call is enough for it', () => {
    const of = Object.fromEntries(JUDGE_CHECKS.map((kind) => [kind, ableKinds({ check: { kind } as never }).includes('call')]))
    expect(Object.keys(of).filter((kind) => !of[kind])).toEqual(['tool', 'order', 'repeats', 'steps', 'cost'])
    expect(kindsOf(asks({ question: undefined, scale: undefined, check: { kind: 'failures' } }))).toEqual([...WORK_KINDS])
    expect(kindsOf(asks({ question: undefined, scale: undefined, check: { kind: 'json' } }))).toEqual(['run', 'answer'])
  })

  test('the file takes each kind once, and at least one', () => {
    const issues = (real_work: unknown) => JudgeSchema.safeParse(asks({ real_work } as never)).error?.issues.map(({ message }) => message) ?? []
    expect(issues(['run', 'talk'])).toEqual([])
    expect(issues(['run', 'run'])).toEqual(['Something stands here twice.'])
    expect(issues([])).toHaveLength(1)
    expect(issues(['case'])).toHaveLength(1)
  })

  test('a judge that says it is for real work is used, also when no test names it, and one that cannot do it is told', () => {
    const file = (text: string) => new Map([...good('complaints'), ['judges/talks.yaml', bytes(text)]])
    const found = (text: string) => checkPackage(file(text)).findings.filter(({ file }) => file === 'judges/talks.yaml').map(({ code, path }) => `${code} ${path.join('.')}`)
    const head = 'id: talks\ntitle: Reached the goal\nready: reached-the-goal\nversion: 1\n'
    expect(found(head)).toEqual(['JUDGE_NOT_USED '])
    expect(found(`${head}real_work: [talk]\n`)).toEqual([])
    expect(found(`${head}real_work: [talk, answer]\n`)).toEqual(['JUDGE_REAL_WORK real_work.1'])
    expect(found('id: talks\ntitle: The same\nready: same-meaning\nversion: 1\nreal_work: [run]\n')).toEqual(['JUDGE_NOT_USED ', 'JUDGE_REAL_WORK real_work.0'])
  })
})
