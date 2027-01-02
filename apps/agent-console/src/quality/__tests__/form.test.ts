import { describe, expect, test } from 'bun:test'
import type { Sample } from '../kinds.ts'
import type { OwnValues } from '../words.ts'
import { type Choices, draftOf, expected, expectedOf, firstDraft, firstOf, type JudgeChoice, judgesIn, type KindDraft, MOST_JUDGES, newName, offerOf, partsFor, priceOf, type Problems, type QualityDraft, severityProblem, valueOf, valueProblem, withJudges, withoutJudge, withPart } from '../form.ts'

const good: QualityDraft = { ...firstDraft('en'), agent: 'invoices/refund-agent', judges: ['judge:refund-letter', 'ready:tone@1'] }
const problems = (more: Partial<QualityDraft>): Problems => {
  const found = valueOf({ ...good, ...more })
  return 'problems' in found ? found.problems : {}
}
const value = (more: Partial<QualityDraft> = {}) => {
  const found = valueOf({ ...good, ...more })
  if ('problems' in found) throw new Error(JSON.stringify(found.problems))
  return found.value
}

describe('what a person writes', () => {
  test('becomes what the settings file would say', () => {
    expect(value()).toEqual({ package: 'invoices', agent: 'refund-agent', judges: [{ judge: 'refund-letter' }, { ready: 'tone', version: 1 }], percent: 5, atLeast: 20, atMost: 200, money: '1.00', warnUnder: 4 })
    // nothing written: no least, and nobody is warned for a low score
    expect(value({ atLeast: ' ', warnUnder: '' })).toMatchObject({ atLeast: 0 })
    expect(value({ warnUnder: '' })).not.toHaveProperty('warnUnder')
  })
  test('is the same in German, and as people type it', () => {
    expect(value({ ...firstDraft('de'), agent: good.agent, judges: good.judges })).toEqual(value())
    expect(value({ percent: ' 0,5 ', atMost: '0200', money: '007,50' })).toMatchObject({ percent: 0.5, atMost: 200, money: '7.50' })
    expect(value({ percent: '0' })).toMatchObject({ percent: 0 })
    expect(value({ percent: '100', atMost: '1000', atLeast: '1000', warnUnder: '5', money: '999999.99' })).toMatchObject({ percent: 100, atLeast: 1000, atMost: 1000, warnUnder: 5 })
  })
  test.each([
    ['percent', ['', '101', '-1', '5%', '1e1', 'five']],
    ['atLeast', ['1.5', '1001', '-1']],
    ['atMost', ['', '0', '1.5', '1001']],
    ['money', ['', '0', '0.0000001', '1000000', '-1', '$1']],
    ['warnUnder', ['0.9', '5.1', 'x']],
  ] as const)('%s: what cannot be is said at its field alone', (field, wrong) => {
    for (const text of wrong) expect([text, Object.keys(problems({ [field]: text }))]).toEqual([text, [field]])
  })
  test('a number that can be read in two ways is asked again', () => {
    expect(value({ atMost: '1,000' })).toMatchObject({ atMost: 1000 })
    expect(problems({ money: '1,250' })).toEqual({ money: 'inbox.field.unclear' })
    expect(problems({ percent: '1.000' })).toEqual({ percent: 'inbox.field.unclear' })
  })
  test('an agent and one to ten judges are needed, and the least is not more than the most', () => {
    expect(problems({ agent: '', judges: [] })).toEqual({ agent: 'quality.form.agent.missing', judges: 'quality.form.judges.missing' })
    expect(problems({ judges: Array.from({ length: MOST_JUDGES + 1 }, (_, at) => `judge:j${at}`) })).toEqual({ judges: 'quality.form.judges.many' })
    expect(problems({ judges: Array.from({ length: MOST_JUDGES }, (_, at) => `judge:j${at}`) })).toEqual({})
    expect(problems({ atLeast: '201' })).toEqual({ atLeast: 'quality.form.atLeast.more' })
    // of two mistakes the one behind it is not said before it is one
    expect(problems({ atLeast: '201', atMost: 'x' })).toEqual({ atMost: 'quality.form.atMost.wrong' })
  })
})

const TWO = [{ id: 'judge:refund-letter', severity: null }, { id: 'ready:tone@1', severity: null }]
/** A sample as the Runtime says it. */
const sample = (kind: Sample['kind'], more: object = {}): Sample => ({ kind, covers: kind === 'run' ? ['run', 'answer'] : [kind], judges: TWO, percent: 5, atLeast: 0, atMost: 30, money: null, spentToday: '0', quietMinutes: null, only: null, warnUnder: null, ...more }) as unknown as Sample
const entry = (money: string, ...samples: Sample[]) => ({ package: 'invoices', agent: 'refund-agent', money, samples })

describe('a setting that is there', () => {
  test.each(['en', 'de'] as const)('%s: is read again as it was written', (language) => {
    for (const money of ['0.05', '1.00', '1234.50', '0.001', '0.1234', '12.345', '0.000001'])
      for (const percent of [0, 0.5, 33.333, 100]) {
        const again = valueOf(draftOf(language, entry(money, sample('run', { percent }))))
        expect([money, percent, again]).toMatchObject([money, percent, { value: { percent, atLeast: 0, atMost: 30 } }])
        expect('value' in again && Number(again.value.money)).toBe(Number(money))
      }
  })
  test.each(['en', 'de'] as const)('%s: keeps each kind of work with what is its own', (language) => {
    const severity = { critical: 1 }
    const all = entry('4.00', sample('run', { covers: ['run'], warnUnder: 3.5 }), sample('answer', { money: '0.50', percent: 1 }), sample('talk', { judges: [{ id: 'ready:tone@1', severity }], quietMinutes: 45, atLeast: 2, warnUnder: 4 }), sample('call', { only: 'failed', money: '0.005' }))
    const judges = [{ judge: 'refund-letter' }, { ready: 'tone', version: 1 }]
    expect(valueOf(draftOf(language, all))).toEqual({ value: {
      package: 'invoices', agent: 'refund-agent', judges, percent: 5, atLeast: 0, atMost: 30, money: '4.00', warnUnder: 3.5,
      answers: { judges, percent: 1, atLeast: 0, atMost: 30, money: '0.50' },
      talks: { judges: [{ ready: 'tone', version: 1, severity }], percent: 5, atLeast: 2, atMost: 30, warnUnder: 4, quietMinutes: 45 },
      calls: { judges, percent: 5, atLeast: 0, atMost: 30, money: '0.0050', only: 'failed' },
    } })
  })
  test('without runs says nothing of them', () => {
    const draft = draftOf('en', entry('1.00', sample('talk', { quietMinutes: 30 })))
    expect(draft.isOff).toBe(true)
    expect(valueOf(draft)).toEqual({ value: { package: 'invoices', agent: 'refund-agent', money: '1.00', talks: { judges: [{ judge: 'refund-letter' }, { ready: 'tone', version: 1 }], percent: 5, atLeast: 0, atMost: 30, quietMinutes: 30 } } })
  })
})

describe('several kinds of work in one form', () => {
  const talks = (more: Partial<KindDraft> = {}): KindDraft => ({ ...firstOf('en', 'talks'), judges: ['ready:reached-its-goal@1'], ...more })
  test('what is wrong is said at the field of its own part', () => {
    expect(problems({ more: { talks: talks({ judges: [], percent: 'x' }), calls: { ...firstOf('en', 'calls'), judges: ['ready:tone@1'], atLeast: '300' } } })).toEqual({ 'talks.judges': 'quality.form.judges.missing', 'talks.percent': 'quality.form.percent.wrong', 'calls.atLeast': 'quality.form.atLeast.more' })
    for (const quietMinutes of ['', '4', '10081', '7.5', 'x']) expect([quietMinutes, Object.keys(problems({ more: { talks: talks({ quietMinutes }) } }))]).toEqual([quietMinutes, ['talks.quietMinutes']])
    for (const quietMinutes of ['5', '10080']) expect(problems({ more: { talks: talks({ quietMinutes }) } })).toEqual({})
  })
  test('one kind may have less money than all of them, and not more', () => {
    expect(problems({ money: '1.00', more: { talks: talks({ money: '1.00' }) } })).toEqual({})
    expect(problems({ money: '1.00', more: { talks: talks({ money: '1.01' }) } })).toEqual({ 'talks.money': 'quality.form.money.more' })
    // of two mistakes the one behind it is not said before it is one
    expect(problems({ money: 'x', more: { talks: talks({ money: '2' }) } })).toEqual({ money: 'quality.form.money.wrong' })
  })
  test('nothing at all is no choice, and the runs alone may be left out', () => {
    expect(problems({ isOff: true })).toEqual({ parts: 'quality.form.parts.missing' })
    expect(problems({ isOff: true, more: { talks: undefined } })).toEqual({ parts: 'quality.form.parts.missing' })
    expect(problems({ isOff: true, judges: [], more: { talks: talks() } })).toEqual({})
  })
  test('stand there for what the agent does, and for what somebody has set before', () => {
    const ids = (does: Choices[number]['does'], draft: Partial<QualityDraft> = {}) => partsFor({ does }, draft).map(({ id, kinds }) => `${id}:${kinds.join('+')}`)
    expect(ids(['run'])).toEqual(['first:run'])
    expect(ids(['answer', 'talk'])).toEqual(['first:answer', 'talks:talk'])
    expect(ids(['run', 'answer', 'talk', 'call'])).toEqual(['first:run+answer', 'answers:answer', 'talks:talk', 'calls:call'])
    expect(ids(['run', 'answer'], { more: { answers: talks() } })).toEqual(['first:run', 'answers:answer'])
    // the release of today does something else
    expect(ids(['run'], { more: { talks: talks(), calls: { ...firstOf('en', 'calls') } } })).toEqual(['first:run', 'talks:talk', 'calls:call'])
    expect(ids(['answer'], { isOff: true, more: { answers: talks() } })).toEqual(['answers:answer'])
    // apart from what? It works in no workflow
    const isAlone = (does: Choices[number]['does'], draft: Partial<QualityDraft>) => partsFor({ does }, draft).find(({ id }) => id === 'answers')?.isAlone
    expect([isAlone(['answer'], { isOff: true, more: { answers: talks() } }), isAlone(['run', 'answer'], { isOff: true, more: { answers: talks() } })]).toEqual([true, undefined])
    expect(ids([], { isOff: true, more: { talks: talks() } })).toEqual(['talks:talk'])
  })
  test('answers that become apart take the judges with them that look at answers', () => {
    const judges = [{ id: 'judge:refund-letter', kinds: ['run'] }, { id: 'ready:tone@1', kinds: ['run', 'answer'] }, { id: 'ready:only@1', kinds: ['answer'] }] as unknown as JudgeChoice[]
    const before = { ...good, judges: ['judge:refund-letter', 'ready:tone@1', 'ready:only@1', 'judge:gone'], severities: { 'ready:tone@1': { high: 1 }, 'ready:only@1': { low: 2 } }, percent: '7' }
    const apart = withPart(before, 'answers', true, 'en', judges)
    expect([apart.judges, apart.severities]).toEqual([['judge:refund-letter', 'ready:tone@1', 'judge:gone'], { 'ready:tone@1': { high: 1 } }])
    expect(apart.more?.answers).toMatchObject({ judges: ['ready:tone@1', 'ready:only@1'], severities: before.severities, percent: '7', money: '' })
    expect(valueOf(withPart(apart, 'answers', false, 'en', judges))).toEqual(valueOf({ ...before, judges: apart.judges, severities: apart.severities }))
  })
  test('each says what it costs, and all of them together', () => {
    const judge = (id: string, kinds: string[], costUsd: number | null, costOf = {}) => ({ id, title: id, kinds, costUsd, costOf: { talk: null, call: null, ...costOf }, scale: null, fits: null })
    const agent = { does: ['run', 'answer', 'talk', 'call'], tools: 3, aDay: { run: 100, answer: 300, talk: 40, call: 1000 }, judges: [judge('judge:a', ['run', 'answer', 'talk'], 0.01, { talk: 0.05 }), judge('ready:c@1', ['call'], null, { call: 0.002 })], others: [] } as unknown as Choices[number]
    const [first, whole, calls] = [{ ...good, judges: ['judge:a'] }, talks({ judges: ['judge:a'], percent: '10', atLeast: '5' }), { ...firstOf('en', 'calls'), judges: ['ready:c@1'], percent: '0', atLeast: '5' }]
    const found = expectedOf(agent, { ...first, more: { talks: whole, calls } }, new Map())
    expect(found.parts).toEqual({ first: { runs: 400, judged: 20, costUsd: expect.closeTo(0.2), forMoney: 20 }, talks: { runs: 40, judged: 5, costUsd: expect.closeTo(0.25), forMoney: 5 }, calls: { runs: 1000, judged: 15, costUsd: expect.closeTo(0.03), forMoney: 15 } })
    expect(found.all).toBeCloseTo(0.48)
    // answers apart are not counted twice
    expect(expectedOf(agent, { ...first, more: { answers: talks({ judges: ['judge:a'] }) } }, new Map()).parts).toMatchObject({ first: { runs: 100 }, answers: { runs: 300 } })
    // the money of one kind is the one that counts for it
    expect(expectedOf(agent, { ...first, more: { talks: { ...whole, money: '0.1' } } }, new Map()).parts.talks).toMatchObject({ forMoney: 2 })
    // with a mistake in one of them nobody knows the whole
    expect(expectedOf(agent, { ...first, more: { talks: { ...whole, percent: 'x' } } }, new Map())).toMatchObject({ all: null })
    expect(Object.keys(expectedOf(agent, { ...first, more: { talks: { ...whole, percent: 'x' } } }, new Map()).parts)).toEqual(['first'])
  })
  test('a judge stands only where it has something to look at, with what it costs there', () => {
    const judges = [{ id: 'a', kinds: ['run', 'talk'], costUsd: 1, costOf: { talk: 5, call: null } }, { id: 'b', kinds: ['call'], costUsd: null, costOf: { talk: null, call: 2 } }] as unknown as JudgeChoice[]
    const of = (kind: 'run' | 'answer' | 'talk' | 'call') => judgesIn(judges, { kinds: [kind] }).map(({ id, costUsd }) => [id, costUsd])
    expect([of('run'), of('answer'), of('talk'), of('call')]).toEqual([[['a', 1]], [], [['a', 5]], [['b', 2]]])
  })
})

describe('the name of a new entry', () => {
  test('says whose work it is, and is none that somebody has or had', () => {
    const of = { package: 'invoices', agent: 'refund-agent' }
    expect(newName(of, new Set())).toBe('invoices-refund-agent')
    expect(newName(of, new Set(['invoices-refund-agent', 'invoices-refund-agent-3']))).toBe('invoices-refund-agent-2')
  })
  test('is one that the Runtime takes, however long the two are', () => {
    const of = { package: 'p'.repeat(60), agent: 'Agent.One_two' }
    const [first, second] = [newName(of, new Set()), newName(of, new Set([newName(of, new Set())]))]
    expect(first).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
    expect(second).toMatch(/^p{60}-a-2$|^[a-z0-9-]{62}-2$/)
    expect(second).toHaveLength(64)
  })
})

describe('what a day is going to bring', () => {
  const judges = [{ id: 'judge:a', costUsd: 0.01 }, { id: 'ready:tone@1', costUsd: 0.03 }, { id: 'judge:short', costUsd: 0 }, { id: 'judge:new', costUsd: null }]
  const of = (runsADay: number, more: object = {}) => expected({ runsADay, judges }, { judges: ['judge:a', 'ready:tone@1'], percent: 5, atLeast: 20, atMost: 200, money: '1.00', ...more })
  test('the share, at least so many and at most so many, and never more than there are', () => {
    expect([0, 0.4, 7, 100, 1000, 100_000].map((runs) => of(runs).judged)).toEqual([0, 0.4, 7, 20, 50, 200])
    expect(of(100, { atLeast: 0 }).judged).toBe(5)
    expect(of(100, { percent: 0, atLeast: 0 }).judged).toBe(0)
  })
  test('what it costs, and for how many of them the money is enough', () => {
    expect(of(100)).toMatchObject({ costUsd: 0.8, forMoney: 20 })
    expect(of(1000)).toMatchObject({ costUsd: 2, forMoney: 25 })
    expect(of(1000, { judges: ['judge:short'], money: '0.01' })).toMatchObject({ costUsd: 0, forMoney: 50 })
    expect(of(1000, { judges: ['judge:a', 'judge:new'] })).toMatchObject({ costUsd: null, forMoney: 0 })
  })
})

describe('how bad a finding is', () => {
  const LEVELS = { least: 1, most: 5, goodFrom: 4 }
  const scales = new Map([['judge:refund-letter', LEVELS], ['ready:tone@1', LEVELS]])
  test('goes with each judge that says it, and comes back the same', () => {
    const severities = { 'ready:tone@1': { critical: 1, medium: 3 }, 'judge:gone': { critical: 1 } }
    expect(value({ severities }).judges).toEqual([{ judge: 'refund-letter' }, { ready: 'tone', version: 1, severity: { critical: 1, medium: 3 } }])
    expect(draftOf('en', entry('1.00', sample('run', { judges: [TWO[0], { id: 'ready:tone@1', severity: { critical: 1 } }] }))).severities).toEqual({ 'ready:tone@1': { critical: 1 } })
  })
  test('is refused where a result can never be, or says nothing', () => {
    const wrong = (severity: object) => {
      const found = valueOf({ ...good, severities: { 'ready:tone@1': severity } }, scales)
      return 'problems' in found ? found.problems : {}
    }
    for (const severity of [{ critical: 4 }, { critical: 0 }, { critical: 1.5 }, { critical: Number.NaN }, { critical: 2, high: 2 }, { high: 3, medium: 1 }]) expect([severity, wrong(severity)]).toEqual([severity, { judges: 'quality.form.severity.wrong' }])
    for (const severity of [{ critical: 3 }, { critical: 1, high: 2, medium: 3 }, { low: 3 }]) expect([severity, wrong(severity)]).toEqual([severity, {}])
    expect([severityProblem({ critical: 9 }, LEVELS), severityProblem({ critical: 3, high: 2 }, LEVELS), severityProblem({ critical: 9 }, null)]).toEqual([{ why: 'outside' }, { why: 'further', severity: 'high' }, null])
  })
  test('begins with what the program proposes, and nobody loses what they said', () => {
    const more = [{ id: 'ready:leaks-nothing@1', proposed: { critical: 0 } }, { id: 'ready:tone@1', proposed: { medium: 2 } }, { id: 'judge:own', proposed: null }]
    const one: QualityDraft = withJudges<QualityDraft>({ ...good, severities: { 'ready:tone@1': { high: 1 } } }, more)
    expect([one.judges, one.severities]).toEqual([['judge:refund-letter', 'ready:tone@1', 'ready:leaks-nothing@1', 'judge:own'], { 'ready:leaks-nothing@1': { critical: 0 }, 'ready:tone@1': { high: 1 } }])
    const less = withoutJudge(one, 'ready:tone@1')
    expect([less.judges, less.severities]).toEqual([['judge:refund-letter', 'ready:leaks-nothing@1', 'judge:own'], { 'ready:leaks-nothing@1': { critical: 0 } }])
  })
})

describe('the own values of a program', () => {
  const FILE = { tolerance: '0.01', least: 3, strict: false, words: ['toxic', 'poison'] }
  const programs = new Map([['judge:refund-letter', FILE]])
  const own = (values: object, id = 'judge:refund-letter') => valueOf({ ...good, values: { [id]: values } as QualityDraft['values'] }, new Map(), programs)
  test('go with their judge, and come back the same', () => {
    const values = { tolerance: '0.05', words: ['toxic'] }
    expect(own(values)).toMatchObject({ value: { judges: [{ judge: 'refund-letter', values }, { ready: 'tone', version: 1 }] } })
    expect(value().judges).toEqual([{ judge: 'refund-letter' }, { ready: 'tone', version: 1 }])
    const read = draftOf('en', entry('1.00', sample('run', { judges: [{ ...TWO[0]!, values }, TWO[1]!] as never }), sample('talk', { judges: [{ ...TWO[0]!, values: { least: 4 } }] as never })))
    expect([read.values, read.more?.talks?.values]).toEqual([{ 'judge:refund-letter': values }, { 'judge:refund-letter': { least: 4 } }])
    expect(valueOf(read)).toMatchObject({ value: { judges: [{ judge: 'refund-letter', values }, { ready: 'tone', version: 1 }], talks: { judges: [{ judge: 'refund-letter', values: { least: 4 } }] } } })
  })
  test('of another kind than in the file are refused, and those that the program does not have any more hold nobody up', () => {
    for (const wrong of [{ least: 'three' }, { least: '3' }, { tolerance: '  ' }, { strict: 'yes' }, { words: ['toxic', ' '] }, { words: 'toxic' }]) expect([wrong, own(wrong)]).toEqual([wrong, { problems: { judges: 'quality.form.values.wrong' } }])
    for (const right of [{ least: 0 }, { tolerance: '1' }, { strict: true }, { words: [] }, { gone: 'x' }]) expect([right, 'value' in own(right)]).toEqual([right, true])
    // the release at work does not have this judge, so nobody can say what fits
    expect('value' in own({ anything: 1 }, 'judge:gone')).toBeTrue()
    expect([valueProblem({ least: 'x' }, FILE), valueProblem({}, FILE)]).toEqual([{ name: 'least' }, null])
  })
  test('go away with their judge, and with the answers when these are judged apart', () => {
    const values: Record<string, OwnValues> = { 'judge:refund-letter': { least: 4 }, 'ready:tone@1': { least: 5 } }
    expect(withoutJudge({ ...good, values }, 'judge:refund-letter').values).toEqual({ 'ready:tone@1': { least: 5 } })
    const judges = [{ id: 'judge:refund-letter', kinds: ['run'] }, { id: 'ready:tone@1', kinds: ['run', 'answer'] }] as unknown as JudgeChoice[]
    const apart = withPart({ ...good, values }, 'answers', true, 'en', judges)
    expect(apart.more?.answers?.values).toEqual({ 'ready:tone@1': { least: 5 } })
  })
})

describe('which judges stand where', () => {
  const one = (id: string, state: string | null, costUsd: number | null = 0.01) => ({ id, title: id, costUsd, fits: state === null ? null : { state, why: 'has_tools', what: null, count: 2 } }) as unknown as JudgeChoice
  const judges = [one('judge:own', null), one('ready:a@1', 'offered'), one('ready:b@1', 'possible'), one('ready:c@1', 'nothing')]
  const others = [{ ready: 'd', title: 'd', why: 'no_tools' as const, what: null, count: 0 }]
  const ids = (taken: string[]) => Object.values(offerOf({ judges, others }, taken)).map((group: ReadonlyArray<{ id: string }>) => group.map(({ id }) => id))
  test('the ones that see nothing are not offered, but stay where they are taken', () => {
    expect(ids([])).toEqual([['judge:own'], ['ready:a@1'], ['ready:b@1'], ['ready:c@1', 'd']])
    expect(ids(['ready:c@1'])).toEqual([['judge:own'], ['ready:a@1'], ['ready:b@1', 'ready:c@1'], ['d']])
    expect(Object.values(offerOf({ judges: [], others: [] }, []))).toEqual([[], [], [], []])
  })
  test('what several of them cost for a hundred runs, and nobody knows it when the price of one is missing', () => {
    expect([priceOf([]), priceOf([one('a', null, 0.002), one('b', null, 0.001), one('c', null, 0)]), priceOf([one('a', null), one('b', null, null)])]).toEqual([0, expect.closeTo(0.3), null])
  })
})
