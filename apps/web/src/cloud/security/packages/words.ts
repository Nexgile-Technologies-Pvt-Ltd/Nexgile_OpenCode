/** The words of the page "Are we affected?" (SCN-4). */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { PackageAnswer, PackageHit, PackageOverview, PackagePlace } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, dayBefore, formatDateTime, formatNumber } from '../../../format'
import { serverNow } from '../../../server-clock'
import { shortName } from '../../repositories'

export const counted = (t: TFunction, key: string, count: number, more: Record<string, string> = {}): string => t(key, { count, number: formatNumber(count), ...more })

const dayOf = (at: number): string => new Date(at).toDateString()
/** "Today, 2:10", "Yesterday, 22:03", "4 Mar 2026, 10:00". */
export function whenWords(t: TFunction, at: string, now: number = serverNow()): string {
  const moment = Date.parse(at)
  const key = dayOf(moment) === dayOf(now) ? 'web.security.packages.when.today' : dayOf(moment) === dayOf(dayBefore(now)) ? 'web.security.packages.when.yesterday' : null
  return key ? t(key, { time: dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(moment) }) : formatDateTime(at)
}
/** The same inside of a sentence: "today at 2:10", "on 4 Mar 2026, 10:00". */
export function whenWithin(t: TFunction, at: string, now: number = serverNow()): string {
  const moment = Date.parse(at)
  return dayOf(moment) === dayOf(now) ? t('web.security.packages.when.todayAt', { time: dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(moment) }) : t('web.security.packages.when.on', { time: formatDateTime(at) })
}

/** Since when it is there; what was there at the first look can be older. */
export const sinceWords = (t: TFunction, { since, isSinceLeast }: Pick<PackageHit, 'since' | 'isSinceLeast'>): string => (isSinceLeast ? t('web.security.packages.since.before', { time: whenWords(t, since) }) : whenWords(t, since))

/** What brings it into the project. */
export function throughWords(t: TFunction, { through, isDirect }: Pick<PackageHit, 'through' | 'isDirect'>): string {
  if (isDirect) return t('web.security.packages.through.itself')
  return through?.length ? through.map((one) => written(one)).join(', ') : t('web.security.packages.through.unknown')
}
export const ownersWords = (t: TFunction, { owners }: Pick<PackageHit, 'owners'>): string => (owners.length > 0 ? owners.map((one) => written(one)).join(', ') : t('web.security.packages.nobody'))

/** "2.4.0, 2.3.8", or how it is asked for where no file says which one is there. */
export const versionWords = (t: TFunction, { versions, asks }: Pick<PackageHit, 'versions' | 'asks'>): string =>
  versions.length > 0 ? versions.map((one) => written(one)).join(', ') : asks.length > 0 ? t('web.security.packages.asksFor', { range: asks.map((one) => written(one)).join(', ') }) : t('web.security.packages.noVersion')

const TYPE_KEYS: Readonly<Record<PackagePlace['type'], string>> = { branch: 'web.security.packages.place.branch', tag: 'web.security.packages.place.tag', commit: 'web.security.packages.place.commit' }
export const typeWord = (t: TFunction, type: PackagePlace['type']): string => t(TYPE_KEYS[type])
const placeName = ({ type, name }: Pick<PackagePlace, 'type' | 'name'>): string => written(type === 'commit' ? name.slice(0, 12) : name)
/** "main", "tag v1.4". */
export const placeWords = (t: TFunction, place: Pick<PackagePlace, 'type' | 'name'>): string => (place.type === 'branch' ? placeName(place) : t('web.security.packages.place.named', { type: typeWord(t, place.type), name: placeName(place) }))

export const PLACE_PROBLEMS: Readonly<Record<NonNullable<PackagePlace['problem']>, string>> = {
  no_access: 'web.security.packages.problem.noAccess', not_found: 'web.security.packages.problem.notFound', host_away: 'web.security.packages.problem.hostAway', empty: 'web.security.packages.problem.empty',
}
export const FILE_PROBLEMS: Readonly<Record<PackagePlace['unread'][number]['problem'], string>> = {
  too_large: 'web.security.packages.problem.tooLarge', conflict: 'web.security.packages.problem.conflict', binary: 'web.security.packages.problem.binary', not_readable: 'web.security.packages.problem.notReadable', too_many: 'web.security.packages.problem.tooMany',
}
export const problemWords = (t: TFunction, problem: PackageOverview['unread']['named'][number]['problem']): string => t(problem in PLACE_PROBLEMS ? PLACE_PROBLEMS[problem as keyof typeof PLACE_PROBLEMS] : FILE_PROBLEMS[problem as keyof typeof FILE_PROBLEMS])

/** How old what the platform knows about weaknesses is, and why it is not of today. */
export function ageWords(t: TFunction, { isOn, readAt, problem }: PackageOverview['weaknesses']): string {
  if (!isOn) return t('web.security.packages.database.off')
  if (readAt === null) return t(problem ? 'web.security.packages.database.noneYetFailed' : 'web.security.packages.database.noneYet')
  const age = t('web.security.packages.database.read', { time: whenWithin(t, readAt) })
  return problem ? `${age} ${t(problem === 'away' ? 'web.security.packages.database.away' : 'web.security.packages.database.broken')}` : age
}

/** "3 of 312 repositories": the answer in one line. */
export function answerWords(t: TFunction, { asked, affected, maybe, using, of }: Pick<PackageAnswer, 'asked' | 'affected' | 'maybe' | 'using' | 'of'>): string {
  if (asked.kind === 'weakness' && !asked.isKnown) return t('web.security.packages.answer.unknown')
  const number = formatNumber(of)
  if (asked.kind === 'package' && asked.everyVersion) return using > 0 ? t('web.security.packages.answer.using', { count: of, used: formatNumber(using), number }) : t('web.security.packages.answer.usedNowhere', { count: of, number })
  if (affected > 0) return t('web.security.packages.answer.affected', { count: of, affected: formatNumber(affected), number })
  return maybe > 0 ? t('web.security.packages.answer.notSure', { count: of, number }) : t('web.security.packages.answer.none', { count: of, number })
}

/** What stands below it: the repositories that have other versions, and those of which nobody can be sure. */
export function besideWords(t: TFunction, { asked, affected, maybe, using }: Pick<PackageAnswer, 'asked' | 'affected' | 'maybe' | 'using'>): string[] {
  if (asked.kind === 'unclear' || (asked.kind === 'weakness' && !asked.isKnown)) return []
  if (asked.kind === 'package' && asked.everyVersion) return []
  const others = using - affected - maybe
  return [...(maybe > 0 ? [counted(t, 'web.security.packages.answer.maybe', maybe)] : []), ...(others > 0 ? [counted(t, affected + maybe > 0 ? 'web.security.packages.answer.otherVersions' : 'web.security.packages.answer.onlyOtherVersions', others)] : []), ...(using === 0 ? [t('web.security.packages.answer.notUsed')] : [])]
}

const PREFIX: Readonly<Record<PackageHit['system'], string | null>> = { npm: 'npm', PyPI: 'pypi', Maven: 'maven', NuGet: 'nuget', Go: 'go', 'crates.io': 'cargo', Packagist: 'composer', RubyGems: 'gem', Debian: null }
/** The same question for one system alone. */
export const ofSystem = (question: string, system: PackageHit['system']): string | null => PREFIX[system] && `${PREFIX[system]}:${question}`

/** A marked version stands with its name. */
/** How each of these repositories is called where all of them stand: its short name, and the full one where two have the same. */
export function namesOf(repositories: ReadonlyArray<{ id: string; fullName: string }>): (fullName: string) => string {
  const of = new Map<string, Set<string>>()
  for (const { id, fullName } of repositories) of.set(shortName(fullName), (of.get(shortName(fullName)) ?? new Set()).add(id))
  return (fullName) => ((of.get(shortName(fullName))?.size ?? 0) > 1 ? written(fullName) : shortName(fullName))
}
export const hitName = (t: TFunction, { repository, place }: Pick<PackageHit, 'repository' | 'place'>, nameOf: (fullName: string) => string = shortName): string => (place.kind === 'main' ? nameOf(repository.fullName) : t('web.security.packages.place.of', { repository: nameOf(repository.fullName), place: placeWords(t, place) }))

export const hitKey = ({ place, system, name }: Pick<PackageHit, 'place' | 'system' | 'name'>): string => `${place.id} ${system} ${name}`
