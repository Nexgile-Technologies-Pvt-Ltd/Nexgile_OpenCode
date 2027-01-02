/** What a person writes for an alert, and the setting `alerts.<name>` that becomes of it, with the secrets of its ways (docs/agents/alerts.md). */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import type { Severity } from '@nexgile/agent-spec/severity'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import { decimalIn } from '@nexgile/agent-spec/values'
import type { TextKey, Texts } from '../i18n/index.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'
import { EMAIL, listOf } from './addresses.ts'
import { type Alert, type Kind, ruleOf, type Rule, TIMED, type Way, type When } from './words.ts'

/** A time as somebody writes it: `10` and `minutes`. */
export interface Span {
  count: string
  unit: Unit
}
export type Unit = 'seconds' | 'minutes' | 'hours' | 'days'
const SECONDS: Readonly<Record<Unit, number>> = { seconds: 1, minutes: 60, hours: 3600, days: 86_400 }

/** The three switches of the form. Teams and Slack are one of them. */
export type WayKind = 'email' | 'chat' | 'webhook'
export const WAY_KINDS: readonly WayKind[] = ['email', 'chat', 'webhook']
/** More the Runtime does not take. */
export const MOST_WAYS = 5

export interface DraftWay {
  /** Stays the same while the form is open. */
  key: number
  kind: WayKind
  isOn: boolean
  /** Only when the way before it did not work. */
  onlyIfFailed: boolean
  roles: readonly string[]
  /** Their addresses, with a comma or a line between them. */
  people: string
  owner: boolean
  group: boolean
  chat: 'teams' | 'slack'
  name: string
  address: string
  /** The address that the chat has given, or what signs the calls of the webhook. Empty: the one that is kept. */
  secret: string
  /** Somebody gives another one in the place of the one that is kept. */
  isReplacing: boolean
  /** What was saved: as long as it stays the same way, its secret stays too. */
  was: { way: string; isKept: boolean; /** Its place in what is saved. */ place: number } | null
}

export interface AlertDraft {
  kind: Kind
  /** Empty: the whole area. `package`, or `package/agent`. */
  of: string
  percent: string
  within: Span
  atLeast: string
  slow: Span
  usd: string
  per: 'day' | 'month'
  budget: string
  budgetPercent: string
  under: string
  from: Severity
  /** Of the rules for texts. Empty: any of them. */
  rule: string
  /** Empty: of all of its work, or of runs and answers together. */
  work: WorkKind | ''
  connection: string
  role: string
  runs: string
  days: string
  lasts: Span
  ways: readonly DraftWay[]
  /** In minutes. Empty: it is told once. */
  again: string
  quietFrom: string
  quietTo: string
  weekends: boolean
  on: boolean
}

/** The numbers that are proposed: those of the Runtime (`ALERT_NUMBERS`), and a test holds the two together. */
export const NUMBERS = {
  failed: { percent: 5, atLeast: 3, withinMinutes: 60 }, slowSeconds: 30, budgetPercent: 80, scoreUnder: 4, connectionMinutes: 10, modelMinutes: 5, approvalMinutes: 1440, scheduleMinutes: 15, queue: { runs: 100, minutes: 15 }, endsInDays: 14, requestDays: { before: 7, most: 30 }, promiseDays: { before: 1, most: 14 }, unknownActionMinutes: 10,
} as const
const LASTS: Partial<Record<Kind, number>> = { connection_away: NUMBERS.connectionMinutes, model_away: NUMBERS.modelMinutes, approval_waits: NUMBERS.approvalMinutes, schedule_late: NUMBERS.scheduleMinutes, action_unknown: NUMBERS.unknownActionMinutes, queue_long: NUMBERS.queue.minutes }
/** What holds at once, and how soon it is told again. */
const AT_ONCE: Partial<Record<Kind, string>> = { danger_reported: '60', came_back: '1440' }
/** What has to be done by a day. */
const HAS_DAYS: ReadonlySet<Kind> = new Set(['request_due', 'promise_due'])
/** What is done once needs no second message, and for an answer that has days nobody hears of it six times on one of them. */
const againOf = (kind: Kind): string => (kind === 'rule_found' || kind === 'model_changed' ? '' : HAS_DAYS.has(kind) ? '1440' : (AT_ONCE[kind] ?? '240'))
const daysOf = (kind: Kind): string => String(kind === 'request_due' ? NUMBERS.requestDays.before : kind === 'promise_due' ? NUMBERS.promiseDays.before : NUMBERS.endsInDays)
/** Of the select below "Repeat", in minutes. */
export const AGAIN = ['', '30', '60', '240', '720', '1440', '10080'] as const

const spanOf = (seconds: number, smallest: 'seconds' | 'minutes' = 'minutes'): Span => {
  const unit = (['days', 'hours', 'minutes', 'seconds'] as const).find((one) => seconds >= SECONDS[one] && seconds % SECONDS[one] === 0) ?? smallest
  // a day is asked for as hours nowhere, but 30 seconds are half a minute for nobody
  return { count: String(seconds / SECONDS[unit]), unit }
}
const spanOfMinutes = (minutes: number): Span => (minutes === 0 ? { count: '', unit: 'minutes' } : spanOf(minutes * 60))

let keys = 0
export const newWay = (kind: WayKind, more: Partial<DraftWay> = {}): DraftWay => ({
  key: ++keys, kind, isOn: false, onlyIfFailed: false, roles: kind === 'email' ? ['operator', 'administrator'] : [], people: '', owner: false, group: false, chat: 'teams', name: '', address: '', secret: '', isReplacing: false, was: null, ...more,
})

/** What makes a way the same one for the Runtime: with another address its secret is another one. */
const identityOf = ({ kind, chat, name, address }: Pick<DraftWay, 'kind' | 'chat' | 'name' | 'address'>): string => (kind === 'webhook' ? `webhook:${address.trim()}` : `${chat}:${name.trim()}`)
/** Its secret is there, and nobody has to give it again. */
export const isKept = (way: DraftWay): boolean => way.was?.isKept === true && way.was.way === identityOf(way)

export const emptyDraft = (kind: Kind, sendsMail: boolean): AlertDraft => ({
  kind, of: '', percent: String(NUMBERS.failed.percent), within: spanOfMinutes(NUMBERS.failed.withinMinutes), atLeast: kind === 'rule_found' ? '1' : String(NUMBERS.failed.atLeast), slow: { count: String(NUMBERS.slowSeconds), unit: 'seconds' }, usd: '', per: 'day', budget: '',
  budgetPercent: String(NUMBERS.budgetPercent), under: String(NUMBERS.scoreUnder), from: kind === 'rule_found' ? 'high' : 'low', rule: '', work: '', connection: '', role: '', runs: String(NUMBERS.queue.runs), days: daysOf(kind), lasts: spanOfMinutes(LASTS[kind] ?? 0),
  ways: WAY_KINDS.map((one) => newWay(one, { isOn: one === 'email' && sendsMail })), again: againOf(kind), quietFrom: '', quietTo: '', weekends: false, on: true,
})
/** What stands for another number, where the rules for texts are asked about. */
const pickOf = ({ atLeast, from, again }: AlertDraft): Pick<AlertDraft, 'atLeast' | 'from' | 'again'> => ({ atLeast, from, again })
/** Another question: its time is the one that is proposed for it. What stands there for the other questions stays. */
export const withKind = (draft: AlertDraft, kind: Kind): AlertDraft => ({
  ...draft, kind, lasts: spanOfMinutes(LASTS[kind] ?? 0), ...((draft.kind === 'model_changed' || draft.kind in AT_ONCE || HAS_DAYS.has(draft.kind)) && { again: '240' }), ...((kind === 'tries_over' || kind === 'calls_wrong' || kind === 'model_changed') && { again: '' }), ...((kind in AT_ONCE || HAS_DAYS.has(kind)) && { again: againOf(kind) }), ...((HAS_DAYS.has(draft.kind) || HAS_DAYS.has(kind)) && { days: daysOf(kind) }), ...(kind === 'rule_found' || draft.kind === 'rule_found' ? pickOf(emptyDraft(kind, false)) : {}), ways: kind === 'approval_waits' ? draft.ways : draft.ways.map((way) => ({ ...way, group: false })),
})

const wayOf = (way: Way, place: number, secret: Alert['secrets'][number]): DraftWay => {
  const more = { isOn: true, onlyIfFailed: way.onlyIfFailed ?? false }
  if (way.by === 'email') {
    return newWay('email', { ...more, roles: way.roles ?? [], people: (way.people ?? []).join('\n'), owner: way.owner ?? false, group: way.group ?? false })
  }
  const one = way.by === 'webhook' ? newWay('webhook', { ...more, address: way.address }) : newWay('chat', { ...more, chat: way.by, name: way.name })
  return { ...one, was: { way: identityOf(one), isKept: secret?.state === 'kept', place } }
}

/** The three kinds stand where they always stand. Only where a way waits for the one before it, the order that was saved says which one that is. */
const inOrder = (ways: DraftWay[]): DraftWay[] => (ways.some(({ onlyIfFailed }) => onlyIfFailed) ? ways : ways.toSorted((a, b) => WAY_KINDS.indexOf(a.kind) - WAY_KINDS.indexOf(b.kind)))

/** `alert`: as it is saved. The ways that it does not have stand there switched off. */
export function draftOf(language: Texts['language'], { alert, rule, secrets }: Pick<Alert, 'alert' | 'rule' | 'secrets'>, sendsMail: boolean): AlertDraft {
  const { when, forMinutes, tell, againMinutes, quiet, on } = ruleOf({ rule })
  const empty = emptyDraft(when.kind, sendsMail)
  const number = (value: number | undefined, other: string): string => (value === undefined ? other : decimalIn(language, String(value)))
  const has = tell.map((way, place) => wayOf(way, place, secrets[place] ?? null))
  return {
    ...empty, of: when.package === undefined ? '' : when.agent === undefined ? when.package : `${when.package}/${when.agent}`,
    percent: when.kind === 'runs_failed' ? number(when.percent, '') : empty.percent, budgetPercent: when.kind === 'budget' ? number(when.percent, '') : empty.budgetPercent,
    within: when.withinMinutes === undefined ? empty.within : spanOfMinutes(when.withinMinutes), atLeast: number(when.atLeast, empty.atLeast), slow: when.seconds === undefined ? empty.slow : spanOf(when.seconds, 'seconds'),
    usd: when.usd === undefined ? '' : decimalIn(language, /\.\d{3}$/.test(when.usd) ? `${when.usd}0` : when.usd), per: when.per ?? 'day', budget: when.budget ?? '', under: number(when.under, empty.under), from: when.from ?? empty.from, rule: when.rule ?? '', work: when.work ?? '', connection: when.connection ?? '', role: when.role ?? '',
    runs: number(when.runs, empty.runs), days: number(when.days, empty.days), lasts: spanOfMinutes(forMinutes),
    ways: inOrder([...has, ...WAY_KINDS.filter((kind) => !has.some((way) => way.kind === kind)).map((kind) => newWay(kind))]),
    again: againMinutes === null ? '' : String(againMinutes), quietFrom: quiet?.from ?? '', quietTo: quiet?.to ?? '', weekends: quiet?.weekends ?? false, on,
  }
}

// --- What becomes of it -----------------------------------------------------------------------------------------------------------------------

export type Problems = ReadonlyMap<string, TextKey>
export interface AlertValue {
  rule: Rule
  /** By the place of the way in `tell`. */
  secrets: Record<string, string>
}

/** `1.250,50` and `1,250.50` can be read in one way only: the last sign is the one before the cents. */
const withoutGroups = (text: string): string => (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(text) ? text.replaceAll('.', '') : /^\d{1,3}(?:,\d{3})+\.\d+$/.test(text) ? text.replaceAll(',', '') : text)
/** A number as people write it, or what is wrong with it. */
function numberIn(text: string, { from, to, isWhole }: { from: number; to: number; isWhole: boolean }): number | TextKey {
  const written = withoutGroups(text.replaceAll(/\s/g, ''))
  if (written === '') return 'alerts.form.number.missing'
  if (!isWhole && isUnclear(written)) return 'unsure.number'
  const value = isWhole ? String(wholeNumberOf(text) ?? '') : decimalOf(written)
  const number = Number(value)
  return /^\d{1,9}(?:\.\d{1,4})?$/.test(value) && number >= from && number <= to ? number : isWhole ? 'alerts.form.number.whole' : 'alerts.form.number.wrong'
}

/** One way as the settings write it, with what it still lacks. */
export function wayValue(way: DraftWay): { way: Way; secret: string | null; problems: Problems } {
  const problems = new Map<string, TextKey>()
  const at = (field: string): string => `way.${way.key}.${field}`
  const only = way.onlyIfFailed ? { onlyIfFailed: true } : {}
  if (way.kind === 'email') {
    const { roles } = way
    const people = listOf(way.people)
    if (roles.length + people.length === 0 && !way.owner && !way.group) problems.set(at('who'), 'alerts.form.who.missing')
    if (people.some((one) => !EMAIL.test(one))) problems.set(at('people'), 'alerts.form.people.wrong')
    return { way: { by: 'email', ...(roles.length > 0 && { roles: [...roles] }), ...(people.length > 0 && { people }), ...(way.owner && { owner: true }), ...(way.group && { group: true }), ...only }, secret: null, problems }
  }
  const secret = way.secret.trim()
  if (secret === '' && !isKept(way)) problems.set(at('secret'), way.kind === 'webhook' ? 'alerts.form.secret.missing' : 'alerts.form.chat.missing')
  const given = secret === '' ? null : secret
  if (way.kind === 'webhook') {
    const address = way.address.trim()
    if (address === '') problems.set(at('address'), 'alerts.form.address.missing')
    else if (!/^https?:$/.test(URL.parse(address)?.protocol ?? '')) problems.set(at('address'), 'alerts.form.address.wrong')
    return { way: { by: 'webhook', address, ...only }, secret: given, problems }
  }
  if (way.name.trim() === '') problems.set(at('name'), 'alerts.form.name.missing')
  return { way: { by: way.chat, name: way.name.trim(), ...only }, secret: given, problems }
}

/** The ways that are switched on, in their order. The first one has none before it. */
export const waysOn = (ways: readonly DraftWay[]): DraftWay[] => ways.filter(({ isOn }) => isOn).map((way, place) => (place === 0 && way.onlyIfFailed ? { ...way, onlyIfFailed: false } : way))

function whenOf(draft: AlertDraft, problems: Map<string, TextKey>): When {
  const read = (field: string, text: string, limits: { from: number; to: number; isWhole: boolean }): number => {
    const found = numberIn(text, limits)
    if (typeof found === 'number') return found
    problems.set(field, found)
    return 0
  }
  const span = (field: string, { count, unit }: Span, { from, to }: { from: number; to: number }): number => {
    const found = read(field, count, { from: 1, to: 999_999, isWhole: true }) * SECONDS[unit]
    if (!problems.has(field) && (found < from || found > to)) problems.set(field, 'alerts.form.span.wrong')
    return found
  }
  const [name, agent] = draft.of.split('/')
  const whose = { ...(name && { package: name }), ...(agent && { agent }) }
  const { kind } = draft
  switch (kind) {
    case 'runs_failed': return { kind, ...whose, percent: read('percent', draft.percent, { from: 0, to: 99, isWhole: false }), withinMinutes: span('within', draft.within, { from: 300, to: 86_400 }) / 60, atLeast: read('atLeast', draft.atLeast, { from: 1, to: 100_000, isWhole: true }) }
    case 'run_slow': return { kind, ...whose, seconds: span('slow', draft.slow, { from: 1, to: 86_400 }) }
    case 'cost': {
      const amount = read('usd', draft.usd, { from: 0.0001, to: 999_999_999, isWhole: false })
      return { kind, ...whose, usd: problems.has('usd') ? '0' : decimalOf(withoutGroups(draft.usd.replaceAll(/\s/g, ''))) || String(amount), per: draft.per }
    }
    case 'budget': return { kind, ...(draft.budget && { budget: draft.budget }), percent: read('budgetPercent', draft.budgetPercent, { from: 1, to: 100, isWhole: false }) }
    case 'score': return { kind, ...whose, ...(draft.work && { work: draft.work }), under: read('under', draft.under, { from: 1, to: 5, isWhole: false }) }
    case 'finding': return { kind, ...whose, ...(draft.work && { work: draft.work }), from: draft.from }
    case 'rule_found': return {
      kind, ...whose, from: draft.from, ...(draft.rule && { rule: draft.rule }), withinMinutes: span('within', draft.within, { from: 300, to: 86_400 }) / 60, atLeast: read('atLeast', draft.atLeast, { from: 1, to: 100_000, isWhole: true }),
    }
    case 'connection_away': return { kind, ...(draft.connection && { connection: draft.connection }) }
    case 'approval_waits': return { kind, ...(draft.role.trim() && { role: draft.role.trim() }) }
    case 'queue_long': return { kind, runs: read('runs', draft.runs, { from: 1, to: 1_000_000, isWhole: true }) }
    case 'promise_due': return { kind, days: read('days', draft.days, { from: 1, to: NUMBERS.promiseDays.most, isWhole: true }) }
    case 'request_due': return { kind, days: read('days', draft.days, { from: 1, to: NUMBERS.requestDays.most, isWhole: true }) }
    case 'ends_soon': return { kind, days: read('days', draft.days, { from: 1, to: NUMBERS.endsInDays, isWhole: true }) }
    case 'danger_reported':
    case 'came_back':
    case 'model_away':
    case 'model_changed':
    case 'schedule_late':
    case 'tries_over':
    case 'calls_wrong':
    case 'action_unknown': return { kind }
  }
}

export function valueOf(draft: AlertDraft): { value: AlertValue } | { problems: Problems } {
  const problems = new Map<string, TextKey>()
  const when = whenOf(draft, problems)
  const count = draft.lasts.count.trim()
  let forMinutes = 0
  if (draft.kind === 'finding' || draft.kind === 'rule_found' || draft.kind === 'model_changed' || draft.kind in AT_ONCE || HAS_DAYS.has(draft.kind)) forMinutes = 0
  else if (count === '' || count === '0') {
    if (TIMED.has(draft.kind)) problems.set('lasts', 'alerts.form.number.missing')
  } else {
    const found = numberIn(count, { from: 1, to: 999_999, isWhole: true })
    if (typeof found !== 'number') problems.set('lasts', found)
    else {
      forMinutes = (found * SECONDS[draft.lasts.unit]) / 60
      if (forMinutes > 43_200) problems.set('lasts', 'alerts.form.span.wrong')
    }
  }
  const ways = waysOn(draft.ways).map(wayValue)
  if (ways.length === 0) problems.set('ways', 'alerts.form.ways.missing')
  if (ways.length > MOST_WAYS) problems.set('ways', 'alerts.form.ways.many')
  for (const way of ways) for (const [field, problem] of way.problems) problems.set(field, problem)
  const { quietFrom, quietTo, weekends } = draft
  if ((quietFrom === '') !== (quietTo === '')) problems.set('quiet', 'alerts.form.quiet.missing')
  else if (quietFrom !== '' && quietFrom === quietTo) problems.set('quiet', 'alerts.form.quiet.same')
  if (problems.size > 0) return { problems }
  return {
    value: {
      rule: {
        when, forMinutes, tell: ways.map(({ way }) => way), againMinutes: draft.again === '' ? null : Number(draft.again),
        ...((quietFrom !== '' || weekends) && { quiet: { ...(quietFrom !== '' && { from: quietFrom, to: quietTo }), ...(weekends && { weekends: true }) } }), on: draft.on,
      },
      secrets: Object.fromEntries(ways.flatMap(({ secret }, place) => (secret === null ? [] : [[String(place), secret]]))),
    },
  }
}

/** Whether somebody has changed something: the ways that are switched off, and what was never sent, do not count. */
export function isSame(a: AlertDraft, b: AlertDraft): boolean {
  const plain = ({ ways, ...rest }: AlertDraft): string => {
    const read = valueOf({ ...rest, ways })
    if ('value' in read) return JSON.stringify([read.value.rule, read.value.secrets])
    return JSON.stringify([rest, waysOn(ways).map(({ key: _, was: __, isReplacing: ___, ...way }) => way)])
  }
  return plain(a) === plain(b)
}

const NAMES: Readonly<Record<Kind, string>> = {
  runs_failed: 'runs-fail', run_slow: 'run-slow', cost: 'cost', budget: 'budget-nearly-used', score: 'score-falls', finding: 'bad-finding', rule_found: 'rule-found', connection_away: 'connection-away', model_away: 'model-away', model_changed: 'model-changes', approval_waits: 'approval-waits', schedule_late: 'schedule-late', queue_long: 'queue-long', ends_soon: 'ends-soon', request_due: 'request-due', promise_due: 'promise-due', danger_reported: 'danger-in-a-letter', came_back: 'mail-came-back',
  action_unknown: 'action-unknown', tries_over: 'tries-over', calls_wrong: 'calls-go-wrong',
}
/** The name of a new alert says what it is, because the settings file, the record and a message have it. `taken`: names that an alert has or had. */
export function newName({ kind, package: name = '', agent = '' }: Pick<When, 'kind' | 'package' | 'agent'>, taken: ReadonlySet<string>): string {
  const of = [name, agent].filter((one) => one !== '').join('-').toLowerCase().replaceAll(/[^a-z0-9-]/g, '-')
  const named = (more: string): string => `${[NAMES[kind], of].filter((one) => one !== '').join('-').slice(0, 64 - more.length)}${more}`
  for (let count = 1; ; count++) {
    const one = named(count === 1 ? '' : `-${count}`)
    if (!taken.has(one)) return one
  }
}

/** The field of the form for one that the Runtime names, such as `rule.when.percent`, `rule.tell.1.address` or `secrets.0`. Null: it is about no single field. */
export function fieldOf(field: string, draft: AlertDraft): string | null {
  // a test has the ways alone, without the rest of the rule
  const [part, name, place, last] = field.replace(/^tell(?=\.|$)/, 'rule.tell').split('.')
  const wayAt = (at: string | undefined): number | undefined => waysOn(draft.ways)[Number(at)]?.key
  if (part === 'secrets') return wayAt(name) === undefined ? null : `way.${wayAt(name)}.secret`
  if (part !== 'rule') return null
  if (name === 'tell') {
    const key = wayAt(place)
    return key === undefined ? 'ways' : `way.${key}.${last === 'people' || last === 'address' || last === 'name' ? last : 'who'}`
  }
  if (name === 'forMinutes') return 'lasts'
  if (name === 'quiet') return 'quiet'
  if (name === 'againMinutes') return 'again'
  if (name !== 'when') return null
  const FIELDS: Readonly<Record<string, string>> = { percent: draft.kind === 'budget' ? 'budgetPercent' : 'percent', withinMinutes: 'within', atLeast: 'atLeast', seconds: 'slow', usd: 'usd', budget: 'budget', under: 'under', connection: 'connection', from: 'from', role: 'role', runs: 'runs', days: 'days', work: 'work', package: 'of', agent: 'of' }
  return FIELDS[place ?? ''] ?? 'kind'
}
