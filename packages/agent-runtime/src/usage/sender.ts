/**
 * Sends the reports of the use that the settings of an area ask for, each Monday or on the first of a month (SEE-4, #2197): by email to people, or to the
 * address of a program. docs/agents/usage.md is the page.
 *
 * All that is known stands in the database, so several programs do it together: one of them sees that a report is due and writes down to whom it goes,
 * and one sends each of these rows. A program that was killed in the middle leaves its rows to another one, with the same number for the same email. Who
 * may see a report is asked when it is due and once more right before it goes out.
 */
import type { Clock } from '../contracts/index.ts'
import { isForTests } from '../for-tests/index.ts'
import { type Mail, type Mailer, MailRefused } from '../people/mail/mailer.ts'
import { codeOf } from '../people/mail/outbox.ts'
import { replyFor, replyToOf } from '../people/mail/reply.ts'
import { type Answered, sendSigned, type SendDeps } from '../programs/send.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addTrouble, addUseSends, type AreaTx, delayUseSend, deleteOldUseSends, deleteTrouble, dropUseReportTimes, endUseSend, getArea, getPersonInArea, isUseSendLeft, listPeopleFor, listUseReportTimes, type NewUseSend, type PersonInArea, planUseReport,
  type Store, takeUseSends, type UseSendRow, type UseSums,
} from '../store/index.ts'
import { lastTime } from '../triggers/schedule.ts'
import { letterOf } from './letter.ts'
import { linesOf, mayGet, nextOfPlanned, type PlannedReport, type PlannedReports } from './planned.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
export const SEND_TIMES = {
  /** After each try that did not work: for about a day in all. */
  pausesMs: [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR] as readonly number[],
  /** So long the rows belong to the program that makes the report and sends it. */
  leaseMs: 15 * MINUTE,
  /** After this time it begins with no other one of them: an email may take four minutes, and nobody else may send it meanwhile. */
  beginsMs: 10 * MINUTE,
  /** The record from before is still being counted: asked again after this time, for as long as that takes. */
  countingMs: 10 * MINUTE,
  /** To whom one went stays on the page for so long. */
  keepMs: 400 * 24 * HOUR,
} as const
const AT_ONCE = 60
/** Mail servers take no more, and a file grows by a third on its way. */
export const MOST_MAIL_BYTES = 10_000_000
/** A program that is called gets the lines up to this size, and asks for them itself where there are more. */
export const MOST_CALL_BYTES = 1_000_000

/** The entry on the page Problems. */
export const REPORT_NOT_SENT = 'report.not_sent'

export interface MadeForSending {
  days: { from: string; to: string }
  beside: { from: string; to: string } | null
  total: UseSums
  file: { name: string; type: string; as: 'xlsx' | 'csv'; bytes: Uint8Array }
  /** The same report on the page of the Console, and for a program with a key. */
  link: string
  route: string
}
export interface SenderOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Those of the settings now. An area without the reports of its use has none. */
  rulesOf(areaId: string): PlannedReports
  /** Makes the report as it was due at this moment. `counting`: the record from before is not counted yet, and half a report looks like a whole one. */
  make(areaId: string, planned: PlannedReport, at: Date): Promise<MadeForSending | 'counting'>
  /** Null: this installation sends no emails. */
  mailer: Pick<Mailer, 'send'> | null
  /** What signs the calls of a program, the newest first. Rejects, or is empty, when nobody can read it. */
  keysOf(areaId: string, secret: string): Promise<Uint8Array[]>
  sending: Omit<SendDeps, 'now'>
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

type Outcome = Pick<Answered, 'status' | 'code' | 'isTaken' | 'waitMs'>
/** What became of a test. */
export type TestedReport = Pick<Outcome, 'status' | 'code'> & { ok: boolean }
/** Why nothing more is tried: what it says does not change within a day. */
const FINAL: ReadonlySet<string> = new Set(['no_mail', 'refused', 'redirect', 'host_never', 'host_inside'])
const isFinal = ({ status, code }: Pick<Outcome, 'status' | 'code'>): boolean => (code !== null && FINAL.has(code)) || (status !== null && status >= 400 && status < 500 && ![408, 425, 429].includes(status))
const failed = (code: string): Outcome => ({ status: null, code, isTaken: false, waitMs: null })
const later = (at: Date, ms: number): Date => new Date(at.getTime() + ms)
const targetOf = ({ to }: PlannedReport): string => (to.by === 'webhook' ? to.address : '')
/** Of an address only its host. */
const wayName = ({ by, target }: Pick<UseSendRow, 'by' | 'target'>): string => (by === 'email' ? 'email' : `webhook ${URL.parse(target)?.host ?? ''}`)

/** Why somebody gets nothing today, as a word. Null: they get it. */
export function whyNot(person: Pick<PersonInArea, 'active' | 'email' | 'roles'> | null, what: PlannedReport['what']): string | null {
  if (!person?.active || person.roles.length === 0) return 'not_here'
  if (!mayGet(person.roles, what)) return 'may_not_see'
  return person.email === null ? 'no_address' : null
}

export class ReportSender {
  constructor(private readonly options: SenderOptions) {}

  /** Writes down what is due now, and to whom it goes. Gives whether something may have to be sent. */
  async round(areaId: string): Promise<boolean> {
    const { store, clock, rulesOf } = this.options
    const rules = Object.entries(rulesOf(areaId)).filter(([, { on }]) => on)
    const now = clock.now()
    const [zone, times] = await store.inArea(areaId, async (tx) => [(await getArea(tx))?.timeZone ?? null, await listUseReportTimes(tx)] as const, 'reports.times')
    const gone = times.filter(({ report }) => !rules.some(([name]) => name === report)).map(({ report }) => report)
    if (gone.length > 0) await store.inArea(areaId, (tx) => dropUseReportTimes(tx, gone), 'reports.gone')
    if (zone === null) return false
    for (const [report, planned] of rules) {
      const was = times.find((one) => one.report === report) ?? null
      const line = `${linesOf(planned)} ${zone}`
      const isPlanned = was?.line === line
      if (isPlanned && was.nextAt > now) continue
      const next = { report, line, nextAt: nextOfPlanned(planned, zone, now) }
      // somebody has made it or changed its times: it goes out the next time and not at once
      if (!isPlanned) await store.inArea(areaId, (tx) => planUseReport(tx, next, was), 'reports.plan')
      // where no program ran for weeks, only the last time counts
      else await store.inArea(areaId, async (tx) => void ((await planUseReport(tx, next, was)) && (await this.write(tx, report, planned, lastTime({ cron: linesOf(planned), timeZone: zone }, was.nextAt, now), now))), 'reports.due')
    }
    return rules.length > 0 || times.length > 0
  }

  private async write(tx: AreaTx, report: string, planned: PlannedReport, dueAt: Date, at: Date): Promise<void> {
    const { to } = planned
    const one = (rest: Pick<NewUseSend, 'personId' | 'target'> & { leftOut?: string }): NewUseSend => ({ id: Bun.randomUUIDv7(), report, dueAt, by: to.by, at, ...rest })
    if (to.by === 'webhook') return void (await addUseSends(tx, [one({ personId: null, target: to.address })]))
    const { roles = [], people = [] } = to
    const found = await listPeopleFor(tx, { roles, people })
    const known = new Set(found.map(({ email }) => email?.toLowerCase()))
    const sends = found.map((person) => {
      const why = whyNot(person, planned.what)
      return one({ personId: person.id, target: '', ...(why !== null && { leftOut: why }) })
    })
    await addUseSends(tx, sends)
    const isAnybodyLeft = sends.some(({ leftOut }) => leftOut === undefined)
    if (people.some((address) => !known.has(address.toLowerCase())) || !isAnybodyLeft) await this.tellLeftOut(tx, report, { isAnybodyLeft }, at)
    else await deleteTrouble(tx, { code: REPORT_NOT_SENT, about: { report, way: 'people' } })
    for (const { personId, leftOut } of sends) if (leftOut !== undefined) await this.note(tx, 'report.left_out', { report, dueAt, person: personId, why: leftOut })
  }

  /** Nobody whom the settings name gets it, or one of them is not here any more. No address stands there: whoever repairs it sees them on the page. */
  private async tellLeftOut(tx: AreaTx, report: string, { isAnybodyLeft }: { isAnybodyLeft: boolean }, at: Date): Promise<void> {
    const message = isAnybodyLeft
      ? `The report "${report}" goes to somebody who has no role in this area any more, so they did not get it. The others did. An administrator takes them out of the report on the page Use.`
      : `The report "${report}" went to nobody: whoever it names has no role in this area any more, no address, or may not see it. An administrator chooses others on the page Use.`
    await addTrouble(tx, { code: REPORT_NOT_SENT, about: { report, way: 'people' }, message, at })
  }

  /** Makes one report that is due, and sends it to everybody who waits for it. Gives how many those were. */
  async send(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store, clock, log } = this.options
    const now = clock.now()
    const taken = await store.inArea(areaId, (tx) => takeUseSends(tx, { now, until: later(now, SEND_TIMES.leaseMs), limit: AT_ONCE }), 'reports.take')
    const [first] = taken
    if (!first) return 0
    const { report, dueAt } = first
    const planned = this.ruleOf(areaId, report)
    // it was switched off, or goes another way now
    const [those, others] = [taken.filter((row) => planned && row.by === planned.to.by && row.target === targetOf(planned)), taken.filter((row) => !planned || row.by !== planned.to.by || row.target !== targetOf(planned))]
    for (const row of others) await this.leaveOut(areaId, row, 'changed')
    // a report that ended its program again and again would do so for ever
    const [lost, left] = [those.filter(({ tries }) => tries > SEND_TIMES.pausesMs.length + 1), those.filter(({ tries }) => tries <= SEND_TIMES.pausesMs.length + 1)]
    for (const row of lost) await this.ended(areaId, row, failed('not_made'), null)
    if (!planned || left.length === 0) return taken.length
    let made: MadeForSending | 'counting'
    try {
      made = await this.options.make(areaId, planned, dueAt)
    } catch (error) {
      if (signal?.aborted) return await this.giveBack(areaId, left)
      log.warn('report_not_made', { area: areaId, report, error: error instanceof Error ? error.name : 'unknown' })
      for (const row of left) await this.ended(areaId, row, failed('not_made'), null)
      return taken.length
    }
    if (made === 'counting') {
      const at = clock.now()
      await store.inArea(areaId, async (tx) => {
        for (const { id } of left) await delayUseSend(tx, id, { status: null, code: 'counting' }, later(at, SEND_TIMES.countingMs), { isNoTry: true })
      }, 'reports.wait')
      return taken.length
    }
    for (const [index, row] of left.entries()) {
      // another program goes on with them at once
      if (signal?.aborted || clock.now() > later(now, SEND_TIMES.beginsMs)) return await this.giveBack(areaId, left.slice(index))
      try {
        await this.sendOne(areaId, row, planned, made, signal)
      } catch (error) {
        // it stays with this program until its time is over, and goes out once more then
        if (!signal?.aborted) log.warn('report_not_done', { area: areaId, report, error: error instanceof Error ? error.name : 'unknown' })
      }
    }
    return taken.length
  }

  /** Nobody has tried to send these. Gives 1, because there is something left to do. */
  private async giveBack(areaId: string, rows: readonly UseSendRow[]): Promise<number> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      for (const row of rows) await delayUseSend(tx, row.id, row, clock.now(), { isNoTry: true })
    }, 'reports.later')
    return 1
  }

  /** Once a day: what went out long ago is forgotten. */
  async clean(areaId: string): Promise<number> {
    return await this.options.store.inArea(areaId, (tx) => deleteOldUseSends(tx, later(this.options.clock.now(), -SEND_TIMES.keepMs)), 'reports.clean')
  }

  /**
   * Sends a report as it would be now, also one that nobody has saved yet, and waits for the answer. An email goes to whoever presses, and to nobody else;
   * a program gets it with `isTest`.
   */
  async test(areaId: string, planned: PlannedReport, { report, by }: { report: string; by: PersonInArea }): Promise<TestedReport> {
    const { store, clock } = this.options
    const at = clock.now()
    const why = whyNot(by, planned.what)
    const made = planned.to.by === 'email' && why !== null ? why : await this.options.make(areaId, planned, at)
    const id = Bun.randomUUIDv7()
    let outcome: Outcome
    if (typeof made === 'string') outcome = failed(made)
    else outcome = planned.to.by === 'email' ? await this.mail(areaId, id, by.email!, planned, made, true) : await this.call(areaId, { id, dueAt: at, report }, planned, made, true)
    const { status, code, isTaken: ok } = outcome
    await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'report.tested', v: 1, actor: { kind: 'person', id: by.id }, details: { report, by: planned.to.by, ok, status, code } }), 'reports.tested')
    return { ok, status, code }
  }

  private ruleOf(areaId: string, report: string): PlannedReport | null {
    const rules = this.options.rulesOf(areaId)
    return Object.hasOwn(rules, report) && rules[report]!.on ? rules[report]! : null
  }

  private async sendOne(areaId: string, row: UseSendRow, planned: PlannedReport, made: MadeForSending, signal?: AbortSignal): Promise<void> {
    if (row.by === 'webhook') return await this.ended(areaId, row, await this.call(areaId, row, planned, made, false, signal), made)
    // their role may have gone since the report was made
    const person = await this.options.store.inArea(areaId, (tx) => getPersonInArea(tx, row.personId!), 'reports.person')
    const why = whyNot(person, planned.what)
    if (why !== null) return await this.leaveOut(areaId, row, why)
    await this.ended(areaId, row, await this.mail(areaId, row.id, person!.email!, planned, made, false), made)
  }

  private async mail(areaId: string, id: string, to: string, planned: PlannedReport, { days, beside, total, file, link }: MadeForSending, isTest: boolean): Promise<Outcome> {
    const { mailer, store } = this.options
    if (mailer === null) return failed('no_mail')
    if (planned.to.by !== 'email') return failed('changed')
    const area = (await store.inArea(areaId, getArea, 'reports.area'))!
    const isTooLarge = file.bytes.byteLength > MOST_MAIL_BYTES
    const replyTo = replyToOf(area)
    const words = letterOf({ language: planned.to.language, area: area.name, isForTests: isForTests(area), title: planned.title ?? null, what: planned.what, each: planned.each, at: planned.at, days, beside, total, file: isTooLarge ? 'too_large' : file.as, link, isTest, replyTo })
    const mail: Mail = { id, to, ...words, reply: replyFor(replyTo, planned.to.language), ...(!isTooLarge && { files: [{ name: file.name, type: file.type, bytes: file.bytes }] }) }
    try {
      await mailer.send(mail)
      return { status: null, code: null, isTaken: true, waitMs: null }
    } catch (error) {
      return failed(error instanceof MailRefused ? 'refused' : codeOf(error))
    }
  }

  private async call(areaId: string, { id, dueAt, report }: Pick<UseSendRow, 'id' | 'dueAt' | 'report'>, planned: PlannedReport, made: MadeForSending, isTest: boolean, signal?: AbortSignal): Promise<Outcome> {
    if (planned.to.by !== 'webhook') return failed('changed')
    const { sending, clock, keysOf } = this.options
    const { address, secret } = planned.to
    const keys = await keysOf(areaId, secret.named).catch(() => [])
    if (keys.length === 0) return failed('secret')
    const { days, file, route } = made
    const { by, then = null } = planned.what
    const isTooLarge = file.bytes.byteLength > MOST_CALL_BYTES
    const body = JSON.stringify({
      type: 'usage.report', timestamp: dueAt.toISOString(),
      data: { area: areaId, report, ...(planned.title !== undefined && { title: planned.title }), from: days.from, to: days.to, by, then, currency: 'USD', isTest, csv: isTooLarge ? null : new TextDecoder().decode(file.bytes), link: route },
    })
    return await sendSigned({ ...sending, now: () => clock.now() }, { id, url: new URL(address), body, keys }, signal)
  }

  private async leaveOut(areaId: string, { id, report, dueAt, personId }: UseSendRow, why: string): Promise<void> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      if (!(await endUseSend(tx, id, 'left_out', { status: null, code: why }, clock.now()))) return
      await this.note(tx, 'report.left_out', { report, dueAt, person: personId, why })
      if (why !== 'changed' && !(await isUseSendLeft(tx, { report, dueAt }))) await this.tellLeftOut(tx, report, { isAnybodyLeft: false }, clock.now())
    }, 'reports.left_out')
  }

  private async ended(areaId: string, row: UseSendRow, outcome: Outcome, made: MadeForSending | null): Promise<void> {
    const { store, clock, log } = this.options
    const { id, report, dueAt, personId, tries, by } = row
    const { status, code } = outcome
    const at = clock.now()
    const way = wayName(row)
    if (outcome.isTaken) {
      await store.inArea(areaId, async (tx) => {
        if (!(await endUseSend(tx, id, 'sent', { status, code: null, days: made!.days }, at))) return
        await this.note(tx, 'report.sent', { report, dueAt, ...(personId === null ? { to: way } : { person: personId }), days: made!.days })
        await deleteTrouble(tx, { code: REPORT_NOT_SENT, about: { report, way } })
      }, 'reports.sent')
      return log.info('report_sent', { area: areaId, report, by, tries })
    }
    const pause = SEND_TIMES.pausesMs[tries - 1]
    if (!isFinal(outcome) && pause !== undefined) return await store.inArea(areaId, (tx) => delayUseSend(tx, id, { status, code }, later(at, Math.max(pause, outcome.waitMs ?? 0))), 'reports.delay')
    await store.inArea(areaId, async (tx) => {
      if (!(await endUseSend(tx, id, 'failed', { status, code }, at))) return
      await this.note(tx, 'report.not_sent', { report, dueAt, ...(personId === null ? { to: way } : { person: personId }), status, code })
      const where = by === 'email' ? 'by email to somebody' : `to the address at ${way.slice(way.indexOf(' ') + 1)}`
      await addTrouble(tx, { code: REPORT_NOT_SENT, about: { report, way }, message: `The report "${report}" could not be sent ${where}: ${reasonOfReport({ status, code })}${tries > 1 ? `, after ${tries} tries` : ''}. An administrator repairs it on the page Use, and "Send it now" shows whether it arrives.`, at })
    }, 'reports.failed')
    log.warn('report_not_sent', { area: areaId, report, by, status, code, tries })
  }

  private async note(tx: AreaTx, type: 'report.sent' | 'report.not_sent' | 'report.left_out', { dueAt, days, ...details }: { report: string; dueAt: Date; person?: string | null; to?: string; why?: string; days?: { from: string; to: string }; status?: number | null; code?: string | null }): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor: { kind: 'system' }, details: { ...details, due: dueAt.toISOString(), ...(days && { from: days.from, until: days.to }) } })
  }
}

/** Why it did not arrive, for the page Problems and for whoever tests one. */
export function reasonOfReport({ status, code }: Pick<Outcome, 'status' | 'code'>): string {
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
    case 'secret': return 'its secret cannot be read'
    case 'no_mail': return 'this installation has no mail server'
    case 'no_address': return 'the person has no email address'
    case 'not_here': return 'the person has no role in this area any more'
    case 'may_not_see': return 'the person may not see this report'
    case 'refused': return 'the mail server does not take this address'
    case 'not_made': return 'the report could not be made'
    case 'counting': return 'the record from before is still being counted'
    case 'no_encryption': return 'the mail server offers no encryption'
    // what a mail server or the way to it has said, without the words of its answer: they can name a person
    default: return /^\d{3}(?:_|$)/.test(code ?? '') ? `the mail server answered ${code!.replaceAll('_', ' ')}` : /^E[A-Z]+$/.test(code ?? '') ? `the mail server does not answer (${code})` : `it could not be sent (${code ?? 'unknown'})`
  }
}
