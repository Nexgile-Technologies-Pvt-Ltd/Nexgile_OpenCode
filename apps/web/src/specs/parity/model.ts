/**
 * RPL-1.2: what the parity page works out for itself (docs/specs/parity.md): its address, which actions fit what is
 * ticked, the numbers of a rule marked in its words, and the sentences for what the API refuses. No React.
 */
import { PARITY_LEVELS, PARITY_LIMITS, PARITY_SHOWS, type FeatureTreeNode, type ParityCounts, type ParityEntity, type ParityEventKind, type ParityGone, type ParityItem, type ParityLevel, type ParityLookAgain, type ParityPlan, type ParityResult, type ParityShow, type ParityState } from '@nexgile/platform-client'
import { codeOf, invalidFields, reasonOf } from '../../shell/errors'
import { nameInWhole } from '../by-name'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ---- the address ----

export interface ParityQuery {
  plan: string | null
  level: ParityLevel
  show: ParityShow | null
  q: string
  /** The feature that is open, by its item. */
  item: string | null
  /** The transition steps (RPL-3), the compared runs (RPL-6) or closing the old system (RPL-9) instead of the list. */
  view: ParityView | null
}
export const PARITY_VIEWS = ['steps', 'runs', 'closing'] as const
export type ParityView = (typeof PARITY_VIEWS)[number]

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idOf = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : null)
const oneOf = <T extends string>(list: readonly T[], value: string | null): T | null => list.find((x) => x === value) ?? null
/** The longest search the API takes. */
export const SEARCH_CHARS = 200

export function readParityQuery(search: string): ParityQuery {
  const params = new URLSearchParams(search)
  return {
    plan: idOf(params.get('plan')),
    level: oneOf(PARITY_LEVELS, params.get('level')) ?? 'feature',
    show: oneOf(PARITY_SHOWS, params.get('show')),
    q: (params.get('q') ?? '').slice(0, SEARCH_CHARS),
    item: idOf(params.get('item')),
    view: oneOf(PARITY_VIEWS, params.get('view')),
  }
}

/** The query of the page's address: what is as usual is left out, and what is not this page's (`?chat=`) stays. */
export function paritySearch(q: Partial<ParityQuery>, search = ''): string {
  const params = new URLSearchParams(search)
  const values = { plan: q.plan, view: q.view, level: q.level === 'rule' ? 'rule' : null, show: q.show, q: q.q, item: q.item }
  for (const [name, value] of Object.entries(values)) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- words ----

export const STATE_KEYS = {
  open: 'specs.parity.state.open',
  kept: 'specs.parity.state.kept',
  changed: 'specs.parity.state.changed',
  dropped: 'specs.parity.state.dropped',
  added: 'specs.parity.state.added',
} as const satisfies Record<ParityState, string>

/** The filter's choices, in the order of the page: where things stand, what the agent proposed, what needs a look. */
export const SHOW_GROUPS: ReadonlyArray<{ key: string; shows: readonly ParityShow[] }> = [
  { key: 'specs.parity.show.states', shows: ['open', 'kept', 'changed', 'dropped', 'added'] },
  { key: 'specs.parity.show.agent', shows: ['proposed', 'no_partner', 'different', 'not_looked_at'] },
  { key: 'specs.parity.show.look', shows: ['look_again', 'waiting', 'late', 'gone', 'proved', 'not_proved'] },
]
export const SHOW_KEYS = {
  ...STATE_KEYS,
  proposed: 'specs.parity.show.proposed',
  no_partner: 'specs.parity.show.noPartner',
  different: 'specs.parity.show.different',
  not_looked_at: 'specs.parity.show.notLookedAt',
  look_again: 'specs.parity.show.lookAgain',
  waiting: 'specs.parity.waiting',
  late: 'specs.parity.show.late',
  gone: 'specs.parity.show.gone',
  proved: 'specs.parity.show.proved',
  not_proved: 'specs.parity.show.notProved',
} as const satisfies Record<ParityShow, string>

export const RESULT_KEYS = {
  same: 'specs.parity.result.same',
  different: 'specs.parity.result.different',
  only_old: 'specs.parity.result.onlyOld',
} as const satisfies Record<ParityResult, string>

export const LOOK_AGAIN_KEYS = {
  old_wording: 'specs.parity.lookAgain.oldWording',
  new_wording: 'specs.parity.lookAgain.newWording',
  old_gone: 'specs.parity.lookAgain.oldGone',
  new_gone: 'specs.parity.lookAgain.newGone',
  pairs: 'specs.parity.lookAgain.pairs',
  rules: 'specs.parity.lookAgain.rules',
} as const satisfies Record<ParityLookAgain, string>

export const GONE_KEYS = {
  deleted: 'specs.parity.gone.deleted',
  moved: 'specs.parity.gone.moved',
  left: 'specs.parity.gone.left',
} as const satisfies Record<ParityGone, string>

/** An entry of the history: with the person's name, and without for what Nexgile found, or a person who is gone. */
export const EVENT_KEYS = {
  paired: { by: 'specs.parity.event.paired', none: 'specs.parity.event.pairedNobody' },
  decided: { by: 'specs.parity.event.decided', none: 'specs.parity.event.decidedNobody' },
  drop_asked: { by: 'specs.parity.event.dropAsked', none: 'specs.parity.event.dropAskedNobody' },
  drop_agreed: { by: 'specs.parity.event.dropAgreed', none: 'specs.parity.event.dropAgreedNobody' },
  drop_refused: { by: 'specs.parity.event.dropRefused', none: 'specs.parity.event.dropRefusedNobody' },
  reopened: { by: 'specs.parity.event.reopened', none: 'specs.parity.event.reopenedNobody' },
  look_again: { by: 'specs.parity.event.lookAgain', none: 'specs.parity.event.lookAgain' },
  holds_again: { by: 'specs.parity.event.holdsAgain', none: 'specs.parity.event.holdsAgain' },
  proof: { by: 'specs.parity.event.proof', none: 'specs.parity.event.proofNobody' },
  undone: { by: 'specs.parity.event.undone', none: 'specs.parity.event.undoneNobody' },
} as const satisfies Record<ParityEventKind, { by: string; none: string }>

/** The parts of the sentence "60 features: 41 kept, 9 changed, 4 dropped, 6 open; 33 proved"; its four always add up. */
export const NUMBER_KEYS = [
  ['kept', 'specs.parity.numbers.kept'],
  ['changed', 'specs.parity.numbers.changed'],
  ['dropped', 'specs.parity.numbers.dropped'],
  ['open', 'specs.parity.numbers.open'],
] as const satisfies ReadonlyArray<readonly [keyof ParityCounts, string]>

/** What needs somebody, below the numbers, each with the filter that lists it. */
export const NOTE_KEYS = [
  ['waiting', 'waiting', 'specs.parity.numbers.waiting'],
  ['lookAgain', 'look_again', 'specs.parity.numbers.lookAgain'],
  ['late', 'late', 'specs.parity.numbers.late'],
  ['gone', 'gone', 'specs.parity.numbers.gone'],
  ['added', 'added', 'specs.parity.numbers.added'],
] as const satisfies ReadonlyArray<readonly [keyof ParityCounts, ParityShow, string]>

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A rule's words, cut where one of `written` stands, so that the page marks the numbers that differ. */
export function markNumbers(text: string, written: readonly string[]): Array<{ text: string; marked: boolean }> {
  const wanted = written.filter((w) => w !== '')
  if (wanted.length === 0 || text === '') return [{ text, marked: false }]
  const any = wanted.toSorted((a, b) => b.length - a.length).map(escaped).join('|')
  const parts = text.split(new RegExp(`(?<![\\p{L}\\p{N}])(${any})(?![\\p{L}\\p{N}])`, 'giu'))
  // every other part is what stands between two of them
  return parts.map((part, n) => ({ text: part, marked: n % 2 === 1 })).filter((p) => p.text !== '')
}

// ---- what fits what is ticked ----

export interface ParityActions {
  accept: boolean
  /** Accept, and decide what the comparison says; also for what was accepted before. */
  acceptAndDecide: boolean
  refuse: boolean
  lookAgain: boolean
  keep: boolean
  change: boolean
  drop: boolean
  reopen: boolean
  agree: boolean
}
const NOTHING: ParityActions = { accept: false, acceptAndDecide: false, refuse: false, lookAgain: false, keep: false, change: false, drop: false, reopen: false, agree: false }

const live = (list: readonly ParityEntity[]) => list.some((e) => e.gone === null)

export function actionsFor(items: readonly ParityItem[], plan: Pick<ParityPlan, 'mayDecide'>): ParityActions {
  if (items.length === 0) return NOTHING
  const all = (by: (i: ParityItem) => boolean) => items.every(by)
  // a second person may agree although they edit neither project
  const agree = all((i) => i.mayAgree)
  if (!plan.mayDecide || !all((i) => i.old !== null)) return { ...NOTHING, agree }
  const partner = (i: ParityItem) => i.proposal !== null && live(i.proposal.with)
  const undecided = (i: ParityItem) => i.decision === null && (i.rules?.open ?? 0) > 0
  return {
    accept: all((i) => partner(i) && i.proposal!.state === 'waiting'),
    acceptAndDecide: all((i) => partner(i) && (i.proposal!.state === 'waiting' || (i.proposal!.state === 'accepted' && undecided(i)))),
    refuse: all((i) => i.proposal?.state === 'waiting'),
    lookAgain: all((i) => i.proposal !== null && i.proposal.state !== 'accepted'),
    // a feature is not kept while one of its rules is changed or dropped
    keep: all((i) => live(i.new) && i.state !== 'kept' && (i.rules === null || i.rules.changed + i.rules.dropped === 0)),
    change: all((i) => live(i.new)),
    drop: all((i) => !i.waiting && i.state !== 'dropped'),
    reopen: all((i) => i.decision !== null),
    agree,
  }
}

/** Whether accepting and deciding changed nothing, which has nothing to undo: the agent compared no rule that is still open. */
export const decidedNothing = (done: { what: string; batchId: string | null }): boolean => done.what === 'acceptAndDecide' && done.batchId === null

/** Whether a row can be ticked: something could be done with it. */
export const mayTick = (item: ParityItem, plan: Pick<ParityPlan, 'mayDecide'>): boolean => item.mayAgree || (plan.mayDecide && item.old !== null)
/** The reason to begin with when one rule is decided as changed: the agent's sentence, else the numbers that differ. */
export const suggestedReason = (item: Pick<ParityItem, 'compared' | 'numbers'>): string =>
  item.compared?.note ?? (item.numbers && item.numbers.old.length > 0 && item.numbers.new.length > 0 ? `${item.numbers.old.join(', ')} \u2192 ${item.numbers.new.join(', ')}` : '')
export const TICK_MAX = PARITY_LIMITS.itemsPerDecision
export const refOf = (i: Pick<ParityItem, 'id' | 'version'>) => ({ id: i.id, version: i.version })

// ---- the features of a side ----

/** A folder of the tree with everything below it, as the plan has it; the whole tree without one. Empty: it is gone. */
export function nodesInside(nodes: readonly FeatureTreeNode[], folder: { id: string | null } | null): readonly FeatureTreeNode[] {
  if (!folder) return nodes
  const start = nodes.findIndex((n) => n.id === folder.id)
  if (start < 0) return []
  const end = nodes.findIndex((n, i) => i > start && n.level <= nodes[start]!.level)
  return nodes.slice(start, end < 0 ? undefined : end)
}

/** "Checkout: REQ-PAY-001", or the feature's name with the rule's first words. */
export const entityLabel = (e: Pick<ParityEntity, 'name' | 'ref' | 'text'>): string => (e.ref ? nameInWhole(e.name, e.ref) : e.text ? nameInWhole(e.name, e.text.slice(0, 80)) : e.name)

// ---- what goes wrong ----

export interface ParityProblem extends SpecsProblem {
  /** What the page shows is no longer what is there: it reads again. */
  stale?: boolean
}
const REASONS: Readonly<Record<string, { key: string; stale?: boolean }>> = {
  parity_item_changed: { key: 'specs.parity.errors.itemChanged', stale: true },
  parity_no_pair: { key: 'specs.parity.errors.noPair' },
  parity_rules_differ: { key: 'specs.parity.errors.rulesDiffer' },
  parity_added: { key: 'specs.parity.errors.added', stale: true },
  parity_not_waiting: { key: 'specs.parity.errors.notWaiting', stale: true },
  parity_no_proposal: { key: 'specs.parity.errors.noProposal', stale: true },
  parity_proposal_gone: { key: 'specs.parity.errors.proposalGone', stale: true },
  parity_no_undo: { key: 'specs.parity.errors.noUndo' },
  parity_changed_since: { key: 'specs.parity.errors.changedSince', stale: true },
  parity_sides_overlap: { key: 'specs.parity.errors.sidesOverlap' },
  parity_in_merge: { key: 'specs.parity.errors.inMerge', stale: true },
  parity_not_passed: { key: 'specs.parity.errors.notPassed' },
  parity_same_run: { key: 'specs.parity.errors.sameRun' },
  parity_wrong_system: { key: 'specs.parity.errors.wrongSystem' },
  old_side_hidden: { key: 'specs.parity.errors.oldHidden' },
}

export function parityProblem(error: unknown): ParityProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.parity.errors.planChanged', stale: true }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.parity.errors.tooManyPlans', values: { max: PARITY_LIMITS.plansPerProject } }
  if (invalidFields(error).includes('secondId')) return { key: 'specs.parity.errors.secondCannotRead' }
  return specsProblem(error)
}
