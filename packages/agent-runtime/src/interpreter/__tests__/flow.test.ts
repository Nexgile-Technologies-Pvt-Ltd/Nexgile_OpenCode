/** How steps go on from each other: failures, loops, runs inside runs, times, people, and what the record says about it. */
import { describe, expect, test } from 'bun:test'
import { notPutBack } from '../../content-checks/signs.ts'
import { type ActionGateway, type ActionRequest, type ActionResult, approvalSignal, continueSignal, type JsonObject, questionSignal, type RunEvent, workerSignal } from '../../contracts/index.ts'
import { KeyNotHere } from '../../record/index.ts'
import { StoreError } from '../../store/index.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { FunctionCall, FunctionResult, RunStart } from '../index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, ScriptedModel, SystemSays, turn } from '../../testing/index.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'

const RUN = 'run-flow'
const HOUR = 3_600_000
const read = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: read, read: get-invoice, with: { invoiceId: ${id} }${more} }`
const paid = (invoiceId: string) => ({ invoiceId, amount: '40.00', status: 'paid' })

/** A gateway whose reads fail for the invoices that are named, and whose action books. */
function bank(fails: Record<string, () => never> = {}): MemoryGateway {
  return new MemoryGateway({
    reads: {
      'get-invoice': {
        run: ({ invoiceId }) => {
          if (Object.hasOwn(fails, String(invoiceId))) fails[String(invoiceId)]!()
          return paid(String(invoiceId))
        },
      },
    },
    actions: { 'book-refund': { key: ['invoiceId'], run: ({ invoiceId }) => ({ refundId: `G-${String(invoiceId)}` }), needsApproval: ({ amount }) => Number(amount) > 500 } },
  })
}
const no = (code: string, what: SystemSays['what'] = 'refused') => () => {
  throw new SystemSays(what, code)
}
const make = (steps: string, more?: string, options: MemoryWorkflowsOptions = {}) => new MemoryWorkflows(flow(steps, more), { gateway: bank(), ...options })
const ends = (workflows: MemoryWorkflows, runId = RUN) => Object.fromEntries(workflows.record.of(runId, 'step.finished').map(({ step, result }) => [step, result]))
const problemOf = (workflows: MemoryWorkflows, step: string) => workflows.record.of(RUN, 'step.finished').find(event => event.step === step)?.problem

describe('when a step fails', () => {
  const failing = { gateway: bank({ bad: no('closed') }) }

  test('the run stops: what comes after does not begin, and the engine names the step', async () => {
    const workflows = make(`- ${read('bad')}\n- ${read('after')}`, undefined, failing)
    const run = await workflows.run('flow')
    expect(run).toMatchObject({ result: 'failed', output: null, problem: { code: 'closed', details: { step: 'bad' } }, engine: { state: 'failed', reason: expect.stringContaining('Step "bad" failed') } })
    expect(ends(workflows)).toEqual({ bad: 'failed' })
  })

  test('"continue": the run goes on, and the output is missing', async () => {
    const workflows = make(`- ${read('bad', ', on_failure: continue')}\n- { id: ask-first, title: A, kind: end, result: missing, when: "is_missing(\${steps.bad.output.status})" }`, undefined, failing)
    expect((await workflows.run('flow')).engine.output).toMatchObject({ result: 'done', end: { result: 'missing' } })
    expect(ends(workflows)).toEqual({ bad: 'failed', 'ask-first': 'done' })
  })

  test.each([
    ['stop', { result: 'failed', problem: { code: 'closed' } }, { bad: 'failed', repair: 'done' }],
    ['continue', { result: 'done', problem: null }, { bad: 'failed', repair: 'done', after: 'done' }],
  ])('steps of its own, then "%s"', async (then, run, steps) => {
    const workflows = make(`- ${read('bad', `, on_failure: { steps: [${read('repair')}], then: ${then} }`)}\n- ${read('after')}`, undefined, failing)
    expect(await workflows.run('flow')).toMatchObject(run)
    expect(ends(workflows)).toEqual(steps as never)
  })

  test('an "end" in those steps ends the run in its own way', async () => {
    const workflows = make(`- ${read('bad', ', on_failure: { steps: [{ id: sorry, title: S, kind: end, result: sorry }], then: continue }')}\n- ${read('after')}`, undefined, failing)
    expect(await workflows.run('flow')).toMatchObject({ result: 'done', engine: { state: 'done', output: { end: { step: 'sorry', result: 'sorry' } } } })
    expect(ends(workflows)).toEqual({ bad: 'failed', sorry: 'done' })
  })

  test('when those steps fail too, the first failure is the one that counts', async () => {
    const workflows = make(`- ${read('bad', `, on_failure: { steps: [${read('worse')}], then: continue }`)}\n- ${read('after')}`, undefined, { gateway: bank({ bad: no('closed'), worse: no('on_fire') }) })
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'closed' } })
    expect(ends(workflows)).toEqual({ bad: 'failed', worse: 'failed' })
  })

  test('the step around it can go on instead', async () => {
    const workflows = make(
      `- { id: both, title: Both, kind: parallel, on_failure: continue, branches: [{ id: a, title: A, steps: [${read('bad')}, ${read('never')}] }, { id: b, title: B, steps: [${read('good')}] }] }\n- ${read('after')}`,
      undefined, failing,
    )
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual({ bad: 'failed', good: 'done', both: 'failed', after: 'done' })
    expect(problemOf(workflows, 'both')).toEqual({ code: 'inside_failed', message: 'The step "bad" inside it failed.', details: { step: 'bad', code: 'closed' }, by: null })
  })

  test('two branches that fail at the same moment: both are in the record, and the first place counts, whichever was faster', async () => {
    for (const slow of ['one', 'two']) {
      let open = () => {}
      const opened = new Promise<void>(resolve => (open = resolve))
      const gateway = new MemoryGateway({
        reads: {
          'get-invoice': {
            run: async ({ invoiceId }) => {
              if (invoiceId === slow) await opened
              else open()
              throw new SystemSays('refused', `no-${String(invoiceId)}`)
            },
          },
        },
      })
      const workflows = make(`- { id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${read('one')}] }, { id: b, title: B, steps: [${read('two')}] }] }`, undefined, { gateway })
      expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'no-one', details: { step: 'one' } } })
      expect(ends(workflows)).toEqual({ one: 'failed', two: 'failed', both: 'failed' })
    }
  })

  test('the "on_failure" of the workflow is done after a failure, and the run stays failed', async () => {
    const workflows = make(`- ${read('good')}\n- ${read('bad')}`, `on_failure: { steps: [{ id: tell, title: Tell, kind: read, read: get-invoice, with: { invoiceId: "\${steps.good.output.invoiceId}" } }, { id: told, title: Told, kind: end, result: told }] }`, failing)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'closed' }, engine: { state: 'failed' } })
    expect(ends(workflows)).toEqual({ good: 'done', bad: 'failed', tell: 'done', told: 'done' })
    const { gateway } = workflows as unknown as { gateway: MemoryGateway }
    expect(gateway.calls.at(-1)!.input).toEqual({ invoiceId: 'good' })
  })

  test('an "end" that says "failed" was decided by the workflow: "on_failure" is not done', async () => {
    const workflows = make('- { id: stop, title: Stop, kind: end, result: given-up, state: failed, message: No use. }', `on_failure: { steps: [${read('tell')}] }`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'given-up', message: 'No use.', details: { step: 'stop' } }, engine: { state: 'done' } })
    expect(ends(workflows)).toEqual({ stop: 'done' })
  })

  test('an "end" in one branch: the other branch goes to its end, and nothing comes after', async () => {
    const workflows = make(`- { id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [{ id: stop, title: S, kind: end, result: enough }] }, { id: b, title: B, steps: [${read('one')}, ${read('two')}] }] }\n- ${read('after')}`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'done', engine: { output: { end: { result: 'enough' } } } })
    expect(ends(workflows)).toEqual({ stop: 'done', one: 'done', two: 'done', both: 'done' })
  })

  test('a step that uses a skipped one without asking fails with a sentence that says so', async () => {
    const workflows = make(`- ${read('maybe', ', when: "false"')}\n- { id: use, title: Use, kind: read, read: get-invoice, with: { invoiceId: "No. \${steps.maybe.output.invoiceId}" } }`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'expression', message: expect.stringContaining('Step "maybe" was skipped') } })
    expect(ends(workflows)).toEqual({ maybe: 'skipped', use: 'failed' })
  })

  test('and one that uses a failed one, or one of another branch, reads what became of it', async () => {
    const use = (id: string) => `{ id: use, title: Use, kind: read, read: get-invoice, with: { invoiceId: "No. \${steps.${id}.output.invoiceId}" } }`
    const failed = make(`- ${read('bad', ', on_failure: continue')}\n- ${use('bad')}`, undefined, failing)
    expect((await failed.run('flow')).problem!.message).toContain('Step "bad" failed, so it has no result')
    const branches = (when: string) => `- { id: fork, title: F, kind: choose, branches: [{ id: a, title: A, when: "${when}", steps: [${read('left')}] }, { id: b, title: B, when: "true", steps: [{ id: over, title: Over, kind: end, result: over }] }] }`
    const other = make(`${branches('true')}\n- { id: use, title: Use, kind: end, result: used, message: "See \${steps.left.output.invoiceId}." }`)
    expect((await other.run('flow')).engine.output).toMatchObject({ end: { message: 'See left.' } })
    const inside = make('- { id: fork, title: F, kind: choose, branches: [{ id: a, title: A, when: "false", steps: [{ id: over, title: Over, kind: end, result: over }] }], otherwise: { steps: [' + read('left', ', when: "false"') + '] } }\n- ' + use('left'))
    expect((await inside.run('flow')).problem!.message).toContain('Step "left" was skipped')
    // The steps for a failure know all steps of the workflow, those of the branch that was not taken too
    const branch = (id: string, when: string, step: string) => `{ id: ${id}, title: B, when: "${when}", steps: [${step}] }`
    const after = make(`- { id: fork, title: F, kind: choose, branches: [${branch('a', 'false', read('left'))}, ${branch('b', 'true', read('bad'))}] }`, `on_failure: { steps: [${use('left')}] }`, failing)
    await after.run('flow')
    expect(problemOf(after, 'use')!.message).toContain('Step "left" was skipped')
  })

  test('an error of our own code is told to nobody but the operator', async () => {
    const workflows = make(`- ${read('one')}`, undefined, { gateway: { act: () => Promise.reject(new TypeError('the password is swordfish')) } })
    const run = await workflows.run('flow')
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'internal' }, engine: { reason: expect.stringContaining('swordfish') } })
    expect(JSON.stringify(workflows.record.events)).not.toContain('swordfish')
  })
})

describe('retries', () => {
  const failsTimes = (times: number, code: string, what: SystemSays['what']) => {
    const at: number[] = []
    const workflows: { current?: MemoryWorkflows } = {}
    const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: () => {
      at.push(workflows.current!.clock.now().getTime())
      if (at.length <= times) throw new SystemSays(what, code)
      return paid('one')
    } } } })
    return { at, gateway, workflows }
  }

  test('a read is tried as often as the package says, and the wait doubles', async () => {
    const { at, gateway, workflows } = failsTimes(2, 'away', 'not_sent')
    workflows.current = make(`- ${read('one', ', retry: { attempts: 3, wait: 10s }')}`, undefined, { gateway })
    expect(await workflows.current.run('flow')).toMatchObject({ result: 'done' })
    expect([at[1]! - at[0]!, at[2]! - at[1]!]).toEqual([10_000, 20_000])
    expect(ends(workflows.current)).toEqual({ one: 'done' })
  })

  test.each(['runBegins', 'runEnds'] as const)('%s is written, however long the database refuses it: no run is over for the engine and open for the people', async (which) => {
    const { gateway, workflows } = failsTimes(0, 'away', 'not_sent')
    const made = (workflows.current = make(`- ${read('one')}`, undefined, { gateway }))
    const { journal, clock } = made
    const write = journal[which].bind(journal) as (...given: unknown[]) => Promise<never>
    const began = clock.now().getTime()
    let asked = 0
    journal[which] = async (...given: unknown[]) => {
      if (++asked <= 12) throw new Error('refused')
      return write(...given)
    }
    expect(await made.run('flow')).toMatchObject({ result: 'done', engine: { state: 'done' } })
    expect(asked).toBe(13)
    // the pauses grow: 1 second, 2, 4 and so on
    expect(clock.now().getTime() - began).toBe((2 ** 12 - 1) * 1_000)
  })

  test('without "retry" there is one attempt; a refusal is not repeated at all', async () => {
    const once = failsTimes(9, 'away', 'not_sent')
    once.workflows.current = make(`- ${read('one')}`, undefined, { gateway: once.gateway })
    expect(await once.workflows.current.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'away' } })
    expect(once.at).toHaveLength(1)

    const refused = failsTimes(9, 'closed', 'refused')
    refused.workflows.current = make(`- ${read('one', ', retry: { attempts: 5, wait: 1s, errors: any_error }')}`, undefined, { gateway: refused.gateway })
    expect(await refused.workflows.current.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'closed' } })
    expect(refused.at).toHaveLength(1)
  })

  test('an action that the system did not take is asked for again as the package says, in the same words; a refusal ends it', async () => {
    const run = async (what: SystemSays['what'], retry: string) => {
      let left = 2
      const gateway = new MemoryGateway({ actions: { 'book-refund': { run: ({ invoiceId }) => {
        if (left-- > 0) throw new SystemSays(what, 'made_up')
        return { invoiceId: invoiceId!, refundId: 'rf-1' }
      } } } })
      const workflows = make(`- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" }${retry} }`, undefined, { gateway })
      const { result, problem } = await workflows.run('flow')
      expect(new Set(gateway.calls.map((call) => JSON.stringify(call))).size).toBe(1)
      return [result, problem?.code ?? null, gateway.calls.length]
    }
    const RETRY = ', retry: { attempts: 3, wait: 10s, errors: before_effect }'
    expect(await run('not_sent', RETRY)).toEqual(['done', null, 3])
    expect(await run('not_sent', '')).toEqual(['failed', 'made_up', 1])
    expect(await run('refused', RETRY)).toEqual(['failed', 'made_up', 1])
  })

  test('an action of which nobody knows whether it happened is never repeated', async () => {
    const gateway = new MemoryGateway({ actions: { 'book-refund': { run: no('lost', 'not_known') } } })
    const workflows = make('- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" }, retry: { attempts: 5, wait: 1s } }', undefined, { gateway })
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'action_unknown' } })
    expect(gateway.calls).toHaveLength(1)
  })

  test('an attempt that takes too long is over, and the next one may go better', async () => {
    let calls = 0
    const gateway: ActionGateway = {
      act: (_request, signal) => (++calls === 1 ? new Promise<never>((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))) : Promise.resolve({ kind: 'done', output: paid('one'), receipt: 'seen-1' })),
    }
    /** The step is at work until its time is over, so the clock has to be moved from outside. */
    const run = async (retry: string) => {
      calls = 0
      const workflows = make(`- ${read('one', `, timeout: 5s${retry}`)}`, undefined, { gateway })
      const runId = await workflows.start('flow')
      while (calls === 0) await turn()
      await workflows.clock.advance(4_999)
      expect(ends(workflows)).toEqual({})
      await workflows.clock.advance(1)
      return workflows.play(runId)
    }
    expect(await run(', retry: { attempts: 2, wait: 1s }')).toMatchObject({ result: 'done' })
    expect(calls).toBe(2)
    expect(await run('')).toMatchObject({ result: 'failed', problem: { code: 'timeout', message: 'The read took too long.' } })
    expect(calls).toBe(1)
  })

  test('a gateway that cannot check for a moment has said nothing about the action: it is asked again', async () => {
    const real = bank()
    let left = 2
    const gateway = { act: async (request: ActionRequest) => (left-- > 0 ? ({ kind: 'refused', code: 'unavailable', message: 'The database is away.' } as const) : real.act(request)) }
    const workflows = make('- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }', undefined, { gateway })
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(real.calls).toHaveLength(1)
  })

  describe('what the gateway needs is away', () => {
    const BOOK = '- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }'
    /** Away until this time, and then it works. */
    const awayFor = (ms: number, real: ActionGateway = bank()) => {
      const seen = { asked: 0, now: () => 0, begun: 0 }
      const gateway: ActionGateway = {
        act: async (request, signal) => {
          seen.asked++
          return seen.now() - seen.begun < ms ? { kind: 'refused', code: 'unavailable', message: 'A check could not be made.', isAway: true } : real.act(request, signal)
        },
      }
      const on = (workflows: MemoryWorkflows) => {
        seen.now = () => workflows.clock.now().getTime()
        seen.begun = seen.now()
        return workflows
      }
      return { gateway, seen, on }
    }

    test('for six hours: a read and an action wait for it, and go on within a minute', async () => {
      const real = bank()
      const { gateway, on, seen } = awayFor(6 * HOUR, real)
      const workflows = on(make(`- ${read('one')}\n${BOOK}`, undefined, { gateway }))
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(real.calls).toHaveLength(2)
      expect(workflows.clock.now().getTime() - seen.begun).toBeWithin(6 * HOUR, 6 * HOUR + 60_000)
      // twice a minute and not without a pause
      expect(seen.asked).toBeWithin(600, 800)
    })

    test('the attempts that the package allows are still there afterwards', async () => {
      let calls = 0
      const real = bank({ one: () => (++calls < 3 ? no('busy', 'not_sent')() : (undefined as never)) })
      const { gateway, on } = awayFor(HOUR, real)
      expect(await on(make(`- ${read('one', ', retry: { attempts: 3, wait: 1s }')}`, undefined, { gateway })).run('flow')).toMatchObject({ result: 'done' })
      expect(calls).toBe(3)
    })

    test('the time of the run is over meanwhile: nothing more begins', async () => {
      const real = bank()
      const { gateway, on, seen } = awayFor(6 * HOUR, real)
      const workflows = on(make(BOOK, 'deadline: 2h', { gateway }))
      expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
      expect(workflows.clock.now().getTime() - seen.begun).toBeWithin(2 * HOUR, 2 * HOUR + 60_000)
      expect(real.calls).toEqual([])
    })

    test('a check that cannot be made for another reason ends the step after a while', async () => {
      const gateway: ActionGateway = { act: async () => ({ kind: 'refused', code: 'unavailable', message: 'A check could not be made.' }) }
      const workflows = make(BOOK, undefined, { gateway })
      const begun = workflows.clock.now().getTime()
      expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'unavailable' } })
      expect(workflows.clock.now().getTime() - begun).toBeLessThan(60_000)
    })

    const NO_KEY = new KeyNotHere({ current: 'k2', keys: new Map() }, 'k1', 'the personal data of this case')
    test.each([['the store', new StoreError('unreachable', 'The object store cannot be reached.')], ['a program that has the key', NO_KEY]] as const)('the record itself: the step waits for %s and does not fail', async (_, why) => {
      const workflows = make(BOOK)
      const { append } = workflows.record
      let left = 40
      workflows.record.append = input => (input.event.type === 'step.finished' && left-- > 0 ? Promise.reject(why) : append.call(workflows.record, input))
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect((workflows.gateway as MemoryGateway).calls).toHaveLength(1)
    })
  })

  describe('a system that takes no more calls for now', () => {
    const BOOK = (amount = '40.00', more = '') => `- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "${amount}" }${more} }`
    /** Takes none until this time. `isAsked`: only these requests are sent away. */
    const busyFor = (ms: number, real = bank(), isAsked: (request: ActionRequest) => boolean = () => true, codeAt: (nth: number) => string = () => 'too_many_calls') => {
      const at: number[] = []
      const of: { workflows?: MemoryWorkflows } = {}
      const now = () => of.workflows!.clock.now().getTime()
      const gateway: ActionGateway = {
        act: async (request, signal) => {
          if (!isAsked(request)) return real.act(request, signal)
          at.push(now())
          return now() - at[0]! < ms ? { kind: 'failed', code: codeAt(at.length), message: 'Ledgerly takes no more calls for now.' } : real.act(request, signal)
        },
      }
      return { at, real, now, make: (steps: string, more?: string, options: MemoryWorkflowsOptions = {}) => (of.workflows = make(steps, more, { gateway, ...options })) }
    }

    test('a read and an action wait and are asked for again, also without "retry". Their pages say until when', async () => {
      const { at, real, make } = busyFor(20 * 60_000)
      const workflows = make(`- ${read('one')}\n${BOOK()}`)
      const waited: Array<number | undefined> = []
      const { stepWaits } = workflows.journal
      workflows.journal.stepWaits = (scope, name, until) => {
        waited.push(until && until.getTime() - workflows.clock.now().getTime())
        return stepWaits.call(workflows.journal, scope, name, until)
      }
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(ends(workflows)).toEqual({ one: 'done', book: 'done' })
      expect(real.calls).toHaveLength(2)
      expect(at.length).toBeWithin(20, 50)
      expect(at.slice(1, 1 + waited.length).map((time, before) => time - at[before]!)).toEqual(waited as number[])
      for (const [nth, most] of [10_000, 20_000, 40_000, 60_000, 60_000].entries()) expect(waited[nth]).toBeWithin(most / 2, most)
    })

    test('two that were sent away at the same moment do not come back at the same moment', async () => {
      const { at, make } = busyFor(1)
      await make(`- { id: both, title: Both, kind: parallel, branches: [{ id: left, title: Left, steps: [${read('one')}] }, { id: right, title: Right, steps: [${read('two')}] }] }`).run('flow')
      expect(at).toHaveLength(4)
      expect([at[1]! - at[0]!, at[3]! - at[2]!]).toEqual([0, expect.any(Number)])
      expect(at[3]).toBeGreaterThan(at[2]!)
    })

    test('the attempts that the package allows are still there afterwards', async () => {
      let calls = 0
      const { make } = busyFor(10 * 60_000, bank({ one: () => (++calls < 3 ? no('away', 'not_sent')() : (undefined as never)) }))
      expect(await make(`- ${read('one', ', retry: { attempts: 3, wait: 1s }')}`).run('flow')).toMatchObject({ result: 'done' })
      expect(calls).toBe(3)
    })

    test('after an hour the step has failed, and "retry" and "on_failure" say what comes next', async () => {
      const { at, now, make } = busyFor(2 * HOUR, bank(), ({ requestKey }) => requestKey !== 'other')
      const workflows = make(BOOK('40.00', `, retry: { attempts: 3, wait: 10s, errors: before_effect }, on_failure: { steps: [${read('other')}], then: continue }`))
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(ends(workflows)).toEqual({ book: 'failed', other: 'done' })
      expect(problemOf(workflows, 'book')).toMatchObject({ code: 'too_many_calls' })
      expect(now() - at[0]!).toBeWithin(HOUR, HOUR + 100_000)
      // the last two are those of "retry"
      expect([at.at(-2)! - at.at(-3)!, at.at(-1)! - at.at(-2)!]).toEqual([10_000, 20_000])
    })

    test('a system whose calls of the day are used up is waited for until its next day, and asked a few times an hour', async () => {
      const { at, real, now, make } = busyFor(23 * HOUR, bank(), undefined, () => 'day_used_up')
      const workflows = make(BOOK(), 'deadline: 3d')
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(real.calls).toHaveLength(1)
      expect(now() - at[0]!).toBeWithin(23 * HOUR, 23.3 * HOUR)
      for (const [index, time] of at.slice(1).entries()) expect(time - at[index]!).toBeWithin(7.5 * 60_000, 15 * 60_000 + 1)
    })

    test('after more than a day the step has failed, and a short pause in between is a short one', async () => {
      const { at, now, make } = busyFor(9 * 24 * HOUR, bank(), undefined, (nth) => (nth === 2 ? 'too_many_calls' : 'day_used_up'))
      const workflows = make(BOOK(), 'deadline: 9d')
      expect(await workflows.run('flow')).toMatchObject({ result: 'failed' })
      expect(problemOf(workflows, 'book')).toMatchObject({ code: 'day_used_up' })
      expect(now() - at[0]!).toBeWithin(26 * HOUR, 26.3 * HOUR)
      expect(at[2]! - at[1]!).toBeLessThanOrEqual(20_000)
    })

    test('a file that somebody has open is waited for until they close it, hours later, and the page of the run hears why', async () => {
      const { at, real, now, make } = busyFor(8 * HOUR, bank(), undefined, () => 'in_use')
      const workflows = make(BOOK(), 'deadline: 3d')
      const whys = new Set<string | undefined>()
      const { stepWaits } = workflows.journal
      workflows.journal.stepWaits = (scope, name, until, because) => {
        whys.add(because)
        return stepWaits.call(workflows.journal, scope, name, until, because)
      }
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(real.calls).toHaveLength(1)
      expect(now() - at[0]!).toBeWithin(8 * HOUR, 8 * HOUR + 5 * 60_000)
      // within the first hour they hear of it in a minute, afterwards in five
      for (const [index, time] of at.slice(1).entries()) expect(time - at[index]!).toBeLessThanOrEqual(index < 60 ? 60_001 : 300_001)
      expect(at.length).toBeLessThan(250)
      expect([...whys]).toEqual(['in_use'])
    })

    test('what is open for longer than a day is for a person: the step has failed, and "on_failure" says what comes next', async () => {
      const { at, now, make } = busyFor(9 * 24 * HOUR, bank(), ({ requestKey }) => requestKey !== 'other', () => 'in_use')
      const workflows = make(BOOK('40.00', `, on_failure: { steps: [${read('other')}], then: continue }`), 'deadline: 9d')
      expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
      expect(ends(workflows)).toEqual({ book: 'failed', other: 'done' })
      expect(problemOf(workflows, 'book')).toMatchObject({ code: 'in_use' })
      expect(now() - at[0]!).toBeWithin(24 * HOUR, 24.1 * HOUR)
    })

    test('the time of the run is over meanwhile: nothing more begins', async () => {
      const { at, real, now, make } = busyFor(HOUR)
      expect(await make(BOOK(), 'deadline: 25m').run('flow')).toMatchObject({ result: 'overdue' })
      expect(now() - at[0]!).toBe(25 * 60_000)
      expect(real.calls).toEqual([])
    })

    test('a person stops the action while it waits: it is asked for again when they let it go on, and the time of the stop does not count', async () => {
      const { at, real, make } = busyFor(5 * HOUR + 60_000)
      const stop = { stopId: 'stop-1', covers: 'tool' as const, id: 'book-refund', form: 'pause' as const, allowsReserve: false, reason: 'r', by: 'p', at: '' }
      let isStopped = true
      const workflows = make(BOOK(), undefined, { stops: { covering: async () => (at.length === 3 && isStopped ? stop : null) } })
      const letGoOn = async ({ engine, clock }: MemoryWorkflows) => {
        if (at.length !== 3) return false
        await clock.advance(5 * HOUR)
        expect(at).toHaveLength(3)
        isStopped = false
        const name = continueSignal('stop-1', 'book')
        await engine.signal({ runId: RUN, name, signalId: name, value: null })
        return true
      }
      expect(await workflows.run('flow', {}, letGoOn)).toMatchObject({ result: 'done' })
      expect(at[3]! - at[2]!).toBeGreaterThanOrEqual(5 * HOUR)
      expect(real.calls).toHaveLength(1)
    })

    test('a yes that was given still counts, and nobody is asked twice', async () => {
      const { real, make } = busyFor(5 * 60_000, bank(), ({ approvalId }) => approvalId !== undefined)
      const yes = async ({ engine }: MemoryWorkflows) => {
        const open = real.approvals.find(({ state }) => state === 'open')
        if (!open) return false
        real.decide(open.approvalId, 'given')
        const name = approvalSignal(open.approvalId)
        await engine.signal({ runId: RUN, name, signalId: name, value: 'given' })
        return true
      }
      expect(await make(BOOK('600.00')).run('flow', {}, yes)).toMatchObject({ result: 'done' })
      expect(real.approvals).toHaveLength(1)
      expect(real.calls).toHaveLength(1)
    })

    test('a restart in the middle changes nothing', async () => {
      const whole = busyFor(3 * 60_000)
      await whole.make(BOOK()).run('flow')
      for (const place of ['before', 'during', 'after'] as const) {
        const { at, real, make } = busyFor(3 * 60_000)
        const workflows = make(BOOK())
        workflows.engine.stopAt(3, place)
        expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
        expect(real.calls).toHaveLength(1)
        expect(new Set(at)).toEqual(new Set(whole.at))
      }
    })
  })

  test('a step that is done again after a stop: the run goes on with what stands in its record', async () => {
    let calls = 0
    const functions = async () => ({ kind: 'done' as const, output: ++calls })
    const workflows = make('- { id: sum, title: Sum, kind: code, connection: own, function: sum, version: "1", output: { type: integer } }', 'output: { sum: "${steps.sum.output}" }', { functions })
    // The end of the step is written, and the process stops before the engine has kept it
    workflows.engine.stopAt(2, 'during')
    expect(await workflows.run('flow')).toMatchObject({ result: 'done', output: { sum: 1 } })
    expect(calls).toBe(2)
    expect(workflows.record.of(RUN, 'step.finished')).toMatchObject([{ step: 'sum', output: 1 }])
  })

  test('a record that cannot be written for a moment stops nothing, and the business system is asked once more, not told twice', async () => {
    const workflows = make('- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }')
    const { append } = workflows.record
    let left = 3
    workflows.record.append = input => (input.event.type === 'step.finished' && left-- > 0 ? Promise.reject(new Error('the database is away')) : append.call(workflows.record, input))
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect((workflows.gateway as MemoryGateway).calls).toHaveLength(1)
    expect(workflows.record.of(RUN).map(({ type }) => type)).toEqual(['run.started', 'step.started', 'step.finished', 'run.finished'])
  })
})

describe('loops', () => {
  test('a "repeat" in an "each" in a "parallel": every key has its places, from the outside to the inside', async () => {
    const steps = `- id: both
  title: Both
  kind: parallel
  branches:
    - id: left
      title: Left
      steps:
        - id: all
          title: All
          kind: each
          items: \${input.list}
          at_once: 2
          max: 9
          steps:
            - { id: again, title: Again, kind: repeat, max: 2, until: "\${steps.look.output.status} == 'paid'", steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }], output: { of: "\${steps.look.output.invoiceId}" } }
          output: { of: "\${steps.again.output.of}" }
    - { id: right, title: Right, steps: [${read('beside')}] }`
    const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }, { requestKey }) => ({ ...paid(String(invoiceId)), status: requestKey === 'look/2/1' ? 'open' : 'paid' }) } } })
    const workflows = make(steps, 'output: { all: "${steps.all.output}" }', { gateway })
    expect(await workflows.run('flow', { list: ['A', 'B'] })).toMatchObject({ result: 'done', output: { all: [{ of: 'A' }, { of: 'B' }] } })
    expect(Object.keys(ends(workflows)).sort()).toEqual(['again/1', 'again/2', 'all', 'beside', 'both', 'look/1/1', 'look/2/1', 'look/2/2'])
  })

  test('"each" over an empty list is done with an empty list', async () => {
    const workflows = make(`- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 9, steps: [${read('look')}] }`, 'output: { all: "${steps.all.output}" }')
    expect(await workflows.run('flow', { list: [] })).toMatchObject({ result: 'done', output: { all: [] } })
    expect(ends(workflows)).toEqual({ all: 'done' })
  })

  test('a list that is longer than "max" is an error, and none of its items begins', async () => {
    const workflows = make(`- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 2, steps: [${read('look')}] }`)
    expect(await workflows.run('flow', { list: ['A', 'B', 'C'] })).toMatchObject({ result: 'failed', problem: { code: 'too_many_items', message: 'The list has 3 items, and the step takes at most 2. None of them was begun.' } })
    expect((workflows.gateway as MemoryGateway).calls).toEqual([])
  })

  test('one failed item does not hide the others: the output says for each what happened, in the order of the list', async () => {
    const steps = `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 3, max: 9, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }], output: { of: "\${steps.look.output.invoiceId}" } }`
    const workflows = make(steps, undefined, { gateway: bank({ bad: no('closed'), worse: no('on_fire') }) })
    const run = await workflows.run('flow', { list: ['A', 'bad', 'B', 'worse', 'A'] })
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'items_failed', message: expect.stringMatching(/^2 of 5 items failed: 2, 4\. The first one: /), details: { step: 'all' } } })
    expect(workflows.record.of(RUN, 'step.finished').at(-1)).toMatchObject({
      step: 'all', result: 'failed',
      output: [{ result: 'done', output: { of: 'A' } }, { result: 'failed', step: 'look/2', problem: { code: 'closed' } }, { result: 'done', output: { of: 'B' } }, { result: 'failed', step: 'look/4', problem: { code: 'on_fire' } }, { result: 'done', output: { of: 'A' } }],
    })
  })

  test('"each" has at most so many items at work as it says', async () => {
    for (const atOnce of [1, 3]) {
      let [now, most] = [0, 0]
      const functions = async () => {
        most = Math.max(most, ++now)
        await new Promise(resolve => setImmediate(resolve))
        now--
        return { kind: 'done' as const, output: 1 }
      }
      const workflows = make(`- { id: all, title: All, kind: each, items: "\${input.list}", at_once: ${atOnce}, max: 9, steps: [{ id: sum, title: Sum, kind: code, connection: own, function: sum, version: "1", output: { type: integer } }] }`, undefined, { functions })
      await workflows.run('flow', { list: ['A', 'B', 'C', 'D', 'E', 'F'] })
      expect(most).toBe(atOnce)
    }
  })

  test('"each" over 10,000 items', async () => {
    const list = Array.from({ length: 10_000 }, (_, at) => `R-${at % 5_000}`)
    const workflows = make('- { id: all, title: All, kind: each, items: "${input.list}", at_once: 100, max: 10000, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${item}" } }], output: { of: "${steps.look.output.invoiceId}" } }', 'output: { all: "${steps.all.output}" }')
    const run = await workflows.run('flow', { list })
    expect(run.result).toBe('done')
    expect((run.output as { all: Array<{ of: string }> }).all.map(({ of }) => of)).toEqual(list)
  }, 60_000)

  test('an action after "each" over more than 10,000 items rests on what each of them has read (#1722)', async () => {
    const gateway = new MemoryGateway({
      reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId: invoiceId!, amount: '40.00', status: 'paid' }) } }, actions: { 'book-refund': { key: ['invoiceId'], run: () => ({ refundId: 'G-1' }) } },
    })
    let rests: string[] = []
    const act = gateway.act.bind(gateway)
    gateway.act = (request, signal) => {
      if (request.tool.kind !== 'action') return act(request, signal)
      rests = request.observationIds
      return act({ ...request, observationIds: [] }, signal)
    }
    const workflows = make('- { id: all, title: All, kind: each, items: "${input.list}", at_once: 100, max: 20000, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${item}" } }], output: { of: "${steps.look.output.status}" } }\n- { id: book, title: Book, kind: action, action: book-refund, when: "len(${steps.all.output}) > 1", with: { invoiceId: R-1, amount: "1.00" } }', '', { gateway })
    expect(await workflows.run('flow', { list: Array.from({ length: 10_020 }, (_, at) => `R-${at}`) })).toMatchObject({ result: 'done' })
    expect(new Set(rests).size).toBe(10_020)
  }, 60_000)

  test.each([['true', 'done'], ['false', 'failed']])('"repeat" with one round, and "until" is %s', async (until, result) => {
    const workflows = make(`- { id: again, title: Again, kind: repeat, max: 1, until: "${until}", steps: [${read('look')}] }\n- ${read('after')}`)
    const run = await workflows.run('flow')
    expect(run.result).toBe(result as 'done')
    expect(ends(workflows)).toEqual(result === 'done' ? { 'look/1': 'done', again: 'done', after: 'done' } : { 'look/1': 'done', again: 'failed' })
    if (result === 'failed') expect(run.problem).toMatchObject({ code: 'max_reached', message: 'After 1 round, "until" is still not true.' })
  })
})

describe('a run inside a run', () => {
  const selfish = () => new MemoryWorkflows(packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: flow }')))

  test('a workflow that starts itself comes to its end at the fifth level', async () => {
    const workflows = selfish()
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'run_failed' } })
    expect([...workflows.journal.runs.values()].map(({ start, state }) => [start.level, state])).toEqual([1, 2, 3, 4, 5].map(level => [level, 'failed']))
    expect(workflows.record.of(`${RUN}>more>more>more>more`, 'run.finished')[0]!.problem).toMatchObject({ code: 'too_deep' })
  })

  const parent = () =>
    new MemoryWorkflows(
      packageWith(
        workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner, with: { invoiceId: "${input.invoiceId}" } }', 'deadline: 3h'),
        workflowFile('inner', '- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }\n- { id: tell, title: Tell, kind: end, result: told }', 'output: { why: "${steps.it.output.why}" }'),
      ),
    )

  test('it has the case and the release of its parent, a record of its own, and says who started it', async () => {
    const workflows = parent()
    const react = async ({ questions }: MemoryWorkflows) => (questions.open[0] ? (await questions.answer({ areaId: 'finance', questionId: questions.open[0].questionId, person: 'lea', answer: { why: 'So.' } }), true) : false)
    expect(await workflows.run('flow', { invoiceId: 'R-1' }, react)).toMatchObject({ result: 'done' })
    const inner = `${RUN}>more`
    expect(workflows.record.of(inner)[0]).toMatchObject({ type: 'run.started', workflow: 'inner', startedBy: { kind: 'workflow', id: 'flow' }, input: { invoiceId: 'R-1' } })
    expect(workflows.record.events.find(({ runId }) => runId === inner)).toMatchObject({ caseId: 'case-1', releaseDigest: 'sha256-made-up' })
    expect(workflows.record.of(RUN, 'step.finished')[0]!.output).toEqual({ why: 'So.' })
  })

  test('a cancel of the outer run cancels the inner one, and the question disappears from the inbox', async () => {
    const workflows = parent()
    await workflows.start('flow')
    await workflows.engine.quiet()
    expect(workflows.questions.open).toHaveLength(1)
    expect(await workflows.cancel(RUN, 'Not needed any more.')).toBe(true)
    expect(workflows.questions.open).toEqual([])
    expect(workflows.resultOf(`${RUN}>more`)).toMatchObject({ result: 'canceled', problem: { message: 'Not needed any more.' } })
    // Once more changes nothing
    expect(await workflows.cancel(RUN, 'Again.')).toBe(false)
    expect(workflows.record.of(RUN, 'run.finished')).toHaveLength(1)
    expect(ends(workflows)).toEqual({ more: 'canceled' })
  })

  test('when the time of the outer run is over, the inner one ends too', async () => {
    const workflows = parent()
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
    expect(workflows.resultOf(`${RUN}>more`).result).toBe('canceled')
    expect(workflows.questions.open).toEqual([])
  })

  test('a cancel of the inner run is a failure of the step that started it', async () => {
    const workflows = parent()
    const runId = await workflows.start('flow')
    await workflows.engine.quiet()
    await workflows.cancel(`${RUN}>more`, 'Wrong customer.')
    expect(await workflows.play(runId)).toMatchObject({ result: 'failed', problem: { code: 'run_canceled', message: expect.stringContaining('Wrong customer.') } })
  })
})

describe('time', () => {
  test('a wait "for" and a wait "until" a day in the time zone of the workflow', async () => {
    const workflows = make('- { id: rest, title: Rest, kind: wait, for: 90m }\n- { id: day, title: Day, kind: wait, until: "${input.day}" }\n- { id: past, title: Past, kind: wait, until: "2027-01-01" }')
    const begun = workflows.clock.now().getTime()
    const times: number[] = []
    const { append } = workflows.record
    workflows.record.append = input => {
      if (input.event.type === 'step.finished') times.push(workflows.clock.now().getTime())
      return append.call(workflows.record, input)
    }
    await workflows.run('flow', { day: '2027-01-20' })
    expect(times[0]! - begun).toBe(1.5 * HOUR)
    // Midnight in Berlin
    expect(times.slice(1).map(time => new Date(time).toISOString())).toEqual(['2027-01-19T23:00:00.000Z', '2027-01-19T23:00:00.000Z'])
    // the same times stood in the rows while they waited, for the pages
    expect([...workflows.journal.steps.values()].map(({ until }) => until?.toISOString())).toEqual([new Date(begun + 1.5 * HOUR).toISOString(), '2027-01-19T23:00:00.000Z', '2026-12-31T23:00:00.000Z'])
  })

  test('the deadline ends a wait: the run is overdue, does its "on_failure", and nothing else begins', async () => {
    const workflows = make(`- ${read('first')}\n- { id: rest, title: Rest, kind: wait, for: 5h }\n- ${read('after')}`, `deadline: 2h\non_failure: { steps: [${read('tell')}] }`)
    const begun = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue', problem: { code: 'overdue' }, engine: { state: 'done' } })
    expect(workflows.clock.now().getTime() - begun).toBe(2 * HOUR)
    expect(ends(workflows)).toEqual({ first: 'done', rest: 'canceled', tell: 'done' })
    // the row named the time that came first
    expect([...workflows.journal.steps.values()].find(({ key }) => key === 'rest')!.until!.getTime() - begun).toBe(2 * HOUR)
  })

  test('an action that is at the business system when the time is over comes to its end, and the next step does not begin', async () => {
    const clock: { of?: MemoryWorkflows } = {}
    const gateway = new MemoryGateway({ actions: { 'book-refund': { run: async () => {
      await clock.of!.clock.advance(3 * HOUR)
      return { refundId: 'G-1' }
    } } } })
    const workflows = (clock.of = make(`- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" }, timeout: 1d }\n- ${read('after')}`, 'deadline: 2h', { gateway }))
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
    expect(workflows.record.of(RUN, 'step.finished')).toMatchObject([{ step: 'book', result: 'done', output: { refundId: 'G-1' } }, { step: 'after', result: 'canceled', problem: { code: 'overdue' } }])
    expect(workflows.record.of(RUN, 'step.started').map(({ step }) => step)).toEqual(['book'])
  })

  test('a question is gone from the inbox before the "on_failure" of the workflow begins, which may take long', async () => {
    const workflows = make('- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 3d }', 'deadline: 2h\non_failure: { steps: [{ id: rest, title: Rest, kind: wait, for: 5h }] }')
    const runId = await workflows.start('flow')
    await workflows.engine.quiet()
    expect(workflows.questions.open).toHaveLength(1)
    await workflows.clock.advance(3 * HOUR)
    expect(workflows.journal.stepsOf(RUN)).toEqual({ it: 'canceled', rest: 'waiting' })
    expect(workflows.questions.open).toEqual([])
    expect(await workflows.play(runId)).toMatchObject({ result: 'overdue' })
  })

  test('nobody waits for an event any more when the run is over, when it came, and when it did not', async () => {
    const wait = (deadline: string) => `- { id: it, title: It, kind: wait, event: paid, key: "'R-1'", deadline: ${deadline} }`
    const came = make(wait('2d'))
    expect(await came.run('flow', {}, async all => (await all.tell('paid', 'R-1', {})) > 0)).toMatchObject({ result: 'done' })
    const late = make(wait('2d'))
    expect(await late.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'no_event' } })
    const over = make(wait('2d'), 'deadline: 1h')
    expect(await over.run('flow')).toMatchObject({ result: 'overdue' })
    expect([came.waits, late.waits, over.waits]).toEqual([[], [], []])
  })

  test('an event brings what the step says and nothing else', async () => {
    const wait = '- { id: it, title: It, kind: wait, event: paid, key: "\'R-1\'", deadline: 2d, output: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] } }'
    const output = 'output: { all: "${steps.it.output}" }'
    const good = make(wait, output)
    expect((await good.run('flow', {}, async all => (await all.tell('paid', 'R-1', { amount: '4.00', of: 'nobody asked' })) > 0)).output).toEqual({ all: { amount: '4.00' } })
    const bad = make(wait, output)
    expect(await bad.run('flow', {}, async all => (await all.tell('paid', 'R-1', { amount: 'four' })) > 0)).toMatchObject({ result: 'failed', problem: { code: 'output', message: expect.stringContaining('at "amount"') } })
  })

  test('a question is taken back when the time of the run is over', async () => {
    const workflows = make('- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 3d }', 'deadline: 2h')
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
    expect(workflows.questions.asked[0]).toMatchObject({ state: 'withdrawn', request: { people: { role: 'role:finance-lead', standInRole: null, deadline: '2027-01-07T08:00:00.000Z', end: '2027-01-10T08:00:00.000Z' } } })
  })

  test('the deadline counts from the time when the case was taken, not from the start of the engine', async () => {
    const workflows = make(`- ${read('first')}`, 'deadline: 2h')
    const startedAt = new Date(workflows.clock.now().getTime() - 2 * HOUR).toISOString()
    expect(await workflows.play(await workflows.start('flow', {}, { startedAt }))).toMatchObject({ result: 'overdue' })
    expect((workflows.gateway as MemoryGateway).calls).toEqual([])
  })
})

describe('approvals', () => {
  const book = '- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "900.00" } }'
  const decide = (state: 'given' | 'refused' | 'over') => async (workflows: MemoryWorkflows) => {
    const gateway = workflows.gateway as MemoryGateway
    const open = gateway.approvals.find(one => one.state === 'open')
    if (!open) return false
    expect(workflows.journal.stepsOf(RUN)).toEqual({ book: 'waiting' })
    gateway.decide(open.approvalId, state)
    const name = approvalSignal(open.approvalId)
    await workflows.engine.signal({ runId: RUN, name, signalId: name, value: state })
    return true
  }

  test('the run waits for the person, asks again with the approval, and the action happens once', async () => {
    const workflows = make(book)
    expect(await workflows.run('flow', {}, decide('given'))).toMatchObject({ result: 'done' })
    const { requests, calls } = workflows.gateway as MemoryGateway
    expect(requests.map(({ requestKey, approvalId }) => [requestKey, approvalId])).toEqual([['book', undefined], ['book', 'approval-1']])
    expect(calls).toHaveLength(1)
  })

  test('while the system does what was approved, the run works and waits for nobody, and it waits again when it has to', async () => {
    const states: Array<[string, unknown]> = []
    const answers: ActionResult[] = [{ kind: 'waiting', approvalId: 'approval-1' }, { kind: 'waiting', approvalId: 'approval-2' }, { kind: 'done', output: { refundId: 'rf-1' }, receipt: 'receipt-1' }]
    const gateway: ActionGateway = { act: async ({ approvalId = 'none' }) => (states.push([approvalId, workflows.journal.stepsOf(RUN)]), answers.shift()!) }
    const workflows = make(book, undefined, { gateway })
    const react = async ({ engine, journal }: MemoryWorkflows) => {
      states.push(['asked', journal.stepsOf(RUN)])
      const name = approvalSignal(`approval-${3 - answers.length}`)
      return engine.signal({ runId: RUN, name, signalId: name, value: 'given' }).then(() => true)
    }
    expect(await workflows.run('flow', {}, react)).toMatchObject({ result: 'done' })
    expect(states).toEqual([['none', { book: 'running' }], ['asked', { book: 'waiting' }], ['approval-1', { book: 'running' }], ['asked', { book: 'waiting' }], ['approval-2', { book: 'running' }]])
  })

  test.each(['refused', 'over'] as const)('an approval that is %s: the step fails, and nothing happens', async state => {
    const workflows = make(book)
    expect(await workflows.run('flow', {}, decide(state))).toMatchObject({ result: 'failed', problem: { code: 'approval_refused', details: { step: 'book' } } })
    expect((workflows.gateway as MemoryGateway).calls).toEqual([])
  })

  test('an action that goes to people again and again comes to an end', async () => {
    let asked = 0
    const gateway = { act: async () => ({ kind: 'waiting' as const, approvalId: `approval-${++asked}` }) }
    const workflows = make(book, undefined, { gateway })
    const react = async ({ engine }: MemoryWorkflows) => (await engine.signal({ runId: RUN, name: approvalSignal(`approval-${asked}`), signalId: `${asked}`, value: 'given' }), true)
    expect(await workflows.run('flow', {}, react)).toMatchObject({ result: 'failed', problem: { code: 'approval_refused', message: 'People were asked 5 times, and it could still not start.' } })
    expect(asked).toBe(6)
  })

  test('the signal alone allows nothing, however often it comes: only the gateway does, and the step waits on', async () => {
    const workflows = make(book)
    const gateway = workflows.gateway as MemoryGateway
    const runId = await workflows.start('flow')
    await workflows.engine.quiet()
    const signal = (signalId: string) => workflows.engine.signal({ runId, name: approvalSignal('approval-1'), signalId, value: 'given' })
    for (let lie = 1; lie <= 30; lie++) {
      await signal(`lie ${lie}`)
      await workflows.engine.quiet()
    }
    expect([gateway.calls, await workflows.engine.status(runId)]).toEqual([[], 'waiting'])
    gateway.decide('approval-1', 'given')
    await signal('the truth')
    await workflows.engine.quiet()
    expect(gateway.calls).toHaveLength(1)
  })
})

describe('the account of the person behind a run', () => {
  const book = '- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "900.00" } }'
  /** Needs the account, as often as `times` says, and gives the answers after it one by one. */
  const asking = (times: number, ...then: ActionResult[]) => {
    const requests: ActionRequest[] = []
    let asked = 0
    return { requests, act: async (request: ActionRequest): Promise<ActionResult> => (requests.push(request), asked < times ? { kind: 'needs_access', questionId: `q-${++asked}` } : then.shift()!) }
  }
  const connects = (questions: string[]) => async ({ engine, journal }: MemoryWorkflows) => {
    const id = questions.shift()
    if (id === undefined) return false
    expect(journal.stepsOf(RUN)).toEqual({ book: 'waiting' })
    await engine.signal({ runId: RUN, name: questionSignal(id), signalId: id, value: { state: 'answered' } })
    return true
  }

  test('the run waits until it is connected, and sends the same request again', async () => {
    const gateway = asking(2, { kind: 'done', output: { refundId: 'rf-1' }, receipt: 'attempt-1' })
    const workflows = make(book, undefined, { gateway })
    expect(await workflows.run('flow', {}, connects(['q-1', 'q-2']))).toMatchObject({ result: 'done' })
    expect(gateway.requests).toHaveLength(3)
    expect(gateway.requests[2]).toEqual(gateway.requests[0]!)
  })

  test('an approval that was given stays with the request while the run waits for the account', async () => {
    const requests: ActionRequest[] = []
    const answers: ActionResult[] = [{ kind: 'waiting', approvalId: 'ap-1' }, { kind: 'needs_access', questionId: 'q-1' }, { kind: 'done', output: { refundId: 'rf-1' }, receipt: 'attempt-1' }]
    const workflows = make(book, undefined, { gateway: { act: async (request) => (requests.push(request), answers.shift()!) } })
    const react = async ({ engine }: MemoryWorkflows) => {
      const name = answers.length === 2 ? approvalSignal('ap-1') : questionSignal('q-1')
      return answers.length > 0 && ((await engine.signal({ runId: RUN, name, signalId: name, value: 'given' })), true)
    }
    expect(await workflows.run('flow', {}, react)).toMatchObject({ result: 'done' })
    expect(requests.map(({ approvalId }) => approvalId)).toEqual([undefined, 'ap-1', 'ap-1'])
  })

  test('a person who says no, or does not come in time: the step is not done', async () => {
    const no = make(book, undefined, { gateway: asking(1, { kind: 'refused', code: 'no_access', message: 'The person did not want to.' }) })
    expect(await no.run('flow', {}, connects(['q-1']))).toMatchObject({ result: 'failed', problem: { code: 'no_access', details: { step: 'book' } } })
    const late = asking(1)
    expect(await make(book, 'deadline: 2h', { gateway: late }).run('flow')).toMatchObject({ result: 'overdue' })
    expect(late.requests).toHaveLength(1)
  })

  test('one that ends again and again does not hold the run for ever', async () => {
    const gateway = asking(100)
    expect(await make(book, undefined, { gateway }).run('flow', {}, connects(Array.from({ length: 100 }, (_, n) => `q-${n + 1}`)))).toMatchObject({ result: 'failed', problem: { code: 'approval_refused' } })
    expect(gateway.requests).toHaveLength(6)
  })
})

describe('a function of an action worker', () => {
  const sum = (more = '') => `- { id: sum, title: Sum, kind: code, connection: own, function: sum, version: "1", with: { of: "\${input.invoiceId}" }, output: { type: integer }${more} }`
  /** Gives one answer after the other. */
  const giving = (...answers: FunctionResult[]) => {
    const calls: FunctionCall[] = []
    return { calls, answers, functions: async (call: FunctionCall) => (calls.push(call), answers.shift()!) }
  }
  /** Sends the signal that the run waits for, one after the other. */
  const signals = (...names: string[]) => async ({ engine, journal }: MemoryWorkflows) => {
    if (names.length === 0 || (names[0]!.startsWith('worker:') && journal.stepsOf(RUN).sum !== 'waiting')) return false
    const name = names.shift()!
    return (await engine.signal({ runId: RUN, name, signalId: name, value: null })) === 'taken'
  }
  const waits = (waitId: string): FunctionResult => ({ kind: 'waiting', waitId })
  const done: FunctionResult = { kind: 'done', output: 4 }
  const failed: FunctionResult = { kind: 'failed', code: 'away', message: 'The library is away.', again: true }

  test('gets everything that it needs, and the run asks the same again after each wait', async () => {
    const { calls, functions } = giving(waits('call-1'), waits('call-2'), done)
    const workflows = make(sum(', timeout: 5s'), 'output: { sum: "${steps.sum.output}" }', { functions })
    expect(await workflows.run('flow', { invoiceId: 'R-1' }, signals(workerSignal('call-1'), workerSignal('call-2')))).toMatchObject({ result: 'done', output: { sum: 4 } })
    expect(calls[0]).toEqual({
      scope: expect.objectContaining({ runId: RUN }) as never, requestKey: 'sum', retries: 0, afterStop: false, package: 'refund', workflow: 'flow',
      connection: 'own', function: 'sum', version: '1', input: { of: 'R-1' }, output: { type: 'integer' }, timeoutMs: 5_000,
    })
    expect(calls).toEqual([calls[0]!, calls[0]!, calls[0]!])
  })

  test('that never ends holds the run as long as the run may last, and no longer', async () => {
    const { calls, functions } = giving(waits('call-1'))
    expect(await make(sum(), 'deadline: 2h', { functions }).run('flow')).toMatchObject({ result: 'overdue' })
    expect(calls).toHaveLength(1)
  })

  test('its attempts are counted over all waits', async () => {
    const played = giving(failed, waits('call-1'), failed, waits('call-2'), failed, done)
    const workflows = make(sum(', retry: { attempts: 3, wait: 1s }'), undefined, played)
    expect(await workflows.run('flow', {}, signals(workerSignal('call-1'), workerSignal('call-2')))).toMatchObject({ result: 'failed', problem: { code: 'away', message: 'The library is away.' } })
    expect(played.answers).toEqual([done])
    const once = giving(waits('call-1'), failed, done)
    expect(await make(sum(), undefined, once).run('flow', {}, signals(workerSignal('call-1')))).toMatchObject({ result: 'failed' })
    expect(once.answers).toEqual([done])
  })

  test('a stop of its connection holds it back until it is over', async () => {
    const { calls, functions } = giving({ kind: 'stopped', stopId: 'stop-1' }, waits('call-1'), done)
    const workflows = make(sum(), undefined, { functions })
    expect(await workflows.run('flow', {}, signals(continueSignal('stop-1', 'sum'), workerSignal('call-1')))).toMatchObject({ result: 'done' })
    expect(calls.map(({ afterStop }) => afterStop)).toEqual([false, true, false])
  })

  test('its input leaves with the true values, and what it gives is looked at as everything from outside', async () => {
    const places: string[] = []
    const content: MemoryWorkflowsOptions['content'] = {
      check: async ({ place, value }) => {
        places.push(place)
        const found = JSON.stringify(value).includes('4111')
        return { verdict: 'pass', value: JSON.parse(JSON.stringify(value).replaceAll('4111', '[card 1 x]')) as never, found: found ? [{ kind: 'card', rule: 'hide', count: 1, paths: [''] }] : [], marks: [], raisesApproval: false, gaps: [] }
      },
      reveal: async ({ value }) => ({ value: JSON.parse(JSON.stringify(value).replaceAll('[card 1 x]', '4111')) as never, revealed: [], unknown: [] }),
    }
    const step = sum().replace('output: { type: integer }', 'output: { type: string }')
    const { calls, functions } = giving({ kind: 'done', output: 'Card 4111 is fine.' })
    const workflows = make(step, 'output: { says: "${steps.sum.output}" }', { functions, content })
    expect(await workflows.run('flow', { invoiceId: 'card 4111' })).toMatchObject({ result: 'done', output: { says: 'Card [card 1 x] is fine.' } })
    expect(calls[0]!.input).toEqual({ of: 'card 4111' })
    expect(places).toEqual(['to_system', 'from_outside'])
    expect(workflows.record.of(RUN, 'content.checked').map(({ step: at, place }) => [at, place])).toEqual([['sum', 'to_system'], ['sum', 'from_outside']])
    const words = make(step, undefined, { functions: giving({ ...failed, message: 'No card 4111.' }).functions, content })
    expect(await words.run('flow')).toMatchObject({ problem: { message: 'No card [card 1 x].' } })
    expect(JSON.stringify(words.record.events)).not.toContain('4111')
  })

  test.each([
    ['a check refuses what leaves', { verdict: 'refuse' as const, at: 'to_system', unknown: false }, 'The rules of the area do not let this go on.', 0],
    ['a person would have to allow what leaves', { verdict: 'ask' as const, at: 'to_system', unknown: false }, 'A person has to allow that this leaves, and nobody is asked for it here.', 0],
    ['nobody knows a sign in the input', { verdict: 'pass' as const, at: 'to_system', unknown: true }, notPutBack('[card 9 x]'), 0],
    ['a check refuses what came', { verdict: 'refuse' as const, at: 'from_outside', unknown: false }, 'The rules of the area do not let this go on.', 1],
  ])('%s: the step fails', async (_, { verdict, at, unknown }, message, times) => {
    const { calls, functions } = giving(done, done)
    const content: MemoryWorkflowsOptions['content'] = {
      check: async ({ place, value }) => ({ verdict: place === at ? verdict : 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }),
      reveal: async ({ value }) => ({ value: value as never, revealed: [], unknown: unknown ? [{ path: '/of', sign: '[card 9 x]' }] : [] }),
    }
    expect(await make(sum(), undefined, { functions, content }).run('flow')).toMatchObject({ result: 'failed', problem: { code: 'content_refused', message } })
    expect(calls).toHaveLength(times)
  })

  test('for a read or an action behind the gateway, the run waits as often as it takes, with the same request', async () => {
    for (const step of [read('look'), '{ id: look, title: Book, kind: action, action: book-refund, with: { invoiceId: look, amount: "900.00" } }']) {
      const requests: ActionRequest[] = []
      const gateway: ActionGateway = { act: async (request) => (requests.push(request) <= 20 ? { kind: 'needs_worker', waitId: `w-${requests.length}` } : { kind: 'done', output: paid('look'), receipt: 'r-1' }) }
      const comes = async ({ engine, journal }: MemoryWorkflows) => {
        if (journal.stepsOf(RUN).look !== 'waiting') return false
        const name = workerSignal(`w-${requests.length}`)
        return (await engine.signal({ runId: RUN, name, signalId: name, value: null })) === 'taken'
      }
      expect(await make(`- ${step}`, undefined, { gateway }).run('flow', {}, comes)).toMatchObject({ result: 'done' })
      expect(requests).toHaveLength(21)
      expect(requests[20]).toEqual(requests[0]!)
    }
    const never: ActionGateway = { act: async () => ({ kind: 'needs_worker', waitId: 'w-1' }) }
    expect(await make(`- ${read('look')}`, 'deadline: 2h', { gateway: never }).run('flow')).toMatchObject({ result: 'overdue' })
  })

  test('an approval that was given stays with the request while the run waits for a worker', async () => {
    const requests: ActionRequest[] = []
    const answers: ActionResult[] = [{ kind: 'waiting', approvalId: 'ap-1' }, { kind: 'needs_worker', waitId: 'w-1' }, { kind: 'done', output: { refundId: 'rf-1' }, receipt: 'attempt-1' }]
    const workflows = make('- { id: sum, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "900.00" } }', undefined, { gateway: { act: async (request) => (requests.push(request), answers.shift()!) } })
    expect(await workflows.run('flow', {}, signals(approvalSignal('ap-1'), workerSignal('w-1')))).toMatchObject({ result: 'done' })
    expect(requests.map(({ approvalId }) => approvalId)).toEqual([undefined, 'ap-1', 'ap-1'])
  })
})

describe('what an action rests on', () => {
  test('are the observations behind its input and behind the conditions around it, and no others', async () => {
    const steps = `- ${read('price')}
- ${read('unrelated')}
- ${read('state')}
- { id: decide, title: Decide, kind: rule, rule: refund-allowed, with: { amount: "\${steps.price.output.amount}", status: paid } }
- id: fork
  title: Fork
  kind: choose
  branches:
    - id: go
      title: Go
      when: \${steps.state.output.status} == 'paid'
      steps: [{ id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "\${steps.price.output.amount}" }, when: "\${steps.decide.output.allowed}" }]`
    const workflows = make(steps)
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    const { requests } = workflows.gateway as MemoryGateway
    expect(requests.at(-1)).toMatchObject({ requestKey: 'book', observationIds: ['observation-3', 'observation-1'] })
    expect(workflows.record.of(RUN, 'step.finished').find(({ step }) => step === 'decide')!.observationIds).toEqual(['observation-1'])
  })

  test('what comes after a "repeat" rests on what ended it', async () => {
    const workflows = make(`- { id: again, title: Again, kind: repeat, max: 2, until: "\${steps.look.output.status} == 'paid'", steps: [${read('look')}], output: { of: "R-1" } }\n- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${steps.again.output.of}", amount: "40.00" } }`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect((workflows.gateway as MemoryGateway).requests.at(-1)).toMatchObject({ requestKey: 'book', observationIds: ['observation-1'] })
  })

  test('an item of "each" rests on the list that it comes from', async () => {
    const gateway = new MemoryGateway({ reads: { 'find-invoices': { run: () => ({ invoices: [{ invoiceId: 'A' }, { invoiceId: 'B' }] }) }, 'get-invoice': { run: () => paid('A') } } })
    const workflows = make('- { id: find, title: Find, kind: read, read: find-invoices }\n- { id: all, title: All, kind: each, items: "${steps.find.output.invoices}", at_once: 1, max: 5, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${item.invoiceId}" } }] }', undefined, { gateway })
    await workflows.run('flow')
    expect(gateway.requests.slice(1).map(({ observationIds }) => observationIds)).toEqual([['observation-1'], ['observation-1']])
  })
})

describe('what a rule decided', () => {
  const decided = (workflows: MemoryWorkflows) => workflows.record.of(RUN, 'rule.decided')

  test('stands in the record between the start and the end of the step', async () => {
    const workflows = make('- { id: it, title: It, kind: rule, rule: refund-allowed, with: { amount: "40.00", status: paid } }')
    await workflows.run('flow')
    expect(workflows.record.of(RUN).map(({ type }) => type)).toEqual(['run.started', 'step.started', 'rule.decided', 'step.finished', 'run.finished'])
    expect(decided(workflows)).toEqual([{ type: 'rule.decided', v: 1, step: 'it', rule: 'refund-allowed', by: 'table', row: expect.any(String), person: null, input: { amount: '40.00', status: 'paid' }, output: { allowed: true, reason: 'The invoice is paid.' } }])
  })

  test('names the person of a rule that a person decides', async () => {
    const workflows = make('- { id: it, title: It, kind: rule, rule: goodwill, with: { invoiceId: R-1 } }')
    await workflows.run('flow', {}, async ({ questions }) => (questions.open[0] ? (await questions.answer({ areaId: 'finance', questionId: questions.open[0].questionId, person: 'lea', answer: { allowed: false } }), true) : false))
    expect(decided(workflows)).toMatchObject([{ by: 'person', row: null, person: 'lea', input: { invoiceId: 'R-1' }, output: { allowed: false } }])
  })
})

describe('agents', () => {
  const step = (more: string) => `- { id: letter, title: Letter, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. }${more} }`
  const GOOD = '{"amount":"40.00","reason":"late"}'
  /** Fails in the first attempt, is right in the second: they differ by nothing but the number of calls. */
  const second = () => {
    let calls = 0
    return new ScriptedModel(() => (++calls <= 3 ? 'no JSON' : GOOD))
  }

  test('a second attempt begins anew after the wait, and its cost is added', async () => {
    const workflows = make(step(', retry: { attempts: 2, wait: 10m, errors: any_error }'), undefined, { models: second() })
    const begun = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(workflows.clock.now().getTime() - begun).toBe(HOUR / 6)
    const keys = workflows.record.of(RUN, 'model.called').map(({ step: key }) => key)
    expect(new Set(keys)).toEqual(new Set(['letter', 'letter/attempt-2']))
    const costs = workflows.record.of(RUN, 'model.called').map(({ costUsd }) => Number(costUsd))
    expect(Number(workflows.record.of(RUN, 'run.finished')[0]!.costUsd)).toBeCloseTo(costs.reduce((all, one) => all + one, 0), 9)
  })

  test('without "retry" the first failure counts, and it has its cost too', async () => {
    const workflows = make(step(''), undefined, { models: second() })
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'answer_invalid' } })
    expect(Number(workflows.record.of(RUN, 'run.finished')[0]!.costUsd)).toBeGreaterThan(0)
  })

  test('a limit of the budget is not tried again', async () => {
    const workflows = make(step(', retry: { attempts: 5, wait: 1s, errors: any_error }'), undefined, { models: new ScriptedModel(() => GOOD, { prices: null }) })
    const begun = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'price_unknown' } })
    expect(workflows.clock.now().getTime()).toBe(begun)
  })

  test.each([['before_effect', 1], ['any_error', 2]] as const)('an agent that has changed something and fails then: with "%s" it is tried %i times', async (errors, times) => {
    const pkg = structuredClone(flow(step(`, retry: { attempts: 2, wait: 1s, errors: ${errors} }`)))
    Object.assign(pkg.agents['letter-reader']!, { mode: 'act', tools: ['action:book-refund'] })
    const models = new ScriptedModel(({ messages }) => (messages.length === 1 ? { calls: [{ name: 'book-refund', input: { invoiceId: 'R-1', amount: '40.00' } }] } : 'no JSON'))
    const workflows = new MemoryWorkflows(pkg, { gateway: bank(), models })
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'answer_invalid' } })
    expect(new Set(workflows.record.of(RUN, 'model.called').map(({ step: key }) => key)).size).toBe(times)
    expect((workflows.gateway as MemoryGateway).calls).toHaveLength(1)
  })

  test('what an agent has cost counts also when the time of the run was over', async () => {
    const models = new ScriptedModel(({ messages }) => (messages.length === 1 ? { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] } : { fails: 'server_error' }))
    const workflows = make(step(''), 'deadline: 30s', { models })
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
    expect(Number(workflows.record.of(RUN, 'run.finished')[0]!.costUsd)).toBeGreaterThan(0)
  })

  test('an agent whose model is away waits, and the deadline of the run ends that wait', async () => {
    const workflows = make(step(''), 'deadline: 30s', { models: new ScriptedModel(() => ({ fails: 'server_error' })) })
    const begun = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'overdue' })
    expect(workflows.clock.now().getTime() - begun).toBe(30_000)
    expect(ends(workflows)).toEqual({ letter: 'canceled' })
  })
})

describe('an agent whose model is away for hours', () => {
  const MINUTE = 60_000
  const letter = (more = '') => `{ id: letter, title: Letter, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. }${more} }`
  const book = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: action, action: book-refund, with: { invoiceId: ${id}, amount: "1.00" }${more} }`
  const waits = { waitsForModels: true } as const
  /** The model reads an invoice first, and is away from its second answer on for so long. */
  const awayFor = (minutes: number, clock: () => { now(): Date }, fails: 'no_connection' | 'not_allowed' | 'model_gone' = 'no_connection') => {
    let back: number | null = null
    return new ScriptedModel(({ messages }) => {
      if (messages.length === 1) return { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }
      return clock().now().getTime() < (back ??= clock().now().getTime() + minutes * MINUTE) ? { fails } : '{"amount":"40.00","reason":"late"}'
    })
  }
  const played = async (steps: string | AgentPackage, { minutes = 120, more, fails, start = waits as Partial<RunStart>, react }: { minutes?: number; more?: string; fails?: 'not_allowed' | 'model_gone'; start?: Partial<RunStart>; react?: (workflows: MemoryWorkflows) => Promise<boolean> } = {}) => {
    const models = awayFor(minutes, () => workflows.clock, fails)
    const workflows: MemoryWorkflows = new MemoryWorkflows(typeof steps === 'string' ? flow(steps, more) : steps, { gateway: bank(), models })
    const begun = workflows.clock.now().getTime()
    const run = await workflows.play(await workflows.start('flow', {}, start), react)
    return { run, workflows, models, minutes: (workflows.clock.now().getTime() - begun) / MINUTE, done: (workflows.gateway as MemoryGateway).calls.filter(({ id }) => id === 'book-refund').map(({ input }) => input.invoiceId) }
  }

  test('the case goes on where it was, and nothing that was paid or done comes twice', async () => {
    const { run, workflows, models, minutes, done } = await played(`- ${book('before')}\n- ${letter()}\n- ${book('after')}`)
    expect(run).toMatchObject({ result: 'done', problem: null })
    expect(minutes).toBeGreaterThanOrEqual(120)
    expect(minutes).toBeLessThanOrEqual(150)
    expect(done).toEqual(['before', 'after'])
    expect(models.requests.filter(({ messages }) => messages.length === 1)).toHaveLength(1)
    const called = workflows.record.of(RUN, 'model.called')
    expect(called.filter(({ failure }) => failure === null)).toHaveLength(2)
    expect(called.filter(({ failure }) => failure === 'no_connection').length).toBeGreaterThan(4)
    expect(workflows.record.of(RUN, 'step.finished').map(({ step, result }) => [step, result])).toEqual([['before', 'done'], ['letter', 'done'], ['after', 'done']])
  })

  test('so it does when the program stops again and again in the meantime', async () => {
    let stops = 0
    const { run, models, done } = await played(`- ${book('before')}\n- ${letter()}\n- ${book('after')}`, {
      react: async (workflows) => {
        // Once in each wait: whenever nothing is at work, and time has gone on since the last time
        if (stops === workflows.record.of(RUN, 'model.called').length || workflows.journal.runs.get(RUN)?.result) return false
        stops = workflows.record.of(RUN, 'model.called').length
        workflows.restart()
        return true
      },
    })
    expect(run).toMatchObject({ result: 'done' })
    expect(stops).toBeGreaterThan(6)
    expect(done).toEqual(['before', 'after'])
    expect(models.requests.filter(({ messages }) => messages.length === 1)).toHaveLength(1)
  })

  test.each([
    ['its own "on_failure: continue"', `- ${letter(', on_failure: continue')}\n- ${book('after')}`, 'done', ['after']],
    ['steps of its own', `- ${letter(`, on_failure: { steps: [${book('repair')}], then: continue }`)}\n- ${book('after')}`, 'done', ['repair', 'after']],
    ['steps of its own, and the run stops', `- ${letter(`, on_failure: { steps: [${book('repair')}], then: stop }`)}`, 'failed', ['repair']],
    ['a step around it', `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 2, steps: [${letter()}], on_failure: continue }\n- ${book('after')}`, 'done', ['after']],
    ['a step far around it', `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 2, on_failure: continue, steps: [{ id: may, title: May, kind: choose, branches: [{ id: go, title: Go, when: 'true', steps: [${letter()}] }] }] }\n- ${book('after')}`, 'done', ['after']],
  ])('where the package says what else to do, by %s, that comes after some minutes', async (_what, steps, result, expected) => {
    const { run, minutes, done } = await played(steps, { start: { ...waits, input: { list: ['a'] } } })
    expect(run.result).toBe(result as 'done')
    expect(done).toEqual(expected)
    expect(minutes).toBeLessThan(7)
  })

  test.each([
    ['the workflow has an "on_failure": the run has failed then', letter(), 'deadline: 1d\non_failure: { steps: [{ id: tell, title: Tell, kind: action, action: book-refund, with: { invoiceId: tell, amount: "1.00" } }] }'],
    ['it can be tried again, and then the run fails', letter(', retry: { attempts: 3, wait: 1m, errors: any_error }'), undefined],
    ['its failure stops the run, as the file says and as it would without it', letter(', on_failure: stop'), undefined],
    ['another step has an answer to its own failure', `${book('other', ', on_failure: continue')}\n- ${letter()}`, undefined],
    ['it comes after the failure of another step, whose own failure nobody answers', `${read('bad', `, on_failure: { steps: [${letter()}], then: continue }`)}`, undefined],
  ])('it waits also when %s', async (_what, steps, more) => {
    const models = awayFor(120, () => workflows.clock)
    const workflows: MemoryWorkflows = make(`- ${steps}`, more, { gateway: bank({ bad: no('closed') }), models })
    const begun = workflows.clock.now().getTime()
    expect(await workflows.play(await workflows.start('flow', {}, waits))).toMatchObject({ result: 'done' })
    expect(workflows.clock.now().getTime() - begun).toBeGreaterThanOrEqual(2 * HOUR)
    expect(ends(workflows).letter).toBe('done')
    expect(ends(workflows).tell).toBeUndefined()
  })

  test.each([
    ['left alone, it waits as the other one would', '', 'done', 120],
    ['with an answer to its failure, it fails after some minutes', ', on_failure: continue', 'done', 0],
  ])('in a run that another one started: %s', async (_what, more, result, least) => {
    const pkg = packageWith(workflowFile('flow', `- { id: more, title: More, kind: workflow, workflow: inner${more} }\n- ${book('after')}`), workflowFile('inner', `- ${letter()}`))
    const { run, workflows, minutes, done } = await played(pkg)
    expect(run.result).toBe(result as 'done')
    expect(minutes).toBeGreaterThanOrEqual(least)
    if (least === 0) expect(minutes).toBeLessThan(7)
    expect(done).toEqual(['after'])
    expect(workflows.record.of(`${RUN}>more`, 'run.finished')[0]).toMatchObject(least > 0 ? { result: 'done' } : { result: 'failed', problem: { code: 'model_unavailable' } })
  })

  test('somebody who tries it out hears it after some minutes, and so does a run that began before runs waited', async () => {
    const { run, minutes } = await played(`- ${letter()}`, { start: {} })
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'model_unavailable', details: { step: 'letter' } } })
    expect(minutes).toBeLessThan(7)
  })

  test('a key of the model that the vendor does not take any more is waited for too, until an operator has given it another one', async () => {
    const { run, models, minutes, done } = await played(`- ${book('before')}\n- ${letter()}\n- ${book('after')}`, { fails: 'not_allowed' })
    expect(run).toMatchObject({ result: 'done', problem: null })
    expect(minutes).toBeGreaterThanOrEqual(120)
    expect(done).toEqual(['before', 'after'])
    expect(models.requests.filter(({ messages }) => messages.length === 1)).toHaveLength(1)
  })

  test.each([
    ['somebody tries it out', letter(), {}, 'failed'],
    ['the step has an answer to its failure', letter(', on_failure: continue'), waits, 'done'],
  ])('a refused key is said at once when %s', async (_what, steps, start, result) => {
    const { run, workflows, minutes } = await played(`- ${steps}`, { fails: 'not_allowed', start })
    expect(run.result).toBe(result as 'done')
    expect(minutes).toBe(0)
    expect(workflows.record.of(RUN, 'step.finished')[0]).toMatchObject({ result: 'failed', problem: { code: 'not_allowed' } })
  })

  test.each([
    ['not_allowed', 'nothing', '', 'failed'],
    ['model_gone', 'a refused key and a missing role', ',"waitsForRepair":true', 'failed'],
    ['not_allowed', 'a refused key and a missing role', ',"waitsForRepair":true', 'done'],
  ] as const)('%s in a step that began when steps waited for %s: in this version it ends as it began, and its run goes on where it was', async (fails, _knew, saved, result) => {
    const question = `{ id: sure, title: Sure, kind: ask, to: role:finance-lead, question: What now?, form: [{ id: words, label: Words, kind: text }], deadline: 1d }`
    let isOlder = false
    const { run, workflows } = await played(`- ${letter()}`, {
      fails,
      more: `deadline: 9d\non_failure: { steps: [${question}] }`,
      react: async (workflows) => {
        const { kept } = workflows.engine.store.runs.get(RUN)!
        const begin = kept.get('step:letter')
        if (!isOlder && begin) {
          isOlder = true
          kept.set('step:letter', begin.replace(/,"waitsForRepair":\[[^\]]*\]/, saved))
          expect(kept.get('step:letter')).not.toBe(begin)
          workflows.restart()
          return true
        }
        const [open] = workflows.questions.open
        if (!open) return false
        workflows.restart()
        await workflows.questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'lea', answer: { words: 'Nothing.' } })
        return true
      },
    })
    expect(isOlder).toBe(true)
    expect(run).toMatchObject(result === 'done' ? { result } : { result, problem: { code: fails } })
    expect(workflows.record.of(RUN, 'step.finished').map(({ step, result }) => [step, result])).toEqual([['letter', result], ...(result === 'done' ? [] : [['sure', 'done']])] as Array<[string, string]>)
  })

  test('the deadline of the run ends the wait', async () => {
    const { run, minutes } = await played(`- ${letter()}`, { minutes: 10 * 24 * 60, more: 'deadline: 5h' })
    expect(run).toMatchObject({ result: 'overdue' })
    expect(minutes).toBe(300)
  })

  test('a person can cancel it in the meantime', async () => {
    const { run, minutes } = await played(`- ${letter()}\n- ${book('after')}`, {
      react: async (workflows) => (workflows.record.of(RUN, 'model.called').length < 8 || workflows.journal.runs.get(RUN)?.result ? false : workflows.cancel(RUN, 'Nobody needs it.')),
    })
    expect(run).toMatchObject({ result: 'canceled', problem: { message: 'Nobody needs it.' } })
    expect(minutes).toBeLessThan(60)
  })
})

describe('a question', () => {
  test('is asked with the words of its form, and with what a file or a day has to be', async () => {
    const form = "[{ id: why, label: Why so?, help: One is enough., kind: choice, options: [{ value: a, label: The first }, { value: b, label: The second }] }, { id: day, label: Day, kind: date, min: '2027-01-01' }, { id: proof, label: Proof, kind: file, types: [image/*], max_bytes: 1000 }]"
    const workflows = make(`- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: ${form}, deadline: 1d }`)
    let seen: unknown = null
    await workflows.run('flow', {}, async ({ questions }) => {
      const [open] = questions.open
      if (!open) return false
      seen = open.request
      await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'lea', answer: { why: 'a' } })
      return true
    })
    expect(seen).toMatchObject({
      form: { properties: { why: { title: 'Why so?', description: 'One is enough.', enum: ['a', 'b'] }, day: { title: 'Day' }, proof: { title: 'Proof' } } },
      details: { why: { options: { a: 'The first', b: 'The second' } }, day: { min: '2027-01-01' }, proof: { types: ['image/*'], maxBytes: 1000 } },
    })
  })
})

describe('content', () => {
  const hides = { check: async ({ value }: { value: unknown }) => ({ verdict: 'pass' as const, value: JSON.parse(JSON.stringify(value).replace('4111', '[card 1 x]')), found: [{ kind: 'card' as const, rule: 'hide' as const, count: 1, paths: ['/why'] }], marks: [], raisesApproval: false, gaps: [] }) }
  const why = '- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }'
  const react = async ({ questions }: MemoryWorkflows) => (questions.open[0] ? (await questions.answer({ areaId: 'finance', questionId: questions.open[0].questionId, person: 'lea', answer: { why: 'My card 4111' } }), true) : false)

  test('what the area hides in the answer of a person is hidden in everything that follows', async () => {
    const workflows = make(why, 'output: { why: "${steps.it.output.why}" }', { content: hides })
    expect(await workflows.run('flow', {}, react)).toMatchObject({ result: 'done', output: { why: 'My card [card 1 x]' } })
    expect(workflows.record.of(RUN, 'content.checked')).toMatchObject([{ step: 'it', place: 'input', found: [{ kind: 'card', count: 1 }] }])
    expect(JSON.stringify(workflows.record.events)).not.toContain('4111')
  })

  test('a refusal of the area fails the step', async () => {
    const workflows = make(why, undefined, { content: { check: async request => ({ ...(await hides.check(request)), verdict: 'refuse' }) } })
    expect(await workflows.run('flow', {}, react)).toMatchObject({ result: 'failed', problem: { code: 'content_refused' } })
  })

  test('what was found in the input of the run stands in the record after its start', async () => {
    const workflows = make(`- ${read('one')}`)
    const { verdict, found, marks, raisesApproval, gaps } = await hides.check({ value: {} })
    await workflows.play(await workflows.start('flow', {}, { content: { verdict, found, marks, raisesApproval, gaps } }))
    expect(workflows.record.of(RUN).slice(0, 2)).toMatchObject([{ type: 'run.started' }, { type: 'content.checked', step: null, place: 'input' }])
  })
})

describe('a release that cannot be run', () => {
  test.each([
    ['an unknown workflow', { workflow: 'nowhere' }, 'The release has no workflow "nowhere".'],
    ['an unknown release', { scope: { areaId: 'finance', runId: RUN, caseId: 'case-1', releaseDigest: 'another' } }, 'There is no such release.'],
  ])('%s: the run fails and says so', async (_what, more, message) => {
    const workflows = make(`- ${read('one')}`)
    expect(await workflows.play(await workflows.start('flow', {}, more))).toMatchObject({ result: 'failed', problem: { code: 'cannot_run', message } })
  })

  test('one that cannot be read for a moment is read again; the run begins late and ends well', async () => {
    let failures = 0
    const workflows = make(`- ${read('one')}`, undefined, {
      onOpen: () => {
        if (failures < 5 && ++failures) throw new Error('The object store does not answer')
      },
    })
    const begin = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(failures).toBe(5)
    expect(workflows.clock.now().getTime() - begin).toBe(30_000)
  })

  test('while the database is away for six hours the run waits, and it goes on within a minute after that', async () => {
    const workflows = make(`- ${read('one')}`, undefined, {
      onOpen: () => {
        if (workflows.clock.now().getTime() - begin < 6 * HOUR) throw new StoreError('unreachable', 'The database does not answer.')
      },
    })
    const begin = workflows.clock.now().getTime()
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(workflows.clock.now().getTime() - begin - 6 * HOUR).toBeLessThanOrEqual(60_000)
  })

  test('one that cannot be read for more than a minute fails, with words for the operator only', async () => {
    let reads = 0
    const workflows = make(`- ${read('one')}`, undefined, {
      onOpen: () => {
        reads++
        throw new Error('secret words of the driver')
      },
    })
    const ended = await workflows.play(await workflows.start('flow'))
    expect(ended).toMatchObject({ result: 'failed' })
    expect(JSON.stringify(ended.problem)).not.toContain('secret')
    expect(reads).toBe(7)
    expect((workflows.gateway as MemoryGateway).calls).toEqual([])
  })
})

test.each([
  ['read', 'read: nowhere', 'the release has no read "nowhere"'],
  ['action', 'action: nowhere', 'the release has no action "nowhere"'],
  ['agent', 'agent: nowhere', 'the release has no agent "nowhere"'],
  ['workflow', 'workflow: nowhere', 'the release has no workflow "nowhere"'],
  ['rule', 'rule: nowhere', 'rules/nowhere.yaml: there is no such rule'],
])('a step of kind "%s" that names something the release does not have: the run does not begin at all', async (kind, names, message) => {
  const workflows = make(`- ${read('one')}\n- { id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${read('two')}] }, { id: b, title: B, steps: [{ id: lost, title: Lost, kind: ${kind}, ${names} }] }] }`)
  expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'cannot_run', message: expect.stringContaining(message) } })
  expect((workflows.gateway as MemoryGateway).calls).toEqual([])
})

test('the events of a run tell its story in order, and every step that began has one end', async () => {
  const workflows = make(`- ${read('one')}\n- { id: rest, title: Rest, kind: wait, for: 1h }\n- { id: done, title: Done, kind: end, result: closed, message: "See \${steps.one.output.invoiceId}." }`, 'output: { of: "${steps.one.output.invoiceId}" }')
  await workflows.run('flow', { invoiceId: 'R-1' } satisfies JsonObject)
  const told = workflows.record.of(RUN).map((event: RunEvent) => ('step' in event ? `${event.type} ${event.step}` : event.type))
  expect(told).toEqual(['run.started', 'step.started one', 'step.finished one', 'step.started rest', 'step.finished rest', 'step.started done', 'step.finished done', 'run.finished'])
  expect(workflows.record.of(RUN, 'run.finished')[0]).toEqual({ type: 'run.finished', v: 2, result: 'done', output: { of: 'one' }, problem: null, costUsd: '0' })
})
