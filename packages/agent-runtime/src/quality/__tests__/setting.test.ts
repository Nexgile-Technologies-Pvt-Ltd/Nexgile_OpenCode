import { describe, expect, test } from 'bun:test'
import { keyOfJudge, MOST_JUDGES, type Quality, qualitySchema, twiceIn } from '../setting.ts'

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
    expect((usual.judges as Quality['judges']).map(keyOfJudge)).toEqual(['ready:answers-question@1', 'judge:polite'])
  })
  test('of two entries about one agent, the first name counts in every program', () => {
    const [a, b, c] = [usual, usual, { ...usual, agent: 'other' }] as Quality[]
    expect(twiceIn({ b: b!, a: a!, c: c! })).toEqual([{ key: 'b', other: 'a' }])
    expect(twiceIn({ a: a!, c: c! })).toEqual([])
  })
})
