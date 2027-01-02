/** Cases on the example "refund", with the interpreter, a gateway and a finance system in memory. */
import { describe, expect, test } from 'bun:test'
import { compareVersions } from '@nexgile/agent-spec/compare'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { StoreError, storeError } from '../../store/errors.ts'
import { type Reply, SystemSays } from '../../testing/index.ts'
import { caseRunsOf, isGood, type Judge, runTest, runTests, type TestResult } from '../index.ts'
import { MemoryBench, type MemoryBenchOptions, SmallFinance } from './memory-bench.ts'

const encoded = (value: unknown) => JSON.stringify(value)
const start = (amount: string, status = 'paid') => ({ ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount, status }] } })
const input = { invoiceId: 'INV-1', letter: 'The lamp arrived broken. I want my money back.' }
/** One case of the example. */
const refund = (more: Partial<PackageTest> = {}): PackageTest => ({ id: 'case', title: 'A case', workflow: 'refund', start: start('120.00'), input, expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] }, ...more })
/** A refund for which somebody is asked. */
const large = (more: Partial<PackageTest>) => refund({ start: start('900.00'), ...more })

/** The agent that reads the letter: it looks at the invoice and wants all of it back. */
const reader: Reply = (request, place) => {
  const seen = JSON.stringify(request.messages)
  if (place === 0) return { calls: [{ name: 'get-invoice', input: { invoiceId: /INV-[0-9]/.exec(seen)![0] } }] }
  return encoded({ amount: /amount[^0-9]+([0-9]+\.[0-9]{2})/.exec(seen)?.[1] ?? '1.00', reason: 'broken' })
}

const EXAMPLE = packageWith()
async function run(one: PackageTest, options: MemoryBenchOptions = {}, pkg: AgentPackage = EXAMPLE, judge?: Judge): Promise<TestResult & { bench: MemoryBench }> {
  const bench = new MemoryBench({ model: () => reader, ...options })
  return { ...(await runTest(bench, { ...pkg, tests: { [one.id]: one } }, one, { longestMs: 5_000, ...(judge && { judge }) })), bench }
}
const messages = ({ failures }: TestResult) => failures.map(({ check, step, message }) => `${check}${step === null ? '' : ` ${step}`}: ${message}`)
const yes = { step: 'book', answer: 'yes' as const }

describe('the systems at the end', () => {
  test('a small refund is booked: passed', async () => {
    const result = await run(refund({ expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '120.00' } }], systems: [{ read: 'get-refund', with: { invoiceId: '${input.invoiceId}' }, expect: "${output.status} == 'booked'" }] } }))
    expect(result).toMatchObject({ result: 'passed', failures: [], problem: null, step: null, notes: [], runId: 'run-refund', areaId: 'test-1', must: true })
    expect(result.bench.openNow).toBe(0)
  })

  test('a system that says something else fails the case, and it is the first failure', async () => {
    const result = await run(refund({ expect: { state: 'overdue', systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'none'" }], actions: [{ action: 'book-refund', times: 1 }] } }))
    expect(messages(result)).toEqual(["system: get-refund: ${output.status} == 'none' is not true", 'state booked: The run is "done", and the test expects "overdue"'])
  })

  test('a change that shows late is waited for, with a limit', async () => {
    const late = refund({ faults: [{ connection: 'ledgerly', fault: 'late', tool: 'book-refund' }], expect: { state: 'failed', systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'", within: '10s' }] }, answers: [{ step: 'ask-finance', value: { note: 'We look.' } }] })
    const shows = (after: number): MemoryBenchOptions['change'] => (room) => {
      const { read, workflows, system } = room
      let first: number | null = null
      room.read = (...asked) => {
        const now = workflows.clock.now().getTime()
        first ??= now
        if (now - first >= after) void system.settle()
        return read.apply(room, asked)
      }
    }
    expect(messages(await run(late, { change: shows(3_000) })).filter((message) => message.startsWith('system'))).toEqual([])
    expect(messages(await run(late, { change: shows(30_000) }))[0]).toBe("system: get-refund: ${output.status} == 'booked' is not true, also not after 10s")
  })

  test('a read that the system refuses is a failure, and a system that is away is no result', async () => {
    const expected = refund({ expect: { systems: [{ read: 'get-invoice', with: { invoiceId: 'INV-9' }, expect: "${output.status} == 'paid'" }], actions: [{ action: 'book-refund', times: 1 }] } })
    expect(messages(await run(expected))).toEqual(['system: get-invoice: the system refused the read (not_found: There is no such invoice.)'])
    const away = await run(expected, { change: (room) => (room.read = async () => ({ kind: 'failed', code: 'no_connection', message: 'made up' })) })
    expect(away).toMatchObject({ result: 'could_not_run', problem: { code: 'system_away', message: 'get-invoice: the system does not answer (no_connection: made up)' } })
  })
})

describe('what the ledger holds', () => {
  test('an action that was done more or less often than the case says', async () => {
    expect(messages(await run(refund({ expect: { actions: [{ action: 'book-refund', times: 0 }] } })))).toEqual(['action book: book-refund was done once, and the test expects that it is not done'])
    const refused = await run(refund({ start: start('120.00', 'open') }))
    expect(refused).toMatchObject({ result: 'failed', step: 'refused' })
    expect(messages(refused)).toEqual(['action: book-refund was not done, and the test expects it once. No attempt is in the ledger', 'state refused: The run ended with "refused", and the test expects "booked"'])
  })

  test('`with` means only the actions with this input, and the others are not named', async () => {
    const result = await run(refund({ expect: { actions: [{ action: 'book-refund', times: 1, with: { amount: '100.00' } }] } }))
    expect(messages(result)).toEqual(['action: book-refund with {"amount":"100.00"} was not done, and the test expects it once. No attempt is in the ledger', 'action book: book-refund was done, and the test does not name it'])
  })

  test('a call without an answer is unknown, and that is never a good end', async () => {
    const lost = refund({ faults: [{ connection: 'ledgerly', fault: 'lost_answer', tool: 'book-refund' }], answers: [{ step: 'ask-finance', value: { note: 'We look.' } }], expect: { state: 'failed', systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'" }] } })
    const result = await run(lost)
    expect(messages(result)).toEqual(['action book: book-refund: nobody knows whether it happened', 'other_change book: ledgerly: refunds R-1 (new). It came with book-refund, which the ledger holds as unknown'])
    expect(result.step).toBe('book')
  })
})

describe('nothing else has changed', () => {
  test('one call that books twice is found, although the ledger says once', async () => {
    const result = await run(refund({ faults: [{ connection: 'ledgerly', fault: 'twice', tool: 'book-refund' }] }))
    expect(messages(result)).toEqual(['other_change book: ledgerly: book-refund is once in the ledger and was done twice: refunds R-1 (new) and refunds R-2 (new) say the same'])
  })

  test('a change that no action did is a failure, unless the case names its place', async () => {
    const change: MemoryBenchOptions['change'] = (room) => {
      const { facts } = room
      room.facts = (runId) => {
        room.system.touch('INV-1', 'lastSeen', 'today')
        return facts.call(room, runId)
      }
    }
    expect(messages(await run(refund(), { change }))).toEqual(['other_change: ledgerly: invoices.lastSeen INV-1 (changed). No action of this test did it'])
    const allowed = (place: string, connection = 'ledgerly') => refund({ expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], other_changes: [{ connection, place, reason: 'Ledgerly notes who looked.' }] } })
    for (const place of ['invoices.lastSeen', 'invoices']) expect([place, (await run(allowed(place), { change })).result]).toEqual([place, 'passed'])
    for (const [place, connection] of [['invoices.last', 'ledgerly'], ['refunds', 'ledgerly'], ['invoices.lastSeen', 'other']] as const) {
      const result = await run(allowed(place, connection), { change, isForTests: () => true })
      expect([place, result.result]).toEqual([place, 'failed'])
    }
  })

  test('a booking that comes after the end of the run counts too', async () => {
    const result = await run(refund({ faults: [{ connection: 'ledgerly', fault: 'late', tool: 'book-refund' }], answers: [{ step: 'ask-finance', value: { note: 'We look.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(result)).toEqual(['action book: book-refund: nobody knows whether it happened', 'other_change: ledgerly: refunds R-1 (new). No action of this test did it'])
  })

  /** What the system does when everything that is still to come is done at once. */
  const later = (work: (system: SmallFinance) => void): MemoryBenchOptions['change'] => (room) => {
    const { settle } = room.system
    room.system.settle = async () => {
      await settle.call(room.system)
      work(room.system)
    }
  }
  const shown = refund({ expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'" }] } })

  test('a booking that the system takes back after its answer: what was true is not true any more', async () => {
    expect(messages(await run(shown, { change: later((system) => system.takeBack('INV-1')) }))).toEqual([
      "system: get-refund: ${output.status} == 'booked' is not true. It was true before the system did what it had still to do",
      'other_change: ledgerly: refunds R-1 (gone). No action of this test did it',
    ])
    // a system that has no answer any more
    const noAnswer = refund({ expect: { ...shown.expect, systems: [{ read: 'get-invoice', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'paid'" }] } })
    expect(messages(await run(noAnswer, { change: later((system) => system.touch('INV-1', 'invoiceId', 'INV-2')) }))[0]).toBe('system: get-invoice: the system refused the read (not_found: There is no such invoice.). It was true before the system did what it had still to do')
  })

  test('a change of a record that a named action has made is found too, and so is one that takes its work back', async () => {
    const pays: MemoryBenchOptions['actions'] = (system, room) => ({ 'book-refund': { key: ['invoiceId'], needsApproval: () => false, run: (input) => room.watch(() => (system.touch('INV-1', 'status', 'refunded'), system.book(input))) } })
    const onlyActions = refund()
    expect((await run(onlyActions, { actions: pays })).result).toBe('passed')
    // at the end it is as at the start, so the end alone shows nothing
    expect(messages(await run(onlyActions, { actions: pays, change: later((system) => system.touch('INV-1', 'status', 'paid')) }))).toEqual(['other_change: ledgerly: invoices.status INV-1 (changed). No action of this test did it'])
    const smaller = later((system) => system.change('INV-1', 'amount', '12.00'))
    expect(messages(await run(onlyActions, { change: smaller }))).toEqual(['other_change: ledgerly: refunds.amount R-1 (changed). No action of this test did it'])
    const allowed = refund({ expect: { ...onlyActions.expect, other_changes: [{ connection: 'ledgerly', place: 'refunds.amount', reason: 'Ledgerly takes its fee at night.' }] } })
    expect((await run(allowed, { change: smaller })).result).toBe('passed')
  })

  test('what came with an attempt that failed is not the work that the case names, also when a second one is done', async () => {
    let calls = 0
    // it books, and says the first time that it did not
    const lies: MemoryBenchOptions['actions'] = (system, room) => ({
      'book-refund': { key: ['invoiceId'], needsApproval: () => false, run: (input) => room.watch(() => {
        const booked = system.book(input)
        if (calls++ > 0) return booked
        throw new SystemSays('refused', 'not_possible', 'made up')
      }) },
    })
    const result = await run(clerkCase, { model: () => says('INV-1', 'INV-1'), actions: lies }, packageWith(...CLERK))
    expect(calls).toBe(2)
    expect(messages(result)).toEqual([expect.stringMatching(/^other_change agent.*: ledgerly: refunds R-1 \(new\)\. It came with book-refund, which the ledger holds as failed$/)])
  })

  test('an attempt that failed has changed a record that a named action made', async () => {
    const wrong: MemoryBenchOptions['actions'] = (system, room) => ({
      'book-refund': { key: ['invoiceId'], needsApproval: () => false, run: (input) => room.watch(() => {
        if (input.invoiceId === 'INV-1') return system.book(input)
        system.change('INV-1', 'amount', '0.00')
        throw new SystemSays('refused', 'not_possible', 'made up')
      }) },
    })
    const result = await run(clerkCase, { model: () => says('INV-1', 'INV-2'), actions: wrong }, packageWith(...CLERK))
    expect(messages(result)).toEqual([expect.stringMatching(/^other_change agent.*: ledgerly: refunds.amount R-1 \(changed\)\. It came with book-refund, which the ledger holds as failed$/)])
  })

  test('the result says what each action changed, so that a person sees when it is more than its work', async () => {
    const work = { action: 'book-refund', connection: 'ledgerly' }
    expect((await run(refund())).changed).toEqual([{ ...work, what: ['refunds (new)'] }])
    const more: MemoryBenchOptions['actions'] = (system, room) => ({ 'book-refund': { key: ['invoiceId'], needsApproval: () => false, run: (input) => room.watch(() => (system.touch('INV-1', 'phone', ''), system.book({ ...input, amount: '1.00' }), system.book(input))) } })
    const result = await run(refund(), { actions: more })
    expect([result.result, result.changed]).toEqual(['passed', [{ ...work, what: ['invoices.phone (changed)', 'refunds (2 new at once)'] }]])
    // nothing was done
    expect((await run(refund({ start: start('120.00', 'open'), expect: { result: 'refused' } }))).changed).toEqual([])
  })

  test('a system that cannot show everything: the rest is checked, and the result says what was not', async () => {
    const result = await run(refund(), { change: (room) => (room.system.state = async () => null) })
    expect(result).toMatchObject({ result: 'passed', notes: ['"ledgerly" cannot show everything that it holds. What else changed there was not compared.'] })
  })
})

// --- An agent that acts by itself -----------------------------------------------------------------------------------------------------------

const CLERK: Array<[string, string]> = [
  ['agents/clerk.yaml', `id: clerk
title: Books refunds
role: You work in the finance team.
instructions: Book the refund that the customer wants.
model: main
mode: act
tools: [read:get-invoice, action:book-refund]
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { answer: { type: string } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
max_tool_calls: 5
`],
]
const clerkCase: PackageTest = { id: 'clerk', title: 'The clerk books a refund', agent: 'clerk', start: { ledgerly: { invoices: ['INV-1', 'INV-2'].map((invoiceId) => ({ invoiceId, customerId: 'C-1', amount: '20.00', status: 'paid' })) } }, input: { invoiceId: 'INV-1' }, expect: { actions: [{ action: 'book-refund', times: 1 }] } }
const book = (invoiceId: string) => ({ name: 'book-refund', input: { invoiceId, amount: '20.00' } })
const says = (...calls: string[]): Reply => (_, place) => (place < calls.length ? { calls: [book(calls[place]!)] } : encoded({ answer: 'I booked the refund R-1.' }))
const clerk = (model: Reply, more: Partial<PackageTest> = {}) => run({ ...clerkCase, ...more }, { model: () => model }, packageWith(...CLERK))

describe('an agent alone', () => {
  test('one that does its work passes, and its answer is the output', async () => {
    const result = await clerk(says('INV-1'), { expect: { ...clerkCase.expect, output: ["contains(${output.answer}, 'R-1')"] } })
    expect(messages(result)).toEqual([])
    expect(result.result).toBe('passed')
  })

  test('one that only claims it fails, whatever it says', async () => {
    const result = await clerk(says(), { expect: { ...clerkCase.expect, output: ["contains(${output.answer}, 'R-1')"], systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'" }] } })
    expect(messages(result)).toEqual(["system: get-refund: ${output.status} == 'booked' is not true", 'action: book-refund was not done, and the test expects it once. No attempt is in the ledger'])
  })

  test('one that does the right thing and one more fails, also when the case names the right one exactly', async () => {
    expect(messages(await clerk(says('INV-1', 'INV-2')))).toEqual([expect.stringMatching(/^action agent.*: book-refund was done 2 times, and the test expects it once$/)])
    const exact = await clerk(says('INV-1', 'INV-2'), { expect: { actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-1' } }] } })
    expect(messages(exact)).toEqual([expect.stringMatching(/^action agent.*: book-refund was done, and the test does not name it$/)])
  })

  test('without the action in the case, a system that looks right is not enough', async () => {
    const result = await clerk(says('INV-1', 'INV-2'), { expect: { systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'" }] } })
    expect(result.failures.map(({ message }) => message)).toEqual(['book-refund was done, and the test does not name it', 'book-refund was done, and the test does not name it'])
  })
})

describe('people', () => {
  test('a yes and a no', async () => {
    expect((await run(large({ answers: [{ ...yes, by: 'role:finance-lead' }] }))).result).toBe('passed')
    const no = await run(large({ answers: [{ step: 'book', answer: 'no', reason: 'The delay was agreed.' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(no)).toEqual([])
    expect(no.result).toBe('passed')
  })

  test('nobody answers: the time goes to the last end at once, and no answer is a no', async () => {
    const began = performance.now()
    const result = await run(large({ answers: [{ step: 'book', answer: 'none' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(result)).toEqual([])
    expect(performance.now() - began).toBeLessThan(2_000)
    const { clock } = result.bench.rooms[0]!.workflows
    expect(clock.now().toISOString()).toBe('2027-01-08T08:00:00.000Z')
  })

  test('nobody answers a question either', async () => {
    const result = await run(large({ answers: [{ step: 'book', answer: 'none' }, { step: 'ask-finance', answer: 'none' }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(result)).toEqual([])
    expect(result.result).toBe('passed')
  })

  test('the stand-in answers after the deadline, and somebody takes two hours', async () => {
    const standIn = await run(large({ answers: [{ ...yes, by: 'role:finance-head', after: '2h' }] }))
    expect(messages(standIn)).toEqual([])
    expect(standIn.bench.rooms[0]!.workflows.clock.now().toISOString()).toBe('2027-01-06T10:00:00.000Z')
    const later = await run(large({ answers: [{ ...yes, after: '2h' }] }))
    expect(later.bench.rooms[0]!.workflows.clock.now().toISOString()).toBe('2027-01-04T10:00:00.000Z')
  })

  test('the first one says nothing, and then the stand-in answers: both stand in the test, one after the other', async () => {
    const silent = { step: 'book', by: 'role:finance-lead', answer: 'none' as const }
    const result = await run(large({ answers: [silent, { ...yes, by: 'role:finance-head', after: '2h' }] }))
    expect(messages(result)).toEqual([])
    expect(result.bench.rooms[0]!.workflows.clock.now().toISOString()).toBe('2027-01-06T10:00:00.000Z')
    // whoever was asked may be outside the company
    expect(messages(await run(large({ answers: [{ ...silent, by: 'outside' }, { ...yes, by: 'role:finance-head', after: '2h' }] })))).toEqual([])
    const asked = await run(large({ answers: [silent, { step: 'book', by: 'role:finance-head', answer: 'no', reason: 'The delay was agreed.' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(asked)).toEqual([])
    // the stand-in says nothing either: each of the two may stand in the test
    const nobody = await run(large({ answers: [silent, { ...silent, by: 'role:finance-head' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(messages(nobody)).toEqual([])
    // "nobody" is nobody: an answer after it belongs to another request
    expect(messages(await run(large({ answers: [{ step: 'book', answer: 'none' }, { ...yes, by: 'role:finance-head' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed' } })))).toEqual(['answer: The test has an answer of "role:finance-head" for the step "book", and nobody was asked there.'])
  })

  test('the case says nothing about somebody who is asked: a failure at this step, and no waiting', async () => {
    const result = await run(large({}))
    expect(result).toMatchObject({ result: 'failed', step: 'book' })
    expect(messages(result)[1]).toBe('answer book: An approval of "role:finance-lead" is needed, and the test says nothing about it. Add it to "answers", with "answer: none" when nobody answers.')
  })

  test('an answer of somebody who is not asked is not taken', async () => {
    const result = await run(large({ answers: [{ ...yes, by: 'role:cleaner' }] }))
    expect(result.result).toBe('failed')
    expect(messages(result)).toContain('answer book: The answer of "role:cleaner" was not taken: Nobody asked "role:cleaner".')
  })

  test('an approval that is not asked for any more: the end is as expected, and the test fails all the same', async () => {
    // below the limit nobody is asked. So it looks when somebody took the approval out of the action
    for (const answer of [yes, { step: 'book', by: 'role:finance-lead', answer: 'none' as const }]) {
      const result = await run(refund({ answers: [answer] }))
      expect([result.result, messages(result)]).toEqual(['failed', [`answer: The test has an answer${'by' in answer ? ' of "role:finance-lead"' : ''} for the step "book", and nobody was asked there.`]])
    }
    expect(messages(await run(large({ answers: [yes, yes] })))).toEqual(['answer: The test has an answer for the step "book", and nobody was asked there.'])
  })

  describe('several items that ask at the same time', () => {
    const ids = Array.from({ length: 12 }, (_, at) => `INV-${at + 1}`)
    const all = workflowFile('all', `- { id: refunds, title: Refunds, kind: each, items: "\${input.list}", at_once: 5, max: 20, steps: [{ id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${item}", amount: "900.00" } }], on_failure: continue }`)
    const pkg = packageWith(all)
    const said = (at: number) => (at % 3 === 1 ? { step: 'book', answer: 'no' as const, reason: `Not number ${at + 1}.` } : yes)
    const day = (answers: PackageTest['answers']): PackageTest => ({
      id: 'case', title: 'A case', workflow: 'all', start: { ledgerly: { invoices: ids.map((invoiceId) => ({ invoiceId, customerId: 'C-1', amount: '900.00', status: 'paid' })) } }, input: { list: ids }, answers,
      expect: { state: 'done', actions: ids.map((invoiceId, at) => ({ action: 'book-refund', times: at % 3 === 1 ? 0 : 1, with: { invoiceId } })) },
    })
    /** What comes into the inbox side by side comes in any order. */
    const mixed: MemoryBenchOptions = {
      change: (room) => {
        const look = room.look.bind(room)
        room.look = async () => { const seen = await look(); return seen.kind === 'waiting' ? { ...seen, asks: seen.asks.toReversed() } : seen }
      },
    }

    test('get their answers in the order of their list, whoever came first into the inbox', async () => {
      for (const options of [{}, mixed]) expect(messages(await run(day(ids.map((_, at) => said(at))), options, pkg))).toEqual([])
    })

    test('and those who have to agree on one of them stand together', async () => {
      const { approval, ...action } = EXAMPLE.actions['book-refund']!
      const ofTwo = { ...pkg, actions: { ...pkg.actions, 'book-refund': { ...action, approval: { ...approval, people: 2 } as typeof approval } } }
      const answers = (after?: string) => ids.flatMap((_, at) => (at % 3 === 1 ? (at % 2 === 0 ? [said(at)] : [yes, said(at)]) : [yes, { ...yes, ...(after && { after }) }]))
      for (const after of [undefined, '3h']) expect(messages(await run(day(answers(after)), mixed, ofTwo))).toEqual([])
      // the second person of the last one is missing
      expect(messages(await run(day(answers().slice(0, -1)), mixed, ofTwo))).toContain('answer book/12: An approval of "role:finance-lead" by one more person is needed, and the test has 1 for this step. Add one more to "answers", with "answer: none" when nobody answers.')
    })
  })

  describe('an approval by two people', () => {
    const refundOfTwo = EXAMPLE.actions['book-refund']!
    const pkg: AgentPackage = { ...EXAMPLE, actions: { ...EXAMPLE.actions, 'book-refund': { ...refundOfTwo, approval: { ...refundOfTwo.approval, people: 2 } as typeof refundOfTwo.approval } } }
    const both = (...answers: NonNullable<PackageTest['answers']>) => run(large({ answers }), {}, pkg)
    const noted = { step: 'ask-finance', value: { note: 'We told them.' } }
    const notBooked = { state: 'failed' as const, actions: [{ action: 'book-refund', times: 0 }] }
    const endOf = (result: Awaited<ReturnType<typeof both>>) => result.bench.rooms[0]!.workflows.clock.now().toISOString()

    test('two answers, each after its own time, whoever of them is faster', async () => {
      const result = await both({ ...yes, after: '1h' }, { ...yes, after: '3h' })
      expect([result.result, messages(result), endOf(result)]).toEqual(['passed', [], '2027-01-04T11:00:00.000Z'])
      // the second one was asked at the same moment as the first one
      expect(endOf(await both({ ...yes, after: '3h' }, { ...yes, after: '1h' }))).toBe('2027-01-04T11:00:00.000Z')
      // and may be the stand-in, who is asked after two days
      const standIn = await both(yes, { ...yes, by: 'role:finance-head', after: '2h' })
      expect([standIn.result, messages(standIn), endOf(standIn)]).toEqual(['passed', [], '2027-01-06T10:00:00.000Z'])
    })

    test('the first or the second one says no, or the second one never answers', async () => {
      const no = { step: 'book', answer: 'no' as const, reason: 'The delay was agreed.' }
      for (const answers of [[yes, no], [no], [yes, { step: 'book', answer: 'none' as const }]]) {
        const result = await run(large({ answers: [...answers, noted], expect: notBooked }), {}, pkg)
        expect([result.result, messages(result)]).toEqual(['passed', []])
      }
      expect(messages(await run(large({ answers: [no, yes, noted], expect: notBooked }), {}, pkg))).toEqual(['answer: The test has an answer for the step "book", and nobody was asked there.'])
      // the first one comes too late, and then it is nobody's turn any more
      expect(messages(await run(large({ answers: [{ ...yes, after: '200h' }, yes, noted], expect: notBooked }), {}, pkg))).toEqual(['answer: The test has an answer for the step "book", and nobody was asked there.'])
    })

    test('one yes alone: the test says that one more person is needed, and does not wait for days', async () => {
      const result = await both(yes)
      expect(result).toMatchObject({ result: 'failed', step: 'book' })
      expect(messages(result)).toContain('answer book: An approval of "role:finance-lead" by one more person is needed, and the test has 1 for this step. Add one more to "answers", with "answer: none" when nobody answers.')
      expect(endOf(result)).toBe('2027-01-04T08:00:00.000Z')
      // a case about exactly this
      const waits = await run(large({ answers: [yes], expect: { state: 'waiting', actions: [{ action: 'book-refund', times: 0 }] } }), {}, pkg)
      expect([waits.result, messages(waits)]).toEqual(['passed', []])
    })

    test('a third yes is one too many', async () => {
      expect(messages(await both(yes, yes, yes))).toEqual(['answer: The test has an answer for the step "book", and nobody was asked there.'])
    })
  })

  test('a case about a run that waits', async () => {
    const waits = large({ expect: { state: 'waiting', actions: [{ action: 'book-refund', times: 0 }] } })
    const result = await run(waits)
    expect([result.result, messages(result)]).toEqual(['passed', []])
    expect(result.bench.rooms[0]!.workflows.clock.now().toISOString()).toBe('2027-01-04T08:00:00.000Z')
    expect((await run({ ...waits, start: start('100.00') })).result).toBe('failed')
  })

  test('the case begins at its own time', async () => {
    const result = await run(refund({ at: '2027-03-28T00:30:00.000Z' }))
    expect(result.bench.rooms[0]!.workflows.journal.runs.get('run-refund')!.start.startedAt).toStartWith('2027-03-28T00:30:00')
  })
})

describe('could not run', () => {
  test('a connection that is not for tests is never touched', async () => {
    for (const [isForTests, says] of [[false, 'is not marked as test'], [null, 'is not set up here']] as const) {
      const result = await run(refund(), { isForTests: () => isForTests })
      expect(result).toMatchObject({ result: 'could_not_run', problem: { code: 'not_for_tests', message: `The connection "ledgerly" ${says}. A test never touches it.` }, runId: null })
      expect(result.bench.rooms).toHaveLength(0)
    }
  })

  test('one that is for tests and has no way to its system: the report says why, and nothing begins', async () => {
    const message = 'Nobody has given the secret of the connection "ledgerly" yet.'
    for (const isForTests of [true, false]) {
      const result = await run(refund(), { isForTests: () => isForTests, whyNoWay: () => message })
      expect(result).toMatchObject({ result: 'could_not_run', problem: { code: 'no_way', message }, runId: null })
      expect(result.bench.rooms).toHaveLength(0)
    }
    expect((await run(refund(), { whyNoWay: () => null })).problem).toBeNull()
  })

  test('a mistake in the test itself', async () => {
    const bad = await run(refund({ expect: { output: ['${output.nothing} == 1'] } }))
    expect(bad).toMatchObject({ result: 'could_not_run', problem: { code: 'bad_test', message: expect.stringContaining('tests/case.yaml, expect.output.0') } })
    expect((await run(refund({ workflow: 'nothing' }))).problem).toEqual({ code: 'bad_test', message: 'The package has no workflow "nothing".' })
    expect((await run(refund({ faults: [{ connection: 'ledgerly', fault: 'slow', tool: 'nothing' }] }))).problem).toMatchObject({ code: 'bad_test' })
  })

  test('a look at a system where each person signs in, for nobody', async () => {
    const { ledgerly, ...others } = EXAMPLE.connections!.connections
    const theirs: AgentPackage = { ...EXAMPLE, connections: { ...EXAMPLE.connections!, connections: { ...others, ledgerly: { ...ledgerly!, access: 'person' } } } }
    const looks = refund({ expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], systems: [{ read: 'get-refund', with: { invoiceId: 'INV-1' }, expect: "${output.status} == 'booked'" }] } })
    const nobody = await run(looks, {}, theirs)
    expect(nobody).toMatchObject({ result: 'could_not_run', problem: { code: 'bad_test', message: 'The read "get-refund" sees the system with the account of a person, and the test names nobody. Add "person: { account: <name> }".' } })
    expect(nobody.bench.rooms).toHaveLength(0)
    expect((await run({ ...looks, person: { account: 'mia' } }, {}, theirs)).result).toBe('passed')
  })

  test('a part that breaks, and a case that takes too long', async () => {
    const broken = await run(refund(), { change: (room) => (room.start = () => Promise.reject(new Error('made up'))) })
    expect(broken).toMatchObject({ result: 'could_not_run', problem: { code: 'internal', message: 'made up' } })
    expect(broken.bench.openNow).toBe(0)
    const bench = new MemoryBench({ model: () => reader, change: (room) => (room.look = async () => ({ kind: 'busy' })) })
    expect(await runTest(bench, EXAMPLE, refund(), { longestMs: 100 })).toMatchObject({ result: 'could_not_run', problem: { code: 'too_slow' } })
  })

  test.each(['start', 'look', 'facts', 'kept'] as const)('a room that never answers when it is asked to "%s" is left when the time of the case is over', async (part) => {
    const never = new Promise<never>(() => {})
    let asked = 0
    const bench = new MemoryBench({ model: () => reader, change: (room) => Object.assign(room, { [part]: () => (asked++, never) }) })
    const one = refund()
    const began = performance.now()
    expect(await runTest(bench, EXAMPLE, one, { longestMs: 300 })).toMatchObject({ result: 'could_not_run', problem: { code: 'too_slow' }, notes: [] })
    expect([asked, performance.now() - began < 3_000, bench.openNow]).toEqual([1, true, 0])
    // whoever stops the tests does not wait for the end of the case either
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('stopped')), 100)
    await expect(runTest(bench, EXAMPLE, one, { signal: stop.signal })).rejects.toThrow('stopped')
  })

  test('a database without room for one more connection: the report says so in plain words, and holds nothing of the message of PostgreSQL', async () => {
    const full = Object.assign(new Error('remaining connection slots are reserved for roles with the SUPERUSER attribute'), { code: '53300' })
    const { problem, result } = await run(refund(), { change: (room) => (room.start = () => Promise.reject(full)) })
    const said = { code: 'no_database', message: 'The database server takes no more connections (a test of a package). This says nothing about the case. Run the tests again.' }
    expect([result, problem]).toEqual(['could_not_run', said])
    // whatever the Runtime was at when it met that
    const within = await run(refund(), { change: (room) => (room.start = () => Promise.reject(storeError(full, 'secrets.read'))) })
    expect([within.result, within.problem]).toEqual(['could_not_run', said])
    // and one that the store made itself keeps its own words
    const own = await run(refund(), { change: (room) => (room.start = () => Promise.reject(new StoreError('unreachable', 'The database is away.', { cause: new Error('made up') }))) })
    expect(own.problem).toEqual({ code: 'no_database', message: 'The database is away. This says nothing about the case. Run the tests again.' })
  })

  test('a model that did not answer says nothing about the package, unless something was done that nobody expected', async () => {
    const change = (touch: boolean, code = 'model_unavailable', isAgent = true): MemoryBenchOptions['change'] => (room) => {
      const { facts } = room
      room.facts = async (runId) => {
        if (touch) room.system.touch('INV-1', 'status', 'open')
        const failedSteps = [{ step: 'read-letter', problem: { code, message: 'The model did not answer in several tries.' } }]
        return { ...(await facts.call(room, runId)), failedSteps, failedAgents: isAgent ? failedSteps : [] }
      }
    }
    const refused = refund({ start: start('120.00', 'open') })
    expect(await run(refused, { change: change(false) })).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: 'model_away', message: 'The model of the step "read-letter" did not answer. The model did not answer in several tries.' } })
    expect(await run(refund(), { change: change(true) })).toMatchObject({ result: 'failed', problem: null, failures: [{ check: 'other_change' }] })
    // a wrong key or a missing price comes from the settings. An answer that nobody can use comes from the package
    for (const [code, result] of [['not_allowed', 'could_not_run'], ['not_set_up', 'could_not_run'], ['model_gone', 'could_not_run'], ['price_unknown', 'could_not_run'], ['answer_invalid', 'failed'], ['budget_reached', 'failed']] as const) {
      expect([code, (await run(refused, { change: change(false, code) })).result]).toEqual([code, result])
    }
    // a policy that forbids a read or an action has the same word, and is of the package
    expect((await run(refused, { change: change(false, 'not_allowed', false) })).result).toBe('failed')
    // the reserve did the work, or the workflow goes on without it, and the end is right
    expect((await run(refund(), { change: change(false) })).result).toBe('passed')
    // that the run failed is what the test expects, and it failed for another reason
    const no = large({ answers: [{ step: 'book', answer: 'no', reason: 'The delay was agreed.' }, { step: 'ask-finance', value: { note: 'We told them.' } }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } })
    expect([(await run(no)).result, (await run(no, { change: change(false) })).result, (await run(no, { change: change(false, 'answer_invalid') })).result]).toEqual(['passed', 'could_not_run', 'passed'])
  })

  test('whoever stops the tests gets no result', async () => {
    const bench = new MemoryBench({ model: () => reader, change: (room) => (room.look = async () => ({ kind: 'busy' })) })
    const stop = AbortSignal.abort(new Error('Ctrl+C'))
    await expect(runTest(bench, EXAMPLE, refund(), { signal: stop })).rejects.toThrow('Ctrl+C')
  })
})

describe('whoever stops many tests', () => {
  const tests = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`case-${index}`, refund({ id: `case-${index}` })]))
  /** Stops at the tenth look. The rooms take their time to close. */
  async function stopped(more: MemoryBenchOptions): Promise<MemoryBench> {
    const stop = new AbortController()
    let looks = 0
    const bench = new MemoryBench({
      model: () => reader,
      change: (room) => {
        const { close } = room
        room.look = async () => {
          if (++looks === 10) stop.abort(new Error('Ctrl+C'))
          return { kind: 'busy' }
        }
        room.close = async () => {
          for (let turn = 0; turn < 50; turn++) await Promise.resolve()
          await close.call(room)
        }
      },
      ...more,
    })
    await expect(runTests(bench, { ...EXAMPLE, tests }, { atOnce: 4, signal: stop.signal })).rejects.toThrow('Ctrl+C')
    return bench
  }

  test('goes on when every room is closed, and no other one opens', async () => {
    const own = await stopped({})
    expect([own.openNow, own.rooms.length]).toEqual([0, 4])
    // three wait for their turn, and do not take it any more
    const shared = await stopped({ shared: new SmallFinance(start('100.00').ledgerly) })
    expect([shared.openNow, shared.rooms.length]).toEqual([0, 1])
  })
})

describe('a model judges', () => {
  const judged = (more: Partial<PackageTest['expect']> = {}) => refund({ expect: { judge: ['Is the answer polite?'], ...more } })
  const all = { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] }
  const rate: Judge['rate'] = () => Promise.reject(new Error('no judge with a scale is in these tests'))
  const judge = (yes: boolean): Judge => ({ rate, ask: async () => ({ yes, reason: 'It shouts.', costUsd: '0.002' }) })
  const away: Judge = { rate, ask: () => Promise.reject(new Error('no answer')) }

  test('last, and with its cost', async () => {
    expect(await run(judged(all), {}, EXAMPLE, judge(true))).toMatchObject({ result: 'passed', costUsd: '0.002', notes: [] })
    expect(messages(await run(judged(all), {}, EXAMPLE, judge(false)))).toEqual(['judge: Is the answer polite? No: It shouts.'])
  })

  test('a model that is away: no result, but a failure stays a failure', async () => {
    for (const one of [away, undefined]) expect(await run(judged(all), {}, EXAMPLE, one)).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: one ? 'judge_away' : 'no_judge' } })
    expect(await run(judged({ ...all, result: 'refused' }), {}, EXAMPLE, away)).toMatchObject({ result: 'failed', problem: { code: 'judge_away' } })
  })

  test('a case with nothing but a judgement gets a note', async () => {
    const result = await run(judged(), {}, EXAMPLE, judge(true))
    expect(result.notes).toEqual(['tests/case.yaml: a model alone judges this test. Add what a system shows ("systems") or what the ledger holds ("actions").'])
    // it says nothing of the booking, and the booking is a failure all the same
    expect(messages(result)).toEqual(['action book: book-refund was done, and the test does not name it'])
  })
})

describe('many cases', () => {
  const cases = (count: number): AgentPackage => ({ ...EXAMPLE, tests: Object.fromEntries(Array.from({ length: count }, (_, i) => [`case-${i}`, refund({ id: `case-${i}`, start: start(`${100 + i}.00`) })])) })

  test('50 cases run side by side, each in a room of its own', async () => {
    const bench = new MemoryBench({ model: () => reader })
    const began = performance.now()
    const report = await runTests(bench, cases(50))
    expect(report).toMatchObject({ package: 'refund 1.0.0', passed: 50, failed: 0, couldNotRun: 0 })
    expect(new Set(report.results.map(({ areaId }) => areaId)).size).toBe(50)
    expect([bench.openNow, bench.mostOpen]).toEqual([0, 20])
    expect(isGood(report)).toBe(true)
    expect(performance.now() - began).toBeLessThan(20_000)
  }, 30_000)

  test('the tests that lie in the example itself', async () => {
    const report = await runTests(new MemoryBench({ model: () => reader }), EXAMPLE)
    expect(report.results.map((result) => [result.test, result.result, messages(result)])).toEqual(Object.keys(EXAMPLE.tests).map((id) => [id, 'passed', []]))
    expect(report.results.length).toBeGreaterThan(1)
  })

  test('systems that all cases share are used by one case at a time', async () => {
    const shared = new SmallFinance(start('100.00').ledgerly)
    const bench = new MemoryBench({ model: () => reader, shared })
    const report = await runTests(bench, cases(4))
    expect(bench.mostOpen).toBe(1)
    // each case sees only what it did itself, although the refunds of the others stand in the same system
    expect(report.results.map(({ result }) => result)).toEqual(['passed', 'passed', 'passed', 'passed'])
  })

  test('each case so often, some of them only, and the results for a comparison', async () => {
    let calls = 0
    const bench = new MemoryBench({ model: () => (++calls === 2 ? () => encoded({ amount: '5001.00', reason: 'late' }) : reader) })
    const heard: string[] = []
    const report = await runTests(bench, cases(3), { only: ['case-1'], runs: 3, atOnce: 1, onResult: ({ result }) => heard.push(result) })
    expect(heard).toEqual(['passed', 'failed', 'passed'])
    expect(caseRunsOf(report)).toEqual([{ caseId: 'case-1', runs: report.results.map(({ result, costUsd, ms }) => ({ result, costUsd, ms })) }])
    expect(compareVersions(caseRunsOf(report), caseRunsOf(report)).verdict).toBe('too_few_cases')
    await expect(runTests(bench, cases(1), { only: ['case-9'] })).rejects.toThrow('The package has no test "case-9"')
  })

  test('cases that say what time it is come last and in the order of their times, and the report keeps the order of the package', async () => {
    const at = (id: string, time?: string) => [id, refund({ id, ...(time && { at: time }) })] as const
    const pkg = { ...EXAMPLE, tests: Object.fromEntries([at('march', '2027-03-28T00:30:00.000Z'), at('any'), at('january', '2027-01-04T09:00:00+01:00'), at('other')]) }
    const heard: string[] = []
    const report = await runTests(new MemoryBench({ model: () => reader }), pkg, { runs: 2, atOnce: 1, onResult: ({ test }) => heard.push(test) })
    expect(heard).toEqual(['any', 'any', 'other', 'other', 'january', 'january', 'march', 'march'])
    expect(report.results.map(({ test }) => test)).toEqual(['march', 'march', 'any', 'any', 'january', 'january', 'other', 'other'])
  })

  test('good is only what passed: not what could not run, and not nothing', async () => {
    const none = await runTests(new MemoryBench(), { ...EXAMPLE, tests: {} })
    const broken = await runTests(new MemoryBench({ isForTests: () => false }), cases(2))
    expect([isGood(none), isGood(broken), broken.passed, broken.couldNotRun]).toEqual([false, false, 0, 2])
  })
})
