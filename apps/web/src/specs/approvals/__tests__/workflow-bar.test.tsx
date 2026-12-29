/**
 * SPC-07's web views, rendered with `react-dom/server` and the real English strings: the workflow bar (steps in the
 * flow's order, Waiting, Waiting for approval, "1 of 2", In review, Approved by names on a date, the buttons the server
 * allows, a Quick spec's "no approval steps"), the Approve dialog's facts, the Approvals panel's history, the policy
 * dialog's changes and the sentences of the refusals (AC3, AC7, AC12, C12, C16, C17).
 */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_APPROVAL_POLICY, SpecApprovals, type SpecPhase, type SpecPhaseApproval, type SpecPhaseStatus } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { renderNew } from '../../__tests__/new-screens'
import { DOCUMENT_NAME_KEYS } from '../../phase'
import { ApprovalsHistory, PolicySummary } from '../ApprovalsPanel'
import { policyChanges } from '../ApprovalPolicyDialog'
import { ApproveSummary } from '../ApproveDialog'
import { leftInText, type TextLeft } from '../LeftInText'
import type { ChecksStatus, ShownFinding } from '../../checks/store'
import { approvalProblem, approveRevision, documentStateWords, headerPhaseWords, historyOf, isMyTurn, rehearsalOf, statusWords, stepsOf, stepWords, type NameWords, type StepView, withNobodyElse } from '../model'
import { alsoReopened, reopenBody } from '../ReopenDialog'
import { PlainSteps } from '../SpecSteps'
import { WorkflowBar } from '../WorkflowBar'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const SPEC = id(1)
const ANN = id(11)
const BEN = id(12)
/** The words around a name, as the pages give them. */
const WORDS: NameWords = { someone: 'Someone', guest: (name, domain) => `${name} (guest, ${domain})`, deputy: (name, person) => `${name} for ${person}` }
const AT = '2026-12-02T10:00:00.000Z'
const LATER = '2026-12-02T11:00:00.000Z'
const NOW = Date.parse('2026-12-02T12:00:00.000Z')

function approval(n: number, phase: SpecPhaseApproval['phase'], extra: Partial<SpecPhaseApproval> = {}): SpecPhaseApproval {
  return { id: id(100 + n), phase, userId: ANN, displayName: 'Ann Owner', source: 'person', versionId: id(200 + n), revision: 3, note: null, createdAt: AT, withdrawnAt: null, withdrawnBy: null, withdrawReason: null, ...extra }
}

function phase(p: SpecPhaseStatus['phase'], extra: Partial<SpecPhaseStatus> = {}): SpecPhaseStatus {
  return { phase: p, state: 'waiting', approvedAt: null, documentId: id(300), approvals: [], reviewRequests: [], mayApprove: false, mayReopen: false, approvedByMe: false, mayFinish: false, revision: 3, pendingSuggestions: 0, openComments: 0, ...extra }
}

function approvals(extra: Partial<SpecApprovals> = {}): SpecApprovals {
  const value: SpecApprovals = {
    specId: SPEC,
    gated: true,
    policy: { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner', 'admin'], approvers: [] },
    workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: {}, updatedAt: AT },
    currentPhase: 'requirements',
    phases: [phase('requirements', { state: 'current' }), phase('design'), phase('tasks')],
    mayManagePolicy: false,
    mayRequestReview: false,
    approverCount: 2,
    approvers: [
      { userId: ANN, displayName: 'Ann Owner' },
      { userId: BEN, displayName: 'Ben Admin' },
    ],
    history: { approvals: [], reopens: [], reviewRequests: [] },
    rehearsal: null,
    ...extra,
  }
  // the fixtures are what the API answers
  return SpecApprovals.parse(value)
}

const date = (iso: string) => new Date(iso).toLocaleDateString('en', { dateStyle: 'medium' })
const bar = (value: SpecApprovals, draw = render) => draw(<WorkflowBar approvals={value} hrefOf={(p) => `/o/acme/specs/NEX/s/demo/${p}`} formatDate={date} onAction={() => undefined} onManagePolicy={() => undefined} />)

describe('the workflow bar', () => {
  test('a viewer on a new Requirements-First spec: three steps in order, requirements waiting for approval, no buttons', () => {
    const html = bar(approvals())
    const text = textOf(html)
    expect(text).toContain('Requirements-First')
    expect(text).toContain('Waiting for requirements.md approval')
    expect([...html.matchAll(/data-workflow-phase="(\w+)" data-state="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(['requirements:current', 'design:waiting', 'tasks:waiting'])
    expect(html).not.toContain('data-step-action')
    expect(html).not.toContain('data-approval-policy-open')
    // each step links to its document and says its state to a screen reader
    expect(html).toContain('href="/o/acme/specs/NEX/s/demo/design"')
    expect(html).toMatch(/title="design.md"/)
    expect(text).toContain('Requirements waiting for approval')
    // an embed without a plan has the documents only
    expect(html).not.toContain('data-plan-tab-link')
    expect(text).toContain('Waits for the document before')
  })

  test('an owner: Approve and Request review on the current step, Reopen on an approved one, Approved by names on the date, Approval settings', () => {
    const value = approvals({
      mayManagePolicy: true,
      mayRequestReview: true,
      workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: { requirements: { approvedAt: LATER } }, updatedAt: LATER },
      currentPhase: 'design',
      phases: [
        phase('requirements', { state: 'approved', approvedAt: LATER, approvals: [approval(1, 'requirements'), approval(2, 'requirements', { userId: BEN, displayName: 'Ben Admin' })], mayReopen: true }),
        phase('design', { state: 'current', mayApprove: true, mayReopen: true }),
        phase('tasks'),
      ],
    })
    const html = bar(value)
    const text = textOf(html)
    expect(text).toContain(`Approved by Ann Owner, Ben Admin on ${date(LATER)}`)
    expect(text).toContain('Waiting for design.md approval')
    const actions = [...html.matchAll(/aria-label="([^"]+)"[^>]*data-step-action="(\w+)"/g)].map((m) => `${m[2]}:${m[1]}`)
    expect(actions).toEqual(['reopen:Reopen requirements.md', 'approve:Approve design.md', 'requestReview:Request review of design.md'])
    expect(html).toContain('data-approval-policy-open')
    // in a personal space nobody else is there to ask, nor to send it back to
    const mine = bar(withNobodyElse({ ...value, phases: value.phases.map((p) => ({ ...p, maySendBack: p.state === 'current' })) }))
    expect([...mine.matchAll(/data-step-action="(\w+)"/g)].map((m) => m[1])).toEqual(['reopen', 'approve'])
  })

  test('a document that still holds its template does not press for Approve and has nothing to review; nor does one with suggestions press for Approve', () => {
    const current = (extra: Partial<SpecPhaseStatus>) => approvals({ mayRequestReview: true, phases: [phase('requirements', { state: 'current', mayApprove: true, ...extra }), phase('design'), phase('tasks')] })
    const primary = (html: string) => /<button[^>]*class="[^"]*bg-accent-solid[^"]*"[^>]*data-step-action="approve"/.test(html)
    expect(primary(bar(current({})))).toBe(true)
    const starter = bar(current({ starter: true, revision: 1 }))
    // a team that needs no such document may still go past it
    expect([...starter.matchAll(/data-step-action="(\w+)"/g)].map((m) => m[1])).toEqual(['approve'])
    expect(primary(starter)).toBe(false)
    expect(starter).toMatch(/aria-label="Skip requirements.md"[^>]*data-step-action="approve"[^>]*>Skip</)
    expect(textOf(starter)).toContain('requirements.md is not written yet')
    expect(textOf(starter)).toContain('Not written yet')
    expect(textOf(starter)).not.toContain('Waiting for approval')
    expect(textOf(starter)).not.toContain('approvals')
    // one of two skipped it: whoever comes next sees that somebody did
    const skippedOnce = current({ starter: true, revision: 1, approvals: [approval(1, 'requirements')] })
    expect(textOf(bar({ ...skippedOnce, policy: { ...skippedOnce.policy, required: 2 } }))).toContain('Not written yet · 1 of 2 approvals')
    const waiting = bar(current({ pendingSuggestions: 3 }))
    expect(primary(waiting)).toBe(false)
    expect(textOf(waiting)).toContain('3 suggestions to review before approval')
    // the agent's draft of a new document is suggestions: they are what waits, not the writing
    const drafted = bar(current({ starter: true, revision: 1, pendingSuggestions: 3 }))
    expect(textOf(drafted)).toContain('3 suggestions to review before approval')
    expect(textOf(drafted)).not.toContain('ot written yet')
    // someone asked for a review before the template was put back: the people asked may answer
    const asked = bar(current({ starter: true, revision: 1, reviewRequests: [{ id: id(400), requestedBy: BEN, requestedByName: 'Ben Admin', requestedOf: [{ userId: ANN, displayName: 'Ann Owner' }], createdAt: AT, closedAt: null, phase: 'requirements' }] }))
    expect(asked).toContain('data-step-action="approve"')
    expect(textOf(asked)).toContain('In review')
    // whoever approved it all the same may take that back
    expect([...bar(current({ starter: true, mayApprove: false, approvedByMe: true })).matchAll(/data-step-action="(\w+)"/g)].map((m) => m[1])).toEqual(['withdraw'])
  })

  test('the step to write next leads to its document while another one is on the screen', () => {
    const value = approvals({ currentPhase: 'design', phases: [phase('requirements', { state: 'approved', approvedAt: LATER }), phase('design', { state: 'current', starter: true, revision: 1 }), phase('tasks')] })
    const on = (shown: SpecPhase | null) => render(<WorkflowBar approvals={value} hrefOf={(p) => `/${p}`} shown={shown} onAction={() => undefined} formatDate={date} />)
    expect(on('requirements')).toMatch(/<a[^>]*href="\/design"[^>]*data-step-open="">Go on to design.md</)
    expect(on('design')).not.toContain('data-step-open')
    // an embed does not say which document it shows
    expect(bar(value)).not.toContain('data-step-open')
  })

  test('with every phase approved the bar leads on to the work items; before, and on a Quick spec, it does not', () => {
    const at = { approvedAt: LATER }
    const all = approvals({ workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: { requirements: at, design: at, tasks: at }, updatedAt: LATER }, currentPhase: null, phases: (['requirements', 'design', 'tasks'] as const).map((p) => phase(p, { state: 'approved', approvedAt: LATER })) })
    const built = (value: SpecApprovals) => render(<WorkflowBar approvals={value} hrefOf={(p) => `/${p}`} buildHref="/o/acme/specs/NEX/items?specId=x" formatDate={date} onAction={() => undefined} />)
    expect(built(all)).toMatch(/<a[^>]*href="\/o\/acme\/specs\/NEX\/items\?specId=x"[^>]*data-build-open=""/)
    expect(textOf(built(all))).toContain('Open the work items')
    expect(built(approvals())).not.toContain('data-build-next')
    expect(built(approvals({ gated: false, currentPhase: null, phases: [], workflow: { version: 1, createdAt: AT, flow: 'quick', approvals: {}, updatedAt: AT } }))).not.toContain('data-build-next')
    // and how far that is: once every item is done nothing presses for more
    const withItems = (done: number, total: number) => render(<WorkflowBar approvals={all} hrefOf={(p) => `/${p}`} buildHref="/items" items={{ done, total }} onAction={() => undefined} formatDate={date} />)
    expect(textOf(withItems(0, 3))).toContain('Next, build it')
    expect(textOf(withItems(1, 3))).toContain('1 of 3 work items are done')
    expect(withItems(1, 3)).toMatch(/class="[^"]*bg-accent-solid[^"]*"[^>]*data-build-open/)
    expect(textOf(withItems(3, 3))).toContain('All 3 work items are done')
    expect(withItems(3, 3)).not.toMatch(/class="[^"]*bg-accent-solid[^"]*"[^>]*data-build-open/)
    expect(textOf(withItems(0, 0))).toContain('Next, build it')
    // without a list to lead to (an embed), nothing
    expect(bar(all)).not.toContain('data-build-next')
  })

  test('Build is the last step: the way to the plan, with the work items once every document is approved', () => {
    const plan = (current: boolean) => ({ href: '/plan', current })
    const show = (value: SpecApprovals, current: boolean) => render(<WorkflowBar approvals={value} hrefOf={(p) => `/${p}`} shown={current ? null : 'design'} plan={plan(current)} buildHref="/items" onAction={() => undefined} formatDate={date} />)
    const links = (html: string) => [...html.matchAll(/<a[^>]*data-(?:document|plan)-tab[^>]*>/g)].map((m) => `${/href="([^"]+)"/.exec(m[0])![1]}${m[0].includes('aria-current="page"') ? ' current' : ''}`)
    expect(links(show(approvals(), false))).toEqual(['/requirements', '/design current', '/tasks', '/plan'])
    expect(links(show(approvals(), true))).toEqual(['/requirements', '/design', '/tasks', '/plan current'])
    expect(textOf(show(approvals(), false))).toContain('4 Build Its stories and tasks, and who builds them')
    const at = { approvedAt: LATER }
    const all = approvals({ workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: { requirements: at, design: at, tasks: at }, updatedAt: LATER }, currentPhase: null, phases: (['requirements', 'design', 'tasks'] as const).map((p) => phase(p, { state: 'approved', approvedAt: LATER })) })
    expect(links(show(all, true))).toEqual(['/requirements', '/design', '/tasks', '/plan current'])
    expect(show(all, true)).toMatch(/href="\/items"[^>]*data-build-open/)
  })

  test('the same steps without the approvals: what the spec says is approved, and no words that nobody read yet', () => {
    const steps = render(<PlainSteps kinds={['requirements', 'design', 'tasks']} approved={{ requirements: { approvedAt: AT } }} shown="design" hrefOf={(p) => `/${p}`} fileOf={(p) => `${p}.md`} plan={{ href: '/plan', current: false }} />)
    expect(textOf(steps)).toBe('Requirements approved 2 Design 3 Tasks 4 Build Its stories and tasks, and who builds them')
    expect(steps).toMatch(/href="\/design"[^>]*aria-current="page"[^>]*data-document-tab="design"/)
    expect(steps).not.toContain('data-workflow-phase')
    // a spec whose documents this person may not see has no steps, and one without tasks.md no plan
    expect(render(<PlainSteps kinds={[]} hrefOf={String} fileOf={String} plan={{ href: '/plan', current: false }} />)).toBe('')
    expect(render(<PlainSteps kinds={['design']} hrefOf={String} fileOf={String} />)).not.toContain('data-plan-tab-link')
    // a Quick spec shows them in the bar
    const quick = approvals({ gated: false, currentPhase: null, phases: [], workflow: { version: 1, createdAt: AT, flow: 'quick', approvals: {}, updatedAt: AT } })
    expect(render(<WorkflowBar approvals={quick} hrefOf={(p) => `/${p}`} without={<p>the steps</p>} onAction={() => undefined} formatDate={date} />)).toContain('the steps')
  })

  test('required 2: "1 of 2 approvals", the approver sees Withdraw instead of Approve; after the approver is removed, "0 of 2" (AC3, AC12, C16)', () => {
    const policy = { ...DEFAULT_APPROVAL_POLICY, required: 2 }
    const mine = approvals({ policy, phases: [phase('requirements', { state: 'current', approvedByMe: true, approvals: [approval(1, 'requirements')] }), phase('design'), phase('tasks')] })
    const html = bar(mine)
    expect(textOf(html)).toContain('1 of 2 approvals')
    expect(html).toContain('data-count="1"')
    expect([...html.matchAll(/data-step-action="(\w+)"/g)].map((m) => m[1])).toEqual(['withdraw'])
    const other = approvals({ policy, phases: [phase('requirements', { state: 'current', mayApprove: true, approvals: [approval(1, 'requirements')] }), phase('design'), phase('tasks')] })
    expect([...bar(other).matchAll(/data-step-action="(\w+)"/g)].map((m) => m[1])).toEqual(['approve'])
    const removed = approvals({ policy, phases: [phase('requirements', { state: 'current', mayApprove: true }), phase('design'), phase('tasks')] })
    expect(textOf(bar(removed))).toContain('0 of 2 approvals')
  })

  test('required lowered to the open approvals: Finish approval for an approver (C17)', () => {
    const value = approvals({ phases: [phase('requirements', { state: 'current', mayFinish: true, approvedByMe: true, approvals: [approval(1, 'requirements')] }), phase('design'), phase('tasks')] })
    expect(stepsOf(value, WORDS)[0]!.actions).toEqual(['finish', 'withdraw'])
    expect(textOf(bar(value))).toContain('Finish approval')
  })

  test('with open review requests the step is In review and names the people asked, once each', () => {
    const request = { id: id(400), phase: 'requirements' as const, requestedBy: BEN, requestedByName: 'Ben Admin', requestedOf: [{ userId: ANN, displayName: 'Ann Owner' }], createdAt: AT, closedAt: null }
    const value = approvals({ phases: [phase('requirements', { state: 'current', reviewRequests: [request, { ...request, id: id(401) }] }), phase('design'), phase('tasks')] })
    const html = bar(value)
    expect(html).toContain('data-state="inReview"')
    expect(textOf(html)).toContain('In review: asked Ann Owner')
    expect(textOf(html)).not.toContain('Ann Owner, Ann Owner')
  })

  test('a Quick spec: "Quick spec: no approval steps", no steps and no buttons (AC7)', () => {
    const value = approvals({ gated: false, currentPhase: null, phases: [], mayManagePolicy: true, workflow: { version: 1, createdAt: AT, flow: 'quick', approvals: {}, updatedAt: AT } })
    const html = bar(value)
    expect(textOf(html)).toContain('Quick spec: no approval steps')
    expect(html).not.toContain('data-workflow-phase')
    expect(html).not.toContain('data-step-action')
    expect(html).not.toContain('data-approval-policy-open')
    expect(statusWords(value)).toEqual({ key: 'specs.approvals.bar.noGates' })
  })

  test('the page\'s phase line: nothing while the approvals are read, then the bar\'s words; without them the spec\'s own', () => {
    const value = approvals({ phases: [phase('requirements', { state: 'current', starter: true }), phase('design'), phase('tasks')] })
    const spec = { workflow: value.workflow }
    const file = { file: 'requirements.md' }
    expect(headerPhaseWords(spec, null)).toBeNull()
    expect(headerPhaseWords(spec, { status: 'loading' })).toBeNull()
    expect(headerPhaseWords(spec, { status: 'ready', value })).toEqual({ key: 'specs.approvals.bar.starter', values: file })
    expect(headerPhaseWords(spec, { status: 'ready', value: approvals() })).toEqual({ key: 'specs.approvals.bar.waiting', values: file })
    expect(headerPhaseWords(spec, { status: 'error' })).toEqual({ key: 'specs.project.phaseWaiting', values: file })
    // a Quick spec has nothing to wait for
    expect(headerPhaseWords({ workflow: { ...value.workflow, flow: 'quick' } }, null)).toEqual({ key: 'specs.project.noGates' })
  })

  test('Design-First and Bugfix: the steps follow the flow (C21)', () => {
    const design = approvals({ workflow: { version: 1, createdAt: AT, flow: 'design-first', designLevel: 'low-level', approvals: {}, updatedAt: AT }, currentPhase: 'design', phases: [phase('design', { state: 'current' }), phase('requirements'), phase('tasks')] })
    const html = bar(design)
    expect([...html.matchAll(/data-workflow-phase="(\w+)"/g)].map((m) => m[1])).toEqual(['design', 'requirements', 'tasks'])
    expect(textOf(html)).toContain('Design-First')
    const bugfix = approvals({ workflow: { version: 1, createdAt: AT, flow: 'bugfix', approvals: {}, updatedAt: AT }, currentPhase: 'bugfix', phases: [phase('bugfix', { state: 'current' }), phase('design'), phase('tasks')] })
    expect(stepsOf(bugfix, WORDS).map((s) => s.file)).toEqual(['bugfix.md', 'design.md', 'tasks.md'])
  })

  test('on the new screens a document goes by the name on its tab, wherever a sentence names it', () => {
    const named: NameWords = { ...WORDS, document: (kind) => en(DOCUMENT_NAME_KEYS[kind]) }
    expect(stepsOf(approvals(), named).map((s) => s.file)).toEqual(['Requirements', 'Design', 'Tasks'])
    expect(statusWords(approvals(), named.document).values).toEqual({ file: 'Requirements' })
    expect(headerPhaseWords({ workflow: approvals().workflow }, { status: 'error' }, named.document)).toEqual({ key: 'specs.project.phaseWaiting', values: { file: 'Requirements' } })
    expect(textOf(bar(approvals(), renderNew))).not.toMatch(/\w\.md\b/)
  })

  test('every phase approved, and a deleted account reads "Someone"', () => {
    const all = approvals({
      workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: { requirements: { approvedAt: AT }, design: { approvedAt: AT }, tasks: { approvedAt: AT } }, updatedAt: AT },
      currentPhase: null,
      phases: (['requirements', 'design', 'tasks'] as const).map((p) => phase(p, { state: 'approved', approvedAt: AT, approvals: [approval(1, p, { userId: null, displayName: null })] })),
    })
    expect(textOf(bar(all))).toContain('All documents approved')
    expect(stepWords(stepsOf(all, WORDS)[0]!, date)).toEqual({ key: 'specs.approvals.step.approvedBy', values: { names: 'Someone', date: date(AT) } })
  })
})

describe('the Approve dialog', () => {
  test('QAL-1: what the checks still find in the text: errors by name, words of the template with the first of them, and nothing while they run', () => {
    const step = { ...stepsOf(approvals({ phases: [phase('requirements', { state: 'approved' }), phase('design', { state: 'approved' }), phase('tasks', { state: 'current', revision: 2 })] }), WORDS)[2]!, documentId: 'd1' }
    const finding = (id: string, over: Partial<ShownFinding>): ShownFinding => ({ id, code: 'SPEC102', source: 'grammar', severity: 'error', file: 'tasks', line: 3, message: id, text: `Task 1 names ${id}.`, underlined: true, ...over })
    const view = (findings: ShownFinding[], status: ChecksStatus = 'ready') => leftInText({ status, kind: 'tasks', findings })
    const said = (left: TextLeft | null, over: Partial<StepView> = {}) => render(<ApproveSummary step={{ ...step, ...over }} policy={DEFAULT_APPROVAL_POLICY} revision={2} left={left} onLeave={() => {}} />)
    const blank = (id: string, placeholder: string) => finding(id, { code: 'SPEC_PLACEHOLDER', source: 'placeholder', severity: 'info', values: { placeholder }, text: `Replace ${placeholder} with your own words.` })

    const both = said(view([finding('2.1', {}), finding('3.1', {}), blank('b1', '<system>'), blank('b2', '<response>'), finding('w', { severity: 'warning' }), finding('other', { file: 'requirements' })]))
    expect(textOf(both)).toContain('The checks found 2 errors in the text. They do not hold up the approval.')
    expect(textOf(both)).toContain('Task 1 names 2.1. Task 1 names 3.1.')
    expect(textOf(both)).toContain('2 places still hold the words of the template. They do not hold up the approval. The first: <system>')
    expect(both.match(/data-approve-goes-to=/g)).toHaveLength(3)
    expect(textOf(said(view([finding('2.1', {})])))).toContain('The checks found 1 error in the text. It does not hold up the approval.')
    // of many errors three stand there
    const many = said(view(Array.from({ length: 5 }, (_, i) => finding(`9.${i}`, {}))))
    expect(textOf(many)).toContain('The checks found 5 errors')
    expect(many.match(/data-approve-goes-to=/g)).toHaveLength(3)
    // nothing to say, checks that still run, and a document that is all template, which is said already
    for (const left of [view([]), view([finding('w', { severity: 'warning' })]), view([finding('2.1', {})], 'running')]) expect(left).toBeNull()
    const template = said(view([blank('b1', '<system>')]), { starter: true, pendingSuggestions: 0 })
    expect(template).toContain('data-approve-unwritten')
    expect(template).not.toContain('data-approve-blanks')
  })

  test('the revision approved, the counts, and the blocks the policy sets', () => {
    const step = stepsOf(approvals({ phases: [phase('requirements', { state: 'current', pendingSuggestions: 2, openComments: 1, revision: 7 }), phase('design'), phase('tasks')] }), WORDS)[0]!
    const text = textOf(render(<ApproveSummary step={step} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false }} revision={7} />))
    expect(text).toContain('You approve revision 7 of requirements.md: the text this page shows.')
    expect(text).toContain('2 pending suggestions Decide these before approving.')
    expect(text).toContain('1 open comment thread')
    expect(text).not.toContain('1 open comment thread Decide')
    const clear = { ...step, pendingSuggestions: 0, openComments: 0 }
    expect(textOf(render(<ApproveSummary step={clear} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false }} revision={7} />))).toContain('until someone reopens it, and the next document of the spec has its turn.')
    // no phase comes after the tasks
    const last = textOf(render(<ApproveSummary step={{ ...clear, phase: 'tasks', file: 'tasks.md' }} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false }} revision={7} />))
    expect(last).toContain('Your approval is the last one that')
    expect(last).not.toContain('next phase')
    // approving what nobody wrote says so first
    const summary = (view: typeof clear) => textOf(render(<ApproveSummary step={view} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false }} revision={1} />))
    expect(summary({ ...clear, starter: true })).toContain('Nobody has written')
    expect(summary({ ...clear, starter: false })).not.toContain('Nobody has written')
    const two = textOf(render(<ApproveSummary step={clear} policy={{ required: 2, blockOnPendingSuggestions: true, blockOnOpenComments: false }} revision={7} />))
    expect(two).toContain('This document has 0 of 2 approvals.')
    expect(two).toContain('Your approval is counted.')
  })

  test('refusals: a stale revision names the newer one; blocks give their count; the rest are the Specs pages\' sentences', () => {
    expect(approvalProblem({ status: 409, code: 'stale_revision', details: { revision: 9 } })).toEqual({ key: 'specs.approvals.errors.staleRevision', revision: 9 })
    expect(approvalProblem({ status: 409, code: 'pending_suggestions', details: { count: 2 } })).toEqual({ key: 'specs.approvals.errors.pendingSuggestions', values: { count: 2 } })
    expect(approvalProblem({ status: 409, code: 'not_current_phase', details: { currentPhase: 'design' } })).toEqual({ key: 'specs.approvals.errors.notCurrentPhase', values: { file: 'design.md' } })
    expect(approvalProblem({ status: 409, code: 'step_not_open', details: { waitingFor: ['Legal', 'Security'], step: 'Business' } })).toEqual({ key: 'specs.approvals.errors.stepNotOpen', values: { waitingFor: 'Legal, Security' } })
    expect(approvalProblem({ status: 409, code: 'step_not_open', details: { waitingFor: [] } })).toEqual({ key: 'specs.approvals.errors.stepNotOpenAny' })
    // SGN-8: whose approval has the turn, when it is not the actor's own
    expect(approvalProblem({ status: 409, code: 'already_approved', details: { approvalId: 'x' } })).toEqual({ key: 'specs.approvals.errors.alreadyApproved' })
    expect(approvalProblem({ status: 409, code: 'already_approved', details: { approvalId: 'x', standsInFor: true, name: 'Lena' } })).toEqual({ key: 'specs.approvals.errors.alreadyApprovedByThem', values: { name: 'Lena' } })
    expect(approvalProblem({ status: 409, code: 'already_approved', details: { approvalId: 'x', forYou: true, name: 'Max' } })).toEqual({ key: 'specs.approvals.errors.alreadyApprovedForYou', values: { name: 'Max' } })
    expect(approvalProblem({ status: 409, code: 'phase_approved' }).key).toBe('specs.approvals.errors.phaseApproved')
    expect(approvalProblem({ status: 403, code: 'forbidden' })).toMatchObject({ key: 'specs.project.errors.forbidden', notAllowed: true })
    expect(approvalProblem({ status: 429, code: 'rate_limited', retryAfterSeconds: 120 })).toMatchObject({ key: 'specs.project.errors.rateLimited', retryable: true })
  })

  test('REG-1.3: the open points about the spec, each a link that keeps the dialog open; blocking where the policy says so', () => {
    const step = stepsOf(approvals(), WORDS)[0]!
    const at = { orgSlug: 'acme-dev', projectKey: 'NEX', specId: SPEC }
    const points = { count: 2, items: [{ number: 4, title: 'Which refund limit holds?' }, { number: 11, title: 'מי חותם?' }], at }
    const html = (over: Partial<typeof points> = {}, blocks: boolean | null = true) =>
      render(<ApproveSummary step={step} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false, ...(blocks === null ? {} : { blockOnOpenPoints: blocks }) }} revision={7} points={{ ...points, ...over }} />)
    expect(textOf(html())).toContain('2 open points concern this spec Decide these before approving.')
    expect(textOf(html())).toContain('OP-4 Which refund limit holds? (opens in a new tab)')
    expect(textOf(html())).not.toContain('Your approval is the last one that')
    expect(html()).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-4" target="_blank" rel="noopener"')
    expect(html()).toContain('<span dir="auto">מי חותם?</span>')
    // read out when it changes, and the list has a name
    expect(html()).toContain('<p role="status">2 open points concern this spec')
    expect(html()).toContain('<ul aria-label="2 open points concern this spec"')
    expect(html()).not.toContain('data-approve-points-all')
    // off, or a spec from before the setting: said, and nothing blocks
    for (const off of [false, null]) {
      expect(textOf(html({}, off))).toContain('2 open points concern this spec')
      expect(textOf(html({}, off))).not.toContain('Decide these before approving.')
      expect(textOf(html({}, off))).toContain('Your approval is the last one that')
    }
    const none = html({ count: 0, items: [] })
    expect(textOf(none)).toContain('0 open points concern this spec')
    expect(none).not.toContain('<a ')
    expect(textOf(none)).toContain('Your approval is the last one that')
    // an agent proposed some that nobody looked at: only those are named, and none still counts as none
    const proposing = (count: number, open = 0) => textOf(render(<ApproveSummary step={step} policy={DEFAULT_APPROVAL_POLICY} revision={7} points={{ count: open, items: [], at }} proposed={{ count, items: [], at }} />))
    expect(proposing(2)).toContain('The agent proposed 2 open points about this spec, and nobody has looked at them yet. Press one to decide it.')
    expect(proposing(2)).not.toContain('0 open points')
    expect(proposing(0)).toContain('0 open points concern this spec')
    // #1954: an assumption is an open point as well, so "0" beside it would say two different things
    const assuming = (count: number, open = 0) => textOf(render(<ApproveSummary step={step} policy={DEFAULT_APPROVAL_POLICY} revision={7} points={{ count: open, items: [], at }} assumptions={{ count, items: [], at }} />))
    expect(assuming(1)).toContain('This spec rests on 1 assumption nobody confirmed')
    expect(assuming(1)).not.toContain('0 open points')
    expect(assuming(1, 2)).toContain('2 open points concern this spec')
    expect(assuming(0)).toContain('0 open points concern this spec')
    expect(proposing(2, 1)).toContain('1 open point concerns this spec')
    const many = html({ count: 40 })
    expect(textOf(many)).toContain('Show all 40 open points of this spec (opens in a new tab)')
    expect(many).toContain(`href="/o/acme-dev/specs/NEX/open-points?spec=${SPEC}"`)
    // switched off: not a word
    expect(textOf(render(<ApproveSummary step={step} policy={DEFAULT_APPROVAL_POLICY} revision={7} />))).not.toContain('open point')
    expect(approvalProblem({ status: 409, code: 'open_points', details: { count: 2 } })).toEqual({ key: 'specs.approvals.errors.openPoints', values: { count: 2 } })
  })

  test('TRC-7: requirements without a source are counted in the dialog, and nobody is kept from approving', () => {
    const steps = stepsOf(approvals({ phases: [phase('requirements', { state: 'current', withoutSource: 26 }), phase('design'), phase('tasks')] }), WORDS)
    expect(steps.map((s) => s.withoutSource)).toEqual([26, 0, 0])
    const dialog = (withoutSource: number) => render(<ApproveSummary step={{ ...steps[0]!, withoutSource }} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: true, blockOnChangedSources: true }} revision={7} />)
    expect(textOf(dialog(26))).toContain('26 requirements have no source.')
    expect(textOf(dialog(26))).toContain('Your approval is the last one that')
    expect(textOf(dialog(1))).toContain('1 requirement has no source.')
    // none, or a project that does not ask for one
    expect(dialog(0)).not.toContain('data-approve-without-source')
  })

  test('TRC-2: sources that changed are counted in the bar, with a link to them, and in the dialog; blocking where the policy says so', () => {
    const value = approvals({ phases: [phase('requirements', { state: 'current', changedSources: 3 }), phase('design'), phase('tasks')] })
    const step = stepsOf(value, WORDS)[0]!
    const linked = render(<WorkflowBar approvals={value} hrefOf={() => '/x'} sourcesHref={(documentId) => `/o/acme-dev/specs/NEX/sources-to-check?document=${documentId}`} formatDate={date} onAction={() => undefined} onManagePolicy={() => undefined} />)
    expect(linked).toContain('data-step-changed-sources="3"')
    expect(linked).toContain(`href="/o/acme-dev/specs/NEX/sources-to-check?document=${id(300)}"`)
    expect(textOf(bar(value))).toContain('3 sources to check')
    expect(bar(approvals())).not.toContain('data-step-changed-sources')
    const dialog = (blocks: boolean | null, changed = 3) =>
      textOf(render(<ApproveSummary step={{ ...step, changedSources: changed }} policy={{ required: 1, blockOnPendingSuggestions: true, blockOnOpenComments: false, ...(blocks === null ? {} : { blockOnChangedSources: blocks }) }} revision={7} />))
    expect(dialog(true)).toContain('3 sources changed, were withdrawn, or end, and nobody has looked at them since. Decide these before approving.')
    expect(dialog(true)).not.toContain('Your approval is the last one that')
    // off, or a spec from before the setting: said, and nothing blocks
    for (const off of [false, null]) {
      expect(dialog(off, 1)).toContain('1 source changed, was withdrawn, or ends, and nobody has looked at it since.')
      expect(dialog(off, 1)).not.toContain('Decide these before approving.')
      expect(dialog(off, 1)).toContain('Your approval is the last one that')
    }
    expect(dialog(true, 0)).not.toContain('changed')
    expect(approvalProblem({ status: 409, code: 'changed_sources', details: { count: 3 } })).toEqual({ key: 'specs.approvals.errors.changedSources', values: { count: 3 } })
    const { blockOnChangedSources: _, ...older } = DEFAULT_APPROVAL_POLICY
    expect(policyChanges(older, { ...older, blockOnChangedSources: false })).toEqual({})
    expect(policyChanges(older, { ...older, blockOnChangedSources: true })).toEqual({ blockOnChangedSources: true })
  })

  test('RPL-2: a policy that asks for a rehearsal blocks the last phase only, and says why', () => {
    const policy = { ...DEFAULT_APPROVAL_POLICY, requireRehearsal: true }
    const state = (rehearsal: SpecApprovals['rehearsal'], p: 'requirements' | 'design' | 'tasks' = 'tasks') => rehearsalOf(approvals({ policy, rehearsal }), p)
    expect([state('none'), state('held'), state(null), state('none', 'design'), rehearsalOf(approvals({ rehearsal: 'none' }), 'tasks')]).toEqual(['none', 'held', 'no_checks', null, null])
    // Design-First ends with the tasks too, a flow's last phase whatever it is
    expect(rehearsalOf(approvals({ policy, rehearsal: 'failed', phases: [phase('tasks'), phase('design')] }), 'design')).toBe('failed')
    const step = stepsOf(approvals(), WORDS)[2]!
    const said = (rehearsal: SpecApprovals['rehearsal']) => textOf(render(<ApproveSummary step={step} policy={policy} revision={7} rehearsal={rehearsal} />))
    expect(said('none')).toContain('and none is entered yet.')
    expect(said('none')).not.toContain('Your approval is the last one that')
    expect(said('failed')).toContain('a check did not hold or has no values')
    expect(said('no_checks')).toContain('the requirements name no checks that must hold')
    expect(said('held')).toContain('Every check held in the latest rehearsal.')
    expect(said('held')).toContain('Your approval is the last one that')
    expect(approvalProblem({ status: 409, code: 'rehearsal_missing', details: { reason: 'none' } })).toEqual({ key: 'specs.migration.errors.rehearsalNone' })
    expect(approvalProblem({ status: 409, code: 'rehearsal_missing', details: { reason: 'other' } })).toEqual({ key: 'specs.migration.errors.rehearsalMissing' })
    expect(approvalProblem({ status: 409, code: 'rehearsal_no_checks' })).toEqual({ key: 'specs.migration.errors.policyNoChecks' })
  })

  test('the revision it approves: the latest read of the document (taken again as it opens), else the one a stale refusal named', () => {
    // typed text moved the document from 7 to 9; the read as the dialog opens says 9
    expect(approveRevision(9, undefined)).toBe(9)
    // a refusal named 10 (typed while the dialog was open): approving again approves 10, whatever the last read said
    expect(approveRevision(9, 10)).toBe(10)
    expect(approveRevision(null, undefined)).toBeNull()
  })
})

describe('reopen and the policy', () => {
  test('reopening a phase names every later approved phase (C5)', () => {
    const steps = stepsOf(
      approvals({
        currentPhase: 'tasks',
        phases: [phase('requirements', { state: 'approved', approvedAt: AT }), phase('design', { state: 'approved', approvedAt: AT }), phase('tasks', { state: 'current' })],
      }),
      WORDS,
    )
    expect(alsoReopened(steps, steps[0]!)).toEqual(['design.md'])
    expect(alsoReopened(steps, steps[1]!)).toEqual([])
  })

  test('Save sends only what changed', () => {
    const before = { ...DEFAULT_APPROVAL_POLICY }
    expect(policyChanges(before, { ...before })).toEqual({})
    expect(policyChanges(before, { ...before, approverRoles: ['admin', 'owner'] })).toEqual({})
    expect(policyChanges(before, { ...before, required: 2, approvers: [ANN], blockOnOpenComments: true })).toEqual({ required: 2, approvers: [ANN], blockOnOpenComments: true })
    expect(policyChanges(before, { ...before, requireRehearsal: true })).toEqual({ requireRehearsal: true })
    expect(policyChanges({ ...before, requireRehearsal: true }, before)).toEqual({ requireRehearsal: false })
    // REG-1.3: a policy from before the setting does not have it, which is off
    const { blockOnOpenPoints: _, ...older } = before
    expect(policyChanges(older, { ...older, blockOnOpenPoints: false })).toEqual({})
    expect(policyChanges(older, { ...older, blockOnOpenPoints: true })).toEqual({ blockOnOpenPoints: true })
    expect(policyChanges(before, { ...before, blockOnOpenPoints: false })).toEqual({ blockOnOpenPoints: false })
  })
})

describe('the Approvals panel', () => {
  test('the policy in one sentence', () => {
    expect(textOf(render(<PolicySummary policy={{ ...DEFAULT_APPROVAL_POLICY }} />))).toContain('Each document needs 1 approval. These roles may approve: Owner, Admin.')
    expect(textOf(render(<PolicySummary policy={{ ...DEFAULT_APPROVAL_POLICY, approverRoles: [], approvers: [ANN, BEN], required: 2 }} />))).toBe('Each document needs 2 approvals from the people named as approvers. 2 more people are named as approvers.')
    expect(textOf(render(<PolicySummary policy={{ ...DEFAULT_APPROVAL_POLICY, requireRehearsal: true }} />))).toContain("The spec's last document can be approved only when every check held")
  })

  test('the history says what a phase was reopened for (SCP-3); the name the server kept as the reason is not said twice', () => {
    const reopen = (extra: Partial<SpecApprovals['history']['reopens'][number]>) =>
      textOf(render(<ApprovalsHistory now={NOW} approvals={approvals({ history: { approvals: [], reviewRequests: [], reopens: [{ id: id(500), phase: 'requirements', reopenedBy: BEN, reopenedByName: 'Ben Admin', source: 'person', cause: 'person', reason: 'x', phases: ['requirements'], createdAt: AT, ...extra }] } })} />))
    const changeRequest = { number: 4, key: 'CR-4', title: 'Pay later <b>' }
    const named = reopen({ changeRequest, reason: 'CR-4: Pay later <b>' })
    expect(named.split('CR-4: Pay later <b>')).toHaveLength(2)
    expect(named).not.toContain('“')
    expect(reopen({ changeRequest, reason: 'As agreed on Monday' })).toContain('“As agreed on Monday”')
    expect(reopen({ urgentFix: { id: id(501), text: 'Card payments fail' }, reason: 'Card payments fail' }).split('Card payments fail')).toHaveLength(2)
    expect(reopen({ reason: 'Missing the error path' })).toContain('“Missing the error path”')
  })

  test('a reopen is sent with what it is for, and with a reason only when one is written', () => {
    expect(reopenBody(' because ', '')).toEqual({ reason: 'because' })
    expect(reopenBody('', 'request:12')).toEqual({ changeRequest: 12 })
    expect(reopenBody('see mail', `fix:${id(501)}`)).toEqual({ reason: 'see mail', urgentFixId: id(501) })
  })

  test('the history, newest first: approvals with notes and sources, withdrawals, removed approvers, reopens with reasons, review requests', () => {
    const value = approvals({
      history: {
        approvals: [
          approval(1, 'requirements', { note: 'Looks complete', createdAt: '2026-12-02T10:00:00.000Z', withdrawnAt: '2026-12-02T10:30:00.000Z', withdrawnBy: BEN, withdrawReason: 'reopened' }),
          approval(2, 'requirements', { userId: BEN, displayName: 'Ben Admin', source: 'api', createdAt: '2026-12-02T10:40:00.000Z' }),
          approval(3, 'design', { createdAt: '2026-12-02T09:00:00.000Z', withdrawnAt: '2026-12-02T09:10:00.000Z', withdrawnBy: ANN, withdrawReason: 'withdrawn' }),
          approval(4, 'design', { userId: BEN, displayName: 'Ben Admin', createdAt: '2026-12-02T09:20:00.000Z', withdrawnAt: '2026-12-02T09:25:00.000Z', withdrawReason: 'approver_removed' }),
        ],
        reopens: [{ id: id(500), phase: 'requirements', reopenedBy: BEN, reopenedByName: 'Ben Admin', source: 'person', cause: 'person', reason: 'Missing the error path', phases: ['requirements', 'design'], createdAt: '2026-12-02T10:30:00.000Z' }],
        reviewRequests: [{ id: id(600), phase: 'requirements', requestedBy: BEN, requestedByName: 'Ben Admin', requestedOf: [{ userId: ANN, displayName: 'Ann Owner' }], createdAt: '2026-12-02T08:00:00.000Z', closedAt: AT }],
      },
    })
    expect(historyOf(value, WORDS).map((e) => e.kind)).toEqual(['approved', 'reopened', 'approved', 'approverRemoved', 'approved', 'withdrawn', 'approved', 'requested'])
    const html = render(<ApprovalsHistory approvals={value} now={NOW} />)
    const text = textOf(html)
    expect(text).toContain('Ben Admin approved requirements.md (through an API token)')
    expect(text).toContain('Ben Admin reopened requirements.md')
    expect(text).toContain('Also reopened: design.md')
    expect(text).toContain('“Missing the error path”')
    expect(text).toContain('“Looks complete”')
    expect(text).toContain('The approval of Ben Admin on design.md was withdrawn: they may no longer approve it')
    expect(text).toContain('Ann Owner withdrew their approval of design.md')
    expect(text).toContain('Ben Admin asked Ann Owner to review requirements.md')
    // a note is text, never markup
    const tricky = approvals({ history: { approvals: [approval(9, 'requirements', { note: '<img src=x onerror=alert(1)>' })], reopens: [], reviewRequests: [] } })
    expect(render(<ApprovalsHistory approvals={tricky} now={NOW} />)).not.toContain('<img')
  })

  test('a guest reads as a guest with their mail domain, wherever the history names them; the name they signed with outlives the account (SGN-2)', () => {
    const guest = { domain: 'client.test' }
    const value = approvals({
      phases: [phase('requirements', { state: 'approved', approvedAt: AT, approvals: [approval(1, 'requirements', { userId: null, displayName: 'Gina Guest', guest })] }), phase('design', { state: 'current', reviewRequests: [] }), phase('tasks')],
      history: {
        approvals: [
          approval(1, 'requirements', { userId: null, displayName: 'Gina Guest', guest, createdAt: '2026-12-02T10:00:00.000Z' }),
          approval(2, 'requirements', { userId: BEN, displayName: 'Bo Guest', guest, createdAt: '2026-12-02T09:00:00.000Z', withdrawnAt: '2026-12-02T09:10:00.000Z', withdrawnBy: BEN, withdrawReason: 'withdrawn' }),
        ],
        reopens: [],
        sendBacks: [{ id: id(700), phase: 'requirements', sentBy: BEN, sentByName: 'Bo Guest', guest, source: 'person', stepName: 'Customer', threadId: null, createdAt: '2026-12-02T09:30:00.000Z' }],
        reviewRequests: [{ id: id(600), phase: 'requirements', requestedBy: ANN, requestedByName: 'Ann Owner', requestedOf: [{ userId: BEN, displayName: 'Bo Guest', guest }, { userId: ANN, displayName: 'Ann Owner' }], createdAt: '2026-12-02T08:00:00.000Z', closedAt: AT }],
      },
    })
    const history = textOf(render(<ApprovalsHistory approvals={value} now={NOW} />))
    for (const words of [
      'Gina Guest (guest, client.test) approved requirements.md',
      'Bo Guest (guest, client.test) withdrew their approval of requirements.md',
      'Bo Guest (guest, client.test) sent requirements.md back from Customer',
      'Ann Owner asked Bo Guest (guest, client.test), Ann Owner to review requirements.md',
    ])
      expect(history).toContain(words)
    expect(textOf(bar(value))).toContain(`Approved by Gina Guest (guest, client.test) on ${date(AT)}`)
  })

  test('nothing yet', () => {
    expect(textOf(render(<ApprovalsHistory approvals={approvals()} now={NOW} />))).toContain('No approvals yet.')
  })
})

describe('one bar for a document (PGE-2)', () => {
  const asks = (of: string, more: Partial<SpecPhaseStatus> = {}) => approvals({
    phases: [phase('requirements', { state: 'current', mayApprove: true, reviewRequests: [{ id: id(400), requestedBy: BEN, requestedByName: 'Ben Admin', requestedOf: [{ userId: of, displayName: 'Somebody' }], createdAt: AT, closedAt: null, phase: 'requirements' }], ...more }), phase('design'), phase('tasks')],
  })
  const mine = (value: SpecApprovals) => isMyTurn(value, stepsOf(value, WORDS)[0]!, ANN)

  test('a card asks for my approval only when somebody asked me, and I can give it now', () => {
    expect(mine(asks(ANN))).toBe(true)
    expect(mine(asks(BEN))).toBe(false)
    // may approve, but nobody asked: it stands in the menu
    expect(mine(asks(ANN, { reviewRequests: [] }))).toBe(false)
    expect(mine(asks(ANN, { mayApprove: false }))).toBe(false)
    // there is something to do before
    expect(mine(asks(ANN, { pendingSuggestions: 2 }))).toBe(false)
    // given already, for the text as it is now
    expect(mine(asks(ANN, { mayApprove: false, approvedByMe: true, approvals: [approval(1, 'requirements')] }))).toBe(false)
  })

  test('the bar says one word: Draft, In review, Approved, or that it needs a new look', () => {
    const word = (value: SpecApprovals) => {
      const state = documentStateWords(stepsOf(value, WORDS)[0])
      return state && en(state.key)
    }
    const approved = (more: Partial<SpecPhaseStatus> = {}) => approvals({ currentPhase: 'design', phases: [phase('requirements', { state: 'approved', approvedAt: LATER, approvals: [approval(1, 'requirements')], ...more }), phase('design', { state: 'current' }), phase('tasks')] })
    expect(word(approvals())).toBe('Draft')
    expect(word(asks(ANN))).toBe('In review')
    // one of two approved: it is on its way
    expect(word({ ...approvals({ phases: [phase('requirements', { state: 'current', approvals: [approval(1, 'requirements')] }), phase('design'), phase('tasks')] }), policy: { ...approvals().policy, required: 2 } })).toBe('In review')
    expect(word(approved())).toBe('Approved')
    expect(word(approvals({ phases: [phase('requirements', { state: 'current', approvals: [approval(1, 'requirements', { outdated: true })] }), phase('design'), phase('tasks')] }))).toBe('Needs a new look')
    // no phase, no word
    expect(documentStateWords(undefined)).toBeNull()
  })
})
