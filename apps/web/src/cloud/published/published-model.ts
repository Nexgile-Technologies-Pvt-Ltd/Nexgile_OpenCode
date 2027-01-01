/** SHW-3: what the pages of published creations say, without drawing them. */
import type { TFunction } from 'i18next'
import { PUBLICATION_AUDIENCES, type Publication, type PublicationAudience, type PublicationLook, type PublicationMay, type PublicationNeed, publicationAudiencesWithin } from '@nexgile/platform-client'
import { formatList, dateTimeFormat, formatNumber, formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { codeOf, detailString, serviceWords } from '../../shell/errors'
import { KIND_KEYS } from '../../specs/personal-data/model'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'

const sameYear = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear()

/** "7 January", with the year when it is another one. */
export function dayWords(at: string, locale: string, now: Date = new Date(serverNow())): string {
  const day = new Date(at)
  return dateTimeFormat(locale, { day: 'numeric', month: 'long', ...(!sameYear(day, now) && { year: 'numeric' }) }).format(day)
}

export const AUDIENCE_KEYS: Record<PublicationAudience, string> = { people: 'cloud.published.who.people', org: 'cloud.published.who.org', link: 'cloud.published.who.link' }

/** In a personal space nobody else can be named. */
export const audiencesFor = (isPersonal: boolean, chosen: PublicationAudience | null): PublicationAudience[] =>
  // From the most usual to the one that needs an administrator
  (['org', 'people', 'link'] as const).filter((one) => PUBLICATION_AUDIENCES.includes(one) && (!isPersonal || one !== 'people' || one === chosen))

export const NEED_KEYS: Record<Exclude<PublicationNeed, 'model'>, string> = { files: 'cloud.published.needs.files', sources: 'cloud.published.needs.sources', saves_itself: 'cloud.published.needs.savesItself' }

/** "Opened by 14 people, last 20 minutes ago." With how often the link alone opened it. */
export function visitWords(one: Pick<Publication, 'visitors' | 'linkVisits' | 'openedAt'>, locale: string, t: TFunction): string {
  if (one.openedAt === null || (one.visitors === 0 && one.linkVisits === 0)) return t('cloud.published.visits.none')
  const by = [
    ...(one.visitors > 0 ? [t('cloud.published.visits.people', { count: one.visitors })] : []),
    ...(one.linkVisits > 0 ? [t('cloud.published.visits.link', { count: one.linkVisits })] : []),
  ]
  return t('cloud.published.visits.opened', { by: formatList(by, { locale }), ago: formatRelative(one.openedAt, undefined, { locale }) })
}

export const personalWords = (personal: PublicationLook['personal'], locale: string, t: TFunction): string =>
  formatList(personal.map(({ kind, count }) => (Object.hasOwn(KIND_KEYS, kind) ? t(KIND_KEYS[kind as keyof typeof KIND_KEYS].count, { count }) : t('cloud.published.found.other', { count }))), { locale })

/** "line 4", "lines 4, 9 and 12"; what is not in the text is in what the creation keeps. */
export function linesWords(lines: readonly number[], locale: string, t: TFunction): string {
  if (lines.length === 0) return t('cloud.published.found.inData')
  return t('cloud.published.found.lines', { count: lines.length, lines: formatList(lines.map((line) => formatNumber(line, { locale })), { locale }) })
}

/** What a person can set of a page. */
export interface PublishChoice {
  audience: PublicationAudience
  people: Array<{ userId: string; displayName: string | null }>
  days: number
  visitorsWrite: boolean
  asksModel: boolean
}

const DAYS = [1, 7, 14, 30, 60, 90, 180, 365]
/** As long as the rules let it be, that one included. */
export const daysWithin = (most: number): number[] => [...new Set([...DAYS.filter((days) => days < most), most])]

/** What the card begins with: how the page is now, or the usual for a new one. `days` 0: it stays as it is. */
export function choiceOf(publication: Publication | null, may: PublicationMay, isPersonal: boolean): PublishChoice {
  if (publication) return { audience: publication.audience, people: publication.people, days: 0, visitorsWrite: publication.visitorsWrite, asksModel: publication.asksModel }
  const usual = may.audiences.includes('org') || isPersonal ? 'org' : may.audiences.at(-1) ?? 'org'
  return { audience: usual, people: [], days: may.days, visitorsWrite: false, asksModel: false }
}

const idsOf = (people: ReadonlyArray<{ userId: string }>): string => people.map(({ userId }) => userId).sort().join(' ')

/** What was changed, as the routes take it; null for nothing. */
export function changesOf(choice: PublishChoice, publication: Publication): { audience?: PublicationAudience; people?: string[]; days?: number; visitorsWrite?: boolean; asksModel?: boolean } | null {
  const changes = {
    ...(choice.audience !== publication.audience && { audience: choice.audience }),
    ...(choice.audience === 'people' && (publication.audience !== 'people' || idsOf(choice.people) !== idsOf(publication.people)) && { people: choice.people.map(({ userId }) => userId) }),
    ...(choice.days !== 0 && { days: choice.days }),
    ...(choice.visitorsWrite !== publication.visitorsWrite && { visitorsWrite: choice.visitorsWrite }),
    ...(choice.asksModel !== publication.asksModel && { asksModel: choice.asksModel }),
  }
  return Object.keys(changes).length > 0 ? changes : null
}

/** Somebody else changed the page meanwhile: what was chosen here (`mine`, from `base`) stays, and what was not touched is theirs. */
export function choiceWithTheirs(base: PublishChoice, mine: PublishChoice, theirs: PublishChoice): PublishChoice {
  const isTouched = mine.audience !== base.audience || idsOf(mine.people) !== idsOf(base.people)
  const pick = <K extends keyof PublishChoice>(key: K): PublishChoice[K] => (mine[key] === base[key] ? theirs[key] : mine[key])
  return { ...(isTouched ? { audience: mine.audience, people: mine.people } : { audience: theirs.audience, people: theirs.people }), days: mine.days, visitorsWrite: pick('visitorsWrite'), asksModel: pick('asksModel') }
}

/** The page is for more people than it opens to now. */
export const isHeldBack = ({ audience, opensTo }: Pick<Publication, 'audience' | 'opensTo'>): boolean => opensTo === 'nobody' || !publicationAudiencesWithin(opensTo).includes(audience)

const PROBLEMS: Record<string, string> = {
  changed_meanwhile: 'cloud.published.problem.changed', reach: 'cloud.published.problem.reach', asks_model: 'cloud.published.problem.asksModel', workspace_outdated: 'cloud.published.problem.outdated',
  not_built: 'cloud.published.problem.notBuilt', unreadable: 'cloud.published.problem.unreadable', too_large: 'cloud.published.problem.tooLarge', disk_full: 'cloud.published.problem.diskFull',
  not_allowed: 'cloud.published.problem.notAllowed',
  too_many_pages: 'cloud.published.problem.tooMany', workspace_unavailable: 'cloud.published.problem.unavailable', cannot_change: 'cloud.published.problem.cannotChange',
}

/** Why it did not work, in words. */
export function publishProblem(error: unknown): AgentsProblem {
  // the disk of the service, not the one of the workspace
  const ofService = serviceWords(error)
  if (ofService) return ofService
  const reason = detailString(error, 'reason')
  if (reason !== undefined && Object.hasOwn(PROBLEMS, reason)) return { key: PROBLEMS[reason]! }
  if (codeOf(error) === 'unavailable') return { key: 'cloud.published.problem.noAnswer' }
  return agentsProblem(error)
}
