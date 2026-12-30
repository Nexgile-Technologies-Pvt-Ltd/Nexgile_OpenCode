/**
 * LRN-5: the words and the small rules of the box **The agents learned something** (docs/specs/skills.md, "Deciding about a proposal"), without
 * React. What a person may do with a proposal, and which lines it changes, the server says (`specs-skill-proposals.ts`).
 */
import { SKILL_LEARNING_LIMITS, type ChangedLine, type LearningPlace, type LearningPlaceEvent, type LearningPlaceKind, type SkillProposal, type SkillProposalHinder, type SkillProposalKind, type SkillProposalState, type SkillProposalSummary, type SkillTry, type SkillTryAnswer, type SkillTryView } from '@nexgile/platform-client'
import { diffLines } from '@nexgile/shared/artifacts/version-diff'
import { formatList, formatNumber } from '../../format'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import type { ChatPlace } from '../agent/chat/answer'
import { documentPath } from '../agent/chat/answer-changes'
import { agentProblem, jobErrorKey } from '../agent/model'
import type { SheetRef } from '../components/sheet-address'
import { automationPath, automationRunPath, sharedChatPath, skillPath, suggestionHref, threadHref, workItemPath } from '../paths'
import { skillProblem } from '../skills/skills-model'
import type { SpecsProblem } from '../specs-errors'
import { automationProblem, triggersText } from './model'

export type Say = (key: string, values?: Record<string, string | number>) => string

/** What waits is asked for whole: no run makes more while so many wait. */
export const WAITING_READ = SKILL_LEARNING_LIMITS.waiting + SKILL_LEARNING_LIMITS.perNight
export const DECIDED_PAGE_SIZE = 10
/** The lines of a card; the sheet of the proposal has them all. */
export const CARD_LINES = 6

export const PROPOSAL_SHEET = 'proposal'
export const TRY_SHEET = 'proposal-try'
export const proposalSheet = (id: string): SheetRef => ({ kind: PROPOSAL_SHEET, id })
export const trySheet = (id: string): SheetRef => ({ kind: TRY_SHEET, id })
/** The proposal that a sheet of the address is about, and which of the two sheets it is. */
export const proposalOfSheet = (sheet: SheetRef | null): { id: string; isTry: boolean } | null => (sheet?.kind === PROPOSAL_SHEET || sheet?.kind === TRY_SHEET ? { id: sheet.id, isTry: sheet.kind === TRY_SHEET } : null)

export const TITLE_KEYS: Readonly<Record<SkillProposalKind, string>> = {
  change_skill: 'specs.automations.learned.title.changeSkill',
  new_skill: 'specs.automations.learned.title.newSkill',
  new_automation: 'specs.automations.learned.title.newAutomation',
  remove_skill: 'specs.automations.learned.title.removeSkill',
  remove_automation: 'specs.automations.learned.title.removeAutomation',
}
export const titleOf = (p: Pick<SkillProposalSummary, 'kind' | 'name'>, t: Say): string => t(TITLE_KEYS[p.kind], { name: p.name })

const PLACES_KEYS: Readonly<Record<LearningPlaceKind, string>> = {
  chat: 'specs.automations.learned.seen.chat',
  rating: 'specs.automations.learned.seen.rating',
  finding: 'specs.automations.learned.seen.finding',
  suggestion: 'specs.automations.learned.seen.suggestion',
  run: 'specs.automations.learned.seen.run',
}
type Seen = SkillProposalSummary['seen']
/** "8 of 11 shared chats and 2 of 5 comments that people rated not useful". */
const placesWords = (seen: Seen, locale: string, t: Say): string => {
  const n = (value: number) => formatNumber(value, { locale })
  return formatList(seen.map((s) => t(PLACES_KEYS[s.kind], { count: s.of, n: n(s.places), of: n(s.of) })), { locale })
}
/** The one sentence of what the agent saw, with the numbers that the server counted. */
export function sawWords(p: Pick<SkillProposalSummary, 'saw' | 'seen'>, locale: string, t: Say): string {
  return p.seen.length === 0 ? p.saw : t('specs.automations.learned.saw', { saw: p.saw, places: placesWords(p.seen, locale, t) })
}
/** "Asked for it in 1 of 12 chats since", two weeks after it was accepted. Null: nothing was read since. */
export function helpedWords(helped: SkillProposalSummary['helped'], locale: string, t: Say): { text: string; isGone: boolean } | null {
  const read = helped?.seen.filter((s) => s.of > 0) ?? []
  if (read.length === 0) return null
  const again = read.filter((s) => s.places > 0)
  const isGone = again.length === 0
  return { isGone, text: t(isGone ? 'specs.automations.learned.helped.gone' : 'specs.automations.learned.helped.again', { places: placesWords(isGone ? read : again, locale, t) }) }
}

export const scheduleWords = (schedule: SkillProposalSummary['schedule'], locale: string, t: Say): string | null =>
  schedule ? t('specs.automations.learned.schedule', { when: triggersText([{ type: 'schedule', cron: schedule.cron, timezone: schedule.timezone }], locale, t) }) : null

// ── the lines ─────────────────────────────────────────────────────────────────

export interface LineGroup {
  mark: ChangedLine['mark']
  lines: string[]
}
/** Lines of one mark that follow each other: the word "Added" or "Taken out" stands once over them. */
export function lineGroups(lines: readonly ChangedLine[]): LineGroup[] {
  const groups: LineGroup[] = []
  for (const line of lines) {
    const last = groups.at(-1)
    if (last?.mark === line.mark) last.lines.push(line.text)
    else groups.push({ mark: line.mark, lines: [line.text] })
  }
  return groups
}

const marked = (before: string, after: string): ChangedLine[] =>
  diffLines(before, after).flatMap((l): ChangedLine[] => (l.kind === 'same' || l.text.trim() === '' ? [] : [{ mark: l.kind === 'added' ? 'added' : 'taken_out', text: l.text }]))
/** Every line that a proposal changes: a list holds the first ones, and what is left is worked out from the change itself. */
export function allLines(p: Pick<SkillProposal, 'lines' | 'linesLeft' | 'change'>): ChangedLine[] {
  if (p.linesLeft === 0) return p.lines
  const { change } = p
  const all =
    change.kind === 'change_skill' ? (change.before !== null && change.after !== null ? marked(change.before, change.after) : change.edits.flatMap((e) => marked(e.find, e.put)))
    : change.kind === 'new_skill' ? marked('', change.markdown.replace(/^---\n[\s\S]*?\n---\n/, ''))
    : change.kind === 'new_automation' ? marked('', change.instructions)
    : []
  return all.length < p.lines.length ? p.lines : all
}

// ── the list ──────────────────────────────────────────────────────────────────

/** A list read again, with the ones that were decided here meanwhile: they stay where they stood until the page is left. */
export function afterRead(shown: readonly SkillProposalSummary[], read: readonly SkillProposalSummary[]): SkillProposalSummary[] {
  const items = [...read]
  shown.forEach((p, at) => {
    if (p.state !== 'waits' && !items.some((i) => i.id === p.id)) items.splice(Math.min(at, items.length), 0, p)
  })
  return items
}
export const withOne = <P extends { id: string }>(items: readonly P[], one: P): P[] => items.map((p) => (p.id === one.id ? one : p))
export const waitingOf = (items: readonly Pick<SkillProposalSummary, 'state'>[]): number => items.filter((p) => p.state === 'waits').length

/** What only a skill has: a try of it on earlier questions. */
export const canTry = (p: Pick<SkillProposalSummary, 'kind' | 'state' | 'hinder'>, canDecide: boolean): boolean =>
  canDecide && p.state === 'waits' && (p.kind === 'change_skill' || p.kind === 'new_skill' || p.kind === 'remove_skill') && p.hinder !== 'gone' && p.hinder !== 'no_longer_fits'

const HINDER_KEYS: Readonly<Record<Exclude<SkillProposalHinder, 'not_yours'>, string>> = {
  no_right: 'specs.automations.learned.hinder.noRight',
  no_longer_fits: 'specs.automations.learned.hinder.noLongerFits',
  gone: 'specs.automations.learned.hinder.gone',
  name_taken: 'specs.automations.learned.hinder.nameTaken',
}
/** Why it cannot be accepted as it is, for whoever would. Without a right for it, the sentence says who decides. */
export function hinderWords(p: Pick<SkillProposalSummary, 'kind' | 'hinder' | 'forUser' | 'sentAt'>, t: Say): string | null {
  if (p.hinder === null) return null
  const name = p.forUser?.name ?? t('specs.automations.learned.somebody')
  if (p.hinder === 'not_yours') return t(p.sentAt ? 'specs.automations.learned.hinder.sent' : 'specs.automations.learned.hinder.notYours', { name })
  if (p.hinder === 'no_right' && p.forUser) return t('specs.automations.learned.hinder.noRightForOne', { name })
  if (p.hinder === 'gone' && p.kind === 'remove_automation') return t('specs.automations.learned.hinder.goneAutomation')
  return t(HINDER_KEYS[p.hinder])
}

/** The button that does it. */
export function acceptWords(p: Pick<SkillProposalSummary, 'kind' | 'forUser'>, t: Say): string {
  if (p.kind !== 'new_automation') return t('specs.automations.learned.accept')
  return t(p.forUser ? 'specs.automations.learned.setUpForMe' : 'specs.automations.learned.setUp')
}

const DECIDED_KEYS: Readonly<Record<Exclude<SkillProposalState, 'waits'>, { by: string; nobody: string }>> = {
  accepted: { by: 'specs.automations.learned.decided.accepted', nobody: 'specs.automations.learned.decided.acceptedNobody' },
  rejected: { by: 'specs.automations.learned.decided.rejected', nobody: 'specs.automations.learned.decided.rejectedNobody' },
  taken_back: { by: 'specs.automations.learned.decided.takenBack', nobody: 'specs.automations.learned.decided.takenBackNobody' },
}
/** "Olivia Owner accepted it 2 minutes ago." */
export function decidedWords(p: { state: SkillProposalState; decidedBy: { name: string | null } | null }, when: string, t: Say): string | null {
  if (p.state === 'waits') return null
  const name = p.decidedBy?.name
  return name ? t(DECIDED_KEYS[p.state].by, { name, when }) : t(DECIDED_KEYS[p.state].nobody, { when })
}

export type ProposalPlace = ChatPlace
/** Where what a decided proposal made, or what one is about, can be looked at. */
export function subjectLink(p: Pick<SkillProposalSummary, 'kind' | 'skillName' | 'automationId' | 'madeAutomationId'>, at: ProposalPlace): { href: string; key: string } | null {
  if (p.kind === 'new_automation' || p.kind === 'remove_automation') {
    const id = p.kind === 'new_automation' ? p.madeAutomationId : p.automationId
    return id ? { href: automationPath(at.orgSlug, at.projectKey, id), key: 'specs.automations.learned.seeAutomation' } : null
  }
  return p.skillName ? { href: skillPath(at.orgSlug, at.projectKey, p.skillName), key: 'specs.automations.learned.seeSkill' } : null
}

// ── where it comes from ───────────────────────────────────────────────────────

export const EVENT_KEYS: Readonly<Record<LearningPlaceEvent, string>> = {
  shared: 'specs.automations.learned.event.shared',
  not_useful: 'specs.automations.learned.event.notUseful',
  not_a_problem: 'specs.automations.learned.event.notAProblem',
  rejected: 'specs.automations.learned.event.rejected',
  changed: 'specs.automations.learned.event.changed',
  failed: 'specs.automations.learned.event.failed',
  sent_back: 'specs.automations.learned.event.sentBack',
}

/** The place itself: the chat, the comment, the suggestion or the run. */
export function placeLink({ target }: Pick<LearningPlace, 'target'>, at: ProposalPlace): string | null {
  switch (target.type) {
    case 'item':
      return sharedChatPath(at.orgSlug, at.projectKey, target.itemKey, target.shareId)
    case 'run':
      return automationRunPath(at.orgSlug, at.projectKey, target.runId)
    case 'cloud_run':
      return workItemPath(at.orgSlug, at.projectKey, target.itemKey)
    case 'document': {
      const page = documentPath({ documentId: target.documentId, kind: target.kind as Parameters<typeof documentPath>[0]['kind'], specSlug: target.specSlug, name: target.name }, at)
      if (page === null) return null
      return target.suggestionId ? suggestionHref(page, target.suggestionId) : target.threadId ? threadHref(page, target.threadId) : page
    }
  }
}

// ── what the server refused ───────────────────────────────────────────────────

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  being_decided: 'specs.automations.learned.refused.beingDecided',
  no_longer_fits: 'specs.automations.learned.refused.noLongerFits',
  gone: 'specs.automations.learned.refused.gone',
  name_taken: 'specs.automations.learned.refused.nameTaken',
  changed_since: 'specs.automations.learned.refused.changedSince',
  too_late: 'specs.automations.learned.refused.tooLate',
  not_accepted: 'specs.automations.learned.refused.notAccepted',
  can_accept: 'specs.automations.learned.refused.canAccept',
  not_for_somebody: 'specs.automations.learned.refused.notForSomebody',
  no_skill: 'specs.automations.learned.refused.noLongerFits',
  no_questions: 'specs.automations.learned.try.hinder.noQuestions',
}
const OTHER_KEYS: Readonly<Record<string, { by: string; nobody: string }>> = {
  accepted: { by: 'specs.automations.learned.refused.otherAccepted', nobody: 'specs.automations.learned.refused.otherAcceptedNobody' },
  rejected: { by: 'specs.automations.learned.refused.otherRejected', nobody: 'specs.automations.learned.refused.otherRejectedNobody' },
  taken_back: { by: 'specs.automations.learned.refused.otherTookBack', nobody: 'specs.automations.learned.refused.otherTookBackNobody' },
}

/** The sentence of a refused press. What somebody else did first is said with who it was. */
export function decideProblem(error: unknown, kind: SkillProposalKind): SpecsProblem {
  const code = codeOf(error)
  if (code === 'stale_revision') return { key: 'specs.automations.learned.refused.stale' }
  if (code === 'already_decided') {
    const words = OTHER_KEYS[detailString(error, 'status') ?? ''] ?? OTHER_KEYS.accepted!
    const name = detailString(error, 'decidedByName')
    return name ? { key: words.by, values: { name } } : { key: words.nobody }
  }
  const reason = code === 'conflict' ? reasonOf(error) : undefined
  if (reason && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]!, values: { days: SKILL_LEARNING_LIMITS.goBackDays } }
  if (code === 'agent_not_ready' || code === 'quota_exceeded') return agentProblem(error)
  return kind === 'new_automation' || kind === 'remove_automation' ? automationProblem(error) : skillProblem(error)
}

// ── a try on earlier questions ────────────────────────────────────────────────

/** How often a try that runs is asked for. */
export const TRY_REFRESH_MS = 3_000

export const TRY_HINDER_KEYS: Readonly<Record<NonNullable<SkillTryView['hinder']>, string>> = {
  no_questions: 'specs.automations.learned.try.hinder.noQuestions',
  no_longer_fits: 'specs.automations.learned.try.hinder.noLongerFits',
  decided: 'specs.automations.learned.try.hinder.decided',
  no_skill: 'specs.automations.learned.try.hinder.noSkill',
  agent_not_ready: 'specs.automations.learned.try.hinder.agentNotReady',
}

/** The words over the two answers of a question: what the skill is in each. */
export const ANSWER_KEYS: Readonly<Record<'change_skill' | 'new_skill' | 'remove_skill', { now: string; changed: string }>> = {
  change_skill: { now: 'specs.automations.learned.try.now', changed: 'specs.automations.learned.try.changed' },
  new_skill: { now: 'specs.automations.learned.try.without', changed: 'specs.automations.learned.try.withNew' },
  remove_skill: { now: 'specs.automations.learned.try.now', changed: 'specs.automations.learned.try.without' },
}

/** Why there is no answer. */
export const answerProblemKey = (answer: Pick<SkillTryAnswer, 'state' | 'errorCode'>): string | null =>
  answer.state === 'failed' ? (jobErrorKey({ status: 'failed', errorCode: answer.errorCode as never }) ?? 'specs.automations.learned.try.failed') : null

/** How many of a try's answers are there, however they ended. */
export const answersThere = (run: Pick<SkillTry, 'questions'>): { there: number; of: number } => {
  const all = run.questions.flatMap((q) => [q.now, q.changed])
  return { there: all.filter((a) => a.state === 'done' || a.state === 'failed').length, of: all.length }
}

/** The sentence over the answers of a try that ended. Answers that cost nothing came from a model that nobody entered a price for. */
export function triedKey(run: Pick<SkillTry, 'questions' | 'startedBy' | 'costUsd'>) {
  const isUnknown = run.costUsd === 0 && run.questions.some((q) => q.now.state === 'done' || q.changed.state === 'done')
  if (isUnknown) return run.startedBy ? 'specs.automations.learned.try.doneByUnpriced' : 'specs.automations.learned.try.doneUnpriced'
  return run.startedBy ? 'specs.automations.learned.try.doneBy' : 'specs.automations.learned.try.done'
}
