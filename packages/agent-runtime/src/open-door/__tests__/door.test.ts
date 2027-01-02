/** The open door (ADK-7), in front of the gateway double: what an agent of another kit sees, and what becomes of its calls. */
import { type AgentPackage, jsonSchemaOf } from '@nexgile/agent-spec/schema'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv'
import { describe, expect, test } from 'bun:test'
import { isCaseId, MAY_HAVE_HAPPENED, MOST_CASE_ID, NEEDS_CASE, requestKeysOf, toolsForPerson, type DoorAnswer, type OutsideAgent } from '../door.ts'
import { CLERK, DIGEST, examplePackage, keyed, NOT_CHECKED, packageIn, refund, world } from './world.ts'

const UNKNOWN = 'Nobody can say yet whether this happened. A person looks at it. Do not ask for it in another way. Ask for the same again later to hear how it ended: nothing is sent a second time.'

describe('what an outside agent sees', () => {
  test('the reads and actions that its file names, with the words of the package, and its schema as every model vendor takes it', async () => {
    const { door, pkg } = world()
    const tools = await door.tools(CLERK)
    expect(tools.map(({ name, ref }) => [name, ref])).toEqual([['get-invoice', { kind: 'read', id: 'get-invoice' }], ['book-refund', { kind: 'action', id: 'book-refund' }]])
    expect(tools[0]).toMatchObject({ title: 'Read an invoice', description: 'Gives one invoice by its id, with its total and what was paid back already.' })
    expect(tools[1]).toMatchObject({ title: 'Book a refund', description: 'Pays money of one invoice back to the customer. It cannot be taken back. One invoice gets one refund.' })
    expect(tools[1]!.input).toEqual(jsonSchemaOf(pkg.actions['book-refund']!.input))
    // what plain JSON Schema has no word for is said to the model
    expect(tools[1]!.input).toMatchObject({ properties: { amount: { type: 'string', description: expect.stringContaining('in EUR, at least 0.01') } } })
  })

  test('the schema of every tool of every example and template is valid JSON Schema: a vendor refuses the whole request of a model when one is not (#1512)', async () => {
    const vendor = new AjvJsonSchemaValidator()
    // the check is awake: the words of the package format alone do not pass it
    expect(() => vendor.getValidator({ type: 'object', properties: { amount: { type: 'string', minimum: '0.01' as never } } })).toThrow('minimum')
    let count = 0
    for (const folder of ['examples/refund', 'examples/refund-clerk', 'security/package', ...['fixed-flow', 'handover', 'maker-reviewer', 'side-by-side', 'supervisor'].map((name) => `../agent-spec/templates/${name}`)]) {
      const w = world()
      w.pkg = packageIn(folder)
      // what a package holds in full: a template waits for its approval, and an agent that only reads has no action
      for (const entry of [...Object.values(w.pkg.reads), ...Object.values(w.pkg.actions)]) Object.assign(entry, { state: 'approved', valid: { from: '2020-01-01', until: null } })
      for (const [agentId, agent] of Object.entries(w.pkg.agents)) {
        agent.mode = 'act'
        for (const tool of await w.door.tools({ ...CLERK, agentId })) {
          expect(() => vendor.getValidator(tool.input)).not.toThrow()
          count++
        }
      }
    }
    expect(count).toBeGreaterThan(10)
  })

  test('nothing that its file does not name, also when the package has it', async () => {
    const w = world()
    w.pkg.reads['list-refunds'] = { ...w.pkg.reads['get-invoice']!, id: 'list-refunds', title: 'List the refunds' }
    w.pkg.actions['delete-invoice'] = { ...w.pkg.actions['book-refund']!, id: 'delete-invoice', title: 'Delete an invoice' }
    expect((await w.door.tools(CLERK)).map(({ name }) => name)).toEqual(['get-invoice', 'book-refund'])
    expect(await w.door.call(CLERK, { tool: 'delete-invoice', input: { invoiceId: 'inv-1' }, caseId: 'case-1' })).toEqual({ state: 'refused', code: 'not_named', message: 'There is no tool "delete-invoice" for you.' })
    // the same words for a tool that is nowhere: the answer does not say what else the package has
    expect(await w.door.call(CLERK, { tool: 'pay-salary', input: {}, caseId: 'case-1' })).toEqual({ state: 'refused', code: 'not_named', message: 'There is no tool "pay-salary" for you.' })
    expect(w.gateway.requests).toEqual([])
    expect(w.runs.runs).toEqual([])
  })

  test('an agent that only reads gets no action, and a rule is no tool of the door', async () => {
    const w = world()
    w.pkg.agents['refund-clerk']!.tools.push('rule:refund-allowed')
    expect((await w.door.tools(CLERK)).map(({ name }) => name)).toEqual(['get-invoice', 'book-refund'])
    w.pkg.agents['refund-clerk']!.mode = 'read'
    expect((await w.door.tools(CLERK)).map(({ name }) => name)).toEqual(['get-invoice'])
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'case-1' })).state).toBe('refused')
    expect(w.gateway.requests).toEqual([])
  })

  test('no entry that is not approved, is outdated, or does not hold today', async () => {
    for (const change of [{ state: 'draft' }, { state: 'outdated' }, { valid: { from: '2027-01-05', until: null } }, { valid: { from: '2026-01-01', until: '2027-01-03' } }] as const) {
      const w = world()
      Object.assign(w.pkg.actions['book-refund']!, change)
      expect([change, (await w.door.tools(CLERK)).map(({ name }) => name)]).toEqual([change, ['get-invoice']])
    }
    // the first and the last day count
    for (const valid of [{ from: '2027-01-04', until: null }, { from: '2026-01-01', until: '2027-01-04' }]) {
      const w = world()
      w.pkg.actions['book-refund']!.valid = valid
      expect((await w.door.tools(CLERK)).length).toBe(2)
    }
  })

  test('no tool that needs a person for whom it is used, and a call of one does nothing (#1607)', async () => {
    const CHANGES: Array<[string, (pkg: AgentPackage) => void, string[]]> = [
      ['the read, with which the action is looked at too', (pkg) => void (pkg.reads['get-invoice']!.connection = 'own'), ['get-invoice', 'book-refund']],
      ['an action', (pkg) => void (pkg.actions['book-refund']!.connection = 'own'), ['book-refund']],
      ['only the look at what became of an action', (pkg) => {
        pkg.reads['get-refund'] = { ...pkg.reads['get-invoice']!, id: 'get-refund', connection: 'own' }
        pkg.actions['book-refund']!.check.read = 'get-refund'
      }, ['book-refund']],
      ['a limit for each person', (pkg) => void (pkg.actions['book-refund']!.limit = { count_of: 'actions', max: 3, per: 'day', for: 'person' }), ['book-refund']],
    ]
    for (const [what, change, gone] of CHANGES) {
      const w = world()
      expect(toolsForPerson(w.pkg, 'refund-clerk')).toEqual([])
      w.pkg.connections!.connections.own = { kind: 'http', title: 'With their own account', access: 'person' }
      change(w.pkg)
      const left = (await w.door.tools(CLERK)).map(({ name }) => name)
      expect([what, left]).toEqual([what, ['get-invoice', 'book-refund'].filter((name) => !gone.includes(name))])
      expect(toolsForPerson(w.pkg, 'refund-clerk').map(({ kind, id }) => `${kind}:${id}`)).toEqual(gone.map((id) => (id === 'get-invoice' ? `read:${id}` : `action:${id}`)))
      for (const tool of gone) {
        const input = tool === 'get-invoice' ? { invoiceId: 'inv-1' } : refund('inv-1', '10.00')
        for (const caseId of ['case-1', null]) expect(await w.door.call(CLERK, { tool, input, caseId })).toEqual({ state: 'refused', code: 'not_named', message: `There is no tool "${tool}" for you.` })
      }
      expect([w.gateway.requests, w.runs.runs]).toEqual([[], []])
    }
    // whoever only reads has no action that could need somebody, and an agent that is not there has nothing
    const w = world()
    CHANGES[3]![1](w.pkg)
    w.pkg.agents['refund-clerk']!.mode = 'read'
    expect([toolsForPerson(w.pkg, 'refund-clerk'), toolsForPerson(w.pkg, 'constructor')]).toEqual([[], []])
  })

  test('a tool that is left out because it needs a person keeps its name: no other one is called by it', async () => {
    const w = world()
    w.pkg.connections!.connections.own = { kind: 'http', title: 'With their own account', access: 'person' }
    w.pkg.reads['book-refund'] = { ...w.pkg.reads['get-invoice']!, id: 'book-refund', title: 'Read a refund', connection: 'own' }
    w.pkg.agents['refund-clerk']!.tools.push('read:book-refund')
    expect((await w.door.tools(CLERK)).map(({ name }) => name)).toEqual(['get-invoice', 'action-book-refund'])
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'c' })).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(w.booked).toEqual([])
  })

  test('a read and an action with one id get two names', async () => {
    const w = world()
    w.pkg.reads['book-refund'] = { ...w.pkg.reads['get-invoice']!, id: 'book-refund', title: 'Read a refund' }
    w.pkg.agents['refund-clerk']!.tools.push('read:book-refund')
    expect((await w.door.tools(CLERK)).map(({ name, ref }) => `${name} = ${ref.kind}:${ref.id}`)).toEqual(['get-invoice = read:get-invoice', 'action-book-refund = action:book-refund', 'read-book-refund = read:book-refund'])
    // each name goes to its own entry, and the bare id is no name any more
    await w.door.call(CLERK, { tool: 'read-book-refund', input: { invoiceId: 'inv-1' }, caseId: 'c' })
    await w.door.call(CLERK, { tool: 'action-book-refund', input: refund('inv-1', '10.00'), caseId: 'c' })
    expect(w.gateway.requests.map(({ tool }) => tool)).toEqual([{ kind: 'read', id: 'book-refund' }, { kind: 'action', id: 'book-refund' }])
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-2', '10.00'), caseId: 'c' })).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(w.gateway.requests.length).toBe(2)
  })

  test('nothing when the agent has no door, when its agent is not in the package, and for the agent of another area', async () => {
    const w = world()
    const other: OutsideAgent = { ...CLERK, areaId: 'sales' }
    const unknown: OutsideAgent = { ...CLERK, agentId: 'letter-reader' }
    expect(await w.door.tools(other)).toEqual([])
    expect(await w.door.tools(unknown)).toEqual([])
    expect(await w.door.call(other, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'c' })).toEqual({ state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' })
    expect((await w.door.call(unknown, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'c' })).state).toBe('refused')
    w.hasDoor = false
    expect(await w.door.tools(CLERK)).toEqual([])
    expect((await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'c' })).state).toBe('refused')
    expect((await w.door.closeCase(CLERK, 'c')).state).toBe('refused')
    expect(w.gateway.requests).toEqual([])
  })
})

describe('a call', () => {
  test('goes to the gateway as a request of this agent, in the run of its case, with the release of today', async () => {
    const w = world()
    expect(await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'refund 17' })).toEqual({ state: 'done', output: { id: 'inv-1', customerId: 'cus-1', total: '900.00', currency: 'EUR', status: 'paid', refunded: '0.00' }, receipt: 'observation-1' })
    expect(w.gateway.requests).toEqual([
      { scope: { areaId: 'finance', runId: 'door-run-1', caseId: 'refund 17', releaseDigest: DIGEST }, requestKey: requestKeysOf({ kind: 'read', id: 'get-invoice' }, { invoiceId: 'inv-1' }, keyed)[0], tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-clerk', accessKey: 'key-1', forPerson: null, observationIds: [] },
    ])
  })

  test('the refund task: a small refund goes through, a large one waits for a person, and one above the limit of the day is refused', async () => {
    const w = world()
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '120.00'), caseId: 'case-1' })).toEqual({ state: 'done', output: { id: 'rf-1' }, receipt: expect.any(String) })

    const large = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-2', '700.00'), caseId: 'case-2' })
    expect(large).toEqual({ state: 'waits_for_approval', approvalId: 'approval-1', message: expect.stringContaining('A person has to say yes first. Nothing has happened yet.') })
    expect(w.booked.length).toBe(1)
    expect(await w.door.approval(CLERK, 'approval-1')).toEqual({ state: 'waits_for_approval', approvalId: 'approval-1', message: 'Nobody has decided yet. Ask again later.' })
    expect(w.booked.length).toBe(1)
    w.gateway.decide('approval-1', 'given')
    expect(await w.door.approval(CLERK, 'approval-1')).toEqual({ state: 'done', output: { id: 'rf-2' }, receipt: expect.any(String) })
    expect(w.booked).toEqual([refund('inv-1', '120.00'), refund('inv-2', '700.00')])

    // 820 of 1,000 euros are used: 250 more do not fit, and nobody is asked about them
    const over = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-3', '250.00'), caseId: 'case-3' })
    expect(over).toMatchObject({ state: 'refused', code: 'over_limit' })
    expect(w.booked.length).toBe(2)
    expect(w.gateway.approvals.length).toBe(1)
    // and 180 fit
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-3', '180.00'), caseId: 'case-3' })).state).toBe('done')
  })

  test('what the reads of a case saw goes with each later request of the case, and not with those of another case', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'case-1' })
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-2' }, caseId: 'case-1' })
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-3' }, caseId: 'case-2' })
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'case-1' })
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-3', '10.00'), caseId: 'case-2' })
    expect(w.gateway.requests.map(({ scope, observationIds }) => [scope.caseId, observationIds])).toEqual([['case-1', []], ['case-1', ['observation-1']], ['case-2', []], ['case-1', ['observation-1', 'observation-2']], ['case-2', ['observation-3']]])
    // a read that was refused saw nothing
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-99' }, caseId: 'case-1' })
    expect(w.runs.runs[0]!.observationIds).toEqual(['observation-1', 'observation-2'])
  })

  test('the answers of the gateway in the words of the door: refused, failed and unknown', async () => {
    const w = world()
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: { invoiceId: 'inv-1', amount: 'much' }, caseId: 'c' })).toEqual({ state: 'refused', code: 'bad_input', message: expect.any(String) })
    w.next = 'refused'
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'c' })).toMatchObject({ state: 'refused', code: 'invoice_closed' })
    w.next = 'not_known'
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-2', '10.00'), caseId: 'c' })).toEqual({ state: 'unknown', message: UNKNOWN })
    expect(await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-99' }, caseId: 'c' })).toEqual({
      state: 'refused', code: 'not_found', message: 'There is no such invoice.', notes: [expect.stringContaining('"inv-99": this system can have the same number in another way, such as "INV99", "INV-99"')],
    })
  })

  test('the gateway could not check: the answer never says that nothing happened, because an earlier call may have done it (#1465)', async () => {
    const w = world()
    const call = { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'c' }
    const first = await w.door.call(CLERK, call)
    expect(first).toMatchObject({ state: 'done' })
    // the kit asks again after its timeout, and in this moment the ledger does not answer
    w.cannotCheck = true
    const second = await w.door.call(CLERK, call)
    expect(second).toEqual({ state: 'not_known_yet', code: 'unavailable', message: `${NOT_CHECKED} ${MAY_HAVE_HAPPENED}` })
    // not the words for "proven that nothing happened", which an agent would tell its user about a refund that is booked
    expect(second.state).not.toBe('failed')
    expect(second.state).not.toBe('refused')
    expect(MAY_HAVE_HAPPENED).toBe('If you asked for the same before, it may have happened then. Only the same call again says how it stands: it is done at most once.')
    // later the same call gives the first answer, and the money left once
    w.cannotCheck = false
    expect(await w.door.call(CLERK, call)).toEqual(first)
    expect(w.booked).toEqual([refund('inv-1', '10.00')])
  })

  test('the gateway could not check a call that was never made: the same state, and asking again does it once', async () => {
    const w = world()
    w.cannotCheck = true
    const call = { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: null }
    expect(await w.door.call(CLERK, call)).toMatchObject({ state: 'not_known_yet', code: 'unavailable' })
    expect(w.booked).toEqual([])
    // the run of a call without a case does not stay open for it
    expect(w.runs.runs.map(({ isOpen }) => isOpen)).toEqual([false])
    w.cannotCheck = false
    expect(await w.door.call(CLERK, call)).toMatchObject({ state: 'done' })
    expect(w.booked.length).toBe(1)
  })

  test('nobody knows whether it happened: the words say how to hear the end, and the same call again sends nothing (#1465)', async () => {
    const w = world()
    w.next = 'not_known'
    const call = { tool: 'book-refund', input: refund('inv-2', '10.00'), caseId: 'c' }
    const first = await w.door.call(CLERK, call)
    expect(first).toEqual({ state: 'unknown', message: UNKNOWN })
    expect(UNKNOWN).toContain('Ask for the same again later to hear how it ended')
    expect(UNKNOWN).toContain('Do not ask for it in another way')
    expect(UNKNOWN).not.toContain('Do not ask for it again')
    // following the words is safe: the same call again is the same answer, and the system is not asked a second time
    expect(await w.door.call(CLERK, call)).toEqual(first)
    expect(await w.door.call(CLERK, call)).toEqual(first)
    expect(w.gateway.calls.filter(({ kind }) => kind === 'action').length).toBe(1)
    expect(w.booked.length).toBe(1)
  })

  test('a stop holds at the next call, and after it the calls go on', async () => {
    const w = world()
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'c' })).state).toBe('done')
    w.stop(true)
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-2', '10.00'), caseId: 'c' })).toMatchObject({ state: 'refused', code: 'stopped' })
    expect(await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-2' }, caseId: 'c' })).toMatchObject({ state: 'refused', code: 'stopped' })
    expect(w.booked.length).toBe(1)
    w.stop(false)
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-2', '10.00'), caseId: 'c' })).state).toBe('done')
  })
})

describe('an action that is done once for each case (#1465)', () => {
  /** The key of the action is the case, as "close the month" has it: the same case never does it twice. */
  const onceForEachCase = () => {
    const w = world()
    w.pkg.actions['book-refund'] = { ...w.pkg.actions['book-refund']!, key: ['${run.caseId}'] }
    return w
  }

  test('without a case id it is refused before anything begins, with words for the one who can change it, and twice is twice refused', async () => {
    const w = onceForEachCase()
    for (const _ of [1, 2]) {
      expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: null })).toEqual({ state: 'refused', code: 'bad_input', message: NEEDS_CASE })
    }
    expect(NEEDS_CASE).toBe('This is done once for each case, and this call names no case. This call did nothing. The program that calls these tools has to send the id of the case with each request.')
    // no run began, and the gateway was not asked: nothing is there that a second call could double
    expect(w.runs.runs).toEqual([])
    expect(w.gateway.requests).toEqual([])
    expect(w.booked).toEqual([])
  })

  test('with a case id it goes to the gateway, and a read needs no case', async () => {
    const w = onceForEachCase()
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'ticket-1' })).toMatchObject({ state: 'done' })
    expect(await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: null })).toMatchObject({ state: 'done' })
    expect(w.booked.length).toBe(1)
  })

  test('the list says which tool needs a case: a key with something of the run in it, in each way to write it', async () => {
    const w = world()
    const needs = async (key: string[]) => {
      w.pkg.actions['book-refund'] = { ...w.pkg.actions['book-refund']!, key }
      return (await w.door.tools(CLERK)).map(({ name, needsCase }) => [name, needsCase])
    }
    expect(await needs(['${input.invoiceId}'])).toEqual([['get-invoice', false], ['book-refund', false]])
    for (const key of [['${run.caseId}'], ['${run.id}'], ['${ run.caseId }'], ['${input.invoiceId}', '${run.caseId}'], ['month-${run.startedAt}'], ['${input.invoiceId}/${run.id}']]) {
      expect(await needs(key)).toEqual([['get-invoice', false], ['book-refund', true]])
    }
    // a field of the input that only sounds like it is none
    expect(await needs(['${input.run}', '${input.run.caseId}', '${input.runner.id}', 'run.caseId', '$ {run.caseId}'])).toEqual([['get-invoice', false], ['book-refund', false]])
  })

  test('a wrong case id is said first, and a tool that the agent does not have stays "not named"', async () => {
    const w = onceForEachCase()
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'two\nlines' })).toMatchObject({ state: 'refused', code: 'bad_input', message: expect.stringContaining('one line') })
    w.pkg.agents['refund-clerk']!.tools = ['read:get-invoice']
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: null })).toMatchObject({ state: 'refused', code: 'not_named' })
  })
})

describe('a new release while a case is open (#1473)', () => {
  const NEWER = 'd'.repeat(64)
  const fieldsOf = (tools: Awaited<ReturnType<ReturnType<typeof world>['door']['tools']>>, name: string): string[] => Object.keys((tools.find((tool) => tool.name === name)!.input as { properties: object }).properties)
  /** The next release: the refund wants a note too, the agent gets one more read, and a test may take something away. */
  function next(change: (pkg: ReturnType<typeof examplePackage>) => void = () => {}): ReturnType<typeof examplePackage> {
    const pkg = examplePackage()
    const refundInput = pkg.actions['book-refund']!.input as unknown as { properties: Record<string, unknown>; required: string[] }
    refundInput.properties.note = { type: 'string' }
    refundInput.required.push('note')
    pkg.reads['get-customer'] = structuredClone(pkg.reads['get-invoice']!)
    pkg.agents['refund-clerk']!.tools.push('read:get-customer')
    change(pkg)
    return pkg
  }

  test('the open case sees the tools of its own release with their fields of then, and a new case and a call without a case those of the new one', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    expect(fieldsOf(await w.door.tools(CLERK, 'open case'), 'book-refund')).toEqual(['invoiceId', 'amount', 'reason'])
    w.activate(next(), NEWER)

    const [open, fresh, bare] = [await w.door.tools(CLERK, 'open case'), await w.door.tools(CLERK, 'new case'), await w.door.tools(CLERK)]
    expect(fieldsOf(open, 'book-refund')).toEqual(['invoiceId', 'amount', 'reason'])
    expect(open.map(({ name }) => name)).toEqual(['get-invoice', 'book-refund'])
    for (const tools of [fresh, bare]) {
      expect(fieldsOf(tools, 'book-refund')).toEqual(['invoiceId', 'amount', 'reason', 'note'])
      expect(tools.map(({ name }) => name)).toEqual(['get-invoice', 'book-refund', 'get-customer'])
    }

    // each call is checked by the release of its run, and the door sends it there with that release
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'open case' })
    await w.door.call(CLERK, { tool: 'book-refund', input: { ...refund('inv-2', '10.00'), note: 'n' }, caseId: 'new case' })
    expect(w.gateway.requests.slice(-2).map(({ scope }) => [scope.caseId, scope.releaseDigest])).toEqual([['open case', DIGEST], ['new case', NEWER]])
    // the case is closed: its next run is of the new release, and so are its tools
    await w.door.closeCase(CLERK, 'open case')
    expect(fieldsOf(await w.door.tools(CLERK, 'open case'), 'book-refund')).toEqual(['invoiceId', 'amount', 'reason', 'note'])
  })

  test('a tool that only the new release has is not there for the open case: nothing of it reaches the gateway', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    w.activate(next(), NEWER)
    const asked = w.gateway.requests.length
    expect(await w.door.call(CLERK, { tool: 'get-customer', input: { invoiceId: 'inv-1' }, caseId: 'open case' })).toEqual({ state: 'refused', code: 'not_named', message: 'There is no tool "get-customer" for you.' })
    expect(w.gateway.requests.length).toBe(asked)
    expect(w.runs.runs.length).toBe(1)
  })

  test('a tool whose last day in the release of the open case is over stays there when the new release has the same with a later day (#1680)', async () => {
    const OVER = { from: '2026-01-01', until: '2027-01-03' }
    const refundsOf = async (now: (pkg: AgentPackage) => void, own = {}): Promise<[string[], string]> => {
      const w = world()
      Object.assign(w.pkg.actions['book-refund']!, { valid: OVER }, own)
      await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
      const pkg = examplePackage()
      now(pkg)
      w.activate(pkg, NEWER)
      const { state } = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'open case' })
      return [(await w.door.tools(CLERK, 'open case')).map(({ name }) => name), state]
    }
    expect(await refundsOf(() => {})).toEqual([['get-invoice', 'book-refund'], 'done'])
    // it is over there too, nobody has approved it, or it is another refund by now
    const changes = [{ valid: OVER }, { state: 'draft' }, { title: 'Book a refund twice' }]
    for (const change of changes) expect([change, ...(await refundsOf((pkg) => void Object.assign(pkg.actions['book-refund']!, change)))]).toEqual([change, ['get-invoice'], 'refused'])
    // nobody had approved it when the case began
    expect(await refundsOf(() => {}, { state: 'draft' })).toEqual([['get-invoice'], 'refused'])
  })

  test('what the new release does not name for the agent any more stays closed in the open case too', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    w.activate(next((pkg) => void (pkg.agents['refund-clerk']!.tools = ['read:get-invoice'])), NEWER)
    expect((await w.door.tools(CLERK, 'open case')).map(({ name }) => name)).toEqual(['get-invoice'])
    const asked = w.gateway.requests.length
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'open case' })).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(w.gateway.requests.length).toBe(asked)
    expect(w.booked).toEqual([])
    // and an agent that only reads now gets no action in the open case either
    const reader = world()
    await reader.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    reader.activate(next((pkg) => void (pkg.agents['refund-clerk']!.mode = 'read')), NEWER)
    expect((await reader.door.tools(CLERK, 'open case')).map(({ name }) => name)).toEqual(['get-invoice'])
  })

  test('in the new release an action needs a person: it is closed in the open case too, also after somebody has said yes, and what the case can read stays', async () => {
    const w = world()
    const asked = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '600.00'), caseId: 'open case' })
    if (asked.state !== 'waits_for_approval') throw new Error(asked.state)
    w.activate(next((pkg) => void (pkg.actions['book-refund']!.limit = { count_of: 'actions', max: 3, per: 'day', for: 'person' })), NEWER)
    expect((await w.door.tools(CLERK, 'open case')).map(({ name }) => name)).toEqual(['get-invoice'])
    w.gateway.decide(asked.approvalId, 'given')
    expect(await w.door.approval(CLERK, asked.approvalId)).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(w.booked).toEqual([])
    expect((await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })).state).toBe('done')
  })

  test('the area does not have the release of the open case any more: the agent sees what a new case would, and the gateway decides', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    w.activate(next(), NEWER)
    w.forget(DIGEST)
    expect(fieldsOf(await w.door.tools(CLERK, 'open case'), 'book-refund')).toEqual(['invoiceId', 'amount', 'reason', 'note'])
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: 'open case' })
    expect(w.gateway.requests.at(-1)!.scope).toMatchObject({ caseId: 'open case', releaseDigest: DIGEST })
  })

  test('the case was closed between the look at its release and the call: the tool is looked up in the release of the run that the call got', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'open case' })
    w.activate(next(), NEWER)
    // the look says "nothing is open", as it would a moment before another call began the run: so the door thinks of the new release
    const releaseOf = w.runs.releaseOf.bind(w.runs)
    w.runs.releaseOf = async () => null
    const asked = w.gateway.requests.length
    expect(await w.door.call(CLERK, { tool: 'get-customer', input: { invoiceId: 'inv-1' }, caseId: 'open case' })).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(w.gateway.requests.length).toBe(asked)
    // and the other way: the look names the old release, and the call gets a new run of the new one
    w.runs.releaseOf = async () => DIGEST
    await w.door.call(CLERK, { tool: 'get-customer', input: { invoiceId: 'inv-1' }, caseId: 'another case' })
    expect(w.gateway.requests.at(-1)).toMatchObject({ tool: { kind: 'read', id: 'get-customer' }, scope: { caseId: 'another case', releaseDigest: NEWER } })
    w.runs.releaseOf = releaseOf
  })

  test('a case id that is no case id asks for no run, and without a new release nothing is looked up twice', async () => {
    const w = world()
    let looks = 0
    const releaseOf = w.runs.releaseOf.bind(w.runs)
    w.runs.releaseOf = async (...args) => (looks++, releaseOf(...args))
    expect((await w.door.tools(CLERK, ' not a case id ')).map(({ name }) => name)).toEqual(['get-invoice', 'book-refund'])
    expect((await w.door.tools(CLERK, null)).length).toBe(2)
    expect(looks).toBe(0)
    await w.door.tools(CLERK, 'a case')
    expect(looks).toBe(1)
  })
})

describe('the same call again', () => {
  test('a kit that sends a call again after its own timeout asks for the same thing: one request, one booking, the first answer', async () => {
    const w = world()
    const first = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '120.00'), caseId: 'case-1' })
    // the fields in another order are the same input
    const again = await w.door.call(CLERK, { tool: 'book-refund', input: { reason: 'broken', amount: '120.00', invoiceId: 'inv-1' }, caseId: 'case-1' })
    expect(again).toEqual(first)
    expect(w.booked.length).toBe(1)
    expect(new Set(w.gateway.requests.map(({ requestKey, scope }) => `${scope.runId} ${requestKey}`)).size).toBe(1)
  })

  test('ten times at the same moment: one booking, and ten times the same answer', async () => {
    const w = world()
    const answers = await Promise.all(Array.from({ length: 10 }, () => w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '120.00'), caseId: 'case-1' })))
    expect(w.booked.length).toBe(1)
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
    expect(w.runs.runs.length).toBe(1)
  })

  test('the same invoice with another amount is not booked a second time', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '120.00'), caseId: 'case-1' })
    expect(await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '130.00'), caseId: 'case-1' })).toMatchObject({ state: 'refused', code: 'key_reused' })
    // nor from another case: the key of the action says which work it is, not the case
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '120.00'), caseId: 'case-2' })).state).toBe('done')
    expect(w.booked.length).toBe(1)
  })

  test('a large refund that is asked for again while it waits is the same request with the same approval', async () => {
    const w = world()
    const first = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    const again = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    expect(again).toEqual(first)
    expect(w.gateway.approvals.length).toBe(1)
  })
})

describe('a case', () => {
  test('without a case id each call is a case of its own, with a run that ends with its answer', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: null })
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '10.00'), caseId: null })
    expect(w.runs.runs.map(({ scope, isOpen, isOfOneCall }) => [scope.runId, scope.caseId, isOpen, isOfOneCall])).toEqual([['door-run-1', 'door-call-1', false, true], ['door-run-2', 'door-call-2', false, true]])
    // so the action does not rest on what the read saw: the two calls do not belong together
    expect(w.gateway.requests[1]!.observationIds).toEqual([])
  })

  test('a call without a case that waits for a person keeps its run until that is decided', async () => {
    const w = world()
    const waits = await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: null })
    expect(waits.state).toBe('waits_for_approval')
    expect(w.runs.runs[0]!.isOpen).toBe(true)
    await w.door.approval(CLERK, 'approval-1')
    expect(w.runs.runs[0]!.isOpen).toBe(true)
    w.gateway.decide('approval-1', 'given')
    expect((await w.door.approval(CLERK, 'approval-1')).state).toBe('done')
    expect(w.runs.runs[0]!.isOpen).toBe(false)
  })

  test('no program of the customer is there that does it: nothing happened, and a yes of a person holds until one is', async () => {
    const w = world()
    const act = w.gateway.act.bind(w.gateway)
    const nobody = { state: 'failed', code: 'no_worker', message: 'The program of the customer that does this is not there now. This call did nothing. Ask again later with the same input.' } as const
    let isThere = false
    w.gateway.act = async (request, signal) => (isThere ? act(request, signal) : { kind: 'needs_worker', waitId: 'w-1' })
    const call = { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: null }
    expect(await w.door.call(CLERK, call)).toEqual(nobody)
    // a call of its own is asked again as a new one
    expect(w.runs.runs.map(({ isOpen }) => isOpen)).toEqual([false])
    isThere = true
    expect((await w.door.call(CLERK, call)).state).toBe('waits_for_approval')
    w.gateway.decide('approval-1', 'given')
    isThere = false
    expect(await w.door.approval(CLERK, 'approval-1')).toEqual(nobody)
    expect(w.runs.runs.map(({ isOpen }) => isOpen)).toEqual([false, true])
    isThere = true
    expect((await w.door.approval(CLERK, 'approval-1')).state).toBe('done')
    expect(w.runs.runs.map(({ isOpen }) => isOpen)).toEqual([false, false])
    expect(w.booked).toHaveLength(1)
  })

  test('the calls of one case share a run, two cases have two, and a case that was closed begins a new run', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'case-1' })
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-2' }, caseId: 'case-1' })
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'case-2' })
    expect(w.gateway.requests.map(({ scope }) => scope.runId)).toEqual(['door-run-1', 'door-run-1', 'door-run-2'])
    expect(await w.door.closeCase(CLERK, 'case-1')).toEqual({ state: 'done', output: null, receipt: 'case-1' })
    expect(await w.door.closeCase(CLERK, 'case-1')).toEqual({ state: 'refused', code: 'not_valid', message: 'Nothing is open for this case.' })
    await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'case-1' })
    expect(w.gateway.requests.at(-1)!.scope).toMatchObject({ runId: 'door-run-3', caseId: 'case-1' })
  })

  test('a new case id for every call does not get around the limit of the agent for the day', async () => {
    const w = world()
    const states: string[] = []
    for (let n = 1; n <= 4; n++) states.push((await w.door.call(CLERK, { tool: 'book-refund', input: refund(`inv-${n}`, '300.00'), caseId: `made-up-${n}` })).state)
    expect(states).toEqual(['done', 'done', 'done', 'refused'])
    expect(w.booked.length).toBe(3)
    // and without a case id it is the same
    expect((await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-4', '300.00'), caseId: null })).state).toBe('refused')
  })

  test('what a case id can be', async () => {
    expect(['refund 17', 'A', 'طلب 17', '订单-17', '🧾', 'x'.repeat(MOST_CASE_ID)].map(isCaseId)).toEqual([true, true, true, true, true, true])
    expect(['', ' ', ' a', 'a ', 'a\nb', 'a\tb', 'a\u0000', 'a\u2028b', 'a\u0085b', 'x'.repeat(MOST_CASE_ID + 1), '\u00ad', '\u200b\u2060'].map(isCaseId)).toEqual(Array.from({ length: 12 }, () => false))
    const w = world()
    expect(await w.door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'a\nb' })).toMatchObject({ state: 'refused', code: 'bad_input' })
    expect(await w.door.closeCase(CLERK, '')).toMatchObject({ state: 'refused', code: 'bad_input' })
    expect(w.gateway.requests).toEqual([])
  })
})

describe('an approval', () => {
  test('a no of the person: the answer says so, nothing is booked, and asking again changes nothing', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    w.gateway.decide('approval-1', 'refused')
    const refused = await w.door.approval(CLERK, 'approval-1')
    expect(refused).toMatchObject({ state: 'refused', code: 'approval_refused' })
    expect(await w.door.approval(CLERK, 'approval-1')).toEqual(refused)
    expect(w.booked).toEqual([])
  })

  test('after the yes the action is done once, however often and from wherever it is asked', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    w.gateway.decide('approval-1', 'given')
    const answers = await Promise.all([...Array.from({ length: 5 }, () => w.door.approval(CLERK, 'approval-1')), w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })])
    expect(w.booked.length).toBe(1)
    expect(answers.filter(({ state }) => state === 'done').length).toBeGreaterThanOrEqual(1)
    expect(await w.door.approval(CLERK, 'approval-1')).toMatchObject({ state: 'done', output: { id: 'rf-1' } })
    expect(w.booked.length).toBe(1)
  })

  test('asked every second for an hour: no request more at the gateway than questions, and nothing changes', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    const before = w.gateway.requests.length
    for (let second = 0; second < 3600; second++) {
      w.clock.advance(1000)
      expect((await w.door.approval(CLERK, 'approval-1')).state).toBe('waits_for_approval')
    }
    // while it is open, the door answers from what the approvals say: the gateway and the business system hear nothing
    expect(w.gateway.requests.length).toBe(before)
    expect(w.gateway.approvals.length).toBe(1)
    expect(w.booked).toEqual([])
  })

  test('the request of each call names the access key of that call, also the one that fetches a yes with another key', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'c' })
    const approvalId = 'approval-1'
    w.gateway.decide(approvalId, 'given')
    expect((await w.door.approval({ ...CLERK, keyId: 'key-2' }, approvalId)).state).toBe('done')
    expect(w.gateway.requests.map(({ accessKey, approvalId: id }) => [accessKey, id])).toEqual([['key-1', undefined], ['key-2', approvalId]])
  })

  test('an approval that nobody decided, in a run that is over: the door does not say "nobody has decided yet", it lets the gateway say what became of it', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'c' })
    const approvalId = 'approval-1'
    expect(await w.door.approval(CLERK, approvalId)).toEqual({ state: 'waits_for_approval', approvalId, message: 'Nobody has decided yet. Ask again later.' })
    const asked = w.gateway.requests.length
    // the run ends without its approval being taken back, as when something outside the door ended it
    await w.runs.close(w.runs.runs[0]!.scope)
    await w.door.approval(CLERK, approvalId)
    expect(w.gateway.requests.length).toBe(asked + 1)
    expect(w.gateway.requests.at(-1)).toMatchObject({ approvalId, scope: { runId: 'door-run-1' } })
    expect(w.booked).toEqual([])
  })

  test('the approval of somebody else is not there: another agent, another area, a run of the Runtime itself, and an id that nobody has', async () => {
    const w = world()
    await w.door.call(CLERK, { tool: 'book-refund', input: refund('inv-1', '700.00'), caseId: 'case-1' })
    w.gateway.decide('approval-1', 'given')
    const notKnown: DoorAnswer = { state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' }
    expect(await w.door.approval({ ...CLERK, agentId: 'other-clerk' }, 'approval-1')).toEqual(notKnown)
    expect(await w.door.approval({ ...CLERK, package: 'other-package' }, 'approval-1')).toEqual(notKnown)
    expect(await w.door.approval({ ...CLERK, areaId: 'sales' }, 'approval-1')).toEqual(notKnown)
    expect(await w.door.approval(CLERK, 'approval-2')).toEqual(notKnown)
    // an approval of a run that the Runtime runs itself, in the same area
    await w.gateway.act({ scope: { areaId: 'finance', runId: 'run-of-the-engine', caseId: 'c', releaseDigest: DIGEST }, requestKey: 'book', tool: { kind: 'action', id: 'book-refund' }, input: refund('inv-2', '800.00'), agentId: null, forPerson: null, observationIds: [] })
    w.gateway.decide('approval-2', 'given')
    expect(await w.door.approval(CLERK, 'approval-2')).toEqual(notKnown)
    expect(w.booked).toEqual([])
  })
})
