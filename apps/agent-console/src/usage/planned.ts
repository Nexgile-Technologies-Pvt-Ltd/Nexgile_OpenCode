/** The reports of the use that go out by themselves, each Monday or on the first of a month (docs/agents/usage.md): the form of one, and what the list says about it. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { EMAIL, listOf } from '../alerts/addresses.ts'
import { roleTitle, whyWords } from '../alerts/shared.ts'
import { tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'
import { dayOf, momentIn, momentOfWall } from '../ui/time.ts'
import { type Asked, type Beside, type By, BY, type Column, COLUMNS, namesPeople, type TimeName, TIMES } from './asked.ts'
import { besideIn, groupedIn, timeIn } from './report.ts'

export type PlannedOfArea = Answer<'usage.planned'>
export type Planned = PlannedOfArea['reports'][number]

/** As the settings write it. What goes without saying is left out there. */
export interface PlannedRule {
  title?: string
  what: { time: TimeName; beside?: Beside; by: By; then?: By; columns?: readonly Column[] }
  each: 'monday' | 'month'
  at: string
  /** The people, the address and the secret are missing for somebody who may not see them. */
  to: { by: 'email'; roles?: readonly string[]; people?: readonly string[]; as: 'xlsx' | 'csv'; language: 'en' | 'de' } | { by: 'webhook'; address?: string; secret?: { named: string } }
  on?: false
}
/** The setting of a report. */
export const settingOf = (report: string): string => `reports.${report}`
export const ruleOf = ({ rule }: Pick<Planned, 'rule'>): PlannedRule => rule as unknown as PlannedRule

/** Whoever has one of these roles sees the use of an area, and only these two see what each person has used. */
const SEES_USE = ['administrator', 'auditor', 'builder', 'operator'] as const
export const rolesFor = (what: Pick<Asked, 'by' | 'then'>): readonly string[] => (namesPeople(what) ? SEES_USE.slice(0, 2) : SEES_USE)

export interface ReportDraft {
  title: string
  time: TimeName
  beside: Beside
  by: By
  then: By | null
  /** Null: the usual ones. */
  columns: readonly Column[] | null
  each: PlannedRule['each']
  at: string
  to: 'email' | 'webhook'
  roles: readonly string[]
  /** As somebody writes them, one on each line. */
  people: string
  as: 'xlsx' | 'csv'
  language: 'en' | 'de'
  address: string
  /** The name of a secret of the area. */
  secret: string
  on: boolean
}
export type DraftProblems = ReadonlyMap<string, TextKey>

/** A time that begins when the report goes out has next to nothing in it. */
const ENDED: Partial<Record<TimeName, TimeName>> = { today: 'yesterday', this_week: 'last_week', this_month: 'last_month', this_quarter: 'last_quarter' }
export const beginsThen = ({ time, each }: Pick<ReportDraft, 'time' | 'each'>): boolean => time === 'today' || (time === 'this_week' ? each === 'monday' : (time === 'this_month' || time === 'this_quarter') && each === 'month')

/** A new one begins with what the page shows, of days that are over. */
export function newDraft({ time, beside, by, then }: Asked, columns: readonly Column[] | null, { sendsMail, language }: { sendsMail: boolean; language: Texts['language'] }): ReportDraft {
  const name = 'name' in time ? (ENDED[time.name] ?? time.name) : 'last_month'
  return {
    title: '', time: name, beside, by, then, columns, each: name === 'last_week' || name === '7_days' || name === 'yesterday' ? 'monday' : 'month', at: '07:00',
    to: sendsMail ? 'email' : 'webhook', roles: ['administrator'], people: '', as: 'xlsx', language, address: '', secret: '', on: true,
  }
}

export function draftOf({ title = '', what, each, at, to, on }: PlannedRule, language: Texts['language']): ReportDraft {
  const { time, beside = 'none', by, then = null, columns = null } = what
  const none = { roles: [], people: '', as: 'xlsx', language, address: '', secret: '' } as const
  return {
    ...none, title, time, beside, by, then, columns, each, at, to: to.by, on: on !== false,
    ...(to.by === 'email' ? { roles: to.roles ?? [], people: (to.people ?? []).join('\n'), as: to.as, language: to.language } : { address: to.address ?? '', secret: to.secret?.named ?? '' }),
  }
}

/** What the settings get, or what is still missing, by the field of the form. */
export function ruleOfDraft(draft: ReportDraft): { rule: PlannedRule } | { problems: DraftProblems } {
  const { title, time, beside, by, then, columns, each, at, to, as, language, on } = draft
  const roles = draft.roles.filter((role) => rolesFor(draft).includes(role))
  const people = listOf(draft.people)
  const [address, secret] = [draft.address.trim(), draft.secret.trim()]
  const problems = new Map<string, TextKey>()
  if (!/^\d{2}:\d{2}$/.test(at)) problems.set('at', 'usage.plan.at.missing')
  if (to === 'email') {
    if (roles.length + people.length === 0) problems.set('roles', 'alerts.form.who.missing')
    if (people.some((one) => !EMAIL.test(one))) problems.set('people', 'alerts.form.people.wrong')
  } else {
    if (address === '') problems.set('address', 'alerts.form.address.missing')
    else if (!/^https?:$/.test(URL.parse(address)?.protocol ?? '')) problems.set('address', 'alerts.form.address.wrong')
    if (secret === '') problems.set('secret', 'usage.plan.secret.missing')
  }
  if (problems.size > 0) return { problems }
  return {
    rule: {
      ...(title.trim() !== '' && { title: title.trim() }), each, at,
      // a program gets every column, and nothing beside them
      what: { time, ...(to === 'email' && { beside }), by, ...(then !== null && { then }), ...(to === 'email' && columns !== null && { columns }) },
      to: to === 'email' ? { by: 'email', ...(roles.length > 0 && { roles }), ...(people.length > 0 && { people }), as, language } : { by: 'webhook', address, secret: { named: secret } },
      ...(!on && { on: false as const }),
    },
  }
}
export const isSame = (one: ReportDraft, other: ReportDraft): boolean => JSON.stringify(one) === JSON.stringify(other)

/** The field of the form for one that the Runtime names, such as `value.to.people.1`. Null: it is about no single one. */
export function fieldOf(field: string): string | null {
  const [, part, inside] = /^(?:value|rule)\.(\w+)(?:\.(\w+))?/.exec(field) ?? []
  if (part === 'to' || part === 'what') return inside ?? null
  return part === undefined || part === 'each' ? null : part
}

/** Its short name in the settings, which says what it is about. `taken`: those that there are, and those that there were: their history is of another report. */
export function newName({ title, what }: PlannedRule, taken: ReadonlySet<string>): string {
  const plain = (title ?? '').normalize('NFKD').toLowerCase().replaceAll(/\p{M}/gu, '').replaceAll(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const first = plain === '' ? `use-by-${what.by.replace('_', '-')}` : plain
  for (let count = 1; ; count++) {
    const more = count === 1 ? '' : `-${count}`
    const name = `${first.slice(0, 64 - more.length).replace(/-$/, '')}${more}`
    if (!taken.has(name)) return name
  }
}

/** What stands there, as a rule of the settings can be wrong for a page that is older than the Runtime. */
export const isReadable = ({ what }: PlannedRule): boolean => TIMES.includes(what.time) && BY.includes(what.by) && (what.columns ?? []).every((column) => COLUMNS.includes(column))

/** `Use by cost centre, then agent`, where nobody has given it a name. */
export const titleIn = (texts: Pick<Texts, 't' | 'language'>, { title, what }: Pick<PlannedRule, 'title' | 'what'>): string =>
  title === undefined ? texts.t('usage.plan.titled', { by: byIn(texts, what) }) : visible(title)
/** `cost centre, then agent`: within a sentence, English has small letters for them, and German has not. */
function byIn(texts: Pick<Texts, 't' | 'language'>, { by, then }: { by: By; then?: By | undefined }): string {
  const words = groupedIn(texts, { by, then: then ?? null })
  return texts.language === 'en' ? words.toLowerCase() : words
}
/** `Last month by cost centre, then agent, beside the month before` */
export function whatIn(texts: Pick<Texts, 't' | 'language'>, { time, beside = 'none', by, then }: PlannedRule['what']): string {
  const words = texts.t('usage.plan.what', { time: timeIn(texts, { name: time }), by: byIn(texts, { by, then }) })
  return beside === 'none' ? words : texts.t('usage.plan.what.beside', { what: words, beside: besideIn(texts, beside, { name: time }) })
}
export const whenIn = ({ t }: Pick<Texts, 't'>, { each, at }: Pick<PlannedRule, 'each' | 'at'>): string => t(`usage.plan.each.${each}.at`, { at })

/** `3 people, by email as Excel`, `finance.example.com, a program` */
export function toIn(texts: Pick<Texts, 't'>, { to }: Pick<PlannedRule, 'to'>, people: number | null): string {
  const { t } = texts
  if (to.by === 'webhook') return to.address === undefined ? t('usage.plan.to.program') : t('usage.plan.to.program.at', { host: visible(URL.parse(to.address)?.host ?? to.address) })
  return t(`usage.plan.to.${to.as}`, { people: t('usage.plan.people', { count: people ?? 0 }) })
}
/** The roles by their names, and how many single people beside them: whoever changes nothing has no form that says it. */
export function whoIn(texts: Pick<Texts, 't' | 'language'>, { to }: Pick<PlannedRule, 'to'>): string {
  if (to.by !== 'email') return ''
  return new Intl.ListFormat(tagOf(texts.language)).format([...(to.roles ?? []).map((role) => roleTitle(texts, role)), ...(to.people ?? []).map(visible)])
}

/** The first moment after `now` at which one with this time goes out. Null: the time is none yet. */
export function firstOf({ each, at }: Pick<ReportDraft, 'each' | 'at'>, timeZone: string, now: number): number | null {
  const day = new Date(`${dayOf(now, timeZone)}T00:00:00Z`)
  for (let ahead = 0; ahead <= 32; ahead++) {
    if (each === 'monday' ? day.getUTCDay() === 1 : day.getUTCDate() === 1) {
      const moment = momentOfWall(`${day.toISOString().slice(0, 10)}T${at}`, timeZone)
      if (moment === null || moment > now) return moment
    }
    day.setUTCDate(day.getUTCDate() + 1)
  }
  return null
}

/** Why somebody did not get it. The Runtime says one word for it, and a mail server a number. */
const WHY: Readonly<Record<string, TextKey>> = {
  not_here: 'usage.plan.why.not_here', may_not_see: 'usage.plan.why.may_not_see', not_made: 'usage.plan.why.not_made', counting: 'usage.plan.why.counting', no_encryption: 'usage.plan.why.no_encryption',
  secret: 'usage.plan.why.secret',
}
export function whyIn(texts: Pick<Texts, 't'>, { code, status = null }: { code: string | null; status?: number | null }): string {
  const known = WHY[code ?? '']
  if (known) return texts.t(known)
  if (/^\d{3}(?:_|$)/.test(code ?? '')) return texts.t('usage.plan.why.mail', { answer: code!.replaceAll('_', ' ') })
  return /^E[A-Z]+$/.test(code ?? '') ? texts.t('usage.plan.why.mailAway') : whyWords(texts, { code, status })
}

/** What became of the last one. Null: none went out yet. */
export function lastIn({ t, language }: Pick<Texts, 't' | 'language'>, { last, people }: Planned, timeZone: string): string | null {
  if (last === null) return null
  const at = momentIn(language, Date.parse(last.dueAt), timeZone)
  const parts = [
    last.sent > 0 && (people === null ? t('usage.plan.last.program', { at }) : t('usage.plan.last.sent', { count: last.sent, at })),
    last.waits > 0 && (people === null ? t('usage.plan.last.program.waits', { at }) : t('usage.plan.last.waits', { count: last.waits, at })),
    last.failed > 0 && (people === null ? t('usage.plan.last.program.failed', { at }) : t('usage.plan.last.failed', { count: last.failed, at })),
    last.leftOut > 0 && t('usage.plan.last.leftOut', { count: last.leftOut, at }),
  ].filter((part) => part !== false)
  return parts.length === 0 ? null : parts.join(' ')
}
