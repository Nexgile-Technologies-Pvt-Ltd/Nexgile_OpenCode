/**
 * DSI-1 on PostgreSQL: a spec's API contracts approved with its Design phase.
 *
 * - The approval writes an `approval` version of each contract, locks them, and says how many breaking changes each has
 *   against its last approved version: also where two people approve, and where the first approval was withdrawn.
 * - A contract that changed, came or went since the approver looked at it is 409 `stale_revision`; pending suggestions
 *   and open comments of a contract count; reopening unlocks, and the next approval compares with the one before.
 * - The policy `requireBreakingChangeReasons`: 409 without a reason for each, stored with one; the reasons in the history.
 * - While the phase is approved no contract is added, renamed, replaced or deleted.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ContractComparisonResult, SpecApprovals, SpecContract, SpecPhaseApprovalResult } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closeSpecsContracts } from '../runner.ts'
import { contractsWorld, ordersApi, type ContractsWorld } from './world.ts'

setDefaultTimeout(60_000)

let x: ContractsWorld

beforeAll(async () => {
  x = await contractsWorld('cap')
}, 120_000)
afterAll(async () => {
  closeSpecsContracts()
  await x?.close()
}, 60_000)
// 30 approvals a minute a person
beforeEach(() => {
  x.w.clock.now += 61_000
})

const code = (res: { status: number; body: any }) => `${res.status} ${res.body?.error?.code ?? ''}`.trim()
const ok = <T>(res: { status: number; body: T }, status = 200): T => {
  expect({ status: res.status, error: res.status === status ? null : res.body }).toEqual({ status, error: null })
  return res.body
}

/** A design-first spec, so that Design is the current phase at once. */
async function aDesignFirstSpec(name: string) {
  const spec = await x.aSpec(name)
  await x.w.t.admin`update specs set workflow = jsonb_set(workflow, '{flow}', '"design-first"') where id = ${spec.specId}`
  return spec
}
const add = async (specId: string, name: string, text: string) => SpecContract.parse(ok(await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name, text }), 201))
const replace = async (id: string, text: string) => {
  const { revision } = (await x.call(x.owner, 'GET', `/documents/${id}`)).body
  return ok(await x.call(x.owner, 'PUT', `/contracts/${id}/text`, { text, revision })).revision as number
}
const approvals = async (specId: string) => SpecApprovals.parse(ok(await x.call(x.owner, 'GET', `/specs/${specId}/approvals`)))
const designOf = async (specId: string) => (await approvals(specId)).phases.find((p) => p.phase === 'design')!
/** What the web app sends: the design document's and each contract's revision as shown. */
const approve = async (specId: string, opts: { who?: Person; reasons?: Record<string, Array<{ changeIds: string[]; reason: string }>>; body?: Record<string, unknown> } = {}) => {
  const design = await designOf(specId)
  const contracts = design.contracts?.map((c) => ({ documentId: c.documentId, revision: c.revision, ...(opts.reasons?.[c.name] ? { reasons: opts.reasons[c.name] } : {}) }))
  return x.call(opts.who ?? x.owner, 'POST', `/specs/${specId}/phases/design/approve`, { revision: design.revision, ...(contracts ? { contracts } : {}), ...opts.body })
}
const reopen = async (specId: string) => ok(await x.call(x.owner, 'POST', `/specs/${specId}/phases/design/reopen`, { reason: 'More to do' }))
const policy = async (specId: string, body: Record<string, unknown>) => ok(await x.call(x.owner, 'PATCH', `/specs/${specId}/approval-policy`, body))
const compared = async (id: string) => ContractComparisonResult.parse(ok(await x.call(x.owner, 'GET', `/contracts/${id}/compare?base=approved`)))

/** Without the second route and without the price: two changes that break a client. */
const smaller = () => ordersApi().replace(/  \/orders\/\{id\}:[\s\S]*?(?=components:)/, '').replace('        price: { type: number }\n', '')

describe('approving the Design phase', () => {
  test('a spec without a contract answers and stores what it did before', async () => {
    const { specId } = await aDesignFirstSpec('No contract')
    expect(await designOf(specId)).not.toHaveProperty('contracts')
    const result = SpecPhaseApprovalResult.parse(ok(await approve(specId)))
    expect(result.approval).not.toHaveProperty('contracts')
    const [row] = (await x.w.t.admin`select contracts from spec_phase_approvals where spec_id = ${specId}`) as Array<{ contracts: unknown }>
    expect(row!.contracts).toBeNull()
  })

  test('approves and locks its contracts; after a reopen the next approval says "2 breaking changes"', async () => {
    const { specId } = await aDesignFirstSpec('Two breaking')
    const api = await add(specId, 'orders.yaml', ordersApi())
    const other = await add(specId, 'other.yaml', ordersApi())
    const first = SpecPhaseApprovalResult.parse(ok(await approve(specId)))
    expect(first.approved).toBe(true)
    expect(first.approval!.contracts!.map((c) => [c.name, c.state, c.breaking, c.baseVersionId])).toEqual(expect.arrayContaining([['orders.yaml', 'never_approved', 0, null], ['other.yaml', 'never_approved', 0, null]]))
    const list = ok(await x.call(x.owner, 'GET', `/specs/${specId}/contracts`))
    expect(list.mayEdit).toBe(false)
    expect(list.items.map((c: SpecContract) => [c.lock, c.approved?.revision])).toEqual([['approved', 1], ['approved', 1]])

    // nothing of them changes while the phase is approved, except the file one is compared with
    for (const [method, path, body] of [
      ['POST', `/specs/${specId}/contracts`, { name: 'late.yaml' }],
      ['PATCH', `/contracts/${api.id}`, { name: 'late.yaml' }],
      ['PUT', `/contracts/${api.id}/text`, { text: 'a: 1', revision: 1 }],
      ['DELETE', `/contracts/${api.id}`],
    ] as const) expect({ path, method, answer: code(await x.call(x.owner, method, path, body)) }).toEqual({ path, method, answer: '409 document_locked' })
    ok(await x.call(x.editor, 'PATCH', `/contracts/${api.id}`, { repository: { repositoryId: x.repositoryId, path: 'a.yaml' } }))

    await reopen(specId)
    expect((ok(await x.call(x.owner, 'GET', `/specs/${specId}/contracts`)) as { mayEdit: boolean }).mayEdit).toBe(true)
    const revision = await replace(api.id, smaller())
    const seen = await compared(api.id)
    expect({ breaking: seen.breaking, kind: seen.base!.kind, version: seen.base!.versionId }).toEqual({ breaking: 2, kind: 'approved', version: first.approval!.contracts!.find((c) => c.name === 'orders.yaml')!.versionId })
    const second = SpecPhaseApprovalResult.parse(ok(await approve(specId)))
    const taken = second.approval!.contracts!.find((c) => c.name === 'orders.yaml')!
    expect(taken).toEqual(expect.objectContaining({ state: 'compared', breaking: 2, revision, reasons: [] }))
    expect(second.approval!.contracts!.find((c) => c.documentId === other.id)).toEqual(expect.objectContaining({ breaking: 0, notes: 0 }))
    const versions = ok(await x.call(x.owner, 'GET', `/documents/${api.id}/versions`)).items as Array<{ id: string; kind: string }>
    expect(versions.filter((v) => v.kind === 'approval').map((v) => v.id)).toContain(taken.versionId)
    // the audit log counts them and names no text
    const [audit] = (await x.w.t.admin`select data from spec_activity where spec_id = ${specId} and verb = 'specs.phase.approval_added' order by id desc limit 1`) as Array<{ data: Record<string, unknown> }>
    expect(audit!.data).toEqual(expect.objectContaining({ contracts: 2, breaking_changes: 2, reasons: 0 }))
  })

  test('a contract deleted before the phase was approved again does not come back while it is; what it was approved with is kept', async () => {
    const { specId } = await aDesignFirstSpec('Back after the approval')
    const api = await add(specId, 'orders.yaml', ordersApi())
    const first = SpecPhaseApprovalResult.parse(ok(await approve(specId)))
    await reopen(specId)
    expect((await x.call(x.owner, 'DELETE', `/contracts/${api.id}`)).status).toBe(204)
    ok(await approve(specId))
    const restore = () => x.call(x.owner, 'POST', `/spec-projects/${x.projectId}/deleted-documents/${api.id}/restore`)
    expect(code(await restore())).toBe('409 document_locked')
    await reopen(specId)
    ok(await restore())
    expect((await compared(api.id)).base).toMatchObject({ kind: 'approved', versionId: first.approval!.contracts![0]!.versionId })
  })

  test('two approvers both see the changes against the version approved before, not against each other', async () => {
    const { specId } = await aDesignFirstSpec('Two people')
    const api = await add(specId, 'orders.yaml', ordersApi())
    ok(await approve(specId))
    await reopen(specId)
    await replace(api.id, smaller())
    await policy(specId, { required: 2, approverRoles: ['owner', 'admin', 'editor'] })
    const one = SpecPhaseApprovalResult.parse(ok(await approve(specId)))
    expect({ approved: one.approved, breaking: one.approval!.contracts![0]!.breaking }).toEqual({ approved: false, breaking: 2 })
    expect((await compared(api.id)).breaking).toBe(2)
    const two = SpecPhaseApprovalResult.parse(ok(await approve(specId, { who: x.editor })))
    expect({ approved: two.approved, breaking: two.approval!.contracts![0]!.breaking }).toEqual({ approved: true, breaking: 2 })
    expect((await compared(api.id)).breaking).toBe(0)
  })

  test('Finish approval takes the contracts of the last approval, and asks again when one changed after it', async () => {
    const { specId } = await aDesignFirstSpec('Finish')
    const api = await add(specId, 'orders.yaml', ordersApi())
    await policy(specId, { required: 2, approverRoles: ['owner', 'admin', 'editor'] })
    ok(await approve(specId))
    await policy(specId, { required: 1 })
    const revision = await replace(api.id, smaller())
    const refused = await x.call(x.owner, 'POST', `/specs/${specId}/phases/design/finish`)
    expect({ answer: code(refused), details: refused.body.error.details }).toEqual({ answer: '409 stale_revision', details: { documentId: api.id, name: 'orders.yaml', revision } })
    await replace(api.id, ordersApi())
    expect(code(await x.call(x.owner, 'POST', `/specs/${specId}/phases/design/finish`))).toBe('409 stale_revision')
    ok(await x.call(x.owner, 'POST', `/specs/${specId}/phases/design/approvals/withdraw`))
    expect(SpecPhaseApprovalResult.parse(ok(await approve(specId))).approved).toBe(true)
    expect(ok(await x.call(x.owner, 'GET', `/specs/${specId}/contracts`)).items[0].lock).toBe('approved')
  })

  test('a contract that changed, came or went since the approver looked is said, and nothing is approved', async () => {
    const { specId } = await aDesignFirstSpec('Stale')
    const api = await add(specId, 'orders.yaml', ordersApi())
    const design = await designOf(specId)
    const seen = { revision: design.revision, contracts: design.contracts!.map((c) => ({ documentId: c.documentId, revision: c.revision })) }
    const send = () => x.call(x.owner, 'POST', `/specs/${specId}/phases/design/approve`, seen)
    const revision = await replace(api.id, smaller())
    const changed = await send()
    expect({ answer: code(changed), details: changed.body.error.details }).toEqual({ answer: '409 stale_revision', details: { documentId: api.id, name: 'orders.yaml', revision } })
    seen.contracts[0]!.revision = revision
    const late = await add(specId, 'late.yaml', ordersApi())
    expect((await send()).body.error.details.documentId).toBe(late.id)
    ok(await x.call(x.owner, 'DELETE', `/contracts/${late.id}`), 204)
    ok(await x.call(x.owner, 'DELETE', `/contracts/${api.id}`), 204)
    expect((await send()).body.error.details.documentId).toBe(api.id)
    expect((await approvals(specId)).history.approvals).toEqual([])
    // a program that sends no contracts approves what is there
    expect(SpecPhaseApprovalResult.parse(ok(await x.call(x.owner, 'POST', `/specs/${specId}/phases/design/approve`, { revision: seen.revision }))).approved).toBe(true)
  })

  test("a contract's open comments and pending suggestions count as the document's do", async () => {
    const { specId } = await aDesignFirstSpec('Blocked')
    const api = await add(specId, 'orders.yaml', ordersApi())
    await policy(specId, { blockOnOpenComments: true })
    ok(await x.call(x.editor, 'POST', `/documents/${api.id}/comment-threads`, { anchor: { type: 'quote', quote: { exact: 'title: Orders', prefix: '', suffix: '' } }, body: 'Which orders?' }), 201)
    const design = await designOf(specId)
    expect({ own: design.openComments, contract: design.contracts![0]!.openComments }).toEqual({ own: 0, contract: 1 })
    expect(code(await approve(specId))).toBe('409 open_comments')
    await policy(specId, { blockOnOpenComments: false })
    ok(await approve(specId))
  })

  test('with approval steps (SGN-1), a contract that changed, came or went asks the earlier step again', async () => {
    const { specId } = await aDesignFirstSpec('Steps')
    const api = await add(specId, 'orders.yaml', ordersApi())
    const step = (id: string, order: number, approverRoles: string[]) => ({ id, name: id === 'editors' ? 'Editors' : 'Owners', order, approverRoles, approvers: [], required: 1 })
    await policy(specId, { steps: [step('editors', 1, ['editor']), step('owners', 2, ['owner'])] })
    const editors = async () => {
      const design = await designOf(specId)
      return { count: design.steps!.find((s) => s.id === 'editors')!.count, outdated: design.approvals.map((a) => a.outdated === true) }
    }
    const first = SpecPhaseApprovalResult.parse(ok(await approve(specId, { who: x.editor })))
    expect({ approved: first.approved, step: first.approval!.step!.id, contracts: first.approval!.contracts!.length }).toEqual({ approved: false, step: 'editors', contracts: 1 })
    expect(await editors()).toEqual({ count: 1, outdated: [false] })

    // changed: the owners' step waits for the editors again; back at the same text it counts again
    await replace(api.id, smaller())
    expect(await editors()).toEqual({ count: 0, outdated: [true] })
    expect(code(await approve(specId))).toBe('409 step_not_open')
    await replace(api.id, ordersApi())
    expect(await editors()).toEqual({ count: 1, outdated: [false] })
    // one came, and went
    const other = await add(specId, 'other.yaml', ordersApi())
    expect(await editors()).toEqual({ count: 0, outdated: [true] })
    ok(await x.call(x.owner, 'DELETE', `/contracts/${other.id}`), 204)
    expect(await editors()).toEqual({ count: 1, outdated: [false] })
    // the one approved went
    ok(await x.call(x.owner, 'DELETE', `/contracts/${api.id}`), 204)
    expect(await editors()).toEqual({ count: 0, outdated: [true] })

    ok(await approve(specId, { who: x.editor }))
    expect(SpecPhaseApprovalResult.parse(ok(await approve(specId))).approved).toBe(true)
  })
})

describe('a reason for each breaking change', () => {
  test('is asked for by the policy, stored, and shown in the history', async () => {
    const { specId } = await aDesignFirstSpec('Reasons')
    const api = await add(specId, 'orders.yaml', ordersApi())
    await policy(specId, { requireBreakingChangeReasons: true })
    // the first approval breaks nothing
    ok(await approve(specId))
    await reopen(specId)
    await replace(api.id, smaller())
    const ids = (await compared(api.id)).changes.filter((c) => c.breaking).map((c) => c.id)
    expect(ids).toHaveLength(2)

    const none = await approve(specId)
    expect({ answer: code(none), details: none.body.error.details }).toEqual({ answer: '409 conflict', details: { reason: 'breaking_change_reasons_missing', contracts: [{ documentId: api.id, name: 'orders.yaml', changeIds: ids }] } })
    // also for a program that sends no contracts
    expect(code(await approve(specId, { body: { contracts: undefined } }))).toBe('409 conflict')
    const one = await approve(specId, { reasons: { 'orders.yaml': [{ changeIds: [ids[0]!], reason: 'Nobody uses it' }] } })
    expect(one.body.error.details.contracts[0].changeIds).toEqual([ids[1]])
    for (const reason of ['', '  ', 'x'.repeat(501)]) expect(code(await approve(specId, { reasons: { 'orders.yaml': [{ changeIds: ids, reason }] } }))).toBe('400 validation_failed')
    expect((await approvals(specId)).history.approvals).toHaveLength(1)

    const reasons = [{ changeIds: [ids[0]!], reason: 'Nobody uses it\nsince March 🧾' }, { changeIds: [ids[1]!, 'gone:0'], reason: ' v2 replaces it ' }]
    const done = SpecPhaseApprovalResult.parse(ok(await approve(specId, { reasons: { 'orders.yaml': reasons } })))
    const stored = done.approval!.contracts![0]!
    expect(stored.reasons.map((r) => [r.reason, r.count, r.changes.length])).toEqual([['Nobody uses it\nsince March 🧾', 1, 1], ['v2 replaces it', 1, 1]])
    expect(stored.reasons[0]!.changes[0]).toContain('/orders')
    expect((await approvals(specId)).history.approvals[0]!.contracts).toEqual(done.approval!.contracts!)
  })

  test('a contract that cannot be compared asks for one reason, and does not hold an approval up without the policy', async () => {
    const { specId } = await aDesignFirstSpec('Cannot compare')
    const api = await add(specId, 'orders.yaml', ordersApi())
    ok(await approve(specId))
    await reopen(specId)
    await replace(api.id, 'openapi: [')
    await policy(specId, { requireBreakingChangeReasons: true })
    const refused = await approve(specId)
    expect(refused.body.error.details.contracts[0].changeIds).toEqual(['not-compared'])
    const done = SpecPhaseApprovalResult.parse(ok(await approve(specId, { reasons: { 'orders.yaml': [{ changeIds: ['not-compared'], reason: 'A draft' }] } })))
    expect(done.approval!.contracts![0]).toEqual(expect.objectContaining({ state: 'unreadable', breaking: 0, reasons: [expect.objectContaining({ reason: 'A draft', count: 1 })] }))
    await reopen(specId)
    await policy(specId, { requireBreakingChangeReasons: false })
    expect(SpecPhaseApprovalResult.parse(ok(await approve(specId))).approval!.contracts![0]!.state).toBe('base_unreadable')
  })
})
