/** RUL-3: the words of checks of single rules, what a refused change says, and who gets which rules of a send. */
import { CHECKABLE_CERTAINTIES, RULE_CHECK_LIMITS, type RuleCheckArea, type RuleCheckAreas, type RuleCheckCounts, type RuleCheckState, type SendRuleChecksBody } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { QueueNote } from './queue'

export type Checkable = (typeof CHECKABLE_CERTAINTIES)[number]

const RULE_EVENTS: ReadonlySet<string> = new Set(['requirement_source.changed', 'document.changed', 'document.restored', 'suggestion.changed'])
/** Whether what a reader sees of a rule of this feature may be another one now: its words, new words for it, or its lines of code after a push. */
export const changesRule = (event: Pick<ProjectEvent, 'type' | 'documentId'>, featureId: string | undefined): boolean => featureId !== undefined && event.documentId === featureId && RULE_EVENTS.has(event.type)

/** An answer, in the words of the button that gives it. */
export const ANSWER_WORDS: Readonly<Record<Exclude<RuleCheckState, 'waiting'>, string>> = {
  confirmed: 'specs.ruleChecks.answers.right',
  corrected: 'specs.ruleChecks.answers.wrong',
  rejected: 'specs.ruleChecks.answers.wrong',
  unknown: 'specs.ruleChecks.answers.unknown',
  not_mine: 'specs.ruleChecks.answers.notMine',
}

type StoredAnswer = Pick<Extract<QueueNote, { kind: 'stored' }>, 'check' | 'proposal'>

/** The person said that the agent's words are right, or that the rule is gone. */
export const tookProposal = ({ check: { answer }, proposal }: StoredAnswer): boolean =>
  proposal !== null && (answer?.state === 'corrected' || answer?.state === 'rejected') && answer.right === proposal.text

/** The answer that was just stored, in the words of the button that gave it. */
export function storedWords(note: StoredAnswer): string {
  const { state } = note.check.answer!
  if (tookProposal(note)) return note.proposal!.text === null ? 'specs.ruleChecks.proposal.isGone' : 'specs.ruleChecks.proposal.new'
  return note.proposal !== null && state === 'confirmed' ? 'specs.ruleChecks.proposal.old' : ANSWER_WORDS[state]
}

/** What the sender reads of somebody's answer. */
export const STATE_WORDS: Readonly<Record<RuleCheckState, string>> = {
  waiting: 'specs.ruleChecks.states.waiting',
  confirmed: 'specs.ruleChecks.states.confirmed',
  corrected: 'specs.ruleChecks.states.corrected',
  rejected: 'specs.ruleChecks.states.rejected',
  unknown: 'specs.ruleChecks.states.unknown',
  not_mine: 'specs.ruleChecks.states.notMine',
}

export const CHECKABLE_WORDS: Readonly<Record<Checkable, string>> = {
  concluded: 'specs.ruleChecks.send.concluded',
  observed: 'specs.ruleChecks.send.observed',
  without_evidence: 'specs.ruleChecks.send.withoutEvidence',
  read: 'specs.ruleChecks.send.read',
}

/** Whether a refusal says that the rule no longer waits for the person, or has other words by now. */
export function refusalOf(error: unknown): 'gone' | 'reworded' | null {
  if (codeOf(error) === 'not_found') return 'gone'
  if (codeOf(error) !== 'conflict') return null
  return reasonOf(error) === 'reworded' ? 'reworded' : reasonOf(error) === 'not_in_text' ? 'gone' : null
}

export function checkProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.ruleChecks.errors.off' }
  if (refusalOf(error) === 'reworded') return { key: 'specs.ruleChecks.errors.reworded' }
  if (invalidFields(error).some((f) => f.endsWith('passTo') || f.endsWith('to') || f.includes('personIds'))) return { key: 'specs.ruleChecks.errors.person' }
  if (codeOf(error) === 'limit_reached') {
    const { limit, max } = detailsOf(error)
    if (limit === 'rule_checks_waiting') {
      const people = (detailsOf(error).people as Array<{ name: string | null; waiting: number }> | undefined) ?? []
      const [first] = people
      if (first?.name) return { key: 'specs.ruleChecks.errors.personFull', values: { name: first.name, waiting: first.waiting, max: Number(max) } }
      return { key: 'specs.ruleChecks.errors.full', values: { max: Number(max) } }
    }
    if (limit === 'rule_checks_send') return { key: 'specs.ruleChecks.errors.tooMany', values: { max: Number(max) } }
  }
  return specsProblem(error)
}

/** `right` as the answer has it: null when nothing is written. `same`: the words are the rule's own. */
export function correctionOf(typed: string, rule: string): { right: string | null; same: boolean } {
  const right = typed.replace(/\s+/g, ' ').trim()
  return { right: right || null, same: right !== '' && right.toLowerCase() === rule.replace(/\s+/g, ' ').trim().toLowerCase() }
}

// ── sending ─────────────────────────────────────────────────────────────────

/** Who gets the rules of a feature, or of all of them (`''`): people, or nobody. A feature without an own choice takes that of the feature it is under. */
export type Choices = ReadonlyMap<string, readonly string[]>

/** Whose choice counts for a feature: its own, its parent's and so on, last that of all features. */
export function chosenFor(area: Pick<RuleCheckArea, 'feature' | 'parentId'>, areas: ReadonlyMap<string, Pick<RuleCheckArea, 'feature' | 'parentId'>>, choices: Choices): { from: string; people: readonly string[] } | null {
  const seen = new Set<string>()
  for (let at: typeof area | undefined = area; at && !seen.has(at.feature.id); at = at.parentId ? areas.get(at.parentId) : undefined) {
    seen.add(at.feature.id)
    const own = choices.get(at.feature.id)
    if (own) return { from: at.feature.id, people: own }
  }
  const all = choices.get('')
  return all ? { from: '', people: all } : null
}

export const rulesOf = (area: Pick<RuleCheckArea, 'counts'>, states: readonly Checkable[]): number =>
  states.reduce((n, s) => n + (s === 'without_evidence' ? area.counts.withoutEvidence : area.counts[s]), 0)

/** What a feature without an own choice gets: that of the features above it, not its own. */
export function inheritedFor(area: Pick<RuleCheckArea, 'feature' | 'parentId'>, areas: ReadonlyMap<string, Pick<RuleCheckArea, 'feature' | 'parentId'>>, choices: Choices): readonly string[] {
  const parent = area.parentId ? areas.get(area.parentId) : undefined
  return (parent ? chosenFor(parent, areas, choices)?.people : choices.get('')) ?? []
}

/** The features to choose people for: those with rules to send, and those above them. */
export function areasToChoose(areas: RuleCheckAreas['areas'], states: readonly Checkable[]): RuleCheckAreas['areas'] {
  const byId = new Map(areas.map((a) => [a.feature.id, a]))
  const shown = new Set<string>()
  for (const area of areas) {
    if (rulesOf(area, states) === 0) continue
    for (let at: RuleCheckArea | undefined = area; at && !shown.has(at.feature.id); at = at.parentId ? byId.get(at.parentId) : undefined) shown.add(at.feature.id)
  }
  return areas.filter((a) => shown.has(a.feature.id))
}

/** The people proposed for each feature that has no choice of its own, as choices beside those that are made. */
export function withProposed(areas: RuleCheckAreas['areas'], choices: Choices, needed: number): Choices {
  const next = new Map(choices)
  for (const a of areas) if (a.proposed.length > 0 && !next.has(a.feature.id)) next.set(a.feature.id, a.proposed.slice(0, needed))
  return next
}

/** Up to this many people are all offered; of more, those proposed for a feature and those added by name. */
export const OFFER_ALL = 12
export function offeredPeople(data: RuleCheckAreas, added: readonly string[]): RuleCheckAreas['people'] {
  if (data.people.length <= OFFER_ALL) return data.people
  const offered = new Set([...added, ...data.areas.flatMap((a) => a.proposed)])
  return data.people.filter((p) => offered.has(p.id))
}

export interface Plan {
  areas: Extract<SendRuleChecksBody['areas'], unknown[]>
  /** Rules that go, and to how many people. */
  rules: number
  people: number
  /** Features with rules that nobody gets. */
  left: number
  /** Features whose rules need two people and have one. */
  short: Array<{ id: string; title: string }>
  /** More than one send may have. */
  tooMany: boolean
}

export function planOf(areas: RuleCheckAreas['areas'], choices: Choices, states: readonly Checkable[], needed: number): Plan {
  const byId = new Map(areas.map((a) => [a.feature.id, a]))
  const plan: Plan = { areas: [], rules: 0, people: 0, left: 0, short: [], tooMany: false }
  const everybody = new Set<string>()
  for (const area of areas) {
    const rules = rulesOf(area, states)
    if (rules === 0) continue
    const personIds = [...new Set(chosenFor(area, byId, choices)?.people ?? [])].slice(0, RULE_CHECK_LIMITS.peoplePerArea)
    if (personIds.length === 0) {
      plan.left++
      continue
    }
    if (personIds.length < needed) plan.short.push({ id: area.feature.id, title: area.feature.title })
    for (const id of personIds) everybody.add(id)
    plan.rules += rules
    plan.areas.push({ documentId: area.feature.id, personIds })
  }
  plan.people = everybody.size
  plan.tooMany = plan.rules > RULE_CHECK_LIMITS.rulesPerSend || plan.areas.length > RULE_CHECK_LIMITS.areasPerSend
  return plan
}

export const answeredOf = (c: RuleCheckCounts): number => c.confirmed + c.corrected + c.rejected + c.unknown + c.not_mine
