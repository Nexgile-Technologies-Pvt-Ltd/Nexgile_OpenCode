/**
 * Deputies (SGN-8, docs/specs/deputies.md) as the pages hold them: the form somebody fills in, what is wrong with it
 * before it is sent, what the server refused, and the words of an entry. The server decides who may set, change and end
 * one (`mayChange`, `mayEnd`), and whether the deputy's role is enough.
 */
import { DEPUTY_LIMITS, DeputyMissingRole, type ChangeSpecDeputyBody, type FlagKey, type Member, type SetSpecDeputyBody, type SpecDeputy } from '@nexgile/platform-client'
import { browserTimeZone, dateTimeFormat, formatDate } from '../../format'
import { codeOf, detailNumber, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const DEPUTIES_FLAG = 'specs.deputies' satisfies FlagKey
/** Where everybody finds their own. */
export const DEPUTIES_PAGE = '/account/deputies'
/** Past this many projects the form offers a filter. */
export const FILTER_FROM = 8

/** Whose deputies a page is about: the reader's own, everybody's of the organisation, or those of one project. */
export type DeputyScope = { kind: 'mine' } | { kind: 'org' } | { kind: 'project'; project: { id: string; name: string } }

export type DeputyPerson = Pick<Member, 'userId' | 'displayName'>

export interface DeputyDraft {
  /** Who is away; null while nobody is chosen. */
  person: Member | null
  deputy: Member | null
  from: string
  until: string
  timeZone: string
  where: 'all' | 'chosen'
  projects: readonly string[]
}

export type DeputyField = 'person' | 'deputy' | 'from' | 'until' | 'projects'
export type DeputyFaults = Partial<Record<DeputyField, { key: string; values?: Record<string, number> }>>

/** The day it is in a time zone, `2027-01-05`. */
export function dayIn(timeZone: string, now: number): string {
  const parts = dateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now))
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

const DAY_MS = 86_400_000
export const daysAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** A day as the reader writes it: the same day in every time zone. */
export const dayWords = (day: string, locale: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC', locale })

/** Somebody an entry names, for the field that wants a member of the organisation. */
export const asMember = (person: DeputyPerson): Member => ({ userId: person.userId, displayName: person.displayName, email: null, role: 'viewer', joinedAt: '' }) as Member

/** The form of a new one (from today, for two weeks), or of one that is there. */
export function draftOf(entry: SpecDeputy | null, scope: DeputyScope, me: DeputyPerson, now: number): DeputyDraft {
  if (entry) {
    return {
      person: asMember(entry.person),
      deputy: asMember(entry.deputy),
      from: entry.from,
      until: entry.until,
      timeZone: entry.timeZone,
      where: entry.projects ? 'chosen' : 'all',
      projects: entry.projects?.map((p) => p.id) ?? [],
    }
  }
  const timeZone = browserTimeZone() ?? 'UTC'
  const today = dayIn(timeZone, now)
  return {
    person: scope.kind === 'mine' ? asMember(me) : null,
    deputy: null,
    from: today,
    until: daysAfter(today, 13),
    timeZone,
    where: scope.kind === 'project' ? 'chosen' : 'all',
    projects: scope.kind === 'project' ? [scope.project.id] : [],
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** What has to be put right before it is sent. */
export function faultsOf(draft: DeputyDraft, now: number): DeputyFaults {
  const faults: DeputyFaults = {}
  if (!draft.person) faults.person = { key: 'specs.deputies.errors.person' }
  if (!draft.deputy) faults.deputy = { key: 'specs.deputies.errors.deputy' }
  else if (draft.person?.userId === draft.deputy.userId) faults.deputy = { key: 'specs.deputies.errors.same' }
  const today = dayIn(draft.timeZone, now)
  if (!DAY.test(draft.from)) faults.from = { key: 'specs.deputies.errors.day' }
  else if (draft.from > daysAfter(today, DEPUTY_LIMITS.aheadDays)) faults.from = { key: 'specs.deputies.errors.tooFar', values: { count: DEPUTY_LIMITS.aheadDays } }
  if (!DAY.test(draft.until)) faults.until = { key: 'specs.deputies.errors.day' }
  else if (!faults.from && draft.until < draft.from) faults.until = { key: 'specs.deputies.errors.beforeFirst' }
  else if (draft.until < today) faults.until = { key: 'specs.deputies.errors.over' }
  else if (!faults.from && draft.until >= daysAfter(draft.from, DEPUTY_LIMITS.days)) faults.until = { key: 'specs.deputies.errors.tooLong', values: { count: DEPUTY_LIMITS.days } }
  if (draft.where === 'chosen' && draft.projects.length === 0) faults.projects = { key: 'specs.deputies.errors.pickProject' }
  else if (draft.where === 'chosen' && draft.projects.length > DEPUTY_LIMITS.projects) faults.projects = { key: 'specs.deputies.errors.tooManyProjects', values: { count: DEPUTY_LIMITS.projects } }
  return faults
}

/** What a new one is sent as; the person is left out when it is the reader. */
export function setBodyOf(draft: DeputyDraft, me: string): SetSpecDeputyBody {
  return {
    ...(draft.person!.userId === me ? {} : { userId: draft.person!.userId }),
    deputyUserId: draft.deputy!.userId,
    from: draft.from,
    until: draft.until,
    timeZone: draft.timeZone,
    projectIds: draft.where === 'all' ? null : [...draft.projects],
  }
}

/** Only what changed; null when nothing did. `otherProjects` of the entry are kept by leaving the projects alone. */
export function changeBodyOf(draft: DeputyDraft, entry: SpecDeputy): ChangeSpecDeputyBody | null {
  const was = draftOf(entry, { kind: 'mine' }, entry.person, 0)
  const same = was.where === draft.where && (draft.where === 'all' || (was.projects.length === draft.projects.length && was.projects.every((id) => draft.projects.includes(id))))
  const body: ChangeSpecDeputyBody = {
    ...(draft.deputy!.userId === entry.deputy.userId ? {} : { deputyUserId: draft.deputy!.userId }),
    ...(draft.from === entry.from ? {} : { from: draft.from }),
    ...(draft.until === entry.until ? {} : { until: draft.until }),
    ...(draft.timeZone === entry.timeZone ? {} : { timeZone: draft.timeZone }),
    ...(same ? {} : { projectIds: draft.where === 'all' ? null : [...draft.projects] }),
  }
  return Object.keys(body).length === 0 ? null : body
}

/** What the form of an entry shows of it. Projects that the reader does not see are in no list: then nothing is said of the projects. */
export const seenOf = (entry: SpecDeputy): DeputySeen => ({
  deputyUserId: entry.deputy.userId,
  from: entry.from,
  until: entry.until,
  timeZone: entry.timeZone,
  ...(entry.otherProjects > 0 ? {} : { projectIds: entry.projects?.map((p) => p.id) ?? null }),
})
export type DeputySeen = NonNullable<ChangeSpecDeputyBody['was']>

export interface DeputyProblem extends SpecsProblem {
  /** Where the deputy's role is too low. */
  missing?: DeputyMissingRole[]
  /** The field the sentence belongs under. */
  at?: DeputyField
}

const FIELD_PROBLEMS: Readonly<Record<string, { key: string; at: DeputyField }>> = {
  userId: { key: 'specs.deputies.errors.person', at: 'person' },
  deputyUserId: { key: 'specs.deputies.errors.deputy', at: 'deputy' },
  from: { key: 'specs.deputies.errors.day', at: 'from' },
  until: { key: 'specs.deputies.errors.day', at: 'until' },
  projectIds: { key: 'specs.deputies.errors.projects', at: 'projects' },
}

/** The sentence of a refused call. */
export function deputyProblem(error: unknown): DeputyProblem {
  const code = codeOf(error)
  if (code === 'deputy_role_missing') {
    const listed = detailsOf(error).missing
    const missing = Array.isArray(listed) ? listed.flatMap((one) => DeputyMissingRole.safeParse(one).data ?? []) : []
    return { key: 'specs.deputies.errors.roleMissing', missing }
  }
  if (code === 'not_org_member') return { key: 'specs.deputies.errors.left' }
  if (code === 'limit_reached') return { key: 'specs.deputies.errors.tooMany', values: { count: detailNumber(error, 'max') ?? DEPUTY_LIMITS.perPerson } }
  if (code === 'conflict' && reasonOf(error) === 'deputy_overlaps') return { key: 'specs.deputies.errors.overlaps' }
  const field = invalidFields(error).map((name) => FIELD_PROBLEMS[name]).find((known) => known !== undefined)
  if (field) return { key: field.key, at: field.at }
  const problem = specsProblem(error)
  if (problem.gone) return { ...problem, key: 'specs.deputies.errors.gone' }
  return problem.notAllowed ? { ...problem, key: 'specs.deputies.errors.notAllowed' } : problem
}

/** What a page lists: with `mine`, those the reader is part of (an owner's list has everybody's). */
export function listed(items: readonly SpecDeputy[], scope: DeputyScope, me: string): SpecDeputy[] {
  return scope.kind === 'mine' ? items.filter((d) => d.person.userId === me || d.deputy.userId === me) : [...items]
}

/** How an entry reads for this reader. */
export function rowKey(entry: SpecDeputy, me: string): 'specs.deputies.row.forMe' | 'specs.deputies.row.iStandIn' | 'specs.deputies.row.others' {
  return entry.person.userId === me ? 'specs.deputies.row.forMe' : entry.deputy.userId === me ? 'specs.deputies.row.iStandIn' : 'specs.deputies.row.others'
}
