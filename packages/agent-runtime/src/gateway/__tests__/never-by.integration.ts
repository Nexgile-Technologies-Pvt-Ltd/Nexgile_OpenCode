/**
 * Anna's expense report waits for a yes, and it is Anna who may say it (#2215). The package says who must not decide (`approval.never_by`), and the gateway reads in the
 * input who that is. When nobody can tell, nobody is asked, and the reason stands there.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action } from '@nexgile/agent-spec/schema'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionRequest, ApprovalRequest, JsonObject } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const REPORT = { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head', never_by: ['${input.employee}'] }
let w: GatewayWorld
beforeAll(async () => void (w = await gatewayWorld()), 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  use()
  Object.assign(w.finance, { next: [], words: {} })
  w.content = DEFAULT_CONTENT_POLICY
  await w.people.give('otto', 'operator')
  w.finance.writes.length = 0
})

/** The package pays back what somebody of the company has paid, and the system of finance knows them by their address. */
function use(approval: object = {}, change: (actions: Record<string, Action>) => void = () => {}): void {
  const pkg = refundsPackage()
  const refund = pkg.actions['book-refund']!
  Object.assign(refund.input.properties, { employee: { type: 'string' }, guests: { type: 'array', items: { type: 'string' } }, note: { type: 'string' } })
  Object.assign(refund, { approval: { ...REPORT, ...approval } })
  change(pkg.actions)
  w.package = pkg
  w.active = () => pkg
  w.restart()
}
const report = async (input: JsonObject, change: Partial<ActionRequest> = {}): Promise<ActionRequest> => {
  const request = book(change.scope ?? (await w.newRun()))
  return { ...request, ...change, input: { ...(request.input as JsonObject), ...input } }
}
async function asked(request: ActionRequest): Promise<{ id: string; request: ApprovalRequest; heard: string[] }> {
  const result = await w.gateway.act(request)
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return { id: result.approvalId, request: (await w.people.approvals.get('finance', result.approvalId))!.request, heard: await w.people.notices(result.approvalId) }
}
const decide = async (approvalId: string, person: string) => {
  const said = await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })
  return said.kind === 'refused' ? said.problem.code : said.kind
}

describe('whoever it is about', () => {
  test('is not asked and cannot say yes, and it is paid with the yes of somebody else', async () => {
    const request = await report({ employee: 'Ada@acme.test' })
    const { id, heard, request: shown } = await asked(request)
    expect(heard).toEqual(['asked ben'])
    expect(shown.people.never).toEqual(['Ada@acme.test'])
    expect(await decide(id, 'ada')).toBe('not_asked')
    expect(w.finance.writes).toHaveLength(0)
    expect(await decide(id, 'ben')).toBe('taken')
    expect((await w.gateway.act({ ...request, approvalId: id })).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('several of them, in two fields', async () => {
    use({ never_by: ['${input.employee}', '${input.guests}'] })
    const { heard, id } = await asked(await report({ employee: 'sam@acme.test', guests: ['ada@acme.test', 'ben@acme.test', 'nora@acme.test'] }))
    // nobody is left of those who are asked first, so it does not wait for the last day
    expect(heard).toEqual(['stand_in cora'])
    expect(await decide(id, 'cora')).toBe('taken')
  })

  test('for what a check of ours has found they are not asked either', async () => {
    use({ when: '${input.amount} >= 500' })
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, iban: 'ask' } } }
    const { request } = await asked(await report({ employee: 'ada@acme.test', note: 'To DE89370400440532013000' }))
    expect(request).toMatchObject({ askedBy: 'content-check', people: { never: ['ada@acme.test'] } })
  })

  test('is not the one who confirms it alone, although the package says so of whatever people start themselves', async () => {
    await w.people.give('sam', 'employee')
    use({ by: 'role:employee', own: { reason: 'It is their own order.', only: true } })
    const forSam = { forPerson: 'sam' }
    const other = await asked(await report({ employee: 'ada@acme.test' }, forSam))
    expect([other.request.people.role, other.heard]).toEqual(['person:sam', ['asked sam']])
    const own = await asked(await report({ employee: 'sam@acme.test' }, forSam))
    expect([own.request.people.role, own.heard]).toEqual(['role:finance-head', ['asked cora']])
    expect(await decide(own.id, 'sam')).toBe('not_asked')
    await w.people.take('sam', 'employee')
  })
})

describe('when nobody can tell who it is', () => {
  test.each([
    ['nothing is there', {}, 'is empty'],
    ['a name is there', { employee: 'Ada Lovelace' }, 'is no email address'],
  ])('%s: nobody is asked, nothing is paid, and the reason has no value in it', async (_, input, why) => {
    const scope = await w.newRun()
    const result = await w.gateway.act(await report(input, { scope }))
    expect(codeOf(result)).toBe('refused bad_input')
    expect(result).toMatchObject({ message: `Somebody must not decide about this, and nobody can tell who: \${input.employee} ${why}. So nobody was asked. Give the email address of this person, or a list of them.` })
    expect(await w.people.sql`select id from approvals where run_id = ${scope.runId}`).toHaveLength(0)
    expect(w.finance.writes).toHaveLength(0)
  })

  test('an action that needs no yes now happens as before', async () => {
    use({ when: '${input.amount} >= 500' })
    expect((await w.gateway.act(await report({}))).kind).toBe('done')
  })

  test('what takes something back is asked for all the same', async () => {
    use({}, (actions) => {
      const cancel = actions['cancel-refund']!
      Object.assign(actions['book-refund']!, { approval: { when: 'never', reason: 'A test.' } })
      Object.assign(cancel.input.properties, { employee: { type: 'string' } })
      Object.assign(cancel, { approval: REPORT })
    })
    const done = await w.gateway.act(await report({}))
    if (done.kind !== 'done') throw new Error(JSON.stringify(done))
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })).kind).toBe('waiting')
  })
})

test('an area that hides addresses: whoever is asked and the record have the sign, and the true person is kept out', async () => {
  w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, email: 'hide' } } }
  // the desk puts a sign back as the gateway does, and without that nobody would be asked
  const { content } = w.people.deps
  expect(codeOf(await w.gateway.act(await report({ employee: 'ada@acme.test' })))).toBe('refused unavailable')
  w.people.deps.content = w.parts.content
  const scope = await w.newRun()
  const { id, request, heard } = await asked(await report({ employee: 'ada@acme.test' }, { scope }))
  const sign = (request.input as JsonObject).employee as string
  expect(sign).toStartWith('[email ')
  expect([request.people.never, heard]).toEqual([[sign], ['asked ben']])
  expect(await decide(id, 'ada')).toBe('not_asked')
  // the agent knows the sign alone
  const again = await asked(await report({ employee: sign, guests: [] }, { scope }))
  expect(again.heard).toEqual(['asked ben'])
  const rows = JSON.stringify([await w.events(scope.runId), await w.people.sql`select * from approvals where run_id = ${scope.runId}`])
  expect(rows).not.toContain('ada@acme')
  w.people.deps.content = content
})

describe('a package that says nothing', () => {
  const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
  test('asks as before, and whoever decides with their own address in it is told and kept', async () => {
    use({ never_by: undefined })
    const { id, request, heard } = await asked(await report({ employee: 'ada@acme.test', note: 'With ben@acme.test, at noon' }))
    expect(heard).toEqual(['asked ada', 'asked ben'])
    expect(request.people.never).toBeUndefined()
    expect(request.named).toEqual([sha('ada@acme.test')])
    expect(await decide(id, 'ada')).toBe('taken')
    expect([...(await w.people.sql`select person_id, is_about_them from decisions where approval_id = ${id}`)] as unknown[]).toEqual([{ person_id: 'ada', is_about_them: true }])
  })
})
