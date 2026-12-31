/** The words for how an agent is, who answers for it, and what the service refused (LIB-1). Without React. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { StudioRegistryConflict, type StudioAgentDoes, type StudioAgentSign, type StudioAgentState, type StudioOwner, type StudioRegistryItem, type STUDIO_REGISTRY_SORTS } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDateTime, formatList, formatNumber, formatRelative, numberFormat } from '../../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf } from '../../../shell/errors'
import { studioProblem, type StudioProblem } from '../../studio-errors'

export const DOES_WORDS: Readonly<Record<StudioAgentDoes, { label: string; look: string }>> = {
  acts: { label: 'studio.registry.does.acts', look: 'bg-info-tint text-info' },
  looks: { label: 'studio.registry.does.looks', look: 'bg-success-tint text-[color:var(--success-text)]' },
  answers: { label: 'studio.registry.does.answers', look: 'bg-success-tint text-[color:var(--success-text)]' },
}

export const STATE_WORDS: Readonly<Record<StudioAgentState, { label: string; dot: string }>> = {
  no_answer: { label: 'studio.registry.state.no_answer', dot: 'bg-destructive' },
  not_heard: { label: 'studio.registry.state.not_heard', dot: 'bg-[color:var(--info-solid)]' },
  answers: { label: 'studio.registry.state.answers', dot: 'bg-success' },
  works: { label: 'studio.registry.state.works', dot: 'bg-success' },
  tried: { label: 'studio.registry.state.tried', dot: 'bg-accent-solid' },
  released: { label: 'studio.registry.state.released', dot: 'border-[1.5px] border-accent' },
  draft: { label: 'studio.registry.state.draft', dot: 'border-[1.5px] border-current' },
  not_asked: { label: 'studio.registry.state.not_asked', dot: 'border-[1.5px] border-current' },
}

export const SORT_WORDS: Readonly<Record<(typeof STUDIO_REGISTRY_SORTS)[number], string>> = {
  name: 'studio.registry.sort.name', used: 'studio.registry.sort.used', runs: 'studio.registry.sort.runs', failed: 'studio.registry.sort.failed', cost: 'studio.registry.sort.cost', owner: 'studio.registry.sort.owner', made: 'studio.registry.sort.made', changed: 'studio.registry.sort.changed', version: 'studio.registry.sort.version',
}

export const nameOfItem = (item: StudioRegistryItem): string => written(item.kind === 'own' ? item.agent.title ?? item.agent.id : item.outside.name)
export const ownerWords = (t: TFunction, owner: StudioOwner | null): string => (owner === null ? t('studio.registry.nobody') : owner.kind === 'role' ? written(owner.name) : written(owner.name ?? t('studio.registry.unnamed')))

const isSameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()
/** "08:10" for today, and with the day for every other one. */
export function sinceWords(at: string, now: number): string {
  const time = new Date(at)
  return isSameDay(time, new Date(now)) ? dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(time) : formatDateTime(time)
}
export const secondsWords = (ms: number): string => numberFormat(activeLanguage(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ms / 1000)

/** "Answers, 0.8 s", "No answer since 08:10", "Nothing heard since 08:10", "Draft". */
export function stateWords(t: TFunction, { state, sign, heardAt }: Pick<StudioRegistryItem, 'state' | 'sign' | 'heardAt'>, now: number): string {
  if (state === 'answers' && sign) return t('studio.registry.answersIn', { seconds: secondsWords(sign.tookMs) })
  if (state === 'no_answer' && sign) return t('studio.registry.noAnswerSince', { time: sinceWords(sign.since, now) })
  if (state === 'not_heard' && heardAt) return t('studio.registry.notHeardSince', { time: sinceWords(heardAt, now) })
  return t(STATE_WORDS[state].label)
}

/** Why there was no answer. A word that this page does not know is shown as it is: it is for whoever runs the Runtime. */
const REASONS: Readonly<Record<string, string>> = {
  timeout: 'studio.registry.why.timeout', too_late: 'studio.registry.why.tooLate', not_reached: 'studio.registry.why.notReached', no_connection: 'studio.registry.why.noConnection', not_allowed: 'studio.registry.why.notAllowed',
  sign_in: 'studio.registry.why.signIn', not_found: 'studio.registry.why.notFound', no_card: 'studio.registry.why.noCard', too_large: 'studio.registry.why.tooLarge', rate_limited: 'studio.registry.why.rateLimited',
  server_error: 'studio.registry.why.serverError', model_gone: 'studio.registry.why.modelGone', filtered: 'studio.registry.why.filtered', not_set_up: 'studio.registry.why.notSetUp', not_for_agent: 'studio.registry.why.notForAgent', price_unknown: 'studio.registry.why.priceUnknown',
  broken_answer: 'studio.registry.why.brokenAnswer', too_dear: 'studio.registry.why.tooDear', content_held: 'studio.registry.why.contentHeld',
}
/** `isOutside`: of another platform, where the same word can mean something else. */
export function reasonWords(t: TFunction, sign: StudioAgentSign | null, isOutside = false): string | null {
  if (!sign || sign.answers || !sign.problem) return null
  const key = isOutside && sign.problem === 'not_allowed' ? 'studio.registry.why.privateNetwork' : REASONS[sign.problem]
  return key ? t(key) : t('studio.registry.why.other', { word: sign.problem })
}

/** The share of what failed, with one place after the point, and never "0 %" for some. */
export function shareWords(failed: number, runs: number): string {
  if (runs === 0 || failed === 0) return '0'
  const share = (failed / runs) * 100
  return share < 0.1 ? `< ${numberFormat(activeLanguage()).format(0.1)}` : numberFormat(activeLanguage(), { maximumFractionDigits: 1 }).format(Math.min(share, failed < runs ? 99.9 : 100))
}
export const usedWords = (t: TFunction, lastUsedAt: string | null, now: number): string => (lastUsedAt ? t('studio.registry.usedLast', { when: formatRelative(lastUsedAt, now) }) : t('studio.registry.neverUsed'))

// ── what the service refused ─────────────────────────────────────────────────

const LIMITS: Readonly<Record<string, string>> = {
  studio_registry_folders: 'studio.registry.refused.folders', studio_agent_tags: 'studio.registry.refused.tags', studio_registry_views: 'studio.registry.refused.views', studio_registry_outside: 'studio.registry.refused.outside',
  studio_registry_fields: 'studio.registry.refused.fields', studio_agent_notes: 'studio.registry.refused.own',
}
const CARD: Readonly<Record<string, string>> = {
  not_reached: 'studio.registry.card.notReached', not_allowed: 'studio.registry.card.notAllowed', sign_in: 'studio.registry.card.signIn', not_found: 'studio.registry.card.notFound', no_card: 'studio.registry.card.noCard', too_large: 'studio.registry.card.tooLarge',
}
/** So many names stand in a sentence. */
const NAMED = 3

export const conflictOf = (error: unknown): StudioRegistryConflict | null => (codeOf(error) === 'conflict' ? StudioRegistryConflict.safeParse(detailsOf(error)).data ?? null : null)

/** `items`: the agents that the request was about. The service names an agent by its file, and the person knows it by its name. */
export function registryProblem(t: TFunction, error: unknown, items: readonly StudioRegistryItem[] = [], names?: ReadonlyMap<string, string>): { text: string } | StudioProblem {
  const conflict = conflictOf(error)
  if (conflict?.reason === 'changed') {
    const { agents, total } = conflict
    const known = (name: string): string => { const item = items.find((one) => one.kind === 'own' && one.agent.id === name); return item ? nameOfItem(item) : written(names?.get(name) ?? name) }
    const people = [...new Set(agents.map(({ by }) => written(by?.name ?? t('studio.registry.somebody'))))]
    return { text: t('studio.registry.refused.changed', { count: total, number: formatNumber(total), who: formatList(people.slice(0, NAMED)), agents: formatList(agents.slice(0, NAMED).map(({ name }) => known(name))) }) }
  }
  if (conflict?.reason === 'name_taken') return { text: t('studio.registry.refused.nameTaken', { name: written(conflict.name) }) }
  if (conflict?.reason === 'field_changed') return { text: t('studio.registry.refused.fieldChanged', { name: written(conflict.name) }) }
  if (conflict?.reason === 'other_values') return { text: t('studio.registry.refused.otherValues') }
  if (conflict?.reason === 'renamed') return { text: t('studio.registry.refused.renamed', { name: written(conflict.name) }) }
  const reason = reasonOf(error)
  if (reason === 'field_right') return { text: t('studio.registry.refused.fieldRight', { name: written(detailString(error, 'field') ?? '') }) }
  if (reason === 'no_field') return { text: t('studio.registry.refused.noField') }
  if (reason === 'no_agent') return { text: t('studio.registry.refused.noAgent') }
  if (codeOf(error) === 'validation_failed') {
    if (reason === 'secret') return { text: t('studio.registry.refused.secret') }
    if (detailString(error, 'field') === 'owner') return { text: t('studio.registry.refused.owner') }
    if (reason && CARD[reason]) return { text: t(CARD[reason]) }
  }
  const limit = codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { text: t(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) }) }
  return studioProblem(error)
}
