/**
 * SPC-07 on the spec page, as data: the workflow bar's steps from SPC-07's `GET …/approvals` (one step per phase of the
 * flow, in `flowPhases` order, with what the person may do on it), the status line, the Approvals panel's history, and
 * the sentences of the approval routes' refusals. The server decides every right (`mayApprove`, `mayReopen`,
 * `mayManagePolicy`, `mayRequestReview`); the views only show what it says.
 */
import { APPROVAL_LIMITS, type ApprovalSignature, type ApprovedContract, type RehearsalState, type Spec, type SpecApprovals, type SpecApprovalStepStatus, type SpecPhase, type SpecPhaseApproval, type SpecPhaseReopen, type SpecPhaseStatus, type UntilPerson, type WithdrawReason } from '@nexgile/platform-client'
import { ruleOfPhase } from '@nexgile/spec-model/approval-steps'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { formatList } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, detailStrings, reasonOf } from '../../shell/errors'
import { documentFileName, phaseOf, phaseWords, type DocumentName } from '../phase'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/**
 * Whether a change of this document's text changes what the bar says about the approvals of the current phase, so
 * that the page reads them again. In steps and with signatures an approval is for the exact text. Without either it
 * goes on counting and the bar says "Approved an earlier text, which still counts": that is news once, for each
 * approval that does not say so yet. The first words in a document that held its template only are news too: there is
 * something to review now, and "Skip" becomes "Approve".
 */
export const textChangeShows = (approvals: Pick<SpecApprovals, 'phases'>, documentId: string | undefined): boolean =>
  approvals.phases.some((p) => p.state === 'current' && p.documentId === documentId && (unwritten(p) || (p.approvals.length > 0 && (p.steps !== undefined || p.approvals.some((a) => a.signature || !a.earlierText)))))

/** `waiting`: an earlier phase is not approved yet; `inReview`: the current phase, with open review requests. */
export type StepState = 'waiting' | 'current' | 'inReview' | 'approved'

export type StepAction = 'approve' | 'sendBack' | 'withdraw' | 'finish' | 'reopen' | 'requestReview'

export interface StepView {
  phase: SpecPhase
  file: string
  /** 1-based, for "1." in the bar. */
  number: number
  state: StepState
  documentId: string | null
  /** Open approvals (of the current phase: towards `required`; of an approved one: who approved it). */
  count: number
  required: number
  /** Their names, in the order they approved ("Someone" for a deleted account). */
  names: string[]
  approvedAt: string | null
  /** The people asked to review (open requests) who have not approved yet, without repeats. */
  reviewers: string[]
  /** What the person may do on this step now, in the bar's order. */
  actions: StepAction[]
  /** The document's revision, its pending suggestions and open comments (the Approve dialog). */
  revision: number | null
  /** The current document still holds the template it started with: there is nothing to approve yet. */
  starter: boolean
  pendingSuggestions: number
  openComments: number
  /** TRC-2: how many sources of the phase changed since somebody looked at them. */
  changedSources: number
  /** TRC-7: how many requirements have no source; 0 where the project does not ask for one. */
  withoutSource: number
  /** REG-3: how many places rest on a draft, on a replaced file, or on one that looks like either. */
  restsOn?: SpecPhaseStatus['restsOn']
  /** DSI-1: the spec's API contracts, on its Design phase. */
  contracts: NonNullable<SpecPhaseStatus['contracts']>
  /** SGN-1: the policy's steps of this phase with where each stands (none for a phase of one list). */
  steps: SpecApprovalStepStatus[]
  /** The names of the steps before the person's own that are not done yet, while they wait for their turn. */
  waitsFor: string[]
  /** SGN-8: whom an approval of the person is for, and until which day they stand in for them. */
  standsInFor: UntilPerson | null
  /** SGN-8: who approved for the person while they were away; Withdraw takes that approval back. */
  approvedForMe: string | null
  /** The people whose approval was for an earlier text, and the person's own: what they approved then. */
  outdatedNames: string[]
  myOutdated: { versionId: string } | null
  /** The people who approved an earlier text, where that counts all the same. */
  earlierNames: string[]
  /** SGN-1: who sent the phase back, and when, until somebody asks for a review or approves: it waits for its author. */
  sentBack: { name: string; at: string } | null
}

/** A name to show: the display name, else `someone` ("Someone"). */
export function nameOf(name: string | null | undefined, someone: string): string {
  const trimmed = name?.trim()
  return trimmed ? trimmed : someone
}

/** The words around a name: "Someone" for a deleted account, and how a guest reads ("Bo Doe (guest, client.test)"). */
export interface NameWords {
  someone: string
  guest(name: string, domain: string): string
  /** "Dana for Kim": a deputy, and whom they stood in for. */
  deputy(name: string, person: string): string
  /** What a document is called; without it, its file. */
  document?: DocumentName
}

/**
 * Who gave an approval, or was asked for one: a guest with their mail domain, and that they are a guest (SGN-2); a
 * deputy with the person they stood in for (SGN-8).
 */
export function approverName(person: { displayName: string | null; guest?: { domain: string }; standingInFor?: { displayName: string | null } }, words: NameWords): string {
  const name = nameOf(person.displayName, words.someone)
  if (person.standingInFor) return words.deputy(name, nameOf(person.standingInFor.displayName, words.someone))
  return person.guest ? words.guest(name, person.guest.domain) : name
}

/** The names of the people behind approvals, in their order. Who approved in several steps (a policy may allow it) is named once: on the bar, and on the banner of the approved document. */
export function approverNames(approvals: SpecPhaseStatus['approvals'], words: NameWords): string[] {
  const seen = new Set<string>()
  return approvals.flatMap((a) => {
    const key = a.userId && `${a.userId} ${a.standingInFor?.userId ?? ''}`
    if (key && seen.has(key)) return []
    if (key) seen.add(key)
    return [approverName(a, words)]
  })
}

function stepState(status: SpecPhaseStatus): StepState {
  if (status.state === 'approved') return 'approved'
  if (status.state === 'waiting') return 'waiting'
  return stillAsked(status).length > 0 ? 'inReview' : 'current'
}

/** The people asked to review who have not approved the text as it is now: a request stays open until the phase is approved. */
function stillAsked(status: SpecPhaseStatus): SpecPhaseStatus['reviewRequests'][number]['requestedOf'] {
  const given = new Set(status.approvals.filter((a) => !a.outdated).flatMap((a) => [a.userId, a.standingInFor?.userId]))
  return status.reviewRequests.flatMap((request) => request.requestedOf).filter((person) => !given.has(person.userId))
}

/** The document still holds its template, and no suggestion would fill it. */
export function unwritten(status: Pick<SpecPhaseStatus, 'starter' | 'pendingSuggestions'>): boolean {
  return status.starter === true && status.pendingSuggestions === 0
}

/**
 * Where whoever writes goes from a page that is agreed (QAL-1): the document that is in turn now, while nothing is written in it. Without it the
 * agreed page asks for smaller things, such as tests, and the way on is one word in the line of the phases.
 */
export function nextToWrite(steps: readonly StepView[], shown: SpecPhase | null | undefined): StepView | null {
  if (steps.find((step) => step.phase === shown)?.state !== 'approved') return null
  return steps.find((step) => step.state === 'current' && unwritten(step)) ?? null
}

/** In a personal space nobody else is there to ask for a review or to send a document back to. */
export const withNobodyElse = (approvals: SpecApprovals): SpecApprovals => ({ ...approvals, mayRequestReview: false, phases: approvals.phases.map((phase) => ({ ...phase, maySendBack: false })) })

function actionsOf(status: SpecPhaseStatus, approvals: SpecApprovals): StepAction[] {
  if (status.state === 'approved') return status.mayReopen ? ['reopen'] : []
  if (status.state !== 'current') return []
  const out: StepAction[] = []
  if (status.mayApprove) out.push('approve')
  if (status.maySendBack) out.push('sendBack')
  // `required` was lowered to (or below) the open approvals: an approver completes the phase
  if (status.mayFinish) out.push('finish')
  if (status.approvedByMe) out.push('withdraw')
  // an unwritten document can be approved (a team that needs no design goes on), but there is nothing in it to review
  if (approvals.mayRequestReview && !unwritten(status)) out.push('requestReview')
  return out
}

/** The workflow bar's steps; none for a Quick spec. `userId`: who looks, for their own approval of an earlier text. */
export function stepsOf(approvals: SpecApprovals, words: NameWords, userId?: string): StepView[] {
  if (!approvals.gated) return []
  const documentName = words.document ?? documentFileName
  return approvals.phases.map((status, index) => {
    const reviewers = [...new Set(stillAsked(status).map((person) => approverName(person, words)))]
    const steps = status.state === 'current' ? (status.steps ?? []) : []
    // an approval of an earlier text that its person may give again (the text changed after the last one the phase needs)
    const again = (a: SpecPhaseStatus['approvals'][number]) => a.earlierText === true && status.mayApprove && userId !== undefined && (a.standingInFor?.userId ?? a.userId) === userId
    const outdated = status.state === 'current' ? status.approvals.filter((a) => a.outdated || again(a)) : []
    const mine = userId === undefined ? undefined : outdated.find((a) => (a.standingInFor?.userId ?? a.userId) === userId) ?? outdated.find((a) => a.userId === userId)
    const turn = steps.some((s) => s.mayApprove) || status.approvedByMe ? -Infinity : Math.min(...steps.filter((s) => s.mine && s.state === 'waiting').map((s) => s.order))
    return {
      phase: status.phase,
      file: documentName(status.phase),
      number: index + 1,
      state: stepState(status),
      documentId: status.documentId,
      count: status.progress?.count ?? status.approvals.filter((a) => status.state !== 'current' || !a.outdated).length,
      required: status.progress?.required ?? ruleOfPhase(approvals.policy, status.phase).required,
      names: approverNames(status.approvals, words),
      approvedAt: status.approvedAt,
      reviewers,
      actions: actionsOf(status, approvals),
      revision: status.revision,
      starter: status.starter === true,
      pendingSuggestions: status.pendingSuggestions,
      openComments: status.openComments,
      changedSources: status.changedSources ?? 0,
      withoutSource: status.withoutSource ?? 0,
      ...(status.restsOn ? { restsOn: status.restsOn } : {}),
      contracts: status.contracts ?? [],
      steps,
      waitsFor: Number.isFinite(turn) ? steps.filter((s) => s.state !== 'done' && s.order < turn).map((s) => s.name) : [],
      standsInFor: status.standsInFor ?? null,
      approvedForMe: status.approvedForMe ? nameOf(status.approvedForMe.displayName, words.someone) : null,
      outdatedNames: outdated.map((a) => approverName(a, words)),
      myOutdated: mine ? { versionId: mine.versionId } : null,
      earlierNames: status.state === 'current' ? approverNames(status.approvals.filter((a) => a.earlierText && !again(a)), words) : [],
      sentBack: status.state === 'current' ? lastSentBack(approvals, status.phase, words) : null,
    }
  })
}

/** The newest time a step sent the open phase back, unless somebody asked for a review or approved after it. */
function lastSentBack(approvals: SpecApprovals, phase: SpecPhase, words: NameWords): StepView['sentBack'] {
  const [last] = (approvals.history.sendBacks ?? []).filter((s) => s.phase === phase).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  if (!last) return null
  const goneOn = [...approvals.history.reviewRequests, ...approvals.history.approvals].some((e) => e.phase === phase && e.createdAt > last.createdAt)
  return goneOn ? null : { name: approverName({ displayName: last.sentByName, guest: last.guest, standingInFor: last.standingInFor }, words), at: last.createdAt }
}

/**
 * The revision the Approve dialog approves: the one a 409 `stale_revision` named, once there is one; else the page's
 * latest read of the phase's document (`StepView.revision`), which the workflow bar takes again as the dialog opens.
 */
export function approveRevision(latest: number | null, refusedWith: number | undefined): number | null {
  return refusedWith ?? latest
}

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/**
 * Whether Approve is the step's next thing to do: the document is written and no suggestion waits in it (approving with
 * one pending is refused). Until then the button is there, but not the one that stands out.
 */
export function readyToApprove(step: Pick<StepView, 'starter' | 'pendingSuggestions'>): boolean {
  return !step.starter && step.pendingSuggestions === 0
}

/**
 * PGE-2: whether this person's approval is waited for: they were asked (or whom they stand in for), or it is the turn of a
 * step of theirs. Who may approve without being asked finds it in the menu.
 */
export function isMyTurn(approvals: Pick<SpecApprovals, 'phases'>, step: StepView, userId: string): boolean {
  if (!step.actions.includes('approve') || !readyToApprove(step)) return false
  if (step.steps.some((s) => s.mayApprove)) return true
  const status = approvals.phases.find((p) => p.phase === step.phase)
  return status !== undefined && stillAsked(status).some((person) => person.userId === userId || (step.standsInFor !== null && person.userId === step.standsInFor.userId))
}

/** Why a phase cannot get its approvals; a phase without steps has one list of people, which has no name. */
export const shortWords = (s: NonNullable<SpecApprovals['shortSteps']>[number]): string =>
  s.name === '' ? 'specs.approvals.bar.listShort' : s.people >= s.required ? 'specs.approvals.bar.stepShared' : 'specs.approvals.bar.stepShort'

/** The bar's status line: Quick, the file waiting for approval, or every phase approved. */
export function statusWords(approvals: SpecApprovals, documentName: DocumentName = documentFileName): Words {
  if (!approvals.gated) return { key: 'specs.approvals.bar.noGates' }
  if (!approvals.currentPhase) return { key: 'specs.approvals.bar.allApproved' }
  const file = documentName(approvals.currentPhase)
  const current = approvals.phases.find((p) => p.phase === approvals.currentPhase)
  return { key: current && unwritten(current) ? 'specs.approvals.bar.starter' : 'specs.approvals.bar.waiting', values: { file } }
}

/**
 * The phase in the spec page's header, in the bar's words: they tell a document nobody wrote yet from one that waits for
 * approval. Null while the approvals are read, so that the line never says one and then the other. Without them (they
 * could not be read, or nothing is left to approve) the spec's own words.
 */
export function headerPhaseWords(spec: Pick<Spec, 'workflow'>, approvals: { status: 'loading' | 'error' } | { status: 'ready'; value: SpecApprovals } | null, documentName: DocumentName = documentFileName): Words | null {
  if (approvals?.status === 'ready' && approvals.value.gated) return statusWords(approvals.value, documentName)
  const phase = phaseOf(spec)
  const reading = !approvals || approvals.status === 'loading'
  return reading && phase !== 'noGates' && phase !== 'allApproved' ? null : phaseWords(spec, documentName)
}

/**
 * The one short word that the bar over a document says about it (PGE-2). What it waits for in detail stands in the panel.
 * Without a step (a Quick spec, a document outside of the flow) nobody approves it, and there is nothing to say.
 */
export function documentStateWords(step: Pick<StepView, 'state' | 'count' | 'outdatedNames' | 'changedSources'> | undefined): { key: string; tone: 'good' | 'wait' | 'neutral' } | null {
  if (!step) return null
  // approved for an earlier text, or what it rests on changed since
  if (step.outdatedNames.length > 0 || (step.state === 'approved' && step.changedSources > 0)) return { key: 'specs.frame.state.newLook', tone: 'wait' }
  if (step.state === 'approved') return { key: 'specs.frame.state.approved', tone: 'good' }
  return step.state === 'inReview' || step.count > 0 ? { key: 'specs.frame.state.inReview', tone: 'wait' } : { key: 'specs.frame.state.draft', tone: 'neutral' }
}

/** A spec's work items, canceled ones left out. */
export interface SpecItems {
  done: number
  total: number
}

/** What the bar says once every phase is approved: how to build the spec, how far that is, or that it is done. */
export function buildWords(items: SpecItems | null): Words {
  if (!items || items.done === 0 || items.total === 0) return { key: 'specs.approvals.build.hint' }
  if (items.done === items.total) return { key: 'specs.approvals.build.done', values: { count: items.total } }
  return { key: 'specs.approvals.build.progress', values: { done: items.done, total: items.total } }
}

/** One step's line under its file name. */
export function stepWords(step: StepView, formatDate: (iso: string) => string): Words {
  if (step.state === 'approved') {
    const names = step.names.join(', ')
    if (step.approvedAt && names) return { key: 'specs.approvals.step.approvedBy', values: { names, date: formatDate(step.approvedAt) } }
    if (step.approvedAt) return { key: 'specs.approvals.step.approvedOn', values: { date: formatDate(step.approvedAt) } }
    return { key: 'specs.approvals.step.approved' }
  }
  if (step.state === 'waiting') return { key: 'specs.approvals.step.waiting' }
  // "1 of 2" while more than one approval is needed; the steps, where there are, say their own numbers
  const counted = step.required > 1 && step.steps.length === 0
  if (step.state === 'current' && unwritten(step)) {
    // somebody can have skipped it already, while others still have to
    return counted && step.count > 0 ? { key: 'specs.approvals.step.starterCounted', values: { done: step.count, required: step.required } } : { key: 'specs.approvals.step.starter' }
  }
  if (step.sentBack) return { key: 'specs.approvals.step.sentBack', values: { name: step.sentBack.name, date: formatDate(step.sentBack.at) } }
  if (step.state === 'current' && step.pendingSuggestions > 0) return { key: 'specs.approvals.step.suggestions', values: { count: step.pendingSuggestions } }
  if (step.state === 'inReview') {
    const names = step.reviewers.join(', ')
    return counted ? { key: 'specs.approvals.step.inReviewCounted', values: { names, done: step.count, required: step.required } } : { key: 'specs.approvals.step.inReview', values: { names } }
  }
  return counted ? { key: 'specs.approvals.step.counted', values: { done: step.count, required: step.required } } : { key: 'specs.approvals.step.current' }
}

/** One of the policy's steps in the bar: "Legal ✓", "Security: 1 of 2", "Business: waiting". */
export function groupWords(step: Pick<SpecApprovalStepStatus, 'name' | 'state' | 'count' | 'required'>): Words {
  if (step.state === 'done') return { key: 'specs.approvals.step.groupDone', values: { step: step.name } }
  if (step.state === 'waiting') return { key: 'specs.approvals.step.groupWaiting', values: { step: step.name } }
  return { key: 'specs.approvals.step.groupOpen', values: { step: step.name, done: step.count, required: step.required } }
}

/** The steps the person may approve in now; more than one: the Approve dialog asks for which. */
export function stepsToApprove(step: StepView): SpecApprovalStepStatus[] {
  return step.steps.filter((s) => s.mayApprove)
}

/** Whether one more approval (in `stepId`, for a phase with steps) completes the phase. */
export function completesPhase(step: StepView, stepId?: string): boolean {
  if (step.steps.length === 0) return step.count + 1 >= step.required
  return step.steps.every((s) => (s.id === stepId ? s.count + 1 : s.count) >= s.required)
}

export type HistoryKind = 'approved' | 'approvedInStep' | 'sentBack' | 'withdrawn' | 'approverRemoved' | 'policyChanged' | 'textChanged' | 'sentBackWithdrawn' | 'withdrewForThem' | 'reopenedWithdrawn' | 'reopened' | 'reopenedBySuggestion' | 'requested'

export interface HistoryEntry {
  id: string
  kind: HistoryKind
  at: string
  phase: SpecPhase
  file: string
  /** Who did it ("Someone" for a deleted account; the system for an approver removed). */
  actor: string
  /** A note (approval) or a reason (reopen), as the person wrote it. */
  text: string | null
  /** Approval source when not a person (`api`, `mcp`). */
  source: SpecPhaseApproval['source']
  /** The phases a reopen withdrew, or the people asked. */
  also: string[]
  /** DSI-1: the API contracts approved with the Design phase. */
  contracts?: ApprovedContract[]
  /** SGN-1: the step an approval was given in, or that sent the phase back. */
  step?: string
  /** SGN-11: what the person signed the approval with. */
  signature?: ApprovalSignature
  /** IMP-1: the approval whose impact report was kept, and how many of its entries were open. */
  impact?: { approvalId: string; open: number; isOld: boolean }
  /** SCP-3: the change request, or the urgent fix, a phase was reopened for. */
  changeRequest?: { number: number; key: string; title: string }
  urgentFix?: { id: string; text: string }
}

/** What a withdrawal says: the person's own, or why the system took the approval back. */
const WITHDRAWN_KINDS: Record<WithdrawReason, HistoryKind> = {
  withdrawn: 'withdrawn',
  reopened: 'reopenedWithdrawn',
  approver_removed: 'approverRemoved',
  policy_changed: 'policyChanged',
  text_changed: 'textChanged',
  sent_back: 'sentBackWithdrawn',
}

/** The reason a person gave. Without one the server keeps the name of what the reopen was for, which the entry links. */
function reasonGiven(r: SpecPhaseReopen): string | null {
  const name = r.changeRequest ? `${r.changeRequest.key}: ${r.changeRequest.title}` : r.urgentFix?.text
  return name !== undefined && r.reason === Array.from(name).slice(0, APPROVAL_LIMITS.reasonChars).join('') ? null : r.reason
}

/** The Approvals panel's history, newest first: approvals, their withdrawals, reopens and review requests. */
export function historyOf(approvals: SpecApprovals, words: NameWords, limit = 200): HistoryEntry[] {
  const { someone, document: documentName = documentFileName } = words
  const out: HistoryEntry[] = []
  const names = new Map<string, string>()
  for (const { standingInFor, ...a } of approvals.history.approvals) {
    if (a.userId && a.displayName) names.set(a.userId, approverName(a, words))
    if (standingInFor?.userId && standingInFor.displayName) names.set(standingInFor.userId, standingInFor.displayName)
  }
  for (const r of approvals.history.reopens) if (r.reopenedBy && r.reopenedByName) names.set(r.reopenedBy, r.reopenedByName)
  for (const a of approvals.history.approvals) {
    const file = documentName(a.phase)
    const actor = approverName(a, words)
    out.push({ id: `a:${a.id}`, kind: a.step ? 'approvedInStep' : 'approved', at: a.createdAt, phase: a.phase, file, actor, text: a.note, source: a.source, also: [], ...(a.step ? { step: a.step.name } : {}), ...(a.contracts?.length ? { contracts: a.contracts } : {}), ...(a.signature ? { signature: a.signature } : {}), ...(a.impact ? { impact: { approvalId: a.id, ...a.impact } } : {}) })
    if (a.withdrawnAt) {
      const kind = WITHDRAWN_KINDS[a.withdrawReason ?? 'withdrawn']
      const by = a.withdrawnBy ? a.withdrawnBy === a.userId ? actor : nameOf(names.get(a.withdrawnBy), someone) : actor
      // a reopen's own entry says who reopened; its withdrawals are listed under it
      // SGN-8: the person took back what their deputy approved for them
      const forThem = kind === 'withdrawn' && a.standingInFor !== undefined && a.withdrawnBy !== null && a.withdrawnBy !== a.userId
      if (kind !== 'reopenedWithdrawn') out.push({ id: `w:${a.id}`, kind: forThem ? 'withdrewForThem' : kind, at: a.withdrawnAt, phase: a.phase, file, actor: kind === 'withdrawn' ? by : actor, text: null, source: 'person', also: forThem ? [nameOf(a.displayName, someone)] : [] })
    }
  }
  for (const r of approvals.history.reopens) {
    out.push({
      id: `r:${r.id}`,
      kind: r.cause === 'suggestion' ? 'reopenedBySuggestion' : 'reopened',
      at: r.createdAt,
      phase: r.phase,
      file: documentName(r.phase),
      actor: approverName({ displayName: r.reopenedByName, standingInFor: r.standingInFor }, words),
      text: reasonGiven(r),
      source: r.source,
      also: r.phases.map((p) => documentName(p)),
      ...(r.changeRequest ? { changeRequest: r.changeRequest } : {}),
      ...(r.urgentFix ? { urgentFix: r.urgentFix } : {}),
    })
  }
  for (const s of approvals.history.sendBacks ?? []) {
    out.push({ id: `s:${s.id}`, kind: 'sentBack', at: s.createdAt, phase: s.phase, file: documentName(s.phase), actor: approverName({ displayName: s.sentByName, guest: s.guest, standingInFor: s.standingInFor }, words), text: null, source: s.source, also: [], step: s.stepName ?? '' })
  }
  for (const q of approvals.history.reviewRequests) {
    out.push({
      id: `q:${q.id}`,
      kind: 'requested',
      at: q.createdAt,
      phase: q.phase,
      file: documentName(q.phase),
      actor: nameOf(q.requestedByName, someone),
      text: null,
      source: 'person',
      also: q.requestedOf.map((p) => approverName(p, words)),
    })
  }
  return out.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : x.id < y.id ? 1 : -1)).slice(0, limit)
}

/** SPC-07's refusals and their sentences (`ERROR_CODES` names the same keys). */
export const APPROVAL_CODE_KEYS: Readonly<Record<string, string>> = {
  not_current_phase: 'specs.approvals.errors.notCurrentPhase',
  stale_revision: 'specs.approvals.errors.staleRevision',
  pending_suggestions: 'specs.approvals.errors.pendingSuggestions',
  open_comments: 'specs.approvals.errors.openComments',
  open_points: 'specs.approvals.errors.openPoints',
  changed_sources: 'specs.approvals.errors.changedSources',
  already_approved: 'specs.approvals.errors.alreadyApproved',
  phase_not_approved: 'specs.approvals.errors.phaseNotApproved',
  approvals_missing: 'specs.approvals.errors.approvalsMissing',
  step_not_open: 'specs.approvals.errors.stepNotOpenAny',
  not_enough_approvers: 'specs.approvals.errors.notEnoughApprovers',
  phase_approved: 'specs.approvals.errors.phaseApproved',
  // RPL-2: a policy that asks for a rehearsal
  rehearsal_missing: 'specs.migration.errors.rehearsalMissing',
  rehearsal_no_checks: 'specs.migration.errors.policyNoChecks',
  // IMP-1: a policy that wants it looked at what the spec touches
  impact_not_looked_at: 'specs.approvals.errors.impact',
  // SGN-11: a policy that asks for a signature
  signature_required: 'specs.approvals.errors.signatureRequired',
  // SCP-3: a phase of a spec that is in a frozen version
  change_request_required: 'specs.changes.errors.required',
}

/** SGN-11: why somebody cannot sign, by the reason of a 409 `conflict`. */
const SIGNATURE_REASON_KEYS: Readonly<Record<string, string>> = {
  name_missing: 'specs.signatures.errors.nameMissing',
  meaning_gone: 'specs.signatures.errors.meaningGone',
  no_signature_asked: 'specs.signatures.errors.notAsked',
}

/** Why a spec that moves data cannot have its last phase approved yet (RPL-2), by `SpecApprovals.rehearsal`. */
export const REHEARSAL_MISSING_KEYS: Readonly<Record<Exclude<RehearsalState, 'held'>, string>> = {
  none: 'specs.migration.errors.rehearsalNone',
  failed: 'specs.migration.errors.rehearsalFailed',
  no_checks: 'specs.migration.errors.rehearsalNoChecks',
}

/**
 * What the policy's rehearsal says on `phase`: the state of the latest one on the last phase of a spec whose policy asks
 * for it, else null. A document without a table of checks counts as one that names no check, as on the server.
 */
export function rehearsalOf(approvals: Pick<SpecApprovals, 'policy' | 'phases' | 'rehearsal'>, phase: SpecPhase): RehearsalState | null {
  if (!approvals.policy.requireRehearsal || approvals.phases.at(-1)?.phase !== phase) return null
  return approvals.rehearsal ?? 'no_checks'
}

export interface ApprovalProblem extends SpecsProblem {
  /** 409 `stale_revision`: the revision to look at again. */
  revision?: number
  /** DSI-1: an API contract of the phase changed, came or went since the dialog compared it. */
  contract?: true
  /** SGN-11: whether, or how, the policy asks for a signature changed since the page read it. */
  signature?: true
}

/** What stands in the way of an approval and can go while the Approve dialog is open, as one value that changes with it. */
export function waitingOf(step: Pick<StepView, 'pendingSuggestions' | 'openComments'>, points: number | null, assumptions: number | null): string {
  return [step.pendingSuggestions, step.openComments, points ?? 0, assumptions ?? 0].join('/')
}

/** The refusals that `waitingOf` answers: the lines of the dialog say what is left of them. */
const WAITING_KEYS: ReadonlySet<string> = new Set(['pendingSuggestions', 'openComments', 'openPoints', 'assumptions'].map((name) => `specs.approvals.errors.${name}`))

/** The refusal to show: one about suggestions, comments or points goes once their number has changed since. */
export function standingRefusal(problem: ApprovalProblem | null, refusedAt: string, now: string): ApprovalProblem | null {
  return problem && WAITING_KEYS.has(problem.key) && refusedAt !== now ? null : problem
}

/** The sentence of a failed approval call: SPC-07's codes, then the Specs pages' own (`specsProblem`). */
export function approvalProblem(error: unknown): ApprovalProblem {
  const code = codeOf(error)
  // DSI-1: the revision this one names is the contract's, not the phase's document's
  const contract = code === 'stale_revision' ? detailString(error, 'name') : undefined
  if (contract !== undefined) return { key: 'specs.contracts.approval.stale', values: { name: contract }, contract: true }
  if (code === 'conflict' && reasonOf(error) === 'breaking_change_reasons_missing') return { key: 'specs.contracts.approval.reasonsMissing', contract: true }
  const reason = reasonOf(error)
  if (code === 'conflict' && reason && Object.hasOwn(SIGNATURE_REASON_KEYS, reason)) return { key: SIGNATURE_REASON_KEYS[reason]!, ...(reason === 'name_missing' ? {} : { signature: true as const }) }
  if (code === 'conflict' && reasonOf(error) === 'breaking_change_plan_missing') {
    const { contracts } = detailsOf(error)
    const names = Array.isArray(contracts) ? contracts.flatMap((c: unknown) => (c !== null && typeof c === 'object' && 'name' in c && typeof c.name === 'string' ? [c.name] : [])) : []
    return { key: 'specs.apiCallers.policy.missing', values: { count: names.length, names: formatList(names) }, contract: true }
  }
  if (code && Object.hasOwn(APPROVAL_CODE_KEYS, code)) {
    const problem: ApprovalProblem = { key: APPROVAL_CODE_KEYS[code]!, ...(code === 'signature_required' ? { signature: true as const } : {}) }
    if (code === 'rehearsal_missing' && reason && Object.hasOwn(REHEARSAL_MISSING_KEYS, reason)) return { key: REHEARSAL_MISSING_KEYS[reason as keyof typeof REHEARSAL_MISSING_KEYS] }
    // SGN-8: the approval is another person's, whom the actor stands in for, or who stands in for the actor
    const whose = code === 'already_approved' ? detailString(error, 'name') : undefined
    if (whose !== undefined) return { key: detailsOf(error).forYou === true ? 'specs.approvals.errors.alreadyApprovedForYou' : 'specs.approvals.errors.alreadyApprovedByThem', values: { name: whose } }
    if (code === 'impact_not_looked_at' && reason === 'no_report') return { key: 'specs.approvals.errors.impactNone' }
    const count = detailNumber(error, 'count')
    if (count !== undefined) problem.values = { count }
    // REG-4: nothing but assumptions, where the policy waits for those too
    if (code === 'open_points' && count !== undefined && detailNumber(error, 'assumptions') === count) problem.key = 'specs.approvals.errors.assumptions'
    const current = detailString(error, 'currentPhase')
    if (current && Object.hasOwn(SPEC_DOC_FILE_NAMES, current)) problem.values = { file: SPEC_DOC_FILE_NAMES[current as SpecPhase] }
    const revision = detailNumber(error, 'revision')
    if (code === 'stale_revision' && revision !== undefined) problem.revision = revision
    // SGN-1: the steps the phase waits for, by the names their policy gives them
    const waitingFor = code === 'step_not_open' ? detailStrings(error, 'waitingFor') : []
    if (waitingFor.length > 0) return { key: 'specs.approvals.errors.stepNotOpen', values: { waitingFor: waitingFor.join(', ') } }
    return problem
  }
  return specsProblem(error)
}

const RESTS_ON_KEYS: Record<keyof NonNullable<SpecPhaseStatus['restsOn']>, { requirement: string; part: string }> = {
  draft: { requirement: 'specs.approvals.approve.restsOn.draft', part: 'specs.approvals.approve.restsOn.draftPart' },
  replaced: { requirement: 'specs.approvals.approve.restsOn.replaced', part: 'specs.approvals.approve.restsOn.replacedPart' },
  likely: { requirement: 'specs.approvals.approve.restsOn.likely', part: 'specs.approvals.approve.restsOn.likelyPart' },
}

/** REG-3: "1 requirement rests on a draft", for each state that a file has. A design has parts, not requirements. */
export function restsOnLines({ phase, restsOn }: Pick<StepView, 'phase' | 'restsOn'>): Array<{ state: keyof typeof RESTS_ON_KEYS; key: string; count: number }> {
  if (!restsOn) return []
  return (['draft', 'replaced', 'likely'] as const).flatMap((state) => (restsOn[state] > 0 ? [{ state, key: RESTS_ON_KEYS[state][phase === 'requirements' ? 'requirement' : 'part'], count: restsOn[state] }] : []))
}
