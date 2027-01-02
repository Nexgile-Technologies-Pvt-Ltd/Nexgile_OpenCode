/**
 * SGN-1's web views, rendered with `react-dom/server` and the real English strings: the workflow bar's steps in words,
 * whose turn it is, approvals of an earlier text, the warning of a step nobody can complete, the Approve dialog's facts
 * for a step, the changes since an approval, the history, the policy's summary, the fields of a policy and the
 * Approvals tab of a project's settings.
 */
import { describe, expect, test } from 'bun:test'
import { APPROVAL_LIMITS, DEFAULT_APPROVAL_POLICY, SpecApprovals, type ApprovalPolicy, type ApprovalStep, type ApprovalTemplate, type SpecApprovalStepStatus, type SpecPhaseApproval, type SpecPhaseStatus, VersionCompare } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ApprovalsHistory, PolicySummary } from '../ApprovalsPanel'
import { ApprovalsSettingsView, templateProblem } from '../ApprovalsSettings'
import { ApproveSummary } from '../ApproveDialog'
import { ChangesList } from '../ChangesSinceApproval'
import { approvalProblem, approverNames, completesPhase, nextToWrite, standingRefusal, stepsOf, stepsToApprove, stepWords, textChangeShows, waitingOf, type NameWords } from '../model'
import { draftOf, shortOf, type PolicyCandidate } from '../policy-draft'
import { PeopleNotRead, PolicyFields, type PolicyFieldsProps } from '../PolicyFields'
import { WorkflowBar } from '../WorkflowBar'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const [LENA, SAM, SUE] = [id(11), id(12), id(13)]
/** The words around a name, as the pages give them. */
const WORDS: NameWords = { someone: 'Someone', guest: (name, domain) => `${name} (guest, ${domain})`, deputy: (name, person) => `${name} for ${person}` }
const AT = '2026-12-02T10:00:00.000Z'
const NOW = Date.parse('2026-12-02T12:00:00.000Z')

const step = (name: string, order: number, extra: Partial<ApprovalStep> = {}): ApprovalStep => ({ id: name.toLowerCase(), name, order, approverRoles: ['editor'], approvers: [], required: 1, ...extra })
const POLICY: ApprovalPolicy = { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['editor'], required: 4, steps: [step('Legal', 1), step('Security', 2, { required: 2 }), step('Business', 3)] }
const status = (name: string, state: SpecApprovalStepStatus['state'], extra: Partial<SpecApprovalStepStatus> = {}): SpecApprovalStepStatus => ({ id: name.toLowerCase(), name, order: 1, state, count: state === 'done' ? 1 : 0, required: 1, people: 3, mine: false, mayApprove: false, ...extra })
const approval = (n: number, extra: Partial<SpecPhaseApproval> = {}): SpecPhaseApproval => ({ id: id(100 + n), phase: 'requirements', userId: LENA, displayName: 'Lena Legal', source: 'person', versionId: id(200 + n), revision: 3, note: null, createdAt: AT, withdrawnAt: null, withdrawnBy: null, withdrawReason: null, step: { id: 'legal', name: 'Legal' }, ...extra })

function view(extra: Partial<SpecPhaseStatus>, more: Partial<SpecApprovals> = {}): SpecApprovals {
  const phase = (p: SpecPhaseStatus['phase'], x: Partial<SpecPhaseStatus> = {}): SpecPhaseStatus => ({ phase: p, state: 'waiting', approvedAt: null, documentId: id(300), approvals: [], reviewRequests: [], mayApprove: false, mayReopen: false, approvedByMe: false, mayFinish: false, revision: 3, pendingSuggestions: 0, openComments: 0, ...x })
  return SpecApprovals.parse({
    specId: id(1),
    gated: true,
    policy: POLICY,
    workflow: { version: 1, createdAt: AT, flow: 'requirements-first', approvals: {}, updatedAt: AT },
    currentPhase: 'requirements',
    phases: [phase('requirements', { state: 'current', progress: { count: 2, required: 4 }, steps: [status('Legal', 'done'), status('Security', 'open', { order: 2, count: 1, required: 2 }), status('Business', 'waiting', { order: 3 })], maySendBack: false, ...extra }), phase('design'), phase('tasks')],
    mayManagePolicy: false,
    mayRequestReview: false,
    approverCount: 3,
    rehearsal: null,
    approvers: [],
    history: { approvals: [], reopens: [], reviewRequests: [] },
    ...more,
  })
}
const bar = (value: SpecApprovals, userId = SAM) => render(<WorkflowBar approvals={value} userId={userId} hrefOf={(p) => `/s/${p}`} formatDate={(iso) => iso.slice(0, 10)} onAction={() => undefined} onManagePolicy={() => undefined} />)
const actionsIn = (html: string) => [...html.matchAll(/aria-label="([^"]+)"[^>]*data-step-action="(\w+)"/g)].map((m) => `${m[2]}: ${m[1]}`)
/** The words of the bar's list of steps, as they are read one after the other. */
const groups = (html: string) => textOf(/<ol[^>]*data-step-groups[\s\S]*?<\/ol>/.exec(html)![0]).replace(/ ,/g, ',')

describe('QAL-1: from an agreed page to the next one', () => {
  const on = (design: Partial<SpecPhaseStatus>, shown: SpecPhaseStatus['phase'] | null) => {
    const { phases, ...rest } = view({ state: 'approved', progress: undefined, steps: undefined }, { currentPhase: 'design' })
    return nextToWrite(stepsOf({ ...rest, phases: phases.map((p) => (p.phase === 'design' ? { ...p, state: 'current' as const, ...design } : p)) }, WORDS, SAM), shown)?.phase ?? null
  }
  test('the document in turn, while nothing is written in it, and only on a page that is agreed', () => {
    expect(on({ starter: true }, 'requirements')).toBe('design')
    // a draft waits in it, or somebody wrote it: its own cards say what to do there
    expect(on({ starter: true, pendingSuggestions: 6 }, 'requirements')).toBeNull()
    expect(on({ starter: false }, 'requirements')).toBeNull()
    // on the document itself, on one that is not in turn, on the plan
    for (const shown of ['design', 'tasks', null] as const) expect([shown, on({ starter: true }, shown)]).toEqual([shown, null])
  })
})

describe('the workflow bar with steps', () => {
  test('says where each step stands: "Legal ✓, Security: 1 of 2, Business: waiting"', () => {
    const html = bar(view({}))
    expect(groups(html)).toBe('Legal ✓ approved, Security: 1 of 2, Business: waiting')
    expect([...html.matchAll(/data-step-group="(\w+)" data-group-state="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['legal done', 'security open', 'business waiting'])
    // said once: the line "Waiting for approval" and the total are left out
    expect(textOf(html)).not.toContain('Waiting for approval')
    expect(textOf(html)).not.toContain('of 4')
    // the phases after it have not started
    expect((html.match(/data-step-groups/g) ?? []).length).toBe(1)
  })

  test('a document nobody wrote yet, and one with suggestions, say so above the steps', () => {
    const unwritten = bar(view({ starter: true, mayApprove: true, steps: [status('Legal', 'open', { mine: true, mayApprove: true }), status('Business', 'waiting', { order: 2 })] }))
    expect(textOf(unwritten)).toContain('Not written yet')
    expect(groups(unwritten)).toBe('Legal: 0 of 1, Business: waiting')
    expect(actionsIn(unwritten)).toEqual(['approve: Skip Requirements'])
    const suggested = bar(view({ pendingSuggestions: 2 }))
    expect(textOf(suggested)).toContain('2 suggestions to review before approval')
    expect(groups(suggested)).toBe('Legal ✓ approved, Security: 1 of 2, Business: waiting')
  })

  test('someone whose step waits reads for what, and has no buttons; someone of the open step approves or sends back', () => {
    const waiting = bar(view({ steps: [status('Risk', 'done'), status('Legal', 'open'), status('Privacy', 'waiting', { order: 2 }), status('Business', 'waiting', { order: 3, mine: true }), status('Board', 'waiting', { order: 4, mine: true })] }))
    expect(textOf(waiting)).toContain('Your turn comes after Legal, Privacy.')
    expect(actionsIn(waiting)).toEqual([])
    const open = bar(view({ mayApprove: true, maySendBack: true, steps: [status('Legal', 'done'), status('Security', 'open', { mine: true, mayApprove: true })] }))
    expect(actionsIn(open)).toEqual(['approve: Approve Requirements', 'sendBack: Send back Requirements'])
    expect(open).not.toContain('data-step-waits')
    // they approved in Legal; Business, where they are named too, is not their turn to come
    const counted = bar(view({ approvedByMe: true, steps: [status('Legal', 'done', { mine: true }), status('Security', 'open', { order: 2 }), status('Business', 'waiting', { order: 3, mine: true })] }))
    expect(counted).not.toContain('data-step-waits')
    expect(actionsIn(counted)).toEqual(['withdraw: Withdraw my approval of Requirements'])
  })

  test('an approval of an earlier text that counts all the same says so', () => {
    const value = view({ progress: { count: 1, required: 2 }, approvals: [approval(1, { earlierText: true }), approval(2)] })
    expect(textOf(bar(value, SAM))).toContain('Approved an earlier text, which still counts: Lena Legal')
    expect(textOf(bar(view({ approvals: [approval(1)] }), SAM))).not.toContain('earlier text')
  })

  test('the phase has its approvals, but none of its newest text: who gave one approves again, and others do not read that as theirs (#1117)', () => {
    const value = view({ mayApprove: true, approvedByMe: true, approvals: [approval(1, { earlierText: true }), approval(2, { earlierText: true, userId: SAM, displayName: 'Sam Security' })] })
    const lena = stepsOf(value, WORDS, LENA)[0]!
    expect(lena.myOutdated).toEqual({ versionId: id(201) })
    expect(lena.earlierNames).toEqual(['Sam Security'])
    const mine = bar(value, LENA)
    expect(textOf(mine)).toContain('Approved an earlier text: Lena Legal. The text changed since your approval.')
    expect(actionsIn(mine)).toEqual(['approve: Approve again Requirements', 'withdraw: Withdraw my approval of Requirements'])
    // their approval stands as long as they may not give another
    expect(stepsOf(view({ ...value.phases[0], mayApprove: false }), WORDS, LENA)[0]!.myOutdated).toBeNull()
  })

  test('approvals of an earlier text are named; their person approves again', () => {
    const value = view({ mayApprove: true, progress: { count: 0, required: 4 }, approvals: [approval(1, { outdated: true })], steps: [status('Legal', 'open', { mine: true, mayApprove: true }), status('Security', 'waiting')] })
    const mine = bar(value, LENA)
    expect(textOf(mine)).toContain('Approved an earlier text: Lena Legal. The text changed since your approval.')
    expect(actionsIn(mine)).toEqual(['approve: Approve again Requirements'])
    expect(stepsOf(value, WORDS, LENA)[0]!.myOutdated).toEqual({ versionId: id(201) })
    const other = bar(value, SAM)
    expect(textOf(other)).toContain('Approved an earlier text: Lena Legal')
    expect(textOf(other)).not.toContain('since your approval')
    expect(stepsOf(value, WORDS, SAM)[0]!.myOutdated).toBeNull()
  })

  test('owners and admins read which step nobody can complete, and why', () => {
    const html = bar(view({}, { mayManagePolicy: true, shortSteps: [{ phase: 'requirements', id: 'security', name: 'Security', people: 1, required: 2 }, { phase: 'design', id: 'business', name: 'Business', people: 2, required: 1 }] }))
    expect(textOf(html)).toContain('Requirements: nobody can complete Security. Approvals it needs: 2. People who can approve there: 1.')
    expect(textOf(html)).toContain('Design: nobody can complete Business. Its people are needed in another step too')
    // a phase without steps: one list of people, which has no name
    expect(textOf(bar(view({}, { mayManagePolicy: true, shortSteps: [{ phase: 'tasks', name: '', people: 0, required: 1 }] })))).toContain('Tasks: too few people may approve it. Approvals it needs: 1. People who can approve it: 0.')
    expect(bar(view({}))).not.toContain('data-short-steps')
  })

  test('a phase of one list with a number of its own counts by that number', () => {
    const policy = { ...DEFAULT_APPROVAL_POLICY, phases: { requirements: { approverRoles: ['owner' as const], approvers: [], required: 3 } } }
    const value = view({ steps: undefined, progress: undefined, maySendBack: undefined, approvals: [approval(1, { step: undefined })] }, { policy })
    expect(textOf(bar(value))).toContain('1 of 3 approvals')
  })
})

describe('approving in a step', () => {
  const inOne = () => stepsOf(view({ mayApprove: true, steps: [status('Legal', 'done'), status('Security', 'open', { count: 1, required: 2, mine: true, mayApprove: true })], progress: { count: 2, required: 3 } }), WORDS, SAM)[0]!
  const summary = (s: ReturnType<typeof inOne>, stepId: string) => textOf(render(<ApproveSummary step={s} policy={{ ...POLICY, required: s.required }} revision={3} stepId={stepId} />))

  test('the dialog says the step it counts in, the total, and whether it completes the phase', () => {
    const text = summary(inOne(), 'security')
    expect(text).toContain('Your approval counts in Security: 1 of 2 so far.')
    expect(text).toContain('This document has 2 of 3 approvals.')
    expect(text).toContain('Your approval is the last one that')
    // the last approval of a step that is not the last step
    const early = stepsOf(view({}), WORDS, SAM)[0]!
    expect(completesPhase(early, 'security')).toBe(false)
    expect(summary(early, 'security')).toContain('Your approval is counted.')
  })

  test('REG-3: what rests on a draft or a replaced file is counted, and keeps nobody from approving', () => {
    const at = (restsOn?: SpecPhaseStatus['restsOn']) => summary(stepsOf(view({ mayApprove: true, ...(restsOn ? { restsOn } : {}) }), WORDS, SAM)[0]!, 'security')
    expect(at({ draft: 1, replaced: 0, likely: 0 })).toContain('1 requirement rests on a draft')
    const all = at({ draft: 2, replaced: 1, likely: 3 })
    for (const words of ['2 requirements rest on a draft', '1 requirement rests on a replaced file', '3 requirements rest on a file that looks like a draft or like a replaced one']) expect(all).toContain(words)
    expect(at()).not.toContain('rest')
  })

  test('the total alone does not complete a phase: more approvals than a step needs do not count for another', () => {
    const lowered = stepsOf(view({ steps: [status('Legal', 'done', { count: 3 }), status('Security', 'open', { count: 0, required: 2 })], progress: { count: 1, required: 3 } }), WORDS, SAM)[0]!
    expect(completesPhase(lowered, 'security')).toBe(false)
  })

  test('someone of two open steps chooses between them; the ones of other people are not offered', () => {
    const both = stepsOf(view({ steps: [status('Legal', 'open', { mayApprove: true }), status('Privacy', 'open', { mayApprove: true }), status('Security', 'open')] }), WORDS, SAM)[0]!
    expect(stepsToApprove(both).map((s) => s.id)).toEqual(['legal', 'privacy'])
  })

  test('what changed since the approval: removed and added text, said in words too, and never as markup', () => {
    const compare = VersionCompare.parse({
      documentId: id(300),
      from: { versionId: id(201), kind: 'approval', name: null, revision: 3, createdAt: AT, lineCount: 3 },
      to: { versionId: null, kind: null, name: null, revision: 4, createdAt: null, lineCount: 3 },
      hunks: [
        {
          from: { startLine: 3, lineCount: 1, blocks: ['The old rule.'] },
          to: { startLine: 3, lineCount: 1, blocks: ['<b>The new rule.</b>'] },
          lines: [{ kind: 'removed', text: 'The old rule.', oldNo: 3 }, { kind: 'added', text: '<b>The new rule.</b>', newNo: 3 }],
        },
      ],
      stats: { addedLines: 0, removedLines: 0, changedLines: 1, changedBlocks: 1 },
    })
    const html = render(<ChangesList compare={compare} />)
    expect(html).toContain('data-compare-block="removed"')
    expect(html).toContain('data-compare-block="added"')
    expect(html).toContain('tabindex="0"')
    expect(html).not.toContain('<b>')
    expect(textOf(html)).toContain('The old rule.')
  })
})

describe('a phase that was sent back', () => {
  const back = { id: id(500), phase: 'requirements' as const, sentBy: SUE, sentByName: 'Sue Security', source: 'person' as const, stepName: 'Security', threadId: null, createdAt: '2026-12-02T11:00:00.000Z' }
  const asked = (createdAt: string) => ({ id: id(501), phase: 'requirements' as const, requestedBy: SUE, requestedByName: 'Sue Security', requestedOf: [], createdAt, closedAt: null })
  const words = (history: Partial<SpecApprovals['history']>) => {
    const step = stepsOf(view({}, { history: { approvals: [], reopens: [], reviewRequests: [], sendBacks: [back], ...history } }), WORDS)[0]!
    const { key, values } = stepWords(step, (iso) => iso.slice(0, 10))
    return en(key, values)
  }

  test('says who sent it back until somebody asks for a review again or approves', () => {
    const sentBack = 'Sent back by Sue Security on 2026-12-02. The reason is in the comments. Change the text, then request a review again.'
    expect(words({})).toBe(sentBack)
    expect(words({ reviewRequests: [asked('2026-12-02T10:00:00.000Z')], approvals: [approval(1, { createdAt: '2026-12-02T09:00:00.000Z' })] })).toBe(sentBack)
    expect(words({ reviewRequests: [asked('2026-12-02T12:00:00.000Z')] })).not.toContain('Sent back')
    expect(words({ approvals: [approval(1, { createdAt: '2026-12-02T12:00:00.000Z' })] })).not.toContain('Sent back')
    expect(words({ sendBacks: [{ ...back, phase: 'design' }] })).not.toContain('Sent back')
  })
})

describe('a review that was asked for', () => {
  const asked = { id: id(501), phase: 'requirements' as const, requestedBy: SUE, requestedByName: 'Sue Security', requestedOf: [{ userId: LENA, displayName: 'Lena Legal' }, { userId: SAM, displayName: 'Sam Safe' }], createdAt: AT, closedAt: null }
  const words = (approvals: SpecPhaseApproval[]) => {
    const { key, values } = stepWords(stepsOf(view({ reviewRequests: [asked], approvals }), WORDS)[0]!, (iso) => iso.slice(0, 10))
    return en(key, values)
  }

  test('names who has not approved the text yet, and nobody once all of them have', () => {
    expect(words([])).toBe('In review: asked Lena Legal, Sam Safe')
    expect(words([approval(1)])).toBe('In review: asked Sam Safe')
    expect(words([approval(1, { outdated: true })])).toBe('In review: asked Lena Legal, Sam Safe')
    expect(words([approval(1), approval(2, { userId: SUE, displayName: 'Sue Security', standingInFor: { userId: SAM, displayName: 'Sam Safe' } })])).toBe('Waiting for approval')
  })
})

describe('an approved phase', () => {
  const words = (approvals: SpecPhaseApproval[]) => {
    const { key, values } = stepWords(stepsOf(view({ state: 'approved', approvedAt: AT, approvals }), WORDS)[0]!, (iso) => iso.slice(0, 10))
    return en(key, values)
  }

  test('names who approved in several steps once, and each deleted account', () => {
    const business = { id: 'business', name: 'Business' }
    const sam = approval(3, { userId: SAM, displayName: 'Sam Safe', step: { id: 'security', name: 'Security' } })
    expect(words([approval(1), approval(2, { step: business }), sam])).toBe('Approved by Lena Legal, Sam Safe on 2026-12-02')
    expect(words([approval(1), approval(2, { step: business, standingInFor: { userId: SUE, displayName: 'Sue Security' } })])).toBe('Approved by Lena Legal, Lena Legal for Sue Security on 2026-12-02')
    expect(words([approval(1, { userId: null, displayName: null }), approval(2, { userId: null, displayName: null })])).toBe('Approved by Someone, Someone on 2026-12-02')
  })
})

describe('a refusal in the Approve dialog', () => {
  const now = (openComments: number, points: number | null = null) => waitingOf({ pendingSuggestions: 0, openComments }, points, null)
  const refused = (code: string) => approvalProblem({ status: 409, code })

  test('about comments or points goes when their number changes, and stays while it does not', () => {
    const comments = refused('open_comments')
    expect(standingRefusal(comments, now(1), now(1))).toBe(comments)
    expect(standingRefusal(comments, now(1), now(0))).toBeNull()
    expect(standingRefusal(refused('open_points'), now(0, 2), now(0, 1))).toBeNull()
  })

  test('about anything else stays', () => {
    const stale = refused('stale_revision')
    expect(standingRefusal(stale, now(1), now(0))).toBe(stale)
    expect(standingRefusal(null, now(1), now(0))).toBeNull()
  })
})

describe('the buttons of a phase', () => {
  // WCAG 2.5.3: somebody who speaks to the computer says what the button shows
  test('are called what they show, and the file', () => {
    for (const action of ['approve', 'approveAgain', 'finish', 'reopen', 'requestReview', 'sendBack', 'skip', 'withdraw'])
      expect(en(`specs.approvals.actions.${action}File`, { file: 'design.md' })).toStartWith(en(`specs.approvals.actions.${action}`, {}))
  })
})

describe('the Approvals panel with steps', () => {
  test('the policy as its steps in order, by phase where they differ', () => {
    expect(textOf(render(<PolicySummary policy={POLICY} phases={['requirements', 'design', 'tasks']} />))).toBe('Legal (1), then Security (2), then Business (1)')
    const own: ApprovalPolicy = { ...POLICY, steps: [step('Legal', 1), step('Security', 2), step('Privacy', 2)], phases: { tasks: { approverRoles: ['owner'], approvers: [], required: 2 } } }
    expect(textOf(render(<PolicySummary policy={own} phases={['requirements', 'design', 'tasks']} />))).toBe('Requirements, Design: Legal (1), then Security (1) and Privacy (1) Tasks: 2 approvals, no steps')
  })

  test('the history says the step of an approval, who sent the phase back, and why the system took approvals back', () => {
    const gone = (n: number, withdrawReason: SpecPhaseApproval['withdrawReason']) => approval(n, { createdAt: `2026-12-02T0${n}:00:00.000Z`, withdrawnAt: `2026-12-02T0${n}:30:00.000Z`, withdrawnBy: null, withdrawReason })
    const value = view({}, {
      history: {
        approvals: [approval(1, { note: 'Fine' }), gone(2, 'policy_changed'), gone(3, 'text_changed'), gone(4, 'sent_back')],
        reopens: [],
        reviewRequests: [],
        sendBacks: [{ id: id(500), phase: 'requirements', sentBy: SUE, sentByName: 'Sue Security', source: 'person', stepName: 'Security', threadId: null, createdAt: '2026-12-02T11:00:00.000Z' }],
      },
    })
    const text = textOf(render(<ApprovalsHistory approvals={value} now={NOW} />))
    expect(text).toContain('Lena Legal approved Requirements in Legal')
    expect(text).toContain('Sue Security sent Requirements back from Security')
    expect(text).toContain('The approval of Lena Legal on Requirements was withdrawn: it no longer fitted the changed approval settings')
    expect(text).toContain('The approval of Lena Legal on Requirements was withdrawn: the text changed')
    expect(text).toContain('The approval of Lena Legal on Requirements was withdrawn: a step sent the file back')
    expect(text).not.toContain('withdrew their approval')
    expect(text).not.toContain('requirements.md')
  })

  test('a history that is as long as one answer says that older ones are in the audit log', () => {
    const of = (count: number) => textOf(render(<ApprovalsHistory approvals={view({}, { history: { approvals: Array.from({ length: count }, (_, i) => approval(i + 1)), reopens: [], reviewRequests: [] } })} now={NOW} />))
    expect(of(APPROVAL_LIMITS.historyListed - 1)).not.toContain('Older ones')
    expect(of(APPROVAL_LIMITS.historyListed)).toContain('The newest 200 approvals, reopenings and returns are listed here. Older ones are kept in the audit log.')
  })

  test('IMP-1: an approval says how many entries of its impact report nobody had looked at, with a way to the report', () => {
    const value = view({}, { history: { approvals: [approval(1, { impact: { open: 2, isOld: true } }), approval(2, { impact: { open: 0, isOld: false } }), approval(3)], reopens: [], reviewRequests: [] } })
    const html = render(<ApprovalsHistory approvals={value} now={NOW} impactHref={(approvalId) => `/impact?approval=${approvalId}`} />)
    expect([...html.matchAll(/data-history-impact="(\d+)"/g)].map((m) => m[1]).sort()).toEqual(['0', '2'])
    expect([...html.matchAll(/href="(\/impact[^"]+)"/g)].map((m) => m[1]).sort()).toEqual([`/impact?approval=${id(101)}`, `/impact?approval=${id(102)}`])
    expect(textOf(html)).toContain(en('specs.approvals.history.impactOld'))
    // without a page to go to (the switch is off) the line stays and the link does not
    const bare = render(<ApprovalsHistory approvals={value} now={NOW} />)
    expect(bare).toContain('data-history-impact="2"')
    expect(bare).not.toContain('data-history-impact-link')
  })
})

describe('the fields of a policy', () => {
  const people: PolicyCandidate[] = [{ userId: LENA, displayName: 'Lena Legal', role: 'editor' }, { userId: SAM, displayName: 'Sam <script>', role: 'editor' }]
  const fields = (policy: ApprovalPolicy, extra: Partial<PolicyFieldsProps> = {}) =>
    render(<PolicyFields draft={draftOf(policy)} onChange={() => undefined} candidates={people} phases={['requirements', 'design', 'tasks']} short={shortOf(draftOf(policy), people)} stepsAllowed peopleHint="Editors can be named." {...extra} />)

  test('a rule that is not on the page and lacks something is named: it keeps Save off', () => {
    const nameless = { ...draftOf(POLICY), phases: { design: { approverRoles: [], approvers: [], required: 1, steps: [{ id: 'step-1', name: '', together: false, approverRoles: [], approvers: [], required: 1 }] } } }
    const html = render(<PolicyFields draft={nameless} onChange={() => undefined} candidates={people} phases={['requirements', 'design', 'tasks']} short={[]} stepsAllowed peopleHint="" />)
    expect(textOf(html)).toContain('Something is missing in the settings of Design.')
    expect(textOf(fields(POLICY))).not.toContain('Something is missing')
  })

  test('people who cannot be read: whoever is named stays named, and nobody is called gone', () => {
    const named = { ...draftOf(POLICY), rule: { ...draftOf(POLICY).rule, steps: null, approvers: [LENA] } }
    const draw = (candidates: PolicyCandidate[] | null, notRead: string | null) => render(
      <PeopleNotRead.Provider value={notRead}>
        <PolicyFields draft={named} onChange={() => undefined} candidates={candidates} phases={['requirements', 'design', 'tasks']} short={[]} stepsAllowed peopleHint="" />
      </PeopleNotRead.Provider>,
    )
    const unread = textOf(draw(null, 'The people could not be read.'))
    expect(unread).toContain('The people could not be read.')
    expect(unread).not.toContain(en('specs.approvals.policy.loadingPeople'))
    expect(unread).not.toContain(en('specs.approvals.policy.nobodyToName'))
    expect(textOf(draw(null, null))).toContain(en('specs.approvals.policy.loadingPeople'))
    expect(textOf(draw(people, null))).toContain('Lena Legal')
  })

  test('the line for what is wrong with a name is there before it says anything, so that no button moves under the pointer', () => {
    const html = fields({ ...POLICY, steps: [step('Legal', 1)] })
    expect(html).toMatch(/<p id="[^"]+-name-fault" class="[^"]*min-h-5[^"]*"><\/p>/)
  })

  test('one list: the roles, the people, the number and the offer of steps', () => {
    const html = fields(DEFAULT_APPROVAL_POLICY, { short: [] })
    expect(html).toContain('data-policy-use-steps')
    expect(html).not.toContain('data-policy-step=')
    expect(html).not.toContain('data-policy-step-rules')
    expect(html).not.toContain('<script>')
    expect((html.match(/data-policy-person=/g) ?? []).length).toBe(2)
  })

  test('in a personal space only what must be settled first, unless the rule there asks for more than its one person can give', () => {
    const alone = (policy: ApprovalPolicy) => fields(policy, { short: [], alone: true })
    const plain = alone(DEFAULT_APPROVAL_POLICY)
    expect(plain).toContain('data-policy-block="suggestions"')
    expect(plain).not.toMatch(/data-policy-(scope|use-steps|person)/)
    // rules from a template, or from before: they can be seen and changed
    for (const policy of [{ ...DEFAULT_APPROVAL_POLICY, required: 2 }, { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['editor' as const] }]) expect(alone(policy)).toContain('data-policy-person=')
    expect(alone({ ...POLICY, steps: [step('Legal', 1)] })).toContain('data-policy-step=')
  })

  test('REG-1.3: open points among what blocks an approval, as the policy has it, only while they are switched on', () => {
    const box = (policy: ApprovalPolicy, openPoints: boolean) => /<input[^>]*data-policy-block="open-points"[^>]*>/.exec(fields(policy, { short: [], openPoints }))?.[0] ?? null
    expect(box(DEFAULT_APPROVAL_POLICY, true)).toContain('checked')
    expect(box({ ...DEFAULT_APPROVAL_POLICY, blockOnOpenPoints: false }, true)).not.toContain('checked')
    const { blockOnOpenPoints: _, ...older } = DEFAULT_APPROVAL_POLICY
    expect(box(older, true)).not.toContain('checked')
    expect(box(DEFAULT_APPROVAL_POLICY, false)).toBeNull()
    expect(textOf(fields(DEFAULT_APPROVAL_POLICY, { short: [], openPoints: true }))).toContain('Open points about the spec block an approval')
  })

  test('IMP-1: the look at the impact, off unless the policy asks for it, only while the tab is switched on; said in the summary', () => {
    const on: ApprovalPolicy = { ...DEFAULT_APPROVAL_POLICY, requireImpactLookedAt: true }
    const box = (policy: ApprovalPolicy, impact: boolean) => /<input[^>]*data-policy-block="impact"[^>]*>/.exec(fields(policy, { short: [], impact }))?.[0] ?? null
    expect(box(DEFAULT_APPROVAL_POLICY, true)).not.toContain('checked')
    expect(box(on, true)).toContain('checked')
    expect(box(on, false)).toBeNull()
    const summary = (policy: ApprovalPolicy) => textOf(render(<PolicySummary policy={policy} />))
    expect(summary(on)).toContain(en('specs.impact.policy.summary'))
    expect(summary(DEFAULT_APPROVAL_POLICY)).not.toContain(en('specs.impact.policy.summary'))
  })

  test('IMP-4: a plan for breaking changes, off unless the policy asks for it, only while the switch is on; said in the summary', () => {
    const on: ApprovalPolicy = { ...DEFAULT_APPROVAL_POLICY, requireBreakingChangePlans: true }
    const box = (policy: ApprovalPolicy, plans: boolean) => /<input[^>]*data-policy-block="breaking-change-plans"[^>]*>/.exec(fields(policy, { short: [], plans }))?.[0] ?? null
    expect(box(DEFAULT_APPROVAL_POLICY, true)).not.toContain('checked')
    expect(box(on, true)).toContain('checked')
    expect(box(on, false)).toBeNull()
    const summary = (policy: ApprovalPolicy) => textOf(render(<PolicySummary policy={policy} />))
    expect(summary(on)).toContain(en('specs.apiCallers.policy.summary'))
    expect(summary(DEFAULT_APPROVAL_POLICY)).not.toContain(en('specs.apiCallers.policy.summary'))
  })

  test('a guest who may approve is named with their mail domain and the files they were invited for (SGN-2)', () => {
    const guest: PolicyCandidate = { userId: SUE, displayName: 'Sue Client', role: 'guest', guest: { domain: 'client.test', phases: ['requirements', 'tasks'] } }
    const text = textOf(fields(DEFAULT_APPROVAL_POLICY, { short: [], candidates: [...people, guest] }))
    expect(text).toContain('Sue Client · Guest, client.test, for Requirements, Tasks')
    expect(text).toContain('Lena Legal · Editor')
  })

  test('steps: every control has a name that says its step; the ends cannot be passed; the settings for all steps are there', () => {
    const html = fields(POLICY)
    expect([...html.matchAll(/data-policy-step="(\w+)" data-step-turn="(\d)"/g)].map((m) => `${m[2]} ${m[1]}`)).toEqual(['1 legal', '2 security', '3 business'])
    for (const name of ['Move Security earlier', 'Move Security later', 'Remove the step Security']) expect(html).toContain(`aria-label="${name}"`)
    const button = (label: string) => new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)![0]
    expect(button('Move Legal earlier')).toContain('disabled=""')
    expect(button('Move Legal later')).not.toContain('disabled=""')
    expect(button('Move Business later')).toContain('disabled=""')
    // the first step cannot run with one above it
    expect((html.match(/data-step-together/g) ?? []).length).toBe(2)
    expect(html).toContain('data-policy-step-rules')
  })

  test('a step nobody can complete is said, with its numbers, in a live region', () => {
    const html = fields(POLICY)
    expect(/role="status"[^>]*data-policy-short="[1-9]"/.test(html)).toBe(true)
    expect(textOf(html)).toContain('Security needs people who are needed in another step too. One person counts in one step only.')
    const alone = { ...POLICY, steps: [step('Legal', 1, { approverRoles: ['owner'], required: 2 })] }
    expect(textOf(fields(alone))).toContain('Nobody can complete Legal. Approvals it needs: 2. People who can approve there: 0.')
  })

  test('a step that only a guest invited for one document could do says which documents they may not approve', () => {
    const guest: PolicyCandidate = { userId: SUE, displayName: 'Sue Client', role: 'guest', guest: { domain: 'client.test', phases: ['requirements'] } }
    const client = { ...POLICY, steps: [step('Client', 1, { approverRoles: [], approvers: [SUE] })] }
    const everyone = [...people, guest]
    const text = textOf(fields(client, { candidates: everyone, short: shortOf(draftOf(client), everyone, ['requirements', 'design', 'tasks']) }))
    expect(text).toContain('Nobody can complete Client. Approvals it needs: 1. People who can approve there: 0.')
    expect(text).toContain('Sue Client is a guest who may not approve Design or Tasks. Under Set up, name somebody else there.')
  })

  test('a guest who is named and whose access is over: by name, counted nowhere, and only where they are named', () => {
    const gone: PolicyCandidate = { userId: SUE, displayName: 'Sue Client', gone: { guestDomain: 'client.test' } }
    const everyone = [...people, gone]
    const list: ApprovalPolicy = { ...DEFAULT_APPROVAL_POLICY, approverRoles: [], approvers: [SUE] }
    const text = textOf(fields(list, { candidates: everyone, short: [] }))
    expect(text).toContain('Sue Client · Guest, client.test, may not approve at the moment')
    expect(text).not.toContain('Someone')
    expect(shortOf(draftOf(list), everyone)).toEqual([{ scope: null, step: null, people: 0, required: 1, shared: false }])
    expect(textOf(fields(DEFAULT_APPROVAL_POLICY, { candidates: everyone, short: [] }))).not.toContain('Sue Client')
    // the name of a step's person, where the list is folded
    const client = { ...POLICY, steps: [step('Client', 1, { approverRoles: [], approvers: [SUE] })] }
    expect(textOf(fields(client, { candidates: everyone }))).toContain('1 person named: Sue Client')
    // the account was deleted
    expect(textOf(fields(list, { candidates: people, short: [] }))).toContain('Someone · no longer an Editor')
  })

  test('the kill switch off: no steps are offered; the ones there are are shown and can go', () => {
    expect(fields(DEFAULT_APPROVAL_POLICY, { stepsAllowed: false, short: [] })).not.toContain('data-policy-use-steps')
    const html = fields(POLICY, { stepsAllowed: false })
    expect(html).not.toContain('data-policy-add-step')
    expect(html).toContain('data-policy-use-list')
    expect(/<input[^>]*data-step-name[^>]*>/.exec(html)![0]).toContain('disabled=""')
  })
})

describe('the Approvals tab of a project', () => {
  const template: ApprovalTemplate = { id: id(700), name: 'With Legal', policy: POLICY, projects: 2, updatedAt: AT, updatedBy: LENA }
  const tab = (extra: Partial<Parameters<typeof ApprovalsSettingsView>[0]> = {}) => render(<ApprovalsSettingsView templates={[template]} chosen={null} canChoose canManage onChoose={() => undefined} onOpen={() => undefined} {...extra} />)

  test('Standard is always there; the chosen template says its steps', () => {
    expect(textOf(tab())).toContain('One approval by an Owner or Admin of the project.')
    const chosen = tab({ chosen: template.id })
    expect(chosen).toContain(`data-approval-default="${template.id}"`)
    expect(textOf(chosen)).toContain('Legal (1), then Security (2), then Business (1)')
    expect(textOf(chosen)).toContain('New specs of 2 projects start with it.')
    expect(textOf(tab({ templates: [] }))).toContain('No templates yet.')
  })

  test('#1118: with 50 templates New template is off, and the page says why', () => {
    const fifty = Array.from({ length: 50 }, (_, n) => ({ ...template, id: id(800 + n), name: `Template ${n + 1}` }))
    const html = tab({ templates: fifty })
    expect(/<button[^>]*data-approval-template-new[^>]*>/.exec(html)![0]).toContain('disabled=""')
    expect(textOf(html)).toContain('There are already 50 approval templates. Delete one to make another.')
    // one fewer: the button works and nothing is said; somebody who may not make templates is told nothing either
    const fewer = tab({ templates: fifty.slice(1) })
    expect(/<button[^>]*data-approval-template-new[^>]*>/.exec(fewer)![0]).not.toContain('disabled=""')
    expect(fewer).not.toContain('data-approval-templates-full')
    expect(tab({ templates: fifty, canManage: false })).not.toContain('data-approval-templates-full')
  })

  test('someone who may only read sees the choice and the list, and no buttons', () => {
    const html = tab({ canChoose: false, canManage: false })
    expect(/<select[^>]*data-approval-default-choice[^>]*>/.exec(html)![0]).toContain('disabled=""')
    expect(textOf(html)).toContain('Only Admins and Owners of the project can change this.')
    expect(html).not.toContain('data-approval-template-new')
    expect(html).not.toContain('data-approval-template-edit')
    expect(tab()).toContain('aria-label="Edit With Legal"')
  })

  test('the refusals about a template have their own sentences', () => {
    expect(templateProblem({ status: 409, code: 'conflict', details: { reason: 'name_taken' } })).toEqual({ key: 'specs.approvals.templates.errors.nameTaken' })
    expect(templateProblem({ status: 422, code: 'limit_reached', details: { limit: 'approval_templates', max: 50 } })).toEqual({ key: 'specs.approvals.templates.errors.full', values: { max: 50 } })
    expect(templateProblem({ status: 422, code: 'not_enough_approvers' }).key).toBe('specs.approvals.errors.notEnoughApprovers')
  })
})

test('the name of each button for a screen reader starts with the words that it shows', () => {
  const words = { file: 'design.md', name: 'Kim Example' }
  for (const [label, shown] of [
    ['specs.approvals.actions.approveFile', 'specs.approvals.actions.approve'],
    ['specs.approvals.actions.approveAgainFile', 'specs.approvals.actions.approveAgain'],
    ['specs.approvals.actions.sendBackFile', 'specs.approvals.actions.sendBack'],
    ['specs.approvals.actions.finishFile', 'specs.approvals.actions.finish'],
    ['specs.approvals.actions.withdrawFile', 'specs.approvals.actions.withdraw'],
    ['specs.approvals.actions.reopenFile', 'specs.approvals.actions.reopen'],
    ['specs.approvals.actions.requestReviewFile', 'specs.approvals.actions.requestReview'],
    ['specs.approvals.actions.skipFile', 'specs.approvals.actions.skip'],
    ['specs.deputies.approve.actionFile', 'specs.deputies.approve.action'],
    ['specs.deputies.approve.withdrawFile', 'specs.deputies.approve.withdraw'],
  ] as const) expect(en(label, words)).toStartWith(en(shown, words))
})

describe('a deputy (SGN-8)', () => {
  const KIM = id(21)
  const until = { userId: KIM, displayName: 'Kim Example', until: '2027-01-25' }
  const byDana = approval(1, { userId: SAM, displayName: 'Dana Example', standingInFor: { userId: KIM, displayName: 'Kim Example' } })

  test('the bar says for whom and until when, and so does the button', () => {
    const html = bar(view({ mayApprove: true, standsInFor: until, steps: [status('Legal', 'open', { mine: true, mayApprove: true, standsInFor: until })] }))
    expect(textOf(html)).toContain('You stand in for Kim Example until Jan 25, 2027')
    expect(textOf(html)).toContain('Approve for Kim Example')
    expect(actionsIn(html)).toEqual(['approve: Approve for Kim Example: Requirements'])
    // their own right: nothing about anybody else
    const own = bar(view({ mayApprove: true, steps: [status('Legal', 'open', { mine: true, mayApprove: true })] }))
    expect(own).not.toContain('data-step-stands-in')
    expect(actionsIn(own)).toEqual(['approve: Approve Requirements'])
    // somebody whose name is gone
    expect(textOf(bar(view({ mayApprove: true, standsInFor: { ...until, displayName: null } })))).toContain('Approve for Someone')
  })

  test('an approved phase names both; the person reads who approved for them and may take it back', () => {
    const approved = bar(view({ state: 'approved', approvedAt: AT, approvals: [byDana] }))
    expect(textOf(approved)).toContain('Dana Example for Kim Example')
    const kim = bar(view({ approvals: [byDana], approvedByMe: true, approvedForMe: { userId: SAM, displayName: 'Dana Example' } }), KIM)
    expect(textOf(kim)).toContain('Dana Example approved for you')
    expect(actionsIn(kim)).toEqual(['withdraw: Withdraw the approval for me: Requirements, approved by Dana Example'])
    // Dana takes back "my approval", as anybody
    expect(actionsIn(bar(view({ approvals: [byDana], approvedByMe: true })))).toEqual(['withdraw: Withdraw my approval of Requirements'])
  })

  test('an approval of an earlier text is the person\'s too, and what their deputy approved then', () => {
    const [own] = stepsOf(view({ approvals: [approval(2, { userId: KIM, displayName: 'Kim Example', outdated: true }), { ...byDana, outdated: true }] }), WORDS, KIM)
    expect(own!.outdatedNames).toEqual(['Kim Example', 'Dana Example for Kim Example'])
    expect(stepsOf(view({ approvals: [{ ...byDana, outdated: true }] }), WORDS, KIM)[0]!.myOutdated).toEqual({ versionId: byDana.versionId })
    expect(stepsOf(view({ approvals: [{ ...byDana, outdated: true }] }), WORDS, SAM)[0]!.myOutdated).toEqual({ versionId: byDana.versionId })
    expect(stepsOf(view({ approvals: [{ ...byDana, outdated: true }] }), WORDS, SUE)[0]!.myOutdated).toBeNull()
  })

  test('a signed approval of an earlier text is not counted, also in a phase without steps', () => {
    const counts = (approvals: SpecPhaseApproval[]) => { const [own] = stepsOf(view({ approvals, steps: undefined, progress: undefined }), WORDS, KIM); return [own!.count, own!.outdatedNames] }
    expect(counts([approval(1, { outdated: true }), approval(2)])).toEqual([1, ['Lena Legal']])
    expect(counts([approval(1), approval(2)])).toEqual([2, []])
  })

  test('#1118: somebody who approved in two steps is one name on the banner of the approved document, as on the bar', () => {
    // the policy allowed one person in several steps: Lena approved in the first and in the last
    const given = [approval(1), approval(2, { userId: SAM, displayName: 'Sam Security' }), approval(3)]
    expect(approverNames(given, WORDS)).toEqual(['Lena Legal', 'Sam Security'])
    expect(stepsOf(view({ state: 'approved', approvedAt: AT, approvals: given }), WORDS, SUE)[0]!.names).toEqual(['Lena Legal', 'Sam Security'])
  })

  test('#1118: a changed text is news for the bar while an approval does not say "an earlier text" yet, with steps and without', () => {
    const plain = (approvals: SpecPhaseApproval[]) => view({ approvals, steps: undefined, progress: undefined })
    // without steps and signatures the approval goes on counting, and the bar has to say so: the page reads it again
    expect(textChangeShows(plain([approval(1)]), id(300))).toBe(true)
    expect(textChangeShows(plain([approval(1, { earlierText: true }), approval(2)]), id(300))).toBe(true)
    // every approval says so already: a further change of the text has nothing new for the bar
    expect(textChangeShows(plain([approval(1, { earlierText: true })]), id(300))).toBe(false)
    // nobody approved, another document, or a phase that is not the current one
    expect(textChangeShows(plain([]), id(300))).toBe(false)
    // the first words in an empty document: it can be reviewed now, and is no longer skipped
    const starter = (more: object) => ({ phases: plain([]).phases.map((p) => ({ ...p, starter: true, pendingSuggestions: 0, ...more })) })
    expect([textChangeShows(starter({}), id(300)), textChangeShows(starter({}), id(301)), textChangeShows(starter({ state: 'waiting' }), id(300)), textChangeShows(starter({ starter: false }), id(300))]).toEqual([true, false, false, false])
    expect(textChangeShows(plain([approval(1)]), id(301))).toBe(false)
    expect(textChangeShows({ phases: plain([approval(1)]).phases.map((p) => ({ ...p, state: 'approved' as const })) }, id(300))).toBe(false)
    // in steps and with a signature an approval is for the exact text, as before
    expect(textChangeShows(view({ approvals: [approval(1, { earlierText: true })] }), id(300))).toBe(true)
  })

  test('the Approve dialog says it for the step that is chosen', () => {
    const [phase] = stepsOf(view({ mayApprove: true, standsInFor: until, steps: [status('Legal', 'open', { mayApprove: true, standsInFor: until }), status('Security', 'open', { mayApprove: true })] }), WORDS, SAM)
    const said = (stepId?: string) => textOf(render(<ApproveSummary step={phase!} policy={POLICY} revision={3} stepId={stepId} />))
    expect(said('legal')).toContain('You stand in for Kim Example until Jan 25, 2027. The approval in Legal names both of you.')
    expect(said('security')).not.toContain('stand in')
    expect(said()).toContain('You stand in for Kim Example until Jan 25, 2027. The approval names both of you.')
  })

  test('the history names both, of an approval, a reopen and a phase sent back, and who took it back', () => {
    const standingInFor = { userId: KIM, displayName: 'Kim Example' }
    const history: SpecApprovals['history'] = {
      approvals: [{ ...byDana, withdrawnAt: AT, withdrawnBy: KIM, withdrawReason: 'withdrawn' }, approval(3, { userId: SAM, displayName: 'Dana Example', standingInFor, withdrawnAt: AT, withdrawnBy: SAM, withdrawReason: 'withdrawn' })],
      reopens: [{ id: id(400), phase: 'design', phases: ['design'], cause: 'person', source: 'person', reopenedBy: SAM, reopenedByName: 'Dana Example', standingInFor, reason: 'New limits', createdAt: AT }],
      sendBacks: [{ id: id(401), phase: 'design', source: 'person', sentBy: SAM, sentByName: 'Dana Example', standingInFor, stepName: 'Legal', threadId: null, createdAt: AT }],
      reviewRequests: [],
    }
    const text = textOf(render(<ApprovalsHistory approvals={view({}, { history })} now={NOW} />))
    expect(text).toContain('Kim Example withdrew the approval of Requirements that Dana Example gave for them')
    expect(text).toContain('Dana Example for Kim Example withdrew their approval of Requirements')
    expect(text).toContain('Dana Example for Kim Example approved')
    expect(text).toContain('Dana Example for Kim Example reopened')
    expect(text).toContain('Dana Example for Kim Example sent')
  })
})
