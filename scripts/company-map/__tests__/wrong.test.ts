/** Ten mistakes in the map of Lumina Lamps, and what "This is wrong" made of them (DRF-5, #2450), without a database and without a model. */
import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { OTHER_LANGUAGES, type OtherLanguage, readQuestions } from '../../../infra/dev/company/questions.ts'
import { mapEntries } from '../world.ts'
import { guideWithWrong, inLanguage, knownOf, readMistakes, readWrongRuns, tableOf, withMistakes, WRONG_RUNS, type WrongRun } from '../wrong.ts'

const MISTAKES = readMistakes()

test('there are ten mistakes, each in another entry and each in a question of its own, and none of them tells the right number', () => {
  expect(MISTAKES).toHaveLength(10)
  for (const of of ['id', 'entry', 'question', 'said'] as const) expect(new Set(MISTAKES.map((one) => one[of])).size).toBe(10)
  const questions = new Map(readQuestions().map((one) => [one.id, one]))
  for (const { question } of MISTAKES) expect([question, questions.has(question)]).toEqual([question, true])
})

test('each of them is asked and said in every other language, and no right number is told there either', () => {
  for (const language of Object.keys(OTHER_LANGUAGES) as OtherLanguage[]) {
    const words = inLanguage(MISTAKES, language)
    expect([language, words.size, new Set([...words.values()].flatMap(({ question, said }) => [question, said])).size]).toEqual([language, 10, 20])
    // the days of "within 5 days", and how a Japanese sentence says "one" and "none"
    for (const [id, { said }] of words) expect([language, id, said.match(/\p{Nd}{2,}/gu)]).toEqual([language, id, null])
  }
})
test('a mistake changes its entry and no other one, and the right map stays as it is', () => {
  const right = mapEntries()
  const before = JSON.stringify(right)
  const changed = withMistakes(right, MISTAKES)
  expect(JSON.stringify(right)).toBe(before)
  const differs = changed.filter((one, at) => !Bun.deepEquals(one, right[at])).map(({ kind, content }) => `${kind}/${content.id as string}`)
  expect(differs.sort()).toEqual(MISTAKES.map(({ entry }) => entry).sort())
  expect(() => withMistakes(right, [{ ...MISTAKES[0]!, entry: 'number/none' }])).toThrow('The right map has no number/none')
  // a mistake that is none any more is said, and not measured as one that was repaired
  expect(() => withMistakes(changed, [MISTAKES[0]!])).toThrow('says so already')
})

test('known is the number as a person writes it, both counts where two systems write a customer in two ways, and nothing of an answer without one', () => {
  expect(knownOf({}, [[null, 1203.456]])).toEqual({ kind: 'number', is: '1203.46', also: [] })
  expect(knownOf({}, [[null, 40]], [[[null, 41]], [[null, 38]], [[null, 41]]])).toEqual({ kind: 'number', is: '40', also: ['41', '38'] })
  expect(knownOf({}, [[null, 40]], [[[null, 40]], []])).toEqual({ kind: 'number', is: '40', also: [] })
  expect(knownOf({ ranked: true }, [['West', 7], ['North', 1.5]])).toEqual({ kind: 'rows', rows: [{ label: 'West', is: '7' }, { label: 'North', is: '1.50' }], ranked: true })
  expect([knownOf({}, []), knownOf({}, [['West', 1], [null, 2]])]).toEqual([null, null])
})

const became = (id: string, over: object = {}) => ({ id, found: 'program' as const, at: true, right: true, why: null, told: 0, calls: 0, usd: 0, seconds: 4, ...over })
const RUN: WrongRun = {
  at: '2027-01-01 10:00', commit: 'abc', model: 'some-model', said: 'both', run: 1, known: { of: 100, before: 75, after: 97 }, worse: [], usd: 0.01,
  mistakes: [became('a'), became('b', { found: 'model', calls: 3, usd: 0.01, seconds: 12 }), became('c', { found: null, at: false, right: false, why: 'nothing' }), became('d', { right: false })],
}

test('the table says how many were repaired, what was not and why, and what became worse without a word', () => {
  const last = (run: WrongRun) => tableOf([run]).split('\n').at(-1)!.split(' | ')
  expect(last(RUN).slice(5)).toEqual(['2 of 4', '1', '75 of 100', '97', '0', '3', '0.01', '12', 'c (nothing), d (another change) |'])
  expect([last(RUN)[3], last({ ...RUN, said: 'words', language: 'ja' })[3]]).toEqual(['the number and why', 'why, without a number, in Japanese'])
  // one that was told at the change before somebody approved it is not in silence
  expect(last({ ...RUN, worse: ['x', 'y'], mistakes: [became('a', { told: 1 })] })[9]).toBe('1')
})

test('every number of the guide comes from a run that is in the file, and every run is good enough', () => {
  const guide = readFileSync(new URL('../../../docs/agents/company-map-measured.md', import.meta.url), 'utf8')
  const runs = readWrongRuns()
  expect(WRONG_RUNS).toEndWith('docs/agents/company-map-wrong-measured.json')
  expect(guideWithWrong(guide, runs)).toBe(guide)
  // at least eight of ten planted mistakes are repaired, and no answer that was right is wrong without a word about it
  for (const { model, said, run, mistakes, worse } of runs) {
    const repaired = mistakes.filter(({ right }) => right).length
    expect([model, said, run, mistakes.length, repaired >= 8, Math.max(0, worse.length - mistakes.reduce((sum, { told }) => sum + told, 0))]).toEqual([model, said, run, 10, true, 0])
  }
})
