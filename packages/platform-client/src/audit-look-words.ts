/**
 * How a line under "Worth a look" reads (SEE-6): what happened, and why it stands there. The page and the PDF say the same words, each with its own way of
 * writing days and numbers. It names the texts and does not hold them, and names them without `web.settings.audit.`: whoever calls it puts that before the name, so
 * that the build of the web app sees which of its pages needs them (`apps/web/build/locale-split.ts`).
 */
import type { AuditLook, AuditLookOf, AuditSeal } from './schemas/audit-overview.ts'

export interface LookWords {
  /** The text `web.settings.audit.<key>`. */
  t(key: string, values?: Record<string, unknown>): string
  number(value: number): string
  /** `2027-01-10`, a day of the organisation. */
  day(day: string): string
  moment(time: string): string
  country(code: string): string
}
export interface LookLine {
  what: string
  why: string
  /** For its colour, and for no other meaning: every line says in words why it is there. */
  tone: 'unusual' | 'told' | 'stopped'
}

type Who = AuditLookOf<'export'>['who']

export function lookWords(look: AuditLook, { t: words, number, day, moment, country }: LookWords): LookLine {
  const own = (key: string, values: Record<string, unknown> = {}) => words(`look.${key}`, values)
  const nameOf = (who: Who | null): string =>
    who === null ? own('somebody') : (who.name ?? own(who.type === 'user' ? 'gone' : who.type === 'api_token' ? 'goneToken' : who.type === 'system' ? 'nexgile' : 'program'))
  const who = (one: Who): string => (one.type === 'api_token' && one.name !== null ? own('token.named', { name: one.name }) : nameOf(one))
  const counted = (key: string, count: number, values: Record<string, unknown> = {}): string => own(key, { count, number: number(count), ...values })
  switch (look.kind) {
    case 'refusals':
      return {
        what: counted('refusals.what', look.count, { name: nameOf(look.who), day: day(look.day) }),
        why: look.usual === 0 ? own('refusals.never') : own('refusals.why', { number: number(look.usual) }), tone: 'unusual',
      }
    case 'country':
      return { what: own('country.what', { name: nameOf(look.who), country: country(look.country) }), why: own('country.why', { countries: look.others.map(country).join(', ') }), tone: 'unusual' }
    case 'token': {
      const months = Math.floor(look.days / 30.44)
      return { what: own('token.what', { name: look.who.name ?? own('goneToken') }), why: months < 24 ? counted('token.why', months) : counted('token.whyYears', Math.floor(months / 12)), tone: 'unusual' }
    }
    case 'rights':
      return {
        what: look.count > 1 ? counted('rights.many', look.count, { right: own(`right.name.${look.right}`) }) : own(`right.${look.right}`, { name: look.to === null ? own('somebody') : (look.to.name ?? own('gone')) }),
        why: look.by === null ? own('rights.why') : own('rights.whyBy', { name: who(look.by) }), tone: 'told',
      }
    case 'export':
      return { what: counted('export.what', look.count, { name: who(look.who), day: day(look.day) }), why: own('export.why'), tone: 'told' }
    case 'night':
      return { what: counted('night.what', look.count, { name: nameOf(look.who), day: day(look.day) }), why: own('night.why'), tone: 'unusual' }
    case 'sending':
      return look.until === null
        ? { what: own('sending.what', { name: who(look.who) }), why: own('sending.why', { time: moment(look.at) }), tone: 'stopped' }
        : { what: own('sending.was', { name: who(look.who) }), why: own('sending.wasWhy', { from: moment(look.at), until: moment(look.until) }), tone: 'unusual' }
  }
}

/**
 * The lines for a place that has room for `most`, in the order in which they stand. Those that nobody has seen go before the others, and `keep` stays: a line that
 * somebody has just marked does not vanish from under their eyes.
 */
export function firstLooks(looks: readonly AuditLook[], most: number, keep: ReadonlySet<string> = new Set()): AuditLook[] {
  if (looks.length <= most) return [...looks]
  const chosen = new Set([...looks.filter(({ seen }) => seen === null), ...looks.filter(({ seen }) => seen !== null)].slice(0, most))
  return looks.filter((look) => chosen.has(look) || keep.has(look.id))
}

/** What is known about the seal: the line that counts, and what stands below it (`seal.<name>`). */
export interface SealWords {
  headline: string
  lines: string[]
  tone: 'whole' | 'broken' | 'unknown'
}

export function sealWords({ proof, since }: AuditSeal, { t: words, number, moment }: Pick<LookWords, 't' | 'number' | 'moment'>): SealWords {
  const own = (key: string, values: Record<string, unknown> = {}) => words(`seal.${key}`, values)
  if (proof === null) return { headline: own('never'), lines: [own('neverHint')], tone: 'unknown' }
  const last = proof.by === null ? own('last', { time: moment(proof.at) }) : own('lastBy', { time: moment(proof.at), name: proof.by.name ?? words('look.gone') })
  const rest = since.sealed + since.unsealed
  const more = rest > 0 ? [own('since', { count: rest, number: number(rest) })] : []
  if (proof.broken !== null) {
    const { number: at, at: on, why } = proof.broken
    return { headline: own('broken', { number: number(at) }), lines: [own(`why.${why}`), ...(on === null ? [] : [own('brokenOn', { time: moment(on) })]), own('brokenHint'), last], tone: 'broken' }
  }
  return proof.until === null
    ? { headline: own('nothing'), lines: [last, ...more], tone: 'unknown' }
    : { headline: own('whole', { time: moment(proof.until) }), lines: [last, own('nobody'), ...more], tone: 'whole' }
}

/** What an event was done to, by its name for people (`target.<type>`). One without a text of its own (`textOf` answers null) reads as the log has it, in words. */
export function auditTargetName(type: string | null, textOf: (key: string) => string | null): string {
  if (type === null) return textOf('target.none') ?? ''
  return textOf(`target.${type}`) ?? type.charAt(0).toUpperCase() + type.slice(1).replaceAll('_', ' ')
}
