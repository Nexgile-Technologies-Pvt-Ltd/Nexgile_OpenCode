/** Words, days and numbers of the list of the members (SEE-5). */
import type { TFunction } from 'i18next'
import { PEOPLE_WAYS, type PeopleChanged, type PeopleColumn, type PeopleDoes, type PeopleFilter, type PeopleKeptWhy, type PersonLine, type PersonNumbers } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDay, formatDollars, formatList, formatNumber, numberFormat, relativeTimeFormat } from '../../../format'
import { localDay } from '../../audit-filters'
import type { ColumnWords } from '../../../studio/report/ColumnsButton'

/** The texts of the page by what comes after `web.settings.people.`. The build finds here that the settings need all of them (`build/locale-split.ts`). */
export const peopleText = (t: TFunction) => (name: string, values: Record<string, unknown> = {}): string => t(`web.settings.people.${name}`, values)

export const COLUMN_NAMES: Pick<ColumnWords<PeopleColumn>, 'words' | 'groups'> = {
  groups: [
    { title: 'web.settings.people.columns.here', columns: ['role', 'signed_in', 'active', 'way', 'invited_by', 'since', 'ends'] },
    { title: 'web.settings.people.columns.work', columns: ['projects', 'looks_after', 'tasks', 'tries', 'releases', 'answers', 'tokens', 'cost', 'runs'] },
  ],
  words: {
    role: ['web.settings.people.column.role', 'web.settings.people.column.role.more'],
    signed_in: ['web.settings.people.column.signed_in', 'web.settings.people.column.signed_in.more'],
    active: ['web.settings.people.column.active', 'web.settings.people.column.active.more'],
    projects: ['web.settings.people.column.projects', 'web.settings.people.column.projects.more'],
    looks_after: ['web.settings.people.column.looks_after', 'web.settings.people.column.looks_after.more'],
    tries: ['web.settings.people.column.tries', 'web.settings.people.column.tries.more'],
    releases: ['web.settings.people.column.releases', 'web.settings.people.column.releases.more'],
    answers: ['web.settings.people.column.answers', 'web.settings.people.column.answers.more'],
    tokens: ['web.settings.people.column.tokens', 'web.settings.people.column.tokens.more'],
    cost: ['web.settings.people.column.cost', 'web.settings.people.column.cost.more'],
    tasks: ['web.settings.people.column.tasks', 'web.settings.people.column.tasks.more'],
    way: ['web.settings.people.column.way', 'web.settings.people.column.way.more'],
    invited_by: ['web.settings.people.column.invited_by', 'web.settings.people.column.invited_by.more'],
    since: ['web.settings.people.column.since', 'web.settings.people.column.since.more'],
    ends: ['web.settings.people.column.ends', 'web.settings.people.column.ends.more'],
    runs: ['web.settings.people.column.runs', 'web.settings.people.column.runs.more'],
  },
}

const DAY_MS = 86_400_000
/** "today", "yesterday", "2 Dec", or with the year when it is not this one. Both are days without a time, where the organisation is. */
export function dayWords(day: string, today: string): string {
  const ago = Math.round((Date.parse(day) - Date.parse(today)) / DAY_MS)
  if (ago === 0 || ago === -1) return relativeTimeFormat(activeLanguage()).format(ago, 'day')
  return day.slice(0, 4) === today.slice(0, 4) ? dateTimeFormat(activeLanguage(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)) : formatDay(day)
}
/** "2.1M" from a hundred thousand on; below, every one of them. */
export const tokenWords = (tokens: number): string => (tokens < 100_000 ? formatNumber(tokens) : numberFormat(activeLanguage(), { notation: 'compact', maximumFractionDigits: 1 }).format(tokens))
export const moneyWords = (usd: string): string => formatDollars(Number(usd))

/** "4 agents, 2 sources". Null: nothing. */
export function looksAfterWords(t: TFunction, { agents, sources, documents }: NonNullable<PersonNumbers['looksAfter']>): string | null {
  const say = peopleText(t)
  const parts = ([['agents', agents], ['sources', sources], ['documents', documents]] as const).filter(([, count]) => count > 0).map(([name, count]) => say(`things.${name}`, { count, number: formatNumber(count) }))
  return parts.length === 0 ? null : formatList(parts, { style: 'narrow' })
}

/** The number of a column that is one. Null: it was not read. */
export function numberWords(t: TFunction, column: PeopleColumn, numbers: PersonNumbers): string | null {
  switch (column) {
    case 'looks_after': return numbers.looksAfter ? looksAfterWords(t, numbers.looksAfter) ?? '–' : null
    case 'cost': return numbers.costUsd === undefined ? null : moneyWords(numbers.costUsd)
    case 'tokens': return numbers.tokens === undefined ? null : tokenWords(numbers.tokens)
    case 'projects': case 'tries': case 'releases': case 'answers': case 'tasks': case 'runs': return numbers[column] === undefined ? null : formatNumber(numbers[column])
    default: return null
  }
}

/** "invited by Adam Admin, 2 Dec". */
export function invitedWords(t: TFunction, { invitedBy, member, invitation }: PersonLine, today: string): string {
  const at = invitation?.createdAt ?? member?.joinedAt
  const day = at ? dayWords(localDay(new Date(at)), today) : ''
  return invitedBy ? t('web.settings.people.invitedBy', { name: invitedBy.name ?? t('web.settings.people.noName'), day }) : t(invitation ? 'web.settings.people.invited' : 'web.settings.people.joined', { day })
}

export const nameOf = (t: TFunction, { member, invitation }: Pick<PersonLine, 'member' | 'invitation'>): string => member?.displayName || member?.email || invitation?.email || t('web.settings.members.unnamed')

const LEAST: Partial<Record<PeopleColumn, readonly number[]>> = {
  projects: [5], looks_after: [5], tries: [10, 100], releases: [5], answers: [10, 100], tokens: [100_000, 1_000_000], cost: [1, 10, 100], tasks: [5], runs: [10, 100],
}
/** The rules that a column offers, beside whoever invited them, whom only the page knows. */
export function rulesOf(column: PeopleColumn): readonly string[] {
  switch (column) {
    case 'signed_in': case 'active': return ['today', '7d', '30d', 'over30d', 'over90d', 'over365d', 'never', 'unknown']
    case 'way': return [...PEOPLE_WAYS, 'none']
    case 'since': return ['30d', '90d', '365d', 'over365d']
    case 'ends': return ['set', '30d', 'none']
    case 'invited_by': return ['nobody']
    case 'role': return []
    default: return ['none', 'some', ...LEAST[column]!.map((least) => `${least}+`)]
  }
}
/** What a rule of a column says, in a menu and at the filter that is on. */
export function ruleWords(t: TFunction, { column, rule }: PeopleFilter, { daysSince, inviters, roleLabel }: { daysSince: string | null; inviters: ReadonlyMap<string, string>; roleLabel(role: string): string }): string {
  const say = peopleText(t)
  const count = Number(/\d+/.exec(rule)?.[0] ?? 0)
  switch (column) {
    case 'role': return roleLabel(rule)
    case 'way': return rule === 'none' ? say('rule.noWay') : say(`way.${rule}`)
    case 'invited_by': return rule === 'nobody' ? say('rule.nobody') : inviters.get(rule) ?? t('web.settings.people.noName')
    case 'since': return say(rule.startsWith('over') ? 'rule.sinceOver' : 'rule.sinceWithin', { count })
    case 'ends': return rule === 'set' ? say('rule.ends') : rule === 'none' ? say('rule.noEnd') : say('rule.endsWithin', { count })
    case 'signed_in': case 'active':
      if (rule === 'today' || rule === 'never') return say(`rule.${rule}`)
      if (rule === 'unknown') return daysSince ? t('web.settings.people.notSince', { day: formatDay(daysSince) }) : say('rule.unknown')
      return say(rule.startsWith('over') ? 'rule.over' : 'rule.within', { count })
    default:
      return rule === 'none' || rule === 'some' ? say(`rule.${rule}`) : say('rule.least', { number: column === 'cost' ? formatDollars(count, { short: true }) : formatNumber(count) })
  }
}

/** Why somebody stays as they are. */
export const keptWords = (t: TFunction, why: PeopleKeptWhy): string => peopleText(t)(`kept.${why}`)

/** "Taking them out: they look after nothing here.", or what nobody would look after any more. */
export function leavesWords(t: TFunction, leaves: NonNullable<PeopleChanged['leaves']>): string {
  const say = peopleText(t)
  const parts = (['agents', 'sources', 'documents', 'tasks'] as const).filter((name) => leaves[name] > 0).map((name) => say(`things.${name}`, { count: leaves[name], number: formatNumber(leaves[name]) }))
  return parts.length === 0 ? say('leaves.nothing') : say('leaves.things', { things: formatList(parts) })
}

/** After it was done: for how many, and by name who stayed as they are and why. */
export function changedWords(t: TFunction, does: PeopleDoes, { people }: PeopleChanged): string[] {
  const say = peopleText(t)
  const count = people.filter(({ done }) => done).length
  return [say(`change.${does}.done`, { count, number: formatNumber(count) }), ...people.flatMap(({ done, name, why }) => (done ? [] : [say('change.stays', { name: name ?? t('web.settings.people.noName'), why: keptWords(t, why!) })]))]
}
