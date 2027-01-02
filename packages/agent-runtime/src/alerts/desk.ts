/**
 * The alerts of an area at work (OBS-4). From time to time each question of the settings is asked. A cause that lasts long enough opens an alert, which is
 * told once by all its ways, again after a while as long as nobody has taken it, and once more when it is over.
 *
 * All that is known stands in the database, so several programs do it together and a program that was killed leaves nothing half done: one of them looks
 * at a time, a telling is one row for each way and person, and one program sends each row.
 */
import type { BudgetToSee } from '../budgets/index.ts'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { areaInWords, isForTests } from '../for-tests/index.ts'
import type { Mailer } from '../people/mail/mailer.ts'
import { MailRefused } from '../people/mail/mailer.ts'
import { codeOf } from '../people/mail/outbox.ts'
import { replyFor, replyToOf } from '../people/mail/reply.ts'
import { type Answered, sendOutside, sendSigned, type SendDeps } from '../programs/send.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { openSecret } from '../secrets/stored.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import {
  addAlertMessages, addressesOfLeft, addTrouble, type AlertMessageKind, type AlertMessageRow, type AlertTimeRow, type AreaRow, type AreaTx, delayAlertMessage, deleteOldAlerts, deleteTrouble, dropAlertTimes, endAlertMessage, endAlertMessages, getAlertSecrets, getArea,
  getPersonInArea, giveAlertBack, hasAlertWork, holdAlertRound, LAST_WAY, listAlertMessages, listAlertTimesNow, listConnections, listConnectionTests, listIdentities, listPeopleFor, listTakenByNobody, type NewAlertMessage, type PersonInArea, putAlertTime,
  type Store, takeAlert, takeAlertLook, takeAlertMessages, wasAlertOver, isOfPeople,
} from '../store/index.ts'
import { keyOfSecret } from '../triggers/signature.ts'
import { type Cause, type Causes, causesOf, isOfDay } from './causes.ts'
import { isQuiet } from './quiet.ts'
import { type AlertRule, type AlertRules, type AlertWay, type AlertWhen, type EmailWay, ONCE_KINDS, wayKey } from './rule.ts'
import { emailOf, headOf, isUsedUp, type Said, sayingOf, slackBodyOf, teamsBodyOf, testSaying } from './words.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

export const ALERT_TIMES = {
  /** So long a cause has to be gone until an alert is over. */
  calmMinutes: 5,
  /** The same when it was over already in the last two hours, and came back. */
  calmAgainMinutes: 30,
  cameBackMs: 2 * HOUR,
  /** Nobody has looked for so long: what was seen before does not count as lasting. */
  gapMs: 5 * MINUTE,
  /** Between two tests of a connection. */
  looksMs: MINUTE,
  /** After the first, second and third try. */
  pausesMs: [10 * SECOND, 30 * SECOND, 90 * SECOND] as readonly number[],
  /** So long a message belongs to the program that sends it. */
  leaseMs: MINUTE,
  mailLeaseMs: 5 * MINUTE,
  /** What was told stays on the page for so long. */
  keepMs: 90 * 24 * HOUR,
} as const
const AT_ONCE = 20
/** When a network is down, a hundred connections are away. So many are told one by one, and all others in one alert together. */
export const MOST_SINGLE = 5
/** What such an alert is about. */
export const SEVERAL = { several: 'yes' } as const
const LOOKS_AT_ONCE = 8

/** The entry on the page Problems. */
export const NOT_SENT = 'alert.not_sent'
export const ADMINISTRATOR = 'administrator'

export interface AlertDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  rulesOf(areaId: string): AlertRules
  budgetsOf(areaId: string): Promise<readonly BudgetToSee[]>
  /** Whether a person holds the whole area. */
  isStopped(areaId: string): Promise<boolean>
  /** Tests a connection as the Runtime itself, and keeps what the test finds. */
  testConnection(areaId: string, connection: string, signal: AbortSignal): Promise<void>
  /** Null: this installation sends no emails. */
  mailer: Pick<Mailer, 'send'> | null
  sending: Omit<SendDeps, 'now'>
  /** Where people open the Console. */
  address: string
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

/** What became of a test, for each way in the order of the alert. */
export interface TestedWay {
  way: string
  ok: boolean
  /** Of an answer over HTTP. */
  status: number | null
  code: string | null
}

const keyOf = (about: Record<string, string>): string => JSON.stringify(Object.entries(about).toSorted(([a], [b]) => (a < b ? -1 : 1)))
const holds = (about: Record<string, string>, part: Record<string, string>): boolean => Object.entries(part).every(([name, value]) => about[name] === value)
const later = (at: Date, ms: number): Date => new Date(at.getTime() + ms)
/** What an entry on the page Problems calls the way. Of an address only its host: what follows it can be a secret. */
export const wayName = ({ by, target }: Pick<AlertMessageRow, 'by' | 'target'>): string => (by === 'webhook' ? `webhook ${URL.parse(target)?.host ?? ''}` : by === 'email' ? 'email' : `${by} ${target}`)
const WAY_WORDS: Record<string, string> = { email: 'by email', teams: 'to the chat in Teams', slack: 'to the chat in Slack', webhook: 'to its webhook' }

const INSTEAD = {
  next: 'The next way of the alert was taken.',
  others: 'Others were told, or are still being told.',
  administrators: 'So the administrators of the area were told by email.',
  nobody: 'Nobody was told instead.',
} as const

/** Why nothing more is tried: what the answer says does not change within a minute. */
const FINAL: ReadonlySet<string> = new Set(['no_people', 'no_mail', 'no_address', 'no_secret', 'secret', 'host_never', 'host_inside', 'refused', 'redirect'])
const isFinal = ({ status, code }: { status: number | null; code: string | null }): boolean => (code !== null && FINAL.has(code)) || (status !== null && status >= 400 && status < 500 && ![408, 425, 429].includes(status))

interface Around {
  now: Date
  timeZone: string
  area: Said['area']
  rules: AlertRules
}

/** Every message names its area, and with that says when it is there for tests. */
const saidArea = (area: Pick<AreaRow, 'id' | 'name' | 'settings'>): Said['area'] => ({ id: area.id, name: areaInWords(area.name, isForTests(area)) })

/** Both are about the same secret with a day, which was not renewed in between. */
const isLaterNotice = (one: Pick<AlertTimeRow, 'about'>, before: Pick<AlertTimeRow, 'about'>): boolean =>
  one.about.days !== undefined && before.about.days !== undefined && one.about.what === before.about.what && one.about.named === before.about.named && one.about.setting === before.about.setting

export class AlertDesk {
  constructor(private readonly options: AlertDeskOptions) {}

  linkOf = (areaId: string, id?: string): string => `${this.options.address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/alerts${id === undefined ? '' : `/${encodeURIComponent(id)}`}`

  // --- What there is a cause for ------------------------------------------------------------------------------------------------------------

  /** Asks the connections of the alerts whether they answer. Of several programs, one asks each of them. */
  async lookAtConnections(areaId: string, signal: AbortSignal): Promise<number> {
    const { store, clock, rulesOf, testConnection, log } = this.options
    const wanted = Object.values(rulesOf(areaId)).flatMap(({ on, when }) => (on && when.kind === 'connection_away' ? [when.connection ?? null] : []))
    if (wanted.length === 0) return 0
    const now = clock.now()
    const due = await store.inArea(areaId, async (tx) => {
      const tests = new Map((await listConnectionTests(tx)).map((one) => [one.connection, one]))
      const names: string[] = []
      for (const row of await listConnections(tx)) {
        const { name } = row
        // of one where each person signs in, no test says anything for all. One that refuses our sign-in is asked rarely, or the account is locked
        if (isOfPeople(row) || !(wanted.includes(null) || wanted.includes(name)) || tests.get(name)?.refusedSince) continue
        if (await takeAlertLook(tx, name, { now, next: later(now, ALERT_TIMES.looksMs) })) names.push(name)
      }
      return names
    }, 'alerts.connections')
    const { length } = due
    await Promise.all(Array.from({ length: LOOKS_AT_ONCE }, async () => {
      for (let name = due.shift(); name !== undefined && !signal.aborted; name = due.shift()) {
        const connection = name
        await testConnection(areaId, connection, signal).catch((error: unknown) => signal.aborted || log.warn('alerts_connection_not_tested', { area: areaId, connection, error: error instanceof Error ? error.name : 'unknown' }))
      }
    }))
    return length
  }

  /** Asks each question once. Gives whether something may have to be sent. */
  async round(areaId: string): Promise<boolean> {
    const { store, clock, rulesOf, budgetsOf, isStopped } = this.options
    const rules = rulesOf(areaId)
    const isThere = Object.keys(rules).length > 0
    if (!isThere && !(await store.inArea(areaId, hasAlertWork, 'alerts.work'))) return false
    const asks = (kind: AlertWhen['kind']): boolean => Object.values(rules).some(({ on, when }) => on && when.kind === kind)
    // the moment comes before everything that is read: whoever read earlier than another program writes nothing down
    const now = clock.now()
    const [budgets, stopped] = [asks('budget') ? await budgetsOf(areaId) : [], asks('queue_long') && (await isStopped(areaId))]
    await store.inArea(areaId, async (tx) => {
      if (!(await holdAlertRound(tx, now))) return
      const { timeZone, ...area } = (await getArea(tx))!
      const around: Around = { now, timeZone, area: saidArea(area), rules }
      const times = Map.groupBy(await listAlertTimesNow(tx), ({ alert }) => alert)
      for (const [alert, rule] of Object.entries(rules)) {
        const its = (times.get(alert) ?? []).filter(({ overAt }) => overAt === null)
        const causes = rule.on ? await causesOf(tx, rule.when, now, { alert, timeZone, budgets, isStopped: stopped }) : null
        await this.settle(tx, alert, rule, its, causes, around)
      }
      for (const [alert, its] of times) if (!Object.hasOwn(rules, alert)) for (const one of its) if (one.overAt === null) await this.endNow(tx, one, 'removed', around)
      const open = await listAlertTimesNow(tx)
      const left = open.some(({ takenBy }) => takenBy !== null) ? await listTakenByNobody(tx) : new Set<string>()
      for (const time of open) {
        // the notice of 7 days before takes the place of the one of 30 days before: the secret waits as it did
        if (time.overAt !== null && open.some((one) => one.overAt === null && one.alert === time.alert && isLaterNotice(one, time))) await putAlertTime(tx, { ...time, endTold: true })
        else if (time.overAt !== null) await this.tellEnd(tx, time, around)
        else if (time.openedAt !== null) await this.tell(tx, time, left.has(time.id), around)
      }
    }, 'alerts.round')
    return true
  }

  /** Once a day: what is over for long goes. */
  async clean(areaId: string): Promise<number> {
    const now = this.options.clock.now()
    return await this.options.store.inArea(areaId, (tx) => deleteOldAlerts(tx, { before: later(now, -ALERT_TIMES.keepMs), now }), 'alerts.clean')
  }

  private async settle(tx: AreaTx, alert: string, rule: AlertRule, times: readonly AlertTimeRow[], causes: Causes | null, around: Around): Promise<void> {
    if (causes === null) {
      for (const time of times) await this.endNow(tx, time, 'off', around)
      return
    }
    const { now } = around
    const left = new Map(times.map((time) => [keyOf(time.about), time]))
    const together = left.get(keyOf(SEVERAL)) ?? null
    const open: AlertTimeRow[] = []
    const due: Array<{ next: AlertTimeRow; cause: Cause }> = []
    const apart: AlertTimeRow[] = []
    for (const cause of causes.there) {
      const before = left.get(keyOf(cause.about)) ?? null
      const next = this.next(alert, rule, before, cause, now)
      if (next === null) continue
      left.delete(keyOf(cause.about))
      if (cause.isApart) {
        if (!before?.openedAt && next.openedAt !== null) apart.push(next)
      } else if (before?.openedAt) open.push(next)
      else if (next.openedAt !== null) due.push({ next, cause })
      await putAlertTime(tx, { ...next, openedAt: before?.openedAt ?? null })
    }
    if (due.length > 0 && (together?.openedAt || open.length + due.length > MOST_SINGLE)) {
      left.delete(keyOf(SEVERAL))
      const since = new Date(Math.min(...due.map(({ next }) => next.since.getTime())))
      const { cause } = due[0]!
      const all = this.next(alert, rule, together, { about: SEVERAL, found: { ...cause.found, first: cause.about, count: due.length, among: due.slice(0, MOST_SINGLE).map(({ cause: one }) => Object.values(one.about).join(' ')) }, since }, now)!
      if (together?.openedAt) await putAlertTime(tx, all)
      else await this.open(tx, all, now)
    } else for (const { next } of due) await this.open(tx, next, now)
    for (const next of apart) await this.open(tx, next, now)
    const { unknown } = causes
    const gone = [...left.values()].filter(({ about }) => unknown !== 'all' && !unknown.some((one) => holds(about, one)))
    await dropAlertTimes(tx, gone.filter(({ openedAt }) => openedAt === null).map(({ id }) => id))
    for (const time of gone.filter(({ openedAt }) => openedAt !== null)) {
      const fineSince = time.fineSince ?? now
      const isOver = now.getTime() - fineSince.getTime() >= time.calmMinutes * MINUTE
      const next: AlertTimeRow = { ...time, fineSince, ...(isOver && { overAt: fineSince, overWhy: 'fine' as const }) }
      await putAlertTime(tx, next)
      if (isOver) await this.note(tx, 'alert.over', next)
    }
  }

  /** What this cause makes of the row that is there: with `openedAt` when it has lasted long enough. Null: nothing, as if there was no cause. */
  private next(alert: string, rule: AlertRule, before: AlertTimeRow | null, cause: Cause, now: Date): AlertTimeRow | null {
    const isOpen = before !== null && before.openedAt !== null
    if (cause.isNear && !isOpen) return null
    const isForgotten = before !== null && !isOpen && now.getTime() - before.seenAt.getTime() > ALERT_TIMES.gapMs
    const since = cause.since ?? (before && !isForgotten ? before.since : now)
    const isDue = (cause.seenUntil ?? now).getTime() - since.getTime() >= rule.forMinutes * MINUTE
    // the tables say since when: they say it again the next time, and an older one that was solved counts no more
    if (cause.since !== null && !isDue) return null
    const row: AlertTimeRow = before ?? {
      id: Bun.randomUUIDv7(), alert, about: cause.about, asked: {}, found: {}, since, seenAt: now, openedAt: null, fineSince: null, calmMinutes: ALERT_TIMES.calmMinutes, telling: 0, againAt: null, takenBy: null, takenAt: null, overAt: null, overWhy: null,
      endTold: false,
    }
    const asked = { when: rule.when, forMinutes: rule.forMinutes } as unknown as JsonObject
    // somebody gave more, and that is used up too
    const isUsedUpAnew = isOpen && isUsedUp(cause) && !isUsedUp(before)
    return { ...row, ...(isUsedUpAnew && { againAt: now }), asked, found: cause.found, since: isOpen && before.since < since ? before.since : since, seenAt: now, fineSince: null, openedAt: row.openedAt ?? (isDue ? now : null) }
  }

  /** One that was over a moment ago and came back has to be gone for longer now: else it opens and ends all day. */
  private async open(tx: AreaTx, time: AlertTimeRow, now: Date): Promise<void> {
    const cameBack = await wasAlertOver(tx, time, later(now, -ALERT_TIMES.cameBackMs))
    const next: AlertTimeRow = { ...time, openedAt: now, ...(cameBack && { calmMinutes: ALERT_TIMES.calmAgainMinutes }) }
    await putAlertTime(tx, next)
    await this.note(tx, 'alert.opened', next)
  }

  private async endNow(tx: AreaTx, time: AlertTimeRow, overWhy: 'off' | 'removed', { now }: Around): Promise<void> {
    if (time.openedAt === null) return await dropAlertTimes(tx, [time.id])
    const next: AlertTimeRow = { ...time, overAt: now, overWhy }
    await putAlertTime(tx, next)
    await this.note(tx, 'alert.over', next)
  }

  private async note(tx: AreaTx, type: 'alert.opened' | 'alert.over', { id, alert, about, found, since, overWhy }: AlertTimeRow): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor: { kind: 'system' }, details: { alert, id, about, found, since: since.toISOString(), ...(overWhy !== null && { why: overWhy }) } })
  }

  // --- Who is told --------------------------------------------------------------------------------------------------------------------------

  /** `hasLeft`: whoever has taken it is not here any more. Then nobody looks after it, and it is told again at once, also when it is told only once. */
  private async tell(tx: AreaTx, time: AlertTimeRow, hasLeft: boolean, around: Around): Promise<void> {
    const { now, timeZone, rules } = around
    const rule = rules[time.alert]
    if (!rule || (time.takenBy !== null && !hasLeft) || isQuiet(rule.quiet, now, timeZone)) return
    if (hasLeft) {
      await giveAlertBack(tx, time.id, now)
      await addAreaEvent(tx, this.options.clock, { type: 'alert.given_back', v: 1, actor: { kind: 'system' }, details: { id: time.id, takenBy: time.takenBy!, hasLeft: true } })
    }
    const before = await listAlertMessages(tx, [time.id])
    const told = new Set(before.map(({ way }) => way))
    const ways = rule.tell.map((way, place) => ({ way, place })).filter(({ way }) => !way.onlyIfFailed)
    const isOnce = isOfDay(time)
    const next = rule.againMinutes === null || isOnce ? null : later(now, rule.againMinutes * MINUTE)
    const isFirst = time.telling === 0
    // whoever heard of 80 % does not know that nothing is left now, and runs may wait since then
    const isWorse = !isFirst && isUsedUp(time) && before.at(-1)?.says.isUsedUp !== true
    const isAgain = !isFirst && !isOnce && (hasLeft || isWorse || (time.againAt !== null && time.againAt <= now && (next !== null || isUsedUp(time))))
    // somebody changed the alert while it is open: a way that is new hears of it at once
    const those = isFirst || isAgain ? ways : ways.filter(({ way }) => !told.has(wayKey(way)))
    // a shorter time between two messages holds from now on too
    const againAt = isFirst || isAgain ? next : next === null ? null : time.againAt === null || time.againAt > next ? next : time.againAt
    const row: AlertTimeRow = { ...time, telling: isFirst || isAgain ? time.telling + 1 : time.telling, againAt }
    if (row.telling !== time.telling || row.againAt?.getTime() !== time.againAt?.getTime()) await putAlertTime(tx, row)
    for (const { way, place } of those) await this.tellBy(tx, row, rule, { way, place, kind: isAgain ? 'again' : 'open', isWorse }, around)
  }

  private async tellBy(tx: AreaTx, time: AlertTimeRow, rule: Pick<AlertRule, 'againMinutes'>, { way, place, kind, isWorse = false }: { way: AlertWay; place: number; kind: AlertMessageKind; isWorse?: boolean }, around: Around): Promise<void> {
    const { now, timeZone, area } = around
    const when = (time.asked as unknown as { when: AlertWhen }).when
    const says = sayingOf(kind, when, time, { at: now, timeZone, area, alert: time.alert, againMinutes: rule.againMinutes, isWorse }) as unknown as JsonObject
    const one = { timeId: time.id, kind, telling: time.telling, way: wayKey(way), place, by: way.by, says, at: now }
    if (way.by !== 'email') return void (await addAlertMessages(tx, [{ ...one, id: Bun.randomUUIDv7(), target: way.by === 'webhook' ? way.address : way.name, personId: null }]))
    const to = this.options.mailer === null ? 'no_mail' : await this.readersOf(tx, way, time)
    if (typeof to !== 'string' && to.length > 0) return void (await addAlertMessages(tx, to.map((reader) => ({ ...one, ...reader, id: Bun.randomUUIDv7() }))))
    const failed = typeof to === 'string' ? to : 'no_people'
    const message: NewAlertMessage = { ...one, id: Bun.randomUUIDv7(), target: '', personId: null, failed }
    if ((await addAlertMessages(tx, [message])) > 0) await this.wayFailed(tx, time, { ...message, status: null, code: failed, tries: 0 }, around)
  }

  /** Whom an email goes to: people with their account, so that they may open the alert, and addresses that belong to none. Never somebody who has left. */
  private async readersOf(tx: AreaTx, { roles = [], people = [], owner = false, group = false }: Omit<EmailWay, 'by' | 'onlyIfFailed'>, { about }: Pick<AlertTimeRow, 'about'>): Promise<Array<{ personId: string | null; target: string }>> {
    // a role looks after a named secret, and a person answers for an agent
    const its = owner && about.what === 'named_secret' && about.owner !== undefined ? [about.owner] : []
    const owners = owner && its.length === 0 ? await this.ownersOf(tx, about) : []
    const found = await listPeopleFor(tx, { roles: [...roles, ...its, ...(group && about.role !== undefined ? [about.role] : [])], people: [...people, ...owners] })
    const known = new Set(found.map(({ email }) => email?.toLowerCase()))
    const others = [...new Set(people.map((one) => one.toLowerCase()))].filter((one) => !known.has(one))
    const left = others.length === 0 ? new Set<string>() : await addressesOfLeft(tx, others)
    return [...found.filter(({ email }) => email !== null).map(({ id }) => ({ personId: id, target: '' })), ...others.filter((one) => !left.has(one)).map((target) => ({ personId: null, target }))]
  }

  /** Whoever answers for the agent; where only a package is known, for each of its agents and workflows; and for the whole area, for all of them. */
  private async ownersOf(tx: AreaTx, { package: name, agent, workflow }: Record<string, string>): Promise<string[]> {
    const its = (await listIdentities(tx)).filter((one) => one.sponsorIsHere && (name === undefined || one.package === name))
    const exact = its.filter(({ kind, id }) => (kind === 'agent' && id === agent) || (kind === 'workflow' && id === workflow))
    return [...new Set((exact.length > 0 ? exact : its).map(({ sponsor }) => sponsor))]
  }

  /** A way did not work: the page Problems says so, and the next way that waits for this is taken. After the last one, the administrators hear of it by email. */
  private async wayFailed(tx: AreaTx, time: AlertTimeRow, message: Pick<AlertMessageRow, 'by' | 'target' | 'way' | 'place' | 'telling' | 'kind' | 'status' | 'code' | 'tries'>, around: Around): Promise<void> {
    const { now } = around
    const { by, status, code, tries } = message
    const instead = await this.nextWay(tx, time, message, around)
    const name = wayName(message)
    const words = `The alert "${time.alert}" could not be sent ${WAY_WORDS[by]}${by === 'email' ? '' : ` "${name.slice(name.indexOf(' ') + 1)}"`}: ${reasonOf({ status, code })}${tries > 1 ? `, after ${tries} tries` : ''}.`
    await addTrouble(tx, { code: NOT_SENT, about: { alert: time.alert, way: name }, message: `${words} ${INSTEAD[instead]} An administrator repairs the alert, and "Send a test" shows whether it arrives.`, at: now })
    await addAreaEvent(tx, this.options.clock, { type: 'alert.not_sent', v: 1, actor: { kind: 'system' }, details: { alert: time.alert, id: time.id, way: name, status, code, instead } })
    this.options.log.warn('alert_not_sent', { area: tx.area, alert: time.alert, by, status, code, tries, instead })
  }

  private async nextWay(tx: AreaTx, time: AlertTimeRow, { telling, way, place, kind }: Pick<AlertMessageRow, 'way' | 'place' | 'telling' | 'kind'>, around: Around): Promise<keyof typeof INSTEAD> {
    const { now, rules } = around
    if (kind === 'over') return 'nobody'
    const all = (await listAlertMessages(tx, [time.id])).filter((one) => one.telling === telling)
    // somebody else of the same email has it, or may still get it
    if (all.some((one) => one.way === way && one.state !== 'failed')) return 'others'
    const rule = rules[time.alert]
    const next = way === LAST_WAY ? undefined : rule?.tell[place + 1]
    if (rule && next?.onlyIfFailed && !all.some((one) => one.way === wayKey(next))) {
      await this.tellBy(tx, time, rule, { way: next, place: place + 1, kind }, around)
      return 'next'
    }
    if (all.some(({ state }) => state === 'sent' || state === 'waits')) return 'others'
    if (way === LAST_WAY || this.options.mailer === null) return 'nobody'
    const administrators = (await listPeopleFor(tx, { roles: [ADMINISTRATOR], people: [] })).filter(({ id, email }) => email !== null && !all.some(({ personId }) => personId === id))
    const says = all[0]!.says
    await addAlertMessages(tx, administrators.map(({ id }) => ({ id: Bun.randomUUIDv7(), timeId: time.id, kind, telling, way: LAST_WAY, place: place + 1, by: 'email', target: '', personId: id, says, at: now })))
    return administrators.length > 0 ? 'administrators' : 'nobody'
  }

  /** Whoever was told hears once that it is over. Nobody hears of one of which no word went out. */
  private async tellEnd(tx: AreaTx, time: AlertTimeRow, around: Around): Promise<void> {
    const { now, timeZone, area, rules } = around
    const rule = rules[time.alert]
    // what was found on a day stays found. A message that still waits for its way goes out
    if (isOfDay(time)) return await putAlertTime(tx, { ...time, endTold: true })
    if (isQuiet(rule?.quiet, now, timeZone)) return
    // what is on its way at this moment may still arrive: then its reader has to hear of the end too
    if ((await endAlertMessages(tx, time.id, now)) > 0) return
    const when = (time.asked as unknown as { when: AlertWhen }).when
    if (ONCE_KINDS.has(when.kind)) return await putAlertTime(tx, { ...time, endTold: true })
    const ways = new Set(rule?.tell.map(wayKey) ?? [])
    const sent = (await listAlertMessages(tx, [time.id])).filter(({ state, by, way }) => state === 'sent' && (by === 'email' || ways.has(way)))
    const each = [...new Map(sent.map((one) => [`${one.by} ${one.personId ?? one.target}`, one])).values()]
    const telling = time.telling + 1
    const says = sayingOf('over', when, time, { at: now, timeZone, area, alert: time.alert, againMinutes: null }) as unknown as JsonObject
    await addAlertMessages(tx, each.map(({ way, place, by, target, personId }) => ({ id: Bun.randomUUIDv7(), timeId: time.id, kind: 'over', telling, way, place, by, target, personId, says, at: now })))
    await putAlertTime(tx, { ...time, telling: each.length > 0 ? telling : time.telling, endTold: true })
  }

  // --- How it is sent -----------------------------------------------------------------------------------------------------------------------

  /** Sends what is due now, and waits for the answers. Gives how many messages that were. */
  async send(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store, clock, log } = this.options
    const now = clock.now()
    const taken = await store.inArea(areaId, (tx) => takeAlertMessages(tx, { now, until: later(now, ALERT_TIMES.leaseMs), mailUntil: later(now, ALERT_TIMES.mailLeaseMs), limit: AT_ONCE }), 'alerts.take')
    await Promise.all(taken.map(async (message) => {
      try {
        await this.sendOne(areaId, message, signal)
      } catch (error) {
        // it stays with this program until its lease is over, and goes out once more then
        if (!signal?.aborted) log.warn('alert_message_not_done', { area: areaId, alert: message.alert, error: error instanceof Error ? error.name : 'unknown' })
      }
    }))
    return taken.length
  }

  private async sendOne(areaId: string, message: AlertMessageRow & { alert: string }, signal?: AbortSignal): Promise<void> {
    const { store, clock, log } = this.options
    const said = message.says as unknown as Said
    const answered = await this.goOut(areaId, message, said, signal)
    const { status, code } = answered
    const at = clock.now()
    const pauses = ALERT_TIMES.pausesMs
    if (answered.isTaken) {
      await store.inArea(areaId, async (tx) => {
        await endAlertMessage(tx, message.id, 'sent', { status, code: null }, at)
        const all = await listAlertMessages(tx, [message.timeId])
        // two ways can have one name there: all emails of an alert, and the one to the administrators
        const name = wayName(message)
        if (!all.some((one) => one.telling === message.telling && one.state === 'failed' && wayName(one) === name)) await deleteTrouble(tx, { code: NOT_SENT, about: { alert: message.alert, way: name } })
      }, 'alerts.sent')
      log.info('alert_sent', { area: areaId, alert: message.alert, kind: message.kind, by: message.by, tries: message.tries })
      return
    }
    if (!isFinal(answered) && message.tries <= pauses.length) {
      const wait = Math.max(pauses[message.tries - 1]!, Math.min(answered.waitMs ?? 0, pauses.at(-1)!))
      return await store.inArea(areaId, (tx) => delayAlertMessage(tx, message.id, { status, code }, later(at, wait)), 'alerts.delay')
    }
    const rules = this.options.rulesOf(areaId)
    await store.inArea(areaId, async (tx) => {
      if (!(await endAlertMessage(tx, message.id, 'failed', { status, code }, at))) return
      const time = (await listAlertTimesNow(tx)).find(({ id }) => id === message.timeId)
      const { timeZone, ...area } = (await getArea(tx))!
      if (time) await this.wayFailed(tx, time, { ...message, status, code }, { now: at, timeZone, area: saidArea(area), rules })
      else await addTrouble(tx, { code: NOT_SENT, about: { alert: message.alert, way: wayName(message) }, message: `The alert "${message.alert}" was over, and that could not be sent ${WAY_WORDS[message.by]}: ${reasonOf({ status, code })}.`, at })
    }, 'alerts.failed')
  }

  private async goOut(areaId: string, message: AlertMessageRow & { alert: string }, said: Said, signal?: AbortSignal): Promise<Pick<Answered, 'status' | 'code' | 'isTaken' | 'waitMs'>> {
    const link = this.linkOf(areaId, message.timeId)
    if (message.by === 'email') {
      const person = message.personId === null ? null : await this.options.store.inArea(areaId, (tx) => getPersonInArea(tx, message.personId!), 'alerts.person')
      const to = message.personId === null ? message.target : person?.active && person.roles.length > 0 ? person.email : null
      return to === null ? failed('no_address') : await this.mail(areaId, message.id, to, said, link)
    }
    const secrets = await this.secretsOf(areaId, message.alert, message.way)
    if (typeof secrets === 'string') return failed(secrets)
    return await this.call(message, secrets, { id: message.id, said, link, more: { id: message.timeId }, at: message.createdAt }, signal)
  }

  private async mail(areaId: string, id: string, to: string, said: Said, link: string): Promise<Pick<Answered, 'status' | 'code' | 'isTaken' | 'waitMs'>> {
    const { mailer, store } = this.options
    if (mailer === null) return failed('no_mail')
    const replyTo = replyToOf((await store.inArea(areaId, getArea, 'alerts.area'))!)
    try {
      await mailer.send({ id, to, ...emailOf(said, link, replyTo), reply: replyFor(replyTo) })
      return { status: null, code: null, isTaken: true, waitMs: null }
    } catch (error) {
      return failed(error instanceof MailRefused ? 'refused' : codeOf(error))
    }
  }

  private async call({ by, target }: Pick<AlertMessageRow, 'by' | 'target'>, secrets: readonly string[], { id, said, link, more, at }: { id: string; said: Said; link: string; more: JsonObject; at: Date }, signal?: AbortSignal): Promise<Pick<Answered, 'status' | 'code' | 'isTaken' | 'waitMs'>> {
    const { sending, clock } = this.options
    if (by !== 'webhook') {
      const url = URL.parse(secrets[0]!)
      return url ? await sendOutside(sending, { url, body: JSON.stringify(by === 'teams' ? teamsBodyOf(said, link) : slackBodyOf(said, link)) }, signal) : failed('secret')
    }
    const keys = secrets.flatMap((secret) => keyOfSecret(secret) ?? [])
    const url = URL.parse(target)
    if (keys.length === 0 || !url) return failed('secret')
    const { title, facts, lines, area, alert, kind } = said
    const body = JSON.stringify({ type: `alert.${kind}`, timestamp: at.toISOString(), data: { area: area.id, alert, ...more, title, says: lines, facts: Object.fromEntries(facts), text: headOf(said), link } })
    return await sendSigned({ ...sending, now: () => clock.now() }, { id, url, body, keys }, signal)
  }

  /** What the way needs, the newest first. A word: why nobody can read it. */
  private async secretsOf(areaId: string, alert: string, way: string): Promise<string[] | 'no_secret' | 'secret'> {
    const { store, clock, keys } = this.options
    const rows = await store.inArea(areaId, (tx) => getAlertSecrets(tx, alert, way, clock.now()), 'alerts.secrets')
    if (rows.length === 0) return 'no_secret'
    try {
      return rows.map((row) => openSecret(keys, ['alert', areaId, alert, way, String(row.number)], row))
    } catch (error) {
      if (error instanceof SecretUnreadable) return 'secret'
      throw error
    }
  }

  // --- What a person does -------------------------------------------------------------------------------------------------------------------

  /** "I take it". Null: there is no such alert, or it is over. */
  async take(areaId: string, id: string, by: PersonInArea): Promise<{ by: string; isNew: boolean } | null> {
    const { store, clock } = this.options
    const at = clock.now()
    return await store.inArea(areaId, async (tx) => {
      const taken = await takeAlert(tx, id, { by: by.id, at })
      if (taken?.isNew) await addAreaEvent(tx, clock, { type: 'alert.taken', v: 1, actor: { kind: 'person', id: by.id }, details: { id } })
      return taken
    }, 'alerts.take_it')
  }

  /** From now on it is told again as before. False: nobody has it, or it is over. */
  async giveBack(areaId: string, id: string, by: PersonInArea): Promise<boolean> {
    const { store, clock } = this.options
    const at = clock.now()
    return await store.inArea(areaId, async (tx) => {
      const had = await giveAlertBack(tx, id, at)
      if (had !== null) await addAreaEvent(tx, clock, { type: 'alert.given_back', v: 1, actor: { kind: 'person', id: by.id }, details: { id, takenBy: had } })
      return had !== null
    }, 'alerts.give_back')
  }

  /**
   * Sends a test by every way of an alert, also of one that nobody has kept yet, and waits for the answers. An email goes to whoever presses, and to nobody
   * else. `secrets`: those that were typed, by the key of their way; the others are read.
   */
  async test(areaId: string, alert: string, tell: readonly AlertWay[], { secrets, by }: { secrets: Readonly<Record<string, string>>; by: PersonInArea }): Promise<TestedWay[]> {
    const { store, clock } = this.options
    const area = (await store.inArea(areaId, getArea, 'alerts.area'))!
    const said = testSaying(saidArea(area), alert)
    const link = this.linkOf(areaId)
    const tested = await Promise.all(tell.map(async (way): Promise<TestedWay> => {
      const [key, id] = [wayKey(way), Bun.randomUUIDv7()]
      let answered: Pick<Answered, 'status' | 'code' | 'isTaken'>
      if (way.by === 'email') answered = by.email === null ? failed('no_address') : await this.mail(areaId, id, by.email, said, link)
      else {
        const its = Object.hasOwn(secrets, key) ? [secrets[key]!] : await this.secretsOf(areaId, alert, key)
        answered = typeof its === 'string' ? failed(its) : await this.call({ by: way.by, target: way.by === 'webhook' ? way.address : way.name }, its, { id, said, link, more: {}, at: clock.now() })
      }
      return { way: key, ok: answered.isTaken, status: answered.status, code: answered.code }
    }))
    const ways = tested.map(({ ok, status, code }, index) => ({ by: tell[index]!.by, ok, status, code }))
    await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'alert.tested', v: 1, actor: { kind: 'person', id: by.id }, details: { alert, ways } }), 'alerts.tested')
    return tested
  }
}

const failed = (code: string): Pick<Answered, 'status' | 'code' | 'isTaken' | 'waitMs'> => ({ status: null, code, isTaken: false, waitMs: null })

/** Why it did not arrive, for the page Problems. */
export function reasonOf({ status, code }: { status: number | null; code: string | null }): string {
  switch (code) {
    case 'answer': return `the other side answered ${status ?? ''}`.trimEnd()
    case 'redirect': return `the other side sent us to another address (${status}), and the Runtime follows none`
    case 'timeout': return 'the other side did not answer in time'
    case 'connection': return 'nobody answers at its address'
    case 'certificate': return 'the other side shows a certificate that this installation does not trust'
    case 'handshake': return 'the other side speaks no encryption that the Runtime takes'
    case 'proxy': return 'the proxy of this installation does not let the call through'
    case 'host_refused': return 'its host is none of those that the settings of this installation let the Runtime call'
    case 'no_such_host': return 'nobody knows the name of its host'
    case 'host_inside': return 'its address leads into your own network, and the settings of the installation do not allow that'
    case 'host_never': return 'its address leads to a place that the Runtime never calls'
    case 'no_secret': return 'its address or its secret is missing'
    case 'secret': return 'its address or its secret cannot be read'
    case 'no_mail': return 'this installation has no mail server'
    case 'no_people': return 'nobody whom it names has an email address here'
    case 'no_address': return 'the person has no email address, or no access any more'
    case 'refused': return 'the mail server does not take this address'
    default: return `the call failed (${code ?? 'unknown'})`
  }
}
