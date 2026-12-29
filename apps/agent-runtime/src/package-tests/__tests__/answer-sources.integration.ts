/**
 * Every sentence of an answer rests on a source (SAF-5), in the tests of a package: the people who decide are played by the test, a test without them says
 * who is missing, and the judge of the same name gives the same share. A test that is made of a real case comes to the same end.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { asksForSources, verdictsFor } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { KNOWS, LETTER, ORDER, RULES, sourcedLetters, writesFromSources } from '../../__tests__/sourced-letters.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { AS_IT_WAS, madeTest, realCase } from './real-cases.ts'
import { type Asked, readsLetters, type Script } from './scripted-model.ts'

const meanings = processMeaningFinder()
let world: BenchWorld
let bench: ProgramBench
const heard: Asked[] = []
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 40 }, world.settings(withFeatures('answer_sources')))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), meanings.close()])
}, 60_000)
const plays = (script: Script) => void (world.model.script = (asked) => (heard.push(asked), script(asked)))
beforeEach(() => {
  heard.length = 0
  plays(writesFromSources())
})

const packageWith = (sources: string | null, judges: Record<string, string> = {}): AgentPackage => {
  const read = readPackage(packageOf({ ...sourcedLetters(sources), ...judges }, 'orders'))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const PERSON = packageWith('{ every_sentence: true }')
const sent = (text: string) => ({ number: 'L-1', to: 'Ada Example', address: 'Example Street 1, 24103 Kiel', born: '-', text })
const WITHOUT = 'Dear customer,\n\nyour order 4711 is lost. You get EUR 129.00 back.\n\nYour service'
/** A letter about a lost parcel. The office has recorded what it said about the order and the rules, and takes the letter. */
const lost = (text: string, more: Partial<PackageTest> = {}): PackageTest => ({
  id: 'lost', title: 'A lost parcel', workflow: 'reply', input: { number: 'L-1', letter: 'My order 4711 did not come.', to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' },
  recorded: [
    { read: 'get-order', with: { number: '4711' }, gave: ORDER }, { read: 'find-rules', with: {}, gave: RULES },
    { action: 'send-letter', with: sent(text), gave: {} }, { read: 'get-letter', with: { number: 'L-1' }, gave: sent(text) },
  ],
  expect: { state: 'done', actions: [{ action: 'send-letter', times: 1, with: { text } }] }, ...more,
} as PackageTest)
const decides = (value: object) => ({ step: 'write', by: 'role:approver', after: '1h', value }) as NonNullable<PackageTest['answers']>[number]
const SENDS = { step: 'send', by: 'role:finance-lead', answer: 'yes' } as NonNullable<PackageTest['answers']>[number]

async function run(pkg: AgentPackage, test: PackageTest): Promise<TestResult> {
  return (await runTests(bench, { ...pkg, tests: { [test.id]: test } }, { judge: bench.judge })).results[0]!
}
const says = ({ result, problem, failures }: TestResult) => [result, problem && `${problem.code}: ${problem.message}`, failures.map(({ check, step, message }) => `${check} ${step ?? '-'}: ${message}`)]
const PASSED = ['passed', null, []]
const questions = () => heard.filter(({ system }) => asksForSources(system)).length

describe('a sentence that stands in no source', () => {
  test('a person of the test takes it out, and the letter goes without it', async () => {
    expect(says(await run(PERSON, lost(WITHOUT, { answers: [decides({ answer: 'without', take_out: ['1'] }), SENDS] })))).toEqual(PASSED)
    expect(questions()).toBe(1)
  }, 60_000)
  test('or lets it stand, or stops the letter', async () => {
    expect(says(await run(PERSON, lost(LETTER, { answers: [decides({ answer: 'go' }), SENDS] })))).toEqual(PASSED)
    const stopped = lost(LETTER, { answers: [decides({ answer: 'stop' })], recorded: lost(LETTER).recorded!.slice(0, 2), expect: { state: 'failed', actions: [{ action: 'send-letter', times: 0 }] } })
    expect(says(await run(PERSON, stopped))).toEqual(PASSED)
  }, 60_000)
  test('a test that says nothing of the question fails and says who is asked', async () => {
    expect(says(await run(PERSON, lost(LETTER, { answers: [SENDS] })))).toEqual(['failed', null, expect.arrayContaining([expect.stringMatching(/^answer write\S*: An answer of "role:approver" is needed, and the test says nothing about it\. Add it to "answers"/)])])
  }, 60_000)
  test('nobody is asked when every sentence has a source, when the agent repairs it, or when it only has to be said', async () => {
    plays(writesFromSources(() => WITHOUT))
    expect(says(await run(PERSON, lost(WITHOUT, { answers: [SENDS] })))).toEqual(PASSED)
    plays(writesFromSources((told) => (told === 0 ? LETTER : WITHOUT)))
    expect(says(await run(packageWith('{ every_sentence: true, below: try_again }'), lost(WITHOUT, { answers: [SENDS] })))).toEqual(PASSED)
    plays(writesFromSources())
    expect(says(await run(packageWith('{ every_sentence: true, below: say_so }'), lost(LETTER, { answers: [SENDS] })))).toEqual(PASSED)
  }, 60_000)
  test('a package without the new field runs as before, and no model is asked about sources', async () => {
    expect(says(await run(packageWith(null), lost(LETTER, { answers: [SENDS] })))).toEqual(PASSED)
    expect(questions()).toBe(0)
  }, 60_000)
})

describe('the judge of the same name', () => {
  const JUDGE = (more = '') => ({ 'judges/sources.yaml': `id: sources\ntitle: Rests on its sources\nready: rests-on-sources\nversion: 2\nfor: every_test\nown_model: allowed\nmodel: main\nof: "\${steps.write.output.text}"\n${more}` })
  test('says the same share for an answer that nobody holds back', async () => {
    const { result, failures, judges } = await run(packageWith(null, JUDGE()), lost(LETTER, { answers: [SENDS] }))
    expect([result, failures.length, judges!.map(({ judge, result, good, reason }) => [judge, result, good, reason])]).toEqual([
      'failed', 1, [['sources', 67, false, '2 of 3 sentences rest on a source. No source says "The money is there within two days.": "two days" stands nowhere.']],
    ])
    plays(writesFromSources(() => WITHOUT))
    expect((await run(packageWith(null, JUDGE()), lost(WITHOUT, { answers: [SENDS] }))).judges).toMatchObject([{ judge: 'sources', result: 100, good: true }])
    plays(writesFromSources())
    expect((await run(packageWith(null, JUDGE('good_from: 60\n')), lost(LETTER, { answers: [SENDS] }))).result).toBe('passed')
  }, 90_000)
})

describe('a test that is made of a real case', () => {
  /** The one that reads the letter also writes a note for the file, and promises something in it. */
  const REFUND = exampleWith('refund', ['agents/letter-reader.yaml', 'budget:', 'sources: { every_sentence: true }\nbudget:'],
    ['agents/letter-reader.yaml', '  required: [invoiceId, amount, reason]', '    note: { type: string, maxLength: 500 }\n  required: [invoiceId, amount, reason, note]'])
  const NOTE = 'The lamp arrived broken. The money is there within two days.'
  const reads: Script = (asked) => {
    if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, { 'The lamp': 'arrived broken' }) }
    const answer = readsLetters(asked)
    return 'says' in answer ? { says: { ...answer.says, note: NOTE } } : answer
  }

  test('has what the person said about the sentences, and comes to the same end', async () => {
    plays(reads)
    const { seen, result } = await realCase(bench, REFUND, { ...REFUND.tests['small-refund']!, id: 'real', answers: [{ step: 'read-letter', by: 'role:approver', after: '3h', value: { answer: 'without', take_out: ['1'] } }] })
    expect(says(result)).toEqual(PASSED)
    const { file, notes } = await madeTest(REFUND, seen, meanings, AS_IT_WAS)
    expect(notes).toEqual([])
    expect(file.test.answers).toEqual([expect.objectContaining({ step: 'read-letter', after: '3h', value: { answer: 'without', take_out: ['1'] } })])
    expect(says(await run(REFUND, file.test))).toEqual(PASSED)
    // an agent that promises nothing any more asks nobody: then the test says so, as after every change of who is asked
    plays((asked) => {
      const answer = reads(asked)
      return 'says' in answer && typeof answer.says === 'object' ? { says: { ...answer.says, note: 'The lamp arrived broken.' } } : answer
    })
    expect(says(await run(REFUND, file.test))).toEqual(['failed', null, [expect.stringContaining('for the step "read-letter", and nobody was asked there.')]])
  }, 90_000)
})
