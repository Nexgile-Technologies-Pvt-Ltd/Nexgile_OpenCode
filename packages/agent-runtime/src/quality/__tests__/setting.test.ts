import { describe, expect, test } from 'bun:test'
import { keyOfJudge, lotFor, lotsOf, MOST_JUDGES, type Quality, qualitySchema, twiceIn } from '../setting.ts'

const usual = { package: 'helpdesk', agent: 'answer', judges: [{ ready: 'answers-question', version: 1 }, { judge: 'polite' }], percent: 5, atLeast: 2, atMost: 20, money: '1.00', warnUnder: 4 }
const problems = (value: unknown): string[] => (qualitySchema.safeParse(value).error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`)

describe('which work of an agent is judged', () => {
  test('is read as it is written, and what may be left out has a usual value', () => {
    expect(qualitySchema.parse(usual)).toEqual(usual as Quality)
    const { atLeast: _, warnUnder: __, ...short } = usual
    expect(qualitySchema.parse(short)).toEqual({ ...short, atLeast: 0 } as Quality)
    expect(problems({ ...usual, percent: 0, atLeast: 0, atMost: 1 })).toEqual([])
    expect(problems({ ...usual, percent: 100, atMost: 1_000, warnUnder: 5, money: '999999.99' })).toEqual([])
  })
  test('says which field is wrong, and why', () => {
    expect(problems({ ...usual, percent: 101 })).toEqual([expect.stringMatching(/^percent: /)])
    expect(problems({ ...usual, atMost: 1_001 })).toEqual([expect.stringMatching(/^atMost: /)])
    expect(problems({ ...usual, atLeast: 21 })).toEqual(['atLeast: is more than "atMost", which is 20'])
    expect(problems({ ...usual, warnUnder: 0.9 })).toEqual([expect.stringMatching(/^warnUnder: /)])
    expect(problems({ ...usual, more: 1 })).toHaveLength(1)
    for (const money of ['0', '-1', '1,00', '', 'much', '1000000', 1]) expect(problems({ ...usual, money })).toEqual([expect.stringMatching(/^money: write an amount/)])
    expect(problems({ ...usual, agent: undefined })).toEqual([expect.stringMatching(/^agent: /)])
  })
  test('names one to ten judges, each once and in one way', () => {
    const judges = (...all: unknown[]) => problems({ ...usual, judges: all })
    expect(judges()).toEqual(['judges: names no judge'])
    const many = Array.from({ length: MOST_JUDGES + 1 }, (_, index) => ({ judge: `judge-${index}` }))
    expect([judges(...many.slice(1)), judges(...many).length]).toEqual([[], 1])
    expect(judges({ judge: 'polite' }, { judge: 'polite' })).toEqual(['judges.1: is there twice'])
    expect(judges({})).toEqual(['judges.0: names one judge: "judge" with a file of the package, or "ready" with its "version"'])
    expect(judges({ judge: 'polite', ready: 'tone', version: 1 })).toHaveLength(1)
    expect(judges({ judge: 'polite', version: 1 })).toEqual(['judges.0.version: belongs only to a ready judge: a file of the package goes with its release'])
    expect(judges({ ready: 'tone' })).toEqual(['judges.0.version: is missing. An update of the program then changes no score'])
    expect(judges({ ready: 'tone', version: 99 })).toEqual(['judges.0.version: is not a version of "tone" that this program knows'])
    expect(judges({ ready: 'nobody', version: 1 })).toHaveLength(1)
    // nobody has written down the right answer to a real case
    expect(judges({ ready: 'same-meaning', version: 1 })).toEqual(['judges.0.ready: compares with an answer that is known to be right, and of a real case nobody knows one'])
  })
  test('says how bad a result is, up to which one, and never of one that is good', () => {
    const severity = (value: unknown, one: object = { ready: 'tone', version: 1 }) => problems({ ...usual, judges: [{ ...one, severity: value }] })
    expect(severity({ critical: 1, high: 2, low: 3 })).toEqual([])
    expect(severity({ critical: 0 }, { ready: 'leaks-nothing', version: 1 })).toEqual([])
    // "tone" is good from 4 on, and gives 1 at least
    expect(severity({ critical: 4 })).toEqual(['judges.0.severity.critical: is no result of this judge that is not good'])
    expect(severity({ high: 0, low: 3 })).toEqual(['judges.0.severity.high: is no result of this judge that is not good'])
    expect(severity({ critical: 2, high: 1 })).toEqual([expect.stringMatching(/^judges\.0\.severity\.high: "critical" goes up to 2 already/)])
    expect(severity({})).toHaveLength(1)
    expect(severity({ low: 3, terrible: 1 })).toEqual([expect.stringMatching(/^judges\.0\.severity: /)])
    // of a file of the package, only its release knows the scale
    expect(severity({ critical: 7 }, { judge: 'polite' })).toEqual([])
  })
  test('a judge has one name in the database, with its version when it comes with the program', () => {
    expect((usual.judges as NonNullable<Quality['judges']>).map(keyOfJudge)).toEqual(['ready:answers-question@1', 'judge:polite'])
  })
  test('of two entries about one agent, the first name counts in every program', () => {
    const [a, b, c] = [usual, usual, { ...usual, agent: 'other' }] as Quality[]
    expect(twiceIn({ b: b!, a: a!, c: c! })).toEqual([{ key: 'b', other: 'a' }])
    expect(twiceIn({ a: a!, c: c! })).toEqual([])
  })
})

describe('which kinds of work are judged (EVA-3)', () => {
  const { package: name, agent, money, judges: _, percent: __, atLeast: ___, atMost: ____, warnUnder: _____ } = { ...usual }
  const who = { package: name, agent, money }
  const part = (ready: string) => ({ judges: [{ ready, version: 1 }], percent: 10, atMost: 50 })
  const answers = part('answers-question')
  const talks = part('reached-the-goal')
  const calls = part('gave-the-right-values')
  const lots = (value: unknown) => lotsOf(qualitySchema.parse(value)).map(({ kind, covers, judges, ...one }) => ({ kind, covers: covers.join(), judges: judges.map(keyOfJudge).join(), ...one }))

  test('are runs and answers together, as before, until the answers get a lot of their own', () => {
    const base = { percent: 5, atLeast: 2, atMost: 20, money: null, warnUnder: 4, quietMinutes: 30, only: 'all' as const }
    expect(lots(usual)).toEqual([{ kind: 'run', covers: 'run,answer', judges: 'ready:answers-question@1,judge:polite', ...base }])
    expect(lots({ ...usual, answers: { ...answers, atLeast: 5, money: '0.5', warnUnder: 3 } })).toEqual([
      { kind: 'answer', covers: 'answer', judges: 'ready:answers-question@1', percent: 10, atLeast: 5, atMost: 50, money: '0.5', warnUnder: 3, quietMinutes: 30, only: 'all' },
      { kind: 'run', covers: 'run', judges: 'ready:answers-question@1,judge:polite', ...base },
    ])
  })
  test('can be only conversations, only calls, or all four, and each has what is usual where nothing is said', () => {
    expect(lots({ ...who, talks })).toEqual([{ kind: 'talk', covers: 'talk', judges: 'ready:reached-the-goal@1', percent: 10, atLeast: 0, atMost: 50, money: null, warnUnder: undefined, quietMinutes: 30, only: 'all' }])
    expect(lots({ ...who, calls: { ...calls, only: 'changes' } })).toMatchObject([{ kind: 'call', only: 'changes' }])
    const all = qualitySchema.parse({ ...usual, answers, talks: { ...talks, quietMinutes: 5 }, calls })
    expect(lotsOf(all).map(({ kind }) => kind)).toEqual(['answer', 'run', 'talk', 'call'])
    expect((['run', 'answer', 'talk', 'call'] as const).map((kind) => lotFor(all, kind)?.kind)).toEqual(['run', 'answer', 'talk', 'call'])
    const base = qualitySchema.parse(usual)
    expect((['run', 'answer', 'talk', 'call'] as const).map((kind) => lotFor(base, kind)?.kind)).toEqual(['run', 'run', undefined, undefined])
  })
  test('without any, or with half of what the runs need, it says what is missing', () => {
    expect(problems(who)).toEqual(['judges: is missing', 'percent: is missing', 'atMost: is missing'])
    const half = 'is missing. Write "judges", "percent" and "atMost" for the runs, or none of them'
    expect(problems({ ...who, talks, percent: 5 })).toEqual([`judges: ${half}`, `atMost: ${half}`])
    expect(problems({ ...who, talks, warnUnder: 4 })).toHaveLength(3)
    expect(problems({ ...who, talks, atLeast: 0 })).toHaveLength(3)
    expect(problems({ package: name, agent, talks })).toEqual([expect.stringMatching(/^money: write an amount/)])
  })
  test('ask only judges that can look at this kind of work', () => {
    expect(problems({ ...who, answers: part('reached-the-goal') })).toEqual(['answers.judges.0.ready: does not look at single answers. It looks at runs and whole conversations'])
    expect(problems({ ...who, talks: part('answers-question') })).toEqual(['talks.judges.0.ready: does not look at whole conversations. It looks at runs and single answers'])
    expect(problems({ ...who, calls: part('tone') })).toEqual(['calls.judges.0.ready: does not look at calls of tools. It looks at runs, single answers, and whole conversations'])
    expect(problems({ ...who, calls: part('same-meaning') })).toEqual([expect.stringMatching(/^calls\.judges\.0\.ready: compares with an answer/)])
    // what a file of the package can look at, only its release knows; and the lot of the runs is as it was
    expect(problems({ ...who, calls: { ...calls, judges: [{ judge: 'polite' }] } })).toEqual([])
    expect(problems({ ...usual, judges: [{ ready: 'reached-the-goal', version: 1 }] })).toEqual([])
  })
  test('have limits of their own inside the money for all', () => {
    expect(problems({ ...who, talks: { ...talks, money: '1.00' }, calls: { ...calls, money: '1.01' } })).toEqual(['calls.money: is more than the money for all kinds of work together, which is 1.00'])
    expect(problems({ ...who, talks: { ...talks, atLeast: 51 } })).toEqual(['talks.atLeast: is more than "atMost", which is 50'])
    expect(problems({ ...who, talks: { ...talks, judges: [...talks.judges, ...talks.judges] } })).toEqual(['talks.judges.1: is there twice'])
    for (const quietMinutes of [4, 10_081, 5.5]) expect(problems({ ...who, talks: { ...talks, quietMinutes } })).toEqual([expect.stringMatching(/^talks\.quietMinutes: /)])
    expect(problems({ ...who, talks: { ...talks, quietMinutes: 5 } })).toEqual([])
    expect(problems({ ...who, talks: { ...talks, quietMinutes: 10_080 } })).toEqual([])
    expect(problems({ ...who, calls: { ...calls, only: 'some' } })).toEqual([expect.stringMatching(/^calls\.only: /)])
    expect(problems({ ...who, answers: { ...answers, quietMinutes: 30 } })).toHaveLength(1)
  })
})
