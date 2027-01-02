/** The words for bringing one branch into another one, without React (BLD-9, docs/agents/bring-into.md). */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { PullRequestAccount, PullRequestMergeWay, StudioComparison, StudioPromotion, StudioPromotionNeeds, StudioPromotionProblem, StudioPromotionRefusal, StudioPromotionStep } from '@nexgile/platform-client'
import { activeLanguage, formatList, formatNumber, numberFormat } from '../../format'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { textOf } from '../changes/sentences'
import { sectionsOf, type Form, type TitlesOf } from '../changes/comparison'
import { studioProjectPath } from '../paths'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { whoWords } from '../who'

/** What the page about Git shows beside the list: a new one (`into`: the branch into which it goes) or one that is there (`bring`). Everything is in the address, so that a link and the way back open it again. */
export interface BringPlace {
  into?: string | null
  bring?: string | null
  /** With `bring`: the question whether it goes back is open. */
  undo?: '1' | null
  /** The whole of what changes, in one of its three forms. */
  show?: Form | null
  file?: string | null
  line?: string | null
  side?: string | null
  workflow?: string | null
  step?: string | null
}
export const bringPath = (orgSlug: string, projectId: string, place: BringPlace = {}): string => studioProjectPath(orgSlug, projectId, 'git', { ...place })

/** How a pull request is merged at its Git host. The texts are Studio's own: those of the page of all pull requests load with that page. */
export const WAY_KEYS: Readonly<Record<PullRequestMergeWay, string>> = {
  merge: 'studio.promotions.host.merge.way.merge', squash: 'studio.promotions.host.merge.way.squash', rebase: 'studio.promotions.host.merge.way.rebase', rebase_merge: 'studio.promotions.host.merge.way.rebaseMerge', fast_forward: 'studio.promotions.host.merge.way.fastForward',
  queue: 'studio.promotions.host.merge.way.queue',
}
/** Why nobody merges from here in this person's name. */
export const ACCOUNT_KEYS: Readonly<Record<Exclude<PullRequestAccount, 'linked'>, string>> = {
  not_linked: 'studio.promotions.host.decide.account.notLinked', ended: 'studio.promotions.host.decide.account.ended', sso: 'studio.promotions.host.decide.account.sso', no_sign_in: 'studio.promotions.host.decide.account.noSignIn', turned_off: 'studio.promotions.host.decide.account.turnedOff',
}
/** What a person can repair on the page of their own accounts. */
export const canLink = (account: PullRequestAccount): boolean => account === 'not_linked' || account === 'ended' || account === 'sso'

/** So many names stand in one sentence. */
const NAMES = 3
export const quoted = (t: TFunction, name: string): string => t('studio.branches.git.quoted', { name })
/** "a, b, c and 4 more" */
export function someOf(t: TFunction, names: readonly string[], total = names.length, most = NAMES): string {
  const shown = names.slice(0, total > most ? most : total)
  const rest = total - shown.length
  return formatList(rest > 0 ? [...shown, t('studio.git.others.more', { count: rest, number: formatNumber(rest) })] : shown)
}

/** The first sentences of what changes, what is riskier first, and how many there are beside them. */
export function firstSentences(t: TFunction, comparison: Pick<StudioComparison, 'changes' | 'total'>, titles: TitlesOf, most: number): { sentences: string[]; more: number } {
  const all = sectionsOf(comparison, t, titles).flatMap(({ groups }) => groups.flatMap(({ title, entries }) => entries.map(({ sentence, inside }) => `${[title, ...inside].join(' › ')}: ${textOf(sentence)}`)))
  const total = Object.values(comparison.total).reduce((sum, count) => sum + count, 0)
  return { sentences: all.slice(0, most), more: Math.max(0, total - Math.min(most, all.length)) }
}
/** Steps of workflows that are new, different or gone. */
export const changedSteps = ({ changes }: Pick<StudioComparison, 'changes'>): number =>
  new Set(changes.flatMap(({ part, id, inside }) => (part === 'workflows' ? inside.filter(({ what }) => what === 'step').slice(-1).map((step) => `${id} ${step.id}`) : []))).size

// ── who has to say yes ───────────────────────────────────────────────────────

/** "Olivia Owner or Adam Admin", or what they are called together: "Head of finance (Olivia Owner)". */
export function yesWords(t: TFunction, { who, more, title }: NonNullable<StudioPromotionNeeds['yes']>): string {
  if (who.length === 0) return title ? t('studio.promotions.yes.titleNobody', { title }) : t('studio.promotions.yes.nobody')
  const names = who.map((person) => whoWords(t, person, t('studio.releases.somebody')))
  const shown = names.slice(0, NAMES)
  const rest = more + names.length - shown.length
  const list = formatList(rest > 0 ? [...shown, t('studio.git.others.more', { count: rest, number: formatNumber(rest) })] : shown, { type: 'disjunction' })
  return title ? t('studio.promotions.yes.title', { title, names: list }) : list
}
const WHY: Readonly<Record<NonNullable<StudioPromotionNeeds['yes']>['because'][number], string>> = {
  protected: 'studio.promotions.yes.protected', changed_there: 'studio.promotions.yes.changedThere', second: 'studio.promotions.yes.second', people: 'studio.promotions.yes.people',
}
export const whyYes = (t: TFunction, { because }: NonNullable<StudioPromotionNeeds['yes']>): string[] => because.map((why) => t(WHY[why]))

/** One thing that a step asks for, and whether it holds. */
export interface Condition {
  name: 'tests' | 'judge' | 'second' | 'people'
  text: string
  /** Null: nobody can say it here, such as in the picture of the way. */
  ok: boolean | null
}
export const averageWords = (value: number): string => numberFormat(activeLanguage(), { maximumFractionDigits: 2 }).format(value)
export function conditionsOf(t: TFunction, { tests, judge, second, people }: StudioPromotionStep): Condition[] {
  return [
    ...(tests ? [{ name: 'tests' as const, ok: tests.ok, text: t(tests.ok ? 'studio.promotions.step.tests' : 'studio.promotions.step.testsNot') }] : []),
    ...(judge ? [{ name: 'judge' as const, ok: judge.ok, text: judge.average === null ? t('studio.promotions.step.judgeNone', { least: averageWords(judge.least) }) : t(judge.ok ? 'studio.promotions.step.judge' : 'studio.promotions.step.judgeNot', { least: averageWords(judge.least), average: averageWords(judge.average), title: written(judge.title ?? '') }) }] : []),
    ...(second ? [{ name: 'second' as const, ok: second.ok, text: t(second.ok ? 'studio.promotions.step.second' : 'studio.promotions.step.secondNot') }] : []),
    ...(people ? [{ name: 'people' as const, ok: people.ok, text: people.title ? t(people.ok ? 'studio.promotions.step.title' : 'studio.promotions.step.titleNot', { title: people.title }) : t(people.ok ? 'studio.promotions.step.people' : 'studio.promotions.step.peopleNot') }] : []),
  ]
}
/** What no yes helps against: the tests and the judges. */
export const isHeld = (step: StudioPromotionStep | null): boolean => step !== null && (step.kind === 'skips' || step.tests?.ok === false || step.judge?.ok === false)

// ── what is wrong ────────────────────────────────────────────────────────────

const REFUSED: Readonly<Record<StudioPromotionRefusal['reason'], string>> = {
  both_changed: 'studio.promotions.refused.bothChanged', newer_version: 'studio.promotions.refused.newer', nothing_new: 'studio.promotions.refused.nothingNew', waits_already: 'studio.promotions.refused.waits',
  ended: 'studio.promotions.refused.ended', is_undone: 'studio.promotions.refused.isUndone', later_first: 'studio.promotions.refused.laterFirst', not_yours: 'studio.promotions.refused.notYours',
  no_repository: 'studio.promotions.refused.noRepository', changed_there: 'studio.promotions.refused.changedThere', needs_yes: 'studio.promotions.refused.needsYes', head_moved: 'studio.promotions.refused.headMoved',
  not_open: 'studio.promotions.refused.notOpen', account: 'studio.promotions.refused.account', host: 'studio.promotions.refused.host', skips_step: 'studio.promotions.refused.skipsStep', step_not_ready: 'studio.promotions.refused.stepNotReady',
}
/** `details` of a refused change, when it is one of this part. */
export const refusalOf = (error: unknown): StudioPromotionRefusal | null => (codeOf(error) === 'conflict' && Object.hasOwn(REFUSED, reasonOf(error) ?? '') ? (detailsOf(error) as unknown as StudioPromotionRefusal) : null)
/** `host`: what the server of the repository is called. */
export function promotionProblem(t: TFunction, error: unknown, host: string): StudioProblem {
  const refusal = refusalOf(error)
  // nothing of Nexgile is away then
  if (reasonOf(error) === 'host_unavailable') return { key: 'studio.promotions.refused.hostAway', values: { host } }
  if (!refusal) return studioProblem(error)
  if (refusal.reason === 'account' && refusal.needs && refusal.needs !== 'linked') return { key: ACCOUNT_KEYS[refusal.needs], values: { host } }
  if (refusal.reason === 'host' && !refusal.words) return { key: 'studio.promotions.refused.hostSilent', values: { host } }
  if (refusal.reason === 'step_not_ready') return { key: refusal.missing?.includes('tests') ? 'studio.promotions.refused.stepNotReady' : 'studio.promotions.refused.stepJudges' }
  return { key: REFUSED[refusal.reason], values: { host, name: refusal.branch?.name ?? refusal.step?.name ?? t('studio.branches.another'), words: written(refusal.words ?? '') } }
}

/** Why a pull request is not there yet, or does not go on. */
export const REQUEST_PROBLEMS: Readonly<Record<StudioPromotionProblem, string>> = {
  target_behind: 'studio.promotions.request.targetBehind', both_changed: 'studio.promotions.request.bothChanged', nothing_new: 'studio.promotions.request.nothingNew', secret: 'studio.promotions.request.secret',
  repository_gone: 'studio.promotions.request.repositoryGone', repository_too_large: 'studio.promotions.request.tooLarge', no_access: 'studio.promotions.request.noAccess', no_right: 'studio.promotions.request.noRight',
  branch_protected: 'studio.promotions.request.branchProtected', refused: 'studio.promotions.request.refused', not_answering: 'studio.promotions.request.notAnswering', rate_limited: 'studio.promotions.request.rateLimited',
}

// ── one of the history ───────────────────────────────────────────────────────

export type Standing = 'asked' | 'open' | 'merged' | 'done' | 'undone' | 'closed' | 'withdrawn'
export const standingOf = ({ state, undone, request }: Pick<StudioPromotion, 'state' | 'undone' | 'request'>): Standing => (undone ? 'undone' : state === 'open' && request?.at === 'merged' ? 'merged' : state)
export const STANDINGS: Readonly<Record<Standing, { label: string; look: string }>> = {
  asked: { label: 'studio.promotions.state.asked', look: 'bg-info-tint text-foreground' },
  open: { label: 'studio.promotions.state.open', look: 'bg-accent-tint text-accent' },
  merged: { label: 'studio.promotions.state.merged', look: 'bg-accent-tint text-accent' },
  done: { label: 'studio.promotions.state.done', look: 'bg-success-tint text-success' },
  undone: { label: 'studio.promotions.state.undone', look: 'bg-fill-selected text-foreground' },
  closed: { label: 'studio.promotions.state.closed', look: 'bg-fill-selected text-foreground' },
  withdrawn: { label: 'studio.promotions.state.withdrawn', look: 'bg-fill-selected text-foreground' },
}
/** A pull request that ended, and not by a press of a person here: somebody merged or closed it at its host. */
export const endedAtHost = ({ way, state, ended }: Pick<StudioPromotion, 'way' | 'state' | 'ended'>): boolean => way === 'pull_request' && state !== 'withdrawn' && ended !== null && ended.by === null
export const BADGE = 'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'
