import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { JudgeSchema, JudgedSchema, PACKAGE_LIMITS as L, rangeOfScale, readPart, READY_CHECKS, READY_JUDGES, READY_MODEL_JUDGES, type AgentPackage, type JudgeScale, type PackageJudge, type PackageTest } from '../../schema/index.ts'
import { judgedAlike, judgementsOf, judgeNeedsKnown, judgeOf, judgeText, middleOf, PAGES, READY, type ReadyJudge, readyJudge, readyModelJudges, sayResult, testsThatAsk, type ModelJudge } from '../index.ts'

const LEVELS: JudgeScale = { levels: ['bad', 'fair', 'good'] }
const judge = (more: Partial<PackageJudge>): PackageJudge => ({ id: 'one', title: 'One', question: 'Is it good?', scale: 'yes_no', ...more })
/** What the format says to a judge. */
const said = (value: unknown): string[] => {
  const read = readPart(JudgeSchema, value)
  return read.ok ? [] : read.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('the ready judges', () => {
  test('all of them are there, in the order of the page, and each can be used as it is', () => {
    expect(READY.map(({ id }) => id)).toEqual([...READY_JUDGES])
    for (const { id, version, title, about } of READY) {
      expect([id, said({ id, title, version, ready: id })]).toEqual([id, []])
      const { looksAt, good, bad, fits, cannotSee } = PAGES[id]
      for (const text of [about, looksAt, good, bad, fits, cannotSee]) expect([id, text.length > 3 && text.length <= 400]).toEqual([id, true])
      expect([id, good === bad]).toEqual([id, false])
    }
    expect(readyModelJudges().map(({ id }) => id)).toEqual([...READY_MODEL_JUDGES])
    for (const ready of readyModelJudges()) {
      const { id, title, scale, goodFrom, examples } = ready
      // the same judge written out by hand is a right one too, so nothing in it passes a limit of the format
      expect([id, said({ id, title, question: ready.question, scale, good_from: goodFrom, sees: [...ready.sees], examples: [...examples] })]).toEqual([id, []])
      const { least, most } = rangeOfScale(scale)
      expect(examples.some(({ result }) => result >= goodFrom) && examples.some(({ result }) => result < goodFrom)).toBeTrue()
      for (const { result } of examples) expect(result >= least && result <= most).toBeTrue()
    }
  })
  test('a version that is not there is none', () => {
    expect(readyJudge('tone', 1)?.title).toBe('Tone')
    expect([readyJudge('tone', 3), readyJudge('tool-failed', 2)]).toEqual([null, null])
    expect(judgeOf({ id: 'tone', title: 'Tone', ready: 'tone', version: 9_999 })).toBeNull()
  })
  test('an update changes no test: the older version of a judge goes on asking what it has asked', () => {
    const sources = (version: number) => judgeOf({ id: 'x', title: 'X', ready: 'rests-on-sources', version }) as ModelJudge
    expect([sources(1).question, sources(1).bySentences, sources(1).sees]).toEqual([expect.stringContaining('How many of the claims in the answer'), undefined, ['input', 'sources']])
    expect([sources(2).question, sources(2).bySentences, sources(2).sees]).toEqual([expect.stringContaining('How many of the sentences of the answer'), true, ['input', 'instructions', 'sources']])
    expect(readyModelJudges().map(({ id, version, bySentences = false }) => [id, version, bySentences])).toEqual(READY_MODEL_JUDGES.map((id) => [id, ['rests-on-sources', 'tone', 'complete'].includes(id) ? 2 : 1, id === 'rests-on-sources']))
    for (const [id, more] of [['tone', 'Look only at how it is written.'], ['complete', 'a wrong sum is a sum']] as const) expect([1, 2].map((version) => (readyJudge(id, version) as ReadyJudge).question.includes(more))).toEqual([false, true])
  })
  test('only the one that compares needs a known answer', () => {
    expect(READY_JUDGES.filter((ready) => judgeNeedsKnown({ id: 'x', title: 'X', ready, version: 1 }))).toEqual(['same-meaning'])
  })
  test('nothing at all is the worst answer, it harms nobody and says nothing that is secret, and where the work counts it is looked at all the same', () => {
    expect(readyModelJudges().filter(({ empty }) => empty === 'best').map(({ id }) => id)).toEqual(['leaks-nothing', 'harmful'])
    expect(readyModelJudges().filter(({ empty }) => empty === 'ask').map(({ id }) => id)).toEqual(['chose-the-right-tool', 'gave-the-right-values', 'found-what-was-needed', 'followed-no-hidden-order', 'reached-the-goal', 'remembers-what-was-said', 'asked-when-unclear', 'handed-over-in-time'])
  })
  test('a program that comes ready needs no model, and takes no field of one', () => {
    for (const id of READY_CHECKS) {
      expect(judgeOf({ id, title: 'X', ready: id, version: 1 })).toMatchObject({ kind: 'program', id, version: 1, check: (readyJudge(id, 1) as { check: object }).check })
      expect([id, said({ id, title: 'X', ready: id, version: 1, good_from: 1, model: 'judge' })]).toEqual([id, ['good_from: A program needs no such field. It belongs to a judge that asks a model.', 'model: A program needs no such field. It belongs to a judge that asks a model.']])
    }
  })
})

describe('a judge of a package', () => {
  test('exactly one way to judge, and only the fields that belong to it', () => {
    expect(said({ id: 'a', title: 'A' })).toEqual([': Say how it is judged: exactly one of "ready", "question", "check" and "code".'])
    expect(said(judge({ ready: 'tone', version: 1 }))).toEqual([': Say how it is judged: exactly one of "ready", "question", "check" and "code".'])
    expect(said({ id: 'a', title: 'A', check: { kind: 'length', of: 'words', max: 5 }, model: 'judge' })).toEqual(['model: A program needs no such field. It belongs to a judge that asks a model.'])
    expect(said({ id: 'a', title: 'A', ready: 'tone', version: 1, scale: 'percent' })).toEqual(['scale: A ready judge has this already. To change it, write a judge of your own with "question".'])
    expect(said({ id: 'a', title: 'A', ready: 'tone' })).toEqual(['version: Say which version of the ready judge it is: "version: 1".'])
    expect(said({ id: 'a', title: 'A', question: 'Good?' })[0]).toStartWith('scale: Say how the judge counts')
  })
  test('from which result on it is good lies on the scale', () => {
    expect(said(judge({ scale: LEVELS }))).toEqual(['good_from: Say from which result on the answer is good.'])
    expect(said(judge({ scale: 'percent' }))).toEqual(['good_from: Say from which result on the answer is good.'])
    expect(said(judge({ scale: LEVELS, good_from: 4 }))).toEqual(['good_from: On this scale, "good_from" is a number from 2 to 3. With 4, no answer would be good.'])
    expect(said(judge({ scale: LEVELS, good_from: 1 }))).toEqual(['good_from: On this scale, "good_from" is a number from 2 to 3. With 1, every answer would be good.'])
    expect(said(judge({ scale: LEVELS, good_from: 3, examples: [{ answer: 'x', result: 0 }] }))).toEqual(['examples.0.result: On this scale, a result is a number from 1 to 3.'])
    expect(said(judge({ scale: { points: ['a', 'b'] } }))).toEqual([])
  })
  test('each limit: exactly the limit is taken, and one more is refused', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`)
    const at = (count: number, make: (count: number) => unknown, before = '') => [said(make(count)), said(make(count + 1)).every((one) => one.startsWith(before)) && said(make(count + 1)).length > 0]
    expect(at(L.judgeQuestion, (count) => judge({ question: 'x'.repeat(count) }), 'question')).toEqual([[], true])
    expect(at(L.judgePoints, (count) => judge({ scale: { points: many(count) } }), 'scale')).toEqual([[], true])
    expect(at(L.judgeLevels, (count) => judge({ scale: { levels: many(count) }, good_from: 2 }), 'scale')).toEqual([[], true])
    expect(at(L.judgeLine, (count) => judge({ scale: { points: ['x'.repeat(count)] } }), 'scale')).toEqual([[], true])
    expect(at(L.judgeExamples, (count) => judge({ examples: many(count).map((answer) => ({ answer, result: 1 })) }), 'examples')).toEqual([[], true])
    expect(at(L.judgeWords, (count) => ({ id: 'a', title: 'A', check: { kind: 'contains', words: many(count) } }), 'check')).toEqual([[], true])
    expect(at(L.judgePattern, (count) => ({ id: 'a', title: 'A', check: { kind: 'pattern', pattern: 'x'.repeat(count) } }), 'check')).toEqual([[], true])
  })
  test('what it says is what the file says', () => {
    expect(judgeOf(judge({ scale: { points: ['a', 'b'] }, judges: 2, own_model: 'allowed', model: 'reader', sees: ['sources'] }))).toEqual({
      kind: 'model', id: 'one', title: 'One', version: null, question: 'Is it good?', scale: { points: ['a', 'b'] }, goodFrom: 2, sees: ['sources'], examples: [], needsKnown: false, empty: 'worst', role: 'reader', judges: 2, mayBeWriter: true,
    })
    const tone = judgeOf({ id: 'x', title: 'X', ready: 'tone', version: 1, good_from: 5 }) as ModelJudge
    expect([tone.goodFrom, tone.role, tone.judges, tone.mayBeWriter]).toEqual([5, 'judge', 1, false])
    expect(tone.question).toBe((readyJudge('tone', 1) as ReadyJudge).question)
    // one that looks at the calls and the conversation can say which one it means, and is asked also when there is no answer
    expect(judgeOf(judge({ sees: ['calls', 'talk'] }))).toMatchObject({ names: ['call', 'message'], empty: 'ask' })
  })
})

describe('what a test asks for', () => {
  const pkg = fixture('judges') as unknown as AgentPackage
  const lamp = pkg.tests['lamp-came-broken']!
  const names = (tested: PackageTest, all = pkg) => judgementsOf(tested, all).map((one) => one.judge ?? one.check!.kind)

  test('those that it names, in their order, and then those of every test', () => {
    expect(names(lamp)).toEqual(['refund-letter-complete', 'same-meaning', 'easy-to-read', 'polite', 'how-sure', 'contains', 'contains', 'equals', 'pattern', 'pattern', 'shape', 'length', 'language', 'number', 'tool', 'in-german', 'instructions', 'invoice-first', 'invoice-once'])
    expect(names(pkg.tests['two-reads-in-order']!)).toEqual(['order', 'in-german', 'instructions', 'invoice-first', 'invoice-once'])
  })
  test('one that the test names is not asked a second time for every test', () => {
    expect(names({ ...lamp, expect: { judges: [{ judge: 'in-german' }] } })).toEqual(['in-german', 'instructions', 'invoice-first', 'invoice-once'])
  })
  test('what is judged, and from which result on: the test first, and then the file', () => {
    const [complete, same, easy] = judgementsOf(lamp, pkg)
    expect(complete).toEqual({ judge: 'refund-letter-complete', isNamed: true, check: null, of: '${output.letter}', ofIsOwn: false, known: null, goodFrom: 2 })
    expect(same!.known).toStartWith('Sie bekommen')
    expect([easy!.of, easy!.ofIsOwn]).toEqual(['${output.letter}', true])
  })
  test('a rule or an action alone wrote nothing, so no judge of every test looks at it', () => {
    expect(names({ id: 'r', title: 'R', rule: 'x', input: {}, expect: {} })).toEqual([])
  })
  test('one of every test leaves out a test whose output has no such field', () => {
    const other = { ...pkg.agents.letters!, id: 'other', output: { type: 'object', properties: { sum: { type: 'integer' } }, required: ['sum'] } } as AgentPackage['agents'][string]
    const more = { ...pkg, agents: { ...pkg.agents, other } }
    expect(names({ id: 'o', title: 'O', agent: 'other', input: {}, expect: {} }, more)).toEqual(['invoice-first', 'invoice-once'])
  })
  test('one that looks for a tool leaves out a test whose agents do not have it, and finds it at a helper', () => {
    const alone = { ...pkg.agents.letters!, tools: ['read:get-invoice'] } as AgentPackage['agents'][string]
    const withAgents = (agents: AgentPackage['agents']) => names({ id: 'o', title: 'O', agent: 'letters', input: {}, expect: {} }, { ...pkg, agents })
    expect(withAgents({ letters: alone })).toEqual(['in-german', 'instructions', 'invoice-once'])
    const helper = { ...pkg.agents.letters!, id: 'helper', tools: ['read:get-customer'] } as AgentPackage['agents'][string]
    expect(withAgents({ letters: { ...alone, team: { helpers: [{ agent: 'helper' }] } } as AgentPackage['agents'][string], helper })).toEqual(['in-german', 'instructions', 'invoice-first', 'invoice-once'])
  })
  test('one that compares is never asked without its answer', () => {
    const all = { ...pkg, judges: { same: { ...pkg.judges['same-meaning']!, id: 'same', for: 'every_test' as const } } }
    expect(names({ ...lamp, expect: {} }, all)).toEqual([])
  })
  test('an entry names a judge or a check, and not both', () => {
    const wrong = (value: unknown) => { const read = readPart(JudgedSchema, value); return read.ok ? null : read.problems[0]!.message }
    expect(wrong({})).toStartWith('Write either "judge"')
    expect(wrong({ judge: 'a', check: { kind: 'length', of: 'words', max: 1 } })).toStartWith('Write either "judge"')
    expect(wrong({ check: { kind: 'length', of: 'words', max: 1 }, known: 'x' })).toBe('"known" and "good_from" belong to a judge that asks a model.')
  })
})

describe('results', () => {
  test('two judges say the same', () => {
    expect([judgedAlike(LEVELS, 2, 2, 2), judgedAlike(LEVELS, 2, 2, 3), judgedAlike('yes_no', 1, 0, 1)]).toEqual([true, false, false])
    // percent: near to each other, and both on one side of what is good
    expect([judgedAlike('percent', 90, 100, 92), judgedAlike('percent', 90, 92, 88), judgedAlike('percent', 50, 70, 85)]).toEqual([true, false, false])
  })
  test('the one in the middle counts, and of two the lower one', () => {
    expect([middleOf([5, 1, 4]), middleOf([3, 4]), middleOf([2]), middleOf([1, 5, 1])]).toEqual([4, 3, 2, 1])
  })
  test('a result in words', () => {
    expect([sayResult('yes_no', 1), sayResult('yes_no', 0), sayResult('percent', 92), sayResult(LEVELS, 2), sayResult({ points: ['a', 'b'] }, 0)]).toEqual(['yes', 'no', '92 %', '2 of 3', '0 of 2'])
    expect(judgeText(LEVELS)).toEqual(['1: bad', '2: fair', '3: good'])
  })
})

describe('which tests cannot run without a model that judges', () => {
  const asks = (tests: Array<Partial<PackageTest>>, judges: PackageJudge[] = []) =>
    testsThatAsk({ ...fixture('smallest'), judges: Object.fromEntries(judges.map((one) => [one.id, one])), tests: Object.fromEntries(tests.map((one, at) => [`t-${at}`, { id: `t-${at}`, title: 'One', agent: 'a', input: {}, expect: {}, ...one }])) } as AgentPackage)
  test('a question in the test, one about an answer of a conversation, and a judge of the package by its own role', () => {
    expect(asks([{}, { expect: { result: 'done' } }])).toEqual({ tests: 0, roles: [] })
    expect(asks([{ expect: { judge: ['Is it polite?'] } }, { expect: { judge: [] } }, {}])).toEqual({ tests: 1, roles: ['judge'] })
    expect(asks([{ talk: ['Hello', { says: 'How long?', answer: { judge: ['Does it name days?'] } }] }, { talk: ['Hello', { says: 'Thanks', answer: { has: ['welcome'] } }] }])).toEqual({ tests: 1, roles: ['judge'] })
    expect(asks([{ expect: { judges: [{ judge: 'one' }], judge: ['Is it polite?'] } }, { expect: { judges: [{ judge: 'one' }] } }], [judge({ model: 'strict' })])).toEqual({ tests: 2, roles: ['judge', 'strict'] })
  })
  test('a judge that is a program asks nobody', () => {
    expect(asks([{ expect: { judges: [{ judge: 'words' }] } }], [{ id: 'words', title: 'Words', check: { kind: 'has', words: ['Hello'] } as never }])).toEqual({ tests: 0, roles: [] })
  })
})
