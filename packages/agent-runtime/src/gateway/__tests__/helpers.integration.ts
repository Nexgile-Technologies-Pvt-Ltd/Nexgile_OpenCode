/** What a helper of a team may do (TMS-1): only what the agent that asked it may do too, and it changes only what was handed over to it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Agent } from '@nexgile/agent-spec/schema'
import type { ActionRequest, RunScope, StopQuestion } from '../../contracts/index.ts'
import { deleteIdentity } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let rights: StoredRights

/** `lead` asks `clerk`, who books refunds, and `looker`, who reads. */
function teamPackage(): GatewayWorld['package'] {
  const pkg = refundsPackage()
  const base = pkg.agents['refund-agent']!
  const add = (id: string, change: Partial<Agent>) => void (pkg.agents[id] = { ...base, id, title: id, ...change })
  add('clerk', { tools: ['read:get-invoice', 'action:book-refund', 'action:send-letter'] })
  add('looker', { mode: 'read', tools: ['read:get-invoice', 'read:get-refund'] })
  add('lead', { tools: [], team: { helpers: [{ agent: 'clerk', hands_over: ['invoice'] }, { agent: 'looker' }], tools: ['read:get-invoice', 'action:book-refund'] } })
  return pkg
}

beforeAll(async () => {
  w = await gatewayWorld()
  rights = new StoredRights({ store: w.people.t.store, clock: w.people.clock })
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: teamPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.finance.writes.length = 0
  w.finance.reads.length = 0
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '100.00' })
})

const change = (edit: (pkg: GatewayWorld['package']) => void): void => {
  edit(w.package)
  w.restart()
}
const as = { clerk: { agentId: 'clerk', calledBy: 'lead' }, looker: { agentId: 'looker', calledBy: 'lead' } }
const look = (more: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/looker/1/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, forPerson: null, observationIds: [], ...as.looker, ...more })
/** The clerk books a refund in the first call of the step `work`. */
const books = (more: Parameters<typeof book>[1] = {}): ActionRequest => book(scope, { requestKey: `work/clerk/1/${Bun.randomUUIDv7()}`, ...as.clerk, ...more })
const writerOf = (agentId: string, step = 'work') => ({ scope, step, agentId, calledBy: null })
const handOver = (step = 'work/clerk/1', objects = ['invoice']) => rights.give(writerOf('lead'), { agentId: 'clerk', step }, objects)

describe('a helper has no more rights than the agent that asked it', () => {
  test('what both may do is done, and each event says who asked', async () => {
    await handOver()
    const request = books()
    expect([codeOf(await w.gateway.act(look())), codeOf(await w.gateway.act(request))]).toEqual(['done', 'done'])
    const events = await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 100 })
    expect(events.map(({ actor, event }) => [event.type, actor])).toEqual([
      ['action.asked', { kind: 'agent', id: 'looker', calledBy: 'lead' }],
      ['action.done', { kind: 'agent', id: 'looker', calledBy: 'lead' }],
      ['action.asked', { kind: 'agent', id: 'clerk', calledBy: 'lead' }],
      ['action.done', { kind: 'agent', id: 'clerk', calledBy: 'lead' }],
    ])
    expect(events[2]!.event).toMatchObject({ step: 'work/clerk/1', agentId: 'clerk' })
  })

  test('a tool that only the helper has is refused, and so is one that only the agent has that asked', async () => {
    const letter = await w.gateway.act(books({ tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'inv-1' } }))
    expect(letter).toMatchObject({ kind: 'refused', code: 'not_named', message: 'The agent that asked you has no right to "action:send-letter", so you have none now.' })
    expect(codeOf(await w.gateway.act(look({ tool: { kind: 'read', id: 'get-refund' } })))).toBe('refused not_named')
    expect(codeOf(await w.gateway.act(look({ tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId: 'inv-1', amount: '1.00' } })))).toBe('refused not_named')
    expect([w.finance.writes, w.finance.reads]).toEqual([[], []])
    // the same agent alone, without a team
    const { calledBy: _nobody, ...alone } = look({ tool: { kind: 'read', id: 'get-refund' }, requestKey: 'work/1' })
    expect(codeOf(await w.gateway.act(alone))).toBe('done')
  })

  test('an agent that only reads has no helper that writes', async () => {
    change((pkg) => (pkg.agents.lead!.mode = 'read'))
    expect(codeOf(await w.gateway.act(look()))).toBe('done')
    expect(codeOf(await w.gateway.act(books()))).toBe('refused not_named')
  })

  test('an agent that is no helper of the other gets nothing, also when the other one does not exist', async () => {
    for (const calledBy of ['refund-agent', 'clerk', 'nobody', 'constructor', '__proto__'])
      expect(await w.gateway.act(look({ calledBy }))).toMatchObject({ kind: 'refused', code: 'not_valid', message: 'This agent is no helper of the agent that asked it.' })
    expect(codeOf(await w.gateway.act(look({ agentId: 'refund-agent' })))).toBe('refused not_valid')
    await expect(w.gateway.act(look({ agentId: null }))).rejects.toThrow('Only an agent can be called by another one')
    expect(w.finance.reads).toEqual([])
  })

  test('the policies are asked about both, and a no about the agent that asked is a no', async () => {
    const asked: string[] = []
    w.policy = ({ principal }) => {
      asked.push(`${principal.kind}:${principal.id}`)
      expect(principal).not.toHaveProperty('calledBy')
      return { allowed: principal.id !== 'lead', decidedBy: [{ id: `may-${principal.id}`, file: 'refund.cedar' }], errors: [] }
    }
    expect(await w.gateway.act(look())).toMatchObject({ kind: 'refused', code: 'not_allowed', message: 'The agent that asked you may not do this, so you may not do it now.' })
    expect(asked).toEqual(['agent:looker', 'agent:lead'])
    w.policy = ({ principal }) => ({ allowed: principal.id !== 'looker', decidedBy: [], errors: [] })
    expect(await w.gateway.act(look())).toMatchObject({ kind: 'refused', code: 'not_allowed', message: 'This is not allowed.' })
    expect(w.finance.reads).toEqual([])
  })

  test('the area has to let both use the system', async () => {
    for (const id of ['lead', 'looker']) {
      await openConnections(w.people.t.store, 'finance', w.package)
      await w.people.t.store.inArea('finance', (tx) => deleteIdentity(tx, { kind: 'agent', package: 'refunds', id }))
      expect(await w.gateway.act(look())).toMatchObject({ kind: 'refused', code: 'no_access', message: id === 'lead' ? 'The agent that asked you may not use the system "ledgerly" in this area, so you may not use it now.' : 'You may not use the system "ledgerly" in this area.' })
    }
    expect(w.finance.reads).toEqual([])
  })

  test('a rule of the agent that asked, which nobody approved, holds back what its helper changes', async () => {
    change((pkg) => {
      pkg.agents.lead!.knows = ['rule:another-rule']
      pkg.rules['another-rule']!.state = 'draft'
      pkg.agents.clerk!.tools = pkg.agents.clerk!.tools.filter((ref) => !ref.startsWith('rule:'))
    })
    await handOver()
    expect(await w.gateway.act(books())).toMatchObject({ kind: 'refused', code: 'not_approved', message: 'Nobody approved "rule/another-rule", so it cannot be used.' })
  })

  test('a limit for each agent counts for both, so that helpers do not make it larger', async () => {
    change((pkg) => {
      pkg.agents.second = { ...pkg.agents.clerk!, id: 'second' }
      pkg.agents.lead!.team!.helpers.push({ agent: 'second', hands_over: ['invoice'] })
    })
    await openConnections(w.people.t.store, 'finance', w.package)
    // 1,000 euros a day for each agent. From 500 on, a person has to say yes
    await handOver()
    for (const amount of ['400.00', '400.00']) expect(codeOf(await w.gateway.act(books({ amount })))).toBe('done')
    await rights.takeBack(scope, 'work/clerk/1')
    expect((await rights.give(writerOf('lead'), { agentId: 'second', step: 'work/second/1' }, ['invoice'])).has).toBe(true)
    const bySecond = (amount: string) => w.gateway.act(books({ requestKey: `work/second/1/${amount}`, agentId: 'second', amount }))
    expect(await bySecond('300.00')).toMatchObject({ kind: 'refused', code: 'over_limit', message: 'The limit does not leave this. 200 EUR of 1000.00 is left for this day.' })
    expect(codeOf(await bySecond('200.00'))).toBe('done')
    await rights.takeBack(scope, 'work/second/1')
    // and the agent itself has nothing left
    change((pkg) => (pkg.agents.lead!.tools = ['action:book-refund']))
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'work/1', agentId: 'lead', amount: '1.00' })))).toBe('refused over_limit')
  })

  test('a stop of the agent that asked holds its helper too, also a call whose answer is missing', async () => {
    const asked: StopQuestion[] = []
    w.stop = (question) => {
      asked.push(question)
      return question.agentId === 'lead' ? { ...STOP, covers: 'agent', id: 'lead' } : null
    }
    expect(codeOf(await w.gateway.act(look()))).toBe('refused stopped')
    expect(asked.map(({ agentId }) => agentId)).toEqual(['looker', 'lead'])
    expect(w.finance.reads).toEqual([])

    const stop = w.stop
    w.stop = () => null
    change((pkg) => {
      pkg.agents.clerk!.tools.push('action:personal-refund')
      pkg.agents.lead!.team!.tools!.push('action:personal-refund')
    })
    await handOver()
    // of a system that takes our key, so that the ledger would send it again
    w.finance.next = ['loses_call']
    w.finance.onWrite = () => void (w.stop = stop)
    expect(codeOf(await w.gateway.act(books({ amount: '10.00', tool: { kind: 'action', id: 'personal-refund' }, forPerson: 'sam' })))).toBe('refused stopped')
    expect(w.finance.writes).toHaveLength(1)
  })
})

describe('a helper of a helper has no more rights than anybody above it', () => {
  /** `boss` asks `lead`, and that one its two helpers. */
  const under = (more: Partial<ActionRequest> = {}): Partial<ActionRequest> => ({ requestKey: `work/lead/1/clerk/1/${Bun.randomUUIDv7()}`, askedBy: ['boss'], ...more })
  const withBoss = (edit: (boss: Agent) => void = () => {}): void => change((pkg) => {
    const boss: Agent = { ...pkg.agents.lead!, id: 'boss', title: 'boss', team: { helpers: [{ agent: 'lead', hands_over: ['invoice'] }], tools: ['read:get-invoice', 'action:book-refund'] } as never }
    edit(boss)
    pkg.agents.boss = boss
  })
  const handDown = async (): Promise<void> => {
    expect((await rights.give(writerOf('boss'), { agentId: 'lead', step: 'work/lead/1' }, ['invoice'])).has).toBe(true)
    expect((await rights.give({ scope, step: 'work/lead/1', agentId: 'lead', calledBy: 'boss' }, { agentId: 'clerk', step: 'work/lead/1/clerk/1' }, ['invoice'])).has).toBe(true)
  }
  beforeEach(async () => {
    withBoss()
    await openConnections(w.people.t.store, 'finance', w.package)
  })

  test('what all three may do is done, and the record says who asked it, and where it stands below the others', async () => {
    await handDown()
    expect(codeOf(await w.gateway.act(books(under())))).toBe('done')
    const [asked] = await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 1 })
    expect(asked).toMatchObject({ actor: { kind: 'agent', id: 'clerk', calledBy: 'lead' }, event: { step: 'work/lead/1/clerk/1' } })
  })

  test('a tool that the first one lacks is refused, and so is a change when it only reads', async () => {
    withBoss((boss) => (boss.team!.tools = ['read:get-invoice']))
    await handDown()
    expect(await w.gateway.act(books(under()))).toMatchObject({ kind: 'refused', code: 'not_named', message: 'The agent that asked for this has no right to "action:book-refund", so you have none now.' })
    expect(codeOf(await w.gateway.act(look(under())))).toBe('done')
    withBoss((boss) => (boss.mode = 'read'))
    expect(codeOf(await w.gateway.act(books(under())))).toBe('refused not_named')
    expect(w.finance.writes).toEqual([])
  })

  test('nobody can say that somebody stands above who does not', async () => {
    for (const askedBy of [['clerk'], ['refund-agent'], ['nobody'], ['lead'], ['boss', 'boss'], ['constructor']]) {
      expect(await w.gateway.act(look(under({ askedBy })))).toMatchObject({ kind: 'refused', code: 'not_valid', message: 'This agent is no helper of the agent that asked it.' })
    }
    expect(w.finance.reads).toEqual([])
  })

  test('the policies and the area are asked about the first one too', async () => {
    const asked: string[] = []
    w.policy = ({ principal }) => (asked.push(principal.id), { allowed: principal.id !== 'boss', decidedBy: [], errors: [] })
    expect(await w.gateway.act(look(under()))).toMatchObject({ kind: 'refused', code: 'not_allowed', message: 'The agent that asked for this may not do this, so you may not do it now.' })
    expect(asked).toEqual(['looker', 'lead', 'boss'])
    w.policy = () => ({ allowed: true, decidedBy: [], errors: [] })
    await w.people.t.store.inArea('finance', (tx) => deleteIdentity(tx, { kind: 'agent', package: 'refunds', id: 'boss' }))
    expect(await w.gateway.act(look(under()))).toMatchObject({ kind: 'refused', code: 'no_access', message: 'The agent that asked for this may not use the system "ledgerly" in this area, so you may not use it now.' })
    expect(w.finance.reads).toEqual([])
  })

  test('a rule of the first one that nobody approved holds back what is changed below it', async () => {
    withBoss((boss) => (boss.knows = ['rule:another-rule']))
    change((pkg) => {
      pkg.rules['another-rule']!.state = 'draft'
      pkg.agents.clerk!.tools = pkg.agents.clerk!.tools.filter((ref) => !ref.startsWith('rule:'))
    })
    await handDown()
    expect(await w.gateway.act(books(under()))).toMatchObject({ kind: 'refused', code: 'not_approved' })
  })

  test('a limit for each agent counts for all three', async () => {
    await handDown()
    for (const amount of ['400.00', '400.00']) expect(codeOf(await w.gateway.act(books({ ...under(), amount })))).toBe('done')
    // the clerk of another case has 1,000 a day of its own, and the first one above it has only what is left
    change((pkg) => (pkg.agents.boss!.tools = ['action:book-refund']))
    const other = await w.newRun()
    expect(await w.gateway.act(book(other, { requestKey: 'work/1', agentId: 'boss', amount: '300.00' }))).toMatchObject({ kind: 'refused', code: 'over_limit', message: 'The limit does not leave this. 200 EUR of 1000.00 is left for this day.' })
  })

  test('a stop of the first one holds what works below it', async () => {
    const asked: Array<string | null> = []
    w.stop = ({ agentId }) => (asked.push(agentId ?? null), agentId === 'boss' ? { ...STOP, covers: 'agent', id: 'boss' } : null)
    expect(codeOf(await w.gateway.act(look(under())))).toBe('refused stopped')
    expect(asked).toEqual(['looker', 'lead', 'boss'])
    expect(w.finance.reads).toEqual([])
  })
})

describe('in one case, one agent changes an object', () => {
  test('the first one to change it, and a second one is refused as long as the step of the first goes on', async () => {
    scope = await w.newRun('sam', 'workflow')
    const { sql } = w.people
    const first = book(scope, { requestKey: 'one/tool-1' })
    const second = (n: number) => book(scope, { requestKey: `two/tool-${n}`, agentId: 'second-agent' })
    await sql`insert into run_steps (area_id, run_id, key, step, kind, state, started_at) values ('finance', ${scope.runId}, 'one', 'one', 'agent', 'running', now()), ('finance', ${scope.runId}, 'two', 'two', 'agent', 'running', now())`
    expect(codeOf(await w.gateway.act(first))).toBe('done')
    expect(await w.gateway.act(second(1))).toMatchObject({ kind: 'refused', code: 'not_the_writer', message: 'In this case, the agent "refund-agent" changes "invoice", and only one agent may.' })
    expect((await w.events(scope.runId)).at(-1)).toMatchObject({ type: 'action.refused', problem: { code: 'not_the_writer', details: { object: 'invoice', holder: 'refund-agent' } } })
    expect(w.finance.writes).toHaveLength(1)
    // the same agent in another step, and a step of the workflow itself
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'two/tool-9' })))).toBe('done')
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'book', agentId: null })))).toBe('done')
    // another case
    const scope2 = await w.newRun()
    expect(codeOf(await w.gateway.act(book(scope2, { agentId: 'second-agent' })))).toBe('done')
    await sql`update run_steps set state = 'done', ended_at = now() where run_id = ${scope.runId} and key = 'one'`
    // the step `two` has the right for the first agent still, by its own change
    expect(codeOf(await w.gateway.act(second(2)))).toBe('refused not_the_writer')
    await sql`update run_steps set state = 'done', ended_at = now() where run_id = ${scope.runId}`
    await sql`insert into run_steps (area_id, run_id, key, step, kind, state, started_at) values ('finance', ${scope.runId}, 'three', 'three', 'agent', 'running', now())`
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'three/attempt-2/tool-1', agentId: 'second-agent' })))).toBe('done')
    expect((await sql`select step from write_rights where run_id = ${scope.runId} and agent_id = 'second-agent'`).map(({ step }: { step: string }) => step)).toEqual(['three'])
  })

  test('a step that a person lets go again has no right from before: another run of the case can have it by now', async () => {
    const { sql, clock } = w.people
    const later = { ...(await w.newRun()), caseId: scope.caseId }
    await sql`update runs set case_id = ${scope.caseId} where id = ${later.runId}`
    const begins = (runId: string, attempt = 1) => sql`insert into run_steps (area_id, run_id, key, attempt, step, kind, state, started_at) values ('finance', ${runId}, 'work', ${attempt}, 'work', 'agent', 'running', ${clock.now()})`
    let calls = 0
    const changes = async (run: RunScope, agentId: string) => codeOf(await w.gateway.act(book(run, { requestKey: `work/tool-${++calls}`, agentId, amount: '1.00' })))
    await begins(scope.runId)
    expect(await changes(scope, 'refund-agent')).toBe('done')
    clock.forward(1_000)
    await sql`update run_steps set state = 'failed', ended_at = ${clock.now()} where run_id = ${scope.runId}`
    await sql`update runs set state = 'failed', ended_at = ${clock.now()} where id = ${scope.runId}`

    clock.forward(31 * 24 * 3_600_000)
    await begins(later.runId)
    expect(await changes(later, 'second-agent')).toBe('done')
    await sql`update runs set state = 'running', ended_at = null where id = ${scope.runId}`
    await begins(scope.runId, 2)
    expect([await changes(later, 'second-agent'), await changes(scope, 'refund-agent')]).toEqual(['done', 'refused not_the_writer'])
    clock.forward(1_000)
    await sql`update run_steps set state = 'done', ended_at = ${clock.now()} where run_id = ${later.runId}`
    // now it can take the right again, and has it
    expect([await changes(scope, 'refund-agent'), await changes(later, 'second-agent')]).toEqual(['done', 'refused not_the_writer'])
  })

  test('two that ask in the same moment: one has it', async () => {
    const results = await Promise.all(['refund-agent', 'second-agent', 'clerk', 'refund-agent', 'second-agent'].map((agentId, index) => w.gateway.act(book(scope, { requestKey: `step-${agentId}/tool-${index}`, agentId, amount: '1.00' }))))
    const done = new Set(results.flatMap((result, index) => (result.kind === 'done' ? [['refund-agent', 'second-agent', 'clerk', 'refund-agent', 'second-agent'][index]!] : [])))
    expect(done.size).toBe(1)
    expect(results.filter((result) => result.kind !== 'done').every((result) => codeOf(result) === 'refused not_the_writer')).toBe(true)
  })

  test('a helper changes nothing before the right was handed over to it, and nothing after its call', async () => {
    const request = books()
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'not_the_writer', message: 'The agent that asked you has not handed the right to change "invoice" over to you.' })
    await handOver()
    expect(codeOf(await w.gateway.act({ ...request, requestKey: 'work/clerk/2/tool-1' }))).toBe('refused not_the_writer')
    expect(codeOf(await w.gateway.act({ ...request, requestKey: 'work/clerk/1/tool-1' }))).toBe('done')
    // while the clerk has it, the agent that gave it away has not
    change((pkg) => (pkg.agents.lead!.tools = ['action:book-refund']))
    expect(await w.gateway.act(book(scope, { requestKey: 'work/tool-5', agentId: 'lead' }))).toMatchObject({ code: 'not_the_writer', message: 'In this case, the agent "clerk" changes "invoice", and only one agent may.' })
    await rights.takeBack(scope, 'work/clerk/1')
    expect(codeOf(await w.gateway.act(books({ requestKey: 'work/clerk/1/tool-2' })))).toBe('refused not_the_writer')
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'work/tool-6', agentId: 'lead' })))).toBe('done')
    expect(w.finance.writes).toHaveLength(2)
  })

  test('nobody hands over what another agent has', async () => {
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'one/tool-1' })))).toBe('done')
    expect(await handOver()).toEqual({ has: false, object: 'invoice', holder: 'refund-agent' })
    expect(codeOf(await w.gateway.act(books()))).toBe('refused not_the_writer')
  })

  test('a person can take back what a helper did, whoever has the right now', async () => {
    await handOver()
    const done = await w.gateway.act(books())
    if (done.kind !== 'done') throw new Error(JSON.stringify(done))
    await rights.takeBack(scope, 'work/clerk/1')
    expect(codeOf((await w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })) as never)).toBe('done')
  })
})
