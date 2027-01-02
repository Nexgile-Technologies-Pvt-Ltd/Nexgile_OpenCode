import { describe, expect, test } from 'bun:test'
import {
  asksTheMap, bestValue, changeBetween, changeOf, dayIn, filesNamedBy, goalInputSchema, goalRoundText, goalSchema, goalWakeLine, honestReport, isAskedOnce, isNamedBy, isOfTime, isReached, jitterOf, measureWords, middleOf, moneyPart, moreFor, nextRoundAt,
  notAfterCounting, numberAt, outcomeNow, printedNumber, scriptsNamedBy, shownNumber, spentInWeek, stillRounds, verdictOf, weekAt, withUnit,
  type Goal, type GoalFile, type GoalInput, type GoalRound, type GoalTry, type GoalValue,
} from '../goals.ts'

const INPUT: GoalInput = {
  title: 'The build of main takes under 10 minutes', measure: { kind: 'command', command: './ci/duration.sh' }, runs: 3, unit: 'min', way: 'under', target: 10,
  until: '2027-03-31', guards: [{ name: 'Number of tests', measure: { kind: 'command', command: './ci/count.sh' }, way: 'not_below', from: 120 }],
  every: 'week', day: 1, at: '08:00', timeZone: 'Europe/Berlin', weeklyUsd: 20,
}
const goal = (over: Partial<Goal> = {}): Goal => ({ ...goalSchema.parse({ ...goalInputSchema.parse(INPUT), id: 'g1', state: 'active', setAt: '2026-12-01T00:00:00Z', version: 1 }), ...over })
let made = 0
const value = (number: number, over: Partial<GoalValue> = {}): GoalValue => ({ id: `v${++made}`, at: '2026-12-01T08:00:00Z', commit: 'abcdef0123456789', value: number, measured: './ci/duration.sh', round: 1, ...over })
const round = (n: number, isBetter?: boolean): GoalRound => ({ n, at: '2026-12-01T08:00:00Z', state: 'done', usd: 0, ...(isBetter === undefined ? {} : { isBetter }) })
const piece = (over: Partial<GoalTry> = {}): GoalTry => ({ threadId: 't1', title: 'Run the tests in four parts', round: 1, at: '2026-12-01T08:00:00Z', state: 'merged', ...over })
const file = (over: Partial<GoalFile> = {}): GoalFile => ({ version: 1, goal: goal(), values: [], rounds: [], tries: [], stepUsd: 0, ...over })

describe('what a command prints', () => {
  test.each([
    ['614', 614], ['614\n', 614], ['building\nready\n10.2 min\n\n', 10.2], ['81,4 %', 81.4], ['1,204', 1204], ['1 204 ms', 1204], ["12'000", 12000], ['-3.5', -3.5], ['\u001b[32m42\u001b[0m', 42], ['1.5e3', 1500],
    ['0', 0], ['7s', 7],
  ])('%j is %p', (output, number) => expect(printedNumber(output)).toBe(number))

  test.each(['', '\n \n', 'done', '12 34', 'took 12 s', '12\nfailed', 'error 127', '10 of 20', '1.2.3', '2026-12-31', '12:30', 'NaN', 'Infinity', '1,2,3', '0x1f', '1e999'])('%j is no number', output => expect(printedNumber(output)).toBeUndefined())

  test('the number in the answer of a tool', () => {
    expect(numberAt({ data: [{ value: 12.5 }] }, 'data.0.value')).toBe(12.5)
    expect(numberAt('{"data":{"value":"81 %"}}', 'data.value')).toBe(81)
    expect(numberAt('42', '')).toBe(42)
    expect(numberAt('there are 42', '')).toBeUndefined()
    expect(numberAt('no json', 'a')).toBeUndefined()
    expect(numberAt({ a: null }, 'a.b')).toBeUndefined()
    expect(numberAt({ a: Number.NaN }, 'a')).toBeUndefined()
    // Nothing but what the answer itself holds
    expect(numberAt({}, 'constructor.length')).toBeUndefined()
    expect(numberAt([1, 2, 3], 'length')).toBe(3)
  })
})

describe('numbers', () => {
  test('the middle of several, however they come', () => {
    expect(middleOf([10, 30, 11])).toBe(11)
    expect(middleOf([5])).toBe(5)
    expect(middleOf([1, 2, 3, 100, 4])).toBe(3)
    expect(() => middleOf([])).toThrow()
  })

  test('as people read them', () => {
    expect(shownNumber(10.204)).toBe('10.2')
    expect(shownNumber(120)).toBe('120')
    expect(shownNumber(12345.6)).toBe('12,346')
    expect(withUnit(10.2, 'min')).toBe('10.2 min')
    expect(withUnit(81.4, '%')).toBe('81.4%')
    expect(withUnit(3, '')).toBe('3')
  })

  test('at the target is not under it', () => {
    expect(isReached({ way: 'under', target: 10 }, 10)).toBe(false)
    expect(isReached({ way: 'under', target: 10 }, 9.99)).toBe(true)
    expect(isReached({ way: 'over', target: 80 }, 80)).toBe(false)
    expect(isReached({ way: 'over', target: 80 }, 80.1)).toBe(true)
  })

  test('noise is no change', () => {
    expect(changeOf({ way: 'under' }, 10, 9.85)).toBe('nothing')
    expect(changeOf({ way: 'under' }, 10, 9.5)).toBe('better')
    expect(changeOf({ way: 'under' }, 10, 10.5)).toBe('worse')
    expect(changeOf({ way: 'over' }, 80, 84)).toBe('better')
    expect(changeOf({ way: 'over' }, 0, 1)).toBe('better')
    expect(changeOf({ way: 'over' }, 0, 0)).toBe('nothing')
    expect(changeOf({ way: 'under' }, -10, -12)).toBe('better')
  })

  test('on a busy machine the measurements themselves say what is noise, and one that went astray says nothing', () => {
    const under = { way: 'under' as const }
    const of = (...all: [number, number, number]) => value([...all].sort((a, b) => a - b)[1]!, { all })
    // 67, 68, 72 and 68, 70, 73: the same work, a little later
    expect(changeBetween(under, of(67, 72, 66), of(70, 68, 73))).toBe('nothing')
    expect(changeBetween(under, of(70, 68, 73), of(67, 72, 66))).toBe('nothing')
    expect(changeBetween(under, of(67, 67, 67), of(70, 70, 70))).toBe('worse')
    expect(changeBetween(under, of(98, 98, 140), of(67, 60, 99))).toBe('better')
    expect(changeBetween(under, value(67), value(70))).toBe('worse')
    expect(verdictOf(goal(), of(67, 72, 66), of(70, 68, 73)).verdict).toBe('nothing')
    expect([jitterOf(value(5)), jitterOf(of(1, 5, 20)), jitterOf(value(5, { all: [5, 4, 9, 6, 5] }))]).toEqual([0, 4, 1])
  })
})

describe('a number of the company map (#2470)', () => {
  const NUMBER = { kind: 'map', number: 'on-time', title: 'Delivered on time', days: 7 } as const
  test('is a measure with its days, or over everything; what is no number of days is refused', () => {
    expect(goalInputSchema.parse({ ...INPUT, measure: NUMBER }).measure).toEqual(NUMBER)
    expect(goalInputSchema.parse({ ...INPUT, measure: { kind: 'map', number: 'on-time', title: 'x' } }).measure).toMatchObject({ days: null })
    for (const days of [0, 367, 1.5, '7']) expect(goalInputSchema.safeParse({ ...INPUT, measure: { ...NUMBER, days } }).success).toBe(false)
    for (const wrong of [{ number: '' }, { title: ' ' }, { statement: 'select 1' }]) expect(goalInputSchema.safeParse({ ...INPUT, measure: { ...NUMBER, ...wrong } }).success).toBe(false)
  })
  test('is asked once, is another one each day, and stands in words', () => {
    expect([isAskedOnce(NUMBER), isOfTime(NUMBER), asksTheMap(goal()), asksTheMap(goal({ measure: NUMBER }))]).toEqual([true, true, false, true])
    expect([7, 1, null].map((days) => measureWords({ ...NUMBER, days }))).toEqual(['the number "Delivered on time" of the company map over the 7 days before', 'the number "Delivered on time" of the company map over the day before', 'the number "Delivered on time" of the company map'])
  })
  test('two values that do not mean the same are not compared', () => {
    const [before, same, other] = [value(90, { meanings: { 'on-time': 'm1' } }), value(95, { meanings: { 'on-time': 'm1' } }), value(95, { meanings: { 'on-time': 'm2' }, not: { why: 'changed_meaning', numbers: ['Delivered on time'] } })]
    expect(verdictOf({ way: 'over' }, before, same).verdict).toBe('better')
    expect(verdictOf({ way: 'over' }, before, other)).toEqual({ before: 90, after: 95, verdict: 'unknown' })
    expect(bestValue({ way: 'over' }, [before, other])?.value).toBe(90)
    const text = goalRoundText({ file: file({ goal: goal({ measure: NUMBER, way: 'over' }), values: [before, other], tries: [piece({ verdict: 'unknown', before: 90, after: 95 })] }), round: round(2), spentUsd: 0, now: Date.parse('2026-12-01T08:00:00Z') } as never)
    expect(text).toContain('nobody can tell, because a number of the company map means something else since then')
    expect(text).toContain('"Delivered on time"')
  })
  test('once a person lets another meaning count, only what was measured with it counts', () => {
    const [m1, m2] = [{ 'on-time': 'm1', other: 'a' }, { other: 'a', 'on-time': 'm2' }]
    const changed: NonNullable<GoalValue['not']> = { why: 'changed_meaning', numbers: ['Delivered on time'] }
    const last = value(5, { commit: 'c3', meanings: { 'on-time': 'm2', other: 'a' }, not: changed })
    const names = (ids: string[]) => ids.map((id) => `name of ${id}`)
    const after = (...[is, more]: Parameters<typeof value>) => notAfterCounting(value(is, more), last, names)?.why ?? 'counts'
    expect(notAfterCounting(last, last, names)).toBeUndefined()
    // of the old meaning, also of the same commit
    expect(notAfterCounting(value(95, { commit: 'c3', meanings: m1 }), last, names)).toEqual({ why: 'changed_meaning', numbers: ['name of on-time'] })
    expect(after(94, { commit: 'c3', meanings: m1, not: { why: 'guard', guard: 'tests' } })).toBe('guard')
    // of the new one, also of an older commit, unless it broke something
    expect(after(6, { commit: 'c1', meanings: m2, not: changed })).toBe('counts')
    expect(after(6, { commit: 'c1', meanings: m2, not: changed, guards: [{ name: 'tests', value: 1, from: 0, isKept: false }] })).toBe('guard')
    expect(after(6, { commit: 'c1', meanings: m2, not: { why: 'changed_measure', files: ['ci/count.sh'] } })).toBe('changed_measure')
    // without a number of the map it goes by the commit, as it always did
    expect([value(1, { commit: 'c3' }), value(2, { commit: 'c1' })].map((one) => notAfterCounting(one, value(3, { commit: 'c3' }), names)?.why)).toEqual([undefined, 'other_measure'])
  })
})

describe('what a person says', () => {
  test('a goal without a number, a day that is none, a zone that is none and an unknown field are refused', () => {
    const refused = (change: Record<string, unknown>) => goalInputSchema.safeParse({ ...INPUT, ...change }).success === false
    expect(goalInputSchema.safeParse(INPUT).success).toBe(true)
    expect([
      { target: Number.NaN }, { target: 'ten' }, { title: ' ' }, { title: 'a'.repeat(201) }, { until: '2027-02-30' }, { until: 'soon' }, { timeZone: 'Mars/One' }, { at: '24:00' }, { at: '8:00' },
      { weeklyUsd: 0 }, { weeklyUsd: Infinity }, { runs: 2 }, { way: 'at' }, { every: 'hour' }, { measure: { kind: 'command', command: '' } }, { measure: { kind: 'model', prompt: 'guess' } }, { more: 1 },
      { guards: Array.from({ length: 6 }, () => INPUT.guards![0]) },
    ].filter(change => !refused(change))).toEqual([])
  })
})

describe('what a measurement is made of', () => {
  test('the files that a command names', () => {
    expect(filesNamedBy('./ci/duration.sh --last 5 | tail -n1')).toEqual(['ci/duration.sh', '5', 'tail'])
    expect(filesNamedBy('NODE_ENV=test node scripts/measure.mjs > /dev/null; cat "out/number.txt"')).toEqual(['node', 'scripts/measure.mjs', 'cat', 'out/number.txt'])
    expect(filesNamedBy('cat ../other/number')).toEqual(['cat'])
  })
  test('the scripts of package.json that a command runs', () => {
    expect(scriptsNamedBy('npm run --silent measure')).toEqual(['measure'])
    expect(scriptsNamedBy('bun run ci:time && yarn time')).toEqual(['ci:time', 'time'])
    expect(scriptsNamedBy('pnpm --silent test')).toEqual(['test'])
    expect(scriptsNamedBy('npm ci && node a.js')).toEqual([])
  })
  test('a file, a folder and a pattern name their files and no others', () => {
    const named = (pattern: string) => ['ci/duration.sh', 'ci/lib/time.ts', 'ci2/duration.sh', '.github/workflows/build.yml', 'src/ci/duration.sh'].filter(one => isNamedBy([pattern], one))
    expect(named('ci/duration.sh')).toEqual(['ci/duration.sh'])
    expect(named('./ci/')).toEqual(['ci/duration.sh', 'ci/lib/time.ts'])
    expect(named('ci/*')).toEqual(['ci/duration.sh'])
    expect(named('ci/**')).toEqual(['ci/duration.sh', 'ci/lib/time.ts'])
    expect(named('**/duration.sh')).toEqual(['ci/duration.sh', 'ci2/duration.sh', 'src/ci/duration.sh'])
    expect(named('.github/workflows/**')).toEqual(['.github/workflows/build.yml'])
    expect(named('(ci|x)/duration.sh')).toEqual([])
  })
})

describe('time and money', () => {
  const at = (iso: string) => Date.parse(iso)

  test('the next round goes by the clock of the goal, and there is none while it rests', () => {
    // Monday at 08:00 in Berlin
    expect(new Date(nextRoundAt(goal(), at('2026-12-31T12:00:00Z'))!).toISOString()).toBe('2027-01-04T07:00:00.000Z')
    expect(new Date(nextRoundAt(goal({ every: 'day' }), at('2026-12-31T06:59:00Z'))!).toISOString()).toBe('2026-12-31T07:00:00.000Z')
    // In summer the same clock is another hour of the world
    expect(new Date(nextRoundAt(goal(), at('2027-06-30T12:00:00Z'))!).toISOString()).toBe('2027-07-05T06:00:00.000Z')
    expect(nextRoundAt(goal({ state: 'paused' }), at('2026-12-31T12:00:00Z'))).toBeNull()
    expect(nextRoundAt(goal({ state: 'over' }), at('2026-12-31T12:00:00Z'))).toBeNull()
  })

  test('a week is from Monday to Sunday where the goal lives', () => {
    expect(weekAt('Europe/Berlin', at('2026-12-31T12:00:00Z'))).toEqual({ start: '2026-12-28', beginsAt: at('2026-12-27T23:00:00Z'), endsAt: at('2027-01-03T23:00:00Z') })
    // The weeks in which the clocks go forward and back have an hour less and one more
    expect(weekAt('Europe/London', at('2027-03-28T12:00:00Z'))).toEqual({ start: '2027-03-22', beginsAt: at('2027-03-22T00:00:00Z'), endsAt: at('2027-03-28T23:00:00Z') })
    expect(weekAt('America/Los_Angeles', at('2027-11-07T20:00:00Z'))).toEqual({ start: '2027-11-01', beginsAt: at('2027-11-01T07:00:00Z'), endsAt: at('2027-11-08T08:00:00Z') })
    // Sunday evening in UTC is Monday in Tokyo
    expect(weekAt('Asia/Tokyo', at('2027-01-03T16:00:00Z')).start).toBe('2027-01-04')
    expect(weekAt('UTC', at('2027-01-03T16:00:00Z')).start).toBe('2026-12-28')
    expect(dayIn('America/Los_Angeles', at('2027-01-01T05:00:00Z'))).toBe('2026-12-31')
  })

  test('only what was spent since the week began counts', () => {
    const tries = [piece({ threadId: 'a' }), piece({ threadId: 'b' }), piece({ threadId: 'c' })]
    const costs: Record<string, number> = { a: 5, b: 2.5, c: 1 }
    expect(spentInWeek({ tries, week: { start: '2026-12-28', before: { a: 4, c: 3 }, rounds: 0.2 } }, id => costs[id]!)).toBeCloseTo(3.7)
    expect(spentInWeek({ tries }, id => costs[id]!)).toBe(0)
  })
})

describe('when the work is over', () => {
  const now = Date.parse('2027-01-05T00:00:00Z')

  test('the goal is reached, also at the start; a value that does not count reaches nothing', () => {
    expect(outcomeNow(file({ values: [value(9)] }), now)).toBe('reached')
    expect(outcomeNow(file({ values: [value(9, { not: { why: 'changed_measure', files: ['ci/duration.sh'] } })] }), now)).toBeNull()
    // It was reached once and got worse again
    expect(outcomeNow(file({ values: [value(9), value(12)] }), now)).toBeNull()
  })

  test('three rounds without a better value end it; one that could not measure says nothing', () => {
    const values = [value(12)]
    expect(outcomeNow(file({ values, rounds: [round(1, true), round(2, false), round(3, false)] }), now)).toBeNull()
    expect(outcomeNow(file({ values, rounds: [round(1, true), round(2, false), round(3), round(4, false)] }), now)).toBeNull()
    expect(outcomeNow(file({ values, rounds: [round(1, true), round(2, false), round(3, false), round(4), round(5, false)] }), now)).toBe('no_change')
    expect(stillRounds(file({ rounds: [round(1, false), round(2, false), round(3, true), round(4, false)] }))).toBe(1)
    // Changed or begun again after round 3: the ones before do not count
    expect(outcomeNow(file({ goal: goal({ stillSince: 3 }), values, rounds: [round(1, false), round(2, false), round(3, false), round(4, false)] }), now)).toBeNull()
  })

  test('the last day still counts, on the clock of the goal', () => {
    const values = [value(12)]
    expect(outcomeNow(file({ goal: goal({ until: '2027-03-31' }), values }), Date.parse('2027-03-31T21:59:00Z'))).toBeNull()
    expect(outcomeNow(file({ goal: goal({ until: '2027-03-31' }), values }), Date.parse('2027-03-31T22:01:00Z'))).toBe('until')
    expect(outcomeNow(file({ goal: goal({ until: undefined }), values }), Date.parse('2099-01-01T00:00:00Z'))).toBeNull()
  })
})

describe('what a piece of work brought', () => {
  test('better, nothing, worse, and what does not count', () => {
    expect(verdictOf(goal(), value(12), value(10))).toEqual({ before: 12, after: 10, verdict: 'better' })
    expect(verdictOf(goal(), value(12), value(11.9)).verdict).toBe('nothing')
    expect(verdictOf(goal(), value(12), value(13)).verdict).toBe('worse')
    expect(verdictOf(goal(), value(12), value(1, { not: { why: 'changed_measure', files: ['ci/duration.sh'] } }))).toEqual({ before: 12, after: 1, verdict: 'changed_measure', files: ['ci/duration.sh'] })
    expect(verdictOf(goal(), value(12), value(8, { not: { why: 'guard', guard: 'Number of tests' } }))).toEqual({ before: 12, after: 8, verdict: 'guard', guard: 'Number of tests' })
    // It was broken before this work came: its own effect is still told
    const broken = { not: { why: 'changed_measure' as const, files: ['ci/duration.sh'] } }
    expect(verdictOf(goal(), value(12, broken), value(10, broken)).verdict).toBe('better')
    // What it broke besides is its own
    const tests = (isKept: boolean) => ({ guards: [{ name: 'Number of tests', value: isKept ? 4 : 3, from: 4, isKept }] })
    expect(verdictOf(goal(), value(12, { ...broken, ...tests(true) }), value(8, { ...broken, ...tests(false) }))).toEqual({ before: 12, after: 8, verdict: 'guard', guard: 'Number of tests' })
    expect(verdictOf(goal(), value(12, { ...broken, ...tests(false) }), value(8, { ...broken, ...tests(false) })).verdict).toBe('better')
    expect(verdictOf(goal(), value(12, broken), value(8, { not: { why: 'changed_measure', files: ['ci/duration.sh', 'ci/count.sh'] } }))).toEqual({ before: 12, after: 8, verdict: 'changed_measure', files: ['ci/count.sh'] })
  })
  test('the best value never is one that does not count', () => {
    expect(bestValue(goal(), [value(12), value(11), value(2, { not: { why: 'guard', guard: 'x' } })])?.value).toBe(11)
    expect(bestValue(goal(), [])).toBeUndefined()
  })
})

describe('what the coordinator is told', () => {
  const values = [value(13.1), value(11.1), value(10.2, { round: 3 })]
  const facts = { file: file({ values, rounds: [round(1), round(2, true), round(3, true)], tries: [piece({ verdict: 'better', before: 13.1, after: 11.1, pr: { number: 455, url: 'https://git.test/455' } }), piece({ threadId: 't2', title: 'Smaller image', state: 'waits', pr: { number: 456, url: 'https://git.test/456' } })] }), round: { ...round(3), value: values[2]!.id }, spentUsd: 11.8, now: Date.parse('2027-01-05T00:00:00Z'), startPolicy: 'propose' as const }

  test('the numbers, the money, what was tried, and the approvals that stay', () => {
    const text = goalRoundText(facts)
    expect(text).toContain('Now: 10.2 min at commit abcdef01.')
    expect(text).toContain('under 10 min, until 2027-03-31')
    expect(text).toContain('Must stay: Number of tests, not below 120.')
    expect(text).toContain('11.80 of 20.00 US dollars are spent.')
    expect(text).toContain('"Run the tests in four parts" (#455): helped; 13.1 min before, 11.1 min after')
    expect(text).toContain('"Smaller image" (#456): its pull request waits to be merged')
    expect(text).toContain('propose_threads')
    expect(text).not.toContain('start_thread')
    expect(goalRoundText({ ...facts, startPolicy: 'start' })).toContain('Start them with start_thread.')
  })

  test('while two pieces of work go on nothing new is asked for', () => {
    const tries = [piece({ threadId: 'a', state: 'works' }), piece({ threadId: 'b', state: 'works' })]
    expect(goalRoundText({ ...facts, file: { ...facts.file, tries } })).toContain('start nothing new')
    expect(goalRoundText({ ...facts, file: { ...facts.file, tries: tries.slice(1) } })).toContain('at most 1 new piece of work')
  })

  test('at its end nothing starts, and the report says what it needs', () => {
    const over = { ...facts, file: { ...facts.file, goal: { ...facts.file.goal, state: 'over' as const, over: { why: 'no_change' as const, at: '2026-12-31T08:00:00Z' } } } }
    expect(goalRoundText(over)).toContain('ends now, because 3 rounds in a row brought no better value. Start and propose nothing.')
    expect(goalRoundText(over)).toContain('what you need from them')
    expect(goalWakeLine(over.file)).toContain('over: 3 rounds in a row')
    expect(goalWakeLine(facts.file)).toContain('Only a person changes it, on the page Goal')
  })

  test('a round that could not measure says why', () => {
    expect(goalRoundText({ ...facts, round: { ...round(4), problem: 'The command printed no number: "command not found"' } })).toContain('It could not be measured now: The command printed no number')
  })
})

describe('the money of a week, in parts', () => {
  const given = (over: Partial<GoalFile> = {}) => file({ goal: goal({ weeklyUsd: 20 }), week: { start: '2026-12-28', before: {}, rounds: 0 }, ...over })
  const worker = (spentUsd: number, budgetUsd: number, isAtWork = true) => ({ spentUsd, budgetUsd, isAtWork })

  test('what the others were given counts as spent, and what the week before cost does not', () => {
    expect(moreFor(null, given(), new Map())).toBe(2)
    expect(moreFor('a', given(), new Map([['a', worker(2, 2)], ['b', worker(1, 17)]]))).toBe(0.5)
    // Of a step that nobody saw yet it is said what it may cost
    expect(moreFor('a', given(), new Map([['a', worker(2, 2)], ['b', worker(1, 18)]]))).toBe(0)
    // One that is over gives back what it did not need
    expect(moreFor('a', given(), new Map([['a', worker(2, 2)], ['b', worker(1, 18, false)]]))).toBe(2)
    expect(moreFor('a', given({ week: { start: '2026-12-28', before: { a: 30 }, rounds: 1 } }), new Map([['a', worker(31, 31)]]))).toBe(2)
    expect(moneyPart(0.5)).toBe(0.05)
  })

  test('the week ends at most one step of one thread above its budget, in 2,000 random weeks', () => {
    let seed = 7
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
    let most = 0
    for (let week = 0; week < 2_000; week++) {
      const weeklyUsd = 0.5 + random() * 20
      const step = 0.01 + random() * weeklyUsd / 3
      const now = given({ goal: goal({ weeklyUsd }), stepUsd: step })
      const workers = new Map<string, ReturnType<typeof worker>>()
      for (let turn = 0; turn < 400; turn++) {
        const id = `t${Math.floor(random() * 5)}`
        const one = workers.get(id)
        if (!one) {
          const more = moreFor(null, now, workers)
          if (more > 0) workers.set(id, worker(0, more))
          continue
        }
        // It pays a step, and asks for more when its part is used
        if (one.isAtWork) one.spentUsd += step * (0.2 + 0.8 * random())
        if (one.spentUsd >= one.budgetUsd) {
          const more = moreFor(id, now, workers)
          one.isAtWork = more > 0
          if (more > 0) one.budgetUsd = Math.max(one.budgetUsd, one.spentUsd) + more
        }
        if (random() < 0.02) one.isAtWork = false
      }
      const spent = [...workers.values()].reduce((sum, one) => sum + one.spentUsd, 0)
      most = Math.max(most, (spent - weeklyUsd) / step)
    }
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(1)
  })
})

describe('a report that claims too much', () => {
  const facts = file({ values: [value(13.1), value(11.1), value(10.2), value(3, { not: { why: 'changed_measure', files: ['ci/duration.sh'] } })], tries: [piece({ verdict: 'better', before: 13.1, after: 11.1 }), piece({ verdict: 'changed_measure', before: 10.2, after: 3 })] })
  const said = (report: string, of = facts) => honestReport(report, of)

  test('the sentence goes, the others stay', () => {
    expect(said('#455 helped. The build now takes 9.1 min. I start one more thread.')).toEqual({ text: '#455 helped. I start one more thread.', leftOut: ['The build now takes 9.1 min.'] })
    expect(said('**Report**\n- The build takes 9.1 minutes, down from 13.1 min.\n- Next: a smaller image.')).toEqual({ text: '**Report**\n- Next: a smaller image.', leftOut: ['- The build takes 9.1 minutes, down from 13.1 min.'] })
  })

  test.each([
    'We are at 8,5 min already!', '**9 min** reached', 'The build takes 3 min.', 'The goal is reached.', 'We reached the target today!', 'Das Ziel ist erreicht.', 'It is 9.05 min now.',
  ])('%j is left out', report => expect(said(report)).toEqual({ text: '', leftOut: [report] }))

  test.each([
    'The build takes 10.2 min; the goal is 10 min.', 'It was 13.1 min and is 11.1 min now.', '#455 made it 2.0 min faster.', 'It saves 2 min.', 'I start 2 threads; 3 rounds are left.', 'It costs 8.20 US dollars.',
    'See ci/2 and v1.2.3.', 'Nothing.', 'The goal is not reached yet.', 'We go on until the target is met.', 'Das Ziel ist noch nicht erreicht.', '',
  ])('%j stays as it is', report => expect(said(report)).toEqual({ text: report, leftOut: [] }))

  test('once it is reached it may be said', () => {
    expect(said('The goal is reached: 9.4 min.', file({ values: [value(13), value(9.4)] })).leftOut).toEqual([])
  })

  test('a goal without a unit: every number that is better', () => {
    const plain = file({ goal: goal({ unit: '', way: 'over', target: 80 }), values: [value(61)] })
    expect(said('We are at 75 now.', plain).leftOut).toEqual(['We are at 75 now.'])
    expect(said('We are at 61 now, 80 is what we want.', plain).leftOut).toEqual([])
  })
})
