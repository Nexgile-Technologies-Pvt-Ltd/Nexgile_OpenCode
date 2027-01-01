/**
 * The API contracts approved with the Design phase (DSI-1): the step that names them, the Approve dialog's "2 breaking
 * changes" and what a reason is asked for, the reasons as they are sent, the history with the reasons given, the
 * policy's words, what a reopen makes editable again and the refusals. A spec without a contract is as it was.
 */
import { describe, expect, test } from 'bun:test'
import { CONTRACT_NOT_COMPARED, DEFAULT_APPROVAL_POLICY, SpecApprovals, type ApprovedContract, type ContractChangeJson, type ContractComparisonResult, type SpecPhaseApproval, type SpecPhaseStatus } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { policyChanges } from '../ApprovalPolicyDialog'
import { ApprovalsHistory, PolicySummary } from '../ApprovalsPanel'
import { approveContracts, missingReasons, otherContract, reasonAsks, type ContractComparisonState, type Reasons } from '../contracts-model'
import { ContractsToApprove } from '../ContractsToApprove'
import { approvalProblem, historyOf, stepsOf, type NameWords } from '../model'
import { draftOf, policyOfDraft } from '../policy-draft'
import { PolicyFields } from '../PolicyFields'
import { contractsReopened } from '../ReopenDialog'
import { WorkflowBar } from '../WorkflowBar'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
/** The words around a name, as the pages give them. */
const WORDS: NameWords = { someone: 'Someone', guest: (name, domain) => `${name} (guest, ${domain})`, deputy: (name, person) => `${name} for ${person}` }
const AT = '2026-12-02T10:00:00.000Z'
const ORDERS = id(1)
const STOCK = id(2)
const contract = (documentId: string, name: string, extra: Partial<NonNullable<SpecPhaseStatus['contracts']>[number]> = {}) => ({ documentId, name, revision: 4, pendingSuggestions: 0, openComments: 0, ...extra })
const CONTRACTS = [contract(ORDERS, 'orders.yaml'), contract(STOCK, 'stock.yaml', { revision: 2 })]

const change = (n: number, breaking = true): ContractChangeJson => ({ id: `c${n}`, rule: 'route-removed', breaking, routes: [`GET /r${n}`], routeCount: 1, where: { part: 'route' }, trail: '', place: '', message: `Change ${n}`, messageKey: 'not_a_key', values: {}, beforeLine: n, afterLine: null })
const result = (extra: Partial<ContractComparisonResult> = {}): ContractComparisonResult => {
  const changes = extra.changes ?? []
  return { documentId: ORDERS, revision: 5, base: null, state: 'compared', breaking: changes.filter((c) => c.breaking).length, notes: changes.filter((c) => !c.breaking).length, changes, omitted: 0, complete: true, routes: { before: 1, after: 1, added: [] }, callers: null, plan: null, ...extra }
}
const ready = (extra: Partial<ContractComparisonResult> = {}): ContractComparisonState => ({ status: 'ready', result: result(extra) })
const TWO = ready({ changes: [change(1), change(2), change(3, false)] })

function phase(p: SpecPhaseStatus['phase'], extra: Partial<SpecPhaseStatus> = {}): SpecPhaseStatus {
  return { phase: p, state: 'waiting', approvedAt: null, documentId: id(300), approvals: [], reviewRequests: [], mayApprove: false, mayReopen: false, approvedByMe: false, mayFinish: false, revision: 3, pendingSuggestions: 0, openComments: 0, ...extra }
}
function approvals(extra: Partial<SpecApprovals> = {}): SpecApprovals {
  return SpecApprovals.parse({
    specId: id(9),
    gated: true,
    policy: { ...DEFAULT_APPROVAL_POLICY },
    workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: { requirements: { approvedAt: AT } }, updatedAt: AT },
    currentPhase: 'design',
    phases: [phase('requirements', { state: 'approved', approvedAt: AT }), phase('design', { state: 'current', contracts: CONTRACTS }), phase('tasks')],
    mayManagePolicy: false,
    mayRequestReview: false,
    approverCount: 1,
    approvers: [{ userId: id(11), displayName: 'Ann Owner' }],
    history: { approvals: [], reopens: [], reviewRequests: [] },
    rehearsal: null,
    ...extra,
  })
}
const bar = (value: SpecApprovals) => render(<WorkflowBar approvals={value} hrefOf={(p) => `/${p}`} formatDate={(d) => d} onAction={() => undefined} onManagePolicy={() => undefined} />)

describe('the step', () => {
  test('the Design step says that 2 API contracts go with it, the others nothing; nor a spec without one', () => {
    const html = bar(approvals())
    expect(html.match(/data-step-contracts/g)).toHaveLength(1)
    expect(html).toContain('data-step-contracts="2"')
    expect(textOf(html)).toContain(en('specs.contracts.approval.with', { count: 2 }))
    expect(bar(approvals({ phases: [phase('requirements'), phase('design'), phase('tasks')] }))).not.toContain('contract')
  })

  test('beside a document with one bar the step leads to each contract, and the last step to the plan', () => {
    const html = render(<WorkflowBar approvals={approvals()} hrefOf={(p) => `/${p}`} contractHref={(id) => `/c/${id}`} plan={{ href: '/plan', current: false }} formatDate={(d) => d} onAction={() => undefined} isInMenu />)
    const links = [...html.matchAll(/<a[^>]*href="([^"]+)"/g)].map((match) => match[1])
    expect(links).toEqual([...CONTRACTS.map(({ documentId }) => `/c/${documentId}`), '/plan'])
    for (const { name } of CONTRACTS) expect(html).toContain(`data-contract-tab="${name}"`)
  })

  test('a reopen names the contracts that can be edited again: with Design, or with a phase before it', () => {
    const steps = stepsOf(approvals({ currentPhase: 'tasks', phases: [phase('requirements', { state: 'approved', approvedAt: AT }), phase('design', { state: 'approved', approvedAt: AT, contracts: CONTRACTS }), phase('tasks', { state: 'current' })] }), WORDS)
    expect(steps.map((step) => contractsReopened(steps, step))).toEqual([2, 2, 0])
    // Design is not approved yet: a reopen of Requirements leaves the contracts as they are
    const early = stepsOf(approvals(), WORDS)
    expect(contractsReopened(early, early[0]!)).toBe(0)
  })
})

describe('what a reason is asked for', () => {
  test('each breaking change; one more when not all are known; nothing at the first approval or while it is compared', () => {
    const ids = (state: ContractComparisonState) => reasonAsks(state).map((ask) => ask.id)
    expect(ids(TWO)).toEqual(['c1', 'c2'])
    expect(ids(ready())).toEqual([])
    expect(ids(ready({ state: 'never_approved' }))).toEqual([])
    expect(ids({ status: 'loading' })).toEqual([])
    expect(ids({ status: 'failed' })).toEqual([CONTRACT_NOT_COMPARED])
    expect(ids(ready({ changes: [change(1)], complete: false }))).toEqual(['c1', CONTRACT_NOT_COMPARED])
    expect(ids(ready({ changes: [change(1)], breaking: 600 }))).toEqual(['c1', CONTRACT_NOT_COMPARED])
    for (const state of ['base_unreadable', 'unreadable', 'other_format'] as const) expect(ids(ready({ state }))).toEqual([CONTRACT_NOT_COMPARED])
  })

  test('only words are a reason', () => {
    expect(missingReasons(reasonAsks(TWO), undefined)).toHaveLength(2)
    expect(missingReasons(reasonAsks(TWO), { c1: ' \n', c2: 'Nobody calls it' }).map((ask) => ask.id)).toEqual(['c1'])
  })

  test('sent: the revision that was compared, each reason once with its changes, and none where the policy asks for none', () => {
    const states = { [ORDERS]: TWO, [STOCK]: { status: 'failed' } as const }
    const reasons: Reasons = { [ORDERS]: { c1: ' No client uses it ', c2: 'No client uses it', gone: 'a change that is not there any more' }, [STOCK]: { [CONTRACT_NOT_COMPARED]: 'Too large to compare' } }
    expect(approveContracts(CONTRACTS, states, reasons, true)).toEqual([
      { documentId: ORDERS, revision: 5, reasons: [{ changeIds: ['c1', 'c2'], reason: 'No client uses it' }] },
      { documentId: STOCK, revision: 2, reasons: [{ changeIds: [CONTRACT_NOT_COMPARED], reason: 'Too large to compare' }] },
    ])
    expect(approveContracts(CONTRACTS, states, reasons, false)).toEqual([{ documentId: ORDERS, revision: 5 }, { documentId: STOCK, revision: 2 }])
    expect(approveContracts(CONTRACTS, {}, {}, true)).toEqual([{ documentId: ORDERS, revision: 4 }, { documentId: STOCK, revision: 2 }])
  })
  test('#2503: the contract that changed, came or went since the dialog opened, by its name', () => {
    const [orders, stock] = CONTRACTS as [(typeof CONTRACTS)[number], (typeof CONTRACTS)[number]]
    expect(otherContract(CONTRACTS, [stock, orders])).toBeNull()
    expect(otherContract(CONTRACTS, [orders, { ...stock, revision: 3 }])).toBe(stock.name)
    expect(otherContract([orders], CONTRACTS)).toBe(stock.name)
    expect(otherContract(CONTRACTS, [orders])).toBe(stock.name)
    expect(otherContract([], [])).toBeNull()
  })
})

describe('the Approve dialog', () => {
  const dialog = (states: Record<string, ContractComparisonState>, extra: Partial<Parameters<typeof ContractsToApprove>[0]> = {}) =>
    render(<ContractsToApprove contracts={CONTRACTS} states={states} policy={{ ...DEFAULT_APPROVAL_POLICY }} reasons={{}} touched={false} busy={false} onReasons={() => undefined} {...extra} />)

  test('"2 breaking changes" on the contract that has them, and no field for a reason unless the policy asks', () => {
    const html = dialog({ [ORDERS]: TWO, [STOCK]: ready() })
    const text = textOf(html)
    expect(text).toContain('orders.yaml · 2 breaking changes')
    expect(html).toContain('data-breaking="2"')
    expect(text).toContain('Change 1')
    expect(text).not.toContain('Change 3')
    expect(html).not.toContain('<textarea')
    expect(textOf(dialog({}))).toContain(en('specs.contracts.approval.comparing'))
    expect(textOf(dialog({ [ORDERS]: { status: 'failed' } }))).toContain(en('specs.contracts.approval.notCompared'))
  })

  // found in #1111: a design was approved again with a contract that nobody had brought up to date
  test('a contract that nobody touched since its last approval says so, and one that changed does not', () => {
    const base = (revision: number) => ({ kind: 'approved' as const, versionId: id(7), versionKind: null, versionName: null, revision, at: AT, repository: null, release: null })
    const words = en('specs.contracts.approval.unchanged')
    expect(textOf(dialog({ [ORDERS]: ready({ base: base(5) }), [STOCK]: ready({ base: base(4) }) }))).toContain(`orders.yaml · ${words}`)
    const changed = textOf(dialog({ [ORDERS]: ready({ base: base(4) }), [STOCK]: ready({ base: { ...base(5), kind: 'version' } }) }))
    expect(changed).not.toContain(words)
    expect(changed).toContain(en('specs.contracts.approval.noBreaking'))
  })

  test('with the policy: a named field for each, the missing ones said after Approve, one reason for all', () => {
    const policy = { ...DEFAULT_APPROVAL_POLICY, requireBreakingChangeReasons: true }
    const states = { [ORDERS]: TWO, [STOCK]: ready({ state: 'never_approved' }) }
    const before = dialog(states, { policy })
    expect(before.match(/<textarea/g)).toHaveLength(2)
    expect(before).not.toContain('aria-invalid')
    const after = dialog(states, { policy, touched: true, reasons: { [ORDERS]: { c1: 'Nobody calls it' } } })
    expect(after.match(/aria-invalid="true"/g)).toHaveLength(1)
    expect(textOf(after)).toContain(en('specs.contracts.approval.reasonRequired'))
    expect(after).toContain('data-approve-reason-all')
    expect(dialog(states, { policy, touched: true, reasons: { [ORDERS]: { c1: 'a', c2: 'b' } } })).not.toContain('aria-invalid')
  })

  test('suggestions and comments of a contract count as those of the document do', () => {
    const html = render(<ContractsToApprove contracts={[contract(ORDERS, 'orders.yaml', { pendingSuggestions: 2, openComments: 1 })]} states={{ [ORDERS]: ready() }} policy={{ ...DEFAULT_APPROVAL_POLICY, blockOnPendingSuggestions: true, blockOnOpenComments: false }} reasons={{}} touched={false} busy={false} onReasons={() => undefined} />)
    expect(textOf(html)).toContain('2 pending suggestions Decide these before approving.')
    expect(textOf(html)).toContain('1 open comment thread')
  })

  test('twenty changes at once, and the rest is said when a reason is missing there', () => {
    const html = dialog({ [ORDERS]: ready({ changes: Array.from({ length: 25 }, (_, n) => change(n + 1)) }) }, { policy: { ...DEFAULT_APPROVAL_POLICY, requireBreakingChangeReasons: true }, touched: true })
    expect(html.match(/<textarea/g)).toHaveLength(20)
    expect(textOf(html)).toContain(en('specs.contracts.approval.reasonsLeft', { count: 25 }))
  })
})

describe('the policy, the history and the refusals', () => {
  test('the policy that asks for reasons says so, and only then; Save sends it when it changed', () => {
    const words = en('specs.contracts.approval.policySummary')
    expect(textOf(render(<PolicySummary policy={{ ...DEFAULT_APPROVAL_POLICY, requireBreakingChangeReasons: true }} />))).toContain(words)
    expect(textOf(render(<PolicySummary policy={{ ...DEFAULT_APPROVAL_POLICY }} />))).not.toContain(words)
    expect(policyChanges({ ...DEFAULT_APPROVAL_POLICY }, { ...DEFAULT_APPROVAL_POLICY, requireBreakingChangeReasons: true })).toEqual({ requireBreakingChangeReasons: true })
    expect(policyChanges({ ...DEFAULT_APPROVAL_POLICY }, { ...DEFAULT_APPROVAL_POLICY })).toEqual({})
  })

  test('the form keeps the rule, and shows it only where it can matter', () => {
    const asks = { ...DEFAULT_APPROVAL_POLICY, requireBreakingChangeReasons: true }
    expect(policyOfDraft(draftOf(asks))).toEqual(asks)
    expect(policyOfDraft(draftOf({ ...DEFAULT_APPROVAL_POLICY }))).not.toHaveProperty('requireBreakingChangeReasons')
    expect(policyChanges(asks, policyOfDraft({ ...draftOf(asks), requireBreakingChangeReasons: false }))).toEqual({ requireBreakingChangeReasons: false })
    const fields = (contracts: boolean) => render(<PolicyFields draft={draftOf(asks)} onChange={() => undefined} candidates={[]} phases={['requirements', 'design', 'tasks']} short={[]} stepsAllowed peopleHint="" contracts={contracts} />)
    expect(fields(true)).toContain('data-policy-block="breaking-changes"')
    expect(textOf(fields(true))).toContain(en('specs.contracts.approval.policy'))
    expect(fields(false)).not.toContain('breaking-changes')
  })

  test('an approval lists its contracts with the reasons and the changes each is for', () => {
    const taken: ApprovedContract = { documentId: ORDERS, name: 'orders.yaml', versionId: id(20), revision: 5, baseVersionId: id(19), state: 'compared', breaking: 12, notes: 0, reasons: [{ reason: 'No client uses <b>it</b>', count: 12, changes: ['GET /old was taken away'] }] }
    const approval: SpecPhaseApproval = { id: id(100), phase: 'design', userId: id(11), displayName: 'Ann Owner', source: 'person', versionId: id(200), revision: 3, note: null, createdAt: AT, withdrawnAt: null, withdrawnBy: null, withdrawReason: null, contracts: [taken, { ...taken, documentId: STOCK, name: 'stock.yaml', state: 'never_approved', baseVersionId: null, breaking: 0, reasons: [] }] }
    const value = approvals({ history: { approvals: [approval, { ...approval, id: id(101), phase: 'requirements', contracts: undefined }], reopens: [], reviewRequests: [] } })
    expect(historyOf(value, WORDS).map((entry) => entry.contracts?.length ?? 0).sort()).toEqual([0, 2])
    const html = render(<ApprovalsHistory approvals={value} now={Date.parse(AT)} />)
    const text = textOf(html)
    expect(html.match(/data-history-contract=/g)).toHaveLength(2)
    expect(text).toContain('orders.yaml · 12 breaking changes')
    expect(text).toContain('GET /old was taken away')
    expect(text).toContain(en('specs.contracts.approval.moreChanges', { count: 11 }))
    expect(text).toContain('No client uses <b>it</b>')
    expect(html).not.toContain('<b>it</b>')
    expect(text).toContain(en('specs.contracts.approval.first'))
  })

  test('a contract that changed since is named, a missing reason said; the document\'s own refusals are as they were', () => {
    expect(approvalProblem({ status: 409, code: 'stale_revision', details: { revision: 9, name: 'orders.yaml' } })).toEqual({ key: 'specs.contracts.approval.stale', values: { name: 'orders.yaml' }, contract: true })
    expect(approvalProblem({ status: 409, code: 'conflict', details: { reason: 'breaking_change_reasons_missing' } })).toEqual({ key: 'specs.contracts.approval.reasonsMissing', contract: true })
    expect(approvalProblem({ status: 409, code: 'stale_revision', details: { revision: 9 } })).toEqual({ key: 'specs.approvals.errors.staleRevision', revision: 9 })
  })
})
