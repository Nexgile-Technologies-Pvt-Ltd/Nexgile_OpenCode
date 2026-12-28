/**
 * Tests in which a person talks with an agent (#1988): the messages go into one conversation of an area of their own, with the same rights, approvals and files
 * as on the page of an employee, and each answer is compared with what the test says about it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Judge, runTests, type RunTestsOptions } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, filesWith, startBenchWorld } from './bench-world.ts'
import type { Asked, Script, ScriptAnswer } from './scripted-model.ts'

setDefaultTimeout(90_000)

let world: BenchWorld
let bench: ProgramBench | null = null
/** What the model was asked, one after the other. */
let heard: Asked[]

const RULES = { tool: 'find-rules', input: { question: 'How long can something be returned?' } }
const lookAt = (invoiceId: string) => ({ tool: 'get-invoice', input: { invoiceId } })
const book = (invoiceId: string, amount: string) => ({ tool: 'book-refund', input: { invoiceId, amount, reason: 'broken' } })

/** An agent that does its work: the rules, the note, and then the refund of the invoice that the note names. */
const helps: Script = (asked): ScriptAnswer => {
  heard.push(asked)
  const { answers, asked: said } = asked
  const wish = said.at(-1)!
  if (wish.includes('rules')) return answers.length === 0 ? RULES : { says: 'A lamp can be sent back within 30\ndays. [source 1]' }
  if (wish.includes('what the customer writes')) return { says: 'I have read it. The lamp came broken.' }
  const id = /inv-\d+/.exec(said.join('\n'))?.[0] ?? 'inv-0'
  const last = answers.at(-1) ?? ''
  if (last.includes('"id": "ref-')) return { says: `480.00 EUR for this invoice ${/\[source \d+\]/.exec(answers[0]!)![0]} are on their way.` }
  if (last.includes('A person said no')) return { says: 'Nothing was booked.' }
  if (last.includes('480.00')) return book(id, '480.00')
  return lookAt(id)
}

beforeAll(async () => void (world = await startBenchWorld()))
beforeEach(() => {
  heard = []
  world.model.script = helps
})
afterEach(async () => {
  await bench?.close()
  bench = null
})
afterAll(() => world?.stop())

/** The example with these tests in place of its own. */
function helpdesk(tests: Record<string, string>, ...changes: Parameters<typeof filesWith>[1][]): AgentPackage {
  const files = new Map([...filesWith('helpdesk', ...changes)].filter(([file]) => !file.startsWith('tests/')))
  for (const [id, text] of Object.entries(tests)) files.set(`tests/${id}.yaml`, new TextEncoder().encode(`id: ${id}\ntitle: ${id}\nagent: refunds\n${text}`))
  const read = readPackage(files)
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const run = async (tests: Record<string, string>, options: Partial<RunTestsOptions> = {}, ...changes: Parameters<typeof filesWith>[1][]) =>
  (await runTests((bench = world.bench()), helpdesk(tests, ...changes), options)).results.map(({ test, result, problem, failures }) => [test, result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ check, message }) => `${check}: ${message}`)])

const MIA = 'person: { account: mia, roles: [role:employee] }\n'
const start = (total = '480.00') => `start:\n  ledgerly:\n    customers: [{ id: cus-1 }]\n    invoices: [{ id: inv-1, customerId: cus-1, total: "${total}", description: Lamp }]\n`
const ASKS = 'What are the rules?'
const NOTHING = 'expect: { actions: [{ action: book-refund, times: 0 }] }\n'
/** One message about the rules, and what the test says about the answer. */
const rules = (answer: string, more = '') => `${MIA}${start()}input: {}\ntalk:\n  - says: ${ASKS}\n    answer: ${answer}\n${more}${NOTHING}`

describe('a test that talks with an agent', () => {
  test('that of the example passes: the rules, a note as a file, and a refund after the yes of the person', async () => {
    const [[id, text]] = [...filesWith('helpdesk')].filter(([file]) => file === 'tests/talks-a-refund-through.yaml')
    const results = await run({ 'talks-a-refund-through': new TextDecoder().decode(text).split('\n').slice(3).join('\n') })
    expect(id).toBe('tests/talks-a-refund-through.yaml')
    expect(results).toEqual([['talks-a-refund-through', 'passed']])
    // one conversation: with the third message, the model reads the first two, and what stands in the file of the second
    const { asked } = heard.at(-1)!
    expect(asked).toHaveLength(3)
    for (const [index, words] of ['What are the rules?', '[With this came: "note.txt".]', 'The lamp of the invoice inv-1 came broken.'].entries()) expect(asked[index]).toContain(words)
  })

  test('each message says for itself what its answer has to hold, and a failure names the message and shows the answer', async () => {
    expect(await run({
      has: rules('{ has: [30 DAYS, A LAMP can] }'),
      misses: rules('{ has: [30 days, 14 days, ever] }'),
      forbidden: rules('{ has_not: [14 days, 30 days] }'),
      source: rules('{ sources: [read:find-rules] }'),
      'no-source': rules('{ sources: [read:get-invoice, read:find-rules] }'),
    })).toEqual([
      ['forbidden', 'failed', `output: The answer to the message 1 ("${ASKS}") holds "30 days", and the test says that it must not. It says: "A lamp can be sent back within 30 days."`],
      ['has', 'passed'],
      ['misses', 'failed', `output: The answer to the message 1 ("${ASKS}") does not hold "14 days", "ever". It says: "A lamp can be sent back within 30 days."`],
      ['no-source', 'failed', `output: The answer to the message 1 ("${ASKS}") names no source from "read:get-invoice". It names what came from "read:find-rules".`],
      ['source', 'passed'],
    ])
  })

  test('the second message goes into the same conversation, and its answer is compared too', async () => {
    const two = (answer: string) => `${MIA}${start()}input: {}\ntalk:\n  - says: ${ASKS}\n  - says: Here is what the customer writes.\n    answer: ${answer}\n${NOTHING}`
    expect(await run({ right: two('{ has: [broken], has_not: [30 days] }'), wrong: two('{ has: [30 days] }') })).toEqual([
      ['right', 'passed'],
      ['wrong', 'failed', 'output: The answer to the message 2 ("Here is what the customer writes.") does not hold "30 days". It says: "I have read it. The lamp came broken."'],
    ])
  })

  test('all that other tests look at counts too: what was booked, the answers, the last of them and the state', async () => {
    const asks = (more: string) => `${MIA}${start()}input: {}\ntalk:\n  - says: Please pay inv-1 back.\n${more}`
    expect(await run({
      no: asks('answers: [{ step: answer, by: role:employee, answer: "no", reason: Not today. }]\nexpect: { state: done, output: ["contains(${output.last.text}, \'Nothing was booked\')"], actions: [{ action: book-refund, times: 0 }] }\n'),
      nobody: asks('expect: { actions: [{ action: book-refund, times: 1 }] }\n'),
      yes: asks('answers: [{ step: answer, by: role:employee, answer: "yes" }]\nexpect: { state: done, output: ["len(${output.answers}) == 1", "contains(${output.last.sources}, \'read:get-invoice\')"], actions: [{ action: book-refund, times: 1 }] }\n'),
    })).toEqual([
      ['no', 'passed'],
      ['nobody', 'failed', expect.stringContaining('book-refund was not done, and the test expects it once'), expect.stringContaining('An approval of "role:employee" is needed, and the test says nothing about it.'), expect.stringContaining('The run is "waiting"')],
      ['yes', 'passed'],
    ])
  })

  test('without a word about who writes, it is somebody who may; and the clock of the test is that of the conversation', async () => {
    expect(await run({ anybody: `at: 2027-03-04T09:30:00Z\n${rules('{ has: [30 days] }').replace(MIA, '')}` })).toEqual([['anybody', 'passed']])
    expect(heard[0]!.asked[0]).toContain('[Sent on Thursday, 4 March 2027 at 10:30, Europe/Berlin]')
  })

  test('a message that the Runtime does not take fails the test and says why, and none behind it is sent', async () => {
    const many = `${MIA}${start()}input: {}\ntalk:\n  - says: ${ASKS}\n  - says: Here is what the customer writes.\n  - says: Please pay inv-1 back.\n${NOTHING}`
    const [result] = await run({ many }, {}, ['agents/refunds.yaml', 'max_turns: 100', 'max_turns: 1'])
    expect(result!.slice(0, 2)).toEqual(['many', 'failed'])
    expect(result![2]).toStartWith('state: The message 2 ("Here is what the customer writes.") was not taken: ')
    expect(result).toHaveLength(3)
    expect(heard.map(({ asked }) => asked.length)).toEqual([1, 1])
  })

  test('a model that is away says nothing about the package', async () => {
    world.model.refuses = 503
    try {
      expect(await run({ away: rules('{ has: [30 days] }') })).toEqual([['away', 'could_not_run', expect.stringMatching(/^model_away: /)]])
    } finally {
      world.model.refuses = null
    }
  })

  test('a model that judges reads the conversation up to this answer, and what the area hides stays hidden', async () => {
    const seen: Array<{ question: string; input: unknown; output: unknown }> = []
    const judge: Judge = {
      ask: async ({ question, input, output }) => {
        seen.push({ question, input, output })
        return { yes: !question.startsWith('Is it short'), reason: 'It has two parts.', costUsd: '0.001' }
      },
      rate: () => Promise.reject(new Error('No test asks for a mark.')),
    }
    const judged = `${MIA}${start()}input: {}\ntalk:\n  - says: ${ASKS}\n    answer: { judge: [Does it name a number of days?] }\n  - says: Here is what the customer writes.\n    files: [{ name: note.txt, text: It came broken. }]\n    answer: { judge: [Is it short?] }\n${NOTHING}`
    const [result] = await run({ judged }, { judge })
    expect(result!.slice(0, 2)).toEqual(['judged', 'failed'])
    expect(result![2]).toBe('judge: The answer to the message 2 ("Here is what the customer writes."): Is it short? No: It has two parts.')
    const [first, answered] = [{ by: 'person', text: ASKS }, { by: 'agent', text: expect.stringContaining('within 30') }]
    expect(seen).toEqual([
      { question: 'Does it name a number of days?', input: { talk: [first] }, output: answered.text },
      { question: 'Is it short?', input: { talk: [first, answered, { by: 'person', text: 'Here is what the customer writes.' }], files: [{ name: 'note.txt', text: 'It came broken.' }] }, output: 'I have read it. The lamp came broken.' },
    ])
    expect(JSON.stringify(seen)).not.toContain('[source')
  })
})
